/**
 * LLM-composed motion. The language model describes a few semantic key poses ("left hand at
 * the cheek", "head tilted", "torso turned"); this file turns them into joint targets on the
 * active rig, keeps every joint within HAST-SEC's ranges and gives the motion the time it needs.
 * Feet and hips do not move, so balance and foot contact need no solving; the renderer keeps the
 * arms clear of the body. (The v9 controller took 2 to 3 s for this, longer than the sentence.)
 *
 * Nothing here trusts the plan: every value is checked and clamped, and the solver has the
 * last word on what the body may do. Legs stay with the captured library.
 */

import { limiter, rollOf, soften } from "./arms.mjs";

export const COMPOSE_ID = "hast.compose";
export const MAX_KEYS = 8;
export const RATE = 20;

// Hand places relative to the rig, in units of arm length: [outward, up, forward] from an anchor.
const PLACES = {
    rest: null,
    hip: ["hips", .34, .02, .06], belly: ["spine", .12, .0, .43], chest: ["chest", .10, .10, .47], heart: ["chest", -.04, .14, .46],
    // The wrist is placed; the hand goes on from there towards the face.
    chin: ["head", .20, -.27, .30], cheek: ["head", .34, -.20, .20], mouth: ["head", .24, -.17, .34], ear: ["head", .46, .0, .08],
    forehead: ["head", .36, .16, .26], crown: ["head", .22, .42, .06], behindHead: ["head", .30, .16, -.08],
    side: ["shoulder", .88, -.12, .06], low: ["shoulder", .40, -.70, .28], front: ["shoulder", .12, -.08, .90], frontLow: ["shoulder", .18, -.42, .70],
    frontHigh: ["shoulder", .20, .30, .78], up: ["shoulder", .22, .92, .10], upOut: ["shoulder", .68, .62, .10], wave: ["shoulder", .46, .42, .26],
    across: ["chest", -.32, .08, .48], open: ["shoulder", .62, -.40, .44], offer: ["shoulder", .22, -.42, .62], together: ["chest", .05, .02, .48],
};
export const HAND_PLACES = Object.keys(PLACES);
export const HAND_SHAPES = ["relaxed", "open", "fist", "point", "peace", "thumb"];
const PALMS = { in: null, down: [0, -1, 0], up: [0, 1, 0], front: [0, 0, 1], back: [0, 0, -1] };
// Where the palm faces when nothing is said: [inward, up, forward] for each place.
const FACING = { wave: [0, 0, 1], up: [0, 0, 1], upOut: [0, 0, 1], frontHigh: [0, -.3, 1], offer: [.3, 1, .2], open: [.2, 1, .5], front: [.6, -.8, 0], frontLow: [.6, -.8, 0],
    hip: [1, -.2, -.5], belly: [.5, 0, -1], chest: [.4, 0, -1], heart: [.3, 0, -1], across: [.2, 0, -1], together: [1, 0, 0], chin: [.6, .2, -1], cheek: [1, 0, -.5], mouth: [.6, 0, -1], ear: [1, 0, .2], forehead: [.4, -.3, -1], crown: [.5, -1, -.2], behindHead: [.4, 0, 1] };
export const PALM_DIRECTIONS = Object.keys(PALMS);
const PARTS = new Set(["at", "head", "torso", "left", "right"]);

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const bad = () => { throw new Error("invalid_intent"); };
function amount(value, low, high) {
    if (value === undefined) return 0;
    if (typeof value !== "number" || !Number.isFinite(value)) bad();
    return Math.max(low, Math.min(high, value));
}
function only(value, keys) {
    if (!object(value) || Object.keys(value).some(key => !keys.includes(key))) bad();
    return value;
}
function arm(value) {
    only(value, ["hand", "shape", "palm", "dx", "dy", "dz"]);
    const hand = value.hand ?? "rest";
    const shape = value.shape ?? "relaxed";
    const palm = value.palm ?? "in";
    if (!Object.hasOwn(PLACES, hand) || !HAND_SHAPES.includes(shape) || !Object.hasOwn(PALMS, palm)) bad();
    return { hand, shape, palm, dx: amount(value.dx, -.4, .4), dy: amount(value.dy, -.4, .4), dz: amount(value.dz, -.4, .4) };
}

/** Strict, bounded copy of a plan. Missing parts of a key keep the previous key's value. */
export function normalizePlan(raw) {
    only(raw, ["seconds", "keys"]);
    const seconds = amount(raw.seconds ?? 2, .8, 6);
    if (!Array.isArray(raw.keys) || !raw.keys.length || raw.keys.length > MAX_KEYS) bad();
    let last = -1;
    const keys = raw.keys.map(key => {
        if (!object(key) || Object.keys(key).some(name => !PARTS.has(name))) bad();
        const at = amount(key.at ?? .5, .05, .95);
        if (at <= last) bad();
        last = at;
        const out = { at };
        if (key.head !== undefined) { only(key.head, ["pitch", "yaw", "roll"]); out.head = { pitch: amount(key.head.pitch, -30, 35), yaw: amount(key.head.yaw, -50, 50), roll: amount(key.head.roll, -25, 25) }; }
        if (key.torso !== undefined) { only(key.torso, ["lean", "turn", "side"]); out.torso = { lean: amount(key.torso.lean, -10, 24), turn: amount(key.torso.turn, -35, 35), side: amount(key.torso.side, -16, 16) }; }
        for (const side of ["left", "right"]) if (key[side] !== undefined) out[side] = arm(key[side]);
        return out;
    });
    return { seconds, keys };
}

function fingers(THREE, side, shape) {
    const s = side === "left" ? -1 : 1;
    const curl = { relaxed: [.30, .30, .34, .38], open: [.04, .04, .04, .04], fist: [1.15, 1.2, 1.2, 1.2], point: [.04, 1.2, 1.2, 1.2], peace: [.04, .04, 1.2, 1.2], thumb: [1.15, 1.2, 1.2, 1.2] }[shape];
    const thumb = { relaxed: .25, open: .05, fist: .9, point: .8, peace: .9, thumb: -.4 }[shape];
    const spread = { open: .10, peace: .12 }[shape] ?? 0;
    const out = new Map();
    const q = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, "YXZ"));
    ["Index", "Middle", "Ring", "Little"].forEach((name, i) => {
        const fan = [1, .3, -.5, -1.1][i] * spread * s;
        // A left finger points to +X with the palm down, so it curls about -Z; a right one about +Z.
        out.set(side + name + "Proximal", q(0, fan, s * curl[i] * .95));
        out.set(side + name + "Intermediate", q(0, 0, s * curl[i] * .9));
        out.set(side + name + "Distal", q(0, 0, s * curl[i] * .6));
    });
    out.set(side + "ThumbMetacarpal", q(.06, s * .12, 0));
    // The thumb closes over the palm: towards the little finger and down.
    out.set(side + "ThumbProximal", q(0, -s * thumb * .55, s * Math.max(0, thumb) * .35));
    out.set(side + "ThumbDistal", q(0, -s * thumb * .7, 0));
    return out;
}

/** Joint targets (local rotations) for one complete pose, on a posed copy of the rig. */
function solvePose(THREE, controller, bones, base, pose) {
    const node = name => controller.node(name);
    bones.forEach((name, i) => node(name).quaternion.fromArray(base[i]));
    const rad = Math.PI / 180;
    const euler = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x * rad, y * rad, z * rad, "YXZ"));
    for (const [name, share] of [["spine", .45], ["chest", .55]])
        node(name).quaternion.multiply(euler(pose.torso.lean * share, pose.torso.turn * share, pose.torso.side * share));
    // The body takes part in what the hands do: the chest turns a little towards a reaching hand.
    const reachOf = side => { const p = PLACES[pose[side].hand]; return p ? p[3] + .6 * Math.max(0, p[2]) : 0; };
    const [l, r] = [reachOf("left"), reachOf("right")];
    node("chest").quaternion.multiply(euler(1.5 * Math.max(l, r), 5 * (r - l), 2.5 * (l - r)));
    for (const [name, share] of [["neck", .4], ["head", .6]])
        node(name).quaternion.multiply(euler(pose.head.pitch * share, pose.head.yaw * share, pose.head.roll * share));
    const root = node("hips").parent;
    root.updateMatrixWorld(true);
    const world = name => node(name).getWorldPosition(new THREE.Vector3());
    for (const side of ["left", "right"]) {
        const hand = pose[side];
        for (const [name, q] of fingers(THREE, side, hand.shape)) node(name)?.quaternion.copy(q);
        const place = PLACES[hand.hand];
        if (!place && !hand.dx && !hand.dy && !hand.dz) continue;
        const s = side === "left" ? 1 : -1;
        const upper = node(side + "UpperArm"), lower = node(side + "LowerArm");
        const shoulder = world(side + "UpperArm");
        const l1 = lower.position.length(), l2 = node(side + "Hand").position.length();
        const reach = l1 + l2;
        // Anchors follow the torso or the head, so a hand at the cheek stays there when she leans.
        const anchorName = place?.[0] ?? "shoulder";
        const frame = node(anchorName === "head" ? "head" : anchorName === "hips" ? "hips" : "chest").getWorldQuaternion(new THREE.Quaternion());
        const anchor = anchorName === "shoulder" ? shoulder : world(anchorName);
        const offset = place ? place.slice(1) : [.18, -.94, .06];
        const local = new THREE.Vector3(s * (offset[0] + hand.dx), offset[1] + hand.dy, offset[2] + hand.dz).multiplyScalar(reach);
        const target = anchor.clone().add(local.applyQuaternion(frame));
        const to = target.clone().sub(shoulder);
        const distance = Math.max(reach * .34, Math.min(reach * .985, to.length()));
        const dir = to.lengthSq() > 1e-9 ? to.normalize() : new THREE.Vector3(0, -1, 0);
        const wrist = shoulder.clone().addScaledVector(dir, distance);
        // The shoulder follows the arm: up when the hand is raised, forward when it reaches out.
        const lift = Math.max(0, dir.y + .35), forth = Math.max(0, dir.z);
        node(side + "Shoulder").quaternion.copy(euler(0, -s * 7 * forth, s * 11 * lift));
        // Elbow points down, outward and a little back; overhead it opens to the side.
        const face = anchorName === "head" && hand.hand !== "crown" && hand.hand !== "behindHead";
        const pole = face ? new THREE.Vector3(s * .28, -1, .1).applyQuaternion(frame) : new THREE.Vector3(s * (.55 + Math.max(0, dir.y) * .5), -1 + Math.max(0, dir.y) * .7, -.22).applyQuaternion(frame);
        pole.addScaledVector(dir, -pole.dot(dir));
        if (pole.lengthSq() < 1e-6) pole.set(s, 0, 0).addScaledVector(dir, -s * dir.x);
        pole.normalize();
        const along = (l1 * l1 - l2 * l2 + distance * distance) / (2 * distance);
        const elbow = shoulder.clone().addScaledVector(dir, along).addScaledVector(pole, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
        // A hand at the face comes from below, with the elbow near the body.
        // Upper arm: bone axis along shoulder->elbow, with the hinge axis across the bend plane.
        const axis = lower.position.clone().normalize();
        const frameOf = (x, bend) => {
            const y = new THREE.Vector3().crossVectors(x, bend);
            if (y.lengthSq() < 1e-8) y.set(0, 1, 0).addScaledVector(x, -x.y);
            y.normalize();
            return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
        };
        const restFrame = frameOf(axis, new THREE.Vector3(0, 0, 1));
        const parentQ = upper.parent.getWorldQuaternion(new THREE.Quaternion());
        const armDir = elbow.clone().sub(shoulder).normalize();
        const foreDir = wrist.clone().sub(elbow).normalize();
        const bend = foreDir.clone().addScaledVector(armDir, -foreDir.dot(armDir));
        const upperWorld = frameOf(armDir, bend.lengthSq() > 1e-6 ? bend : pole.clone().negate()).multiply(restFrame.clone().invert());
        upper.quaternion.copy(parentQ.clone().invert().multiply(upperWorld));
        const flex = Math.acos(Math.max(-1, Math.min(1, armDir.dot(foreDir))));
        lower.quaternion.setFromEuler(new THREE.Euler(0, -s * flex, 0, "YXZ"));
        // The forearm rolls until the palm faces as wanted (as far as it can); the wrist adds the last third.
        const facing = PALMS[hand.palm] ?? (hand.palm === "in" && FACING[hand.hand] ? [-s * FACING[hand.hand][0], FACING[hand.hand][1], FACING[hand.hand][2]] : null);
        let roll = 0;
        if (hand.shape === "thumb" && hand.palm === "in" && facing) facing.splice(0, 3, -s, 0, 0);      // a thumb goes up
        if (facing) {
            const foreQ = upperWorld.clone().multiply(lower.quaternion), want = new THREE.Vector3(...facing).normalize().applyQuaternion(frame.clone());
            want.addScaledVector(foreDir, -want.dot(foreDir));
            const clear = want.length(), palm = new THREE.Vector3(0, -1, 0).applyQuaternion(foreQ);
            if (clear > .15) {
                want.normalize();
                roll = Math.atan2(new THREE.Vector3().crossVectors(palm, want).dot(foreDir), palm.dot(want)) * s * Math.min(1, clear / .5);
                // Past a half turn the other way round is meant; a forearm turns about 95 degrees each way.
                roll = Math.max(-1.65, Math.min(1.65, roll));
            }
        }
        lower.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), roll * .72));
        node(side + "Hand").quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), roll * .28);
        root.updateMatrixWorld(true);
    }
    return bones.map(name => node(name).quaternion.clone());
}

const REST = () => ({
    head: { pitch: 0, yaw: 0, roll: 0 }, torso: { lean: 0, turn: 0, side: 0 },
    left: { hand: "rest", shape: "relaxed", palm: "in", dx: 0, dy: 0, dz: 0 }, right: { hand: "rest", shape: "relaxed", palm: "in", dx: 0, dy: 0, dz: 0 },
});

function usedMask(plan, bones) {
    const used = new Set();
    const mark = (...patterns) => bones.forEach(name => { if (patterns.some(p => p.test(name))) used.add(name); });
    for (const key of plan.keys) {
        if (key.head) mark(/^(neck|head)$/);
        if (key.torso) mark(/^(spine|chest)$/);
        for (const side of ["left", "right"]) if (key[side]) mark(/^(spine|chest)$/, new RegExp(`^${side}(Shoulder|UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Little)`));
    }
    return bones.map((name, i) => i).filter(i => used.has(bones[i]));
}

const MEAN_SPEED = 3.3;     // rad/s between two keys
// Parts of the body do not move in step: the trunk and head begin, the hand and fingers trail (seconds).
const LAG = name => /^(hips|spine|chest)$/.test(name) ? -.05 : /^(neck|head)$/.test(name) ? -.03 : /Shoulder$/.test(name) ? -.02 : /LowerArm$/.test(name) ? .05 : /Hand$/.test(name) ? .09 : /Thumb|Index|Middle|Ring|Little/.test(name) ? .12 : 0;

/** A path that goes through the key poses without halting at them; it only comes to rest where it turns back. */
function passing(THREE, track, times) {
    const n = track.length, memo = new Map();
    const curve = j => {
        const first = track[0][j], inverse = first.clone().invert();
        const values = track.map(q => { const d = inverse.clone().multiply(q[j]).normalize(); if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w); const s = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z), k = s > 1e-9 ? 2 * Math.atan2(s, d.w) / s : 0; return [d.x * k, d.y * k, d.z * k]; });
        const slopes = values.map((v, k) => [0, 1, 2].map(c => {
            if (k === 0 || k === n - 1) return 0;
            const h0 = times[k] - times[k - 1], h1 = times[k + 1] - times[k], d0 = (v[c] - values[k - 1][c]) / h0, d1 = (values[k + 1][c] - v[c]) / h1;
            return d0 * d1 <= 0 ? 0 : 3 * (h0 + h1) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
        }));
        return { first, values, slopes };
    };
    return (j, t) => {
        if (!memo.has(j)) memo.set(j, curve(j));
        const { first, values, slopes } = memo.get(j);
        t = Math.max(0, Math.min(times[n - 1], t));
        let k = 0;
        while (k < n - 2 && t > times[k + 1]) k++;
        const h = Math.max(1e-6, times[k + 1] - times[k]), u = (t - times[k]) / h, b = values[k], e = values[k + 1];
        // Quintic with no acceleration at the keys: hands start and stop softly.
        const u3 = u ** 3, u4 = u3 * u, u5 = u4 * u, w = 10 * u3 - 15 * u4 + 6 * u5, p = u - 6 * u3 + 8 * u4 - 3 * u5, r = -4 * u3 + 7 * u4 - 3 * u5;
        const v = new THREE.Vector3(...[0, 1, 2].map(c => b[c] + (e[c] - b[c]) * w + h * (slopes[k][c] * p + slopes[k + 1][c] * r)));
        const a = v.length();
        return a < 1e-9 ? first.clone() : first.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v.divideScalar(a), a));
    };
}

export function composeMotion({ plan: raw, speed = 1, strength = 1 }, { controller, bones, THREE, joints, rig }) {
    const started = performance.now();
    const plan = normalizePlan(raw);
    const mask = usedMask(plan, bones);
    if (!mask.length) bad();
    const seconds = Math.max(.8, Math.min(6.5, plan.seconds / speed));
    const base = rig.neutral.map(value => value.slice());
    for (const [name, angle] of [["leftUpperArm", -1.1], ["rightUpperArm", 1.1]])
        base[bones.indexOf(name)] = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, angle)).toArray();

    const restPose = bones.map((_, i) => new THREE.Quaternion().fromArray(base[i]));
    let held = REST();
    const poses = plan.keys.map(key => {
        held = { ...held, ...Object.fromEntries(Object.entries(key).filter(([name]) => name !== "at")) };
        const solved = solvePose(THREE, controller, bones, base, held);
        return solved.map((q, i) => restPose[i].clone().slerp(q, strength));
    });
    const track = [restPose, ...poses, restPose];
    // No part of the body has to hurry more than a person would: too short a stretch between two keys is given more time.
    let times = [0, ...plan.keys.map(key => key.at * seconds), seconds];
    const need = times.slice(1).map((t, k) => Math.max(...mask.map(j => track[k][j].angleTo(track[k + 1][j]))) / MEAN_SPEED);
    for (let k = 0; k < need.length; k++) { const short = need[k] - (times[k + 1] - times[k]); if (short > 0) times = times.map((t, i) => (i > k ? t + short : t)); }
    const fit = Math.min(1, 8 / times.at(-1));
    times = times.map(t => t * fit);
    const seconds_ = times.at(-1);
    const sample = passing(THREE, track, times);

    const { limit, over } = limiter(joints, 0);
    const step = 1 / RATE;
    const total = Math.round(seconds_ * RATE);
    const settle = 3;       // the fingers arrive last
    let frames = [], maxRange = 0;
    for (let i = 0; i <= total + settle && frames.length < 180; i++) {
        frames.push(mask.map(j => limit(bones[j], sample(j, i * step - LAG(bones[j]))).toArray()));
    }
    frames = soften(THREE, frames).map(f => f.map((q, k) => { const v = limit(bones[mask[k]], new THREE.Quaternion(...q)); maxRange = Math.max(maxRange, over(bones[mask[k]], v)); return v.toArray().map(value => Number(value.toFixed(7))); }));
    const names = mask.map(j => bones[j]);
    const durationMs = Math.round((frames.length - 1) / RATE * 1000);
    const peak = times[1 + Math.floor((plan.keys.length - 1) / 2)] * 1000;
    const ownsHead = names.includes("head");
    const sides = ["left", "right"].filter(side => names.includes(side + "Hand"));
    const handedness = sides.length === 2 ? "both" : sides[0] ?? "none";
    return {
        state: "ready",
        clip: { version: 1, motion: COMPOSE_ID, rate: RATE, mask: names, frames,
            beat: { prepMs: Math.round(peak * .55), peakMs: Math.round(peak), releaseMs: Math.round(times.at(-2) * 1000), durationMs, variantId: "composed", handedness, ownsHead, category: "composed" } },
        diagnostics: { sourceId: "kei:composed", category: "composed", variantId: "composed", handedness, ownsHead, stepMs: step * 1000,
            solveMs: Number((performance.now() - started).toFixed(1)), heldFrames: 0, maxBoneErrorM: 0, maxRangeErrorDegrees: maxRange * 180 / Math.PI },
    };
}
