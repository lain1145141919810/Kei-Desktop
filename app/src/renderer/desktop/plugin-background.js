"use strict";
// Pages of plugins that keep working while nothing of them is on screen (slot "background"), and what such a page may ask
// of the character (docs/PLUGIN-STAGE.md). Nothing here knows any particular plugin.
(function () {
    const kei = window.kei, { PluginFrameHost } = window.KeiPluginFrames ?? {};
    if (!kei?.pages || !PluginFrameHost) return;
    const box = document.createElement("div");
    box.id = "plugin-background";
    box.setAttribute("aria-hidden", "true");
    box.inert = true;
    document.body.append(box);
    const stageNode = document.getElementById("character-stage"), stage = () => window.KeiCharacterStage?.get(stageNode);
    const open = new Map();     // "plugin/entry" -> { tag } while open, { failed, at } after a failure
    const wanted = new Map();   // pluginId -> state
    const key = e => e.pluginId + "/" + e.id;
    let sounding = new Set();

    function sound() { document.body.classList.toggle("plugin-sound", sounding.size > 0); }
    function clear(pluginId) {
        wanted.delete(pluginId);
        window.KeiActivity?.plugin(pluginId, null);
        sounding.delete(pluginId);
        sound();
        stage()?.present(pluginId, null);
    }
    const home = () => { const r = stage()?.snapshot(); return Boolean(r?.model === "vrm" && r.visible && (!r.room?.enabled || r.room?.life?.state === "home") && !stageNode.classList.contains("is-voicing")); };
    const idle = () => (document.body.dataset.presentationPhase ?? "idle") === "idle";
    const until = async (ok, limit) => { const end = performance.now() + limit; while (!ok() && performance.now() < end) await new Promise(r => setTimeout(r, 250)); return ok(); };
    // The first time something is put on she does it herself, when she stands there and is free.
    async function puttingOn(info, state) {
        if (!await until(() => stage()?.snapshot().model && idle(), 60000)) return;
        if (state.enter && home() && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
            let timer;
            const late = new Promise(r => { timer = setTimeout(r, 2500, null); });
            const started = await Promise.race([stage().motion.request({ motion: "hast.compose", speed: 1, strength: 1, plan: state.enter }).catch(() => null), late]);
            clearTimeout(timer);
            if (started?.state === "ready") await new Promise(r => setTimeout(r, Math.max(0, (started.beat?.peakMs ?? 900) - 250)));
        }
    }
    async function onStage(info, state) {
        if (!await kei.pages.stageAllowed(info.tag)) return { ok: false, error: { code: "scope_denied" } };
        if (state === null) { clear(info.pluginId); return { ok: true }; }
        if (typeof state !== "object" || Array.isArray(state) || JSON.stringify(state).length > 32768 || Object.keys(state).some(k => !["accessories", "props", "idle", "idleSeconds", "enter", "sound", "activity", "activityLabel"].includes(k))) return { ok: false, error: { code: "invalid_stage" } };
        const bare = !wanted.get(info.pluginId)?.accessories?.length, dressed = Array.isArray(state.accessories) && state.accessories.length;
        wanted.set(info.pluginId, state);
        window.KeiActivity?.plugin(info.pluginId, typeof state.activity === "string" ? state.activity : null, typeof state.activityLabel === "string" ? state.activityLabel.slice(0, 40) : null);
        state.sound === true ? sounding.add(info.pluginId) : sounding.delete(info.pluginId);
        sound();
        if (bare && dressed) await puttingOn(info, state);
        else if (!await until(() => Boolean(stage()), 20000)) return { ok: false, error: { code: "action_failed" } };
        if (wanted.get(info.pluginId) !== state) return { ok: true };       // a newer wish came meanwhile
        return stage()?.present(info.pluginId, (({ activityLabel, ...rest }) => rest)(state), true) ? { ok: true } : { ok: false, error: { code: "invalid_stage" } };
    }
    const clicked = new Map();
    document.addEventListener("kei:room-prop", event => {
        const { owner, id } = event.detail ?? {};
        if (!wanted.has(owner)) return;
        clicked.set(owner, performance.now());
        frames.sendTo(owner, { type: "kei:prop", id });
    });
    // She says a word of her own, where she is, when nobody else is speaking.
    const free = () => !document.hidden && idle() && stage()?.snapshot().visible !== false && !document.querySelector("#user-echo.is-waiting,#character-stage.is-voicing") && !recordingNow() && !document.getElementById("composer-input")?.value.trim();
    const recordingNow = () => { const b = document.getElementById("manual-voice-recording"); return Boolean(b && !b.hidden); };
    async function onCompanion(info, kind, data) {
        if (kind === "open") {
            // Only as the answer to a click on its own thing in the room.
            if (performance.now() - (clicked.get(info.pluginId) ?? -Infinity) > 5000 || typeof data !== "string") return { ok: false, error: { code: "scope_denied" } };
            clicked.delete(info.pluginId);
            return window.KeiShell?.openPage?.(info.pluginId, data) ? { ok: true } : { ok: false, error: { code: "entry_not_found" } };
        }
        if (kind === "situation") return kei.pages.companion(info.tag, kind, data);
        if (!free()) return { ok: true, result: { said: false, code: "busy" } };
        const reply = await kei.pages.companion(info.tag, kind, data);
        if (!reply?.ok) return reply;
        const line = reply.result;
        if (line?.state !== "remark" || typeof line.text !== "string") return { ok: true, result: { said: false, code: line?.code ?? "nothing" } };
        if (!free()) return { ok: true, result: { said: false, code: "busy" } };
        stage()?.stay?.(8000 + line.text.length * 350);
        stage()?.face?.(line.face);
        setTimeout(() => stage()?.face?.("neutral"), 6000 + line.text.length * 120);
        window.KeiDialogue?.say(line.text, 5000 + line.text.length * 130);
        if (line.spokenReply && window.KeiVoice?.enabled?.() !== false) window.KeiVoice?.readReply?.(line.spokenReply, { requestId: "remark-" + crypto.randomUUID() });
        return { ok: true, result: { said: true, text: line.text } };
    }
    const frames = new PluginFrameHost(kei, {
        allow: "autoplay *", onStage, onCompanion,
        onClosed(info) {
            open.delete(info.pluginId + "/" + info.entryId);
            clear(info.pluginId);
            setTimeout(refresh, 1500);
        },
    });
    let busy = false, again = false;
    async function refresh() {
        if (busy) { again = true; return; }
        busy = true;
        try {
            do {
                again = false;
                const response = await kei.entries().catch(() => null);
                const list = response?.ok ? response.entries.filter(e => e.slot === "background") : [];
                if (!response?.ok) break;
                for (const [k, page] of [...open]) if (page.tag && !list.some(e => key(e) === k)) { open.delete(k); await frames.close(page.tag); }
                for (const e of list) {
                    const known = open.get(key(e));
                    if (known && (known.tag || performance.now() - known.at < 15000)) continue;
                    open.set(key(e), { at: performance.now() });
                    try { const info = await frames.mount(box, e.pluginId, e.id); open.set(key(e), { tag: info.tag }); }
                    catch { open.set(key(e), { at: performance.now() }); setTimeout(refresh, 16000); }
                }
            } while (again);
        } finally { busy = false; }
        tell(true);
    }
    // Pages with sound step back while she speaks and fall silent for the microphone.
    let told = "";
    function tell(force) {
        const badge = document.getElementById("manual-voice-recording");
        const now = { type: "kei:shell", speaking: Boolean(stageNode?.classList.contains("is-voicing")), recording: Boolean(badge && !badge.hidden), ready: idle() }, text = JSON.stringify(now);
        if (!force && text === told) return;
        told = text;
        frames.broadcast(now);
    }
    const watch = new MutationObserver(() => tell());
    if (stageNode) watch.observe(stageNode, { attributes: true, attributeFilter: ["class"] });
    watch.observe(document.body, { attributes: true, attributeFilter: ["data-presentation-phase"] });
    setInterval(tell, 500);
    setInterval(() => tell(true), 5000);
    kei.onEntriesChanged(refresh);
    kei.onStatus?.(s => { if (s?.connected) refresh(); });
    refresh();
    window.KeiPluginBackground = { refresh, snapshot: () => ({ open: [...open.keys()], wanted: [...wanted.keys()], sound: sounding.size > 0 }) };
})();
