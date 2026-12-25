import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import medalpkg  # noqa: E402
from medalpkg import extract_resources, integrity, newest_full, pick  # noqa: E402


def asset(version, kind="Full"):
    return {"Version": version, "Type": kind, "FileName": f"Medal-{version}-production-{kind.lower()}.nupkg", "SHA256": "AB"}


def package(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    buf.seek(0)
    return zipfile.ZipFile(buf)


class NewestFull(unittest.TestCase):
    def test_picks_highest_version_numerically_and_skips_deltas(self):
        feed = {"Assets": [asset("2648.669.1"), asset("2648.700.1", "Delta"), asset("2648.673.1"), asset("999.999.9")]}
        self.assertEqual(newest_full(feed)["Version"], "2648.673.1")

    def test_ignores_prerelease_suffix(self):
        feed = {"Assets": [asset("2648.673.1"), asset("2648.674.1-beta.1")]}
        self.assertEqual(newest_full(feed)["Version"], "2648.674.1-beta.1")

    def test_empty_feed_fails(self):
        with self.assertRaises(ValueError):
            newest_full({"Assets": [asset("1.0.0", "Delta")]})


OLD, MID, NEW = "2651.1.1", "2652.1.1", "2653.1.1"
FEED = {"Assets": [asset(NEW), asset(OLD), asset(MID), asset("2654.1.1", "Delta")]}


def approval(approved=None, *blocked):
    return {"schema": 1, "approved": approved, "previous": [], "blocked": list(blocked)}


class Pick(unittest.TestCase):
    """Which Medal version install.sh installs"""
    def check(self, expected, approval, installed="", skip="", newest=False):
        got = pick(FEED, approval, installed, skip, newest)
        self.assertEqual(got and got["Version"], expected)

    def test_approved_rather_than_newest(self): self.check(MID, approval(MID), OLD)
    def test_new_install_gets_approved(self): self.check(MID, approval(MID))
    def test_new_install_without_approval_gets_newest(self): self.check(NEW, None)
    def test_without_approval_stays(self): self.check(OLD, None, OLD)
    def test_newer_than_approved_stays(self): self.check(NEW, approval(MID), NEW)
    def test_blocked_goes_back_to_approved(self): self.check(MID, approval(MID, NEW), NEW)
    def test_rolled_back_stays(self): self.check(MID, approval(NEW), MID, skip=NEW)
    def test_newer_than_the_skipped_one_installs(self): self.check(NEW, approval(NEW), OLD, skip=MID)
    def test_approved_gone_from_the_feed_stays(self): self.check(MID, approval("2650.1.1"), MID)
    def test_installed_gone_from_the_feed_is_kept(self): self.check(None, None, "2640.1.1")
    def test_new_install_never_gets_a_blocked_one(self): self.check(MID, approval(None, NEW))
    def test_opted_out_gets_newest(self): self.check(NEW, approval(MID), MID, newest=True)
    def test_opted_out_and_rolled_back_stays(self): self.check(MID, approval(MID), MID, skip=NEW, newest=True)
    def test_opted_out_never_gets_a_blocked_one(self): self.check(MID, approval(MID, NEW), OLD, newest=True)
    def test_a_damaged_installed_version_counts_as_none(self): self.check(MID, approval(MID), "oops")

    def command(self, content, *args):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "approved.json")
            if content is not None:
                with open(path, "w") as f:
                    f.write(content)
            return subprocess.run([sys.executable, medalpkg.__file__, "pick", path, *args], input=json.dumps(FEED),
                                  capture_output=True, text=True, check=True).stdout.strip()

    def test_command(self):
        self.assertEqual(self.command(json.dumps(approval(MID)), "", "", "hold"), f"{MID} Medal-{MID}-production-full.nupkg ab")
        self.assertEqual(self.command(json.dumps(approval(MID)), "", "", "newest").split()[0], NEW)
        self.assertEqual(self.command(None, "2640.1.1", "", "hold"), "keep")

    def test_command_ignores_a_broken_approval(self):
        for content in [None, "<html>", "[]", '{"approved": 5}', '{"approved": "2652.1.1", "blocked": 5}']:
            with self.subTest(content):
                self.assertEqual(self.command(content, "", "", "hold").split()[0], NEW)


class ExtractResources(unittest.TestCase):
    def test_extracts_only_resources_without_prefix(self):
        z = package({"lib/app/Medal.exe": b"x", "lib/app/resources/app.asar": b"asar",
                     "lib/app/resources/app.asar.unpacked/lib/a.node": b"node"})
        with tempfile.TemporaryDirectory() as d:
            extract_resources(z, d)
            self.assertEqual(sorted(os.listdir(d)), ["app.asar", "app.asar.unpacked"])
            with open(os.path.join(d, "app.asar.unpacked", "lib", "a.node"), "rb") as f:
                self.assertEqual(f.read(), b"node")

    def test_rejects_paths_escaping_the_folder(self):
        z = package({"lib/app/resources/../../../evil": b"x"})
        with tempfile.TemporaryDirectory() as d, self.assertRaises(ValueError):
            extract_resources(z, d)


class Integrity(unittest.TestCase):
    def test_matches_npm(self):
        # npm's integrity for a file holding "hello\n"
        with tempfile.NamedTemporaryFile() as f:
            f.write(b"hello\n")
            f.flush()
            self.assertEqual(integrity(f.name), "sha512-58IrmUxZ2c8rSOVJseJGZmNgRZMNPafBrLKZ0cO3+TH5Sq5B7dosKyB6NuEPi8uNRSI+VIePWzFufOO2vAGWKQ==")



@unittest.skipUnless(hasattr(zipfile, "ZIP_ZSTANDARD") and medalpkg.shutil.which("zstd"), "needs Python 3.14 to write the test zip, and zstd")
class ZstandardFallback(unittest.TestCase):
    """Medal's packages are Zstandard zips; older Pythons decompress them with the zstd command"""
    def test_reads_zstandard_files_without_python_3_14(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_ZSTANDARD) as z:
            z.writestr("lib/app/version", "44.9.3\n")
            z.writestr("lib/app/resources/app.asar", os.urandom(1 << 16) * 4)
        native, medalpkg.NATIVE_ZSTD = medalpkg.NATIVE_ZSTD, False
        try:
            z = medalpkg.open_package(io.BytesIO(buf.getvalue()))
            self.assertEqual(medalpkg.read_member(z, "lib/app/version"), b"44.9.3\n")
            with tempfile.TemporaryDirectory() as d:
                medalpkg.extract_resources(z, d)
                with open(os.path.join(d, "app.asar"), "rb") as f:
                    self.assertEqual(f.read(), zipfile.ZipFile(buf).read("lib/app/resources/app.asar"))
        finally:
            medalpkg.NATIVE_ZSTD = native


if __name__ == "__main__":
    unittest.main()
