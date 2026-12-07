// Composed motions solved by the real HAST-SEC controller on the shipped model's rig.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { HAST, PLUGIN, loadRig } from "./rig.mjs";
const load = file => import(pathToFileURL(file));
const THREE = await load(path.join(HAST, "node_modules/three/build/three.module.js"));
const { normalizePlan, HAND_PLACES } = await load(path.join(PLUGIN, "compose.mjs"));
const library = JSON.parse(execFileSync(process.execPath, [path.join(PLUGIN, "solve.mjs"), HAST, "library"]));
const rig = await loadRig(THREE, library.bones);
const solve = request => JSON.parse(spawnSync(process.execPath, [path.join(PLUGIN, "solve.mjs"), HAST, "solve"], { input: JSON.stringify({ rig, ...request }) }).stdout);
function replay(clip, frame) {
    const root = new THREE.Object3D(), nodes = [];
    library.bones.forEach((name, i) => { const o = new THREE.Object3D(); o.position.fromArray(rig.offsets[i]); (nodes[rig.parents[i]] ?? root).add(o); nodes.push(o); });
    const at = name => nodes[library.bones.indexOf(name)];
    at("leftUpperArm").quaternion.setFromEuler(new THREE.Euler(0, 0, -1.1)); at("rightUpperArm").quaternion.setFromEuler(new THREE.Euler(0, 0, 1.1));
    clip.mask.forEach((name, j) => at(name).quaternion.fromArray(clip.frames[frame][j]));
    root.updateMatrixWorld(true);
    return name => at(name).getWorldPosition(new THREE.Vector3());
}
test("the library advertises composing", () => assert.ok(library.motions.some(m => m.id === "hast.compose" && m.handPlaces.length === HAND_PLACES.length)));
for (const hand of ["cheek", "up", "heart", "front", "crown", "hip"]) test(`right hand: ${hand}`, () => {
    const { state, clip, diagnostics } = solve({ motion: "hast.compose", plan: { seconds: 2.4, keys: [{ at: .35, right: { hand, shape: "open" } }, { at: .7, right: { hand } }] } });
    assert.equal(state, "ready");
    assert.ok(diagnostics.maxBoneErrorM < 1e-6 && diagnostics.maxRangeErrorDegrees < 1e-3);
    assert.ok(clip.frames.length <= 181 && clip.frames.every(f => f.length === clip.mask.length));
    const rest = replay(clip, 0), peak = replay(clip, 32), end = replay(clip, clip.frames.length - 1);
    assert.ok(peak("rightHand").distanceTo(rest("rightHand")) > .08, "it moves");
    assert.ok(end("rightHand").distanceTo(rest("rightHand")) < .12, "and comes back");
    assert.ok(peak("rightHand").x < .12, "on her own right side");
    if (hand === "cheek" || hand === "crown") assert.ok(peak("rightMiddleDistal").y > peak("neck").y);      // the wrist stays below, the fingers reach
    if (hand === "up") assert.ok(peak("rightHand").y > peak("head").y + .15);
    if (hand === "front") assert.ok(peak("rightHand").z > .2);
});
test("both hands, head and torso together", () => {
    const { state, clip } = solve({ motion: "hast.compose", plan: { seconds: 3, keys: [{ at: .3, left: { hand: "together" }, right: { hand: "together" }, torso: { lean: 18 }, head: { pitch: 15, yaw: 20 } }, { at: .7, head: { yaw: -20 } }] } });
    assert.equal(state, "ready");
    assert.equal(clip.beat.handedness, "both");
    assert.equal(clip.beat.ownsHead, true);
});
test("plans are bounded and unknown instructions refused", () => {
    assert.equal(normalizePlan({ keys: [{ at: .5, head: { yaw: 999 } }] }).keys[0].head.yaw, 50);
    for (const plan of [{}, { keys: [] }, { keys: [{ at: .5, exec: 1 }] }, { keys: [{ at: .5, left: { hand: "__proto__" } }] }, { keys: [{ at: .6, head: {} }, { at: .5, head: {} }] }, { keys: Array(9).fill({ at: .5 }) }, { keys: [{ at: .5, head: { yaw: "1" } }] }])
        assert.throws(() => normalizePlan(plan), /invalid_intent/);
    assert.equal(solve({ motion: "hast.compose", plan: { keys: [{ at: .5, left: { hand: "x" } }] } }).code, "invalid_intent");
});

// Where the parts of the hands are, from the clip itself.
function posed(plan, frame) {
    const { state, clip } = solve({ motion: "hast.compose", plan });
    assert.equal(state, "ready");
    const root = new THREE.Object3D(), nodes = new Map();
    library.bones.forEach((name, i) => { const o = new THREE.Object3D(); o.position.fromArray(rig.offsets[i]); (nodes.get(library.bones[rig.parents[i]]) ?? root).add(o); nodes.set(name, o); });
    nodes.get("leftUpperArm").quaternion.setFromEuler(new THREE.Euler(0, 0, -1.1)); nodes.get("rightUpperArm").quaternion.setFromEuler(new THREE.Euler(0, 0, 1.1));
    clip.mask.forEach((name, j) => nodes.get(name).quaternion.fromArray(clip.frames[Math.round(frame * clip.frames.length)][j]));
    root.updateMatrixWorld(true);
    return { at: name => nodes.get(name).getWorldPosition(new THREE.Vector3()), palm: side => new THREE.Vector3(0, -1, 0).applyQuaternion(nodes.get(side + "Hand").getWorldQuaternion(new THREE.Quaternion())) };
}
const hold = (side, pose) => ({ seconds: 3, keys: [{ at: .35, [side]: pose }, { at: .7, [side]: pose }] });
for (const side of ["left", "right"]) {
    test(`${side} fingers close towards the palm, and each shape is its own`, () => {
        const tip = (shape, finger) => { const p = posed(hold(side, { hand: "frontHigh", shape }), .5), n = p.palm(side); return p.at(side + finger + "Distal").sub(p.at(side + "Hand")).dot(n); };
        assert.ok(tip("fist", "Middle") > tip("open", "Middle") + .02, "curled to the palm's side");
        assert.ok(tip("point", "Index") < tip("point", "Ring") - .02);
        assert.ok(tip("peace", "Middle") < tip("peace", "Ring") - .02);
    });
    test(`the ${side} palm faces as asked`, () => {
        for (const [hand, palm, want] of [["wave", "front", [0, 0, 1]], ["offer", "up", [0, 1, 0]], ["frontLow", "down", [0, -1, 0]]])
            assert.ok(posed(hold(side, { hand, shape: "open", palm }), .5).palm(side).dot(new THREE.Vector3(...want)) > .6, hand + " " + palm);
    });
    test(`prepared gestures bend the ${side} elbow like a hinge`, () => {
        for (const motion of ["greeting-wave", "hesitate-pause", "explain-open-palm"]) for (let variantIndex = 0; variantIndex < 3; variantIndex++) {
            const { clip } = solve({ motion, variantIndex, strength: .9 }), j = clip.mask.indexOf(side + "LowerArm");
            if (j >= 0) for (const f of clip.frames) { const d = new THREE.Vector3(side === "left" ? 1 : -1, 0, 0).applyQuaternion(new THREE.Quaternion(...f[j])); assert.ok(Math.abs(d.y) < .5, motion + " " + d.y); }
        }
    });
}
test("a motion is ready before the sentence is over", () => {
    for (const request of [{ motion: "right-挥手打招呼", variantIndex: 0 }, { motion: "hast.compose", plan: hold("right", { hand: "chin" }) }]) assert.ok(solve(request).diagnostics.solveMs < 700);
});
test("captured variants that do something else are left out", () => {
    const wave = library.motions.find(m => m.id === "right-挥手打招呼");
    assert.deepEqual(wave.variants.map(v => v.id), ["skill-3", "skill-4", "skill-5"]);
    assert.equal(wave.title, "右手を振って挨拶する");
    for (const v of wave.variants) assert.equal(solve({ motion: wave.id, variant: v.id, variantIndex: 9 }).diagnostics.variantId, v.id);
});
