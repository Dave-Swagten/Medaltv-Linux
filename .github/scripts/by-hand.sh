#!/bin/bash
# medal-version.yml: blocks or approves Medal VERSION by hand (ACTION), and says so on Discord; ANNOUNCE=false keeps a
# block out of the public channel.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"
action=$ACTION
[ "$action" != approve ] || action=approve-by-hand
out=$(bash "$here/publish-approval.sh" "$action" "$VERSION")
read -r before now hold <<<"$out"
echo "Approved: $now (was $before)"
what=approved
[ "$ACTION" != block ] || what=blocked
private blue "Medal $VERSION $what by hand" "Users now get Medal $now."
if [ "$ACTION" = block ] && [ "$before" = "$VERSION" ] && [ "$ANNOUNCE" = true ]; then
    bash "$here/publish-approval.sh" held "$VERSION" > /dev/null
    public red "Medal $VERSION has a problem on Linux" "Restart Medal to go back to Medal $now."
fi
[ "$hold" != over ] || hold_is_over
if [ "$ACTION" = approve ]; then close_issues "Medal $VERSION was approved by hand." "Medal $VERSION breaks medaltv-linux"; fi
