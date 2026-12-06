import json
import os
from pathlib import Path
import unittest

import psycopg

from scripts.fetch_instagram import parse_profile


CATALOG = Path(__file__).resolve().parents[1] / "catalog/creators.json"


class CatalogTests(unittest.TestCase):
    def test_unique_valid_creators_across_categories(self):
        creators = json.loads(CATALOG.read_text())
        handles = [creator["username"] for creator in creators]
        self.assertEqual(len(handles), len(set(handles)))
        self.assertGreaterEqual(len({c["category"] for c in creators}), 7)
        for creator in creators:
            self.assertEqual(parse_profile(creator["username"]), creator["username"])
            self.assertTrue(creator["roles"])
            self.assertEqual(len(creator["roles"]), len(set(creator["roles"])))

    @unittest.skipUnless(os.environ.get("TEST_DATABASE_URL"), "Needs a disposable PostgreSQL database")
    def test_all_manifest_roles_exist_in_catalog(self):
        with psycopg.connect(os.environ["TEST_DATABASE_URL"]) as connection:
            available = {row[0] for row in connection.execute("select slug from public.creative_roles")}
        requested = {role for c in json.loads(CATALOG.read_text()) for role in c["roles"]}
        self.assertFalse(requested - available)
