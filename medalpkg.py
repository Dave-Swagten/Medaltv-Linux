"""Helpers for Medal's Velopack packages, used by install.sh.

  medalpkg.py newest < releases.json    prints "<version> <file name> <sha256>" of the newest full package
  medalpkg.py electron <package>        prints the Electron version Medal is built on
  medalpkg.py resources <package> <dir> extracts lib/app/resources/ into <dir>

Medal's packages are zips compressed with Zstandard, which unzip cannot read; Python's zipfile can
from 3.14 on.
"""
import json
import os
import shutil
import sys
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
    else:
        sys.exit(f"unknown command {cmd}")
