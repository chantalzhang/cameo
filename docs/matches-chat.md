# Matches API

Routes require a signed-in CAMEO member. All writes require an `Origin` matching the origin of `CAMEO_APP_URL`. Actor identity comes from authentication, never a user-ID header or request body.

Apply `20261206060000_add_matches.sql` after the earlier migrations.

- `POST /likes` takes `{"target_member_id":"<UUID>"}`. Use the feed's `creator.member_id`, not a post ID or scraped creator ID. Null means discovery-only and cannot be liked as a member.
- The result is `{"matched":false,"match_id":null}` until both members like each other. Then it contains `matched: true` and a stable match ID.
- Duplicate and simultaneous likes create one match. Self-likes return 422; nonexistent/discovery-only targets return 404.
- `GET /matches?limit=20&offset=0` returns only your matches, newest first. Each contains `id`, `member_a_id`, `member_b_id`, `created_at`, and `partner` (member ID, username, name, profile URL).

Likes/matches persist in PostgreSQL; no shared acquaintance or simulated reciprocal like is required. Chat and AI openers are separate follow-up changes.

Run `python -m unittest discover -s tests -v`. Database tests require a **disposable** `TEST_DATABASE_URL` and truncate member/content tables. Never use live/demo Supabase. Fixtures are fictional; actual session cookies are used in integration tests.
