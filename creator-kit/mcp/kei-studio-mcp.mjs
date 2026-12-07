// kei-studio-mcp: Kei Studio as an MCP server over stdio (docs/sdk/STUDIO-MCP.md).
//   claude mcp add kei-studio -- <KeiDesktop>\runtime\node\node.exe <KeiDesktop>\scripts\kei-studio-mcp.mjs
// It joins the core that has the project open (Kei Studio running), or opens the project itself and lets Kei Studio
// join it. To draw, it needs a window: if none offers render.capture, it starts Kei Studio unseen (--headless).
// stdout carries only MCP messages; anything else goes to stderr.
import path from "node:path";
import fs from "node:fs";
import readline from "node:readline";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { connect } = require(path.join(root, "app/src/core/rpc.js"));
const { readLock, alive } = require(path.join(root, "app/src/core/project.js"));
const { start } = require(path.join(root, "app/src/core/server.js"));
const { createMcp } = require(path.join(root, "app/src/core/mcp.js"));

const argv = process.argv.slice(2);
const option = name => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const profile = path.resolve(process.env.KEI_PROFILE_DIR || path.join(root, "data"));
const project = path.resolve(option("project") || process.env.KEI_STUDIO_PROJECT || path.join(profile, "studio", "project"));
const log = text => process.stderr.write(`[kei-studio-mcp] ${text}\n`);

// --setup: prints how to register this server with Claude Code and Codex, with this install's paths.
if (argv.includes("--setup")) {
    const node = process.platform === "win32" ? path.join(root, "runtime", "node", "node.exe") : process.execPath, me = fileURLToPath(import.meta.url);
    const q = s => `"${s}"`;
    let isZh = false;
    try { isZh = JSON.parse(fs.readFileSync(path.join(profile, "ui-locale.json"), "utf8"))?.locale === "zh-CN"; } catch {}
    const head = isZh
        ? "请将下方配置添加到你使用的 AI 编程工具（Claude Code / Codex / 其他 MCP 客户端）：\n\n"
        : "下の 1 行（または設定）を、使うエージェントに登録してください：\n\n";
    const other = isZh ? "其他 MCP 客户端（JSON）：" : "ほかの MCP クライアント（JSON）：";
    process.stdout.write(`${head}Claude Code:\n  claude mcp add kei-studio -- ${q(node)} ${q(me)}\n\nCodex（~/.codex/config.toml）:\n  [mcp_servers.kei-studio]\n  command = ${JSON.stringify(node)}\n  args = [${JSON.stringify(me)}]\n\n${other}\n  ${JSON.stringify({ mcpServers: { "kei-studio": { command: node, args: [me] } } })}\n`);
    process.exit(0);
}
const WINDOWS = process.platform === "win32";

let hosted = null, studioChild = null, client = null;
async function getClient(info) {
    // Started by Kei Agent for a Codex run: joined under that run's own name (its permission applies).
    const name = process.env.KEI_MCP_CLIENT || String(info?.name ?? "agent");
    for (let i = 0; i < 6; i++) {
        const held = readLock(project);
        if (held && alive(held.pid)) { try { client = await connect(held.pipe, held.token, { role: "mcp", name }); return client; } catch { await new Promise(r => setTimeout(r, 500)); } }
        else break;
    }
    // Nobody has the project open: this process opens it and listens, so Kei Studio can join.
    const builtins = (() => { const b = path.join(root, "app/assets/content"); try { return fs.readdirSync(b, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(b, d.name)); } catch { return []; } })();
    hosted = await start({ project, keiUser: path.join(profile, "content", "user"), content: path.join(profile, "content"), workshop: path.join(profile, "studio"), builtins });
    const owner = hosted.owner ?? hosted;
    client = await connect(owner.pipe, owner.token, { role: "mcp", name });
    log(`opened ${project}`);
    return client;
}

// Kei Studio, unseen, only to draw (it joins this core and offers render.capture), then waits until it does.
async function ensureRenderer() {
    const electron = process.env.KEI_ELECTRON || path.join(root, "runtime", "electron", WINDOWS ? "electron.exe" : "electron");
    if (!fs.existsSync(electron)) throw Object.assign(new Error(`Electron が見つかりません（${electron}）。Kei Studio を開いてからもう一度試してください。`), { code: "renderer_unavailable" });
    const ready = new Promise((resolve, reject) => {
        const timer = setTimeout(() => { off(); reject(Object.assign(new Error("Kei Studio が描画の準備をしませんでした（45 秒）"), { code: "renderer_unavailable" })); }, 45000);
        const off = client.on("providers.changed", v => { if (v?.methods?.includes("render.capture")) { clearTimeout(timer); off(); resolve(); } });
    });
    if (!studioChild || studioChild.exitCode !== null) {
        const env = { ...process.env, KEI_PROFILE_DIR: profile, KEI_STUDIO_PROJECT: project };
        delete env.ELECTRON_RUN_AS_NODE;
        // KEI_ELECTRON_ARGS (a JSON list): arguments before the app's, for a launcher or a stand-in.
        let pre = []; try { pre = JSON.parse(process.env.KEI_ELECTRON_ARGS || "[]"); } catch { /* none */ }
        studioChild = spawn(electron, [...(Array.isArray(pre) ? pre.map(String) : []), path.join(root, "app/src/studio/main.js"), "--headless", "--disable-gpu-rasterization"], { cwd: path.join(root, "app"), env, stdio: "ignore", windowsHide: true });
        studioChild.on("error", error => log(`Kei Studio could not start: ${error.message}`));
    }
    await ready;
    return "Kei Studio を見えない状態で起動して描きました（このセッションのあいだ使います）。";
}

const readOffers = () => { try { return JSON.parse(fs.readFileSync(path.join(profile, "content", "user", "offers.json"), "utf8")); } catch { return null; } };
const mcp = createMcp({ client: getClient, ensureRenderer, readOffers });
const write = msg => { if (msg) process.stdout.write(JSON.stringify(msg) + "\n"); };

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();
rl.on("line", line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); return; }
    // Requests are answered in order (one transaction at a time, like the bus); a ping is answered at once.
    if (msg.method === "ping") { void mcp.handle(msg).then(write); return; }
    queue = queue.then(() => mcp.handle(msg)).then(write, error => log(String(error?.stack ?? error)));
});
const quit = () => { mcp.close(); try { studioChild?.kill(); } catch { /* gone */ } hosted?.stop?.(); process.exit(0); };
rl.on("close", () => { void queue.then(quit); });
process.on("SIGINT", quit); process.on("SIGTERM", quit);
