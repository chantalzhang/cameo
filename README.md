# CAMEO

The original mobile-first React app lives in `frontend/`. FastAPI serves the app and its APIs on the same Vercel origin. The standalone SQLite ranking demo lives in `ranking-demo/`. The separate video engine lives in `video generation/`.

## Frontend and API

```sh
python -m pip install -r requirements-dev.txt
uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

In a second terminal:

```sh
npm --prefix frontend ci
npm --prefix frontend run dev
```

Vite proxies `/fastapi/*` and `/auth/*` to the local API. Set `CAMEO_DEV_API_URL` to override the development target. Copy the values needed from `.env.example` into the backend process environment and apply the Supabase migrations to a development database.

**Browse live feed** opens the public catalog without a session. **Link Instagram** starts Meta sign-in. **Link TikTok** opens the bundled demo. Signed-in members edit their creative profile in Settings and can send collaboration likes to creators with registered CAMEO accounts. Production feed and match data come from PostgreSQL.

## Deploy

Use the repository root as the Vercel project root. The build assembles the React app and FastAPI adapter. Configure the production database and Meta settings from `.env.example`, and register the production `/auth/instagram/callback` URL with Meta.

See [matches and chat](docs/matches-chat.md), [match trailers](docs/match-trailers.md), and the [video engine](video%20generation/video-engine/README.md) for service contracts.
