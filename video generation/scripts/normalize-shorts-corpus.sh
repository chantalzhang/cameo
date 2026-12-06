#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RAW="$ROOT/data/shorts/raw"
NORM="$ROOT/data/shorts/corpus"

for creator in calebcity kallmekris wisdomkaye blaireadie babish nickdigiovanni; do
  d="$NORM/$creator"
  mkdir -p "$d"
  rm -f "$d"/*.mp4
  shopt -s nullglob
  files=("$RAW/$creator"/*.mp4)
  shopt -u nullglob
  if [[ ${#files[@]} -eq 0 ]]; then
    echo "warn: no raw mp4 for $creator"
    continue
  fi
  mapfile -t sorted < <(printf '%s\n' "${files[@]}" | sort)
  idx=1
  for f in "${sorted[@]}"; do
    id=$(basename "$f" .mp4)
    out="$d/clip_$(printf '%02d' "$idx").mp4"
    if ffmpeg -hide_banner -loglevel error -y -i "$f" \
      -t 55 \
      -vf "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30" \
      -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p \
      -map 0:v:0 -map 0:a:0? -c:a aac -b:a 128k -ar 44100 -ac 2 \
      "$out" 2>"$d/.err"; then
      :
    else
      ffmpeg -hide_banner -loglevel error -y -i "$f" \
        -t 55 \
        -vf "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30" \
        -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -an \
        "$out"
    fi
    echo "norm $creator clip_$idx <- $id"
    idx=$((idx + 1))
  done
done