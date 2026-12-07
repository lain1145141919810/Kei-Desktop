// The Universal Renderer of Kei Desktop (docs/sdk/DESIGN.md, docs/sdk/RENDER.md). Any glTF scene, any VRM, VRMA motions.
// Her body is drawn from layers, from bottom to top:
//   1. base      the performance's fixed motion (VRMA): start → loop, end when it is left
//   2. talk      when she is spoken to or speaks, the performance's talk variant (another VRMA) and her eyes on the camera
//   3. overlay   live motion (HAST-SEC clips) on the bones the performance lets go of — a reading hand keeps its book
//   4. face      expression, blink, gesture of the head
// Everything about a scene comes from the file (names and custom properties set in Blender) and the content packages.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, VRMExpression, VRMExpressionMorphTargetBind } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, createVRMAnimationClip, VRMLookAtQuaternionProxy } from "@pixiv/three-vrm-animation";
import { readScene } from "./scene.js";
import { createLook } from "./look.js";
import { createScreens } from "./screens.js";
import { createLayout } from "./layout.js";
import { createPose } from "./pose.js";

const FADE = 0.45;
// Bones the talk overlay may move, by name a performance can use.
export const MASKS = {
    all: null,
    upper: ["spine", "chest", "upperChest", "neck", "head", "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand", "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand"],
    "right-arm": ["neck", "head", "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand"],
    "left-arm": ["neck", "head", "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand"],
    head: ["neck", "head"],
    none: [],
};
// Seat contact: how far above the seat surface her hips rest, as a share of the hip height.
const SEAT_HIPS = 0.12;
// Wearables are made for a reference head this wide (metres) and sized to each character's measured head.
const HEAD_WIDTH = 0.16, EYE_SPAN = 0.068;
// Bones a worn thing can follow besides the measured points (Kei Model: drag it onto the arm, the wrist, the foot …).
export const BONE_TARGETS = ["head", "neck", "upperChest", "chest", "spine", "hips", "leftShoulder", "rightShoulder", "leftUpperArm", "rightUpperArm",
    "leftLowerArm", "rightLowerArm", "leftHand", "rightHand", "leftUpperLeg", "rightUpperLeg", "leftLowerLeg", "rightLowerLeg", "leftFoot", "rightFoot"];
// Points on the body measured on each character's own mesh (docs/sdk/MODEL.md): where a wearable sits.
export const POINTS = { "head-top": "head", eyes: "head", "hip-left": "hips", "hip-right": "hips", back: "chest" };

export function createStage(canvas, host = {}) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const world = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 200);
    const clock = new THREE.Timer();
    const loader = new GLTFLoader();
    loader.register(parser => new VRMLoaderPlugin(parser));
    loader.register(parser => new VRMAnimationLoaderPlugin(parser));
    const look = createLook(renderer, world, camera, { lightsChanged: () => setTime(hour) });
    const screens = createScreens(() => host.activity?.() ?? { active: [] });
    let scene = null, vrm = null, mixer = null, baseYaw = 0, hipsHeight = 0.8, rest = [], body = { points: {}, headWidth: HEAD_WIDTH };
    const motions = new Map(), props = new Map(), held = [], wearables = new Map(), worn = [];
    // The fit of this character (docs/sdk/MODEL.md): arm spread, seat, hand grips, accessory size, face recipes.
    let fit = { armSpread: 0, seatOffset: 0, accessoryScale: 1, hands: {}, faces: {} }, workWear = [], placed = null, trying = null;
    let current = null, key = null, action = null, talking = null, overlay = null, face = { name: "neutral", targets: new Map(), weights: new Map() }, gesture = null, blinkAt = 2;
    let frame = 0, disposed = false, framed = null;
    const errors = [];

    const own = bytes => bytes instanceof ArrayBuffer ? bytes : new Uint8Array(ArrayBuffer.isView(bytes) ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes).slice().buffer;
    const parse = bytes => new Promise((resolve, reject) => loader.parse(own(bytes), "", resolve, reject));
    function fail(where, error) { errors.push({ where, message: String(error?.message ?? error).slice(0, 300) }); if (errors.length > 20) errors.shift(); host.onError?.(where, error); }

    // A work's layout over its room (layout.js): furniture moved, things placed, places changed. When places change,
    // she stays at the place she was at (found again by name).
    const layout = createLayout({ world, camera, canvas, props, character: () => vrm?.scene ?? null,
        placesChanged: () => { if (placed?.[0] && scene) { const a = scene.anchors.get(placed[0].name); if (a) place(a, placed[1]); } } });

    // Posing by hand (pose.js): while on, the motion layers rest and the pose holds the body.
    const pose = createPose({ vrm: () => vrm, camera, canvas });

    // The character's own SpringBone physics and MToon look, tuned by the fit (docs/sdk/STUDIO-POSE.md): from the values
    // the VRM came with, never piling up.
    const original = new WeakMap();
    // The character's own expressions made in Kei Model (fit.expressions): shape keys and existing expressions mixed,
    // registered as real VRM expressions, so faces, performances, poses and VRMA clips can name them.
    let ownFaces = [];
    function ownExpressions() {
        const em = vrm?.expressionManager;
        if (!em) return;
        for (const e of ownFaces) { em.unregisterExpression?.(e); e.removeFromParent(); }
        ownFaces = [];
        const meshes = []; vrm.scene.traverse(o => { if (o.isMesh && o.morphTargetDictionary) meshes.push(o); });
        for (const [name, recipe] of Object.entries(fit.expressions ?? {})) {
            if (em.getExpression(name)) continue;          // never over a VRM's own
            const e = new VRMExpression(name);
            for (const [morph, w] of recipe.morphs ?? []) for (const m of meshes) { const i = m.morphTargetDictionary[morph]; if (i !== undefined) e.addBind(new VRMExpressionMorphTargetBind({ primitives: [m], index: i, weight: w })); }
            for (const [from, w] of recipe.from ?? []) for (const b of em.getExpression(from)?._binds ?? []) if (b.primitives && b.index !== undefined) e.addBind(new VRMExpressionMorphTargetBind({ primitives: b.primitives, index: b.index, weight: (b.weight ?? 1) * w }));
            e.isBinary = false;
            vrm.scene.add(e);
            em.registerExpression(e);
            ownFaces.push(e);
        }
    }
    function tune() {
        if (!vrm) return;
        ownExpressions();
        const sp = fit.spring ?? {}, lk = fit.look ?? {};
        for (const j of vrm.springBoneManager?.joints ?? []) {
            const s = j.settings; if (!s) continue;
            if (!original.has(j)) original.set(j, { stiffness: s.stiffness, gravityPower: s.gravityPower, dragForce: s.dragForce });
            const o = original.get(j);
            s.stiffness = o.stiffness * (sp.stiffness ?? 1); s.gravityPower = o.gravityPower * (sp.gravity ?? 1); s.dragForce = Math.min(1, o.dragForce * (sp.drag ?? 1));
        }
        vrm.scene.traverse(n => { for (const m of [].concat(n.material ?? [])) {
            if (!m?.isMToonMaterial) continue;
            if (!original.has(m)) original.set(m, { shade: m.shadingShiftFactor ?? 0, outline: m.outlineWidthFactor ?? 0, rim: m.rimLightingMixFactor ?? 1 });
            const o = original.get(m);
            m.shadingShiftFactor = Math.max(-1, Math.min(1, o.shade + (lk.shade ?? 0))); m.outlineWidthFactor = o.outline * (lk.outline ?? 1); m.rimLightingMixFactor = o.rim * (lk.rim ?? 1);
        } });
    }

    // The free camera (Kei Scene): around a point at any angle, nearer, moved; walls between it and the room are not
    // drawn. While it is on, performances do not move the camera.
    let free = null;
    function placeFree() {
        if (!free) return;
        const { target, yaw, pitch, dist } = free;
        camera.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * dist, target.y + Math.sin(pitch) * dist, target.z + Math.cos(yaw) * Math.cos(pitch) * dist);
        camera.up.set(0, 1, 0);
        camera.lookAt(target);
        camera.updateProjectionMatrix();
        layout.cut(camera.position.toArray());
    }
    const freeApi = {
        freeCamera(on) {
            if (!on) { free = null; layout.cut(null); if (framed) cut(framed); else cut(scene?.firstCamera); return false; }
            const target = vrm ? vrm.scene.position.clone().add(new THREE.Vector3(0, hipsHeight, 0)) : new THREE.Vector3(0, 0.9, 0);
            const off = camera.position.clone().sub(target), dist = Math.max(0.8, off.length());
            free = { target, dist, yaw: Math.atan2(off.x, off.z), pitch: Math.asin(THREE.MathUtils.clamp(off.y / dist, -1, 1)) };
            placeFree();
            return true;
        },
        freeOrbit(dyaw, dpitch) { if (!free) return false; free.yaw += dyaw; free.pitch = THREE.MathUtils.clamp(free.pitch + dpitch, -1.5, 1.5); placeFree(); return true; },
        freeZoom(f) { if (!free) return false; free.dist = THREE.MathUtils.clamp(free.dist * f, 0.4, 40); placeFree(); return true; },
        // Moves what it looks at, in screen directions (right, up), by a share of the distance.
        freePan(dx, dy) {
            if (!free) return false;
            const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
            free.target.addScaledVector(right, -dx * free.dist).addScaledVector(up, dy * free.dist);
            placeFree(); return true;
        },
        freeView(name) {
            if (!free) freeApi.freeCamera(true);
            const box = scene ? new THREE.Box3().setFromObject(scene.root) : null, size = box && !box.isEmpty() ? box.getSize(new THREE.Vector3()) : new THREE.Vector3(6, 3, 6);
            if (box && !box.isEmpty()) free.target.copy(box.getCenter(new THREE.Vector3())).setY(Math.min(1, size.y / 2));
            free.dist = Math.max(size.x, size.z) * 1.1;
            Object.assign(free, { front: { yaw: 0, pitch: 0.35 }, back: { yaw: Math.PI, pitch: 0.35 }, left: { yaw: -Math.PI / 2, pitch: 0.35 }, right: { yaw: Math.PI / 2, pitch: 0.35 }, top: { yaw: 0, pitch: 1.5 } }[name] ?? { yaw: 0.7, pitch: 0.6 });
            placeFree(); return true;
        },
        freeState: () => free ? { yaw: +free.yaw.toFixed(3), pitch: +free.pitch.toFixed(3), dist: +free.dist.toFixed(2), target: free.target.toArray().map(v => +v.toFixed(2)) } : null,
    };

    // ---- content
    async function loadScene(bytes, spec = {}) {
        const gltf = await parse(bytes);
        if (scene) { world.remove(scene.root); dispose(scene.root); screens.clear(); }
        scene = readScene(gltf, spec);
        world.add(scene.root);
        layout.init(scene);
        for (const s of scene.screens) screens.add(s);
        look.sceneChanged(scene);
        setTime(hour);
        current = key = null;
        place(scene.home, false);
        cut(scene.firstCamera);
        return describe();
    }
    async function setCharacter(bytes) {
        const gltf = await parse(bytes);
        const next = gltf.userData.vrm;
        if (!next) throw Object.assign(new Error("not a VRM"), { code: "character_not_vrm" });
        VRMUtils.removeUnnecessaryVertices?.(gltf.scene);
        VRMUtils.combineSkeletons?.(gltf.scene);
        if (next.meta?.metaVersion === "0") VRMUtils.rotateVRM0(next);
        baseYaw = next.scene.rotation.y;
        next.scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
        if (next.lookAt) next.lookAt.target = camera;
        if (vrm) { for (const h of [...held.splice(0), ...worn.splice(0)]) h.object.removeFromParent(); world.remove(vrm.scene); VRMUtils.deepDispose(vrm.scene); }
        vrm = next;
        world.add(vrm.scene);
        vrm.scene.updateMatrixWorld(true);
        const hips = vrm.humanoid?.getNormalizedBoneNode("hips");
        hipsHeight = hips ? hips.getWorldPosition(new THREE.Vector3()).y - vrm.scene.position.y : 0.8;
        // The base pose of every normalized bone: what the fixed motion made of it in the last frame. Each frame starts
        // from it (the mixer writes a bone only when its value changes), and the layers are laid on top, never piling up.
        rest = Object.values(vrm.humanoid?.normalizedHumanBones ?? {}).map(b => b?.node).filter(Boolean).map(node => ({ node, q: node.quaternion.clone() }));
        body = measure();
        mixer = new THREE.AnimationMixer(vrm.scene);
        action = null; talking = null; current = key = null;
        for (const m of motions.values()) m.clip = null;   // retargeted to the old body: made again for this one
        look.characterChanged(vrm);
        place(scene?.home ?? null, false);
        return { name: vrm.meta?.name ?? vrm.meta?.title ?? "", version: vrm.meta?.metaVersion, expressions: Object.keys(vrm.expressionManager?.expressionMap ?? {}), hipsHeight };
    }
    // A VRM Animation (.vrma) from Blender, VRM Add-on, a mocap tool or anything else that writes VRMC_vrm_animation.
    async function defineMotion(id, bytes, options = {}) {
        const gltf = await parse(bytes);
        const animation = gltf.userData.vrmAnimations?.[0];
        if (!animation) throw Object.assign(new Error("not a VRMA"), { code: "motion_not_vrma" });
        motions.set(id, { animation, clip: null, loop: options.loop !== false });
        return { id, seconds: animation.duration };
    }
    // A thing she can hold (GLB). Its origin is where the hand grips it.
    async function defineProp(id, bytes) {
        const gltf = await parse(bytes);
        gltf.scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        props.set(id, gltf.scene);
        return { id };
    }
    // Measures the character at rest by casting rays at its own (skinned) mesh: the top of the head, the face in front
    // of the eyes, the hips' sides, the back. Points are kept relative to their bone, in the humanoid's axes.
    function measure() {
        vrm.scene.updateMatrixWorld(true);
        const meshes = [];
        vrm.scene.traverse(o => { if (o.isMesh) meshes.push(o); });
        const ray = new THREE.Raycaster();
        const at = name => vrm.humanoid.getRawBoneNode(name)?.getWorldPosition(new THREE.Vector3());
        const cast = (origin, dir) => { ray.set(origin, dir.normalize()); ray.far = 3; return ray.intersectObjects(meshes, false)[0]?.point ?? null; };
        const head = at("head"), hips = at("hips"), chest = at("chest") ?? at("spine");
        const points = {}, out = { points, headWidth: HEAD_WIDTH, eyeSpan: null };
        if (!head) return out;
        const top = cast(head.clone().add(new THREE.Vector3(0, 1.5, 0)), new THREE.Vector3(0, -1, 0));
        // Eyes: the eye bones when the model has them (glasses are sized by them), else the look-at offset.
        const le = at("leftEye"), re = at("rightEye");
        if (le && re) out.eyeSpan = le.distanceTo(re);
        const eyeY = le && re ? (le.y + re.y) / 2 : head.y + (vrm.lookAt?.offsetFromHeadBone?.y ?? (top ? (top.y - head.y) * 0.45 : 0.08));
        const front = cast(new THREE.Vector3(head.x, eyeY, head.z + 1.5), new THREE.Vector3(0, 0, -1));
        const left = cast(new THREE.Vector3(head.x + 1.5, eyeY, head.z), new THREE.Vector3(-1, 0, 0)), right = cast(new THREE.Vector3(head.x - 1.5, eyeY, head.z), new THREE.Vector3(1, 0, 0));
        if (left && right) out.headWidth = Math.max(0.06, left.x - right.x);
        if (top) points["head-top"] = [0, top.y - head.y, 0];
        points.eyes = [0, eyeY - head.y, front ? front.z - head.z : out.headWidth * 0.55];
        if (hips) {
            const hl = cast(new THREE.Vector3(hips.x + 1.5, hips.y, hips.z), new THREE.Vector3(-1, 0, 0)), hr = cast(new THREE.Vector3(hips.x - 1.5, hips.y, hips.z), new THREE.Vector3(1, 0, 0));
            points["hip-left"] = [hl ? hl.x - hips.x : 0.15, 0, 0];
            points["hip-right"] = [hr ? hr.x - hips.x : -0.15, 0, 0];
        }
        if (chest) { const b = cast(new THREE.Vector3(chest.x, chest.y, chest.z - 1.5), new THREE.Vector3(0, 0, 1)); points.back = [0, 0, b ? b.z - chest.z : -0.12]; }
        // Measured in the world; worn things are placed in the humanoid's own axes. A VRM 0.x is turned half round on
        // loading (rotateVRM0), so its offsets turn back with it (else glasses sit behind the head).
        const back = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -vrm.scene.rotation.y, 0));
        for (const [k, v] of Object.entries(points)) points[k] = new THREE.Vector3(...v).applyQuaternion(back).toArray().map(x => Math.abs(x) < 1e-9 ? 0 : x);
        return out;
    }
    // Something worn (GLB) on a bone: glasses or a hat on the head, a badge on the chest, a bag on the hips.
    async function defineWearable(id, bytes, options = {}) {
        const gltf = await parse(bytes);
        gltf.scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        wearables.set(id, { scene: gltf.scene, attach: POINTS[options.attach] ? options.attach : null, bone: options.bone ?? "head", offset: options.offset ?? [0, 0, 0], rotation: options.rotation ?? [0, 0, 0], scale: options.scale ?? 1 });
        return { id };
    }
    function dress() {
        for (const w of worn.splice(0)) w.object.removeFromParent();
        if (!vrm) return;
        for (const id of new Set([...workWear, ...(now.wear ?? [])])) {
            const base = wearables.get(id);
            if (!base) { fail("wear", `${id} is not loaded`); continue; }
            // This character's own placement of it (Kei Model: dragged onto another part, moved, turned, sized).
            const own = fit.wear?.[id] ?? {}, to = own.attach;
            const item = { ...base, ...(POINTS[to] ? { attach: to } : BONE_TARGETS.includes(to) ? { attach: null, bone: to } : {}),
                offset: base.offset, rotation: base.rotation.map((v, i) => v + (own.rotation?.[i] ?? 0)), scale: base.scale * (own.scale ?? 1) };
            const extra = own.offset ?? [0, 0, 0];
            const object = item.scene.clone(true);
            object.userData.attached = { kind: "wear", id };
            const k = fit.accessoryScale ?? 1;
            world.add(object);
            if (item.attach) {
                // On a measured point: sized to this head (head and eyes), moved by the user's fine-tuning for that point.
                const point = body.points[item.attach] ?? [0, 0, 0], tune = fit.points?.[item.attach] ?? [0, 0, 0];
                const size = item.attach === "eyes" && body.eyeSpan ? body.eyeSpan / EYE_SPAN : POINTS[item.attach] === "head" ? body.headWidth / HEAD_WIDTH : 1;
                object.scale.setScalar(item.scale * size * k);
                const fixed = point.map((v, i) => v + item.offset[i] * size * k + tune[i]);
                worn.push({ ...attach(object, POINTS[item.attach], fixed.map((v, i) => v + extra[i]), item.rotation), id, target: item.attach, fixed });
            } else {
                object.scale.setScalar(item.scale * k);
                const fixed = item.offset.map(v => v * k);
                worn.push({ ...attach(object, item.bone, fixed.map((v, i) => v + extra[i]), item.rotation), id, target: item.bone, fixed });
            }
        }
        reselect();
    }
    function attach(object, bone, offset, rotation) {
        return { object, raw: vrm.humanoid.getRawBoneNode(bone), norm: vrm.humanoid.getNormalizedBoneNode(bone),
            offset: new THREE.Vector3(...offset), rotation: new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation.map(d => d * Math.PI / 180))) };
    }
    // ---- things held and worn, moved by hand (Kei Model). A drag moves the thing on the screen plane through it; let go
    // near another part of the body (or the other hand) and it follows that part instead. What changes is this
    // character's fit (fit.wear / fit.held), returned for the app to save; the picture follows at once.
    let picked = null, pickBox = null, grab = null;
    const attachedNow = () => [...held.map(h => ({ ...h, kind: "hold" })), ...worn.map(w => ({ ...w, kind: "wear" }))];
    const entryOf = (kind, id) => (kind === "hold" ? held : worn).find(e => e.id === id) ?? null;
    function attachedPick(clientX, clientY) {
        const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((clientX - r.left) / r.width * 2 - 1, -(clientY - r.top) / r.height * 2 + 1), camera);
        const all = attachedNow();
        const hit = ray.intersectObjects(all.map(a => a.object), true)[0];
        if (!hit) return null;
        let o = hit.object; while (o && !o.userData.attached) o = o.parent;
        grab = o ? { object: o, point: hit.point.clone(), id: null, delta: null } : null;   // held where it was taken, not by its origin
        return o ? { ...o.userData.attached, target: all.find(a => a.object === o)?.target ?? null } : null;
    }
    // Where each part it may follow is now, in the world (worn: measured points and bones; held: the two hands).
    function targetsFor(kind) {
        if (!vrm) return [];
        const out = [], v = new THREE.Vector3(), q = new THREE.Quaternion();
        const at = (bone, local = [0, 0, 0]) => { const raw = vrm.humanoid.getRawBoneNode(bone), norm = vrm.humanoid.getNormalizedBoneNode(bone); if (!raw || !norm) return null; raw.getWorldPosition(v); norm.getWorldQuaternion(q); return new THREE.Vector3(...local).applyQuaternion(q).add(v); };
        if (kind === "hold") { for (const b of ["leftHand", "rightHand"]) { const p = at(b); if (p) out.push({ name: b, bone: b, position: p }); } return out; }
        for (const [name, bone] of Object.entries(POINTS)) { const p = at(bone, body.points[name] ?? [0, 0, 0]); if (p) out.push({ name, bone, position: p }); }
        for (const b of BONE_TARGETS) { const p = at(b); if (p) out.push({ name: b, bone: b, position: p }); }
        return out;
    }
    function attachedSelect(kind, id) {
        pickBox?.removeFromParent(); pickBox = null;
        picked = kind && id ? { kind, id } : null;
        const e = picked && entryOf(kind, id);
        if (e) { pickBox = new THREE.BoxHelper(e.object, 0x6aa9ff); pickBox.material.depthTest = false; pickBox.renderOrder = 999; world.add(pickBox); }
        return Boolean(e);
    }
    function reselect() { if (picked) attachedSelect(picked.kind, picked.id); }
    function attachedDrag(kind, id, clientX, clientY, opts = {}) {
        const e = entryOf(kind, id);
        if (!e || !vrm) return null;
        const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((clientX - r.left) / r.width * 2 - 1, -(clientY - r.top) / r.height * 2 + 1), camera);
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), e.object.position);
        const p = ray.ray.intersectPlane(plane, new THREE.Vector3());
        if (!p) return null;
        if (grab?.id !== id) grab = { id, delta: grab?.object === e.object ? e.object.position.clone().sub(grab.point) : new THREE.Vector3() };
        p.add(grab.delta);
        // Another part close to the pointer on the screen takes it (not while Alt is held: then it only moves). On the
        // screen, not in depth: what the user sees under the mouse is what they mean.
        let target = e.target;
        if (opts.snap !== false) {
            const px = clientX - r.left, py = clientY - r.top, v = new THREE.Vector3();
            const onScreen = t => { v.copy(t.position).project(camera); return v.z > 1 ? Infinity : Math.hypot((v.x + 1) / 2 * r.width - px, (1 - v.y) / 2 * r.height - py); };
            const list = targetsFor(kind).map(t => ({ t, d: onScreen(t) })), here = list.find(x => x.t.name === target);
            const near = list.filter(x => x.t.name !== target).sort((a, b) => a.d - b.d)[0];
            if (near && near.d < 22 && (!here || near.d < here.d - 12)) target = near.t.name;
        }
        const store = kind === "hold" ? (fit.held = { ...(fit.held ?? {}) }) : (fit.wear = { ...(fit.wear ?? {}) });
        const own = { ...(store[id] ?? {}) };
        if (target !== e.target) {
            if (kind === "hold") own.hand = target === "rightHand" ? "right" : "left"; else own.attach = target;
            own.offset = [0, 0, 0];
            grab = { id, delta: new THREE.Vector3() };
            store[id] = own;
            if (kind === "hold") hold(lastHold); else dress();
            reselect();
            return { kind, id, target, own: JSON.parse(JSON.stringify(own)), changed: true };
        }
        // The point in the followed bone's axes, less what the thing has without the user (its own offset, the point).
        const raw = e.raw.getWorldPosition(new THREE.Vector3()), q = e.norm.getWorldQuaternion(new THREE.Quaternion());
        const local = p.clone().sub(raw).applyQuaternion(q.invert());
        own.offset = local.toArray().map((v, i) => +Math.max(-0.5, Math.min(0.5, v - e.fixed[i])).toFixed(4));
        store[id] = own;
        e.offset.fromArray(e.fixed.map((v, i) => v + own.offset[i]));
        return { kind, id, target, own: JSON.parse(JSON.stringify(own)), changed: false };
    }
    // The parts on the canvas now (CSS pixels): where a dragged thing can go.
    function attachedTargets(kind) {
        const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height, v = new THREE.Vector3();
        camera.updateMatrixWorld();
        return targetsFor(kind).map(t => { v.copy(t.position).project(camera); return { name: t.name, x: +((v.x + 1) / 2 * w).toFixed(1), y: +((1 - v.y) / 2 * h).toFixed(1), visible: v.z > -1 && v.z < 1 }; });
    }
    function clipOf(id) {
        const m = motions.get(id);
        if (!m || !vrm) return null;
        if (!m.clip) {
            if (vrm.lookAt && !vrm.scene.children.some(c => c instanceof VRMLookAtQuaternionProxy)) {
                const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt); proxy.name = "lookAtQuaternionProxy"; vrm.scene.add(proxy);
            }
            m.clip = createVRMAnimationClip(m.animation, vrm);
            m.clip.name = id;
        }
        return m;
    }

    // ---- layer 1: the base motion
    function play(id, once = false, then = null) {
        const m = clipOf(id);
        if (!m) { if (id) fail("motion", `${id} is not loaded`); return false; }
        const next = mixer.clipAction(m.clip);
        next.reset();
        next.setLoop(once || !m.loop ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
        next.clampWhenFinished = true;
        next.enabled = true;
        next.setEffectiveWeight(1);
        if (action && action !== next) next.crossFadeFrom(action, FADE, false); else next.fadeIn(FADE);
        next.play();
        action = next;
        action.userData = { id, then };
        return true;
    }
    function stopMotion() { if (action) { action.fadeOut(FADE); action = null; } }

    // A performance: where she is, what the camera shows, how she moves, what she holds, and how she talks.
    //   { anchor: { type, name? } | spot, camera: name | "auto", motion: { start, loop, end }, expression, gesture,
    //     hold: [{ prop, hand: "left"|"right", offset: [x,y,z], rotation: [x,y,z] (degrees) }],
    //     talk: { motion, look: "camera"|"none", overlay: "upper"|"right-arm"|"left-arm"|"head"|"none"|"all" } }
    // What the body is doing now: a performance, or the step of a sequence being played.
    let now = { talk: null, motion: null, wear: [] }, seq = null, defaultMoves = null;
    function perform(p) {
        const next = p ? JSON.stringify(p) : null;
        if (next === key) return true;
        const before = current;
        key = next; current = p ?? null;
        if (talking) { talking = null; }
        seq = null;
        const ending = now.motion?.end ?? before?.motion?.end;
        if (!p) {
            now = { talk: null, motion: null, wear: [] };
            if (ending) play(ending, true, () => { if (!current) stopMotion(); }); else stopMotion();
            hold([]);
            dress();
            place(scene?.home ?? null, false);
            cut(scene?.firstCamera);
            setFace("neutral");
            return true;
        }
        if (Array.isArray(p.steps) && p.steps.length) { seq = { p, i: -1, phase: null }; nextStep(); return true; }
        // From one place to another she walks, when the work has motions for it (its first performance that has moves).
        const moves = p.moves ?? defaultMoves, target = whereOf(p);
        if (moves?.walk && vrm && placed?.[0] && target && target !== placed[0] && clipOf(moves.walk)) { seq = { p: { steps: [p], moves }, i: -1, phase: null }; nextStep(); return true; }
        enact(p);
        return true;
    }
    function enact(s, move = true) {
        const where = whereOf(s);
        if ((s.anchor || s.spot) && !where) fail("perform", `no anchor ${JSON.stringify(s.anchor ?? s.spot)} in the scene`);
        if (move) place(where ?? scene?.home ?? null, (where?.type ?? "stand") === "seat");
        shoot(s.camera);
        const m = typeof s.motion === "string" ? { loop: s.motion } : (s.motion ?? {});
        now = { talk: s.talk ?? null, motion: m, wear: s.wear ?? [] };
        const mine = now;
        if (m.start && m.loop) play(m.start, true, () => { if (now === mine) play(m.loop); });
        else if (m.loop) play(m.loop);
        else if (m.start) play(m.start, true);
        else stopMotion();
        hold(s.hold ?? []);
        dress();
        setFace(s.expression ?? "neutral");
        if (s.gesture) setGesture(s.gesture);
        // Spoken to while she was on her way: now that she is here, she turns to the conversation.
        if (mode) { const m0 = mode; mode = null; talking = null; converse(m0); }
    }
    const whereOf = s => s?.anchor ? scene?.anchor(s.anchor) : s?.spot ? scene?.anchor(s.spot) : null;
    function shoot(name) {
        const cam = name && name !== "auto" && name !== "track" ? scene?.cameras.get(name) : null;
        if (name && !["auto", "track"].includes(name) && !cam) fail("perform", `camera ${name} is not in the scene`);
        tracking = name === "track";
        if (tracking && !framed) cut(scene?.firstCamera);
        if (!tracking) cut(cam ?? (name === "auto" || !scene?.firstCamera ? null : scene.firstCamera));
    }

    // ---- sequences (docs/sdk/SCENE.md): steps played one after another; between places she stands up, walks
    // (through waypoints), turns and sits down. moves: { walk, standUp, sitDown } are motions; without walk she cuts.
    const WALK_SPEED = 0.85, APPROACH = 0.45;
    let tracking = false, seated = false;
    function nextStep() {
        const { p } = seq;
        seq.i++;
        if (seq.i >= p.steps.length) { if (p.loop) seq.i = 0; else { seq.phase = "stay"; return; } }
        const step = p.steps[seq.i], where = whereOf(step) ?? (seq.i === 0 ? scene?.home : null);
        seq.step = step;
        const here = vrm?.scene.position.clone();
        const sameSpot = !where || (here && placed?.[0] === where);
        if (sameSpot || !vrm) { enact(step, !sameSpot || !vrm); seq.phase = "do"; seq.t = 0; return; }
        const moves = p.moves ?? {};
        if (!moves.walk || !clipOf(moves.walk)) { enact(step); seq.phase = "do"; seq.t = 0; return; }   // no walk: a cut
        // The way there: off the seat, through the waypoints, to the place (or in front of the seat).
        const floor = scene?.home?.position.y ?? 0, seat = where.type === "seat";
        const front = (a, d) => new THREE.Vector3(a.position.x + Math.sin(a.yaw) * d, floor, a.position.z + Math.cos(a.yaw) * d);
        const end = seat ? front(where, APPROACH) : new THREE.Vector3(where.position.x, floor, where.position.z);
        // The author's waypoints; without them, a way around the furniture as it stands now (layout.js).
        const way = step.via?.length ? null : layout.route([here.x, here.z], [end.x, end.z]);
        const path = way ? [...way.slice(0, -1).map(([x, z]) => new THREE.Vector3(x, floor, z)), end]
            : [...(step.via ?? []).map(n => scene?.anchor(n)).filter(Boolean).map(a => new THREE.Vector3(a.position.x, floor, a.position.z)), end];
        Object.assign(seq, { where, seat, path, floor, moves, t: 0 });
        hold([]);
        now = { talk: null, motion: null, wear: now.wear };
        // While she moves, the room's main camera follows her; the step's own camera takes over when she arrives.
        cut(scene?.firstCamera); tracking = true;
        if (seated && moves.standUp && clipOf(moves.standUp)) {
            const from = vrm.scene.position.clone(), to = front(placed[0], APPROACH);
            Object.assign(seq, { phase: "stand", from, to, dur: Math.max(0.6, clipOf(moves.standUp).clip.duration) });
            play(moves.standUp, true);
        } else { seated = false; beginWalk(); }
    }
    function beginWalk() { seq.phase = "walk"; play(seq.moves.walk); }
    function sequence(dt) {
        if (!seq || !vrm) return;
        const k = vrm.scene, s = seq;
        s.t += dt;
        if (s.phase === "stand" || s.phase === "sit") {
            const u = Math.min(1, s.t / s.dur), e = u * u * (3 - 2 * u);
            k.position.lerpVectors(s.from, s.to, e);
            if (u >= 1) { s.t = 0; if (s.phase === "stand") { seated = false; beginWalk(); } else { arrive(); } }
        } else if (s.phase === "walk") {
            const target = s.path[0], to = new THREE.Vector3().subVectors(target, k.position); to.y = 0;
            const dist = to.length(), stepLen = WALK_SPEED * dt;
            turnToward(Math.atan2(to.x, to.z), dt * 5);
            k.position.y = s.floor;
            if (dist <= stepLen) { k.position.x = target.x; k.position.z = target.z; s.path.shift(); if (!s.path.length) { s.phase = "turn"; s.t = 0; } }
            else k.position.addScaledVector(to.normalize(), stepLen);
        } else if (s.phase === "turn") {
            const want = s.seat ? s.where.yaw : s.where.yaw;
            turnToward(want, dt * 4);
            if (Math.abs(angleDiff(k.rotation.y - baseYaw, want)) < 0.03 || s.t > 1.5) {
                k.rotation.y = want + baseYaw;
                if (s.seat && s.moves.sitDown && clipOf(s.moves.sitDown)) {
                    const to = s.where.position.clone(); to.y = s.where.position.y - hipsHeight * (1 - SEAT_HIPS) + (fit.seatOffset ?? 0);
                    Object.assign(s, { phase: "sit", from: k.position.clone(), to, t: 0, dur: Math.max(0.6, clipOf(s.moves.sitDown).clip.duration) });
                    play(s.moves.sitDown, true);
                } else arrive();
            }
        } else if (s.phase === "do" && Number.isFinite(s.step?.seconds) && s.t >= s.step.seconds) nextStep();
    }
    function arrive() { enact(seq.step, true); seq.phase = "do"; seq.t = 0; }
    const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
    function turnToward(yaw, rate) { const k = vrm.scene, cur = k.rotation.y - baseYaw; k.rotation.y = cur + angleDiff(cur, yaw) * Math.min(1, rate) + baseYaw; }

    // ---- layer 2: talk. mode: null (not talking), "listening", "speaking".
    let mode = null, back = 0;
    function converse(next) {
        if (next === mode) return;
        mode = next;
        const t = now.talk;
        if (mode && t) {
            back = 0;
            if (!talking && t.motion && clipOf(t.motion)) {
                const base = action;
                talking = { base: base?.userData?.id ?? null };
                play(t.motion);
            }
        } else if (!mode) back = 1.2;     // a moment after the last word she goes back
    }
    function resume() {
        if (!talking) return;
        talking = null;
        const m = now.motion ?? {};
        if (m.loop) play(m.loop); else stopMotion();
    }

    // ---- layer 3: overlay (HAST-SEC clips: { rate, mask: [bone], frames: [[quat per mask bone]] })
    function overlayClip(clip, options = {}) {
        if (!vrm || !clip?.frames?.length || !Array.isArray(clip.mask)) return Promise.resolve({ state: "fallback", code: "invalid_clip" });
        const allowed = new Set(MASKS[options.mask ?? now.talk?.overlay ?? (current ? "upper" : "all")] ?? clip.mask);
        const bones = clip.mask.map((name, i) => ({ i, node: allowed.has(name) || !MASKS[options.mask ?? now.talk?.overlay ?? (current ? "upper" : "all")] ? vrm.humanoid?.getNormalizedBoneNode(name) : null })).filter(b => b.node);
        overlay?.done({ state: "interrupted" });
        return new Promise(resolve => {
            overlay = { clip, bones, t: 0, seconds: (clip.frames.length - 1) / clip.rate, done: resolve, q: new THREE.Quaternion() };
        });
    }
    function applyOverlay(dt) {
        if (!overlay) return;
        const o = overlay;
        o.t += dt;
        const f = Math.min(o.clip.frames.length - 1, o.t * o.clip.rate), a = Math.floor(f), b = Math.min(a + 1, o.clip.frames.length - 1), k = f - a;
        const w = Math.min(1, o.t / 0.25, Math.max(0, (o.seconds - o.t) / 0.35));
        for (const { i, node } of o.bones) {
            const qa = o.clip.frames[a][i], qb = o.clip.frames[b][i];
            o.q.set(...qa).slerp(new THREE.Quaternion(...qb), k);
            node.quaternion.slerp(o.q, w);
        }
        if (o.t >= o.seconds) { overlay = null; o.done({ state: "completed" }); }
    }
    // What HAST-SEC needs to know about this body: the normalized bones' tree, offsets and rest.
    function hastRig(bones) {
        if (!vrm || vrm.meta?.metaVersion !== "1") return null;
        const nodes = bones.map(b => vrm.humanoid.getNormalizedBoneNode(b));
        if (nodes.some(n => !n)) return null;
        vrm.scene.updateMatrixWorld(true);
        const index = new Map(nodes.map((n, i) => [n, i]));
        const parents = nodes.map(n => { let c = n.parent; while (c && !index.has(c)) c = c.parent; return index.get(c) ?? -1; });
        const offsets = nodes.map((n, i) => { const p = nodes[parents[i]]; return p ? p.worldToLocal(n.getWorldPosition(new THREE.Vector3())).toArray() : n.position.toArray(); });
        return { bones, parents, offsets, neutral: nodes.map(n => n.quaternion.toArray()), baseQ: nodes[0].parent.getWorldQuaternion(new THREE.Quaternion()).toArray(), baseP: nodes[0].parent.getWorldPosition(new THREE.Vector3()).toArray() };
    }

    // ---- where she is and what she holds
    function place(anchor, sit) {
        placed = [anchor, sit];
        seated = Boolean(anchor && sit);
        if (!vrm) return;
        if (!anchor) { vrm.scene.position.set(0, 0, 0); vrm.scene.rotation.set(0, baseYaw, 0); return; }
        vrm.scene.position.copy(anchor.position);
        // Seat contact: the anchor marks the seat surface; her hips rest on it.
        if (sit) vrm.scene.position.y = anchor.position.y - hipsHeight * (1 - SEAT_HIPS) + (fit.seatOffset ?? 0);
        vrm.scene.rotation.set(0, anchor.yaw + baseYaw, 0);
    }
    let lastHold = [];
    function hold(list) {
        for (const h of held.splice(0)) h.object.removeFromParent();
        lastHold = list;
        for (const h of list) {
            const source = props.get(h.prop);
            if (!source || !vrm) { if (h.prop) fail("hold", `${h.prop} is not loaded`); continue; }
            // This character's own grip of this thing (Kei Model): another hand, moved in the hand, turned.
            const mine = fit.held?.[h.prop] ?? {}, hand = mine.hand === "left" || mine.hand === "right" ? mine.hand : h.hand === "right" ? "right" : "left";
            const bone = hand === "right" ? "rightHand" : "leftHand";
            const object = source.clone(true);
            object.userData.attached = { kind: "hold", id: h.prop };
            world.add(object);
            const own = fit.hands?.[hand] ?? {}, extra = mine.offset ?? [0, 0, 0];
            const fixed = (h.offset ?? [0, 0, 0]).map((v, i) => v + (own.offset?.[i] ?? 0));
            const rotation = (h.rotation ?? [0, 0, 0]).map((v, i) => v + (own.rotation?.[i] ?? 0) + (mine.rotation?.[i] ?? 0));
            held.push({ ...attach(object, bone, fixed.map((v, i) => v + extra[i]), rotation), spec: h, id: h.prop, target: bone, fixed });
        }
        reselect();
    }
    // A held thing follows the hand in the humanoid's own axes, the same for every model.
    const hp = new THREE.Vector3(), hq = new THREE.Quaternion();
    function follow() {
        for (const h of [...held, ...worn]) {
            if (!h.raw || !h.norm) continue;
            h.raw.getWorldPosition(hp);
            h.norm.getWorldQuaternion(hq);
            h.object.position.copy(h.offset).applyQuaternion(hq).add(hp);
            h.object.quaternion.copy(hq).multiply(h.rotation);
        }
        if (pickBox) pickBox.update();
    }

    // ---- time of day (docs/sdk/SCENE.md): the scene's own lights, tagged in Blender, follow the hour.
    let hour = 12;
    const DUSK = new THREE.Color(1.0, 0.62, 0.38), NIGHT = new THREE.Color(0.35, 0.42, 0.7);
    function daylight(h) { const up = THREE.MathUtils.clamp((h - 5.5) / 2, 0, 1), down = THREE.MathUtils.clamp((19.5 - h) / 2, 0, 1); return up * down; }
    function setTime(h) {
        hour = ((Number(h) % 24) + 24) % 24;
        const d = daylight(hour), warm = d > 0 && d < 1 ? 1 - Math.abs(d - 0.5) * 2 : 0;
        // The look tunes the lights (strength, the sun's colour and direction); the time of day comes on top.
        const tune = look.lights();
        for (const l of scene?.lamps ?? []) {
            const k = l.kind === "sun" ? d : l.kind === "lamp" ? 0.35 + 0.65 * (1 - d) : l.kind === "night" ? 1 - d : 1;
            const t = l.kind === "sun" ? tune.sun.intensity : l.kind === "always" ? 1 : tune.lamps.intensity;
            l.node.intensity = l.base * k * t;
            l.node.color.copy(l.color);
            if (l.kind === "sun") {
                l.node.color.lerp(DUSK, warm * 0.6);
                if (tune.sun.warmth > 0) l.node.color.lerp(DUSK, tune.sun.warmth * 0.7); else if (tune.sun.warmth < 0) l.node.color.lerp(new THREE.Color(0.7, 0.82, 1), -tune.sun.warmth * 0.7);
                if (l.node.isDirectionalLight) {
                    l.basePosition ??= l.node.position.clone();
                    const target = l.node.target.getWorldPosition(new THREE.Vector3());
                    l.node.position.copy(l.basePosition).sub(target).applyAxisAngle(new THREE.Vector3(0, 1, 0), tune.sun.angle * Math.PI / 180).add(target);
                }
            }
        }
        for (const w of scene?.windows ?? []) { w.material.emissiveIntensity = w.base * (0.05 + 0.95 * d); w.material.emissive.copy(w.color).lerp(d < 0.2 ? NIGHT : DUSK, d < 0.2 ? 0.7 : warm * 0.5); }
        look.daylight(d, warm);
        return { hour, daylight: d };
    }

    // ---- camera
    function cut(cam) {
        framed = cam ?? null;
        if (free) return;           // a person looking around with the free camera keeps it
        if (cam) {
            camera.position.copy(cam.position);
            camera.quaternion.copy(cam.quaternion);
            camera.fov = cam.fov;
        } else {
            // No camera named: frame her from the front.
            const at = vrm ? vrm.scene.position.clone().add(new THREE.Vector3(0, hipsHeight * 1.35, 0)) : new THREE.Vector3(0, 1, 0);
            const dir = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), (vrm?.scene.rotation.y ?? 0) - baseYaw);
            camera.position.copy(at).addScaledVector(dir, 2.6).add(new THREE.Vector3(0.35, 0.15, 0));
            camera.lookAt(at);
            camera.fov = 35;
        }
        camera.updateProjectionMatrix();
    }

    // ---- layer 4: face
    // A face is a recipe: the character's expressions and their weights (fit.faces), so every character can show
    // every face the conversation asks for with what it has.
    function setFace(name, weight = 1) {
        const known = vrm?.expressionManager?.expressionMap ?? {};
        const recipe = name === "neutral" ? [] : fit.faces?.[name] ?? (known[name] ? [[name, 1]] : null);
        if (!recipe) return false;
        for (const n of face.targets.keys()) face.targets.set(n, 0);
        for (const [n, w] of recipe) if (known[n]) face.targets.set(n, w * weight);
        face.name = name;
        return true;
    }
    function setGesture(name, strength = 1) {
        if (!["nod", "tilt", "shake", "none"].includes(name)) return false;
        gesture = name === "none" ? null : { name, strength, t: 0 };
        return true;
    }

    // ---- each frame
    const target = new THREE.Vector3(), headQ = new THREE.Quaternion(), headWorld = new THREE.Quaternion(), lookEase = { w: 0 };
    function animate(dt, t) {
        if (pose.active() && vrm) { pose.apply(); vrm.update(dt); vrm.scene.updateMatrixWorld(true); follow(); return; }
        for (const r of rest) r.node.quaternion.copy(r.q);
        if (mixer) {
            mixer.update(dt);
            for (const r of rest) r.q.copy(r.node.quaternion);
            if (action?.userData?.then && action.getClip() && action.loop === THREE.LoopOnce && action.time >= action.getClip().duration - 1e-3) {
                const then = action.userData.then; action.userData.then = null; then();
            }
        }
        if (!vrm) return;
        if (back > 0 && (back -= dt) <= 0) resume();
        if (!talking && !trying) sequence(dt);
        if (trying && (trying.left -= dt) <= 0) { trying = null; const p = current; key = null; current = null; perform(p); }
        const chest = vrm.humanoid?.getNormalizedBoneNode("chest") ?? vrm.humanoid?.getNormalizedBoneNode("spine");
        if (chest && !action) chest.rotation.x = Math.sin(t * 1.4) * 0.012;
        applyOverlay(dt);
        // Eyes on the person she talks to: the head turns toward the camera, softly, as far as the neck allows.
        const wantLook = Boolean(mode && now.talk && now.talk.look !== "none") || (!current && Boolean(mode));
        lookEase.w += ((wantLook ? 1 : 0) - lookEase.w) * Math.min(1, dt * 4);
        const head = vrm.humanoid?.getNormalizedBoneNode("head");
        if (head && lookEase.w > 0.01) {
            head.updateWorldMatrix(true, false);
            head.getWorldQuaternion(headWorld);
            target.copy(camera.position);
            const from = head.getWorldPosition(new THREE.Vector3());
            const want = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1).applyQuaternion(headWorld).normalize(), target.sub(from).normalize());
            const angle = 2 * Math.acos(Math.min(1, Math.abs(want.w)));
            if (angle > 0.7) want.slerp(new THREE.Quaternion(), 1 - 0.7 / angle);
            const parentQ = head.parent.getWorldQuaternion(new THREE.Quaternion());
            headQ.copy(parentQ).invert().multiply(want).multiply(parentQ);
            head.quaternion.premultiply(new THREE.Quaternion().slerp(headQ, lookEase.w * 0.8));
        }
        if (head && gesture) {
            gesture.t += dt;
            const k = Math.max(0, 1 - gesture.t / 1.1) * gesture.strength, s = Math.sin(gesture.t * Math.PI * 2.6) * k;
            const g = new THREE.Euler(gesture.name === "nod" ? s * 0.22 : 0, gesture.name === "shake" ? s * 0.3 : 0, gesture.name === "tilt" ? Math.sin(Math.min(1, gesture.t / 0.4) * Math.PI / 2) * 0.18 * k : 0);
            head.quaternion.multiply(new THREE.Quaternion().setFromEuler(g));
            if (gesture.t > 1.1) gesture = null;
        }
        const em = vrm.expressionManager;
        if (em) {
            let eyes = 0;
            for (const [n, target] of face.targets) {
                const w = (face.weights.get(n) ?? 0) + (target - (face.weights.get(n) ?? 0)) * Math.min(1, dt * 6);
                face.weights.set(n, w);
                em.setValue(n, w);
                if (/blink|happy|relaxed|eyeSquint|cheekSquint/i.test(n)) eyes = Math.max(eyes, w);
                if (target === 0 && w < 0.005) { face.targets.delete(n); face.weights.delete(n); em.setValue(n, 0); }
            }
            blinkAt -= dt;
            const blink = blinkAt < 0.15 ? Math.sin(Math.max(0, blinkAt) / 0.15 * Math.PI) : 0;
            if (em.expressionMap.blink && !face.targets.has("blink")) em.setValue("blink", blink * (1 - Math.min(1, eyes)));
            if (blinkAt < 0) blinkAt = 2 + Math.random() * 4;
        }
        // Fit: arms a little out (or in) for this body, in every motion and gesture.
        if (fit.armSpread) {
            const a = fit.armSpread * Math.PI / 180;
            vrm.humanoid?.getNormalizedBoneNode("leftUpperArm")?.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a));
            vrm.humanoid?.getNormalizedBoneNode("rightUpperArm")?.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -a));
        }
        vrm.update(dt);
        vrm.scene.updateMatrixWorld(true);
        follow();
        if (free) placeFree();
        // A tracking camera stays where it is and turns to keep her in view.
        if (tracking && !free) { const at = vrm.scene.position.clone().add(new THREE.Vector3(0, hipsHeight * 1.2, 0)); const q = camera.quaternion.clone(); camera.lookAt(at); camera.quaternion.copy(q.slerp(camera.quaternion, Math.min(1, dt * 3))); }
    }

    function resize(width = canvas.clientWidth, height = canvas.clientHeight) {
        if (!width || !height) return;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        look.resize(width, height);
    }
    let raf = 0, running = false, drawing = true;
    function step(dt) {
        const t = clock.getElapsed();
        try { animate(dt, t); if (drawing) { screens.update(t); look.render(t); } frame++; } catch (error) { fail("draw", error); }
    }
    function tick() {
        raf = 0;
        if (disposed || !running) return;
        clock.update();
        step(Math.min(0.1, clock.getDelta()));
        raf = requestAnimationFrame(tick);
    }
    function start() { if (!running) { running = true; clock.update(); raf = requestAnimationFrame(tick); } }
    function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }

    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    function pick(clientX, clientY) {
        if (!scene) return null;
        const r = canvas.getBoundingClientRect();
        ndc.set((clientX - r.left) / r.width * 2 - 1, -(clientY - r.top) / r.height * 2 + 1);
        ray.setFromCamera(ndc, camera);
        for (const hit of ray.intersectObjects(scene.objects.map(o => o.node), true)) {
            for (let n = hit.object; n; n = n.parent) {
                const o = scene.objects.find(x => x.node === n);
                if (o) return { id: o.id, label: o.label, action: o.action, role: o.role };
            }
        }
        return null;
    }
    // ---- marks (docs/sdk/STUDIO-MARKS.md): what is under a screen point — a part of the character (the humanoid bone
    // its skin follows there), a thing worn or held, a placed thing, a clickable object, a piece of furniture or the room
    // — with the point in that part's own frame, so a mark stays on it when it moves (a pose, a new layout).
    const shown = o => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; };
    function humanBoneOf(hit) {
        const h = vrm?.humanoid;
        if (!h) return null;
        const names = new Map(Object.entries(h.humanBones ?? {}).filter(([, b]) => b?.node).map(([name, b]) => [b.node, name]));
        let node = null;
        const m = hit.object, si = m.geometry?.attributes?.skinIndex, sw = m.geometry?.attributes?.skinWeight;
        if (m.isSkinnedMesh && si && sw && hit.face) {
            const score = new Map();
            for (const v of [hit.face.a, hit.face.b, hit.face.c]) for (let k = 0; k < si.itemSize; k++) {
                const w = sw.getComponent(v, k), b = m.skeleton?.bones?.[si.getComponent(v, k)];
                if (w > 0 && b) score.set(b, (score.get(b) ?? 0) + w);
            }
            node = [...score].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        }
        for (let n = node; n; n = n.parent) if (names.has(n)) return { name: names.get(n), node: n };
        // Not skinned (or no weights): the nearest bone.
        let best = null;
        const v = new THREE.Vector3();
        for (const [n, name] of names) { if (/Eye$|^jaw$/.test(name)) continue; const d = n.getWorldPosition(v).distanceTo(hit.point); if (!best || d < best.d) best = { d, name, node: n }; }
        return best ? { name: best.name, node: best.node } : null;
    }
    // The meshes under a ray: rigid ones by three.js; skinned ones (a VRM: ~56k vertices) with each vertex placed once
    // in the pose it has now — three.js places a vertex again for every triangle it is in, about 5× slower — and only
    // the triangles that can be inside the screen box asked about (NDC), so many rays (a range) cost little more than one.
    const visibleMeshes = () => { const rigid = [], skinned = []; world.traverse(o => { if (o.isMesh && shown(o)) (o.isSkinnedMesh ? skinned : rigid).push(o); }); return { rigid, skinned }; };
    function skinnedSoup(meshes, box) {
        camera.updateMatrixWorld();
        const e = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements, v = new THREE.Vector3(), out = [];
        for (const m of meshes) {
            const g = m.geometry, pos = g.attributes.position;
            if (!pos) continue;
            const P = new Float32Array(pos.count * 3), S = new Float32Array(pos.count * 2), back = new Uint8Array(pos.count);
            for (let i = 0; i < pos.count; i++) {
                m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
                P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
                const w = e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15];
                if (w <= 1e-6) { back[i] = 1; continue; }
                S[i * 2] = (e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12]) / w; S[i * 2 + 1] = (e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13]) / w;
            }
            const index = g.index, count = index ? index.count : pos.count, tris = [];
            for (const grp of g.groups.length ? g.groups : [{ start: 0, count, materialIndex: 0 }]) {
                const mat = Array.isArray(m.material) ? m.material[grp.materialIndex] : m.material;
                if (!mat || mat.visible === false || mat.isOutline) continue;      // MToon's outline: the same skin again
                const end = Math.min(count, grp.start + grp.count), list = [];
                for (let k = grp.start; k + 2 < end; k += 3) {
                    const i0 = index ? index.getX(k) : k, i1 = index ? index.getX(k + 1) : k + 1, i2 = index ? index.getX(k + 2) : k + 2;
                    if (box && !(back[i0] || back[i1] || back[i2])) {
                        const x0 = S[i0 * 2], x1 = S[i1 * 2], x2 = S[i2 * 2], y0 = S[i0 * 2 + 1], y1 = S[i1 * 2 + 1], y2 = S[i2 * 2 + 1];
                        if (Math.max(x0, x1, x2) < box[0] || Math.min(x0, x1, x2) > box[2] || Math.max(y0, y1, y2) < box[1] || Math.min(y0, y1, y2) > box[3]) continue;
                    }
                    list.push(i0, i1, i2);
                }
                if (list.length) tris.push({ list, mat, materialIndex: grp.materialIndex });
            }
            if (tris.length) out.push({ m, P, tris });
        }
        return out;
    }
    function soupHits(soup, r) {
        const out = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), at = new THREE.Vector3(), tri = new THREE.Triangle();
        for (const { m, P, tris } of soup) for (const { list, mat, materialIndex } of tris) for (let k = 0; k < list.length; k += 3) {
            a.fromArray(P, list[k] * 3); b.fromArray(P, list[k + 1] * 3); c.fromArray(P, list[k + 2] * 3);
            if (!r.intersectTriangle(a, b, c, mat.side === THREE.FrontSide, at)) continue;
            out.push({ distance: r.origin.distanceTo(at), point: at.clone(), object: m, face: { a: list[k], b: list[k + 1], c: list[k + 2], materialIndex }, worldNormal: tri.set(a, b, c).getNormal(new THREE.Vector3()) });
        }
        return out;
    }
    const ndcAt = (clientX, clientY) => { const r = canvas.getBoundingClientRect(); return [(clientX - r.left) / r.width * 2 - 1, -(clientY - r.top) / r.height * 2 + 1]; };
    const nearest = (rigid, soup, r) => [...ray.intersectObjects(rigid, false), ...soupHits(soup, r)].sort((x, y) => x.distance - y.distance)[0] ?? null;
    // A hit, as a mark's target: which part, the point in its own frame.
    function targetOf(hit, dir) {
        const mats = [].concat(hit.object.material ?? []), mat = mats[hit.face?.materialIndex ?? 0] ?? mats[0];
        const normal = hit.worldNormal?.clone() ?? (hit.face?.normal ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null);
        // The side seen faces the camera (a two-sided surface hit from behind: turned round).
        if (normal && normal.dot(dir) > 0) normal.negate();
        const base = { point: hit.point.toArray().map(v => +v.toFixed(4)), normal: normal ? normal.toArray().map(v => +v.toFixed(3)) : null,
            mesh: hit.object.name || null, material: mat?.name || null, distance: +hit.distance.toFixed(3) };
        // The normal in the part's own frame too, so markLocate can tell when the marked side turns away.
        const localNormal = node => { if (!normal) return {}; const q = node.getWorldQuaternion(new THREE.Quaternion()).invert(); return { localNormal: normal.clone().applyQuaternion(q).toArray().map(v => +v.toFixed(3)) }; };
        const local = node => ({ local: node.worldToLocal(hit.point.clone()).toArray().map(v => +v.toFixed(4)), ...localNormal(node) });
        for (let n = hit.object; n; n = n.parent) {
            if (n.userData?.attached) { const a = n.userData.attached; return { ...base, kind: a.kind, id: a.id, ...local(n) }; }
            if (vrm && n === vrm.scene) { const b = humanBoneOf(hit); return { ...base, kind: "character", bone: b?.name ?? null, ...local(b?.node ?? vrm.scene) }; }
            const o = scene?.objects.find(x => x.node === n);
            if (o) return { ...base, kind: "object", id: o.id, label: o.label, role: o.role ?? null, ...local(o.node) };
        }
        const k = layout.identify(hit.object);
        if (k) { const node = layout.nodeOf(k.kind, k.key); return { ...base, ...k, ...(node ? local(node) : { local: null }) }; }
        if (scene) return { ...base, kind: "room", ...local(scene.root) };
        return { ...base, kind: "other" };
    }
    function markPick(clientX, clientY) {
        const [x, y] = ndcAt(clientX, clientY), d = 0.004;
        ray.setFromCamera(new THREE.Vector2(x, y), camera);
        const { rigid, skinned } = visibleMeshes();
        const hit = nearest(rigid, skinnedSoup(skinned, [x - d, y - d, x + d, y + d]), ray.ray);
        return hit ? targetOf(hit, ray.ray.direction) : null;
    }
    const partKey = t => [t.kind, t.bone ?? t.id ?? t.key ?? ""].join(":");
    // A range: a shape the person drew round something (screen points; a box is four of them). Rays on a grid inside
    // it say which parts it covers (share = how much of what was hit); the mark hangs on the part nearest its middle,
    // and the outline is kept in that part's frame — on the plane through that point, facing the camera — so it follows
    // the part as a pin does. opts.kinds: only these kinds count (Kei Model: her and what she wears or holds).
    const inside = (x, y, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
    // opts.form: free (a closed shape, default), box, line (an open line along something), arrow (from a thing to
    // where it should go: two points; the part at each end is kept).
    function markPickShape(points, opts = {}) {
        const form = ["box", "free", "line", "arrow"].includes(opts.form) ? opts.form : "free", open = form === "line" || form === "arrow";
        if (!Array.isArray(points) || points.length < (open ? 2 : 3) || points.length > 200 || (form === "arrow" && points.length !== 2)) return null;
        const poly = points.map(([x, y]) => ndcAt(x, y));
        if (poly.some(p => !p.every(Number.isFinite))) return null;
        const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), ax = Math.min(...xs), bx = Math.max(...xs), ay = Math.min(...ys), by = Math.max(...ys);
        const n = Math.max(2, Math.min(12, opts.grid ?? 8)), kinds = Array.isArray(opts.kinds) ? opts.kinds : null;
        const { rigid, skinned } = visibleMeshes(), soup = skinnedSoup(skinned, [ax, ay, bx, by]);
        let mx, my, samples;
        if (open) {
            // Along the line (evenly, by its length on the screen). The mark hangs on the part at an arrow's start, or
            // at a line's middle.
            const along = alongLine(points, form === "arrow" ? 12 : 24).map(([x, y]) => ndcAt(x, y));
            samples = form === "arrow" ? along.slice(0, -1) : along;
            [mx, my] = form === "arrow" ? poly[0] : alongLine(points, 3).map(([x, y]) => ndcAt(x, y))[1];
        } else {
            // The middle: the centre of the shape's area (a ring drawn round something: its inside).
            let A = 0, cx = 0, cy = 0;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const f = poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1]; A += f; cx += (poly[j][0] + poly[i][0]) * f; cy += (poly[j][1] + poly[i][1]) * f; }
            [mx, my] = Math.abs(A) > 1e-9 ? [cx / (3 * A), cy / (3 * A)] : [(ax + bx) / 2, (ay + by) / 2];
            samples = inside(mx, my, poly) ? [[mx, my]] : [];
            for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = ax + (bx - ax) * (i + 0.5) / n, y = ay + (by - ay) * (j + 0.5) / n; if (inside(x, y, poly)) samples.push([x, y]); }
            // A thin shape: its own points, a little inward, so it still says what is under it.
            if (samples.length < 4) for (const [x, y] of poly) samples.push([x + (mx - x) * 0.15, y + (my - y) * 0.15]);
        }
        const found = [], count = new Map();
        for (const [x, y] of samples) {
            ray.setFromCamera(new THREE.Vector2(x, y), camera);
            const hit = nearest(rigid, soup, ray.ray);
            if (!hit) continue;
            const t = targetOf(hit, ray.ray.direction);
            if (t.kind === "other" || (kinds && !kinds.includes(t.kind))) continue;
            found.push({ t, d: Math.hypot(x - mx, y - my) });
            const k = partKey(t), c = count.get(k);
            if (c) c.n++; else count.set(k, { n: 1, t });
        }
        // The wall or floor behind what was drawn round is not what it is about (unless it is all there is).
        const backdrop = t => t.kind === "room" || (t.kind === "piece" && !t.movable);
        if ([...count.values()].some(c => !backdrop(c.t))) { for (const [k, c] of count) if (backdrop(c.t)) count.delete(k); for (let i = found.length; i--;) if (backdrop(found[i].t)) found.splice(i, 1); }
        if (!found.length) return null;
        const anchor = found.sort((p, q) => p.d - q.d)[0].t, total = [...count.values()].reduce((s, c) => s + c.n, 0);
        // An arrow is about the thing at its start (what it crosses on the way is not).
        if (form === "arrow") { for (const k of [...count.keys()]) if (k !== partKey(anchor)) count.delete(k); }
        const parts = [...count.values()].sort((p, q) => q.n - p.n).slice(0, 6).map(({ n: c, t }) => {
            const out = { kind: t.kind, share: form === "arrow" ? 1 : +(c / total).toFixed(2) };
            for (const k of ["bone", "id", "key", "label", "prop", "role"]) if (t[k]) out[k] = t[k];
            return out;
        });
        // The outline on the plane through the anchor, facing the camera.
        const facing = camera.getWorldDirection(new THREE.Vector3()), plane = new THREE.Plane().setFromNormalAndCoplanarPoint(facing, new THREE.Vector3(...anchor.point));
        const corners = poly.map(([x, y]) => { ray.setFromCamera(new THREE.Vector2(x, y), camera); return ray.ray.intersectPlane(plane, new THREE.Vector3()); });
        if (corners.some(c => !c)) return null;
        // Its size: width and height across the picture (camera right and up), in m.
        camera.updateMatrixWorld();
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        const span = axis => { const d = corners.map(c => c.dot(axis)); return +(Math.max(...d) - Math.min(...d)).toFixed(3); };
        const node = Array.isArray(anchor.local) ? markNode(anchor) : null, fix = v => v.toArray().map(x => +x.toFixed(4));
        const area = { form, corners: corners.map(fix), size: [span(right), span(up)], parts };
        if (open) area.length = +corners.slice(1).reduce((sum, c, i) => sum + c.distanceTo(corners[i]), 0).toFixed(3);
        // Where an arrow points: what is there (another part, the floor, a wall), if anything. Its tip stays there (on
        // that part, or where it was in the world) when the thing at its start moves: "this, to there".
        if (form === "arrow") {
            ray.setFromCamera(new THREE.Vector2(...poly[1]), camera);
            const hit = nearest(rigid, soup, ray.ray), t = hit ? targetOf(hit, ray.ray.direction) : null;
            if (t && t.kind !== "other" && (!kinds || kinds.includes(t.kind))) {
                area.end = { kind: t.kind, point: t.point, ...(t.local ? { local: t.local } : {}) };
                for (const k of ["bone", "id", "key", "label", "prop", "role"]) if (t[k]) area.end[k] = t[k];
            }
        }
        if (node) area.local = corners.map(c => fix(node.worldToLocal(c.clone())));
        return { ...anchor, area };
    }
    // Points along a line drawn on the screen, evenly by its length (n of them, both ends included).
    function alongLine(points, n) {
        const seg = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1])), total = seg.reduce((a, b) => a + b, 0) || 1, out = [];
        for (let k = 0; k < n; k++) {
            let want = total * k / (n - 1), i = 0;
            while (i < seg.length - 1 && want > seg[i]) want -= seg[i++];
            const f = seg[i] ? Math.min(1, want / seg[i]) : 0;
            out.push([points[i][0] + (points[i + 1][0] - points[i][0]) * f, points[i][1] + (points[i + 1][1] - points[i][1]) * f]);
        }
        return out;
    }
    // A box between two screen points: left-top, right-top, right-bottom, left-bottom.
    function markPickArea(x0, y0, x1, y1, opts = {}) {
        const l = Math.min(x0, x1), r = Math.max(x0, x1), t = Math.min(y0, y1), b = Math.max(y0, y1);
        return markPickShape([[l, t], [r, t], [r, b], [l, b]], { grid: 6, ...opts, form: "box" });
    }
    // Her body as capsules along the bones (radius in m): enough to tell a pin behind her.
    const CAPSULES = [["hips", "spine", 0.13], ["spine", "chest", 0.13], ["chest", "neck", 0.12], ["neck", "head", 0.05], ["head", null, 0.1],
        ...["left", "right"].flatMap(s => [[`${s}UpperLeg`, `${s}LowerLeg`, 0.08], [`${s}LowerLeg`, `${s}Foot`, 0.06], [`${s}UpperArm`, `${s}LowerArm`, 0.05], [`${s}LowerArm`, `${s}Hand`, 0.045]])];
    const NEXT = { hips: ["spine", "leftUpperLeg", "rightUpperLeg"], spine: ["hips", "chest"], chest: ["spine", "neck", "upperChest", "leftUpperArm", "rightUpperArm", "leftShoulder", "rightShoulder"], upperChest: ["chest", "neck"], neck: ["chest", "head", "upperChest"], head: ["neck"] };
    function bodyInFront(r, before, ownBone) {
        const h = vrm?.humanoid;
        if (!h) return false;
        const near = new Set(ownBone ? [ownBone, ...(NEXT[ownBone] ?? []), ownBone.replace(/(Upper|Lower)(Arm|Leg)$|Hand$|Foot$|Toes$/, "")] : []);
        const a = new THREE.Vector3(), b = new THREE.Vector3(), onRay = new THREE.Vector3();
        for (const [from, to, radius] of CAPSULES) {
            if (near.has(from) || (to && near.has(to)) || (ownBone && (ownBone.startsWith(from) || (to && ownBone.startsWith(to))))) continue;
            const n0 = h.getRawBoneNode(from), n1 = to ? h.getRawBoneNode(to) : null;
            if (!n0 || (to && !n1)) continue;
            n0.getWorldPosition(a);
            if (n1) n1.getWorldPosition(b); else { const neck = h.getRawBoneNode("neck"); if (!neck) continue; b.copy(a).sub(neck.getWorldPosition(new THREE.Vector3())).setLength(0.18).add(a); }
            if (r.distanceSqToSegment(a, b, onRay) < radius * radius && onRay.distanceTo(r.origin) < before - radius) return true;
        }
        return false;
    }
    // Where a mark is now: its part found again (it may have moved), else the point where it was put. CSS pixels.
    function markNode(t) {
        if (!t) return null;
        if (t.kind === "wear" || t.kind === "hold") return (t.kind === "hold" ? held : worn).find(e => (e.id ?? e.spec?.prop) === t.id)?.object ?? null;
        if (t.kind === "character") return t.bone ? vrm?.humanoid?.getRawBoneNode(t.bone) ?? vrm?.scene ?? null : vrm?.scene ?? null;
        if (t.kind === "object") return scene?.objects.find(o => o.id === t.id)?.node ?? null;
        if (t.kind === "item" || t.kind === "piece") return layout.nodeOf(t.kind, t.key);
        if (t.kind === "room") return scene?.root ?? null;
        return null;
    }
    // opts.occlusion: also say whether something is in front of it (a ray through the scene: not every frame).
    function markLocate(t, opts = {}) {
        const node = Array.isArray(t?.local) ? markNode(t) : null;
        const p = node ? node.localToWorld(new THREE.Vector3(...t.local)) : Array.isArray(t?.point) ? new THREE.Vector3(...t.point) : null;
        if (!p) return null;
        camera.updateMatrixWorld();
        const v = p.clone().project(camera), w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
        // Behind something? The marked side turned away, a rigid thing in front, or her body in front (bones as capsules:
        // a ray through her skin costs ~150 ms). The pin is then drawn faint.
        let hidden = false;
        if (opts.occlusion && v.z > -1 && v.z < 1) {
            const dir = p.clone().sub(camera.position), len = dir.length();
            dir.normalize();
            if (node && Array.isArray(t.localNormal)) hidden = new THREE.Vector3(...t.localNormal).applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion())).dot(dir) > 0.05;
            if (!hidden) {
                ray.set(camera.position, dir);
                const first = ray.intersectObjects(visibleMeshes().rigid, false)[0];
                hidden = Boolean(first && first.distance < len - 0.03);
            }
            if (!hidden && vrm && t.kind !== "wear" && t.kind !== "hold") hidden = bodyInFront(ray.ray, len - 0.03, t.kind === "character" ? t.bone : null);
        }
        const out = { x: +((v.x + 1) / 2 * w).toFixed(1), y: +((1 - v.y) / 2 * h).toFixed(1), visible: v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1.02 && Math.abs(v.y) <= 1.02, hidden, found: Boolean(node) };
        // A range: its outline on the screen now (with the part, as the pin).
        const corners = node && Array.isArray(t.area?.local) && t.area.local.length === t.area.corners?.length ? t.area.local.map(c => node.localToWorld(new THREE.Vector3(...c))) : Array.isArray(t.area?.corners) ? t.area.corners.map(c => new THREE.Vector3(...c)) : null;
        if (corners?.length === 2 && t.area?.form === "arrow") {
            const e = t.area.end, endNode = Array.isArray(e?.local) ? markNode(e) : null;
            corners[1] = endNode ? endNode.localToWorld(new THREE.Vector3(...e.local)) : Array.isArray(e?.point) ? new THREE.Vector3(...e.point) : new THREE.Vector3(...t.area.corners[1]);
        }
        if (corners?.length >= 2) {
            const q = corners.map(c => c.project(camera));
            if (q.every(c => c.z > -1 && c.z < 1)) {
                out.outline = q.map(c => [+((c.x + 1) / 2 * w).toFixed(1), +((1 - c.y) / 2 * h).toFixed(1)]);
                out.visible ||= q.some(c => Math.abs(c.x) <= 1 && Math.abs(c.y) <= 1);
            }
        }
        return out;
    }
    function describe() {
        return {
            anchors: [...(scene?.anchors.values() ?? [])].map(a => ({ name: a.name, type: a.type })), anchorTypes: scene?.types ?? [],
            spots: [...(scene?.anchors.keys() ?? [])], cameras: [...(scene?.cameras.keys() ?? [])],
            objects: (scene?.objects ?? []).map(o => ({ id: o.id, label: o.label, action: o.action, role: o.role })),
            screens: (scene?.screens ?? []).map(s => s.kind), lights: scene?.lights ?? 0,
        };
    }
    function dispose(root) {
        root.traverse(o => { o.geometry?.dispose?.(); for (const m of [].concat(o.material ?? [])) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose?.(); } });
    }
    return {
        // Animate without drawing (an external renderer draws) or draw again.
        setDrawing(on) { drawing = Boolean(on); },
        // A small picture of the stage as it is now (for the gallery). null where the page cannot read the canvas.
        capture(width = 320) {
            try {
                look.render(clock.getElapsed());
                const c = document.createElement("canvas"), h = Math.round(width * canvas.height / Math.max(1, canvas.width));
                c.width = width; c.height = h;
                const g = c.getContext("2d");
                if (!g) return null;
                g.drawImage(canvas, 0, 0, width, h);
                return c.toDataURL("image/jpeg", 0.72);
            } catch { return null; }
        },
        // The body as it is now (Render API v2): root in the scene, each normalized humanoid bone's local rotation
        // (rest = identity, VRM 1.0 axes), expression weights and the camera. Enough to draw her exactly elsewhere.
        pose() {
            if (!vrm) return null;
            const bones = {};
            for (const [name, b] of Object.entries(vrm.humanoid?.normalizedHumanBones ?? {})) if (b?.node) bones[name] = b.node.quaternion.toArray().map(v => +v.toFixed(5));
            const hips = vrm.humanoid?.getNormalizedBoneNode("hips");
            return { root: { position: vrm.scene.position.toArray().map(v => +v.toFixed(4)), yaw: +(vrm.scene.rotation.y - baseYaw).toFixed(4) }, hips: hips ? hips.position.toArray().map(v => +v.toFixed(4)) : null, bones,
                expressions: Object.fromEntries([...face.weights].filter(([, w]) => w > 0.01).map(([n, w]) => [n, +w.toFixed(3)])),
                camera: { position: camera.position.toArray().map(v => +v.toFixed(4)), quaternion: camera.quaternion.toArray().map(v => +v.toFixed(5)), fov: camera.fov },
                // Things held and worn, where they are in the scene this frame.
                attached: [...held.map(h => ({ id: h.spec?.prop, kind: "hold", object: h.object })), ...worn.map(w => ({ id: w.id, kind: "wear", object: w.object }))].filter(a => a.id).map(a => ({ id: a.id, kind: a.kind,
                    position: a.object.position.toArray().map(v => +v.toFixed(4)), quaternion: a.object.quaternion.toArray().map(v => +v.toFixed(5)), scale: +a.object.scale.x.toFixed(4) })) };
        },
        setMoves(m) { defaultMoves = m?.walk ? m : null; },
        // Where the scene's places, cameras and clickable things are on the canvas now (CSS pixels), for an editor's
        // overlay (Kei Scene). Off-screen or behind the camera: visible false.
        marks() {
            if (!scene) return [];
            const v = new THREE.Vector3(), box = new THREE.Box3(), w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
            camera.updateMatrixWorld();
            const at = p => { v.copy(p).project(camera); return { x: +((v.x + 1) / 2 * w).toFixed(1), y: +((1 - v.y) / 2 * h).toFixed(1), visible: v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1.02 && Math.abs(v.y) <= 1.02 }; };
            const out = [];
            for (const a of scene.anchors.values()) out.push({ kind: "anchor", name: a.name, type: a.type, home: a === scene.home, ...at(a.position) });
            for (const c of scene.cameras.values()) out.push({ kind: "camera", name: c.name, current: framed === c, ...at(c.position) });
            for (const o of scene.objects) { box.setFromObject(o.node); const c = box.getCenter(new THREE.Vector3()); c.y = box.max.y; out.push({ kind: "object", id: o.id, label: o.label, role: o.role, ...at(c) }); }
            return out;
        },
        // Editing places (Kei Scene): where a screen point meets the floor at a height, and moving, adding or removing
        // a place for the picture now (the room file is written by the app; this only shows it at once).
        ground(clientX, clientY, height = 0) {
            const r = canvas.getBoundingClientRect(), n = new THREE.Vector2((clientX - r.left) / r.width * 2 - 1, -(clientY - r.top) / r.height * 2 + 1);
            const ray = new THREE.Raycaster(); ray.setFromCamera(n, camera);
            const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
            return hit ? hit.toArray().map(v => +v.toFixed(3)) : null;
        },
        editPlace(name, change) {
            if (!scene) return false;
            if (change === null) { const a = scene.anchors.get(name); scene.anchors.delete(name); if (a && scene.home === a) scene.home = scene.anchors.values().next().value ?? null; return Boolean(a); }
            const before = scene.anchors.get(name);
            const type = change.type ?? before?.type ?? /^anchor\.([a-z0-9-]+)\./.exec(name)?.[1] ?? "stand";
            const a = before ?? { name, type, position: new THREE.Vector3(), yaw: 0 };
            if (change.position) a.position.fromArray(change.position);
            if (Number.isFinite(change.yaw)) a.yaw = change.yaw;
            scene.anchors.set(name, a);
            if (placed?.[0] === a) place(a, placed[1]);
            return true;
        },
        // ---- the work's layout (Kei Scene edits it; Kei Desktop draws it). The props of placed things must be defined first.
        // ---- posing (Kei Model's pose and keyframe editor; docs/sdk/STUDIO-POSE.md)
        poseBegin: () => pose.begin(), poseEnd: () => { pose.end(); for (const r of rest) r.node.quaternion.copy(r.q); }, posing: () => pose.active(),
        poseGet: () => pose.get(), poseSet: p => pose.set(p), poseBone: (name, q) => pose.bone(name, q), poseBoneEuler: (name, deg) => pose.boneEuler(name, deg), poseBoneOf: name => pose.boneOf(name),
        poseFace: (name, w) => pose.face(name, w), poseReach: (end, at) => pose.reach(end, at), poseLook: at => pose.look(at), poseHips: at => pose.moveHips(at),
        poseDrag: (name, x, y) => pose.drag(name, x, y), poseHandles: () => pose.handles(), posePlay: (clip, t) => pose.play(clip, t), poseSample: (clip, t) => pose.sample(clip, t), poseRest: () => pose.rest(),
        setLayout: value => layout.set(value), layout: () => layout.get(), layoutPick: (x, y) => layout.pick(x, y),
        layoutMove: (kind, key, x, y, opts) => layout.move(kind, key, x, y, opts), layoutTurn: (kind, key, yaw, opts) => layout.turn(kind, key, yaw, opts),
        layoutRemove: (kind, key) => layout.remove(kind, key), layoutRestore: (kind, key) => layout.restore(kind, key), layoutAddItem: (prop, x, y) => layout.addItem(prop, x, y),
        layoutAddPlace: (type, x, y) => layout.addPlace(type, x, y), layoutItemSet: (key, patch) => layout.setItem(key, patch), route: (from, to) => layout.route(from, to),
        layoutResize: scale => layout.resize(scale), layoutSize: () => layout.size(), ...freeApi,
        // Shape keys of the character's meshes (for making one's own expressions): [{ name, meshes }].
        morphs: () => { const m = new Map(); vrm?.scene.traverse(o => { if (o.isMesh && o.morphTargetDictionary) for (const n of Object.keys(o.morphTargetDictionary)) m.set(n, (m.get(n) ?? 0) + 1); }); return [...m].map(([name, meshes]) => ({ name, meshes })); }, layoutSelect: (kind, key) => layout.select(kind, key),
        layoutPieces: () => layout.pieces(), layoutItems: () => layout.items(), layoutHidden: () => layout.hidden(), layoutOverlaps: () => layout.overlaps(),
        places: () => [...(scene?.anchors.values() ?? [])].map(a => ({ name: a.name, type: a.type, position: a.position.toArray().map(v => +v.toFixed(3)), yaw: +a.yaw.toFixed(4), home: a === scene.home })),
        // Look through one of the scene's cameras (until the next performance chooses its own).
        view(name) { const cam = scene?.cameras.get(name); if (!cam) return false; tracking = false; cut(cam); return true; },
        setTime, loadScene, setCharacter, defineMotion, defineProp, defineWearable, perform, converse, overlay: overlayClip, hastRig,
        // The fit of this character; applied at once, so the user sees it while adjusting.
        setFit(next) { fit = { ...fit, ...next }; if (placed) place(...placed); hold(lastHold); dress(); reselect(); if (face.name !== "neutral") setFace(face.name); tune(); return true; },
        wear(ids) { workWear = [...ids]; dress(); reselect(); return true; },
        attachedPick, attachedSelect, attachedDrag, attachedTargets, markPick, markPickArea, markPickShape, markLocate,
        attached: () => attachedNow().map(a => ({ kind: a.kind, id: a.id, target: a.target })),
        // Plays any loaded motion or pose for a moment, then the performance again: to see how it fits this body.
        tryMotion(id, seconds) { const m = clipOf(id); if (!m) return false; trying = { left: seconds ?? Math.min(8, Math.max(2, m.clip.duration)) }; play(id, !m.loop); return true; },
        body: () => JSON.parse(JSON.stringify(body)),
        expressions: () => Object.entries(vrm?.expressionManager?.expressionMap ?? {}).filter(([, e]) => !Array.isArray(e?._binds) || e._binds.length > 0).map(([n]) => n),
        face: setFace, gesture: setGesture, pick, resize, start, stop, step,
        setLook: spec => look.set(spec), looks: () => look.list(), lookSpec: () => look.spec(),
        objects: () => describe().objects, describe,
        snapshot: () => ({ model: "universal", frames: frame, running, scene: Boolean(scene), character: Boolean(vrm), motion: action?.userData?.id ?? null,
            hour, daylight: +daylight(hour).toFixed(2), talking: Boolean(talking), mode, step: seq ? { index: seq.i, phase: seq.phase } : null, seated, position: vrm ? vrm.scene.position.toArray().map(v => +v.toFixed(2)) : null, overlay: overlay ? { bones: overlay.bones.length, t: overlay.t } : null, holding: held.length, wearing: worn.length, trying: Boolean(trying), fit,
            faceWeights: Object.fromEntries([...face.weights].map(([n, w]) => [n, +w.toFixed(2)])),
            face: face.name, look: look.current(), camera: framed?.name ?? null, errors: errors.slice(), ...describe() }),
        dispose() { disposed = true; stop(); if (scene) dispose(scene.root); if (vrm) VRMUtils.deepDispose(vrm.scene); look.dispose(); screens.clear(); renderer.dispose(); },
        three: THREE, renderer, world, camera, vrm: () => vrm, 
    };
}
