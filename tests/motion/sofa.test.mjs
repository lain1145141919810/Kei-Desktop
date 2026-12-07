// The room as Codex built it: a click on the sofa must reach "lounge", and that must seat her reading.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { HAST, ROOT } from "./rig.mjs";
const THREE = await import(pathToFileURL(path.join(HAST, "node_modules/three/build/three.module.js")));
const art = path.join(ROOT, "app/src/renderer/character/character-art");
const room = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(art, JSON.parse(fs.readFileSync(path.join(art, "index.json"))).office.file))));
const code = fs.readFileSync(path.join(ROOT, "app/src/renderer/character/kei-character.js"), "utf8");

test("rays from the home camera hit the sofa", () => {
    const group = new THREE.Group();
    for (const m of room.meshes) {
        if (m.paint === "glass") continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(m.faces.flatMap(f => f.slice(1, 4).flatMap(i => m.xyz[i])), 3));
        const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
        mesh.userData = { tag: m.tag, name: m.name };
        group.add(mesh);
    }
    group.updateMatrixWorld(true);
    const { position, target, fov } = room.cameras.home;
    const camera = new THREE.PerspectiveCamera(fov, 1672 / 941, .08, 80);
    camera.position.fromArray(position); camera.lookAt(...target); camera.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    const hits = [];
    for (let y = -.6; y <= .2; y += .04) for (let x = .4; x <= .98; x += .04) {
        ray.setFromCamera(new THREE.Vector2(x, y), camera);
        const first = ray.intersectObject(group, true)[0];
        if (first?.object.userData.tag === "lounge") hits.push([Math.round((x + 1) * 50), Math.round((1 - y) * 50), first.object.userData.name]);
    }
    console.log("sofa on screen, % of width/height:", JSON.stringify([Math.min(...hits.map(h => h[0])), Math.max(...hits.map(h => h[0])), Math.min(...hits.map(h => h[1])), Math.max(...hits.map(h => h[1]))]), hits.length, [...new Set(hits.map(h => h[2].split(" /")[0]))].join(","));
    assert.ok(hits.filter(h => h[2].startsWith("Sofa")).length >= 3);
});
test("a sofa click seats her and starts reading, and talking brings her back", () => {
    const start = code.indexOf("var ji=(t,e,n)=>"), end = code.indexOf("function oi(t,e,n,i,a,s)");
    const Life = new Function(code.slice(start, end) + ";return Pn;")();
    const places = { home: { x: 0, z: 0 }, seat: { x: 1, z: 1 }, window: { x: 2, z: 2 }, shelf: { x: 3, z: 3 }, readingSeat: { x: 2.8, z: -6.3, yaw: .04 } };
    const life = new Life(0);
    let t = 0, state;
    const run = (ms, flags) => { for (const end = t + ms; t < end; t += 16) state = life.update(t, places, flags); };
    run(200); assert.equal(state.shot, "home");
    life.preview = true;                    // what a click on "lounge" does
    run(3000);
    assert.ok(state.shot.startsWith("rest-"));
    assert.deepEqual([state.reading, state.seat, state.gesture, state.fadeAlpha], [true, 1, "reading", 0]);
    run(3000, { conversation: true });
    assert.deepEqual([state.shot, state.reading], ["home", false]);
});

test("every clickable thing of the recording keeps its original action", () => {
    const targets = new Map([...code.matchAll(/\{id:"([a-z-]+)",label:"[^"]*",action:"([a-z-]+)"/g)].map(m => [m[1], m[2]]));
    assert.deepEqual(Object.fromEntries(targets), { shelf: "reading-button", board: "focus-button", monitor: "sessions-button", lounge: "office-stroll-preview" });
    const desktop = path.join(ROOT, "app/src/renderer/desktop");
    for (const [file, id] of [["reading.js", "reading-button"], ["focus-chip.js", "focus-button"], ["sessions.js", "sessions-button"]]) assert.ok(fs.readFileSync(path.join(desktop, file), "utf8").includes(`"${id}"`), id);
    const tags = new Set(room.meshes.map(m => m.tag));
    for (const tag of ["shelf", "board", "monitor", "monitor-left", "keyboard", "lounge"]) assert.ok(tags.has(tag), tag);
    assert.ok(code.includes('if(!F){o?.pick(r);return}'), "a click beside her goes to the room");
    assert.ok(code.includes('j(t,"kei:stage-hit",()=>{M.activity(performance.now())})'), "a click on her calls her back");
});
