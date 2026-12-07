#!/bin/bash
# Sends a release to the openSUSE Build Service, which builds the deb and rpm packages from it.
# Usage: publish.sh <tag> <tarball>; needs OBS_USER, OBS_PASSWORD and OBS_PROJECT (with a package medaltv-linux).
set -euo pipefail
tag=$1 tarball=$(realpath "$2") ver=${1#v}
here=$(cd "$(dirname "$0")" && pwd)
command -v osc >/dev/null || { sudo apt-get update -qq && sudo apt-get install -y -qq osc; }
conf=$(mktemp); trap 'rm -rf "$conf" "$work"' EXIT
printf '[general]\napiurl = https://api.opensuse.org\n[https://api.opensuse.org]\nuser = %s\npass = %s\ncredentials_mgr_class = osc.credentials.PlaintextConfigFileCredentialsManager\n' \
    "$OBS_USER" "$OBS_PASSWORD" > "$conf"
work=$(mktemp -d)
cd "$work"
osc --config "$conf" checkout "$OBS_PROJECT" medaltv-linux
cd "$OBS_PROJECT/medaltv-linux"
rm -f medaltv-linux-v*.tar.gz
cp "$tarball" .
date=$(date -R)
for f in medaltv-linux.spec medaltv-linux.dsc debian.control debian.rules debian.changelog; do
    sed "s|@VERSION@|$ver|g;s|@DATE@|$date|g" "$here/$f" > "$f"
done
osc --config "$conf" addremove
osc --config "$conf" commit -m "Release $tag"
