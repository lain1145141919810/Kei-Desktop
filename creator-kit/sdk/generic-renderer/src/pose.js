// Posing a character by hand (docs/sdk/STUDIO-POSE.md): Kei Model's pose and keyframe editor, and agents through Kei
// Studio. While posing, the stage's motion layers stop and the normalized humanoid bones hold the pose given here
// (springs — hair, cloth — still move). Rotations are the VRM humanoid's normalized local rotations (rest = identity,
// the same for every VRM), so a pose or a clip made on one character means the same on another, and is what a VRM
// Animation (.vrma) stores.
//   pose = { hips: [x, y, z] (the hips' normalized position), bones: { name: [x, y, z, w] }, expressions: { name: weight } }
//   clip = { fps, loop, length, keys: [{ t, ...pose }] }
import * as THREE from "three";

export const BONES = ["hips", "spine", "chest", "upperChest", "neck", "head", "leftEye", "rightEye", "jaw",
    "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand", "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
    "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes", "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes",
    ...["Thumb", "Index", "Middle", "Ring", "Little"].flatMap(f => ["left", "right"].flatMap(s => (f === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"]).map(p => `${s}${f}${p}`)))];
// Two-bone chains moved by their end, and the way their middle joint bends when it was straight (local to the body).
const CHAINS = {
    leftHand: ["leftUpperArm", "leftLowerArm", "leftHand", [0, 0, -1]], rightHand: ["rightUpperArm", "rightLowerArm", "rightHand", [0, 0, -1]],
    leftFoot: ["leftUpperLeg", "leftLowerLeg", "leftFoot", [0, 0, 1]], rightFoot: ["rightUpperLeg", "rightLowerLeg", "rightFoot", [0, 0, 1]],
};
const HANDLES = { hips: "move", head: "look", leftHand: "ik", rightHand: "ik", leftFoot: "ik", rightFoot: "ik", spine: "fk", chest: "fk", neck: "fk",
    leftShoulder: "fk", rightShoulder: "fk", leftUpperArm: "fk", rightUpperArm: "fk", leftLowerArm: "fk", rightLowerArm: "fk",
    leftUpperLeg: "fk", rightUpperLeg: "fk", leftLowerLeg: "fk", rightLowerLeg: "fk" };

const q4 = q => [+q.x.toFixed(5), +q.y.toFixed(5), +q.z.toFixed(5), +q.w.toFixed(5)];
const isQuat = v => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite);

// host: { vrm() → VRM | null, camera, canvas }
export function createPose(host) {
    let on = false;
    const held = new Map();        // bone → Quaternion (what the pose says)
    const hips = new THREE.Vector3();
    const faces = new Map();
    const node = name => host.vrm()?.humanoid?.getNormalizedBoneNode(name) ?? null;
    const restHips = () => new THREE.Vector3().fromArray(host.vrm()?.humanoid?.normalizedRestPose?.hips?.position ?? [0, 0.9, 0]);

    // Takes the body as it is now (the motion's pose) and holds it.
    function begin() {
        const vrm = host.vrm();
        if (!vrm) return false;
        held.clear(); faces.clear();
        for (const b of BONES) { const n = node(b); if (n) held.set(b, n.quaternion.clone()); }
        hips.copy(node("hips")?.position ?? restHips());
        for (const [n, e] of Object.entries(vrm.expressionManager?.expressionMap ?? {})) { const w = e.weight ?? 0; if (w > 0.001 && !/blink/i.test(n)) faces.set(n, w); }
        on = true;
        return true;
    }
    function end() { on = false; }
    // Each frame while posing (instead of the motion layers).
    function apply() {
        const vrm = host.vrm();
        if (!on || !vrm) return;
        for (const [b, q] of held) node(b)?.quaternion.copy(q);
        node("hips")?.position.copy(hips);
        const em = vrm.expressionManager;
        if (em) for (const n of Object.keys(em.expressionMap ?? {})) em.setValue(n, faces.get(n) ?? 0);
    }
    const sync = () => { apply(); host.vrm()?.scene.updateMatrixWorld(true); };

    function get() {
        const bones = {};
        for (const [b, q] of held) if (Math.abs(q.w) < 0.99999) bones[b] = q4(q);
        return { hips: hips.toArray().map(v => +v.toFixed(4)), bones, expressions: Object.fromEntries([...faces].map(([n, w]) => [n, +w.toFixed(3)])) };
    }
    function set(p) {
        if (!p || typeof p !== "object") return false;
        for (const b of BONES) { const n = node(b); if (!n) continue; const q = p.bones?.[b]; held.set(b, isQuat(q) ? new THREE.Quaternion(...q).normalize() : new THREE.Quaternion()); }
        hips.copy(Array.isArray(p.hips) && p.hips.length === 3 && p.hips.every(Number.isFinite) ? new THREE.Vector3(...p.hips) : restHips());
        faces.clear();
        for (const [n, w] of Object.entries(p.expressions ?? {})) if (Number.isFinite(w) && w > 0) faces.set(n, Math.min(1, w));
        sync();
        return true;
    }
    function bone(name, q) { if (!held.has(name) || !isQuat(q)) return false; held.set(name, new THREE.Quaternion(...q).normalize()); sync(); return true; }
    // Turns one bone by Euler degrees in its own (normalized) axes — what Kei Model's sliders do.
    function boneEuler(name, deg) {
        if (!held.has(name) || !Array.isArray(deg)) return false;
        held.set(name, new THREE.Quaternion().setFromEuler(new THREE.Euler(...deg.map(d => (Number(d) || 0) * Math.PI / 180), "XYZ")));
        sync();
        return true;
    }
    function boneOf(name) { const q = held.get(name); if (!q) return null; const e = new THREE.Euler().setFromQuaternion(q, "XYZ"); return [e.x, e.y, e.z].map(v => Math.round(v * 180 / Math.PI)); }
    function face(name, w) { if (!Number.isFinite(w)) return false; if (w <= 0) faces.delete(name); else faces.set(name, Math.min(1, w)); sync(); return true; }

    // ---- moving an end (hand or foot) to a point: two bones, solved exactly (law of cosines), the bend kept in its plane
    const wp = n => n.getWorldPosition(new THREE.Vector3());
    function setWorld(name, worldQ) {
        const n = node(name), parent = n.parent.getWorldQuaternion(new THREE.Quaternion());
        held.set(name, parent.invert().multiply(worldQ).normalize());
        sync();
    }
    function reach(end, target) {
        const c = CHAINS[end];
        if (!c || !host.vrm()) return false;
        sync();
        const [U, L, E] = c.map(node);
        if (!U || !L || !E) return false;
        const t = new THREE.Vector3(...target);
        const a = wp(U), b = wp(L), e = wp(E);
        const l1 = a.distanceTo(b), l2 = b.distanceTo(e);
        const d = THREE.MathUtils.clamp(a.distanceTo(t), Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
        // The bend: the plane the limb is in now, or (straight) the body's own forward or backward.
        let n = new THREE.Vector3().subVectors(a, b).cross(new THREE.Vector3().subVectors(e, b));
        if (n.lengthSq() < 1e-8) {
            const body = host.vrm().scene.getWorldQuaternion(new THREE.Quaternion());
            const pole = new THREE.Vector3(...c[3]).applyQuaternion(body);
            n = new THREE.Vector3().subVectors(a, b).cross(pole);
        }
        n.normalize();
        const now = new THREE.Vector3().subVectors(a, b).angleTo(new THREE.Vector3().subVectors(e, b));
        const want = Math.acos(THREE.MathUtils.clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));
        setWorld(c[1], new THREE.Quaternion().setFromAxisAngle(n, want - now).multiply(L.getWorldQuaternion(new THREE.Quaternion())));
        const e2 = wp(E), a2 = wp(U);
        const swing = new THREE.Quaternion().setFromUnitVectors(e2.sub(a2).normalize(), t.clone().sub(a2).normalize());
        setWorld(c[0], swing.multiply(U.getWorldQuaternion(new THREE.Quaternion())));
        return true;
    }
    // The head (40 % of it in the neck) turned to look at a point.
    function look(target) {
        const head = node("head"), neck = node("neck");
        if (!head) return false;
        sync();
        const t = new THREE.Vector3(...target), from = wp(head);
        const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(host.vrm().scene.getWorldQuaternion(new THREE.Quaternion()));
        let want = new THREE.Quaternion().setFromUnitVectors(forward, t.sub(from).normalize());
        const angle = 2 * Math.acos(Math.min(1, Math.abs(want.w)));
        if (angle > 1.2) want = new THREE.Quaternion().slerp(want, 1.2 / angle);
        const body = host.vrm().scene.getWorldQuaternion(new THREE.Quaternion());
        if (neck) setWorld("neck", new THREE.Quaternion().slerp(want, 0.4).multiply(body));
        setWorld("head", want.multiply(body));
        return true;
    }
    function moveHips(target) {
        const h = node("hips");
        if (!h) return false;
        hips.copy(h.parent.worldToLocal(new THREE.Vector3(...target)));
        sync();
        return true;
    }
    // Where a screen point meets the plane through a body point facing the camera (dragging a handle).
    function onScreenPlane(clientX, clientY, through) {
        const r = host.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((clientX - r.left) / r.width * 2 - 1, -(clientY - r.top) / r.height * 2 + 1), host.camera);
        const normal = host.camera.getWorldDirection(new THREE.Vector3());
        const p = ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(...through)), new THREE.Vector3());
        return p ? p.toArray() : null;
    }
    // A handle dragged to a screen point: an end reaches, the head looks, the hips move.
    function drag(name, clientX, clientY) {
        const n = node(name);
        if (!on || !n) return false;
        const p = onScreenPlane(clientX, clientY, wp(n).toArray());
        if (!p) return false;
        if (HANDLES[name] === "ik") return reach(name, p);
        if (HANDLES[name] === "move") return moveHips(p);
        // The head looks at the dragged point brought a metre toward the camera (drag left: she looks left).
        if (HANDLES[name] === "look") { const q = new THREE.Vector3(...p); return look(q.add(new THREE.Vector3().subVectors(host.camera.position, q).setLength(1)).toArray()); }
        return false;
    }
    // The handles on the canvas now (CSS pixels): what Kei Model draws over the picture.
    function handles() {
        const vrm = host.vrm();
        if (!vrm) return [];
        sync();
        const cam = host.camera, w = host.canvas.clientWidth || host.canvas.width, h = host.canvas.clientHeight || host.canvas.height, v = new THREE.Vector3();
        cam.updateMatrixWorld();
        return Object.entries(HANDLES).map(([name, kind]) => {
            const n = node(name); if (!n) return null;
            v.copy(wp(n)).project(cam);
            return { name, kind, x: +((v.x + 1) / 2 * w).toFixed(1), y: +((1 - v.y) / 2 * h).toFixed(1), visible: v.z > -1 && v.z < 1 };
        }).filter(Boolean);
    }

    // ---- clips: keys in time, played back by slerp (a preview; the same keys are written to a VRMA)
    function sample(clip, t) {
        const keys = (clip?.keys ?? []).filter(k => Number.isFinite(k.t)).sort((a, b) => a.t - b.t);
        if (!keys.length) return null;
        const length = Math.max(clip.length ?? 0, keys.at(-1).t);
        if (clip.loop && length > 0) t = ((t % length) + length) % length;
        let i = keys.findIndex(k => k.t > t);
        if (i < 0) return keys.at(-1);
        if (i === 0) return keys[0];
        const A = keys[i - 1], B = keys[i], f = (t - A.t) / Math.max(1e-6, B.t - A.t);
        const bones = {};
        for (const b of new Set([...Object.keys(A.bones ?? {}), ...Object.keys(B.bones ?? {})])) {
            const qa = new THREE.Quaternion(...(A.bones?.[b] ?? [0, 0, 0, 1])), qb = new THREE.Quaternion(...(B.bones?.[b] ?? [0, 0, 0, 1]));
            bones[b] = q4(qa.slerp(qb, f));
        }
        const lerp = (x, y) => x + (y - x) * f;
        const ha = A.hips ?? B.hips, hb = B.hips ?? A.hips;
        const expressions = {};
        for (const n of new Set([...Object.keys(A.expressions ?? {}), ...Object.keys(B.expressions ?? {})])) expressions[n] = lerp(A.expressions?.[n] ?? 0, B.expressions?.[n] ?? 0);
        return { hips: ha && hb ? ha.map((v, k) => lerp(v, hb[k])) : undefined, bones, expressions };
    }
    function play(clip, t) { const p = sample(clip, t); return p ? set(p) : false; }
    // What a VRMA needs of this body: each bone's rest position relative to its humanoid parent.
    function rest() {
        const r = host.vrm()?.humanoid?.normalizedRestPose ?? {};
        return Object.fromEntries(Object.entries(r).filter(([b]) => BONES.includes(b)).map(([b, v]) => [b, (v.position ?? [0, 0, 0]).map(x => +x.toFixed(4))]));
    }

    return { begin, end, apply, active: () => on, get, set, bone, boneEuler, boneOf, face, reach, look, moveHips, drag, handles, sample, play, rest };
}
