"use strict";
// Pure main-process logic: node --test tests/app/main.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const src = name => require(path.join(__dirname, "../../app/src", name));
const { CredentialVault } = src("main/credential-vault.js");
const { TaskProposals } = src("main/task-proposals.js");
const { ConversationStore } = src("main/conversation-store.js");
const { sanitizeAgentConfig, canAutoRun } = src("main/service-validation.js");
const { sanitizeTurn } = src("main/chat-service.js");
const { RestState, readingMs } = src("renderer/desktop/dialogue-rest.js");
const tmp = name => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kei-")), name);
const noop = () => {};

test("the vault never writes a readable key and refuses weak storage", async () => {
    const file = tmp("v.json"), pushed = [];
    const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s).map(b => b ^ 255), decryptString: b => Buffer.from(b.map(x => x ^ 255)).toString() };
    const vault = new CredentialVault({ file, safeStorage, push: async (...a) => pushed.push(a), audit: noop });
    await vault.set("KEI_KEY_X", " sk-secret ");
    assert.ok(!fs.readFileSync(file, "utf8").includes("sk-secret"));
    assert.deepEqual(vault.list(), { available: true, names: ["KEI_KEY_X"] });
    const again = new CredentialVault({ file, safeStorage, push: async (...a) => pushed.push(a), audit: noop });
    assert.equal(await again.pushAll(), 0);
    assert.deepEqual(pushed, [["KEI_KEY_X", "sk-secret"], ["KEI_KEY_X", "sk-secret"]]);
    await again.remove("KEI_KEY_X");
    assert.deepEqual(pushed.at(-1), ["KEI_KEY_X", null]);
    await assert.rejects(() => vault.set("bad name", "x"), { code: "invalid_credential_ref" });
    await assert.rejects(() => vault.set("A", "a b"), { code: "invalid_credential" });
    const weak = new CredentialVault({ file: tmp("w.json"), safeStorage: { ...safeStorage, getSelectedStorageBackend: () => "basic_text" }, push: noop, audit: noop });
    await assert.rejects(() => weak.set("A", "abc"), { code: "credential_storage_unavailable" });
});

function proposalSetup(task, extra = {}) {
    const store = new ConversationStore(tmp("c.json"));
    const turn = { turnId: "t1", conversationId: store.active, status: "completed", task, ...extra };
    const calls = [];
    const host = { request: async (method, route, body) => {
        calls.push([method, route, body]);
        if (route.startsWith("/v1/chat/turns/")) return turn;
        if (method === "GET") return { apps: route.includes("Chrome") ? [{ id: "a".repeat(16), name: "Google Chrome" }] : [] };
        return { status: "launch_requested" };
    } };
    const executors = { executors: [{ id: "claude", type: "claude", available: true, permission: { mode: "workspace-write" } }], settings: { delegation: "auto" }, list: async () => {} };
    const sessions = { submit: async (...a) => { calls.push(["submit", ...a]); return { ok: true, task: { id: "k1", executorId: "claude" } }; } };
    const report = async origin => { calls.push(["report", origin]); };
    return { store, turn, calls, executors, proposals: new TaskProposals({ host, store, sessions, executors, audit: noop, publish: e => calls.push(["publish", e]), report }) };
}
const AGENT_TASK = { kind: "agent", agent: "claude", request: "要約して" };

test("a proposal runs exactly once and only with the host's stored text", async () => {
    const { proposals, calls, store } = proposalSetup(AGENT_TASK);
    const [a, b] = await Promise.all([proposals.accept("t1", "claude"), proposals.accept("t1", "claude")]);
    assert.deepEqual([a.ok, b.ok], [true, false]);
    assert.equal((await proposals.accept("t1")).error.code, "task_proposal_closed");
    assert.deepEqual(calls.filter(c => c[0] === "submit"), [["submit", "claude", "要約して"]]);
    assert.equal(new ConversationStore(store.file).decision("t1"), "accepted");
    assert.equal((await proposals.accept("../x")).ok, false);
});
test("a declined proposal and another conversation's proposal never run", async () => {
    const one = proposalSetup(AGENT_TASK);
    assert.ok((await one.proposals.decline("t1")).ok);
    assert.equal((await one.proposals.accept("t1")).ok, false);
    const other = proposalSetup(AGENT_TASK, { conversationId: "elsewhere" });
    assert.equal((await other.proposals.accept("t1")).ok, false);
    assert.equal([...one.calls, ...other.calls].some(c => c[0] === "submit"), false);
});
test("「ブラウザ」 opens the installed browser by its registered ID", async () => {
    const { proposals, calls } = proposalSetup({ kind: "app", app: "ブラウザ" });
    assert.equal((await proposals.accept("t1")).app, "Google Chrome");
    assert.deepEqual(calls.filter(c => c[0] === "POST").at(-1), ["POST", "/v1/computer/apps/open", { id: "a".repeat(16), confirmed: true }]);
    assert.equal((await proposalSetup({ kind: "app", app: "存在しない(アプリ)" }).proposals.accept("t1")).error.code, "app_not_found");
});
test("automatic start is limited to confined agents and the user's own words", async () => {
    const setup = proposalSetup(AGENT_TASK);
    await setup.proposals.auto(setup.turn);
    assert.equal(setup.calls.filter(c => c[0] === "submit").length, 1);
    assert.deepEqual(setup.calls.find(c => c[0] === "publish")[1], { turnId: "t1", decision: "accepted", auto: true, agent: null });
    const list = (type, mode) => [{ id: "claude", type, available: true, permission: { mode } }];
    for (const [task, turn, executors, delegation, want] of [
        [AGENT_TASK, {}, list("claude", "workspace-write"), "ask", false], [AGENT_TASK, { selection: { text: "x" } }, list("claude", "workspace-write"), "auto", false],
        [AGENT_TASK, {}, list("claude", "full-access"), "auto", false], [AGENT_TASK, {}, list("command", "read-only"), "auto", false],
        [{ kind: "app", app: "x" }, {}, list("claude", "read-only"), "auto", false], [AGENT_TASK, {}, list("codex", "read-only"), "auto", true]])
        assert.equal(canAutoRun(task, turn, executors, { delegation }), want);
});
test("turn tasks are sanitized", () => {
    assert.deepEqual(sanitizeTurn({ turnId: "t", task: { kind: "agent", agent: "a", request: " r ", command: "x" } }).task, { kind: "agent", agent: "a", request: "r" });
    assert.equal(sanitizeTurn({ turnId: "t", task: { kind: "shell", command: "x" } }).task, undefined);
});
test("agent settings keep only known fields", () => {
    const agent = { id: "a", type: "claude", name: "A", enabled: true, executable: "", args: [], promptVia: "stdin", model: "", workspace: "", timeoutSeconds: 60, credentialRefs: [], permission: { mode: "read-only", approval: "ask", network: true, x: 1 }, extra: 1 };
    const { config } = sanitizeAgentConfig({ agents: [agent], delegation: "ask", defaultAgent: "" });
    assert.deepEqual(Object.keys(config.agents[0].permission), ["mode", "approval", "network"]);
    assert.equal("extra" in config.agents[0], false);
    assert.ok(sanitizeAgentConfig({ agents: [{ ...agent, args: "x" }], delegation: "ask", defaultAgent: "" }).error);
});

test("the dialogue rests after reading time, waits for speech, and stays away", () => {
    let now = 0;
    const s = new RestState(() => now);
    s.show("a", "短い返事", "normal");
    now = 3000; assert.equal(s.tick(false), false);
    now = 20000; assert.equal(s.tick(true), false, "held while speaking or hovered");
    now = 22000; assert.equal(s.tick(false), false, "a moment after the voice ended");
    now = 24000; assert.equal(s.tick(false), true);
    s.show("aside", "タイマーが終わりました", "normal"); assert.equal(s.rested, false);
    now = 90000; s.tick(false);
    s.show("a", "短い返事", "normal"); assert.equal(s.rested, true, "a finished reply does not come back");
    s.wake("短い返事", "normal"); assert.equal(s.rested, false);
    s.show("b", "x", "always"); now += 1e7; assert.equal(s.tick(false, "always"), false);
    s.show("c", "前回の返事", "normal", { old: true }); assert.equal(s.rested, true);
    assert.ok(readingMs("あ".repeat(60)) > readingMs("あ"));
});

test("bundled paths follow the folder and custom paths are left alone", async () => {
    const { repairPaths } = await import("../../scripts/paths.mjs");
    const base = tmp("root"), data = path.join(base, "data");
    const file = path.join(data, "plugin-data/kei.hastsec/kei-settings.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ resource_root: "C:\\Users\\x\\KeiDesktop-SpeechLab\\assets\\HAST-SEC", node_executable: "/custom/node", git_executable: "/gone/git" }));
    const bundled = name => path.join(base, name);
    const exists = p => p === "/custom/node" || p.startsWith(base);
    assert.deepEqual(await repairPaths(base, data, exists), ["kei.hastsec"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), { resource_root: bundled("assets/HAST-SEC"), node_executable: "/custom/node", git_executable: bundled("runtime/git/cmd/git.exe") });
    assert.deepEqual(await repairPaths(base, data, exists), []);
    fs.writeFileSync(file, JSON.stringify({ resource_root: "\\\\\\\\wsl.localhost\\\\Ubuntu\\\\KeiDesktop\\\\assets\\\\HAST-SEC".replace(/\\\\/g, "\\"), node_executable: "/custom/node", git_executable: "/custom/git" }));
    await repairPaths(base, data, () => true);
    assert.equal(JSON.parse(fs.readFileSync(file)).resource_root, bundled("assets/HAST-SEC"), "another copy of the folder");
    assert.equal(JSON.parse(fs.readFileSync(file)).git_executable, "/custom/git");
});

const { AvatarLibrary } = src("main/avatar-library.js");
test("composed plans reach the stage as plain data", () => {
    const plan = { seconds: 2, keys: [{ at: .5, left: { hand: "up" } }] };
    const step = sanitizeTurn({ turnId: "t", performance: { face: "happy", motion: "none", body: [{ motion: "hast.compose", plan }, { motion: "greeting-wave", plan }] } }).performance.body;
    assert.deepEqual([step[0].plan, step[1].plan], [plan, undefined]);
});
test("only self-contained VRM files become character models", async () => {
    const glb = doc => { const json = Buffer.from(JSON.stringify(doc)); const b = Buffer.alloc(20 + json.length); b.write("glTF"); b.writeUInt32LE(2, 4); b.writeUInt32LE(b.length, 8); b.writeUInt32LE(json.length, 12); b.writeUInt32LE(0x4e4f534a, 16); json.copy(b, 20); return b; };
    const dir = tmp("a"), file = tmp("m.vrm");
    const lib = new AvatarLibrary(dir);
    fs.writeFileSync(file, glb({ extensions: { VRMC_vrm: { meta: { name: "テスト" } } } }));
    const added = await lib.add(file);
    assert.deepEqual([added.items[0].name, added.active], ["テスト", added.items[0].id]);
    assert.ok((await lib.read(added.active)).length);
    assert.equal(new AvatarLibrary(dir).list().active, added.active);
    fs.appendFileSync(path.join(dir, added.active + ".vrm"), "x");
    await assert.rejects(() => lib.read(added.active), { code: "avatar_changed" });
    await assert.rejects(() => lib.read("../../secret"), { code: "avatar_not_found" });
    for (const [doc, code] of [[{}, "avatar_invalid"], [{ extensions: { VRM: {} }, images: [{ uri: "http://x" }] }, "avatar_external_resources"]]) {
        fs.writeFileSync(file, glb(doc));
        await assert.rejects(() => lib.add(file), { code });
    }
    fs.writeFileSync(file, "hello"); await assert.rejects(() => lib.add(file), { code: "avatar_invalid" });
    assert.deepEqual(lib.remove(added.active), { active: null, items: [] });
});

test("missing room images come back from the original installation only", async () => {
    const { restoreRoomImages, ROOM_IMAGES } = await import("../../scripts/paths.mjs");
    const base = tmp("r"), source = tmp("s");
    fs.mkdirSync(path.join(base, "app/assets"), { recursive: true }); fs.mkdirSync(source);
    const [first, second] = Object.entries(ROOM_IMAGES);
    fs.writeFileSync(path.join(source, first[0]), Buffer.alloc(first[1]));
    fs.writeFileSync(path.join(source, second[0]), "wrong file");
    assert.deepEqual(await restoreRoomImages(base, ["/nowhere", source]), [first[0]]);
    assert.deepEqual(await restoreRoomImages(base, [source]), []);
});

test("the card learns of an automatic start, and the result is told once in its conversation", async () => {
    const { proposals, turn, calls, store } = proposalSetup(AGENT_TASK);
    const started = proposals.auto(turn);
    assert.equal(await proposals.settled("t1"), "accepted", "no card is shown meanwhile");
    await started;
    assert.equal(proposals.finished("k1", "input"), false);
    assert.equal(proposals.finished("k1", "succeeded"), true);
    assert.equal(proposals.finished("k1", "succeeded"), false);
    assert.deepEqual(calls.filter(c => c[0] === "report"), [["report", { turnId: "t1", conversationId: store.active, title: "要約して", taskId: "k1" }]]);
    const asked = proposalSetup(AGENT_TASK);
    asked.executors.settings.delegation = "ask";
    await asked.proposals.auto(asked.turn);
    assert.equal(await asked.proposals.settled("t1"), null, "the card is shown");
    const cancelled = proposalSetup(AGENT_TASK);
    await cancelled.proposals.auto(cancelled.turn);
    assert.equal(cancelled.proposals.finished("k1", "cancelled"), false);
});
test("a result waits until the conversation is free", async () => {
    const { ChatService } = src("main/chat-service.js");
    const store = new ConversationStore(tmp("c.json"));
    let tries = 0; const sent = [];
    const host = { request: async (method, route, body) => {
        if (route === "/v1/chat/report") { if (!tries++) throw Object.assign(new Error(), { code: "conversation_busy" }); sent.push(body); }
        return { turnId: "t9", requestId: body?.requestId ?? "r", conversationId: store.active, status: "completed", report: { title: "x", status: "succeeded", outcome: { text: "secret" } } };
    } };
    const seen = [];
    const chat = new ChatService(host, store, { broadcast: (_c, e) => seen.push(e), audit: noop, onSwitch: noop });
    const real = setTimeout; global.setTimeout = (fn, ms, ...a) => real(fn, Math.min(ms, 5), ...a);
    try { assert.equal(await chat.report({ conversationId: store.active, taskId: "k", title: "x", turnId: "t1" }), true); } finally { global.setTimeout = real; }
    assert.equal(sent[0].taskId, "k");
    assert.deepEqual(seen[0].turn.report, { title: "x", status: "succeeded" });
});
test("only the known media types can be a switch animation", async () => {
    const { Presentation } = src("main/presentation.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-")), file = path.join(dir, "a.gif");
    fs.writeFileSync(file, "GIF89a");
    let chosen = file;
    const p = new Presentation(path.join(dir, "p.json"), {}, { showOpenDialog: async () => ({ filePaths: [chosen] }) }, () => null);
    assert.equal((await p.choose("switching")).assets.switching.label, "a.gif");
    assert.equal((await p.read("switching")).type, "image/gif");
    chosen = path.join(dir, "a.exe"); fs.writeFileSync(chosen, "x");
    await assert.rejects(() => p.choose("switching"), { code: "invalid_presentation_asset" });
});

// ---- voice input and screen observation
const Module = require("node:module");
function withElectron(load) {
    const original = Module._load;
    Module._load = function (name, ...rest) { return name === "electron" ? { dialog: {}, desktopCapturer: {}, BrowserWindow: { getAllWindows: () => [] }, session: {} } : original.call(this, name, ...rest); };
    try { return load(); } finally { Module._load = original; }
}
const { CaptureService } = withElectron(() => src("main/capture-service.js"));
const { createManualVoice } = src("main/manual-voice.js");
const { ChatService } = src("main/chat-service.js");
const { EventEmitter } = require("node:events");

test("voice input: the recorder gets a PATH and the host the field it accepts", async () => {
    const spawned = [], requests = [], events = [];
    let press;
    const spawnProcess = (_python, args, options) => {
        const child = new EventEmitter();
        Object.assign(child, { stdout: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { end: () => {
            const wave = Buffer.alloc(200); wave.write("RIFF", 0); wave.write("WAVE", 8);
            child.stdout.emit("data", wave); child.emit("close", 0);
        } }), kill() {} });
        spawned.push({ args, env: options.env });
        if (args.includes("--release")) setImmediate(() => child.emit("close", 0));
        return child;
    };
    const host = { request: async (method, route, body) => { requests.push([route, body]); return route === "/v1/models" ? { selections: { asr: { state: "ready", pluginId: "kei.sensevoice-asr" } } } : { pluginId: "kei.sensevoice-asr", output: { text: " こんにちは " } }; } };
    const before = { SystemRoot: process.env.SystemRoot, SECRET: process.env.KEI_SECRET_X };
    process.env.SystemRoot = "C:\\Windows"; process.env.KEI_SECRET_X = "no";
    try {
        const voice = createManualVoice({ shortcut: { register: (_k, f) => { press = f; return true; }, unregister() {} }, host, context: () => ({ ready: true, id: "c", revision: 1 }), publish: e => events.push(e), python: "py", key: "F10", spawnProcess });
        voice.register();
        press(); await new Promise(r => setTimeout(r, 20));
        press(); await new Promise(r => setTimeout(r, 20));
        const recorder = spawned.find(x => x.args.includes("--capture"));
        assert.ok(recorder.env.PATH.includes("System32") && recorder.env.PATH.includes("Windows"));
        assert.equal(recorder.env.KEI_SECRET_X, undefined);
        const asr = requests.find(x => x[0] === "/v1/models/invoke/asr")[1];
        assert.deepEqual(Object.keys(asr).sort(), ["expectedPlugin", "input"]);
        assert.equal(asr.expectedPlugin, "kei.sensevoice-asr");
        assert.equal(events.find(e => e.kind === "transcript").text, "こんにちは");
        voice.dispose();
    } finally { before.SystemRoot === undefined ? delete process.env.SystemRoot : process.env.SystemRoot = before.SystemRoot; delete process.env.KEI_SECRET_X; }
});
test("the launcher leaves the global shortcuts on", () => assert.ok(!fs.readFileSync(path.join(__dirname, "../../scripts/launch.mjs"), "utf8").includes("KEI_ISOLATED_OFFICE")));

async function observing({ describe }) {
    let active = "c1", shown = null;
    const calls = [];
    const host = { request: async (_method, route, body) => {
        if (route === "/v1/plugins/kei.observation") return { enabled: true, grants: ["observation.read", "observation.control", "vision.describe"] };
        if (route === "/v1/pages/open") return { sessionId: "s1" };
        if (route !== "/v1/pages/call") return { ok: true };
        calls.push(body.action);
        if (body.action === "configure") return { result: { generation: 3, intervalSeconds: 60 } };
        if (body.action === "capture") { shown = await describe(); return { result: {} }; }
        assert.deepEqual([body.arguments, body.context], [{ generation: 3 }, { conversationId: "c1" }]);
        return { result: { selection: shown && { text: shown, source: "画面観察", page: null } } };
    } };
    const source = { id: "screen:1", name: "画面", kind: "display" };
    const capture = new CaptureService(host, { audit: noop, broadcast: noop, parentWindow: () => null, conversation: () => active,
        enumerate: async () => [source], choose: async list => list[0], openStream: () => ({ ready: Promise.resolve(), frame: async () => ({ mime: "image/png", base64: "AA" }), close() {} }) });
    assert.equal(await capture.recentContext("c1"), null, "nothing without observation");
    await capture.start({ type: "desktop" });
    return { capture, calls, move: to => { active = to; }, forget: () => { shown = null; } };
}
test("a question takes the observed screen along, also while the first frame is being described", async () => {
    const { capture, calls, forget, move } = await observing({ describe: () => new Promise(r => setTimeout(r, 60, "赤い画面")) });
    const first = capture.recentContext("c1");
    assert.deepEqual(await first, { text: "赤い画面", source: "画面観察", page: null });
    assert.equal(calls.filter(c => c === "capture").length, 1, "no second frame beside the first");
    forget();   // the description grew too old
    assert.equal((await capture.recentContext("c1")).text, "赤い画面");
    assert.equal(calls.filter(c => c === "capture").length, 2);
    assert.equal(await capture.recentContext("c2"), null, "another conversation sees nothing");
    const late = (forget(), capture.recentContext("c1"));
    move("c2");
    assert.equal(await late, null);
    await capture.stop("test");
    assert.equal(await capture.recentContext("c1"), null);
});
test("a question is not held back by a slow or failing vision model", async () => {
    const slow = await observing({ describe: () => new Promise(() => {}) });
    const at = Date.now();
    assert.equal(await slow.capture.recentContext("c1", 80), null);
    assert.ok(Date.now() - at < 1000);
    void slow.capture.stop("test");
    const broken = await observing({ describe: async () => { throw Object.assign(new Error(), { code: "vision_failed" }); } });
    assert.equal(await broken.capture.recentContext("c1", 500), null);
    await broken.capture.stop("test");
});
test("the screen goes to the host with the question, and only with that one", async () => {
    const sent = [], store = new ConversationStore(tmp("o.json")), selection = { text: "赤い画面", source: "画面観察", page: null };
    const host = { request: async (method, route, body) => { if (route === "/v1/chat/ask") { sent.push(body); throw Object.assign(new Error(), { code: "refused" }); } return {}; } };
    const chat = new ChatService(host, store, { broadcast: noop, audit: noop, onSwitch: noop });
    await chat.send("何が見える？", false, selection);
    await chat.send("こんにちは");
    assert.deepEqual(sent.map(b => b.selection), [selection, undefined]);
    const main = fs.readFileSync(path.join(__dirname, "../../app/src/main/main.js"), "utf8"), part = main.slice(main.indexOf('handle("kei:chat:send"'), main.indexOf('handle("kei:chat:resend"'));
    assert.ok(part.indexOf("recentContext(conversationId)") < part.indexOf("conversations.active !== conversationId") && part.includes("readAloud === true, observation"));
});

const { PAGE_CSP, slotAllowed, validateEntryMetadata } = src("main/page-protocol.js");
const { PageBroker } = src("main/page-broker.js");
test("background pages: only in the desktop window, only with the permission, sound from memory only", async () => {
    assert.ok(slotAllowed("desktop", "background") && !slotAllowed("admin", "background"));
    assert.equal(validateEntryMetadata({ pluginId: "a.b", id: "e", slot: "background", title: "x", actions: [] }).slot, "background");
    assert.ok(/media-src blob:(;|$)/.test(PAGE_CSP) && PAGE_CSP.includes("connect-src 'none'") && PAGE_CSP.startsWith("default-src 'none'"));
    let grants = ["character.stage"], slot = "background";
    const host = { request: async (_m, route) => route === "/v1/entries" ? [{ pluginId: "a.b", id: "e", slot, title: "x", actions: [] }] : route === "/v1/pages/open" ? { sessionId: "s", html: "<p>" } : route.startsWith("/v1/plugins/") ? { effectiveGrants: grants } : new Promise(() => {}) };
    const broker = new PageBroker(host), view = { id: 1, isDestroyed: () => false, send() {} }, other = { id: 2 };
    const tag = (await broker.open(view, "desktop", "a.b", "e")).frame.tag;
    assert.equal(await broker.stageAllowed(view, tag), true);
    assert.equal(await broker.stageAllowed(other, tag), false);
    grants = [];
    assert.equal(await broker.stageAllowed(view, tag), false);
    assert.equal((await broker.companion(other, tag, "situation", "x")).error.code, "slot_denied");
    assert.equal((await broker.companion(view, tag, "set", "x")).error.code, "invalid_request");
    assert.equal((await broker.companion(view, tag, "situation", "x".repeat(9000))).error.code, "invalid_request");
    grants = ["character.stage"]; slot = "extensions";
    const visible = (await broker.open(view, "desktop", "a.b", "e")).frame.tag;
    assert.equal(await broker.stageAllowed(view, visible), false);
    broker.closeAll("test");
});

const { spawnSync } = require("node:child_process");
const APP = path.join(__dirname, "../../app");
const loadApp = app => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, "fixtures/load-main.cjs"), app], { encoding: "utf8", timeout: 20000 }).stdout);
test("the app really loads and starts, and answers every call of its windows exactly once", () => {
    const done = loadApp(APP);
    assert.deepEqual([done.exits, done.boxes, done.ready, done.errors], [[], [], true, []]);
    assert.equal(new Set(done.handled).size, done.handled.length, "no channel twice");
    const bridge = fs.readFileSync(path.join(APP, "src/preload/bridge.js"), "utf8");
    for (const [, channel] of bridge.matchAll(/ipcRenderer\.invoke\("([^"]+)"/g)) assert.ok(done.handled.includes(channel), channel);
    for (const [, channel] of bridge.matchAll(/ipcRenderer\.send\("([^"]+)"/g)) assert.ok(done.handled.includes("on:" + channel), channel);
});
test("an app that cannot be loaded says why and ends, so the next start is not blocked", () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), "kei-broken-"));
    fs.cpSync(path.join(APP, "src/main"), path.join(copy, "src/main"), { recursive: true });
    fs.cpSync(path.join(APP, "src/core"), path.join(copy, "src/core"), { recursive: true });   // the merge of the user's files
    fs.mkdirSync(path.join(copy, "src/renderer/stage"), { recursive: true });
    fs.copyFileSync(path.join(APP, "src/renderer/stage/works.js"), path.join(copy, "src/renderer/stage/works.js"));   // works inside packages
    fs.copyFileSync(path.join(APP, "package.json"), path.join(copy, "package.json"));
    const file = path.join(copy, "src/main/main.js");
    // The mistake of 2026-12-02: a channel registered above the list it uses.
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/const DESKTOP = \["desktop"\];\r?\n/, "") + '\nconst DESKTOP = ["desktop"];\n');
    const done = loadApp(copy);
    assert.deepEqual(done.exits, [1]);
    assert.ok(done.boxes[0][1].includes("DESKTOP"));
});
test("every script and style the windows name exists", () => {
    for (const page of ["desktop/index.html", "admin/admin.html"]) {
        const file = path.join(APP, "src/renderer", page), html = fs.readFileSync(file, "utf8");
        for (const [, ref] of html.matchAll(/(?:src|href)="([^":#]+\.(?:js|css))"/g)) assert.ok(fs.existsSync(path.resolve(path.dirname(file), ref)), page + " " + ref);
    }
});
