"use strict";
// A Kei Studio project folder (docs/sdk/STUDIO-CORE.md): one small JSON file per entity, keys sorted, so Git shows real
// differences. The operation log is written before the entity files, so a crash in between is repaired at the next
// open (the log's tail is applied again). Only one core opens a project at a time (.kei/core.lock).
//
//   <project>/kei.project.json         format, id, title, seq (the last change that is in the entity files)
//   <project>/entities/<kind>s/<id>.json { kind, id, rev, data, pins }
//   <project>/.kei/oplog.jsonl          every committed change (before and after), rotated at 8 MB
//   <project>/.kei/thumbs/<id>.txt      works' thumbnails (a cache, not part of the work)
//   <project>/.kei/published/<doc>.json what this project last wrote to Kei Desktop (the base of the next merge)
//   <project>/.kei/core.lock            { pid, pipe, token } of the core that has it open
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { canon, fail } = require("./docs");

const FORMAT = "kei-project";
const VERSION = 1;
const LOG_LIMIT = 8 * 1024 * 1024;
const KIND = /^[a-z][a-z0-9-]{0,31}$/;

// A file name for an id: the id itself when it is plain, otherwise a readable part plus a short hash (also when it has
// capitals, so two ids never share a file on Windows).
function fileName(id) {
    const plain = /^[a-z0-9][a-z0-9._-]{0,79}$/.test(id) && !/\.json$/.test(id);
    if (plain) return id;
    const readable = id.toLowerCase().replace(/[^a-z0-9._-]+/g, "_").replace(/^[^a-z0-9]+/, "").slice(0, 60) || "item";
    return `${readable}-${crypto.createHash("sha256").update(id).digest("hex").slice(0, 10)}`;
}
function writeAtomic(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const scratch = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(scratch, text);
    fs.renameSync(scratch, file);
}
const pretty = value => JSON.stringify(canon(value), null, 2) + "\n";

class Project {
    constructor(dir) {
        this.dir = path.resolve(dir);
        this.entities = new Map();   // "kind:id" → { kind, id, rev, data, pins }
        this.meta = null;
        this.seq = 0;
        this.last = null;            // the last committed record
        this.lockHeld = false;
    }
    get #meta() { return path.join(this.dir, "kei.project.json"); }
    #entityFile(kind, id) { return path.join(this.dir, "entities", `${kind}s`, `${fileName(id)}.json`); }
    get #log() { return path.join(this.dir, ".kei", "oplog.jsonl"); }

    // Opens (and the first time, creates) the folder. Returns { created }.
    open({ title = "Kei Studio" } = {}) {
        let created = false;
        try { this.meta = JSON.parse(fs.readFileSync(this.#meta, "utf8")); } catch (error) {
            if (error.code !== "ENOENT") throw fail("project_broken", "kei.project.json");
            this.meta = { format: FORMAT, version: VERSION, id: crypto.randomUUID(), title, seq: 0 };
            fs.mkdirSync(path.join(this.dir, "entities"), { recursive: true });
            fs.mkdirSync(path.join(this.dir, ".kei"), { recursive: true });
            writeAtomic(path.join(this.dir, ".gitignore"), ".kei/\nbuild/\n");
            writeAtomic(this.#meta, pretty(this.meta));
            created = true;
        }
        if (this.meta.format !== FORMAT) throw fail("not_a_project");
        if (this.meta.version > VERSION) throw fail("project_newer", `format ${this.meta.version}`);
        this.seq = this.meta.seq ?? 0;
        this.#load();
        this.#recover();
        return { created };
    }
    #load() {
        this.entities.clear();
        const root = path.join(this.dir, "entities");
        let kinds = [];
        try { kinds = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { return; }
        for (const k of kinds) for (const f of fs.readdirSync(path.join(root, k.name)).filter(f => f.endsWith(".json"))) {
            let rec;
            try { rec = JSON.parse(fs.readFileSync(path.join(root, k.name, f), "utf8")); } catch { throw fail("project_broken", `entities/${k.name}/${f}`); }
            if (!KIND.test(rec?.kind) || typeof rec.id !== "string" || `${rec.kind}s` !== k.name) throw fail("project_broken", `entities/${k.name}/${f}`);
            this.entities.set(`${rec.kind}:${rec.id}`, { kind: rec.kind, id: rec.id, rev: rec.rev ?? 1, data: rec.data ?? {}, pins: rec.pins ?? {} });
        }
    }
    // Changes that reached the log but not the entity files (a crash between the two) are applied again.
    #recover() {
        let text = "";
        try { text = fs.readFileSync(this.#log, "utf8"); } catch { return; }
        const tail = [];
        for (const line of text.split("\n")) {
            if (!line.trim()) continue;
            let r; try { r = JSON.parse(line); } catch { continue; }   // a half-written last line
            if (r.seq > this.seq) tail.push(r);
        }
        for (const r of tail) this.#write(r, true);
    }

    get(kind, id) { return this.entities.get(`${kind}:${id}`) ?? null; }
    list(kind) { return [...this.entities.values()].filter(r => r.kind === kind && r.data !== null).map(r => r.id); }
    all() { return [...this.entities.values()].filter(r => r.data !== null); }
    // In memory only (inside a transaction); commit() makes it durable.
    put(rec) {
        if (!KIND.test(rec.kind)) throw fail("invalid_kind", rec.kind);
        if (rec.data === null) this.entities.delete(`${rec.kind}:${rec.id}`);   // not there (deleted, or taken back)
        else this.entities.set(`${rec.kind}:${rec.id}`, rec);
    }
    commit(record) {
        fs.mkdirSync(path.dirname(this.#log), { recursive: true });
        try { if (fs.statSync(this.#log).size > LOG_LIMIT) fs.renameSync(this.#log, this.#log.replace(/\.jsonl$/, ".1.jsonl")); } catch { /* no log yet */ }
        fs.appendFileSync(this.#log, JSON.stringify(record) + "\n");
        this.#write(record);
        this.last = record;
    }
    #write(record, replay = false) {
        for (const c of record.changes) {
            const file = this.#entityFile(c.kind, c.id);
            if (c.after === null) { fs.rmSync(file, { force: true }); this.entities.delete(`${c.kind}:${c.id}`); continue; }
            const rec = this.get(c.kind, c.id) ?? { kind: c.kind, id: c.id, rev: 1, pins: {} };
            const next = { kind: c.kind, id: c.id, rev: replay ? (rec.rev ?? 0) + 1 : rec.rev, data: c.after, pins: rec.pins ?? {} };
            this.entities.set(`${c.kind}:${c.id}`, next);
            writeAtomic(file, pretty(next));
        }
        this.seq = Math.max(this.seq, record.seq);
        this.meta.seq = this.seq;
        writeAtomic(this.#meta, pretty(this.meta));
    }
    // The last records of the log, newest first (for "履歴" and the CLI).
    history(limit = 50) {
        let text = "";
        try { text = fs.readFileSync(this.#log, "utf8"); } catch { return []; }
        return text.trim().split("\n").filter(Boolean).slice(-limit).reverse().map(l => { try { const r = JSON.parse(l); return { seq: r.seq, at: r.at, actor: r.actor, label: r.label, kind: r.kind, of: r.of, approvedBy: r.approvedBy, changes: r.changes.map(c => ({ kind: c.kind, id: c.id, op: c.before === null ? "create" : c.after === null ? "delete" : "update" })), effects: (r.effects ?? []).map(e => e.type) }; } catch { return null; } }).filter(Boolean);
    }

    // ---- caches beside the entities
    thumb(id) { try { return fs.readFileSync(path.join(this.dir, ".kei", "thumbs", `${fileName(id)}.txt`), "utf8"); } catch { return null; } }
    setThumb(id, text) {
        const file = path.join(this.dir, ".kei", "thumbs", `${fileName(id)}.txt`);
        if (text === null || text === undefined) fs.rmSync(file, { force: true }); else writeAtomic(file, String(text));
    }
    published(name) { try { return JSON.parse(fs.readFileSync(path.join(this.dir, ".kei", "published", `${name}.json`), "utf8")); } catch { return null; } }
    setPublished(name, value) { writeAtomic(path.join(this.dir, ".kei", "published", `${name}.json`), JSON.stringify(value)); }

    // ---- checkpoints (.kei/checkpoints/<id>.json: every entity's data at that moment) and captures (.kei/captures/<id>/)
    saveCheckpoint(cp) { writeAtomic(path.join(this.dir, ".kei", "checkpoints", `${cp.id}.json`), JSON.stringify(cp)); }
    checkpoint(id) {
        if (!/^c-[a-z0-9-]{1,40}$/.test(String(id))) throw fail("not_found", id);
        try { return JSON.parse(fs.readFileSync(path.join(this.dir, ".kei", "checkpoints", `${id}.json`), "utf8")); } catch { throw fail("not_found", id); }
    }
    checkpoints() {
        const dir = path.join(this.dir, ".kei", "checkpoints");
        let files = []; try { files = fs.readdirSync(dir).filter(f => f.endsWith(".json")); } catch { return []; }
        return files.map(f => { try { const c = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); return { id: c.id, label: c.label, at: c.at, actor: c.actor, seq: c.seq, entities: c.entities.length }; } catch { return null; } })
            .filter(Boolean).sort((a, b) => b.at - a.at);
    }
    saveCapture(id, images) {
        const root = path.join(this.dir, ".kei", "captures");
        for (const img of images) writeAtomic(path.join(root, id, `${img.angle}.${img.mime === "image/png" ? "png" : img.mime === "video/webm" ? "webm" : "jpg"}`), Buffer.from(img.data, "base64"));
        let all = []; try { all = fs.readdirSync(root).sort(); } catch { /* none */ }
        for (const old of all.slice(0, Math.max(0, all.length - 30))) fs.rmSync(path.join(root, old), { recursive: true, force: true });
    }
    capture(id, angle) {
        if (!/^r-[a-z0-9-]{1,40}$/.test(String(id)) || !/^[a-z0-9-]{1,24}$/.test(String(angle))) throw fail("not_found");
        for (const [ext, mime] of [["jpg", "image/jpeg"], ["png", "image/png"], ["webm", "video/webm"]]) { try { return { mime, data: fs.readFileSync(path.join(this.dir, ".kei", "captures", id, `${angle}.${ext}`)).toString("base64") }; } catch { /* next */ } }
        throw fail("not_found", `${id}/${angle}`);
    }

    // The Command Bus's undo history and proposals (.kei/state.json). Oldest steps go first past 4 MB.
    loadState() { try { return JSON.parse(fs.readFileSync(path.join(this.dir, ".kei", "state.json"), "utf8")); } catch { return null; } }
    saveState(state) {
        let text = JSON.stringify(state);
        while (text.length > 4 * 1024 * 1024) {
            const longest = Object.values(state.undo).sort((a, b) => b.length - a.length)[0];
            if (!longest?.length) break;
            longest.shift();
            text = JSON.stringify(state);
        }
        writeAtomic(path.join(this.dir, ".kei", "state.json"), text);
    }

    // ---- one core per project
    // Returns { held: true } or { held: false, owner: { pid, pipe, token } } when a live core has it.
    lock(info) {
        const file = path.join(this.dir, ".kei", "core.lock");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                fs.writeFileSync(file, JSON.stringify({ ...info, pid: process.pid, started: new Date().toISOString() }), { flag: "wx" });
                this.lockHeld = true;
                return { held: true };
            } catch (error) {
                if (error.code !== "EEXIST") throw error;
                const owner = readLock(this.dir);
                if (owner && alive(owner.pid)) return { held: false, owner };
                fs.rmSync(file, { force: true });   // left by a core that is gone
            }
        }
        throw fail("lock_failed");
    }
    // The core tells where it really listens once it does (a TCP port, when a local socket could not be opened).
    updateLock(info) {
        if (!this.lockHeld) return;
        const file = path.join(this.dir, ".kei", "core.lock");
        writeAtomic(file, JSON.stringify({ ...readLock(this.dir), ...info, pid: process.pid }));
    }
    unlock() {
        if (!this.lockHeld) return;
        const file = path.join(this.dir, ".kei", "core.lock");
        if (readLock(this.dir)?.pid === process.pid) fs.rmSync(file, { force: true });
        this.lockHeld = false;
    }
}

function readLock(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, ".kei", "core.lock"), "utf8")); } catch { return null; } }
function alive(pid) { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } }

module.exports = { Project, fileName, readLock, alive, FORMAT, VERSION };
