"use strict";
// Kei Model (docs/sdk/STUDIO.md): a character in the fitting room (kei.studio-stage) on Kei's Universal Renderer.
// Left: characters. Middle: her, standing, sitting or holding something; drag to turn around her, wheel to come closer.
// Right: what fits and what is missing, the body fit, faces and things to wear. The fit is the same file Kei uses
// (fits.json), saved as it changes; files the user opens become parts of their own package (main/workshop.js).
window.KeiStudioModel = async function ({ $, btn, toast, view, center, end, pick }) {
    const kei = window.kei, F = window.KeiFit;
    const STAGE = "kei.studio-stage", ROOM = "kei.studio-stage/fitting-room", OFFICIAL = "kei.official-office", KEI = "kei";
    const rail = $("aside", "rail"), wrap = $("section", "stage-wrap"), panel = $("aside", "panel");
    view.replaceChildren($("div", "render", rail, wrap, panel));
    view.firstChild.style.height = "100%";
    const canvas = $("canvas"); canvas.id = "kei-generic-stage"; canvas.setAttribute("aria-label", "キャラクター");
    const loading = $("div", "loading", "読み込んでいます…"), tools = $("div", "stage-tools");
    const handleLayer = $("div", "pose-handles");
    handleLayer.hidden = true;
    // Things worn and held, moved by hand: the parts they can go to while dragging, a card for the one chosen, and a
    // line that says what the mouse does here and now.
    const targetLayer = $("div", "attach-targets"), itemCard = $("div", "item-card"), hint = $("div", "stage-hint");
    targetLayer.hidden = true; itemCard.hidden = true;
    wrap.append(canvas, handleLayer, targetLayer, tools, itemCard, hint, loading);
    const importMenu = $("details", "menu menu-bar", $("summary", "btn", "読み込む"));
    const items = $("div", "menu-items",
        btn("キャラクター（VRM）…", () => importPart("characters"), ""), btn("モーション（VRMA）…", () => importPart("motions"), ""),
        btn("身に着ける物（GLB）…", () => importPart("wearables"), ""), btn("持つ物（GLB）…", () => importPart("props"), ""),
        btn("動画からモーションを作る…", () => { importMenu.open = false; openMocap(); }, ""));
    importMenu.append(items);
    end.replaceChildren(importMenu, btn("Kei で確認", () => showInKei(), "btn primary"));

    let packages = [], fits = {}, stage = null, current = KEI, info = null, pose = "stand", heldProp = `${OFFICIAL}/book`, view3 = "full", worn = new Set(), workshop = null;
    let focusFace = null, sharing = false, moreOpen = false, sliding = false, mocapSheet = null;
    const defined = { motions: new Set(), props: new Set(), wearables: new Set() };
    const live = () => packages.filter(p => !p.broken);
    const pkgOf = ref => live().find(p => ref?.startsWith(p.id + "/"));
    const find = (kind, ref) => pkgOf(ref)?.[kind]?.find(x => x.id === ref) ?? null;
    const bytes = v => { const u8 = v instanceof Uint8Array ? v : new Uint8Array(v?.data ?? v); return u8.slice().buffer; };
    async function read(ref, kind) {
        const item = find(kind, ref), p = pkgOf(ref);
        if (!item) throw Object.assign(new Error(`${ref} がありません`), { code: "content_missing" });
        const r = await kei.content.read(p.id, item.file);
        if (!r?.ok) throw Object.assign(new Error(r?.error?.message || r?.error?.code), { code: r?.error?.code });
        return { item, data: bytes(r.value) };
    }

    async function refresh(list) {
        const r = list ? { ok: true, value: list } : await kei.content.list();
        packages = r?.ok ? r.value.items ?? [] : [];
        workshop = (await kei.studio.workshop?.())?.value ?? null;
    }

    // ---------------------------------------------------------------- characters
    const characters = () => [{ id: KEI, title: "ケイ", author: "公式" }, ...live().flatMap(p => (p.characters ?? []).map(c => ({ ...c, author: p.id === "me.workshop" ? "自分のパーツ" : p.author || p.title, own: p.id === "me.workshop" })))];
    async function choose(ref) {
        current = ref;
        loading.textContent = "読み込んでいます…";
        loading.classList.remove("is-gone");
        renderRail();
        try {
            const data = ref === KEI ? bytes((await kei.characterAssets.read("vrm")).value) : (await read(ref, "characters")).data;
            if (current !== ref) return;
            info = await stage.setCharacter(data);
            defined.wearables.clear();
            worn = new Set([...worn].filter(id => find("wearables", id)));
            applyFit();
            await wearNow();
            await strike(pose);
            loading.classList.add("is-gone");
        } catch (error) {
            info = null;
            loading.textContent = `読み込めませんでした（${error.code === "character_not_vrm" ? "VRM ではありません" : error.message}）`;
        }
        center.textContent = characters().find(c => c.id === ref)?.title ?? "";
        renderTools();
        renderPanel();
    }

    // ---------------------------------------------------------------- pose: the fitting room's performances
    const POSES = [["stand", "立つ"], ["sit", "座る"], ["hold", "持つ"]];
    async function ensureMotion(ref) {
        if (defined.motions.has(ref)) return true;
        const m = await read(ref, "motions");
        await stage.defineMotion(ref, m.data, { loop: m.item.loop });
        defined.motions.add(ref);
        return true;
    }
    async function strike(name) {
        pose = name;
        const perf = find("performances", `${STAGE}/${name}`);
        if (!perf) return;
        const motion = typeof perf.motion === "string" ? { loop: perf.motion } : perf.motion ?? {};
        for (const ref of Object.values(motion)) await ensureMotion(ref);
        const hold = name === "hold" ? [{ ...(perf.hold?.[0] ?? { hand: "left", offset: [0, 0, 0], rotation: [0, 0, 0] }), prop: heldProp }] : [];
        for (const h of hold) if (!defined.props.has(h.prop)) { await stage.defineProp(h.prop, (await read(h.prop, "props")).data); defined.props.add(h.prop); }
        stage.perform({ anchor: perf.anchor, camera: "auto", motion, hold, wear: [] });
        renderTools();
    }

    // ---------------------------------------------------------------- camera: around her, closer with the wheel
    const orbit = { yaw: 0.35, pitch: 0.08, zoom: 1 };
    function follow() {
        requestAnimationFrame(follow);
        drawHandles();
        const vrm = stage?.vrm?.();
        if (!vrm) return;
        const T = stage.three, cam = stage.camera;
        const head = vrm.humanoid?.getNormalizedBoneNode("head")?.getWorldPosition(new T.Vector3()), root = vrm.scene.getWorldPosition(new T.Vector3());
        if (!head) return;
        const height = Math.max(0.5, head.y - root.y + 0.12);
        const target = view3 === "face" ? head.clone().add(new T.Vector3(0, 0.02, 0)) : root.clone().add(new T.Vector3(0, height * 0.55, 0));
        const distance = (view3 === "face" ? 0.75 : Math.max(1.6, height * 2.1)) * orbit.zoom;
        const yaw = vrm.scene.rotation.y + orbit.yaw - (info?.version === "0" ? Math.PI : 0);
        const dir = new T.Vector3(Math.sin(yaw) * Math.cos(orbit.pitch), Math.sin(orbit.pitch), Math.cos(yaw) * Math.cos(orbit.pitch));
        cam.position.copy(target).addScaledVector(dir, distance);
        cam.lookAt(target);
        cam.fov = view3 === "face" ? 30 : 35;
        cam.updateProjectionMatrix();
    }
    function bindOrbit() {
        let drag = null;
        canvas.addEventListener("pointerdown", e => {
            canvas.setPointerCapture?.(e.pointerId);
            // A worn or held thing under the mouse is taken; anywhere else turns the view around her.
            const hit = e.button === 0 ? stage?.attachedPick?.(e.clientX, e.clientY) : null;
            if (hit) { selectItem(hit.kind, hit.id); itemDrag = { kind: hit.kind, id: hit.id, x: e.clientX, y: e.clientY, moved: false, last: null }; canvas.style.cursor = "grabbing"; return; }
            drag = { x: e.clientX, y: e.clientY, yaw: orbit.yaw, pitch: orbit.pitch, moved: false };
        });
        canvas.addEventListener("pointermove", e => {
            if (itemDrag) {
                if (!itemDrag.moved && Math.abs(e.clientX - itemDrag.x) + Math.abs(e.clientY - itemDrag.y) < 4) return;
                itemDrag.moved = true;
                const r = stage.attachedDrag(itemDrag.kind, itemDrag.id, e.clientX, e.clientY, { snap: !e.altKey });
                if (r) { itemDrag.last = r; if (r.changed) { itemDrag.switched = r.target; renderCard(); } }
                drawTargets();
                return;
            }
            if (drag) {
                if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3) drag.moved = true;
                orbit.yaw = drag.yaw - (e.clientX - drag.x) * 0.008; orbit.pitch = Math.min(1.45, Math.max(-1.2, drag.pitch + (e.clientY - drag.y) * 0.005));
                return;
            }
            // Hovering: a hand over what can be taken.
            const over = stage?.attachedPick?.(e.clientX, e.clientY);
            canvas.style.cursor = over ? "grab" : "";
            setHint(over ? `「${itemName(over.kind, over.id)}」：ドラッグで動かす・クリックで調整` : null);
        });
        canvas.addEventListener("pointerup", () => {
            if (itemDrag) {
                const d = itemDrag; itemDrag = null; canvas.style.cursor = "grab";
                if (d.moved && d.last) { saveItem(d.kind, d.id, d.last.own); if (d.switched) toast(`「${itemName(d.kind, d.id)}」を${TARGET_NAMES[d.switched] ?? d.switched}に付け替えました。`); }
                drawTargets(); renderCard();
                return;
            }
            if (drag && !drag.moved && selected) selectItem(null);   // a click on nothing lets go of the chosen thing
            drag = null;
        });
        canvas.addEventListener("wheel", e => { e.preventDefault(); orbit.zoom = Math.min(2.2, Math.max(0.45, orbit.zoom * (e.deltaY > 0 ? 1.08 : 0.93))); }, { passive: false });
        canvas.addEventListener("dblclick", () => { orbit.yaw = 0.35; orbit.pitch = 0.08; orbit.zoom = 1; });
    }

    // ---------------------------------------------------------------- the fit (fits.json, shared with Kei)
    let saveTimer = null, fitsVersion;
    // Saved with the version this window had, so a fit changed in Kei meanwhile (another character's) is kept.
    async function saveFits() {
        const r = await kei.content.user.set("fits", fits, fitsVersion);
        if (Number.isInteger(r?.version)) fitsVersion = r.version;
        if (r?.value) { fits = r.value; applyFit(); }
    }
    function applyFit() { if (stage && info) stage.setFit(F.resolve(fits[current], stage.expressions())); }
    function setFit(patch) {
        const before = F.clean(fits[current]);
        fits = { ...fits, [current]: F.clean({ ...before, ...patch, faces: { ...before.faces, ...(patch.faces ?? {}) } }) };
        applyFit();
        clearTimeout(saveTimer);
        saveTimer = setTimeout(saveFits, 300);
    }
    function resetFit() { const next = { ...fits }; delete next[current]; fits = next; applyFit(); void saveFits(); renderPanel(); toast("合わせ込みを最初に戻しました。"); }

    // ---------------------------------------------------------------- wearing (a try-on here; a work's wear is chosen in Kei)
    async function wearNow() {
        for (const id of worn) if (!defined.wearables.has(id)) { const w = await read(id, "wearables"); await stage.defineWearable(id, w.data, w.item); defined.wearables.add(id); }
        stage.wear([...worn]);
    }

    // ---------------------------------------------------------------- what fits, what is missing
    function diagnose() {
        const out = [];
        if (!info) return out;
        const vrm = stage.vrm(), has = b => Boolean(vrm?.humanoid?.getNormalizedBoneNode(b));
        out.push(info.version === "0" ? ["note", "VRM 0.x：表示と固定モーションは使えます。会話中の動き（HAST-SEC）は VRM 1.0 が必要です。"] : ["ok", "VRM 1.0"]);
        if (!has("leftEye") || !has("rightEye")) out.push(["note", "目の骨がありません。眼鏡の位置は頭の形から推します。"]);
        if (!has("chest")) out.push(["note", "胸の骨がありません。背中の物の位置は推します。"]);
        if (!has("leftIndexProximal") && !has("rightIndexProximal")) out.push(["note", "指の骨がありません。物を持つ手は開いたままです。"]);
        const expressions = stage.expressions();
        const resolved = F.resolve(fits[current], expressions).faces ?? {};
        const missing = F.FACES.slice(1).filter(f => !resolved[f]);
        out.push(missing.length ? ["note", `合う表情がない顔：${missing.map(f => F.FACE_NAMES[f]).join("・")}（「表情」で選べます）`] : ["ok", `会話の表情 ${F.FACES.length - 1} 種類すべてに合う表情があります`]);
        if (!expressions.some(e => /^(aa|a)$/i.test(e))) out.push(["note", "口の形（aa）がありません。話すときに口が動きません。"]);
        if (!expressions.some(e => /^blink$/i.test(e))) out.push(["note", "まばたき（blink）がありません。"]);
        const meta = vrm?.meta ?? {};
        const author = [].concat(meta.authors ?? meta.author ?? []).filter(Boolean).join("、");
        const share = info.version === "0" ? /^(CC0|CC_BY)/.test(meta.licenseName ?? "") : meta.allowRedistribution === true;
        if (current !== KEI) out.push([share ? "ok" : "note", `${author ? `作者：${author}。` : ""}${share ? "再配布できるモデルです。" : "再配布はモデルのライセンスで確かめてください（作品ファイルには入りません）。"}`]);
        return out;
    }

    // ---------------------------------------------------------------- screens
    function renderRail() {
        const list = characters();
        rail.replaceChildren($("h2", null, "キャラクター"), ...list.map(c => {
            const b = btn("", () => choose(c.id), "work" + (c.id === current ? " is-on" : ""));
            b.append($("div", "thumb", c.title.slice(0, 1)), $("span", null, c.title), $("span", "in-kei sub", c.author ?? ""));
            return b;
        }), $("div", "more", btn("＋ VRM を読み込む…", () => importPart("characters"), "btn quiet"),
            list.length === 1 ? btn("見本のキャラクターを入れる", () => addSamples(), "btn quiet") : null));
    }
    function renderTools() {
        queueMicrotask(renderCard);
        const seg = $("div", "segmented", ...POSES.map(([id, label]) => btn(label, () => strike(id).catch(error => toast(`できませんでした（${error.message}）`)), pose === id ? "is-on" : "")));
        seg.setAttribute("aria-label", "姿勢");
        const props = [{ id: `${OFFICIAL}/book`, title: "本（公式）" }, ...live().filter(p => p.id !== OFFICIAL).flatMap(p => (p.props ?? []).map(x => ({ id: x.id, title: x.title })))];
        const held = $("select", "glass"); held.setAttribute("aria-label", "持つ物");
        for (const p of props) held.add(new Option(p.title, p.id));
        held.value = heldProp;
        held.addEventListener("change", () => { heldProp = held.value; strike("hold").catch(error => toast(`持てませんでした（${error.message}）`)); });
        const cams = $("div", "segmented", btn("全身", () => { view3 = "full"; renderTools(); }, view3 === "full" ? "is-on" : ""), btn("顔", () => { view3 = "face"; renderTools(); }, view3 === "face" ? "is-on" : ""));
        cams.setAttribute("aria-label", "カメラ");
        const motions = live().flatMap(p => (p.motions ?? []).map(m => ({ id: m.id, title: m.title, by: p.id === "me.workshop" ? "自分" : p.id === OFFICIAL ? "公式" : p.author || p.title })));
        const pick = $("select", "glass"); pick.setAttribute("aria-label", "試すモーション");
        for (const m of motions) pick.add(new Option(`${m.title}（${m.by}）`, m.id));
        pick.value = tools.dataset.motion && motions.some(m => m.id === tools.dataset.motion) ? tools.dataset.motion : motions[0]?.id ?? "";
        pick.addEventListener("change", () => { tools.dataset.motion = pick.value; renderTools(); });
        // One's own motion: whether it loops (a motion from a video plays once at first).
        const own = live().find(p => p.id === "me.workshop")?.motions?.find(m => m.id === pick.value);
        const loop = own ? $("label", "glass loop", (() => { const c = $("input"); c.type = "checkbox"; c.checked = own.loop !== false; c.setAttribute("aria-label", "繰り返す");
            c.addEventListener("change", async () => { await kei.studio.updatePart(own.id, { loop: c.checked }); defined.motions.delete(own.id); await refresh(); toast(c.checked ? "繰り返すモーションにしました。" : "一度だけ動くモーションにしました。"); }); return c; })(), " 繰り返す") : null;
        const play = btn("▶ 試す", async () => { try { await ensureMotion(pick.value); if (!stage.tryMotion(pick.value)) toast("このモーションは再生できませんでした。"); } catch (error) { toast(`読み込めませんでした（${error.message}）`); } }, "glass");
        const poseButton = btn(posing ? "ポーズを終える" : "ポーズ・動き", () => (posing ? endPosing() : startPosing()), "glass" + (posing ? " is-on" : ""));
        if (posing) { tools.replaceChildren($("div", "stage-right", poseButton), $("div", "stage-right", cams)); return; }
        tools.replaceChildren($("div", "stage-right", seg, pose === "hold" ? held : null, poseButton), $("div", "stage-right", cams, motions.length ? pick : null, loop, motions.length ? play : null));
    }
    function field(label, value, min, max, step, change, unit = "") {
        const id = "m" + Math.random().toString(36).slice(2, 8);
        const input = $("input"); input.type = "range"; input.id = id; input.min = min; input.max = max; input.step = step; input.value = value;
        const out = $("output", null, `${value}${unit}`);
        input.addEventListener("pointerdown", () => { sliding = true; });
        input.addEventListener("pointerup", () => { sliding = false; });
        input.addEventListener("input", () => { out.textContent = `${input.value}${unit}`; change(Number(input.value)); });
        const l = $("label", null, label); l.htmlFor = id;
        return $("div", "field", l, out, input);
    }
    const POINT_NAMES = { "head-top": "頭の上", eyes: "目", "hip-left": "左の腰", "hip-right": "右の腰", back: "背中" };
    const TARGET_NAMES = { ...POINT_NAMES, head: "頭", neck: "首", upperChest: "胸の上", chest: "胸", spine: "おなか", hips: "腰", leftShoulder: "左肩", rightShoulder: "右肩",
        leftUpperArm: "左の二の腕", rightUpperArm: "右の二の腕", leftLowerArm: "左の前腕", rightLowerArm: "右の前腕", leftHand: "左手", rightHand: "右手",
        leftUpperLeg: "左の太もも", rightUpperLeg: "右の太もも", leftLowerLeg: "左のすね", rightLowerLeg: "右のすね", leftFoot: "左足", rightFoot: "右足" };

    // ---------------------------------------------------------------- things worn and held, by hand
    // Kept in this character's fit (fit.wear / fit.held), so Kei shows them the same way.
    let selected = null, itemDrag = null, hintText = null;
    const itemName = (kind, id) => find(kind === "hold" ? "props" : "wearables", id)?.title ?? id.split("/").pop();
    const ownOf = (kind, id) => F.clean(fits[current])[kind === "hold" ? "held" : "wear"][id] ?? null;
    function saveItem(kind, id, own) {
        const key = kind === "hold" ? "held" : "wear", all = { ...F.clean(fits[current])[key] };
        if (own) all[id] = own; else delete all[id];
        setFit({ [key]: all });
    }
    function selectItem(kind, id) {
        selected = kind && id ? { kind, id } : null;
        stage?.attachedSelect?.(selected?.kind ?? null, selected?.id ?? null);
        renderCard();
    }
    function setHint(text) { hintText = text; showHint(); }
    function showHint() {
        hint.textContent = hintText ?? (posing ? "点をドラッグして手足を動かす・小さな点を選んで関節を回す" :
            selected ? "選んだ物をドラッグで動かす・体の別の場所の近くで離すと付け替え（Alt で付け替えない）・何もない所をクリックで終わる" :
            stage?.attached?.().length ? "ドラッグで回る・ホイールで寄る・小物をつかんで動かせます・ダブルクリックで最初の向き" : "ドラッグで回る・ホイールで寄る・ダブルクリックで最初の向き");
    }
    // While dragging: every part it can go to, the one it follows now marked.
    function drawTargets() {
        if (!itemDrag?.moved || !stage) { targetLayer.hidden = true; return; }
        const now = stage.attached().find(a => a.kind === itemDrag.kind && a.id === itemDrag.id)?.target;
        const list = stage.attachedTargets(itemDrag.kind).filter(t => t.visible);
        targetLayer.hidden = false;
        targetLayer.replaceChildren(...list.map(t => {
            const dot = $("div", "attach-dot" + (t.name === now ? " is-on" : ""), $("span", null, TARGET_NAMES[t.name] ?? t.name));
            dot.style.left = `${t.x}px`; dot.style.top = `${t.y}px`;
            return dot;
        }));
    }
    // The card for the chosen thing: where it is, which way it faces, how big; put back.
    function renderCard() {
        showHint();
        const a = selected && stage?.attached?.().find(x => x.kind === selected.kind && x.id === selected.id);
        if (!a) { itemCard.hidden = true; itemCard.replaceChildren(); if (selected && !itemDrag) selected = null; return; }
        if (itemDrag?.moved) return;
        const { kind, id } = selected, own = ownOf(kind, id) ?? { offset: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
        const put = patch => saveItem(kind, id, { ...own, ...patch });
        const where = $("select"); where.setAttribute("aria-label", "付ける場所");
        const options = kind === "hold" ? ["leftHand", "rightHand"] : [...Object.keys(POINT_NAMES), ...Object.keys(TARGET_NAMES).filter(k => !POINT_NAMES[k])];
        for (const k of options) where.add(new Option(TARGET_NAMES[k], k));
        where.value = a.target;
        where.addEventListener("change", () => { put(kind === "hold" ? { hand: where.value === "rightHand" ? "right" : "left", offset: [0, 0, 0] } : { attach: where.value, offset: [0, 0, 0] }); renderCard(); });
        const turn = (i, label) => {
            const input = $("input"); Object.assign(input, { type: "range", min: -180, max: 180, step: 5 }); input.value = Math.round(own.rotation?.[i] ?? 0); input.setAttribute("aria-label", label);
            const out = $("output", null, `${input.value}°`);
            input.addEventListener("input", () => { out.textContent = `${input.value}°`; const r = [...(own.rotation ?? [0, 0, 0])]; r[i] = Number(input.value); own.rotation = r; put({ rotation: r }); });
            return $("label", "card-field", $("span", null, label), input, out);
        };
        const size = $("input"); Object.assign(size, { type: "range", min: 0.2, max: 3, step: 0.05 }); size.value = own.scale ?? 1; size.setAttribute("aria-label", "大きさ");
        const sizeOut = $("output", null, `${Number(size.value).toFixed(2)} 倍`);
        size.addEventListener("input", () => { sizeOut.textContent = `${Number(size.value).toFixed(2)} 倍`; own.scale = Number(size.value); put({ scale: own.scale }); });
        const moved = own.offset?.some(v => v !== 0), changed = Boolean(ownOf(kind, id));
        itemCard.hidden = false;
        itemCard.replaceChildren(
            $("div", "card-head", $("b", null, itemName(kind, id)), $("small", null, kind === "hold" ? "持つ物" : "身に着ける物"), btn("×", () => selectItem(null), "icon-btn")),
            $("label", "card-field", $("span", null, kind === "hold" ? "持つ手" : "付ける場所"), where),
            turn(0, "前後に傾ける"), turn(1, "回す"), turn(2, "横に傾ける"),
            kind === "wear" ? $("label", "card-field", $("span", null, "大きさ"), size, sizeOut) : "",
            $("p", "card-note", "絵の中でドラッグすると動きます。体の別の場所の近くで離すと、そこに付け替えます。"),
            $("div", "card-actions",
                btn("位置を戻す", () => { put({ offset: [0, 0, 0] }); renderCard(); }, "btn quiet" + (moved ? "" : " is-hidden")),
                btn("最初に戻す", () => { saveItem(kind, id, null); renderCard(); toast("この物の調整を最初に戻しました。"); }, "btn quiet" + (changed ? "" : " is-hidden")),
                kind === "wear" ? btn("外す", async () => { worn.delete(id); selectItem(null); await wearNow(); renderPanel(); }, "btn quiet") : null));
    }
    // The panel is drawn again often (a change in Kei, a slider let go): what the user opened and how far they
    // scrolled stay as they were.
    const opened = new Map();
    panel.addEventListener("toggle", e => { const k = e.target?.dataset?.keep; if (k) opened.set(k, e.target.open); }, true);
    function showPanel(...nodes) {
        const top = panel.scrollTop;
        panel.replaceChildren(...nodes);
        for (const d of panel.querySelectorAll("details[data-keep]")) if (opened.has(d.dataset.keep)) d.open = opened.get(d.dataset.keep);
        panel.scrollTop = top;
    }
    function renderPanel() {
        if (sliding) return;
        if (posing && info) return posePanel();
        if (!info) { showPanel($("div", "panel-body", $("p", "note", "キャラクターを選ぶと、ここで合わせ込みと確認ができます。"))); return; }
        const s = F.clean(fits[current]), me = characters().find(c => c.id === current);
        const menu = $("details", "menu", $("summary", null, "…"));
        menu.querySelector("summary").setAttribute("aria-label", "そのほかの操作");
        menu.append($("div", "menu-items",
            btn("自分のパーツを zip で書き出す…", () => { menu.open = false; sharing = true; renderPanel(); }, ""),
            btn("作業フォルダを開く", () => kei.studio.openFolder(), ""),
            me?.own ? btn("Blender で開く（保存すると反映）", async () => { menu.open = false; const r = await kei.studio.blenderOpen(current); toast(r?.ok ? "Blender を開いています。Blender で保存するたびに、ここにすぐ反映されます（VRM Add-on が要ります）。" : `開けませんでした（${r?.error?.message || r?.error?.code}）`); }, "") : null,
            me?.own ? btn("このキャラクターを自分のパーツから外す", async () => { menu.open = false; if (!confirm(`${me.title} を自分のパーツから外しますか？（ファイルも消えます）`)) return; await kei.studio.removePart(current); await choose(KEI); }, "") : null,
            btn("使い方", () => kei.studio.help("model"), "")));
        const checks = $("ul", "checks", ...diagnose().map(([kind, text]) => $("li", "is-" + kind, text)));
        const body = $("div", "panel-body",
            $("div", "panel-head", $("h2", null, "確認"), menu), checks,
            $("h2", null, "体に合わせる"),
            field("腕の開き", s.armSpread, -20, 35, 1, v => setFit({ armSpread: v }), "°"),
            field("座る高さ", Math.round(s.seatOffset * 100), -20, 20, 1, v => setFit({ seatOffset: v / 100 }), "cm"),
            field("身に着ける物の大きさ", s.accessoryScale, 0.5, 2, 0.05, v => setFit({ accessoryScale: v }), "倍"));
        const more = $("details", "more-settings", $("summary", null, "詳しい設定（手の持ち位置・小物の位置）"));
        more.open = moreOpen;
        more.addEventListener("toggle", () => { moreOpen = more.open; });
        const setHand = (side, i, v) => { const h = JSON.parse(JSON.stringify(s.hands)); h[side].offset[i] = v; setFit({ hands: h }); };
        for (const [side, name] of [["left", "左手"], ["right", "右手"]]) for (const [i, axis] of [[0, "左右"], [1, "上下"], [2, "前後"]])
            more.append(field(`${name}（${axis}）`, Math.round(s.hands[side].offset[i] * 100), -10, 10, 1, v => setHand(side, i, v / 100), "cm"));
        // The VRM's own hair and cloth physics, and its MToon look, for this character (Kei shows the same).
        const sp = s.spring, lk = s.look;
        more.append($("b", null, "揺れと見た目"),
            field("揺れの硬さ", sp.stiffness, 0.2, 3, 0.1, v => setFit({ spring: { ...sp, stiffness: v } }), "倍"),
            field("揺れの重さ", sp.gravity, 0, 3, 0.1, v => setFit({ spring: { ...sp, gravity: v } }), "倍"),
            field("空気の抵抗", sp.drag, 0.2, 3, 0.1, v => setFit({ spring: { ...sp, drag: v } }), "倍"),
            field("影の境目", lk.shade, -1, 1, 0.05, v => setFit({ look: { ...lk, shade: v } })),
            field("輪郭の太さ", lk.outline, 0, 3, 0.1, v => setFit({ look: { ...lk, outline: v } }), "倍"),
            field("縁の光", lk.rim, 0, 2, 0.1, v => setFit({ look: { ...lk, rim: v } }), "倍"));
        for (const point of new Set([...worn].map(id => find("wearables", id)?.attach).filter(Boolean))) for (const [i, axis] of [[1, "上下"], [2, "前後"]])
            more.append(field(`${POINT_NAMES[point]}の小物（${axis}）`, Math.round((s.points[point]?.[i] ?? 0) * 100), -5, 5, 0.5, v => { const pts = JSON.parse(JSON.stringify(s.points)); pts[point] ??= [0, 0, 0]; pts[point][i] = v / 100; setFit({ points: pts }); }, "cm"));
        body.append(more, $("h2", null, "表情"), faces(s), $("h2", null, "身に着ける（試着）"), wearList());
        if (sharing) body.append(sharePanel());
        if (mocapSheet) body.prepend(mocapPanel());
        const foot = $("div", "panel-foot", $("div", "state", "合わせ込みは自動で保存され、Kei でも同じになります。"), $("div", "actions", btn("最初に戻す", () => resetFit(), "btn quiet")));
        showPanel(body, foot);
    }
    function faces(s) {
        const box = $("div", "faces");
        const expressions = stage.expressions(), resolved = F.resolve(fits[current], expressions).faces ?? {};
        const chips = $("div", "chips", ...F.FACES.map(face => {
            const b = btn(F.FACE_NAMES[face], () => { focusFace = face; stage.face(face); renderPanel(); }, "chip" + (focusFace === face ? " is-on" : "") + (face !== "neutral" && !resolved[face] ? " is-missing" : ""));
            return b;
        }));
        box.append(chips);
        if (focusFace && focusFace !== "neutral") {
            const own = s.faces[focusFace], recipe = resolved[focusFace];
            const label = recipe ? recipe.map(([n, w]) => (w === 1 ? n : `${n} ${Math.round(w * 100)}%`)).join("＋") : "合う表情がない";
            const sel = $("select"); sel.setAttribute("aria-label", `${F.FACE_NAMES[focusFace]}の表情`);
            for (const [id, t] of [["", `自動：${label}`], ["-", "使わない"], ...expressions.filter(e => !/^(blink|look|aa|ih|ou|ee|oh|neutral)/i.test(e)).map(e => [e, s.expressions?.[e] ? `${s.expressions[e].label}（自分の表情）` : e])]) sel.add(new Option(t, id));
            sel.value = own === undefined ? "" : own === null ? "-" : own.length === 1 && own[0][1] === 1 ? own[0][0] : "";
            sel.addEventListener("change", () => { setFit({ faces: { [focusFace]: sel.value === "" ? undefined : sel.value === "-" ? null : [[sel.value, 1]] } }); stage.face(focusFace); renderPanel(); });
            box.append($("div", "row", $("span", null, `${F.FACE_NAMES[focusFace]}に使う表情`), sel));
        }
        box.append(ownFaces(s));
        return box;
    }
    // ---- one's own expressions: shape keys and existing expressions mixed under a new name (kept in the fit, so Kei
    // has them too; faces, performances, poses and motions can use them)
    let exprEdit = null, exprFilter = "";
    function ownFaces(s) {
        const own = s.expressions ?? {};
        const save = (name, recipe) => { setFit({ expressions: { ...own, [name]: recipe } }); setTimeout(() => stage.face(name), 50); };
        const chips = $("div", "chips", ...Object.entries(own).map(([name, e]) => btn(e.label || name, () => { exprEdit = { name, label: e.label || name, morphs: new Map(e.morphs), from: new Map(e.from) }; stage.face(name); renderPanel(); }, "chip" + (exprEdit?.name === name ? " is-on" : ""))),
            btn("＋ 自分の表情を作る", () => { let n = 1; while (own[`own${n}`]) n++; exprEdit = { name: `own${n}`, label: `表情${n}`, morphs: new Map(), from: new Map() }; renderPanel(); }, "chip"));
        const wrap = $("div", "own-faces", $("div", "row", $("b", null, "自分の表情")), chips);
        if (!exprEdit) return wrap;
        const e = exprEdit, recipe = () => ({ label: e.label, morphs: [...e.morphs].filter(([, w]) => w > 0), from: [...e.from].filter(([, w]) => w > 0) });
        const label = $("input"); label.type = "text"; label.value = e.label; label.setAttribute("aria-label", "表情の名前");
        label.addEventListener("change", () => { e.label = label.value.trim().slice(0, 20) || e.name; save(e.name, recipe()); renderPanel(); });
        const search = $("input"); search.type = "search"; search.value = exprFilter; search.placeholder = "形をさがす（例：mouth, eye, smile）"; search.setAttribute("aria-label", "形をさがす");
        search.addEventListener("input", () => { exprFilter = search.value; renderPanel(); panel.querySelector("input[aria-label='形をさがす']")?.focus(); });
        const morphs = stage.morphs?.() ?? [];
        const shown = morphs.filter(m => e.morphs.get(m.name) > 0 || (exprFilter && m.name.toLowerCase().includes(exprFilter.toLowerCase()))).slice(0, 30);
        const sliders = shown.map(m => field(m.name, Math.round((e.morphs.get(m.name) ?? 0) * 100), 0, 100, 5, v => { e.morphs.set(m.name, v / 100); save(e.name, recipe()); }, "%"));
        const mixSel = $("select"); mixSel.setAttribute("aria-label", "混ぜる表情");
        for (const x of stage.expressions().filter(x => x !== e.name && !/^own\d+$/.test(x))) mixSel.add(new Option(x, x));
        const mixes = [...e.from].map(([x, w]) => field(`${x}（今ある表情）`, Math.round(w * 100), 0, 100, 5, v => { e.from.set(x, v / 100); save(e.name, recipe()); }, "%"));
        wrap.append($("div", "place-detail",
            $("div", "row add-row", label),
            $("p", "note", `形（シェイプキー）${morphs.length} 個から、さがして強さを決めます。今ある表情を混ぜることもできます。会話の顔の「使う表情」で選べます。`),
            $("div", "row add-row", search), ...sliders, shown.length ? null : $("p", "note", morphs.length ? "名前の一部を入れると、形が出ます。" : "このキャラクターには形（シェイプキー）がありません。今ある表情を混ぜて作れます。"),
            ...mixes, $("div", "row add-row", mixSel, btn("＋ 混ぜる", () => { if (!mixSel.value) return; e.from.set(mixSel.value, 0.5); save(e.name, recipe()); renderPanel(); }, "btn quiet")),
            $("div", "row", btn("この表情を消す", () => { const next = { ...own }; delete next[e.name]; setFit({ expressions: next }); exprEdit = null; stage.face("neutral"); renderPanel(); }, "btn quiet"),
                btn("閉じる", () => { exprEdit = null; renderPanel(); }, "btn quiet"))));
        return wrap;
    }
    function wearList() {
        const all = live().flatMap(p => (p.wearables ?? []).map(x => ({ ...x, own: p.id === "me.workshop", by: p.id === "me.workshop" ? "自分" : p.author || p.title })));
        if (!all.length) return $("div", "note", "身に着ける物のパーツがありません。右上の「読み込む」から GLB を読み込めます。");
        return $("div", "wear-list", ...all.map(x => {
            const c = $("input"); c.type = "checkbox"; c.checked = worn.has(x.id); c.setAttribute("aria-label", x.title);
            c.addEventListener("change", async () => { c.checked ? worn.add(x.id) : worn.delete(x.id); try { await wearNow(); } catch (error) { toast(`着けられませんでした（${error.message}）`); } renderPanel(); });
            const row = $("label", "row", $("span", "wear-name", c, ` ${x.title}`), $("small", null, x.by));
            if (worn.has(x.id)) row.append(btn("調整", e => { e.preventDefault(); selectItem("wear", x.id); }, "btn quiet small"));
            if (x.own) {
                const at = $("select"); at.setAttribute("aria-label", `${x.title}を着ける場所`);
                for (const [id, t] of Object.entries(POINT_NAMES)) at.add(new Option(t, id));
                at.value = x.attach ?? "head-top";
                at.addEventListener("change", async () => { await kei.studio.updatePart(x.id, { attach: at.value }); defined.wearables.delete(x.id); });
                row.append(at);
            }
            return row;
        }));
    }
    function sharePanel() {
        const w = workshop ?? {};
        const input = (label, value, key) => { const i = $("input", "name-input"); i.value = value ?? ""; i.setAttribute("aria-label", label); i.dataset.key = key; return $("div", "row", $("span", null, label), i); };
        const lic = $("select"); lic.setAttribute("aria-label", "ライセンス"); lic.dataset.key = "license";
        for (const [id, t] of [["", "決めていない（再配布しない）"], ["CC0-1.0", "CC0（だれでも自由に）"], ["CC-BY-4.0", "CC BY 4.0（名前を出せば自由に）"]]) lic.add(new Option(t, id));
        lic.value = w.license ?? "";
        const box = $("div", "share-box", $("h2", null, "自分のパーツを書き出す"), $("p", "note", `${(w.parts ?? []).length} 個のパーツを1つの zip にします。受け取った人は Kei の「パーツを追加…（zip）」で入れられます。`),
            input("名前", w.title, "title"), input("作者", w.author, "author"), $("div", "row", $("span", null, "ライセンス"), lic),
            $("div", "row", btn("やめる", () => { sharing = false; renderPanel(); }, "btn quiet"), btn("zip に書き出す…", async () => {
                const patch = Object.fromEntries([...box.querySelectorAll("[data-key]")].map(n => [n.dataset.key, n.value]));
                const d = await kei.studio.describeWorkshop(patch);
                if (!d?.ok) { toast(`書き出せませんでした（${d?.error?.message || d?.error?.code}）`); return; }
                const r = await kei.content.exportPackage("me.workshop");
                if (r?.ok) { sharing = false; renderPanel(); toast(`${r.value.file} に書き出しました。`); } else if (r && !r.canceled) toast(`書き出せませんでした（${r.error?.message || r.error?.code}）`);
            }, "btn primary")));
        return box;
    }

    // ---------------------------------------------------------------- a motion from a video (main/mocap.js)
    // What it needs is shown first (MediaPipe, Blender, the VRM Add-on), each with the one step that fixes it.
    // ---------------------------------------------------------------- posing and keyframes (docs/sdk/STUDIO-POSE.md)
    // Handles over the picture: hands and feet reach, the hips move, the head looks; small ones choose a joint to turn.
    // Keys in time make a clip (kept in the project); "モーションにする" writes it as a VRMA into one's own parts.
    const BONE_NAMES = { hips: "腰", spine: "背骨", chest: "胸", neck: "首", head: "頭", leftShoulder: "左肩", rightShoulder: "右肩", leftUpperArm: "左の上腕", rightUpperArm: "右の上腕",
        leftLowerArm: "左ひじ", rightLowerArm: "右ひじ", leftHand: "左手", rightHand: "右手", leftUpperLeg: "左もも", rightUpperLeg: "右もも", leftLowerLeg: "左ひざ", rightLowerLeg: "右ひざ", leftFoot: "左足", rightFoot: "右足" };
    let posing = null, poseFace = "happy";
    const newClip = () => ({ id: `clip-${Date.now().toString(36)}`, title: "新しい動き", fps: 30, loop: false, length: 2, keys: [] });
    function startPosing(clip = null) {
        if (!stage?.poseBegin?.() ) { toast("キャラクターの準備ができてから使えます。"); return; }
        posing = { clip: clip ?? newClip(), t: 0, bone: null, playing: false, dirty: false, saved: [] };
        if (clip?.keys?.length) stage.posePlay(clip, 0);
        handleLayer.hidden = false;
        void listClips();
        renderTools(); renderPanel();
    }
    function endPosing() {
        if (posing?.dirty && !confirm("保存していない動きがあります。終えますか？")) return;
        posing = null;
        handleLayer.hidden = true; handleLayer.replaceChildren();
        stage?.poseEnd?.();
        strike(pose).catch(() => {});
        renderTools(); renderPanel();
    }
    async function listClips() { const r = await kei.studio.clips?.().catch(() => null); if (posing && r?.ok) { posing.saved = r.value; renderPanel(); } }
    function drawHandles() {
        if (!posing || !stage) return;
        const list = stage.poseHandles();
        if (handleLayer.childElementCount !== list.length) handleLayer.replaceChildren(...list.map(h => {
            const dot = $("button", `pose-dot is-${h.kind}`); dot.type = "button"; dot.dataset.name = h.name;
            dot.title = `${BONE_NAMES[h.name] ?? h.name}${h.kind === "ik" ? "：ドラッグで届かせる" : h.kind === "move" ? "：ドラッグで動かす" : h.kind === "look" ? "：ドラッグで向く" : "：選んで回す"}`;
            dot.setAttribute("aria-label", dot.title);
            dot.addEventListener("pointerdown", e => {
                e.preventDefault(); e.stopPropagation();
                if (posing.playing) posing.playing = false;
                if (h.kind === "fk") { posing.bone = h.name; renderPanel(); return; }
                dot.setPointerCapture?.(e.pointerId);
                const move = ev => { if (stage.poseDrag(h.name, ev.clientX, ev.clientY)) posing.dirty = true; };
                dot.addEventListener("pointermove", move);
                dot.addEventListener("pointerup", () => { dot.removeEventListener("pointermove", move); if (posing.bone) renderPanel(); }, { once: true });
            });
            return dot;
        }));
        for (const h of list) { const d = handleLayer.querySelector(`[data-name="${h.name}"]`); if (!d) continue; d.style.left = `${h.x}px`; d.style.top = `${h.y}px`; d.hidden = !h.visible; d.classList.toggle("is-on", posing.bone === h.name); }
    }
    function keyAt(t) { return posing.clip.keys.find(k => Math.abs(k.t - t) < 0.01); }
    function putKey() {
        const t = +posing.t.toFixed(2), k = { t, ...stage.poseGet() };
        posing.clip.keys = [...posing.clip.keys.filter(x => Math.abs(x.t - t) >= 0.01), k].sort((a, b) => a.t - b.t);
        posing.clip.length = Math.max(posing.clip.length, t);
        posing.dirty = true;
        renderPanel();
    }
    function seek(t) { posing.t = Math.max(0, Math.min(posing.clip.length, t)); if (posing.clip.keys.length) stage.posePlay(posing.clip, posing.t); }
    function playClip() {
        if (posing.playing) { posing.playing = false; renderPanel(); return; }
        if (!posing.clip.keys.length) { toast("キーを1つ以上足してください。"); return; }
        posing.playing = true; let last = performance.now();
        const tick = now => {
            if (!posing?.playing) return;
            let t = posing.t + (now - last) / 1000; last = now;
            if (t > posing.clip.length) { if (posing.clip.loop) t = 0; else { seek(posing.clip.length); posing.playing = false; renderPanel(); return; } }
            seek(t);
            const range = panel.querySelector("#pose-time"); if (range) { range.value = posing.t.toFixed(2); range.nextSibling && (panel.querySelector("#pose-time-out").textContent = `${posing.t.toFixed(2)} 秒`); }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        renderPanel();
    }
    async function saveClip(exportToo) {
        const c = { ...posing.clip, rest: stage.poseRest(), character: current };
        if (!c.keys.length) { toast("キーを1つ以上足してください。"); return; }
        const r = await kei.studio.clipSave(c.id, c).catch(error => ({ ok: false, error }));
        if (!r?.ok) { toast(`保存できませんでした（${r?.error?.message || r?.error?.code}）`); return; }
        posing.dirty = false;
        if (!exportToo) { toast(`「${c.title}」を保存しました（左上の ↶ で戻せます）。`); void listClips(); renderPanel(); return; }
        const x = await kei.studio.clipExport(c.id, c.loop).catch(error => ({ ok: false, error }));
        if (!x?.ok) { toast(`モーションにできませんでした（${x?.error?.message || x?.error?.code}）`); return; }
        await refresh();
        toast(`「${c.title}」を自分のモーションにしました。演出や「▶ 試す」で使えます（ほかのキャラクターにも合います）。`);
        void listClips(); renderTools(); renderPanel();
    }
    function posePanel() {
        const p = posing, c = p.clip;
        const hint = $("p", "note", "大きな丸をドラッグすると、手と足はそこへ届き、腰は動き、頭はその方を向きます。小さな丸を選ぶと、その関節を回せます。");
        const joint = p.bone ? (() => {
            const deg = stage.poseBoneOf(p.bone) ?? [0, 0, 0], set = (i, v) => { const now = stage.poseBoneOf(p.bone) ?? [0, 0, 0]; now[i] = v; stage.poseBoneEuler(p.bone, now); p.dirty = true; };
            return $("div", "place-detail", $("div", "row", $("b", null, BONE_NAMES[p.bone] ?? p.bone), $("small", null, "関節を回す")),
                field("前後", deg[0], -180, 180, 1, v => set(0, v), "°"), field("ひねり", deg[1], -180, 180, 1, v => set(1, v), "°"), field("左右", deg[2], -180, 180, 1, v => set(2, v), "°"));
        })() : null;
        const exprs = stage.expressions?.() ?? [];
        const fsel = $("select"); fsel.setAttribute("aria-label", "表情");
        for (const n of exprs) fsel.add(new Option(n, n));
        if (exprs.includes(poseFace)) fsel.value = poseFace; else poseFace = fsel.value;
        fsel.addEventListener("change", () => { poseFace = fsel.value; renderPanel(); });
        const weight = Math.round((stage.poseGet().expressions?.[poseFace] ?? 0) * 100);
        const face = exprs.length ? $("div", null, $("div", "row add-row", fsel), field("強さ", weight, 0, 100, 5, v => { stage.poseFace(poseFace, v / 100); p.dirty = true; }, "%")) : $("p", "note", "このキャラクターには表情がありません。");
        // The clip: its name, length, loop, the time and its keys.
        const title = $("input"); title.type = "text"; title.value = c.title; title.setAttribute("aria-label", "動きの名前");
        title.addEventListener("change", () => { c.title = title.value.trim() || "新しい動き"; p.dirty = true; });
        const range = $("input"); range.type = "range"; range.id = "pose-time"; range.min = 0; range.max = c.length; range.step = 0.05; range.value = p.t;
        const out = $("output", null, `${p.t.toFixed(2)} 秒`); out.id = "pose-time-out";
        range.addEventListener("pointerdown", () => { sliding = true; p.playing = false; });
        range.addEventListener("pointerup", () => { sliding = false; renderPanel(); });
        range.addEventListener("change", () => { sliding = false; renderPanel(); });     // also from the keyboard
        range.addEventListener("input", () => { seek(Number(range.value)); out.textContent = `${p.t.toFixed(2)} 秒`; });
        const tl = $("label", null, "時間"); tl.htmlFor = "pose-time";
        const len = $("input"); len.type = "number"; len.min = 0.2; len.max = 60; len.step = 0.1; len.value = c.length; len.setAttribute("aria-label", "長さ（秒）");
        len.addEventListener("change", () => { c.length = Math.max(0.2, Math.min(60, Number(len.value) || 2, ...c.keys.map(k => Math.max(k.t, 0.2)))); c.length = Math.max(c.length, ...c.keys.map(k => k.t)); p.dirty = true; renderPanel(); });
        const loop = $("input"); loop.type = "checkbox"; loop.checked = c.loop; loop.setAttribute("aria-label", "繰り返す");
        loop.addEventListener("change", () => { c.loop = loop.checked; p.dirty = true; });
        const keys = $("div", "key-row", ...c.keys.map(k => btn(`${k.t.toFixed(2)}`, () => { p.playing = false; seek(k.t); renderPanel(); }, "key" + (Math.abs(k.t - p.t) < 0.01 ? " is-on" : ""))));
        const here = keyAt(p.t);
        const clipBox = $("div", null,
            $("div", "row add-row", title),
            $("div", "field", tl, out, range), keys,
            $("div", "row add-row", btn(here ? "このキーを今のポーズにする" : `＋ キー（${p.t.toFixed(2)} 秒）`, () => putKey(), "btn quiet"),
                here ? btn("キーを消す", () => { c.keys = c.keys.filter(k => k !== here); p.dirty = true; renderPanel(); }, "btn quiet") : null,
                btn(p.playing ? "■ 止める" : "▶ 再生", () => playClip(), "btn quiet")),
            $("div", "row add-row", $("span", null, "長さ"), len, $("span", null, "秒"), $("label", "wear-name", loop, " 繰り返す")));
        const saved = p.saved.length ? $("details", "lists", { keep: "saved" }, $("summary", null, `保存した動き（${p.saved.length}）`), $("div", "rule-list",
            ...p.saved.map(s => { const b = btn("", () => { if (p.dirty && !confirm("いまの動きは保存されていません。開きますか？")) return; posing.clip = JSON.parse(JSON.stringify(s)); posing.t = 0; posing.dirty = false; if (s.keys?.length) stage.posePlay(s, 0); renderPanel(); }, "row place"); b.append($("span", null, s.title ?? s.id), $("small", null, s.exported ? "モーション済み" : `${s.keys?.length ?? 0} キー`)); return b; }),
            btn("＋ 新しい動き", () => { posing.clip = newClip(); posing.t = 0; posing.dirty = false; renderPanel(); }, "btn quiet"))) : null;
        const body = $("div", "panel-body", $("div", "panel-head", $("h2", null, "ポーズ・動き")), hint, joint, $("h2", null, "表情"), face, $("h2", null, "動き"), clipBox, saved);
        const foot = $("div", "panel-foot", $("div", "state" + (p.dirty ? " is-dirty" : ""), p.dirty ? "保存していない変更があります" : `キー ${c.keys.length}`),
            $("div", "actions", btn("保存", () => saveClip(false), "btn quiet"), btn("モーションにする", () => saveClip(true), "btn primary")));
        showPanel(body, foot);
    }

    async function openMocap() {
        mocapSheet = { status: null, video: null, title: "", start: "", end: "", running: false, step: 0, line: "", error: "" };
        renderPanel();
        mocapSheet.status = (await kei.studio.mocap.status())?.value ?? null;
        renderPanel();
    }
    kei.studio.mocap?.onProgress?.(p => {
        if (!mocapSheet) return;
        if (p.step) mocapSheet.step = p.step;
        if (!/^(W0000|I0000|INFO|WARNING|Read |Draco|.*Warning|\s)/.test(p.line)) mocapSheet.line = p.line;
        const box = panel.querySelector(".mocap-progress");
        if (box) box.textContent = mocapSheet.running ? `${mocapSheet.step ? `${mocapSheet.step}/3　` : ""}${mocapSheet.line}` : mocapSheet.line;
    });
    function mocapPanel() {
        const m = mocapSheet, st = m.status;
        const ready = Boolean(st?.mediapipe && st?.blender);
        const item = (ok, text, ...actions) => $("li", ok === null ? "" : ok ? "is-ok" : "is-note", text, ...actions);
        const checks = $("ul", "checks", !st ? $("li", null, "確かめています…") : null,
            st ? item(st.mediapipe, st.mediapipe ? "MediaPipe（姿勢の読み取り）：準備できています" : "MediaPipe（姿勢の読み取り）：まだ入っていません",
                !st.mediapipe && st.canSetup ? btn("準備する（数分・約 300 MB）", async () => {
                    m.running = true; m.line = "準備しています…"; renderPanel();
                    const r = await kei.studio.mocap.setup();
                    m.running = false; m.line = r?.ok ? "準備できました。" : `準備できませんでした（${r?.error?.message || r?.error?.code}）`;
                    m.status = (await kei.studio.mocap.status())?.value ?? m.status; renderPanel();
                }, "btn quiet") : null) : null,
            st ? item(Boolean(st.blender), st.blender ? `Blender：${st.blender}` : "Blender：見つかりません（4.2 以降）",
                btn(st.blender ? "変える…" : "場所を選ぶ…", async () => { const r = await kei.studio.mocap.pick("blender"); if (r?.ok) { m.status = (await kei.studio.mocap.status())?.value; renderPanel(); } }, "btn quiet")) : null,
            st ? item(null, st.vrmAddonFolder ? `VRM Add-on：${st.vrmAddonFolder}` : "VRM Add-on：Blender に入っていれば、それを使います",
                btn("フォルダを指定…", async () => { const r = await kei.studio.mocap.pick("addon"); if (r?.ok) { m.status = (await kei.studio.mocap.status())?.value; renderPanel(); } }, "btn quiet")) : null);
        const video = btn(m.video ? `動画：${m.video.name}` : "動画を選ぶ…", async () => { const r = await kei.studio.mocap.pick("video"); if (r?.ok) { m.video = r.value; m.title ||= r.value.name.replace(/\.[^.]+$/, ""); renderPanel(); } }, "btn");
        const num = (label, key) => { const i = $("input", "name-input"); i.type = "number"; i.min = 0; i.step = 0.5; i.value = m[key]; i.placeholder = key === "start" ? "0" : "最後まで"; i.setAttribute("aria-label", label); i.addEventListener("input", () => { m[key] = i.value; }); return $("div", "row", $("span", null, label), i); };
        const title = $("input", "name-input"); title.value = m.title; title.setAttribute("aria-label", "モーションの名前"); title.addEventListener("input", () => { m.title = title.value; });
        const who = characters().find(c => c.id === current)?.title ?? current;
        const make = btn(m.running ? "作っています…" : "モーションを作る", async () => {
            m.running = true; m.error = ""; m.step = 1; m.line = "始めています…"; renderPanel();
            const r = await kei.studio.mocap.make({ video: m.video.file, character: current, start: Number(m.start) || 0, end: m.end === "" ? null : Number(m.end), title: m.title });
            m.running = false;
            if (!r?.ok) { m.error = mocapError(r?.error); renderPanel(); return; }
            await refresh();
            mocapSheet = null;
            tools.dataset.motion = r.value.part.id;
            renderTools(); renderPanel();
            toast(`「${r.value.part.title}」を作りました（${r.value.frames} コマ）。自分のパーツに入り、Kei でも使えます。`);
            try { await ensureMotion(r.value.part.id); stage.tryMotion(r.value.part.id); } catch { /* shown in the list all the same */ }
        }, "btn primary");
        make.disabled = !ready || !m.video || m.running;
        return $("div", "share-box mocap", $("h2", null, "動画からモーションを作る"),
            $("p", "note", "人が全身で映っている動画から、動きを VRMA にします。動画は外に送らず、この PC の中で読み取ります。"),
            checks, $("div", "row", video), num("始め（秒）", "start"), num("終わり（秒）", "end"), $("div", "row", $("span", null, "名前"), title),
            $("p", "note", `${who}の体に合わせて作ります。できたモーションは、ほかのキャラクターでも使えます。`),
            m.error ? $("p", "effect-error", m.error) : null,
            $("p", "note mocap-progress", m.running ? `${m.step ? `${m.step}/3　` : ""}${m.line}` : m.line),
            $("div", "row", btn("閉じる", () => { if (!m.running) { mocapSheet = null; renderPanel(); } }, "btn quiet"), make));
    }
    function mocapError(e) {
        const why = { python_missing: "MediaPipe がまだ入っていません。「準備する」を押してください。", blender_missing: "Blender が見つかりません。「場所を選ぶ…」で blender.exe を指定してください。",
            vrm_addon_missing: "Blender に VRM Add-on が入っていません。Blender の拡張機能から「VRM format」を入れるか、「フォルダを指定…」で VRM Add-on のフォルダを選んでください。",
            no_person: "動画の中に人が見つかりませんでした。全身が映っている部分を「始め・終わり」で選んでください。", busy: "ほかの作業が終わるまで待ってください。",
            capture_failed: "動画を読み取れませんでした。", convert_failed: "Blender での変換がうまくいきませんでした。" }[e?.code];
        return (why ?? "作れませんでした。") + (e?.message && !why ? `（${e.message}）` : e?.message && ["capture_failed", "convert_failed"].includes(e.code) ? `\n${e.message}` : "");
    }

    // ---------------------------------------------------------------- samples (only Kei so far)
    async function addSamples() {
        const list = (await kei.studio.samples())?.value ?? [];
        for (const x of list.filter(x => !x.installed)) await kei.studio.addSample(x.folder);
        await refresh();
        renderRail(); renderTools(); renderPanel();
        toast("見本を入れました。左のロボや、「身に着ける」の眼鏡・帽子を試せます。");
    }

    // ---------------------------------------------------------------- files in, Kei
    // Looked at before it is kept (studio.js pick): a character, a worn or held thing turning beside a person; a motion
    // played at once by the character shown here (taken back if it is not kept).
    let previewN = 0;
    async function importPart(kind) {
        importMenu.open = false;
        const trying = kind === "motions" ? `preview/${++previewN}` : null;
        const show = trying ? async bytes => {
            if (!stage?.vrm?.()) return "キャラクターを表示していると、ここで動きを試せます。";
            await stage.defineMotion(trying, bytes, { loop: true });
            stage.tryMotion(trying, 30);
            return "いま表示しているキャラクターが、この動きをしています（左の絵）。";
        } : null;
        const got = pick ? await pick(kind, { choices: [["keep", kind === "characters" ? "入れて表示する" : kind === "motions" ? "入れる" : kind === "wearables" ? "入れて着ける" : "入れて持たせる"]], show }) : null;
        if (trying) strike(pose).catch(() => {});      // the try ends either way
        if (!got) return;
        await refresh();
        const part = got.part, NAMES = { characters: "キャラクター", motions: "モーション", wearables: "身に着ける物", props: "持つ物" };
        toast(`「${part.title}」を${NAMES[kind]}として自分のパーツに入れました。Kei でも使えます。`);
        try {
            if (kind === "characters") await choose(part.id);
            else if (kind === "motions") { tools.dataset.motion = part.id; renderTools(); await ensureMotion(part.id); stage.tryMotion(part.id); }
            else if (kind === "wearables") { worn.add(part.id); await wearNow(); renderPanel(); selectItem("wear", part.id); }
            else { heldProp = part.id; await strike("hold"); selectItem("hold", part.id); }
        } catch (error) { toast(`入れましたが、表示できませんでした（${error.message}）`); }
        renderRail();
    }
    // Kei shows the character in the work it shows now (its fit is already the same file).
    async function showInKei() {
        const got = await kei.content.user.get("works"), works = got?.value;
        const w = works?.items?.find(x => x.id === works.active);
        const name = characters().find(c => c.id === current)?.title ?? current;
        if (!w) { toast("Kei で作品を表示しているときに使えます（Kei Render か Kei の「作品」で作品を選んでください）。"); return; }
        if (w.character === current) { toast(`Kei の「${w.title}」はもう${name}です。合わせ込みは Kei にも出ています。`); return; }
        toast(`Kei の作品「${w.title}」のキャラクターを${name}にしますか？`, [["そうする", async () => {
            await kei.content.user.set("works", { ...works, items: works.items.map(x => x.id === w.id ? { ...x, character: current } : x) }, got.version);
            const r = await kei.studio.kei();
            toast(r?.value?.running ? `Kei の「${w.title}」を${name}にしました。` : `「${w.title}」を${name}にしました。Kei を起動すると出ます。`);
        }]]);
    }
    // ---------------------------------------------------------------- start (last: everything above is defined)
    try {
        const mod = window.KeiGenericStageModule ?? await import("../renderer/stage/generic/kei-generic-stage.js");
        stage = mod.createStage(canvas, { activity: () => ({ active: [] }), onError: (where, e) => console.warn("[model]", where, e?.message ?? e) });
        new ResizeObserver(() => stage.resize()).observe(canvas);
        await refresh();
        const room = find("scenes", ROOM);
        if (!room) throw Object.assign(new Error("試着室（kei.studio-stage）が見つかりません"), { code: "stage_missing" });
        await stage.loadScene((await read(ROOM, "scenes")).data, { id: ROOM, home: room.home, camera: room.camera });
        stage.setLook("universal.standard");
        stage.setTime(13);
        stage.resize();
        stage.start();
        const gotFits = await kei.content.user.get("fits");
        fits = gotFits?.value ?? {}; fitsVersion = gotFits?.version;
        kei.content.user.onChanged(change => {
            if (change?.name !== "fits" || !change.value) return;
            if (Number.isInteger(change.version)) fitsVersion = change.version;
            if (JSON.stringify(change.value) !== JSON.stringify(fits)) { fits = change.value; applyFit(); renderPanel(); }
        });
        kei.content.onChanged(async list => { await refresh(list); renderRail(); renderPanel(); });
        requestAnimationFrame(follow);
        bindOrbit();
        // Marks on her and on what she wears or holds (docs/sdk/STUDIO-MARKS.md).
        window.KeiStudioMarks?.({ $, btn, toast, wrap, tool: "model", stage: () => stage,
            context: () => info ? { character: current, characterTitle: characters().find(c => c.id === current)?.title ?? current } : null,
            nameOf: t => t.kind === "wear" || t.kind === "hold" ? itemName(t.kind, t.id) : null });
        await choose(KEI);
    } catch (error) {
        loading.textContent = `準備できませんでした：${error.message}`;
        loading.classList.remove("is-gone");
        return;
    }

};
