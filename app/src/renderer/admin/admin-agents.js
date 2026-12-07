"use strict";
// Admin: エージェント — add, edit and remove agents (Claude Code, Codex, DSH, any command) and set
// what each one may do. Nothing is applied until 変更を保存.
(function () {
    const api = window.kei?.agents;
    const $ = id => document.getElementById(id);
    if (!api || !$("agent-list")) return;
    const { errorText } = window.KeiPluginFrames;
    const { el, toast, segmented } = window.KeiAdminUi;

    const TYPES = { claude: "Claude Code", codex: "Codex", dsh: "DSH", command: "その他のコマンド" };
    const MODES = [["read-only", "読み取りのみ"], ["workspace-write", "作業フォルダのみ"], ["full-access", "PC 全体"]];
    const MODE_NOTE = {
        "read-only": "ファイルの閲覧だけができます。",
        "workspace-write": "作業フォルダの中だけ変更できます。",
        "full-access": "作業フォルダの外も変更でき、任意のコマンドを実行できます。信頼できる作業にだけ使ってください。",
    };
    const APPROVALS = [["ask", "必要なときに確認"], ["never", "確認しない"]];
    const DELEGATION = [["ask", "確認してから"], ["auto", "自動で開始"], ["off", "任せない"]];
    const DELEGATION_NOTE = {
        ask: "会話で作業を頼むと、内容を表示して「任せる」を押すまで始めません。",
        auto: "会話で頼んだ作業をすぐに始めます。「PC 全体」のエージェントと「その他のコマンド」は、自動でも確認します。",
        off: "会話から作業を提案しません。「作業」パネルからは依頼できます。",
    };
    let saved = null;       // last configuration from the host
    let draft = null;
    let dirty = false;
    let status = new Map();
    const opened = new Set();

    const clone = value => JSON.parse(JSON.stringify(value));
    function change(apply, { rerender = false } = {}) { apply(); dirty = true; if (rerender) render(); else renderBar(); }

    function uniqueId(type) {
        const base = type === "command" ? "agent" : type;
        const taken = new Set(draft.agents.map(a => a.id));
        if (type !== "command" && !taken.has(base)) return base;
        for (let i = type === "command" ? 1 : 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
    }
    function add(type) {
        const id = uniqueId(type);
        draft.agents.push({ id, type, name: TYPES[type] === "その他のコマンド" ? "新しいエージェント" : TYPES[type] + (id === type ? "" : " " + id.split("-").at(-1)), enabled: true, executable: "", args: [],
            promptVia: "stdin", model: "", workspace: "", timeoutSeconds: 600, credentialRefs: [], permission: { mode: "workspace-write", approval: "ask", network: false } });
        opened.add(id);
        change(() => {}, { rerender: true });
        $("agent-list").querySelector(`[data-agent-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
    }

    const text = (agent, key, props = {}) => el("input", { type: "text", maxlength: "1000", value: agent[key], ...props,
        oninput: event => change(() => { agent[key] = event.target.value.trim(); }) });
    const lines = (list, max) => list.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, max);
    const field = (label, control, wide = false) => el("label", { class: "field" + (wide ? " wide" : "") }, label, control);
    function picker(agent, key, what, placeholder) {
        const input = text(agent, key, { placeholder });
        const button = el("button", { type: "button", class: "ghost small", onclick: async () => {
            const reply = await api.pick(what).catch(() => null);
            if (reply?.ok) { input.value = reply.path; change(() => { agent[key] = reply.path; }); }
        } }, "参照…");
        return el("span", { class: "input-row" }, input, button);
    }
    function toggle(label, on, set) {
        return el("label", { class: "switch-row" }, el("input", { type: "checkbox", class: "grant-switch", checked: on, onchange: event => set(event.target.checked) }), label);
    }

    function permissions(agent) {
        const p = agent.permission;
        const note = el("p", { class: "note" });
        const warning = el("p", { class: "grant-warning" });
        function describe() {
            note.textContent = agent.type === "command"
                ? "Kei はこのプログラムの動作を制限できません。選んだ値は引数の {permission} に入ります。"
                : MODE_NOTE[p.mode] + (agent.type === "dsh" ? " DSH は実行中の確認に対応していないため、範囲外の操作は自動で拒否されます。"
                    : p.approval === "ask" ? " それ以外の操作は、そのつど内容を表示して確認します。" : p.mode === "full-access" ? "" : " それ以外の操作は自動で拒否します。");
            const risky = p.mode === "full-access" || agent.type === "command";
            warning.hidden = !risky;
            warning.textContent = p.mode === "full-access" && (p.approval === "never" || agent.type === "dsh" || agent.type === "command")
                ? "注意：確認なしで、この PC のあらゆるファイルの変更・削除とコマンドの実行ができます。"
                : agent.type === "command" ? "注意：このプログラムは、あなたの Windows ユーザーと同じ権限で動きます。"
                : "注意：許可した操作は作業フォルダの外にも影響します。";
        }
        const set = (key, value) => change(() => { p[key] = value; describe(); });
        describe();
        return el("div", { class: "agent-permissions" }, el("h3", { text: "権限" }),
            segmented("変更できる範囲", MODES, p.mode, value => set("mode", value)),
            ["claude", "codex"].includes(agent.type) ? segmented("操作の確認", APPROVALS, p.approval, value => set("approval", value)) : null,
            ["claude", "codex"].includes(agent.type) ? toggle(agent.type === "claude" ? "Web の検索と閲覧を許可する" : "ネットワーク接続を許可する", p.network, value => set("network", value)) : null,
            note, warning);
    }

    function editor(agent) {
        const command = agent.type === "command";
        const detected = saved?.detected?.[agent.type]?.[0];
        return el("div", { class: "agent-editor" },
            el("div", { class: "form-grid" },
                field("名前", text(agent, "name", { maxlength: "60" })),
                field("モデル（空欄で既定）", text(agent, "model", { maxlength: "120", placeholder: agent.type === "claude" ? "例：sonnet" : agent.type === "dsh" ? "flash / pro" : "" })),
                field(command ? "プログラム" : "プログラム（空欄で自動検出）", picker(agent, "executable", "program", detected || (command ? "例：C:\\Tools\\my-agent.exe" : "自動検出")), true),
                field("作業フォルダ（空欄で Kei の作業フォルダ）", picker(agent, "workspace", "folder", saved?.workspace || ""), true),
                command ? field("引数（1 行に 1 つ。{prompt} {workspace} {model} {permission} が使えます）", el("textarea", { rows: "3", oninput: event => change(() => { agent.args = lines(event.target.value, 40); }) }, agent.args.join("\n")), true) : null,
                command ? field("依頼の渡し方", el("select", { onchange: event => change(() => { agent.promptVia = event.target.value; }) },
                    el("option", { value: "stdin", selected: agent.promptVia === "stdin" }, "標準入力"), el("option", { value: "argument", selected: agent.promptVia === "argument" }, "引数の {prompt}"))) : null,
                field("制限時間（秒）", el("input", { type: "number", min: "10", max: "3600", value: String(agent.timeoutSeconds), oninput: event => change(() => { agent.timeoutSeconds = Number.parseInt(event.target.value, 10) || 0; }) })),
                field("渡す API キーの参照名（カンマ区切り）", el("input", { type: "text", value: agent.credentialRefs.join(", "), placeholder: "例：ANTHROPIC_API_KEY",
                    oninput: event => change(() => { agent.credentialRefs = event.target.value.split(/[,\s]+/).filter(Boolean).slice(0, 8); }) }))),
            permissions(agent),
            el("div", { class: "row" }, el("button", { type: "button", class: "danger small", onclick: () => change(() => {
                draft.agents = draft.agents.filter(a => a !== agent);
                if (draft.defaultAgent === agent.id) draft.defaultAgent = "";
            }, { rerender: true }) }, "このエージェントを外す")));
    }

    function card(agent) {
        const live = status.get(agent.id);
        const [label, tone] = !agent.enabled ? ["無効", "off"] : !live ? ["未保存", "warn"] : live.available ? ["利用可", "on"] : [errorText(live.reason).split("。")[0], "bad"];
        const details = el("details", { class: "agent-details", open: opened.has(agent.id) },
            el("summary", {}, "設定と権限"), editor(agent));
        details.addEventListener("toggle", () => { if (details.open) opened.add(agent.id); else opened.delete(agent.id); });
        return el("article", { class: "card agent-card", dataset: { agentId: agent.id, state: tone } },
            el("div", { class: "agent-head" },
                el("div", { class: "agent-title" }, el("span", { class: "plugin-name", text: agent.name }), el("span", { class: "plugin-id", text: TYPES[agent.type] ?? agent.type })),
                el("span", { class: `badge ${tone}`, text: label }),
                toggle("使う", agent.enabled, value => change(() => { agent.enabled = value; }, { rerender: true }))),
            el("div", { class: "chips" },
                el("span", { class: `chip ${agent.permission.mode === "full-access" ? "danger" : "on"}`, text: MODES.find(([id]) => id === agent.permission.mode)[1] }),
                ["claude", "codex"].includes(agent.type) ? el("span", { class: "chip", text: APPROVALS.find(([id]) => id === agent.permission.approval)[1] }) : null,
                agent.permission.network ? el("span", { class: "chip", text: "ネットワーク可" }) : null),
            details);
    }

    function renderBar() {
        $("agent-save-bar").hidden = !dirty;
    }
    function render() {
        if (!draft) return;
        $("agent-delegation").replaceChildren(
            segmented("会話から作業を任せる", DELEGATION, draft.delegation, value => change(() => { draft.delegation = value; }, { rerender: true })),
            el("p", { class: "note", text: DELEGATION_NOTE[draft.delegation] }),
            el("label", { class: "field" }, "おもに使うエージェント", el("select", { onchange: event => change(() => { draft.defaultAgent = event.target.value; }) },
                el("option", { value: "" }, "ケイに任せる"), ...draft.agents.map(a => el("option", { value: a.id, selected: a.id === draft.defaultAgent }, a.name)))));
        $("agent-list").replaceChildren(...draft.agents.map(card));
        $("agent-empty").hidden = draft.agents.length > 0;
        $("agent-error").textContent = saved?.error ? "保存されたエージェント設定を読み込めませんでした。設定し直して保存してください。" : "";
        renderBar();
    }

    async function save() {
        $("agent-save").disabled = true;
        const reply = await api.save({ agents: draft.agents, delegation: draft.delegation, defaultAgent: draft.defaultAgent }).catch(() => null);
        $("agent-save").disabled = false;
        if (!reply?.ok) { toast(errorText(reply?.error?.code)); return; }
        dirty = false;
        await refresh();
        toast("エージェントの設定を保存しました");
    }

    let sequence = 0;
    async function refresh() {
        const mine = ++sequence;
        const [config, list] = await Promise.all([api.get().catch(() => null), window.kei.executors.list().catch(() => null)]);
        if (mine !== sequence) return;
        if (!config?.ok) { if (!draft) $("agent-empty").textContent = "Kei ホストに接続すると表示します。"; return; }
        saved = config.value;
        status = new Map((list?.ok ? list.executors : []).map(e => [e.id, e]));
        $("agent-empty").textContent = "エージェントがありません。上のボタンから追加してください。";
        if (!dirty) draft = clone({ agents: saved.agents, delegation: saved.delegation, defaultAgent: saved.defaultAgent });
        render();
    }
    for (const button of $("agent-add").querySelectorAll("button[data-type]")) button.addEventListener("click", () => { if (draft) add(button.dataset.type); });
    $("agent-save").addEventListener("click", save);
    $("agent-revert").addEventListener("click", () => { dirty = false; draft = null; void refresh(); });
    window.kei.onStatus(s => { if (s.connected) void refresh(); });
    $("refresh").addEventListener("click", refresh);
    void refresh();
})();
