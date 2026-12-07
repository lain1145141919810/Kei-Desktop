"use strict";
// Works on the desktop (docs/sdk/DESIGN.md). A work combines parts from any authors; this file shows the active one.
// Three ways to draw it (docs/sdk/RENDER.md):
//   official  — the Official Cinematic Renderer: the official office (kei-character.js, untouched), when no work is active
//   universal — the Universal Renderer: any scene, any VRM, VRMA motions, live HAST-SEC motion on top (stage/generic/)
//   external  — a renderer page of a plugin (slot "renderer", permission render.scene), fed through the Render API
// Conversation, agents and plugins keep running whatever draws. Nothing here knows a particular work or renderer.
(function () {
    const api = window.kei?.content, W = window.KeiWorks, F = window.KeiFit;
    if (!api || !W || !F) return;
    const KEY = "kei-works-v1", FIT = "kei-fit-v1";
    let fits = (() => { try { return window.KeiContentOptions?.studio ? {} : JSON.parse(localStorage.getItem(FIT) || "{}") ?? {}; } catch { return {}; } })();
    const saveFits = () => keep("fits", fits);
    const ALIAS = { "generic.standard": "universal.standard", "generic.toon": "universal.toon" };
    const stageNode = document.getElementById("character-stage");
    let officialApi = null;
    const official = () => officialApi?.get(stageNode);
    let fellBack = false, cinematic = null, cinematicCharacter = null, packages = [], store = load(), shownId = null, universal = null, mounting = null, notice = "", looks = new Map(), renderers = [], external = null, report = null;
    const listeners = new Set();
    function load() { if (window.KeiContentOptions?.studio) return { active: null, items: [] }; try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); if (v && Array.isArray(v.items)) return { active: v.active ?? null, items: v.items }; } catch { /* first run */ } return { active: null, items: [] }; }
    // Kei Studio keeps its own choice of the work it shows; the one Kei shows is in the shared file ("Kei で確認").
    const STUDIO = Boolean(window.KeiContentOptions?.studio);
    let keiActive = null;
    function save() { keep("works", STUDIO ? { active: keiActive, items: store.items } : store); }
    // The user's works, looks and fits are files shared with Kei Studio (docs/sdk/STUDIO.md); localStorage keeps a copy
    // so the desktop starts at once, and is what an older version left (brought into the files on the first start).
    const LOCAL = { works: KEY, looks: "kei-looks-v1", fits: FIT };
    const last = {};
    // The version of each file this window last had (from the app); a save sends it, and the app applies only the
    // fields this window changed since, so a save never undoes what another window or app changed meanwhile.
    const ver = {};
    let ready = false;          // until the files were read, nothing older is written over them
    function keep(name, value) {
        const text = JSON.stringify(value);
        last[name] = text;
        if (!STUDIO) try { localStorage.setItem(LOCAL[name], text); } catch { /* the file has it */ }
        if (ready) void api.user?.set(name, value, ver[name])?.then?.(r => {
            if (!r?.ok) return;
            if (Number.isInteger(r.version)) ver[name] = r.version;
            if (r.value !== undefined && r.value !== null) adopt(name, r.value, r.version);     // merged with a change made elsewhere
        })?.catch?.(() => {});
    }
    const sansThumb = w => w ? JSON.stringify({ ...w, thumb: undefined }) : null;
    function adopt(name, value, version) {
        if (Number.isInteger(version)) ver[name] = version;
        const text = JSON.stringify(value);
        if (value === null || value === undefined || last[name] === text) return false;
        last[name] = text;
        if (!STUDIO) try { localStorage.setItem(LOCAL[name], text); } catch { /* the file has it */ }
        if (name === "works" && Array.isArray(value.items)) {
            const before = sansThumb(shown());
            keiActive = value.active ?? null;
            store = { active: STUDIO ? (value.items.some(w => w.id === store.active) ? store.active : null) : keiActive, items: value.items };
            // Only a change that matters to the picture shows the work again (not a new thumbnail, not an echo).
            if (before !== sansThumb(store.items.find(w => w.id === store.active)) || shownId !== store.active) void show().then(changed); else changed();
        } else if (name === "looks" && Array.isArray(value)) {
            mine = value;
            if (!draft && lookId().startsWith("mine/")) void applyLook();
            changed();
        } else if (name === "fits" && value && typeof value === "object") { fits = value; applyFit(); changed(); }
        return true;
    }
    async function bringIn() {
        if (!api.user) return;
        for (const name of ["works", "looks", "fits"]) {
            const r = await api.user.get(name).catch(() => null);
            if (r?.ok && r.value !== null) adopt(name, r.value, r.version);
            else if (r?.ok && !STUDIO) { const local = localStorage.getItem(LOCAL[name]); if (local) await api.user.set(name, JSON.parse(local)).catch(() => {}); }
        }
        ready = true;
    }
    const changed = () => { for (const f of listeners) try { f(); } catch { /* next */ } document.dispatchEvent(new CustomEvent("kei:content")); };
    const bytes = v => { const u8 = v instanceof Uint8Array ? v : new Uint8Array(v?.data ?? v); return u8.slice().buffer; };
    const live = () => packages.filter(p => !p.broken);
    const pkgOf = ref => live().find(p => ref?.startsWith(p.id + "/"));
    const find = (kind, ref) => pkgOf(ref)?.[kind]?.find(x => x.id === ref) ?? null;
    const motionRefs = m => !m ? [] : typeof m === "string" ? [m] : [m.start, m.loop, m.end].filter(Boolean);
    const work = () => store.items.find(w => w.id === store.active) ?? null;
    const shown = () => store.items.find(w => w.id === shownId) ?? null;
    async function read(ref, kind) {
        const item = find(kind, ref), pkg = pkgOf(ref);
        if (!item) throw Object.assign(new Error(`${ref} is not installed`), { code: "content_missing", ref });
        const reply = await api.read(pkg.id, item.file);
        if (!reply?.ok) throw Object.assign(new Error(reply?.error?.message || reply?.error?.code), { code: reply?.error?.code, ref });
        return { item, data: bytes(reply.value) };
    }
    async function readText(pkgId, file) {
        const reply = await api.read(pkgId, file);
        if (!reply?.ok) throw Object.assign(new Error(reply?.error?.code), { code: reply?.error?.code });
        return new TextDecoder().decode(bytes(reply.value));
    }
    // The performances of the shown work that can really play, as KeiBindings sees them.
    function register() {
        const w = shown();
        const ok = new Set(w ? (report?.performances ?? []).filter(p => p.ok).map(p => p.id) : []);
        window.KeiBindings?.register("content", live().flatMap(p => p.performances).filter(x => ok.has(x.id)).map(x => ({
            id: x.id, label: x.title, scene: null,
            spec: { ...specOf(x), ...(x.cinematic ? { cinematic: x.cinematic } : {}) },
        })));
    }

    // What the stage plays: a performance's fields (and its steps), without the empty ones.
    // Kei Studio has no activities: it plays the performance the creator picks (the first one by default).
    let studioPerf = null;
    const playable = () => (report?.performances ?? []).filter(p => p.ok).map(p => live().flatMap(x => x.performances).find(x => x.id === p.id)).filter(Boolean);
    function studioPlay(auto = false) {
        // Kei Scene loads KeiBindings: there the activities choose, as in Kei (a performance is played only when asked).
        if (!STUDIO || !universal || !shownId || (auto && window.KeiBindings)) return;
        const list = playable(), p = list.find(x => x.id === studioPerf) ?? list[0];
        if (p) { studioPerf = p.id; universal.stage.perform(specOf(p)); }
    }
    function specOf(x) {
        const one = y => Object.fromEntries(Object.entries({ wear: y.wear?.length ? y.wear : undefined, anchor: y.anchor ?? undefined, spot: y.spot ?? undefined, camera: y.camera ?? undefined,
            motion: typeof y.motion === "string" ? { loop: y.motion } : y.motion ?? undefined, expression: y.expression ?? undefined, gesture: y.gesture ?? undefined,
            hold: y.hold?.length ? y.hold : undefined, talk: y.talk ?? undefined, seconds: y.seconds ?? undefined, via: y.via?.length ? y.via : undefined }).filter(([, v]) => v !== undefined));
        return { ...one(x), ...(x.steps?.length ? { steps: x.steps.map(one), moves: x.moves, loop: x.loop || undefined } : {}) };
    }
    async function refresh(list) {
        const reply = list ? { ok: true, value: list } : await api.list().catch(() => null);
        if (!reply?.ok) return;
        packages = reply.value.items ?? [];
        looks = new Map();
        for (const p of live()) for (const l of p.looks ?? []) {
            // The shader files are read here; the renderer gets text, never a path.
            try {
                const text = f => f ? readText(p.id, f) : null;
                looks.set(l.id, { ...l, post: await text(l.post), passes: await Promise.all((l.passes ?? []).map(async x => ({ ...x, post: await text(x.post) }))),
                    materials: await Promise.all((l.materials ?? []).map(async m => ({ ...m, fragment: await text(m.fragment), vertex: await text(m.vertex) }))) });
            } catch { looks.set(l.id, { ...l, post: null, passes: [], materials: [], broken: true }); }
        }
        const entries = await window.kei.entries?.().catch(() => null);
        renderers = entries?.ok ? entries.entries.filter(e => e.slot === "renderer") : [];
        hast.entry = entries?.ok ? entries.entries.find(e => e.id === "motion-provider") ?? null : null;
        await show();
        changed();
    }

    // The active work, or the official office when there is none or it cannot be shown. The choice is kept either way.
    async function show() {
        const w = work();
        if (!w) { notice = ""; report = null; return unmount(); }
        report = W.check(w, packages);
        if (!report.ok) {
            notice = `「${w.title}」は今は表示できません：${report.items.filter(i => i.status === "missing").map(i => i.message).join("、") || "使える演出がありません"}。足りないものを入れると元に戻ります。`;
            return unmount();
        }
        notice = "";
        // The Official Cinematic renderer for a work in the official office (its parts that it can show).
        if (!STUDIO && lookId() === "official" && find("scenes", w.scene)?.cinematic === "office") return showCinematic(w);
        if (cinematic) leaveCinematic();
        if (shownId === w.id && universal && !mounting && universal.key === mountKey(w)) { register(); await applyLayout(w); return applyLook(); }
        if (shownId !== w.id) studioPerf = null;
        return mount(w);
    }
    // A working folder that changed (its rev) makes the work load again, so an export from Blender shows at once.
    const mountKey = w => JSON.stringify([w.scene, w.character, w.performances, report?.performances.map(p => p.ok), [...usedPackages(w)].map(id => packages.find(p => p.id === id)?.rev ?? 0)]);

    async function mount(w) {
        const ticket = mounting = Symbol();
        try {
            // A developer can hand in another module with the same createStage contract (docs/sdk/RENDER.md).
            const mod = window.KeiGenericStageModule ?? await import("./generic/kei-generic-stage.js");
            if (!universal) {
                const canvas = document.createElement("canvas");
                canvas.id = "kei-generic-stage";
                canvas.setAttribute("aria-label", "シーン");
                document.getElementById("scene-background-layer")?.after(canvas);
                const stage = mod.createStage(canvas, { activity: () => window.KeiActivity?.snapshot() ?? { active: [] }, onError: (where, e) => console.warn("[universal renderer]", where, e?.message ?? e) });
                universal = { stage, canvas, mod, motions: new Set(), props: new Set(), character: null };
                canvas.addEventListener("click", click);
                canvas.addEventListener("pointermove", hover);
                new ResizeObserver(() => stage.resize()).observe(canvas);
            }
            const { stage } = universal, scene = find("scenes", w.scene);
            const sceneFile = await read(w.scene, "scenes");
            if (ticket !== mounting) return;
            await stage.loadScene(sceneFile.data, { id: w.scene, home: scene.home, camera: scene.camera });
            // A changed working folder reloads what came from it.
            if (universal.characterRev !== revOf(w.character)) universal.character = null;
            for (const ref of [...universal.motions]) if (universal.revs?.[ref] !== revOf(ref)) universal.motions.delete(ref);
            if (universal.character !== w.character) {
                const vrm = w.character === W.KEI ? bytes((await window.kei.characterAssets.read("vrm")).value) : (await read(w.character, "characters")).data;
                await stage.setCharacter(vrm);
                universal.character = w.character;
                universal.characterRev = revOf(w.character);
                universal.motions.clear();
                universal.wearables = new Set();
                hast.rig = null;
            }
            const perfs = (report.performances ?? []).filter(p => p.ok).map(p => live().flatMap(x => x.performances).find(x => x.id === p.id)).filter(Boolean);
            for (const ref of new Set([...motionRefs(scene.idle), ...perfs.flatMap(p => W.motionsOf(p))])) {
                if (universal.motions.has(ref)) continue;
                const m = await read(ref, "motions");
                await stage.defineMotion(ref, m.data, { loop: m.item.loop });
                universal.motions.add(ref);
                (universal.revs ??= {})[ref] = revOf(ref);
            }
            await loadWearables([...(w.wear ?? []), ...perfs.flatMap(p => W.partsOf(p).flatMap(x => x.wear ?? []))]);
            applyFit();
            stage.wear((w.wear ?? []).filter(r => universal.wearables?.has(r)));
            for (const ref of new Set(perfs.flatMap(p => W.partsOf(p).flatMap(x => (x.hold ?? []).map(h => h.prop))))) {
                if (universal.props.has(ref)) continue;
                await stage.defineProp(ref, (await read(ref, "props")).data);
                universal.props.add(ref);
            }
            await applyLayout(w);
            if (ticket !== mounting) return;
            universal.idle = scene.idle;
            universal.key = mountKey(w);
            shownId = w.id;
            official()?.setVisible?.(false);
            document.body.classList.add("kei-generic-scene");
            stage.resize();
            stage.setMoves?.(perfs.find(p => p.moves?.walk)?.moves ?? null);
            tellTime();
            register();
            studioPlay(true);
            await applyLook();
            window.KeiBindings?.apply();
            document.dispatchEvent(new CustomEvent("kei:office-ready"));
            const shot = w.id;
            setTimeout(() => { if (shownId !== shot || external || cinematic) return; const img = universal.stage.capture?.(320); if (img) { const x = store.items.find(i => i.id === shot); if (x) { x.thumb = img; save(); changed(); } } }, 4000);
        } catch (error) {
            if (ticket !== mounting) return;
            notice = `作品を表示できませんでした（${error.code || error.message}）。公式オフィスに戻しました。`;
            console.warn("[works]", error);
            unmount();
        } finally { if (ticket === mounting) mounting = null; changed(); }
    }
    // ---- Official Cinematic for a work: the official renderer draws, with the work's character (a VRM goes in through
    // the official model loader), its bindings (each performance names its official equivalent) and its roles.
    async function showCinematic(w) {
        mounting = null;
        closeExternal();
        universal?.stage.stop();
        document.body.classList.remove("kei-generic-scene", "kei-external-scene");
        official()?.setVisible?.(true);
        cinematic = w.id; shownId = w.id;
        register();
        if (w.character !== W.KEI && cinematicCharacter !== w.character) {
            try {
                const ok = await official()?.select?.("vrm", (await read(w.character, "characters")).data);
                cinematicCharacter = ok === false ? null : w.character;
                if (ok === false) notice = "このキャラクターは公式シネマティックで読み込めませんでした（VRM 1.0 の全身骨格が必要です）。";
            } catch (error) { notice = `キャラクターを読み込めませんでした（${error.code || error.message}）。`; }
        } else if (w.character === W.KEI && cinematicCharacter) await restoreCharacter();
        window.KeiBindings?.apply();
        changed();
    }
    async function restoreCharacter() {
        cinematicCharacter = null;
        try {
            const list = await window.kei.avatars?.list?.();
            const active = list?.ok ? list.value.active : null;
            const reply = active ? await window.kei.avatars.read(active) : await window.kei.characterAssets.read("vrm");
            if (reply?.ok) await official()?.select?.("vrm", bytes(reply.value));
        } catch { /* the official stage keeps what it has */ }
    }
    function leaveCinematic() { cinematic = null; if (cinematicCharacter) void restoreCharacter(); }
    // The official room's things, in the work's roles: what a click on them does in this work.
    const OFFICIAL_OBJECTS = { monitor: "object.monitor", board: "object.board", shelf: "object.archive", lounge: "object.sofa" };
    function cinematicAction(id) {
        if (!cinematic || !OFFICIAL_OBJECTS[id]) return null;
        const w = shown(), hit = W.rolesOf(w, packages).find(o => o.name === OFFICIAL_OBJECTS[id]);
        const own = w.bindings?.objects?.[hit?.id];
        const action = own ?? hit?.action;
        return action && action !== "default" ? action : null;
    }
    function unmount() {
        mounting = null;
        facadeCache = null;
        if (cinematic) leaveCinematic();
        closeExternal();
        if (shownId || universal) {
            universal?.stage.stop();
            document.body.classList.remove("kei-generic-scene", "kei-external-scene");
            official()?.setVisible?.(true);
        }
        shownId = null;
        window.KeiBindings?.register("content", []);
        window.KeiBindings?.apply();
    }

    const revOf = ref => packages.find(p => ref?.startsWith?.(p.id + "/"))?.rev ?? 0;
    // The work's layout over its room (docs/sdk/STUDIO-LAYOUT.md): the things placed in it are props, loaded first.
    async function applyLayout(w) {
        const stage = universal?.stage;
        if (!stage?.setLayout) return;
        for (const ref of new Set((w.layout?.items ?? []).map(i => i?.prop).filter(r => typeof r === "string"))) {
            if (universal.props.has(ref) || !find("props", ref)) continue;
            try { await stage.defineProp(ref, (await read(ref, "props")).data); universal.props.add(ref); } catch (error) { console.warn("[works] layout", ref, error?.message ?? error); }
        }
        stage.setLayout(w.layout ?? null);
    }
    async function loadWearables(refs) {
        for (const ref of new Set(refs)) {
            if (universal.wearables?.has(ref) || !find("wearables", ref)) continue;
            const item = await read(ref, "wearables");
            await universal.stage.defineWearable(ref, item.data, item.item);
            (universal.wearables ??= new Set()).add(ref);
        }
    }
    // ---- the fit of the shown character (fit.js): the user's settings over the automatic face map
    const characterOf = () => shown()?.character ?? null;
    function applyFit() {
        if (!universal || !characterOf()) return null;
        const resolved = F.resolve(fits[characterOf()], universal.stage.expressions());
        universal.stage.setFit(resolved);
        return resolved;
    }

    // ---- time of day: the work's choice ("auto" follows the desktop's hour) drives the scene's tagged lights
    function hourNow() { const w = shown(); if (Number.isFinite(w?.time)) return w.time; const f = window.KeiFilm?.hour?.(); if (Number.isFinite(f)) return f; const d = new Date(); return d.getHours() + d.getMinutes() / 60; }
    function tellTime() { if (universal && shownId) universal.stage.setTime(hourNow()); if (external) external.hour = hourNow(); }
    setInterval(tellTime, 30000);

    // ---- conversation → the talk layer: she looks up when spoken to and while she answers, then goes back.
    function conversation() {
        if (!universal || !shownId) return;
        const speaking = stageNode?.classList.contains("is-voicing") || Boolean(document.querySelector("#subtitle-container.is-speaking"));
        const listening = Boolean(document.querySelector("#user-echo.is-waiting")) || document.activeElement?.id === "composer-input" && Boolean(document.getElementById("composer-input")?.value.trim());
        const mode = speaking ? "speaking" : listening ? "listening" : null;
        universal.stage.converse(mode);
        if (external) external.mode = mode;
    }
    setInterval(conversation, 150);

    // ---- HAST-SEC live motion on top of the work's fixed motion (the same provider the official renderer uses).
    const hast = { entry: null, tag: null, bones: null, rig: null };
    async function hastCall(action, args) {
        if (!hast.tag) {
            if (!hast.entry) return { state: "fallback", code: "provider_unavailable" };
            const opened = await window.kei.pages.open(hast.entry.pluginId, hast.entry.id).catch(() => null);
            if (!opened?.ok) return { state: "fallback", code: opened?.error?.code ?? "provider_unavailable" };
            hast.tag = opened.frame.tag;
        }
        const reply = await window.kei.pages.call(hast.tag, { type: "kei:call", id: "w" + Math.random().toString(36).slice(2), action, arguments: args }).catch(() => null);
        if (!reply?.ok && ["page_closed", "frame_closed"].includes(reply?.error?.code)) hast.tag = null;
        return reply?.ok ? reply.result : { state: "fallback", code: reply?.error?.code ?? "provider_unavailable" };
    }
    async function solve(step) {
        if (!hast.bones) { const c = await hastCall("catalog", {}); if (!Array.isArray(c?.bones)) return { state: "fallback", code: c?.code ?? "provider_unavailable" }; hast.bones = c.bones; }
        hast.rig ??= universal.stage.hastRig(hast.bones);
        if (!hast.rig) return { state: "fallback", code: "rig_mismatch" };
        let r = await hastCall("solve", { motion: step.motion, speed: step.speed ?? 1, strength: step.strength ?? 1, ...(step.plan ? { plan: step.plan } : {}), rig: hast.rig, preferReady: true });
        const until = Date.now() + 30000;
        while (r?.state === "pending" && Date.now() < until) { await new Promise(res => setTimeout(res, 60)); r = await hastCall("solve.poll", { jobId: r.jobId }); }
        return r;
    }
    async function playSequence(steps, hooks = {}) {
        const completed = [], skipped = [];
        for (const [i, step] of (steps ?? []).entries()) {
            if (!universal || !shownId) { skipped.push(i); continue; }
            const solved = await solve(step);
            if (solved?.state !== "ready" || !solved.clip) { skipped.push(i); hooks.onStepSkipped?.(i, step, { reason: solved?.code ?? "unavailable" }); continue; }
            const durationMs = Math.round((solved.clip.frames.length - 1) / solved.clip.rate * 1000);
            hooks.onStepStart?.(i, step, { beat: solved.clip.beat, durationMs, diagnostics: solved.diagnostics });
            const done = external ? (external.overlay = { clip: solved.clip, at: Date.now() }, pushExternal(external, true), new Promise(r => setTimeout(() => r({ state: "completed" }), durationMs))) : universal.stage.overlay(solved.clip);
            const outcome = await done;
            hooks.onStepEnd?.(i, step, outcome.state);
            if (outcome.state === "completed") completed.push(i);
        }
        return { state: skipped.length === (steps ?? []).length && skipped.length ? "fallback" : "completed", completedSteps: completed, skippedSteps: skipped };
    }

    // ---- looks and renderers
    const lookId = () => { const w = shown(); const id = w?.look ?? "universal.standard"; return ALIAS[id] ?? id; };
    // The user's own looks (docs/sdk/RENDER.md): a base look plus the user's tuning, small enough to share as text.
    const LOOKS_KEY = "kei-looks-v1";
    let mine = (() => { try { if (window.KeiContentOptions?.studio) return []; const v = JSON.parse(localStorage.getItem(LOOKS_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } })(), draft = null;
    const saveMine = () => keep("looks", mine);
    const TUNE = ["base", "exposure", "environment", "shadows", "background", "sun", "lamps", "grade", "bloom", "outline", "passes"];
    // A user's effect: GLSL written in Kei Render, after the look's own passes (at most 3, 24 KB each, one number: strength).
    const passesOf = v => (Array.isArray(v) ? v : []).filter(p => typeof p?.post === "string" && p.post.trim() && p.post.length <= 24 * 1024).slice(0, 3)
        .map(p => ({ post: p.post, ...(p.title ? { title: String(p.title).slice(0, 40) } : {}), uniforms: { strength: Number.isFinite(p.uniforms?.strength) ? Math.min(2, Math.max(0, p.uniforms.strength)) : 1 } }));
    function cleanTune(t) { return Object.fromEntries(Object.entries(t && typeof t === "object" ? t : {}).filter(([k]) => TUNE.includes(k)).map(([k, v]) => [k, k === "passes" ? passesOf(v) : typeof v === "object" && v !== null ? JSON.parse(JSON.stringify(v)) : v]).filter(([k, v]) => k !== "passes" || v.length)); }
    // The full spec of any look id: built-in, from a package, or the user's (its base, then the tuning on top).
    function resolveLook(id, depth = 0) {
        const own = mine.find(l => l.id === id);
        if (own && depth < 3) { const base = resolveLook(own.basedOn, depth + 1) ?? { id: "universal.standard" }; return merge(base, own.tune, own.id, own.title); }
        return looks.get(id) ?? (universal?.mod.LOOKS ?? []).find(l => l.id === id) ?? null;
    }
    function merge(base, tune = {}, id, title) {
        const out = { ...base, id: id ?? base.id, title: title ?? base.title };
        for (const [k, v] of Object.entries(tune)) out[k] = k === "passes" ? [...(base.passes ?? []), ...passesOf(v)] : v && typeof v === "object" && !Array.isArray(v) ? { ...(base[k] ?? {}), ...v } : v;
        return out;
    }
    function lookList() {
        if (!shownId) return [{ id: "official", title: "公式シネマティック（焼き込み照明）", mode: "official" }];
        const cine = !STUDIO && find("scenes", shown()?.scene)?.cinematic === "office" ? [{ id: "official", title: "公式シネマティック（焼き込み照明・公式の動き）", mode: "cinematic" }] : [];
        return [...cine, ...(universal?.mod.LOOKS ?? []).map(l => ({ id: l.id, title: "汎用：" + l.title, mode: "universal" })),
            ...[...looks.values()].map(l => ({ id: l.id, title: "汎用：" + l.title + (l.broken ? "（読めません）" : ""), mode: "universal" })),
            ...mine.map(l => ({ id: l.id, title: "自分：" + l.title + (resolveLook(l.basedOn) ? "" : `（元の描き方 ${l.basedOn} が未導入）`), mode: "universal" })),
            ...renderers.map(e => ({ id: `external:${e.pluginId}/${e.id}`, title: "外部：" + e.title, mode: "external" }))];
    }
    async function applyLook() {
        if (!universal || !shownId) return null;
        fellBack = false;
        const id = lookId();
        // Kei Studio draws with the Universal Renderer only; Cinematic and plugin renderers are checked in Kei.
        if (STUDIO && (id === "official" || (id.startsWith("external:") && !renderers.some(e => `external:${e.pluginId}/${e.id}` === id)))) return useUniversal("universal.standard");
        if (id.startsWith("external:")) {
            const entry = renderers.find(e => `external:${e.pluginId}/${e.id}` === id);
            if (!entry) { fellBack = true; notice = `描画「${id.slice(9)}」のプラグインが見つかりません（無効か未導入です）。汎用レンダラーで表示しています（選択は残してあります）。`; return useUniversal("universal.standard"); }
            return openExternal(entry);
        }
        return useUniversal(id);
    }
    function useUniversal(id) {
        closeExternal();
        universal.stage.setDrawing(true);
        document.body.classList.remove("kei-external-scene");
        universal.stage.start();
        draft = null;
        const result = universal.stage.setLook(resolveLook(id) ?? id);
        if (!result.ok) { notice = `描画「${id}」を使えませんでした：${result.warning ?? result.error}。標準の描画に戻しました。`; universal.stage.setLook("universal.standard"); }
        return result;
    }

    // ---- External Render API (docs/sdk/RENDER.md)
    async function openExternal(entry) {
        if (external?.entry === entry && external.tag) return { ok: true };
        closeExternal();
        const { PluginFrameHost } = window.KeiPluginFrames ?? {};
        if (!PluginFrameHost) return useUniversal("universal.standard");
        const box = document.createElement("div");
        box.id = "kei-external-stage";
        document.getElementById("scene-background-layer")?.after(box);
        const ext = external = { entry, box, ready: false, tag: null, allowed: null, sent: "", state: {}, mode: null, overlay: null };
        ext.frames = new PluginFrameHost(window.kei, { allow: "", onRender: (info, kind, data) => onRender(ext, info, kind, data), onClosed: (info, reason) => { if (external === ext) fallback(`描画「${entry.title}」が閉じました（${reason}）`); } });
        try { ext.tag = (await ext.frames.mount(box, entry.pluginId, entry.id))?.tag ?? null; }
        catch (error) { fallback(`描画「${entry.title}」を開けませんでした（${error.code ?? error.message}）`); return { ok: false }; }
        // The universal stage keeps her alive (motions, talk, live gestures, face) without drawing: the renderer gets the pose.
        universal.stage.start();
        universal.stage.setDrawing(false);
        document.body.classList.add("kei-external-scene");
        ext.timer = setTimeout(() => { if (external === ext && !ext.ready) fallback(`描画「${entry.title}」が 15 秒以内に描き始めませんでした`); }, 15000);
        return { ok: true };
    }
    function closeExternal() {
        if (!external) return;
        const ext = external;
        external = null;
        clearTimeout(ext.timer);
        if (ext.tag) ext.frames.close(ext.tag)?.catch?.(() => {});
        ext.box.remove();
    }
    function fallback(why) {
        fellBack = true;
        notice = `${why.replace(/。$/, "")}。汎用レンダラーで表示しています（作品とつながりはそのままです。設定を直したら「もう一度試す」を押してください）。`;
        if (universal && shownId) useUniversal("universal.standard");
        changed();
    }
    // What a renderer may know: the work's parts, their files, and the state to draw. Never the conversation or keys.
    function usedPackages(w) { return new Set(JSON.parse(W.exportWork(w, packages)).requires.map(r => r.id)); }
    function description() {
        const w = shown(), scene = find("scenes", w.scene), d = universal.stage.describe();
        const file = ref => { const kind = ["characters", "motions", "scenes", "props"].find(k => find(k, ref)); const p = pkgOf(ref); return kind && p ? { package: p.id, file: find(kind, ref).file } : null; };
        const perfs = (report?.performances ?? []).filter(p => p.ok).map(p => live().flatMap(x => x.performances).find(x => x.id === p.id)).filter(Boolean);
        return {
            api: 2, work: { id: w.id, title: w.title },
            scene: { id: w.scene, title: scene.title, ...file(w.scene), home: scene.home, camera: scene.camera, anchors: d.anchors, spots: d.spots, cameras: d.cameras, objects: W.rolesOf(w, packages).map(o => ({ id: o.id, label: o.label, role: o.role, action: o.action })), screens: d.screens },
            character: w.character === W.KEI ? { id: "kei", official: true } : { id: w.character, ...file(w.character) },
            motions: [...new Set(perfs.flatMap(p => W.motionsOf(p)))].map(r => ({ id: r, ...file(r), loop: find("motions", r)?.loop })),
            props: [...new Set(perfs.flatMap(p => W.partsOf(p).flatMap(x => (x.hold ?? []).map(h => h.prop))))].map(r => ({ id: r, ...file(r) })),
            wearables: [...new Set([...(w.wear ?? []), ...perfs.flatMap(p => W.partsOf(p).flatMap(x => x.wear ?? []))])].filter(r => find("wearables", r)).map(r => ({ id: r, package: pkgOf(r).id, file: find("wearables", r).file })),
            performances: perfs.map(p => ({ id: p.id, title: p.title, ...specOf(p) })),
            package: pkgOf(w.scene).id,
        };
    }
    function stateOf(ext) {
        return {
            performance: ext.state.performance ?? null, face: ext.state.face ?? "neutral", gesture: ext.state.gesture ?? null,
            conversation: ext.mode ?? null, overlay: ext.overlay ?? null,
            activity: (window.KeiActivity?.snapshot().active ?? []).map(a => a.id),
            labels: Object.fromEntries((window.KeiActivity?.snapshot().active ?? []).map(a => [a.id, a.label])),
            speaking: Boolean(stageNode?.classList.contains("is-voicing")), thinking: Boolean(document.querySelector("#user-echo.is-waiting")),
            environment: { theme: document.documentElement.dataset.theme ?? null, hour: Number(hourNow().toFixed(2)) },
        };
    }
    function pushExternal(ext, force = false) {
        if (!ext?.ready || external !== ext) return;
        const state = stateOf(ext), text = JSON.stringify(state);
        if (!force && text === ext.sent) return;
        ext.sent = text;
        ext.frames.sendTo(ext.entry.pluginId, { type: "kei:render", kind: "state", state });
    }
    setInterval(() => pushExternal(external), 250);
    // Render API v2: the exact pose of every frame's result, ten times a second, for renderers that draw the body themselves.
    setInterval(() => { const ext = external; if (ext?.ready && universal) ext.frames.sendTo(ext.entry.pluginId, { type: "kei:render", kind: "pose", pose: universal.stage.pose() }); }, 100);
    async function onRender(ext, info, kind, data) {
        if (external !== ext) return { ok: false, error: { code: "page_closed" } };
        ext.allowed ??= await window.kei.pages.renderAllowed?.(info.tag).catch(() => false) ?? false;
        if (!ext.allowed) { if (!ext.ready) setTimeout(() => fallback(`描画「${ext.entry.title}」に「選んだシーンを描く」の許可がありません`), 500); return { ok: false, error: { code: "scope_denied" } }; }
        if (kind === "ready") { ext.ready = true; clearTimeout(ext.timer); setTimeout(() => pushExternal(ext, true), 0); return { ok: true, result: description() }; }
        if (kind === "read") {
            if (data?.official === "character") {
                if (shown()?.character !== W.KEI) return { ok: false, error: { code: "scope_denied" } };
                const r = await window.kei.characterAssets.read("vrm");
                return r?.ok ? { ok: true, result: { bytes: bytes(r.value) } } : { ok: false, error: { code: "content_missing_file" } };
            }
            if (typeof data?.package !== "string" || typeof data?.file !== "string" || !usedPackages(shown()).has(data.package)) return { ok: false, error: { code: "scope_denied" } };
            const r = await api.read(data.package, data.file);
            return r?.ok ? { ok: true, result: { bytes: bytes(r.value) } } : { ok: false, error: { code: r?.error?.code ?? "content_missing_file" } };
        }
        if (kind === "pick") {
            const hit = W.rolesOf(shown(), packages).find(o => o.id === data?.object);
            if (!hit) return { ok: false, error: { code: "invalid_request" } };
            act(hit);
            return { ok: true };
        }
        if (kind === "error") { fallback(`描画「${ext.entry.title}」で描けませんでした：${String(data?.message ?? "").slice(0, 240)}`); return { ok: true }; }
        return { ok: false, error: { code: "invalid_request" } };
    }
    const externalAdapter = ext => ({
        perform(spec) { ext.state = { ...ext.state, performance: spec ?? null }; pushExternal(ext); return true; },
        face(name) { ext.state = { ...ext.state, face: name }; pushExternal(ext); return true; },
        gesture(name) { ext.state = { ...ext.state, gesture: { name, at: Date.now() } }; pushExternal(ext); return true; },
        objects: () => W.rolesOf(shown(), packages).map(o => ({ id: o.id, label: o.label })),
        snapshot: () => ({ model: "external", renderer: `${ext.entry.pluginId}/${ext.entry.id}`, ready: ext.ready }),
    });
    const active = () => external ? externalAdapter(external) : universal?.stage;

    // A click: the user's choice for this object, else for its role in this work, else the defaults (works.js).
    function act(hit) {
        const action = window.KeiBindings?.objectAction(hit.id) ?? "default";
        const chosen = action !== "default" ? action : W.rolesOf(shown(), packages).find(o => o.id === hit.id)?.action ?? hit.action;
        // Told first, so an editor (Kei Scene) can say what a click does even where it cannot do it.
        document.dispatchEvent(new CustomEvent("kei:object-click", { detail: { id: hit.id, label: hit.label, role: hit.role ?? null, action: chosen ?? "default" } }));
        if (chosen && chosen !== "default") window.KeiBindings?.run(chosen, hit.id);
    }
    function click(event) { const hit = universal?.stage.pick(event.clientX, event.clientY); if (hit) act(hit); }
    function hover(event) { universal.canvas.style.cursor = universal.stage.pick(event.clientX, event.clientY) ? "pointer" : ""; }

    // The stage the rest of the desktop sees while a work is shown: the official stage's names, answered by the work.
    function facade(real) {
        const vrm1 = () => universal?.stage.vrm()?.meta?.metaVersion === "1";
        // Nothing going on: the room's idle motion, else the work's first performance (never a bare T-pose).
        const idle = () => universal.idle ? { motion: typeof universal.idle === "string" ? { loop: universal.idle } : universal.idle, idle: true } : (playable()[0] ? specOf(playable()[0]) : null);
        return Object.freeze({
            ...real,
            // "vrm" when live motion is possible, so the conversation sends its gestures here as it would to the office.
            snapshot: () => ({ ...(real?.snapshot?.() ?? {}), model: vrm1() && hast.entry ? "vrm" : "universal", renderer: external ? "external" : "universal", work: shown()?.id ?? null, visible: true, room: null }),
            face: name => active().face(name),
            gesture: (name, strength) => active().gesture(name, strength),
            perform: spec => { universal.stage.perform(spec ?? idle()); return active() === universal.stage ? true : active().perform(spec ?? idle()); },
            direct: () => {},
            objects: () => active().objects(),
            hitPoint: () => false,
            present: () => true,
            setVisible: () => {},
            stay() {}, smile() {},
            expressions: Object.freeze({ request: () => Promise.resolve({ state: "fallback", code: "renderer_unsupported" }), interrupt() {}, snapshot: () => ({ provider: null, face: null }) }),
            motion: Object.freeze({ ...(real?.motion ?? {}), inspect: () => (vrm1() ? { rig: true } : null),
                request: async r => { const out = await playSequence([r]); return out.completedSteps.length ? { state: "ready" } : { state: "fallback", code: "unavailable" }; },
                playSequence, playSyncedSequence: (steps, _sync, hooks) => playSequence(steps, hooks),
                review: () => Promise.resolve({ state: "fallback", code: "renderer_unsupported" }), prewarm: () => Promise.resolve({ done: false, count: 0 }), interrupt() {}, retry: () => Promise.resolve(null) }),
        });
    }
    // The same object each time for the same stage: bindings.js compares it to know it already played there (a new
    // object each call made it play again every 1.5 s, and Kei Scene rebuilt its panel each time).
    let facadeCache = null;
    function facadeOf(real) {
        if (facadeCache?.universal !== universal || facadeCache.real !== real) facadeCache = { universal, real, api: facade(real) };
        return facadeCache.api;
    }
    function wrap() {
        const realApi = window.KeiCharacterStage;
        if (!realApi || realApi.keiContent) return Boolean(realApi);
        officialApi = realApi;
        window.KeiCharacterStage = Object.freeze({ ...realApi, keiContent: true, get: node => shownId && universal && !cinematic && node === stageNode ? facadeOf(realApi.get(node)) : realApi.get(node), official: node => realApi.get(node) });
        return true;
    }
    if (!wrap()) { const t = setInterval(() => { if (wrap()) { clearInterval(t); void show(); } }, 200); }

    window.KeiContent = Object.freeze({
        // KeiBindings keeps each work's table inside the work.
        activeScene: () => shownId ? "work" : "office",
        activeWork: () => shown(),
        saveWork(w) { const i = store.items.findIndex(x => x.id === w.id); if (i >= 0) store.items[i] = w; save(); changed(); },
        mode: () => !shownId ? "official" : cinematic ? "cinematic" : external ? "external" : "universal",
        cinematicAction,
        works: () => store.items.map(w => ({ ...w })), activeId: () => store.active, report: () => report, notice: () => notice,
        packages: () => packages.map(p => ({ ...p })), looks: lookList, look: () => shownId ? lookId() : "official",
        candidates: (scene, character) => W.candidates(scene, character, packages),
        check: w => W.check(w, packages),
        async create(parts) { const w = W.create({ ...parts, packages }); store.items.push(w); store.active = w.id; save(); await show(); changed(); return w; },
        async update(id, patch) { const i = store.items.findIndex(x => x.id === id); if (i < 0) return; store.items[i] = { ...store.items[i], ...patch }; save(); await show(); changed(); },
        async choose(id) { store.active = id && store.items.some(w => w.id === id) ? id : null; notice = ""; save(); await show(); changed(); },
        async setTime(value) { const w = work(); if (!w) return; w.time = value === "auto" ? undefined : Number(value); save(); tellTime(); changed(); },
        time: () => ({ value: Number.isFinite(work()?.time) ? work().time : "auto", hour: hourNow() }),
        // After an external renderer failed: the same work, bindings and choice, tried again (a fixed setting is read anew).
        fellBack: () => fellBack,
        async retryLook() { notice = ""; await applyLook(); window.KeiBindings?.apply(); changed(); },
        async chooseLook(id) { const w = work(); if (!w) return; notice = ""; const wasCinematic = Boolean(cinematic); w.look = id; save(); if (id === "official" || wasCinematic) await show(); else await applyLook(); window.KeiBindings?.apply(); changed(); },
        async remove(id) { store.items = store.items.filter(w => w.id !== id); if (store.active === id) store.active = null; save(); await show(); changed(); },
        // A shared work carries the fit of its character, so the receiver sees it as the author tuned it.
        exportWork: id => { const w = store.items.find(x => x.id === id); const out = JSON.parse(W.exportWork(w, packages)); if (fits[w.character]) out.fit = F.clean(fits[w.character]); return JSON.stringify(out, null, 2); },
        async importWork(text) { const w = W.importWork(text); if (w.fit && !fits[w.character]) { fits[w.character] = F.clean(w.fit); saveFits(); } delete w.fit; store.items.push(w); store.active = w.id; save(); await show(); changed(); return w; },
        // ---- Model SDK: fitting, wearing, trying motions on the shown character
        fit: () => characterOf() ? { character: characterOf(), saved: F.clean(fits[characterOf()]), resolved: F.resolve(fits[characterOf()], universal?.stage.expressions() ?? []), expressions: universal?.stage.expressions() ?? [] } : null,
        setFit(patch) { const c = characterOf(); if (!c) return null; fits[c] = F.clean({ ...F.clean(fits[c]), ...patch, faces: { ...(F.clean(fits[c]).faces), ...(patch.faces ?? {}) } }); saveFits(); const r = applyFit(); changed(); return r; },
        resetFit() { const c = characterOf(); if (!c) return; delete fits[c]; saveFits(); applyFit(); changed(); },
        wearables: () => live().flatMap(p => (p.wearables ?? []).map(x => ({ ...x, package: p.id, author: p.author }))),
        async setWear(ids) { const w = work(); if (!w) return; w.wear = ids; save(); if (universal && shownId) { await loadWearables(ids); universal.stage.wear(ids.filter(r => universal.wearables?.has(r))); report = W.check(w, packages); } changed(); },
        motionsInstalled: () => live().flatMap(p => (p.motions ?? []).map(x => ({ ...x, package: p.id, author: p.author }))),
        async tryMotion(ref) {
            if (!universal || !shownId) return false;
            if (!universal.motions.has(ref)) { const m = await read(ref, "motions"); await universal.stage.defineMotion(ref, m.data, { loop: m.item.loop }); universal.motions.add(ref); }
            return universal.stage.tryMotion(ref);
        },
        // A prop ready to be placed in the room (Kei Scene's layout editor). True when the stage has it.
        async useProp(ref) {
            if (!universal || !shownId || !find("props", ref)) return false;
            if (!universal.props.has(ref)) { await universal.stage.defineProp(ref, (await read(ref, "props")).data); universal.props.add(ref); }
            return true;
        },
        propsInstalled: () => live().flatMap(p => (p.props ?? []).map(x => ({ ...x, package: p.id, author: p.author }))),
        tryFace(face) { return universal && shownId ? (universal.stage.face(face), setTimeout(() => universal?.stage.face("neutral"), 2500), true) : false; },
        async linkFolder() { const r = await api.link(); if (r?.ok) await refresh(r.value); return r; },
        // ---- Render SDK: the look editor works on the picture on screen; nothing is saved until the user saves it.
        lookSpec: () => { const id = lookId(); const own = mine.find(l => l.id === id); const base = own ? own.basedOn : id; return { id, base, own: Boolean(own), spec: resolveLook(id), draft }; },
        tuneLook(tune) {
            if (!universal || !shownId || external) return null;
            const id = lookId(), own = mine.find(l => l.id === id);
            const prev = draft ?? own?.tune ?? {}, next = { ...prev };
            for (const [k, v] of Object.entries(tune)) next[k] = v && typeof v === "object" && !Array.isArray(v) ? { ...(prev[k] ?? {}), ...v } : v;
            draft = cleanTune(next);
            // No re-render of the panel here: the slider being dragged must stay the same element.
            return universal.stage.setLook(merge(resolveLook(own ? own.basedOn : id) ?? { id: "universal.standard" }, draft, "draft"));
        },
        discardLook() { draft = null; applyLook(); changed(); },
        async saveLook(title) {
            const id = lookId(), own = mine.find(l => l.id === id);
            if (own && !title) { own.tune = cleanTune(draft ?? own.tune); }
            else mine.push({ id: "mine/" + Math.random().toString(36).slice(2, 10), title: String(title || "自分の見た目").slice(0, 40), basedOn: own ? own.basedOn : id === "official" || id.startsWith("external:") ? "universal.standard" : id, tune: cleanTune(draft ?? {}) });
            saveMine();
            const saved = own && !title ? own : mine.at(-1);
            draft = null;
            await this.chooseLook(saved.id);
            return saved;
        },
        removeLook(id) { mine = mine.filter(l => l.id !== id); saveMine(); if (lookId() === id) this.chooseLook("universal.standard"); changed(); },
        exportLook(id) { const own = mine.find(l => l.id === id); if (!own) return null; const base = own.basedOn.split("/")[0]; return JSON.stringify({ kind: "kei-look", version: 1, title: own.title, basedOn: own.basedOn, requires: own.basedOn.includes("/") && !own.basedOn.startsWith("mine/") ? [{ id: base, version: packages.find(p => p.id === base)?.version ?? null }] : [], tune: own.tune }, null, 2); },
        async importLook(text) {
            const raw = JSON.parse(text);
            if (raw?.kind !== "kei-look" || raw.version !== 1 || typeof raw.basedOn !== "string" || !/^[a-z][a-z0-9./_-]{0,120}$/.test(raw.basedOn)) throw new Error("invalid_look");
            mine.push({ id: "mine/" + Math.random().toString(36).slice(2, 10), title: String(raw.title || "もらった見た目").slice(0, 40), basedOn: raw.basedOn, tune: cleanTune(raw.tune) });
            saveMine(); changed();
            return mine.at(-1);
        },
        myLooks: () => mine.map(l => ({ ...l, available: Boolean(resolveLook(l.basedOn)) })),
        // ---- distribution
        async addZip() { const r = await api.importZip(); if (r?.ok) await refresh(r.value); return r; },
        exportPackage: id => api.exportPackage(id),
        async exportBundle(id) { const w = store.items.find(x => x.id === id); if (!w) return null; const out = JSON.parse(this.exportWork(id)); return api.exportBundle(out, out.requires.map(r => r.id)); },
        async openBundle() {
            const r = await api.openBundle();
            if (!r?.ok) return r;
            await refresh(r.value.list);
            const w = await this.importWork(JSON.stringify(r.value.work));
            return { ok: true, value: { ...r.value, work: w } };
        },
        // ---- gallery: a small picture of each work, taken from the stage a moment after it is shown
        thumbnails: () => Object.fromEntries(store.items.filter(w => w.thumb).map(w => [w.id, w.thumb])),
        async addPackage() { const r = await api.import(); if (r?.ok) await refresh(r.value); return r; },
        async rollbackPackage(id) { const r = await api.rollback?.(id); if (r?.ok) await refresh(r.value); return r ?? { ok: false, error: { code: "unsupported" } }; },
        // Works that come inside a package (format 3, made with Kei Studio): one is taken into one's own works, with the
        // fit of its character when one has none yet.
        packageWorks: () => live().flatMap(p => (p.works ?? []).map(x => ({ id: x.id, title: x.title, description: x.description, package: p.id, author: p.author, scene: x.work.scene, character: x.work.character }))),
        async useWork(ref) {
            const p = live().find(x => (x.works ?? []).some(w => w.id === ref)), item = p?.works.find(w => w.id === ref);
            if (!item) return null;
            const w = W.importWork(JSON.stringify({ ...item.work, title: item.title, kind: "kei-work", format: 1 }));
            delete w.fit; delete w.requires;
            const fit = p.fits?.[w.character];
            if (fit && !fits[w.character]) { fits[w.character] = F.clean(fit); saveFits(); }
            store.items.push(w); store.active = w.id; save(); await show(); changed();
            return w;
        },
        async removePackage(id) { const r = await api.remove(id); if (r?.ok) await refresh(r.value); return r; },
        refresh: () => refresh(),
        stage: () => universal?.stage ?? null,
        external: () => external ? { renderer: `${external.entry.pluginId}/${external.entry.id}`, ready: external.ready, tag: external.tag } : null,
        onChange(f) { listeners.add(f); return () => listeners.delete(f); },
        // Kei Studio: the work Kei Desktop shows (it switches at once when it runs, or starts with it).
        keiActive: () => (STUDIO ? keiActive : store.active),
        busy: () => Boolean(mounting),
        // A renderer page tried without choosing it for the work (Kei Render's test bench), and back.
        async tryRenderer(pluginId, id) { const entry = renderers.find(e => e.pluginId === pluginId && e.id === id); if (!entry || !universal || !shownId) return { ok: false }; notice = ""; const r = await openExternal(entry); changed(); return r; },
        async stopRenderer() { await applyLook(); changed(); },
        // What a renderer is told about the shown work (Render API v2 description), for the bench to show.
        renderDescription: () => (shownId && universal ? description() : null),
        // Draws the shown work again from its files (Kei Scene throws away unsaved moves of places).
        async reload() { if (universal) universal.key = null; await show(); changed(); },
        performances: () => playable().map(p => ({ id: p.id, title: p.title })),
        performing: () => studioPerf,
        perform(id) { if (!STUDIO) return false; studioPerf = id; studioPlay(); changed(); return true; },
        showInKei(id) { if (!store.items.some(w => w.id === id)) return false; keiActive = id; if (!STUDIO) store.active = id; save(); changed(); return true; },
    });
    api.onChanged?.(value => void refresh(value));
    api.user?.onChanged?.(change => { if (change && LOCAL[change.name]) adopt(change.name, change.value, change.version); });
    window.kei.onEntriesChanged?.(() => void refresh());
    void bringIn().finally(() => refresh());
})();
