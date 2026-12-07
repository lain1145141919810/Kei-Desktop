"use strict";
// Content packages (docs/sdk/CONTENT.md): node --test tests/app/content.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ContentLibrary, readManifest } = require("../../app/src/main/content-library.js");

// A minimal binary glTF with the given top-level extensions.
function glb(extensions = {}, more = {}) {
    let json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, extensions, ...more }));
    json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
    const head = Buffer.alloc(20);
    head.write("glTF", 0, "latin1"); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + json.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
    return Buffer.concat([head, json]);
}
function folder(manifest, files) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-content-"));
    for (const [name, bytes] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), bytes); }
    fs.writeFileSync(path.join(dir, "kei-content.json"), JSON.stringify(manifest));
    return dir;
}
const base = (extra = {}) => ({
    kind: "kei-content", format: 1, id: "me.cafe", version: "1.0.0", title: "カフェ",
    characters: [{ id: "me.cafe/robo", file: "robo.vrm" }],
    motions: [{ id: "me.cafe/type", file: "motions/type.vrma" }],
    scenes: [{ id: "me.cafe/cafe", file: "cafe.glb", character: "me.cafe/robo", home: "spot.home", look: "me.cafe/ink" }],
    performances: [{ id: "me.cafe/typing", title: "タイピング", scene: "me.cafe/cafe", spot: "spot.desk", camera: "camera.desk", motion: { loop: "me.cafe/type" }, expression: "happy" }],
    looks: [{ id: "me.cafe/ink", title: "インク", base: "toon", post: "ink.glsl", uniforms: { amount: 0.5, tint: [1, 0.9, 0.8], bad: "x" } }],
    bindings: { rules: { "agent.running": "me.cafe/typing", "BAD KEY": "x" } },
    ...extra,
});
const files = () => ({ "robo.vrm": glb({ VRMC_vrm: { meta: { name: "Robo" } } }), "motions/type.vrma": glb({ VRMC_vrm_animation: {} }), "cafe.glb": glb(), "ink.glsl": "void main(){ gl_FragColor = vec4(1.0); }" });

test("content: a package made in Blender is checked, copied and read by name only", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    const listed = await lib.add(folder(base(), files()));
    const [p] = listed.items;
    assert.equal(p.id, "me.cafe");
    assert.deepEqual(p.performances[0].motion, { loop: "me.cafe/type" });
    assert.deepEqual(p.looks[0].uniforms, { amount: 0.5, tint: [1, 0.9, 0.8] }, "only numbers and vectors reach a shader");
    assert.deepEqual(p.bindings.rules, { "agent.running": "me.cafe/typing" });
    assert.deepEqual(p.missing, []);
    assert.equal((await lib.read("me.cafe", "cafe.glb")).toString("latin1", 0, 4), "glTF");
    for (const name of ["kei-content.json.x", "../content.json", "/etc/passwd", "nope.glb"]) await assert.rejects(lib.read("me.cafe", name), { code: "content_missing_file" });
    // A file changed behind Kei's back is refused.
    fs.appendFileSync(path.join(lib.dir, "me.cafe", "ink.glsl"), "//x");
    await assert.rejects(lib.read("me.cafe", "ink.glsl"), { code: "content_changed" });
    // Survives a restart; removal deletes the copy.
    const again = new ContentLibrary(lib.dir);
    assert.equal(again.list().items[0].id, "me.cafe");
    again.remove("me.cafe");
    assert.equal(fs.existsSync(path.join(lib.dir, "me.cafe")), false);
});

test("content: what a package may not do", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    const cases = [
        [base({ id: "Cafe" }), files(), "content_invalid_manifest"],
        [base({ motions: [{ id: "other.pack/type", file: "motions/type.vrma" }] }), files(), "content_invalid_manifest"],
        [base({ scenes: [{ id: "me.cafe/cafe", file: "../outside.glb" }] }), files(), "content_invalid_manifest"],
        [base({ scenes: [{ id: "me.cafe/cafe", file: "run.js" }] }), { ...files(), "run.js": "alert(1)" }, "content_invalid_manifest"],
        [base(), { ...files(), "robo.vrm": glb() }, "content_invalid_file"],
        [base(), { ...files(), "motions/type.vrma": glb({ VRMC_vrm: {} }) }, "content_invalid_file"],
        [base(), { ...files(), "cafe.glb": glb({}, { images: [{ uri: "file:///C:/secret.png" }] }) }, "content_external_resources"],
        [base(), { ...files(), "cafe.glb": Buffer.from("not glTF at all") }, "content_invalid_file"],
        [base(), (({ ["ink.glsl"]: _, ...rest }) => rest)(files()), "content_missing_file"],
    ];
    for (const [manifest, f, code] of cases) await assert.rejects(lib.add(folder(manifest, f)), { code }, code);
    const linked = folder(base(), files());
    fs.rmSync(path.join(linked, "cafe.glb")); fs.symlinkSync("/etc/hostname", path.join(linked, "cafe.glb"));
    await assert.rejects(lib.add(linked), { code: "content_missing_file" }, "a link is not followed");
    assert.deepEqual(lib.list().items, [], "nothing half-installed");
});

test("content: missing dependencies are listed, and a bad update keeps the installed version", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    await lib.add(folder(base({ requires: [{ id: "me.motions", version: "2.0.0" }] }), files()));
    assert.deepEqual(lib.list().items[0].missing, ["me.motions"]);
    await lib.add(folder({ kind: "kei-content", format: 1, id: "me.motions", version: "1.5.0" }, {}));
    assert.deepEqual(lib.list().items.find(i => i.id === "me.cafe").missing, ["me.motions"], "too old");
    await lib.add(folder({ kind: "kei-content", format: 1, id: "me.motions", version: "2.1.0" }, {}));
    assert.deepEqual(lib.list().items.find(i => i.id === "me.cafe").missing, []);
    await assert.rejects(lib.add(folder(base({ version: "1.1.0" }), { ...files(), "robo.vrm": glb() })));
    assert.equal(lib.list().items.find(i => i.id === "me.cafe").version, "1.0.0");
    assert.ok((await lib.read("me.cafe", "robo.vrm")).length > 20);
});

test("content: the shipped sample package is valid", () => {
    const dir = path.join(__dirname, "../../samples/content/sample.blender-room");
    if (!fs.existsSync(dir)) return;
    const m = readManifest(dir);
    assert.ok(m.scenes.length && m.motions.length && m.performances.length && m.looks.length);
});

test("content format 2: what the Blender-made sample parts offer is known at install time", () => {
    const dir = name => path.join(__dirname, "../../samples/content", name);
    const scene = readManifest(dir("author.library-scene")).scenes[0];
    assert.deepEqual(scene.anchors.map(a => a.type).sort(), ["seat", "stand", "stand", "walk", "walk", "window"]);
    assert.deepEqual(scene.objects.map(o => o.role), ["bookshelf", "agent-console", "calendar"]);
    assert.ok(scene.cameras.includes("camera.reading"));
    const moves = readManifest(dir("author.reading-motions"));
    const reading = moves.performances.find(p => p.id.endsWith("/reading"));
    assert.deepEqual([reading.scene, reading.anchor.type, reading.camera, reading.talk.overlay, reading.hold[0].prop], [null, "seat", "auto", "right-arm", "author.reading-motions/book"]);
    assert.equal(moves.props[0].file, "book.glb");
    const robo = readManifest(dir("author.robo")).characters[0];
    assert.deepEqual([robo.vrm, robo.expressions.includes("happy"), robo.expressions.includes("blink")], [1, true, true]);
});
test("content format 2: a prop must be a plain model and a hold names a prop", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    const m = { kind: "kei-content", format: 2, id: "me.props", version: "1.0.0", props: [{ id: "me.props/cup", file: "cup.glb" }] };
    await assert.rejects(lib.add(folder(m, { "cup.glb": glb({ VRMC_vrm: {} }) })), { code: "content_invalid_file" });
    const ok = await lib.add(folder({ ...m, performances: [{ id: "me.props/tea", anchor: { type: "seat" }, hold: [{ prop: "me.props/cup", hand: "right", offset: [9, 0, 0] }, { prop: "../x" }], talk: { overlay: "everything" } }] }, { "cup.glb": glb() }));
    const tea = ok.items[0].performances[0];
    assert.deepEqual(JSON.parse(JSON.stringify(tea.hold)), [{ prop: "me.props/cup", hand: "right", offset: [0, 0, 0], rotation: [0, 0, 0] }], "out-of-range offsets are dropped");
    assert.equal(tea.talk.overlay, "upper", "unknown masks fall back to the upper body");
});

test("content format 2: wearables sit on measured points or bones", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    const m = { kind: "kei-content", format: 2, id: "me.acc", version: "1.0.0", wearables: [
        { id: "me.acc/hat", file: "hat.glb", attach: "head-top", scale: 0.8 }, { id: "me.acc/badge", file: "hat.glb", bone: "chest", offset: [0, 0.1, 0.12] },
        { id: "me.acc/odd", file: "hat.glb", attach: "nose", bone: "tail", scale: 900 }] };
    const [a, b, c] = (await lib.add(folder(m, { "hat.glb": glb() }))).items[0].wearables;
    assert.deepEqual([a.attach, a.scale, b.attach, b.bone, b.offset[2], c.attach, c.bone, c.scale], ["head-top", 0.8, null, "chest", 0.12, null, "head", 20]);
    const acc = readManifest(path.join(__dirname, "../../samples/content/author.accessories")).wearables;
    assert.deepEqual(acc.map(w => w.attach), ["eyes", "head-top", "hip-left"]);
    const classic = readManifest(path.join(__dirname, "../../samples/content/author.robo-classic")).characters[0];
    assert.deepEqual([classic.vrm, classic.expressions], [0, ["blink", "joy"]], "only expressions that move something");
});

test("content: a working folder is read in place, watched, and never deleted", async () => {
    const changes = [];
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")), () => {}, list => changes.push(list));
    try {
        const dir = folder(base(), files());
        lib.link(dir);
        assert.equal(lib.list().items[0].dev, true);
        fs.writeFileSync(path.join(dir, "ink.glsl"), "void main(){ gl_FragColor = vec4(0.5); }");
        await new Promise(r => setTimeout(r, 1200));
        assert.ok(changes.length >= 1, "the change was noticed");
        assert.equal(changes.at(-1).items[0].rev >= 1, true);
        assert.match((await lib.read("me.cafe", "ink.glsl")).toString(), /0\.5/, "read in place, no copy to go stale");
        await assert.rejects(lib.read("me.cafe", "../outside"), { code: "content_missing_file" });
        fs.rmSync(path.join(dir, "cafe.glb")); fs.symlinkSync("/etc/hostname", path.join(dir, "cafe.glb"));
        await assert.rejects(lib.read("me.cafe", "cafe.glb"), { code: "content_missing_file" }, "never through a link");
        await assert.rejects(lib.add(folder(base(), files())), { code: "content_exists" }, "an install does not replace a working folder");
        assert.throws(() => lib.link(folder(base(), files())), { code: "content_exists" }, "nor does another folder with the same id");
        lib.remove("me.cafe");
        assert.ok(fs.existsSync(path.join(dir, "kei-content.json")), "unlinking leaves the creator's folder alone");
        assert.deepEqual(lib.list().items, []);
    } finally { lib.close(); }
});
test("content: steps and moves of a chained performance", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    const m = base({ performances: [{ id: "me.cafe/break", title: "休憩", moves: { walk: "me.cafe/type", fly: "me.cafe/type" }, loop: true, steps: [
        { anchor: { type: "window" }, via: ["anchor.walk.a", "../x"], camera: "track", motion: { loop: "me.cafe/type" }, seconds: 9999 }, { spot: "spot.home", camera: "camera.main" }] }] });
    const p = (await lib.add(folder(m, files()))).items[0].performances[0];
    assert.deepEqual(JSON.parse(JSON.stringify([p.moves, p.loop, p.steps.length, p.steps[0].via, p.steps[0].camera, p.steps[0].seconds, p.steps[1].spot])),
        [{ walk: "me.cafe/type" }, true, 2, ["anchor.walk.a"], "track", 600, "spot.home"]);
    const sample = readManifest(path.join(__dirname, "../../samples/content/author.reading-motions")).performances.find(x => x.id.endsWith("/break"));
    assert.deepEqual(sample.steps.map(x => x.anchor.type), ["window", "seat"]);
    const lib2 = readManifest(path.join(__dirname, "../../samples/content/author.library-scene")).scenes[0];
    assert.ok(lib2.anchors.some(a => a.type === "window") && lib2.anchors.filter(a => a.type === "walk").length === 2, "made with Kei Scene Tools");
});

test("content: looks carry passes and material shaders as .glsl files", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    const look = { id: "me.cafe/film", title: "映画", base: "standard", exposure: 9, grade: { contrast: 1.2, saturation: "x" }, bloom: { strength: 0.4 },
        passes: [{ post: "ink.glsl", uniforms: { amount: 0.5 } }], materials: [{ match: "rug", kind: "glsl", fragment: "ink.glsl", target: "character" }, { match: "glass", tint: "#ffcc00", roughness: 3 }] };
    const l = (await lib.add(folder(base({ looks: [look] }), files()))).items[0].looks[0];
    assert.deepEqual(JSON.parse(JSON.stringify([l.exposure, l.grade, l.bloom.strength, l.passes, l.materials[0].fragment, l.materials[0].target, l.materials[1].roughness, l.materials[1].tint])),
        [4, { contrast: 1.2, saturation: null, warmth: null, vignette: null }, 0.4, [{ post: "ink.glsl", uniforms: { amount: 0.5 } }], "ink.glsl", "character", 1, "#ffcc00"]);
    await assert.rejects(lib.add(folder(base({ looks: [{ ...look, passes: [{ post: "cafe.glb" }] }] }), files())), { code: "content_invalid_manifest" });
});

const { readZip, writeZip } = require("../../app/src/main/zip.js");
const OFFICE = path.join(__dirname, "../../app/assets/content/kei.official-office");
test("distribution: the official office comes with Kei, read in place, never removed or replaced", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")), () => {}, () => {}, [OFFICE]);
    const office = lib.list().items.find(p => p.id === "kei.official-office");
    assert.deepEqual([office.builtin, office.redistribute, office.scenes[0].cinematic], [true, false, "office"]);
    assert.ok(office.scenes[0].anchors.some(a => a.type === "seat") && office.scenes[0].anchors.some(a => a.type === "desk"));
    assert.deepEqual(office.scenes[0].objects.map(o => o.role), ["agent-console", "calendar", "bookshelf", null]);
    assert.equal(office.performances.find(p => p.id.endsWith("/desk")).cinematic, "office.desk");
    assert.equal((await lib.read("kei.official-office", "office.glb")).toString("latin1", 0, 4), "glTF");
    assert.throws(() => lib.remove("kei.official-office"), { code: "content_builtin" });
    await assert.rejects(lib.add(OFFICE), { code: "content_exists" });
});
test("distribution: a part as a zip; updates only go forward; a zip cannot reach outside", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    await lib.add(folder(base({ version: "1.2.0" }), files()));
    const zip = await lib.packageZip("me.cafe");
    assert.ok(readZip(zip).some(e => e.name === "me.cafe/kei-content.json"));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-zip-"));
    const older = writeZip(readZip(zip).map(e => e.name.endsWith("kei-content.json") ? { ...e, data: Buffer.from(JSON.stringify(base({ version: "1.1.0" }))) } : e));
    fs.writeFileSync(path.join(dir, "old.zip"), older);
    await assert.rejects(lib.addZip(path.join(dir, "old.zip")), { code: "content_older" });
    const other = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")));
    fs.writeFileSync(path.join(dir, "cafe.zip"), zip);
    assert.equal((await other.addZip(path.join(dir, "cafe.zip"))).items[0].version, "1.2.0");
    const evil = writeZip([{ name: "x/kei-content.json", data: Buffer.from("{}") }]);
    const i = evil.lastIndexOf(Buffer.from("x/kei-content.json"));        // rename the central entry to climb out
    Buffer.from("./kei-content.json").copy(evil, i);
    fs.writeFileSync(path.join(dir, "evil.zip"), evil);
    await assert.rejects(other.addZip(path.join(dir, "evil.zip")), { code: "zip_invalid" });
});
test("distribution: a work bundle carries the parts that may travel and names the others", async () => {
    const lib = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")), () => {}, () => {}, [OFFICE]);
    await lib.add(folder(base(), files()));                                                      // CC0-1.0? base() has no license: not passed on
    await lib.add(folder({ kind: "kei-content", format: 2, id: "me.free", version: "1.0.0", license: "CC0-1.0" }, {}));
    await lib.add(folder({ kind: "kei-content", format: 2, id: "me.kept", version: "1.0.0", license: "CC-BY-4.0", redistribute: false }, {}));
    const work = { kind: "kei-work", format: 1, title: "テスト", scene: "kei.official-office/office", character: "kei", performances: [] };
    const { zip, included, excluded } = await lib.bundle(work, ["kei.official-office", "me.cafe", "me.free", "me.kept"]);
    assert.deepEqual(included.map(i => i.id), ["me.free"]);
    assert.deepEqual(excluded.map(i => [i.id, i.reason]), [["me.cafe", "license"], ["me.kept", "license"]], "the official office is never copied: everyone has it");
    const names = readZip(zip).map(e => e.name);
    assert.ok(names.includes("work.json") && names.some(n => n.startsWith("packages/me.free/")) && !names.some(n => n.includes("official-office")));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-zip-")), file = path.join(dir, "w.keiwork");
    fs.writeFileSync(file, zip);
    const receiver = new ContentLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "kei-lib-")), () => {}, () => {}, [OFFICE]);
    const opened = await receiver.openBundle(file);
    assert.deepEqual([opened.work.title, opened.installed.map(i => i.id)], ["テスト", ["me.free"]]);
    const again = await receiver.openBundle(file);
    assert.deepEqual([again.installed, again.kept.map(k => k.id)], [[], ["me.free"]], "what is there is kept");
});
