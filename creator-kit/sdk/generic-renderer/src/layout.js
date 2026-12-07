// A work's layout of its room (docs/sdk/STUDIO-LAYOUT.md): furniture moved, turned or hidden, things placed in the room,
// places moved, added or removed — laid over the room file, never written into it. The pieces and their rules are
// shared with Kei Studio's core (app/src/renderer/stage/pieces.js), so a layout checked there is the layout drawn here.
//   layout = { pieces: { key: { at: [x, y, z], yaw, hidden } },
//              items:  [{ key, prop, at: [x, y, z], yaw, scale, on: pieceKey, local: [x, y, z] }],   on/local: rides on a piece
//              places: { name: { at, yaw, type, removed } } }
import * as THREE from "three";
import P from "../../../app/src/renderer/stage/pieces.js";

const { clean: cleanLayout } = P;
export { cleanLayout };
const round = v => v.map(x => +x.toFixed(3));

// host: { world, camera, canvas, props: Map(id → Object3D), character: () => Object3D | null, placesChanged() }
export function createLayout(host) {
    const { world, camera, canvas, props } = host;
    let room = null;               // { scene, nodes, grouped, base: Map(node → Matrix4), byNode: Map(node → key), anchors, home }
    let layout = cleanLayout(null);
    const items = new Map();       // key → { group, prop }
    const helpers = new THREE.Group();
    helpers.name = "kei-layout-helpers";
    let selected = null;           // { kind, key }

    // ---- reading the room (after each loadScene)
    function init(scene) {
        clearItems();
        layout = cleanLayout(null);
        selected = null;
        const tops = scene.root.children.slice();
        scene.root.updateMatrixWorld(true);
        const box = new THREE.Box3();
        const nodes = tops.map((node, id) => {
            const name = scene.names?.get(node) ?? String(node.name ?? "");
            let mesh = false, light = false;
            node.traverse(o => { if (o.isMesh) mesh = true; if (o.isLight) light = true; });
            const b = mesh ? box.setFromObject(node) : null;
            return { id, name, extras: node.userData ?? {}, mesh, light, box: b && !b.isEmpty() ? { min: b.min.toArray(), max: b.max.toArray() } : null, position: node.getWorldPosition(new THREE.Vector3()).toArray() };
        });
        const anchors = [...scene.anchors.values()].map(a => ({ name: a.name, position: a.position.toArray() }));
        const grouped = P.group(nodes, anchors);
        const byNode = new Map();
        for (const p of grouped.pieces) { for (const i of p.members) byNode.set(tops[i], p.key); }
        room = { scene, tops, nodes, grouped, byNode, base: new Map(tops.map(n => { n.updateMatrix(); return [n, n.matrix.clone()]; })),
            anchors: new Map([...scene.anchors.values()].map(a => [a.name, { name: a.name, type: a.type, position: a.position.clone(), yaw: a.yaw }])), home: scene.home?.name ?? null };
        if (!helpers.parent) world.add(helpers);
        helpers.clear();
        apply();             // the room as built, measured (the cutaway needs its walls before any layout)
    }
    const pieceOf = key => room?.grouped.pieces.find(p => p.key === key) ?? null;
    const moveOf = key => P.moves(room.grouped, layout)[key] ?? null;

    // ---- drawing a layout
    const T = new THREE.Matrix4(), R = new THREE.Matrix4(), M = new THREE.Matrix4();
    function transform(pivot, move) {
        if (move.scale) {     // the room's shell, stretched from its centre
            const [sx, sz] = move.scale, [ox, oz] = move.origin;
            return new THREE.Matrix4().makeTranslation(ox, 0, oz).multiply(new THREE.Matrix4().makeScale(sx, 1, sz)).multiply(M.makeTranslation(-ox, 0, -oz));
        }
        T.makeTranslation(...(move.at ?? pivot));
        R.makeRotationY(move.yaw ?? 0);
        return new THREE.Matrix4().multiplyMatrices(T, R).multiply(M.makeTranslation(-pivot[0], -pivot[1], -pivot[2]));
    }
    function apply() {
        if (!room) return;
        walk = null;
        const moves = P.moves(room.grouped, layout);
        for (const n of room.tops) { const b = room.base.get(n); b.decompose(n.position, n.quaternion, n.scale); n.visible = true; }
        for (const p of room.grouped.pieces) {
            const m = moves[p.key], hidden = layout.pieces[p.key]?.hidden;
            for (const i of [...p.members, ...p.lights]) {
                const n = room.tops[i];
                if (m) new THREE.Matrix4().multiplyMatrices(transform(p.pivot, m), room.base.get(n)).decompose(n.position, n.quaternion, n.scale);
                if (hidden) n.visible = false;
            }
        }
        room.scene.root.updateMatrixWorld(true);
        // Places: their own move, or the piece they are in, or as in the file; added and removed ones.
        const anchors = room.scene.anchors;
        anchors.clear();
        for (const a of room.anchors.values()) {
            const own = layout.places[a.name];
            if (own?.removed) continue;
            const host = room.grouped.follows[a.name], m = host ? moves[host] : null, p = host ? pieceOf(host) : null;
            const shell = !m && layout.room?.scale ? { scale: layout.room.scale, origin: P.roomCentre(room.grouped) } : null;
            const position = own?.at ? new THREE.Vector3(...own.at) : m ? new THREE.Vector3(...P.moved(a.position.toArray(), p.pivot, m)) : shell ? new THREE.Vector3(...P.moved(a.position.toArray(), null, shell)) : a.position.clone();
            const yaw = own?.at ? (own.yaw ?? a.yaw) : m ? a.yaw + (m.yaw ?? 0) : a.yaw;
            anchors.set(a.name, { name: a.name, type: a.type, position, yaw });
        }
        for (const [name, own] of Object.entries(layout.places)) {
            if (anchors.has(name) || own.removed || room.anchors.has(name) || !own.at) continue;
            anchors.set(name, { name, type: name.split(".")[1], position: new THREE.Vector3(...own.at), yaw: own.yaw ?? 0 });
        }
        room.scene.home = anchors.get(room.home) ?? [...anchors.values()].find(a => a.type === "stand") ?? anchors.values().next().value ?? null;
        room.scene.types = [...new Set([...anchors.values()].map(a => a.type))];
        // Things placed in the room.
        const keep = new Set();
        for (const it of layout.items) {
            const source = props.get(it.prop);
            if (!source) continue;
            keep.add(it.key);
            let entry = items.get(it.key);
            if (!entry || entry.prop !== it.prop) {
                if (entry) world.remove(entry.group);
                const inner = source.clone(true), group = new THREE.Group();
                inner.updateMatrixWorld(true);
                const b = new THREE.Box3().setFromObject(inner), c = b.getCenter(new THREE.Vector3());
                inner.position.sub(new THREE.Vector3(c.x, b.min.y, c.z));      // its bottom centre is where it stands
                group.add(inner);
                group.name = `kei-item:${it.key}`;
                group.userData.keiItem = it.key;
                world.add(group);
                entry = { group, prop: it.prop };
                items.set(it.key, entry);
            }
            const where = itemWhere(it, moves);
            entry.group.position.fromArray(where.at);
            entry.group.rotation.set(0, where.yaw, 0);
            entry.group.scale.setScalar(it.scale ?? 1);
            entry.group.updateMatrixWorld(true);
        }
        for (const [k, e] of items) if (!keep.has(k)) { world.remove(e.group); items.delete(k); }
        // A placed thing with a name, a role or an action can be clicked like the room's own objects (same id form).
        room.scene.objects = room.scene.objects.filter(o => !o.item);
        for (const it of layout.items) {
            const e = items.get(it.key);
            if (!e || !(it.label || it.role || it.action)) continue;
            room.scene.objects.push({ id: `${room.scene.id}:item.${it.key}`, name: `item.${it.key}`, label: it.label ?? it.prop.split("/").pop(), action: it.action ?? "default", role: it.role ?? null, node: e.group, item: true });
        }
        drawHelpers();
        // Walls and ceilings (fixed, thin, tall or high) for the cutaway, measured as they stand now.
        shell = [];
        const centre = P.roomCentre(room.grouped);
        for (const p of room.grouped.pieces.filter(x => !x.movable)) for (const i of p.members) {
            const n = room.tops[i], b = new THREE.Box3().setFromObject(n), sz = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
            const wallX = sz.x < 0.4 && sz.y > 1.2, wallZ = sz.z < 0.4 && sz.y > 1.2, ceiling = sz.y < 0.4 && b.min.y > 1.8;
            if (wallX || wallZ || ceiling) shell.push({ node: n, axis: wallX ? "x" : wallZ ? "z" : "y", at: wallX ? c.x : wallZ ? c.z : b.min.y, inside: wallX ? centre[0] : wallZ ? centre[1] : -Infinity, hidden: !n.visible });
        }
        cut(cutFrom);
        host.placesChanged?.();
    }
    // The cutaway: with a free camera, the walls between it and the room (and the ceiling above) are not drawn, so the
    // room can be seen from every side. null puts them back.
    let shell = [], cutFrom = null;
    function cut(from) {
        cutFrom = from ? [...from] : null;
        for (const w of shell) {
            if (w.hidden) continue;
            const cam = cutFrom ? (w.axis === "x" ? cutFrom[0] : w.axis === "z" ? cutFrom[2] : cutFrom[1]) : null;
            w.node.visible = cam === null ? true : w.axis === "y" ? cam < w.at : (cam - w.at) * (w.inside - w.at) > 0;
        }
    }
    function itemWhere(it, moves = P.moves(room.grouped, layout)) {
        if (it.on) {
            const p = pieceOf(it.on), m = moves[it.on];
            if (p) return { at: m ? P.moved(it.local, p.pivot, m) : [...it.local], yaw: (it.yaw ?? 0) + (m?.yaw ?? 0) };
        }
        return { at: it.at ?? [0, 0, 0], yaw: it.yaw ?? 0 };
    }
    // A way on the floor between two points for her to walk, around furniture as it is now ([x, z] pairs).
    let walk = null;
    function route(from, to) {
        if (!room) return null;
        walk ??= P.walkmap(room.grouped, layout, itemBoxes());
        return P.route(walk, from, to);
    }
    function clearItems() { for (const e of items.values()) world.remove(e.group); items.clear(); }

    // ---- what overlaps (the same rule as Kei Studio's core)
    function itemBoxes() {
        return layout.items.filter(it => items.has(it.key)).map(it => { const b = new THREE.Box3().setFromObject(items.get(it.key).group); return { key: it.key, label: it.prop.split("/").pop(), box: { min: b.min.toArray(), max: b.max.toArray() } }; });
    }
    const overlaps = () => room ? P.overlaps(room.grouped, layout, itemBoxes()) : [];

    // ---- the selected thing and what it touches: thin boxes in the picture
    function drawHelpers() {
        helpers.clear();
        if (!room || !selected) return;
        const bad = new Set(overlaps().filter(o => o.includes(selected.key)).flatMap(o => [o[0], o[1]]));
        const boxOf = key => {
            const e = items.get(key);
            if (e) return new THREE.Box3().setFromObject(e.group);
            const p = pieceOf(key); if (!p) return null;
            const b = new THREE.Box3();
            for (const i of p.members) b.expandByObject(room.tops[i]);
            return b;
        };
        for (const key of new Set([selected.kind === "place" ? null : selected.key, ...bad].filter(Boolean))) {
            const b = boxOf(key);
            if (!b || b.isEmpty()) continue;
            helpers.add(new THREE.Box3Helper(b, key === selected.key && !bad.size ? 0xd2452a : 0xe5484d));
        }
    }

    // ---- editing (Kei Scene, agents through Kei Studio)
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), normal = new THREE.Vector3();
    function cast(clientX, clientY) {
        const r = canvas.getBoundingClientRect();
        ndc.set((clientX - r.left) / r.width * 2 - 1, -(clientY - r.top) / r.height * 2 + 1);
        ray.setFromCamera(ndc, camera);
        return ray;
    }
    const keyAt = obj => {
        for (let n = obj; n; n = n.parent) {
            if (n.userData?.keiItem) return { kind: "item", key: n.userData.keiItem };
            if (room.byNode.has(n)) return { kind: "piece", key: room.byNode.get(n) };
        }
        return null;
    };
    const visibleMeshes = () => { const out = []; for (const root of [room.scene.root, ...[...items.values()].map(e => e.group)]) root.traverse(o => { if (o.isMesh && o.visible) out.push(o); }); return out; };
    // What is under a screen point: a movable piece or a placed thing.
    function pick(clientX, clientY) {
        if (!room) return null;
        for (const h of cast(clientX, clientY).intersectObjects(visibleMeshes(), false)) {
            const k = keyAt(h.object);
            if (!k) continue;
            if (k.kind === "piece" && !pieceOf(k.key)?.movable) return null;     // a wall in front: nothing to move there
            return { ...k, label: k.kind === "item" ? layout.items.find(i => i.key === k.key)?.prop.split("/").pop() : pieceOf(k.key).label };
        }
        return null;
    }
    // Moves a piece, a placed thing or a place to the surface under a screen point: on top of a floor, table or seat,
    // or against a wall. opts.fine: no 5 cm grid. Returns { surface, overlaps: [labels] } or null.
    function move(kind, key, clientX, clientY, opts = {}) {
        if (!room) return null;
        const grid = opts.fine ? 0.005 : 0.05, snap = v => +(Math.round(v / grid) * grid).toFixed(3);
        const skip = new Set();
        if (kind === "piece") {
            const riders = Object.entries(room.grouped.rides).filter(([, h]) => h === key).map(([r]) => r);
            for (const k of [key, ...riders]) for (const i of pieceOf(k)?.members ?? []) room.tops[i].traverse(o => skip.add(o));
            for (const it of layout.items) if (it.on === key) items.get(it.key)?.group.traverse(o => skip.add(o));
        }
        if (kind === "item") items.get(key)?.group.traverse(o => skip.add(o));
        host.character?.()?.traverse(o => skip.add(o));
        const r = cast(clientX, clientY);
        const hit = r.intersectObjects(visibleMeshes().filter(o => !skip.has(o)), false)[0] ?? null;
        let surface = "none", at = null, on = null;
        const current = kind === "piece" ? (moveOf(key) ?? { at: pieceOf(key).pivot, yaw: 0 }) : kind === "item" ? itemWhere(layout.items.find(i => i.key === key)) : { at: room.scene.anchors.get(key)?.position.toArray() ?? [0, 0, 0], yaw: room.scene.anchors.get(key)?.yaw ?? 0 };
        if (hit?.face) {
            normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
            if (normal.y > 0.7) { surface = "top"; at = [snap(hit.point.x), +hit.point.y.toFixed(3), snap(hit.point.z)]; const k = keyAt(hit.object); if (k?.kind === "piece" && pieceOf(k.key)?.movable) on = k.key; }
            else if (Math.abs(normal.y) < 0.35 && kind !== "place") {
                surface = "wall";
                // Against the wall: as far out as the thing is deep in that direction (turned as it is now).
                const size = kind === "piece" ? P.size(pieceOf(key).box) : (() => { const b = new THREE.Box3().setFromObject(items.get(key).group); return [b.max.x - b.min.x, 0, b.max.z - b.min.z]; })();
                const yaw = current.yaw ?? 0, c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
                const ex = (c * size[0] + s * size[2]) / 2, ez = (s * size[0] + c * size[2]) / 2;
                const out = Math.abs(normal.x) * ex + Math.abs(normal.z) * ez + 0.005;
                at = [snap(hit.point.x + normal.x * out), current.at[1], snap(hit.point.z + normal.z * out)];
            }
        }
        if (!at) {
            const p = r.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -current.at[1]), new THREE.Vector3());
            if (!p) return null;
            at = [snap(p.x), current.at[1], snap(p.z)];
        }
        if (kind === "piece") layout.pieces[key] = { ...(layout.pieces[key] ?? {}), at, yaw: current.yaw ?? 0 };
        else if (kind === "item") {
            const it = layout.items.find(i => i.key === key);
            const host2 = on && on !== key ? pieceOf(on) : null;
            if (host2 && surface === "top") {
                const m = moveOf(on) ?? { at: host2.pivot, yaw: 0 }, y = -(m.yaw ?? 0), cs = Math.cos(y), sn = Math.sin(y), dx = at[0] - m.at[0], dz = at[2] - m.at[2];
                Object.assign(it, { on, local: round([host2.pivot[0] + cs * dx + sn * dz, host2.pivot[1] + (at[1] - m.at[1]), host2.pivot[2] - sn * dx + cs * dz]), yaw: +((current.yaw ?? 0) - (m.yaw ?? 0)).toFixed(4) });
                delete it.at;
            } else { delete it.on; delete it.local; it.at = at; it.yaw = current.yaw ?? 0; }
        } else layout.places[key] = { at, yaw: current.yaw ?? 0 };
        apply();
        return { surface, at, on: kind === "item" ? layout.items.find(i => i.key === key)?.on ?? null : null, overlaps: overlaps().filter(o => o.includes(key)).map(o => (o[0] === key ? o[3] : o[2])) };
    }
    // Turns to an absolute yaw (radians), 15° steps unless fine.
    function turn(kind, key, yaw, opts = {}) {
        if (!room || !Number.isFinite(yaw)) return false;
        const y = opts.fine ? yaw : Math.round(yaw / (Math.PI / 12)) * (Math.PI / 12);
        if (kind === "piece") { const p = pieceOf(key); if (!p?.movable) return false; layout.pieces[key] = { ...(layout.pieces[key] ?? {}), at: moveOf(key)?.at ?? p.pivot, yaw: y }; }
        else if (kind === "item") {
            const it = layout.items.find(i => i.key === key); if (!it) return false;
            it.yaw = it.on ? y - (moveOf(it.on)?.yaw ?? 0) : y;
        } else { const a = room.scene.anchors.get(key); if (!a) return false; layout.places[key] = { at: a.position.toArray().map(v => +v.toFixed(3)), yaw: y }; }
        apply();
        return true;
    }
    // A piece is hidden (it is still in the file), a placed thing taken away, a place removed.
    function remove(kind, key) {
        if (!room) return false;
        if (kind === "piece") { if (!pieceOf(key)) return false; layout.pieces[key] = { ...(layout.pieces[key] ?? {}), hidden: true }; }
        else if (kind === "item") layout.items = layout.items.filter(i => i.key !== key);
        else layout.places[key] = { removed: true };
        if (selected?.key === key) selected = null;
        apply();
        return true;
    }
    // A hidden piece shown again (where it was moved to); a removed place back as in the file.
    function restore(kind, key) {
        if (kind === "piece" && layout.pieces[key]) { delete layout.pieces[key].hidden; if (!Object.keys(layout.pieces[key]).length) delete layout.pieces[key]; }
        else if (kind === "place") delete layout.places[key];
        apply();
        return true;
    }
    // A placed thing's name, role and click action ({ label, role, action }: null or "" takes one away).
    function setItem(key, patch) {
        const it = layout.items.find(i => i.key === key);
        if (!it || !patch || typeof patch !== "object") return false;
        for (const k of ["label", "role", "action"]) if (k in patch) { if (patch[k] === null || patch[k] === "" || (k === "action" && patch[k] === "default")) delete it[k]; else it[k] = patch[k]; }
        layout = P.clean(layout);
        apply();
        return true;
    }
    // Puts an installed prop on the surface under a screen point (or the middle of the floor).
    function addItem(prop, clientX, clientY) {
        if (!room || !props.has(prop)) return null;
        let n = layout.items.length + 1; while (layout.items.some(i => i.key === `item-${n}`)) n++;
        const key = `item-${n}`;
        layout.items.push({ key, prop, at: [0, 0, 0], yaw: 0 });
        apply();
        if (Number.isFinite(clientX)) move("item", key, clientX, clientY);
        selected = { kind: "item", key };
        drawHelpers();
        return key;
    }
    function addPlace(type, clientX, clientY) {
        if (!room || !/^[a-z][a-z0-9-]{0,31}$/.test(type)) return null;
        let n = 1; while (room.scene.anchors.has(`anchor.${type}.${type}-${n}`) || layout.places[`anchor.${type}.${type}-${n}`]) n++;
        const name = `anchor.${type}.${type}-${n}`;
        layout.places[name] = { at: [0, 0, 0], yaw: 0 };
        apply();
        if (Number.isFinite(clientX)) move("place", name, clientX, clientY);
        return name;
    }

    return {
        init,
        set(raw) { layout = cleanLayout(raw); apply(); return get(); },
        get, apply, pick, move, turn, remove, restore, addItem, addPlace, setItem, route, cut,
        // Marks (docs/sdk/STUDIO-MARKS.md): which piece or placed thing a node belongs to (walls too, not only what moves),
        // and the node a mark follows (the piece's first part, the placed thing's group).
        identify(obj) {
            if (!room) return null;
            const k = keyAt(obj);
            if (!k) return null;
            if (k.kind === "item") { const it = layout.items.find(i => i.key === k.key); return { ...k, label: it?.label ?? it?.prop?.split("/").pop() ?? k.key, prop: it?.prop ?? null }; }
            const p = pieceOf(k.key);
            return { ...k, label: p?.label ?? k.key, role: p?.role ?? null, movable: Boolean(p?.movable) };
        },
        nodeOf(kind, key) {
            if (!room) return null;
            if (kind === "item") return items.get(key)?.group ?? null;
            const i = pieceOf(key)?.members?.[0];
            return i === undefined ? null : room.tops[i] ?? null;
        },
        // The room's size for this work (fixed shell stretched, furniture moved with it): [sx, sz], 1 = as built.
        resize(scale) { if (!Array.isArray(scale) || scale.length !== 2) return false; layout = P.clean({ ...layout, room: { scale } }); apply(); return get(); },
        size: () => layout.room?.scale ?? [1, 1], overlaps: () => overlaps().map(o => [o[2], o[3]]),
        select(kind, key) { selected = kind && key ? { kind, key } : null; drawHelpers(); },
        // Everything that can be moved, for a list beside the picture.
        pieces: () => room ? room.grouped.pieces.filter(p => p.movable).map(p => ({ key: p.key, label: p.label, role: p.role, hidden: Boolean(layout.pieces[p.key]?.hidden), moved: Boolean(layout.pieces[p.key]?.at || layout.pieces[p.key]?.yaw), rides: room.grouped.rides[p.key] ?? null, yaw: moveOf(p.key)?.yaw ?? 0 })) : [],
        items: () => layout.items.map(i => ({ key: i.key, prop: i.prop, on: i.on ?? null, yaw: itemWhere(i).yaw, loaded: items.has(i.key), label: i.label ?? null, role: i.role ?? null, action: i.action ?? null })),
        hidden: () => Object.entries(layout.pieces).filter(([, v]) => v.hidden).map(([k]) => ({ key: k, label: pieceOf(k)?.label ?? k })),
    };
    function get() { return JSON.parse(JSON.stringify(layout)); }
}
