import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";

const C = path.resolve(import.meta.dirname, "../../app/src/renderer/character");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kei-light-"));
fs.mkdirSync(path.join(dir, "character-code"));
fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
for (const n of ["room-light.js", "room-shader.js", "light-model.js", "pipeline.js", "pipeline-shaders.js", ...fs.readdirSync(path.join(C, "character-code")).filter(n => n.endsWith(".js")).map(n => "character-code/" + n)]) fs.copyFileSync(path.join(C, n), path.join(dir, n));
globalThis.document ??= Object.assign(new EventTarget(), { body: { classList: { toggle() {} } } });
const load = n => import(pathToFileURL(path.join(dir, n)));
const M = await load("light-model.js");
const ROOM = await load("room-light.js"), { RoomLight, shadowCamera, toHalf } = ROOM;       // with the real three.js
const T = await load("character-code/chunk-73ZBWHD6.js");
const index = JSON.parse(fs.readFileSync(path.join(C, "character-art/index.json"), "utf8"));
const BASES = M.decodeVolume(new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(C, "character-art", index.officeLight.file)))));
const lum = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
const at = (hour, day = 172) => { const light = M.lightAt(hour, day), volume = M.combine(BASES, M.weights(light)); Object.assign(light, { eye: M.adapt(light, volume) }); light.exposure = light.eye.exposure; return { light, volume }; };

test("the light changes without a jump all day, in every season", () => {
    for (const day of [1, 80, 172, 266, 355]) {
        let last = M.lightAt(0, day);
        for (let h = .02; h <= 24; h += .02) {
            const now = M.lightAt(h, day);
            for (const k of ["sky", "horizon", "zenith", "key", "lamp", "monitors", "city"]) now[k].forEach((v, i) => assert.ok(v >= 0 && Math.abs(v - last[k][i]) < (k === "lamp" ? 1.2 : .3), `${day} ${h.toFixed(2)} ${k}`));
            assert.ok(Math.abs(now.night - last.night) < .12);
            // The direction may only change places while neither sun nor moon shines.
            if (Math.max(...now.key) > .05) assert.ok(Math.hypot(...now.direction.map((v, i) => v - last.direction[i])) < .05, `${day} ${h.toFixed(2)} direction`);
            last = now;
        }
        assert.ok(Math.abs(M.lightAt(23.999, day).night - M.lightAt(0, day).night) < .01);
    }
});
test("noon is bright and cool, the evening warm, the night dim and blue", () => {
    const spot = [.5, 1, -3], value = h => { const s = M.sampleVolume(at(h).volume, spot); return [s[0], s[4], s[8]]; };
    const noon = value(12), evening = value(18.3), night = value(23);
    assert.ok(lum(noon) > 5 * lum(night));
    assert.ok(evening[0] / evening[2] > noon[0] / noon[2] * 1.15);
    assert.ok(night[2] > night[0]);
});
test("Kei is lit by the place she stands in and is always readable", () => {
    const eye = [0, .98, .8];
    for (let h = 0; h < 24; h += .5) {
        const { light, volume } = at(h), K = M.characterLight(light, volume, [-1.1, 0, -3.3], eye);
        const total = lum([0, 1, 2].map(i => (K.hemiUp[i] + K.hemiDown[i]) / 2 + K.fill[i] + K.bounce[i] + K.sun[i])) / Math.PI;
        assert.ok(total > .22 && total < 1.5, `${h}: ${total}`);
        for (const c of [K.hemiUp, K.hemiDown, K.fill, K.bounce, K.sun, K.rim, K.edge]) assert.ok(c.every(v => Number.isFinite(v) && v >= 0));
    }
    const { light, volume } = at(17.5);
    assert.ok(M.characterLight(light, volume, [3.5, 0, -4], eye).seen > .5, "in the beam by the east window");
    assert.equal(M.through([0, 1, -3], [0, 1, 0]), 0, "no window in the ceiling");
});
test("half floats and the shadow camera are exact", () => {
    for (const [x, h] of [[0, 0], [1, 0x3c00], [-2, 0xc000], [.5, 0x3800], [65504, 0x7bff], [1e9, 0x7bff], [6.1e-5, 0x03ff]]) assert.ok(Math.abs(toHalf(x) - h) <= 1, String(x));
    for (const h of [7, 10, 12, 16, 18]) {
        const d = M.lightAt(h).direction, s = shadowCamera(d), v = new T.z();
        for (const p of [[-4, 0, -8.7], [4.8, 3.4, 1.7], [0, 1, -3]]) {
            v.set(...p).applyMatrix4(s.matrix);
            assert.ok([v.x, v.y, v.z].every(c => Math.abs(c) <= 1), "inside the map");
            const depth = v.z;
            v.set(p[0] + d[0], p[1] + d[1], p[2] + d[2]).applyMatrix4(s.matrix);
            assert.ok(v.z < depth, "towards the light is nearer");
        }
    }
});

function scene() {
    const uniforms = extra => ({ surface: { value: 0 }, ...extra });
    const mesh = (surface, kind, room, transparent = false) => { const material = { uniforms: uniforms({ surface: { value: surface }, pigment: { value: new T.J(.5, .5, .5) } }), userData: {}, transparent, vertexShader: "v", fragmentShader: "f" }; if (room) room.material(material, kind, ""); return { visible: true, material }; };
    const log = [];
    const renderer = { domElement: { width: 1600, height: 900 }, debug: {}, target: null, getRenderTarget() { return this.target; }, setRenderTarget(t) { this.target = t; }, render(sc) { log.push({ width: this.target?.width, over: Boolean(sc.overrideMaterial), meshes: sc.meshes.filter(m => m.visible).length, who: sc.who.visible }); } };
    const camera = new T.xa(); camera.matrix.makeTranslation(0, .98, .8); camera.matrixAutoUpdate = false; camera.updateMatrixWorld(true);
    const light = () => ({ color: new T.J(), groundColor: new T.J(), position: new T.z(), target: { position: new T.z(), updateMatrixWorld() {} } });
    return { mesh, log, renderer, camera, lights: Object.fromEntries(["ambient", "sun", "bounce", "fill", "rim", "lamp"].map(k => [k, light()])) };
}
function build(prefs = {}) {
    const state = { hour: 12, light: true, quality: { shadow: 1536, kei: 0, mirror: .5, pane: false, fine: true }, weather: M.CLEAR, ...prefs };
    const room = new RoomLight(() => ({ hour: () => state.hour, light: () => state.light, quality: () => state.quality, weather: () => state.weather }));
    room.prepare(BASES, {});
    const s = scene(), meshes = [s.mesh(1, "floor", room), s.mesh(0, "grout", room), s.mesh(0, "metal", room), s.mesh(4, "sky", room), s.mesh(0, "glass", null, true)];
    const who = { visible: true }, sc = { meshes, who, background: "paper" };
    const frame = () => { room.warm(s.renderer, sc, s.camera, null); room.frame(s.renderer, sc, s.camera, meshes, { x: -1, z: -3, seat: 0 }, s.lights, [who], 0); };
    return { ...s, room, state, meshes, sc, who, frame };
}
// Lets time pass, one picture every 17 ms.
function pass(b, ms, each = () => {}) {
    const now = performance.now; let t = now.call(performance);
    performance.now = () => t;
    try { for (const end = t + ms; t < end; t += 17) { b.frame(); each(); } } finally { performance.now = now; }
}
test("a still room costs nothing: shadow and mirror are drawn only when something changed", () => {
    const b = build();
    b.frame();
    assert.deepEqual(b.log, [{ width: 1536, over: true, meshes: 3, who: false }, { width: 800, over: false, meshes: 2, who: false }]);
    for (let i = 0; i < 20; i++) b.frame();
    assert.equal(b.log.length, 2);
    assert.deepEqual([b.who.visible, b.sc.background, b.renderer.target, b.sc.overrideMaterial, b.meshes.every(m => m.visible)], [true, "paper", null, null, true]);
    assert.ok(lum(b.lights.ambient.color.toArray()) > .05 && b.room.characterLook().toony > 0);
    b.state.hour = 16; b.room.mixedAt = -1e9; pass(b, 900);
    assert.equal(b.log.filter(x => !x.over).length, 2, "the mirror once for a new hour");
    const paper = new T.J(1, 1, 1); b.room.tint(paper); assert.ok(paper.r < 1, "prints take the light of the room");
    const n = b.log.length; pass(b, 1500); assert.ok(b.log.slice(n).filter(x => x.over).length === 0, "and no shadow is drawn again");
    b.state.weather = M.WEATHER.rain; b.room.mixedAt = -1e9; pass(b, 3000);
    assert.equal(b.room.uniforms.rain.value, 1);
});
test("the light load leaves out the mirror and the beams", () => {
    const b = build({ quality: { shadow: 1024, kei: 0, mirror: 0, pane: false, fine: false } });
    b.frame();
    assert.equal(b.log.length, 1);
    assert.deepEqual([b.room.uniforms.hasMirror.value, b.room.uniforms.shafts.value], [0, 0]);
});
test("switching it off, or a driver that refuses the programs, brings back the former picture", () => {
    const b = build();
    b.frame();
    assert.notEqual(b.meshes[0].material.fragmentShader, "f");
    b.state.light = false; b.frame();
    assert.deepEqual([b.meshes[0].material.fragmentShader, b.room.characterLook(), b.room.night(), globalThis.KeiSun], ["f", null, null, null]);
    b.state.light = true; b.frame();
    assert.notEqual(b.meshes[0].material.fragmentShader, "f");
    const warn = console.warn; console.warn = () => {};
    try { b.renderer.debug.onShaderError({ getShaderInfoLog: () => "bad", getProgramInfoLog: () => "" }, 0, 0, 0); } finally { console.warn = warn; }
    assert.deepEqual([b.room.on, b.meshes[0].material.fragmentShader], [false, "f"]);
});
test("the former picture stays until the driver has built every program, however long that takes", () => {
    const b = build();
    const all = [], make = () => ({ done: false, read: 0, isReady() { return this.done; }, getUniforms() { this.read++; } }), programs = new Map();
    b.renderer.compile = () => { for (const m of b.room.materials) { assert.notEqual(m.material.fragmentShader, "f"); programs.set(m.material, make()); all.push(programs.get(m.material)); } };
    b.renderer.properties = { get: m => ({ currentProgram: programs.get(m) }) };
    for (let i = 0; i < 30; i++) { b.frame(); assert.deepEqual([b.room.on, b.room.state, b.meshes[0].material.fragmentShader, b.log.length], [false, "building", "f", 0]); }
    assert.equal(typeof b.room.night(), "number", "the hour outside is known already");
    for (const p of all) p.done = true;
    for (let i = 0; i < all.length + 2; i++) b.frame();
    assert.deepEqual([b.room.on, b.room.state], [true, "on"]);
    assert.ok(all.every(p => p.read === 1) && b.meshes[0].material.fragmentShader !== "f");
});
test("a driver that never finishes is given up after two minutes", () => {
    const b = build(), p = { isReady: () => false, getUniforms() {} }, warn = console.warn, now = performance.now;
    b.renderer.compile = () => {}; b.renderer.properties = { get: () => ({ currentProgram: p }) };
    let t = 1000; performance.now = () => t; console.warn = () => {};
    try {
        b.frame(); t += 1e7; b.frame(); assert.equal(b.room.failed, false, "a window out of sight does not count");
        for (let i = 0; i < 700; i++) { t += 200; b.frame(); }
    } finally { performance.now = now; console.warn = warn; }
    assert.deepEqual([b.room.failed, b.room.state, b.meshes[0].material.fragmentShader], [true, "failed", "f"]);
    assert.match(b.room.reason, /2分/);
});
test("each kind of surface has its own small program", async () => {
    const { roomFragment } = await load("room-shader.js");
    const a = roomFragment({ surface: 1 }), c = roomFragment({ cloth: 1 });
    assert.notEqual(a, c);
    assert.ok(!/for\(float/.test(a) && !/\btexture\(/.test(a), "loops of whole numbers, no slopes inside them");
    assert.ok(!/uniform float [^;]*\b(surface|cloth|leaf|wood|display)\b/.test(a), "the kind is not decided in the picture");
});
test("she is drawn for the same eye as the room, at every hour, and the kinds of her parts are known", () => {
    for (let h = 0; h < 24; h += .5) {
        const { light, volume } = at(h), K = M.characterLight(light, volume, [-1.1, 0, -3.3], [0, .98, .8]);
        const shown = K.drawn * light.exposure;
        assert.ok(shown > .24 && shown <= 1.03, `${h}: ${shown}`);
        assert.ok(Math.abs(Math.hypot(...K.lead) - 1) < 1e-6 && K.lead[2] > 0, "the light comes from her front");
        assert.ok(K.air.every(v => v >= 0 && Number.isFinite(v)));
    }
    const room = new RoomLight(() => ({})), kind = name => room.dressSkin({ name, uniforms: {} });
    assert.deepEqual(["body", "head", "眼白", "口舌", "yf2", "tf", "光环", "睫眉", "Face", "Hair_01"].map(kind), [1, 2, 4, 4, 0, 3, 5, 4, 2, 3]);
});
test("the light of the hour is mixed in pieces while the programs are built", () => {
    const b = build(), p = { isReady: () => false, getUniforms() {} };
    b.renderer.compile = () => {}; b.renderer.properties = { get: () => ({ currentProgram: p }) };
    b.frame(); assert.equal(b.room.serial, 0);
    for (let i = 0; i < 20 && !b.room.serial; i++) b.frame();
    assert.equal(b.room.serial, 1);
    assert.equal(b.room.pending, true);
});
test("the hooks are in the bundles and the original room shader is untouched as a fallback", () => {
    const t = fs.readFileSync(path.join(C, "kei-character.js"), "utf8");
    for (const s of ["await keiRoom.load()", "keiRoom.material(new tn(", "keiRoom.frame(k,c,u,Mt,N,ie,[ve,qe?.mesh],q,le)", "keiRoom.warm(k,c,u,O)", "keiPipe.begin(k,ze,keiRoom)", "keiPipe.cached(k,c,u,Mt,[ve,qe?.mesh],keiRoom,q,ie)||k.render(c,u)", "keiPipe.end(k,u,keiRoom", "keiRoom.night()??Wt", "keiRoom.tint(dn)"]) assert.ok(t.includes(s), s);
    assert.ok(t.includes("rgb+=night*light*step(.37,seed)*vec3(.62,.70,.68);"));
    assert.equal(new T.eb(null, 1, 1, 1).isData3DTexture, true);
});

test("weather dims the sun, greys the sky and passes without a jump", () => {
    const clear = M.lightAt(13), rain = M.lightAt(13, 172, M.WEATHER.rain);
    assert.ok(lum(rain.key) < .1 * lum(clear.key) && rain.lamp[0] > clear.lamp[0]);
    const spread = c => Math.max(...c) / Math.max(1e-6, Math.min(...c));
    assert.ok(spread(rain.zenith) < spread(clear.zenith));
    for (const name of Object.keys(M.WEATHER)) {
        let last = M.lightAt(13, 172, M.CLEAR);
        for (let t = .02; t <= 1; t += .02) {
            const now = M.lightAt(13, 172, M.mixWeather(M.CLEAR, M.WEATHER[name], t));
            for (const k of ["key", "sky", "horizon"]) now[k].forEach((v, i) => assert.ok(v >= 0 && Math.abs(v - last[k][i]) < .45, `${name} ${k}`));
            last = now;
        }
    }
    assert.equal(M.lightning(0, 3), 0);
    const strokes = Array.from({ length: 7000 }, (_, i) => M.lightning(1, i / 100));
    assert.ok(Math.max(...strokes) > .9 && Math.max(...strokes) <= 1 && strokes.filter(v => v > .3).length < 700);
});
test("Kei's own shadow is drawn every picture, leaves her visible, and is skipped without light", () => {
    const b = build({ quality: { shadow: 1536, kei: 1024, mirror: 0, pane: false, fine: true } });
    const ring = { isMesh: true, visible: true, material: { name: "光环" } }, body = { isMesh: true, visible: true, material: { name: "body" } };
    b.who.traverse = f => [ring, body].forEach(f);
    b.frame(); b.frame();
    const own = b.log.filter(x => x.width === 1024);
    assert.equal(own.length, 2);
    assert.deepEqual(own.map(x => [x.meshes, x.who, x.over]), [[0, true, true], [0, true, true]]);
    assert.deepEqual([ring.visible, body.visible, b.who.visible, b.room.uniforms.keiOn.value], [true, true, true, 1]);
    b.state.weather = { ...M.CLEAR, cover: 1 }; b.state.hour = 3; b.room.mixedAt = -1e9; pass(b, 3000);
    assert.equal(b.room.uniforms.keiOn.value, 0);
});

test("a white wall looks nearly white by day, gold stays gold, and the picture is neither burnt nor black", () => {
    for (const [hour, low, high] of [[9, .95, 1.22], [12, .95, 1.22], [15, .95, 1.22]]) {
        const { light, volume } = at(hour), s = M.sampleVolume(volume, [0, 1.3, -3]), seen = [0, 4, 8].map((c, i) => s[c] * .8 * light.eye.balance[i]);
        assert.ok(seen[2] / seen[0] > low && seen[2] / seen[0] < high, `${hour}: ${seen[2] / seen[0]}`);
    }
    const dusk = at(18.4), g = M.sampleVolume(dusk.volume, [0, 1.3, -3]);
    assert.ok(g[0] * dusk.light.eye.balance[0] > g[8] * dusk.light.eye.balance[2] * .9);
    for (let h = 0; h < 24; h += .5) {
        const { light, volume } = at(h), s = M.sampleVolume(volume, [0, 1.2, -3]), wall = M.toneCurve(lum([s[0], s[4], s[8]]) * .7 * light.exposure);
        assert.ok(wall > .05 && wall < .75, `${h}: ${wall}`);
    }
});
test("tone curve: monotonic, never clips below white, and its inverse is exact", () => {
    let last = -1;
    for (let x = 0; x < 30; x += .01) { const y = M.toneCurve(x); assert.ok(y >= last && y < 1); last = y; }
    for (let y = .01; y < .96; y += .01) assert.ok(Math.abs(M.toneCurve(M.untoneCurve(y)) - y) < 1e-6, String(y));
    for (const y of [-1, -0.05, -1e-4, 0]) assert.equal(M.untoneCurve(y), 0, `untoneCurve(${y}) must not be NaN`);
});
test("outside fog haze never exceeds 1 and uncurve/bloom guard against NaN at night + fog", async () => {
    const { roomFragment } = await load("room-shader.js");
    const { SHRINK } = await load("pipeline-shaders.js");
    const sky = roomFragment({ surface: 4 });
    assert.ok(sky.includes("haze=mix(haze,.93,fogIn);haze=clamp(haze+(1.-haze)*"), "haze applies fog before remaining cover/rain/snow and clamps <= 1");
    assert.ok(sky.includes("y=max(vec3(0.),y);") && sky.includes("sqrt(max(vec3(0.),x*x+4.*.028*x))"), "uncurve guards negative inputs");
    assert.ok(sky.includes("outside=max(vec3(0.),outside);"), "outside clamps negative colour before untone");
    assert.ok(SHRINK.includes("clamp(T0(source,uv0+o*texel).rgb,vec3(0.),vec3(64.))"), "bloom downsample clamps HDR inputs");
    // Evaluate the exact fixed haze formula across all hours and weathers (including night + fog)
    const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    for (const hour of [0, 5.5, 12, 18.8, 21.5]) {
        for (const w of Object.values(M.WEATHER)) {
            const L = M.lightAt(hour, 336, w);
            for (const skyY of [0.44, 0.58, 0.72, 0.95]) {
                let haze = (1 - L.night * .7) * (.22 + .34 * (1 - smoothstep(.46, .72, skyY)));
                haze = haze + (.93 - haze) * w.fog;
                haze = Math.min(.96, Math.max(0, haze + (1 - haze) * (.18 * w.cover + .22 * w.rain + .25 * w.snow)));
                assert.ok(haze >= 0 && haze <= 1, `haze out of range: ${haze}`);
                const city = 1.25 * (1 - haze) + L.horizon[0] * .82 * haze;
                assert.ok(city >= 0 && Number.isFinite(M.untoneCurve(Math.min(city, .93))));
            }
        }
    }
});
test("a new hour is mixed over several pictures and shown only when whole", () => {
    const b = build();
    b.frame();
    const before = b.room.volume, serial = b.room.serial;
    b.state.hour = 18; b.room.mixedAt = -1e9;
    let frames = 0;
    pass(b, 700, () => { if (b.room.serial === serial) { frames++; assert.equal(b.room.volume, before); } });
    assert.ok(frames > 1 && frames < 25, String(frames));
});
test("what is seen glides while the sun moves: no picture jumps and none stands still", () => {
    const b = build();
    b.state.hour = 15; b.frame();
    const turns = []; let last = null, start = null, t = 0;
    pass(b, 4000, () => {
        b.state.hour = 15 + .6 * (t += 17) / 1000;
        const u = b.room.uniforms, d = u.keyDir.value.toArray();
        assert.ok(Math.abs(Math.hypot(...d) - 1) < 1e-6);
        if (last && t > 1500) turns.push(Math.acos(Math.min(1, d.reduce((n, v, i) => n + v * last[i], 0))));
        last = d; start ??= d;
        const L = b.room.seen; assert.ok(L.keyColor.every(Number.isFinite) && L.exposure > 0);
    });
    const mean = turns.reduce((x, y) => x + y) / turns.length;
    assert.ok(mean > 1e-4 && Math.max(...turns) < mean * 2.5, `${mean} ${Math.max(...turns)}`);
    assert.ok(turns.filter(v => v < mean * .2).length < turns.length * .2, "standing still");
});
test("from sun to moon the key light goes out instead of sweeping through the room", () => {
    const a = { keyDir: [1, 0, 0], keyColor: [2, 2, 2], exposure: 1 }, c = { keyDir: [-1, 0, 0], keyColor: [1, 1, 1], exposure: 3 };
    assert.deepEqual(ROOM.blend(a, c, .5), { keyDir: [-1, 0, 0], keyColor: [0, 0, 0], exposure: 2 });
    assert.equal(ROOM.blend(a, c, 1), c);
});
test("while a picture of the room is being made its light is not changed, and drawing for it leaves the screen's light alone", () => {
    const b = build();
    b.frame();
    const shown = b.room.seen;
    b.room.goal = { ...shown, exposure: 7 };
    b.room.aim(() => assert.equal(b.room.uniforms.exposure.value, 7));
    assert.equal(b.room.uniforms.exposure.value, shown.exposure);
});
test("sizes and hidden windows: no warming up again, no bare canvas, no still picture behind the room", () => {
    const t = fs.readFileSync(path.join(C, "kei-character.js"), "utf8"), css = fs.readFileSync(path.join(C, "../desktop/switch-animation.css"), "utf8");
    assert.ok(t.includes("Ve=!1,Oe=-1}if(!Ae&&") && !t.includes("W=null,Oe=-1"), "a new size is no new renderer");
    assert.ok(t.includes("(!document.hidden||b)&&s.owns()"), "hiding the window keeps the room");
    assert.ok(t.includes("we=null,I=0,Je()") && t.includes("we=null,I=0,q()&&Je()"), "a cleared canvas is painted in the same frame");
    assert.ok(t.includes('re(window,"resize",()=>{I=0,ve(),M()})') && t.includes("keiFit(k,Fe)"));
    assert.ok(/kei-room-live[^{]*#scene-background[^{]*\{ visibility: hidden/.test(css));
});
test("packed attributes keep their values", () => {
    const { packAttribute } = ROOM;
    const a = packAttribute(new T.N([0, .5, 1, .25, .75, .1], 3), 65535, 1);
    assert.deepEqual([a.itemSize, a.count, a.normalized, a.array.constructor.name], [4, 2, true, "Uint16Array"]);
    assert.ok(Math.abs(a.array[1] / 65535 - .5) < 1e-4 && Math.abs(a.array[4] / 65535 - .25) < 1e-4);
});
