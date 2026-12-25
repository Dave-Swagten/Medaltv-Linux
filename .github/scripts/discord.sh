#!/bin/bash
# Posts a colored card to a Discord channel: discord.sh <webhook URL> <red|amber|green|blue> <title> <text>
# Pings nobody. Without a URL it does nothing, and Discord being down is only a warning.
[ -n "${1:-}" ] || exit 0
case $2 in
    red) color=$((0xE5484D)) ;;
    amber) color=$((0xF5A524)) ;;
    green) color=$((0x46A758)) ;;
    *) color=$((0x5865F2)) ;;
esac
jq -n --argjson color "$color" --arg title "${3:0:250}" --arg text "${4:0:4000}" \
    '{embeds: [{color: $color, title: $title, description: $text}], allowed_mentions: {parse: []}}' \
    | curl -fsS --max-time 15 --retry 2 -o /dev/null -H "Content-Type: application/json" -d @- "$1" 2>/dev/null \
    || echo "::warning::Could not post to Discord" >&2
exit 0
