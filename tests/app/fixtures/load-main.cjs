// Loads the real entry of the app with an Electron that does nothing, and prints what it registered.
const Module = require("node:module"), path = require("node:path"), os = require("node:os"), fs = require("node:fs");
const handled = [], events = [], exits = [], boxes = []; let ready = null;
const anything = (name) => new Proxy(function () {}, { get: (t, k) => k === "then" ? undefined : k === Symbol.toPrimitive ? () => name : k === Symbol.iterator ? function* () {} : t[k] ?? (t[k] = anything(name + "." + String(k))), set: (t, k, v) => { t[k] = v; return true; }, apply: () => anything(name + "()"), construct: () => anything("new " + name) });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-load-"));
process.env.KEI_PROFILE_DIR = dir; process.env.KEI_HOST_CONNECTION = path.join(dir, "none.json");
const electron = {
    app: Object.assign(anything("app"), { getPath: () => dir, whenReady: () => ({ then: f => { ready = f; return { catch() {} }; } }), on: (n) => events.push(n), exit: c => exits.push(c), quit() {}, requestSingleInstanceLock: () => true, isPackaged: false }),
    ipcMain: { handle: (c) => handled.push(c), on: (c) => handled.push("on:" + c) },
    dialog: { showErrorBox: (...a) => boxes.push(a) }, safeStorage: { isEncryptionAvailable: () => false },
};
const load = Module._load;
Module._load = function (name, ...rest) { return name === "electron" ? new Proxy(electron, { get: (t, k) => t[k] ?? (t[k] = anything(String(k))) }) : load.call(this, name, ...rest); };
const app = path.resolve(process.argv[2]);
const errors = [];
process.on("uncaughtException", e => errors.push(String(e.stack))); process.on("unhandledRejection", e => errors.push(String(e?.stack ?? e)));
require(path.join(app, JSON.parse(fs.readFileSync(path.join(app, "package.json"))).main));
Promise.resolve().then(() => ready?.()).catch(e => errors.push(String(e?.stack ?? e)));
setTimeout(() => { fs.writeSync(1, JSON.stringify({ handled, events, exits, boxes, ready: Boolean(ready), errors })); process.exit(0); }, 700);
