#!/bin/zsh
# Renders src-tauri/dmg/background.svg to the Retina PNG used as the DMG window background.
# Run it after editing the SVG and commit both files.
#
# Needs rsvg-convert (brew install librsvg) and the Geist Mono font.
set -euo pipefail
cd "${0:A:h}/../src-tauri/dmg"

rsvg-convert -w 1440 -h 880 background.svg -o background.png
# 144 dpi makes Finder draw the 1440×880 image at 720×440 points.
sips -s dpiWidth 144 -s dpiHeight 144 background.png >/dev/null
echo "Wrote src-tauri/dmg/background.png"
