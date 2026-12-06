#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="$ROOT/video-engine/.venv/bin/python"
CD="$ROOT/video-engine"
CACHE="$ROOT/data/analysis/shorts"
CORPUS="$ROOT/data/shorts/corpus"

set -a
# shellcheck disable=SC1091
[[ -f /cursor/stores/self/secrets/openrouter.env ]] && source /cursor/stores/self/secrets/openrouter.env
[[ -f "$ROOT/.env" ]] && source "$ROOT/.env"
set +a

run_pair() {
  local job="$1" a_id="$2" a_name="$3" a_handle="$4" b_id="$5" b_name="$6" b_handle="$7"
  local out="$ROOT/data/remixes/$job"
  mkdir -p "$out" "$CACHE"
  echo "=== $job ==="
  cd "$CD"
  "$PY" -m engine.remix \
    --job-id "$job" \
    --creator-a-id "$a_id" --creator-a-dir "$CORPUS/$a_id" --creator-a-name "$a_name" --creator-a-handle "$a_handle" \
    --creator-b-id "$b_id" --creator-b-dir "$CORPUS/$b_id" --creator-b-name "$b_name" --creator-b-handle "$b_handle" \
    --style cinematic \
    --cache-dir "$CACHE" \
    --out-dir "$out" \
    --progress-file "$out/status.json"
}

run_pair yt-comedy calebcity "Caleb Glass" "@CalebCity" kallmekris "Kris Collins" "@kallmekris"
run_pair yt-food babish "Andrew Rea" "@bingingwithbabish" nickdigiovanni "Nick DiGiovanni" "@NickDiGiovanni"
run_pair yt-fashion wisdomkaye "Wisdom Kaye" "@wisdm" blaireadie "Blair Eadie" "@blaireadiebee"

echo all done