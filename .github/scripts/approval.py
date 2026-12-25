"""Keeps approved.json, which says what Medal version install.sh installs (medalpkg.py's pick reads it).

  approval.py approve <version> <file>          a version that passed the checks; one that's blocked stays blocked
  approval.py approve-by-hand <version> <file>  the same, and unblocks it
  approval.py block <version> <file>            nobody gets this version; if it's the approved one, back to the one before
  approval.py held <version> <file>             notes that users were told this version is held; approving it, or a newer
                                                one, takes the note away

It's on the medal-approved branch, written by the medal-update.yml and medal-version.yml workflows.
"""
import json
import os
import re
import sys

KEEP = 5  # how many earlier versions to remember


def check(version):
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError(f"{version!r} isn't a Medal version like 2652.761.1")


def numbers(version):
    return [int(n) for n in version.split(".")]


def approve(state, version, by_hand=False):
    check(version)
    if version in state["blocked"] and not by_hand:
        return state
    if version == state["approved"]:
        return state
    earlier = [v for v in [state["approved"], *state["previous"]] if v and v != version]
    new = {**state, "approved": version, "previous": earlier[:KEEP], "blocked": [v for v in state["blocked"] if v != version]}
    if "held" in new and numbers(version) >= numbers(new["held"]):
        del new["held"]
    return new


def held(state, version):
    check(version)
    return {**state, "held": version}


def block(state, version):
    check(version)
    approved, previous = state["approved"], [v for v in state["previous"] if v != version]
    if version == approved:
        if not previous:
            raise ValueError(f"there's no earlier approved version to go back to from {version}; approve one first")
        approved, *previous = previous
    blocked = [v for v in state["blocked"] if v != version] + [version]
    return {**state, "approved": approved, "previous": previous, "blocked": blocked}


def main(action, version, path):
    state = {"schema": 1, "approved": None, "previous": [], "blocked": []}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            state = json.load(f)
    if action == "block":
        state = block(state, version)
    elif action == "held":
        state = held(state, version)
    elif action in ("approve", "approve-by-hand"):
        state = approve(state, version, by_hand=action == "approve-by-hand")
    else:
        raise ValueError(f"unknown action {action}")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    try:
        main(*sys.argv[1:4])
    except ValueError as e:
        sys.exit(f"approval.py: {e}")
