// A look at one GLB before it is taken in (Kei Scene's "物（GLB）…"): turning slowly on a floor grid beside a
// person 1.6 m tall, so its size is plain at once. Drag to turn, wheel to come closer.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";

export function createPreview(canvas) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 0.01, 500);
    // Something to reflect, so metal (gold, steel) shows as metal rather than black.
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 1;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(2, 4, 3); scene.add(sun);
    // A soft round floor (a disc, not lines: calmer, and drawn the same everywhere).
    const grid = new THREE.Mesh(new THREE.CircleGeometry(2.2, 64), new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 1 }));
    grid.rotation.x = -Math.PI / 2; scene.add(grid);
    // The person, for scale: a soft grey figure 1.6 m tall.
    const person = new THREE.Group(), skin = new THREE.MeshStandardMaterial({ color: 0xaab0bb, roughness: 0.9, transparent: true, opacity: 0.5 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.9, 6, 16), skin); torso.position.y = 0.66;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), skin); head.position.y = 1.47;
    person.add(torso, head); scene.add(person);
    let item = null, vrm = null, clock = performance.now(), yaw = 0.6, pitch = 0.32, dist = 3, auto = true, raf = 0, drag = null;
    const target = new THREE.Vector3(0, 0.5, 0);
    function size() { const w = canvas.clientWidth || 300, h = canvas.clientHeight || 200; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    function frame() {
        raf = requestAnimationFrame(frame);
        if (auto && !drag) yaw += 0.004;
        draw();
    }
    function draw() {
        const now = performance.now(); vrm?.update(Math.min(0.1, (now - clock) / 1000)); clock = now;
        camera.position.set(target.x + Math.sin(yaw) * Math.cos(pitch) * dist, target.y + Math.sin(pitch) * dist, target.z + Math.cos(yaw) * Math.cos(pitch) * dist);
        camera.lookAt(target);
        renderer.render(scene, camera);
    }
    canvas.addEventListener("pointerdown", e => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; auto = false; canvas.setPointerCapture?.(e.pointerId); });
    canvas.addEventListener("pointermove", e => { if (!drag) return; yaw = drag.yaw - (e.clientX - drag.x) * 0.01; pitch = Math.min(1.4, Math.max(-0.3, drag.pitch + (e.clientY - drag.y) * 0.006)); });
    canvas.addEventListener("pointerup", () => { drag = null; });
    canvas.addEventListener("wheel", e => { e.preventDefault(); dist = Math.min(200, Math.max(0.2, dist * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });
    // Shows the GLB: stood on the floor, centred; the person beside it. Returns its size in metres and its weight.
    async function load(bytes) {
        const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const loader = new GLTFLoader(); loader.register(parser => new VRMLoaderPlugin(parser));
        const gltf = await loader.parseAsync(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), "");
        if (item) scene.remove(item);
        // A VRM is shown as one (its own materials and face), facing the camera like any other.
        vrm = gltf.userData.vrm ?? null;
        if (vrm) VRMUtils.rotateVRM0(vrm);
        item = vrm ? vrm.scene : gltf.scene;
        const box = new THREE.Box3().setFromObject(item), s = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
        item.position.set(-c.x, -box.min.y, -c.z);
        scene.add(item);
        // Something big enough to compare stands beside the person and both are framed; a small thing fills the view
        // alone (its size is said in cm beside the picture).
        const big = Math.max(s.x, s.y, s.z), beside = big >= 0.4;
        person.visible = beside;
        person.position.set(-(s.x / 2 + 0.35), 0, 0);
        const all = new THREE.Box3().setFromObject(item);
        if (beside) all.union(new THREE.Box3().setFromObject(person));
        const span = all.getSize(new THREE.Vector3()), mid = all.getCenter(new THREE.Vector3());
        target.copy(mid);
        const half = Math.max(span.y / 2, span.x / 2 / Math.max(0.5, camera.aspect), span.z / 2) * 1.25;
        dist = Math.max(0.15, half / Math.tan(camera.fov * Math.PI / 360) + Math.max(span.x, span.z) / 2);
        const floor = Math.max(1, Math.max(span.x, span.z) * 1.3);
        grid.scale.set(floor / 2.2 * 1.6, floor / 2.2 * 1.6, 1);
        let triangles = 0, meshes = 0;
        item.traverse(o => { if (o.isMesh) { meshes++; const g = o.geometry; triangles += (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3; } });
        const meta = vrm?.meta, about = vrm ? { version: meta?.metaVersion === "0" ? "0" : "1", name: meta?.name ?? meta?.title ?? null,
            authors: meta?.authors ?? (meta?.author ? [meta.author] : []), expressions: Object.keys(vrm.expressionManager?.expressionMap ?? {}).length,
            bones: Object.keys(vrm.humanoid?.humanBones ?? {}).length } : null;
        return { size: s.toArray().map(v => +v.toFixed(3)), triangles: Math.round(triangles), meshes, animations: gltf.animations?.length ?? 0, vrm: about };
    }
    size(); frame();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(size) : null; ro?.observe(canvas);
    return { load, draw, resize: size, state: () => ({ target: target.toArray(), dist, yaw, pitch, camera: camera.position.toArray(), near: camera.near, aspect: camera.aspect }), dispose() { cancelAnimationFrame(raf); ro?.disconnect(); scene.environment?.dispose(); pmrem.dispose(); renderer.dispose(); } };
}
