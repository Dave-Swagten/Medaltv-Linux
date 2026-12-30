"""Runs install.sh for real, in a folder of its own, with a stand-in curl that serves small made-up packages."""
import base64
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
import urllib.parse
import zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
FILES = "install.sh medalpkg.py loader.js recorder.js portal.js logs.py".split()
FEED = "https://cdn.medal.tv/production/electron"
APPROVED = "https://raw.githubusercontent.com/Dave-Swagten/Medaltv-Linux/medal-approved/approved.json"
OLD, MID, NEW = "2651.1.1", "2652.1.1", "2653.1.1"

CURL = f"""#!{sys.executable}
import os, shutil, sys, urllib.parse
args = sys.argv[1:]
url = next(a for a in args if a.startswith("https://"))
path = os.path.join(os.environ["TEST_SITE"], urllib.parse.quote(url, safe=""))
if not os.path.exists(path): sys.exit(22)
with open(path, "rb") as src:
    # (-w asks where the link leads, which is what's served for it)
    if "-w" in args: shutil.copyfileobj(src, sys.stdout.buffer)
    elif "-o" in args:
        with open(args[args.index("-o") + 1], "wb") as out: shutil.copyfileobj(src, out)
    else: shutil.copyfileobj(src, sys.stdout.buffer)
"""


def zipped(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in files.items():
            info = zipfile.ZipInfo(name)
            info.external_attr = 0o755 << 16
            z.writestr(info, data)
    return buf.getvalue()


def sha256(data):
    return hashlib.sha256(data).hexdigest()


class Install(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.src, self.site, self.bin = (os.path.join(self.dir, d) for d in ("src", "site", "bin"))
        for d in (self.src, self.site, self.bin):
            os.mkdir(d)
        for f in FILES:
            shutil.copy(os.path.join(ROOT, f), self.src)
        self.write(os.path.join(self.bin, "curl"), CURL)
        os.chmod(os.path.join(self.bin, "curl"), 0o755)
        self.env = {**os.environ, "HOME": self.dir, "TEST_SITE": self.site, "PATH": f"{self.bin}:{os.environ['PATH']}",
                    "XDG_DATA_HOME": f"{self.dir}/data", "XDG_CACHE_HOME": f"{self.dir}/cache",
                    "XDG_CONFIG_HOME": f"{self.dir}/config", "MEDALTV_GSR_ASKED": "1"}
        self.data = f"{self.dir}/data/medaltv-linux"
        self.write(f"{self.data}/clip-sound.wav", "x")

        electron = zipped({"electron": "#!/bin/sh\n", "resources/default_app.asar": "x"})
        base = "https://github.com/electron/electron/releases/download/v1.0.0"
        self.serve(f"{base}/electron-v1.0.0-linux-x64.zip", electron)
        self.serve(f"{base}/SHASUMS256.txt", f"{sha256(electron)} *electron-v1.0.0-linux-x64.zip\n")
        tgz = io.BytesIO()
        with tarfile.open(fileobj=tgz, mode="w:gz") as t:
            info = tarfile.TarInfo("package/prebuilds/linux-x64.node")
            info.size = 4
            t.addfile(info, io.BytesIO(b"node"))
        npm = "https://registry.npmjs.org/better-sqlite3"
        self.serve(f"{npm}/-/better-sqlite3-3.0.0.tgz", tgz.getvalue())
        digest = base64.b64encode(hashlib.sha512(tgz.getvalue()).digest()).decode()
        self.serve(f"{npm}/3.0.0", json.dumps({"dist": {"integrity": f"sha512-{digest}"}}))

    def write(self, path, data):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data if isinstance(data, bytes) else data.encode())

    def read(self, name):
        with open(f"{self.data}/{name}") as f:
            return f.read().strip()

    def serve(self, url, data):
        self.write(os.path.join(self.site, urllib.parse.quote(url, safe="")), data)

    def feed(self, *versions):
        assets = []
        for v in versions:
            res = "lib/app/resources"
            data = zipped({"lib/app/version": "1.0.0", f"{res}/app.asar": f"Medal {v}",
                           f"{res}/app.asar.unpacked/lib/sqlite3.exe": "x",
                           f"{res}/app.asar.unpacked/lib/binding/napi-3.0.0-win32-x64/better_sqlite3.node": "x",
                           f"{res}/app.asar.unpacked/src/assets/icon/MedalApp.png": "x"})
            name = f"Medal-{v}-production-full.nupkg"
            self.serve(f"{FEED}/{name}", data)
            assets.append({"Version": v, "Type": "Full", "FileName": name, "SHA256": sha256(data).upper()})
        self.serve(f"{FEED}/releases.production.json", json.dumps({"Assets": assets}))

    def approve(self, version, *blocked):
        if version is None:
            os.remove(os.path.join(self.site, urllib.parse.quote(APPROVED, safe="")))
        else:
            self.serve(APPROVED, json.dumps({"schema": 1, "approved": version, "previous": [], "blocked": list(blocked)}))

    def change_linux_files(self):
        with open(f"{self.src}/portal.js", "a") as f:
            f.write("\n// changed\n")

    def run_it(self, *args, code=0):
        p = subprocess.run(["bash", f"{self.src}/install.sh", *args], env=self.env, stdin=subprocess.DEVNULL,
                           capture_output=True, text=True)
        self.assertEqual(p.returncode, code, p.stdout + p.stderr)
        return p.stdout + p.stderr

    def update(self):
        return self.run_it("--update", "--no-medalmod")

    def medal(self, build="app"):
        """The Medal version a build has"""
        try:
            return self.read(f"{build}/resources/_app.asar").removeprefix("Medal ")
        except FileNotFoundError:
            return None

    def test_new_install_gets_the_approved_version(self):
        self.feed(OLD, MID, NEW)
        self.approve(MID)
        out = self.update()
        self.assertEqual(self.medal(), MID)
        self.assertEqual(self.read("installed").split()[0], MID)
        self.assertIn(f"Medal {NEW} is out; staying on {MID} until it's checked", out)

    def test_a_newly_approved_version_installs_and_keeps_the_one_before(self):
        self.feed(MID, NEW)
        self.approve(MID)
        self.update()
        self.approve(NEW)
        self.assertNotIn("is out", self.update())
        self.assertEqual((self.medal(), self.medal("app.old")), (NEW, MID))

    def test_approval_out_of_reach_changes_nothing(self):
        self.feed(MID, NEW)
        self.approve(MID)
        self.update()
        before = self.read("installed")
        self.approve(None)
        self.update()
        self.assertEqual((self.medal(), self.read("installed")), (MID, before))

    def test_an_install_from_before_the_hold_moves_on(self):
        self.feed(OLD, MID, NEW)
        self.approve(OLD)
        self.update()
        for note in ("package", "installed"):  # these came with the hold
            os.remove(f"{self.data}/app/{note}")
        self.approve(MID)
        self.update()
        self.assertEqual((self.medal(), self.medal("app.old")), (MID, OLD))
        self.run_it("--rollback")
        self.assertEqual(self.medal(), OLD)

    def test_opted_out_gets_the_newest(self):
        self.feed(MID, NEW)
        self.approve(MID)
        self.write(f"{self.data}/no-medal-hold", "")
        self.update()
        self.assertEqual(self.medal(), NEW)

    def test_rebuilds_a_version_the_feed_no_longer_has_from_its_cached_package(self):
        self.feed(MID)
        self.approve(MID)
        self.update()
        self.feed(NEW)
        self.change_linux_files()
        self.update()
        self.assertEqual(self.medal(), MID)
        self.assertIn("// changed", self.read("app/resources/app/portal.js"))

    def test_without_that_package_the_app_stays(self):
        self.feed(MID)
        self.approve(MID)
        self.update()
        shutil.rmtree(f"{self.dir}/cache")
        self.feed(NEW)
        self.change_linux_files()
        self.update()
        self.assertEqual(self.medal(), MID)
        self.assertNotIn("// changed", self.read("app/resources/app/portal.js"))

    def test_a_gone_version_without_a_note_of_its_package_stays(self):
        self.feed(MID)
        self.approve(MID)
        self.update()
        os.remove(f"{self.data}/app/package")
        self.feed(NEW)
        feed = os.path.join(self.site, urllib.parse.quote(f"{FEED}/releases.production.json", safe=""))
        with open(feed) as f:
            data = json.load(f)
        data["Assets"][0]["Notes"] = ""
        self.write(feed, json.dumps(data))
        self.change_linux_files()
        self.assertIn("can't be downloaded anymore", self.update())
        self.assertEqual(self.medal(), MID)

    def test_a_rebuild_of_the_same_version_keeps_the_older_build(self):
        self.feed(MID, NEW)
        self.approve(MID)
        self.update()
        self.approve(NEW)
        self.update()
        self.change_linux_files()
        self.update()
        self.assertIn("// changed", self.read("app/resources/app/portal.js"))
        self.assertEqual((self.medal(), self.medal("app.old")), (NEW, MID))

    def test_waits_to_update_itself_while_medal_runs(self):
        """Its version said the update was in, while Medal (in the tray) kept running the old build."""
        self.feed(NEW)
        self.approve(NEW)
        self.run_it()
        self.write(f"{self.data}/installer/VERSION", "v1.0.0\n")
        repo = "https://github.com/Dave-Swagten/Medaltv-Linux/releases"
        tgz = io.BytesIO()
        with tarfile.open(fileobj=tgz, mode="w:gz") as t:
            for f in FILES:
                with open(os.path.join(ROOT, f), "rb") as src:
                    data = src.read() + (b"// new\n" if f == "recorder.js" else b"")
                info = tarfile.TarInfo(f"medaltv-linux-v9.9.9/{f}")
                info.size = len(data)
                t.addfile(info, io.BytesIO(data))
        self.serve(f"{repo}/latest", f"{repo}/tag/v9.9.9")
        self.serve(f"{repo}/download/v9.9.9/medaltv-linux-v9.9.9.tar.gz", tgz.getvalue())
        self.serve(f"{repo}/download/v9.9.9/SHA256SUMS", f"{sha256(tgz.getvalue())}  medaltv-linux-v9.9.9.tar.gz\n")

        self.src = f"{self.data}/installer"  # as the launcher starts it

        running = subprocess.Popen([f"{self.data}/app/medal", "60"], executable=shutil.which("sleep"))
        try:
            self.update()
        finally:
            running.kill()
            running.wait()
        self.assertEqual(self.read("installer/VERSION"), "v1.0.0")
        self.update()
        self.assertEqual(self.read("installer/VERSION"), "v9.9.9")
        self.assertTrue(self.read("app/resources/app/recorder.js").endswith("// new"))

    def test_rollback(self):
        self.feed(OLD, MID, NEW)
        self.approve(MID)
        self.update()
        before = self.read("installed")
        self.approve(NEW)
        self.update()
        self.assertIn(f"Back on Medal {MID}", self.run_it("--rollback"))
        self.assertEqual((self.medal(), self.medal("app.old")), (MID, None))
        self.assertEqual((self.read("installed"), self.read("skip-medal")), (before, NEW))
        # and it stays there, until there's a newer one
        self.assertNotIn("until it's checked", self.update())
        self.assertEqual(self.medal(), MID)
        self.feed(MID, NEW, "2654.1.1")
        self.approve("2654.1.1")
        self.update()
        self.assertEqual(self.medal(), "2654.1.1")
        self.assertFalse(os.path.exists(f"{self.data}/skip-medal"))

    def test_rollback_without_an_earlier_version(self):
        self.feed(MID)
        self.approve(MID)
        self.update()
        self.assertIn("no earlier", self.run_it("--rollback", code=1))
        self.assertEqual(self.medal(), MID)
        self.assertFalse(os.path.exists(f"{self.data}/skip-medal"))

    def test_rollback_never_returns_to_a_blocked_version(self):
        self.feed(MID, NEW)
        self.approve(MID)
        self.update()
        self.approve(NEW)
        self.update()
        self.approve(MID, NEW)
        self.update()
        self.assertEqual(self.medal(), MID)
        self.run_it("--rollback", code=1)
        self.assertEqual(self.medal(), MID)

    def test_launcher_rolls_back(self):
        self.feed(MID, NEW)
        self.approve(MID)
        self.update()
        self.approve(NEW)
        self.update()
        p = subprocess.run([f"{self.dir}/.local/bin/medaltv", "--rollback"], env=self.env, capture_output=True, text=True)
        self.assertEqual((p.returncode, self.medal()), (0, MID), p.stdout + p.stderr)


if __name__ == "__main__":
    unittest.main()
