# shellcheck shell=bash disable=SC2154
# What report.sh and by-hand.sh share; they set $here and $VERSION
LABEL=medal-update
private() { bash "$here/discord.sh" "${DISCORD_WEBHOOK:-}" "$1"; }
public() { bash "$here/discord.sh" "${DISCORD_ANNOUNCE_WEBHOOK:-}" "$1"; }
hold_is_over() { public "Medal $VERSION works with Medaltv-Linux now. Restart Medal to get it."; }
open_issues() { gh issue list --label "$LABEL" --state open --json number,title; }
close_issues() { # comment [title]: the open ones, or only those with that title
    local n list
    list=$(open_issues)
    for n in $(jq --arg t "${2:-}" '.[] | select($t == "" or .title == $t) | .number' <<<"$list"); do
        gh issue close "$n" --comment "$1"
    done
}
