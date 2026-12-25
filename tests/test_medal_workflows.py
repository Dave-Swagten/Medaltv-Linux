"""The scripts behind medal-update.yml and medal-version.yml, with a git remote of their own and stand-ins for gh and curl."""
import json
import os
import subprocess
import tempfile
import unittest

SCRIPTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "scripts")
OLD, MID, NEW = "2651.1.1", "2652.1.1", "2653.1.1"
PRIVATE, PUBLIC = "https://discord.test/private", "https://discord.test/public"

CURL = """#!/bin/bash
[ -z "$CURL_FAILS" ] || exit 22
jq -c --arg to "${!#}" '. + {to: $to}' >> "$TEST_DIR/posts"
"""
# issues are lines "<number>\\t<title>" of the file issues; every other call is only written down
GH = """#!/bin/bash
echo "$*" >> "$TEST_DIR/gh"
if [ "$1 $2" = "issue list" ]; then
    jq -Rn '[inputs | split("\\t") | {number: .[0] | tonumber, title: .[1]}]' < "$TEST_DIR/issues"
fi
"""


class Scripts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.repo = f"{self.dir}/repo"
        os.mkdir(f"{self.dir}/bin")
        for name, text in (("curl", CURL), ("gh", GH)):
            with open(f"{self.dir}/bin/{name}", "w") as f:
                f.write(text)
            os.chmod(f"{self.dir}/bin/{name}", 0o755)
        self.issues()
        self.env = {**os.environ, "PATH": f"{self.dir}/bin:{os.environ['PATH']}", "TEST_DIR": self.dir, "HOME": self.dir,
                    "CURL_FAILS": "", "DISCORD_WEBHOOK": PRIVATE, "DISCORD_ANNOUNCE_WEBHOOK": PUBLIC, "RUN": "https://run.test/1"}
        self.git("init", "-q", "--bare", f"{self.dir}/remote")
        self.git("init", "-q", self.repo)
        self.git("-C", self.repo, "remote", "add", "origin", f"{self.dir}/remote")

    def git(self, *args):
        return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout

    def issues(self, *titles):
        with open(f"{self.dir}/issues", "w") as f:
            f.writelines(f"{i + 1}\t{t}\n" for i, t in enumerate(titles))

    def script(self, name, *args, code=0, **env):
        p = subprocess.run(["bash", f"{SCRIPTS}/{name}", *args], cwd=self.repo, env={**self.env, **env}, capture_output=True, text=True)
        self.assertEqual(p.returncode, code, p.stdout + p.stderr)
        return p.stdout.strip()

    def approval(self):
        return json.loads(self.git("-C", f"{self.dir}/remote", "show", "medal-approved:approved.json"))

    def lines(self, name):
        try:
            with open(f"{self.dir}/{name}") as f:
                return f.read().splitlines()
        except FileNotFoundError:
            return []

    def posts(self, to):
        return [p["content"] for p in map(json.loads, self.lines("posts")) if p["to"] == to]

    def report(self, result, version=NEW, **env):
        return self.script("report.sh", RESULT=result, VERSION=version, BROKEN="- one\n- two" if result == "fail" else "", **env)

    # publish-approval.sh

    def test_publish_starts_and_continues_the_branch(self):
        self.assertEqual(self.script("publish-approval.sh", "approve", MID), f"none {MID}")
        self.assertEqual(self.script("publish-approval.sh", "approve", NEW), f"{MID} {NEW}")
        self.assertEqual(self.script("publish-approval.sh", "block", NEW), f"{NEW} {MID}")
        self.assertEqual(self.approval(), {"schema": 1, "approved": MID, "previous": [], "blocked": [NEW]})
        self.assertEqual(self.git("-C", f"{self.dir}/remote", "ls-tree", "--name-only", "medal-approved").split(), ["approved.json"])

    def test_publish_makes_no_commit_without_a_change(self):
        self.script("publish-approval.sh", "approve", MID)
        self.script("publish-approval.sh", "approve", MID)
        self.assertEqual(self.git("-C", f"{self.dir}/remote", "rev-list", "--count", "medal-approved").strip(), "1")

    def test_publish_fails_when_the_remote_is_out_of_reach(self):
        self.git("-C", self.repo, "remote", "set-url", "origin", f"{self.dir}/gone")
        self.script("publish-approval.sh", "approve", MID, code=1)

    def test_publish_fails_when_there_is_nothing_to_go_back_to(self):
        self.script("publish-approval.sh", "approve", MID)
        self.script("publish-approval.sh", "block", MID, code=1)
        self.assertEqual(self.approval()["approved"], MID)

    # report.sh

    def test_pass_approves_quietly(self):
        self.report("pass")
        self.assertEqual(self.approval()["approved"], NEW)
        self.assertEqual(self.lines("posts"), [])

    def test_pass_after_a_hold_closes_the_issue_and_says_so(self):
        self.report("pass", MID)
        self.issues(f"Medal {NEW} breaks medaltv-linux")
        self.report("pass")
        self.assertTrue(any(l.startswith("issue close 1") for l in self.lines("gh")))
        self.assertEqual(self.posts(PUBLIC), [f"Medal {NEW} works with Medaltv-Linux now. Restart Medal to get it."])

    def test_pass_of_a_blocked_version_approves_and_says_nothing(self):
        self.report("pass", MID)
        self.script("publish-approval.sh", "block", NEW)
        self.issues(f"Medal {NEW} breaks medaltv-linux")
        self.report("pass")
        self.assertEqual(self.approval()["approved"], MID)
        self.assertEqual(self.lines("posts"), [])

    def test_fail_holds_and_tells_both_channels(self):
        self.report("pass", MID)
        self.report("fail")
        self.assertEqual(self.approval()["approved"], MID)
        self.assertTrue(any(l.startswith(f"issue create --title Medal {NEW} breaks medaltv-linux") for l in self.lines("gh")))
        [private] = self.posts(PRIVATE)
        self.assertTrue(private.startswith(f"**Medal {NEW} held: 2 problems**"), private)
        self.assertIn("- two", private)
        self.assertIn("https://run.test/1", private)
        self.assertEqual(self.posts(PUBLIC), [
            f"Medal {NEW} doesn't work with Medaltv-Linux yet, so you'll stay on Medal {MID} for now. "
            "You don't have to do anything: you'll get the new version once it's fixed."])

    def test_still_failing_updates_the_issue_and_is_not_announced_again(self):
        self.report("pass", MID)
        self.issues("Something else", f"Medal {NEW} breaks medaltv-linux")
        self.report("fail")
        self.assertTrue(any(l.startswith("issue edit 2") for l in self.lines("gh")))
        self.assertEqual((len(self.posts(PRIVATE)), self.posts(PUBLIC)), (1, []))

    def test_a_release_that_breaks_on_the_approved_medal_is_only_private(self):
        self.report("pass")
        self.report("fail")
        self.assertIn("users already have it", self.posts(PRIVATE)[0])
        self.assertEqual(self.posts(PUBLIC), [])

    def test_crash_is_only_private_and_changes_nothing(self):
        self.report("pass", MID)
        self.report("crash")
        self.assertIn(f"The check of Medal {NEW} didn't finish", self.posts(PRIVATE)[0])
        self.assertEqual((self.approval()["approved"], self.posts(PUBLIC)), (MID, []))

    def test_an_unknown_result_never_approves(self):
        self.script("report.sh", RESULT="", VERSION=NEW, BROKEN="", code=1)

    def test_discord_down_or_not_set_up_stops_nothing(self):
        self.report("pass", MID)
        self.report("fail", CURL_FAILS="1")
        self.issues(f"Medal {NEW} breaks medaltv-linux")
        self.report("pass", DISCORD_WEBHOOK="", DISCORD_ANNOUNCE_WEBHOOK="")
        self.assertEqual((self.approval()["approved"], self.lines("posts")), (NEW, []))

    def test_messages_ping_nobody_and_fit(self):
        self.script("discord.sh", PRIVATE, "@everyone " + "x" * 5000)
        [post] = map(json.loads, self.lines("posts"))
        self.assertEqual(post["allowed_mentions"], {"parse": []})
        self.assertLessEqual(len(post["content"]), 2000)

    # by-hand.sh

    def test_block_by_hand_goes_back_and_announces(self):
        self.report("pass", MID)
        self.report("pass")
        self.script("by-hand.sh", ACTION="block", VERSION=NEW, ANNOUNCE="true")
        self.assertEqual(self.approval()["approved"], MID)
        self.assertEqual(self.posts(PUBLIC), [f"Medal {NEW} has a problem on Linux. Restart Medal to go back to Medal {MID}."])
        self.assertEqual(len(self.posts(PRIVATE)), 1)

    def test_block_by_hand_can_stay_quiet(self):
        self.report("pass", MID)
        self.report("pass")
        self.script("by-hand.sh", ACTION="block", VERSION=NEW, ANNOUNCE="false")
        self.assertEqual(self.posts(PUBLIC), [])

    def test_blocking_a_version_nobody_got_is_not_announced(self):
        self.report("pass", MID)
        self.script("by-hand.sh", ACTION="block", VERSION=NEW, ANNOUNCE="true")
        self.assertEqual((self.approval()["blocked"], self.posts(PUBLIC)), ([NEW], []))

    def test_approve_by_hand_unblocks(self):
        self.report("pass", MID)
        self.script("publish-approval.sh", "block", NEW)
        self.script("by-hand.sh", ACTION="approve", VERSION=NEW, ANNOUNCE="true")
        self.assertEqual((self.approval()["approved"], self.posts(PUBLIC)), (NEW, []))


if __name__ == "__main__":
    unittest.main()
