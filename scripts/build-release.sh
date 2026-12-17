#!/bin/zsh
# Builds the open-source FontMu for GitHub Releases: universal, Developer ID signed and
# notarized. Writes build/FontMu-<version>.dmg.
#
#   scripts/build-release.sh          # universal release build, signed + notarized
#   scripts/build-release.sh --local  # this Mac only, ad-hoc signed, no notarization
#
# Needs a "Developer ID Application" certificate in the keychain (set APPLE_SIGNING_IDENTITY
# to use another one) and an App Store Connect API key for notarization: APPLE_API_KEY,
# APPLE_API_ISSUER and APPLE_API_KEY_PATH, loaded from ~/.appstoreconnect/fontmu.env when present.
set -euo pipefail
cd "${0:A:h}/.."

# App Store Connect API key settings, kept outside the repo (see docs).
[[ -f ~/.appstoreconnect/fontmu.env ]] && source ~/.appstoreconnect/fontmu.env

VERSION=$(cargo metadata --format-version 1 --no-deps \
  | python3 -I -c 'import json,sys; print(next(p["version"] for p in json.load(sys.stdin)["packages"] if p["name"]=="fontmu-app"))')

if [[ "${1:-}" == "--local" ]]; then
  export APPLE_SIGNING_IDENTITY=-
  TARGET_ARGS=()
  TRIPLE_DIR=""
  unset APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH APPLE_ID APPLE_PASSWORD
else
  IDENTITY="${APPLE_SIGNING_IDENTITY:-$(security find-identity -v -p codesigning \
    | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)}"
  [[ -n "$IDENTITY" ]] || {
    echo "No Developer ID Application certificate in the keychain."
    echo "Create one at developer.apple.com → Certificates → + → Developer ID Application."
    exit 1
  }
  export APPLE_SIGNING_IDENTITY="$IDENTITY"
  TARGET_ARGS=(--target universal-apple-darwin)
  TRIPLE_DIR="universal-apple-darwin/"
  : "${APPLE_API_KEY:?Set APPLE_API_KEY, APPLE_API_ISSUER and APPLE_API_KEY_PATH for notarization}"
fi

echo "Building FontMu $VERSION…"
pnpm tauri build --bundles app,dmg "${TARGET_ARGS[@]}"

TARGET_DIR=$(cargo metadata --format-version 1 --no-deps \
  | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')
BUNDLE="$TARGET_DIR/${TRIPLE_DIR}release/bundle"
codesign --verify --strict --verbose=2 "$BUNDLE/macos/FontMu.app"

mkdir -p build
DMG=build/FontMu-$VERSION.dmg
cp "$(ls -t "$BUNDLE"/dmg/*.dmg | head -1)" "$DMG"
echo "Wrote $DMG"
[[ "${1:-}" == "--local" ]] && exit 0
IDENTITY="$APPLE_SIGNING_IDENTITY"
xcrun stapler validate "$BUNDLE/macos/FontMu.app"

# Sign, notarize and staple the disk image itself, so Gatekeeper accepts the download.
codesign --force --timestamp -s "$IDENTITY" "$DMG"
xcrun notarytool submit "$DMG" --wait \
  --key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER"
xcrun stapler staple "$DMG"
spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG"
