import io
import json
import os
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from fastapi.testclient import TestClient

from backend.app import app


USER_ID = "00000000-0000-0000-0000-000000000001"
ENV = {"SUPABASE_URL": "https://project.supabase.co/", "SUPABASE_PUBLISHABLE_KEY": "test-key"}
HEADERS = {"Authorization": "Bearer test-access-token"}


class AuthTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, ENV))
        self.client = self.enterContext(TestClient(app))
        self.urlopen = self.enterContext(patch("backend.auth.urlopen"))

    def test_missing_or_wrong_scheme_does_not_contact_supabase(self):
        for headers in ({}, {"Authorization": "Basic secret"}, {"Authorization": "Bearer"}):
            with self.subTest(headers=headers):
                response = self.client.get("/me", headers=headers)
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers["www-authenticate"], "Bearer")
        self.urlopen.assert_not_called()

    def test_verified_user_and_request(self):
        self.urlopen.return_value.__enter__.return_value = io.StringIO(json.dumps({
            "id": USER_ID, "email": "demo@example.com",
            "user_metadata": {"private": "not exposed"}, "role": "authenticated",
        }))
        response = self.client.get("/me", headers=HEADERS)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"id": USER_ID, "email": "demo@example.com"})
        request = self.urlopen.call_args.args[0]
        self.assertEqual(request.full_url, "https://project.supabase.co/auth/v1/user")
        self.assertEqual(request.get_header("Authorization"), "Bearer test-access-token")
        self.assertEqual(request.get_header("Apikey"), "test-key")
        self.assertEqual(self.urlopen.call_args.kwargs["timeout"], 5)

    def test_user_without_email(self):
        self.urlopen.return_value.__enter__.return_value = io.StringIO(json.dumps({"id": USER_ID}))
        response = self.client.get("/me", headers=HEADERS)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"id": USER_ID, "email": None})

    def test_missing_configuration(self):
        for name in ENV:
            with self.subTest(name=name), patch.dict(os.environ, {name: ""}):
                self.assertEqual(self.client.get("/me", headers=HEADERS).status_code, 503)
        self.urlopen.assert_not_called()

    def test_rejected_sessions(self):
        for code in (401, 403):
            with self.subTest(code=code):
                self.urlopen.side_effect = HTTPError("https://project.supabase.co", code,
                                                    "private upstream message", {}, None)
                response = self.client.get("/me", headers=HEADERS)
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers["www-authenticate"], "Bearer")
                self.assertEqual(response.json()["detail"], "Invalid or expired session.")

    def test_upstream_failures_do_not_look_like_invalid_sessions(self):
        for error in (HTTPError("https://project.supabase.co", 500, "secret", {}, None),
                      HTTPError("https://project.supabase.co", 429, "secret", {}, None),
                      URLError("secret"), TimeoutError("secret")):
            with self.subTest(error=type(error).__name__):
                self.urlopen.side_effect = error
                response = self.client.get("/me", headers=HEADERS)
                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.json(), {"detail": "Authentication unavailable."})

    def test_invalid_upstream_responses(self):
        for body in ("not JSON", "{}", '{"id":"not-a-uuid"}'):
            with self.subTest(body=body):
                self.urlopen.return_value.__enter__.return_value = io.StringIO(body)
                self.assertEqual(self.client.get("/me", headers=HEADERS).status_code, 503)


if __name__ == "__main__":
    unittest.main()
