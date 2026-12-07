"use strict";
// A room made from a few numbers (docs/sdk/STUDIO-LAYOUT.md "部屋を作る"): width, depth, height, shape (rect | L),
// windows, colours. Written as a glTF binary Kei reads like any room: floor, walls (kei_fixed), windows (kei_window),
// a place to stand and one by the window, a camera, the sun and a lamp. The same numbers always give the same names
// (floor, wall.1 …, window.1 …), so a room made again at another size keeps the works' layouts that name its pieces.
const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
const num = (v, a, b, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
const rgb = (hex, d) => /^#[0-9a-f]{6}$/i.test(hex ?? "") ? [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2) : d;

function clean(spec = {}) {
    return { title: String(spec.title ?? "わたしの部屋").slice(0, 60), shape: spec.shape === "L" ? "L" : "rect",
        width: num(spec.width, 2, 12, 5), depth: num(spec.depth, 2, 12, 4), height: num(spec.height, 2.2, 5, 2.7), windows: Math.round(num(spec.windows, 0, 4, 1)),
        floor: /^#[0-9a-f]{6}$/i.test(spec.floor ?? "") ? spec.floor : "#b08a64", wall: /^#[0-9a-f]{6}$/i.test(spec.wall ?? "") ? spec.wall : "#efe9df" };
}

// The floor's outline (axis-aligned), counter-clockwise seen from above, centred on the origin.
function outline(s) {
    const w = s.width / 2, d = s.depth / 2;
    if (s.shape !== "L") return [[-w, -d], [w, -d], [w, d], [-w, d]];
    const cw = s.width * 0.4, cd = s.depth * 0.45;            // the back-right corner is cut away
    return [[-w, -d], [w - cw, -d], [w - cw, -d + cd], [w, -d + cd], [w, d], [-w, d]];
}

function makeRoom(raw) {
    const s = clean(raw), T = 0.1;
    const nodes = [], meshes = [], materials = [], chunks = [], views = [], accessors = [];
    let offset = 0;
    const put = (array, type, target, extra = {}) => {
        const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
        chunks.push(bytes); const pad = (4 - (bytes.length % 4)) % 4; if (pad) chunks.push(Buffer.alloc(pad));
        views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
        offset += bytes.length + pad;
        accessors.push({ bufferView: views.length - 1, componentType: array instanceof Uint16Array ? 5123 : 5126, count: array.length / ({ SCALAR: 1, VEC3: 3 }[type]), type, ...extra });
        return accessors.length - 1;
    };
    const material = (name, color, extra = {}) => { materials.push({ name, pbrMetallicRoughness: { baseColorFactor: [...color, 1], metallicFactor: 0, roughnessFactor: 0.85 }, ...extra }); return materials.length - 1; };
    const M = { floor: material("floor", rgb(s.floor)), wall: material("wall", rgb(s.wall)),
        window: material("window", [0.85, 0.92, 1], { emissiveFactor: [0.9, 0.95, 1] }), frame: material("frame", [0.25, 0.22, 0.2]) };
    // A box mesh (24 vertices with their own normals).
    function box(name, min, max, mat, extras) {
        const p = [], n = [], idx = [];
        const faces = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];
        for (const [axis, sign] of faces) {
            const u = (axis + 1) % 3, v = (axis + 2) % 3, base = p.length / 3;
            for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
                const q = [0, 0, 0];
                q[axis] = sign > 0 ? max[axis] : min[axis]; q[u] = a ? max[u] : min[u]; q[v] = b ? max[v] : min[v];
                p.push(...q); const nn = [0, 0, 0]; nn[axis] = sign; n.push(...nn);
            }
            idx.push(...(sign > 0 ? [base, base + 1, base + 2, base, base + 2, base + 3] : [base, base + 2, base + 1, base, base + 3, base + 2]));
        }
        const pos = new Float32Array(p);
        const posA = put(pos, "VEC3", 34962, { min: [...min], max: [...max] }), norA = put(new Float32Array(n), "VEC3", 34962), idxA = put(new Uint16Array(idx), "SCALAR", 34963);
        meshes.push({ name, primitives: [{ attributes: { POSITION: posA, NORMAL: norA }, indices: idxA, material: mat }] });
        nodes.push({ name, mesh: meshes.length - 1, ...(extras ? { extras } : {}) });
    }
    const empty = (name, at, yaw = 0, extra = {}) => nodes.push({ name, translation: at, rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], ...extra });
    const poly = outline(s);
    // Floor: one slab per rectangle of the outline (one for rect, two for L), as one piece "floor".
    const xs = [...new Set(poly.map(p => p[0]))].sort((a, b) => a - b), zs = [...new Set(poly.map(p => p[1]))].sort((a, b) => a - b);
    const inside = (x, z) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
    let slab = 0;
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) if (inside((xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2))
        box(slab++ ? `floor.${String(slab).padStart(3, "0")}` : "floor", [xs[i], -0.1, zs[j]], [xs[i + 1], 0, zs[j + 1]], M.floor, { kei_fixed: true });
    // Walls along each edge, outside the floor; the first long wall at the back gets the windows.
    const edges = poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
    const back = edges.findIndex(([a, b]) => a[1] === b[1] && a[1] === Math.min(...poly.map(p => p[1])));
    edges.forEach(([a, b], i) => {
        const horizontal = a[1] === b[1], lo = Math.min(horizontal ? a[0] : a[1], horizontal ? b[0] : b[1]) - T, hi = Math.max(horizontal ? a[0] : a[1], horizontal ? b[0] : b[1]) + T;
        // Outside: the floor is to the left of a counter-clockwise edge.
        const dir = horizontal ? Math.sign(b[0] - a[0]) : Math.sign(b[1] - a[1]), out = horizontal ? -dir : dir;
        const c = horizontal ? a[1] : a[0], from = out > 0 ? c : c - T, to = out > 0 ? c + T : c;
        const min = horizontal ? [lo, 0, from] : [from, 0, lo], max = horizontal ? [hi, s.height, to] : [to, s.height, hi];
        box(`wall.${i + 1}`, min, max, M.wall, { kei_fixed: true });
        if (i === back && s.windows) {
            const span = hi - lo - 2 * T, wide = Math.min(1.4, span / (s.windows + 1) * 0.8);
            for (let k = 0; k < s.windows; k++) {
                const x = lo + T + span * (k + 1) / (s.windows + 1);
                box(`window.${k + 1}`, [x - wide / 2, 0.9, c - 0.02], [x + wide / 2, Math.min(s.height - 0.3, 2.3), c + 0.02 + (out > 0 ? 0 : 0)], M.window, { kei_window: true, kei_fixed: true });
            }
        }
    });
    // Places, a camera looking in, the sun through the windows and a lamp.
    const minZ = Math.min(...poly.map(p => p[1])), maxZ = Math.max(...poly.map(p => p[1]));
    empty("anchor.stand.home", [0, 0, +((minZ + maxZ) / 2 + s.depth * 0.1).toFixed(3)], 0);
    if (s.windows) empty("anchor.window.view", [+(edges[back][0][0] + (edges[back][1][0] - edges[back][0][0]) / (s.windows + 1)).toFixed(3), 0, +(minZ + 0.7).toFixed(3)], Math.PI);
    // From the front corner, high: the whole room and her in it.
    const eye = [-(s.width / 2 - 0.25), Math.min(2.2, s.height - 0.25), maxZ - 0.25], target = [0.2, 0.8, (minZ + maxZ) / 2];
    const f = target.map((v, i) => v - eye[i]), fl = Math.hypot(...f), z = f.map(v => -v / fl);
    const x = [z[2], 0, -z[0]].map(v => v / Math.hypot(z[2], z[0])), y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    const tr = x[0] + y[1] + z[2];
    let q;
    if (tr > 0) { const k = Math.sqrt(tr + 1) * 2; q = [(y[2] - z[1]) / k, (z[0] - x[2]) / k, (x[1] - y[0]) / k, k / 4]; }
    else if (x[0] > y[1] && x[0] > z[2]) { const k = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2; q = [k / 4, (y[0] + x[1]) / k, (z[0] + x[2]) / k, (y[2] - z[1]) / k]; }
    else if (y[1] > z[2]) { const k = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2; q = [(y[0] + x[1]) / k, k / 4, (z[1] + y[2]) / k, (z[0] - x[2]) / k]; }
    else { const k = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2; q = [(z[0] + x[2]) / k, (z[1] + y[2]) / k, k / 4, (x[1] - y[0]) / k]; }
    nodes.push({ name: "camera.main", translation: eye, rotation: q, camera: 0 });
    nodes.push({ name: "Sun", translation: [0, s.height + 3, minZ - 2], rotation: [-0.38, 0, 0, 0.925], extensions: { KHR_lights_punctual: { light: 0 } }, extras: { kei_light: "sun" } });
    nodes.push({ name: "Lamp", translation: [0, s.height - 0.3, (minZ + maxZ) / 2], extensions: { KHR_lights_punctual: { light: 1 } }, extras: { kei_light: "lamp" } });
    const bin = Buffer.concat(chunks);
    const json = {
        asset: { version: "2.0", generator: "Kei Studio room maker" }, extensionsUsed: ["KHR_lights_punctual"],
        extensions: { KHR_lights_punctual: { lights: [{ type: "directional", intensity: 3, color: [1, 0.97, 0.92] }, { type: "point", intensity: 25, color: [1, 0.86, 0.7], range: 12 }] } },
        scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes, materials, cameras: [{ type: "perspective", perspective: { yfov: 0.75, znear: 0.05, zfar: 100, aspectRatio: 1.6 } }],
        buffers: [{ byteLength: bin.length }], bufferViews: views, accessors, extras: { kei_room: s },
    };
    let text = Buffer.from(JSON.stringify(json), "utf8");
    if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - (text.length % 4), 0x20)]);
    const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
    head.write("glTF", 0, "latin1"); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
    jh.writeUInt32LE(text.length, 0); jh.writeUInt32LE(0x4e4f534a, 4); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
    if (!nodes.some(n => n.name === "floor")) throw fail("room_invalid");
    return { bytes: Buffer.concat([head, jh, text, bh, bin]), spec: s };
}

module.exports = { makeRoom, cleanRoom: clean, outline };
