# YouTube Shorts eval corpus (local only)

Videos are downloaded with `yt-dlp` using `data/youtube-cookies.txt` (gitignored). **Do not commit** `data/shorts/` or cookies.

## Pull + normalize

```bash
bash scripts/fetch-youtube-shorts.sh
bash scripts/normalize-shorts-corpus.sh
```

Requires:

```bash
yt-dlp --js-runtimes node --remote-components ejs:github --cookies data/youtube-cookies.txt ...
```

## Three pairs (6 Shorts each, 720×1280, ≤55s)

| Pair | Creator A | Creator B |
|------|-----------|-----------|
| Comedy | CalebCity (`calebcity`) | Kallmekris (`kallmekris`) |
| Food | Binging with Babish (`babish`) | Nick DiGiovanni (`nickdigiovanni`) |
| Fashion | Wisdom Kaye (`wisdomkaye`) | Blair Eadie (`blaireadie`) |

**Blair note:** she has almost no YouTube Shorts tab; this pilot uses her Atlantic-Pacific channel clips (mostly travel B-roll) plus one styling piece (`CTf0ZdBneeI`). Replace with Instagram-sourced clips if you have rights.

## Soundtrack beds

Bundled `fixtures/soundtracks/*.m4a` beds are synthesized in-repo (not licensed tracks). Regenerate if audio is too quiet:

```bash
video-engine/.venv/bin/python scripts/build-soundtrack-fixtures.py
```

Re-mux an existing job after fixing beds:

```bash
video-engine/.venv/bin/python scripts/rerender-from-timeline.py data/remixes/yt-comedy
video-engine/.venv/bin/python scripts/rerender-from-timeline.py data/remixes/yt-comedy --timeline timeline-baseline.json --output baseline.mp4
```

## Render cinematic remixes

```bash
bash scripts/run-yt-remix-trio.sh
```

**Audio note:** remix output uses a music bed only; source dialogue from the Shorts is intentionally muted. If you need skit audio for eval, say so — we can add a ducking mix mode.

Outputs:

- `data/remixes/yt-comedy/remix.mp4` + `baseline.mp4`
- `data/remixes/yt-food/remix.mp4` + `baseline.mp4`
- `data/remixes/yt-fashion/remix.mp4` + `baseline.mp4`

With the remix API running on port 43131:

- `GET /api/remixes/yt-comedy/video` (and `?variant=baseline`)
- Same for `yt-food`, `yt-fashion`
- `GET /api/remixes/{id}/connections`

Analysis cache: `data/analysis/shorts/`