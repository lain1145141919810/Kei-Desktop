"use strict";
// The capture chooser owns UI consent. This controller never requests a source, image, or description.
(function () {
    const SETTLE = 120000;
    const MIN_INTERVAL = 600000;
    const QUIET_AFTER_TALK = 90000;
    const MAX_AGE = 60000;

    function controller({ now, schedule, cancelTimer, bridge, busy, status, comment, stopComment }) {
        let enabled = false;
        let synced = false;
        let enabledAt = 0;
        let lastTalk = -Infinity;
        let lastAsk = -Infinity;
        let capture = null;
        let installed = false;
        let version = 0;
        let preferenceVersion = 0;
        let pending = false;
        let lastChecked = 0;
        let lastState = "";
        let timer;

        function invalidate() {
            version++;
            pending = false;
            lastChecked = 0;
            lastState = "";
            stopComment();
        }

        function wait(code, afterMs) {
            status(code);
            if (afterMs !== undefined) timer = schedule(check, Math.max(1, afterMs));
        }

        async function check() {
            cancelTimer(timer);
            if (!enabled) return wait("off");
            if (!installed) return wait("plugin");
            if (!capture?.active) return wait("capture");
            if (!bridge || !synced) return wait("bridge");
            if (pending) return wait("pending");
            const current = now();
            const stamp = Number(capture.lastCapture);
            if (!stamp || stamp > current || current - stamp >= MAX_AGE) return wait("fresh");
            const settle = enabledAt + SETTLE - current;
            if (settle > 0) return wait("settle", Math.min(settle, MAX_AGE - (current - stamp)));
            const pause = lastTalk + QUIET_AFTER_TALK - current;
            if (pause > 0) return wait("quiet", Math.min(pause, MAX_AGE - (current - stamp)));
            if (busy()) return wait("busy", 1500);
            const cooldown = lastAsk + MIN_INTERVAL - current;
            if (cooldown > 0) return wait(lastState || "cooldown", Math.min(cooldown, MAX_AGE - (current-stamp)));
            if (lastChecked === stamp) return wait(lastState || "fresh", MAX_AGE - (current-stamp));

            pending = true;
            const previousAsk = lastAsk;
            lastAsk = current;
            lastChecked = stamp;
            const generation = version;
            wait("pending");
            let result;
            try { result = await bridge.request(); } catch { result = null; }
            if (generation !== version) return;
            pending = false;
            if (!enabled || !capture?.active || now() - stamp >= MAX_AGE || busy()) return void check();
            if (result?.state === "comment" || result?.state === "silent") {
                lastAsk = current;
                const line = result.text;
                if (result.state === "comment" && typeof line === "string" && line.trim() &&
                    !line.includes("[[SILENT]]") && capture.lastCapture === stamp) {
                    const spoken = typeof result.spokenReply === "string" && !result.spokenReply.includes("[[SILENT]]") ? result.spokenReply : "";
                    comment(line, spoken);
                }
                lastState = "cooldown";
            } else {
                if (result?.attempted === false) lastAsk = previousAsk;
                const reasons = { no_active_capture:"capture", no_fresh_description:"fresh",
                    cooldown:"cooldown", busy:"busy", chat_unavailable:"provider", not_enabled:"bridge",
                    unchanged:"unchanged", vision_unavailable:"vision" };
                lastState = reasons[result?.code] || "unavailable";
            }
            void check();
        }
        return {
            async enable(value) {
                enabled = Boolean(value);
                invalidate();
                synced = false;
                if (enabled) enabledAt = now();
                status(enabled ? "pending" : "off");
                const generation = ++preferenceVersion;
                try {
                    const response = await bridge?.setEnabled(enabled);
                    if (generation === preferenceVersion) synced = Boolean(bridge && response?.ok !== false);
                } catch { /* Host unavailable. Keep the stored preference. */ }
                void check();
            },
            capture(value) {
                if (Boolean(capture?.active) !== Boolean(value?.active) || capture?.source?.name !== value?.source?.name || capture?.source?.kind !== value?.source?.kind) {
                    invalidate();
                }
                capture = value;
                void check();
            },
            plugin(value) { installed = Boolean(value); void check(); },
            talk() { lastTalk = now(); invalidate(); void check(); },
            contextChanged() { lastTalk = now(); invalidate(); capture = null; void check(); },
            dispose() { enabled = false; invalidate(); cancelTimer(timer); },
        };
    }

    if (typeof module === "object" && module.exports) {
        module.exports = { controller };
        return;
    }
    const kei = window.kei;
    const captureRow = document.getElementById("capture-block");
    if (!kei || !captureRow) return;
    const row = document.createElement("div");
    row.id = "legacy-proactive-block";
    row.className = "quick-item";
    const description = document.createElement("div");
    const title = document.createElement("div");
    title.className = "quick-title";
    title.textContent = "観察中にひとこと";
    const note = document.createElement("div");
    note.id = "legacy-proactive-status";
    note.className = "popover-note";
    const privacy = document.createElement("div");
    privacy.className = "popover-note";
    privacy.textContent = "自分で選んだ画面の観察中に、視覚モデルの説明文を会話モデルに送ることがあります。";
    description.append(title, note, privacy);
    const button = document.createElement("button");
    button.id = "legacy-proactive-toggle";
    button.type = "button";
    button.className = "switch";
    button.setAttribute("role", "switch");
    button.setAttribute("aria-label", title.textContent);
    button.setAttribute("aria-describedby", note.id);
    button.append(document.createElement("i"));
    row.append(description, button);
    const details = document.getElementById("observation-settings");
    if (details) details.append(row); else captureRow.after(row);
    const labels = {
        off:"オフ", plugin:"待機中：画面観察プラグインが有効になっていません。",
        capture:"待機中：画面観察をオンにして、対象を選んでください。", bridge:"待機中：発話サービスの接続を確認してください。",
        fresh:"待機中：視覚モデルの新しい観察結果を待っています。", settle:"待機中：オンにしてから 2 分間は見守ります。",
        quiet:"待機中：会話のあと 90 秒は見守ります。", busy:"会話中は見守ります。", pending:"状態を確認しています…",
        cooldown:"待機中：発話の間隔は最短 10 分です。", provider:"待機中：会話モデルの設定を確認してください。",
        vision:"待機中：視覚モデルの設定を確認してください。", unchanged:"画面の変化を待っています。",
        unavailable:"待機中：発話サービスを利用できません。",
    };
    let ownId = null;
    const driver = controller({
        now:Date.now, schedule:setTimeout, cancelTimer:clearTimeout, bridge:kei.proactive,
        busy:()=>Boolean(document.querySelector("#user-echo.is-waiting,#character-stage.is-voicing")),
        status:code=>{note.textContent=labels[code]||labels.unavailable;},
        comment:(text,spoken)=>{
            window.KeiDialogue?.say(text, 6500);
            ownId = "proactive-" + crypto.randomUUID();
            if (spoken) window.KeiVoice?.readReply(spoken,{requestId:ownId});
        },
        stopComment:()=>{
            if (ownId && window.KeiVoice?.schedule()?.requestId === ownId) window.KeiVoice.stop();
            ownId = null;
        },
    });
    let chosen = false;
    try { chosen = localStorage.getItem("kei-proactive")==="1"; } catch {}
    function choose(on, userAction=false) {
        chosen = on;
        button.setAttribute("aria-checked",String(on));
        if (userAction) try { localStorage.setItem("kei-proactive",on?"1":"0"); } catch {}
        void driver.enable(on);
    }
    button.addEventListener("click",()=>choose(!chosen,true));
    let registryVersion=0;
    async function registry() {
        const generation=++registryVersion;
        const result=await kei.entries().catch(()=>null);
        if (generation===registryVersion) driver.plugin(result?.entries?.some(entry=>entry.pluginId==="kei.observation" && entry.id==="observation"));
    }
    kei.onEntriesChanged(registry);
    kei.capture.onStatus(value=>driver.capture(value));
    kei.chat.onTurn(({conversationId,turn})=>{
        if(turn && conversationId===document.body.dataset.conversationId) driver.talk();
    });
    kei.chat.onSwitched(()=>driver.contextChanged());
    kei.personas?.onChanged?.(()=>driver.contextChanged());
    document.getElementById("character-stage")?.addEventListener("kei:stage-character-changed",()=>driver.contextChanged());
    document.getElementById("composer")?.addEventListener("submit",()=>driver.talk());
    window.addEventListener("pagehide",()=>driver.dispose(),{once:true});
    choose(chosen);
    void registry();
    kei.capture.status().then(result=>{if(result?.ok) driver.capture(result.status);}).catch(()=>{});
})();
