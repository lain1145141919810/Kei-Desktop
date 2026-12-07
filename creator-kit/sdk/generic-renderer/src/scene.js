// What a glTF scene offers, read from the names and custom properties set in Blender (glTF "extras"). docs/sdk/DESIGN.md
//   anchor.<type>.<name>  an empty where she can be: type is the shared vocabulary (stand, seat, desk, window, bed …);
//                         she faces the way the empty's -Y points in Blender. spot.<name> is read as anchor.stand.<name>.
//   camera.<name>         a camera
//   object.<name> / kei_object = "label"   something to click; kei_role = what kind of thing it is (agent-console …)
//   kei_action            what a click does unless the user chooses otherwise
//   kei_screen            a surface that shows real information: "agent", "focus" or "clock"
import * as THREE from "three";

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const ROLE = /^[a-z][a-z0-9-]{0,31}$/;
const ACTION = /^(default|none|open:[a-z]+|perform:[a-z0-9._/-]+|page:[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*)$/;

export function readScene(gltf, spec = {}) {
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    // three.js removes "." from node names; the names written in Blender are in the glTF JSON.
    const json = gltf.parser?.json?.nodes ?? [];
    const original = node => { const i = gltf.parser?.associations?.get(node)?.nodes; return i !== undefined && json[i]?.name ? String(json[i].name) : String(node.name ?? ""); };
    const anchors = new Map(), cameras = new Map(), objects = [], screens = [], lamps = [], windows = [];
    let lights = 0;
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), forward = new THREE.Vector3();
    root.traverse(node => {
        const extras = node.userData ?? {}, name = original(node);
        if (node.isLight) {
            lights++;
            // kei_light: sun (daylight), lamp (more in the evening), night (only at night), always. Untagged: suns are sun, others lamps.
            const kind = ["sun", "lamp", "night", "always"].includes(extras.kei_light) ? extras.kei_light : node.isDirectionalLight ? "sun" : "lamp";
            lamps.push({ node, kind, base: node.intensity, color: node.color.clone() });
            if (node.isDirectionalLight || node.isSpotLight) {
                node.castShadow = true;
                node.shadow.mapSize.set(2048, 2048);
                node.shadow.bias = -0.0004;
                node.shadow.normalBias = 0.02;
                if (node.isDirectionalLight) Object.assign(node.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 0.1, far: 60 });
            }
        }
        if (node.isMesh) { node.castShadow = extras.kei_shadow !== false; node.receiveShadow = true; }
        // kei_window: glass that glows with the daylight outside.
        if (node.isMesh && extras.kei_window) for (const m of [].concat(node.material)) if (m?.emissive) windows.push({ material: m, base: m.emissiveIntensity ?? 1, color: m.emissive.clone() });
        const a = /^anchor\.([a-z][a-z0-9-]{0,31})\.([a-z0-9][a-z0-9_-]{0,47})$/i.exec(name) ?? (/^spot\.([a-z0-9][a-z0-9_-]{0,47})$/i.exec(name) && ["", "stand", name.slice(5)]);
        if (a) {
            node.matrixWorld.decompose(p, q, s);
            forward.set(0, 0, 1).applyQuaternion(q);
            anchors.set(name, { name, type: a[1].toLowerCase(), position: p.clone(), yaw: Math.atan2(forward.x, forward.z) });
        }
        const cam = node.isCamera ? node : node.children.find(c => c.isCamera && !original(c).startsWith("camera."));
        if (cam && NAME.test(name) && (node.isCamera || name.startsWith("camera."))) {
            cam.matrixWorld.decompose(p, q, s);
            if (!cameras.has(name)) cameras.set(name, { name, position: p.clone(), quaternion: q.clone(), fov: cam.isPerspectiveCamera ? cam.fov : 35 });
        }
        const label = typeof extras.kei_object === "string" ? extras.kei_object.slice(0, 40) : name.startsWith("object.") ? name.slice(7) : null;
        if (label && NAME.test(name)) {
            const action = typeof extras.kei_action === "string" && ACTION.test(extras.kei_action) ? extras.kei_action : "default";
            const role = typeof extras.kei_role === "string" && ROLE.test(extras.kei_role) ? extras.kei_role : null;
            objects.push({ id: `${spec.id ?? "scene"}:${name}`, name, label, action, role, node });
        }
        if (typeof extras.kei_screen === "string" && node.isMesh) screens.push({ kind: extras.kei_screen, mesh: node });
    });
    const of = type => [...anchors.values()].filter(a => a.type === type);
    const home = anchors.get(spec.home) ?? of("stand").find(a => a.name.endsWith(".home")) ?? of("stand")[0] ?? anchors.values().next().value ?? null;
    const firstCamera = cameras.get(spec.camera) ?? cameras.get("camera.main") ?? cameras.values().next().value ?? null;
    // An anchor for a wish: { type, name? } — the named one if it is there, else the first of that type.
    const anchor = want => !want ? null : typeof want === "string" ? anchors.get(want) ?? null : (want.name && anchors.get(want.name)) || of(want.type)[0] || null;
    // The names written in Blender for the room's top-level objects (layouts name furniture by them).
    const names = new Map(root.children.map(n => [n, original(n)]));
    return { id: spec.id ?? "scene", root, anchors, cameras, objects, screens, lights, lamps, windows, home, firstCamera, anchor, names, types: [...new Set([...anchors.values()].map(a => a.type))] };
}
