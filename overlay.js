// Medal's Linux recording input overlay: layout options, Medal's own overlay artwork extracted from its app code,
// input-state mapping, rasterizing through a hidden Electron window, and the shared frame gpu-screen-recorder's
// plugin composites into recordings.

"use strict";

const fs = require("fs");
const path = require("path");
const { overlayPermission, OverlayInput } = require("./overlay-input.js");

const OVERLAY_LAYOUTS = [
    { value: "qwerty_truncated", label: "QWERTY (Truncated)" },
    { value: "qwerty_full", label: "QWERTY (Full)" },
    { value: "arrow_keys", label: "Arrow Keys" },
    { value: "azerty_truncated", label: "AZERTY (Truncated)" },
    { value: "dualsense", label: "DualSense" },
];
const OVERLAY_POSITIONS = [
    { value: 0, label: "Top left" },
    { value: 1, label: "Top right" },
    { value: 2, label: "Bottom left" },
    { value: 3, label: "Bottom right" },
];
const OVERLAY_SIZES = [
    { value: 15, label: "Small (15%)" },
    { value: 25, label: "Medium (25%)" },
    { value: 35, label: "Large (35%)" },
];
const OVERLAY_DEFAULTS = { overlayEnabled: false, overlayLayout: "qwerty_truncated", overlayPosition: 2, overlayHeightPercent: 25 };
const OVERLAY_RENDER_HEIGHT = 256;
const FRAME_MAGIC = "MLOV", FRAME_VERSION = 1, FRAME_HEADER_SIZE = 32;

/** Saved overlay options with defaults and validation */
function overlayOptions(saved = {}) {
    const layout = OVERLAY_LAYOUTS.some(l => l.value === saved.overlayLayout) ? saved.overlayLayout : OVERLAY_DEFAULTS.overlayLayout;
    const pos = Number(saved.overlayPosition);
    const position = Number.isInteger(pos) && pos >= 0 && pos <= 3 ? pos : OVERLAY_DEFAULTS.overlayPosition;
    const h = Number(saved.overlayHeightPercent);
    const heightPercent = OVERLAY_SIZES.some(s => s.value === h) ? h : OVERLAY_DEFAULTS.overlayHeightPercent;
    return { enabled: saved.overlayEnabled === true, layout, position, heightPercent };
}

/** Transform overlay settings to their recorder.json keys: {key: value} to save; null for an invalid setting */
function overlaySetting(key, value) {
    if (key === "enabled" && typeof value === "boolean") return { overlayEnabled: value };
    if (key === "layout" && OVERLAY_LAYOUTS.some(l => l.value === value)) return { overlayLayout: value };
    if (key === "position" && Number.isInteger(value) && value >= 0 && value <= 3) return { overlayPosition: value };
    if (key === "heightPercent" && OVERLAY_SIZES.some(s => s.value === value)) return { overlayHeightPercent: value };
    return null;
}

// evdev key code for each key position in the keyboard artwork (linux/input-event-codes.h values)
const KEY_CODES = {
    Escape: 1, Digit1: 2, Digit2: 3, Digit3: 4, Digit4: 5, Digit5: 6, Digit6: 7, Digit7: 8, Digit8: 9, Digit9: 10, Digit0: 11,
    Minus: 12, Equal: 13, Backspace: 14, Tab: 15, KeyQ: 16, KeyW: 17, KeyE: 18, KeyR: 19, KeyT: 20, KeyY: 21, KeyU: 22,
    KeyI: 23, KeyO: 24, KeyP: 25, BracketLeft: 26, BracketRight: 27, Enter: 28, ControlLeft: 29, KeyA: 30, KeyS: 31, KeyD: 32,
    KeyF: 33, KeyG: 34, KeyH: 35, KeyJ: 36, KeyK: 37, KeyL: 38, Semicolon: 39, Quote: 40, ShiftLeft: 42, Backslash: 43,
    KeyZ: 44, KeyX: 45, KeyC: 46, KeyV: 47, KeyB: 48, KeyN: 49, KeyM: 50, Comma: 51, Period: 52, Slash: 53, ShiftRight: 54,
    AltLeft: 56, Space: 57, CapsLock: 58, ControlRight: 97, AltRight: 100, ArrowUp: 103, ArrowLeft: 105, ArrowRight: 106,
    ArrowDown: 108, MetaLeft: 125, MetaRight: 126, Compose: 127,
};
const MOUSE_BUTTONS = {
    left: [0x110], right: [0x111], wheel: [0x112], side1: [0x113, 0x116], side2: [0x114, 0x115],
};
// evdev button codes for DualSense controls
const GAMEPAD_BUTTONS = {
    cross: [0x130], circle: [0x131], triangle: [0x133], square: [0x134],
    l1: [0x136], r1: [0x137], l2: [0x138], r2: [0x139],
    create: [0x13a], options: [0x13b], ps: [0x13c], l3: [0x13d], r3: [0x13e],
    dpadUp: [0x220], dpadDown: [0x221], dpadLeft: [0x222], dpadRight: [0x223],
    mic: [248],
};

/**
 * Interactive element boxes (x, y, width, height) in each layout's SVG viewBox, measured from Medal's own overlay
 * artwork. Mathched to the artwork's elements at runtime by their bounding boxes.
 */
const LAYOUT_SPECS = {"qwerty_truncated":{"keys":{"Escape":[1.1,0.5,16.5,16.5],"Digit1":[20.2,0.5,16.5,16.5],"Digit2":[39.3,0.5,16.5,16.5],"Digit3":[58.4,0.5,16.5,16.5],"Digit4":[77.5,0.5,16.5,16.5],"Digit5":[96.6,0.5,16.5,16.5],"Tab":[1.1,19.6,24.7,16.5],"KeyQ":[28.3,19.6,16.5,16.5],"KeyW":[47.4,19.6,16.5,16.5],"KeyE":[66.5,19.6,16.5,16.5],"KeyR":[85.6,19.6,16.2,16.5],"KeyT":[104.8,19.6,16.5,16.5],"CapsLock":[1.1,38.8,32,16.5],"KeyA":[35.6,38.8,16.5,16.5],"KeyS":[54.7,38.8,16.5,16.5],"KeyD":[73.8,38.8,16.5,16.5],"KeyF":[92.9,38.8,16.5,16.5],"KeyG":[112,38.8,16.5,16.5],"ShiftLeft":[1.1,57.9,38.2,16.5],"KeyZ":[41.9,57.9,16.5,16.5],"KeyX":[61,57.9,16.5,16.5],"KeyC":[80.1,57.9,16.5,16.5],"KeyV":[99.2,57.9,16.5,16.5],"KeyB":[118.3,57.9,16.5,16.5],"ControlLeft":[1.1,77,32.1,16.5],"AltLeft":[35.4,77,20.7,16.5],"Space":[58.4,77,72.4,16.5]},"mouse":{"left":[146.2,8.3,23.7,31.2],"right":[171.4,8.3,23.7,31.2],"wheel":[168.5,33.9,4.3,12.7],"side1":[143.8,44,2.3,7.3],"side2":[143.8,51.3,2.3,7.3]}},"qwerty_full":{"keys":{"Escape":[2.5,2.5,95,95],"Digit1":[112.5,2.5,95,95],"Digit2":[222.5,2.5,95,95],"Digit3":[332.5,2.5,95,95],"Digit4":[442.5,2.5,95,95],"Digit5":[552.5,2.5,95,95],"Digit6":[662.5,2.5,95,95],"Digit7":[772.5,2.5,95,95],"Digit8":[882.5,2.5,95,95],"Digit9":[992.5,2.5,95,95],"Digit0":[1102.5,2.5,95,95],"Minus":[1212.5,2.5,95,95],"Equal":[1322.5,2.5,95,95],"Backspace":[1432.5,2.5,177,95],"Tab":[2.5,112.5,142,95],"KeyQ":[159.5,112.5,95,95],"KeyW":[269.5,112.5,95,95],"KeyE":[379.5,112.5,95,95],"KeyR":[489.5,112.5,93,95],"KeyT":[599.5,112.5,95,95],"KeyY":[709.5,112.5,95,95],"KeyU":[819.5,112.5,95,95],"KeyI":[929.5,112.5,95,95],"KeyO":[1039.5,112.5,93,95],"KeyP":[1149.5,112.5,95,95],"BracketLeft":[1259.5,112.5,95,95],"BracketRight":[1369.5,112.5,95,95],"Backslash":[1479.5,112.5,130,95],"CapsLock":[2.5,222.5,184,95],"KeyA":[201.5,222.5,95,95],"KeyS":[311.5,222.5,95,95],"KeyD":[421.5,222.5,95,95],"KeyF":[531.5,222.5,95,95],"KeyG":[641.5,222.5,95,95],"KeyH":[751.5,222.5,95,95],"KeyJ":[861.5,222.5,95,95],"KeyK":[971.5,222.5,95,95],"KeyL":[1081.5,222.5,95,95],"Semicolon":[1191.5,222.5,95,95],"Quote":[1301.5,222.5,95,95],"Enter":[1411.5,222.5,198,95],"ShiftLeft":[25.5,334.5,197,95],"KeyZ":[237.5,332.5,95,95],"KeyX":[347.5,332.5,95,95],"KeyC":[457.5,332.5,95,95],"KeyV":[567.5,332.5,95,95],"KeyB":[677.5,332.5,95,95],"KeyN":[787.5,332.5,95,95],"KeyM":[897.5,332.5,95,95],"Comma":[1007.5,332.5,95,95],"Period":[1117.5,332.5,95,95],"Slash":[1227.5,332.5,95,95],"ShiftRight":[1337.5,332.5,233,95],"ControlLeft":[92.5,442.5,185,95],"AltLeft":[290.5,442.5,119,95],"Space":[424.5,442.5,718,95],"AltRight":[1157.5,442.5,119,95],"ControlRight":[1291.5,442.5,185,95]},"mouse":{"left":[1699.4,47,138.7,179.5],"right":[1847.2,47,138.7,179.5],"wheel":[1829.9,195.5,25.5,71],"side1":[1679.5,252.5,19.4,42],"side2":[1679.5,294.5,19.4,42]}},"arrow_keys":{"keys":{"Space":[2.5,278.5,315,95],"ArrowUp":[112.5,58.5,95,95],"ArrowLeft":[2.5,168.5,95,95],"ArrowDown":[112.5,168.5,95,95],"ArrowRight":[222.5,168.5,95,95]},"mouse":{"left":[394.1,8.1,136.4,179.4],"right":[539.5,8.1,136.4,179.4],"wheel":[522.5,156.5,25,71],"side1":[374.5,213.5,19,42],"side2":[374.5,255.5,19,42]}},"azerty_truncated":{"keys":{"Escape":[2.5,2.5,95,95],"Digit1":[112.5,2.5,95,95],"Digit2":[222.5,2.5,95,95],"Digit3":[332.5,2.5,95,95],"Digit4":[442.5,2.5,95,95],"Digit5":[552.5,2.5,95,95],"Tab":[2.5,112.5,142,95],"KeyQ":[159.5,112.5,95,95],"KeyW":[269.5,112.5,95,95],"KeyE":[379.5,112.5,95,95],"KeyR":[489.5,112.5,93,95],"KeyT":[599.5,112.5,95,95],"CapsLock":[2.5,222.5,184,95],"KeyA":[203.5,222.5,95,95],"KeyS":[311.5,222.5,95,95],"KeyD":[421.5,222.5,95,95],"KeyF":[531.5,222.5,95,95],"KeyG":[641.5,222.5,95,95],"ShiftLeft":[2.5,332.5,219.9,95],"KeyZ":[237.5,332.5,95,95],"KeyX":[347.5,332.5,95,95],"KeyC":[457.5,332.5,95,95],"KeyV":[567.5,332.5,95,95],"KeyB":[677.5,332.5,95,95],"ControlLeft":[2.5,442.5,185,95],"AltLeft":[200.5,442.5,119,95],"Space":[332.5,442.5,417,95]},"mouse":{"left":[838.1,47.1,136.4,179.4],"right":[983.5,47.1,136.4,179.4],"wheel":[966.5,195.5,25,71],"side1":[818.5,252.5,19,42],"side2":[818.5,294.5,19,42]}},"dualsense":{"regions":[{"id":"cross","kind":"face","box":[552,258,40,40]},{"id":"circle","kind":"face","box":[602,209,40,40]},{"id":"square","kind":"face","box":[500,206,46,46]},{"id":"triangle","kind":"face","box":[552,161,40,40]},{"id":"dpadUp","kind":"dpad","box":[120.3,175.2,31.4,40.6]},{"id":"dpadDown","kind":"dpad","box":[120.3,254.2,31.4,40.6]},{"id":"dpadLeft","kind":"dpad","box":[76.2,220.3,40.6,31.4]},{"id":"dpadRight","kind":"dpad","box":[154.2,220.3,40.6,31.4]},{"id":"l1","kind":"shoulder","box":[94.2,94.3,82.5,33.3]},{"id":"r1","kind":"shoulder","box":[529.2,94.3,82.5,33.3]},{"id":"l2","kind":"trigger","box":[88,1.4,95,86.6]},{"id":"r2","kind":"trigger","box":[523,1.4,95,86.6]},{"id":"l3","kind":"stick","box":[207.3,300.3,62.5,62.5]},{"id":"r3","kind":"stick","box":[437.3,300.3,62.5,62.5]},{"id":"lstick","kind":"stickmove","box":[207.3,300.3,62.5,62.5]},{"id":"rstick","kind":"stickmove","box":[437.3,300.3,62.5,62.5]},{"id":"create","kind":"btn","box":[189,139,18,36]},{"id":"options","kind":"btn","box":[500,139,18,36]},{"id":"touchpad","kind":"touchpad","box":[220.2,107.3,268.5,150.5]},{"id":"mic","kind":"btn","box":[332,363,44,6]}]}};

/**
 * Which artwork elements are lit for an input state ({keys, axes, touchpad}) on a layout, and where the DualSense
 * sticks are pushed. Pure, so it can be tested without Electron.
 */
function overlayPressed(layout, state = {}) {
    const keys = new Set(state.keys || []);
    const axes = state.axes || {};
    const ids = [];
    const add = id => { if (!ids.includes(id)) ids.push(id); };
    const spec = LAYOUT_SPECS[layout];
    const sticks = {};
    if (!spec) return { ids, sticks };
    if (layout === "dualsense") {
        for (const [id, codes] of Object.entries(GAMEPAD_BUTTONS)) {
            if (codes.some(c => keys.has(c))) add(id);
        }
        if ((axes.l2 || 0) > 0.08) add("l2");
        if ((axes.r2 || 0) > 0.08) add("r2");
        if ((axes.hatX || 0) < -0.5) add("dpadLeft");
        if ((axes.hatX || 0) > 0.5) add("dpadRight");
        if ((axes.hatY || 0) < -0.5) add("dpadUp");
        if ((axes.hatY || 0) > 0.5) add("dpadDown");
        if (state.touchpad) add("touchpad");
        if (Math.abs(axes.lx || 0) > 0.05 || Math.abs(axes.ly || 0) > 0.05) sticks.left = { x: axes.lx || 0, y: axes.ly || 0 };
        if (Math.abs(axes.rx || 0) > 0.05 || Math.abs(axes.ry || 0) > 0.05) sticks.right = { x: axes.rx || 0, y: axes.ry || 0 };
        return { ids, sticks };
    }
    for (const [id, codes] of Object.entries(MOUSE_BUTTONS)) {
        if (codes.some(c => keys.has(c))) add(id);
    }
    for (const id of Object.keys(spec.keys || {})) {
        const code = KEY_CODES[id];
        if (code !== undefined && keys.has(code)) add(id);
    }
    return { ids, sticks };
}

// --- Medal's overlay artwork, from its own app code ---

let svgCache = { key: "", value: null };

/** Finds Medal's chunk with the overlay artwork in _app.asar (or an extracted app folder, for tests) */
function findOverlayChunk(asarPath) {
    const candidates = [
        path.join(asarPath, "chunks", "renderer-EnableVideoOverlays.js"),
        path.join(asarPath, "chunks_renderer-EnableVideoOverlays.js"),
        path.join(asarPath, "renderer-EnableVideoOverlays.js"),
    ];
    for (const c of candidates) {
        try { if (fs.statSync(c).isFile()) return c; } catch {}
    }
    for (const dir of [path.join(asarPath, "chunks"), asarPath]) {
        let names = [];
        try { names = fs.readdirSync(dir).filter(n => /\.js$/.test(n)); } catch { continue; }
        const named = names.find(n => /EnableVideoOverlays/i.test(n));
        if (named) return path.join(dir, named);
    }
    throw new Error("Medal's overlay artwork (EnableVideoOverlays) wasn't found in its app files");
}

const SVG_ATTR = k => k.replace(/^className$/, "class").replace(/^clipPath$/, "clip-path").replace(/^fillRule$/, "fill-rule")
    .replace(/^clipRule$/, "clip-rule").replace(/^strokeWidth$/, "stroke-width").replace(/^strokeLinecap$/, "stroke-linecap")
    .replace(/^strokeLinejoin$/, "stroke-linejoin").replace(/^strokeMiterlimit$/, "stroke-miterlimit").replace(/^fillOpacity$/, "fill-opacity")
    .replace(/^strokeOpacity$/, "stroke-opacity").replace(/^strokeDasharray$/, "stroke-dasharray").replace(/^stopColor$/, "stop-color")
    .replace(/^stopOpacity$/, "stop-opacity").replace(/^xmlnsXlink$/, "xmlns:xlink").replace(/^xlinkHref$/, "xlink:href");

function svgEscape(v) {
    return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderElement(el) {
    if (el == null || el === false || el === true) return "";
    if (typeof el === "string" || typeof el === "number") return svgEscape(el);
    if (typeof el !== "object" || el.type === undefined || typeof el.type !== "string") return "";
    const { type, props = {} } = el;
    let out = "<" + type;
    for (const [k, v] of Object.entries(props)) {
        if (k === "children" || v == null || v === false || k === "dangerouslySetInnerHTML") continue;
        if (k === "style" && typeof v === "object") {
            out += ` style="${svgEscape(Object.entries(v).map(([a, b]) => a.replace(/[A-Z]/g, m => "-" + m.toLowerCase()) + ":" + b).join(";"))}"`;
            continue;
        }
        out += ` ${SVG_ATTR(k)}="${svgEscape(v)}"`;
    }
    out += ">";
    const walk = a => {
        if (a == null || a === false || a === true) return;
        if (Array.isArray(a)) { a.forEach(walk); return; }
        out += typeof a === "object" ? renderElement(a) : svgEscape(a);
    };
    walk(props.children);
    return out + "</" + type + ">";
}

/** The five overlay layout SVGs from Medal's renderer code (its own artwork, including demo highlights we reset) */
function extractOverlaySvgs(asarPath) {
    const key = String(asarPath);
    if (svgCache.key === key && svgCache.value) return svgCache.value;
    const file = findOverlayChunk(asarPath);
    const str = fs.readFileSync(file, "utf8");
    const mapMatch = str.match(/\{(qwerty_truncated:\w+,qwerty_full:\w+,arrow_keys:\w+,azerty_truncated:\w+,dualsense:\w+)\}/);
    if (!mapMatch) throw new Error("Medal's overlay artwork layout map has changed");
    const names = {};
    for (const part of mapMatch[1].split(",")) {
        const i = part.indexOf(":");
        names[part.slice(0, i)] = part.slice(i + 1);
    }
    const mapPos = mapMatch.index;
    const mapPrefix = str.slice(Math.max(0, mapPos - 64), mapPos).match(/[A-Za-z_$][\w$]*=$/);
    const mapStart = mapPrefix ? mapPos - mapPrefix[0].length : mapPos;
    const starts = [...new Set(Object.values(names))].map(name => {
        let pos = str.lastIndexOf(name + "=(", mapPos);
        if (pos < 0) pos = str.indexOf(name + "=(");
        return [name, pos];
    }).filter(([, pos]) => pos >= 0).sort((a, b) => a[1] - b[1]);
    if (starts.length < 5) throw new Error("Medal's overlay artwork definitions have changed");
    const C = { jsx: (t, p) => ({ type: t, props: p || {} }), jsxs: (t, p) => ({ type: t, props: p || {} }) };
    const byVar = {};
    for (let i = 0; i < starts.length; i++) {
        const [name, start] = starts[i];
        const end = i + 1 < starts.length ? starts[i + 1][1] : mapStart;
        const code = str.slice(start, end).replace(/[,;]\s*$/, "");
        let fn;
        try { fn = new Function("C", "var " + code + "; return " + name + ";")(C); }
        catch (e) { throw new Error(`couldn't read Medal's overlay artwork (${name}): ${e.message}`); }
        const svg = renderElement(fn({}));
        if (!/^<svg[^>]*viewBox=/.test(svg)) throw new Error(`Medal's overlay artwork (${name}) isn't an SVG`);
        byVar[name] = svg;
    }
    const out = {};
    for (const l of OVERLAY_LAYOUTS) {
        const svg = byVar[names[l.value]];
        if (svg) out[l.value] = svg;
    }
    if (Object.keys(out).length !== OVERLAY_LAYOUTS.length) throw new Error("Some overlay layouts are missing from Medal's artwork");
    svgCache = { key, value: out };
    return out;
}

// --- rendering in a hidden Electron window, with its canvas ---

/* Runs inside the hidden window; no closures over Node, all data comes through __medalOverlayInit/__medalOverlayRender. */
function overlayPageScript() {
    const state = { specs: null, svgs: null, layouts: {}, canvas: null, ctx: null };
    const BLUE = "#184ED6";

    function baselineFor(id, kind) {
        if (id === "ps") return { fill: "#3F434B", opacity: null };
        if (id === "mic") return { fill: "#34373B", opacity: null };
        if (kind === "key" || kind === "mouse") return { fill: "black", opacity: "0.5" };
        if (kind === "shoulder" || kind === "trigger") return { fill: "#202329", opacity: null };
        if (kind === "stick" || kind === "stickmove") return { fill: "#383B43", opacity: null };
        if (kind === "btn") return { fill: "black", opacity: null };
        return { fill: "white", opacity: null };
    }

    function prepareLayout(layout) {
        const svgText = state.svgs?.[layout], spec = state.specs?.[layout];
        if (!svgText || !spec) return null;
        const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
        if (doc.querySelector("parsererror")) throw new Error("overlay artwork did not parse");
        const root = document.importNode(doc.documentElement, true);
        root.removeAttribute("class");
        const vb = (root.getAttribute("viewBox") || "0 0 100 100").trim().split(/[\s,]+/).map(Number);
        if (vb.length !== 4 || !vb.every(Number.isFinite) || vb[2] <= 0 || vb[3] <= 0) throw new Error("overlay artwork has no viewBox");
        root.setAttribute("width", String(vb[2]));
        root.setAttribute("height", String(vb[3]));
        const all = [...root.querySelectorAll("path,rect,circle,ellipse")];
        const candidates = all.filter(el => {
            if (el.closest("defs,mask,clipPath")) return false;
            const fill = el.getAttribute("fill");
            return !!fill && fill !== "none";
        });
        const map = {}, entries = [];
        root.style.position = "absolute";
        root.style.left = "-10000px";
        root.style.top = "0";
        document.body.appendChild(root);
        try {
        const tag = (el, id, kind) => {
            if (!el || !el.getAttribute) return;
            const base = baselineFor(id, kind);
            entries.push({ el, id, kind, baseFill: base.fill, baseOpacity: base.opacity });
            (map[id] = map[id] || []).includes(el) || map[id].push(el);
        };
        const find = box => {
            const [x, y, w, h] = box;
            const cx = x + w / 2, cy = y + h / 2;
            const tolX = Math.max(3, w * 0.18), tolY = Math.max(3, h * 0.18);
            let best = null, bestScore = Infinity;
            for (const el of candidates) {
                let b;
                try { b = el.getBBox(); } catch { continue; }
                if (!b || !b.width || !b.height) continue;
                const dx = Math.abs((b.x + b.width / 2) - cx), dy = Math.abs((b.y + b.height / 2) - cy);
                if (dx > tolX || dy > tolY) continue;
                if (Math.abs(b.width - w) > Math.max(3, w * 0.25) || Math.abs(b.height - h) > Math.max(3, h * 0.25)) continue;
                const score = dx / tolX + dy / tolY + Math.abs(b.width - w) / w + Math.abs(b.height - h) / h;
                if (score < bestScore) { best = el; bestScore = score; }
            }
            return best;
        };
        for (const [id, box] of Object.entries(spec.keys || {})) tag(find(box), id, "key");
        for (const [role, box] of Object.entries(spec.mouse || {})) tag(find(box), role, "mouse");
        for (const region of spec.regions || []) tag(find(region.box), region.id, region.kind);
        if (layout === "dualsense") {
            for (const el of all) if (el.getAttribute("fill") === "#3F434B") tag(el, "ps", "ps");
        }
        } finally {
            root.remove();
            root.style.position = "";
            root.style.left = "";
            root.style.top = "";
        }
        return { root, vb, map, entries, layout };
    }

    function resetPrepared(prep) {
        for (const e of prep.entries) {
            if (e.baseFill == null) e.el.removeAttribute("fill"); else e.el.setAttribute("fill", e.baseFill);
            if (e.baseOpacity == null) e.el.removeAttribute("fill-opacity"); else e.el.setAttribute("fill-opacity", e.baseOpacity);
        }
        for (const id of ["lstick", "rstick"]) {
            for (const el of prep.map[id] || []) {
                const g = el.parentElement;
                if (g && g.__medalOverlayTransform !== undefined) {
                    if (g.__medalOverlayTransform == null) g.removeAttribute("transform");
                    else g.setAttribute("transform", g.__medalOverlayTransform);
                }
            }
        }
    }

    function applyState(prep, ids, sticks) {
        resetPrepared(prep);
        for (const id of ids || []) {
            for (const el of prep.map[id] || []) {
                el.setAttribute("fill", id === "touchpad" ? "#B8CCFF" : BLUE);
                el.removeAttribute("fill-opacity");
            }
        }
        if (sticks) {
            for (const [id, vec] of [["lstick", sticks.left], ["rstick", sticks.right]]) {
                if (!vec) continue;
                for (const el of prep.map[id] || []) {
                    const g = el.parentElement;
                    if (!g) continue;
                    if (g.__medalOverlayTransform === undefined) g.__medalOverlayTransform = g.getAttribute("transform");
                    const max = prep.vb[2] * 0.014;
                    const dx = Math.max(-1, Math.min(1, Number(vec.x) || 0)) * max;
                    const dy = Math.max(-1, Math.min(1, Number(vec.y) || 0)) * max;
                    const orig = g.__medalOverlayTransform ? " " + g.__medalOverlayTransform : "";
                    g.setAttribute("transform", `translate(${dx.toFixed(2)} ${dy.toFixed(2)})${orig}`);
                }
            }
        }
    }

    async function renderLayout(req) {
        const layout = req.layout;
        let prep = state.layouts[layout];
        if (!prep) {
            prep = prepareLayout(layout);
            if (!prep) return null;
            state.layouts[layout] = prep;
        }
        applyState(prep, req.ids || [], req.sticks || null);
        const outH = Math.max(1, Math.round(req.height || 256));
        const outW = Math.max(1, Math.round(prep.vb[2] * (outH / prep.vb[3])));
        if (!state.canvas) { state.canvas = document.createElement("canvas"); state.ctx = state.canvas.getContext("2d"); }
        const canvas = state.canvas, ctx = state.ctx;
        if (canvas.width !== outW || canvas.height !== outH) { canvas.width = outW; canvas.height = outH; }
        ctx.clearRect(0, 0, outW, outH);
        const xml = new XMLSerializer().serializeToString(prep.root);
        const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        try {
            const img = new Image();
            await new Promise((resolve, reject) => {
                img.onload = resolve;
                img.onerror = () => reject(new Error("overlay SVG could not be drawn"));
                img.src = url;
            });
            ctx.clearRect(0, 0, outW, outH);
            ctx.drawImage(img, 0, 0, outW, outH);
        } finally {
            URL.revokeObjectURL(url);
        }
        if (req.preview) return canvas.toDataURL("image/png");
        const data = ctx.getImageData(0, 0, outW, outH).data;
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < data.length; i += chunk) {
            binary += String.fromCharCode.apply(null, data.subarray(i, i + chunk));
        }
        return { width: outW, height: outH, data: btoa(binary) };
    }

    window.__medalOverlayInit = function init(data) {
        state.specs = data.specs;
        state.svgs = data.svgs;
        state.layouts = {};
        return true;
    };
    window.__medalOverlayRender = renderLayout;
}

const PAGE_SCRIPT = `(${overlayPageScript.toString()})();`;

/**
 * The overlay in Medal's main process: captures input while recording, renders the current artwork state and writes
 * the frame file for the gpu-screen-recorder plugin.
 */
function createOverlay({ BrowserWindow, app, dir, pluginPath, asarPath, log = () => {}, warn = () => {} } = {}) {
    const frameFile = path.join(dir, "frame");
    const input = new OverlayInput({ log, warn });
    let options = overlayOptions({});
    let active = false;
    let win = null, readyPromise = null, pageReady = false;
    let generation = 0;
    let lastKey = "";
    let renderTimer = null;
    let rendering = false;
    let rerun = false;
    let previewsPromise = null;
    let lastError = "";
    let warnedRender = false;

    async function ensureWindow() {
        if (pageReady && win && !win.isDestroyed()) return win;
        if (readyPromise) return readyPromise;
        readyPromise = (async () => {
            if (app && typeof app.isReady === "function" && !app.isReady()) await app.whenReady();
            if (!BrowserWindow) throw new Error("Electron's BrowserWindow isn't available");
            const svgs = extractOverlaySvgs(asarPath);
            win = new BrowserWindow({
                show: false, width: 16, height: 16, skipTaskbar: true, focusable: false, title: "medal-overlay",
                webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: false, backgroundThrottling: false },
            });
            win.on("closed", () => { win = null; pageReady = false; readyPromise = null; });
            await win.loadURL("data:text/html,<!doctype html><html><head><title>medal-overlay</title></head><body style=\"margin:0;background:transparent\"></body></html>");
            await win.webContents.executeJavaScript(PAGE_SCRIPT);
            await win.webContents.executeJavaScript(`window.__medalOverlayInit(${JSON.stringify({ specs: LAYOUT_SPECS, svgs })})`);
            pageReady = true;
            return win;
        })().catch(e => {
            readyPromise = null;
            pageReady = false;
            try { win?.destroy(); } catch {}
            win = null;
            throw e;
        });
        return readyPromise;
    }

    async function renderRaw(conf, state, { preview = false, height = OVERLAY_RENDER_HEIGHT } = {}) {
        const w = await ensureWindow();
        const pressed = overlayPressed(conf.layout, state || {});
        const req = { layout: conf.layout, ids: pressed.ids, sticks: pressed.sticks, height, preview };
        const res = await w.webContents.executeJavaScript(`window.__medalOverlayRender(${JSON.stringify(req)})`);
        if (!res) throw new Error("overlay artwork renderer returned nothing");
        if (preview) return res;
        return { width: res.width, height: res.height, data: Buffer.from(res.data, "base64") };
    }

    function writeFrame(conf, frame) {
        const header = Buffer.alloc(FRAME_HEADER_SIZE);
        header.write(FRAME_MAGIC, 0, 4, "ascii");
        header.writeUInt32LE(FRAME_VERSION, 4);
        header.writeUInt32LE(++generation, 8);
        header.writeUInt32LE(frame.width, 12);
        header.writeUInt32LE(frame.height, 16);
        header.writeUInt32LE(conf.position, 20);
        header.writeUInt32LE(conf.heightPercent, 24);
        header.writeUInt32LE(1, 28);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${frameFile}.${process.pid}.${generation}.tmp`;
        fs.writeFileSync(tmp, Buffer.concat([header, frame.data]));
        fs.renameSync(tmp, frameFile);
    }

    function stateKey(conf, state) {
        const pressed = overlayPressed(conf.layout, state);
        return JSON.stringify([
            conf.layout, conf.position, conf.heightPercent, pressed.ids,
            pressed.sticks.left ? [Math.round(pressed.sticks.left.x * 1000), Math.round(pressed.sticks.left.y * 1000)] : null,
            pressed.sticks.right ? [Math.round(pressed.sticks.right.x * 1000), Math.round(pressed.sticks.right.y * 1000)] : null,
        ]);
    }

    async function runRender() {
        if (!active) return;
        if (rendering) { rerun = true; return; }
        const conf = { ...options };
        const state = input.state();
        const key = stateKey(conf, state);
        if (key === lastKey && fs.existsSync(frameFile)) return;
        rendering = true;
        rerun = false;
        try {
            const frame = await renderRaw(conf, state);
            if (active) {
                writeFrame(conf, frame);
                lastKey = key;
                lastError = "";
            }
        } catch (e) {
            lastError = String(e?.message || e);
            if (!warnedRender) { warnedRender = true; warn("recording overlay:", lastError); }
        } finally {
            rendering = false;
            if (rerun && active) schedule(0);
        }
    }

    function schedule(delay = 16) {
        if (!active) return;
        if (renderTimer) return;
        renderTimer = setTimeout(() => { renderTimer = null; runRender(); }, delay);
    }

    input.onChange = () => schedule(8);

    return {
        dir, frameFile, pluginPath,
        get options() { return { ...options }; },
        get lastError() { return lastError; },
        pluginAvailable() { return !!pluginPath && fs.existsSync(pluginPath); },
        /** Updates the current settings (from recorder.json); renders if active */
        setOptions(saved) {
            const next = overlayOptions(saved);
            const changed = JSON.stringify(next) !== JSON.stringify(options);
            options = next;
            if (!next.enabled) {
                this.disable();
            } else if (active && changed) {
                schedule(0);
            }
            return options;
        },
        /** Starts capturing input and rendering the overlay for the gpu-screen-recorder plugin */
        start() {
            if (!options.enabled) return;
            active = true;
            input.start();
            schedule(0);
        },
        stop() {
            active = false;
            if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
            input.stop();
            lastKey = "";
        },
        /** Turns the overlay off, removing the frame so a plugin still running draws nothing */
        disable() {
            active = false;
            if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
            input.stop();
            lastKey = "";
            try { fs.rmSync(frameFile, { force: true }); } catch {}
        },
        /** Previews (PNG data URLs) of every layout, rendered once and cached */
        previews() {
            if (previewsPromise) return previewsPromise;
            previewsPromise = (async () => {
                const out = {};
                for (const l of OVERLAY_LAYOUTS) {
                    out[l.value] = await renderRaw({ layout: l.value, position: 2, heightPercent: 25 }, {}, { preview: true, height: 128 });
                }
                lastError = "";
                return out;
            })().catch(e => { previewsPromise = null; lastError = String(e?.message || e); throw e; });
            return previewsPromise;
        },
        /** Resolves once one frame has been rendered, for tests/diagnostics */
        async renderNow() {
            const conf = { ...options };
            const state = input.state();
            const frame = await renderRaw(conf, state);
            writeFrame(conf, frame);
            lastKey = stateKey(conf, state);
            return frame;
        },
        destroy() {
            this.stop();
            try { if (win && !win.isDestroyed()) win.destroy(); } catch {}
            win = null;
            pageReady = false;
            readyPromise = null;
        },
    };
}

/** Settings shown on the Input overlay section of Linux Recording */
async function overlaySettings(controller) {
    const conf = controller.options;
    let previews = {};
    try { previews = await controller.previews(); } catch (e) {
        previews = {};
    }
    return {
        values: conf,
        layouts: OVERLAY_LAYOUTS,
        positions: OVERLAY_POSITIONS,
        sizes: OVERLAY_SIZES,
        previews,
        permission: overlayPermission(),
        pluginAvailable: controller.pluginAvailable(),
        error: controller.lastError || "",
    };
}

module.exports = {
    OVERLAY_LAYOUTS, OVERLAY_POSITIONS, OVERLAY_SIZES, OVERLAY_DEFAULTS, LAYOUT_SPECS, KEY_CODES, MOUSE_BUTTONS, GAMEPAD_BUTTONS,
    overlayOptions, overlaySetting, overlayPressed, extractOverlaySvgs, findOverlayChunk,
    createOverlay, overlaySettings, FRAME_MAGIC, FRAME_HEADER_SIZE, PAGE_SCRIPT,
};
