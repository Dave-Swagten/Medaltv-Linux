// Starts Medal from _app.asar with Linux stand-ins for its Windows-only modules.
// build.sh installs this as resources/app/index.js, the same spot MedalMod's Windows loader uses.
const Module = require("module");
const path = require("path");
const { app } = require("electron");

// Velopack (the updater) has no Linux build in Medal. Medal already treats a throwing
// UpdateManager as "not a Velopack install, updates unavailable"; VelopackApp.build() is
// called outside any try, so its builder accepts every call and does nothing.
class Unavailable {
    constructor() { throw new Error("Velopack is not available on Linux"); }
}
const builder = new Proxy({}, { get: () => () => builder });
const stubs = {
    velopack: { VelopackApp: { build: () => builder }, UpdateManager: Unavailable, HttpSource: Unavailable },
};
const load = Module._load;
Module._load = function (request, ...rest) {
    return Object.hasOwn(stubs, request) ? stubs[request] : load.call(this, request, ...rest);
};

// Share logs (below): what its box on Medal's Help & Support page opens, and where the file is shared
const SHARE_LOGS = "medaltv-linux:share-logs", DISCORD = "https://discord.gg/mXCenfP9kk";

// Medal's tray and window buttons exist only for Windows (and macOS, which uses its own buttons). Its frameless
// window then has no close/minimise/maximise on Linux, and closing it hides it with no tray to bring it back.
// These edits to Medal's code turn the Windows behaviour on; each is matched by its text, so a Medal update
// that changes one only skips that edit (logged) and Medal still starts.
const fixes = {
    "main.min.js": [
        ["tray", /(\w+)=process\.platform==="win32"\|\|process\.platform==="darwin"(?=,)/, "$1=!0"],
        // the colour icon Windows uses; macOS's is a black template image that KDE would show as-is
        ["tray icon", /process\.platform==="win32"\?(\w+\.nativeImage\.createFromDataURL)/, "!0?$1"],
        ["tray click", 'process.platform==="win32"&&this._show()', "this._show()"],
    ],
    "renderer.min.js": [
        // Windows OS Settings: Game Mode, running as administrator and GPU scheduling are Windows-only
        ["no Windows-only settings", code => `document.head.append(Object.assign(document.createElement("style"),{textContent:"#windows-advanced-settings{display:none!important}"}));${code}`],
        ["window buttons", /([\w$]+)=MedalEnv\.platform==="win32"(?=[,;])/, "$1=!0"],
        // macOS maximises by going kiosk; use Windows' maximise/restore instead
        ["maximise", /if\(MedalEnv\.platform==="win32"\)(\{if\(\w+\)\{await this\.onRestoreDown\(\))/, "if(!0)$1"],
    ],
    // next to Medal's own Upload logs, which goes to Medal's team
    "chunks/renderer-HelpPage.js": [
        ["Share logs", /(,\(0,(\w+)\.jsx\)\((\w+),\{)(id:"uploadLogs-upload-logs",)/,
            `$1id:"medaltv-linux-share-logs",text:"Share Linux logs",subText:"Something not working on Linux? Get one file to post in the #help forum on the MedalMod Discord. Personal data is taken out.",`
            + `buttonText:"Share logs",isBot:!0,onClick:()=>MedalIPC.openExternal("${SHARE_LOGS}")}),(0,$2.jsx)($3,{$4`],
    ],
    // the in-game overlay is Windows-only
    "chunks/renderer-SettingsLayout.js": [
        ["no Overlay page", /(\(0,\w+\.jsx\)\(\w+,\{to:"\/settings\/overlay")/, "!1&&$1"],
    ],
};
function applyFixes(file, code) {
    const applied = [];
    // a fix is [name, find, replace], or [name, code => fixedCode] for one that needs more than a replace
    for (const [name, find, replace] of fixes[file] ?? []) {
        const fixed = typeof find === "function" ? find(code) : code.replace(find, replace);
        if (fixed === code) console.warn(`[medal-linux] Medal changed; could not apply the ${name} fix to ${file}`);
        else applied.push(name);
        code = fixed;
    }
    if (applied.length) console.log(`[medal-linux] Fixed ${file} for Linux (${applied.join(", ")})`);
    return code;
}

// Automatic Startup (Windows OS Settings): Electron's login items do nothing on Linux, so Medal's toggle writes an
// XDG autostart entry instead, which runs what the app menu's medal.desktop runs (plus --hidden, to start in the tray)
if (process.platform === "linux") {
    const fs = require("fs");
    const config = process.env.XDG_CONFIG_HOME || path.join(app.getPath("home"), ".config");
    const data = process.env.XDG_DATA_HOME || path.join(app.getPath("home"), ".local", "share");
    const entry = path.join(config, "autostart", "medal.desktop");
    const execOf = file => { try { return fs.readFileSync(file, "utf8").match(/^Exec=(.*)$/m)?.[1].replace(/ %[uUfF]/g, "").trim(); } catch { return null; } };
    app.getLoginItemSettings = () => {
        const exec = execOf(entry);
        return { openAtLogin: !!exec, args: exec?.split(" ").filter(a => a.startsWith("--")) ?? [], launchItems: [] };
    };
    app.setLoginItemSettings = ({ openAtLogin, args = [] } = {}) => {
        try {
            if (!openAtLogin) return fs.rmSync(entry, { force: true });
            // the app menu's entry: the user's own (an install by hand), else a package's (/usr/share/applications)
            const dirs = [data, ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":").filter(Boolean)];
            const menuEntry = dirs.map(d => path.join(d, "applications", "medal.desktop")).find(f => fs.existsSync(f)) ?? "";
            const exec = execOf(menuEntry) ?? process.execPath;
            let icon = "";
            try { icon = fs.readFileSync(menuEntry, "utf8").match(/^Icon=.*$/m)?.[0] ?? ""; } catch {}
            fs.mkdirSync(path.dirname(entry), { recursive: true });
            fs.writeFileSync(entry, `[Desktop Entry]\nType=Application\nName=Medal\n${icon && icon + "\n"}Exec=${[exec, ...args].join(" ")}\nX-GNOME-Autostart-enabled=true\n`);
        } catch (e) { console.warn("[medal-linux] could not change Automatic Startup:", e.message); }
    };
}

// Restarting (the tray, Medal's settings, MedalMod's Restart Medal): Electron's app.relaunch() starts the new Medal
// through Chromium's process launcher, which sets no_new_privs on it. That flag passes to everything Medal starts,
// and with it gpu-screen-recorder's KMS capture (gsr-kms-server, which needs its file capability) records black.
// So on Linux the restart is started from Node instead: a shell that waits for this Medal to exit, then starts the
// new one with the same command, as app.relaunch() does when the app quits.
// A restart of Medal itself goes through the launcher (medaltv, which sets MEDALTV_LAUNCHER), as starting it from the
// menu does, so a new release of Medal, MedalMod or medaltv-linux is installed then too. The launcher's update waits
// for no Medal to be running, so the shell also waits (a few seconds at most) for Medal's helper processes to exit.
if (process.platform === "linux") {
    const { spawn } = require("child_process");
    let relaunching = false;
    app.relaunch = ({ args = process.argv.slice(1), execPath = process.execPath } = {}) => {
        if (relaunching) return;
        relaunching = true;
        const launcher = process.env.MEDALTV_LAUNCHER;
        if (execPath === process.execPath && launcher && require("fs").existsSync(launcher)) {
            execPath = launcher;
            args = args.filter(a => a !== "--no-sandbox"); // the launcher adds it
        }
        const helpers = "^" + process.execPath.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&") + "( |$)";
        const wait = 'pid=$1 helpers=$2; shift 2; while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done; ' +
            'i=0; while [ $i -lt 50 ] && pgrep -f "$helpers" >/dev/null 2>&1; do sleep 0.2; i=$((i+1)); done; exec "$@"';
        // (the launcher saves what the new Medal prints; without it, that goes on in this one's log)
        let out = "ignore";
        try { if (process.env.MEDALTV_LOG && execPath !== launcher) out = require("fs").openSync(process.env.MEDALTV_LOG, "a"); } catch {}
        spawn("/bin/sh", ["-c", wait, "medal-relaunch", String(process.pid), helpers, execPath, ...args],
            { detached: true, stdio: ["ignore", out, out], cwd: process.cwd() }).unref();
    };
}

// Share logs: one file to post when asking for help, made by the launcher (`medaltv --logs`, see logs.py) from what
// it saved of this run and the one before. It's a box on Medal's Help & Support page, and MedalMod's Overview page has
// one that uses __medaltvLinuxLogs too.
if (process.platform === "linux") {
    const fs = require("fs");
    const { spawn } = require("child_process");
    const { BrowserWindow, dialog, ipcMain, shell } = require("electron");
    /** The report's text, with MedalMod's part (a list of lines) if given */
    const report = globalThis.__medaltvLinuxLogs = medalMod => new Promise((resolve, reject) => {
        const launcher = process.env.MEDALTV_LAUNCHER;
        if (!launcher) return reject(new Error("Medal wasn't started by medaltv"));
        const child = spawn(launcher, ["--logs", "--stdout", ...medalMod ? ["--medalmod"] : []], { stdio: ["pipe", "pipe", "pipe"], timeout: 60000 });
        const out = [], err = [];
        child.stdout.on("data", d => out.push(d));
        child.stderr.on("data", d => err.push(d));
        child.on("error", reject);
        child.on("close", code => code === 0 ? resolve(Buffer.concat(out).toString("utf8"))
            : reject(new Error(Buffer.concat(err).toString("utf8").trim().split("\n").pop() || `medaltv --logs stopped (${code})`)));
        child.stdin.on("error", () => {});
        child.stdin.end(medalMod ? JSON.stringify(medalMod) : "");
    });
    let sharing = false;
    async function shareLogs(window) {
        if (sharing) return;
        sharing = true;
        const show = options => window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
        try {
            const text = await report();
            const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
            // (a desktop without a downloads folder set has the home folder as one)
            let folder = app.getPath("downloads");
            const usual = path.join(app.getPath("home"), "Downloads");
            if (!fs.existsSync(folder) || folder === app.getPath("home") && fs.existsSync(usual)) folder = usual;
            fs.mkdirSync(folder, { recursive: true });
            const file = path.join(folder, `medaltv-logs-${stamp}.txt`);
            fs.writeFileSync(file, text);
            for (;;) {
                const { response } = await show({
                    type: "info", title: "Share logs", message: "Your logs are ready to share", noLink: true, defaultId: 0, cancelId: 3,
                    detail: `Saved as ${path.basename(file)} in ${path.dirname(file)}.\n\nNames, accounts and addresses were taken out, but read it through first. Then drop the file in a post in #help on Discord.`,
                    buttons: ["Read it", "Show the file", "Open Discord", "Close"],
                });
                if (response === 0) await shell.openPath(file);
                else if (response === 1) shell.showItemInFolder(file);
                else if (response === 2) await shell.openExternal(DISCORD);
                else break;
            }
        } catch (e) {
            console.error("[medal-linux] could not make the logs file:", e.message);
            await show({ type: "error", title: "Share logs", message: "Could not make the logs file", detail: `${e.message}\n\nRun medaltv --logs in a terminal instead.`, buttons: ["Close"] });
        } finally { sharing = false; }
    }
    // the box asks for it the way Medal's pages open links, as they have no other way to reach this code
    const handle = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, listener) => handle(channel, channel !== "shell:openExternal" ? listener
        : (event, url, ...rest) => url === SHARE_LOGS ? void shareLogs(BrowserWindow.fromWebContents(event.sender)) : listener(event, url, ...rest));
    // what our changes and MedalMod say in Medal's window belongs in the log too
    app.on("web-contents-created", (_, contents) => contents.on("console-message", (event, level, message) => {
        const text = String(event.message ?? message);
        if (/^\[(medal-linux|MedalMod)\]/.test(text)) console.log(text);
    }));
}

// Medal's recorder is Windows-only; recorder.js stands in for it with gpu-screen-recorder. NO_RECORDER=1 is
// Medal's own switch for running without a recorder.
const recorder = process.env.NO_RECORDER ? null : require("./recorder.js");
recorder?.install();
// its changes to Medal's settings pages (Recorder Settings, Quality); each one is optional, like the fixes above
if (recorder) for (const [file, list] of Object.entries(recorder.UI_PATCHES)) fixes[file] = [...fixes[file] ?? [], ...list];
function patchRecorder(code) {
    const { code: patched, failed } = recorder.patchRecorder(code);
    if (failed.length) console.warn(`[medal-linux] Medal changed its recorder (could not: ${failed.join(", ")}); recording is off`);
    else console.log("[medal-linux] Medal's recorder uses gpu-screen-recorder");
    return patched;
}

// main process: Medal's main.min.js is require()d from _app.asar
const compile = Module.prototype._compile;
Module.prototype._compile = function (content, filename) {
    if (filename.endsWith(path.join("_app.asar", "main.min.js"))) {
        content = applyFixes("main.min.js", content);
        if (recorder) content = patchRecorder(content);
    }
    return compile.call(this, content, filename);
};

// renderer: Medal serves its UI through its own file:// handler; wrap it to edit renderer.min.js and its chunks
// (paths inside _app.asar, e.g. chunks/renderer-Quality.js) on the way.
// electron's `protocol` is a Proxy onto the default session, so hand Medal (and MedalMod, which wraps it the
// same way) a protocol whose handle() wraps the file handler.
const electron = require("electron");
const protocol = new Proxy(electron.protocol, {
    get(target, prop) {
        if (prop !== "handle") return Reflect.get(target, prop);
        return (scheme, handler) => target.handle(scheme, scheme !== "file" ? handler : async req => {
            const res = await handler(req);
            const file = decodeURIComponent(new URL(req.url).pathname).split("_app.asar/")[1];
            if (!res.ok || !file || file === "main.min.js" || !fixes[file]) return res;
            const headers = new Headers(res.headers);
            headers.delete("content-length");
            return new Response(applyFixes(file, await res.text()), { status: res.status, statusText: res.statusText, headers });
        });
    },
});
// exports can't be assigned over (silently), only deleted and redefined
const electronModule = require.cache[require.resolve("electron")];
delete electronModule.exports;
electronModule.exports = { ...electron, protocol };

// Medal stores your login with safeStorage and refuses to sign in without it. With no desktop keyring
// (WSL, bare window managers) Electron only allows its plain-text store if the app opts in, as Chrome does.
// Registered before Medal's own whenReady, so this runs first.
app.whenReady().then(() => {
    const { safeStorage } = require("electron");
    if (safeStorage.isEncryptionAvailable() || !safeStorage.setUsePlainTextEncryption) return;
    console.warn("[medal-linux] No desktop keyring found; storing the Medal login without keyring encryption");
    safeStorage.setUsePlainTextEncryption(true);
});

// MedalMod's main.js starts Medal itself (the same way as below); build.sh bundles it when it was built
const medalMod = path.join(__dirname, "..", "medalmod", "main.js");
if (require("fs").existsSync(medalMod)) {
    require(medalMod);
} else {
    const asar = path.join(__dirname, "..", "_app.asar");
    const pkg = require(path.join(asar, "package.json"));
    require.main.filename = path.join(asar, pkg.main);
    app.setAppPath(asar);
    app.setVersion(pkg.version);
    require(require.main.filename);
}
