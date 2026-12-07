"use strict";
// Kei Studio のテスト素材を作る: node sdk/samples/make_test_kit.js <出力フォルダ>
// 見本（samples/content）から取り出したファイルと、ここで作る簡単な GLB（箱と筒）、わざと失敗させるファイル。
// Blender なしで作れるように、GLB はこのスクリプトが直接書きます（形は素朴、大きさと原点は Kei の約束どおり）。
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { readGlb, writeGlb } = require("../../app/src/main/glb-edit");
const { makeRoom } = require("../../app/src/core/roomgen");

const KD = path.join(__dirname, "../.."), S = path.join(KD, "samples/content");
const out = path.resolve(process.argv[2] ?? "KeiStudio-テスト素材");
fs.rmSync(out, { recursive: true, force: true });
const dir = name => { const d = path.join(out, name); fs.mkdirSync(d, { recursive: true }); return d; };
const copy = (from, to) => fs.copyFileSync(path.join(S, from), to);
const srgb = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);

// ---- a tiny GLB writer: parts are boxes and cylinders, each with its colour; the origin is where Kei holds or wears it.
function model(parts, { name = "item", extras = null } = {}) {
    const chunks = [], views = [], accessors = [], meshes = [], materials = [], nodes = [];
    let offset = 0;
    const put = (array, type, target, extra = {}) => {
        const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
        chunks.push(bytes); const pad = (4 - (bytes.length % 4)) % 4; if (pad) chunks.push(Buffer.alloc(pad));
        views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
        offset += bytes.length + pad;
        accessors.push({ bufferView: views.length - 1, componentType: array instanceof Uint16Array ? 5123 : 5126, count: array.length / (type === "VEC3" ? 3 : 1), type, ...extra });
        return accessors.length - 1;
    };
    const mats = new Map();
    const mat = (color, rough = 0.7, metal = 0) => {
        const key = `${color}/${rough}/${metal}`;
        if (!mats.has(key)) { materials.push({ name: color, pbrMetallicRoughness: { baseColorFactor: [...srgb(color), 1], metallicFactor: metal, roughnessFactor: rough } }); mats.set(key, materials.length - 1); }
        return mats.get(key);
    };
    for (const part of parts) {
        const p = [], n = [], idx = [];
        if (part.box) {
            const [min, max] = part.box;
            for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]) {
                const u = (axis + 1) % 3, v = (axis + 2) % 3, base = p.length / 3;
                for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
                    const q = [0, 0, 0]; q[axis] = sign > 0 ? max[axis] : min[axis]; q[u] = a ? max[u] : min[u]; q[v] = b ? max[v] : min[v];
                    p.push(...q); const nn = [0, 0, 0]; nn[axis] = sign; n.push(...nn);
                }
                idx.push(...(sign > 0 ? [base, base + 1, base + 2, base, base + 2, base + 3] : [base, base + 2, base + 1, base, base + 3, base + 2]));
            }
        } else {
            // A cylinder along an axis ("y" by default): centre, radius, length; open:true leaves the caps out (a band).
            const { at, r, len, axis = "y", seg = 32, open = false } = part.cyl;
            const A = { x: 0, y: 1, z: 2 }[axis], U = (A + 1) % 3, V = (A + 2) % 3;
            const point = (a, h) => { const q = [...at]; q[U] += Math.cos(a) * r; q[V] += Math.sin(a) * r; q[A] += h; return q; };
            for (let i = 0; i <= seg; i++) {
                const a = i / seg * Math.PI * 2;
                for (const h of [-len / 2, len / 2]) { p.push(...point(a, h)); const nn = [0, 0, 0]; nn[U] = Math.cos(a); nn[V] = Math.sin(a); n.push(...nn); }
            }
            for (let i = 0; i < seg; i++) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
            if (!open) for (const [h, s] of [[-len / 2, -1], [len / 2, 1]]) {
                const c = p.length / 3; const q = [...at]; q[A] += h; p.push(...q); const nn = [0, 0, 0]; nn[A] = s; n.push(...nn);
                for (let i = 0; i <= seg; i++) { p.push(...point(i / seg * Math.PI * 2, h)); n.push(...nn); }
                for (let i = 0; i < seg; i++) idx.push(...(s > 0 ? [c, c + 1 + i, c + 2 + i] : [c, c + 2 + i, c + 1 + i]));
            }
            if (open) { const m = idx.length; for (let i = 0; i < m; i += 3) idx.push(idx[i], idx[i + 2], idx[i + 1]); }   // both sides
        }
        const pos = new Float32Array(p), min = [0, 1, 2].map(i => Math.min(...pos.filter((_, j) => j % 3 === i))), max = [0, 1, 2].map(i => Math.max(...pos.filter((_, j) => j % 3 === i)));
        meshes.push({ name: part.name, primitives: [{ attributes: { POSITION: put(pos, "VEC3", 34962, { min, max }), NORMAL: put(new Float32Array(n), "VEC3", 34962) }, indices: put(new Uint16Array(idx), "SCALAR", 34963), material: mat(part.color, part.rough, part.metal) }] });
        nodes.push({ name: part.name, mesh: meshes.length - 1 });
    }
    const json = { asset: { version: "2.0", generator: "Kei Studio test kit" }, scene: 0, scenes: [{ name, nodes: [nodes.length] }],
        nodes: [...nodes, { name, children: nodes.map((_, i) => i), ...(extras ? { extras } : {}) }], meshes, materials, accessors, bufferViews: views, buffers: [{ byteLength: offset }] };
    const bin = Buffer.concat(chunks), head = Buffer.alloc(8);
    head.writeUInt32LE(bin.length, 0); head.writeUInt32LE(0x004e4942, 4);   // the BIN chunk, as writeGlb expects it
    return writeGlb(json, Buffer.concat([head, bin]));
}
const scaled = (bytes, k) => { const g = readGlb(bytes); const root = g.json.scenes[g.json.scene ?? 0].nodes; g.json.nodes.push({ name: "scaled", scale: [k, k, k], children: root }); g.json.scenes[g.json.scene ?? 0].nodes = [g.json.nodes.length - 1]; return writeGlb(g.json, g.rest); };

// ---- 01 characters
const c = dir("01-キャラクター（VRM）");
copy("author.robo/robo.vrm", path.join(c, "ロボ（VRM1.0）.vrm"));
copy("author.robo-classic/robo-classic.vrm", path.join(c, "クラシックロボ（VRM0.x）.vrm"));
fs.writeFileSync(path.join(c, "失敗-単位まちがいの巨人ロボ.vrm"), scaled(fs.readFileSync(path.join(S, "author.robo/robo.vrm")), 100));
fs.writeFileSync(path.join(c, "失敗-VRMではないファイル.vrm"), model([{ name: "box", box: [[-0.2, 0, -0.2], [0.2, 1.6, 0.2]], color: "#8899aa" }], { name: "not-vrm" }));

// ---- 02 motions
const m = dir("02-モーション（VRMA）");
for (const [from, to] of [["sample.blender-room/motions/wave.vrma", "手を振る.vrma"], ["sample.blender-room/motions/jumping-jacks.vrma", "ジャンピングジャック.vrma"],
    ["author.reading-motions/motions/stretch.vrma", "伸び.vrma"], ["author.reading-motions/motions/walk.vrma", "歩く.vrma"], ["author.reading-motions/motions/sit-read.vrma", "座って読む.vrma"],
    ["sample.blender-room/motions/type.vrma", "タイピング.vrma"]]) copy(from, path.join(m, to));
fs.writeFileSync(path.join(m, "失敗-動きのないファイル.vrma"), model([{ name: "box", box: [[-0.1, 0, -0.1], [0.1, 0.2, 0.1]], color: "#999999" }], { name: "no-motion" }));

// ---- 03 worn things (the origin sits on the point they are worn at)
const w = dir("03-身に着ける物（GLB）");
copy("author.accessories/glasses.glb", path.join(w, "丸眼鏡（目）.glb"));
copy("author.accessories/beret.glb", path.join(w, "ベレー帽（頭の上）.glb"));
copy("author.accessories/satchel.glb", path.join(w, "かばん（腰）.glb"));
fs.writeFileSync(path.join(w, "腕時計（手首へドラッグ）.glb"), model([
    { name: "band", cyl: { at: [0, 0, 0], r: 0.032, len: 0.02, axis: "x", open: true }, color: "#2b2b30", rough: 0.5 },
    { name: "case", cyl: { at: [0, 0.034, 0], r: 0.018, len: 0.008 }, color: "#c9ccd2", rough: 0.35, metal: 0.5 },
    { name: "face", cyl: { at: [0, 0.0385, 0], r: 0.015, len: 0.001 }, color: "#f4f1e8", rough: 0.3 }], { name: "watch" }));
fs.writeFileSync(path.join(w, "王冠（頭の上）.glb"), model([
    { name: "ring", cyl: { at: [0, 0.025, 0], r: 0.085, len: 0.05, open: true }, color: "#e0b43c", rough: 0.35, metal: 0.5 },
    ...[0, 1, 2, 3, 4, 5].map(i => ({ name: `point${i}`, box: [[Math.cos(i * Math.PI / 3) * 0.08 - 0.01, 0.05, Math.sin(i * Math.PI / 3) * 0.08 - 0.01], [Math.cos(i * Math.PI / 3) * 0.08 + 0.01, 0.085, Math.sin(i * Math.PI / 3) * 0.08 + 0.01]], color: "#e0b43c", rough: 0.35, metal: 0.5 })),
    { name: "gem", box: [[-0.012, 0.018, 0.078], [0.012, 0.042, 0.092]], color: "#c0283c", rough: 0.2 }], { name: "crown" }));
fs.writeFileSync(path.join(w, "名札バッジ（胸へドラッグ）.glb"), model([
    { name: "plate", box: [[-0.04, -0.022, 0], [0.04, 0.022, 0.006]], color: "#ffffff", rough: 0.4 },
    { name: "line", box: [[-0.04, 0.012, 0.0062], [0.04, 0.022, 0.0065]], color: "#d2452a" }], { name: "badge" }));

// ---- 04 held things (the origin is where the hand grips)
const h = dir("04-持つ物（GLB）");
copy("author.reading-motions/book.glb", path.join(h, "本.glb"));
const mug = [
    { name: "cup", cyl: { at: [0.05, 0, 0], r: 0.04, len: 0.095 }, color: "#f2efe9", rough: 0.35 },
    { name: "coffee", cyl: { at: [0.05, 0.046, 0], r: 0.036, len: 0.004 }, color: "#4a2c1d", rough: 0.2 },
    { name: "handle", box: [[-0.006, -0.03, -0.006], [0.012, 0.03, 0.006]], color: "#f2efe9", rough: 0.35 }];
fs.writeFileSync(path.join(h, "マグカップ.glb"), model(mug, { name: "mug" }));
fs.writeFileSync(path.join(h, "傘.glb"), model([
    { name: "handle", cyl: { at: [0, 0, 0], r: 0.012, len: 0.12 }, color: "#5b3a24", rough: 0.6 },
    { name: "shaft", cyl: { at: [0, 0.4, 0], r: 0.006, len: 0.7 }, color: "#3a3a40", rough: 0.4, metal: 0.5 },
    { name: "canopy", cyl: { at: [0, 0.72, 0], r: 0.45, len: 0.06 }, color: "#3c6fb4", rough: 0.6 }], { name: "umbrella" }));
fs.writeFileSync(path.join(h, "スマホ.glb"), model([
    { name: "body", box: [[-0.036, -0.075, -0.004], [0.036, 0.075, 0.004]], color: "#1d1f24", rough: 0.3 },
    { name: "screen", box: [[-0.032, -0.068, 0.0041], [0.032, 0.07, 0.0045]], color: "#6aa9ff", rough: 0.1 }], { name: "phone" }));
fs.writeFileSync(path.join(h, "失敗-cmで作ったマグ（100倍）.glb"), scaled(model(mug, { name: "mug" }), 100));
fs.writeFileSync(path.join(h, "失敗-小さすぎる豆.glb"), model([{ name: "bean", box: [[-0.002, 0, -0.002], [0.002, 0.004, 0.002]], color: "#7a5230" }], { name: "bean" }));
fs.writeFileSync(path.join(h, "失敗-壊れたファイル.glb"), Buffer.from("これは GLB ではありません"));

// ---- 05 things for rooms (Kei Scene: 物（GLB）; the origin is on the floor, at the middle)
const t = dir("05-部屋に置く物（GLB）");
fs.writeFileSync(path.join(t, "観葉植物.glb"), model([
    { name: "pot", cyl: { at: [0, 0.14, 0], r: 0.14, len: 0.28 }, color: "#b8683e", rough: 0.8 },
    { name: "soil", cyl: { at: [0, 0.282, 0], r: 0.125, len: 0.004 }, color: "#3b2a1e" },
    { name: "stem", cyl: { at: [0, 0.55, 0], r: 0.015, len: 0.55 }, color: "#4b6b2e" },
    { name: "leaves1", cyl: { at: [0, 0.8, 0], r: 0.26, len: 0.22 }, color: "#4f8a3a", rough: 0.9 },
    { name: "leaves2", cyl: { at: [0, 1.0, 0], r: 0.18, len: 0.2 }, color: "#5d9c44", rough: 0.9 }], { name: "plant" }));
fs.writeFileSync(path.join(t, "フロアランプ.glb"), model([
    { name: "base", cyl: { at: [0, 0.015, 0], r: 0.16, len: 0.03 }, color: "#2b2b30", metal: 0.5, rough: 0.4 },
    { name: "pole", cyl: { at: [0, 0.8, 0], r: 0.012, len: 1.55 }, color: "#2b2b30", metal: 0.5, rough: 0.4 },
    { name: "shade", cyl: { at: [0, 1.55, 0], r: 0.2, len: 0.28, open: true }, color: "#f3e6c8", rough: 0.9 }], { name: "lamp" }));
fs.writeFileSync(path.join(t, "ローテーブル.glb"), model([
    { name: "top", box: [[-0.5, 0.36, -0.3], [0.5, 0.4, 0.3]], color: "#a0754e", rough: 0.6 },
    ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z], i) => ({ name: `leg${i}`, box: [[x * 0.45 - 0.025, 0, z * 0.25 - 0.025], [x * 0.45 + 0.025, 0.36, z * 0.25 + 0.025]], color: "#6e4d32" }))], { name: "table" }));
fs.writeFileSync(path.join(t, "本棚（大きい）.glb"), model([
    { name: "frame-l", box: [[-0.6, 0, -0.17], [-0.57, 2, 0.17]], color: "#7a5a3c" }, { name: "frame-r", box: [[0.57, 0, -0.17], [0.6, 2, 0.17]], color: "#7a5a3c" },
    { name: "back", box: [[-0.6, 0, -0.17], [0.6, 2, -0.15]], color: "#6a4d33" },
    ...[0, 0.5, 1, 1.5, 1.97].map((y, i) => ({ name: `shelf${i}`, box: [[-0.57, y, -0.15], [0.57, y + 0.03, 0.17]], color: "#7a5a3c" })),
    ...[0, 1, 2].flatMap(r => [0, 1, 2, 3, 4, 5, 6].map(i => ({ name: `book${r}-${i}`, box: [[-0.5 + i * 0.12, 0.53 + r * 0.5, -0.1], [-0.42 + i * 0.12, 0.53 + r * 0.5 + 0.24 + (i % 3) * 0.04, 0.12]], color: ["#b4423a", "#3c6fb4", "#d9b44a", "#4f8a3a"][(i + r) % 4] })))], { name: "bookshelf" }));
fs.writeFileSync(path.join(t, "失敗-cmで作ったソファ（100倍）.glb"), scaled(model([
    { name: "seat", box: [[-0.9, 0.2, -0.4], [0.9, 0.45, 0.4]], color: "#6f7f99" }, { name: "back", box: [[-0.9, 0.45, -0.4], [0.9, 0.85, -0.25]], color: "#6f7f99" }], { name: "sofa" }), 100));

// ---- 06 rooms
const r = dir("06-部屋（GLB）");
copy("author.library-scene/library.glb", path.join(r, "古い図書館（場所あり）.glb"));
copy("sample.blender-room/room.glb", path.join(r, "Blenderの部屋（場所あり）.glb"));
fs.writeFileSync(path.join(r, "L字の部屋（数値から）.glb"), makeRoom({ title: "L字の部屋", shape: "L", width: 7, depth: 5, height: 2.8, windows: 2, floor: "#8f6b4a", wall: "#e9e4ee" }).bytes);
fs.writeFileSync(path.join(r, "失敗-場所のない箱の部屋.glb"), model([
    { name: "floor", box: [[-2, -0.05, -2], [2, 0, 2]], color: "#b08a64" }, { name: "wall", box: [[-2, 0, -2.05], [2, 2.6, -2]], color: "#efe9df" }], { name: "bare-room" }));

// ---- 07 packages (パーツ（zip）/ パーツ（フォルダ）)
const p = dir("07-パッケージ");
for (const id of ["author.accessories", "author.reading-motions", "author.library-scene"]) {
    fs.cpSync(path.join(S, id), path.join(p, "フォルダ", id), { recursive: true });
    execFileSync("zip", ["-qr", path.join(p, `${id}.zip`), "."], { cwd: path.join(S, id) });
}
fs.writeFileSync(path.join(p, "失敗-マニフェストのないzip.zip"), Buffer.from("PK\x05\x06" + "\0".repeat(18), "binary"));

console.log(out);
for (const d of fs.readdirSync(out).sort()) console.log(" ", d, fs.readdirSync(path.join(out, d)).length);
