"use strict";
// "パッケージにする" (docs/sdk/STUDIO-PACKAGE.md): chosen works of the project as one kei-content package, format 3.
// - checked first (Kei's own check and the layout check); a work with problems is not packed unless forced;
// - the user's own parts the works use (Kei Studio's workshop, me.workshop) are copied in, renamed into the package;
//   other authors' parts are named in `requires` with their versions (they travel separately, by their licences);
// - the fits of the characters used, and what the package needs to be drawn as checked (`runtime`);
// - written to <project>/build/<id>-<version>/ and <id>-<version>.zip, and read back with Kei's own manifest check.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { readManifest, RUNTIME } = require("../main/content-library");
const { writeZip } = require("../main/zip");
const W = require("../renderer/stage/works.js");
const { clone, fail } = require("./docs");

const WORKSHOP = "me.workshop";
const PACKAGE = /^[a-z][a-z0-9-]{0,31}(\.[a-z0-9][a-z0-9-]{0,31}){1,3}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
const KINDS = ["characters", "motions", "scenes", "props", "wearables", "performances", "looks"];
const owner = ref => String(ref ?? "").split("/")[0];
const local = ref => String(ref ?? "").split("/").slice(1).join("/");
const bump = v => { const [a, b, c] = v.split(".").map(Number); return `${a}.${b}.${c + 1}`; };
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

// Every part a work uses, by reference (performances bring their motions, props and wearables).
function refsOf(work, packages) {
    const ix = new Map(packages.filter(p => !p.broken).flatMap(p => KINDS.flatMap(k => (p[k] ?? []).map(x => [x.id, { ...x, kind: k, package: p.id }]))));
    const out = new Map();
    const add = (ref, kind) => { if (typeof ref === "string" && ref.includes("/") && !out.has(ref)) out.set(ref, kind ?? ix.get(ref)?.kind ?? null); };
    add(work.scene, "scenes");
    if (work.character !== "kei") add(work.character, "characters");
    for (const id of work.performances ?? []) {
        add(id, "performances");
        const p = ix.get(id);
        if (!p) continue;
        for (const m of W.motionsOf(p)) add(m, "motions");
        for (const x of W.partsOf(p)) { for (const h of x.hold ?? []) add(h.prop, "props"); for (const r of x.wear ?? []) add(r, "wearables"); }
    }
    for (const r of work.wear ?? []) add(r, "wearables");
    for (const it of work.layout?.items ?? []) add(it?.prop, "props");
    if (typeof work.look === "string" && work.look.includes("/") && !work.look.startsWith("mine/")) add(work.look, "looks");
    // A scene's own idle motion and character come with it.
    const scene = ix.get(work.scene);
    for (const r of [scene?.character, ...(typeof scene?.idle === "string" ? [scene.idle] : scene?.idle && typeof scene.idle === "object" ? Object.values(scene.idle) : [])]) add(r);
    return { refs: out, ix };
}

// Replaces whole strings that are references (and the room prefix of clicked-object keys) everywhere in a value.
function rename(value, map) {
    if (typeof value === "string") {
        if (map.has(value)) return map.get(value);
        const i = value.indexOf(":");
        if (i > 0 && map.has(value.slice(0, i))) return map.get(value.slice(0, i)) + value.slice(i);
        return value;
    }
    if (Array.isArray(value)) return value.map(v => rename(v, map));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [rename(k, map), rename(v, map)]));
    return value;
}

// core: StudioCore (packages, project, validate, content). spec: { works: [id], id?, title?, version?, author?, license?,
// description?, force? }. Returns { id, version, dir, zip, manifest, checks, requires, copied, notes }.
async function buildPackage(core, spec) {
    const ids = Array.isArray(spec.works) ? [...new Set(spec.works.map(String))].slice(0, 50) : [];
    if (!ids.length) throw fail("invalid_request", "works");
    const works = ids.map(id => { const w = core.project.get("work", id)?.data; if (!w) throw fail("not_found", `work ${id}`); return { id, ...clone(w) }; });
    // Checked first.
    const checks = await core.validate({}).then(v => ({ ok: v.works.filter(w => ids.includes(w.id)).every(w => w.ok), works: v.works.filter(w => ids.includes(w.id)).map(w => ({ id: w.id, title: w.title, ok: w.ok, problems: w.problems })) }));
    if (!checks.ok && !spec.force) throw Object.assign(fail("build_blocked", checks.works.flatMap(w => w.problems.map(p => `${w.title}：${p}`)).join("／")), { checks });
    const projectData = core.project.get("project", "kei")?.data ?? {};
    const id = String(spec.id ?? projectData.packageId ?? `me.studio-${core.project.meta.id.replace(/[^a-z0-9]/g, "").slice(0, 8)}`);
    if (!PACKAGE.test(id) || id === WORKSHOP) throw fail("invalid_request", `package id ${id}`);
    const packages = core.packages();
    const installed = packages.find(p => p.id === id)?.version ?? null;
    const built = (() => { try { return fs.readdirSync(path.join(core.project.dir, "build")).map(n => new RegExp(`^${id.replace(/\./g, "\\.")}-(\\d+\\.\\d+\\.\\d+)$`).exec(n)?.[1]).filter(Boolean); } catch { return []; } })();
    let version = VERSION.test(spec.version ?? "") ? spec.version : "1.0.0";
    if (!spec.version) for (const v of [installed, ...built].filter(Boolean)) if (!newer(version, v)) version = bump(v);
    // What the works use: copied from the workshop, or required from their packages.
    const used = new Map();
    for (const w of works) for (const [ref, kind] of refsOf(w, packages).refs) used.set(ref, kind);
    const raw = (() => { try { return core.content.rawManifest(WORKSHOP); } catch { return null; } })();
    const names = new Map(), manifest = { characters: [], motions: [], scenes: [], props: [], wearables: [], performances: [], looks: [] }, files = [], requires = new Map(), notes = [], copied = [];
    const taken = new Set();
    for (const [ref, kind] of used) {
        const pkg = owner(ref), p = packages.find(x => x.id === pkg);
        if (pkg === WORKSHOP) {
            const entry = raw?.[kind]?.find(x => x.id === ref || x.id === local(ref));
            if (!entry || !manifest[kind]) { notes.push(`${ref} は自分のパーツにありません（入れませんでした）`); continue; }
            let name = local(ref).toLowerCase().replace(/[^a-z0-9._-]/g, "-").replace(/^[^a-z0-9]+/, "") || "part", n = 1;
            while (taken.has(name)) name = `${local(ref)}-${++n}`;
            taken.add(name);
            names.set(ref, `${id}/${name}`);
            manifest[kind].push({ ...clone(entry), id: `${id}/${name}` });
            // Parts have a file; performances have none; looks bring their shader files.
            if (typeof entry.file === "string") files.push(entry.file);
            if (kind === "looks") for (const f of [entry.post, ...(entry.passes ?? []).map(x => x?.post), ...(entry.materials ?? []).flatMap(x => [x?.fragment, x?.vertex])]) if (typeof f === "string" && f.endsWith(".glsl")) files.push(f);
            copied.push({ ref, as: `${id}/${name}`, kind });
            if (kind === "characters") notes.push(`キャラクター「${entry.title ?? name}」を入れました。配る前に、VRM のライセンス（再配布してよいか）を確かめてください`);
        } else if (p && !p.builtin) requires.set(pkg, p.version);
        else if (!p) notes.push(`${ref}（${pkg}）は入っていません。受け取る人も入れる必要があります`);
    }
    // What the copied parts name inside them (a room's character, its idle motion) is renamed too.
    for (const kind of Object.keys(manifest)) manifest[kind] = manifest[kind].map(e => ({ ...rename(e, names), id: e.id }));
    // The works, with references renamed into the package; one's own look becomes the look it was based on.
    const usedLooks = new Map(core.project.list("look").map(l => [l, core.project.get("look", l).data]));
    const slugs = new Set();
    const packed = works.map(w => {
        const { id: wid, thumb, ...rest } = w;
        let work = rename(rest, names);
        if (typeof work.look === "string" && work.look.startsWith("mine/")) { const base = usedLooks.get(work.look)?.basedOn ?? "universal.standard"; notes.push(`「${w.title}」の自分の見た目は、元の「${base}」で入れました（見た目の調整は Render で書き出せます）`); work.look = base; }
        let slug = String(wid).toLowerCase().replace(/^work-/, "").replace(/[^a-z0-9._-]/g, "-").slice(0, 40) || "work", n = 1;
        while (slugs.has(slug)) slug = `${slug}-${++n}`;
        slugs.add(slug);
        return { id: `${id}/${slug}`, title: String(w.title ?? "作品").slice(0, 60), work };
    });
    const fits = {};
    for (const w of packed) { const c = w.work.character; const from = [...names].find(([, v]) => v === c)?.[0] ?? c; const f = core.project.get("fit", from)?.data; if (f) fits[c] = clone(f); }
    const usesLayout = packed.some(w => w.work.layout && Object.keys(w.work.layout).length);
    const doc = {
        kind: "kei-content", format: 3, id, version,
        title: String(spec.title ?? packed[0].title).slice(0, 60), author: String(spec.author ?? "").slice(0, 60), license: String(spec.license ?? "").slice(0, 60),
        description: String(spec.description ?? "").slice(0, 400),
        requires: [...requires].map(([rid, v]) => ({ id: rid, version: v })),
        ...Object.fromEntries(Object.entries(manifest).filter(([, list]) => list.length)),
        works: packed, fits,
        runtime: { universal: RUNTIME.universal, ...(usesLayout ? { layout: RUNTIME.layout } : {}) },
        built: { by: "Kei Studio", at: new Date(core.now()).toISOString(), ok: checks.ok },
    };
    // Written, then read back the way Kei reads a package.
    const root = path.join(core.project.dir, "build"), dir = path.join(root, `${id}-${version}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    for (const f of new Set(files)) {
        const target = path.join(dir, f);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, await core.content.read(WORKSHOP, f));
    }
    fs.writeFileSync(path.join(dir, "kei-content.json"), JSON.stringify(doc, null, 2) + "\n");
    let checked;
    try { checked = readManifest(dir); } catch (error) { fs.rmSync(dir, { recursive: true, force: true }); throw Object.assign(fail("build_invalid", error.detail ?? error.message), { cause: error }); }
    const entries = [];
    for (const name of ["kei-content.json", ...checked.files]) entries.push({ name: `${id}/${name}`, data: fs.readFileSync(path.join(dir, name)) });
    const zip = path.join(root, `${id}-${version}.zip`);
    fs.writeFileSync(zip, writeZip(entries));
    const sha256 = crypto.createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
    // Plugins of one's own the works name (page:<id>/…, plugin:<id>:…): their builds travel beside this package.
    const named = new Set();
    for (const w of packed) for (const v of [...Object.keys(w.work.bindings?.rules ?? {}), ...Object.values(w.work.bindings?.objects ?? {}), ...Object.values(w.work.bindings?.roles ?? {}), ...(w.work.layout?.items ?? []).map(i => i?.action)])
        for (const m of String(v ?? "").matchAll(/(?:page:|plugin:)([a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+)[/:]/g)) if (!m[1].startsWith("kei.")) named.add(m[1]);
    const pluginBuilds = path.join(core.project.dir, "build", "plugins");
    const companionPlugins = [...named].map(pid => {
        const zips = (() => { try { return fs.readdirSync(pluginBuilds); } catch { return []; } })().filter(f => f.startsWith(`${pid}-`) && f.endsWith(".zip")).sort((a, b) => fs.statSync(path.join(pluginBuilds, b)).mtimeMs - fs.statSync(path.join(pluginBuilds, a)).mtimeMs);
        if (!zips.length) { notes.push(`作品が使うプラグイン「${pid}」のビルドがありません（plugin_build で作り、一緒に渡してください）`); return { id: pid, version: null, zip: null }; }
        notes.push(`作品はプラグイン「${pid}」を使います。${zips[0]} も一緒に渡してください（Kei の「プラグイン」から入れます）`);
        return { id: pid, version: /-(\d+\.\d+\.\d+[^/]*)\.zip$/.exec(zips[0])?.[1] ?? null, zip: path.join(pluginBuilds, zips[0]) };
    });
    return { id, version, dir, zip, sha256, title: doc.title, ...(companionPlugins.length ? { companionPlugins } : {}), works: packed.map(w => ({ id: w.id, title: w.title })), checks, requires: doc.requires, copied, notes, installed };
}

// The packages built for this project (newest first).
function listBuilds(projectDir) {
    const root = path.join(projectDir, "build");
    let names = [];
    try { names = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; }
    return names.map(n => { try { const m = JSON.parse(fs.readFileSync(path.join(root, n, "kei-content.json"), "utf8")); return { id: m.id, version: m.version, title: m.title, dir: path.join(root, n), zip: path.join(root, `${n}.zip`), works: (m.works ?? []).map(w => w.title), at: m.built?.at ?? null, ok: m.built?.ok ?? null }; } catch { return null; } })
        .filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

module.exports = { buildPackage, listBuilds, refsOf, rename, WORKSHOP };
