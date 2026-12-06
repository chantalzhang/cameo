"""Edit styles change real timing, soundtrack preference, and layout."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class StyleSpec:
    name: str
    clip_min: float
    clip_max: float
    beat_window: float
    split_screen: bool
    min_clips: int
    max_clips: int
    ideal_body_min: float
    ideal_body_max: float
    accept_body_min: float
    accept_body_max: float
    soundtrack_preference: str
    subtle_title: bool


STYLES: dict[str, StyleSpec] = {
    "cinematic": StyleSpec(
        name="cinematic",
        clip_min=1.7,
        clip_max=2.5,
        beat_window=0.12,
        split_screen=False,
        min_clips=6,
        max_clips=10,
        ideal_body_min=12.0,
        ideal_body_max=16.0,
        accept_body_min=10.0,
        accept_body_max=17.6,
        soundtrack_preference="cinematic",
        subtle_title=True,
    ),
    "editorial": StyleSpec(
        name="editorial",
        clip_min=1.1,
        clip_max=1.8,
        beat_window=0.18,
        split_screen=True,
        min_clips=6,
        max_clips=12,
        # One clip collapses into a split, so the pre-split body runs long.
        ideal_body_min=13.2,
        ideal_body_max=16.4,
        accept_body_min=12.4,
        accept_body_max=17.2,
        soundtrack_preference="pulse",
        subtle_title=False,
    ),
    "montage": StyleSpec(
        name="montage",
        clip_min=1.3,
        clip_max=4.2,
        beat_window=0.0,
        split_screen=False,
        min_clips=8,
        max_clips=14,
        ideal_body_min=26.0,
        ideal_body_max=30.0,
        accept_body_min=22.0,
        accept_body_max=32.0,
        soundtrack_preference="cinematic",
        subtle_title=True,
    ),
    "rhythmic": StyleSpec(
        name="rhythmic",
        clip_min=0.8,
        clip_max=1.3,
        beat_window=0.25,
        split_screen=False,
        min_clips=8,
        max_clips=16,
        ideal_body_min=12.0,
        ideal_body_max=16.0,
        accept_body_min=10.0,
        accept_body_max=17.6,
        soundtrack_preference="pulse",
        subtle_title=False,
    ),
}

FPS = 30
TITLE_DURATION = 2.0
QC_MIN_DURATION = 12.0
QC_MAX_DURATION = 20.0


def get_style(name: str) -> StyleSpec:
    try:
        return STYLES[name]
    except KeyError as exc:
        known = ", ".join(STYLES)
        raise ValueError(f"Unknown style {name!r}. Expected one of: {known}") from exc
