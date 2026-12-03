// node --test tests/
// MEDAL_MAIN=/path/to/main.min.js (extracted from Medal's _app.asar) also checks the patches against Medal itself.
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { test } = require("node:test");

const { accelerator, applySettings, clipLength, gsrArgs, hotkeys, HOOK, patchRecorder } = require("../recorder.js");

// a cut-down copy of Medal's recorder class, in the shape the patches look for
const RECORDER = 'async run(){if(process.platform==="win32")return $t("lowDiskSpace",void 0),super.run()}'
    + "async update(){if(await yr.loading,this.#e===void 0){}}#o(){const t=this;this.spawn({...this.#n(),reset(r){}})}";

test("patchRecorder lets the recorder run on Linux and hands it to recorder.js", () => {
    const { code, failed } = patchRecorder(RECORDER);
    assert.deepEqual(failed, []);
    assert.ok(code.includes(`async run(){if(process.platform==="win32"||globalThis.${HOOK})return`));
    assert.ok(code.includes(`async update(){if(globalThis.${HOOK})return!1;if(await yr.loading,`));
    assert.ok(code.includes(`#o(){const t=this;if(globalThis.${HOOK})return globalThis.${HOOK}.start(this);this.spawn(`));
});

test("patchRecorder changes nothing unless every patch matches", () => {
    const partial = RECORDER.replace("async update(){", "async update(x){");
    const r = patchRecorder(partial);
    assert.deepEqual(r.failed, ["skip the Windows recorder download"]);
    assert.equal(r.code, partial);
});

const main = process.env.MEDAL_MAIN;
test("patchRecorder matches Medal's main.min.js once each", { skip: !main || !existsSync(main) }, () => {
    const code = readFileSync(main, "utf8");
    assert.deepEqual(patchRecorder(code).failed, []);
    for (const re of [/async run\(\)\{if\(process\.platform==="win32"\)return/g, /async update\(\)\{if\(await \w+\.loading,/g, /#\w+\(\)\{const t=this;this\.spawn\(\{/g])
        assert.equal(code.match(re)?.length, 1, `${re} must match once`);
});

test("hotkeys and clip lengths", () => {
    const s = applySettings({}, [{ key: "Hotkeys", value: { hotkeys: [
        { action: "clip;length=30", device: "keyboard", inputs: "F8" },
        { action: "clip;length=120", device: "keyboard", inputs: "ALT + F9" },
        { action: "screenshot", device: "keyboard", inputs: "F7" },
    ] } }]);
    assert.deepEqual(hotkeys(s).map(h => clipLength(h.action)), [30, 120, null]);
    assert.equal(clipLength("clip"), 30);
});

test("accelerator", () => {
    assert.equal(accelerator("F8"), "F8");
    assert.equal(accelerator("ALT + F7"), "Alt+F7");
    assert.equal(accelerator("CTRL + SHIFT + c"), "Ctrl+Shift+C");
    assert.equal(accelerator("MOUSE4"), null);
});

test("gsrArgs follows Medal's settings", () => {
    const args = gsrArgs({ TargetFPS: 144, Bitrate: 25, Codec: "H265", MicEnabled: false,
        Hotkeys: { hotkeys: [{ action: "clip;length=120", inputs: "F8" }] } },
    { capture: "DP-1", outputDir: "/clips", ipcSocket: "/run/gsr.sock" });
    const get = flag => args[args.indexOf(flag) + 1];
    assert.equal(get("-w"), "DP-1");
    assert.equal(get("-f"), "144");
    assert.equal(get("-r"), "120");
    assert.equal(get("-k"), "hevc");
    assert.equal(get("-q"), "25000");
    assert.equal(get("-a"), "default_output");
    assert.equal(get("-o"), "/clips");
    assert.equal(get("-ipc"), "/run/gsr.sock");
    assert.equal(gsrArgs({}, { outputDir: "/c", ipcSocket: "/s" })[1], "screen");
});
