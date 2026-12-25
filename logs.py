"""One readable file with what's needed to help someone with Medal on Linux, without their personal data.

  medaltv --logs            saves it in your Downloads folder and says where
  medaltv --logs --stdout   prints it instead; the Share logs buttons (Medal's Help & Support, MedalMod) use this,
                            with --medalmod to read MedalMod's part, a JSON list of lines, from stdin

The launcher keeps what each run prints (the last few) in ~/.local/share/medaltv-linux/logs. From those, the report
only takes lines known to be useful: the installer's, medaltv-linux's, gpu-screen-recorder's, MedalMod's and crashes.
Medal's own lines are left out, but for the errors it logged in the last days. All of it goes through Redactor.
Python only, no packages, so it also works when Medal doesn't start.
"""
import getpass
import ipaddress
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
from datetime import datetime, timedelta

DISCORD = "https://discord.gg/mXCenfP9kk"
GSR_FLATPAK = "com.dec05eba.gpu_screen_recorder"
WIDTH = 78

# --- personal data ---

# user and computer names that say nothing about anyone, and would blank out half the report
COMMON = {"user", "root", "admin", "home", "linux", "medal", "medaltv", "medalmod", "game", "games", "gamer", "steam", "deck",
          "steamdeck", "desktop", "laptop", "computer", "localhost", "arch", "archlinux", "cachyos", "endeavouros", "manjaro",
          "fedora", "ubuntu", "debian", "mint", "linuxmint", "bazzite", "nobara", "nixos", "opensuse", "pop-os", "garuda", "pc"}
# keys whose value is an account's or a secret, in JSON ("userId":1), code (userId: 1) and settings (user_id=1)
PRIVATE_KEYS = (r"[\w-]*(?:token|password|passwd|secret|cookie|authorization|api[_-]?key|session[_-]?id|user[_-]?id|user[_-]?name"
                r"|display[_-]?name|nick[_-]?name|real[_-]?name|e-?mail|ip[_-]?address)")


def _private_value(m):
    quote, value = m["q"], m["value"]
    if value.strip("\\\"'").lower() in ("", "null", "undefined", "none", "true", "false"):
        return m[0]
    end = re.match(r"\\*[\"']", value)
    end = end[0] if end else quote  # a number in JSON gets quotes, so it stays JSON
    return f"{quote}{m['key']}{quote}{m['sep']}{end}<removed>{end}"


def _address(m):
    try:
        ip = ipaddress.ip_address(m[0])
    except ValueError:
        return m[0]
    return m[0] if ip.is_loopback or ip.is_unspecified else "<ip>"


RULES = [
    (re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]"), ""),
    # window titles, which can be anything that was open (recorder.js's lines about the game's window)
    (re.compile(r"((?:recording window|'s window(?: is)?) )\".*\""), r'\1"<title>"'),
    (re.compile(r"(recorder: )\".*\"( isn't | didn't open)"), r'\1"<title>"\2'),
    (re.compile(r"(/api/webhooks/)[^\s\"']+"), r"\1<removed>"),
    # what follows ? or # in a link
    (re.compile(r"(\b[a-z][a-z0-9+.-]*://[^\s\"'<>?#]+)[?#][^\s\"'<>)]*", re.I), r"\1?<removed>"),
    (re.compile(r"\b(://)[^/\s@]+@"), r"\1<removed>@"),
    (re.compile(r"\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?"), "<removed>"),
    (re.compile(r"(?P<q>\\*[\"']?)\b(?P<key>" + PRIVATE_KEYS + r")(?P=q)(?P<sep>\s*[:=]\s*)"
                r"(?P<value>\\+\".*?\\+\"|\"(?:[^\"\\]|\\.)*\"|'(?:[^'\\]|\\.)*'|(?:Bearer|Basic)\s+\S+|[^\s,;&}\]\"']+)", re.I), _private_value),
    (re.compile(r"\b(Bearer|Basic) [\w.~+/=-]{8,}"), r"\1 <removed>"),
    (re.compile(r"[\w.+%-]+@[\w-]+(?:\.[\w-]+)+"), "<email>"),
    (re.compile(r"(medal\.tv/(?:u|users?)/)[^/\s\"'?]+", re.I), r"\1<id>"),
    (re.compile(r"(/users?/)\d+"), r"\1<id>"),
    # Bluetooth and network devices' addresses
    (re.compile(r"(?<![0-9A-Fa-f])[0-9A-Fa-f]{2}(?:([:_-])[0-9A-Fa-f]{2})(?:\1[0-9A-Fa-f]{2}){4}(?![0-9A-Fa-f])"), "<device>"),
    (re.compile(r"(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w.]*\d)"), _address),
    (re.compile(r"(?<![\w:])[0-9A-Fa-f:]*:[0-9A-Fa-f]*:[0-9A-Fa-f:.]*[0-9A-Fa-f](?![\w:])"), _address),
    # long ids and keys (with a digit in them, unlike long names), and Discord's ids
    (re.compile(r"(?<![\w-])(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{32,}(?![\w-])"), "<id>"),
    (re.compile(r"(?<!\d)\d{17,20}(?!\d)"), "<id>"),
]


class Redactor:
    """Takes personal data out of a text: Redactor()(text)"""

    def __init__(self, home=None, user=None, names=None, host=None):
        home = home or os.path.expanduser("~")
        self.paths = [(re.compile(re.escape(h) + r"(?![\w.-])"), "~") for h in sorted({home, os.path.realpath(home)}, key=len, reverse=True) if h != "/"]
        self.paths += [
            (re.compile(r"(/(?:home|run/media|media|Users)/)(?!<)[^/\s\"':]+"), r"\1<user>"),
            (re.compile(r"([A-Za-z]:\\+Users\\+)(?!<)[^\\\s\"':]+"), r"\1<user>"),
        ]
        self.words = []
        words = [*((n, "<user>") for n in (names if names is not None else [_full_name()])), (user or _user(), "<user>"), (host or socket.gethostname(), "<computer>")]
        # the longest first: a computer is often named after its user
        for word, put in sorted(words, key=lambda w: -len(w[0])):
            if word and len(word) > 2 and word.lower() not in COMMON:
                self.words.append((re.compile(r"(?<![\w])" + re.escape(word) + r"(?![\w])", re.I), put))

    def __call__(self, text):
        for find, put in self.paths + RULES + self.words:
            text = find.sub(put, text)
        return text


def _user():
    try:
        return getpass.getuser()
    except Exception:
        return ""


def _full_name():
    try:
        import pwd
        return pwd.getpwuid(os.getuid()).pw_gecos.split(",")[0]
    except Exception:
        return ""


# --- the saved runs ---

OURS = re.compile(r"^\[(medal-linux|MedalMod)\]|^medaltv: ")
NOISE = re.compile(r"^\[MedalMod\] NoTelemetry blocked|^[#=O\-\s\d.,%]*$")
# Chromium's errors, and what the system says when Medal can't start or crashes
CRASH = re.compile(r"^\[\d+:\d+/[\d.]+:(ERROR|FATAL):(?!CONSOLE)|error while loading shared libraries|cannot open shared object|symbol lookup error"
                   r"|version `\w+_[\d.]+' not found|segmentation fault|core dumped|trace/breakpoint trap|illegal instruction"
                   r"|A JavaScript error occurred in the main process|^Uncaught |^(libva|MESA|amdgpu|NVRM|vulkan)\b", re.I)
PROBLEM = re.compile(r"\b(errors?|fail(ed|s|ure)?|(could|did|can|is|are|was|does)(n't| not)|can't|cannot|unable|warning|stopped \(|no window picked"
                     r"|denied|crash(ed)?|fatal|uncaught|threw|had no effect|Medal changed|segmentation fault)\b|stopped \(", re.I)
# (said on every start or about a game, not a problem)
NOT_PROBLEM = re.compile(r"is not on your PATH|didn't open; asking|isn't .*; picking again|no Medal game found|^\[(ERROR|FATAL):")
TIMES = re.compile(r"  \((\d+) times\)$")
LAST_ONLY = "  [last run only]"
RUN_START, RUN_END, LINE = 150, 250, 600


def times(line, n):
    return f"{line}  ({n} times)" if n > 1 else line


def useful_lines(text, redact):
    """A saved run's lines worth sharing, redacted, repeats counted; and how many of Medal's own were left out"""
    kept, left_out, installing, following = [], 0, True, 0
    for raw in text.split("\n"):
        # a progress bar redraws its line with \r
        line = RULES[0][0].sub("", raw.rstrip("\r").split("\r")[-1]).rstrip()
        if line.startswith("[medal-linux]"):
            installing = False
        if NOISE.search(line):
            following = 0
            continue
        ours = OURS.search(line)
        if ours or installing or CRASH.search(line):
            following = 15 if ours else 0
        elif following and re.match(r"\s|[}\])]", line):
            following -= 1  # the rest of an error: its stack
        else:
            following, left_out = 0, left_out + 1
            continue
        # Chromium's lines start with [process:date/time:, which would keep repeats apart
        line = redact(re.sub(r"^\[\d+:\d+/[\d.]+:", "[", line))
        kept.append(line if len(line) <= LINE else line[:LINE] + " ...")
    counted = []
    for line in kept:
        if counted and counted[-1][0] == line:
            counted[-1][1] += 1
        else:
            counted.append([line, 1])
    return [times(line, n) for line, n in counted], left_out


def shorten(lines):
    if len(lines) <= RUN_START + RUN_END:
        return lines
    return [*lines[:RUN_START], f"... {len(lines) - RUN_START - RUN_END} lines left out ...", *lines[-RUN_END:]]


def problems(runs):
    """The lines of these runs (this one first) that say something went wrong: this run's first, then the most frequent"""
    count, now = {}, set()
    for i, line in ((i, line) for i, run in enumerate(runs) for line in run):
        n = TIMES.search(line)
        line = TIMES.sub("", line)
        if line[:1].isspace() or not PROBLEM.search(line) or NOT_PROBLEM.search(line):
            continue
        line = line.replace("[medal-linux] ", "", 1)
        count[line] = count.get(line, 0) + (int(n[1]) if n else 1)
        if i == 0:
            now.add(line)
    # (one from the run before may be solved already)
    return [times(line, n) + ("" if line in now else LAST_ONLY) for line, n in sorted(count.items(), key=lambda c: (c[0] not in now, -c[1]))[:15]]


def saved_runs(data, current=None):
    """The newest saved run (or the one Medal says it's in) and the one before it"""
    folder = os.path.join(data, "logs")
    try:
        # named after when they started
        names = sorted((n for n in os.listdir(folder) if n.endswith(".log")), reverse=True)
    except OSError:
        return []
    current = os.path.basename(current or "")
    if current in names:
        names = names[names.index(current):]
    return [os.path.join(folder, n) for n in names[:2]]


def read(file, limit=4_000_000):
    """A text file, or its start and end when it's huge"""
    try:
        with open(file, "rb") as f:
            size = os.fstat(f.fileno()).st_size
            if size <= limit:
                return f.read().decode("utf8", "replace")
            head = f.read(limit // 4)
            f.seek(-(limit * 3 // 4), os.SEEK_END)
            return (head + b"\n" + f.read()).decode("utf8", "replace")
    except OSError:
        return ""


# one error, up to the next one or the next time Medal started
MEDAL_ENTRY = re.compile(r"^\[(\d\d-\d\d \d\d:\d\d:\d\d)[\d.]*\] (?:\[\w+\] )?(?:\[ERROR\] )?(.*(?:\n(?!\[\d\d-\d\d |NEW LOGS STARTING).*)*)", re.M)
ERROR_FILES = ["main-error.log", "main-exceptions.log", "main-rejections.log",
               "renderer-error.log", "renderer-exceptions.log", "renderer-rejections.log"]


def medal_errors(config, redact, days=3, most=30):
    """The errors Medal logged itself in the last days, each like "[12-25 13:06:52.200] [Main] [ERROR] ..." in its files"""
    now = datetime.now()
    since = now - timedelta(days=days)
    found = {}
    for name in ERROR_FILES:
        text = read(os.path.join(config, "Medal", ".logs", name), 1_000_000)
        for month_day, message in MEDAL_ENTRY.findall(text):
            try:
                # no year in it: the last time it was that day
                at = datetime.strptime(f"{now.year}-{month_day}", "%Y-%m-%d %H:%M:%S")
                at = at if at <= now + timedelta(days=1) else at.replace(year=now.year - 1)
            except ValueError:
                continue
            if at < since:
                continue
            message = " | ".join(part.strip() for part in redact(message).strip().split("\n")[:3])[:300]
            if message:
                seen = found.setdefault(message, [at, 0])
                seen[0], seen[1] = max(seen[0], at), seen[1] + 1
    newest = sorted(found.items(), key=lambda f: f[1][0])[-most:]
    return [f"{at:%d %b %H:%M}  {times(message, n)}" for message, (at, n) in newest]


# --- this system ---


def output(*command, timeout=10):
    try:
        return subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, timeout=timeout).stdout.decode("utf8", "replace").strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def first_match(pattern, text, default=""):
    m = re.search(pattern, text, re.M)
    return m[1].strip() if m else default


def graphics():
    cards = [line.split(": ", 1)[1] for line in output("lspci").split("\n") if re.search(r"VGA|3D controller|Display controller", line) and ": " in line]
    drivers = set()
    try:
        for card in os.listdir("/sys/class/drm"):
            if re.fullmatch(r"card\d+", card):
                drivers.add(first_match(r"^DRIVER=(.*)$", read(f"/sys/class/drm/{card}/device/uevent")))
    except OSError:
        pass
    drivers = ", ".join(sorted(drivers - {""}))
    return (", ".join(cards) or "unknown") + (f" (driver: {drivers})" if drivers else "")


def recorder_version():
    if shutil.which("gpu-screen-recorder"):
        return output("gpu-screen-recorder", "--version") or "installed, but it doesn't start"
    if shutil.which("flatpak") and output("flatpak", "info", GSR_FLATPAK):
        return (output("flatpak", "run", "--command=gpu-screen-recorder", GSR_FLATPAK, "--version", timeout=20) or "installed") + " (Flatpak)"
    return "NOT INSTALLED: Medal can't record without it"


def system_info(data, config):
    here = os.path.dirname(os.path.abspath(__file__))
    env = os.environ.get
    installed = read(os.path.join(data, "installed"))
    distro = first_match(r'^PRETTY_NAME="?([^"\n]*)', read("/etc/os-release"), "unknown distro")
    try:
        portals = sorted(n[:-7] for n in os.listdir("/usr/share/xdg-desktop-portal/portals") if n.endswith(".portal"))
    except OSError:
        portals = []
    memory = first_match(r"^MemTotal:\s*(\d+)", read("/proc/meminfo"))
    try:
        options = json.loads(read(os.path.join(config, "medaltv-linux", "recorder.json")) or "{}")
    except ValueError:
        options = {}
    # (only these: the rest includes the names of programs added as games)
    settings = [f"{key}={options[key]}" for key in ("recordDesktop", "quality", "colorRange", "audioCodec") if isinstance(options.get(key), (str, bool))]
    if isinstance(options.get("games"), list):
        settings.append(f"{len(options['games'])} programs added as games")
    version = read(os.path.join(here, "VERSION")).strip() or "from a clone"
    return [
        ("System", f"{distro}, Linux {platform.release()}"),
        ("Desktop", f"{env('XDG_CURRENT_DESKTOP') or 'unknown'}, {env('XDG_SESSION_TYPE') or 'unknown session'}"),
        ("Portals", ", ".join(portals) or "none found"),
        ("Graphics", graphics()),
        ("Processor", first_match(r"^model name\s*:\s*(.*)$", read("/proc/cpuinfo"), platform.machine())
            + (f", {round(int(memory) / 1048576)} GB memory" if memory else "")),
        ("medaltv-linux", version + (" (package)" if os.path.exists(os.path.join(here, "PACKAGED")) else "")),
        ("Medal", installed.split(" ")[0].strip() or "NOT SET UP YET"),
        ("MedalMod", first_match(r"medalmod=(\S+)", installed, "unknown")),
        ("Electron", read(os.path.join(data, "app", "version")).strip() or "unknown"),
        ("Recorder", f"gpu-screen-recorder {recorder_version()}"),
        ("ffmpeg", "installed" if shutil.which("ffprobe") else "NOT INSTALLED: Medal needs it to edit clips"),
        ("Settings", ", ".join(settings) or "defaults"),
    ]


# --- the report ---


def section(title, lines, note=""):
    return ["", f"--- {title} ".ljust(WIDTH, "-"), *([note, ""] if note else []), *lines]


def report(data, config, redact, system=None, current=None, medalmod=None):
    runs = [(file, *useful_lines(read(file), redact)) for file in saved_runs(data, current)]
    errors = medal_errors(config, redact)
    system = system_info(data, config) if system is None else system
    out = ["MEDALTV-LINUX LOGS".ljust(WIDTH - 17) + f"{datetime.now():%d %b %Y %H:%M}", "=" * WIDTH,
           "Names, accounts, addresses and window titles were taken out. Look it through",
           "before you share it, in case something slipped by.", ""]
    out += [f"{name:<14} {redact(value)}" for name, value in system]
    out += section("PROBLEMS FOUND", problems([lines for _, lines, _ in runs]) or ["None in the last two runs."])
    if medalmod:
        out += section("MEDALMOD", [redact(str(line)) for line in medalmod])
    if not runs:
        out += section("THIS RUN", ["Nothing saved yet: start Medal once with this version of medaltv-linux."])
    for title, (file, lines, left_out) in zip(("THIS RUN", "LAST RUN"), runs):
        started = first_match(r"^(\d{8}-\d{4})", os.path.basename(file))
        started = f" (started {datetime.strptime(started, '%Y%m%d-%H%M'):%d %b %H:%M})" if started else ""
        out += section(title + started, shorten(lines) or ["Nothing useful in it."],
                       f"({left_out} lines of Medal's own left out)" if left_out else "")
    out += section("ERRORS MEDAL LOGGED, LAST 3 DAYS", errors or ["None."])
    return "\n".join(out) + "\n"


def downloads():
    folder = output("xdg-user-dir", "DOWNLOAD") or os.path.expanduser("~/Downloads")
    return folder if os.path.isdir(folder) else os.path.expanduser("~")


def main(args):
    home = os.path.expanduser("~")
    data = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.join(home, ".local/share"), "medaltv-linux")
    config = os.environ.get("XDG_CONFIG_HOME") or os.path.join(home, ".config")
    medalmod = json.load(sys.stdin) if "--medalmod" in args else None
    text = report(data, config, Redactor(), current=os.environ.get("MEDALTV_LOG"), medalmod=medalmod)
    if "--stdout" in args:
        sys.stdout.buffer.write(text.encode("utf8"))
        return
    file = os.path.join(downloads(), f"medaltv-logs-{datetime.now():%Y%m%d-%H%M}.txt")
    with open(file, "w", encoding="utf8") as f:
        f.write(text)
    print(f"Saved your logs as {file}\nLook it through, then drop it in a post in #help on Discord: {DISCORD}")


if __name__ == "__main__":
    main(sys.argv[1:])
