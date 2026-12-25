"""The scripts behind medal-update.yml and medal-version.yml, with a git remote of their own and stand-ins for gh and curl."""
import json
import os
import subprocess
import tempfile
import unittest

SCRIPTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "scripts")
OLD, MID, NEW = "2651.1.1", "2652.1.1", "2653.1.1"
RED, AMBER, GREEN, BLUE = 0xE5484D, 0xF5A524, 0x46A758, 0x5865F2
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
        """Each card as (color, title, text)"""
        cards = [p["embeds"][0] for p in map(json.loads, self.lines("posts")) if p["to"] == to]
        return [(c["color"], c["title"], c["description"]) for c in cards]

    OVER = (GREEN, f"Medal {NEW} works on Linux now", "Restart Medal to get it.")

    def report(self, result, version=NEW, **env):
        return self.script("report.sh", RESULT=result, VERSION=version, BROKEN="- one\n- two" if result == "fail" else "", **env)

    # publish-approval.sh

    def test_publish_starts_and_continues_the_branch(self):
        self.assertEqual(self.script("publish-approval.sh", "approve", MID), f"none {MID} -")
        self.assertEqual(self.script("publish-approval.sh", "approve", NEW), f"{MID} {NEW} -")
        self.assertEqual(self.script("publish-approval.sh", "block", NEW), f"{NEW} {MID} -")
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
        self.report("fail")
        self.issues(f"Medal {NEW} breaks medaltv-linux")
        self.report("pass")
        self.assertTrue(any(l.startswith("issue close 1") for l in self.lines("gh")))
        self.assertEqual(self.posts(PUBLIC)[1:], [self.OVER])
        self.report("pass")
        self.assertEqual(len(self.posts(PUBLIC)), 2)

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
        self.assertEqual(private, (RED, f"Medal {NEW} held: 2 problems", "- one\n- two\n\n[Open the run](https://run.test/1)"))
        self.assertEqual(self.posts(PUBLIC), [
            (RED, f"Medal {NEW} is on hold", f"It doesn't work with Medaltv-Linux yet, so you'll stay on Medal {MID} for now.\n"
             "You don't have to do anything: you'll get the new version once it's fixed.")])

    def test_one_problem_is_not_problems(self):
        self.script("report.sh", RESULT="fail", VERSION=NEW, BROKEN="- one")
        self.assertEqual(self.posts(PRIVATE)[0][1], f"Medal {NEW} held: 1 problem")

    def test_a_long_list_keeps_the_link(self):
        self.script("report.sh", RESULT="fail", VERSION=NEW, BROKEN="- one\n" * 2000)
        self.assertTrue(self.posts(PRIVATE)[0][2].endswith("[Open the run](https://run.test/1)"))

    def test_still_failing_updates_the_issue_and_is_not_announced_again(self):
        self.report("pass", MID)
        self.report("fail")
        self.issues("Something else", f"Medal {NEW} breaks medaltv-linux")
        self.report("fail")
        self.assertTrue(any(l.startswith("issue edit 2") for l in self.lines("gh")))
        self.assertEqual((len(self.posts(PRIVATE)), len(self.posts(PUBLIC))), (2, 1))

    def test_a_release_that_breaks_on_the_approved_medal_is_only_private(self):
        self.report("pass")
        self.report("fail")
        self.assertEqual(self.posts(PRIVATE)[0][:2], (RED, f"Users have Medal {NEW}, and our latest releases have 2 problems with it"))
        self.assertEqual(self.posts(PUBLIC), [])

    def test_crash_is_only_private_and_changes_nothing(self):
        self.report("pass", MID)
        self.report("crash")
        self.assertEqual(self.posts(PRIVATE), [(AMBER, f"The check of Medal {NEW} didn't finish",
                         "Nothing changed for users. It's tried again every hour.\n\n[Open the run](https://run.test/1)")])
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
        self.script("discord.sh", PRIVATE, "red", "t" * 500, "@everyone " + "x" * 5000)
        [post] = map(json.loads, self.lines("posts"))
        self.assertEqual(post["allowed_mentions"], {"parse": []})
        self.assertLessEqual(len(post["embeds"][0]["title"]), 256)
        self.assertLessEqual(len(post["embeds"][0]["description"]), 4096)
        self.assertNotIn("flags", post)  # 4 would hide the card

    # by-hand.sh

    def test_block_by_hand_goes_back_and_announces(self):
        self.report("pass", MID)
        self.report("pass")
        self.script("by-hand.sh", ACTION="block", VERSION=NEW, ANNOUNCE="true")
        self.assertEqual(self.approval()["approved"], MID)
        self.assertEqual(self.posts(PUBLIC), [(RED, f"Medal {NEW} has a problem on Linux", f"Restart Medal to go back to Medal {MID}.")])
        self.assertEqual(self.posts(PRIVATE), [(BLUE, f"Medal {NEW} blocked by hand", f"Users now get Medal {MID}.")])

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

    def test_a_newer_version_after_an_announced_block_is_announced(self):
        self.report("pass", OLD)
        self.report("pass", MID)
        self.script("by-hand.sh", ACTION="block", VERSION=MID, ANNOUNCE="true")
        self.report("pass")
        self.assertEqual(self.posts(PUBLIC)[1:], [self.OVER])

    def test_a_newer_version_after_a_quiet_block_is_not_announced(self):
        self.report("pass", OLD)
        self.report("pass", MID)
        self.script("by-hand.sh", ACTION="block", VERSION=MID, ANNOUNCE="false")
        self.report("pass")
        self.assertEqual(self.posts(PUBLIC), [])

    def test_approving_a_held_version_by_hand_is_announced_and_closes_its_issue(self):
        self.report("pass", MID)
        self.report("fail")
        self.issues(f"Medal {NEW} breaks medaltv-linux")
        self.script("by-hand.sh", ACTION="approve", VERSION=NEW, ANNOUNCE="true")
        self.assertEqual(self.posts(PUBLIC)[1:], [self.OVER])
        self.assertTrue(any(l.startswith("issue close 1") for l in self.lines("gh")))

    def test_approving_an_older_version_does_not_end_the_hold(self):
        self.report("pass", MID)
        self.report("fail")
        self.script("by-hand.sh", ACTION="approve", VERSION=OLD, ANNOUNCE="true")
        self.assertEqual(len(self.posts(PUBLIC)), 1)


class CheckMedal(unittest.TestCase):
    """check-medal.sh, with made-up projects whose checks do what the test says"""
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.write("bin/npm", "#!/bin/bash\n")
        os.chmod(f"{self.dir}/bin/npm", 0o755)
        self.write("asar/main.min.js", "")
        self.write("app.asar", "")
        self.write("linux/.github/scripts/medal-patches.js", "")
        self.write("linux/tests/recorder.test.js", "")
        self.write("mod/scripts/check-medal.mjs", "")

    def write(self, name, text):
        os.makedirs(os.path.dirname(f"{self.dir}/{name}"), exist_ok=True)
        with open(f"{self.dir}/{name}", "w") as f:
            f.write(text)

    def check(self, result, broken=""):
        d = self.dir
        p = subprocess.run(["bash", f"{SCRIPTS}/check-medal.sh", f"{d}/linux", f"{d}/mod", f"{d}/app.asar", f"{d}/asar", f"{d}/broken"],
                           env={**os.environ, "PATH": f"{d}/bin:{os.environ['PATH']}"}, capture_output=True, text=True)
        with open(f"{d}/broken") as f:
            self.assertEqual((p.stdout.strip(), f.read().strip()), (result, broken), p.stderr)

    def test_pass(self): self.check("pass")

    def test_broken_patches_fail(self):
        self.write("linux/.github/scripts/medal-patches.js", "console.log('- a')")
        self.write("mod/scripts/check-medal.mjs", "console.log('- b'); process.exitCode = 1")
        self.check("fail", "- **medaltv-linux**: a\n- **MedalMod**: b")

    def test_a_failing_patch_test_fails(self):
        self.write("linux/tests/recorder.test.js", 'require("node:test")("the patches match Medal\'s code", () => { throw new Error() })')
        self.check("fail", "- **medaltv-linux**: every patch still finds its place, but the test's checks on the patched code failed (see the run)")

    def test_a_check_that_cannot_start_is_a_crash(self):
        for name, code in [("mod/scripts/check-medal.mjs", 'import "not-there"'), ("mod/scripts/check-medal.mjs", "process.exit(2)"),
                           ("linux/.github/scripts/medal-patches.js", "throw new Error()")]:
            with self.subTest(code):
                self.setUp()
                self.write(name, code)
                self.check("crash")
        self.setUp()
        os.remove(f"{self.dir}/mod/scripts/check-medal.mjs")
        self.check("crash")


class Workflow(unittest.TestCase):
    def test_a_failed_release_lookup_stops_the_check(self):
        """The "look" step, as GitHub runs it: without a release it would check main instead"""
        with open(os.path.join(SCRIPTS, "..", "workflows", "medal-update.yml")) as f:
            step = f.read().split("id: look")[1].split("run: |\n")[1].split("\n\n")[0]
        step = "\n".join(line[10:] for line in step.splitlines())
        for failing in ("Medaltv-Linux", "MedalMod", "none"):
            with self.subTest(failing), tempfile.TemporaryDirectory() as d:
                stubs = f"""
                    curl() {{ : > "$RUNNER_TEMP/feed.json"; }}
                    python3() {{ echo 1.0.0 file sha; }}
                    gh() {{ case $2 in *{failing}/*) return 1 ;; *) echo v1 ;; esac; }}
                """
                env = {**os.environ, "RUNNER_TEMP": d, "GITHUB_OUTPUT": f"{d}/out", "GITHUB_REPOSITORY": "Dave-Swagten/Medaltv-Linux", "SCRIPTS": "x", "FEED": "x"}
                p = subprocess.run(["bash", "-e", "-c", stubs + step], env=env, cwd=d, stdin=subprocess.DEVNULL, capture_output=True, text=True)
                self.assertEqual((p.returncode == 0, os.path.exists(f"{d}/out")), (failing == "none",) * 2, p.stdout + p.stderr)


if __name__ == "__main__":
    unittest.main()
