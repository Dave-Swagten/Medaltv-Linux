// Medal's recorder for Linux, recording with gpu-screen-recorder.
//
// On Windows, Medal's recorder is MedalEncoder.exe, a separate program Medal downloads. It connects to a JSON-RPC
// WebSocket server in Medal's main process (127.0.0.1, port 10603 or the next free one), asks for Medal's recording
// settings, says when it is ready and adds clips with "contentCreate". Medal only starts it on Windows.
//
// This file is that recorder for Linux. loader.js loads it next to itself; it lets Medal's recorder start on Linux,
// skips the download, and instead of starting MedalEncoder.exe connects to that server from inside Medal. It keeps
// gpu-screen-recorder running in replay mode with Medal's settings (fps, bitrate, codec, microphone, clip length) and
// saves a clip when one of Medal's clip hotkeys is pressed.
//
// gpu-screen-recorder is the one on PATH, or else the Flathub app (install.sh installs one of them).
// NO_RECORDER=1 (Medal's own switch) turns it off; MEDALTV_CAPTURE picks what to record (gpu-screen-recorder's -w,
// default "screen", e.g. DP-1 or portal).

const HOOK = "__medalLinuxRecorder";
const SCREEN_RECORDING = "1b7CpvXVSuB"; // Medal's "Screen Recording" game category
const GSR_FLATPAK = "com.dec05eba.gpu_screen_recorder";

// Edits to Medal's recorder class (RecorderHandler2 in main.min.js). All or nothing: with only some of them, Medal
// would try to start MedalEncoder.exe.
const PATCHES = [
    ["run on Linux", /(async run\(\)\{if\(process\.platform==="win32")(\)return)/, `$1||globalThis.${HOOK}$2`],
    ["skip the Windows recorder download", /(async update\(\)\{)(if\(await \w+\.loading,)/, `$1if(globalThis.${HOOK})return!1;$2`],
    ["start this recorder", /(#\w+\(\)\{const t=this;)(this\.spawn\(\{\.\.\.this\.#\w+\(\),reset)/, `$1if(globalThis.${HOOK})return globalThis.${HOOK}.start(this);$2`],
];

/** main.min.js with PATCHES applied, or unchanged, and the names of those that no longer match */
function patchRecorder(code) {
    const failed = [];
    let out = code;
    for (const [name, match, replace] of PATCHES) {
        const next = out.replace(match, replace);
        if (next === out) failed.push(name);
        out = next;
    }
    return failed.length ? { code, failed } : { code: out, failed };
}

/** Medal sends settings as a list of { key, value }; keeps the latest value of each */
function applySettings(into, list) {
    for (const s of list ?? []) if (s && typeof s.key === "string") into[s.key] = s.value;
    return into;
}

/** Medal's Hotkeys setting is { hotkeys: [{ action: "clip;length=30", device: "keyboard", inputs: "F8" }, ...] } */
function hotkeys(settings) {
    const h = settings.Hotkeys;
    const list = Array.isArray(h) ? h : Array.isArray(h?.hotkeys) ? h.hotkeys : [];
    return list.filter(k => k && typeof k.action === "string" && typeof k.inputs === "string" && k.inputs);
}

/** Seconds of a "clip;length=30" action; null for other actions */
function clipLength(action) {
    const [name, ...params] = action.split(";");
    if (name !== "clip") return null;
    for (const p of params) {
        const [k, v] = p.split("=");
        if (k === "length" && Number(v) > 0) return Number(v);
    }
    return 30;
}

const KEY_NAMES = {
    CTRL: "Ctrl", CONTROL: "Ctrl", ALT: "Alt", SHIFT: "Shift", WIN: "Super", META: "Super", SUPER: "Super",
    ESC: "Escape", ESCAPE: "Escape", ENTER: "Enter", RETURN: "Enter", SPACE: "Space", TAB: "Tab", BACKSPACE: "Backspace",
    DELETE: "Delete", DEL: "Delete", INSERT: "Insert", INS: "Insert", HOME: "Home", END: "End", PAGEUP: "PageUp",
    PAGEDOWN: "PageDown", UP: "Up", DOWN: "Down", LEFT: "Left", RIGHT: "Right", PRINTSCREEN: "PrintScreen",
};

/** Medal's "ALT + F7" as an Electron accelerator, "Alt+F7"; null for mouse buttons and keys Electron doesn't know */
function accelerator(inputs) {
    const parts = inputs.split("+").map(p => p.trim()).filter(Boolean);
    if (!parts.length) return null;
    const out = [];
    for (const p of parts) {
        const up = p.toUpperCase().replace(/\s+/g, "");
        if (KEY_NAMES[up]) out.push(KEY_NAMES[up]);
        else if (/^F([1-9]|1\d|2[0-4])$/.test(up) || /^[A-Z0-9]$/.test(up)) out.push(up);
        else if (/^NUM(PAD)?\d$/.test(up)) out.push("num" + up.slice(-1));
        else return null;
    }
    return out.join("+");
}

const CODECS = { H264: "h264", H265: "hevc", HEVC: "hevc", AV1: "av1" };

/** gpu-screen-recorder replay-mode arguments for Medal's recording settings */
function gsrArgs(settings, { capture, outputDir, ipcSocket }) {
    const fps = Number(settings.TargetFPS) > 0 ? Math.round(Number(settings.TargetFPS)) : 60;
    const mbps = Number(settings.Bitrate) > 0 ? Number(settings.Bitrate) : 10; // Medal's Bitrate is in Mbps
    // keep enough for the longest clip hotkey
    const lengths = hotkeys(settings).map(h => clipLength(h.action)).filter(n => n !== null);
    const seconds = Math.min(Math.max(30, ...lengths), 600);
    return [
        "-w", capture || "screen",
        "-c", "mp4",
        "-f", String(fps),
        "-r", String(seconds),
        "-replay-storage", "ram",
        "-k", CODECS[String(settings.Codec ?? "").toUpperCase()] ?? "auto",
        "-bm", "cbr", "-q", String(Math.round(mbps * 1000)),
        "-a", settings.MicEnabled === false ? "default_output" : "default_output|default_input",
        "-cursor", "yes",
        "-v", "no",
        "-fallback-cpu-encoding", "yes",
        "-ipc", ipcSocket,
        "-o", outputDir,
    ];
}

/** Sets the recorder up in Medal's main process; call before Medal's code loads */
function install() {
    const { app, globalShortcut } = require("electron");
    const fs = require("fs");
    const path = require("path");
    const net = require("net");
    const { spawn } = require("child_process");
    const { randomUUID } = require("crypto");
    const log = (...a) => console.log("[medal-linux] recorder:", ...a);
    const warn = (...a) => console.warn("[medal-linux] recorder:", ...a);

    // global shortcuts on Wayland go through the desktop's GlobalShortcuts portal. Medal's crash reporter sets
    // enable-features later, which would replace this, so the values are merged.
    const cl = app.commandLine;
    const features = new Set(["GlobalShortcutsPortal"]);
    const appendSwitch = cl.appendSwitch.bind(cl);
    cl.appendSwitch = (name, value) => {
        if (name !== "enable-features") return appendSwitch(name, value);
        value?.split(",").forEach(f => f && features.add(f));
        return appendSwitch(name, [...features].join(","));
    };
    cl.appendSwitch("enable-features", cl.getSwitchValue("enable-features"));

    const onPath = cmd => (process.env.PATH || "").split(":").some(d => {
        try { fs.accessSync(path.join(d, cmd), fs.constants.X_OK); return true; } catch { return false; }
    });
    /** How to start gpu-screen-recorder, and a folder for its control socket that it can reach */
    function gsrCommand() {
        if (onPath("gpu-screen-recorder"))
            return { cmd: "gpu-screen-recorder", pre: [], socketDir: process.env.XDG_RUNTIME_DIR || app.getPath("temp") };
        // a Flatpak app has its own /run and /tmp, but sees its ~/.var/app folder at the same path
        const flatpakDir = path.join(app.getPath("home"), ".var", "app", GSR_FLATPAK);
        if (onPath("flatpak") && fs.existsSync(flatpakDir))
            return { cmd: "flatpak", pre: ["run", "--command=gpu-screen-recorder", GSR_FLATPAK], socketDir: path.join(flatpakDir, "cache") };
        return null;
    }
    let ipcSocket = "";
    const medal = {};
    let ws = null, recorder = null, gsr = null, gsrRunning = "", shortcuts = [], nextId = 1;
    const pending = new Map();

    const send = msg => ws?.readyState === WebSocket.OPEN && (ws.send(JSON.stringify({ jsonrpc: "2.0", ...msg })), true);
    /** Calls one of Medal's recorder methods; resolves with its data */
    const call = (method, params = {}) => new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, msg => {
            const r = msg.result;
            if (msg.error) reject(new Error(msg.error.message));
            else if (r?.result === "fail") reject(new Error(r.errorMessage));
            else resolve(r?.data);
        });
        if (!send({ id, method, params })) { pending.delete(id); reject(new Error("not connected to Medal")); }
    });

    function startGsr() {
        if (!medal.ClipFolder) return;
        const outputDir = path.join(medal.ClipFolder, "Clips", "Screen Recording");
        fs.mkdirSync(outputDir, { recursive: true });
        const how = gsrCommand();
        if (!how) return warn("gpu-screen-recorder is not installed; run install.sh again to install it");
        fs.mkdirSync(how.socketDir, { recursive: true });
        ipcSocket = path.join(how.socketDir, `medaltv-gsr-${process.pid}.sock`);
        const args = [...how.pre, ...gsrArgs(medal, { capture: process.env.MEDALTV_CAPTURE, outputDir, ipcSocket })];
        if (gsr && gsrRunning === args.join("\0")) return;
        stopGsr();
        gsrRunning = args.join("\0");
        log(how.cmd, args.join(" "));
        const child = spawn(how.cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
        gsr = child;
        const out = d => String(d).trim().split("\n").forEach(l => l && log("gsr:", l));
        child.stdout.on("data", out);
        child.stderr.on("data", out);
        child.on("error", e => warn(`could not start ${how.cmd}: ${e.message}`));
        child.on("exit", (code, signal) => {
            if (gsr !== child) return;
            gsr = null;
            if (code === null && signal === null) return; // never started (the error above)
            warn(`gpu-screen-recorder stopped (${signal ?? code}); restarting in 5 s`);
            setTimeout(() => { if (!gsr && ws) { gsrRunning = ""; startGsr(); } }, 5000);
        });
    }

    function stopGsr() {
        const child = gsr;
        gsr = null;
        child?.kill("SIGINT");
    }

    /** Asks gpu-screen-recorder to save the last `seconds`; resolves with the saved file */
    const saveReplay = seconds => new Promise((resolve, reject) => {
        const sock = net.createConnection(ipcSocket);
        let buf = "";
        sock.setTimeout(60000, () => { sock.destroy(); reject(new Error("gpu-screen-recorder did not answer")); });
        sock.on("connect", () => sock.write(JSON.stringify({ id: 1, name: "save-replay", data: { seconds } }) + "\n"));
        sock.on("data", d => {
            buf += d;
            if (!buf.includes("\n")) return;
            sock.end();
            try {
                const r = JSON.parse(buf.split("\n")[0]);
                r.result === "ok" ? resolve(r.data) : reject(new Error(r.data || "save failed"));
            } catch (e) { reject(e); }
        });
        sock.on("error", reject);
    });

    async function clip(seconds) {
        const file = await saveReplay(seconds);
        log(`saved the last ${seconds} s to ${file}`);
        await call("contentCreate", {
            uuid: randomUUID(),
            clipLocation: file,
            clipType: "clip",
            captureType: "monitor",
            gameCategoryId: SCREEN_RECORDING,
            createdAt: Date.now(),
            metadata: { triggerType: "Hotkey", clipDurationSec: seconds, exportStatsDuration: seconds },
        });
    }

    // On Wayland each change of shortcuts is a round trip to the desktop's portal (and maybe a prompt), so they
    // are only re-registered when Medal's clip hotkeys change
    let registered = "";
    function registerHotkeys() {
        const wanted = !ws ? [] : hotkeys(medal)
            .filter(h => clipLength(h.action) !== null && (!h.device || h.device === "keyboard"))
            .map(h => ({ inputs: h.inputs, acc: accelerator(h.inputs), seconds: clipLength(h.action) }));
        const key = JSON.stringify(wanted);
        if (key === registered) return;
        registered = key;
        for (const a of shortcuts) globalShortcut.unregister(a);
        shortcuts = [];
        for (const { inputs, acc, seconds } of wanted) {
            if (!acc) { warn(`can't use the hotkey "${inputs}" on Linux`); continue; }
            if (shortcuts.includes(acc)) continue;
            const ok = globalShortcut.register(acc, () => clip(seconds).catch(e => warn("clip failed:", e.message)));
            if (ok) shortcuts.push(acc);
            log(ok ? `clip hotkey ${acc} saves ${seconds} s` : `could not register the hotkey ${acc}; is another app using it?`);
        }
    }

    function onSettings(params) {
        applySettings(medal, Array.isArray(params) ? params : params?.settings);
        startGsr();
        if (app.isReady()) registerHotkeys();
        else app.once("ready", registerHotkeys);
    }

    // Medal's requests and notifications; undefined = not supported here
    function handle(method, params) {
        switch (method) {
            case "settings": onSettings(params); return {};
            case "shutdown": ws?.close(1000, "shutdown"); return {};
        }
    }

    function connect(rec) {
        recorder = rec;
        if (ws) return;
        rec.stateMachine.status = "running";
        const socket = ws = new WebSocket(`ws://127.0.0.1:${rec.port}`);
        socket.onopen = async () => {
            log(`connected to Medal on port ${rec.port}`);
            try {
                await call("handshake", { preferredVersion: 1, supportedVersions: [1] });
                onSettings(await call("recordingSettings"));
                await call("recordingReady");
            } catch (e) { warn("could not set up with Medal:", e.message); }
        };
        socket.onmessage = ev => {
            let msg;
            try { msg = JSON.parse(String(ev.data)); } catch { return; }
            if (msg.method) {
                const result = handle(msg.method, msg.params);
                if (msg.id === undefined || msg.id === null) return;
                send(result === undefined
                    ? { id: msg.id, error: { code: -32601, message: `the Linux recorder does not support "${msg.method}"` } }
                    : { id: msg.id, result: { result: "success", errorMessage: null, data: result } });
            } else if (pending.has(msg.id)) {
                pending.get(msg.id)(msg);
                pending.delete(msg.id);
            }
        };
        socket.onclose = ev => {
            log(`disconnected from Medal (${ev.code} ${ev.reason})`);
            ws = null;
            stopGsr();
            registerHotkeys();
            for (const done of pending.values()) done({ error: { message: "disconnected" } });
            pending.clear();
            if (recorder) recorder.stateMachine.status = "inactive";
        };
        socket.onerror = () => warn("WebSocket error");
    }

    globalThis[HOOK] = { start: connect };
    app.on("will-quit", stopGsr);
}

module.exports = { HOOK, PATCHES, patchRecorder, applySettings, hotkeys, clipLength, accelerator, gsrArgs, install };
