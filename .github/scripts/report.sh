#!/bin/bash
# What medal-update.yml does with a check's RESULT (pass, fail or crash) of Medal VERSION:
#   pass   approves the version, so install.sh installs it, and closes the open issues
#   fail   opens an issue with what's BROKEN; users stay on the approved version
#   crash  changes nothing
# DISCORD_WEBHOOK (private) hears about every fail and crash, DISCORD_ANNOUNCE_WEBHOOK (public) when a version is held
# and when that's over. RUN is the run's address.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

case $RESULT in
pass)
    out=$(bash "$here/publish-approval.sh" approve "$VERSION")
    read -r before now hold <<<"$out"
    echo "Medal $VERSION passed. Approved: $now (was $before)"
    [ "$hold" != over ] || hold_is_over
    close_issues "Medal $VERSION passes every check with the latest releases ([run]($RUN))." ;;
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
    problems="$count problems"
    [ "$count" != 1 ] || problems="1 problem"
    text="${BROKEN:0:3500}

[Open the run]($RUN)"
    if [ "$approved" = "$VERSION" ]; then
        private red "Users have Medal $VERSION, and our latest releases have $problems with it" "$text"
    else
        private red "Medal $VERSION held: $problems" "$text"
        if [ -n "$approved" ] && [ "$(jq -r '.held // empty' <<<"$approval")" != "$VERSION" ] && ! jq -e --arg v "$VERSION" '.blocked | index($v)' <<<"$approval" >/dev/null; then
            bash "$here/publish-approval.sh" held "$VERSION" > /dev/null
            public red "Medal $VERSION is on hold" "It doesn't work with Medaltv-Linux yet, so you'll stay on Medal $approved for now.
You don't have to do anything: you'll get the new version once it's fixed."
        fi
    fi ;;
crash)
    private amber "The check of Medal ${VERSION:-(version unknown)} didn't finish" "Nothing changed for users. It's tried again every hour.

[Open the run]($RUN)" ;;
*)
    echo "unknown result '$RESULT'" >&2
    exit 1 ;;
esac
