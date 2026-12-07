"use strict";
// Kei Agent (docs/sdk/STUDIO-AGENT.md): Kei Studio's own agent. Middle: the conversation — what it says, the tools it
// uses (folded), the pictures it took to check its work, and what it asks before using an outside tool. Left: workflows
// (making a work in steps; each step by the agent or by hand, checked, then looked at). Right, folded: the model and
// its key, outside MCP servers, files that came in. The agent works through the same tools and approvals as everyone.
window.KeiStudioAgent = async function ({ $, btn, toast, view, center, end }) {
    const kei = window.kei, A = kei.studio.agent;
    const rail = $("aside", "rail"), main = $("section", "talk"), panel = $("aside", "panel");
    view.replaceChildren($("div", "render", rail, main, panel));
    view.firstChild.style.height = "100%";
    const log = $("div", "talk-log"), input = $("textarea"), send = btn("頼む", () => ask(), "btn primary"), stop = btn("止める", () => halt(), "btn quiet");
    input.rows = 3; input.placeholder = "たとえば「図書館で読書するケイの作品を作って、正面と斜めの絵を見せて」"; input.setAttribute("aria-label", "エージェントに頼むこと");
    input.addEventListener("keydown", e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ask(); } });
    main.append(log, $("div", "talk-input", input, $("div", "actions", stop, send)));
    end.replaceChildren();
    const call = async (method, params) => { const r = await A.call(method, params).catch(error => ({ ok: false, error })); if (!r?.ok) throw Object.assign(new Error(r?.error?.message || r?.error?.code || "failed"), { code: r?.error?.code }); return r.value; };
    let settings = { agent: null, mcpServers: [] }, runId = null, lastRun = null, convId = null, workflow = null, chosenStep = null, open = { model: false, servers: false, inbox: false };
    const NAMES = { project_info: "プロジェクトを見る", library_list: "パーツを調べる", entity_query: "作品を探す", entity_get: "作品を読む", work_create: "作品を作る", edit_apply: "作品を変える", validate: "確かめる",
        render_capture: "絵を撮る", room_describe: "部屋を調べる", layout_set: "配置を変える", package_build: "パッケージにする", package_list: "パッケージを見る", package_install: "パッケージを Kei に入れる",
        package_rollback: "パッケージを前の版に戻す", character_describe: "キャラクターを調べる", reconcile_report: "なくなったものを調べる", clip_export: "動きをモーションにする", blender_run_script: "Blender でスクリプトを動かす",
        inbox_list: "受け入れ箱を見る", inbox_import: "受け入れ箱から取り込む", workflow_start: "手順を始める", workflow_status: "手順を見る", workflow_step_begin: "手順の段を始める", workflow_step_done: "手順の段を終える",
        play_interaction: "動かして記録する", room_make: "部屋を作る", checkpoint_create: "チェックポイント", checkpoint_list: "チェックポイントを見る", checkpoint_restore: "チェックポイントに戻す",
        history_list: "履歴を見る", history_undo: "元に戻す", proposal_status: "承認を見る", workshop_list: "自分のパーツを見る", workshop_part_update: "自分のパーツを変える", workshop_part_replace: "自分のパーツを差し替える",
        workshop_part_remove: "自分のパーツを消す", clip_create: "動きを作る", fit_set: "合わせ込みを変える", performance_save: "演出を保存", performance_delete: "演出を消す", mocap_status: "動画モーションの準備を見る",
        mocap_video_to_vrma: "動画からモーションを作る", vocabulary_list: "つなげる言葉を調べる", work_bind: "作品をつなぐ", look_save: "見た目を保存", work_activate: "Kei に表示する",
        plugin_list: "プラグインを見る", plugin_read: "プラグインを読む", plugin_save: "プラグインを書く", plugin_validate: "プラグインを確かめる", plugin_test: "プラグインを試す",
        plugin_build: "プラグインをパッケージにする", plugin_install: "プラグインを Kei に入れる", plugin_uninstall: "プラグインを外す",
        mark_list: "マークを見る", mark_get: "マークを読む", mark_resolve: "マークに返事する" };
    // ---- permission: how this run treats what needs a person (the core decides; this shows and changes it)
    const MODES = { ask: ["実行前に確認", "危ないこと（コード・消す・Kei を変える）は、ここで聞いてから動きます。"], allow_all: ["全権限を付与", "聞かずに全部動きます。履歴に残り、元に戻せます。"], queue: ["確認待ちキュー", "危ないことは上の「確認待ち」に積みます（前と同じ）。"] };
    const RISKS = { exec: "コードを動かす", destructive: "消す", source: "ファイルを書き換える", deploy: "Kei を変える", pinned: "あなたの値を変える", mutate: "外のものを変える", generate: "ファイルを作る", approval: "承認が要る" };
    let permMode = "ask";
    const pill = $("span", "perm-pill");
    const permSeg = $("div", "segmented perm-seg"), permNote = $("small", "perm-note", "");
    permSeg.setAttribute("aria-label", "権限");
    const permBar = $("div", "perm-bar", $("b", null, "権限"), permSeg, permNote);
    function showPerm() {
        permSeg.replaceChildren(...Object.entries(MODES).map(([m, [label]]) => { const b = btn(label, () => setPerm(m), (m === permMode ? "is-on" : "") + (m === "allow_all" ? " is-danger" : "")); b.dataset.mode = m; return b; }));
        permNote.textContent = MODES[permMode][1];
        pill.textContent = permMode === "allow_all" ? "⚡ 全権限を付与中" : permMode === "ask" ? "確認モード" : "確認待ちキュー";
        pill.className = `perm-pill is-${permMode.replace("_", "-")}`;
        permBar.classList.toggle("is-allow-all", permMode === "allow_all");
    }
    main.insertBefore(permBar, main.querySelector(".talk-input"));
    end.replaceChildren(pill);
    async function setPerm(mode) {
        if (mode === "allow_all" && permMode !== "allow_all" && !confirm("全権限を付与しますか？ エージェントは聞かずに、コードを動かす・消す・Kei に入れるなどをします（履歴に残り、元に戻せます）。")) return;
        try { await call("agent.permissions", { mode, persist: true }); permMode = mode; showPerm(); toast(`権限：${MODES[mode][0]}`); } catch (error) { toast(`変えられませんでした（${error.message}）`); }
    }
    const STATUS = { waiting: "まだ", running: "エージェントが作業中", manual: "手で作業中", checking: "確かめています", review: "見てください", done: "済み", failed: "直すところあり", redo: "やり直し", skipped: "飛ばした" };
    const CONV_STATUS = { running: "作業中", asking: "確認待ち", done: "済み", stopped: "中断", failed: "止まった" };
    const WELCOME = "作りたいものを書いてください。作品を作って、絵を撮って確かめるところまでします。手順で進めたいときは、左の「＋ 作品を一から作る（手順）」。";

    // ---------------------------------------------------------------- the conversation
    function line(cls, ...kids) { const n = $("div", `talk-line ${cls}`, ...kids); log.append(n); log.scrollTop = log.scrollHeight; return n; }
    function show(event, run = runId, { replay = false } = {}) {
        if (event.type === "text" && event.text) line("is-agent", event.text);
        else if (event.type === "tool") line("is-tool", `${NAMES[event.name] ?? event.name.replace(/^ext__([^_]+)__/, "$1：")}`);
        else if (event.type === "result") {
            const last = [...log.querySelectorAll(".talk-line.is-tool")].at(-1);
            if (last && event.error) last.classList.add("is-error");
            if (event.pictures?.length) line("is-pictures", ...event.pictures.map(p => { const img = $("img"); img.src = `data:${p.mime};base64,${p.data}`; img.alt = "エージェントが撮った絵"; return img; }));
            if (event.inbox?.length) line("is-note", `受け入れ箱に入りました：${event.inbox.join("、")}`);
        } else if (event.type === "ask") {
            // Kei's own tool (a proposal) or an outside MCP tool: the same card, three answers.
            const kei = event.kind === "kei";
            const what = kei ? `${NAMES[event.tool] ?? event.tool}：${event.label}` : `「${event.server}」の ${event.tool}`;
            if (replay) { line("is-note", `確認：${what}`); return; }
            const tags = (kei ? event.reasons ?? [] : [event.risk]).filter(Boolean).map(r => $("span", "ask-tag", RISKS[r] ?? r));
            // A plugin given the scopes that reach the user's conversations, MCP servers, screen or files: said plainly.
            if (/mcp\.call|chat\.ask|vision\.describe|attachments\.read/.test(`${event.label ?? ""} ${event.args ?? ""}`)) tags.push($("span", "ask-tag is-high", "高い権限"));
            const card = line("is-ask", $("div", "ask-head", $("b", null, `${what} ${kei ? "をしてよいですか？" : "を使ってよいですか？"}`), ...tags), $("pre", null, event.args ?? ""));
            const decide = decision => async () => {
                card.querySelectorAll("button").forEach(b => { b.disabled = true; });
                const r = await call("agent.answer", { run, ask: event.ask, decision }).catch(() => null);
                card.append($("small", null, { deny: "断りました", allow: "今回だけ許可しました", allow_all: "全権限を付与しました" }[decision]));
                if (r?.permissionMode) { permMode = r.permissionMode; showPerm(); }
            };
            card.append($("div", "actions", btn("断る", decide("deny"), "btn quiet"), btn("今回だけ許可", decide("allow"), "btn primary"), btn("全権限を付与", decide("allow_all"), "btn quiet is-danger")));
        } else if (event.type === "permission") {
            if (!replay) { permMode = event.mode; showPerm(); }
            line("is-note", `権限：${MODES[event.mode]?.[0] ?? event.mode}`);
        } else if (event.type === "note") line("is-note", event.text);
        // A failed run sends no "done": the box must open again here, and lastRun stays so the user can continue.
        else if (event.type === "error") { line("is-error", `止まりました：${event.message}`); if (!replay) { busy(false); lastRun = runId ?? lastRun; void renderRail(); } }
        else if (event.type === "done") { if (!replay) { busy(false); lastRun = runId ?? lastRun; void renderRail(); } }
    }
    function busy(on) { send.disabled = on; stop.hidden = !on; input.disabled = on; }
    busy(false);
    async function openConversation(id) {
        const c = await call("agent.conversation", { id });
        convId = c.id; workflow = null;
        lastRun = c.lastRun ?? c.turns?.at(-1)?.run ?? c.id;
        runId = c.activeRun ?? null;
        center.textContent = c.title ?? "";
        log.replaceChildren();
        for (const t of c.turns ?? []) {
            if (t.goal) line("is-me", t.goal);
            let sawError = false;
            for (const ev of t.events ?? []) {
                if (ev.type === "error") sawError = true;
                show(ev, t.run, { replay: true });
            }
            if (t.status === "failed" && !sawError) line("is-error", `止まりました：${t.error?.message ?? "エラー"}`);
        }
        if (!log.childElementCount) line("is-agent", WELCOME);
        busy(Boolean(c.activeRun));
        await renderRail();
    }
    function newConversation() {
        if (runId && send.disabled) { toast("作業中です。先に「止める」を押してから新しい会話にしてください。"); return; }
        convId = null; runId = null; lastRun = null; workflow = null;
        center.textContent = "";
        log.replaceChildren();
        line("is-agent", WELCOME);
        busy(false);
        input.focus();
        void renderRail();
    }
    async function deleteConversation(c) {
        if (!confirm(`会話「${c.title}」を消しますか？`)) return;
        try {
            await call("agent.delete", { id: c.id });
            if (convId === c.id) newConversation();
            else void renderRail();
        } catch (error) { toast(`消せませんでした（${error.message}）`); }
    }
    async function ask() {
        const goal = input.value.trim();
        if (!goal) return;
        const use = (settings.profiles ?? []).find(x => x.id === chosen) ?? settings.agent;
        if (!use?.provider || (!use.model && kinds()[use.provider]?.wire !== "codex")) { open.model = true; renderPanel(); toast("先に右の「モデル」で、使う AI を選んでください。"); return; }
        line("is-me", goal);
        input.value = "";
        busy(true);
        try {
            const r = await call("agent.start", { goal, continue: lastRun ?? convId ?? undefined, profile: use.id, permissionMode: permMode });
            runId = r.run;
            if (r.conversation) convId = r.conversation;
            void renderRail();
        } catch (error) { line("is-error", `始められませんでした（${error.message}）`); busy(false); }
    }
    async function halt() { if (runId) await call("agent.stop", { run: runId }).catch(() => {}); }
    A.onEvent(({ run, event }) => { if (run === runId) show(event, run); else if (workflow && workflow.steps.some(s => s.agentRun === run)) { if (run !== runId) { runId = run; busy(true); } show(event, run); } });

    // ---------------------------------------------------------------- conversations & workflows
    async function renderRail() {
        const [rawConvs, rawList] = await Promise.all([call("agent.list").catch(() => []), call("workflow.list").catch(() => [])]);
        const convs = Array.isArray(rawConvs) ? rawConvs : [];
        const list = Array.isArray(rawList) ? rawList : [];
        const convItems = convs.map(c => {
            const openBtn = btn("", () => void openConversation(c.id).catch(err => toast(`開けませんでした（${err.message}）`)), "work conv-item" + (convId === c.id ? " is-on" : ""));
            openBtn.append($("span", null, c.title || "会話"), $("small", null, `${CONV_STATUS[c.status] ?? c.status}・${c.turns}回${c.hasThread ? "・Codex" : ""}`));
            const del = btn("×", e => { e.stopPropagation(); void deleteConversation(c); }, "conv-del");
            del.setAttribute("aria-label", "会話を消す"); del.title = "会話を消す";
            return $("div", "conv-row" + (convId === c.id ? " is-on" : ""), openBtn, del);
        });
        const items = list.map(w => { const b = btn("", () => openWorkflow(w.id), "work" + (workflow?.id === w.id ? " is-on" : "")); b.append($("span", null, w.goal), $("small", null, w.status === "done" ? "済み" : `いま：${w.current ?? "—"}`)); return b; });
        const steps = workflow ? $("div", "steps", ...workflow.steps.map(s => {
            const b = btn("", () => { chosenStep = s.id; renderRail(); }, `step is-${s.status}` + (chosenStep === s.id ? " is-on" : ""));
            b.append($("span", null, s.title), $("small", null, STATUS[s.status] ?? s.status));
            return b;
        })) : null;
        rail.replaceChildren(
            $("h2", null, "会話"), $("div", "more", btn("＋ 新しい会話", () => newConversation(), "btn quiet")), ...convItems,
            $("h2", null, "手順"), ...items, $("div", "more", btn("＋ 作品を一から作る（手順）", () => newWorkflow(), "btn quiet")), steps, workflow ? stepActions() : "");
    }
    async function openWorkflow(id) { workflow = await call("workflow.get", { run: id }); chosenStep = workflow.steps.find(s => !["done", "skipped"].includes(s.status))?.id ?? null; center.textContent = workflow.goal; renderRail(); }
    async function newWorkflow() {
        const goal = input.value.trim();
        if (!goal) { input.focus(); toast("下の欄に、作りたいものを書いてから押してください。"); return; }
        input.value = "";
        workflow = await call("workflow.start", { goal });
        line("is-me", `手順で作る：${goal}`);
        chosenStep = workflow.steps[0].id;
        center.textContent = goal;
        renderRail();
    }
    function stepActions() {
        const s = workflow.steps.find(x => x.id === chosenStep);
        if (!s) return null;
        const act = (label, fn, cls = "btn quiet") => btn(label, async () => { try { await fn(); workflow = await call("workflow.get", { run: workflow.id }); renderRail(); } catch (error) { toast(`できませんでした（${error.message}）`); } }, cls);
        const p = { run: workflow.id, step: s.id };
        const gate = (s.gateResults ?? []).flatMap(g => g.problems).slice(0, 6);
        const feedback = $("input"); feedback.type = "text"; feedback.placeholder = "直してほしいこと"; feedback.setAttribute("aria-label", "直してほしいこと");
        const back = $("input"); back.type = "checkbox"; back.setAttribute("aria-label", "この手順の前に戻す");
        return $("div", "step-detail",
            $("b", null, s.title), s.summary ? $("p", "note", s.summary) : null, ...gate.map(t => $("p", "warn", t)),
            ["waiting", "redo", "failed"].includes(s.status) ? $("div", "actions", act("自分でやる", () => call("workflow.manual", p)), act("エージェントにまかせる", async () => { const r = await call("workflow.run", { ...p, feedback: s.feedback ?? undefined, profile: chosen ?? undefined, permissionMode: permMode }); runId = r.agentRun; busy(true); line("is-note", `「${s.title}」をエージェントにまかせました。`); }, "btn primary")) : null,
            s.status === "manual" ? $("div", "actions", $("small", null, "Model・Scene・Render で作業して、終わったら押してください。"), act("終わった", () => call("workflow.complete", p), "btn primary")) : null,
            s.status === "review" || s.status === "failed" ? $("div", null, $("div", "row add-row", feedback), $("label", "wear-name", back, " この手順の前に戻してからやり直す"),
                $("div", "actions", act("やり直す", () => call("workflow.redo", { ...p, feedback: feedback.value.trim() || undefined, restore: back.checked })), act("これでよい", () => call("workflow.approve", p), "btn primary"))) : null,
            !["done", "skipped", "running"].includes(s.status) ? act("この手順を飛ばす", () => call("workflow.skip", p)) : null);
    }
    A.onWorkflow(async ({ id }) => { if (workflow?.id === id) { workflow = await call("workflow.get", { run: id }).catch(() => workflow); } renderRail(); });

    // ---------------------------------------------------------------- the model, outside servers, the inbox (folded)
    // The kinds of AI come from the core (llm.js KINDS): one list for the core and this screen.
    const kinds = () => settings.kinds ?? { anthropic: { label: "Anthropic（Claude）", url: "", key: true } };
    // The API's answer, said plainly where it is a common case — with what the server said, so the cause can be seen.
    const explain = error => {
        const code = String(error?.code ?? ""), message = String(error?.message ?? error ?? ""), both = `${code} ${message}`;
        const detail = message.replace(/^[a-z_]+:\s*/, "").slice(0, 140);
        const plain = /codex_login/.test(both) ? "Codex にログインしていません（コマンドで codex login）" : /codex_missing/.test(both) ? "Codex CLI が見つかりません"
            : /llm_key|\b40[13]\b/.test(both) ? "API キーが違うか、使えません" : /\b404\b/.test(both) ? "URL かモデル名が違います（404）" : /llm_timeout/.test(both) ? "時間内に返事がありません"
            : /llm_unreachable|proxy_/.test(both) ? "URL（かプロキシ）につながりません" : /llm_model/.test(both) ? "モデルを選んでください" : /llm_url/.test(both) ? "URL を入れてください" : null;
        if (!plain) return message.slice(0, 160);
        return /llm_key|llm_unreachable|\b40[134]\b/.test(both) && detail ? `${plain}（${detail}）` : plain;
    };
    let editing = null;                       // the profile shown in the editor (its id)
    const keyName = id => `profile:${id}`;
    const newId = () => `p-${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`;
    // Headers as lines "Name: value" (what people paste) and back.
    const headerText = h => Object.entries(h ?? {}).map(([k, v]) => `${k}: ${v}`).join("\n");
    const headerObject = text => Object.fromEntries(text.split(/\r?\n/).map(l => l.match(/^\s*([A-Za-z0-9-]+)\s*:\s*(.*?)\s*$/)).filter(Boolean).map(m => [m[1], m[2]]));
    function modelSection() {
        const profiles = settings.profiles ?? [], active = settings.active;
        if (!profiles.some(x => x.id === editing)) editing = active ?? profiles[0]?.id ?? null;
        const one = profiles.find(x => x.id === editing) ?? { id: newId(), name: "メイン", provider: "anthropic", model: "" };
        editing = one.id;
        // The list: which one is used, and the others to switch to or edit.
        const pick = $("select"); pick.setAttribute("aria-label", "編集する設定");
        for (const x of profiles) pick.add(new Option(`${x.name}${x.id === active ? "（使う）" : ""}`, x.id));
        if (!profiles.length) pick.add(new Option("メイン（新しい設定）", one.id));
        pick.value = one.id;
        pick.addEventListener("change", () => { editing = pick.value; renderPanel(); });
        const addNew = btn("＋ 新しい設定", async () => { const id = newId(); await store([...profiles, { id, name: `設定 ${profiles.length + 1}`, provider: "anthropic", model: "" }]); editing = id; renderPanel(); }, "btn quiet");
        const copy = btn("複製", async () => { const id = newId(); await store([...profiles, { ...one, id, name: `${one.name} のコピー` }]); editing = id; renderPanel(); }, "btn quiet");
        const remove = btn("消す", async () => { if (!confirm(`設定「${one.name}」を消しますか？`)) return; await A.key(keyName(one.id), "").catch(() => {}); await store(profiles.filter(x => x.id !== one.id)); editing = null; renderPanel(); }, "btn quiet");
        const use = btn("この設定を使う", async () => { await call("agent.configure", { active: one.id }).then(v => { settings = { ...settings, ...v }; }); toast(`「${one.name}」を使います。`); renderPanel(); renderChooser(); }, "btn quiet");
        use.hidden = one.id === active || !profiles.some(x => x.id === one.id);
        remove.hidden = !profiles.some(x => x.id === one.id); copy.hidden = remove.hidden;
        // The editor.
        const name = $("input"); name.type = "text"; name.value = one.name ?? ""; name.setAttribute("aria-label", "設定の名前"); name.placeholder = "名前（例：普段・画像を見る・Codex）";
        const provider = $("select"); provider.setAttribute("aria-label", "AI の種類");
        for (const [v, k] of Object.entries(kinds())) provider.add(new Option(k.label, v));
        provider.value = kinds()[one.provider] ? one.provider : "anthropic";
        // The model: chosen from what the server offers (asked with the URL and key as they are now), never typed.
        const model = $("select"); model.setAttribute("aria-label", "モデル");
        const modelState = $("small", "model-state", "");
        const reload = btn("一覧を読み込む", () => loadModels(), "btn quiet");
        let chosenModel = one.model ?? "", loading = 0;
        const fillModels = (list, note) => {
            const k = kinds()[provider.value] ?? {}, codex = k.wire === "codex";
            const options = [...(codex ? [["", "Codex の既定"]] : list.length ? [] : [["", "（モデルを読み込んでください）"]]), ...list.map(m => [m.id, m.label ?? m.id])];
            if (chosenModel && !options.some(([v]) => v === chosenModel)) options.push([chosenModel, `${chosenModel}（一覧にない）`]);
            model.replaceChildren(...options.map(([v, t]) => new Option(t, v)));
            model.value = options.some(([v]) => v === chosenModel) ? chosenModel : options[0]?.[0] ?? "";
            if (!codex && !chosenModel && list.length) chosenModel = model.value;
            modelState.textContent = note;
        };
        model.addEventListener("change", () => { chosenModel = model.value; });
        async function loadModels() {
            await null;      // the editor is whole first (draft is defined below)
            const k = kinds()[provider.value] ?? {};
            // The official server needs a key to say its models; one's own URL (a local server) is asked anyway.
            if (k.key !== false && k.wire !== "codex" && !key.value.trim() && !keyKnown && !url.value.trim()) { fillModels([], "API キーを入れると、使えるモデルが出ます。"); return; }
            const ticket = ++loading;
            modelState.textContent = "モデルを読み込んでいます…"; reload.disabled = true;
            try {
                const d = draft();
                const r = await call("agent.models", { profile: one.id, settings: { provider: d.provider, baseUrl: d.baseUrl, apiKey: key.value.trim() || undefined, headers: d.headers, proxy: d.proxy, timeout: d.timeout, apiVersion: d.apiVersion, codexPath: d.codexPath } });
                if (ticket !== loading) return;
                fillModels(r.models ?? [], `${(r.models ?? []).length} 個のモデル${r.source === "codex" ? "（この PC の Codex）" : ""}`);
            } catch (error) {
                if (ticket !== loading) return;
                fillModels([], `読み込めません：${explain(error)}`);
            } finally { if (ticket === loading) reload.disabled = false; }
        }
        let keyKnown = false, typing = null;
        const url = $("input"); url.type = "text"; url.value = one.baseUrl ?? ""; url.setAttribute("aria-label", "URL");
        const key = $("input"); key.type = "password"; key.setAttribute("aria-label", "API キー");
        const kindNote = $("p", "note", "");
        const keyState = $("small", null, ""), forget = btn("キーを消す", async () => { await A.key(keyName(one.id), ""); await A.key(provider.value, "").catch(() => {}); key.value = ""; showKind(); toast("キーを消しました。"); }, "btn quiet");
        // Fine settings, folded.
        const field = (label, input) => $("label", "row center fine", $("span", null, label), input);
        const numberBox = (label, value, attrs) => { const i = $("input"); Object.assign(i, { type: "number", ...attrs }); i.value = value ?? ""; i.setAttribute("aria-label", label); return i; };
        const temperature = numberBox("温度", one.temperature, { min: 0, max: 2, step: 0.1, placeholder: "既定" });
        const maxTokens = numberBox("出力の長さ（トークン）", one.maxTokens, { min: 1, max: 200000, step: 256, placeholder: "4096" });
        const timeout = numberBox("待つ時間（秒）", one.timeout, { min: 5, max: 900, step: 5, placeholder: "180" });
        const headers = $("textarea"); headers.rows = 2; headers.value = headerText(one.headers); headers.placeholder = "追加のヘッダー（1行に1つ。例：HTTP-Referer: https://…）"; headers.setAttribute("aria-label", "追加のヘッダー");
        const proxy = $("input"); proxy.type = "text"; proxy.value = one.proxy ?? ""; proxy.placeholder = "http://proxy.example:8080（空なら使わない）"; proxy.setAttribute("aria-label", "プロキシ");
        const apiVersion = $("input"); apiVersion.type = "text"; apiVersion.value = one.apiVersion ?? ""; apiVersion.placeholder = "2024-10-21"; apiVersion.setAttribute("aria-label", "API のバージョン");
        const codexPath = $("input"); codexPath.type = "text"; codexPath.value = Array.isArray(one.codexPath) ? JSON.stringify(one.codexPath) : one.codexPath ?? ""; codexPath.placeholder = "空なら自動で探す（codex.exe や codex.js の場所）"; codexPath.setAttribute("aria-label", "Codex の場所");
        const azureRow = field("API のバージョン", apiVersion), codexRow = field("Codex の場所", codexPath), apiRows = [field("温度", temperature), field("出力の長さ", maxTokens), field("待つ時間（秒）", timeout), headers, field("プロキシ", proxy)];
        const fine = $("details", "lists", { keep: "fine" }, $("summary", null, "詳しい設定"), ...apiRows, azureRow, codexRow);
        // What fits the kind chosen: names offered, the URL it uses when empty, a key or none, a note.
        const showKind = () => {
            const k = kinds()[provider.value] ?? {}, codex = k.wire === "codex";
            url.placeholder = k.url ? `URL（空なら ${k.url}）` : "URL";
            url.hidden = codex; key.hidden = k.key === false; keyState.hidden = k.key === false; forget.hidden = true;
            key.placeholder = "API キー";
            kindNote.textContent = k.note ?? ""; kindNote.hidden = !k.note;
            azureRow.hidden = provider.value !== "azure"; codexRow.hidden = !codex;
            for (const r of apiRows) r.hidden = codex;
            keyState.textContent = "";
            keyKnown = false;
            // The models come once it is known whether a key is kept (a kind without keys: at once).
            if (k.key === false) { void loadModels(); return; }
            Promise.all([A.key(keyName(one.id)), A.key(provider.value)]).then(([mine, kind]) => {
                const set = mine?.value?.set || kind?.value?.set;
                keyKnown = Boolean(set);
                keyState.textContent = set ? "キーは保存されています（この PC の鍵保管に）" : "キーはまだありません"; forget.hidden = !set;
            }).catch(() => {}).then(() => loadModels());
        };
        // Another kind of AI: the model and the URL of the old one do not carry over (back to it: as saved).
        provider.addEventListener("change", () => { const back = provider.value === one.provider; chosenModel = back ? one.model ?? "" : ""; url.value = back ? one.baseUrl ?? "" : ""; showKind(); });
        url.addEventListener("change", () => void loadModels());
        key.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => void loadModels(), 700); });
        showKind();
        const draft = () => {
            let cp = codexPath.value.trim();
            if (cp.startsWith("[")) { try { cp = JSON.parse(cp); } catch { /* as written */ } }
            return { id: one.id, name: name.value.trim() || "設定", provider: provider.value, model: model.value ?? "", baseUrl: url.value.trim() || undefined,
                temperature: temperature.value, maxTokens: maxTokens.value, timeout: timeout.value, headers: headerObject(headers.value), proxy: proxy.value.trim() || undefined,
                apiVersion: apiVersion.value.trim() || undefined, codexPath: cp || undefined };
        };
        const save = async () => {
            const mine = draft(), list = profiles.some(x => x.id === mine.id) ? profiles.map(x => x.id === mine.id ? mine : x) : [...profiles, mine];
            await store(list, profiles.length ? undefined : mine.id);
            if (key.value.trim()) { const r = await A.key(keyName(mine.id), key.value.trim()); if (!r?.ok) throw new Error(r?.error?.message ?? r?.error?.code); key.value = ""; }
            return mine;
        };
        const saveModel = btn("保存", async () => {
            try { await save(); toast("モデルの設定を保存しました。"); renderPanel(); renderChooser(); } catch (error) { toast(`保存できませんでした（${error.message}）`); }
        }, "btn");
        // Saved first, then one short question to the model (for Codex: is it there and signed in).
        const testState = $("small", "test-state", "");
        const test = btn("接続テスト", async () => {
            const k = kinds()[provider.value] ?? {};
            if (k.wire !== "codex" && !model.value) { toast("モデルを選んでください（「一覧を読み込む」）。"); return; }
            test.disabled = true; testState.className = "test-state"; testState.textContent = "たずねています…";
            try {
                const mine = await save();
                const r = await call("agent.test", { profile: mine.id });
                testState.classList.add("is-ok"); testState.textContent = `つながりました（${(r.ms / 1000).toFixed(1)} 秒・「${r.text || "（空の返事）"}」）`;
            } catch (error) {
                testState.classList.add("is-bad"); testState.textContent = `つながりません：${explain(error)}`;
            } finally { test.disabled = false; }
        }, "btn quiet");
        return $("div", "rule-list",
            $("div", "row add-row", pick, use), $("div", "row add-row", addNew, copy, remove),
            name, provider, kindNote, url, key, $("div", "row", keyState, forget), $("div", "row add-row model-row", model, reload), modelState, fine,
            $("div", "actions", test, saveModel), testState);
    }
    async function store(list, active) {
        settings = { ...settings, ...(await call("agent.configure", { profiles: list, ...(active ? { active } : {}) })) };
    }
    // Beside 頼む: which setting answers this request (shown when there are two or more).
    const chooser = $("select", "profile-chooser"); chooser.setAttribute("aria-label", "使う設定");
    main.querySelector(".talk-input .actions").prepend(chooser);
    let chosen = null;
    chooser.addEventListener("change", () => { chosen = chooser.value; });
    function renderChooser() {
        const list = settings.profiles ?? [];
        if (!list.some(x => x.id === chosen)) chosen = settings.active;
        chooser.replaceChildren(...list.map(x => new Option(x.name, x.id)));
        chooser.value = chosen ?? "";
        chooser.hidden = list.length < 2;
    }
    async function renderPanel() {
        const section = (key, title, ...kids) => { const d = $("details", "more-settings", $("summary", null, title), ...kids); d.open = open[key]; d.addEventListener("toggle", () => { open[key] = d.open; }); return d; };
        const a = settings.agent ?? {};
        const servers = (settings.mcpServers ?? []).map(s => $("div", "row hidden-row", $("span", null, s.name ?? s.id), $("small", null, `${s.trusted ? "信頼する" : "作るときも聞く"}・${s.enabled === false ? "止めている" : "使う"}`),
            btn("外す", async () => { settings = await call("agent.configure", { mcpServers: (settings.mcpServers ?? []).filter(x => x.id !== s.id).map(x => ({ ...x, env: undefined })) }); renderPanel(); }, "btn quiet")));
        const sName = $("input"); sName.type = "text"; sName.placeholder = "名前（例：Blender MCP）"; sName.setAttribute("aria-label", "サーバーの名前");
        const sCmd = $("input"); sCmd.type = "text"; sCmd.placeholder = "起動するコマンド（例：uvx blender-mcp）"; sCmd.setAttribute("aria-label", "起動するコマンド");
        const sTrust = $("input"); sTrust.type = "checkbox"; sTrust.setAttribute("aria-label", "信頼する");
        const addServer = btn("＋ 足す", async () => {
            const words = sCmd.value.trim().match(/"[^"]*"|\S+/g)?.map(w => w.replace(/^"|"$/g, "")) ?? [];
            if (!words.length) { toast("起動するコマンドを書いてください。"); return; }
            const id = (sName.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "server").slice(0, 30);
            settings = await call("agent.configure", { mcpServers: [...(settings.mcpServers ?? []).map(x => ({ ...x, env: undefined })), { id, name: sName.value.trim() || id, command: words[0], args: words.slice(1), trusted: sTrust.checked }] });
            toast("サーバーを足しました。次に頼むときから使えます。"); renderPanel();
        }, "btn");
        const inbox = await call("inbox.list").catch(() => []);
        const inboxRows = inbox.map(f => {
            const kind = $("select"); kind.setAttribute("aria-label", "種類");
            for (const [v, t] of [["props", "持つ物・置く物"], ["characters", "キャラクター"], ["motions", "モーション"], ["wearables", "身に着ける物"], ["scenes", "部屋"]]) kind.add(new Option(t, v));
            return $("div", "row hidden-row", $("span", null, f.file), kind, btn("取り込む", async () => { try { const r = await call("inbox.import", { file: f.file, kind: kind.value }); toast(`「${r.part.title}」を自分のパーツに入れました。`); renderPanel(); } catch (error) { toast(`取り込めませんでした（${error.message}）`); } }, "btn quiet"));
        });
        panel.replaceChildren($("div", "panel-body",
            $("div", "panel-head", $("h2", null, "エージェント")),
            $("p", "note", "エージェントは、あなたと同じ道具で作品を作り、絵を撮って確かめます。消す・Kei に入れる・あなたが決めた値を変えるなどは、上の「確認待ち」であなたを待ちます。"),
            section("model", `モデル${a.provider ? `：${a.name ?? ""}（${kinds()[a.provider]?.label ?? a.provider}${a.model ? `・${a.model}` : ""}）` : "（まだ選んでいません）"}`, modelSection()),
            section("servers", `外部の MCP（${(settings.mcpServers ?? []).length}）`, $("p", "note", "Blender MCP などをつなぐと、エージェントが使えます。読むだけの道具はすぐ使い、コードを動かす・外のものを変える道具は、使う前にあなたに聞きます。"),
                ...servers, $("div", "rule-list", sName, sCmd, $("label", "wear-name", sTrust, " 信頼する（作る道具は聞かずに使う）"), $("div", "actions", addServer))),
            section("inbox", `受け入れ箱（${inbox.length}）`, $("p", "note", "外部の道具が作ったファイルです。取り込むと、Kei と同じ確認をしてから自分のパーツに入ります。"), ...inboxRows)),
            $("div", "panel-foot", $("div", "state", "鍵はこの PC の鍵保管にだけ置かれます。")));
    }

    try { settings = await call("agent.settings"); } catch (error) { line("is-error", `準備できませんでした（${error.message}）`); }
    renderChooser();
    permMode = ["ask", "allow_all", "queue"].includes(settings.permissionMode) ? settings.permissionMode : "ask";
    showPerm();
    const initialConvs = await call("agent.list").catch(() => []);
    if (Array.isArray(initialConvs) && initialConvs.length) {
        await openConversation(initialConvs[0].id).catch(() => {});
    }
    if (!log.childElementCount) line("is-agent", WELCOME);
    void renderRail(); void renderPanel();

    // ---- a request from another window: marks to see to (Model, Scene, Render → 「エージェントに頼む」). Asked at once
    // when the model is set and nothing runs; otherwise it waits in the box.
    async function takeAsk() {
        const r = await A.takeAsk?.().catch(() => null);
        const p = r?.ok ? r.value : null;
        if (!p?.goal) return;
        if (!send.disabled && !input.value.trim()) { input.value = p.goal; void ask(); }
        else { if (!input.value.includes(p.goal)) input.value = input.value.trim() ? `${input.value.trim()}\n\n${p.goal}` : p.goal; toast("マークの依頼を入力欄に入れました。終わったら「頼む」を押してください。"); }
    }
    A.onAsk?.(() => void takeAsk());
    void takeAsk();
};
