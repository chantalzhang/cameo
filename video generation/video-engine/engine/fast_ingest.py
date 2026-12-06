"""Cheap v2 ingest. One ffmpeg decode per video, cached by sha256 + version v2.

No CLIP, no dense optical flow, no LLM. Everything comes from one pass of
160px frames sampled at SAMPLE_FPS. Scene boundaries come from PySceneDetect's
ContentDetector fed those proxy frames directly.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import subprocess
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np

FAST_VERSION = "v2"
SAMPLE_FPS = 10
PROXY_W = 160
MAX_DECODE_SECONDS = 90.0
EXIT_LENGTHS = (1.0, 1.5, 2.0, 2.5)
MAX_SEGMENTS = 3
SEG_MIN, SEG_MAX = 1.0, 2.5
BOUNDARY_WORD_WINDOW = 1.2
SCENE_THRESHOLD = 30.0

STOPWORDS = frozenset(
    "a an and are as at be but by for from had has have he her his i if in into is it its me my no not of on "
    "or our she so that the their them then there they this to too us was we were what when which who will "
    "with you your yes oh um uh just like im its dont thats".split()
)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def entry_dir(cache_dir: Path, digest: str) -> Path:
    return Path(cache_dir) / FAST_VERSION / digest


def tokenize(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9']+", text.lower()) if w not in STOPWORDS and len(w) > 1]


def _probe(path: Path) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        capture_output=True, check=True, timeout=60,
    )
    data = json.loads(out.stdout)
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    if video is None:
        raise RuntimeError("no video stream")
    rotation = 0
    for side in video.get("side_data_list", []) or []:
        if "rotation" in side:
            rotation = int(round(float(side["rotation"])))
    rotation = rotation or int(video.get("tags", {}).get("rotate", 0) or 0)
    width, height = int(video["width"]), int(video["height"])
    if abs(rotation) % 180 == 90:
        width, height = height, width
    duration = float(data.get("format", {}).get("duration") or video.get("duration") or 0.0)
    return {
        "duration": duration,
        "width": width,
        "height": height,
        "hasAudio": any(s.get("codec_type") == "audio" for s in streams),
        "hasSubtitles": any(s.get("codec_type") == "subtitle" for s in streams),
    }


def _decode_proxy(path: Path, width: int, height: int) -> np.ndarray:
    proxy_h = max(2, int(round(PROXY_W * height / width / 2)) * 2)
    cmd = [
        "ffmpeg", "-v", "error", "-nostdin", "-threads", "1", "-t", f"{MAX_DECODE_SECONDS}", "-i", str(path),
        "-vf", f"fps={SAMPLE_FPS},scale={PROXY_W}:{proxy_h}", "-an", "-sn",
        "-pix_fmt", "bgr24", "-f", "rawvideo", "-",
    ]
    raw = subprocess.run(cmd, capture_output=True, check=True, timeout=300).stdout
    size = PROXY_W * proxy_h * 3
    count = len(raw) // size
    return np.frombuffer(raw, dtype=np.uint8, count=count * size).reshape(count, proxy_h, PROXY_W, 3)


def _scene_cuts(frames: np.ndarray) -> list[int]:
    from scenedetect.detectors import ContentDetector

    detector = ContentDetector(threshold=SCENE_THRESHOLD, min_scene_len=int(SEG_MIN * SAMPLE_FPS))
    cuts: list[int] = []
    for idx in range(len(frames)):
        cuts.extend(int(c) for c in detector.process_frame(idx, frames[idx]))
    return sorted(set(c for c in cuts if 0 < c < len(frames)))


def plan_segments(count: int, cuts: list[int]) -> list[dict]:
    """Up to MAX_SEGMENTS windows of 1.0-2.5s. Scene starts first, evenly spaced fill after."""
    fps = SAMPLE_FPS
    bounds = [0] + list(cuts) + [count]
    scenes = []
    for a, b in zip(bounds[:-1], bounds[1:]):
        start = a + (2 if a > 0 else 0)
        end = b - (2 if b < count else 0)
        if (end - start) >= SEG_MIN * fps:
            scenes.append((start, end))
    chosen: list[tuple[int, int, str]] = []
    for start, end in sorted(scenes, key=lambda s: s[1] - s[0], reverse=True)[:MAX_SEGMENTS]:
        length = min(int(SEG_MAX * fps), end - start)
        chosen.append((start, start + length, "scene"))
    if len(chosen) < MAX_SEGMENTS and count >= SEG_MIN * fps:
        want = int(SEG_MAX * fps)
        slots = MAX_SEGMENTS
        for k in range(slots):
            if len(chosen) >= MAX_SEGMENTS:
                break
            start = int((count - want) * (k + 0.5) / slots) if count > want else 0
            end = min(count, start + want)
            if end - start < SEG_MIN * fps:
                continue
            if any(start < ce and cs < end for cs, ce, _ in chosen):
                continue
            chosen.append((start, end, "even"))
    chosen.sort()
    return [{"startIdx": s, "endIdx": e, "origin": o} for s, e, o in chosen]


def _edge_vector(gray: np.ndarray) -> np.ndarray:
    edges = cv2.Canny(cv2.GaussianBlur(gray, (3, 3), 0), 80, 200)
    small = cv2.resize(edges, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    small = cv2.GaussianBlur(small, (3, 3), 0).reshape(-1)
    small -= small.mean()
    norm = float(np.linalg.norm(small))
    return small / norm if norm > 1e-6 else np.zeros_like(small)


def _frame_features(frames: np.ndarray, idx: int, neighbor: int) -> tuple[dict, np.ndarray]:
    frame = frames[idx]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1, 2], None, [3, 3, 3], [0, 180, 0, 256, 0, 256]).reshape(-1)
    hist = hist / max(float(hist.sum()), 1e-9)
    other = cv2.cvtColor(frames[neighbor], cv2.COLOR_BGR2GRAY)
    diff = cv2.absdiff(cv2.GaussianBlur(gray, (3, 3), 0), cv2.GaussianBlur(other, (3, 3), 0))
    motion = float(diff.mean()) / 255.0
    mask = diff > 20
    if mask.sum() >= 8:
        ys, xs = np.nonzero(mask)
        cx = float(xs.mean()) / gray.shape[1]
        cy = float(ys.mean()) / gray.shape[0]
        direction_valid = True
    else:
        cx = cy = 0.5
        direction_valid = False
    feats = {
        "hist": [round(float(v), 4) for v in hist],
        "brightness": round(float(gray.mean()) / 255.0, 4),
        "sharpness": round(float(cv2.Laplacian(gray, cv2.CV_64F).var()), 2),
        "motion": round(motion, 5),
        "cx": round(cx, 4),
        "cy": round(cy, 4),
        "dirValid": direction_valid,
    }
    return feats, _edge_vector(gray)


def _parse_srt(text: str) -> list[list]:
    words: list[list] = []
    pattern = re.compile(r"(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)")
    blocks = re.split(r"\n\s*\n", text.replace("\r", ""))
    for block in blocks:
        lines = block.strip().split("\n")
        for i, line in enumerate(lines):
            m = pattern.search(line)
            if not m:
                continue
            g = [int(x) for x in m.groups()]
            start = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
            end = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000
            body = re.sub(r"<[^>]+>", "", " ".join(lines[i + 1:]))
            toks = re.findall(r"[A-Za-z0-9']+", body)
            for k, tok in enumerate(toks):
                span = (end - start) / max(len(toks), 1)
                words.append([tok.lower(), round(start + k * span, 3), round(start + (k + 1) * span, 3)])
            break
    return words


def _subtitle_words(path: Path) -> list[list]:
    out = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-map", "0:s:0", "-f", "srt", "-"],
        capture_output=True, timeout=60,
    )
    if out.returncode != 0:
        return []
    return _parse_srt(out.stdout.decode("utf-8", "replace"))


def _whisper_words(path: Path) -> tuple[list[list], str]:
    """Use faster-whisper only if the package is installed and the model is already cached locally."""
    if importlib.util.find_spec("faster_whisper") is None:
        return [], "none"
    try:
        from faster_whisper import WhisperModel

        model = WhisperModel(os.environ.get("CAMEO_WHISPER_MODEL", "tiny"), device="cpu",
                             compute_type="int8", local_files_only=True)
        segments, _ = model.transcribe(str(path), word_timestamps=True, vad_filter=True)
        words = [[w.word.strip().lower(), round(w.start, 3), round(w.end, 3)] for s in segments for w in (s.words or [])]
        return words, "faster-whisper"
    except Exception:
        return [], "none"


def transcribe(path: Path, info: dict) -> tuple[list[list], str]:
    if not info["hasAudio"] and not info["hasSubtitles"]:
        return [], "none"
    if info["hasSubtitles"]:
        words = _subtitle_words(path)
        if words:
            return words, "subtitles"
    if info["hasAudio"]:
        return _whisper_words(path)
    return [], "none"


def _words_between(words: list[list], lo: float, hi: float) -> list[str]:
    return [w[0] for w in words if w[1] >= lo - 1e-6 and w[2] <= hi + 1e-6]


def ingest_video(path: Path, cache_dir: Path, digest: str | None = None) -> dict:
    """Analyze one video. Returns the cached payload; reuses it when present."""
    path = Path(path)
    digest = digest or sha256_file(path)
    folder = entry_dir(cache_dir, digest)
    meta_path = folder / "analysis.json"
    if meta_path.is_file() and (folder / "edges.npy").is_file():
        try:
            payload = json.loads(meta_path.read_text(encoding="utf-8"))
            if payload.get("version") == FAST_VERSION and payload.get("sha256") == digest:
                payload["cached"] = True
                return payload
        except json.JSONDecodeError:
            pass
    started = time.perf_counter()
    info = _probe(path)
    frames = _decode_proxy(path, info["width"], info["height"])
    count = len(frames)
    folder.mkdir(parents=True, exist_ok=True)
    plans = plan_segments(count, _scene_cuts(frames)) if count >= 3 else []
    words, source = transcribe(path, info)
    edges: list[np.ndarray] = []

    def add_frame(idx: int, neighbor: int, name: str) -> dict:
        feats, edge = _frame_features(frames, idx, neighbor)
        feats["edgeRow"] = len(edges)
        feats["frame"] = name
        edges.append(edge)
        cv2.imwrite(str(folder / name), frames[idx], [cv2.IMWRITE_JPEG_QUALITY, 85])
        return feats

    segments = []
    for n, plan in enumerate(plans):
        a, b = plan["startIdx"], plan["endIdx"]
        start, dur = a / SAMPLE_FPS, (b - a) / SAMPLE_FPS
        entry = add_frame(a, min(a + 1, count - 1), f"s{n}_entry.jpg")
        entry["words"] = _words_between(words, start, start + BOUNDARY_WORD_WINDOW)
        exits = []
        for length in EXIT_LENGTHS:
            if length > dur + 1e-6:
                continue
            idx = a + int(round(length * SAMPLE_FPS)) - 1
            feats = add_frame(idx, max(idx - 1, 0), f"s{n}_exit{int(length * 10):02d}.jpg")
            feats["length"] = length
            end_t = start + length
            feats["words"] = _words_between(words, end_t - BOUNDARY_WORD_WINDOW, end_t)
            exits.append(feats)
        segments.append({
            "id": n, "start": round(start, 2), "duration": round(dur, 2), "origin": plan["origin"],
            "entry": entry, "exits": exits,
        })
    if edges:
        np.save(folder / "edges.npy", np.stack(edges).astype(np.float16))
    else:
        np.save(folder / "edges.npy", np.zeros((0, 1024), dtype=np.float16))
    payload = {
        "version": FAST_VERSION, "sha256": digest, "path": str(path.resolve()), **info,
        "transcriptSource": source if words else "none",
        "segments": segments, "sceneCount": len(plans),
        "ingestSeconds": round(time.perf_counter() - started, 3), "cached": False,
    }
    meta_path.write_text(json.dumps(payload), encoding="utf-8")
    return payload


def _ingest_task(args: tuple[str, str]) -> dict:
    path, cache = args
    try:
        return ingest_video(Path(path), Path(cache))
    except Exception as exc:  # one bad file must not sink the batch
        return {"error": f"{type(exc).__name__}: {exc}"[:300], "path": path}


def ingest_many(paths: list[Path], cache_dir: Path, jobs: int = 4) -> list[dict]:
    tasks = [(str(p), str(cache_dir)) for p in paths]
    if jobs <= 1 or len(tasks) <= 1:
        return [_ingest_task(t) for t in tasks]
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        return list(pool.map(_ingest_task, tasks))


def load_analysis(cache_dir: Path, digest: str) -> dict | None:
    folder = entry_dir(cache_dir, digest)
    try:
        payload = json.loads((folder / "analysis.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if payload.get("version") != FAST_VERSION or not (folder / "edges.npy").is_file():
        return None
    payload["_folder"] = str(folder)
    return payload
