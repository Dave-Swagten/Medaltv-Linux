// Keyboard/mouse/DualSense recording overlay: options, input-state mapping and artwork extraction (Node tests).
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const o = require("../overlay.js");
const input = require("../overlay-input.js");

test("overlayOptions fills in Medal's defaults and ignores invalid saved values", () => {
    assert.deepEqual(o.overlayOptions({}), { enabled: false, layout: "qwerty_truncated", position: 2, heightPercent: 25 });
    assert.deepEqual(o.overlayOptions({ overlayEnabled: true, overlayLayout: "dualsense", overlayPosition: 3, overlayHeightPercent: 35 }),
        { enabled: true, layout: "dualsense", position: 3, heightPercent: 35 });
    assert.deepEqual(o.overlayOptions({ overlayEnabled: "yes", overlayLayout: "nope", overlayPosition: 9, overlayHeightPercent: 50 }),
        { enabled: false, layout: "qwerty_truncated", position: 2, heightPercent: 25 });
    assert.deepEqual(o.overlaySetting("layout", "azerty_truncated"), { overlayLayout: "azerty_truncated" });
    assert.deepEqual(o.overlaySetting("position", 0), { overlayPosition: 0 });
    assert.deepEqual(o.overlaySetting("heightPercent", 15), { overlayHeightPercent: 15 });
    assert.deepEqual(o.overlaySetting("enabled", true), { overlayEnabled: true });
    assert.equal(o.overlaySetting("layout", "bogus"), null);
    assert.equal(o.overlaySetting("position", 4), null);
    assert.equal(o.overlaySetting("heightPercent", 20), null);
    assert.equal(o.overlaySetting("enabled", 1), null);
    assert.deepEqual(o.OVERLAY_LAYOUTS.map(l => l.value), ["qwerty_truncated", "qwerty_full", "arrow_keys", "azerty_truncated", "dualsense"]);
    assert.deepEqual(o.OVERLAY_SIZES.map(s => s.value), [15, 25, 35]);
});

test("overlayPressed lights keyboard, mouse and arrow artwork from evdev codes", () => {
    const p = (layout, state) => o.overlayPressed(layout, state).ids.sort();
    // physical Q code on AZERTY is the position Medal draws "A" on, same artwork position id as QWERTY
    assert.deepEqual(p("qwerty_truncated", { keys: [17, 0x110] }), ["KeyW", "left"]);
    assert.deepEqual(p("azerty_truncated", { keys: [16, 44] }), ["KeyQ", "KeyZ"]);
    assert.ok(p("qwerty_full", { keys: [1, 54, 57, 0x114] }).includes("Escape"));
    assert.ok(p("qwerty_full", { keys: [1, 54, 57, 0x114] }).includes("ShiftRight"));
    assert.ok(p("qwerty_full", { keys: [1, 54, 57, 0x114] }).includes("Space"));
    assert.ok(p("qwerty_full", { keys: [1, 54, 57, 0x114] }).includes("side2"));
    assert.ok(!p("qwerty_full", { keys: [1] }).includes("KeyW"));
    const arrows = p("arrow_keys", { keys: [103, 57, 0x111] });
    assert.deepEqual(arrows, ["ArrowUp", "Space", "right"]);
    assert.ok(!p("arrow_keys", { keys: [17] }).includes("KeyW"));
});

test("overlayPressed maps DualSense buttons, triggers, d-pad, touchpad and sticks", () => {
    const state = { keys: [0x130, 0x138, 0x223], axes: { lx: 0.5, ly: -0.25, rx: -0.2, ry: 0.7, l2: 0.6, r2: 0, hatX: 0, hatY: 0 }, touchpad: true };
    const res = o.overlayPressed("dualsense", state);
    for (const id of ["cross", "l2", "dpadRight", "touchpad"]) assert.ok(res.ids.includes(id), id);
    assert.ok(!res.ids.includes("r2"));
    assert.deepEqual(res.sticks, { left: { x: 0.5, y: -0.25 }, right: { x: -0.2, y: 0.7 } });
    const hat = o.overlayPressed("dualsense", { keys: [], axes: { hatX: -1, hatY: 1 } });
    assert.ok(hat.ids.includes("dpadLeft") && hat.ids.includes("dpadDown"));
    // mouse input doesn't light anything on the controller layout
    assert.deepEqual(o.overlayPressed("dualsense", { keys: [0x110] }).ids, []);
});

test("extractOverlaySvgs reads Medal's own layout artwork from its renderer chunk", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "overlay-svg-"));
    try {
        fs.mkdirSync(path.join(dir, "chunks"));
        const svg = n => `(0,C.jsx)("svg",{viewBox:"0 0 ${n} ${n}",children:(0,C.jsx)("path",{d:"M0 0",fill:"black"})})`;
        const src = `a=({className:e=""})=>${svg(1)},b=({})=>${svg(2)},c=({})=>${svg(3)},d=({})=>${svg(4)},e=({})=>${svg(5)},`
            + `x1={qwerty_truncated:a,qwerty_full:b,arrow_keys:c,azerty_truncated:d,dualsense:e};`;
        fs.writeFileSync(path.join(dir, "chunks", "renderer-EnableVideoOverlays.js"), src);
        const out = o.extractOverlaySvgs(dir);
        assert.deepEqual(Object.keys(out), ["qwerty_truncated", "qwerty_full", "arrow_keys", "azerty_truncated", "dualsense"]);
        assert.match(out.qwerty_truncated, /^<svg[^>]*viewBox="0 0 1 1"/);
        assert.match(out.dualsense, /viewBox="0 0 5 5"/);
        assert.match(out.qwerty_full, /<path[^>]*fill="black"/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    assert.throws(() => o.extractOverlaySvgs("/nonexistent"), /overlay artwork/i);
});

test("overlay input: evdev axis normalization and permission instructions", () => {
    assert.equal(input.normalizeAxisValue(128, [128, 0, 255], "stick"), 0);
    assert.equal(input.normalizeAxisValue(255, [255, 0, 255], "stick"), 1);
    assert.equal(input.normalizeAxisValue(128, [128, 0, 255], "trigger"), 128 / 255);
    assert.equal(input.normalizeAxisValue(0, [0, 0, 255], "trigger"), 0);
    assert.equal(input.normalizeAxisValue(-128, [-128, -128, 127], "stick"), -1);
    assert.equal(input.normalizeAxisValue(127, [127, -128, 127], "stick"), 1);
    assert.equal(input.normalizeAxisValue(1, [1, -1, 1], "hat"), 1);
    assert.equal(input.normalizeAxisValue(-1, [-1, -1, 1], "hat"), -1);
    assert.equal(input.normalizeAxisValue(0, [0, -128, 127], "stick"), 0, "small stick movement is in the dead zone");
    assert.ok(input.capabilityBits("ffff0000 0 0 0 0")(0x110));
    assert.ok(!input.capabilityBits("ffff0000 0 0 0 0")(0));
    assert.match(input.overlayManualInstructions("nixos"), /services\.udev\.extraRules/);
    assert.match(input.overlayManualInstructions("steamos"), /input group/i);
    assert.match(input.overlayManualInstructions("linux"), /TAG\+="uaccess"/);
    assert.match(input.overlayManualInstructions("linux"), /usermod -aG input/);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "overlay-input-"));
    try {
        const inputDir = path.join(dir, "dev"), sysRoot = path.join(dir, "sys");
        fs.mkdirSync(inputDir);
        fs.mkdirSync(path.join(sysRoot, "event0", "device", "capabilities"), { recursive: true });
        fs.writeFileSync(path.join(sysRoot, "event0", "device", "name"), "Test Keyboard\n");
        fs.writeFileSync(path.join(inputDir, "event0"), "");
        const osFile = path.join(dir, "os-release");
        fs.writeFileSync(osFile, 'ID=nixos\nNAME="NixOS"\n');
        if (process.getuid?.() !== 0) fs.chmodSync(path.join(inputDir, "event0"), 0o000);
        const denied = input.overlayPermission({ inputDir, sysRoot, osRelease: osFile });
        if (process.getuid?.() !== 0) {
            assert.equal(denied.ok, false);
            assert.equal(denied.reason, "denied");
            assert.equal(denied.os, "nixos");
            assert.match(denied.manual, /nixos-rebuild/);
            fs.chmodSync(path.join(inputDir, "event0"), 0o644);
        }
        const ok = input.overlayPermission({ inputDir, sysRoot, osRelease: osFile });
        assert.equal(ok.ok, true);
        assert.ok(ok.readable >= 1);
        const empty = input.overlayPermission({ inputDir: path.join(dir, "none"), sysRoot, osRelease: osFile });
        assert.equal(empty.ok, false);
        assert.equal(empty.reason, "no-devices");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
