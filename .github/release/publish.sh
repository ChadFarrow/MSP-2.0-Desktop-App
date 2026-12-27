#!/usr/bin/env bash
# Check that the draft holds every file, add latest.json, and only then publish it.
# Any fault stops here: the draft stays a draft, and the last good release stays Latest.
# Needs REPO, TAG, VERSION, RELEASE_ID and GH_TOKEN.
set -euo pipefail

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

mac_arm="MSP.Studio_aarch64.app.tar.gz"
mac_intel="MSP.Studio_x64.app.tar.gz"
appimage="MSP.Studio_${VERSION}_amd64.AppImage"
deb="MSP.Studio_${VERSION}_amd64.deb"
rpm="MSP.Studio-${VERSION}-1.x86_64.rpm"
msi="MSP.Studio_${VERSION}_x64_en-US.msi"
nsis="MSP.Studio_${VERSION}_x64-setup.exe"
signed=("$mac_arm" "$mac_intel" "$appimage" "$deb" "$rpm" "$msi" "$nsis")

assets() { gh api "repos/$REPO/releases/$RELEASE_ID/assets?per_page=100"; }
# The id of a complete file with this name, or nothing.
asset_id() { jq -r --arg name "$1" '.[] | select(.name == $name and .state == "uploaded" and .size > 0) | .id' <"$tmp/assets.json"; }

assets >"$tmp/assets.json"
missing=0
for name in "MSP.Studio_${VERSION}_aarch64.dmg" "MSP.Studio_${VERSION}_x64.dmg" "${signed[@]}" "${signed[@]/%/.sig}"; do
  if [ -z "$(asset_id "$name")" ]; then
    echo "::error::$TAG has no $name"
    missing=1
  fi
done
[ "$missing" = 0 ] || exit 1

# { "<file>": "<signature>", … }
echo '{}' >"$tmp/sigs.json"
for name in "${signed[@]}"; do
  gh api -H "Accept: application/octet-stream" "repos/$REPO/releases/assets/$(asset_id "$name.sig")" >"$tmp/sig"
  jq --arg name "$name" --rawfile sig "$tmp/sig" '.[$name] = ($sig | rtrimstr("\n"))' "$tmp/sigs.json" >"$tmp/next.json"
  mv "$tmp/next.json" "$tmp/sigs.json"
done
jq -e 'all(.[]; length > 0)' "$tmp/sigs.json" >/dev/null || { echo "::error::A signature of $TAG is empty"; exit 1; }

gh api "repos/$REPO/releases/$RELEASE_ID" >"$tmp/release.json"
jq -n \
  --arg version "$VERSION" \
  --arg pub_date "$(date -u +"%Y-%m-%dT%H:%M:%S.000Z")" \
  --arg base "https://github.com/$REPO/releases/download/$TAG" \
  --slurpfile release "$tmp/release.json" \
  --slurpfile sigs "$tmp/sigs.json" \
  --arg mac_arm "$mac_arm" --arg mac_intel "$mac_intel" --arg appimage "$appimage" \
  --arg deb "$deb" --arg rpm "$rpm" --arg msi "$msi" --arg nsis "$nsis" \
  'def file($name): { signature: $sigs[0][$name], url: "\($base)/\($name)" };
  {
    version: $version,
    notes: $release[0].body,
    pub_date: $pub_date,
    platforms: {
      "darwin-x86_64": file($mac_intel),
      "darwin-x86_64-app": file($mac_intel),
      "darwin-aarch64": file($mac_arm),
      "darwin-aarch64-app": file($mac_arm),
      "linux-x86_64": file($appimage),
      "linux-x86_64-appimage": file($appimage),
      "linux-x86_64-deb": file($deb),
      "linux-x86_64-rpm": file($rpm),
      "windows-x86_64": file($msi),
      "windows-x86_64-msi": file($msi),
      "windows-x86_64-nsis": file($nsis)
    }
  }' >"$tmp/latest.json"

gh release upload "$TAG" "$tmp/latest.json" --clobber --repo "$REPO"
assets >"$tmp/assets.json"
[ -n "$(asset_id latest.json)" ] || { echo "::error::latest.json is not in the draft $TAG"; exit 1; }

# An old run that somebody finishes later must not take Latest from a newer release:
# the updater would then offer the old version.
newest=$(gh api --paginate "repos/$REPO/releases?per_page=100" |
  jq -r '.[] | select((.draft or .prerelease) | not) | .tag_name | select(test("^v[0-9]+[.][0-9]+[.][0-9]+$"))' |
  sort -V | tail -n 1)
latest=true
if [ -n "$newest" ] && [ "$(printf '%s\n' "$newest" "$TAG" | sort -V | tail -n 1)" != "$TAG" ]; then latest=false; fi

gh api -X PATCH "repos/$REPO/releases/$RELEASE_ID" -F draft=false -f make_latest="$latest" --jq '"Published \(.tag_name)"'
echo "Latest: $latest (the newest release before: ${newest:-none})"
