"use strict";
// The creator's tools (docs/sdk/STUDIO-AGENT.md "全工程"): what an agent — or a person — needs to make a work from
// beginning to end: one's own parts (listed, described, replaced, removed), keyframed motions with faces, a character's
// fit, performances, the words Kei's bindings use (plugins included), a work's bindings, looks with shaders, motions
// from a video, and showing a work in Kei. Registered on the core by registerCreator(core); each core method is
// listed in methods(). What touches files outside the project or Kei itself goes through the Command Bus with a risk,
// so an agent's request waits for a person (or the run's permission), and can be undone.
const fs = require("node:fs");
const path = require("node:path");
const { Workshop } = require("../main/workshop");
const { Mocap } = require("../main/mocap");
const { CharacterAssets } = require("../main/character-assets");
const { PROJECT, clone, fail } = require("./docs");
const { PARENT } = require("./vrma");
const F = require("../renderer/stage/fit.js");

const APP = path.resolve(__dirname, "..");
const ROOT = path.resolve(APP, "../..");
const OWN = "me.workshop/";
const own = id => typeof id === "string" && id.startsWith(OWN);
const needEdit = s => { if (!s.scopes.has("edit")) throw fail("forbidden", "edit"); };

// [rx, ry, rz] in degrees (XYZ order, as three.js) → a unit quaternion [x, y, z, w].
function quatFromDeg(deg) {
    const [x, y, z] = deg.map(d => (Number(d) || 0) * Math.PI / 360);
    const c1 = Math.cos(x), c2 = Math.cos(y), c3 = Math.cos(z), s1 = Math.sin(x), s2 = Math.sin(y), s3 = Math.sin(z);
    const q = [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
    const n = Math.hypot(...q) || 1;
    return q.map(v => +(v / n).toFixed(6));
}

// A VRM's humanoid at rest from its glTF: each bone's position relative to its parent in the VRMA tree (hips: world),
// in VRM 1.0's axes (a VRM 0.x faces the other way: x and z turn round), and its meshes' shape keys.
function restOf(json) {
    const v1 = json.extensions?.VRMC_vrm, v0 = json.extensions?.VRM;
    const bones = v1 ? Object.fromEntries(Object.entries(v1.humanoid?.humanBones ?? {}).map(([k, v]) => [k, v.node])) : Object.fromEntries((v0?.humanoid?.humanBones ?? []).map(b => [b.bone, b.node]));
    const parentOf = new Map();
    (json.nodes ?? []).forEach((n, i) => (n.children ?? []).forEach(c => parentOf.set(c, i)));
    const world = i => { let p = [0, 0, 0]; for (let n = i; n !== undefined; n = parentOf.get(n)) { const t = json.nodes[n]?.translation ?? [0, 0, 0]; p = p.map((v, k) => v + t[k]); } return v1 ? p : [-p[0], p[1], -p[2]]; };
    const at = Object.fromEntries(Object.entries(bones).filter(([, n]) => Number.isInteger(n)).map(([b, n]) => [b, world(n)]));
    const rest = {};
    for (const [b, p] of Object.entries(at)) {
        if (b === "hips") { rest.hips = p.map(v => +v.toFixed(5)); continue; }
        if (!PARENT[b]) continue;
        const parent = PARENT[b].find(x => at[x]) ?? "hips";
        if (!at[parent]) continue;
        rest[b] = p.map((v, k) => +(v - at[parent][k]).toFixed(5));
    }
    const morphs = new Set();
    for (const m of json.meshes ?? []) for (const n of [...(m.extras?.targetNames ?? []), ...(m.primitives ?? []).flatMap(pr => pr.extras?.targetNames ?? [])]) if (typeof n === "string") morphs.add(n);
    return { rest, morphTargets: [...morphs].slice(0, 120) };
}

// Plugins installed in Kei's host (data/kei-host/plugins/*/metadata.yaml, or manifest.json): their pages a click can
// open. Only the few lines that matter are read from the YAML.
function scanPlugins(profile) {
    const dir = path.join(profile, "kei-host", "plugins");
    let state = {};
    try { state = JSON.parse(fs.readFileSync(path.join(profile, "kei-host", "state.json"), "utf8")); } catch { /* none */ }
    const out = [];
    for (const name of (() => { try { return fs.readdirSync(dir); } catch { return []; } })()) {
        let meta = null;
        try { meta = JSON.parse(fs.readFileSync(path.join(dir, name, "manifest.json"), "utf8")); } catch { /* try YAML */ }
        if (!meta) {
            let text = ""; try { text = fs.readFileSync(path.join(dir, name, "metadata.yaml"), "utf8"); } catch { continue; }
            const unq = v => v.trim().replace(/^["']|["']$/g, "");
            const top = key => { const m = new RegExp(`^${key}:\\s*(.+?)\\s*$`, "m").exec(text); return m ? unq(m[1]) : null; };
            // entries: a list of "- id: …" items with indented "title:", "slot:", "page:" lines; it ends at the next top-level key.
            const entries = [];
            let inEntries = false, item = null;
            for (const line of text.split(/\r?\n/)) {
                if (/^entries:\s*$/.test(line)) { inEntries = true; continue; }
                if (!inEntries) continue;
                if (/^\S/.test(line)) break;
                let m = /^\s*-\s+id:\s*(.+?)\s*$/.exec(line);
                if (m) { item = { id: unq(m[1]) }; entries.push(item); continue; }
                m = /^\s+(title|slot|page):\s*(.+?)\s*$/.exec(line);
                if (m && item) item[m[1]] = unq(m[2]);
            }
            meta = { id: top("id"), name: top("name"), entries };
        }
        const id = meta.id ?? name;
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) continue;
        const enabled = state[id]?.enabled !== false;
        for (const e of meta.entries ?? []) if (e?.id && e.page && (!e.slot || e.slot === "extensions")) out.push({ pluginId: id, id: e.id, title: e.title ?? e.id, action: `page:${id}/${e.id}`, enabled });
        // What its background pages say it is doing (kei:stage activity): a work binds plugin:<id>:<activity>.
        for (const e of meta.entries ?? []) if (e?.slot === "background" && typeof e.page === "string") {
            let html = ""; try { html = fs.readFileSync(path.join(dir, name, e.page), "utf8"); } catch { continue; }
            for (const m of html.matchAll(/activity\s*:\s*["']([a-z][a-z0-9._-]{0,63})["']/g)) out.push({ pluginId: id, activity: m[1], rule: `plugin:${id}:${m[1]}`, enabled, background: true });
        }
    }
    return out;
}

function registerCreator(core) {
    const shop = () => { if (!core.paths.workshop || !core.content) throw fail("workshop_missing"); return new Workshop(core.paths.workshop, core.content); };
    const profile = () => core.paths.profile ?? path.dirname(core.paths.workshop ?? path.join(ROOT, "data", "studio"));
    const inboxFile = file => { const dir = path.join(core.project.dir, "inbox"), full = path.resolve(dir, String(file ?? "")); if (!full.startsWith(dir + path.sep) || !fs.existsSync(full)) throw fail("not_found", `inbox/${file}`); return full; };
    const kindOf = id => { const d = shop().detailed(); return Object.keys(d).find(k => Array.isArray(d[k]) && d[k].some?.(x => x?.id === id)) ?? null; };
    const mocap = () => new Mocap({ root: ROOT, dir: core.paths.workshop, settings: () => core.studioSettings() });
    const characterBytes = async ref => {
        if (ref === "kei") return Buffer.from(await new CharacterAssets(path.join(APP, "renderer", "character", "character-art")).read("vrm"));
        for (const p of core.packages()) { const c = (p.characters ?? []).find(x => x.id === ref); if (c) return Buffer.from(await core.content.read(p.id, c.file)); }
        throw fail("content_missing", `character ${ref}`);
    };

    // ---- commands (with a risk) and their effects on one's own parts
    core.bus.register("workshop.replace", { risk: "source", scope: "edit", async run(a, tx) {
        if (!own(a.id) || !kindOf(a.id)) throw fail("not_own_part", "only one's own parts (me.workshop/…) can be replaced");
        inboxFile(a.file);
        await tx.effect("workshop", { replace: a.id, file: a.file });
    } });
    core.bus.register("workshop.remove", { risk: "destructive", scope: "edit", async run(a, tx) {
        const kind = kindOf(a.id);
        if (!own(a.id) || !kind || ["performances", "looks"].includes(kind)) throw fail("not_own_part", "a part of one's own (me.workshop/…) with a file");
        await tx.effect("workshop", { remove: a.id });
    } });
    core.bus.register("workshop.performance.delete", { risk: "destructive", scope: "edit", async run(a, tx) {
        if (!own(a.id) || kindOf(a.id) !== "performances") throw fail("not_found", a.id);
        await tx.effect("workshop", { removePerformance: a.id });
    } });
    core.bus.effect("workshop", async desc => {
        const ws = shop(), b64 = b => Buffer.from(b).toString("base64");
        if (desc.replace) {
            const full = inboxFile(desc.file);
            const { before } = ws.replaceBytes(desc.replace, fs.readFileSync(full));
            fs.rmSync(full, { force: true });
            return { restoreBytes: desc.replace, bytes: b64(before.bytes), entry: before.entry, __result: { replaced: desc.replace } };
        }
        if (desc.restoreBytes) { const { before } = ws.replaceBytes(desc.restoreBytes, Buffer.from(desc.bytes, "base64"), desc.entry); return { restoreBytes: desc.restoreBytes, bytes: b64(before.bytes), entry: before.entry }; }
        if (desc.remove) {
            const d = ws.detailed(), kind = Object.keys(d).find(k => Array.isArray(d[k]) && d[k].some?.(x => x?.id === desc.remove));
            const entry = d[kind]?.find(x => x.id === desc.remove);
            if (!entry) throw fail("not_found", desc.remove);
            const bytes = fs.readFileSync(path.join(ws.dir, entry.file));
            ws.remove(desc.remove);
            return { putBack: kind, entry, bytes: b64(bytes), __result: { removed: desc.remove } };
        }
        if (desc.putBack) { ws.putBack(desc.putBack, desc.entry, Buffer.from(desc.bytes, "base64")); return { remove: desc.entry.id }; }
        if (desc.removePerformance) { const { entry } = ws.removePerformance(desc.removePerformance); return { savePerformance: entry, __result: { removed: desc.removePerformance } }; }
        if (desc.savePerformance) { ws.savePerformance(desc.savePerformance); return { removePerformance: desc.savePerformance.id }; }
        return { noop: true };
    });
    // A motion from a video (MediaPipe → Blender's VRM Add-on → VRMA), into one's own parts.
    core.bus.register("mocap.make", { risk: "exec", scope: "edit", async run(a, tx) {
        if (typeof a.video !== "string" || !path.isAbsolute(a.video) || !fs.existsSync(a.video)) throw fail("video_missing", "an existing video file (full path)");
        await tx.effect("mocap", { make: { video: a.video, character: String(a.character ?? "kei"), title: String(a.title ?? path.basename(a.video, path.extname(a.video))).slice(0, 60), start: a.start, end: a.end, loop: Boolean(a.loop) } });
    } });
    core.bus.effect("mocap", async desc => {
        if (desc.drop) { try { shop().remove(desc.drop); } catch { /* already gone */ } return { noop: true }; }
        if (!desc.make) return { noop: true };
        const job = desc.make;
        const { bytes, frames } = await mocap().make({ video: job.video, character: await characterBytes(job.character), start: job.start, end: job.end }, () => {});
        const ws = shop(), { part } = ws.addBytes("motions", bytes, job.title, ".vrma");
        ws.update(part.id, { loop: job.loop });
        return { drop: part.id, __result: { motion: part.id, title: part.title, frames } };
    });
    // Showing a work in Kei Desktop (it becomes the active work there).
    core.bus.register("work.activate", { risk: "deploy", scope: "edit", async run(a, tx) {
        if (!tx.get("work", String(a.work ?? ""))) throw fail("not_found", `work ${a.work}`);
        const p = tx.get(PROJECT.kind, PROJECT.id) ?? {};
        tx.set(PROJECT.kind, PROJECT.id, { ...p, active: String(a.work) });
    } });

    // ---- the words bindings use: activities, functions (Kei's and the installed plugins' pages), roles, places, faces, bones
    function vocabularyList() {
        const offers = core.kei?.get("offers") ?? null;
        const base = require("./mcp").vocabulary(offers);
        const seen = new Map((offers?.pages ?? []).filter(p => p?.pluginId && p?.id).map(p => [`page:${p.pluginId}/${p.id}`, { pluginId: p.pluginId, id: p.id, title: p.title ?? p.id, action: `page:${p.pluginId}/${p.id}`, enabled: true, offered: true }]));
        for (const p of scanPlugins(profile())) if (p.action && !seen.has(p.action)) seen.set(p.action, { ...p, offered: false });
        const found = scanPlugins(profile());
        const pluginActivities = [...new Set(found.filter(p => p.rule && p.enabled).map(p => p.rule))];
        const plugins = [...seen.values()].filter(p => p.action);
        return { ...base, activities: [...new Set([...base.activities, ...pluginActivities])], pluginActivities, functions: [...new Set([...base.functions, ...plugins.filter(p => p.enabled).map(p => p.action)])], plugins,
            faces: F.FACES, faceNames: F.FACE_NAMES, bones: ["hips", ...Object.keys(PARENT)],
            note: "plugins: pages a click can open (objects/roles → action). offered: Kei Desktop has said it can open it now; otherwise it was found installed." };
    }

    // ---- core methods
    const methods = {
        "workshop.list": () => shop().detailed(),
        // Details of one's own part, written at once (titles, a room's home/camera/look/idle, how a thing is worn, loops).
        "workshop.update": (s, p = {}) => {
            needEdit(s);
            if (!own(p.id)) throw fail("not_own_part", "me.workshop/… only");
            shop().update(String(p.id), p.patch && typeof p.patch === "object" ? p.patch : {});
            return { part: shop().detailed()[kindOf(p.id)]?.find(x => x.id === p.id) ?? null };
        },
        "workshop.replace": (s, p = {}) => core.bus.apply(s, [{ type: "workshop.replace", args: { id: String(p.id ?? ""), file: String(p.file ?? "") } }], { label: `自分のパーツ「${p.id}」を差し替える` }),
        "workshop.remove": (s, p = {}) => core.bus.apply(s, [{ type: "workshop.remove", args: { id: String(p.id ?? "") } }], { label: `自分のパーツ「${p.id}」を消す` }),
        // A keyframed clip with faces. bonesDeg (XYZ degrees) may stand for quaternions; hipsOffset is from the rest.
        "clip.create": async (s, p = {}) => {
            needEdit(s);
            const character = typeof p.character === "string" ? p.character : "kei";
            const rest = p.rest && Array.isArray(p.rest.hips) ? p.rest : (await core.describeCharacter({ ref: character })).rest;
            if (!Array.isArray(rest?.hips)) throw fail("clip_no_rest", `${character} has no hips`);
            const keys = (Array.isArray(p.keys) ? p.keys : []).slice(0, 2000).map((k, i) => {
                if (!Number.isFinite(k?.t) || k.t < 0) throw fail("invalid_request", `keys[${i}].t`);
                const bones = {};
                for (const [b, q] of Object.entries(k.bones ?? {})) if (Array.isArray(q) && q.length === 4 && q.every(Number.isFinite)) { const n = Math.hypot(...q) || 1; bones[b] = q.map(v => v / n); }
                for (const [b, d] of Object.entries(k.bonesDeg ?? {})) if (Array.isArray(d) && d.length === 3 && d.every(Number.isFinite)) bones[b] = quatFromDeg(d);
                const hips = Array.isArray(k.hips) && k.hips.length === 3 ? k.hips : Array.isArray(k.hipsOffset) && k.hipsOffset.length === 3 ? rest.hips.map((v, j) => +(v + Number(k.hipsOffset[j] || 0)).toFixed(5)) : undefined;
                const expressions = Object.fromEntries(Object.entries(k.expressions ?? {}).filter(([n, w]) => /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(n) && Number.isFinite(w)).map(([n, w]) => [n, Math.min(1, Math.max(0, w))]));
                return { t: +k.t, bones, ...(hips ? { hips } : {}), ...(Object.keys(expressions).length ? { expressions } : {}) };
            });
            if (!keys.length) throw fail("clip_empty", "keys");
            const id = /^clip-[a-z0-9-]{1,40}$/.test(p.id ?? "") ? p.id : `clip-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
            const data = { title: String(p.title ?? "動き").slice(0, 60), fps: Math.min(60, Math.max(1, Number(p.fps) || 30)), loop: Boolean(p.loop),
                length: Math.max(Number(p.length) || 0, keys.at(-1).t), character, rest, keys: keys.sort((a, b) => a.t - b.t) };
            const r = await core.bus.apply(s, [{ type: "entity.put", args: { kind: "clip", id, data } }], { label: `動き「${data.title}」を作る` });
            const out = { ...r, clip: id, keys: keys.length, length: data.length };
            if (p.exportMotion && r.status === "applied") out.export = await core.exportClip(s, { id, loop: data.loop });
            return out;
        },
        // A character's fit (the same file Kei uses): faces, own expressions, body, hands, worn and held things, springs, look.
        "fit.set": async (s, p = {}) => {
            needEdit(s);
            const character = String(p.character ?? "kei");
            if (character !== "kei" && !core.packages().some(x => (x.characters ?? []).some(c => c.id === character))) throw fail("content_missing", `character ${character}`);
            const before = core.project.get("fit", character)?.data ?? null;
            const patch = p.fit && typeof p.fit === "object" ? p.fit : {};
            const was = F.clean(before ?? {});
            const next = p.replace ? F.clean(patch) : F.clean({ ...was, ...patch, faces: { ...was.faces, ...(patch.faces ?? {}) }, expressions: { ...was.expressions, ...(patch.expressions ?? {}) } });
            const r = await core.bus.apply(s, [{ type: "entity.put", args: { kind: "fit", id: character, data: next } }], { label: `「${character === "kei" ? "ケイ" : character}」の合わせ込みを変える` });
            return { ...r, fit: next };
        },
        // A performance of one's own (written into me.workshop at once; Kei checks it as any package).
        "performance.save": (s, p = {}) => {
            needEdit(s);
            const perf = p.performance && typeof p.performance === "object" ? p.performance : p;
            const { performance, before } = shop().savePerformance(perf);
            const listed = core.packages().find(x => x.id === "me.workshop")?.performances?.find(x => x.id === performance.id) ?? null;
            return { performance: performance.id, replaced: Boolean(before), checked: listed };
        },
        "performance.delete": (s, p = {}) => core.bus.apply(s, [{ type: "workshop.performance.delete", args: { id: String(p.id ?? "") } }], { label: `演出「${p.id}」を消す` }),
        "mocap.status": async () => ({ ...(await mocap().status()), vrmAddonFolder: core.studioSettings().vrmAddonFolder ?? null }),
        "mocap.make": (s, p = {}) => core.bus.apply(s, [{ type: "mocap.make", args: { video: p.video, character: p.character, title: p.title, start: p.start, end: p.end, loop: p.loop } }], { label: "動画からモーションを作る" }),
        "vocabulary.list": () => vocabularyList(),
        // A work's bindings and parts in one change: performances, rules, clicked objects, roles, wear, look, time, title…
        "work.bind": async (s, p = {}) => {
            needEdit(s);
            const id = String(p.work ?? ""), w = core.project.get("work", id)?.data;
            if (!w) throw fail("not_found", `work ${id}`);
            const set = {}, unset = [];
            const scene = typeof p.scene === "string" ? p.scene : w.scene;
            for (const k of ["title", "scene", "character", "look"]) if (typeof p[k] === "string" && p[k]) set[k] = k === "title" ? p[k].slice(0, 60) : p[k];
            let perfs = Array.isArray(p.performances) ? p.performances.filter(x => typeof x === "string") : [...(w.performances ?? [])];
            if (Array.isArray(p.addPerformances)) perfs = [...new Set([...perfs, ...p.addPerformances.filter(x => typeof x === "string")])];
            if (Array.isArray(p.removePerformances)) perfs = perfs.filter(x => !p.removePerformances.includes(x));
            if (Array.isArray(p.performances) || Array.isArray(p.addPerformances) || Array.isArray(p.removePerformances)) set.performances = perfs;
            const b = clone(w.bindings ?? { rules: {}, objects: {}, roles: {} });
            const mergeMap = (target, patch, key = k => k) => { for (const [k, v] of Object.entries(patch && typeof patch === "object" ? patch : {})) { const kk = key(k); if (v === null || v === "") delete target[kk]; else if (typeof v === "string") target[kk] = v; } };
            const objectKey = k => /^(object|item)\./.test(k) ? `${scene}:${k}` : k;
            let bound = false;
            if (p.rules) { b.rules ??= {}; mergeMap(b.rules, p.rules); bound = true; }
            if (p.objects) { b.objects ??= {}; mergeMap(b.objects, p.objects, objectKey); bound = true; }
            if (p.roles) { b.roles ??= {}; mergeMap(b.roles, p.roles); bound = true; }
            if (bound) set.bindings = b;
            if (Array.isArray(p.wear)) set.wear = p.wear.filter(x => typeof x === "string").slice(0, 16);
            if (p.resetTime) unset.push("time"); else if (Number.isFinite(p.time)) set.time = Math.min(23.99, Math.max(0, p.time));
            if (!Object.keys(set).length && !unset.length) throw fail("invalid_request", "nothing to change");
            const r = await core.bus.apply(s, [{ type: "entity.update", args: { kind: "work", id, set, unset } }], { label: p.label ?? `作品「${w.title ?? id}」をつなぐ` });
            return { ...r, changed: [...Object.keys(set), ...unset], check: r.status === "applied" ? await core.validate({ work: id }) : null };
        },
        // A look: the project's own (mine/…, numbers over a base look) or one of one's own parts (me.workshop/…, with
        // shader files) to share in packages. work: put it on that work too.
        "look.save": async (s, p = {}) => {
            needEdit(s);
            const scope = p.scope === "workshop" ? "workshop" : "mine";
            const title = String(p.title ?? "自分の見た目").slice(0, 40);
            const slug = String(p.id ?? p.slug ?? "").replace(/^(mine|me\.workshop)\//, "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || Date.now().toString(36);
            let look;
            if (scope === "mine") {
                look = `mine/${slug}`;
                const data = { id: look, title, basedOn: typeof p.basedOn === "string" ? p.basedOn : "universal.standard", tune: p.tune && typeof p.tune === "object" ? clone(p.tune) : {} };
                const r = await core.bus.apply(s, [{ type: "entity.put", args: { kind: "look", id: look, data } }], { label: `見た目「${title}」を保存` });
                if (r.status !== "applied") return { ...r, look };
            } else {
                const spec = p.look && typeof p.look === "object" ? clone(p.look) : {};
                const { look: entry } = shop().saveLook({ ...spec, id: `${OWN}${slug}`, title }, p.shaders);
                look = entry.id;
            }
            const out = { status: "applied", look, scope };
            if (typeof p.work === "string" && p.work) out.work = await core.bus.apply(s, [{ type: "entity.update", args: { kind: "work", id: p.work, set: { look } } }], { label: `作品の見た目を「${title}」に` });
            return out;
        },
        // Showing a work in Kei Desktop: checked first (force: anyway); then Kei's active work.
        "work.activate": async (s, p = {}) => {
            const id = String(p.work ?? "");
            if (!core.project.get("work", id)) throw fail("not_found", `work ${id}`);
            const check = await core.validate({ work: id });
            if (!check.ok && !p.force) throw Object.assign(fail("work_invalid", "the work has problems (validate); force: true shows it anyway"), { check });
            const r = await core.bus.apply(s, [{ type: "work.activate", args: { work: id } }], { label: "作品を Kei に表示する" });
            return { ...r, work: id, check: { ok: check.ok } };
        },
    };
    return { methods, restOf, characterBytes, quatFromDeg, scanPlugins, vocabularyList };
}

module.exports = { registerCreator, quatFromDeg, restOf, scanPlugins };
