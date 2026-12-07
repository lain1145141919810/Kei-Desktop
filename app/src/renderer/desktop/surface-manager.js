"use strict";
// Visibility coordination; leases and permissions stay with their controllers.
(function () {
    const surfaces = new Map();
    let active = null;
    function publish() {
        const kind = surfaces.get(active)?.kind || "";
        document.body.dataset.surfaceOpen = active || "";
        document.body.dataset.surfaceKind = kind;
        document.body.dataset.drawerOpen = String(kind === "drawer");
        document.dispatchEvent(new CustomEvent("kei:surface", { detail: { id: active, kind } }));
    }
    window.KeiSurfaces = Object.freeze({
        register(id, kind, close) { surfaces.set(id, { kind, close }); },
        activate(id) {
            if (active === id || !surfaces.has(id)) return;
            const previous = active;
            active = null;
            const previousElement = previous && document.getElementById(previous);
            if (previousElement) previousElement.dataset.superseded = "true";
            surfaces.get(previous)?.close();
            const nextElement = document.getElementById(id);
            if (nextElement) delete nextElement.dataset.superseded;
            active = id;
            publish();
        },
        deactivate(id) { if (active === id) { active = null; publish(); } },
        current: () => active,
    });
    // One Escape handles one layer. The compact and motion handlers run only if this
    // capture handler leaves it unconsumed; closing a menu must not also cancel speech.
    window.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
        document.dispatchEvent(new Event("kei:cancel-presentation"));
        if (active) {
            const closing = active;
            surfaces.get(closing)?.close();
            if (active === closing) { active = null; publish(); }
        } else if (["synthesizing", "playing"].includes(window.KeiVoice?.schedule()?.state)) {
            window.KeiVoice.stop();
        } else return;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
    const watch = () => {
        const column = document.getElementById("subtitle-container");
        if (!column) return false;
        let height = -1;
        new ResizeObserver(([entry]) => {
            const next = Math.ceil(entry.contentRect.height);
            if (next === height) return;
            height = next;
            document.documentElement.style.setProperty("--dialogue-stack-height", next + "px");
        }).observe(column);
        return true;
    };
    if (!watch()) {
        const observer = new MutationObserver(() => { if (watch()) observer.disconnect(); });
        observer.observe(document.body, { childList: true, subtree: true });
    }
})();
