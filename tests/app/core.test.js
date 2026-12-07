"use strict";
// Kei Studio's core (docs/sdk/STUDIO-CORE.md): the Command Bus, the project folder, Kei Desktop's files kept in step,
// the socket, the CLI, and Kei Desktop's own merge of a window's save.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { merge3, split, join } = require("../../app/src/core/docs");
const { CommandBus } = require("../../app/src/core/bus");
const { Project, fileName } = require("../../app/src/core/project");
const { StudioCore } = require("../../app/src/core/core");
const { start } = require("../../app/src/core/server");
const { connect } = require("../../app/src/core/rpc");
const { ContentLibrary } = require("../../app/src/main/content-library");
const { readPlaces } = require("../../app/src/main/glb-edit");
const { contentHandlers } = require("../../app/src/main/content-service");
const { UserStore } = require("../../app/src/main/user-store");

const ROOT = path.join(__dirname, "../..");
const tmp = name => fs.mkdtempSync(path.join(os.tmpdir(), `kei-${name}-`));
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
test.after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref());

// ---- the merge both apps use
test("merge3: a save applies only what the window changed since the version it had", () => {
    const base = { active: "a", items: [{ id: "a", title: "A", scene: "s1" }, { id: "b", title: "B" }] };
    const ours = { active: "b", items: [{ id: "a", title: "A", scene: "s2" }, { id: "b", title: "B", note: "n" }, { id: "c", title: "C" }] };   // changed elsewhere
    const theirs = { active: "a", items: [{ id: "a", title: "A2", scene: "s1" }, { id: "b", title: "B" }] };   // the window renamed a, nothing else
    assert.deepEqual(merge3("works", base, theirs, ours), { active: "b", items: [{ id: "a", title: "A2", scene: "s2" }, { id: "b", title: "B", note: "n" }, { id: "c", title: "C" }] });
    // Deleted in the window: gone, unless it was changed elsewhere meanwhile.
    assert.deepEqual(merge3("looks", [{ id: "x" }, { id: "y" }], [{ id: "y" }], [{ id: "x" }, { id: "y", v: 1 }]).map(l => l.id), ["y"]);
    assert.deepEqual(merge3("looks", [{ id: "x" }], [], [{ id: "x", v: 2 }]), [{ id: "x", v: 2 }]);
    // Fits are keyed by character; thumbnails ride along but are not entities.
    assert.deepEqual(merge3("fits", { kei: { a: 1 } }, { kei: { a: 2 } }, { kei: { a: 1, b: 1 }, robo: { a: 0 } }), { kei: { a: 2, b: 1 }, robo: { a: 0 } });
    const w = split("works", { active: null, items: [{ id: "a", thumb: "data:1", title: "A" }] });
    assert.deepEqual(w.items.get("a"), { id: "a", title: "A" });
    assert.deepEqual(join("works", w), { active: null, items: [{ id: "a", title: "A", thumb: "data:1" }] });
    assert.throws(() => split("works", { items: [{ title: "no id" }] }), /invalid_doc/);
});

// ---- the bus on a project folder
function memoryBus(dir = tmp("bus"), now = () => Date.now()) {
    const project = new Project(dir); project.open();
    return { project, bus: new CommandBus({ store: project, isHuman: a => a === "studio" || a === "kei", now }) };
}
const S = { actor: "studio", scopes: new Set(["read", "edit", "approve"]) };
const K = { actor: "kei", scopes: new Set(["read", "edit"]) };
const A = { actor: "cli:agent", scopes: new Set(["read", "edit"]) };
const create = (id, data) => ({ type: "entity.create", args: { kind: "work", id, data } });
const update = (id, set, baseRev) => ({ type: "entity.update", args: { kind: "work", id, set }, ...(baseRev !== undefined ? { baseRev } : {}) });

test("bus: a batch is all or nothing, a stale baseRev is refused with the current value, and an explicit transaction commits once", async () => {
    const { bus, project } = memoryBus();
    await bus.apply(S, [create("w1", { title: "A" })]);
    await assert.rejects(bus.apply(S, [update("w1", { title: "B" }), update("missing", { title: "x" })]), /not_found/);
    assert.equal(project.get("work", "w1").data.title, "A", "the first command of the failed batch was taken back");
    assert.equal(project.get("work", "w1").rev, 1);
    await assert.rejects(bus.apply(S, [update("w1", { title: "C" }, 0)]), e => e.code === "conflict" && JSON.parse(e.detail).rev === 1);
    await bus.apply(S, [update("w1", { title: "C" }, 1)]);
    // Several calls, one transaction, one undo step.
    await bus.begin(K, "まとめて");
    await bus.apply(K, [update("w1", { a: 1 })]);
    await assert.rejects(bus.apply(S, [update("w1", { b: 1 })]), /busy/, "others wait while it is open");
    await bus.apply(K, [create("w2", { title: "W2" })]);
    const r = await bus.commit(K);
    assert.equal(r.label, "まとめて");
    assert.equal(bus.history("kei").steps, 1);
    await bus.begin(K, "やめる"); await bus.apply(K, [create("w3", {})]); await bus.abort(K);
    assert.equal(project.get("work", "w3"), null);
    // dryRun shows the change and changes nothing.
    const dry = await bus.apply(S, [update("w1", { title: "D" })], { dryRun: true });
    assert.deepEqual(dry.changes, [{ kind: "work", id: "w1", op: "update", fields: ["title"] }]);
    assert.equal(project.get("work", "w1").data.title, "C");
});

test("bus: undo per source, field by field; refused when someone else changed the same field since; slider steps are one step", async () => {
    let clock = 1000;
    const { bus, project } = memoryBus(tmp("bus"), () => clock);
    await bus.apply(S, [create("w1", { title: "A", arms: 0 })]);
    clock += 5000;
    for (const v of [0.1, 0.2, 0.3]) { await bus.apply(S, [update("w1", { arms: v })]); clock += 300; }
    assert.equal(bus.history("studio").steps, 2, "three quick slider saves are one step");
    await bus.apply(K, [update("w1", { title: "Kei が変えた" })]);
    let r = await bus.undoLast(S);
    assert.equal(project.get("work", "w1").data.arms, 0, "the slider went back to where it started");
    assert.equal(project.get("work", "w1").data.title, "Kei が変えた", "Kei's change of another field stays");
    assert.equal(r.kind, "undo");
    await bus.redoLast(S);
    assert.equal(project.get("work", "w1").data.arms, 0.3);
    // Kei now changes the field this step wrote: undo is refused and says which.
    clock += 5000;
    await bus.apply(S, [update("w1", { title: "Studio" })]);
    await bus.apply(K, [update("w1", { title: "Kei" })]);
    await assert.rejects(bus.undoLast(S), e => e.code === "undo_conflict" && /作品「Kei」/.test(e.message));
    assert.equal(project.get("work", "w1").data.title, "Kei");
    // A new step clears redo.
    r = await bus.undoLast(K);
    assert.equal(project.get("work", "w1").data.title, "Studio");
    await bus.apply(K, [update("w1", { other: 1 })]);
    await assert.rejects(bus.redoLast(K), /nothing_to_redo/);
});

test("bus: an automated source cannot delete or cross a pin alone — a person approves its proposal", async () => {
    const { bus, project } = memoryBus();
    await bus.apply(S, [create("w1", { title: "A", scene: "s" })]);
    assert.deepEqual(project.get("work", "w1").pins, { scene: "studio", title: "studio" });
    let r = await bus.apply(A, [update("w1", { note: "free field" })]);
    assert.equal(r.status, "applied", "a field nobody set is free");
    r = await bus.apply(A, [update("w1", { title: "B" })]);
    assert.equal(r.status, "pending_approval");
    assert.deepEqual(r.reasons, ["pinned"]);
    assert.equal(project.get("work", "w1").data.title, "A", "nothing applied yet");
    const del = await bus.apply(A, [{ type: "entity.delete", args: { kind: "work", id: "w1" } }]);
    assert.deepEqual(del.reasons, ["destructive"]);
    await assert.rejects(bus.approve(A, r.proposal), /forbidden/, "it cannot approve itself");
    await bus.approve(S, r.proposal);
    assert.equal(project.get("work", "w1").data.title, "B");
    assert.equal(project.last.approvedBy, "studio");
    assert.equal(project.last.actor, "cli:agent");
    bus.reject(S, del.proposal);
    assert.deepEqual(bus.listProposals(), []);
    assert.ok(project.get("work", "w1"));
});

test("project: one sorted JSON per entity, readable ids for odd names, history and proposals kept, a crash repaired at the next open", async () => {
    const dir = tmp("proj");
    const { bus, project } = memoryBus(dir);
    await bus.apply(S, [{ type: "entity.create", args: { kind: "fit", id: "Author.Pack/Robo", data: { z: 1, a: { y: 2, b: 3 } } } }]);
    const file = path.join(dir, "entities", "fits", `${fileName("Author.Pack/Robo")}.json`);
    assert.match(path.basename(file), /^author\.pack_robo-[0-9a-f]{10}\.json$/);
    assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify({ data: { a: { b: 3, y: 2 }, z: 1 }, id: "Author.Pack/Robo", kind: "fit", pins: { a: "studio", z: "studio" }, rev: 1 }, null, 2) + "\n");
    assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), ".kei/\nbuild/\n");
    await bus.apply(A, [{ type: "entity.delete", args: { kind: "fit", id: "Author.Pack/Robo" } }]);
    // A new process: history and the proposal are still there.
    const again = memoryBus(dir);
    assert.equal(again.bus.history("studio").steps, 1);
    assert.equal(again.bus.listProposals().length, 1);
    // The log got a change the entity files did not (a crash between the two).
    fs.appendFileSync(path.join(dir, ".kei", "oplog.jsonl"), JSON.stringify({ seq: 99, at: 1, actor: "studio", label: "x", changes: [{ kind: "fit", id: "Author.Pack/Robo", before: null, after: { z: 2 } }], effects: [] }) + "\n");
    const repaired = new Project(dir); repaired.open();
    assert.deepEqual(repaired.get("fit", "Author.Pack/Robo").data, { z: 2 });
    assert.equal(repaired.seq, 99);
    // One core per project: a live owner is named, a dead one's lock is taken over.
    assert.deepEqual(repaired.lock({ pipe: "p", token: "t" }), { held: true });
    const other = new Project(dir); other.open();
    fs.writeFileSync(path.join(dir, ".kei", "core.lock"), JSON.stringify({ pid: process.ppid, pipe: "p2", token: "t2" }));
    assert.equal(other.lock({}).owner.pipe, "p2");
    fs.writeFileSync(path.join(dir, ".kei", "core.lock"), JSON.stringify({ pid: 2 ** 22 + 12345, pipe: "dead" }));
    assert.deepEqual(other.lock({ pipe: "mine" }), { held: true });
});

// ---- the core with Kei Desktop's files
function keiFiles(files) {
    const dir = tmp("kei-user");
    for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(v));
    return dir;
}
test("core: Kei's works, looks and fits come in once; a Studio save merges with Kei's change; Kei's change is Kei's, not undone by Studio's undo", async () => {
    const user = keiFiles({ works: { active: "w1", items: [{ id: "w1", title: "読書", thumb: "data:t" }, { id: "w2", title: "作業" }] }, looks: [{ id: "mine/1", title: "夕暮れ" }], fits: { kei: { arms: 0.1 } } });
    const core = new StudioCore({ project: tmp("p"), keiUser: user });
    await core.open();
    assert.deepEqual(core.project.list("work").sort(), ["w1", "w2"]);
    assert.equal(core.bus.history("studio").steps, 0, "the import is not a step to undo");
    const studio = core.session("studio");
    const got = core.userGet("works");
    assert.deepEqual(got.value.items[0], { id: "w1", title: "読書", thumb: "data:t" });
    // Kei renames w2 while the window still has the old version, then the window renames w1.
    const kei = readJson(path.join(user, "works.json")); kei.items[1].title = "作業（Kei）"; fs.writeFileSync(path.join(user, "works.json"), JSON.stringify(kei));
    await wait(500);
    assert.equal(core.compose("works").items[1].title, "作業（Kei）");
    const mine = structuredClone(got.value); mine.items[0].title = "夜の読書";
    const r = await core.userWrite(studio, "works", mine, got.version);
    assert.deepEqual(r.value.items.map(w => w.title), ["夜の読書", "作業（Kei）"], "the window is told the merged document");
    assert.deepEqual(readJson(path.join(user, "works.json")).items.map(w => [w.title, w.thumb]), [["夜の読書", "data:t"], ["作業（Kei）", undefined]]);
    assert.deepEqual(core.project.history(5).map(h => h.actor), ["studio", "kei", "system"]);
    await core.bus.undoLast(studio);
    assert.deepEqual(readJson(path.join(user, "works.json")).items.map(w => w.title), ["読書", "作業（Kei）"]);
    // Studio never writes offers (Kei's), and a thumbnail alone is not a step.
    await assert.rejects(async () => core.userWrite(studio, "offers", {}), /forbidden/);
    const t = core.userGet("works"); const thumbed = structuredClone(t.value); thumbed.items[1].thumb = "data:new";
    await core.userWrite(studio, "works", thumbed, t.version);
    assert.equal(core.bus.history("studio").steps, 0);
    assert.equal(readJson(path.join(user, "works.json")).items[1].thumb, "data:new");
    core.close();
    // Reopened while Kei changed a look: only that comes in.
    fs.writeFileSync(path.join(user, "looks.json"), JSON.stringify([{ id: "mine/1", title: "朝" }]));
    const back = new StudioCore({ project: core.project.dir, keiUser: user });
    await back.open();
    assert.equal(back.compose("looks")[0].title, "朝");
    assert.equal(back.compose("works").items[0].title, "読書");
    back.close();
});

test("core: a room's places move through the bus and come back with undo (the room file is a working folder)", async () => {
    const content = tmp("content"), room = tmp("room");
    fs.cpSync(path.join(ROOT, "samples/content/author.library-scene"), room, { recursive: true });
    const lib = new ContentLibrary(content); lib.link(room); lib.close();
    const core = new StudioCore({ project: tmp("p"), keiUser: keiFiles({}), content });
    await core.open();
    const glb = path.join(room, "library.glb"), before = readPlaces(fs.readFileSync(glb));
    const home = before.find(p => p.name === "anchor.stand.home");
    const studio = core.session("studio");
    await core.bus.apply(studio, [{ type: "places.edit", args: { scene: "author.library-scene/library", edits: [
        { name: "anchor.stand.home", position: [1, 0, 1], yaw: 1 }, { name: "anchor.seat.extra", add: true, type: "seat", position: [0, 0, 2], yaw: 0 }] } }]);
    let now = readPlaces(fs.readFileSync(glb));
    assert.deepEqual(now.find(p => p.name === "anchor.stand.home").position, [1, 0, 1]);
    assert.ok(now.some(p => p.name === "anchor.seat.extra"));
    assert.equal(core.bus.history("studio").undo.label, "部屋の場所を動かす");
    await core.bus.undoLast(studio);
    now = readPlaces(fs.readFileSync(glb));
    assert.deepEqual(now.find(p => p.name === "anchor.stand.home"), home);
    assert.ok(!now.some(p => p.name === "anchor.seat.extra"));
    await core.bus.redoLast(studio);
    assert.ok(readPlaces(fs.readFileSync(glb)).some(p => p.name === "anchor.seat.extra"));
    // An automated source may not write a room file alone.
    const cli = core.session("cli", "t");
    const r = await core.bus.apply(cli, [{ type: "places.edit", args: { scene: "author.library-scene/library", edits: [{ name: "anchor.seat.extra", remove: true }] } }]);
    assert.equal(r.status, "pending_approval");
    assert.ok(readPlaces(fs.readFileSync(glb)).some(p => p.name === "anchor.seat.extra"), "the proposal did not touch the file");
    core.close();
});

test("core over the socket: hello with the token or nothing; changes are pushed to every client; a second start joins the first", async () => {
    const project = tmp("p"), user = keiFiles({ works: { active: null, items: [] } });
    const a = await start({ project, keiUser: user });
    assert.ok(a.core);
    await assert.rejects(connect(a.pipe, "wrong", { role: "studio" }), e => e.code === "forbidden");
    const studio = await connect(a.pipe, a.token, { role: "studio", name: "studio" });
    const cli = await connect(a.pipe, a.token, { role: "cli", name: "tools" });
    assert.equal(cli.session.actor, "cli:tools");
    const pushed = [];
    studio.on("user.changed", v => pushed.push(v.name));
    const r = await cli.call("command.apply", { commands: [{ type: "entity.create", args: { kind: "work", id: "w9", data: { title: "CLI の作品" } } }] });
    assert.equal(r.status, "applied");
    await wait(50);
    assert.ok(pushed.includes("works"));
    assert.equal(readJson(path.join(user, "works.json")).items[0].title, "CLI の作品");
    await assert.rejects(cli.call("nope"), e => e.code === "unknown_method");
    const b = await start({ project, keiUser: user });
    assert.equal(b.owner.token, a.token, "the project is not opened twice");
    studio.close(); cli.close(); a.stop();
});

test("cli: commands on a project nobody has open, through the same bus (undo kept between runs, deletes wait for Studio)", () => {
    const profile = tmp("profile");
    fs.mkdirSync(path.join(profile, "content", "user"), { recursive: true });
    fs.writeFileSync(path.join(profile, "content", "user", "works.json"), JSON.stringify({ active: null, items: [{ id: "w1", title: "読書" }] }));
    const run = (args, input) => { const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/kei-studio.mjs"), ...args], { env: { ...process.env, KEI_PROFILE_DIR: profile }, input, encoding: "utf8", timeout: 20000 }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
    assert.deepEqual(run(["info"]).entities, { work: 1, project: 1 });
    assert.equal(run(["apply", "-", "--name", "tools"], JSON.stringify({ label: "名前", commands: [{ type: "entity.update", args: { kind: "work", id: "w1", set: { title: "夜" } } }] })).status, "applied");
    assert.equal(readJson(path.join(profile, "content", "user", "works.json")).items[0].title, "夜");
    assert.equal(run(["undo", "--name", "tools"]).label, "名前");
    assert.equal(readJson(path.join(profile, "content", "user", "works.json")).items[0].title, "読書");
    assert.equal(run(["apply", "-"], JSON.stringify([{ type: "entity.delete", args: { kind: "work", id: "w1" } }])).status, "pending_approval");
    assert.equal(run(["proposals"]).length, 1);
    assert.equal(run(["history", "3"])[0].actor, "cli:tools");
});

test("Kei Desktop: a window's save is merged with what Kei Studio wrote since the version the window had", async () => {
    const dir = tmp("kei-user"), store = new UserStore(dir);
    const h = contentHandlers({ content: null, store, dialog: null, windowOf: () => null, broadcast: () => {} });
    store.set("works", { active: "a", items: [{ id: "a", title: "A" }, { id: "b", title: "B" }] });
    const got = await h["kei:user:get"](null, "works");
    // Kei Studio's core writes the file; the window has not seen it yet and saves its own change.
    fs.writeFileSync(path.join(dir, "works.json"), JSON.stringify({ active: "a", items: [{ id: "a", title: "A" }, { id: "b", title: "B（Studio）" }] }));
    const r = await h["kei:user:set"](null, "works", { active: "b", items: [{ id: "a", title: "A2" }, { id: "b", title: "B" }] }, got.version);
    assert.deepEqual(store.get("works"), { active: "b", items: [{ id: "a", title: "A2" }, { id: "b", title: "B（Studio）" }] });
    assert.deepEqual(r.value, store.get("works"), "the window is told the merged document");
    // Without a version (an older window) a save is written as before.
    await h["kei:user:set"](null, "looks", [{ id: "x" }]);
    assert.deepEqual(store.get("looks"), [{ id: "x" }]);
});

// ---- P1: what agents use (docs/sdk/STUDIO-MCP.md)
async function withSamples() {
    const content = tmp("content");
    const lib = new ContentLibrary(content);
    for (const d of ["author.library-scene", "author.reading-motions", "author.robo"]) await lib.add(path.join(ROOT, "samples/content", d));
    lib.close();
    return content;
}
test("core for agents: the library, a work made by Kei's own rule, its check, checkpoints, and a person taking back an agent's step", async () => {
    const content = await withSamples(), user = keiFiles({});
    const core = new StudioCore({ project: tmp("p"), keiUser: user, content });
    await core.open();
    const agent = core.session("mcp", "Claude Code"), studio = core.session("studio");
    assert.equal(agent.actor, "agent:claude-code");
    const lib = core.library();
    assert.ok(lib.scenes.some(s => s.id === "author.library-scene/library" && s.anchors.some(a => a.type === "seat")));
    assert.ok(lib.characters.some(c => c.id === "kei") && lib.characters.some(c => c.id === "author.robo/robo"));
    const made = await core.createWork(agent, { title: "図書館で読書", scene: "author.library-scene/library", character: "author.robo/robo" });
    assert.equal(made.status, "applied");
    assert.ok(made.work.performances.includes("author.reading-motions/reading"), "the reading performance fits a room with a seat");
    assert.equal(made.check.ok, true);
    assert.equal(readJson(path.join(user, "works.json")).items[0].title, "図書館で読書", "Kei sees it");
    await assert.rejects(core.createWork(agent, { scene: "nobody/room" }), /content_missing/);
    // A broken reference is found and said plainly.
    await core.bus.apply(agent, [{ type: "entity.update", args: { kind: "work", id: made.work.id, set: { performances: ["gone.pack/dance"], look: "nope" } } }]);
    const v = await core.validate({ work: made.work.id });
    assert.equal(v.ok, false);
    assert.ok(v.works[0].problems.some(p => /未導入/.test(p)) && v.works[0].problems.some(p => /見た目 nope/.test(p)), v.works[0].problems.join(" / "));
    // Checkpoint, more changes, back: the agent has to ask, the person may.
    const cp = core.checkpoint(agent, "読書の前");
    await core.bus.apply(agent, [{ type: "entity.update", args: { kind: "work", id: made.work.id, set: { title: "変えた" } } }]);
    const asked = await core.methods()["checkpoint.restore"](agent, { id: cp.id });
    assert.equal(asked.status, "pending_approval");
    assert.equal(core.bus.proposalStatus(asked.proposal).status, "pending");
    await core.bus.approve(studio, asked.proposal);
    assert.equal(core.bus.proposalStatus(asked.proposal).status, "approved");
    assert.equal(core.compose("works").items[0].title, "図書館で読書");
    assert.deepEqual(core.project.checkpoints().map(c => c.label), ["読書の前"]);
    // A person takes back the agent's last step from Studio; the agent cannot take back the person's.
    await core.bus.apply(agent, [{ type: "entity.update", args: { kind: "work", id: made.work.id, set: { time: 20 } } }]);
    await assert.rejects(core.bus.undoLast(agent, "studio"), /forbidden/);
    const back = await core.bus.undoLast(studio, "agent:claude-code");
    assert.equal(back.kind, "undo");
    assert.equal(core.compose("works").items[0].time, undefined);
    assert.equal(core.project.last.actor, "studio", "done in the person's name");
    core.close();
});

test("core: pictures come from the window that offers render.capture (over the socket), are kept, and say when nothing can draw", async () => {
    const content = await withSamples(), project = tmp("p"), user = keiFiles({});
    const a = await start({ project, keiUser: user, content });
    const agent = await connect(a.pipe, a.token, { role: "mcp", name: "codex" });
    const made = await agent.call("work.create", { scene: "author.library-scene/library" });
    await assert.rejects(agent.call("render.capture", { work: made.work.id }), e => e.code === "renderer_unavailable");
    await assert.rejects(agent.call("render.capture", { work: "nope" }), e => e.code === "not_found", "a missing work is said first");
    const studio = await connect(a.pipe, a.token, { role: "studio", name: "studio" });
    const jobs = [];
    const told = [];
    agent.on("providers.changed", v => told.push(v.methods));
    await studio.provide({ "render.capture": async job => { jobs.push(job); return { images: job.angles.map(angle => ({ angle, mime: "image/png", data: Buffer.from(`png-${angle}`).toString("base64") })), notes: ["見本"], performance: "x" }; } });
    await wait(30);
    assert.deepEqual(told.at(-1), ["render.capture"]);
    const r = await agent.call("render.capture", { work: made.work.id, angles: ["front", "face", "nonsense"], width: 5000 });
    assert.deepEqual(jobs[0].angles, ["front", "face"]);
    assert.equal(jobs[0].width, 1280, "sizes are kept in bounds");
    assert.equal(jobs[0].settle, 180);
    assert.deepEqual(r.images.map(i => i.angle), ["front", "face"]);
    assert.equal(Buffer.from((await agent.call("capture.get", { id: r.id, angle: "face" })).data, "base64").toString(), "png-face");
    studio.close();
    // Wait until the core has seen the window go (a Windows pipe can take longer than 50 ms to say so).
    for (let i = 0; i < 100 && (await agent.call("providers.list")).includes("render.capture"); i++) await wait(20);
    await assert.rejects(agent.call("render.capture", { work: made.work.id }), e => e.code === "renderer_unavailable", "gone with its window");
    agent.close(); a.stop();
});

test("kei-studio-mcp over stdio: initialize, tools, resources; a delete waits for a person; drawing starts Kei Studio unseen when nothing can draw", async () => {
    const profile = tmp("profile");
    fs.mkdirSync(path.join(profile, "content", "user"), { recursive: true });
    const lib = new ContentLibrary(path.join(profile, "content"));
    for (const d of ["author.library-scene", "author.reading-motions"]) await lib.add(path.join(ROOT, "samples/content", d));
    lib.close();
    // Plays Kei Studio started with --headless: joins the core of the project and offers render.capture.
    // A stand-in run by node itself (KEI_ELECTRON_ARGS), so it starts on Windows too.
    const fake = path.join(tmp("fake"), "electron.js");
    fs.writeFileSync(fake, `
const { connect } = require(${JSON.stringify(path.join(ROOT, "app/src/core/rpc.js"))});
const { readLock } = require(${JSON.stringify(path.join(ROOT, "app/src/core/project.js"))});
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(path.join(profile, "fake-args.json"))}, JSON.stringify(process.argv.slice(2)));
const lock = readLock(process.env.KEI_STUDIO_PROJECT);
connect(lock.pipe, lock.token, { role: "studio", name: "studio" }).then(c => { c.provide({ "render.capture": async job => ({ images: job.angles.map(angle => ({ angle, mime: "image/jpeg", data: Buffer.from("jpg").toString("base64") })), notes: [] }) }); c.on("close", () => process.exit(0)); });
`);
    const { spawn } = require("node:child_process");
    const child = spawn(process.execPath, [path.join(ROOT, "scripts/kei-studio-mcp.mjs")], { env: { ...process.env, KEI_PROFILE_DIR: profile, KEI_ELECTRON: process.execPath, KEI_ELECTRON_ARGS: JSON.stringify([fake]) }, stdio: ["pipe", "pipe", "pipe"] });
    const waiting = new Map(); let buf = "", next = 1;
    child.stdout.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m); } });
    const ask = (method, params) => new Promise(res => { const id = next++; waiting.set(id, res); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
    const tool = async (name, args = {}) => { const m = await ask("tools/call", { name, arguments: args }); assert.ok(m.result, JSON.stringify(m)); return m.result; };
    try {
        const init = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test-agent", version: "1" } });
        assert.equal(init.result.protocolVersion, "2025-06-18");
        assert.equal(init.result.serverInfo.name, "kei-studio-mcp");
        assert.ok(init.result.capabilities.tools && init.result.capabilities.resources);
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        const odd = await ask("initialize", { protocolVersion: "1999-01-01", capabilities: {}, clientInfo: { name: "test-agent" } });
        assert.equal(odd.result.protocolVersion, "2025-11-25", "an unknown version gets the newest");
        const names = (await ask("tools/list")).result.tools.map(t => t.name);
        for (const n of ["library_list", "work_create", "edit_apply", "validate", "render_capture", "checkpoint_restore", "history_undo", "proposal_status", "room_describe", "layout_set", "package_build", "package_list", "package_install", "package_rollback"]) assert.ok(names.includes(n), n);
        const made = (await tool("work_create", { title: "読書", scene: "author.library-scene/library" })).structuredContent;
        assert.equal(made.status, "applied");
        const id = made.work.id;
        assert.equal((await tool("validate", { work: id })).structuredContent.ok, true);
        const del = (await tool("edit_apply", { commands: [{ type: "entity.delete", args: { kind: "work", id } }] })).structuredContent;
        assert.equal(del.status, "pending_approval");
        assert.equal((await tool("proposal_status", { id: del.proposal })).structuredContent.status, "pending");
        const bad = await tool("entity_get", { kind: "work", id: "nope" });
        assert.equal(bad.isError, true);
        const pic = await tool("render_capture", { work: id, angles: ["front", "face"] });
        assert.deepEqual(pic.content.filter(c => c.type === "image").map(c => c.mimeType), ["image/jpeg", "image/jpeg"]);
        assert.match(pic.structuredContent.notes[0], /見えない状態で起動/);
        assert.deepEqual(readJson(path.join(profile, "fake-args.json")).slice(1, 2), ["--headless"]);
        const res = await ask("resources/read", { uri: pic.structuredContent.resources[1] });
        assert.equal(res.result.contents[0].mimeType, "image/jpeg");
        assert.ok((await ask("resources/read", { uri: "kei://vocabulary" })).result.contents[0].text.includes("open:reading"));
        assert.ok((await ask("resources/read", { uri: `kei://entities/work/${id}` })).result.contents[0].text.includes("読書"));
        assert.equal((await ask("resources/read", { uri: "kei://nothing" })).error.code, -32002);
        assert.equal((await ask("tools/call", { name: "nope", arguments: {} })).error.code, -32602);
        assert.equal((await tool("history_undo")).structuredContent.kind, "undo");
        assert.deepEqual(readJson(path.join(profile, "content", "user", "works.json")).items, [], "the agent's work was taken back, in Kei's file too");
    } finally { child.stdin.end(); await new Promise(r => child.once("exit", r)); }
});

// ---- P1-2: a work's layout of its room (docs/sdk/STUDIO-LAYOUT.md)
const P = require("../../app/src/renderer/stage/pieces.js");
const { roomPieces } = require("../../app/src/core/glb-pieces");
const W = require("../../app/src/renderer/stage/works.js");
test("pieces: a Blender room's objects become furniture (one armchair of four objects, a lamp with its light, a book riding on the lectern; walls stay)", () => {
    const r = roomPieces(fs.readFileSync(path.join(ROOT, "samples/content/author.library-scene/library.glb")));
    const by = new Map(r.grouped.pieces.map(p => [p.key, p]));
    assert.equal(by.get("armchair").members.length, 4);
    assert.equal(by.get("lamp").members.length, 2, "the lamp pole and the default-named Cone shade");
    assert.equal(by.get("lamp").lights.length, 1);
    assert.equal(by.get("wall").movable, false); assert.equal(by.get("floor").movable, false); assert.equal(by.get("window").movable, false);
    assert.equal(by.get("rug").movable, true);
    assert.deepEqual(r.grouped.follows, { "anchor.seat.armchair": "armchair" }, "a seat goes with its chair; a rug carries no places");
    assert.deepEqual(r.grouped.rides, { "object.magic-book": "lectern" });
    // Turning a quarter about the bottom centre (three.js rotation about +Y).
    assert.deepEqual(P.moved([1, 0, 0], [0, 0, 0], { at: [0, 0, 0], yaw: Math.PI / 2 }).map(v => +v.toFixed(6)), [0, 0, -1]);
    // The book follows the lectern; overlaps are found per object (walls are thin), never between what was not moved.
    const m = P.moves(r.grouped, { pieces: { lectern: { at: [1, 0, 1], yaw: 0 } } });
    assert.deepEqual(m["object.magic-book"].at.map(v => +v.toFixed(3)), [1, 1.02, 1]);
    assert.deepEqual(P.overlaps(r.grouped, {}), []);
    assert.deepEqual(P.overlaps(r.grouped, { pieces: { armchair: { at: [-2.4, 0, -0.3] } } }).map(o => o[1]), ["lectern"]);
    assert.deepEqual(P.overlaps(r.grouped, { pieces: { armchair: { at: [0.9, 0, -3.5] } } }).map(o => o[0]), ["wall"]);
    assert.deepEqual(P.overlaps(r.grouped, { pieces: { armchair: { at: [0, 0, 1], yaw: 1.57 } } }), []);
    assert.deepEqual(P.clean({ pieces: { "a b": {}, ok: { at: [1, 0, 1e9] }, chair: { at: [1, 0, 2], yaw: 0.123456, hidden: true } }, items: [{ prop: "x.y/z", at: [0, 0, 0] }, { prop: "../evil" }], places: { "anchor.seat.s": { removed: true }, nope: {} } }),
        { pieces: { chair: { at: [1, 0, 2], yaw: 0.1235, hidden: true } }, items: [{ key: "item-1", prop: "x.y/z", yaw: 0, at: [0, 0, 0] }], places: { "anchor.seat.s": { removed: true } } });
});

test("core: an agent arranges the room of a work — described, changed in one step, overlaps found, a person's layout protected", async () => {
    const content = await withSamples(), user = keiFiles({});
    const core = new StudioCore({ project: tmp("p"), keiUser: user, content });
    await core.open();
    const agent = core.session("mcp", "claude-code"), studio = core.session("studio");
    const made = await core.createWork(agent, { title: "図書館", scene: "author.library-scene/library" });
    const id = made.work.id;
    let room = await core.describeRoom({ work: id });
    assert.ok(room.pieces.some(p => p.key === "armchair" && p.movable && p.size[1] > 0.9));
    assert.deepEqual(room.places.find(p => p.name === "anchor.seat.armchair").at, [0.9, 0.42, -0.82]);
    // The armchair to the window side, turned; a book on the floor; a new place.
    const book = (await core.library("props")).props?.find?.(p => p.id.endsWith("/book"))?.id ?? "author.reading-motions/book";
    let r = await core.setLayout(agent, { work: id, pieces: { armchair: { at: [-1.5, 0, 0.5], yaw: 1.2 } }, items: [{ key: "b1", prop: book, at: [0.5, 0, 0.8], yaw: 0 }], places: { "anchor.stand.by-chair": { at: [-1, 0, 1], yaw: 0 } } });
    assert.equal(r.status, "applied");
    assert.deepEqual(r.overlaps, []);
    room = await core.describeRoom({ work: id });
    assert.deepEqual(room.places.find(p => p.name === "anchor.seat.armchair").at.map(v => +v.toFixed(2)), [-1.41, 0.42, 0.54], "the seat went with the chair (its 10 cm from the chair's centre, turned)");
    assert.ok(room.places.some(p => p.name === "anchor.stand.by-chair" && p.added));
    assert.ok(room.items[0].size[0] > 0.05, "the book's size comes from its GLB");
    assert.equal(readJson(path.join(user, "works.json")).items[0].layout.pieces.armchair.yaw, 1.2, "Kei draws the same layout");
    // Onto the lectern: validate says so.
    await core.setLayout(agent, { work: id, pieces: { armchair: { at: [-2.4, 0, -0.3] } } });
    let v = await core.validate({ work: id });
    assert.equal(v.ok, false);
    assert.deepEqual(v.works[0].problems, ["配置：「armchair」と「lectern」が重なっています"]);
    await core.setLayout(agent, { work: id, pieces: { armchair: null, ghost: { at: [0, 0, 0] } } });
    v = await core.validate({ work: id });
    assert.equal(v.ok, true);
    assert.ok(v.works[0].notes.some(n => /「ghost」が部屋にありません/.test(n)), "a piece the room lost is kept and said");
    // Once a person arranged it in Kei Scene, the agent's change waits for them.
    await core.bus.apply(studio, [{ type: "entity.update", args: { kind: "work", id, set: { layout: { pieces: { lamp: { hidden: true } }, items: [], places: {} } } } }]);
    r = await core.setLayout(agent, { work: id, pieces: { lamp: null } });
    assert.equal(r.status, "pending_approval");
    core.close();
});

test("works: a layout travels with its work (its props are named as needed parts) and a missing prop is only a note", () => {
    const packages = [{ id: "a.room", version: "1", scenes: [{ id: "a.room/r", title: "部屋", anchors: [{ name: "anchor.stand.home", type: "stand" }], cameras: [] }], performances: [], motions: [], props: [], characters: [], wearables: [], looks: [] },
        { id: "c.cups", version: "2", props: [{ id: "c.cups/cup", title: "カップ" }], scenes: [], performances: [], motions: [], characters: [], wearables: [], looks: [] }];
    const work = { kind: "kei-work", format: 1, id: "w", title: "x", scene: "a.room/r", character: "kei", performances: [], look: "universal.standard", bindings: { rules: {}, objects: {}, roles: {} },
        layout: { pieces: { chair: { at: [1, 0, 1] } }, items: [{ key: "i1", prop: "c.cups/cup", at: [0, 0, 0] }, { key: "i2", prop: "gone.pack/vase", at: [1, 0, 0] }], places: {} } };
    const report = W.check(work, packages);
    assert.ok(report.items.some(i => i.part === "layout" && i.status === "note" && /gone\.pack\/vase/.test(i.message)));
    const shared = JSON.parse(W.exportWork(work, packages));
    assert.ok(shared.requires.some(r => r.id === "c.cups" && r.version === "2"));
    assert.deepEqual(W.importWork(JSON.stringify(shared)).layout, work.layout);
});

// ---- P1-3: packages (docs/sdk/STUDIO-PACKAGE.md)
async function withWorkshop() {
    const root = tmp("pkg"), content = path.join(root, "content"), ws = path.join(root, "me.workshop");
    const lib = new ContentLibrary(content);
    for (const d of ["author.library-scene", "author.reading-motions"]) await lib.add(path.join(ROOT, "samples/content", d));
    fs.mkdirSync(ws);
    const rm = readJson(path.join(ROOT, "samples/content/author.reading-motions/kei-content.json"));
    fs.copyFileSync(path.join(ROOT, "samples/content/author.reading-motions", rm.props.find(p => p.id.endsWith("book")).file), path.join(ws, "cup.glb"));
    fs.writeFileSync(path.join(ws, "kei-content.json"), JSON.stringify({ kind: "kei-content", format: 2, id: "me.workshop", version: "1.0.0", title: "自分のパーツ", props: [{ id: "me.workshop/cup", title: "カップ", file: "cup.glb" }] }));
    lib.link(ws); lib.close();
    return { root, content };
}
test("packages: works packed with the user's own parts copied in, others required; installed, updated, undone; an agent waits for a person", async () => {
    const { root, content } = await withWorkshop();
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: path.join(content, "user"), content });
    await core.open();
    const s = core.session("studio");
    const made = await core.createWork(s, { title: "図書館の午後", scene: "author.library-scene/library" });
    await core.setLayout(s, { work: made.work.id, pieces: { armchair: { at: [-1.5, 0, 0.5], yaw: 1.2 } }, items: [{ key: "c", prop: "me.workshop/cup", at: [0.5, 0, 0.5], label: "カップ", action: "open:focus" }] });
    await core.bus.apply(s, [{ type: "entity.create", args: { kind: "fit", id: "kei", data: { armSpread: 4 } } }]);
    const b = await core.build(s, { works: [made.work.id], title: "図書館の午後", author: "A", license: "CC0-1.0" });
    assert.match(b.id, /^me\.studio-[a-z0-9]+$/);
    assert.equal(b.version, "1.0.0");
    assert.deepEqual(b.requires.map(r => r.id).sort(), ["author.library-scene", "author.reading-motions"]);
    assert.deepEqual(b.copied, [{ ref: "me.workshop/cup", as: `${b.id}/cup`, kind: "props" }]);
    const m = readJson(path.join(b.dir, "kei-content.json"));
    assert.equal(m.format, 3);
    assert.deepEqual(m.runtime, { universal: 2, layout: 1 });
    assert.deepEqual(m.works[0].work.layout.items[0], { key: "c", prop: `${b.id}/cup`, yaw: 0, label: "カップ", action: "open:focus", at: [0.5, 0, 0.5] });
    assert.equal(m.works[0].work.id, undefined, "the user's own id stays at home");
    assert.deepEqual(m.fits, { kei: { armSpread: 4 } });
    assert.ok(fs.existsSync(b.zip));
    // Into Kei, then an update; undo takes the update back, then the install.
    let r = await core.methods()["package.install"](s, { id: b.id, version: b.version });
    assert.equal(r.status, "applied");
    const b2 = await core.build(s, { works: [made.work.id] });
    assert.equal(b2.version, "1.0.1", "the next build goes forward");
    await core.methods()["package.install"](s, { id: b2.id, version: b2.version });
    let p = core.packages().find(x => x.id === b.id);
    assert.deepEqual([p.version, p.previous, p.works.length], ["1.0.1", "1.0.0", 1]);
    await core.bus.undoLast(s);
    p = core.packages().find(x => x.id === b.id);
    assert.deepEqual([p.version, p.previous], ["1.0.0", "1.0.1"]);
    await core.bus.undoLast(s);
    assert.equal(core.packages().find(x => x.id === b.id), undefined);
    await core.bus.redoLast(s);
    assert.equal(core.packages().find(x => x.id === b.id)?.version, "1.0.0");
    // An agent may build, not install.
    const agent = core.session("mcp", "claude-code");
    assert.equal((await core.build(agent, { works: [made.work.id] })).version, "1.0.2");
    r = await core.methods()["package.install"](agent, { id: b.id, version: "1.0.2" });
    assert.deepEqual([r.status, r.reasons], ["pending_approval", ["deploy"]]);
    // A work with problems is not packed unless forced.
    await core.bus.apply(s, [{ type: "entity.update", args: { kind: "work", id: made.work.id, set: { performances: ["gone.pack/x"] } } }]);
    await assert.rejects(core.build(s, { works: [made.work.id] }), e => e.code === "build_blocked" && /未導入/.test(e.message));
    assert.equal((await core.build(s, { works: [made.work.id], force: true })).checks.ok, false);
    core.close();

    // Someone else's Kei: the zip in, the work taken into their own (Kei's rule), a newer runtime refused with a reason.
    const other = new ContentLibrary(tmp("other"));
    for (const d of ["author.library-scene", "author.reading-motions"]) await other.add(path.join(ROOT, "samples/content", d));
    await other.addZip(b.zip);
    const got = other.list().items.find(x => x.id === b.id);
    assert.equal(got.works[0].title, "図書館の午後");
    assert.equal(got.works[0].work.layout.items[0].prop, `${b.id}/cup`);
    assert.equal(W.check({ ...got.works[0].work, id: "w" }, other.list().items).ok, true, "everything it needs is there");
    assert.deepEqual(W.rolesOf({ ...got.works[0].work, id: "w" }, other.list().items).filter(o => o.name.startsWith("item.")).map(o => [o.label, o.action]), [["カップ", "open:focus"]], "the cup opens the focus timer");
    const newer = tmp("newer");
    fs.cpSync(b.dir, newer, { recursive: true });
    const nm = readJson(path.join(newer, "kei-content.json")); nm.runtime.layout = 9; nm.version = "9.0.0";
    fs.writeFileSync(path.join(newer, "kei-content.json"), JSON.stringify(nm));
    await assert.rejects(other.add(newer), e => e.code === "content_runtime_newer");
    other.close();
});

test("content library: an update keeps the version before; rollback swaps them; removing forgets both", async () => {
    const dir = tmp("lib"), lib = new ContentLibrary(dir), src = tmp("src");
    fs.cpSync(path.join(ROOT, "samples/content/author.reading-motions"), src, { recursive: true });
    await lib.add(src);
    const m = readJson(path.join(src, "kei-content.json"));
    assert.equal(lib.list().items[0].previous, null);
    fs.writeFileSync(path.join(src, "kei-content.json"), JSON.stringify({ ...m, version: "9.0.0", title: "新しい版" }));
    await lib.add(src);
    assert.deepEqual([lib.list().items[0].version, lib.list().items[0].previous], ["9.0.0", m.version]);
    const h = contentHandlers({ content: lib, store: null, dialog: null, windowOf: () => null, broadcast: () => {} });
    const r = await h["kei:content:rollback"](null, m.id);
    assert.deepEqual([r.value.items[0].version, r.value.items[0].previous, r.value.items[0].title], [m.version, "9.0.0", m.title]);
    assert.ok((await lib.read(m.id, m.motions[0].file)).length > 0, "the files are checked against the version back in place");
    const again = new ContentLibrary(dir);
    assert.equal(again.list().items[0].previous, "9.0.0", "kept in content.json");
    again.remove(m.id);
    assert.ok(!fs.existsSync(path.join(dir, ".previous", m.id)));
    assert.throws(() => lib.rollback(m.id), /content_no_previous|content_not_found/);
});

// ---- P2: clips as VRMA, characters, what was lost (docs/sdk/STUDIO-POSE.md)
const { clipToVrma } = require("../../app/src/core/vrma");
const { checkGlb } = require("../../app/src/main/content-library");
test("vrma: a clip becomes a VRM Animation Kei accepts — bones, the hips' track, expressions, short-way quaternions", () => {
    const rest = { hips: [0, 0.9, 0], spine: [0, 0.1, 0], chest: [0, 0.12, 0], neck: [0, 0.25, 0], head: [0, 0.1, 0], rightShoulder: [-0.05, 0.2, 0], rightUpperArm: [-0.1, 0, 0], rightLowerArm: [-0.25, 0, 0], rightHand: [-0.22, 0, 0] };
    const up = [0, 0, -0.7071, 0.7071];
    const clip = { title: "手を挙げる", loop: true, length: 2, rest, keys: [{ t: 1, bones: { rightUpperArm: up }, expressions: { happy: 1, myFace: 0.5 }, hips: [0, 0.85, 0] }, { t: 0, bones: { rightUpperArm: [0, 0, 0, -1] } }] };
    const bytes = clipToVrma(clip);
    const doc = checkGlb(bytes, "motion");
    const ext = doc.extensions.VRMC_vrm_animation;
    assert.equal(ext.specVersion, "1.0");
    assert.deepEqual(Object.keys(ext.humanoid.humanBones).sort(), Object.keys(rest).sort());
    assert.deepEqual(Object.keys(ext.expressions.preset), ["happy"]); assert.deepEqual(Object.keys(ext.expressions.custom), ["myFace"]);
    // The tree: the right arm hangs from the shoulder, which hangs from the chest (no upperChest in this body).
    const n = name => doc.nodes.findIndex(x => x.name === name);
    assert.ok(doc.nodes[n("chest")].children.includes(n("rightShoulder")));
    assert.ok(doc.nodes[n("rightShoulder")].children.includes(n("rightUpperArm")));
    const anim = doc.animations[0];
    const times = doc.accessors[anim.samplers[0].input];
    assert.deepEqual([times.min[0], times.max[0], times.count], [0, 2, 3], "sorted, and a loop ends where it began");
    const bin = bytes.subarray(20 + bytes.readUInt32LE(12) + 8);
    const arm = anim.channels.find(c => c.target.node === n("rightUpperArm") && c.target.path === "rotation");
    const acc = doc.accessors[anim.samplers[arm.sampler].output], view = doc.bufferViews[acc.bufferView];
    const q = Array.from(new Float32Array(bin.buffer.slice(bin.byteOffset + view.byteOffset, bin.byteOffset + view.byteOffset + view.byteLength)));
    assert.deepEqual(q.slice(0, 4).map(v => +v.toFixed(4) || 0), [0, 0, 0, 1], "-1 and 1 are the same turn: kept on the short side");
    assert.deepEqual(q.slice(8, 12).map(v => +v.toFixed(4) || 0), [0, 0, 0, 1], "the loop's last key is the first");
    assert.ok(anim.channels.some(c => c.target.node === n("hips") && c.target.path === "translation"));
    assert.throws(() => clipToVrma({ keys: [] }), /clip_empty/);
    assert.throws(() => clipToVrma({ keys: [{ t: 0 }] }), /clip_no_rest/);
});

test("core: a clip is exported into one's own parts as a motion; characters are described by their bones; lost references are listed", async () => {
    const { root, content } = await withWorkshop();
    const lib = new ContentLibrary(content); await lib.add(path.join(ROOT, "samples/content/author.robo")); lib.close();
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: path.join(content, "user"), content, workshop: root });
    await core.open();
    const s = core.session("studio");
    await core.bus.apply(s, [{ type: "entity.put", args: { kind: "clip", id: "clip-wave", data: { title: "手を振る", loop: true, length: 1, rest: { hips: [0, 0.9, 0], rightUpperArm: [-0.1, 0.3, 0] }, keys: [{ t: 0, bones: {} }, { t: 0.5, bones: { rightUpperArm: [0, 0, -0.38, 0.92] } }] } } }]);
    const x = await core.exportClip(s, { id: "clip-wave" });
    assert.match(x.motion, /^me\.workshop\//);
    const motion = core.packages().find(p => p.id === "me.workshop").motions.find(m => m.id === x.motion);
    assert.equal(motion.title, "手を振る"); assert.equal(motion.loop, true);
    assert.equal(core.project.get("clip", "clip-wave").data.exported, x.motion);
    // The robot: VRM 1.0, its bones and a rig signature that ignores everything but the skeleton.
    const robo = await core.describeCharacter({ ref: "author.robo/robo" });
    assert.equal(robo.vrm, 1);
    assert.ok(robo.bones.includes("hips") && robo.bones.includes("rightHand"));
    assert.match(robo.rigSignature, /^[0-9a-f]{16}$/);
    const roboBytes = fs.readFileSync(path.join(ROOT, "samples/content/author.robo", readJson(path.join(ROOT, "samples/content/author.robo/kei-content.json")).characters[0].file));
    const { readGlb: rg, writeGlb: wg } = require("../../app/src/main/glb-edit");
    const g = rg(roboBytes); g.json.asset.generator = "another tool"; for (const m of g.json.materials ?? []) m.name = "renamed";
    const again = tmp("robo2"); fs.cpSync(path.join(ROOT, "samples/content/author.robo"), again, { recursive: true });
    const man = readJson(path.join(again, "kei-content.json")); man.id = "other.robo"; man.characters = man.characters.map(c => ({ ...c, id: c.id.replace("author.robo", "other.robo") }));
    fs.writeFileSync(path.join(again, "kei-content.json"), JSON.stringify(man)); fs.writeFileSync(path.join(again, man.characters[0].file), wg(g.json, g.rest));
    const lib2 = new ContentLibrary(content); await lib2.add(again); lib2.close();
    assert.equal((await core.describeCharacter({ ref: man.characters[0].id })).rigSignature, robo.rigSignature, "re-exported with other materials: the same body");
    // What works name that the room no longer has.
    const made = await core.createWork(s, { scene: "author.library-scene/library" });
    await core.bus.apply(s, [{ type: "entity.update", args: { kind: "work", id: made.work.id, set: { layout: { pieces: { sofa: { at: [0, 0, 0] } }, items: [], places: {} }, bindings: { rules: {}, roles: {}, objects: { "author.library-scene/library:object.gone": "open:focus" } } } } }]);
    await core.bus.apply(s, [{ type: "entity.create", args: { kind: "fit", id: "author.robo/robo", data: { faces: { happy: "superHappy" } } } }]);
    const r = await core.reconcile();
    assert.equal(r.ok, false);
    const lost = r.items.flatMap(i => i.lost).join("／");
    assert.match(lost, /「sofa」が部屋にありません/); assert.match(lost, /「object\.gone」の物が部屋にありません/); assert.match(lost, /表情「superHappy」/);
    core.close();
});

test("blender scripts: an agent's script waits for a person; once approved it runs in Blender (a stand-in here) and its output comes back", async () => {
    const root = tmp("bl"), content = tmp("blc");
    fs.mkdirSync(path.join(root, "me.workshop"), { recursive: true });
    // A stand-in for Blender that runs on every system: node with a script (a launcher list in settings.json).
    const fake = path.join(root, "blender.js");
    fs.writeFileSync(fake, `console.log("args: " + process.argv.slice(2).join(" "));\n`);
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ blender: [process.execPath, fake] }));
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content, workshop: root });
    await core.open();
    const agent = core.session("mcp", "claude-code"), studio = core.session("studio");
    const asked = await core.methods()["blender.run"](agent, { code: "import bpy; print(len(bpy.data.objects))" });
    assert.deepEqual([asked.status, asked.reasons], ["pending_approval", ["exec"]]);
    await core.bus.approve(studio, asked.proposal);
    assert.match(core.lastBlender.text, /--background --python-expr import bpy/);
    await assert.rejects(core.methods()["blender.run"](studio, { code: "x", blend: "../../outside.blend" }), /inside one's own parts/);
    core.close();
});

// ---- P3: the built-in agent, outside MCP servers, workflows (docs/sdk/STUDIO-AGENT.md)
const llm = require("../../app/src/core/llm");
test("llm: one conversation turned into Anthropic, OpenAI-compatible and Gemini requests (tools, tool results, pictures), and their replies read back", async () => {
    const messages = [
        { role: "user", content: [{ type: "text", text: "部屋を作って" }] },
        { role: "assistant", content: [{ type: "text", text: "撮ります" }, { type: "tool_call", id: "c1", name: "render_capture", args: { work: "w" } }] },
        { role: "user", content: [{ type: "tool_result", id: "c1", name: "render_capture", content: [{ type: "text", text: "front" }, { type: "image", mime: "image/jpeg", data: "QUJD" }] }] },
    ];
    const tools = [{ name: "ext__blender.mcp__get scene", description: "d", inputSchema: { type: "object", properties: {}, additionalProperties: false } }];
    const sent = [];
    const fake = reply => async (url, init) => { sent.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return { ok: true, status: 200, text: async () => JSON.stringify(reply) }; };
    let r = await llm.chat({ provider: "anthropic", model: "claude-x", apiKey: "k" }, { system: "S", messages, tools }, { fetchImpl: fake({ content: [{ type: "text", text: "見ました" }, { type: "tool_use", id: "t2", name: "ext__blender_mcp__get_scene", input: { a: 1 } }], stop_reason: "tool_use" }) });
    assert.equal(sent[0].url, "https://api.anthropic.com/v1/messages");
    assert.equal(sent[0].headers["x-api-key"], "k");
    assert.equal(sent[0].body.messages[2].content[0].content[1].type, "image", "pictures stay inside the tool result");
    assert.equal(sent[0].body.tools[0].name, "ext__blender_mcp__get_scene", "tool names made safe for the API");
    assert.deepEqual(r.toolCalls, [{ id: "t2", name: "ext__blender.mcp__get scene", args: { a: 1 } }], "and given back as they were");
    r = await llm.chat({ provider: "openai", model: "local", baseUrl: "http://127.0.0.1:1234/v1" }, { system: "S", messages, tools }, { fetchImpl: fake({ choices: [{ message: { content: "OK", tool_calls: [{ id: "x", function: { name: "validate", arguments: "{\"work\":\"w\"}" } }] }, finish_reason: "tool_calls" }] }) });
    const o = sent[1].body.messages;
    assert.equal(sent[1].url, "http://127.0.0.1:1234/v1/chat/completions");
    assert.deepEqual(o.map(m => m.role), ["system", "user", "assistant", "tool", "user"], "a tool message, then the pictures as a user message");
    assert.equal(o[4].content[0].image_url.url, "data:image/jpeg;base64,QUJD");
    assert.deepEqual(r.toolCalls, [{ id: "x", name: "validate", args: { work: "w" } }]);
    r = await llm.chat({ provider: "gemini", model: "gemini-x", apiKey: "g" }, { system: "S", messages, tools }, { fetchImpl: fake({ candidates: [{ content: { parts: [{ text: "はい" }, { functionCall: { name: "validate", args: {} } }] } }] }) });
    assert.match(sent[2].url, /models\/gemini-x:generateContent$/);
    assert.equal(sent[2].body.contents[1].role, "model");
    assert.ok(sent[2].body.contents[2].parts.some(p => p.functionResponse) && sent[2].body.contents[2].parts.some(p => p.inlineData));
    assert.equal(sent[2].body.tools[0].functionDeclarations[0].parameters.additionalProperties, undefined);
    assert.equal(r.toolCalls[0].name, "validate");
    await assert.rejects(llm.chat({ provider: "openai", model: "m" }, { system: "", messages: [] }, { fetchImpl: async () => ({ ok: false, status: 401, text: async () => "no" }) }), e => e.code === "llm_key");
    // A real request over HTTP (an OpenAI-compatible server on this computer).
    const http = require("node:http");
    const server = http.createServer((req, res) => { let b = ""; req.on("data", d => b += d); req.on("end", () => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ choices: [{ message: { content: `got ${JSON.parse(b).messages.length}` } }] })); }); });
    await new Promise(r2 => server.listen(0, "127.0.0.1", r2));
    r = await llm.chat({ provider: "openai", model: "m", baseUrl: `http://127.0.0.1:${server.address().port}/v1` }, { system: "S", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] });
    assert.equal(r.text, "got 2");
    server.close();
});

// A scripted model: each call returns the next reply, and remembers what it was shown.
function scripted(replies, seen = []) { let i = 0; return async (settings, req) => { seen.push(JSON.parse(JSON.stringify(req.messages))); const r = replies[Math.min(i++, replies.length - 1)]; return typeof r === "function" ? r(req) : r; }; }
const call = (name, args = {}, id = name) => ({ text: "", toolCalls: [{ id, name, args }] });
test("agent: makes a work with Kei's tools, looks at it (pictures go back to the model, older ones become a note), and a delete waits for a person", async () => {
    const content = await withSamples(), seen = [];
    const core = new StudioCore({ project: tmp("p"), keiUser: keiFiles({}), content, workshop: tmp("ws"), chatImpl: scripted([
        call("library_list", { kind: "scenes" }),
        call("work_create", { title: "図書館", scene: "author.library-scene/library" }),
        req => call("render_capture", { work: JSON.parse(req.messages.at(-1).content[0].content[0].text).work.id, angles: ["front"] }, "c1"),
        req => call("render_capture", { work: core.project.list("work")[0], angles: ["scene"] }, "c2"),
        req => call("edit_apply", { commands: [{ type: "entity.delete", args: { kind: "work", id: core.project.list("work")[0] } }] }),
        { text: "図書館の作品を作り、正面から確かめました。", toolCalls: [] },
    ], seen) });
    await core.open();
    core.provide("render.capture", "test", async job => ({ images: job.angles.map(angle => ({ angle, mime: "image/jpeg", data: Buffer.from("jpg").toString("base64") })), notes: [] }));
    const studio = core.session("studio");
    const events = [];
    const { run } = core.methods()["agent.start"](studio, { goal: "図書館で読書する作品を作って", settings: { provider: "openai", model: "m" } });
    core.on((m, p) => { if (m === "agent.event" && p.run === run) events.push(p.event); });
    await core.agents.runs.get(run).done;
    const got = core.agents.get(run);
    assert.equal(got.status, "done");
    assert.equal(got.result, "図書館の作品を作り、正面から確かめました。");
    assert.equal(core.project.list("work").length, 1, "the delete was not applied");
    assert.equal(core.bus.listProposals()[0].actor, "agent:kei-studio");
    // The second picture is shown; by the fifth call the first one has become a note.
    const fourth = seen[3], toolResults = m => m.flatMap(x => x.content).filter(p => p.type === "tool_result");
    assert.ok(toolResults(fourth).at(-1).content.some(c => c.type === "image"), "the model saw the picture");
    const last = seen.at(-1);
    assert.ok(toolResults(last).filter(r => r.name === "render_capture").every(r => r.content.some(c => c.type === "image")), "two pictures are kept");
    assert.ok(events.some(e => e.type === "result" && e.name === "render_capture" && e.pictures?.length === 1));
    assert.throws(() => core.methods()["agent.start"](core.session("mcp", "x"), { goal: "x" }), /forbidden/, "only a person starts it");
    core.close();
});

test("agent with outside MCP servers: read tools run, code asks and can be declined, a generator's files land in inbox/", async () => {
    const dir = tmp("mcpsrv"), server = path.join(dir, "server.js");
    fs.writeFileSync(server, `
const rl = require("readline").createInterface({ input: process.stdin });
const out = m => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
rl.on("line", l => { const m = JSON.parse(l); if (m.id === undefined) return;
  if (m.method === "initialize") return out({ id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake" } } });
  if (m.method === "tools/list") return out({ id: m.id, result: { tools: [
    { name: "get_scene_info", description: "info", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
    { name: "execute_blender_code", description: "run", inputSchema: { type: "object" } },
    { name: "generate_texture", description: "make", inputSchema: { type: "object" } } ] } });
  if (m.method === "tools/call") { const n = m.params.name;
    if (n === "get_scene_info") return out({ id: m.id, result: { content: [{ type: "text", text: "3 objects" }] } });
    if (n === "generate_texture") return out({ id: m.id, result: { content: [{ type: "image", mimeType: "image/png", data: Buffer.from("PNG").toString("base64") }] } });
    return out({ id: m.id, result: { content: [{ type: "text", text: "ran" }] } }); } });`);
    const ws = tmp("ws");
    fs.writeFileSync(path.join(ws, "settings.json"), JSON.stringify({ mcpServers: [{ id: "blender", name: "Blender MCP", command: process.execPath, args: [server] }] }));
    const core = new StudioCore({ project: tmp("p"), keiUser: keiFiles({}), workshop: ws, chatImpl: scripted([
        call("ext__blender__get_scene_info"), call("ext__blender__execute_blender_code", { code: "bpy.ops.object.delete()" }), call("ext__blender__generate_texture", { prompt: "wood" }),
        { text: "終わりました", toolCalls: [] }]) });
    await core.open();
    const studio = core.session("studio");
    const tools = await core.methods()["agent.tools"]();
    assert.deepEqual(tools.ext.map(t => [t.tool, t.risk, t.asks]), [["get_scene_info", "read", false], ["execute_blender_code", "exec", true], ["generate_texture", "generate", true]]);
    const events = [];
    const { run } = core.methods()["agent.start"](studio, { goal: "木の床にして", settings: { provider: "openai", model: "m" } });
    core.on((m, p) => {
        if (m !== "agent.event" || p.run !== run) return;
        events.push(p.event);
        if (p.event.type === "ask") core.methods()["agent.answer"](studio, { run, ask: p.event.ask, yes: p.event.tool === "generate_texture" });
    });
    await core.agents.runs.get(run).done;
    const asks = events.filter(e => e.type === "ask");
    assert.deepEqual(asks.map(a => [a.tool, a.risk]), [["execute_blender_code", "exec"], ["generate_texture", "generate"]]);
    assert.match(asks[0].args, /bpy\.ops\.object\.delete/, "the code is shown to the person");
    assert.ok(events.some(e => e.type === "result" && e.text === "人が断りました"));
    assert.equal(core.inbox().length, 1, "the generated picture is in inbox/");
    assert.match(events.find(e => e.inbox?.length)?.inbox[0], /^blender-.*\.png$/);
    assert.throws(() => core.methods()["agent.configure"](core.session("mcp", "x"), { mcpServers: [] }), /forbidden/, "an agent cannot add servers (they run commands)");
    core.close();
});

test("workflows: the agent does a step and its gates run; a person does one by hand, reviews, and can go back to before the step", async () => {
    const content = await withSamples();
    const core = new StudioCore({ project: tmp("p"), keiUser: keiFiles({}), content, workshop: tmp("ws"), chatImpl: scripted([{ text: "ケイは VRM 1.0 で、表情もそろっています。", toolCalls: [] }]) });
    await core.open();
    const studio = core.session("studio"), m = core.methods();
    assert.deepEqual(m["workflow.templates"]()[0].steps.map(s => s.id), ["model", "motion", "room", "items", "bindings", "package"]);
    const w = m["workflow.start"](studio, { goal: "図書館で読書するケイ" });
    assert.throws(() => m["workflow.run"](studio, { run: w.id, step: "room" }), /step_order/, "in order");
    const started = m["workflow.run"](studio, { run: w.id, step: "model", settings: { provider: "openai", model: "m" } });
    await core.agents.runs.get(started.agentRun).done; await wait(50);
    let run = m["workflow.get"](studio, { run: w.id });
    assert.equal(run.steps[0].status, "done", "no review for this step; validate passed");
    assert.match(run.steps[0].summary, /VRM 1\.0/);
    m["workflow.skip"](studio, { run: w.id, step: "motion" });
    // The room by hand (an outside agent could do the same through workflow_step_begin / _done).
    const agent = core.session("mcp", "codex");
    m["workflow.manual"](agent, { run: w.id, step: "room" });
    await core.createWork(agent, { scene: "author.library-scene/library", title: "図書館" });
    run = await m["workflow.complete"](agent, { run: w.id, step: "room", summary: "図書館の作品を作った" });
    assert.equal(run.steps[2].status, "review");
    assert.throws(() => m["workflow.approve"](agent, { run: w.id, step: "room" }), /forbidden/, "the person reviews");
    // Not like this: back to before the step (the work goes), and again.
    const back = await m["workflow.redo"](studio, { run: w.id, step: "room", feedback: "窓辺にして", restore: true });
    assert.equal(back.restored.status, "applied");
    assert.equal(core.project.list("work").length, 0);
    assert.equal(back.run.steps[2].status, "redo");
    assert.equal(back.run.steps[2].feedback, "窓辺にして");
    m["workflow.manual"](studio, { run: w.id, step: "room" });
    await core.createWork(studio, { scene: "author.library-scene/library" });
    await m["workflow.complete"](studio, { run: w.id, step: "room" });
    run = m["workflow.approve"](studio, { run: w.id, step: "room" });
    assert.equal(run.steps[2].status, "done");
    assert.equal(m["workflow.list"]()[0].current, "items");
    core.close();
});

// ---- P4: where she can walk (docs/sdk/STUDIO-LAYOUT.md)
test("walking: a 10 cm floor grid around furniture; the way goes around what was moved; a place walled in is said to be out of reach", async () => {
    const r = roomPieces(fs.readFileSync(path.join(ROOT, "samples/content/author.library-scene/library.glb")));
    let map = P.walkmap(r.grouped, {});
    assert.deepEqual([map.w, map.h, map.floorY], [80, 80, 0]);
    assert.deepEqual(P.route(map, [-0.4, -0.2], [-2.85, 0.6]), [[-2.85, 0.6]], "nothing in between: straight");
    map = P.walkmap(r.grouped, { pieces: { lectern: { at: [-1.6, 0, 0.2] } } });
    const way = P.route(map, [-0.4, -0.2], [-2.85, 0.6]);
    assert.ok(way.length > 1, "around the lectern");
    const blockedAt = ([x, z]) => map.blocked[Math.floor((z - map.z0) / map.cell) * map.w + Math.floor((x - map.x0) / map.cell)];
    for (let k = 0, prev = [-0.4, -0.2]; k < way.length; prev = way[k++]) for (let t = 0; t <= 20; t++) assert.equal(blockedAt([prev[0] + (way[k][0] - prev[0]) * t / 20, prev[1] + (way[k][1] - prev[1]) * t / 20]), 0, "never through furniture");
    // A seat is inside its chair: the way ends at the nearest free place.
    const seat = P.route(P.walkmap(r.grouped, {}), [-0.4, -0.2], [0.9, -0.37]);
    assert.ok(Math.hypot(seat.at(-1)[0] - 0.9, seat.at(-1)[1] + 0.37) < 0.3);
    // A room with a corner walled off by four boxes: the place there is out of reach.
    const box = (min, max) => ({ min, max });
    const nodes = [{ id: 0, name: "floor", mesh: true, box: box([-3, -0.1, -3], [3, 0, 3]), extras: {} },
        { id: 1, name: "a", mesh: true, box: box([1, 0, 1], [3, 1, 1.1]), extras: { kei_fixed: true } }, { id: 2, name: "b", mesh: true, box: box([1, 0, 1], [1.1, 1, 3]), extras: { kei_fixed: true } }];
    const g = P.group(nodes, []);
    const m2 = P.walkmap(g, {});
    assert.equal(P.route(m2, [0, 0], [2, 2]), null, "the corner behind the boxes cannot be reached");
    assert.ok(P.route(m2, [0, 0], [-2, -2]), "elsewhere can");
});

test("core: a room says which places she cannot walk to (after the layout), and validate passes it on", async () => {
    const content = await withSamples();
    const core = new StudioCore({ project: tmp("p"), keiUser: keiFiles({}), content });
    await core.open();
    const s = core.session("studio");
    const made = await core.createWork(s, { scene: "author.library-scene/library" });
    let room = await core.describeRoom({ work: made.work.id });
    assert.deepEqual(room.unreachable, []);
    assert.ok(room.walkable > 0.5);
    // The shelf turned across the window side, the lectern and the armchair closing the gaps.
    await core.setLayout(s, { work: made.work.id, pieces: { "object.shelf": { at: [-2.1, 0, 0.6], yaw: Math.PI / 2 }, lectern: { at: [-2.85, 0, -1.4] }, armchair: { at: [-2.85, 0, 2.6] } } });
    room = await core.describeRoom({ work: made.work.id });
    assert.ok(room.unreachable.includes("anchor.window.view"), JSON.stringify(room.unreachable));
    assert.ok((await core.validate({ work: made.work.id })).works[0].notes.some(n => /anchor\.window\.view」まで歩いて行けません/.test(n)));
    // The lectern a little further: a gap opens again.
    await core.setLayout(s, { work: made.work.id, pieces: { lectern: { at: [-2.9, 0, -2.2] } } });
    assert.ok(!(await core.describeRoom({ work: made.work.id })).unreachable.includes("anchor.window.view"));
    core.close();
});

test("contacts and tuning: a seat with nothing under it is said; fits keep physics and MToon tuning; Play-in-Editor passes the trace and a click's performance on", async () => {
    const content = await withSamples();
    const core = new StudioCore({ project: tmp("p"), keiUser: keiFiles({}), content });
    await core.open();
    const s = core.session("studio");
    const made = await core.createWork(s, { scene: "author.library-scene/library" });
    let room = await core.describeRoom({ work: made.work.id });
    assert.ok(!room.notes.some(n => /座る場所/.test(n)), room.notes.join("／"));
    await core.setLayout(s, { work: made.work.id, places: { "anchor.seat.armchair": { at: [0, 0.45, 1.5], yaw: 0 } } });
    room = await core.describeRoom({ work: made.work.id });
    assert.ok(room.notes.some(n => /「anchor\.seat\.armchair」の下に座れる物がありません/.test(n)));
    // Fits: the VRM's own physics and MToon look, kept in range.
    const F = require("../../app/src/renderer/stage/fit.js");
    assert.deepEqual(F.clean({ spring: { stiffness: 9, drag: "x" }, look: { shade: -3, outline: 2 } }).spring, { stiffness: 3, gravity: 1, drag: 1 });
    assert.deepEqual(F.clean({ look: { shade: -3, outline: 2 } }).look, { shade: -1, outline: 2, rim: 1 });
    // One's own expressions: shape keys and existing expressions under a new name; bad names and weights are dropped or kept in range.
    const own = F.clean({ expressions: { shy: { label: "照れ", morphs: [["Fcl_MTH_Small", 0.6], ["x", 3], [5, 1]], from: [["happy", 0.4], ["../bad", 1]] }, "1bad": { label: "x" }, nope: "x" } }).expressions;
    assert.deepEqual(Object.keys(own), ["shy"]);
    assert.deepEqual(own.shy, { label: "照れ", morphs: [["Fcl_MTH_Small", 0.6], ["x", 1]], from: [["happy", 0.4]] });
    // Play-in-Editor: a click on the magic book plays what it is bound to (a performance here).
    await core.bus.apply(s, [{ type: "entity.update", args: { kind: "work", id: made.work.id, set: { bindings: { rules: {}, roles: {}, objects: { "author.library-scene/library:object.magic-book": "perform:author.reading-motions/break" } } } } }]);
    const jobs = [];
    core.provide("render.capture", "t", async job => (jobs.push(job), { images: [0, 1, 2].map(i => ({ angle: `f${i}`, mime: "image/jpeg", data: "QQ==" })), trace: [{ t: 0, position: [0, 0, 0] }, { t: 1, position: [-1, 0, 0.5] }], video: { mime: "video/webm", data: "V0VCTQ==" }, notes: [] }));
    const r = await core.methods()["render.play"](s, { work: made.work.id, click: "魔法の本", seconds: 3, fps: 1 });
    assert.equal(jobs[0].performance, "author.reading-motions/break");
    assert.deepEqual(jobs[0].clip, { seconds: 3, fps: 1, video: true });
    assert.deepEqual(r.click, { object: "author.library-scene/library:object.magic-book", label: "魔法の本", action: "perform:author.reading-motions/break" });
    assert.equal(r.trace.length, 2); assert.equal(r.video, true);
    assert.equal(core.project.capture(r.id, "video").mime, "video/webm");
    core.close();
});

test("P5: a project's own workflow template; the CLI's new commands on a project nobody has open", async () => {
    const profile = tmp("prof"), content = path.join(profile, "content"), project = tmp("p");
    { const lib = new ContentLibrary(content); for (const d of ["author.library-scene", "author.reading-motions"]) await lib.add(path.join(ROOT, "samples/content", d)); lib.close(); }
    const core = new StudioCore({ project, keiUser: keiFiles({}), content });
    await core.open();
    const s = core.session("studio");
    await core.bus.apply(s, [{ type: "entity.put", args: { kind: "wftemplate", id: "quick-room", data: { title: "部屋だけ", steps: [{ id: "room", title: "部屋", goal: "Make the work.", gates: ["validate", "nope"] }, { id: "bad id", goal: "x" }] } } }]);
    const t = core.methods()["workflow.templates"]().find(x => x.id === "quick-room");
    assert.deepEqual(t, { id: "quick-room", title: "部屋だけ", own: true, steps: [{ id: "room", title: "部屋", review: true }] });
    const run = core.methods()["workflow.start"](s, { template: "quick-room", goal: "窓辺の部屋" });
    assert.deepEqual(run.steps.map(x => [x.id, x.gates]), [["room", ["validate"]]]);
    const made = await core.createWork(s, { scene: "author.library-scene/library" });
    core.close();
    // The CLI: validate, room, build, builds.
    const cli = args => { const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/kei-studio.mjs"), "--project", project, ...args], { env: { ...process.env, KEI_PROFILE_DIR: profile }, encoding: "utf8", timeout: 30000 }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
    assert.equal(cli(["validate", made.work.id]).works[0].ok, true);
    assert.ok(cli(["room", made.work.id]).pieces.some(p => p.key === "armchair"));
    const built = cli(["build", made.work.id, "--title", "CLI で作った"]);
    assert.equal(built.title, "CLI で作った");
    assert.equal(cli(["builds"]).builds[0].version, built.version);
    assert.equal(cli(["install", built.id, built.version]).status, "pending_approval", "a command waits for a person to change Kei");
    assert.ok(cli(["workflows"]).templates.some(x => x.id === "quick-room"));
});

test("rooms from numbers: made into one's own parts with a home and camera; made again at another size keeps the id; undone back to the first", async () => {
    const { root, content } = await withWorkshop();
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: path.join(content, "user"), content, workshop: root });
    await core.open();
    const s = core.session("studio"), m = core.methods();
    const r = await m["room.make"](s, { spec: { title: "L の部屋", shape: "L", width: 6, depth: 5, height: 2.8, windows: 2, floor: "#a07050" } });
    assert.equal(r.status, "applied");
    assert.match(r.scene, /^me\.workshop\//);
    const own = () => core.packages().find(p => p.id === "me.workshop").scenes.find(x => x.id === r.scene);
    assert.equal(own().room.shape, "L"); assert.equal(own().room.width, 6);
    const file = path.join(root, "me.workshop", readJson(path.join(root, "me.workshop/kei-content.json")).scenes[0].file);
    const first = fs.readFileSync(file);
    const places = readPlaces(first).map(p => p.name ?? p);
    assert.ok(places.some(n => String(n).includes("home")), "a home to stand at");
    // Made again wider: the same id, new bytes; an agent's remake would wait, Studio's is applied.
    const again = await m["room.make"](s, { scene: r.scene, spec: { ...own().room, title: "L の部屋", width: 9 } });
    assert.equal(again.status, "applied"); assert.equal(again.scene, r.scene);
    assert.equal(own().room.width, 9);
    assert.notDeepEqual(fs.readFileSync(file), first);
    await core.bus.undoLast(s);
    assert.deepEqual(fs.readFileSync(file), first, "undo puts the first room back");
    assert.equal(own().room.width, 6);
    // Only rooms made so can be made again.
    const other = await m["room.make"](s, { scene: "author.library-scene/library", spec: { width: 5 } }).catch(e => e);
    assert.ok(other instanceof Error || other.status !== "applied");
    core.close();
});

test("llm with DeepSeek and pasted endpoints: no doubled path, text as a string, pictures as notes (or once more without them), reasoning kept for the next turn", async () => {
    const { chat, toOpenAI } = require("../../app/src/core/llm");
    const sent = [];
    const reply = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    const ok = msg => reply(200, { choices: [{ message: msg, finish_reason: "stop" }] });
    const pic = { role: "user", content: [{ type: "tool_result", id: "c1", name: "render_capture", content: [{ type: "text", text: "撮りました" }, { type: "image", mime: "image/png", data: "QQ==" }] }] };
    const hello = { role: "user", content: [{ type: "text", text: "こんにちは" }] };
    // DeepSeek: the official endpoint pasted whole; text as a string; the picture becomes a note; the reasoning comes back.
    let fetchImpl = async (url, init) => (sent.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization }), ok({ content: "OK", reasoning_content: "考えた" }));
    const r = await chat({ provider: "deepseek", model: "deepseek-reasoner", baseUrl: "https://api.deepseek.com/chat/completions/", apiKey: " sk-x \n" }, { system: "s", messages: [hello, { role: "assistant", content: [{ type: "reasoning", text: "前に考えた" }, { type: "tool_call", id: "c1", name: "render_capture", args: {} }] }, pic] }, { fetchImpl });
    assert.equal(sent[0].url, "https://api.deepseek.com/chat/completions");
    assert.equal(sent[0].auth, "Bearer sk-x");
    assert.equal(sent[0].body.messages[1].content, "こんにちは", "text alone is a plain string");
    assert.equal(sent[0].body.messages[2].reasoning_content, "前に考えた");
    assert.ok(!JSON.stringify(sent[0].body).includes("image_url"), "no picture goes to a text-only model");
    assert.match(sent[0].body.messages.at(-1).content, /画像は省きました/);
    assert.equal(r.reasoning, "考えた");
    // The default DeepSeek URL, and an Anthropic endpoint pasted whole.
    await chat({ provider: "deepseek", model: "deepseek-chat" }, { system: "s", messages: [hello] }, { fetchImpl });
    assert.equal(sent.at(-1).url, "https://api.deepseek.com/chat/completions");
    fetchImpl = async (url, init) => (sent.push({ url }), reply(200, { content: [{ type: "text", text: "OK" }] }));
    await chat({ provider: "anthropic", model: "m", baseUrl: "https://proxy.example/v1/messages" }, { system: "s", messages: [hello] }, { fetchImpl });
    assert.equal(sent.at(-1).url, "https://proxy.example/v1/messages");
    // Another OpenAI-compatible server that turns pictures away: once more without them, and said so.
    let n = 0;
    fetchImpl = async (url, init) => { const b = JSON.parse(init.body); sent.push({ body: b }); return ++n === 1 ? reply(400, { error: { message: "unknown variant `image_url`, expected `text`" } }) : ok({ content: "見えないけど OK" }); };
    const again = await chat({ provider: "openai", model: "local" }, { system: "s", messages: [pic] }, { fetchImpl });
    assert.equal(n, 2); assert.equal(again.imagesDropped, true); assert.equal(again.text, "見えないけど OK");
    assert.ok(!JSON.stringify(sent.at(-1).body).includes("image_url"));
    // Anthropic and Gemini leave reasoning parts out.
    const { toAnthropic, toGemini } = require("../../app/src/core/llm");
    const withR = [{ role: "assistant", content: [{ type: "reasoning", text: "x" }, { type: "text", text: "y" }] }];
    assert.deepEqual(toAnthropic("s", withR, []).messages[0].content, [{ type: "text", text: "y" }]);
    assert.deepEqual(toGemini("s", withR, []).contents[0].parts, [{ text: "y" }]);
    assert.equal(toOpenAI("s", [hello], []).messages[1].content, "こんにちは");
});

test("llm kinds and fine settings: Azure's key and version, OpenRouter's title, a local model without a key, an empty URL refused, temperature, headers, a timeout, and a proxy", async () => {
    const { chat, KINDS } = require("../../app/src/core/llm");
    const sent = [];
    const ok = () => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "OK" } }] }) });
    const fetchImpl = async (url, init) => (sent.push({ url, headers: init.headers, body: JSON.parse(init.body) }), ok());
    const hello = [{ role: "user", content: [{ type: "text", text: "hi" }] }];
    await chat({ provider: "azure", model: "my-deploy", baseUrl: "https://res.openai.azure.com/openai/deployments/my-deploy", apiKey: "az", apiVersion: "2025-01-01-preview" }, { system: "s", messages: hello }, { fetchImpl });
    assert.equal(sent.at(-1).url, "https://res.openai.azure.com/openai/deployments/my-deploy/chat/completions?api-version=2025-01-01-preview");
    assert.equal(sent.at(-1).headers["api-key"], "az"); assert.equal(sent.at(-1).headers.authorization, undefined);
    await chat({ provider: "openrouter", model: "openai/gpt-4.1", apiKey: "or", temperature: "0.2", maxTokens: 900, headers: { "HTTP-Referer": "https://kei.example", Host: "evil" } }, { system: "s", messages: hello }, { fetchImpl });
    assert.equal(sent.at(-1).url, "https://openrouter.ai/api/v1/chat/completions");
    assert.deepEqual([sent.at(-1).headers["x-title"], sent.at(-1).headers["HTTP-Referer"], sent.at(-1).headers.Host], ["Kei Studio", "https://kei.example", undefined]);
    assert.deepEqual([sent.at(-1).body.temperature, sent.at(-1).body.max_tokens], [0.2, 900]);
    await chat({ provider: "ollama", model: "qwen2.5vl" }, { system: "s", messages: hello }, { fetchImpl });
    assert.deepEqual([sent.at(-1).url, sent.at(-1).headers.authorization], ["http://127.0.0.1:11434/v1/chat/completions", undefined]);
    await assert.rejects(chat({ provider: "custom", model: "m" }, { system: "s", messages: hello }, { fetchImpl }), /llm_url/);
    await assert.rejects(chat({ provider: "codex", model: "" }, { system: "s", messages: hello }, { fetchImpl }), /llm_provider/, "Codex is not spoken to over HTTP");
    assert.equal(KINDS.codex.key, false); assert.equal(KINDS.ollama.key, false);
    // A timeout ends a call that does not answer.
    const slow = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    await assert.rejects(chat({ provider: "openai", model: "m", apiKey: "k", timeout: 5 }, { system: "s", messages: hello }, { fetchImpl: (u, i) => { const p = slow(u, i); setTimeout(() => i.signal.dispatchEvent?.(new Event("abort")), 10); return p; } }).catch(e => { throw e; }), /llm_timeout|llm_unreachable/);
    // Through a proxy: plain http is handed to the proxy whole; https asks for a tunnel (refused here).
    const http = require("node:http");
    const seen = [];
    const proxy = http.createServer((req, res) => { let b = ""; req.on("data", d => { b += d; }); req.on("end", () => { seen.push([req.method, req.url, JSON.parse(b).model]); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: { content: "via proxy" } }] })); }); });
    proxy.on("connect", (req, socket) => { seen.push(["CONNECT", req.url]); socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); });
    await new Promise(r => proxy.listen(0, "127.0.0.1", r));
    const at = `http://127.0.0.1:${proxy.address().port}`;
    const r = await chat({ provider: "custom", model: "m1", baseUrl: "http://api.internal:9000/v1", proxy: at }, { system: "s", messages: hello });
    assert.equal(r.text, "via proxy");
    assert.deepEqual(seen[0], ["POST", "http://api.internal:9000/v1/chat/completions", "m1"]);
    await assert.rejects(chat({ provider: "openai", model: "m", apiKey: "k", proxy: at }, { system: "s", messages: hello }), /proxy_refused|403/);
    assert.deepEqual(seen.at(-1), ["CONNECT", "api.openai.com:443"]);
    proxy.close();
});

test("profiles: one older setting reads as メイン; profiles saved, chosen, named per run; the key stays out of the file", async () => {
    const root = tmp("prof");
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ agent: { provider: "openai", model: "gpt-4.1" } }));
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content: tmp("profc"), workshop: root });
    await core.open();
    const s = core.session("studio"), m = core.methods();
    let v = m["agent.settings"]();
    assert.deepEqual(v.profiles.map(x => [x.id, x.name, x.provider]), [["main", "メイン", "openai"]]);
    assert.equal(v.active, "main"); assert.equal(v.kinds.codex.key, false); assert.equal(v.kinds.deepseek.models, undefined, "no fixed list of models");
    v = m["agent.configure"](s, { profiles: [...v.profiles, { id: "codex", name: "Codex", provider: "codex", model: "", codexPath: ["node", "x.js"], apiKey: "never" }, { id: "Bad id!", provider: "nope", headers: { "X-A": "1", "Bad\nH": "x" } }] });
    assert.equal(v.profiles.length, 3);
    assert.deepEqual([v.profiles[1].provider, v.profiles[1].codexPath], ["codex", ["node", "x.js"]]);
    assert.match(v.profiles[2].id, /^p-/); assert.equal(v.profiles[2].provider, "anthropic"); assert.deepEqual(v.profiles[2].headers, { "X-A": "1" });
    assert.ok(!fs.readFileSync(path.join(root, "settings.json"), "utf8").includes("never"), "no key in the file");
    v = m["agent.configure"](s, { active: "codex" });
    assert.equal(v.agent.id, "codex");
    assert.equal(core.agentSettingsFor({}).provider, "codex");
    assert.deepEqual([core.agentSettingsFor({ profile: "main", settings: { apiKey: "k" } }).model, core.agentSettingsFor({ profile: "main", settings: { apiKey: "k" } }).apiKey], ["gpt-4.1", "k"]);
    // { agent } changes the chosen one, as the older screen did.
    v = m["agent.configure"](s, { agent: { model: "gpt-5-codex" } });
    assert.deepEqual([v.agent.id, v.agent.model], ["codex", "gpt-5-codex"]);
    core.close();
});

test("codex: Kei Agent runs the user's Codex CLI with Kei Studio's MCP server for the run, the request on stdin; its events become the conversation; a login is asked for plainly", async () => {
    const { runCodex, codexArgs, codexStatus } = require("../../app/src/core/codex");
    const dir = tmp("codex"), fake = path.join(dir, "codex.js"), seen = path.join(dir, "seen.json");
    fs.writeFileSync(fake, `
const fs = require("node:fs"); const args = process.argv.slice(2);
if (args[0] === "login") { if (fs.existsSync(${JSON.stringify(path.join(dir, "out"))})) { console.log("Not logged in"); process.exit(1); } console.log("Logged in using ChatGPT"); process.exit(0); }
let input = ""; process.stdin.on("data", d => { input += d; }); process.stdin.on("end", () => {
  fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, input }));
  if (fs.existsSync(${JSON.stringify(path.join(dir, "out"))})) { console.log(JSON.stringify({ type: "error", message: "401 Unauthorized: please login" })); process.exit(1); }
  const say = o => console.log(JSON.stringify(o));
  say({ type: "thread.started", thread_id: "th-1" }); say({ type: "turn.started" });
  say({ type: "item.started", item: { id: "i1", type: "mcp_tool_call", server: "kei-studio", tool: "work_create", arguments: { scene: "lib" } } });
  say({ type: "item.completed", item: { id: "i1", type: "mcp_tool_call", server: "kei-studio", tool: "render_capture", result: { content: [{ type: "text", text: "撮りました" }, { type: "image", data: "QUJD", mimeType: "image/jpeg" }] } } });
  console.log("not json");
  say({ type: "item.completed", item: { id: "i2", type: "agent_message", text: "作りました。" } }); say({ type: "turn.completed", usage: {} });
});`);
    const events = [];
    const settings = { provider: "codex", model: "gpt-5-codex", codexPath: [process.execPath, fake] };
    const r = await runCodex({ goal: "図書館の作品を作って", settings, cwd: dir, profile: "/p", project: "/p/proj" }, e => events.push(e));
    assert.deepEqual(r, { text: "作りました。", thread: "th-1" });
    const got = readJson(seen);
    assert.equal(got.input, "図書館の作品を作って", "the request goes on stdin");
    assert.ok(!got.args.some(a => a.includes("図書館")), "never on the command line");
    assert.deepEqual(got.args.slice(0, 6), ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "-C"]);
    assert.ok(got.args.some(a => /^mcp_servers\.kei-studio\.args=\[".*kei-studio-mcp\.mjs"\]$/.test(a)));
    assert.ok(got.args.some(a => a.includes("KEI_STUDIO_PROJECT = \"/p/proj\"")));
    assert.deepEqual(got.args.slice(-3), ["-m", "gpt-5-codex", "-"]);
    assert.deepEqual(events.map(e => e.type), ["tool", "result", "text"]);
    assert.deepEqual(events[1].pictures, [{ mime: "image/jpeg", data: "QUJD" }]);
    // Continuing: the same Codex thread.
    assert.deepEqual(codexArgs({ resume: "th-1", cwd: dir, profile: "/p", project: "/p/proj" }).slice(-3), ["resume", "th-1", "-"]);
    // Through the agent runner, as Kei Agent starts it.
    const root = tmp("cxr");
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content: tmp("cxc"), workshop: root });
    await core.open();
    const runEvents = [];
    const { run } = core.agents.start({ goal: "続けて", settings }, (_id, e) => runEvents.push(e));
    await core.agents.runs.get(run).done;
    assert.equal(core.agents.get(run).status, "done");
    assert.equal(runEvents.at(-1).type, "done"); assert.equal(runEvents.at(-1).text, "作りました。");
    assert.match(runEvents[0].text, /Codex（ChatGPT のログイン）に頼みました/);
    const second = core.agents.start({ goal: "もう少し", settings, continue: run }, () => {});
    await core.agents.runs.get(second.run).done;
    assert.ok(readJson(seen).args.includes("resume"), "a follow-up continues Codex's thread");
    // Signed in? And when not: said plainly.
    assert.match((await codexStatus(settings)).text, /Logged in using ChatGPT/);
    fs.writeFileSync(path.join(dir, "out"), "");
    await assert.rejects(codexStatus(settings), e => e.code === "codex_login");
    await assert.rejects(runCodex({ goal: "x", settings, cwd: dir, profile: "/p", project: "/p/proj" }, () => {}), e => e.code === "codex_login" && /codex login/.test(e.message));
    await assert.rejects(runCodex({ goal: "x", settings: { codexPath: path.join(dir, "missing-codex") }, cwd: dir, profile: "/p", project: "/p/proj" }, () => {}), e => e.code === "codex_missing");
    core.close();
});

// ---- the whole way, permissions, Blender (kei-studio-agent-full-pipeline-permissions-sync.md)
// A model that calls the given tools one after another; each step may read what the last tool answered.
function scriptedModel(steps, seen) {
    let i = 0;
    return async (_settings, { messages }) => {
        const last = messages.at(-1)?.content?.find(p => p.type === "tool_result");
        const prev = last ? (() => { try { return JSON.parse(last.content.find(c => c.type === "text")?.text ?? "null"); } catch { return last.content.find(c => c.type === "text")?.text; } })() : null;
        if (last) seen.push({ name: last.name, result: prev, isError: last.isError });
        if (i >= steps.length) return { text: "できました。", toolCalls: [] };
        const [name, args] = steps[i++](prev);
        return { text: "", toolCalls: [{ id: `c${i}`, name, args }] };
    };
}
const runAgent = async (core, goal, permissionMode) => { const s = core.session("studio"); const { run } = core.methods()["agent.start"](s, { goal, permissionMode, settings: { provider: "anthropic", model: "m" } }); await core.agents.runs.get(run).done; return run; };

test("agent full creator pipeline: a room, Kei's bones, a motion with faces, a fit, a performance, plugin words, a work, a look with a shader, bindings, a picture, a package with all of it, installed and shown in Kei", async () => {
    const { root, content } = await withWorkshop();
    const profile = tmp("profile"), keiUser = keiFiles({ offers: { pages: [{ pluginId: "kei.bilibili", id: "bilibili", title: "ビリビリ" }], activities: [{ id: "music.playing" }] } });
    fs.cpSync(path.join(ROOT, "plugins", "kei.music"), path.join(profile, "kei-host", "plugins", "kei.music"), { recursive: true });
    fs.writeFileSync(path.join(profile, "kei-host", "state.json"), JSON.stringify({ "kei.music": { enabled: true } }));
    const seen = [], ids = {};
    const steps = [
        () => ["room_make", { title: "実験室", width: 5, depth: 4, windows: 1 }],
        p => { ids.scene = p.scene; return ["character_describe", { ref: "kei" }]; },
        p => { ids.rest = p.rest; return ["clip_create", { title: "手を振る", loop: true, exportMotion: true, keys: [
            { t: 0, bonesDeg: { rightUpperArm: [0, 0, -70] }, expressions: { happy: 0.2 } },
            { t: 0.5, bonesDeg: { rightUpperArm: [0, 0, -80], rightLowerArm: [0, -40, 0] }, hipsOffset: [0, -0.01, 0], expressions: { happy: 1 } },
            { t: 1, bonesDeg: { rightUpperArm: [0, 0, -70] } }] }]; },
        p => { ids.motion = p.export?.motion; return ["fit_set", { character: "kei", fit: { faces: { happy: [["happy", 1]] }, expressions: { wave: { label: "手を振る顔", from: [["happy", 0.8]] } } } }]; },
        () => ["performance_save", { id: "wave", title: "手を振る", anchor: { type: "stand", name: "home" }, motion: ids.motion, expression: "happy" }],
        () => ["vocabulary_list", {}],
        p => { ids.vocab = p; return ["work_create", { title: "実験室で手を振る", scene: ids.scene, performances: ["me.workshop/wave"] }]; },
        p => { ids.work = p.work.id; return ["look_save", { scope: "workshop", id: "lab-glow", title: "実験室の光", look: { post: "looks/lab-glow.glsl" }, shaders: { "looks/lab-glow.glsl": "void main() { gl_FragColor = vec4(1.0); }" }, work: ids.work }]; },
        () => ["work_bind", { work: ids.work, rules: { "agent.running": "me.workshop/wave" }, objects: { "object.window": "page:kei.bilibili/bilibili" }, roles: { bookshelf: "open:reading" }, time: 15 }],
        () => ["render_capture", { work: ids.work, angles: ["front"] }],
        () => ["package_build", { works: [ids.work], title: "実験室", author: "テスト", license: "CC0-1.0", force: true }],
        p => { ids.pkg = p; return ["package_install", { id: p.id, version: p.version }]; },
        () => ["work_activate", { work: ids.work, force: true }],
    ];
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser, content, workshop: root, profile, chatImpl: scriptedModel(steps, seen) });
    await core.open();
    core.provide("render.capture", "t", async job => ({ images: job.angles.map(angle => ({ angle, mime: "image/jpeg", data: "QQ==" })), notes: [] }));
    const run = await runAgent(core, "実験室で手を振るケイを作って、Kei に出して", "allow_all");
    const errors = seen.filter(x => x.isError).map(x => `${x.name}: ${JSON.stringify(x.result)}`);
    assert.deepEqual(errors, [], "every tool worked");
    assert.equal(core.agents.get(run).status, "done");
    // Kei's bones, a motion with its faces, and the fit.
    assert.ok(Array.isArray(ids.rest.hips) && ids.rest.rightUpperArm, "the official character's rest");
    assert.match(ids.motion, /^me\.workshop\//);
    const clip = core.project.list("clip").map(id => core.project.get("clip", id).data).find(c => c.title === "手を振る");
    assert.ok(Math.abs(Math.hypot(...clip.keys[0].bones.rightUpperArm) - 1) < 1e-6 && clip.keys[0].bones.rightUpperArm[2] < 0, "degrees became a unit quaternion");
    assert.ok(Math.abs(clip.keys[1].hips[1] - (ids.rest.hips[1] - 0.01)) < 1e-6);
    assert.equal(core.project.get("fit", "kei").data.expressions.wave.label, "手を振る顔");
    // The performance with its place made whole, the plugin pages, the bindings with the room's prefix.
    const ws = core.packages().find(p => p.id === "me.workshop");
    assert.deepEqual(ws.performances.find(p => p.id === "me.workshop/wave").anchor, { type: "stand", name: "anchor.stand.home" });
    assert.ok(ids.vocab.functions.includes("page:kei.bilibili/bilibili") && ids.vocab.functions.includes("page:kei.music/player"));
    assert.ok(!ids.vocab.functions.includes("page:kei.music/engine"), "a background page cannot be opened by a click");
    const work = core.project.get("work", ids.work).data;
    assert.equal(work.bindings.objects[`${ids.scene}:object.window`], "page:kei.bilibili/bilibili");
    assert.equal(work.look, "me.workshop/lab-glow"); assert.equal(work.time, 15);
    // The package carries the performance, the look and its shader; installed; the work is what Kei shows.
    const built = readJson(path.join(ids.pkg.dir, "kei-content.json"));
    assert.equal(built.performances.length, 1); assert.equal(built.looks.length, 1);
    assert.ok(fs.existsSync(path.join(ids.pkg.dir, "looks", "lab-glow.glsl")));
    assert.ok(core.packages().some(p => p.id === ids.pkg.id), "installed into Kei");
    assert.equal(readJson(path.join(keiUser, "works.json")).active, ids.work, "Kei shows it");
    const log = fs.readFileSync(path.join(root, "proj", ".kei", "oplog.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    const approved = log.filter(r => r.approvedBy === "studio:allow-all");
    assert.ok(approved.some(r => r.label === "作品を Kei に表示する") && approved.some(r => /パッケージ/.test(r.label)), "full permission is written in the history");
    assert.ok(approved.every(r => r.actor === "agent:kei-studio"), "still the agent's change (undoable as the agent's)");
    // Every tool's schema can go to every provider (no list of types).
    const { toGemini } = require("../../app/src/core/llm");
    const { TOOLS } = require("../../app/src/core/mcp");
    assert.equal(TOOLS.length, 57);
    assert.ok(!JSON.stringify(toGemini("s", [], TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })))).match(/"type":\[/));
    core.close();
});

// A stand-in for Blender (run by node): makes the .blend when told to save one, and for "LAB" code writes a room into
// the inbox and prints LAB_EXPORT_OK. Every run leaves a mark, to see whether it ran at all.
function fakeBlender(dir) {
    const { makeRoom } = require("../../app/src/core/roomgen");
    const glb = path.join(dir, "room.glb"); fs.writeFileSync(glb, makeRoom({ title: "lab", width: 4, depth: 4 }).bytes);
    const script = path.join(dir, "blender.js"), marks = path.join(dir, "runs.txt");
    fs.writeFileSync(script, `
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2), codes = args.filter((a, i) => args[i - 1] === "--python-expr");
fs.appendFileSync(${JSON.stringify(marks)}, JSON.stringify({ args, blend: process.env.KEI_BLEND_PATH, inbox: process.env.KEI_INBOX_DIR }) + "\\n");
if (codes.some(c => c.includes("save_as_mainfile")) && process.env.KEI_BLEND_PATH) fs.writeFileSync(process.env.KEI_BLEND_PATH, "BLENDER");
if (codes.some(c => c.includes("LAB"))) { fs.copyFileSync(${JSON.stringify(glb)}, path.join(process.env.KEI_INBOX_DIR, "lab.glb")); console.log("LAB_EXPORT_OK"); }
process.exit(codes.some(c => c.includes("FAIL")) ? 1 : 0);`);
    return { launch: [process.execPath, script], runs: () => { try { return fs.readFileSync(marks, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } } };
}

test("agent permissions: ask — declined runs nothing, allowed once returns Blender's answer in the same turn, full permission from the card lets the rest through; changed while waiting; nobody but a person may change them", async () => {
    const { root, content } = await withWorkshop();
    const bl = fakeBlender(tmp("blf"));
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ blender: bl.launch }));
    const seen = [];
    const steps = [
        () => ["workshop_part_remove", { id: "me.workshop/cup" }],
        () => ["blender_run_script", { code: "print('LAB')", blend: "blender/lab.blend" }],
        () => ["blender_run_script", { code: "print('LAB again')", blend: "blender/lab.blend" }],
        () => ["work_activate", { work: "nope" }],
        () => ["workshop_part_remove", { id: "me.workshop/cup" }],
    ];
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content, workshop: root, chatImpl: scriptedModel(steps, seen) });
    await core.open();
    const studio = core.session("studio"), m = core.methods();
    const answers = ["deny", "allow", "allow_all"], asked = [];
    core.on((method, p) => {
        if (method !== "agent.event" || p.event.type !== "ask") return;
        if (!answers.length) return;     // the later run is let through by changing its permission
        asked.push(p.event);
        const decision = answers.shift();
        // Before anything is decided, the proposal waits in the conversation only (not in Studio's 確認待ち) and Blender has not run.
        if (p.event.tool === "blender_run_script" && asked.length === 2) { assert.equal(bl.runs().length, 0, "Blender does not run before the person says yes"); assert.equal(m["proposal.list"]()[0].inline, true); }
        setTimeout(() => m["agent.answer"](studio, { run: p.run, ask: p.event.ask, decision }), 5);
    });
    const run = await runAgent(core, "部品を片づけて、実験室の部屋を Blender で作って", "ask");
    assert.equal(core.agents.get(run).status, "done");
    assert.deepEqual(asked.map(a => [a.kind, a.tool]), [["kei", "workshop_part_remove"], ["kei", "blender_run_script"], ["kei", "blender_run_script"]], "after 全権限を付与 nothing more is asked");
    // Declined: the cup is still there. Allowed once: Blender's answer came back with the call.
    assert.equal(seen[0].result.status, "rejected");
    assert.deepEqual([seen[1].result.status, seen[1].result.exit, seen[1].result.inbox, seen[1].result.created], ["applied", 0, ["lab.glb"], true]);
    assert.match(seen[1].result.output, /LAB_EXPORT_OK/);
    assert.equal(seen[2].result.blendExists, true); assert.equal(seen[2].result.created, false, "the second run opens the .blend it made");
    assert.equal(bl.runs().length, 2, "each approved script ran once (not before, not twice)");
    assert.equal(bl.runs()[1].args[0].endsWith("lab.blend"), true);
    // With full permission: a work that does not exist is refused before anything; the cup goes, undoably.
    assert.match(JSON.stringify(seen[3].result), /not_found/);
    assert.equal(seen[4].result.status, "applied");
    assert.ok(!core.packages().find(p => p.id === "me.workshop").props.some(p => p.id === "me.workshop/cup"));
    assert.equal(m["history.list"](studio, { limit: 50 }).filter(r => r.label === "自分のパーツ「me.workshop/cup」を消す").length, 1, "the declined removal did nothing; only the allowed one happened");
    // Changing the permission while a run waits lets it go on; only a person may change it.
    const waiting = [() => ["workshop_part_remove", { id: "me.workshop/none" }]];
    core.agents.chatImpl = scriptedModel([() => ["blender_run_script", { code: "print(1)" }]], []);
    let waitingAsk = null;
    const off = core.on((method, p) => { if (method === "agent.event" && p.event.type === "ask") waitingAsk = p; });
    const { run: r2 } = m["agent.start"](studio, { goal: "もう一度", permissionMode: "ask", settings: { provider: "anthropic", model: "m" } });
    for (let i = 0; i < 50 && !waitingAsk; i++) await wait(10);
    assert.ok(waitingAsk, "it asks");
    answers.length = 0;
    m["agent.permissions"](studio, { mode: "allow_all", run: r2, persist: false });
    await core.agents.runs.get(r2).done;
    assert.equal(core.agents.get(r2).status, "done");
    assert.equal(bl.runs().length, 3, "allowed by the change");
    off?.(); void waiting;
    const agentSession = core.session("mcp", "claude-code");
    for (const [method, params] of [["agent.permissions", { mode: "allow_all" }], ["agent.configure", { permissionMode: "allow_all" }], ["agent.answer", { run: r2, ask: "q1", decision: "allow_all" }], ["agent.start", { goal: "x", permissionMode: "allow_all" }]])
        assert.throws(() => m[method](agentSession, params), /forbidden/, `${method} is a person's`);
    assert.equal(m["agent.settings"]().permissionMode, null, "persist: false left the setting alone");
    m["agent.permissions"](studio, { mode: "ask" });
    assert.equal(m["agent.settings"]().permissionMode, "ask");
    core.close();
});

test("blender script runner: the request is checked first; a new .blend is made; the room it writes into the inbox comes in with its places", async () => {
    const { root, content } = await withWorkshop();
    const bl = fakeBlender(tmp("blf2"));
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ blender: bl.launch }));
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content, workshop: root });
    await core.open();
    const studio = core.session("studio"), agent = core.session("mcp", "claude-code"), m = core.methods();
    // Refused before it is proposed: outside one's parts, not a .blend, no code.
    await assert.rejects(m["blender.run"](agent, { code: "x", blend: "../outside.blend" }), /inside one's own parts|invalid_request/);
    await assert.rejects(m["blender.run"](agent, { code: "x", blend: "blender/a.txt" }), /invalid_request/);
    await assert.rejects(m["blender.run"](agent, { code: "" }), /invalid_request/);
    assert.equal(m["proposal.list"]().length, 0);
    // A person runs it at once: the .blend is made, the room lands in the inbox, Blender's answer comes back.
    const r = await m["blender.run"](studio, { code: "print('LAB')", blend: "blender/lab.blend" });
    assert.deepEqual([r.status, r.exit, r.inbox, r.blend, r.blendExists, r.created], ["applied", 0, ["lab.glb"], "blender/lab.blend", true, true]);
    assert.ok(fs.existsSync(path.join(root, "me.workshop", "blender", "lab.blend")));
    assert.equal(bl.runs()[0].inbox, path.join(root, "proj", "inbox"));
    const got = await m["inbox.import"](studio, { file: "lab.glb", kind: "scenes", title: "実験室", extra: { home: "anchor.stand.home" } });
    assert.ok(got.read.anchors.some(a => a.name === "anchor.stand.home"), "Kei read its places");
    assert.equal(m["workshop.list"]().scenes.find(x => x.id === got.part.id).home, "anchor.stand.home");
    assert.deepEqual(m["workshop.list"]().blends.map(b => b.file), ["blender/lab.blend"]);
    // A failing script says so.
    const bad = await m["blender.run"](studio, { code: "FAIL" });
    assert.equal(bad.exit, 1);
    core.close();
});

test("creator tools undone: a part replaced and removed comes back; a performance deleted comes back; one's own look; video motion checked before it is proposed", async () => {
    const { root, content } = await withWorkshop();
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content, workshop: root });
    await core.open();
    const studio = core.session("studio"), agent = core.session("mcp", "claude-code"), m = core.methods();
    const cupFile = path.join(root, "me.workshop", "cup.glb"), first = fs.readFileSync(cupFile);
    // Replaced by a file from the inbox (the id stays), then undone.
    fs.mkdirSync(path.join(root, "proj", "inbox"), { recursive: true });
    const { makeRoom } = require("../../app/src/core/roomgen");
    fs.writeFileSync(path.join(root, "proj", "inbox", "cup2.glb"), makeRoom({ width: 2, depth: 2 }).bytes);
    assert.equal((await m["workshop.replace"](agent, { id: "me.workshop/cup", file: "cup2.glb" })).status, "pending_approval", "an agent's replacement waits");
    assert.deepEqual(fs.readFileSync(cupFile), first, "nothing replaced before the approval");
    assert.equal((await m["workshop.replace"](studio, { id: "me.workshop/cup", file: "cup2.glb" })).status, "applied");
    assert.notDeepEqual(fs.readFileSync(cupFile), first);
    await core.bus.undoLast(studio);
    assert.deepEqual(fs.readFileSync(cupFile), first, "undo puts the file back");
    // Removed, then undone: the same id and file.
    await m["workshop.remove"](studio, { id: "me.workshop/cup" });
    assert.ok(!fs.existsSync(cupFile));
    await core.bus.undoLast(studio);
    assert.deepEqual(fs.readFileSync(cupFile), first);
    assert.ok(m["workshop.list"]().props.some(p => p.id === "me.workshop/cup"));
    await assert.rejects(m["workshop.remove"](studio, { id: "author.library-scene/library" }), /not_own_part/);
    // A performance: saved, deleted (an agent waits), deleted by a person, undone.
    m["performance.save"](studio, { performance: { id: "sit", title: "座る", anchor: { type: "seat", name: "chair" }, motion: "author.reading-motions/sit" } });
    assert.equal(m["workshop.list"]().performances[0].anchor.name, "anchor.seat.chair");
    assert.equal((await m["performance.delete"](agent, { id: "me.workshop/sit" })).status, "pending_approval");
    await m["performance.delete"](studio, { id: "me.workshop/sit" });
    assert.equal(m["workshop.list"]().performances.length, 0);
    await core.bus.undoLast(studio);
    assert.equal(m["workshop.list"]().performances[0].id, "me.workshop/sit");
    // The project's own look (as Kei Render saves them), put on a work.
    const w = await core.createWork(studio, { scene: "author.library-scene/library" });
    const look = await m["look.save"](studio, { scope: "mine", id: "warm", title: "あたたかい", basedOn: "universal.toon", tune: { exposure: 1.1 }, work: w.work.id });
    assert.equal(look.look, "mine/warm");
    assert.deepEqual(core.project.get("look", "mine/warm").data, { id: "mine/warm", title: "あたたかい", basedOn: "universal.toon", tune: { exposure: 1.1 } });
    assert.equal(core.project.get("work", w.work.id).data.look, "mine/warm");
    // Video motion: a missing video is refused before anything is proposed; the readiness is said.
    await assert.rejects(m["mocap.make"](agent, { video: "/nowhere/clip.mp4" }), /video_missing/);
    assert.equal(m["proposal.list"]().filter(p => p.label === "動画からモーションを作る").length, 0);
    const status = await m["mocap.status"]();
    assert.ok("vrmAddonFolder" in status);
    core.close();
});

test("p11 hotfixes and models from the server: the permission call is allowed; Qwen's enable_thinking and refused pictures retried; models listed for every kind; Codex's own models and its desktop CLI", async () => {
    // ① The app passes agent.permissions and agent.models on to the core.
    const mainSrc = fs.readFileSync(path.join(ROOT, "app/src/studio/main.js"), "utf8");
    const allowed = /const AGENT_CALLS = new Set\(\[([^\]]+)\]\)/.exec(mainSrc)[1];
    for (const m of ["agent.permissions", "agent.models", "agent.test", "agent.start"]) assert.ok(allowed.includes(`"${m}"`), `${m} is allowed`);
    const { chat, listModels } = require("../../app/src/core/llm");
    const reply = (status, body) => ({ ok: status < 300, status, text: async () => typeof body === "string" ? body : JSON.stringify(body) });
    const hello = [{ role: "user", content: [{ type: "text", text: "hi" }] }];
    // ② enable_thinking: once more with it, then sent from the first call for that server and model.
    let sent = [];
    const qwen = async (url, init) => { const b = JSON.parse(init.body); sent.push(b.enable_thinking); return b.enable_thinking === false ? reply(200, { choices: [{ message: { content: "OK" } }] }) : reply(400, { error: { message: "parameter.enable_thinking must be set to false for non-streaming calls" } }); };
    const q = { provider: "custom", model: "qwen3-32b", baseUrl: "https://dashscope.example/compatible-mode/v1", apiKey: "k" };
    assert.equal((await chat(q, { system: "s", messages: hello }, { fetchImpl: qwen })).text, "OK");
    assert.deepEqual(sent, [undefined, false]);
    sent = [];
    await chat(q, { system: "s", messages: hello }, { fetchImpl: qwen });
    assert.deepEqual(sent, [false], "remembered");
    // Pictures refused in other words (multi-modal, Chinese, "expected a string") fall back to notes too.
    const pic = { role: "user", content: [{ type: "tool_result", id: "c1", name: "render_capture", content: [{ type: "image", mime: "image/png", data: "QQ==" }] }] };
    for (const said of ["model is not multi-modal", "该模型不支持图片输入", "messages[1].content: expected a string"]) {
        let n = 0;
        const r = await chat({ provider: "custom", model: "t", baseUrl: "https://x.example/v1" }, { system: "s", messages: [pic] }, { fetchImpl: async () => ++n === 1 ? reply(400, { error: { message: said } }) : reply(200, { choices: [{ message: { content: "ok" } }] }) });
        assert.equal(r.imagesDropped, true, said);
    }
    // Models from the server, by kind, with the key as given; Azure's from its URL.
    const asked = [];
    const lister = async (url, init) => { asked.push([url, init.headers]);
        if (url.includes("anthropic")) return reply(200, { data: [{ id: "claude-x", display_name: "Claude X" }, { id: "claude-a" }] });
        if (url.includes("googleapis")) return reply(200, { models: [{ name: "models/gemini-z", displayName: "Gemini Z", supportedGenerationMethods: ["generateContent"] }, { name: "models/embed", supportedGenerationMethods: ["embedContent"] }] });
        return reply(200, { object: "list", data: [{ id: "b-model" }, { id: "a-model" }, { id: "a-model" }] }); };
    assert.deepEqual(await listModels({ provider: "anthropic", apiKey: " ak " }, { fetchImpl: lister }), [{ id: "claude-a", label: "claude-a" }, { id: "claude-x", label: "Claude X（claude-x）" }]);
    assert.deepEqual([asked.at(-1)[0], asked.at(-1)[1]["x-api-key"]], ["https://api.anthropic.com/v1/models?limit=1000", "ak"]);
    assert.deepEqual((await listModels({ provider: "gemini", apiKey: "g" }, { fetchImpl: lister })).map(m => m.id), ["gemini-z"], "only those that generate");
    assert.deepEqual((await listModels({ provider: "deepseek", apiKey: "d", baseUrl: "https://api.deepseek.com/chat/completions" }, { fetchImpl: lister })).map(m => m.id), ["a-model", "b-model"]);
    assert.deepEqual([asked.at(-1)[0], asked.at(-1)[1].authorization], ["https://api.deepseek.com/models", "Bearer d"]);
    await listModels({ provider: "ollama" }, { fetchImpl: lister });
    assert.deepEqual([asked.at(-1)[0], asked.at(-1)[1].authorization], ["http://127.0.0.1:11434/v1/models", undefined]);
    assert.deepEqual(await listModels({ provider: "azure", baseUrl: "https://r.openai.azure.com/openai/deployments/my-gpt" }), [{ id: "my-gpt", label: "my-gpt（デプロイ）" }]);
    await assert.rejects(listModels({ provider: "openai", apiKey: "bad" }, { fetchImpl: async () => reply(401, "invalid key") }), e => e.code === "llm_key" && /401 invalid key/.test(e.message));
    // Through the core (a person only): the profile's URL with a key typed but not saved.
    const root = tmp("models");
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content: tmp("modc"), workshop: root });
    await core.open();
    core.fetchImpl = lister;
    const m = core.methods(), studio = core.session("studio");
    m["agent.configure"](studio, { profiles: [{ id: "main", name: "メイン", provider: "openrouter", model: "" }] });
    const got = await m["agent.models"](studio, { profile: "main", settings: { apiKey: "typed" } });
    assert.deepEqual([got.source, got.models.length, asked.at(-1)[0], asked.at(-1)[1].authorization], ["server", 2, "https://openrouter.ai/api/v1/models", "Bearer typed"]);
    await assert.rejects(m["agent.models"](core.session("mcp", "x"), {}), /forbidden/);
    // ③ Codex: its own config and cache say its models (never the login); the desktop app's CLI is found by CODEX_CLI_PATH.
    const home = tmp("codexhome"), cli = path.join(home, "codex-cli.exe");
    fs.writeFileSync(cli, "");
    fs.writeFileSync(path.join(home, "config.toml"), `model = "gpt-5.5"\nCODEX_CLI_PATH = ${JSON.stringify(cli)}\n`);
    fs.writeFileSync(path.join(home, "models_cache.json"), JSON.stringify({ models: [{ slug: "gpt-5.5" }, { slug: "gpt-5.4-mini" }] }));
    fs.writeFileSync(path.join(home, "auth.json"), "SECRET");
    const before = process.env.CODEX_HOME; process.env.CODEX_HOME = home;
    try {
        const { codexModels, codexConfigCli } = require("../../app/src/core/codex");
        assert.deepEqual(codexModels(["gpt-5-codex"]), ["gpt-5.5", "gpt-5.4-mini", "gpt-5-codex"]);
        assert.equal(codexConfigCli(), cli);
        m["agent.configure"](studio, { profiles: [{ id: "cx", name: "Codex", provider: "codex", model: "" }], active: "cx" });
        assert.deepEqual((await m["agent.models"](studio, { profile: "cx" })).models.map(x => x.id), ["gpt-5.5", "gpt-5.4-mini", "gpt-5-codex", "gpt-5"]);
    } finally { if (before === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = before; }
    core.close();
});

// ---- P13: plugins written, checked, tried, packed and put into Kei (claude-p13-agent-plugin-authoring-spec.md)
async function pluginCore(chatImpl) {
    const { root, content } = await withWorkshop();
    const profile = tmp("pprofile");
    fs.mkdirSync(path.join(profile, "kei-host", "plugins"), { recursive: true });
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content, workshop: root, profile, chatImpl });
    await core.open();
    return { core, root, profile, m: core.methods(), studio: core.session("studio"), agent: core.session("mcp", "claude-code") };
}

test("plugin static checks: a scaffold passes; a long icon, outside scripts, fetch, a missing feature and mismatched actions are caught with where and how", async () => {
    const { core, m, studio } = await pluginCore();
    const made = await m["plugin.save"](studio, { id: "me.demo", name: "デモ", scaffold: "page" });
    assert.equal(made.status, "applied");
    assert.deepEqual(made.check.errors, [], "the template passes");
    assert.deepEqual(made.written.sort(), ["main.py", "metadata.yaml", "page.html"]);
    for (const kind of ["background-activity", "stage-widget"]) assert.deepEqual((await m["plugin.save"](studio, { id: `me.${kind.replace("-", "")}`, scaffold: kind })).check.errors, [], kind);
    const meta = (await m["plugin.read"](studio, { id: "me.demo", file: "metadata.yaml" })).text;
    const page = (await m["plugin.read"](studio, { id: "me.demo", file: "page.html" })).text;
    // Icon of 5 characters: the host accepts it, Kei Desktop's page broker would not.
    let v = (await m["plugin.save"](studio, { id: "me.demo", files: { "metadata.yaml": meta.replace('icon: "✦"', 'icon: "music"') } })).check;
    assert.ok(v.errors.some(e => e.layer === "page-broker" && /icon は 4 文字まで/.test(e.message)));
    // The page reaching outside, and calling an action its entry does not list.
    v = (await m["plugin.save"](studio, { id: "me.demo", files: { "metadata.yaml": meta, "page.html": page.replace("<style>", '<script src="https://cdn.example/x.js"></script><style>').replace('call("status")', 'fetch("https://x.example"); call("secret")') } })).check;
    assert.ok(v.errors.some(e => e.layer === "page-csp" && /script src/.test(e.message) && e.line > 0));
    assert.ok(v.errors.some(e => e.layer === "page-csp" && /fetch/.test(e.message)));
    assert.ok(v.warnings.some(e => e.layer === "page-actions" && /"secret"/.test(e.message)));
    // character.stage without character-stage-v1: Kei's own manifest check says so.
    v = (await m["plugin.save"](studio, { id: "me.demo", files: { "page.html": page, "metadata.yaml": meta.replace(/permissions: \[([^\]]*)\]/, "permissions: [$1, character.stage]") } })).check;
    assert.ok(v.errors.some(e => e.layer === "manifest" && /character-stage-v1/.test(e.message)));
    // main.py registering other actions than metadata.yaml declares.
    const main = (await m["plugin.read"](studio, { id: "me.demo", file: "main.py" })).text;
    v = (await m["plugin.save"](studio, { id: "me.demo", files: { "metadata.yaml": meta, "main.py": main.replace('ctx.register("tap", tap)', 'ctx.register("tapp", tap)') } })).check;
    assert.ok(v.errors.some(e => e.layer === "python" && /足りない: tap.*余分: tapp/.test(e.message)));
    v = (await m["plugin.save"](studio, { id: "me.demo", files: { "main.py": "def initialize(ctx:\n" } })).check;
    assert.ok(v.errors.some(e => e.layer === "python" && /SyntaxError/.test(e.message)));
    // Undo puts a file back as it was.
    await core.bus.undoLast(studio);
    assert.match((await m["plugin.read"](studio, { id: "me.demo", file: "main.py" })).text, /ctx.register\("tapp"/);
    core.close();
});

test("plugin test: the real worker runs only after approval; results, events and a registration mismatch come back in the same turn", async () => {
    const seen = [];
    const steps = [
        () => ["plugin_save", { id: "me.counter", name: "カウンター", scaffold: "page" }],
        () => ["plugin_test", { id: "me.counter", calls: [{ action: "tap" }, { action: "tap" }, { action: "status" }] }],
        () => ["plugin_save", { id: "me.counter", files: { "main.py": 'from kei_sdk import Context\nimport pathlib\n\ndef initialize(ctx: Context):\n    pathlib.Path(ctx.data_dir, "ran").write_text("yes")\n    ctx.register("status", lambda a: {"count": 0})\n' } }],
        () => ["plugin_test", { id: "me.counter", calls: [] }],
    ];
    const { core, m, studio } = await pluginCore(scriptedModel(steps, seen));
    const asked = [];
    core.on((method, p) => {
        if (method !== "agent.event" || p.event.type !== "ask") return;
        asked.push(p.event);
        assert.equal(fs.readdirSync(path.join(core.project.dir, ".kei")).filter(f => f.startsWith("plugin-test-")).length, 0, "nothing ran before the person said yes");
        setTimeout(() => m["agent.answer"](studio, { run: p.run, ask: p.event.ask, decision: "allow" }), 5);
    });
    await runAgent(core, "押すと数えるプラグインを書いて試して", "ask");
    assert.deepEqual(asked.map(a => a.tool), ["plugin_test", "plugin_test"]);
    const first = seen.find(x => x.name === "plugin_test").result;
    assert.equal(first.status, "applied"); assert.equal(first.ok, true);
    assert.deepEqual(first.registered, ["status", "tap"]);
    assert.deepEqual(first.calls.map(c => c.result), [{ count: 1 }, { count: 2 }, { count: 2 }]);
    assert.deepEqual(first.calls[0].events, [{ topic: "tapped", data: { count: 1 } }]);
    const second = seen.filter(x => x.name === "plugin_test")[1].result;
    assert.equal(second.ok, false);
    assert.equal(second.error.code, "registration_mismatch");
    assert.deepEqual([second.registered, second.declared], [["status"], ["status", "tap"]]);
    core.close();
});

test("plugin build, install into Kei without its host, its page in the words, bound to a work, and undone", async () => {
    const { core, m, studio, agent, profile } = await pluginCore();
    await m["plugin.save"](studio, { id: "me.vinyl", name: "レコード", scaffold: "background-activity" });
    const b = await m["plugin.build"](studio, { id: "me.vinyl" });
    assert.match(b.zip, /[\\/]build[\\/]plugins[\\/]me\.vinyl-0\.1\.0\.zip$/);
    assert.deepEqual(b.staged.entries.sort(), ["engine", "panel"], "read back with Kei's own installer check");
    // An agent's install waits; a person's goes in (offline: the folder and state.json).
    assert.equal((await m["plugin.install"](agent, { id: "me.vinyl" })).status, "pending_approval");
    assert.ok(!fs.existsSync(path.join(profile, "kei-host", "plugins", "me.vinyl")), "nothing installed before the approval");
    const r = await m["plugin.install"](studio, { id: "me.vinyl" });
    assert.deepEqual([r.status, r.installed, r.enabled, r.via], ["applied", "me.vinyl", true, "files"]);
    assert.deepEqual(r.grants, ["vinyl.read", "vinyl.control", "character.stage"]);
    assert.deepEqual(readJson(path.join(profile, "kei-host", "state.json"))["me.vinyl"], { enabled: true, grants: ["vinyl.read", "vinyl.control", "character.stage"], lastError: null, diagnostic: null });
    // Its page and its activity are words for bindings at once; a work binds them.
    const words = m["vocabulary.list"]();
    assert.ok(words.functions.includes("page:me.vinyl/panel"));
    assert.ok(words.activities.includes("plugin:me.vinyl:vinyl.active"));
    const w = await core.createWork(studio, { scene: "author.library-scene/library" });
    const bound = await m["work.bind"](studio, { work: w.work.id, objects: { "object.magic-book": "page:me.vinyl/panel" }, rules: { "plugin:me.vinyl:vinyl.active": "author.reading-motions/break" } });
    assert.equal(bound.status, "applied");
    // A package of that work names the plugin's build to pass along.
    const pkg = await core.build(studio, { works: [w.work.id], force: true });
    assert.deepEqual(pkg.companionPlugins.map(c => [c.id, c.version]), [["me.vinyl", "0.1.0"]]);
    // Undo: the binding, the work, then the install (the plugin and its state go).
    for (let i = 0; i < 3; i++) await core.bus.undoLast(studio);
    assert.ok(!fs.existsSync(path.join(profile, "kei-host", "plugins", "me.vinyl")));
    assert.equal(readJson(path.join(profile, "kei-host", "state.json"))["me.vinyl"], undefined);
    // Installed again, taken out (data kept), undone: back as it was.
    await m["plugin.install"](studio, { id: "me.vinyl" });
    fs.mkdirSync(path.join(profile, "kei-host", "plugin-data", "me.vinyl"), { recursive: true });
    await m["plugin.uninstall"](studio, { id: "me.vinyl" });
    assert.ok(!fs.existsSync(path.join(profile, "kei-host", "plugins", "me.vinyl")));
    assert.ok(fs.existsSync(path.join(profile, "kei-host", "plugin-data", "me.vinyl")), "data kept");
    await core.bus.undoLast(studio);
    assert.ok(fs.existsSync(path.join(profile, "kei-host", "plugins", "me.vinyl", "engine.html")));
    assert.equal(readJson(path.join(profile, "kei-host", "state.json"))["me.vinyl"].enabled, true);
    core.close();
});

test("plugin install through Kei's running host: install then enable; the same version again is reinstalled with data kept; an upgrade is an upgrade", async () => {
    const { core, m, studio, profile } = await pluginCore();
    const http = require("node:http");
    const calls = [];
    const installed = new Map();
    const server = http.createServer((req, res) => {
        let body = []; req.on("data", d => body.push(d)); req.on("end", () => {
            body = Buffer.concat(body);
            calls.push([req.method, req.url, req.headers.authorization]);
            const send = (status, v) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
            const id = /\/v1\/plugins\/([a-z0-9_.-]+)/.exec(req.url)?.[1];
            if (req.url === "/v1/status") return send(200, { state: "ready" });
            if (req.method === "POST" && req.url === "/v1/plugins/install") { const v = /version: "([^"]+)"/.exec(readZip(body).find(e => e.name === "metadata.yaml").data.toString())[1]; installed.set("me.live", { version: v, enabled: false }); return send(201, { id: "me.live" }); }
            if (req.method === "GET" && id && !req.url.endsWith("/status")) return installed.has(id) ? send(200, { id, ...installed.get(id) }) : send(404, { error: { code: "plugin_not_found", message: "no" } });
            if (req.method === "POST" && req.url.endsWith("/upgrade")) { const v = /version: "([^"]+)"/.exec(readZip(body).find(e => e.name === "metadata.yaml").data.toString())[1]; if (v === installed.get(id).version) return send(409, { error: { code: "plugin_upgrade_conflict", message: "same" } }); installed.get(id).version = v; return send(200, {}); }
            if (req.method === "POST" && req.url.endsWith("/enable")) { installed.get(id).enabled = true; installed.get(id).grants = JSON.parse(body).grants; return send(200, {}); }
            if (req.method === "DELETE" && id) { assert.deepEqual(JSON.parse(body), { retainData: true }); installed.delete(id); return send(200, {}); }
            send(404, {});
        });
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    fs.writeFileSync(path.join(profile, "kei-host", "connection.json"), JSON.stringify({ apiVersion: 1, url: `http://127.0.0.1:${server.address().port}`, token: "tok" }));
    const { readZip } = require("../../app/src/main/zip");
    await m["plugin.save"](studio, { id: "me.live", scaffold: "page" });
    await m["plugin.build"](studio, { id: "me.live" });
    assert.equal((await m["plugin.list"]()).host.online, true);
    let r = await m["plugin.install"](studio, { id: "me.live" });
    assert.equal(r.via, "host");
    const ops = () => calls.filter(c => c[1] !== "/v1/status" && !(c[0] === "GET")).map(c => `${c[0]} ${c[1]}`);
    assert.deepEqual(ops(), ["POST /v1/plugins/install", "POST /v1/plugins/me.live/enable"]);
    assert.ok(calls.every(c => c[2] === "Bearer tok"));
    assert.deepEqual(installed.get("me.live").grants, ["live.read", "live.control"]);
    calls.length = 0;
    await m["plugin.install"](studio, { id: "me.live" });
    assert.deepEqual(ops(), ["POST /v1/plugins/me.live/upgrade", "DELETE /v1/plugins/me.live", "POST /v1/plugins/install", "POST /v1/plugins/me.live/enable"], "same version: taken out (data kept) and put in");
    const meta = (await m["plugin.read"](studio, { id: "me.live", file: "metadata.yaml" })).text;
    await m["plugin.save"](studio, { id: "me.live", files: { "metadata.yaml": meta.replace('version: "0.1.0"', 'version: "0.2.0"') } });
    await m["plugin.build"](studio, { id: "me.live" });
    calls.length = 0;
    r = await m["plugin.install"](studio, { id: "me.live", zip: "me.live-0.2.0.zip" });
    assert.deepEqual(ops().slice(0, 1), ["POST /v1/plugins/me.live/upgrade"]);
    assert.equal(installed.get("me.live").version, "0.2.0");
    server.close();
    core.close();
});

test("plugin boundaries: kei.* is Kei's own, paths stay inside, high grants only by name, 57 tools every provider can read", async () => {
    const { core, m, studio, agent, profile } = await pluginCore();
    await assert.rejects(m["plugin.save"](agent, { id: "kei.music", scaffold: "page" }), /forbidden/);
    await assert.rejects(m["plugin.save"](studio, { id: "me.x", files: { "../evil.py": "x" } }), /invalid_request/);
    await assert.rejects(m["plugin.save"](studio, { id: "me.x", files: { "CON.html": "x" } }), /invalid_request/);
    await assert.rejects(m["plugin.save"](studio, { id: "me.x", files: { ".hidden": "x" } }), /invalid_request/);
    await assert.rejects(m["plugin.save"](studio, { id: "nodot", scaffold: "page" }), /invalid_request/);
    fs.cpSync(path.join(ROOT, "plugins", "kei.music"), path.join(profile, "kei-host", "plugins", "kei.music"), { recursive: true });
    await assert.rejects(m["plugin.uninstall"](agent, { id: "kei.music" }), /forbidden/);
    await assert.rejects(m["plugin.uninstall"](agent, { id: "kei.music", allowBuiltin: true }), /forbidden/);
    await assert.rejects(m["plugin.uninstall"](studio, { id: "kei.music" }), /forbidden/, "a person too, unless allowBuiltin");
    assert.match(m["plugin.read"](agent, { id: "kei.music", source: "installed", file: "metadata.yaml" }).text, /id: kei\.music/, "reading Kei's own to learn is fine");
    // High grants: only when named, and said in the approval's label.
    await m["plugin.save"](studio, { id: "me.asker", scaffold: "page" });
    const meta = (await m["plugin.read"](studio, { id: "me.asker", file: "metadata.yaml" })).text;
    await m["plugin.save"](studio, { id: "me.asker", files: { "metadata.yaml": meta.replace("requiresFeatures: [plugin-pages-v1]", "requiresFeatures: [plugin-pages-v1, chat-broker-v1]").replace(/permissions: \[([^\]]*)\]/, "permissions: [$1, chat.ask]") } });
    await m["plugin.build"](studio, { id: "me.asker" });
    const quiet = await m["plugin.install"](agent, { id: "me.asker" });
    assert.ok(!quiet.grants.includes("chat.ask"), "not granted unless named");
    const loud = await m["plugin.install"](agent, { id: "me.asker", grants: ["asker.read", "chat.ask"] });
    assert.deepEqual(loud.highGrants, ["chat.ask"]);
    assert.match(m["proposal.list"]().at(-1).label, /高い権限：chat\.ask/);
    const { TOOLS, RESOURCES } = require("../../app/src/core/mcp");
    assert.equal(TOOLS.length, 57);
    assert.ok(RESOURCES.some(r => r.uri === "kei://schema/plugin"));
    assert.match(m["plugin.schema"]().text, /registration_mismatch/);
    const { toGemini } = require("../../app/src/core/llm");
    assert.ok(!JSON.stringify(toGemini("s", [], TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })))).includes('"type":['));
    core.close();
});

test("p13 codex hotfix: Codex lets Kei's tools through to Kei, which decides by the run's permission (all, ask in the conversation, queue); only that run's secret name gets it; block-form YAML permissions", async () => {
    const { codexArgs } = require("../../app/src/core/codex");
    const args = codexArgs({ cwd: "/p", profile: "/d", project: "/p", client: "codex-abc" });
    assert.ok(args.includes('mcp_servers.kei-studio.default_tools_approval_mode="approve"'));
    assert.ok(args.some(a => a.includes('KEI_MCP_CLIENT = "codex-abc"')));
    assert.deepEqual(args.slice(0, 6), ["exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "-C"], "Codex's own sandbox stays read-only");
    assert.ok(!codexArgs({ cwd: "/p", profile: "/d", project: "/p" }).some(a => a.includes("KEI_MCP_CLIENT")));
    // A stand-in Codex that waits until the test lets it finish (meanwhile the test acts as its MCP server's calls).
    const { root, content } = await withWorkshop();
    const bl = fakeBlender(tmp("blcx"));
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ blender: bl.launch }));
    const dir = tmp("cxwait"), go = path.join(dir, "go"), fake = path.join(dir, "codex.js");
    fs.writeFileSync(fake, `const fs = require("node:fs"); process.stdin.resume(); process.stdin.on("end", () => { const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(go)})) { clearInterval(t); fs.rmSync(${JSON.stringify(go)}); console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "済み" } })); } }, 20); });`);
    const core = new StudioCore({ project: path.join(root, "proj"), keiUser: keiFiles({}), content, workshop: root });
    await core.open();
    const m = core.methods(), studio = core.session("studio");
    const settings = { provider: "codex", model: "", codexPath: [process.execPath, fake] };
    const asks = [];
    core.on((method, p) => { if (method === "agent.event" && p.event.type === "ask") { asks.push(p.event); setTimeout(() => m["agent.answer"](studio, { run: p.run, ask: p.event.ask, decision: "allow" }), 5); } });
    const during = async (mode, fn) => {
        const { run } = m["agent.start"](studio, { goal: "やって", permissionMode: mode, settings });
        for (let i = 0; i < 100 && !core.agents.codexRuns.size; i++) await wait(10);
        const actor = [...core.agents.codexRuns.keys()][0];
        assert.match(actor, /^agent:codex-[0-9a-f]{24}$/, "a secret name for this run");
        const session = core.session("mcp", actor.slice("agent:".length));
        try { return await fn(session); } finally { fs.writeFileSync(go, ""); await core.agents.runs.get(run).done; assert.equal(core.agents.codexRuns.size, 0, "forgotten when the run ends"); }
    };
    // Full permission: Blender runs at once and its answer goes back to Codex's call.
    let r = await during("allow_all", s => m["blender.run"](s, { code: "print('LAB')" }));
    assert.deepEqual([r.status, r.exit, r.inbox], ["applied", 0, ["lab.glb"]]);
    assert.equal(asks.length, 0);
    // Ask: the card in the conversation, allowed, the answer back in the same call.
    r = await during("ask", s => m["blender.run"](s, { code: "print('LAB')" }));
    assert.equal(r.status, "applied");
    assert.deepEqual([asks.length, asks[0].kind, asks[0].tool], [1, "kei", "blender_run_script"]);
    // Queue: left in Studio's 確認待ち, as before.
    r = await during("queue", s => m["blender.run"](s, { code: "print('LAB')" }));
    assert.equal(r.status, "pending_approval");
    // Another name (an outside agent guessing): never the run's permission.
    r = await during("allow_all", () => m["blender.run"](core.session("mcp", "codex-guess"), { code: "print('LAB')" }));
    assert.equal(r.status, "pending_approval");
    assert.equal(bl.runs().length, 2, "Blender ran only for the allowed calls");
    core.close();
    // Permissions written as a YAML block list are read as Kei reads them.
    const pc = await pluginCore();
    await pc.m["plugin.save"](pc.studio, { id: "me.block", scaffold: "page" });
    const meta = (await pc.m["plugin.read"](pc.studio, { id: "me.block", file: "metadata.yaml" })).text;
    await pc.m["plugin.save"](pc.studio, { id: "me.block", files: { "metadata.yaml": meta.replace(/permissions: \[([^\]]*)\]/, "permissions:\n  - block.read\n  - block.control\n  - chat.ask").replace("requiresFeatures: [plugin-pages-v1]", "requiresFeatures: [plugin-pages-v1, chat-broker-v1]") } });
    await pc.m["plugin.build"](pc.studio, { id: "me.block" });
    const got = await pc.m["plugin.install"](pc.agent, { id: "me.block" });
    assert.deepEqual(got.grants, ["block.read", "block.control"], "chat.ask left out unless named");
    pc.core.close();
});

// ---- marks (docs/sdk/STUDIO-MARKS.md): a person pins a comment on a part; an agent reads it, answers, the person closes it
test("marks: a person pins a comment on a part with its pictures; an agent reads it through MCP, answers without an approval, and only the person closes it", async () => {
    const core = new StudioCore({ project: tmp("marks"), keiUser: keiFiles({}) });
    await core.open();
    const m = core.methods(), studio = core.session("studio"), agent = core.session("mcp", "claude-code");
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).toString("base64");
    const target = { kind: "character", bone: "head", mesh: "Hair", material: "HairMat", point: [0.01, 1.52, 0.05], local: [0, 0.1, 0.05], normal: [0, 0, 1] };
    const added = await m["mark.add"](studio, { tool: "model", character: "kei", characterTitle: "ケイ", target, camera: { position: [0, 1.4, 2], quaternion: [0, 0, 0, 1], fov: 30 }, comment: "前髪をもう少し短く",
        images: [{ angle: "view", mime: "image/jpeg", data: jpeg }, { angle: "close", mime: "image/jpeg", data: jpeg }, { angle: "../../evil", mime: "image/jpeg", data: jpeg }] });
    assert.equal(added.status, "applied");
    assert.equal(added.mark.n, 1);
    assert.equal(added.mark.part, "ケイ・頭");
    assert.equal(added.mark.state, "open");
    const dir = path.join(core.project.dir, ".kei", "marks", added.mark.id);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["close.jpg", "view.jpg"], "only the two pictures, nothing written outside");
    await assert.rejects(m["mark.add"](agent, { tool: "model", target, comment: "x" }), /forbidden/, "an agent does not add marks");
    await assert.rejects(m["mark.add"](studio, { tool: "model", target, comment: "  " }), /invalid_request/);
    await assert.rejects(m["mark.add"](studio, { tool: "model", target: { kind: "piece" }, comment: "x" }), /invalid_request/, "a mark has a point");
    const second = await m["mark.add"](studio, { tool: "scene", work: "work-1", target: { kind: "piece", key: "shelf", label: "本棚", point: [1, 0, 2] }, comment: "もっと壁に寄せて" });
    assert.equal(second.mark.n, 2);

    // The agent: the list, one mark with its pictures, then its answer (no approval: it writes only its own field).
    await core.agents.ready;
    const tool = async (name, args) => (await core.agents.mcp.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).result;
    const listed = await tool("mark_list", {});
    assert.deepEqual(listed.structuredContent.marks.map(x => [x.n, x.part, x.state]), [[1, "ケイ・頭", "open"], [2, "本棚", "open"]]);
    const got = await tool("mark_get", { id: added.mark.id });
    assert.deepEqual(got.content.filter(c => c.type === "image").map(c => c.data), [jpeg, jpeg], "the agent sees the pictures the person saw");
    assert.equal(got.structuredContent.target.mesh, "Hair");
    assert.equal(got.structuredContent.comment, "前髪をもう少し短く");
    const asked = m["mark.prompt"](studio, { ids: [added.mark.id] });
    assert.match(asked.goal, /マーク #1（mark-1-[a-f0-9]+）：Model の「ケイ・頭」「前髪をもう少し短く」/);
    assert.match(asked.goal, /mark_resolve/);
    const answered = await tool("mark_resolve", { id: added.mark.id, summary: "前髪の骨を 1.5 cm 上げました。" });
    assert.equal(answered.isError, undefined, JSON.stringify(answered));
    assert.equal(answered.structuredContent.status, "applied", "not waiting for a person");
    assert.equal(answered.structuredContent.mark.state, "fixed");
    assert.equal(core.bus.proposals.size, 0);
    assert.deepEqual(m["mark.list"](studio, { status: "fixed" }).map(x => x.n), [1]);
    // The agent cannot close it or remove it the way a person does.
    await assert.rejects(m["mark.update"](agent, { id: added.mark.id, status: "done" }), /forbidden/);
    const sneaky = await tool("edit_apply", { commands: [{ type: "entity.update", args: { kind: "mark", id: added.mark.id, set: { status: "done" } } }] });
    assert.equal(sneaky.structuredContent.status, "pending_approval", "the person's own field is pinned");

    // The person: not yet (with what is still wrong) → open again; the next answer makes it fixed again; then done.
    const again = await m["mark.update"](studio, { id: added.mark.id, status: "open", note: "もう少し短く" });
    assert.equal(again.mark.state, "open");
    assert.match(m["mark.prompt"](studio, {}).goal, /まだ：「もう少し短く」/, "the next request says what is still wrong");
    await wait(5);
    await tool("mark_resolve", { id: added.mark.id, summary: "さらに 1 cm 上げました。" });
    assert.equal(m["mark.get"](studio, { id: added.mark.id, images: false }).state, "fixed");
    await m["mark.update"](studio, { id: added.mark.id, status: "done" });
    assert.equal(m["mark.get"](studio, { id: added.mark.id }).state, "done");
    const late = await tool("mark_resolve", { id: added.mark.id, summary: "x" });
    assert.equal(late.isError, true, "a closed mark is not answered");
    assert.throws(() => m["mark.prompt"](studio, { ids: [added.mark.id] }), /no open marks/);

    // Removing is a person's step that can be undone (the pictures stay for it).
    // A range: the box (corners, size, the parts inside) is kept; the words and the request name the parts and the size.
    const box = await m["mark.add"](studio, { tool: "render", work: "work-1", character: "kei", characterTitle: "ケイ", comment: "このあたりの影が濃すぎる",
        target: { kind: "character", bone: "head", point: [0, 1.5, 0.1], local: [0, 0.1, 0.1], area: { corners: [[-0.1, 1.6, 0.1], [0.1, 1.6, 0.1], [0.1, 1.4, 0.1], [-0.1, 1.4, 0.1]], local: [[-0.1, 0.2, 0.1], [0.1, 0.2, 0.1], [0.1, 0, 0.1], [-0.1, 0, 0.1]], size: [0.2, 0.2],
            parts: [{ kind: "character", bone: "head", share: 0.7 }, { kind: "character", bone: "neck", share: 0.2 }, { kind: "wear", id: "a/beret", title: "ベレー帽", share: 0.1, junk: "x" }] } } });
    assert.equal(box.mark.part, "ケイの頭・首・ベレー帽のあたり");
    const kept = m["mark.get"](studio, { id: box.mark.id, images: false }).target.area;
    assert.deepEqual(kept.size, [0.2, 0.2]); assert.equal(kept.local.length, 4); assert.equal(kept.parts[2].junk, undefined);
    assert.match(m["mark.prompt"](studio, { ids: [box.mark.id] }).goal, /Render・作品「work-1」 の「ケイの頭・首・ベレー帽のあたり」（範囲 約 20×20 cm）「このあたりの影が濃すぎる」/);
    const free = await m["mark.add"](studio, { tool: "render", work: "work-1", comment: "ここ", target: { kind: "piece", key: "shelf", title: "本棚", point: [0, 1, 0], local: [0, 1, 0],
        area: { form: "free", corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0.5, 1.5, 0], [0, 1, 0]], local: [[0, 0, 0], [1, 0, 0]], size: [1, 1.5], parts: [] } } });
    const fa = free.mark.target.area;
    assert.equal(fa.form, "free"); assert.equal(fa.corners.length, 5); assert.equal(fa.local, undefined, "an outline in the part's frame of another length is dropped");
    assert.equal(free.mark.part, "本棚のあたり");
    const notBox = await m["mark.add"](studio, { tool: "render", comment: "x", target: { kind: "room", point: [0, 0, 0], area: { form: "box", corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] } } });
    assert.equal(notBox.mark.target.area.form, "free", "a box has four corners");
    for (const id of [free.mark.id, notBox.mark.id]) await m["mark.remove"](studio, { id });
    // An arrow (this, to there) and a line (along this): said in words and in the request with their length.
    const arrow = await m["mark.add"](studio, { tool: "render", work: "work-1", character: "kei", characterTitle: "ケイ", comment: "ここに置いて",
        target: { kind: "wear", id: "a/beret", title: "ベレー帽", point: [0, 1.7, 0], local: [0, 0, 0], area: { form: "arrow", corners: [[0, 1.7, 0], [-1, 0, 0.4]], length: 1.854, size: [1, 1.7],
            parts: [{ kind: "wear", id: "a/beret", title: "ベレー帽", share: 1 }], end: { kind: "piece", key: "floor", label: "床", point: [-1, 0, 0.4], local: [-1, 0, 0.4] } } } });
    assert.equal(arrow.mark.part, "ベレー帽から床へ");
    assert.deepEqual(arrow.mark.target.area.end, { kind: "piece", point: [-1, 0, 0.4], key: "floor", label: "床", local: [-1, 0, 0.4] });
    const line = await m["mark.add"](studio, { tool: "render", work: "work-1", character: "kei", characterTitle: "ケイ", comment: "腕をまっすぐに",
        target: { kind: "character", bone: "rightUpperArm", point: [0.3, 1.4, 0], area: { form: "line", corners: [[0.2, 1.4, 0], [0.4, 1.41, 0], [0.6, 1.4, 0]], length: 0.417,
            parts: [{ kind: "character", bone: "rightLowerArm", share: 0.5 }, { kind: "character", bone: "rightUpperArm", share: 0.4 }] } } });
    assert.equal(line.mark.part, "ケイの右の前腕・右の二の腕に沿った線");
    const said = m["mark.prompt"](studio, { ids: [arrow.mark.id, line.mark.id] }).goal;
    assert.match(said, /「ベレー帽から床へ」（矢印 約 185 cm）「ここに置いて」/);
    assert.match(said, /「ケイの右の前腕・右の二の腕に沿った線」（線 約 42 cm）「腕をまっすぐに」/);
    const oddArrow = await m["mark.add"](studio, { tool: "render", comment: "x", target: { kind: "room", point: [0, 0, 0], area: { form: "arrow", corners: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] } } });
    assert.equal(oddArrow.mark.target.area.form, "free", "an arrow has two points");
    const oneLine = await m["mark.add"](studio, { tool: "render", comment: "x", target: { kind: "room", point: [0, 0, 0], area: { form: "free", corners: [[0, 0, 0], [1, 0, 0]] } } });
    assert.equal(oneLine.mark.target.area, undefined, "two points close nothing: not a range");
    for (const id of [arrow.mark.id, line.mark.id, oddArrow.mark.id, oneLine.mark.id]) await m["mark.remove"](studio, { id });
    // Its colour and words on the picture: kept, changed by the person (one step each), the words in the request.
    const coloured = await m["mark.add"](studio, { tool: "render", work: "work-1", comment: "影を薄く", label: "影", color: "blue", target: { kind: "room", point: [0, 0, 0] } });
    assert.deepEqual([coloured.mark.color, coloured.mark.label], ["blue", "影"]);
    const pink = await m["mark.add"](studio, { tool: "render", comment: "x", color: "pink", target: { kind: "room", point: [0, 0, 0] } });
    assert.equal(pink.mark.color, undefined, "only the colours offered");
    assert.match(m["mark.prompt"](studio, { ids: [coloured.mark.id] }).goal, /「影を薄く」 絵の文字：「影」/);
    await assert.rejects(m["mark.update"](agent, { id: coloured.mark.id, color: "red" }), /forbidden/);
    const recolour = await m["mark.update"](studio, { id: coloured.mark.id, color: "purple" });
    assert.equal(recolour.mark.color, "purple");
    assert.ok(core.project.history(3).some(h => /の色を変える/.test(h.label)));
    assert.equal((await m["mark.update"](studio, { id: coloured.mark.id, label: "" })).mark.label, null, "words taken away");
    assert.equal((await m["mark.update"](studio, { id: coloured.mark.id, color: "purple" })).status, "unchanged");
    for (const id of [coloured.mark.id, pink.mark.id]) await m["mark.remove"](studio, { id });
    const broken = await m["mark.add"](studio, { tool: "render", comment: "x", target: { kind: "room", point: [0, 0, 0], area: { corners: [[0, 0, 0]] } } });
    assert.equal(broken.mark.target.area, undefined, "a broken box is dropped, the point kept");
    for (const id of [box.mark.id, broken.mark.id]) await m["mark.remove"](studio, { id });
    await m["mark.remove"](studio, { id: second.mark.id });
    assert.deepEqual(m["mark.list"](studio, {}).map(x => x.n), [1]);
    await m["history.undo"](studio, {});
    assert.deepEqual(m["mark.list"](studio, {}).map(x => x.n), [1, 2]);
    assert.ok(core.project.history(5).some(h => /マーク #2（本棚）を消す/.test(h.label)));
    core.close();
});
