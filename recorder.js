// Medal's recorder for Linux, recording with gpu-screen-recorder.
//
// On Windows, Medal's recorder is MedalEncoder.exe, a separate program Medal downloads. It connects to a JSON-RPC
// WebSocket server in Medal's main process (127.0.0.1, port 10603 or the next free one), asks for Medal's recording
// settings, says when it is ready and adds clips with "contentCreate". Medal only starts it on Windows.
//
// This file is that recorder for Linux. loader.js loads it next to itself; it lets Medal's recorder start on Linux,
// skips the download, and instead of starting MedalEncoder.exe connects to that server from inside Medal. It keeps
// gpu-screen-recorder running in replay mode with Medal's settings (resolution, fps, bitrate, encoder, codec,
// microphone, clip length) and saves a clip when one of Medal's clip hotkeys is pressed. Hotkeys are set in Medal's
// settings as on Windows: Medal asks the recorder to capture the keys, which it reads from Medal's window. On Wayland
// they're bound through the desktop's GlobalShortcuts portal (portal.js), so the desktop follows changes made in Medal.
// The first time, Medal's quality settings are set to gpu-screen-recorder's defaults.
//
// It also changes Medal's settings pages (UI_PATCHES): Recorder Settings only offers manual capture or recording off,
// and gets the monitor to record (instead of the Screen Recording page); Quality gets a row of gpu-screen-recorder's
// own options and Audio the devices and tracks to record, kept in ~/.config/medaltv-linux/recorder.json. The top bar's
// recorder menu picks the monitor and microphone, without Windows' game and desktop capture picker.
//
// gpu-screen-recorder is the one on PATH, or else the Flathub app (install.sh installs one of them).
// NO_RECORDER=1 (Medal's own switch) turns all this off.

const overlay = require("./overlay.js");
const session = require("./session-recording.js");

const HOOK = "__medalLinuxRecorder";
const SCREEN_RECORDING = "1b7CpvXVSuB"; // Medal's "Screen Recording" game category
const GSR_FLATPAK = "com.dec05eba.gpu_screen_recorder";
// The Flatpak runs this on the host to record a monitor (all but NVIDIA on X11), by this very path: installed for one
// user only (flatpak install --user), it isn't there and the recorder quits
const GSR_KMS_PROXY = `/var/lib/flatpak/app/${GSR_FLATPAK}/current/active/files/bin/kms-server-proxy`;
// (by its link, which also adds Flathub when the system only has it for the user)
const GSR_SYSTEM_INSTALL = `flatpak install --system https://dl.flathub.org/repo/appstream/${GSR_FLATPAK}.flatpakref`;
const APP_ID = "medal"; // the desktop's name for Medal (medal.desktop), under which it keeps the shortcuts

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
    return failed.length ? { code, failed } : { code: exposeGameLookup(out), failed };
}

const GAME_LOOKUP = "__medalLinuxGameId", GAME_INFO = "__medalLinuxGameInfo", SUBGAME = "__medalLinuxSubgame";
/**
 * Medal finds the game of an imported clip from its name (searching Medal's games for that name, or else the longest
 * game name in it); this makes that function globalThis.__medalLinuxGameId(name) → game id or null, for naming a
 * running game, and globalThis.__medalLinuxGameInfo(id) the game it found (categoryName). Without the first, games
 * aren't detected.
 */
function exposeGameLookup(code) {
    const at = code.indexOf("`/categories/search?${");
    const start = code.lastIndexOf("async function ", at);
    const name = start >= 0 && at - start < 1500 && code.slice(start).match(/^async function (\w+)\(\w+\)\{/)?.[1];
    if (!name) return code;
    const cache = code.slice(start, at + 1500).match(/(\w+)\?\.categoryId&&(\w+)\.set\(\1\.categoryId,\1\)/)?.[2];
    return `${code}\n;globalThis.${GAME_LOOKUP}=${name};` + (cache ? `globalThis.${GAME_INFO}=id=>${cache}.get(id)??null;` : "") + robloxSubgame(code);
}

/**
 * Medal's server tags a clip with a Roblox experience by Medal's own id for it (its "subgame"), which Medal's Discord
 * status looks up from the universe id; this makes that lookup globalThis.__medalLinuxSubgame(universeId) → Medal's
 * subgame, or "" when the code has changed.
 */
function robloxSubgame(code) {
    const m = code.match(/const (\w+)=(\w+)\.userId\?\{userId:\2\.userId\}:null,[^;]{0,600}?(\w+)\.get\(`\/roblox\/universes\/\$\{[\w.?]+\}\/subgame`,\1\)/);
    return m ? `globalThis.${SUBGAME}=u=>${m[3]}.get(\`/roblox/universes/\${u}/subgame\`,${m[2]}.userId?{userId:${m[2]}.userId}:null);` : "";
}

// --- running games: Steam's (native or Proton), which carry their app id in SteamAppId ---

const STEAM_ROOTS = [".local/share/Steam", ".steam/steam", ".var/app/com.valvesoftware.Steam/.local/share/Steam"];
const STEAM_TOOLS = /^(Proton|Steam Linux Runtime|Steamworks Common|SteamVR)/i;

/** The "key" "value" pairs of one level of a Steam .vdf/.acf file, wherever they are */
function vdfValues(text, key) {
    return [...String(text).matchAll(new RegExp(`"${key}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, "g"))].map(m => m[1].replace(/\\\\(.)/g, "$1"));
}

/** Steam app ids in the environment of a process (SteamAppId, or SteamGameId), or null */
function steamAppId(environ) {
    const m = String(environ).match(/(?:^|\0)Steam(?:App|Game)Id=(\d+)(?:\0|$)/);
    return m && m[1] !== "0" ? m[1] : null;
}

// --- running games that aren't Steam's, found by their program ---

const SOBER = "org.vinegarhq.Sober", QUADRA = "org.quadrahq.Quadra";
/**
 * Games found by their program whichever launcher starts them, with Medal's ids for them (its constants, so they work
 * without a lookup). Roblox runs through Sober (a Flatpak) or Quadra (macOS Roblox through Rosemary; AppImage or
 * Flatpak), Fortnite through Proton from the Epic Games Launcher, Heroic or Lutris.
 */
const KNOWN_GAMES = [
    { id: "roblox", game: "Roblox", categoryId: "1e2Ad6EOaE",
        test: p => (p.flatpak === SOBER && /^sober$/i.test(p.name)) || (p.macApp === "RobloxPlayer" && p.name === "RobloxPlayer") },
    { id: "fortnite", game: "Fortnite", categoryId: "10cJzcPADb", test: p => /^FortniteClient-.+-Shipping$/i.test(p.name) },
];

/**
 * A process's program: the file name of its argv[0] (Windows paths too) without .exe and the like, else its comm
 * (also for /proc/self/exe, which sandboxed programs like Sober run as)
 */
function programName(argv0, comm) {
    const base = /^\/proc\/self\/exe$/.test(argv0) ? "" : String(argv0 || "").split(/[\\/]/).pop().replace(/\.(exe|x86_64|x86|bin|sh|AppImage)$/i, "").trim();
    return base || String(comm || "").trim();
}

/**
 * The macOS app a process runs (Rosemary or Darling start one as `rosemary <path>/X.app`, or its X.app/Contents/MacOS/X),
 * by its name, or null. Its helpers inside the app (X.app/Contents/MacOS/Helper) are other programs.
 */
function macApp(args) {
    for (const a of args) {
        const m = String(a).match(/([^/]+)\.app(?:\/Contents\/MacOS\/([^/]+))?\/?$/);
        if (m && (!m[2] || m[2] === m[1])) return m[1];
    }
    return null;
}

/** The Flatpak app a process belongs to, from /proc/<pid>/cgroup (app-flatpak-<id>-<n>.scope), or null */
function flatpakApp(cgroup) {
    return String(cgroup).match(/app-flatpak-([A-Za-z0-9_.-]+?)-\d+\.scope/)?.[1] ?? null;
}

/** A program's name in words, to search Medal's games with: FortniteClient-Win64-Shipping → Fortnite Client */
function programWords(name) {
    return String(name).replace(/[-_ ](Win(32|64)|Linux|Mac)[-_ ](Shipping|Test|Development)$/i, "")
        .replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * The running games among processes ({ name, flatpak }) by their program: the user's own (rules: { program,
 * categoryId, categoryName }, matched by program name; a Flatpak launcher's games share its Flatpak id) first, then
 * KNOWN_GAMES. Each once, in that order.
 */
function programGames(procs, rules = []) {
    const out = new Map();
    const is = (p, program) => p.name.toLowerCase() === program.toLowerCase();
    for (const rule of rules) {
        const p = procs.find(p => is(p, rule.program));
        if (p && !out.has(`program:${rule.program}`)) out.set(`program:${rule.program}`, { key: `program:${rule.program}`, name: rule.categoryName,
            categoryId: rule.categoryId, categoryName: rule.categoryName, processName: p.name });
    }
    for (const known of KNOWN_GAMES) {
        const p = procs.find(known.test);
        if (p && !out.has(`known:${known.id}`)) out.set(`known:${known.id}`, { key: `known:${known.id}`, name: known.game,
            categoryId: known.categoryId, categoryName: known.game, processName: p.name, known: known.id });
    }
    return [...out.values()];
}

// programs that are part of the desktop, helpers of other programs, or game launchers rather than games
const DESKTOP_PROGRAMS = new RegExp("^(" + [
    "plasmashell", "kwin.*", "Xwayland", "ksmserver", "kded\\d*", "kactivitymanagerd", "kglobalacceld", "kscreen.*", "krunner", "kwalletd\\d*",
    "ksecretd", "kio.*", "kaccess", "kalendarac", "kdeconnectd", "baloo.*", "DiscoverNotifier", "org_kde_.*", "xembedsniproxy", "gmenudbusmenuproxy",
    "polkit.*", "xdg-.*", ".*portal.*", "pipewire.*", "wireplumber", "dbus.*", "dconf.*", "systemd.*", "at-spi.*", "obexd", "xsettingsd",
    "gnome-shell", "mutter.*", "gsd-.*", "ibus.*", "fcitx.*", ".*-service", ".*-helper", ".*-host", ".*-sandbox", "WebKit.*", "chrome_crashpad_handler",
    "gpu-screen-recorder.*", "gsr-.*", "medal", "electron", "bwrap", "flatpak.*", "srt-.*", "pv-.*", ".*-srt-.*", "reaper", "wineserver",
    "steam", "steamwebhelper", "EpicGamesLauncher", "heroic", "lutris", "bottles", "sh", "bash", "zsh", "fish", "sleep", "cat",
].join("|") + ")$", "i");

/**
 * Programs to offer in the picker: ones with a window (they have the display in their environment), not started from a
 * terminal, not a helper process of another (Chromium's --type=) and not part of the desktop, a launcher or Medal.
 * Each name once, by name.
 */
function pickablePrograms(procs, medalPid) {
    const seen = new Map();
    for (const p of procs) {
        if (!p.gui || p.helper || p.tty || !p.name || p.pid === medalPid || DESKTOP_PROGRAMS.test(p.name)) continue;
        if (!seen.has(p.name.toLowerCase()))
            seen.set(p.name.toLowerCase(), { name: p.name, label: p.flatpak ? `${p.name} (${p.flatpak})` : p.name, words: programWords(p.name) });
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// --- games run through Wine or Proton outside Steam: Heroic, Lutris, Faugus, Epic's own launcher, plain wine ---

/**
 * The Linux path of a Windows program a Wine process runs, from its argv[0] (Z:\games\x.exe, or C:\... inside its
 * prefix), or null for anything else. Wine's own programs (C:\windows\...) are null too.
 */
function winePath(argv0, prefix) {
    const m = String(argv0 || "").match(/^([A-Za-z]):[\\/](.*\.exe)$/i);
    if (!m || /^windows[\\/]/i.test(m[2])) return null;
    const rest = m[2].split(/[\\/]+/).join("/");
    if (m[1].toUpperCase() === "Z") return `/${rest}`;
    if (!prefix) return null;
    // C: is the prefix's drive_c (where launchers like Bottles say their programs are); other drives are links
    const root = prefix.replace(/\/+$/, "");
    return m[1].toUpperCase() === "C" ? `${root}/drive_c/${rest}` : `${root}/dosdevices/${m[1].toLowerCase()}:/${rest}`;
}

// Windows programs that come with games or their launchers rather than being the game
const WINE_HELPERS = new RegExp("^(" + [
    "steam", "explorer", "services", "winedevice", "plugplay", "svchost", "rpcss", "tabtip", "wineboot", "winemenubuilder", "conhost", "start",
    "cmd", "rundll32", "regedit", "msiexec", "dxsetup", "vc_?redist.*", "unins\\d*", "setup.*", "install.*", "update.*", "patcher",
    "EpicGamesLauncher", "EpicWebHelper", "EpicOnlineServices.*", "CrashReportClient", "UnityCrashHandler(32|64)?", "UE4PrereqSetup.*",
    ".*Bootstrapper", ".*Launcher.*", ".*Updater", "EasyAntiCheat.*", "EAC.*", "BEService.*", "BattlEye.*", ".*_BE", "GalaxyClient.*",
    "GOG Galaxy.*", "Battle\\.net.*", "Agent", "EADesktop", "EABackgroundService", "EAConnect.*", "Origin.*", "UbisoftConnect", "upc",
    "uplay.*", "RockstarService", "SocialClub.*", "REDprelauncher", "QtWebEngineProcess", "CefSharp.*", "crashpad_handler", "dotnet.*",
].join("|") + ")$", "i");

/** Folders that hold games rather than being one (game folders are named after the game; these never are) */
const GAME_ROOTS = /^(|home|mnt|media|run|opt|usr|var|srv|games?|epic games|gog games|gog galaxy|heroic|lutris|faugus|bottles|steamlibrary|steamapps|common|drive_c|program files( \(x86\))?|users|appdata|local|roaming|\.local|share|prefixes|pfx|compatdata|dosdevices)$/i;
/** Folders inside a game that say nothing about which game it is */
const GAME_PARTS = /^(bin(aries)?(32|64)?|win(32|64)|x(64|86)|x86_64|amd64|retail|shipping|release|client|game|data|build|exe|launcher|[a-z]:)$/i;

/** Names a Windows game may go by, from the folders around its program, nearest first, then the program itself */
function gameFolderNames(exe) {
    const parts = String(exe).split("/").filter(Boolean);
    const program = parts.pop() ?? "";
    const names = [];
    for (let i = parts.length - 1; i >= 0 && names.length < 3; i--) {
        if (GAME_ROOTS.test(parts[i])) break;
        // Unreal games keep their files in <codename>Game, inside the folder named after the game
        if (GAME_PARTS.test(parts[i]) || /^\S{3,}Game$/.test(parts[i])) continue;
        const name = parts[i];
        if (!names.some(n => sameGame(n, name))) names.push(name);
    }
    const words = programWords(program.replace(/\.exe$/i, ""));
    if (words && !names.some(n => sameGame(n, words))) names.push(words);
    return names;
}

/** Whether two game names are the same game: equal but for case, spaces and punctuation */
function sameGame(a, b) {
    const n = s => String(s ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    return !!n(a) && n(a) === n(b);
}

/** The game a title, from a launcher's library, for a Wine program: { title } or null */
function launcherTitle(p, library) {
    if (p.heroicApp && library.heroic.has(p.heroicApp)) return library.heroic.get(p.heroicApp);
    let best = null;
    for (const { dir, title } of library.installs)
        if (dir && p.exe.startsWith(dir.replace(/\/+$/, "") + "/") && (!best || dir.length > best.dir.length)) best = { dir, title };
    return best?.title ?? null;
}

/**
 * Wine games among processes ({ name, exe, heroicApp, steamAppId }): each program run through Wine that isn't Wine's,
 * a helper or launcher, or a Steam game (found by its app id already; steamGame(id) says whether Steam has one). Named from its launcher's library when there's
 * one (matched with Medal's game search), else from its folders (matched only to a Medal game of exactly that name).
 */
function wineGames(procs, library = { heroic: new Map(), installs: [] }, steamGame = () => true) {
    const out = new Map();
    for (const p of procs) {
        // a game added to Steam as a non-Steam game has an app id Steam has no game for: found here, not by its id
        if (!p.exe || (p.steamAppId && steamGame(p.steamAppId)) || WINE_HELPERS.test(p.name) || out.has(`wine:${p.exe}`)) continue;
        if (KNOWN_GAMES.some(k => k.test(p))) continue;
        const title = launcherTitle(p, library);
        out.set(`wine:${p.exe}`, { key: `wine:${p.exe}`, name: title ?? gameFolderNames(p.exe)[0] ?? p.name,
            names: title ? [title] : gameFolderNames(p.exe), strict: !title, processName: p.name });
    }
    return [...out.values()];
}

/**
 * The programs added to a Bottles bottle, from its bottle.yml: { dir, title } each, dir being the folder of its .exe
 * (the bottle's drive_c for C:\ paths). Only External_Programs' name and path are read, so no YAML parser is needed.
 */
function bottlesPrograms(yml, bottleDir) {
    const out = [];
    const lines = String(yml).split(/\r?\n/);
    const start = lines.findIndex(l => /^External_Programs:\s*$/.test(l));
    if (start < 0) return out;
    const scalar = v => {
        v = v.trim();
        if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
        if (/^".*"$/.test(v)) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
        return v;
    };
    let entry = null;
    const flush = () => {
        if (!entry?.name || !entry.path) return;
        const w = entry.path.match(/^([A-Za-z]):[\\/](.*)$/);
        const file = !w ? entry.path : w[1].toUpperCase() === "C" ? `${bottleDir}/drive_c/${w[2].split(/[\\/]+/).join("/")}` : null;
        if (file?.startsWith("/")) out.push({ dir: file.replace(/\/[^/]*$/, ""), title: entry.name });
    };
    for (const line of lines.slice(start + 1)) {
        if (/^\S/.test(line)) break; // the next top-level key
        const m = line.match(/^(\s+)([\w-]+):\s*(.*)$/);
        if (!m) continue;
        if (!m[3]) { flush(); entry = {}; continue; } // a program's id
        if (entry && (m[2] === "name" || m[2] === "path")) entry[m[2]] = scalar(m[3]);
    }
    flush();
    return out;
}

/** Titles of a parsed launcher library file, by app id: any object with an app name or id and a title, at any depth */
function libraryTitles(json, out = new Map()) {
    if (Array.isArray(json)) json.forEach(v => libraryTitles(v, out));
    else if (json && typeof json === "object") {
        const id = json.app_name ?? json.appName ?? json.id, title = json.title;
        if (typeof id === "string" && typeof title === "string" && title) out.set(id, title);
        Object.values(json).forEach(v => libraryTitles(v, out));
    }
    return out;
}

/** Install folders of a parsed launcher library file: { dir, title } for objects with an install path and a title */
function libraryInstalls(json, titles, out = []) {
    if (Array.isArray(json)) json.forEach(v => libraryInstalls(v, titles, out));
    else if (json && typeof json === "object") {
        const dir = json.install_path ?? json.path ?? json.install?.install_path ?? json.folder;
        const id = json.app_name ?? json.appName ?? json.id;
        const title = json.title ?? titles.get(id);
        if (typeof dir === "string" && dir.startsWith("/") && typeof title === "string" && title)
            out.push({ dir: /\.exe$/i.test(dir) ? dir.replace(/\/[^/]*$/, "") : dir, title });
        Object.values(json).forEach(v => libraryInstalls(v, titles, out));
    }
    return out;
}

/**
 * The Roblox experience being played, from a Roblox client log (Sober's): the last one joined ({ placeId,
 * universeId }; the universe may be missing), or null after leaving. A disconnect right after a join is the old
 * server's, when teleporting between places.
 */
/** Whether a file in Roblox's macOS log folder is the player's own log (not its crash handler's or Studio's) */
const robloxPlayerLog = name => /_Player_[^_]+_last\.log$/.test(name);

function robloxPlace(log) {
    let place = null, joinedAt = 0;
    const time = line => Date.parse(line.match(/(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)/)?.[1] ?? "") || 0;
    const join = (line, placeId, universeId) => {
        if (placeId === "0") return;
        place = { placeId, universeId: universeId ?? (place?.placeId === placeId ? place.universeId : null) };
        joinedAt = time(line);
    };
    for (const line of String(log).split("\n")) {
        let m;
        if ((m = line.match(/! Joining game '[^']*' place (\d+)/))) join(line, m[1]);
        else if ((m = line.match(/game_join_loadtime:.*?placeid:(\d+)/))) join(line, m[1], line.match(/universeid:(\d+)/)?.[1]);
        else if ((m = line.match(/"place_id":"(\d+)","type":"game_loaded"/))) join(line, m[1]);
        else if (/\[FLog::Network\] Client:Disconnect/.test(line) && place && !(joinedAt && time(line) - joinedAt < 3000)) place = null;
    }
    return place;
}

// --- gpu-screen-recorder's own options, on Medal's Quality page ---

// Defaults are gpu-screen-recorder's (as its own app sets up replays): 60 fps, a constant 40 Mbps, the monitor's own
// resolution, H264, variable frame rate, limited color range, Opus audio, the cursor, the replay in memory. Medal has
// its own settings for the monitor (Screen Recording), frame rate mode, buffer and cursor (Advanced); those are used.

/** Options Medal's settings don't have */
const GSR_FIELDS = [
    // gpu-screen-recorder's video quality choices, as its own app has them; on the Quality page as cards (QUALITY_PRESETS)
    { key: "quality", label: "Video quality", default: "medal", choices: [
        { value: "medal", label: "Constant bitrate" },
        { value: "medium", label: "Medium" },
        { value: "high", label: "High" },
        { value: "very_high", label: "Very high" },
        { value: "ultra", label: "Ultra" },
    ] },
    { key: "colorRange", label: "Color range", default: "limited", choices: [{ value: "limited", label: "Limited" }, { value: "full", label: "Full" }] },
    { key: "audioCodec", label: "Audio codec", default: "opus", choices: [{ value: "aac", label: "AAC" }, { value: "opus", label: "Opus" }] },
];

/** Saved gpu-screen-recorder options, with defaults for what's missing or no longer valid */
function gsrOptions(saved = {}, fields = GSR_FIELDS) {
    const out = {};
    for (const f of fields) {
        const v = saved[f.key];
        out[f.key] = f.choices.some(c => c.value === v) ? v : f.default;
    }
    return out;
}

// --- audio, on Medal's Audio page ---

// What you hear (an output) and your microphone (an input), both the desktop's default unless picked on the Audio
// page. With separate tracks (the default, as Medal on Windows), a clip has three audio tracks, titled as Medal's
// own recorder titles them: both mixed ("All Audio", the one players play), then each on its own. Medal's editor
// shows the two as "All PC Audio" and "Microphone", to mute or turn down, and mixes "All Audio" again from them.
const DEFAULT_OUTPUT = "default_output", DEFAULT_INPUT = "default_input", NO_INPUT = "none";
const TRACK_TITLES = ["All Audio", "All PC Audio", "Mic"];

/** `gpu-screen-recorder --list-audio-devices` ("name|label" lines) as outputs and inputs, defaults first */
function audioDevices(listOutput) {
    const outputs = [{ value: DEFAULT_OUTPUT, label: "System default" }];
    const inputs = [{ value: DEFAULT_INPUT, label: "System default" }];
    for (const line of String(listOutput).split("\n")) {
        const at = line.indexOf("|");
        const name = (at < 0 ? line : line.slice(0, at)).trim(), label = at < 0 ? name : line.slice(at + 1).trim() || name;
        if (!name || name === DEFAULT_OUTPUT || name === DEFAULT_INPUT) continue;
        // an output is recorded through its monitor
        if (name.endsWith(".monitor")) outputs.push({ value: name, label: label.replace(/^Monitor of /, "") });
        else inputs.push({ value: name, label });
    }
    inputs.push({ value: NO_INPUT, label: "No microphone" });
    return { outputs, inputs };
}

/** Saved audio options, with defaults for what's missing; a device that isn't there (unplugged) is the default */
function audioOptions(saved = {}, devices = null) {
    const there = (list, v) => typeof v === "string" && v && (!devices || list.some(d => d.value === v));
    return {
        output: there(devices?.outputs, saved.audioOutput) ? saved.audioOutput : DEFAULT_OUTPUT,
        input: there(devices?.inputs, saved.audioInput) || saved.audioInput === NO_INPUT ? saved.audioInput : DEFAULT_INPUT,
        separateTracks: saved.separateTracks !== false,
    };
}

/** gpu-screen-recorder's audio tracks (its -a values) for the audio options */
function audioTracks({ output, input, separateTracks }) {
    if (input === NO_INPUT) return [output];
    const both = `${output}|${input}`;
    return separateTracks ? [both, output, input] : [both];
}

/**
 * The avcC header of an MP4's first H.264 track, as stored (ffprobe shows one it already corrected from the stream),
 * and where in the file it is: the first sample description's, the one Medal's editor decodes with.
 * `read(position, length)` returns that part of the file. null if there's none.
 */
function mp4Avcc(read, size) {
    const box = (pos, end) => {
        const h = read(pos, 16);
        if (h.length < 8) return null;
        let len = h.readUInt32BE(0), head = 8;
        if (len === 1) { len = Number(h.readBigUInt64BE(8)); head = 16; } else if (len === 0) len = end - pos;
        return len >= head && pos + len <= end ? { type: h.toString("latin1", 4, 8), pos, len, head } : null;
    };
    const find = (pos, end, path) => {
        for (let b; pos < end && (b = box(pos, end)); pos += b.len) {
            if (b.type !== path[0]) continue;
            if (path.length === 1) return b;
            // stsd has 8 bytes of its own before its entries, avc1 78 (a visual sample entry)
            const skip = { stsd: 8, avc1: 78 }[b.type] ?? 0;
            const found = find(b.pos + b.head + skip, b.pos + b.len, path.slice(1));
            if (found) return found;
        }
        return null;
    };
    const avcc = find(0, size, ["moov", "trak", "mdia", "minf", "stbl", "stsd", "avc1", "avcC"]);
    return avcc ? { pos: avcc.pos + avcc.head, data: read(avcc.pos + avcc.head, avcc.len - avcc.head) } : null;
}

/** The SPS and PPS (NAL units 7 and 8) of an H.264 avcC header, and its NAL length size; null if it isn't one */
function avccSets(avcc) {
    if (avcc.length < 7 || avcc[0] !== 1) return null;
    const sets = [];
    let o = 5;
    for (const count of [() => avcc[o++] & 31, () => avcc[o++]]) {
        for (let n = count(); n > 0 && o + 2 <= avcc.length; n--) {
            const len = avcc.readUInt16BE(o);
            sets.push(avcc.subarray(o + 2, o + 2 + len));
            o += 2 + len;
        }
    }
    return { sets, lengthSize: (avcc[4] & 3) + 1, end: o };
}

/** The SPS and PPS a length-prefixed H.264 packet carries before its first slice */
function packetSets(packet, lengthSize = 4) {
    const sets = [];
    for (let o = 0; o + lengthSize <= packet.length;) {
        const len = packet.readUIntBE(o, lengthSize), nal = packet.subarray(o + lengthSize, o + lengthSize + len);
        const type = nal[0] & 31;
        if (type === 7 || type === 8) sets.push(nal);
        if (type === 1 || type === 5 || !len) break;
        o += lengthSize + len;
    }
    return sets;
}

/**
 * Whether an H.264 clip's MP4 header (avcC) disagrees with the SPS/PPS in its stream. gpu-screen-recorder's VAAPI
 * encoder can write a header that doesn't match what it then encodes: players use the stream's own and play the
 * clip fine, but Medal's editor decodes with the header, so its GPU decoder renders green garbage.
 */
function headerMismatch(avcc, packet) {
    const header = avccSets(avcc);
    if (!header) return false;
    const inBand = packetSets(packet, header.lengthSize);
    return inBand.length > 0 && !inBand.every(n => header.sets.some(h => h.equals(n)));
}

/**
 * An avcC header rebuilt with the SPS and PPS of the stream's first packet, laid out as the one it replaces (see
 * headerMismatch). ffmpeg can't do this: its extract_extradata adds the right header as a second sample description
 * and keeps the wrong one first, which Medal's editor still decodes with. null if the packet has no SPS or PPS.
 */
function rebuiltAvcc(avcc, packet) {
    const header = avccSets(avcc);
    if (!header) return null;
    const sets = packetSets(packet, header.lengthSize);
    const sps = sets.filter(n => (n[0] & 31) === 7), pps = sets.filter(n => (n[0] & 31) === 8);
    if (!sps.length || !pps.length || sps[0].length < 4) return null;
    const list = nals => nals.flatMap(n => { const len = Buffer.alloc(2); len.writeUInt16BE(n.length); return [len, n]; });
    return Buffer.concat([Buffer.from([1, sps[0][1], sps[0][2], sps[0][3], avcc[4]]), Buffer.from([0xe0 | sps.length]), ...list(sps),
        Buffer.from([pps.length]), ...list(pps), avcc.subarray(header.end)]);
}

/**
 * ffmpeg arguments that rebuild a clip's H.264 header from its stream. Run twice when rebuiltAvcc's header has another
 * length (constant quality): the first run adds it as a second sample description, the second puts it first.
 */
function rebuildHeaderArgs(input, output, titles = 0) {
    return titleTracksArgs(input, output, titles, ["-bsf:v", "h264_mp4toannexb,extract_extradata"]);
}

/** ffmpeg arguments that title a clip's audio tracks for Medal's editor, without encoding anything again */
function titleTracksArgs(input, output, count = TRACK_TITLES.length, extra = []) {
    const args = ["-v", "error", "-y", "-i", input, "-map", "0", "-c", "copy", ...extra];
    for (let i = 0; i < count; i++) {
        args.push(`-metadata:s:a:${i}`, `title=${TRACK_TITLES[i]}`, `-disposition:a:${i}`, i === 0 ? "default" : "0");
    }
    return [...args, "-movflags", "+faststart", "-f", "mp4", output];
}

/** "DP-1|2560x1440" lines of `gpu-screen-recorder --list-monitors` as [{ name, width, height }] */
function monitors(listOutput) {
    return String(listOutput).split("\n").map(l => l.trim().split("|")).filter(([name]) => name).map(([name, size]) => {
        const [width, height] = (size ?? "").split("x").map(Number);
        return { name, width: width || 0, height: height || 0 };
    });
}

/** The monitors as Medal's recorder lists them (for Screen Recording › Monitor Selection) */
function activeDisplays(list) {
    return list.map((m, i) => ({ DeviceName: m.name, IsPrimaryScreen: i === 0, Width: m.width, Height: m.height }));
}

/** The monitor to record, as a recorder option (Quality page and the top bar's menu); it's Medal's MonitorDeviceName */
function monitorField(list) {
    return {
        key: "monitor", label: "Monitor", default: list[0]?.name,
        choices: list.map(m => ({ value: m.name, label: m.width && m.height ? `${m.name} (${m.width}×${m.height})` : m.name })),
    };
}

/** Programs that start other programs; the app behind a recorder is the first ancestor that isn't one */
const exeName = argv0 => String(argv0 || "").split("/").pop();
const LAUNCHERS = new Set(["sh", "bash", "dash", "zsh", "fish", "setpriv", "flatpak", "bwrap", "flatpak-spawn", "env", "nohup", "setsid"]);
/**
 * gpu-screen-recorders that Medal didn't start, from `procs` ([{ pid, ppid, comm, argv0 }]), each with the app that
 * started it: { pid, by } (by is null for one whose app is gone, e.g. left over from a crash)
 */
function otherRecorders(procs, medalPid) {
    const byPid = new Map(procs.map(p => [p.pid, p]));
    const ancestors = p => {
        const out = [];
        for (let q = byPid.get(p.ppid); q && out.length < 64; q = byPid.get(q.ppid)) out.push(q);
        return out;
    };
    return procs
        .filter(p => exeName(p.argv0) === "gpu-screen-recorder")
        .map(p => ({ p, up: ancestors(p) }))
        .filter(({ p, up }) => p.pid !== medalPid && !up.some(q => q.pid === medalPid))
        // a gpu-screen-recorder started by another one (its kms server or a flatpak's) is the same recording
        .filter(({ up }) => !up.some(q => exeName(q.argv0) === "gpu-screen-recorder"))
        .map(({ p, up }) => {
            const app = up.find(q => !LAUNCHERS.has(q.comm));
            return { pid: p.pid, by: !app || app.pid === 1 || app.comm === "systemd" ? null : app.comm };
        });
}

/** The gpu-screen-recorder that process `pid` is or runs (in a Flatpak's sandbox), from the same `procs`; [] if none yet */
function startedRecorders(procs, pid) {
    if (exeName(procs.find(p => p.pid === pid)?.argv0) === "gpu-screen-recorder") return [pid];
    return procs.filter(p => p.ppid === pid).flatMap(p => startedRecorders(procs, p.pid));
}

/** What Medal's notice says about other recorders in its way */
function otherRecordersText(list) {
    const apps = [...new Set(list.map(r => r.by).filter(Boolean))];
    const who = apps.length ? `${apps.join(" and ")} ${apps.length > 1 ? "are" : "is"} also recording your screen`
        : "Another gpu-screen-recorder is running (probably left over)";
    return `${who}, which can keep Medal from recording. Close it, and Medal starts recording again within a few seconds.`;
}

/** What to record: the chosen monitor if it's there, or else the first monitor */
function captureTarget(capture, list) {
    if (list.some(m => m.name === capture)) return capture;
    return list[0]?.name ?? "screen";
}

/** Medal's resolution setting for a monitor: the largest of Medal's own that fits it, or 1080p when its size isn't known */
const MEDAL_RESOLUTIONS = [[640, 360], [854, 480], [1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]];
function medalResolution(monitor) {
    const fits = MEDAL_RESOLUTIONS.filter(([, h]) => h <= (monitor?.height || 1080));
    const [width, height] = fits[fits.length - 1] ?? MEDAL_RESOLUTIONS[3];
    return { width, height };
}

/** gpu-screen-recorder's defaults as Medal's settings, set once (Medal's own are 720p and 10 Mbps) */
function medalDefaults(monitor) {
    return { RecordingPreset: "custom", TargetFPS: 60, Bitrate: 40, Resolution: medalResolution(monitor), Codec: "H264", Encoder: "GPU" };
}

/** Medal's codec names for `gpu-screen-recorder --info`'s video_codecs (GPU ones; CPU only does H264) */
function medalCodecs(infoOutput) {
    const codecs = new Set();
    let section = "";
    for (const line of String(infoOutput).split("\n")) {
        if (line.startsWith("section=")) section = line.slice(8).trim();
        else if (section === "video_codecs") {
            const c = line.trim();
            if (c === "h264") codecs.add("H264");
            else if (c === "hevc") codecs.add("H265");
            else if (c === "av1") codecs.add("AV1");
        }
    }
    return ["H264", "H265", "AV1"].filter(c => codecs.has(c));
}

// --- Medal's settings ---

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

// Medal's key names (as in "CTRL + SHIFT + F8") and Electron's accelerator names for them
const KEYS = [
    ["CTRL", "Ctrl"], ["ALT", "Alt"], ["SHIFT", "Shift"], ["WIN", "Super"], ["ESC", "Escape"], ["ENTER", "Enter"],
    ["SPACE", "Space"], ["TAB", "Tab"], ["BACKSPACE", "Backspace"], ["DELETE", "Delete"], ["INSERT", "Insert"],
    ["HOME", "Home"], ["END", "End"], ["PAGEUP", "PageUp"], ["PAGEDOWN", "PageDown"], ["UP", "Up"], ["DOWN", "Down"],
    ["LEFT", "Left"], ["RIGHT", "Right"], ["PRINTSCREEN", "PrintScreen"],
];
const TO_ACCELERATOR = Object.fromEntries([...KEYS, ["CONTROL", "Ctrl"], ["META", "Super"], ["SUPER", "Super"],
    ["ESCAPE", "Escape"], ["RETURN", "Enter"], ["DEL", "Delete"], ["INS", "Insert"]]);

/** Medal's "ALT + F7" as an Electron accelerator, "Alt+F7"; null for mouse buttons and keys Electron doesn't know */
function accelerator(inputs) {
    const parts = inputs.split("+").map(p => p.trim()).filter(Boolean);
    if (!parts.length) return null;
    const out = [];
    for (const p of parts) {
        const up = p.toUpperCase().replace(/\s+/g, "");
        if (TO_ACCELERATOR[up]) out.push(TO_ACCELERATOR[up]);
        else if (/^F([1-9]|1\d|2[0-4])$/.test(up) || /^[A-Z0-9]$/.test(up)) out.push(up);
        else if (/^NUM(PAD)?\d$/.test(up)) out.push("num" + up.slice(-1));
        else return null;
    }
    return out.join("+");
}

const MODIFIERS = { Control: "CTRL", Alt: "ALT", Shift: "SHIFT", Meta: "WIN" };
const CODE_NAMES = Object.fromEntries([
    ["Escape", "ESC"], ["Enter", "ENTER"], ["NumpadEnter", "ENTER"], ["Space", "SPACE"], ["Tab", "TAB"],
    ["Backspace", "BACKSPACE"], ["Delete", "DELETE"], ["Insert", "INSERT"], ["Home", "HOME"], ["End", "END"],
    ["PageUp", "PAGEUP"], ["PageDown", "PAGEDOWN"], ["ArrowUp", "UP"], ["ArrowDown", "DOWN"], ["ArrowLeft", "LEFT"],
    ["ArrowRight", "RIGHT"], ["PrintScreen", "PRINTSCREEN"],
]);

/** Medal's name for a key from Electron's before-input-event (by `code`, so the layout doesn't matter); null if unknown */
function keyName(input) {
    if (MODIFIERS[input.key]) return null;
    const c = input.code ?? "";
    if (/^Key[A-Z]$/.test(c)) return c.slice(3);
    if (/^Digit\d$/.test(c)) return c.slice(5);
    if (/^Numpad\d$/.test(c)) return "NUMPAD" + c.slice(6);
    if (/^F([1-9]|1\d|2[0-4])$/.test(c)) return c;
    return CODE_NAMES[c] ?? null;
}

/** Medal's names of the modifiers held in a before-input-event, in Medal's order */
function heldModifiers(input) {
    return [input.control && "CTRL", input.alt && "ALT", input.shift && "SHIFT", input.meta && "WIN"].filter(Boolean);
}

const CODECS = { H264: "h264", H265: "hevc", HEVC: "hevc", AV1: "av1" };

/** gpu-screen-recorder replay-mode arguments for Medal's recording settings and the gpu-screen-recorder options */
function gsrArgs(settings, options, { outputDir, ipcSocket, monitors: list = [], audio = null, gameWindow = null, plugin = null, sessionDir = null }) {
    const o = gsrOptions(options);
    const fps = Number(settings.TargetFPS) > 0 ? Math.round(Number(settings.TargetFPS)) : 60;
    const mbps = Number(settings.Bitrate) > 0 ? Number(settings.Bitrate) : 10; // Medal's Bitrate is in Mbps
    // keep enough for the longest clip hotkey
    const lengths = hotkeys(settings).map(h => clipLength(h.action)).filter(n => n !== null);
    const seconds = Math.min(Math.max(30, ...lengths), 600);
    const cpu = settings.Encoder === "CPU";
    const capture = gameWindow ? "portal" : captureTarget(settings.MonitorDeviceName, list);
    const monitor = list.find(m => m.name === capture);
    // Medal's resolution is a limit (720p of a 1440p screen); as tall as the monitor or more is its own size, which
    // keeps an ultrawide monitor's shape
    const res = settings.Resolution;
    const scale = res && res.width > 0 && res.height > 0 && !(monitor?.height && res.height >= monitor.height);
    return [
        "-w", capture,
        // only the game (gameWindow is its restore token): the desktop asks for its window once, then restores it
        ...(gameWindow ? ["-restore-portal-session", "yes", "-portal-session-token-filepath", gameWindow] : []),
        "-c", "mp4",
        "-f", String(fps),
        "-r", String(seconds),
        "-replay-storage", settings.InMemoryBuffer === false ? "disk" : "ram",
        ...(scale ? ["-s", `${res.width}x${res.height}`] : []),
        "-encoder", cpu ? "cpu" : "gpu",
        "-k", cpu ? "h264" : CODECS[String(settings.Codec ?? "").toUpperCase()] ?? "auto",
        ...(o.quality === "medal" ? ["-bm", "cbr", "-q", String(Math.round(mbps * 1000))] : ["-bm", "qp", "-q", o.quality]),
        "-fm", String(settings.FpsMode).toUpperCase() === "CFR" ? "cfr" : "vfr",
        "-cr", o.colorRange,
        "-ac", o.audioCodec,
        // what you hear and your microphone: mixed, then each on its own track (or only mixed)
        ...audioTracks(audioOptions(options, audio)).flatMap(a => ["-a", a]),
        "-cursor", settings.ShowCursor === false ? "no" : "yes",
        "-v", "no",
        "-fallback-cpu-encoding", "yes",
        ...(plugin ? ["-p", plugin] : []),
        "-ipc", ipcSocket,
        ...(sessionDir ? ["-ro", sessionDir] : []),
        "-o", outputDir,
    ];
}

// --- Medal's settings pages ---

// Also: no settings pages, hotkeys or rows for what it can't do (overlays, auto clipping, per-game settings, long
// recording, bookmarks, screenshots, voice clipping). Recorder Settings: manual capture or off (no whole-session recording), and none of the Windows recorder's sections
// (game switching, screenshots, game detection). Audio: the output, microphone and separate tracks, instead of
// Windows' per-app audio and microphone effects (see audioPage). Quality: no GPU picker (gpu-screen-recorder records on the GPU of
// the monitor), and gpu-screen-recorder's options under Encoder and Codec.
/** A renderer patch that hides parts of Medal's pages by their element ids (settings rows carry their anchor id) */
const hideIds = ids => code => `document.head.append(Object.assign(document.createElement("style"),{textContent:${JSON.stringify(ids.map(i => `#${i}`).join(",") + "{display:none!important}")}}));${code}`;
/** A patch that drops a settings page's link from the settings menu */
const hideSettingsLink = (name, page) => [`no ${name} page`, new RegExp(`(\\(0,\\w+\\.jsx\\)\\(\\w+,\\{to:"/settings/${page}")`), "!1&&$1"];

// One Recording page: with Windows' options gone, Capture Hotkeys, Recorder Settings, Quality and Audio each have little
// left, so Capture Hotkeys (where Settings opens) becomes "Linux Recording" and shows the other three below its hotkeys, each
// without its own page and header; their links leave the settings menu. Their own routes still work, for Medal's links
// and settings search.
const RECORDING_PAGES = ["RecorderSettings", "Quality", "Audio"];

// --- Settings search ---

const RECORDING_PATH = "/settings/capture-hotkeys", RECORDING_LABEL = "Linux Recording";
/** Medal's pages that are now on Linux Recording */
const MOVED_PAGES = ["/settings/recorder-settings", "/settings/quality", "/settings/audio"];

/**
 * Medal's search results (built in renderer.min.js) for Recorder Settings, Quality and Audio open Linux Recording,
 * where those sections now are, and say they're on it.
 */
function searchResults(code) {
    const page = /path:(\w+)\.path,(anchorId:null,kind:"page",parentLabels:)\[\],displayLabel:(\w+),/;
    const row = /path:(\w+)\.path,(anchorId:\w+\.anchorId,kind:"row",parentLabels:)(\[\w+\(\w+,\1\.label\),\w+\(\w+,\w+\.label\)\])/;
    if (!page.test(code) || !row.test(code)) return code;
    const helpers = `var __medalLinuxSearchPath=p=>${JSON.stringify(MOVED_PAGES)}.includes(p)?${JSON.stringify(RECORDING_PATH)}:p,`
        + `__medalLinuxOurs=p=>__medalLinuxSearchPath(p)===${JSON.stringify(RECORDING_PATH)},`
        + `__medalLinuxSearchParents=(p,l)=>__medalLinuxOurs(p)?(l.length?[${JSON.stringify(RECORDING_LABEL)},...l.slice(1)]:p===${JSON.stringify(RECORDING_PATH)}?[]:[${JSON.stringify(RECORDING_LABEL)}]):l,`
        + `__medalLinuxSearchLabel=(p,l)=>p===${JSON.stringify(RECORDING_PATH)}?${JSON.stringify(RECORDING_LABEL)}:l;`;
    return helpers + code
        .replace(page, "path:__medalLinuxSearchPath($1.path),$2__medalLinuxSearchParents($1.path,[]),displayLabel:__medalLinuxSearchLabel($1.path,$3),")
        .replace(row, "path:__medalLinuxSearchPath($1.path),$2__medalLinuxSearchParents($1.path,$3)");
}

/**
 * Recorder Settings' sections that aren't on Linux Recording ("only the recording mode"), so not searchable either:
 * game switching (one game is recorded), screenshots, Medal's game detection (ours is linux-games) and encoding
 * (gpu-screen-recorder's own). By section: Encoding's frame rate mode row is also Advanced's, which stays.
 */
const SEARCH_HIDDEN = ["game-switching", "screenshots", "game-detection", "encoding"];

/** Our own settings on Linux Recording, as entries of Medal's settings search: [section, anchor, label, description, keywords] */
const SEARCH_ROWS = [
    ["Recorder Settings", "linux-recording-mode", "Only record the game", "Record the desktop, only the game, or nothing",
        ["desktop", "record desktop", "desktop recording", "always record", "only record games", "only games", "game launch", "record on game launch",
            "screen recording on app start", "record when no game", "game capture", "window capture", "record window", "only game", "game screen",
            "hide notifications", "share app", "game window", "pick window"]],
    ["Recorder Settings", "linux-full-session", "Long recording", "Automatically record full game sessions, and how much to record",
        ["long recording", "session", "full session", "full session recording", "game session", "record session", "auto record", "segment toggle"]],
    ["Recorder Settings", "linux-monitor", "Monitor", "The monitor Medal records", ["screen", "display", "capture source", "record screen"]],
    ["Recorder Settings", "linux-games", "Game detection", "Games Medal finds, and programs you add as games",
        ["add a running program", "add game", "game not detected", "waiting for game", "Wine", "Proton", "Lutris", "Heroic", "Bottles", "Steam"]],
    ["Quality", "linux-quality-presets", "Video quality", "gpu-screen-recorder's quality presets",
        ["preset", "quality preset", "constant bitrate", "constant quality", "medium", "high", "very high", "ultra", "bitrate", "resolution", "fps"]],
    ["Quality", "linux-gpu-screen-recorder", "gpu-screen-recorder", "Color range and audio codec",
        ["color range", "colour range", "audio codec", "AAC", "Opus", "encoder"]],
    ["Audio", "linux-audio-output", "Output", "What you hear, recorded in your clips", ["speakers", "headphones", "desktop audio", "game audio", "sound"]],
    ["Audio", "linux-audio-input", "Microphone", "The microphone recorded in your clips", ["mic", "input", "voice"]],
    ["Audio", "linux-audio-separate-tracks", "Separate Audio Tracks", "Your microphone and what you hear on tracks of their own",
        ["tracks", "multitrack", "mute microphone"]],
    ["Input overlay", "linux-overlay-enabled", "Input overlay", "Show your keyboard, mouse or DualSense controller inputs in your clips",
        ["keyboard overlay", "controller overlay", "dualsense overlay", "mouse overlay", "keystrokes", "show keys", "show input", "input overlay", "overlay"]],
];
const searchEntries = () => SEARCH_ROWS.map(([section, anchorId, label, description, keywords]) => ({
    id: `${RECORDING_PATH}#${anchorId}`, path: RECORDING_PATH, anchorId, kind: "row", parentLabels: [RECORDING_LABEL, section],
    displayLabel: label, searchableLabel: [label, ...keywords], searchableDescription: [description],
}));

/** Medal's list of search entries (renderer.min.js) gets ours first, as MedalMod adds its own */
function searchList(code) {
    const list = /(storageSettingsV2:\w+=!1\}=\{\}\)=>\[)/;
    if (!list.test(code)) return code;
    return `var __medalLinuxSearchEntries=()=>${JSON.stringify(searchEntries())};` + code.replace(list, "$1...__medalLinuxSearchEntries(),");
}

/**
 * Medal's links to a moved page (the top bar menu's Quality, Audio source and Recorder Settings, and others) open Linux
 * Recording at the same section; its anchors are Medal's own, but for the audio ones, which are ours.
 */
const MOVED_ANCHORS = { "/settings/recorder-settings": "recording-mode", "/settings/quality": "recording-quality", "/settings/audio": "linux-audio",
    "audio-devices": "linux-audio", microphone: "linux-audio-input" };
// Medal's router is in memory (globalThis.dataRouter); the window's hash says which section Linux Recording scrolls to
/** Code that opens Linux Recording at a section (an element's id): the hash, then Medal's router if it's elsewhere */
const OPEN_SECTION = id => `(location.hash="#",location.hash="#${RECORDING_PATH}#${id}",globalThis.dataRouter?.promise.then(r=>r.state.location.pathname!=="${RECORDING_PATH}"&&r.navigate("${RECORDING_PATH}")))`;
const MOVED_REDIRECT = `var __medalLinuxMoved=()=>{globalThis.dataRouter.promise.then(r=>{const{pathname,hash}=r.state.location,anchor=decodeURIComponent(hash.slice(1)),m=${JSON.stringify(MOVED_ANCHORS)};`
    + `const a=m[anchor]||anchor||m[pathname]||"";location.hash="#${RECORDING_PATH}"+(a?"#"+a:"");r.navigate("${RECORDING_PATH}",{replace:!0})});return null};`;

/** Lets a settings page render as just its sections (`bare`), for the Recording page; opened as a page, it's Linux Recording */
function barePage(code) {
    // (the component may have a body first: {const t=...;return ...})
    const page = /([,;]\w+)=\(\)=>(\{const [^;{}]+;return)?\(0,(\w+)\.jsxs\)\((\w+),\{children:\[(\(0,\3\.jsx\)\(\w+,\{icon:\(0,\3\.jsx\)\(\w+,\{shape:"[\w-]+",size:64)/;
    if (!page.test(code)) return code;
    return MOVED_REDIRECT + code.replace(page, "$1=p=>$2!p?.bare?(0,$3.jsx)(__medalLinuxMoved,{}):(0,$3.jsxs)($3.Fragment,{children:[null&&$5");
}

/** Capture Hotkeys as the Recording page: its title and description, then RECORDING_PAGES' sections */
function recordingPage(code) {
    const end = /\]\}\);export\{/;
    const title = /title:\(0,\w+\.jsx\)\(\w+,\{id:"capture-hotkeys",defaultMessage:\[\{type:0,value:"Capture Hotkeys"\}\]\}\)/;
    const description = /id:"capture-hotkeys-header-desc-v2",defaultMessage:\[\{type:0,value:"[^"]*"\}/;
    const J = code.match(/\(0,(\w+)\.jsxs\)\(\w+,\{children:\[\(0,\w+\.jsx\)\(\w+,\{icon:/)?.[1];
    const R = code.match(/\(0,(\w+)\.useState\)/)?.[1];
    if (!J || !R || !end.test(code) || !title.test(code) || !description.test(code)) return code;
    const imports = RECORDING_PAGES.map(p => `import("./renderer-${p}.js")`).join(",");
    const component = `var __medalLinuxPages=()=>{const[m,setM]=${R}.useState(null);`
        + `${R}.useEffect(()=>{Promise.all([${imports}]).then(setM,e=>console.error("[medal-linux] Could not load the recording settings",e))},[]);`
        // a search result's row: Medal scrolls to it before the sections have loaded, so this does once they have
        + `${R}.useEffect(()=>{if(!m)return;let t;const go=()=>{clearInterval(t);clearTimeout(t);const a=decodeURIComponent(location.hash.split("#")[2]||"");if(!a)return;let n=0;`
        + `t=setInterval(()=>{const el=document.getElementById(a);if(el||++n>60){clearInterval(t);el?.scrollIntoView({block:"start",behavior:"smooth"});`
        // and again once the sections above it have loaded what they show
        + `el&&(t=setTimeout(()=>el.scrollIntoView({block:"start",behavior:"smooth"}),800))}},50)};`
        + `go();addEventListener("hashchange",go);return()=>{clearInterval(t);clearTimeout(t);removeEventListener("hashchange",go)}},[m]);`
        + `return m&&(0,${J}.jsx)(${J}.Fragment,{children:m.map((x,i)=>(0,${J}.jsx)(x.default,{bare:!0},i))})};`;
    return component + code
        .replace(title, 'title:"Linux Recording"')
        .replace(description, 'id:"linux-recording-description",defaultMessage:[{type:0,value:"Your clip hotkeys, what Medal records, and its quality and audio. "}')
        .replace(end, `,(0,${J}.jsx)(__medalLinuxPages,{})]});export{`);
}

/**
 * Medal's video editor renders at 10–25 Mbps, 15 by default, less than a 40 Mbps clip. Its Bitrate list also gets
 * steps up to the clip's own bitrate (the highest of the editor's videos: their video stream's, or their size over
 * their length), plus that one, and starts at the clip's bitrate, or the step below it. The default stays 15 for
 * clips below it. The editor's engine is the one its element hands out when the render options open (the chunk's
 * own copy of Rendley stays empty), so that's where the clip's bitrate is read, into __medalLinuxClipRate.
 */
const EDITOR_RATES = "__medalLinuxRates";
function editorBitrates(code) {
    const def = /(BITRATE_OPTIONS=\[\{value:1e7,label:"10"\}[^\]]*\])/;
    const engine = /(const (\w+)=\(await \w+\.getEngine\(\)\)\.getInstance\(\),)(\w+=\2\.getDisplay\(\),\w+=\2\.getSettings\(\))/;
    const pick = /(const (\w+)=)BITRATE_OPTIONS\.find\((\w+)=>\3\.value===(\w+)\.bitrate\)\?\.value\|\|15e6;/;
    if (!def.test(code) || !engine.test(code) || !pick.test(code)) return code;
    const clipRate = "__medalLinuxClipRateOf=e=>{let m=0;try{for(const d of Object.values(e.getLibrary().media??{})){if(d?.type!==\"video\")continue;" +
        "const v=d.metadata?.streams?.find(s=>s.type===\"video\")?.bitrate;m=Math.max(m,v>0?v/1e6:d.size>0&&d.duration>0?d.size*8/d.duration/1e6:0)}}catch{}return m}";
    const rates = `${EDITOR_RATES}=o=>{const c=Math.round(globalThis.__medalLinuxClipRate||0),` +
        `v=[...new Set([...o.map(x=>x.value/1e6),30,40,50,60,80,100,...(c>25?[c]:[])])].filter(x=>x<=Math.max(25,c)).sort((a,b)=>a-b);` +
        `return Object.assign(v.map(x=>({value:x*1e6,label:String(x)})),{clip:c})}`;
    return code.replace(def, `$1,${clipRate},${rates}`)
        .replace(engine, "$1__mlr=(globalThis.__medalLinuxClipRate=__medalLinuxClipRateOf($2)),$3")
        // the clip's own bitrate unless one was picked (Medal starts the editor at 15)
        .replace(pick, `$1(r=>($4.bitrate!==15e6&&r.find($3=>$3.value===$4.bitrate)?.value)||(r.clip>15?r.filter(x=>x.value<=r.clip*1e6).at(-1).value:15e6))(${EDITOR_RATES}(BITRATE_OPTIONS));`)
        .replace(/BITRATE_OPTIONS\.map\(/g, `${EDITOR_RATES}(BITRATE_OPTIONS).map(`);
}

/** Medal's settings behind the Advanced page's rows that do nothing on Linux */
const ADVANCED_HIDDEN = ["AdvancedWindowCapture", "ExperimentalCapture", "HDRCompatibility", "ForceWindowCapture", "AspectRatio",
    "TitleManualClipsFromEvents", "SDKMode"];

/** A penguin for Linux OS Settings' page (Medal's icons have none), drawn in the icon's color */
const PENGUIN = '<g fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M32 6c-7 0-11 5.5-11 12.5 0 3.5-1.2 6-4 10.5S12 38 12 44c0 7.5 8 13 20 13s20-5.5 20-13c0-6-2.2-10.5-5-15s-4-7-4-10.5C43 11.5 39 6 32 6z"/>' +
    '<path d="M24.5 31c-2 4-3 8-3 12 0 5 4.5 8 10.5 8s10.5-3 10.5-8c0-4-1-8-3-12"/><path d="M28 23.5l4 3 4-3"/></g>' +
    '<g fill="currentColor"><circle cx="28" cy="17" r="2.2"/><circle cx="36" cy="17" r="2.2"/></g>';

/** The chunk with Medal's Recording Mode (its bundler names a chunk after any one of the modules in it) */
const MODES_CHUNK = "renderer-help-tooltip.js";

/**
 * The Recording Mode chunk's "How much to record" component (Medal's Capture Limit by Time/noLimit controls) is
 * internal to it. Export it too, so Linux Recording's long recording settings use Medal's own controls.
 */
function exportHelpTooltip(code) {
    const exp = code.match(/export\{(\w+) as t\}/);
    const capture = code.match(/\.FULL_SESSION&&!\w+&&\(0,\w+\.jsx\)\("div",\{className:"ml-8",children:\(0,\w+\.jsx\)\((\w+),\{\}\)\}\)/);
    if (!exp || !capture || exp[1] === capture[1]) return code;
    return code.replace(exp[0], `export{${exp[1]} as t,${capture[1]} as u}`);
}

const UI_PATCHES = {
    [`chunks/${MODES_CHUNK}`]: [
        ["export How much to record", exportHelpTooltip],
    ],
    "chunks/renderer-RecorderSettings.js": [
        ["sections only on the Recording page", barePage],
        // the first section (Recording Mode), without those after it: game switching, screenshots, game detection, encoding
        ["only the recording mode", /(\(0,(\w+)\.jsx\)\([\w$]+,\{\}\))(?:,\(0,\2\.jsx\)\([\w$]+,\{\}\))+\]\}\);export\{/, "$1]});export{"],
        ["Recording Mode: desktop, only the game, or off", recorderModesPage],
        ["the monitor to record", recorderMonitorPage],
        ["game detection", recorderGamesPage],
    ],
    "chunks/renderer-Quality.js": [["gpu-screen-recorder options", qualityPage], ["sections only on the Recording page", barePage]],
    // the Bitrate list gets gpu-screen-recorder's recommended 40 Mbps (Medal's goes from 30 to 50), and its warning
    // colors start at 50, as Medal's warning under it does on Linux (qualityPage)
    "chunks/renderer-VideoEditor.2.js": [["render bitrates up to the clip's", editorBitrates]],
    "chunks/renderer-QualityWarningList.js": [
        ["40 Mbps in the bitrate list", /(\w+=\w+\?\w+\(\w+\.maxBitrateMbps\):)(\w+)(;return\(0,\w+\.jsx\)\(\w+,\{label:\(0,\w+\.jsx\)\(\w+,\{children:\(0,\w+\.jsx\)\(\w+,\{id:"bitrate")/,
            "$1[...new Set([...$2,40])].sort((a,b)=>a-b)$3"],
        ["bitrate colors from 50 Mbps", /(\w+)=30,(\w+)=70,(\w+=\w+=>\{if\(\w+>=\2\)return"text-danger-300";if\(\w+>=\1\))/, "$1=50,$2=70,$3"],
    ],
    // pages for what the recorder can't do: webcam/keyboard overlays, auto clipping, per-game settings
    "chunks/renderer-SettingsLayout.js": [
        hideSettingsLink("Video Overlays", "video-overlays"),
        hideSettingsLink("Auto Clipping", "auto-clipping"),
        hideSettingsLink("Custom Game Settings", "custom-game-settings"),
        // its one row that works, the monitor, is on the Quality page and in the top bar's menu
        hideSettingsLink("Screen Recording", "screen-recording"),
        // on the Recording page (Capture Hotkeys) instead
        hideSettingsLink("Recorder Settings", "recorder-settings"),
        hideSettingsLink("Quality", "quality"),
        hideSettingsLink("Audio", "audio"),
        ["Capture Hotkeys is Linux Recording", /(\{to:"\/settings\/capture-hotkeys",children:)\(0,\w+\.jsx\)\(\w+,\{id:"capture-hotkeys",defaultMessage:\[\{type:0,value:"Capture Hotkeys"\}\]\}\)/, '$1"Linux Recording"'],
        ["Windows OS Settings is Linux OS Settings", /(\{to:"\/settings\/windows-os-settings",children:)\(0,\w+\.jsx\)\(\w+,\{id:"windows-os-settings",defaultMessage:\[\{type:0,value:"Windows OS Settings"\}\]\}\)/, '$1"Linux OS Settings"'],
    ],
    // its page: a Linux title, description and icon (Medal has none, so a penguin of our own)
    "chunks/renderer-WindowsSettings.js": [
        ["a Linux icon", /\(0,(\w+)\.jsx\)\(\w+,\{shape:"social-windows",size:64,className:"text-foreground-500"\}\)/,
            `(0,$1.jsx)("svg",{viewBox:"0 0 64 64",width:64,height:64,className:"text-foreground-500",dangerouslySetInnerHTML:{__html:${JSON.stringify(PENGUIN)}}})`],
    ],
    "chunks/renderer-CaptureHotkeys.js": [
        ["the Recording page", recordingPage],
        ["only Clip and Long Recording in Add Hotkey", /(,\w+=\w+\?(\w+)\.filter\(\w+=>!\w+\.has\(\w+\)\):\2)(,\w+=\w+=>\{const \w+=\w+===(\w+)\.CLIP\?)/,
            "$1.filter(x=>x===$4.CLIP||x===$4.SEGMENT_TOGGLE)$3"],
    ],
    "renderer.min.js": [
        ["no Auto Clip in the top bar", /(=\(\{category:\w+,gameModeId:\w+,recorderMode:\w+\}\)=>\{)(const\[\w+,\w+\]=\(0,\w+\.useState\)\(!1\),\{value:\w+\}=\w+\(\w+\.ICYMIEnabled\))/,
            "$1return null;$2"],
        // hotkeys: clips and long recordings (no bookmarks or screenshots), everywhere Medal lists them (the
        // settings page, the top bar), and only Clip or Long Recording in Add Hotkey (renderer-CaptureHotkeys.js)
        ["clip and long recording hotkeys", /(=\(\)=>\{const\{value:(\w+)\}=\w+\(\w+\.Hotkeys\);return Array\.isArray\(\2\)\?)\2(:\w+\})/,
            '$1$2.filter(h=>/^(clip|segment_toggle)(;|$)/.test(String(h?.action)))$3'],
        ["search results on Linux Recording", searchResults],
        // as Medal hides its developer settings from search: a condition that's never met (a row's section is the
        // last of its parent labels)
        ["no hidden sections in search", /(,\w+\(\w+,([\w$]+)\.label\)\][^{}]*?visibleWhen:)([\w$]+)\.visibleWhen\}/,
            `$1${JSON.stringify(SEARCH_HIDDEN)}.includes($2.anchorId)?{settingKey:"DevelopmentMode",matches:()=>!1}:$3.visibleWhen}`],
        // voice clipping (a Windows speech model), screen recording on start / switching to game capture (it's
        // always the monitor), and sounds for bookmarks, screenshots, sessions and auto clips
        ["our settings in search", searchList],
        ["monitor and microphone in the top bar's menu", statusMenu],
        ["\"Is this the game?\" after a game's window is picked", windowQuestionDialog],
        ["Linux OS Settings' title and description", /(path:"\/settings\/windows-os-settings",label:\w+\(\{id:)"windows-os-settings",defaultMessage:\[\{type:0,value:"Windows OS Settings"\}\]\}\),description:\w+\(\{id:"manage-windows-os-settings-header-description-v2",defaultMessage:\[[^\]]*\]\}\]\}\)/,
            (m, head) => `${head}"linux-os-settings",defaultMessage:[{type:0,value:"Linux OS Settings"}]}),description:${m.match(/description:(\w+)\(/)[1]}({id:"linux-os-settings-description",defaultMessage:[{type:0,value:"How Medal starts and runs on your Linux desktop."}]})`],
        ["hidden rows", hideIds(["voice-clipping", "screen-recording-on-app-start", "switch-to-game-recording-on-game-launch",
            "bookmark-saved", "screenshot-saved", "auto-clipping-sound-alerts"])],
    ],
    // Advanced: Windows' capture modes, an aspect ratio gpu-screen-recorder doesn't take, clip names from game events
    // (the Linux recorder sends none) and Medal's game SDK. Their rows render nothing (as Medal's own CFR row can), so
    // no empty row or divider line is left
    "chunks/renderer-Advanced.js": [
        ["no Windows-only rows", new RegExp(`(=\\(\\)=>\\{)(const\\{value:\\w+,set:\\w+,loading:\\w+\\}=\\w+\\(\\w+\\.(?:${ADVANCED_HIDDEN.join("|")})\\))`, "g"),
            "$1return null;$2"],
    ],
    "chunks/renderer-Audio.js": [["output, microphone and separate tracks", audioPage], ["sections only on the Recording page", barePage]],
    // Medal reads track titles as ffprobe's "title"; ffmpeg 8 and later call a track's title "name"
    "main.min.js": [
        ["audio track titles", /(audioStreams:(\w+)\.streams\.map\((\w+)=>\3\.codec_type!=="audio"\?null:\{index:\3\.index,title:\3\.tags\?\.title)/,
            "$1??$3.tags?.name"],
    ],
};

/**
 * The Audio page: instead of Windows' audio and microphone sections, the output and microphone to record and
 * Separate Audio Tracks, which it gets from and saves to the recorder. If Medal's page changed, a note on what's recorded.
 */
function audioPage(code) {
    const end = /,\(0,(\w+)\.jsx\)\(\w+,\{\}\),\(0,\1\.jsx\)\(\w+,\{\}\)\]\}\);export\{/;
    const J = code.match(end)?.[1];
    if (!J) return code;
    // Medal's names in the minified page: React, its settings section and rows, select and switch
    const react = code.match(/\(0,(\w+)\.useState\)/);
    const section = code.match(/\(0,\w+\.jsxs\)\((\w+),\{id:\w+\.anchorId,header:\(0,\w+\.jsx\)\((\w+),\{children:/);
    const row = code.match(/\(0,\w+\.jsx\)\((\w+),\{id:\w+\.anchorId,title:\(0,\w+\.jsx\)\((\w+),\{children:\(0,\w+\.jsx\)\(\w+,\{\.\.\.\w+\.label\}\)\}\),description:\(0,\w+\.jsx\)\((\w+),\{children:\(0,\w+\.jsx\)\(\w+,\{\.\.\.\w+\.description\}\)\}\),handler:\(0,\w+\.jsx\)\((\w+),\{children:\(0,\w+\.jsx\)\((\w+),\{checked:/);
    const select = code.match(/\(0,\w+\.jsxs\)\((\w+),\{value:\w+,onValueChange:\w+,children:\[\(0,\w+\.jsx\)\((\w+),\{"aria-labelledby":\w+,className:"w-72",children:\(0,\w+\.jsx\)\((\w+),\{children:/);
    const items = code.match(/\(0,\w+\.jsx\)\((\w+),\{children:\w+\.map\(\(\w+,\w+\)=>\(0,\w+\.jsx\)\((\w+),\{value:\w+,children:/);
    if (!react || !section || !row || !select || !items) {
        return code.replace(end, `,(0,${J}.jsx)("div",{className:"flex flex-col gap-2 rounded-lg bg-neutral-0/4 p-4 text-sm",children:[`
            + `(0,${J}.jsx)("span",{className:"font-medium text-foreground-0",children:"Your speakers and your microphone"}),`
            + `(0,${J}.jsx)("span",{className:"text-foreground-300",children:"On Linux, clips record what you hear (your default output) and your microphone (your default input). Pick those devices and their volume in your desktop's sound settings."})]})]});export{`);
    }
    const [, R] = react, [, Section, Header] = section, [, Row, Title, Desc, Handler, Switch] = row;
    const [, Select, Trigger, Value] = select, [, Content, Item] = items;
    const x = (type, props) => `(0,${J}.jsx)(${type},${props})`;
    const setting = (id, title, desc, handler) => x(Row, `{id:${JSON.stringify(id)},title:${x(Title, `{children:${JSON.stringify(title)}}`)},description:${x(Desc, `{children:${JSON.stringify(desc)}}`)},handler:${handler}}`);
    const pick = (key, list, title, desc) => setting(`linux-audio-${key}`, title, desc,
        x(Handler, `{children:d=>(0,${J}.jsxs)(${Select},{value:o.values.${key},onValueChange:v=>change("${key}",v),children:[`
            + x(Trigger, `{"aria-labelledby":d,className:"w-72",children:${x(Value, `{children:(o.${list}.find(c=>c.value===o.values.${key})||{label:o.values.${key}}).label}`)}}`)
            + `,${x(Content, `{children:o.${list}.map(c=>${x(Item, "{value:c.value,children:c.label},c.value")})}`)}]})}`));
    const component = `var __medalLinuxAudio=()=>{const[o,setO]=${R}.useState(null);${loadOptions(R, "linuxAudioOptions")}`
        + `if(!o)return null;const change=(k,v)=>{setO({...o,values:{...o.values,[k]:v}});MedalIPC.sendRecorderWSRequest("linuxSetAudioOption",{key:k,value:v}).then(r=>r&&setO(r))};`
        + `return(0,${J}.jsxs)(${Section},{id:"linux-audio",header:${x(Header, '{children:"Audio"}')},children:[`
        + pick("output", "outputs", "Output", "What you hear. System default follows your desktop's sound settings.") + ","
        + pick("input", "inputs", "Microphone", "The microphone to record. System default follows your desktop's sound settings.") + ","
        + setting("linux-audio-separate-tracks", "Separate Audio Tracks",
            "Also saves what you hear and your microphone on tracks of their own, so you can mute or turn down either one in Medal's editor. Players play the mixed track.",
            x(Handler, `{children:${x(Switch, `{checked:o.values.separateTracks,onCheckedChange:v=>change("separateTracks",v)}`)}}`))
        + `]})};`;
    // Input overlay: keyboard/mouse/DualSense artwork baked into clips by the recorder, settings from recorder.json
    const pickOverlay = (id, title, desc, key, list, numeric = false) => setting(id, title, desc,
        x(Handler, `{children:d=>(0,${J}.jsxs)(${Select},{value:String(o.values.${key}),onValueChange:v=>change("${key}",${numeric ? "Number(v)" : "v"}),children:[`
            + x(Trigger, `{"aria-labelledby":d,className:"w-56",children:${x(Value, `{children:(o.${list}.find(c=>String(c.value)===String(o.values.${key}))||{label:String(o.values.${key})}).label}`)}}`)
            + `,${x(Content, `{children:o.${list}.map(c=>${x(Item, "{value:String(c.value),children:c.label},c.value")})}`)}]})}`));
    const posRow = setting("linux-overlay-position", "Position", "Which corner of your clips the overlay is in.",
        x(Handler, `{children:(0,${J}.jsx)("div",{className:"grid grid-cols-2 gap-1.5",role:"group","aria-label":"Overlay position",children:o.positions.map(p=>`
            + `(0,${J}.jsx)("button",{type:"button",onClick:()=>change("position",p.value),"aria-pressed":o.values.position===p.value,title:p.label,`
            + `className:"h-9 w-20 rounded-md border text-xs "+(o.values.position===p.value?"border-success-500 bg-success-500/20 text-foreground-0":"border-stroke-0/16 text-foreground-300 hover:border-stroke-0/32"),children:p.label},p.value))})}`));
    const previewBox = x('"div"', `{className:"flex flex-col gap-2 rounded-lg bg-neutral-0/4 p-4",children:[`
        + x('"span"', '{className:"text-sm font-medium text-foreground-0",children:"Preview"}')
        + `,o.previews&&o.previews[o.values.layout]&&${x('"img"', '{src:o.previews[o.values.layout],alt:"",className:"max-h-32 w-auto self-start rounded-md",style:{maxWidth:"100%"}}')}`
        + `,${x('"span"', '{className:"text-xs text-foreground-300",children:"The overlay is drawn into clips while Medal records."}')}]}`);
    const noticeBox = (message, detail) => x('"div"', `{className:"flex flex-col gap-1 rounded-lg bg-danger-500/10 p-4 text-sm text-danger-300",children:[`
        + x('"span"', `{className:"font-medium",children:${message}}`)
        + (detail ? `,${x('"span"', `{className:"whitespace-pre-wrap text-xs text-foreground-300",children:${detail}}`)}` : "")
        + `]}`);
    const notices = [
        `!o.pluginAvailable&&${noticeBox(JSON.stringify("The overlay plugin isn't installed. Run install.sh again."), null)}`,
        `o.permission&&!o.permission.ok&&${noticeBox("o.permission.message", "o.permission.manual")}`,
        `o.error&&${noticeBox('"Overlay error: "+o.error', null)}`,
    ];
    const overlayComponent = `var __medalLinuxOverlay=()=>{const[o,setO]=${R}.useState(null);${loadOptions(R, "linuxOverlayOptions", "medal-linux-overlay")}`
        + `if(!o)return null;const change=(k,v)=>{setO({...o,values:{...o.values,[k]:v}});MedalIPC.sendRecorderWSRequest("linuxSetOverlayOption",{key:k,value:v}).then(r=>r&&setO(r))};`
        + `return(0,${J}.jsxs)(${Section},{id:"linux-overlay",header:${x(Header, '{children:"Input overlay"}')},children:[`
        + setting("linux-overlay-enabled", "Input overlay", "Show your keyboard, mouse or DualSense controller inputs in your clips.",
            x(Handler, `{children:${x(Switch, '{checked:o.values.enabled,onCheckedChange:v=>change("enabled",v)}')}}`)) + ","
        + pickOverlay("linux-overlay-layout", "Layout", "Which keys or controller the overlay shows.", "layout", "layouts") + ","
        + posRow + ","
        + pickOverlay("linux-overlay-size", "Size", "The overlay's height, as a percentage of your video's height.", "heightPercent", "sizes", true) + ","
        + previewBox + "," + notices.join(",")
        + `]})};`;
    return component + overlayComponent + code.replace(end, `,(0,${J}.jsx)(__medalLinuxAudio,{}),(0,${J}.jsx)(__medalLinuxOverlay,{})]});export{`);
}

/**
 * The top bar's recorder menu (click "Waiting for game"): Video capture source (Windows' game or desktop capture) becomes
 * the monitor to record, and Microphone source (Windows' devices) the microphone the recorder records, both the
 * recorder's own choices; with only the game recorded (Wayland), the game's window instead of the monitor. Under it,
 * the Recording mode (as on Linux Recording), with Medal's arrow button to go change it there. The "waiting for game"
 * box no longer opens Windows' game and desktop picker.
 */
function statusMenu(code) {
    // Medal's names: the menu, its capture source and microphone rows, and the row, icon, label and select components
    const menu = code.match(/,[\w$]+=\(\{category:[\w$]+,onClose:[\w$]+,onOpenCaptureSource:[\w$]+\}\)=>\(0,([\w$]+)\.jsxs\)\([\w$]+,\{children:\[[^\]]*?\(0,\1\.jsx\)\(([\w$]+),\{category:[\w$]+,onOpenCaptureSource:[\w$]+\}\),[^\]]*?\(0,\1\.jsx\)\(([\w$]+),\{\}\),\(0,\1\.jsx\)\([\w$]+,\{onClose:[\w$]+\}\),\(0,\1\.jsx\)\([\w$]+,\{onClose:[\w$]+\}\)\]\}\)/);
    const mic = code.match(/,(\w+)=\(\)=>\{const\{value:\w+,set:\w+,loading:\w+\}=\w+\(\w+\.MicEnabled\)/);
    const row = code.match(/\(0,(\w+)\.jsx\)\((\w+),\{label:\(0,\1\.jsxs\)\("div",\{className:"flex items-center gap-1 overflow-hidden",children:\[\(0,\1\.jsx\)\((\w+),\{shape:"microphone-filled",size:20,className:"text-foreground-0"\}\),\(0,\1\.jsx\)\((\w+),\{className:"whitespace-normal"/);
    const select = code.match(/handler:\w+&&\(0,(\w+)\.jsxs\)\((\w+),\{className:\w+\?"w-44":"w-32",children:\[\(0,\1\.jsxs\)\((\w+),\{value:\w+\?\w+:\w+,onValueChange:\w+,children:\[\(0,\1\.jsx\)\((\w+),\{id:\w+,"aria-label":.{0,200}?,className:"h-8 w-full",children:\(0,\1\.jsx\)\((\w+),\{className:"text-xs"/);
    const items = code.match(/\(0,\w+\.jsxs\)\((\w+),\{className:"min-w-max whitespace-nowrap",side:"bottom",sideOffset:6,align:"end",children:\[\(0,\w+\.jsx\)\((\w+),\{className:"text-xs",value:/);
    const react = code.match(/\(0,(\w+)\.useState\)\(!1\),\w+=\w+\(\),\w+=\w+==="Auto"/);
    // the waiting box, after which goes "Add a running program"; the menu gives it onClose
    const waiting = /(=\(\{onOpenCaptureSource:\w+)(\}\)=>\{const\{activeGames:(\w+),currentPlayingGame:\w+\}=\w+\(\),\{value:\w+\}=\w+\(\w+\.RecordingEnabled\),\w+=)\w+\(\)([^;]*;return \3\.length===0\?)(\(0,\w+\.jsx\)\(\w+,\{onClick:[^{}]*?className:\w+\([^()]*\)\}\))/;
    if (!menu || !mic || mic[1] !== menu[3] || !row || !select || !items || !react || !waiting.test(code)) return code;
    const [whole, J, Source, Mic] = menu, [, , Row, Icon, Label] = row, [, , Handler, Select, Trigger, Value] = select, [, Content, Item] = items, [, R] = react;
    const x = (type, props) => `(0,${J}.jsx)(${type},${props})`;
    // a row of the menu with a dropdown, filled from and saved to the recorder
    // previews: what each monitor shows, above its name in the list (fetched when the list opens)
    const selectRow = (name, icon, label, get, set, key, list, previews = false) => `var ${name}=()=>{const[o,setO]=${R}.useState(null);`
        + `const[shots,setShots]=${R}.useState({});const loadShots=()=>${previews ? `MedalIPC.sendRecorderWSRequest("linuxMonitorPreviews",{}).then(r=>r&&setShots(r))` : "0"};`
        + `${loadOptions(R, get)}${R}.useEffect(()=>{loadShots()},[]);if(!o)return null;`
        + `const list=${list},value=o.values.${key},current=list.find(c=>c.value===value);`
        + `const change=v=>{if(v==null||v===value)return;setO({...o,values:{...o.values,${key}:v}});MedalIPC.sendRecorderWSRequest("${set}",{key:"${key}",value:v}).then(r=>r&&setO(r))};`
        + `return ${x(Row, `{label:(0,${J}.jsxs)("div",{className:"flex items-center gap-1 overflow-hidden",children:[${x(Icon, `{shape:"${icon}",size:20,className:"text-foreground-0"}`)},${x(Label, `{className:"whitespace-normal",children:"${label}"}`)}]}),`
            + `handler:${x(Handler, `{className:"w-44",children:(0,${J}.jsxs)(${Select},{value,onValueChange:change,onOpenChange:open=>open&&loadShots(),children:[`
                + x(Trigger, `{"aria-label":"${label}",className:"h-8 w-full",children:${x(Value, `{className:"text-xs",children:current?current.label:value}`)}}`)
                + `,${x(Content, `{className:"min-w-max whitespace-nowrap",side:"bottom",sideOffset:6,align:"end",children:list.map(c=>${x(Item, `{className:"text-xs",value:c.value,children:shots[c.value]?(0,${J}.jsxs)("span",{className:"flex flex-col gap-1 py-1",children:[`
                    + `${x('"img"', '{src:shots[c.value],alt:"",className:"aspect-video rounded-md object-cover",style:{width:192}}')},c.label]}):c.label},c.value`)})}`)}]})}`)}}`)}};`;
    const components = selectRow("__medalLinuxMonitor", "screen-recording-filled", "Monitor", "linuxRecorderOptions", "linuxSetRecorderOption", "monitor",
        `(o.fields.find(f=>f.key==="monitor")||{choices:[]}).choices`, true)
        + selectRow("__medalLinuxMic", "microphone-filled", "Microphone", "linuxAudioOptions", "linuxSetAudioOption", "input", "o.inputs");
    // Recording mode, as on Linux Recording (desktop, only the game, or off) with Medal's arrow button to go change it
    // there; with only the game, a note that not every game is detected. In place of Record Desktop's old switch.
    const arrow = code.match(/handler:\(0,(\w+)\.jsx\)\((\w+),\{size:"xs",onClick:\w+,variant:"secondary-ghost",children:\(0,\1\.jsx\)\(\w+,\{shape:"arrow-right"/);
    const enabled = code.match(/\{value:\w+\}=(\w+)\((\w+)\.RecordingEnabled\)/);
    const rowOf = (shape, label, handler) => x(Row, `{label:(0,${J}.jsxs)("div",{className:"flex items-center gap-1 overflow-hidden",children:[${x(Icon, `{shape:"${shape}",size:20,className:"text-foreground-0"}`)},${x(Label, `{className:"whitespace-normal",children:"${label}"}`)}]}),handler:${handler}}`);
    const muted = text => x('"span"', `{className:"max-w-44 truncate text-xs text-foreground-300",children:${text}}`);
    const desktop = arrow && enabled ? `var __medalLinuxMode=({onClose})=>{const[o,setO]=${R}.useState(null);`
        + `${DESKTOP_SYNC(R)}const{value:rec}=${enabled[1]}(${enabled[2]}.RecordingEnabled);if(!o)return null;`
        + `const mode=rec===!1?"OFF":o.values.recordDesktop!==!1?"DESKTOP":"GAME",game=!!o.values.gameOnlyAvailable;`
        + `const go=()=>{${OPEN_SECTION("linux-recording-mode")};onClose?.()};`
        + `return(0,${J}.jsxs)("div",{className:"flex flex-col gap-1",children:[`
        + rowOf("recording-filled", "Recording mode", `(0,${J}.jsxs)("div",{className:"flex items-center gap-2",children:[`
            + `${muted('mode==="OFF"?"Recording off":mode==="DESKTOP"?"Record desktop":game?"Only the game":"Only while playing"')},`
            + `${x(arrow[2], `{size:"xs",variant:"secondary-ghost",onClick:go,"aria-label":"Change recording mode",children:${x(Icon, '{shape:"arrow-right",size:20,className:"text-foreground-0"}')}}`)}]})`)
        + `,mode==="GAME"&&${x('"span"', `{className:"px-1 text-xs text-foreground-300",children:${JSON.stringify(DESKTOP_OFF_NOTE)}}`)}]})};`
        // the monitor, or with only the game (Wayland) the game's window: the game and the window it records
        + `var __medalLinuxCapture=()=>{const[o,setO]=${R}.useState(null);${DESKTOP_SYNC(R)}`
        + `${R}.useEffect(()=>{const t=setInterval(()=>MedalIPC.sendRecorderWSRequest("linuxRecorderOptions",{}).then(r=>r&&setO(r)),5000);return()=>clearInterval(t)},[]);`
        + `if(!o)return null;if(!o.values.gameOnly)return ${x("__medalLinuxMonitor", "{}")};const g=o.values.gameWindow,p=o.values.playing;`
        + `return ${rowOf("game-filled", "Game window", muted('g?p+" \\u00b7 \\u201c"+g.title+"\\u201d":p?"Pick "+p+"\u2019s window":"No game running"'))}};` : "";
    // "Add a running program": opens Game detection on Linux Recording with its list of running programs
    const addProgram = `var __medalLinuxAddProgram=({onClose})=>(0,${J}.jsxs)("button",{type:"button",onClick:()=>{globalThis.__medalLinuxOpenAdd=!0;`
        + `dispatchEvent(new Event("medal-linux-add-program"));${OPEN_SECTION("linux-games")};onClose?.()},`
        + `className:"flex w-full cursor-pointer items-center gap-3 rounded-lg bg-neutral-0/4 p-3 text-left hover:bg-neutral-0/8",children:[`
        + `${x('"span"', `{className:"flex shrink-0 items-center justify-center rounded-md bg-neutral-0/8",style:{width:32,height:32},children:${x(Icon, '{shape:"plus",size:18,className:"text-foreground-0"}')}}`)},`
        + `(0,${J}.jsxs)("span",{className:"flex flex-col",children:[${x('"span"', '{className:"text-sm font-medium text-foreground-0",children:"Add a running program"}')},`
        + `${x('"span"', `{className:"text-xs text-foreground-300",children:"Playing a game Medal doesn't find? Pick its program."}`)}]}),`
        + `${x(Icon, '{shape:"chevron-right",size:18,className:"ml-auto text-foreground-300"}')}]});`;
    const [, onClose, onOpen] = whole.match(/\{category:[\w$]+,onClose:([\w$]+),onOpenCaptureSource:([\w$]+)\}/);
    const re = name => name.replace(/\$/g, "\\$");
    const newMenu = whole
        .replace(new RegExp(`\\(0,${re(J)}\\.jsx\\)\\(${re(Source)},\\{category:[\\w$]+,onOpenCaptureSource:[\\w$]+\\}\\)`),
            desktop ? `${x("__medalLinuxCapture", "{}")},${x("__medalLinuxMode", `{onClose:${onClose}}`)}` : x("__medalLinuxMonitor", "{}"))
        .replace(`(0,${J}.jsx)(${Mic},{})`, x("__medalLinuxMic", "{}"))
        .replace(new RegExp(`(\\(0,${re(J)}\\.jsx\\)\\([\\w$]+,\\{onOpenCaptureSource:${re(onOpen)})\\}\\)`), `$1,onClose:${onClose}})`);
    // as Medal does for café guests: the box only says it's waiting, and there's no Add Game card
    return components + desktop + addProgram + code.replace(whole, newMenu)
        .replace(waiting, `$1,onClose:__medalLinuxClose$2!0$4(0,${J}.jsxs)("div",{className:"flex flex-col gap-2",children:[$5,${x("__medalLinuxAddProgram", "{onClose:__medalLinuxClose}")}]})`);
}

/**
 * "Is this {game}?" after a game's window is picked: Medal's own confirmation dialog, mounted next to the top bar's
 * capture source dialog (always there in Medal's window). The recorder says when to look (the medal-linux-game-window
 * event); Yes keeps the window, No picks again. The dialog and its button are in renderer.min.js too.
 */
function windowQuestionDialog(code) {
    const mount = /(\w+)&&\(0,(\w+)\.jsx\)\(\w+,\{defaultTab:\1,recorderMode:/;
    const react = code.match(/\(0,(\w+)\.useState\)\(!1\),\w+=\w+\(\),\w+=\w+==="Auto"/);
    const m = code.match(mount);
    const dialog = code.match(/function ([\w$]+)\(\{onClose:(?:(?!function ).)*?"confirmation-close-header".*?\(([\w$]+),\{"data-testid":"confirmation-cancel-button"/s);
    if (!m || !react || !dialog) return code;
    const [, , J] = m, [, R] = react, [, Dialog, Button] = dialog;
    const x = (type, props) => `(0,${J}.jsx)(${type},${props})`;
    // (looked up outside the component, whose own variables could have the same short names)
    const component = `var __medalLinuxAskUi=()=>({Dialog:${Dialog},Button:${Button}});`
        + `var __medalLinuxWindowAsk=()=>{const[q,setQ]=${R}.useState(null);`
        + `${R}.useEffect(()=>{const load=()=>MedalIPC.sendRecorderWSRequest("linuxGameWindowQuestion",{}).then(r=>setQ(r||null)).catch(()=>{});`
            + `load();addEventListener("medal-linux-game-window",load);return()=>removeEventListener("medal-linux-game-window",load)},[]);`
        + `if(!q)return null;const{Dialog,Button}=__medalLinuxAskUi();`
        + `const answer=ok=>{setQ(null);MedalIPC.sendRecorderWSRequest("linuxGameWindowAnswer",{ok})};`
        + `return ${x("Dialog", `{onClose:()=>answer(!0),hideCloseButton:!0,className:"max-w-[440px]",headerLabel:"Is this "+q.game+"?",`
            + `subHeaderLabel:"Medal is recording the window \u201c"+q.title+"\u201d. Only this window ends up in your clips.",`
            + `buttonRow:(0,${J}.jsxs)("div",{className:"flex w-full flex-row items-center justify-center gap-4",children:[`
            + `${x("Button", '{className:"flex-1",variant:"secondary-ghost",onClick:()=>answer(!1),children:"No, pick again"}')},`
            + `${x("Button", '{className:"flex-1",variant:"primary",onClick:()=>answer(!0),children:"Yes"}')}]})}`)}};`;
    return component + code.replace(mount, `${x("__medalLinuxWindowAsk", "{}")},$&`);
}

/**
 * How a component of Medal's pages loads what it shows from the recorder (into setO). Asked again every 2 seconds while
 * there's no answer (Medal gives up after 10) or gpu-screen-recorder is still listing the monitors or audio devices,
 * which can take long on a slow computer. `event`: asked again then too.
 */
const loadOptions = (R, method, event) => `${R}.useEffect(()=>{let t,on=!0;const load=()=>{clearTimeout(t);`
    + `MedalIPC.sendRecorderWSRequest("${method}",{}).catch(()=>null).then(r=>{if(!on)return;r&&setO(r);clearTimeout(t);if(!r||r.pending)t=setTimeout(load,2000)})};load();`
    + (event ? `addEventListener("${event}",load);` : "") + `return()=>{on=!1;clearTimeout(t)${event ? `;removeEventListener("${event}",load)` : ""}}},[]);`;
/** Record Desktop's switches (page and menu) load the recorder's options, and again when the other one changes it */
const DESKTOP_SYNC = R => loadOptions(R, "linuxRecorderOptions", "medal-linux-record-desktop");
/** Not every game is detected on Linux: shown with Record Desktop off, in Linux Recording and the top bar menu */
const DESKTOP_OFF_NOTE = "Not every game is detected on Linux. Make sure yours is under Game detection (Add a running program), or it won't be recorded.";

/**
 * The windows in KDE's screen-sharing restore data (the portal's permission store keeps it per restore token): a
 * QDataStream of a QVariantMap whose "windows" is a list of { appId, title }. Its strings are a byte length and
 * UTF-16BE; after the "windows" key they come in pairs. [] for anything else (another desktop's portal).
 */
function kdeRestoreWindows(bytes) {
    const b = Buffer.from(bytes ?? []);
    const strings = [];
    for (let i = 0; i + 4 <= b.length;) {
        const n = b.readUInt32BE(i);
        if (n > 0 && n < 1024 && n % 2 === 0 && i + 4 + n <= b.length) {
            const text = Buffer.from(b.subarray(i + 4, i + 4 + n)).swap16().toString("utf16le");
            if (/^[^\p{C}]+$/u.test(text)) { strings.push(text); i += 4 + n; continue; }
        }
        i++;
    }
    const at = strings.indexOf("windows");
    if (at < 0) return [];
    const rest = strings.slice(at + 1).filter(t => !t.startsWith("QList<"));
    const out = [];
    for (let j = 0; j + 1 < rest.length; j += 2) out.push({ appId: rest[j], title: rest[j + 1] });
    return out;
}

/**
 * Whether a window titled `title` passes for the one KDE saved as `saved`: KDE restores a window within fewer edits
 * than half the saved title's length (xdg-desktop-portal-kde's tryMatchWindows)
 */
function similarTitle(title, saved) {
    let row = [...Array(saved.length + 1).keys()];
    for (let i = 1; i <= title.length; i++) {
        const next = [i];
        for (let j = 1; j <= saved.length; j++)
            next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (title[i - 1] === saved[j - 1] ? 0 : 1));
        row = next;
    }
    return row[saved.length] === 0 || row[saved.length] < saved.length / 2;
}

/** The code of one of Medal's chunks, read from its app; "" when it can't be read */
function medalChunk(file) {
    try {
        // (MEDAL_ASAR: Medal's app unpacked, for the tests)
        const asar = process.env.MEDAL_ASAR || require("path").join(__dirname, "..", "_app.asar");
        return require("fs").readFileSync(require("path").join(asar, "chunks", file), "utf8");
    } catch { return ""; }
}

/** The names Medal's code exports */
const exportNames = code => new Set((code.match(/export\{([^}]*)\}/)?.[1] ?? "").split(",").map(e => e.trim().split(/\s+as\s+/).pop()));

/** The local name a chunk gives an export it imports from another chunk (`import{t as ie}from"./renderer-X.js"`) */
function importAlias(code, file, name) {
    const list = code.match(new RegExp(`import\\{([^}]*)\\}from"\\./${file.replace(/\./g, "\\.")}"`))?.[1];
    for (const entry of (list ?? "").split(",")) {
        const [from, as = from] = entry.trim().split(/\s+as\s+/);
        if (from === name) return as;
    }
    return null;
}

/** Medal's button on a settings page, as the page itself uses it */
const buttonAlias = code => code.match(/\(0,\w+\.jsx\)\(([\w$]+),\{variant:"/)?.[1] ?? null;

/** Where a chunk imports one of its local names from: [the name it's exported as, the file], or null */
function importOf(code, local) {
    for (const [, list, file] of code.matchAll(/import\{([^}]*)\}from"([^"]+)"/g))
        for (const entry of list.split(",")) {
            const [name, as = name] = entry.trim().split(/\s+as\s+/);
            if (as === local) return [name, file];
        }
    return null;
}

/**
 * Recorder Settings' Recording Mode: Medal's radio cards, one always picked. Record desktop (the monitor, all the
 * time), Only record the game (Wayland: the game's window through the desktop's screen-sharing dialog; X11: the
 * monitor while a game runs) and Medal's Recording off. With the game picked, a note that not every game is detected
 * (the game's window is in place of the monitors, recorderMonitorPage). Medal's radio components are imported from
 * where its own Recording Mode has them (`chunk` reads that); otherwise the page stays Medal's.
 */
function recorderModesPage(code, chunk = medalChunk) {
    const end = /\(0,(\w+)\.jsx\)\(([\w$]+),\{\}\)\]\}\);export\{/;
    const react = code.match(/\(0,(\w+)\.useMemo\)/);
    // Medal's settings row, as its own switch rows on this page use it, and the Switch it renders
    const row = code.match(/\(0,\w+\.jsx\)\((\w+),\{id:\w+\.anchorId,title:\(0,\w+\.jsx\)\((\w+),\{children:\(0,\w+\.jsx\)\(\w+,\{\.\.\.\w+\.label\}\)\}\),description:\(0,\w+\.jsx\)\((\w+),\{children:\(0,\w+\.jsx\)\(\w+,\{\.\.\.\w+\.description\}\)\}\),handler:\(0,\w+\.jsx\)\((\w+),\{className:"flex items-center gap-3",children:/);
    const Switch = code.match(/\(0,\w+\.jsx\)\((\w+),\{checked:/)?.[1];
    const helpImport = code.match(/import\{([^}]*)\}from"\.\/renderer-help-tooltip\.js"/);
    const J = code.match(end)?.[1];
    const Modes = importAlias(code, MODES_CHUNK, "t"), Button = buttonAlias(code);
    // Medal's useSetting and the names of its settings, as the page's game switching uses them
    const [, UseSetting, Settings] = code.match(/=([\w$]+)\(([\w$]+)\.GameSwitchHotkeyEnabled\)/) ?? [];
    if (!J || !react || !row || !Switch || !helpImport || !Modes || !UseSetting || !Settings || !Button) return code;
    const place = `(0,${J}.jsx)(${Modes},{})`;
    if (code.split(place).length !== 2) return code;
    const modes = chunk(MODES_CHUNK);
    const group = importOf(modes, modes.match(/\(([\w$]+),\{name:"recording-mode"/)?.[1]);
    if (!group || !exportNames(chunk("renderer-SettingRadioItem.js")).has("t")) return code;
    const [, R] = react;
    const x = (type, props) => `(0,${J}.jsx)(${type},${props})`, xs = (type, props) => `(0,${J}.jsxs)(${type},${props})`;
    const button = (variant, onClick, label) => x(Button, `{variant:"${variant}",size:"sm",onClick:${onClick},children:${label}}`);
    const radio = (value, label, description) => x("__mlRadio", `{value:"${value}",label:${label},description:${description}}`);
    const note = xs('"div"', `{className:"flex items-center gap-3 rounded-lg bg-neutral-0/4 p-3",children:[`
        + `${x('"span"', `{className:"text-sm text-foreground-300",children:${JSON.stringify(DESKTOP_OFF_NOTE)}}`)},`
        + `${x('"div"', `{className:"ml-auto shrink-0",children:${button("secondary", '()=>document.getElementById("linux-games")?.scrollIntoView({behavior:"smooth",block:"start"})', '"Game detection"')}}`)}]}`);
    // Long recording (Medal's FullSessionMode) and Medal's own "How much to record" (RecordingCaptureLimit/Hours).
    // The capture limit component is exported from the Recording Mode chunk (exportHelpTooltip).
    const sessionRow = xs('"div"', `{id:"linux-full-session",className:"flex items-center justify-between gap-4 rounded-lg bg-neutral-0/4 p-3",children:[`
        + `${xs('"div"', `{className:"flex min-w-0 flex-col gap-0.5",children:[`
            + `${x('"span"', '{className:"text-sm font-medium text-foreground-0",children:"Automatically record game sessions"}')},`
            + `${x('"span"', '{className:"text-xs text-foreground-300",children:"Start a long recording when a game starts and save it when the game ends. Clip hotkeys still work while it records."}')}]}`)},`
        + `${x(Switch, "{checked:o.values.fullSession,onCheckedChange:setSession}")}]}`);
    const captureLimit = xs('"div"', `{id:"linux-capture-limit",className:"flex flex-col gap-3",children:[`
        + `${x('"span"', '{className:"text-sm font-medium text-foreground-0",children:"Long recordings"}')},`
        + `${x("__mlCaptureLimit", "{}")}]}`);
    const component = `import{${group[0]} as __mlFieldset}from"${group[1]}";import{t as __mlRadio}from"./renderer-SettingRadioItem.js";`
        // (outside the component, whose own variables could have the same short names)
        + `var __medalLinuxRecording=()=>${UseSetting}(${Settings}.RecordingEnabled);`
        + `var __medalLinuxModes=()=>{const[o,setO]=${R}.useState(null);`
        + `${DESKTOP_SYNC(R)}const{value:rec,set:setRec}=__medalLinuxRecording();if(!o)return ${place};`
        + `const game=!!o.values.gameOnlyAvailable,mode=rec===!1?"OFF":o.values.recordDesktop!==!1?"DESKTOP":"GAME";`
        + `const change=v=>{if(v===mode)return;if(v==="OFF")return setRec(!1);if(rec===!1)setRec(!0);if((v==="DESKTOP")===(o.values.recordDesktop!==!1))return;`
        + `const d=v==="DESKTOP";setO({...o,values:{...o.values,recordDesktop:d,gameOnly:game&&!d}});`
        + `MedalIPC.sendRecorderWSRequest("linuxSetRecorderOption",{key:"recordDesktop",value:d}).then(r=>{r&&setO(r);dispatchEvent(new Event("medal-linux-record-desktop"))})};`
        + `const setSession=v=>{setO({...o,values:{...o.values,fullSession:v}});MedalIPC.sendRecorderWSRequest("linuxSetRecorderOption",{key:"fullSession",value:v}).then(r=>r&&setO(r))};`
        + `return ${xs('"div"', `{id:"linux-recording-mode",className:"flex flex-col gap-4",children:[`
            + `${xs("__mlFieldset", `{name:"recording-mode",value:mode,className:"gap-4",onValueChange:change,children:[`
                + `${radio("DESKTOP", '"Record desktop"', '"Your whole monitor, all the time."')},`
                + `${radio("GAME", 'game?"Only record the game":"Only while playing"', `game?"Just the game\u2019s window while you play. You pick it once per game.":"Your monitor, only while a game Medal detects is running."`)},`
                + `${radio("OFF", '"Recording off"', '"Nothing is recorded, so you can\u2019t clip."')}]}`)},`
            + `mode==="GAME"&&${note},mode!=="OFF"&&${sessionRow},mode!=="OFF"&&${captureLimit}]}`)}};`;
    const imported = code.replace(helpImport[0], `import{${helpImport[1]},u as __mlCaptureLimit}from"./renderer-help-tooltip.js"`);
    return component + imported.replace(place, x("__medalLinuxModes", "{}"));
}

/**
 * Recorder Settings gets a Monitor section (after Recording Mode): a card per monitor showing what it shows (refreshed
 * every few seconds while the page is open); clicking one records that monitor. It's Medal's MonitorDeviceName, as on
 * the Screen Recording page it replaces, and the same as the top bar menu's Monitor. While only the game is recorded
 * (Wayland), it's the Game window section instead: one card like a monitor's, with the game's art and the window it
 * records, and Medal's buttons to pick it again or forget every game's.
 */
function recorderMonitorPage(code) {
    const end = /\(0,(\w+)\.jsx\)\(([\w$]+),\{\}\)\]\}\);export\{/;
    const section = code.match(/\(0,\w+\.jsx\)\((\w+),\{header:\(0,\w+\.jsx\)\("div",\{id:\w+\.anchorId,children:\(0,\w+\.jsx\)\((\w+),\{children:/);
    const react = code.match(/\(0,(\w+)\.useMemo\)/);
    const J = code.match(end)?.[1];
    if (!J || !section || !react) return code;
    const [, Section, Header] = section, [, R] = react, Button = buttonAlias(code);
    const x = (type, props) => `(0,${J}.jsx)(${type},${props})`, xs = (type, props) => `(0,${J}.jsxs)(${type},${props})`;
    const cardClass = on => `"flex w-60 flex-col gap-2 rounded-lg border-2 p-2 text-left "+(${on}?"border-success-500":"border-stroke-0/16")`;
    const card = `c=>${xs('"button"', `{type:"button",onClick:()=>change(c.value),className:${cardClass("c.value===o.values.monitor")}+" cursor-pointer"+(c.value===o.values.monitor?"":" hover:border-stroke-0/32"),children:[`
        + `shots[c.value]?${x('"img"', '{src:shots[c.value],alt:"",className:"aspect-video w-full rounded-md object-cover"}')}:${x('"div"', '{className:"aspect-video w-full rounded-md bg-neutral-0/8"}')},`
        + `${x('"span"', '{className:"text-sm",children:c.label}')}]},c.value`)}`;
    // the game's window: a row like Game detection's (the game's art or a gamepad, the game, what's recorded), and
    // Medal's buttons to pick it again or forget every game's
    const icon = code.match(/\(0,\w+\.jsx\)\((\w+),\{shape:"[\w-]+",size:\d+,className:/)?.[1];
    const send = key => `()=>MedalIPC.sendRecorderWSRequest("linuxSetRecorderOption",{key:"${key}",value:!0}).then(r=>r&&setO(r))`;
    const button = (variant, key, label) => Button ? x(Button, `{variant:"${variant}",size:"sm",onClick:${send(key)},children:"${label}"}`) : "null";
    const art = `o.values.playingIcon?${x('"img"', '{src:o.values.playingIcon,alt:"",className:"shrink-0 rounded-md object-cover",style:{width:48,height:48}}')}`
        + `:${x('"span"', `{className:"flex shrink-0 items-center justify-center rounded-md bg-neutral-0/8",style:{width:48,height:48},children:${icon ? x(icon, '{shape:"game-filled",size:24,className:"text-foreground-300"}') : "null"}}`)}`;
    const status = `g?${xs('"span"', `{className:"flex items-center gap-1.5 truncate text-xs text-foreground-300",children:[`
            + `${x('"span"', '{className:"size-2 shrink-0 rounded-full bg-success-500"}')},"Recording the window “"+g.title+"”"]}`)}`
        + `:${x('"span"', '{className:"truncate text-xs text-foreground-300",children:p?"Pick its window in your desktop’s dialog":"Medal asks for its window the first time you play a game"}')}`;
    const gameCard = `(()=>{const g=o.values.gameWindow,p=o.values.playing;return ${xs('"div"', `{className:"flex items-center gap-3 rounded-lg bg-neutral-0/4 p-3",children:[${art},`
        + `${xs('"div"', `{className:"flex min-w-0 flex-1 flex-col gap-0.5",children:[${x('"span"', '{className:"truncate text-sm font-medium text-foreground-0",children:p||"No game running"}')},${status}]}`)},`
        + `${xs('"div"', `{className:"flex shrink-0 items-center gap-2",children:[p&&${button("secondary", "repickGameWindow", "Pick again")},${button("secondary-ghost", "forgetGameWindows", "Forget all")}]}`)}]}`)}})()`;
    const component = `var __medalLinuxMonitorSection=()=>{const[o,setO]=${R}.useState(null),[shots,setShots]=${R}.useState({});`
        + `${R}.useEffect(()=>{const load=()=>MedalIPC.sendRecorderWSRequest("linuxRecorderOptions",{}).then(r=>(r&&setO(r),r));`
        + `const shoot=()=>MedalIPC.sendRecorderWSRequest("linuxMonitorPreviews",{}).then(r=>r&&setShots(r));`
        // every few seconds: the options (the game and its window), and the monitors' pictures while they're shown
        + `const tick=()=>load().then(r=>{if(!r?.values?.gameOnly)shoot()});tick();const t=setInterval(tick,5000);`
        + `addEventListener("medal-linux-record-desktop",tick);return()=>{clearInterval(t);removeEventListener("medal-linux-record-desktop",tick)}},[]);`
        + `const monitor=o?.fields.find(f=>f.key==="monitor");if(!monitor)return null;`
        + `const change=v=>{if(v===o.values.monitor)return;setO({...o,values:{...o.values,monitor:v}});MedalIPC.sendRecorderWSRequest("linuxSetRecorderOption",{key:"monitor",value:v}).then(r=>r&&setO(r))};`
        + `if(o.values.gameOnly)return ${x(Section, `{header:${x('"div"', `{id:"linux-monitor",children:${x(Header, '{children:"Game window"}')}}`)},`
            + `children:${xs('"div"', `{className:"flex flex-col gap-3",children:[${x('"span"', '{className:"text-sm text-foreground-300",children:"While you play, Medal records only this window."}')},${gameCard}]}`)}}`)};`
        + `return ${x(Section, `{header:${x('"div"', `{id:"linux-monitor",children:${x(Header, '{children:"Monitor"}')}}`)},`
        + `children:${xs('"div"', `{className:"flex flex-col gap-3",children:[${x('"span"', '{className:"text-sm text-foreground-300",children:"The monitor Medal records."}')},`
        + `${x('"div"', `{className:"flex flex-wrap gap-3",children:monitor.choices.map(${card})}`)}]}`)}}`)}};`;
    return component + code.replace(end, `(0,$1.jsx)($2,{}),(0,$1.jsx)(__medalLinuxMonitorSection,{})]});export{`);
}

/**
 * Recorder Settings gets a Game detection section (last): what it finds by itself, the programs you added (each with
 * the Medal game it records as, and Remove), and "Add a running program": pick one, check or type the game's name,
 * and Medal's own game matching finds it. A program with no match isn't added; its clips stay under Screen Recording.
 */
function recorderGamesPage(code) {
    const end = /(\(0,(\w+)\.jsx\)\([\w$]+,\{\}\))\]\}\);export\{/;
    const section = code.match(/\(0,\w+\.jsx\)\((\w+),\{header:\(0,\w+\.jsx\)\("div",\{id:\w+\.anchorId,children:\(0,\w+\.jsx\)\((\w+),\{children:/);
    const react = code.match(/\(0,(\w+)\.useMemo\)/);
    const icon = code.match(/\(0,\w+\.jsx\)\((\w+),\{shape:"[\w-]+",size:\d+,className:/);
    const J = code.match(end)?.[2];
    if (!J || !section || !react || !icon) return code;
    const [, Section, Header] = section, [, R] = react, [, Icon] = icon;
    const x = (type, props) => `(0,${J}.jsx)(${type},${props})`, xs = (type, props) => `(0,${J}.jsxs)(${type},${props})`;
    const i = (shape, size, cls = "") => x(Icon, `{shape:"${shape}",size:${size},className:"shrink-0 ${cls}"}`);
    // a button with an icon; primary is Medal's green
    const button = (onClick, shape, label, { primary = false, disabled = "!1" } = {}) => xs('"button"', `{type:"button",onClick:${onClick},disabled:${disabled},`
        + `className:"flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm disabled:cursor-default disabled:opacity-50 `
        + (primary ? `bg-brand-primary-500 font-medium text-neutral-1000 hover:opacity-85"` : `border border-stroke-0/16 hover:border-stroke-0/32"`)
        + `,children:[${i(shape, 16)},${label}]}`);
    // a game's icon from Medal, or a gamepad
    const art = `(src,s,shape)=>src?${x('"img"', '{src,alt:"",className:"shrink-0 rounded-md object-cover",style:{width:s,height:s}}')}`
        + `:${x('"span"', `{className:"flex shrink-0 items-center justify-center rounded-md bg-neutral-0/8",style:{width:s,height:s},children:${x(Icon, '{shape:shape||"game-filled",size:Math.round(s/2),className:"text-foreground-300"}')}}`)}`;
    const component = `var __medalLinuxGamesSection=()=>{const[o,setO]=${R}.useState(null),[progs,setProgs]=${R}.useState(null),[pick,setPick]=${R}.useState(null),`
        + `[name,setName]=${R}.useState(""),[msg,setMsg]=${R}.useState(null),[busy,setBusy]=${R}.useState(!1);`
        + `const ask=(m,p)=>MedalIPC.sendRecorderWSRequest(m,p||{}),art=${art};`
        + `const open=()=>{setMsg(null);setPick(null);setProgs([]);ask("linuxRunningPrograms").then(r=>setProgs(r||[]))};`
        + `${R}.useEffect(()=>{const load=()=>ask("linuxGameDetection").then(r=>r&&setO(r));load();const t=setInterval(load,5000);`
        // the top bar menu's "Add a running program" opens the list
        + `const add=()=>{globalThis.__medalLinuxOpenAdd=!1;open()};if(globalThis.__medalLinuxOpenAdd)add();addEventListener("medal-linux-add-program",add);`
        + `return()=>{clearInterval(t);removeEventListener("medal-linux-add-program",add)}},[]);`
        + `if(!o)return null;`
        + `const choose=p=>{setPick(p);setName(p.words);setMsg(null)};`
        + `const add=()=>{setBusy(!0);ask("linuxAddGameProgram",{program:pick.program??pick.name,name}).then(r=>{setBusy(!1);if(!r)return;setO(r);`
        + `if(r.added){setMsg({ok:!0,text:"Clips recorded while "+r.added.program+" runs now go under "+r.added.categoryName+"."});setProgs(null);setPick(null)}`
        + `else setMsg({ok:!1,text:"Medal has no game called \\""+name+"\\". Try its name as Medal shows it; until then its clips go under Screen Recording."})})};`
        + `const remove=g=>ask("linuxRemoveGameProgram",{program:g.program}).then(r=>r&&setO(r));`
        + `const card=${xs('"div"', `{className:"flex items-center gap-3 rounded-lg bg-neutral-0/4 p-3",children:[`
            + `o.playing?art(o.playing.icon,48):art(null,48,"screen-recording-filled"),`
            + `${xs('"div"', `{className:"flex min-w-0 flex-col",children:[`
                + `${x('"span"', '{className:"text-xs text-foreground-300",children:o.playing?"Playing now":"No game running"}')},`
                + `${x('"span"', '{className:"truncate text-base font-medium text-foreground-0",children:o.playing?o.playing.categoryName+(o.playing.experience?" · "+o.playing.experience:""):"Clips go under Screen Recording"}')}]}`)},`
            + `o.playing?${xs('"span"', `{className:"ml-auto flex items-center gap-1 text-xs text-success-500",children:[${i("check-circle-filled", 16)},"Detected"]}`)}:null]}`)};`
        + `const list=progs&&${xs('"div"', `{className:"flex max-h-72 flex-col gap-1 overflow-y-auto rounded-lg border border-stroke-0/16 p-2",children:[`
            + `progs.length?null:${xs('"span"', `{className:"flex items-center gap-2 p-2 text-sm text-foreground-300",children:[${i("search", 16)},"Looking for running programs..."]}`)},`
            + `...progs.map(p=>${xs('"button"', `{type:"button",onClick:()=>choose(p),className:"group flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-neutral-0/8",children:[`
                + `art(null,28,"controls-play"),${x('"span"', '{className:"min-w-0 flex-1 truncate",children:p.label}')},${i("chevron-right", 16, "text-foreground-300")}]},p.name`)})]}`)};`
        + `const form=pick&&${xs('"div"', `{className:"flex flex-col gap-3 rounded-lg border border-stroke-0/16 p-3",children:[`
            + `${xs('"div"', `{className:"flex items-center gap-3",children:[art(null,28,"controls-play"),${xs('"span"', '{className:"flex min-w-0 flex-col",children:[' + x('"span"', '{className:"text-xs text-foreground-300",children:"Program"}') + ',' + x('"span"', '{className:"truncate text-sm",children:pick.label}') + ']}')}]}`)},`
            + `${x('"label"', '{className:"text-sm text-foreground-300",htmlFor:"linux-game-name",children:"The game, as Medal names it:"}')},`
            + `${x('"input"', '{id:"linux-game-name",value:name,onChange:e=>setName(e.target.value),onKeyDown:e=>e.key==="Enter"&&name.trim()&&add(),className:"w-80 rounded-md border border-stroke-0/16 bg-transparent px-2 py-1.5 text-sm"}')},`
            + `${xs('"div"', `{className:"flex gap-2",children:[${button("add", "search", 'busy?"Looking...":"Find in Medal"', { primary: true, disabled: "busy||!name.trim()" })},`
                + `${button("()=>setPick(null)", "arrow-left", '"Back"')}]}`)}]}`)};`
        + `return ${x(Section, `{header:${x('"div"', `{id:"linux-games",children:${x(Header, '{children:"Game detection"}')}}`)},children:${xs('"div"', `{className:"flex flex-col gap-3",children:[`
            + `${x('"span"', '{className:"text-sm text-foreground-300",children:"Medal finds Steam games, Roblox (Sober or Quadra), Fortnite and most Wine and Proton games (Heroic, Lutris, Bottles and others) by itself. For another game, start it, then add its program here. Clips of anything Medal doesn\'t know go under Screen Recording."}')},`
            + `card,`
            + `o.games.length?${xs('"div"', `{className:"flex flex-col gap-1",children:[${x('"span"', '{className:"text-xs font-medium text-foreground-300",children:"Your games"}')},...o.games.map(g=>${xs('"div"', `{className:"flex items-center gap-3 rounded-lg bg-neutral-0/4 px-3 py-2",children:[`
                + `art(g.icon,32),${xs('"div"', `{className:"flex min-w-0 flex-1 flex-col",children:[${x('"span"', '{className:"truncate text-sm font-medium text-foreground-0",children:g.categoryName}')},`
                    + `${x('"span"', '{className:"truncate text-xs text-foreground-300",children:g.program}')}]}`)},`
                + `${x('"button"', `{type:"button",onClick:()=>remove(g),"aria-label":"Remove "+g.categoryName,title:"Remove",className:"flex cursor-pointer items-center justify-center rounded-md p-1.5 text-foreground-300 hover:bg-neutral-0/8 hover:text-foreground-0",children:${i("trash", 18)}}`)}]},g.program`)})]}`)}:null,`
            + `progs===null?${x('"div"', `{children:${button("open", "plus", '"Add a running program"')}}`)}:`
            + `(pick?form:${xs('"div"', `{className:"flex flex-col gap-2",children:[list,${xs('"div"', `{className:"flex gap-2",children:[${button("open", "refresh", '"Refresh"')},${button("()=>setProgs(null)", "close", '"Cancel"')}]}`)}]}`)}),`
            + `msg&&${xs('"span"', `{className:"flex items-center gap-2 text-sm "+(msg.ok?"text-foreground-0":"text-foreground-300"),children:[msg.ok?${i("check-circle-filled", 16, "text-success-500")}:${i("info", 16)},msg.text]}`)}]}`)}}`)}};`;
    return component + code.replace(end, `$1,(0,$2.jsx)(__medalLinuxGamesSection,{})]});export{`);
}

/**
 * The Quality page's presets: gpu-screen-recorder's video quality choices instead of Medal's (Low, Standard, High,
 * Custom). Its own app recommends a constant bitrate for replays, which "medal" is: the Bitrate below, 40 Mbps unless
 * changed. The others keep a constant quality, so a clip's size follows what's on screen.
 */
const QUALITY_PRESETS = [
    { value: "medal", title: "Constant bitrate", tag: "Recommended", description: "The bitrate below, a steady size. Best for replays." },
    { value: "medium", title: "Medium", description: "Constant quality, the smallest clips" },
    { value: "high", title: "High", description: "Constant quality, smaller clips" },
    { value: "very_high", title: "Very high", description: "Constant quality, sharp in motion" },
    { value: "ultra", title: "Ultra", description: "Constant quality, the largest clips" },
];

/** A clip's size at a constant bitrate (Mbps), for each clip length of Medal's Hotkeys setting: "about 300 MB per 1-minute clip" */
function clipSizes(mbps, hotkeySetting) {
    const size = mb => mb >= 1000 ? `${(mb / 1000).toFixed(1).replace(/\.0$/, "")} GB` : `${Math.round(mb)} MB`;
    const lengths = [...new Set(hotkeys({ Hotkeys: hotkeySetting }).map(k => clipLength(k.action)).filter(n => n !== null))].sort((a, b) => a - b);
    if (!lengths.length) return `about ${size(mbps * 60 / 8)} per minute of clip`;
    return lengths.map(l => `about ${size(mbps * l / 8)} per ${l % 60 === 0 ? `${l / 60}-minute` : `${l}-second`} clip`).join(", ");
}
const CLIP_SIZES = `var __medalLinuxClipSizes=(()=>{const hotkeys=${hotkeys},clipLength=${clipLength};return ${clipSizes}})();`;

/**
 * The Quality page with gpu-screen-recorder's options, which it gets from and saves to the recorder: its quality presets
 * in place of Medal's, with Resolution and FPS always shown (Bitrate with a constant bitrate), and under the encoder
 * and codec, its color range and audio codec. Medal warns of a bitrate from 50 Mbps, not 30, as 40 is the recommended one.
 */
function qualityPage(code) {
    // names in the minified page: React, the JSX runtime, Medal's select with its label and option components
    const react = code.match(/var (\w+)=\w+\(\w+\(\)\),(\w+)=\w+\(\)[,;]/);
    const select = code.match(/\(0,\w+\.jsx\)\((\w+),\{label:\(0,\w+\.jsx\)\((\w+),\{children:\(0,\w+\.jsx\)\(\w+,\{id:"codec"/);
    const option = code.match(/\.map\(\(\w+,\w+\)=>\(0,\w+\.jsx\)\((\w+),\{value:\w+,children:\w+\},`codec-setting-option/);
    const row = /children:\[\(0,(\w+)\.jsx\)\((\w+),\{\}\),\(0,\1\.jsx\)\(\w+,\{\}\),\(0,\1\.jsx\)\((\w+),\{\}\)\]\}\)\]\}\)/;
    const presets = /\(0,([\w$]+)\.jsx\)\([\w$]+,\{selectedPreset:[\w$]+\}\),\(0,\1\.jsxs\)\("div",\{className:"flex flex-col gap-3",children:\[[\w$]+==="custom"&&\(0,\1\.jsxs\)\("div",\{className:"flex flex-wrap gap-4",children:\[\(0,\1\.jsx\)\(([\w$]+),\{\}\),\(0,\1\.jsx\)\(([\w$]+),\{\}\),\(0,\1\.jsx\)\(([\w$]+),\{\}\)\]\}\),/;
    // Medal's Hotkeys setting too, for the clip lengths
    const keys = /(=\[[\w$]+\.RecordingPreset,[\w$]+\.AutoUploadOption,[\w$]+\.Resolution,[\w$]+\.TargetFPS,[\w$]+\.Bitrate)\]/;
    const settings = code.match(/\{values:([\w$]+)\}=[\w$]+\([\w$]+\),[\w$]+=\1\[[\w$]+\.RecordingPreset\]/);
    const values = code.match(/,([\w$]+)=[\w$]+\[[\w$]+\.Resolution\],([\w$]+)=[\w$]+\[[\w$]+\.TargetFPS\],([\w$]+)=[\w$]+\[[\w$]+\.Bitrate\]/);
    if (!react || !select || !option || !values || !settings || !keys.test(code) || !row.test(code) || !presets.test(code)) return code;
    const [, R, J] = react, [, Select, Label] = select, [, Option] = option;
    const xs = (type, props) => `(0,${J}.jsxs)(${type},${props})`, x = (type, props) => `(0,${J}.jsx)(${type},${props})`;
    const tag = x('"span"', '{className:"rounded bg-success-500/20 px-1.5 py-0.5 text-xs text-success-500",children:p.tag}');
    const title = xs('"span"', `{className:"flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-medium text-foreground-0",children:[p.title,p.tag&&${tag}]}`);
    const description = x('"span"', '{className:"text-sm text-foreground-300",children:p.description}');
    const card = `p=>` + xs('"button"', `{type:"button",onClick:()=>pick(p.value),className:"flex cursor-pointer flex-col gap-1 rounded-lg border-2 p-3 text-left "`
        + `+(p.value===q?"border-success-500 bg-neutral-0/8":"border-stroke-0/16 hover:border-stroke-0/32"),children:[${title},${description}]},p.value`);
    // what the pick records: with a constant bitrate the size of a clip of each hotkey's length, otherwise that it follows the screen
    const summary = '[res?.height&&res.height+"p",fps&&fps+" FPS",q==="medal"?(rate?rate+" Mbps: "+__medalLinuxClipSizes(rate,hotkeys):"constant bitrate")'
        + ':"constant quality: the size follows what\'s on screen, smaller on a calm desktop and bigger in fast action"].filter(Boolean).join(" · ")';
    const presetsComponent = `var __medalLinuxPresets=({fields:[Res,Fps,Rate],res,fps,rate,hotkeys})=>{const[o,setO]=${R}.useState(null);`
        + `${loadOptions(R, "linuxRecorderOptions")}if(!o)return null;const q=o.values.quality;`
        + `const pick=v=>{if(v===q)return;setO({...o,values:{...o.values,quality:v}});MedalIPC.bulkUpdateSettings({RecordingPreset:"custom"},{from:"settings/recorder"});`
        + `MedalIPC.sendRecorderWSRequest("linuxSetRecorderOption",{key:"quality",value:v}).then(r=>r&&setO(r))};`
        + `return ${xs('"div"', `{id:"linux-quality-presets",className:"flex flex-col gap-3",children:[${x('"div"', `{className:"grid grid-cols-5 gap-3",children:${JSON.stringify(QUALITY_PRESETS)}.map(${card})}`)},`
        + `${x('"span"', `{className:"text-sm text-foreground-300",children:${summary}}`)},`
        + `${xs('"div"', `{className:"flex flex-wrap gap-4",children:[${x("Res", "{}")},${x("Fps", "{}")},q==="medal"&&${x("Rate", "{}")}]}`)}]}`)}};`;
    // the monitor is on Recorder Settings (recorderMonitorPage)
    const component = `var __medalLinuxGsr=()=>{const[o,setO]=${R}.useState(null);${loadOptions(R, "linuxRecorderOptions")}`
        + `if(!o)return null;const change=(k,v)=>{setO({...o,values:{...o.values,[k]:v}});MedalIPC.sendRecorderWSRequest("linuxSetRecorderOption",{key:k,value:v}).then(r=>r&&setO(r))};`
        + `return(0,${J}.jsxs)("div",{id:"linux-gpu-screen-recorder",className:"flex flex-col gap-3",children:[(0,${J}.jsx)("div",{className:"text-sm font-medium",children:"gpu-screen-recorder"}),`
        + `(0,${J}.jsx)("div",{className:"flex flex-wrap gap-4",children:o.fields.filter(f=>f.key!=="monitor"&&f.key!=="quality").map(f=>(0,${J}.jsx)(${Select},{label:(0,${J}.jsx)(${Label},{children:f.label}),value:o.values[f.key],onChange:v=>change(f.key,v),className:"w-60",`
        + `children:f.choices.map(c=>(0,${J}.jsx)(${Option},{value:c.value,children:c.label},c.value))},f.key))})]})};`;
    return CLIP_SIZES + presetsComponent + component + code
        .replace(keys, '$1,"Hotkeys"]')
        .replace(presets, `(0,$1.jsx)(__medalLinuxPresets,{fields:[$2,$3,$4],res:${values[1]},fps:${values[2]},rate:${values[3]},hotkeys:${settings[1]}.Hotkeys}),(0,$1.jsxs)("div",{className:"flex flex-col gap-3",children:[`)
        .replace(/(\w+=1440,\w+=120,\w+=)30,/, "$150,")
        .replace(row, `children:[(0,$1.jsx)($2,{}),(0,$1.jsx)($3,{})]}),(0,$1.jsx)(__medalLinuxGsr,{})]})`);
}

// --- the recorder, in Medal's main process ---

/** Sets the recorder up in Medal's main process; call before Medal's code loads */
function install() {
    const { app, globalShortcut, webContents, ipcMain, Notification, BrowserWindow } = require("electron");
    const portal = require("./portal.js");
    const fs = require("fs");
    const path = require("path");
    const net = require("net");
    const { spawn, execFile, execFileSync } = require("child_process");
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

    // gpu-screen-recorder's options, set on Medal's Quality page
    const optionsFile = path.join(process.env.XDG_CONFIG_HOME || path.join(app.getPath("home"), ".config"), "medaltv-linux", "recorder.json");
    let options = {};
    try { options = JSON.parse(fs.readFileSync(optionsFile, "utf8")); } catch {}
    const saveOptions = next => {
        options = next;
        fs.mkdirSync(path.dirname(optionsFile), { recursive: true });
        fs.writeFileSync(optionsFile, JSON.stringify(options, null, 4) + "\n");
    };
    let fields = GSR_FIELDS, screens = [], devices = null;
    // Input overlay (keyboard/mouse/DualSense): settings here, input read in Medal's main process, baked in by the
    // gpu-screen-recorder plugin; see overlay.js and overlay-plugin.c
    const overlayDir = path.join(path.dirname(optionsFile), "overlay");
    const overlayPlugin = path.join(__dirname, "overlay-plugin.so");
    const overlayAsar = process.env.MEDALTV_OVERLAY_ASAR || path.join(__dirname, "..", "_app.asar");
    const overlayController = overlay.createOverlay({ BrowserWindow, app, dir: overlayDir, pluginPath: overlayPlugin, asarPath: overlayAsar, log, warn });
    overlayController.setOptions(options);
    let warnedOverlayPlugin = false, overlayPluginFailed = false;
    const wayland = process.env.XDG_SESSION_TYPE === "wayland" || !!process.env.WAYLAND_DISPLAY;
    // Only record the game (Wayland): the game's window through the desktop's screen-sharing portal, one restore token
    // per game, so the desktop asks for each game's window once
    // (on Wayland it's the other half of Record Desktop: one of the two is always on)
    const gameOnly = () => wayland && !recordDesktop();
    const gameWindowsDir = path.join(path.dirname(optionsFile), "game-windows");
    let windowDeclined = null; // the game session whose window wasn't picked: the monitor for the rest of it
    // KDE only restores a saved window that is open when the recorder starts, else it asks again; a game is detected
    // before its window opens, so the recorder waits for it: the session it's open in, and the one being waited on
    let windowOpenIn = null, windowWaiting = null;

    const onPath = cmd => (process.env.PATH || "").split(":").some(d => {
        try { fs.accessSync(path.join(d, cmd), fs.constants.X_OK); return true; } catch { return false; }
    });
    const flatpakInstalled = () => {
        try { execFileSync("flatpak", ["info", GSR_FLATPAK], { stdio: "ignore", timeout: 10000 }); return true; } catch { return false; }
    };
    /** How to start gpu-screen-recorder, and a folder for its control socket that it can reach */
    function gsrCommand() {
        if (onPath("gpu-screen-recorder"))
            return { cmd: "gpu-screen-recorder", pre: [], socketDir: process.env.XDG_RUNTIME_DIR || app.getPath("temp") };
        // a Flatpak app has its own /run and /tmp, but sees its ~/.var/app folder at the same path
        const flatpakDir = path.join(app.getPath("home"), ".var", "app", GSR_FLATPAK);
        // (made when the app first runs, so one just installed is asked for)
        // --die-with-parent: otherwise the recorder goes on in its sandbox when `flatpak run` is killed
        if (onPath("flatpak") && (fs.existsSync(flatpakDir) || flatpakInstalled()))
            // (the system-wide one if there's a user's too, which `flatpak run` prefers: its KMS server is the one used)
            return { cmd: "flatpak", pre: ["run", ...(fs.existsSync(GSR_KMS_PROXY) ? ["--system"] : []), "--die-with-parent", "--command=gpu-screen-recorder", GSR_FLATPAK], socketDir: path.join(flatpakDir, "cache") };
        return null;
    }
    const gsrQuery = flag => new Promise(resolve => {
        const how = gsrCommand();
        if (!how) return resolve("");
        // (starting it can take many seconds on a slow computer; Medal waits 45 s for its recorder to be ready)
        execFile(how.cmd, [...how.pre, flag], { timeout: 30000 }, (_, out) => resolve(out || ""));
    });
    /**
     * What gpu-screen-recorder lists with `flag`, given to `found` if it lists anything: one lookup at a time, and none
     * for `keep` ms after the last. soon() waits a second at most, for Medal's pages: true if it's still looking.
     */
    function lookup(flag, keep, found) {
        let running = null, at = -Infinity;
        const look = () => running ??= gsrQuery(flag).then(out => { if (out.trim()) found(out); })
            .finally(() => { running = null; at = Date.now(); });
        const soon = async () => {
            if (!running && Date.now() - at < keep) return false;
            await Promise.race([look(), new Promise(resolve => setTimeout(resolve, 1000))]);
            return !!running;
        };
        return { look, soon };
    }

    const medal = {};
    let ws = null, recorder = null, gsr = null, gsrRunning = "", gsrTracks = 1, shortcuts = [], nextId = 1, ipcSocket = "";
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

    // Record Desktop (Linux Recording › Monitor, on by default): off, gpu-screen-recorder only runs while a game is
    // detected, and starts and stops with it
    const recordDesktop = () => options.recordDesktop !== false;
    const recording = () => !!ws && medal.RecordingEnabled !== false && (recordDesktop() || !!game);

    // Medal can send its settings while the monitors are still being looked up; a recorder started then would record
    // "screen", and be replaced a moment later
    let devicesFound = false;

    // Long/session recordings: gpu-screen-recorder records continuously during replay (-ro), started and stopped over
    // its IPC socket; clip hotkeys keep saving from the replay buffer. Sessions are Medal content rows of clipType
    // "session" (see session-recording.js).
    let activeSession = null, startingSession = null, sessionEnding = null, gsrIpcId = 0;
    let lastFullSession = null, lastScreenCapture = null;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const sessionOutputDir = () => path.join(medal.ClipFolder, "Clips", "Screen Recording");
    function videoEntries(dir) {
        let out = [];
        try {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                if (!e.isFile()) continue;
                let mtimeMs = 0;
                try { mtimeMs = fs.statSync(path.join(dir, e.name)).mtimeMs; } catch {}
                out.push({ name: e.name, mtimeMs });
            }
        } catch {}
        return out;
    }
    async function waitForSessionFile(dir, before, timeoutMs = 8000) {
        const until = Date.now() + timeoutMs;
        for (;;) {
            const name = session.newRecordingFile(before, videoEntries(dir));
            if (name && fs.existsSync(path.join(dir, name))) return path.join(dir, name);
            if (Date.now() >= until) return "";
            await sleep(100);
        }
    }

    /**
     * A request to gpu-screen-recorder's IPC socket: resolves with its `data` (stop / save-replay /
     * stop-replay-recording reply with the saved file's path). connectWaitMs retries connecting while a just-started
     * recorder is still creating its socket.
     */
    function gsrRequest(name, data, { timeoutMs = 60000, connectWaitMs = 0 } = {}) {
        const deadline = Date.now() + connectWaitMs;
        const attempt = () => new Promise((resolve, reject) => {
            if (!gsr || !ipcSocket) return reject(Object.assign(new Error("not recording"), { code: "NOT_RECORDING" }));
            const sock = net.createConnection(ipcSocket);
            let buf = "", connected = false, done = false, timer = null;
            const finish = (fn, value) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                sock.destroy();
                fn(value);
            };
            timer = setTimeout(() => finish(reject, new Error("gpu-screen-recorder did not answer")), timeoutMs);
            sock.on("connect", () => {
                connected = true;
                const msg = { id: ++gsrIpcId, name };
                if (data !== undefined) msg.data = data;
                sock.write(JSON.stringify(msg) + "\n");
            });
            sock.on("data", d => {
                buf += d;
                if (!buf.includes("\n")) return;
                try {
                    const r = JSON.parse(buf.split("\n")[0]);
                    r.result === "ok" ? finish(resolve, r.data) : finish(reject, new Error(r.data || `${name} failed`));
                } catch (e) { finish(reject, e); }
            });
            sock.on("error", e => {
                if (!connected) e.beforeConnect = true;
                finish(reject, e);
            });
        });
        const loop = async () => {
            try { return await attempt(); } catch (e) {
                const retry = connectWaitMs > 0 && Date.now() < deadline && gsr && (e.beforeConnect || e.code === "ENOENT"
                    || e.code === "ECONNREFUSED" || e.code === "ENOTSOCK" || e.code === "EAGAIN");
                if (!retry) throw e;
                await sleep(100);
                return loop();
            }
        };
        return loop();
    }

    /** Session alerts: Medal's SessionToggleSoundAlerts, with the clip sound (the only sound installer fetches) */
    async function sessionSound() {
        const [all, enabled, sound, custom] = await Promise.all(
            ["GlobalSoundAlerts", "SessionToggleSoundAlerts", "ClipSound", "ClipSoundPath"].map(setting));
        if (all === false || enabled === false) return;
        await playSound(soundFile(sound, custom));
    }

    function sessionFailed(e) {
        warn("long recording:", e?.message ?? e);
    }

    /** Starts a long recording for the current game (or Screen Recording), if gpu-screen-recorder and Medal are ready */
    async function startSession({ triggerType = "Hotkey", source = "manual", categoryId = null, categoryName = null } = {}) {
        if (!ws || !medal.ClipFolder || !recording()) return false;
        if (sessionEnding) await sessionEnding.catch(() => {});
        if (activeSession || startingSession || !gsr || !recording()) return false;
        const gameAtStart = game;
        const gameSessionId = gameAtStart?.sessionId ?? null;
        if (triggerType === "Automatic" && source === "full-session" && !gameAtStart) return false;
        const startedAt = Date.now(), uuid = randomUUID();
        const dir = sessionOutputDir();
        fs.mkdirSync(dir, { recursive: true });
        const before = new Set(videoEntries(dir).map(e => e.name));
        const run = (async () => {
            let file = "";
            try {
                await gsrRequest("start-replay-recording", undefined, { timeoutMs: 10000, connectWaitMs: 10000 });
                file = await waitForSessionFile(dir, before, 8000);
                if (!file) throw new Error("gpu-screen-recorder did not create the recording file");
                if (triggerType === "Automatic" && gameSessionId && game?.sessionId !== gameSessionId) {
                    const saved = await gsrRequest("stop-replay-recording", undefined, { timeoutMs: 30000 }).catch(() => "");
                    if (saved) fs.rmSync(saved, { force: true });
                    return false;
                }
                const s = {
                    uuid, file, startedAt, tracks: gsrTracks, gameSessionId, categoryId, categoryName,
                    triggerType, source, auto: triggerType === "Automatic" && source === "full-session",
                    ending: false, timer: null,
                };
                activeSession = s;
                startSessionTimer(s);
                log(`long recording started (${triggerType.toLowerCase()}): ${file}`);
                sessionSound().catch(() => {});
                try {
                    await call("contentCreate", session.sessionCreatePayload({
                        uuid, file, game: gameAtStart, categoryId, categoryName, startedAt, triggerType,
                        processName: gameAtStart?.processName ?? null,
                    }));
                } catch (e) {
                    warn("could not add the long recording to Medal's library:", e.message);
                }
                return true;
            } catch (e) {
                if (activeSession && activeSession.uuid === uuid) {
                    clearInterval(activeSession.timer);
                    activeSession = null;
                }
                if (file) {
                    const saved = await gsrRequest("stop-replay-recording", undefined, { timeoutMs: 30000 }).catch(() => "");
                    if (saved) fs.rmSync(saved, { force: true });
                }
                throw e;
            }
        })();
        startingSession = run;
        try { return await run; }
        finally { if (startingSession === run) startingSession = null; }
    }

    function startSessionTimer(s) {
        let lastDuration = 0;
        s.timer = setInterval(() => {
            if (activeSession !== s || s.ending) return;
            const now = Date.now(), elapsed = Math.round((now - s.startedAt) / 1000);
            const limit = session.captureLimitSeconds(medal);
            if (session.limitReached(s.startedAt, now, limit)) {
                log(`long recording reached its capture limit (${Math.round(limit / 60)} min); saving it`);
                stopSession("limit").catch(sessionFailed);
                return;
            }
            if (s.uuid && elapsed - lastDuration >= 5 && ws?.readyState === WebSocket.OPEN) {
                lastDuration = elapsed;
                call("contentUpdateDuration", session.sessionDurationPayload(s.file, elapsed)).catch(() => {});
            }
        }, 1000);
        s.timer.unref?.();
    }

    /** Stops the active long recording, saving its file and finalizing it in Medal's library */
    async function stopSession(reason = "hotkey") {
        if (startingSession) await startingSession.catch(() => {});
        const s = activeSession;
        if (!s || s.ending) return false;
        s.ending = true;
        clearInterval(s.timer);
        const elapsed = Math.max(1, Math.round((Date.now() - s.startedAt) / 1000));
        log(`stopping long recording (${reason}): ${s.file}`);
        try {
            let saved = "";
            try {
                if (gsr) saved = await gsrRequest("stop-replay-recording", undefined, { timeoutMs: 300000 });
            } catch (e) {
                if (fs.existsSync(s.file) && fs.statSync(s.file).size > 0) {
                    saved = s.file;
                    warn("gpu-screen-recorder did not confirm saving the long recording:", e.message);
                } else warn("could not stop the long recording:", e.message);
            }
            const file = saved || (fs.existsSync(s.file) ? s.file : "");
            if (file) {
                const fixed = await fixClip(file, { titles: s.tracks === TRACK_TITLES.length ? s.tracks : 0 });
                if (fixed) log(`fixed long recording for Medal's editor: ${fixed}`);
            }
            if (s.uuid && ws?.readyState === WebSocket.OPEN) {
                try {
                    if (file && fs.existsSync(file)) {
                        await call("contentUpdateDuration", session.sessionDurationPayload(file, elapsed)).catch(() => {});
                        await call("contentUpdate", session.sessionFinalizePayload(s.uuid, elapsed));
                    } else await call("contentFailed", { uuid: s.uuid, errorType: "ENCODING_ERROR" });
                } catch (e) { warn("could not finalize the long recording in Medal:", e.message); }
            }
            sessionSound().catch(() => {});
            return true;
        } finally {
            clearInterval(s.timer);
            if (activeSession === s) activeSession = null;
        }
    }

    /** A gpu-screen-recorder process died while its long recording was running: remove the unfinished library row */
    function sessionLost(s, code, signal) {
        clearInterval(s.timer);
        if (activeSession === s) activeSession = null;
        warn(`long recording interrupted (${signal ?? code}): ${s.file}`);
        if (s.uuid && ws?.readyState === WebSocket.OPEN)
            call("contentFailed", { uuid: s.uuid, errorType: "ENCODING_ERROR" }).catch(() => {});
    }

    /** Medal's long recording hotkey: start one, or save and stop the active one */
    async function toggleSession(source = "Hotkey") {
        if (startingSession || activeSession) {
            try { await stopSession("hotkey"); } catch (e) { sessionFailed(e); }
            return;
        }
        if (!recording()) {
            log("long recording hotkey: not recording");
            problemNotice("Not recording", "Medal only records while you play a game it detects. Choose Record desktop in Settings › Linux Recording to record anything.");
            return;
        }
        try { await startSession({ triggerType: "Hotkey", source }); }
        catch (e) {
            sessionFailed(e);
            problemNotice("Long recording not saved", `Medal couldn't start a long recording (${e.message}).`);
        }
    }

    /** Medal's "Automatically record game sessions": start one when the game starts (and FullSessionMode is on) */
    async function maybeAutoSession() {
        if (sessionEnding) await sessionEnding.catch(() => {});
        for (let tries = 0; tries < 50; tries++) {
            const cfg = session.sessionConfig(medal);
            if (!cfg.fullSession || !game || activeSession || startingSession || !recording()) return;
            if (gsr) break;
            await sleep(100);
        }
        const cfg = session.sessionConfig(medal);
        if (!cfg.fullSession || !game || activeSession || startingSession || !recording() || !gsr) return;
        try { await startSession({ triggerType: "Automatic", source: "full-session" }); }
        catch (e) { sessionFailed(e); }
    }

    /** Medal's ScreenCaptureEnabled: Medal's desktop Screen Recording toggle starts/stops a recording */
    async function screenCaptureSession() {
        const cfg = session.sessionConfig(medal);
        if (activeSession && activeSession.source === "screen-recording" && !cfg.screenCapture) {
            await stopSession("screen-recording-stopped");
            return;
        }
        if (!cfg.screenCapture || activeSession || startingSession || sessionEnding || !recording() || !gsr) return;
        try {
            await startSession({ triggerType: "Automatic", source: "screen-recording", categoryId: session.SCREEN_RECORDING_ID,
                categoryName: "Screen Recording" });
        } catch (e) { sessionFailed(e); }
    }

    /** Ends any active session before gpu-screen-recorder is restarted for different settings or capture */
    function endSessionThen(reason, then) {
        if (!activeSession && !startingSession) { then?.(); return; }
        if (!sessionEnding) {
            sessionEnding = stopSession(reason).catch(sessionFailed).finally(() => { sessionEnding = null; });
        }
        sessionEnding.then(() => then?.());
    }
    function restartGsr() {
        if (sessionEnding) return;
        if (activeSession || startingSession)
            return void endSessionThen("restart", () => { stopGsrNow(); startGsr(); });
        stopGsrNow();
        startGsr();
    }

    function startGsr() {
        // the clip hotkeys are bound while Medal records (a game starting, with only the game recorded)
        whenReady(registerHotkeys);
        if (sessionEnding) return;
        if (!medal.ClipFolder || !devicesFound) return;
        if (!recording()) {
            if (activeSession || startingSession)
                return void endSessionThen("recording-stopped", () => { if (recording()) startGsr(); else stopGsrNow(); });
            return stopGsrNow();
        }
        const outputDir = path.join(medal.ClipFolder, "Clips", "Screen Recording");
        fs.mkdirSync(outputDir, { recursive: true });
        const how = gsrCommand();
        if (!how) return warn("gpu-screen-recorder is not installed; run install.sh again to install it");
        warnNoNewPrivs();
        fs.mkdirSync(how.socketDir, { recursive: true });
        const socket = path.join(how.socketDir, `medaltv-gsr-${process.pid}.sock`);
        const windowGame = gameOnly() && game && game.sessionId !== windowDeclined ? game : null;
        let gameWindow = null;
        if (windowGame) {
            fs.mkdirSync(gameWindowsDir, { recursive: true });
            gameWindow = gameWindowToken(windowGame);
            if (windowOpenIn !== windowGame.sessionId && fs.existsSync(gameWindow)) {
                if (windowWaiting !== windowGame.sessionId) waitForWindow(windowGame, gameWindow);
                if (activeSession || startingSession) return void endSessionThen("window-wait", () => stopGsrNow());
                return stopGsrNow();
            }
        }
        const overlayConf = overlay.overlayOptions(options);
        const pluginOn = overlayConf.enabled && !overlayPluginFailed && overlayController.pluginAvailable();
        if (overlayConf.enabled && !pluginOn && !warnedOverlayPlugin) {
            warnedOverlayPlugin = true;
            warn(`recording overlay: ${path.basename(overlayPlugin)} is missing; run install.sh again to build it`);
        }
        const gsrPre = [...how.pre];
        if (pluginOn && how.cmd === "flatpak") gsrPre.splice(1, 0, `--env=MEDALTV_OVERLAY_DIR=${overlayDir}`);
        const args = [...gsrPre, ...gsrArgs(medal, options, { outputDir, ipcSocket: socket, monitors: screens, audio: devices, gameWindow,
            plugin: pluginOn ? overlayPlugin : null, sessionDir: outputDir })];
        if (gsr && gsrRunning === args.join("\0")) {
            if (pluginOn) overlayController.start(); else overlayController.stop();
            return;
        }
        // a long recording can't continue while the recorder restarts: save it first, then start the new settings
        if (activeSession || startingSession)
            return void endSessionThen("settings-changed", () => { stopGsrNow(); startGsr(); });
        stopGsrNow();
        // the one before still has the control socket: started now, the new one can't listen on it and quits
        if (stopping) return void stopping.then(() => { if (!gsr && !stopping) startGsr(); });
        if (pluginOn) overlayController.start(); else overlayController.stop();
        gsrRunning = args.join("\0");
        gsrTracks = audioTracks(audioOptions(options, devices)).length;
        ipcSocket = socket;
        log(how.cmd, args.join(" "));
        // will-quit doesn't run when Medal is killed, crashes or restarts with app.exit(), which left the recorder
        // running with its replay buffer. setpriv asks the kernel to stop it when Medal goes, however it goes.
        // (Flatpak's sandbox then dies with it: --die-with-parent.)
        const withParent = onPath("setpriv") ? ["setpriv", "--pdeathsig", "INT", "--"] : [];
        const [cmd, ...cmdArgs] = [...withParent, how.cmd, ...args];
        const usedPlugin = pluginOn;
        const child = spawn(cmd, cmdArgs, { stdio: ["ignore", "pipe", "pipe"], env: pluginOn ? { ...process.env, MEDALTV_OVERLAY_DIR: overlayDir } : process.env });
        const startedAt = Date.now();
        gsr = child;
        let pluginLoadFailed = false;
        if (windowGame) watchGameWindow(child, windowGame, gameWindow, startedAt);
        const out = d => String(d).trim().split("\n").forEach(l => {
            if (!l) return;
            log("gsr:", l);
            if (how.cmd === "flatpak" && /kms server died or never started/.test(l)) kmsFailed();
            if (usedPlugin && /failed to load plugin|plugin.*fail|overlay plugin/i.test(l)) pluginLoadFailed = true;
            if (windowGame && /previous state: "streaming", new state: "paused"/.test(l)) windowPaused(child, windowGame);
        });
        child.stdout.on("data", out);
        child.stderr.on("data", out);
        child.on("error", e => warn(`could not start ${how.cmd}: ${e.message}`));
        child.on("exit", (code, signal) => {
            if (gsr !== child) return;
            const lost = activeSession && gsr === child ? activeSession : null;
            gsr = null;
            if (code === null && signal === null) return; // never started (the error above)
            if (lost) sessionLost(lost, code, signal);
            if (usedPlugin && code !== 0 && pluginLoadFailed && !overlayPluginFailed) {
                overlayPluginFailed = true;
                overlayController.stop();
                warn("gpu-screen-recorder couldn't load Medal's overlay plugin; recording without the overlay");
            }
            // the game's window, gone within moments: its share dialog was closed (or the desktop has no portal).
            // Starting again would ask again and again, so the monitor for the rest of this game.
            if (windowGame && code !== 0 && Date.now() - startedAt < 60000 && game?.sessionId === windowGame.sessionId) {
                windowDeclined = windowGame.sessionId;
                warn(`no window picked for ${windowGame.categoryName}; recording the monitor until it ends`);
            } else if (!needsSystemInstall()) warn(`gpu-screen-recorder stopped (${signal ?? code}); restarting in 5 s`);
            if (!needsSystemInstall()) recorderStopped();
            setTimeout(function restart() {
                // it can't work until it's installed system-wide: started again once it is
                if (!gsr && recording() && needsSystemInstall()) return void setTimeout(restart, 5000);
                // the game's window closed with the game: game detection goes back to the monitor (asking for a
                // window that's gone would open the dialog)
                if (windowGame && game?.sessionId === windowGame.sessionId && !runningGames(scanProcs()).some(g => g.key === windowGame.key)) return;
                if (!gsr && recording()) { gsrRunning = ""; startGsr(); }
            }, 5000);
        });
    }

    const gameWindowToken = g => path.join(gameWindowsDir, `${String(g.categoryId).replace(/[^\w.-]/g, "_")}.token`);
    let pickedWindow = null; // { sessionId, game, appId, title }: what the game's window share records

    /**
     * The game's window through the screen-sharing portal. Once the desktop has given a token, the window it saved
     * (KDE's restore data) is what Medal shows; a window just picked (no token before) Medal asks about.
     */
    function watchGameWindow(child, g, token, startedAt) {
        const fresh = !fs.existsSync(token);
        let tries = 0;
        const check = async () => {
            if (gsr !== child || game?.sessionId !== g.sessionId) return;
            let stat = null;
            try { stat = fs.statSync(token); } catch {}
            // the token gpu-screen-recorder writes once the desktop answers; one from before, after a few tries
            if (!stat || (stat.mtimeMs < startedAt - 1000 && tries < 3)) return ++tries < 40 && setTimeout(check, 3000);
            const win = await savedWindow(fs.readFileSync(token, "utf8").trim()).catch(e => (warn("picked window:", e.message), null));
            if (!win) return;
            pickedWindow = { sessionId: g.sessionId, game: g.categoryName, ...win };
            log(`recording window "${win.title}" (${win.appId}) for ${g.categoryName}`);
            if (fresh) askAboutWindow(g, win);
        };
        setTimeout(check, 2000);
    }

    /**
     * After a window is picked for a game, Medal asks in its own window whether it's the game (the top bar's dialog,
     * windowQuestionDialog): yes keeps it, no picks again. Medal comes up for it, and goes back as it was after.
     */
    let question = null; // { sessionId, game, title, appId, then: "hide" | "minimize" | null }
    function askAboutWindow(g, win) {
        const w = mainWindow();
        if (!w) return;
        question = { sessionId: g.sessionId, game: g.categoryName, title: win.title, appId: win.appId,
            then: !w.isVisible() ? "hide" : w.isMinimized() ? "minimize" : null };
        w.show();
        w.focus();
        w.webContents.executeJavaScript('dispatchEvent(new Event("medal-linux-game-window"))').catch(() => {});
    }
    const openQuestion = () => question && game?.sessionId === question.sessionId && gameOnly()
        ? { game: question.game, title: question.title, appId: question.appId } : null;
    function answerQuestion({ ok } = {}) {
        const q = question;
        question = null;
        if (!q) return null;
        const w = mainWindow();
        if (q.then === "hide") w?.hide();
        else if (q.then === "minimize") w?.minimize();
        log(ok ? `${q.game}'s window is "${q.title}"` : `"${q.title}" isn't ${q.game}; picking again`);
        if (!ok && game?.sessionId === q.sessionId) repickGameWindow();
        return true;
    }
    /** The window KDE saved for a restore token: { appId, title }, or null (another desktop, or not saved) */
    async function savedWindow(token) {
        if (!token) return null;
        const bus = await portal.sessionBus();
        try {
            const [, data] = await bus.call("org.freedesktop.impl.portal.PermissionStore", "/org/freedesktop/impl/portal/PermissionStore",
                "org.freedesktop.impl.portal.PermissionStore", "Lookup", "ss", ["screencast", token]);
            const [desktop, , blob] = Array.isArray(data) ? data : [];
            return desktop === "KDE" ? kdeRestoreWindows(blob)[0] ?? null : null;
        } finally { bus.close(); }
    }
    /**
     * Starts the recorder once the window KDE saved for the game is open, so KDE restores it without asking. Not on
     * KDE, or still not open after 3 minutes (the title changed?), it starts anyway: KDE asks, and saves the new one.
     */
    async function waitForWindow(g, token) {
        windowWaiting = g.sessionId;
        const saved = await savedWindow(fs.readFileSync(token, "utf8").trim()).catch(() => null);
        const until = Date.now() + 180000;
        if (saved) log(`waiting for ${g.categoryName}'s window "${saved.title}"`);
        while (game?.sessionId === g.sessionId && gameOnly()) {
            if (!saved || Date.now() > until || await windowOpen(saved.title).catch(() => true)) {
                if (saved && Date.now() > until) warn(`"${saved.title}" didn't open; asking for ${g.categoryName}'s window`);
                windowOpenIn = g.sessionId;
                break;
            }
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        windowWaiting = null;
        if (windowOpenIn === g.sessionId) startGsr();
    }
    /**
     * The game's window stopped sending pictures. If it closed (the game quitting), gpu-screen-recorder asks the portal
     * for it again in a few seconds, and KDE, finding no window, shows its picker and forgets the saved one. So the
     * recorder stops first, and waits for the window to open again (or the game to end).
     */
    async function windowPaused(child, g) {
        const title = pickedWindow?.sessionId === g.sessionId ? pickedWindow.title : null;
        if (!title || await windowOpen(title).catch(() => true) || gsr !== child) return;
        log(`${g.categoryName}'s window closed; waiting for it to open again`);
        windowOpenIn = null;
        restartGsr();
    }
    /** Whether KWin has a window titled like `title` (its window search, given nothing to search for, lists them all) */
    async function windowOpen(title) {
        const bus = await portal.sessionBus();
        try {
            const [windows] = await bus.call("org.kde.KWin", "/WindowsRunner", "org.kde.krunner1", "Match", "s", [""]);
            return windows.some(w => similarTitle(w[1], title));
        } finally { bus.close(); }
    }
    /** Forgets the running game's window and asks for it again */
    function repickGameWindow() {
        if (!game || !gameOnly()) return;
        fs.rmSync(gameWindowToken(game), { force: true });
        windowDeclined = null;
        pickedWindow = null;
        question = null;
        log(`picking ${game.categoryName}'s window again`);
        restartGsr();
    }

    // Started with no_new_privs (by Electron's app.relaunch(), which loader.js replaces, or by a sandboxing launcher),
    // Medal passes it on to gpu-screen-recorder, whose KMS capture then gets no picture: every clip is black. It
    // can't be undone from inside Medal, so say so once.
    let warnedNoNewPrivs = false;
    function warnNoNewPrivs() {
        if (warnedNoNewPrivs) return;
        warnedNoNewPrivs = true;
        let status = "";
        try { status = fs.readFileSync("/proc/self/status", "utf8"); } catch { return; }
        if (!/^NoNewPrivs:\s*1$/m.test(status)) return;
        warn("Medal was started with no_new_privs; gpu-screen-recorder's screen capture will record black");
        problemNotice("Clips will be black", "Medal was started in a way that stops it from recording your screen. Quit Medal from the tray and start it again from your app menu.");
    }

    // The Flatpak couldn't start its KMS server, as it's installed for this user only (GSR_KMS_PROXY): say so once
    let kmsHasFailed = false;
    const needsSystemInstall = () => kmsHasFailed && !fs.existsSync(GSR_KMS_PROXY);
    const systemInstallText = `gpu-screen-recorder has to be installed for the whole system to record your screen. Run this in a terminal: ${GSR_SYSTEM_INSTALL}`;
    function kmsFailed() {
        const known = kmsHasFailed;
        kmsHasFailed = true;
        if (known || !needsSystemInstall()) return;
        warn(`can't record: the gpu-screen-recorder Flatpak is installed for this user only. Run: ${GSR_SYSTEM_INSTALL}`);
        problemNotice("Medal can't record yet", systemInstallText);
    }

    /** Resolves when the recorder that was stopped last has exited */
    let stopping = null;
    /** Stops gpu-screen-recorder; an active long recording is saved first, then it is stopped */
    function stopGsr() {
        if (activeSession || startingSession) {
            if (sessionEnding) return;
            sessionEnding = stopSession("recorder-stopped").catch(sessionFailed).finally(() => {
                sessionEnding = null;
                stopGsrNow();
            });
            return;
        }
        stopGsrNow();
    }
    function stopGsrNow() {
        overlayController.stop();
        const child = gsr;
        gsr = null;
        gsrRunning = "";
        if (!child || child.exitCode !== null || child.signalCode !== null) return;
        const exited = new Promise(resolve => {
            const force = setTimeout(() => child.kill("SIGKILL"), 5000);
            child.once("exit", () => { clearTimeout(force); resolve(); });
        });
        const done = exited.then(() => { if (stopping === done) stopping = null; });
        stopping = done;
        // bwrap, which runs the Flatpak, dies of a signal without passing it on: the recorder in it is asked itself,
        // and bwrap exits after it
        let recorders = [];
        try { recorders = startedRecorders(readProcs(), child.pid); } catch {}
        if (!recorders.length) return void child.kill("SIGINT");
        for (const pid of recorders) try { process.kill(pid, "SIGINT"); } catch {} // gone already
    }

    /** Asks gpu-screen-recorder to save the last `seconds`; resolves with the saved file */
    const saveReplay = seconds => gsrRequest("save-replay", { seconds }, { timeoutMs: 60000 });

    /** One of Medal's settings, as its settings pages have it */
    const setting = async key => {
        const get = ipcMain._invokeHandlers?.get("setting:get");
        try { return get ? await get({}, key) : medal[key]; } catch { return medal[key]; }
    };

    // Sound Alerts › Clip Saved: Medal's clip sound, played when the hotkey is pressed (on Windows its recorder does
    // this). Medal's sounds come with it, except "Default", which comes with its Windows recorder: install.sh saves
    // that one next to the app (clip-sound.wav); without it, "pop" plays.
    const soundDir = path.join(process.resourcesPath, "_app.asar.unpacked", "src", "assets", "sound-alerts");
    const defaultSound = path.join(process.resourcesPath, "..", "..", "clip-sound.wav");
    const player = ["pw-play", "paplay", "aplay"].find(onPath);
    /** The file of a clip sound: "default", "custom" (the user's ClipSoundPath), a sound's name or its file */
    function soundFile(sound, custom) {
        if (!sound || sound === "default") return fs.existsSync(defaultSound) ? defaultSound : path.join(soundDir, "pop.wav");
        if (sound === "custom") return custom || null;
        if (path.isAbsolute(sound)) {
            // Medal's own sounds may be named by their place inside _app.asar; the files are in _app.asar.unpacked
            const unpacked = sound.replace(/([\\/])_app\.asar([\\/])/, "$1_app.asar.unpacked$2");
            return fs.existsSync(sound) ? sound : fs.existsSync(unpacked) ? unpacked : path.join(soundDir, path.basename(sound));
        }
        return path.join(soundDir, `${sound}.wav`);
    }
    async function playSound(file) {
        if (!player || !file || !fs.existsSync(file)) return;
        const v = Math.max(0, Math.min(150, Number((await setting("AudioNotificationVolume")) ?? 100))) / 100; // Medal's volume goes to 150%
        const args = player === "pw-play" ? ["--volume", String(v), file] : player === "paplay" ? [`--volume=${Math.round(v * 65536)}`, file] : [file];
        spawn(player, args, { stdio: "ignore" }).on("error", () => {});
    }
    async function clipSound() {
        const [all, clipSaved, sound, custom] = await Promise.all(
            ["GlobalSoundAlerts", "ClipSavedSoundAlerts", "ClipSound", "ClipSoundPath"].map(setting));
        if (all === false || clipSaved === false) return;
        await playSound(soundFile(sound, custom));
    }

    /** Every process as otherRecorders wants it, from /proc */
    function readProcs() {
        const procs = [];
        for (const name of fs.readdirSync("/proc")) {
            if (!/^\d+$/.test(name)) continue;
            try {
                const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
                // "pid (comm) state ppid …"; comm can hold spaces and parentheses
                const close = stat.lastIndexOf(")");
                const comm = stat.slice(stat.indexOf("(") + 1, close);
                const ppid = Number(stat.slice(close + 2).split(" ")[1]);
                const argv0 = fs.readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0")[0];
                procs.push({ pid: Number(name), ppid, comm, argv0 });
            } catch {} // gone already, or not ours to read
        }
        return procs;
    }
    const findOtherRecorders = () => { try { return otherRecorders(readProcs(), process.pid); } catch { return []; } };

    const icon = path.join(process.resourcesPath, "..", "..", "medal.png");
    /** A notice that something went wrong; shown even with Medal's notifications off, as it's about lost clips */
    /** Medal's own window (not its overlay) */
    const mainWindow = () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.getTitle() !== "" && !/overlay/i.test(w.getTitle()))
        ?? BrowserWindow.getAllWindows().find(w => !w.isDestroyed()) ?? null;
    function problemNotice(title, body) {
        if (!Notification.isSupported()) return;
        const n = new Notification({ title, body, ...(fs.existsSync(icon) ? { icon } : {}) });
        n.on("click", () => {
            const win = mainWindow();
            win?.show();
            win?.focus();
        });
        n.show();
    }

    /** The hotkey's sound already played, so say the clip wasn't saved, and why if another recorder is in the way */
    function clipFailed(e) {
        warn("clip failed:", e.message);
        if (!gsr && needsSystemInstall()) return problemNotice("Clip not saved", systemInstallText);
        const others = findOtherRecorders();
        if (others.length) warn("other recorders:", JSON.stringify(others));
        problemNotice("Clip not saved", others.length ? otherRecordersText(others) : `Medal's recorder isn't working right now (${e.message}).`);
    }

    // Medal's recorder keeps getting restarted when something else holds what it needs; say so, once in a while
    let lastStuckNotice = 0;
    function recorderStopped() {
        const others = findOtherRecorders();
        if (!others.length || Date.now() - lastStuckNotice < 10 * 60 * 1000) return;
        lastStuckNotice = Date.now();
        warn("other recorders:", JSON.stringify(others));
        problemNotice("Medal isn't recording", otherRecordersText(others));
    }

    /**
     * A clip's H.264 header as stored, where it is, and the first video packet as ffmpeg reads it (ffprobe shows a
     * header and packet positions it already corrected). null for another codec or a file that can't be read.
     */
    const readHeader = file => new Promise(resolve => {
        execFile("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-c", "copy", "-frames:v", "1", "-f", "data", "-"],
            { timeout: 30000, encoding: "buffer", maxBuffer: 64 << 20 }, (err, packet) => {
                if (err) return resolve(null);
                try {
                    const fd = fs.openSync(file, "r");
                    try {
                        const avcc = mp4Avcc((pos, len) => {
                            const b = Buffer.alloc(len);
                            return b.subarray(0, fs.readSync(fd, b, 0, len, pos));
                        }, fs.fstatSync(fd).size);
                        resolve(avcc && { ...avcc, packet });
                    } finally { fs.closeSync(fd); }
                } catch { resolve(null); }
            });
    });

    /** How many audio tracks a clip has, and whether they have names (titles; an MP4 remux drops them) */
    const probeAudio = file => new Promise(resolve => {
        execFile("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream_tags=name,title", "-of", "json", file],
            { timeout: 30000 }, (err, out) => {
                try {
                    const { streams = [] } = JSON.parse(out);
                    resolve({ tracks: streams.length, named: streams.some(s => s.tags?.name || s.tags?.title) });
                } catch { resolve({ tracks: 0, named: true }); }
            });
    });

    /**
     * Fixes a clip for Medal into a temporary file next to it, which then replaces it, keeping its dates: its audio
     * tracks titled (with `titles`, or "auto": a clip with Medaltv-Linux's tracks that lost their titles), and its
     * H.264 header written over with the stream's own SPS/PPS (see headerMismatch, rebuiltAvcc) when it disagrees and
     * the right one is as long. A clip that can't be fixed stays as it is. Resolves with what it fixed, or "".
     */
    async function fixClip(file, { titles = 0 } = {}) {
        // a clip saved while gpu-screen-recorder restarts can take a moment to be readable
        const header = await readHeader(file) ?? await new Promise(r => setTimeout(r, 1500)).then(() => readHeader(file));
        const mismatch = !!header && headerMismatch(header.data, header.packet);
        if (titles === "auto") {
            const audio = await probeAudio(file);
            titles = audio.tracks === TRACK_TITLES.length && !audio.named ? audio.tracks : 0;
        }
        if (!mismatch && !titles) return "";
        const tmp = path.join(path.dirname(file), `.${path.basename(file, ".mp4")}.fixed.mp4`);
        try {
            if (titles) {
                await new Promise((resolve, reject) => execFile("ffmpeg", titleTracksArgs(file, tmp, titles), { timeout: 300000 }, err => err ? reject(err) : resolve()));
            } else fs.copyFileSync(file, tmp, fs.constants.COPYFILE_FICLONE);
            let fixed = titles ? "track titles" : "";
            if (mismatch) {
                // the remux kept the header, maybe elsewhere in the file
                const at = await readHeader(tmp), avcc = at && rebuiltAvcc(at.data, at.packet);
                if (!avcc) throw new Error("its stream has no SPS/PPS to fix the header with");
                if (avcc.length === at.data.length) {
                    const fd = fs.openSync(tmp, "r+");
                    try { fs.writeSync(fd, avcc, 0, avcc.length, at.pos); } finally { fs.closeSync(fd); }
                } else {
                    const pass = path.join(path.dirname(file), `.${path.basename(file, ".mp4")}.header.mp4`);
                    try {
                        // a remux drops the titles, so the last one sets them again
                        for (const [from, to, t] of [[tmp, pass, 0], [pass, tmp, titles]])
                            await new Promise((resolve, reject) => execFile("ffmpeg", rebuildHeaderArgs(from, to, t), { timeout: 300000 }, err => err ? reject(err) : resolve()));
                    } finally { fs.rmSync(pass, { force: true }); }
                }
                const check = await readHeader(tmp);
                if (!check || headerMismatch(check.data, check.packet)) throw new Error("the header still disagrees after fixing it");
                fixed = fixed ? `header and ${fixed}` : "header";
            }
            if (!fixed) throw new Error("nothing to fix");
            const before = fs.statSync(file);
            fs.utimesSync(tmp, before.atime, before.mtime);
            fs.renameSync(tmp, file);
            return fixed;
        } catch (e) {
            fs.rmSync(tmp, { force: true });
            if (e.message !== "nothing to fix") warn(`could not fix ${file} for Medal: ${String(e.message).trim()}`);
            return "";
        }
    }

    /**
     * Once: clips gpu-screen-recorder saved before Medaltv-Linux fixed their headers, one at a time in the background,
     * and their audio tracks titled again where the first fixes dropped the titles. Only its own clips
     * (Replay_*.mp4) in Medal's clip folder.
     */
    let repairing = false;
    async function repairOldClips() {
        if (repairing || options.headersFixed >= 6 || !medal.ClipFolder) return;
        repairing = true;
        const root = path.join(medal.ClipFolder, "Clips"), found = [];
        const walk = dir => {
            let entries = [];
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
            for (const e of entries) {
                const full = path.join(dir, e.name);
                if (e.isDirectory()) walk(full);
                else if (e.isFile() && /^Replay_.*\.mp4$/.test(e.name)) found.push(full);
            }
        };
        walk(root);
        let fixed = 0;
        for (const file of found) {
            const what = await fixClip(file, { titles: "auto" });
            if (what) { fixed++; log(`fixed ${path.basename(file)} for Medal's editor: ${what}`); }
        }
        log(`checked ${found.length} older clips, fixed ${fixed} for Medal's editor`);
        saveOptions({ ...options, headersFixed: 6 });
    }

    async function clip(seconds) {
        if (!gsr && !recordDesktop() && !game && medal.RecordingEnabled !== false) {
            log("clip hotkey: not recording, Record Desktop is off and no game is running");
            problemNotice("Not recording", "Medal only records while you play a game it detects. Choose Record desktop in Settings › Linux Recording to clip anything.");
            return;
        }
        clipSound().catch(() => {});
        const tracks = gsrTracks;
        const file = await saveReplay(seconds);
        log(`saved the last ${seconds} s to ${file}`);
        const fixed = await fixClip(file, { titles: tracks === TRACK_TITLES.length ? tracks : 0 });
        if (fixed) log(`fixed for Medal's editor: ${fixed}`);
        await call("contentCreate", {
            uuid: randomUUID(),
            clipLocation: file,
            clipType: "clip",
            captureType: "monitor",
            gameCategoryId: game?.categoryId ?? SCREEN_RECORDING,
            ...(game ? { processName: game.processName } : {}),
            createdAt: Date.now(),
            // a Roblox experience: Medal uploads it as the clip's subgame (from the Windows recorder's event data)
            metadata: { triggerType: "Hotkey", clipDurationSec: seconds, exportStatsDuration: seconds,
                ...(game?.roblox?.subgameId ? { eventobj: { data: { subgameId: game.roblox.subgameId } } } : {}) },
        });
    }

    // Clip and long recording hotkeys. On Wayland they go through the desktop's GlobalShortcuts portal (portal.js),
    // one shortcut per hotkey with its keys in its id, so the desktop (KDE Plasma's System Settings too) follows changes
    // made in Medal. Elsewhere, or with no portal, they're Electron's. Each change is a round trip to the desktop, so
    // they're only bound again when Medal's hotkeys change.
    let shortcutPortal = null, portalHotkeys = new Map();
    function getPortal() {
        if (!wayland) return Promise.resolve(null);
        shortcutPortal ??= portal.globalShortcuts({
            onActivated: id => {
                const h = portalHotkeys.get(id);
                if (!h) return;
                if (h.kind === "session") toggleSession("Hotkey").catch(sessionFailed);
                else clip(h.seconds).catch(clipFailed);
            },
            log: warn,
        }).catch(e => {
            warn(`no GlobalShortcuts portal (${e.message}); using Electron's global shortcuts`);
            return null;
        });
        return shortcutPortal;
    }

    let registered = "";
    function registerHotkeys() {
        const clips = hotkeys(medal)
            .filter(h => clipLength(h.action) !== null && (!h.device || h.device === "keyboard"))
            .map(h => ({ kind: "clip", inputs: h.inputs, seconds: clipLength(h.action) }));
        const sessions = session.sessionHotkeys(medal).map(h => ({ kind: "session", inputs: h.inputs }));
        const wanted = !recording() || capturing ? [] : [...clips, ...sessions];
        const key = JSON.stringify(wanted);
        if (key === registered) return;
        registered = key;
        getPortal().then(p => p ? bindPortal(p, wanted) : bindElectron(wanted));
    }

    function bindPortal(p, wanted) {
        const list = [], bound = new Map();
        for (const w of wanted) {
            const trigger = portal.xdgTrigger(w.inputs);
            if (!trigger) { warn(`can't use the hotkey "${w.inputs}" on Linux`); continue; }
            const id = w.kind === "session" ? portal.shortcutId("session", w.inputs) : portal.shortcutId(`clip-${w.seconds}`, w.inputs);
            if (bound.has(id)) continue;
            bound.set(id, w);
            list.push({ id, trigger, description: w.kind === "session"
                ? `Start/stop long recording (${w.inputs})` : `Save a ${w.seconds} s clip (${w.inputs})` });
        }
        portalHotkeys = bound;
        p.bind(list, { component: APP_ID }).then(boundList => {
            for (const b of boundList) {
                const w = bound.get(b.id), trigger = b.trigger || "(none; set it in the desktop's settings)";
                if (!w) continue;
                log(w.kind === "session" ? `long recording hotkey ${trigger} starts/stops long recordings`
                    : `clip hotkey ${trigger} saves ${w.seconds} s`);
            }
        }, e => warn("could not bind the hotkeys:", e.message));
    }

    function bindElectron(wanted) {
        for (const a of shortcuts) globalShortcut.unregister(a);
        shortcuts = [];
        for (const w of wanted) {
            const acc = accelerator(w.inputs);
            if (!acc) { warn(`can't use the hotkey "${w.inputs}" on Linux`); continue; }
            if (shortcuts.includes(acc)) continue;
            const ok = globalShortcut.register(acc, w.kind === "session"
                ? () => toggleSession("Hotkey").catch(sessionFailed) : () => clip(w.seconds).catch(clipFailed));
            if (ok) shortcuts.push(acc);
            log(ok ? (w.kind === "session" ? `long recording hotkey ${acc} starts/stops long recordings`
                : `clip hotkey ${acc} saves ${w.seconds} s`) : `could not register the hotkey ${acc}; is another app using it?`);
        }
    }
    const whenReady = fn => app.isReady() ? fn() : app.once("ready", fn);

    // Setting a hotkey in Medal's settings: Medal asks the recorder to capture the next key combination. The keys
    // are read from Medal's own window (which has focus while you set it); our shortcuts are off meanwhile.
    let capturing = null;
    function startCapture() {
        stopCapture();
        const listener = (event, input) => {
            if (input.type !== "keyDown" || input.isAutoRepeat) return;
            event.preventDefault();
            const mods = heldModifiers(input);
            if (input.code === "Escape" && !mods.length) {
                stopCapture();
                call("hotkeyCaptureCancelled").catch(() => {});
                return;
            }
            const name = keyName(input);
            if (!name) {
                call("hotkeyCaptureState", { modifiers: mods }).catch(() => {});
                return;
            }
            stopCapture();
            call("hotkeyCaptured", { device: "keyboard", inputs: [...mods, name].join(" + ") }).catch(() => {});
        };
        const all = webContents.getAllWebContents();
        for (const wc of all) wc.on("before-input-event", listener);
        capturing = () => all.forEach(wc => !wc.isDestroyed() && wc.off("before-input-event", listener));
        registerHotkeys();
        return true;
    }
    function stopCapture() {
        capturing?.();
        capturing = null;
        whenReady(registerHotkeys);
        return true;
    }

    // What each monitor shows right now, small, for the monitor pickers: gpu-screen-recorder takes a screenshot the
    // way it records (no screen-sharing prompt). A few seconds old, or more where taking them is slow; one round at a time.
    let previews = null, previewsUntil = 0, previewing = null;
    function monitorPreviews() {
        if (previews && Date.now() < previewsUntil) return Promise.resolve(previews);
        return previewing ??= (async () => {
            const how = gsrCommand();
            await monitorList.soon();
            const out = {}, start = Date.now();
            if (how) await Promise.all(screens.map(m => new Promise(resolve => {
                const file = path.join(how.socketDir, `medaltv-preview-${process.pid}-${m.name}.jpg`);
                execFile(how.cmd, [...how.pre, "-w", m.name, "-c", "jpg", "-s", "480x270", "-q", "medium", "-o", file], { timeout: 5000 }, () => {
                    try { out[m.name] = `data:image/jpeg;base64,${fs.readFileSync(file).toString("base64")}`; } catch {}
                    fs.rmSync(file, { force: true });
                    resolve();
                });
            })));
            previews = out;
            previewsUntil = Date.now() + Math.max(3000, 10 * (Date.now() - start));
            return out;
        })().finally(() => { previewing = null; });
    }

    // (Linux Recording asks for the options every few seconds)
    const monitorList = lookup("--list-monitors", 30000, out => { screens = monitors(out); });
    const audioList = lookup("--list-audio-devices", 5000, out => { devices = audioDevices(out); });
    async function audioSettings() {
        const pending = await audioList.soon();
        return { ...(devices ?? audioDevices("")), values: audioOptions(options, devices), pending };
    }
    // the Audio page's choices, saved with gpu-screen-recorder's options
    const AUDIO_KEYS = { output: "audioOutput", input: "audioInput", separateTracks: "separateTracks" };
    function setAudioOption({ key, value } = {}) {
        if (!AUDIO_KEYS[key]) return null;
        if (key === "separateTracks" ? typeof value !== "boolean" : typeof value !== "string" || !value) return null;
        saveOptions({ ...options, [AUDIO_KEYS[key]]: value });
        startGsr();
        return { ...(devices ?? audioDevices("")), values: audioOptions(options, devices) };
    }
    // the Input overlay section's settings, saved in recorder.json and rendered by overlay.js
    async function overlaySettingsResponse() {
        overlayController.setOptions(options);
        return overlay.overlaySettings(overlayController);
    }
    async function setOverlayOption({ key, value } = {}) {
        const update = overlay.overlaySetting(key, value);
        if (!update) return null;
        if (key === "enabled" && value === true) overlayPluginFailed = false;
        saveOptions({ ...options, ...update });
        overlayController.setOptions(options);
        if (key === "enabled" && !options.overlayEnabled) overlayController.disable();
        log(`overlay: ${key}=${JSON.stringify(value)}`);
        startGsr();
        return overlaySettingsResponse();
    }
    const optionValues = () => ({ ...gsrOptions(options, fields), recordDesktop: recordDesktop(), gameOnly: gameOnly(), gameOnlyAvailable: wayland,
        fullSession: medal.FullSessionMode === true, sessionActive: !!activeSession,
        playing: game?.categoryName ?? null, playingIcon: game ? gameIcon(game.categoryId) : null,
        gameWindow: pickedWindow && game && pickedWindow.sessionId === game.sessionId ? { game: pickedWindow.game, title: pickedWindow.title } : null });
    async function recorderOptions() {
        const pending = await monitorList.soon();
        if (!screens.length) return { fields, values: optionValues(), pending };
        return { fields: [monitorField(screens), ...fields], values: { monitor: captureTarget(medal.MonitorDeviceName, screens), ...optionValues() }, pending };
    }
    async function setRecorderOption({ key, value } = {}) {
        if (key === "repickGameWindow") {
            repickGameWindow();
            return recorderOptions();
        }
        if (key === "forgetGameWindows") {
            // each game's window is asked for again; the one playing now right away
            fs.rmSync(gameWindowsDir, { recursive: true, force: true });
            windowDeclined = null;
            pickedWindow = null;
            log("forgot the games' windows");
            if (game && gameOnly()) restartGsr();
            return recorderOptions();
        }
        if (key === "fullSession") {
            if (typeof value !== "boolean") return null;
            const update = ipcMain._invokeHandlers?.get("setting:updateBulk");
            if (update) await update({}, { FullSessionMode: value }).catch(e => warn("could not set FullSessionMode:", e.message));
            const was = lastFullSession;
            medal.FullSessionMode = value;
            const cfg = session.sessionConfig(medal);
            lastFullSession = cfg.fullSession;
            log(`Automatically record game sessions: ${value ? "on" : "off"}`);
            if (!value && activeSession?.auto) stopSession("automatic-stopped").catch(sessionFailed);
            startGsr();
            if (value && was !== true) maybeAutoSession().catch(sessionFailed);
            return recorderOptions();
        }
        if (key === "recordDesktop") {
            if (typeof value !== "boolean") return null;
            saveOptions({ ...options, recordDesktop: value });
            log(value ? "Record Desktop on: recording all the time" : "Record Desktop off: recording only while a game runs");
            startGsr();
            return recorderOptions();
        }
        if (key === "monitor") {
            await monitorList.soon();
            const update = ipcMain._invokeHandlers?.get("setting:updateBulk");
            if (!update || !screens.some(m => m.name === value)) return null;
            // Medal's own setting, so its settings and the recorder agree; Medal sends it back, which restarts the recorder
            await update({}, { MonitorDeviceName: value });
            medal.MonitorDeviceName = value;
            startGsr();
            return recorderOptions();
        }
        const field = fields.find(f => f.key === key);
        if (!field || !field.choices.some(c => c.value === value)) return null;
        saveOptions({ ...options, ...gsrOptions(options, fields), [key]: value });
        startGsr();
        return recorderOptions();
    }

    /**
     * Once: gpu-screen-recorder's defaults for Medal's quality settings and for its own options. And once: Uploads
     * "Never". Medal's default, "When my game closes", uploads a clip right away when no game was detected (any game
     * but Steam's), so every clip would go online. Changing it afterwards in Medal sticks.
     */
    async function setDefaults() {
        const update = ipcMain._invokeHandlers?.get("setting:updateBulk");
        if (!update) return warn("could not set gpu-screen-recorder's defaults: Medal's settings changed");
        if (!options.uploadsOff) {
            await update({}, { AutoUploadOption: "OFF" });
            saveOptions({ ...options, uploadsOff: 1 });
            log("set Uploads to Never");
        }
        if (options.defaultsSet) return;
        const defaults = medalDefaults(screens.find(m => m.name === captureTarget(medal.MonitorDeviceName, screens)));
        await update({}, defaults);
        saveOptions({ ...options, defaultsSet: 1, uploadsOff: 1 });
        log("set gpu-screen-recorder's defaults:", JSON.stringify(defaults));
    }

    // Running games. Medal shows the game it's told about (its "waiting for game" box, the game's settings, its
    // clips under the game) and uploads clips after the game ends if Uploads is "When my game closes".
    let game = null, gameTimer = null;
    const home = app.getPath("home");
    const steamLibraries = () => {
        const libs = new Set();
        for (const root of STEAM_ROOTS) {
            try { vdfValues(fs.readFileSync(path.join(home, root, "steamapps", "libraryfolders.vdf"), "utf8"), "path").forEach(p => libs.add(p)); } catch {}
        }
        return [...libs];
    };
    const steamNames = new Map(); // app id → name, or null for none (a non-Steam game added to Steam)
    const steamName = appId => {
        if (steamNames.has(appId)) return steamNames.get(appId);
        let name = null;
        for (const lib of steamLibraries()) {
            try { name = vdfValues(fs.readFileSync(path.join(lib, "steamapps", `appmanifest_${appId}.acf`), "utf8"), "name")[0] ?? null; break; } catch {}
        }
        if (name || steamNames.size < 500) steamNames.set(appId, name);
        return name;
    };
    /** Running processes as game detection and the picker want them: program name, Flatpak app, Steam app id, window */
    function scanProcs() {
        const out = [];
        let pids = [];
        try { pids = fs.readdirSync("/proc").filter(p => /^\d+$/.test(p)); } catch { return out; }
        for (const pid of pids) {
            let cmdline, comm;
            try {
                cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
                comm = fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim();
            } catch { continue; } // gone already, or not ours to read
            // some sandboxed programs (Sober) don't let others read their environment
            let environ = "", cgroup = "";
            try { environ = fs.readFileSync(`/proc/${pid}/environ`, "latin1"); } catch {}
            try { cgroup = fs.readFileSync(`/proc/${pid}/cgroup`, "utf8"); } catch {}
            const argv = cmdline.split("\0");
            let tty = false;
            try { tty = /^\/dev\/(pts\/|tty)/.test(fs.readlinkSync(`/proc/${pid}/fd/0`)); } catch {}
            const env = name => environ.match(new RegExp(`(?:^|\0)${name}=([^\0]*)`))?.[1] || null;
            const app = macApp(argv.slice(1));
            out.push({ pid: Number(pid), comm, name: app ?? programName(argv[0], comm), macApp: app, flatpak: flatpakApp(cgroup), steamAppId: steamAppId(environ),
                gui: /(?:^|\0)(?:WAYLAND_DISPLAY|DISPLAY)=/.test(environ), helper: argv.some(a => a.startsWith("--type=")), tty,
                exe: winePath(argv[0], env("WINEPREFIX")), heroicApp: env("HEROIC_APP_NAME") });
        }
        return out;
    }
    /** Running Steam games: app id → a process name */
    function runningSteamGames(procs) {
        const out = new Map();
        for (const { steamAppId: id, comm } of procs) {
            if (!id) continue;
            // the game's own process rather than Steam's launch helpers
            if (!out.has(id) || /\.exe$/i.test(comm) || !/^(reaper|steam|pv-|pressure|srt-|proton|python|wine|bwrap|sh|bash)/i.test(comm)) out.set(id, comm);
        }
        return out;
    }
    // the games Heroic, Lutris, Faugus and Bottles have installed, to name the Wine games they start; read again every minute
    let library = null, libraryAt = 0;
    function launcherLibrary() {
        if (library && Date.now() - libraryAt < 60000) return library;
        const heroic = new Map(), installs = [];
        const json = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
        for (const root of [path.join(home, ".config", "heroic"), path.join(home, ".var", "app", "com.heroicgameslauncher.hgl", "config", "heroic")]) {
            const files = ["legendaryConfig/legendary/installed.json", "store_cache/legendary_library.json", "gog_store/installed.json",
                "store_cache/gog_library.json", "nile_config/nile/installed.json", "store_cache/nile_library.json", "sideload_apps/library.json"]
                .map(f => json(path.join(root, f))).filter(Boolean);
            const titles = new Map();
            files.forEach(f => libraryTitles(f, titles));
            titles.forEach((title, id) => heroic.set(id, title));
            files.forEach(f => libraryInstalls(f, titles, installs));
        }
        for (const root of [path.join(home, ".config", "faugus-launcher"), path.join(home, ".var", "app", "io.github.Faugus.faugus-launcher", "config", "faugus-launcher")])
            libraryInstalls(json(path.join(root, "games.json")) ?? [], new Map(), installs);
        // Bottles: each bottle's programs, in its folder or, for a bottle kept elsewhere, where its placeholder.yml says
        for (const root of [path.join(home, ".local", "share", "bottles", "bottles"), path.join(home, ".var", "app", "com.usebottles.bottles", "data", "bottles", "bottles")]) {
            let bottles = [];
            try { bottles = fs.readdirSync(root); } catch { continue; }
            for (const name of bottles) {
                let dir = path.join(root, name);
                try {
                    const placeholder = fs.readFileSync(path.join(dir, "placeholder.yml"), "utf8").match(/^Path:\s*['"]?(.+?)['"]?\s*$/m)?.[1];
                    if (placeholder) dir = placeholder;
                } catch {}
                try { installs.push(...bottlesPrograms(fs.readFileSync(path.join(dir, "bottle.yml"), "utf8"), dir)); } catch {}
            }
        }
        for (const db of [path.join(home, ".local", "share", "lutris", "pga.db"), path.join(home, ".var", "app", "net.lutris.Lutris", "data", "lutris", "pga.db")]) {
            if (!fs.existsSync(db)) continue;
            try {
                const { DatabaseSync } = require("node:sqlite");
                const lutris = new DatabaseSync(db, { readOnly: true });
                try {
                    for (const { name, directory } of lutris.prepare("SELECT name, directory FROM games WHERE installed = 1 AND directory != ''").all())
                        installs.push({ dir: directory, title: name });
                } finally { lutris.close(); }
            } catch (e) { warn("Lutris library:", e.message); }
        }
        library = { heroic, installs };
        libraryAt = Date.now();
        return library;
    }
    /** Every running game, most specific first: Steam's, then programs you added, then KNOWN_GAMES, then Wine's */
    function runningGames(procs) {
        const steam = [...runningSteamGames(procs)].map(([appId, processName]) => {
            const name = steamName(appId);
            return { key: `steam:${appId}`, name: name && !STEAM_TOOLS.test(name) ? name : null, processName, appId };
        });
        const wine = procs.some(p => p.exe) ? wineGames(procs, launcherLibrary(), id => steamName(id) !== null) : [];
        return [...steam, ...programGames(procs, options.games ?? []), ...wine];
    }
    // games with no Medal game (Steam's tools, or not in Medal's list), and when that was found: asked again after a
    // minute, as the lookup also fails while Medal is signing in or its servers don't answer
    const unknown = new Map();
    const gameContexts = () => [{ type: "CATEGORY", externalId: game.categoryId, metadata: { recording: recording() } },
        ...(game.roblox?.universeId ? [{ type: "ROBLOX_UNIVERSE", externalId: game.roblox.universeId, metadata: { name: game.roblox.name ?? "" } }] : [])];
    /**
     * The Medal game for a running game, by its names in turn. A name from its folders (strict) only counts when Medal's
     * game has exactly that name, as Medal's search otherwise settles for any game whose name is in it.
     */
    async function findGame(found, lookup, info) {
        for (const name of found.names ?? (found.name ? [found.name] : [])) {
            const id = await lookup(name).catch(() => null);
            if (!id) continue;
            const game = info?.(id);
            if (!found.strict || (game && (sameGame(game.categoryName, name) || sameGame(game.alternativeName, name)))) return id;
        }
        return null;
    }
    async function checkGames() {
        const running = runningGames(scanProcs());
        if (game && running.some(g => g.key === game.key)) {
            if (game.known === "roblox") await checkRoblox();
            return;
        }
        if (game) {
            const ended = game;
            if ((activeSession && activeSession.gameSessionId === ended.sessionId) || activeSession?.auto)
                await stopSession("game-ended").catch(sessionFailed);
            game = null;
            log(`game ended: ${ended.categoryName}`);
            startGsr(); // stops it, or goes back to the monitor
            await call("gameState", { contexts: [], sessionId: ended.sessionId }).catch(() => {});
            await call("gameEnded", { categoryId: ended.categoryId, categoryName: ended.categoryName }).catch(() => {});
        }
        const lookup = globalThis[GAME_LOOKUP], info = globalThis[GAME_INFO];
        if (!lookup) return;
        for (const found of running) {
            if (Date.now() - (unknown.get(found.key) ?? 0) < 60000) continue;
            const categoryId = found.categoryId ?? await findGame(found, lookup, info);
            if (!categoryId) { unknown.set(found.key, Date.now()); if (found.name) log(`no Medal game found for "${found.name}" (asking again in a minute)`); continue; }
            const categoryName = found.categoryName ?? info?.(categoryId)?.categoryName ?? found.name;
            game = { ...found, categoryId, categoryName, sessionId: randomUUID() };
            log(`game started: ${categoryName} (${found.key}, Medal ${categoryId})`);
            startGsr();
            await call("gameStarted", { categoryId, categoryName }).catch(e => warn("gameStarted:", e.message));
            if (game.known === "roblox") await checkRoblox(true);
            else await call("gameState", { sessionId: game.sessionId, contexts: gameContexts() }).catch(e => warn("gameState:", e.message));
            maybeAutoSession().catch(sessionFailed);
            return;
        }
    }

    // Roblox: the experience being played, from Roblox's log (Sober's, or the macOS client's in Quadra's prefix), tells
    // Medal which one (its "subgame"), as Medal's Windows recorder does. Clips are tagged with it, which Roblox quests count.
    const soberLogs = path.join(home, ".var", "app", SOBER, "data", "sober", "sober_logs");
    const quadraData = [path.join(home, ".local", "share", "quadra"), path.join(home, ".var", "app", QUADRA, "data", "quadra")];
    const robloxNames = new Map(); // place id → { universeId, name }
    async function robloxExperience(place) {
        if (robloxNames.has(place.placeId)) return robloxNames.get(place.placeId);
        const get = url => fetch(url, { signal: AbortSignal.timeout(8000) }).then(r => r.ok ? r.json() : null).catch(() => null);
        const universeId = place.universeId ?? (await get(`https://apis.roblox.com/universes/v1/places/${place.placeId}/universe`))?.universeId?.toString();
        if (!universeId) return null;
        const name = (await get(`https://games.roblox.com/v1/games?universeIds=${universeId}`))?.data?.[0]?.name ?? null;
        // Medal's own id for it, which its server tags clips with; not cached while Medal can't say (signed out, offline)
        const subgame = await globalThis[SUBGAME]?.(universeId)?.catch(e => (warn("Medal subgame:", e.message), null));
        const subgameId = subgame?.subgameId ?? subgame?.id ?? null;
        const experience = { universeId, name, subgameId: subgameId == null ? null : String(subgameId) };
        if (subgameId != null) robloxNames.set(place.placeId, experience);
        return experience;
    }
    const files = dir => { try { return fs.readdirSync(dir).map(f => path.join(dir, f)); } catch { return []; } };
    /** The newest Roblox log: the running client's */
    function robloxLog() {
        try {
            const quadraLogs = quadraData.flatMap(d => files(path.join(d, "prefix", "root", "Users")))
                .flatMap(user => files(path.join(user, "Library", "Logs", "Roblox")))
                .filter(f => robloxPlayerLog(path.basename(f)));
            const mtime = f => { try { const s = fs.statSync(f); return s.isFile() ? s.mtimeMs : -1; } catch { return -1; } };
            const newest = [...files(soberLogs), ...quadraLogs].filter(f => mtime(f) >= 0).sort((a, b) => mtime(b) - mtime(a))[0];
            if (!newest) return "";
            const { size } = fs.statSync(newest), fd = fs.openSync(newest, "r");
            try {
                const length = Math.min(size, 1 << 20), buf = Buffer.alloc(length);
                fs.readSync(fd, buf, 0, length, size - length);
                return buf.toString("utf8");
            } finally { fs.closeSync(fd); }
        } catch { return ""; }
    }
    async function checkRoblox(force = false) {
        const playing = game;
        const place = robloxPlace(robloxLog());
        const experience = place ? await robloxExperience(place) : null;
        if (game !== playing) return;
        const before = game.roblox?.universeId ?? null;
        game.roblox = experience;
        if (!force && before === (experience?.universeId ?? null)) return;
        log(experience ? `Roblox experience: ${experience.name ?? "?"} (universe ${experience.universeId}, Medal subgame ${experience.subgameId ?? "unknown"})` : "Roblox: not in an experience");
        await call("gameState", { sessionId: game.sessionId, contexts: gameContexts() }).catch(e => warn("gameState:", e.message));
    }

    // Programs you add on Recorder Settings (Game detection): one you pick from the running programs, matched to one
    // of Medal's games by a name (the program's, or one you type) the way Medal matches imported clips.
    // each game with its icon from Medal, for the page
    const gameIcon = id => { const c = id && globalThis[GAME_INFO]?.(id); return c?.icon || c?.categoryThumbnail || null; };
    const detectionState = () => ({ games: (options.games ?? []).map(g => ({ ...g, icon: gameIcon(g.categoryId) })),
        playing: game ? { categoryName: game.categoryName, icon: gameIcon(game.categoryId),
            experience: game.roblox?.name ?? null, processName: game.processName ?? null } : null });
    function runningPrograms() {
        try { return pickablePrograms(scanProcs(), process.pid); } catch { return []; }
    }
    async function addGameProgram({ program, name } = {}) {
        program = String(program ?? "").trim();
        name = String(name ?? "").trim() || programWords(program);
        const lookup = globalThis[GAME_LOOKUP], info = globalThis[GAME_INFO];
        if (!program || !lookup) return { ...detectionState(), added: null };
        const categoryId = await lookup(name).catch(() => null);
        if (!categoryId) return { ...detectionState(), added: null };
        const categoryName = info?.(categoryId)?.categoryName ?? name;
        const rule = { program, categoryId, categoryName };
        saveOptions({ ...options, games: [...(options.games ?? []).filter(g => g.program.toLowerCase() !== program.toLowerCase()), rule] });
        unknown.clear();
        log(`added ${program} as ${categoryName} (Medal ${categoryId})`);
        if (gameTimer) checkGames().catch(e => warn("game detection:", e.message));
        return { ...detectionState(), added: rule };
    }
    function removeGameProgram({ program } = {}) {
        saveOptions({ ...options, games: (options.games ?? []).filter(g => g.program !== program) });
        if (gameTimer) checkGames().catch(e => warn("game detection:", e.message));
        return detectionState();
    }
    function watchGames(on) {
        clearInterval(gameTimer);
        gameTimer = on ? setInterval(() => checkGames().catch(e => warn("game detection:", e.message)), 5000) : null;
        if (on) checkGames().catch(e => warn("game detection:", e.message));
        else game = null;
    }

    /** Tells Medal which encoders and codecs there are, for its Quality page */
    async function reportCapabilities() {
        const codecs = medalCodecs(await gsrQuery("--info"));
        if (!codecs.length) return;
        await call("setKV", { key: "encoderOptions", value: ["GPU", "CPU"] });
        await call("setKV", { key: "gpuCodecs", value: { GPU: codecs } });
    }

    function onSettings(params) {
        const was = { full: lastFullSession, screen: lastScreenCapture };
        applySettings(medal, Array.isArray(params) ? params : params?.settings);
        const cfg = session.sessionConfig(medal);
        lastFullSession = cfg.fullSession;
        lastScreenCapture = cfg.screenCapture;
        startGsr();
        whenReady(registerHotkeys);
        if (!recording()) return;
        if (activeSession?.auto && !cfg.fullSession) stopSession("automatic-stopped").catch(sessionFailed);
        if (activeSession?.source === "screen-recording" && !cfg.screenCapture) stopSession("screen-recording-stopped").catch(sessionFailed);
        if (cfg.screenCapture && was.screen !== true) screenCaptureSession().catch(sessionFailed);
        if (cfg.fullSession && was.full !== true) maybeAutoSession().catch(sessionFailed);
    }

    // Medal's requests and notifications. Requests are answered with the value itself; undefined = not supported.
    function handle(method, params) {
        switch (method) {
            case "settings": onSettings(params); return {};
            case "shutdown": ws?.close(1000, "shutdown"); return {};
            case "startHotkeyListening": return startCapture();
            case "stopHotkeyListening": return stopCapture();
            // Sound Alerts › Clipping Sound Alerts: the speaker button next to each sound plays it
            case "soundAlertTest": playSound(soundFile(params?.clipSoundPath)).catch(() => {}); return {};
            case "linuxRecorderOptions": return recorderOptions();
            case "linuxGameWindowQuestion": return openQuestion();
            case "linuxGameWindowAnswer": return answerQuestion(params);
            case "linuxMonitorPreviews": return monitorPreviews();
            case "activeDisplays": return monitorList.soon().then(() => activeDisplays(screens));
            case "linuxSetRecorderOption": return setRecorderOption(params);
            case "linuxAudioOptions": return audioSettings();
            case "linuxSetAudioOption": return setAudioOption(params);
            case "linuxOverlayOptions": return overlaySettingsResponse();
            case "linuxSetOverlayOption": return setOverlayOption(params);
            case "linuxGameDetection": return detectionState();
            case "linuxRunningPrograms": return runningPrograms();
            case "linuxAddGameProgram": return addGameProgram(params);
            case "linuxRemoveGameProgram": return removeGameProgram(params);
        }
    }

    function connect(rec) {
        recorder = rec;
        if (ws) return;
        lastFullSession = null;
        lastScreenCapture = null;
        rec.stateMachine.status = "running";
        const socket = ws = new WebSocket(`ws://127.0.0.1:${rec.port}`);
        socket.onopen = async () => {
            log(`connected to Medal on port ${rec.port}`);
            try {
                await call("handshake", { preferredVersion: 1, supportedVersions: [1] });
                await Promise.all([monitorList.look(), audioList.look()]);
                devicesFound = true;
                onSettings(await call("recordingSettings"));
                await setDefaults().catch(e => warn("could not set gpu-screen-recorder's defaults:", e.message));
                await call("recordingReady");
                watchGames(true);
                await reportCapabilities();
                repairOldClips().catch(e => warn("could not fix older clips:", e.message));
            } catch (e) { warn("could not set up with Medal:", e.message); }
        };
        socket.onmessage = async ev => {
            let msg;
            try { msg = JSON.parse(String(ev.data)); } catch { return; }
            if (msg.method) {
                let result;
                try { result = await handle(msg.method, msg.params); } catch (e) { warn(msg.method, e.message); }
                if (msg.id === undefined || msg.id === null) return;
                send(result === undefined
                    ? { id: msg.id, error: { code: -32601, message: `the Linux recorder does not support "${msg.method}"` } }
                    : { id: msg.id, result });
            } else if (pending.has(msg.id)) {
                pending.get(msg.id)(msg);
                pending.delete(msg.id);
            }
        };
        socket.onclose = ev => {
            log(`disconnected from Medal (${ev.code} ${ev.reason})`);
            ws = null;
            watchGames(false);
            stopGsr();
            capturing?.();
            capturing = null;
            whenReady(registerHotkeys);
            for (const done of pending.values()) done({ error: { message: "disconnected" } });
            pending.clear();
            if (recorder) recorder.stateMachine.status = "inactive";
        };
        socket.onerror = () => warn("WebSocket error");
    }

    globalThis[HOOK] = { start: connect };
    let quittingAfterSession = false;
    app.on("will-quit", event => {
        if ((activeSession || startingSession) && !quittingAfterSession) {
            event.preventDefault();
            quittingAfterSession = true;
            endSessionThen("quit", () => { stopGsrNow(); app.quit(); });
            return;
        }
        stopGsrNow();
        overlayController.destroy();
    });
}

module.exports = {
    HOOK, PATCHES, kdeRestoreWindows, similarTitle, recorderModesPage, importAlias, exportNames, windowQuestionDialog, hideIds, barePage, recordingPage, RECORDING_PAGES, searchResults, searchList, searchEntries, SEARCH_ROWS, recorderGamesPage, programName, flatpakApp, programWords, programGames, pickablePrograms, robloxPlace, robloxPlayerLog, macApp, KNOWN_GAMES, winePath, gameFolderNames, sameGame, wineGames, libraryTitles, libraryInstalls, bottlesPrograms, WINE_HELPERS, monitorField, MOVED_REDIRECT, QUALITY_PRESETS, clipSizes, editorBitrates, recorderMonitorPage, loadOptions, DESKTOP_OFF_NOTE, statusMenu, otherRecorders, startedRecorders, otherRecordersText, exposeGameLookup, robloxSubgame, vdfValues, steamAppId, UI_PATCHES, GSR_FIELDS, patchRecorder, qualityPage, applySettings, hotkeys, clipLength, accelerator,
    keyName, heldModifiers, gsrOptions, gsrArgs, audioDevices, audioOptions, audioTracks, titleTracksArgs, rebuildHeaderArgs, rebuiltAvcc, headerMismatch, mp4Avcc, avccSets, packetSets, TRACK_TITLES, audioPage, monitors, activeDisplays, captureTarget, medalResolution, medalDefaults,
    medalCodecs, install,
    overlayOptions: overlay.overlayOptions, overlaySetting: overlay.overlaySetting, overlayPressed: overlay.overlayPressed,
    extractOverlaySvgs: overlay.extractOverlaySvgs, OVERLAY_LAYOUTS: overlay.OVERLAY_LAYOUTS, OVERLAY_POSITIONS: overlay.OVERLAY_POSITIONS,
    OVERLAY_SIZES: overlay.OVERLAY_SIZES, overlay,
    exportHelpTooltip, session,
};
