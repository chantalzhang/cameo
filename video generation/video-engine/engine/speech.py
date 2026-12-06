"""Snap candidate windows onto pauses so a cut does not bisect a word."""

from __future__ import annotations

import json
from pathlib import Path

PAUSE_GAP = 0.22
MIN_LEN = 1.05
MAX_LEN = 4.2


def load_words(video: Path) -> list[tuple[float, float]]:
    sidecar = video.with_suffix(".words.json")
    if not sidecar.is_file():
        return []
    raw = json.loads(sidecar.read_text(encoding="utf-8"))
    words = []
    for item in raw:
        start = float(item[0])
        end = float(item[1])
        if end > start:
            words.append((start, end))
    return words


def pause_points(words: list[tuple[float, float]], duration: float) -> list[float]:
    points = [0.0, float(duration)]
    if not words:
        return points
    if words[0][0] > 0.05:
        points.append(float(words[0][0]))
    for left, right in zip(words, words[1:]):
        if right[0] - left[1] >= PAUSE_GAP:
            points.append(float(left[1]))
            points.append(float(right[0]))
    points.append(float(words[-1][1]))
    return sorted(set(round(p, 3) for p in points if 0 <= p <= duration + 0.05))


def _inside_word(t: float, words: list[tuple[float, float]]) -> tuple[float, float] | None:
    for start, end in words:
        if start - 0.02 <= t <= end + 0.02:
            return start, end
    return None


def snap_range(
    start: float,
    end: float,
    words: list[tuple[float, float]],
    duration: float,
) -> tuple[float, float] | None:
    """Move edges out of words onto the nearest pause. Drop the window if it cannot."""
    if not words:
        return (round(start, 3), round(end, 3))
    points = pause_points(words, duration)
    left = float(start)
    right = float(end)
    hit = _inside_word(left, words)
    if hit is not None:
        before = [p for p in points if p <= hit[0] + 1e-3]
        after = [p for p in points if p >= hit[1] - 1e-3]
        left = before[-1] if before else after[0]
    hit = _inside_word(right, words)
    if hit is not None:
        before = [p for p in points if p <= hit[0] + 1e-3]
        after = [p for p in points if p >= hit[1] - 1e-3]
        right = after[0] if after else before[-1]
    if right - left < MIN_LEN:
        # Expand to the next pause on each side when the snapped span is too short.
        earlier = [p for p in points if p <= left + 1e-3]
        later = [p for p in points if p >= right - 1e-3]
        if len(earlier) >= 2 and (right - earlier[-2]) <= MAX_LEN:
            left = earlier[-2]
        elif len(later) >= 2 and (later[1] - left) <= MAX_LEN:
            right = later[1]
    if right - left < MIN_LEN - 1e-3 or right - left > MAX_LEN + 0.05:
        return None
    if _inside_word(left + 0.03, words) or _inside_word(right - 0.03, words):
        return None
    return (round(left, 3), round(right, 3))
