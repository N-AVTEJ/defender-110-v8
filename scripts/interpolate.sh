#!/usr/bin/env bash
set -euo pipefail

# Mode B: Synthesizes smooth 30fps WebP frame sequences from keyframe stills
# Place stills in public/keyframes/stageN_a.webp, stageN_b.webp (optional _c, _d)
# Usage: npm run build:frames

OFFSETS=(1 91 171 251 331 411)
TMP_DIR=".tmp-stills"
mkdir -p "$TMP_DIR"

for i in 1 2 3 4 5 6; do
  STILLS=(public/keyframes/stage${i}_*.webp)
  if [[ ! -e "${STILLS[0]}" ]]; then
    echo "Stage ${i}: no keyframes found in public/keyframes/ — skipping"
    continue
  fi

  START_NUM="${OFFSETS[$((i-1))]}"
  CONCAT_FILE="${TMP_DIR}/stage${i}.txt"
  : > "$CONCAT_FILE"
  for img in "${STILLS[@]}"; do
    echo "file '$(pwd)/${img}'" >> "$CONCAT_FILE"
    echo "duration 1" >> "$CONCAT_FILE"
  done
  echo "file '$(pwd)/${STILLS[-1]}'" >> "$CONCAT_FILE"

  STILLS_MP4="${TMP_DIR}/stage${i}_stills.mp4"
  ffmpeg -y -f concat -safe 0 -i "$CONCAT_FILE" -vf "scale=1920:-2,format=yuv420p" -r 30 "$STILLS_MP4"

  mkdir -p "public/frames/stage${i}" "public/frames/stage${i}-mobile"

  echo "Interpolating Stage ${i} (Desktop 1920px)..."
  ffmpeg -y -i "$STILLS_MP4"     -vf "minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,scale=1920:-2"     -start_number "$START_NUM"     -c:v libwebp -quality 78     "public/frames/stage${i}/%04d.webp"

  echo "Interpolating Stage ${i} (Mobile 960px)..."
  ffmpeg -y -i "$STILLS_MP4"     -vf "minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,scale=960:-2"     -start_number "$START_NUM"     -c:v libwebp -quality 74     "public/frames/stage${i}-mobile/%04d.webp"
done

rm -rf "$TMP_DIR"
echo "Done. Run 'npm run check:assets' to verify."
