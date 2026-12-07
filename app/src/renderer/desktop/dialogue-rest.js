"use strict";
// The dialogue box fades out once a conversation is over: after the voice has finished and there
// has been time to read. It never hides while Kei is thinking or speaking, while the pointer,
// keyboard focus or a text selection is on it, or while something needs an answer.
(function (root) {
    const SPEEDS = { short: .6, normal: 1, long: 2, always: Infinity };

    function readingMs(text, speed = "normal") {
        const factor = SPEEDS[speed] ?? 1;
        return factor === Infinity ? Infinity : Math.round(Math.min(26000, 5000 + 130 * String(text || "").length) * factor);
    }

    // Pure state: what is shown (key), until when, and whether it is resting.
    class RestState {
        constructor(now = () => Date.now()) { this.now = now; this.key = ""; this.restedKeys = []; this.rested = false; this.deadline = Infinity; this.lastHeld = null; }
        show(key, text, speed, { old = false } = {}) {
            if (key === this.key && !old) return;
            this.key = key;
            this.lastHeld = null;
            // Content the user already let go (or that is from an earlier session) stays away.
            this.rested = old || this.restedKeys.includes(key);
            if (this.rested) this.#remember(key);
            this.deadline = this.now() + readingMs(text, speed);
        }
        #remember(key) { this.restedKeys = [...this.restedKeys.filter(k => k !== key), key].slice(-20); }
        wake(text, speed) { this.rested = false; this.restedKeys = this.restedKeys.filter(k => k !== this.key); this.lastHeld = null; this.deadline = this.now() + readingMs(text, speed); }
        tick(held, speed = "normal") {
            if (this.rested || !this.key) return this.rested;
            if (held) this.lastHeld = this.now();
            const factor = SPEEDS[speed] ?? 1;
            const until = Math.max(this.deadline, this.lastHeld === null ? 0 : this.lastHeld + 3500 * factor);
            if (factor === Infinity || held || this.now() < until) return false;
            this.rested = true;
            this.#remember(this.key);
            return true;
        }
    }
    if (typeof module === "object" && module.exports) { module.exports = { RestState, readingMs }; return; }

    const $ = id => document.getElementById(id);
    const column = $("subtitle-container"), subtitle = $("subtitle"), echo = $("user-echo"), line = $("subtitle-chinese"), composer = $("composer");
    if (!column || !subtitle || !composer) return;
    const state = new RestState();
    let speed = "normal";
    try { const saved = localStorage.getItem("kei-dialogue-rest"); if (Object.hasOwn(SPEEDS, saved)) speed = saved; } catch { /* default */ }
    let fullText = "";
    let first = true;

    const recall = document.createElement("button");
    recall.id = "dialogue-recall";
    recall.type = "button";
    recall.className = "sheet-tool";
    recall.textContent = "直前の会話";
    recall.hidden = true;
    composer.before(recall);
    recall.addEventListener("click", () => { state.wake(fullText, speed); paint(); $("composer-input")?.focus({ preventScroll: true }); });

    function paint() {
        for (const node of [subtitle, echo]) node.classList.toggle("is-rested", state.rested);
        document.body.classList.toggle("dialogue-rested", state.rested || !subtitle.classList.contains("visible"));
        recall.hidden = !(state.rested && fullText);
    }
    function held() {
        const schedule = root.KeiVoice?.schedule?.();
        if (schedule && ["synthesizing", "playing"].includes(schedule.state)) return true;
        if (echo.classList.contains("is-waiting") || $("composer-status")?.dataset.tone === "error") return true;
        if (document.hidden || $("task-answer")?.hidden === false || $("task-proposal")?.hidden === false) return true;
        if (subtitle.matches(":hover") || echo.matches(":hover") || subtitle.contains(document.activeElement)) return true;
        const selection = document.getSelection?.();
        return Boolean(selection && !selection.isCollapsed && subtitle.contains(selection.anchorNode));
    }
    document.addEventListener("kei:dialogue-rendered", event => {
        fullText = event.detail?.text ?? line.textContent; // the spoken view may show one sentence only
        const aside = subtitle.classList.contains("is-aside");
        const waiting = echo.classList.contains("is-waiting");
        const key = fullText || waiting ? JSON.stringify([aside ? "aside" : subtitle.dataset.requestId || "", $("user-echo-text")?.textContent, waiting, fullText]) : "";
        if (key === state.key) { paint(); return; }
        // The reply restored from the last session is in 履歴; it does not open by itself.
        const restored = first && !aside && !waiting && Boolean(fullText);
        if (fullText && !aside) first = false;
        if (waiting) first = false;
        // A greeting or timer line in between never brings an already finished reply back.
        state.show(key, fullText, speed, { old: restored });
        paint();
    });
    root.KeiVoice?.onSchedule?.(() => { if (held() && state.rested && root.KeiVoice.schedule()?.replayOf) state.wake(fullText, speed); paint(); });
    setInterval(() => { const before = state.rested; if (state.tick(held(), speed) !== before) paint(); }, 400);

    // ---- 詳細設定
    const settings = $("input-status");
    if (settings) {
        const block = document.createElement("section");
        block.className = "quick-block";
        block.innerHTML = '<h2>会話の表示</h2><div class="segmented" id="dialogue-rest-speed" role="group" aria-label="会話が終わったあと閉じるまで">'
            + '<button type="button" data-speed="short">早め</button><button type="button" data-speed="normal">標準</button><button type="button" data-speed="long">ゆっくり</button><button type="button" data-speed="always">閉じない</button></div>'
            + '<p class="popover-note">会話が終わって読み終わる頃に、会話ウィンドウを静かに閉じます。履歴にはすべて残ります。</p>';
        settings.before(block);
        const group = block.querySelector(".segmented");
        const sync = () => { for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.speed === speed)); };
        group.addEventListener("click", event => {
            const chosen = event.target.closest("button[data-speed]");
            if (!chosen) return;
            speed = chosen.dataset.speed;
            try { localStorage.setItem("kei-dialogue-rest", speed); } catch { /* session only */ }
            state.wake(fullText, speed);
            paint();
            sync();
        });
        sync();
    }
    paint();
    root.KeiDialogueRest = { snapshot: () => ({ rested: state.rested, speed, key: state.key }) };
})(typeof window === "object" ? window : globalThis);
