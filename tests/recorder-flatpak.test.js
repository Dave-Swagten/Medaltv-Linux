// The recorder with the Flatpak gpu-screen-recorder, started and stopped as in Medal: Electron and Medal are stubs, and
// `flatpak` is a stand-in that behaves as the real one does (its bwrap dies of a signal without passing it on, and the
// sandboxed recorder lives on).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const r = require("../recorder.js");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "medaltv-test-"));
const bin = path.join(home, "bin"), log = path.join(home, "gsr.log");
fs.mkdirSync(bin);
// the recorder: one per control socket, and it takes a moment to finish after SIGINT
fs.writeFileSync(path.join(bin, "gsr.js"), `
const fs = require("fs"), net = require("net");
const args = process.argv.slice(2), after = f => args[args.indexOf(f) + 1];
const note = s => fs.appendFileSync(${JSON.stringify(log)}, s + "\\n");
if (args.includes("--list-monitors")) setTimeout(() => console.log("HDMI-A-0|1920x1080"), 300);
else if (args.includes("-ipc")) {
    const server = net.createServer();
    server.on("error", () => { note("busy " + after("-w")); process.exit(1); });
    server.listen(after("-ipc"), () => note("start " + after("-w") + " " + after("-f") + " " + process.pid));
    process.on("SIGINT", () => setTimeout(() => { server.close(); note("end " + process.pid); process.exit(0); }, 200));
}`);
fs.writeFileSync(path.join(bin, "flatpak"), `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === "run") {
    const app = args.indexOf("com.dec05eba.gpu_screen_recorder");
    require("child_process").spawn(process.execPath, [${JSON.stringify(path.join(bin, "gsr.js"))}, ...args.slice(app + 1)],
        { argv0: "gpu-screen-recorder", stdio: "inherit" }).on("exit", code => process.exit(code ?? 1));
} else process.exit(args[0] === "info" ? 0 : 1);
`, { mode: 0o755 });
process.env.PATH = bin;
process.env.XDG_CONFIG_HOME = path.join(home, ".config");
process.resourcesPath ??= path.join(home, "app", "resources");

const electron = {
    app: { commandLine: { appendSwitch() {}, getSwitchValue: () => "" }, getPath: () => home, isReady: () => false, once() {}, on() {} },
    ipcMain: {}, webContents: { getAllWebContents: () => [] }, Notification: { isSupported: () => false }, BrowserWindow: { getAllWindows: () => [] },
};
const load = Module._load;
Module._load = (name, ...rest) => name === "electron" ? electron : load(name, ...rest);

const settings = fps => [{ key: "ClipFolder", value: path.join(home, "clips") }, { key: "TargetFPS", value: fps }];
let medal;
globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor() { medal = this; setTimeout(() => this.onopen()); }
    push(method, params) { this.onmessage({ data: JSON.stringify({ method, params }) }); }
    send(data) {
        const { id, method } = JSON.parse(data);
        if (!method) return;
        const reply = { id, result: { result: "success", data: method === "recordingSettings" ? settings(60) : {} } };
        setTimeout(() => {
            this.onmessage({ data: JSON.stringify(reply) });
            // Medal can send its settings before the recorder has asked for them
            if (method === "handshake") this.push("settings", settings(60));
        });
    }
};

const lines = () => { try { return fs.readFileSync(log, "utf8").trim().split("\n"); } catch { return []; } };
const recorders = () => lines().filter(l => /^(start|busy)/.test(l)).map(l => l.split(" ").slice(0, 3).join(" "));
async function until(what, done) {
    for (const end = Date.now() + 5000; !done(); await new Promise(resolve => setTimeout(resolve, 25)))
        assert.ok(Date.now() < end, `${what}: ${JSON.stringify(lines())}`);
}

after(() => {
    medal?.onclose({ code: 1000, reason: "" });
    for (const l of lines()) if (l.startsWith("start")) try { process.kill(Number(l.split(" ")[3]), "SIGKILL"); } catch {}
    fs.rmSync(home, { recursive: true, force: true });
});

test("a Flatpak recorder that never ran before is found, starts once with the monitor, and is stopped for the next one", async () => {
    assert.ok(!fs.existsSync(path.join(home, ".var")), "Flatpak makes an app's folder when it first runs");
    r.install();
    globalThis[r.HOOK].start({ port: 1, stateMachine: {} });
    await until("starts", () => recorders().length);
    await new Promise(resolve => setTimeout(resolve, 800)); // a second start would show by now
    assert.deepEqual(recorders(), ["start HDMI-A-0 60"], "not before the monitors are known");

    medal.push("settings", settings(30));
    await until("starts again", () => recorders().length > 1);
    assert.deepEqual(recorders(), ["start HDMI-A-0 60", "start HDMI-A-0 30"]);
    assert.equal(lines().filter(l => l.startsWith("end")).length, 1, "the first one finished before the second started");

    medal.onclose({ code: 1000, reason: "" });
    await until("stops with Medal", () => lines().filter(l => l.startsWith("end")).length === 2);
});
