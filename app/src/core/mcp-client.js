"use strict";
// MCP Client Hub (docs/sdk/STUDIO-AGENT.md): Kei Studio's own agent uses outside MCP servers (Blender MCP, motion or
// asset generators …) through it. Servers are started over stdio from the user's settings; each tool has a risk:
//   read      — reads only (the server marks it readOnlyHint, or the user says so): runs at once
//   generate  — makes something new (files come into the project's inbox/, checked before use): runs at once when the
//               user trusts the server, else asks
//   mutate    — changes something outside (a Blender scene …): asks each time
//   exec      — runs code (a tool whose name says code/script/exec/python): asks each time, showing the arguments
// The hub never writes into the project: what a tool gives back goes to inbox/ and is brought in by the agent's tools.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
const VERSION = "2025-06-18";

function riskOf(tool, server) {
    const own = server.tools?.[tool.name];
    if (["read", "generate", "mutate", "exec"].includes(own)) return own;
    if (/(^|_)(exec|execute|run_code|python|script|eval|shell)(_|$)/i.test(tool.name)) return "exec";
    if (tool.annotations?.readOnlyHint) return "read";
    if (tool.annotations?.destructiveHint) return "mutate";
    if (/^(get|list|read|describe|search|find|inspect|query)[_-]/i.test(tool.name)) return "read";
    if (/^(generate|create|make|render|capture|export)[_-]/i.test(tool.name)) return "generate";
    return "mutate";
}
// Whether a call must wait for a person.
const asks = (risk, server) => risk === "exec" || risk === "mutate" || (risk === "generate" && !server.trusted);

class StdioServer {
    constructor(def) { this.def = def; this.child = null; this.pending = new Map(); this.next = 1; this.buffer = ""; this.tools = null; this.info = null; }
    async start() {
        if (this.child && this.child.exitCode === null) return;
        const { command, args = [], env = {}, cwd } = this.def;
        if (typeof command !== "string" || !command) throw fail("mcp_config", `${this.def.id}: command`);
        this.child = spawn(command, args, { cwd: cwd || undefined, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
        this.child.stdout.setEncoding("utf8");
        this.child.stdout.on("data", d => {
            this.buffer += d;
            let i;
            while ((i = this.buffer.indexOf("\n")) >= 0) {
                const line = this.buffer.slice(0, i).trim(); this.buffer = this.buffer.slice(i + 1);
                if (!line) continue;
                let m; try { m = JSON.parse(line); } catch { continue; }
                const p = this.pending.get(m.id);
                if (p) { this.pending.delete(m.id); m.error ? p.rej(fail("mcp_error", m.error.message)) : p.res(m.result); }
            }
        });
        this.child.stderr.on("data", () => {});
        this.child.on("exit", () => { for (const p of this.pending.values()) p.rej(fail("mcp_gone", this.def.id)); this.pending.clear(); });
        this.child.on("error", error => { for (const p of this.pending.values()) p.rej(fail("mcp_start", error.message)); this.pending.clear(); });
        this.info = await this.request("initialize", { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "kei-studio", version: "0.1.0" } }, 20000);
        this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    }
    request(method, params, ms = 120000) {
        return new Promise((res, rej) => {
            const id = this.next++;
            const timer = setTimeout(() => { this.pending.delete(id); rej(fail("mcp_timeout", `${this.def.id} ${method}`)); }, ms);
            this.pending.set(id, { res: v => { clearTimeout(timer); res(v); }, rej: e => { clearTimeout(timer); rej(e); } });
            this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        });
    }
    async list() { await this.start(); if (!this.tools) this.tools = (await this.request("tools/list", {})).tools ?? []; return this.tools; }
    async call(name, args) { await this.start(); return this.request("tools/call", { name, arguments: args ?? {} }); }
    stop() { try { this.child?.kill(); } catch { /* gone */ } this.child = null; this.tools = null; }
}

// settings(): [{ id, name, command, args, env, cwd, trusted, tools: { toolName: risk }, enabled }]; inbox: a folder.
class McpHub {
    constructor({ settings, inbox }) { this.settings = settings; this.inbox = inbox; this.servers = new Map(); }
    #server(id) {
        const def = (this.settings() ?? []).find(s => s.id === id && s.enabled !== false);
        if (!def) throw fail("mcp_unknown", id);
        let s = this.servers.get(id);
        if (!s || JSON.stringify(s.def) !== JSON.stringify(def)) { s?.stop(); s = new StdioServer(def); this.servers.set(id, s); }
        return s;
    }
    // Every enabled server's tools, named ext__<server>__<tool>, with their risk and whether they ask.
    async tools() {
        const out = [], problems = [];
        for (const def of (this.settings() ?? []).filter(s => s.enabled !== false)) {
            try {
                for (const t of await this.#server(def.id).list()) {
                    const risk = riskOf(t, def);
                    out.push({ name: `ext__${def.id}__${t.name}`, server: def.id, tool: t.name, title: t.title ?? t.name, description: `[${def.name ?? def.id}] ${t.description ?? ""}`.slice(0, 1000), inputSchema: t.inputSchema ?? { type: "object" }, risk, asks: asks(risk, def) });
                }
            } catch (error) { problems.push({ server: def.id, code: error.code ?? "mcp_error", message: error.detail ?? error.message }); }
        }
        return { tools: out, problems };
    }
    // Calls a tool; pictures and files it returns are written to the inbox (named, never run).
    async call(server, tool, args) {
        const r = await this.#server(server).call(tool, args);
        const files = [];
        for (const c of r?.content ?? []) {
            const blob = c.type === "image" ? { data: c.data, mime: c.mimeType } : c.type === "resource" && c.resource?.blob ? { data: c.resource.blob, mime: c.resource.mimeType, uri: c.resource.uri } : null;
            if (!blob || !this.inbox) continue;
            const ext = { "image/png": ".png", "image/jpeg": ".jpg", "model/gltf-binary": ".glb", "model/vrml": ".vrm" }[blob.mime] ?? path.extname(String(blob.uri ?? "")).slice(0, 6) ?? ".bin";
            const name = `${server}-${Date.now().toString(36)}-${files.length}${/^\.[a-z0-9]{1,5}$/.test(ext) ? ext : ".bin"}`;
            fs.mkdirSync(this.inbox, { recursive: true });
            fs.writeFileSync(path.join(this.inbox, name), Buffer.from(blob.data, "base64"));
            files.push(name);
        }
        return { content: r?.content ?? [], isError: Boolean(r?.isError), inbox: files };
    }
    close() { for (const s of this.servers.values()) s.stop(); this.servers.clear(); }
}

module.exports = { McpHub, riskOf, asks };
