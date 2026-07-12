#!/bin/bash
# Render 13 HTML cards to 1200x1600 PNG (3:4 竖图) via Chrome headless.
set -e
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
DIR="$(cd "$(dirname "$0")" && pwd)"
SRC="$DIR/src"
OUT="$DIR"
for i in $(seq -w 1 13); do
  HTML="$SRC/${i}.html"
  PNG="$OUT/${i}.png"
  [ -f "$HTML" ] || { echo "skip: $HTML not found"; continue; }
  echo "→ ${i}.png"
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --no-sandbox \
    --force-device-scale-factor=1 --window-size=1200,1600 \
    --screenshot="$PNG" "file://$HTML" 2>/dev/null
done
echo "Done. 13 PNGs at $OUT"
