"use strict";
// Kei Studio's workshop (docs/sdk/STUDIO.md): files the user opens (.vrm, .vrma, .glb) become parts of one package of
// their own, a working folder linked into the content library, so Kei sees each part the moment it is added.
// Nothing here is special to Studio's screens: the folder is an ordinary package (kei-content.json + files) that can
// be edited by hand, opened in Blender, or exported as a zip.
const fs = require("node:fs");
const path = require("node:path");
const { readManifest, checkGlb } = require("./content-library");

const ID = "me.workshop";
const KINDS = { scenes: { ext: [".glb"], need: "scene" }, characters: { ext: [".vrm"], need: "character" }, motions: { ext: [".vrma"], need: "motion" }, wearables: { ext: [".glb"], need: "prop" }, props: { ext: [".glb"], need: "prop" } };
const ATTACH = ["head-top", "eyes", "hip-left", "hip-right", "back"];
const LIMIT = 256 * 1024 * 1024;

function fail(code, detail) { return Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail }); }
// A name for the file and the id: ASCII from the original name, or a numbered one (Japanese names stay as the title).
function slug(name, taken) {
    const base = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
    let s = /^[a-z0-9]/.test(base) ? base : "part", n = 1;
    while (taken.has(s)) s = `${base || "part"}-${++n}`;
    return s;
}

class Workshop {
    constructor(dir, content) {
        this.dir = path.join(dir, ID);
        this.content = content;
    }
    #file() { return path.join(this.dir, "kei-content.json"); }
    #read() {
        try { return JSON.parse(fs.readFileSync(this.#file(), "utf8")); } catch {
            return { kind: "kei-content", format: 2, id: ID, version: "1.0.0", title: "自分のパーツ", author: "", license: "", description: "Kei Studio で読み込んだパーツ",
                scenes: [], characters: [], motions: [], props: [], wearables: [] };
        }
    }
    // Writes, checks the result as Kei would, and puts the old manifest back when it does not pass.
    #write(manifest) {
        fs.mkdirSync(this.dir, { recursive: true });
        const before = fs.existsSync(this.#file()) ? fs.readFileSync(this.#file()) : null;
        fs.writeFileSync(this.#file(), JSON.stringify(manifest, null, 2));
        try { readManifest(this.dir); } catch (error) { if (before) fs.writeFileSync(this.#file(), before); else fs.rmSync(this.#file()); throw error; }
        // Linked once; afterwards the library watches the folder.
        const item = this.content.list().items.find(i => i.id === ID);
        if (!item) return this.content.link(this.dir);
        this.content.cache?.delete?.(ID);
        return this.content.list();
    }
    info() {
        const m = this.#read();
        return { id: ID, folder: this.dir, title: m.title, author: m.author, license: m.license, version: m.version,
            parts: Object.keys(KINDS).flatMap(k => (m[k] ?? []).map(x => ({ kind: k, id: x.id, title: x.title, attach: x.attach ?? null }))) };
    }
    // Adds a file the user chose. kind: characters | motions | wearables | props.
    add(kind, source) {
        const k = KINDS[kind];
        if (!k) throw fail("invalid_kind");
        const ext = path.extname(source).toLowerCase();
        if (!k.ext.includes(ext)) throw fail("wrong_file", `${k.ext.join("/")} を選んでください`);
        const stat = fs.statSync(source);
        if (!stat.isFile() || stat.size > LIMIT) throw fail("wrong_file", "256 MB までのファイルにしてください");
        return this.addBytes(kind, fs.readFileSync(source), path.basename(source, ext), ext);
    }
    // The same for bytes in hand: a copy of someone's room, to move its places as one's own.
    addBytes(kind, bytes, title, ext = KINDS[kind]?.ext[0], extra = {}) {
        const k = KINDS[kind];
        if (!k || !k.ext.includes(ext)) throw fail("invalid_kind");
        if (bytes.length > LIMIT) throw fail("wrong_file", "256 MB までのファイルにしてください");
        checkGlb(bytes, k.need);
        const m = this.#read();
        const taken = new Set([...Object.keys(KINDS), "performances", "looks"].flatMap(x => (m[x] ?? []).map(i => i.id.slice(ID.length + 1))));
        const name = slug(title, taken), file = `${kind}/${name}${ext}`;
        fs.mkdirSync(path.join(this.dir, kind), { recursive: true });
        fs.writeFileSync(path.join(this.dir, file), bytes);
        const entry = { ...extra, id: `${ID}/${name}`, title: String(title).slice(0, 60), file };
        if (kind === "motions") entry.loop = true;
        if (kind === "wearables") entry.attach = "head-top";
        (m[kind] ??= []).push(entry);
        try { return { list: this.#write(m), part: { kind, ...entry } }; } catch (error) { fs.rmSync(path.join(this.dir, file), { force: true }); throw error; }
    }
    // Title, where a worn thing sits, whether a motion loops.
    update(id, patch = {}) {
        const m = this.#read();
        for (const kind of Object.keys(KINDS)) {
            const item = (m[kind] ?? []).find(x => x.id === id);
            if (!item) continue;
            if (typeof patch.title === "string" && patch.title.trim()) item.title = patch.title.trim().slice(0, 60);
            const vec = (v, lim) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v.map(x => Math.min(lim, Math.max(-lim, x))) : undefined;
            const ref = v => typeof v === "string" && /^[a-z0-9][a-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(v);
            const place = v => typeof v === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(v);
            if (kind === "wearables") {
                if (ATTACH.includes(patch.attach)) item.attach = patch.attach; else if (patch.attach === null) delete item.attach;
                if (typeof patch.bone === "string" && /^[a-zA-Z]{2,40}$/.test(patch.bone)) item.bone = patch.bone;
                if (Number.isFinite(patch.scale)) item.scale = Math.min(20, Math.max(0.05, patch.scale));
                if (vec(patch.offset, 1)) item.offset = vec(patch.offset, 1);
                if (vec(patch.rotation, 360)) item.rotation = vec(patch.rotation, 360);
                if (typeof patch.slot === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(patch.slot)) item.slot = patch.slot;
            }
            if (kind === "motions" && typeof patch.loop === "boolean") item.loop = patch.loop;
            // A room: where she starts and is seen from, its look, its idle motion, its character.
            if (kind === "scenes") {
                for (const k of ["home", "camera"]) if (place(patch[k])) item[k] = patch[k]; else if (patch[k] === null) delete item[k];
                for (const k of ["look", "character"]) if (ref(patch[k]) || (k === "look" && /^universal\.[a-z]+$/.test(patch[k] ?? ""))) item[k] = patch[k]; else if (patch[k] === null) delete item[k];
                if (ref(patch.idle)) item.idle = patch.idle; else if (patch.idle && typeof patch.idle === "object") item.idle = Object.fromEntries(["start", "loop", "end"].filter(k => ref(patch.idle[k])).map(k => [k, patch.idle[k]])); else if (patch.idle === null) delete item.idle;
            }
            return this.#write(m);
        }
        throw fail("not_found");
    }
    remove(id) {
        const m = this.#read();
        for (const kind of Object.keys(KINDS)) {
            const item = (m[kind] ?? []).find(x => x.id === id);
            if (!item) continue;
            m[kind] = m[kind].filter(x => x !== item);
            const list = this.#write(m);
            fs.rmSync(path.join(this.dir, item.file), { force: true });
            return list;
        }
        throw fail("not_found");
    }
    // One's own part with new bytes (a made room made again): the same id and file, so works keep naming it.
    // extra: fields merged into its entry (title, room …). Returns { list, before: { bytes, entry } } for undoing.
    replaceBytes(id, bytes, extra = {}) {
        const m = this.#read();
        for (const kind of Object.keys(KINDS)) {
            const item = (m[kind] ?? []).find(x => x.id === id);
            if (!item) continue;
            checkGlb(bytes, KINDS[kind].need);
            const file = path.join(this.dir, item.file), old = fs.readFileSync(file), entry = { ...item };
            fs.writeFileSync(file, bytes);
            Object.assign(item, extra, { id: item.id, file: item.file });
            try { return { list: this.#write(m), before: { bytes: old, entry } }; } catch (error) { fs.writeFileSync(file, old); throw error; }
        }
        throw fail("not_found");
    }
    // A part taken away put back as it was (undoing a removal): the same id, file and entry.
    putBack(kind, entry, bytes) {
        if (!KINDS[kind] || typeof entry?.id !== "string" || !entry.id.startsWith(`${ID}/`) || typeof entry.file !== "string") throw fail("invalid_request");
        const m = this.#read();
        if (Object.keys(KINDS).some(k => (m[k] ?? []).some(x => x.id === entry.id))) throw fail("exists", entry.id);
        const file = path.join(this.dir, entry.file);
        if (!file.startsWith(this.dir + path.sep)) throw fail("invalid_request");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, bytes);
        (m[kind] ??= []).push(entry);
        try { return this.#write(m); } catch (error) { fs.rmSync(file, { force: true }); throw error; }
    }
    // Everything here, in detail (for agents): each part with its whole entry, the performances and looks, and the
    // .blend files kept beside them.
    detailed() {
        const m = this.#read(), blends = [];
        const walk = (dir, rel) => { for (const d of (() => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } })()) {
            if (d.isDirectory() && rel.split("/").length < 4) walk(path.join(dir, d.name), rel ? `${rel}/${d.name}` : d.name);
            else if (d.isFile() && d.name.toLowerCase().endsWith(".blend")) blends.push({ file: rel ? `${rel}/${d.name}` : d.name, bytes: fs.statSync(path.join(dir, d.name)).size });
        } };
        walk(this.dir, "");
        return { id: ID, folder: this.dir, title: m.title, version: m.version, ...Object.fromEntries([...Object.keys(KINDS), "performances", "looks"].map(k => [k, m[k] ?? []])), blends };
    }
    // ---- performances and looks of one's own (written into the manifest; Kei checks it as any package)
    #taken(m, id) { return [...Object.keys(KINDS), "performances", "looks"].some(k => (m[k] ?? []).some(x => x.id === id)); }
    // perf: { id?, title, anchor, motion | steps, … } (content-library's step format). A short anchor name ("home")
    // becomes "anchor.<type>.home". Returns { list, performance, before } (before: the entry it replaced, for undo).
    savePerformance(perf) {
        if (!perf || typeof perf !== "object") throw fail("invalid_request", "performance");
        const m = this.#read();
        const name = String(perf.id ?? "").startsWith(`${ID}/`) ? perf.id.slice(ID.length + 1) : String(perf.id ?? "");
        const local = /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name) ? name : slug(String(perf.title ?? "performance"), new Set());
        const id = `${ID}/${local}`;
        const entry = { ...perf, id, title: String(perf.title ?? local).slice(0, 60) };
        const fix = a => a && typeof a === "object" && typeof a.type === "string" && typeof a.name === "string" && a.name && !a.name.startsWith("anchor.") ? { ...a, name: `anchor.${a.type}.${a.name}` } : a;
        if (entry.anchor) entry.anchor = fix(entry.anchor);
        if (Array.isArray(entry.steps)) entry.steps = entry.steps.map(x => x?.anchor ? { ...x, anchor: fix(x.anchor) } : x);
        const list = m.performances ?? [], at = list.findIndex(x => x.id === id), before = at >= 0 ? list[at] : null;
        if (at < 0 && this.#taken(m, id)) throw fail("exists", id);
        m.performances = at >= 0 ? list.map((x, i) => i === at ? entry : x) : [...list, entry];
        return { list: this.#write(m), performance: entry, before };
    }
    removePerformance(id) {
        const m = this.#read(), entry = (m.performances ?? []).find(x => x.id === id);
        if (!entry) throw fail("not_found", id);
        m.performances = m.performances.filter(x => x !== entry);
        return { list: this.#write(m), entry };
    }
    // look: { id?, title, basedOn?, …the look's numbers }; shaders: { "looks/x.glsl": text } written beside it (256 KB
    // each at most). The manifest and the files are put back as they were when Kei's check refuses the result.
    saveLook(look, shaders = {}) {
        if (!look || typeof look !== "object") throw fail("invalid_request", "look");
        const m = this.#read();
        const name = String(look.id ?? "").startsWith(`${ID}/`) ? look.id.slice(ID.length + 1) : String(look.id ?? "");
        const local = /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name) ? name : slug(String(look.title ?? "look"), new Set());
        const id = `${ID}/${local}`, entry = { ...look, id, title: String(look.title ?? local).slice(0, 60) };
        const list = m.looks ?? [], at = list.findIndex(x => x.id === id), before = at >= 0 ? list[at] : null;
        if (at < 0 && this.#taken(m, id)) throw fail("exists", id);
        const written = [];
        try {
            for (const [rel, text] of Object.entries(shaders && typeof shaders === "object" ? shaders : {}).slice(0, 16)) {
                if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}){0,2}\.glsl$/.test(rel)) throw fail("invalid_request", `shader file ${rel}`);
                if (typeof text !== "string" || Buffer.byteLength(text) > 256 * 1024) throw fail("invalid_request", `${rel}: 256 KB までの文字`);
                const full = path.join(this.dir, rel);
                written.push({ full, old: fs.existsSync(full) ? fs.readFileSync(full) : null });
                fs.mkdirSync(path.dirname(full), { recursive: true });
                fs.writeFileSync(full, text);
            }
            m.looks = at >= 0 ? list.map((x, i) => i === at ? entry : x) : [...list, entry];
            return { list: this.#write(m), look: entry, before };
        } catch (error) {
            for (const w of written.reverse()) { if (w.old) fs.writeFileSync(w.full, w.old); else fs.rmSync(w.full, { force: true }); }
            throw error;
        }
    }
    removeLook(id) {
        const m = this.#read(), entry = (m.looks ?? []).find(x => x.id === id);
        if (!entry) throw fail("not_found", id);
        m.looks = m.looks.filter(x => x !== entry);
        return { list: this.#write(m), entry };
    }
    // The package's name and author, for sharing it as a zip.
    describe(patch = {}) {
        const m = this.#read();
        for (const key of ["title", "author", "license"]) if (typeof patch[key] === "string") m[key] = patch[key].trim().slice(0, 60);
        if (/^\d+\.\d+\.\d+$/.test(patch.version ?? "")) m.version = patch.version;
        return this.#write(m);
    }
}

module.exports = { Workshop, WORKSHOP_ID: ID, ATTACH };
