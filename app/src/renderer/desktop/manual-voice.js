"use strict";
(function () {
    const input = document.querySelector("#composer-input");
    const form = document.querySelector("#composer");
    const quick = document.querySelector("#voice-block");
    const api = window.kei?.manualVoice;
    if (!api || !input || !form || !quick) return;
    const panel = document.createElement("div");
    panel.className = "quick-item";
    const title = document.createElement("div");
    title.className = "quick-title";
    const info = document.createElement("div");
    info.className = "popover-note";
    const group = document.createElement("div");
    group.append(title, info);
    panel.append(group);
    const details = document.getElementById("input-status");
    if (details) details.append(panel); else quick.after(panel);
    const badge = document.createElement("div");
    badge.id = "manual-voice-recording";
    badge.setAttribute("role","status");
    badge.hidden = true;
    document.body.append(badge);
    let lease = null;
    let userEdit = 0;
    input.addEventListener("input", () => { userEdit++; });
    window.kei.chat.onSwitched?.(() => { lease=null; badge.hidden=true; });
    function display(event) {
        const key = event.key || "F10";
        title.textContent = "音声入力 · " + key;
        const messages = {
            starting:"準備中…", idle:"手動：一度押すと録音、もう一度押すと終了（最大16秒）",
            conflict:key + " は別のアプリが使用中です。旧版を閉じると再登録します。",
            unavailable:"ホスト接続と会話の準備を確認してください。",
            preparing:"入力デバイスを準備中…", recording:"録音中 · " + key + " で終了",
            finishing:"録音を終了中…", transcribing:"ローカル音声認識中…",
            "asr-unavailable":"管理 → モデル でローカルの SenseVoice を選択してください。",
            empty:"聞き取れる音声がありませんでした。",
            "recognition-failed":"音声を認識できませんでした。モデル設定を確認してください。",
            "capture-failed":"マイク入力が使用できないか、音声が記録されませんでした。",
        };
        info.textContent = messages[event.state] || "";
        badge.hidden = !["recording","finishing","transcribing","preparing"].includes(event.state);
        if (!badge.hidden) badge.textContent = info.textContent;
        if (event.state.endsWith("failed") || event.state==="asr-unavailable" || event.state==="empty") {
            window.KeiShell?.toast?.(info.textContent);
        }
    }
    api.onEvent(event => {
        if (event.kind === "state") {display(event);return;}
        if (!event.conversationId || event.conversationId !== document.body.dataset.conversationId) return;
        if (event.kind === "started") {
            lease={ticket:event.ticket, draft:input.value, edit:userEdit};
            return;
        }
        if (event.kind !== "transcript" || lease?.ticket !== event.ticket || typeof event.text !== "string") return;
        const start=lease;
        lease=null;
        const current=input.value;
        const text=event.text.trim();
        const merged = current ? current + (/\s$/.test(current) ? "" : " ") + text : text;
        if (!text || merged.length > 4000) {window.KeiShell?.toast?.("入力欄の文字数を確認してください。");return;}
        const maySubmit = !start.draft && !current && start.edit===userEdit &&
            !["running","queued","unconfirmed"].includes(document.querySelector("#subtitle")?.dataset.replyStatus);
        input.value=merged;
        input.dispatchEvent(new Event("input",{bubbles:true}));
        if (!maySubmit) {window.KeiShell?.toast?.("認識結果を入力欄に追加しました。");return;}
        form.dataset.manualVoiceTicket=event.ticket;
        try {form.requestSubmit();} finally {delete form.dataset.manualVoiceTicket;}
    });
    api.status().then(response=>{if(response?.ok)display(response.value);}).catch(()=>{});
})();
