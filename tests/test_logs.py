import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import logs  # noqa: E402

ME = logs.Redactor(home="/home/dave", user="dave", names=["Dave Example"], host="dave-tower")


class Redact(unittest.TestCase):
    def check(self, text, expected):
        self.assertEqual(ME(text), expected)

    def test_home_user_and_computer(self):
        self.check("saved to /home/dave/Videos/Medal/x.mp4", "saved to ~/Videos/Medal/x.mp4")
        self.check("/run/media/dave/Clips and /home/anna/x", "/run/media/<user>/Clips and /home/<user>/x")
        self.check("hello Dave, on DAVE-TOWER", "hello <user>, on <computer>")
        self.check("by Dave Example", "by <user>")
        self.check(r"C:\Users\Dave\AppData", r"C:\Users\<user>\AppData")
        # part of another word isn't the name
        self.check("davenport", "davenport")

    def test_names_that_are_ordinary_words_stay(self):
        r = logs.Redactor(home="/home/medal", user="medal", names=[], host="fedora")
        self.assertEqual(r("[medal-linux] recorder: /home/medal/x on Fedora"), "[medal-linux] recorder: ~/x on Fedora")

    def test_accounts_and_secrets(self):
        self.check("mail a.b+c@example.co.uk now", "mail <email> now")
        self.check("GET https://medal.tv/api/x?auth=abc&u=1#frag failed", "GET https://medal.tv/api/x?<removed> failed")
        self.check("Authorization: Bearer abc.def-123", "Authorization: <removed>")
        self.check('{"token":"abc","userId":12345,"displayName":"Big D","fps":60}',
                   '{"token":"<removed>","userId":"<removed>","displayName":"<removed>","fps":60}')
        self.check("userId=12345 fps=60", "userId=<removed> fps=60")
        self.check("https://medal.tv/users/12345/clips", "https://medal.tv/users/<id>/clips")
        self.check("jwt eyJhbGciOi.eyJzdWIiOi.c2ln-_x end", "jwt <removed> end")
        self.check("id 123e4567-e89b-12d3-a456-426614174000", "id <id>")
        self.check("webhook https://discord.com/api/webhooks/123/abc-DEF", "webhook https://discord.com/api/webhooks/<removed>")

    def test_addresses(self):
        self.check("from 192.168.1.20:8080 to 127.0.0.1:9000", "from <ip>:8080 to 127.0.0.1:9000")
        self.check("via 2001:db8::ff00:42:8329 at 14:02:33", "via <ip> at 14:02:33")
        self.check("bluez_output.AA_BB_CC_DD_EE_FF.1", "bluez_output.<device>.1")
        self.check("version 2652.761.1 and 140.0.7339.41", "version 2652.761.1 and 140.0.7339.41")

    def test_window_titles(self):
        p = "[medal-linux] recorder: "
        self.check(p + 'recording window "My "secret" chat - Discord" (discord) for Rust', p + 'recording window "<title>" (discord) for Rust')
        self.check(p + 'Rust\'s window is "bank"', p + 'Rust\'s window is "<title>"')
        self.check(p + '"bank" isn\'t Rust; picking again', p + '"<title>" isn\'t Rust; picking again')
        self.check(p + 'waiting for Rust\'s window "bank"', p + 'waiting for Rust\'s window "<title>"')
        # a game's name is needed to help
        self.check(p + "game started: Rust (steam:252490, Medal abc)", p + "game started: Rust (steam:252490, Medal abc)")


RUN = """Installing Medal 1.2.3, MedalMod v1
(~/.local/bin is not on your PATH; add it)
######## 40%\r################ 100%
curl: (6) Could not resolve host: cdn.medal.tv
[medal-linux] Starting Medal
\x1b[31m[medal-linux] recorder: gsr: gsr error: no encoder\x1b[0m
[12/25 02:00:00][electron 38.0.0][release/1/2] [Main] [INFO] signed in as Big D
[medal-linux] recorder: could not start Error: boom
    at start (/home/dave/x.js:1:2)
[MedalMod] NoTelemetry blocked https://a.b/c
[4242:1225/140233.123456:ERROR:gpu_process_host.cc(990)] GPU process exited
[4242:1225/140233.123456:INFO:CONSOLE(1)] "my private message"
[medal-linux] recorder: gpu-screen-recorder stopped (1); restarting in 5 s
[medal-linux] recorder: gpu-screen-recorder stopped (1); restarting in 5 s
some line of Medal's
/home/dave/app/medal: error while loading shared libraries: libnss3.so: cannot open shared object file
"""


class Filter(unittest.TestCase):
    def setUp(self):
        self.lines, self.left_out = logs.useful_lines(RUN, ME)

    def test_keeps_the_installers_and_our_own_lines(self):
        text = "\n".join(self.lines)
        self.assertIn("Installing Medal 1.2.3", text)
        self.assertIn("curl: (6) Could not resolve host", text)
        self.assertIn("gsr error: no encoder", text)
        self.assertIn("    at start (~/x.js:1:2)", text)
        self.assertIn("[ERROR:gpu_process_host.cc(990)] GPU process exited", text)
        self.assertIn("error while loading shared libraries: libnss3.so", text)
        self.assertNotIn("\x1b", text)
        self.assertNotIn("#####", text)

    def test_leaves_out_medals_own_lines_and_says_so(self):
        text = "\n".join(self.lines)
        for private in ("Big D", "private message", "some line of Medal's", "NoTelemetry"):
            self.assertNotIn(private, text)
        self.assertEqual(self.left_out, 3)

    def test_repeated_lines_are_counted(self):
        self.assertIn("[medal-linux] recorder: gpu-screen-recorder stopped (1); restarting in 5 s  (2 times)", self.lines)

    def test_problems(self):
        found = logs.problems([self.lines, self.lines])
        self.assertIn("recorder: gpu-screen-recorder stopped (1); restarting in 5 s  (4 times)", found)
        self.assertTrue(any("libnss3" in p for p in found))
        self.assertFalse(any("Starting Medal" in p or "PATH" in p for p in found))

    def test_problems_that_may_be_solved_come_last(self):
        self.assertEqual(logs.problems([["[medal-linux] a failed"], ["[medal-linux] b failed  (9 times)", "[medal-linux] a failed"]]),
                         ["a failed  (2 times)", "b failed  (9 times)  [last run only]"])

    def test_a_long_run_keeps_its_start_and_end(self):
        lines = logs.shorten([f"line {i}" for i in range(5000)])
        self.assertLess(len(lines), 500)
        self.assertEqual((lines[0], lines[-1]), ("line 0", "line 4999"))
        self.assertTrue(any("lines left out" in x for x in lines))


class Report(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data, self.config = os.path.join(tmp.name, "data"), os.path.join(tmp.name, "config")
        os.makedirs(os.path.join(self.data, "logs"))
        os.makedirs(os.path.join(self.config, "Medal", ".logs"))
        for name, text in (("20261225-100000-1.log", "[medal-linux] oldest\n"), ("20261225-110000-2.log", "[medal-linux] before\n"),
                           ("20261225-120000-3.log", RUN)):
            with open(os.path.join(self.data, "logs", name), "w") as f:
                f.write(text)

    def write_errors(self, entries):
        with open(os.path.join(self.config, "Medal", ".logs", "main-error.log"), "w") as f:
            f.write("\n\nNEW LOGS STARTING Fri Dec 25 2026 production/1.2.3\n\n" + "".join(e + "\n" for e in entries))

    def report(self, **kw):
        return logs.report(self.data, self.config, ME, system=[("System", "Test OS")], **kw)

    def test_has_this_run_and_the_one_before(self):
        text = self.report(current=os.path.join(self.data, "logs", "20261225-120000-3.log"))
        this, last = text.index("THIS RUN"), text.index("LAST RUN")
        self.assertLess(this, last)
        self.assertLess(this, text.index("no encoder", this))
        self.assertLess(last, text.index("[medal-linux] before"))
        self.assertNotIn("oldest", text)
        self.assertIn("Test OS", text)

    def test_medals_recent_errors_without_personal_data(self):
        def error(days, message):
            return f"[{datetime.now() - timedelta(days=days):%m-%d %H:%M:%S}.200] [Main] [ERROR] {message}"
        self.write_errors([
            error(30, "long ago"), error(0, "login failed for dave@example.com"), "", "NEW LOGS STARTING Fri Dec 25 2026",
            error(0, "login failed for dave@example.com"), error(0, "boom\n    at x (/home/dave/x.js:1)"),
        ])
        text = self.report()
        self.assertIn("login failed for <email>  (2 times)", text)
        self.assertIn("boom | at x (~/x.js:1)", text)
        self.assertNotIn("long ago", text)
        self.assertNotIn("NEW LOGS", text)

    def test_medalmods_section(self):
        self.assertIn("Plugins on   AdBlock", self.report(medalmod=["Plugins on   AdBlock", "path /home/dave/x"]))
        self.assertIn("path ~/x", self.report(medalmod=["path /home/dave/x"]))

    def test_nothing_saved_yet(self):
        with tempfile.TemporaryDirectory() as empty:
            text = logs.report(empty, empty, ME, system=[])
        self.assertIn("Nothing saved yet", text)


if __name__ == "__main__":
    unittest.main()
