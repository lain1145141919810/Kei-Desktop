// What moves Kei between her gestures: breath, weight, gaze, speech (createLife) and hair and cloth (createDangle).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { HAST, PLUGIN, ROOT, loadRig } from "./rig.mjs";
const THREE = await import(pathToFileURL(path.join(HAST, "node_modules/three/build/three.module.js")));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-life-"));
fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
fs.copyFileSync(path.join(ROOT, "app/src/renderer/character/motion-life.js"), path.join(dir, "life.js"));
const { createLife, createDangle, headGesture } = await import(pathToFileURL(path.join(dir, "life.js")));
const seeded = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const flat = o => Object.values(o).flatMap(v => typeof v === "number" ? [v] : Array.isArray(v) ? v.flatMap(x => typeof x === "object" ? flat(x) : [x]) : []);
const run = (seconds, fps, input = () => ({}), seed = 7) => { const life = createLife(seeded(seed)), out = []; for (let i = 0; i < seconds * fps; i++) out.push(structuredClone(life.sample({ dt: 1 / fps, lookX: 0, lookY: 0, level: 0, ...input(i / fps) }))); return out; };
const range = a => Math.max(...a) - Math.min(...a);

test("every part of her is alive while she stands", () => {
    const o = run(60, 30);
    for (const [name, get] of Object.entries({ hips: x => x.hipYaw, chest: x => x.chest[0], neck: x => x.neck[1], head: x => x.head[2], shoulder: x => x.shoulder[0], arm: x => x.arm[1].pitch, elbow: x => x.arm[0].elbow, hand: x => x.arm[1].hand, finger: x => x.arm[0].finger[2] }))
        assert.ok(range(o.map(get)) > .012, name + " " + range(o.map(get)));
    assert.ok(o.some(x => x.blink > .9));
    assert.ok(range(o.map(x => x.hipYaw)) < .2, "no pendulum");
});
test("nothing jumps, whatever happens", () => {
    const o = run(60, 60, t => ({ lookX: Math.floor(t / 3) % 2 ? .9 : -.9, lookY: Math.floor(t / 5) % 2 ? .6 : -.4, speaking: t % 20 > 10, level: t % 20 > 10 ? Math.abs(Math.sin(t * 9)) * .7 : 0, gesture: t % 7 > 6 ? headGesture("nod", t % 7 - 6, 1) : null, values: Math.floor(t / 8) % 2 ? { sad: 1 } : { happy: 1 }, owned: t % 13 > 11 }));
    let worst = 0;
    for (let i = 1; i < o.length; i++) { const a = flat({ ...o[i - 1], blink: 0, gaze: 0, eyeX: 0, eyeY: 0, breath: 0 }), b = flat({ ...o[i], blink: 0, gaze: 0, eyeX: 0, eyeY: 0, breath: 0 }); a.forEach((v, k) => { worst = Math.max(worst, Math.abs(b[k] - v) * 60); }); }
    assert.ok(worst < 2.2, "fastest turn rad/s " + worst);
});
test("the eyes go first and the head follows", () => {
    const o = run(4, 60, t => ({ lookX: t > 2 ? .9 + .01 * Math.sin(t * 40) : .01 * Math.sin(t * 40) }));
    const at = get => o.findIndex((x, i) => i > 120 && get(x) > .6);
    assert.ok(at(x => x.eyeX) + 6 < at(x => x.gaze.lookX), [at(x => x.eyeX), at(x => x.gaze.lookX)].join());
});
test("speech moves the head and the hands, silence does not", () => {
    const say = run(20, 60, t => ({ speaking: true, level: Math.max(0, Math.sin(t * 11)) * .7 * (Math.sin(t * 1.3) > -.5) })), quiet = run(20, 60);
    const busy = o => o.reduce((s, x, i) => s + (i ? Math.abs(x.head[0] - o[i - 1].head[0]) : 0), 0);
    assert.ok(busy(say) > 2 * busy(quiet));
    assert.ok(range(say.map(x => x.arm[0].elbow)) > .05);
});
test("the same movement at 20 and at 120 pictures a second", () => {
    const a = createLife(seeded(3)), b = createLife(seeded(3)); let x, y;
    for (let i = 0; i < 40; i++) { x = a.sample({ dt: .05, lookX: .5, lookY: 0, still: true, gesture: null }); for (let k = 0; k < 6; k++) y = b.sample({ dt: .05 / 6, lookX: .5, lookY: 0, still: true, gesture: null }); }
    assert.ok(Math.abs(x.hipRoll - y.hipRoll) < .004 && Math.abs(x.chest[0] - y.chest[0]) < .004);
});

const art = path.join(ROOT, "app/src/renderer/character/character-art");
const bytes = fs.readFileSync(path.join(art, JSON.parse(fs.readFileSync(path.join(art, "index.json"))).vrm.file));
const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
function model() {
    const bones = new Map();
    const nodes = gltf.nodes.map(n => { const o = new THREE.Bone(); o.name = (n.name ?? "").replace(/[.\s]/g, ""); if (n.translation) o.position.fromArray(n.translation); if (n.rotation) o.quaternion.fromArray(n.rotation); bones.set(o.name, o); return o; });
    gltf.nodes.forEach((n, i) => (n.children ?? []).forEach(c => nodes[i].add(nodes[c])));
    const root = new THREE.Object3D(); nodes.filter(n => !n.parent).forEach(n => root.add(n)); root.updateMatrixWorld(true);
    const dangle = createDangle({ V: THREE.Vector3, Q: THREE.Quaternion }, bones, { chest: bones.get("上半身2"), hips: bones.get("上半身") });
    dangle.learn();
    const head = bones.get("頭"), turn = new THREE.Quaternion();
    return { dangle, play: (seconds, fps, move) => { const tips = []; for (let i = 0; i < seconds * fps; i++) { dangle.restore(); head.rotation.set(0, 0, 0); move?.(head, i / fps); dangle.update(1 / fps, turn); tips.push(Object.fromEntries(dangle.snapshot().map(s => [s.name, s.tip]))); } return tips; } };
}
const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
test("hair and cloth rest where they were drawn", () => {
    const { dangle, play } = model(); assert.equal(dangle.count, 45);
    const tips = play(6, 60);
    for (const name of Object.keys(tips[0])) assert.ok(far(tips[0][name], tips.at(-1)[name]) < .02, name);
});
for (const fps of [15, 60]) test(`hair follows a nod with weight and settles (${fps} fps)`, () => {
    const { play } = model(), tips = play(5, fps, (h, t) => { h.rotation.x = t < 1 ? .24 * Math.sin(Math.PI * t) ** 2 : 0; });
    const names = Object.keys(tips[0]).filter(n => n.startsWith("hf"));
    for (const n of names) {
        const reach = Math.max(...tips.map(t => far(t[n], tips[0][n])));
        assert.ok(reach > .02 && reach < .26, n + " " + reach);
        assert.ok(far(tips.at(-1)[n], tips[0][n]) < .02);
    }
});

const library = JSON.parse(execFileSync(process.execPath, [path.join(PLUGIN, "solve.mjs"), HAST, "library"]));
const rig = await loadRig(THREE, library.bones);
const solve = request => JSON.parse(spawnSync(process.execPath, [path.join(PLUGIN, "solve.mjs"), HAST, "solve"], { input: JSON.stringify({ rig, ...request }) }).stdout);
const speed = clip => { let s = 0; for (let i = 1; i < clip.frames.length; i++) clip.mask.forEach((n, j) => { if (/Arm$/.test(n)) s = Math.max(s, 2 * Math.acos(Math.min(1, Math.abs(clip.frames[i][j].reduce((a, v, k) => a + v * clip.frames[i - 1][j][k], 0)))) * 180 / Math.PI * clip.rate); }); return s; };
test("composed motions pass through their keys and are given the time they need", () => {
    const { state, clip } = solve({ motion: "hast.compose", plan: { seconds: 1, keys: [{ at: .2, right: { hand: "up" } }, { at: .5, right: { hand: "front" } }, { at: .8, right: { hand: "wave" } }] } });
    assert.equal(state, "ready");
    assert.ok(clip.frames.length > 40, "slower than asked: " + clip.frames.length);
    assert.ok(clip.frames.length <= 181);
});
test("prepared gestures move at a person's pace", () => {
    for (const motion of ["greeting-wave", "hesitate-pause", "explain-open-palm"]) { const { clip } = solve({ motion, variantIndex: 0 }); assert.ok(speed(clip) < 400, motion + " " + speed(clip)); }
});
