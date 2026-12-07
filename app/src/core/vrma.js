"use strict";
// A clip made in Kei Model (keys of normalized humanoid rotations, the hips' position, expression weights) written as a
// VRM Animation (.vrma: glTF binary with VRMC_vrm_animation 1.0), the format every VRM tool reads (docs/sdk/STUDIO-POSE.md).
// The rest pose is the T-pose with no rotation (what normalized rotations are relative to), the bones placed where the
// character they were made on has them; the hips' track is absolute, so three-vrm scales it to another body's height.
const PARENT = {
    spine: ["hips"], chest: ["spine"], upperChest: ["chest"], neck: ["upperChest", "chest", "spine"], head: ["neck", "upperChest", "chest"],
    leftEye: ["head"], rightEye: ["head"], jaw: ["head"],
    leftShoulder: ["upperChest", "chest", "spine"], rightShoulder: ["upperChest", "chest", "spine"],
    leftUpperArm: ["leftShoulder", "upperChest", "chest", "spine"], rightUpperArm: ["rightShoulder", "upperChest", "chest", "spine"],
    leftLowerArm: ["leftUpperArm"], rightLowerArm: ["rightUpperArm"], leftHand: ["leftLowerArm"], rightHand: ["rightLowerArm"],
    leftUpperLeg: ["hips"], rightUpperLeg: ["hips"], leftLowerLeg: ["leftUpperLeg"], rightLowerLeg: ["rightUpperLeg"],
    leftFoot: ["leftLowerLeg"], rightFoot: ["rightLowerLeg"], leftToes: ["leftFoot"], rightToes: ["rightFoot"],
};
for (const side of ["left", "right"]) for (const f of ["Thumb", "Index", "Middle", "Ring", "Little"]) {
    const parts = f === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"];
    parts.forEach((p, i) => { PARENT[`${side}${f}${p}`] = i === 0 ? [`${side}Hand`] : [`${side}${f}${parts[i - 1]}`]; });
}
const PRESETS = new Set(["happy", "angry", "sad", "relaxed", "surprised", "aa", "ih", "ou", "ee", "oh", "blink", "blinkLeft", "blinkRight", "lookUp", "lookDown", "lookLeft", "lookRight", "neutral"]);
const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
const isQuat = v => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite);

// clip: { keys: [{ t, hips?, bones: { name: quat }, expressions: { name: w } }], length?, rest: { bone: [x,y,z] (local) } }
function clipToVrma(clip) {
    const keys = (Array.isArray(clip?.keys) ? clip.keys : []).filter(k => Number.isFinite(k?.t) && k.t >= 0).sort((a, b) => a.t - b.t).slice(0, 2000);
    if (!keys.length) throw fail("clip_empty");
    const rest = clip.rest && typeof clip.rest === "object" ? clip.rest : {};
    if (!Array.isArray(rest.hips)) throw fail("clip_no_rest", "the clip has no body to stand on (make it in Kei Model)");
    const length = Math.max(Number(clip.length) || 0, keys.at(-1).t, keys.length === 1 ? 1 / 30 : 0);
    // The last moment: a loop ends where it began; otherwise the last key holds.
    if (keys.at(-1).t < length - 1e-6) keys.push({ ...(clip.loop ? keys[0] : keys.at(-1)), t: length });
    const present = new Set(Object.keys(rest).filter(b => b === "hips" || PARENT[b]));
    const parentOf = b => (PARENT[b] ?? []).find(p => present.has(p)) ?? "hips";
    const bones = [...present].sort((a, b) => (a === "hips" ? -1 : b === "hips" ? 1 : 0));
    // Nodes: the humanoid tree, then one node per expression.
    const nodes = [], index = new Map();
    for (const b of bones) { index.set(b, nodes.length); nodes.push({ name: b, translation: (rest[b] ?? [0, 0, 0]).map(Number) }); }
    for (const b of bones) if (b !== "hips") { const p = nodes[index.get(parentOf(b))]; (p.children ??= []).push(index.get(b)); }
    const faces = [...new Set(keys.flatMap(k => Object.keys(k.expressions ?? {})))].filter(n => /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(n));
    const faceNode = new Map();
    for (const n of faces) { faceNode.set(n, nodes.length); nodes.push({ name: `expression.${n}`, translation: [0, 0, 0] }); }
    // Data: times, then each track.
    const chunks = [], views = [], accessors = [];
    let offset = 0;
    const put = (floats, type, count, extra = {}) => {
        const bytes = Buffer.from(new Float32Array(floats).buffer);
        chunks.push(bytes);
        const pad = (4 - (bytes.length % 4)) % 4;
        if (pad) chunks.push(Buffer.alloc(pad));
        views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
        offset += bytes.length + pad;
        accessors.push({ bufferView: views.length - 1, componentType: 5126, count, type, ...extra });
        return accessors.length - 1;
    };
    const times = keys.map(k => +k.t.toFixed(4));
    const input = put(times, "SCALAR", times.length, { min: [times[0]], max: [times.at(-1)] });
    const samplers = [], channels = [];
    const track = (node, pathName, values, type) => { samplers.push({ input, output: put(values, type, times.length), interpolation: "LINEAR" }); channels.push({ sampler: samplers.length - 1, target: { node, path: pathName } }); };
    for (const b of bones) {
        if (!keys.some(k => isQuat(k.bones?.[b]))) continue;
        // Quaternions kept in one hemisphere, so linear blending turns the short way.
        const out = [];
        let prev = null;
        for (const k of keys) {
            let q = isQuat(k.bones?.[b]) ? k.bones[b].slice() : [0, 0, 0, 1];
            const len = Math.hypot(...q) || 1; q = q.map(v => v / len);
            if (prev ? prev[0] * q[0] + prev[1] * q[1] + prev[2] * q[2] + prev[3] * q[3] < 0 : q[3] < 0) q = q.map(v => -v);
            out.push(...q); prev = q;
        }
        track(index.get(b), "rotation", out, "VEC4");
    }
    if (keys.some(k => Array.isArray(k.hips))) track(index.get("hips"), "translation", keys.flatMap(k => Array.isArray(k.hips) && k.hips.length === 3 ? k.hips : rest.hips), "VEC3");
    for (const n of faces) track(faceNode.get(n), "translation", keys.flatMap(k => [Math.max(0, Math.min(1, Number(k.expressions?.[n]) || 0)), 0, 0]), "VEC3");
    const bin = Buffer.concat(chunks);
    const json = {
        asset: { version: "2.0", generator: "Kei Studio" },
        extensionsUsed: ["VRMC_vrm_animation"],
        extensions: { VRMC_vrm_animation: { specVersion: "1.0",
            humanoid: { humanBones: Object.fromEntries(bones.map(b => [b, { node: index.get(b) }])) },
            ...(faces.length ? { expressions: {
                ...(faces.some(n => PRESETS.has(n)) ? { preset: Object.fromEntries(faces.filter(n => PRESETS.has(n)).map(n => [n, { node: faceNode.get(n) }])) } : {}),
                ...(faces.some(n => !PRESETS.has(n)) ? { custom: Object.fromEntries(faces.filter(n => !PRESETS.has(n)).map(n => [n, { node: faceNode.get(n) }])) } : {}) } } : {}) } },
        scene: 0, scenes: [{ nodes: [index.get("hips"), ...faceNode.values()] }],
        nodes, animations: [{ name: String(clip.title ?? "clip").slice(0, 60), samplers, channels }],
        buffers: [{ byteLength: bin.length }], bufferViews: views, accessors,
    };
    let text = Buffer.from(JSON.stringify(json), "utf8");
    if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - (text.length % 4), 0x20)]);
    const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
    head.write("glTF", 0, "latin1"); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
    jh.writeUInt32LE(text.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
    bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
    return Buffer.concat([head, jh, text, bh, bin]);
}

module.exports = { clipToVrma, PARENT };
