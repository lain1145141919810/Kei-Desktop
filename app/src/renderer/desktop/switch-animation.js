"use strict";
// Loading animation while the character model is changed (Live2D ⇄ VRM, or another VRM). The look is the
// user's: a built-in style or an own video / image, the text, and how long it stays at least.
(function () {
    const stage = document.getElementById("character-stage");
    const controls = document.getElementById("character-controls");
    const bridge = window.kei?.presentation;
    if (!stage || !controls) return;
    const STYLES = { halo: "光輪", pulse: "波紋", bars: "ライン", media: "自分の動画・画像", off: "なし" };
    const DEFAULTS = { style: "halo", text: "", seconds: 1.2 };
    let prefs = { ...DEFAULTS };
    try {
        const saved = JSON.parse(localStorage.getItem("kei-switch-animation") || "{}");
        if (Object.hasOwn(STYLES, saved.style)) prefs.style = saved.style;
        if (typeof saved.text === "string") prefs.text = saved.text.slice(0, 40);
        if (saved.seconds >= 0 && saved.seconds <= 8) prefs.seconds = Number(saved.seconds);
    } catch { /* defaults */ }
    const save = () => { try { localStorage.setItem("kei-switch-animation", JSON.stringify(prefs)); } catch { /* session only */ } };
    const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text) n.textContent = text; return n; };

    const overlay = el("div");
    overlay.id = "switch-overlay";
    overlay.hidden = true;
    overlay.setAttribute("role", "status");
    const art = el("div", "switch-art"), caption = el("div", "switch-text");
    overlay.append(art, caption);
    document.getElementById("window").append(overlay);

    // ---- what is shown
    let media = null;       // { url, type } of the user's file, loaded ahead so it appears at once
    async function loadMedia() {
        if (media) URL.revokeObjectURL(media.url);
        media = null;
        if (prefs.style !== "media") return;
        const reply = await bridge?.asset("switching").catch(() => null);
        if (reply?.ok && reply.value?.bytes) media = { url: URL.createObjectURL(new Blob([reply.value.bytes], { type: reply.value.type })), type: reply.value.type };
    }
    function draw() {
        const style = prefs.style === "media" && !media ? "halo" : prefs.style;
        overlay.dataset.style = style;
        art.replaceChildren();
        if (style === "media") {
            const node = document.createElement(media.type.startsWith("video/") ? "video" : "img");
            if (node.tagName === "VIDEO") { node.muted = true; node.loop = true; node.playsInline = true; node.autoplay = true; }
            else node.alt = "";
            node.src = media.url;
            art.append(node);
            if (node.tagName === "VIDEO") node.play?.()?.catch?.(() => {});
        } else for (let i = 0; i < (style === "bars" ? 5 : 3); i++) art.append(el("i"));
    }
    let shownAt = 0, run = 0;
    function show(target) {
        run++;
        shownAt = performance.now();
        draw();
        caption.textContent = prefs.text.trim() || (target === "live2d" ? "Live2D に切り替えています…" : target === "vrm" ? "VRM に切り替えています…" : "モデルを読み込んでいます…");
        overlay.hidden = false;
        overlay.classList.remove("leaving");
    }
    async function hide() {
        const mine = run;
        const rest = prefs.seconds * 1000 - (performance.now() - shownAt);
        if (rest > 0) await new Promise(r => setTimeout(r, rest));
        if (mine !== run || overlay.hidden) return;
        overlay.classList.add("leaving");
        await new Promise(r => setTimeout(r, 420));
        if (mine !== run) return;
        overlay.hidden = true;
        overlay.classList.remove("leaving");
        art.replaceChildren();      // stops a video
    }
    // The first frame of the new model, and for VRM the room around it, are there before it is revealed.
    async function painted() {
        const until = performance.now() + 14000;
        const frame = () => new Promise(r => requestAnimationFrame(r));
        await frame(); await frame();
        const view = window.KeiCharacterStage?.get(stage)?.snapshot?.();
        // Not before the room stands behind her in its own light: no still picture and no change of look in between.
        const canvas = () => stage.querySelector("canvas.character-canvas[data-kind=\"vrm\"]");
        while (view?.model === "vrm" && canvas()?.classList.contains("kei-warming") && performance.now() < until) await frame();
    }

    // ---- when: the stage disables its model buttons for exactly as long as it loads
    const buttons = [...controls.querySelectorAll("[data-character-model]")];
    let target = null, first = true, loading = false;
    for (const b of buttons) b.addEventListener("click", () => { target = b.dataset.characterModel; }, true);
    const wanted = () => prefs.style !== "off" && !document.body.classList.contains("native-compact");
    async function changed() {
        const busy = buttons.length > 0 && buttons.every(b => b.disabled);
        if (busy === loading) return;
        loading = busy;
        if (busy) {
            if (!first && wanted()) show(target);
            return;
        }
        // The opening screen already covers the very first model.
        first = false;
        target = null;
        if (overlay.hidden) return;
        await painted();
        if (!loading) await hide();
    }
    const observer = new MutationObserver(() => void changed());
    for (const b of buttons) observer.observe(b, { attributes: true, attributeFilter: ["disabled"] });
    stage.addEventListener("kei:stage-character-changed", () => { first = first && loading; });

    // ---- 詳細設定
    const box = document.getElementById("switch-settings");
    if (box) {
        const styles = el("div", "switch-styles");
        for (const [id, label] of Object.entries(STYLES)) {
            const b = el("button", "pill", label);
            b.type = "button"; b.dataset.style = id;
            b.addEventListener("click", async () => { prefs.style = id; save(); sync(); await loadMedia(); if (id === "media" && !media) void choose(); });
            styles.append(b);
        }
        const file = el("div", "switch-row"), name = el("span", "popover-note"), pick = el("button", "sheet-tool", "ファイルを選ぶ"), clear = el("button", "sheet-tool", "解除");
        pick.type = clear.type = "button";
        file.append(name, pick, clear);
        async function status(reply) {
            const value = reply?.value;
            if (reply && !reply.ok) { name.textContent = "このファイルは使えません（動画・GIF・画像、24 MB まで）。"; return; }
            const asset = value?.assets?.switching;
            name.textContent = asset?.available ? asset.label : "ファイル未設定（光輪を表示します）";
            clear.disabled = !asset?.available;
        }
        async function choose() { await status(await bridge?.choose("switching").catch(() => ({ ok: false }))); await loadMedia(); }
        pick.addEventListener("click", () => void choose());
        clear.addEventListener("click", async () => { await status(await bridge?.remove("switching").catch(() => null)); await loadMedia(); });
        const text = el("input"), seconds = el("input"), shown = el("output"), test = el("button", "pill", "試す");
        text.type = "text"; text.maxLength = 40; text.placeholder = "表示する文字（空欄で自動）"; text.value = prefs.text; text.setAttribute("aria-label", "表示する文字");
        text.addEventListener("input", () => { prefs.text = text.value; save(); });
        seconds.type = "range"; seconds.min = "0"; seconds.max = "8"; seconds.step = "0.2"; seconds.value = String(prefs.seconds); seconds.setAttribute("aria-label", "最短の表示時間");
        seconds.addEventListener("input", () => { prefs.seconds = Number(seconds.value); save(); sync(); });
        test.type = "button";
        test.addEventListener("click", async () => { await loadMedia(); show("vrm"); shownAt = Math.max(shownAt, performance.now() + 1800 - prefs.seconds * 1000); await hide(); });
        const time = el("label", "switch-row");
        time.append("最短 ", seconds, shown);
        box.append(styles, file, text, time, test, el("p", "popover-note", "Live2D と VRM を切り替える間（どちら向きでも）に表示します。読み込みが長いときは、終わるまで続きます。"));
        function sync() {
            for (const b of styles.children) b.setAttribute("aria-pressed", String(b.dataset.style === prefs.style));
            file.hidden = prefs.style !== "media";
            shown.textContent = `${prefs.seconds.toFixed(1)} 秒`;
        }
        sync();
        bridge?.status?.().then(status).catch(() => {});
    }
    void loadMedia();
    window.KeiSwitchAnimation = { snapshot: () => ({ ...prefs, showing: !overlay.hidden, media: Boolean(media) }) };
})();
