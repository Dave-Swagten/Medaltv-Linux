// Camera overlay settings and V4L2 capture helpers.
//
// On Linux cameras are V4L2 devices (/dev/video*). Medal captures the camera with ffmpeg into a raw RGBA frame file;
// its gpu-screen-recorder plugin draws that frame in a corner together with the input overlay. This avoids
// gpu-screen-recorder's combined V4L2 capture, which doesn't work with plugins and v4l2loopback virtual cameras.
// Virtual cameras (OBS Studio) are v4l2loopback devices; they are listed only when Virtual cameras is on.

"use strict";

const fs = require("fs");
const path = require("path");

const CAMERA_POSITIONS = [
    { value: 0, label: "Top left" },
    { value: 1, label: "Top right" },
    { value: 2, label: "Bottom left" },
    { value: 3, label: "Bottom right" },
];
const CAMERA_SIZES = [
    { value: 15, label: "Small (15%)" },
    { value: 25, label: "Medium (25%)" },
    { value: 35, label: "Large (35%)" },
];
const CAMERA_DEFAULTS = {
    overlayCameraEnabled: false,
    overlayCameraDevice: "",
    overlayCameraPosition: 3,
    overlayCameraHeightPercent: 25,
    virtualCamerasEnabled: false,
};

/** Saved camera overlay options, with defaults and validation */
function cameraOptions(saved = {}) {
    const pos = Number(saved.overlayCameraPosition);
    const posOk = Number.isInteger(pos) && pos >= 0 && pos <= 3;
    const h = Number(saved.overlayCameraHeightPercent);
    return {
        enabled: saved.overlayCameraEnabled === true,
        device: typeof saved.overlayCameraDevice === "string" ? saved.overlayCameraDevice : "",
        position: posOk ? pos : CAMERA_DEFAULTS.overlayCameraPosition,
        heightPercent: CAMERA_SIZES.some(s => s.value === h) ? h : CAMERA_DEFAULTS.overlayCameraHeightPercent,
        virtualCameras: saved.virtualCamerasEnabled === true,
    };
}

/** Recorder.json keys for an overlay setting; null for an invalid key/value */
function cameraSetting(key, value) {
    if (key === "enabled" && typeof value === "boolean") return { overlayCameraEnabled: value };
    if (key === "device" && typeof value === "string") return { overlayCameraDevice: value };
    if (key === "position" && Number.isInteger(value) && value >= 0 && value <= 3) return { overlayCameraPosition: value };
    if (key === "heightPercent" && CAMERA_SIZES.some(s => s.value === value)) return { overlayCameraHeightPercent: value };
    if (key === "virtualCameras" && typeof value === "boolean") return { virtualCamerasEnabled: value };
    return null;
}

/** Whether gpu-screen-recorder is new enough to load Medal's overlay plugin */
function supportsCameraSources(versionText) {
    const m = String(versionText || "").match(/(\d+)\.(\d+)\.(\d+)/);
    if (!m) return false;
    return Number(m[1]) >= 5;
}

/** Whether a V4L2 node's name is a capture device rather than an output or metadata node */
function isCaptureDeviceName(name) {
    return !/(?:^|[-_ ])(?:vid-out|video-out|output|meta-cap|meta-out|metadata)(?:$|[-_ ])/i.test(String(name || ""));
}

/** One V4L2 device: its sysfs name and whether it is a virtual (v4l2loopback/dummy) device */
function deviceInfo(node, { name = "", sysfsRoot = "/sys/class/video4linux", fsys = fs, aspect = 16 / 9 } = {}) {
    const dev = `/dev/${node}`;
    let sysName = "";
    try { sysName = fsys.readFileSync(path.join(sysfsRoot, node, "name"), "utf8").trim(); } catch {}
    if (!name || /^video\d+$/i.test(name)) name = sysName || node;
    let virtualDev = /virtual|dummy|loopback|obs/i.test(name);
    try {
        const resolved = fsys.realpathSync(path.join(sysfsRoot, node));
        if (/\/virtual\//.test(resolved) || /video4linux/.test(resolved) && /virtual/.test(resolved)) virtualDev = true;
    } catch {}
    return { value: dev, label: name, virtual: virtualDev, aspect };
}

/** Parses `gpu-screen-recorder --list-v4l2-devices` and adds sysfs names / virtual-device detection */
function parseV4l2Devices(output, { sysfsRoot = "/sys/class/video4linux", fsys = fs } = {}) {
    const seen = new Map();
    for (const raw of String(output || "").split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        const parts = line.split(/\s*[|]\s*/).filter(Boolean);
        const dev = parts.find(p => /^\/dev\/video\d+$/.test(p));
        if (!dev) continue;
        const node = path.basename(dev);
        const name = parts.find(p => p !== dev && !/^\d+x\d+/.test(p)) || "";
        let aspect = 16 / 9;
        for (const p of parts) {
            const m = p.match(/(\d{2,5})x(\d{2,5})/);
            if (m && Number(m[2]) > 0) {
                const a = Number(m[1]) / Number(m[2]);
                if (a >= 0.5 && a <= 3) { aspect = a; break; }
            }
        }
        if (!seen.has(dev)) seen.set(dev, deviceInfo(node, { name, sysfsRoot, fsys, aspect }));
    }
    return [...seen.values()].sort((a, b) => Number(a.value.slice(10)) - Number(b.value.slice(10)));
}

/**
 * Finds V4L2 devices directly from /dev/video* and sysfs. gpu-screen-recorder's own list can be empty (it misses
 * v4l2loopback devices here), so this is the fallback that finds virtual cameras too.
 */
function scanV4l2Devices({ devRoot = "/dev", sysfsRoot = "/sys/class/video4linux", fsys = fs } = {}) {
    const nodes = new Set();
    for (const root of [sysfsRoot, devRoot]) {
        try {
            for (const name of fsys.readdirSync(root)) if (/^video\d+$/.test(name)) nodes.add(name);
        } catch {}
    }
    const out = [];
    for (const node of nodes) {
        if (!fsys.existsSync(path.join(devRoot, node))) continue;
        const info = deviceInfo(node, { sysfsRoot, fsys });
        if (isCaptureDeviceName(info.label)) out.push(info);
    }
    return out.sort((a, b) => Number(a.value.slice(10)) - Number(b.value.slice(10)));
}

/** Combines device lists, keeping the first entry's details and merging virtual status */
function mergeV4l2Devices(...lists) {
    const seen = new Map();
    for (const list of lists) for (const d of list || []) {
        if (!d?.value) continue;
        const known = seen.get(d.value);
        if (!known) seen.set(d.value, d);
        else if (d.virtual && !known.virtual) seen.set(d.value, { ...known, virtual: true });
    }
    return [...seen.values()].sort((a, b) => Number(a.value.slice(10)) - Number(b.value.slice(10)));
}

/** Camera device matching a saved path (or its name/sysfs name, if the device number changed) */
function resolveCameraDevice(saved, devices) {
    if (!saved) return null;
    return (devices || []).find(d => d.value === saved)
        || (devices || []).find(d => d.label === saved)
        || null;
}

const CAMERA_FRAME_MAGIC = "MLCV";
const CAMERA_FRAME_VERSION = 1;
const CAMERA_FRAME_HEADER_SIZE = 32;
const CAMERA_FRAME_WIDTH = 640;
const CAMERA_FRAME_HEIGHT = 360;
const CAMERA_FRAME_FPS = 30;

/** ffmpeg arguments that read a V4L2 camera and emit fixed-size RGBA frames on stdout */
function cameraHelperArgs(spec, { width = CAMERA_FRAME_WIDTH, height = CAMERA_FRAME_HEIGHT, fps = CAMERA_FRAME_FPS } = {}) {
    const dev = spec?.device || spec?.path;
    if (!dev || !/^\/dev\/video\d+$/.test(dev)) return [];
    const w = Number.isInteger(width) && width >= 16 && width <= 4096 ? width : CAMERA_FRAME_WIDTH;
    const h = Number.isInteger(height) && height >= 16 && height <= 4096 ? height : CAMERA_FRAME_HEIGHT;
    const rate = Number(fps) > 0 && Number(fps) <= 120 ? Math.round(Number(fps)) : CAMERA_FRAME_FPS;
    return [
        "-hide_banner", "-loglevel", "error", "-nostdin",
        "-fflags", "nobuffer",
        "-f", "v4l2", "-i", dev,
        "-an",
        // fill a 16:9 box without stretching or black bars (crop the overflow)
        "-vf", `fps=${rate},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`,
        "-pix_fmt", "rgba", "-f", "rawvideo", "pipe:1",
    ];
}

/** One camera frame file: header understood by overlay-plugin.c, then RGBA pixels */
function cameraFrameRecord({ width = CAMERA_FRAME_WIDTH, height = CAMERA_FRAME_HEIGHT, position = 3, heightPercent = 25,
    generation = 0, enabled = true, data = Buffer.alloc(0) } = {}) {
    const header = Buffer.alloc(CAMERA_FRAME_HEADER_SIZE);
    header.write(CAMERA_FRAME_MAGIC, 0, 4, "ascii");
    header.writeUInt32LE(CAMERA_FRAME_VERSION, 4);
    header.writeUInt32LE(Number(generation) >>> 0, 8);
    header.writeUInt32LE(width >>> 0, 12);
    header.writeUInt32LE(height >>> 0, 16);
    header.writeUInt32LE(Math.max(0, Math.min(3, Math.round(Number(position) || 0))), 20);
    header.writeUInt32LE(Math.max(1, Math.min(100, Math.round(Number(heightPercent) || 25))), 24);
    header.writeUInt32LE(enabled ? 1 : 0, 28);
    return Buffer.concat([header, data]);
}

const VIRTUAL_CAMERA_NOTE = "On Linux, OBS Studio's Virtual Camera uses v4l2loopback: install v4l2loopback-dkms (or your distro's package), load the module, then start OBS's Virtual Camera. On NixOS and SteamOS this has to be set up manually.";

/** The Input overlay section's camera choices and notices, as sent to Medal's renderer */
function cameraSettings({ saved = {}, devices = [], supported = true, error = "" } = {}) {
    const values = cameraOptions(saved);
    const built = devices.length ? devices : [];
    const visible = built.filter(d => values.virtualCameras || !d.virtual);
    const list = visible.map(d => ({ value: d.value, label: d.label }));
    if (values.device && !list.some(d => d.value === values.device)) {
        const known = built.find(d => d.value === values.device);
        list.unshift({ value: values.device, label: known ? `${known.label} (unavailable)` : `${values.device} (not found)` });
    }
    let notice = "";
    if (!supported) notice = "Camera overlays need gpu-screen-recorder.";
    else if (!list.length) notice = values.virtualCameras
        ? "No cameras were found, including virtual cameras. Connect a webcam or start a virtual camera."
        : "No cameras were found. Connect a webcam, or turn on Virtual cameras for OBS Studio's Virtual Camera.";
    else if (values.virtualCameras && !built.some(d => d.virtual)) notice = "Virtual cameras are on, but no virtual camera device was found.";
    return {
        values,
        devices: list,
        positions: CAMERA_POSITIONS,
        sizes: CAMERA_SIZES,
        supported: !!supported,
        notice,
        virtualCameraNote: VIRTUAL_CAMERA_NOTE,
        error: error || "",
    };
}

module.exports = {
    CAMERA_POSITIONS, CAMERA_SIZES, CAMERA_DEFAULTS, VIRTUAL_CAMERA_NOTE,
    cameraOptions, cameraSetting, supportsCameraSources, parseV4l2Devices, scanV4l2Devices, mergeV4l2Devices,
    resolveCameraDevice, isCaptureDeviceName, CAMERA_FRAME_MAGIC, CAMERA_FRAME_VERSION, CAMERA_FRAME_HEADER_SIZE,
    CAMERA_FRAME_WIDTH, CAMERA_FRAME_HEIGHT, CAMERA_FRAME_FPS, cameraHelperArgs, cameraFrameRecord, cameraSettings,
};
