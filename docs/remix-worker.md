# CAMEO Remix Worker Deployment Guide

Vercel Python Serverless Functions cannot bundle `ffmpeg`, OpenCV, and PySceneDetect (250 MB limit + short timeouts). Instead, CAMEO splits the Remix pipeline into two clean pieces sharing the same Supabase PostgreSQL database:

1. **Vercel API (`backend/remix_api.py`)** — Lightweight, zero video dependencies:
   - Enqueues `public.remix_jobs` (`status='queued'`) when two members match.
   - Maps `public.remix_jobs` directly onto `match.trailer` in `GET /matches` so the existing `Trailer.tsx` player works automatically.
   - Streams `GET /matches/{match_id}/remix/video` with HTTP `206 Partial Content` range support for Safari & Chrome `<video>` playback.
2. **Standalone Remix Worker (`worker/remix_worker.py` + `Dockerfile.worker`)** — Runs on any host with `ffmpeg` (Railway, Fly.io, Render, or a local machine):
   - Claims jobs atomically via `FOR UPDATE SKIP LOCKED`.
   - Reads up to 8 saved clips per member from `public.member_source_videos`.
   - Renders `remix.mp4` via `video generation/video-engine/engine/pipeline.py` and writes the MP4 + timeline back into `public.remix_jobs`.

## Run Locally or on Railway / Fly.io / Render

Apply all files in `supabase/migrations/` in filename order before deploying the API or starting the worker. `20261206140000_restore_video_pipeline_tables.sql` creates the private source-video, video-sync, and remix-job tables.

```bash
# Docker (Railway / Fly.io / Render — point Dockerfile path to Dockerfile.worker)
docker build -f Dockerfile.worker -t cameo-remix-worker .
docker run --rm -e DATABASE_URL="$DATABASE_URL" cameo-remix-worker

# Or directly on any machine with ffmpeg installed:
pip install -r requirements-worker.txt
DATABASE_URL="$DATABASE_URL" python -m worker.remix_worker
```
