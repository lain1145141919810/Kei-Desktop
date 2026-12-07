// What a plugin may let the character wear and do (accessories.js, the idle of the room).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./rig.mjs";
const C = path.join(ROOT, "app/src/renderer/character"), dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-stage-"));
fs.mkdirSync(dir + "/character-code"); fs.writeFileSync(dir + "/package.json", '{"type":"module"}');
fs.copyFileSync(C + "/accessories.js", dir + "/accessories.js"); fs.copyFileSync(C + "/character-code/chunk-73ZBWHD6.js", dir + "/character-code/chunk-73ZBWHD6.js");
globalThis.self ??= globalThis;
const { accessorySpec, propSpec, shapes, createWardrobe } = await import(pathToFileURL(dir + "/accessories.js"));
const html = fs.readFileSync(path.join(ROOT, "plugins/kei.music/engine.html"), "utf8");
const HEADPHONES = new Function(html.slice(html.indexOf("const WHITE"), html.indexOf("const PUT_ON")) + ";return HEADPHONES")();
const PUT_ON = new Function(html.slice(html.indexOf("const PUT_ON"), html.indexOf("// ---- the plugin's own")) + ";return PUT_ON")();

test("the headphones are a valid, modest description", () => {
    const spec = accessorySpec(HEADPHONES);
    assert.equal(spec[0].bone, "head");
    assert.ok(JSON.stringify({ accessories: HEADPHONES, idle: "lounge", enter: PUT_ON }).length < 32768);
    assert.ok(shapes(spec[0]).reduce((n, s) => n + s.index.length / 3, 0) < 30000);
});
test("every shape is closed, finite and turned outward, mirrored ones too", () => {
    for (const s of shapes(accessorySpec(HEADPHONES)[0])) {
        assert.ok(s.xyz.every(Number.isFinite) && s.normal.every(Number.isFinite));
        let volume = 0;
        for (let t = 0; t < s.index.length; t += 3) {
            const [a, b, c] = [0, 1, 2].map(k => s.xyz.slice(3 * s.index[t + k], 3 * s.index[t + k] + 3));
            volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
        }
        assert.ok(volume > 0, s.color + " " + volume);
        for (let i = 0; i < s.normal.length; i += 3) assert.ok(Math.abs(Math.hypot(s.normal[i], s.normal[i + 1], s.normal[i + 2]) - 1) < 1e-6 || Math.hypot(s.normal[i], s.normal[i + 1], s.normal[i + 2]) === 0);
    }
    const one = shapes(accessorySpec([{ bone: "head", parts: [{ shape: "solid", mirror: true, color: "#ffffff", at: [1, 0, 0], size: [.1, .2, .3] }] }])[0])[0], xs = one.xyz.filter((_, i) => i % 3 === 0);
    assert.ok(Math.abs(Math.max(...xs) + Math.min(...xs)) < 1e-9);
});
test("anything else is refused", () => {
    const part = { shape: "solid", color: "#ffffff", size: [.1, .1, .1] }, thing = extra => [{ bone: "head", parts: [{ ...part, ...extra }] }];
    for (const bad of [null, {}, [{}], [{ bone: "hips", parts: [part] }], [{ bone: "head", parts: [] }], [{ bone: "head", parts: Array(25).fill(part) }], Array(5).fill({ bone: "head", parts: [part] }),
        thing({ color: "red" }), thing({ color: "url(x)" }), thing({ size: [0, 1, 1] }), thing({ size: [1, 1, 99] }), thing({ at: [NaN, 0, 0] }), thing({ url: "x" }), thing({ shape: "mesh" }), thing({ glow: 2 }), thing({ square: "x" }),
        [{ bone: "head", parts: [{ shape: "tube", color: "#ffffff", width: .1, thick: .1, path: [[0, 0, 0]] }] }], [{ bone: "head", script: "x", parts: [part] }]])
        assert.throws(() => accessorySpec(bad), /invalid_accessory/);
});
test("things are put on, replaced and taken off without a trace", async () => {
    const T = await import(pathToFileURL(dir + "/character-code/chunk-73ZBWHD6.js")), bone = new T.I(), freed = [];
    const cloth = () => ({ map: {}, color: new T.J(), shadeColorFactor: new T.J(), emissive: new T.J(), clone: cloth, dispose() { freed.push(1); } });
    const w = createWardrobe({ bone: n => (n === "head" ? bone : null), cloth: cloth(), dress() {}, fit: () => ({ at: new T.z(0, .1, 0), unit: .1 }) }), spec = accessorySpec(HEADPHONES);
    w.wear("a", spec);
    w.wear("a", spec);
    assert.equal(bone.children.length, 1);
    const high = bone.children[0].position.y;
    for (let i = 0; i < 40; i++) w.step(1 / 60);
    assert.ok(Math.abs(bone.children[0].position.y - .1) < 1e-9 && high <= .1 + 1e-9);
    assert.ok(Math.abs(bone.children[0].scale.x - .1) < 1e-9);
    w.doff("a"); w.step(.1);
    assert.equal(bone.children.length, 1, "lifted off first");
    w.wear("a", spec); for (let i = 0; i < 40; i++) w.step(1 / 60);
    assert.deepEqual([bone.children.length, Math.abs(bone.children[0].position.y - .1) < 1e-9], [1, true], "put on again meanwhile");
    w.doff("a"); for (let i = 0; i < 40; i++) w.step(1 / 60);
    assert.deepEqual([bone.children.length, w.ids().length], [0, 0]);
    w.wear("a", spec, false);
    w.drop("a");
    assert.deepEqual([bone.children.length, w.ids().length], [0, 0]);
    assert.ok(freed.length > 0);
    w.wear("b", accessorySpec([{ bone: "chest", parts: HEADPHONES[0].parts }]));
    assert.deepEqual(w.ids(), [], "a model without that bone wears nothing");
});
test("an invitation to the lounge is followed soon, work and talk come first, and without it the own setting counts", () => {
    const code = fs.readFileSync(C + "/kei-character.js", "utf8"), Life = new Function(code.slice(code.indexOf("var ji=(t,e,n)=>"), code.indexOf("function oi(t,e,n,i,a,s)")) + ";return Pn;")();
    const places = { home: { x: 0, z: 0 }, seat: { x: 1, z: 1 }, window: { x: 2, z: 2 }, shelf: { x: 3, z: 3 }, readingSeat: { x: 2.8, z: -6.3, yaw: .04 } }, life = new Life(0);
    let t = 0, s;
    const run = (ms, flags) => { for (const end = t + ms; t < end; t += 16) s = life.update(t, places, flags); };
    run(30000); assert.equal(s.shot, "home");
    life.invite = 20000; run(3000); assert.deepEqual([s.reading, s.seat], [true, 1]);
    run(4000, { conversation: true }); assert.equal(s.shot, "home");
    run(15000); assert.equal(s.shot, "home", "a moment for the next question");
    run(8000); assert.equal(s.reading, true);
    run(3000, { work: true }); assert.equal(s.shot, "desk");
    life.invite = 0; life.idleMs = 0; run(60000); assert.equal(s.shot, "home", "her own setting again");
});

const player = new Function(html.slice(html.indexOf("const WHITE"), html.indexOf("const PUT_ON")) + ";return player")();
test("the CD player is a valid thing that stands on its place, playing or not", () => {
    for (const on of [true, false]) {
        const [spec] = propSpec(player(on));
        assert.deepEqual([spec.id, spec.spot], ["cd", "desk"]);
        let low = 9, wide = 0;
        for (const s of shapes(spec)) for (let i = 0; i < s.xyz.length; i += 3) { low = Math.min(low, s.xyz[i + 1]); wide = Math.max(wide, Math.abs(s.xyz[i])); }
        assert.ok(low >= -.02 && low < .05 && wide > 1 && wide < 1.7, low + " " + wide);
    }
    assert.notEqual(JSON.stringify(player(true)), JSON.stringify(player(false)), "one sees that it plays");
    const part = { shape: "solid", color: "#ffffff", at: [0, .2, 0], size: [.2, .2, .2] }, thing = extra => [{ id: "a", spot: "desk", label: "x", parts: [part], ...extra }];
    assert.equal(propSpec(thing({}))[0].parts[0].finish, "matte");
    for (const bad of [null, {}, thing({ id: "A b" }), thing({ spot: "floor" }), thing({ label: "" }), thing({ url: "x" }), thing({ parts: [{ ...part, finish: "glass" }] }), thing({ parts: [{ ...part, at: [0, -1, 0] }] }), thing({ parts: [{ ...part, size: [3, .2, .2] }] }),
        [...thing({}), ...thing({})], [...thing({}), ...thing({ id: "b" })]]) assert.throws(() => propSpec(bad), /invalid_accessory/);
});
test("there is a place for it on the real furniture", async () => {
    const zlib = await import("node:zlib"), art = C + "/character-art/", room = JSON.parse(zlib.gunzipSync(fs.readFileSync(art + JSON.parse(fs.readFileSync(art + "index.json")).office.file)));
    const code = fs.readFileSync(C + "/kei-character.js", "utf8"), places = new Function(code.slice(code.indexOf("function keiPlacesOf"), code.indexOf("var cn=ta.filter")) + ";return keiPlacesOf")()(room);
    assert.deepEqual(Object.keys(places).sort(), ["counter", "desk", "shelf"]);
    // Nothing of the room stands where the player stands.
    const [x, y, z] = places.desk.at;
    for (const m of room.meshes) {
        if (!m.xyz.length || m.name.startsWith("Workstation / top")) continue;
        const b = [0, 1, 2].map(k => [Math.min(...m.xyz.map(v => v[k])), Math.max(...m.xyz.map(v => v[k]))]);
        if (b[1][0] > 2 || b[0][1] - b[0][0] > 3 || b[2][1] - b[2][0] > 3) continue;
        assert.ok(!(b[0][1] > x - .15 && b[0][0] < x + .15 && b[2][1] > z - .13 && b[2][0] < z + .13 && b[1][1] > y + .01 && b[1][0] < y + .15), m.name);
    }
});
