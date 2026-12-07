// Light of the room: the baked sources mixed for the hour, the shadow of the sun, the mirror of the floor, and the
// lights that fall on the character. Everything but the mixing of the hour is done only when something changed.
import { C as Texture, E as RenderTarget, F as Matrix4, J as Color, eb as Texture3D, fb as DepthMaterial, gb as DepthTexture, ja as ShaderMaterial, x as Vector2, xa as Camera, z as Vector3, D as Vector4 } from "./character-code/chunk-73ZBWHD6.js";
import { COEFFS, GRID, PROBES, CLEAR, adapt, characterLight, combine, decodeVolume, lightAt, lightning, sampleVolume, weights } from "./light-model.js";
import { pipeline } from "./pipeline.js";
import { FINISH, GLASS_FRAGMENT, GLASS_VERTEX, ROOM_VERTEX, roomFragment, SHADOW_FRAGMENT, SHADOW_VERTEX } from "./room-shader.js";

const HALF = 1016, RGBA = 1023, RED = 1028, LINEAR = 1006, NEAREST = 1003, MIPS = 1008, REPEAT = 1000, SRGB = "srgb", DOUBLE = 2;
// Laminate surfaces that are oak: desk, rear counter, sofa legs, the low shelf. Boxes and covers keep their paper.
const OAK = new Set(["e5dfcf", "d8cdb9", "bca78c", "c5b69c", "b9b099", "d5c6ae"]);
const value = v => ({ value: v });
// What the light of an hour sets in the shaders (beside the volume, which is a texture).
const VECTORS = ["keyDir", "keyColor", "skyLight", "skyZenith", "skyHorizon", "skyHaze", "sunDisc", "lampColor", "ceilingColor", "monitorColor", "balance", "family"];
const NUMBERS = ["stars", "moon", "exposure", "cover", "rain", "snow", "fogIn", "shafts"];
const between = (a, b, t) => a + (b - a) * t;
// One light on its way to another. Directions turn; far apart (sun to moon) the key light goes out and comes back instead.
export function blend(a, b, t) {
    if (t <= 0) return a;
    if (t >= 1) return b;
    const out = {};
    for (const k of Object.keys(b)) out[k] = Array.isArray(b[k]) ? b[k].map((v, i) => between(a[k][i], v, t)) : typeof b[k] === "number" ? between(a[k], b[k], t) : b[k];
    const dot = a.keyDir.reduce((n, v, i) => n + v * b.keyDir[i], 0);
    if (dot < .5) { out.keyDir = t < .5 ? a.keyDir : b.keyDir; const k = Math.abs(1 - 2 * t); out.keyColor = (t < .5 ? a.keyColor : b.keyColor).map(v => v * k); }
    else { const l = Math.hypot(...out.keyDir) || 1; out.keyDir = out.keyDir.map(v => v / l); }
    return out;
}

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function toHalf(x) {
    f32[0] = x;
    const b = u32[0], s = b >> 16 & 0x8000, e = (b >> 23 & 255) - 112;
    if (e <= 0) return e < -10 ? s : s | ((b & 0x7fffff | 0x800000) >> 14 - e);
    return e >= 31 ? s | 0x7bff : s | e << 10 | b >> 13 & 0x3ff;
}
// Stores an attribute of the room in one or two bytes a number (values 0…range); three numbers are padded to four.
export function packAttribute(attribute, steps, range) {
    const { array, itemSize, count } = attribute, wide = itemSize === 3 ? 4 : itemSize, out = new (steps > 255 ? Uint16Array : Uint8Array)(count * wide);
    for (let i = 0; i < count; i++) for (let k = 0; k < itemSize; k++) out[i * wide + k] = Math.max(0, Math.min(steps, Math.round(array[i * itemSize + k] / range * steps)));
    return Object.assign(attribute, { array: out, itemSize: wide, normalized: true });
}
// View and projection of the key light over the whole room.
export function shadowCamera(d) {
    const z = new Vector3(d[0], d[1], d[2]).normalize(), x = new Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], v = new Vector3();
    for (const px of [-4.2, 4.9]) for (const py of [-.1, 3.5]) for (const pz of [-8.8, 1.8])
        [x, y, z].forEach((axis, k) => { const t = v.set(px, py, pz).dot(axis); lo[k] = Math.min(lo[k], t); hi[k] = Math.max(hi[k], t); });
    const world = new Matrix4().makeBasis(x, y, z).setPosition(z.clone().multiplyScalar(hi[2] + .5));
    const w = hi[0] - lo[0], t = hi[1] - lo[1], depth = hi[2] - lo[2] + 1;
    const projection = new Matrix4().set(2 / w, 0, 0, -(hi[0] + lo[0]) / w, 0, 2 / t, 0, -(hi[1] + lo[1]) / t, 0, 0, -2 / depth, -1, 0, 0, 0, 1);
    return { world, projection, matrix: projection.clone().multiply(world.clone().invert()) };
}

export class RoomLight {
    constructor(settings = () => globalThis.KeiFilm) {
        this.settings = settings;
        this.ready = this.failed = false;
        this.materials = [];
        this.warmed = {};        // the programs that are built: "hdr" and "plain"
        this.state = "wait";     // wait, building, on, failed (shown in the settings)
        this.serial = 0;
        this.uniforms = {
            volR: value(null), volG: value(null), volB: value(null), volTurn: value(new Vector3(1, 1, 1)), shadowMap: value(null), shadowMatrix: value(new Matrix4()), shadowTexel: value(1 / 1536),
            keyDir: value(new Vector3(0, 1, 0)), keyColor: value(new Vector3()), skyLight: value(new Vector3()), skyZenith: value(new Vector3()), skyHorizon: value(new Vector3()),
            skyHaze: value(new Vector3()), sunDisc: value(new Vector3()), lampColor: value(new Vector3()), ceilingColor: value(new Vector3()), monitorColor: value(new Vector3()),
            stars: value(0), moon: value(0), shafts: value(0), exposure: value(1), clock: value(0), mirrored: value(0), hasMirror: value(0), viewSize: value(new Vector2(1, 1)),
            reflection: value(null), skyMask: value(null), grains: value(null), skyCover: value(null), keiAt: value(new Vector3()),
            hdr: value(0), keiOn: value(0), keiMatrix: value(new Matrix4()), keiMap: value(null), cover: value(0), rain: value(0), snow: value(0), fogIn: value(0), flash: value(0), pane: value(null), balance: value(new Vector3(1, 1, 1)), family: value(new Vector4(1, 0, 0, 0)), floorLight: value(null), keiMirror: value(null), hasKeiMirror: value(0), part: value(0), bodyOn: value(0), body: value(Array.from({ length: 15 }, () => new Vector4(0, -9, 0, .01))), hasPane: value(0), night: value(0), on: value(1),
        };
        const u = this.uniforms;
        // What Kei's own materials need to stand in the same shadows.
        this.skin = { keiRoomOn: value(0), keiRoomMap: value(null), keiRoomMatrix: value(new Matrix4()), keiSelfOn: u.keiOn, keiSelfMap: u.keiMap, keiSelfMatrix: u.keiMatrix, keiEye: value(new Matrix4()), keiToLight: u.keyDir, keiGiOn: value(0), keiGain: value(1), keiVolR: u.volR, keiVolG: u.volG, keiVolB: u.volB,
            keiAir: value(new Vector3(1, 1, 1)), keiTurn: value(new Vector3(1, 1, 1)), keiLevel: value(1), keiLead: value(new Vector3(0, 0, 1)), keiBack: value(new Vector3()), keiBackFrom: value(new Vector3(0, 0, -1)), keiSun: value(new Vector3()), keiHead: value(new Vector3(0, 1.3, 0)), keiFace: value(new Vector3(0, 0, 1)), keiGlow: value(1) };
        // The light moves in steps (a volume and a picture of the room take time to make); what is seen glides between them.
        // from → to is on the screen, share of the way; goal is the light the next picture is made with.
        this.from = this.to = this.goal = null;
        this.share = 1; this.span = 1; this.waiting = false; this.hastyUntil = -1; this.cycle = 300;
        this.lampPoint = new Vector3(-.166, 1.046, -5.206);
    }
    // Adds the shadow inputs to a character material before its first picture.
    dressSkin(material) {
        const n = material.name ?? "";
        // 0 cloth, 1 skin, 2 face, 3 hair, 4 eyes, brows and mouth, 5 halo
        const kind = /光环|光輪|halo/i.test(n) ? 5 : /眼|睫|眉|口|舌|eye|brow|lash|mouth|tongue|teeth/i.test(n) ? 4 : /^tf$|hair|髪|头发/i.test(n) ? 3 : /head|face|顔|脸/i.test(n) ? 2 : /body|skin|肌|皮/i.test(n) ? 1 : 0;
        Object.assign(material.uniforms, this.skin, { keiKind: value(kind) });
        return kind;
    }
    // The character is drawn in the toon look (thin lines included) while the HDR picture is on.
    get drawnLook() { return this.skin.keiGiOn.value > .5; }
    quality() { return this.settings()?.quality?.() ?? { shadow: 1536, kei: 0, mirror: .5, pane: false, fine: true }; }
    weather() { return this.settings()?.weather?.() ?? CLEAR; }

    get wanted() { return this.ready && !this.failed && this.settings()?.light?.() !== false; }
    // Its own light is wanted and still on the way.
    get pending() { return this.wanted && !this.on; }
    get mode() { return pipeline.wanted ? "hdr" : "plain"; }
    // The former picture stands in until the programs of the new one are built.
    get on() { return this.wanted && Boolean(this.warmed[this.mode]); }
    hour() { return this.settings()?.hour?.() ?? 12; }
    day() { const now = new Date(); return Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5); }
    // Is it dark outside? Null leaves the decision to the colour theme.
    night() { return !this.failed && this.settings()?.light?.() !== false ? lightAt(this.hour(), this.day()).night : null; }
    dark() { const n = this.night(); return n === null ? null : n > .5; }

    load() { return this.loading ??= this.#load().catch(error => { this.failed = true; this.reason = `光のデータを読めません（${error?.message ?? error}）`; this.#tell("failed"); console.warn("room light unavailable:", error); }); }
    #tell(state) { this.state = state; document.dispatchEvent(new Event("kei:light-state")); }
    async #load() {
        const reply = await window.kei?.characterAssets?.read("officeLight");
        if (!reply?.ok) throw new Error("officeLight");
        const unpack = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
        const picture = name => new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image); image.onerror = () => reject(new Error(name));
            image.src = new URL(`../../../assets/${name}.png`, document.baseURI).href;
        });
        const detail = await window.kei.characterAssets.read("officeDetail");
        if (!detail?.ok) throw new Error("officeDetail");
        const [raw, spots, mask, floor] = await Promise.all([unpack(reply.value), unpack(detail.value), picture("office-sky-mask"), picture("office-floor-light")]);
        this.detail = spots;
        this.prepare(decodeVolume(raw), mask, floor);
    }
    prepare(bases, mask, floor = null) {
        this.bases = bases;
        this.volume = new Float32Array(PROBES * COEFFS);
        this.textures = [0, 1, 2].map(() => {
            const t = new Texture3D(new Uint16Array(PROBES * 4), ...GRID.size);
            Object.assign(t, { type: HALF, format: RGBA, minFilter: LINEAR, magFilter: LINEAR, unpackAlignment: 1 });
            return t;
        });
        ["volR", "volG", "volB"].forEach((name, i) => { this.uniforms[name].value = this.textures[i]; });
        const m = new Texture(mask);
        m.wrapS = REPEAT;
        m.needsUpdate = true;
        this.uniforms.skyMask.value = m;
        if (floor) { const t = new Texture(floor); t.needsUpdate = true; this.uniforms.floorLight.value = t; }
        // The vertices of the room carry how much of each kind of light they really get, compared with the volume.
        this.volumeNext = new Float32Array(PROBES * COEFFS);
        // Noise for relief, wood and stone: cheaper than working it out in every pixel, and quick to build.
        const grain = new Uint8Array(64 ** 3);
        let seed = 20261201;
        for (let i = 0; i < grain.length; i++) { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x6d2b79f5 | 0; grain[i] = (seed ^ seed >>> 13) >>> 11 & 255; }
        const g = new Texture3D(grain, 64, 64, 64);
        Object.assign(g, { format: RED, minFilter: LINEAR, magFilter: LINEAR, wrapS: REPEAT, wrapT: REPEAT, wrapR: REPEAT, unpackAlignment: 1, needsUpdate: true });
        this.uniforms.grains.value = g;
        this.ready = true;
        document.body.classList.toggle("kei-light", this.on);
        document.dispatchEvent(new Event("kei:light"));
    }

    // ---- materials
    material(material, kind, effect, colour) {
        if (!this.ready || this.failed) return material;
        const finish = FINISH[kind] ?? {};
        Object.assign(material.uniforms, this.uniforms, { gloss: value(finish.gloss ?? 0), rough: value(finish.rough ?? .6) });
        const u = material.uniforms, what = { surface: u.surface.value, display: [1, 2].includes(u.display?.value) ? u.display.value : 0, cloth: finish.cloth ? 1 : 0, leaf: finish.leaf ? 1 : 0, wood: kind === "laminate" && OAK.has(colour) ? 1 : 0, shiny: finish.gloss ? 1 : 0 };
        // `night`, the exterior's share of the dark picture, stays the room's own value.
        material.uniforms.night = value(0);
        material.userData.floor = ["floor", "infill", "grout"].includes(kind);
        this.materials.push({ material, before: [material.vertexShader, material.fragmentShader], after: [ROOM_VERTEX, roomFragment(what)], effect });
        this.#wear(this.materials.at(-1));
        return material;
    }
    // Window panes. Without the new light they look as before.
    glass(plain) {
        if (!this.ready || this.failed) return plain;
        const own = { pigment: value(plain.color.clone()), glow: value(0), time: value(0) };
        const material = new ShaderMaterial({ vertexShader: GLASS_VERTEX, fragmentShader: GLASS_FRAGMENT, uniforms: { ...this.uniforms, ...own, night: value(0) }, transparent: true, depthWrite: false, side: DOUBLE, toneMapped: false });
        material.opacity = plain.opacity;
        plain.dispose();
        return material;
    }
    #wear(m, on = this.on) { [m.material.vertexShader, m.material.fragmentShader] = on ? m.after : m.before; m.material.needsUpdate = true; m.worn = on; }
    // Something was put into the room or taken out of it.
    changed() {
        for (const slot of [this.still, this.live]) if (slot?.dir) slot.dir = [NaN, NaN, NaN];
        this.mirrorKey = this.paneKey = undefined;
    }
    forget(material) { this.materials = this.materials.filter(m => m.material !== material); }
    #dress() {
        const on = this.on;
        if (this.worn === on) return;
        this.worn = on;
        this.uniforms.on.value = on ? 1 : 0;
        for (const m of this.materials) if (m.worn !== on) this.#wear(m);
        document.body.classList.toggle("kei-light", on);
        if (!on) { this.uniforms.hdr.value = this.uniforms.keiOn.value = this.skin.keiRoomOn.value = this.skin.keiGiOn.value = 0; globalThis.KeiSun = null; document.dispatchEvent(new Event("kei:light")); }
    }
    // A graphics driver that cannot build these programs gets the former ones back.
    fail(reason) {
        if (this.failed) return;
        this.failed = true;
        this.reason = String(reason?.message ?? reason).slice(0, 300);
        this.#tell("failed");
        console.warn("room light disabled:", reason);
        this.#dress();
    }

    // ---- building the programs behind the former picture
    // Called for every picture. A driver may take seconds for them; nothing waits for it, and after two minutes it is left.
    warm(renderer, scene, camera, target) {
        this.watch(renderer);
        if (!this.wanted || this.warmed[this.mode] || !this.materials.length) return;
        const mode = this.mode, now = performance.now();
        // The light of the hour is mixed meanwhile, a piece for every picture.
        if (this.serial === 0) this.update(now, false);
        if (!renderer.compile || !renderer.properties) { this.warmed[mode] = true; return; }
        if (this.building?.mode !== mode || this.building.renderer !== renderer) {
            const before = renderer.getRenderTarget(), programs = new Set();
            this.building = { mode, renderer, since: now, last: now, spent: 0, programs: [] };
            this.#tell("building");
            try {
                for (const m of this.materials) this.#wear(m, true);
                // Pictures in between are linear; without the pipeline the canvas itself needs its own version.
                for (const t of mode === "plain" ? [target, null] : [target]) {
                    renderer.setRenderTarget(t);
                    renderer.compile(scene, camera);
                    for (const { material } of this.materials) { const p = renderer.properties.get(material).currentProgram; if (p) programs.add(p); }
                }
                this.building.programs = [...programs];
                this.programs = programs.size;
            } catch (error) { this.fail(error); }
            finally { for (const m of this.materials) this.#wear(m, false); this.worn = false; renderer.setRenderTarget(before); }
            return;
        }
        const job = this.building;
        job.spent += Math.min(250, now - job.last); job.last = now;      // a window out of sight does not count
        if (job.spent > 120000) return this.fail("グラフィックドライバーの準備が2分で終わりませんでした");
        const next = job.programs[0];
        if (next) {
            if (!job.programs.every(p => p.isReady())) return;
            // Reading its inputs reports a program that could not be built, before anyone has seen it.
            next.getUniforms(); job.programs.shift();
            return;
        }
        if (mode === "hdr" && !pipeline.ready || this.serial === 0) return;
        this.building = null;
        this.warmed[mode] = true;
        this.warmTime = now - job.since;
        this.#tell("on");
    }
    // A new graphics context has none of them.
    watch(renderer) {
        if (this.builtFor && this.builtFor !== renderer) this.warmed = {};
        this.builtFor = renderer;
        if (!renderer.debug || this.watched?.has(renderer)) return;
        (this.watched ??= new WeakSet()).add(renderer);
        renderer.debug.onShaderError = (gl, program, vs, fs) => { this.fail(gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || gl.getProgramInfoLog(program) || "shader"); };
    }

    // ---- the light of the hour
    update(now, whole = true) {
        const hour = this.hour(), gap = Math.abs(((hour - (this.shownHour ?? hour) + 36) % 24) - 12), weather = this.weather(), air = Object.values(weather).map(v => v.toFixed(2)).join(), turned = this.serial > 0 && air !== this.shownAir;
        // On the move: a day passing by, another hour or other weather chosen. Pictures follow each other quickly then.
        if (this.serial > 0 && (gap > .02 || turned)) { this.hastyUntil = now + 700; this.settings()?.stir?.(); }
        if (this.job) {
            if (this.serial === 0 && whole) { while (this.job) this.#mix(); return true; }
            const until = performance.now() + 4;
            let done = false;
            do done = this.#mix(); while (this.job && this.job.next < this.job.shares.length + 3 && !done && now < this.hastyUntil && performance.now() < until);
            return done;
        }
        const due = this.serial === 0 || turned || gap > .004 ? now - (this.mixedAt ?? -1e9) > (now < this.hastyUntil ? 60 : 20000) : now - this.mixedAt > 60000;
        if (!due) return false;
        this.mixedAt = now;
        this.shownHour = hour;
        this.shownAir = air;
        const light = lightAt(hour, this.day(), weather);
        this.volumeNext.fill(0);
        this.job = { light, shares: weights(light), next: 0 };
        if (this.serial === 0 && whole) while (this.job) this.#mix();    // the very first light must be there at once
        return false;
    }
    // One light source a picture (more while it moves), so that a new hour never costs a visible frame.
    #mix() {
        const job = this.job, n = job.shares.length;
        if (job.next < n) {
            combine(this.bases, job.shares, this.volumeNext, job.next, job.next + 1);
            job.next++;
            return false;
        }
        if (job.next < n + 3) {
            const c = job.next++ - n, data = this.textures[c].image.data, v = this.volumeNext;
            for (let i = 0, at = c * 4; i < data.length; i += 4, at += COEFFS) { data[i] = toHalf(v[at]); data[i + 1] = toHalf(v[at + 1]); data[i + 2] = toHalf(v[at + 2]); data[i + 3] = toHalf(v[at + 3]); }
            return false;
        }
        if (this.waiting || this.held) return false;      // the picture of the last one is still being made
        this.job = null;
        [this.volume, this.volumeNext] = [this.volumeNext, this.volume];
        for (const t of this.textures) t.needsUpdate = true;
        const L = this.current = job.light, weather = L.weather, shares = job.shares;
        const eye = adapt(L, this.volume);
        L.exposure = eye.exposure;
        // Which kind of light the room lives on just now.
        this.power ??= Array.from({ length: n }, (_, b) => { let s = 0; for (let i = b * PROBES * COEFFS, e = i + PROBES * COEFFS; i < e; i += COEFFS) s += this.bases[i + 4]; return s / PROBES; });
        const part = b => this.power[b] * (.2126 * shares[b][0] + .7152 * shares[b][1] + .0722 * shares[b][2]);
        let suns = 0;
        for (let b = 1; b < 8; b++) suns += part(b);
        const kinds = [part(0) + part(11), suns, part(8), part(10) + part(9)], sum = kinds.reduce((a, b) => a + b, 0) || 1;
        const E = sampleVolume(this.volume, [-.7, 1.6, -7.2]);
        this.flatLight = [0, 4, 8].map(c => Math.max(.02, (E[c] + Math.abs(E[c + 3]) * .5) * .85));
        const flat = this.flatLight.map((v, c) => Math.max(.05, Math.min(.9, v * eye.balance[c] * L.exposure * .9)));
        this.goal = {
            keyDir: [...L.direction], keyColor: [...L.key], skyLight: [...L.sky], skyZenith: [...L.zenith], skyHorizon: [...L.horizon], skyHaze: [...L.haze], sunDisc: [...L.sunDisc],
            lampColor: [...L.lamp], ceilingColor: [...L.ceiling], monitorColor: [...L.monitors], balance: [...eye.balance], mean: [...eye.mean], family: kinds.map(k => k / sum), flat,
            stars: L.stars, moon: L.moon, exposure: L.exposure, cover: weather.cover, rain: weather.rain, snow: weather.snow, fogIn: weather.fog, shafts: this.quality().fine ? L.shafts : 0,
        };
        this.serial++;
        this.waiting = true;
        if (this.serial === 1) this.adopt(0); else this.#put(this.seen);
        const dark = L.night > .5;
        if (dark !== this.wasDark) { this.wasDark = dark; document.dispatchEvent(new Event("kei:light")); }
        return true;
    }
    get hasty() { return performance.now() < this.hastyUntil; }
    // The picture of the goal is whole: glide to it. `span` in seconds, 0 at once.
    adopt(span) {
        if (!this.goal) return;
        const now = performance.now();
        if (this.waiting && this.adoptedAt && this.hasty) this.cycle += (Math.max(100, Math.min(900, now - this.adoptedAt)) - this.cycle) * .5;
        this.adoptedAt = now;
        this.from = span > 0 ? this.seen ?? this.to : this.goal;
        this.to = this.goal;
        this.keiFrom = span > 0 ? this.kei : null;
        this.keiTo = this.keiGoal;
        this.share = span > 0 ? 0 : 1;
        this.span = span;
        this.waiting = false;
        this.#put(this.seen = blend(this.from, this.to, this.share));
    }
    // How long the next glide should take: as long as the picture after it, or slowly when only the minutes pass.
    get pace() { return this.hasty ? Math.max(.12, this.cycle * 1.1 / 1000) : 18; }
    hurry() { this.span = Math.min(this.span, .35); }
    glide(now) {
        const passed = Math.min(.1, Math.max(0, (now - (this.glidedAt ?? now)) / 1000));
        this.glidedAt = now;
        if (!this.to) return;
        if (this.share < 1) {
            this.share = Math.min(1, this.share + passed / (now < this.hastyUntil ? Math.min(this.span, Math.max(.35, this.cycle * 1.1 / 1000)) : this.span));
            this.#put(this.seen = blend(this.from, this.to, this.share));
        }
    }
    #put(light) {
        const u = this.uniforms;
        for (const k of VECTORS) u[k].value.fromArray(light[k]);
        for (const k of NUMBERS) u[k].value = light[k];
        // The volume is the goal's: turned back to the light that is drawn.
        u.volTurn.value.set(...light.mean.map((v, i) => v / Math.max(1e-5, this.goal.mean[i])));
    }
    // Draws something that belongs to the next picture, in its light.
    aim(draw) {
        if (!this.goal || this.goal === this.seen) return draw();
        this.#put(this.goal);
        try { return draw(); } finally { this.#put(this.seen); }
    }
    // Unlit prints and keys take the light of the desk.
    tint(color) {
        if (!this.on || !this.goal) return;
        const c = pipeline.wanted && pipeline.ready ? this.flatLight : this.seen?.flat ?? this.goal.flat;
        color.setRGB(...c);
        this.tinted = this.flatLight.map(v => v.toFixed(3)).join();
    }

    // ---- once per painted frame, before the room is drawn
    frame(renderer, scene, camera, meshes, life, lights, hidden, night, joints) {
        this.watch(renderer);
        this.#dress();
        if (!this.on || !meshes.length) return;
        const u = this.uniforms, now = performance.now();
        u.clock.value = now / 1000 % 5000;
        this.held = pipeline.active && pipeline.busy;      // a picture is being made of the present goal
        this.update(now);
        if (!pipeline.active && this.waiting && this.share >= 1) this.adopt(this.pace);
        this.glide(now);
        u.viewSize.value.set(renderer.domElement.width, renderer.domElement.height);
        u.keiAt.value.set(life.x, life.z, 1);
        u.hdr.value = pipeline.active ? 1 : 0;
        u.flash.value = lightning(this.current.weather?.storm ?? 0, now / 1000);
        this.skin.keiEye.value.copy(camera.matrixWorld);
        this.#body(joints);
        const before = renderer.getRenderTarget(), background = scene.background, shown = hidden.map(h => h?.visible);
        if (this.renderer !== renderer) { this.dispose(); this.renderer = renderer; }
        try {
            const [kei, spot] = hidden;
            if (spot) spot.visible = false;
            this.#self(renderer, scene, meshes, kei, life);
            if (kei) kei.visible = false;
            this.#shadows(renderer, scene, meshes);
            scene.background = background;
            // Of a light on its way one of these is drawn in a picture, so that no picture has to wait.
            this.aim(() => {
                const drawn = this.#mirror(renderer, scene, camera, meshes, night);
                scene.background = background;
                if (!drawn || !this.hasty) this.#panes(renderer, scene, camera, meshes, night);
            });
        } catch (error) {
            this.fail(error);
        } finally {
            hidden.forEach((h, i) => { if (h) h.visible = shown[i]; });
            scene.background = background;
            scene.overrideMaterial = null;
            renderer.setRenderTarget(before);
        }
        if (this.on) this.#light(lights, life, camera);
    }
    // Spheres along her limbs, for the shade she gives to floor, sofa and desk.
    #body(joints) {
        const u = this.uniforms, at = this.at ??= new Vector3(), b = u.body.value;
        u.bodyOn.value = joints?.[0] && joints?.[2] ? 1 : 0;
        if (!u.bodyOn.value) return;
        const r = [.155, .15, .125, .05, .042, .05, .042, .075, .05, .04, .075, .05, .04];
        r.forEach((radius, i) => { const j = joints[i] ?? joints[i === 9 ? 8 : i === 12 ? 11 : 0]; j.getWorldPosition(at); b[i].set(at.x, at.y, at.z, radius); if (i === 2) { this.skin.keiHead.value.copy(at); j.getWorldDirection(this.skin.keiFace.value); } });
        for (const [k, knee] of [[13, 7], [14, 10]]) b[k].set((b[0].x + b[knee].x) / 2, (b[0].y + b[knee].y) / 2, (b[0].z + b[knee].z) / 2, .09);
    }
    #without(meshes, skip, draw) {
        const seen = meshes.map(m => m.visible);
        meshes.forEach(m => { if (skip(m.material)) m.visible = false; });
        try { draw(); } finally { meshes.forEach((m, i) => { m.visible = seen[i]; }); }
    }
    // Two maps: one in the light of the picture being made, and one that follows the sun on the screen (Kei, the air, and
    // everything where the room is not kept).
    #shadows(renderer, scene, meshes) {
        const u = this.uniforms, size = this.quality().shadow, bright = l => Math.max(...l.keyColor) > .004;
        this.skin.keiRoomOn.value = 0;
        if (pipeline.active && bright(this.goal)) { u.shadowMap.value = null; this.#shadow(renderer, scene, meshes, this.still ??= {}, this.goal.keyDir, size); }
        if (bright(this.seen)) {
            const still = this.still, same = pipeline.active && still?.target && still.dir.every((v, i) => Math.abs(v - this.seen.keyDir[i]) < 1e-6);
            const live = this.live ??= {};
            if (!same) this.#shadow(renderer, scene, meshes, live, this.seen.keyDir, pipeline.active ? Math.min(2048, size) : size);
            const now = same ? still : live;
            this.sunMap = now.target.texture; this.sunMatrix = now.matrix;
            this.skin.keiRoomMap.value = this.sunMap; this.skin.keiRoomMatrix.value.copy(this.sunMatrix);
            this.skin.keiRoomOn.value = 1;
        } else this.sunMap = null;
        const room = pipeline.active ? this.still : this.live;
        if (room?.target) { u.shadowMap.value = room.target.texture; u.shadowMatrix.value.copy(room.matrix); u.shadowTexel.value = 1 / room.target.width; }
    }
    #shadow(renderer, scene, meshes, slot, d, size) {
        // Less than a millimetre across the room is not worth a drawing.
        if (slot.target?.width === size && slot.dir.every((v, i) => Math.abs(v - d[i]) < 1e-4)) return;
        if (slot.target?.width !== size) { slot.target?.dispose(); slot.target = new RenderTarget(size, size, { minFilter: NEAREST, magFilter: NEAREST }); }
        this.shadowMaterial ??= new ShaderMaterial({ vertexShader: SHADOW_VERTEX, fragmentShader: SHADOW_FRAGMENT, side: DOUBLE, toneMapped: false });
        const cam = this.shadowCam ??= new Camera(), s = shadowCamera(d);
        cam.matrixAutoUpdate = false;
        cam.matrix.copy(s.world);
        cam.projectionMatrix.copy(s.projection);
        cam.projectionMatrixInverse.copy(s.projection).invert();
        cam.updateMatrixWorld(true);
        scene.overrideMaterial = this.shadowMaterial;
        scene.background = this.white ??= new Color(1, 1, 1);
        this.#without(meshes, m => m.transparent || m.uniforms?.surface?.value === 4, () => { renderer.setRenderTarget(slot.target); renderer.render(scene, cam); });
        scene.overrideMaterial = null;
        slot.matrix = s.matrix;
        slot.dir = [...d];
    }
    // Kei's shadow, drawn anew for every picture: she is the only thing here that moves.
    #self(renderer, scene, meshes, kei, life) {
        const u = this.uniforms, size = this.quality().kei, d = this.seen.keyDir;
        if (!size || !kei || Math.max(...this.seen.keyColor) <= .03 || d[1] < .03) { u.keiOn.value = 0; return; }
        if (this.keiTarget?.width !== size) {
            this.keiTarget?.depthTexture.dispose(); this.keiTarget?.dispose();
            this.keiTarget = new RenderTarget(size, size, { minFilter: NEAREST, magFilter: NEAREST, depthTexture: new DepthTexture(size, size) });
        }
        this.keiMaterial ??= Object.assign(new DepthMaterial(), { side: DOUBLE, colorWrite: false });
        const cam = this.keiCam ??= new Camera(), z = new Vector3(...d).normalize(), x = new Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
        const at = new Vector3(life.x, life.seat > .5 ? .75 : .95, life.z), reach = 1.3, depth = 11;
        cam.matrixAutoUpdate = false;
        cam.matrix.makeBasis(x, y, z).setPosition(at.clone().addScaledVector(z, 2));
        cam.projectionMatrix.set(1 / reach, 0, 0, 0, 0, 1 / reach, 0, 0, 0, 0, -2 / depth, -1, 0, 0, 0, 1);
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
        cam.updateMatrixWorld(true);
        // Rings of light and the like throw no shadow.
        const bare = [];
        kei.traverse(o => { if (o.isMesh && o.visible && (o.material?.transparent || /光环|halo/i.test(o.material?.name ?? "") || o.material?.isOutline)) { bare.push(o); o.visible = false; } });
        scene.overrideMaterial = this.keiMaterial;
        scene.background = null;
        u.keiMap.value = null;
        try { this.#without(meshes, () => true, () => { renderer.setRenderTarget(this.keiTarget); renderer.render(scene, cam); }); }
        finally { for (const o of bare) o.visible = true; scene.overrideMaterial = null; }
        u.keiMap.value = this.keiTarget.depthTexture;
        u.keiMatrix.value.copy(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
        u.keiOn.value = 1;
    }
    // The room mirrored in the north windows, seen once it is dark outside.
    #panes(renderer, scene, camera, meshes, night) {
        const u = this.uniforms, { width, height } = renderer.domElement;
        if (!this.quality().pane || night < .25) { u.hasPane.value = 0; return; }
        const key = [...camera.matrixWorld.elements, width, height, this.serial].join();
        if (this.paneKey === key) return;
        const w = width >> 1, h = height >> 1;
        if (this.paneTarget?.width !== w || this.paneTarget.height !== h) { this.paneTarget?.dispose(); this.paneTarget = new RenderTarget(w, h, { type: HALF, minFilter: LINEAR, magFilter: LINEAR }); }
        const cam = this.paneCam ??= new Camera(), e = camera.matrixWorld.elements, Z = -8.6;
        const z = new Vector3(e[8], e[9], -e[10]), x = new Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
        cam.matrixAutoUpdate = false;
        cam.matrix.makeBasis(x, y, z).setPosition(e[12], e[13], 2 * Z - e[14]);
        cam.projectionMatrix.copy(camera.projectionMatrix);
        cam.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        cam.updateMatrixWorld(true);
        scene.background = this.dim ??= new Color(0, 0, 0);
        u.pane.value = null; u.hasPane.value = 0; u.mirrored.value = 2;
        // Seen from behind the windows: the outside and the window wall itself are out of the way.
        try { this.#without(meshes, m => m.transparent || m.uniforms?.surface?.value === 4, () => { renderer.setRenderTarget(this.paneTarget); renderer.render(scene, cam); }); }
        finally { u.mirrored.value = 0; }
        u.pane.value = this.paneTarget.texture;
        u.hasPane.value = 1;
        this.paneKey = key;
    }
    #mirror(renderer, scene, camera, meshes, night) {
        const u = this.uniforms, { width, height } = renderer.domElement;
        const share = this.quality().mirror;
        if (!share) { u.hasMirror.value = 0; return false; }
        const key = [...camera.matrixWorld.elements, camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5], width, height, this.serial, u.hdr.value, this.tinted, Math.round(night * 24)].join(), w = Math.max(1, Math.round(width * share)), h = Math.max(1, Math.round(height * share));
        const now = performance.now();
        // A moving sky is mirrored once a second (the kept room takes it with each new light).
        if (this.mirrorKey === key && (pipeline.active || now - this.mirroredAt < 1000)) return false;
        if (this.mirrorTarget?.width !== w || this.mirrorTarget.height !== h) {
            this.mirrorTarget?.dispose();
            this.mirrorTarget = new RenderTarget(w, h, { type: HALF, minFilter: MIPS, magFilter: LINEAR, generateMipmaps: true });
        }
        // The room seen from below the floor; a floor point then appears at the same x and the opposite y.
        const cam = this.mirrorCam ??= new Camera(), p = new Vector3().setFromMatrixPosition(camera.matrixWorld), e = camera.matrixWorld.elements;
        const z = new Vector3(e[8], -e[9], e[10]), x = new Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
        cam.matrixAutoUpdate = false;
        cam.matrix.makeBasis(x, y, z).setPosition(p.x, -p.y, p.z);
        cam.projectionMatrix.copy(camera.projectionMatrix);
        cam.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        cam.updateMatrixWorld(true);
        u.reflection.value = null; u.mirrored.value = 1; u.hasMirror.value = 0;
        try {
            this.#without(meshes, m => m.transparent || m.userData.floor, () => { renderer.setRenderTarget(this.mirrorTarget); renderer.render(scene, cam); });
        } finally { u.mirrored.value = 0; }
        u.reflection.value = this.mirrorTarget.texture;
        u.hasMirror.value = 1;
        this.mirrorKey = key;
        this.mirroredAt = now;
        return true;
    }
    #light(lights, life, camera) {
        if (!lights) return;
        const at = [life.x, 0, life.z], eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
        const k = [at[0].toFixed(2), at[2].toFixed(2), eye.x.toFixed(2), eye.z.toFixed(2), life.seat > .5, pipeline.active].join();
        const make = () => characterLight(this.current, this.volume, at, eye.toArray(), life.seat > .5, pipeline.active);
        // `current` and the volume are the goal's; the light on her glides with the room.
        if (k !== this.litKey) { this.litKey = k; this.keiFrom = null; this.keiGoal = this.keiTo = make(); this.keiSerial = this.serial; }
        if (this.keiSerial !== this.serial) { this.keiSerial = this.serial; this.keiGoal = make(); if (!this.waiting) this.keiTo = this.keiGoal; }
        const d = this.kei = this.keiFrom && this.share < 1 ? blend({ keyDir: [0, 1, 0], keyColor: [0, 0, 0], ...this.keiFrom }, { keyDir: [0, 1, 0], keyColor: [0, 0, 0], ...this.keiTo }, this.share) : this.keiTo, S = this.skin, now = this.seen;
        this.look = { rim: d.edge, shade: [1.12, 1.02, 1.18], toony: .8 };
        // The volume she reads is the goal's: turned back to the light on the screen.
        S.keiTurn.value.set(...d.soft.map((v, i) => v / Math.max(1e-4, this.keiGoal.soft[i])));
        S.keiAir.value.set(...d.air); S.keiLevel.value = d.drawn; S.keiLead.value.set(...d.lead); S.keiBack.value.set(...d.backlight); S.keiBackFrom.value.set(...d.rimFrom); S.keiSun.value.set(...now.keyColor); S.keiGlow.value = 1 / now.exposure;
        const K = this.kei, height = life.seat > .5 ? .9 : 1.1;
        const set = (light, color, from) => {
            light.intensity = 1;
            light.color.setRGB(...color);
            if (from) { light.target.position.set(at[0], height, at[2]); light.position.set(at[0] + from[0] * 8, height + from[1] * 8, at[2] + from[2] * 8); }
        };
        // Her surface reads the light of the room for itself: the screen on her face, the floor under her hair.
        const own = pipeline.active;
        this.skin.keiGiOn.value = own ? 1 : 0;
        this.skin.keiGain.value = K.gain;
        const none = [0, 0, 0];
        set(lights.ambient, own ? none : K.hemiUp);
        lights.ambient.groundColor.setRGB(...(own ? none : K.hemiDown));
        // With the shadow maps every part of her knows for itself whether the sun reaches it.
        set(lights.sun, this.skin.keiRoomOn.value ? K.sunFull : K.sun, now.keyDir);
        set(lights.bounce, own ? none : K.bounce, K.bounceFrom);
        set(lights.fill, own ? K.fill.map(v => v * .55) : K.fill, K.fillFrom);
        set(lights.rim, K.rim, K.rimFrom);
        lights.lamp.color.setRGB(1, .72, .44);
        lights.lamp.intensity = 1.05 * Math.min(1, now.lampColor[0] / 9);
        for (const l of [lights.sun, lights.bounce, lights.fill, lights.rim]) l.target.updateMatrixWorld();
        // Her own shadow on the floor: never longer than the floor it is drawn on.
        const f = now.keyDir, flat = Math.hypot(f[0], f[2]) || 1, rise = Math.max(f[1], flat * .42);
        globalThis.KeiSun = K.seen > .05 && Math.max(...now.keyColor) > .05 ? { d: [f[0], rise, f[2]], strength: this.uniforms.keiOn.value ? 0 : .45 + .9 * K.seen } : { d: [0, 1, 0], strength: .55 };
    }
    // What the character's materials take from the room; null restores them.
    characterLook() { return this.on ? this.look ?? null : null; }

    dispose() {
        for (const t of [this.still?.target, this.live?.target, this.mirrorTarget, this.paneTarget, this.keiTarget]) { t?.depthTexture?.dispose(); t?.dispose(); }
        this.shadowMaterial?.dispose(); this.keiMaterial?.dispose();
        this.still = this.live = this.sunMap = this.mirrorTarget = this.paneTarget = this.keiTarget = this.shadowMaterial = this.keiMaterial = this.mirrorKey = this.paneKey = undefined;
        this.uniforms.shadowMap.value = this.uniforms.reflection.value = this.uniforms.pane.value = this.uniforms.keiMap.value = this.skin.keiRoomMap.value = null;
        this.uniforms.hasPane.value = this.uniforms.keiOn.value = this.skin.keiRoomOn.value = 0;
        this.uniforms.hasMirror.value = 0;
        for (const t of this.textures ?? []) t.needsUpdate = true;
    }
}

export const room = new RoomLight();
globalThis.KeiRoomLight = room;
