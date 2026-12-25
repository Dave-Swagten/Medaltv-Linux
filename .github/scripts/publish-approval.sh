#!/bin/bash
# Changes approved.json on the medal-approved branch: publish-approval.sh <approve|approve-by-hand|block|held> <version>
# (approval.py says what each does). Prints the approved version before and after it, "none" for no version, and
# "over" when that ends a hold users were told about, else "-".
# Run it in a clone that can push.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
branch=medal-approved
export GIT_AUTHOR_NAME="github-actions[bot]" GIT_AUTHOR_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"
export GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
held() { jq -r '.held // empty' "$1" 2>/dev/null || true; }
approved() { jq -r '.approved // "none"' "$1" 2>/dev/null || echo none; }

# again when another run pushed in between
for _ in 1 2 3; do
    rm -f "${tmp:?}"/*
    parent=() found=0
    git ls-remote --exit-code --heads origin "$branch" > /dev/null || found=$?
    if [ "$found" = 0 ]; then
        git fetch -q --depth 1 origin "$branch"
        parent=(-p "$(git rev-parse FETCH_HEAD)")
        git show FETCH_HEAD:approved.json > "$tmp/before.json"
        cp "$tmp/before.json" "$tmp/approved.json"
    elif [ "$found" != 2 ]; then # (2: there's no such branch yet)
        echo "Can't reach the repository" >&2
        exit 1
    fi
    python3 "$here/approval.py" "$1" "$2" "$tmp/approved.json" || exit 1
    result="$(approved "$tmp/before.json") $(approved "$tmp/approved.json")"
    if [ -n "$(held "$tmp/before.json")" ] && [ -z "$(held "$tmp/approved.json")" ]; then result="$result over"; else result="$result -"; fi
    if cmp -s "$tmp/before.json" "$tmp/approved.json"; then echo "$result"; exit 0; fi
    tree=$(printf '100644 blob %s\tapproved.json\n' "$(git hash-object -w "$tmp/approved.json")" | git mktree)
    commit=$(git commit-tree "$tree" "${parent[@]}" -m "$1 Medal $2")
    if git push -q origin "$commit:refs/heads/$branch"; then echo "$result"; exit 0; fi
done
echo "Could not push $branch" >&2
exit 1
