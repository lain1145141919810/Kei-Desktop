import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const C = path.resolve(import.meta.dirname, "../../app/src/renderer/character");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-pipe-"));
fs.mkdirSync(path.join(dir, "character-code"));
fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
for (const n of ["pipeline.js", "pipeline-shaders.js", "room-shader.js", ...fs.readdirSync(path.join(C, "character-code")).filter(n => n.endsWith(".js")).map(n => "character-code/" + n)]) fs.copyFileSync(path.join(C, n), path.join(dir, n));
globalThis.document ??= Object.assign(new EventTarget(), { body: { classList: { toggle() {} } } });
const { Pipeline } = await import(pathToFileURL(path.join(dir, "pipeline.js")));
const T = await import(pathToFileURL(path.join(dir, "character-code/chunk-73ZBWHD6.js")));

const FULL = { samples: 4, ao: 2, air: 1, depth: true };
function setup(quality = FULL, glow = .6) {
    const state = { quality, glow, on: true };
    const pipe = new Pipeline(() => ({ pipeline: () => state.on, quality: () => state.quality, glow: () => state.glow, painted() {} }));
    const log = [];
    const r = { log, target: "start", domElement: { width: 1600, height: 900 }, initRenderTarget() {}, compileAsync: async () => {}, setRenderTarget(t) { this.target = t; }, render() { log.push(this.target ? this.target.width : "screen"); } };
    const camera = new T.ya(42, 16 / 9, .08, 80); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    const shared = { keyDir: { value: new T.z(0, 1, 0) }, keyColor: { value: new T.z(1, 1, 1) }, lampColor: { value: new T.z() }, shadowMatrix: { value: new T.F() }, shadowMap: { value: {} }, keiMap: { value: {} }, keiMatrix: { value: new T.F() }, keiOn: { value: 1 }, balance: { value: new T.z(1, 1, 1) }, skyLight: { value: new T.z(1, 1, 1) }, fogIn: { value: 0 }, exposure: { value: 1 } };
    const room = { current: { key: [1, 1, 1], sky: [1, 1, 1], exposure: 1, weather: { fog: 0 } }, uniforms: shared, lampPoint: new T.z() };
    const frame = async (more) => { const t = pipe.begin(r, null); const into = t; pipe.end(r, camera, room, more); await null; await null; return into; };
    return { pipe, state, r, frame };
}
test("the first pictures stay ordinary until the programs are ready", async () => {
    const s = setup();
    assert.equal(await s.frame(), null);
    assert.deepEqual(s.r.log, []);
    await new Promise(r => setTimeout(r, 5));
    const into = await s.frame();
    assert.equal(into, s.pipe.hdr);
    assert.deepEqual([into.width, into.samples, into.depthTexture.isDepthTexture], [1600, 4, true]);
    assert.deepEqual(s.r.log.filter(x => x === "screen"), ["screen"], "one full-size pass");
    assert.equal(s.r.target, null);
});
test("each effect is paid for only when it is on", async () => {
    const passes = async (q, glow, more) => { const s = setup(q, glow); await s.frame(); await new Promise(r => setTimeout(r, 5)); await s.frame(more); return s.r.log.length; };
    const all = await passes(FULL, .6), bare = await passes({ samples: 4, ao: 0, air: 0, depth: false }, 0);
    assert.equal(bare, 1);
    assert.ok(all > bare);
    assert.ok(await passes({ ...FULL, air: 0 }, .6) < all && await passes({ ...FULL, ao: 0 }, .6) < all && await passes({ ...FULL, depth: false }, 0) < all);
    assert.equal(await passes({ ...FULL, depth: false }, 0, { cover: 1 }), 1, "none of it during a cut");
});
test("a new size frees the old buffers, switching off and errors leave the ordinary picture", async () => {
    const s = setup();
    await s.frame(); await new Promise(r => setTimeout(r, 5)); await s.frame();
    let freed = 0; for (const t of s.pipe.targets) t.addEventListener("dispose", () => freed++);
    const count = s.pipe.targets.length;
    s.r.domElement.width = 800; s.r.domElement.height = 450; await s.frame();
    assert.equal(freed, count);
    s.state.on = false;
    assert.equal(await s.frame(), null);
    s.state.on = true;
    const warn = console.warn; console.warn = () => {};
    try { s.r.render = () => { throw new Error("gl"); }; await s.frame(); } finally { console.warn = warn; }
    assert.deepEqual([s.pipe.failed, s.r.target], [true, null]);
    assert.equal(await s.frame(), null);
});
test("the drawing buffer can become smaller again, below one pixel per pixel too", () => {
    const sizes = [], renderer = { setDrawingBufferSize: (w, h) => sizes.push([w, h]) };
    T.Oa(renderer, 1000, 500, 1); T.Oa(renderer, 1000, 500, .5); T.Oa(renderer, 900, 450, .5);
    assert.deepEqual(sizes, [[1000, 500], [500, 250]], "kept while a window is only dragged smaller");
    T.Oa(renderer, 1000, 500, 1);
    assert.deepEqual(sizes.at(-1), [1000, 500]);
});

function stage(quality = { ...FULL, reflect: true }) {
    const s = setup(quality), U = n => ({ value: n });
    const uniforms = { hasMirror: U(1), hasPane: U(0), rain: U(0), snow: U(0), clock: U(0), flash: U(0), part: U(0), skyCover: U(null), keiOn: U(1), bodyOn: U(1), hasKeiMirror: U(0), keyDir: U(new T.z(0, 1, 0)), keyColor: U(new T.z(1, 1, 1)), lampColor: U(new T.z()), skyHorizon: U(new T.z()), balance: U(new T.z(1, 1, 1)),
        exposure: U(1), skyLight: U(new T.z(1, 1, 1)), fogIn: U(0), body: U([]), keiMap: U({}), keiMatrix: U(new T.F()), shadowMap: U({ uuid: "s" }), shadowMatrix: U(new T.F()) };
    const room = { share: 1, pace: 1, hasty: false, adopted: [], aim: f => f(), hurry() {}, adopt(n) { this.adopted.push(n); }, on: true, serial: 1, current: { key: [1, 1, 1], sky: [1, 1, 1], lamp: [0, 0, 0], exposure: 1, weather: { fog: 0 } }, uniforms, lampPoint: new T.z() };
    const mesh = (display, transparent = false) => ({ visible: true, isMesh: true, material: { transparent, uniforms: { glow: U(0), display: U(display) } } });
    const sky = mesh(0); sky.material.uniforms.surface = U(4);
    const meshes = [mesh(0), mesh(1), mesh(0, true), sky], kei = { visible: true }, spot = { visible: true }, scene = { background: "paper" };
    const camera = new T.ya(42, 16 / 9, .08, 80); camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    const draws = [];
    s.r.render = (sc, cam) => { if (sc === scene) draws.push({ part: uniforms.part.value, kei: kei.visible, keiOn: uniforms.keiOn.value, shown: meshes.filter(m => m.visible).length, strip: s.r.target?.scissorTest === true }); };
    const frame = () => { s.pipe.begin(s.r, null); const done = s.pipe.cached(s.r, scene, camera, meshes, [kei, spot], room, 0); s.pipe.end(s.r, camera, room, {}); return done; };
    return { ...s, frame, draws, meshes, kei, room, scene, uniforms, camera };
}
test("the room is drawn once; afterwards only she and the screens are", async () => {
    const s = stage();
    s.frame(); await new Promise(r => setTimeout(r, 5));
    assert.equal(s.frame(), true);
    assert.deepEqual(s.draws.map(d => [d.part, d.kei, d.keiOn, d.shown]), [[1, false, 0, 4], [2, false, 0, 3], [3, false, 0, 4], [4, false, 1, 1], [0, true, 1, 0], [0, true, 1, 1]], "without and with only the key light, where the sky shows, the sky, her reflection, the stage");
    s.draws.length = 0;
    for (let i = 0; i < 10; i++) s.frame();
    assert.ok(s.draws.every(d => d.part === 0 || d.part === 4) && s.draws.length === 20 + s.draws.filter(d => d.part === 4).length);
    s.draws.length = 0; await new Promise(r => setTimeout(r, 80)); s.frame();
    assert.equal(s.draws.filter(d => d.part === 4).length, 1, "the sky moves on by itself");
    assert.deepEqual([s.kei.visible, s.scene.background, s.uniforms.part.value, s.uniforms.keiOn.value, s.meshes.every(m => m.visible)], [true, "paper", 0, 1, true]);
});
test("every change of light arrives in pieces and is glided to; only a new view is drawn at once", async () => {
    const s = stage(), pieces = () => s.draws.filter(d => d.part > 0 && d.part < 4);
    s.frame(); await new Promise(r => setTimeout(r, 5)); s.frame(); s.draws.length = 0;
    assert.deepEqual(s.room.adopted, [0]);
    const shown = s.pipe.shown;
    s.room.serial = 2;
    for (let i = 0; i < 66; i++) s.frame();
    assert.equal(pieces().length, 32);
    assert.ok(pieces().every(d => d.strip) && s.pipe.shown !== shown && s.pipe.before === shown, "the former picture is kept to glide from");
    assert.deepEqual([s.room.adopted, s.pipe.busy], [[0, 1], false]);
    // On the move: eight larger pieces, one a frame, never the whole room at once.
    s.draws.length = 0; s.room.hasty = true; s.room.serial = 3; s.room.share = .4;
    for (let i = 0; i < 20; i++) s.frame();
    assert.equal(pieces().length, 8);
    assert.ok(pieces().every(d => d.strip) && s.pipe.busy && s.room.adopted.length === 2, "it waits until the former glide is over");
    s.room.share = 1; s.frame();
    assert.deepEqual([s.room.adopted.length, s.pipe.busy], [3, false]);
    // While the next light is still being mixed nothing else takes its turn.
    s.draws.length = 0; s.room.job = {}; s.uniforms.hasPane.value = 1; for (let i = 0; i < 5; i++) s.frame();
    assert.equal(pieces().length, 0);
    s.room.job = null; s.room.hasty = false; for (let i = 0; i < 70; i++) s.frame(); s.draws.length = 0;
    s.camera.position.x = 1; s.camera.updateMatrixWorld(true); s.frame();
    assert.deepEqual(pieces().map(d => d.strip), [false, false, false]);
    assert.equal(s.room.adopted.at(-1), 0);
});
test("a print keeps one light through all pieces of a picture", async () => {
    const s = stage(), print = { visible: true, isMesh: true, material: { isMeshBasicMaterial: true, color: new T.J(1, 1, 1) } };
    s.meshes.push(print); s.frame(); await new Promise(r => setTimeout(r, 5)); s.frame();
    print.material.color.setRGB(.99, .99, .99); s.frame(); s.frame();
    const seen = new Set(), draw = s.r.render;
    s.r.render = (sc, cam) => { draw(sc, cam); if (sc === s.scene && s.uniforms.part.value === 1) seen.add(print.material.color.r.toFixed(2)); };
    print.material.color.setRGB(.2, .2, .2); for (let i = 0; i < 40; i++) s.frame();
    assert.deepEqual([...seen], ["0.99"]);
    assert.equal(print.material.color.r, .2);
});
test("a resting window gets exactly its own size", () => {
    const sizes = [], renderer = { setDrawingBufferSize: (w, h) => sizes.push([w, h]) };
    T.Oa(renderer, 1000, 500, 1); T.Oa(renderer, 900, 450, 1); T.Oa(renderer, 900, 450, 1, true); T.Oa(renderer, 900, 450, 1, true);
    assert.deepEqual(sizes, [[1000, 500], [900, 450]]);
});
