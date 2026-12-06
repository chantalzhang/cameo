"""Preview render (hard cuts, black pad, one ffmpeg call) and packet images."""

from __future__ import annotations

import subprocess
from pathlib import Path

import cv2
import numpy as np


def render_preview(clips: list[tuple[str, float, float]], dest: Path, width: int = 720, height: int = 1280,
                   threads: int = 4) -> None:
    """clips: (source path, start seconds, duration seconds). One input per clip, one filtergraph."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-nostdin", "-threads", str(threads)]
    parts = []
    for k, (src, start, dur) in enumerate(clips):
        cmd += ["-ss", f"{start:.3f}", "-t", f"{dur:.3f}", "-i", src]
        parts.append(
            f"[{k}:v]scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[v{k}]"
        )
    joined = "".join(f"[v{k}]" for k in range(len(clips)))
    graph = ";".join(parts) + f";{joined}concat=n={len(clips)}:v=1:a=0[out]"
    cmd += ["-filter_complex", graph, "-map", "[out]", "-an", "-c:v", "libx264", "-preset", "ultrafast",
            "-crf", "28", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(dest)]
    result = subprocess.run(cmd, capture_output=True, timeout=300)
    if result.returncode != 0:
        raise RuntimeError(result.stderr.decode("utf-8", "replace")[-800:])


def side_by_side(exit_jpg: Path, entry_jpg: Path, scale: int = 2) -> np.ndarray:
    left, right = cv2.imread(str(exit_jpg)), cv2.imread(str(entry_jpg))
    h = max(left.shape[0], right.shape[0])

    def fit(img: np.ndarray) -> np.ndarray:
        img = cv2.resize(img, (img.shape[1] * scale, img.shape[0] * scale), interpolation=cv2.INTER_CUBIC)
        pad = h * scale - img.shape[0]
        return cv2.copyMakeBorder(img, 0, pad, 0, 0, cv2.BORDER_CONSTANT, value=(0, 0, 0))

    gap = np.full((h * scale, 6, 3), 255, dtype=np.uint8)
    return np.hstack([fit(left), gap, fit(right)])


def labelled_card(image: np.ndarray, lines: list[str]) -> np.ndarray:
    width = max(image.shape[1], 720)
    canvas = np.zeros((image.shape[0] + 18 * len(lines) + 10, width, 3), dtype=np.uint8)
    for k, line in enumerate(lines):
        cv2.putText(canvas, line[:int(width / 6.2)], (6, 16 + 18 * k), cv2.FONT_HERSHEY_SIMPLEX, 0.45,
                    (255, 255, 255), 1, cv2.LINE_AA)
    y = 18 * len(lines) + 8
    canvas[y:y + image.shape[0], :image.shape[1]] = image
    return canvas
