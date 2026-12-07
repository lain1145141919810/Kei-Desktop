"use strict";
// The character model the user chose (a VRM file kept in the profile). The shipped model is always available.
(function () {
    const api = window.kei?.avatars;
    const stage = document.getElementById("character-stage");
    const controls = document.getElementById("character-controls");
    if (!api || !stage || !controls) return;
    const { errorText } = window.KeiPluginFrames;
    const view = () => window.KeiCharacterStage?.get(stage);
    let state = { active: null, items: [] };
    let loading = null;
    const bytesOf = value => { const u8 = value instanceof Uint8Array ? value : new Uint8Array(value?.data ?? value); return u8.slice().buffer; };

    // Bring the stage to the chosen model. Only a VRM stage is touched; Live2D keeps its own model.
    async function apply(force = false) {
        const current = view();
        if (!current || (!force && current.snapshot().model !== "vrm")) return;
        const wanted = state.active;
        const shown = current.snapshot().modelFingerprint;
        const custom = state.items.some(i => i.id === shown);
        if (wanted ? shown === wanted : !custom && current.snapshot().model === "vrm") return;
        if (loading === wanted) return;
        loading = wanted;
        try {
            const reply = await (wanted ? api.read(wanted) : window.kei.characterAssets.read("vrm"));
            if (!reply?.ok) throw Object.assign(new Error(), { code: reply?.error?.code });
            if (state.active !== wanted) return;
            if (!await current.select("vrm", bytesOf(reply.value))) throw Object.assign(new Error(), { code: "avatar_load_failed" });
            if (wanted && !current.motion.inspect?.()) window.KeiShell.toast("このモデルは身体の動作に対応していません（VRM 1.0 の全身骨格が必要です）。");
        } catch (error) {
            window.KeiShell.toast(errorText(error.code || "avatar_load_failed"));
        } finally { if (loading === wanted) loading = null; }
        if (state.active !== wanted) void apply(force);
    }

    const row = document.createElement("div");
    row.className = "avatar-row";
    const select = document.createElement("select");
    select.id = "avatar-select";
    select.setAttribute("aria-label", "キャラクターモデル");
    const add = document.createElement("button");
    add.type = "button"; add.className = "sheet-tool"; add.textContent = "追加…";
    row.append(select, add);
    controls.append(row);
    function render() {
        const option = (value, text) => { const o = document.createElement("option"); o.value = value; o.textContent = text; return o; };
        select.replaceChildren(option("", "ケイ（標準）"), ...state.items.map(i => option(i.id, i.name)));
        select.value = state.active ?? "";
    }
    select.addEventListener("change", async () => {
        const reply = await api.select(select.value || null).catch(() => null);
        if (!reply?.ok) { window.KeiShell.toast(errorText(reply?.error?.code || "host_unavailable")); render(); return; }
        state = reply.value; render(); void apply(true);
    });
    add.addEventListener("click", async () => {
        const reply = await api.import().catch(() => null);
        if (reply?.canceled) return;
        if (!reply?.ok) { window.KeiShell.toast(errorText(reply?.error?.code || "avatar_invalid")); return; }
        state = reply.value; render(); void apply(true);
    });
    api.onChanged(next => { const changed = next?.active !== state.active; if (next) state = next; render(); if (changed) void apply(true); });
    stage.addEventListener("kei:stage-character-changed", () => void apply());
    api.list().then(reply => { if (reply?.ok) { state = reply.value; render(); if (state.active) void apply(); } }).catch(() => {});
    render();
})();
