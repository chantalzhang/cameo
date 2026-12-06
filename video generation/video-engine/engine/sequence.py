"""Beam-search edit and a random-alternating baseline.

The beam keeps a lineage for each opening so a locally attractive first cut
cannot erase every alternative. That is the difference from pure greedy.
"""

from __future__ import annotations

import random


def _quality(clip: dict) -> float:
    quality = clip.get("quality", 0.0)
    if isinstance(quality, dict):
        return float(quality.get("score", 0.0))
    return float(quality)


def _sid(clip: dict) -> str:
    return str(clip["id"])


def _duration(seq: list[dict]) -> float:
    return sum(float(clip["duration"]) for clip in seq)


def ranges_overlap(a0: float, a1: float, b0: float, b1: float, eps: float = 0.04) -> bool:
    return a0 < b1 - eps and b0 < a1 - eps


def conflicts(seq: list[dict], cand: dict) -> bool:
    for prev in seq:
        if _sid(prev) == _sid(cand):
            return True
        if prev["sourcePath"] == cand["sourcePath"] and ranges_overlap(
            float(prev["sourceStart"]),
            float(prev["sourceEnd"]),
            float(cand["sourceStart"]),
            float(cand["sourceEnd"]),
        ):
            return True
    return False


def _score_value(result) -> float:
    if isinstance(result, dict):
        return float(result.get("score", 0.0))
    return float(result)


def transition_mean(seq: list[dict], score_fn) -> float:
    if len(seq) < 2:
        return 0.0
    weighted = 0.0
    weight_sum = 0.0
    last = len(seq) - 2
    for index in range(len(seq) - 1):
        value = _score_value(score_fn(seq[index], seq[index + 1]))
        weight = 1.35 if index == 0 or index == last else 1.0
        weighted += weight * value
        weight_sum += weight
    return weighted / weight_sum


def sequence_score(
    seq: list[dict],
    score_fn,
    *,
    creator_a: str,
    ideal_min: float,
    ideal_max: float,
    accept_min: float,
    accept_max: float,
) -> float:
    if not seq:
        return 0.0
    duration = _duration(seq)
    tscore = transition_mean(seq, score_fn) if len(seq) > 1 else 0.0
    balance = 1.0
    if duration > 0:
        time_a = sum(float(clip["duration"]) for clip in seq if clip["creatorId"] == creator_a)
        balance = 1.0 - abs(time_a - (duration - time_a)) / duration
    if ideal_min <= duration <= ideal_max:
        fit = 1.0
    elif accept_min <= duration <= accept_max:
        fit = 0.72
    elif duration < accept_min:
        fit = max(0.0, duration / accept_min) * 0.45
    else:
        fit = max(0.0, 1.0 - (duration - accept_max) / max(accept_max, 0.1))
    return (
        0.58 * tscore
        + 0.14 * _quality(seq[0])
        + 0.14 * _quality(seq[-1])
        + 0.09 * balance
        + 0.05 * fit
    )


def _spread(ordered: list[dict], count: int) -> list[dict]:
    if len(ordered) <= count:
        return list(ordered)
    groups: dict[str, list[dict]] = {}
    for clip in ordered:
        groups.setdefault(str(clip["sourcePath"]), []).append(clip)
    keys = sorted(groups, key=lambda key: (-_quality(groups[key][0]), key))
    chosen: list[dict] = []
    while len(chosen) < count:
        progressed = False
        for key in keys:
            if groups[key]:
                chosen.append(groups[key].pop(0))
                progressed = True
                if len(chosen) >= count:
                    break
        if not progressed:
            break
    return chosen


def _pick_starts(by_creator: dict[str, list[dict]], creator_a: str, creator_b: str, beam_width: int) -> list[dict]:
    per_creator = max(1, beam_width // 2)
    starts: list[dict] = []
    for creator in (creator_a, creator_b):
        ordered = sorted(by_creator[creator], key=lambda clip: (-_quality(clip), _sid(clip)))
        starts.extend(_spread(ordered, per_creator))
    # If one creator has fewer clips, fill from the other side.
    if len(starts) < beam_width:
        seen = {_sid(clip) for clip in starts}
        rest = []
        for creator in (creator_a, creator_b):
            rest.extend(by_creator[creator])
        rest.sort(key=lambda clip: (-_quality(clip), _sid(clip)))
        for clip in rest:
            if _sid(clip) in seen:
                continue
            starts.append(clip)
            seen.add(_sid(clip))
            if len(starts) >= beam_width:
                break
    return starts[:beam_width]


def _top_extensions(seq, options, score_fn, ideal_min, ideal_max, accept_min, accept_max, creator_a, limit: int):
    ranked = []
    duration = _duration(seq)
    for cand in options:
        if conflicts(seq, cand):
            continue
        new_duration = duration + float(cand["duration"])
        if new_duration > accept_max + 1e-6:
            continue
        new_seq = seq + [cand]
        ranked.append(
            (
                sequence_score(
                    new_seq,
                    score_fn,
                    creator_a=creator_a,
                    ideal_min=ideal_min,
                    ideal_max=ideal_max,
                    accept_min=accept_min,
                    accept_max=accept_max,
                ),
                tuple(_sid(clip) for clip in new_seq),
                new_seq,
            )
        )
    ranked.sort(key=lambda item: (-item[0], item[1]))
    return [item[2] for item in ranked[:limit]]


def _prune(seqs: list[list[dict]], width: int, score_of) -> list[list[dict]]:
    if not seqs:
        return []
    by_open: dict[str, list[list[dict]]] = {}
    for seq in seqs:
        by_open.setdefault(_sid(seq[0]), []).append(seq)
    for key in by_open:
        by_open[key].sort(key=lambda seq: (-score_of(seq), tuple(_sid(clip) for clip in seq)))
    kept: list[list[dict]] = []
    seen: set[tuple[str, ...]] = set()

    def push(seq: list[dict]) -> None:
        key = tuple(_sid(clip) for clip in seq)
        if key in seen:
            return
        seen.add(key)
        kept.append(seq)

    openings = sorted(by_open, key=lambda key: (-score_of(by_open[key][0]), key))
    for key in openings:
        push(by_open[key][0])
    for key in openings:
        if len(by_open[key]) > 1:
            push(by_open[key][1])
    if len(kept) > width:
        kept.sort(key=lambda seq: (-score_of(seq), tuple(_sid(clip) for clip in seq)))
        # Keep one descendant of as many openings as possible, then fill by score.
        diverse: list[list[dict]] = []
        used_open: set[str] = set()
        overflow: list[list[dict]] = []
        for seq in kept:
            opener = _sid(seq[0])
            if opener in used_open:
                overflow.append(seq)
            else:
                diverse.append(seq)
                used_open.add(opener)
        kept = (diverse + overflow)[:width]
    return kept


def beam_search(
    candidates: list[dict],
    score_fn,
    *,
    creator_a: str,
    creator_b: str,
    beam_width: int = 8,
    clip_min: float,
    clip_max: float,
    min_clips: int,
    max_clips: int,
    ideal_body_min: float,
    ideal_body_max: float,
    accept_body_min: float,
    accept_body_max: float,
) -> list[dict]:
    """Return the best alternating sequence, or [] if none fits the bounds."""
    pool = [
        clip
        for clip in candidates
        if clip["creatorId"] in (creator_a, creator_b)
        and clip_min - 1e-6 <= float(clip["duration"]) <= clip_max + 1e-6
    ]
    by_creator = {creator_a: [], creator_b: []}
    for clip in pool:
        by_creator[clip["creatorId"]].append(clip)
    if not by_creator[creator_a] or not by_creator[creator_b]:
        return []

    def score_of(seq: list[dict]) -> float:
        return sequence_score(
            seq,
            score_fn,
            creator_a=creator_a,
            ideal_min=ideal_body_min,
            ideal_max=ideal_body_max,
            accept_min=accept_body_min,
            accept_max=accept_body_max,
        )

    starts = _pick_starts(by_creator, creator_a, creator_b, beam_width)
    beam = [[clip] for clip in starts]
    completed: list[list[dict]] = []

    def consider(seq: list[dict]) -> None:
        duration = _duration(seq)
        if min_clips <= len(seq) <= max_clips and accept_body_min - 1e-6 <= duration <= accept_body_max + 1e-6:
            creators = {clip["creatorId"] for clip in seq}
            if creators == {creator_a, creator_b}:
                completed.append(seq)

    for _depth in range(max_clips - 1):
        expanded: list[list[dict]] = []
        for seq in beam:
            if len(seq) >= max_clips or _duration(seq) >= accept_body_max - 1e-6:
                continue
            nxt = creator_b if seq[-1]["creatorId"] == creator_a else creator_a
            expanded.extend(
                _top_extensions(
                    seq,
                    by_creator[nxt],
                    score_fn,
                    ideal_body_min,
                    ideal_body_max,
                    accept_body_min,
                    accept_body_max,
                    creator_a,
                    limit=max(4, beam_width // 2),
                )
            )
        if not expanded:
            break
        beam = _prune(expanded, beam_width, score_of)
        for seq in beam:
            consider(seq)
    if not completed:
        return []
    midpoint = (ideal_body_min + ideal_body_max) / 2.0
    completed.sort(
        key=lambda seq: (
            -score_of(seq),
            0 if ideal_body_min <= _duration(seq) <= ideal_body_max else 1,
            abs(_duration(seq) - midpoint),
            tuple(_sid(clip) for clip in seq),
        )
    )
    return list(completed[0])


def random_alternating(
    candidates: list[dict],
    *,
    creator_a: str,
    creator_b: str,
    n_clips: int,
    clip_min: float,
    clip_max: float,
    min_clips: int,
    max_clips: int,
    accept_body_min: float,
    accept_body_max: float,
    seed: int,
    attempts: int = 80,
) -> list[dict]:
    """Alternating sequence drawn at random from the same pool and duration targets."""
    pool = [
        clip
        for clip in candidates
        if clip["creatorId"] in (creator_a, creator_b)
        and clip_min - 1e-6 <= float(clip["duration"]) <= clip_max + 1e-6
    ]
    if n_clips <= 0:
        return []
    rng = random.Random(seed)
    best: list[dict] = []
    best_key = None
    target = max(min_clips, min(max_clips, n_clips))
    for _ in range(attempts):
        start = creator_a if rng.random() < 0.5 else creator_b
        seq: list[dict] = []
        for index in range(target):
            creator = start if index % 2 == 0 else (creator_b if start == creator_a else creator_a)
            duration = _duration(seq)
            remaining_slots = target - index
            room = accept_body_max - duration
            options = []
            for clip in pool:
                if clip["creatorId"] != creator or conflicts(seq, clip):
                    continue
                clip_dur = float(clip["duration"])
                if clip_dur > room + 1e-6:
                    continue
                if remaining_slots > 1:
                    min_rest = (remaining_slots - 1) * clip_min
                    if duration + clip_dur + min_rest > accept_body_max + 0.05:
                        continue
                options.append(clip)
            if not options:
                break
            seq.append(rng.choice(options))
        duration = _duration(seq)
        if len(seq) < min_clips or not (accept_body_min - 1e-6 <= duration <= accept_body_max + 1e-6):
            if len(seq) > len(best):
                best = seq
            continue
        key = (0 if len(seq) == target else 1, abs(len(seq) - target), abs(duration - (accept_body_min + accept_body_max) / 2))
        if best_key is None or key < best_key:
            best = seq
            best_key = key
            if len(seq) == target:
                # Keep searching a little, but a fitting sequence is enough to return later.
                pass
    return list(best)


def creators_alternate(seq: list[dict]) -> bool:
    for prev, nxt in zip(seq, seq[1:]):
        if prev["creatorId"] == nxt["creatorId"]:
            return False
    return True
