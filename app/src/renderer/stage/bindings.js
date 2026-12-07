"use strict";
// Which performance answers which activity, and what a thing in the scene does when clicked (docs/sdk/DESIGN.md).
// The table belongs to the user, one per scene. The official office's defaults are what it always did. Performances
// come from the official office and from installed content (KeiContent registers them); a rule that names a
// performance whose content is not installed is kept and shown as missing, so it comes back when the content does.
(function () {
    const KEY = "kei-bindings-v1";
    const OFFICE = "office";
    const OFFICIAL = {
        "office.home": { label: "その場で待つ", direct: { shot: "home" } },
        "office.desk": { label: "パソコンで作業する", direct: { shot: "desk" } },
        "office.desk-asking": { label: "机で振り向いて確認を待つ", direct: { shot: "desk", waiting: true } },
        "office.lounge": { label: "ソファで本を読む", direct: { shot: "lounge" } },
        "office.cheer": { label: "その場で喜ぶ", direct: { shot: "home" }, face: "happy", gesture: "nod" },
        "office.troubled": { label: "その場で困った顔をする", direct: { shot: "home" }, face: "worried", gesture: "tilt" },
    };
    const registered = new Map();       // performance id -> { label, scene, source, spec }
    for (const [id, p] of Object.entries(OFFICIAL)) registered.set(id, { ...p, scene: OFFICE, source: "official" });
    // Earlier rows win when several activities are on at once.
    const ORDER = ["agent.waiting", "agent.failed", "agent.succeeded", "agent.running", "focus.running", "focus.break", "reading.open", "conversation.thinking"];
    const DEFAULT = { rules: { "agent.waiting": "office.desk-asking", "agent.running": "office.desk" }, objects: {} };
    const BUILT_IN_ACTIONS = {
        default: "シーンで決まっている動作", none: "何もしない", "open:sessions": "作業（エージェント）を開く", "open:focus": "集中タイマーを開く", "open:reading": "読書を開く",
        "open:admin": "管理画面を開く", "perform:office.lounge": "ソファで本を読む", "perform:office.desk": "パソコンで作業する（14秒）",
    };
    const BUTTONS = { "open:sessions": "sessions-button", "open:focus": "focus-button", "open:reading": "reading-button", "open:admin": "admin-button", "perform:office.lounge": "office-stroll-preview", "perform:office.desk": "office-work-preview" };
    const ACTIVITY = /^[a-z][a-z0-9:._/-]{0,120}$/, CONTENT_REF = /^[a-z][a-z0-9.-]*\/[a-z0-9][a-z0-9._-]{0,63}$/;
    const PAGE = /^page:[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/;
    const copy = v => JSON.parse(JSON.stringify(v));
    // { rules, objects } is the official office; scenes[sceneId] holds the same for each content scene.
    let table = load();
    function load() {
        try {
            const raw = JSON.parse(localStorage.getItem(KEY) || "null");
            if (raw && typeof raw === "object") return clean(raw);
        } catch { /* the defaults */ }
        return { ...copy(DEFAULT), scenes: {} };
    }
    function cleanOne(raw) {
        const out = { rules: {}, objects: {} };
        for (const [k, v] of Object.entries(raw?.rules ?? {})) if (ACTIVITY.test(k) && (OFFICIAL[v] || v === "none" || CONTENT_REF.test(v))) out.rules[k] = v;
        for (const [k, v] of Object.entries(raw?.objects ?? {}))
            if (/^[a-z0-9][a-z0-9:._/-]{0,160}$/i.test(k) && typeof v === "string" && (BUILT_IN_ACTIONS[v] || PAGE.test(v) || (v.startsWith("perform:") && CONTENT_REF.test(v.slice(8))))) out.objects[k] = v;
        return out;
    }
    function clean(raw) {
        const out = { ...cleanOne(raw), scenes: {} };
        for (const [k, v] of Object.entries(raw?.scenes ?? {}).slice(0, 100)) if (CONTENT_REF.test(k)) out.scenes[k] = cleanOne(v);
        return out;
    }
    const scene = () => window.KeiContent?.activeScene?.() ?? OFFICE;
    // A work keeps its own table (shared with it); without one, the office's table and the old per-scene tables.
    const work = () => window.KeiContent?.activeWork?.() ?? null;
    const here = () => { const w = work(); if (w) return (w.bindings ??= { rules: {}, objects: {}, roles: {} }); return scene() === OFFICE ? table : (table.scenes[scene()] ??= { rules: {}, objects: {} }); };
    function tidy() { const w = work(); if (w) { const t = cleanOne(w.bindings); w.bindings = { ...w.bindings, rules: t.rules, objects: t.objects }; } else table = clean(table); }
    function save() { const w = work(); if (w) window.KeiContent.saveWork(w); else try { localStorage.setItem(KEY, JSON.stringify(table)); } catch { /* this session only */ } apply(); }
    const stage = () => window.KeiCharacterStage?.get(document.getElementById("character-stage"));
    // A performance can play when it is installed and belongs to the scene on screen (or to no scene in particular).
    const playable = id => { const p = registered.get(id); if (!p) return false; const w = work(); if (w) return p.source !== "official" && (w.performances ?? []).includes(id); return p.scene === scene() || (p.scene === null && scene() !== OFFICE); };
    // The performance of the moment: the first activity in order that is on and bound to something playable.
    function current() {
        const on = window.KeiActivity?.snapshot().active.map(a => a.id) ?? [];
        const order = [...ORDER, ...on.filter(id => !ORDER.includes(id)).sort()];
        const rules = here().rules;
        for (const id of order) if (on.includes(id) && rules[id] && rules[id] !== "none" && playable(rules[id])) return { activity: id, performance: rules[id] };
        return null;
    }
    let playing = null, appliedTo = null;
    let holding = false;
    function apply() {
        if (holding) return;
        const now = current(), key = scene() + ":" + (now ? now.activity + ">" + now.performance : "");
        const s = stage();
        if (!s?.direct && !s?.perform) return;
        if (key === playing && appliedTo === s) return;
        const fresh = key !== playing;
        playing = key; appliedTo = s;
        let p = now ? registered.get(now.performance) : null;
        // Under the Official Cinematic renderer a work's performance plays as its official equivalent.
        if (p?.spec?.cinematic && window.KeiContent?.mode?.() === "cinematic" && OFFICIAL[p.spec.cinematic]) p = { ...OFFICIAL[p.spec.cinematic], source: "official" };
        if (p?.source !== "official" && s.perform) s.perform(p?.spec ?? null);
        else if (s.direct) {
            // "free": the office keeps its own life (rest, conversation) but no longer reads the task list itself.
            s.direct(p?.direct ?? { shot: "free" });
            if (fresh && p?.face) s.face?.(p.face);
            if (fresh && p?.gesture) s.gesture?.(p.gesture, .8);
            if (fresh && !p?.face) s.face?.("neutral");
        }
        document.dispatchEvent(new CustomEvent("kei:performance", { detail: now }));
    }
    window.KeiActivity?.onChange(apply);
    setInterval(apply, 1500);
    setTimeout(apply, 0);
    document.addEventListener("kei:office-ready", () => { appliedTo = null; apply(); });
    let held = null;
    // Plugin pages that can be opened (enabled plugins' "extensions" pages), shared by every settings screen.
    let pages = [];
    const actionListeners = new Set();
    // Kei Desktop tells Kei Studio what it offers (the shared "offers" file): the pages it can open and the plugin
    // activities it has seen. Studio has no plugins itself; nothing here names one.
    const STUDIO = Boolean(window.KeiContentOptions?.studio);
    let offers = { pages: [], activities: [] }, told = "";
    function tell() {
        if (STUDIO) return;
        const text = JSON.stringify(offers);
        if (text !== told) { told = text; void window.kei?.content?.user?.set?.("offers", offers)?.catch?.(() => {}); }
    }
    async function loadPages() {
        if (STUDIO) {
            const r = await window.kei?.content?.user?.get?.("offers")?.catch?.(() => null);
            const v = r?.value && typeof r.value === "object" ? r.value : {};
            offers = { pages: Array.isArray(v.pages) ? v.pages.filter(p => p && typeof p.pluginId === "string" && typeof p.id === "string") : [], activities: Array.isArray(v.activities) ? v.activities.filter(a => typeof a?.id === "string") : [] };
            pages = offers.pages;
        } else {
            const r = await window.kei?.entries?.().catch(() => null);
            pages = r?.ok ? r.entries.filter(e => e.slot === "extensions") : [];
            if (r?.ok) { offers = { ...offers, pages: pages.map(p => ({ pluginId: p.pluginId, id: p.id, title: p.title })) }; tell(); }
        }
        for (const fn of actionListeners) try { fn(); } catch {}
    }
    // A plugin activity seen once is remembered, so it can be bound (and tried in Kei Scene) when it is not on.
    function seen() {
        if (STUDIO) return;
        const fresh = (window.KeiActivity?.snapshot().active ?? []).filter(a => a.id.startsWith("plugin:") && !offers.activities.some(x => x.id === a.id));
        if (!fresh.length) return;
        offers = { ...offers, activities: [...offers.activities, ...fresh.map(a => ({ id: a.id, label: String(a.label ?? a.id).slice(0, 60) }))].slice(-50) };
        tell();
    }
    window.kei?.onEntriesChanged?.(loadPages);
    window.kei?.content?.user?.onChanged?.(change => { if (STUDIO && change?.name === "offers") loadPages(); });
    window.KeiActivity?.onChange(seen);
    // The activities remembered before are read first, so the first write keeps them.
    (async () => {
        if (!STUDIO) {
            const r = await window.kei?.content?.user?.get?.("offers")?.catch?.(() => null);
            if (Array.isArray(r?.value?.activities)) offers = { ...offers, activities: r.value.activities.filter(a => typeof a?.id === "string").slice(-50) };
        }
        await loadPages();
        seen();
    })();
    function run(action, objectId) {
        if (action === "none") return true;
        const button = BUTTONS[action];
        if (button && (scene() === OFFICE || !action.startsWith("perform:"))) { document.getElementById(button)?.click(); return true; }
        const page = /^page:([^/]+)\/(.+)$/.exec(action);
        if (page) return Boolean(window.KeiShell?.openPage?.(page[1], page[2]));
        // A content performance for a short while, then back to what the activities say.
        const perform = action.startsWith("perform:") ? action.slice(8) : null;
        if (perform && playable(perform) && stage()?.perform) {
            clearTimeout(held);
            stage().perform(registered.get(perform).spec);
            holding = true;
            held = setTimeout(() => { holding = false; playing = null; apply(); }, 14000);
            return true;
        }
        return false;
    }
    function label(id) { return registered.get(id)?.label ?? id; }
    window.KeiBindings = Object.freeze({
        // Performances that can play here, then those of this scene whose content is missing.
        performances: () => [{ id: "none", label: "いつもどおり（結び付けない）" }, ...[...registered].filter(([id]) => playable(id)).map(([id, p]) => ({ id, label: p.label }))],
        // One list for every screen: built-in actions, performances, and the pages of enabled plugins.
        actions: () => [...Object.entries(BUILT_IN_ACTIONS).filter(([id]) => scene() === OFFICE || !id.startsWith("perform:office")).map(([id, label]) => ({ id, label })),
            ...[...registered].filter(([id, p]) => p.source !== "official" && playable(id)).map(([id, p]) => ({ id: "perform:" + id, label: p.label + "（14秒）" })),
            ...pages.map(p => ({ id: `page:${p.pluginId}/${p.id}`, label: `${p.title} を開く` }))],
        // Why an action chosen earlier is not in the list now.
        missingAction: id => /^page:/.test(id) ? `${id.slice(5)}（いま使えません：プラグインが無効か未導入です。管理 → プラグインで確かめてください）`
            : /^perform:/.test(id) ? `${label(id.slice(8))}（演出のパーツが入っていません）` : `${id}（見つかりません）`,
        onActions: fn => { actionListeners.add(fn); return () => actionListeners.delete(fn); },
        // Plugin activities Kei has seen (for binding them when they are not on).
        seenActivities: () => offers.activities.map(a => ({ ...a })),
        order: () => [...ORDER],
        scene,
        table: () => { const t = here(); return copy({ rules: t.rules, objects: t.objects }); },
        tables: () => copy(table),
        current,
        label,
        // Rules that name a performance nobody installed: shown as missing, never deleted.
        missing: () => Object.entries(here().rules).filter(([, v]) => v !== "none" && !registered.has(v)).map(([activity, performance]) => ({ activity, performance, content: performance.split("/")[0] })),
        register(source, list) {
            for (const [id, p] of [...registered]) if (p.source === source) registered.delete(id);
            for (const p of list) if (CONTENT_REF.test(p.id) && !OFFICIAL[p.id]) registered.set(p.id, { label: String(p.label ?? p.id).slice(0, 60), scene: p.scene ?? null, source, spec: p.spec });
            playing = null; apply();
        },
        bind(activity, performance) { here().rules[activity] = performance; tidy(); save(); },
        objectAction: id => here().objects[id] ?? window.KeiContent?.cinematicAction?.(id) ?? "default",
        bindObject(id, action) { here().objects[id] = action; tidy(); save(); },
        bindRole(role, action) { const w = work(); if (!w || !/^[a-z][a-z0-9-]{0,31}$/.test(role)) return; w.bindings ??= { rules: {}, objects: {}, roles: {} }; w.bindings.roles = { ...(w.bindings.roles ?? {}), [role]: action }; save(); },
        // The bindings a content package suggests for its scene; only when the user asks.
        adopt(suggested) { const t = cleanOne(suggested); Object.assign(here().rules, t.rules); Object.assign(here().objects, t.objects); tidy(); save(); },
        reset() { const w = work(); if (w) w.bindings = { rules: {}, objects: {}, roles: {} }; else if (scene() === OFFICE) Object.assign(table, copy(DEFAULT)); else table.scenes[scene()] = { rules: {}, objects: {} }; save(); },
        export: () => JSON.stringify({ kind: "kei-bindings", version: 1, ...table }, null, 2),
        import(text) { const raw = JSON.parse(text); if (raw?.kind !== "kei-bindings" || raw.version !== 1) throw new Error("invalid_bindings"); table = clean(raw); save(); },
        run,
        apply() { playing = null; apply(); },
    });
})();
