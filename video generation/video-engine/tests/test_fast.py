"""v2 scoring and search. No video files, no network."""

from __future__ import annotations

import unittest

import numpy as np

from engine.fast_scoring import FAST_CONFIG, LABELS, Pool, score_matrix
from engine.fast_sequence import beam_search, random_alternating


def _vec(seed: int) -> np.ndarray:
    v = np.random.default_rng(seed).normal(size=1024).astype(np.float32)
    v -= v.mean()
    return v / np.linalg.norm(v)


def _hist(k: int) -> list[float]:
    h = [0.0] * 27
    h[k] = 1.0
    return h


def _item(video: int, creator: int, *, edge_seed=1, hist=0, bright=0.5, motion=0.0, words=(), sharp=200.0) -> dict:
    return {"hist": _hist(hist), "edge": _vec(edge_seed), "brightness": bright, "sharpness": sharp,
            "motion": motion, "cx": 0.5, "cy": 0.5, "dirValid": False, "video": video, "creator": creator,
            "words": list(words)}


def _score(out_items, in_items):
    return score_matrix(Pool(out_items), Pool(in_items))


def label(s, i=0, j=0) -> str:
    return LABELS[int(s["label"][i, j])]


class ScoringTests(unittest.TestCase):
    def test_clear_shape_lead_is_named(self):
        s = _score([_item(0, 0, edge_seed=1, hist=0)], [_item(1, 1, edge_seed=1, hist=5, bright=0.6)])
        self.assertGreaterEqual(s["visual"][0, 0], FAST_CONFIG["visual_floor"])
        self.assertEqual(label(s), "shape")

    def test_no_margin_is_contrast(self):
        s = _score([_item(0, 0, edge_seed=1, hist=0, motion=0.05)], [_item(1, 1, edge_seed=1, hist=0, motion=0.05)])
        top = sorted([float(s[k][0, 0]) for k in ("shape", "color", "motion")])
        self.assertLess(top[-1] - top[-2], FAST_CONFIG["name_margin"])
        self.assertEqual(label(s), "contrast")

    def test_visual_floor_blocks_named_label(self):
        s = _score([_item(0, 0, edge_seed=1, hist=0, bright=0.0)], [_item(1, 1, edge_seed=1, hist=5, bright=1.0, sharp=1.0)])
        self.assertGreater(s["shape"][0, 0] - s["color"][0, 0], FAST_CONFIG["name_margin"])
        self.assertLess(s["visual"][0, 0], FAST_CONFIG["visual_floor"])
        self.assertEqual(label(s), "contrast")

    def test_no_tag_semantic_signal(self):
        s = _score([_item(0, 0)], [_item(1, 1)])
        self.assertNotIn("semantic", s)

    def test_dialogue_cannot_win_without_visual_floor(self):
        words = ["perfume", "bottle", "morning"]
        bad = _score([_item(0, 0, edge_seed=1, hist=0, bright=0.0, words=words)],
                     [_item(1, 1, edge_seed=2, hist=9, bright=1.0, words=words)])
        self.assertEqual(float(bad["dialogue"][0, 0]), 1.0)
        self.assertLess(bad["visual"][0, 0], FAST_CONFIG["visual_floor"])
        self.assertEqual(float(bad["total"][0, 0]), float(bad["visual"][0, 0]))
        self.assertEqual(label(bad), "contrast")

    def test_dialogue_alone_never_beats_better_visual(self):
        words = ["perfume", "bottle"]
        out = [_item(0, 0, edge_seed=1, hist=0, bright=0.0, words=words)]
        ins = [
            _item(1, 1, edge_seed=2, hist=9, bright=1.0, words=words),
            _item(2, 1, edge_seed=1, hist=0, bright=0.0),
        ]
        s = _score(out, ins)
        self.assertGreater(s["total"][0, 1], s["total"][0, 0])

    def test_dialogue_bonus_small_when_visual_clears(self):
        words = ["perfume", "bottle"]
        a = _score([_item(0, 0, words=words)], [_item(1, 1, words=words)])
        b = _score([_item(0, 0)], [_item(1, 1)])
        self.assertLessEqual(float(a["total"][0, 0] - b["total"][0, 0]), FAST_CONFIG["dialogue_weight"] + 1e-6)

    def test_same_source_and_same_creator_invalid(self):
        s = _score([_item(0, 0), _item(1, 0)], [_item(0, 0), _item(2, 1)])
        self.assertFalse(s["valid"][0, 0])
        self.assertFalse(s["valid"][1, 0])
        self.assertTrue(s["valid"][1, 1])
        self.assertLess(s["total"][0, 0], s["visual"][0, 0])


class SequenceTests(unittest.TestCase):
    def test_no_source_reuse(self):
        # Four segments from only two videos, alternating creators: reuse would be the easy path.
        items = [_item(0, 0, edge_seed=1), _item(0, 0, edge_seed=1), _item(1, 1, edge_seed=1), _item(1, 1, edge_seed=1)]
        s = _score(items, items)
        seq = beam_search(s["total"], s["valid"], Pool(items).video, np.zeros(4), n_clips=4)
        videos = [items[i]["video"] for i in seq]
        self.assertEqual(len(videos), len(set(videos)))
        self.assertEqual(len(seq), 2)

    def test_no_source_reuse_larger_pool(self):
        items = [_item(v, v % 2, edge_seed=v % 3 + 1, hist=v % 4) for v in range(8) for _ in range(3)]
        s = _score(items, items)
        pool = Pool(items)
        seq = beam_search(s["total"], s["valid"], pool.video, np.zeros(len(items)), n_clips=8)
        videos = [int(pool.video[i]) for i in seq]
        self.assertEqual(len(videos), len(set(videos)))
        self.assertEqual(len(seq), 8)
        creators = [int(pool.creator[i]) for i in seq]
        self.assertTrue(all(a != b for a, b in zip(creators[:-1], creators[1:])))

    def test_baseline_no_reuse(self):
        items = [_item(v, v % 2) for v in range(6) for _ in range(2)]
        pool = Pool(items)
        seq = random_alternating(pool.creator, pool.video, 6, np.random.default_rng(1))
        videos = [int(pool.video[i]) for i in seq]
        self.assertEqual(len(videos), len(set(videos)))


if __name__ == "__main__":
    unittest.main()
