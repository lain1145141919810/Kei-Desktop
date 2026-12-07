"use strict";
// Renderer pages in jsdom with a fake bridge. Needs jsdom:
//   npm i --no-save jsdom   (anywhere; point NODE_PATH at its node_modules)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");
const RENDERER = path.join(__dirname, "../../app/src/renderer");
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));

// Every bridge call resolves { ok: true } unless `overrides` names it ("a.b.c").
function bridge(overrides, calls) {
    const make = prefix => new Proxy(() => {}, {
        get: (_t, key) => (typeof key === "symbol" || key === "then" ? undefined : make(prefix ? `${prefix}.${key}` : key)),
        apply: (_t, _self, args) => {
            calls.push([prefix, ...args]);
            if (/(^|\.)on[A-Z]/.test(prefix)) { (calls.listeners[prefix] ??= []).push(args[0]); return () => {}; }
            const value = overrides[prefix];
            return Promise.resolve(typeof value === "function" ? value(...args) : value ?? { ok: true });
        },
    });
    return make("");
}
async function load(page, scripts, overrides = {}) {
    const calls = []; calls.listeners = {};
    const errors = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", e => { if (!/Not implemented|Could not parse CSS/.test(e.message)) errors.push(e); });
    const html = fs.readFileSync(path.join(RENDERER, page), "utf8").replace(/<script[^>]*><\/script>/g, "").replace(/<link rel="stylesheet"[^>]*>/g, "").replace(/<meta http-equiv[^>]*>/, "");
    const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://kei.test/", virtualConsole });
    const w = dom.window;
    w.kei = bridge(overrides, calls);
    w.CSS ??= {}; w.CSS.escape ??= s => String(s).replace(/[^\w-]/g, c => "\\" + c);
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.Element.prototype.scrollIntoView = () => {};
    Object.defineProperty(w.document, "scrollingElement", { value: w.document.documentElement });
    for (const name of scripts) w.eval(fs.readFileSync(path.join(RENDERER, path.dirname(page), name), "utf8"));
    await wait();
    return { w, d: w.document, calls, errors, $: id => w.document.getElementById(id), done: () => w.close(),
        emit: (name, ...args) => (calls.listeners[name] || []).forEach(cb => cb(...args)), sent: name => JSON.parse(JSON.stringify(calls.filter(c => c[0] === name))) };  // plain copies: deepEqual compares realms
}
const set = (w, node, value, type = "input") => { node.value = value; node.dispatchEvent(new w.Event(type, { bubbles: true })); };
const byText = (root, text) => [...root.querySelectorAll("button")].find(b => b.textContent.includes(text));

const FORMATS = [["openai-chat", "OpenAI 互換", "https://api.openai.com/v1"], ["openai-responses", "Responses", "https://api.openai.com/v1"], ["anthropic-messages", "Anthropic", "https://api.anthropic.com"], ["gemini", "Gemini", "https://g"], ["ollama", "Ollama", "http://127.0.0.1:11434"]].map(([id, label, base]) => ({ id, label, base }));
const chatConfig = (profiles = []) => ({ configured: true, apiFormat: "openai-chat", apiFormats: FORMATS, replyLanguage: "ja", motionMode: "compose", endpoint: "https://api.deepseek.com/chat/completions", model: "deepseek-flash", credentialRef: "KEI_IMPORTED_DEEPSEEK_KEY", credentialPresent: true, profiles });
const agentConfig = () => ({ agents: ["dsh", "codex", "claude"].map(id => ({ id, type: id, name: id, enabled: true, executable: "", args: [], promptVia: "stdin", model: "", workspace: "", timeoutSeconds: 600, credentialRefs: [], permission: { mode: "workspace-write", approval: "ask", network: false } })), delegation: "ask", defaultAgent: "", detected: { claude: ["C:\\claude.exe"], codex: [] }, workspace: "C:\\work", error: null });
const ADMIN = ["../shared/theme.js", "../shared/plugin-frames.js", "../shared/entry-icon.js", "admin-ui.js", "admin-permissions.js", "admin-nav.js", "admin-desktop.js", "admin.js", "admin-executors.js", "admin-mcp.js", "admin-agents.js", "admin-chat-models.js", "admin-custom-models.js", "admin-models.js", "admin-personas.js"];
const plugin = { id: "kei.x", name: "X", version: "1", apiVersion: 1, permissions: ["focus.read", "focus.control"], enabled: true, grants: ["focus.read"], effectiveGrants: ["focus.read"], declaredEntries: [] };
async function admin(extra = {}) {
    let names = [];
    return load("admin/admin.html", ADMIN, {
        status: { ok: true, status: { connected: true, installed: 1, pluginFeatures: [] } }, entries: { ok: true, entries: [] },
        "chatConfig.get": { ok: true, value: chatConfig([{ id: "p1", name: "deepseek-flash", model: "deepseek-flash", endpoint: "https://api.deepseek.com/v1", apiFormat: "openai-chat", active: true, credentialRef: null }, { id: "p2", name: "Pro", model: "pro", endpoint: "https://x.test/v1", apiFormat: "openai-chat", active: false, credentialRef: "K", credentialPresent: false }]) },
        "chatConfig.saveProfile": body => ({ ok: true, value: { profileId: "new", config: chatConfig([{ ...body, id: "new", active: false }]) } }),
        "chatConfig.test": { ok: true, value: { ok: true, latencyMs: 5 } }, "chatConfig.discover": { ok: true, value: { models: ["m1", "m2"] } },
        "chatConfig.setPreferences": body => ({ ok: true, value: { ...chatConfig(), ...body } }),
        "credentials.list": () => ({ ok: true, value: { available: true, names } }), "credentials.set": name => ({ ok: true, value: { available: true, names: names = [name] } }),
        "agents.get": { ok: true, value: agentConfig() }, "agents.save": { ok: true, value: agentConfig() }, "executors.list": { ok: true, executors: [{ id: "claude", name: "claude", available: true, capabilities: {} }, { id: "codex", name: "codex", available: false, reason: "cli_missing", capabilities: {} }] },
        "executors.recent": { ok: true, tasks: [] }, "plugins.list": { ok: true, plugins: [plugin] }, "plugins.detail": { ok: true, plugin }, "models.list": { ok: true, value: { capabilities: [], providers: [], selections: {} } }, "mcp.list": { ok: true, servers: [] }, "personas.state": { ok: false, error: { code: "host_unavailable" } },
        ...extra,
    });
}

const FIELDS = form => Object.fromEntries([...form.querySelectorAll(".field")].map(l => [l.firstChild.textContent, l.querySelector("input, select")]));
test("admin: chat models use the same card and form as every other model", async () => {
    let profiles = [{ id: "p1", name: "deepseek-flash", model: "deepseek-flash", endpoint: "https://api.deepseek.com/v1", apiFormat: "openai-chat", active: true, credentialRef: null },
        { id: "p2", name: "Pro", model: "pro", endpoint: "https://x.test/v1", apiFormat: "openai-chat", active: false, credentialRef: "K", credentialPresent: false }];
    const config = () => ({ ok: true, value: { ...chatConfig(profiles), state: "ready" } });
    const page = await admin({ "chatConfig.get": config,
        "chatConfig.activateProfile": id => { profiles = profiles.map(p => ({ ...p, active: p.id === id })); return config(); },
        "chatConfig.saveProfile": body => { profiles = [...profiles, { ...body, id: "new", active: false, credentialPresent: true }]; return { ok: true, value: { profileId: "new", config: config().value } }; },
        "chatConfig.deleteProfile": id => { profiles = profiles.filter(p => p.id !== id); return config(); },
        "models.list": { ok: true, value: { capabilities: ["tts"], providers: [], selections: {}, custom: [], customFormats: {} } } });
    const { w, d, sent } = page;
    const card = () => d.querySelector('.model-card[data-capability="chat"]');
    assert.equal(d.querySelector(".model-card").dataset.capability, "chat", "first card");
    assert.match(card().querySelector(".model-current").textContent, /deepseek-flash/);
    assert.equal(card().querySelectorAll(".custom-row").length, 2);
    set(w, card().querySelector('[data-role="select"]'), "user.models\u0000p2", "change");
    card().querySelector('[data-role="save"]').click(); await wait();
    assert.equal(sent("chatConfig.activateProfile")[0][1], "p2");
    assert.match(card().querySelector(".model-current").textContent, /Pro/);
    byText(card(), "モデルを追加").click();
    const form = () => card().querySelector("form");
    assert.deepEqual([...FIELDS(form())["API 形式"].options].map(o => o.value), FORMATS.map(x => x.id));
    set(w, FIELDS(form())["サービス"], "2", "change");
    set(w, FIELDS(form())["API キー"], "sk-ant-1");
    set(w, FIELDS(form())["オプション（JSON）"], '{"temperature":0.5}');
    byText(form(), "一覧を取得").click(); await wait();
    assert.deepEqual([sent("chatConfig.discover")[0][1].model, sent("chatConfig.discover")[0][1].capability], [undefined, undefined]);
    byText(form(), "テスト").click(); await wait();
    assert.match(form().textContent, /使えます/);
    form().dispatchEvent(new w.Event("submit", { cancelable: true })); await wait(80);
    assert.deepEqual(sent("credentials.set")[0].slice(1), ["KEI_KEY_API_ANTHROPIC_COM", "sk-ant-1"]);
    const body = sent("chatConfig.saveProfile")[0][1];
    assert.deepEqual([body.apiFormat, body.model, body.extra_body, "capability" in body, "key" in body], ["anthropic-messages", "claude-sonnet-5-5", { temperature: .5 }, false, false]);
    assert.equal(sent("chatConfig.activateProfile").at(-1)[1], "new");
    const row = () => card().querySelector('[data-custom-id="p1"]');
    byText(row(), "編集").click();
    assert.equal(FIELDS(form())["URL"].value, "https://api.deepseek.com/v1");
    byText(form(), "キャンセル").click();
    byText(row(), "削除").click(); byText(row(), "本当に削除").click(); await wait();
    assert.equal(sent("chatConfig.deleteProfile")[0][1], "p1");
    assert.equal(sent("models.select").length + sent("models.saveCustom").length, 0);
    byText(page.$("reply-language"), "English").click(); await wait();
    assert.deepEqual(sent("chatConfig.setPreferences")[0][1], { replyLanguage: "en" });
    assert.deepEqual(page.errors, []);
    page.done();
});
test("admin: a failing chat test names the reason", async () => {
    const page = await admin({ "chatConfig.test": { ok: true, value: { ok: false, code: "chat_provider_unauthorized" } } });
    const card = () => page.d.querySelector('.model-card[data-capability="chat"]');
    byText(card(), "モデルを追加").click();
    byText(card().querySelector("form"), "テスト").click(); await wait();
    assert.match(card().querySelector(".form-message").textContent, /認証に失敗/);
    page.done();
});
test("admin: agents and their permissions", async () => {
    const page = await admin();
    const { w, d, $, sent } = page;
    assert.equal($("agent-list").children.length, 3);
    assert.equal($("agent-save-bar").hidden, true);
    d.querySelector('[data-type="command"]').click();
    const added = $("agent-list").querySelector('[data-agent-id="agent-1"]');
    set(w, added.querySelector(".input-row input"), "C:\\my.exe");
    const claude = $("agent-list").querySelector('[data-agent-id="claude"]');
    byText(claude, "PC 全体").click();
    byText(claude, "確認しない").click();
    assert.match(claude.querySelector(".grant-warning").textContent, /確認なし/);
    assert.equal(claude.querySelector(".grant-warning").hidden, false);
    byText($("agent-list").querySelector('[data-agent-id="codex"]'), "外す").click();
    byText($("agent-delegation"), "自動で開始").click();
    assert.equal($("agent-save-bar").hidden, false);
    $("agent-save").click(); await wait();
    const body = sent("agents.save")[0][1];
    assert.deepEqual(body.agents.map(a => a.id), ["dsh", "claude", "agent-1"]);
    assert.deepEqual(body.agents[1].permission, { mode: "full-access", approval: "never", network: false });
    assert.deepEqual([body.agents[2].type, body.agents[2].executable, body.delegation], ["command", "C:\\my.exe", "auto"]);
    const { sanitizeAgentConfig } = require("../../app/src/main/service-validation.js");
    assert.equal(sanitizeAgentConfig(JSON.parse(JSON.stringify(body))).error, undefined);
    assert.deepEqual(page.errors, []);
    page.done();
});
test("admin: change a running plugin's permissions in one step", async () => {
    const page = await admin({ "plugins.disable": { ok: true, plugin }, "plugins.enable": { ok: true, plugin } });
    const card = page.$("plugin-list").querySelector(".plugin-card");
    const apply = card.querySelector('[data-action="apply-grants"]');
    assert.equal(apply.hidden, true);
    card.querySelectorAll("input.grant-switch")[1].click();
    assert.equal(apply.hidden, false);
    apply.click(); await wait(60);
    assert.deepEqual(page.calls.filter(c => /plugins\.(dis|en)able/.test(c[0])).map(c => [...c]), [["plugins.disable", "kei.x"], ["plugins.enable", "kei.x", ["focus.read", "focus.control"]]].map(([a, b, c]) => c ? [a, b, c] : [a, b]));
    page.done();
});

const DESKTOP = ["../shared/theme.js", "../shared/plugin-frames.js", "../shared/entry-icon.js", "surface-manager.js", "desktop.js", "display-settings.js", "public-text.js", "chat.js", "sessions.js", "reactions.js", "dialogue-rest.js", "task-proposal.js", "avatar.js", "film-settings.js", "ambience.js", "switch-animation.js"];
const turn = extra => ({ turnId: "t1", requestId: "r1", conversationId: "c", question: "やあ", reply: "こんにちは。", spokenReply: "こんにちは。", status: "completed", createdAt: Date.now() / 1000, ...extra });
async function desktop(extra = {}) {
    return load("desktop/index.html", DESKTOP, {
        status: { ok: true, status: { connected: true, pluginFeatures: [] } }, entries: { ok: true, entries: [] }, "capture.status": { ok: true, status: {} },
        "chat.state": { ok: true, active: "c", conversations: [] }, "chat.history": { ok: true, conversationId: "c", turns: [] }, "sessions.list": { ok: true, value: { sessions: [], running: 0, waiting: 0, finished: 0 } },
        "executors.list": { ok: true, executors: [{ id: "claude", name: "Claude", available: true, permission: { mode: "workspace-write", approval: "ask" } }] }, "chat.task.state": { ok: true, decision: null }, "chat.task.accept": { ok: true, decision: "accepted" },
        ...extra,
    });
}
test("desktop: the dialogue closes by itself, can be recalled, and waits for the pointer", async () => {
    const page = await desktop();
    const { w, $, emit } = page;
    let now = Date.now();
    w.Date.now = () => now;
    emit("chat.onTurn", { conversationId: "c", turn: turn({ status: "running", reply: null }) });
    emit("chat.onTurn", { conversationId: "c", turn: turn() });
    assert.ok($("subtitle").classList.contains("visible"));
    now += 4000; await wait(450);
    assert.equal($("subtitle").classList.contains("is-rested"), false);
    now += 60000; await wait(450);
    assert.equal($("subtitle").classList.contains("is-rested"), true);
    assert.equal($("user-echo").classList.contains("is-rested"), true);
    emit("chat.onTurn", { conversationId: "c", turn: turn() });      // a repeated update is not a new reply
    assert.equal($("subtitle").classList.contains("is-rested"), true);
    assert.equal($("dialogue-recall").hidden, false);
    $("dialogue-recall").click();
    assert.equal($("subtitle").classList.contains("is-rested"), false);
    now += 60000; await wait(450);
    emit("chat.onTurn", { conversationId: "c", turn: turn({ turnId: "t2", requestId: "r2", question: "次", status: "running", reply: null }) });
    assert.equal($("user-echo").classList.contains("is-rested"), false, "a new question shows again");
    now += 600000; await wait(450);
    assert.equal($("user-echo").classList.contains("is-rested"), false, "never while thinking");
    assert.deepEqual(page.errors, []);
    page.done();
});
test("desktop: the last session's reply does not reopen", async () => {
    const page = await desktop({ "chat.history": { ok: true, conversationId: "c", turns: [turn()] } });
    assert.equal(page.$("subtitle").classList.contains("is-rested"), true);
    page.done();
});
test("desktop: a proposal shows its full text and starts only on click", async () => {
    const page = await desktop();
    page.emit("chat.onTurn", { conversationId: "c", turn: turn({ task: { kind: "agent", agent: "claude", request: "README を要約" } }) });
    await wait();
    assert.equal(page.$("task-proposal").hidden, false);
    assert.match(page.$("task-proposal").textContent, /README を要約[\s\S]*作業フォルダのみ変更可/);
    assert.equal(page.sent("chat.task.accept").length, 0);
    byText(page.$("task-proposal"), "任せる").click(); await wait();
    assert.deepEqual(page.sent("chat.task.accept")[0].slice(1), ["t1", "claude"]);
    assert.equal(page.$("task-proposal").hidden, true);
    page.done();
});
test("desktop: an approval is answered with buttons", async () => {
    const page = await desktop();
    page.emit("sessions.onChanged", { sessions: [{ id: "k", title: "作業", executor: "Claude", status: "waiting_for_input", createdAt: 1, inputRequest: { id: "approval-1", kind: "approval", prompt: "Bash の許可\nls" } }], running: 0, waiting: 1, finished: 0 });
    const form = page.$("task-answer").querySelector("form");
    assert.equal(form.querySelector("input"), null);
    byText(form, "許可しない").click(); await wait();
    assert.deepEqual(page.sent("sessions.answer")[0].slice(1), ["k", "approval-1", "deny"]);
    page.done();
});

function stage(page, model = "vrm", sync = { state: "completed", completedSteps: [], skippedSteps: [{}] }, room = undefined) {
    const log = [];
    const api = { face: () => true, smile() {}, gesture: n => (log.push(["gesture", n]), true), snapshot: () => ({ model, room }),
        motion: { interrupt() {}, request: async s => (log.push(["request", s.motion, s.variant]), { state: "ready", done: Promise.resolve("completed") }),
            playSyncedSequence: async steps => (log.push(["synced", steps[0].motion]), sync), playSequence: async steps => (log.push(["plain", steps[0].motion]), { state: "completed", completedSteps: [{}] }) } };
    page.w.KeiCharacterStage = { get: () => api };
    return log;
}
const wave = turn({ performance: { face: "happy", motion: "none", body: [{ motion: "greeting-wave", speed: 1, strength: .9 }], source: "gesture-request" } });
test("desktop: a motion still plays when speech was unavailable", async () => {
    const page = await desktop();
    const log = stage(page);
    page.w.KeiVoice = { enabled: () => true, schedule: () => null, readReply() {} };
    page.emit("chat.onTurn", { conversationId: "c", turn: wave }); await wait();
    assert.deepEqual(log.filter(l => l[0] !== "gesture"), [["synced", "greeting-wave"], ["plain", "greeting-wave"]]);
    page.done();
});
test("desktop: a motion that already played is not repeated, and a user stop is respected", async () => {
    const page = await desktop();
    const log = stage(page, "vrm", { state: "completed", completedSteps: [{}], skippedSteps: [] });
    page.w.KeiVoice = { enabled: () => true, schedule: () => null, readReply() {} };
    page.emit("chat.onTurn", { conversationId: "c", turn: wave }); await wait();
    assert.equal(log.some(l => l[0] === "plain"), false);
    const other = await desktop();
    const log2 = stage(other, "vrm", { state: "cancelled", completedSteps: [], skippedSteps: [] });
    other.w.KeiVoice = { enabled: () => true, schedule: () => null, readReply() {} };
    other.emit("chat.onTurn", { conversationId: "c", turn: wave });
    other.d.dispatchEvent(new other.w.Event("kei:voice-stopped")); await wait();
    assert.equal(log2.some(l => l[0] === "plain"), false);
    page.done(); other.done();
});
test("desktop: choosing a character model loads it once", async () => {
    const id = "a".repeat(64);
    const page = await desktop({ "avatars.list": { ok: true, value: { active: null, items: [{ id, name: "X", version: 1 }] } }, "avatars.select": { ok: true, value: { active: id, items: [{ id, name: "X", version: 1 }] } }, "avatars.read": { ok: true, value: new Uint8Array([1, 2]) } });
    const selected = []; let shown = "bundled";
    page.w.KeiCharacterStage = { get: () => ({ snapshot: () => ({ model: "vrm", modelFingerprint: shown }), motion: { inspect: () => ({}) }, select: async (kind, bytes) => { selected.push([kind, bytes.byteLength]); shown = id; return true; } }) };
    set(page.w, page.$("avatar-select"), id, "change"); await wait(60);
    page.$("character-stage").dispatchEvent(new page.w.Event("kei:stage-character-changed")); await wait();
    assert.deepEqual(selected, [["vrm", 2]]);
    assert.deepEqual(page.errors, []);
    page.done();
});
test("admin: motion mode", async () => {
    const page = await admin();
    byText(page.$("motion-mode"), "用意された").click(); await wait();
    assert.deepEqual(page.sent("chatConfig.setPreferences")[0][1], { motionMode: "library" });
    page.done();
});
test("admin: the user adds an own embedding model, edits and deletes it", async () => {
    const formats = { embedding: [{ id: "openai-embeddings", label: "OpenAI" }, { id: "gemini-embeddings", label: "Gemini" }], vision: [{ id: "openai-chat", label: "OpenAI" }] };
    const value = (custom = [], selections = {}) => ({ capabilities: ["vision", "embedding"], selections, custom, customFormats: formats, providers: [{ pluginId: "kei.x", name: "X", capability: "embedding", models: ["preset"], enabled: true, requiresCredential: true },
        ...["vision", "embedding"].map(capability => ({ pluginId: "user.models", name: "追加したモデル", capability, models: custom.filter(c => c.capability === capability).map(c => c.id), enabled: true, requiresCredential: false, custom: true }))] });
    let stored = [];
    const page = await admin({ "models.list": () => ({ ok: true, value: value(stored) }),
        "models.saveCustom": body => { stored = [{ ...body, id: "abcdefabcdef", credentialPresent: true }]; return { ok: true, value: { id: "abcdefabcdef", models: value(stored) } }; },
        "models.select": (capability, s) => ({ ok: true, value: value(stored, { [capability]: { ...s, state: "ready" } }) }),
        "models.deleteCustom": () => { stored = []; return { ok: true, value: value() }; }, "models.testCustom": { ok: true, value: { ok: true, detail: 1024, latencyMs: 9 } }, "models.discoverCustom": { ok: true, value: { models: ["m"] } } });
    const { w, d, sent } = page;
    const card = () => d.querySelector('.model-card[data-capability="embedding"]');
    assert.ok(byText(d.querySelector('.model-card[data-capability="vision"]'), "モデルを追加"), "vision can be added too");
    byText(card(), "モデルを追加").click();
    const form = () => card().querySelector("form");
    const inputs = () => Object.fromEntries([...form().querySelectorAll(".field")].map(l => [l.firstChild.textContent, l.querySelector("input, select")]));
    set(w, inputs()["サービス"], "0", "change");
    set(w, inputs()["API キー"], "sk-x");
    set(w, inputs()["モデル名"], "my/own-model");
    byText(form(), "テスト").click(); await wait();
    assert.match(form().textContent, /1024 次元/);
    page.emit("plugins.onChanged"); await wait();
    assert.equal(inputs()["モデル名"].value, "my/own-model", "a refresh keeps what was typed");
    form().dispatchEvent(new w.Event("submit", { cancelable: true })); await wait(60);
    assert.deepEqual(sent("credentials.set")[0].slice(1), ["KEI_KEY_API_SILICONFLOW_CN", "sk-x"]);
    const body = sent("models.saveCustom")[0][1];
    assert.deepEqual([body.model, body.apiFormat, body.credentialRef, "key" in body], ["my/own-model", "openai-embeddings", "KEI_KEY_API_SILICONFLOW_CN", false]);
    assert.deepEqual(sent("models.select")[0].slice(1), ["embedding", { pluginId: "user.models", model: "abcdefabcdef", credentialRef: null }]);
    assert.match(card().querySelector(".model-current").textContent, /my\/own-model/);
    byText(card(), "編集").click();
    assert.equal(inputs()["URL"].value, "https://api.siliconflow.cn/v1");
    byText(form(), "キャンセル").click();
    byText(card(), "削除").click(); byText(card(), "本当に削除").click(); await wait();
    assert.equal(sent("models.deleteCustom").length, 1);
    assert.deepEqual(page.errors, []);
    page.done();
});


test("desktop: work started by itself shows no card and is announced", async () => {
    const page = await desktop({ "chat.task.state": { ok: true, decision: "accepted" } });
    page.emit("chat.onTurn", { conversationId: "c", turn: turn({ task: { kind: "agent", agent: "dsh", request: "数えて" } }) });
    page.emit("chat.task.onChanged", { turnId: "t1", decision: "accepted", auto: true, agent: "DSH" });
    await wait();
    assert.equal(page.$("task-proposal").hidden, true);
    assert.match(page.$("shell-toast").textContent, /DSH で作業を始めました/);
    page.done();
});
test("desktop: a told result replaces the generic line and is spoken", async () => {
    const page = await desktop();
    const spoken = [];
    page.w.KeiVoice = { enabled: () => true, schedule: () => null, readReply: text => spoken.push(text) };
    page.emit("sessions.onNotice", { kind: "succeeded", id: "k", title: "x", told: true });
    assert.equal(page.$("subtitle").classList.contains("is-aside"), false);
    const report = { title: "x", status: "succeeded" };
    page.emit("chat.onTurn", { conversationId: "c", turn: turn({ report, question: "作業の結果：x", status: "running", reply: null }) });
    page.emit("chat.onTurn", { conversationId: "c", turn: turn({ report, question: "作業の結果：x" }) });
    assert.deepEqual(spoken, ["こんにちは。"]);
    assert.match(page.$("subtitle-chinese").textContent, /こんにちは/);
    page.done();
});
test("desktop: the loading animation covers Live2D ⇄ VRM from start to first frame", async () => {
    const page = await desktop({ "presentation.status": { ok: true, value: { assets: { switching: { available: false } } } }, "presentation.asset": { ok: true, value: null } });
    const { w, d, $ } = page;
    const models = [...d.querySelectorAll("#character-controls [data-character-model]")];
    const load = async on => { for (const b of models) b.disabled = on; await wait(); };
    const pick = name => models.find(b => b.dataset.characterModel === name).dispatchEvent(new w.Event("click"));
    await load(true);
    assert.equal($("switch-overlay").hidden, true, "not over the opening screen");
    await load(false);
    pick("vrm"); await load(true);
    assert.equal($("switch-overlay").hidden, false);
    assert.equal($("switch-overlay").dataset.style, "halo");
    assert.match($("switch-overlay").textContent, /VRM/);
    await load(false);
    assert.equal($("switch-overlay").hidden, false, "stays for its minimum time");
    await wait(1900);
    assert.equal($("switch-overlay").hidden, true);
    pick("live2d"); await load(true);
    assert.equal($("switch-overlay").hidden, false, "back to Live2D as well");
    assert.match($("switch-overlay").textContent, /Live2D/);
    await load(false);
    await wait(1900);
    assert.equal($("switch-overlay").hidden, true);
    const settings = $("switch-settings");
    byText(settings, "波紋").click();
    set(w, settings.querySelector('input[type="text"]'), "しばらくお待ちを");
    pick("live2d"); await load(true);
    assert.deepEqual([$("switch-overlay").hidden, $("switch-overlay").dataset.style, $("switch-overlay").querySelector(".switch-text").textContent], [false, "pulse", "しばらくお待ちを"]);
    await load(false);
    byText(settings, "なし").click();
    await wait(1900);
    pick("vrm"); await load(true);
    assert.equal($("switch-overlay").hidden, true);
    assert.deepEqual(page.errors, []);
    page.done();
});
test("desktop: an own video is used, and without a file the built-in one", async () => {
    let asset = { type: "video/mp4", bytes: new Uint8Array([1]) };
    const page = await desktop({ "presentation.asset": () => ({ ok: true, value: asset }), "presentation.choose": { ok: true, value: { assets: { switching: { available: true, label: "my.mp4" } } } }, "presentation.status": { ok: true, value: { assets: {} } }, "presentation.remove": { ok: true, value: { assets: { switching: { available: false } } } } });
    page.w.URL.createObjectURL = () => "blob:x"; page.w.URL.revokeObjectURL = () => {}; page.w.HTMLMediaElement.prototype.play = () => Promise.resolve();
    const settings = page.$("switch-settings");
    byText(settings, "自分の動画").click(); await wait();
    byText(settings, "試す").click(); await wait();
    assert.equal(page.$("switch-overlay").querySelectorAll("video").length, 1);
    asset = null;
    byText(settings, "解除").click(); await wait();
    byText(settings, "試す").click(); await wait();
    assert.equal(page.$("switch-overlay").dataset.style, "halo");
    page.done();
});

test("desktop: light, hour, weather and quality are chosen in one place and remembered", async () => {
    const page = await desktop();
    const { w, $ } = page, box = $("film-settings"), film = w.KeiFilm, press = t => [...box.querySelectorAll("button")].find(b => b.textContent === t).click();
    assert.deepEqual([film.light(), film.glow(), film.ratio(), film.pipeline(), film.quality().ao], [true, .6, 1, true, 2]);
    const now = new Date(), clock = now.getHours() + now.getMinutes() / 60;
    assert.ok(Math.abs(((film.hour() - clock + 36) % 24) - 12) < .05, "the real time");
    assert.equal(Math.round(film.interval(false)), 33);
    assert.equal(Math.round(film.interval(true)), 17);
    assert.equal(Math.round(film.interval(false)), 17, "hair comes to rest first");
    press("夜");
    for (let t = 0; t < 80; t++) { film.hour(); await wait(60); if (Math.abs(film.hour() - 21.5) < .01) break; }
    assert.ok(Math.abs(film.hour() - 21.5) < .01, "glides to the chosen hour");
    press("雨");
    film.weather(); await wait(200);
    const passing = film.weather().rain;
    assert.ok(passing > 0 && passing < 1, "weather passes over");
    press("1日を早送り");
    assert.equal(film.snapshot().journey, true);
    press("早送りを止める");
    press("Eco");
    assert.deepEqual([film.ratio(), film.pipeline(), film.quality().mirror], [.5, false, 0]);
    await wait(1600);
    assert.equal(film.interval(false), 100);
    press("Ultra");
    w.dispatchEvent(new w.Event("blur"));
    assert.ok(film.interval(false) > 80, "calm behind other windows");
    w.dispatchEvent(new w.Event("focus"));
    press("以前の描画");
    assert.deepEqual([film.light(), film.glow(), film.pipeline()], [false, 0, false]);
    assert.deepEqual(JSON.parse(w.localStorage.getItem("kei-light")), { light: false, hour: "night", weather: "rain", glow: .6, load: "ultra", adapt: true, meter: false, daily: 1 });
    assert.deepEqual(page.errors, []);
    page.done();
});
test("desktop: a slow PC gets a smaller picture, a paused one does not, a quick one gets it back", async () => {
    const page = await desktop();
    const film = page.w.KeiFilm;
    film.interval(false);
    let t = 1000;
    const run = (n, ms) => { for (let i = 0; i < n; i++) film.painted(t += ms); };
    run(400, 33.3);
    run(50, 5000);
    assert.equal(film.ratio(), 1);
    run(200, 80);
    const small = film.ratio();
    assert.ok(small < 1);
    run(2000, 80);
    assert.equal(film.ratio(), .55);
    run(8000, 33.3);
    assert.equal(film.ratio(), 1);
    page.done();
});
test("desktop: a setting of the former version is carried over", async () => {
    const page = await desktop(), { w } = page;
    for (const [old, now] of [["light", "eco"], ["standard", "cinematic"], ["high", "ultra"], ["balanced", "balanced"], ["x", "cinematic"]]) {
        w.localStorage.setItem("kei-light", JSON.stringify({ load: old, hour: "dusk" }));
        w.eval("(function(){" + fs.readFileSync(path.join(RENDERER, "desktop/film-settings.js"), "utf8") + "})()");
        assert.deepEqual([w.KeiFilm.snapshot().load, w.KeiFilm.snapshot().hour], [now, "dusk"]);
    }
    page.done();
});

test("desktop: one kind of weather a day, in season, never twice running, and a choice of one's own stays", async () => {
    const page = await desktop(), { w, $ } = page, film = w.KeiFilm, count = {};
    let last = null;
    for (let i = 0; i < 1500; i++) {
        const at = h => new w.Date(2026, 11, 2 + i, h), kind = film.today(at(0));
        assert.equal(film.today(at(23)), kind, "the whole day");
        assert.notEqual(kind, last);
        const season = [11, 0, 1].includes(at(0).getMonth()) ? "winter" : [5, 6].includes(at(0).getMonth()) ? "rainy" : "rest";
        ((count[season] ??= {})[kind] ??= 0); count[season][kind]++;
        last = kind;
    }
    assert.ok(count.winter.snow > 20 && !count.rest.snow && !count.rainy.snow);
    assert.ok(count.rainy.rain > count.rainy.clear);
    assert.equal(film.snapshot().weather, "daily", "the new default");
    assert.ok($("film-settings").textContent.includes("の日です"));
    const reload = saved => { w.localStorage.setItem("kei-light", JSON.stringify(saved)); w.eval("(function(){" + fs.readFileSync(path.join(RENDERER, "desktop/film-settings.js"), "utf8") + "})()"); return w.KeiFilm.snapshot().weather; };
    assert.equal(reload({ weather: "clear" }), "daily", "the former default");
    assert.equal(reload({ weather: "clear", daily: 1 }), "clear");
    assert.equal(reload({ weather: "rain" }), "rain");
    page.done();
});
const sound = require(path.join(RENDERER, "desktop/ambience.js"));
test("ambience: every sound is clean, seamless and made in small pieces", () => {
    const rate = 24000;
    for (const name of Object.keys(sound.SOUNDS)) {
        const job = sound.SOUNDS[name](rate, sound.seeded(5));
        let r, pieces = 0;
        do { r = job.next(); pieces++; } while (!r.done);
        const [L, R] = r.value;
        let sum = 0, peak = 0, walk = 0;
        for (let i = 0; i < L.length; i++) { assert.ok(Number.isFinite(L[i]) && Number.isFinite(R[i]), name); sum += L[i] ** 2 + R[i] ** 2; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); if (i) walk = Math.max(walk, Math.abs(L[i] - L[i - 1])); }
        const rms = Math.sqrt(sum / L.length / 2);
        assert.ok(rms > .012 && rms < .13 && peak < .96, `${name} ${rms} ${peak}`);
        assert.ok(Math.abs(L[0] - L.at(-1)) <= walk, name + " seam");
        assert.ok(pieces > 30, name + " pieces " + pieces);
    }
});
test("ambience: each weather sounds like itself", () => {
    const none = { cover: 0, rain: 0, snow: 0, fog: 0, storm: 0 }, mix = (w, h = 12, m = 4) => sound.mixture({ ...none, ...w }, h, m);
    const top = m => Object.entries(m).filter(([n]) => n !== "air").sort((a, b) => b[1] - a[1])[0][0];
    assert.equal(top(mix({})), "birds");
    assert.equal(top(mix({}, 23, 8)), "crickets");
    assert.equal(mix({}, 23, 0).crickets, 0, "no crickets in winter");
    assert.equal(top(mix({ cover: .85 }, 23, 0)), "wind");
    assert.equal(top(mix({ cover: 1, rain: 1, fog: .12 })), "rain");
    assert.equal(top(mix({ cover: .95, snow: 1, fog: .15 })), "snow");
    assert.equal(top(mix({ cover: .6, fog: 1 })), "drip");
    const storm = mix({ cover: 1, rain: 1, storm: 1, fog: .1 });
    assert.ok(storm.heavy > .9 && storm.thunder === 1 && storm.wind > .5);
    for (const w of [{}, { cover: 1, rain: 1, storm: 1 }, { snow: 1, cover: 1 }, { fog: 1 }]) for (let h = 0; h < 24; h += .5) for (let m = 0; m < 12; m++) for (const v of Object.values(mix(w, h, m))) assert.ok(v >= 0 && v <= 1.2);
});
test("ambience: thunder follows a flash that is really drawn", async () => {
    const { lightning } = await import("data:text/javascript," + encodeURIComponent(fs.readFileSync(path.join(RENDERER, "character/light-model.js"), "utf8")));
    let heard = 0;
    for (let cell = 0; cell < 400; cell++) {
        const s = sound.strike(cell);
        if (!s) continue;
        heard++;
        assert.ok(lightning(1, s.at + .01) > .8, "flash");
        assert.ok(s.delay > 1 && s.delay < 6);
    }
    assert.ok(heard > 80 && heard < 250, String(heard));
});
test("desktop: the sound follows the weather, steps back for Kei and is silent for the microphone", async () => {
    const page = await desktop(), { w, $ } = page;
    const made = [], param = v => ({ value: v, setTargetAtTime(to) { this.value = to; } }), node = extra => ({ connect() {}, disconnect() {}, ...extra });
    let suspended = 0;
    w.AudioContext = class {
        constructor() { this.sampleRate = 4000; this.currentTime = 0; this.state = "running"; this.destination = node(); made.push(this); this.gains = []; this.sources = []; }
        createGain() { const g = node({ gain: param(1) }); this.gains.push(g); return g; }
        createDynamicsCompressor() { return node({ threshold: param(0), ratio: param(0), attack: param(0), release: param(0) }); }
        createStereoPanner() { return node({ pan: param(0) }); }
        createBuffer(_c, n, rate) { return { duration: n / rate, copyToChannel() {} }; }
        createBufferSource() { const s = node({ playbackRate: param(1), start() {}, stop() {} }); this.sources.push(s); return s; }
        async suspend() { this.state = "suspended"; suspended++; }
        async resume() { this.state = "running"; }
    };
    const press = t => [...$("film-settings").querySelectorAll("button")].find(b => b.textContent === t).click();
    w.document.body.dataset.presentationPhase = "idle";
    press("雨");
    for (let t = 0; t < 60 && !w.KeiAmbience.snapshot().playing.includes("rain"); t++) await wait(150);
    assert.ok(w.KeiAmbience.snapshot().playing.includes("rain"));
    assert.ok($("ambience-state").textContent.includes("窓を打つ雨"));
    const hush = made[0].gains[1].gain;
    $("character-stage").classList.add("is-voicing"); await wait(20);
    assert.equal(hush.value, .3);
    const badge = w.document.createElement("div"); badge.id = "manual-voice-recording"; badge.hidden = false; w.document.body.append(badge); await wait(20);
    assert.equal(hush.value, 0, "recording");
    badge.hidden = true; $("character-stage").classList.remove("is-voicing"); await wait(450);
    assert.equal(hush.value, 1);
    const box = $("ambience-settings").querySelector("input[type=checkbox]");
    box.click(); await wait(20);
    assert.equal(made[0].gains[0].gain.value, 0);
    assert.deepEqual(JSON.parse(w.localStorage.getItem("kei-ambience")), { on: false, volume: .4 });
    await wait(4600);
    assert.equal(suspended, 1, "no work while off");
    assert.equal(made.length, 1);
    assert.deepEqual(page.errors, []);
    page.done();
});

// ---- pages of plugins that work unseen, and the character
async function background({ allowed = true, entries } = {}) {
    const presented = [], requests = [];
    const list = entries ?? [{ pluginId: "a.b", id: "engine", slot: "background", title: "x" }, { pluginId: "a.b", id: "page", slot: "extensions", title: "y" }];
    const page = await desktop({ entries: { ok: true, entries: list }, "pages.open": { ok: true, frame: { tag: "t1", url: "about:blank", pluginId: "a.b", entryId: "engine", title: "x" } }, "pages.stageAllowed": allowed, "pages.companion": { ok: true, result: { state: "remark", text: "いい曲。", spokenReply: "いい曲。", face: "happy" } }, "pages.close": { ok: true } });
    const { w, $ } = page;
    w.KeiCharacterStage = { get: () => ({ present: (id, s) => { presented.push([id, s]); return s?.accessories !== "bad"; }, snapshot: () => ({ model: "vrm", visible: true, room: null }), motion: { request: async r => { requests.push(r); return { state: "ready", beat: { peakMs: 260 } }; } } }) };
    w.document.body.dataset.presentationPhase = "idle";
    w.eval(fs.readFileSync(path.join(RENDERER, "desktop/plugin-background.js"), "utf8"));
    await wait(80);
    const frame = w.document.querySelector("#plugin-background iframe"), answers = [];
    if (frame) frame.contentWindow.addEventListener("message", e => answers.push(e.data));
    const say = async (data, ms = 60) => { w.dispatchEvent(new w.MessageEvent("message", { data, origin: "null", source: frame.contentWindow })); await wait(ms); };
    return { ...page, frame, presented, requests, answers, say };
}
test("desktop: a background page is kept, unseen, and only with the permission it changes the character", async () => {
    const page = await background();
    assert.equal(page.w.document.querySelectorAll("#plugin-background iframe").length, 1, "only the background entry");
    assert.equal(page.frame.getAttribute("sandbox"), "allow-scripts allow-forms");
    await page.say({ type: "kei:stage", id: "1", state: { accessories: [{}], enter: { seconds: 1, keys: [] }, idle: "lounge" } }, 400);
    assert.equal(page.requests[0].motion, "hast.compose", "she puts it on herself");
    assert.equal(page.presented.at(-1)[0], "a.b");
    await page.say({ type: "kei:stage", id: "2", state: { accessories: [{}], sound: true } });
    assert.equal(page.requests.length, 1, "once");
    assert.ok(page.w.document.body.classList.contains("plugin-sound"));
    await page.say({ type: "kei:stage", id: "3", state: { accessories: "bad" } });
    assert.equal(page.answers.find(a => a.id === "3").error.code, "invalid_stage");
    for (const [id, state] of [["4", { script: "x" }], ["5", []], ["6", { accessories: ["x".repeat(40000)] }]]) { await page.say({ type: "kei:stage", id, state }); assert.equal(page.answers.find(a => a.id === id).error.code, "invalid_stage"); }
    page.$("character-stage").classList.add("is-voicing"); await wait(60);
    assert.ok(page.answers.some(a => a.type === "kei:shell" && a.speaking));
    page.$("character-stage").classList.remove("is-voicing"); await wait(20);
    const spokenLines = [], shown = [];
    page.w.KeiVoice = { enabled: () => true, readReply: t => spokenLines.push(t) }; page.w.KeiDialogue = { say: t => shown.push(t) };
    await page.say({ type: "kei:remark", id: "r1", data: { event: "x", facts: { a: "b" } } });
    assert.deepEqual([page.answers.find(a => a.id === "r1").result.said, spokenLines.at(-1), shown.at(-1)], [true, "いい曲。", "いい曲。"]);
    const opened = []; page.w.KeiShell.openPage = (...a) => (opened.push(a), true);
    await page.say({ type: "kei:open", id: "o1", entry: "page" });
    assert.equal(page.answers.find(a => a.id === "o1").error.code, "scope_denied", "not by itself");
    page.w.document.dispatchEvent(new page.w.CustomEvent("kei:room-prop", { detail: { owner: "other.plugin", id: "x" } }));
    page.w.document.dispatchEvent(new page.w.CustomEvent("kei:room-prop", { detail: { owner: "a.b", id: "cd" } })); await wait(30);
    assert.deepEqual(page.answers.filter(a => a.type === "kei:prop").map(a => a.id), ["cd"]);
    await page.say({ type: "kei:open", id: "o2", entry: "page" });
    assert.deepEqual([...opened], [["a.b", "page"]]);
    await page.say({ type: "kei:open", id: "o3", entry: "page" });
    assert.equal(page.answers.find(a => a.id === "o3").error.code, "scope_denied", "one click, one page");
    page.$("composer-input").value = "書きかけ";
    await page.say({ type: "kei:remark", id: "r2", data: {} });
    assert.equal(page.answers.find(a => a.id === "r2").result.code, "busy", "not while the user is writing");
    page.$("composer-input").value = "";
    page.emit("pages.onClosed", "t1", "plugin.disabled");
    assert.deepEqual(page.presented.at(-1), ["a.b", null], "everything goes back with the plugin");
    assert.equal(page.w.document.body.classList.contains("plugin-sound"), false);
    assert.deepEqual(page.errors, []);
    page.done();
    const denied = await background({ allowed: false });
    await denied.say({ type: "kei:stage", id: "1", state: { accessories: [] } });
    assert.equal(denied.answers.find(a => a.id === "1").error.code, "scope_denied");
    assert.deepEqual(denied.presented, []);
    denied.done();
});
// A plugin page with a host that answers; the page talks to its own window as its parent.
async function pluginPage(file, answer) {
    const html = fs.readFileSync(path.join(__dirname, "../../plugins/kei.music", file), "utf8"), vc = new VirtualConsole(), errors = [], calls = [];
    vc.on("jsdomError", e => { if (!/Not implemented/.test(e.message)) errors.push(e.message); });
    const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
        const made = [];
        w.URL.createObjectURL = b => { made.push(b); return "blob:x" + made.length; }; w.URL.revokeObjectURL = () => {};
        w.made = made;
        Object.defineProperty(w.HTMLMediaElement.prototype, "paused", { get() { return this._paused ?? true; } });
        Object.defineProperty(w.HTMLMediaElement.prototype, "duration", { get() { return 100; } });
        Object.defineProperty(w.HTMLMediaElement.prototype, "currentTime", { get() { return this._at ?? 0; }, set(v) { this._at = v; } });
        w.HTMLMediaElement.prototype.play = async function () { this._paused = false; this.dispatchEvent(new w.Event("playing")); };
        w.HTMLMediaElement.prototype.pause = function () { if (!this.paused) { this._paused = true; this.dispatchEvent(new w.Event("pause")); } };
        w.addEventListener("message", async e => { const d = e.data; if (!["kei:call", "kei:stage", "kei:situation", "kei:remark", "kei:open"].includes(d?.type)) return; calls.push(JSON.parse(JSON.stringify(d))); const r = await answer(d); w.dispatchEvent(new w.MessageEvent("message", { source: w, data: { type: "kei:result", id: d.id, ok: !(r instanceof Error), result: r, error: { code: r?.message } } })); });
    } });
    const w = dom.window, send = data => w.dispatchEvent(new w.MessageEvent("message", { source: w, data }));
    return { w, errors, calls, send, $: id => w.document.getElementById(id), done: () => w.close() };
}
const STATUS = { seq: 1, folder: "C:\\Music", scanning: false, error: null, count: 2, mode: true, autoplay: true, shuffle: false, tell: true, comments: "often", repeat: "all", volume: .6, playing: true, track: { id: "a", title: "朝の歌", artist: "ケイ", album: "", size: 4, mime: "audio/mpeg" }, next: { id: "b", title: "夜", artist: "", album: "", size: 4, mime: "audio/mpeg" }, position: 0, duration: 100, seek: 12, picking: false, message: null, canPick: true, idleSeconds: 20 };
test("music: the engine plays the bytes it is given, is quiet for Kei and the microphone, and dresses her", async () => {
    let status = { ...STATUS }, stopped = false;
    const p = await pluginPage("engine.html", async d => d.type === "kei:stage" ? {} : d.action === "status" ? status : d.action === "chunk" ? { data: Buffer.from(d.arguments.offset ? "cd" : "ab").toString("base64"), size: 4, end: d.arguments.offset > 0 } : {});
    await wait(500);
    const audio = p.$("audio");
    assert.equal(p.w.made[0].size, 4);
    assert.deepEqual([audio.paused, audio.currentTime], [false, 12], "goes on where it was");
    const wish = p.calls.filter(c => c.type === "kei:stage").at(-1).state;
    assert.deepEqual([wish.idle, wish.sound, wish.accessories[0].bone], ["lounge", true, "head"]);
    await wait(400); const loud = audio.volume;
    p.send({ type: "kei:shell", speaking: true, recording: false, ready: true }); await wait(900);
    assert.ok(audio.volume < loud * .4);
    p.send({ type: "kei:shell", speaking: false, recording: true, ready: true }); await wait(30);
    assert.equal(audio.paused, true);
    p.send({ type: "kei:shell", speaking: false, recording: false, ready: true }); await wait(30);
    assert.equal(audio.paused, false);
    audio.currentTime = 80; audio.dispatchEvent(new p.w.Event("timeupdate")); await wait(250);
    assert.ok(p.calls.some(c => c.action === "chunk" && c.arguments.id === "b"), "the next one is ready in time");
    audio.dispatchEvent(new p.w.Event("ended")); await wait(30);
    assert.deepEqual(p.calls.filter(c => c.action === "control").at(-1).arguments, { do: "ended", id: "a" });
    status = { ...STATUS, track: STATUS.next, seek: 0, mode: false };
    p.send({ type: "kei:event", topic: "music.changed", data: {} }); await wait(200);
    assert.equal(p.calls.filter(c => c.action === "chunk" && c.arguments.id === "b").length, 2, "not fetched again");
    assert.equal(p.calls.filter(c => c.type === "kei:stage").at(-1).state, null, "headphones off");
    audio.dispatchEvent(new p.w.Event("error")); await wait(30);
    assert.deepEqual(p.calls.filter(c => c.action === "control").at(-1).arguments, { do: "failed", id: "b" });
    assert.deepEqual(p.errors, []);
    p.done();
});
test("music: the page shows and controls what plays", async () => {
    const p = await pluginPage("page.html", async d => d.action === "library" ? { total: 2, tracks: [{ id: "a", title: "<b>朝</b>", artist: "ケイ", album: "", bad: false }, { id: "b", title: "夜", artist: "", album: "箱", bad: true }] } : d.action === "folder.pick" ? { error: "picker_unavailable" } : { ...STATUS });
    await wait(120);
    assert.equal(p.$("title").textContent, "朝の歌");
    assert.equal(p.$("list").children.length, 2);
    assert.equal(p.$("list").querySelector("b"), null, "names are text");
    assert.equal(p.$("list").children[0].getAttribute("aria-current"), "true");
    const last = () => { const c = p.calls.filter(x => x.action !== "status" && x.action !== "library").at(-1); return [c.action, c.arguments]; };
    p.$("play").click(); await wait(20); assert.deepEqual(last(), ["control", { do: "pause" }]);
    p.$("next").click(); await wait(20); assert.deepEqual(last(), ["control", { do: "next" }]);
    p.$("list").querySelectorAll("button")[1].click(); await wait(20); assert.deepEqual(last(), ["control", { do: "play", id: "b" }]);
    p.$("repeat").click(); await wait(20); assert.deepEqual(last(), ["settings", { repeat: "one" }]);
    p.$("folder").value = "D:\\曲"; p.$("folder-form").dispatchEvent(new p.w.Event("submit", { cancelable: true })); await wait(20); assert.deepEqual(last(), ["settings", { folder: "D:\\曲" }]);
    p.$("mode").click(); await wait(20); assert.deepEqual(last(), ["settings", { mode: false }]);
    p.$("pick").click(); await wait(20); assert.ok(p.$("note").textContent.includes("選択画面を開けません"));
    assert.deepEqual(p.errors, []);
    p.done();
});

test("music: the measure of a piece tells slow from fast, dark from bright, and where it swells", () => {
    const html = fs.readFileSync(path.join(__dirname, "../../plugins/kei.music/engine.html"), "utf8"), { listen, words } = new Function(html.slice(html.indexOf("function listen"), html.indexOf("const known = new Map")) + ";return { listen, words }")();
    const rate = 16000, make = (bpm, tone, shape) => { const x = new Float32Array(rate * 60), beat = 60 / bpm; for (let i = 0; i < x.length; i++) { const t = i / rate, p = t % beat; x[i] = shape(t / 60) * (.5 * Math.exp(-p * 9) * Math.sin(2 * Math.PI * tone * t) + .03 * Math.sin(2 * Math.PI * tone * 1.5 * t)); } return listen(x, rate); };
    const slow = make(72, 300, t => .2 + .8 * t), fast = make(128, 4000, () => .8);
    assert.ok(Math.abs(slow.bpm - 72) <= 2 && Math.abs(fast.bpm - 128) <= 2, slow.bpm + " " + fast.bpm);
    const a = words(slow), b = words(fast);
    assert.ok(a["速さ"].startsWith("ゆったり") && b["速さ"].startsWith("軽快"));
    assert.equal(a["流れ"], "終わりに向かって盛り上がる"); assert.equal(b["流れ"], "初めから終わりまで同じ調子");
    assert.ok(a["音の色"].startsWith("やわらか") && b["音の色"].startsWith("高い音"));
    assert.equal(listen(new Float32Array(rate * 30), rate), null, "silence has no character");
    assert.deepEqual(words(null), {});
});
test("music: Kei is told what she hears, and after a piece really heard she is asked for a word", async () => {
    let status = { ...STATUS, track: { ...STATUS.track, genre: "Jazz\u0000\n", record: "", year: "2020" } };
    const p = await pluginPage("engine.html", async d => d.type === "kei:remark" ? { said: true, text: "いい朝。" } : d.type !== "kei:call" ? {} : d.action === "status" ? status : d.action === "chunk" ? { data: "YWI=", size: 2, end: true } : {});
    await wait(500);
    const notes = () => p.calls.filter(c => c.type === "kei:situation").map(c => c.data), audio = p.$("audio");
    assert.ok(notes().at(-1).includes("聴いている") && notes().at(-1).includes("朝の歌") && notes().at(-1).includes("Jazz") && !/[\u0000-\u001f]/.test(notes().at(-1)));
    p.w.Math.random = () => 0;
    audio.dispatchEvent(new p.w.Event("ended")); await wait(60);
    p.w.eval("heard = { track: now.track, seconds: 3 }; finished()"); await wait(2700);
    assert.equal(p.calls.filter(c => c.type === "kei:remark").length, 0, "skipped pieces are not judged");
    p.w.eval("heard = { track: now.track, seconds: 90 }; finished()"); await wait(2800);
    const asked = p.calls.filter(c => c.type === "kei:remark");
    assert.equal(asked.length, 1);
    assert.deepEqual([asked[0].data.facts["曲名"], asked[0].data.facts["年"]], ["朝の歌", "2020"]);
    assert.ok(notes().at(-1).includes("いい朝。"), "she remembers what she said");
    p.w.eval("heard = { track: now.track, seconds: 90 }; finished()"); await wait(2700);
    assert.equal(p.calls.filter(c => c.type === "kei:remark").length, 1, "not after each one");
    status = { ...status, tell: false }; p.send({ type: "kei:event", topic: "music.changed" }); await wait(150);
    assert.ok(!notes().at(-1).includes("朝の歌"), "the name stays private");
    status = { ...status, mode: false }; p.send({ type: "kei:event", topic: "music.changed" }); await wait(150);
    assert.equal(notes().at(-1), null);
    assert.deepEqual(p.errors, []);
    p.done();
});

test("music: headphones only while she listens, not taken off for a short pause or the microphone", async () => {
    let status = { ...STATUS, playing: false };
    const p = await pluginPage("engine.html", async d => d.type !== "kei:call" ? {} : d.action === "status" ? status : d.action === "chunk" ? { data: "YWI=", size: 2, end: true } : {});
    const wish = () => p.calls.filter(c => c.type === "kei:stage").at(-1)?.state ?? null, turn = async playing => { status = { ...status, playing }; p.send({ type: "kei:event", topic: "music.changed" }); await wait(150); };
    await wait(400);
    assert.equal(wish(), null, "started, nothing plays");
    assert.equal(p.calls.filter(c => c.type === "kei:situation").at(-1)?.data ?? null, null);
    await turn(true);
    assert.equal(wish().accessories[0].bone, "head");
    p.send({ type: "kei:shell", speaking: false, recording: true, ready: true }); await wait(100);
    assert.ok(wish(), "the microphone"); p.send({ type: "kei:shell", speaking: false, recording: false, ready: true });
    await turn(false); await wait(1500); assert.ok(wish(), "a short pause");
    await turn(true); await wait(7200); assert.ok(wish(), "going on cancels it");
    await turn(false); await wait(8600);
    assert.equal(wish(), null, "off");
    assert.equal(p.calls.filter(c => c.type === "kei:situation").at(-1).data, null, "and she no longer says she listens");
    await turn(true); assert.ok(wish(), "and on again");
    assert.deepEqual(p.errors, []);
    p.done();
});

test("music: a press on the player lets her listen for its time, then the headphones come off; another press ends it at once", async () => {
    let status = { ...STATUS, playing: false, cd: true, cdOpen: true, cdSeconds: 1.2 };
    const p = await pluginPage("engine.html", async d => {
        if (d.type !== "kei:call") return {};
        if (d.action === "control") status = { ...status, playing: d.arguments.do === "play" ? true : d.arguments.do === "pause" ? false : status.playing };
        return d.action === "chunk" ? { data: "YWI=", size: 2, end: true } : ["status", "control"].includes(d.action) ? status : {};
    });
    await wait(400);
    const wish = () => p.calls.filter(c => c.type === "kei:stage").at(-1).state, lamp = () => wish().props[0].parts.some(x => x.glow === 1), dos = () => p.calls.filter(c => c.action === "control").map(c => c.arguments.do), audio = p.$("audio");
    assert.deepEqual([wish().accessories, wish().props[0].id, lamp(), wish().idle], [undefined, "cd", false, undefined], "only the player, dark");
    p.send({ type: "kei:prop", id: "other" }); await wait(50); assert.deepEqual(dos(), []);
    p.send({ type: "kei:prop", id: "cd" }); await wait(300);
    assert.equal(p.calls.find(c => c.type === "kei:open").entry, "player");
    assert.deepEqual([dos(), audio.paused, wish().accessories[0].bone, lamp(), wish().idle], [["play"], false, "head", true, "lounge"]);
    await wait(3200);
    assert.deepEqual([dos(), audio.paused, wish().accessories, lamp()], [["play", "pause"], true, undefined, false], "over, without the wait of a pause");
    p.send({ type: "kei:prop", id: "cd" }); await wait(300); p.send({ type: "kei:prop", id: "cd" }); await wait(1800);
    assert.deepEqual([dos().slice(2), audio.paused, wish().accessories], [["play", "pause"], true, undefined]);
    status = { ...status, cdOpen: false, count: 0 }; p.send({ type: "kei:event", topic: "music.changed" }); await wait(100);
    const before = p.calls.filter(c => c.type === "kei:open").length;
    p.send({ type: "kei:prop", id: "cd" }); await wait(100);
    assert.equal(p.calls.filter(c => c.type === "kei:open").length, before + 1, "without music the page asks for a folder");
    assert.equal(dos().length, 4);
    assert.deepEqual(p.errors, []);
    p.done();
});

// ---- Scene SDK, stage 1: activities, the user's table, things in the room
async function bound(extra = {}) {
    const page = await desktop({ entries: { ok: true, entries: [{ pluginId: "a.b", id: "page", slot: "extensions", title: "ミュージック", actions: [] }] }, ...extra });
    const { w } = page, directed = [], faces = [], clicks = [];
    w.KeiCharacterStage = { get: () => ({ snapshot: () => ({ model: "live2d" }), direct: d => directed.push(d), face: f => faces.push(f), gesture() {}, objects: () => [{ id: "monitor", label: "モニター" }, { id: "prop:a.b:cd", label: "CDプレーヤー" }] }) };
    w.KeiShell.openPage = (...a) => (clicks.push(a), true);
    for (const f of ["stage/activity.js", "stage/bindings.js", "stage/binding-settings.js"]) w.eval(fs.readFileSync(path.join(RENDERER, f), "utf8"));
    const box = w.document.createElement("section"); box.id = "binding-settings"; w.document.body.append(box);
    w.eval(fs.readFileSync(path.join(RENDERER, "stage/binding-settings.js"), "utf8"));
    return { ...page, directed, faces, clicks, sessions: (running, waiting = 0) => w.document.dispatchEvent(new w.CustomEvent("kei:sessions", { detail: { running, waiting, sessions: [] } })) };
}
test("scene: real work drives the performance the user bound to it, and nothing else does", async () => {
    const p = await bound(), { w } = p, last = () => JSON.parse(JSON.stringify(p.directed.at(-1)));
    await wait(50);
    assert.deepEqual(last(), { shot: "free" }, "the office no longer reads the task list by itself");
    p.sessions(1); await wait(30);
    assert.deepEqual(last(), { shot: "desk" });
    p.sessions(1, 1); await wait(30);
    assert.deepEqual(last(), { shot: "desk", waiting: true }, "waiting comes first");
    p.emit("sessions.onNotice", { kind: "succeeded", title: "x" }); p.sessions(0); await wait(30);
    assert.ok(w.KeiActivity.is("agent.succeeded"));
    assert.deepEqual(last(), { shot: "free" }, "a finished task has no performance unless one is bound");
    w.KeiBindings.bind("agent.succeeded", "office.cheer"); await wait(30);
    assert.deepEqual([last(), p.faces.at(-1)], [{ shot: "home" }, "happy"]);
    w.KeiBindings.bind("agent.running", "office.lounge"); p.sessions(1); await wait(30);
    assert.deepEqual(last(), { shot: "home" }, "the fresher news is shown first");
    w.KeiBindings.bind("agent.succeeded", "none"); await wait(30);
    assert.deepEqual(last(), { shot: "lounge" });
    w.document.dispatchEvent(new w.CustomEvent("kei:focus", { detail: { status: "running", phase: "focus" } }));
    w.KeiBindings.bind("agent.running", "none"); w.KeiBindings.bind("focus.running", "office.desk"); await wait(30);
    assert.deepEqual(last(), { shot: "desk" });
    w.KeiActivity.plugin("a.b", "music.playing", "音楽を聴いている"); w.KeiBindings.bind("plugin:a.b:music.playing", "office.lounge"); w.KeiBindings.bind("focus.running", "none"); await wait(30);
    assert.deepEqual(last(), { shot: "lounge" });
    w.KeiActivity.plugin("a.b", null); await wait(30);
    assert.deepEqual(last(), { shot: "free" });
    assert.ok(w.KeiActivity.is("agent.running"), "no performance ended a task");
    assert.deepEqual(p.errors, []);
    p.done();
});
test("scene: things in the room open what the user chose, and the table can be shared", async () => {
    const p = await bound(), { w, $ } = p;
    await wait(80);
    const box = $("binding-settings"), selects = [...box.querySelectorAll("select")];
    assert.ok(box.textContent.includes("エージェントが作業中") && box.textContent.includes("CDプレーヤー"));
    const cd = selects.find(s => s.getAttribute("aria-label") === "クリックしたときの動作" && s.closest(".binding-row").textContent.includes("CDプレーヤー"));
    assert.ok([...cd.options].some(o => o.value === "page:a.b/page" && o.text === "ミュージック を開く"));
    cd.value = "open:sessions"; cd.dispatchEvent(new w.Event("change"));
    assert.equal(w.KeiBindings.objectAction("prop:a.b:cd"), "open:sessions");
    let opened = 0; let b = w.document.getElementById("sessions-button"); if (!b) { b = w.document.createElement("button"); b.id = "sessions-button"; w.document.body.append(b); } b.addEventListener("click", () => opened++);
    assert.ok(w.KeiBindings.run("open:sessions")); assert.equal(opened, 1);
    assert.ok(w.KeiBindings.run("page:a.b/page")); assert.deepEqual([...p.clicks.at(-1)], ["a.b", "page"]);
    const shared = w.KeiBindings.export();
    w.KeiBindings.reset(); assert.equal(w.KeiBindings.objectAction("prop:a.b:cd"), "default");
    w.KeiBindings.import(shared); assert.equal(w.KeiBindings.objectAction("prop:a.b:cd"), "open:sessions");
    for (const bad of ['{"kind":"x"}', "nope"]) assert.throws(() => w.KeiBindings.import(bad));
    w.KeiBindings.import(JSON.stringify({ kind: "kei-bindings", version: 1, rules: { "agent.running": "<script>", "x y": "office.desk" }, objects: { monitor: "javascript:alert(1)", board: "page:a.b/page" } }));
    assert.deepEqual(JSON.parse(JSON.stringify(w.KeiBindings.table())), { rules: {}, objects: { board: "page:a.b/page" } }, "only known performances and actions are kept");
    assert.deepEqual(JSON.parse(w.localStorage.getItem("kei-bindings-v1")).objects, { board: "page:a.b/page" });
    assert.deepEqual(p.errors, []);
    p.done();
});
test("scene: a rule that names uninstalled content is kept and reported, and plays again when it returns", async () => {
    const p = await bound(), { w } = p;
    const performed = [];
    let scene = "me.cafe/cafe";
    w.KeiContent = { activeScene: () => scene };
    w.KeiCharacterStage = { get: () => ({ snapshot: () => ({ model: "generic" }), perform: s => performed.push(s), objects: () => [] }) };
    const list = [{ id: "me.cafe/typing", label: "タイピング", scene: "me.cafe/cafe", spec: { spot: "spot.desk", motion: { loop: "me.cafe/type" } } }];
    w.KeiBindings.register("content", list);
    w.KeiBindings.bind("agent.running", "me.cafe/typing");
    p.sessions(1); await wait(30);
    assert.equal(JSON.parse(JSON.stringify(performed.at(-1))).spot, "spot.desk");
    w.KeiBindings.register("content", []);              // the package was removed
    await wait(30);
    assert.equal(performed.at(-1), null, "nothing missing is played");
    assert.deepEqual(JSON.parse(JSON.stringify(w.KeiBindings.missing())), [{ activity: "agent.running", performance: "me.cafe/typing", content: "me.cafe" }]);
    assert.equal(w.KeiBindings.table().rules["agent.running"], "me.cafe/typing", "kept");
    w.KeiBindings.register("content", list); await wait(30);
    assert.equal(JSON.parse(JSON.stringify(performed.at(-1))).spot, "spot.desk", "back when installed again");
    scene = "office";
    assert.deepEqual(JSON.parse(JSON.stringify(w.KeiBindings.table().rules)), { "agent.waiting": "office.desk-asking", "agent.running": "office.desk" }, "each scene has its own table");
    assert.deepEqual(p.errors, []);
    p.done();
});

// ---- Acceptance: works made of parts by different authors; switching the way of drawing never stops the AI, agents, plugins.
const PACKS = [
    { id: "a.room", version: "1.0.0", title: "図書館", author: "A", missing: [], characters: [], motions: [], props: [], performances: [], looks: [],
      scenes: [{ id: "a.room/library", title: "図書館", file: "library.glb", home: "anchor.stand.home", camera: "camera.wide", idle: null, look: "universal.standard",
        anchors: [{ name: "anchor.seat.chair", type: "seat" }, { name: "anchor.stand.home", type: "stand" }], cameras: ["camera.wide"],
        objects: [{ name: "object.magic-book", label: "魔法の本", role: "agent-console" }, { name: "object.shelf", label: "本棚", role: "bookshelf" }] }],
      bindings: { roles: { bookshelf: "open:reading" }, rules: {}, objects: {} } },
    { id: "b.moves", version: "1.0.0", title: "読書", author: "B", missing: [], characters: [], scenes: [], looks: [],
      motions: [{ id: "b.moves/read", title: "読む", file: "read.vrma", loop: true }, { id: "b.moves/talk", title: "話す", file: "talk.vrma", loop: true }],
      props: [{ id: "b.moves/book", title: "本", file: "book.glb" }],
      performances: [{ id: "b.moves/reading", title: "椅子で読む", scene: null, anchor: { type: "seat" }, camera: "auto", motion: { loop: "b.moves/read" },
        hold: [{ prop: "b.moves/book", hand: "left", offset: [0, 0, 0], rotation: [0, 0, 0] }], talk: { motion: "b.moves/talk", look: "camera", overlay: "right-arm" } },
        { id: "b.moves/bed", title: "ベッドで寝る", scene: null, anchor: { type: "bed" }, motion: { loop: "b.moves/read" } }],
      bindings: { rules: { "agent.running": "b.moves/reading" }, objects: {}, roles: {} } },
    { id: "c.robo", version: "1.0.0", title: "ロボ", author: "C", missing: [], motions: [], props: [], scenes: [], performances: [], looks: [],
      characters: [{ id: "c.robo/robo", title: "ロボ", file: "robo.vrm", vrm: 1, expressions: ["happy", "blink"] }], bindings: { rules: {}, objects: {}, roles: {} } },
];
const CLIP = { version: 1, motion: "explain-open-palm", rate: 20, mask: ["rightUpperArm"], frames: [[[0, 0, 0, 1]], [[0, 0, 0, 1]], [[0, 0, 0, 1]]], beat: { peakMs: 50 } };
async function platform({ allowed = true, packs = PACKS } = {}) {
    const entries = [{ pluginId: "x.plan", id: "plan", slot: "renderer", title: "見取り図" }, { pluginId: "a.b", id: "engine", slot: "background", title: "engine" }, { pluginId: "kei.hastsec", id: "motion-provider", slot: "character-settings", title: "HAST" }];
    const reads = [], universal = { performs: [], looks: [], running: false, converse: [], overlays: [], props: [] }, hastCalls = [];
    const page = await desktop({ entries: { ok: true, entries }, "content.list": { ok: true, value: { items: packs } },
        "content.read": (id, file) => (reads.push([id, file]), { ok: true, value: new Uint8Array([7, 7, 7]) }),
        "characterAssets.read": { ok: true, value: new Uint8Array([1]) },
        "pages.open": (pluginId, entryId) => ({ ok: true, frame: { tag: pluginId === "x.plan" ? "t-plan" : pluginId === "kei.hastsec" ? "t-hast" : "t-bg", url: "about:blank", pluginId, entryId, title: entryId } }),
        "pages.call": (tag, m) => { hastCalls.push(m.action); return { ok: true, result: m.action === "catalog" ? { state: "ready", bones: ["hips", "rightUpperArm"] } : { state: "ready", clip: CLIP } }; },
        "pages.renderAllowed": allowed, "pages.stageAllowed": true, "chat.send": { ok: true, pending: true } });
    const { w } = page, presented = [], official = { visible: true };
    const realStage = { snapshot: () => ({ model: "vrm", visible: true, room: null }), setVisible: v => { official.visible = v; }, present: (id, s) => (presented.push([id, s]), true),
        face() {}, gesture() {}, direct() {}, objects: () => [], motion: { request: async () => ({ state: "ready" }) } };
    w.KeiCharacterStage = { get: () => realStage };
    w.KeiGenericStageModule = { LOOKS: [{ id: "universal.standard", title: "標準" }, { id: "universal.toon", title: "トゥーン" }], createStage: () => ({
        loadScene: async () => ({}), setCharacter: async () => ({}), defineMotion: async () => ({}), defineProp: async id => (universal.props.push(id), {}), resize() {}, start() { universal.running = true; }, stop() { universal.running = false; },
        setLook: id => (universal.looks.push(id), { ok: true }), perform: s => (universal.performs.push(s), true), face: () => true, gesture: () => true,
        converse: m => universal.converse.push(m), setFit: f => (universal.fits = [...(universal.fits ?? []), f], true), wear: ids => (universal.worn = ids, true), defineWearable: async id => (universal.wearables = [...(universal.wearables ?? []), id], {}),
        setTime: h => (universal.hour = h, {}), setMoves: m => (universal.moves = m), setDrawing: on => (universal.drawing = on),
        pose: () => ({ root: { position: [0, 0, 0], yaw: 0 }, bones: { head: [0, 0, 0, 1] }, expressions: {}, camera: { position: [0, 1, 3], quaternion: [0, 0, 0, 1], fov: 35 }, attached: [] }),
        expressions: () => ["happy", "blink", "mouthSmileLeft", "mouthSmileRight"], tryMotion: id => (universal.tried = id, true), body: () => ({ points: {}, headWidth: 0.16 }), overlay: clip => (universal.overlays.push(clip), Promise.resolve({ state: "completed" })), hastRig: bones => ({ bones }), vrm: () => ({ meta: { metaVersion: "1" } }),
        objects: () => [], pick: () => null, describe: () => ({ anchors: [], spots: [], cameras: ["camera.wide"], objects: [], screens: [] }), snapshot: () => ({}) }) };
    w.document.body.dataset.presentationPhase = "idle";
    for (const f of ["stage/activity.js", "stage/bindings.js", "stage/fit.js", "stage/works.js", "stage/content.js", "desktop/plugin-background.js"]) w.eval(fs.readFileSync(path.join(RENDERER, f), "utf8"));
    await wait(120);
    const frameOf = id => w.document.querySelector(`iframe[data-plugin-id="${id}"]`);
    const answers = [];
    const say = async (pluginId, data, ms = 60) => { w.dispatchEvent(new w.MessageEvent("message", { data, origin: "null", source: frameOf(pluginId).contentWindow })); await wait(ms); };
    const listen = pluginId => frameOf(pluginId).contentWindow.addEventListener("message", e => answers.push(JSON.parse(JSON.stringify(e.data))));
    return { ...page, reads, universal, official, presented, hastCalls, frameOf, say, answers, listen, sessions: (running, waiting = 0) => w.document.dispatchEvent(new w.CustomEvent("kei:sessions", { detail: { running, waiting, sessions: [] } })) };
}
test("works: parts by three authors fit through anchor types and roles; what is missing is shown, not lost", async () => {
    const W = require(path.join(RENDERER, "stage/works.js"));
    const w = W.create({ scene: "a.room/library", character: "c.robo/robo", packages: PACKS });
    assert.deepEqual(w.performances, ["b.moves/reading"], "the bed performance does not fit a room without a bed");
    assert.deepEqual(w.bindings.rules, { "agent.running": "b.moves/reading" });
    const c = W.check(w, PACKS);
    assert.ok(c.ok);
    assert.deepEqual(c.roles.map(r => [r.label, r.action]), [["魔法の本", "open:sessions"], ["本棚", "open:reading"]], "Kei's default for a role, then the scene author's");
    const mine = { ...w, bindings: { ...w.bindings, roles: { "agent-console": "open:focus" } } };
    assert.equal(W.check(mine, PACKS).roles[0].action, "open:focus", "the user's choice for a role in this work");
    assert.match(W.candidates("a.room/library", "c.robo/robo", PACKS).find(p => p.id === "b.moves/bed").reasons.join(), /bed/);
    const without = PACKS.filter(p => p.id !== "b.moves");
    const broken = W.check(w, without);
    assert.equal(broken.ok, false);
    assert.deepEqual(broken.missing, ["b.moves"]);
    const shared = W.exportWork(w, PACKS);
    assert.deepEqual(JSON.parse(shared).requires.map(r => r.id).sort(), ["a.room", "b.moves", "c.robo"]);
    const back = W.importWork(shared);
    assert.deepEqual([back.scene, back.character, back.performances], [w.scene, w.character, w.performances]);
    assert.throws(() => W.importWork(JSON.stringify({ kind: "kei-work", format: 1, scene: "../x", character: "kei" })));
});
test("acceptance: a work from three authors; reading, spoken to, live gesture, back — and Official → Universal → External → back", async () => {
    const p = await platform(), { w, $ } = p, C = w.KeiContent;
    assert.equal(C.mode(), "official");
    p.listen("a.b");
    await p.say("a.b", { type: "kei:stage", id: "s1", state: { accessories: [], activity: "music.playing", activityLabel: "音楽" } });
    assert.ok(w.KeiActivity.is("plugin:a.b:music.playing"));
    await C.create({ title: "図書館のロボ", scene: "a.room/library", character: "c.robo/robo" }); await wait(80);
    assert.equal(C.mode(), "universal");
    assert.equal(p.official.visible, false, "the official renderer rests");
    assert.deepEqual(p.universal.props, ["b.moves/book"], "the prop of another author's performance is loaded");
    // Real agent work starts the reading performance (the motion author's suggestion).
    p.sessions(1); await wait(60);
    const reading = JSON.parse(JSON.stringify(p.universal.performs.at(-1)));
    assert.deepEqual([reading.anchor.type, reading.talk.overlay, reading.hold[0].prop], ["seat", "right-arm", "b.moves/book"]);
    // Spoken to: the talk layer hears it.
    const echo = w.document.getElementById("user-echo") ?? w.document.body.appendChild(Object.assign(w.document.createElement("div"), { id: "user-echo" }));
    echo.classList.add("is-waiting"); await wait(400);
    assert.equal(p.universal.converse.at(-1), "listening");
    echo.classList.remove("is-waiting"); await wait(400);
    assert.equal(p.universal.converse.at(-1), null);
    // The conversation's live gestures go to HAST-SEC and are laid over the fixed motion.
    const stage = w.KeiCharacterStage.get($("character-stage"));
    assert.equal(stage.snapshot().model, "vrm", "the conversation sees a body it can move");
    // The same object each time: bindings.js compares it, so it does not play again every 1.5 s.
    assert.equal(w.KeiCharacterStage.get($("character-stage")), stage);
    const before = p.universal.performs.length; await wait(1700);
    assert.equal(p.universal.performs.length, before, "nothing played again while nothing changed");
    const out = await stage.motion.playSequence([{ motion: "explain-open-palm", speed: 1, strength: 1 }], {});
    assert.deepEqual(JSON.parse(JSON.stringify([out.state, out.completedSteps, p.universal.overlays.length])), ["completed", [0], 1]);
    assert.deepEqual(p.hastCalls, ["catalog", "solve"]);
    // AI: the conversation is sent as always.
    $("composer-input").value = "こんにちは";
    $("composer").dispatchEvent(new w.Event("submit", { cancelable: true })); await wait(30);
    assert.ok(p.calls.some(c => c[0] === "chat.send" && c[1] === "こんにちは"));
    // The magic book is the agents' console in this work.
    let opened = 0; w.document.getElementById("sessions-button").addEventListener("click", () => opened++);
    // Another way of drawing: an external renderer page.
    await C.chooseLook("external:x.plan/plan"); await wait(80);
    assert.equal(C.mode(), "external");
    assert.equal(p.universal.drawing, false, "only one renderer draws; the universal stage keeps her moving for the pose");
    p.listen("x.plan");
    await p.say("x.plan", { type: "kei:render-ready", id: "r1" });
    const scene = p.answers.find(a => a.id === "r1").result;
    assert.deepEqual([scene.api - 1, scene.work.title, scene.scene.file, scene.character.file, scene.props[0].file, scene.performances[0].talk.overlay], [1, "図書館のロボ", "library.glb", "robo.vrm", "book.glb", "right-arm"]);
    assert.equal(JSON.stringify(scene).includes("こんにちは"), false, "no conversation in what a renderer gets");
    await wait(300);
    const state = p.answers.filter(a => a.type === "kei:render" && a.kind === "state").at(-1)?.state;
    assert.equal(state?.performance?.anchor?.type, "seat");
    assert.ok(state.activity.includes("agent.running") && state.activity.includes("plugin:a.b:music.playing"));
    for (const [id, ask, ok] of [["r2", { package: "b.moves", file: "book.glb" }, true], ["r3", { package: "other.pack", file: "x.glb" }, false], ["r4", { official: "character" }, false]]) {
        await p.say("x.plan", { type: "kei:render-read", id, ...ask });
        assert.equal(p.answers.find(a => a.id === id).ok, ok, id);
    }
    await p.say("x.plan", { type: "kei:render-pick", id: "r6", object: "a.room/library:object.magic-book" });
    await p.say("x.plan", { type: "kei:render-pick", id: "r7", object: "a.room/library:object.secret" });
    assert.equal(opened, 1); assert.equal(p.answers.find(a => a.id === "r7").error.code, "invalid_request");
    // Render API v2: the exact pose, ten times a second.
    await wait(250);
    const poses = p.answers.filter(a => a.type === "kei:render" && a.kind === "pose");
    assert.ok(poses.length >= 1 && poses.at(-1).pose.bones.head && poses.at(-1).pose.camera.fov === 35);
    // Live gestures reach an external renderer as state.
    await stage.motion.playSequence([{ motion: "explain-open-palm" }], {}); await wait(300);
    assert.equal(p.answers.filter(a => a.kind === "state").at(-1).state.overlay.clip.motion, "explain-open-palm");
    // Everything still runs under the external renderer.
    p.sessions(1, 1); await wait(350);
    assert.ok(p.answers.filter(a => a.kind === "state").at(-1).state.activity.includes("agent.waiting"));
    $("composer-input").value = "まだいる？";
    $("composer").dispatchEvent(new w.Event("submit", { cancelable: true })); await wait(30);
    assert.ok(p.calls.some(c => c[0] === "chat.send" && c[1] === "まだいる？"));
    await p.say("a.b", { type: "kei:stage", id: "s3", state: { accessories: [] } });
    assert.equal(p.answers.find(a => a.id === "s3")?.ok, true);
    // A renderer that fails hands the picture back to the universal renderer; the choice stays.
    await p.say("x.plan", { type: "kei:render-error", id: "r8", message: "GPU lost" }); await wait(40);
    assert.equal(C.mode(), "universal"); assert.ok(p.universal.running); assert.equal(p.universal.drawing, true);
    assert.match(C.notice(), /GPU lost/);
    assert.equal(C.look(), "external:x.plan/plan", "kept, to try again");
    // Back to the official office.
    await C.choose(null); await wait(40);
    assert.equal(C.mode(), "official"); assert.equal(p.official.visible, true);
    assert.deepEqual(p.errors, []);
    p.done();
});
test("acceptance: a work whose parts are missing waits, keeps its choices, and returns when they are installed", async () => {
    const p = await platform({ packs: PACKS.filter(x => x.id !== "a.room") }), { w } = p, C = w.KeiContent;
    const shared = JSON.stringify({ kind: "kei-work", format: 1, title: "もらった作品", scene: "a.room/library", character: "c.robo/robo", performances: ["b.moves/reading"], look: "universal.toon", bindings: { rules: { "agent.running": "b.moves/reading" }, objects: {}, roles: { "agent-console": "open:focus" } } });
    await C.importWork(shared); await wait(60);
    assert.equal(C.mode(), "official");
    assert.match(C.notice(), /a\.room/);
    assert.equal(C.works()[0].bindings.roles["agent-console"], "open:focus", "kept");
    p.done();
});
test("acceptance: a renderer without the permission gets nothing and the universal renderer stays", async () => {
    const p = await platform({ allowed: false });
    const { w } = p, C = w.KeiContent;
    await C.create({ scene: "a.room/library", character: "c.robo/robo" }); await wait(60);
    await C.chooseLook("external:x.plan/plan"); await wait(60);
    p.listen("x.plan");
    await p.say("x.plan", { type: "kei:render-ready", id: "r1" });
    assert.equal(p.answers.find(a => a.id === "r1").error.code, "scope_denied");
    await wait(600);
    assert.equal(C.mode(), "universal");
    assert.match(C.notice(), /許可/);
    p.done();
});

test("model: faces the conversation asks for are made of what each character has; the user's choice wins", () => {
    const F = require(path.join(RENDERER, "stage/fit.js"));
    const presets = F.autoFaces(["happy", "sad", "angry", "relaxed", "surprised", "aa", "blink"]);
    assert.deepEqual(presets.smallSmile, [["happy", 0.35]]);
    assert.deepEqual(presets.shout, [["angry", 0.6], ["aa", 0.6]]);
    const arkit = F.autoFaces(["mouthSmileLeft", "mouthSmileRight", "cheekSquintLeft", "cheekSquintRight", "happy"]);
    assert.deepEqual(arkit.happy, [["happy", 1]], "an expression of the same name first");
    assert.deepEqual(arkit.smallSmile, [["mouthSmileLeft", 0.35], ["mouthSmileRight", 0.35]], "then ARKit shapes");
    assert.equal(F.autoFaces(["blink"]).sad, null, "nothing fits: shown as such");
    const f = F.resolve({ faces: { happy: [["joyful", 1]], sad: null, bogus: [["x", 1]] }, armSpread: 90, points: { eyes: [0, 1, 0], nose: [0, 0, 0] } }, ["happy", "sad"]);
    assert.deepEqual([f.faces.happy, f.faces.sad, f.faces.bogus, f.armSpread, f.points.eyes, f.points.nose], [[["joyful", 1]], null, undefined, 35, [0, 0.2, 0], undefined]);
});
test("model: fitting follows the character, is shared with a work, and wearables are part of the work", async () => {
    const packs = [...PACKS, { id: "d.acc", version: "1.0.0", title: "小物", author: "D", missing: [], characters: [], motions: [], props: [], scenes: [], performances: [], looks: [],
        wearables: [{ id: "d.acc/glasses", title: "眼鏡", file: "glasses.glb", attach: "eyes", bone: "head", offset: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }], bindings: { rules: {}, objects: {}, roles: {} } }];
    const p = await platform({ packs }), { w } = p, C = w.KeiContent;
    const work = await C.create({ scene: "a.room/library", character: "c.robo/robo" }); await wait(60);
    await C.setWear(["d.acc/glasses"]); await wait(30);
    assert.deepEqual([...p.universal.wearables], ["d.acc/glasses"]);
    assert.deepEqual([...p.universal.worn], ["d.acc/glasses"]);
    assert.ok(C.report().items.some(i => i.part === "wear" && /眼鏡（eyes）/.test(i.message)));
    C.setFit({ armSpread: 8, faces: { happy: [["mouthSmileLeft", 1]] } });
    const applied = p.universal.fits.at(-1);
    assert.deepEqual(JSON.parse(JSON.stringify([applied.armSpread, applied.faces.happy, applied.faces.smallSmile])), [8, [["mouthSmileLeft", 1]], [["mouthSmileLeft", 0.35], ["mouthSmileRight", 0.35]]], "the user's face over the automatic ones");
    const shared = JSON.parse(C.exportWork(work.id));
    assert.equal(shared.fit.armSpread, 8);
    assert.deepEqual(shared.wear, ["d.acc/glasses"]);
    assert.ok(shared.requires.some(r => r.id === "d.acc"));
    assert.ok(await C.tryMotion("b.moves/read")); assert.equal(p.universal.tried, "b.moves/read");
    // Another work with the same character uses the same fit.
    await C.create({ scene: "a.room/library", character: "c.robo/robo" }); await wait(60);
    assert.equal(p.universal.fits.at(-1).armSpread, 8);
    // A received work brings its fit only for a character the user has not fitted.
    w.localStorage.removeItem("kei-fit-v1");
    assert.deepEqual(p.errors, []);
    p.done();
});

test("scene: a chained performance fits only where all its places are; moving without a walk is a cut", () => {
    const W = require(path.join(RENDERER, "stage/works.js"));
    const seq = { id: "b.moves/break", title: "一息", scene: null, moves: { walk: "b.moves/read" }, steps: [
        { anchor: { type: "window" }, via: ["anchor.walk.nowhere"], motion: { loop: "b.moves/read" }, seconds: 5 }, { anchor: { type: "seat" }, motion: { loop: "b.moves/read" } }] };
    const packs = PACKS.map(p => p.id === "b.moves" ? { ...p, performances: [...p.performances, seq] } : p);
    const without = W.candidates("a.room/library", "c.robo/robo", packs).find(p => p.id === "b.moves/break");
    assert.deepEqual([without.ok, without.reasons], [false, ["部屋に「window」の場所がない"]]);
    const withWindow = packs.map(p => p.id === "a.room" ? { ...p, scenes: [{ ...p.scenes[0], anchors: [...p.scenes[0].anchors, { name: "anchor.window.view", type: "window" }] }] } : p);
    const fits = W.candidates("a.room/library", "c.robo/robo", withWindow).find(p => p.id === "b.moves/break");
    assert.equal(fits.ok, true);
    assert.match(fits.notes.join(), /通り道 anchor\.walk\.nowhere がない/);
    const noWalk = withWindow.map(p => p.id === "b.moves" ? { ...p, performances: p.performances.map(x => x.id === seq.id ? { ...x, moves: {} } : x) } : p);
    assert.match(W.candidates("a.room/library", "c.robo/robo", noWalk).find(p => p.id === "b.moves/break").notes.join(), /歩くモーションがない/);
    assert.deepEqual(W.motionsOf(seq).sort(), ["b.moves/read", "b.moves/read", "b.moves/read"]);
});

test("render: a look is tuned on the picture, saved as base + tuning, shared, and waits for a missing base", async () => {
    const packs = PACKS.map(p => p.id === "a.room" ? { ...p, looks: [{ id: "a.room/sepia", title: "セピア", base: "standard", grade: { saturation: 0.3 }, passes: [], materials: [] }] } : p);
    const p = await platform({ packs }), { w } = p, C = w.KeiContent;
    await C.create({ scene: "a.room/library", character: "c.robo/robo" }); await wait(60);
    await C.chooseLook("a.room/sepia"); await wait(20);
    C.tuneLook({ exposure: 1.4 }); C.tuneLook({ grade: { vignette: 0.5 } }); C.tuneLook({ sun: { angle: 60 } });
    const live = JSON.parse(JSON.stringify(p.universal.looks.at(-1)));
    assert.deepEqual([live.exposure, live.grade.saturation, live.grade.vignette, live.sun.angle], [1.4, 0.3, 0.5, 60], "the pack's look with the tuning on top, on screen at once");
    assert.equal(C.look(), "a.room/sepia", "nothing saved yet");
    const saved = await C.saveLook("夕暮れのセピア");
    assert.equal(C.look(), saved.id);
    assert.deepEqual(JSON.parse(JSON.stringify(saved.tune)), { exposure: 1.4, grade: { vignette: 0.5 }, sun: { angle: 60 } });
    const shared = JSON.parse(C.exportLook(saved.id));
    assert.deepEqual([shared.kind, shared.basedOn, shared.requires[0].id], ["kei-look", "a.room/sepia", "a.room"]);
    // Received by someone without the room's package: listed as waiting for it.
    C.removeLook(saved.id);
    const got = await C.importLook(JSON.stringify({ ...shared, basedOn: "z.other/look" }));
    assert.match(C.looks().find(l => l.id === got.id).title, /未導入/);
    assert.throws(() => JSON.parse("x"));
    await assert.rejects(C.importLook(JSON.stringify({ kind: "kei-look", version: 1, basedOn: "../../x" })));
    C.discardLook();
    assert.deepEqual(p.errors, []);
    p.done();
});

test("cinematic: a work's performances play as their official equivalents, and the official room's things follow its roles", async () => {
    const page = await bound(), { w } = page, directed = [];
    let mode = "cinematic";
    const work = { id: "w1", performances: ["kei.official-office/desk"], bindings: { rules: { "agent.running": "kei.official-office/desk" }, objects: {}, roles: {} } };
    w.KeiContent = { activeScene: () => "work", activeWork: () => work, saveWork() {}, mode: () => mode, cinematicAction: id => id === "monitor" ? "open:focus" : null };
    w.KeiCharacterStage = { get: () => ({ snapshot: () => ({ model: "vrm" }), direct: d => directed.push(d), face() {}, gesture() {}, objects: () => [] }) };
    w.KeiBindings.register("content", [{ id: "kei.official-office/desk", label: "机", scene: null, spec: { anchor: { type: "desk" }, cinematic: "office.desk" } }]);
    page.sessions(1); await wait(40);
    assert.deepEqual(JSON.parse(JSON.stringify(directed.at(-1))), { shot: "desk" });
    assert.equal(w.KeiBindings.objectAction("monitor"), "open:focus", "the work's role for the official monitor");
    assert.equal(w.KeiBindings.objectAction("board"), "default");
    assert.deepEqual(page.errors, []);
    page.done();
});

// Windows report 2026-12-03: buttons shown as "[object HTMLButtonElement]", prompt() missing in Electron,
// a plugin page called "未導入" on one screen while it opens from the other, no way back after an external renderer failed.
test("works page: every button is a button, a look is named in place, plugin pages are the same everywhere, a failed renderer can be retried", async () => {
    const page = await bound(), { w } = page, calls = [];
    let fellBack = false, mine = false, listeners = [];
    const work = { id: "w1", title: "図書館", scene: "s/room", character: "kei", bindings: { objects: { book: "page:a.b/page", lamp: "page:x.y/gone" } } };
    w.KeiWorks = { ROLE_NAMES: { book: "本" } };
    w.KeiContent = {
        works: () => [work], activeId: () => "w1", activeWork: () => work, report: () => ({ items: [], roles: [{ id: "book", label: "魔法の本", role: "book" }, { id: "lamp", label: "ランプ", role: null }] }),
        thumbnails: () => ({}), notice: () => "", looks: () => [{ id: "universal.standard", title: "汎用：標準", mode: "universal" }, { id: "external:b/x", title: "外部：Blender", mode: "external" }],
        look: () => (fellBack ? "external:b/x" : "universal.standard"), chooseLook: id => calls.push(["look", id]), time: () => ({ hour: 12, value: "auto" }), setTime() {},
        packages: () => [{ id: "s", title: "部屋", scenes: [{ id: "s/room", title: "部屋" }], characters: [] }], onChange: fn => listeners.push(fn), fit: () => null, mode: () => "universal",
        lookSpec: () => ({ id: mine ? "mine/1" : "universal.standard", own: mine, spec: { exposure: 1 }, draft: { exposure: 2 } }), tuneLook: () => ({ ok: true }),
        saveLook: async t => { calls.push(["save", t]); mine = true; }, discardLook() {}, looks2: null,
        candidates: () => [{ id: "s/read", title: "読む", ok: true, notes: [], reasons: [] }],
        create: async x => (calls.push(["create", x.scene, x.character]), { id: "w2", performances: ["s/read"] }), update: async (...a) => calls.push(["update", ...a]),
        addZip: async () => calls.push(["zip"]), addPackage: async () => calls.push(["folder"]), linkFolder: async () => calls.push(["link"]),
        fellBack: () => fellBack, retryLook: async () => calls.push(["retry"]),
    };
    w.prompt = () => { throw new Error("prompt() is not supported."); };
    const box = w.document.getElementById("content-settings"); box.replaceChildren();
    w.eval(fs.readFileSync(path.join(RENDERER, "stage/content-settings.js"), "utf8"));
    const buttons = () => [...box.querySelectorAll("button")];
    const press = text => { const b = buttons().find(x => x.textContent === text); assert.ok(b, `button ${text} in ${buttons().map(x => x.textContent).join("|")} / ${box.textContent.slice(0, 300)}`); b.click(); };
    assert.deepEqual(page.errors, []); assert.ok(!box.textContent.includes("[object"), "no element shown as text");
    for (const t of ["パーツを追加…（zip）", "パーツを追加…（フォルダ）", "制作中のフォルダをつなぐ…（変更をすぐ反映）"]) press(t);
    // A new work from nothing but chosen parts.
    press("新しい作品をつくる…");
    assert.ok(!box.textContent.includes("[object"));
    // Kei Studio opens from here, in its own window.
    const before = page.calls.length;
    press("キャラクター（Model）"); await wait(10);
    assert.ok(page.calls.slice(before).some(c => c[0] === "studio.open" && c[1] === "model"), JSON.stringify(page.calls.slice(before)));
    press("この組み合わせで作る"); await wait(20);
    assert.deepEqual(calls.filter(c => c[0] !== "studio").slice(0, 5).map(c => c[0]), ["zip", "folder", "link", "create", "update"]);
    // The look: named right here, never with prompt().
    buttons().find(b => b.textContent.includes("見た目を調整")).click();
    press("この見た目を保存…");
    const name = box.querySelector('input[aria-label="見た目の名前"]'); assert.ok(name);
    name.value = "夕方の図書館"; name.dispatchEvent(new w.Event("input"));
    press("保存"); await wait(20);
    assert.deepEqual(calls.find(c => c[0] === "save"), ["save", "夕方の図書館"]);
    // The same plugin page list as 演出と機能のつながり; a page that is gone says why.
    const selects = [...box.querySelectorAll('select[aria-label="クリックしたときの動作"]')];
    assert.equal(selects[0].selectedOptions[0].textContent, "ミュージック を開く");
    assert.match(selects[1].selectedOptions[0].textContent, /無効か未導入/);
    // After an external renderer failed: try again with the same work.
    fellBack = true; listeners.forEach(fn => fn());
    press("もう一度試す"); await wait(10);
    assert.deepEqual(calls.at(-1), ["retry"]);
    assert.deepEqual(page.errors, []);
    page.done();
});
