"use strict";
// UI for an approved utterance. It never asks a provider to repeat a conversation.
(function () {
    const voice = window.KeiVoice;
    const subtitle = document.getElementById("subtitle");
    const line = document.getElementById("subtitle-chinese");
    if (!voice || !subtitle || !line) return;
    const controls = document.createElement("div");
    controls.className = "subtitle-controls";
    const button = (id, label, icon) => {
        const b = document.createElement("button");
        b.id = id; b.type = "button"; b.className = "subtitle-tool";
        b.title = label; b.setAttribute("aria-label", label); b.textContent = icon;
        b.hidden = true; controls.append(b); return b;
    };
    const stop = button("subtitle-stop", "読み上げを止める（Esc）", "■");
    const replay = button("subtitle-replay", "この返事をもう一度聞く", "↻");
    const showAll = button("subtitle-show-all", "返事の全文を表示する", "全文");
    subtitle.append(controls);
    let original = line.textContent;
    let requestId = subtitle.dataset.requestId || "";
    let expanded = false;
    let playbackId = null;
    let frame = 0;
    let lastPaint = 0;
    let segmentId = null;
    let reservedText = "", reservedWidth = 0;
    function reserveFullText() {
        const width = line.clientWidth;
        if (!requestId || !original || !width) { line.style.height = ""; reservedText = ""; return; }
        if (reservedText === original && reservedWidth === width) return;
        const style = getComputedStyle(line), measure = document.createElement("div");
        Object.assign(measure.style, { position: "fixed", left: "-10000px", top: "0", visibility: "hidden", width: width + "px",
            font: style.font, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, overflowWrap: "anywhere", whiteSpace: style.whiteSpace });
        measure.setAttribute("aria-hidden", "true"); measure.textContent = original; document.body.append(measure);
        const height = Math.min(parseFloat(style.fontSize) * 7, Math.ceil(measure.getBoundingClientRect().height));
        measure.remove(); line.style.height = height + "px"; reservedText = original; reservedWidth = width;
    }
    function put(text) { if (line.textContent !== text) line.textContent = text; }
    function update(timestamp) {
        frame = 0;
        if (Number.isFinite(timestamp) && timestamp - lastPaint < 32) { frame = requestAnimationFrame(update); return; }
        lastPaint = performance.now();
        const schedule = voice.schedule();
        const matches = requestId && (schedule?.requestId === requestId || schedule?.replayOf === requestId);
        const speaking = matches && ["synthesizing", "playing"].includes(schedule.state);
        if (matches && schedule.playbackId !== playbackId) {
            playbackId = schedule.playbackId; expanded = false; segmentId = null;
            reserveFullText();
        }
        stop.hidden = !speaking;
        replay.hidden = speaking || !voice.canReplay(requestId);
        // Preserve translations or other approved display text if it differs from the spoken line.
        const segmented = speaking && !expanded && original.trim() === schedule.text.trim();
        showAll.hidden = !segmented;
        controls.hidden = stop.hidden && replay.hidden && showAll.hidden;
        if (subtitle.classList.contains("has-voice-controls") === controls.hidden) subtitle.classList.toggle("has-voice-controls", !controls.hidden);
        if (segmented) {
            const now = voice.audioTime();
            const piece = schedule.segments.find(s => Number.isFinite(now) && now >= s.start && now < s.end);
            if (piece) {
                put(piece.text);
                if (segmentId !== piece.segmentId) { segmentId = piece.segmentId; line.scrollTop = 0; }
            } else if (schedule.state === "synthesizing") put(original);
            if (subtitle.getAttribute("aria-live") !== "off") subtitle.setAttribute("aria-live", "off");
        } else {
            put(original);
            if (subtitle.getAttribute("aria-live") !== "polite") subtitle.setAttribute("aria-live", "polite");
        }
        if (speaking) frame = requestAnimationFrame(update);
    }
    function refresh() { if (frame) cancelAnimationFrame(frame); update(); }
    function expand() { expanded = true; refresh(); }
    stop.addEventListener("click", () => { voice.stop(); refresh(); replay.focus({ preventScroll: true }); });
    replay.addEventListener("click", () => { void voice.replay(requestId); });
    showAll.addEventListener("click", expand);
    line.addEventListener("click", expand);
    document.addEventListener("kei:dialogue-rendered", () => {
        const next = subtitle.dataset.requestId || "";
        if (next !== requestId) { expanded = false; playbackId = null; }
        requestId = next; original = line.textContent; refresh();
        if (!requestId) reserveFullText();
    });
    new ResizeObserver(() => { if (reservedText && line.clientWidth !== reservedWidth) reserveFullText(); }).observe(line);
    voice.onSchedule(refresh);
    refresh();
})();
