"use strict";
// Work Kei proposed in her last reply: shown in full, started only from here (or by main when the
// user chose 自動 in 管理 → エージェント). Main reads the proposal back from the host itself.
(function () {
    const kei = window.kei;
    const composer = document.getElementById("composer");
    if (!kei?.chat?.task || !composer) return;
    const { errorText } = window.KeiPluginFrames;
    const card = document.createElement("section");
    card.id = "task-proposal";
    card.className = "ui-panel";
    card.hidden = true;
    card.setAttribute("aria-label", "ケイからの作業の提案");
    composer.before(card);
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
    let shown = null;       // turnId
    let sequence = 0;

    function hide() { shown = null; sequence++; card.hidden = true; card.replaceChildren(); }

    async function show(turn) {
        const mine = ++sequence;
        const [state, list] = await Promise.all([kei.chat.task.state(turn.turnId).catch(() => null), kei.executors.list().catch(() => null)]);
        if (mine !== sequence || !state?.ok || state.decision) return;
        const task = turn.task;
        const agents = (list?.ok ? list.executors : []).filter(e => e.available);
        if (task.kind === "agent" && !agents.length) return;
        shown = turn.turnId;
        const title = el("div", "task-answer-heading");
        title.append(el("span", "task-answer-title", task.kind === "app" ? "アプリを開きますか？" : "この作業を任せますか？"));
        const body = el("p", "proposal-text", task.kind === "app" ? task.app : task.request);
        const note = el("div", "popover-note");
        note.setAttribute("role", "status");
        let select = null;
        const row = el("div", "sessions-form-row");
        if (task.kind === "agent") {
            select = el("select");
            select.setAttribute("aria-label", "任せるエージェント");
            for (const agent of agents) { const option = el("option", "", agent.name); option.value = agent.id; select.append(option); }
            if (agents.some(a => a.id === task.agent)) select.value = task.agent;
            const describe = () => {
                const p = agents.find(a => a.id === select.value)?.permission;
                note.textContent = p ? `権限：${{ "read-only": "読み取りのみ", "workspace-write": "作業フォルダのみ変更可", "full-access": "PC 全体を変更可" }[p.mode]}${p.approval === "ask" ? " · 必要なときに確認" : ""}` : "";
            };
            select.addEventListener("change", describe);
            describe();
            row.append(select);
        }
        const yes = el("button", "pill primary", task.kind === "app" ? "開く" : "任せる");
        const no = el("button", "pill", "やめる");
        yes.type = no.type = "button";
        const act = async run => {
            yes.disabled = no.disabled = true;
            const reply = await run().catch(() => null);
            if (shown !== turn.turnId) return;
            if (reply?.ok) { if (reply.decision === "accepted" && task.kind === "agent") window.KeiShell.toast("作業を始めました。進み具合は「作業」で見られます。"); hide(); return; }
            yes.disabled = no.disabled = false;
            note.textContent = errorText(reply?.error?.code || "host_unavailable");
        };
        yes.addEventListener("click", () => void act(() => kei.chat.task.accept(turn.turnId, select?.value ?? null)));
        no.addEventListener("click", () => void act(() => kei.chat.task.decline(turn.turnId)));
        row.append(yes, no);
        card.replaceChildren(title, body, note, row);
        card.hidden = false;
    }

    kei.chat.onTurn(({ conversationId, turn }) => {
        if (conversationId !== document.body.dataset.conversationId) return;
        if (turn?.status === "completed" && turn.task && turn.turnId !== shown) void show(turn);
        else if (turn && turn.turnId !== shown && ["queued", "running"].includes(turn.status)) hide();
    });
    kei.chat.task.onChanged(event => {
        if (event?.turnId === shown) hide();
        if (event?.auto) window.KeiShell.toast(`${event.agent || "エージェント"} で作業を始めました`);
    });
    kei.chat.onSwitched(hide);
    composer.addEventListener("submit", hide);
})();
