"""Transition scores from numeric features.

Profiles compete. The reported match type is the strongest credible profile,
then quality, motion, exposure, and same-source penalties are applied.
Explanations cite only that winning profile and the penalties that fired.
"""

from __future__ import annotations

import math

GENERAL_WEIGHTS = {
    "visual": 0.30,
    "geometric": 0.25,
    "motion": 0.20,
    "color": 0.15,
    "semantic": 0.10,
}

PROFILE_WEIGHTS = {
    "geometricMatch": {"geometric": 0.60, "composition": 0.25, "visual": 0.15},
    "motionMatch": {"motion": 0.70, "visual": 0.20, "composition": 0.10},
    "colorMatch": {"color": 0.70, "visual": 0.20, "semantic": 0.10},
    "compositionMatch": {"composition": 0.55, "geometric": 0.25, "visual": 0.20},
    "semanticMatch": {"semantic": 0.70, "visual": 0.20, "color": 0.10},
    "rhythmicMatch": {"motionMagnitude": 0.65, "motion": 0.25, "visual": 0.10},
    "general": dict(GENERAL_WEIGHTS),
}

# Evaluated in this order. Equal profile scores keep the earlier name.
PROFILE_ORDER = (
    "geometricMatch",
    "motionMatch",
    "colorMatch",
    "compositionMatch",
    "semanticMatch",
    "rhythmicMatch",
    "general",
)

# Primary component must clear this bar before a specialized profile can win.
PRIMARY_THRESHOLD = {
    "geometricMatch": ("geometric", 0.58),
    "motionMatch": ("motion", 0.58),
    "colorMatch": ("color", 0.58),
    "compositionMatch": ("composition", 0.58),
    "semanticMatch": ("semantic", 0.50),
    "rhythmicMatch": ("motionMagnitude", 0.72),
    "general": (None, 0.0),
}

MIN_PROFILE_SCORE = 0.55

OPPOSITE_DIRECTIONS = {
    frozenset({"left", "right"}),
    frozenset({"up", "down"}),
    frozenset({"forward", "backward"}),
}


def clamp01(value: float) -> float:
    if value < 0.0:
        return 0.0
    if value > 1.0:
        return 1.0
    return float(value)


def hist_similarity(left: list[float], right: list[float]) -> float:
    """1 minus half the L1 distance. L1-normalized histograms land in 0..1."""
    if not left or len(left) != len(right):
        return 0.0
    distance = 0.0
    for a, b in zip(left, right):
        distance += abs(float(a) - float(b))
    return clamp01(1.0 - 0.5 * distance)


def cosine_similarity(left: list[float], right: list[float]) -> float:
    if not left or len(left) != len(right):
        return 0.0
    dot = 0.0
    norm_l = 0.0
    norm_r = 0.0
    for a, b in zip(left, right):
        fa = float(a)
        fb = float(b)
        dot += fa * fb
        norm_l += fa * fa
        norm_r += fb * fb
    if norm_l < 1e-12 or norm_r < 1e-12:
        return 0.0
    return clamp01(dot / math.sqrt(norm_l * norm_r))


def jaccard(left, right) -> float:
    set_l = set(left or [])
    set_r = set(right or [])
    if not set_l and not set_r:
        return 0.0
    union = set_l | set_r
    if not union:
        return 0.0
    return len(set_l & set_r) / len(union)


def _hex_rgb(value: str) -> tuple[int, int, int]:
    text = value.strip().lstrip("#")
    if len(text) != 6:
        return (0, 0, 0)
    return (int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16))


def palette_similarity(left: list[str], right: list[str]) -> float:
    if not left or not right:
        return 0.0

    def one_way(source: list[str], target: list[str]) -> float:
        scores = []
        for color in source:
            r1, g1, b1 = _hex_rgb(color)
            best = 0.0
            for other in target:
                r2, g2, b2 = _hex_rgb(other)
                dist = math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2)
                dist /= math.sqrt(3 * 255 * 255)
                best = max(best, 1.0 - dist)
            scores.append(best)
        return sum(scores) / len(scores)

    return clamp01(0.5 * (one_way(left, right) + one_way(right, left)))


def direction_similarity(left: str, right: str) -> float:
    if left == right:
        return 1.0
    pair = frozenset({left, right})
    if pair in OPPOSITE_DIRECTIONS:
        return 0.0
    if "static" in pair:
        return 0.55
    if "complex" in pair or "rotational" in pair:
        return 0.40
    return 0.35


def _frame(clip: dict, which: str) -> dict:
    frame = clip.get(which) or {}
    if not isinstance(frame, dict):
        raise TypeError(f"candidate {which} features must be a dict")
    return frame


def _motion(clip: dict) -> dict:
    motion = clip.get("motion") or {}
    return {
        "direction": str(motion.get("direction", "static")),
        "magnitude": float(motion.get("magnitude", 0.0)),
        "stability": float(motion.get("stability", 1.0)),
    }


def _tags(frame: dict) -> list[str]:
    if frame.get("tags"):
        return [str(tag) for tag in frame["tags"]]
    return [str(tag) for tag in frame.get("dominantShapes") or []]


def component_scores(outgoing: dict, incoming: dict) -> dict[str, float]:
    """Compare the EXIT frame of A with the ENTRY frame of B."""
    exit_frame = _frame(outgoing, "exit")
    entry_frame = _frame(incoming, "entry")
    visual = hist_similarity(exit_frame.get("hsvHist") or [], entry_frame.get("hsvHist") or [])
    geometric = clamp01(
        0.50 * cosine_similarity(exit_frame.get("geometry") or [], entry_frame.get("geometry") or [])
        + 0.25 * jaccard(exit_frame.get("dominantShapes"), entry_frame.get("dominantShapes"))
        + 0.25 * hist_similarity(exit_frame.get("edgeHist") or [], entry_frame.get("edgeHist") or [])
    )
    subject_a = exit_frame.get("subject") or [0.5, 0.5]
    subject_b = entry_frame.get("subject") or [0.5, 0.5]
    dx = float(subject_a[0]) - float(subject_b[0])
    dy = float(subject_a[1]) - float(subject_b[1])
    position = 1.0 - min(1.0, math.sqrt(dx * dx + dy * dy) / math.sqrt(2.0))
    symmetry = 1.0 - abs(float(exit_frame.get("symmetry", 0.0)) - float(entry_frame.get("symmetry", 0.0)))
    composition = clamp01(0.60 * position + 0.40 * symmetry)
    palette = palette_similarity(exit_frame.get("dominantColors") or [], entry_frame.get("dominantColors") or [])
    brightness = 1.0 - abs(float(exit_frame.get("brightness", 0.0)) - float(entry_frame.get("brightness", 0.0)))
    saturation = 1.0 - abs(float(exit_frame.get("saturation", 0.0)) - float(entry_frame.get("saturation", 0.0)))
    temperature = 1.0 - abs(
        float(exit_frame.get("colorTemperature", 0.0)) - float(entry_frame.get("colorTemperature", 0.0))
    ) / 2.0
    contrast = 1.0 - abs(float(exit_frame.get("contrast", 0.0)) - float(entry_frame.get("contrast", 0.0)))
    color = clamp01(0.40 * palette + 0.25 * brightness + 0.15 * saturation + 0.10 * temperature + 0.10 * contrast)
    semantic = jaccard(_tags(exit_frame), _tags(entry_frame))
    motion_a = _motion(outgoing)
    motion_b = _motion(incoming)
    magnitude_gap = abs(motion_a["magnitude"] - motion_b["magnitude"])
    magnitude_similarity = clamp01(1.0 - magnitude_gap)
    energy = max(motion_a["magnitude"], motion_b["magnitude"])
    # Two static shots are not a rhythmic match just because both magnitudes are zero.
    if energy < 0.12:
        magnitude_similarity *= 0.35
    stability = clamp01(0.5 * (motion_a["stability"] + motion_b["stability"]))
    motion = clamp01(
        0.55 * direction_similarity(motion_a["direction"], motion_b["direction"])
        + 0.30 * clamp01(1.0 - magnitude_gap)
        + 0.15 * stability
    )
    return {
        "visual": round(visual, 4),
        "geometric": round(geometric, 4),
        "composition": round(composition, 4),
        "color": round(color, 4),
        "semantic": round(semantic, 4),
        "motion": round(motion, 4),
        "motionMagnitude": round(magnitude_similarity, 4),
    }


def weighted_score(components: dict[str, float], weights: dict[str, float]) -> float:
    total = 0.0
    for key, weight in weights.items():
        total += float(components[key]) * float(weight)
    return clamp01(total)


def quality_score(clip: dict) -> float:
    quality = clip.get("quality", 0.7)
    if isinstance(quality, dict):
        return float(quality.get("score", 0.7))
    return float(quality)


def transition_penalties(outgoing: dict, incoming: dict) -> dict[str, float]:
    penalties: dict[str, float] = {}
    quality = min(quality_score(outgoing), quality_score(incoming))
    if quality < 0.40:
        penalties["lowQuality"] = 0.22
    elif quality < 0.55:
        penalties["lowQuality"] = 0.08
    motion_a = _motion(outgoing)
    motion_b = _motion(incoming)
    if frozenset({motion_a["direction"], motion_b["direction"]}) in OPPOSITE_DIRECTIONS:
        penalties["oppositeMotion"] = 0.18
    exit_frame = _frame(outgoing, "exit")
    entry_frame = _frame(incoming, "entry")
    exposure_delta = abs(float(exit_frame.get("brightness", 0.0)) - float(entry_frame.get("brightness", 0.0)))
    if exposure_delta >= 0.55:
        penalties["exposure"] = 0.16
    elif exposure_delta >= 0.40:
        penalties["exposure"] = 0.08
    source_a = str(outgoing.get("sourcePath") or "")
    source_b = str(incoming.get("sourcePath") or "")
    if source_a and source_a == source_b:
        penalties["sameSource"] = 0.30
    return penalties


def _credible(name: str, components: dict[str, float], profile_score: float) -> bool:
    if name == "general":
        return True
    key, threshold = PRIMARY_THRESHOLD[name]
    if key is None:
        return True
    return components[key] >= threshold and profile_score >= MIN_PROFILE_SCORE


def explain_score(
    match_type: str,
    profile_score: float,
    components: dict[str, float],
    weights: dict[str, float],
    penalties: dict[str, float],
) -> str:
    parts = [f"{key} {components[key]:.2f} (weight {weight:.2f})" for key, weight in weights.items() if weight > 0]
    text = f"{match_type} {profile_score:.2f}: " + ", ".join(parts)
    if penalties:
        penalty_text = ", ".join(f"{name} -{value:.2f}" for name, value in penalties.items())
        text += f". Penalties: {penalty_text}"
    else:
        text += "."
    return text


def score_transition(outgoing: dict, incoming: dict, profiles: dict | None = None) -> dict:
    """Score one cut. `profiles` overrides the default weight table."""
    components = component_scores(outgoing, incoming)
    table = profiles or PROFILE_WEIGHTS
    profile_scores = {name: round(weighted_score(components, table[name]), 4) for name in PROFILE_ORDER if name in table}
    winner = None
    winner_score = -1.0
    for name in PROFILE_ORDER:
        if name not in profile_scores:
            continue
        pscore = profile_scores[name]
        if not _credible(name, components, pscore):
            continue
        if winner is None or pscore > winner_score + 1e-9:
            winner = name
            winner_score = pscore
    if winner is None:
        winner = "general"
        winner_score = profile_scores.get("general", 0.0)
    penalties = transition_penalties(outgoing, incoming)
    final = clamp01(winner_score - sum(penalties.values()))
    weights = table[winner]
    return {
        "matchType": winner,
        "score": round(final, 4),
        "profileScore": round(winner_score, 4),
        "componentScores": components,
        "profileScores": profile_scores,
        "penalties": penalties,
        "explanation": explain_score(winner, winner_score, components, weights, penalties),
    }
