import io
import os
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import medalpkg  # noqa: E402
from medalpkg import extract_resources, integrity, newest_full  # noqa: E402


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
