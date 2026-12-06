"""Beam search over the cross-creator transition matrix. Each source video is used at most once."""

from __future__ import annotations

import numpy as np



def beam_search(
    total: np.ndarray,
    valid: np.ndarray,
    video: np.ndarray,
    start_quality: np.ndarray,
    n_clips: int,
    width: int = 24,
    branch: int = 6,
    banned: set[tuple[int, int]] | None = None,
) -> list[int]:
    n = total.shape[0]
    if n == 0:
        return []
    ok = valid.copy()
    for i, j in banned or ():
        ok[i, j] = False
    n_videos = int(video.max()) + 1
    beams = []
    for i in range(n):
        used = np.zeros(n_videos, dtype=bool)
        used[video[i]] = True
        beams.append((float(start_quality[i]), [i], used))
    beams.sort(key=lambda b: -b[0])
    beams = beams[:width]
    best = max(beams, key=lambda b: b[0])
    for _ in range(n_clips - 1):
        cands = []
        for score, seq, used in beams:
            row = np.where(ok[seq[-1]] & ~used[video], total[seq[-1]], -np.inf)
            k = min(branch, n)
            for j in np.argpartition(-row, k - 1)[:k]:
                if np.isfinite(row[j]):
                    cands.append((score + float(row[j]), seq, int(j), used))
        if not cands:
            break
        cands.sort(key=lambda c: -c[0])
        beams = []
        for score, seq, j, used in cands[:width]:
            nu = used.copy()
            nu[video[j]] = True
            beams.append((score, seq + [j], nu))
        best = beams[0]
    return list(best[1])


def random_alternating(creator: np.ndarray, video: np.ndarray, n_clips: int, rng: np.random.Generator) -> list[int]:
    """Baseline: alternate creators, random clip, no source video reused."""
    seq: list[int] = []
    used: set[int] = set()
    creators = sorted(set(int(c) for c in creator))
    if not creators:
        return seq
    turn = int(rng.integers(len(creators)))
    for _ in range(n_clips):
        pool = [i for i in range(len(creator)) if int(creator[i]) == creators[turn % len(creators)] and int(video[i]) not in used]
        if not pool:
            break
        pick = int(rng.choice(pool))
        seq.append(pick)
        used.add(int(video[pick]))
        turn += 1
    return seq


def sequence_score(total: np.ndarray, seq: list[int]) -> float:
    return float(sum(total[a, b] for a, b in zip(seq[:-1], seq[1:])))
