// Loads Kei Studio's real entry with an Electron that does nothing, and prints what it registered.
const Module = require("node:module"), path = require("node:path"), os = require("node:os"), fs = require("node:fs");
const handled = [], errors = [], fns = new Map(), sent = []; let ready = null, windows = 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-studio-"));
process.env.KEI_PROFILE_DIR = dir;
class BrowserWindow {
    constructor() { windows++; this.webContents = { setWindowOpenHandler() {}, on() {}, send: (channel, value) => sent.push(channel) }; }
    once() {} on() {} loadFile() {} isDestroyed() { return false; } isMinimized() { return false; } focus() {}
    static fromWebContents() { return null; }
}
const electron = {
    app: { getPath: () => dir, setPath() {}, setName() {}, whenReady: () => ({ then: f => { ready = f; return { catch() {} }; } }), on() {}, quit() {}, requestSingleInstanceLock: () => true },
    ipcMain: { handle: (c, fn) => { handled.push(c); fns.set(c, fn); } }, dialog: {}, shell: {}, BrowserWindow,
};
// KEI_FORK=1: Electron's utilityProcess, played by a Node child process (the core tells its parent through process.send).
if (process.env.KEI_FORK) electron.utilityProcess = { fork: (file, args) => {
    const child = require("node:child_process").fork(file, args, { stdio: "ignore" });
    process.on("exit", () => child.kill());
    return { on: (event, fn) => child.on(event, fn), kill: () => child.kill() };
} };
const load = Module._load;
Module._load = function (name, ...rest) { return name === "electron" ? electron : load.call(this, name, ...rest); };
process.on("uncaughtException", e => errors.push(String(e.stack))); process.on("unhandledRejection", e => errors.push(String(e?.stack ?? e)));
require(path.resolve(process.argv[2]));
Promise.resolve().then(() => ready?.()).catch(e => errors.push(String(e?.stack ?? e)));
// KEI_CALLS='[["channel", ...args], …]': calls the page would make, answered by the real handlers, in order.
const { pathToFileURL } = require("node:url");
const event = { senderFrame: { parent: null, url: pathToFileURL(path.join(path.dirname(path.resolve(process.argv[2])), "index.html")).href + "?tool=render" }, sender: {} };
const calls = JSON.parse(process.env.KEI_CALLS || "[]"), results = [];
setTimeout(async () => {
    for (const [channel, ...args] of calls) { try { results.push(await fns.get(channel)(event, ...args)); } catch (e) { results.push({ thrown: String(e) }); } await new Promise(r => setTimeout(r, 150)); }
    const user = path.join(dir, "content", "user"), files = {};
    try { for (const f of fs.readdirSync(user)) files[f] = JSON.parse(fs.readFileSync(path.join(user, f), "utf8")); } catch { /* none */ }
    let lock = null; try { lock = JSON.parse(fs.readFileSync(path.join(dir, "studio", "project", ".kei", "core.lock"), "utf8")); } catch { /* none */ }
    fs.writeSync(1, JSON.stringify({ handled, ready: Boolean(ready), windows, errors, results, files, sent, corePid: lock?.pid ?? null, pid: process.pid }));
    process.exit(0);
}, calls.length ? 1500 : 500);
