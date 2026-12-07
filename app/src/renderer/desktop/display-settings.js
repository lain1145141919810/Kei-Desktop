"use strict";
(function () {
    const panel = document.getElementById("display-settings");
    const trigger = document.getElementById("display-settings-open");
    const close = document.getElementById("display-settings-close");
    let opening = 0;
    function hide() {
        opening++;
        const focused = panel.contains(document.activeElement);
        panel.hidden = true;
        panel.inert = true;
        trigger.setAttribute("aria-expanded", "false");
        window.KeiSurfaces?.deactivate(panel.id);
        if (focused) document.getElementById("quick-button").focus({ preventScroll: true });
    }
    async function show() {
        const token = ++opening;
        if (document.body.classList.contains("native-compact")) await window.KeiCompact?.set(false);
        if (token !== opening) return;
        window.KeiSurfaces?.activate(panel.id);
        panel.hidden = false;
        panel.inert = false;
        trigger.setAttribute("aria-expanded", "true");
        close.focus({ preventScroll: true });
    }
    panel.inert = true;
    trigger.setAttribute("aria-controls", panel.id);
    trigger.setAttribute("aria-expanded", "false");
    window.KeiSurfaces?.register(panel.id, "drawer", hide);
    trigger.addEventListener("click", () => void show());
    close.addEventListener("click", hide);
    panel.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); hide(); } });
    window.kei?.onDisplaySettings?.(() => void show());
    document.addEventListener("kei:compact-mode", event => { if (event.detail.active && !panel.hidden) hide(); });
    window.KeiDisplaySettings = Object.freeze({ show, hide });
})();
