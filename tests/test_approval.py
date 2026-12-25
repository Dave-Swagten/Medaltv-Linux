import json
import os
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "scripts")
sys.path.insert(0, SCRIPTS)
from approval import approve, block  # noqa: E402


def state(approved, previous=(), blocked=()):
    return {"schema": 1, "approved": approved, "previous": list(previous), "blocked": list(blocked)}


class Approve(unittest.TestCase):
    def test_first(self):
        self.assertEqual(approve(state(None), "2.0.0"), state("2.0.0"))

    def test_remembers_the_last_five(self):
        self.assertEqual(approve(state("6.0.0", ["5.0.0", "4.0.0", "3.0.0", "2.0.0", "1.0.0"]), "7.0.0"),
                         state("7.0.0", ["6.0.0", "5.0.0", "4.0.0", "3.0.0", "2.0.0"]))

    def test_again_changes_nothing(self):
        self.assertEqual(approve(state("2.0.0", ["1.0.0"]), "2.0.0"), state("2.0.0", ["1.0.0"]))

    def test_a_passing_check_does_not_unblock(self):
        self.assertEqual(approve(state("1.0.0", blocked=["2.0.0"]), "2.0.0"), state("1.0.0", blocked=["2.0.0"]))

    def test_by_hand_unblocks(self):
        self.assertEqual(approve(state("1.0.0", blocked=["2.0.0"]), "2.0.0", by_hand=True), state("2.0.0", ["1.0.0"]))

    def test_an_earlier_one_by_hand_is_listed_once(self):
        self.assertEqual(approve(state("2.0.0", ["1.0.0"]), "1.0.0", by_hand=True), state("1.0.0", ["2.0.0"]))


class Block(unittest.TestCase):
    def test_the_approved_one_goes_back(self):
        self.assertEqual(block(state("2.0.0", ["1.0.0"]), "2.0.0"), state("1.0.0", blocked=["2.0.0"]))

    def test_another_one_is_only_listed(self):
        self.assertEqual(block(state("2.0.0", ["1.0.0"]), "3.0.0"), state("2.0.0", ["1.0.0"], ["3.0.0"]))

    def test_an_earlier_one_is_not_gone_back_to(self):
        self.assertEqual(block(state("2.0.0", ["1.0.0"]), "1.0.0"), state("2.0.0", [], ["1.0.0"]))

    def test_twice_lists_it_once(self):
        self.assertEqual(block(state("2.0.0", blocked=["3.0.0"]), "3.0.0"), state("2.0.0", blocked=["3.0.0"]))

    def test_nothing_to_go_back_to(self):
        with self.assertRaises(ValueError):
            block(state("2.0.0"), "2.0.0")


class Command(unittest.TestCase):
    def run_it(self, *args):
        return subprocess.run([sys.executable, os.path.join(SCRIPTS, "approval.py"), *args], capture_output=True, text=True)

    def test_creates_and_updates_the_file(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "approved.json")
            for args in [("approve", "1.0.0"), ("approve", "2.0.0"), ("block", "2.0.0"), ("approve", "2.0.0")]:
                self.assertEqual(self.run_it(*args, path).returncode, 0)
            with open(path) as f:
                self.assertEqual(json.load(f), state("1.0.0", blocked=["2.0.0"]))
            self.assertEqual(self.run_it("approve-by-hand", "2.0.0", path).returncode, 0)
            with open(path) as f:
                self.assertEqual(json.load(f), state("2.0.0", ["1.0.0"]))

    def test_a_bad_version_fails_and_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "approved.json")
            for version in ["", "2.0", "2.0.0\n", "$(id)", "2.0.0-beta.1"]:
                self.assertNotEqual(self.run_it("approve", version, path).returncode, 0)
            self.assertFalse(os.path.exists(path))


if __name__ == "__main__":
    unittest.main()
