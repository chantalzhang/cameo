from uuid import UUID

from psycopg.rows import dict_row

from test_matches import MemberDatabaseCase, ORIGIN
from worker.remix_worker import claim_next_job


class RemixDatabaseTests(MemberDatabaseCase):
    def test_mutual_match_enqueues_once_and_claims_stale_jobs(self):
        match_id = self.match()
        self.like(0, 1)
        self.assertEqual(self.connection.execute("select count(*) from public.remix_jobs").fetchone()[0], 1)
        with self.connection.cursor(row_factory=dict_row) as cursor:
            match, started_at = claim_next_job(cursor)
            self.assertEqual(match["id"], UUID(match_id))
            self.assertIsNone(claim_next_job(cursor))
            cursor.execute("update public.remix_jobs set started_at = now() - interval '21 minutes'")
            _, reclaimed_at = claim_next_job(cursor)
            self.assertGreater(reclaimed_at, started_at)
        self.assertEqual(self.clients[0].get("/matches").json()[0]["trailer"], {"status": "processing"})

    def test_ready_video_is_private_and_supports_range_playback(self):
        match_id = self.match()
        path = f"/matches/{match_id}/remix"
        self.assertEqual(self.clients[0].get(path).json()["status"], "queued")
        payload = bytes(range(256)) * 64  # Synthetic bytes; no real creator footage.
        self.connection.execute(
            "update public.remix_jobs set status = 'ready', output = %s where match_id = %s",
            (payload, match_id),
        )
        self.assertEqual(self.clients[0].get(path).json()["status"], "ready")
        self.assertEqual(self.clients[2].get(path).status_code, 404)
        self.assertEqual(self.clients[2].get(path + "/video").status_code, 404)
        response = self.clients[1].get(path + "/video", headers={"Range": "bytes=100-199"})
        self.assertEqual(response.status_code, 206)
        self.assertEqual(response.content, payload[100:200])
        self.assertEqual(response.headers["content-range"], f"bytes 100-199/{len(payload)}")
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        self.assertEqual(self.clients[0].head(path + "/video").headers["content-length"], str(len(payload)))
        self.assertEqual(self.clients[0].get(path + "/video").content, payload)
        self.assertEqual(self.clients[0].get("/matches").json()[0]["trailer"]["status"], "ready")

    def test_mutual_connections_and_follower_fallback(self):
        self.match()
        for member_id in self.ids[:2]:
            self.connection.execute(
                "insert into public.member_connections (member_id, connected_member_id) values (%s, %s)",
                (member_id, self.ids[2]),
            )
        response = self.clients[0].get("/matches")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()[0]["mutual"]["member_id"], str(self.ids[2]))
        self.connection.execute("delete from public.member_connections")
        for member_id in self.ids[:2]:
            self.connection.execute("""
                insert into public.member_social_followers (member_id, platform, follower_username)
                values (%s, 'instagram', 'fictional_follower')
            """, (member_id,))
        mutual = self.clients[0].get("/matches").json()[0]["mutual"]
        self.assertEqual(mutual["username"], "fictional_follower")
        self.assertIsNone(mutual["member_id"])

    def test_location_update_and_empty_member_feed(self):
        response = self.clients[0].post("/me/location", headers=ORIGIN,
                                        json={"latitude": 0, "longitude": 0, "label": "Synthetic location"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["updated"])
        self.assertEqual(self.connection.execute(
            "select latitude, longitude from public.member_profiles where id = %s", (self.ids[0],)
        ).fetchone(), (0, 0))
        response = self.clients[0].get("/me/feed")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), [])

    def test_restored_tables_are_private_and_member_deletion_cascades(self):
        tables = ["member_source_videos", "member_video_sync_jobs", "remix_jobs",
                  "member_connections", "member_social_followers"]
        private = self.connection.execute(
            "select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relname = any(%s)",
            (tables,),
        ).fetchall()
        self.assertEqual(dict(private), dict.fromkeys(tables, True))
        self.assertEqual(self.connection.execute(
            "select count(*) from pg_policies where schemaname = 'public' and tablename = any(%s)", (tables,)
        ).fetchone()[0], 0)
        self.match()
        self.connection.execute(
            "insert into public.member_video_sync_jobs (member_id, status) values (%s, 'queued')",
            (self.ids[0],),
        )
        self.connection.execute("""
            insert into public.member_source_videos (member_id, external_id, permalink, byte_size, media)
            values (%s, 'synthetic', 'https://example.com/fixture', 4, %s)
        """, (self.ids[0], b"test"))
        self.connection.execute("delete from public.member_profiles where id = %s", (self.ids[0],))
        for table in tables:
            self.assertEqual(self.connection.execute(f"select count(*) from public.{table}").fetchone()[0], 0)
