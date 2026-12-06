# Matches and chat API

All routes require the existing CAMEO session cookie (or a verified bearer identity associated with a member). Browser fetches should include credentials. All writes require an `Origin` header matching the origin of `CAMEO_APP_URL`. Sender identity always comes from authentication, never a request body or an arbitrary user-ID header.

Apply `20261206060000_add_matches.sql`, `20261206070000_add_messages.sql`, and `20261206080000_add_collaboration_ideas.sql` in order after the earlier migrations before running this backend. No frontend changes are required to apply the migration.

## Likes and matches

`POST /likes` takes a registered **member ID**, not a creator username, post ID, or scraped creator ID. Use the feed's `creator.member_id`; a null value is discovery content, not an eligible member.

```json
{"target_member_id":"00000000-0000-0000-0000-000000000002"}
```

Self-likes return 422, and nonexistent/discovery-only targets return 404. The first like returns:

```json
{"matched":false,"match_id":null,"idea":null,"idea_status":null}
```

When both members like each other, the response contains `matched: true` and a stable `match_id`. Duplicate or simultaneous likes create only one match. No shared acquaintance or simulated reciprocal like is required. Likes and matches persist in PostgreSQL.

`GET /matches?limit=20&offset=0` returns only the signed-in member's matches, newest first. Each item contains `id`, `member_a_id`, `member_b_id`, `created_at`, `partner` (member ID, username, name, profile URL), and a nullable `idea` message.

The match response also carries a nullable `trailer` object. See [Match trailer handoff](match-trailers.md) for status and worker setup.

## Messages

- `GET /matches/{match_id}/messages?after_id=0&limit=50` returns messages oldest first. Limits range from 1 to 100. Poll using the last received message ID as `after_id` for subsequent messages; no WebSocket connection is needed.
- `POST /matches/{match_id}/messages` accepts `{"body":"Want to plan a shoot?"}` and returns the saved message with HTTP 201.
- Message objects contain `id` (integer), `match_id`, `sender_member_id`, `kind`, `body`, and `created_at`.
- `kind: "message"` has the authenticated sender's member ID. `kind: "collaboration_idea"` has a null sender, so AI text is never impersonated as either member.
- Only the two participants can read, send, or request an idea. Other users receive the same 404 as a nonexistent match.
- Blank messages, messages over 4,000 characters, and supplied sender/kind fields return 422. The server trims surrounding whitespace. Posting messages is not idempotent; do not automatically retry a send whose outcome is unknown.

## Collaboration idea

Set backend-only `OPENROUTER_API_KEY`. Optionally set `OPENROUTER_MODEL` (default `openai/gpt-4.1-mini`). Use an OpenRouter key, not a direct OpenAI key. The backend calls OpenRouter's OpenAI-compatible `/api/v1/chat/completions` endpoint and requests a short project concept, each person's contribution, and a conversation-starting question. Only both matched members' names, bios, roles, and styles are sent, not session tokens or Instagram access tokens. Generation incurs provider charges.

A newly created match attempts to generate and save one idea message. With a saved idea, the like response contains `idea_status: "ready"` and the message. With missing configuration or a provider error it returns `idea_status: "unavailable"`; **the match remains valid and human messaging still works**. There is no background retry job or fabricated fallback idea.

After configuring the provider, either participant can explicitly call `POST /matches/{match_id}/idea` to retry. It returns the existing idea if present and serializes generation per match so concurrent requests cannot create multiple openers. Generation failures return 502/503 with redacted details. A delayed idea may appear after human messages in the message timeline; `GET /matches` also exposes it separately as `idea` for a conversation header.

These APIs do not implement unmatching, blocking/reporting, read receipts, or push notifications.

## Verification

Run `python -m unittest discover -s tests -v`. Database tests require a **disposable** `TEST_DATABASE_URL` and truncate content/member tables; never use the live/demo Supabase URL. Tests use fictional members, actual session cookies, and mocked model responses. Schema checks run after migrations in PostgreSQL CI. No UI integration, real Instagram round trip, or live model verification is implied by these tests.
