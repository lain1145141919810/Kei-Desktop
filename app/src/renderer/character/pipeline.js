// The picture behind the room: an HDR target with depth, ambient occlusion, light in the air, bloom, depth of field and
// the tone curve. The room and Kei are drawn once into it. Any failure leaves the ordinary picture.
import { E as RenderTarget, F as Matrix4, K as Scene, U as Mesh, gb as DepthTexture, ha as Plane, ja as ShaderMaterial, x as Vector2, xa as Camera, z as Vector3, D as Vector4 } from "./character-code/chunk-73ZBWHD6.js";
import { AIR, COPY, GRADE, GROW, OCCLUSION, SHRINK, SMOOTH, STAGE, VERTEX } from "./pipeline-shaders.js";

const HALF = 1016, LINEAR = 1006, value = v => ({ value: v }), LEVELS = 5;

export class Pipeline {
    constructor(settings = () => globalThis.KeiFilm) {
        this.settings = settings;
        this.renderer = null;
        this.failed = this.ready = this.active = false;
        this.stats = { vram: 0 };
    }
    get wanted() { return !this.failed && this.settings()?.pipeline?.() === true; }

    #build(renderer) {
        this.dispose();
        this.renderer = renderer;
        this.geometry = new Plane(2, 2);
        this.camera = new Camera();
        this.lens = { depthMap: value(null), lens: value(new Vector4()), range: value(new Vector2()) };
        const pass = (fragmentShader, uniforms, depth) => {
            const own = depth ? { depthMap: this.lens.depthMap, range: this.lens.range, lens: value(new Vector4()) } : {};
            const material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms: { ...uniforms, ...own }, depthTest: false, depthWrite: false, toneMapped: false });
            const mesh = new Mesh(this.geometry, material), scene = new Scene();
            mesh.frustumCulled = false;
            scene.add(mesh);
            return { material, scene, uniforms: material.uniforms };
        };
        this.p = {
            occlusion: pass(OCCLUSION, { keyView: value(new Vector3()), slices: value(2), steps: value(4), radius: value(.5), contactOn: value(1) }, true),
            smooth: pass(SMOOTH, { source: value(null), direction: value(new Vector2()), sharp: value(40) }, true),
            air: pass(AIR, { cameraWorld: value(new Matrix4()), shadowMatrix: value(null), keiMatrix: value(null), shadowMap: value(null), keiMap: value(null), keyDir: value(new Vector3()), keyColor: value(new Vector3()),
                lampPoint: value(new Vector3()), lampColor: value(new Vector3()), ambientAir: value(new Vector3()), steps: value(16), density: value(.02), keiOn: value(0), hasShadow: value(0) }, true),
            copy: pass(COPY, { source: value(null) }),
            shrink: pass(SHRINK, { source: value(null), texel: value(new Vector2()), calm: value(0) }),
            grow: pass(GROW, { source: value(null), fine: value(null), texel: value(new Vector2()), keep: value(.6) }),
            grade: pass(GRADE, { source: value(null), occlusion: value(null), air: value(null), bloom: value(null), blurA: value(null), blurB: value(null), exposure: value(1), balance: value(new Vector3(1, 1, 1)), bloomOn: value(0), aoOn: value(0), airOn: value(0),
                focus: value(3), depthOn: value(0), seed: value(0), fade: value(1) }, true),
        };
        this.stagePass = this.#full();
        this.ready = false;
        this.compiling = null;
        this.key = "";
    }
    #target(w, h, options) { const t = new RenderTarget(Math.max(1, w), Math.max(1, h), { type: HALF, minFilter: LINEAR, magFilter: LINEAR, depthBuffer: false, ...options }); this.targets.push(t); this.renderer.initRenderTarget(t); return t; }
    #full(name) {
        // A pass that also writes depth.
        const value = v => ({ value: v });
        const u = { base: value(null), key: value(null), cachedDepth: value(null), cameraWorld: value(new Matrix4()), range2: value(new Vector2()), lens2: value(new Vector4()), resolution: value(1),
            keyDir: value(new Vector3()), skyHorizon: value(new Vector3()), balance: value(new Vector3()), keiOn: value(0), bodyOn: value(0), rain: value(0), snow: value(0), clock: value(0), exposure: value(1), flash: value(0),
            body: value(Array.from({ length: 15 }, () => new Vector4())), keiMap: value(null), keiMatrix: value(new Matrix4()), keiMirror: value(null), hasKeiMirror: value(0), baseBefore: value(null), keyBefore: value(null), share: value(1), skyNow: value(null), skyCover: value(null) };
        const material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: STAGE, uniforms: u, depthTest: true, depthWrite: true, depthFunc: 1, toneMapped: false });
        const mesh = new Mesh(this.geometry, material), scene = new Scene();
        mesh.frustumCulled = false;
        scene.add(mesh);
        return { material, scene, uniforms: u };
    }
    #resize(width, height, quality) {
        const key = [width, height, quality.samples].join();
        if (this.key === key) return;
        for (const t of this.targets ?? []) { t.depthTexture?.dispose(); t.dispose(); }
        this.targets = [];
        const half = [width + 1 >> 1, height + 1 >> 1];
        this.hdr = this.#target(width, height, { depthBuffer: true, samples: quality.samples, depthTexture: new DepthTexture(width, height) });
        this.ao = [this.#target(...half), this.#target(...half)];
        this.air = [this.#target(...half), this.#target(...half)];
        this.down = []; this.up = [];
        for (let i = 0, w = half[0], h = half[1]; i < LEVELS; i++, w = w + 1 >> 1, h = h + 1 >> 1) { this.down.push(this.#target(w, h)); if (i < LEVELS - 1) this.up.push(this.#target(w, h)); }
        // The still room in two parts (without the key light, and the key light alone): one being drawn, and the two
        // finished ones that the light glides between. 32 bits a pixel are enough (11/11/10 bit floats, no alpha).
        const PACKED = { type: 35899, format: 1022 };
        this.work = { base: this.#target(width, height, { ...PACKED, depthBuffer: true, samples: quality.samples, depthTexture: new DepthTexture(width, height) }), key: this.#target(width, height, { ...PACKED, depthBuffer: true, samples: quality.samples }) };
        const whole = () => ({ base: this.#target(width, height, PACKED), key: this.#target(width, height, PACKED) });
        // The sky moves: it is drawn for every picture, only where the room leaves it open (that part with soft edges).
        this.open = this.#target(width, height, { type: 1009, format: 1028, depthBuffer: true, samples: quality.samples });
        this.sky = this.#target(width, height, { depthBuffer: true });
        this.shown = whole(); this.before = whole(); this.stillKey = this.skyKey = null; this.tile = -1; this.whole = false;
        if (quality.reflect) this.keiMirror = this.#target(Math.round(width / 2), Math.round(height / 2), { depthBuffer: true, minFilter: 1008, generateMipmaps: true }); else this.keiMirror = null;
        Object.assign(this, { width, height, key });
        // 8 bytes a pixel for colour, 4 for depth, and the multisampled copies.
        this.stats.vram = this.targets.reduce((n, t) => n + t.width * t.height * ((t.texture.type === 35899 ? 4 : t.texture.format === 1028 ? 1 : 8) + (t.depthTexture || t.depthBuffer ? 4 : 0)) * (1 + (t.samples || 0)), 0);
    }
    #compile() {
        if (this.compiling) return;
        const { renderer, p } = this, jobs = [];
        renderer.setRenderTarget(this.hdr);
        jobs.push(renderer.compileAsync(this.stagePass.scene, this.camera));
        for (const name of Object.keys(p)) {
            renderer.setRenderTarget(name === "grade" ? null : name === "copy" ? this.shown.base : this.ao[0]);
            jobs.push(renderer.compileAsync(p[name].scene, this.camera));
        }
        renderer.setRenderTarget(null);
        const mine = this.compiling = Promise.all(jobs).then(() => { if (this.compiling === mine) this.ready = true; }, () => { if (this.compiling === mine) this.failed = true; });
    }

    // Before the room is drawn: returns the target it must be drawn into.
    begin(renderer, target, room = null) {
        this.active = false;
        this.settings()?.painted?.(performance.now());
        if (target || !this.wanted) return target;
        try {
            if (this.renderer !== renderer) this.#build(renderer);
            this.#resize(renderer.domElement.width, renderer.domElement.height, this.settings().quality());
            if (!this.ready) { this.#compile(); return target; }
            if (room && !room.on) return target;      // the former picture is already finished as it is drawn
            this.active = true;
            return this.hdr;
        } catch (error) { this.#fail(error); return target; }
        finally { renderer.setRenderTarget(this.active ? this.hdr : target); }
    }
    #fail(error) { this.failed = true; this.active = false; this.reason = String(error?.message ?? error).slice(0, 300); console.warn("picture pipeline disabled:", error); }
    #draw(pass, target) {
        const l = pass.uniforms.lens;
        if (l) { const t = target ?? this; l.value.set(this.tan[0], this.tan[1], 1 / t.width, 1 / t.height); }
        this.renderer.setRenderTarget(target);
        this.renderer.render(pass.scene, this.camera);
    }
    #soften(pair, sharp, rounds = 1) {
        const u = this.p.smooth.uniforms, [a, b] = pair;
        u.sharp.value = sharp;
        for (let i = 0; i < rounds; i++) {
            u.source.value = a.texture; u.direction.value.set(1 / a.width, 0); this.#draw(this.p.smooth, b);
            u.source.value = b.texture; u.direction.value.set(0, 1 / a.height); this.#draw(this.p.smooth, a);
        }
    }

    // A new picture of the room is being made, or is finished and waits for its turn.
    get busy() { return this.tile >= 0 || this.whole; }
    #keep(pair) {
        for (const name of ["base", "key"]) { this.p.copy.uniforms.source.value = this.work[name].texture; this.#draw(this.p.copy, pair[name]); }
    }

    // Draws the room from the cache and her into it. False when the ordinary way must be taken.
    cached(renderer, scene, camera, meshes, [kei, spot], room, night, lights) {
        if (!this.active || !room.on || !meshes.length) return false;
        const u = room.uniforms, view = [...camera.matrixWorld.elements, camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5], this.width, this.height, u.rain.value > .01 ? 1 : 0].map(v => +v.toFixed(5)).join();
        const glow = meshes.reduce((n, m) => n + (m.material.uniforms?.glow?.value ?? 0), 0);
        const autoClear = renderer.autoClear, background = scene.background, now = performance.now();
        const wet = u.rain.value > .01, live = m => (m.material.uniforms?.display && [1, 2].includes(m.material.uniforms.display.value)) || (wet && m.material.transparent);
        const dynamic = { keiOn: u.keiOn.value, bodyOn: u.bodyOn.value, hasKeiMirror: u.hasKeiMirror.value };
        const still = (pair, scissor, names = ["base", "key"]) => {
            // Everything that stands still, once without and once with only the key light.
            if (kei) kei.visible = false;
            if (spot) spot.visible = false;
            u.keiOn.value = u.bodyOn.value = u.hasKeiMirror.value = 0;
            for (const name of names) {
                const t = pair[name];
                t.scissorTest = Boolean(scissor);
                if (scissor) t.scissor.set(...scissor); else t.scissor.set(0, 0, this.width, this.height);
                u.part.value = { base: 1, key: 2, open: 3 }[name];
                const kept = [];
                if (wet && name !== "key") for (const m of meshes) if (m.material.transparent) { kept.push([m, m.visible]); m.visible = false; }
                if (name !== "base") for (const m of meshes) {
                    if (name === "key" && m.material.transparent) { kept.push([m, m.visible]); m.visible = false; }
                    else if (m.material.isMeshBasicMaterial) { kept.push([m.material, m.material.color.clone()]); m.material.color.setRGB(0, 0, 0); }
                }
                renderer.setRenderTarget(t);
                room.aim(() => renderer.render(scene, camera));
                for (const [o, v] of kept) { if (o.isMesh) o.visible = v; else o.color.copy(v); }
                t.scissorTest = false;
            }
            u.part.value = 0;
            Object.entries(dynamic).forEach(([k, v]) => { u[k].value = v; });
            if (kei) kei.visible = true;
            if (spot) spot.visible = true;
        };
        try {
            // Prints and keys carry their light in their colour.
            const print = meshes.find(m => m.material.isMeshBasicMaterial && !m.material.transparent)?.material.color, tint = print ? [print.r, print.g, print.b] : [];
            const light = [room.serial, ...tint.map(v => v.toFixed(3)), Math.round(night * 40), glow.toFixed(2), u.hasMirror.value, u.hasPane.value].join();
            // What does not come with the passing of minutes (a print that got its light, the windows begin to mirror) is not faded for long.
            const beside = [...tint, night, u.hasMirror.value, u.hasPane.value];
            if (this.stillKey !== view) {
                // Another view: there is nothing to glide from.
                still(this.work);
                still({ open: this.open }, null, ["open"]);
                this.#keep(this.shown);
                room.adopt(0);
                this.stillKey = view; this.stillLight = light; this.stillGlow = glow.toFixed(2); this.beside = beside; this.tile = -1; this.whole = false;
            } else {
                if (this.whole && room.share >= 1) {
                    [this.before, this.shown] = [this.shown, this.before];
                    this.#keep(this.shown);
                    room.adopt(this.quick ? Math.min(.35, room.pace) : room.pace);
                    this.stillLight = this.tileLight; this.whole = false;
                }
                if (this.tile < 0 && !this.whole && this.stillLight !== light && (room.waiting || !room.hasty || !room.job)) {
                    this.tile = 0; this.tileLight = light; this.tileTint = print?.clone();
                    // Furniture that lights up under the pointer should not keep anyone waiting.
                    const lit = glow.toFixed(2); this.quick = room.hasty || lit !== this.stillGlow || beside.length !== this.beside.length || beside.some((v, i) => Math.abs(v - this.beside[i]) > .02); this.stillGlow = lit; this.beside = beside;
                    if (this.quick) room.hurry();
                }
                // A piece of the next picture: one a frame while the light is on the move, otherwise smaller ones now and then.
                if (this.tile >= 0 && (this.quick || (this.turn = !this.turn))) {
                    const side = this.quick ? 2 : 4, strip = this.tile >> 1, x = strip % side, y = Math.floor(strip / side), w = Math.ceil(this.width / side), h = Math.ceil(this.height / side);
                    const now = print && this.tileTint ? print.clone() : null;
                    if (now) print.copy(this.tileTint);
                    still(this.work, [x * w, y * h, w, h], [this.tile & 1 ? "key" : "base"]);
                    if (now) print.copy(now);
                    if (++this.tile >= side * side * 2) { this.tile = -1; this.whole = true; }
                }
            }
            // The sky: clouds move about a pixel a second, so fifteen pictures of it a second are smooth.
            if (u.flash.value > .001 || this.skyKey !== view || room.share < 1 && room.hasty || !(now - this.skyAt < 62)) {
            this.skyKey = view; this.skyAt = now;
            u.part.value = 4; u.skyCover.value = this.open.texture;
            scene.background = null;
            this.#only(meshes, m => m.material.uniforms?.surface?.value === 4, () => { if (kei) kei.visible = false; if (spot) spot.visible = false; renderer.setRenderTarget(this.sky); renderer.render(scene, camera); if (kei) kei.visible = true; if (spot) spot.visible = true; });
            u.part.value = 0; u.skyCover.value = null;
            scene.background = background;
            }
            // Her own reflection in the floor.
            if (this.keiMirror && kei) {
                const cam = this.mirrorCam ??= new Camera(), e = camera.matrixWorld.elements, z = new Vector3(e[8], -e[9], e[10]), x = new Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
                cam.matrixAutoUpdate = false;
                cam.matrix.makeBasis(x, y, z).setPosition(e[12], -e[13], e[14]);
                cam.projectionMatrix.copy(camera.projectionMatrix); cam.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
                cam.updateMatrixWorld(true);
                scene.background = null;
                if (spot) spot.visible = false;
                const lines = [];
                kei.traverse?.(o => { if (o.visible && o.material?.isOutline) { lines.push(o); o.visible = false; } });
                try { this.#only(meshes, () => false, () => { renderer.setRenderTarget(this.keiMirror); renderer.render(scene, cam); }); } finally { for (const o of lines) o.visible = true; }
                if (spot) spot.visible = true;
                scene.background = background;
            }
            // The stage, then what moves on it.
            const s = this.stagePass.uniforms, e = camera.projectionMatrix.elements;
            for (const k of ["keyDir", "skyHorizon", "balance", "keiOn", "bodyOn", "rain", "snow", "clock", "exposure", "flash", "body", "keiMap", "keiMatrix"]) s[k] = u[k];
            s.hasKeiMirror.value = this.keiMirror ? 1 : 0; s.keiMirror.value = this.keiMirror?.texture ?? null;
            s.skyNow.value = this.sky.texture; s.skyCover.value = this.open.texture; s.base.value = this.shown.base.texture; s.key.value = this.shown.key.texture; s.cachedDepth.value = this.work.base.depthTexture;
            s.share.value = room.share; s.baseBefore.value = this.before.base.texture; s.keyBefore.value = this.before.key.texture;
            s.cameraWorld.value.copy(camera.matrixWorld); s.range2.value.set(camera.near, camera.far); s.lens2.value.set(1 / e[0], 1 / e[5], 1 / this.width, 1 / this.height); s.resolution.value = this.width / this.height;
            renderer.setRenderTarget(this.hdr);
            renderer.render(this.stagePass.scene, this.camera);
            renderer.autoClear = false;
            scene.background = null;
            if (spot) spot.visible = false;      // painted shade, lighter than a dark floor: her real shade is in the stage
            this.#only(meshes, live, () => { for (const m of meshes) if (live(m) && !m.material.transparent) { m.material.polygonOffset = true; m.material.polygonOffsetFactor = -1; m.material.polygonOffsetUnits = -4; } renderer.render(scene, camera); });
            return true;
        } catch (error) { this.#fail(error); return false; }
        finally {
            renderer.autoClear = autoClear;
            u.skyCover.value = null;
            scene.background = background;
            u.part.value = 0;
            Object.entries(dynamic).forEach(([k, v]) => { u[k].value = v; });
            if (kei) kei.visible = true;
            if (spot) spot.visible = true;
        }
    }
    #only(meshes, show, draw) {
        const seen = meshes.map(m => m.visible);
        meshes.forEach(m => { m.visible = m.visible && show(m); });
        try { draw(); } finally { meshes.forEach((m, i) => { m.visible = seen[i]; }); }
    }

    // After it: finishes the picture on the canvas.
    end(renderer, camera, room, { cover = 0, focus = 3, close = false } = {}) {
        if (!this.active) return;
        this.active = false;
        const q = this.settings().quality(), { p } = this, fade = 1 - Math.min(1, cover * 1.5);
        try {
            const e = camera.projectionMatrix.elements;
            this.tan = [1 / e[0], 1 / e[5]];
            this.lens.depthMap.value = this.hdr.depthTexture;
            this.lens.range.value.set(camera.near, camera.far);
            const g = p.grade.uniforms, shared = room.uniforms;
            const ao = fade > 0 ? q.ao : 0;
            if (ao) {
                const u = p.occlusion.uniforms;
                u.slices.value = q.ao > 2 ? 3 : q.ao > 1 ? 2 : 1; u.steps.value = q.ao > 2 ? 7 : q.ao > 1 ? 5 : 4;
                u.radius.value = .55;
                u.keyView.value.copy(shared.keyDir.value).transformDirection(camera.matrixWorldInverse);
                u.contactOn.value = Math.max(...shared.keyColor.value.toArray()) > .05 ? 1 : 0;
                this.#draw(p.occlusion, this.ao[0]);
                this.#soften(this.ao, 60, 2);
            }
            const airy = fade > 0 && q.air > 0;
            if (airy) {
                const u = p.air.uniforms;
                u.cameraWorld.value.copy(camera.matrixWorld);
                for (const k of ["keyDir", "keyColor", "lampColor"]) u[k].value = shared[k].value;
                u.shadowMatrix.value = room.sunMatrix ?? shared.shadowMatrix.value;
                u.shadowMap.value = room.sunMap ?? null; u.hasShadow.value = room.sunMap ? 1 : 0;
                u.keiMap.value = shared.keiMap.value; u.keiMatrix.value = shared.keiMatrix.value; u.keiOn.value = shared.keiOn.value;
                u.lampPoint.value.copy(room.lampPoint);
                u.ambientAir.value.copy(shared.skyLight.value).multiplyScalar(.005 + .085 * shared.fogIn.value);
                u.steps.value = q.air > 1 ? 28 : 16;
                u.density.value = .011 + .035 * shared.fogIn.value;
                this.#draw(p.air, this.air[0]);
                this.#soften(this.air, 12, 2);
            }
            const glow = this.settings().glow(), depth = q.depth && fade > 0 ? (close ? .8 : .12) : 0;
            if (glow > 0 || depth) {
                const s = p.shrink.uniforms;
                this.down.forEach((t, i) => {
                    const from = i ? this.down[i - 1] : this.hdr;
                    s.source.value = from.texture; s.texel.value.set(1 / from.width, 1 / from.height); s.calm.value = i ? 0 : 1;   // small sparks must not flicker
                    this.#draw(p.shrink, t);
                });
                const u = p.grow.uniforms;
                for (let i = LEVELS - 2; i >= 0; i--) {
                    const from = i === LEVELS - 2 ? this.down[LEVELS - 1] : this.up[i + 1];
                    u.source.value = from.texture; u.fine.value = this.down[i].texture; u.texel.value.set(1 / from.width, 1 / from.height); u.keep.value = .62;
                    this.#draw(p.grow, this.up[i]);
                }
            }
            g.source.value = this.hdr.texture; g.occlusion.value = this.ao[0].texture; g.air.value = this.air[0].texture; g.bloom.value = this.up[0].texture; g.blurA.value = this.down[0].texture; g.blurB.value = this.down[1].texture;
            g.exposure.value = shared.exposure.value; g.balance.value.copy(shared.balance.value); g.bloomOn.value = glow * .16; g.aoOn.value = ao ? .85 : 0; g.airOn.value = airy ? 1 : 0;
            g.focus.value = focus; g.depthOn.value = depth; g.fade.value = fade;
            g.seed.value = Math.floor(performance.now() / 83) % 64 / 64;
            this.#draw(p.grade, null);
        } catch (error) { this.#fail(error); }
        finally { renderer.setRenderTarget(null); }
    }

    dispose() {
        for (const t of this.targets ?? []) { t.depthTexture?.dispose(); t.dispose(); }
        for (const p of [...Object.values(this.p ?? {}), this.stagePass]) p?.material.dispose();
        this.geometry?.dispose();
        this.renderer = this.compiling = this.p = null;
        this.targets = [];
        this.ready = this.active = false;
        this.key = "";
    }
}
export const pipeline = new Pipeline();
globalThis.KeiPipeline = pipeline;
