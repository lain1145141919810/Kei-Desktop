"use strict";
// Admin: モデル — per-capability provider selection for the Round 11 model registry
// (docs/model-providers.md). Uses only the admin bridge (list / select). Credentials are
// environment-variable names; values never reach this window.

(function () {
    const api = window.kei?.models;
    const $ = id => document.getElementById(id);
    if (!api || !$("models")) return;

    const CAPS = {
        chat: { name: "会話", sub: "Chat · ケイの返答", icon: '<path d="M5 6h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H10l-5 4v-4H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/>' },
        tts: { name: "音声合成", sub: "TTS · ケイの声", icon: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/>' },
        asr: { name: "音声認識", sub: "ASR · あなたの声を文字に", icon: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>' },
        vision: { name: "画像理解", sub: "Vision · 画面やファイルを見る", icon: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>' },
        embedding: { name: "埋め込み", sub: "Embedding · 記憶と検索", icon: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="9" cy="18" r="2"/><path d="M8 7l8 1M7.5 8l1.2 8M10.8 17l6-7.5"/>' },
    };
    const STATE = {
        ready: ["準備完了", "on"], unavailable: ["利用不可", "bad"], credential_unavailable: ["認証情報なし", "warn"], none: ["未選択", "off"],
    };
    const ERRORS = {
        model_unavailable: "このプロバイダーは使えません。プラグインを有効にし、権限を許可してください。",
        model_credential_reference_invalid: "認証情報の参照は環境変数名で入力してください（必要なプロバイダーのみ）。",
        model_selection_invalid: "選択内容が正しくありません。",
        model_capability_unknown: "不明な機能です。",
        forbidden: "このウィンドウからは変更できません。",
    };

    function el(tag, props = {}, ...children) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(props)) {
            if (value === undefined || value === null || value === false) continue;
            if (key === "class") node.className = value;
            else if (key === "text") node.textContent = value;
            else if (key === "dataset") Object.assign(node.dataset, value);
            else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
            else node.setAttribute(key, value === true ? "" : value);
        }
        node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
        return node;
    }
    const icon = path => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.innerHTML = path; return s; };
    let toastTimer;
    function toast(text) {
        const node = $("toast");
        node.textContent = text;
        node.classList.add("visible");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => node.classList.remove("visible"), 3600);
    }

    const chat = window.KeiChatModels;
    const backend = capability => (capability === "chat" ? chat : api);
    let registry = null;    // as the host lists it
    let data = null;        // with the chat models beside the others
    const take = next => { if (next) registry = next; if (registry) data = chat ? chat.view(registry) : registry; };
    // A model the user added is shown by its name; its ID is internal.
    const customOf = (pluginId, model) => pluginId === "user.models" ? (data?.custom || []).find(item => item.id === model) : null;
    const label = (pluginId, model) => customOf(pluginId, model)?.name ?? model;
    const drafts = {}; // capability -> { key, credentialRef } kept across refreshes while editing

    function card(capability) {
        const meta = CAPS[capability] || { name: capability, sub: "", icon: "" };
        const providers = (data.providers || []).filter(p => p.capability === capability);
        const selection = data.selections?.[capability] || null;
        const [stateText, tone] = STATE[selection?.state || "none"] || STATE.unavailable;
        const current = selection ? providers.find(p => p.pluginId === selection.pluginId) : null;

        const select = el("select", { "aria-label": `${meta.name}のプロバイダー`, dataset: { capability, role: "select" } },
            el("option", { value: "" }, providers.some(p => p.models.length) ? "選んでください" : "モデルがありません"));
        for (const provider of providers) {
            for (const model of provider.models) {
                select.append(el("option", { value: `${provider.pluginId}\u0000${model}`, disabled: !provider.enabled },
                    `${provider.name} — ${label(provider.pluginId, model)}${provider.enabled ? "" : "（無効）"}`));
            }
        }
        const draft = drafts[capability];
        select.value = draft?.key ?? (selection ? `${selection.pluginId}\u0000${selection.model}` : "");
        const cred = el("input", { type: "text", maxlength: "128", placeholder: "例：KEI_SPEECH_TOKEN", "aria-label": `${meta.name}の認証情報の参照（環境変数名）`, value: draft?.credentialRef ?? selection?.credentialRef ?? "", dataset: { role: "cred" } });
        const credField = el("label", { class: "field" }, "認証情報の参照（環境変数名）", cred);
        const chosen = () => {
            const [pluginId, model] = select.value.split("\u0000");
            return { provider: providers.find(p => p.pluginId === pluginId), pluginId, model };
        };
        const hint = el("p", { class: "model-hint", role: "status" });
        const save = el("button", { type: "button", class: "small", dataset: { role: "save" } }, "保存");
        const clear = el("button", { type: "button", class: "ghost small", disabled: !selection || saving.has(capability), dataset: { role: "clear" } }, "選択を解除");
        // Save is enabled only for a complete choice that differs from what is stored; the hint
        // says why it is not (nothing chosen, missing credential reference, unchanged).
        const sync = () => {
            const { provider, pluginId, model } = chosen();
            const needsCred = Boolean(provider?.requiresCredential);
            credField.hidden = !needsCred;
            const ref = needsCred ? cred.value.trim() : null;
            const unchanged = selection && selection.pluginId === pluginId && selection.model === model && (selection.credentialRef || null) === (ref || null);
            const why = saving.has(capability) ? "保存しています…"
                : !providers.length ? ""
                : capability === "chat" && !providers[0].models.length ? "「＋ モデルを追加」から登録してください。"
                : !providers.some(p => p.enabled) ? "対応するプラグインが無効です。プラグインを有効にすると選べます。"
                : !provider ? "プロバイダーとモデルを選ぶと保存できます。"
                : needsCred && !ref ? "このプロバイダーには認証情報の参照（環境変数名）が必要です。"
                : unchanged ? "" : "未保存の変更があります。";
            save.disabled = saving.has(capability) || !provider || (needsCred && !ref) || Boolean(unchanged);
            save.textContent = saving.has(capability) ? "保存中…" : "保存";
            hint.textContent = why;
            hint.dataset.tone = why === "未保存の変更があります。" ? "pending" : "";
        };
        sync();
        const remember = () => { drafts[capability] = { key: select.value, credentialRef: cred.value }; };
        select.addEventListener("change", () => { remember(); sync(); });
        cred.addEventListener("input", () => { remember(); sync(); });
        save.addEventListener("click", async () => {
            const { provider, pluginId, model } = chosen();
            if (!provider) { toast("プロバイダーとモデルを選んでください。"); return; }
            const ref = provider.requiresCredential ? cred.value.trim() : null;
            if (provider.requiresCredential && !ref) { toast("このプロバイダーには認証情報の参照（環境変数名）が必要です。"); return; }
            await apply(capability, { pluginId, model, credentialRef: ref }, `${meta.name}：${provider.name} — ${label(pluginId, model)} を選びました`);
        });
        clear.addEventListener("click", () => apply(capability, { pluginId: null }, `${meta.name}の選択を解除しました`));

        return el("article", { class: "card model-card", dataset: { capability, state: selection?.state || "none" } },
            el("div", { class: "model-head" },
                el("span", { class: "model-icon" }, icon(meta.icon)),
                el("div", { class: "model-title" }, el("h2", { text: meta.name }), el("small", { text: meta.sub })),
                el("span", { class: `badge ${tone}`, text: stateText })),
            el("p", { class: "model-current" }, selection
                ? `${current?.name || selection.pluginId} — ${label(selection.pluginId, selection.model)}${selection.credentialRef ? ` · 認証：${selection.credentialRef}` : ""}`
                : "まだ選ばれていません。"),
            el("label", { class: "field" }, "プロバイダーとモデル", select),
            credField,
            el("div", { class: "row" }, save, clear, hint),
            window.KeiCustomModels?.section(capability, data, custom));
    }
    // Used by the add/edit form of each card.
    const custom = {
        changed(capability, next) { take(capability === "chat" ? null : next); render(); },
        backend,
        use: (capability, id, name) => apply(capability, { pluginId: "user.models", model: id, credentialRef: null }, `${CAPS[capability]?.name}：${name} を使います`),
        render: () => render(),
    };

    const saving = new Set();
    async function apply(capability, selection, done) {
        if (saving.has(capability)) return; // a double click sends one request
        saving.add(capability);
        render();
        const reply = await backend(capability).select(capability, selection).catch(() => null);
        saving.delete(capability);
        if (!reply?.ok) { render(); toast(ERRORS[reply?.error?.code] || `変更できませんでした（${reply?.error?.code || "error"}）`); return; }
        delete drafts[capability];
        take(capability === "chat" ? null : reply.value);
        render();
        toast(done);
    }

    function render() {
        const list = $("model-list");
        if (!data) return;
        const caps = Array.isArray(data.capabilities) ? data.capabilities : Object.keys(CAPS);
        // Keep keyboard focus on the same control of the same card across re-renders.
        const active = list.contains(document.activeElement) ? document.activeElement : null;
        const focus = active ? [active.closest(".model-card")?.dataset.capability, active.dataset.role] : null;
        list.replaceChildren(...caps.map(card));
        if (focus?.[0]) {
            const cardNode = list.querySelector(`.model-card[data-capability="${CSS.escape(focus[0])}"]`);
            let target = focus[1] ? cardNode?.querySelector(`[data-role="${focus[1]}"]`) : null;
            if (!target || target.disabled || target.closest("[hidden]")) target = cardNode?.querySelector('[data-role="select"]');
            target?.focus({ preventScroll: true });
        }
        const ready = caps.filter(c => data.selections?.[c]?.state === "ready").length;
        $("model-summary").textContent = `${caps.length} 種類 · 準備完了 ${ready} · プロバイダー ${new Set((data.providers || []).map(p => p.pluginId)).size} 件`;
        $("model-error").textContent = data.error ? "保存された選択を読み込めませんでした。もう一度選び直してください。" : "";
    }

    // DEF-01: only the newest request may render, so a failure that was sent before the host
    // came up can never overwrite the reply that arrived after it connected.
    let listSeq = 0;
    async function refresh() {
        const seq = ++listSeq;
        const [reply] = await Promise.all([api.list().catch(() => null), chat?.refresh()]);
        if (seq !== listSeq) return;
        if (!reply?.ok) {
            if (data) {
                // Keep the last known cards (and keyboard focus); say they are waiting.
                $("model-summary").textContent = "接続待ち · 再接続すると自動で更新します";
                return;
            }
            $("model-summary").textContent = "";
            $("model-list").replaceChildren(el("p", { class: "empty", role: "status",
                text: "Kei ホストに接続できないため、モデルを表示できません。接続すると自動で読み込みます。" }));
            return;
        }
        take(reply.value);
        // A form the user is filling in is not rebuilt under them.
        if (!window.KeiCustomModels?.editing()) render();
    }

    window.kei.chatConfig?.onChanged?.(() => refresh());
    window.kei.plugins?.onChanged?.(() => refresh());
    $("refresh")?.addEventListener("click", refresh);
    refresh();

    // DEF-01: Admin opened before the host bound (KEI_OPEN_ADMIN=1) used to keep the error
    // until 今すぐ更新. Reload both panels whenever the host (re)connects, and mark them as
    // waiting when it drops. Unsaved chat edits survive (renderChatConfig honours chatDirty).
    let hostConnected = null;
    function onHostStatus(status) {
        const connected = Boolean(status?.connected);
        if (connected === hostConnected) return;
        const first = hostConnected === null;
        hostConnected = connected;
        // Any observed "connected" reloads (the broadcast may beat the initial status() reply);
        // the first "disconnected" needs nothing, the startup load above already failed visibly.
        if (connected || !first) {
            void refresh();
        }
    }
    window.kei.onStatus?.(onHostStatus);
    window.kei.status?.().then(reply => { if (reply?.ok) onHostStatus(reply.status); }).catch(() => {});
})();
