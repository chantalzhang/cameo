"""Scoring math, non-greedy search, beat nudges, and shot slicing."""

from __future__ import annotations

import unittest

import numpy as np

from engine.beats import align_clips_to_beats, estimate_beats, nudge_cut_times
from engine.scoring import GENERAL_WEIGHTS, PROFILE_WEIGHTS, score_transition
from engine.segments import slice_ranges, usable_shots
from engine.sequence import beam_search, creators_alternate, transition_mean


def _frame(**overrides) -> dict:
    frame = {
        "hsvHist": [1.0, 0.0, 0.0, 0.0],
        "dominantColors": ["#ff0000"],
        "brightness": 0.5,
        "saturation": 0.4,
        "contrast": 0.3,
        "colorTemperature": 0.1,
        "edgeHist": [1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        "dominantShapes": ["line"],
        "geometry": [1.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        "symmetry": 0.8,
        "subject": [0.5, 0.4],
        "tags": ["line", "warm"],
    }
    frame.update(overrides)
    return frame


def _clip(name, creator, path, **overrides) -> dict:
    frame = overrides.pop("frame", None) or _frame()
    entry = overrides.pop("entry", None) or dict(frame)
    exit_frame = overrides.pop("exit", None) or dict(frame)
    clip = {
        "id": name,
        "creatorId": creator,
        "sourcePath": path,
        "sourceStart": 0.0,
        "sourceEnd": 2.0,
        "duration": 2.0,
        "shotStart": 0.0,
        "shotEnd": 8.0,
        "entry": entry,
        "exit": exit_frame,
        "motion": {"direction": "right", "magnitude": 0.8, "stability": 1.0},
        "quality": {"score": 0.9},
    }
    clip.update(overrides)
    return clip


class WeightTests(unittest.TestCase):
    def test_published_weights(self):
        self.assertEqual(PROFILE_WEIGHTS["general"], GENERAL_WEIGHTS)
        self.assertEqual(PROFILE_WEIGHTS["general"]["visual"], 0.30)
        self.assertEqual(PROFILE_WEIGHTS["general"]["geometric"], 0.25)
        self.assertEqual(PROFILE_WEIGHTS["general"]["motion"], 0.20)
        self.assertEqual(PROFILE_WEIGHTS["general"]["color"], 0.15)
        self.assertEqual(PROFILE_WEIGHTS["general"]["semantic"], 0.10)
        geometric = PROFILE_WEIGHTS["geometricMatch"]
        self.assertEqual(geometric["geometric"], 0.60)
        self.assertEqual(geometric["composition"], 0.25)
        self.assertEqual(geometric["visual"], 0.15)
        for weights in PROFILE_WEIGHTS.values():
            self.assertAlmostEqual(sum(weights.values()), 1.0, places=6)


class PenaltyTests(unittest.TestCase):
    def test_opposite_motion_and_same_source_reduce_score(self):
        outgoing = _clip("a", "arch", "/a.mp4", motion={"direction": "left", "magnitude": 0.8, "stability": 1.0})
        same = _clip("b", "product", "/b.mp4", motion={"direction": "left", "magnitude": 0.8, "stability": 1.0})
        opposite = _clip("c", "product", "/c.mp4", motion={"direction": "right", "magnitude": 0.8, "stability": 1.0})
        reused = _clip("d", "product", "/a.mp4", motion={"direction": "left", "magnitude": 0.8, "stability": 1.0})
        base = score_transition(outgoing, same)
        flipped = score_transition(outgoing, opposite)
        same_file = score_transition(outgoing, reused)
        self.assertNotIn("oppositeMotion", base["penalties"])
        self.assertIn("oppositeMotion", flipped["penalties"])
        self.assertIn("sameSource", same_file["penalties"])
        self.assertLess(flipped["score"], base["score"])
        self.assertLess(same_file["score"], base["score"])
        self.assertEqual(base["matchType"], flipped["matchType"])
        self.assertTrue(flipped["explanation"].startswith(flipped["matchType"]))
        self.assertNotIn("colorMatch", flipped["explanation"])

    def test_exposure_penalty_is_recorded(self):
        dark = _clip("a", "arch", "/a.mp4", exit=_frame(brightness=0.05))
        bright = _clip("b", "product", "/b.mp4", entry=_frame(brightness=0.95))
        scored = score_transition(dark, bright)
        self.assertIn("exposure", scored["penalties"])
        self.assertLess(scored["score"], scored["profileScore"])
        self.assertGreaterEqual(scored["score"], 0.0)
        self.assertLessEqual(scored["score"], 1.0)


class SearchMathTests(unittest.TestCase):
    def test_beam_keeps_a_weaker_opening_that_finishes_better(self):
        def clip(name, creator, quality):
            return _clip(name, creator, f"/{name}.mp4", quality={"score": quality})

        pool = [
            clip("A_trap", "A", 1.0),
            clip("A_good", "A", 0.6),
            clip("A2", "A", 0.55),
            clip("B_decoy", "B", 0.5),
            clip("B1", "B", 0.55),
            clip("B2", "B", 0.55),
        ]
        strong = {
            ("A_good", "B1"): 0.8,
            ("B1", "A2"): 0.8,
            ("A2", "B2"): 0.8,
            ("A_trap", "B_decoy"): 0.99,
        }

        def score_fn(left, right):
            return strong.get((left["id"], right["id"]), 0.05)

        seq = beam_search(
            pool,
            score_fn,
            creator_a="A",
            creator_b="B",
            beam_width=8,
            clip_min=1.5,
            clip_max=2.5,
            min_clips=4,
            max_clips=4,
            ideal_body_min=8.0,
            ideal_body_max=8.0,
            accept_body_min=8.0,
            accept_body_max=8.0,
        )
        self.assertEqual(len(seq), 4)
        self.assertTrue(creators_alternate(seq))
        self.assertGreaterEqual(transition_mean(seq, score_fn), 0.75)
        self.assertNotIn("B_decoy", [item["id"] for item in seq])


class BeatMathTests(unittest.TestCase):
    def test_nudge_rejects_a_cut_that_would_be_too_short(self):
        moved = nudge_cut_times(
            [1.0],
            [1.2],
            total=1.3,
            max_nudge=0.25,
            min_duration=0.4,
        )
        self.assertEqual(moved, [1.0])

    def test_nudge_ignores_a_distant_beat(self):
        moved = nudge_cut_times([2.0], [4.0], total=4.0, max_nudge=0.25, min_duration=0.5)
        self.assertEqual(moved, [2.0])

    def test_source_bounds_block_the_nudge(self):
        clips = [
            {
                "id": "a",
                "creatorId": "A",
                "sourcePath": "/a.mp4",
                "sourceStart": 1.0,
                "sourceEnd": 3.0,
                "duration": 2.0,
                "shotStart": 1.0,
                "shotEnd": 3.05,
            },
            {
                "id": "b",
                "creatorId": "B",
                "sourcePath": "/b.mp4",
                "sourceStart": 1.0,
                "sourceEnd": 3.0,
                "duration": 2.0,
                "shotStart": 0.0,
                "shotEnd": 5.0,
            },
        ]
        laid, total, applied = align_clips_to_beats(
            clips,
            [2.2],
            max_nudge=0.25,
            min_duration=1.5,
            max_duration=2.5,
        )
        self.assertEqual(applied, [])
        self.assertAlmostEqual(total, 4.0, places=3)
        self.assertAlmostEqual(laid[0]["duration"], 2.0, places=3)

    def test_energy_onsets_find_regular_pulses(self):
        sample_rate = 22050
        duration = 4.0
        pcm = np.zeros(int(sample_rate * duration), dtype=np.float64)
        expected = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5]
        burst = np.hanning(400)
        for beat in expected:
            start = int(beat * sample_rate)
            pcm[start : start + 400] += burst
        found = estimate_beats(pcm, sample_rate)
        self.assertGreaterEqual(len(found), 5)
        for beat in expected[1:-1]:
            self.assertTrue(any(abs(beat - guess) <= 0.08 for guess in found), msg=f"{beat} not in {found}")


class SliceTests(unittest.TestCase):
    def test_empty_detection_becomes_the_whole_video_and_still_slices(self):
        shots = usable_shots([], 8.0)
        self.assertEqual(shots, [(0.0, 8.0)])
        windows = slice_ranges(*shots[0])
        self.assertGreaterEqual(len(windows), 4)
        for start, end in windows:
            self.assertGreaterEqual(end - start, 0.8)
            self.assertLessEqual(end - start, 2.65)

    def test_short_flash_is_not_a_shot(self):
        self.assertEqual(usable_shots([(0.0, 0.2)], 0.2), [])


if __name__ == "__main__":
    unittest.main()
