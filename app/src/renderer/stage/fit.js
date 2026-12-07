"use strict";
// Fitting a character (docs/sdk/MODEL.md): what makes shared motions, props and faces right for this one body.
// Kept per character, so it follows the character into every work. Pure functions; no drawing, no storage.
(function (root) {
    // The faces Kei's conversation asks for (host/kei_host/chat.py VISUAL_FACES).
    const FACES = ["neutral", "smallSmile", "gentle", "happy", "bashful", "surprised", "flustered", "shout", "sad", "serious", "thoughtful", "angry", "relaxed", "relieved", "worried", "skeptical"];
    const FACE_NAMES = { neutral: "ふつう", smallSmile: "ほほえみ", gentle: "やさしい", happy: "うれしい", bashful: "照れ", surprised: "驚き", flustered: "あわて", shout: "叫ぶ", sad: "悲しい",
        serious: "真剣", thoughtful: "考え中", angry: "怒り", relaxed: "くつろぎ", relieved: "安心", worried: "心配", skeptical: "疑い" };
    // Recipes from the VRM 1.0 presets every VRM has (VRM 0.x names arrive as these presets through three-vrm).
    const PRESET = {
        smallSmile: [["happy", 0.35]], gentle: [["relaxed", 0.6]], happy: [["happy", 1]], bashful: [["happy", 0.45]], surprised: [["surprised", 1]],
        flustered: [["surprised", 0.5], ["happy", 0.3]], shout: [["angry", 0.6], ["aa", 0.6]], sad: [["sad", 1]], serious: [["angry", 0.25]],
        thoughtful: [["relaxed", 0.2], ["sad", 0.15]], angry: [["angry", 1]], relaxed: [["relaxed", 1]], relieved: [["relaxed", 0.7], ["happy", 0.2]],
        worried: [["sad", 0.6]], skeptical: [["angry", 0.3]],
    };
    // Recipes from ARKit blend shapes ("perfect sync" models name their custom expressions after them).
    const ARKIT = {
        smallSmile: [["mouthSmileLeft", 0.35], ["mouthSmileRight", 0.35]], gentle: [["mouthSmileLeft", 0.25], ["mouthSmileRight", 0.25], ["eyeSquintLeft", 0.2], ["eyeSquintRight", 0.2]],
        happy: [["mouthSmileLeft", 0.9], ["mouthSmileRight", 0.9], ["cheekSquintLeft", 0.5], ["cheekSquintRight", 0.5]], bashful: [["mouthSmileLeft", 0.4], ["mouthSmileRight", 0.4], ["eyeLookDownLeft", 0.4], ["eyeLookDownRight", 0.4]],
        surprised: [["eyeWideLeft", 0.8], ["eyeWideRight", 0.8], ["browInnerUp", 0.7], ["jawOpen", 0.3]], flustered: [["eyeWideLeft", 0.4], ["eyeWideRight", 0.4], ["mouthSmileLeft", 0.3], ["mouthSmileRight", 0.3], ["browInnerUp", 0.5]],
        shout: [["jawOpen", 0.7], ["browDownLeft", 0.6], ["browDownRight", 0.6]], sad: [["mouthFrownLeft", 0.7], ["mouthFrownRight", 0.7], ["browInnerUp", 0.8]],
        serious: [["browDownLeft", 0.35], ["browDownRight", 0.35], ["mouthPressLeft", 0.3], ["mouthPressRight", 0.3]], thoughtful: [["browInnerUp", 0.3], ["eyeLookUpLeft", 0.3], ["eyeLookUpRight", 0.3], ["mouthPucker", 0.2]],
        angry: [["browDownLeft", 0.9], ["browDownRight", 0.9], ["mouthFrownLeft", 0.4], ["mouthFrownRight", 0.4], ["noseSneerLeft", 0.4], ["noseSneerRight", 0.4]],
        relaxed: [["eyeSquintLeft", 0.3], ["eyeSquintRight", 0.3], ["mouthSmileLeft", 0.3], ["mouthSmileRight", 0.3]], relieved: [["eyeBlinkLeft", 0.3], ["eyeBlinkRight", 0.3], ["mouthSmileLeft", 0.45], ["mouthSmileRight", 0.45]],
        worried: [["browInnerUp", 0.7], ["mouthFrownLeft", 0.35], ["mouthFrownRight", 0.35]], skeptical: [["browDownLeft", 0.6], ["browInnerUp", 0.3], ["mouthLeft", 0.3]],
    };
    const DEFAULT = { armSpread: 0, seatOffset: 0, accessoryScale: 1, points: {}, hands: { left: { offset: [0, 0, 0], rotation: [0, 0, 0] }, right: { offset: [0, 0, 0], rotation: [0, 0, 0] } }, faces: {} };

    // For each face: the character's own expression of that name, else a recipe from what it has. null: nothing fits.
    function autoFaces(expressions = []) {
        const has = new Set(expressions), out = {};
        for (const face of FACES.slice(1)) {
            if (has.has(face)) { out[face] = [[face, 1]]; continue; }
            const arkit = (ARKIT[face] ?? []).filter(([n]) => has.has(n));
            const preset = (PRESET[face] ?? []).filter(([n]) => has.has(n));
            out[face] = arkit.length >= 2 ? arkit : preset.length ? preset : null;
        }
        return out;
    }
    const num = (v, a, b, d = 0) => { v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
    const vec = (v, lim) => Array.isArray(v) && v.length === 3 ? v.map(x => num(x, -lim, lim)) : [0, 0, 0];
    const NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,47}$/;
    const PART = /^[a-z0-9][a-z0-9._-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
    // The measured points (docs/sdk/MODEL.md) and the bones a worn thing can follow (the renderer's BONE_TARGETS).
    const TARGETS = ["head-top", "eyes", "hip-left", "hip-right", "back", "head", "neck", "upperChest", "chest", "spine", "hips", "leftShoulder", "rightShoulder",
        "leftUpperArm", "rightUpperArm", "leftLowerArm", "rightLowerArm", "leftHand", "rightHand", "leftUpperLeg", "rightUpperLeg", "leftLowerLeg", "rightLowerLeg", "leftFoot", "rightFoot"];
    function clean(raw) {
        const f = raw && typeof raw === "object" ? raw : {};
        const faces = {};
        for (const [face, recipe] of Object.entries(f.faces ?? {})) if (FACES.includes(face) && recipe !== undefined)
            faces[face] = recipe === null ? null : (Array.isArray(recipe) ? recipe : []).filter(r => Array.isArray(r) && NAME.test(r[0])).slice(0, 8).map(([n, w]) => [n, num(w, 0, 1, 1)]);
        const hand = h => ({ offset: vec(h?.offset, 0.3), rotation: vec(h?.rotation, 180) });
        const points = {};
        for (const [k, v] of Object.entries(f.points ?? {})) if (["head-top", "eyes", "hip-left", "hip-right", "back"].includes(k)) points[k] = vec(v, 0.2);
        return { armSpread: num(f.armSpread, -20, 35), seatOffset: num(f.seatOffset, -0.2, 0.2), accessoryScale: num(f.accessoryScale, 0.5, 2, 1),
            hands: { left: hand(f.hands?.left), right: hand(f.hands?.right) }, points, faces,
            // The VRM's own physics and MToon look, tuned for this character (multipliers; shade is an offset).
            spring: { stiffness: num(f.spring?.stiffness, 0.2, 3, 1), gravity: num(f.spring?.gravity, 0, 3, 1), drag: num(f.spring?.drag, 0.2, 3, 1) },
            look: { shade: num(f.look?.shade, -1, 1, 0), outline: num(f.look?.outline, 0, 3, 1), rim: num(f.look?.rim, 0, 2, 1) },
            // One's own expressions (Kei Model): shape keys and existing expressions mixed under a new name.
            expressions: Object.fromEntries(Object.entries(f.expressions && typeof f.expressions === "object" ? f.expressions : {}).filter(([n, e]) => /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(n) && e && typeof e === "object").slice(0, 24)
                .map(([n, e]) => [n, { label: typeof e.label === "string" ? e.label.slice(0, 20) : n,
                    morphs: (Array.isArray(e.morphs) ? e.morphs : []).filter(m => Array.isArray(m) && typeof m[0] === "string" && m[0].length <= 64).slice(0, 60).map(([m, w]) => [m, num(w, 0, 1, 1)]),
                    from: (Array.isArray(e.from) ? e.from : []).filter(m => Array.isArray(m) && NAME.test(m[0])).slice(0, 8).map(([m, w]) => [m, num(w, 0, 1, 1)]) }])),
            // Where this character wears and holds each thing (Kei Model: dragged onto another part, moved, turned, sized).
            wear: parts(f.wear, w => ({ ...(TARGETS.includes(w.attach) ? { attach: w.attach } : {}), offset: vec(w.offset, 0.5), rotation: vec(w.rotation, 180), scale: num(w.scale, 0.2, 5, 1) })),
            held: parts(f.held, h => ({ ...(h.hand === "left" || h.hand === "right" ? { hand: h.hand } : {}), offset: vec(h.offset, 0.5), rotation: vec(h.rotation, 180) })) };
    }
    function parts(raw, one) {
        const out = {};
        for (const [id, v] of Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}).slice(0, 64)) if (PART.test(id) && v && typeof v === "object") out[id] = one(v);
        return out;
    }
    // The fit in force: the user's settings over the automatic face map.
    function resolve(raw, expressions) {
        const f = clean(raw), auto = autoFaces(expressions);
        return { ...f, faces: { ...auto, ...f.faces } };
    }
    const api = Object.freeze({ FACES, FACE_NAMES, DEFAULT, autoFaces, clean, resolve });
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.KeiFit = api;
})(typeof window !== "undefined" ? window : globalThis);
