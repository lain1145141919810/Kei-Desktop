"use strict";
// A room GLB's furniture, read from its JSON alone (no drawing): each top-level node's box from the meshes' POSITION
// bounds (glTF requires min/max there), its lights and the places, grouped into pieces by the rule the renderer uses
// (app/src/renderer/stage/pieces.js). Kei Studio's core lists these for agents and checks layouts with them.
const { readGlb } = require("../main/glb-edit");
const P = require("../renderer/stage/pieces.js");

function mul(a, b) {
    const o = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
}
function local(node) {
    if (Array.isArray(node.matrix) && node.matrix.length === 16) return node.matrix.slice();
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = node.scale ?? [1, 1, 1], [tx, ty, tz] = node.translation ?? [0, 0, 0];
    return [
        (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
        2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
        2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
        tx, ty, tz, 1,
    ];
}
const apply = (m, p) => [0, 1, 2].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);

// → { nodes, anchors, grouped } for the room's default scene.
function roomPieces(bytes) {
    const { json } = readGlb(bytes);
    const scene = json.scenes?.[json.scene ?? 0];
    const nodes = [], anchors = [];
    (scene?.nodes ?? []).forEach((top, id) => {
        const n = json.nodes?.[top];
        if (!n) return;
        let box = null, light = false, position = null, yaw = 0;
        const walk = (index, parent, depth) => {
            const node = json.nodes?.[index];
            if (!node || depth > 32) return;
            const m = mul(parent, local(node));
            if (index === top) { position = [m[12], m[13], m[14]]; yaw = Math.atan2(m[8], m[10]); }   // she faces local +Z
            if (node.extensions?.KHR_lights_punctual) light = true;
            if (node.mesh !== undefined) for (const prim of json.meshes?.[node.mesh]?.primitives ?? []) {
                const a = json.accessors?.[prim.attributes?.POSITION];
                if (!a?.min || !a?.max) continue;
                for (const x of [a.min[0], a.max[0]]) for (const y of [a.min[1], a.max[1]]) for (const z of [a.min[2], a.max[2]]) {
                    const p = apply(m, [x, y, z]);
                    box = box ? { min: box.min.map((v, i) => Math.min(v, p[i])), max: box.max.map((v, i) => Math.max(v, p[i])) } : { min: p, max: [...p] };
                }
            }
            for (const c of node.children ?? []) walk(c, m, depth + 1);
        };
        walk(top, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 0);
        const name = String(n.name ?? "");
        nodes.push({ id, name, extras: n.extras ?? {}, mesh: Boolean(box), light, box, position });
        if (/^anchor\.[a-z][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9_-]{0,47}$/i.test(name) || /^spot\./i.test(name)) anchors.push({ name, position, yaw });
    });
    return { nodes, anchors, grouped: P.group(nodes, anchors) };
}

module.exports = { roomPieces };
