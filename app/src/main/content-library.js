"use strict";
// Content made by users: characters (VRM), motions (VRMA), scenes (glTF/GLB), performances, looks (docs/sdk/CONTENT.md).
// A package is a folder with kei-content.json. It is checked, copied into the profile and read only by name from then
// on; nothing in it runs as code. A renderer page asks for "<package>/<file>", never a path.

const fs = require("node:fs");
const os = require("node:os");
const { readZip, writeZip } = require("./zip");
const path = require("node:path");
const crypto = require("node:crypto");

const PACKAGE = /^[a-z][a-z0-9-]{0,31}(\.[a-z0-9][a-z0-9-]{0,31}){1,3}$/;
const ITEM = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}){0,3}$/;
const KINDS = { ".glb": "gltf", ".vrm": "gltf", ".vrma": "gltf", ".glsl": "text", ".json": "text", ".png": "image", ".jpg": "image", ".webp": "image" };
const MAX_FILE = 128 * 1024 * 1024, MAX_TOTAL = 512 * 1024 * 1024, MAX_PACKAGES = 100;
const ACTIVITY = /^[a-z][a-z0-9:._-]{0,120}$/;
const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
// What this Kei can draw (format 3 packages say what they need): the Universal Renderer's major version, and the
// version of work layouts (docs/sdk/STUDIO-LAYOUT.md). A package that needs more is listed as broken, with the reason.
const RUNTIME = Object.freeze({ universal: 2, layout: 1 });
const W = require("../renderer/stage/works.js");

const text = (v, n) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n) : "";
const ref = (v, own) => typeof v === "string" && /^[a-z][a-z0-9.-]*\/[a-z0-9][a-z0-9._-]{0,63}$/.test(v) ? v : null;

// glTF 2.0 binary, self-contained (no external URIs), with the extension a kind needs.
function checkGlb(bytes, need) {
    if (bytes.length < 20 || bytes.toString("latin1", 0, 4) !== "glTF" || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(16) !== 0x4e4f534a) throw fail("content_invalid_file", "not a binary glTF 2.0");
    const size = bytes.readUInt32LE(12);
    if (20 + size > bytes.length) throw fail("content_invalid_file", "broken glTF");
    let doc;
    try { doc = JSON.parse(bytes.toString("utf8", 20, 20 + size)); } catch { throw fail("content_invalid_file", "broken glTF JSON"); }
    if ([...(doc.buffers ?? []), ...(doc.images ?? [])].some(item => "uri" in item)) throw fail("content_external_resources", "glTF must embed its files (export as .glb)");
    const ext = doc.extensions ?? {};
    if (need === "character" && !ext.VRMC_vrm && !ext.VRM) throw fail("content_invalid_file", "character is not a VRM");
    if (need === "motion" && !ext.VRMC_vrm_animation) throw fail("content_invalid_file", "motion is not a VRM Animation (.vrma)");
    if (need === "prop" && (ext.VRMC_vrm || ext.VRM)) throw fail("content_invalid_file", "a prop is a plain glTF model, not a VRM");
    return doc;
}

// Reads and checks a manifest against the files beside it. Returns the clean manifest.
function readManifest(dir) {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(path.join(dir, "kei-content.json"), "utf8")); } catch { throw fail("content_no_manifest", "kei-content.json is missing or not JSON"); }
    if (raw?.kind !== "kei-content" || ![1, 2, 3].includes(raw.format)) throw fail("content_invalid_manifest", 'kind must be "kei-content" and format 1, 2 or 3');
    if (raw.format === 3) {
        const need = raw.runtime && typeof raw.runtime === "object" ? raw.runtime : {};
        for (const k of Object.keys(RUNTIME)) if (Number.isInteger(need[k]) && need[k] > RUNTIME[k]) throw fail("content_runtime_newer", `needs ${k} ${need[k]} (this Kei has ${RUNTIME[k]}); update Kei`);
    }
    if (!PACKAGE.test(raw.id ?? "")) throw fail("content_invalid_manifest", "id must look like author.name");
    if (!VERSION.test(raw.version ?? "")) throw fail("content_invalid_manifest", "version must be like 1.0.0");
    const id = raw.id, own = s => typeof s === "string" && s.startsWith(id + "/") && ITEM.test(s.slice(id.length + 1));
    const files = new Map();
    const docs = new Map();
    function file(name, need) {
        if (typeof name !== "string" || !FILE.test(name) || name.split("/").some(p => p === ".." || p === ".")) throw fail("content_invalid_manifest", `bad file name ${String(name).slice(0, 80)}`);
        const ext = path.extname(name).toLowerCase();
        if (!KINDS[ext]) throw fail("content_invalid_manifest", `${name}: file type not allowed`);
        const full = path.join(dir, name);
        const stat = fs.lstatSync(full, { throwIfNoEntry: false });
        if (!stat?.isFile()) throw fail("content_missing_file", name);
        if (stat.size > MAX_FILE) throw fail("content_too_large", name);
        if (need && KINDS[ext] === "gltf") docs.set(name, checkGlb(fs.readFileSync(full), need));
        files.set(name, stat.size);
        return name;
    }
    const list = (key, fn) => (Array.isArray(raw[key]) ? raw[key] : []).slice(0, 200).map((item, i) => {
        if (!item || typeof item !== "object" || !own(item.id)) throw fail("content_invalid_manifest", `${key}[${i}].id must start with "${id}/"`);
        return { id: item.id, title: text(item.title, 60) || item.id.slice(id.length + 1), ...fn(item, i) };
    });
    const motionRef = m => (typeof m === "string" ? ref(m) : m && typeof m === "object" ? Object.fromEntries(["start", "loop", "end"].filter(k => ref(m[k])).map(k => [k, m[k]])) : null);
    const out = {
        kind: "kei-content", format: 1, id, version: raw.version,
        title: text(raw.title, 60) || id, author: text(raw.author, 60), license: text(raw.license, 60), description: text(raw.description, 400),
        // May others pass this package on (inside a work bundle)? Said by the author, or a known open licence.
        redistribute: raw.redistribute === true || (raw.redistribute !== false && /^(CC0|CC[- ]BY|MIT|Apache|BSD|ISC|Unlicense)/i.test(text(raw.license, 60))),
        requires: (Array.isArray(raw.requires) ? raw.requires : []).filter(r => PACKAGE.test(r?.id ?? "") && r.id !== id).slice(0, 20).map(r => ({ id: r.id, version: VERSION.test(r.version ?? "") ? r.version : null })),
        characters: list("characters", c => ({ file: file(c.file, "character"), ...characterFacts(docs.get(c.file)) })),
        motions: list("motions", m => ({ file: file(m.file, "motion"), loop: m.loop !== false })),
        scenes: list("scenes", s => ({ file: file(s.file, "scene"), ...sceneFacts(docs.get(s.file)), cinematic: s.cinematic === "office" ? "office" : null, character: ref(s.character), home: ITEM.test(s.home ?? "") ? s.home : null,
            camera: ITEM.test(s.camera ?? "") ? s.camera : null,
            // A room made in Kei Studio from numbers (it can be made again at another size): those numbers.
            room: s.room && typeof s.room === "object" ? { shape: s.room.shape === "L" ? "L" : "rect", width: num(s.room.width, 2, 12), depth: num(s.room.depth, 2, 12), height: num(s.room.height, 2.2, 5), windows: num(s.room.windows, 0, 4),
                floor: /^#[0-9a-f]{6}$/i.test(s.room.floor ?? "") ? s.room.floor : null, wall: /^#[0-9a-f]{6}$/i.test(s.room.wall ?? "") ? s.room.wall : null } : null, look: ref(s.look) ?? (["universal.standard", "universal.toon", "generic.standard", "generic.toon"].includes(s.look) ? s.look.replace("generic.", "universal.") : /^external:[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/.test(s.look ?? "") ? s.look : null), idle: motionRef(s.idle) })),
        props: list("props", p => ({ file: file(p.file, "prop") })),
        // Things worn on a bone of the VRM humanoid, in its own axes (the same for every character).
        wearables: list("wearables", w => ({ file: file(w.file, "prop"), attach: ["head-top", "eyes", "hip-left", "hip-right", "back"].includes(w.attach) ? w.attach : null, bone: BONES.includes(w.bone) ? w.bone : "head", offset: vec(w.offset, 1), rotation: vec(w.rotation, 360),
            scale: num(w.scale, 0.05, 20) ?? 1, slot: TYPE.test(w.slot ?? "") ? w.slot : null })),
        performances: list("performances", p => ({ scene: ref(p.scene), ...step(p), cinematic: /^office\.[a-z-]{1,32}$/.test(p.cinematic ?? "") ? p.cinematic : null,
            // A sequence: steps played one after another; moves are the motions for getting from one place to the next.
            steps: (Array.isArray(p.steps) ? p.steps : []).slice(0, 24).map(x => ({ ...step(x), seconds: num(x?.seconds, 0.5, 600), via: (Array.isArray(x?.via) ? x.via : []).filter(n => ITEM.test(n)).slice(0, 8) })),
            moves: Object.fromEntries(["walk", "standUp", "sitDown"].filter(k => ref(p.moves?.[k])).map(k => [k, p.moves[k]])),
            loop: p.loop === true })),
        // Looks (docs/sdk/RENDER.md): numbers, creators' post passes and material shaders as .glsl files.
        looks: list("looks", l => {
            const glsl = name => { const f = file(name); if (!f.endsWith(".glsl")) throw fail("content_invalid_manifest", "shaders must be .glsl files"); return f; };
            const n = (v, a, b) => num(v, a, b);
            return { base: l.base === "toon" ? "toon" : "standard", exposure: n(l.exposure, 0.1, 4), environment: n(l.environment, 0, 3), outline: n(l.outline, 0, 2), shadows: l.shadows !== false,
                background: /^#[0-9a-fA-F]{6}$/.test(l.background ?? "") ? l.background : null,
                sun: l.sun && typeof l.sun === "object" ? { intensity: n(l.sun.intensity, 0, 4), warmth: n(l.sun.warmth, -1, 1), angle: n(l.sun.angle, -180, 180) } : null,
                lamps: l.lamps && typeof l.lamps === "object" ? { intensity: n(l.lamps.intensity, 0, 4) } : null,
                grade: l.grade && typeof l.grade === "object" ? { contrast: n(l.grade.contrast, 0.5, 1.8), saturation: n(l.grade.saturation, 0, 2), warmth: n(l.grade.warmth, -1, 1), vignette: n(l.grade.vignette, 0, 1) } : null,
                bloom: l.bloom && typeof l.bloom === "object" ? { strength: n(l.bloom.strength, 0, 2), threshold: n(l.bloom.threshold, 0, 4) } : null,
                post: l.post ? glsl(l.post) : null, uniforms: uniforms(l.uniforms),
                passes: (Array.isArray(l.passes) ? l.passes : []).slice(0, 6).map(p => ({ post: glsl(p?.post), uniforms: uniforms(p?.uniforms) })),
                materials: (Array.isArray(l.materials) ? l.materials : []).slice(0, 16).map(m => ({ match: typeof m?.match === "string" ? m.match.slice(0, 100) : ".*",
                    target: ["scene", "character", "all"].includes(m?.target) ? m.target : "scene", kind: ["tweak", "toon", "glsl"].includes(m?.kind) ? m.kind : "tweak",
                    roughness: n(m?.roughness, 0, 1), metalness: n(m?.metalness, 0, 1), emissive: n(m?.emissive, 0, 20), opacity: n(m?.opacity, 0, 1),
                    tint: /^#[0-9a-fA-F]{6}$/.test(m?.tint ?? "") ? m.tint : null, fragment: m?.fragment ? glsl(m.fragment) : null, vertex: m?.vertex ? glsl(m.vertex) : null, uniforms: uniforms(m?.uniforms) })) };
        }),
        bindings: suggested(raw.bindings),
        // Format 3 (made by Kei Studio's "パッケージにする"): works to take into one's own, the fits of its characters, and
        // what the package needs to be drawn as it was checked.
        works: raw.format === 3 ? list("works", w => {
            let work;
            try { work = W.importWork(JSON.stringify({ ...(w.work ?? {}), kind: "kei-work", format: 1 })); } catch { throw fail("content_invalid_manifest", `works ${w.id}: not a work`); }
            delete work.id; delete work.fit; delete work.requires;
            return { work, description: text(w.description, 200) };
        }) : [],
        fits: raw.format === 3 ? Object.fromEntries(Object.entries(raw.fits && typeof raw.fits === "object" ? raw.fits : {}).filter(([k, v]) => (k === "kei" || ref(k)) && v && typeof v === "object" && JSON.stringify(v).length < 20000).slice(0, 20)) : {},
        runtime: raw.format === 3 ? Object.fromEntries(Object.keys(RUNTIME).filter(k => Number.isInteger(raw.runtime?.[k])).map(k => [k, raw.runtime[k]])) : {},
        built: raw.format === 3 && raw.built && typeof raw.built === "object" ? { by: text(raw.built.by, 40), at: text(raw.built.at, 40), ok: raw.built.ok === true } : null,
    };
    for (const name of Array.isArray(raw.files) ? raw.files.slice(0, 200) : []) file(name);   // extra files (textures for looks…)
    const total = [...files.values()].reduce((a, b) => a + b, 0);
    if (total > MAX_TOTAL) throw fail("content_too_large", "package over 512 MB");
    out.files = [...files.keys()];
    return out;
}
const TYPE = /^[a-z][a-z0-9-]{0,31}$/;
const BONES = ["hips", "spine", "chest", "upperChest", "neck", "head", "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand", "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand", "leftUpperLeg", "leftLowerLeg", "leftFoot", "rightUpperLeg", "rightLowerLeg", "rightFoot"];
// What a scene offers, read from its glTF JSON at install time, so compatibility is known before anything is drawn.
function sceneFacts(doc) {
    const nodes = Array.isArray(doc?.nodes) ? doc.nodes.slice(0, 5000) : [];
    const name = n => typeof n?.name === "string" ? n.name.slice(0, 80) : "";
    const anchors = [], cameras = [], objects = [];
    for (const n of nodes) {
        const a = /^anchor\.([a-z][a-z0-9-]{0,31})\.([a-z0-9][a-z0-9_-]{0,47})$/i.exec(name(n)) ?? (/^spot\.([a-z0-9][a-z0-9_-]{0,47})$/i.exec(name(n)) && [0, "stand"]);
        if (a) anchors.push({ name: name(n), type: a[1].toLowerCase() });
        if (n.camera !== undefined) cameras.push(name(n));
        const label = typeof n.extras?.kei_object === "string" ? n.extras.kei_object : name(n).startsWith("object.") ? name(n).slice(7) : null;
        if (label) objects.push({ name: name(n), label: text(label, 40), role: TYPE.test(n.extras?.kei_role ?? "") ? n.extras.kei_role : null });
    }
    return { anchors: anchors.slice(0, 200), cameras: cameras.slice(0, 100), objects: objects.slice(0, 200) };
}
// What a character can do, from its VRM: version (live HAST-SEC motion needs VRM 1.0) and its expressions.
function characterFacts(doc) {
    const v1 = doc?.extensions?.VRMC_vrm, v0 = doc?.extensions?.VRM;
    // Only expressions that move something: exporters often list every standard name, empty.
    const moves = e => [e?.morphTargetBinds, e?.materialColorBinds, e?.textureTransformBinds, e?.binds, e?.materialValues].some(b => Array.isArray(b) && b.length);
    const expressions = v1 ? [...Object.entries(v1.expressions?.preset ?? {}), ...Object.entries(v1.expressions?.custom ?? {})].filter(([, e]) => moves(e)).map(([n]) => n)
        : (v0?.blendShapeMaster?.blendShapeGroups ?? []).filter(moves).map(g => String(g.presetName && g.presetName !== "unknown" ? g.presetName : g.name || "")).filter(Boolean);
    return { vrm: v1 ? 1 : 0, expressions: expressions.map(e => text(e, 32)).slice(0, 100) };
}
function vec(v, limit) { return Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(x) && Math.abs(x) <= limit) ? v : [0, 0, 0]; }
// One performance, or one step of a sequence: where, which camera, which motion, what is held and worn, how she talks.
function step(p) {
    p = p && typeof p === "object" ? p : {};
    const motionRef = m => (typeof m === "string" ? ref(m) : m && typeof m === "object" ? Object.fromEntries(["start", "loop", "end"].filter(k => ref(m[k])).map(k => [k, m[k]])) : null);
    return { spot: ITEM.test(p.spot ?? "") ? p.spot : null,
        anchor: p.anchor && typeof p.anchor === "object" && TYPE.test(p.anchor.type ?? "") ? { type: p.anchor.type, name: ITEM.test(p.anchor.name ?? "") ? p.anchor.name : null } : null,
        camera: ["auto", "track"].includes(p.camera) ? p.camera : ITEM.test(p.camera ?? "") ? p.camera : null,
        motion: motionRef(p.motion), expression: /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(p.expression ?? "") ? p.expression : null,
        gesture: ["nod", "tilt", "shake"].includes(p.gesture) ? p.gesture : null,
        hold: (Array.isArray(p.hold) ? p.hold : []).slice(0, 4).filter(h => ref(h?.prop)).map(h => ({ prop: h.prop, hand: h.hand === "right" ? "right" : "left", offset: vec(h.offset, 1), rotation: vec(h.rotation, 360) })),
        wear: (Array.isArray(p.wear) ? p.wear : []).filter(r => ref(r)).slice(0, 8),
        talk: p.talk && typeof p.talk === "object" ? { motion: ref(p.talk.motion), look: p.talk.look === "none" ? "none" : "camera",
            overlay: ["all", "upper", "right-arm", "left-arm", "head", "none"].includes(p.talk.overlay) ? p.talk.overlay : "upper" } : null };
}
function num(v, a, b) { v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : null; }
function uniforms(u) {
    const out = {};
    for (const [k, v] of Object.entries(u && typeof u === "object" ? u : {}).slice(0, 16))
        if (/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/.test(k) && (Number.isFinite(v) || (Array.isArray(v) && v.length >= 2 && v.length <= 4 && v.every(Number.isFinite)))) out[k] = v;
    return out;
}
// Suggested bindings: applied only when the user asks (KeiBindings.adopt).
function suggested(b) {
    const out = { rules: {}, objects: {}, roles: {} };
    for (const [k, v] of Object.entries(b?.roles ?? {}).slice(0, 50)) if (TYPE.test(k) && typeof v === "string" && v.length <= 160) out.roles[k] = v;
    for (const [k, v] of Object.entries(b?.rules ?? {}).slice(0, 50)) if (ACTIVITY.test(k) && (ref(v) || v === "none")) out.rules[k] = v;
    for (const [k, v] of Object.entries(b?.objects ?? {}).slice(0, 50)) if (/^[a-z0-9][a-z0-9.:/_-]{0,160}$/i.test(k) && typeof v === "string" && v.length <= 160) out.objects[k] = v;
    return out;
}

class ContentLibrary {
    // builtins: folders of packages that come with Kei (the official office): always there, read in place, never removed.
    constructor(dir, audit = () => {}, onChange = () => {}, builtins = []) {
        this.onChange = onChange;
        this.builtins = new Map();
        for (const b of builtins) { try { const m = readManifest(b); this.builtins.set(m.id, b); } catch { /* a broken built-in is left out */ } }
        this.watchers = new Map();
        this.revs = new Map();
        this.dir = dir;
        this.audit = audit;
        this.file = path.join(dir, "content.json");
        this.data = { items: [] };          // { id, version, hashes: {file: sha256} }
        this.stamp = null;
        this.cache = new Map();
        this.sync();
    }
    // Kei Desktop and Kei Studio share this folder: what the other app installed or linked is read again here.
    // Returns true when the list changed.
    sync() {
        let text;
        try { text = fs.readFileSync(this.file, "utf8"); } catch { return false; }
        const stamp = crypto.createHash("sha256").update(text).digest("hex");
        if (stamp === this.stamp) return false;
        this.stamp = stamp;
        try {
            const raw = JSON.parse(text);
            this.data.previous = raw.previous && typeof raw.previous === "object" && !Array.isArray(raw.previous) ? raw.previous : {};
            this.data.items = (Array.isArray(raw.items) ? raw.items : []).filter(i => PACKAGE.test(i?.id ?? "") && (i.dev ? typeof i.dev === "string" : fs.existsSync(path.join(path.join(this.dir, i.id), "kei-content.json"))));
        } catch { return false; }
        this.cache.clear();
        for (const [id, w] of this.watchers) if (!this.data.items.some(i => i.id === id && i.dev)) { w.close(); this.watchers.delete(id); }
        for (const i of this.data.items) if (i.dev) this.#watch(i);
        return true;
    }
    // Reports the other app's changes as they happen.
    watchIndex() {
        if (this.indexWatcher) return;
        fs.mkdirSync(this.dir, { recursive: true });
        let timer = null;
        try {
            this.indexWatcher = fs.watch(this.dir, (_e, name) => {
                if (name && name !== "content.json") return;
                clearTimeout(timer);
                timer = setTimeout(() => { if (this.sync()) this.onChange(this.list()); }, 150);
            });
            this.indexWatcher.on("error", () => {});
            this.indexWatcher.unref?.();
        } catch { /* seen on the next start */ }
    }
    #home(id) { if (this.builtins.has(id)) return this.builtins.get(id); const item = this.data.items.find(i => i.id === id); return item?.dev ?? path.join(this.dir, id); }
    #save() {
        fs.mkdirSync(this.dir, { recursive: true });
        const scratch = `${this.file}.${process.pid}.tmp`;
        const text = JSON.stringify(this.data);
        fs.writeFileSync(scratch, text);
        fs.renameSync(scratch, this.file);
        this.stamp = crypto.createHash("sha256").update(text).digest("hex");
    }
    manifest(id) {
        if (!this.cache.has(id)) this.cache.set(id, readManifest(this.#home(id)));
        return this.cache.get(id);
    }
    list() {
        this.sync();
        const installed = new Map(this.data.items.map(i => [i.id, i.version]));
        for (const id of this.builtins.keys()) installed.set(id, this.manifest(id).version);
        const items = [];
        for (const id of this.builtins.keys()) items.push({ ...this.manifest(id), missing: [], builtin: true, rev: 0 });
        for (const item of this.data.items) {
            try {
                const m = this.manifest(item.id);
                const missing = m.requires.filter(r => !installed.has(r.id) || (r.version && newer(r.version, installed.get(r.id)))).map(r => r.id);
                items.push({ ...m, missing, dev: Boolean(item.dev), folder: item.dev ?? undefined, rev: this.revs.get(item.id) ?? 0, previous: this.data.previous?.[item.id]?.version ?? null });
            } catch (error) { items.push({ id: item.id, version: item.version, title: item.id, broken: error.code ?? "content_invalid", detail: error.detail ?? null, dev: Boolean(item.dev), folder: item.dev ?? undefined, rev: this.revs.get(item.id) ?? 0 }); }
        }
        return { items };
    }
    // Checks the folder first; only a valid package replaces what was there.
    async add(source, options = {}) {
        this.sync();
        const stat = await fs.promises.stat(source);
        if (!stat.isDirectory()) throw fail("content_not_folder");
        const m = readManifest(source);
        if (this.builtins.has(m.id)) throw fail("content_exists", `${m.id} comes with Kei`);
        if (this.data.items.some(i => i.id === m.id && i.dev)) throw fail("content_exists", `${m.id} is linked as a working folder; unlink it first`);
        const before = this.data.items.find(i => i.id === m.id);
        // An update goes forward only: an older version never replaces a newer one by accident.
        if (before && !options.allowOlder && newer(before.version, m.version)) throw fail("content_older", `${m.id} ${before.version} is installed; this is ${m.version}`);
        if (!this.data.items.some(i => i.id === m.id) && this.data.items.length >= MAX_PACKAGES) throw fail("content_limit");
        const scratch = path.join(this.dir, `.${m.id}.${process.pid}.tmp`), home = this.#home(m.id);
        fs.rmSync(scratch, { recursive: true, force: true });
        const hashes = {};
        for (const name of ["kei-content.json", ...m.files]) {
            const bytes = await fs.promises.readFile(path.join(source, name));
            hashes[name] = crypto.createHash("sha256").update(bytes).digest("hex");
            await fs.promises.mkdir(path.dirname(path.join(scratch, name)), { recursive: true });
            await fs.promises.writeFile(path.join(scratch, name), bytes);
        }
        readManifest(scratch);   // what was copied is what was checked
        // Another version was installed: it is kept (one), so the update can be taken back (rollback).
        if (before && !before.dev && before.version !== m.version && fs.existsSync(home)) {
            const prev = path.join(this.dir, ".previous", m.id);
            fs.rmSync(prev, { recursive: true, force: true });
            fs.mkdirSync(path.dirname(prev), { recursive: true });
            fs.renameSync(home, prev);
            this.data.previous = { ...(this.data.previous ?? {}), [m.id]: { version: before.version, hashes: before.hashes } };
        }
        fs.rmSync(home, { recursive: true, force: true });
        fs.renameSync(scratch, home);
        this.cache.delete(m.id);
        this.data.items = [...this.data.items.filter(i => i.id !== m.id), { id: m.id, version: m.version, hashes }];
        this.#save();
        this.audit("content.add", { id: m.id, version: m.version, files: m.files.length });
        return this.list();
    }
    // A creator's working folder, read in place and watched: what Blender exports shows at once (docs/sdk/SCENE.md).
    // Only the files its manifest names are read, and never through a link. Removing it forgets it; the folder stays.
    link(source) {
        this.sync();
        const dir = path.resolve(source);
        if (this.builtins.has(readManifest(dir).id)) throw fail("content_exists", "comes with Kei");
        if (!fs.statSync(dir).isDirectory()) throw fail("content_not_folder");
        const m = readManifest(dir);
        const before = this.data.items.find(i => i.id === m.id);
        if (before && before.dev !== dir) throw fail("content_exists", before.dev ? `${m.id} is already linked from another folder` : `${m.id} is installed; remove it first`);
        if (!before) { if (this.data.items.length >= MAX_PACKAGES) throw fail("content_limit"); this.data.items.push({ id: m.id, version: m.version, dev: dir }); }
        this.cache.delete(m.id);
        this.#save();
        this.#watch(this.data.items.find(i => i.id === m.id));
        this.audit("content.link", { id: m.id });
        return this.list();
    }
    #watch(item) {
        if (this.watchers.has(item.id)) return;
        let timer = null;
        try {
            const watcher = fs.watch(item.dev, { recursive: true }, () => {
                clearTimeout(timer);
                timer = setTimeout(() => { this.cache.delete(item.id); this.revs.set(item.id, (this.revs.get(item.id) ?? 0) + 1); this.onChange(this.list()); }, 400);
                timer.unref?.();
            });
            watcher.on("error", () => {});
            watcher.unref?.();
            this.watchers.set(item.id, watcher);
        } catch { /* a folder that cannot be watched is still read; the user refreshes by hand */ }
    }
    // The manifest as its author wrote it (Kei Scene copies a room with its settings).
    rawManifest(id) { this.sync(); return JSON.parse(fs.readFileSync(path.join(this.#home(id), "kei-content.json"), "utf8")); }
    // Writes one file of a working folder (Kei Scene moves a room's places). Never an installed or built-in package:
    // those are someone's published parts. The package must still pass the checks afterwards, else the old file stays.
    writeLinked(id, name, bytes) {
        this.sync();
        const item = this.data.items.find(i => i.id === id && i.dev);
        if (!item) throw fail("content_not_editable", `${id} is not a working folder`);
        if (!this.manifest(id).files.includes(name)) throw fail("content_missing", name);
        const root = path.resolve(item.dev), target = path.resolve(root, name);
        if (!target.startsWith(root + path.sep)) throw fail("content_invalid_file", name);
        const before = fs.readFileSync(target), scratch = `${target}.${process.pid}.tmp`;
        fs.writeFileSync(scratch, bytes);
        fs.renameSync(scratch, target);
        this.cache.delete(id);
        try { readManifest(root); } catch (error) { fs.writeFileSync(target, before); this.cache.delete(id); throw error; }
        this.revs.set(id, (this.revs.get(id) ?? 0) + 1);
        this.audit("content.write", { id, file: name });
        return this.list();
    }
    // ---- distribution (docs/sdk/DISTRIBUTE.md)
    // A package as one zip: the folder's files, or a folder inside it.
    async addZip(file, options = {}) {
        const stat = await fs.promises.stat(file);
        if (stat.size > MAX_TOTAL) throw fail("content_too_large");
        const dir = unpack(readZip(await fs.promises.readFile(file)));
        try { return await this.add(packageRoot(dir), options); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
    async packageZip(id) {
        const m = this.manifest(id);
        const entries = [];
        for (const name of ["kei-content.json", ...m.files]) entries.push({ name: `${m.id}/${name}`, data: await this.#raw(id, name) });
        return writeZip(entries);
    }
    async #raw(id, name) { return name === "kei-content.json" ? fs.promises.readFile(path.join(this.#home(id), name)) : this.read(id, name); }
    // A work and the parts it uses, in one file. Only parts whose authors allow it travel; the others are named.
    async bundle(work, ids) {
        const entries = [{ name: "work.json", data: Buffer.from(JSON.stringify(work, null, 2)) }], included = [], excluded = [];
        for (const id of new Set(ids)) {
            if (this.builtins.has(id)) continue;                                   // everyone has these
            let m;
            try { m = this.manifest(id); } catch { excluded.push({ id, reason: "not_installed" }); continue; }
            if (!m.redistribute) { excluded.push({ id, title: m.title, license: m.license, reason: "license" }); continue; }
            for (const name of ["kei-content.json", ...m.files]) entries.push({ name: `packages/${id}/${name}`, data: await this.#raw(id, name) });
            included.push({ id, version: m.version, title: m.title, license: m.license });
        }
        return { zip: writeZip(entries), included, excluded };
    }
    async openBundle(file) {
        const all = readZip(await fs.promises.readFile(file));
        const workEntry = all.find(e => e.name === "work.json");
        if (!workEntry) throw fail("bundle_invalid", "work.json is missing");
        let work;
        try { work = JSON.parse(workEntry.data.toString("utf8")); } catch { throw fail("bundle_invalid", "work.json is not JSON"); }
        const installed = [], kept = [], failed = [];
        const ids = [...new Set(all.map(e => /^packages\/([^/]+)\//.exec(e.name)?.[1]).filter(Boolean))];
        for (const id of ids) {
            const dir = unpack(all.filter(e => e.name.startsWith(`packages/${id}/`)).map(e => ({ name: e.name.slice(`packages/${id}/`.length), data: e.data })));
            try {
                const m = readManifest(dir), have = this.data.items.find(i => i.id === m.id);
                if (this.builtins.has(m.id) || (have && (have.dev || !newer(m.version, have.version)))) { kept.push({ id: m.id, version: have?.version ?? null }); continue; }
                await this.add(dir);
                installed.push({ id: m.id, version: m.version });
            } catch (error) { failed.push({ id, code: error.code ?? "content_invalid", detail: error.detail ?? null }); }
            finally { fs.rmSync(dir, { recursive: true, force: true }); }
        }
        return { work, installed, kept, failed, list: this.list() };
    }
    close() { for (const w of this.watchers.values()) w.close(); this.watchers.clear(); this.indexWatcher?.close(); this.indexWatcher = null; }
    // Puts the kept version back and keeps the one it replaces (so doing it again goes forward again).
    rollback(id) {
        this.sync();
        const item = this.data.items.find(i => i.id === id && !i.dev), prev = this.data.previous?.[id];
        const home = path.join(this.dir, id), kept = path.join(this.dir, ".previous", id);
        if (!item || !prev || !fs.existsSync(kept)) throw fail("content_no_previous", id);
        const swap = `${home}.${process.pid}.swap`;
        fs.renameSync(home, swap);
        fs.renameSync(kept, home);
        fs.renameSync(swap, kept);
        this.data.previous = { ...this.data.previous, [id]: { version: item.version, hashes: item.hashes } };
        this.data.items = this.data.items.map(i => i.id === id ? { id, version: prev.version, hashes: prev.hashes } : i);
        this.cache.delete(id);
        this.#save();
        this.audit("content.rollback", { id, version: prev.version });
        return this.list();
    }
    remove(id) {
        this.sync();
        if (this.builtins.has(id)) throw fail("content_builtin", "a package that comes with Kei cannot be removed");
        const item = this.data.items.find(i => i.id === id);
        if (!item) throw fail("content_not_found");
        this.data.items = this.data.items.filter(i => i.id !== id);
        this.cache.delete(id);
        this.#save();
        if (item.dev) { this.watchers.get(id)?.close(); this.watchers.delete(id); this.audit("content.unlink", { id }); return this.list(); }
        fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
        fs.rmSync(path.join(this.dir, ".previous", id), { recursive: true, force: true });
        if (this.data.previous?.[id]) { delete this.data.previous[id]; this.#save(); }
        this.audit("content.remove", { id });
        return this.list();
    }
    async read(id, name) {
        this.sync();
        if (this.builtins.has(id)) {
            if (!this.manifest(id).files.includes(name)) throw fail("content_missing_file", name);
            const full = path.join(this.builtins.get(id), name), stat = fs.lstatSync(full, { throwIfNoEntry: false });
            if (!stat?.isFile()) throw fail("content_missing_file", name);
            return fs.promises.readFile(full);
        }
        const item = this.data.items.find(i => i.id === id);
        if (!item) throw fail("content_not_found");
        const m = this.manifest(id);
        if (!m.files.includes(name)) throw fail("content_missing_file", name);
        const full = path.join(this.#home(id), name);
        if (item.dev) {
            const stat = fs.lstatSync(full, { throwIfNoEntry: false });
            if (!stat?.isFile() || stat.size > MAX_FILE) throw fail("content_missing_file", name);
            return fs.promises.readFile(full);
        }
        const bytes = await fs.promises.readFile(full);
        if (crypto.createHash("sha256").update(bytes).digest("hex") !== item.hashes?.[name]) throw fail("content_changed", name);
        return bytes;
    }
}
// Writes entries into a fresh temporary folder (names were checked by readZip).
function unpack(entries) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-unpack-"));
    for (const { name, data } of entries) {
        const target = path.join(dir, name);
        if (!target.startsWith(dir + path.sep)) throw fail("zip_invalid", name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
    }
    return dir;
}
// The folder with kei-content.json: the zip's root, or its only top folder.
function packageRoot(dir) {
    if (fs.existsSync(path.join(dir, "kei-content.json"))) return dir;
    const subs = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory());
    if (subs.length === 1 && fs.existsSync(path.join(dir, subs[0].name, "kei-content.json"))) return path.join(dir, subs[0].name);
    throw fail("content_no_manifest", "kei-content.json is not in the zip");
}
function newer(a, b) { const x = a.split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; }

module.exports = { ContentLibrary, readManifest, checkGlb, RUNTIME };
