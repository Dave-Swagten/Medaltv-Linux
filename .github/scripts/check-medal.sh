#!/bin/bash
# Runs medaltv-linux's and MedalMod's own checks on a Medal version, without starting it:
#   check-medal.sh <medaltv-linux folder> <MedalMod folder> <Medal's app.asar> <that extracted> <file for what's broken>
# Prints pass, fail or crash (a check itself didn't work). Their output goes to stderr.
set -uo pipefail
linux=$1 medalmod=$2 packed=$(realpath "$3") asar=$(realpath "$4") broken=$5
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
: > "$broken"
[ -f "$asar/main.min.js" ] || { echo "$asar has no main.min.js" >&2; echo crash; exit; }

(cd "$linux" && MEDAL_ASAR=$asar node .github/scripts/medal-patches.js) > "$tmp/linux.md" || { echo crash; exit; }
(cd "$linux" && MEDAL_ASAR=$asar node --test --test-reporter=spec --test-name-pattern="the patches match Medal's code" tests/recorder.test.js) >&2
if [ $? != 0 ] && [ ! -s "$tmp/linux.md" ]; then
    echo "- every patch still finds its place, but the test's checks on the patched code failed (see the run)" > "$tmp/linux.md"
fi
sed 's/^- /- **medaltv-linux**: /' "$tmp/linux.md" >> "$broken"

(cd "$medalmod" && npm ci --ignore-scripts --no-audit --no-fund) >&2 || { echo crash; exit; }
(cd "$medalmod" && node scripts/check-medal.mjs "$packed") > "$tmp/medalmod.md"
case $? in
    0) ;;
    1) # Node's own errors also exit with 1, but list nothing
       [ -s "$tmp/medalmod.md" ] || { echo crash; exit; }
       sed 's/^- /- **MedalMod**: /' "$tmp/medalmod.md" >> "$broken" ;;
    *) echo crash; exit ;;
esac
cat "$broken" >&2
if [ -s "$broken" ]; then echo fail; else echo pass; fi
