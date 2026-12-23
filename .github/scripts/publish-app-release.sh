#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob
assets=(
  artifacts/win/*.exe
  artifacts/win/latest.yml
  artifacts/win/*.blockmap
  artifacts/mac/*.dmg
  artifacts/mac/latest-mac.yml
  artifacts/mac/*.zip
  artifacts/mac/*.blockmap
)
if [ ${#assets[@]} -eq 0 ]; then
  echo "No release assets found."
  exit 1
fi
for asset in "${assets[@]}"; do
  if [ ! -s "$asset" ]; then
    echo "Missing or empty release asset: $asset"
    exit 1
  fi
done

create_notes_args=()
edit_notes_args=()
notes_file=".github/release-notes/${TAG_NAME}.md"
node .github/scripts/check-release-notes.mjs "$TAG_NAME"
if [ "$PRERELEASE" = "true" ] && [ ! -f "$notes_file" ]; then
  create_notes_args=(--generate-notes)
else
  create_notes_args=(--notes-file "$notes_file")
  edit_notes_args=(--notes-file "$notes_file")
fi

if gh release view "$TAG_NAME" >/dev/null 2>&1; then
  gh release upload "$TAG_NAME" "${assets[@]}" --clobber
  if [ "$PRERELEASE" = "true" ]; then
    gh release edit "$TAG_NAME" --title "$TAG_NAME" --prerelease "${edit_notes_args[@]}"
  else
    gh release edit "$TAG_NAME" --title "$TAG_NAME" --latest "${edit_notes_args[@]}"
  fi
else
  if [ "$PRERELEASE" = "true" ]; then
    gh release create "$TAG_NAME" "${assets[@]}" --title "$TAG_NAME" --prerelease --verify-tag "${create_notes_args[@]}"
  else
    gh release create "$TAG_NAME" "${assets[@]}" --title "$TAG_NAME" --latest --verify-tag "${create_notes_args[@]}"
  fi
fi
