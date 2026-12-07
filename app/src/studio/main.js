"use strict";
// Kei Studio: the creator's app beside Kei Desktop (docs/sdk/STUDIO.md). One app, one window per tool (Render now;
// Model and Scene next). It works without Kei running, on the same parts and the same works/looks/fits files, so what is
// saved here is in Kei at once (or at its next start). It never talks to the AI host, plugins or keys.
const electron = require("electron");
const { app, BrowserWindow, dialog, ipcMain, shell } = electron;
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { ContentLibrary } = require("../main/content-library");
const { contentHandlers } = require("../main/content-service");
const { CharacterAssets } = require("../main/character-assets");
const { Workshop } = require("../main/workshop");
const { connect } = require("../core/rpc");
const { readLock, alive } = require("../core/project");
const { Mocap } = require("../main/mocap");
const localeStore = require("../shared/locale-store");

const APP_ROOT = path.resolve(__dirname, "..", "..");
const ROOT = path.resolve(APP_ROOT, "..");
const PAGE = path.join(__dirname, "index.html");
const CAPTURE_PAGE = path.join(__dirname, "capture.html");
// --headless: no window, only drawing for agents (kei-studio-mcp starts Studio so when nothing else can draw).
const HEADLESS = process.argv.includes("--headless");
const TOOLS = ["home", "render", "model", "scene", "agent"];
const TITLES = { home: "Kei Studio", render: "Kei Render", model: "Kei Model", scene: "Kei Scene", agent: "Kei Agent" };

// Kei's own folder (its parts and the user's works); Studio's browser profile beside it, never Kei's (that one is locked
// while Kei runs).
const profile = path.resolve(process.env.KEI_PROFILE_DIR || path.join(app.getPath("appData"), "kei-desktop-shell"));
app.setPath("userData", path.join(profile, "studio"));
app.setName("Kei Studio");

const argTool = argv => { const a = argv.find(x => x.startsWith("--tool=")); const t = a ? a.slice(7) : "home"; return TOOLS.includes(t) ? t : "home"; };
const windows = new Map();       // tool -> BrowserWindow

function open(tool) {
    const have = windows.get(tool);
    if (have && !have.isDestroyed()) { if (have.isMinimized()) have.restore(); have.focus(); return have; }
    const win = new BrowserWindow({
        width: 1360, height: 820, minWidth: 1000, minHeight: 620, title: TITLES[tool], backgroundColor: "#f4f3ef", show: false, autoHideMenuBar: true,
        icon: path.join(APP_ROOT, "assets", "icons", `kei-${tool === "home" ? "studio" : tool}.${process.platform === "win32" ? "ico" : "png"}`),
        webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
    });
    windows.set(tool, win);
    win.once("ready-to-show", () => win.show());
    win.on("closed", () => windows.delete(tool));
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.loadFile(PAGE, { query: { tool } });
    return win;
}

// Only the Studio page itself may call (no frames, no other page).
function trusted(event) {
    const frame = event.senderFrame;
    if (!frame || frame.parent) return false;
    try { const u = new URL(frame.url); u.search = ""; u.hash = ""; return u.href === pathToFileURL(PAGE).href || u.href === pathToFileURL(CAPTURE_PAGE).href; } catch { return false; }
}
function handle(channel, fn) {
    ipcMain.handle(channel, async (event, ...args) => {
        if (!trusted(event)) return { ok: false, error: { code: "forbidden" } };
        try { return await fn({ event, win: BrowserWindow.fromWebContents(event.sender) }, ...args); } catch (error) {
            return { ok: false, error: { code: error.code || "internal_error", message: error.code ? (typeof error.detail === "string" ? error.detail.slice(0, 200) : undefined) : String(error.message || error) } };
        }
    });
}
function broadcast(channel, value) { for (const w of windows.values()) if (!w.isDestroyed()) w.webContents.send(channel, value); }

// The sample parts that come with Kei (samples/content): a first work in one click.
const SAMPLES = path.join(ROOT, "samples", "content");
function samples(content) {
    let dirs = [];
    try { dirs = fs.readdirSync(SAMPLES, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; }
    const out = [];
    for (const name of dirs) { try { const m = JSON.parse(fs.readFileSync(path.join(SAMPLES, name, "kei-content.json"), "utf8")); out.push({ folder: name, id: m.id, title: m.title, scenes: (m.scenes ?? []).map(x => ({ id: String(x.id).includes("/") ? x.id : `${m.id}/${x.id}`, title: x.title })), installed: content.list().items.some(i => i.id === m.id) }); } catch { /* not a part */ } }
    return out;
}
// ---- Kei Studio's core (docs/sdk/STUDIO-CORE.md): the one holder of the project. Studio joins the core that already has
// the project (one started by the CLI), or starts it as a utility process; where that is not possible (a stub Electron),
// in this process. Works, looks, fits and room places go through it; it keeps Kei Desktop's files in step.
const CORE = path.join(__dirname, "..", "core", "server.js");
function coreOptions(builtins) {
    return { project: path.resolve(process.env.KEI_STUDIO_PROJECT || path.join(profile, "studio", "project")),
        keiUser: path.join(profile, "content", "user"), content: path.join(profile, "content"), workshop: path.join(profile, "studio"), builtins };
}
async function startCore(options) {
    const join = owner => connect(owner.pipe, owner.token, { role: "studio", name: "studio" });
    // A core that has the project but is not listening yet (just started) is given a few seconds.
    for (let i = 0; i < 6; i++) {
        const held = readLock(options.project);
        if (!held || !alive(held.pid)) break;
        try { return await join(held); } catch { await new Promise(r => setTimeout(r, 500)); }
    }
    if (typeof electron.utilityProcess?.fork === "function") {
        try {
            const child = electron.utilityProcess.fork(CORE, ["--project", options.project, "--kei-user", options.keiUser, "--content", options.content, "--workshop", options.workshop, "--builtins", JSON.stringify(options.builtins)],
                { serviceName: "Kei Studio Core", stdio: "ignore" });
            const msg = await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error("core_timeout")), 20000);
                child.on("message", m => { clearTimeout(timer); resolve(m); });
                child.on("exit", code => { clearTimeout(timer); reject(new Error(`core_exit_${code}`)); });
            });
            if (msg?.type === "ready" || msg?.type === "owned") return await join(msg);
            throw Object.assign(new Error(msg?.message || "core_failed"), { code: msg?.code });
        } catch (error) { if (error.code && !/^core_/.test(error.message)) throw error; /* fall back to this process */ }
    }
    const started = await require(CORE).start(options);
    if (started.owner) return join(started.owner);
    app.on("will-quit", () => started.stop());
    return join(started);
}

// Kei Desktop runs when its launcher's lock names a live process.
function keiRunning() {
    try { const pid = JSON.parse(fs.readFileSync(path.join(profile, "launch.lock"), "utf8")).pid; process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}

// ---- drawing for agents (render.capture): one unseen window per job, one job at a time
const captures = new Map();     // webContents id → { res }
let captureQueue = Promise.resolve();
function captureWork(job) {
    const run = async () => {
        const win = new BrowserWindow({ show: false, width: job.width, height: job.height, useContentSize: true, backgroundColor: "#000000",
            webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false } });
        win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        win.webContents.on("will-navigate", event => event.preventDefault());
        const id = win.webContents.id;
        try {
            const result = await new Promise((res, rej) => {
                captures.set(id, { res });
                setTimeout(() => rej(Object.assign(new Error("render_timeout"), { code: "render_timeout" })), 100000);
                win.webContents.on("render-process-gone", () => rej(Object.assign(new Error("render_failed"), { code: "render_failed" })));
                win.loadFile(CAPTURE_PAGE, { query: { job: JSON.stringify(job) } }).catch(rej);
            });
            if (result?.error) throw Object.assign(new Error(result.error.message || result.error.code), { code: result.error.code, detail: result.error.message });
            return result;
        } finally { captures.delete(id); if (!win.isDestroyed()) win.destroy(); }
    };
    const next = captureQueue.then(run, run);
    captureQueue = next.catch(() => {});
    return next;
}

if (!app.requestSingleInstanceLock({ tool: argTool(process.argv), headless: HEADLESS })) app.quit();
else {
    // A second start opens (or brings forward) a window; an unseen one for drawing is not needed when this app runs.
    app.on("second-instance", (_e, argv, _cwd, data) => { if (data?.headless || argv.includes("--headless")) return; open(TOOLS.includes(data?.tool) ? data.tool : argTool(argv)); });
    app.whenReady().then(() => {
        const content = new ContentLibrary(path.join(profile, "content"), () => {}, value => broadcast("kei:content:changed", value),
            (() => { const b = path.join(APP_ROOT, "assets", "content"); try { return fs.readdirSync(b, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(b, d.name)); } catch { return []; } })());
        content.watchIndex();
        // The user's works, looks and fits come from the core (no file of Kei's is written here).
        for (const [channel, fn] of Object.entries(contentHandlers({ content, store: null, dialog, windowOf: ({ win }) => win, broadcast }))) if (!channel.startsWith("kei:user:")) handle(channel, fn);
        const builtinDirs = (() => { const b = path.join(APP_ROOT, "assets", "content"); try { return fs.readdirSync(b, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(b, d.name)); } catch { return []; } })();
        let core = null, coreStart = null;
        const ensureCore = () => coreStart ??= startCore(coreOptions(builtinDirs)).then(c => {
            core = c;
            c.on("user.changed", value => broadcast("kei:user:changed", value));
            c.on("history.changed", change => {
                void c.call("history.state").then(state => broadcast("kei:studio:history", state), () => {});
                // What an agent or a command did is shown at Studio's screens, with a way to take it back.
                if (/^(agent|cli):/.test(change?.actor ?? "")) broadcast("kei:studio:activity", change);
            });
            c.provide({ "render.capture": job => captureWork(job) }).catch(() => {});
            c.on("agent.event", value => broadcast("kei:studio:agent-event", value));
            c.on("workflow.changed", value => broadcast("kei:studio:workflow", value));
            c.on("proposals.changed", value => broadcast("kei:studio:proposals", value));
            c.on("close", () => { core = null; coreStart = null; if (HEADLESS && !windows.size) app.quit(); });
            return c;
        }, error => { coreStart = null; throw error; });
        const call = async (method, params) => (await ensureCore()).call(method, params);
        void ensureCore().catch(() => {});
        handle("kei:user:get", async (_ctx, name) => { const r = await call("user.get", { name: String(name) }); return { ok: true, value: r.value, version: r.version }; });
        handle("kei:user:set", async (_ctx, name, value, base) => {
            if (typeof name !== "string") return { ok: false, error: { code: "invalid_request" } };
            const r = await call("user.write", { name, value, base: Number.isInteger(base) ? base : undefined });
            return { ok: true, version: r.version, ...(r.value !== undefined ? { value: r.value } : {}) };
        });
        // Undo and redo of what was done at Studio's screens (all its windows share one history).
        handle("kei:studio:history", async () => ({ ok: true, value: await call("history.state") }));
        // Undo of Studio's own last step, or (actor given) of an agent's or a command's last step.
        handle("kei:studio:undo", async (_ctx, actor) => ({ ok: true, value: await call("history.undo", typeof actor === "string" && /^(agent|cli):/.test(actor) ? { actor } : {}) }));
        // ---- Blender round trip (docs/sdk/STUDIO-POSE.md): one's own room or character opened in Blender; each save there
        // writes the part again, and the watched parts folder shows it at once.
        handle("kei:studio:blender-open", async (_ctx, ref) => {
            const raw = (() => { try { return content.rawManifest("me.workshop"); } catch { return null; } })();
            const local = String(ref).replace(/^me\.workshop\//, "");
            const part = ["scenes", "characters"].flatMap(k => raw?.[k] ?? []).find(x => x.id === ref || x.id === local);
            if (!part) return { ok: false, error: { code: "not_own_part", message: "自分のパーツ（読み込んだ部屋・キャラクター）だけ Blender で開けます" } };
            const blender = mocap.blender();
            if (!blender) return { ok: false, error: { code: "blender_missing", message: "Blender の場所を指定してください（Model の「動画からモーション」で選べます）" } };
            const file = path.join(workshop.dir, part.file), blend = path.join(workshop.dir, "blender", `${path.basename(part.file, path.extname(part.file))}.blend`);
            const bridge = path.join(ROOT, "sdk", "blender", "kei_bridge.py");
            const args = fs.existsSync(blend) ? [blend, "--python", bridge, "--", "--live", file] : ["--python", bridge, "--", "--import", file, "--live", file, "--blend", blend];
            const child = spawn(blender, args, { detached: true, stdio: "ignore", windowsHide: false });
            child.on("error", () => {});
            child.unref();
            return { ok: true, value: { blend, file } };
        });
        // ---- Kei Agent (docs/sdk/STUDIO-AGENT.md): the agent and workflows run in the core; the API key lives here, kept
        // by the operating system (safeStorage), and is handed to the core only for a run.
        const keysFile = path.join(profile, "studio", "keys.json");
        const readKeys = () => { try { return JSON.parse(fs.readFileSync(keysFile, "utf8")); } catch { return {}; } };
        const keyOf = provider => { const k = readKeys()[provider]; if (!k) return undefined; try { return electron.safeStorage.decryptString(Buffer.from(k, "base64")); } catch { return undefined; } };
        handle("kei:studio:agent-key", async (_ctx, provider, key) => {
            // A key is kept for a profile ("profile:<id>") or, as before, for a kind of AI ("openai").
            if (typeof provider !== "string" || !/^(profile:[a-z0-9][a-z0-9-]{0,31}|[a-z]{2,20})$/.test(provider)) return { ok: false, error: { code: "invalid_request" } };
            if (key === undefined) return { ok: true, value: { set: Boolean(readKeys()[provider]) } };
            const keys = readKeys();
            if (!key) delete keys[provider];
            else {
                if (!electron.safeStorage?.isEncryptionAvailable?.()) return { ok: false, error: { code: "no_safe_storage", message: "この PC では鍵を安全に保存できません" } };
                keys[provider] = electron.safeStorage.encryptString(String(key).trim()).toString("base64");
            }
            fs.mkdirSync(path.dirname(keysFile), { recursive: true });
            fs.writeFileSync(keysFile, JSON.stringify(keys));
            return { ok: true, value: { set: Boolean(keys[provider]) } };
        });
        const AGENT_CALLS = new Set(["agent.settings", "agent.configure", "agent.permissions", "agent.models", "agent.tools", "agent.start", "agent.test", "agent.answer", "agent.stop", "agent.get", "agent.list", "agent.conversation", "agent.delete", "workflow.templates", "workflow.list", "workflow.get",
            "workflow.start", "workflow.run", "workflow.manual", "workflow.complete", "workflow.approve", "workflow.redo", "workflow.skip", "inbox.list", "inbox.import"]);
        handle("kei:studio:agent", async (_ctx, method, params) => {
            if (!AGENT_CALLS.has(method)) return { ok: false, error: { code: "forbidden" } };
            const p = params && typeof params === "object" ? { ...params } : {};
            if (method === "agent.start" || method === "workflow.run" || method === "agent.test" || method === "agent.models") {
                // The profile's own key, else the key of its kind of AI (kept that way before profiles).
                const all = await call("agent.settings"), id = typeof p.profile === "string" ? p.profile : all.active;
                const one = all.profiles?.find(x => x.id === id) ?? all.agent ?? {}, provider = p.settings?.provider ?? one.provider;
                // A key typed but not saved yet (to list the models before saving) is used as it is.
                const typed = typeof p.settings?.apiKey === "string" && p.settings.apiKey.trim() ? p.settings.apiKey.trim() : null;
                p.settings = { ...(p.settings ?? {}), apiKey: typed ?? keyOf(`profile:${one.id}`) ?? keyOf(provider) };
            }
            return { ok: true, value: await call(method, p) };
        });
        // ---- marks (docs/sdk/STUDIO-MARKS.md): pins with a comment on a part, put by a person at Model, Scene or Render,
        // and handed to Kei Agent. What Kei Agent is asked waits here until its window takes it (it may be opening).
        const MARK_CALLS = new Set(["mark.list", "mark.get", "mark.add", "mark.update", "mark.remove", "mark.prompt"]);
        handle("kei:studio:marks", async (_ctx, method, params) => {
            if (!MARK_CALLS.has(method)) return { ok: false, error: { code: "forbidden" } };
            return { ok: true, value: await call(method, params && typeof params === "object" ? params : {}) };
        });
        let marksAsk = null;
        handle("kei:studio:marks-ask", async (_ctx, ids) => {
            const p = await call("mark.prompt", { ids: Array.isArray(ids) ? ids.slice(0, 50).map(String) : [] });
            marksAsk = { ...p, at: Date.now() };
            const had = windows.has("agent");
            open("agent");
            if (had) broadcast("kei:studio:agent-ask", { waiting: true });
            return { ok: true, value: { ids: p.ids } };
        });
        handle("kei:studio:agent-take-ask", async () => { const p = marksAsk && Date.now() - marksAsk.at < 10 * 60 * 1000 ? marksAsk : null; marksAsk = null; return { ok: true, value: p }; });
        // ---- clips (Kei Model's pose and keyframe editor)
        handle("kei:studio:clips", async () => {
            const list = await call("entity.list", { kind: "clip" });
            return { ok: true, value: await Promise.all(list.map(async e => ({ id: e.id, ...(await call("entity.get", { kind: "clip", id: e.id })).data }))) };
        });
        handle("kei:studio:clip-save", async (_ctx, id, clip) => {
            if (typeof id !== "string" || !/^clip-[a-z0-9-]{1,40}$/.test(id) || !clip || typeof clip !== "object" || JSON.stringify(clip).length > 4_000_000) return { ok: false, error: { code: "invalid_request" } };
            const { id: _drop, ...data } = clip;
            return { ok: true, value: await call("command.apply", { commands: [{ type: "entity.put", args: { kind: "clip", id, data } }], label: `動き「${String(clip.title ?? id).slice(0, 30)}」を保存` }) };
        });
        handle("kei:studio:clip-export", async (_ctx, id, loop) => ({ ok: true, value: await call("clip.export", { id: String(id), loop: Boolean(loop) }) }));
        // ---- パッケージにする (docs/sdk/STUDIO-PACKAGE.md): built by the core into the project's build/ folder.
        handle("kei:studio:package-build", async (_ctx, spec) => ({ ok: true, value: await call("package.build", spec && typeof spec === "object" ? spec : {}) }));
        handle("kei:studio:package-install", async (_ctx, id, version) => ({ ok: true, value: await call("package.install", { id: String(id), version: String(version) }) }));
        handle("kei:studio:package-save", async ({ win }, id, version) => {
            const b = (await call("package.list")).builds.find(x => x.id === id && x.version === version);
            if (!b || !fs.existsSync(b.zip)) return { ok: false, error: { code: "not_found" } };
            const r = await dialog.showSaveDialog(win, { title: "パッケージを保存", defaultPath: path.basename(b.zip), filters: [{ name: "Kei のパーツ（zip）", extensions: ["zip"] }] });
            if (r.canceled || !r.filePath) return { ok: false, canceled: true };
            await fs.promises.copyFile(b.zip, r.filePath);
            return { ok: true, value: { file: path.basename(r.filePath) } };
        });
        handle("kei:studio:capture-done", async ({ event }, result) => { captures.get(event.sender.id)?.res(result ?? { error: { code: "render_failed" } }); return { ok: true }; });
        handle("kei:studio:redo", async () => ({ ok: true, value: await call("history.redo") }));
        // What an automated source (the CLI now, agents later) asked to do and a person approves here.
        handle("kei:studio:proposals", async () => ({ ok: true, value: await call("proposal.list") }));
        handle("kei:studio:proposal", async (_ctx, id, approve) => ({ ok: true, value: await call(approve ? "proposal.approve" : "proposal.reject", { id: String(id) }) }));
        const characterAssets = new CharacterAssets(path.join(APP_ROOT, "src", "renderer", "character", "character-art"));
        handle("kei:character:asset", async (_ctx, id) => ({ ok: true, value: await characterAssets.read(id) }));
        handle("kei:studio:open", async (_ctx, tool) => { if (!TOOLS.includes(tool)) return { ok: false, error: { code: "invalid_request" } }; open(tool); return { ok: true }; });
        handle("kei:studio:samples", async () => ({ ok: true, value: samples(content) }));
        handle("kei:studio:add-sample", async (_ctx, folder) => {
            const s = samples(content).find(x => x.folder === folder);
            if (!s) return { ok: false, error: { code: "not_found" } };
            const value = await content.add(path.join(SAMPLES, s.folder), { allowOlder: false }).catch(error => { if (error.code === "content_older" || error.code === "content_exists") return content.list(); throw error; });
            broadcast("kei:content:changed", value);
            return { ok: true, value };
        });
        handle("kei:studio:kei", async () => ({ ok: true, value: { running: keiRunning() } }));
        // Starts Kei Desktop with its own launcher (it opens with the work Studio chose).
        handle("kei:studio:start-kei", async () => {
            if (keiRunning()) return { ok: true, value: { running: true } };
            const node = process.env.KEI_NODE || path.join(ROOT, "runtime", "node", process.platform === "win32" ? "node.exe" : "node");
            const child = spawn(node, [path.join(ROOT, "scripts", "launch.mjs")], { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true,
                env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("ELECTRON_"))) });
            child.on("error", () => {});
            child.unref();
            return { ok: true, value: { running: false, starting: true } };
        });
        handle("kei:studio:help", async (_ctx, topic) => {
            const file = { render: "docs/guide/見た目をつくる.md", model: "docs/guide/キャラクターを合わせる.md", scene: "docs/guide/部屋と演出をつなぐ.md", studio: "docs/sdk/STUDIO.md" }[topic];
            if (!file) return { ok: false };
            await shell.openPath(path.join(ROOT, file));
            return { ok: true };
        });
        // ---- Kei Model: the user's own files become parts of their workshop package (main/workshop.js).
        const workshop = new Workshop(path.join(profile, "studio"), content);
        const FILTERS = { scenes: ["部屋（GLB）", ["glb"]], characters: ["キャラクター（VRM）", ["vrm"]], motions: ["モーション（VRMA）", ["vrma"]], wearables: ["身に着ける物（GLB）", ["glb"]], props: ["持つ物（GLB）", ["glb"]] };
        const changed = list => { broadcast("kei:content:changed", list); return list; };
        handle("kei:studio:workshop", async () => ({ ok: true, value: workshop.info() }));
        handle("kei:studio:import-part", async ({ win }, kind) => {
            const f = FILTERS[kind];
            if (!f) return { ok: false, error: { code: "invalid_request" } };
            const result = await dialog.showOpenDialog(win, { title: `${f[0]}を読み込む`, properties: ["openFile"], filters: [{ name: f[0], extensions: f[1] }] });
            if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
            const { list, part } = workshop.add(kind, result.filePaths[0]);
            changed(list);
            return { ok: true, value: { part, workshop: workshop.info() } };
        });
        // A room from numbers (or a room made so, again at another size), through the core so it can be undone.
        handle("kei:studio:room-make", async (_ctx, spec, scene) => {
            const r = await call("room.make", { spec: spec && typeof spec === "object" ? spec : {}, scene: typeof scene === "string" ? scene : undefined });
            content.sync();
            changed(content.list());
            return { ok: true, value: r };
        });
        // A file looked at before it is taken in: chosen and read (nothing written), shown by the page, then kept or not.
        const chosen = new Map();
        handle("kei:studio:pick-part", async ({ win }, kind) => {
            const f = FILTERS[kind];
            if (!f) return { ok: false, error: { code: "invalid_request" } };
            const result = await dialog.showOpenDialog(win, { title: `${f[0]}を選ぶ`, properties: ["openFile"], filters: [{ name: f[0], extensions: f[1] }] });
            if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
            const file = result.filePaths[0], ext = path.extname(file).toLowerCase(), stat = fs.statSync(file);
            if (!f[1].includes(ext.slice(1))) return { ok: false, error: { code: "wrong_file", message: `${f[1].join("/")} を選んでください` } };
            if (stat.size > 64 * 1024 * 1024) return { ok: false, error: { code: "wrong_file", message: "見る前に読むのは 64 MB までです。それより大きい物は、直接読み込んでください" } };
            const bytes = fs.readFileSync(file), token = require("node:crypto").randomUUID();
            if (chosen.size > 8) chosen.delete(chosen.keys().next().value);
            chosen.set(token, { kind, bytes, ext, title: path.basename(file, ext) });
            return { ok: true, value: { token, title: path.basename(file, ext), bytes: new Uint8Array(bytes) } };
        });
        handle("kei:studio:keep-part", async (_ctx, token, title) => {
            const c = chosen.get(String(token));
            if (!c) return { ok: false, error: { code: "not_found" } };
            chosen.delete(String(token));
            const { list, part } = workshop.addBytes(c.kind, c.bytes, typeof title === "string" && title.trim() ? title.trim() : c.title, c.ext);
            changed(list);
            return { ok: true, value: { part, workshop: workshop.info() } };
        });
        handle("kei:studio:drop-part", async (_ctx, token) => ({ ok: chosen.delete(String(token)) }));
        handle("kei:studio:update-part", async (_ctx, id, patch) => { changed(workshop.update(String(id), patch && typeof patch === "object" ? patch : {})); return { ok: true, value: workshop.info() }; });
        handle("kei:studio:remove-part", async (_ctx, id) => { changed(workshop.remove(String(id))); return { ok: true, value: workshop.info() }; });
        handle("kei:studio:describe-workshop", async (_ctx, patch) => { changed(workshop.describe(patch && typeof patch === "object" ? patch : {})); return { ok: true, value: workshop.info() }; });
        // ---- Kei Scene: a room's places, moved in its own file (working folders only), or a copy of the room to move.
        const sceneOf = ref => { for (const p of content.list().items) { const s = (p.scenes ?? []).find(x => x.id === ref); if (s) return { p, s }; } return null; };
        handle("kei:studio:edit-places", async (_ctx, ref, edits) => {
            const hit = sceneOf(String(ref));
            if (!hit) return { ok: false, error: { code: "content_missing" } };
            if (!hit.p.dev) return { ok: false, error: { code: "content_not_editable" } };
            await call("command.apply", { commands: [{ type: "places.edit", args: { scene: String(ref), edits } }] });
            content.sync();
            return { ok: true, value: content.list() };
        });
        handle("kei:studio:copy-scene", async (_ctx, ref) => {
            const hit = sceneOf(String(ref));
            if (!hit) return { ok: false, error: { code: "content_missing" } };
            const local = String(ref).slice(hit.p.id.length + 1);
            const raw = (content.rawManifest(hit.p.id).scenes ?? []).find(x => x.id === ref || x.id === local) ?? {};
            const extra = Object.fromEntries(["home", "camera", "look", "idle"].filter(k => raw[k] !== undefined).map(k => [k, raw[k]]));
            const { list, part } = workshop.addBytes("scenes", Buffer.from(await content.read(hit.p.id, hit.s.file)), `${hit.s.title}（自分用）`, ".glb", extra);
            changed(list);
            return { ok: true, value: { part } };
        });
        // ---- Kei Model: a motion from a video (main/mocap.js). Studio's own settings: where Blender and the VRM Add-on are.
        const settingsFile = path.join(profile, "studio", "settings.json");
        const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsFile, "utf8")); } catch { return {}; } };
        const writeSettings = patch => { const next = { ...readSettings(), ...patch }; fs.mkdirSync(path.dirname(settingsFile), { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(next, null, 2)); return next; };
        const mocap = new Mocap({ root: ROOT, dir: path.join(profile, "studio"), settings: readSettings });
        let busy = false;
        const progress = (task, step, line) => broadcast("kei:studio:progress", { task, step, line: String(line).slice(0, 300) });
        handle("kei:studio:mocap-status", async () => ({ ok: true, value: { ...(await mocap.status()), vrmAddonFolder: readSettings().vrmAddonFolder ?? null } }));
        handle("kei:studio:locale-get", async () => ({ ok: true, locale: localeStore.getLocale(profile) }));
        handle("kei:studio:locale-set", async (_ctx, nextLocale) => {
            const locale = localeStore.setLocale(profile, nextLocale);
            broadcast("kei:studio:locale-changed", locale);
            return { ok: true, locale };
        });
        handle("kei:studio:mocap-setup", async () => {
            if (busy) return { ok: false, error: { code: "busy" } };
            busy = true;
            try { return { ok: true, value: await mocap.setup(line => progress("setup", 0, line)) }; } finally { busy = false; }
        });
        handle("kei:studio:mocap-pick", async ({ win }, what) => {
            const ask = {
                video: { title: "動画を選ぶ", properties: ["openFile"], filters: [{ name: "動画", extensions: ["mp4", "mov", "webm", "mkv", "avi", "m4v"] }] },
                blender: { title: "Blender の実行ファイル（blender.exe）を選ぶ", properties: ["openFile"], filters: process.platform === "win32" ? [{ name: "blender.exe", extensions: ["exe"] }] : [] },
                addon: { title: "VRM Add-on のフォルダ（io_scene_vrm があるフォルダ）を選ぶ", properties: ["openDirectory"] },
            }[what];
            if (!ask) return { ok: false, error: { code: "invalid_request" } };
            const r = await dialog.showOpenDialog(win, ask);
            if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
            const file = r.filePaths[0];
            if (what === "blender") writeSettings({ blender: file });
            if (what === "addon") writeSettings({ vrmAddonFolder: file });
            return { ok: true, value: { file, name: path.basename(file) } };
        });
        handle("kei:studio:mocap-make", async (_ctx, job) => {
            if (busy) return { ok: false, error: { code: "busy" } };
            if (!job || typeof job.video !== "string" || !fs.existsSync(job.video)) return { ok: false, error: { code: "video_missing" } };
            busy = true;
            try {
                const ref = String(job.character ?? "kei");
                let character;
                if (ref === "kei") character = Buffer.from(await characterAssets.read("vrm"));
                else { const p = content.list().items.find(x => ref.startsWith(x.id + "/")), c = p?.characters?.find(x => x.id === ref); if (!c) return { ok: false, error: { code: "content_missing" } }; character = Buffer.from(await content.read(p.id, c.file)); }
                const { bytes, frames } = await mocap.make({ video: job.video, character, start: job.start, end: job.end }, (step, line) => progress("make", step, line));
                const title = String(job.title || path.basename(job.video, path.extname(job.video))).slice(0, 60);
                const { part } = workshop.addBytes("motions", bytes, title, ".vrma");
                // A motion from a video plays once by default (a gesture); "繰り返す" in the list makes it loop.
                changed(workshop.update(part.id, { loop: false }));
                return { ok: true, value: { part, frames } };
            } finally { busy = false; }
        });
        // ---- Kei Render: the test bench for an external renderer page (Render API v2), served from the creator's folder.
        // The page runs in the same sandboxed frame as in Kei; its worker (kei:call) does not run here (no plugin host).
        let bench = null;
        const benchEntry = () => bench ? [{ pluginId: bench.pluginId, id: bench.id, title: bench.title, slot: "renderer" }] : [];
        handle("kei:studio:bench-pick", async ({ win }) => {
            const r = await dialog.showOpenDialog(win, { title: "レンダラーのページ（HTML）を選ぶ", properties: ["openFile"], filters: [{ name: "HTML", extensions: ["html", "htm"] }] });
            if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
            const file = r.filePaths[0], html = fs.readFileSync(file, "utf8");
            const folder = path.basename(path.dirname(file)).toLowerCase().replace(/[^a-z0-9._-]/g, "-").replace(/^[^a-z]+/, "") || "bench";
            bench = { file, pluginId: /^[a-z][a-z0-9._-]*$/.test(folder) ? folder : "bench.renderer", id: (path.basename(file, path.extname(file)).toLowerCase().replace(/[^a-z0-9._-]/g, "-").replace(/^[^a-z]+/, "") || "page"),
                title: (/<title>([^<]{1,60})<\/title>/i.exec(html)?.[1] ?? path.basename(file)).trim() };
            broadcast("kei:entries:changed", benchEntry());
            return { ok: true, value: { ...benchEntry()[0], file } };
        });
        handle("kei:studio:bench-clear", async () => { bench = null; broadcast("kei:entries:changed", []); return { ok: true }; });
        handle("kei:entries", async () => ({ ok: true, entries: benchEntry() }));
        let frames = 0;
        handle("kei:page:open", async (_ctx, pluginId, entryId) => {
            if (!bench || pluginId !== bench.pluginId || entryId !== bench.id) return { ok: false, error: { code: "entry_not_found" } };
            return { ok: true, frame: { tag: `bench-${++frames}`, url: pathToFileURL(bench.file).href, pluginId, entryId, title: bench.title } };
        });
        handle("kei:page:close", async () => ({ ok: true }));
        handle("kei:page:render-allowed", async () => true);
        handle("kei:page:call", async (_ctx, _tag, message) => ({ ok: false, error: { code: "worker_unavailable", message: `Kei Studio ではワーカーは動きません（${String(message?.action ?? message?.type ?? "").slice(0, 40)}）。Kei で確かめてください。` } }));
        handle("kei:studio:open-folder", async () => { fs.mkdirSync(workshop.dir, { recursive: true }); await shell.openPath(workshop.dir); return { ok: true }; });
        if (HEADLESS) void ensureCore().catch(() => app.quit());
        else open(argTool(process.argv));
    });
    // Unseen (drawing only), the app stays while the core is there; with windows, it ends with the last one.
    app.on("window-all-closed", () => { if (!HEADLESS) app.quit(); });
}
