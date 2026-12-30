#!/usr/bin/env bash
# Builds Medaltv-Linux-<version>-x86_64.AppImage: AppRun (sets Medal up, then starts it), medaltv-linux's own files,
# and a standalone Python (python-build-standalone), as some distros' Python is too old for Medal's packages.
# Nothing of Medal's goes in. Run from the repo: packaging/appimage/build.sh <version> [output folder]
# The release workflow runs it for every release.
set -euo pipefail
version=${1:?usage: build.sh <version, like v0.8.3> [output folder]}
repo=$(cd "$(dirname "$0")/../.." && pwd)
out=$(realpath -m "${2:-$repo}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app=$work/AppDir
mkdir -p "$app/medaltv-linux" "$app/python" "$out"

# medaltv-linux's files, as a release has them
(cd "$repo" && cp install.sh medalpkg.py loader.js recorder.js portal.js logs.py session-recording.js overlay.js overlay-input.js overlay-plugin.c overlay-plugin-x86_64.so "$app/medaltv-linux/")
echo "$version" > "$app/medaltv-linux/VERSION"
cp "$repo/packaging/appimage/AppRun" "$app/AppRun"
# appimagetool makes .DirIcon from this PNG; the catalog refuses an SVG one
cp "$repo/packaging/appimage/medaltv-linux.desktop" "$repo/packaging/appimage/medaltv-linux.png" "$app/"
chmod +x "$app/AppRun" "$app/medaltv-linux/install.sh"

# Python 3.14, from python-build-standalone's newest release, checked against its SHA256SUMS
api=https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest
release=$(curl -fsSL ${GH_TOKEN:+-H "Authorization: Bearer $GH_TOKEN"} "$api")
asset=$(python3 -c '
import json, re, sys
names = [a["name"] for a in json.load(sys.stdin)["assets"]]
print(next(n for n in sorted(names, reverse=True) if re.fullmatch(r"cpython-3\.14\.\d+\+\d+-x86_64-unknown-linux-gnu-install_only_stripped\.tar\.gz", n)))' <<<"$release")
tag=$(python3 -c 'import json, sys; print(json.load(sys.stdin)["tag_name"])' <<<"$release")
base=https://github.com/astral-sh/python-build-standalone/releases/download/$tag
curl -fsSL -o "$work/$asset" "$base/$asset"
want=$(curl -fsSL "$base/SHA256SUMS" | awk -v f="$asset" '$2 == f || $2 == "*" f {print $1}')
[ -n "$want" ] && [ "$(sha256sum "$work/$asset" | cut -d' ' -f1)" = "$want" ] || { echo "Python download failed its checksum" >&2; exit 1; }
tar -xzf "$work/$asset" -C "$app/python" --strip-components=1
echo "$asset" > "$app/python/VERSION"
# what Medal's setup doesn't use
rm -rf "$app/python/include" "$app/python/share" "$app/python/lib/python3.14/test" "$app/python/lib/python3.14/idlelib" \
    "$app/python/lib/python3.14/tkinter" "$app/python/lib/python3.14/turtledemo" "$app/python/lib/python3.14/ensurepip"
"$app/python/bin/python3" -c 'import ssl, zipfile; assert zipfile.ZIP_ZSTANDARD'

# appimagetool (its newest build), which also brings the AppImage runtime that needs no libfuse2
tool=$work/appimagetool
curl -fsSL -o "$tool" https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage
chmod +x "$tool"
file=$out/Medaltv-Linux-${version#v}-x86_64.AppImage
ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 "$tool" --no-appstream "$app" "$file" >&2
echo "$file"
