"use strict";
// Works (作品): the user's own combination of parts by any authors — a character, a scene, the performances to use,
// a way of drawing and the bindings to real functions (docs/sdk/DESIGN.md). This file only reasons about them:
// what is installed, what fits together, what is missing. No drawing, no storage.
(function (root) {
    const KEI = "kei";
    // What a kind of thing in a room does unless the user chooses otherwise. Scenes name roles; Kei maps them.
    const ROLE_DEFAULTS = { "agent-console": "open:sessions", bookshelf: "open:reading", calendar: "open:focus", clock: "open:focus", settings: "open:admin" };
    const ROLE_NAMES = { "agent-console": "エージェントの窓口", bookshelf: "本・資料", calendar: "予定・時間", clock: "時計", settings: "設定", music: "音楽" };
    const motionRefs = m => !m ? [] : typeof m === "string" ? [m] : [m.start, m.loop, m.end].filter(Boolean);

    function index(packages) {
        const live = packages.filter(p => !p.broken);
        const all = kind => new Map(live.flatMap(p => (p[kind] ?? []).map(x => [x.id, { ...x, package: p.id }])));
        return { packages: new Map(live.map(p => [p.id, p])), characters: all("characters"), motions: all("motions"), props: all("props"), wearables: all("wearables"), scenes: all("scenes"), performances: all("performances"), looks: all("looks") };
    }
    const owner = ref => String(ref ?? "").split("/")[0];

    // Can this performance be played in this scene, by this character? Reasons are for people.
    // Everything a performance uses, its steps included.
    const partsOf = perf => [perf, ...(perf.steps ?? [])];
    const motionsOf = perf => [...partsOf(perf).flatMap(x => [...motionRefs(x.motion), ...motionRefs(x.talk?.motion)]), ...Object.values(perf.moves ?? {})];
    function fitness(perf, scene, character, ix) {
        const reasons = [], notes = [];
        if (perf.scene && perf.scene !== scene?.id) reasons.push(`別の部屋（${perf.scene}）専用`);
        for (const part of partsOf(perf)) {
            const want = part.anchor?.type ?? (part.spot ? "stand" : null);
            if (scene && want && !(scene.anchors ?? []).some(a => part.anchor?.name ? a.name === part.anchor.name : part.spot ? a.name === part.spot : a.type === want))
                reasons.push(part.spot || part.anchor?.name ? `部屋に場所 ${part.spot ?? part.anchor.name} がない` : `部屋に「${want}」の場所がない`);
            for (const v of part.via ?? []) if (scene && !(scene.anchors ?? []).some(a => a.name === v)) notes.push(`通り道 ${v} がないのでまっすぐ歩く`);
            if (scene && part.camera && !["auto", "track"].includes(part.camera) && !(scene.cameras ?? []).includes(part.camera)) notes.push(`カメラ ${part.camera} がないので自動のカメラ`);
            for (const h of part.hold ?? []) if (!ix.props.has(h.prop)) reasons.push(`小道具未導入：${h.prop}（${owner(h.prop)}）`);
            for (const r of part.wear ?? []) if (!ix.wearables.has(r)) notes.push(`身に着ける物が未導入：${r}（${owner(r)}）`);
            if (part.expression && character && character.expressions && !character.expressions.includes(part.expression)) notes.push(`表情「${part.expression}」がキャラクターにない`);
        }
        for (const r of motionsOf(perf)) if (!ix.motions.has(r)) reasons.push(`モーション未導入：${r}（${owner(r)}）`);
        if ((perf.steps ?? []).length > 1 && !perf.moves?.walk) notes.push("歩くモーションがないので、場所の間は切り替え");
        return { ok: reasons.length === 0, reasons: [...new Set(reasons)], notes: [...new Set(notes)] };
    }
    function check(work, packages) {
        const ix = index(packages), items = [];
        const add = (part, status, message) => items.push({ part, status, message });
        const scene = ix.scenes.get(work.scene);
        if (!scene) add("scene", "missing", `部屋 ${work.scene}（${owner(work.scene)}）が入っていません`);
        else add("scene", "ok", `${scene.title}：座る場所 ${scene.anchors.filter(a => a.type === "seat").length}・立つ場所 ${scene.anchors.filter(a => a.type === "stand").length}・カメラ ${scene.cameras.length}`);
        const character = work.character === KEI ? { id: KEI, title: "ケイ（公式）", vrm: 1, expressions: null } : ix.characters.get(work.character);
        if (!character) add("character", "missing", `キャラクター ${work.character}（${owner(work.character)}）が入っていません`);
        else add("character", character.vrm === 1 ? "ok" : "note", character.vrm === 1 ? `${character.title}（VRM 1.0：その場の身振りも使えます）` : `${character.title}（VRM 0.x：固定モーションのみ。その場の身振りは VRM 1.0 から）`);
        const performances = (work.performances ?? []).map(id => {
            const perf = ix.performances.get(id);
            if (!perf) return { id, title: id, ok: false, reasons: [`未導入（${owner(id)}）`], notes: [] };
            return { id, title: perf.title, ...fitness(perf, scene, character, ix) };
        });
        for (const it of work.layout?.items ?? []) if (typeof it?.prop === "string" && !ix.props.has(it.prop)) add("layout", "note", `部屋に置いた物 ${it.prop}（${owner(it.prop)}）が入っていません（置かずに表示します）`);
        for (const r of work.wear ?? []) { const item = ix.wearables.get(r); add("wear", item ? "ok" : "missing", item ? `身に着ける：${item.title}（${item.attach ?? item.bone}）` : `身に着ける物 ${r}（${owner(r)}）が入っていません`); }
        if (scene?.cinematic === "office") {
            const official = work.look === "official";
            add("note", "note", official ? "公式シネマティックで表示中：演出は公式の動き（固定モーション・身に着ける物・合わせ込みは汎用レンダラーで）" : "この部屋は公式シネマティックでも表示できます（描画で選択）");
            if (official) for (const id of work.performances ?? []) { const p = ix.performances.get(id); if (p && !p.cinematic) add("note", "note", `「${p.title}」は公式シネマティックに対応する演出がありません`); }
        }
        for (const p of performances) add("performance", p.ok ? (p.notes.length ? "note" : "ok") : "missing", `${p.title}：${p.ok ? (p.notes.join("、") || "使えます") : p.reasons.join("、")}`);
        const roles = rolesOf(work, scene, ix);
        for (const r of roles) add("object", "ok", `${r.label}（${ROLE_NAMES[r.role] ?? r.role ?? "役割なし"}）→ ${r.action}`);
        const missing = [...new Set(items.filter(i => i.status === "missing").map(i => i.message.match(/（([a-z][a-z0-9.-]*)）/)?.[1]).filter(Boolean))];
        return { ok: Boolean(scene && character) && performances.some(p => p.ok), items, performances, roles, missing, character: character ?? null };
    }
    // Each clickable thing: the user's choice for that object, else for its role in this work, else the scene author's
    // suggestion for the role, else Kei's default for the role, else what the scene file says.
    function rolesOf(work, scene, ix) {
        const suggested = ix.packages.get(scene?.package)?.bindings?.roles ?? {};
        // Things placed in the room by the work's layout, when given a name, a role or an action (docs/sdk/STUDIO-LAYOUT.md).
        const placed = (work.layout?.items ?? []).filter(it => it && typeof it.key === "string" && (it.label || it.role || it.action)).map(it => {
            const id = `${scene?.id}:item.${it.key}`;
            const action = work.bindings?.objects?.[id] ?? it.action ?? (it.role && (work.bindings?.roles?.[it.role] ?? suggested[it.role] ?? ROLE_DEFAULTS[it.role])) ?? "default";
            return { id, name: `item.${it.key}`, label: String(it.label ?? ix.props.get(it.prop)?.title ?? it.key).slice(0, 40), role: it.role ?? null, action, placed: true };
        });
        return [...(scene?.objects ?? []).map(o => {
            const id = `${scene.id}:${o.name}`;
            const action = work.bindings?.objects?.[id] ?? (o.role && (work.bindings?.roles?.[o.role] ?? suggested[o.role] ?? ROLE_DEFAULTS[o.role])) ?? "default";
            return { id, name: o.name, label: o.label, role: o.role, action };
        }), ...placed];
    }
    // Every installed performance that fits a scene and character, for a new work.
    function candidates(sceneRef, characterRef, packages) {
        const ix = index(packages), scene = ix.scenes.get(sceneRef);
        const character = characterRef === KEI ? { vrm: 1, expressions: null } : ix.characters.get(characterRef);
        return [...ix.performances.values()].map(p => ({ id: p.id, title: p.title, package: p.package, ...fitness(p, scene, character, ix) }));
    }
    function create({ title, scene, character = KEI, packages, look }) {
        const perfs = candidates(scene, character, packages).filter(p => p.ok).map(p => p.id);
        const ix = index(packages), rules = {};
        for (const p of packages.filter(x => !x.broken)) for (const [k, v] of Object.entries(p.bindings?.rules ?? {})) if (perfs.includes(v) && !rules[k]) rules[k] = v;
        return { kind: "kei-work", format: 1, id: "work-" + Math.random().toString(36).slice(2, 10), title: String(title || ix.scenes.get(scene)?.title || "作品").slice(0, 60),
            character, scene, performances: perfs, look: look ?? ix.scenes.get(scene)?.look ?? "universal.standard", bindings: { rules, objects: {}, roles: {} } };
    }
    // A work to share: the parts it uses, by package and version, so the receiver sees what to get.
    function exportWork(work, packages) {
        const ix = index(packages), used = new Set([work.scene, work.character, ...(work.performances ?? [])].filter(r => r && r !== KEI).map(owner));
        for (const id of work.performances ?? []) { const p = ix.performances.get(id); if (!p) continue; for (const r of [...motionsOf(p), ...partsOf(p).flatMap(x => [...(x.hold ?? []).map(h => h.prop), ...(x.wear ?? [])])]) used.add(owner(r)); }
        for (const r of work.wear ?? []) used.add(owner(r));
        for (const it of work.layout?.items ?? []) if (typeof it?.prop === "string") used.add(owner(it.prop));
        if (String(work.look).includes("/")) used.add(owner(work.look));
        return JSON.stringify({ ...work, requires: [...used].map(id => ({ id, version: ix.packages.get(id)?.version ?? null, title: ix.packages.get(id)?.title ?? null })) }, null, 2);
    }
    function importWork(text) {
        const w = JSON.parse(text);
        const ref = /^[a-z][a-z0-9.-]*\/[a-z0-9][a-z0-9._-]{0,63}$/;
        if (w?.kind !== "kei-work" || w.format !== 1 || !ref.test(w.scene ?? "") || !(w.character === KEI || ref.test(w.character ?? ""))) throw new Error("invalid_work");
        const clean = o => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([k, v]) => /^[a-z0-9][a-z0-9:._/-]{0,160}$/i.test(k) && typeof v === "string" && v.length <= 160).slice(0, 100));
        return { kind: "kei-work", format: 1, id: "work-" + Math.random().toString(36).slice(2, 10), title: String(w.title ?? "作品").slice(0, 60), scene: w.scene, character: w.character,
            performances: (Array.isArray(w.performances) ? w.performances : []).filter(p => ref.test(p)).slice(0, 50), look: typeof w.look === "string" ? w.look.slice(0, 120) : "universal.standard",
            bindings: { rules: clean(w.bindings?.rules), objects: clean(w.bindings?.objects), roles: clean(w.bindings?.roles) },
            wear: (Array.isArray(w.wear) ? w.wear : []).filter(r => ref.test(r)).slice(0, 12),
            time: Number.isFinite(w.time) ? Math.min(23.99, Math.max(0, w.time)) : undefined,
            // The room's layout (the renderer keeps only what is well formed).
            layout: w.layout && typeof w.layout === "object" && !Array.isArray(w.layout) && JSON.stringify(w.layout).length < 200000 ? w.layout : undefined,
            fit: w.fit && typeof w.fit === "object" ? w.fit : null,
            requires: (Array.isArray(w.requires) ? w.requires : []).slice(0, 50).filter(r => typeof r?.id === "string").map(r => ({ id: r.id.slice(0, 80), version: typeof r.version === "string" ? r.version.slice(0, 20) : null, title: typeof r.title === "string" ? r.title.slice(0, 60) : null })) };
    }
    const api = Object.freeze({ motionsOf, partsOf, check, candidates, create, exportWork, importWork, rolesOf: (w, p) => rolesOf(w, index(p).scenes.get(w.scene), index(p)), ROLE_DEFAULTS, ROLE_NAMES, KEI });
    if (typeof module === "object" && module.exports) module.exports = api;
    else root.KeiWorks = api;
})(typeof window !== "undefined" ? window : globalThis);
