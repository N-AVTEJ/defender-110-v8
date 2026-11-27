#!/usr/bin/env bash
set -euo pipefail

# Mode B: Extracts 30fps WebP frame sequences from video clips in public/video/stageN.mp4
# Also handles low-fps clips via minterpolate (§2).
# Usage: npm run build:frames
# After extraction, writes public/frames/manifest.json (§2).

INPUT_DIR="${1:-./public/video}"
MANIFEST_FILE="public/frames/manifest.json"

echo "[" > "$MANIFEST_FILE.tmp"
FIRST_ENTRY=1

for i in 1 2 3 4 5 6; do
  CLIP="${INPUT_DIR}/stage${i}.mp4"

  if [[ ! -f "$CLIP" ]]; then
    echo "Missing $CLIP — skipping stage $i"
    continue
  fi

  mkdir -p "public/frames/stage${i}" "public/frames/stage${i}_m"

  # Probe source fps to decide whether to interpolate first
  SRC_FPS=$(ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate \
    -of default=noprint_wrappers=1:nokey=1 "$CLIP" | head -1)
  # Convert fraction like "24000/1001" to decimal
  SRC_FPS_DEC=$(python3 -c "from fractions import Fraction; print(float(Fraction('$SRC_FPS')))" 2>/dev/null || echo "30")
  IS_BELOW_30=$(python3 -c "print(1 if float('$SRC_FPS_DEC') < 29.5 else 0)" 2>/dev/null || echo "0")

  if [[ "$IS_BELOW_30" == "1" ]]; then
    echo "Stage ${i}: source fps=${SRC_FPS_DEC} < 30 — interpolating to 60 then downsampling to 30..."
    INTERP_VF="minterpolate=fps=60:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,fps=30"
    DESKTOP_VF="${INTERP_VF},scale=1920:-2:flags=lanczos"
    MOBILE_VF="${INTERP_VF},scale=960:-2:flags=lanczos"
  else
    DESKTOP_VF="fps=30,scale=1920:-2:flags=lanczos"
    MOBILE_VF="fps=30,scale=960:-2:flags=lanczos"
  fi

  echo "Extracting Stage ${i} (Desktop 1920px)..."
  ffmpeg -y -i "$CLIP" \
    -vf "$DESKTOP_VF" \
    -c:v libwebp -quality 72 -compression_level 6 \
    "public/frames/stage${i}/%04d.webp"

  echo "Extracting Stage ${i} (Mobile 960px)..."
  ffmpeg -y -i "$CLIP" \
    -vf "$MOBILE_VF" \
    -c:v libwebp -quality 72 -compression_level 6 \
    "public/frames/stage${i}_m/%04d.webp"

  # Count frames and get dimensions from first desktop frame
  FRAME_COUNT=$(ls "public/frames/stage${i}/"*.webp 2>/dev/null | wc -l | tr -d ' ')
  FIRST_FRAME=$(ls "public/frames/stage${i}/"*.webp 2>/dev/null | head -1)
  if [[ -n "$FIRST_FRAME" ]]; then
    DIMS=$(ffprobe -v error -select_streams v:0 -show_entries stream=width,height \
      -of csv=s=x:p=0 "$FIRST_FRAME" 2>/dev/null || echo "1920x804")
    WIDTH=$(echo "$DIMS" | cut -dx -f1)
    HEIGHT=$(echo "$DIMS" | cut -dx -f2)
  else
    WIDTH=1920
    HEIGHT=804
  fi

  if [[ "$FIRST_ENTRY" == "1" ]]; then
    FIRST_ENTRY=0
  else
    echo "," >> "$MANIFEST_FILE.tmp"
  fi

  cat >> "$MANIFEST_FILE.tmp" << JSON
  {
    "stage": ${i},
    "frameCount": ${FRAME_COUNT},
    "width": ${WIDTH},
    "height": ${HEIGHT},
    "fps": 30
  }
JSON
done

echo "]" >> "$MANIFEST_FILE.tmp"
mv "$MANIFEST_FILE.tmp" "$MANIFEST_FILE"

echo ""
echo "Done. Manifest written to $MANIFEST_FILE"
echo "Run 'npm run check:assets' to verify."
