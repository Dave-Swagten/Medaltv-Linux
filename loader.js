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
