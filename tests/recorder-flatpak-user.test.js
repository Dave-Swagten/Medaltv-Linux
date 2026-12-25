// The Flatpak gpu-screen-recorder installed for one user only (flatpak install --user): it runs its KMS server from
// /var/lib/flatpak, so it can't record a monitor on most GPUs until it's installed system-wide.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const r = require("../recorder.js");

const PROXY = "/var/lib/flatpak/app/com.dec05eba.gpu_screen_recorder/current/active/files/bin/kms-server-proxy";
const home = fs.mkdtempSync(path.join(os.tmpdir(), "medaltv-test-"));
const bin = path.join(home, "bin"), log = path.join(home, "gsr.log"), systemWide = path.join(home, "system-wide");
fs.mkdirSync(bin);
// whether it's installed system-wide, without touching the real /var/lib/flatpak
const existsSync = fs.existsSync;
fs.existsSync = file => existsSync(file === PROXY ? systemWide : file);
fs.writeFileSync(path.join(bin, "flatpak"), `#!${process.execPath}
const fs = require("fs"), args = process.argv.slice(2);
if (args.includes("--list-monitors")) console.log("eDP-1|1920x1080");
else if (args.includes("-ipc")) {
    fs.appendFileSync(${JSON.stringify(log)}, args.slice(0, args.indexOf("com.dec05eba.gpu_screen_recorder")).join(" ") + "\\n");
    if (fs.existsSync(${JSON.stringify(systemWide)})) setInterval(() => {}, 1000);
    else {
        console.error("gsr error: gsr_kms_client_init: kms server died or never started, exit code: 1");
        process.exitCode = 1;
    }
} else process.exit(args[0] === "info" ? 0 : 1);
`, { mode: 0o755 });
process.env.PATH = bin;
process.env.XDG_CONFIG_HOME = path.join(home, ".config");
process.resourcesPath ??= path.join(home, "app", "resources");

const notices = [];
const electron = {
    app: { commandLine: { appendSwitch() {}, getSwitchValue: () => "" }, getPath: () => home, isReady: () => false, once() {}, on() {} },
    ipcMain: {}, webContents: { getAllWebContents: () => [] }, BrowserWindow: { getAllWindows: () => [] },
    Notification: class { static isSupported() { return true; } constructor(n) { notices.push(n); } on() {} show() {} },
};
const load = Module._load;
Module._load = (name, ...rest) => name === "electron" ? electron : load(name, ...rest);

let medal;
globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor() { medal = this; setTimeout(() => this.onopen()); }
    send(data) {
        const { id, method } = JSON.parse(data);
        const settings = [{ key: "ClipFolder", value: path.join(home, "clips") }, { key: "TargetFPS", value: 60 }];
        if (method) setTimeout(() => this.onmessage({ data: JSON.stringify({ id, result: { result: "success", data: method === "recordingSettings" ? settings : {} } }) }));
    }
};

const starts = () => { try { return fs.readFileSync(log, "utf8").trim().split("\n"); } catch { return []; } };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(what, done, ms = 5000) {
    for (const end = Date.now() + ms; !done(); await wait(25)) assert.ok(Date.now() < end, what);
}

after(() => {
    medal?.onclose({ code: 1000, reason: "" });
    fs.rmSync(home, { recursive: true, force: true });
});

test("says once how to install it system-wide, and records as soon as it is", async () => {
    r.install();
    globalThis[r.HOOK].start({ port: 1, stateMachine: {} });
    await until("a notice", () => notices.length);
    assert.match(notices[0].body, /flatpak install --system https:\/\/\S+\/com\.dec05eba\.gpu_screen_recorder\.flatpakref$/);
    await wait(6000);
    assert.deepEqual(starts(), ["run --die-with-parent --command=gpu-screen-recorder"], "isn't restarted while it can't work");
    assert.deepEqual(notices.map(n => n.title), ["Medal can't record yet"]);

    fs.writeFileSync(systemWide, "");
    await until("records", () => starts().length > 1, 7000);
    assert.match(starts()[1], /^run --system /, "the system-wide one, not the user's");
});
