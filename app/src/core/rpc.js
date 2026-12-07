"use strict";
// JSON-RPC 2.0 between Kei Studio's core and its clients (Studio's main process, the CLI, the MCP server), one JSON
// message per line over a local socket (a named pipe on Windows). The first message must be hello with the token from
// the project's .kei/core.lock; until then nothing else is answered.
// Both ways: a client may offer methods to the core ("provide"), which the core then calls on it — Kei Studio offers
// render.capture, because only a window can draw.
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const fs = require("node:fs");

const MAX_LINE = 64 * 1024 * 1024;

function pipeFor(projectDir) {
    const tag = crypto.createHash("sha256").update(path.resolve(projectDir).toLowerCase()).digest("hex").slice(0, 16);
    return process.platform === "win32" ? `\\\\.\\pipe\\kei-studio-${tag}` : path.join(os.tmpdir(), `kei-studio-${tag}.sock`);
}

function lines(socket, onMessage) {
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", chunk => {
        buffer += chunk;
        if (buffer.length > MAX_LINE) { socket.destroy(); return; }
        let i;
        while ((i = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
            if (!line.trim()) continue;
            let msg; try { msg = JSON.parse(line); } catch { socket.destroy(); return; }
            onMessage(msg);
        }
    });
}
const send = (socket, msg) => { if (!socket.destroyed) socket.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n"); };
const errorOf = e => ({ code: typeof e?.code === "string" ? e.code : "internal_error", message: String(e?.detail ?? e?.message ?? e?.code ?? e).slice(0, 2000) });

// Where a socket listens: a named pipe or socket path, or "tcp:127.0.0.1:<port>" (port 0: any free one).
function listenOn(server, pipe) {
    return new Promise((resolve, reject) => {
        server.once("error", reject);
        const done = () => { server.off("error", reject); const a = server.address(); resolve(typeof a === "string" || !a ? pipe : `tcp:127.0.0.1:${a.port}`); };
        if (pipe.startsWith("tcp:")) server.listen(Number(pipe.split(":")[2]) || 0, "127.0.0.1", done);
        else { if (process.platform !== "win32") fs.rmSync(pipe, { force: true }); server.listen(pipe, done); }
    });
}
const target = pipe => pipe.startsWith("tcp:") ? { host: "127.0.0.1", port: Number(pipe.split(":")[2]) } : { path: pipe };

// core: StudioCore; token: the secret in core.lock. Resolves { server, pipe } (pipe: where it really listens; where a
// local socket may not be opened, as in some sandboxes, it falls back to TCP on 127.0.0.1).
function serve(core, { pipe, token }) {
    const methods = core.methods();
    const clients = new Set();
    let nextAsk = 1;
    core.on((method, params) => { for (const c of clients) if (c.session) send(c.socket, { method, params }); });
    const server = net.createServer(socket => {
        const client = { socket, session: null, asks: new Map(), provided: [] };
        clients.add(client);
        socket.on("close", () => {
            clients.delete(client);
            for (const m of client.provided) core.unprovide(m, client);
            for (const a of client.asks.values()) a.rej(Object.assign(new Error("provider_gone"), { code: "provider_gone" }));
            if (client.session) void core.bus.release(client.session.actor).catch(() => {});
        });
        socket.on("error", () => {});
        lines(socket, async msg => {
            // An answer to something the core asked this client.
            if (msg.method === undefined && typeof msg.id === "string" && client.asks.has(msg.id)) {
                const a = client.asks.get(msg.id); client.asks.delete(msg.id);
                if (msg.error) a.rej(Object.assign(new Error(msg.error.message || msg.error.code), { code: msg.error.code, detail: msg.error.message })); else a.res(msg.result);
                return;
            }
            const reply = (result, error) => { if (msg.id !== undefined) send(socket, error ? { id: msg.id, error: errorOf(error) } : { id: msg.id, result: result ?? null }); };
            if (!client.session) {
                const given = Buffer.from(String(msg.params?.token ?? "")), want = Buffer.from(token);
                if (msg.method !== "hello" || given.length !== want.length || !crypto.timingSafeEqual(given, want)) { reply(null, { code: "forbidden" }); socket.end(); return; }
                try { client.session = core.session(String(msg.params?.role ?? "cli"), String(msg.params?.name ?? "cli")); } catch (e) { reply(null, e); socket.end(); return; }
                reply({ actor: client.session.actor, scopes: [...client.session.scopes] });
                return;
            }
            if (msg.method === "provide") {
                const list = (Array.isArray(msg.params?.methods) ? msg.params.methods : []).filter(m => typeof m === "string");
                for (const m of list) {
                    core.provide(m, client, params => new Promise((res, rej) => {
                        const id = `s${nextAsk++}`;
                        client.asks.set(id, { res, rej });
                        send(socket, { id, method: m, params });
                    }));
                    client.provided.push(m);
                }
                reply({ provided: list });
                return;
            }
            const fn = methods[msg.method];
            if (!fn) { reply(null, { code: "unknown_method", detail: String(msg.method) }); return; }
            try { reply(await fn(client.session, msg.params ?? {})); } catch (e) { reply(null, e); }
        });
    });
    return listenOn(server, pipe).catch(error => {
        if (pipe.startsWith("tcp:") || !["EPERM", "EACCES"].includes(error.code)) throw error;
        return listenOn(server, "tcp:127.0.0.1:0");
    }).then(where => ({ server, pipe: where }));
}

// The same calls without a socket, for a command run in the process that opened the project (the CLI).
function local(core, hello = { role: "cli", name: "cli" }) {
    const session = core.session(hello.role, hello.name), methods = core.methods(), listeners = new Map();
    const off = core.on((method, params) => { for (const fn of listeners.get(method) ?? []) try { fn(params); } catch { /* next */ } });
    return {
        session: { actor: session.actor, scopes: [...session.scopes] },
        async call(method, params = {}) { const fn = methods[method]; if (!fn) throw Object.assign(new Error(method), { code: "unknown_method" }); return fn(session, params); },
        on(method, fn) { const set = listeners.get(method) ?? new Set(); set.add(fn); listeners.set(method, set); return () => set.delete(fn); },
        async provide(handlers) { for (const [m, fn] of Object.entries(handlers)) core.provide(m, this, fn); return { provided: Object.keys(handlers) }; },
        close() { off(); void core.bus.release(session.actor).catch(() => {}); },
    };
}

// A client. hello: { role, name }. Returns { call(method, params), on(method, fn), close(), session }.
function connect(pipe, token, hello = { role: "cli", name: "cli" }) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(target(pipe));
        const pending = new Map(), listeners = new Map(), offered = new Map();
        let next = 1;
        const call = (method, params = {}) => new Promise((res, rej) => {
            const id = next++;
            pending.set(id, { res, rej });
            send(socket, { id, method, params });
        });
        lines(socket, msg => {
            if (msg.method && msg.id !== undefined && offered.has(msg.method)) {     // the core asks this client
                Promise.resolve().then(() => offered.get(msg.method)(msg.params ?? {})).then(result => send(socket, { id: msg.id, result: result ?? null }), error => send(socket, { id: msg.id, error: errorOf(error) }));
            } else if (msg.id !== undefined && pending.has(msg.id)) {
                const p = pending.get(msg.id); pending.delete(msg.id);
                if (msg.error) p.rej(Object.assign(new Error(msg.error.message || msg.error.code), { code: msg.error.code, detail: msg.error.message })); else p.res(msg.result);
            } else if (msg.method) for (const fn of listeners.get(msg.method) ?? []) try { fn(msg.params); } catch { /* next */ }
        });
        socket.on("error", error => { reject(error); for (const p of pending.values()) p.rej(error); pending.clear(); });
        socket.on("close", () => { for (const p of pending.values()) p.rej(Object.assign(new Error("core_gone"), { code: "core_gone" })); pending.clear(); for (const fn of listeners.get("close") ?? []) fn(); });
        socket.once("connect", () => {
            call("hello", { token, ...hello }).then(session => resolve({
                session, call,
                on(method, fn) { const set = listeners.get(method) ?? new Set(); set.add(fn); listeners.set(method, set); return () => set.delete(fn); },
                // Offers methods to the core: handlers[method](params) → result.
                provide(handlers) { for (const [m, fn] of Object.entries(handlers)) offered.set(m, fn); return call("provide", { methods: Object.keys(handlers) }); },
                close() { socket.end(); },
            }), reject);
        });
    });
}

module.exports = { serve, connect, local, pipeFor };
