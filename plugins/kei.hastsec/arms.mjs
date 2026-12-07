/**
 * Shared by every source of motion: what a joint may do on this rig, and arms that bend like arms.
 *
 * HAST-SEC's joint ranges come from the pinned checkout. Its finger ranges are written for VRM 0 axes, where a left
 * finger curls about +Z; on a VRM 1 rig (what the renderer reports) it curls about -Z, so the ranges are taken from
 * the other hand there.
 */
const FINGER = /Thumb|Index|Middle|Ring|Little/;
const other = name => name.startsWith("left") ? "right" + name.slice(4) : "left" + name.slice(5);

export function limiter({ projectJoint, violation }, strength = 0) {
    const of = name => FINGER.test(name) ? other(name) : name;
    return { limit: (name, q) => projectJoint(of(name), q, strength), over: (name, q) => violation(of(name), q) };
}

const frameOf = (THREE, x, bend) => {
    const y = new THREE.Vector3().crossVectors(x, bend);
    if (y.lengthSq() < 1e-8) y.set(0, 1, 0).addScaledVector(x, -x.y);
    y.normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
};
const X = THREE => new THREE.Vector3(1, 0, 0);
/** Turn about the X axis contained in q, and what is left of q without it (q = rest * turn). */
export function rollOf(THREE, q) {
    const turn = new THREE.Quaternion(q.x, 0, 0, q.w);
    if (turn.lengthSq() < 1e-9) return { angle: 0, rest: q.clone() };
    turn.normalize();
    let angle = 2 * Math.atan2(turn.x, turn.w);
    if (angle > Math.PI) angle -= 2 * Math.PI; else if (angle < -Math.PI) angle += 2 * Math.PI;
    return { angle, rest: q.clone().multiply(turn.invert()) };
}

/**
 * The same arm and hand directions with the elbow as a hinge: the upper arm is turned so that the bend lies in the
 * hinge's plane, and the hand's turn is shared with the forearm. `axis`/`fore` are the bones' own directions.
 */
export function hinged(THREE, side, { upper, lower, hand }, axis, fore) {
    const s = side === "left" ? 1 : -1;
    const armDir = axis.clone().applyQuaternion(upper), whole = upper.clone().multiply(lower), foreDir = fore.clone().applyQuaternion(whole);
    const flex = Math.acos(Math.max(-1, Math.min(1, armDir.dot(foreDir))));
    const bend = foreDir.clone().addScaledVector(armDir, -foreDir.dot(armDir));
    // Almost straight, the plane of the bend means nothing: the arm is left as it is.
    const share = Math.max(0, Math.min(1, (flex - .1) / .35)), k = share * share * (3 - 2 * share);
    if (k <= 0) return { upper: upper.clone(), lower: lower.clone(), hand: hand.clone() };
    const turned = frameOf(THREE, armDir, bend.normalize()).multiply(frameOf(THREE, axis, new THREE.Vector3(0, 0, 1)).invert());
    const up = upper.clone().slerp(turned, k);
    // The hinge takes the angle; whatever is left over of the blend keeps the forearm's direction exact.
    const low = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -s * flex);
    const reached = fore.clone().applyQuaternion(up.clone().multiply(low));
    low.premultiply(up.clone().invert().multiply(new THREE.Quaternion().setFromUnitVectors(reached, foreDir)).multiply(up));
    const wrist = up.clone().multiply(low).invert().multiply(whole).multiply(hand);
    const { angle } = rollOf(THREE, wrist), part = Math.max(-1.35, Math.min(1.35, angle * .7));
    const roll = new THREE.Quaternion().setFromAxisAngle(X(THREE), part);
    low.multiply(roll);
    return { upper: up, lower: low, hand: roll.invert().multiply(wrist) };
}

/** Evens out 20 Hz frames without delaying them (about 50 ms). */
export function soften(THREE, frames, passes = 1) {
    let q = frames.map(f => f.map(v => new THREE.Quaternion().fromArray(v)));
    for (let n = 0; n < passes; n++) q = q.map((f, i) => f.map((c, j) => {
        const sum = [0, 0, 0, 0];
        for (const [d, w] of [[-2, 1], [-1, 4], [0, 6], [1, 4], [2, 1]]) {
            const o = q[Math.max(0, Math.min(q.length - 1, i + d))][j], sign = o.dot(c) < 0 ? -w : w;
            sum[0] += o.x * sign; sum[1] += o.y * sign; sum[2] += o.z * sign; sum[3] += o.w * sign;
        }
        return new THREE.Quaternion(...sum).normalize();
    }));
    return q.map(f => f.map(v => v.toArray()));
}
