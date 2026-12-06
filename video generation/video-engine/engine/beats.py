"""Energy-onset beats and cut nudging. No librosa and no torch."""

from __future__ import annotations

import numpy as np


def estimate_beats(pcm: np.ndarray, sample_rate: int, min_interval: float = 0.28) -> list[float]:
    """Peak-pick half-wave energy onsets. Returns times in seconds."""
    samples = np.asarray(pcm, dtype=np.float64).reshape(-1)
    if samples.size < sample_rate // 4:
        return []
    samples = samples - float(samples.mean())
    window = 1024
    hop = 512
    if samples.size < window:
        return []
    frame_count = 1 + (samples.size - window) // hop
    energy = np.empty(frame_count, dtype=np.float64)
    for index in range(frame_count):
        frame = samples[index * hop : index * hop + window]
        energy[index] = float(np.dot(frame, frame) / window)
    diff = np.diff(energy, prepend=energy[0])
    onset = np.maximum(diff, 0.0)
    onset = np.convolve(onset, np.array([0.25, 0.5, 0.25]), mode="same")
    positive = onset[onset > 1e-8]
    if positive.size == 0:
        return []
    threshold = float(np.percentile(positive, 72))
    min_frames = max(1, int(min_interval * sample_rate / hop))
    beats: list[float] = []
    last = -min_frames
    for index in range(1, frame_count - 1):
        if onset[index] < threshold:
            continue
        if onset[index] < onset[index - 1] or onset[index] < onset[index + 1]:
            continue
        if index - last < min_frames:
            if beats and onset[index] > onset[last]:
                beats[-1] = index * hop / sample_rate
                last = index
            continue
        beats.append(index * hop / sample_rate)
        last = index
    return beats


def nearest_beat(time_s: float, beat_times, max_nudge: float) -> float | None:
    best = None
    best_abs = None
    for beat in beat_times:
        delta = float(beat) - float(time_s)
        distance = abs(delta)
        if distance <= max_nudge + 1e-9 and (best_abs is None or distance < best_abs - 1e-12):
            best = float(beat)
            best_abs = distance
    return best


def nudge_cut_times(
    cut_times,
    beat_times,
    *,
    total: float,
    max_nudge: float = 0.25,
    min_duration: float = 0.4,
    max_duration: float | None = None,
) -> list[float]:
    """Move interior cuts onto nearby beats without breaking duration limits.

    The final boundary stays put, so the sequence duration does not change.
    A proposed nudge is rejected when any resulting clip would be too short
    or, when given, too long.
    """
    cuts = [float(t) for t in cut_times]
    total_f = float(total)
    for index, _time_s in enumerate(list(cuts)):
        target = nearest_beat(cuts[index], beat_times, max_nudge)
        if target is None or abs(target - cuts[index]) < 1e-4:
            continue
        proposed = list(cuts)
        proposed[index] = target
        if _cuts_valid(proposed, total_f, min_duration, max_duration):
            cuts = proposed
    return cuts


def _cuts_valid(cuts, total: float, min_duration: float, max_duration: float | None) -> bool:
    edges = [0.0] + list(cuts) + [float(total)]
    previous = 0.0
    for edge in edges[1:]:
        if edge <= previous + 1e-6:
            return False
        duration = edge - previous
        if duration < min_duration - 1e-6:
            return False
        if max_duration is not None and duration > max_duration + 1e-6:
            return False
        previous = edge
    return previous <= float(total) + 1e-6


def durations_from_cuts(cuts, total: float) -> list[float]:
    edges = [0.0] + [float(c) for c in cuts] + [float(total)]
    return [edges[index + 1] - edges[index] for index in range(len(edges) - 1)]


def group_blocks(clips: list[dict]) -> list[dict]:
    blocks = []
    index = 0
    while index < len(clips):
        current = clips[index]
        group = current.get("splitGroup")
        if group and index + 1 < len(clips) and clips[index + 1].get("splitGroup") == group:
            duration = min(float(current["duration"]), float(clips[index + 1]["duration"]))
            blocks.append({"duration": duration, "clips": [current, clips[index + 1]]})
            index += 2
        else:
            blocks.append({"duration": float(current["duration"]), "clips": [current]})
            index += 1
    return blocks


def _retime_bounds(clip: dict, new_duration: float, min_duration: float):
    start = float(clip["sourceStart"])
    end = float(clip["sourceEnd"])
    shot_start = float(clip.get("shotStart", start))
    shot_end = float(clip.get("shotEnd", end))
    end_keep_start = start + new_duration
    if start >= shot_start - 1e-3 and end_keep_start <= shot_end + 1e-3 and new_duration >= min_duration - 1e-6:
        return start, end_keep_start
    start_keep_end = end - new_duration
    if start_keep_end >= shot_start - 1e-3 and end <= shot_end + 1e-3 and new_duration >= min_duration - 1e-6:
        return start_keep_end, end
    return None


def _can_retime(blocks, new_durations, min_duration: float) -> bool:
    for block, new_duration in zip(blocks, new_durations):
        for clip in block["clips"]:
            if _retime_bounds(clip, float(new_duration), min_duration) is None:
                return False
    return True


def assign_timeline(clips: list[dict]) -> tuple[list[dict], float]:
    """Write timelineStart/timelineEnd. Split pairs share one interval."""
    blocks = group_blocks(clips)
    laid: list[dict] = []
    cursor = 0.0
    for block in blocks:
        duration = float(block["duration"])
        for clip in block["clips"]:
            clip["duration"] = round(duration, 3)
            clip["timelineStart"] = round(cursor, 3)
            clip["timelineEnd"] = round(cursor + duration, 3)
            laid.append(clip)
        cursor += duration
    return laid, cursor


def align_clips_to_beats(
    clips: list[dict],
    beat_times,
    *,
    max_nudge: float,
    min_duration: float,
    max_duration: float,
) -> tuple[list[dict], float, list[dict]]:
    """Nudge block boundaries onto beats when each source span allows it.

    Total duration is unchanged. Split-screen pairs move together.
    """
    blocks = group_blocks(clips)
    if len(blocks) < 2:
        laid, total = assign_timeline(clips)
        return laid, total, []
    durations = [float(block["duration"]) for block in blocks]
    total = float(sum(durations))
    cuts: list[float] = []
    cursor = 0.0
    for duration in durations[:-1]:
        cursor += duration
        cuts.append(cursor)
    current = list(cuts)
    applied = []
    original = list(cuts)
    for index in range(len(current)):
        before = current[index]
        target = nearest_beat(before, beat_times, max_nudge)
        if target is None or abs(target - before) < 1e-4:
            continue
        proposed = list(current)
        proposed[index] = target
        if not _cuts_valid(proposed, total, min_duration, max_duration):
            continue
        new_durations = durations_from_cuts(proposed, total)
        if not _can_retime(blocks, new_durations, min_duration):
            continue
        current = proposed
        applied.append({"index": index, "from": round(before, 3), "to": round(target, 3), "original": round(original[index], 3)})
    final_durations = durations_from_cuts(current, total)
    for block, new_duration in zip(blocks, final_durations):
        for clip in block["clips"]:
            bounds = _retime_bounds(clip, float(new_duration), min_duration)
            if bounds is None:
                continue
            start, end = bounds
            clip["sourceStart"] = round(start, 3)
            clip["sourceEnd"] = round(end, 3)
            clip["duration"] = round(end - start, 3)
        block["duration"] = float(new_duration)
    laid, laid_total = assign_timeline(clips)
    return laid, laid_total, applied
