"""Turn detected shots into candidate subsegments.

Long shots are sliced into windows of about 1.0–2.6s. A shot that is already
short enough is kept whole. Callers that receive no detector output should
pass the full video span through `usable_shots` first.
"""

from __future__ import annotations

MIN_SEGMENT = 0.8
MAX_SEGMENT = 2.6
# Lengths sit inside the cinematic, editorial, and rhythmic clip ranges.
WINDOW_LENGTHS = (1.05, 1.50, 1.90, 2.30)
WINDOW_HOP = 1.0


def usable_shots(raw: list[tuple[float, float]], duration: float) -> list[tuple[float, float]]:
    """Drop flashes. If nothing remains, the whole video is one shot."""
    shots: list[tuple[float, float]] = []
    for start, end in raw:
        start_f = float(start)
        end_f = float(end)
        if end_f - start_f >= MIN_SEGMENT:
            shots.append((start_f, end_f))
    if not shots and duration >= MIN_SEGMENT:
        return [(0.0, float(duration))]
    return shots


def slice_ranges(start: float, end: float) -> list[tuple[float, float]]:
    """Candidate [start, end] windows inside one shot."""
    start_f = float(start)
    end_f = float(end)
    duration = end_f - start_f
    if duration < MIN_SEGMENT - 1e-6:
        return []
    ranges: list[tuple[float, float]] = []
    if duration <= MAX_SEGMENT + 1e-6:
        ranges.append((start_f, end_f))
    for length in WINDOW_LENGTHS:
        if duration + 1e-6 < length:
            continue
        if abs(duration - length) < 0.05 and duration <= MAX_SEGMENT + 1e-6:
            continue
        cursor = start_f
        guard = 0
        while cursor + length <= end_f + 1e-3 and guard < 200:
            ranges.append((round(cursor, 3), round(cursor + length, 3)))
            cursor += WINDOW_HOP
            guard += 1
        tail = end_f - length
        if tail > start_f + 0.2:
            ranges.append((round(tail, 3), round(end_f, 3)))
    unique: list[tuple[float, float]] = []
    seen: set[tuple[float, float]] = set()
    for left, right in ranges:
        if right - left < MIN_SEGMENT - 1e-6 or right - left > MAX_SEGMENT + 0.05:
            continue
        key = (round(left, 2), round(right, 2))
        if key in seen:
            continue
        seen.add(key)
        unique.append((left, right))
    return unique


def limit_candidates(candidates: list[dict], limit: int = 18) -> list[dict]:
    """Keep a spread of durations and times so one long take cannot flood the pool."""
    if len(candidates) <= limit:
        return list(candidates)
    buckets: dict[float, list[dict]] = {}
    for cand in sorted(candidates, key=lambda c: (c["sourceStart"], c["sourceEnd"])):
        buckets.setdefault(round(float(cand["duration"]), 2), []).append(cand)
    per_bucket = max(1, limit // max(1, len(buckets)))
    picked: list[dict] = []
    picked_ids: set[str] = set()
    for key in sorted(buckets):
        for cand in _even_sample(buckets[key], per_bucket):
            if cand["id"] not in picked_ids:
                picked.append(cand)
                picked_ids.add(cand["id"])
    if len(picked) > limit:
        picked = _even_sample(sorted(picked, key=lambda c: c["sourceStart"]), limit)
    elif len(picked) < limit:
        for cand in sorted(candidates, key=lambda c: c["sourceStart"]):
            if cand["id"] not in picked_ids:
                picked.append(cand)
                picked_ids.add(cand["id"])
            if len(picked) >= limit:
                break
    return picked


def _even_sample(items: list[dict], count: int) -> list[dict]:
    if count <= 0 or not items:
        return []
    if len(items) <= count:
        return list(items)
    if count == 1:
        return [items[len(items) // 2]]
    chosen: list[dict] = []
    seen: set[str] = set()
    last = len(items) - 1
    for index in range(count):
        slot = round(index * last / (count - 1))
        cand = items[slot]
        if cand["id"] in seen:
            continue
        seen.add(cand["id"])
        chosen.append(cand)
    return chosen


def max_nonoverlapping_duration(candidates: list[dict]) -> float:
    """Upper bound on usable screen time from one creator's pool."""
    by_source: dict[str, list[dict]] = {}
    for cand in candidates:
        by_source.setdefault(str(cand["sourcePath"]), []).append(cand)
    total = 0.0
    for items in by_source.values():
        total += _best_cover(items)
    return total


def _best_cover(items: list[dict]) -> float:
    ordered = sorted(items, key=lambda c: (float(c["sourceEnd"]), float(c["sourceStart"])))
    if len(ordered) > 48:
        ordered = ordered[:48]
    count = len(ordered)
    if count == 0:
        return 0.0
    ends = [float(c["sourceEnd"]) for c in ordered]
    starts = [float(c["sourceStart"]) for c in ordered]
    durations = [float(c["duration"]) for c in ordered]
    best = [0.0] * (count + 1)
    for index in range(1, count + 1):
        skip = best[index - 1]
        start = starts[index - 1]
        previous = index - 1
        while previous > 0 and ends[previous - 1] > start + 0.04:
            previous -= 1
        take = best[previous] + durations[index - 1]
        best[index] = skip if skip >= take else take
    return best[count]
