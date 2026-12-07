"use strict";
// Theme is shared between Kei's windows through localStorage("kei-theme"), as in v0.3.2.
(function () {
    const THEMES = ["schale-day", "schale-night", "hakuji", "sora"];
    function current() {
        try { const stored = localStorage.getItem("kei-theme"); const value = stored === "yoru" ? "schale-night" : stored; return THEMES.includes(value) ? value : "schale-day"; } catch { return "schale-day"; }
    }
    function apply() {
        document.documentElement.dataset.theme = current();
        document.dispatchEvent(new CustomEvent("kei:theme", { detail: current() }));
    }
    function set(theme) {
        if (theme === "yoru") theme = "schale-night";
        if (!THEMES.includes(theme)) return;
        try { localStorage.setItem("kei-theme", theme); } catch { /* default only */ }
        apply();
    }
    apply();
    window.addEventListener("storage", event => { if (event.key === "kei-theme") apply(); });
    window.KeiTheme = { THEMES, current, apply, set };
})();
