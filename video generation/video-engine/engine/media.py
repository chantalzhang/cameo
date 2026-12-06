"""ffprobe, frame grabs, and soundtrack decoding."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import numpy as np

VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".mkv", ".webm"}


class MediaError(RuntimeError):
    pass


def require_tools() -> None:
    missing = [name for name in ("ffmpeg", "ffprobe") if shutil.which(name) is None]
    if missing:
        raise MediaError("Required tool not on PATH: " + ", ".join(missing))


def run_command(args: list[str], timeout: int = 180) -> subprocess.CompletedProcess:
    try:
        completed = subprocess.run(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaError(f"Command timed out: {args[0]}") from exc
    if completed.returncode != 0:
        err = completed.stderr.decode("utf-8", "replace").strip()
        tail = err[-1200:] if err else f"exit {completed.returncode}"
        raise MediaError(tail)
    return completed


def probe_file(path: Path) -> dict:
    """Metadata for a video or audio file. Missing streams are None."""
    completed = run_command(
        [
            "ffprobe",
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ],
        timeout=60,
    )
    try:
        payload = json.loads(completed.stdout.decode("utf-8"))
    except json.JSONDecodeError as exc:
        raise MediaError(f"ffprobe returned invalid JSON for {path.name}") from exc
    video = None
    audio = None
    for stream in payload.get("streams") or []:
        if stream.get("codec_type") == "video" and video is None:
            video = stream
        elif stream.get("codec_type") == "audio" and audio is None:
            audio = stream
    fmt = payload.get("format") or {}
    duration = 0.0
    if fmt.get("duration") is not None:
        duration = float(fmt["duration"])
    elif video is not None and video.get("duration") is not None:
        duration = float(video["duration"])
    elif audio is not None and audio.get("duration") is not None:
        duration = float(audio["duration"])
    return {
        "duration": duration,
        "width": 0 if video is None else int(video.get("width") or 0),
        "height": 0 if video is None else int(video.get("height") or 0),
        "fps": 0.0 if video is None else _rate(video.get("r_frame_rate") or video.get("avg_frame_rate")),
        "videoCodec": None if video is None else video.get("codec_name"),
        "audioCodec": None if audio is None else audio.get("codec_name"),
    }


def probe(path: Path) -> dict:
    info = probe_file(path)
    if not info["videoCodec"]:
        raise MediaError(f"No video stream in {path.name}")
    return info


def media_duration(path: Path) -> float:
    """Seconds for a video or audio-only file."""
    return float(probe_file(path)["duration"])


def _rate(value) -> float:
    if not value or value == "0/0":
        return 0.0
    text = str(value)
    if "/" in text:
        num, den = text.split("/", 1)
        den_f = float(den)
        if den_f == 0:
            return 0.0
        return float(num) / den_f
    return float(text)


def list_videos(directory: Path) -> list[Path]:
    if not directory.is_dir():
        raise MediaError(f"Creator directory does not exist: {directory}")
    files = [
        path
        for path in directory.iterdir()
        if path.is_file() and path.suffix.lower() in VIDEO_EXTENSIONS and not path.name.startswith(".")
    ]
    return sorted(files, key=lambda path: path.name.lower())


def grab_frame(video: Path, time_s: float, width: int = 480):
    """Decode one JPEG frame via ffmpeg and return a BGR ndarray."""
    import cv2

    time_s = max(0.0, float(time_s))
    completed = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-ss",
            f"{time_s:.3f}",
            "-i",
            str(video),
            "-frames:v",
            "1",
            "-vf",
            f"scale={int(width)}:-2",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "-q:v",
            "3",
            "pipe:1",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        timeout=60,
    )
    if completed.returncode != 0 or not completed.stdout:
        err = completed.stderr.decode("utf-8", "replace")[-400:]
        raise MediaError(f"Could not grab frame at {time_s:.3f}s from {video.name}: {err}")
    image = cv2.imdecode(np.frombuffer(completed.stdout, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise MediaError(f"Could not decode frame at {time_s:.3f}s from {video.name}")
    return image


def save_jpeg(image, path: Path, quality: int = 85) -> None:
    import cv2

    path.parent.mkdir(parents=True, exist_ok=True)
    ok = cv2.imwrite(str(path), image, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    if not ok:
        raise MediaError(f"Could not write {path}")


def decode_mono_f32(path: Path, sample_rate: int = 22050, max_seconds: float = 30.0) -> tuple[np.ndarray, int]:
    completed = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-i",
            str(path),
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-t",
            f"{max_seconds:.3f}",
            "-f",
            "f32le",
            "pipe:1",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        timeout=60,
    )
    if completed.returncode != 0:
        err = completed.stderr.decode("utf-8", "replace")[-400:]
        raise MediaError(f"Could not decode audio: {err}")
    if len(completed.stdout) < 8:
        return np.zeros(0, dtype=np.float32), sample_rate
    pcm = np.frombuffer(completed.stdout, dtype=np.float32).copy()
    return pcm, sample_rate


def _write_wav_mono(path: Path, mix: np.ndarray, sample_rate: int) -> None:
    import wave

    pcm = (np.clip(mix, -1.0, 1.0) * 32767.0).astype(np.int16)
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(sample_rate)
        handle.writeframes(pcm.tobytes())


def write_original_bed(path: Path, duration: float = 20.0, sample_rate: int = 44100) -> None:
    """Original sine-pad plus noise percussion. This is not a copied recording."""
    count = int(duration * sample_rate)
    t = np.arange(count, dtype=np.float64) / sample_rate
    pad = (
        0.12 * np.sin(2 * np.pi * 110.0 * t)
        + 0.08 * np.sin(2 * np.pi * 164.81 * t)
        + 0.05 * np.sin(2 * np.pi * 246.94 * t)
    )
    pad *= 0.75 + 0.25 * np.sin(2 * np.pi * 0.08 * t)
    rng = np.random.default_rng(2026)
    noise = rng.standard_normal(count)
    phase = np.mod(t, 0.5)
    percussion = noise * np.exp(-phase * 22.0) * 0.15
    tick = np.sin(2 * np.pi * 880.0 * t) * np.exp(-np.mod(t, 1.0) * 30.0) * 0.04
    _write_wav_mono(path, pad + percussion + tick, sample_rate)


def write_editorial_pulse_bed(path: Path, duration: float = 20.0, sample_rate: int = 44100) -> None:
    """Brighter pulse bed for editorial / pulse styles (still royalty-free synthesis)."""
    count = int(duration * sample_rate)
    t = np.arange(count, dtype=np.float64) / sample_rate
    beat = 0.5
    bass = 0.1 * np.sin(2 * np.pi * 55.0 * t)
    pluck = 0.07 * np.sin(2 * np.pi * 220.0 * t) * (0.4 + 0.6 * np.sin(2 * np.pi * (1.0 / beat) * t))
    rng = np.random.default_rng(4040)
    hat = rng.standard_normal(count) * np.exp(-np.mod(t, beat / 2.0) * 40.0) * 0.12
    kick_env = np.exp(-np.mod(t, beat) * 18.0)
    kick = np.sin(2 * np.pi * 75.0 * t) * kick_env * 0.18
    _write_wav_mono(path, bass + pluck + hat + kick, sample_rate)


def encode_bed_wav_to_m4a(wav: Path, m4a: Path) -> None:
    """Encode a mono wav bed without accidental attenuation."""
    run_command(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-i",
            str(wav),
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-movflags",
            "+faststart",
            str(m4a),
        ],
        timeout=60,
    )
