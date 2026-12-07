"use strict";
// Kei Studio (docs/sdk/STUDIO.md): shared files with Kei Desktop, its own app entry, and the Render screen.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { JSDOM, VirtualConsole } = require("jsdom");
const { UserStore } = require("../../app/src/main/user-store");
const { ContentLibrary } = require("../../app/src/main/content-library");
const { Workshop } = require("../../app/src/main/workshop");

const APP = path.join(__dirname, "../../app/src");
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const plain = v => JSON.parse(JSON.stringify(v));

test("user store: one file per name, shared by two apps; only the other app's change is reported", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-user-"));
    const seen = [], a = new UserStore(dir, (n, v) => seen.push([n, v])), b = new UserStore(dir);
    assert.equal(a.get("works"), null, "nothing yet");
    assert.throws(() => a.set("../x", 1), /invalid_name/);
    a.watch();
    a.set("works", { active: null, items: [1] });
    await wait(400);
    assert.deepEqual(seen, [], "its own write is not news");
    b.set("looks", [{ id: "mine/1" }]);
    await wait(400);
    assert.deepEqual(seen, [["looks", [{ id: "mine/1" }]]]);
    assert.deepEqual(b.get("works"), { active: null, items: [1] });
    a.close();
});

test("content library: what Studio installs, Kei sees (and is told) without a restart", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")), pack = fs.mkdtempSync(path.join(os.tmpdir(), "kei-pack-"));
    fs.writeFileSync(path.join(pack, "kei-content.json"), JSON.stringify({ kind: "kei-content", format: 1, id: "me.motion", version: "1.0.0", title: "動き", motions: [{ id: "me.motion/wave", title: "手を振る", file: "wave.vrma" }] }));
    const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, extensions: { VRMC_vrm_animation: { specVersion: "1.0" } } }).padEnd(80, " "));
    const head = Buffer.alloc(20); head.write("glTF", 0, "latin1"); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + json.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
    fs.writeFileSync(path.join(pack, "wave.vrma"), Buffer.concat([head, json]));
    const told = [];
    const kei = new ContentLibrary(dir, () => {}, v => told.push(v.items.map(i => i.id)));
    const studio = new ContentLibrary(dir);
    kei.watchIndex();
    assert.deepEqual(kei.list().items, []);
    await studio.add(pack);
    await wait(500);
    assert.deepEqual(told.at(-1), ["me.motion"], "Kei was told");
    assert.deepEqual(kei.list().items.map(i => i.id), ["me.motion"]);
    kei.remove("me.motion");
    assert.deepEqual(studio.list().items, [], "and the other way round");
    kei.close(); studio.close();
});
// Anything left open by a failed test must not keep the run alive.
test.after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref());

test("studio: the real entry starts with a stub Electron and registers only content and Studio calls", () => {
    const out = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, "fixtures/load-studio.cjs"), path.join(APP, "studio/main.js")], { encoding: "utf8" }));
    assert.deepEqual(out.errors, []);
    assert.ok(out.ready);
    assert.ok(["kei:content:read", "kei:user:set", "kei:studio:start-kei", "kei:studio:import-part", "kei:studio:update-part"].every(c => out.handled.includes(c)), out.handled.join());
    assert.ok(!out.handled.some(c => /chat|credentials|plugins|tasks|mcp/.test(c)), "no AI host, keys or plugins: " + out.handled.join());
    assert.equal(out.windows, 1);
});

test("studio: the real entry starts its core as a separate process and the page's saves, undo and redo go through it to Kei's file", () => {
    const calls = [
        ["kei:user:get", "works"],
        ["kei:user:set", "works", { active: null, items: [{ id: "w1", title: "読書" }] }, 1],
        ["kei:user:set", "works", { active: null, items: [{ id: "w1", title: "夜の読書" }] }],
        ["kei:studio:history"], ["kei:studio:undo"], ["kei:studio:redo"], ["kei:studio:proposals"],
    ];
    const r = spawnSync(process.execPath, [path.join(__dirname, "fixtures/load-studio.cjs"), path.join(APP, "studio/main.js")], { encoding: "utf8", timeout: 30000, env: { ...process.env, KEI_FORK: "1", KEI_CALLS: JSON.stringify(calls) } });
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out.errors, []);
    assert.ok(out.corePid && out.corePid !== out.pid, "the core runs in its own process");
    const [get, set1, set2, state, undo, redo, proposals] = out.results;
    assert.deepEqual(get, { ok: true, value: { active: null, items: [] }, version: 1 });
    assert.equal(set1.ok, true); assert.equal(set2.ok, true);
    assert.equal(state.value.undo.label, "作品「夜の読書」を変える");
    assert.equal(undo.value.kind, "undo"); assert.equal(redo.value.kind, "redo");
    assert.deepEqual(proposals, { ok: true, value: [] });
    assert.deepEqual(out.files["works.json"], { active: null, items: [{ id: "w1", title: "夜の読書" }] });
    assert.ok(out.sent.includes("kei:user:changed") && out.sent.includes("kei:studio:history"), out.sent.join());
});

// ---- the screens, on a stub bridge and a stub renderer
const PACKS = [
    { id: "s.room", version: "1.0.0", title: "部屋", author: "S", missing: [], characters: [], motions: [{ id: "s.room/sit", title: "座る", file: "sit.vrma", loop: true }], props: [], looks: [],
      scenes: [{ id: "s.room/room", title: "見本の部屋", file: "room.glb", home: "anchor.stand.home", camera: "camera.wide", idle: null, look: "universal.standard",
          anchors: [{ name: "anchor.seat.chair", type: "seat" }, { name: "anchor.stand.home", type: "stand" }], cameras: ["camera.wide"], objects: [] }],
      performances: [{ id: "s.room/sit", title: "座る", scene: null, anchor: { type: "seat" }, motion: { loop: "s.room/sit" } }], bindings: { rules: {}, objects: {}, roles: {} } },
];
async function studio(tool, { files = {}, packs = [], running = false, setup = null, history = null } = {}) {
    const calls = [], listeners = {}, errors = [], hist = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", e => { if (!/Not implemented|Could not parse CSS/.test(e.message)) errors.push(e); });
    const html = fs.readFileSync(path.join(APP, "studio/index.html"), "utf8").replace(/<script[^>]*><\/script>/g, "").replace(/<link rel="stylesheet"[^>]*>/g, "").replace(/<meta http-equiv[^>]*>/, "");
    const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: `https://studio.test/studio/index.html?tool=${tool}`, virtualConsole });
    const w = dom.window;
    let installed = [...packs];
    const on = name => cb => { (listeners[name] ??= []).push(cb); return () => {}; };
    w.kei = {
        content: {
            list: async () => ({ ok: true, value: { items: installed } }), read: async () => ({ ok: true, value: new Uint8Array([7]) }),
            openBundle: async () => ({ ok: false, canceled: true }), onChanged: on("content"),
            user: { get: async n => ({ ok: true, value: files[n] ?? null }), set: async (n, v) => { calls.push(["set", n, plain(v)]); files[n] = plain(v); return { ok: true }; }, onChanged: on("user") },
        },
        characterAssets: { read: async () => ({ ok: true, value: new Uint8Array([1]) }) },
        studio: {
            open: async t => calls.push(["open", t]), samples: async () => ({ ok: true, value: [{ folder: "s.room", id: "s.room", title: "部屋", scenes: [{ id: "s.room/room", title: "見本の部屋" }], installed: false }] }),
            addSample: async f => { calls.push(["addSample", f]); installed = PACKS; return { ok: true }; }, kei: async () => ({ ok: true, value: { running } }), startKei: async () => calls.push(["startKei"]), help: async () => {},
            // The core's history and proposals (docs/sdk/STUDIO-CORE.md); calls go to `hist`, not `calls`.
            ...(history ? {
                history: { state: async () => ({ ok: true, value: history.state }), undo: async () => (hist.push("undo"), history.undo ?? { ok: true, value: { label: history.state.undo?.label } }),
                    redo: async () => (hist.push("redo"), { ok: true, value: { label: history.state.redo?.label } }), onChanged: on("history"),
                    undoOf: async actor => (hist.push(["undoOf", actor]), { ok: true, value: { label: "作品「読書」を変える" } }), onActivity: on("activity") },
                proposals: { list: async () => ({ ok: true, value: history.proposals ?? [] }), decide: async (id, yes) => (hist.push([yes ? "approve" : "reject", id]), history.proposals = [], { ok: true }), onChanged: on("proposals") },
            } : {}),
        },
    };
    w.prompt = () => { throw new Error("prompt() is not supported."); };
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.requestAnimationFrame = f => setTimeout(f, 0);
    const stage = { looks: [], tunes: [] };
    w.KeiGenericStageModule = { LOOKS: [{ id: "universal.standard", title: "標準" }, { id: "universal.toon", title: "トゥーン" }], createStage: () => ({
        loadScene: async () => ({}), setCharacter: async () => ({}), defineMotion: async () => ({}), defineProp: async () => ({}), defineWearable: async () => ({}), resize() {}, start() {}, stop() {},
        setLook: spec => (stage.looks.push(typeof spec === "string" ? spec : spec.id), { ok: true }), perform: () => true, face: () => true, gesture: () => true, converse() {}, setFit: () => true, wear: () => true,
        setTime: h => (stage.hour = h, {}), setMoves() {}, setDrawing() {}, expressions: () => [], body: () => ({ points: {} }), objects: () => [], pick: () => null, capture: () => "data:image/png;base64,AAAA",
        describe: () => stage.describe ?? ({ anchors: [], spots: [], cameras: [], objects: [], screens: [] }), snapshot: () => ({}), marks: () => stage.marks ?? [], view: n => (stage.viewed = n, true),
        places: () => (stage.places ?? []).map(p => ({ ...p })), ground: (x, y) => [x / 100, 0, y / 100], setDrawing() {},
        pose: () => ({ root: { position: [0, 0, 0], yaw: 0 }, bones: {}, expressions: {}, camera: { position: [0, 1, 3], quaternion: [0, 0, 0, 1], fov: 35 }, attached: [] }),
        editPlace: (name, change) => { stage.places ??= []; if (change === null) { stage.places = stage.places.filter(p => p.name !== name); return true; } const p = stage.places.find(x => x.name === name) ?? (stage.places.push({ name, type: change.type, position: [0, 0, 0], yaw: 0 }), stage.places.at(-1)); Object.assign(p, change); return true; },
        perform: p => ((stage.performs ??= []).push(p), true) }) };
    // index.html's scripts, in order; content.js is loaded by studio.js through a <script> element: run it here instead.
    for (const f of ["studio/studio-options.js", "studio/effects.js", "renderer/shared/plugin-frames.js", "renderer/stage/fit.js", "renderer/stage/works.js", "studio/marks.js"]) w.eval(fs.readFileSync(path.join(APP, f), "utf8"));
    const append = w.document.body.append.bind(w.document.body);
    w.document.body.append = (...nodes) => { for (const n of nodes) if (n.tagName === "SCRIPT") { w.eval(fs.readFileSync(path.join(APP, new URL(n.src).pathname), "utf8")); setTimeout(() => n.dispatchEvent(new w.Event("load")), 0); } else append(n); };
    setup?.(w, stage);
    w.eval(fs.readFileSync(path.join(APP, "studio/studio.js"), "utf8"));
    await wait(150);
    const press = text => { const all = [...w.document.querySelectorAll("button")], b = all.find(x => x.textContent === text) ?? all.find(x => x.textContent.includes(text)); assert.ok(b, `button ${text}: ${[...w.document.querySelectorAll("button")].map(x => x.textContent).join(" | ")}`); b.click(); };
    return { w, d: w.document, calls, hist, errors, stage, files, press, emit: (n, v) => (listeners[n] ?? []).forEach(cb => cb(v)), done: () => w.close() };
}

test("studio home: three tools, a way between them, and first steps with the samples", async () => {
    const s = await studio("home");
    const tools = [...s.d.querySelectorAll(".tool")];
    assert.deepEqual(tools.map(t => [t.querySelector("b").textContent, t.disabled]), [["Model", false], ["Scene", false], ["Render", false]]);
    tools[2].click(); tools[0].click(); await wait();
    assert.deepEqual(s.calls, [["open", "render"], ["open", "model"]]);
    // Every window can open the others.
    assert.deepEqual([...s.d.querySelectorAll(".tool-nav button")].map(b => b.textContent), ["Model", "Scene", "Render", "Agent"]);
    // First steps: the samples in one go.
    s.press("見本をまとめて入れる"); await wait(40);
    assert.deepEqual(s.calls.filter(c => c[0] === "addSample"), [["addSample", "s.room"]]);
    assert.match(s.d.getElementById("toast").textContent, /見本を 1 個入れました/);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio render: from nothing to a saved look that Kei shows, without prompt() and without touching Kei's choice until asked", async () => {
    const s = await studio("render", { files: { works: { active: "w-kei", items: [] } } });
    assert.ok(!s.d.querySelector(".welcome").hidden, "an empty start offers the samples");
    s.press("見本の部屋"); await wait(250);
    assert.deepEqual(s.calls.filter(c => c[0] === "addSample"), [["addSample", "s.room"]]);
    const works = s.files.works;
    assert.equal(works.items.length, 1);
    assert.equal(works.active, "w-kei", "Kei's own choice is left as it was");
    assert.equal(s.d.querySelector(".work.is-on span").textContent, "見本の部屋");
    // Basic sliders first; the rest folded.
    const fields = [...s.d.querySelectorAll(".panel-body > .field label")].map(l => l.textContent);
    assert.deepEqual(fields, ["明るさ", "日光", "色温度", "コントラスト", "鮮やかさ"]);
    assert.equal(s.d.querySelector("details.more-settings").open, false);
    const exposure = s.d.querySelector(".panel-body > .field input");
    exposure.value = "2"; exposure.dispatchEvent(new s.w.Event("input")); await wait(40);
    assert.match(s.d.querySelector(".panel-foot .state").textContent, /保存していない/);
    s.press("保存…"); await wait(20);
    const name = s.d.querySelector('input[aria-label="見た目の名前"]');
    name.value = "夕方の部屋"; name.dispatchEvent(new s.w.Event("input"));
    s.press("保存"); await wait(80);
    assert.deepEqual(s.files.looks.map(l => [l.title, l.basedOn, l.tune.exposure]), [["夕方の部屋", "universal.standard", 2]]);
    assert.ok(s.files.works.items[0].look.startsWith("mine/"), "the work now uses it");
    assert.ok([...s.d.querySelectorAll(".look")].some(l => l.textContent.includes("夕方の部屋") && l.classList.contains("is-on")));
    // Before/after.
    s.press("前と比べる"); await wait();
    assert.ok(!s.d.querySelector(".compare").hidden);
    // Kei: only now its choice changes; it is not running, so it can be started.
    s.press("Kei で確認"); await wait(40);
    assert.equal(s.files.works.active, works.items[0].id);
    assert.match(s.d.getElementById("toast").textContent, /起動すると/);
    s.press("Kei を起動"); await wait();
    assert.ok(s.calls.some(c => c[0] === "startKei"));
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio render: a look saved in Kei appears here at once", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "部屋", character: "kei", scene: "s.room/room", performances: ["s.room/sit"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const s = await studio("render", { packs: PACKS, files: { works: { active: "w1", items: [work] } }, running: true });
    await wait(100);
    assert.equal(s.d.querySelector(".work.is-on span").textContent, "部屋", "opens the work Kei shows");
    assert.ok(s.d.querySelector(".work .in-kei"));
    s.emit("user", { name: "looks", value: [{ id: "mine/k", title: "Kei で作った", basedOn: "universal.toon", tune: {} }] }); await wait(40);
    assert.ok([...s.d.querySelectorAll(".look")].some(l => l.textContent.includes("Kei で作った")));
    assert.deepEqual(s.errors, []);
    s.done();
});

test("desktop: works, looks and fits kept by an older Kei move into the shared files once; afterwards the files win", async () => {
    const run = async (files, local) => {
        const dom = new JSDOM("<body><div id=scene-background-layer></div></body>", { runScripts: "outside-only", pretendToBeVisual: true, url: "https://kei.test/" });
        const w = dom.window, sets = [];
        for (const [k, v] of Object.entries(local)) w.localStorage.setItem(k, JSON.stringify(v));
        w.kei = { content: { list: async () => ({ ok: true, value: { items: [] } }), user: { get: async n => ({ ok: true, value: files[n] ?? null }), set: async (n, v) => (sets.push([n, plain(v)]), { ok: true }), onChanged() {} } } };
        for (const f of ["renderer/stage/fit.js", "renderer/stage/works.js", "renderer/stage/content.js"]) w.eval(fs.readFileSync(path.join(APP, f), "utf8"));
        await wait(60);
        return { w, sets };
    };
    const old = { "kei-works-v1": { active: null, items: [{ id: "w-old", title: "前の作品" }] }, "kei-looks-v1": [{ id: "mine/a", title: "前の見た目", basedOn: "universal.standard", tune: {} }] };
    const first = await run({}, old);
    assert.deepEqual(first.sets.map(x => x[0]).sort(), ["looks", "works"]);
    assert.equal(first.sets.find(x => x[0] === "works")[1].items[0].id, "w-old");
    const second = await run({ works: { active: null, items: [{ id: "w-new", title: "Studio で作った" }] } }, old);
    assert.deepEqual(second.w.KeiContent.works().map(x => x.id), ["w-new"]);
    assert.deepEqual(second.sets.filter(x => x[0] === "works"), [], "the file is not overwritten by the old copy");
});

// ---- Kei Model
function glb(ext) {
    const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, extensions: ext }).padEnd(120, " "));
    const head = Buffer.alloc(20); head.write("glTF", 0, "latin1"); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + json.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
    return Buffer.concat([head, json]);
}
test("workshop: files the user opens become a linked package Kei reads; a wrong file changes nothing", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "kei-ws-")), src = fs.mkdtempSync(path.join(os.tmpdir(), "kei-src-"));
    const lib = new ContentLibrary(path.join(root, "content")), shop = new Workshop(path.join(root, "studio"), lib);
    fs.writeFileSync(path.join(src, "わたしの子.vrm"), glb({ VRMC_vrm: { specVersion: "1.0", humanoid: { humanBones: {} }, meta: { name: "x" } } }));
    fs.writeFileSync(path.join(src, "Wave Hello.vrma"), glb({ VRMC_vrm_animation: { specVersion: "1.0" } }));
    fs.writeFileSync(path.join(src, "hat.glb"), glb({}));
    fs.writeFileSync(path.join(src, "fake.vrm"), glb({}));
    const c = shop.add("characters", path.join(src, "わたしの子.vrm"));
    assert.deepEqual([c.part.id, c.part.title], ["me.workshop/part", "わたしの子"], "an ASCII id, the name kept as the title");
    shop.add("motions", path.join(src, "Wave Hello.vrma"));
    const hat = shop.add("wearables", path.join(src, "hat.glb")).part;
    assert.equal(hat.attach, "head-top");
    const item = lib.list().items.find(i => i.id === "me.workshop");
    assert.ok(item.dev, "linked as a working folder");
    assert.deepEqual([item.characters.length, item.motions[0].id, item.wearables[0].attach], [1, "me.workshop/wave-hello", "head-top"]);
    assert.throws(() => shop.add("characters", path.join(src, "fake.vrm")), /not a VRM/);
    assert.throws(() => shop.add("motions", path.join(src, "hat.glb")), /wrong_file/);
    assert.equal(fs.readdirSync(path.join(shop.dir, "characters")).length, 1, "the rejected file was not kept");
    shop.update(hat.id, { attach: "eyes", title: "めがね" });
    assert.deepEqual(lib.list().items.find(i => i.id === "me.workshop").wearables.map(w => [w.title, w.attach]), [["めがね", "eyes"]]);
    shop.describe({ title: "わたしのパーツ", author: "わたし", license: "CC0-1.0" });
    assert.equal(lib.list().items.find(i => i.id === "me.workshop").redistribute, true);
    shop.remove(hat.id);
    assert.equal(fs.existsSync(path.join(shop.dir, "wearables", "hat.glb")), false);
    lib.close();
});

test("studio model: a character in the fitting room; diagnosis, fit saved to the shared file, faces, try-on, a file read in", async () => {
    const STAGE_PACK = { id: "kei.studio-stage", version: "1.0.0", title: "試着室", missing: [], builtin: true, characters: [], motions: [], props: [], wearables: [], looks: [],
        scenes: [{ id: "kei.studio-stage/fitting-room", title: "試着室", file: "f.glb", home: "anchor.stand.center", camera: "camera.full", anchors: [], cameras: [], objects: [] }],
        performances: ["stand", "sit", "hold"].map(n => ({ id: `kei.studio-stage/${n}`, title: n, anchor: { type: n === "stand" ? "stand" : "seat" }, motion: { loop: "kei.official-office/idle" }, hold: n === "hold" ? [{ prop: "kei.official-office/book", hand: "left" }] : [] })) };
    const OFFICE = { id: "kei.official-office", version: "1.0.0", title: "公式", missing: [], builtin: true, characters: [], scenes: [], performances: [], wearables: [], looks: [],
        motions: [{ id: "kei.official-office/idle", title: "待つ", file: "i.vrma", loop: true }], props: [{ id: "kei.official-office/book", title: "本", file: "b.glb" }] };
    const ACC = { id: "a.acc", version: "1.0.0", title: "小物", author: "D", missing: [], characters: [], scenes: [], performances: [], motions: [], props: [], looks: [],
        wearables: [{ id: "a.acc/glasses", title: "丸眼鏡", file: "g.glb", attach: "eyes" }] };
    let packs = [STAGE_PACK, OFFICE, ACC];
    const performed = [], faces = [], tried = [], fitsWritten = [], worn = [], picks = [], defined = [];
    const s = await studio("model", { packs, setup: w => {
        w.KeiGenericStageModule = { createStage: () => ({
            resize() {}, start() {}, setLook: () => ({ ok: true }), setTime() {}, loadScene: async () => ({}), defineMotion: async () => ({}), defineProp: async () => ({}), defineWearable: async () => ({}),
            setCharacter: async () => ({ version: "0", expressions: ["happy", "blink"] }), expressions: () => ["happy", "blink"], perform: p => (performed.push(p), true), face: f => (faces.push(f), true),
            setFit: () => true, wear: ids => (worn.splice(0, worn.length, ...ids), true), tryMotion: id => (tried.push(id), true), three: {}, camera: {},
            defineMotion: async id => (defined.push(id), {}),
            vrm: () => ({ humanoid: { getNormalizedBoneNode: b => (["leftEye", "rightEye"].includes(b) ? null : {}) }, meta: { authors: ["D"], allowRedistribution: false } }) }) };
        w.kei.studio.workshop = async () => ({ ok: true, value: { id: "me.workshop", parts: [] } });
        // Read in after a look: the file is chosen, shown, named, then kept.
        w.kei.studio.pickPart = async kind => ({ ok: true, value: { token: `t-${kind}`, title: kind === "motions" ? "dance" : "mine", bytes: new Uint8Array([1]) } });
        w.kei.studio.dropPart = async token => (picks.push(["drop", token]), { ok: true });
        w.kei.studio.keepPart = async (token, title) => { picks.push(["keep", token, title]); packs = [...packs, { id: "me.workshop", version: "1.0.0", title: "自分のパーツ", missing: [], dev: true, scenes: [], performances: [], motions: [], props: [], wearables: [], looks: [],
            characters: [{ id: "me.workshop/mine", title, file: "characters/mine.vrm", vrm: 1, expressions: [] }] }]; return { ok: true, value: { part: { kind: "characters", id: "me.workshop/mine", title } } }; };
        w.KeiGenericStageModule.createPreview = () => ({ load: async () => ({ size: [0.5, 1.52, 0.3], triangles: 41000, meshes: 9, animations: 0, vrm: { version: "1", expressions: 17, authors: ["D"] } }), dispose() {} });
        w.kei.content.list = async () => ({ ok: true, value: { items: packs } });
        const set = w.kei.content.user.set;
        w.kei.content.user.set = async (n, v) => { if (n === "fits") fitsWritten.push(plain(v)); return set(n, v); };
        w.requestAnimationFrame = () => 0;
    } });
    await wait(100);
    assert.equal(s.d.getElementById("bar-center").textContent, "ケイ");
    assert.deepEqual([...s.d.querySelectorAll(".rail .work span:first-of-type")].map(x => x.textContent).slice(0, 1), ["ケイ"]);
    const checks = [...s.d.querySelectorAll(".checks li")].map(l => l.textContent).join("\n");
    assert.match(checks, /VRM 0\.x/); assert.match(checks, /目の骨がありません/); assert.match(checks, /合う表情がない顔/);
    assert.deepEqual(performed.at(-1).anchor, { type: "stand" });
    s.press("持つ"); await wait(30);
    assert.equal(performed.at(-1).hold[0].prop, "kei.official-office/book");
    const arms = s.d.querySelector(".panel .field input"); arms.value = "20"; arms.dispatchEvent(new s.w.Event("input")); await wait(400);
    assert.equal(fitsWritten.at(-1).kei.armSpread, 20, "the fit is in the shared file");
    s.press("うれしい"); await wait();
    assert.equal(faces.at(-1), "happy");
    assert.ok(s.d.querySelector('select[aria-label="うれしいの表情"]'));
    const glasses = s.d.querySelector('.wear-list input'); glasses.click(); await wait(30);
    assert.deepEqual([...worn], ["a.acc/glasses"]);
    s.press("▶ 試す"); await wait(20);
    assert.deepEqual(tried, ["kei.official-office/idle"]);
    // A motion is tried on the character shown, in a sheet beside her; やめる keeps nothing.
    s.press("モーション（VRMA）"); await wait(60);
    assert.ok(s.d.querySelector(".preview-sheet.is-side"));
    assert.equal(defined.at(-1), "preview/1"); assert.equal(tried.at(-1), "preview/1");
    assert.match(s.d.querySelector(".preview-facts").textContent, /いま表示しているキャラクターが、この動きをしています/);
    s.press("やめる"); await wait(30);
    assert.equal(s.d.querySelector(".preview-sheet"), null);
    assert.deepEqual(picks, [["drop", "t-motions"]]);
    // A character: seen turning, its height and VRM facts, named, kept and shown.
    s.press("キャラクター（VRM）"); await wait(60);
    assert.ok(s.d.querySelector(".preview-sheet canvas.thing-preview"));
    assert.match(s.d.querySelector(".preview-facts").textContent, /身長 152 cm・41,000 面・VRM 1\.0・表情 17・作者 D/);
    s.d.querySelector(".preview-sheet input[aria-label='名前']").value = "わたしの子";
    s.press("入れて表示する"); await wait(80);
    assert.deepEqual(picks.at(-1), ["keep", "t-characters", "わたしの子"]);
    assert.equal(s.d.getElementById("bar-center").textContent, "わたしの子");
    assert.match(s.d.getElementById("toast").textContent, /自分のパーツに入れました/);
    assert.deepEqual(s.errors, []);
    s.done();
});

// ---- Kei Scene
const ROOM = [
    { id: "a.room", version: "1.0.0", title: "図書館", author: "A", missing: [], characters: [], motions: [], props: [], performances: [], looks: [], wearables: [],
      scenes: [{ id: "a.room/library", title: "図書館", file: "library.glb", home: "anchor.stand.home", camera: "camera.wide", idle: null, look: "universal.standard",
          anchors: [{ name: "anchor.seat.chair", type: "seat" }, { name: "anchor.stand.home", type: "stand" }], cameras: ["camera.wide"],
          objects: [{ name: "object.magic-book", label: "魔法の本", role: "agent-console" }, { name: "object.lamp", label: "ランプ", role: null }] }],
      bindings: { roles: {}, rules: {}, objects: {} } },
    { id: "b.moves", version: "1.0.0", title: "読書", author: "B", missing: [], characters: [], scenes: [], looks: [], wearables: [],
      motions: [{ id: "b.moves/read", title: "読む", file: "read.vrma", loop: true }], props: [],
      performances: [{ id: "b.moves/reading", title: "椅子で読む", scene: null, anchor: { type: "seat" }, motion: { loop: "b.moves/read" } },
          { id: "b.moves/standing", title: "立って待つ", scene: null, anchor: { type: "stand" }, motion: { loop: "b.moves/read" } }],
      bindings: { rules: {}, objects: {}, roles: {} } },
];
test("studio scene: the room checked and marked; a state switched on plays what the user bound to it; a click says what it opens", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "図書館", character: "kei", scene: "a.room/library", performances: ["b.moves/reading", "b.moves/standing"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const s = await studio("scene", { packs: ROOM, files: { works: { active: "w1", items: [work] }, offers: { pages: [{ pluginId: "kei.music", id: "player", title: "ミュージック" }], activities: [{ id: "plugin:kei.music:music.playing", label: "音楽を聴いている" }] } }, running: true, setup: (w, stage) => {
        stage.describe = { anchors: [{ name: "anchor.seat.chair", type: "seat" }, { name: "anchor.stand.home", type: "stand" }], spots: [], cameras: ["camera.wide"], objects: [{ id: "a.room/library:object.magic-book", label: "魔法の本" }, { id: "a.room/library:object.lamp", label: "ランプ" }], screens: [] };
        stage.marks = [{ kind: "anchor", name: "anchor.seat.chair", type: "seat", x: 100, y: 120, visible: true }, { kind: "camera", name: "camera.wide", x: 20, y: 20, visible: true },
            { kind: "object", id: "a.room/library:object.magic-book", label: "魔法の本", role: "agent-console", x: 200, y: 90, visible: true }];
        w.requestAnimationFrame = f => setTimeout(f, 30);
    } });
    await wait(250);
    const checks = [...s.d.querySelectorAll(".checks li")].map(l => l.textContent).join("\n");
    assert.match(checks, /場所 2（座る1・立つ1）・カメラ 1・クリックできる物 2/);
    assert.match(checks, /「ランプ」に役割がありません/);
    assert.deepEqual([...s.d.querySelectorAll(".pin")].map(m => m.textContent), ["座る", "カメラ wide", "魔法の本"]);
    [...s.d.querySelectorAll(".pin")][1].click();
    assert.equal(s.stage.viewed, "camera.wide", "a camera mark looks through it");
    // When music plays, she reads in the chair: bound, then tried with the switch.
    const rule = label => [...s.d.querySelectorAll(".rule")].find(r => r.textContent.includes(label));
    const music = rule("音楽を聴いている");
    music.querySelector("select").value = "b.moves/reading"; music.querySelector("select").dispatchEvent(new s.w.Event("change")); await wait(50);
    assert.equal(s.files.works.items[0].bindings.rules["plugin:kei.music:music.playing"], "b.moves/reading", "saved in the work, shared with Kei");
    const sw = rule("音楽を聴いている").querySelector("input.switch"); sw.checked = true; sw.dispatchEvent(new s.w.Event("change")); await wait(120);
    assert.deepEqual(plain(s.w.KeiBindings.current()), { activity: "plugin:kei.music:music.playing", performance: "b.moves/reading" });
    assert.deepEqual(s.stage.performs.at(-1).anchor, { type: "seat" });
    assert.match(s.d.querySelector(".panel .note").textContent, /いま：「音楽を聴いている」→ 椅子で読む/);
    // The magic book opens the music player — Kei's page, offered here from what Kei last told (its "offers").
    const book = rule("魔法の本"), select = book.querySelector("select");
    assert.ok([...select.options].some(o => o.textContent === "ミュージック を開く"));
    select.value = "page:kei.music/player"; select.dispatchEvent(new s.w.Event("change")); await wait(50);
    assert.equal(s.files.works.items[0].bindings.objects["a.room/library:object.magic-book"], "page:kei.music/player");
    rule("魔法の本").querySelector("button").click(); await wait();
    assert.match(s.d.getElementById("toast").textContent, /「魔法の本」をクリック → ミュージック を開く（Kei で開きます/);
    // A new work: a room and a character.
    s.press("＋ 新しい作品…"); await wait();
    s.press("この組み合わせで作る"); await wait(150);
    assert.equal(s.files.works.items.length, 2);
    assert.deepEqual(s.files.works.items[1].performances, ["b.moves/reading", "b.moves/standing"]);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("activity: a session notice as a page event counts like Kei's own (Kei Scene tries states this way)", async () => {
    const dom = new JSDOM("<body></body>", { runScripts: "outside-only", url: "https://kei.test/" });
    const w = dom.window;
    w.eval(fs.readFileSync(path.join(APP, "renderer/stage/activity.js"), "utf8"));
    w.document.dispatchEvent(new w.CustomEvent("kei:session-notice", { detail: { kind: "succeeded" } }));
    assert.ok(w.KeiActivity.is("agent.succeeded"));
    w.close();
});

test("bindings: Kei tells Studio the pages it can open and the plugin activities it has seen, keeping those it saw before", async () => {
    const dom = new JSDOM("<body></body>", { runScripts: "outside-only", url: "https://kei.test/" });
    const w = dom.window, written = [];
    w.kei = { entries: async () => ({ ok: true, entries: [{ pluginId: "x.player", id: "page", title: "プレーヤー", slot: "extensions" }] }), onEntriesChanged() {},
        content: { user: { get: async () => ({ ok: true, value: { pages: [], activities: [{ id: "plugin:y.old:busy", label: "前に見た" }] } }), set: async (n, v) => (written.push([n, plain(v)]), { ok: true }), onChanged() {} } } };
    for (const f of ["activity.js", "bindings.js"]) w.eval(fs.readFileSync(path.join(APP, "renderer/stage", f), "utf8"));
    await wait(50);
    w.KeiActivity.plugin("x.player", "playing", "再生中"); await wait(20);
    const last = written.filter(x => x[0] === "offers").at(-1)[1];
    assert.deepEqual(last.pages, [{ pluginId: "x.player", id: "page", title: "プレーヤー" }]);
    assert.deepEqual(last.activities.map(a => a.id), ["plugin:y.old:busy", "plugin:x.player:playing"]);
    w.close();
});

// ---- S5: places moved in the room's own file; effects in looks
const { editPlaces, readGlb } = require("../../app/src/main/glb-edit");
function room(nodes, nested = []) {
    const json = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes: [...nodes, ...nested], buffers: [{ byteLength: 4 }] };
    nodes.forEach((n, i) => { if (n.childOf !== undefined) { json.scenes[0].nodes = json.scenes[0].nodes.filter(x => x !== i); } });
    const text = Buffer.from(JSON.stringify(json).padEnd(Math.ceil(JSON.stringify(json).length / 4) * 4, " "));
    const bin = Buffer.concat([Buffer.from([4, 0, 0, 0]), Buffer.from("BIN\0", "latin1"), Buffer.from([1, 2, 3, 4])]);
    const head = Buffer.alloc(20); head.write("glTF", 0, "latin1"); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + text.length + bin.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
    return Buffer.concat([head, text, bin]);
}
test("glb: a place moved, turned, added and removed in the file itself; the binary part untouched; nested places refused", () => {
    const bytes = room([{ name: "floor", mesh: 0 }, { name: "anchor.stand.home", translation: [0, 0, 0] }, { name: "anchor.walk.aisle", translation: [1, 0, 0] }]);
    const out = editPlaces(bytes, [{ name: "anchor.stand.home", position: [0.5, 0, -1], yaw: Math.PI / 2 }, { name: "anchor.window.view", add: true, position: [-2, 0, 0], yaw: 0 }, { name: "anchor.walk.aisle", remove: true }]);
    const { json, rest } = readGlb(out);
    const home = json.nodes.find(n => n.name === "anchor.stand.home");
    assert.deepEqual(home.translation, [0.5, 0, -1]);
    assert.deepEqual(home.rotation.map(v => +v.toFixed(4)), [0, 0.7071, 0, 0.7071]);
    const added = json.nodes.findIndex(n => n.name === "anchor.window.view");
    assert.ok(json.scenes[0].nodes.includes(added), "the new place is in the scene");
    assert.ok(!json.scenes[0].nodes.includes(json.nodes.findIndex(n => n.name === "removed.anchor.walk.aisle")), "the removed one is not");
    assert.deepEqual([...rest.subarray(8)], [1, 2, 3, 4], "the binary chunk is copied as it was");
    assert.equal(out.readUInt32LE(8), out.length, "the header says the new length");
    assert.throws(() => editPlaces(bytes, [{ name: "anchor.stand.nope", position: [0, 0, 0] }]), /place_missing/);
    const nested = room([{ name: "chair", children: [1] }, { name: "anchor.seat.chair", childOf: 0 }]);
    assert.throws(() => editPlaces(nested, [{ name: "anchor.seat.chair", position: [0, 0, 0] }]), /nested_place/);
});

test("content library: only a working folder is written, and a write that breaks the package is put back", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "kei-wl-")), pack = path.join(root, "pack");
    fs.mkdirSync(pack);
    fs.writeFileSync(path.join(pack, "room.glb"), room([{ name: "anchor.stand.home" }]));
    fs.writeFileSync(path.join(pack, "kei-content.json"), JSON.stringify({ kind: "kei-content", format: 2, id: "me.room", version: "1.0.0", title: "部屋", scenes: [{ id: "me.room/room", title: "部屋", file: "room.glb" }] }));
    const lib = new ContentLibrary(path.join(root, "content"));
    lib.link(pack);
    const moved = editPlaces(fs.readFileSync(path.join(pack, "room.glb")), [{ name: "anchor.stand.home", position: [2, 0, 0] }]);
    lib.writeLinked("me.room", "room.glb", moved);
    assert.deepEqual(lib.list().items[0].scenes[0].anchors.map(a => a.name), ["anchor.stand.home"]);
    assert.ok(lib.list().items[0].rev >= 1, "Kei and Studio draw it again");
    assert.throws(() => lib.writeLinked("me.room", "room.glb", Buffer.from("not a glb")), /content_invalid_file|not a binary/);
    assert.deepEqual(fs.readFileSync(path.join(pack, "room.glb")), moved, "the old file is back");
    assert.throws(() => lib.writeLinked("me.room", "../outside.glb", moved), /content_missing/);
    lib.remove("me.room");
    await lib.add(pack);
    assert.throws(() => lib.writeLinked("me.room", "room.glb", moved), /content_not_editable/, "an installed package is someone's published part");
    lib.close();
});

test("studio scene: arranging the room for a work — drag furniture, turn it, see what it runs into, hide, place a thing, save as one change (the room file untouched)", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "図書館", character: "kei", scene: "a.room/library", performances: ["b.moves/reading"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const packs = ROOM.map(p => p.id === "a.room" ? { ...p, props: [{ id: "a.room/cup", title: "カップ", file: "cup.glb" }] } : p);
    const calls = [];
    const s = await studio("scene", { packs, files: { works: { active: "w1", items: [work] } }, setup: (w, stage) => {
        stage.places = [{ name: "anchor.stand.home", type: "stand", position: [0, 0, 0], yaw: 0, home: true }, { name: "anchor.seat.chair", type: "seat", position: [1, 0.4, 1], yaw: 0 }];
        stage.marks = [{ kind: "anchor", name: "anchor.stand.home", type: "stand", home: true, x: 100, y: 120, visible: true }];
        // A stand-in for the renderer's layout (the real one is checked on Mesa: light-tools/run/layout.mjs).
        let L = { pieces: {}, items: [], places: {} };
        const PIECES = [{ key: "armchair", label: "armchair" }, { key: "lamp", label: "lamp" }, { key: "object.shelf", label: "本棚" }];
        const extra = {
            setLayout: v => (calls.push(["setLayout", plain(v)]), L = v ? plain(v) : { pieces: {}, items: [], places: {} }, L), layout: () => plain(L),
            layoutPick: (x) => (x < 300 ? { kind: "piece", key: "armchair", label: "armchair" } : x < 500 ? { kind: "piece", key: "lamp", label: "lamp" } : null),
            layoutMove: (kind, key, x, y) => { calls.push(["move", kind, key]); if (kind === "piece") L.pieces[key] = { ...(L.pieces[key] ?? {}), at: [x / 100, 0, y / 100], yaw: L.pieces[key]?.yaw ?? 0 }; else if (kind === "place") L.places[key] = { at: [x / 100, 0, y / 100], yaw: 0 }; return { surface: "top", overlaps: key === "lamp" ? ["本棚"] : [] }; },
            layoutTurn: (kind, key, yaw) => { calls.push(["turn", kind, key, Math.round(yaw * 180 / Math.PI)]); L.pieces[key] = { ...(L.pieces[key] ?? {}), yaw }; return true; },
            layoutRemove: (kind, key) => { if (kind === "piece") L.pieces[key] = { ...(L.pieces[key] ?? {}), hidden: true }; else if (kind === "item") L.items = L.items.filter(i => i.key !== key); return true; },
            layoutRestore: (kind, key) => { delete L.pieces[key].hidden; return true; },
            layoutAddItem: prop => { const key = `item-${L.items.length + 1}`; L.items.push({ key, prop, at: [0, 0, 0], yaw: 0 }); return key; },
            layoutAddPlace: type => { const name = `anchor.${type}.${type}-1`; L.places[name] = { at: [0, 0, 0], yaw: 0 }; return name; },
            layoutSelect: (kind, key) => calls.push(["select", kind, key]),
            layoutPieces: () => PIECES.map(p => ({ ...p, hidden: Boolean(L.pieces[p.key]?.hidden), moved: Boolean(L.pieces[p.key]?.at), rides: null, yaw: L.pieces[p.key]?.yaw ?? 0 })),
            layoutItems: () => L.items.map(i => ({ key: i.key, prop: i.prop, on: null, yaw: i.yaw, loaded: true })),
            layoutHidden: () => PIECES.filter(p => L.pieces[p.key]?.hidden).map(p => ({ key: p.key, label: p.label })),
            layoutOverlaps: () => L.pieces.lamp?.at ? [["lamp", "本棚"]] : [],
        };
        const create = w.KeiGenericStageModule.createStage;
        w.KeiGenericStageModule = { ...w.KeiGenericStageModule, createStage: (...a) => Object.assign(create(...a), extra) };
        w.requestAnimationFrame = f => setTimeout(f, 30);
    } });
    await wait(200);
    const wrap = s.d.querySelector(".stage-wrap");
    s.press("配置を変える"); await wait(20);
    assert.equal(s.d.querySelector(".panel h2").textContent, "配置を変える");
    assert.match(s.d.querySelector(".panel").textContent, /部屋のファイルは変わりません/);
    assert.equal(s.d.querySelector(".panel .btn.primary").disabled, true, "nothing to save yet");
    // Grab the armchair in the picture and drag it.
    for (const [type, x, y] of [["pointerdown", 100, 100], ["pointermove", 150, 140], ["pointerup", 150, 140]]) wrap.dispatchEvent(new s.w.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }));
    await wait(20);
    assert.deepEqual(calls.filter(c => c[0] === "move"), [["move", "piece", "armchair"]]);
    assert.equal(s.d.querySelector(".place-detail b").textContent, "armchair");
    const yaw = s.d.querySelector("#layout-yaw"); yaw.value = "90"; yaw.dispatchEvent(new s.w.Event("input"));
    assert.deepEqual(calls.filter(c => c[0] === "turn").at(-1), ["turn", "piece", "armchair", 90]);
    // The lamp runs into the shelf: said plainly; then hidden, and brought back from the list.
    for (const [type, x, y] of [["pointerdown", 400, 100], ["pointermove", 420, 120], ["pointerup", 420, 120]]) wrap.dispatchEvent(new s.w.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }));
    await wait(20);
    assert.match(s.d.querySelector(".panel .warn").textContent, /「本棚」と重なっています/);
    s.press("隠す"); await wait();
    s.d.querySelector("details.lists").open = true;
    assert.match(s.d.querySelector(".hidden-row").textContent, /lamp.*隠しています/);
    [...s.d.querySelectorAll(".hidden-row button")][0].click(); await wait();
    assert.equal(s.d.querySelector(".hidden-row"), null);
    // Clicking nothing deselects; a cup from the installed props is placed.
    wrap.dispatchEvent(new s.w.MouseEvent("pointerdown", { clientX: 700, clientY: 100, bubbles: true, button: 0 })); await wait();
    assert.equal(s.d.querySelector(".place-detail"), null);
    s.d.querySelector("select[aria-label='置く物']").value = "a.room/cup"; s.press("＋ 置く"); await wait(30);
    assert.equal(s.d.querySelector(".place-detail b").textContent, "カップ");
    // Saved into the work, as one change; the room file is not written.
    assert.match(s.d.querySelector(".panel-foot .state").textContent, /保存していない変更があります/);
    s.press("保存"); await wait(40);
    assert.deepEqual(s.files.works.items[0].layout, { pieces: { armchair: { at: [1.5, 0, 1.4], yaw: Math.PI / 2 }, lamp: { at: [4.2, 0, 1.2], yaw: 0 } }, items: [{ key: "item-1", prop: "a.room/cup", at: [0, 0, 0], yaw: 0 }], places: {} });
    assert.match(s.d.getElementById("toast").textContent, /配置を作品に保存しました/);
    assert.notEqual(s.d.querySelector(".panel h2").textContent, "配置を変える", "back to the room's settings");
    // Started again and left without saving: the saved layout is put back.
    s.press("配置を変える"); await wait(20);
    for (const [type, x, y] of [["pointerdown", 100, 100], ["pointermove", 10, 10], ["pointerup", 10, 10]]) wrap.dispatchEvent(new s.w.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }));
    await wait(20);
    s.press("やめる"); await wait(20);
    assert.deepEqual(calls.filter(c => c[0] === "setLayout").at(-1)[1], s.files.works.items[0].layout);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio render: an effect written in Render is checked by the renderer, kept with the look and shared with it", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "部屋", character: "kei", scene: "s.room/room", performances: ["s.room/sit"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const s = await studio("render", { packs: PACKS, files: { works: { active: "w1", items: [work] } }, setup: w => {
        w.eval(fs.readFileSync(path.join(APP, "studio/effects.js"), "utf8"));
    } });
    await wait(120);
    const set = s.stage.looks.length;
    // A stub renderer: an effect that says "oops" does not compile.
    const original = s.w.KeiContent.tuneLook;
    s.d.querySelector("details.effect").open = true;
    const pick = s.d.querySelector("select[aria-label='効果の見本']");
    pick.value = "sepia"; pick.dispatchEvent(new s.w.Event("change")); await wait(10);
    assert.ok(s.stage.looks.length > set, "the look was set again with the effect");
    assert.match(s.d.getElementById("toast").textContent, /効果を当てました/);
    s.press("保存…"); await wait(10);
    const name = s.d.querySelector('input[aria-label="見た目の名前"]'); name.value = "セピアの部屋"; name.dispatchEvent(new s.w.Event("input"));
    s.press("保存"); await wait(60);
    const saved = s.files.looks[0];
    assert.equal(saved.tune.passes.length, 1);
    assert.match(saved.tune.passes[0].post, /sepia/);
    assert.equal(saved.tune.passes[0].uniforms.strength, 1);
    assert.match(s.w.KeiContent.exportLook(saved.id), /gl_FragColor/, "shared with the look");
    assert.equal(typeof original, "function");
    assert.deepEqual(s.errors, []);
    s.done();
});

// ---- S6: a motion from a video; the external renderer test bench
const { Mocap } = require("../../app/src/main/mocap");
function fakePrograms(dir, { person = true, addon = true } = {}) {
    // A stand-in "python" with MediaPipe (capture.py writes landmarks) and a stand-in "python" with bpy (writes the VRMA).
    const py = path.join(dir, "python-fake");
    fs.writeFileSync(py, `#!/bin/sh
case "$1" in
  -c) echo ok ;;
  *capture.py) echo "fake capture"; printf '{"fps":30,"names":[],"frames":${person ? "[[],[],[]]" : "[]"}}' > "$3" ;;
  *mocap_to_vrma.py) shift; while [ "$1" != "--" ]; do shift; done; shift; ${addon ? `printf 'VRMA' > "$3"; echo "export {'FINISHED'}"` : `echo "VRM Add-on could not be enabled" >&2; exit 1`} ;;
esac
`);
    fs.chmodSync(py, 0o755);
    return py;
}
test("mocap: video → landmarks → VRMA through the two existing scripts; what is missing is named", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-mc-")), video = path.join(dir, "jump.mp4");
    fs.writeFileSync(video, "video");
    const make = async opts => { const py = fakePrograms(fs.mkdtempSync(path.join(os.tmpdir(), "kei-mp-")), opts); const steps = [];
        const m = new Mocap({ root: path.join(__dirname, "../.."), dir, settings: () => ({ python: py, blender: py }) });
        try { const r = await m.make({ video, character: Buffer.from("vrm"), start: 1, end: 4 }, (step, line) => steps.push([step, line])); return { r, steps, m }; } catch (error) { return { error, steps, m }; } };
    const ok = await make();
    assert.equal(ok.r.bytes.toString(), "VRMA");
    assert.equal(ok.r.frames, 3);
    assert.deepEqual([...new Set(ok.steps.map(s => s[0]))], [1, 2, 3]);
    assert.deepEqual(await ok.m.status().then(x => [x.mediapipe, Boolean(x.blender)]), [true, true]);
    assert.equal((await make({ person: false })).error.code, "no_person");
    assert.equal((await make({ addon: false })).error.code, "vrm_addon_missing");
    assert.deepEqual(fs.readdirSync(path.join(dir, "mocap")), [], "the work files are cleaned up");
    const none = new Mocap({ root: dir, dir, settings: () => ({}) });
    await assert.rejects(none.make({ video, character: Buffer.from("x") }, () => {}), /python_missing|blender_missing/);
});

test("studio model: the video sheet says what is missing, prepares, and makes a motion on the shown character", async () => {
    const STAGE_PACK = { id: "kei.studio-stage", version: "1.0.0", title: "試着室", missing: [], builtin: true, characters: [], motions: [], props: [], wearables: [], looks: [],
        scenes: [{ id: "kei.studio-stage/fitting-room", title: "試着室", file: "f.glb", home: "anchor.stand.center", camera: "camera.full", anchors: [], cameras: [], objects: [] }],
        performances: [{ id: "kei.studio-stage/stand", title: "stand", anchor: { type: "stand" }, motion: { loop: "kei.official-office/idle" } }] };
    const OFFICE = { id: "kei.official-office", version: "1.0.0", title: "公式", missing: [], builtin: true, characters: [], scenes: [], performances: [], wearables: [], looks: [], props: [],
        motions: [{ id: "kei.official-office/idle", title: "待つ", file: "i.vrma", loop: true }] };
    let status = { python: null, mediapipe: false, blender: null, canSetup: true, vrmAddonFolder: null }, packs = [STAGE_PACK, OFFICE];
    const calls = [];
    const s = await studio("model", { packs, setup: w => {
        w.KeiGenericStageModule = { createStage: () => ({ resize() {}, start() {}, setLook: () => ({ ok: true }), setTime() {}, loadScene: async () => ({}), defineMotion: async () => ({}), defineProp: async () => ({}), defineWearable: async () => ({}),
            setCharacter: async () => ({ version: "1", expressions: [] }), expressions: () => [], perform: () => true, face: () => true, setFit: () => true, wear: () => true, tryMotion: id => (calls.push(["try", id]), true), three: {}, camera: {},
            vrm: () => ({ humanoid: { getNormalizedBoneNode: () => ({}) }, meta: {} }) }) };
        w.kei.content.list = async () => ({ ok: true, value: { items: packs } });
        w.kei.studio.workshop = async () => ({ ok: true, value: { id: "me.workshop", parts: [] } });
        w.kei.studio.mocap = { status: async () => ({ ok: true, value: status }), onProgress() {},
            setup: async () => { calls.push(["setup"]); status = { ...status, python: "env", mediapipe: true }; return { ok: true }; },
            pick: async what => { calls.push(["pick", what]); if (what === "blender") status = { ...status, blender: "C:/Blender/blender.exe" }; return { ok: true, value: { file: what === "video" ? "C:/v/jump.mp4" : "x", name: what === "video" ? "jump.mp4" : "x" } }; },
            make: async job => { calls.push(["make", plain(job)]); packs = [...packs, { id: "me.workshop", version: "1.0.0", title: "自分", missing: [], dev: true, scenes: [], performances: [], characters: [], props: [], wearables: [], looks: [],
                motions: [{ id: "me.workshop/jump", title: "jump", file: "motions/jump.vrma", loop: false }] }]; return { ok: true, value: { part: { id: "me.workshop/jump", title: "jump" }, frames: 120 } }; } };
        w.requestAnimationFrame = () => 0;
    } });
    await wait(100);
    s.press("動画からモーションを作る…"); await wait(40);
    const sheet = () => s.d.querySelector(".share-box.mocap");
    assert.match(sheet().textContent, /MediaPipe（姿勢の読み取り）：まだ入っていません/);
    assert.match(sheet().textContent, /Blender：見つかりません/);
    const make = () => [...sheet().querySelectorAll("button")].find(b => b.textContent === "モーションを作る");
    assert.ok(make().disabled, "not until everything is there");
    s.press("準備する（数分・約 300 MB）"); await wait(40);
    s.press("場所を選ぶ…"); await wait(40);
    s.press("動画を選ぶ…"); await wait(40);
    assert.match(sheet().textContent, /準備できています/);
    assert.ok(!make().disabled);
    make().click(); await wait(80);
    assert.deepEqual(calls.find(c => c[0] === "make")[1], { video: "C:/v/jump.mp4", character: "kei", start: 0, end: null, title: "jump" });
    assert.ok(!sheet(), "closed when done");
    assert.match(s.d.getElementById("toast").textContent, /「jump」を作りました（120 コマ）/);
    assert.ok(s.d.querySelector('input[aria-label="繰り返す"]'), "its loop can be switched");
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio render: the bench opens a renderer page in Kei's own sandboxed frame and shows what it says", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "部屋", character: "kei", scene: "s.room/room", performances: ["s.room/sit"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    let entries = [];
    const s = await studio("render", { packs: PACKS, files: { works: { active: "w1", items: [work] } }, setup: (w, stage) => {
        stage.describe = { anchors: [], spots: [], cameras: [], objects: [], screens: [] };
        w.kei.entries = async () => ({ ok: true, entries });
        w.kei.onEntriesChanged = () => () => {};
        w.kei.pages = { open: async (pluginId, entryId) => ({ ok: true, frame: { tag: "bench-1", url: "about:blank", pluginId, entryId, title: "見取り図" } }), close: async () => ({ ok: true }),
            call: async () => ({ ok: false, error: { code: "worker_unavailable" } }), renderAllowed: async () => true, onEvent: () => () => {}, onClosed: () => () => {} };
        w.kei.studio.bench = { pick: async () => { entries = [{ pluginId: "me.plan", id: "plan", title: "見取り図", slot: "renderer" }]; return { ok: true, value: { ...entries[0], file: "/x/plan.html" } }; }, clear: async () => (entries = [], { ok: true }) };
    } });
    await wait(150);
    s.press("外部レンダラーを試す（作る人向け）…"); await wait(10);
    s.press("ページを選ぶ…"); await wait(60);
    s.press("描かせる"); await wait(60);
    const frame = s.d.querySelector(".stage-wrap #kei-external-stage iframe");
    assert.ok(frame, "the page is in the picture's place");
    assert.equal(frame.getAttribute("sandbox"), "allow-scripts allow-forms", "the same sandbox as in Kei");
    s.w.dispatchEvent(new s.w.MessageEvent("message", { data: { type: "kei:render-ready", id: "r1" }, origin: "null", source: frame.contentWindow }));
    await wait(120);
    assert.ok(s.w.KeiContent.external().ready);
    assert.match(s.d.querySelector(".bench-log").textContent, /kei:render-ready/);
    assert.match(s.d.querySelector(".bench-json").textContent, /"api": 2/);
    s.press("止める"); await wait(40);
    assert.equal(s.w.KeiContent.external(), null, "back to the Universal Renderer");
    assert.equal(s.files.works.items[0].look, "universal.standard", "trying a renderer does not change the work");
    assert.deepEqual(s.errors, []);
    s.done();
});

// Windows report: the columns of the three tools could not be scrolled to the end. The area under the header must be
// exactly the rest of the window (minmax(0, 1fr), not 1fr), so the columns inside scroll instead of stretching it.
test("studio layout: the columns scroll inside the window, centred screens stay reachable", () => {
    const css = fs.readFileSync(path.join(APP, "studio/studio.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = sel => (new RegExp(`(^|\\n)${sel.replace(/[.#]/g, m => "\\" + m)}\\s*\\{([^}]*)\\}`).exec(css) ?? [])[2] ?? "";
    assert.match(rule("body"), /grid-template-rows:\s*56px minmax\(0,\s*1fr\)/);
    assert.match(rule("#view"), /min-height:\s*0/);
    assert.match(rule(".render"), /grid-template-rows:\s*minmax\(0,\s*1fr\)/);
    assert.match(rule(".render"), /height:\s*100%/);
    assert.match(rule(".rail, .panel"), /overflow-y:\s*auto/);
    for (const sel of [".home", ".welcome", ".soon"]) assert.match(rule(sel), /place-content:\s*safe center/, sel);
});

test("studio header: undo and redo arrows with what they do, Ctrl+Z (not in text fields), a refused undo said plainly, and approvals", async () => {
    const history = { state: { undo: { label: "見た目「夕暮れ」を変える", seq: 4 }, redo: null, steps: 1 },
        proposals: [{ id: "p-1", actor: "cli:tools", label: "作品「読書」を消す", reasons: ["destructive"], commands: [], changes: [] }] };
    const s = await studio("render", { files: { works: { active: null, items: [] } }, history });
    const [undo, redo] = s.d.querySelectorAll(".history button");
    assert.equal(undo.disabled, false);
    assert.equal(undo.title, "元に戻す：見た目「夕暮れ」を変える（Ctrl+Z）");
    assert.equal(redo.disabled, true);
    // The approval note: who, what and why, with 許可 / 却下; "確認待ち" stays while one is left.
    assert.match(s.d.getElementById("toast").textContent, /コマンド toolsが「作品「読書」を消す」をしようとしています（消す）/);
    assert.equal(s.d.querySelector(".waiting").textContent, "確認待ち 1");
    s.press("却下する"); await wait(30);
    assert.deepEqual(s.hist.at(-1), ["reject", "p-1"]);
    assert.equal(s.d.querySelector(".waiting").hidden, true);
    undo.click(); await wait(30);
    assert.match(s.d.getElementById("toast").textContent, /元に戻しました：見た目「夕暮れ」を変える/);
    s.d.body.dispatchEvent(new s.w.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    s.d.body.dispatchEvent(new s.w.KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true, bubbles: true }));
    const field = s.d.createElement("input"); s.d.body.append(field);
    field.dispatchEvent(new s.w.KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    await wait(30);
    assert.deepEqual(s.hist.filter(x => typeof x === "string"), ["undo", "undo", "redo"], "a text field keeps its own undo");
    // Refused because Kei changed the same thing afterwards.
    history.undo = { ok: false, error: { code: "undo_conflict", message: "作品「読書」" } };
    undo.click(); await wait(30);
    assert.match(s.d.getElementById("toast").textContent, /戻せませんでした。作品「読書」は、Kei など別の場所で、あとから変わっています。/);
    // The state follows the core.
    s.emit("history", { undo: null, redo: { label: "x", seq: 5 }, steps: 0 });
    assert.equal(undo.disabled, true); assert.equal(redo.disabled, false);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio header: what an agent just did is shown with 戻す, which takes back that agent's step", async () => {
    const s = await studio("render", { files: { works: { active: null, items: [] } }, history: { state: { undo: null, redo: null, steps: 0 } } });
    s.emit("activity", { actor: "agent:claude-code", label: "作品「読書」を変える", seq: 7, kind: null });
    assert.match(s.d.getElementById("toast").textContent, /claude-code：作品「読書」を変える/);
    s.press("戻す"); await wait(30);
    assert.deepEqual(s.hist.at(-1), ["undoOf", "agent:claude-code"]);
    assert.match(s.d.getElementById("toast").textContent, /戻しました：作品「読書」を変える/);
    // The agent undoing its own step is not news.
    s.emit("activity", { actor: "agent:claude-code", label: "x", kind: "undo" });
    assert.match(s.d.getElementById("toast").textContent, /戻しました/);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio scene: パッケージにする — checked first (made anyway when asked), then saved as a zip or put into Kei; a package's work is taken into one's own", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "図書館", character: "kei", scene: "a.room/library", performances: ["b.moves/reading"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const shipped = { kind: "kei-work", format: 1, title: "届いた作品", character: "kei", scene: "a.room/library", performances: ["b.moves/reading"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} }, layout: { pieces: { chair: { at: [1, 0, 1] } }, items: [], places: {} } };
    const packs = [...ROOM, { id: "c.gift", version: "1.0.0", title: "贈り物", author: "C", missing: [], characters: [], motions: [], props: [], performances: [], looks: [], wearables: [], scenes: [],
        works: [{ id: "c.gift/afternoon", title: "届いた作品", work: shipped }], fits: { kei: { armSpread: 3 } }, bindings: { rules: {}, objects: {}, roles: {} } }];
    const asked = [];
    const s = await studio("scene", { packs, files: { works: { active: "w1", items: [work] }, fits: {} }, setup: w => {
        w.kei.studio.package = {
            build: async spec => (asked.push(["build", spec]), spec.force ? { ok: true, value: { id: "me.studio-x", version: "1.0.0", title: spec.title, works: [{ title: "図書館" }], copied: [{}], requires: [{ id: "a.room", version: "1.0.0" }], checks: { ok: false }, notes: ["キャラクターのライセンスを確かめてください"] } }
                : { ok: false, error: { code: "build_blocked", message: "図書館：配置：「armchair」と「lectern」が重なっています" } }),
            save: async (id, v) => (asked.push(["save", id, v]), { ok: true, value: { file: "me.studio-x-1.0.0.zip" } }),
            install: async (id, v) => (asked.push(["install", id, v]), { ok: true, value: { status: "applied" } }),
        };
        w.requestAnimationFrame = f => setTimeout(f, 30);
    } });
    await wait(200);
    s.d.querySelector(".panel details.menu").open = true;
    s.press("パッケージにする…"); await wait();
    assert.equal(s.d.querySelector(".welcome h2").textContent, "パッケージにする");
    assert.equal(s.d.querySelector(".welcome input[type=checkbox]").checked, true, "the work on screen is chosen");
    s.press("確かめて作る"); await wait(20);
    assert.match(s.d.querySelector(".welcome").textContent, /「armchair」と「lectern」が重なっています/);
    s.press("それでも作る"); await wait(20);
    assert.equal(asked[1][1].force, true);
    assert.deepEqual(asked[1][1].works, ["w1"]);
    assert.match(s.d.querySelector(".welcome h2").textContent, /「図書館」1\.0\.0 を作りました/);
    assert.match(s.d.querySelector(".welcome").textContent, /受け取る人に要るパーツ：a\.room 1\.0\.0/);
    s.press("zip を保存…"); await wait(); s.press("Kei に入れて試す"); await wait();
    assert.deepEqual(asked.slice(2), [["save", "me.studio-x", "1.0.0"], ["install", "me.studio-x", "1.0.0"]]);
    assert.match(s.d.getElementById("toast").textContent, /Kei のパーツに入れました/);
    // The new-work screen offers the package's work; taking it copies it (with its layout) and its character's fit.
    s.press("閉じる"); await wait();
    s.press("＋ 新しい作品…"); await wait();
    assert.match(s.d.querySelector(".welcome").textContent, /パッケージに入っている作品から/);
    [...s.d.querySelectorAll(".welcome .sample")].find(b => b.textContent.includes("届いた作品")).click(); await wait(80);
    const mine = s.files.works.items.find(x => x.title === "届いた作品");
    assert.ok(mine && mine.id !== "w1");
    assert.deepEqual(mine.layout, shipped.layout);
    assert.equal(s.files.fits.kei.armSpread, 3, "the fit came with it (in Kei's clean form)");
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio model: posing by hand — handles drag (ends reach), a joint turned, a face, keys in time, saved and made a motion", async () => {
    const STAGE_PACK = { id: "kei.studio-stage", version: "1.0.0", title: "試着室", missing: [], builtin: true, characters: [], motions: [], props: [], wearables: [], looks: [],
        scenes: [{ id: "kei.studio-stage/fitting-room", title: "試着室", file: "f.glb", home: "anchor.stand.center", camera: "camera.full", anchors: [], cameras: [], objects: [] }],
        performances: ["stand", "sit", "hold"].map(n => ({ id: `kei.studio-stage/${n}`, title: n, anchor: { type: n === "stand" ? "stand" : "seat" }, motion: { loop: "kei.official-office/idle" } })) };
    const OFFICE = { id: "kei.official-office", version: "1.0.0", title: "公式", missing: [], builtin: true, characters: [], scenes: [], performances: [], wearables: [], looks: [],
        motions: [{ id: "kei.official-office/idle", title: "待つ", file: "i.vrma", loop: true }], props: [{ id: "kei.official-office/book", title: "本", file: "b.glb" }] };
    const calls = [], saved = [], frames = [];
    const s = await studio("model", { packs: [STAGE_PACK, OFFICE], setup: w => {
        let pose = { hips: [0, 0.9, 0], bones: {}, expressions: {} }, posing = false;
        const euler = {};
        const T = { Vector3: class { constructor(x = 0, y = 0, z = 0) { Object.assign(this, { x, y, z }); } add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; } clone() { return new T.Vector3(this.x, this.y, this.z); } addScaledVector() { return this; } } };
        w.KeiGenericStageModule = { createStage: () => ({
            resize() {}, start() {}, setLook: () => ({ ok: true }), setTime() {}, loadScene: async () => ({}), defineMotion: async () => ({}), defineProp: async () => ({}), defineWearable: async () => ({}),
            setCharacter: async () => ({ version: "1", expressions: ["happy", "sad"] }), expressions: () => ["happy", "sad"], perform: () => true, face: () => true, setFit: () => true, wear: () => true, tryMotion: () => true,
            three: T, camera: { position: { copy() { return { addScaledVector() {} }; } }, lookAt() {}, updateProjectionMatrix() {} },
            vrm: () => ({ humanoid: { getNormalizedBoneNode: () => ({ getWorldPosition: () => new T.Vector3(0, 1.4, 0) }) }, scene: { rotation: { y: 0 }, getWorldPosition: () => new T.Vector3() }, meta: { authors: ["K"] } }),
            poseBegin: () => (calls.push("begin"), posing = true), poseEnd: () => { calls.push("end"); posing = false; }, posing: () => posing,
            poseHandles: () => [{ name: "rightHand", kind: "ik", x: 200, y: 100, visible: true }, { name: "rightLowerArm", kind: "fk", x: 180, y: 140, visible: true }, { name: "hips", kind: "move", x: 150, y: 200, visible: true }],
            poseDrag: (name, x, y) => { calls.push(["drag", name, x, y]); pose.bones.rightUpperArm = [0, 0, -0.5, 0.86]; return true; },
            poseBoneOf: name => euler[name] ?? [0, 0, 0], poseBoneEuler: (name, deg) => { calls.push(["turn", name, ...deg]); euler[name] = deg; return true; },
            poseFace: (n, v) => { calls.push(["face", n, v]); pose.expressions[n] = v; return true; },
            poseGet: () => JSON.parse(JSON.stringify(pose)), poseSet: p => (pose = p, true), posePlay: (clip, t) => (calls.push(["play", +t.toFixed(2)]), true), poseRest: () => ({ hips: [0, 0.9, 0], rightUpperArm: [-0.1, 0.3, 0] }) }) };
        w.kei.studio.workshop = async () => ({ ok: true, value: { id: "me.workshop", parts: [] } });
        w.kei.studio.clips = async () => ({ ok: true, value: saved.map(x => x[1]) });
        w.kei.studio.clipSave = async (id, clip) => (saved.push([id, plain(clip)]), { ok: true, value: { status: "applied" } });
        w.kei.studio.clipExport = async (id, loop) => (calls.push(["export", id, loop]), { ok: true, value: { motion: "me.workshop/wave", title: "手を振る" } });
        w.requestAnimationFrame = f => (frames.push(f), frames.length);
        w.confirm = () => true;
    } });
    const frame = () => { const run = frames.splice(0); for (const f of run) f(performance.now()); };
    await wait(200);
    s.press("ポーズ・動き"); await wait(30);
    assert.equal(s.d.querySelector(".panel h2").textContent, "ポーズ・動き");
    assert.ok(calls.includes("begin"));
    frame();
    const dots = [...s.d.querySelectorAll(".pose-dot")];
    assert.deepEqual(dots.map(d => [d.dataset.name, d.className.replace(/\s*is-on/, "")]), [["rightHand", "pose-dot is-ik"], ["rightLowerArm", "pose-dot is-fk"], ["hips", "pose-dot is-move"]]);
    assert.equal(dots[0].style.left, "200px");
    // Drag the right hand: the end reaches.
    for (const [type, x, y] of [["pointerdown", 200, 100], ["pointermove", 230, 60], ["pointerup", 230, 60]]) dots[0].dispatchEvent(new s.w.MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
    assert.deepEqual(calls.find(c => c[0] === "drag"), ["drag", "rightHand", 230, 60]);
    // The elbow handle chooses the joint: three sliders turn it.
    dots[1].dispatchEvent(new s.w.MouseEvent("pointerdown", { bubbles: true })); await wait();
    assert.match(s.d.querySelector(".place-detail b").textContent, /右ひじ/);
    const sliders = [...s.d.querySelectorAll(".place-detail input[type=range]")];
    sliders[0].value = "45"; sliders[0].dispatchEvent(new s.w.Event("input"));
    assert.deepEqual(calls.filter(c => c[0] === "turn").at(-1), ["turn", "rightLowerArm", 45, 0, 0]);
    // A face, then two keys (0 s and 1 s).
    const strength = [...s.d.querySelectorAll(".panel .field input[type=range]")].find(i => i.closest(".field").textContent.includes("強さ"));
    strength.value = "80"; strength.dispatchEvent(new s.w.Event("input"));
    assert.deepEqual(calls.filter(c => c[0] === "face").at(-1), ["face", "happy", 0.8]);
    s.press("＋ キー（0.00 秒）"); await wait();
    const time = s.d.querySelector("#pose-time"); time.value = "1"; time.dispatchEvent(new s.w.Event("input")); time.dispatchEvent(new s.w.Event("change")); await wait();
    s.press("＋ キー（1.00 秒）"); await wait();
    assert.deepEqual([...s.d.querySelectorAll(".key-row .key")].map(k => k.textContent), ["0.00", "1.00"]);
    const title = s.d.querySelector("input[aria-label='動きの名前']"); title.value = "手を振る"; title.dispatchEvent(new s.w.Event("change"));
    s.press("モーションにする"); await wait(40);
    assert.equal(saved.length, 1);
    const clip = saved[0][1];
    assert.equal(clip.title, "手を振る");
    assert.deepEqual(clip.keys.map(k => k.t), [0, 1]);
    assert.deepEqual(clip.keys[1].bones.rightUpperArm, [0, 0, -0.5, 0.86]);
    assert.deepEqual(clip.rest.hips, [0, 0.9, 0], "the body it was made on goes with it (for the VRMA)");
    assert.deepEqual(calls.find(c => c[0] === "export"), ["export", saved[0][0], false]);
    assert.match(s.d.getElementById("toast").textContent, /自分のモーションにしました/);
    s.press("ポーズを終える"); await wait();
    assert.ok(calls.includes("end"));
    assert.equal(s.d.querySelector(".pose-handles").hidden, true);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio agent: asked in words, it shows its tools and pictures, asks before an outside tool, and runs a workflow step; the key goes to the OS keychain", async () => {
    const calls = [], listeners = {};
    let workflow = null, testReply = null;
    // A stand-in for the core's profiles (the real ones are tested in core.test.js), with the real list of kinds.
    const { KINDS } = require("../../app/src/core/llm");
    const kinds = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, { label: v.label, url: v.url, models: v.models, key: v.key !== false, note: v.note ?? null, wire: v.wire }]));
    let profiles = [{ id: "main", name: "メイン", provider: "openai", model: "local-model", baseUrl: "http://127.0.0.1:1234/v1" }], active = "main", servers = [{ id: "blender", name: "Blender MCP", trusted: false }];
    const state = () => ({ ok: true, value: { agent: profiles.find(x => x.id === active) ?? null, profiles, active, kinds, mcpServers: servers } });
    const s = await studio("agent", { setup: w => {
        const steps = ["model", "motion", "room"].map((id, i) => ({ id, title: ["キャラクターを確かめる", "動きと表情", "部屋・照明・カメラ"][i], status: "waiting", gates: [], review: i === 2 }));
        w.kei.studio.agent = {
            call: async (method, params) => {
                calls.push([method, params]);
                if (method === "agent.settings") return state();
                if (method === "agent.configure") { if (params.profiles) profiles = plain(params.profiles); if (params.active) active = params.active; if (params.mcpServers) servers = params.mcpServers; return state(); }
                if (method === "agent.start") return { ok: true, value: { run: "a-1" } };
                if (method === "agent.answer") return { ok: true, value: { ok: true, decision: params.decision, permissionMode: params.decision === "allow_all" ? "allow_all" : "ask" } };
                if (method === "agent.permissions") return { ok: true, value: { permissionMode: params.mode } };
                if (method === "agent.test") return testReply ?? { ok: true, value: { ok: true, text: "OK", ms: 420, model: "deepseek-chat" } };
                // The server's own list (asked with the key as typed); Codex: what this computer's Codex knows.
                if (method === "agent.models") {
                    const pv = params.settings?.provider;
                    if (pv === "codex") return { ok: true, value: { models: [{ id: "gpt-5.5", label: "gpt-5.5" }, { id: "gpt-5-codex", label: "gpt-5-codex" }], source: "codex" } };
                    if (pv === "deepseek" && !params.settings.apiKey) return { ok: false, error: { code: "llm_key", message: "llm_key: 401 Authentication Fails (no such user)" } };
                    if (pv === "deepseek") return { ok: true, value: { models: [{ id: "deepseek-chat", label: "deepseek-chat" }, { id: "deepseek-v4-preview", label: "deepseek-v4-preview" }], source: "server" } };
                    return { ok: true, value: { models: [{ id: "local-model", label: "local-model" }, { id: "qwen3-32b", label: "qwen3-32b" }], source: "server" } };
                }
                if (method === "workflow.list") return { ok: true, value: workflow ? [{ id: workflow.id, goal: workflow.goal, status: "active", current: "model" }] : [] };
                if (method === "workflow.start") { workflow = { id: "w-1", goal: params.goal, steps }; return { ok: true, value: workflow }; }
                if (method === "workflow.get") return { ok: true, value: workflow };
                if (method === "workflow.run") { steps[0].status = "running"; steps[0].agentRun = "a-2"; return { ok: true, value: { agentRun: "a-2" } }; }
                if (method === "inbox.list") return { ok: true, value: [{ file: "blender-x.png", bytes: 3 }] };
                return { ok: true, value: {} };
            },
            key: async (provider, key) => (calls.push(["key", provider, key]), { ok: true, value: { set: key !== undefined ? Boolean(key) : false } }),
            onEvent: cb => (listeners.event = cb, () => {}), onWorkflow: cb => (listeners.workflow = cb, () => {}),
        };
    } });
    await wait(150);
    assert.match(s.d.querySelector(".talk-log").textContent, /作りたいものを書いてください/);
    const input = s.d.querySelector("textarea[aria-label='エージェントに頼むこと']");
    input.value = "図書館で読書する作品を作って"; s.press("頼む"); await wait(20);
    assert.deepEqual(plain(calls.find(c => c[0] === "agent.start")[1]), { goal: "図書館で読書する作品を作って", profile: "main", permissionMode: "ask" }, "the screen asks before risky steps by default");
    assert.equal(s.d.querySelector(".perm-seg .is-on").textContent, "実行前に確認");
    assert.equal(s.d.querySelector(".perm-pill").textContent, "確認モード");
    assert.equal(s.d.querySelector("button.btn.primary[disabled]")?.textContent, "頼む", "one request at a time");
    const ev = event => listeners.event({ run: "a-1", event });
    ev({ type: "tool", name: "work_create", args: "{}" });
    ev({ type: "result", name: "render_capture", pictures: [{ mime: "image/jpeg", data: "QUJD" }] });
    ev({ type: "ask", ask: "q1", server: "blender", tool: "execute_blender_code", risk: "exec", args: "{\"code\":\"bpy.ops.object.delete()\"}" });
    const log = s.d.querySelector(".talk-log");
    assert.match(log.textContent, /作品を作る/);
    assert.equal(log.querySelector(".is-pictures img").src, "data:image/jpeg;base64,QUJD");
    assert.match(log.querySelector(".is-ask").textContent, /「blender」の execute_blender_code を使ってよいですか？.*コードを動かす.*bpy\.ops\.object\.delete/);
    [...log.querySelectorAll(".is-ask button")].find(b => b.textContent === "今回だけ許可").click(); await wait(10);
    assert.deepEqual(plain(calls.find(c => c[0] === "agent.answer")[1]), { run: "a-1", ask: "q1", decision: "allow" });
    // Kei's own tool waiting for a person: asked here with what it is and why; 全権限を付与 switches the run.
    ev({ type: "ask", ask: "q2", kind: "kei", proposal: "p-1", tool: "blender_run_script", label: "Blender でスクリプトを動かす", reasons: ["exec"], args: "{\"code\":\"import bpy\"}" });
    const keiCard = [...log.querySelectorAll(".is-ask")].at(-1);
    assert.match(keiCard.textContent, /Blender でスクリプトを動かす.*をしてよいですか？.*コードを動かす/);
    [...keiCard.querySelectorAll("button")].find(b => b.textContent === "全権限を付与").click(); await wait(10);
    assert.deepEqual(plain(calls.filter(c => c[0] === "agent.answer").at(-1)[1]), { run: "a-1", ask: "q2", decision: "allow_all" });
    assert.equal(s.d.querySelector(".perm-pill").textContent, "⚡ 全権限を付与中");
    // And back to asking from the bar (saved as the setting).
    [...s.d.querySelectorAll(".perm-seg button")].find(b => b.textContent === "実行前に確認").click(); await wait(10);
    assert.deepEqual(plain(calls.filter(c => c[0] === "agent.permissions").at(-1)[1]), { mode: "ask", persist: true });
    ev({ type: "text", text: "作りました。" }); ev({ type: "done", text: "作りました。" });
    assert.equal(input.disabled, false);
    // A failed run sends no "done": the box opens again all the same.
    input.value = "もう一度"; s.press("頼む"); await wait(20);
    assert.equal(input.disabled, true);
    ev({ type: "error", code: "llm_error", message: "llm_error: 400 bad request" });
    assert.equal(input.disabled, false, "not locked after an error");
    assert.match(log.textContent, /止まりました：llm_error/);
    // The model and its key: the key goes to the keychain, never into settings.
    s.d.querySelectorAll(".panel details.more-settings")[0].open = true;
    s.d.querySelector("input[aria-label='API キー']").value = "sk-test";
    [...s.d.querySelectorAll(".panel button")].find(b => b.textContent === "保存").click(); await wait(20);
    assert.equal(JSON.stringify(calls.find(c => c[0] === "agent.configure")[1]).includes("sk-test"), false);
    assert.deepEqual(calls.find(c => c[0] === "key" && c[2])?.slice(1), ["profile:main", "sk-test"], "kept for this profile");
    assert.match(s.d.querySelector(".panel").textContent, /受け入れ箱（1）/);
    // The models are the server's: listed with the URL and key as set; nothing is typed.
    const modelBox = () => s.d.querySelector("select[aria-label='モデル']");
    await wait(30);
    assert.deepEqual([...modelBox().options].map(o => o.value), ["local-model", "qwen3-32b"]);
    assert.equal(modelBox().value, "local-model", "the saved one is chosen");
    assert.equal(s.d.querySelector("input[aria-label='モデル名']"), null, "no box to type a name in");
    // DeepSeek: its URL said; without a key, why there is no list; the key typed brings the list (not saved yet).
    const kind = s.d.querySelector("select[aria-label='AI の種類']");
    kind.value = "deepseek"; kind.dispatchEvent(new s.w.Event("change")); await wait(30);
    assert.match(s.d.querySelector("input[aria-label='URL']").placeholder, /api\.deepseek\.com/);
    assert.deepEqual(calls.filter(c => c[0] === "key" && c[2] === undefined).at(-1).slice(1), ["deepseek", undefined], "its own key state is asked");
    assert.match(s.d.querySelector(".model-state").textContent, /API キーを入れると/);
    const keyBox = s.d.querySelector("input[aria-label='API キー']");
    keyBox.value = "  sk-ds  "; keyBox.dispatchEvent(new s.w.Event("input")); await wait(800);
    assert.equal(plain(calls.filter(c => c[0] === "agent.models").at(-1)[1]).settings.apiKey, "sk-ds", "listed with the key as typed");
    assert.deepEqual([...modelBox().options].map(o => o.value), ["deepseek-chat", "deepseek-v4-preview"], "whatever the server has, not a fixed list");
    assert.match(s.d.querySelector(".model-state").textContent, /2 個のモデル/);
    modelBox().value = "deepseek-chat"; modelBox().dispatchEvent(new s.w.Event("change"));
    [...s.d.querySelectorAll(".panel button")].find(b => b.textContent === "接続テスト").click(); await wait(30);
    assert.deepEqual(calls.find(c => c[0] === "key" && c[2] === "sk-ds")?.slice(1), ["profile:main", "sk-ds"], "the key is trimmed");
    assert.match(s.d.querySelector(".test-state").textContent, /つながりました（0\.4 秒・「OK」）/);
    testReply = { ok: false, error: { code: "llm_error", message: "llm_error: 404 not found" } };
    [...s.d.querySelectorAll(".panel button")].find(b => b.textContent === "接続テスト").click(); await wait(30);
    assert.match(s.d.querySelector(".test-state").textContent, /URL かモデル名が違います/);
    assert.deepEqual(profiles.map(x => [x.id, x.provider, x.model]), [["main", "deepseek", "deepseek-chat"]], "the test saved the profile first");
    // A second setting: Codex (signed in with ChatGPT) — no key, no URL, its note; the request box offers both.
    s.press("＋ 新しい設定"); await wait(30);
    assert.equal(profiles.length, 2);
    s.d.querySelector("input[aria-label='設定の名前']").value = "Codex";
    const kind2 = s.d.querySelector("select[aria-label='AI の種類']"); kind2.value = "codex"; kind2.dispatchEvent(new s.w.Event("change")); await wait(10);
    assert.equal(s.d.querySelector("input[aria-label='API キー']").hidden, true);
    assert.equal(s.d.querySelector("input[aria-label='URL']").hidden, true);
    assert.match(s.d.querySelector(".panel").textContent, /codex login/);
    await wait(30);
    assert.deepEqual([...modelBox().options].map(o => [o.value, o.textContent]), [["", "Codex の既定"], ["gpt-5.5", "gpt-5.5"], ["gpt-5-codex", "gpt-5-codex"]], "this computer's Codex models");
    [...s.d.querySelectorAll(".panel button")].find(b => b.textContent === "保存").click(); await wait(30);
    assert.deepEqual([profiles[1].name, profiles[1].provider, profiles[1].model], ["Codex", "codex", ""]);
    const chooser = s.d.querySelector("select[aria-label='使う設定']");
    assert.equal(chooser.hidden, false);
    assert.deepEqual([...chooser.options].map(o => o.textContent), ["メイン", "Codex"]);
    chooser.value = profiles[1].id; chooser.dispatchEvent(new s.w.Event("change"));
    input.value = "Codex でやって"; s.press("頼む"); await wait(20);
    assert.deepEqual(plain(calls.filter(c => c[0] === "agent.start").at(-1)[1]), { goal: "Codex でやって", continue: "a-1", profile: profiles[1].id, permissionMode: "ask" }, "no model name is needed for Codex");
    ev({ type: "done", text: "" });
    // Fine settings: headers as lines, a proxy, a temperature.
    const pick = s.d.querySelector("select[aria-label='編集する設定']"); pick.value = "main"; pick.dispatchEvent(new s.w.Event("change")); await wait(10);
    s.d.querySelector("textarea[aria-label='追加のヘッダー']").value = "HTTP-Referer: https://kei.example\nX-Title:  Kei";
    s.d.querySelector("input[aria-label='プロキシ']").value = "http://proxy.local:8080";
    s.d.querySelector("input[aria-label='温度']").value = "0.4";
    [...s.d.querySelectorAll(".panel button")].find(b => b.textContent === "保存").click(); await wait(30);
    assert.deepEqual(plain(profiles[0].headers), { "HTTP-Referer": "https://kei.example", "X-Title": "Kei" });
    assert.deepEqual([profiles[0].proxy, profiles[0].temperature], ["http://proxy.local:8080", "0.4"]);
    // A workflow: its steps, and a step given to the agent.
    input.value = "窓辺で一息つくケイ"; s.press("＋ 作品を一から作る（手順）"); await wait(30);
    assert.deepEqual([...s.d.querySelectorAll(".rail .step")].map(b => b.textContent), ["キャラクターを確かめるまだ", "動きと表情まだ", "部屋・照明・カメラまだ"]);
    s.press("エージェントにまかせる"); await wait(30);
    assert.deepEqual(plain(calls.find(c => c[0] === "workflow.run")[1]), { run: "w-1", step: "model", profile: profiles[1].id, permissionMode: "ask" }, "the step uses the setting chosen beside 頼む");
    listeners.event({ run: "a-2", event: { type: "text", text: "ケイは VRM 1.0 です。" } });
    assert.match(log.textContent, /ケイは VRM 1\.0 です/);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio scene: a room made from numbers, the room's size per work, own things read in, and a free camera around the room", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "図書館", character: "kei", scene: "a.room/library", performances: ["b.moves/reading"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const calls = [];
    const s = await studio("scene", { packs: ROOM, files: { works: { active: "w1", items: [work] } }, setup: (w, stage) => {
        stage.places = [{ name: "anchor.stand.home", type: "stand", position: [0, 0, 0], yaw: 0, home: true }];
        let L = { pieces: {}, items: [], places: {} }, size = [1, 1];
        const extra = {
            setLayout: v => (L = v ? plain(v) : { pieces: {}, items: [], places: {} }, L), layout: () => plain({ ...L, ...(size[0] !== 1 || size[1] !== 1 ? { room: { scale: size } } : {}) }),
            layoutPick: () => null, layoutSelect() {}, layoutPieces: () => [], layoutItems: () => [], layoutHidden: () => [], layoutOverlaps: () => [],
            layoutSize: () => size, layoutResize: v => (calls.push(["resize", v]), size = v, true),
            freeCamera: on => (calls.push(["free", on]), on), freeView: v => calls.push(["view", v]), freeOrbit: (a, b) => calls.push(["orbit", Math.sign(a), Math.sign(b)]), freeZoom: f => calls.push(["zoom", f]), freePan: () => calls.push(["pan"]),
        };
        const create = w.KeiGenericStageModule.createStage;
        w.KeiGenericStageModule = { ...w.KeiGenericStageModule, createStage: (...a) => Object.assign(create(...a), extra) };
        w.kei.studio.roomMake = async (spec, scene) => (calls.push(["roomMake", plain(spec), scene]), { ok: true, value: { status: "applied", scene: "me.workshop/room-1" } });
        w.requestAnimationFrame = f => setTimeout(f, 30);
        w.kei.studio.pickPart = async kind => (calls.push(["pick", kind]), { ok: true, value: { token: "t1", title: "vase", bytes: new Uint8Array([1, 2]) } });
        w.kei.studio.keepPart = async (token, title) => (calls.push(["keep", token, title]), { ok: true, value: { part: { id: "me.workshop/vase", title } } });
        w.kei.studio.dropPart = async token => (calls.push(["drop", token]), { ok: true });
        w.KeiGenericStageModule.createPreview = () => ({ load: async () => ({ size: [0.2, 0.35, 0.2], triangles: 1200, meshes: 1, animations: 0 }), dispose: () => calls.push(["dispose"]) });
    } });
    await wait(200);
    const wrap = s.d.querySelector(".stage-wrap");
    // The free camera: on, a corner view; a drag turns it (not a click on the room), the wheel comes closer, views by name.
    s.press("自由に見る"); await wait(20);
    assert.deepEqual(calls.slice(0, 2), [["free", true], ["view", "corner"]]);
    assert.ok(wrap.classList.contains("is-free"));
    for (const [type, x, y] of [["pointerdown", 100, 100], ["pointermove", 160, 80], ["pointerup", 160, 80]]) wrap.dispatchEvent(new s.w.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }));
    assert.deepEqual(calls.find(c => c[0] === "orbit"), ["orbit", -1, -1]);
    wrap.dispatchEvent(new s.w.WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
    assert.deepEqual(calls.find(c => c[0] === "zoom"), ["zoom", 1.1]);
    await wait(); s.press("上"); assert.deepEqual(calls.at(-1), ["view", "top"]);
    s.press("演出のカメラに戻す"); await wait(20);
    assert.deepEqual(calls.filter(c => c[0] === "free").at(-1), ["free", false]);
    // The room's size for this work: wider by a slider, kept with the layout.
    s.press("配置を変える"); await wait(20);
    assert.match(s.d.querySelector(".panel").textContent, /部屋の大きさ（幅 100%・奥行き 100%）/);
    const width = s.d.querySelector("input[aria-label='幅']"); width.value = "150"; width.dispatchEvent(new s.w.Event("input"));
    assert.deepEqual(plain(calls.filter(c => c[0] === "resize").at(-1)), ["resize", [1.5, 1]]);
    width.dispatchEvent(new s.w.Event("change")); await wait(); s.press("保存"); await wait(40); 
    assert.deepEqual(s.files.works.items[0].layout.room, { scale: [1.5, 1] });
    // A thing of one's own read in, then a room made from numbers (and a work in it).
    // Looked at first: its size, then named and kept (nothing is kept on やめる).
    s.press("物（GLB）"); await wait(30);
    assert.deepEqual(calls.find(c => c[0] === "pick"), ["pick", "props"]);
    assert.ok(s.d.querySelector("canvas.thing-preview"));
    assert.match(s.d.querySelector(".preview-facts").textContent, /幅 20 cm・奥行き 20 cm・高さ 35 cm/);
    s.press("やめる"); await wait();
    assert.deepEqual(calls.filter(c => c[0] === "drop" || c[0] === "dispose"), [["drop", "t1"], ["dispose"]]);
    s.press("物（GLB）"); await wait(30);
    const nameBox = s.d.querySelector("input[aria-label='名前']"); nameBox.value = "花びん";
    s.press("入れる"); await wait(30);
    assert.deepEqual(calls.find(c => c[0] === "keep"), ["keep", "t1", "花びん"]);
    assert.match(s.d.getElementById("toast").textContent, /「花びん」を入れました/);
    s.press("部屋を作る"); await wait(20);
    const w2 = s.d.querySelector("input[aria-label='幅（m）']"); w2.value = "7"; w2.dispatchEvent(new s.w.Event("change"));
    s.press("L 字"); await wait();
    s.press("作る"); await wait(60);
    const made = calls.find(c => c[0] === "roomMake");
    assert.equal(made[1].width, 7); assert.equal(made[1].shape, "L"); assert.equal(made[2], null);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio model: worn and held things taken by hand — hover says so, a drag moves it (or onto another part), the card turns and sizes it, all in this character's fit", async () => {
    const STAGE_PACK = { id: "kei.studio-stage", version: "1.0.0", title: "試着室", missing: [], builtin: true, characters: [], motions: [], props: [], wearables: [], looks: [],
        scenes: [{ id: "kei.studio-stage/fitting-room", title: "試着室", file: "f.glb", home: "anchor.stand.center", camera: "camera.full", anchors: [], cameras: [], objects: [] }],
        performances: ["stand", "sit", "hold"].map(n => ({ id: `kei.studio-stage/${n}`, title: n, anchor: { type: n === "stand" ? "stand" : "seat" }, motion: { loop: "kei.official-office/idle" }, hold: [] })) };
    const OFFICE = { id: "kei.official-office", version: "1.0.0", title: "公式", missing: [], builtin: true, characters: [], scenes: [], performances: [], wearables: [], looks: [],
        motions: [{ id: "kei.official-office/idle", title: "待つ", file: "i.vrma", loop: true }], props: [{ id: "kei.official-office/book", title: "本", file: "b.glb" }] };
    const ACC = { id: "a.acc", version: "1.0.0", title: "小物", author: "D", missing: [], characters: [], scenes: [], performances: [], motions: [], props: [], looks: [],
        wearables: [{ id: "a.acc/hat", title: "ベレー帽", file: "h.glb", attach: "head-top" }] };
    const fitsWritten = [], drags = [], selects = [];
    let worn = [], target = "head-top";
    const s = await studio("model", { packs: [STAGE_PACK, OFFICE, ACC], setup: w => {
        w.KeiGenericStageModule = { createStage: () => ({
            resize() {}, start() {}, setLook: () => ({ ok: true }), setTime() {}, loadScene: async () => ({}), defineMotion: async () => ({}), defineProp: async () => ({}), defineWearable: async () => ({}),
            setCharacter: async () => ({ version: "1", expressions: [] }), expressions: () => [], perform: () => true, face: () => true, setFit: f => { if (f.wear?.["a.acc/hat"]?.attach) target = f.wear["a.acc/hat"].attach; return true; },
            wear: ids => (worn = [...ids], true), three: {}, camera: {}, vrm: () => null,
            attached: () => worn.map(id => ({ kind: "wear", id, target })),
            attachedPick: x => (worn.length && x < 200 ? { kind: "wear", id: worn[0], target } : null),
            attachedSelect: (kind, id) => (selects.push(kind ? id : null), true),
            attachedTargets: () => [{ name: "head-top", x: 50, y: 20, visible: true }, { name: "leftHand", x: 40, y: 120, visible: true }],
            attachedDrag: (kind, id, x, y) => { drags.push([x, y]); return x > 150 ? { kind, id, target: "leftHand", own: { attach: "leftHand", offset: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }, changed: true } : { kind, id, target, own: { offset: [0, 0.02, 0], rotation: [0, 0, 0], scale: 1 }, changed: false }; } }) };
        w.kei.studio.workshop = async () => ({ ok: true, value: { id: "me.workshop", parts: [] } });
        const set = w.kei.content.user.set;
        w.kei.content.user.set = async (n, v) => { if (n === "fits") fitsWritten.push(plain(v)); return set(n, v); };
        w.requestAnimationFrame = () => 0;
    } });
    await wait(100);
    s.d.querySelector(".wear-list input").click(); await wait(30);
    const canvas = s.d.querySelector("canvas#kei-generic-stage"), hint = s.d.querySelector(".stage-hint");
    const ev = (type, x, y, extra = {}) => canvas.dispatchEvent(new s.w.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0, ...extra }));
    // Hovering over the hat: the hand and the words say it can be taken.
    ev("pointermove", 100, 50);
    assert.equal(canvas.style.cursor, "grab");
    assert.match(hint.textContent, /「ベレー帽」：ドラッグで動かす/);
    // A short drag moves it: the fit keeps the offset; the parts it could go to are shown meanwhile.
    ev("pointerdown", 100, 50); ev("pointermove", 110, 60);
    assert.equal(s.d.querySelectorAll(".attach-dot").length, 2);
    assert.match(s.d.querySelector(".attach-dot.is-on").textContent, /頭の上/);
    ev("pointerup", 110, 60); await wait(400);
    assert.deepEqual(fitsWritten.at(-1).kei.wear["a.acc/hat"].offset, [0, 0.02, 0]);
    assert.equal(s.d.querySelector(".attach-targets").hidden, true);
    // The card: which part, turned, sized; dragged onto the left hand, it follows the hand.
    const card = s.d.querySelector(".item-card");
    assert.equal(card.hidden, false);
    assert.match(card.querySelector(".card-head").textContent, /ベレー帽/);
    const turn = card.querySelector("input[aria-label='回す']"); turn.value = "45"; turn.dispatchEvent(new s.w.Event("input")); await wait(400);
    assert.deepEqual(fitsWritten.at(-1).kei.wear["a.acc/hat"].rotation, [0, 45, 0]);
    ev("pointerdown", 100, 50); ev("pointermove", 180, 120); ev("pointerup", 180, 120); await wait(400);
    assert.equal(fitsWritten.at(-1).kei.wear["a.acc/hat"].attach, "leftHand");
    assert.match(s.d.getElementById("toast").textContent, /左手に付け替えました/);
    assert.equal(s.d.querySelector(".item-card select[aria-label='付ける場所']").value, "leftHand");
    // Put back, and a click on nothing lets go.
    s.press("最初に戻す"); await wait(400);
    assert.equal(fitsWritten.at(-1).kei.wear["a.acc/hat"], undefined);
    ev("pointerdown", 400, 50); ev("pointerup", 400, 50); await wait();
    assert.equal(s.d.querySelector(".item-card").hidden, true);
    assert.equal(selects.at(-1), null);
    assert.deepEqual(s.errors, []);
    s.done();
});

// ---- marks (docs/sdk/STUDIO-MARKS.md): Model, Scene and Render share them
function fakeMarks(w, log) {
    let list = [];
    const view = m => ({ ...m, state: m.status === "done" ? "done" : m.fix ? "fixed" : "open", part: m.target.area ? "範囲" : m.target.kind === "character" ? `${m.characterTitle}・${{ head: "頭" }[m.target.bone] ?? m.target.bone}` : m.target.title ?? m.target.label });
    w.kei.studio.marks = {
        call: async (method, p) => {
            log.push([method, plain(p)]);
            if (method === "mark.list") return { ok: true, value: list.map(view) };
            if (method === "mark.add") { const m = { id: `mark-${list.length + 1}-abc`, n: list.length + 1, rev: 1, status: "open", notes: [], ...plain(p) }; delete m.images; list.push(m); return { ok: true, value: { status: "applied", mark: view(m) } }; }
            if (method === "mark.update") { const m = list.find(x => x.id === p.id); Object.assign(m, p.status ? { status: p.status } : {}, p.color ? { color: p.color } : {}, p.label !== undefined ? { label: p.label || undefined } : {}); m.rev++; return { ok: true, value: { status: "applied", mark: view(m) } }; }
            if (method === "mark.remove") { list = list.filter(x => x.id !== p.id); return { ok: true, value: { status: "applied" } }; }
            return { ok: false, error: { code: "unknown" } };
        },
        ask: async ids => (log.push(["ask", ids]), { ok: true, value: { ids } }),
    };
    return { fix: (id, text) => { const m = list.find(x => x.id === id); m.fix = { text, by: "agent:kei-studio", at: 1 }; m.rev++; } };
}
const click = (s, el, x, y) => { for (const type of ["pointerdown", "pointerup", "click"]) el.dispatchEvent(new s.w.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 })); };

test("studio model: a mark on her head — マーク, a click, a comment; the pin follows her, its card asks Kei Agent; a click on the room is refused; the view does not turn meanwhile", async () => {
    const log = [], grabbed = [];
    let agentAnswers;
    const STAGE_PACK = { id: "kei.studio-stage", version: "1.0.0", title: "試着室", missing: [], builtin: true, characters: [], motions: [], props: [], wearables: [], looks: [],
        scenes: [{ id: "kei.studio-stage/fitting-room", title: "試着室", file: "f.glb", home: "anchor.stand.center", camera: "camera.full", anchors: [], cameras: [], objects: [] }],
        performances: [{ id: "kei.studio-stage/stand", title: "stand", anchor: { type: "stand" }, motion: { loop: "kei.official-office/idle" } }] };
    const OFFICE = { id: "kei.official-office", version: "1.0.0", title: "公式", missing: [], builtin: true, characters: [], scenes: [], performances: [], wearables: [], looks: [],
        motions: [{ id: "kei.official-office/idle", title: "待つ", file: "i.vrma", loop: true }], props: [{ id: "kei.official-office/book", title: "本", file: "b.glb" }] };
    const canvasRect = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 };
    const s = await studio("model", { packs: [STAGE_PACK, OFFICE], history: { state: { undo: null, redo: null } }, setup: w => {
        agentAnswers = fakeMarks(w, log);
        let headY = 150;
        w.KeiGenericStageModule = { createStage: canvas => {
            canvas.getBoundingClientRect = () => canvasRect;
            return {
                resize() {}, start() {}, setLook: () => ({ ok: true }), setTime() {}, loadScene: async () => ({}), defineMotion: async () => ({}), defineProp: async () => ({}), defineWearable: async () => ({}),
                setCharacter: async () => ({ version: "1", expressions: [] }), expressions: () => [], perform: () => true, face: () => true, setFit: () => true, wear: () => true, three: {}, vrm: () => null,
                camera: { position: { toArray: () => [0, 1.4, 2] }, quaternion: { toArray: () => [0, 0, 0, 1] }, fov: 35 }, renderer: { domElement: canvas },
                capture: () => "data:image/jpeg;base64,AAAA",
                attachedPick: () => (grabbed.push("orbit"), null),
                markPick: (x, y) => x < 400 ? { kind: "character", bone: "head", mesh: "Hair", material: "HairMat", point: [0, 1.5, 0], local: [0, 0.1, 0], normal: [0, 0, 1], distance: 2 } : { kind: "room", point: [1, 0, 1], local: [1, 0, 1] },
                // she moves (a pose): the pin goes with her head
                markLocate: t => ({ x: 200, y: headY, visible: true, hidden: false, found: t.kind === "character" }),
                moveHead: y => { headY = y; },
            };
        } };
        w.requestAnimationFrame = f => setTimeout(f, 20);
    } });
    await wait(150);
    const wrap = s.d.querySelector(".stage-wrap"), canvas = s.d.querySelector("canvas#kei-generic-stage");
    wrap.getBoundingClientRect = () => canvasRect;
    assert.ok(s.d.querySelector(".mark-dock .mark-toggle"), "the マーク button sits on the picture");
    // A click on the room in Model: not a place for a mark there.
    s.press("マーク"); await wait();
    assert.ok(wrap.classList.contains("is-marking"));
    assert.equal(s.d.querySelector(".mark-hint").hidden, false);
    click(s, canvas, 600, 500); await wait();
    assert.match(s.d.getElementById("toast").textContent, /キャラクターと、身に着ける物・持つ物/);
    assert.equal(s.d.querySelector(".mark-card"), null);
    // Still marking (a miss does not end it): on her head, a card says where, and takes the comment.
    assert.ok(wrap.classList.contains("is-marking"));
    click(s, canvas, 200, 150); await wait();
    assert.deepEqual(grabbed, [], "the view's own drag did not start");
    assert.equal(wrap.classList.contains("is-marking"), false, "one mark per press");
    const card = s.d.querySelector(".mark-card.is-new");
    assert.equal(card.querySelector("b").textContent, "ケイ・頭");
    card.querySelector("textarea").value = "前髪をもう少し短く";
    s.press("付ける"); await wait(80);
    const added = log.find(l => l[0] === "mark.add")[1];
    assert.equal(added.tool, "model"); assert.equal(added.character, "kei"); assert.equal(added.characterTitle, "ケイ");
    assert.equal(added.comment, "前髪をもう少し短く");
    assert.equal(added.target.bone, "head"); assert.equal(added.target.mesh, "Hair");
    assert.deepEqual(added.camera, { position: [0, 1.4, 2], quaternion: [0, 0, 0, 1], fov: 35 });
    await wait(60);
    let pin = s.d.querySelector(".mark-pin");
    assert.equal(pin.textContent, "1");
    assert.equal(pin.style.top, "150px");
    // She moves: the pin follows.
    assert.equal(s.d.querySelector(".mark-count").textContent, "マーク 1");
    // Its card (opened after it was put): ask Kei Agent.
    assert.match(s.d.querySelector(".mark-card").textContent, /前髪をもう少し短く/);
    s.press("エージェントに頼む"); await wait();
    assert.deepEqual(plain(log.find(l => l[0] === "ask")), ["ask", ["mark-1-abc"]]);
    assert.match(s.d.getElementById("toast").textContent, /Kei Agent に頼みました/);
    // The agent answers: the pin turns green, the card shows the answer and asks the person to check.
    agentAnswers.fix("mark-1-abc", "前髪を 1.5 cm 上げました。");
    s.emit("history", {}); await wait(80);
    pin = s.d.querySelector(".mark-pin");
    assert.ok(pin.classList.contains("is-fixed"), pin.className);
    assert.match(s.d.querySelector(".mark-card").textContent, /前髪を 1\.5 cm 上げました。/);
    s.press("直っている"); await wait(80);
    assert.deepEqual(log.filter(l => l[0] === "mark.update").map(l => l[1]), [{ id: "mark-1-abc", status: "done" }]);
    assert.equal(s.d.querySelector(".mark-pin"), null, "a closed mark is not shown unless asked");
    s.press("マーク 0"); await wait(30);
    s.d.querySelector(".mark-show-done input").click(); await wait(60);
    assert.ok(s.d.querySelector(".mark-pin.is-done"));
    assert.deepEqual(s.errors, []);
    s.done();
});

// A drag through these points (Shift: a box). Returns the outline drawn while dragging, or null.
const drag = (s, el, pts, { shift = false } = {}) => {
    const ev = (type, [x, y]) => el.dispatchEvent(new s.w.MouseEvent(type, { clientX: x, clientY: y, shiftKey: shift, bubbles: true, cancelable: true, button: 0 }));
    ev("pointerdown", pts[0]);
    for (const p of pts.slice(1)) ev("pointermove", p);
    const sk = s.d.querySelector(".mark-sketch:not(.is-ghost)");
    const during = sk && sk.style.display !== "none" ? sk.querySelector("path").getAttribute("d") : null;
    ev("pointerup", pts[pts.length - 1]); ev("click", pts[pts.length - 1]);
    return during;
};
const ringAt = (cx, cy, rx, ry, n = 40) => Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos(i / n * 2 * Math.PI), cy + ry * Math.sin(i / n * 2 * Math.PI)]);

test("studio scene: range marks — Shift+drag boxes the shelf and the chair, a free drag draws round them; the card names both, the outline is kept and drawn on the picture with the pin at its corner", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "図書館", character: "kei", scene: "a.room/library", performances: ["b.moves/reading"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const log = [], asked = [], drawn = [];
    const s = await studio("scene", { packs: ROOM, files: { works: { active: "w1", items: [work] } }, setup: w => {
        fakeMarks(w, log);
        const create = w.KeiGenericStageModule.createStage;
        w.KeiGenericStageModule = { ...w.KeiGenericStageModule, createStage: (...a) => Object.assign(create(...a), {
            camera: { position: { toArray: () => [0, 1, 3] }, quaternion: { toArray: () => [0, 0, 0, 1] }, fov: 35 },
            markPick: () => null,
            markPickArea: (...args) => (asked.push(args), { kind: "piece", key: "object.shelf", label: "本棚", movable: true, point: [1, 0.8, -2], local: [0, 0.8, 0],
                area: { form: "box", corners: [[0, 1, -2], [1, 1, -2], [1, 0, -2], [0, 0, -2]], local: [[-1, 1, 0], [0, 1, 0], [0, 0, 0], [-1, 0, 0]], size: [1, 1], parts: [{ kind: "piece", key: "object.shelf", label: "本棚", share: 0.6 }, { kind: "piece", key: "object.chair", label: "椅子", share: 0.4 }] } }),
            markPickShape: (pts, opts) => (drawn.push([pts, opts]), { kind: "piece", key: "object.chair", label: "椅子", movable: true, point: [2, 0.4, -2], local: [0, 0.4, 0],
                area: { form: "free", corners: pts.map(() => [0, 0, 0]), local: pts.map(() => [0, 0, 0]), size: [0.5, 0.5], parts: [{ kind: "piece", key: "object.chair", label: "椅子", share: 1 }] } }),
            markLocate: t => ({ x: 175, y: 160, visible: true, hidden: false, found: true, ...(t.area ? { outline: [[100, 100], [250, 100], [250, 220], [100, 220]] } : {}) }) }) };
        w.requestAnimationFrame = f => setTimeout(f, 30);
    } });
    await wait(250);
    const wrap = s.d.querySelector(".stage-wrap");
    s.press("マーク"); await wait();
    assert.match(s.d.querySelector(".mark-hint").textContent, /ドラッグで囲んで/);
    // A stroke that closes nothing: not a range.
    drag(s, wrap, [[100, 100], [200, 102], [300, 104]]); await wait();
    assert.match(s.d.getElementById("toast").textContent, /ぐるっと囲む/);
    assert.equal(asked.length + drawn.length, 0);
    const during = drag(s, wrap, [[100, 100], [180, 160], [250, 220]], { shift: true }); await wait();
    assert.equal(during, "M100 100 L250 100 L250 220 L100 220 Z", "Shift: a box, drawn while dragging");
    assert.deepEqual(plain(asked[0]), [100, 100, 250, 220, {}]);
    const card = s.d.querySelector(".mark-card.is-new");
    assert.equal(card.querySelector("b").textContent, "本棚・椅子のあたり");
    assert.ok(s.d.querySelector(".mark-sketch.is-ghost"), "the box stays while the comment is written");
    card.querySelector("textarea").value = "このあたりをもっと明るく";
    s.press("付ける"); await wait(120);
    const added = log.find(l => l[0] === "mark.add")[1];
    assert.equal(added.target.key, "object.shelf");
    assert.deepEqual(added.target.area.parts.map(p => p.key), ["object.shelf", "object.chair"]);
    assert.deepEqual(added.target.area.size, [1, 1]);
    assert.equal(s.d.querySelector(".mark-sketch.is-ghost"), null);
    const poly = s.d.querySelector(".mark-areas path.mark-area.is-box");
    assert.ok(poly, "the box is drawn on the picture");
    assert.equal(poly.getAttribute("d"), "M100 100 L250 100 L250 220 L100 220 Z");
    const pin = s.d.querySelector(".mark-pin.is-area");
    assert.equal([pin.style.left, pin.style.top].join(), "100px,100px", "the pin sits at the box's top-left corner");
    // A free shape: a ring drawn round the chair, fewer points, closed by itself; kept as drawn.
    s.press("マーク"); await wait();
    const free = drag(s, wrap, ringAt(400, 300, 60, 40)); await wait();
    assert.ok(free && free.split("L").length > 10 && free.endsWith("Z"), "the line is drawn while dragging, closed");
    assert.equal(asked.length, 1, "not a box");
    assert.ok(drawn[0], s.d.getElementById("toast").textContent + "/" + s.d.querySelector(".stage-wrap").className);
    const [pts, opts] = plain(drawn[0]);
    assert.ok(pts.length >= 8 && pts.length <= 48, String(pts.length));
    assert.deepEqual(opts, { form: "free" });
    assert.ok(pts.every(([x, y]) => Math.abs(Math.hypot((x - 400) / 60, (y - 300) / 40) - 1) < 0.08), "the points lie on the ring");
    assert.equal(s.d.querySelector(".mark-card.is-new b").textContent, "椅子のあたり");
    s.d.querySelector(".mark-card.is-new textarea").value = "椅子の色を明るく";
    s.press("付ける"); await wait(120);
    const added2 = log.filter(l => l[0] === "mark.add")[1][1];
    assert.equal(added2.target.area.form, "free");
    assert.equal(added2.target.area.corners.length, pts.length);
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio scene: arrows and lines — the 矢印 pen draws from the shelf to the floor (its tip on the floor), the 線 pen follows a drawn line; each is said in words, kept and drawn", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "図書館", character: "kei", scene: "a.room/library", performances: ["b.moves/reading"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const log = [], drawn = [];
    const s = await studio("scene", { packs: ROOM, files: { works: { active: "w1", items: [work] } }, setup: w => {
        fakeMarks(w, log);
        const create = w.KeiGenericStageModule.createStage;
        w.KeiGenericStageModule = { ...w.KeiGenericStageModule, createStage: (...a) => Object.assign(create(...a), {
            camera: { position: { toArray: () => [0, 1, 3] }, quaternion: { toArray: () => [0, 0, 0, 1] }, fov: 35 },
            markPick: () => null,
            markPickShape: (pts, opts) => {
                drawn.push([pts, opts]);
                const base = { kind: "piece", key: "object.shelf", label: "本棚", movable: true, point: [1, 0.8, -2], local: [0, 0.8, 0] };
                return opts.form === "arrow" ? { ...base, area: { form: "arrow", corners: [[1, 0.8, -2], [0, 0, 0]], size: [1, 0.8], length: 1.3, parts: [{ kind: "piece", key: "object.shelf", label: "本棚", share: 1 }], end: { kind: "piece", key: "floor", label: "床", point: [0, 0, 0], local: [0, 0, 0] } } }
                    : { ...base, area: { form: "line", corners: pts.map(() => [0, 0, 0]), size: [0.5, 0.1], length: 0.6, parts: [{ kind: "piece", key: "object.shelf", label: "本棚", share: 1 }] } };
            },
            markLocate: t => ({ x: 100, y: 100, visible: true, hidden: false, found: true, ...(t.area?.form === "arrow" ? { outline: [[100, 100], [300, 250]] } : t.area ? { outline: [[400, 100], [450, 120], [500, 100]] } : {}) }) }) };
        w.requestAnimationFrame = f => setTimeout(f, 30);
    } });
    await wait(250);
    const wrap = s.d.querySelector(".stage-wrap");
    s.press("マーク"); await wait();
    // The pens sit in the hint; choosing one does not put a mark.
    assert.deepEqual([...s.d.querySelectorAll(".mark-hint .mark-pen")].map(b => b.textContent), ["囲む", "矢印", "線", "文字"]);
    s.press("矢印"); await wait();
    assert.ok(wrap.classList.contains("is-marking"), "still marking");
    assert.match(s.d.querySelector(".mark-hint").textContent, /動かす先へドラッグ/);
    assert.equal(s.d.querySelector(".mark-pen.is-on").textContent, "矢印");
    // Too short.
    drag(s, wrap, [[100, 100], [105, 106]]); await wait();
    assert.match(s.d.getElementById("toast").textContent, /もう少し長く/);
    const during = drag(s, wrap, [[100, 100], [180, 160], [220, 190], [300, 250]]); await wait();
    assert.match(during, /^M100 100 L300 250 M\d+ \d+ L300 250 L\d+ \d+$/, "a straight arrow with its head, while dragging");
    assert.deepEqual(plain(drawn[0]), [[[100, 100], [300, 250]], { form: "arrow" }]);
    assert.equal(s.d.querySelector(".mark-card.is-new b").textContent, "本棚から床へ");
    s.d.querySelector(".mark-card.is-new textarea").value = "本棚をここに動かして";
    s.press("付ける"); await wait(120);
    const arrow = log.filter(l => l[0] === "mark.add")[0][1];
    assert.equal(arrow.target.area.form, "arrow"); assert.equal(arrow.target.area.end.key, "floor");
    const head = s.d.querySelector(".mark-areas path.mark-area.is-arrow");
    assert.ok(head && /^M100 100 L300 250 M/.test(head.getAttribute("d")), head?.getAttribute("d"));
    assert.equal([s.d.querySelector(".mark-pin.is-area").style.left, s.d.querySelector(".mark-pin.is-area").style.top].join(), "100px,100px", "the pin at the arrow's start");
    // A line: the 線 pen; the drawn points, fewer; not closed.
    s.press("マーク"); await wait();
    assert.equal(s.d.querySelector(".mark-pen.is-on").textContent, "矢印", "the pen chosen is kept");
    s.press("線"); await wait();
    const wobble = Array.from({ length: 40 }, (_, i) => [400 + i * 3, 100 + 20 * Math.sin(i / 6)]);
    const lineDuring = drag(s, wrap, wobble); await wait();
    assert.ok(lineDuring && !lineDuring.endsWith("Z"), "an open line");
    const [pts, opts] = plain(drawn[1]);
    assert.deepEqual(opts, { form: "line" });
    assert.ok(pts.length >= 3 && pts.length < 40, String(pts.length));
    assert.deepEqual(pts[0], [400, 100]); assert.deepEqual(pts[pts.length - 1], wobble[wobble.length - 1].map(Math.round));
    assert.equal(s.d.querySelector(".mark-card.is-new b").textContent, "本棚に沿った線");
    s.d.querySelector(".mark-card.is-new textarea").value = "この縁をまっすぐに";
    s.press("付ける"); await wait(120);
    assert.equal(log.filter(l => l[0] === "mark.add")[1][1].target.area.form, "line");
    const line = s.d.querySelector(".mark-areas path.mark-area.is-line");
    assert.equal(line.getAttribute("d"), "M400 100 L450 120 L500 100");
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio scene: words and colours — the 文字 pen puts words on the picture (they are the comment when none is written), a colour is chosen and kept, and both are changed from the mark's card", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "図書館", character: "kei", scene: "a.room/library", performances: ["b.moves/reading"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const log = [];
    const s = await studio("scene", { packs: ROOM, files: { works: { active: "w1", items: [work] } }, setup: w => {
        fakeMarks(w, log);
        const create = w.KeiGenericStageModule.createStage;
        w.KeiGenericStageModule = { ...w.KeiGenericStageModule, createStage: (...a) => Object.assign(create(...a), {
            camera: { position: { toArray: () => [0, 1, 3] }, quaternion: { toArray: () => [0, 0, 0, 1] }, fov: 35 },
            markPick: () => ({ kind: "piece", key: "object.lamp", label: "ランプ", movable: true, point: [1, 1, -2], local: [0, 0.5, 0] }),
            markLocate: () => ({ x: 300, y: 200, visible: true, hidden: false, found: true }) }) };
        w.requestAnimationFrame = f => setTimeout(f, 30);
    } });
    await wait(250);
    const wrap = s.d.querySelector(".stage-wrap"), BLUE = "#2f6fdb";
    s.press("マーク"); await wait();
    s.press("文字"); await wait();
    assert.match(s.d.querySelector(".mark-hint").textContent, /文字を書きたい所/);
    // A press with the 文字 pen is a place for words, even if the mouse moved a little.
    drag(s, wrap, [[300, 200], [340, 230]]); await wait();
    const card = s.d.querySelector(".mark-card.is-new");
    const label = card.querySelector(".mark-label-input");
    assert.equal(s.d.activeElement, label, "the words first");
    assert.ok(card.querySelector(".mark-label-input").compareDocumentPosition(card.querySelector("textarea")) & s.w.Node.DOCUMENT_POSITION_FOLLOWING, "then the comment");
    assert.deepEqual([...card.querySelectorAll(".mark-swatch")].map(b => b.getAttribute("aria-label")), ["赤", "オレンジ", "黄", "緑", "青", "紫", "黒"]);
    assert.equal(card.querySelector(".mark-swatch.is-on").dataset.color, "red");
    card.querySelector('.mark-swatch[data-color="blue"]').click(); await wait();
    assert.equal(card.querySelector(".mark-swatch.is-on").dataset.color, "blue");
    label.value = "もっと明るく";
    s.press("付ける"); await wait(120);
    const added = log.find(l => l[0] === "mark.add")[1];
    assert.equal(added.comment, "もっと明るく", "no comment written: the words are the comment");
    assert.equal(added.label, "もっと明るく"); assert.equal(added.color, "blue");
    const pin = s.d.querySelector(".mark-pin");
    assert.equal(pin.style.getPropertyValue("--mc"), BLUE);
    const tag = s.d.querySelector(".mark-tag");
    assert.equal(tag.textContent, "もっと明るく", "the words are on the picture");
    assert.equal(tag.style.getPropertyValue("--mc"), BLUE);
    assert.equal([tag.style.left, tag.style.top].join(), "316px,200px", "beside the pin");
    // The next mark starts in the colour chosen last; a comment and words both written are kept apart.
    s.press("マーク"); await wait();
    s.press("囲む"); await wait();
    click(s, wrap, 300, 200); await wait();
    const next = s.d.querySelector(".mark-card.is-new");
    assert.equal(next.querySelector(".mark-swatch.is-on").dataset.color, "blue");
    assert.equal(s.d.activeElement, next.querySelector("textarea"), "a point: the comment first");
    next.querySelector("textarea").value = "影を薄く"; next.querySelector(".mark-label-input").value = "影";
    s.press("付ける"); await wait(120);
    const second = log.filter(l => l[0] === "mark.add")[1][1];
    assert.deepEqual([second.comment, second.label, second.color], ["影を薄く", "影", "blue"]);
    // The card: another colour, other words (and none).
    const open = s.d.querySelector(".mark-card:not(.is-new)");
    open.querySelector('.mark-swatch[data-color="purple"]').click(); await wait(80);
    const card2 = s.d.querySelector(".mark-card:not(.is-new)");
    const l2 = card2.querySelector(".mark-label-input");
    l2.value = ""; l2.dispatchEvent(new s.w.Event("change")); await wait(80);
    assert.deepEqual(log.filter(l => l[0] === "mark.update").map(l => l[1]), [{ id: "mark-2-abc", color: "purple" }, { id: "mark-2-abc", label: "" }]);
    assert.equal(s.d.querySelectorAll(".mark-tag").length, 1, "the words taken away");
    assert.deepEqual(s.errors, []);
    s.done();
});

test("studio scene: a mark on a piece of furniture of the work shown; Esc leaves marking; an external renderer cannot be marked", async () => {
    const work = { kind: "kei-work", format: 1, id: "w1", title: "図書館", character: "kei", scene: "a.room/library", performances: ["b.moves/reading"], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} } };
    const log = [];
    const s = await studio("scene", { packs: ROOM, files: { works: { active: "w1", items: [work] } }, setup: w => {
        fakeMarks(w, log);
        const create = w.KeiGenericStageModule.createStage;
        w.KeiGenericStageModule = { ...w.KeiGenericStageModule, createStage: (...a) => Object.assign(create(...a), {
            camera: { position: { toArray: () => [0, 1, 3] }, quaternion: { toArray: () => [0, 0, 0, 1] }, fov: 35 },
            markPick: () => ({ kind: "piece", key: "object.shelf", label: "本棚", role: "bookshelf", movable: true, point: [1, 0.8, -2], local: [0, 0.8, 0], mesh: "Shelf" }),
            markLocate: () => ({ x: 300, y: 200, visible: true, hidden: false, found: true }) }) };
        w.requestAnimationFrame = f => setTimeout(f, 30);
    } });
    await wait(250);
    const wrap = s.d.querySelector(".stage-wrap");
    s.press("マーク"); await wait();
    assert.ok(wrap.classList.contains("is-marking"), JSON.stringify([s.d.getElementById("toast").textContent, s.d.querySelector(".mark-toggle").disabled, s.w.KeiContent.mode(), Boolean(s.w.KeiContent.activeWork()), typeof s.w.KeiContent.stage()?.markPick]));
    s.d.dispatchEvent(new s.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await wait();
    assert.equal(wrap.classList.contains("is-marking"), false, "Esc leaves marking");
    s.d.dispatchEvent(new s.w.KeyboardEvent("keydown", { key: "m", bubbles: true })); await wait();
    assert.ok(wrap.classList.contains("is-marking"), "M starts it");
    click(s, wrap, 300, 200); await wait();
    assert.equal(s.d.querySelector(".mark-card.is-new b").textContent, "本棚");
    s.d.querySelector(".mark-card.is-new textarea").value = "もっと壁に寄せて";
    s.press("付けて頼む"); await wait(100);
    const added = log.find(l => l[0] === "mark.add")[1];
    assert.equal(added.tool, "scene"); assert.equal(added.work, "w1"); assert.equal(added.target.key, "object.shelf");
    assert.deepEqual(plain(log.find(l => l[0] === "ask")), ["ask", ["mark-1-abc"]], "付けて頼む: put and asked in one go");
    assert.deepEqual(s.errors, []);
    s.done();
});
