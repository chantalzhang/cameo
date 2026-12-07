import unittest
from uuid import uuid4

from backend.remix_api import MAX_RANGE_CHUNK, attach_remix_trailers, parse_byte_range


class _FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def fetchall(self):
        return self._rows


class _FakeConnection:
    def __init__(self, rows):
        self._rows = rows

    def execute(self, _sql, _params=None):
        return _FakeResult(self._rows)


class RemixApiTests(unittest.TestCase):
    def test_parse_byte_range_and_2mb_cap(self):
        self.assertEqual(parse_byte_range("bytes=0-99", 1000), (0, 99))
        self.assertEqual(parse_byte_range("bytes=500-", 1000), (500, 999))
        self.assertEqual(parse_byte_range("bytes=-200", 1000), (800, 999))
        self.assertEqual(parse_byte_range("bytes=0-5000", 1000), (0, 999))
        # Open-ended Range on 10 MB file caps at MAX_RANGE_CHUNK (2 MB) for Vercel safety
        big = 10 * 1024 * 1024
        self.assertEqual(parse_byte_range("bytes=0-", big), (0, MAX_RANGE_CHUNK - 1))
        self.assertIsNone(parse_byte_range("bytes=1000-", 1000))
        self.assertIsNone(parse_byte_range("bytes=500-400", 1000))
        self.assertIsNone(parse_byte_range("invalid", 1000))

    def test_attach_remix_trailers_maps_all_states_and_overrides_non_ready_external(self):
        m_ready, m_queued, m_failed, m_none, m_ext_ready = (
            uuid4(), uuid4(), uuid4(), uuid4(), uuid4()
        )
        matches = [
            {"id": m_ready, "trailer": {"status": "processing"}},  # should be overridden by ready remix
            {"id": m_queued, "trailer": None},
            {"id": m_failed, "trailer": None},
            {"id": m_none, "trailer": None},
            {"id": m_ext_ready, "trailer": {"status": "ready", "video_url": "https://cdn.example/ext.mp4"}},
        ]
        conn = _FakeConnection(
            [
                {"match_id": m_ready, "status": "ready", "has_output": True, "is_released": True},
                {"match_id": m_queued, "status": "queued", "has_output": False, "is_released": False},
                {"match_id": m_failed, "status": "failed", "has_output": False, "is_released": False},
                {"match_id": m_ext_ready, "status": "queued", "has_output": False, "is_released": False},
            ]
        )
        out = attach_remix_trailers(conn, matches)
        self.assertEqual(
            out[0]["trailer"],
            {
                "status": "ready",
                "video_url": f"/fastapi/matches/{m_ready}/remix/video",
                "poster_url": None,
            },
        )
        self.assertEqual(out[1]["trailer"], {"status": "processing"})
        self.assertEqual(out[2]["trailer"], {"status": "failed"})
        self.assertIsNone(out[3]["trailer"])
        # Already-ready external trailer is preserved
        self.assertEqual(out[4]["trailer"]["video_url"], "https://cdn.example/ext.mp4")


if __name__ == "__main__":
    unittest.main()
