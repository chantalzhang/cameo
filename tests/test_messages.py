import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from backend.app import app
from test_matches import MemberDatabaseCase, ORIGIN


class MessageAuthTests(unittest.TestCase):
    def test_messages_require_sign_in(self):
        path = f"/matches/{uuid4()}/messages"
        with TestClient(app) as client:
            self.assertEqual(client.get(path).status_code, 401)
            self.assertEqual(client.post(path, json={"body": "Hello"}).status_code, 401)


class MessageDatabaseTests(MemberDatabaseCase):
    def test_private_persisted_conversation(self):
        match_id = self.match()
        for index, text in ((0, "Hello"), (1, "Let's plan a shoot")):
            response = self.clients[index].post(f"/matches/{match_id}/messages", headers=ORIGIN, json={"body": text})
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.json()["sender_member_id"], str(self.ids[index]))
        response = self.clients[0].get(f"/matches/{match_id}/messages")
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(len(response.json()), 2)
        self.assertEqual(response.json(), self.clients[1].get(f"/matches/{match_id}/messages").json())

    def test_non_participant_cannot_read_or_send(self):
        path = f"/matches/{self.match()}/messages"
        self.assertEqual(self.clients[2].get(path).status_code, 404)
        self.assertEqual(self.clients[2].post(path, headers=ORIGIN, json={"body": "Intrusion"}).status_code, 404)

    def test_requires_an_existing_mutual_match(self):
        self.like(0, 1)
        response = self.clients[0].post(f"/matches/{uuid4()}/messages", headers=ORIGIN, json={"body": "Not matched"})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.connection.execute("select count(*) from public.messages").fetchone()[0], 0)

    def test_validation_origin_and_sender_spoofing(self):
        path = f"/matches/{self.match()}/messages"
        for body in ({"body": " "}, {"body": "\t\n"}, {"body": "x"*4001},
                     {"body": "Spoofed", "sender_member_id": str(self.ids[2])},
                     {"body": "Spoofed", "kind": "collaboration_idea"}):
            self.assertEqual(self.clients[0].post(path, headers=ORIGIN, json=body).status_code, 422)
        self.assertEqual(self.clients[0].post(path, json={"body": "Missing origin"}).status_code, 403)

    def test_message_cursor_and_limits(self):
        path = f"/matches/{self.match()}/messages"
        for text in ("One", "Two", "Three"):
            self.clients[0].post(path, headers=ORIGIN, json={"body": text})
        first = self.clients[0].get(path+"?limit=2").json()
        second = self.clients[0].get(path+f"?after_id={first[-1]['id']}&limit=2").json()
        self.assertEqual(len(first+second), 3)
        self.assertEqual(len({m["id"] for m in first+second}), 3)
        for query in ("limit=0", "limit=101", "after_id=-1"):
            self.assertEqual(self.clients[0].get(path+"?"+query).status_code, 422)
