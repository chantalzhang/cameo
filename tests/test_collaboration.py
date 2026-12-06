from concurrent.futures import ThreadPoolExecutor
import io
import json
import os
import unittest
from urllib.error import HTTPError
from uuid import uuid4
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.app import app
from backend.collaboration import generate_idea
from test_matches import MemberDatabaseCase, ORIGIN


class CollaborationTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"OPENROUTER_API_KEY": "private-key", "OPENROUTER_MODEL": "test-model"}))
        self.urlopen = self.enterContext(patch("backend.collaboration.urlopen"))

    def test_request_and_plain_text_response(self):
        result = {"choices": [{"finish_reason": "stop", "message": {
            "content": "Make a streetwear lookbook together."
        }}]}
        self.urlopen.return_value.__enter__.return_value = io.StringIO(json.dumps(result))
        profiles = [{"name": "Fictional model", "roles": ["model"], "styles": ["streetwear"]}]
        self.assertEqual(generate_idea(profiles), "Make a streetwear lookbook together.")
        request = self.urlopen.call_args.args[0]
        payload = json.loads(request.data)
        self.assertEqual(request.full_url, "https://openrouter.ai/api/v1/chat/completions")
        self.assertEqual(json.loads(payload["messages"][1]["content"]), profiles)
        self.assertEqual(payload["messages"][0]["role"], "system")
        self.assertEqual(payload["model"], "test-model")
        self.assertEqual(payload["max_tokens"], 300)
        self.assertEqual(request.get_header("Authorization"), "Bearer private-key")
        self.assertNotIn("private-key", request.full_url)

    def test_missing_key_does_not_call_provider(self):
        with patch.dict(os.environ, {"OPENROUTER_API_KEY": ""}):
            with self.assertRaises(HTTPException) as error:
                generate_idea([])
        self.assertEqual(error.exception.status_code, 503)
        self.urlopen.assert_not_called()

    def test_provider_errors_and_invalid_outputs_are_redacted(self):
        for body in ("bad JSON", "[]", "{}", '{"choices":[]}',
                     '{"choices":[{"finish_reason":"length","message":{"content":"cut off"}}]}',
                     '{"choices":[{"finish_reason":"stop","message":{"content":null}}]}',
                     '{"error":{"message":"private-key"}}'):
            self.urlopen.return_value.__enter__.return_value = io.StringIO(body)
            with self.assertRaises(HTTPException) as error:
                generate_idea([])
            self.assertEqual(error.exception.status_code, 502)
        self.urlopen.side_effect = HTTPError("https://openrouter.ai", 429, "private-key", {}, None)
        with self.assertRaises(HTTPException) as error:
            generate_idea([])
        self.assertNotIn("private-key", error.exception.detail)


class IdeaAuthTests(unittest.TestCase):
    def test_idea_requires_sign_in(self):
        with TestClient(app) as client:
            self.assertEqual(client.post(f"/matches/{uuid4()}/idea").status_code, 401)


class IdeaDatabaseTests(MemberDatabaseCase):
    def setUp(self):
        super().setUp()
        self.idea = self.enterContext(patch("backend.matches.generate_idea",
                                           return_value="Model and photographer: make a lookbook."))

    def test_like_mutual_match_opener_and_private_conversation(self):
        match_id = self.match()
        for index in (0, 1):
            rows = self.clients[index].get("/matches").json()
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["id"], match_id)
            self.assertEqual(rows[0]["partner"]["member_id"], str(self.ids[1-index]))
            self.assertEqual(rows[0]["idea"]["kind"], "collaboration_idea")
        self.assertEqual(self.clients[2].get("/matches").json(), [])
        self.assertEqual(self.idea.call_count, 1)
        for index, text in ((0, "Love it!"), (1, "Let's plan a shoot.")):
            response = self.clients[index].post(f"/matches/{match_id}/messages", headers=ORIGIN, json={"body": text})
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.json()["sender_member_id"], str(self.ids[index]))
        messages = self.clients[0].get(f"/matches/{match_id}/messages").json()
        self.assertEqual([m["kind"] for m in messages], ["collaboration_idea", "message", "message"])
        self.assertIsNone(messages[0]["sender_member_id"])
        self.assertEqual(messages, self.clients[1].get(f"/matches/{match_id}/messages").json())


    def test_duplicate_likes_and_retries_do_not_duplicate_matches_or_ideas(self):
        match_id = self.match()
        for _ in range(3):
            self.assertEqual(self.like(0, 1).json()["match_id"], match_id)
            self.assertEqual(self.like(1, 0).json()["match_id"], match_id)
            self.assertEqual(self.clients[0].post(f"/matches/{match_id}/idea", headers=ORIGIN).status_code, 200)
        self.assertEqual(self.idea.call_count, 1)
        self.assertEqual(self.connection.execute("select count(*) from public.member_likes").fetchone()[0], 2)
        self.assertEqual(self.connection.execute("select count(*) from public.matches").fetchone()[0], 1)


    def test_concurrent_idea_retries_only_generate_once(self):
        self.idea.side_effect = HTTPException(503, "Provider unavailable.")
        match_id = self.match()
        self.idea.side_effect = None
        self.idea.reset_mock()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda index: self.clients[index].post(
                f"/matches/{match_id}/idea", headers=ORIGIN), [0, 1]))
        self.assertTrue(all(r.status_code == 200 for r in results))
        self.assertEqual(results[0].json()["id"], results[1].json()["id"])
        self.assertEqual(self.idea.call_count, 1)


    def test_non_participant_cannot_read_send_or_generate(self):
        match_id = self.match()
        for method, suffix, body in (
            ("GET", "messages", None), ("POST", "messages", {"body": "Intrusion"}),
            ("POST", "idea", None),
        ):
            response = self.clients[2].request(method, f"/matches/{match_id}/{suffix}", headers=ORIGIN, json=body)
            self.assertEqual(response.status_code, 404)
        self.assertEqual(self.idea.call_count, 1)


    def test_provider_outage_does_not_block_matching_or_chat(self):
        self.idea.side_effect = HTTPException(503, "Provider unavailable.")
        match_id = self.match()
        self.assertEqual(self.like(0, 1).json()["idea_status"], "unavailable")
        response = self.clients[0].post(f"/matches/{match_id}/messages", headers=ORIGIN, json={"body": "Hello"})
        self.assertEqual(response.status_code, 201)
        self.idea.side_effect = None
        response = self.clients[1].post(f"/matches/{match_id}/idea", headers=ORIGIN)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["kind"], "collaboration_idea")


