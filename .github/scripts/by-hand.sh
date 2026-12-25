#!/bin/bash
# medal-version.yml: blocks or approves Medal VERSION by hand (ACTION), and says so on Discord; ANNOUNCE=false keeps a
# block out of the public channel.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
action=$ACTION
[ "$action" != approve ] || action=approve-by-hand
out=$(bash "$here/publish-approval.sh" "$action" "$VERSION")
read -r before now <<<"$out"
echo "Approved: $now (was $before)"
bash "$here/discord.sh" "${DISCORD_WEBHOOK:-}" "By hand: $ACTION Medal $VERSION. Users now get Medal $now."
if [ "$ACTION" = block ] && [ "$before" = "$VERSION" ] && [ "$ANNOUNCE" = true ]; then
    bash "$here/discord.sh" "${DISCORD_ANNOUNCE_WEBHOOK:-}" "Medal $VERSION has a problem on Linux. Restart Medal to go back to Medal $now."
fi
