# Remix service

When two members match, this API renders a vertical montage from videos already stored for those members. Rendering stays inside the API process. It is not a separate worker and it is not a serverless job.

## What calls it

1. `GET /auth/instagram/callback` commits the session, then starts a daemon thread named `cameo-library`.
2. That thread calls `backend.library.ingest_member_library`. Instagram Graph `media_url` values are downloaded first. If the member still has fewer than 20 stored videos, Apify actor `apify~instagram-reel-scraper` fills the gap. The token is `APIFY_TOKEN`, sent as `Authorization: Bearer`. A missing token skips Apify and keeps whatever Graph downloaded.
3. Each file must be HTTPS, at most 20 MB, and an MP4 (`ftyp` in the first 32 bytes). Rows are upserted on `(member_id, external_id)`. The external id is the Reel short code. The table is then trimmed to the 20 newest videos. A download that fails does not delete videos already stored.
4. `POST` mutual like in `backend.matches.like` inserts `public.matches` and `public.remix_jobs` in the same transaction, then calls `kick` after commit.
5. `kick` runs `engine.pipeline.run_remix` with style `montage`. It writes at most 8 stored videos per member into a temp directory. The finished MP4 and a small timeline JSON (`qc`, `matchTypes`) are saved on the job. The temp directory is removed.

A member who linked before these tables existed gets videos on their next sign-in. `GET /matches/{id}/remix` inserts a missing job for an older match.

## Routes

Both require the member session and return 404 to anyone who is not one of the two members.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/matches/{match_id}/remix` | `{match_id, status, error}`. Status is `queued`, `running`, `ready`, or `failed`. |
| GET | `/matches/{match_id}/remix/video` | `video/mp4` when status is `ready`. Otherwise 404. `Cache-Control: no-store`. |

The status route starts a queued, failed, or stale job. Stale means `running` with `started_at` null or older than 20 minutes. The video route does not start a job.

The `error` string returned to members is fixed: `Remix failed. It will run again after more videos are saved.` The exception, including ffmpeg output, is written to the API log only.

## Tables

Apply every file in `supabase/migrations/` in filename order. The remix tables are:

- `20261206110000_member_source_videos_and_remix_jobs.sql`
- `20261206120000_remix_job_lease.sql` adds `remix_jobs.started_at`

`member_source_videos` holds the MP4 in `media` (`bytea`). `remix_jobs.output` holds the rendered MP4. Both tables have row level security enabled and no policies, so the browser cannot read them. The API uses the `postgres` role, which bypasses row level security.

Saving a library sets that member's `failed` remix jobs back to `queued` and calls `kick`.

## Host

Install on the machine that runs `uvicorn backend.app:app`:

- `ffmpeg` and `ffprobe` on `PATH`. `engine.media.require_tools` checks both before a render.
- Python packages in the repo root `requirements.txt`: FastAPI, uvicorn, psycopg, `opencv-python-headless`, `numpy`, and `scenedetect`. The engine imports those inside `video generation/video-engine`.

The engine also reads soundtrack fixtures from `video generation/`. `run_remix` is given that directory as `repo_root`. Do not move the engine without updating `ENGINE_ROOT` in `backend/remix_jobs.py`.

One render runs at a time. Further match ids wait in a list in this process. A restart drops that list. The database row remains, and the next status request claims it. Daemon threads stop when the process stops; a job left `running` is claimed again after 20 minutes, or immediately if `started_at` is null.

Set `DATABASE_URL` and the Instagram variables in `docs/instagram-demo.md`. `APIFY_TOKEN` is optional and backend-only. `.env` is not loaded automatically.

`OPENROUTER_API_KEY` is for the collaboration idea in `backend/ideas.py`. The montage render does not need it. Leave it unset on a host that should not send frames or captions to OpenRouter during analysis.

## Tests

`python -m unittest discover -s tests -v`

Provider tests mock Instagram and Apify. Schema tests need a disposable `TEST_DATABASE_URL` and truncate tables. Do not point that variable at the live database.
