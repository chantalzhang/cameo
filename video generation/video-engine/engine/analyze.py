"""Detect shots and cache per-video features."""

from __future__ import annotations

import copy
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from engine import ANALYSIS_VERSION
from engine.cache import entry_dir, file_sha256, load_analysis, save_analysis
from engine.detect import candidate_windows, detect_shots
from engine.features import describe_segment
from engine.media import grab_frame, probe, save_jpeg
from engine.segments import limit_candidates

CANDIDATE_CAP = 24


def _qtime(value: float) -> float:
    return round(float(value), 3)


def stamp_creator(payload: dict, creator_id: str, source_path: Path) -> dict:
    candidates = []
    for cand in payload.get("candidates") or []:
        item = copy.deepcopy(cand)
        item["creatorId"] = creator_id
        item["sourcePath"] = str(source_path)
        candidates.append(item)
    return {
        "sha256": payload["sha256"],
        "duration": payload["duration"],
        "width": payload.get("width") or 0,
        "height": payload.get("height") or 0,
        "shots": payload.get("shots") or [],
        "candidates": candidates,
        "thumb": payload.get("thumb"),
        "cached": True,
    }


def load_cached(video: Path, creator_id: str, cache_dir: Path) -> dict | None:
    digest = file_sha256(video)
    payload = load_analysis(cache_dir, digest)
    if payload is None:
        return None
    stamped = stamp_creator(payload, creator_id, video)
    stamped["cached"] = True
    return stamped


def detect_only(video: Path) -> dict:
    meta = probe(video)
    shots = detect_shots(video, meta["duration"])
    return {"meta": meta, "shots": shots, "sha256": file_sha256(video)}


def extract_features(video: Path, creator_id: str, cache_dir: Path, detected: dict) -> dict:
    digest = detected["sha256"]
    meta = detected["meta"]
    shots = detected["shots"]
    folder = entry_dir(cache_dir, digest)
    frames_dir = folder / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    shells = []
    for shot_index, shot_start, shot_end, left, right in candidate_windows(shots):
        duration = round(right - left, 3)
        if duration <= 0:
            continue
        entry_time = _qtime(left + min(0.04, duration * 0.08))
        exit_time = _qtime(right - min(0.04, duration * 0.08))
        if exit_time <= entry_time:
            exit_time = _qtime(min(meta["duration"], left + duration * 0.5))
        flow_time = _qtime(min(entry_time + 0.28, exit_time))
        shells.append(
            {
                "id": f"{digest[:10]}:{int(round(left * 1000))}-{int(round(right * 1000))}",
                "parentShotId": f"{digest[:10]}:shot{shot_index}",
                "creatorId": creator_id,
                "sourcePath": str(video),
                "sourceStart": _qtime(left),
                "sourceEnd": _qtime(right),
                "shotStart": _qtime(shot_start),
                "shotEnd": _qtime(shot_end),
                "duration": duration,
                "entryTime": entry_time,
                "exitTime": exit_time,
                "flowTime": flow_time,
            }
        )
    shells = limit_candidates(shells, CANDIDATE_CAP)
    times = {_qtime(meta["duration"] / 2.0)}
    for shell in shells:
        times.add(shell["entryTime"])
        times.add(shell["exitTime"])
        times.add(shell["flowTime"])
    images = _grab_many(video, sorted(times))
    thumb_path = folder / "thumb.jpg"
    mid = _qtime(meta["duration"] / 2.0)
    if images.get(mid) is not None:
        save_jpeg(images[mid], thumb_path)
    candidates = []
    for shell in shells:
        entry = images.get(shell["entryTime"])
        exit_frame = images.get(shell["exitTime"])
        if entry is None or exit_frame is None:
            continue
        flow = None
        if shell["flowTime"] - shell["entryTime"] >= 0.08:
            flow = images.get(shell["flowTime"])
        features = describe_segment(entry, exit_frame, flow, shell["duration"])
        entry_path = frames_dir / f"{shell['id'].replace(':', '_')}_entry.jpg"
        exit_path = frames_dir / f"{shell['id'].replace(':', '_')}_exit.jpg"
        save_jpeg(entry, entry_path)
        save_jpeg(exit_frame, exit_path)
        cand = dict(shell)
        cand.pop("flowTime", None)
        cand.update(features)
        cand["entryFrame"] = str(entry_path.resolve())
        cand["exitFrame"] = str(exit_path.resolve())
        candidates.append(cand)
    payload = {
        "analysisVersion": ANALYSIS_VERSION,
        "sha256": digest,
        "sourcePath": str(video),
        "duration": meta["duration"],
        "width": meta["width"],
        "height": meta["height"],
        "fps": meta["fps"],
        "shots": [{"start": _qtime(start), "end": _qtime(end)} for start, end in shots],
        "thumb": str(thumb_path.resolve()) if thumb_path.is_file() else None,
        "candidates": candidates,
    }
    save_analysis(cache_dir, payload)
    stamped = stamp_creator(payload, creator_id, video)
    stamped["cached"] = False
    return stamped


def _grab_many(video: Path, times: list[float]) -> dict[float, object]:
    def work(time_s: float):
        try:
            return time_s, grab_frame(video, time_s)
        except Exception:
            return time_s, None

    images = {}
    workers = min(4, max(1, len(times)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for time_s, image in pool.map(work, times):
            images[time_s] = image
    return images
