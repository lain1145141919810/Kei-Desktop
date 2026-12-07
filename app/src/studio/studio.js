"use strict";
// Kei Studio's screens (docs/sdk/STUDIO.md). Home: which tool. Render: a work on the left, its picture in the middle,
// its look on the right; few controls first, the rest folded away. The picture is drawn by Kei's own Universal Renderer
// through stage/content.js, so what is seen here is what Kei shows.
(function () {
    const tool = new URLSearchParams(location.search).get("tool") || "home";
    const kei = window.kei;
    // A plain object among the kids sets data- attributes ({ keep: "lists" } → data-keep="lists").
    const $ = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; for (const k of kids) if (k !== undefined && k !== null && k !== false) { if (k && typeof k === "object" && !(k instanceof Node)) Object.assign(n.dataset, k); else n.append(k instanceof Node ? k : String(k)); } return n; };
    const btn = (text, fn, cls = "btn") => { const b = $("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; };
    const view = document.getElementById("view"), center = document.getElementById("bar-center"), end = document.getElementById("bar-end");
    const NAMES = { home: "Kei Studio", render: "Kei Render", model: "Kei Model", scene: "Kei Scene", agent: "Kei Agent" };
    document.getElementById("tool-name").textContent = NAMES[tool] ?? "Kei Studio";
    document.title = NAMES[tool] ?? "Kei Studio";
    // From any tool to the others (each opens in its own window, or comes to the front).
    const nav = $("nav", "tool-nav", ...[["model", "Model"], ["scene", "Scene"], ["render", "Render"], ["agent", "Agent"]].map(([id, label]) => {
        const b = btn(label, () => kei.studio.open(id), "tool-link" + (id === tool ? " is-on" : ""));
        if (id === tool) b.setAttribute("aria-current", "page");
        return b;
    }));
    nav.setAttribute("aria-label", "制作画面");
    document.querySelector(".brand").append(nav);

    // ---- undo and redo (docs/sdk/STUDIO-CORE.md): one history for everything done at Studio's screens, kept by the core.
    // Two quiet arrows beside the tool names, Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y); text fields keep their own undo.
    if (tool !== "home" && kei.studio?.history) {
        const NS = "http://www.w3.org/2000/svg";
        const icon = d => { const svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
            for (const x of d) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", x); svg.append(p); } return svg; };
        const undoButton = btn("", () => step("undo"), ""), redoButton = btn("", () => step("redo"), "");
        undoButton.append(icon(["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"]));
        redoButton.append(icon(["m15 14 5-5-5-5", "M20 9H9.5a5.5 5.5 0 0 0 0 11H13"]));
        const box = $("div", "history", undoButton, redoButton);
        box.setAttribute("role", "group"); box.setAttribute("aria-label", "操作の履歴");
        document.querySelector(".brand").append(box);
        const show = state => {
            for (const [b, s, word, keys] of [[undoButton, state?.undo, "元に戻す", "Ctrl+Z"], [redoButton, state?.redo, "やり直す", "Ctrl+Shift+Z"]]) {
                b.disabled = !s;
                const text = s ? `${word}：${s.label}（${keys}）` : `${word}（${keys}）`;
                b.title = text; b.setAttribute("aria-label", text);
            }
        };
        const refresh = async () => { const r = await kei.studio.history.state().catch(() => null); if (r?.ok) show(r.value); };
        // Presses in a row run one after another (none is dropped).
        let queue = Promise.resolve();
        const step = kind => (queue = queue.then(() => run(kind), () => run(kind)));
        async function run(kind) {
            try {
                const r = await kei.studio.history[kind]().catch(error => ({ ok: false, error }));
                if (r?.ok) toast(`${kind === "undo" ? "元に戻しました" : "やり直しました"}：${r.value.label}`);
                else if (/conflict/.test(r?.error?.code ?? "")) toast(`${kind === "undo" ? "戻せませんでした" : "やり直せませんでした"}。${r.error.message ? `${r.error.message}は、` : ""}Kei など別の場所で、あとから変わっています。`, [], 6000);
                else if (!/^nothing_to/.test(r?.error?.code ?? "")) toast(`できませんでした（${r?.error?.message || r?.error?.code || "不明"}）`);
            } finally { void refresh(); }
        }
        document.addEventListener("keydown", e => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
            const t = e.target, typing = t?.isContentEditable || t?.tagName === "TEXTAREA" || (t?.tagName === "INPUT" && !["range", "checkbox", "radio", "button", "color"].includes(t.type));
            if (typing) return;
            const k = e.key.toLowerCase();
            if (k === "z" || k === "y") { e.preventDefault(); void step(k === "y" || e.shiftKey ? "redo" : "undo"); }
        });
        kei.studio.history.onChanged?.(show);
        window.addEventListener("focus", () => void refresh());
        void refresh();

        // ---- what waits for a person: a short note with 許可 / 却下, and a quiet "確認待ち" while any is left
        const REASONS = { destructive: "消す", source: "部屋や自分のパーツのファイルを書き換える", exec: "プログラムを動かす", pinned: "あなたが決めた値を変える", deploy: "Kei に入れる・Kei の表示を変える" };
        // (exec: Blender scripts and other code — always shown with what will run)
        const waiting = btn("", () => void ask(true), "waiting");
        waiting.hidden = true;
        box.after(waiting);
        let shown = null;
        async function ask(again = false) {
            if (!kei.studio.proposals) return;
            const r = await kei.studio.proposals.list().catch(() => null);
            // Asked about in Kei Agent's conversation already: not shown here again.
            const list = (r?.ok ? r.value : []).filter(p => !p.inline);
            waiting.hidden = !list.length;
            waiting.textContent = `確認待ち ${list.length}`;
            const p = list[0];
            if (!p || (p.id === shown && !again)) return;
            shown = p.id;
            const who = p.actor.replace(/^cli:/, "コマンド ").replace(/^agent:/, "エージェント ");
            const why = [...new Set(p.reasons.map(x => REASONS[x]).filter(Boolean))].join("・");
            const code = p.commands?.find(c => typeof c.args?.code === "string")?.args.code;
            toast(`${who}が「${p.label}」をしようとしています${why ? `（${why}）` : ""}。${code ? `動かすコード：${code.replace(/\s+/g, " ").slice(0, 160)}${code.length > 160 ? "…" : ""}` : ""}`, [
                ["許可する", async () => { const d = await kei.studio.proposals.decide(p.id, true).catch(e => ({ ok: false, error: e })); toast(d?.ok ? `許可しました：${p.label}` : `できませんでした（${d?.error?.message || d?.error?.code}）`); void ask(); }],
                ["却下する", async () => { await kei.studio.proposals.decide(p.id, false).catch(() => {}); toast(`却下しました：${p.label}`); void ask(); }],
            ], 10000);
        }
        kei.studio.proposals?.onChanged?.(() => void ask());
        void ask();

        // ---- what an agent (or a command) just did, with a way to take it back at once
        const whoOf = actor => actor.replace(/^cli:/, "コマンド ").replace(/^agent:/, "");
        kei.studio.history.onActivity?.(change => {
            if (!change?.label || change.kind === "undo") return;
            toast(`${whoOf(change.actor)}：${change.label}`, [["戻す", async () => {
                const r = await kei.studio.history.undoOf(change.actor).catch(error => ({ ok: false, error }));
                if (r?.ok) toast(`戻しました：${r.value.label}`);
                else if (/conflict/.test(r?.error?.code ?? "")) toast(`戻せませんでした。${r.error.message ? `${r.error.message}は、` : ""}あとから別の場所で変わっています。`, [], 6000);
                else toast(`戻せませんでした（${r?.error?.message || r?.error?.code || "不明"}）`);
            }]], 5000);
        });
    }

    // ---- a short message at the bottom, with up to two actions
    const toastNode = document.getElementById("toast");
    let toastTimer = null;
    function toast(text, actions = [], ms = 4200) {
        toastNode.replaceChildren($("span", null, text), ...actions.map(([label, fn]) => btn(label, () => { hide(); fn(); }, "")));
        toastNode.classList.add("is-on");
        clearTimeout(toastTimer);
        const hide = () => toastNode.classList.remove("is-on");
        toastTimer = setTimeout(hide, actions.length ? ms * 2 : ms);
    }

    // ---- a file looked at before it is kept (Kei Model and Kei Scene). Chosen and read (nothing is written yet), shown
    // turning beside a person 1.6 m tall with its size, named, then kept or not. A motion has no shape to turn: the
    // caller shows it (show(bytes) → a line to say), on the character it has. Resolves to { part, choice } or null.
    const KIND_WORDS = { characters: "キャラクター", motions: "モーション", wearables: "身に着ける物", props: "物", scenes: "部屋" };
    async function pick(kind, { choices = [["keep", "入れる"]], show = null } = {}) {
        const r = await window.kei.studio.pickPart(kind).catch(error => ({ ok: false, error }));
        if (!r?.ok) { if (r && !r.canceled) toast(`読み込めませんでした（${r.error?.message || r.error?.code}）`); return null; }
        const { token, title, bytes } = r.value;
        let preview = null, busy = false;
        return new Promise(resolve => {
            const name = $("input", "name-input"); name.type = "text"; name.value = title; name.setAttribute("aria-label", "名前");
            const facts = $("p", "preview-facts", show ? "準備しています…" : "見た目を読んでいます…");
            const canvas = show ? null : $("canvas", "thing-preview");
            canvas?.setAttribute("aria-label", "読み込む物の見た目");
            const sheet = $("div", "preview-sheet" + (show ? " is-side" : ""));   // a motion: the character stays in view
            const done = value => { preview?.dispose(); sheet.remove(); document.removeEventListener("keydown", esc); resolve(value); };
            const cancel = () => { void window.kei.studio.dropPart(token); done(null); };
            const esc = e => { if (e.key === "Escape") cancel(); };
            document.addEventListener("keydown", esc);
            const keep = async choice => {
                if (busy) return; busy = true;
                const k = await window.kei.studio.keepPart(token, name.value).catch(error => ({ ok: false, error }));
                busy = false;
                if (!k?.ok) { toast(`入れられませんでした（${k?.error?.message || k?.error?.code}）`); return; }
                done({ part: k.value.part, choice });
            };
            const buttons = choices.map(([id, label, disabled], i) => { const b = btn(label, () => keep(id), i === choices.length - 1 ? "btn primary" : "btn quiet"); b.disabled = Boolean(disabled); return b; });
            sheet.addEventListener("click", e => { if (e.target === sheet) cancel(); });
            sheet.append($("div", "preview-box",
                $("h2", null, `${KIND_WORDS[kind] ?? ""}を読み込む`),
                canvas, canvas ? $("p", "note", "ドラッグで回す・ホイールで寄る。灰色の人は身長 1.6 m です。") : null, facts,
                $("label", "row center preview-name", $("span", null, "名前"), name),
                $("div", "preview-actions", btn("やめる", cancel, "btn quiet"), ...buttons)));
            document.body.append(sheet);
            name.focus(); name.select?.();
            void (async () => {
                try {
                    if (show) { facts.textContent = (await show(bytes)) ?? ""; return; }
                    const mod = window.KeiGenericStageModule ?? await import("../renderer/stage/generic/kei-generic-stage.js");
                    if (!mod.createPreview) { facts.textContent = "ここでは見た目を出せません。"; return; }
                    preview = mod.createPreview(canvas);
                    const info = await preview.load(bytes);
                    if (!sheet.isConnected) return preview.dispose();
                    const [w, h, d] = info.size.map(v => Math.round(v * 100)), big = Math.max(...info.size);
                    const lines = [info.vrm ? `身長 ${h} cm` : `幅 ${w} cm・奥行き ${d} cm・高さ ${h} cm`, `${info.triangles.toLocaleString()} 面`];
                    if (info.vrm) lines.push(`VRM ${info.vrm.version === "0" ? "0.x" : "1.0"}`, `表情 ${info.vrm.expressions}`, info.vrm.authors?.length ? `作者 ${info.vrm.authors.join("・")}` : null);
                    if (kind === "characters" && !info.vrm) lines.push("VRM として読めませんでした");
                    if (info.animations) lines.push(`動き ${info.animations}`);
                    const warn = kind === "characters" ? (info.vrm && (big > 3 || h < 30) ? "身長がふつうと違います。作ったときの単位を確かめてください。" : "")
                        : big > 6 ? "とても大きいです。Blender の単位（m と cm）を確かめてください。" : big < 0.02 ? "とても小さいです。Blender の単位（m と cm）を確かめてください。" : "";
                    facts.replaceChildren(lines.filter(Boolean).join("・"), warn ? $("span", "warn", ` ${warn}`) : "");
                } catch (error) {
                    facts.replaceChildren($("span", "warn", `見た目を読めませんでした（${error.message}）。このままでは Kei でも出ないかもしれません。`));
                }
            })();
        });
    }

    // Marks in Kei Scene and Kei Render: on the work shown (docs/sdk/STUDIO-MARKS.md).
    function workMarks(C, wrap, name) {
        const parts = () => C.packages().filter(p => !p.broken);
        const titleOf = id => id ? parts().flatMap(p => [...(p.wearables ?? []), ...(p.props ?? []), ...(p.characters ?? [])]).find(x => x.id === id)?.title ?? null : null;
        return window.KeiStudioMarks?.({ $, btn, toast, wrap, tool: name, stage: () => C.stage(),
            context: () => {
                const w = C.activeWork();
                if (!w || C.mode?.() !== "universal") return null;
                const ch = w.character || "kei";
                return { work: w.id, character: ch, characterTitle: ch === "kei" ? "ケイ" : titleOf(ch) ?? ch.split("/").pop() };
            },
            nameOf: t => t.kind === "wear" || t.kind === "hold" ? titleOf(t.id) : t.kind === "item" ? (t.label && t.label !== t.prop?.split("/").pop() ? t.label : titleOf(t.prop)) : null });
    }
    window.KeiStudioWorkMarks = workMarks;

    if (tool === "home") return home();
    if (tool === "render") return render();
    if (tool === "model") return model();
    if (tool === "scene") return sceneTool();
    if (tool === "agent") return agentTool();
    return soon();

    // Kei Scene: Kei's own activities, bindings and work display, then its screen (scene.js).
    function sceneTool() {
        const load = src => new Promise((resolve, reject) => { const s = document.createElement("script"); s.src = src; s.addEventListener("load", resolve); s.addEventListener("error", reject); document.body.append(s); });
        const box = document.createElement("div"); box.id = "character-stage-slot"; box.hidden = true; document.body.append(box);
        void (async () => {
            for (const src of ["../renderer/stage/activity.js", "../renderer/stage/bindings.js"]) await load(src);
            view.replaceChildren();
            await load("./scene.js");
            window.KeiStudioScene?.({ $, btn, toast, view, center, end, load, pick });
        })();
    }

    // Kei Agent lives in agent.js.
    function agentTool() {
        const script = document.createElement("script");
        script.src = "./agent.js";
        script.addEventListener("load", () => window.KeiStudioAgent?.({ $, btn, toast, view, center, end }));
        document.body.append(script);
    }

    // Kei Model lives in model.js (loaded only in its window).
    function model() {
        const script = document.createElement("script");
        script.src = "./model.js";
        script.addEventListener("load", () => window.KeiStudioModel?.({ $, btn, toast, view, center, end, pick }));
        document.body.append(script);
    }

    function home() {
        const card = (name, title, text) => {
            const b = btn("", () => kei.studio.open(name), "tool");
            b.append($("b", null, title), $("span", null, text), $("small", null, "開く"));
            return b;
        };
        // First steps: the samples in one go, then a tool, then Kei.
        const samplesButton = btn("見本をまとめて入れる", async () => {
            samplesButton.disabled = true;
            const list = (await kei.studio.samples())?.value ?? [];
            let added = 0;
            for (const x of list.filter(x => !x.installed)) { const r = await kei.studio.addSample(x.folder); if (r?.ok) added++; }
            toast(added ? `見本を ${added} 個入れました。どの画面からでも使えます。` : "見本はもう入っています。");
            samplesButton.textContent = "見本は入っています";
        }, "btn");
        void kei.studio.samples().then(r => { const list = r?.value ?? []; if (list.length && list.every(x => x.installed)) { samplesButton.disabled = true; samplesButton.textContent = "見本は入っています"; } else if (!list.length) samplesButton.hidden = true; });
        const step = (n, title, text, extra) => $("li", null, $("span", "step-n", n), $("div", null, $("b", null, title), $("span", null, text), extra ?? null));
        view.replaceChildren($("div", "home",
            $("h1", null, "何をつくりますか"),
            $("p", "lead", "作ったものは、そのまま Kei Desktop で使えます。"),
            $("div", "tools",
                card("model", "Model", "キャラクターとモーション。体の合わせ込み、表情、身に着ける物。"),
                card("scene", "Scene", "部屋と演出。立ち位置、カメラ、クリックできる物、つながり。"),
                card("render", "Render", "見た目。光と色を整えて、自分の見た目として保存。")),
            $("div", "agent-link", btn("AI エージェントに頼んで作る →", () => kei.studio.open("agent"), "btn quiet")),
            $("section", "first-steps", $("h2", null, "はじめての方へ"), $("ol", null,
                step("1", "見本を入れる", "部屋・動き・ロボ・小物の見本です。", samplesButton),
                step("2", "画面を開いて触る", "Model でキャラクターに眼鏡をかける、Scene で「休憩中」をオンにする、Render で明るさを変えるなど。"),
                step("3", "Kei で確かめる", "どの画面でも右上の「Kei で確認」を押すと、Kei Desktop に出ます。"))),
            $("div", "foot", "Kei Desktop を閉じていても使えます。困ったときは各画面の「…」→「使い方」。")));
    }

    function soon() { home(); }

    // ================================================================ Render
    function render() {
        const rail = $("aside", "rail"), wrap = $("section", "stage-wrap"), panel = $("aside", "panel");
        view.replaceChildren($("div", "render", rail, wrap, panel));
        view.firstChild.style.height = "100%";
        wrap.append(document.getElementById("stage-slot").content.cloneNode(true));
        const loading = $("div", "loading", "読み込んでいます…"), welcome = $("div", "welcome"), compare = $("div", "compare"), tools = $("div", "stage-tools");
        compare.hidden = true;
        wrap.append(loading, compare, tools, welcome);
        const keiState = $("span", "kei-state", "Kei");
        const sendButton = btn("Kei で確認", () => showInKei(), "btn primary");
        end.replaceChildren(keiState, sendButton);
        const script = document.createElement("script");
        script.src = "../renderer/stage/content.js";
        script.addEventListener("load", start);
        document.body.append(script);

        let C = null, samples = [], pinned = null, split = 0.5, sliding = false, naming = null, sharing = null, lastNotice = "", bench = null;

        async function start() {
            C = window.KeiContent;
            if (!C) { loading.textContent = "描画の準備ができませんでした。"; return; }
            C.onChange(update);
            workMarks(C, wrap, "render");
            samples = (await kei.studio.samples())?.value ?? [];
            setInterval(checkKei, 4000); checkKei();
            update();
        }
        async function checkKei() { const r = await kei.studio.kei().catch(() => null); keiState.classList.toggle("is-on", Boolean(r?.value?.running)); keiState.textContent = r?.value?.running ? "Kei 起動中" : "Kei 停止中"; }

        function update() {
            const works = C.works(), active = C.activeId(), w = C.activeWork();
            // The first visit opens the work Kei shows, or the first one.
            if (!active && works.length && !update.opened) { update.opened = true; void C.choose(C.keiActive() ?? works[0].id); }
            renderRail(works, active);
            const empty = !works.length;
            welcome.hidden = !empty;
            if (empty) renderWelcome();
            // Shown, or why not (a part is missing): the picture area never stays blank without a word.
            const failed = Boolean(w && !C.busy() && C.report() && !C.report().ok);
            loading.textContent = failed ? C.notice() || "この作品は表示できません。" : "読み込んでいます…";
            loading.classList.toggle("is-gone", empty || Boolean(!failed && C.stage() && !C.busy() && w));
            center.textContent = w ? w.title : "";
            sendButton.disabled = !w;
            renderTools();
            if (!sliding) renderPanel();
            const n = C.notice();
            if (n && n !== lastNotice) toast(n, [], 7000);
            lastNotice = n;
        }

        function renderRail(works, active) {
            const thumbs = C.thumbnails(), inKei = C.keiActive();
            rail.replaceChildren($("h2", null, "作品"), ...works.map(w => {
                const b = btn("", () => { pinned = null; void C.choose(w.id); }, "work" + (w.id === active ? " is-on" : ""));
                const pic = $("div", "thumb");
                if (thumbs[w.id]) pic.style.backgroundImage = `url("${thumbs[w.id]}")`; else pic.textContent = w.title.slice(0, 1);
                b.append(pic, $("span", null, w.title), w.id === inKei ? $("span", "in-kei", "● Kei で表示中") : "");
                return b;
            }), $("div", "more",
                btn("＋ 見本から作る", () => { welcome.hidden = false; renderWelcome(true); }, "btn quiet"),
                btn("作品ファイルを開く…", async () => { const r = await C.openBundle(); if (r?.ok) toast(`「${r.value.work.title}」を開きました。`); else if (r && !r.canceled) toast(`開けませんでした（${r.error?.message || r.error?.code}）`); }, "btn quiet")));
        }

        function renderWelcome(closable = false) {
            const scenes = samples.flatMap(s => s.scenes.map(x => ({ ...x, pack: s })));
            welcome.replaceChildren($("h2", null, "見た目を整える作品を選びましょう"),
                $("p", null, scenes.length ? "見本の部屋で始めるか、作品ファイルを開きます。" : "作品ファイル（.keiwork）を開いて始めます。"),
                $("div", "samples", ...scenes.map(x => { const b = btn("", () => fromSample(x), "sample"); b.append($("b", null, x.title), $("span", null, "見本・ケイと一緒に")); return b; })),
                $("div", null, btn("作品ファイルを開く…", async () => { const r = await C.openBundle(); if (r?.ok) welcome.hidden = true; else if (r && !r.canceled) toast(`開けませんでした（${r.error?.message || r.error?.code}）`); }),
                    closable && C.works().length ? btn("閉じる", () => { welcome.hidden = true; }, "btn quiet") : null));
        }
        async function fromSample(scene) {
            welcome.hidden = true;
            loading.classList.remove("is-gone");
            // All samples: the room's performances use motions and things from the other sample parts.
            for (const s of samples) if (!s.installed) { const r = await kei.studio.addSample(s.folder); if (!r?.ok) { toast(`見本を入れられませんでした（${r?.error?.code}）`); return; } s.installed = true; }
            await C.refresh();
            const w = await C.create({ title: scene.title, scene: scene.id, character: "kei" });
            toast(`「${w.title}」を作りました。`);
        }

        // ---- on the picture: time of day, before/after
        function renderTools() {
            const w = C.activeWork();
            if (!w) { tools.replaceChildren(); compare.hidden = true; return; }
            const t = C.time(), times = [["7", "朝"], ["12", "昼"], ["17.5", "夕"], ["22", "夜"], ["auto", "いま"]];
            const seg = $("div", "segmented", ...times.map(([v, label]) => { const b = btn(label, () => C.setTime(v), String(t.value) === v ? "is-on" : ""); b.setAttribute("aria-pressed", String(String(t.value) === v)); return b; }));
            seg.setAttribute("aria-label", "時間帯");
            const cmp = btn(pinned ? "比べるのをやめる" : "前と比べる", () => { if (pinned) { pinned = null; } else { pinned = C.stage()?.capture?.(Math.min(1600, wrap.clientWidth * devicePixelRatio)) ?? null; if (!pinned) toast("いまの絵を控えられませんでした。"); else toast("いまの絵を控えました。調整すると、線の左右で前と比べられます。"); } renderCompare(); renderTools(); }, "glass" + (pinned ? " is-on" : ""));
            // What she does while the look is tuned (the work's performances).
            const perfs = C.performances(), pose = $("select", "glass");
            pose.setAttribute("aria-label", "演出");
            for (const p of perfs) pose.add(new Option(p.title, p.id));
            pose.value = C.performing() ?? "";
            pose.addEventListener("change", () => C.perform(pose.value));
            tools.replaceChildren(seg, $("div", "stage-right", perfs.length > 1 ? pose : null, cmp));
            renderCompare();
        }
        function renderCompare() {
            compare.hidden = !pinned;
            if (!pinned) { compare.replaceChildren(); return; }
            const img = $("img"); img.src = pinned; img.alt = "控えた絵"; img.style.clipPath = `inset(0 ${100 - split * 100}% 0 0)`;
            const line = $("div", "line"); line.style.left = `${split * 100}%`;
            line.setAttribute("role", "slider"); line.setAttribute("aria-label", "比べる位置"); line.tabIndex = 0;
            const move = x => { const r = wrap.getBoundingClientRect(); split = Math.min(0.98, Math.max(0.02, (x - r.left) / r.width)); img.style.clipPath = `inset(0 ${100 - split * 100}% 0 0)`; line.style.left = `${split * 100}%`; };
            line.addEventListener("pointerdown", e => { line.setPointerCapture?.(e.pointerId); const mv = ev => move(ev.clientX); line.addEventListener("pointermove", mv); line.addEventListener("pointerup", () => line.removeEventListener("pointermove", mv), { once: true }); });
            line.addEventListener("keydown", e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const r = wrap.getBoundingClientRect(); move(r.left + r.width * (split + (e.key === "ArrowLeft" ? -0.05 : 0.05))); } });
            const before = $("span", "tag", "前"), now = $("span", "tag", "いま");
            before.style.left = "14px"; now.style.right = "14px";
            compare.replaceChildren(img, line, before, now);
        }

        // ---- the look: choose, tune (basic first), save
        let pending = null;
        const tune = patch => { pending = { ...(pending ?? {}), ...patch }; requestAnimationFrame(() => { if (!pending) return; const p = pending; pending = null; const r = C.tuneLook(p); if (r && !r.ok && r.warning) toast(r.warning); renderFoot(); }); };
        function field(label, value, min, max, step, change, unit = "") {
            const id = "f" + Math.random().toString(36).slice(2, 8);
            const input = $("input"); input.type = "range"; input.id = id; input.min = min; input.max = max; input.step = step; input.value = value;
            const out = $("output", null, fmt(value) + unit);
            input.addEventListener("pointerdown", () => { sliding = true; });
            input.addEventListener("pointerup", () => { sliding = false; });
            input.addEventListener("input", () => { out.textContent = fmt(input.value) + unit; change(Number(input.value)); });
            input.addEventListener("change", () => { sliding = false; });
            const l = $("label", null, label); l.htmlFor = id;
            return $("div", "field", l, out, input);
        }
        const fmt = v => { const n = Number(v); return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""); };
        let foot = null, moreOpen = false, effectOpen = false, effectError = "";
        // An effect: a GLSL pass after the look, written here and checked by the real renderer as it is applied.
        function effectEditor(L) {
            const box = $("details", "more-settings effect", $("summary", null, "効果（シェーダー）"));
            box.open = effectOpen;
            box.addEventListener("toggle", () => { effectOpen = box.open; });
            const own = C.myLooks?.().find(l => l.id === L.id)?.tune?.passes ?? [];
            const now = (L.draft?.passes ?? own)[0] ?? null;
            const examples = window.KeiStudioEffects ?? [];
            const pick = $("select"); pick.setAttribute("aria-label", "効果の見本");
            pick.add(new Option(now ? "（いまの効果）" : "見本から選ぶ…", ""));
            for (const e of examples) pick.add(new Option(e.title, e.id));
            const code = $("textarea", "share code"); code.rows = 10; code.spellcheck = false; code.value = now?.post ?? ""; code.setAttribute("aria-label", "効果の GLSL");
            code.placeholder = "GLSL（void main() で gl_FragColor を書きます）。使える値：tColor・tDepth・resolution・time・cameraNear・cameraFar・strength・vUv";
            pick.addEventListener("change", () => { const e = examples.find(x => x.id === pick.value); if (e) { code.value = e.post; apply(e.title); } });
            const strength = now?.uniforms?.strength ?? 1;
            const error = $("pre", "effect-error", effectError);
            error.hidden = !effectError;
            const apply = (title = now?.title, quiet = false) => {
                const r = C.tuneLook({ passes: code.value.trim() ? [{ post: code.value, title, uniforms: { strength: Number(slider.querySelector("input").value) } }] : [] });
                effectError = r && !r.ok ? String(r.warning ?? "").replace(/後処理 \d+: /g, "") : "";
                error.textContent = effectError; error.hidden = !effectError;
                renderFoot();
                if (!effectError && code.value.trim() && !quiet) toast("効果を当てました。保存すると、この見た目に残ります。");
            };
            const slider = field("効果の強さ", strength, 0, 2, 0.05, () => apply(undefined, true));
            box.append($("div", "row", $("span", null, "見本"), pick), code, slider, error,
                $("div", "row", btn("効果を外す", () => { code.value = ""; apply(undefined, true); }, "btn quiet"), btn("当てる", () => apply(), "btn")),
                $("p", "note", "書いた効果は、この見た目と一緒に保存・書き出しされます。エラーがあると、その効果だけ外して描きます。"));
            return box;
        }
        function renderPanel() {
            const w = C.activeWork();
            if (!w) { panel.replaceChildren($("div", "panel-body", $("p", "note", "作品を選ぶと、ここで見た目を整えられます。"))); return; }
            const all = C.looks(), current = C.look(), L = C.lookSpec();
            const offStudio = current === "official" || String(current).startsWith("external:");
            const usable = all.filter(l => l.mode === "universal");
            const label = l => l.title.replace(/^汎用：/, "").replace(/^自分：/, "");
            const lookRow = l => { const b = btn("", () => { naming = null; void C.chooseLook(l.id); }, "look" + (l.id === current ? " is-on" : "")); b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(l.id === current)); b.append($("span", null, label(l))); return b; };
            const mine = usable.filter(l => l.id.startsWith("mine/")), given = usable.filter(l => !l.id.startsWith("mine/"));
            const sp = { ...(L.spec ?? {}) }, d = L.draft ?? {};
            for (const k of Object.keys(d)) sp[k] = d[k] && typeof d[k] === "object" ? { ...(sp[k] ?? {}), ...d[k] } : d[k];
            const v = (x, def) => (x === null || x === undefined ? def : x);
            const g = sp.grade ?? {}, b = sp.bloom ?? {}, sun = sp.sun ?? {}, lamps = sp.lamps ?? {};
            const menu = $("details", "menu", $("summary", null, "…"));
            menu.querySelector("summary").setAttribute("aria-label", "そのほかの操作");
            const items = $("div", "menu-items",
                btn("見た目を読み込む…", () => { menu.open = false; sharing = { mode: "in", text: "" }; renderPanel(); }, ""),
                L.own ? btn("この見た目を書き出す", () => { menu.open = false; sharing = { mode: "out", text: C.exportLook(L.id) }; renderPanel(); }, "") : null,
                L.own ? btn("この見た目を削除", () => { menu.open = false; if (confirm("この見た目を削除しますか？")) C.removeLook(L.id); }, "") : null,
                btn("外部レンダラーを試す（作る人向け）…", () => { menu.open = false; openBench(); }, ""),
                btn("使い方", () => kei.studio.help("render"), ""));
            menu.append(items);
            const body = $("div", "panel-body",
                $("div", "panel-head", $("h2", null, "描き方"), menu),
                offStudio ? $("p", "note", `Kei ではこの作品を「${all.find(l => l.id === current)?.title ?? "公式シネマティック"}」で描きます。ここでは汎用の描き方で整えます（選ぶと Kei の描き方も変わります）。`) : null,
                $("div", "looks", ...given.map(lookRow)),
                mine.length ? $("h2", null, "自分の見た目") : null,
                mine.length ? $("div", "looks", ...mine.map(lookRow)) : null,
                $("h2", null, "調整"),
                field("明るさ", v(sp.exposure, 1), 0.3, 2.5, 0.05, x => tune({ exposure: x })),
                field("日光", v(sun.intensity, 1), 0, 3, 0.05, x => tune({ sun: { intensity: x } })),
                field("色温度", v(g.warmth, 0), -1, 1, 0.05, x => tune({ grade: { warmth: x } })),
                field("コントラスト", v(g.contrast, 1), 0.6, 1.6, 0.02, x => tune({ grade: { contrast: x } })),
                field("鮮やかさ", v(g.saturation, 1), 0, 2, 0.05, x => tune({ grade: { saturation: x } })));
            const more = $("details", "more-settings", $("summary", null, "詳しい設定"));
            more.open = moreOpen;
            more.addEventListener("toggle", () => { moreOpen = more.open; });
            const base = $("select"); base.setAttribute("aria-label", "土台");
            for (const [id, t] of [["standard", "標準（PBR）"], ["toon", "トゥーン"]]) base.add(new Option(t, id));
            base.value = sp.base === "toon" ? "toon" : "standard";
            base.addEventListener("change", () => tune({ base: base.value }));
            const shadows = $("input"); shadows.type = "checkbox"; shadows.checked = sp.shadows !== false; shadows.setAttribute("aria-label", "影");
            shadows.addEventListener("change", () => tune({ shadows: shadows.checked }));
            more.append($("div", "row", $("span", null, "土台"), base), $("div", "row", $("span", null, "影"), shadows),
                field("まわりの光", v(sp.environment, sp.base === "toon" ? 0 : 0.6), 0, 2, 0.05, x => tune({ environment: x })),
                field("日光の色", v(sun.warmth, 0), -1, 1, 0.05, x => tune({ sun: { warmth: x } })),
                field("日光の向き", v(sun.angle, 0), -180, 180, 5, x => tune({ sun: { angle: x } }), "°"),
                field("照明", v(lamps.intensity, 1), 0, 3, 0.05, x => tune({ lamps: { intensity: x } })),
                field("周辺を暗く", v(g.vignette, 0), 0, 1, 0.05, x => tune({ grade: { vignette: x } })),
                field("光のにじみ", v(b.strength, 0), 0, 1.5, 0.05, x => tune({ bloom: { strength: x } })),
                field("にじむ明るさ", v(b.threshold, 1), 0.3, 3, 0.05, x => tune({ bloom: { threshold: x } })),
                field("輪郭線", v(sp.outline, 0), 0, 2, 0.05, x => tune({ outline: x })));
            body.append(more, effectEditor(L));
            if (bench) body.prepend(benchPanel());
            if (sharing) {
                const area = $("textarea", "share"); area.value = sharing.text; area.setAttribute("aria-label", sharing.mode === "out" ? "書き出した見た目" : "読み込む見た目");
                area.placeholder = "書き出された見た目（文字）を貼り付けます";
                area.addEventListener("input", () => { sharing.text = area.value; });
                body.append($("h2", null, sharing.mode === "out" ? "書き出した見た目（相手に渡す文字）" : "見た目を読み込む"), area,
                    $("div", "row", btn("閉じる", () => { sharing = null; renderPanel(); }, "btn quiet"),
                        sharing.mode === "in" ? btn("読み込む", async () => { try { const l = await C.importLook(area.value); sharing = null; await C.chooseLook(l.id); toast(`「${l.title}」を読み込みました。`); } catch { toast("読み込めませんでした（Kei の見た目の書き出しを貼ってください）。"); } }) :
                            btn("コピー", () => { area.select(); navigator.clipboard?.writeText(area.value).then(() => toast("コピーしました。"), () => toast("コピーできませんでした。選んでからコピーしてください。")); })));
                if (sharing.mode === "out") requestAnimationFrame(() => area.select());
            }
            foot = $("div", "panel-foot");
            panel.replaceChildren(body, foot);
            renderFoot();
        }
        function renderFoot() {
            if (!foot) return;
            const L = C.lookSpec(), dirty = Boolean(L.draft);
            const state = $("div", "state" + (dirty ? " is-dirty" : ""), dirty ? "保存していない調整があります" : L.own ? "自分の見た目" : "スライダーを動かすと、ここで保存できます");
            if (naming !== null) {
                const name = $("input", "name-input"); name.value = naming; name.setAttribute("aria-label", "見た目の名前"); name.placeholder = "見た目の名前";
                name.addEventListener("input", () => { naming = name.value; });
                const done = async () => { const t = name.value.trim() || "わたしの見た目"; naming = null; await C.saveLook(t); toast(`「${t}」を保存しました。Kei でも選べます。`); };
                name.addEventListener("keydown", e => { if (e.key === "Enter") done(); if (e.key === "Escape") { naming = null; renderFoot(); } });
                foot.replaceChildren(state, name, $("div", "actions", btn("やめる", () => { naming = null; renderFoot(); }, "btn quiet"), btn("保存", done, "btn primary")));
                requestAnimationFrame(() => { name.focus(); name.select(); });
                return;
            }
            const actions = $("div", "actions");
            if (dirty) actions.append(btn("元に戻す", () => C.discardLook(), "btn quiet"));
            if (dirty && L.own) actions.append(btn("別の名前で…", () => { naming = "わたしの見た目 2"; renderFoot(); }), btn("上書き保存", async () => { await C.saveLook(null); toast("保存しました。"); }, "btn primary"));
            else if (dirty) actions.append(btn("保存…", () => { naming = "わたしの見た目"; renderFoot(); }, "btn primary"));
            foot.replaceChildren(state, actions);
        }

        // ---- the test bench for an external renderer (Render API v2): a page from the creator's folder, run the way Kei
        // runs it (the same frame host and messages), with what it says and what it is told on view.
        function openBench() {
            bench = { entry: null, log: $("ol", "bench-log"), running: false };
            renderPanel();
        }
        addEventListener("message", e => {
            if (!bench || e.origin !== "null" || typeof e.data?.type !== "string" || !e.data.type.startsWith("kei:")) return;
            const d = e.data, what = d.type === "kei:call" ? `${d.action ?? ""}（ワーカー：Studio では動きません）` : d.type === "kei:render-read" ? (d.official ? "公式のキャラクター" : `${d.package ?? ""}/${d.file ?? ""}`) : d.type === "kei:render-error" ? String(d.message ?? "").slice(0, 120) : d.type === "kei:render-pick" ? String(d.id ?? "") : "";
            const row = $("li", d.type === "kei:render-error" ? "is-bad" : "", $("time", null, new Date().toLocaleTimeString("ja-JP", { hour12: false })), $("b", null, d.type), what ? ` ${what}` : "");
            bench.log.prepend(row);
            while (bench.log.childElementCount > 40) bench.log.lastElementChild.remove();
            if (d.type === "kei:render-ready") setTimeout(renderPanel, 50);
        });
        function benchPanel() {
            const b = bench, ext = C.external(), entry = b.entry;
            const state = !entry ? "ページを選んでください。" : !b.running ? "止まっています。" : ext?.ready ? "描いています（kei:render-ready を受け取りました）。" : "準備の合図（kei:render-ready）を待っています…（15 秒で汎用に戻ります）";
            const told = $("details", "more-settings", $("summary", null, "ページに渡しているもの"));
            told.append($("p", "note", "kei:render-ready への答え（作品の説明）。このあと姿勢と状態を kei:render（kind: pose / state）で送ります（姿勢は 1 秒に 10 回）。"),
                $("pre", "share code bench-json", JSON.stringify(C.renderDescription(), null, 2)?.slice(0, 6000) ?? "（作品を選んでください）"));
            return $("div", "share-box bench", $("h2", null, "外部レンダラーを試す"),
                $("p", "note", "自分のレンダラーのページ（HTML）を、Kei と同じしくみ（同じ枠と Render API v2）で開きます。ページのワーカー（kei:call）は Studio では動かないので、Kei で確かめてください。"),
                $("div", "row", btn(entry ? `ページ：${entry.title}` : "ページを選ぶ…", async () => {
                    const r = await kei.studio.bench.pick();
                    if (!r?.ok) return;
                    b.entry = r.value; await C.refresh(); renderPanel();
                }, "btn")),
                $("p", "note", state),
                $("div", "row", btn("止める", async () => { b.running = false; await C.stopRenderer(); renderPanel(); }, "btn quiet"),
                    btn("描かせる", async () => { b.running = true; const r = await C.tryRenderer(entry.pluginId, entry.id); if (!r?.ok) { b.running = false; toast("開けませんでした。"); } renderPanel(); }, "btn primary")),
                $("h2", null, "ページから届いたもの"), b.log, told,
                $("div", "row", btn("試験台を閉じる", async () => { await C.stopRenderer(); await kei.studio.bench.clear(); bench = null; await C.refresh(); renderPanel(); }, "btn quiet")));
        }

        // ---- Kei: show this work there (it switches at once, or starts with it)
        async function showInKei() {
            const w = C.activeWork(); if (!w) return;
            C.showInKei(w.id);
            const unsaved = C.lookSpec().draft ? "保存していない調整は Kei には出ません。" : "";
            const r = await kei.studio.kei().catch(() => null);
            if (r?.value?.running) toast(`Kei に「${w.title}」を表示しました。${unsaved}`);
            else toast(`Kei は起動していません。起動すると「${w.title}」で始まります。${unsaved}`, [["Kei を起動", async () => { await kei.studio.startKei(); toast("Kei を起動しています…"); setTimeout(checkKei, 3000); }]]);
            update();
        }
    }
})();
