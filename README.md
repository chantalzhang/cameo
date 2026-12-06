# CAMEO

## Backend

From the repository root, using Python 3.13:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8002 --reload
```

- `GET http://127.0.0.1:8002/health` returns `{"status":"ok"}`.
- `GET http://127.0.0.1:8002/feed` returns the saved array from `data/instagram-reels.json`, or `[]` if the file doesn't exist. Invalid or unreadable data returns HTTP 500. Each record contains `id`, `platform`, `url`, `creator`, and `caption`, as written by the fetch script. Requests read the file without calling Apify; this is not personalized yet.

Interactive API docs are at http://127.0.0.1:8002/docs. Production dependencies are in `requirements.txt`; `requirements-dev.txt` also includes the test client.

## Preview saved Reels

Requires Python 3.13 and JSON from `scripts/fetch_instagram.py`.

```sh
python3 scripts/preview_reels.py
```

Open http://127.0.0.1:8001 on your computer. The tool embeds the saved Reels using Instagram's official player and provides links for unavailable posts. It only serves a generated page from a temporary directory, not your project, JSON files, or `.env`. It makes no Apify calls.

To use a different file or port:

```sh
python3 scripts/preview_reels.py path/to/reels.json --port 8002
```

For phone testing, install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/), keep the preview running, and run this in another terminal:

```sh
cloudflared tunnel --url http://127.0.0.1:8001
```

Open the printed `https://…trycloudflare.com` URL on your phone. Anyone with that link can view the preview. Keep your computer awake; stop both commands with Ctrl+C when finished. Embedding and playback depend on Instagram and the browser.

Run tests with `python3 -m unittest discover -s tests -v`.
