# Match trailer handoff

Apply `supabase/migrations/20261206100500_add_match_trailers.sql` before setting `CAMEO_TRAILERS_ENABLED=true` on the API. Set `CAMEO_TRAILER_WORKER_TOKEN` to a private, randomly generated bearer token shared only with the worker. The feature defaults to off. With it off, the API leaves matching unchanged, reads and writes no trailer rows, returns `trailer: null` from `GET /matches`, and disables worker routes.

Each new mutual match enqueues one trailer row in the transaction that creates the match. Existing matches keep their current trailer state, including `null` for matches with no job. The authenticated matches API returns one of these values per match.

| Trailer value | Meaning |
| --- | --- |
| `null` | The match has no job, or the feature is disabled. |
| `{"status":"processing"}` | The job is queued or leased to a worker. |
| `{"status":"ready","video_url":"https://…","poster_url":"https://…"}` | The worker reported published footage. The poster is optional. |
| `{"status":"failed"}` | The worker reported a final failure, such as insufficient eligible footage. |

## Worker API

Use the `Authorization: Bearer <worker token>` header. Routes are rooted at `/internal/trailers` on the FastAPI server, or `/fastapi/internal/trailers` when accessed through the Vercel wrapper.

1. Call `POST /internal/trailers/claim` with `{}` to receive one job. Optionally set `lease_seconds` between 30 and 3600 seconds. The default is 1800. An empty queue responds with HTTP 204. A job response includes `match_id`, `lease_token`, `lease_expires_at`, `attempts` and an ordered `creators` array with `creator_id`, `username` and `name`.
2. Resolve each creator's authorized source footage from the worker's input catalog by `creator_id`. Run the renderer separately and publish to durable storage. The video URL must support native browser playback, including HTTP range requests. Publish URLs with an access model and lifetime appropriate to the match.
3. Call `POST /internal/trailers/{match_id}/complete` before the lease expires. Send `{"lease_token":"…","status":"ready","video_url":"https://…"}` with optional `poster_url`, or `{"lease_token":"…","status":"failed"}`. Media URLs must use HTTPS. Report `ready` after the video is accessible. The API returns the saved public trailer fields.

For example, a worker can claim with:

```sh
curl --fail-with-body --silent --show-error \
  --request POST "$CAMEO_API_BASE/internal/trailers/claim" \
  --header "Authorization: Bearer $CAMEO_TRAILER_WORKER_TOKEN" \
  --header 'Content-Type: application/json' \
  --data '{}'
```

Set `CAMEO_API_BASE` to the FastAPI origin, including `/fastapi` on the Vercel deployment. After rendering and publishing, use the returned `match_id` in the completion URL and the returned `lease_token` in the completion JSON:

```json
{
  "lease_token": "<lease_token>",
  "status": "ready",
  "video_url": "https://media.example/cameo/<match_id>.mp4"
}
```

A crashed worker's claim becomes available again when its lease expires. Publishing assets idempotently per claim or per match helps handle retries. Duplicate completion requests with the same lease and matching payload succeed, including if the first response was lost. A completion with an expired or replaced lease, or a different payload after completion, returns HTTP 409. Claims and callbacks use the database as the source of truth. Final job results stay on the match until the match is deleted.

The handoff leaves media intake, rendering and hosting with the worker. A worker and an authorized media pool for both creators must be configured before enabling trailer jobs.
