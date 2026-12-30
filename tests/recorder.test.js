// node --test tests/
// MEDAL_ASAR=<folder with Medal's _app.asar extracted> also checks the patches against Medal itself.
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { execFileSync } = require("node:child_process");

const r = require("../recorder.js");

// a cut-down copy of Medal's recorder class, in the shape the patches look for
const RECORDER = 'async run(){if(process.platform==="win32")return $t("lowDiskSpace",void 0),super.run()}'
    + "async update(){if(await yr.loading,this.#e===void 0){}}#o(){const t=this;this.spawn({...this.#n(),reset(r){}})}";

test("patchRecorder lets the recorder run on Linux and hands it to recorder.js", () => {
    const { code, failed } = r.patchRecorder(RECORDER);
    assert.deepEqual(failed, []);
    assert.ok(code.includes(`async run(){if(process.platform==="win32"||globalThis.${r.HOOK})return`));
    assert.ok(code.includes(`async update(){if(globalThis.${r.HOOK})return!1;if(await yr.loading,`));
    assert.ok(code.includes(`#o(){const t=this;if(globalThis.${r.HOOK})return globalThis.${r.HOOK}.start(this);this.spawn(`));
});

test("patchRecorder changes nothing unless every patch matches", () => {
    const partial = RECORDER.replace("async update(){", "async update(x){");
    const res = r.patchRecorder(partial);
    assert.deepEqual(res.failed, ["skip the Windows recorder download"]);
    assert.equal(res.code, partial);
});

const asar = process.env.MEDAL_ASAR;
const read = file => readFileSync(path.join(asar, file), "utf8");
let windowAsk;
test("the patches match Medal's code", { skip: !asar || !existsSync(asar) }, () => {
    const main = read("main.min.js");
    assert.deepEqual(r.patchRecorder(main).failed, []);
    for (const re of [/async run\(\)\{if\(process\.platform==="win32"\)return/g, /async update\(\)\{if\(await \w+\.loading,/g, /#\w+\(\)\{const t=this;this\.spawn\(\{/g])
        assert.equal(main.match(re)?.length, 1, `${re} must match once`);
    for (const [file, list] of Object.entries(r.UI_PATCHES)) {
        const code = read(file);
        for (const [name, find, replace] of list) {
            const fixed = typeof find === "function" ? find(code) : code.replace(find, replace);
            assert.notEqual(fixed, code, `${name} must apply to ${file}`);
            const tmp = path.join(require("node:os").tmpdir(), `medal-${process.pid}-${path.basename(file, ".js")}.mjs`);
            require("node:fs").writeFileSync(tmp, fixed);
            try { execFileSync(process.execPath, ["--check", tmp]); } finally { require("node:fs").rmSync(tmp); }
        }
    }
    const helpTooltip = read("chunks/renderer-help-tooltip.js");
    assert.match(r.exportHelpTooltip(helpTooltip), /export\{\w+ as t,\w+ as u\}/);
    assert.ok(r.exportHelpTooltip(helpTooltip).match(/export\{\w+ as t,(\w+) as u\}/)[1] && helpTooltip.includes(".FULL_SESSION&&"));
    const quality = r.qualityPage(read("chunks/renderer-Quality.js"));
    assert.ok(quality.includes("(__medalLinuxGsr,{})"));
    // gpu-screen-recorder's presets instead of Medal's, with Medal's resolution, FPS and bitrate fields
    assert.match(quality, /\(__medalLinuxPresets,\{fields:\[[\w$]+,[\w$]+,[\w$]+\],res:[\w$]+,fps:[\w$]+,rate:[\w$]+,hotkeys:[\w$]+\.Hotkeys\}\)/);
    assert.match(quality, /\.Bitrate,"Hotkeys"\]/);
    assert.ok(quality.startsWith("var __medalLinuxClipSizes="));
    const bitrates = r.UI_PATCHES["chunks/renderer-QualityWarningList.js"].reduce((code, [, find, replace]) => code.replace(find, replace), read("chunks/renderer-QualityWarningList.js"));
    assert.match(bitrates, /:\[\.\.\.new Set\(\[\.\.\.\w+,40\]\)\]\.sort\(\(a,b\)=>a-b\);return/);
    assert.match(bitrates, /\w+=50,\w+=70,\w+=\w+=>\{if/);
    const editor = r.editorBitrates(read("chunks/renderer-VideoEditor.2.js"));
    assert.equal(editor.match(/__medalLinuxRates\(BITRATE_OPTIONS\)/g)?.length, 3, "the editor's bitrate list and its default");
    assert.equal(editor.match(/globalThis\.__medalLinuxClipRate=__medalLinuxClipRateOf\(/g)?.length, 1, "the clip's bitrate from the editor's engine");
    assert.ok(!quality.includes("selectedPreset"));
    assert.match(quality, /=1440,\w+=120,\w+=50,/);
    const rs = r.UI_PATCHES["chunks/renderer-RecorderSettings.js"];
    const recorderPage = rs.reduce((code, [, find, replace]) => typeof find === "function" ? find(code) : code.replace(find, replace), read("chunks/renderer-RecorderSettings.js"));
    assert.match(recorderPage, /children:\(0,\w+\.jsx\)\(__medalLinuxModes,\{\}\)\}\)/);
    assert.match(recorderPage, /\(0,\w+\.jsx\)\([\w$]+,\{\}\),\(0,\w+\.jsx\)\(__medalLinuxMonitorSection,\{\}\),\(0,\w+\.jsx\)\(__medalLinuxGamesSection,\{\}\)\]\}\);export\{/);
    // Medal's own button in the Game window card, and its radio group from where Medal has it
    assert.match(recorderPage, /p&&\(0,\w+\.jsx\)\([\w$]+,\{variant:"secondary",size:"sm",onClick:\(\)=>MedalIPC\.sendRecorderWSRequest\("linuxSetRecorderOption",\{key:"repickGameWindow"/);
    const group = recorderPage.match(/import\{([\w$]+) as __mlFieldset\}from"\.\.\/renderer\.min\.js";/)?.[1];
    assert.ok(group && r.exportNames(read("renderer.min.js")).has(group), "Medal's radio group");
    assert.ok(r.audioPage(read("chunks/renderer-Audio.js")).includes("(__medalLinuxAudio,{})"));
    const audioOut = r.audioPage(read("chunks/renderer-Audio.js"));
    assert.ok(audioOut.includes("(__medalLinuxOverlay,{})"));
    assert.match(audioOut, /var __medalLinuxOverlay=.*linuxOverlayOptions/);
    assert.match(audioOut, /id:"linux-overlay-enabled".*"Input overlay"/);
    assert.match(audioOut, /children:o\.permission\.message\}\),\(0,\w+\.jsx\)\("span",\{className:"whitespace-pre-wrap/);
    // the Recording page: every patch of each file, in order, still leaves the parts it needs
    const all = file => r.UI_PATCHES[file].reduce((code, [, find, replace]) => typeof find === "function" ? find(code) : code.replace(find, replace), read(file));
    const hotkeys = all("chunks/renderer-CaptureHotkeys.js");
    assert.ok(hotkeys.includes('title:"Linux Recording"') && hotkeys.includes("(__medalLinuxPages,{})]});export{"));
    for (const page of r.RECORDING_PAGES) assert.match(all(`chunks/renderer-${page}.js`), /=p=>(?:\{const [^;{}]+;return)?!p\?\.bare\?\(0,\w+\.jsx\)\(__medalLinuxMoved,\{\}\):\(0,\w+\.jsxs\)\(\w+\.Fragment,\{children:\[null&&/, page);
    assert.match(all("chunks/renderer-SettingsLayout.js"), /\{to:"\/settings\/capture-hotkeys",children:"Linux Recording"\}/);
    const menu = r.statusMenu(read("renderer.min.js"));
    for (const part of [/\(__medalLinuxCapture,\{\}\),\(0,\w+\.jsx\)\(__medalLinuxMode,\{onClose:/, /\(__medalLinuxMic,\{\}\)/]) assert.match(menu, part);
    assert.match(menu, /var __medalLinuxMode=.*"aria-label":"Change recording mode"/);
    // Medal's router is in memory: the menu's links go through it
    assert.ok(menu.includes('const go=()=>{(location.hash="#",location.hash="#/settings/capture-hotkeys#linux-recording-mode",globalThis.dataRouter?.promise.then(r=>r.state.location.pathname!=="/settings/capture-hotkeys"&&r.navigate("/settings/capture-hotkeys")));onClose?.()}'));
    assert.ok(menu.includes('location.hash="#/settings/capture-hotkeys#linux-games",globalThis.dataRouter'));
    assert.match(menu, /var __medalLinuxCapture=.*return ?\(0,\w+\.jsx\)\(__medalLinuxMonitor,\{\}\)/);
    assert.match(windowAsk = r.windowQuestionDialog(read("renderer.min.js")), /\(0,\w+\.jsx\)\(__medalLinuxWindowAsk,\{\}\),\w+&&\(0,\w+\.jsx\)\(\w+,\{defaultTab:/);
    // every file of Medal's that our code imports is there
    for (const file of Object.keys(r.UI_PATCHES)) for (const [, from] of all(file).matchAll(/(?:\bfrom|\bimport\(?)"(\.[^"]+\.js)"/g))
        assert.ok(existsSync(path.join(asar, path.dirname(file), from)), `${file} imports ${from}`);
    assert.match(menu, /RecordingEnabled\),\w+=!0/);
    assert.match(menu, /onOpenCaptureSource:\w+,onClose:__medalLinuxClose\}/);
    assert.match(menu, /\(0,\w+\.jsx\)\(__medalLinuxAddProgram,\{onClose:__medalLinuxClose\}\)\]\}\)/);
    assert.match(menu, /\(\w+,\{onOpenCaptureSource:\w+,onClose:\w+\}\)/);
    // search: Medal's results for the moved pages open Linux Recording, and ours are in the list
    const build = r.searchResults(read("renderer.min.js"));
    assert.equal(build.match(/path:__medalLinuxSearchPath\(\w+\.path\)/g)?.length, 2);
    assert.match(r.searchList(read("renderer.min.js")), /storageSettingsV2:\w+=!1\}=\{\}\)=>\[\.\.\.__medalLinuxSearchEntries\(\),/);
    assert.ok(r.recorderGamesPage(read("chunks/renderer-RecorderSettings.js")).includes('shape:"trash"'));
    for (const g of r.KNOWN_GAMES) assert.ok(main.includes(`${g.game.toUpperCase()}:"${g.categoryId}"`), `Medal's id for ${g.game}`);
    assert.match(r.exposeGameLookup(main), /;globalThis\.__medalLinuxGameId=\w+;globalThis\.__medalLinuxGameInfo=id=>\w+\.get\(id\)\?\?null;globalThis\.__medalLinuxSubgame=u=>\w+\.get\(`\/roblox\/universes\/\$\{u\}\/subgame`,(\w+)\.userId\?\{userId:\1\.userId\}:null\);$/);
});

test("Steam games: app ids and names", () => {
    assert.equal(r.steamAppId(Buffer.from("HOME=/h\0SteamAppId=730\0X=1")), "730");
    assert.equal(r.steamAppId("SteamGameId=1966720"), "1966720");
    assert.equal(r.steamAppId("SteamAppId=0\0"), null);
    assert.equal(r.steamAppId("NotSteamAppId=5"), null);
    assert.deepEqual(r.vdfValues('"AppState"\n{\n\t"appid"\t\t"730"\n\t"name"\t\t"Counter-Strike 2"\n}', "name"), ["Counter-Strike 2"]);
    assert.equal(r.exposeGameLookup("async function Nme(e){x(`/categories/search?${c}`)}"), "async function Nme(e){x(`/categories/search?${c}`)}\n;globalThis.__medalLinuxGameId=Nme;");
});

test("hotkeys and clip lengths", () => {
    const s = r.applySettings({}, [{ key: "Hotkeys", value: { hotkeys: [
        { action: "clip;length=30", device: "keyboard", inputs: "F8" },
        { action: "clip;length=120", device: "keyboard", inputs: "ALT + F9" },
        { action: "screenshot", device: "keyboard", inputs: "F7" },
    ] } }]);
    assert.deepEqual(r.hotkeys(s).map(h => r.clipLength(h.action)), [30, 120, null]);
    assert.equal(r.clipLength("clip"), 30);
});

test("accelerator", () => {
    assert.equal(r.accelerator("F8"), "F8");
    assert.equal(r.accelerator("ALT + F7"), "Alt+F7");
    assert.equal(r.accelerator("CTRL + SHIFT + c"), "Ctrl+Shift+C");
    assert.equal(r.accelerator("WIN + PAGEUP"), "Super+PageUp");
    assert.equal(r.accelerator("MOUSE4"), null);
});

test("captured keys use Medal's names and turn back into the same accelerator", () => {
    const key = (code, key = "", mods = {}) => ({ code, key, ...mods });
    assert.equal(r.keyName(key("KeyC", "c")), "C");
    assert.equal(r.keyName(key("Digit5", "%")), "5");
    assert.equal(r.keyName(key("F8", "F8")), "F8");
    assert.equal(r.keyName(key("PageUp", "PageUp")), "PAGEUP");
    assert.equal(r.keyName(key("AltLeft", "Alt")), null);
    assert.deepEqual(r.heldModifiers({ control: true, shift: true }), ["CTRL", "SHIFT"]);
    const inputs = [...r.heldModifiers({ alt: true }), r.keyName(key("F7", "F7"))].join(" + ");
    assert.equal(inputs, "ALT + F7");
    assert.equal(r.accelerator(inputs), "Alt+F7");
});

test("gpu-screen-recorder's monitors and codecs", () => {
    const list = r.monitors("DP-1|2560x1440\nDP-2|1920x1080\n");
    assert.deepEqual(r.activeDisplays(list), [
        { DeviceName: "DP-1", IsPrimaryScreen: true, Width: 2560, Height: 1440 },
        { DeviceName: "DP-2", IsPrimaryScreen: false, Width: 1920, Height: 1080 }]);
    assert.equal(r.captureTarget(null, list), "DP-1");
    assert.equal(r.captureTarget("\\\\.\\DISPLAY1", list), "DP-1");
    assert.equal(r.captureTarget("DP-2", list), "DP-2");
    assert.deepEqual(r.medalResolution({ height: 1440 }), { width: 2560, height: 1440 });
    assert.deepEqual(r.medalResolution({ height: 1200 }), { width: 1920, height: 1080 });
    assert.deepEqual(r.medalResolution(undefined), { width: 1920, height: 1080 }, "not 4K when the monitor isn't known");
    assert.deepEqual(r.medalResolution({ name: "DP-1", width: 0, height: 0 }), { width: 1920, height: 1080 });
    assert.deepEqual(r.medalCodecs("section=video_codecs\nh264\nh264_software\nhevc\nhevc_hdr\nav1\nsection=containers\nmp4\n"),
        ["H264", "H265", "AV1"]);
    assert.deepEqual(r.medalCodecs(""), []);
});

test("gsrOptions keeps valid values and fills in defaults", () => {
    const o = r.gsrOptions({ quality: "ultra", colorRange: "nonsense", capture: "DP-2" });
    assert.deepEqual(o, { quality: "ultra", colorRange: "limited", audioCodec: "opus" });
});

test("gsrArgs follows Medal's settings and the gpu-screen-recorder options", () => {
    const where = { outputDir: "/clips", ipcSocket: "/run/gsr.sock" };
    const args = r.gsrArgs({ TargetFPS: 144, Bitrate: 25, Codec: "H265", MicEnabled: false, Resolution: { width: 1280, height: 720 },
        MonitorDeviceName: "DP-1", FpsMode: "CFR", InMemoryBuffer: false, ShowCursor: false,
        Hotkeys: { hotkeys: [{ action: "clip;length=120", inputs: "F8" }] } }, {},
        { ...where, monitors: [{ name: "DP-1", width: 2560, height: 1440 }] });
    const get = (a, flag) => a[a.indexOf(flag) + 1];
    assert.equal(get(args, "-w"), "DP-1");
    assert.equal(get(args, "-f"), "144");
    assert.equal(get(args, "-r"), "120");
    assert.equal(get(args, "-s"), "1280x720");
    assert.equal(get(args, "-k"), "hevc");
    assert.equal(get(args, "-bm"), "cbr");
    assert.equal(get(args, "-q"), "25000");
    const tracks = a => a.flatMap((x, i) => x === "-a" ? [a[i + 1]] : []);
    assert.deepEqual(tracks(args), ["default_output|default_input", "default_output", "default_input"]);
    assert.equal(get(args, "-fm"), "cfr");
    assert.equal(get(args, "-replay-storage"), "disk");
    assert.equal(get(args, "-cursor"), "no");
    assert.equal(get(args, "-o"), "/clips");
    assert.equal(get(args, "-ipc"), "/run/gsr.sock");
    assert.ok(!args.includes("-p"), "no overlay plugin when the overlay is off");
    const other = r.gsrArgs({ Encoder: "CPU", Codec: "AV1" }, { quality: "very_high", audioCodec: "opus" }, where);
    assert.equal(get(other, "-w"), "screen");
    const native = r.gsrArgs({ Resolution: { width: 2560, height: 1440 } }, {}, { ...where, monitors: [{ name: "DP-1", width: 3440, height: 1440 }] });
    assert.ok(!native.includes("-s"));
    assert.equal(get(native, "-ac"), "opus");
    assert.equal(get(other, "-encoder"), "cpu");
    assert.equal(get(other, "-k"), "h264");
    assert.equal(get(other, "-bm"), "qp");
    assert.equal(get(other, "-q"), "very_high");
    // the Quality page's sizes at a constant bitrate, per clip hotkey length
    assert.equal(r.clipSizes(40, { hotkeys: [{ action: "clip;length=60", inputs: "F8" }, { action: "clip;length=30", inputs: "F9" }, { action: "clip;length=30", inputs: "F10" }] }),
        "about 150 MB per 30-second clip, about 300 MB per 1-minute clip");
    assert.equal(r.clipSizes(40, [{ action: "clip;length=300", inputs: "F8" }]), "about 1.5 GB per 5-minute clip");
    assert.equal(r.clipSizes(10, [{ action: "clip;length=90", inputs: "F8" }]), "about 113 MB per 90-second clip");
    assert.equal(r.clipSizes(40, []), "about 300 MB per minute of clip");
    // each Quality preset is a choice the recorder takes
    const choices = r.GSR_FIELDS.find(f => f.key === "quality").choices.map(c => c.value);
    assert.deepEqual(r.QUALITY_PRESETS.map(p => p.value), choices);
    assert.equal(get(r.gsrArgs({}, { quality: "medium" }, where), "-q"), "medium");
    assert.equal(get(other, "-ac"), "opus");
    assert.equal(get(other, "-fm"), "vfr");
    assert.equal(get(other, "-replay-storage"), "ram");
    assert.equal(get(other, "-cursor"), "yes");
    assert.ok(!other.includes("-s"));
});

test("the recording overlay plugin is passed to gpu-screen-recorder only when given", () => {
    const where = { outputDir: "/clips", ipcSocket: "/run/gsr.sock" };
    const on = r.gsrArgs({}, { overlayEnabled: true }, { ...where, plugin: "/app/overlay-plugin.so" });
    assert.equal(on[on.indexOf("-p") + 1], "/app/overlay-plugin.so");
    assert.equal(on[on.indexOf("-o") + 1], "/clips");
    const off = r.gsrArgs({}, { overlayEnabled: true }, where);
    assert.ok(!off.includes("-p"));
});

test("only the game: its window through the screen-sharing portal, restored with its token", () => {
    const get = (a, flag) => a[a.indexOf(flag) + 1];
    const where = { outputDir: "/clips", ipcSocket: "/s", monitors: [{ name: "DP-1", width: 2560, height: 1440 }] };
    const game = r.gsrArgs({ MonitorDeviceName: "DP-1", Resolution: { width: 1920, height: 1080 } }, {}, { ...where, gameWindow: "/cfg/game-windows/123.token" });
    assert.equal(get(game, "-w"), "portal");
    assert.equal(get(game, "-restore-portal-session"), "yes");
    assert.equal(get(game, "-portal-session-token-filepath"), "/cfg/game-windows/123.token");
    assert.equal(get(game, "-s"), "1920x1080");
    const desktop = r.gsrArgs({ MonitorDeviceName: "DP-1" }, {}, where);
    assert.equal(get(desktop, "-w"), "DP-1");
    assert.ok(!desktop.includes("-restore-portal-session"));
});

test("the window KDE saved for a restore token", () => {
    // KDE's restore data for osu!'s window, as the portal's permission store gives it
    const blob = Buffer.from("000000040000000e006f0075007400700075007400730000000900000000000000000c0072006500670069006f006e00000013000000000000000000ffffffffffffffff00000016007600690072007400750061006c00530069007a0065000000150000000780000004380000000e00770069006e0064006f00770073000100000000000019514c6973743c57696e646f77526573746f7265496e666f3e00000000010000001400730068002e007000700079002e006f0073007500000008006f007300750021", "hex");
    assert.deepEqual(r.kdeRestoreWindows([...blob]), [{ appId: "sh.ppy.osu", title: "osu!" }]);
    assert.deepEqual(r.kdeRestoreWindows([]), []);
});

test("a window passes for the one KDE saved when its title is close", () => {
    assert.ok(r.similarTitle("osu!", "osu!"));
    assert.ok(r.similarTitle("Elden Ring v1.2", "Elden Ring v1.3"));
    assert.ok(!r.similarTitle("Steam", "Elden Ring"));
    assert.ok(!r.similarTitle("Elden Ring Launcher", "Elden Ring"));
});

test("audio: devices, choices and tracks", () => {
    const d = r.audioDevices([
        "default_output|Default output", "default_input|Default input",
        "alsa_input.usb-Scarlett.Mic1__source|Scarlett Input 1",
        "alsa_output.usb-Scarlett.Line1__sink.monitor|Monitor of Scarlett Headphones",
    ].join("\n"));
    assert.deepEqual(d.outputs.map(o => o.value), ["default_output", "alsa_output.usb-Scarlett.Line1__sink.monitor"]);
    assert.equal(d.outputs[1].label, "Scarlett Headphones");
    assert.deepEqual(d.inputs.map(o => o.value), ["default_input", "alsa_input.usb-Scarlett.Mic1__source", "none"]);
    // defaults: the desktop's devices, on separate tracks
    assert.deepEqual(r.audioOptions({}, d), { output: "default_output", input: "default_input", separateTracks: true });
    // a device that's gone (unplugged) is the default again; picked ones stay
    assert.deepEqual(r.audioOptions({ audioOutput: "gone.monitor", audioInput: "alsa_input.usb-Scarlett.Mic1__source", separateTracks: false }, d),
        { output: "default_output", input: "alsa_input.usb-Scarlett.Mic1__source", separateTracks: false });
    assert.deepEqual(r.audioTracks(r.audioOptions({}, d)), ["default_output|default_input", "default_output", "default_input"]);
    assert.deepEqual(r.audioTracks(r.audioOptions({ separateTracks: false }, d)), ["default_output|default_input"]);
    assert.deepEqual(r.audioTracks(r.audioOptions({ audioInput: "none" }, d)), ["default_output"]);
    const args = r.titleTracksArgs("in.mp4", "out.mp4");
    assert.deepEqual(args.filter(a => a.startsWith("title=")), ["title=All Audio", "title=All PC Audio", "title=Mic"]);
    assert.equal(args[args.indexOf("-disposition:a:0") + 1], "default");
    assert.ok(args.includes("copy") && args.at(-1) === "out.mp4" && !args.includes("-bsf:v"));
    const rebuild = r.rebuildHeaderArgs("in.mp4", "out.mp4", 3);
    assert.equal(rebuild[rebuild.indexOf("-bsf:v") + 1], "h264_mp4toannexb,extract_extradata");
    assert.ok(rebuild.includes("title=Mic") && !r.rebuildHeaderArgs("in.mp4", "out.mp4").some(a => a.startsWith("title=")));
});

test("editor: render bitrates up to the clip's own, which is the default", () => {
    const src = 'const BITRATE_OPTIONS=[{value:1e7,label:"10"},{value:15e6,label:"15"},{value:2e7,label:"20"},{value:25e6,label:"25"}],X=1;' +
        "async function g(pt){const vt=(await pt.getEngine()).getInstance(),Ct=vt.getDisplay(),Nt=vt.getSettings(),Vt=vt.getTimeline();return Nt}" +
        "function f(a){const Qe=BITRATE_OPTIONS.find(Je=>Je.value===a.bitrate)?.value||15e6;return [Qe/1e6,BITRATE_OPTIONS.map(x=>x.label).join()]}";
    const run = async (media, bitrate) => {
        const engine = { getInstance: () => ({ getDisplay() {}, getSettings() {}, getTimeline() {}, getLibrary: () => ({ media }) }) };
        const result = await new Function("el", `${r.editorBitrates(src)};return g(el).then(()=>f({bitrate:${bitrate}}))`)({ getEngine: async () => engine });
        delete globalThis.__medalLinuxClipRate;
        return result;
    };
    const video = (mbps, stream) => ({ type: "video", size: mbps * 1e6 / 8 * 30, duration: 30,
        metadata: { streams: stream ? [{ type: "video", bitrate: stream * 1e6 }, { type: "audio", bitrate: 9e4 }] : [] } });
    return (async () => {
        assert.deepEqual(await run({ a: video(40.3, 39.8), b: { type: "audio", size: 1e9, duration: 1 } }, 15e6), [40, "10,15,20,25,30,40"]);
        assert.deepEqual(await run({ a: video(40.3) }, 15e6), [40, "10,15,20,25,30,40"], "from the size when the stream has no bitrate");
        assert.deepEqual(await run({ a: video(40.3) }, 2e7), [20, "10,15,20,25,30,40"], "a bitrate picked in the editor stays");
        assert.deepEqual(await run({ a: video(23) }, 15e6), [20, "10,15,20,25"]);
        assert.deepEqual(await run({ a: video(8) }, 15e6), [15, "10,15,20,25"]);
        assert.deepEqual(await run({ a: video(45) }, 15e6), [45, "10,15,20,25,30,40,45"]);
        assert.deepEqual(await run({}, 15e6), [15, "10,15,20,25"]);
        assert.equal(r.editorBitrates("nothing"), "nothing");
    })();
});

test("recorder: H.264 header that disagrees with the stream (gpu-screen-recorder's VAAPI encoder)", () => {
    // a 1080p clip's avcC as gpu-screen-recorder wrote it, and as rebuilt from the stream
    const sps = "67640c2aac2b403c0113f2cd4040405000000300100000078e8c000262580004c4b2f73807844235";
    const fixed = Buffer.from(`01640c2affe10028${sps}01000468ee3830fdf8f800`, "hex");
    const bad = Buffer.from(`01640c2affe10028${sps.replace(/4235$/, "0215")}01000468ee38b0fdf8f800`, "hex");
    const nal = hex => { const b = Buffer.from(hex, "hex"), l = Buffer.alloc(4); l.writeUInt32BE(b.length); return [l, b]; };
    const packet = Buffer.concat([...nal("0910"), ...nal(sps), ...nal("68ee3830"), ...nal("6588840021")]);
    assert.equal(r.avccSets(fixed).sets.length, 2);
    assert.equal(r.avccSets(fixed).lengthSize, 4);
    assert.deepEqual(r.packetSets(packet).map(b => b.toString("hex")), [sps, "68ee3830"]);
    assert.equal(r.headerMismatch(bad, packet), true);
    assert.equal(r.headerMismatch(fixed, packet), false);
    assert.equal(r.headerMismatch(bad, Buffer.concat(nal("6588840021"))), false, "no SPS/PPS in the stream: nothing to compare");
    assert.equal(r.headerMismatch(Buffer.from("0101", "hex"), packet), false, "not an avcC");
    // the avcC as stored in an MP4: moov › trak › mdia › minf › stbl › stsd › avc1 › avcC
    const b = (type, ...kids) => { const body = Buffer.concat(kids), h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length); h.write(type, 4, "latin1"); return Buffer.concat([h, body]); };
    const mp4 = Buffer.concat([b("ftyp", Buffer.alloc(8)), b("moov", b("mvhd", Buffer.alloc(20)), b("trak", b("tkhd"), b("mdia", b("minf", b("stbl",
        b("stsd", Buffer.alloc(8), b("avc1", Buffer.alloc(78), b("avcC", bad), b("pasp", Buffer.alloc(8))))))))), b("mdat", packet)]);
    const stored = r.mp4Avcc((pos, len) => mp4.subarray(pos, pos + len), mp4.length);
    assert.deepEqual(stored.data, bad);
    assert.deepEqual(mp4.subarray(stored.pos, stored.pos + bad.length), bad);
    // written over with the stream's SPS/PPS: the right header, as long as the wrong one
    assert.deepEqual(r.rebuiltAvcc(bad, packet), fixed);
    assert.equal(r.rebuiltAvcc(bad, Buffer.concat(nal("6588840021"))), null);
    assert.equal(r.mp4Avcc((pos, len) => packet.subarray(pos, pos + len), packet.length), null);
});

const p = require("../portal.js");
test("portal: triggers, ids and D-Bus messages", () => {
    assert.equal(p.xdgTrigger("CTRL + SHIFT + c"), "CTRL+SHIFT+c");
    assert.equal(p.xdgTrigger("WIN + PAGEUP"), "LOGO+Page_Up");
    assert.equal(p.xdgTrigger("F8"), "F8");
    assert.equal(p.xdgTrigger("MOUSE4"), null);
    assert.equal(p.shortcutId("clip-30", "ALT + F8"), "clip-30-ALT_F8");
    const raw = p.encodeMessage({ type: "call", serial: 7, path: "/a", member: "M", signature: "oa(sa{sv})sa{sv}",
        body: ["/s", [["id", { description: ["s", "d"] }]], "", { handle_token: ["s", "t"] }] });
    assert.equal(p.messageLength(raw), raw.length);
    const msg = p.decodeMessage(raw);
    assert.equal(msg.serial, 7);
    assert.deepEqual(msg.body, ["/s", [["id", { description: "d" }]], "", { handle_token: "t" }]);
});

test("otherRecorders finds recorders Medal didn't start, and which app started them", () => {
    const procs = [
        { pid: 1, ppid: 0, comm: "systemd", argv0: "/sbin/init" },
        { pid: 100, ppid: 1, comm: "medal", argv0: "/home/u/.local/share/medaltv-linux/app/medal" },
        // Medal's own, through setpriv (same pid after exec) and its kms server
        { pid: 101, ppid: 100, comm: "gpu-screen-reco", argv0: "gpu-screen-recorder" },
        { pid: 102, ppid: 101, comm: "gsr-kms-server", argv0: "/usr/bin/gsr-kms-server" },
        // another clipper, through a shell
        { pid: 200, ppid: 1, comm: "viceclipper", argv0: "/usr/bin/viceclipper" },
        { pid: 201, ppid: 200, comm: "sh", argv0: "/bin/sh" },
        { pid: 202, ppid: 201, comm: "gpu-screen-reco", argv0: "/usr/bin/gpu-screen-recorder" },
        // left over from an app that's gone
        { pid: 300, ppid: 1, comm: "gpu-screen-reco", argv0: "gpu-screen-recorder" },
    ];
    assert.deepEqual(r.otherRecorders(procs, 100), [{ pid: 202, by: "viceclipper" }, { pid: 300, by: null }]);
    assert.deepEqual(r.otherRecorders(procs.filter(p => p.pid < 200), 100), []);
});

test("startedRecorders finds the recorder in a Flatpak's sandbox, and only that one", () => {
    const procs = [
        { pid: 100, ppid: 1, comm: "medal", argv0: "medal" },
        { pid: 101, ppid: 100, comm: "bwrap", argv0: "bwrap" },
        { pid: 102, ppid: 101, comm: "bwrap", argv0: "bwrap" },
        { pid: 103, ppid: 102, comm: "gpu-screen-reco", argv0: "gpu-screen-recorder" },
        { pid: 104, ppid: 103, comm: "gsr-kms-server", argv0: "gsr-kms-server" },
        { pid: 300, ppid: 1, comm: "gpu-screen-reco", argv0: "gpu-screen-recorder" },
    ];
    assert.deepEqual(r.startedRecorders(procs, 101), [103]);
    assert.deepEqual(r.startedRecorders(procs, 103), [103], "started directly")
    assert.deepEqual(r.startedRecorders(procs.slice(0, 3), 101), [], "the sandbox is still starting");
});

test("otherRecordersText names the apps, or says it's left over", () => {
    assert.match(r.otherRecordersText([{ pid: 1, by: "viceclipper" }]), /^viceclipper is also recording your screen/);
    assert.match(r.otherRecordersText([{ pid: 1, by: "a" }, { pid: 2, by: "b" }]), /^a and b are also/);
    assert.match(r.otherRecordersText([{ pid: 1, by: null }]), /^Another gpu-screen-recorder is running \(probably left over\)/);
});

test("monitorField lists the monitors with their sizes", () => {
    assert.deepEqual(r.monitorField([{ name: "DP-1", width: 2560, height: 1440 }, { name: "HDMI-A-1", width: 0, height: 0 }]), {
        key: "monitor", label: "Monitor", default: "DP-1",
        choices: [{ value: "DP-1", label: "DP-1 (2560×1440)" }, { value: "HDMI-A-1", label: "HDMI-A-1" }],
    });
});

test("statusMenu leaves code it doesn't recognise alone", () => {
    assert.equal(r.statusMenu("const a=1;"), "const a=1;");
});

test("programs: names, Flatpak apps and words to search Medal's games with", () => {
    assert.equal(r.programName("Z:\\Games\\Fortnite\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping.exe", "FortniteClient-"), "FortniteClient-Win64-Shipping");
    assert.equal(r.programName("/app/bin/sober", "sober"), "sober");
    assert.equal(r.programName("/proc/self/exe", "sober"), "sober");
    assert.equal(r.programName("", "kworker/0:1"), "kworker/0:1");
    assert.equal(r.programName("./Terraria.bin.x86_64", "Terraria"), "Terraria.bin");
    assert.equal(r.flatpakApp("0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-flatpak-org.vinegarhq.Sober-123456.scope\n"), "org.vinegarhq.Sober");
    assert.equal(r.flatpakApp("0::/user.slice/user-1000.slice/session-2.scope\n"), null);
    assert.equal(r.programWords("FortniteClient-Win64-Shipping"), "Fortnite Client");
    assert.equal(r.programWords("RobloxPlayerBeta"), "Roblox Player Beta");
    assert.equal(r.programWords("hl2_linux"), "hl2 linux");
});

test("programGames finds your programs first, then Roblox through Sober and Fortnite", () => {
    const procs = [
        { name: "bwrap", flatpak: "org.vinegarhq.Sober" },
        { name: "xdg-dbus-proxy", flatpak: "org.vinegarhq.Sober" },
        { name: "sober", flatpak: "org.vinegarhq.Sober" },
        { name: "FortniteClient-Win64-Shipping", flatpak: null },
        { name: "MyGame", flatpak: null },
    ];
    const rules = [{ program: "mygame", categoryId: "abc", categoryName: "My Game" }];
    assert.deepEqual(r.programGames(procs, rules).map(g => [g.key, g.name, g.categoryId ?? null]), [
        ["program:mygame", "My Game", "abc"],
        ["known:roblox", "Roblox", "1e2Ad6EOaE"],
        ["known:fortnite", "Fortnite", "10cJzcPADb"],
    ]);
    assert.deepEqual(r.programGames([{ name: "sober", flatpak: null }]), []);
    assert.equal(r.programGames(procs).find(g => g.known === "roblox").processName, "sober");
    assert.deepEqual(r.programGames([]), []);
});

test("Roblox through Quadra: the macOS player under Rosemary, its own log, not its helpers", () => {
    const quadra = "/home/u/.local/share/quadra/roblox/RobloxPlayer.app";
    assert.equal(r.macApp([quadra]), "RobloxPlayer");
    assert.equal(r.macApp(["run", `${quadra}/Contents/MacOS/RobloxPlayer`]), "RobloxPlayer");
    assert.equal(r.macApp(["run", `${quadra}/Contents/MacOS/RobloxCrashHandler`, "--no-rate-limit"]), null);
    assert.equal(r.macApp(["run", `${quadra}/Contents/MacOS/RobloxMenuBar.app/Contents/MacOS/RobloxMenuBar`]), "RobloxMenuBar");
    assert.equal(r.macApp(["server", "--directory", "/run/user/1000/rosemary"]), null);
    const game = procs => r.programGames(procs).find(g => g.known === "roblox");
    assert.equal(game([{ name: "RobloxPlayer", macApp: "RobloxPlayer", flatpak: null }])?.processName, "RobloxPlayer");
    assert.equal(game([{ name: "RobloxPlayer", macApp: "RobloxPlayer", flatpak: "org.quadrahq.Quadra" }])?.categoryId, "1e2Ad6EOaE");
    assert.equal(game([{ name: "RobloxMenuBar", macApp: "RobloxMenuBar", flatpak: null }, { name: "RobloxPlayer", macApp: null, flatpak: null }]), undefined);
    assert.ok(r.robloxPlayerLog("0.749.0.7491426_20261206T180356Z_Player_03eb2_last.log"));
    assert.ok(!r.robloxPlayerLog("0.749.0.7491426_20261206T180356Z_Player_74823_CrashHandler_last.log"));
    assert.ok(!r.robloxPlayerLog("0.749.0.7491426_20261206T180356Z_Studio_1a2b3_last.log"));
    // the macOS client's join line, as Sober's
    assert.deepEqual(r.robloxPlace("2026-12-06T18:05:00.000Z,1.0,abc,6 [FLog::Output] ! Joining game 'x' place 920587237 at 10.0.0.1"), { placeId: "920587237", universeId: null });
});

test("pickablePrograms lists programs with a window, once, without the desktop's or Medal's", () => {
    const procs = [
        { pid: 1, name: "plasmashell", gui: true },
        { pid: 2, name: "MyGame", gui: true },
        { pid: 3, name: "MyGame", gui: true },
        { pid: 4, name: "brave", gui: true, helper: true },
        { pid: 5, name: "sober", flatpak: "org.vinegarhq.Sober", gui: true },
        { pid: 6, name: "daemon", gui: false },
        { pid: 7, name: "medal", gui: true },
        { pid: 8, name: "Medal-child", gui: true },
        { pid: 9, name: "journalctl", gui: true, tty: true },
        { pid: 10, name: "steamwebhelper", gui: true },
        { pid: 11, name: "srt-logger", gui: true },
    ];
    assert.deepEqual(r.pickablePrograms(procs, 8), [
        { name: "MyGame", label: "MyGame", words: "My Game" },
        { name: "sober", label: "sober (org.vinegarhq.Sober)", words: "sober" },
    ]);
});

test("robloxPlace reads the experience from Sober's log, and leaving it", () => {
    const join = 'info: Roblox: 2026-06-14T13:30:34.885Z,2.885748,1768f6c0,6 [FLog::Output] ! Joining game \'7e57\' place 606849621 at 10.32.39.227\n'
        + "info: Roblox: 2026-06-14T13:30:34.885Z,2.885953,1768f6c0,6 [FLog::GameJoinLoadTime] Report game_join_loadtime: sid:913, clienttime:1, join_time:0.7, referral_page:, placeid:606849621, userid:4176, universeid:245662005, \n";
    assert.deepEqual(r.robloxPlace(join), { placeId: "606849621", universeId: "245662005" });
    assert.deepEqual(r.robloxPlace(join.split("\n")[0]), { placeId: "606849621", universeId: null });
    assert.deepEqual(r.robloxPlace('info: app_interface$json: {"place_id":"119789365111500","type":"game_loaded"}'), { placeId: "119789365111500", universeId: null });
    assert.equal(r.robloxPlace('info: app_interface$json: {"place_id":"0","type":"game_loaded"}'), null);
    // a disconnect right after joining is the old server's (teleporting); a later one is leaving
    assert.deepEqual(r.robloxPlace(join + "info: Roblox: 2026-06-14T13:30:35.100Z,3.1,59cfb6c0,7 [FLog::Network] Client:Disconnect\n"), { placeId: "606849621", universeId: "245662005" });
    assert.equal(r.robloxPlace(join + "info: Roblox: 2026-06-14T13:45:00.000Z,900,59cfb6c0,7 [FLog::Network] Client:Disconnect\n"), null);
    assert.equal(r.robloxPlace(""), null);
});

test("recorderGamesPage adds Game detection to Recorder Settings, or leaves code it doesn't recognise alone", () => {
    assert.equal(r.recorderGamesPage("const a=1;"), "const a=1;");
});

test("searchResults sends the moved pages' results to Linux Recording", () => {
    // a stand-in with the shape of Medal's two entry builders
    const code = 'f=(e,a)=>{return{id:`${a.path}#page`,path:a.path,anchorId:null,kind:"page",parentLabels:[],displayLabel:r,x:1}},'
        + 's=(e,a,r,n)=>{return{id:"",path:a.path,anchorId:n.anchorId,kind:"row",parentLabels:[i(e,a.label),i(e,r.label)],displayLabel:t}};';
    const out = r.searchResults(code);
    const pageOf = path => new Function("i", "r", `${out};return f`)((e, l) => l, path)(0, { path, label: "L" });
    assert.deepEqual(pageOf("/settings/quality"), { id: "/settings/quality#page", path: "/settings/capture-hotkeys", anchorId: null, kind: "page", parentLabels: ["Linux Recording"], displayLabel: "/settings/quality", x: 1 });
    assert.equal(pageOf("/settings/capture-hotkeys").displayLabel, "Linux Recording");
    assert.deepEqual(pageOf("/settings/capture-hotkeys").parentLabels, []);
    assert.equal(pageOf("/settings/general").path, "/settings/general");
    const rowOf = path => new Function("i", "t", `${out};return s`)((e, l) => l, "Bitrate")(0, { path, label: "Quality" }, { label: "Video" }, { anchorId: "x" });
    assert.deepEqual(rowOf("/settings/quality").parentLabels, ["Linux Recording", "Video"]);
    assert.equal(rowOf("/settings/quality").path, "/settings/capture-hotkeys");
    assert.deepEqual(rowOf("/settings/general").parentLabels, ["Quality", "Video"]);
    assert.equal(r.searchResults("const a=1;"), "const a=1;");
});

test("our settings are search entries on Linux Recording", () => {
    const entries = r.searchEntries();
    assert.equal(entries.length, r.SEARCH_ROWS.length);
    for (const e of entries) {
        assert.equal(e.path, "/settings/capture-hotkeys");
        assert.equal(e.parentLabels[0], "Linux Recording");
        assert.equal(e.id, `/settings/capture-hotkeys#${e.anchorId}`);
    }
    assert.ok(entries.find(e => e.anchorId === "linux-games").searchableLabel.includes("add a running program"));
    const overlay = entries.find(e => e.anchorId === "linux-overlay-enabled");
    assert.equal(overlay.displayLabel, "Input overlay");
    assert.deepEqual(overlay.parentLabels, ["Linux Recording", "Input overlay"]);
    assert.ok(overlay.searchableLabel.includes("dualsense overlay"));
    const desktop = entries.find(e => e.anchorId === "linux-recording-mode");
    assert.equal(desktop.displayLabel, "Only record the game");
    assert.deepEqual(desktop.parentLabels, ["Linux Recording", "Recorder Settings"]);
    assert.ok(desktop.searchableLabel.includes("game launch"));
    const list = r.searchList("x=({storageSettingsV2:m=!1}={})=>[...a()]");
    assert.ok(list.endsWith("x=({storageSettingsV2:m=!1}={})=>[...__medalLinuxSearchEntries(),...a()]"));
    assert.equal(r.searchList("const a=1;"), "const a=1;");
});

test("robloxSubgame asks Medal for its subgame the way its Discord status does, or adds nothing", () => {
    const code = "x=async(e,t)=>{const r=j.userId?{userId:j.userId}:null,[n]=await y(),A=a?.subgameId?await tc.get(`/roblox/universes/${a.subgameId}/subgame`,r).catch(()=>{}):void 0}";
    assert.equal(r.robloxSubgame(code), "globalThis.__medalLinuxSubgame=u=>tc.get(`/roblox/universes/${u}/subgame`,j.userId?{userId:j.userId}:null);");
    assert.equal(r.robloxSubgame("tc.get(`/roblox/universes/${a}/subgame`)"), "");
});

test("exposeGameLookup also exposes the game Medal found", () => {
    const main = "async function Nme(e){const t=1;x(`/categories/search?${c}`);return A?.categoryId&&tC.set(A.categoryId,A),A}";
    assert.ok(r.exposeGameLookup(main).endsWith(";globalThis.__medalLinuxGameId=Nme;globalThis.__medalLinuxGameInfo=id=>tC.get(id)??null;"));
});

test("winePath turns a Wine program's argv[0] into its Linux path, and leaves out Wine's own", () => {
    assert.equal(r.winePath("Z:\\mnt\\ssd2\\Games\\Hades\\x64\\Hades.exe"), "/mnt/ssd2/Games/Hades/x64/Hades.exe");
    assert.equal(r.winePath("C:\\Games\\Hades.exe", "/home/u/pfx/"), "/home/u/pfx/drive_c/Games/Hades.exe");
    assert.equal(r.winePath("D:\\Games\\Hades.exe", "/home/u/pfx"), "/home/u/pfx/dosdevices/d:/Games/Hades.exe");
    assert.equal(r.winePath("C:\\Games\\Hades.exe"), null);
    assert.equal(r.winePath("C:\\windows\\system32\\services.exe", "/home/u/pfx"), null);
    assert.equal(r.winePath("/usr/bin/heroic"), null);
});

test("gameFolderNames names a game from its folders, nearest first, then its program", () => {
    assert.deepEqual(r.gameFolderNames("/mnt/ssd2/Games/Heroic/The Witcher 3 Wild Hunt/bin/x64/witcher3.exe"), ["The Witcher 3 Wild Hunt", "witcher3"]);
    assert.deepEqual(r.gameFolderNames("/mnt/g/Games/Hollow Knight/hollow_knight.exe"), ["Hollow Knight"]);
    assert.deepEqual(r.gameFolderNames("/home/u/Games/Heroic/Satisfactory/FactoryGame/Binaries/Win64/FactoryGame-Win64-Shipping.exe"),
        ["Satisfactory", "Factory Game"]);
});

test("sameGame ignores case, spaces and punctuation only", () => {
    assert.ok(sameGameOk("The Witcher 3: Wild Hunt", "The Witcher 3 Wild Hunt"));
    assert.ok(sameGameOk("league-of-legends", "League of Legends"));
    assert.ok(!sameGameOk("Fortnite", "Fortnite Client"));
    assert.ok(!sameGameOk("", ""));
    function sameGameOk(a, b) { return r.sameGame(a, b); }
});

test("wineGames finds Wine programs that are games, named from the launcher's library when it has them", () => {
    const procs = [
        { name: "services", exe: null },
        { name: "EpicGamesLauncher", exe: "/home/u/Games/Epic/EpicGamesLauncher.exe" },
        { name: "Gamble With Your Friends", exe: "/home/u/.local/share/Steam/steamapps/common/Gamble/Gamble With Your Friends.exe", steamAppId: "3892270" },
        { name: "FortniteClient-Win64-Shipping", exe: "/g/Epic Games/Fortnite/FortniteGame/Binaries/Win64/FortniteClient-Win64-Shipping.exe" },
        { name: "witcher3", exe: "/g/Heroic/w3/bin/x64/witcher3.exe", heroicApp: "1207664663" },
        { name: "witcher3", exe: "/g/Heroic/w3/bin/x64/witcher3.exe", heroicApp: "1207664663" },
        { name: "LeagueClient", exe: "/home/u/Games/league/drive_c/Riot Games/League of Legends/LeagueClient.exe" },
        { name: "Hades", exe: "/mnt/g/Games/Hades/x64/Hades.exe" },
    ];
    const library = { heroic: new Map([["1207664663", "The Witcher 3: Wild Hunt"]]), installs: [{ dir: "/home/u/Games/league", title: "League of Legends" }] };
    assert.deepEqual(r.wineGames(procs, library), [
        { key: "wine:/g/Heroic/w3/bin/x64/witcher3.exe", name: "The Witcher 3: Wild Hunt", names: ["The Witcher 3: Wild Hunt"], strict: false, processName: "witcher3" },
        { key: "wine:/home/u/Games/league/drive_c/Riot Games/League of Legends/LeagueClient.exe", name: "League of Legends", names: ["League of Legends"], strict: false, processName: "LeagueClient" },
        { key: "wine:/mnt/g/Games/Hades/x64/Hades.exe", name: "Hades", names: ["Hades"], strict: true, processName: "Hades" },
    ]);
});

test("libraryTitles and libraryInstalls read Heroic's, Faugus's and similar library files", () => {
    const legendary = { Fortnite: { app_name: "Fortnite", title: "Fortnite", install_path: "/g/Epic/Fortnite" } };
    const gogInstalled = { installed: [{ appName: "1207664663", install_path: "/g/GOG/The Witcher 3 Wild Hunt" }] };
    const gogLibrary = { games: [{ app_name: "1207664663", title: "The Witcher 3: Wild Hunt" }] };
    const titles = new Map();
    [legendary, gogInstalled, gogLibrary].forEach(f => r.libraryTitles(f, titles));
    assert.deepEqual([...titles], [["Fortnite", "Fortnite"], ["1207664663", "The Witcher 3: Wild Hunt"]]);
    const installs = [];
    [legendary, gogInstalled].forEach(f => r.libraryInstalls(f, titles, installs));
    r.libraryInstalls([{ title: "Hades", path: "/home/u/Faugus/Hades/x64/Hades.exe", prefix: "/home/u/pfx" }], new Map(), installs);
    assert.deepEqual(installs, [{ dir: "/g/Epic/Fortnite", title: "Fortnite" }, { dir: "/g/GOG/The Witcher 3 Wild Hunt", title: "The Witcher 3: Wild Hunt" },
        { dir: "/home/u/Faugus/Hades/x64", title: "Hades" }]);
});

test("wineGames finds a game added to Steam as a non-Steam game, which Steam has no game for", () => {
    const procs = [{ name: "Hades", exe: "/mnt/g/Games/Hades/x64/Hades.exe", steamAppId: "3214567890" }];
    assert.deepEqual(r.wineGames(procs).length, 0);
    assert.deepEqual(r.wineGames(procs, undefined, () => false).map(g => g.name), ["Hades"]);
});

test("bottlesPrograms reads the programs added to a bottle, Windows and Linux paths alike", () => {
    const yml = [
        "Arch: win64",
        "External_Programs:",
        "  3f2b9c1e-0000-4000-8000-000000000001:",
        "    arguments: ''",
        "    executable: witcher3.exe",
        "    folder: /home/u/.local/share/bottles/bottles/Games/drive_c/GOG Games/The Witcher 3/bin/x64",
        "    id: 3f2b9c1e-0000-4000-8000-000000000001",
        "    name: The Witcher 3",
        "    path: C:\\GOG Games\\The Witcher 3\\bin\\x64\\witcher3.exe",
        "  3f2b9c1e-0000-4000-8000-000000000002:",
        "    name: 'Hades'' Game'",
        "    path: /mnt/g/Games/Hades/x64/Hades.exe",
        "  3f2b9c1e-0000-4000-8000-000000000003:",
        "    name: On D",
        "    path: D:\\x.exe",
        "Name: Games",
        "Path: Games",
    ].join("\n");
    assert.deepEqual(r.bottlesPrograms(yml, "/home/u/.local/share/bottles/bottles/Games"), [
        { dir: "/home/u/.local/share/bottles/bottles/Games/drive_c/GOG Games/The Witcher 3/bin/x64", title: "The Witcher 3" },
        { dir: "/mnt/g/Games/Hades/x64", title: "Hades' Game" },
    ]);
    assert.deepEqual(r.bottlesPrograms("Name: x\nExternal_Programs: {}\n", "/b"), []);
    // a game run in that bottle is named after the program
    const exe = r.winePath("C:\\GOG Games\\The Witcher 3\\bin\\x64\\witcher3.exe", "/home/u/.local/share/bottles/bottles/Games");
    const library = { heroic: new Map(), installs: r.bottlesPrograms(yml, "/home/u/.local/share/bottles/bottles/Games") };
    assert.deepEqual(r.wineGames([{ name: "witcher3", exe }], library).map(g => g.name), ["The Witcher 3"]);
});

// stand-ins with the shape of Medal's settings pages (our own code, not Medal's)
const page = (name, extra = "") => `import{j as e}from"./x.js";import{r as c}from"./y.js";${extra}var H=()=>null,P=p=>p.children,I=()=>null,S=()=>"section",${name}=()=>(0,e.jsxs)(P,{children:[(0,e.jsx)(H,{icon:(0,e.jsx)(I,{shape:"stars",size:64}),title:"T"}),(0,e.jsx)(S,{})]});export{${name} as default};`;

test("barePage lets a page render without its page and header; opened as a page, it's Linux Recording", async () => {
    const out = r.barePage(page("Q"));
    assert.match(out, /Q=p=>!p\?\.bare\?\(0,e\.jsx\)\(__medalLinuxMoved,\{\}\):\(0,e\.jsxs\)\(e\.Fragment,\{children:\[null&&\(0,e\.jsx\)\(H,\{icon:/);
    assert.ok(out.startsWith(r.MOVED_REDIRECT));
    assert.equal(r.barePage("const a=1;"), "const a=1;");
    // where Medal's links to the moved pages end up
    const go = async (pathname, hash = "") => {
        const location = {}, router = { state: { location: { pathname, hash } }, navigate: (to, o) => { router.to = [to, o.replace]; } };
        new Function("location", "globalThis", `${r.MOVED_REDIRECT}return __medalLinuxMoved()`)(location, { dataRouter: { promise: Promise.resolve(router) } });
        await null; await null;
        assert.deepEqual(router.to, ["/settings/capture-hotkeys", true]);
        return location.hash;
    };
    assert.equal(await go("/settings/quality", "#recording-quality"), "#/settings/capture-hotkeys#recording-quality");
    assert.equal(await go("/settings/audio", "#audio-devices"), "#/settings/capture-hotkeys#linux-audio");
    assert.equal(await go("/settings/audio", "#microphone"), "#/settings/capture-hotkeys#linux-audio-input");
    assert.equal(await go("/settings/recorder-settings", "#recording-mode"), "#/settings/capture-hotkeys#recording-mode");
    assert.equal(await go("/settings/audio"), "#/settings/capture-hotkeys#linux-audio");
});

test("recordingPage renames Capture Hotkeys and adds the other pages, or leaves code it doesn't recognise alone", () => {
    const hotkeys = page("M", "").replace('title:"T"',
        'title:(0,e.jsx)(o,{id:"capture-hotkeys",defaultMessage:[{type:0,value:"Capture Hotkeys"}]}),description:(0,e.jsx)(o,{id:"capture-hotkeys-header-desc-v2",defaultMessage:[{type:0,value:"Customize. "}]})')
        .replace("var H=", "var X=(0,c.useState)(0),H=");
    const out = r.recordingPage(hotkeys);
    assert.ok(out.includes('title:"Linux Recording"'));
    assert.ok(out.includes('id:"linux-recording-description"'));
    assert.ok(out.endsWith(",(0,e.jsx)(__medalLinuxPages,{})]});export{M as default};"));
    for (const p of r.RECORDING_PAGES) assert.ok(out.includes(`import("./renderer-${p}.js")`), p);
    assert.equal(r.recordingPage(page("M")), page("M"));
});

test("Recording Mode: Medal's radio cards for the desktop, only the game, or off; or Medal's own without them", () => {
    const imports = 'import{dC as w,Ng as u,uS as R}from"../renderer.min.js";import{t as ie}from"./renderer-help-tooltip.js";';
    const modes = 'import{t as A}from"./renderer-SettingRadioItem.js";import{ZC as r,_c as X}from"../renderer.min.js";var Q=()=>(0,e.jsxs)(X,{name:"recording-mode",value:M,children:[]});export{Q as t};';
    const row = 'g=()=>(0,e.jsx)(j,{id:v.anchorId,title:(0,e.jsx)(m,{children:(0,e.jsx)(t,{...v.label})}),description:(0,e.jsx)(x,{children:(0,e.jsx)(t,{...v.description})}),handler:(0,e.jsx)(G,{className:"flex items-center gap-3",children:(0,e.jsx)(E,{checked:s??!1,onCheckedChange:a})})}),'
        + 'h=()=>{const{value:s,set:a}=u(R.GameSwitchHotkeyEnabled);return(0,e.jsx)(w,{variant:"secondary",onClick:a})}';
    const section = 'xe=()=>(0,e.jsx)(f,{header:(0,e.jsx)("div",{id:M.anchorId,children:(0,e.jsx)(p,{children:1})}),children:(0,e.jsx)(ie,{})}),q=(0,d.useMemo)';
    const end = "k=()=>(0,e.jsxs)(P,{children:[(0,e.jsx)(xe,{})]});export{k};";
    const code = `${imports}var ${row},${section};${end}`;
    const has = file => file.includes("RadioItem") ? "export{m as t};" : modes;
    const out = r.recorderModesPage(code, has);
    assert.ok(out.startsWith('import{_c as __mlFieldset}from"../renderer.min.js";import{t as __mlRadio}from"./renderer-SettingRadioItem.js";'));
    assert.ok(out.includes('import{t as ie,u as __mlCaptureLimit}from"./renderer-help-tooltip.js";'));
    assert.ok(out.includes('children:(0,e.jsx)(__medalLinuxModes,{})})'));
    // Medal's useSetting is called outside the component, whose own variables could have the same short name
    assert.ok(out.includes('var __medalLinuxRecording=()=>u(R.RecordingEnabled);'));
    assert.ok(out.includes('{value:rec,set:setRec}=__medalLinuxRecording();'));
    assert.ok(out.includes('(0,e.jsx)(__mlRadio,{value:"DESKTOP",label:"Record desktop"'));
    assert.ok(out.includes('value:"GAME",label:game?"Only record the game":"Only while playing"'));
    assert.ok(out.includes('value:"OFF",label:"Recording off"'));
    assert.ok(out.includes(JSON.stringify(r.DESKTOP_OFF_NOTE)));
    // long recordings: Medal's FullSessionMode switch and its own "How much to record" controls
    assert.ok(out.includes('id:"linux-full-session"') && out.includes('children:"Automatically record game sessions"'));
    assert.ok(out.includes('setSession=v=>{setO({...o,values:{...o.values,fullSession:v}});MedalIPC.sendRecorderWSRequest("linuxSetRecorderOption",{key:"fullSession",value:v})'));
    assert.ok(out.includes('(0,e.jsx)(__mlCaptureLimit,{})'));
    // the Monitor section goes after it; for the game's window, a Game window card with Medal's buttons
    const monitor = r.recorderMonitorPage(out);
    assert.ok(monitor.endsWith("(0,e.jsx)(xe,{}),(0,e.jsx)(__medalLinuxMonitorSection,{})]});export{k};"));
    assert.ok(monitor.includes('if(o.values.gameOnly)return') && monitor.includes('children:"Game window"'));
    assert.ok(monitor.includes('(0,e.jsx)(w,{variant:"secondary",size:"sm",onClick:()=>MedalIPC.sendRecorderWSRequest("linuxSetRecorderOption",{key:"repickGameWindow"'));
    assert.ok(!monitor.includes("setting-disabled"));
    // without Medal's radio components, or the page as expected: Medal's own
    assert.equal(r.recorderModesPage(code, () => ""), code);
    assert.equal(r.recorderModesPage(code.replace("(ie,{})", "(zz,{})"), has), code.replace("(ie,{})", "(zz,{})"));
    assert.equal(r.importAlias(imports, "renderer-help-tooltip.js", "t"), "ie");
    assert.equal(r.importAlias(imports, "renderer-nope.js", "t"), null);
});

test("the top bar asks \"Is this the game?\" with Medal's dialog, next to its capture source dialog", () => {
    const code = 'x=()=>{const[a,b]=(0,h.useState)(!1),c=d(),e=f==="Auto";return(0,s.jsxs)("div",{children:[g,C&&(0,s.jsx)(ide,{defaultTab:C,recorderMode:t,onClose:M},C)]})}';
    const dialog = 'function Bi({onClose:e,onConfirm:t,loading:r=!1}){return(0,s.jsx)(gs,{children:n||(0,s.jsx)(Y,{id:"confirmation-close-header",defaultMessage:[]}),b:(0,s.jsx)(Ge,{"data-testid":"confirmation-cancel-button",onClick:e})})}';
    const out = r.windowQuestionDialog(`function no({a:e}){}${dialog}${code}`);
    assert.ok(out.includes('(0,s.jsx)(__medalLinuxWindowAsk,{}),C&&(0,s.jsx)(ide,{defaultTab:C'));
    assert.ok(out.includes('var __medalLinuxAskUi=()=>({Dialog:Bi,Button:Ge});'));
    assert.equal(r.windowQuestionDialog(code), code, "without Medal's dialog, left alone");
    assert.ok(out.includes('"No, pick again"') && out.includes('"linuxGameWindowAnswer",{ok}'));
    assert.equal(r.windowQuestionDialog("const a=1;"), "const a=1;");
});

test("a settings page asks the recorder again until it has the whole answer", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const shown = [], replies = [null, { fields: [1], pending: true }, { fields: [1, 2] }];
    let asked = 0, leave;
    const React = { useEffect: run => { leave = run(); } };
    const MedalIPC = { sendRecorderWSRequest: async method => { assert.equal(method, "linuxAudioOptions"); return replies[asked++]; } };
    new Function("React", "MedalIPC", "setO", r.loadOptions("React", "linuxAudioOptions"))(React, MedalIPC, o => shown.push(o));
    for (let i = 0; i < 5; i++) {
        await new Promise(resolve => setImmediate(resolve));
        t.mock.timers.tick(2000);
    }
    assert.deepEqual(shown, replies.slice(1));
    assert.equal(asked, 3, "not again after that");
    leave();
});
