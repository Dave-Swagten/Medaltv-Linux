#!/bin/bash
# What medal-update.yml does with a check's RESULT (pass, fail or crash) of Medal VERSION:
#   pass   approves the version, so install.sh installs it, and closes the open issues
#   fail   opens an issue with what's BROKEN; users stay on the approved version
#   crash  changes nothing
# DISCORD_WEBHOOK (private) hears about every fail and crash, DISCORD_ANNOUNCE_WEBHOOK (public) when a version is held
# and when that's over. RUN is the run's address.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
LABEL=medal-update
private() { bash "$here/discord.sh" "${DISCORD_WEBHOOK:-}" "$1"; }
public() { bash "$here/discord.sh" "${DISCORD_ANNOUNCE_WEBHOOK:-}" "$1"; }
open_issues() { gh issue list --label "$LABEL" --state open --json number,title; }

case $RESULT in
pass)
    read -r before now < <(bash "$here/publish-approval.sh" approve "$VERSION" || echo failed)
    [ -n "${now:-}" ] || { echo "Medal $VERSION passed but could not be approved" >&2; exit 1; }
    echo "Medal $VERSION passed. Approved: $now (was $before)"
    issues=$(open_issues)
    for n in $(jq '.[].number' <<<"$issues"); do
        gh issue close "$n" --comment "Medal $VERSION passes every check with the latest releases ([run]($RUN))."
    done
    if [ "$before" != "$now" ] && [ "$issues" != "[]" ]; then
        public "Medal $VERSION works with Medaltv-Linux now. Restart Medal to get it."
    fi ;;
fail)
    title="Medal $VERSION breaks medaltv-linux"
    body=$(mktemp)
    cat > "$body" <<EOF
Medal **$VERSION** changed code that the latest releases of medaltv-linux and MedalMod patch. What no longer fits:

$BROKEN

Users don't get this version until a release of ours passes the check, or it's approved by hand (Actions › Medal version).

Found by [this run]($RUN). To check locally: \`MEDAL_ASAR=<Medal's _app.asar extracted> node --test tests/*.test.js\` here,
\`npm run check:medal -- <Medal's app.asar>\` in MedalMod.
EOF
    gh label create "$LABEL" --color D93F0B --description "A Medal release that breaks our patches" 2>/dev/null || true
    existing=$(open_issues | jq -r --arg t "$title" '[.[] | select(.title == $t)][0].number // empty')
    if [ -n "$existing" ]; then gh issue edit "$existing" --body-file "$body"
    else gh issue create --title "$title" --label "$LABEL" --body-file "$body"; fi
    rm -f "$body"

    approval="{}"
    if git fetch -q --depth 1 origin medal-approved 2>/dev/null; then approval=$(git show FETCH_HEAD:approved.json); fi
    approved=$(jq -r '.approved // empty' <<<"$approval")
    count=$(grep -c '^- ' <<<"$BROKEN" || true)
    list=${BROKEN:0:1400}
    if [ "$approved" = "$VERSION" ]; then
        private "**Our latest releases have $count problems with Medal $VERSION, and users already have it**
$list
$RUN"
    else
        private "**Medal $VERSION held: $count problems**
$list
$RUN"
        if [ -n "$approved" ] && [ -z "$existing" ] && ! jq -e --arg v "$VERSION" '.blocked | index($v)' <<<"$approval" >/dev/null; then
            public "Medal $VERSION doesn't work with Medaltv-Linux yet, so you'll stay on Medal $approved for now. You don't have to do anything: you'll get the new version once it's fixed."
        fi
    fi ;;
crash)
    private "**The check of Medal ${VERSION:-(version unknown)} didn't finish**, so nothing changed for users. It's tried again every hour.
$RUN" ;;
*)
    echo "unknown result '$RESULT'" >&2
    exit 1 ;;
esac
