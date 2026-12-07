"use strict";
// A room's furniture as pieces that can be moved (docs/sdk/STUDIO-LAYOUT.md). Shared by the Universal Renderer (which
// moves them on screen) and Kei Studio's core (which lists them for agents and checks a layout without drawing), so
// both see the same pieces and the same overlaps. Pure: boxes in, pieces out. No three.js.
//
// Rooms from Blender often have one piece of furniture as several objects (armchair.seat, armchair.back, armchair.arm …)
// whose meshes sit in world coordinates (origin at 0). So:
//   - objects whose names share the part before the first "." are one piece (kei_group or kei_id choose it instead);
//     object.<name> (clickable things) are each their own piece;
//   - an object with a Blender default name (Cube, Cone.001 …) belongs to the piece it touches;
//   - a light inside a piece moves with it; a place (anchor) inside a piece moves with it; a piece standing on top of
//     another one (a book on a lectern) rides on it;
//   - walls, floors and ceilings are too big to move (any side over 3.5 m), unless kei_movable; kei_fixed (and windows,
//     kei_window) pin anything. Places follow only pieces taller than 25 cm (a chair, not a rug).
// A piece is moved by { at: [x, y, z], yaw }: its bottom centre goes to `at`, turned by `yaw` (radians, around Y).
(function (root) {
    const DEFAULT = /^(Cube|Cylinder|Cone|Sphere|Icosphere|UVSphere|Plane|Torus|Circle|Mesh|Object|Text|Suzanne)(\.\d+)?$/;
    const SPECIAL = /^(anchor\.|spot\.|camera\.)/i;
    const MAX = 3.5, TOUCH = 0.05, INSIDE = 0.15, SHRINK = 0.025, TALL = 0.25;

    const size = b => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
    const union = (a, b) => !a ? { min: [...b.min], max: [...b.max] } : { min: a.min.map((v, i) => Math.min(v, b.min[i])), max: a.max.map((v, i) => Math.max(v, b.max[i])) };
    const gap = (a, b) => Math.max(0, ...[0, 1, 2].map(i => Math.max(a.min[i] - b.max[i], b.min[i] - a.max[i])));
    const contains = (b, p, pad = 0) => [0, 1, 2].every(i => p[i] >= b.min[i] - pad && p[i] <= b.max[i] + pad);
    const bottomCentre = b => [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2];
    const volume = b => size(b).reduce((a, v) => a * Math.max(v, 0.001), 1);

    // nodes: [{ id, name, extras, mesh: boolean, light: boolean, box: { min, max } | null (meshes: world box), position }]
    // anchors: [{ name, position }]. Returns { pieces: [{ key, label, members: [id], lights: [id], box, pivot, movable }],
    // follows: { anchorName: key }, rides: { key: hostKey } }.
    function group(nodes, anchors = []) {
        const pieces = new Map();
        const add = (key, n) => {
            const p = pieces.get(key) ?? { key, label: null, members: [], lights: [], box: null, parts: [], fixed: false, forced: false, role: null };
            p.members.push(n.id);
            p.parts.push({ min: [...n.box.min], max: [...n.box.max] });   // each object's own box: overlaps are found with these
            p.box = union(p.box, n.box);
            if (typeof n.extras?.kei_object === "string") p.label = n.extras.kei_object.slice(0, 40);
            if (typeof n.extras?.kei_role === "string") p.role = n.extras.kei_role;
            if (n.extras?.kei_fixed || n.extras?.kei_window) p.fixed = true;
            if (n.extras?.kei_movable) p.forced = true;
            pieces.set(key, p);
        };
        const keyOf = n => typeof n.extras?.kei_id === "string" ? n.extras.kei_id : typeof n.extras?.kei_group === "string" ? n.extras.kei_group
            : /^object\./i.test(n.name) ? n.name : n.name.split(".")[0];
        const meshes = nodes.filter(n => n.mesh && n.box && !SPECIAL.test(n.name));
        const loose = [];
        for (const n of meshes) {
            if (DEFAULT.test(n.name) && !n.extras?.kei_id && !n.extras?.kei_group) loose.push(n); else add(keyOf(n), n);
        }
        // A default-named object joins the piece it touches (the nearest), or stands alone.
        for (const n of loose) {
            let best = null, d = Infinity;
            for (const p of pieces.values()) { const g = gap(n.box, p.box); if (g < d && size(p.box).every(v => v <= MAX)) { d = g; best = p; } }
            if (best && d <= TOUCH) add(best.key, n); else add(n.name, n);
        }
        for (const p of pieces.values()) {
            p.movable = p.forced || (!p.fixed && size(p.box).every(v => v <= MAX));
            p.label ??= p.key;
            p.pivot = bottomCentre(p.box);
        }
        // Lights and places go with the smallest movable piece they are in.
        const smallestAround = (point, pad) => [...pieces.values()].filter(p => p.movable && size(p.box)[1] >= TALL && contains(p.box, point, pad)).sort((a, b) => volume(a.box) - volume(b.box))[0] ?? null;
        for (const n of nodes) if (n.light && n.position) { const p = smallestAround(n.position, 0.25); if (p) p.lights.push(n.id); }
        const follows = {};
        for (const a of anchors) { const p = smallestAround(a.position, INSIDE); if (p) follows[a.name] = p.key; }
        // A piece resting on top of a bigger one (its bottom at the other's top, its middle over it) rides on it.
        const rides = {};
        for (const p of pieces.values()) {
            if (!p.movable) continue;
            const c = bottomCentre(p.box);
            const host = [...pieces.values()].filter(h => h !== p && h.movable && Math.abs(h.box.max[1] - p.box.min[1]) <= 0.03 && c[0] >= h.box.min[0] && c[0] <= h.box.max[0] && c[2] >= h.box.min[2] && c[2] <= h.box.max[2] && volume(h.box) > volume(p.box))
                .sort((a, b) => volume(a.box) - volume(b.box))[0];
            if (host) rides[p.key] = host.key;
        }
        return { pieces: [...pieces.values()].map(({ fixed, forced, ...p }) => p), follows, rides };
    }

    // Where a point of the piece goes when the piece is moved: p' = at + R(yaw) (p − pivot). A room made wider or
    // deeper (layout.room.scale) stretches its fixed shell from the room's centre: { scale: [sx, sz], origin: [x, z] }.
    function moved(point, pivot, move) {
        if (!move) return [...point];
        if (move.scale) { const [sx, sz] = move.scale, [ox, oz] = move.origin; return [ox + (point[0] - ox) * sx, point[1], oz + (point[2] - oz) * sz]; }
        const yaw = move.yaw ?? 0, c = Math.cos(yaw), s = Math.sin(yaw), x = point[0] - pivot[0], z = point[2] - pivot[2];
        const at = move.at ?? pivot;
        return [at[0] + c * x + s * z, at[1] + (point[1] - pivot[1]), at[2] - s * x + c * z];
    }
    // The box a moved piece takes (still axis-aligned: the eight corners, moved).
    function movedBox(box, pivot, move) {
        if (!move) return { min: [...box.min], max: [...box.max] };
        let out = null;
        for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) {
            const p = moved([x, y, z], pivot, move);
            out = union(out, { min: p, max: p });
        }
        return out;
    }
    // The room's centre on the floor (what a room's size is changed around).
    const floorOf = grouped => grouped.pieces.filter(p => !p.movable && size(p.box)[1] < 0.4).sort((a, b) => size(b.box)[0] * size(b.box)[2] - size(a.box)[0] * size(a.box)[2])[0] ?? null;
    function roomCentre(grouped) {
        const b = floorOf(grouped)?.box ?? grouped.pieces[0]?.box ?? { min: [0, 0, 0], max: [0, 0, 0] };
        return [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2];
    }
    // Where furniture goes in a resized room: against a wall (within 35 cm of the floor's edge) it stays as far from
    // that wall as it was; elsewhere it keeps its share of the room.
    function resizedPivot(p, floor, scale, origin) {
        const out = [...p.pivot];
        for (const [axis, k] of [[0, 0], [2, 1]]) {
            const lo = floor.min[axis], hi = floor.max[axis], o = origin[k], s = scale[k];
            const lo2 = o + (lo - o) * s, hi2 = o + (hi - o) * s;
            if (p.box.min[axis] - lo < 0.35) out[axis] = p.pivot[axis] + (lo2 - lo);
            else if (hi - p.box.max[axis] < 0.35) out[axis] = p.pivot[axis] + (hi2 - hi);
            else out[axis] = o + (p.pivot[axis] - o) * s;
        }
        return out;
    }
    const roomScale = layout => { const s = layout?.room?.scale; return Array.isArray(s) && (s[0] !== 1 || s[1] !== 1) ? s : null; };
    // The move of every piece under a layout, riders and all: a rider without its own move goes with its host. When
    // the room is resized, the fixed shell stretches and furniture keeps its size, its place moved with the room.
    function moves(grouped, layout) {
        const own = layout?.pieces ?? {}, out = {};
        const byKey = new Map(grouped.pieces.map(p => [p.key, p]));
        const scale = roomScale(layout), origin = scale ? roomCentre(grouped) : null;
        const resolve = (key, depth = 0) => {
            if (key in out) return out[key];
            const p = byKey.get(key);
            if (scale && !p.movable) return (out[key] = { scale, origin });
            if (own[key]?.at || Number.isFinite(own[key]?.yaw)) return (out[key] = { at: own[key].at ?? p.pivot, yaw: own[key].yaw ?? 0 });
            const host = grouped.rides[key];
            if (host && depth < 8) {
                const h = resolve(host, depth + 1), hp = byKey.get(host);
                if (h) return (out[key] = { at: moved(p.pivot, hp.pivot, h), yaw: h.yaw ?? 0 });
            }
            if (scale) return (out[key] = { at: resizedPivot(p, floorOf(grouped)?.box ?? p.box, scale, origin), yaw: 0 });
            return (out[key] = null);
        };
        for (const p of grouped.pieces) resolve(p.key);
        return out;
    }
    // Pieces (and placed items: [{ key, label, box }]) that overlap after a layout, as pairs of labels.
    function overlaps(grouped, layout, items = []) {
        const m = moves(grouped, layout), hidden = new Set(Object.entries(layout?.pieces ?? {}).filter(([, v]) => v?.hidden).map(([k]) => k));
        const shrink = b => ({ min: b.min.map(v => v + SHRINK), max: b.max.map(v => v - SHRINK) });
        const things = [
            ...grouped.pieces.filter(p => !hidden.has(p.key)).map(p => ({ key: p.key, label: p.label, moved: Boolean(m[p.key]), boxes: (p.parts ?? [p.box]).map(b => shrink(movedBox(b, p.pivot, m[p.key]))) })),
            ...items.map(i => ({ key: i.key, label: i.label, moved: true, boxes: [shrink(i.box)] })),
        ];
        const hit = (a, b) => [0, 1, 2].every(k => a.min[k] < b.max[k] && b.min[k] < a.max[k]);
        const out = [];
        for (let i = 0; i < things.length; i++) for (let j = i + 1; j < things.length; j++) {
            const a = things[i], b = things[j];
            if (!a.moved && !b.moved) continue;                 // what the author built is how the room is
            if (grouped.rides[a.key] === b.key || grouped.rides[b.key] === a.key) continue;
            if (a.boxes.some(x => b.boxes.some(y => hit(x, y)))) out.push([a.key, b.key, a.label, b.label]);
        }
        return out;
    }
    // A work's layout with only what is well formed (a work may come from anywhere):
    //   { pieces: { key: { at, yaw, hidden } }, items: [{ key, prop, at | on + local, yaw, scale }], places: { name: { at, yaw } | { removed } } }
    const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
    const vec3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && v.every(x => Math.abs(x) < 200);
    const round = v => v.map(x => +x.toFixed(3));
    // What a click on a placed thing does: the same words as a room's clickable objects (bindings.js).
    const ACTION = /^(default|none|open:[a-z]+|perform:[a-z0-9._/-]+|page:[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*)$/;

    function clean(raw) {
        const out = { pieces: {}, items: [], places: {} };
        for (const [k, v] of Object.entries(raw?.pieces ?? {}).slice(0, 300)) {
            if (!KEY.test(k) || !v || typeof v !== "object") continue;
            const p = {};
            if (vec3(v.at)) p.at = round(v.at);
            if (Number.isFinite(v.yaw)) p.yaw = +v.yaw.toFixed(4);
            if (v.hidden === true) p.hidden = true;
            if (Object.keys(p).length) out.pieces[k] = p;
        }
        for (const v of (Array.isArray(raw?.items) ? raw.items : []).slice(0, 100)) {
            if (!v || typeof v.prop !== "string" || !/^[a-z][a-z0-9.-]*\/[a-z0-9][a-z0-9._-]{0,63}$/.test(v.prop)) continue;
            const i = { key: KEY.test(v.key ?? "") ? v.key : `item-${out.items.length + 1}`, prop: v.prop, yaw: Number.isFinite(v.yaw) ? +v.yaw.toFixed(4) : 0 };
            if (Number.isFinite(v.scale) && v.scale > 0.05 && v.scale < 20) i.scale = +v.scale.toFixed(3);
        // Clickable: a name to show, a role (what kind of thing it is) and what a click does.
        if (typeof v.label === "string" && v.label.trim()) i.label = v.label.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 40);
        if (typeof v.role === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(v.role)) i.role = v.role;
        if (typeof v.action === "string" && ACTION.test(v.action) && v.action !== "default") i.action = v.action;
            if (typeof v.on === "string" && KEY.test(v.on) && vec3(v.local)) { i.on = v.on; i.local = round(v.local); }
            else if (vec3(v.at)) i.at = round(v.at); else continue;
            if (!out.items.some(x => x.key === i.key)) out.items.push(i);
        }
        const sc = raw?.room?.scale;
        if (Array.isArray(sc) && sc.length === 2 && sc.every(v => Number.isFinite(v) && v >= 0.5 && v <= 2.5) && (sc[0] !== 1 || sc[1] !== 1)) out.room = { scale: sc.map(v => +v.toFixed(3)) };
        for (const [k, v] of Object.entries(raw?.places ?? {}).slice(0, 200)) {
            if (!/^anchor\.[a-z][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9_-]{0,47}$/.test(k) || !v || typeof v !== "object") continue;
            if (v.removed === true) { out.places[k] = { removed: true }; continue; }
            if (!vec3(v.at)) continue;
            out.places[k] = { at: round(v.at), ...(Number.isFinite(v.yaw) ? { yaw: +v.yaw.toFixed(4) } : {}) };
        }
        return out;
    }

    // ---- where she can walk (docs/sdk/STUDIO-LAYOUT.md "歩ける範囲"): the floor as a 10 cm grid, furniture and placed
    // things (widened by her body's radius) blocking it; rugs, things on walls and what hangs above head height do not.
    // Made from the same pieces and moves as everything else, so moving a chair changes the ways at once.
    function walkmap(grouped, layout, items = [], opts = {}) {
        const cell = opts.cell ?? 0.1, radius = opts.radius ?? 0.22;
        const m = moves(grouped, layout), hidden = new Set(Object.entries(layout?.pieces ?? {}).filter(([, v]) => v?.hidden).map(([k]) => k));
        const flat = grouped.pieces.filter(p => !p.movable && size(p.box)[1] < 0.4).sort((a, b) => size(b.box)[0] * size(b.box)[2] - size(a.box)[0] * size(a.box)[2]);
        const all = grouped.pieces.reduce((b, p) => b ? { min: b.min.map((v, i) => Math.min(v, p.box.min[i])), max: b.max.map((v, i) => Math.max(v, p.box.max[i])) } : { min: [...p.box.min], max: [...p.box.max] }, null);
        const floor = flat[0] ? movedBox(flat[0].box, flat[0].pivot, m[flat[0].key]) : all ?? { min: [-4, 0, -4], max: [4, 0, 4] }, floorY = flat[0] ? floor.max[1] : 0;
        const x0 = floor.min[0], z0 = floor.min[2], w = Math.max(1, Math.ceil((floor.max[0] - x0) / cell)), h = Math.max(1, Math.ceil((floor.max[2] - z0) / cell));
        const blocked = new Uint8Array(w * h);
        const block = b => {
            if (b.max[1] < floorY + 0.05 || b.min[1] > floorY + 1.7) return;      // a rug; a clock on the wall
            const i0 = Math.max(0, Math.floor((b.min[0] - radius - x0) / cell)), i1 = Math.min(w - 1, Math.floor((b.max[0] + radius - x0) / cell));
            const j0 = Math.max(0, Math.floor((b.min[2] - radius - z0) / cell)), j1 = Math.min(h - 1, Math.floor((b.max[2] + radius - z0) / cell));
            for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) blocked[j * w + i] = 1;
        };
        for (const p of grouped.pieces) {
            if (p === flat[0] || hidden.has(p.key)) continue;
            for (const part of p.parts ?? [p.box]) block(movedBox(part, p.pivot, m[p.key]));
        }
        for (const it of items) if (it.box) block(it.box);
        return { x0, z0, cell, w, h, blocked, floorY };
    }
    const cellOf = (map, x, z) => [Math.min(map.w - 1, Math.max(0, Math.floor((x - map.x0) / map.cell))), Math.min(map.h - 1, Math.max(0, Math.floor((z - map.z0) / map.cell)))];
    const free = (map, i, j) => i >= 0 && j >= 0 && i < map.w && j < map.h && !map.blocked[j * map.w + i];
    // The free cell nearest to a point (a seat is inside its chair: she walks to the nearest place she can stand).
    function nearestFree(map, x, z) {
        const [ci, cj] = cellOf(map, x, z);
        if (free(map, ci, cj)) return [ci, cj];
        for (let r = 1; r < Math.max(map.w, map.h); r++) {
            let best = null, d = Infinity;
            for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
                if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || !free(map, i, j)) continue;
                const e = (i - ci) ** 2 + (j - cj) ** 2; if (e < d) { d = e; best = [i, j]; }
            }
            if (best) return best;
        }
        return null;
    }
    const centre = (map, [i, j]) => [map.x0 + (i + 0.5) * map.cell, map.z0 + (j + 0.5) * map.cell];
    function sight(map, a, b) {
        const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (map.cell / 2));
        for (let k = 0; k <= steps; k++) { const t = steps ? k / steps : 0; const [i, j] = cellOf(map, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t); if (!free(map, i, j)) return false; }
        return true;
    }
    // A way from one point to another on the floor ([x, z] pairs, the start left out), or null when there is none.
    function route(map, from, to) {
        const s = nearestFree(map, from[0], from[1]), g = nearestFree(map, to[0], to[1]);
        if (!s || !g) return null;
        const key = (i, j) => j * map.w + i, start = key(...s), goal = key(...g);
        const gScore = new Float32Array(map.w * map.h).fill(Infinity), came = new Int32Array(map.w * map.h).fill(-1), open = [[0, start]];
        gScore[start] = 0;
        const hcost = k => Math.hypot(k % map.w - g[0], Math.floor(k / map.w) - g[1]);
        while (open.length) {
            let bi = 0; for (let n = 1; n < open.length; n++) if (open[n][0] < open[bi][0]) bi = n;
            const [, k] = open.splice(bi, 1)[0];
            if (k === goal) break;
            const i = k % map.w, j = Math.floor(k / map.w);
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
                const ni = i + di, nj = j + dj;
                if (!free(map, ni, nj) || (di && dj && (!free(map, i + di, j) || !free(map, i, j + dj)))) continue;
                const nk = key(ni, nj), cost = gScore[k] + (di && dj ? Math.SQRT2 : 1);
                if (cost < gScore[nk]) { gScore[nk] = cost; came[nk] = k; open.push([cost + hcost(nk), nk]); }
            }
        }
        if (start !== goal && came[goal] < 0) return null;
        const cells = []; for (let k = goal; k !== -1 && k !== start; k = came[k]) cells.unshift([k % map.w, Math.floor(k / map.w)]);
        // Fewer corners: from each point, the farthest one still in sight.
        const pts = [from, ...cells.map(c => centre(map, c))], out = [];
        let a = 0;
        while (a < pts.length - 1) { let b = pts.length - 1; while (b > a + 1 && !sight(map, pts[a], pts[b])) b--; out.push(pts[b]); a = b; }
        if (free(map, ...cellOf(map, to[0], to[1])) && out.length && sight(map, out.at(-1), to)) out[out.length - 1] = to;   // else: the nearest free place
        return out.map(p => p.map(v => +v.toFixed(3)));
    }

    const api = Object.freeze({ group, moved, movedBox, moves, overlaps, clean, size, walkmap, route, roomCentre, MAX });
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.KeiPieces = api;
})(typeof window !== "undefined" ? window : globalThis);
