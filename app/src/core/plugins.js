"use strict";
// Plugins written by an agent (or a person) in Kei Studio, checked, tried, packed and put into Kei Desktop
// (docs/sdk/STUDIO-PLUGINS.md; claude-p13-agent-plugin-authoring-spec.md). Registered on the core by registerPlugins(core).
//   <project>/plugins/<id>/            the plugin being written (metadata.yaml, main.py, pages)
//   <project>/build/plugins/<id>-<v>.zip  what plugin_build made (read back as Kei installs it)
//   <data>/kei-host/plugins/<id>       installed in Kei Desktop (state.json: enabled, grants)
// Kei's own rules are checked with Kei's own code: host/kei_host/package.py (through plugin-check.py) and the page
// broker's entry check (main/page-protocol.js). Trying a plugin runs its Python (risk exec); putting one into Kei
// (deploy) or taking one out (destructive) waits for a person or the run's permission, and can be undone.
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { writeZip } = require("../main/zip");
const { validateEntryMetadata } = require("../main/page-protocol");
const { fail } = require("./docs");

const ROOT = path.resolve(__dirname, "../../..");
const HOST = path.join(ROOT, "host");
const CHECK = path.join(__dirname, "plugin-check.py");
const ID = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*){1,7}$/;
const PART = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;
const RESERVED = new Set(["CON", "PRN", "AUX", "NUL", ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(i => [`COM${i}`, `LPT${i}`])]);
// Scopes that reach the user's conversations, MCP servers, screen and files: never granted unless asked for by name.
const HIGH = ["mcp.call", "chat.ask", "vision.describe", "attachments.read"];
const TEXT_LIMIT = 256 * 1024, READ_LIMIT = 64 * 1024;
const own = id => typeof id === "string" && ID.test(id) && id.split(".").every(p => !RESERVED.has(p.toUpperCase()));
const official = id => /^kei\./.test(id);

// A path inside a plugin as Kei's package rules allow it (host/kei_host/package.py archive_path).
function pluginPath(rel) {
    if (typeof rel !== "string" || !rel || rel.length > 200) throw fail("invalid_request", `path ${rel}`);
    const parts = rel.split("/");
    if (parts.length > 4 || parts.some(p => !PART.test(p) || p.endsWith(".") || RESERVED.has(p.split(".")[0].toUpperCase()))) throw fail("invalid_request", `path ${rel}: letters, digits, _ . - only; no hidden, reserved or ".." parts`);
    return parts.join("/");
}
function listFiles(dir, base = dir) {
    const out = [];
    for (const d of (() => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } })()) {
        const full = path.join(dir, d.name);
        if (d.name.startsWith(".") || d.name === "__pycache__") continue;
        if (d.isDirectory()) out.push(...listFiles(full, base));
        else if (d.isFile()) out.push({ file: path.relative(base, full).split(path.sep).join("/"), bytes: fs.statSync(full).size });
    }
    return out.sort((a, b) => a.file.localeCompare(b.file));
}

// ---- templates (scaffold): each passes plugin_validate and plugin_test as they are
const yamlString = s => JSON.stringify(String(s));
function scaffold(kind, id, name) {
    const title = String(name || id).slice(0, 40);
    const main = actions => `from kei_sdk import Context


def initialize(ctx: Context):
    state = {"count": 0}

${actions.map(a => a.body).join("\n\n")}

${actions.map(a => `    ctx.register("${a.id}", ${a.fn})`).join("\n")}
`;
    const page = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { margin: 0; padding: 16px; font: 14px/1.6 system-ui, sans-serif; background: var(--ui-bg); color: var(--ui-text); }
  button { border: 1px solid var(--ui-line); background: var(--ui-sunken); color: var(--ui-text); border-radius: 8px; padding: 6px 14px; }
  button.primary { background: var(--ui-accent); color: var(--ui-on-accent); border-color: transparent; }
  .sub { color: var(--ui-sub); }
</style></head>
<body>
  <h1>${title}</h1>
  <p class="sub" id="state">…</p>
  <button class="primary" id="tap">押す</button>
<script>
  // Calls to main.py: kei:call → kei:result. Events from ctx.emit arrive as kei:event.
  let next = 1; const waiting = new Map();
  function call(action, args) { const id = String(next++); parent.postMessage({ type: "kei:call", id, action, arguments: args || {} }, "*"); return new Promise((ok, no) => waiting.set(id, { ok, no })); }
  addEventListener("message", e => {
    const m = e.data || {};
    if (m.type === "kei:result" && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); m.ok ? w.ok(m.result) : w.no(m.error); }
    if (m.type === "kei:event" && m.topic === "tapped") show(m.data);
  });
  function show(s) { document.getElementById("state").textContent = "押した回数：" + s.count; }
  document.getElementById("tap").onclick = () => call("tap").then(show);
  call("status").then(show);
</script>
</body></html>
`;
    if (kind === "background-activity" || kind === "stage-widget") {
        const widget = kind === "stage-widget";
        const engine = `<!doctype html>
<html><head><meta charset="utf-8"></head><body>
<script>
  // A background page: open while the plugin is enabled. It tells Kei what the plugin is doing (kei:stage), which a
  // work can bind to a performance as plugin:${id}:${id.split(".").pop()}.active.
  let next = 1;
  const send = (type, extra) => parent.postMessage({ type, id: String(next++), ...extra }, "*");
  function stage(on) {
    send("kei:stage", { state: on ? { activity: "${id.split(".").pop()}.active", activityLabel: ${yamlString(title)}${widget ? `,
      accessories: [{ bone: "head", parts: [{ shape: "tube", color: "#d2452a", path: [[-0.5, 0.35, 0], [0, 0.6, 0], [0.5, 0.35, 0]], width: 0.06, thick: 0.04 }] }]` : ""} } : null });
  }
  addEventListener("message", e => { const m = e.data || {}; if (m.type === "kei:event" && m.topic === "active") stage(Boolean(m.data && m.data.on)); });
  parent.postMessage({ type: "kei:call", id: "0", action: "status", arguments: {} }, "*");
  addEventListener("message", e => { const m = e.data || {}; if (m.type === "kei:result" && m.id === "0" && m.ok) stage(Boolean(m.result.on)); });
</script>
</body></html>
`;
        return {
            "metadata.yaml": `schemaVersion: 1
apiVersion: 1
id: ${id}
name: ${yamlString(title)}
version: "0.1.0"
requiresFeatures: [plugin-pages-v1, background-pages-v1, character-stage-v1]
permissions: [${id.split(".").pop()}.read, ${id.split(".").pop()}.control, character.stage]
actions:
  - {id: status, scope: ${id.split(".").pop()}.read}
  - {id: toggle, scope: ${id.split(".").pop()}.control}
entries:
  - id: panel
    title: ${yamlString(title)}
    slot: extensions
    icon: "✦"
    page: page.html
    actions: [status, toggle]
  - id: engine
    title: ${yamlString(`${title}（背景）`)}
    slot: background
    page: engine.html
    actions: [status]
`,
            "main.py": main([
                { id: "status", fn: "status", body: `    def status(_arguments):\n        return {"on": state.get("on", False)}` },
                { id: "toggle", fn: "toggle", body: `    def toggle(_arguments):\n        state["on"] = not state.get("on", False)\n        ctx.emit("active", {"on": state["on"]})\n        return {"on": state["on"]}` },
            ]),
            "page.html": page.replace(`call("tap").then(show)`, `call("toggle").then(s => show({ count: s.on ? "オン" : "オフ" }))`).replace(`call("status").then(show);`, `call("status").then(s => show({ count: s.on ? "オン" : "オフ" }));`).replace("押した回数：", "いま：").replace(">押す<", ">切り替える<"),
            "engine.html": engine,
        };
    }
    return {
        "metadata.yaml": `schemaVersion: 1
apiVersion: 1
id: ${id}
name: ${yamlString(title)}
version: "0.1.0"
requiresFeatures: [plugin-pages-v1]
permissions: [${id.split(".").pop()}.read, ${id.split(".").pop()}.control]
actions:
  - {id: status, scope: ${id.split(".").pop()}.read}
  - {id: tap, scope: ${id.split(".").pop()}.control}
entries:
  - id: panel
    title: ${yamlString(title)}
    slot: extensions
    icon: "✦"
    page: page.html
    actions: [status, tap]
`,
        "main.py": main([
            { id: "status", fn: "status", body: `    def status(_arguments):\n        return {"count": state["count"]}` },
            { id: "tap", fn: "tap", body: `    def tap(_arguments):\n        state["count"] += 1\n        ctx.emit("tapped", {"count": state["count"]})\n        return {"count": state["count"]}` },
        ]),
        "page.html": page,
    };
}

// The rules an agent reads first (kei://schema/plugin).
const SCHEMA = `# Kei Desktop plugin (API v1) — what Kei checks
Files at the package root: metadata.yaml (≤ 32 KiB), main.py; optional _conf_schema.json (config-schema-v1), pages (UTF-8 .html, ≤ 256 KiB; slot renderer ≤ 6 MiB), helper .py modules. ZIP ≤ 8 MiB, ≤ 32 MiB expanded, ≤ 256 files; no links, hidden files or Windows reserved names; paths: letters, digits, _ . - (≤ 4 levels).

## metadata.yaml
schemaVersion: 1, apiVersion: 1, id: namespaced (^[a-z][a-z0-9_-]*(\\.[a-z][a-z0-9_-]*){1,7}$) — use me.<name> or studio.<name>; kei.* is Kei's own and cannot be replaced by an agent. name (1–90), version x.y.z (a new version to upgrade).
requiresFeatures ⊆ plugin-pages-v1, background-pages-v1, character-stage-v1, companion-v1, config-schema-v1, attachments-v1, vision-broker-v1, chat-broker-v1, mcp-broker-v1, model-providers-v1, renderer-pages-v1.
permissions: identifiers you invent (e.g. timer.read) plus special ones: character.stage (needs character-stage-v1), companion.situation / companion.remark (companion-v1), render.scene (renderer-pages-v1), mcp.call, chat.ask, vision.describe, attachments.read (reach the user's data: granted only when asked for by name).
actions: [{id, scope}] — scope is one of permissions.
entries: [{id, title (≤ 80), slot: extensions | background | renderer | admin | attachment | selection | character-settings, icon (≤ 4 characters, e.g. one emoji), page: file.html, actions: [ids the page may call]}]. slot background needs background-pages-v1; renderer needs renderer-pages-v1 and render.scene.

## main.py (runs in Kei's worker)
from kei_sdk import Context
def initialize(ctx: Context):
    def status(arguments): return {...}           # JSON-safe value, no NaN/Infinity
    ctx.register("status", status)              # every action in metadata.yaml, exactly (else registration_mismatch)
ctx.data_dir: the plugin's private folder; ctx.emit(topic, data): event to its pages (≤ 8 KiB, ≤ 64 per call); ctx.config: settings from _conf_schema.json. Optional def terminate(ctx).

## Pages (enforced CSP)
default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src blob:; connect-src 'none' — so: one HTML file with inline CSS/JS; no <script src>, <link href>, fetch, XMLHttpRequest, WebSocket, EventSource, http(s) images. Theme: var(--ui-bg), --ui-sunken, --ui-line, --ui-text, --ui-sub, --ui-accent, --ui-on-accent, --ui-accent-soft.
Messages: parent.postMessage({type:"kei:call", id, action, arguments}, "*") → {type:"kei:result", id, ok, result | error}; {type:"kei:event", topic, data} from ctx.emit.
Background pages (slot background) may send {type:"kei:stage", id, state:{activity, activityLabel, sound, accessories, props, idle} | null} (character.stage) — a work binds plugin:<id>:<activity> to a performance in bindings.rules; {type:"kei:situation", id, data} and {type:"kei:remark", id, data:{event, facts}} (companion-v1 + companion.situation / companion.remark). A click on one of its props gives {type:"kei:prop", id}; answer with {type:"kei:open", id, entry} to open its extensions page.

## The way
plugin_save (scaffold: page | background-activity | stage-widget to start) → plugin_validate → plugin_test (runs main.py: needs approval) → plugin_build → plugin_install (needs approval) → vocabulary_list (page:<id>/<entry>, plugin:<id>:<activity>) → work_bind.
`;

function registerPlugins(core) {
    const project = () => core.project.dir;
    const work = id => path.join(project(), "plugins", id);
    const builds = () => path.join(project(), "build", "plugins");
    const profile = () => core.paths.profile ?? path.dirname(core.paths.workshop ?? path.join(ROOT, "data", "studio"));
    const hostDir = () => path.join(profile(), "kei-host");
    const python = () => {
        const own = core.studioSettings().python;
        if (typeof own === "string" && own) return own;
        if (process.env.KEI_PYTHON) return process.env.KEI_PYTHON;
        const bundled = path.join(ROOT, "runtime", "python", process.platform === "win32" ? "python.exe" : "bin/python3");
        return fs.existsSync(bundled) ? bundled : process.platform === "win32" ? "python" : "python3";
    };
    // One run of plugin-check.py with Kei's host code; its JSON answer.
    const check = (args, timeoutMs = 60000) => new Promise((resolve, reject) => {
        const child = spawn(python(), ["-I", "-B", CHECK, HOST, ...args], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
        let out = "", err = "";
        child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { err = (err + d).slice(-4000); });
        const timer = setTimeout(() => { child.kill(); reject(fail("plugin_check_timeout")); }, timeoutMs);
        child.on("error", e => { clearTimeout(timer); reject(fail("python_missing", `Python が見つかりません（${e.message}）`)); });
        child.on("close", () => { clearTimeout(timer); const line = out.trim().split("\n").filter(l => l.startsWith("{")).at(-1); try { resolve(JSON.parse(line)); } catch { reject(fail("plugin_check_failed", err.trim().split("\n").slice(-3).join(" ") || "no answer")); } });
    });
    const needEdit = s => { if (!s.scopes.has("edit")) throw fail("forbidden", "edit"); };
    const person = s => s.role === "studio";
    const guardId = (s, id, what) => {
        if (!own(String(id ?? ""))) throw fail("invalid_request", "id: a namespaced plugin id like me.timer");
        if (official(id) && !person(s)) throw fail("forbidden", `${id}: Kei's own plugins (kei.*) cannot be ${what} by an agent; use me.<name>`);
    };

    // ---- the host: online (Kei Desktop running: its REST API) or not (the folder and state.json)
    const connection = () => { try { const c = JSON.parse(fs.readFileSync(path.join(hostDir(), "connection.json"), "utf8")); return c?.url && c?.token ? c : null; } catch { return null; } };
    const request = (c, method, route, body, type = "application/json") => new Promise((resolve, reject) => {
        const url = new URL(route, c.url), data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
        const req = http.request(url, { method, headers: { authorization: `Bearer ${c.token}`, ...(data ? { "content-type": type, "content-length": data.length } : {}) }, timeout: 30000 }, res => {
            const chunks = []; res.on("data", x => chunks.push(x));
            res.on("end", () => { const text = Buffer.concat(chunks).toString("utf8"); let v = null; try { v = JSON.parse(text); } catch { v = text; }
                if (res.statusCode >= 200 && res.statusCode < 300) resolve(v); else reject(fail(v?.error?.code ?? v?.code ?? `host_${res.statusCode}`, v?.error?.message ?? v?.message ?? String(text).slice(0, 200))); });
        });
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.on("error", e => reject(fail("host_unreachable", e.message)));
        if (data) req.write(data);
        req.end();
    });
    const online = async () => { const c = connection(); if (!c) return null; try { await request(c, "GET", "/v1/status"); return c; } catch { return null; } };
    const readState = () => { try { return JSON.parse(fs.readFileSync(path.join(hostDir(), "state.json"), "utf8")); } catch { return {}; } };
    const writeState = state => { const f = path.join(hostDir(), "state.json"); fs.mkdirSync(hostDir(), { recursive: true }); fs.writeFileSync(`${f}.tmp`, JSON.stringify(state)); fs.renameSync(`${f}.tmp`, f); };
    const zipFolder = dir => writeZip(listFiles(dir).map(f => ({ name: f.file, data: fs.readFileSync(path.join(dir, f.file)) })));
    const undoDir = () => path.join(project(), ".kei", "plugin-undo");
    // The installed copy and state put aside (for undo): { zip (file), state } or null.
    const keepBefore = id => {
        const dir = path.join(hostDir(), "plugins", id);
        if (!fs.existsSync(dir)) return null;
        fs.mkdirSync(undoDir(), { recursive: true });
        const file = path.join(undoDir(), `${id}-${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}.zip`);
        fs.writeFileSync(file, zipFolder(dir));
        return { zip: file, state: readState()[id] ?? null };
    };
    // Into Kei: through the running host, else staged with Kei's own check and moved in, state.json written.
    async function putIn(id, zipBytes, { enable, grants, replace }) {
        const c = await online();
        if (c) {
            const installed = await request(c, "GET", `/v1/plugins/${id}`).catch(() => null);
            const reinstall = async () => { await request(c, "DELETE", `/v1/plugins/${id}`, { retainData: true }); await request(c, "POST", "/v1/plugins/install", zipBytes, "application/zip"); };
            if (!installed) await request(c, "POST", "/v1/plugins/install", zipBytes, "application/zip");
            else if (replace) await reinstall();
            // The same version again (writing and trying): taken out (its data kept) and put in, since upgrade refuses it.
            else await request(c, "POST", `/v1/plugins/${id}/upgrade`, zipBytes, "application/zip").catch(async error => { if (error.code !== "plugin_upgrade_conflict") throw error; await reinstall(); });
            if (enable) { const info = await request(c, "GET", `/v1/plugins/${id}`).catch(() => null); if (!info?.enabled) await request(c, "POST", `/v1/plugins/${id}/enable`, { grants }); }
            return { via: "host" };
        }
        const tmp = fs.mkdtempSync(path.join(hostDir(), "plugins", ".studio-"));
        try {
            fs.writeFileSync(path.join(tmp, "package.zip"), zipBytes);
            const staged = await check(["stage", path.join(tmp, "package.zip"), path.join(tmp, "contents")]);
            if (!staged.ok) throw fail(staged.error.code, staged.error.message);
            if (staged.manifest.id !== id) throw fail("invalid_request", `the package is ${staged.manifest.id}, not ${id}`);
            const dest = path.join(hostDir(), "plugins", id);
            if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
            fs.renameSync(path.join(tmp, "contents"), dest);
        } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
        const state = readState();
        state[id] = { enabled: Boolean(enable), grants: enable ? grants : state[id]?.grants ?? [], lastError: null, diagnostic: null };
        writeState(state);
        return { via: "files" };
    }
    async function takeOut(id, retainData) {
        const c = await online();
        if (c) { await request(c, "DELETE", `/v1/plugins/${id}`, { retainData }); return { via: "host" }; }
        fs.rmSync(path.join(hostDir(), "plugins", id), { recursive: true, force: true });
        if (!retainData) fs.rmSync(path.join(hostDir(), "plugin-data", id), { recursive: true, force: true });
        const state = readState(); delete state[id]; writeState(state);
        return { via: "files" };
    }
    // Back as it was before (undo): the kept copy and state, or nothing installed.
    async function putBack(id, before) {
        const now = fs.existsSync(path.join(hostDir(), "plugins", id));
        if (!before) { if (now) await takeOut(id, true); return; }
        await putIn(id, fs.readFileSync(before.zip), { enable: Boolean(before.state?.enabled), grants: before.state?.grants ?? [], replace: true });
    }

    // ---- commands with a risk, and their effects
    core.bus.register("plugin.files", { risk: "safe", scope: "edit", async run(a, tx) { await tx.effect("plugin-files", a); } });
    core.bus.effect("plugin-files", async desc => {
        // { id, write: { rel: text | null } } → the files as they were before, to undo.
        const dir = work(desc.id), before = {};
        for (const [rel, text] of Object.entries(desc.write ?? {})) {
            const full = path.join(dir, rel);
            before[rel] = fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
            if (text === null) fs.rmSync(full, { force: true });
            else { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text); }
        }
        if (!listFiles(dir).length) fs.rmSync(dir, { recursive: true, force: true });
        return { id: desc.id, write: before };
    });
    core.bus.register("plugin.test", { risk: "exec", scope: "edit", async run(a, tx) {
        if (!fs.existsSync(path.join(work(a.id), "metadata.yaml"))) throw fail("not_found", `plugin ${a.id} (plugin_save first)`);
        await tx.effect("plugin-test", { id: a.id, calls: a.calls, config: a.config });
    } });
    core.bus.effect("plugin-test", async desc => {
        if (desc.noop) return { noop: true };
        const data = fs.mkdtempSync(path.join(project(), ".kei", "plugin-test-"));
        try {
            const r = await check(["test", work(desc.id), data, JSON.stringify({ calls: desc.calls ?? [], config: desc.config ?? {}, timeout: 30 })], 60000);
            if (!r.ok) return { noop: true, __result: { ok: false, error: r.error, stderr: r.stderr } };
            const manifest = (await check(["manifest", work(desc.id)])).manifest;
            const [activate, ...calls] = r.answers;
            const declared = manifest ? Object.keys(manifest.actions).sort() : null;
            const registered = activate?.ok ? activate.data : null;
            const mismatch = Boolean(declared && registered && JSON.stringify(declared) !== JSON.stringify(registered));
            return { noop: true, __result: {
                ok: Boolean(activate?.ok) && !mismatch && calls.every(c => c.ok),
                activated: Boolean(activate?.ok), registered, declared,
                ...(mismatch ? { error: { code: "registration_mismatch", message: `registered ${JSON.stringify(registered)} but metadata.yaml declares ${JSON.stringify(declared)}` } } : {}),
                ...(activate && !activate.ok ? { error: { code: "activation_failed", message: activate.error }, trace: r.trace } : {}),
                calls: (desc.calls ?? []).map((c, i) => ({ action: c.action, ok: calls[i]?.ok ?? false, result: calls[i]?.data, events: calls[i]?.events ?? [], error: calls[i]?.error })),
                stderr: r.stderr || undefined } };
        } finally { fs.rmSync(data, { recursive: true, force: true }); }
    });
    core.bus.register("plugin.install", { risk: "deploy", scope: "edit", async run(a, tx, ctx) {
        if (official(a.id) && !HUMAN(ctx?.actor)) throw fail("forbidden", "Kei's own plugins (kei.*) cannot be replaced by an agent");
        if (!fs.existsSync(a.zip)) throw fail("not_found", a.zip);
        await tx.effect("plugin-host", { install: { id: a.id, zip: a.zip, enable: a.enable !== false, grants: a.grants, replace: Boolean(a.reinstall) } });
    } });
    core.bus.register("plugin.uninstall", { risk: "destructive", scope: "edit", async run(a, tx, ctx) {
        if (official(a.id) && !(HUMAN(ctx?.actor) && a.allowBuiltin)) throw fail("forbidden", "Kei's own plugins (kei.*) are not taken out");
        if (!fs.existsSync(path.join(hostDir(), "plugins", a.id))) throw fail("not_found", `plugin ${a.id} is not installed`);
        await tx.effect("plugin-host", { uninstall: { id: a.id, retainData: a.retainData !== false } });
    } });
    core.bus.effect("plugin-host", async desc => {
        if (desc.install) {
            const { id, zip, enable, grants, replace } = desc.install;
            const before = keepBefore(id);
            const r = await putIn(id, fs.readFileSync(zip), { enable, grants, replace });
            return { restore: { id, before }, __result: { installed: id, enabled: enable, grants, via: r.via } };
        }
        if (desc.uninstall) {
            const { id, retainData } = desc.uninstall;
            const before = keepBefore(id);
            const r = await takeOut(id, retainData);
            return { restore: { id, before }, __result: { uninstalled: id, retainData, via: r.via } };
        }
        if (desc.restore) {
            const { id, before } = desc.restore;
            const now = keepBefore(id);
            await putBack(id, before);
            return { restore: { id, before: now } };
        }
        return { noop: true };
    });
    const HUMAN = actor => actor === "studio" || actor === "kei";

    // ---- static checks: Kei's manifest rules, the page broker's entry rules, the pages' CSP and messages, main.py
    async function validate(id) {
        const dir = work(id);
        if (!fs.existsSync(path.join(dir, "metadata.yaml"))) throw fail("not_found", `plugin ${id}`);
        const errors = [], warnings = [];
        const add = (list, layer, message, fix, where = {}) => list.push({ layer, message, ...(fix ? { fix } : {}), ...where });
        // 1. Kei's own manifest check (host/kei_host/package.py).
        const m = await check(["manifest", dir]);
        if (!m.ok) add(errors, "manifest", `${m.error.code}: ${m.error.message}`, "metadata.yaml を kei://schema/plugin のとおりに直す", { file: "metadata.yaml" });
        const raw = m.raw ?? {};
        if (raw.id && raw.id !== id) add(errors, "manifest", `metadata.yaml の id は ${raw.id}、フォルダは ${id}`, `id: ${id} にする`, { file: "metadata.yaml" });
        // 2. The page broker's entry check (main/page-protocol.js): stricter than the host (icon ≤ 4, title ≤ 80).
        for (const e of Array.isArray(raw.entries) ? raw.entries : []) {
            if (!e || typeof e !== "object") continue;
            const ok = validateEntryMetadata({ pluginId: raw.id ?? id, id: e.id, slot: e.slot, title: e.title, actions: e.actions ?? [], order: e.order, icon: e.icon });
            if (!ok) {
                const why = typeof e.icon === "string" && e.icon.length > 4 ? `icon は 4 文字まで（いま ${e.icon.length}）` : typeof e.title === "string" && e.title.length > 80 ? `title は 80 文字まで（いま ${e.title.length}）` : "id・slot・actions の形";
                add(errors, "page-broker", `entry ${e.id}: Kei Desktop が開くときに malformed_entry になる（${why}）`, "icon を絵文字 1 つなどに、title を短く", { file: "metadata.yaml", entry: e.id });
            }
        }
        // 3. Pages: the enforced CSP, and the messages they use.
        const scopes = new Set(Array.isArray(raw.permissions) ? raw.permissions : []), features = new Set(Array.isArray(raw.requiresFeatures) ? raw.requiresFeatures : []);
        const entries = (Array.isArray(raw.entries) ? raw.entries : []).filter(e => e && typeof e.page === "string");
        const pages = new Map(entries.map(e => [e.page, e]));
        for (const f of listFiles(dir).filter(f => f.file.endsWith(".html"))) {
            let html = "";
            try { html = fs.readFileSync(path.join(dir, f.file), "utf8"); } catch { continue; }
            const at = re => { const i = html.search(re); return i < 0 ? null : html.slice(0, i).split("\n").length; };
            const rules = [
                [/<script\b[^>]*\bsrc\s*=/i, "外のスクリプト <script src> は読めない", "JavaScript をこのファイルの <script> の中に書く"],
                [/<link\b[^>]*\bhref\s*=/i, "<link href> は読めない（CSS も外から読めない）", "CSS を <style> の中に書く"],
                [/\bfetch\s*\(/, "fetch() は使えない（connect-src 'none'）", "データは main.py のアクションで取る（kei:call）"],
                [/\bXMLHttpRequest\b/, "XMLHttpRequest は使えない", "main.py のアクションを使う"],
                [/\bnew\s+WebSocket\b|\bEventSource\b/, "WebSocket・EventSource は使えない", "変化は main.py の ctx.emit → kei:event で受ける"],
                [/\b(src|href)\s*=\s*["']https?:/i, "http(s) の画像・音・リンクは読めない", "画像は data: か、絵文字・CSS で"],
                [/url\(\s*["']?https?:/i, "CSS の url(http…) は読めない", "data: を使う"],
            ];
            for (const [re, message, fix] of rules) { const line = at(re); if (line) add(errors, "page-csp", message, fix, { file: f.file, line }); }
            const entry = pages.get(f.file);
            if (!entry) { if (!/^_|\/_/.test(f.file)) add(warnings, "page", `${f.file} はどの entries からも使われていない`, null, { file: f.file }); continue; }
            const allowed = new Set(Array.isArray(entry.actions) ? entry.actions : []);
            for (const mm of html.matchAll(/action\s*:\s*["']([a-z][a-z0-9_.-]*)["']|call\(\s*["']([a-z][a-z0-9_.-]*)["']/g)) {
                const a = mm[1] ?? mm[2];
                if (!allowed.has(a)) add(warnings, "page-actions", `${f.file} が呼ぶ "${a}" は entry ${entry.id} の actions にない（呼ぶと断られる）`, `entries[${entry.id}].actions に ${a} を足す`, { file: f.file, line: html.slice(0, mm.index).split("\n").length });
            }
            const uses = t => new RegExp(`["']kei:${t}["']`).test(html);
            if (uses("stage")) {
                if (entry.slot !== "background") add(errors, "page-stage", `kei:stage は背景ページ（slot: background）だけが送れる（${f.file} は ${entry.slot}）`, "背景ページに移す", { file: f.file });
                if (!features.has("character-stage-v1") || !scopes.has("character.stage")) add(errors, "page-stage", "kei:stage には requiresFeatures の character-stage-v1 と permissions の character.stage が要る", "metadata.yaml に足す", { file: "metadata.yaml" });
            }
            for (const [t, scope] of [["situation", "companion.situation"], ["remark", "companion.remark"]]) if (uses(t)) {
                if (entry.slot !== "background") add(errors, "page-companion", `kei:${t} は背景ページだけが送れる`, "背景ページに移す", { file: f.file });
                if (!features.has("companion-v1") || !scopes.has(scope)) add(errors, "page-companion", `kei:${t} には companion-v1 と ${scope} が要る`, "metadata.yaml に足す", { file: "metadata.yaml" });
            }
        }
        // 4. main.py read, not run: syntax, initialize(), the actions it registers.
        const a = await check(["ast", dir]);
        for (const p of a.problems ?? []) add(errors, "python", `${p.file}${p.line ? `:${p.line}` : ""} ${p.message}`, "Python の書き間違いを直す", { file: p.file, line: p.line });
        if (fs.existsSync(path.join(dir, "main.py")) && !a.initialize && !(a.problems ?? []).some(p => p.file === "main.py")) add(errors, "python", "main.py に def initialize(ctx): がない", "def initialize(ctx: Context): を書き、その中で ctx.register する", { file: "main.py" });
        const declared = (Array.isArray(raw.actions) ? raw.actions : []).map(x => x?.id).filter(Boolean);
        if (!a.dynamicRegister && a.initialize) {
            const registered = (a.registers ?? []).map(r => r.action);
            const missing = declared.filter(x => !registered.includes(x)), extra = registered.filter(x => !declared.includes(x));
            if (missing.length || extra.length) add(errors, "python", `ctx.register と metadata.yaml の actions が違う（足りない: ${missing.join(", ") || "なし"}／余分: ${extra.join(", ") || "なし"}）— Kei は registration_mismatch で起動しない`, "両方を同じにする", { file: "main.py" });
        } else if (a.dynamicRegister) add(warnings, "python", "ctx.register に文字列以外を渡している所があり、actions との一致を読んでは確かめられない（plugin_test で確かめる）", null, { file: "main.py" });
        return { id, ok: !errors.length, errors, warnings, manifest: m.ok ? m.manifest : null };
    }

    // ---- core methods
    const methods = {
        "plugin.list": async () => {
            const wdir = path.join(project(), "plugins");
            const working = [];
            for (const d of (() => { try { return fs.readdirSync(wdir, { withFileTypes: true }); } catch { return []; } })()) {
                if (!d.isDirectory() || !own(d.name)) continue;
                const text = (() => { try { return fs.readFileSync(path.join(wdir, d.name, "metadata.yaml"), "utf8"); } catch { return ""; } })();
                const field = k => new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, "m").exec(text)?.[1] ?? null;
                working.push({ id: d.name, name: field("name"), version: field("version"), files: listFiles(path.join(wdir, d.name)) });
            }
            const built = (() => { try { return fs.readdirSync(builds()).filter(f => f.endsWith(".zip")); } catch { return []; } })().map(f => ({ file: path.join(builds(), f), name: f, bytes: fs.statSync(path.join(builds(), f)).size }));
            const state = readState();
            const installed = (() => { try { return fs.readdirSync(path.join(hostDir(), "plugins"), { withFileTypes: true }); } catch { return []; } })().filter(d => d.isDirectory() && !d.name.startsWith(".")).map(d => {
                const text = (() => { try { return fs.readFileSync(path.join(hostDir(), "plugins", d.name, "metadata.yaml"), "utf8"); } catch { return ""; } })();
                const field = k => new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, "m").exec(text)?.[1] ?? null;
                return { id: d.name, name: field("name"), version: field("version"), enabled: state[d.name]?.enabled ?? false, grants: state[d.name]?.grants ?? [], lastError: state[d.name]?.lastError ?? null, diagnostic: state[d.name]?.diagnostic ?? null, official: official(d.name) };
            });
            return { working, builds: built, installed, host: { online: Boolean(await online()) } };
        },
        "plugin.read": (_s, p = {}) => {
            const id = String(p.id ?? "");
            if (!own(id)) throw fail("invalid_request", "id");
            const dir = p.source === "installed" ? path.join(hostDir(), "plugins", id) : work(id);
            if (!fs.existsSync(dir)) throw fail("not_found", `plugin ${id}`);
            const files = listFiles(dir);
            if (!p.file) return { id, source: p.source === "installed" ? "installed" : "work", files };
            const rel = pluginPath(String(p.file)), full = path.join(dir, rel);
            if (!fs.existsSync(full)) throw fail("not_found", rel);
            const bytes = fs.readFileSync(full);
            return { id, file: rel, bytes: bytes.length, truncated: bytes.length > READ_LIMIT, text: bytes.subarray(0, READ_LIMIT).toString("utf8") };
        },
        // Written in the project (never in Kei); one undoable step; then checked.
        "plugin.save": async (s, p = {}) => {
            needEdit(s);
            const id = String(p.id ?? "");
            guardId(s, id, "written");
            const write = {};
            if (p.scaffold) {
                if (!["page", "background-activity", "stage-widget"].includes(p.scaffold)) throw fail("invalid_request", "scaffold: page | background-activity | stage-widget");
                if (fs.existsSync(work(id))) throw fail("exists", `plugin ${id} already exists here (save files instead)`);
                Object.assign(write, scaffold(p.scaffold, id, p.name));
            }
            for (const [rel, text] of Object.entries(p.files && typeof p.files === "object" ? p.files : {}).slice(0, 64)) {
                if (typeof text !== "string" || Buffer.byteLength(text) > TEXT_LIMIT) throw fail("invalid_request", `${rel}: text up to 256 KiB`);
                write[pluginPath(rel)] = text;
            }
            for (const rel of Array.isArray(p.remove) ? p.remove.slice(0, 64) : []) write[pluginPath(String(rel))] = null;
            if (!Object.keys(write).length) throw fail("invalid_request", "files, remove or scaffold");
            const r = await core.bus.apply(s, [{ type: "plugin.files", args: { id, write } }], { label: `プラグイン「${id}」を書く` });
            return { ...r, id, written: Object.keys(write).filter(k => write[k] !== null), removed: Object.keys(write).filter(k => write[k] === null), check: fs.existsSync(path.join(work(id), "metadata.yaml")) ? await validate(id) : null };
        },
        "plugin.validate": (_s, p = {}) => validate(String(p.id ?? "")),
        "plugin.test": (s, p = {}) => {
            const id = String(p.id ?? "");
            if (!own(id)) throw fail("invalid_request", "id");
            const calls = (Array.isArray(p.calls) ? p.calls : []).slice(0, 20).map(c => ({ action: String(c?.action ?? ""), arguments: c?.arguments && typeof c.arguments === "object" ? c.arguments : {} }));
            return core.bus.apply(s, [{ type: "plugin.test", args: { id, calls, config: p.config && typeof p.config === "object" ? p.config : {} } }], { label: `プラグイン「${id}」を試す（main.py を動かす）` })
                .then(r => r.status === "applied" ? { ...r, ...(r.effects?.find(e => e.type === "plugin-test")?.result ?? {}) } : r);
        },
        // A ZIP with the files at its root, read back with Kei's own check.
        "plugin.build": async (s, p = {}) => {
            needEdit(s);
            const id = String(p.id ?? "");
            if (!own(id)) throw fail("invalid_request", "id");
            const v = await validate(id);
            if (!v.ok && !p.force) throw Object.assign(fail("plugin_invalid", v.errors.map(e => e.message).join(" / ").slice(0, 600)), { check: v });
            const files = listFiles(work(id));
            const bytes = writeZip(files.map(f => ({ name: f.file, data: fs.readFileSync(path.join(work(id), f.file)) })));
            if (bytes.length > 8 * 1024 * 1024) throw fail("archive_too_large", "8 MiB まで");
            const version = v.manifest?.version ?? "0.0.0";
            fs.mkdirSync(builds(), { recursive: true });
            const zip = path.join(builds(), `${id}-${version}.zip`);
            fs.writeFileSync(zip, bytes);
            const tmp = fs.mkdtempSync(path.join(project(), ".kei", "plugin-stage-"));
            try {
                const staged = await check(["stage", zip, path.join(tmp, "contents")]);
                if (!staged.ok) throw fail(staged.error.code, staged.error.message);
                return { id, version, zip, bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), files: files.map(f => f.file), check: { ok: v.ok, warnings: v.warnings }, staged: { entries: Object.keys(staged.manifest.entries), actions: Object.keys(staged.manifest.actions) } };
            } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
        },
        // Into Kei Desktop and on (grants: declared permissions without the high ones, unless named).
        "plugin.install": async (s, p = {}) => {
            const id = String(p.id ?? "");
            guardId(s, id, "replaced");
            let zip = typeof p.zip === "string" && p.zip ? path.resolve(builds(), p.zip) : null;
            if (zip && !zip.startsWith(builds() + path.sep)) throw fail("invalid_request", "zip: a file plugin_build made");
            if (!zip) {
                const found = (() => { try { return fs.readdirSync(builds()); } catch { return []; } })().filter(f => f.startsWith(`${id}-`) && f.endsWith(".zip")).map(f => path.join(builds(), f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
                zip = found[0];
                if (!zip) throw fail("not_found", `no build of ${id} (plugin_build first)`);
            }
            // The permissions as Kei reads them (any YAML form): the ZIP staged with Kei's own installer check.
            const tmp = fs.mkdtempSync(path.join(project(), ".kei", "plugin-stage-"));
            let declared;
            try {
                const staged = await check(["stage", zip, path.join(tmp, "contents")]);
                if (!staged.ok) throw fail(staged.error.code, staged.error.message);
                if (staged.manifest.id !== id) throw fail("invalid_request", `the ZIP is ${staged.manifest.id}, not ${id}`);
                declared = staged.manifest.permissions;
            } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
            const asked = Array.isArray(p.grants) ? p.grants.filter(g => typeof g === "string") : null;
            const grants = asked ?? declared.filter(g => !HIGH.includes(g));
            const high = grants.filter(g => HIGH.includes(g));
            const r = await core.bus.apply(s, [{ type: "plugin.install", args: { id, zip, enable: p.enable !== false, grants, reinstall: Boolean(p.reinstall) } }],
                { label: `プラグイン「${id}」を Kei に入れる${high.length ? `（高い権限：${high.join("・")}）` : ""}` });
            return { ...r, id, zip: path.basename(zip), grants, ...(high.length ? { highGrants: high } : {}), ...(r.effects?.find(e => e.type === "plugin-host")?.result ?? {}) };
        },
        "plugin.uninstall": async (s, p = {}) => {
            const id = String(p.id ?? "");
            guardId(s, id, "taken out");
            if (p.allowBuiltin && !person(s)) throw fail("forbidden", "allowBuiltin is a person's");
            const r = await core.bus.apply(s, [{ type: "plugin.uninstall", args: { id, retainData: p.retainData !== false, allowBuiltin: Boolean(p.allowBuiltin) } }], { label: `プラグイン「${id}」を外す` });
            return { ...r, id, ...(r.effects?.find(e => e.type === "plugin-host")?.result ?? {}) };
        },
    };
    return { methods, validate, schema: () => SCHEMA, scaffold };
}

module.exports = { registerPlugins, SCHEMA, HIGH, scaffold };
