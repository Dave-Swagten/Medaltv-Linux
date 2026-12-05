"""Helpers for Medal's Velopack packages, used by install.sh.

  medalpkg.py newest < releases.json    prints "<version> <file name> <sha256>" of the newest full package
  medalpkg.py electron <package>        prints the Electron version Medal is built on
  medalpkg.py resources <package> <dir> extracts lib/app/resources/ into <dir>
  medalpkg.py clipsound <file>          saves Medal's clip sound, from its Windows recorder, as <file>
  medalpkg.py integrity <file>          <file>'s npm-style integrity (sha512-<base64>), to check an npm download

Medal's packages are zips compressed with Zstandard, which unzip cannot read; Python's zipfile can
from 3.14 on.
"""
import base64
import hashlib
import io
import json
import os
import re
import shutil
import sys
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


def open_package(path):
    z = zipfile.ZipFile(path)
    if any(i.compress_type == 93 for i in z.infolist()) and not hasattr(zipfile, "ZIP_ZSTANDARD"):
        sys.exit(f"Medal's package is Zstandard-compressed; this needs Python 3.14 or newer (you have {sys.version.split()[0]})")
    return z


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
        with z.open(info) as src, open(target, "wb") as out:
            shutil.copyfileobj(src, out)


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
    package = zipfile.ZipFile(io.BufferedReader(RemoteFile(newest["downloadUrl"]), buffer_size=1 << 20))
    dll = package.read("Recorder.Shared.dll")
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
    elif cmd == "electron":
        # Electron's own "version" file, which Medal's package keeps
        print(open_package(sys.argv[2]).read("lib/app/version").decode().strip())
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
