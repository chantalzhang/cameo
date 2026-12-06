# CAMEO Remix video engine

Edits existing creator footage. Every output frame except the end title comes from the source videos. The package does not generate footage, clone voices, or scrape social platforms.

From this directory:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m engine.remix \
  --creator-a-id arch --creator-a-dir /path/to/a --creator-a-name Arch --creator-a-handle arch \
  --creator-b-id product --creator-b-dir /path/to/b --creator-b-name Product --creator-b-handle product \
  --style cinematic \
  --soundtrack /path/to/cinematic_low.m4a \
  --cache-dir /path/to/cache \
  --out-dir /path/to/out \
  --width 720 --height 1280 \
  --progress-file /path/to/out/progress.json
```

Styles: `cinematic` (about 1.7–2.5s), `editorial` (about 1.1–1.8s, one split screen), `rhythmic` (about 0.8–1.3s, tighter beat snaps).

Analysis is cached by file sha256 under `--cache-dir`, so a second style reuses features. Outputs in `--out-dir`: `remix.mp4`, `baseline.mp4`, `timeline.json`, `timeline-baseline.json`, `connections.json`, `qc.json`, `status.json`, plus `frames/` and `thumbs/`.

If the cinematic soundtrack is missing or shorter than 12 seconds, the engine uses the editorial pulse bed. If neither file is usable it writes an original sine-and-noise wav. The rendered program audio is the source audio of each cut (dialogue and ambience), not the bed. The bed path is still recorded on the timeline for optional scoring.

Optional visual notes: when `OPENROUTER_API_KEY` is set, one chat-completions call may extend connection explanations. Any failure keeps the deterministic text. The key is not written to logs.

```bash
.venv/bin/python -m unittest discover -s tests -v
```
