#!/usr/bin/env bash
set -euo pipefail

tag_pattern='^[0-9]+\.[0-9]+\.[0-9]+$'
rc_tag_pattern='^[0-9]+\.[0-9]+\.[0-9]+-rc\.[0-9]+$'
prerelease=false
if [[ "$TAG_NAME" =~ $rc_tag_pattern ]]; then
  tag_pattern=$rc_tag_pattern
  prerelease=true
elif [[ ! "$TAG_NAME" =~ $tag_pattern ]]; then
  exit 0
fi

tags="$(gh api --paginate "repos/${GH_REPO}/git/matching-refs/tags" \
  --jq '.[].ref | ltrimstr("refs/tags/")')"
releases="$(gh api --paginate "repos/${GH_REPO}/releases?per_page=100" \
  --jq '.[] | [.tag_name, .prerelease, .draft] | @tsv')"

declare -A release_status=()
while IFS=$'\t' read -r tag is_prerelease is_draft; do
  [[ "$tag" =~ $tag_pattern ]] || continue
  if [[ "$is_prerelease" == "$prerelease" && "$is_draft" == false ]]; then
    release_status["$tag"]=published
  else
    release_status["$tag"]=protected
  fi
done <<< "$releases"

if [[ "${release_status[$TAG_NAME]:-}" != published ]]; then
  echo "::error::Could not verify the published release for $TAG_NAME"
  exit 1
fi

sorted_tags="$(printf '%s\n' "${!release_status[@]}" "$tags" | LC_ALL=C sort -uVr)"
# Start pruning only after passing both the current release and its published predecessor.
reached_current=false
kept_previous=false

while IFS= read -r tag; do
  [[ "$tag" =~ $tag_pattern ]] || continue
  if [[ "$tag" == "$TAG_NAME" ]]; then
    reached_current=true
    continue
  fi
  [[ "$reached_current" == true ]] || continue

  status="${release_status[$tag]:-}"
  if [[ "$status" == published ]]; then
    if [[ "$kept_previous" == false ]]; then
      kept_previous=true
      continue
    fi
    echo "Deleting older app release and tag $tag"
    gh release delete "$tag" --yes --cleanup-tag
  elif [[ -z "$status" && "$kept_previous" == true ]]; then
    echo "Deleting older app tag without a release $tag"
    gh api -X DELETE "repos/${GH_REPO}/git/refs/tags/${tag}"
  fi
done <<< "$sorted_tags"
