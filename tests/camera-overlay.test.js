// Camera overlay: options, V4L2 device parsing, ffmpeg capture arguments and frame file format.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const camera = require("../camera-overlay.js");
const recorder = require("../recorder.js");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("cameraOptions fills defaults and validates saved values", () => {
    assert.deepEqual(camera.cameraOptions({}), {
        enabled: false, device: "", position: 3, heightPercent: 25, virtualCameras: false,
    });
    assert.deepEqual(camera.cameraOptions({
        overlayCameraEnabled: true, overlayCameraDevice: "/dev/video0", overlayCameraPosition: 1,
        overlayCameraHeightPercent: 35, virtualCamerasEnabled: true,
    }), { enabled: true, device: "/dev/video0", position: 1, heightPercent: 35, virtualCameras: true });
    assert.deepEqual(camera.cameraOptions({ overlayCameraEnabled: "yes", overlayCameraPosition: 9, overlayCameraHeightPercent: 20 }),
        { enabled: false, device: "", position: 3, heightPercent: 25, virtualCameras: false });
    assert.deepEqual(camera.cameraSetting("enabled", true), { overlayCameraEnabled: true });
    assert.deepEqual(camera.cameraSetting("device", "/dev/video2"), { overlayCameraDevice: "/dev/video2" });
    assert.deepEqual(camera.cameraSetting("position", 2), { overlayCameraPosition: 2 });
    assert.deepEqual(camera.cameraSetting("heightPercent", 15), { overlayCameraHeightPercent: 15 });
    assert.deepEqual(camera.cameraSetting("virtualCameras", true), { virtualCamerasEnabled: true });
    assert.equal(camera.cameraSetting("position", 4), null);
    assert.equal(camera.cameraSetting("heightPercent", 20), null);
    assert.equal(camera.cameraSetting("enabled", 1), null);
    assert.equal(camera.cameraSetting("device", 3), null);
});

test("supportsCameraSources reads the gpu-screen-recorder version", () => {
    assert.equal(camera.supportsCameraSources("6.2.4"), true);
    assert.equal(camera.supportsCameraSources("gpu-screen-recorder 6.3.0\n"), true);
    assert.equal(camera.supportsCameraSources("7.0.0"), true);
    assert.equal(camera.supportsCameraSources("6.2.3"), true);
    assert.equal(camera.supportsCameraSources("5.9.9"), true);
    assert.equal(camera.supportsCameraSources("4.9.9"), false);
    assert.equal(camera.supportsCameraSources(""), false);
});

test("parseV4l2Devices reads gsr's list, names and virtual cameras", () => {
    const out = "/dev/video0|HDMI Camera|1920x1080\n/dev/video2|OBS Virtual Camera|1280x720\n/dev/video9|Dummy video device\n";
    const devices = camera.parseV4l2Devices(out, { sysfsRoot: "/nonexistent" });
    assert.deepEqual(devices.map(d => d.value), ["/dev/video0", "/dev/video2", "/dev/video9"]);
    assert.equal(devices[0].label, "HDMI Camera");
    assert.equal(devices[0].virtual, false);
    assert.equal(devices[1].virtual, true);
    assert.equal(devices[2].virtual, true);
    assert.ok(Math.abs(devices[0].aspect - 16 / 9) < 0.01);
    assert.deepEqual(camera.parseV4l2Devices(""), []);
});

test("scanV4l2Devices finds /dev/video* devices and virtual cameras even when gsr's list is empty", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "camera-v4l2-"));
    try {
        const devRoot = path.join(dir, "dev"), sysfsRoot = path.join(dir, "sys", "class", "video4linux");
        fs.mkdirSync(devRoot);
        fs.mkdirSync(sysfsRoot, { recursive: true });
        for (const n of ["video0", "video10"]) {
            fs.writeFileSync(path.join(devRoot, n), "");
            if (n === "video10") {
                const real = path.join(dir, "sys", "devices", "virtual", "video4linux", n);
                fs.mkdirSync(real, { recursive: true });
                fs.writeFileSync(path.join(real, "name"), "Test Camera\n");
                fs.symlinkSync(real, path.join(sysfsRoot, n));
            } else {
                const real = path.join(dir, "sys", "devices", "pci", "video4linux", n);
                fs.mkdirSync(real, { recursive: true });
                fs.writeFileSync(path.join(real, "name"), "HDMI Camera\n");
                fs.symlinkSync(real, path.join(sysfsRoot, n));
            }
        }
        for (const [n, name] of [["video1", "vivid-000-vid-out"], ["video2", "vivid-000-meta-cap"], ["video3", "vivid-000-meta-out"]]) {
            fs.writeFileSync(path.join(devRoot, n), "");
            const real = path.join(dir, "sys", "devices", "platform", "vivid", "video4linux", n);
            fs.mkdirSync(real, { recursive: true });
            fs.writeFileSync(path.join(real, "name"), `${name}\n`);
            fs.symlinkSync(real, path.join(sysfsRoot, n));
        }
        const scanned = camera.scanV4l2Devices({ devRoot, sysfsRoot });
        assert.deepEqual(scanned.map(d => [d.value, d.label, d.virtual]), [
            ["/dev/video0", "HDMI Camera", false],
            ["/dev/video10", "Test Camera", true],
        ]);
        assert.equal(camera.isCaptureDeviceName("vivid-000-vid-cap"), true);
        assert.equal(camera.isCaptureDeviceName("vivid-000-vid-out"), false);
        assert.equal(camera.isCaptureDeviceName("vivid-000-meta-cap"), false);
        // gsr's empty list still leaves the scanned devices; its details win for entries it does list
        const merged = camera.mergeV4l2Devices(scanned, camera.parseV4l2Devices("/dev/video0|HDMI Camera|1920x1080\n", { sysfsRoot }));
        assert.deepEqual(merged.map(d => d.value), ["/dev/video0", "/dev/video10"]);
        assert.ok(Math.abs(merged[0].aspect - 16 / 9) < 0.01);
        assert.equal(merged[1].virtual, true);
        const on = camera.cameraSettings({ saved: { virtualCamerasEnabled: true }, devices: merged, supported: true });
        assert.deepEqual(on.devices.map(d => d.value), ["/dev/video0", "/dev/video10"]);
        assert.equal(on.notice, "");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("cameraSettings filters virtual devices and explains missing cameras", () => {
    const devices = [
        { value: "/dev/video0", label: "HDMI Camera", virtual: false, aspect: 16 / 9 },
        { value: "/dev/video2", label: "OBS Virtual Camera", virtual: true, aspect: 16 / 9 },
    ];
    const off = camera.cameraSettings({ saved: {}, devices, supported: true });
    assert.deepEqual(off.devices.map(d => d.value), ["/dev/video0"]);
    const on = camera.cameraSettings({ saved: { virtualCamerasEnabled: true }, devices, supported: true });
    assert.deepEqual(on.devices.map(d => d.value), ["/dev/video0", "/dev/video2"]);
    const none = camera.cameraSettings({ saved: {}, devices: [], supported: true });
    assert.match(none.notice, /No cameras/i);
    assert.match(none.virtualCameraNote, /v4l2loopback/);
    const old = camera.cameraSettings({ saved: {}, devices, supported: false });
    assert.match(old.notice, /gpu-screen-recorder/);
    const missing = camera.cameraSettings({ saved: { overlayCameraDevice: "/dev/video7" }, devices, supported: true });
    assert.ok(missing.devices.some(d => d.value === "/dev/video7" && /not found/.test(d.label)));
});

test("cameraHelperArgs reads a V4L2 camera with ffmpeg and emits fixed-size RGBA frames", () => {
    const args = camera.cameraHelperArgs({ device: "/dev/video0" });
    assert.ok(args.includes("-f"));
    assert.equal(args[args.indexOf("-f") + 1], "v4l2");
    assert.equal(args[args.indexOf("-i") + 1], "/dev/video0");
    assert.equal(args[args.indexOf("-pix_fmt") + 1], "rgba");
    assert.equal(args[args.indexOf("-f", args.indexOf("-pix_fmt")) + 1], "rawvideo");
    assert.equal(args.at(-1), "pipe:1");
    const vf = args[args.indexOf("-vf") + 1];
    assert.match(vf, /fps=30/);
    assert.match(vf, /scale=640:360:force_original_aspect_ratio=increase,crop=640:360/);
    assert.deepEqual(camera.cameraHelperArgs({ device: "/etc/passwd" }), []);
    assert.deepEqual(camera.cameraHelperArgs({ device: "" }), []);
});

test("cameraFrameRecord writes the MLCV header the overlay plugin reads", () => {
    const data = Buffer.alloc(camera.CAMERA_FRAME_WIDTH * camera.CAMERA_FRAME_HEIGHT * 4, 7);
    const record = camera.cameraFrameRecord({
        width: camera.CAMERA_FRAME_WIDTH, height: camera.CAMERA_FRAME_HEIGHT,
        position: 1, heightPercent: 35, generation: 42, data,
    });
    assert.equal(record.length, camera.CAMERA_FRAME_HEADER_SIZE + data.length);
    assert.equal(record.toString("ascii", 0, 4), "MLCV");
    assert.equal(record.readUInt32LE(4), 1);
    assert.equal(record.readUInt32LE(8), 42);
    assert.equal(record.readUInt32LE(12), 640);
    assert.equal(record.readUInt32LE(16), 360);
    assert.equal(record.readUInt32LE(20), 1);
    assert.equal(record.readUInt32LE(24), 35);
    assert.equal(record.readUInt32LE(28), 1);
    assert.equal(record[32], 7);
});

test("gsrArgs never sends the camera through gpu-screen-recorder's broken combined capture", () => {
    const where = { outputDir: "/clips", ipcSocket: "/run/gsr.sock", monitors: [{ name: "DP-1", width: 1920, height: 1080 }] };
    const args = recorder.gsrArgs({ MonitorDeviceName: "DP-1", Resolution: { width: 1920, height: 1080 } }, {},
        { ...where, camera: { device: "/dev/video0", position: 3, heightPercent: 25, aspect: 16 / 9 } });
    assert.equal(args[args.indexOf("-w") + 1], "DP-1");
    assert.ok(!args.some(a => /v4l2|\/dev\/video/.test(a)));
    const portal = recorder.gsrArgs({ MonitorDeviceName: "DP-1" }, {}, { ...where, gameWindow: "/tmp/token" });
    assert.equal(portal[portal.indexOf("-w") + 1], "portal");
});

test("the overlay plugin draws the camera frame together with the input overlay", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "overlay-plugin.c"), "utf8");
    assert.match(src, /"MLCV"/);
    assert.match(src, /"%s\/camera"/);
    assert.match(src, /refresh_layer\(p, &p->camera, "MLCV"\)/);
    assert.match(src, /refresh_layer\(p, &p->input, "MLOV"\)/);
    assert.ok(src.indexOf("draw_layer(p, &p->camera, params)") < src.indexOf("draw_layer(p, &p->input, params)"));
});
