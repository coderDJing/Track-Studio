#!/usr/bin/env bash
set -euo pipefail

if [[ "${GITHUB_REF:-}" != refs/tags/* || -z "${TAG_NAME:-}" ]]; then
  exit 0
fi

channel="stable"
if [[ "$TAG_NAME" == *-* ]]; then
  channel="rc"
fi

title_prefix="Auto Retry Release (${channel} · "
current_suffix=" · ${TAG_NAME})"

stale_ids="$(
  gh api "repos/${GH_REPO}/actions/workflows/auto-retry-release.yml/runs?per_page=30" \
    --jq ".workflow_runs[]
      | select(.status != \"completed\")
      | select((.display_title // \"\") | startswith(\"${title_prefix}\"))
      | select(((.display_title // \"\") | endswith(\"${current_suffix}\")) | not)
      | .id" 2>/dev/null || true
)"

for run_id in $stale_ids; do
  echo "Cancelling superseded ${channel} Auto Retry Release run: ${run_id}"
  gh run cancel "$run_id" --repo "$GH_REPO" || true
done
