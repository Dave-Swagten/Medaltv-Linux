# Hold back Medal versions that fail our checks

Approved 2026-12-25.

## Why
`install.sh` installs Medal's highest version at every start. Medal 2652 broke the patches and users got it before the
fix. Rule: **checks pass = update, checks fail = don't.**

## Goals
- Users only move to a Medal version that passed the checks of the latest *released* Medaltv-Linux and MedalMod.
- Approval is automatic; the maintainer is only alerted when something fails.
- A bad version the checks missed can be blocked by hand, and a user can go back.

## Non-goals
- Windows, where Medal updates itself. Starting Medal in CI (maybe later).

## Anti-goals
- A hold that breaks starting Medal or leaves new users without an install.

## Approaches
1. **A public `approved.json` that `install.sh` reads (picked).** Changes without a release; a block works at once.
2. The approved version inside each Medaltv-Linux release: every Medal update would need a release by hand.
3. Checking patches on the user's PC: downloads Medal first, and nobody is alerted.

## Design
- **Check**: hourly, only tests when Medal, or either project's latest release, changed. Pull requests still test their
  own code and approve nothing.
- **`approved.json`**: on its own branch (`badges` is force-pushed with one file), read from raw.githubusercontent.com.
  Holds the approved version and the blocked ones. Only versions in Medal's feed can be installed.
- **Pass**: approve, unless blocked. **Fail or crashed check**: file unchanged, alert.
- **Alerts**: a private Discord channel through the `DISCORD_WEBHOOK` secret (skipped when unset), once per failure
  rather than hourly, plus the existing issue.
- **Public announcement**: a failed check or a version blocked by hand is also posted in the Discord's medaltv-linux
  announcement channel, in plain words, through a second secret, `DISCORD_ANNOUNCE_WEBHOOK` (skipped when unset). One
  more post when the hold ends. No pings. A crashed check isn't announced: it says nothing about Medal.
- **By hand**: a workflow to approve or block a version. Blocking the approved one goes back to the last good one.
- **`install.sh`**: installs the approved version. File unreachable, or version gone from the feed: keep what's
  installed; a new install gets the newest version. A user can opt out of the hold and get the newest.
- **`medaltv --rollback`**: one previous build is kept; the rolled back version is skipped until a newer one is approved.

## Left to the builder
File layout, names and the wording of messages. Medal's local data may not suit an older version; `--rollback` says so.
