"""Scoring, search, and beat nudges. No video files and no network."""

from __future__ import annotations

import unittest

from engine.beats import nudge_cut_times
from engine.scoring import hist_similarity, score_transition
from engine.segments import limit_candidates
from engine.sequence import beam_search, creators_alternate
from engine.styles import get_style


def _frame(shapes: list[str], brightness: float, geometry: list[float]) -> dict:
    hist = [0.0] * 180
    hist[0] = 1.0
    return {
        "hsvHist": hist,
        "dominantColors": ["#c8b8a0"],
        "brightness": brightness,
        "saturation": 0.25,
        "contrast": 0.4,
        "colorTemperature": 0.05,
        "edgeHist": [0.5, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0],
        "dominantShapes": shapes,
        "geometry": geometry,
        "symmetry": 0.8,
        "subject": [0.5, 0.42],
        "tags": shapes,
    }


def _clip(name: str, creator: str, shapes: list[str], direction: str = "static") -> dict:
    frame = _frame(shapes, 0.55, [0.2, 0.1, 0.4, 0.7])
    return {
        "id": name,
        "creatorId": creator,
        "sourcePath": f"/footage/{name}.mp4",
        "sourceStart": 0.0,
        "sourceEnd": 2.0,
        "duration": 2.0,
        "shotStart": 0.0,
        "shotEnd": 4.0,
        "entry": frame,
        "exit": dict(frame),
        "motion": {"direction": direction, "magnitude": 0.2, "stability": 0.8},
        "quality": {"score": 0.8},
    }


class ScoringTests(unittest.TestCase):
    def test_identical_histograms(self):
        self.assertEqual(hist_similarity([0.5, 0.5], [0.5, 0.5]), 1.0)

    def test_shared_geometry_can_win(self):
        left = _clip("a", "arch", ["circle", "line"])
        right = _clip("b", "product", ["circle", "line"])
        scored = score_transition(left, right)
        self.assertIn(scored["matchType"], {"geometricMatch", "compositionMatch", "colorMatch", "general"})
        self.assertGreater(scored["componentScores"]["geometric"], 0.5)
        self.assertIn(scored["matchType"].removesuffix("Match") if False else scored["matchType"], scored["explanation"])


class SearchTests(unittest.TestCase):
    def test_beam_alternates_and_holds_duration(self):
        style = get_style("cinematic")
        pool = []
        for index in range(4):
            pool.append(_clip(f"a{index}", "arch", ["line"]))
            pool.append(_clip(f"b{index}", "product", ["line"]))
        seq = beam_search(
            pool,
            score_transition,
            creator_a="arch",
            creator_b="product",
            clip_min=style.clip_min,
            clip_max=style.clip_max,
            min_clips=style.min_clips,
            max_clips=style.max_clips,
            ideal_body_min=style.ideal_body_min,
            ideal_body_max=style.ideal_body_max,
            accept_body_min=style.accept_body_min,
            accept_body_max=style.accept_body_max,
        )
        self.assertGreaterEqual(len(seq), style.min_clips)
        self.assertTrue(creators_alternate(seq))
        duration = sum(clip["duration"] for clip in seq)
        self.assertGreaterEqual(duration, style.accept_body_min - 0.05)
        self.assertLessEqual(duration, style.accept_body_max + 0.05)
        self.assertEqual({clip["creatorId"] for clip in seq}, {"arch", "product"})


class CandidateTests(unittest.TestCase):
    def test_limit_keeps_a_spread_when_the_pool_is_large(self):
        pool = []
        for index in range(20):
            pool.append(
                {
                    "id": f"c{index}",
                    "sourceStart": float(index),
                    "sourceEnd": float(index) + 1.5,
                    "duration": 1.5 if index % 2 == 0 else 2.1,
                }
            )
        kept = limit_candidates(pool, limit=8)
        self.assertEqual(len(kept), 8)
        self.assertEqual(len({clip["id"] for clip in kept}), 8)


class BeatTests(unittest.TestCase):
    def test_nudge_lands_on_nearby_beat(self):
        moved = nudge_cut_times(
            [2.0, 4.0],
            [2.1, 4.2],
            total=6.0,
            max_nudge=0.25,
            min_duration=1.0,
            max_duration=3.0,
        )
        self.assertEqual(moved, [2.1, 4.2])


if __name__ == "__main__":
    unittest.main()
