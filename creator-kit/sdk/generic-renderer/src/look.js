// How the Universal Renderer draws (docs/sdk/RENDER.md). A "look" is data, so it can be tuned on screen, saved and shared:
//   base "standard" (PBR, environment light) or "toon"; exposure, environment, shadows, background;
//   sun { intensity, warmth, angle }, lamps { intensity }   — the scene's own lights, tuned (time of day still applies)
//   grade { contrast, saturation, warmth, vignette }, bloom { strength, threshold }, outline
//   passes: [{ post: GLSL, uniforms }]                    — creators' post-processing, chained in order
//   materials: [{ match, target, kind, ... }]              — creators' material overrides (tweak, toon, glsl)
// The picture is drawn to an HDR target, then: bloom → composite (tone mapping, grade, outline) → the creators' passes.
// Shaders are compiled by the GPU driver only; anything that fails to compile is left out and named, never a blank stage.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export const BUILT_IN = [
    { id: "universal.standard", title: "標準（PBR・影・環境光）", base: "standard" },
    { id: "universal.toon", title: "トゥーン（陰影2段・輪郭線）", base: "toon", outline: 1 },
    { id: "universal.film", title: "映画風（にじみ・周辺減光・暖色）", base: "standard", exposure: 1.05, bloom: { strength: 0.35, threshold: 0.85 }, grade: { contrast: 1.08, saturation: 0.92, warmth: 0.25, vignette: 0.35 } },
];
const MAX_POST = 24 * 1024;
const QUAD = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
const BRIGHT = `uniform sampler2D tColor; uniform float threshold; varying vec2 vUv;
void main(){ vec3 c = texture2D(tColor, vUv).rgb; float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(threshold, threshold + 0.5, l), 1.0); }`;
const BLUR = `uniform sampler2D tColor; uniform vec2 direction; varying vec2 vUv;
void main(){ vec3 s = texture2D(tColor, vUv).rgb * 0.227;
  s += (texture2D(tColor, vUv + direction * 1.385).rgb + texture2D(tColor, vUv - direction * 1.385).rgb) * 0.316;
  s += (texture2D(tColor, vUv + direction * 3.231).rgb + texture2D(tColor, vUv - direction * 3.231).rgb) * 0.070;
  gl_FragColor = vec4(s, 1.0); }`;
// HDR scene + bloom → ACES (or none for toon) → grade → outline from depth → sRGB.
const COMPOSITE = `uniform sampler2D tColor; uniform sampler2D tDepth; uniform sampler2D tBloom; uniform vec2 resolution;
uniform float exposure, bloom, contrast, saturation, warmth, vignette, outline, aces, cameraNear, cameraFar; varying vec2 vUv;
vec3 acesFit(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float z(vec2 o){ float d = texture2D(tDepth, vUv + o / resolution).r * 2.0 - 1.0; return 2.0 * cameraNear * cameraFar / (cameraFar + cameraNear - d * (cameraFar - cameraNear)); }
vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main(){
  vec3 c = texture2D(tColor, vUv).rgb + texture2D(tBloom, vUv).rgb * bloom;
  c *= exposure;
  c = aces > 0.5 ? acesFit(c) : clamp(c, 0.0, 1.0);
  c *= vec3(1.0 + 0.08 * warmth, 1.0, 1.0 - 0.10 * warmth);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, saturation);
  c = clamp((c - 0.5) * contrast + 0.5, 0.0, 1.0);
  if (outline > 0.0) { float h = z(vec2(0.0)); float e = (abs(z(vec2(1,0)) - z(vec2(-1,0))) + abs(z(vec2(0,1)) - z(vec2(0,-1)))) / h; c = mix(c, c * 0.15, smoothstep(0.04, 0.12, e) * outline); }
  vec2 v = vUv - 0.5; c *= 1.0 - vignette * smoothstep(0.25, 0.75, length(v) * 1.2);
  gl_FragColor = vec4(toSRGB(c), 1.0);
}`;
const COPY = "uniform sampler2D tColor; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tColor, vUv).rgb, 1.0); }";
// A creator's material shader gets these, plus its own uniforms. Static scene meshes only (no skinning).
const MATERIAL_VERTEX = `varying vec2 vUv; varying vec3 vNormal; varying vec3 vWorld;
void main(){ vUv = uv; vNormal = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const clamp = (v, a, b, d = a) => { if (v === null || v === undefined || v === "") return d; v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
// A look as the renderer uses it: every number within its range, unknown fields left out.
export function normalize(spec = {}) {
    const g = spec.grade ?? {}, b = spec.bloom ?? {}, sun = spec.sun ?? {}, lamps = spec.lamps ?? {};
    return {
        id: spec.id ?? null, title: spec.title ?? null, base: spec.base === "toon" ? "toon" : "standard",
        exposure: clamp(spec.exposure, 0.1, 4, 1), environment: spec.environment === undefined || spec.environment === null ? null : clamp(spec.environment, 0, 3, 0.6),
        shadows: spec.shadows !== false, background: /^#[0-9a-fA-F]{6}$/.test(spec.background ?? "") ? spec.background : null,
        sun: { intensity: clamp(sun.intensity, 0, 4, 1), warmth: clamp(sun.warmth, -1, 1, 0), angle: clamp(sun.angle, -180, 180, 0) },
        lamps: { intensity: clamp(lamps.intensity, 0, 4, 1) },
        grade: { contrast: clamp(g.contrast, 0.5, 1.8, 1), saturation: clamp(g.saturation, 0, 2, 1), warmth: clamp(g.warmth, -1, 1, 0), vignette: clamp(g.vignette, 0, 1, 0) },
        bloom: { strength: clamp(b.strength, 0, 2, 0), threshold: clamp(b.threshold, 0, 4, 1) },
        outline: clamp(spec.outline, 0, 2, 0),
        passes: (Array.isArray(spec.passes) ? spec.passes : spec.post ? [{ post: spec.post, uniforms: spec.uniforms }] : []).filter(p => typeof p?.post === "string" && p.post.length <= MAX_POST).slice(0, 6),
        materials: (Array.isArray(spec.materials) ? spec.materials : []).slice(0, 16),
    };
}

export function createLook(renderer, world, camera, hooks = {}) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const custom = new Map();
    let spec = normalize(BUILT_IN[0]), scene = null, character = null, size = [1, 1], warnings = [], day = { d: 1, warm: 0 }, time = 0;
    let baseBg = new THREE.Color("#1b2230"), baseEnv = 0.6;
    const originals = new Map();     // mesh -> material, so every override can be undone
    const gradient = (() => { const t = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 255, 255, 255, 255]), 2, 1); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; })();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    const quadScene = new THREE.Scene(); quadScene.add(quad);
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: QUAD, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
    const bright = pass(BRIGHT, { tColor: { value: null }, threshold: { value: 1 } });
    const blur = pass(BLUR, { tColor: { value: null }, direction: { value: new THREE.Vector2() } });
    const composite = pass(COMPOSITE, Object.fromEntries(["tColor", "tDepth", "tBloom", "resolution", "exposure", "bloom", "contrast", "saturation", "warmth", "vignette", "outline", "aces", "cameraNear", "cameraFar"].map(k => [k, { value: null }])));
    const copy = pass(COPY, { tColor: { value: null } });
    let hdr = null, ldr = [], half = [], passes = [];
    const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true;

    function targets() {
        for (const t of [hdr, ...ldr, ...half]) t?.dispose();
        hdr = new THREE.WebGLRenderTarget(size[0], size[1], { type: THREE.HalfFloatType, samples: 4 });
        hdr.depthTexture = new THREE.DepthTexture(size[0], size[1]);
        ldr = [0, 1].map(() => new THREE.WebGLRenderTarget(size[0], size[1]));
        const hw = Math.max(1, size[0] >> 1), hh = Math.max(1, size[1] >> 1);
        half = [0, 1].map(() => new THREE.WebGLRenderTarget(hw, hh, { type: THREE.HalfFloatType }));
    }
    function draw(material, input, target) {
        quad.material = material;
        if (input) material.uniforms.tColor.value = input;
        renderer.setRenderTarget(target);
        renderer.render(quadScene, quadCamera);
    }
    // Compiles one shader with the real renderer; a broken one is reported and left out.
    function compiles(material, what) {
        quad.material = material;
        const gl = renderer.getContext();
        let ok = true;
        const before = renderer.debug.onShaderError;
        renderer.debug.onShaderError = (glc, program, vs, fs) => { ok = false; warnings.push(`${what}: ${(gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || "shader error").slice(0, 300)}`); };
        // three.js checks a program when it is first used: draw once into a 1×1 target so a broken shader shows now.
        const probe = new THREE.WebGLRenderTarget(1, 1), before2 = renderer.getRenderTarget();
        try { renderer.setRenderTarget(probe); renderer.render(quadScene, quadCamera); } catch (e) { ok = false; warnings.push(`${what}: ${String(e.message).slice(0, 300)}`); }
        renderer.setRenderTarget(before2);
        probe.dispose();
        renderer.debug.onShaderError = before;
        return ok;
    }

    // ---- materials: the base (standard or toon), then the look's overrides, in order
    function each(target, fn) {
        const roots = target === "character" ? [character?.scene] : target === "all" ? [scene?.root, character?.scene] : [scene?.root];
        for (const r of roots) r?.traverse(o => { if (o.isMesh && !o.userData.keiScreen) fn(o); });
    }
    function restore() { for (const [mesh, m] of originals) { if (mesh.material !== m) mesh.material.dispose?.(); mesh.material = m; } originals.clear(); }
    function replace(mesh, next) { if (!originals.has(mesh)) originals.set(mesh, mesh.material); else if (mesh.material !== originals.get(mesh)) mesh.material.dispose?.(); mesh.material = next; }
    function toonOf(m) {
        return new THREE.MeshToonMaterial({ color: m.color ?? new THREE.Color(1, 1, 1), map: m.map ?? null, gradientMap: gradient, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest,
            side: m.side, emissive: m.emissive ?? new THREE.Color(0), emissiveMap: m.emissiveMap ?? null, emissiveIntensity: m.emissiveIntensity ?? 1 });
    }
    function materials() {
        restore();
        if (spec.base === "toon") each("scene", mesh => { const m = mesh.material; if (!Array.isArray(m) && !m.isShaderMaterial && !m.isMeshBasicMaterial) replace(mesh, toonOf(m)); });
        for (const [i, o] of spec.materials.entries()) {
            let match;
            try { match = new RegExp(String(o.match ?? ".*").slice(0, 100), "i"); } catch { warnings.push(`材料 ${i + 1}: match が正しくありません`); continue; }
            const target = ["scene", "character", "all"].includes(o.target) ? o.target : "scene";
            let shader = null;
            if (o.kind === "glsl") {
                if (target !== "scene" || typeof o.fragment !== "string" || o.fragment.length > MAX_POST) { warnings.push(`材料 ${i + 1}: GLSL は部屋のメッシュだけ（キャラクター不可）`); continue; }
                shader = new THREE.ShaderMaterial({ vertexShader: typeof o.vertex === "string" && o.vertex.length <= MAX_POST ? o.vertex : MATERIAL_VERTEX, fragmentShader: o.fragment,
                    uniforms: { map: { value: null }, color: { value: new THREE.Color(1, 1, 1) }, time: { value: 0 }, sunDirection: { value: new THREE.Vector3(0.3, 1, 0.2).normalize() }, ...uniformsOf(o.uniforms) } });
                quad.material = shader;
                if (!compiles(shader, `材料 ${i + 1}`)) { shader.dispose(); continue; }
                shader.userData.keiMaterialShader = true;
            }
            each(target, mesh => {
                const m = mesh.material;
                if (Array.isArray(m) || !(match.test(mesh.name) || match.test(m.name ?? ""))) return;
                if (o.kind === "toon") return replace(mesh, toonOf(originals.get(mesh) ?? m));
                if (o.kind === "glsl") { const s = shader.clone(); s.uniforms.map.value = (originals.get(mesh) ?? m).map ?? null; s.uniforms.color.value = ((originals.get(mesh) ?? m).color ?? new THREE.Color(1, 1, 1)).clone(); return replace(mesh, s); }
                const n = m.clone();      // tweak
                if (n.roughness !== undefined && Number.isFinite(o.roughness)) n.roughness = clamp(o.roughness, 0, 1);
                if (n.metalness !== undefined && Number.isFinite(o.metalness)) n.metalness = clamp(o.metalness, 0, 1);
                if (n.color && /^#[0-9a-fA-F]{6}$/.test(o.tint ?? "")) n.color.multiply(new THREE.Color(o.tint));
                if (n.emissive && Number.isFinite(o.emissive)) n.emissiveIntensity = clamp(o.emissive, 0, 20);
                if (Number.isFinite(o.opacity)) { n.transparent = o.opacity < 1; n.opacity = clamp(o.opacity, 0, 1); }
                replace(mesh, n);
            });
        }
    }
    function uniformsOf(u = {}) {
        const out = {};
        for (const [k, v] of Object.entries(u && typeof u === "object" ? u : {})) if (/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/.test(k) && (typeof v === "number" || (Array.isArray(v) && v.length >= 2 && v.length <= 4 && v.every(Number.isFinite))))
            out[k] = { value: typeof v === "number" ? v : new THREE[`Vector${v.length}`](...v) };
        return out;
    }

    function set(input) {
        if (typeof input === "string") input = input.replace(/^generic\./, "universal.");
        const raw = typeof input === "string" ? (BUILT_IN.find(l => l.id === input) ?? custom.get(input)) : input;
        if (!raw) return { ok: false, error: "unknown_look" };
        if (raw.id && !BUILT_IN.some(l => l.id === raw.id)) custom.set(raw.id, raw);
        warnings = [];
        spec = normalize(raw);
        renderer.toneMapping = THREE.NoToneMapping;     // the composite pass tone-maps
        renderer.shadowMap.enabled = spec.shadows;
        baseEnv = spec.environment ?? (spec.base === "standard" ? 0.6 : 0);
        world.environment = spec.base === "standard" || spec.environment ? room : null;
        baseBg = new THREE.Color(spec.background ?? (spec.base === "toon" ? "#dfe6ee" : "#1b2230"));
        daylight(day.d, day.warm);
        materials();
        for (const p of passes) p.dispose();
        passes = [];
        for (const [i, p] of spec.passes.entries()) {
            const m = pass(p.post, { tColor: { value: null }, tDepth: { value: null }, resolution: { value: new THREE.Vector2(...size) }, time: { value: 0 },
                cameraNear: { value: camera.near }, cameraFar: { value: camera.far }, strength: { value: 1 }, ...uniformsOf(p.uniforms) });
            if (compiles(m, `後処理 ${i + 1}`)) passes.push(m); else m.dispose();
        }
        if (!hdr) targets();
        hooks.lightsChanged?.();
        return { ok: warnings.length === 0, warning: warnings.join(" / ") || null };
    }
    function daylight(d, warm) {
        day = { d, warm };
        world.environmentIntensity = baseEnv * (0.12 + 0.88 * d);
        world.background = baseBg.clone().multiplyScalar(0.35 + 0.65 * d);
    }

    return {
        set, daylight,
        list: () => [...BUILT_IN, ...custom.values()].map(l => ({ id: l.id, title: l.title ?? l.id })),
        current: () => ({ id: spec.id ?? null, warning: warnings.join(" / ") || null }),
        spec: () => JSON.parse(JSON.stringify({ ...spec, passes: spec.passes.length, materials: spec.materials.length })),
        // How the look tunes the scene's lights (the stage applies it with the time of day).
        lights: () => ({ sun: spec.sun, lamps: spec.lamps }),
        sceneChanged(s) { originals.clear(); scene = s; set(spec); },
        characterChanged(vrm) { character = vrm; if (spec.materials.some(m => m.target === "character" || m.target === "all")) materials(); },
        resize(w, h) { size = [Math.max(1, Math.round(w * renderer.getPixelRatio())), Math.max(1, Math.round(h * renderer.getPixelRatio()))]; targets(); },
        render(t) {
            time = t;
            if (!hdr) targets();
            renderer.setRenderTarget(hdr);
            renderer.render(world, camera);
            let bloomTex = black;
            if (spec.bloom.strength > 0) {
                bright.uniforms.threshold.value = spec.bloom.threshold;
                draw(bright, hdr.texture, half[0]);
                for (let i = 0; i < 2; i++) {
                    blur.uniforms.direction.value.set((1 + i) / half[0].width, 0); draw(blur, half[0].texture, half[1]);
                    blur.uniforms.direction.value.set(0, (1 + i) / half[0].height); draw(blur, half[1].texture, half[0]);
                }
                bloomTex = half[0].texture;
            }
            const u = composite.uniforms;
            Object.assign(u.tDepth, { value: hdr.depthTexture }); u.tBloom.value = bloomTex; u.resolution.value = new THREE.Vector2(...size);
            u.exposure.value = spec.exposure * (0.8 + 0.2 * day.d); u.bloom.value = spec.bloom.strength; u.aces.value = spec.base === "standard" ? 1 : 0;
            u.contrast.value = spec.grade.contrast; u.saturation.value = spec.grade.saturation; u.warmth.value = spec.grade.warmth; u.vignette.value = spec.grade.vignette;
            u.outline.value = spec.outline; u.cameraNear.value = camera.near; u.cameraFar.value = camera.far;
            if (!passes.length) { draw(composite, hdr.texture, null); return; }
            draw(composite, hdr.texture, ldr[0]);
            let from = 0;
            passes.forEach((p, i) => {
                p.uniforms.tDepth.value = hdr.depthTexture; p.uniforms.resolution.value.set(...size); p.uniforms.time.value = t;
                p.uniforms.cameraNear.value = camera.near; p.uniforms.cameraFar.value = camera.far;
                const last = i === passes.length - 1;
                draw(p, ldr[from].texture, last ? null : ldr[1 - from]);
                from = 1 - from;
            });
            // Creators' material shaders get the time too.
            scene?.root.traverse(o => { if (o.material?.userData?.keiMaterialShader) o.material.uniforms.time.value = t; });
        },
        dispose() { restore(); for (const m of [bright, blur, composite, copy, ...passes]) m.dispose(); for (const t of [hdr, ...ldr, ...half]) t?.dispose(); room.dispose(); pmrem.dispose(); gradient.dispose(); black.dispose(); },
    };
}
