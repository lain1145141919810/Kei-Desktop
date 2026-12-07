"use strict";
// The Command Bus (docs/sdk/STUDIO-ARCHITECTURE.md §2.4, docs/sdk/STUDIO-CORE.md). The one way the project changes:
// every source (Studio's screens, Kei Desktop's saves, the CLI, later agents and Blender) sends typed commands; the bus
// checks them, applies a batch as one transaction (all or nothing), records what each entity was before and after, and
// keeps an undo history per source. Commands run one batch at a time, in the order they arrive.
//
// Rules
// - baseRev: a command may name the entity revision it was based on; if the entity changed since, the batch is refused
//   with `conflict` (nothing is silently overwritten).
// - Pins: a field a person changed is pinned. A batch from an automated source that touches a pinned field, or any
//   batch from it that deletes or writes source files, is not applied: it becomes a proposal that a person approves.
// - Undo goes back field by field. If another source has changed one of those fields since, undo is refused and says
//   which, instead of undoing their work.
// - Steps of the same source on the same fields within COALESCE_MS are one undo step (a slider drag, a typed name).
const { same, clone, touched, fail, isObject } = require("./docs");

const COALESCE_MS = 2000;
const HISTORY = 200;
const RISKS = new Set(["safe", "destructive", "source", "exec", "deploy"]);
const keyOf = (kind, id) => `${kind}:${id}`;

class CommandBus {
    // store: { get(kind, id) → rec | null, put(rec) , commit(record) }; rec = { kind, id, rev, data, pins }
    // isHuman(actor) → boolean; now() → ms
    constructor({ store, isHuman = () => false, now = () => Date.now() }) {
        this.store = store;
        this.isHuman = isHuman;
        this.now = now;
        this.commands = new Map();
        this.effects = new Map();
        this.undo = new Map();      // actor → [record]
        this.redo = new Map();
        this.proposals = new Map(); // id → proposal
        this.decided = new Map();   // id → { approved, by, at, result } (the last 50, so the asker can learn the answer)
        this.listeners = new Set();
        this.seq = store.seq ?? 0;
        this.queue = Promise.resolve();
        this.open = null;
        // The undo history and the proposals outlive the process (Studio closed and opened again, one CLI command).
        const kept = store.loadState?.() ?? null;
        for (const [actor, list] of Object.entries(kept?.undo ?? {})) this.undo.set(actor, list);
        for (const [actor, list] of Object.entries(kept?.redo ?? {})) this.redo.set(actor, list);
        for (const p of kept?.proposals ?? []) this.proposals.set(p.id, p);
        for (const d of kept?.decided ?? []) this.decided.set(d.id, d);           // an explicit transaction: { id, actor, label, changes, effects }
        for (const [type, def] of Object.entries(BUILT_IN)) this.register(type, def);
    }
    register(type, def) {
        if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(type) || this.commands.has(type)) throw fail("invalid_command", type);
        if (!RISKS.has(def.risk) || typeof def.run !== "function") throw fail("invalid_command", type);
        this.commands.set(type, def);
    }
    // runner: async (desc) → inverse desc (what undoes it); throws when it cannot be done.
    effect(type, runner) { this.effects.set(type, runner); }
    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    #save() { this.store.saveState?.({ undo: Object.fromEntries(this.undo), redo: Object.fromEntries(this.redo), proposals: [...this.proposals.values()], decided: [...this.decided.values()].slice(-50) }); }
    #decide(id, d) { this.decided.set(id, { id, ...d, at: this.now() }); while (this.decided.size > 50) this.decided.delete(this.decided.keys().next().value); }
    #emit(event) { for (const fn of this.listeners) try { fn(event); } catch { /* a listener's problem */ } }
    #serial(fn) { const run = this.queue.then(fn, fn); this.queue = run.catch(() => {}); return run; }

    // ---- applying
    // session: { actor, scopes: Set } ; commands: [{ type, args, baseRev? }]
    // opts: { label?, dryRun?, approved?, coalesce? (default true), system? (no history: imports) }
    // onProposal(result, session, commands, opts): someone (Kei Agent, for a run's permission) may decide a new proposal
    // at once — after the queue is free, so approving it does not wait on itself. Its answer replaces "pending".
    async apply(session, commands, opts = {}) {
        const res = await this.#serial(() => this.#apply(session, commands, opts));
        if (res?.status === "pending_approval" && !opts.dryRun && this.onProposal) {
            const handled = await this.onProposal(res, session, commands, opts);
            if (handled) return handled;
        }
        return res;
    }
    // Runs fn alone (nothing else is applied meanwhile); fn gets apply() that runs at once. For read-merge-write work.
    exclusive(fn) { return this.#serial(() => fn({ apply: (session, commands, opts = {}) => this.#apply(session, commands, opts) })); }

    async #apply(session, commands, opts) {
        if (!Array.isArray(commands) || !commands.length || commands.length > 500) throw fail("invalid_request", "commands");
        const actor = session.actor;
        if (this.open && this.open.actor !== actor) throw fail("busy", `a transaction of ${this.open.actor} is open`);
        const defs = commands.map(c => {
            const def = this.commands.get(c?.type);
            if (!def) throw fail("unknown_command", String(c?.type));
            if (!isObject(c.args ?? {})) throw fail("invalid_request", `${c.type}: args`);
            if (!session.scopes?.has(def.scope ?? "edit")) throw fail("forbidden", `${c.type} needs ${def.scope ?? "edit"}`);
            return def;
        });
        // What will have to be asked anyway (code, a source file, a deploy, a delete…): its effects are only written
        // down, not done, until a person says yes (else Blender would run before the approval, and again after it).
        const ask = !(this.isHuman(actor) || opts.approved || opts.system);
        const staticReasons = ask ? [...new Set(defs.filter(d => d.risk !== "safe").map(d => d.risk))] : [];
        const tx = this.#tx(this.open, { defer: Boolean(opts.dryRun) || staticReasons.length > 0 });
        try {
            for (let i = 0; i < commands.length; i++) {
                const c = commands[i];
                if (c.baseRev !== undefined) {
                    const rec = this.store.get(c.args?.kind ?? "project", c.args?.id ?? "kei");
                    if ((rec?.rev ?? 0) !== c.baseRev) throw fail("conflict", JSON.stringify({ kind: c.args?.kind, id: c.args?.id, rev: rec?.rev ?? 0, data: rec?.data ?? null }));
                }
                await defs[i].run(clone(c.args ?? {}), tx.api, { actor });
            }
            // Automated sources ask a person before deleting, writing source files, running code or crossing a pin.
            const reasons = ask ? this.#reasons(tx, defs) : [];
            if (opts.dryRun || reasons.length) {
                const preview = this.#summary(tx);
                await this.#rollback(tx);
                if (opts.dryRun) return { status: "dry-run", changes: preview, needsApproval: reasons };
                // Inside an explicit transaction the whole transaction becomes the proposal (it is closed here).
                const all = this.open ? [...this.open.commands, ...commands] : commands;
                const label = opts.label ?? this.open?.label ?? this.#label(tx);
                this.open = null;
                const proposal = { id: `p-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, actor, scopes: [...session.scopes], label, commands: clone(all), reasons, changes: preview, at: this.now() };
                this.proposals.set(proposal.id, proposal);
                this.#save();
                this.#emit({ type: "proposals" });
                return { status: "pending_approval", proposal: proposal.id, reasons, changes: preview };
            }
        } catch (error) {
            await this.#rollback(tx).catch(() => {});
            throw error;
        }
        if (this.open) { this.open.commands.push(...clone(commands)); return { status: "applied", tx: this.open.id }; }
        return this.#commit(actor, tx, opts);
    }

    // An explicit transaction: several apply() calls that are committed (or dropped) together.
    begin(session, label) {
        return this.#serial(() => {
            if (this.open) throw fail("busy", `a transaction of ${this.open.actor} is open`);
            this.open = { id: `t${this.seq + 1}-${this.now()}`, actor: session.actor, label, changes: new Map(), effects: [], commands: [] };
            return { tx: this.open.id };
        });
    }
    commit(session) {
        return this.#serial(() => {
            const open = this.#own(session);
            this.open = null;
            return this.#commit(session.actor, this.#tx(open), { label: open.label, coalesce: false });
        });
    }
    abort(session) {
        return this.#serial(async () => { const open = this.#own(session); this.open = null; await this.#rollback(this.#tx(open)); return { status: "aborted" }; });
    }
    // A source that goes away (a closed connection) leaves nothing half done.
    release(actor) { if (this.open?.actor === actor) return this.abort({ actor }); return Promise.resolve(); }
    #own(session) { if (!this.open || this.open.actor !== session.actor) throw fail("no_transaction"); return this.open; }

    // ---- inside a batch
    // defer: effects are recorded (to show and to propose) but not run.
    #tx(open, { defer = false } = {}) {
        const changes = open ? open.changes : new Map();     // key → { kind, id, before, after, beforeRev }
        const effects = open ? open.effects : [];             // [{ type, desc, inverse }]
        const store = this.store, runners = this.effects;
        const current = (kind, id) => { const c = changes.get(keyOf(kind, id)); return c ? c.after : store.get(kind, id)?.data ?? null; };
        const api = {
            get: (kind, id) => clone(current(kind, id)),
            list: kind => store.list(kind).filter(id => current(kind, id) !== null),
            set: (kind, id, data) => {
                if (typeof kind !== "string" || typeof id !== "string" || !id) throw fail("invalid_request", "entity");
                if (data !== null && !isObject(data)) throw fail("invalid_request", `${kind}:${id} data`);
                const key = keyOf(kind, id), rec = store.get(kind, id);
                const c = changes.get(key) ?? { kind, id, before: clone(rec?.data ?? null), beforeRev: rec?.rev ?? 0 };
                c.after = clone(data);
                changes.set(key, c);
                store.put({ kind, id, rev: (rec?.rev ?? 0), data: c.after, pins: rec?.pins ?? {} });
            },
            effect: async (type, desc) => {
                const run = runners.get(type);
                if (!run) throw fail("unknown_effect", type);
                if (defer) { effects.push({ type, desc: clone(desc), inverse: null, deferred: true }); return; }
                // A runner may say what came of it ({ …inverse, __result }): kept for the answer, not in the history.
                const out = await run(clone(desc));
                let inverse = out, result;
                if (out && typeof out === "object" && !Array.isArray(out) && "__result" in out) ({ __result: result, ...inverse } = out);
                effects.push({ type, desc: clone(desc), inverse, ...(result !== undefined ? { result } : {}) });
            },
        };
        return { api, changes, effects };
    }
    async #rollback(tx) {
        for (const c of tx.changes.values()) { const rec = this.store.get(c.kind, c.id); this.store.put({ kind: c.kind, id: c.id, rev: c.beforeRev, data: c.before, pins: rec?.pins ?? {} }); }
        tx.changes.clear();
        for (const e of tx.effects.splice(0).reverse()) if (!e.deferred) await this.effects.get(e.type)(clone(e.inverse));
    }
    #reasons(tx, defs) {
        const out = new Set(defs.filter(d => d.risk !== "safe").map(d => d.risk));
        for (const c of tx.changes.values()) {
            if (c.before && c.after === null) out.add("destructive");
            const pins = this.store.get(c.kind, c.id)?.pins ?? {};
            if (touched(c.before, c.after).some(f => pins[f])) out.add("pinned");
        }
        return [...out];
    }
    #summary(tx) {
        return [...[...tx.changes.values()].filter(c => !same(c.before, c.after)).map(c => ({ kind: c.kind, id: c.id, op: c.before === null ? "create" : c.after === null ? "delete" : "update", fields: c.before && c.after ? touched(c.before, c.after) : undefined })),
            ...tx.effects.map(e => ({ effect: e.type, desc: e.desc }))];
    }
    #label(tx) {
        const c = [...tx.changes.values()].filter(x => !same(x.before, x.after));
        if (tx.effects.length) return LABEL_OF.effect(tx.effects[0]);
        if (!c.length) return "変更なし";
        const main = c.find(x => x.kind !== "project") ?? c[0];
        const label = LABEL_OF.change(main);
        return c.length > 1 && c.some(x => x !== main && x.kind !== "project") ? `${label} ほか` : label;
    }

    async #commit(actor, tx, opts) {
        const changes = [...tx.changes.values()].filter(c => !same(c.before, c.after));
        if (!changes.length && !tx.effects.length) return { status: "unchanged", seq: this.seq };
        const at = this.now(), human = this.isHuman(actor);
        for (const c of changes) {
            const rec = this.store.get(c.kind, c.id);
            const pins = { ...(rec?.pins ?? {}) };
            if (human && c.after) for (const f of touched(c.before, c.after)) pins[f] = actor;
            this.store.put({ kind: c.kind, id: c.id, rev: c.beforeRev + 1, data: c.after, pins: c.after ? pins : {} });
        }
        const record = { seq: ++this.seq, at, actor, label: opts.label ?? this.#label(tx), changes: changes.map(c => ({ kind: c.kind, id: c.id, before: c.before, after: c.after })),
            effects: tx.effects.map(e => ({ type: e.type, desc: e.desc, inverse: e.inverse })), ...(opts.kind ? { kind: opts.kind } : {}), ...(opts.of ? { of: opts.of } : {}), ...(opts.approvedBy ? { approvedBy: opts.approvedBy } : {}) };
        this.store.commit(record);
        if (!opts.system) {
            const stack = this.undo.get(actor) ?? [];
            const top = stack.at(-1);
            const fields = r => r.changes.map(c => `${c.kind}:${c.id}:${c.before && c.after ? touched(c.before, c.after).join(",") : "*"}`).sort().join("|");
            if (opts.coalesce !== false && !opts.kind && top && !top.effects.length && !record.effects.length && top.seq === record.seq - 1 && at - top.at < COALESCE_MS
                && top.label === record.label && fields(top) === fields(record) && record.changes.every(c => c.before && c.after)) {
                for (const c of top.changes) c.after = record.changes.find(x => x.kind === c.kind && x.id === c.id)?.after ?? c.after;
                top.at = at; top.seqs = [...(top.seqs ?? [top.seq]), record.seq]; top.seq = record.seq;
            } else if (!opts.kind || opts.kind === "redo") {
                stack.push({ ...record, changes: record.changes.map(c => ({ ...c })) });
                if (stack.length > HISTORY) stack.shift();
            }
            this.undo.set(actor, stack);
            if (!opts.kind) this.redo.set(actor, []);
            this.#save();
        }
        this.#emit({ type: "committed", record });
        // What the effects said (Blender's output …), for the one who asked; long text keeps its end.
        const results = tx.effects.filter(e => e.result !== undefined).map(e => ({ type: e.type, result: trimResult(e.result) }));
        return { status: "applied", seq: record.seq, label: record.label, ...(results.length ? { effects: results } : {}) };
    }

    // ---- history
    history(actor) {
        const u = this.undo.get(actor) ?? [], r = this.redo.get(actor) ?? [];
        return { undo: u.length ? { label: u.at(-1).label, seq: u.at(-1).seq } : null, redo: r.length ? { label: r.at(-1).label, seq: r.at(-1).seq } : null, steps: u.length };
    }
    // A person may also take back the last step of another source (an agent): the step is undone in the person's name.
    undoLast(session, actor = session.actor) {
        if (actor !== session.actor && !this.isHuman(session.actor)) return Promise.reject(fail("forbidden", "undo of another source"));
        return this.#serial(() => this.#step(actor, "undo", session.actor));
    }
    redoLast(session) { return this.#serial(() => this.#step(session.actor, "redo")); }
    async #step(actor, kind, by = actor) {
        if (this.open) throw fail("busy");
        const from = kind === "undo" ? this.undo : this.redo, to = kind === "undo" ? this.redo : this.undo;
        const stack = from.get(actor) ?? [];
        const record = stack.at(-1);
        if (!record) throw fail(kind === "undo" ? "nothing_to_undo" : "nothing_to_redo");
        // Each field goes back only if it still holds what this step wrote.
        const blocked = [];
        for (const c of record.changes) {
            const now = this.store.get(c.kind, c.id)?.data ?? null;
            const fields = c.before && c.after ? touched(c.before, c.after) : null;
            const ok = fields ? fields.every(f => same(now?.[f], c.after[f])) && now !== null : same(now, c.after);
            if (!ok) blocked.push({ kind: c.kind, id: c.id, label: LABEL_OF.thing({ ...c, after: now ?? c.after }) });
        }
        if (blocked.length) throw Object.assign(fail(kind === "undo" ? "undo_conflict" : "redo_conflict", blocked.map(b => b.label).join("、")), { blocked });
        const tx = this.#tx(null);
        try {
            for (const c of [...record.changes].reverse()) {
                const now = tx.api.get(c.kind, c.id);
                if (c.before && c.after) { const next = { ...now }; for (const f of touched(c.before, c.after)) { if (f in c.before) next[f] = clone(c.before[f]); else delete next[f]; } tx.api.set(c.kind, c.id, next); }
                else tx.api.set(c.kind, c.id, clone(c.before));
            }
            for (const e of [...record.effects].reverse()) await tx.api.effect(e.type, e.inverse);
        } catch (error) { await this.#rollback(tx).catch(() => {}); throw error; }
        stack.pop();
        const out = await this.#commit(by, tx, { label: record.label, kind, of: record.seq, coalesce: false });
        const back = this.store.last;   // the record just written: the step that undoes this one
        const target = to.get(actor) ?? [];
        if (kind === "undo") { target.push({ ...back, label: record.label, changes: back.changes.map(c => ({ ...c })) }); to.set(actor, target); }
        this.#save();
        return { ...out, label: record.label, kind };
    }

    // ---- proposals (what an automated source asked to do and a person has to approve)
    listProposals() { return [...this.proposals.values()].map(p => clone(p)); }
    proposalStatus(id) { if (this.proposals.has(id)) return { id, status: "pending" }; const d = this.decided.get(id); return d ? { ...clone(d), status: d.error ? "failed" : d.approved ? "approved" : "rejected" } : { id, status: "unknown" }; }
    async approve(session, id) {
        if (!this.isHuman(session.actor) && !session.scopes?.has("approve")) throw fail("forbidden", "approve");
        const p = this.proposals.get(id);
        if (!p) throw fail("not_found", id);
        this.proposals.delete(id);
        const result = await this.apply({ actor: p.actor, scopes: new Set(p.scopes) }, p.commands, { label: p.label, approved: true, approvedBy: session.actor })
            .catch(error => { this.#decide(id, { approved: true, by: session.actor, label: p.label, error: error.code ?? "failed" }); this.#save(); this.#emit({ type: "proposals" }); throw error; });
        this.#decide(id, { approved: true, by: session.actor, label: p.label, seq: result.seq, ...(result.effects ? { effects: result.effects } : {}) });
        this.#save();
        this.#emit({ type: "proposals" });
        return result;
    }
    reject(session, id) {
        if (!this.isHuman(session.actor) && !session.scopes?.has("approve")) throw fail("forbidden", "approve");
        const p = this.proposals.get(id);
        if (!p) throw fail("not_found", id);
        this.proposals.delete(id);
        this.#decide(id, { approved: false, by: session.actor, label: p.label });
        this.#save();
        this.#emit({ type: "proposals" });
        return { status: "rejected" };
    }
}

// An effect's answer kept small: strings keep their last 4000 characters.
function trimResult(v) {
    if (typeof v === "string") return v.length > 4000 ? `…${v.slice(-4000)}` : v;
    if (Array.isArray(v)) return v.slice(0, 200).map(trimResult);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trimResult(x)]));
    return v;
}

// ---- the general commands; specific ones are registered by the core (places.edit …)
const BUILT_IN = {
    "entity.create": { risk: "safe", run(a, tx) { if (tx.get(a.kind, a.id) !== null) throw fail("exists", `${a.kind}:${a.id}`); tx.set(a.kind, a.id, a.data ?? {}); } },
    "entity.put": { risk: "safe", run(a, tx) { tx.set(a.kind, a.id, a.data ?? {}); } },
    "entity.update": { risk: "safe", run(a, tx) {
        const now = tx.get(a.kind, a.id);
        if (now === null) throw fail("not_found", `${a.kind}:${a.id}`);
        const next = { ...now, ...(isObject(a.set) ? a.set : {}) };
        for (const f of Array.isArray(a.unset) ? a.unset : []) delete next[f];
        tx.set(a.kind, a.id, next);
    } },
    "entity.delete": { risk: "destructive", run(a, tx) { if (tx.get(a.kind, a.id) === null) throw fail("not_found", `${a.kind}:${a.id}`); tx.set(a.kind, a.id, null); } },
};

// Short Japanese labels for the history ("元に戻す：…").
const KIND_LABEL = { work: "作品", look: "見た目", fit: "合わせ込み", project: "作品の一覧", mark: "マーク" };
const LABEL_OF = {
    thing(c) {
        if (c.kind === "project") return "作品の一覧";
        const name = c.after?.title ?? c.before?.title ?? (c.kind === "fit" ? (c.id === "kei" ? "ケイ" : c.id.split("/").pop()) : c.id);
        return `${KIND_LABEL[c.kind] ?? c.kind}「${String(name).slice(0, 24)}」`;
    },
    change(c) {
        if (c.kind === "project") return c.after?.active !== c.before?.active ? "Kei で表示する作品" : "並び順";
        const what = LABEL_OF.thing(c);
        return c.before === null ? `${what}を作る` : c.after === null ? `${what}を消す` : `${what}を変える`;
    },
    effect(e) { return { places: "部屋の場所を動かす", package: "パッケージを Kei に入れる・戻す", blender: "Blender でスクリプトを動かす", room: "部屋を作る・作り直す", workshop: "自分のパーツを変える", mocap: "動画からモーションを作る" }[e.type] ?? e.type; },
};

module.exports = { CommandBus, COALESCE_MS, LABEL_OF, keyOf };
