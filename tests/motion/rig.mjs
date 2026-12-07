// The shipped VRM's rest rig, as the renderer's motionRig() reports it (normalized, VRM 1.0).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const HAST = path.join(ROOT, "assets/HAST-SEC");
export const PLUGIN = path.join(ROOT, "data/kei-host/plugins/kei.hastsec");
export async function loadRig(THREE, bones) {
    const art = path.join(ROOT, "app/src/renderer/character/character-art");
    const file = JSON.parse(fs.readFileSync(path.join(art, "index.json"))).vrm.file;
    const bytes = fs.readFileSync(path.join(art, file));
    const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    const nodes = gltf.nodes.map(n => { const o = new THREE.Object3D(); if (n.matrix) { o.matrix.fromArray(n.matrix); o.matrix.decompose(o.position, o.quaternion, o.scale); }
        if (n.translation) o.position.fromArray(n.translation); if (n.rotation) o.quaternion.fromArray(n.rotation); if (n.scale) o.scale.fromArray(n.scale); return o; });
    gltf.nodes.forEach((n, i) => (n.children ?? []).forEach(c => nodes[i].add(nodes[c])));
    const scene = new THREE.Object3D(); gltf.scenes[gltf.scene ?? 0].nodes.forEach(i => scene.add(nodes[i])); scene.updateMatrixWorld(true);
    const human = gltf.extensions.VRMC_vrm.humanoid.humanBones;
    const list = bones.map(name => nodes[human[name].node]);
    const world = list.map(o => o.getWorldPosition(new THREE.Vector3()));
    const at = new Map(list.map((o, i) => [o, i]));
    const parents = list.map(o => { let p = o.parent; while (p && !at.has(p)) p = p.parent; return at.get(p) ?? -1; });
    return { bones, parents, offsets: world.map((w, i) => (parents[i] < 0 ? w : w.clone().sub(world[parents[i]])).toArray()), neutral: bones.map(() => [0, 0, 0, 1]), baseQ: [0, 0, 0, 1], baseP: [0, 0, 0] };
}
