"use strict";
// Kei Studio's core (docs/sdk/STUDIO-CORE.md): the one holder of a project's state. Studio's screens, Kei Desktop (through
// its files), the CLI and, later, agents and Blender all change it through the Command Bus. P0 holds the user's works,
// looks and character fits as entities, and the room places edit; it keeps Kei Desktop's files (data/content/user/*.json)
// in step, so Kei shows what Studio made, and what is changed in Kei comes back into the project.
const { CommandBus } = require("./bus");
const { Project } = require("./project");
const { DOCS, NAME_OF, PROJECT, split, join, fieldDiff, merge3, same, clone, fail } = require("./docs");
const { UserStore } = require("../main/user-store");
const { ContentLibrary } = require("../main/content-library");
const { editPlaces, readPlaces } = require("../main/glb-edit");
const W = require("../renderer/stage/works.js");      // Kei's own reasoning about works (what fits, what is missing)
const P = require("../renderer/stage/pieces.js");     // a room's furniture and layouts (shared with the renderer)
const { roomPieces } = require("./glb-pieces");
const { buildPackage, listBuilds } = require("./build");
const { clipToVrma } = require("./vrma");
const { Workshop } = require("../main/workshop");
const { readGlb } = require("../main/glb-edit");
const { KINDS } = require("./llm");
const { codexStatus, codexModels } = require("./codex");
const { listModels } = require("./llm");
const { registerCreator } = require("./creator");
const { registerPlugins } = require("./plugins");
const { registerMarks } = require("./marks");
// One named model setting, kept in shape (the fine settings are checked again by llm.js when used).
function cleanProfile(x = {}) {
    const str = (v, n) => typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined;
    const num = v => v === "" || v == null || !Number.isFinite(Number(v)) ? undefined : Number(v);
    const headers = x.headers && typeof x.headers === "object" && !Array.isArray(x.headers) ? Object.fromEntries(Object.entries(x.headers).filter(([k, v]) => /^[A-Za-z0-9-]{1,64}$/.test(k) && typeof v === "string" && !/[\r\n]/.test(v)).slice(0, 20).map(([k, v]) => [k, v.slice(0, 2000)])) : undefined;
    return { id: /^[a-z0-9][a-z0-9-]{0,31}$/.test(x.id ?? "") ? x.id : `p-${Math.random().toString(36).slice(2, 8)}`, name: str(x.name, 40) ?? "設定",
        provider: KINDS[x.provider] ? x.provider : "anthropic", model: str(x.model, 120) ?? "", baseUrl: str(x.baseUrl, 300),
        temperature: num(x.temperature), maxTokens: num(x.maxTokens), timeout: num(x.timeout), headers: headers && Object.keys(headers).length ? headers : undefined,
        proxy: str(x.proxy, 300), apiVersion: str(x.apiVersion, 30),
        codexPath: Array.isArray(x.codexPath) && x.codexPath.every(v => typeof v === "string") ? x.codexPath.slice(0, 6) : str(x.codexPath, 400) };
}
const { makeRoom } = require("./roomgen");
const { McpHub } = require("./mcp-client");
const { AgentRunner, PERMISSION_MODES } = require("./agent");
const { Workflows } = require("./workflow");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const HUMANS = new Set(["studio", "kei"]);       // a person at Studio's screens, a person at Kei Desktop
const NAMES = Object.keys(DOCS);
const ORDER_FIELD = { works: "worksOrder", looks: "looksOrder", fits: "fitsOrder" };
const ALL_SCOPES = ["read", "edit", "source", "approve"];
const SCOPES = { studio: [...ALL_SCOPES, "render", "export"], kei: ["read", "edit"], cli: ["read", "edit", "render", "export"], mcp: ["read", "edit", "render", "export"], system: ALL_SCOPES };
const LOOKS = [{ id: "universal.standard", title: "標準" }, { id: "universal.toon", title: "トゥーン" }, { id: "universal.film", title: "映画風" }, { id: "official", title: "公式シネマティック（公式オフィスの部屋だけ）" }];
const ANGLES = ["front", "three-quarter", "left", "right", "back", "top", "face", "scene"];
const VERSIONS_KEPT = 30;

// Only a person at Kei Studio's screens starts the agent, answers it, configures servers or approves workflow steps.
function human(session) { if (session.role !== "studio") throw fail("forbidden", "a person in Kei Studio"); }
const TOOL_NAMES = () => require("./mcp").TOOLS.map(t => t.name);

class StudioCore {
    // project: the project folder; keiUser: Kei's data/content/user; content: Kei's data/content (parts);
    // builtins: folders of the parts that come with Kei.
    // workshop: Kei Studio's folder of the user's own parts (data/studio), where exported motions go.
    // profile: Kei's data folder (data/), where the host's plugins are; by default the one above workshop.
    constructor({ project, keiUser, content, workshop, profile, builtins = [], now = () => Date.now(), chatImpl }) {
        this.chatImpl = chatImpl;
        this.paths = { project, keiUser, content, workshop, profile };
        this.project = new Project(project);
        this.builtins = builtins;
        this.now = now;
        this.listeners = new Set();
        this.versions = new Map();     // doc name → { n, docs: Map n → doc }
        this.published = new Map();    // doc name → what Kei's file was made to hold (or was seen holding)
        this.keiSession = this.session("kei");
        this.providers = new Map();    // method → { owner, fn }: what a connected window can do (render.capture)
        this.lastValidation = null;
        this.rooms = new Map();        // "<package>@<version>#<rev>#<file>" → roomPieces()
        this.inlineProposals = new Set();   // proposals asked about in Kei Agent's conversation (not shown again in 確認待ち)
    }
    provide(method, owner, fn) { this.providers.set(method, { owner, fn }); this.#notify("providers.changed", { methods: [...this.providers.keys()] }); }
    unprovide(method, owner) { if (this.providers.get(method)?.owner === owner) { this.providers.delete(method); this.#notify("providers.changed", { methods: [...this.providers.keys()] }); } }
    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    // A run's events to the screens (Kei Agent's conversation), also for runs a workflow started.
    emitAgentEvent(run, event) { this.#notify("agent.event", { run, event }); }
    #notify(method, params) { for (const fn of this.listeners) try { fn(method, params); } catch { /* next */ } }

    session(role, name = role) {
        const scopes = SCOPES[role];
        if (!scopes) throw fail("forbidden", role);
        const clean = String(name).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 40) || role;
        const actor = role === "cli" ? `cli:${clean}` : role === "mcp" ? `agent:${clean}` : role;
        return { actor, role, scopes: new Set(scopes) };
    }

    async open() {
        const { created } = this.project.open();
        this.bus = new CommandBus({ store: this.project, isHuman: actor => HUMANS.has(actor), now: this.now });
        this.content = this.paths.content ? new ContentLibrary(this.paths.content, () => {}, () => {}, this.builtins) : null;
        this.#registerPlaces();
        this.#registerRestore();
        this.#registerPackages();
        this.#registerBlender();
        this.#registerRooms();
        this.creator = registerCreator(this);
        this.plugins = registerPlugins(this);
        this.marks = registerMarks(this);
        this.bus.on(event => {
            if (event.type === "proposals") this.#notify("proposals.changed", { count: this.bus.proposals.size });
            if (event.type !== "committed") return;
            const names = new Set(event.record.changes.map(c => c.kind === "project" ? NAMES : [NAME_OF[c.kind]]).flat().filter(Boolean));
            for (const name of names) this.#publish(name);
            this.#notify("history.changed", { seq: event.record.seq, actor: event.record.actor, label: event.record.label, kind: event.record.kind ?? null });
        });
        // Kei Desktop's files: what they hold now is brought in (imported the first time), then watched.
        this.kei = this.paths.keiUser ? new UserStore(this.paths.keiUser, (name, value) => { if (DOCS[name]) void this.#ingest(name, value).catch(() => {}); }) : null;
        const empty = !this.project.all().length;
        for (const name of NAMES) {
            const file = this.kei?.get(name) ?? null;
            const base = created || empty ? null : this.project.published(name);
            if (base !== null) this.published.set(name, base);
            if (file !== null) await this.#ingest(name, file, { system: created || empty, label: "Kei の作品・見た目・合わせ込みを取り込む" });
            else this.#publish(name);
        }
        this.kei?.watch();
        // Kei Studio's own agent, the outside MCP servers it may use, and workflows (docs/sdk/STUDIO-AGENT.md).
        this.hub = new McpHub({ settings: () => this.studioSettings().mcpServers ?? [], inbox: path.join(this.project.dir, "inbox") });
        this.agents = new AgentRunner(this, { hub: this.hub, chatImpl: this.chatImpl });
        this.workflows = new Workflows(this, this.agents);
        this.workflows.on(run => this.#notify("workflow.changed", { id: run.id, status: run.status }));
        return { created, dir: this.project.dir, entities: this.project.all().length };
    }
    close() { this.hub?.close(); this.agents?.close(); this.kei?.close(); this.content?.close(); this.project.unlock(); }
    // Kei Studio's settings (data/studio/settings.json): Blender, the agent's model (never its key), MCP servers.
    // The named model settings. An older settings.json with one "agent" reads as one profile, メイン.
    agentProfiles() {
        const s = this.studioSettings();
        let list = Array.isArray(s.agents?.profiles) ? s.agents.profiles.map(cleanProfile) : [];
        if (!list.length && s.agent?.provider) list = [cleanProfile({ id: "main", name: "メイン", ...s.agent })];
        const active = list.find(x => x.id === s.agents?.active)?.id ?? list[0]?.id ?? null;
        return { list, active };
    }
    // A run's permission: what the call says, else the setting, else "queue" (as before modes existed).
    permissionModeFor(p = {}) {
        if (PERMISSION_MODES.includes(p.permissionMode)) return p.permissionMode;
        const s = this.studioSettings().permissionMode;
        return PERMISSION_MODES.includes(s) ? s : "queue";
    }
    // The settings a run uses: the named profile (else the chosen one), then what the call adds (the key, from the app).
    agentSettingsFor(p = {}) {
        const { list, active } = this.agentProfiles();
        const one = list.find(x => x.id === (typeof p.profile === "string" ? p.profile : active)) ?? list.find(x => x.id === active) ?? {};
        return { ...one, ...(p.settings && typeof p.settings === "object" ? p.settings : {}) };
    }
    studioSettings() { try { return JSON.parse(fs.readFileSync(path.join(this.paths.workshop ?? "", "settings.json"), "utf8")); } catch { return {}; } }
    #setSettings(patch) {
        if (!this.paths.workshop) throw fail("workshop_missing");
        const next = { ...this.studioSettings(), ...patch }, file = path.join(this.paths.workshop, "settings.json");
        fs.mkdirSync(this.paths.workshop, { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2)); fs.renameSync(`${file}.tmp`, file);
        return next;
    }
    // Files outside tools brought (inbox/): listed, and taken into one's own parts after Kei's own check.
    inbox() { const dir = path.join(this.project.dir, "inbox"); try { return fs.readdirSync(dir).filter(f => !f.startsWith(".")).map(f => ({ file: f, bytes: fs.statSync(path.join(dir, f)).size })); } catch { return []; } }
    importInbox({ file, kind, title, extra }) {
        const dir = path.join(this.project.dir, "inbox"), full = path.resolve(dir, String(file ?? ""));
        if (!full.startsWith(dir + path.sep) || !fs.existsSync(full)) throw fail("not_found", file);
        if (!["characters", "motions", "props", "wearables", "scenes"].includes(kind)) throw fail("invalid_request", "kind");
        const shop = new Workshop(this.paths.workshop, this.content);
        const ext = path.extname(full).toLowerCase();
        const { part } = shop.addBytes(kind, fs.readFileSync(full), String(title || path.basename(full, ext)).slice(0, 60), ext);
        fs.rmSync(full);
        // Details given with it (a room's home and camera, how a thing is worn, a motion's loop), then what Kei read.
        if (extra && typeof extra === "object") shop.update(part.id, extra);
        const read = this.packages().find(p => p.id === "me.workshop")?.[kind]?.find(x => x.id === part.id) ?? null;
        return { part, read };
    }

    // ---- the documents as Kei reads them
    compose(name) {
        const items = new Map(), thumbs = new Map(), kind = DOCS[name];
        for (const id of this.project.list(kind)) {
            items.set(id, clone(this.project.get(kind, id).data));
            if (name === "works") { const t = this.project.thumb(id); if (t) thumbs.set(id, t); }
        }
        const p = this.project.get(PROJECT.kind, PROJECT.id)?.data ?? {};
        return join(name, { items, order: p[ORDER_FIELD[name]] ?? [], active: p.active ?? null, thumbs });
    }
    #version(name, doc) {
        const v = this.versions.get(name) ?? { n: 0, docs: new Map() };
        const last = v.docs.get(v.n);
        if (!last || !same(last, doc)) {
            v.n += 1;
            v.docs.set(v.n, clone(doc));
            for (const k of v.docs.keys()) if (k <= v.n - VERSIONS_KEPT) v.docs.delete(k);
        }
        this.versions.set(name, v);
        return v.n;
    }
    userGet(name) {
        if (name === "offers") return { value: this.kei?.get("offers") ?? null, version: 0 };
        if (!DOCS[name]) throw fail("invalid_name", name);
        const value = this.compose(name);
        return { value, version: this.#version(name, value) };
    }
    // A screen saves a whole document; only what it changed since `base` (the version it had) is applied.
    userWrite(session, name, value, base) {
        if (!DOCS[name]) throw fail(name === "offers" ? "forbidden" : "invalid_name", name);
        split(name, value);   // refuses a malformed document before anything is done
        return this.bus.exclusive(async ({ apply }) => {
            const current = this.compose(name);
            const had = this.versions.get(name)?.docs.get(base) ?? current;
            const merged = merge3(name, had, value, current);
            const result = await this.#bring(apply, session, name, current, merged, {});
            const now = this.compose(name);
            return { ...result, version: this.#version(name, now), value: same(now, value) ? undefined : now };
        });
    }
    // Makes the project hold `next` for one document: thumbnails directly (a cache), the rest as commands.
    async #bring(apply, session, name, current, next, opts) {
        const C = split(name, current), N = split(name, next), kind = DOCS[name];
        if (name === "works") for (const id of N.items.keys()) if (N.thumbs.get(id) !== C.thumbs.get(id)) this.project.setThumb(id, N.thumbs.get(id) ?? null);
        const commands = [];
        for (const [id, data] of N.items) {
            const before = C.items.get(id);
            if (!before) commands.push({ type: "entity.create", args: { kind, id, data } });
            else if (!same(before, data)) { const d = fieldDiff(before, data); commands.push({ type: "entity.update", args: { kind, id, set: d.set, unset: d.unset } }); }
        }
        for (const id of C.items.keys()) if (!N.items.has(id)) commands.push({ type: "entity.delete", args: { kind, id } });
        const p = this.project.get(PROJECT.kind, PROJECT.id)?.data ?? null;
        const set = {};
        if (!same(p?.[ORDER_FIELD[name]] ?? [], N.order)) set[ORDER_FIELD[name]] = N.order;
        if (name === "works" && (p?.active ?? null) !== N.active) set.active = N.active;
        if (Object.keys(set).length) commands.push(p ? { type: "entity.update", args: { ...PROJECT, set } } : { type: "entity.create", args: { ...PROJECT, data: set } });
        if (!commands.length) { this.#publish(name); return { status: "unchanged" }; }
        return apply(opts.system ? this.session("system") : session, commands, { label: opts.label, system: opts.system });
    }

    // ---- Kei Desktop's files
    // Kei (or anyone) changed a file: what changed there since this core last wrote it comes in as Kei's change.
    #ingest(name, file, opts = {}) {
        return this.bus.exclusive(async ({ apply }) => {
            const current = this.compose(name);
            const base = this.published.has(name) ? this.published.get(name) : (opts.system ? null : current);
            const merged = base === null ? file : merge3(name, base, file, current);
            this.published.set(name, file);
            const result = await this.#bring(apply, opts.system ? this.session("system") : this.keiSession, name, current, merged, opts);
            this.#publish(name);
            return result;
        });
    }
    // Writes the project's document to Kei's file when it differs from what the file holds.
    #publish(name) {
        const doc = this.compose(name), version = this.#version(name, doc);
        if (!this.kei) { this.#notify("user.changed", { name, value: doc, version }); return; }
        const was = this.published.get(name);
        if (was !== undefined && same(was, doc)) return;
        // Someone wrote the file since: bring that in first; its commit publishes again.
        const file = this.kei.get(name);
        if (was !== undefined && file !== null && !same(file, was)) { void this.#ingest(name, file).catch(() => {}); return; }
        this.kei.set(name, doc);
        this.published.set(name, doc);
        this.project.setPublished(name, doc);
        this.#notify("user.changed", { name, value: doc, version });
    }

    // ---- Kei Scene: moving a room's places (still written into the room's GLB in P0; P1 moves them into the project).
    #registerPlaces() {
        this.bus.register("places.edit", {
            risk: "source", scope: "edit",
            async run(a, tx) {
                if (typeof a.scene !== "string" || !Array.isArray(a.edits)) throw fail("invalid_request", "places.edit");
                await tx.effect("places", { scene: a.scene, edits: a.edits });
            },
        });
        this.bus.effect("places", async desc => {
            const lib = this.content;
            if (!lib) throw fail("content_missing");
            lib.sync();
            let hit = null;
            for (const p of lib.list().items) { const s = (p.scenes ?? []).find(x => x.id === desc.scene); if (s) { hit = { p, s }; break; } }
            if (!hit) throw fail("content_missing", desc.scene);
            if (!hit.p.dev) throw fail("content_not_editable", desc.scene);
            const bytes = Buffer.from(await lib.read(hit.p.id, hit.s.file));
            const out = editPlaces(bytes, desc.edits);
            lib.writeLinked(hit.p.id, hit.s.file, out);
            return { scene: desc.scene, edits: inversePlaces(readPlaces(bytes), readPlaces(out)) };
        });
    }

    // ---- the parts installed in Kei (what works can be made of), for agents and checks
    packages() { if (!this.content) return []; this.content.sync(); return this.content.list().items; }
    library(kind) {
        const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined && o[k] !== null).map(k => [k, o[k]]));
        const out = { characters: [{ id: "kei", title: "ケイ（公式）", vrm: 1, package: "kei" }], scenes: [], performances: [], motions: [], props: [], wearables: [], looks: [...LOOKS], packages: [] };
        for (const p of this.packages()) {
            out.packages.push(pick(p, ["id", "title", "version", "author", "license", "broken", "missing", "dev", "builtin"]));
            if (p.broken) continue;
            for (const s of p.scenes ?? []) out.scenes.push({ ...pick(s, ["id", "title", "home", "camera", "look", "cinematic"]), package: p.id, anchors: (s.anchors ?? []).map(a => ({ name: a.name, type: a.type })), cameras: s.cameras ?? [], objects: (s.objects ?? []).map(o => pick(o, ["id", "label", "role", "action"])) });
            for (const c of p.characters ?? []) out.characters.push({ ...pick(c, ["id", "title", "vrm"]), package: p.id });
            for (const x of p.performances ?? []) out.performances.push({ ...pick(x, ["id", "title", "scene", "anchor", "expression", "camera"]), steps: x.steps?.length || undefined, package: p.id });
            for (const m of p.motions ?? []) out.motions.push({ ...pick(m, ["id", "title", "loop"]), package: p.id });
            for (const x of p.props ?? []) out.props.push({ ...pick(x, ["id", "title"]), package: p.id });
            for (const x of p.wearables ?? []) out.wearables.push({ ...pick(x, ["id", "title", "attach", "bone"]), package: p.id });
            for (const x of p.looks ?? []) out.looks.push({ ...pick(x, ["id", "title", "base"]), package: p.id });
        }
        for (const id of this.project.list("look")) out.looks.push({ id, title: this.project.get("look", id).data.title ?? id, mine: true });
        return kind ? { [kind]: out[kind] ?? [] } : out;
    }
    // A new work from installed parts, with every performance that fits (Kei's own rule). Returns the work and its check.
    async createWork(session, { title, scene, character = "kei", look, performances }) {
        const packages = this.packages();
        if (!W.candidates(scene, character, packages)) throw fail("invalid_request", "scene");
        if (!this.library().scenes.some(s => s.id === scene)) throw fail("content_missing", `scene ${scene}`);
        if (character !== "kei" && !this.library().characters.some(c => c.id === character)) throw fail("content_missing", `character ${character}`);
        const w = W.create({ title, scene, character, look, packages });
        if (Array.isArray(performances)) w.performances = performances.filter(p => typeof p === "string").slice(0, 50);
        const order = this.project.get(PROJECT.kind, PROJECT.id)?.data?.[ORDER_FIELD.works] ?? [];
        const commands = [{ type: "entity.create", args: { kind: "work", id: w.id, data: w } },
            this.project.get(PROJECT.kind, PROJECT.id) ? { type: "entity.update", args: { ...PROJECT, set: { [ORDER_FIELD.works]: [...order, w.id] } } } : { type: "entity.create", args: { ...PROJECT, data: { [ORDER_FIELD.works]: [w.id] } } }];
        const result = await this.bus.apply(session, commands, { label: `作品「${w.title}」を作る` });
        return { ...result, work: w, check: (await this.validate({ work: w.id })).works[0] ?? null };
    }
    // ---- a room's furniture and a work's layout of it (docs/sdk/STUDIO-LAYOUT.md), read from the GLB without drawing
    async #glb(kind, ref) {
        for (const p of this.packages()) {
            const item = (p[kind] ?? []).find(x => x.id === ref);
            if (!item) continue;
            const key = `${p.id}@${p.version}#${p.rev ?? 0}#${item.file}`;
            if (!this.rooms.has(key)) { if (this.rooms.size > 40) this.rooms.clear(); this.rooms.set(key, roomPieces(Buffer.from(await this.content.read(p.id, item.file)))); }
            return this.rooms.get(key);
        }
        throw fail("content_missing", `${kind} ${ref}`);
    }
    async describeRoom({ scene, work } = {}) {
        const w = work ? this.project.get("work", String(work))?.data : null;
        if (work && !w) throw fail("not_found", `work ${work}`);
        const ref = w?.scene ?? scene;
        const room = await this.#glb("scenes", String(ref ?? ""));
        const layout = P.clean(w?.layout), moves = P.moves(room.grouped, layout);
        const r3 = v => v.map(x => +x.toFixed(3));
        const byKey = new Map(room.grouped.pieces.map(p => [p.key, p]));
        const pieces = room.grouped.pieces.map(p => ({ key: p.key, label: p.label, role: p.role ?? undefined, movable: p.movable, size: r3(P.size(p.box)), at: r3(moves[p.key]?.at ?? p.pivot),
            yaw: +(moves[p.key]?.yaw ?? 0).toFixed(4), moved: Boolean(layout.pieces[p.key]?.at || layout.pieces[p.key]?.yaw), hidden: Boolean(layout.pieces[p.key]?.hidden), rides: room.grouped.rides[p.key] ?? undefined }));
        const places = [];
        for (const a of room.anchors) {
            const own = layout.places[a.name];
            if (own?.removed) continue;
            const host = room.grouped.follows[a.name], m = host ? moves[host] : null;
            places.push({ name: a.name, type: a.name.split(".")[1], at: r3(own?.at ?? (m ? P.moved(a.position, byKey.get(host).pivot, m) : a.position)), yaw: +((own?.at ? own.yaw ?? a.yaw : a.yaw + (m?.yaw ?? 0)) ?? 0).toFixed(4), follows: host ?? undefined, moved: Boolean(own?.at || m) });
        }
        for (const [name, own] of Object.entries(layout.places)) if (!own.removed && own.at && !room.anchors.some(a => a.name === name)) places.push({ name, type: name.split(".")[1], at: own.at, yaw: own.yaw ?? 0, added: true });
        // Placed things: where they stand and the box they take (from the prop's own GLB).
        const items = [], boxes = [], notes = [];
        for (const it of layout.items) {
            const host = it.on ? byKey.get(it.on) : null, m = host ? moves[it.on] : null;
            const at = host ? P.moved(it.local, host.pivot, m) : it.at ?? [0, 0, 0], yaw = (it.yaw ?? 0) + (m?.yaw ?? 0);
            let box = null;
            try {
                const g = await this.#glb("props", it.prop);
                const all = g.nodes.filter(n => n.box).reduce((b, n) => b ? { min: b.min.map((v, i) => Math.min(v, n.box.min[i])), max: b.max.map((v, i) => Math.max(v, n.box.max[i])) } : { min: [...n.box.min], max: [...n.box.max] }, null);
                if (all) { const pivot = [(all.min[0] + all.max[0]) / 2, all.min[1], (all.min[2] + all.max[2]) / 2]; box = P.movedBox(all, pivot, { at, yaw }); boxes.push({ key: it.key, label: it.prop.split("/").pop(), box }); }
            } catch { notes.push(`置いた物 ${it.prop} が入っていません（Kei では置かずに表示します）`); }
            items.push({ key: it.key, prop: it.prop, at: r3(at), yaw: +yaw.toFixed(4), on: it.on, size: box ? r3(P.size(box)) : undefined });
        }
        for (const k of Object.keys(layout.pieces)) if (!byKey.has(k)) notes.push(`配置にある家具「${k}」が部屋にありません（部屋のファイルが変わった？配置は残してあります）`);
        const overlaps = P.overlaps(room.grouped, layout, boxes).map(o => [o[2], o[3]]);
        // Can she walk from the first place to each of the others (a seat: to the front of it)?
        const map = P.walkmap(room.grouped, layout, boxes), homeName = this.library().scenes.find(s => s.id === ref)?.home;
        const home = places.find(p => p.name === homeName) ?? places.find(p => p.type === "stand");
        const unreachable = [];
        if (home) for (const p of places) {
            if (p === home || p.type === "walk") continue;
            const to = p.type === "seat" ? [p.at[0] + Math.sin(p.yaw) * 0.45, p.at[2] + Math.cos(p.yaw) * 0.45] : [p.at[0], p.at[2]];
            const way = P.route(map, [home.at[0], home.at[2]], to);
            const end = way?.at(-1) ?? null;
            if (!way || (end && Math.hypot(end[0] - to[0], end[1] - to[1]) > 0.6)) unreachable.push(p.name);
        }
        for (const n of unreachable) notes.push(`「${n}」まで歩いて行けません（家具がふさいでいます）`);
        // Contacts: a seat needs something under it, at a height one can sit at.
        for (const p of places.filter(x => x.type === "seat")) {
            const under = room.grouped.pieces.filter(q => !layout.pieces[q.key]?.hidden).flatMap(q => (q.parts ?? [q.box]).map(b => P.movedBox(b, q.pivot, moves[q.key]))).some(b => p.at[0] >= b.min[0] - 0.05 && p.at[0] <= b.max[0] + 0.05 && p.at[2] >= b.min[2] - 0.05 && p.at[2] <= b.max[2] + 0.05 && b.max[1] >= p.at[1] - 0.12 && b.min[1] < p.at[1]);
            const h = p.at[1] - map.floorY;
            if (!under) notes.push(`座る場所「${p.name}」の下に座れる物がありません（椅子を動かした？）`);
            else if (h < 0.25 || h > 0.75) notes.push(`座る場所「${p.name}」の高さが ${Math.round(h * 100)} cm です（ふつうは 35〜55 cm）`);
        }
        return { scene: ref, work: work ?? undefined, pieces, places, items, overlaps, unreachable, walkable: +(1 - map.blocked.reduce((a, b) => a + b, 0) / map.blocked.length).toFixed(3), notes };
    }

    // Kei's own check of each work (parts installed, performances that fit this room and character), the layout of its
    // room (what was moved or placed must not run into anything), plus the fits.
    async validate({ work } = {}) {
        const packages = this.packages(), lib = this.library();
        const ids = work ? [String(work)] : this.project.list("work");
        const works = ids.map(id => {
            const w = this.project.get("work", id)?.data;
            if (!w) return { id, ok: false, problems: ["作品がありません"] };
            const r = W.check({ ...w, id }, packages);
            const problems = [...r.items.filter(i => i.status === "missing").map(i => i.message), ...r.performances.filter(p => !p.ok).map(p => `${p.title}：${p.reasons.join("、")}`)];
            if (!["kei"].includes(w.character) && !lib.characters.some(c => c.id === w.character)) problems.push(`キャラクター ${w.character} がありません`);
            if (w.look && !lib.looks.some(l => l.id === w.look)) problems.push(`見た目 ${w.look} がありません`);
            return { id, title: w.title, w, problems, notes: r.items.filter(i => i.status === "note").map(i => i.message),
                performances: r.performances.map(p => ({ id: p.id, title: p.title, ok: p.ok, reasons: p.reasons, notes: p.notes })) };
        });
        for (const v of works) {
            const w = v.w; delete v.w;
            if (!w) continue;
            if (w.layout && this.content) {
                try {
                    const room = await this.describeRoom({ work: v.id });
                    for (const [a, b] of room.overlaps) v.problems.push(`配置：「${a}」と「${b}」が重なっています`);
                    v.notes.push(...room.notes);
                } catch (error) { if (error.code !== "content_missing") v.notes.push(`配置を確かめられませんでした（${error.code ?? error.message}）`); }
            }
            v.problems = [...new Set(v.problems)];
            v.ok = v.problems.length === 0;
        }
        const fits = this.project.list("fit").filter(c => c !== "kei" && !lib.characters.some(x => x.id === c)).map(c => `合わせ込み ${c}：そのキャラクターは入っていません（残してあります）`);
        this.lastValidation = { at: this.now(), ok: works.every(w => w.ok), works, notes: fits };
        return this.lastValidation;
    }

    // Changes a work's layout: pieces and places are merged by key (null takes one away), items replace the list when
    // given; replace: true starts from nothing. One step in the history; returns what overlaps afterwards.
    async setLayout(session, { work, pieces, places, items, replace = false, label }) {
        const w = this.project.get("work", String(work))?.data;
        if (!w) throw fail("not_found", `work ${work}`);
        const now = replace ? { pieces: {}, items: [], places: {} } : P.clean(w.layout);
        const merge = (into, patch) => { for (const [k, v] of Object.entries(patch ?? {})) { if (v === null) delete into[k]; else into[k] = { ...(into[k] ?? {}), ...v }; } };
        merge(now.pieces, pieces); merge(now.places, places);
        if (Array.isArray(arguments[1].room?.scale)) now.room = { scale: arguments[1].room.scale };
        if (Array.isArray(items)) now.items = items;
        const next = P.clean(now);
        const result = await this.bus.apply(session, [{ type: "entity.update", args: { kind: "work", id: String(work), set: { layout: next } } }], { label: typeof label === "string" ? label.slice(0, 80) : `作品「${w.title}」の配置を変える` });
        const room = result.status === "applied" && this.content ? await this.describeRoom({ work }).catch(() => null) : null;
        return { ...result, layout: next, overlaps: room?.overlaps, notes: room?.notes };
    }

    // ---- clips made in Kei Model (docs/sdk/STUDIO-POSE.md): kept as entities (kind "clip"), written as VRMA into the
    // user's own parts, where every work can use them (a performance's motion, a try in Kei Model).
    async exportClip(session, { id, loop }) {
        if (!session.scopes.has("edit")) throw fail("forbidden", "edit");
        const clip = this.project.get("clip", String(id))?.data;
        if (!clip) throw fail("not_found", `clip ${id}`);
        if (!this.paths.workshop || !this.content) throw fail("workshop_missing");
        // A clip without a body (made by an agent): the bones of its character, else Kei's.
        const bytes = clipToVrma(Array.isArray(clip.rest?.hips) ? clip : { ...clip, rest: (await this.describeCharacter({ ref: clip.character ?? "kei" })).rest });
        const shop = new Workshop(this.paths.workshop, this.content);
        const { part } = shop.addBytes("motions", bytes, String(clip.title ?? "動き").slice(0, 60), ".vrma");
        shop.update(part.id, { loop: loop ?? Boolean(clip.loop) });
        await this.bus.apply(session, [{ type: "entity.update", args: { kind: "clip", id: String(id), set: { exported: part.id } } }], { label: `動き「${clip.title ?? id}」を書き出す` });
        return { motion: part.id, bytes: bytes.length, title: part.title };
    }
    // A character as Kei Studio sees it: VRM version, humanoid bones, expressions, and the rig signature — the bones and
    // their proportions (quantized), not the file's bytes: re-exporting a VRM with other textures keeps the same signature.
    // rest: each bone's position from its parent (as clips and VRMA need it); morphTargets: the meshes' shape keys.
    async describeCharacter({ ref }) {
        const bytes = await this.creator.characterBytes(String(ref ?? ""));
        const { json } = readGlb(bytes);
        const v1 = json.extensions?.VRMC_vrm, v0 = json.extensions?.VRM;
        const bones = v1 ? Object.fromEntries(Object.entries(v1.humanoid?.humanBones ?? {}).map(([k, v]) => [k, v.node])) : Object.fromEntries((v0?.humanoid?.humanBones ?? []).map(b => [b.bone, b.node]));
        const parentOf = new Map();
        (json.nodes ?? []).forEach((n, i) => (n.children ?? []).forEach(c => parentOf.set(c, i)));
        const world = i => { let p = [0, 0, 0]; for (let n = i; n !== undefined; n = parentOf.get(n)) { const t = json.nodes[n]?.translation ?? [0, 0, 0]; p = p.map((v, k) => v + t[k]); } return p; };
        const hipsY = bones.hips !== undefined ? world(bones.hips)[1] : 1;
        const shape = Object.keys(bones).sort().map(b => `${b}:${world(bones[b]).map(v => Math.round(v / (hipsY || 1) * 50)).join(",")}`).join("|");
        const expressions = v1 ? [...Object.keys(v1.expressions?.preset ?? {}), ...Object.keys(v1.expressions?.custom ?? {})] : (v0?.blendShapeMaster?.blendShapeGroups ?? []).map(g => g.presetName && g.presetName !== "unknown" ? g.presetName : g.name);
        const { rest, morphTargets } = this.creator.restOf(json);
        return { ref, vrm: v1 ? 1 : v0 ? 0 : null, bones: Object.keys(bones).sort(), expressions, rigSignature: crypto.createHash("sha256").update(shape).digest("hex").slice(0, 16), hipsHeight: +hipsY.toFixed(3), rest, morphTargets };
    }
    // What the works name that is no longer there (after a room or character was exported again from Blender or a VRM
    // tool): layout pieces and places, clicked objects, fit faces. Nothing is removed; this says what to look at.
    async reconcile() {
        const lib = this.library(), out = [];
        for (const id of this.project.list("work")) {
            const w = this.project.get("work", id).data, lost = [];
            const scene = lib.scenes.find(s => s.id === w.scene);
            if (!scene) { out.push({ work: id, title: w.title, lost: [`部屋 ${w.scene} が入っていません`] }); continue; }
            if (w.layout) { try { const room = await this.describeRoom({ work: id }); lost.push(...room.notes.filter(n => /部屋にありません/.test(n))); } catch { /* the room cannot be read: said above */ } }
            const names = new Set(scene.anchors.map(a => a.name));
            for (const [name, v] of Object.entries(w.layout?.places ?? {})) if (!v?.at && !names.has(name)) lost.push(`配置の場所「${name}」が部屋にありません`);
            const objects = new Set(scene.objects.map(o => `${scene.id}:${o.name}`)), items = new Set((w.layout?.items ?? []).map(i => `${scene.id}:item.${i.key}`));
            for (const key of Object.keys(w.bindings?.objects ?? {})) if (!objects.has(key) && !items.has(key)) lost.push(`クリックの紐づけ「${key.split(":").pop()}」の物が部屋にありません`);
            if (lost.length) out.push({ work: id, title: w.title, lost });
        }
        for (const ref of this.project.list("fit")) {
            if (ref === "kei") continue;
            const c = lib.characters.find(x => x.id === ref);
            if (!c) { out.push({ fit: ref, lost: [`キャラクター ${ref} が入っていません（合わせ込みは残してあります）`] }); continue; }
            const faces = Object.values(this.project.get("fit", ref).data?.faces ?? {}).filter(v => typeof v === "string" && v !== "auto" && v !== "none");
            const have = new Set((this.packages().flatMap(p => p.characters ?? []).find(x => x.id === ref)?.expressions) ?? []);
            const missing = faces.filter(f => have.size && !have.has(f));
            if (missing.length) out.push({ fit: ref, lost: missing.map(f => `表情「${f}」がキャラクターにありません`) });
        }
        return { ok: out.length === 0, items: out };
    }

    // ---- packages (docs/sdk/STUDIO-PACKAGE.md): built into the project's build/ folder; put into Kei through the bus, so
    // an install is in the history and undone by taking the update back. Automated sources wait for a person.
    build(session, spec = {}) {
        if (!session.scopes.has("export")) throw fail("forbidden", "export");
        if (!this.content) throw fail("content_missing");
        return buildPackage(this, spec);
    }
    #registerPackages() {
        const lib = () => { if (!this.content) throw fail("content_missing"); this.content.sync(); return this.content; };
        const builds = () => listBuilds(this.project.dir);
        this.bus.register("package.install", { risk: "deploy", scope: "edit", async run(a, tx) {
            const b = builds().find(x => x.id === a.id && x.version === a.version);
            if (!b) throw fail("not_found", `build ${a.id} ${a.version}`);
            await tx.effect("package", { install: b.dir, id: a.id });
        } });
        this.bus.register("package.rollback", { risk: "deploy", scope: "edit", async run(a, tx) { await tx.effect("package", { swap: String(a.id) }); } });
        this.bus.effect("package", async desc => {
            const l = lib();
            if (desc.install) {
                const before = l.list().items.find(i => i.id === desc.id && !i.builtin);
                if (before?.dev) throw fail("content_exists", `${desc.id} is a working folder`);
                await l.add(desc.install, { allowOlder: true });
                const now = l.list().items.find(i => i.id === desc.id);
                // Undone by the version before (kept by the library), or by taking it away when it was new.
                return before ? (before.version !== now.version ? { swap: desc.id } : { noop: true }) : { remove: desc.id, source: desc.install };
            }
            if (desc.swap) { l.rollback(desc.swap); return { swap: desc.swap }; }
            if (desc.remove) { l.remove(desc.remove); return { install: desc.source, id: desc.remove }; }
            return { noop: true };
        });
    }

    // ---- rooms made from numbers (roomgen.js), in one's own parts. Making one is new (undone by taking it away);
    // making one again at another size writes its file (undone by the file as it was), so automated sources ask.
    #registerRooms() {
        const shop = () => { if (!this.paths.workshop || !this.content) throw fail("workshop_missing"); return new Workshop(this.paths.workshop, this.content); };
        this.bus.register("room.create", { risk: "safe", scope: "edit", async run(a, tx) { await tx.effect("room", { create: a.spec ?? {} }); } });
        this.bus.register("room.remake", { risk: "source", scope: "edit", async run(a, tx) { await tx.effect("room", { remake: String(a.scene ?? ""), spec: a.spec ?? {} }); } });
        this.bus.effect("room", async desc => {
            if (desc.create) {
                const { bytes, spec } = makeRoom(desc.create);
                const { part } = shop().addBytes("scenes", bytes, spec.title, ".glb", { home: "anchor.stand.home", camera: "camera.main", room: spec });
                this.lastRoom = part.id;
                return { drop: part.id };
            }
            if (desc.drop) { shop().remove(desc.drop); return { noop: true }; }
            if (desc.remake || desc.restore) {
                const id = desc.remake ?? desc.restore;
                if (!id.startsWith("me.workshop/")) throw fail("not_own_part", "only rooms made in Kei Studio can be made again");
                const bytes = desc.remake ? makeRoom(desc.spec).bytes : Buffer.from(desc.bytes, "base64");
                const extra = desc.remake ? { room: makeRoom(desc.spec).spec, title: makeRoom(desc.spec).spec.title } : desc.entry;
                const { before } = shop().replaceBytes(id, bytes, extra);
                this.lastRoom = id;
                return { restore: id, bytes: before.bytes.toString("base64"), entry: { room: before.entry.room, title: before.entry.title } };
            }
            return { noop: true };
        });
    }

    // How to start Blender: [program, ...its first arguments]. settings.json's "blender" is a path, or a list for a
    // launcher (["flatpak", "run", "org.blender.Blender"], [node, a stand-in script] in the tests).
    blenderLaunch() {
        let own = null;
        try { own = JSON.parse(fs.readFileSync(path.join(this.paths.workshop ?? "", "settings.json"), "utf8")).blender; } catch { /* none */ }
        if (Array.isArray(own) && own.length && own.every(x => typeof x === "string")) return own;
        const exe = this.blenderPath();
        return exe ? [exe] : null;
    }
    blenderPath() {
        let own = null;
        try { own = JSON.parse(fs.readFileSync(path.join(this.paths.workshop ?? "", "settings.json"), "utf8")).blender; } catch { /* none */ }
        if (Array.isArray(own)) own = own[0];
        if (typeof own === "string" && own && fs.existsSync(own)) return own;
        if (process.platform === "win32") {
            const base = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Blender Foundation");
            try { const found = fs.readdirSync(base).map(d => path.join(base, d, "blender.exe")).filter(f => fs.existsSync(f)).sort(); if (found.length) return found.at(-1); } catch { /* none */ }
        }
        return process.env.KEI_BLENDER || null;
    }
    // ---- Blender scripts (agents): Python in Blender in the background, on a .blend in one's own parts (made when it
    // does not exist yet). The request is checked before it is proposed; it runs only once approved. Blender gets the
    // project's folders (KEI_INBOX_DIR …); what it writes into the inbox, its exit and its output come back.
    #registerBlender() {
        const core = this;
        const root = () => path.join(this.paths.workshop ?? "", "me.workshop");
        const blendOf = rel => {
            if (rel === null || rel === undefined || rel === "") return null;
            const full = path.resolve(root(), String(rel));
            if (!full.startsWith(root() + path.sep) || !full.toLowerCase().endsWith(".blend")) throw fail("invalid_request", "blend: a .blend inside one's own parts (me.workshop), e.g. blender/room.blend");
            return full;
        };
        this.bus.register("blender.run", { risk: "exec", scope: "edit", async run(a, tx) {
            const code = String(a.code ?? "");
            if (!code || code.length > 100000) throw fail("invalid_request", "code (1–100000 characters)");
            blendOf(a.blend);
            if (!core.blenderLaunch()) throw fail("blender_missing", "Blender の場所が分かりません（Kei Model の「動画からモーション」で指定できます）");
            await tx.effect("blender", { code, blend: typeof a.blend === "string" && a.blend ? a.blend : null, timeoutMs: Number.isFinite(a.timeoutMs) ? a.timeoutMs : undefined });
        } });
        this.bus.effect("blender", async desc => {
            if (desc.noop) return { noop: true };
            const [blender, ...launch] = this.blenderLaunch() ?? [];
            if (!blender) throw fail("blender_missing", "Blender の場所が分かりません");
            const blend = blendOf(desc.blend), inbox = path.join(this.project.dir, "inbox");
            fs.mkdirSync(inbox, { recursive: true });
            if (blend) fs.mkdirSync(path.dirname(blend), { recursive: true });
            const existed = blend ? fs.existsSync(blend) : false;
            const make = "import bpy, os\nbpy.ops.wm.save_as_mainfile(filepath=os.environ['KEI_BLEND_PATH'])\n";
            const args = blend && existed ? [blend, "--background", "--python-expr", desc.code]
                : blend ? ["--background", "--python-expr", make, "--python-expr", desc.code] : ["--background", "--python-expr", desc.code];
            const snapshot = () => new Map((() => { try { return fs.readdirSync(inbox); } catch { return []; } })().map(f => { try { const st = fs.statSync(path.join(inbox, f)); return [f, `${st.mtimeMs}:${st.size}`]; } catch { return [f, ""]; } }));
            const before = snapshot();
            const env = { ...process.env, KEI_INBOX_DIR: inbox, KEI_WORKSHOP_DIR: root(), KEI_PROJECT_DIR: this.project.dir, KEI_BLEND_PATH: blend ?? "",
                KEI_VRM_ADDON_DIR: this.studioSettings().vrmAddonFolder ?? "", PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" };
            const limit = Math.min(300000, Math.max(10000, desc.timeoutMs ?? 180000));
            const out = await new Promise((resolve, reject) => {
                const child = spawn(blender, [...launch, ...args], { windowsHide: true, env });
                let text = "";
                const keep = d => { text = (text + d).slice(-12000); };
                child.stdout.on("data", keep); child.stderr.on("data", keep);
                const timer = setTimeout(() => { child.kill(); reject(fail("blender_timeout", `${limit / 1000} 秒で終わりませんでした`)); }, limit);
                child.on("error", e => { clearTimeout(timer); reject(fail("blender_missing", e.message)); });
                child.on("close", code => { clearTimeout(timer); resolve({ code, text }); });
            });
            const after = snapshot(), made = [...after].filter(([f, v]) => before.get(f) !== v).map(([f]) => f).sort();
            this.lastBlender = out;
            const rel = blend ? path.relative(root(), blend).split(path.sep).join("/") : null;
            return { noop: true, exit: out.code, __result: { exit: out.code, output: out.text, inbox: made, blend: rel, blendExists: blend ? fs.existsSync(blend) : false, created: Boolean(blend && !existed && fs.existsSync(blend)) } };
        });
    }

    // ---- checkpoints: a named moment to come back to (an agent's work can be taken back as a whole)
    checkpoint(session, label) {
        const cp = { id: `c-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, label: String(label || "チェックポイント").slice(0, 80), at: this.now(), actor: session.actor, seq: this.project.seq,
            entities: this.project.all().map(r => ({ kind: r.kind, id: r.id, data: clone(r.data) })) };
        this.project.saveCheckpoint(cp);
        return { id: cp.id, label: cp.label, seq: cp.seq, entities: cp.entities.length };
    }
    #registerRestore() {
        const project = this.project;
        this.bus.register("project.restore", {
            risk: "destructive", scope: "edit",
            run(a, tx) {
                const cp = project.checkpoint(a.checkpoint);
                const want = new Map(cp.entities.map(e => [`${e.kind}:${e.id}`, e]));
                for (const r of project.all()) if (!want.has(`${r.kind}:${r.id}`)) tx.set(r.kind, r.id, null);
                for (const e of want.values()) if (!same(tx.get(e.kind, e.id), e.data)) tx.set(e.kind, e.id, e.data);
            },
        });
    }

    // ---- pictures: drawn by a window that offers render.capture (Kei Studio), kept in the project
    async capture(params = {}) {
        const workId = String(params.work ?? "");
        const w = this.project.get("work", workId)?.data;
        if (!w) throw fail("not_found", `work ${workId}`);
        const p = this.providers.get("render.capture");
        if (!p) throw fail("renderer_unavailable", "Kei Studio が開いていないので描けません（kei-studio-mcp は自動で起動を試みます）");
        const angles = (Array.isArray(params.angles) && params.angles.length ? params.angles : ["front", "three-quarter", "scene"]).filter(a => ANGLES.includes(a)).slice(0, 8);
        if (!angles.length) throw fail("invalid_request", `angles: ${ANGLES.join(", ")}`);
        const job = { work: workId, angles, width: Math.min(1280, Math.max(160, Number(params.width) || 640)), height: Math.min(960, Math.max(120, Number(params.height) || 400)),
            ...(params.clip ? { clip: { seconds: Math.min(20, Math.max(1, Number(params.clip.seconds) || 5)), fps: Math.min(10, Math.max(1, Number(params.clip.fps) || 4)), video: params.clip.video !== false } } : {}),
            performance: typeof params.performance === "string" ? params.performance : undefined, time: Number.isFinite(params.time) ? params.time : undefined, settle: Math.min(300, Math.max(10, Number(params.settle) || 180)) };   // ~6 s: a performance may stand up, walk and sit first
        const result = await Promise.race([p.fn(job), new Promise((_, rej) => { const t = setTimeout(() => rej(fail("render_timeout")), 180000); t.unref?.(); })]);
        const images = (result?.images ?? []).filter(i => typeof i?.data === "string" && /^image\/(png|jpeg)$/.test(i.mime) && (ANGLES.includes(i.angle) || /^f\d{1,2}$/.test(i.angle)));
        const id = `r-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        this.project.saveCapture(id, images);
        if (result?.video?.data && result.video.mime === "video/webm") this.project.saveCapture(id, [{ angle: "video", mime: "video/webm", data: result.video.data }]);
        return { id, work: workId, title: w.title, images, notes: result?.notes ?? [], performance: result?.performance ?? null, trace: Array.isArray(result?.trace) ? result.trace : undefined, video: Boolean(result?.video?.data) };
    }

    // ---- what the RPC server exposes (server.js); session is the caller's
    methods() {
        const bus = () => this.bus;
        return {
            "project.info": () => ({ dir: this.project.dir, id: this.project.meta.id, title: this.project.meta.title, seq: this.project.seq,
                entities: Object.fromEntries([...new Set(this.project.all().map(r => r.kind))].map(k => [k, this.project.list(k).length])), proposals: bus().proposals.size }),
            "entity.list": (_s, p = {}) => this.project.all().filter(r => !p.kind || r.kind === p.kind).map(r => ({ kind: r.kind, id: r.id, rev: r.rev, title: r.data?.title ?? null })),
            "entity.get": (_s, p = {}) => { const r = this.project.get(String(p.kind), String(p.id)); if (!r) throw fail("not_found"); return clone(r); },
            "user.get": (_s, p = {}) => this.userGet(String(p.name)),
            "user.write": (s, p = {}) => this.userWrite(s, String(p.name), p.value, p.base),
            "command.apply": (s, p = {}) => bus().apply(s, p.commands, { label: typeof p.label === "string" ? p.label.slice(0, 80) : undefined, dryRun: Boolean(p.dryRun) }),
            "tx.begin": (s, p = {}) => bus().begin(s, typeof p.label === "string" ? p.label.slice(0, 80) : undefined),
            "tx.commit": s => bus().commit(s),
            "tx.abort": s => bus().abort(s),
            "history.state": s => bus().history(s.actor),
            "history.list": (_s, p = {}) => this.project.history(Math.min(500, Number(p.limit) || 50)),
            "history.undo": (s, p = {}) => bus().undoLast(s, typeof p.actor === "string" ? p.actor : s.actor),
            "history.redo": s => bus().redoLast(s),
            "proposal.list": () => bus().listProposals().map(p => this.inlineProposals.has(p.id) ? { ...p, inline: true } : p),
            "proposal.status": (_s, p = {}) => bus().proposalStatus(String(p.id)),
            "library.list": (_s, p = {}) => this.library(typeof p.kind === "string" ? p.kind : undefined),
            "work.create": (s, p = {}) => this.createWork(s, p),
            "validate": (_s, p = {}) => this.validate(p),
            "validation.latest": () => this.lastValidation ?? this.validate(),
            "room.describe": (_s, p = {}) => this.describeRoom(p),
            "layout.set": (s, p = {}) => this.setLayout(s, p),
            "checkpoint.create": (s, p = {}) => this.checkpoint(s, p.label),
            "checkpoint.list": () => this.project.checkpoints(),
            "checkpoint.restore": (s, p = {}) => bus().apply(s, [{ type: "project.restore", args: { checkpoint: String(p.id) } }], { label: `チェックポイント「${this.project.checkpoint(String(p.id)).label}」に戻す` }),
            "render.capture": (s, p = {}) => { if (!s.scopes.has("render")) throw fail("forbidden", "render"); return this.capture(p); },
            // Play-in-Editor: a performance played (or what a click on a thing would play), recorded.
            "render.play": async (s, p = {}) => {
                if (!s.scopes.has("render")) throw fail("forbidden", "render");
                const w = this.project.get("work", String(p.work ?? ""))?.data;
                if (!w) throw fail("not_found", `work ${p.work}`);
                let performance = typeof p.performance === "string" ? p.performance : undefined, click = null;
                if (typeof p.click === "string") {
                    const hit = W.rolesOf({ ...w, id: p.work }, this.packages()).find(o => o.id === p.click || o.name === p.click || o.label === p.click);
                    if (!hit) throw fail("not_found", `object ${p.click}`);
                    click = { object: hit.id, label: hit.label, action: hit.action };
                    if (hit.action.startsWith("perform:")) performance = hit.action.slice(8);
                }
                const r = await this.capture({ work: p.work, angles: [p.angle ?? "scene"], performance, width: p.width ?? 480, height: p.height ?? 300, settle: 15, clip: { seconds: p.seconds, fps: p.fps, video: p.video } });
                return { ...r, click };
            },
            "capture.get": (_s, p = {}) => this.project.capture(p.id, p.angle),
            "providers.list": () => [...this.providers.keys()],
            "package.build": (s, p = {}) => this.build(s, p),
            "clip.export": (s, p = {}) => this.exportClip(s, p),
            "character.describe": (_s, p = {}) => this.describeCharacter({ ref: String(p.ref ?? "") }),
            "reconcile.report": () => this.reconcile(),
            // A room from numbers: { spec: { title, shape: rect | L, width, depth, height, windows, floor, wall } }, or the
            // same room made again at another size ({ scene, spec }); the works' layouts that name its pieces stay.
            "room.make": async (s, p = {}) => {
                const r = await bus().apply(s, [p.scene ? { type: "room.remake", args: { scene: String(p.scene), spec: p.spec } } : { type: "room.create", args: { spec: p.spec } }], { label: p.scene ? "部屋を作り直す" : `部屋「${String(p.spec?.title ?? "わたしの部屋").slice(0, 30)}」を作る` });
                return r.status === "applied" ? { ...r, scene: this.lastRoom } : r;
            },
            // ---- the agent, outside MCP servers and workflows
            // The model settings, named (profiles): one is chosen; a request or a workflow step may name another.
            "agent.settings": () => {
                const s = this.studioSettings(), { list, active } = this.agentProfiles();
                return { agent: list.find(x => x.id === active) ?? null, profiles: list, active, permissionMode: PERMISSION_MODES.includes(s.permissionMode) ? s.permissionMode : null,
                    kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, { label: v.label, url: v.url, key: v.key !== false, note: v.note ?? null, wire: v.wire, azure: Boolean(v.azure) }])),
                    mcpServers: (s.mcpServers ?? []).map(x => ({ ...x, env: x.env ? Object.keys(x.env) : undefined })) };
            },
            "agent.configure": (s, p = {}) => {
                human(s);
                const patch = {};
                // Profiles: the whole list (each kept in shape), the chosen one; or { agent } to change the chosen one.
                const now = this.agentProfiles();
                let list = now.list, active = now.active;
                if (Array.isArray(p.profiles)) list = p.profiles.slice(0, 20).map(cleanProfile);
                if (p.agent && typeof p.agent === "object") {
                    const one = cleanProfile({ ...(list.find(x => x.id === active) ?? { id: "main", name: "メイン" }), ...p.agent });
                    list = list.some(x => x.id === one.id) ? list.map(x => x.id === one.id ? one : x) : [...list, one];
                    active = one.id;
                }
                const ids = new Set(); list = list.filter(x => !ids.has(x.id) && ids.add(x.id));
                if (typeof p.active === "string" && list.some(x => x.id === p.active)) active = p.active;
                if (!list.some(x => x.id === active)) active = list[0]?.id ?? null;
                if (Array.isArray(p.profiles) || p.agent || typeof p.active === "string") { patch.agents = { active, profiles: list }; patch.agent = list.find(x => x.id === active) ?? undefined; }
                if (PERMISSION_MODES.includes(p.permissionMode)) patch.permissionMode = p.permissionMode;
                if (Array.isArray(p.mcpServers)) patch.mcpServers = p.mcpServers.slice(0, 20).filter(x => /^[a-z0-9][a-z0-9-]{0,31}$/.test(x?.id ?? "") && typeof x.command === "string")
                    .map(x => ({ id: x.id, name: String(x.name ?? x.id).slice(0, 60), command: x.command.slice(0, 500), args: (Array.isArray(x.args) ? x.args : []).map(String).slice(0, 40), cwd: x.cwd ? String(x.cwd) : undefined,
                        env: x.env && typeof x.env === "object" ? Object.fromEntries(Object.entries(x.env).slice(0, 20).map(([k, v]) => [k, String(v)])) : undefined, trusted: Boolean(x.trusted), enabled: x.enabled !== false,
                        tools: x.tools && typeof x.tools === "object" ? Object.fromEntries(Object.entries(x.tools).filter(([, v]) => ["read", "generate", "mutate", "exec"].includes(v))) : undefined }));
                this.#setSettings(patch);
                this.hub.close();
                return this.methods()["agent.settings"]();
            },
            "agent.tools": async () => { const t = await this.hub.tools(); return { kei: TOOL_NAMES(), ext: t.tools.map(x => ({ name: x.name, server: x.server, tool: x.tool, risk: x.risk, asks: x.asks })), problems: t.problems }; },
            "agent.start": (s, p = {}) => { human(s); return this.agents.start({ goal: p.goal, settings: this.agentSettingsFor(p), permissionMode: this.permissionModeFor(p), budget: p.budget, continue: typeof p.continue === "string" ? p.continue : undefined }, (run, event) => this.#notify("agent.event", { run, event })); },
            // One short question to the model as set (or as about to be set): does the URL, key and model name work?
            "agent.test": async (s, p = {}) => {
                human(s);
                const settings = this.agentSettingsFor(p);
                if (KINDS[settings.provider]?.wire === "codex") { const r = await codexStatus(settings); return { ok: true, text: r.text, ms: r.ms, model: settings.model || "（Codex の既定）" }; }
                const started = Date.now();
                const r = await this.agents.chatImpl(settings, { system: "You check a connection. Answer in one short word.", messages: [{ role: "user", content: [{ type: "text", text: "Reply with: OK" }] }], tools: [] });
                return { ok: true, text: String(r.text ?? "").slice(0, 200), ms: Date.now() - started, model: settings.model };
            },
            // The models to choose from, asked of the server with the URL and key as set (or as typed, not saved yet).
            "agent.models": async (s, p = {}) => {
                human(s);
                const settings = this.agentSettingsFor(p);
                if (KINDS[settings.provider]?.wire === "codex") return { models: codexModels(["gpt-5-codex", "gpt-5"]).map(id => ({ id, label: id })), source: "codex" };
                return { models: await listModels(settings, { fetchImpl: this.fetchImpl }), source: "server" };
            },
            "agent.answer": (s, p = {}) => { human(s); return this.agents.answer(String(p.run), String(p.ask), p.decision ?? p.yes); },
            // A person changes the permission: of one run, of every running one, and (persist) as the setting.
            "agent.permissions": (s, p = {}) => {
                human(s);
                if (!PERMISSION_MODES.includes(p.mode)) throw fail("invalid_request", "mode: ask | allow_all | queue");
                if (typeof p.run === "string") this.agents.setPermissionMode(p.run, p.mode); else this.agents.setPermissionModeAll(p.mode);
                if (p.persist !== false) this.#setSettings({ permissionMode: p.mode });
                return { permissionMode: p.mode };
            },
            "agent.stop": (s, p = {}) => { human(s); return this.agents.stopRun(String(p.run)); },
            "agent.get": (_s, p = {}) => this.agents.get(String(p.run)),
            "agent.list": () => this.agents.list(),
            "agent.conversation": (_s, p = {}) => this.agents.conversation(String(p.id)),
            "agent.delete": (s, p = {}) => { human(s); return this.agents.remove(String(p.id)); },
            "workflow.templates": () => this.workflows.templates(),
            "workflow.list": () => this.workflows.list(),
            "workflow.get": (_s, p = {}) => this.workflows.get(p.run),
            "workflow.start": (_s, p = {}) => this.workflows.start(p),
            "workflow.run": (s, p = {}) => { human(s); return this.workflows.runStep(s, { ...p, settings: this.agentSettingsFor(p), permissionMode: this.permissionModeFor(p) }); },
            "workflow.manual": (s, p = {}) => this.workflows.manual(s, p),
            "workflow.complete": (s, p = {}) => this.workflows.complete(s, p),
            "workflow.approve": (s, p = {}) => { human(s); return this.workflows.approve(s, p); },
            "workflow.redo": (s, p = {}) => { human(s); return this.workflows.redo(s, p); },
            "workflow.skip": (s, p = {}) => { human(s); return this.workflows.skip(s, p); },
            "inbox.list": () => this.inbox(),
            "inbox.import": (s, p = {}) => { if (!s.scopes.has("edit")) throw fail("forbidden", "edit"); return this.importInbox(p); },
            ...this.creator.methods,
            ...this.plugins.methods,
            ...this.marks.methods,
            "plugin.schema": () => ({ text: this.plugins.schema() }),
            // Applied at once (a person): Blender's answer comes back here; for an agent, after the approval (proposal_status).
            "blender.run": async (s, p = {}) => { const r = await bus().apply(s, [{ type: "blender.run", args: { code: p.code, blend: p.blend, timeoutMs: p.timeoutMs } }], { label: "Blender でスクリプトを動かす" }); return r.status === "applied" ? { ...r, ...(r.effects?.find(e => e.type === "blender")?.result ?? {}) } : r; },
            "package.list": () => ({ builds: listBuilds(this.project.dir), installed: this.packages().filter(x => !x.builtin).map(x => ({ id: x.id, version: x.version, previous: x.previous ?? null, title: x.title })) }),
            "package.install": (s, p = {}) => bus().apply(s, [{ type: "package.install", args: { id: String(p.id), version: String(p.version) } }], { label: `パッケージ ${p.id} ${p.version} を Kei に入れる` }),
            "package.rollback": (s, p = {}) => bus().apply(s, [{ type: "package.rollback", args: { id: String(p.id) } }], { label: `パッケージ ${p.id} を前の版に戻す` }),
            "proposal.approve": (s, p = {}) => bus().approve(s, String(p.id)),
            "proposal.reject": (s, p = {}) => bus().reject(s, String(p.id)),
        };
    }
}

// The edits that bring a room's places from `after` back to `before`.
function inversePlaces(before, after) {
    const B = new Map(before.map(p => [p.name, p])), A = new Map(after.map(p => [p.name, p])), out = [];
    for (const [name] of A) if (!B.has(name)) out.push({ name, remove: true });
    for (const [name, b] of B) {
        const a = A.get(name);
        if (!a) out.push({ name, add: true, type: b.type, position: b.position, yaw: b.yaw });
        else if (!same(a.position, b.position) || a.yaw !== b.yaw) out.push({ name, position: b.position, yaw: b.yaw });
    }
    return out;
}

module.exports = { StudioCore, HUMANS, inversePlaces };
