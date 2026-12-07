// What keeps Kei alive between and under her gestures: breath, weight, gaze, blinking, the little movements of speech (createLife),
// and the hair, coat, skirt and ribbon that follow her body (createDangle). See docs/RENDERING.md, section 9.
const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
// Critically damped spring, solved exactly: the same path at 10 and at 144 pictures a second.
export function ease(s, to, w, dt) {
    const d = s.x - to, t = (s.v + w * d) * dt, e = Math.exp(-w * dt);
    s.x = to + (d + t) * e;
    s.v = (s.v - w * t) * e;
    return s.x;
}
const spring = (x = 0) => ({ x, v: 0 });
// Slow wandering in -1..1 that never repeats visibly.
const drift = (t, k) => .5 * Math.sin(t * .31 + k * 1.7) + .3 * Math.sin(t * .53 + k * 4.1) + .2 * Math.sin(t * .83 + k * 2.9);
// One bump between a and b, smooth at both ends.
const bump = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin(Math.PI * (t - a) / (b - a)) ** 2);

// The head gestures she makes without a body clip; u is 0..1 of their length.
export function headGesture(name, u, strength = 1) {
    if (name === "nod") return { pitch: strength * (.24 * bump(u, .08, .52) + .12 * bump(u, .44, .9) - .035 * bump(u, 0, .2)) };
    if (name === "tilt") return { roll: .18 * strength * smooth(u / .32) * (1 - smooth((u - .62) / .38)), pitch: .03 * strength * bump(u, .1, .8) };
    return { yaw: strength * .22 * Math.sin(u * TAU * 1.5) * bump(u, 0, 1) ** .6 * (1 - .35 * u) };
}
export const GESTURE_MS = { nod: 1150, tilt: 1500, shake: 1250 };

// How each mood sits in the body, in radians: p pitch, y yaw, r roll of the head, c chest, s shoulders; ex, ey where the eyes go.
const MOOD = {
    sad: { p: .09, c: .035, s: -.03, ey: .3 }, shadowed: { p: .1, c: .03, s: -.02, ey: .3 }, worried: { p: .03, r: .045, s: .012 }, bashful: { p: .06, y: .05, r: .05, s: .02, ex: .25, ey: .3 },
    flustered: { p: .02, r: -.03, s: .035 }, thoughtful: { p: -.015, y: .04, r: .065, ex: .4, ey: -.35 }, serious: { p: .015 }, happy: { p: -.025, r: .03, c: -.02, s: .012 }, smallSmile: { r: .025 },
    gentle: { p: .015, r: .035 }, surprised: { p: -.045, c: -.03, s: .035 }, angry: { p: .035, c: .02, s: .012 }, shout: { p: -.02, c: -.02 }, relieved: { p: .02, c: .015, s: -.02 }, relaxed: { r: .02, s: -.01 },
    skeptical: { y: -.03, r: -.055 }, eyesClosed: { p: .03 },
};
const MOODS = ["p", "y", "r", "c", "s", "ex", "ey"];

export function createLife(random = Math.random) {
    const between = (a, b) => a + (b - a) * random();
    let t = between(0, 400), breath = random(), depth = 1, energy = spring();
    // Weight: she stands on one leg for a while, then shifts to the other.
    let stand = .45, standFor = between(4, 8);
    const weight = spring(.45), lean = spring();
    // Gaze: the eyes go first, the head follows, the chest a little.
    let seenX = 0, seenY = 0, quietFor = 99, goX = 0, goY = 0, stay = 1, small = 0, smallX = 0, smallY = 0, reach = 1;
    const eyeX = spring(), eyeY = spring(), headX = spring(), headY = spring();
    let heldX = null, heldY = 0;
    // Speech.
    let loud = 0, usual = 0, rest = 0, sayFor = 0, sayYaw = 0, sayRoll = 0, beatSide = 1;
    const beat = spring(), hand = [spring(), spring()], yawS = spring(), rollS = spring(), talk = spring();
    // Blinking.
    let blinkAt = between(1, 3), blinkT = -1, again = false, blinkSpeed = 1;
    const g = [spring(), spring(), spring()], mood = Object.fromEntries(MOODS.map((k) => [k, spring()]));
    const out = {
        hipYaw: 0, hipRoll: 0, hipX: 0, hipY: 0, spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], shoulder: [0, 0],
        arm: [0, 1].map(() => ({ pitch: 0, out: 0, elbow: 0, twist: 0, hand: 0, finger: [0, 0, 0, 0] })), eyeX: 0, eyeY: 0, blink: 0, gaze: null, breath: 0,
    };
    function blink(dt) {
        blinkAt -= dt;
        if (blinkT < 0 && blinkAt <= 0) { blinkT = 0; blinkSpeed = between(.9, 1.15); again = !again && random() < .16; blinkAt = again ? between(.24, .34) : between(1.7, 6.2); }
        if (blinkT < 0) return 0;
        blinkT += dt * blinkSpeed;
        if (blinkT > .23) { blinkT = -1; return 0; }
        // Lids close in 70 ms and open in 130.
        return blinkT < .07 ? smooth(blinkT / .07) : blinkT < .09 ? 1 : 1 - smooth((blinkT - .09) / .13);
    }
    function look(dt, f) {
        const moved = Math.abs(f.lookX - seenX) + Math.abs(f.lookY - seenY) > .004;
        seenX = f.lookX; seenY = f.lookY;
        quietFor = moved ? 0 : quietFor + dt;
        stay -= dt;
        if (quietFor < 3.5 && !f.speaking && !f.quiet) { goX = clamp(f.lookX, -1, 1); goY = clamp(f.lookY, -1, 1); reach = 1; stay = .4; }
        else if (stay <= 0) {
            const away = !f.quiet && random() < (f.speaking ? .24 : .42), was = goX;
            if (!away) { goX = between(-.05, .05); goY = between(-.05, .05); reach = 1; stay = f.speaking ? between(2.2, 5) : between(2.5, 7); }
            else { goX = (random() < .5 ? -1 : 1) * between(.2, .75); goY = between(-.3, .3); reach = random() < .45 ? .2 : .75; stay = f.speaking ? between(.5, 1.1) : between(.8, 2.6); }
            if (Math.abs(goX - was) > .45 && random() < .5) blinkAt = Math.min(blinkAt, .02);
        }
        small -= dt;
        if (small <= 0) { small = between(.5, 1.7); smallX = between(-.03, .03); smallY = between(-.02, .02); }
        const toX = clamp(goX + mood.ex.x, -1, 1), toY = clamp(goY + mood.ey.x, -1, 1);
        ease(eyeX, toX + smallX, 26, dt); ease(eyeY, toY + smallY, 26, dt);
        // While a clip moves the head, what the head adds for the gaze stays where it is.
        if (f.owned && heldX === null) { heldX = headX.x; heldY = headY.x; } else if (!f.owned) heldX = null;
        ease(headX, heldX ?? eyeX.x * reach, 6.2, dt); ease(headY, heldX === null ? eyeY.x * reach : heldY, 6.2, dt);
    }
    function speech(dt, f) {
        loud += ((f.speaking ? f.level : 0) - loud) * (1 - Math.exp(-dt * 22));
        usual += (loud - usual) * (1 - Math.exp(-dt * 2.2));
        ease(talk, f.speaking ? 1 : 0, 3.2, dt);
        rest -= dt; sayFor -= dt;
        if (f.speaking && rest <= 0 && loud > .12 && loud - usual > .07) {
            // A stressed syllable: a little nod, now and then a movement of one hand with it.
            rest = between(.34, .8);
            beat.v += between(.45, 1.05) * (random() < .18 ? -.6 : 1);
            if (random() < .55) { hand[beatSide].v += between(.5, 1.2); if (random() < .4) beatSide = 1 - beatSide; }
        }
        if (sayFor <= 0) { sayFor = between(.9, 2.3); sayYaw = f.speaking ? between(-.05, .05) : 0; sayRoll = f.speaking ? between(-.045, .045) : 0; }
        ease(beat, 0, 9.5, dt); ease(hand[0], 0, 6.5, dt); ease(hand[1], 0, 6.5, dt);
        ease(yawS, f.speaking ? sayYaw : 0, 3.6, dt); ease(rollS, f.speaking ? sayRoll : 0, 3.2, dt);
    }
    return {
        sample(f) {
            const dt = clamp(Number(f.dt) || 0, 0, .1), calm = f.quiet ? .25 : 1;
            t += dt;
            for (const k of MOODS) { let to = 0; for (const [name, v] of Object.entries(f.values ?? {})) to += (MOOD[name]?.[k] ?? 0) * v; ease(mood[k], to, 3.4, dt); }
            speech(dt, f);
            look(dt, f);
            [f.gesture?.pitch, f.gesture?.yaw, f.gesture?.roll].forEach((v, i) => ease(g[i], v ?? 0, 24, dt));
            // Breath: in for two fifths of it, out for three; deeper now and then.
            const before = breath;
            breath = (breath + dt * mix(.235, .31, talk.x)) % 1;
            if (breath < before) depth = between(.8, 1.2) * (random() < .07 ? 1.45 : 1);
            const b = depth * (breath < .4 ? .5 - .5 * Math.cos(Math.PI * breath / .4) : .5 + .5 * Math.cos(Math.PI * (breath - .4) / .6)) - .5;
            standFor -= dt;
            if (standFor <= 0) { standFor = between(5, 12); stand = Math.abs(stand) < .2 || random() < .72 ? -Math.sign(stand || 1) * between(.35, 1) : between(-.15, .15); }
            ease(weight, f.quiet ? .3 : stand, 2.1, dt);
            ease(lean, talk.x * .022, 2.4, dt);
            const w = weight.x, sway = w * .6 + drift(t * .8, 1) * .4;
            out.breath = b;
            out.hipX = .014 * w + .003 * calm * drift(t, 2);
            out.hipY = -.0035 * w * w - .0012 * b;
            out.hipYaw = calm * (.045 * w + .024 * drift(t, 3));
            out.hipRoll = -.034 * w;
            out.spine[0] = -.006 * b + lean.x * .5 + mood.c.x * .5 + calm * .006 * drift(t, 4) + .05 * g[0].x;
            out.spine[1] = -.018 * w + calm * .008 * drift(t * .9, 5);
            out.spine[2] = .026 * w + calm * .005 * drift(t * .8, 6);
            out.chest[0] = -.02 * b + lean.x * .5 + mood.c.x * .5 + .03 * beat.x;
            out.chest[1] = -.012 * w + .03 * headX.x + .35 * yawS.x + calm * .008 * drift(t * .7, 7);
            out.chest[2] = .019 * w + .25 * rollS.x;
            const yaw = .22 * headX.x + calm * .03 * drift(t * .9, 8) + yawS.x + mood.y.x, pitch = .13 * headY.x + calm * .018 * drift(t, 9) + beat.x + mood.p.x + .005 * b;
            const roll = -.014 * sway + calm * .024 * drift(t * .75, 10) + rollS.x + mood.r.x - .16 * yaw;
            for (const [bone, share, gs] of [[out.neck, .4, .42], [out.head, .6, .58]]) {
                bone[0] = pitch * share + g[0].x * gs;
                bone[1] = yaw * share + g[1].x * gs;
                bone[2] = roll * share + g[2].x * gs;
            }
            out.neck[0] += .008 * b;
            for (let i = 0; i < 2; i++) {
                const side = i ? -1 : 1, a = out.arm[i], k = 20 + i * 7, up = hand[i].x;
                out.shoulder[i] = .014 * b + mood.s.x + .012 * side * w + .04 * up;
                a.pitch = calm * .035 * drift(t * .85, k) - .016 * side * w * .5 - .03 * lean.x - .1 * up;
                a.out = calm * .014 * drift(t * .7, k + 1) + .008 * b + .012 * side * w;
                a.elbow = calm * .055 * drift(t * .8, k + 2) + .006 * b + .1 * talk.x + .34 * up;
                a.twist = calm * .025 * drift(t * .6, k + 3);
                a.hand = calm * .05 * drift(t * .9, k + 4) - .12 * up;
                for (let n = 0; n < 4; n++) a.finger[n] = calm * .06 * drift(t * .55 + n * .7, k + 5 + n * .35) - .12 * up;
            }
            out.eyeX = eyeX.x; out.eyeY = eyeY.x;
            out.blink = blink(dt);
            out.gaze = { yaw: .22 * headX.x, pitch: .13 * headY.x, lookX: headX.x, lookY: headY.x, velocity: [.22 * headX.v, .13 * headY.v], owned: !!f.owned };
            return out;
        },
    };
}

// w: how fast a strand swings (rad/s) at its root and tip, z: how soon it settles, hang: how far it hangs by its weight
// instead of keeping to the bone it grows from, max: largest deflection.
const KINDS = {
    hair: { w: [12, 5.2], z: .48, hang: [.06, .74], max: .42 }, fringe: { w: [24, 15], z: .5, hang: [.05, .18], max: .2 }, bow: { w: [19, 14], z: .42, hang: [.1, .2], max: .22 },
    coat: { w: [13, 8.5], z: .5, hang: [.1, .4], max: .2 }, skirt: { w: [15, 10], z: .55, hang: [.1, .45], max: .16 },
};
const ROOTS = { hfroot: "hair", qfroot: "fringe", bowroot: "bow", wtroot: "coat", qzroot: "skirt" };
const STEP = 1 / 120;

// Chains of bones behind one root bone, moved as strands with weight. Every joint is a small pendulum of its own around the
// direction it has on the head or body, not around its neighbour: a chain of pendulums hung on each other whips.
// `chest` and `hips` are the bones hair and cloth must stay outside of.
export function createDangle({ V, Q }, bones, { chest, hips } = {}) {
    const strands = [], groups = new Map(), frames = new Map();
    const v = new V(), dir = new V(), aim = new V(), at = new V(), q = new Q(), parentQ = new Q(), rest = new Q();
    const clean = (n) => (n || "").replace(/[_.]/g, "").toLowerCase();
    for (const bone of bones.values()) {
        const kind = ROOTS[clean(bone.parent?.name)];
        if (!kind) continue;
        const nodes = [];
        for (let n = bone; n?.isBone; n = n.children.find((c) => c.isBone)) nodes.push(n);
        if (nodes.length < 2) continue;
        let group = groups.get(bone.parent);
        if (!group) { group = { node: bone.parent, p: new V(), q: new Q(), lastP: new V(), lastQ: new Q(), nowP: new V(), nowQ: new Q(), speed: new V(), push: new V() }; groups.set(bone.parent, group); }
        const body = new Q();
        strands.push({
            kind, group, guard: kind === "hair" ? chest : kind === "coat" || kind === "skirt" ? hips : null, name: bone.name, spec: KINDS[kind], off: false, phase: Math.random() * 9,
            joints: nodes.map((node, i) => {
                const child = nodes[i + 1];
                // The last bone has no child: it ends as far on as the one before it, at two thirds.
                const tail = child ? child.position.clone() : node.position.clone().applyQuaternion(node.quaternion.clone().invert()).multiplyScalar(.66);
                const axis = tail.clone().normalize();
                body.multiply(node.quaternion);
                return { node, rest: node.quaternion.clone(), offset: node.position.clone(), length: Math.max(1e-4, tail.length()), axis, grown: axis.clone().applyQuaternion(body), hangs: new V(), u: new V(), w: new V(), p: new V(), side: new V(), out: node.quaternion.clone() };
            }),
        });
    }
    let fresh = true, known = false, clock = 0, left = 0;
    function rootsNow() {
        for (const g of groups.values()) { g.node.updateWorldMatrix(true, false); g.node.getWorldPosition(g.nowP); g.node.getWorldQuaternion(g.nowQ); }
        for (const b of [chest, hips]) {
            if (!b) continue;
            let f = frames.get(b);
            if (!f) frames.set(b, (f = { p: new V(), q: new Q(), inv: new Q() }));
            b.updateWorldMatrix(true, false); b.getWorldPosition(f.p); b.getWorldQuaternion(f.q); f.inv.copy(f.q).invert();
        }
    }
    const share = (s, i) => (s.joints.length > 1 ? i / (s.joints.length - 1) : 0);
    // Where a joint would point at rest: as it grows from the head or body, and, the further from the root, straight down as it was drawn.
    const wanted = (s, j, k, rootQ, turn) => aim.copy(j.grown).applyQuaternion(rootQ).lerp(v.copy(j.hangs).applyQuaternion(turn), mix(s.spec.hang[0], s.spec.hang[1], k)).normalize();
    // Walks down a strand; `each` gives every joint its direction j.u. Leaves the end points in j.p and the local turns in j.out.
    function walk(s, rootP, rootQ, turn, each) {
        parentQ.copy(rootQ); at.copy(rootP);
        for (let i = 0; i < s.joints.length; i++) {
            const j = s.joints[i];
            at.add(v.copy(j.offset).applyQuaternion(parentQ));
            rest.copy(parentQ).multiply(j.rest);
            each(j, i);
            dir.copy(j.axis).applyQuaternion(rest);
            q.setFromUnitVectors(dir, j.u);
            j.out.copy(parentQ).invert().multiply(q).multiply(rest).normalize();
            parentQ.copy(q).multiply(rest);
            j.p.copy(at).addScaledVector(j.u, j.length);
        }
    }
    function outside(s, j) {
        const f = frames.get(s.guard);
        v.copy(at).addScaledVector(j.u, j.length).sub(f.p).applyQuaternion(f.inv);
        // Hair stays behind the back, cloth as far out as it was cut.
        if (s.kind === "hair") { if (j.side.y > .12 || j.side.z > 0 || v.z <= j.side.z + .015) return; v.z = j.side.z + .015; }
        else { const r = Math.hypot(v.x, v.z), r0 = Math.hypot(j.side.x, j.side.z) - .004; if (r >= r0 || r < 1e-4) return; v.x *= r0 / r; v.z *= r0 / r; }
        j.u.copy(v.applyQuaternion(f.q).add(f.p).sub(at)).normalize();
        j.w.multiplyScalar(.8);
    }
    return {
        count: strands.length,
        // Called once, in the pose the model was drawn in.
        learn() {
            rootsNow();
            for (const s of strands) {
                walk(s, s.group.nowP, s.group.nowQ, null, (j) => { j.u.copy(j.axis).applyQuaternion(rest); j.hangs.copy(j.u); });
                if (s.guard) { const f = frames.get(s.guard); for (const j of s.joints) j.side.copy(j.p).sub(f.p).applyQuaternion(f.inv); }
            }
            known = true;
        },
        reset() { fresh = true; },
        // body: the hair, coat and skirt too (while she sits they are arranged by hand, see vrm-CDEIH2YB.js).
        update(dt, turn, { body = true } = {}) {
            if (!known || !strands.length) return;
            for (const s of strands) { const off = !body && s.kind !== "fringe" && s.kind !== "bow"; if (s.off && !off) fresh = true; s.off = off; }
            rootsNow();
            dt = clamp(Number(dt) || 0, 0, .1);
            for (const g of groups.values()) {
                if (fresh || !dt) { g.speed.set(0, 0, 0); g.push.set(0, 0, 0); }
                else { v.copy(g.nowP).sub(g.lastP).divideScalar(dt); g.push.lerp(g.speed.sub(v).divideScalar(dt).clampLength(0, 4), .5); g.speed.copy(v); }
                if (fresh) { g.lastP.copy(g.nowP); g.lastQ.copy(g.nowQ); }
            }
            if (fresh) {
                for (const s of strands) if (!s.off) walk(s, s.group.nowP, s.group.nowQ, turn, (j, i) => { j.u.copy(wanted(s, j, share(s, i), s.group.nowQ, turn)); j.w.set(0, 0, 0); });
                fresh = false; left = 0;
            }
            left = Math.min(.1, left + dt);
            const n = Math.floor(left / STEP + 1e-6);
            for (let k = 1; k <= n; k++) {
                clock += STEP;
                for (const g of groups.values()) { g.p.lerpVectors(g.lastP, g.nowP, k / n); g.q.copy(g.lastQ).slerp(g.nowQ, k / n); }
                for (const s of strands) {
                    if (s.off) continue;
                    const { spec, group } = s;
                    walk(s, group.p, group.q, turn, (j, i) => {
                        const t = share(s, i), w = mix(spec.w[0], spec.w[1], t);
                        wanted(s, j, t, group.q, turn);
                        j.w.addScaledVector(v.copy(aim).sub(j.u), w * w * STEP).addScaledVector(j.w, -2 * spec.z * w * STEP).addScaledVector(group.push, 1.6 * t * STEP);
                        // A breath of air in the room: the tips are never quite still.
                        if (s.kind === "hair") { const a = 1.1 * t * t * STEP * Math.sin(clock * .9 + s.phase - i * .4); j.w.x += a; j.w.z += .5 * a; }
                        j.u.addScaledVector(j.w, STEP).normalize();
                        const angle = j.u.angleTo(aim);
                        if (angle > spec.max) { j.u.lerp(aim, 1 - spec.max / angle).normalize(); j.w.multiplyScalar(.9); }
                        if (s.guard) outside(s, j);
                        j.w.addScaledVector(j.u, -j.w.dot(j.u));
                    });
                }
            }
            if (n) { left -= n * STEP; for (const g of groups.values()) { g.lastP.copy(g.nowP); g.lastQ.copy(g.nowQ); } }
            for (const s of strands) if (!s.off) for (const j of s.joints) j.node.quaternion.copy(j.out);
        },
        restore() { for (const s of strands) for (const j of s.joints) j.node.quaternion.copy(j.rest); },
        snapshot: () => strands.filter((s) => !s.off).map((s) => ({ name: s.name, kind: s.kind, bend: Math.max(...s.joints.map((j) => j.out.angleTo(j.rest))), tip: s.joints.at(-1).p.toArray() })),
    };
}
