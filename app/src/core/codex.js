"use strict";
// Kei Agent through the user's own Codex CLI, signed in with ChatGPT (docs/sdk/STUDIO-AGENT.md "Codex"). Kei Studio
// never sees that login: it runs `codex exec --json` and reads what Codex says. For this run only, Codex is given
// Kei Studio's MCP server (-c mcp_servers.kei-studio…), so it works with the same tools and the same approvals
// (a delete or a change to Kei waits for a person). The request goes on stdin, never on a command line; Codex's own
// sandbox is read-only, in the project folder.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
const ROOT = path.resolve(__dirname, "../../..");
const WINDOWS = process.platform === "win32";
const toml = s => JSON.stringify(String(s));      // a JSON string is a TOML basic string

// The node that runs Kei Studio's MCP server for Codex: the bundled one, else this process when it is node.
function nodePath() {
    const bundled = path.join(ROOT, "runtime", "node", WINDOWS ? "node.exe" : "bin/node");
    if (fs.existsSync(bundled)) return bundled;
    return process.versions.electron ? "node" : process.execPath;
}
// Codex's own folder (~/.codex, or CODEX_HOME). Only config.toml and models_cache.json are read here — never the login.
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
const readText = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
// config.toml's CODEX_CLI_PATH (the desktop app writes it), when it points at a file.
function codexConfigCli() {
    const m = /^\s*CODEX_CLI_PATH\s*=\s*["'](.+?)["']\s*$/m.exec(readText(path.join(codexHome(), "config.toml")));
    const file = m ? m[1].replace(/\\\\/g, "\\") : null;
    return file && fs.existsSync(file) ? file : null;
}
// The models this Codex can use: its config's model first, then models_cache.json's names, then fallback.
function codexModels(fallback = []) {
    const out = [];
    const add = v => { if (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$/.test(v) && !out.includes(v)) out.push(v); };
    add(/^\s*model\s*=\s*["'](.+?)["']\s*$/m.exec(readText(path.join(codexHome(), "config.toml")))?.[1]);
    let cache = null; try { cache = JSON.parse(readText(path.join(codexHome(), "models_cache.json"))); } catch { /* none */ }
    const walk = (v, depth) => { if (depth > 4 || !v) return; if (Array.isArray(v)) v.forEach(x => walk(x, depth + 1)); else if (typeof v === "object") { for (const k of ["slug", "id", "model", "name"]) add(v[k]); for (const x of Object.values(v)) if (x && typeof x === "object") walk(x, depth + 1); } };
    walk(cache, 0);
    for (const m of fallback) add(m);
    return out;
}
// How to start Codex: settings.codexPath as [program, …args], a path (a .js is run by node), or found:
// on Windows the npm install (…\npm\node_modules\@openai\codex\bin\codex.js, since codex.cmd cannot be started
// without a shell) or codex.exe on the PATH; elsewhere "codex".
function codexLaunch(settings = {}) {
    const own = settings.codexPath;
    if (Array.isArray(own) && own.length && own.every(x => typeof x === "string")) return own;
    if (typeof own === "string" && own.trim()) return own.trim().endsWith(".js") ? [nodePath(), own.trim()] : [own.trim()];
    if (!WINDOWS) return ["codex"];
    const npm = path.join(process.env.APPDATA ?? "", "npm", "node_modules", "@openai", "codex", "bin", "codex.js");
    if (fs.existsSync(npm)) return [nodePath(), npm];
    for (const dir of String(process.env.PATH ?? "").split(path.delimiter)) { const exe = path.join(dir, "codex.exe"); if (dir && fs.existsSync(exe)) return [exe]; }
    // The Codex desktop app (Store / MSIX) brings its own CLI, signed in with ChatGPT.
    const fromConfig = codexConfigCli();
    if (fromConfig) return fromConfig.endsWith(".js") ? [nodePath(), fromConfig] : [fromConfig];
    for (const exe of [path.join(os.homedir(), ".codex", "plugins", ".plugin-appserver", "codex.exe"), path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Codex", "resources", "codex.exe")])
        if (fs.existsSync(exe)) return [exe];
    throw fail("codex_missing", "Codex CLI が見つかりません（npm i -g @openai/codex で入れるか、設定で場所を指定してください）");
}

// The arguments for one run (exported for the tests).
// client: the name Kei Studio's MCP server joins the core as (agent:<client>), so the run's permission applies to it.
function codexArgs({ model, resume, cwd, profile, project, client }) {
    const server = "mcp_servers.kei-studio";
    return ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "-C", cwd,
        "-c", `${server}.command=${toml(nodePath())}`,
        "-c", `${server}.args=[${toml(path.join(ROOT, "scripts", "kei-studio-mcp.mjs"))}]`,
        "-c", `${server}.env={ KEI_PROFILE_DIR = ${toml(profile)}, KEI_STUDIO_PROJECT = ${toml(project)}${client ? `, KEI_MCP_CLIENT = ${toml(client)}` : ""} }`,
        // Codex does not stop Kei's tools itself (in exec it cannot ask): Kei Studio decides, by the run's permission.
        "-c", `${server}.default_tools_approval_mode="approve"`,
        "-c", `${server}.tool_timeout_sec=600`,
        "-c", `${server}.startup_timeout_sec=30`,     // Kei Studio's server may open the project first
        ...(model ? ["-m", model] : []),
        ...(resume ? ["resume", resume] : []), "-"];
}

const short = (v, n = 400) => { const t = typeof v === "string" ? v : JSON.stringify(v ?? ""); return t.length > n ? `${t.slice(0, n)}…` : t; };
// Codex's JSON lines into Kei Agent's events. Both the current form ({ type: "item.completed", item }) and the older
// one ({ msg: { type } }) are read; anything else is left out.
function readEvent(e, state, emit, onThread) {
    const item = e.item ?? {};
    if (e.type === "thread.started" && e.thread_id) { state.thread = e.thread_id; onThread?.(e.thread_id); }
    else if (e.type === "item.started" && item.type === "mcp_tool_call") emit({ type: "tool", name: item.tool ?? "?", args: short(item.arguments, 300) });
    else if (e.type === "item.completed" && item.type === "mcp_tool_call") {
        const content = item.result?.content ?? [];
        const text = content.filter(c => c.type === "text").map(c => c.text).join("\n") || (item.error?.message ?? "");
        const pictures = content.filter(c => c.type === "image" && c.data).slice(0, 4).map(c => ({ mime: c.mimeType ?? "image/png", data: c.data }));
        emit({ type: "result", name: item.tool ?? "?", text: short(text), error: Boolean(item.error || item.result?.isError || item.status === "failed"), ...(pictures.length ? { pictures } : {}) });
    } else if (e.type === "item.completed" && item.type === "agent_message" && item.text) { state.text = item.text; emit({ type: "text", text: item.text }); }
    else if (e.type === "item.completed" && item.type === "command_execution") emit({ type: "note", text: `Codex がコマンドを動かしました：${short(item.command, 200)}` });
    else if (e.type === "turn.failed" || e.type === "error") state.error = e.error?.message ?? e.message ?? "Codex が止まりました";
    else if (e.msg?.type === "agent_message" && e.msg.message) { state.text = e.msg.message; emit({ type: "text", text: e.msg.message }); }
    else if (e.msg?.type === "error") state.error = e.msg.message ?? "Codex が止まりました";
}

// One run. spec: { goal, settings: { model, codexPath }, resume?, cwd, profile, project }; isStopped(): the person
// pressed stop. Resolves to { text, thread }.
function runCodex(spec, emit, { isStopped = () => false, onThread } = {}) {
    const [exe, ...pre] = codexLaunch(spec.settings);
    const args = [...pre, ...codexArgs({ model: spec.settings?.model, resume: spec.resume, cwd: spec.cwd, profile: spec.profile, project: spec.project, client: spec.client })];
    return new Promise((resolve, reject) => {
        let child;
        try { child = spawn(exe, args, { cwd: spec.cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } }); } catch (error) { return reject(fail("codex_missing", error.message)); }
        const state = { text: "", thread: spec.resume ?? null, error: null };
        let buf = "", err = "";
        child.stdout.on("data", d => {
            buf += d;
            let i;
            while ((i = buf.indexOf("\n")) >= 0) {
                const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
                if (!line.startsWith("{")) continue;
                try { readEvent(JSON.parse(line), state, emit, onThread); } catch { /* not ours */ }
            }
        });
        child.stderr.on("data", d => { err = (err + d).slice(-4000); });
        const watch = setInterval(() => { if (isStopped()) child.kill(); }, 300);
        child.on("error", error => { clearInterval(watch); reject(fail(error.code === "ENOENT" ? "codex_missing" : "codex_failed", error.code === "ENOENT" ? "Codex CLI が見つかりません（npm i -g @openai/codex で入れるか、設定で場所を指定してください）" : error.message)); });
        child.on("close", code => {
            clearInterval(watch);
            if (isStopped()) return resolve({ text: "止めました。", thread: state.thread });
            if (state.error || code !== 0) {
                const why = state.error ?? err.trim().split("\n").slice(-3).join(" ");
                return reject(fail(/login|auth|401|unauthori[sz]ed/i.test(why) ? "codex_login" : "codex_failed", /login|auth|401|unauthori[sz]ed/i.test(why) ? `Codex にログインしていません。コマンドで codex login をしてください（${short(why, 200)}）` : short(why || `終了コード ${code}`, 500)));
            }
            resolve({ text: state.text, thread: state.thread });
        });
        child.stdin.end(spec.goal);
    });
}

// Is Codex there and signed in? ("接続テスト")
function codexStatus(settings = {}) {
    const [exe, ...pre] = codexLaunch(settings);
    return new Promise((resolve, reject) => {
        let out = "";
        const started = Date.now();
        let child;
        try { child = spawn(exe, [...pre, "login", "status"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); } catch (error) { return reject(fail("codex_missing", error.message)); }
        child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { out += d; });
        child.on("error", error => reject(fail("codex_missing", error.code === "ENOENT" ? "Codex CLI が見つかりません（npm i -g @openai/codex で入れるか、設定で場所を指定してください）" : error.message)));
        // Exit 0 is documented for "signed in"; "Not logged in" is read too, whatever the code.
        child.on("close", code => code === 0 && !/not logged in|logged out/i.test(out) ? resolve({ ok: true, text: short(out.trim(), 200), ms: Date.now() - started }) : reject(fail("codex_login", `Codex にログインしていません。コマンドで codex login をしてください（${short(out.trim(), 200)}）`)));
    });
}

module.exports = { runCodex, codexStatus, codexArgs, codexLaunch, codexModels, codexConfigCli, readEvent };
