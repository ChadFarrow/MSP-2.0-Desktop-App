#!/usr/bin/env bash
# Print the id of the draft release for $TAG; make the draft when there is none.
# "Re-run all jobs" comes here again with the same tag, so it takes the same draft.
# Needs REPO, TAG, SHA and GH_TOKEN.
set -euo pipefail
cd "$(dirname "$0")"

# A draft cannot be read by its tag, only from the list.
releases=$(gh api --paginate "repos/$REPO/releases?per_page=100")
found=$(jq -r --arg tag "$TAG" '.[] | select(.tag_name == $tag) | "\(.draft) \(.id)"' <<<"$releases")

if grep -q '^false ' <<<"$found"; then
  echo "::error::$TAG is published already. A new push or a manual run makes a new version." >&2
  exit 1
fi
if [ -n "$found" ]; then
  id=$(head -n 1 <<<"$found" | cut -d' ' -f2)
  echo "Uses the draft $id of $TAG" >&2
else
  id=$(gh api "repos/$REPO/releases" -f tag_name="$TAG" -f target_commitish="$SHA" \
    -f name="MSP Studio $TAG" -F body=@notes.md -F draft=true --jq .id)
  echo "Made the draft $id of $TAG" >&2
fi
echo "$id"
