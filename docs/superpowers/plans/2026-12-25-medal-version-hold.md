# Medal Version Hold Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Linux users only get a Medal version once it passes the checks of both projects' latest releases.

**Architecture:** An hourly workflow tests Medal's newest version and records it in `approved.json` on the
`medal-approved` branch. `install.sh` asks `medalpkg.py pick` which version to install, from Medal's feed and that file.
Failures go to Discord and the existing issue.

**Tech Stack:** Bash, Python standard library, GitHub Actions, `unittest`.

**Spec:** `docs/superpowers/specs/2026-12-25-medal-version-hold-design.md`

## Global Constraints

- Checks pass = update, checks fail = don't. A failed or crashed check never changes `approved.json`.
- Checks test the latest *released* Medaltv-Linux and MedalMod, not `main`. Pull requests approve nothing.
- `approved.json` is on its own branch, `medal-approved`, not `badges`.
- The job that runs checks has read-only permissions; only a separate job can write or see the secrets
  `DISCORD_WEBHOOK` (private alerts) and `DISCORD_ANNOUNCE_WEBHOOK` (public announcements).
- Only versions in Medal's feed, or the one already installed, can be installed. Checksums are still always checked.
- `install.sh` must keep starting Medal when anything here is unreachable. Linux only; no new dependencies.

## Review Focus

1. `approved.json` is broken or a web page: treated as unreachable, never an error (Task 1).
2. Someone already runs a newer Medal than the approved one: they stay on it unless it's blocked (Task 1).
3. The installed version left Medal's feed and Medaltv-Linux updates: rebuilt from the cached package (Task 3).
4. A rebuild with the same Medal version must not replace the older build `--rollback` needs (Task 3).
5. A check that keeps crashing alerts once, not every hour (Task 4).

## `approved.json`

```json
{ "schema": 1, "approved": "2652.761.1", "previous": ["2651.753.1"], "blocked": [] }
```

`previous` holds earlier approved versions, newest first, at most 5.

---

### Task 1: Pick the Medal version

**Files:** Modify `medalpkg.py`; test `tests/test_medalpkg.py`

**Interfaces:**
- Consumes: `newest_full(feed)`, `version_key(version)`
- Produces: `pick(feed, approval, installed="", skip="", newest=False) -> dict | None`, a feed asset, or `None` for
  "keep the installed version, which the feed no longer has". `approval` is the parsed file or `None`.
- Produces: `medalpkg.py pick <approved.json path> <installed> <skip> <hold|newest>`, feed on stdin. Prints
  `<version> <file> <sha256>`, or `keep`. A missing or invalid file counts as `None`.

- [ ] **Step 1: Write the failing tests**, with a feed of Full 2651.1.1, 2652.1.1 and 2653.1.1:

| Test | approval | installed | skip | newest | Result |
| --- | --- | --- | --- | --- | --- |
| approved, not newest | 2652 | 2651 | | no | 2652 |
| new install, no file | None | | | no | 2653 |
| no file, installed | None | 2651 | | no | 2651 |
| newer than approved | 2652 | 2653 | | no | 2653 |
| installed is blocked | 2652, blocked 2653 | 2653 | | no | 2652 |
| rolled back | 2653 | 2652 | 2653 | no | 2652 |
| newer than skipped | 2653 | 2651 | 2652 | no | 2653 |
| approved not in feed | 2650 | 2652 | | no | 2652 |
| installed not in feed | None | 2640 | | no | None |
| new install, newest blocked | None approved, blocked 2653 | | | no | 2652 |
| opted out | 2652 | 2652 | | yes | 2653 |
| opted out, rolled back | 2652 | 2652 | 2653 | yes | 2652 |

  Also: the CLI prints the newest version for a new install when the file holds `<html>`, `[]` or `{"approved": 5}`.

- [ ] **Step 2: Run** `python3 -m unittest discover -s tests`. Expected: errors, `pick` doesn't exist.
- [ ] **Step 3: Implement `pick` and the command.** The target is the newest version when `newest`, else the approved
  one. Use it when it's in the feed, isn't `skip` or blocked, and is newer than `installed` or `installed` is blocked.
  Otherwise keep `installed`; without one, the newest that isn't blocked.
- [ ] **Step 4: Run the tests.** Expected: OK.
- [ ] **Step 5: Commit** "Pick the Medal version from the approved one".

### Task 2: Approve and block versions

**Files:** Create `.github/scripts/approval.py`, `tests/test_approval.py`

**Interfaces:**
- Produces: `approve(state, version, by_hand=False) -> dict` and `block(state, version) -> dict`; both return a new state.
- Produces: `approval.py <approve|approve-by-hand|block> <version> <file>`, which updates the file, creating it if missing.

- [ ] **Step 1: Write the failing tests**
  - `approve` moves the old approved version to the front of `previous`, and keeps at most 5.
  - Approving the approved version again changes nothing.
  - `approve` of a blocked version changes nothing; with `by_hand=True` it approves and unblocks it.
  - `block` of the approved version makes `previous[0]` the approved one; of another version, only adds it to `blocked`.
  - `block` of the approved version with no `previous` raises `ValueError`.
  - A version that doesn't match `^\d+\.\d+\.\d+$` raises `ValueError`.
- [ ] **Step 2: Run them.** Expected: import error.
- [ ] **Step 3: Implement both functions and the command.**
- [ ] **Step 4: Run them.** Expected: OK.
- [ ] **Step 5: Commit** "Approve and block Medal versions".

### Task 3: The hold and `--rollback` in the installer

**Files:** Modify `install.sh` (options, version choice, build swap, launcher), `packaging/aur/medaltv`, `README.md`,
`.github/workflows/test.yml`; create `.gitignore` (`__pycache__/`), `tests/test_install.py`

**Interfaces:**
- Consumes: `medalpkg.py pick` from Task 1
- Produces, in `$DATA`: `package` (the installed `<version> <file> <sha256>`), `app.old` and `installed.old` (the
  previous Medal version's build), `skip-medal` (the version rolled back from), `no-medal-hold` (made by the user to opt out).

- [ ] **Step 1: Write the failing tests.** Run `install.sh` with temporary `HOME` and `XDG_*` folders and a stand-in
  `curl` first on `PATH` that serves small made-up packages.
  - `--rollback` with an `app.old`: it becomes `app`, `installed.old` becomes `installed`, and `skip-medal` holds the
    version left behind.
  - `--rollback` without an `app.old`: exits 1, says there's no earlier version, changes nothing.
  - With approved 2652 and newest 2653, a new install gets 2652.
  - With `approved.json` unreachable, an update leaves `installed` as it was and exits 0.
  - Installed version gone from the feed and the Linux files changed: rebuilds from the cached package.
  - Same case without the cached package: the app is untouched and it exits 0.
  - A rebuild with the same Medal version leaves `app.old` alone; one with another version replaces it.
- [ ] **Step 2: Run them.** Expected: failures, `Unknown option --rollback` among them.
- [ ] **Step 3: Implement the version choice.** Fetch
  `https://raw.githubusercontent.com/$REPO/medal-approved/approved.json` with `--max-time 15`; a failure is not an error.
  On `keep`, use `$DATA/package`. When a newer version is held, print
  `Medal <newest> is out; staying on <version> until it's checked`.
- [ ] **Step 4: Implement `--rollback`**, in `install.sh` and as `medaltv --rollback` in both launchers. It refuses while
  Medal runs, and says: `Back on Medal <version>. If something is missing in Medal, update again: a newer Medal may have
  changed its local data.` Installing another version than the skipped one removes `skip-medal`.
- [ ] **Step 5: README, Updates section:** how the hold works, `medaltv --rollback`, `no-medal-hold`, and that one
  earlier build is kept on disk.
- [ ] **Step 6: Run** both test suites, `bash -n install.sh` and `shellcheck --severity=error install.sh packaging/aur/medaltv`.
  Expected: all pass.
- [ ] **Step 7: Commit** "Install the approved Medal version, and medaltv --rollback".

### Task 4: Hourly check, approval and alerts

**Files:** Modify `.github/workflows/medal-update.yml`; create `.github/workflows/medal-version.yml`

**Interfaces:**
- Consumes: `approval.py` from Task 2; `check-medal.mjs <app.asar>` in MedalMod's release (exit 1 = broken, 2 = crashed)
- Produces: the `medal-approved` branch. Both workflows share the concurrency group `medal-approved` for writing it.

- [ ] **Step 1: The check job** (`contents: read`), at minute 17 of every hour. Look up both latest release tags; the
  "checked already" cache key is Medal's version and both tags. Check out both tags, run each one's own check on
  Medal's `app.asar`, and output `result` (`pass`, `fail` or `crash`) and the broken list. Pull requests keep testing
  their own `recorder.js` as now.
- [ ] **Step 2: The report job** (`contents: write`, `issues: write`), never on pull requests, and also when the check
  job crashed.
  - `pass`: `approval.py approve`, push, close the open issues.
  - `fail`: open or update the issue, then Discord: `Medal <version> held: <n> problems`, the list and the run's link.
  - `crash`: Discord: `The check of Medal <version> didn't finish`. Not marked as checked, so it's retried, but a cache
    entry for the same key keeps it to one alert.
  - Public, on `fail`: `Medal <version> doesn't work with Medaltv-Linux yet, so you'll stay on Medal <approved> for now.
    You don't have to do anything: you'll get the new version once it's fixed.`
  - Public, on `pass` when a `medal-update` issue was open: `Medal <version> works with Medaltv-Linux now. Restart Medal
    to get it.` Read the open issues before closing them.
  - `crash` posts nothing in public.
  - Build the Discord message with `jq` and `allowed_mentions: {parse: []}`; skip each one
    when its secret is empty. A Discord error never fails the job or stops an approval.
- [ ] **Step 3: `medal-version.yml`**, run by hand: `action` (`block` or `approve`) and `version`, passed through `env`.
  Refuse to approve a version Medal's feed doesn't have. Runs `approval.py`, pushes, and posts the result to Discord.
  Blocking also posts in public: `Medal <version> has a problem on Linux. Restart Medal to go back to Medal <approved>.`
  Input `announce` (on by default) turns that off.
- [ ] **Step 4: Verify.** Run `actionlint` on both. Run the check steps locally against Medal 2652.761.1 with both release
  tags. Expected: `pass`. Remove a patched string from the unpacked copy and run again. Expected: `fail`, naming that patch.
- [ ] **Step 5: Commit** "Check Medal hourly, approve what passes, alert on Discord".

## Going live (in this order)

1. Dave: create the Discord webhook and save it as the secret `DISCORD_WEBHOOK`; another for the medaltv-linux
   announcement channel, as `DISCORD_ANNOUNCE_WEBHOOK`. Both in Medaltv-Linux's repository secrets.
2. Merge. Run **Medal update check** by hand; `medal-approved` should hold Medal's current version.
3. Release Medaltv-Linux. Users get the hold at their next start.
