from concurrent.futures import ThreadPoolExecutor
import os
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi.testclient import TestClient

from backend.app import app
from backend.trailers import attach_trailers, enqueue_trailer
from test_matches import MemberDatabaseCase


WORKER_HEADERS = {"Authorization": "Bearer fixture-worker-token"}
WORKER_SETTINGS = {
    "CAMEO_TRAILERS_ENABLED": "true",
    "CAMEO_TRAILER_WORKER_TOKEN": "fixture-worker-token",
}


class TrailerWorkerAccessTests(unittest.TestCase):
    def test_disabled_handoff_does_not_query_trailer_table(self):
        with patch.dict(os.environ, {"CAMEO_TRAILERS_ENABLED": "false"}):
            connection = Mock()
            match_id = uuid4()
            enqueue_trailer(connection, match_id)
            self.assertEqual(attach_trailers(connection, [{"id": match_id}]), [{"id": match_id, "trailer": None}])
            connection.execute.assert_not_called()
            with TestClient(app) as client:
                response = client.post("/internal/trailers/claim", headers=WORKER_HEADERS, json={})
                self.assertEqual(response.status_code, 404)

    def test_claim_requires_worker_credentials(self):
        with patch.dict(os.environ, WORKER_SETTINGS), TestClient(app) as client:
            for headers in ({}, {"Authorization": "Bearer wrong"}):
                response = client.post("/internal/trailers/claim", headers=headers, json={})
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers["WWW-Authenticate"], "Bearer")

    def test_completions_validate_asset_urls(self):
        path = f"/internal/trailers/{uuid4()}/complete"
        body = {"lease_token": str(uuid4()), "status": "ready"}
        with patch.dict(os.environ, WORKER_SETTINGS), TestClient(app) as client:
            for assets in ({}, {"video_url": "http://example.com/trailer.mp4"},
                           {"video_url": "https://user:secret@example.com/trailer.mp4"},
                           {"video_url": "https://example.com/trailer.mp4", "status": "failed"}):
                response = client.post(path, headers=WORKER_HEADERS, json={**body, **assets})
                self.assertEqual(response.status_code, 422)


class TrailerWorkerDatabaseTests(MemberDatabaseCase):
    def setUp(self):
        super().setUp()
        self.enterContext(patch.dict(os.environ, WORKER_SETTINGS))
        # Exercise the external trailer worker independently of the local remix queue.
        self.enterContext(patch("backend.matches.enqueue_remix"))
        self.worker = self.enterContext(TestClient(app))

    def claim(self):
        return self.worker.post("/internal/trailers/claim", headers=WORKER_HEADERS, json={})

    def finish(self, job, **body):
        return self.worker.post(f"/internal/trailers/{job['match_id']}/complete", headers=WORKER_HEADERS,
                                json={"lease_token": job["lease_token"], **body})

    def test_match_outbox_claim_and_completion_are_idempotent(self):
        match_id = self.match()
        for source, target in ((0, 1), (1, 0)):
            self.assertEqual(self.like(source, target).json()["match_id"], match_id)
            self.assertEqual(self.clients[source].get("/matches").json()[0]["trailer"], {"status": "processing"})
        self.assertEqual(self.clients[2].get("/matches").json(), [])

        with ThreadPoolExecutor(max_workers=2) as pool:
            claims = list(pool.map(lambda _: self.claim(), range(2)))
        self.assertEqual(sorted(response.status_code for response in claims), [200, 204])
        job = next(response.json() for response in claims if response.status_code == 200)
        self.assertEqual(job["match_id"], match_id)
        self.assertEqual(job["attempts"], 1)
        self.assertEqual({creator["username"] for creator in job["creators"]}, {"fictional_0", "fictional_1"})

        assets = {"status": "ready", "video_url": "https://example.com/trailer.mp4",
                  "poster_url": "https://example.com/poster.jpg"}
        for _ in range(2):
            completion = self.finish(job, **assets)
            self.assertEqual(completion.status_code, 200, completion.text)
            self.assertEqual(completion.json(), assets)
        self.assertEqual(self.finish(job, status="failed").status_code, 409)
        self.assertEqual(self.claim().status_code, 204)
        match = self.clients[0].get("/matches").json()[0]
        self.assertEqual(match["trailer"], assets)
        self.assertEqual(self.connection.execute("select count(*) from public.match_trailers").fetchone()[0], 1)

    def test_expired_claim_is_reassigned_and_cannot_complete(self):
        match_id = self.match()
        previous = self.claim().json()
        self.connection.execute("""
            update public.match_trailers set lease_expires_at = now() - interval '1 second' where match_id = %s
        """, (match_id,))
        self.assertEqual(self.finish(previous, status="failed").status_code, 409)
        job = self.claim().json()
        self.assertNotEqual(job["lease_token"], previous["lease_token"])
        self.assertEqual(job["attempts"], 2)
        self.assertEqual(self.finish(previous, status="failed").status_code, 409)
        completion = self.finish(job, status="failed")
        self.assertEqual(completion.status_code, 200, completion.text)
        self.assertEqual(self.clients[1].get("/matches").json()[0]["trailer"], {"status": "failed"})

    def test_old_match_stays_nullable(self):
        with patch.dict(os.environ, {"CAMEO_TRAILERS_ENABLED": "false"}):
            match_id = self.match()
        self.assertEqual(self.like(1, 0).json()["match_id"], match_id)
        self.assertIsNone(self.clients[0].get("/matches").json()[0]["trailer"])
        self.assertEqual(self.claim().status_code, 204)
