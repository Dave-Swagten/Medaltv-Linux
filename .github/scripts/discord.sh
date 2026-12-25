#!/bin/bash
# Posts a message to a Discord channel: discord.sh <webhook URL> <text>
# Pings nobody. Without a URL it does nothing, and Discord being down is only a warning.
[ -n "${1:-}" ] || exit 0
jq -n --arg text "${2:0:1900}" '{content: $text, allowed_mentions: {parse: []}, flags: 4}' \
    | curl -fsS --max-time 15 --retry 2 -o /dev/null -H "Content-Type: application/json" -d @- "$1" 2>/dev/null \
    || echo "::warning::Could not post to Discord" >&2
exit 0
