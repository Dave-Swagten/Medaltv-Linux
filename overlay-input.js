// Reads keyboard, mouse and controller input from Linux evdev devices (/dev/input/event*) for the recording overlay.
//
// Only Medal's main process opens these devices; gpu-screen-recorder's overlay plugin just draws the picture the
// recorder renders from this state. Input devices are root:input 0660 by default, so the installer adds a udev
// uaccess rule (or, as a fallback, the user to the input group). When Medal can't read them, the overlay settings
// page says so and how to fix it.

"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

// udev rule the installer adds to let the active desktop user read input devices
const OVERLAY_UDEV_RULE = 'SUBSYSTEM=="input", KERNEL=="event*", TAG+="uaccess"';
const OVERLAY_UDEV_FILE = "/etc/udev/rules.d/60-medaltv-input.rules";

// Linux input event codes (linux/input-event-codes.h), only the ones the overlay uses
const EV_KEY = 1, EV_ABS = 3;
const ABS = { X: 0, Y: 1, Z: 2, RX: 3, RY: 4, RZ: 5, HAT0X: 0x10, HAT0Y: 0x11, MT_X: 0x35, MT_Y: 0x36 };
const BTN_LEFT = 0x110, BTN_SOUTH = 0x130, BTN_THUMBL = 0x13d;
const KEY_A = 30, KEY_Q = 16, KEY_Z = 44, KEY_LEFTCTRL = 29, KEY_ENTER = 28;

const EVDEV_STRUCT_SIZE = 24;

/** Bit-test function for a sysfs capabilities file ("ffff0000 0 0 ..." words, most significant first) */
function capabilityBits(text) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean).reverse().map(w => {
        try { return BigInt("0x" + w); } catch { return 0n; }
    });
    return bit => {
        const i = bit >>> 6;
        if (i >= words.length) return false;
        return ((words[i] >> BigInt(bit & 63)) & 1n) === 1n;
    };
}

function readCapability(dir, name) {
    try { return capabilityBits(fs.readFileSync(path.join(dir, "capabilities", name), "utf8")); } catch { return () => false; }
}

/** The OS name from /etc/os-release, for input-permission instructions that differ (NixOS, SteamOS) */
function overlayOs(osRelease = "/etc/os-release") {
    let text = "";
    try { text = fs.readFileSync(osRelease, "utf8"); } catch {}
    const field = key => (text.match(new RegExp(`^${key}=(?:"([^"]*)"|(.*))$`, "mi")) || []).slice(1).find(v => v !== undefined)?.trim() || "";
    const id = field("ID").toLowerCase(), like = field("ID_LIKE").toLowerCase(), name = field("NAME").toLowerCase();
    const all = `${id} ${like} ${name}`;
    if (/\bnixos\b/.test(all)) return "nixos";
    if (/\bsteamos\b/.test(all)) return "steamos";
    return "linux";
}

/** Steps to give Medal read access to /dev/input/event*, for the in-app notice and installer output */
function overlayManualInstructions(os = overlayOs()) {
    if (os === "nixos") return `On NixOS, add this to configuration.nix:\n\n  services.udev.extraRules = ''\n    ${OVERLAY_UDEV_RULE}\n  '';\n\n(or add your user to the "input" group there), then run nixos-rebuild switch and log out and back in.`;
    if (os === "steamos") return "On SteamOS the system partition is read-only and updates reset udev rules. Add your user to the input group from a terminal:\n\n  sudo usermod -aG input \"$USER\"\n\nThen log out and back in (or reboot).";
    return `Allow Medal to read input devices with this udev rule, run once in a terminal:\n\n  echo '${OVERLAY_UDEV_RULE}' | sudo tee ${OVERLAY_UDEV_FILE}\n  sudo udevadm control --reload-rules && sudo udevadm trigger --subsystem-match=input\n\nOr add your user to the input group (sudo usermod -aG input "$USER") and log out and back in.`;
}

/** One /dev/input/event* device as sysfs describes it */
function describeDevice(node, { inputDir = "/dev/input", sysRoot = "/sys/class/input" } = {}) {
    const devPath = path.join(inputDir, node);
    const devDir = path.join(sysRoot, node, "device");
    let name = "";
    try { name = fs.readFileSync(path.join(devDir, "name"), "utf8").trim(); } catch {}
    const key = readCapability(devDir, "key");
    const rel = readCapability(devDir, "rel");
    const abs = readCapability(devDir, "abs");
    const ev = readCapability(devDir, "ev");
    let readable = false;
    try { fs.accessSync(devPath, fs.constants.R_OK); readable = true; } catch {}
    const lower = name.toLowerCase();
    const controller = /dual(sense|shock)|dualsense|sony|playstation|wireless controller|xbox|gamepad|joystick/i.test(lower);
    const controllerTouchpad = /dual(sense|shock)|dualsense|sony|playstation/i.test(lower) && /touchpad/i.test(lower);
    const hasSticks = abs(ABS.X) && abs(ABS.Y);
    const gamepad = !controllerTouchpad && (key(BTN_SOUTH) || key(BTN_THUMBL) || (controller && hasSticks && !rel(0) && !rel(1)));
    let kind = "other";
    if (gamepad) kind = "gamepad";
    else if (controllerTouchpad) kind = "touchpad";
    else if (rel(0) || rel(1) || (/mouse/i.test(lower) && key(BTN_LEFT))) kind = "mouse";
    else if (/keyboard|kbd/i.test(lower) || (key(KEY_A) && key(KEY_Z)) || (key(KEY_Q) && key(KEY_LEFTCTRL)) || key(KEY_ENTER)) kind = "keyboard";
    else if (ev(EV_KEY) && key(BTN_LEFT)) kind = "mouse";
    return { node, path: devPath, name, kind, readable, gamepad, controllerTouchpad };
}

/** All event devices, sorted by event number */
function describeInputDevices(opts = {}) {
    const inputDir = opts.inputDir || "/dev/input";
    let entries = [];
    try { entries = fs.readdirSync(inputDir); } catch { return []; }
    return entries.filter(n => /^event\d+$/.test(n))
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map(n => describeDevice(n, opts));
}

/** Whether Medal can read the input devices, and, if not, why and how to fix it */
function overlayPermission(opts = {}) {
    const os = opts.os || overlayOs(opts.osRelease);
    const devices = describeInputDevices(opts);
    const relevant = devices.filter(d => ["keyboard", "mouse", "gamepad"].includes(d.kind));
    const pool = relevant.length ? relevant : devices;
    const readable = pool.filter(d => d.readable).length;
    const manual = overlayManualInstructions(os);
    if (!devices.length) return { ok: false, reason: "no-devices", os, devices: [], readable: 0, manual,
        message: "No keyboard, mouse or controller input devices were found, so the recording overlay can't show input." };
    if (readable < pool.length) return { ok: false, reason: "denied", os, devices: devices.map(d => d.node), readable, manual,
        message: readable
            ? "Medal can read some input devices but not all of them, so part of the recording overlay won't update."
            : "Medal can't read keyboard, mouse or controller input, so the recording overlay can't show buttons." };
    return { ok: true, reason: "", os, devices: devices.map(d => d.node), readable, manual };
}

/**
 * A raw evdev axis value (with its input_absinfo [value, min, max], when known) as -1..1 (sticks) or 0..1 (triggers).
 * `kind` is "stick", "trigger" or "hat". Falls back to the common ranges when the ioctl info couldn't be read.
 */
function normalizeAxisValue(raw, info, kind, deviceName = "") {
    let min = info ? info[1] : undefined, max = info ? info[2] : undefined;
    const sony = /dual(sense|shock)|sony|playstation|wireless controller/i.test(deviceName);
    if (!(Number.isFinite(min) && Number.isFinite(max) && max > min)) {
        if (kind === "hat") { min = -1; max = 1; }
        else if (kind === "trigger") { min = 0; max = raw > 255 ? 32767 : 255; }
        else if (sony) { min = 0; max = 255; }
        else { min = raw < -128 || raw > 127 ? -32768 : -128; max = min === -32768 ? 32767 : 127; }
    }
    let v = (raw - (min + max) / 2) / ((max - min) / 2);
    if (kind === "trigger") v = (raw - min) / (max - min);
    v = Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0));
    if (kind === "stick" && Math.abs(v) < 0.08) return 0;
    return v;
}

/** Reads input_absinfo for a gamepad's axes with Python, once per device (Node has no ioctl); null when unavailable */
function readAbsInfo(devPath, python = "python3") {
    const script = `import fcntl,struct,sys,json,os
fd=os.open(sys.argv[1],os.O_RDONLY|os.O_NONBLOCK)
out={}
for axis in (0,1,2,3,4,5,16,17):
    req=(2<<30)|(24<<16)|(0x45<<8)|(0x40+axis)
    try:
        v=struct.unpack("6i",fcntl.ioctl(fd,req,bytes(24)))
        out[str(axis)]=[v[0],v[1],v[2]]
    except Exception:
        pass
os.close(fd)
print(json.dumps(out))`;
    try {
        const r = spawnSync(python, ["-c", script, devPath], { timeout: 1500, encoding: "utf8" });
        if (r.status !== 0) return {};
        const parsed = JSON.parse(r.stdout || "{}");
        const out = {};
        for (const [k, v] of Object.entries(parsed)) out[Number(k)] = v;
        return out;
    } catch { return {}; }
}

/** Live input state from evdev devices, calling onChange when a key, button, stick or trigger changes */
class OverlayInput {
    constructor({ inputDir, sysRoot, log = () => {}, warn = () => {}, python = "python3" } = {}) {
        this.inputDir = inputDir;
        this.sysRoot = sysRoot;
        this.log = log;
        this.warn = warn;
        this.python = python;
        this.onChange = null;
        this.keys = new Set();
        this.touchpad = false;
        this.axes = { lx: 0, ly: 0, rx: 0, ry: 0, l2: 0, r2: 0, hatX: 0, hatY: 0 };
        this.fds = new Map();
        this.timer = null;
        this.scanTimer = null;
        this.started = false;
        this.warned = false;
        this.emptyWarned = false;
        this.dirty = false;
    }

    state() {
        return { keys: [...this.keys], axes: { ...this.axes }, touchpad: this.touchpad };
    }

    start() {
        if (this.started) return;
        this.started = true;
        this.scan();
        this.scanTimer = setInterval(() => this.scan(), 2000);
        this.scanTimer.unref?.();
        this.timer = setInterval(() => this.poll(), 16);
        this.timer.unref?.();
    }

    stop() {
        if (!this.started) return;
        this.started = false;
        clearInterval(this.timer);
        clearInterval(this.scanTimer);
        this.timer = this.scanTimer = null;
        for (const [, entry] of this.fds) this.closeEntry(entry);
        this.fds.clear();
        this.keys.clear();
        this.touchpad = false;
        this.axes = { lx: 0, ly: 0, rx: 0, ry: 0, l2: 0, r2: 0, hatX: 0, hatY: 0 };
        this.dirty = false;
    }

    closeEntry(entry) {
        try { fs.closeSync(entry.fd); } catch {}
        entry.closed = true;
    }

    /** Closes a device and clears any keys/touchpad it was still holding down (e.g. unplugged while pressed) */
    removeEntry(entry) {
        this.closeEntry(entry);
        this.fds.delete(entry.dev.node);
        if (entry.pressed) {
            for (const code of entry.pressed) {
                const stillHeld = [...this.fds.values()].some(e => e.pressed?.has(code));
                if (!stillHeld && this.keys.delete(code)) this.dirty = true;
            }
            entry.pressed.clear();
        }
        if (entry.touchpad) {
            entry.touchpad = false;
            const still = [...this.fds.values()].some(e => e.touchpad);
            if (!still && this.touchpad) { this.touchpad = false; this.dirty = true; }
        }
    }

    scan() {
        if (!this.started) return;
        let devices = [];
        try { devices = describeInputDevices({ inputDir: this.inputDir, sysRoot: this.sysRoot }); } catch {}
        const present = new Set(devices.map(d => d.node));
        for (const [node, entry] of [...this.fds]) {
            if (!present.has(node)) this.removeEntry(entry);
        }
        let denied = 0;
        for (const dev of devices) {
            if (this.fds.has(dev.node)) continue;
            if (!["keyboard", "mouse", "gamepad", "touchpad"].includes(dev.kind)) continue;
            let fd;
            try { fd = fs.openSync(dev.path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_CLOEXEC); }
            catch (e) {
                if (e.code === "EACCES" || e.code === "EPERM") denied++;
                continue;
            }
            const entry = { dev, fd, buf: Buffer.alloc(EVDEV_STRUCT_SIZE * 64), axisInfo: null, pressed: new Set(), touchpad: false };
            if (dev.gamepad) entry.axisInfo = readAbsInfo(dev.path, this.python);
            this.fds.set(dev.node, entry);
            this.log(`overlay input: ${dev.node} (${dev.kind}${dev.name ? `: ${dev.name}` : ""})`);
        }
        if (denied && !this.warned) {
            this.warned = true;
            this.warn("overlay input: can't read input devices (no permission); see the Input overlay notice in Medal's settings");
        }
        if (!devices.length && !this.emptyWarned) {
            this.emptyWarned = true;
            this.warn("overlay input: no /dev/input/event* devices found");
        }
    }

    poll() {
        if (!this.started) return;
        for (const [, entry] of [...this.fds]) {
            if (entry.closed) continue;
            for (let round = 0; round < 8 && !entry.closed; round++) {
                let n = 0;
                try { n = fs.readSync(entry.fd, entry.buf, 0, entry.buf.length, null); }
                catch (e) {
                    if (e.code === "EAGAIN" || e.code === "EWOULDBLOCK") break;
                    this.removeEntry(entry);
                    break;
                }
                if (n < EVDEV_STRUCT_SIZE) break;
                for (let off = 0; off + EVDEV_STRUCT_SIZE <= n; off += EVDEV_STRUCT_SIZE) {
                    const type = entry.buf.readUInt16LE(off + 16);
                    const code = entry.buf.readUInt16LE(off + 18);
                    const value = entry.buf.readInt32LE(off + 20);
                    this.handleEvent(entry, type, code, value);
                }
                if (n < entry.buf.length) break;
            }
        }
        if (this.dirty) {
            this.dirty = false;
            try { this.onChange?.(); } catch (e) { this.warn("overlay input:", e.message); }
        }
    }

    handleEvent(entry, type, code, value) {
        if (type === EV_KEY) {
            if (entry.dev.controllerTouchpad && code === BTN_LEFT) {
                const down = value !== 0;
                entry.touchpad = down;
                const touchpad = [...this.fds.values()].some(e => e.touchpad);
                if (this.touchpad !== touchpad) { this.touchpad = touchpad; this.dirty = true; }
                return;
            }
            if (value === 0) {
                entry.pressed?.delete(code);
                if (![...this.fds.values()].some(e => e !== entry && e.pressed?.has(code)) && this.keys.delete(code)) this.dirty = true;
            } else if (value === 1) {
                entry.pressed?.add(code);
                if (!this.keys.has(code)) { this.keys.add(code); this.dirty = true; }
            }
            return;
        }
        if (type !== EV_ABS || !entry.dev.gamepad) return;
        const name = entry.dev.name || "";
        const setAxis = (key, raw, kind, axisCode) => {
            const v = normalizeAxisValue(raw, entry.axisInfo?.[axisCode], kind, name);
            if (Math.abs((this.axes[key] ?? 0) - v) > 0.001) { this.axes[key] = v; this.dirty = true; }
        };
        switch (code) {
            case ABS.X: setAxis("lx", value, "stick", code); break;
            case ABS.Y: setAxis("ly", value, "stick", code); break;
            case ABS.RX: setAxis("rx", value, "stick", code); break;
            case ABS.RY: setAxis("ry", value, "stick", code); break;
            case ABS.Z: setAxis("l2", value, "trigger", code); break;
            case ABS.RZ: setAxis("r2", value, "trigger", code); break;
            case ABS.HAT0X: setAxis("hatX", value, "hat", code); break;
            case ABS.HAT0Y: setAxis("hatY", value, "hat", code); break;
        }
    }
}

module.exports = {
    OVERLAY_UDEV_RULE, OVERLAY_UDEV_FILE,
    overlayOs, overlayManualInstructions, overlayPermission,
    describeInputDevices, normalizeAxisValue, readAbsInfo, capabilityBits,
    OverlayInput, ABS, BTN_LEFT,
};
