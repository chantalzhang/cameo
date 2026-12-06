from concurrent.futures import ThreadPoolExecutor
import os
import unittest
from uuid import uuid4
from unittest.mock import patch

from fastapi.testclient import TestClient
import psycopg
from psycopg.conninfo import make_conninfo

from backend.app import app
from backend.sessions import token_hash


ORIGIN = {"Origin": "https://testserver"}


class MatchAuthTests(unittest.TestCase):
    def test_routes_require_sign_in(self):
        with TestClient(app) as client:
            self.assertEqual(client.get("/matches").status_code, 401)
            self.assertEqual(client.post("/likes", json={"target_member_id": str(uuid4())}).status_code, 401)


@unittest.skipUnless(os.environ.get("TEST_DATABASE_URL"), "Needs a disposable PostgreSQL database")
class MemberDatabaseCase(unittest.TestCase):
    def setUp(self):
        # Destructive tests: never use the live/demo Supabase URL.
        url = make_conninfo(os.environ["TEST_DATABASE_URL"], sslmode="disable")
        self.connection = psycopg.connect(url, autocommit=True)
        self.addCleanup(self.connection.close)
        self.connection.execute("truncate public.creators, public.posts cascade")
        self.enterContext(patch.dict(os.environ, {"DATABASE_URL": url, "CAMEO_APP_URL": "https://testserver/", "OPENROUTER_API_KEY": ""}))
        self.clients, self.ids = [], []
        for index in range(3):
            creator = self.connection.execute("""
                insert into public.creators (username, name, profile_url)
                values (%s, %s, 'https://example.com') returning id
            """, (f"fictional_{index}", f"Fictional creator {index}")).fetchone()[0]
            member = self.connection.execute("""
                insert into public.member_profiles (instagram_user_id, creator_id)
                values (%s, %s) returning id
            """, (str(index + 100), creator)).fetchone()[0]
            token = f"fictional-session-{index}"
            self.connection.execute("insert into public.member_sessions values (%s, %s, now()+interval '1 day')",
                                    (token_hash(token), member))
            client = self.enterContext(TestClient(app, base_url="https://testserver"))
            client.cookies.set("cameo_session", token)
            self.clients.append(client)
            self.ids.append(member)

    def like(self, source, target):
        return self.clients[source].post("/likes", headers=ORIGIN,
                                         json={"target_member_id": str(self.ids[target])})

    def match(self):
        self.assertFalse(self.like(0, 1).json()["matched"])
        response = self.like(1, 0)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["match_id"]

class LikeDatabaseTests(MemberDatabaseCase):
    def test_mutual_match_is_private_and_persistent(self):
        match_id = self.match()
        for index in (0, 1):
            matches = self.clients[index].get("/matches").json()
            self.assertEqual(len(matches), 1)
            self.assertEqual(matches[0]["id"], match_id)
            self.assertEqual(matches[0]["partner"]["member_id"], str(self.ids[1-index]))
        self.assertEqual(self.clients[2].get("/matches").json(), [])

    def test_duplicate_likes_create_one_match(self):
        match_id = self.match()
        for _ in range(3):
            self.assertEqual(self.like(0, 1).json()["match_id"], match_id)
            self.assertEqual(self.like(1, 0).json()["match_id"], match_id)
        self.assertEqual(self.connection.execute("select count(*) from public.member_likes").fetchone()[0], 2)
        self.assertEqual(self.connection.execute("select count(*) from public.matches").fetchone()[0], 1)

    def test_simultaneous_likes_create_one_match(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda pair: self.like(*pair), [(0, 1), (1, 0)]))
        self.assertTrue(all(r.status_code == 200 for r in results))
        self.assertEqual(self.connection.execute("select count(*) from public.matches").fetchone()[0], 1)

    def test_self_unknown_and_discovery_only_targets_are_rejected(self):
        self.assertEqual(self.like(0, 0).status_code, 422)
        response = self.clients[0].post("/likes", headers=ORIGIN, json={"target_member_id": str(uuid4())})
        self.assertEqual(response.status_code, 404)
        creator = self.connection.execute("""
            insert into public.creators (username, profile_url) values ('discovery_only','https://example.com') returning id
        """).fetchone()[0]
        response = self.clients[0].post("/likes", headers=ORIGIN, json={"target_member_id": str(creator)})
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.connection.execute("select count(*) from public.member_likes").fetchone()[0], 0)

    def test_cross_origin_like_is_rejected(self):
        response = self.clients[0].post("/likes", headers={"Origin": "https://evil.example"},
                                       json={"target_member_id": str(self.ids[1])})
        self.assertEqual(response.status_code, 403)


if __name__ == "__main__":
    unittest.main()
