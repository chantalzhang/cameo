"""Analyze two creator folders and render a remix plus a random-cut baseline."""

from __future__ import annotations

import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from engine import ANALYSIS_VERSION
from engine.beats import align_clips_to_beats, estimate_beats
from engine.cache import file_sha256, load_analysis, save_analysis
from engine.detect import candidate_windows, detect_shots
from engine.features import describe_segment
from engine.media import (
    decode_mono_f32,
    grab_frame,
    list_videos,
    media_duration,
    probe,
    require_tools,
    save_jpeg,
    write_original_bed,
)
from engine.progress import Progress, write_json
from engine.render import render_timeline
from engine.scoring import score_transition
from engine.segments import limit_candidates
from engine.speech import load_words, snap_range
from engine.semantic import enrich_connections
from engine.sequence import beam_search, random_alternating
from engine.styles import QC_MAX_DURATION, QC_MIN_DURATION, TITLE_DURATION, get_style

class RemixError(RuntimeError):
    def __init__(self, state: str, message: str):
        super().__init__(message)
        self.state = state


def _check_cancel(cancel: threading.Event | None) -> None:
    if cancel is not None and cancel.is_set():
        raise RemixError("CANCELLED", "Cancelled")


def _display_handle(handle: str) -> str:
    text = handle.strip()
    if not text.startswith("@"):
        text = "@" + text
    return text


def _soundtrack_ok(path: Path) -> bool:
    try:
        return path.is_file() and media_duration(path) >= 12.0
    except Exception:
        return False


def resolve_soundtrack(style_name: str, explicit: Path | None, repo_root: Path, out_dir: Path) -> Path:
    """Prefer the requested file. A missing or short cinematic bed falls through to the pulse, then an original wav."""
    preference = get_style(style_name).soundtrack_preference
    cinematic = repo_root / "fixtures" / "soundtracks" / "cinematic_low.m4a"
    pulse = repo_root / "fixtures" / "soundtracks" / "editorial_pulse.m4a"
    ordered: list[Path] = []
    if explicit is not None:
        ordered.append(explicit.expanduser())
    if preference == "cinematic":
        ordered.extend([cinematic, pulse])
    else:
        ordered.extend([pulse, cinematic])
    seen: set[str] = set()
    for path in ordered:
        if str(path) in seen:
            continue
        seen.add(str(path))
        if _soundtrack_ok(path):
            return path.resolve()
    generated = out_dir / "soundtrack_bed.wav"
    write_original_bed(generated, duration=22.0)
    return generated


def analyze_video(
    video: Path,
    *,
    creator_id: str,
    cache_dir: Path,
    out_dir: Path,
    progress: Progress,
) -> tuple[list[dict], int, bool]:
    digest = file_sha256(video)
    cached = load_analysis(cache_dir, digest)
    if cached and cached.get("candidates"):
        refreshed = []
        for cand in cached["candidates"]:
            item = dict(cand)
            item["sourcePath"] = str(video.resolve())
            item["creatorId"] = creator_id
            refreshed.append(item)
        if refreshed and Path(refreshed[0]["entryFrame"]).is_file():
            _publish_thumb(Path(refreshed[0]["entryFrame"]), out_dir, creator_id, video.stem, progress)
        return refreshed, int(cached.get("shotCount") or 0), True

    meta = probe(video)
    shots = detect_shots(video, float(meta["duration"]))
    windows = candidate_windows(shots)
    words = load_words(video)
    if words:
        snapped = []
        seen_span: set[tuple[float, float]] = set()
        video_duration = float(meta["duration"])
        for shot_index, shot_start, shot_end, start, end in windows:
            span = snap_range(float(start), float(end), words, video_duration)
            if span is None:
                continue
            key = span
            if key in seen_span:
                continue
            seen_span.add(key)
            snapped.append((shot_index, shot_start, shot_end, span[0], span[1]))
        windows = snapped
    frame_dir = cache_dir / f"v{ANALYSIS_VERSION}" / digest / "frames"
    shells = []
    for index, (shot_index, shot_start, shot_end, start, end) in enumerate(windows):
        shells.append(
            {
                "id": f"{digest[:10]}:{index}",
                "sourcePath": str(video.resolve()),
                "sourceStart": float(start),
                "sourceEnd": float(end),
                "duration": float(end - start),
                "shotIndex": shot_index,
                "shotStart": float(shot_start),
                "shotEnd": float(shot_end),
            }
        )
    shells = limit_candidates(shells, limit=16)

    def _grab(time_s: float):
        try:
            return time_s, grab_frame(video, time_s)
        except Exception:
            return time_s, None

    times: set[float] = set()
    for shell in shells:
        start = float(shell["sourceStart"])
        end = float(shell["sourceEnd"])
        duration = float(shell["duration"])
        entry_t = round(min(end - 0.08, start + 0.06), 3)
        exit_t = round(max(entry_t + 0.05, end - 0.08), 3)
        flow_t = round(min(max(entry_t, exit_t - 0.04), start + max(0.25, duration * 0.45)), 3)
        shell["entryTime"] = entry_t
        shell["exitTime"] = exit_t
        shell["flowTime"] = flow_t
        times.update((entry_t, exit_t, flow_t))
    images: dict[float, object] = {}
    if times:
        workers = min(4, len(times))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for time_s, image in pool.map(_grab, sorted(times)):
                images[time_s] = image
    candidates = []
    thumb_saved = False
    for index, shell in enumerate(shells):
        entry = images.get(shell["entryTime"])
        exit_frame = images.get(shell["exitTime"])
        flow = images.get(shell["flowTime"])
        if entry is None or exit_frame is None or flow is None:
            continue
        described = describe_segment(entry, exit_frame, flow, shell["duration"])
        if described["quality"]["blackPenalty"] > 0.92:
            continue
        entry_path = frame_dir / f"{video.stem}-{index:03d}-entry.jpg"
        exit_path = frame_dir / f"{video.stem}-{index:03d}-exit.jpg"
        save_jpeg(entry, entry_path)
        save_jpeg(exit_frame, exit_path)
        if not thumb_saved:
            _publish_thumb(entry_path, out_dir, creator_id, video.stem, progress)
            thumb_saved = True
        candidates.append(
            {
                "id": f"{creator_id}:{video.name}:{shell['id']}",
                "creatorId": creator_id,
                "videoId": video.name,
                "shotIndex": shell["shotIndex"],
                "sourcePath": shell["sourcePath"],
                "sourceStart": round(float(shell["sourceStart"]), 3),
                "sourceEnd": round(float(shell["sourceEnd"]), 3),
                "duration": round(float(shell["duration"]), 3),
                "shotStart": round(float(shell["shotStart"]), 3),
                "shotEnd": round(float(shell["shotEnd"]), 3),
                "entryTime": shell["entryTime"],
                "exitTime": shell["exitTime"],
                "entryFrame": str(entry_path.resolve()),
                "exitFrame": str(exit_path.resolve()),
                **described,
            }
        )
    kept = candidates
    payload = {
        "analysisVersion": ANALYSIS_VERSION,
        "sha256": digest,
        "sourcePath": str(video.resolve()),
        "creatorId": creator_id,
        "videoId": video.name,
        "duration": meta["duration"],
        "width": meta["width"],
        "height": meta["height"],
        "fps": meta["fps"],
        "shotCount": len(shots),
        "thumb": None,
        "candidates": kept,
    }
    # Persist frames that survived the limit. Dropped windows stay on disk; that is harmless.
    save_analysis(cache_dir, payload)
    return kept, len(shots), False


def _publish_thumb(src: Path, out_dir: Path, creator_id: str, stem: str, progress: Progress) -> None:
    rel = f"thumbs/{creator_id}-{stem}.jpg"
    dest = out_dir / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    if src.resolve() != dest.resolve():
        shutil.copyfile(src, dest)
    progress.add_thumbnail(creator_id, rel)


def _search(pool: list[dict], style, creator_a: str, creator_b: str, clip_min: float, clip_max: float):
    return beam_search(
        pool,
        score_transition,
        creator_a=creator_a,
        creator_b=creator_b,
        beam_width=8,
        clip_min=clip_min,
        clip_max=clip_max,
        min_clips=style.min_clips,
        max_clips=style.max_clips,
        ideal_body_min=style.ideal_body_min,
        ideal_body_max=style.ideal_body_max,
        accept_body_min=style.accept_body_min,
        accept_body_max=style.accept_body_max,
    )


def _apply_editorial_split(seq: list[dict]) -> list[dict]:
    if len(seq) < 4:
        return seq
    if seq[2]["creatorId"] == seq[3]["creatorId"]:
        return seq
    edited = [dict(clip) for clip in seq]
    edited[2]["splitGroup"] = "editorial-split"
    edited[3]["splitGroup"] = "editorial-split"
    return edited


def _public_match(name: str) -> str:
    """Keep the winning profile name. Do not rename it to a different match."""
    return name


def _timeline_payload(
    *,
    job_id: str,
    style_name: str,
    creators: list[dict],
    clips: list[dict],
    soundtrack: Path,
    duration: float,
    width: int,
    height: int,
    titles: list[dict],
) -> dict:
    public_clips = []
    for clip in clips:
        public_clips.append(
            {
                "shotId": clip["id"],
                "creatorId": clip["creatorId"],
                "sourcePath": clip["sourcePath"],
                "sourceStart": clip["sourceStart"],
                "sourceEnd": clip["sourceEnd"],
                "timelineStart": clip.get("timelineStart"),
                "timelineEnd": clip.get("timelineEnd"),
                "playbackRate": 1.0,
                "matchType": clip.get("matchType"),
                "transitionScore": clip.get("transitionScore"),
                "splitGroup": clip.get("splitGroup"),
            }
        )
    return {
        "id": job_id,
        "style": style_name,
        "duration": round(duration, 3),
        "fps": 30,
        "width": width,
        "height": height,
        "creators": creators,
        "soundtrack": {"path": str(soundtrack), "startTime": 0, "volume": 0.85},
        "clips": public_clips,
        "titles": titles,
    }


def _connections(clips: list[dict], out_dir: Path, creator_a_id: str, creator_b_id: str) -> list[dict]:
    connections = []
    pairs = []
    index = 0
    while index < len(clips) - 1:
        current = clips[index]
        nxt = clips[index + 1]
        if current.get("splitGroup") and current.get("splitGroup") == nxt.get("splitGroup"):
            pairs.append((current, nxt, float(current.get("timelineStart") or 0)))
            index += 2
            if index < len(clips):
                following = clips[index]
                pairs.append((nxt, following, float(following.get("timelineStart") or 0)))
            continue
        pairs.append((current, nxt, float(nxt.get("timelineStart") or 0)))
        index += 1
    frames = out_dir / "frames"
    frames.mkdir(parents=True, exist_ok=True)
    for number, (left, right, at) in enumerate(pairs, start=1):
        scored = score_transition(left, right)
        out_name = f"conn-{number:02d}-out.jpg"
        in_name = f"conn-{number:02d}-in.jpg"
        shutil.copyfile(left["exitFrame"], frames / out_name)
        shutil.copyfile(right["entryFrame"], frames / in_name)
        outgoing = str((frames / out_name).resolve())
        incoming = str((frames / in_name).resolve())
        sides = {
            left["creatorId"]: {
                "creatorId": left["creatorId"],
                "frame": outgoing,
                "timestamp": round(float(left.get("exitTime", left["sourceEnd"])), 3),
                "video": left["sourcePath"],
            },
            right["creatorId"]: {
                "creatorId": right["creatorId"],
                "frame": incoming,
                "timestamp": round(float(right.get("entryTime", right["sourceStart"])), 3),
                "video": right["sourcePath"],
            },
        }
        connections.append(
            {
                "fromShotId": left["id"],
                "toShotId": right["id"],
                "fromCreatorId": left["creatorId"],
                "toCreatorId": right["creatorId"],
                "timelineTime": round(at, 3),
                "matchType": scored["matchType"],
                "score": scored["score"],
                "componentScores": scored["componentScores"],
                "penalties": scored["penalties"],
                "explanation": scored["explanation"],
                "outgoingFrame": outgoing,
                "incomingFrame": incoming,
                "creatorA": sides.get(creator_a_id),
                "creatorB": sides.get(creator_b_id),
                "sourceStart": left["sourceStart"],
                "sourceEnd": right["sourceEnd"],
            }
        )
    return connections


def _relative_to_out(path: str, root: Path) -> str:
    try:
        return Path(path).resolve().relative_to(root).as_posix()
    except ValueError:
        return Path(path).name


def _relativize_frames(connections: list[dict], out_dir: Path) -> list[dict]:
    root = out_dir.resolve()
    rewritten = []
    for item in connections:
        copy = dict(item)
        for key in ("outgoingFrame", "incomingFrame"):
            copy[key] = _relative_to_out(copy[key], root)
        for side_key in ("creatorA", "creatorB"):
            side = copy.get(side_key)
            if isinstance(side, dict) and side.get("frame"):
                updated = dict(side)
                updated["frame"] = _relative_to_out(side["frame"], root)
                copy[side_key] = updated
        rewritten.append(copy)
    return rewritten


def _annotate_matches(clips: list[dict]) -> None:
    previous = None
    for clip in clips:
        if previous is None or (clip.get("splitGroup") and clip.get("splitGroup") == previous.get("splitGroup") and clip is not previous):
            if previous is not None and clip.get("splitGroup"):
                scored = score_transition(previous, clip)
                clip["matchType"] = _public_match(scored["matchType"])
                clip["transitionScore"] = scored["score"]
                previous["matchType"] = clip["matchType"]
                previous["transitionScore"] = clip["transitionScore"]
            previous = clip
            continue
        scored = score_transition(previous, clip)
        clip["matchType"] = _public_match(scored["matchType"])
        clip["transitionScore"] = scored["score"]
        previous = clip


def quality_control(path: Path, timeline: dict) -> dict:
    if not path.is_file() or path.stat().st_size <= 0:
        return {
            "ok": False,
            "passed": False,
            "problems": ["file missing"],
            "disclaimer": "These checks are technical file checks. They are not a scientific measure of creator compatibility.",
        }
    info = probe(path)
    creators = {clip["creatorId"] for clip in timeline["clips"]}
    expected = {item["id"] for item in timeline["creators"]}
    problems = []
    if info["width"] != timeline["width"] or info["height"] != timeline["height"]:
        problems.append(f"resolution {info['width']}x{info['height']}")
    if abs(info["width"] / info["height"] - 9 / 16) > 0.02:
        problems.append("aspect ratio is not 9:16")
    style = get_style(str(timeline.get("style") or "cinematic"))
    lo = style.accept_body_min
    hi = style.accept_body_max + TITLE_DURATION + 0.6
    if not (lo - 0.4 <= info["duration"] <= hi):
        problems.append(f"duration {info['duration']:.2f}s is outside {lo:.0f}-{hi:.0f}s")
    if info.get("videoCodec") != "h264":
        problems.append(f"video codec {info.get('videoCodec')}")
    if info.get("audioCodec") != "aac":
        problems.append(f"audio codec {info.get('audioCodec')}")
    if creators != expected:
        problems.append(f"creators present {sorted(creators)}")
    if any(float(clip["sourceEnd"]) <= float(clip["sourceStart"]) for clip in timeline["clips"]):
        problems.append("zero-length source span")
    return {
        "ok": not problems,
        "passed": not problems,
        "problems": problems,
        "disclaimer": "These checks are technical file checks. They are not a scientific measure of creator compatibility.",
        "duration": info["duration"],
        "width": info["width"],
        "height": info["height"],
        "videoCodec": info.get("videoCodec"),
        "audioCodec": info.get("audioCodec"),
    }


def run_remix(
    *,
    job_id: str,
    creator_a: dict,
    creator_b: dict,
    style_name: str,
    soundtrack: Path | None,
    cache_dir: Path,
    out_dir: Path,
    repo_root: Path,
    width: int = 720,
    height: int = 1280,
    progress_file: Path | None = None,
    cancel: threading.Event | None = None,
) -> dict:
    require_tools()
    style = get_style(style_name)
    out_dir.mkdir(parents=True, exist_ok=True)
    progress = Progress(progress_file or (out_dir / "status.json"), out_dir / "status.json")
    try:
        progress.update("VALIDATING_ASSETS", "Checking footage and soundtrack")
        _check_cancel(cancel)
        videos_a = list_videos(Path(creator_a["videoDir"]))
        videos_b = list_videos(Path(creator_b["videoDir"]))
        if len(videos_a) < 1 or len(videos_b) < 1:
            raise RemixError("INSUFFICIENT_FOOTAGE", "Each creator needs at least one video")
        music = resolve_soundtrack(style_name, soundtrack, repo_root, out_dir)
        progress.update(
            "ANALYZING_FOOTAGE",
            f"Reading {len(videos_a) + len(videos_b)} videos",
            videosTotal=len(videos_a) + len(videos_b),
        )
        pool: list[dict] = []
        shots = 0
        cache_hits = 0
        processed = 0
        for creator, videos in ((creator_a, videos_a), (creator_b, videos_b)):
            for video in videos:
                _check_cancel(cancel)
                progress.update("EXTRACTING_FEATURES", f"Features for {video.name}", videosProcessed=processed)
                found, shot_count, hit = analyze_video(
                    video,
                    creator_id=creator["id"],
                    cache_dir=cache_dir,
                    out_dir=out_dir,
                    progress=progress,
                )
                pool.extend(found)
                shots += shot_count
                cache_hits += int(hit)
                processed += 1
                progress.update(videosProcessed=processed, shotsFound=shots, candidates=len(pool))
        if cache_hits:
            progress.update(message=f"Reused cached analysis for {cache_hits} video(s)")
        _check_cancel(cancel)
        progress.update("FINDING_MATCH_CUTS", "Scoring exit frame against the next entry frame", candidates=len(pool))
        seq = _search(pool, style, creator_a["id"], creator_b["id"], style.clip_min, style.clip_max)
        relaxed = False
        if not seq:
            relaxed = True
            seq = _search(pool, style, creator_a["id"], creator_b["id"], 0.9, 2.6)
        if len(seq) < 4:
            raise RemixError(
                "INSUFFICIENT_FOOTAGE",
                f"Only {len(seq)} clips fit the edit. Need a longer alternating sequence. Candidates: {len(pool)}.",
            )
        if style.split_screen:
            seq = _apply_editorial_split(seq)
        _annotate_matches(seq)
        match_types = []
        for clip in seq:
            label = clip.get("matchType")
            if label and label not in match_types:
                match_types.append(label)
        progress.update("OPTIMIZING_SEQUENCE", f"Selected {len(seq)} clips", matchTypesFound=match_types)
        _check_cancel(cancel)
        progress.update("SYNCHRONIZING_AUDIO", f"Beat alignment on {music.name}")
        pcm, sample_rate = decode_mono_f32(music, max_seconds=30.0)
        beats = estimate_beats(pcm, sample_rate)
        aligned, _body, nudges = align_clips_to_beats(
            seq,
            beats,
            max_nudge=min(0.25, style.beat_window),
            min_duration=max(0.7, style.clip_min - 0.35),
            max_duration=style.clip_max + 0.35,
        )
        handle_a = _display_handle(creator_a["handle"])
        handle_b = _display_handle(creator_b["handle"])
        creators = [
            {"id": creator_a["id"], "name": creator_a["name"], "handle": handle_a},
            {"id": creator_b["id"], "name": creator_b["name"], "handle": handle_b},
        ]
        titles = [
            {"text": "cameo.", "startTime": None, "duration": TITLE_DURATION, "style": "end-card"},
            {"text": f"{handle_a} × {handle_b}", "startTime": None, "duration": TITLE_DURATION, "style": "end-card"},
            {"text": "TWO PERSPECTIVES. ONE CUT.", "startTime": None, "duration": TITLE_DURATION, "style": "end-card"},
        ]
        progress.update("RENDERING", "Rendering remix and random-cut baseline", beatNudges=nudges)
        _check_cancel(cancel)
        remix_path = out_dir / "remix.mp4"
        duration = render_timeline(
            aligned,
            music,
            remix_path,
            width=width,
            height=height,
            handle_a=handle_a,
            handle_b=handle_b,
            work_dir=out_dir / "build" / "remix",
        )
        for title in titles:
            title["startTime"] = round(max(0.0, duration - TITLE_DURATION), 3)
        timeline = _timeline_payload(
            job_id=job_id,
            style_name=style_name,
            creators=creators,
            clips=aligned,
            soundtrack=music,
            duration=duration,
            width=width,
            height=height,
            titles=titles,
        )
        timeline["constraintRelaxation"] = relaxed
        timeline["beatNudges"] = nudges
        write_json(out_dir / "timeline.json", timeline)

        baseline_seq = random_alternating(
            pool,
            creator_a=creator_a["id"],
            creator_b=creator_b["id"],
            n_clips=len([clip for clip in aligned if not clip.get("splitGroup")]) or len(aligned),
            clip_min=style.clip_min if not relaxed else 0.9,
            clip_max=style.clip_max if not relaxed else 2.6,
            min_clips=max(4, style.min_clips - 2),
            max_clips=style.max_clips,
            accept_body_min=style.accept_body_min,
            accept_body_max=style.accept_body_max,
            seed=2026,
        )
        baseline_path = out_dir / "baseline.mp4"
        if len(baseline_seq) >= 4:
            try:
                base_aligned, _, base_nudges = align_clips_to_beats(
                    baseline_seq,
                    beats,
                    max_nudge=0.2,
                    min_duration=0.7,
                    max_duration=2.8,
                )
                _annotate_matches(base_aligned)
                base_duration = render_timeline(
                    base_aligned,
                    music,
                    baseline_path,
                    width=width,
                    height=height,
                    handle_a=handle_a,
                    handle_b=handle_b,
                    work_dir=out_dir / "build" / "baseline",
                )
                baseline_timeline = _timeline_payload(
                    job_id=job_id + "-baseline",
                    style_name=style_name,
                    creators=creators,
                    clips=base_aligned,
                    soundtrack=music,
                    duration=base_duration,
                    width=width,
                    height=height,
                    titles=titles,
                )
                baseline_timeline["kind"] = "random-alternating-baseline"
                baseline_timeline["beatNudges"] = base_nudges
                write_json(out_dir / "timeline-baseline.json", baseline_timeline)
            except Exception as exc:
                write_json(out_dir / "baseline-error.json", {"error": str(exc)})
        connections = _connections(aligned, out_dir, creator_a["id"], creator_b["id"])
        _check_cancel(cancel)
        try:
            connections = enrich_connections(connections)
        except Exception:
            pass
        connections = _relativize_frames(connections, out_dir)
        write_json(out_dir / "connections.json", {"connections": connections})
        progress.update("QUALITY_CONTROL", "Checking the rendered file")
        qc = quality_control(remix_path, timeline)
        write_json(out_dir / "qc.json", qc)
        if not qc["ok"]:
            raise RemixError("FAILED", "Quality control failed: " + "; ".join(qc["problems"]))
        progress.update(
            "COMPLETED",
            f"Remix ready ({qc['duration']:.1f}s, {len(aligned)} clips)",
            matchTypesFound=match_types,
            output=remix_path.name,
            baseline=baseline_path.name if baseline_path.is_file() else None,
        )
        return {"jobId": job_id, "output": str(remix_path), "qc": qc, "matchTypes": match_types}
    except RemixError as exc:
        progress.update(exc.state, str(exc), error=str(exc))
        raise
    except Exception as exc:
        progress.update("FAILED", str(exc), error=str(exc))
        raise RemixError("FAILED", str(exc)) from exc
