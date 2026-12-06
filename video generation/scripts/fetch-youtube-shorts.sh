#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
YD="$ROOT/video-engine/.venv/bin/yt-dlp"
CK="$ROOT/data/youtube-cookies.txt"
OUT="$ROOT/data/shorts/raw"
COOKS=(--js-runtimes node --remote-components ejs:github --cookies "$CK")

mkdir -p "$OUT"
if [[ ! -f "$CK" ]]; then
  echo "Missing $CK" >&2
  exit 1
fi

download_id() {
  local creator="$1" id="$2"
  local dir="$OUT/$creator"
  mkdir -p "$dir"
  if compgen -G "$dir/${id}."* >/dev/null 2>&1 || [[ -f "$dir/${id}.mp4" ]]; then
    echo "skip $creator $id"
    return 0
  fi
  echo "get $creator $id"
  "$YD" "${COOKS[@]}" \
    -f "bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=720]/b" \
    --merge-output-format mp4 \
    --no-playlist \
    --restrict-filenames \
    -o "$dir/${id}.%(ext)s" \
  "https://www.youtube.com/watch?v=${id}" 2>"$dir/${id}.err" || {
    echo "fail $creator $id (see $dir/${id}.err)"
    return 1
  }
}

export -f download_id
export YD CK OUT
export -a COOKS

# creator id (one per line after creator name in heredoc blocks)
while read -r creator id; do
  [[ -z "$creator" || -z "$id" ]] && continue
  download_id "$creator" "$id" || true
done <<'IDS'
calebcity cMLpo7TBh-8
calebcity YfRvHmMFRaA
calebcity jJofUlrvRKA
calebcity hJ3NDYvUeIw
calebcity IWJqnNxFvvg
calebcity YSo6AjjyCsQ
kallmekris qDWjJ2xjldI
kallmekris G0M5TmxXWT4
kallmekris BxvH-jmgZF8
kallmekris A4T-FTKJLNQ
kallmekris Si4QK7VNX3Q
kallmekris MwaewKBCi7I
wisdomkaye zAjO2onAY74
wisdomkaye 1B3fYzZbf_0
wisdomkaye mtH7L9MSgxs
wisdomkaye Y32CGY8mONU
wisdomkaye ohEVrGJKvvk
wisdomkaye PSRlJQiHoEU
blaireadie CTf0ZdBneeI
blaireadie DmPiMToQ0e8
blaireadie FmvSj1xFCzw
blaireadie 7H6HrmbVCw8
blaireadie Z25iJtpWBM8
blaireadie 0-rSkmfXjas
babish 84xHDfPe5kE
babish F5C6UcmyPxc
babish zVorYnJjmrQ
babish QAQA08ll34Q
babish tG47av4O3nI
babish y28G9MWc-IQ
nickdigiovanni HE_rKC9B6BY
nickdigiovanni ELhcP1zO1YA
nickdigiovanni KymffatKzys
nickdigiovanni v8p1uRsQYNk
nickdigiovanni EClVuQT_R4U
nickdigiovanni y6Uqnm3SN0A
IDS

echo "raw count $(find "$OUT" -name '*.mp4' | wc -l)"