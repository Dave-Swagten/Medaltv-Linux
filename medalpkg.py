"""Helpers for Medal's Velopack packages, used by install.sh.

  medalpkg.py newest < releases.json    prints "<version> <file name> <sha256>" of the newest full package
  medalpkg.py pick <approved.json> <installed version> <skipped version> <hold|newest> < releases.json
                                        prints the same of the package to install, or "keep" (see pick)
  medalpkg.py electron <package>        prints the Electron version Medal is built on
  medalpkg.py resources <package> <dir> extracts lib/app/resources/ into <dir>
  medalpkg.py clipsound <file>          saves Medal's clip sound, from its Windows recorder, as <file>
  medalpkg.py integrity <file>          <file>'s npm-style integrity (sha512-<base64>), to check an npm download

Medal's packages are zips compressed with Zstandard, which unzip cannot read. Python's zipfile can from 3.14 on;
older Pythons hand each file's compressed bytes to the zstandard module or the zstd command instead.
"""
import base64
import hashlib
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import urllib.request
import zipfile


def version_key(version):
    # "2648.673.1" or "2648.673.1-beta.2": compare the numeric part
    return tuple(int(p) for p in version.split("-")[0].split("."))


def newest_full(feed):
    full = [a for a in feed["Assets"] if a.get("Type") == "Full"]
    if not full:
        raise ValueError("the feed lists no full packages")
    return max(full, key=lambda a: version_key(a["Version"]))


VERSION = re.compile(r"\d+\.\d+\.\d+(-[\w.]+)?")


def is_version(v):
    return isinstance(v, str) and bool(VERSION.fullmatch(v))


def read_approval(path):
    """approved.json, which Medal versions passed our checks (.github/workflows/medal-update.yml), or None when it
    couldn't be downloaded or isn't one"""
    try:
        with open(path, encoding="utf-8") as f:
            a = json.load(f)
    except (OSError, ValueError):
        return None
    ok = isinstance(a, dict) and is_version(a.get("approved")) and isinstance(a.get("blocked"), list)
    return a if ok else None


def pick(feed, approval, installed="", skip="", newest=False):
    """The package of the Medal version to install: the approved one (or the newest, for those who opted out), when
    it's newer than the installed one, or that one is blocked. `skip` is the version the user rolled back from.
    Without an approval the installed version stays; a new install then gets the newest.
    None: the installed version stays, but the feed doesn't have it anymore."""
    blocked = approval["blocked"] if approval else []
    full = {a["Version"]: a for a in feed["Assets"] if a.get("Type") == "Full"}
    allowed = {v: a for v, a in full.items() if v not in blocked}
    best = newest_full({"Assets": list(allowed.values())})
    target = best if newest else allowed.get(approval["approved"]) if approval else None
    if not is_version(installed):
        return target or best
    if target and target["Version"] != skip and (
            installed in blocked or version_key(target["Version"]) > version_key(installed)):
        return target
    return full.get(installed)


ZSTANDARD = 93  # a zip's compression method number for Zstandard
NATIVE_ZSTD = hasattr(zipfile, "ZIP_ZSTANDARD") and not os.environ.get("MEDALPKG_NO_NATIVE_ZSTD")


def zstd_decompressor():
    """A function that copies Zstandard data from one file to another, without Python 3.14's zipfile"""
    try:
        import zstandard
        return lambda src, out: zstandard.ZstdDecompressor().copy_stream(src, out)
    except ImportError:
        pass
    if shutil.which("zstd"):
        def run(src, out):
            p = subprocess.Popen(["zstd", "-dc", "-q"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            def feed():
                try: shutil.copyfileobj(src, p.stdin)
                finally: p.stdin.close()
            feeder = threading.Thread(target=feed)
            feeder.start()
            shutil.copyfileobj(p.stdout, out)
            feeder.join()
            if p.wait():
                raise ValueError("zstd could not decompress Medal's package")
        return run
    sys.exit("Medal's package is Zstandard-compressed: this needs Python 3.14 or newer, "
             "or the zstd command (package: zstd)")


def open_package(path):
    z = zipfile.ZipFile(path)
    if not NATIVE_ZSTD and any(i.compress_type == ZSTANDARD for i in z.infolist()):
        z.zstd = zstd_decompressor()
    return z


class Limited(io.RawIOBase):
    """The next `size` bytes of a file"""
    def __init__(self, f, size):
        self.f, self.left = f, size
    def readable(self): return True
    def readinto(self, b):
        n = self.f.readinto(memoryview(b)[:min(len(b), self.left)]) if self.left else 0
        self.left -= n
        return n


def copy_member(z, info, out):
    """Writes a file of the package to `out`, decompressing it"""
    if info.compress_type != ZSTANDARD or NATIVE_ZSTD:
        with z.open(info) as src:
            shutil.copyfileobj(src, out)
        return
    # the file's compressed bytes follow its local header (30 bytes, its name, an extra field)
    f = z.fp
    f.seek(info.header_offset)
    header = f.read(30)
    if header[:4] != b"PK\x03\x04":
        raise ValueError(f"bad zip header for {info.filename}")
    name_len, extra_len = struct.unpack("<HH", header[26:30])
    f.seek(info.header_offset + 30 + name_len + extra_len)
    z.zstd(io.BufferedReader(Limited(f, info.compress_size)), out)


def read_member(z, name):
    out = io.BytesIO()
    copy_member(z, z.getinfo(name), out)
    return out.getvalue()


def extract_resources(z, dest):
    prefix = "lib/app/resources/"
    for info in z.infolist():
        name = info.filename.replace("\\", "/")
        if not name.startswith(prefix) or name.endswith("/"):
            continue
        rel = os.path.normpath(name[len(prefix):])
        if rel.startswith("..") or os.path.isabs(rel):
            raise ValueError(f"unsafe path in package: {name}")
        target = os.path.join(dest, rel)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "wb") as out:
            copy_member(z, info, out)


RECORDER = "https://cdn.medal.tv/production/recorder/version.json"


class RemoteFile(io.RawIOBase):
    """A file on a web server, read with HTTP range requests (to take one file out of a big zip)"""

    def __init__(self, url):
        self.url, self.pos = url, 0
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=30) as r:
            self.size = int(r.headers["Content-Length"])

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos

    def seek(self, offset, whence=0):
        self.pos = offset if whence == 0 else self.pos + offset if whence == 1 else self.size + offset
        return self.pos

    def readinto(self, b):
        if self.pos >= self.size or not len(b):
            return 0
        end = min(self.pos + len(b), self.size) - 1
        req = urllib.request.Request(self.url, headers={"Range": f"bytes={self.pos}-{end}"})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
        b[:len(data)] = data
        self.pos += len(data)
        return len(data)


def clip_sound():
    """Medal's clip sound. On Windows its recorder plays it; it's a resource of the recorder's Recorder.Shared.dll,
    so only that file is read from the recorder's 130 MB zip."""
    with urllib.request.urlopen(RECORDER, timeout=30) as r:
        versions = json.load(r)
    newest = max(versions, key=lambda v: version_key(v["semver"]))
    package = open_package(io.BufferedReader(RemoteFile(newest["downloadUrl"]), buffer_size=1 << 20))
    dll = read_member(package, "Recorder.Shared.dll")
    # .NET keeps the resources in name order, each a 4-byte length and the data
    names = sorted(set(re.findall(rb"Recorder\.Shared\.Sound\.Assets\.(\w+)\.wav", dll)))
    sounds = [m.start() for m in re.finditer(rb"RIFF....WAVE", dll, re.S)]
    if b"ClipEffect" not in names or len(names) != len(sounds):
        raise SystemExit("Medal's recorder changed; its clip sound wasn't found")
    at = sounds[names.index(b"ClipEffect")]
    size = int.from_bytes(dll[at + 4:at + 8], "little") + 8
    if int.from_bytes(dll[at - 4:at], "little") != size:
        raise SystemExit("Medal's recorder changed; its clip sound wasn't found")
    return dll[at:at + size]


def integrity(path):
    """A file's SHA-512 as npm gives it for each package (its dist.integrity)"""
    digest = hashlib.sha512()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    return "sha512-" + base64.b64encode(digest.digest()).decode()


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "newest":
        a = newest_full(json.load(sys.stdin))
        print(a["Version"], a["FileName"], a["SHA256"].lower())
    elif cmd == "pick":
        path, installed, skip, mode = sys.argv[2:6]
        a = pick(json.load(sys.stdin), read_approval(path), installed, skip, mode == "newest")
        print(f"{a['Version']} {a['FileName']} {a['SHA256'].lower()}" if a else "keep")
    elif cmd == "electron":
        # Electron's own "version" file, which Medal's package keeps
        print(read_member(open_package(sys.argv[2]), "lib/app/version").decode().strip())
    elif cmd == "resources":
        extract_resources(open_package(sys.argv[2]), sys.argv[3])
    elif cmd == "integrity":
        print(integrity(sys.argv[2]))
    elif cmd == "clipsound":
        sound = clip_sound()
        with open(sys.argv[2] + ".part", "wb") as f:
            f.write(sound)
        os.replace(sys.argv[2] + ".part", sys.argv[2])
    else:
        sys.exit(f"unknown command {cmd}")
