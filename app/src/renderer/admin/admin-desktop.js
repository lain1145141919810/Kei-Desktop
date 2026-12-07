"use strict";
(function () {
    const themes = document.getElementById("desktop-themes");
    function sync() {
        for (const button of themes.querySelectorAll("button"))
            button.setAttribute("aria-pressed", String(button.dataset.themeId === window.KeiTheme.current()));
    }
    themes.addEventListener("click", event => {
        const button = event.target.closest("button[data-theme-id]");
        if (button) window.KeiTheme.set(button.dataset.themeId);
    });
    document.addEventListener("kei:theme", sync); sync();
    document.getElementById("desktop-settings-open").addEventListener("click", async () => {
        const result = await window.kei.openDisplaySettings().catch(() => null);
        document.getElementById("desktop-settings-status").textContent = result?.ok ? "キャラクターの画面で調整できます。" : "画面を開けませんでした。";
    });
})();
