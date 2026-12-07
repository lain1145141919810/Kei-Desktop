"use strict";
// What is really going on in the software, gathered in one place (Scene SDK, docs/sdk/DESIGN.md). Only real events change
// it: a performance that ends says nothing about a task, and a task is never taken for finished because something stopped.
(function () {
    const BUILT_IN = {
        "agent.running": "エージェントが作業中", "agent.waiting": "エージェントが確認を待っている", "agent.succeeded": "エージェントの作業が完了した（30秒）",
        "agent.failed": "エージェントの作業が失敗した（30秒）", "focus.running": "集中タイマー：集中中", "focus.break": "集中タイマー：休憩中",
        "reading.open": "読書を開いている", "conversation.thinking": "ケイが返事を考えている",
    };
    const MOMENT = 30000;
    const active = new Map();            // id -> { id, label, since, until? }
    const plugins = new Map();           // pluginId -> activity id
    const listeners = new Set();
    let told = "";
    function set(id, on, label = BUILT_IN[id] ?? id, until = null) {
        const was = active.get(id);
        if (on) active.set(id, { id, label, since: was?.since ?? Date.now(), until });
        else active.delete(id);
        changed();
    }
    function changed() {
        const now = Date.now();
        for (const [id, a] of active) if (a.until && a.until <= now) active.delete(id);
        const text = [...active.keys()].sort().join("|");
        if (text === told) return;
        told = text;
        const detail = snapshot();
        for (const f of listeners) try { f(detail); } catch { /* a listener must not stop the others */ }
        document.dispatchEvent(new CustomEvent("kei:activity", { detail }));
    }
    function snapshot() { return { active: [...active.values()].map(a => ({ ...a })), known: known() }; }
    function known() { return [...Object.entries(BUILT_IN).map(([id, label]) => ({ id, label })), ...[...active.values()].filter(a => a.id.startsWith("plugin:")).map(a => ({ id: a.id, label: a.label }))]; }
    // Agents: the task list of main.
    document.addEventListener("kei:sessions", event => {
        const s = event.detail ?? {};
        set("agent.running", (s.running ?? 0) > 0);
        set("agent.waiting", (s.waiting ?? 0) > 0);
    });
    const notice = n => {
        if (n?.kind === "succeeded" || n?.kind === "failed") set("agent." + n.kind, true, undefined, Date.now() + MOMENT);
        if (n?.kind === "succeeded") set("agent.failed", false); else if (n?.kind === "failed") set("agent.succeeded", false);
    };
    window.kei?.sessions?.onNotice?.(notice);
    // The same notice as a page event (Kei Scene tries states this way, as Kei would see them).
    document.addEventListener("kei:session-notice", event => notice(event.detail));
    // The focus timer.
    document.addEventListener("kei:focus", event => {
        const f = event.detail ?? {};
        set("focus.running", f.status === "running" && f.phase === "focus");
        set("focus.break", f.status === "running" && f.phase !== "focus");
    });
    // Reading and thinking: what the desktop shows.
    const watch = new MutationObserver(() => {
        set("reading.open", document.body.classList.contains("reading-open"));
        set("conversation.thinking", Boolean(document.querySelector("#user-echo.is-waiting")));
    });
    watch.observe(document.body, { attributes: true, attributeFilter: ["class"], subtree: true });
    setInterval(changed, 1000);
    window.KeiActivity = Object.freeze({
        snapshot,
        known,
        is: id => active.has(id),
        onChange(f) { listeners.add(f); return () => listeners.delete(f); },
        // What a plugin's background page says it is doing (plugin-background.js checks the page first).
        plugin(pluginId, activity, label) {
            const before = plugins.get(pluginId);
            if (before) active.delete(before);
            if (activity) { const id = `plugin:${pluginId}:${activity}`; plugins.set(pluginId, id); set(id, true, label || id); }
            else { plugins.delete(pluginId); changed(); }
        },
    });
})();
