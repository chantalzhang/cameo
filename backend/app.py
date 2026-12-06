import json
from pathlib import Path

from fastapi import FastAPI, HTTPException


FEED_PATH = Path(__file__).resolve().parents[1] / "data" / "instagram-reels.json"
app = FastAPI(title="CAMEO")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/feed")
def feed() -> list[dict]:
    try:
        return json.loads(FEED_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=500, detail="Could not load saved feed.") from exc
