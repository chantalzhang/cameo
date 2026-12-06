"""Shot detection with PySceneDetect, then fixed candidate windows."""

from __future__ import annotations

from pathlib import Path

from scenedetect import ContentDetector, SceneManager, open_video

from engine.segments import slice_ranges, usable_shots


def detect_shots(video_path: Path, duration: float) -> list[tuple[float, float]]:
    """Return shot spans. An empty detector result becomes the whole video."""
    raw: list[tuple[float, float]] = []
    try:
        video = open_video(str(video_path))
        scene_manager = SceneManager()
        scene_manager.add_detector(ContentDetector(threshold=27.0))
        scene_manager.detect_scenes(video, show_progress=False)
        scenes = scene_manager.get_scene_list()
        for start, end in scenes:
            raw.append((float(start.get_seconds()), float(end.get_seconds())))
    except Exception:
        raw = []
    return usable_shots(raw, duration)


def candidate_windows(shots: list[tuple[float, float]]) -> list[tuple[int, float, float, float, float]]:
    """(shot_index, shot_start, shot_end, window_start, window_end)."""
    windows = []
    for index, (shot_start, shot_end) in enumerate(shots):
        for left, right in slice_ranges(shot_start, shot_end):
            windows.append((index, shot_start, shot_end, left, right))
    return windows
