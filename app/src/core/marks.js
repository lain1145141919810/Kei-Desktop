"use strict";
// Marks (docs/sdk/STUDIO-MARKS.md): a person pins a point on a part of what they are making — a character's bone or a
// thing she wears (Kei Model), a piece of furniture, a placed thing, a clickable object or the room (Kei Scene, Kei
// Render) — and says what should change there. An agent reads the marks (the picture with the pin, which part, where),
// changes the work, and says what it did; the person checks it and closes the mark, or says what is still wrong.
//
//   entity kind "mark" (undo, history, the oplog, checkpoints): what the person said, where, and the agent's answer
//   <project>/.kei/marks/<id>/{view,close}.jpg   the pictures (a cache of what the person saw, not part of the mark)
//
// Who writes what: the person writes everything but `fix`; an agent writes only `fix` (so it never crosses the
// person's pins and never waits for an approval to answer). Only a person adds, closes, opens again or removes a mark.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { clone, fail, isObject } = require("./docs");

const TOOLS = ["model", "scene", "render"];
const KINDS = ["character", "wear", "hold", "item", "piece", "object", "room", "other"];
const ID = /^mark-[a-z0-9-]{1,40}$/;
const ANGLES = ["view", "close"];
const MAX_IMAGE = 3 * 1024 * 1024;     // base64 characters

const str = (v, n) => typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null;
const nums = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite) ? v.map(x => +Number(x).toFixed(5)) : null;
const BONES = { head: "頭", neck: "首", upperChest: "胸の上", chest: "胸", spine: "おなか", hips: "腰", leftEye: "左目", rightEye: "右目", jaw: "あご",
    leftShoulder: "左肩", rightShoulder: "右肩", leftUpperArm: "左の二の腕", rightUpperArm: "右の二の腕", leftLowerArm: "左の前腕", rightLowerArm: "右の前腕", leftHand: "左手", rightHand: "右手",
    leftUpperLeg: "左の太もも", rightUpperLeg: "右の太もも", leftLowerLeg: "左のすね", rightLowerLeg: "右のすね", leftFoot: "左足", rightFoot: "右足", leftToes: "左のつま先", rightToes: "右のつま先" };
const boneWord = b => !b ? null : BONES[b] ?? (/^(left|right)(Thumb|Index|Middle|Ring|Little)/.test(b) ? `${b.startsWith("left") ? "左" : "右"}手の指` : b);
const TOOL_WORDS = { model: "Model", scene: "Scene", render: "Render" };
// The person's own colour for a mark (its pin and what was drawn) and a few words written on the picture beside it.
const COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "black"];
const COLOR_WORDS = { red: "赤", orange: "オレンジ", yellow: "黄", green: "緑", blue: "青", purple: "紫", black: "黒" };
const MAX_LABEL = 60;

// Where a mark is, kept in shape (what the stage's markPick returned, with names the app added).
function cleanTarget(t = {}) {
    if (!isObject(t)) throw fail("invalid_request", "target");
    const kind = KINDS.includes(t.kind) ? t.kind : "other";
    const out = { kind, point: nums(t.point, 3) };
    if (!out.point) throw fail("invalid_request", "target.point");
    for (const k of ["id", "key", "label", "bone", "mesh", "material", "role", "prop", "title"]) { const v = str(t[k], 200); if (v) out[k] = v; }
    const local = nums(t.local, 3), normal = nums(t.normal, 3), localNormal = nums(t.localNormal, 3);
    if (local) out.local = local;
    if (normal) out.normal = normal;
    if (localNormal) out.localNormal = localNormal;
    const area = cleanArea(t.area);
    if (area) out.area = area;
    return out;
}
// What the person drew (`form`): a range round something (box, free: a closed outline), a line along something (line:
// open), or an arrow from a thing to where it should go (arrow: two points; `end` is what is at its tip). The points
// in the world and in the part's frame, size in m (and the length of a line or an arrow), the parts it covers.
const MAX_OUTLINE = 64;
const FORMS = { box: [4, 4], free: [3, MAX_OUTLINE], line: [2, MAX_OUTLINE], arrow: [2, 2] };
const OPEN = new Set(["line", "arrow"]);
function cleanArea(a) {
    if (!isObject(a)) return null;
    const pts = v => Array.isArray(v) && v.length >= 2 && v.length <= MAX_OUTLINE && v.every(c => nums(c, 3)) ? v.map(c => nums(c, 3)) : null;
    const corners = pts(a.corners);
    if (!corners) return null;
    const fits = f => FORMS[f] && corners.length >= FORMS[f][0] && corners.length <= FORMS[f][1];
    const form = fits(a.form) ? a.form : fits("free") ? "free" : null;
    if (!form) return null;
    const out = { form, corners };
    const local = pts(a.local), size = nums(a.size, 2);
    if (local?.length === corners.length) out.local = local;
    if (size) out.size = size;
    if (OPEN.has(form) && Number.isFinite(a.length) && a.length >= 0) out.length = +Number(a.length).toFixed(3);
    if (form === "arrow" && isObject(a.end)) {
        const point = nums(a.end.point, 3);
        if (point) {
            out.end = { kind: KINDS.includes(a.end.kind) ? a.end.kind : "other", point };
            for (const k of ["bone", "id", "key", "label", "title", "prop", "role"]) { const v = str(a.end[k], 200); if (v) out.end[k] = v; }
            const l = nums(a.end.local, 3);
            if (l) out.end.local = l;
        }
    }
    out.parts = (Array.isArray(a.parts) ? a.parts : []).filter(isObject).slice(0, 8).map(p => {
        const q = { kind: KINDS.includes(p.kind) ? p.kind : "other" };
        for (const k of ["bone", "id", "key", "label", "title", "prop", "role"]) { const v = str(p[k], 200); if (v) q[k] = v; }
        if (Number.isFinite(p.share)) q.share = +Math.min(1, Math.max(0, p.share)).toFixed(2);
        return q;
    });
    return out;
}
function cleanCamera(c) {
    if (!isObject(c)) return null;
    const position = nums(c.position, 3), quaternion = nums(c.quaternion, 4);
    return position && quaternion ? { position, quaternion, fov: Number.isFinite(c.fov) ? +c.fov.toFixed(2) : null } : null;
}
// The part, in a few Japanese words: 「ケイ・頭」「眼鏡」「本棚」.
function partWords(m) {
    const t = m.target ?? {};
    if (t.area) return areaWords(m);
    if (t.kind === "character") return [m.characterTitle ?? (m.character === "kei" ? "ケイ" : m.character), boneWord(t.bone)].filter(Boolean).join("・") || "キャラクター";
    return t.title ?? t.label ?? t.id ?? t.key ?? (t.kind === "room" ? "部屋" : "そこ");
}
// What was drawn, in words: a range 「ケイの頭・胸・ベレー帽のあたり」, a line 「ケイの右の前腕に沿った線」, an arrow
// 「ベレー帽から床へ」 (no tip part: 「ベレー帽から矢印の先へ」). The studio says it the same way before saving.
function areaWords(m) {
    const t = m.target, a = t.area, parts = a.parts?.length ? a.parts : [t];
    const who = m.characterTitle ?? (m.character === "kei" ? "ケイ" : m.character);
    const one = p => p.kind === "character" ? boneWord(p.bone) ?? "体" : p.title ?? p.label ?? p.id ?? p.key ?? (p.kind === "room" ? "部屋" : null);
    if (a.form === "arrow") {
        const word = p => p.kind === "character" ? [who, boneWord(p.bone)].filter(Boolean).join("・") || "キャラクター" : one(p) ?? "そこ";
        return `${word(t)}から${a.end ? word(a.end) : "矢印の先"}へ`;
    }
    const names = [...new Set(parts.map(one).filter(Boolean))];
    const list = names.slice(0, 4).join("・") + (names.length > 4 ? "など" : "");
    return `${parts.some(p => p.kind === "character") && who ? `${who}の` : ""}${list || "そこ"}${a.form === "line" ? "に沿った線" : "のあたり"}`;
}
const cm = v => Math.max(1, Math.round(v * 100));
const sizeWords = t => { const a = t?.area; if (!a) return ""; if (OPEN.has(a.form)) return Number.isFinite(a.length) ? `（${a.form === "arrow" ? "矢印" : "線"} 約 ${cm(a.length)} cm）` : ""; return a.size ? `（範囲 約 ${a.size.map(cm).join("×")} cm）` : ""; };
// open: still to do. fixed: an agent answered after the person last looked. done: the person closed it.
function stateOf(m) {
    if (m.status === "done") return "done";
    return m.fix && (m.fix.at ?? 0) > (m.checkedAt ?? 0) ? "fixed" : "open";
}

function registerMarks(core) {
    const dir = id => path.join(core.project.dir, ".kei", "marks", id);
    const person = s => { if (s.role !== "studio") throw fail("forbidden", "a person in Kei Studio"); };
    const all = () => core.project.list("mark").map(id => ({ id, rev: core.project.get("mark", id).rev, ...clone(core.project.get("mark", id).data) }));
    const one = id => { const r = core.project.get("mark", String(id)); if (!r) throw fail("not_found", `mark ${id}`); return { id: r.id, rev: r.rev, ...clone(r.data) }; };
    const view = m => ({ ...m, state: stateOf(m), part: partWords(m) });
    const label = (m, what) => `マーク #${m.n}（${partWords(m)}）${what}`;

    function images(id) {
        const out = [];
        for (const angle of ANGLES) for (const [ext, mime] of [["jpg", "image/jpeg"], ["png", "image/png"]]) {
            try { out.push({ angle, mime, data: fs.readFileSync(path.join(dir(id), `${angle}.${ext}`)).toString("base64") }); break; } catch { /* not this one */ }
        }
        return out;
    }
    function saveImages(id, list) {
        fs.mkdirSync(dir(id), { recursive: true });
        for (const i of (Array.isArray(list) ? list : []).slice(0, ANGLES.length)) {
            if (!ANGLES.includes(i?.angle) || !/^image\/(jpeg|png)$/.test(i.mime ?? "") || typeof i.data !== "string" || i.data.length > MAX_IMAGE) continue;
            fs.writeFileSync(path.join(dir(id), `${i.angle}.${i.mime === "image/png" ? "png" : "jpg"}`), Buffer.from(i.data, "base64"));
        }
    }

    async function add(s, p = {}) {
        person(s);
        const comment = str(p.comment, 2000);
        if (!comment) throw fail("invalid_request", "comment");
        const tool = TOOLS.includes(p.tool) ? p.tool : null;
        if (!tool) throw fail("invalid_request", "tool");
        const work = str(p.work, 200), character = str(p.character, 200);
        const n = Math.max(0, ...all().map(m => m.n ?? 0)) + 1;
        const id = `mark-${n}-${crypto.randomBytes(3).toString("hex")}`;
        const data = { n, tool, work, character, characterTitle: str(p.characterTitle, 60), target: cleanTarget(p.target), camera: cleanCamera(p.camera),
            comment, color: COLORS.includes(p.color) ? p.color : null, label: str(p.label, MAX_LABEL), status: "open", notes: [], at: core.now(), by: s.actor };
        for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
        saveImages(id, p.images);
        try {
            const r = await core.bus.apply(s, [{ type: "entity.create", args: { kind: "mark", id, data } }], { label: label(data, "を付ける") });
            return { ...r, mark: view({ id, ...data }) };
        } catch (error) { fs.rmSync(dir(id), { recursive: true, force: true }); throw error; }
    }
    // A person: a new comment, closed (done), opened again (open; with what is still wrong as a note), or removed.
    async function update(s, p = {}) {
        person(s);
        const m = one(p.id), set = {};
        const comment = p.comment === undefined ? null : str(p.comment, 2000);
        if (comment && comment !== m.comment) set.comment = comment;
        if (p.color !== undefined && COLORS.includes(p.color) && p.color !== (m.color ?? "red")) set.color = p.color;
        if (p.label !== undefined) { const l = str(p.label, MAX_LABEL); if ((l ?? null) !== (m.label ?? null)) set.label = l; }
        const note = str(p.note, 2000);
        if (note) set.notes = [...(m.notes ?? []), { text: note, at: core.now() }].slice(-20);
        if (p.status === "done" && m.status !== "done") set.status = "done";
        if (p.status === "open") { if (m.status !== "open") set.status = "open"; if (m.fix) set.checkedAt = core.now(); }
        if (!Object.keys(set).length) return { status: "unchanged", mark: view(m) };
        const what = set.status === "done" ? "を済みにする" : set.status === "open" || set.checkedAt ? "をもう一度頼む" : set.comment ? "のコメントを変える"
            : set.color && set.label !== undefined ? "の色と文字を変える" : set.color ? "の色を変える" : "の文字を変える";
        const r = await core.bus.apply(s, [{ type: "entity.update", args: { kind: "mark", id: m.id, set } }], { label: label(m, what) });
        return { ...r, mark: view(one(m.id)) };
    }
    async function remove(s, p = {}) {
        person(s);
        const m = one(p.id);
        return core.bus.apply(s, [{ type: "entity.delete", args: { kind: "mark", id: m.id } }], { label: label(m, "を消す") });
    }
    // An agent (or a person) says what was changed for a mark. The person checks it.
    async function fix(s, p = {}) {
        if (!s.scopes.has("edit")) throw fail("forbidden", "edit");
        const m = one(p.id), text = str(p.summary ?? p.text, 2000);
        if (!text) throw fail("invalid_request", "summary");
        if (m.status === "done") throw fail("invalid_request", "this mark is closed (done) by the person");
        const r = await core.bus.apply(s, [{ type: "entity.update", args: { kind: "mark", id: m.id, set: { fix: { text, by: s.actor, at: core.now() } } } }], { label: label(m, "を直したと報告") });
        return { status: r.status, mark: view(one(m.id)), note: "The person checks it in Kei Studio and closes it or asks again." };
    }
    function list(p = {}) {
        const want = ["open", "fixed", "done", "all"].includes(p.status) ? p.status : "all";
        return all().map(view).filter(m => (want === "all" || m.state === want) && (!p.work || m.work === p.work) && (!p.character || m.character === p.character) && (!p.tool || m.tool === p.tool))
            .sort((a, b) => a.n - b.n);
    }
    function get(p = {}) { const m = view(one(p.id)); return p.images === false ? m : { ...m, images: images(m.id) }; }
    // What to ask the agent for these marks (Japanese, like the person would write it).
    function prompt(p = {}) {
        const ids = Array.isArray(p.ids) && p.ids.length ? p.ids.map(String) : list({ status: "open" }).map(m => m.id);
        const marks = ids.map(id => view(one(id))).filter(m => m.state !== "done");
        if (!marks.length) throw fail("invalid_request", "no open marks");
        const works = new Map(core.project.list("work").map(id => [id, core.project.get("work", id).data?.title ?? id]));
        const lines = marks.map(m => {
            const where = [TOOL_WORDS[m.tool], m.work ? `作品「${works.get(m.work) ?? m.work}」` : null].filter(Boolean).join("・");
            const extra = [...(m.notes ?? []).map(n => n.text)].map(t => ` まだ：「${t}」`).join("");
            const label = m.label && m.label !== m.comment ? ` 絵の文字：「${m.label}」` : "";
            return `- マーク #${m.n}（${m.id}）：${where} の「${partWords(m)}」${sizeWords(m.target)}「${m.comment}」${label}${extra}`;
        });
        return { goal: [`Kei Studio のマーク${marks.length > 1 ? `（${marks.length} 件）` : ""}を直してください。`, ...lines,
            "mark_get でマークの絵と場所を確かめてから直し、render_capture で確かめてください。終わったら、マークごとに mark_resolve で何を変えたかを書いてください（直せないときは、その理由を）。"].join("\n"), ids: marks.map(m => m.id) };
    }

    return {
        methods: {
            "mark.list": (_s, p = {}) => list(p),
            "mark.get": (_s, p = {}) => get(p),
            "mark.add": (s, p = {}) => add(s, p),
            "mark.update": (s, p = {}) => update(s, p),
            "mark.remove": (s, p = {}) => remove(s, p),
            "mark.fix": (s, p = {}) => fix(s, p),
            "mark.prompt": (_s, p = {}) => prompt(p),
        },
    };
}

module.exports = { registerMarks, stateOf, partWords, boneWord, areaWords, COLORS, COLOR_WORDS };
