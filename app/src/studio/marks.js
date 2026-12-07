"use strict";
// Marks (docs/sdk/STUDIO-MARKS.md), shared by Kei Model, Kei Scene and Kei Render. 「マーク」 (or M), then a click on
// the picture puts a numbered pin on the part under the mouse — or a drag draws: round a range (囲む; Shift: a box),
// an arrow from a thing to where it should go (矢印), or a line along something (線), keeping the parts it covers — — a bone of the character, a thing she wears or holds, a
// piece of furniture, a placed thing, the room — with a comment on what should change there. The pin stays on that
// part when it moves. Clicking a pin shows the comment, what the agent answered, and what can be done: ask Kei Agent,
// close it, ask again, remove it. The pictures the person saw (the whole view with the pin, and around it) are kept
// with the mark, so the agent sees the same.
//
// KeiStudioMarks({ $, btn, toast, wrap, tool, stage: () => stage, context: () => ({ work?, character?, characterTitle? })
//   | null, nameOf?: target → words }) → { refresh() }
window.KeiStudioMarks = function ({ $, btn, toast, wrap, tool, stage, context, nameOf = () => null }) {
    const kei = window.kei, M = kei.studio?.marks;
    if (!M) return null;
    const call = async (method, params) => { const r = await M.call(method, params).catch(error => ({ ok: false, error })); if (!r?.ok) throw Object.assign(new Error(r?.error?.message || r?.error?.code || "failed"), { code: r?.error?.code }); return r.value; };
    const BONES = { head: "頭", neck: "首", upperChest: "胸の上", chest: "胸", spine: "おなか", hips: "腰", leftEye: "左目", rightEye: "右目", jaw: "あご",
        leftShoulder: "左肩", rightShoulder: "右肩", leftUpperArm: "左の二の腕", rightUpperArm: "右の二の腕", leftLowerArm: "左の前腕", rightLowerArm: "右の前腕", leftHand: "左手", rightHand: "右手",
        leftUpperLeg: "左の太もも", rightUpperLeg: "右の太もも", leftLowerLeg: "左のすね", rightLowerLeg: "右のすね", leftFoot: "左足", rightFoot: "右足", leftToes: "左のつま先", rightToes: "右のつま先" };
    const boneWord = b => !b ? null : BONES[b] ?? (/^(left|right)(Thumb|Index|Middle|Ring|Little)/.test(b) ? `${b.startsWith("left") ? "左" : "右"}手の指` : b);
    const STATES = { open: "まだ", fixed: "直しました（見てください）", done: "済み" };

    // What a drag draws (a click is always a point): 囲む (a range round it), 矢印 (from a thing to where it should go), 線.
    const PENS = { ring: ["囲む", "直したい所をクリック、またはドラッグで囲んでください（Shift で四角・Esc でやめる）"],
        arrow: ["矢印", "動かしたい物から、動かす先へドラッグしてください（Esc でやめる）"],
        line: ["線", "直したい線（形・向き・流れ）をなぞってください（Esc でやめる）"],
        text: ["文字", "文字を書きたい所をクリックしてください（Esc でやめる）"] };
    // The person's colours (the pin, what was drawn, the words on the picture). The last one chosen is kept.
    const COLORS = { red: ["赤", "#d2452a"], orange: ["オレンジ", "#e07b12"], yellow: ["黄", "#d9a800"], green: ["緑", "#1f8a5b"], blue: ["青", "#2f6fdb"], purple: ["紫", "#8a4fd1"], black: ["黒", "#2b2d33"] };
    const hexOf = c => (COLORS[c] ?? COLORS.red)[1];
    let color = "red";
    function swatches(current, pick) {
        const row = $("div", "mark-colors");
        row.setAttribute("role", "radiogroup"); row.setAttribute("aria-label", "色");
        for (const [key, [name, hex]] of Object.entries(COLORS)) {
            const b = btn("", () => { for (const x of row.children) { x.classList.toggle("is-on", x === b); x.setAttribute("aria-checked", String(x === b)); } pick(key); }, `mark-swatch${key === current ? " is-on" : ""}`);
            b.style.setProperty("--mc", hex); b.dataset.color = key; b.title = name;
            b.setAttribute("role", "radio"); b.setAttribute("aria-label", name); b.setAttribute("aria-checked", String(key === current));
            row.append(b);
        }
        return row;
    }
    let pen = "ring";
    const hintText = $("span", null, PENS.ring[1]);
    const penButtons = Object.entries(PENS).map(([key, [label]]) => { const b = btn(label, () => setPen(key), `mark-pen${key === pen ? " is-on" : ""}`); b.dataset.pen = key; b.setAttribute("aria-pressed", String(key === pen)); return b; });
    const layer = $("div", "mark-layer"), hint = $("div", "mark-hint", $("span", "mark-pens", ...penButtons), hintText);
    function setPen(key) {
        pen = PENS[key] ? key : "ring";
        hintText.textContent = PENS[pen][1];
        for (const b of penButtons) { b.classList.toggle("is-on", b.dataset.pen === pen); b.setAttribute("aria-pressed", String(b.dataset.pen === pen)); }
    }
    const markButton = btn("マーク", () => setMarking(!marking), "btn mark-toggle");
    // (the 文字 pen: a click puts words on the picture there; the card asks for them first)
    markButton.title = "直したい所にマークを付けて、コメントを書きます。クリックで点、ドラッグで囲む・矢印・線、文字も書けます（M）";
    const countButton = btn("", () => { listOpen = !listOpen; draw(true); }, "btn quiet mark-count");
    countButton.setAttribute("aria-label", "マークの一覧");
    const dock = $("div", "mark-dock", countButton, markButton);
    hint.hidden = true;
    wrap.append(layer, hint, dock);

    let marks = [], marking = false, open = null, composer = null, listOpen = false, showDone = false, ctxKey = "", occluded = new Map(), lastOcclusion = 0, turn = 0;
    const ctx = () => context() ?? null;
    const keyOf = c => c ? `${c.work ?? ""}|${c.character ?? ""}` : "";
    const mine = m => { const c = ctx(); if (!c) return false; return tool === "model" ? m.tool === "model" && m.character === c.character : Boolean(c.work) && m.work === c.work; };
    const shown = () => marks.filter(m => mine(m) && (showDone || m.state !== "done"));
    const words = m => m.part ?? "そこ";
    // Where the canvas is in the stage area (it fills it, but measure: a plugin's stage may differ).
    const offset = () => { const c = stage()?.renderer?.domElement, a = wrap.getBoundingClientRect(), b = c?.getBoundingClientRect?.(); return b ? [b.left - a.left, b.top - a.top] : [0, 0]; };

    async function refresh() {
        try { marks = await call("mark.list", {}); } catch { marks = []; }
        if (open && !marks.some(m => m.id === open)) open = null;
        draw(true);
    }

    // ---------------------------------------------------------------- putting a mark
    function setMarking(on) {
        const s = stage();
        if (on && !s?.markPick) { toast("この描き方では、マークを付けられません。"); return; }
        if (on && !ctx()) { toast(tool === "model" ? "先にキャラクターを選んでください。" : "先に左で作品を選んでください。"); return; }
        marking = Boolean(on);
        wrap.classList.toggle("is-marking", marking);
        markButton.classList.toggle("is-on", marking);
        markButton.setAttribute("aria-pressed", String(marking));
        hint.hidden = !marking;
        if (marking) { open = null; listOpen = false; closeComposer(); draw(true); }
    }
    // Before the picture's own handlers (turning the view, grabbing furniture): a click here is a mark.
    // A press and release in place: a point. A drag draws with the pen chosen — round a range (Shift: a box; closed by
    // itself), an arrow (straight, from where the drag starts to where it ends) or a line — drawn while dragging.
    let down = null;
    const SVG = "http://www.w3.org/2000/svg";
    // An SVG path for what was drawn (wrap coordinates): closed for a range, open for a line, a head for an arrow.
    function pathD(pts, form) {
        if (!pts.length) return "";
        let d = pts.map(([x, y], i) => `${i ? "L" : "M"}${Math.round(x)} ${Math.round(y)}`).join(" ");
        if (form === "box" || form === "free") d += " Z";
        if (form === "arrow" && pts.length >= 2) {
            const [x0, y0] = pts[pts.length - 2], [x1, y1] = pts[pts.length - 1], a = Math.atan2(y1 - y0, x1 - x0), L = 14;
            d += ` M${Math.round(x1 - L * Math.cos(a - 0.5))} ${Math.round(y1 - L * Math.sin(a - 0.5))} L${Math.round(x1)} ${Math.round(y1)} L${Math.round(x1 - L * Math.cos(a + 0.5))} ${Math.round(y1 - L * Math.sin(a + 0.5))}`;
        }
        return d;
    }
    const sketchOf = cls => { const svg = document.createElementNS(SVG, "svg"); svg.setAttribute("class", cls); svg.append(document.createElementNS(SVG, "path")); svg.style.display = "none"; return svg; };
    const showSketch = (svg, pts, form) => {
        const o = wrap.getBoundingClientRect();
        svg.style.display = ""; svg.dataset.form = form;
        svg.firstChild.setAttribute("d", pathD(pts.map(([x, y]) => [x - o.left, y - o.top]), form));
    };
    const sketch = sketchOf("mark-sketch");
    layer.append(sketch);
    const rect = (a, [x, y]) => [[Math.min(a[0], x), Math.min(a[1], y)], [Math.max(a[0], x), Math.min(a[1], y)], [Math.max(a[0], x), Math.max(a[1], y)], [Math.min(a[0], x), Math.max(a[1], y)]];
    const shapeOf = (d, at) => d.form === "box" ? rect(d.pts[0], at) : d.form === "arrow" ? [d.pts[0], at] : [...d.pts, at];
    const lengthOf = pts => pts.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
    wrap.addEventListener("pointerdown", e => {
        if (!marking || e.button !== 0 || e.target.closest?.(".mark-layer button, .mark-card, .mark-dock, .mark-hint, .stage-tools, .loading")) return;
        e.preventDefault(); e.stopImmediatePropagation();
        down = { pts: [[e.clientX, e.clientY]], form: pen === "ring" ? (e.shiftKey ? "box" : "free") : pen, moved: false };
        try { wrap.setPointerCapture?.(e.pointerId); } catch { /* not every pointer */ }
    }, true);
    wrap.addEventListener("pointermove", e => {
        if (!marking || !down) return;
        e.stopImmediatePropagation();
        const at = [e.clientX, e.clientY], [x0, y0] = down.pts[0], last = down.pts[down.pts.length - 1];
        if (down.form === "text" || (!down.moved && Math.abs(at[0] - x0) + Math.abs(at[1] - y0) < 6)) return;
        down.moved = true;
        if ((down.form === "free" || down.form === "line") && Math.hypot(at[0] - last[0], at[1] - last[1]) >= 3 && down.pts.length < 1000) down.pts.push(at);
        showSketch(sketch, shapeOf(down, at), down.form);
    }, true);
    wrap.addEventListener("pointerup", e => {
        if (!marking || !down) return;
        e.stopImmediatePropagation();
        const d = down, at = [e.clientX, e.clientY];
        down = null; sketch.style.display = "none";
        if (d.form === "text") { place(d.pts[0][0], d.pts[0][1], { text: true }); return; }
        if (!d.moved && Math.abs(at[0] - d.pts[0][0]) + Math.abs(at[1] - d.pts[0][1]) < 6) { place(e.clientX, e.clientY); return; }
        const raw = shapeOf(d, at);
        if (d.form === "arrow") {
            if (lengthOf(raw) < 16) { toast("矢印は、もう少し長くドラッグしてください。"); return; }
            placeShape(raw.map(p => p.map(Math.round)), "arrow");
            return;
        }
        if (d.form === "line") {
            const line = simplify(raw, false);
            if (lengthOf(line) < 16) { toast("線は、もう少し長くなぞってください。"); return; }
            placeShape(line, "line");
            return;
        }
        const shape = d.form === "box" ? raw : simplify(raw, true);
        const xs = shape.map(p => p[0]), ys = shape.map(p => p[1]);
        if (Math.max(...xs) - Math.min(...xs) < 8 || Math.max(...ys) - Math.min(...ys) < 8 || areaOf(shape) < 120) { toast("直したい所を、ぐるっと囲むように描いてください（Shift を押しながらで四角。線なら「線」を選んでください）。"); return; }
        placeShape(shape, d.form);
    }, true);
    // The drawn line, fewer points (Douglas–Peucker; at most 48), and the area it closes (px²).
    function simplify(pts, closed) {
        const rdp = (list, eps) => {
            if (list.length < 3) return list;
            const [ax, ay] = list[0], [bx, by] = list[list.length - 1], L = Math.hypot(bx - ax, by - ay) || 1;
            let far = 0, at = 0;
            for (let i = 1; i < list.length - 1; i++) { const dd = Math.abs((by - ay) * list[i][0] - (bx - ax) * list[i][1] + bx * ay - by * ax) / L; if (dd > far) { far = dd; at = i; } }
            return far > eps ? [...rdp(list.slice(0, at + 1), eps).slice(0, -1), ...rdp(list.slice(at), eps)] : [list[0], list[list.length - 1]];
        };
        // A closed line starts where it ends: split it at its point farthest from the start, and simplify each half.
        let f = 0;
        pts.forEach(([x, y], i) => { if (Math.hypot(x - pts[0][0], y - pts[0][1]) > Math.hypot(pts[f][0] - pts[0][0], pts[f][1] - pts[0][1])) f = i; });
        const both = eps => closed && f > 0 && f < pts.length - 1 ? [...rdp(pts.slice(0, f + 1), eps).slice(0, -1), ...rdp(pts.slice(f), eps)] : rdp(pts, eps);
        let out = pts, eps = 1.5;
        do { out = both(eps); eps *= 1.5; } while (out.length > 48);
        if (closed && out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 4) out = out.slice(0, -1);
        return out.map(([x, y]) => [Math.round(x), Math.round(y)]);
    }
    const areaOf = pts => Math.abs(pts.reduce((a, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return a + x * y2 - x2 * y; }, 0)) / 2;
    wrap.addEventListener("click", e => { if (marking && !e.target.closest?.(".mark-layer button, .mark-card, .mark-dock, .mark-hint, .stage-tools")) e.stopImmediatePropagation(); }, true);
    document.addEventListener("keydown", e => {
        if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
        if (e.key === "Escape" && (marking || composer || open || listOpen)) { down = null; sketch.style.display = "none"; setMarking(false); closeComposer(); open = null; listOpen = false; draw(true); }
        else if ((e.key === "m" || e.key === "M") && !e.ctrlKey && !e.metaKey && !e.altKey) setMarking(!marking);
    });

    // Kei Model's room is only the fitting room: marks there are on her and what she wears or holds.
    const KINDS = tool === "model" ? ["character", "wear", "hold"] : null;
    const NOT_HERE = "Model では、キャラクターと、身に着ける物・持つ物にマークを付けられます。";
    const pointWords = t => { const c = ctx(); return t.kind === "character" ? [c?.characterTitle, boneWord(t.bone)].filter(Boolean).join("・") || "キャラクター" : t.title ?? t.label ?? t.id ?? t.key ?? (t.kind === "room" ? "部屋" : "そこ"); };
    // What was drawn, as the core says it: 「ケイの頭・胸・ベレー帽のあたり」「ケイの右の前腕に沿った線」「ベレー帽から床へ」.
    const areaWords = t => {
        const a = t.area, parts = a.parts?.length ? a.parts : [t], who = ctx()?.characterTitle;
        const one = p => p.kind === "character" ? boneWord(p.bone) ?? "体" : p.title ?? p.label ?? p.id ?? p.key ?? (p.kind === "room" ? "部屋" : null);
        if (a.form === "arrow") return `${pointWords(t)}から${a.end ? pointWords(a.end) : "矢印の先"}へ`;
        const names = [...new Set(parts.map(one).filter(Boolean))];
        return `${parts.some(p => p.kind === "character") && who ? `${who}の` : ""}${names.slice(0, 4).join("・")}${names.length > 4 ? "など" : ""}${a.form === "line" ? "に沿った線" : "のあたり"}`;
    };
    const named = t => { const title = nameOf(t); return title ? { ...t, title } : t; };
    const cameraOf = s => s.camera ? { position: s.camera.position.toArray(), quaternion: s.camera.quaternion.toArray(), fov: s.camera.fov } : null;
    function place(clientX, clientY, { text = false } = {}) {
        const s = stage(), hit = s?.markPick?.(clientX, clientY);
        if (!hit || hit.kind === "other") { toast("そこには何もありません。キャラクターや物の上をクリックしてください。"); return; }
        if (KINDS && !KINDS.includes(hit.kind)) { toast(NOT_HERE); return; }
        const target = named(hit);
        // The picture as it is now, before anything moves: what the person saw.
        const shot = snapshot(s, { x: clientX, y: clientY });
        setMarking(false);
        openComposer({ target, part: pointWords(target), shot, camera: cameraOf(s), at: [clientX, clientY], text });
    }
    function placeShape(shape, form) {
        const s = stage();
        const xs = shape.map(p => p[0]), ys = shape.map(p => p[1]), box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
        const opts = KINDS ? { kinds: KINDS } : {};
        const hit = form === "box" && s?.markPickArea ? s.markPickArea(box.x0, box.y0, box.x1, box.y1, opts) : s?.markPickShape ? s.markPickShape(shape, { ...opts, form }) : undefined;
        if (hit === undefined) { toast("この描き方では、描いて付けられません。クリックで付けてください。"); return; }
        if (!hit || hit.kind === "other") {
            toast(KINDS ? NOT_HERE : form === "arrow" ? "矢印は、動かしたい物の上から引いてください。" : form === "line" ? "その線の下には何もありません。キャラクターや物の上をなぞってください。" : "その範囲には何もありません。キャラクターや物を囲んでください。");
            return;
        }
        const area = { ...hit.area, parts: (hit.area.parts ?? []).map(named), ...(hit.area.end ? { end: named(hit.area.end) } : {}) };
        const target = { ...named(hit), area };
        const shot = snapshot(s, { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2, shape, form });
        setMarking(false);
        openComposer({ target, part: areaWords(target), shot, camera: cameraOf(s), at: [box.x1, box.y0], shape, form });
    }

    // The whole picture with a ring at the point, and the part around it, larger (JPEG, base64).
    function snapshot(s, { x: clientX, y: clientY, shape, form }) {
        try {
            const canvas = s.renderer?.domElement, r = canvas?.getBoundingClientRect();
            if (!canvas || !r?.width) return null;
            const width = Math.min(1280, Math.round(r.width * (window.devicePixelRatio || 1)));
            const url = s.capture?.(width);
            if (!url) return null;
            const fx = x => (x - r.left) / r.width, fy = y => (y - r.top) / r.height;
            return { url, fx: fx(clientX), fy: fy(clientY), ...(shape ? { shape: shape.map(([x, y]) => [fx(x), fy(y)]), form } : {}) };
        } catch { return null; }
    }
    async function pictures(shot, n, hex = "#d2452a", words = "") {
        if (!shot || !document.createElement("canvas").getContext?.("2d")) return [];
        const img = new Image();
        await Promise.race([new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = shot.url; }),
            new Promise((_, reject) => setTimeout(() => reject(new Error("picture")), 4000))]);
        const W = img.naturalWidth, H = img.naturalHeight, x = shot.fx * W, y = shot.fy * H;
        // The number, and the words the person wrote for the picture, in the mark's colour with a white edge.
        const tag = (g, tx, ty, size) => {
            g.font = `bold ${Math.round(size * 0.9)}px sans-serif`; g.fillStyle = hex; g.strokeStyle = "#ffffff"; g.lineWidth = Math.max(3, size * 0.14); g.lineJoin = "round";
            const said = words ? `#${n} ${words}` : `#${n}`;
            g.strokeText(said, tx, ty); g.fillText(said, tx, ty);
        };
        const ring = (g, cx, cy, size) => {
            g.lineWidth = Math.max(3, size * 0.16); g.strokeStyle = "#ffffff"; g.beginPath(); g.arc(cx, cy, size, 0, Math.PI * 2); g.stroke();
            g.lineWidth = Math.max(2, size * 0.09); g.strokeStyle = hex; g.beginPath(); g.arc(cx, cy, size, 0, Math.PI * 2); g.stroke();
            tag(g, cx + size * 1.15, cy - size * 0.9, size);
        };
        // What was drawn (a range closed, a line open, an arrow with its head), with its number above its top (a line or
        // an arrow: at its start).
        const frame = (g, pts, size) => {
            g.lineJoin = "round"; g.lineCap = "round";
            const head = Math.max(14, size * 1.2);
            for (const [color, width] of [["#ffffff", Math.max(4, size * 0.3)], [hex, Math.max(2, size * 0.14)]]) {
                g.lineWidth = width; g.strokeStyle = color; g.beginPath(); pts.forEach(([px, py], i) => i ? g.lineTo(px, py) : g.moveTo(px, py));
                if (shot.form === "box" || shot.form === "free" || !shot.form) g.closePath();
                if (shot.form === "arrow") {
                    const [x0, y0] = pts[pts.length - 2], [x1, y1] = pts[pts.length - 1], a = Math.atan2(y1 - y0, x1 - x0);
                    g.moveTo(x1 - head * Math.cos(a - 0.5), y1 - head * Math.sin(a - 0.5)); g.lineTo(x1, y1); g.lineTo(x1 - head * Math.cos(a + 0.5), y1 - head * Math.sin(a + 0.5));
                }
                g.stroke();
            }
            const [tx, ty] = shot.form === "arrow" || shot.form === "line" ? pts[0] : [...pts].sort((a, b) => a[1] - b[1])[0];
            tag(g, tx, ty - size * 0.4, size);
        };
        const P = shot.shape ? shot.shape.map(([fx, fy]) => [fx * W, fy * H]) : null;
        const B = P ? [Math.min(...P.map(p => p[0])), Math.min(...P.map(p => p[1])), Math.max(...P.map(p => p[0])), Math.max(...P.map(p => p[1]))] : null;
        const out = [];
        const view = document.createElement("canvas"); view.width = W; view.height = H;
        const g = view.getContext("2d");
        g.drawImage(img, 0, 0);
        if (P) frame(g, P, Math.max(12, W * 0.018)); else ring(g, x, y, Math.max(12, W * 0.018));
        out.push({ angle: "view", mime: "image/jpeg", data: view.toDataURL("image/jpeg", 0.82).split(",")[1] });
        // Around it: a square (the shape with a margin, at least a fifth of the picture).
        const side = Math.round(Math.min(Math.min(W, H), B ? Math.max(Math.min(W, H) / 2.4, (B[2] - B[0]) * 1.35, (B[3] - B[1]) * 1.35) : Math.min(W, H) / 2.4));
        const sx = Math.min(Math.max(0, x - side / 2), W - side), sy = Math.min(Math.max(0, y - side / 2), H - side), k = 512 / side;
        const close = document.createElement("canvas"); close.width = 512; close.height = 512;
        const c = close.getContext("2d");
        c.drawImage(img, sx, sy, side, side, 0, 0, 512, 512);
        if (P) frame(c, P.map(([px, py]) => [(px - sx) * k, (py - sy) * k]), 16); else ring(c, (x - sx) * k, (y - sy) * k, 16);
        out.push({ angle: "close", mime: "image/jpeg", data: close.toDataURL("image/jpeg", 0.85).split(",")[1] });
        return out;
    }

    // A small card beside the point: what part, what should change.
    function openComposer(spec) {
        closeComposer();
        const text = $("textarea", "mark-text"); text.rows = 3; text.setAttribute("aria-label", "マークのコメント");
        text.placeholder = spec.text ? "どう直したいか（なければ、絵の文字と同じ）" : "どう直したいですか（例：前髪をもう少し短く）";
        // Words on the picture beside it (short; may be left empty) and its colour.
        const label = $("input", "mark-label-input"); label.type = "text"; label.maxLength = 60; label.setAttribute("aria-label", "絵に書く文字");
        label.placeholder = spec.text ? "絵に書く文字（例：もっと短く）" : "絵に書く文字（なくてもよい）";
        let pickedColor = color;
        const colors = swatches(color, key => { pickedColor = color = key; card.style.setProperty("--mc", hexOf(key)); composer?.ghost?.style.setProperty("--mc", hexOf(key)); });
        let busy = false;
        const save = async ask => {
            const words = label.value.trim(), comment = text.value.trim() || (spec.text ? words : "");
            if (!comment) { (spec.text && !words ? label : text).focus(); return; }
            if (busy) return; busy = true;
            const c = ctx() ?? {};
            try {
                const n = Math.max(0, ...marks.map(m => m.n ?? 0)) + 1;
                const images = await pictures(spec.shot, n, hexOf(pickedColor), words).catch(() => []);
                const r = await call("mark.add", { tool, work: c.work, character: c.character, characterTitle: c.characterTitle, target: spec.target, camera: spec.camera, comment, images,
                    color: pickedColor, ...(words ? { label: words } : {}) });
                closeComposer();
                await refresh();
                if (ask) await askAgent([r.mark.id]);
                else { open = r.mark.id; draw(true); toast(`マーク #${r.mark.n} を付けました。`, [["エージェントに頼む", () => void askAgent([r.mark.id])]]); }
            } catch (error) { busy = false; toast(`付けられませんでした（${error.message}）`); }
        };
        text.addEventListener("keydown", e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save(false); } if (e.key === "Escape") { e.stopPropagation(); closeComposer(); } });
        label.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); if (spec.text && !text.value.trim()) void save(false); else text.focus(); } if (e.key === "Escape") { e.stopPropagation(); closeComposer(); } });
        const card = $("div", "mark-card is-new",
            $("div", "mark-head", $("span", "mark-num is-new", "＋"), $("b", null, spec.part)),
            ...(spec.text ? [label, text] : [text, label]), colors,
            $("div", "mark-actions", btn("やめる", () => closeComposer(), "btn quiet"), btn("付けて頼む", () => void save(true), "btn quiet"), btn("付ける", () => void save(false), "btn primary")));
        card.style.setProperty("--mc", hexOf(color));
        composer = { card, spec };
        layer.append(card);
        placeCard(card, spec.at[0] - wrap.getBoundingClientRect().left, spec.at[1] - wrap.getBoundingClientRect().top);
        // a ghost pin (or the shape) where it will be
        const o = wrap.getBoundingClientRect();
        const ghost = spec.shape ? sketchOf("mark-sketch is-ghost") : $("span", "mark-pin is-ghost", "＋");
        ghost.style.setProperty("--mc", hexOf(color));
        if (spec.shape) showSketch(ghost, spec.shape, spec.form);
        else { ghost.style.left = `${spec.at[0] - o.left}px`; ghost.style.top = `${spec.at[1] - o.top}px`; }
        composer.ghost = ghost; layer.append(ghost);
        (spec.text ? label : text).focus();
    }
    function closeComposer() { composer?.card.remove(); composer?.ghost?.remove(); composer = null; }
    function placeCard(card, x, y) {
        const w = wrap.clientWidth, h = wrap.clientHeight;
        const cw = Math.max(card.offsetWidth || 310, 310);
        const ch = Math.min(card.offsetHeight || 220, Math.max(180, h - 120));
        card.style.left = `${Math.max(12, Math.min(w - cw - 14, x + 22))}px`;
        card.style.top = `${Math.max(54, Math.min(h - ch - 62, y - 24))}px`;
    }

    // ---------------------------------------------------------------- what can be done with a mark
    async function askAgent(ids) {
        if (!ids.length) return;
        const r = await M.ask(ids).catch(error => ({ ok: false, error }));
        if (r?.ok) toast(ids.length > 1 ? `マーク ${ids.length} 件を Kei Agent に頼みました。` : "Kei Agent に頼みました。直したら、ピンが緑になります。");
        else toast(`頼めませんでした（${r?.error?.message || r?.error?.code}）`);
    }
    async function update(m, patch, said) {
        try { await call("mark.update", { id: m.id, ...patch }); toast(said); await refresh(); } catch (error) { toast(`できませんでした（${error.message}）`); }
    }
    function card(m) {
        const lines = [$("p", "mark-comment", m.comment)];
        for (const n of m.notes ?? []) lines.push($("p", "mark-note", `まだ：${n.text}`));
        if (m.fix) lines.push($("div", "mark-fix", $("small", null, `${String(m.fix.by ?? "").replace(/^agent:/, "")} の返事`), $("p", null, m.fix.text)));
        const again = $("textarea", "mark-text"); again.rows = 2; again.placeholder = "まだ違うところ（例：もう少し短く）"; again.setAttribute("aria-label", "まだ直っていないところ"); again.hidden = true;
        const actions = $("div", "mark-actions");
        const remove = btn("消す", async () => { try { await call("mark.remove", { id: m.id }); open = null; toast(`マーク #${m.n} を消しました（元に戻すは左上）。`); await refresh(); } catch (error) { toast(`消せませんでした（${error.message}）`); } }, "btn quiet");
        if (m.state === "open") actions.append(remove, btn("済みにする", () => update(m, { status: "done" }, `マーク #${m.n} を済みにしました。`), "btn quiet"), btn("エージェントに頼む", () => void askAgent([m.id]), "btn primary"));
        else if (m.state === "fixed") {
            const not = btn("まだ直っていない…", async () => {
                if (again.hidden) { again.hidden = false; not.textContent = "もう一度頼む"; again.focus(); return; }
                const note = again.value.trim();
                await update(m, { status: "open", note: note || undefined }, `マーク #${m.n} をもう一度頼みます。`);
                await askAgent([m.id]);
            }, "btn quiet");
            actions.append(not, btn("直っている", () => update(m, { status: "done" }, `マーク #${m.n} を済みにしました。`), "btn primary"));
        } else actions.append(remove, btn("もう一度開く", () => update(m, { status: "open" }, `マーク #${m.n} を開きました。`), "btn quiet"));
        const close = btn("×", () => { open = null; draw(true); }, "icon-btn"); close.setAttribute("aria-label", "閉じる");
        // Its colour and the words on the picture, changed here (each change: one step, undone like the rest).
        const label = $("input", "mark-label-input"); label.type = "text"; label.maxLength = 60; label.value = m.label ?? ""; label.placeholder = "絵に書く文字（なくてもよい）"; label.setAttribute("aria-label", "絵に書く文字");
        label.addEventListener("change", () => { if (label.value.trim() !== (m.label ?? "")) void update(m, { label: label.value.trim() }, label.value.trim() ? `マーク #${m.n} の文字を変えました。` : `マーク #${m.n} の文字を消しました。`); });
        label.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); label.blur(); } });
        const looks = $("div", "mark-looks", swatches(m.color ?? "red", key => void update(m, { color: key }, `マーク #${m.n} を${COLORS[key][0]}にしました。`)), label);
        const el = $("div", `mark-card is-${m.state}`,
            $("div", "mark-head", $("span", `mark-num is-${m.state}`, String(m.n)), $("b", null, words(m)), $("small", null, STATES[m.state]), close),
            ...lines, again, looks, actions);
        el.style.setProperty("--mc", hexOf(m.color));
        return el;
    }
    function list() {
        const all = marks.filter(mine), todo = all.filter(m => m.state === "open"), rows = all.filter(m => showDone || m.state !== "done");
        const toggleDone = $("label", "mark-show-done");
        const box = $("input"); box.type = "checkbox"; box.checked = showDone; box.addEventListener("change", () => { showDone = box.checked; draw(true); });
        toggleDone.append(box, " 済みも出す");
        const ask = btn(`まだのマーク ${todo.length} 件をまとめて頼む`, () => void askAgent(todo.map(m => m.id)), "btn primary");
        ask.disabled = !todo.length;
        return $("div", "mark-card mark-list",
            $("div", "mark-head", $("b", null, "マーク"), toggleDone, (() => { const x = btn("×", () => { listOpen = false; draw(true); }, "icon-btn"); x.setAttribute("aria-label", "閉じる"); return x; })()),
            rows.length ? $("div", "mark-rows", ...rows.map(m => { const b = btn("", () => { open = m.id; listOpen = false; draw(true); }, `mark-row is-${m.state}`); b.style.setProperty("--mc", hexOf(m.color)); b.append($("span", `mark-num is-${m.state}`, String(m.n)), $("span", null, `${words(m)}：${m.comment}`)); return b; }))
                : $("p", "note", "まだありません。「マーク」を押して、直したい所をクリックしてください。"),
            $("div", "mark-actions", ask));
    }

    // ---------------------------------------------------------------- pins on the picture (each frame: they follow)
    // Pins are drawn again when they move; the open card only when what it shows changes (typing in it is kept).
    const pinLayer = $("div", "mark-pins"), cardHost = $("div", "mark-card-host");
    layer.append(pinLayer, cardHost);
    let lastPins = "", lastCard = "";
    function draw(force = false) {
        const s = stage();
        const c = ctx(), k = keyOf(c);
        if (k !== ctxKey) { ctxKey = k; open = null; listOpen = false; closeComposer(); if (marking && !c) setMarking(false); force = true; }
        const list0 = s?.markLocate && c ? shown() : [];
        const now = performance.now();
        // Whether something is in front of a pin: one mark at a time, in turn (a ray through her skin is not cheap).
        if (list0.length && now - lastOcclusion > 150) {
            lastOcclusion = now;
            const m = list0[turn++ % list0.length];
            occluded.set(m.id, s.markLocate(m.target, { occlusion: true })?.hidden ?? false);
        }
        const [ox, oy] = offset();
        const where = list0.map(m => { const p = s.markLocate(m.target); return { m, p: p ? { ...p, x: p.x + ox, y: p.y + oy, hidden: occluded.get(m.id) ?? false } : null }; });
        const todo = marks.filter(m => mine(m) && m.state !== "done").length;
        countButton.textContent = `マーク ${todo}`;
        countButton.hidden = !c || !marks.some(mine);
        markButton.disabled = !c || !s?.markPick;
        // What was drawn: its outline (it may turn with the part); the pin at a range's top-left-most point, at the start
        // of a line or an arrow.
        for (const w of where) if (w.p?.outline) { const stroke = ["line", "arrow"].includes(w.m.target.area?.form), top = stroke ? w.p.outline[0] : [...w.p.outline].sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]))[0]; w.p.outline = w.p.outline.map(([x, y]) => [x + ox, y + oy]); w.p.x = top[0] + ox; w.p.y = top[1] + oy; }
        const pinKey = JSON.stringify(where.map(w => [w.m.id, w.m.state, w.m.color, w.m.label, w.p && [Math.round(w.p.x), Math.round(w.p.y), w.p.visible, w.p.hidden, w.p.found, w.p.outline?.map(c => c.map(Math.round))]])) + open;
        if (force || pinKey !== lastPins) {
            lastPins = pinKey;
            const boxes = where.filter(w => w.p?.visible && w.p.outline);
            const svg = boxes.length ? document.createElementNS(SVG, "svg") : null;
            if (svg) {
                svg.setAttribute("class", "mark-areas");
                for (const { m, p } of boxes) {
                    const form = m.target.area?.form ?? "free", poly = document.createElementNS(SVG, "path");
                    poly.setAttribute("d", pathD(p.outline, form));
                    poly.setAttribute("class", `mark-area is-${m.state} is-${form}${open === m.id ? " is-active" : ""}${p.hidden ? " is-behind" : ""}`);
                    poly.style.setProperty("--mc", hexOf(m.color));
                    svg.append(poly);
                }
            }
            pinLayer.replaceChildren(...(svg ? [svg] : []), ...where.filter(w => w.p?.visible).map(({ m, p }) => {
                const pin = btn(String(m.n), () => { open = open === m.id ? null : m.id; listOpen = false; draw(true); }, `mark-pin is-${m.state}${p.outline ? " is-area" : ""}${open === m.id ? " is-active" : ""}${p.hidden ? " is-behind" : ""}${p.found ? "" : " is-lost"}`);
                pin.style.left = `${p.x}px`; pin.style.top = `${p.y}px`; pin.style.setProperty("--mc", hexOf(m.color));
                pin.title = `#${m.n} ${words(m)}：${m.comment}（${STATES[m.state]}）`;
                return pin;
            }), ...where.filter(w => w.p?.visible && w.m.label).map(({ m, p }) => {
                // The words on the picture, beside the pin.
                const tag = $("span", `mark-tag is-${m.state}${p.hidden ? " is-behind" : ""}`, m.label);
                tag.style.left = `${p.x + 16}px`; tag.style.top = `${p.y}px`; tag.style.setProperty("--mc", hexOf(m.color));
                return tag;
            }));
        }
        const o = open ? marks.find(m => m.id === open) : null;
        const cardKey = JSON.stringify([o && [o.id, o.rev, o.state], listOpen, showDone, listOpen && marks.filter(mine).map(m => [m.id, m.rev, m.state])]);
        if (force || cardKey !== lastCard) {
            lastCard = cardKey;
            cardHost.replaceChildren(...(o ? [card(o)] : []), ...(listOpen ? [Object.assign(list(), {})] : []));
            cardHost.lastChild?.classList.toggle("is-docked", listOpen);
        }
        // the open card stays beside its pin
        if (o && cardHost.firstChild) { const w = where.find(x => x.m.id === o.id)?.p; placeCard(cardHost.firstChild, w?.visible ? w.x : wrap.clientWidth - 300, w?.visible ? w.y : 60); }
    }
    // Every frame while the stage area is in the page (a closed window stops it).
    const doc = wrap.ownerDocument;
    (function frame() { if (!doc.defaultView || !wrap.isConnected) return; requestAnimationFrame(frame); if (!doc.hidden) draw(); })();
    kei.studio.history?.onChanged?.(() => void refresh());
    window.addEventListener("focus", () => void refresh());
    void refresh();
    return { refresh, setMarking };
};
