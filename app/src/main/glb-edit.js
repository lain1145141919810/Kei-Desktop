"use strict";
// Changes a room's places (anchor.<type>.<name> empties) inside its GLB, so the file stays the one source: what Kei
// Scene moves is where Blender finds it when the file is opened there (File → Import → glTF). Only top-level nodes
// are moved (Kei Scene Tools puts places at the top); the binary chunk is copied unchanged.
const ANCHOR = /^anchor\.([a-z][a-z0-9-]{0,31})\.([a-z0-9][a-z0-9_-]{0,47})$/;

function fail(code, detail) { return Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail }); }

function readGlb(bytes) {
    if (bytes.length < 20 || bytes.toString("latin1", 0, 4) !== "glTF" || bytes.readUInt32LE(4) !== 2) throw fail("not_glb");
    const jsonLength = bytes.readUInt32LE(12);
    if (bytes.readUInt32LE(16) !== 0x4e4f534a || 20 + jsonLength > bytes.length) throw fail("not_glb");
    const json = JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength));
    const rest = bytes.subarray(20 + jsonLength);      // the BIN chunk (header and data), if any
    return { json, rest };
}
function writeGlb(json, rest) {
    let text = Buffer.from(JSON.stringify(json), "utf8");
    const pad = (4 - (text.length % 4)) % 4;
    if (pad) text = Buffer.concat([text, Buffer.alloc(pad, 0x20)]);
    const head = Buffer.alloc(20);
    head.write("glTF", 0, "latin1");
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(20 + text.length + rest.length, 8);
    head.writeUInt32LE(text.length, 12);
    head.writeUInt32LE(0x4e4f534a, 16);
    return Buffer.concat([head, text, rest]);
}
const yawQuaternion = yaw => [0, +Math.sin(yaw / 2).toFixed(6), 0, +Math.cos(yaw / 2).toFixed(6)];
const vec = v => Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(x) && Math.abs(x) < 1000);

// edits: [{ name, position?: [x,y,z], yaw?: radians } | { name, type, add: true, position, yaw } | { name, remove: true }]
function editPlaces(bytes, edits) {
    if (!Array.isArray(edits) || !edits.length || edits.length > 200) throw fail("invalid_edits");
    const { json, rest } = readGlb(bytes);
    json.nodes ??= [];
    const scene = json.scenes?.[json.scene ?? 0];
    if (!scene) throw fail("not_glb", "no scene");
    scene.nodes ??= [];
    const top = name => { const i = json.nodes.findIndex(n => n.name === name); return i >= 0 && scene.nodes.includes(i) ? i : i >= 0 ? -2 : -1; };
    for (const e of edits) {
        const m = ANCHOR.exec(String(e?.name ?? ""));
        if (!m) throw fail("invalid_edits", `place name ${e?.name}`);
        const i = top(e.name);
        if (i === -2) throw fail("nested_place", `${e.name} is inside another object; move it in Blender`);
        if (e.remove) {
            if (i < 0) continue;
            // Taken out of the scene (indices of other nodes stay as they are); renamed so nothing reads it as a place.
            scene.nodes = scene.nodes.filter(x => x !== i);
            json.nodes[i].name = `removed.${json.nodes[i].name}`;
            continue;
        }
        if (e.add && i >= 0) throw fail("place_exists", e.name);
        if (!e.add && i < 0) throw fail("place_missing", e.name);
        const node = e.add ? { name: e.name } : json.nodes[i];
        if (node.matrix) { delete node.matrix; node.scale ??= [1, 1, 1]; }
        if (e.position !== undefined) { if (!vec(e.position)) throw fail("invalid_edits", "position"); node.translation = e.position.map(v => +v.toFixed(4)); }
        if (e.yaw !== undefined) { if (!Number.isFinite(e.yaw)) throw fail("invalid_edits", "yaw"); node.rotation = yawQuaternion(e.yaw); }
        if (e.add) { node.translation ??= [0, 0, 0]; json.nodes.push(node); scene.nodes.push(json.nodes.length - 1); }
    }
    return writeGlb(json, rest);
}

// The room's places as they are in the file: [{ name, type, position, yaw }] (top-level anchor nodes only, as editPlaces
// sees them). Kei Studio's core reads them before an edit, so the edit can be undone.
function readPlaces(bytes) {
    const { json } = readGlb(bytes);
    const scene = json.scenes?.[json.scene ?? 0];
    const out = [];
    for (const i of scene?.nodes ?? []) {
        const node = json.nodes?.[i], m = ANCHOR.exec(String(node?.name ?? ""));
        if (!m) continue;
        let position = node.translation ?? [0, 0, 0], yaw = 0;
        if (node.matrix) { position = [node.matrix[12], node.matrix[13], node.matrix[14]]; yaw = Math.atan2(node.matrix[8], node.matrix[10]); }
        else if (node.rotation) { const [x, y, z, w] = node.rotation; yaw = Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + x * x)); }
        out.push({ name: node.name, type: m[1], position: position.map(v => +Number(v).toFixed(4)), yaw: +yaw.toFixed(6) });
    }
    return out;
}

module.exports = { editPlaces, readPlaces, readGlb, writeGlb, ANCHOR };
