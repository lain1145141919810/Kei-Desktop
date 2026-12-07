"use strict";
// Kei Studio's own agent (docs/sdk/STUDIO-AGENT.md). It works with exactly the tools outside agents get from
// kei-studio-mcp (called in this process, as "agent:kei-studio"), plus the tools of outside MCP servers the user set up
// (McpHub). What it may not do alone waits for a person the same way: Kei's proposals in Studio's header, and an outside
// tool that asks pauses the run until the person answers here. Pictures from render_capture go back to the model, so it
// checks its work by eye. A run has a budget of steps and seconds, and stops when asked.
const { createMcp, TOOLS, INSTRUCTIONS } = require("./mcp");
const { local } = require("./rpc");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
// Commands as the tools that propose them (for the approval card in the conversation).
const COMMAND_TOOLS = { "blender.run": "blender_run_script", "plugin.test": "plugin_test", "plugin.install": "plugin_install", "plugin.uninstall": "plugin_uninstall",
    "package.install": "package_install", "package.rollback": "package_rollback", "work.activate": "work_activate", "workshop.replace": "workshop_part_replace",
    "workshop.remove": "workshop_part_remove", "workshop.performance.delete": "performance_delete", "mocap.make": "mocap_video_to_vrma", "project.restore": "checkpoint_restore",
    "room.remake": "room_make", "entity.delete": "edit_apply", "places.edit": "edit_apply" };
const { chat, KINDS } = require("./llm");
const { runCodex } = require("./codex");

const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
const KEEP_PICTURES = 2;          // the newest tool results keep their pictures; older ones say they were shown
const KEEP_EVENT_PICTURES = 4;    // saved turn history keeps the newest few captured images
const MAX_TURN_EVENTS = 400;      // saved event cap per turn
const SYSTEM = `${INSTRUCTIONS}

You are Kei Studio's built-in agent, working beside the person in Kei Studio. Talk to them in Japanese, briefly.
Before you say something is done, look at it with render_capture and say what you saw. If a result is pending_approval, tell the person what waits for them and continue with what you can do meanwhile; check proposal_status later.
When a step of a workflow is given, do that step only, then summarize what you did and what the person should look at.`;

// How a run treats what needs a person (docs/sdk/STUDIO-AGENT.md "権限"):
//   ask       — the run waits and asks in the conversation (断る / 今回だけ許可 / 全権限を付与); the answer comes back to
//               the model in the same turn (an approved Blender script's output, …)
//   allow_all — everything is allowed (approved by "studio:allow-all", kept in the history, undoable)
//   queue     — as before: Kei's proposals wait in Studio's 確認待ち; outside tools still ask in the conversation
const PERMISSION_MODES = ["ask", "allow_all", "queue"];

class AgentRunner {
    // core: StudioCore; hub: McpHub | null; chatImpl: for tests
    constructor(core, { hub = null, chatImpl = chat } = {}) {
        this.core = core; this.hub = hub; this.chatImpl = chatImpl;
        this.runs = new Map();
        this.conversations = new Map();
        this.dir = core.project?.dir ? path.join(core.project.dir, ".kei", "agents") : null;
        this.client = local(core, { role: "mcp", name: "kei-studio" });
        this.mcp = createMcp({ client: async () => this.client });
        this.ready = this.mcp.handle({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "kei-studio" } } });
        // Codex reaches the core through its own MCP process: its proposals are decided here by its run's permission.
        this.codexRuns = new Map();          // "agent:codex-<secret>" → run
        if (core.bus) core.bus.onProposal = (res, session) => this.#onCodexProposal(res, session);
        this.#load();
    }
    #load() {
        if (!this.dir || !fs.existsSync(this.dir)) return;
        let files = [];
        try { files = fs.readdirSync(this.dir).filter(f => f.endsWith(".json")); } catch { return; }
        for (const f of files) {
            let c;
            try { c = JSON.parse(fs.readFileSync(path.join(this.dir, f), "utf8")); } catch { continue; }
            if (!c || typeof c.id !== "string" || !/^[A-Za-z0-9._-]+$/.test(c.id) || !Array.isArray(c.turns)) continue;
            let dirty = false;
            for (const t of c.turns) {
                if (t && (t.status === "running" || t.status === "asking")) {
                    t.status = "stopped";
                    t.events = Array.isArray(t.events) ? t.events : [];
                    t.events.push({ at: Date.now(), type: "note", text: "Kei Studio が閉じたため、ここで中断しました（このまま続きを送れます）。" });
                    dirty = true;
                }
            }
            if (c.status === "running" || c.status === "asking") { c.status = "stopped"; dirty = true; }
            this.conversations.set(c.id, c);
            for (const t of c.turns) {
                if (!t?.run) continue;
                this.runs.set(t.run, { id: t.run, conversation: c.id, goal: t.goal ?? "", status: t.status ?? "done", events: t.events ?? [],
                    messages: Array.isArray(c.messages) ? c.messages : [], thread: c.thread ?? null, asks: new Map(), stop: false,
                    started: t.at ?? c.created ?? 0, result: t.result ?? null, error: t.error ?? null, mode: "queue" });
            }
            if (c.lastRun && !this.runs.has(c.lastRun)) {
                this.runs.set(c.lastRun, { id: c.lastRun, conversation: c.id, goal: c.title ?? "", status: c.status ?? "done", events: [],
                    messages: Array.isArray(c.messages) ? c.messages : [], thread: c.thread ?? null, asks: new Map(), stop: false,
                    started: c.updated ?? c.created ?? 0, result: null, error: null, mode: "queue" });
            }
            if (dirty) this.#save(c);
        }
    }
    #save(conv) {
        if (!this.dir || !conv?.id || !/^[A-Za-z0-9._-]+$/.test(conv.id)) return;
        try {
            fs.mkdirSync(this.dir, { recursive: true });
            const out = {
                id: conv.id, title: conv.title, created: conv.created, updated: conv.updated,
                provider: conv.provider ?? null, model: conv.model ?? null,
                thread: conv.thread ?? null, lastRun: conv.lastRun ?? null, status: conv.status,
                messages: stripImages(conv.messages ?? []),
                turns: (conv.turns ?? []).map(t => ({
                    run: t.run, goal: t.goal, at: t.at, status: t.status,
                    result: t.result ?? null, error: t.error ?? null,
                    events: trimTurnEvents(t.events ?? []),
                })),
            };
            const file = path.join(this.dir, `${conv.id}.json`);
            const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 6)}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
            fs.renameSync(tmp, file);
        } catch { /* ignore if project folder is gone */ }
    }
    #findConv(ref) {
        if (!ref || typeof ref !== "string") return null;
        if (this.conversations.has(ref)) return this.conversations.get(ref);
        const cid = this.runs.get(ref)?.conversation;
        return cid ? this.conversations.get(cid) ?? null : null;
    }
    #activeRun(conv) {
        const r = conv?.lastRun ? this.runs.get(conv.lastRun) : null;
        return r && (r.status === "running" || r.status === "asking") ? r.id : null;
    }
    list() {
        return [...this.conversations.values()]
            .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))
            .map(c => ({ id: c.id, title: c.title, created: c.created, updated: c.updated, provider: c.provider ?? null,
                model: c.model ?? null, status: c.status, turns: (c.turns ?? []).length, hasThread: Boolean(c.thread),
                lastRun: c.lastRun ?? null, activeRun: this.#activeRun(c) }));
    }
    conversation(id) {
        const c = this.conversations.get(String(id));
        if (!c) throw fail("not_found", id);
        return { ...c, activeRun: this.#activeRun(c) };
    }
    remove(id) {
        const c = this.conversations.get(String(id));
        if (!c) throw fail("not_found", id);
        if (this.#activeRun(c)) throw fail("busy", "実行中の会話は消せません");
        this.conversations.delete(c.id);
        for (const t of c.turns ?? []) if (t?.run) this.runs.delete(t.run);
        if (c.lastRun) this.runs.delete(c.lastRun);
        if (this.dir) { const file = path.join(this.dir, `${c.id}.json`); try { if (fs.existsSync(file)) fs.rmSync(file); } catch { /* ignore */ } }
        return { ok: true, id: c.id };
    }
    #onCodexProposal(res, session) {
        const run = this.codexRuns.get(session?.actor);
        if (!run || run.mode === "queue" || run.stop) return null;
        const p = this.core.bus.listProposals().find(x => x.id === res.proposal);
        const type = p?.commands?.[0]?.type ?? "";
        const tool = COMMAND_TOOLS[type] ?? type;
        return this.#decide(run, run.emit, { name: tool, args: p?.commands?.length === 1 ? p.commands[0].args : p?.commands }, res);
    }
    // spec: { goal, settings: { provider, model, baseUrl, apiKey }, budget: { steps, seconds }, context?: text, history?: messages }
    // Returns the run id at once; events come through onEvent(run, event).
    start(spec, onEvent = () => {}) {
        if (!spec?.goal || typeof spec.goal !== "string") throw fail("invalid_request", "goal");
        const now = Date.now();
        const id = `a-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        // Continuing a conversation (by run id or conversation id): earlier messages come first (pictures as notes).
        const existing = spec.continue ? this.#findConv(spec.continue) : null;
        const before = existing ? existing.messages ?? [] : spec.continue ? this.runs.get(spec.continue)?.messages ?? [] : spec.history ?? [];
        const history = stripImages(before);
        const mode = PERMISSION_MODES.includes(spec.permissionMode) ? spec.permissionMode : "queue";
        const conv = existing ?? {
            id: `c-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            title: spec.goal.trim().replace(/\s+/g, " ").slice(0, 48) || "会話",
            created: now, updated: now, provider: spec.settings?.provider ?? null, model: spec.settings?.model || null,
            thread: null, lastRun: id, status: "running", messages: history, turns: [],
        };
        conv.updated = now;
        conv.provider = spec.settings?.provider ?? conv.provider;
        conv.model = spec.settings?.model || conv.model;
        conv.lastRun = id;
        conv.status = "running";
        if (!existing) this.conversations.set(conv.id, conv);
        const turn = { run: id, goal: spec.goal.slice(0, 4000), at: now, status: "running", result: null, error: null, events: [] };
        conv.turns.push(turn);
        const run = { id, conversation: conv.id, goal: turn.goal, status: "running", events: [], messages: history, asks: new Map(), stop: false, started: now, result: null, mode };
        this.runs.set(id, run);
        this.#save(conv);
        const emit = event => {
            const stamped = { at: Date.now(), ...event };
            run.events.push(stamped); if (run.events.length > 500) run.events.shift();
            turn.events.push(stamped); if (turn.events.length > MAX_TURN_EVENTS) turn.events.shift();
            conv.updated = stamped.at;
            if (["text", "tool", "result", "note", "ask", "permission"].includes(event.type)) this.#save(conv);
            onEvent(id, event);
        };
        run.emit = emit;
        // Codex (signed in with ChatGPT) runs its own loop with Kei Studio's MCP server; the others run here.
        const codex = KINDS[spec.settings?.provider]?.wire === "codex";
        if (codex) run.thread = spec.continue ? (existing?.thread ?? this.runs.get(spec.continue)?.thread ?? null) : null;
        run.done = (codex ? this.#codex(run, spec, emit, conv) : this.#loop(run, spec, emit)).then(r => {
            run.status = run.stop ? "stopped" : "done"; run.result = r;
            turn.status = run.status; turn.result = r;
            conv.status = run.status; conv.messages = run.messages;
            if (run.thread) conv.thread = run.thread;
            conv.updated = Date.now();
            emit({ type: "done", text: r });
            this.#save(conv);
            return r;
        }, error => {
            run.status = "failed"; run.error = { code: error.code ?? "agent_failed", message: String(error.detail ?? error.message).slice(0, 500) };
            turn.status = "failed"; turn.error = run.error;
            conv.status = "failed"; conv.messages = run.messages;
            if (run.thread) conv.thread = run.thread;
            conv.updated = Date.now();
            emit({ type: "error", ...run.error });
            this.#save(conv);
            return null;
        });
        return { run: id, conversation: conv.id, permissionMode: mode };
    }
    // The person changes a running run's permission; to allow_all, whatever waits is allowed at once.
    setPermissionMode(id, mode) {
        const r = this.runs.get(id);
        if (!r) throw fail("not_found", id);
        if (!PERMISSION_MODES.includes(mode)) throw fail("invalid_request", "mode");
        r.mode = mode;
        r.emit?.({ type: "permission", mode });
        if (mode === "allow_all") for (const a of [...r.asks.values()]) a.resolve("allow_all");
        return { run: id, permissionMode: mode };
    }
    setPermissionModeAll(mode) { for (const r of this.runs.values()) if (["running", "asking"].includes(r.status)) this.setPermissionMode(r.id, mode); }
    stopRun(id) { const r = this.runs.get(id); if (!r) throw fail("not_found", id); r.stop = true; for (const a of r.asks.values()) a.resolve("deny"); return { status: "stopping" }; }
    // decision: deny | allow | allow_all (yes: true/false as before).
    answer(id, ask, decision) {
        const r = this.runs.get(id), a = r?.asks.get(ask);
        if (!a) throw fail("not_found", ask);
        const d = decision === true ? "allow" : decision === false ? "deny" : ["deny", "allow", "allow_all"].includes(decision) ? decision : "deny";
        if (d === "allow_all") { r.mode = "allow_all"; r.emit?.({ type: "permission", mode: "allow_all" }); for (const other of [...r.asks.values()]) other.resolve("allow_all"); }
        else a.resolve(d);
        return { ok: true, decision: d, permissionMode: r.mode };
    }
    get(id) { const r = this.runs.get(id); if (!r) throw fail("not_found", id); return { id: r.id, goal: r.goal, status: r.status, events: r.events, result: r.result, error: r.error ?? null, asking: [...r.asks.keys()] }; }

    async #tools() {
        await this.ready;
        const ext = this.hub ? await this.hub.tools().catch(() => ({ tools: [], problems: [] })) : { tools: [], problems: [] };
        return { kei: TOOLS, ext: ext.tools, problems: ext.problems };
    }
    async #codex(run, spec, emit, conv) {
        const workshop = this.core.paths?.workshop ?? "";
        emit({ type: "note", text: run.thread ? "Codex で続けます。" : "Codex（ChatGPT のログイン）に頼みました。Kei Studio の道具は MCP で渡しています。" });
        // A name nobody can guess, for this run only: what joins under it is this Codex, and gets this run's permission.
        const client = `codex-${crypto.randomBytes(12).toString("hex")}`;
        this.codexRuns.set(`agent:${client}`, run);
        const prompt = spec.context ? `${spec.context}\n\n${run.goal}` : run.goal;
        run.messages.push({ role: "user", content: [{ type: "text", text: prompt }] });
        const said = [];
        const wrapEmit = event => { if (event.type === "text" && event.text) said.push(event.text); emit(event); };
        try {
            const r = await runCodex({ goal: prompt, settings: spec.settings, resume: run.thread,
                cwd: this.core.project?.dir ?? process.cwd(), profile: path.dirname(workshop), project: this.core.project?.dir ?? "", client }, wrapEmit, {
                isStopped: () => run.stop,
                onThread: th => { run.thread = th; if (conv) { conv.thread = th; conv.updated = Date.now(); this.#save(conv); } },
            });
            run.thread = r.thread ?? run.thread;
            const summary = r.text || said.join("\n");
            if (summary) run.messages.push({ role: "assistant", content: [{ type: "text", text: summary }] });
            return r.text;
        } catch (error) {
            if (said.length) run.messages.push({ role: "assistant", content: [{ type: "text", text: said.join("\n") }] });
            throw error;
        } finally { this.codexRuns.delete(`agent:${client}`); }
    }
    async #loop(run, spec, emit) {
        const budget = { steps: Math.min(120, spec.budget?.steps ?? 60), ms: Math.min(3600, spec.budget?.seconds ?? 1200) * 1000 };
        const tools = await this.#tools();
        for (const p of tools.problems) emit({ type: "note", text: `外部の MCP「${p.server}」につながりませんでした（${p.message}）` });
        const all = [...tools.kei.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })), ...tools.ext.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))];
        run.messages.push({ role: "user", content: [{ type: "text", text: spec.context ? `${spec.context}\n\n${run.goal}` : run.goal }] });
        for (let step = 0; step < budget.steps; step++) {
            if (run.stop) return "止めました。";
            if (Date.now() - run.started > budget.ms) return "時間の上限に達したので止めました。";
            const reply = await this.chatImpl(spec.settings, { system: SYSTEM, messages: run.messages, tools: all });
            if (reply.imagesDropped && !run.toldImages) { run.toldImages = true; emit({ type: "note", text: "このモデルは画像を読めないので、撮った絵は文字の説明に置き換えて送っています。" }); }
            // DeepSeek's reasoning goes back with its tool calls on the next turn (deepseek-reasoner asks for it).
            const content = [...(reply.reasoning ? [{ type: "reasoning", text: reply.reasoning }] : []), ...(reply.text ? [{ type: "text", text: reply.text }] : []), ...reply.toolCalls.map(c => ({ type: "tool_call", id: c.id, name: c.name, args: c.args }))];
            run.messages.push({ role: "assistant", content: content.length ? content : [{ type: "text", text: "" }] });
            if (reply.text) emit({ type: "text", text: reply.text });
            if (!reply.toolCalls.length) return reply.text;
            const results = [];
            for (const call of reply.toolCalls) {
                if (run.stop) { results.push({ type: "tool_result", id: call.id, name: call.name, content: [{ type: "text", text: "stopped by the person" }], isError: true }); continue; }
                results.push(await this.#call(run, call, tools, emit));
            }
            // Older pictures are replaced by a note (they were seen), to keep the conversation small.
            let pictures = 0;
            for (let i = run.messages.length - 1; i >= 0; i--) for (const p of run.messages[i].content) if (p.type === "tool_result") {
                if (p.content.some(c => c.type === "image") && ++pictures > KEEP_PICTURES) p.content = p.content.map(c => c.type === "image" ? { type: "text", text: "(picture shown earlier)" } : c);
            }
            run.messages.push({ role: "user", content: results });
        }
        return "手順の上限に達したので止めました。続けるときは、もう一度頼んでください。";
    }
    async #call(run, call, tools, emit) {
        const ext = tools.ext.find(t => t.name === call.name);
        emit({ type: "tool", name: call.name, args: summarize(call.args) });
        try {
            if (ext) {
                if (ext.asks && run.mode === "allow_all") emit({ type: "note", text: `全権限で「${ext.server}」の ${ext.tool} を使いました。` });
                else if (ext.asks) {
                    const d = await this.#ask(run, emit, { kind: "mcp", server: ext.server, tool: ext.tool, risk: ext.risk, args: summarize(call.args, 2000) });
                    if (d === "deny") { emit({ type: "result", name: call.name, text: "人が断りました" }); return { type: "tool_result", id: call.id, name: call.name, content: [{ type: "text", text: "The person declined this call." }], isError: true }; }
                }
                const r = await this.hub.call(ext.server, ext.tool, call.args);
                const parts = r.content.map(c => c.type === "image" ? { type: "image", mime: c.mimeType, data: c.data } : { type: "text", text: c.type === "text" ? c.text : JSON.stringify(c).slice(0, 4000) });
                if (r.inbox.length) parts.push({ type: "text", text: `Files saved to the project's inbox: ${r.inbox.join(", ")} (bring them in with inbox_import).` });
                emit({ type: "result", name: call.name, text: textOf(parts).slice(0, 400), inbox: r.inbox });
                return { type: "tool_result", id: call.id, name: call.name, content: parts.length ? parts : [{ type: "text", text: "(no content)" }], isError: r.isError };
            }
            const m = await this.mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: call.name, arguments: call.args ?? {} } });
            if (m.error) return { type: "tool_result", id: call.id, name: call.name, content: [{ type: "text", text: m.error.message }], isError: true };
            // Kei's own tool asked for a person: decided here by the run's permission (queue: left in 確認待ち).
            const pending = m.result?.structuredContent?.status === "pending_approval" ? m.result.structuredContent : null;
            if (pending?.proposal && run.mode !== "queue") {
                const decided = await this.#decide(run, emit, call, pending);
                emit({ type: "result", name: call.name, text: JSON.stringify(decided).slice(0, 400), error: decided.status !== "applied" });
                return { type: "tool_result", id: call.id, name: call.name, content: [{ type: "text", text: JSON.stringify(decided, null, 2).slice(0, 16000) }], isError: decided.status !== "applied" };
            }
            const parts = (m.result.content ?? []).map(c => c.type === "image" ? { type: "image", mime: c.mimeType, data: c.data } : { type: "text", text: String(c.text ?? "") });
            const pics = parts.filter(p => p.type === "image");
            emit({ type: "result", name: call.name, text: textOf(parts).slice(0, 400), error: Boolean(m.result.isError), pictures: pics.slice(0, 4) });
            return { type: "tool_result", id: call.id, name: call.name, content: parts, isError: Boolean(m.result.isError) };
        } catch (error) {
            emit({ type: "result", name: call.name, text: `${error.code ?? "error"}: ${error.detail ?? error.message}`, error: true });
            return { type: "tool_result", id: call.id, name: call.name, content: [{ type: "text", text: `${error.code ?? "error"}: ${error.detail ?? error.message}` }], isError: true };
        }
    }
    // Waits for the person (or the run's permission changing): deny | allow | allow_all.
    async #ask(run, emit, info) {
        if (run.mode === "allow_all") return "allow_all";
        const ask = `q${run.asks.size + 1}-${Date.now().toString(36)}`;
        let watch = null;
        const answer = new Promise(resolve => {
            run.asks.set(ask, { resolve });
            // A Kei proposal decided elsewhere meanwhile (Studio's 確認待ち): the run goes on with that.
            if (info.proposal) watch = setInterval(() => { const st = this.core.bus.proposalStatus(info.proposal).status; if (st !== "pending") resolve(st === "approved" ? "decided:approved" : "decided:rejected"); }, 500);
        });
        run.status = "asking";
        emit({ type: "ask", ask, ...info });
        const d = await answer;
        clearInterval(watch);
        run.asks.delete(ask);
        if (run.status === "asking") run.status = "running";
        return d;
    }
    // A Kei proposal: allowed (the answer of the change, with Blender's output and the like) or declined.
    async #decide(run, emit, call, pending) {
        const id = pending.proposal, bus = this.core.bus;
        const p = bus.listProposals().find(x => x.id === id);
        this.core.inlineProposals?.add(id);
        try {
            let d = run.mode === "allow_all" ? "allow_all" : await this.#ask(run, emit, { kind: "kei", proposal: id, tool: call.name, label: p?.label ?? call.name, reasons: pending.reasons ?? p?.reasons ?? [], risk: (pending.reasons ?? [])[0] ?? "approval", args: summarize(call.args, 2000) });
            if (d === "decided:approved" || d === "decided:rejected") {
                const st = bus.proposalStatus(id);
                return d === "decided:approved" ? { status: "applied", decidedIn: "Kei Studio", ...flat(st.effects) } : { status: "rejected", note: "The person declined it in Kei Studio." };
            }
            if (d === "deny") { if (bus.proposals.has(id)) bus.reject(this.core.session("studio"), id); return { status: "rejected", note: "The person declined this." }; }
            if (!bus.proposals.has(id)) { const st = bus.proposalStatus(id); return st.status === "approved" ? { status: "applied", ...flat(st.effects) } : { status: st.status }; }
            const by = d === "allow_all" ? { actor: "studio:allow-all", role: "studio", scopes: new Set(["read", "approve"]) } : this.core.session("studio");
            if (d === "allow_all" && run.mode !== "allow_all") { run.mode = "allow_all"; emit({ type: "permission", mode: "allow_all" }); }
            const r = await bus.approve(by, id);
            if (d === "allow_all") emit({ type: "note", text: `全権限で「${p?.label ?? call.name}」を許可しました。` });
            return { status: r.status, seq: r.seq, label: r.label, ...flat(r.effects) };
        } catch (error) {
            return { status: "failed", error: `${error.code ?? "error"}: ${error.detail ?? error.message}` };
        } finally { this.core.inlineProposals?.delete(id); }
    }
    close() { this.client.close(); }
}
// Effects' answers laid flat for the model (Blender's exit, output and inbox at the top).
const flat = effects => { const out = {}; for (const e of effects ?? []) if (e?.result && typeof e.result === "object") Object.assign(out, e.result); return Object.keys(out).length ? out : effects?.length ? { effects } : {}; };
const textOf = parts => parts.filter(p => p.type === "text").map(p => p.text).join("\n");
const summarize = (args, n = 300) => { const t = JSON.stringify(args ?? {}); return t.length > n ? t.slice(0, n) + "…" : t; };
const stripImages = messages => JSON.parse(JSON.stringify(messages ?? [])).map(m => ({
    ...m,
    content: Array.isArray(m?.content) ? m.content.map(p => p?.type === "tool_result" && Array.isArray(p.content)
        ? { ...p, content: p.content.map(c => c?.type === "image" ? { type: "text", text: "(picture shown earlier)" } : c) } : p) : [],
}));
function trimTurnEvents(events) {
    const sliced = (events ?? []).slice(-MAX_TURN_EVENTS);
    let kept = 0;
    const out = new Array(sliced.length);
    for (let i = sliced.length - 1; i >= 0; i--) {
        const e = sliced[i];
        if (e?.pictures?.length) {
            if (++kept <= KEEP_EVENT_PICTURES) out[i] = e;
            else { const { pictures: _drop, ...rest } = e; out[i] = rest; }
        } else out[i] = e;
    }
    return out;
}

module.exports = { AgentRunner, SYSTEM, PERMISSION_MODES };
