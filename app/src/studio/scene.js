"use strict";
// Kei Scene (docs/sdk/STUDIO.md): a room and what happens in it. Left: works. Middle: the work as Kei draws it, with the
// room's places, cameras and clickable things marked on it. Right: what the room offers and lacks, its performances,
// and the connections — "when this is going on, Kei does that" and "a click on this opens that" — each tried on the spot
// by switching the state on, through Kei's own activities and bindings (activity.js, bindings.js), as Kei would see it.
window.KeiStudioScene = async function ({ $, btn, toast, view, center, end, load, pick }) {
    const kei = window.kei, A = window.KeiActivity, B = window.KeiBindings;
    const rail = $("aside", "rail"), wrap = $("section", "stage-wrap"), panel = $("aside", "panel");
    view.replaceChildren($("div", "render", rail, wrap, panel));
    view.firstChild.style.height = "100%";
    wrap.append(document.getElementById("stage-slot").content.cloneNode(true));
    const marks = $("div", "marks"), loading = $("div", "loading", "読み込んでいます…"), tools = $("div", "stage-tools"), composer = $("div", "welcome");
    composer.hidden = true;
    wrap.append(marks, tools, loading, composer);
    const importMenu = $("details", "menu menu-bar", $("summary", "btn", "読み込む"));
    importMenu.append($("div", "menu-items",
        btn("部屋（GLB）…", () => importRoom(), ""), btn("部屋を作る…", () => { importMenu.open = false; openRoomMaker(); }, ""), btn("物（GLB）…", () => importThing(), ""), btn("パーツ（zip）…", () => addParts("zip"), ""), btn("パーツ（フォルダ）…", () => addParts("folder"), ""),
        btn("制作中のフォルダをつなぐ…", () => addParts("link"), ""), btn("作品ファイル（.keiwork）…", () => openWork(), "")));
    end.replaceChildren(importMenu, btn("Kei で確認", () => showInKei(), "btn primary"));
    await load("../renderer/stage/content.js");
    const C = window.KeiContent, W = window.KeiWorks;
    if (!C) { loading.textContent = "描画の準備ができませんでした。"; return; }
    window.KeiStudioWorkMarks?.(C, wrap, "scene");

    // ---------------------------------------------------------------- trying states, the way Kei sees them
    const LABELS = () => Object.fromEntries(B.seenActivities().map(a => [a.id, a.label]));
    const sim = { running: 0, waiting: 0, focus: null };
    function setState(id, on) {
        if (id === "agent.running" || id === "agent.waiting") { sim[id === "agent.running" ? "running" : "waiting"] = on ? 1 : 0; document.dispatchEvent(new CustomEvent("kei:sessions", { detail: { running: sim.running, waiting: sim.waiting, sessions: [] } })); }
        else if (id === "agent.succeeded" || id === "agent.failed") { if (on) document.dispatchEvent(new CustomEvent("kei:session-notice", { detail: { kind: id.slice(6) } })); }
        else if (id === "focus.running" || id === "focus.break") { sim.focus = on ? id : null; document.dispatchEvent(new CustomEvent("kei:focus", { detail: on ? { status: "running", phase: id === "focus.running" ? "focus" : "break" } : { status: "idle" } })); }
        else if (id === "reading.open") document.body.classList.toggle("reading-open", on);
        else if (id === "conversation.thinking") { let echo = document.getElementById("user-echo"); if (!echo) { echo = $("div"); echo.id = "user-echo"; echo.hidden = true; document.body.append(echo); } echo.classList.toggle("is-waiting", on); }
        else { const m = /^plugin:([^:]+):(.+)$/.exec(id); if (m) A.plugin(m[1], on ? m[2] : null, LABELS()[id] ?? m[2]); }
    }
    const activities = () => {
        // Kei's own states, the plugin activities Kei has seen (its "offers" file), and any the work already binds.
        const known = A.known(), rules = B.table().rules, labels = LABELS();
        const ids = [...B.order(), ...known.map(k => k.id), ...Object.keys(labels), ...Object.keys(rules)];
        return [...new Set(ids)].map(id => ({ id, label: known.find(k => k.id === id)?.label ?? labels[id] ?? id }));
    };

    // ---------------------------------------------------------------- the room's marks on the picture
    let showMarks = true, selected = null;
    function drawMarks() {
        requestAnimationFrame(drawMarks);

        const stage = C.stage();
        if (dragging) return;           // the pin under the pointer must stay the same element
        if (!showMarks || !stage?.marks || !C.activeWork() || C.busy()) { if (marks.childElementCount) marks.replaceChildren(); return; }
        const list = stage.marks().filter(m => m.visible && (!editing || m.kind === "anchor"));
        const places = editing ? stage.places() : [];
        const on = editing ? picked?.key : selected;
        const key = JSON.stringify(list.map(m => [m.kind, m.name ?? m.id, Math.round(m.x), Math.round(m.y), m.current]) ) + on + editing + JSON.stringify(places.map(p => p.yaw));
        if (marks.dataset.key === key) return;
        marks.dataset.key = key;
        const TYPES = { stand: "立つ", seat: "座る", desk: "机", window: "窓", bed: "寝る", walk: "通り道" };
        marks.replaceChildren(...(editing ? [facing(stage, places)] : []), ...list.map(m => {
            const pin = $("button", `pin is-${m.kind}` + ((m.id ?? m.name) === on ? " is-on" : "") + (m.current ? " is-current" : "") + (editing ? " is-editable" : ""));
            pin.type = "button";
            pin.style.left = `${m.x}px`; pin.style.top = `${m.y}px`;
            pin.append($("span", null, m.kind === "object" ? m.label : m.kind === "camera" ? m.name.replace(/^camera\./, "カメラ ") : `${TYPES[m.type] ?? m.type}${m.home ? "（最初）" : ""}`));
            pin.title = m.kind === "anchor" ? `${m.name}：ケイがいられる場所（${m.type}）` : m.kind === "camera" ? `${m.name}：押すとこのカメラで見ます` : `${m.label}：クリックできる物${m.role ? `（${W.ROLE_NAMES[m.role] ?? m.role}）` : ""}`;
            if (editing) { drag(pin, stage, m.name); return pin; }
            pin.addEventListener("click", () => {
                if (m.kind === "camera") { stage.view(m.name); return; }
                selected = m.id ?? m.name; renderPanel();
                if (m.kind === "object") tryClick(m.id, m.label);
            });
            return pin;
        }));
    }
    requestAnimationFrame(drawMarks);

    // ---------------------------------------------------------------- the free camera
    let freeOn = false, orbiting = null, orbited = false;
    function setFree(on) {
        const stage = C.stage(); if (!stage?.freeCamera) return;
        freeOn = Boolean(stage.freeCamera(on));
        if (freeOn) stage.freeView("corner");
        wrap.classList.toggle("is-free", freeOn);
        renderTools();
    }
    wrap.addEventListener("pointerdown", e => {
        const stage = C.stage();
        orbited = false;   // a drag that ended outside does not swallow the next click
        if (!freeOn || !stage || e.defaultPrevented || e.target.closest?.(".pin, .stage-tools, .loading, .welcome, .pose-handles")) return;
        orbiting = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey };
        wrap.setPointerCapture?.(e.pointerId);
    });
    wrap.addEventListener("pointermove", e => {
        const stage = C.stage();
        if (!orbiting || !stage) return;
        const dx = e.clientX - orbiting.x, dy = e.clientY - orbiting.y, h = wrap.clientHeight || 1;
        if (Math.abs(dx) + Math.abs(dy) > 3) orbited = true;
        if (orbiting.pan) stage.freePan(dx / h, dy / h); else stage.freeOrbit(-dx * 0.008, dy * 0.006);
        orbiting.x = e.clientX; orbiting.y = e.clientY;
    });
    // The click that ends a drag comes right after pointerup; later clicks are clicks again.
    wrap.addEventListener("pointerup", () => { orbiting = null; if (orbited) setTimeout(() => { orbited = false; }, 0); });
    wrap.addEventListener("wheel", e => { if (!freeOn) return; e.preventDefault(); C.stage()?.freeZoom(e.deltaY > 0 ? 1.1 : 0.9); }, { passive: false });
    wrap.addEventListener("dblclick", () => { if (freeOn) C.stage()?.freeView("corner"); });
    wrap.addEventListener("contextmenu", e => { if (freeOn) e.preventDefault(); });
    // A drag to look around is not a click on a thing in the room.
    wrap.addEventListener("click", e => { if (orbited) { e.stopPropagation(); orbited = false; } }, true);

    // ---------------------------------------------------------------- the layout of the room, for this work
    // Furniture moved, turned or hidden, things placed, places moved — kept in the work (never in the room file), drawn
    // the same in Kei (docs/sdk/STUDIO-LAYOUT.md). Saved as one step (undo in the header).
    let editing = false, dragging = false, picked = null, saved = "", lastOverlaps = [];
    const TYPE_LABELS = { stand: "立つ", seat: "座る", window: "窓", desk: "机", bed: "寝る", walk: "通り道" };
    const KIND_LABELS = { piece: "家具", item: "置いた物", place: "場所" };
    const dirty = () => editing && Boolean(C.stage()) && JSON.stringify(C.stage().layout()) !== saved;
    const labelOf = sel => !sel ? "" : sel.kind === "place" ? `${TYPE_LABELS[sel.key.split(".")[1]] ?? sel.key.split(".")[1]}　${sel.key.replace(/^anchor\.[a-z0-9-]+\./, "")}`
        : sel.kind === "item" ? (C.propsInstalled().find(p => p.id === C.stage().layoutItems().find(i => i.key === sel.key)?.prop)?.title ?? sel.key) : (C.stage().layoutPieces().find(p => p.key === sel.key)?.label ?? sel.key);
    function choose(sel) { sliding = false; picked = sel; C.stage()?.layoutSelect(sel?.kind ?? null, sel?.key ?? null); renderPanel(); }
    function moved(result) { lastOverlaps = result?.overlaps ?? []; }
    // Places: their pins are dragged (they have no body to grab in the picture).
    function drag(pin, stage, name) {
        pin.addEventListener("pointerdown", e => {
            e.preventDefault(); e.stopPropagation();
            choose({ kind: "place", key: name });
            pin.setPointerCapture?.(e.pointerId);
            dragging = true;
            const box = wrap.getBoundingClientRect();
            const move = ev => { moved(stage.layoutMove("place", name, ev.clientX, ev.clientY, { fine: ev.altKey })); pin.style.left = `${ev.clientX - box.left}px`; pin.style.top = `${ev.clientY - box.top}px`; };
            pin.addEventListener("pointermove", move);
            pin.addEventListener("pointerup", () => { pin.removeEventListener("pointermove", move); dragging = false; renderPanel(); }, { once: true });
        });
    }
    // Furniture and placed things: grabbed in the picture itself.
    wrap.addEventListener("pointerdown", e => {
        const stage = C.stage();
        if (!editing || !stage || e.button !== 0 || e.target.closest?.(".pin, .stage-tools, .loading, .welcome")) return;
        const hit = stage.layoutPick(e.clientX, e.clientY);
        choose(hit ? { kind: hit.kind, key: hit.key } : null);
        if (!hit) return;
        e.preventDefault();
        wrap.setPointerCapture?.(e.pointerId);
        dragging = true;
        const move = ev => moved(stage.layoutMove(hit.kind, hit.key, ev.clientX, ev.clientY, { fine: ev.altKey }));
        wrap.addEventListener("pointermove", move);
        wrap.addEventListener("pointerup", () => { wrap.removeEventListener("pointermove", move); dragging = false; renderPanel(); }, { once: true });
    });
    document.addEventListener("keydown", e => {
        if (!editing || !picked || e.target.closest?.("input, select, textarea")) return;
        const stage = C.stage();
        if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removePicked(); }
        if (e.key === "q" || e.key === "e") { const now = currentYaw(); stage.layoutTurn(picked.kind, picked.key, now + (e.key === "q" ? 1 : -1) * Math.PI / 12, { fine: e.altKey }); renderPanel(); }
    });
    const currentYaw = () => { const s = C.stage(); return picked.kind === "piece" ? s.layoutPieces().find(p => p.key === picked.key)?.yaw ?? 0 : picked.kind === "item" ? s.layoutItems().find(i => i.key === picked.key)?.yaw ?? 0 : s.places().find(p => p.name === picked.key)?.yaw ?? 0; };
    function removePicked() { const s = C.stage(); if (!picked || !s) return; s.layoutRemove(picked.kind, picked.key); picked = null; renderPanel(); }
    const centre = () => { const r = wrap.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height * 0.68]; };
    // Which way she faces at each place: a short line on the floor, drawn over the picture.
    function facing(stage, places) {
        const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
        svg.setAttribute("class", "facing");
        const T = stage.three, cam = stage.camera, w = wrap.clientWidth, h = wrap.clientHeight;
        if (!T || !cam) return svg;
        const at = p => { const v = new T.Vector3(...p).project(cam); return [(v.x + 1) / 2 * w, (1 - v.y) / 2 * h, v.z < 1]; };
        for (const p of places) {
            const [x1, y1, a] = at(p.position), [x2, y2, b] = at([p.position[0] + Math.sin(p.yaw) * 0.45, p.position[1], p.position[2] + Math.cos(p.yaw) * 0.45]);
            if (!a || !b) continue;
            const line = document.createElementNS(NS, "line");
            for (const [k, v] of Object.entries({ x1, y1, x2, y2 })) line.setAttribute(k, v.toFixed(1));
            if (p.name === picked?.key) line.setAttribute("class", "is-on");
            svg.append(line);
        }
        return svg;
    }
    function startEditing() {
        sliding = false;
        const stage = C.stage();
        if (!C.activeWork() || !stage?.layout) return;
        editing = true; picked = null; lastOverlaps = [];
        wrap.classList.add("is-arranging");
        saved = JSON.stringify(stage.layout());
        renderTools(); renderPanel();
    }
    async function stopEditing(save) {
        sliding = false;
        const w = C.activeWork(), stage = C.stage();
        if (save && dirty()) {
            await C.update(w.id, { layout: stage.layout() });
            toast("配置を作品に保存しました。Kei でも同じ配置になります（元に戻すは左上）。");
        } else if (stage && w) stage.setLayout(w.layout ?? null);
        editing = false; picked = null;
        wrap.classList.remove("is-arranging");
        stage?.layoutSelect(null, null);
        renderTools(); renderPanel();
    }
    // A placed thing can be clicked in Kei: a name, and what a click does (the same choices as the room's own objects).
    function clickable(stage, key) {
        const it = stage.layoutItems().find(i => i.key === key);
        if (!it) return null;
        const name = $("input"); name.type = "text"; name.value = it.label ?? ""; name.placeholder = labelOf({ kind: "item", key }); name.setAttribute("aria-label", "置いた物の名前");
        name.addEventListener("change", () => { stage.layoutItemSet(key, { label: name.value.trim() || null }); renderPanel(); });
        const act = $("select"); act.setAttribute("aria-label", "置いた物をクリックしたら");
        act.add(new Option("クリックしても何もしない", ""));
        for (const a of B.actions().filter(a => a.id !== "default")) act.add(new Option(a.label, a.id));
        if (it.action && ![...act.options].some(o => o.value === it.action)) act.add(new Option(B.missingAction(it.action), it.action));
        act.value = it.action ?? "";
        act.addEventListener("change", () => { stage.layoutItemSet(key, { action: act.value || null, label: it.label ?? (act.value ? labelOf({ kind: "item", key }) : null) }); renderPanel(); });
        return $("div", "field clickable", $("label", null, "名前"), name, $("label", null, "クリックしたら"), act);
    }
    function editPanel() {
        const stage = C.stage();
        if (!stage) return;
        const row = (sel, text, small, extra = null) => {
            const b = btn("", () => choose(sel), "row place" + (picked?.kind === sel.kind && picked?.key === sel.key ? " is-selected" : ""));
            b.append($("span", null, text), $("small", null, small));
            return extra ? $("div", "row-with", b, extra) : b;
        };
        const pieces = stage.layoutPieces().filter(p => !p.hidden), hidden = stage.layoutHidden(), items = stage.layoutItems(), places = stage.places();
        const lists = $("details", "lists", { keep: "lists" }, $("summary", null, `一覧（家具 ${pieces.length}・置いた物 ${items.length}・場所 ${places.length}）`),
            $("div", "rule-list",
                ...pieces.map(p => row({ kind: "piece", key: p.key }, p.label, p.moved ? "動かした" : p.rides ? "上に載っている" : "")),
                ...items.map(i => row({ kind: "item", key: i.key }, labelOf({ kind: "item", key: i.key }), i.on ? "家具の上" : "")),
                ...places.map(p => row({ kind: "place", key: p.name }, labelOf({ kind: "place", key: p.name }), p.home ? "最初の場所" : "")),
                ...hidden.map(h => $("div", "row hidden-row", $("span", null, h.label), $("small", null, "隠しています"), btn("戻す", () => { stage.layoutRestore("piece", h.key); renderPanel(); }, "btn quiet")))));
        // What is selected: which way it faces, hide or take away, and what it runs into.
        let detail = $("p", "note", "家具や置いた物を絵の中でドラッグすると、床・机・壁に合わせて動きます（Alt で細かく）。場所は印をドラッグします。");
        if (picked) {
            const id = "layout-yaw", input = $("input"); input.type = "range"; input.id = id; input.min = -180; input.max = 180; input.step = 15;
            input.value = Math.round(((currentYaw() * 180 / Math.PI + 540) % 360) - 180);
            const out = $("output", null, `${input.value}°`);
            input.addEventListener("pointerdown", () => { sliding = true; }); input.addEventListener("pointerup", () => { sliding = false; renderPanel(); });
            input.addEventListener("input", () => { out.textContent = `${input.value}°`; stage.layoutTurn(picked.kind, picked.key, Number(input.value) * Math.PI / 180); });
            const l = $("label", null, "向き"); l.htmlFor = id;
            const hits = stage.layoutOverlaps().filter(o => o.includes(labelOf(picked))).map(o => o[0] === labelOf(picked) ? o[1] : o[0]);
            detail = $("div", "place-detail",
                $("div", "row", $("b", null, labelOf(picked)), $("small", null, KIND_LABELS[picked.kind])),
                $("div", "field", l, out, input),
                hits.length ? $("p", "warn", `「${[...new Set(hits)].join("」「")}」と重なっています。`) : null,
                picked.kind === "item" ? clickable(stage, picked.key) : null,
                $("div", "row", btn(picked.kind === "piece" ? "隠す" : "消す", () => removePicked(), "btn quiet")));
        }
        // Adding: a thing from the installed props, or a place of a type.
        const propSel = $("select"); propSel.setAttribute("aria-label", "置く物");
        for (const p of C.propsInstalled()) propSel.add(new Option(p.title, p.id));
        const addItem = btn("＋ 置く", async () => {
            if (!propSel.value || !(await C.useProp(propSel.value))) { toast("この物は読み込めませんでした。"); return; }
            const key = stage.layoutAddItem(propSel.value, ...centre());
            if (key) choose({ kind: "item", key });
        }, "btn quiet");
        addItem.disabled = !propSel.options.length;
        const typeSel = $("select"); typeSel.setAttribute("aria-label", "足す場所の種類");
        for (const [k, t] of Object.entries(TYPE_LABELS)) typeSel.add(new Option(t, k));
        const addPlace = btn("＋ 場所", () => { const name = stage.layoutAddPlace(typeSel.value, ...centre()); if (name) choose({ kind: "place", key: name }); }, "btn quiet");
        const menu = $("details", "menu", $("summary", null, "…"));
        menu.querySelector("summary").setAttribute("aria-label", "そのほかの操作");
        menu.append($("div", "menu-items", btn("最初の配置に戻す", () => { menu.open = false; stage.setLayout(null); choose(null); }, "")));
        // The room's own size for this work (its walls stretch, the furniture moves with them); a room made in Kei Studio
        // can also be made again from its numbers.
        const [sx, sz] = stage.layoutSize?.() ?? [1, 1];
        const field = (label, value, min, max, step, onInput, unit) => {
            const input = $("input"); Object.assign(input, { type: "range", min, max, step }); input.value = value; input.setAttribute("aria-label", label);
            const out = $("output", null, `${value}${unit}`);
            input.addEventListener("pointerdown", () => { sliding = true; }); input.addEventListener("pointerup", () => { sliding = false; renderPanel(); });
            input.addEventListener("input", () => { out.textContent = `${input.value}${unit}`; onInput(Number(input.value)); });
            input.addEventListener("change", () => { if (!sliding) renderPanel(); });
            return $("div", "field", $("label", null, label), out, input);
        };
        const resize = (i, v) => { const next = [...(stage.layoutSize?.() ?? [1, 1])]; next[i] = v / 100; stage.layoutResize(next); };
        const made = C.packages().flatMap(p => p.scenes ?? []).find(x => x.id === C.activeWork()?.scene)?.room;
        const sizeBox = $("details", "lists", { keep: "size" }, $("summary", null, `部屋の大きさ（幅 ${Math.round(sx * 100)}%・奥行き ${Math.round(sz * 100)}%）`),
            field("幅", Math.round(sx * 100), 50, 250, 5, v => resize(0, v), "%"), field("奥行き", Math.round(sz * 100), 50, 250, 5, v => resize(1, v), "%"),
            $("p", "note", "壁と床が広がり、家具は大きさを変えずに一緒に動きます（壁ぎわの家具は壁ぎわのまま）。"),
            made ? btn("部屋を作り直す…（形・高さ・窓も）", () => openRoomMaker(made, C.activeWork().scene), "btn quiet") : null);
        const body = $("div", "panel-body", $("div", "panel-head", $("h2", null, "配置を変える"), menu),
            $("p", "note", "この作品だけの配置です。部屋のファイルは変わりません。"), sizeBox,
            detail,
            $("div", "row add-row", propSel, addItem), $("div", "row add-row", typeSel, addPlace),
            lists);
        const changed = dirty();
        showPanel(body, $("div", "panel-foot", $("div", "state" + (changed ? " is-dirty" : ""), changed ? "保存していない変更があります" : "まだ変更はありません"),
            $("div", "actions", btn(changed ? "やめる" : "終わる", () => stopEditing(false), "btn quiet"), btn("保存", () => stopEditing(true), "btn primary"))));
        panel.querySelector(".btn.primary").disabled = !changed;
    }

    // ---------------------------------------------------------------- a click on a thing: what it does
    const ACTION_NAMES = () => Object.fromEntries(B.actions().map(a => [a.id, a.label]));
    function describe(action) {
        if (!action || action === "default" || action === "none") return "何もしません";
        const name = ACTION_NAMES()[action] ?? action;
        if (action.startsWith("perform:")) return `${name}（ここで再生します）`;
        return `${name}（Kei で開きます。Studio では開きません）`;
    }
    function actionOf(id) { const own = B.objectAction(id); return own !== "default" ? own : C.report()?.roles?.find(o => o.id === id)?.action ?? "default"; }
    function tryClick(id, label) {
        const action = actionOf(id);
        if (action.startsWith("perform:")) B.run(action, id);
        toast(`「${label}」をクリック → ${describe(action)}`);
    }
    document.addEventListener("kei:object-click", e => { selected = e.detail.id; renderPanel(); toast(`「${e.detail.label}」をクリック → ${describe(e.detail.action)}`); });

    // ---------------------------------------------------------------- screens
    function update() {
        const works = C.works(), active = C.activeId(), w = C.activeWork();
        if (!active && works.length && !update.opened) { update.opened = true; void C.choose(C.keiActive() ?? works[0].id); }
        renderRail(works, active);
        const failed = Boolean(w && !C.busy() && C.report() && !C.report().ok);
        loading.textContent = failed ? C.notice() || "この作品は表示できません。" : works.length ? "読み込んでいます…" : "作品がありません。左の「＋ 新しい作品…」から作ります。";
        loading.classList.toggle("is-gone", Boolean(!failed && C.stage() && !C.busy() && w));
        center.textContent = w ? w.title : "";
        renderTools();
        renderPanel();
    }
    function renderRail(works, active) {
        const thumbs = C.thumbnails(), inKei = C.keiActive();
        rail.replaceChildren($("h2", null, "作品"), ...works.map(w => {
            const b = btn("", () => { selected = null; void C.choose(w.id); }, "work" + (w.id === active ? " is-on" : ""));
            const pic = $("div", "thumb");
            if (thumbs[w.id]) pic.style.backgroundImage = `url("${thumbs[w.id]}")`; else pic.textContent = w.title.slice(0, 1);
            b.append(pic, $("span", null, w.title), w.id === inKei ? $("span", "in-kei", "● Kei で表示中") : "");
            return b;
        }), $("div", "more", btn("＋ 新しい作品…", () => openComposer(), "btn quiet")));
    }
    function renderTools() {
        const w = C.activeWork(), stage = C.stage();
        if (!w || !stage) { tools.replaceChildren(); return; }
        const cams = stage.describe().cameras;
        const cam = $("select", "glass"); cam.setAttribute("aria-label", "カメラ");
        cam.add(new Option("カメラ：演出のまま", ""));
        for (const c of cams) cam.add(new Option(c.replace(/^camera\./, "カメラ："), c));
        cam.addEventListener("change", () => { if (cam.value) stage.view(cam.value); else C.perform(C.performing() ?? ""); });
        const t = C.time(), times = [["7", "朝"], ["12", "昼"], ["17.5", "夕"], ["22", "夜"], ["auto", "いま"]];
        const seg = $("div", "segmented", ...times.map(([v, label]) => btn(label, () => C.setTime(v), String(t.value) === v ? "is-on" : "")));
        seg.setAttribute("aria-label", "時間帯");
        // The free camera: around the room at any angle (walls between it and the room are not drawn).
        const views = freeOn ? $("div", "segmented", ...[["front", "正面"], ["top", "上"], ["left", "横"], ["back", "後ろ"]].map(([v, l]) => btn(l, () => stage.freeView(v), ""))) : null;
        if (views) views.setAttribute("aria-label", "見る向き");
        const freeButton = btn(freeOn ? "演出のカメラに戻す" : "自由に見る", () => setFree(!freeOn), "glass" + (freeOn ? " is-on" : ""));
        freeButton.title = "ドラッグで回す・右ドラッグ（Shift）で動かす・ホイールで寄る・ダブルクリックで全体";
        tools.replaceChildren(seg, $("div", "stage-right", freeButton, views, freeOn ? null : cams.length ? cam : null,
            editing ? null : btn(showMarks ? "印を隠す" : "印を表示", () => { showMarks = !showMarks; renderTools(); }, "glass"),
            btn(editing ? "配置を変えています" : "配置を変える", () => (editing ? null : startEditing()), "glass" + (editing ? " is-on" : ""))));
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
    let sliding = false;
    function section(title, ...kids) { return [$("h2", null, title), ...kids]; }
    function renderPanel() {
        if (sliding) return;
        if (editing && C.activeWork()) return editPanel();
        const w = C.activeWork(), r = C.report(), stage = C.stage();
        if (!w) { showPanel($("div", "panel-body", $("p", "note", "作品を選ぶと、部屋の確認と、演出と機能のつながりの設定ができます。"))); return; }
        const d = stage?.describe?.() ?? { anchors: [], cameras: [], objects: [] };
        // ---- what the room offers and lacks
        const types = {};
        for (const a of d.anchors) types[a.type] = (types[a.type] ?? 0) + 1;
        const TYPE_NAMES = { stand: "立つ", seat: "座る", desk: "机", window: "窓", bed: "寝る", walk: "通り道" };
        const checks = [
            ["ok", `場所 ${d.anchors.length}（${Object.entries(types).map(([k, n]) => `${TYPE_NAMES[k] ?? k}${n}`).join("・") || "なし"}）・カメラ ${d.cameras.length}・クリックできる物 ${d.objects.length}`],
            ...(!types.stand ? [["note", "立つ場所（anchor.stand.*）がありません。立つ演出は使えません。"]] : []),
            ...(!d.cameras.length ? [["note", "カメラがありません。正面から自動で映します。"]] : []),
            ...d.objects.filter(o => !o.role).map(o => ["note", `「${o.label}」に役割がありません。クリックの動作は下で選べます。`]),
            ...(r?.items ?? []).filter(i => i.status !== "ok").map(i => [i.status === "missing" ? "bad" : "note", i.message]),
        ];
        const menu = $("details", "menu", $("summary", null, "…"));
        menu.querySelector("summary").setAttribute("aria-label", "そのほかの操作");
        menu.append($("div", "menu-items",
            btn("パッケージにする…", () => { menu.open = false; openPackager(); }, ""),
            w.scene.startsWith("me.workshop/") ? btn("Blender で開く（保存すると反映）", async () => { menu.open = false; const r = await kei.studio.blenderOpen(w.scene); toast(r?.ok ? "Blender を開いています。Blender で保存するたびに、ここにすぐ反映されます。" : `開けませんでした（${r?.error?.message || r?.error?.code}）`, [], 6000); }, "") : null,
            btn("作品をパーツごと書き出す（.keiwork）…", async () => { menu.open = false; const x = await C.exportBundle(w.id); if (x?.ok) toast(`${x.value.file} に書き出しました。`); else if (x && !x.canceled) toast(`書き出せませんでした（${x.error?.message || x.error?.code}）`); }, ""),
            btn("この作品を削除", async () => { menu.open = false; if (confirm(`「${w.title}」を削除しますか？（パーツは残ります）`)) await C.remove(w.id); }, ""),
            btn("作業フォルダを開く", () => kei.studio.openFolder(), ""),
            btn("使い方", () => kei.studio.help("scene"), "")));
        // ---- performances: in the work or not, and play one
        // Performances made for another room only are left out (they can never play here).
        const list = C.candidates(w.scene, w.character).filter(p => p.ok || !p.reasons.some(x => x.startsWith("別の部屋"))), inWork = new Set(w.performances ?? []), now = B.current()?.performance ?? C.performing();
        const perfs = $("div", "perf-list", ...list.map(p => {
            const c = $("input"); c.type = "checkbox"; c.checked = inWork.has(p.id); c.disabled = !p.ok; c.setAttribute("aria-label", `${p.title}を作品に入れる`);
            c.addEventListener("change", async () => { const next = c.checked ? [...inWork, p.id] : [...inWork].filter(x => x !== p.id); await C.update(w.id, { performances: next }); });
            const play = btn("▶", () => { C.perform(p.id); toast(`「${p.title}」を再生しています。`); }, "icon-btn");
            play.disabled = !p.ok || !inWork.has(p.id); play.setAttribute("aria-label", `${p.title}を再生`);
            return $("div", "row perf" + (p.id === now ? " is-now" : "") + (p.ok ? "" : " is-off"), $("label", "wear-name", c, ` ${p.title}`), $("small", null, p.ok ? (p.notes.join("、") || "") : p.reasons.join("、")), play);
        }));
        // ---- when this is going on, Kei does that — and try it
        const on = new Set(A.snapshot().active.map(a => a.id)), table = B.table(), perfOptions = B.performances();
        const rules = $("div", "rule-list", ...activities().map(a => {
            const sw = $("input", "switch"); sw.type = "checkbox"; sw.checked = on.has(a.id); sw.setAttribute("aria-label", `${a.label}を試す`);
            sw.title = "オンにすると、その状態になったときの動きをここで試せます";
            sw.addEventListener("change", () => { setState(a.id, sw.checked); setTimeout(renderPanel, 50); });
            const sel = $("select"); sel.setAttribute("aria-label", `${a.label}のときの演出`);
            for (const o of perfOptions) sel.add(new Option(o.label, o.id));
            const value = table.rules[a.id] ?? "none";
            if (!perfOptions.some(o => o.id === value)) sel.add(new Option(`${B.label(value)}（パーツがありません）`, value));
            sel.value = value;
            sel.addEventListener("change", () => { B.bind(a.id, sel.value); renderPanel(); });
            const winning = B.current()?.activity === a.id;
            return $("div", "rule" + (winning ? " is-now" : ""), $("label", "rule-name", sw, ` ${a.label}`), sel);
        }));
        const current = B.current();
        const nowLine = $("p", "note", on.size ? (current ? `いま：「${activities().find(a => a.id === current.activity)?.label}」→ ${B.label(current.performance)}` : "いま：結び付いた演出はありません（いつもの姿）") : "スイッチをオンにすると、その状態のときの動きを試せます。");
        // ---- a click on this opens that
        const actions = B.actions();
        const objects = $("div", "rule-list", ...(r?.roles ?? []).map(o => {
            const sel = $("select"); sel.setAttribute("aria-label", `${o.label}をクリックしたとき`);
            for (const a of actions) sel.add(new Option(a.id === "default" ? `既定：${describe(o.action).replace(/（.*$/, "")}` : a.label, a.id));
            const value = w.bindings?.objects?.[o.id] ?? "default";
            if (!actions.some(a => a.id === value)) sel.add(new Option(B.missingAction(value), value));
            sel.value = value;
            sel.addEventListener("change", () => { B.bindObject(o.id, sel.value); renderPanel(); });
            const test = btn("試す", () => tryClick(o.id, o.label), "btn quiet");
            return $("div", "rule" + (o.id === selected ? " is-selected" : ""), $("span", "rule-name", `${o.label}`, $("small", null, ` ${W.ROLE_NAMES[o.role] ?? ""}`)), sel, test);
        }));
        const body = $("div", "panel-body",
            $("div", "panel-head", $("h2", null, "確認"), menu), $("ul", "checks", ...checks.map(([k, t]) => $("li", "is-" + k, t))),
            ...section("演出", list.length ? perfs : $("p", "note", "この部屋とキャラクターに合う演出のパーツがありません。")),
            ...section("このとき、ケイは", nowLine, rules),
            ...section("物をクリックしたら", (r?.roles ?? []).length ? objects : $("p", "note", "クリックできる物がありません（Blender で object.〇〇 と名前を付けるか、Kei Scene Tools の「クリックできる物にする」）。")));
        showPanel(body, $("div", "panel-foot", $("div", "state", "変更は作品に保存され、Kei でも同じになります。ページを開く動作は Kei で確かめてください。")));
    }
    panel.addEventListener("pointerdown", e => { if (e.target.matches?.("select")) sliding = true; });
    panel.addEventListener("change", () => { sliding = false; });
    panel.addEventListener("focusout", () => { sliding = false; });
    // A list opened and closed with Escape (no change) must not leave the panel frozen.
    panel.addEventListener("keydown", e => { if (e.key === "Escape") sliding = false; });

    // ---------------------------------------------------------------- a new work: a room and a character
    function openComposer(scene) {
        const pk = C.packages().filter(p => !p.broken);
        const scenes = pk.flatMap(p => (p.scenes ?? []).filter(s => p.id !== "kei.studio-stage").map(s => ({ id: s.id, title: s.title, by: p.id === "me.workshop" ? "自分" : p.builtin ? "公式" : p.author || p.title })));
        const characters = [{ id: "kei", title: "ケイ" }, ...pk.flatMap(p => (p.characters ?? []).map(c => ({ id: c.id, title: c.title })))];
        let chosen = scene ?? scenes[0]?.id;
        const ch = $("select"); ch.setAttribute("aria-label", "キャラクター");
        for (const c of characters) ch.add(new Option(c.title, c.id));
        const cards = () => $("div", "samples", ...scenes.map(s => { const b = btn("", () => { chosen = s.id; draw(); }, "sample" + (s.id === chosen ? " is-on" : "")); b.append($("b", null, s.title), $("span", null, s.by)); return b; }));
        // Only the official office so far: offer the sample rooms too.
        const onlyOfficial = scenes.every(x => x.by === "公式");
        const samples = btn("見本の部屋を入れる", async () => {
            const list = (await kei.studio.samples())?.value ?? [];
            for (const x of list.filter(x => !x.installed)) await kei.studio.addSample(x.folder);
            await C.refresh();
            toast("見本の部屋を入れました。");
            openComposer();
        }, "btn quiet");
        // Works that came in a package (Kei Studio's "パッケージにする"): taken as they are.
        const ready = C.packageWorks?.() ?? [];
        const readyCards = ready.length ? $("div", null, $("p", "note", "パッケージに入っている作品から"), $("div", "samples", ...ready.map(x => { const b = btn("", async () => {
            composer.hidden = true; const w = await C.useWork(x.id); if (w) toast(`「${w.title}」を自分の作品に入れました。`); }, "sample"); b.append($("b", null, x.title), $("span", null, x.author || x.package)); return b; }))) : null;
        const draw = () => composer.replaceChildren($("h2", null, "新しい作品"), readyCards, $("p", null, scenes.length ? "部屋とキャラクターを選びます。合う演出は自動で入ります。" : "部屋のパーツがありません。右上の「読み込む」から部屋（GLB）を読み込めます。"),
            cards(), onlyOfficial ? $("div", null, samples) : "", $("div", null, btn("部屋を作る…（大きさ・形を決めて）", () => openRoomMaker(), "btn quiet")), $("div", "row center", $("span", null, "キャラクター"), ch),
            $("div", null, btn("やめる", () => { composer.hidden = true; }, "btn quiet"), btn("この組み合わせで作る", async () => {
                if (!chosen) return;
                composer.hidden = true;
                const w = await C.create({ scene: chosen, character: ch.value });
                toast(`「${w.title}」を作りました。演出 ${w.performances.length} 個が入っています。`);
            }, "btn primary")));
        draw();
        composer.hidden = false;
    }

    // ---------------------------------------------------------------- パッケージにする: works as one package for others
    function openPackager() {
        const works = C.works(), current = C.activeWork()?.id;
        const picks = works.map(w => { const c = $("input"); c.type = "checkbox"; c.checked = w.id === current; c.value = w.id; return $("label", "wear-name", c, ` ${w.title}`); });
        const title = $("input"); title.type = "text"; title.value = C.activeWork()?.title ?? ""; title.setAttribute("aria-label", "パッケージの名前");
        const author = $("input"); author.type = "text"; author.setAttribute("aria-label", "作者");
        const license = $("select"); license.setAttribute("aria-label", "ライセンス");
        for (const [v, t] of [["CC0-1.0", "CC0（だれでも自由に）"], ["CC-BY-4.0", "CC BY（名前を出せば自由に）"], ["All-Rights-Reserved", "自分で使うだけ（配らない）"]]) license.add(new Option(t, v));
        const field = (label, control) => $("div", "row center", $("span", null, label), control);
        const make = async force => {
            const spec = { works: picks.map(l => l.querySelector("input")).filter(c => c.checked).map(c => c.value), title: title.value.trim() || undefined, author: author.value.trim(), license: license.value, force };
            if (!spec.works.length) { toast("作品を1つ以上選んでください。"); return; }
            composer.replaceChildren($("h2", null, "パッケージにする"), $("p", null, "確かめてまとめています…"));
            const r = await kei.studio.package.build(spec).catch(error => ({ ok: false, error }));
            if (r?.ok) return done(r.value);
            const blocked = r?.error?.code === "build_blocked";
            composer.replaceChildren($("h2", null, "パッケージにする"),
                $("p", null, blocked ? "作品に直したほうがよいところがあります：" : `まとめられませんでした（${r?.error?.message || r?.error?.code}）`),
                blocked ? $("ul", "checks", ...String(r.error.message).split("／").map(t => $("li", "is-bad", t))) : "",
                $("div", null, btn("戻る", () => draw(), "btn quiet"), blocked ? btn("それでも作る", () => make(true), "btn") : null));
        };
        const done = v => composer.replaceChildren($("h2", null, `「${v.title}」${v.version} を作りました`),
            $("ul", "checks",
                $("li", "is-ok", `作品：${v.works.map(w => w.title).join("、")}`),
                v.copied.length ? $("li", "is-ok", `中に入れた自分のパーツ：${v.copied.length} 個`) : null,
                v.requires.length ? $("li", "is-note", `受け取る人に要るパーツ：${v.requires.map(x => `${x.id} ${x.version}`).join("、")}`) : null,
                ...(v.checks.ok ? [] : [$("li", "is-bad", "直したほうがよいところがあるまま作りました")]),
                ...v.notes.map(n => $("li", "is-note", n))),
            $("div", null,
                btn("閉じる", () => { composer.hidden = true; }, "btn quiet"),
                btn("zip を保存…", async () => { const r = await kei.studio.package.save(v.id, v.version); if (r?.ok) toast(`${r.value.file} に保存しました。`); else if (r && !r.canceled) toast(`保存できませんでした（${r.error?.message || r.error?.code}）`); }, "btn"),
                btn("Kei に入れて試す", async () => {
                    const r = await kei.studio.package.install(v.id, v.version).catch(error => ({ ok: false, error }));
                    if (r?.ok) toast(`Kei のパーツに入れました（${v.version}）。Kei の「作品」で「使う」を押すと試せます。左上の ↶ で取り消せます。`);
                    else toast(`入れられませんでした（${r?.error?.message || r?.error?.code}）`);
                }, "btn primary")));
        const draw = () => composer.replaceChildren($("h2", null, "パッケージにする"),
            $("p", null, "選んだ作品を、ほかの人の Kei でも使える1つの zip にまとめます。自分で読み込んだパーツは中に入り、ほかの人のパーツは名前と版を書いておきます。"),
            $("div", "perf-list", ...picks), field("名前", title), field("作者", author), field("ライセンス", license),
            $("div", null, btn("やめる", () => { composer.hidden = true; }, "btn quiet"), btn("確かめて作る", () => make(false), "btn primary")));
        draw();
        composer.hidden = false;
    }

    // ---------------------------------------------------------------- 部屋を作る: a room from numbers (or the same room again)
    function openRoomMaker(spec = null, scene = null) {
        const v = { title: "わたしの部屋", shape: "rect", width: 5, depth: 4, height: 2.7, windows: 1, floor: "#b08a64", wall: "#efe9df", ...(spec ?? {}) };
        const input = (label, key, attrs) => { const i = $("input"); Object.assign(i, attrs); i.value = v[key]; i.setAttribute("aria-label", label); i.addEventListener("change", () => { v[key] = attrs.type === "number" ? Number(i.value) : i.value; }); return $("div", "row center", $("span", null, label), i); };
        const shape = $("div", "segmented", ...[["rect", "四角"], ["L", "L 字"]].map(([k, l]) => btn(l, () => { v.shape = k; draw(); }, v.shape === k ? "is-on" : "")));
        const draw = () => composer.replaceChildren($("h2", null, scene ? "部屋を作り直す" : "部屋を作る"),
            $("p", null, scene ? "同じ部屋を、別の大きさや形で作り直します。この部屋を使う作品の配置は残ります（左上の ↶ で戻せます）。" : "大きさと形を決めて、自分の部屋を作ります。あとから作り直せます。家具は「読み込む」→「物（GLB）」で入れて、「配置を変える」で置きます。"),
            input("名前", "title", { type: "text" }), $("div", "row center", $("span", null, "形"), shape),
            input("幅（m）", "width", { type: "number", min: 2, max: 12, step: 0.5 }), input("奥行き（m）", "depth", { type: "number", min: 2, max: 12, step: 0.5 }),
            input("高さ（m）", "height", { type: "number", min: 2.2, max: 5, step: 0.1 }), input("窓", "windows", { type: "number", min: 0, max: 4, step: 1 }),
            input("床の色", "floor", { type: "color" }), input("壁の色", "wall", { type: "color" }),
            $("div", null, btn("やめる", () => { composer.hidden = true; }, "btn quiet"), btn(scene ? "作り直す" : "作る", async () => {
                const r = await kei.studio.roomMake(v, scene).catch(error => ({ ok: false, error }));
                if (!r?.ok) { toast(`作れませんでした（${r?.error?.message || r?.error?.code}）`); return; }
                if (r.value.status === "pending_approval") { toast("確認待ちになりました。"); return; }
                composer.hidden = true;
                await C.refresh();
                if (scene) { toast("部屋を作り直しました。"); return; }
                const w = await C.create({ scene: r.value.scene, title: v.title });
                toast(`「${v.title}」を作り、その部屋で作品「${w.title}」を作りました。`);
            }, "btn primary")));
        draw();
        composer.hidden = false;
    }
    // One's own thing (made in Blender …): it can then be placed in any room ("配置を変える" → "＋ 置く").
    // Looked at first (studio.js pick): turning beside a person 1.6 m tall, its size in cm, named; then kept (and placed) or not.
    async function importThing() {
        importMenu.open = false;
        const got = await pick("props", { choices: [["keep", "入れる"], ["place", "入れて部屋に置く", !C.activeWork()]] });
        if (!got) return;
        await C.refresh();
        const { part, choice } = got;
        if (choice !== "place") { toast(`「${part.title}」を入れました。「配置を変える」→「＋ 置く」で部屋に置けます。`, [["配置を変える", () => startEditing()]]); return; }
        if (!editing) startEditing();
        const stage = C.stage();
        if (!stage || !(await C.useProp(part.id))) { toast(`「${part.title}」を入れました。部屋には置けませんでした。`); return; }
        const key = stage.layoutAddItem(part.id, ...centre());
        if (key) choose({ kind: "item", key });
        toast(`「${part.title}」を部屋の真ん中に置きました。ドラッグで動かし、「保存」で作品に残します。`);
    }

    // ---------------------------------------------------------------- files in, Kei
    async function importRoom() {
        importMenu.open = false;
        const r = await kei.studio.importPart("scenes");
        if (!r?.ok) { if (r && !r.canceled) toast(`読み込めませんでした（${r.error?.message || r.error?.code}）`); return; }
        await C.refresh();
        toast(`「${r.value.part.title}」を部屋として自分のパーツに入れました。`);
        openComposer(r.value.part.id);
    }
    async function addParts(how) {
        importMenu.open = false;
        const r = await (how === "zip" ? C.addZip() : how === "folder" ? C.addPackage() : C.linkFolder());
        if (r?.ok) toast(how === "link" ? "制作中のフォルダをつなぎました。Blender で書き出すと、すぐ反映されます。" : "パーツを入れました。");
        else if (r && !r.canceled) toast(`入れられませんでした（${r.error?.message || r.error?.code}）`);
    }
    async function openWork() {
        importMenu.open = false;
        const r = await C.openBundle();
        if (r?.ok) toast(`「${r.value.work.title}」を開きました。`); else if (r && !r.canceled) toast(`開けませんでした（${r.error?.message || r.error?.code}）`);
    }
    async function showInKei() {
        const w = C.activeWork(); if (!w) return;
        C.showInKei(w.id);
        const r = await kei.studio.kei().catch(() => null);
        if (r?.value?.running) toast(`Kei に「${w.title}」を表示しました。物をクリックして、ページが開くか確かめてください。`);
        else toast(`Kei は起動していません。起動すると「${w.title}」で始まります。`, [["Kei を起動", async () => { await kei.studio.startKei(); toast("Kei を起動しています…"); }]]);
        update();
    }

    C.onChange(update);
    // While arranging, the panel is the arrangement's: changes elsewhere wait until it is done.
    A.onChange(() => { if (!editing) renderPanel(); });
    B.onActions?.(() => renderPanel());
    document.addEventListener("kei:performance", () => { if (!editing) renderPanel(); });
    update();
};
