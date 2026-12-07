// Things a plugin lets the character wear. A thing is described by plain numbers (accessorySpec), never by code or files;
// the shapes are built here and painted with the character's own toon material, so they stand in the same light.
// See docs/PLUGIN-STAGE.md for the format.
import { I as Group, N as Float32BufferAttribute, P as BufferGeometry, U as Mesh } from "./character-code/chunk-73ZBWHD6.js";

export const BONES = ["head", "neck", "chest", "leftHand", "rightHand"];
const LIMIT = 4, MAX_THINGS = 4, MAX_PARTS = 24, MAX_POINTS = 32;
const number = (v, low, high, or) => (v === undefined && or !== undefined ? or : typeof v === "number" && Number.isFinite(v) && v >= low && v <= high ? v : bad());
function bad() { throw new Error("invalid_accessory"); }
const plain = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : bad());
const only = (v, keys) => (Object.keys(plain(v)).some((k) => !keys.includes(k)) ? bad() : v);
const triple = (v, low = -LIMIT, high = LIMIT, or) => (v === undefined && or ? or : Array.isArray(v) && v.length === 3 ? v.map((x) => number(x, low, high)) : bad());
const color = (v) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : bad());

/** A bounded copy of what a plugin sent, or an error. Lengths are in head widths (half the width of the head = 1). */
export function accessorySpec(raw) {
    if (!Array.isArray(raw) || raw.length > MAX_THINGS) bad();
    return raw.map((thing) => {
        only(thing, ["bone", "parts"]);
        if (!BONES.includes(thing.bone)) bad();
        return { bone: thing.bone, parts: partsSpec(thing.parts) };
    });
}
export const SPOTS = ["desk", "counter", "shelf"], FINISHES = ["matte", "laminate", "metal", "ceramic"];
/** Things that stand in the room and can be clicked. Lengths in 10 cm; the origin is where it stands, z towards the room. */
export function propSpec(raw) {
    if (!Array.isArray(raw) || raw.length > 3 || new Set(raw.map((p) => p?.id)).size !== raw.length || new Set(raw.map((p) => p?.spot)).size !== raw.length) bad();
    return raw.map((prop) => {
        only(prop, ["id", "spot", "label", "parts"]);
        if (typeof prop.id !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(prop.id) || !SPOTS.includes(prop.spot) || typeof prop.label !== "string" || !prop.label.trim() || prop.label.length > 40) bad();
        const spec = { id: prop.id, spot: prop.spot, label: prop.label.trim(), parts: partsSpec(prop.parts) };
        // It stays on its place: 50 cm wide and deep, 40 cm high at most, and on the surface.
        for (const s of shapes(spec)) for (let i = 0; i < s.xyz.length; i += 3) if (Math.abs(s.xyz[i]) > 2.5 || Math.abs(s.xyz[i + 2]) > 2.5 || s.xyz[i + 1] < -.02 || s.xyz[i + 1] > 4) bad();
        return spec;
    });
}
function partsSpec(parts) {
        if (!Array.isArray(parts) || !parts.length || parts.length > MAX_PARTS) bad();
        return parts.map((p) => {
            const common = { finish: p?.finish === undefined ? "matte" : FINISHES.includes(p.finish) ? p.finish : bad(), color: color(p?.color), glow: number(p.glow, 0, 1, 0), mirror: p.mirror === undefined ? false : typeof p.mirror === "boolean" ? p.mirror : bad(), shape: p.shape };
            if (p.shape === "solid") {
                only(p, ["shape", "color", "glow", "finish", "mirror", "at", "turn", "size", "square"]);
                return { ...common, at: triple(p.at, -LIMIT, LIMIT, [0, 0, 0]), turn: triple(p.turn, -360, 360, [0, 0, 0]), size: triple(p.size, .004, LIMIT), square: triple(p.square === undefined ? [0, 0, 0] : [...(Array.isArray(p.square) ? p.square : bad()), 0].slice(0, 3), 0, .95).slice(0, 2) };
            }
            if (p.shape === "tube") {
                only(p, ["shape", "color", "glow", "finish", "mirror", "path", "width", "thick", "closed"]);
                if (!Array.isArray(p.path) || p.path.length < 2 || p.path.length > MAX_POINTS) bad();
                return { ...common, path: p.path.map((q) => triple(q)), width: number(p.width, .004, 2), thick: number(p.thick, .004, 2), closed: p.closed === undefined ? false : typeof p.closed === "boolean" ? p.closed : bad() };
            }
            return bad();
        });
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
const power = (x, e) => Math.sign(x) * Math.abs(x) ** e;
function turned([x, y, z], [ax, ay, az]) {
    const r = Math.PI / 180, c = [ax, ay, az].map((a) => Math.cos(a * r)), s = [ax, ay, az].map((a) => Math.sin(a * r));
    [y, z] = [y * c[0] - z * s[0], y * s[0] + z * c[0]];
    [x, z] = [x * c[1] + z * s[1], -x * s[1] + z * c[1]];
    return [x * c[2] - y * s[2], x * s[2] + y * c[2], z];
}
// A ball whose sides can be squared: round, a pill, a disc or a box with soft edges.
function solid(p) {
    const U = 36, V = 18, xyz = [], normal = [], index = [], e1 = 1 - p.square[0], e2 = 1 - p.square[1], [a, b, c] = p.size;
    for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
        const v = -Math.PI / 2 + Math.PI * j / V, u = 2 * Math.PI * i / U, cv = Math.cos(v), sv = Math.sin(v), cu = Math.cos(u), su = Math.sin(u);
        const at = [a * power(sv, e1), b * power(cv, e1) * power(su, e2), c * power(cv, e1) * power(cu, e2)];
        const n = unit([power(sv, 2 - e1) / a, power(cv, 2 - e1) * power(su, 2 - e2) / b, power(cv, 2 - e1) * power(cu, 2 - e2) / c]);
        const q = turned(at, p.turn);
        xyz.push(q[0] + p.at[0], q[1] + p.at[1], q[2] + p.at[2]);
        normal.push(...turned(n, p.turn));
        if (i < U && j < V) { const k = j * (U + 1) + i; index.push(k, k + U + 2, k + 1, k, k + U + 1, k + U + 2); }
    }
    return { xyz, normal, index };
}
// A band along a path; it lies flat against what the path goes around (the origin).
function tube(p) {
    const around = 14, pts = p.path, n = pts.length, fine = [], at = (i) => (p.closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
    for (let i = 0; i < (p.closed ? n : n - 1); i++) for (let k = 0; k < 6; k++) {
        const t = k / 6, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
        fine.push([0, 1, 2].map((m) => .5 * (2 * b[m] + (c[m] - a[m]) * t + (2 * a[m] - 5 * b[m] + 4 * c[m] - d[m]) * t * t + (3 * b[m] - a[m] - 3 * c[m] + d[m]) * t ** 3)));
    }
    if (!p.closed) fine.push(at(n - 1));
    const m = fine.length, xyz = [], normal = [], index = [];
    const rows = [];
    fine.forEach((q, i) => {
        const before = fine[p.closed ? (i - 1 + m) % m : Math.max(0, i - 1)], after = fine[p.closed ? (i + 1) % m : Math.min(m - 1, i + 1)], along = unit(sub(after, before));
        let out = sub(q, along.map((x) => x * dot(q, along)));
        if (Math.hypot(...out) < 1e-6) out = cross(along, [0, 0, 1]);
        out = unit(out);
        rows.push({ q, out, side: unit(cross(along, out)), end: 1 });
    });
    if (!p.closed) { rows.unshift({ ...rows[0], end: 0 }); rows.push({ ...rows.at(-1), end: 0 }); }
    const R = rows.length + (p.closed ? 1 : 0);
    for (let r = 0; r < R; r++) {
        const { q, out, side, end } = rows[r % rows.length];
        for (let i = 0; i <= around; i++) {
            const a = 2 * Math.PI * i / around, c = power(Math.cos(a), .6), s = power(Math.sin(a), .6);
            xyz.push(...[0, 1, 2].map((k) => q[k] + end * (side[k] * c * p.width / 2 + out[k] * s * p.thick / 2)));
            normal.push(...unit([0, 1, 2].map((k) => side[k] * power(Math.cos(a), 1.4) / p.width + out[k] * power(Math.sin(a), 1.4) / p.thick)));
            if (i < around && r < R - 1) { const k = r * (around + 1) + i; index.push(k, k + around + 2, k + around + 1, k, k + 1, k + around + 2); }
        }
    }
    return { xyz, normal, index };
}
function mirrored(g) {
    return { xyz: g.xyz.map((v, i) => (i % 3 ? v : -v)), normal: g.normal.map((v, i) => (i % 3 ? v : -v)), index: g.index.map((_, i) => g.index[i - i % 3 + [0, 2, 1][i % 3]]) };
}
// Triangles face the way their normals point.
function outward({ xyz, normal, index }) {
    const P = (i) => xyz.slice(3 * i, 3 * i + 3), N = (i) => normal.slice(3 * i, 3 * i + 3);
    for (let t = 0; t < index.length; t += 3) {
        const [a, b, c] = [index[t], index[t + 1], index[t + 2]], face = cross(sub(P(b), P(a)), sub(P(c), P(a))), mean = [0, 1, 2].map((k) => N(a)[k] + N(b)[k] + N(c)[k]);
        if (dot(face, mean) < 0) { index[t + 1] = c; index[t + 2] = b; }
    }
    return { xyz, normal, index };
}
/** Parts of one colour as one shape: [{ color, glow, xyz, normal, index }]. */
export function shapes(thing) {
    const kinds = new Map();
    for (const p of thing.parts) {
        const one = outward(p.shape === "solid" ? solid(p) : tube(p)), key = p.color + "/" + p.glow + "/" + p.finish;
        for (const g of p.mirror ? [one, mirrored(one)] : [one]) {
            const k = kinds.get(key) ?? { color: p.color, glow: p.glow, finish: p.finish, xyz: [], normal: [], index: [] }, base = k.xyz.length / 3;
            kinds.set(key, k);
            for (const v of g.xyz) k.xyz.push(v);
            for (const v of g.normal) k.normal.push(v);
            for (const v of g.index) k.index.push(v + base);
        }
    }
    return [...kinds.values()];
}

/**
 * What the character wears. bone(name): the bone of the model; fit(name): { at, unit, turn } where on it and how large;
 * cloth: the toon material that is copied; dress: registers a material with the light of the room.
 */
export function createWardrobe({ bone, fit, cloth, dress, line }) {
    const worn = new Map();
    let moving = [];
    function drop(id) {
        for (const g of worn.get(id) ?? []) {
            g.removeFromParent();
            g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
        }
        worn.delete(id);
        moving = moving.filter((m) => m.id !== id);
    }
    return {
        wear(id, things, animate = true) {
            drop(id);
            const groups = [];
            for (const thing of things) {
                const on = bone(thing.bone);
                if (!on || !cloth) continue;
                const { at, unit: size, turn } = fit(thing.bone), g = new Group();
                g.name = "accessory " + id;
                g.position.copy(at);
                if (turn) g.quaternion.copy(turn);
                g.scale.setScalar(size);
                for (const s of shapes(thing)) {
                    const geometry = new BufferGeometry();
                    geometry.setAttribute("position", new Float32BufferAttribute(s.xyz, 3));
                    geometry.setAttribute("normal", new Float32BufferAttribute(s.normal, 3));
                    geometry.setIndex(s.index);
                    const paint = cloth.clone();
                    paint.name = "accessory";
                    for (const k of ["map", "normalMap", "emissiveMap", "shadeMultiplyTexture", "shadingShiftTexture", "matcapTexture", "rimMultiplyTexture", "outlineWidthMultiplyTexture", "uvAnimationMaskTexture"]) if (paint[k]) paint[k] = null;
                    paint.color.set(s.color);
                    paint.shadeColorFactor.set(s.color).multiplyScalar(.62);
                    paint.emissive.set(s.color).multiplyScalar(s.glow);
                    Object.assign(paint, { side: 0, alphaTest: 0, transparent: false, alphaToCoverage: false, needsUpdate: true });
                    dress(paint);
                    paint.update?.(0);
                    const mesh = new Mesh(geometry, paint);
                    mesh.name = "accessory";
                    g.add(mesh);
                    const edge = line?.(mesh);
                    if (edge) g.add(edge);
                }
                on.add(g);
                groups.push(g);
                if (animate) moving.push({ id, g, t: 0, y: at.y, size });
            }
            if (groups.length) worn.set(id, groups);
        },
        drop,
        // Taken off the way they were put on.
        doff(id) {
            moving = moving.filter((m) => m.id !== id);
            for (const g of worn.get(id) ?? []) moving.push({ id, g, t: 0, y: g.position.y, size: g.scale.x, off: true });
        },
        // Things are put on from a little above.
        step(dt) {
            const gone = new Set();
            moving = moving.filter((m) => {
                if (m.off) {
                    m.t = Math.min(1, m.t + dt / .35);
                    m.g.position.y = m.y + m.t ** 2 * m.size * .55;
                    m.g.scale.setScalar(m.size * (1 - .1 * m.t));
                    if (m.t >= 1) gone.add(m.id);
                    return m.t < 1;
                }
                m.t = Math.min(1, m.t + dt / .45);
                const k = 1 - (1 - m.t) ** 3;
                m.g.position.y = m.y + (1 - k) * m.size * .55;
                m.g.scale.setScalar(m.size * (.9 + .1 * k));
                return m.t < 1;
            });
            for (const id of gone) drop(id);
        },
        ids: () => [...worn.keys()],
        dispose() { for (const id of [...worn.keys()]) drop(id); },
    };
}
