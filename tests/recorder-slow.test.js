// A gpu-screen-recorder that takes long to answer (a slow computer): the settings show anyway, with the monitors and
// audio devices as soon as they're known, and it isn't started over and over.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const r = require("../recorder.js");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "medaltv-test-"));
const bin = path.join(home, "bin"), log = path.join(home, "gsr.log"), broken = path.join(home, "broken");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gpu-screen-recorder"), `#!${process.execPath}
const fs = require("fs"), args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");
const answer = (ms, text) => setTimeout(() => fs.existsSync(${JSON.stringify(broken)}) ? process.exit(1) : console.log(text), ms);
if (args[0] === "--list-monitors") answer(3000, "eDP-1|1366x768");
else if (args[0] === "--list-audio-devices") answer(3000, "default_output|Default output\\ndefault_input|Default input\\nmic|My microphone");
else if (args.includes("jpg")) setTimeout(() => fs.writeFileSync(args[args.indexOf("-o") + 1], "jpg"), 1000);
else if (args.includes("-ipc")) setInterval(() => {}, 1000);
`, { mode: 0o755 });
process.env.PATH = bin;
process.env.XDG_CONFIG_HOME = path.join(home, ".config");
process.env.XDG_RUNTIME_DIR = home;
process.resourcesPath ??= path.join(home, "app", "resources");

const electron = {
    app: { commandLine: { appendSwitch() {}, getSwitchValue: () => "" }, getPath: () => home, isReady: () => false, once() {}, on() {} },
    ipcMain: {}, webContents: { getAllWebContents: () => [] }, Notification: { isSupported: () => false }, BrowserWindow: { getAllWindows: () => [] },
};
const load = Module._load;
Module._load = (name, ...rest) => name === "electron" ? electron : load(name, ...rest);

let medal, asked = 1000;
const answers = new Map();
globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor() { medal = this; setTimeout(() => this.onopen()); }
    /** Medal's pages asking the recorder something */
    ask(method, params = {}) {
        const id = ++asked;
        return new Promise(resolve => {
            answers.set(id, resolve);
            this.onmessage({ data: JSON.stringify({ id, method, params }) });
        });
    }
    send(data) {
        const { id, method, result } = JSON.parse(data);
        if (!method) return answers.get(id)?.(result);
        const settings = [{ key: "ClipFolder", value: path.join(home, "clips") }, { key: "TargetFPS", value: 60 }];
        setTimeout(() => this.onmessage({ data: JSON.stringify({ id, result: { result: "success", data: method === "recordingSettings" ? settings : {} } }) }));
    }
};

const runs = what => { try { return fs.readFileSync(log, "utf8").split("\n").filter(l => l.includes(what)); } catch { return []; } };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(what, done, ms = 8000) {
    for (const end = Date.now() + ms; !done(); await wait(25)) assert.ok(Date.now() < end, what);
}
const keys = answer => answer.fields.map(f => f.key);

after(() => {
    medal?.onclose({ code: 1000, reason: "" });
    fs.rmSync(home, { recursive: true, force: true });
});

test("the settings show before gpu-screen-recorder has answered, and it's asked only once", async () => {
    r.install();
    globalThis[r.HOOK].start({ port: 1, stateMachine: {} });
    await until("asks for the monitors", () => runs("--list-monitors").length);
    const start = Date.now();
    const [quality, , audio] = await Promise.all(["linuxRecorderOptions", "linuxRecorderOptions", "linuxAudioOptions"].map(m => medal.ask(m)));
    assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
    assert.deepEqual(keys(quality), r.GSR_FIELDS.map(f => f.key));
    assert.equal(quality.values.quality, "medal");
    assert.ok(quality.pending, "the page asks again");
    assert.deepEqual(audio.inputs.map(d => d.value), ["default_input", "none"]);
    assert.ok(audio.pending, "the page asks again");
});

test("the monitors and audio devices come once they're known", async () => {
    await until("records", () => runs("-ipc").length);
    assert.match(runs("-ipc")[0], /^-w eDP-1 /);
    const quality = await medal.ask("linuxRecorderOptions"), audio = await medal.ask("linuxAudioOptions");
    assert.deepEqual(keys(quality), ["monitor", ...r.GSR_FIELDS.map(f => f.key)]);
    assert.equal(quality.values.monitor, "eDP-1");
    assert.ok(!quality.pending);
    assert.ok(audio.inputs.some(d => d.value === "mic"));
    assert.ok(!audio.pending);
    assert.equal(runs("--list-monitors").length, 1);
    assert.equal(runs("--list-audio-devices").length, 1);
});

test("the slower the monitors' pictures are, the less often they're taken", async () => {
    assert.deepEqual(Object.keys(await medal.ask("linuxMonitorPreviews")), ["eDP-1"]);
    await wait(3500);
    assert.deepEqual(Object.keys(await medal.ask("linuxMonitorPreviews")), ["eDP-1"]);
    assert.equal(runs("jpg").length, 1);
});

test("devices that were found stay when it fails to list them later", async () => {
    fs.writeFileSync(broken, "");
    await wait(2000); // (the list from before is used for a few seconds)
    await until("asks again", () => (medal.ask("linuxAudioOptions"), runs("--list-audio-devices").length > 1));
    await wait(3500);
    assert.ok((await medal.ask("linuxAudioOptions")).inputs.some(d => d.value === "mic"));
});
