"use strict";
// 詳細設定 → 作品: choose or compose a work from installed parts, see what fits, choose how it is drawn and what the
// things in its room do. docs/guide/作品をつくる.md
(function () {
    const box = document.getElementById("content-settings"), C = window.KeiContent, B = window.KeiBindings;
    if (!box || !C) return;
    // Children may be text or elements (an element given as text used to show as "[object HTMLButtonElement]").
    const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; for (const k of kids) if (k !== undefined && k !== null) n.append(k instanceof Node ? k : String(k)); return n; };
    const button = (text, fn) => { const b = el("button", "pill", text); b.type = "button"; b.addEventListener("click", fn); return b; };
    const row = (label, control) => { const r = el("label", "binding-row"); r.append(el("span", null, label), control); return r; };
    const select = (options, value, label, change, missing) => {
        const s = el("select"); s.setAttribute("aria-label", label);
        for (const o of options) s.add(new Option(o.label, o.id));
        if (value !== undefined && !options.some(o => o.id === value)) s.add(new Option(missing ? missing(value) : `${value}（未導入）`, value));
        if (value !== undefined) s.value = value;
        s.addEventListener("change", () => change(s.value));
        return s;
    };
    const workSelect = el("div"), note = el("p", "popover-note"), report = el("ul", "work-report"), look = el("div"), roles = el("div", "binding-rows");
    const composer = el("div", "work-composer"), shelf = el("div", "binding-rows"), share = el("textarea"), tools = el("div", "switch-styles");
    note.setAttribute("role", "status"); share.hidden = true; share.rows = 6; share.setAttribute("aria-label", "作品の書き出し（JSON）"); composer.hidden = true;
    const fitBox = el("div", "work-fit"), lookBox = el("div", "work-fit"), gallery = el("div", "work-gallery");
    // The creator's tools, in their own windows (Kei Studio).
    const studio = el("div", "studio-row", el("span", "popover-note", "Kei Studio で作る"),
        ...[["model", "キャラクター（Model）"], ["scene", "部屋と演出（Scene）"], ["render", "見た目（Render）"]].map(([tool, label]) => button(label, async () => {
            const r = await window.kei?.studio?.open?.(tool);
            note.textContent = r?.ok ? "Kei Studio を開いています…（作ったものは、この画面にそのまま出ます）" : "Kei Studio を開けませんでした。KeiDesktop フォルダの Kei Studio.cmd から開けます。";
        })));
    if (!window.kei?.studio?.open) studio.hidden = true;
    box.append(studio, gallery, workSelect, note, report, look, lookBox, fitBox, el("div", "popover-note", "部屋の物の役割と、クリックしたときの動作"), roles, tools, composer, share, el("div", "popover-note", "入っているパーツ"), shelf);
    let draft = null;

    function card(title, thumb, on, choose) {
        const b = el("button", "work-card" + (on ? " is-on" : "")); b.type = "button"; b.title = title;
        const pic = el("div", "work-thumb");
        if (thumb) pic.style.backgroundImage = `url("${thumb}")`; else pic.textContent = title.slice(0, 1);
        b.append(pic, el("span", null, title));
        b.addEventListener("click", choose);
        return b;
    }
    function render() {
        const works = C.works(), active = C.activeId(), r = C.report(), thumbs = C.thumbnails?.() ?? {};
        gallery.replaceChildren(card("公式オフィス", null, !active, () => C.choose(null)), ...works.map(w => card(w.title, thumbs[w.id], w.id === active, () => C.choose(w.id))));
        workSelect.replaceChildren(row("作品", select([{ id: "", label: "公式オフィス（公式シネマティック）" }, ...works.map(w => ({ id: w.id, label: w.title }))], active ?? "", "作品", v => C.choose(v || null))));
        note.textContent = C.notice();
        const mark = { ok: "✓", note: "△", missing: "✗" };
        report.replaceChildren(...(r?.items ?? []).map(i => { const li = el("li", `is-${i.status}`, `${mark[i.status]} ${i.message}`); return li; }));
        const looks = C.looks();
        look.replaceChildren(row("描画", select(looks.map(l => ({ id: l.id, label: l.title })), C.look(), "描画方式", v => C.chooseLook(v))));
        look.querySelector("select").disabled = looks.length < 2;
        if (C.fellBack?.()) look.append(el("div", "switch-styles", button("もう一度試す", () => C.retryLook())));
        const chosen = looks.find(l => l.id === C.look());
        if (chosen?.mode === "external") look.append(el("div", "popover-note", "外部の描画です。描かれ方や操作できる範囲は、そのプラグインによります（静止画の描画では、部屋の物のクリックや会話中の動きは汎用レンダラーで確かめてください）。"));
        if (C.activeWork()) {
            const t = C.time();
            look.append(row("時間帯", select([{ id: "auto", label: `いまの時刻に合わせる（${Math.floor(t.hour)}時）` }, { id: "7", label: "朝" }, { id: "12", label: "昼" }, { id: "17.5", label: "夕方" }, { id: "22", label: "夜" }],
                String(t.value), "時間帯", v => C.setTime(v))));
        }
        const actions = [{ id: "default", label: "既定のまま" }, ...(B?.actions() ?? []).filter(a => a.id !== "default")];
        roles.replaceChildren(...(r?.roles ?? []).map(o => row(`${o.label}（${window.KeiWorks.ROLE_NAMES[o.role] ?? o.role ?? "役割なし"}）`,
            select(actions, C.activeWork()?.bindings?.objects?.[o.id] ?? "default", "クリックしたときの動作", v => { B.bindObject(o.id, v); }, B.missingAction))));
        if (!(r?.roles ?? []).length) roles.replaceChildren(el("div", "popover-note", C.activeWork() ? "この部屋にはクリックできる物がありません。" : "作品を選ぶと表示されます。"));
        tools.replaceChildren(button("新しい作品をつくる…", () => openComposer()), ...(active ? [
            button("パーツごと書き出す（.keiwork）", async () => { const r2 = await C.exportBundle(active); if (!r2?.ok) { if (!r2?.canceled) note.textContent = `書き出せませんでした：${r2?.error?.message || r2?.error?.code}`; return; }
                const v = r2.value; note.textContent = `${v.file} に書き出しました（${Math.round(v.bytes / 1024)} KB）。入れたパーツ：${v.included.map(i => i.title).join("、") || "なし"}。` +
                    (v.excluded.length ? `入れなかったパーツ（ライセンスで再配布できない・受け取る人が自分で入れる）：${v.excluded.map(i => `${i.title ?? i.id}（${i.license ?? i.reason}）`).join("、")}。` : ""); }),
            button("文字で書き出す", () => { share.hidden = false; share.value = C.exportWork(active); share.select(); }),
            button("この作品を削除", async () => { if (confirm("この作品を削除しますか？（パーツは残ります）")) await C.remove(active); })] : []),
            button("作品ファイルを開く（.keiwork）", async () => { const r2 = await C.openBundle(); if (!r2?.ok) { if (!r2?.canceled) note.textContent = `開けませんでした：${r2?.error?.message || r2?.error?.code}`; return; }
                const v = r2.value; note.textContent = `「${v.work.title}」を開きました。入れたパーツ：${v.installed.map(i => `${i.id} ${i.version}`).join("、") || "なし"}` + (v.kept.length ? `。すでにあったもの：${v.kept.map(i => i.id).join("、")}` : "") + (v.failed.length ? `。入れられなかったもの：${v.failed.map(i => `${i.id}（${i.detail || i.code}）`).join("、")}` : "") + "。"; }),
            button("文字から読み込む", async () => { if (share.hidden) { share.hidden = false; share.value = ""; share.placeholder = "書き出された作品（JSON）を貼り付けて、もう一度押してください"; return; }
                try { await C.importWork(share.value); share.hidden = true; } catch { note.textContent = "読み込めませんでした（Kei の作品の書き出しを貼ってください）。"; } }));
        shelf.replaceChildren(...C.packages().map(p => {
            const r = el("div", "binding-row content-row");
            const what = p.broken ? (p.broken === "content_runtime_newer" ? "この Kei より新しい Kei 用に作られています（Kei を新しくすると使えます）" : `読めません（${p.detail || p.broken}）`) : [p.works?.length && `作品${p.works.length}`,p.characters?.length && `キャラクター${p.characters.length}`, p.motions?.length && `モーション${p.motions.length}`, p.props?.length && `小道具${p.props.length}`,
                p.scenes?.length && `部屋${p.scenes.length}`, p.performances?.length && `演出${p.performances.length}`, p.looks?.length && `描画${p.looks.length}`].filter(Boolean).join("・");
            const name = el("span", null, `${p.title} ${p.version ?? ""}${p.dev ? "（制作中）" : p.builtin ? "（同梱）" : ""}`); name.title = [p.author, p.license, p.description].filter(Boolean).join(" / ");
            const tools2 = el("span", "switch-styles");
            for (const w of p.works ?? []) tools2.append(button(`「${w.title}」を使う`, async () => { const made = await C.useWork(w.id); note.textContent = made ? `「${made.title}」を自分の作品に入れて表示しました。` : "使えませんでした。"; }));
            if (p.previous && !p.dev) tools2.append(button(`前の版（${p.previous}）に戻す`, async () => {
                if (!confirm(`${p.title} を ${p.version} から ${p.previous} に戻しますか？（${p.version} も残るので、もう一度押すと戻ります）`)) return;
                const r2 = await C.rollbackPackage(p.id); note.textContent = r2?.ok ? `${p.title} を ${p.previous} に戻しました。` : `戻せませんでした（${r2?.error?.message || r2?.error?.code}）`; }));
            if (!p.builtin && !p.broken) tools2.append(button("zip", async () => { const r2 = await C.exportPackage(p.id); if (r2?.ok) note.textContent = `${r2.value.file} に書き出しました。`; }));
            if (!p.builtin) tools2.append(button(p.dev ? "つなぐのをやめる" : "削除", async () => { if (confirm(p.dev ? `${p.title}（${p.folder}）をつなぐのをやめますか？（フォルダはそのまま残ります）` : `${p.title} を削除しますか？`)) await C.removePackage(p.id); }));
            r.append(name, el("span", "popover-note", `${what}${p.author ? `／${p.author}` : ""}${p.license ? `／${p.license}` : ""}`), tools2);
            return r;
        }), el("div", "switch-styles", button("パーツを追加…（zip）", async () => { const r = await C.addZip(); if (r && !r.ok && !r.canceled) note.textContent = `追加できませんでした：${r.error?.message || r.error?.code}`; }),
            button("パーツを追加…（フォルダ）", async () => { const r = await C.addPackage(); if (r && !r.ok && !r.canceled) note.textContent = `追加できませんでした：${r.error?.message || r.error?.code}`; }),
            button("制作中のフォルダをつなぐ…（変更をすぐ反映）", async () => { const r = await C.linkFolder(); if (r && !r.ok && !r.canceled) note.textContent = `つなげませんでした：${r.error?.message || r.error?.code}`; })));
        if (draft) renderComposer();
        renderFit();
        renderLook();
    }

    // ---- Render SDK: tune the look on the picture on screen, save it, share it
    let lookOpen = false, pending = null, naming = null;
    const tune = patch => { pending = { ...(pending ?? {}), ...patch }; requestAnimationFrame(() => { if (!pending) return; const p = pending; pending = null; const r = C.tuneLook(p); if (r && !r.ok) note.textContent = r.warning ?? ""; }); };
    function renderLook() {
        if (C.mode() !== "universal") { lookBox.replaceChildren(); return; }
        const head = el("button", "sheet-tool", `${lookOpen ? "▾" : "▸"} 見た目を調整（光・色・にじみ・輪郭）`); head.type = "button";
        head.addEventListener("click", () => { lookOpen = !lookOpen; renderLook(); });
        if (!lookOpen) { lookBox.replaceChildren(head); return; }
        const L = C.lookSpec(), sp = { ...(L.spec ?? {}) }, d = L.draft ?? {};
        for (const k of Object.keys(d)) sp[k] = d[k] && typeof d[k] === "object" ? { ...(sp[k] ?? {}), ...d[k] } : d[k];
        const v = (x, def) => (x === null || x === undefined ? def : x);
        const g = sp.grade ?? {}, b = sp.bloom ?? {}, sun = sp.sun ?? {}, lamps = sp.lamps ?? {};
        const body = el("div", "binding-rows");
        const base = select([{ id: "standard", label: "標準（PBR）" }, { id: "toon", label: "トゥーン" }], sp.base === "toon" ? "toon" : "standard", "土台", x => tune({ base: x }));
        const shadows = el("input"); shadows.type = "checkbox"; shadows.checked = sp.shadows !== false; shadows.addEventListener("change", () => tune({ shadows: shadows.checked }));
        const sh = el("label", "binding-row"); sh.append(el("span", null, "影"), shadows);
        body.append(row("土台", base), sh,
            slider("明るさ（露出）", v(sp.exposure, 1), 0.3, 2.5, 0.05, "", x => tune({ exposure: x })),
            slider("まわりの光", v(sp.environment, sp.base === "toon" ? 0 : 0.6), 0, 2, 0.05, "", x => tune({ environment: x })),
            slider("日光の強さ", v(sun.intensity, 1), 0, 3, 0.05, "", x => tune({ sun: { intensity: x } })),
            slider("日光の色（青←→暖）", v(sun.warmth, 0), -1, 1, 0.05, "", x => tune({ sun: { warmth: x } })),
            slider("日光の向き", v(sun.angle, 0), -180, 180, 5, "°", x => tune({ sun: { angle: x } })),
            slider("照明の強さ", v(lamps.intensity, 1), 0, 3, 0.05, "", x => tune({ lamps: { intensity: x } })),
            slider("コントラスト", v(g.contrast, 1), 0.6, 1.6, 0.02, "", x => tune({ grade: { contrast: x } })),
            slider("鮮やかさ", v(g.saturation, 1), 0, 2, 0.05, "", x => tune({ grade: { saturation: x } })),
            slider("色温度（青←→暖）", v(g.warmth, 0), -1, 1, 0.05, "", x => tune({ grade: { warmth: x } })),
            slider("周辺を暗く", v(g.vignette, 0), 0, 1, 0.05, "", x => tune({ grade: { vignette: x } })),
            slider("光のにじみ", v(b.strength, 0), 0, 1.5, 0.05, "", x => tune({ bloom: { strength: x } })),
            slider("にじむ明るさ", v(b.threshold, 1), 0.3, 3, 0.05, "", x => tune({ bloom: { threshold: x } })),
            slider("輪郭線", v(sp.outline, 0), 0, 2, 0.05, "", x => tune({ outline: x })));
        const share = el("textarea"); share.rows = 5; share.hidden = true; share.setAttribute("aria-label", "見た目の書き出し（JSON）");
        const tools = el("div", "switch-styles");
        tools.append(
            ...(L.own ? [button("上書き保存", async () => { await C.saveLook(null); render(); })] : []),
            button(L.own ? "別の名前で保存…" : "この見た目を保存…", () => { naming = naming ? null : (L.own ? "わたしの見た目 2" : "わたしの見た目"); renderLook(); }),
            button("元に戻す", () => { C.discardLook(); render(); }),
            ...(L.own ? [button("書き出す", () => { share.hidden = false; share.value = C.exportLook(L.id); share.select(); }), button("この見た目を削除", () => { if (confirm("この見た目を削除しますか？")) C.removeLook(L.id); })] : []),
            button("見た目を読み込む", async () => { if (share.hidden) { share.hidden = false; share.value = ""; share.placeholder = "書き出された見た目（JSON）を貼り付けて、もう一度押してください"; return; }
                try { const l = await C.importLook(share.value); share.hidden = true; await C.chooseLook(l.id); } catch { note.textContent = "読み込めませんでした（Kei の見た目の書き出しを貼ってください）。"; } }));
        // Electron has no prompt(): the name is asked for right here.
        const nameRow = el("div", "switch-styles");
        if (naming !== null) {
            const name = el("input"); name.value = naming; name.setAttribute("aria-label", "見た目の名前"); name.addEventListener("input", () => { naming = name.value; });
            const done = async () => { const t = name.value.trim() || "わたしの見た目"; naming = null; await C.saveLook(t); render(); note.textContent = `「${t}」として保存しました。`; };
            name.addEventListener("keydown", e => { if (e.key === "Enter") done(); if (e.key === "Escape") { naming = null; renderLook(); } });
            nameRow.append(el("span", null, "名前"), name, button("保存", done), button("やめる", () => { naming = null; renderLook(); }));
            requestAnimationFrame(() => { name.focus(); name.select(); });
        }
        lookBox.replaceChildren(head, el("div", "popover-note", L.draft ? "調整中（保存するまで残りません）" : `いまの見た目：${C.looks().find(l => l.id === L.id)?.title ?? L.id}`), body, tools, nameRow, share);
    }

    // ---- Model SDK: fit the shown character, dress it, try motions and faces (the stage changes as you move a slider)
    let fitOpen = false;
    function slider(label, value, min, max, step, unit, change) {
        const input = el("input"); input.type = "range"; input.min = min; input.max = max; input.step = step; input.value = value; input.setAttribute("aria-label", label);
        const out = el("span", "popover-note", `${value}${unit}`);
        input.addEventListener("input", () => { out.textContent = `${input.value}${unit}`; change(Number(input.value)); });
        const r = el("label", "binding-row fit-row"); r.append(el("span", null, label), input, out);
        return r;
    }
    function renderFit() {
        const f = C.fit();
        if (!f || C.mode() === "official") { fitBox.replaceChildren(); return; }
        const head = el("button", "sheet-tool", `${fitOpen ? "▾" : "▸"} キャラクターの合わせ込み・身に着ける物・試す`); head.type = "button";
        head.addEventListener("click", () => { fitOpen = !fitOpen; renderFit(); });
        if (!fitOpen) { fitBox.replaceChildren(head); return; }
        const s = f.saved, hand = side => s.hands[side];
        const setHand = (side, axis, i, v) => { const h = JSON.parse(JSON.stringify(s.hands)); h[side][axis][i] = v; C.setFit({ hands: h }); };
        const body = el("div", "binding-rows");
        body.append(el("div", "popover-note", "このキャラクターの体に合わせます。どの作品でも同じ合わせ込みが使われます。"),
            slider("腕の開き", s.armSpread, -20, 35, 1, "°", v => C.setFit({ armSpread: v })),
            slider("座る高さ", Math.round(s.seatOffset * 100), -20, 20, 1, "cm", v => C.setFit({ seatOffset: v / 100 })),
            slider("身に着ける物の大きさ", s.accessoryScale, 0.5, 2, 0.05, "倍", v => C.setFit({ accessoryScale: v })));
        for (const [side, name] of [["left", "左手"], ["right", "右手"]]) for (const [i, axis] of [[0, "左右"], [1, "上下"], [2, "前後"]])
            body.append(slider(`${name}の持ち位置（${axis}）`, Math.round(hand(side).offset[i] * 100), -10, 10, 1, "cm", v => setHand(side, "offset", i, v / 100)));
        // Fine-tuning of each body point a worn thing uses (measured automatically; this only nudges it).
        const POINT_NAMES = { "head-top": "頭の上", eyes: "目", "hip-left": "左の腰", "hip-right": "右の腰", back: "背中" };
        const used = new Set(C.wearables().filter(x => (C.activeWork()?.wear ?? []).includes(x.id) && x.attach).map(x => x.attach));
        for (const point of used) for (const [i, axis] of [[1, "上下"], [2, "前後"]]) body.append(slider(`${POINT_NAMES[point]}の小物（${axis}）`, Math.round((s.points[point]?.[i] ?? 0) * 100), -5, 5, 0.5, "cm",
            v => { const pts = JSON.parse(JSON.stringify(s.points)); pts[point] ??= [0, 0, 0]; pts[point][i] = v / 100; C.setFit({ points: pts }); }));
        // Faces: what the conversation asks for, made of this character's expressions.
        const faces = el("div", "binding-rows");
        const expr = f.expressions.filter(e => !/^(blink|look|aa|ih|ou|ee|oh|neutral)/i.test(e));
        for (const face of window.KeiFit.FACES.slice(1)) {
            const recipe = f.resolved.faces[face];
            const label = recipe ? recipe.map(([n, w]) => w === 1 ? n : `${n} ${Math.round(w * 100)}%`).join("＋") : "（合う表情がない）";
            const options = [{ id: "", label: `自動：${label}` }, { id: "-", label: "使わない" }, ...expr.map(e => ({ id: e, label: e }))];
            const own = s.faces[face];
            const current = own === undefined ? "" : own === null ? "-" : own.length === 1 && own[0][1] === 1 ? own[0][0] : "";
            const sel = select(options, current, `${window.KeiFit.FACE_NAMES[face]}の表情`, v => { C.setFit({ faces: { [face]: v === "" ? undefined : v === "-" ? null : [[v, 1]] } }); });
            const tryIt = button("試す", () => C.tryFace(face));
            const r = el("div", "binding-row fit-face"); r.append(el("span", null, window.KeiFit.FACE_NAMES[face]), sel, tryIt);
            faces.append(r);
        }
        // Wearing and trying.
        const wear = el("div", "work-perfs"), worn = new Set(C.activeWork()?.wear ?? []);
        const items = C.wearables();
        wear.append(...(items.length ? items.map(x => { const l = el("label"), c = el("input"); c.type = "checkbox"; c.checked = worn.has(x.id);
            c.addEventListener("change", () => { c.checked ? worn.add(x.id) : worn.delete(x.id); C.setWear([...worn]); });
            l.append(c, ` ${x.title}（${x.author || x.package}・${{ "head-top": "頭の上", eyes: "目", "hip-left": "左の腰", "hip-right": "右の腰", back: "背中" }[x.attach] ?? x.bone}）`); return l; }) : [el("div", "popover-note", "身に着ける物のパーツがありません。")]));
        const motions = C.motionsInstalled(), pick = select(motions.map(m => ({ id: m.id, label: `${m.title}（${m.author || m.package}）` })), motions[0]?.id, "試すモーション", () => {});
        const tryMotion = el("div", "switch-styles"); tryMotion.append(pick, button("このキャラクターで試す", async () => { if (!await C.tryMotion(pick.value)) note.textContent = "試せませんでした。"; }));
        fitBox.replaceChildren(head, body, el("div", "popover-note", "表情（会話が使う表情を、このキャラクターの表情で作る）"), faces,
            el("div", "popover-note", "身に着ける（この作品で）"), wear, el("div", "popover-note", "モーション・ポーズを試す（数秒後に演出に戻ります）"), tryMotion,
            el("div", "switch-styles", button("合わせ込みを最初に戻す", () => C.resetFit())));
    }

    // Composing: a scene and a character, then every installed performance that fits is offered.
    function openComposer() {
        const scenes = C.packages().filter(p => !p.broken).flatMap(p => (p.scenes ?? []).map(s => ({ id: s.id, label: `${s.title}（${p.author || p.id}）` })));
        if (!scenes.length) { note.textContent = "部屋のパーツがありません。先に「パーツを追加…」で部屋を入れてください。"; return; }
        draft = { title: "", scene: scenes[0].id, character: "kei", chosen: null };
        composer.hidden = false;
        renderComposer();
    }
    function renderComposer() {
        const pk = C.packages().filter(p => !p.broken);
        const scenes = pk.flatMap(p => (p.scenes ?? []).map(s => ({ id: s.id, label: `${s.title}（${p.author || p.id}）` })));
        const characters = [{ id: "kei", label: "ケイ（公式）" }, ...pk.flatMap(p => (p.characters ?? []).map(c => ({ id: c.id, label: `${c.title}（${p.author || p.id}）` })))];
        const list = C.candidates(draft.scene, draft.character);
        draft.chosen ??= new Set(list.filter(p => p.ok).map(p => p.id));
        const title = el("input"); title.value = draft.title; title.placeholder = "作品の名前"; title.setAttribute("aria-label", "作品の名前"); title.addEventListener("input", () => { draft.title = title.value; });
        const perfs = el("div", "work-perfs");
        perfs.append(...list.map(p => {
            const l = el("label", p.ok ? "" : "is-off"), c = el("input"); c.type = "checkbox"; c.checked = p.ok && draft.chosen.has(p.id); c.disabled = !p.ok;
            c.addEventListener("change", () => { c.checked ? draft.chosen.add(p.id) : draft.chosen.delete(p.id); });
            l.append(c, ` ${p.title}`, el("span", "popover-note", p.ok ? (p.notes.join("、") ? "　△ " + p.notes.join("、") : "") : "　✗ " + p.reasons.join("、")));
            return l;
        }));
        composer.replaceChildren(el("div", "popover-kicker", "新しい作品"), row("名前", title),
            row("部屋", select(scenes, draft.scene, "部屋", v => { draft.scene = v; draft.chosen = null; renderComposer(); })),
            row("キャラクター", select(characters, draft.character, "キャラクター", v => { draft.character = v; draft.chosen = null; renderComposer(); })),
            el("div", "popover-note", "使う演出（ほかの作者のものでも、この部屋とキャラクターに合えば選べます）"), perfs,
            el("div", "switch-styles", button("この組み合わせで作る", async () => { const w = await C.create({ title: draft.title, scene: draft.scene, character: draft.character }); if (draft.chosen) await C.update(w.id, { performances: w.performances.filter(id => draft.chosen.has(id)) }); draft = null; composer.hidden = true; render(); }),
                button("やめる", () => { draft = null; composer.hidden = true; })));
    }
    C.onChange(render);
    B?.onActions?.(render);
    render();
})();
