"""Vectorized v2 transition scoring.

Signals are visual (shape, color, motion) plus a small dialogue overlap. A match
type is NAMED only when one signal clearly leads the others and the visual score
clears a floor. Everything else is labelled `contrast`. There is no tag-based
semantic score. All tunables live in FAST_CONFIG.
"""

from __future__ import annotations

import numpy as np

FAST_CONFIG = {
    "visual_weights": {"shape": 0.35, "color": 0.30, "motion": 0.20, "brightness": 0.15},
    "dialogue_weight": 0.06,
    "visual_floor": 0.45,
    "name_margin": 0.12,
    "name_min_signal": {"shape": 0.55, "color": 0.65, "motion": 0.55, "dialogue": 0.25},
    "shape_corr_scale": 1.0,
    "motion_activity_ref": 0.03,
    "sharp_ref": 40.0,
    "blur_penalty": 0.12,
    "same_source_penalty": 0.35,
    "start_quality_weight": 0.05,
}

SIGNALS = ("shape", "color", "motion", "dialogue")
LABELS = SIGNALS + ("contrast",)


class Pool:
    """Column arrays for one side of a transition (exit frames or entry frames)."""

    def __init__(self, items: list[dict]):
        self.items = items
        self.n = len(items)
        self.hist = np.array([i["hist"] for i in items], dtype=np.float32).reshape(self.n, -1)
        self.edge = np.array([i["edge"] for i in items], dtype=np.float32).reshape(self.n, -1)
        self.bright = np.array([i["brightness"] for i in items], dtype=np.float32)
        self.sharp = np.array([i["sharpness"] for i in items], dtype=np.float32)
        self.mag = np.array([i["motion"] for i in items], dtype=np.float32)
        self.cx = np.array([i.get("cx", 0.5) for i in items], dtype=np.float32)
        self.cy = np.array([i.get("cy", 0.5) for i in items], dtype=np.float32)
        self.dir_valid = np.array([bool(i.get("dirValid", True)) for i in items])
        self.video = np.array([i["video"] for i in items], dtype=np.int64)
        self.creator = np.array([i["creator"] for i in items], dtype=np.int64)
        self.words = [frozenset(i.get("words") or ()) for i in items]


def _bag(a: Pool, b: Pool) -> tuple[np.ndarray, np.ndarray]:
    vocab: dict[str, int] = {}
    for ws in a.words + b.words:
        for w in ws:
            vocab.setdefault(w, len(vocab))

    def matrix(p: Pool) -> np.ndarray:
        m = np.zeros((p.n, max(len(vocab), 1)), dtype=np.float32)
        for r, ws in enumerate(p.words):
            for w in ws:
                m[r, vocab[w]] = 1.0
        return m

    return matrix(a), matrix(b)


def score_matrix(out: Pool, inn: Pool, cfg: dict = FAST_CONFIG) -> dict[str, np.ndarray]:
    """Score every outgoing -> incoming pair. Returns (N, M) arrays."""
    color = 1.0 - 0.5 * np.abs(out.hist[:, None, :] - inn.hist[None, :, :]).sum(axis=2)
    color = np.clip(color, 0.0, 1.0)
    shape = np.clip((out.edge @ inn.edge.T) / cfg["shape_corr_scale"], 0.0, 1.0)

    ma, mb = out.mag[:, None], inn.mag[None, :]
    mag_sim = 1.0 - np.abs(ma - mb) / (ma + mb + 0.02)
    dist = np.hypot(out.cx[:, None] - inn.cx[None, :], out.cy[:, None] - inn.cy[None, :]) / 1.4142
    both_dir = out.dir_valid[:, None] & inn.dir_valid[None, :]
    motion = np.where(both_dir, 0.6 * mag_sim + 0.4 * (1.0 - dist), mag_sim)
    activity = np.clip((ma + mb) / (2 * cfg["motion_activity_ref"]), 0.0, 1.0)
    motion = np.clip(motion * activity, 0.0, 1.0)

    bright = 1.0 - np.abs(out.bright[:, None] - inn.bright[None, :])
    ba, bb = _bag(out, inn)
    inter = ba @ bb.T
    union = ba.sum(axis=1)[:, None] + bb.sum(axis=1)[None, :] - inter
    dialogue = np.where(union > 0, inter / np.maximum(union, 1.0), 0.0)

    w = cfg["visual_weights"]
    visual = w["shape"] * shape + w["color"] * color + w["motion"] * motion + w["brightness"] * bright
    soft = np.minimum(np.clip(out.sharp[:, None] / cfg["sharp_ref"], 0, 1),
                      np.clip(inn.sharp[None, :] / cfg["sharp_ref"], 0, 1))
    visual = visual - cfg["blur_penalty"] * (1.0 - soft)

    same_source = out.video[:, None] == inn.video[None, :]
    valid = ~same_source & (out.creator[:, None] != inn.creator[None, :])
    cleared = visual >= cfg["visual_floor"]
    total = visual + np.where(cleared, cfg["dialogue_weight"] * dialogue, 0.0)
    total = total - np.where(same_source, cfg["same_source_penalty"], 0.0)

    signals = {"shape": shape, "color": color, "motion": motion, "dialogue": dialogue}
    return {**signals, "brightness": bright, "visual": visual, "total": total, "valid": valid,
            "label": label_matrix(signals, visual, cfg)}


def label_matrix(signals: dict[str, np.ndarray], visual: np.ndarray, cfg: dict = FAST_CONFIG) -> np.ndarray:
    """Index into LABELS. Named only with a margin over every other signal and a visual floor."""
    stack = np.stack([signals[s] for s in SIGNALS], axis=0)
    order = np.sort(stack, axis=0)
    top, second = order[-1], order[-2]
    winner = stack.argmax(axis=0)
    min_sig = np.array([cfg["name_min_signal"][s] for s in SIGNALS], dtype=np.float32)
    named = (top - second >= cfg["name_margin"]) & (top >= min_sig[winner]) & (visual >= cfg["visual_floor"])
    return np.where(named, winner, len(SIGNALS))


def pair_report(scores: dict[str, np.ndarray], i: int, j: int) -> dict:
    return {
        "type": LABELS[int(scores["label"][i, j])],
        "signals": {s: round(float(scores[s][i, j]), 3) for s in SIGNALS},
        "brightness": round(float(scores["brightness"][i, j]), 3),
        "visual": round(float(scores["visual"][i, j]), 3),
        "total": round(float(scores["total"][i, j]), 3),
    }
