// Global shortcuts through the desktop's GlobalShortcuts portal (Wayland), with a small D-Bus client of its own.
//
// Electron can use this portal too, but it gives the desktop one shortcut id for everything, so a desktop that
// remembers keys by id (KDE Plasma) keeps the first key forever. Here every hotkey gets an id with its keys in it
// ("clip-30-F8"): a key changed in Medal is a new shortcut, which the desktop binds to the new key.

const net = require("net");
const { randomBytes } = require("crypto");

// --- D-Bus wire format (little-endian; messages from the bus may be either) ---

const ALIGN = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, s: 4, o: 4, g: 1, a: 4, "(": 8, "{": 8, v: 1, h: 4 };

/** Splits a signature into its complete types: "sa{sv}" → ["s", "a{sv}"] */
function splitSignature(sig) {
    const out = [];
    for (let i = 0; i < sig.length;) {
        const end = typeEnd(sig, i);
        out.push(sig.slice(i, end));
        i = end;
    }
    return out;
}
function typeEnd(sig, i) {
    const c = sig[i];
    if (c === "a") return typeEnd(sig, i + 1);
    if (c === "(" || c === "{") {
        let depth = 0;
        for (let j = i; j < sig.length; j++) {
            if (sig[j] === "(" || sig[j] === "{") depth++;
            else if ((sig[j] === ")" || sig[j] === "}") && --depth === 0) return j + 1;
        }
        throw new Error(`bad signature ${sig}`);
    }
    if (!(c in ALIGN)) throw new Error(`unsupported type ${c} in ${sig}`);
    return i + 1;
}

class Writer {
    constructor() { this.buf = Buffer.alloc(256); this.len = 0; }
    grow(n) {
        if (this.len + n <= this.buf.length) return;
        const b = Buffer.alloc(Math.max(this.buf.length * 2, this.len + n));
        this.buf.copy(b, 0, 0, this.len);
        this.buf = b;
    }
    align(n) { const pad = (n - (this.len % n)) % n; this.grow(pad); this.buf.fill(0, this.len, this.len + pad); this.len += pad; }
    u8(v) { this.grow(1); this.buf.writeUInt8(v, this.len); this.len += 1; }
    u32(v) { this.align(4); this.grow(4); this.buf.writeUInt32LE(v >>> 0, this.len); this.len += 4; }
    bytes(b) { this.grow(b.length); b.copy(this.buf, this.len); this.len += b.length; }
    /** Writes `value` as the single complete type `t`. A variant is [signature, value]; a{..} may be an object. */
    write(t, value) {
        const c = t[0];
        switch (c) {
            case "y": return this.u8(value);
            case "b": return this.u32(value ? 1 : 0);
            case "n": case "q": { this.align(2); this.grow(2); c === "n" ? this.buf.writeInt16LE(value, this.len) : this.buf.writeUInt16LE(value, this.len); this.len += 2; return; }
            case "i": { this.align(4); this.grow(4); this.buf.writeInt32LE(value, this.len); this.len += 4; return; }
            case "u": case "h": return this.u32(value);
            case "x": case "t": { this.align(8); this.grow(8); c === "x" ? this.buf.writeBigInt64LE(BigInt(value), this.len) : this.buf.writeBigUInt64LE(BigInt(value), this.len); this.len += 8; return; }
            case "d": { this.align(8); this.grow(8); this.buf.writeDoubleLE(value, this.len); this.len += 8; return; }
            case "s": case "o": { const b = Buffer.from(String(value)); this.u32(b.length); this.bytes(b); this.u8(0); return; }
            case "g": { const b = Buffer.from(String(value)); this.u8(b.length); this.bytes(b); this.u8(0); return; }
            case "v": { const [sig, v] = value; this.write("g", sig); this.write(sig, v); return; }
            case "(": { this.align(8); splitSignature(t.slice(1, -1)).forEach((s, k) => this.write(s, value[k])); return; }
            case "a": {
                const elem = t.slice(1);
                const items = elem[0] === "{" && !Array.isArray(value) ? Object.entries(value) : value;
                this.u32(0);
                const lenAt = this.len - 4;
                this.align(ALIGN[elem[0]]);
                const start = this.len;
                for (const item of items) {
                    if (elem[0] === "{") { this.align(8); const [k, v] = splitSignature(elem.slice(1, -1)); this.write(k, item[0]); this.write(v, item[1]); }
                    else this.write(elem, item);
                }
                this.buf.writeUInt32LE(this.len - start, lenAt);
                return;
            }
        }
        throw new Error(`can't write type ${t}`);
    }
}

class Reader {
    constructor(buf, le, pos = 0, base = 0) { this.buf = buf; this.le = le; this.pos = pos; this.base = base; }
    align(n) { this.pos += (n - ((this.pos - this.base) % n)) % n; }
    u32() { this.align(4); const v = this.le ? this.buf.readUInt32LE(this.pos) : this.buf.readUInt32BE(this.pos); this.pos += 4; return v; }
    /** Reads one complete type; variants become their value, a{..} an object, structs arrays */
    read(t) {
        const c = t[0], b = this.buf, le = this.le;
        switch (c) {
            case "y": return b.readUInt8(this.pos++);
            case "b": return this.u32() !== 0;
            case "n": { this.align(2); const v = le ? b.readInt16LE(this.pos) : b.readInt16BE(this.pos); this.pos += 2; return v; }
            case "q": { this.align(2); const v = le ? b.readUInt16LE(this.pos) : b.readUInt16BE(this.pos); this.pos += 2; return v; }
            case "i": { this.align(4); const v = le ? b.readInt32LE(this.pos) : b.readInt32BE(this.pos); this.pos += 4; return v; }
            case "u": case "h": return this.u32();
            case "x": case "t": {
                this.align(8);
                const v = c === "x" ? (le ? b.readBigInt64LE(this.pos) : b.readBigInt64BE(this.pos)) : (le ? b.readBigUInt64LE(this.pos) : b.readBigUInt64BE(this.pos));
                this.pos += 8;
                return Number(v);
            }
            case "d": { this.align(8); const v = le ? b.readDoubleLE(this.pos) : b.readDoubleBE(this.pos); this.pos += 8; return v; }
            case "s": case "o": { const n = this.u32(); const v = b.toString("utf8", this.pos, this.pos + n); this.pos += n + 1; return v; }
            case "g": { const n = b.readUInt8(this.pos++); const v = b.toString("utf8", this.pos, this.pos + n); this.pos += n + 1; return v; }
            case "v": return this.read(this.read("g"));
            case "(": { this.align(8); return splitSignature(t.slice(1, -1)).map(s => this.read(s)); }
            case "a": {
                const elem = t.slice(1);
                const n = this.u32();
                this.align(ALIGN[elem[0]]);
                const end = this.pos + n;
                if (elem[0] === "{") {
                    const [k, v] = splitSignature(elem.slice(1, -1));
                    const out = {};
                    while (this.pos < end) { this.align(8); const key = this.read(k); out[key] = this.read(v); }
                    return out;
                }
                const out = [];
                while (this.pos < end) out.push(this.read(elem));
                return out;
            }
        }
        throw new Error(`can't read type ${t}`);
    }
}

const FIELDS = { path: [1, "o"], interface: [2, "s"], member: [3, "s"], errorName: [4, "s"], replySerial: [5, "u"], destination: [6, "s"], sender: [7, "s"], signature: [8, "g"] };
const FIELD_NAMES = Object.fromEntries(Object.entries(FIELDS).map(([name, [code]]) => [code, name]));
const TYPES = { call: 1, return: 2, error: 3, signal: 4 };

/** One D-Bus message as bytes */
function encodeMessage({ type, serial, flags = 0, signature = "", body = [], ...fields }) {
    const bodyW = new Writer();
    splitSignature(signature).forEach((t, k) => bodyW.write(t, body[k]));
    const w = new Writer();
    w.u8(0x6c); w.u8(TYPES[type]); w.u8(flags); w.u8(1);
    w.u32(bodyW.len); w.u32(serial);
    const headerFields = Object.entries({ ...fields, ...(signature ? { signature } : {}) })
        .filter(([k, v]) => FIELDS[k] && v !== undefined)
        .map(([k, v]) => [FIELDS[k][0], [FIELDS[k][1], v]]);
    w.write("a(yv)", headerFields);
    w.align(8);
    w.bytes(bodyW.buf.subarray(0, bodyW.len));
    return w.buf.subarray(0, w.len);
}

/** Bytes needed for the message at the start of `buf`, or 0 if its fixed header isn't there yet */
function messageLength(buf) {
    if (buf.length < 16) return 0;
    const le = buf[0] === 0x6c;
    const body = le ? buf.readUInt32LE(4) : buf.readUInt32BE(4);
    const fields = le ? buf.readUInt32LE(12) : buf.readUInt32BE(12);
    return 16 + fields + ((8 - (fields % 8)) % 8) + body;
}

function decodeMessage(buf) {
    const le = buf[0] === 0x6c;
    const r = new Reader(buf, le, 12);
    const type = Object.keys(TYPES).find(k => TYPES[k] === buf[1]);
    const msg = { type, serial: le ? buf.readUInt32LE(8) : buf.readUInt32BE(8) };
    for (const [code, value] of r.read("a(yv)")) if (FIELD_NAMES[code]) msg[FIELD_NAMES[code]] = value;
    r.align(8);
    const body = new Reader(buf, le, r.pos, r.pos);
    msg.body = msg.signature ? splitSignature(msg.signature).map(t => body.read(t)) : [];
    return msg;
}

/** Where the session bus is, as options for net.createConnection */
function busPath(address = process.env.DBUS_SESSION_BUS_ADDRESS) {
    for (const entry of (address || "").split(";")) {
        if (!entry.startsWith("unix:")) continue;
        const kv = Object.fromEntries(entry.slice(5).split(",").map(p => p.split("=").map(decodeURIComponent)));
        if (kv.path) return kv.path;
        if (kv.abstract) return "\0" + kv.abstract;
    }
    return process.env.XDG_RUNTIME_DIR ? `${process.env.XDG_RUNTIME_DIR}/bus` : null;
}

/** A connection to the session bus: call(), and on("signal") */
function sessionBus() {
    return new Promise((resolve, reject) => {
        const where = busPath();
        if (!where) return reject(new Error("no D-Bus session bus"));
        const sock = net.createConnection(where);
        const handlers = new Set();
        const pending = new Map();
        let serial = 1, buf = Buffer.alloc(0), authed = false, closed = false;
        const bus = {
            name: "",
            onSignal: fn => (handlers.add(fn), () => handlers.delete(fn)),
            call(destination, path, iface, member, signature = "", body = []) {
                return new Promise((res, rej) => {
                    if (closed) return rej(new Error("D-Bus connection closed"));
                    const s = serial++;
                    pending.set(s, { res, rej });
                    sock.write(encodeMessage({ type: "call", serial: s, destination, path, interface: iface, member, signature, body }));
                });
            },
            close: () => sock.end(),
            closed: () => closed,
        };
        const fail = err => {
            closed = true;
            for (const p of pending.values()) p.rej(err);
            pending.clear();
            reject(err);
        };
        sock.on("error", fail);
        sock.on("close", () => fail(new Error("D-Bus connection closed")));
        sock.on("connect", () => {
            const uid = Buffer.from(String(process.getuid())).toString("hex");
            sock.write(Buffer.concat([Buffer.from([0]), Buffer.from(`AUTH EXTERNAL ${uid}\r\n`)]));
        });
        sock.on("data", async chunk => {
            buf = Buffer.concat([buf, chunk]);
            if (!authed) {
                const end = buf.indexOf("\r\n");
                if (end < 0) return;
                const line = buf.toString("utf8", 0, end);
                buf = buf.subarray(end + 2);
                if (!line.startsWith("OK ")) return fail(new Error(`D-Bus authentication failed: ${line}`)), sock.destroy();
                authed = true;
                sock.write("BEGIN\r\n");
                bus.call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "Hello")
                    .then(([name]) => { bus.name = name; resolve(bus); }, fail);
            }
            for (let n; (n = messageLength(buf)) && buf.length >= n;) {
                const raw = buf.subarray(0, n);
                buf = buf.subarray(n);
                let msg;
                try { msg = decodeMessage(raw); } catch { continue; }
                if (msg.type === "signal") handlers.forEach(fn => fn(msg));
                else if ((msg.type === "return" || msg.type === "error") && pending.has(msg.replySerial)) {
                    const p = pending.get(msg.replySerial);
                    pending.delete(msg.replySerial);
                    msg.type === "return" ? p.res(msg.body) : p.rej(new Error(`${msg.errorName}: ${msg.body[0] ?? ""}`));
                }
            }
        });
    });
}

// --- the GlobalShortcuts portal ---

const PORTAL = "org.freedesktop.portal.Desktop";
const DESKTOP = "/org/freedesktop/portal/desktop";
const SHORTCUTS = "org.freedesktop.portal.GlobalShortcuts";

// Medal's key names → the portal's (xkb key names, modifiers as in the XDG shortcuts spec)
const XDG_KEYS = {
    CTRL: "CTRL", CONTROL: "CTRL", ALT: "ALT", SHIFT: "SHIFT", WIN: "LOGO", META: "LOGO", SUPER: "LOGO",
    ESC: "Escape", ESCAPE: "Escape", ENTER: "Return", RETURN: "Return", SPACE: "space", TAB: "Tab",
    BACKSPACE: "BackSpace", DELETE: "Delete", DEL: "Delete", INSERT: "Insert", INS: "Insert", HOME: "Home",
    END: "End", PAGEUP: "Page_Up", PAGEDOWN: "Page_Down", UP: "Up", DOWN: "Down", LEFT: "Left", RIGHT: "Right",
    PRINTSCREEN: "Print",
};
const XDG_MODIFIERS = new Set(["CTRL", "ALT", "SHIFT", "LOGO"]);

/** Medal's "CTRL + SHIFT + F8" as the portal's "CTRL+SHIFT+F8"; null for keys it can't name */
function xdgTrigger(inputs) {
    const parts = String(inputs).split("+").map(p => p.trim().toUpperCase().replace(/\s+/g, "")).filter(Boolean);
    const out = [];
    for (const p of parts) {
        if (XDG_KEYS[p]) out.push(XDG_KEYS[p]);
        else if (/^F([1-9]|1\d|2[0-4])$/.test(p) || /^[0-9]$/.test(p)) out.push(p);
        else if (/^[A-Z]$/.test(p)) out.push(p.toLowerCase());
        else if (/^NUM(PAD)?\d$/.test(p)) out.push("KP_" + p.slice(-1));
        else return null;
    }
    const key = out.filter(k => !XDG_MODIFIERS.has(k));
    return key.length === 1 ? [...out.filter(k => XDG_MODIFIERS.has(k)), key[0]].join("+") : null;
}

/** A shortcut id with the keys in it, so other keys make another shortcut: "clip-30-CTRL_F8" */
function shortcutId(name, inputs) {
    return `${name}-${String(inputs).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`;
}

/**
 * Global shortcuts through the portal. bind([{ id, description, trigger }]) replaces them all (an empty list lets
 * go of the keys); `onActivated(id)` is called when one is pressed. Rejects if there's no portal.
 */
async function globalShortcuts({ onActivated, log = () => {} }) {
    const bus = await sessionBus();
    const [version] = await bus.call(PORTAL, DESKTOP, "org.freedesktop.DBus.Properties", "Get", "ss", [SHORTCUTS, "version"]);
    const sender = bus.name.slice(1).replace(/\./g, "_");
    await bus.call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "AddMatch", "s",
        [`type='signal',sender='${PORTAL}',interface='org.freedesktop.portal.Request',member='Response'`]);
    await bus.call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "AddMatch", "s",
        [`type='signal',sender='${PORTAL}',interface='${SHORTCUTS}',member='Activated'`]);

    let session = null, ids = new Set();
    bus.onSignal(msg => {
        if (msg.interface === SHORTCUTS && msg.member === "Activated" && msg.body[0] === session && ids.has(msg.body[1]))
            onActivated(msg.body[1]);
    });

    /** Calls a portal method that answers with a Request's Response signal */
    async function request(member, signature, body) {
        const token = "medal" + randomBytes(6).toString("hex");
        const path = `${DESKTOP}/request/${sender}/${token}`;
        const options = body[body.length - 1];
        options.handle_token = ["s", token];
        let off;
        const response = new Promise((resolve, reject) => {
            off = bus.onSignal(msg => {
                if (msg.path !== path || msg.member !== "Response") return;
                off();
                const [code, results] = msg.body;
                code === 0 ? resolve(results) : reject(new Error(code === 1 ? "cancelled" : `${member} failed`));
            });
        });
        try { await bus.call(PORTAL, DESKTOP, SHORTCUTS, member, signature, body); } catch (e) { off(); throw e; }
        return response;
    }

    async function closeSession() {
        const s = session;
        session = null;
        ids = new Set();
        if (s && !bus.closed()) await bus.call(PORTAL, s, "org.freedesktop.portal.Session", "Close").catch(() => {});
    }

    let queue = Promise.resolve();
    /** `component`: the app's name in KDE Plasma, whose other (older) shortcuts are forgotten first */
    function bind(shortcuts, { component } = {}) {
        queue = queue.then(async () => {
            await closeSession();
            if (!shortcuts.length) return [];
            if (component) await forgetOthers(component, shortcuts.map(s => s.id));
            const created = await request("CreateSession", "a{sv}",
                [{ session_handle_token: ["s", "medal" + randomBytes(6).toString("hex")] }]);
            session = created.session_handle;
            const bound = await request("BindShortcuts", "oa(sa{sv})sa{sv}", [session,
                shortcuts.map(s => [s.id, { description: ["s", s.description], ...(s.trigger ? { preferred_trigger: ["s", s.trigger] } : {}) }]),
                "", {}]);
            const list = (bound.shortcuts ?? []).map(([id, info]) => ({ id, trigger: info.trigger_description ?? "" }));
            ids = new Set(list.map(s => s.id));
            return list;
        });
        const result = queue;
        queue = queue.catch(e => log(`portal: ${e.message}`));
        return result;
    }

    /** KDE Plasma keeps every shortcut it was given; forgets this app's ones not in `keep` (and their keys) */
    async function forgetOthers(component, keep) {
        try {
            const [names] = await bus.call("org.kde.kglobalaccel", `/component/${component}`, "org.kde.kglobalaccel.Component", "shortcutNames");
            for (const name of names) if (!keep.includes(name))
                await bus.call("org.kde.kglobalaccel", "/kglobalaccel", "org.kde.KGlobalAccel", "unregister", "ss", [component, name]);
        } catch {} // not Plasma, or nothing there
    }

    return { version, bind, close: async () => { await closeSession(); bus.close(); } };
}

module.exports = { encodeMessage, decodeMessage, messageLength, busPath, splitSignature, xdgTrigger, shortcutId, globalShortcuts, sessionBus };
