import unittest

from backend.feed_ranking import (MEMBER_FEED, _clip_match, _embed_text, _follower_penalty, _place_boost,
                                  _viewer_complement_roles, rank_member_feed)


TORONTO = (43.6532, -79.3832)
MISSISSAUGA = (43.5890, -79.6441)
MONTREAL = (45.5019, -73.5674)
PUBLIC_KEYS = {"id", "platform", "url", "caption", "hashtags", "mentions", "tagged_users", "coauthors",
               "published_at", "duration_seconds", "transcript", "inline_playable", "creator", "mutual", "liked", "recommendation"}


def post(post_id, primary, *, complementary=False, reverse=False, coords=None, label=None, playable=True,
         caption="", followers=None, embedding=None, username=None):
    lat, lon = coords or (None, None)
    username = username or post_id
    return {
        "id": post_id, "platform": "instagram", "url": f"https://www.instagram.com/reel/{post_id}/",
        "caption": caption, "hashtags": [], "mentions": [], "tagged_users": [], "coauthors": [],
        "published_at": None, "duration_seconds": None, "transcript": None,
        "inline_playable": playable, "post_embedding": embedding,
        "playability_tier": 0 if playable else 2, "creator_slot": 1,
        "complementary": complementary, "reverse_complementary": reverse,
        "shared_styles": 0, "affinity": 0, "reciprocal_boost": 0,
        "candidate_lat": None, "candidate_lon": None, "candidate_location_label": None,
        "all_roles": [primary], "all_styles": [], "vibe_summary": None,
        "creator_lat": lat, "creator_lon": lon, "creator_followers": followers, "location_label": label,
        "creator_embedding": None, "primary_role": primary,
        "creator": {"username": username, "name": username, "profile_url": f"https://www.instagram.com/{username}/",
                    "bio": "", "website": None, "category": None, "member_id": None, "avatar_url": None},
        "mutual": None, "liked": False,
        "recommendation": {"complementary_roles": [], "profile_styles": [], "liked_roles": [], "liked_styles": []},
    }


class FakeResult:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return self.rows


class FakeConnection:
    def __init__(self, pool, viewer=None):
        self.pool, self.viewer = pool, viewer or {}

    def execute(self, sql, params=()):
        if sql is MEMBER_FEED:
            return FakeResult(self.pool)
        if "from public.member_profiles m" in sql:
            row = {"latitude": None, "longitude": None, "location_label": None, "creator_lat": None,
                   "creator_lon": None, "creator_label": None, "follower_count": None, "username": "me",
                   "embedding": None}
            return FakeResult([{**row, **self.viewer}])
        return FakeResult([])


def rank(pool, viewer=None, roles=("tech",), bio="", limit=20):
    profile = {"username": "me", "bio": bio, "roles": list(roles), "styles": []}
    return rank_member_feed(FakeConnection(pool, viewer), "viewer-id", profile, [], limit, 0)


def located_pool():
    return [
        post("builder", "startup_builder", complementary=True, reverse=True, coords=TORONTO),
        post("peer", "tech", coords=MISSISSAUGA),
        post("scarborough", "startup_builder", complementary=True, label="Scarborough, ON"),
        post("lifestyle", "lifestyle", coords=TORONTO),
        post("montreal", "startup_builder", complementary=True, coords=MONTREAL),
        post("nowhere", "startup_builder", complementary=True, label="  "),
        post("ottawa", "startup_builder", complementary=True, label="Ottawa"),
        post("stalled", "startup_builder", complementary=True, coords=TORONTO, playable=False),
        post("self", "tech", coords=TORONTO, username="Me"),
    ]


class GtaGateTests(unittest.TestCase):
    def test_gta_viewer_gets_short_page_of_local_playable_complements_and_peers(self):
        rows = rank(located_pool(), viewer={"latitude": TORONTO[0], "longitude": TORONTO[1]})
        self.assertEqual({row["id"] for row in rows}, {"builder", "peer", "scarborough"})
        self.assertTrue(all(set(row) == PUBLIC_KEYS for row in rows))

    def test_linked_creator_coordinates_turn_on_the_gate(self):
        rows = rank(located_pool(), viewer={"creator_lat": MISSISSAUGA[0], "creator_lon": MISSISSAUGA[1]})
        self.assertEqual({row["id"] for row in rows}, {"builder", "peer", "scarborough"})

    def test_label_only_viewer_is_measured_from_downtown_toronto(self):
        pool = [post("near", "startup_builder", complementary=True, coords=TORONTO),
                post("far", "startup_builder", complementary=True, coords=MONTREAL)]
        rows = rank(pool, viewer={"location_label": "Queen West, Toronto"})
        self.assertEqual([row["id"] for row in rows], ["near"])

    def test_viewer_outside_gta_keeps_full_pool(self):
        rows = rank(located_pool(), viewer={"latitude": MONTREAL[0], "longitude": MONTREAL[1],
                                            "location_label": "Montreal"})
        self.assertEqual(len(rows), len(located_pool()))

    def test_blocked_clip_stays_on_an_ungated_feed_and_keeps_its_flag(self):
        pool = [
            post("playable", "startup_builder", complementary=True, playable=True),
            post("blocked", "startup_builder", complementary=True, playable=False),
        ]
        rows = rank(pool)
        blocked = next(row for row in rows if row["id"] == "blocked")
        self.assertIs(blocked["inline_playable"], False)
        self.assertIn("playable", {row["id"] for row in rows})

    def test_viewer_without_location_keeps_full_pool(self):
        rows = rank(located_pool())
        self.assertEqual({row["id"] for row in rows}, {row["id"] for row in located_pool()})
        self.assertTrue(all(set(row) == PUBLIC_KEYS for row in rows))


class ClipScoreTests(unittest.TestCase):
    def test_on_niche_clip_outranks_off_niche_clip_from_same_role(self):
        pool = [
            post("zz_brunch", "creative_coder", coords=TORONTO, caption="sunday brunch recipe baking pastry kitchen"),
            post("aa_shader", "creative_coder", coords=TORONTO,
                 caption="generative shader installation built in touchdesigner"),
        ]
        rows = rank(pool, viewer={"latitude": TORONTO[0], "longitude": TORONTO[1]}, roles=("creative_coder",),
                    bio="generative shader artist building touchdesigner installations")
        self.assertEqual([row["id"] for row in rows], ["aa_shader", "zz_brunch"])

    def test_stored_clip_vector_outranks_member_with_off_niche_clip(self):
        off_niche = post("zz_off", "tech", coords=TORONTO, embedding=[0.0, 1.0, 0.0, 0.0])
        off_niche["creator"]["member_id"] = "member-id"
        pool = [off_niche, post("aa_on", "tech", coords=TORONTO, embedding=[1.0, 0.0, 0.0, 0.0])]
        rows = rank(pool, viewer={"latitude": TORONTO[0], "longitude": TORONTO[1], "embedding": [1.0, 0.0, 0.0, 0.0]})
        self.assertEqual([row["id"] for row in rows], ["aa_on", "zz_off"])

    def test_shared_caption_gives_every_row_the_same_clip_score(self):
        viewer = _embed_text("model streetwear")
        first = _clip_match(None, viewer, post("a", "model", caption="same words"))
        second = _clip_match(None, viewer, post("b", "photographer", caption="same words"))
        self.assertEqual(first, second)
        self.assertEqual(_clip_match(None, viewer, post("c", "model")), _clip_match(None, viewer, post("d", "tech")))

    def test_stored_embeddings_are_compared_only_with_matching_dimensions(self):
        viewer = [1.0, 0.0, 0.0, 0.0]
        aligned = post("aligned", "tech", embedding=[1.0, 0.0, 0.0, 0.0])
        orthogonal = post("orthogonal", "tech", embedding=[0.0, 1.0, 0.0, 0.0])
        self.assertGreater(_clip_match(viewer, _embed_text(""), aligned),
                           _clip_match(viewer, _embed_text(""), orthogonal))
        mismatched = post("mismatched", "tech", caption="", embedding=[1.0] * 8)
        self.assertEqual(_clip_match(viewer, _embed_text("tech"), mismatched),
                         _clip_match(None, _embed_text("tech"), post("blank", "tech")))


class ViewerComplementRoleTests(unittest.TestCase):
    def test_profile_roles_not_catalog_primary(self):
        self.assertEqual(_viewer_complement_roles({"roles": ["chef", "startup_builder"]}), ["chef"])
        self.assertEqual(_viewer_complement_roles({"roles": ["tech", "startup_builder"]}), ["startup_builder"])
        self.assertEqual(_viewer_complement_roles({"roles": ["lifestyle", "chef"]}), ["chef"])
        self.assertEqual(_viewer_complement_roles({"roles": []}), [])
        self.assertEqual(
            _viewer_complement_roles({"roles": ["comedy", "creative_coder"], "primary_role_slug": "creative_coder"}),
            ["creative_coder"],
        )
        self.assertEqual(
            _viewer_complement_roles({"roles": ["chef"], "primary_role_slug": "filmmaker"}),
            ["chef"],
        )


class ContentMatchTests(unittest.TestCase):
    def pool(self):
        crowd = [post(f"crowd{n}", "lifestyle", coords=TORONTO, embedding=[0.0, 1.0, 0.0, 0.0]) for n in range(20)]
        return crowd + [
            post("close_untagged", "chef", coords=TORONTO, embedding=[1.0, 0.0, 0.0, 0.0]),
            post("close_tagged", "startup_builder", complementary=True, coords=TORONTO,
                 embedding=[0.7, 0.7, 0.0, 0.0]),
            post("far_tagged", "startup_builder", complementary=True, coords=TORONTO, embedding=[0.0, 0.0, 1.0, 0.0]),
        ]

    def test_close_catalog_gets_in_untagged_and_far_tagged_catalog_is_dropped(self):
        rows = rank(self.pool(), viewer={"latitude": TORONTO[0], "longitude": TORONTO[1],
                                         "embedding": [1.0, 0.0, 0.0, 0.0]})
        self.assertEqual({row["id"] for row in rows}, {"close_untagged", "close_tagged"})
        self.assertTrue(all(set(row) == PUBLIC_KEYS for row in rows))

    def test_viewer_without_stored_vectors_keeps_the_tag_gate(self):
        rows = rank(self.pool(), viewer={"latitude": TORONTO[0], "longitude": TORONTO[1]})
        self.assertEqual({row["id"] for row in rows}, {"close_tagged", "far_tagged"})

    def test_small_pool_is_reordered_but_not_gated_by_content(self):
        pool = self.pool()[18:]
        rows = rank(pool, viewer={"latitude": TORONTO[0], "longitude": TORONTO[1], "embedding": [1.0, 0.0, 0.0, 0.0]})
        self.assertEqual([row["id"] for row in rows], ["close_tagged", "far_tagged"])

    def test_tagged_rows_without_vectors_are_dropped_when_content_gates(self):
        pool = self.pool() + [
            post("no_vec", "ghost", complementary=True, coords=TORONTO, embedding=None),
        ]
        rows = rank(
            pool,
            viewer={"latitude": TORONTO[0], "longitude": TORONTO[1], "embedding": [1.0, 0.0, 0.0, 0.0]},
        )
        self.assertNotIn("no_vec", {row["id"] for row in rows})


class PlaceBoostTests(unittest.TestCase):
    def test_catalog_coordinates_only_say_same_city(self):
        row = post("catalog", "chef", coords=TORONTO)
        self.assertEqual(_place_boost(None, TORONTO, row), 0.20)
        self.assertEqual(_place_boost(TORONTO, TORONTO, row), 0.20)
        self.assertEqual(_place_boost(None, TORONTO, post("far", "chef", coords=MONTREAL)), 0.0)

    def test_two_member_pins_keep_the_fine_distance_bands(self):
        row = post("member", "chef", coords=MISSISSAUGA)
        row["candidate_lat"], row["candidate_lon"] = TORONTO
        self.assertEqual(_place_boost(TORONTO, TORONTO, row), 0.90)


class FollowerPenaltyTests(unittest.TestCase):
    def test_penalty_grows_with_log_gap_and_caps(self):
        self.assertEqual(_follower_penalty(1000, 3000), 0.0)
        self.assertAlmostEqual(_follower_penalty(1000, 10000), 0.1)
        self.assertAlmostEqual(_follower_penalty(1000, 100000), 0.25)
        self.assertEqual(_follower_penalty(None, 100000), 0.0)
        self.assertEqual(_follower_penalty(1000, 0), 0.0)

    def test_strong_complement_beats_size_matched_non_complement(self):
        pool = [
            post("unrelated", "chef", followers=1000),
            post("complement", "startup_builder", complementary=True, reverse=True, followers=10_000_000),
        ]
        rows = rank(pool, viewer={"follower_count": 1000})
        self.assertEqual([row["id"] for row in rows], ["complement", "unrelated"])


if __name__ == "__main__":
    unittest.main()
