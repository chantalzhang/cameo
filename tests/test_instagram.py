import io
import json
import os
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
import psycopg
from psycopg.conninfo import make_conninfo

from backend.app import app
from backend.instagram import instagram_identity
from backend.sessions import token_hash
from scripts.import_instagram import import_posts
from scripts.tag_creator import tag_creator


ENV = {
    "META_APP_ID": "demo-app", "META_APP_SECRET": "demo-secret", "INSTAGRAM_CONFIG_ID": "demo-config",
    "INSTAGRAM_REDIRECT_URI": "https://testserver/auth/instagram/callback",
    "CAMEO_APP_URL": "https://testserver/",
}
ORIGIN = {"Origin": "https://testserver"}
MEDIA = {"media_product_type": "REELS", "permalink": "https://www.instagram.com/reel/OWN_REEL/",
         "caption": "Our own work", "timestamp": "2026-12-01T00:00:00Z"}


class InstagramProviderTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, ENV))
        self.urlopen = self.enterContext(patch("backend.instagram.urlopen"))

    def responses(self, token, profile, media):
        accounts = {"data": [{"id": "123", "username": "demo"}]}
        self.urlopen.side_effect = [io.StringIO(json.dumps(item)) for item in (token, accounts, profile, media)]

    def test_unified_login_uses_the_assigned_instagram_identity(self):
        profile = {"id": "123", "username": "demo", "name": "Demo"}
        self.responses({"access_token": "private-token"}, profile,
                       {"data": [{"media_product_type": "FEED"}, MEDIA]})
        actual, posts = instagram_identity("one-use-code")
        self.assertEqual(actual, {"user_id": "123", "username": "demo", "name": "Demo"})
        self.assertEqual([p["id"] for p in posts], ["OWN_REEL"])
        calls = self.urlopen.call_args_list
        self.assertEqual(len(calls), 4)
        self.assertNotIn("private-token", repr(posts))
        self.assertTrue(all("private-token" not in c.args[0].full_url for c in calls))
        self.assertTrue(all(urlsplit(c.args[0].full_url).netloc == "graph.facebook.com" for c in calls))
        payload = parse_qs(urlsplit(calls[0].args[0].full_url).query)
        self.assertEqual(payload["client_secret"], ["demo-secret"])
        self.assertEqual(payload["redirect_uri"], [ENV["INSTAGRAM_REDIRECT_URI"]])
        self.assertIn("/me/assigned_instagram_accounts?", calls[1].args[0].full_url)
        self.assertIn("/123?", calls[2].args[0].full_url)
        self.assertEqual(calls[1].args[0].get_header("Authorization"), "Bearer private-token")

    def test_zero_or_multiple_accounts_are_not_silently_selected(self):
        for accounts in ({"data": []}, {"data": [{"id": "123"}, {"id": "456"}]},
                         {"data": [{"id": "123"}], "paging": {"next": "another-page"}}):
            self.urlopen.side_effect = [io.StringIO(json.dumps(item)) for item in
                                       ({"access_token": "token"}, accounts)]
            with self.assertRaises(HTTPException) as error:
                instagram_identity("code")
            self.assertEqual(error.exception.status_code, 409)

    def test_invalid_assigned_account_is_rejected(self):
        for accounts in ({"data": "bad"}, {"data": ["bad"]}, {"data": [{"id": "../me"}]}):
            self.urlopen.side_effect = [io.StringIO(json.dumps(item)) for item in
                                       ({"access_token": "token"}, accounts)]
            with self.assertRaises(HTTPException) as error:
                instagram_identity("code")
            self.assertEqual(error.exception.status_code, 502)

    def test_errors_are_redacted(self):
        self.urlopen.side_effect = HTTPError("https://api.instagram.com", 400, "private-token", {}, None)
        with self.assertRaises(HTTPException) as error:
            instagram_identity("code")
        self.assertEqual(error.exception.status_code, 502)
        self.assertNotIn("private-token", str(error.exception.detail))

    def test_bad_profile_media_and_permalinks_fail_closed(self):
        for profile, media in (
            ({"username": "demo"}, {"data": []}),
            ({"id": "456", "username": "demo"}, {"data": []}),
            ({"id": "123", "username": "demo"}, {"data": "bad"}),
            ({"id": "123", "username": "demo"}, {"data": [{**MEDIA, "permalink": "https://evil.example/reel/ID/"}]}),
        ):
            self.responses({"access_token": "token"}, profile, media)
            with self.assertRaises(HTTPException) as error:
                instagram_identity("code")
            self.assertEqual(error.exception.status_code, 502)

    def test_bad_state_never_contacts_database_or_instagram(self):
        with TestClient(app) as client, patch("backend.instagram.database") as database:
            for state in ("wrong", "é"):
                response = client.get("/auth/instagram/callback", params={"state": state, "code": "code"})
                self.assertEqual(response.status_code, 400)
            database.assert_not_called()
        self.urlopen.assert_not_called()

    def test_missing_config_never_contacts_database(self):
        for key in ("META_APP_ID", "META_APP_SECRET", "INSTAGRAM_CONFIG_ID"):
            with self.subTest(key=key), patch.dict(os.environ, {key: ""}), TestClient(app) as client:
                with patch("backend.instagram.database") as database:
                    self.assertEqual(client.get("/auth/instagram/start").status_code, 503)
                    database.assert_not_called()


@unittest.skipUnless(os.environ.get("TEST_DATABASE_URL"), "Needs a disposable PostgreSQL database")
class InstagramDatabaseTests(unittest.TestCase):
    def setUp(self):
        # Destructive tests: disposable PostgreSQL only, never live Supabase.
        url = make_conninfo(os.environ["TEST_DATABASE_URL"], sslmode="disable")
        self.connection = psycopg.connect(url, autocommit=True)
        self.addCleanup(self.connection.close)
        self.connection.execute("truncate public.creators, public.posts, public.login_states cascade")
        self.enterContext(patch.dict(os.environ, {**ENV, "DATABASE_URL": url}))
        self.client = self.enterContext(TestClient(app, base_url="https://testserver"))
        self.identity = {"user_id": "123", "username": "demo", "name": "Demo"}
        self.media = [MEDIA]
        self.urlopen = self.enterContext(patch("backend.instagram.urlopen", side_effect=self.provider))

    def provider(self, request, **kwargs):
        path = urlsplit(request.full_url).path
        if path.endswith("/oauth/access_token"):
            result = {"access_token": "private-provider-token"}
        elif path.endswith("/me/assigned_instagram_accounts"):
            result = {"data": [{"id": self.identity["user_id"], "username": self.identity["username"]}]}
        elif path.endswith("/media"):
            result = {"data": self.media}
        else:
            result = {"id": self.identity["user_id"], "username": self.identity["username"], "name": self.identity["name"]}
        return io.StringIO(json.dumps(result))

    def start(self, client=None):
        client = client or self.client
        response = client.get("/auth/instagram/start", follow_redirects=False)
        self.assertEqual(response.status_code, 302)
        self.assertIn("HttpOnly", response.headers["set-cookie"])
        self.assertIn("Secure", response.headers["set-cookie"])
        query = parse_qs(urlsplit(response.headers["location"]).query)
        self.assertEqual(urlsplit(response.headers["location"]).netloc, "www.facebook.com")
        self.assertEqual(query["config_id"], [ENV["INSTAGRAM_CONFIG_ID"]])
        self.assertEqual(query["client_id"], [ENV["META_APP_ID"]])
        self.assertEqual(query["prompt"], ["login"])
        self.assertNotIn("scope", query)
        self.assertNotIn("client_secret", query)
        return query["state"][0]

    def login(self, client=None):
        client = client or self.client
        state = self.start(client)
        response = client.get("/auth/instagram/callback", params={"state": state, "code": "code"},
                              follow_redirects=False)
        self.assertEqual(response.status_code, 303, response.text)
        self.assertEqual(response.headers["location"], ENV["CAMEO_APP_URL"])
        return response

    def test_sign_in_profile_personalized_feed_and_logout(self):
        self.login()
        user_id = self.client.get("/me").json()["id"]
        token = self.client.cookies.get("cameo_session")
        stored = self.connection.execute("select token_hash from public.member_sessions").fetchone()[0]
        self.assertEqual(stored, token_hash(token))
        self.assertNotEqual(stored, token)
        profile = self.client.get("/me/profile").json()
        self.assertEqual(profile["username"], "demo")
        self.assertEqual(profile["roles"], [])
        body = {"name": "My name", "bio": "A model", "roles": ["model"], "styles": ["streetwear"]}
        response = self.client.patch("/me/profile", json=body, headers=ORIGIN)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["roles"], ["model"])
        for username, role in (("designer", "fashion_designer"), ("peer", "model")):
            import_posts(self.connection, [{"id": username, "platform": "instagram",
                "url": f"https://www.instagram.com/reel/{username}/",
                "creator": {"username": username, "profile_url": f"https://www.instagram.com/{username}/"}}])
            tag_creator(self.connection, username, roles=[role])
        result = self.client.get("/me/feed").json()
        self.assertEqual([p["id"] for p in result], ["designer", "peer"])
        self.assertTrue(all(p["creator"]["member_id"] is None for p in result))
        public = self.client.get("/feed").json()
        own = next(p for p in public if p["id"] == "OWN_REEL")
        self.assertEqual(own["creator"]["member_id"], user_id)
        self.assertTrue({"model", "musician", "chef"} <= {
            role["slug"] for role in self.client.get("/catalog").json()["roles"]
        })
        self.assertEqual(self.client.post("/auth/logout", headers=ORIGIN).status_code, 204)
        self.client.cookies.set("cameo_session", token)
        self.assertEqual(self.client.get("/me").status_code, 401)

    def test_returning_user_reuses_identity_and_preserves_edits(self):
        self.login()
        before = self.client.get("/me").json()
        old_token = self.client.cookies.get("cameo_session")
        self.client.patch("/me/profile", headers=ORIGIN,
                          json={"name": "Chosen name", "bio": "My bio", "roles": ["model"], "styles": []})
        self.identity["username"] = "renamed"
        self.login()
        self.assertEqual(self.client.get("/me").json(), before)
        profile = self.client.get("/me/profile").json()
        self.assertEqual(profile["name"], "Chosen name")
        self.assertEqual(profile["bio"], "My bio")
        self.assertEqual(profile["roles"], ["model"])
        self.assertEqual(profile["username"], "renamed")
        self.assertEqual(self.connection.execute("select count(*) from public.member_profiles").fetchone()[0], 1)
        self.assertEqual(self.connection.execute("select count(*) from public.posts").fetchone()[0], 1)
        self.assertIsNone(self.connection.execute("select 1 from public.member_sessions where token_hash=%s",
                                                (token_hash(old_token),)).fetchone())

    def test_expired_denied_and_replayed_states(self):
        state = self.start()
        self.connection.execute("update public.login_states set expires_at = now() - interval '1 second'")
        self.assertEqual(self.client.get("/auth/instagram/callback", params={"state": state, "code": "code"}).status_code, 400)
        state = self.start()
        self.assertEqual(self.client.get("/auth/instagram/callback", params={"state": state, "error": "denied"}).status_code, 400)
        self.assertEqual(self.client.get("/auth/instagram/callback", params={"state": state, "code": "code"}).status_code, 400)
        self.urlopen.assert_not_called()

    def test_provider_failure_leaves_no_partial_member(self):
        state = self.start()
        self.urlopen.side_effect = HTTPError("https://api.instagram.com", 500, "private-provider-token", {}, None)
        response = self.client.get("/auth/instagram/callback", params={"state": state, "code": "code"})
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("private-provider-token", response.text)
        self.assertEqual(self.connection.execute("select count(*) from public.member_profiles").fetchone()[0], 0)
        self.assertEqual(self.connection.execute("select count(*) from public.member_sessions").fetchone()[0], 0)
        self.assertEqual(self.connection.execute("select count(*) from public.login_states").fetchone()[0], 0)

    def test_conflicting_identity_does_not_take_over_a_member(self):
        self.login()
        original = self.client.get("/me").json()
        self.identity["user_id"] = "999"
        state = self.start()
        response = self.client.get("/auth/instagram/callback", params={"state": state, "code": "code"})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.client.get("/me").json(), original)
        self.assertEqual(self.connection.execute(
            "select instagram_user_id from public.member_profiles"
        ).fetchone()[0], "123")
        self.assertEqual(self.connection.execute("select count(*) from public.member_profiles").fetchone()[0], 1)

    def test_no_reels_still_allows_sign_in(self):
        self.media = []
        self.login()
        self.assertEqual(self.client.get("/me").status_code, 200)
        self.assertEqual(self.client.get("/me/feed").json(), [])
        self.assertEqual(self.connection.execute(
            "select status from public.member_video_sync_jobs"
        ).fetchall(), [("queued",)])

    def test_profile_validation_and_cross_origin_writes(self):
        self.login()
        body = {"name": "Changed", "bio": "Changed", "roles": ["unknown"], "styles": []}
        self.assertEqual(self.client.patch("/me/profile", json=body, headers=ORIGIN).status_code, 422)
        self.assertEqual(self.client.get("/me/profile").json()["name"], "Demo")
        body["roles"] = ["model"]
        self.assertEqual(self.client.patch("/me/profile", json=body, headers={"Origin": "https://evil.example"}).status_code, 403)
        self.assertEqual(self.client.post("/auth/logout").status_code, 403)
        self.assertEqual(self.client.get("/me").status_code, 200)

    def test_session_expiry(self):
        self.login()
        self.connection.execute("update public.member_sessions set expires_at=now()-interval '1 second'")
        self.assertEqual(self.client.get("/me/profile").status_code, 401)

    def test_profiles_are_scoped_to_the_signed_in_user(self):
        self.login()
        original = self.client.get("/me/profile").json()
        other = self.enterContext(TestClient(app, base_url="https://testserver"))
        self.identity = {"user_id": "456", "username": "other", "name": "Other"}
        self.media = []
        self.login(other)
        body = {"id": original["id"], "name": "Second member", "bio": "", "roles": [], "styles": []}
        self.assertEqual(other.patch("/me/profile", headers=ORIGIN, json=body).status_code, 200)
        self.assertEqual(self.client.get("/me/profile").json(), original)
        self.assertEqual(other.get("/me/profile").json()["name"], "Second member")


if __name__ == "__main__":
    unittest.main()
