"use strict";
// 光と時間: the light of the room, the hour and the weather outside, and how much work the PC may do for the picture.
(function () {
    const stage = document.getElementById("character-stage");
    const HOURS = { now: "現実の時刻", dawn: "夜明け", morning: "朝", noon: "昼", evening: "夕方", dusk: "日没後", night: "夜" };
    const CLEAR = { cover: 0, rain: 0, snow: 0, fog: 0, storm: 0 };
    const WEATHER = {
        clear: ["晴れ", CLEAR], cloudy: ["曇り", { cover: .85, rain: 0, snow: 0, fog: 0, storm: 0 }], rain: ["雨", { cover: 1, rain: 1, snow: 0, fog: .12, storm: 0 }],
        snow: ["雪", { cover: .95, rain: 0, snow: 1, fog: .15, storm: 0 }], fog: ["霧", { cover: .6, rain: 0, snow: 0, fog: 1, storm: 0 }], storm: ["雷雨", { cover: 1, rain: 1, snow: 0, fog: .1, storm: 1 }],
    };
    // 今日の天気: one kind a day, drawn by the date and the season (Japan); never the same two days running.
    const SEASONS = [
        [11, 0, 1, { clear: 34, cloudy: 22, rain: 9, snow: 24, fog: 9, storm: 2 }], [2, 3, 4, { clear: 34, cloudy: 26, rain: 22, snow: 0, fog: 13, storm: 5 }],
        [5, 6, 6, { clear: 20, cloudy: 24, rain: 38, snow: 0, fog: 8, storm: 10 }], [7, 8, 8, { clear: 38, cloudy: 18, rain: 20, snow: 0, fog: 4, storm: 20 }], [9, 10, 10, { clear: 34, cloudy: 24, rain: 18, snow: 0, fog: 18, storm: 6 }],
    ];
    const EPOCH = Date.UTC(2026, 0, 1) / 864e5, dayNumber = d => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5) - EPOCH;
    function drawn(n, before) {
        const month = new Date((EPOCH + n) * 864e5).getUTCMonth(), weights = SEASONS.find(s => s.slice(0, 3).includes(month))[3];
        const list = Object.entries(weights).filter(([id, w]) => w > 0 && id !== before), total = list.reduce((a, [, w]) => a + w, 0);
        let x = Math.imul(n + 7919, 0x9e3779b1); x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13;
        let at = (x >>> 0) / 4294967296 * total;
        for (const [id, w] of list) if ((at -= w) < 0) return id;
        return list[0][0];
    }
    const known = [];
    function today(date = new Date()) {
        const n = Math.max(0, dayNumber(date));
        for (let i = known.length; i <= n; i++) known[i] = drawn(i, known[i - 1]);
        return known[n];
    }
    const skyOf = () => (prefs.weather === "daily" ? today() : prefs.weather);
    // fps at rest / moving, pixels per screen pixel, and the effects (see pipeline.js and room-light.js).
    const LOADS = {
        eco: { name: "Eco", rest: 10, moving: 15, scale: .5, hdr: false, samples: 4, ao: 0, air: 0, depth: false, shadow: 1024, kei: 0, mirror: 0, pane: false, fine: false, note: "常駐向け" },
        balanced: { name: "Balanced", rest: 20, moving: 30, scale: .75, hdr: true, samples: 4, ao: 1, air: 0, depth: false, shadow: 1536, kei: 1024, mirror: .4, pane: false, fine: false, note: "軽さと画質の両立" },
        cinematic: { name: "Cinematic", rest: 30, moving: 60, scale: 1, hdr: true, samples: 4, ao: 2, air: 1, depth: true, shadow: 2048, kei: 1536, mirror: .5, pane: true, fine: true, note: "映画的な画質" },
        ultra: { name: "Ultra", rest: 60, moving: 60, scale: 1, hdr: true, samples: 4, reflect: true, ao: 3, air: 2, depth: true, shadow: 3072, kei: 2048, mirror: 1, pane: true, fine: true, note: "画質最優先" },
    };
    const prefs = { light: true, hour: "now", weather: "daily", glow: .6, load: "cinematic", adapt: true, meter: false };
    try {
        const saved = JSON.parse(localStorage.getItem("kei-light") || "{}");
        for (const k of ["light", "adapt", "meter"]) if (typeof saved[k] === "boolean") prefs[k] = saved[k];
        if (Object.hasOwn(HOURS, saved.hour)) prefs.hour = saved.hour;
        if (saved.weather === "daily" || Object.hasOwn(WEATHER, saved.weather)) prefs.weather = saved.weather;
        // Before there was a weather of the day, clear was simply what nobody had changed.
        if (saved.weather === "clear" && !saved.daily) prefs.weather = "daily";
        if (saved.glow >= 0 && saved.glow <= 1) prefs.glow = Number(saved.glow);
        // Names of the former presets.
        const load = { light: "eco", standard: "cinematic", high: "ultra" }[saved.load] ?? saved.load;
        if (Object.hasOwn(LOADS, load)) prefs.load = load;
    } catch { /* defaults */ }
    const save = () => { try { localStorage.setItem("kei-light", JSON.stringify({ ...prefs, daily: 1 })); } catch { /* session only */ } };

    // Sunrise and sunset of the season; the named hours follow them.
    function sun() {
        const now = new Date(), day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
        const half = 6.05 + 1.15 * Math.cos((day - 172) / 365.25 * Math.PI * 2);
        return { rise: 11.9 - half, set: 11.9 + half };
    }
    function wanted() {
        const { rise, set } = sun(), now = new Date();
        return { now: now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600, dawn: rise - .15, morning: rise + .7, noon: 11.9, evening: set - .45, dusk: set + .4, night: 21.5 }[prefs.hour];
    }
    let journey = null, shown = null, arrivedAt = 0;     // journey: one day passing in front of the windows
    function hour() {
        const now = performance.now();
        if (journey) {
            const t = (now - journey.at) / 40000;
            if (t < 1) return (journey.from + 24 * t) % 24;
            journey = null; sync();
        }
        const to = wanted();
        // A change of the setting glides there by the shorter way in about three seconds.
        if (shown === null) { shown = to; arrivedAt = now; return to; }
        const gap = ((to - shown + 36) % 24) - 12, step = Math.min(1, (now - arrivedAt) / 1000) * Math.max(.25, Math.abs(gap) * 1.8);
        arrivedAt = now;
        shown = (Math.abs(gap) <= step ? to : shown + Math.sign(gap) * step + 24) % 24;
        return shown;
    }
    // Weather passes over in about four seconds.
    let sky = { ...WEATHER[skyOf()][1] }, skyAt = 0;
    function weather() {
        const now = performance.now(), k = Math.min(.25, (now - skyAt) / 1000) * .9, to = WEATHER[skyOf()][1];
        skyAt = now;
        sky = Object.fromEntries(Object.keys(CLEAR).map(n => { const gap = to[n] - sky[n]; return [n, Math.abs(gap) < .004 ? to[n] : sky[n] + gap * k]; }));
        return sky;
    }

    let scale = 1, target = 1000 / 60, last = 0, average = 0, slow = 0, quick = 0, activeUntil = 0, sync = () => {}, focused = true;
    const resized = () => stage?.dispatchEvent(new Event("kei:stage-resize"));
    function relax() { scale = 1; slow = quick = average = last = 0; resized(); sync(); }
    window.addEventListener("blur", () => { focused = false; });
    window.addEventListener("focus", () => { focused = true; });
    const L = () => LOADS[prefs.load];
    window.KeiFilm = {
        light: () => prefs.light,
        hour, weather, today,
        quality: L,
        pipeline: () => prefs.light && L().hdr,
        glow: () => (prefs.light ? prefs.glow : 0),
        // Pixels drawn per pixel of the window.
        ratio: () => Math.max(.4, Math.min(window.devicePixelRatio || 1, 2) * L().scale * scale),
        // Time between two pictures: quick while something moves, calm otherwise, calmer still behind other windows.
        interval(active) {
            const now = performance.now(), { rest, moving } = L();
            if (active) activeUntil = now + 1500;   // hair and cloth come to rest first
            const busy = now < activeUntil;
            target = 1000 / (busy ? moving : focused ? rest : Math.min(rest, 12));
            return target;
        },
        // The light is on the move.
        stir() { activeUntil = Math.max(activeUntil, performance.now() + 400); },
        // The room's own movement: walking, sitting down, a change of view.
        life(life) {
            if (life && (life.walk > .01 || (life.fadeAlpha > 0 && life.fadeAlpha < 1) || (life.fadePhase && life.fadePhase !== "idle"))) activeUntil = performance.now() + 1500;
        },
        // A PC that cannot keep the pace gets a smaller picture, step by step; with room to spare it grows again.
        painted(now) {
            const passed = now - last;
            last = now;
            meter?.frame(now);
            if (!prefs.adapt || passed <= 0 || passed > 250 || document.hidden) { slow = quick = average = 0; return; }
            average = average ? average + (passed - average) * .08 : passed;
            slow = average > target * 1.45 ? slow + 1 : 0;
            quick = average < target * 1.08 ? quick + 1 : 0;
            if (slow >= 60 && scale > .55) { scale = Math.max(.55, scale - .12); slow = quick = average = 0; resized(); sync(); }
            else if (quick >= 900 && scale < 1) { scale = Math.min(1, scale + .06); quick = 0; resized(); sync(); }
        },
        snapshot: () => ({ ...prefs, scale, target, journey: Boolean(journey) }),
    };

    // ---- measuring: frames, time on the graphics card, memory of the picture buffers
    const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text) n.textContent = text; return n; };
    const meter = (() => {
        const view = el("div"); view.id = "kei-meter"; view.hidden = true;
        document.getElementById("window")?.append(view);
        let times = [], gpu = [], renderer = null, ext = null, pending = [], current = null, shownAt = 0, began = 0;
        function gl() {
            const r = window.KeiPipeline?.renderer ?? window.KeiRoomLight?.renderer ?? null;
            if (r !== renderer) { renderer = r; ext = r?.getContext?.().getExtension?.("EXT_disjoint_timer_query_webgl2") ?? null; pending = []; current = null; }
            return r?.getContext?.() ?? null;
        }
        const on = () => prefs.meter || Boolean(run);
        let run = null;
        function read(g) {
            while (pending.length && g.getQueryParameter(pending[0], g.QUERY_RESULT_AVAILABLE)) {
                const q = pending.shift();
                if (!g.getParameter(ext.GPU_DISJOINT_EXT)) gpu.push(g.getQueryParameter(q, g.QUERY_RESULT) / 1e6);
                g.deleteQuery(q);
            }
        }
        const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null), p95 = a => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length * .95)] : null);
        function facts() {
            const info = renderer?.info, c = renderer?.domElement;
            return { fps: times.length > 1 ? 1000 * (times.length - 1) / (times.at(-1) - times[0]) : null, gap: p95(times.slice(1).map((t, i) => t - times[i])), gpu: avg(gpu), gpu95: p95(gpu),
                width: c?.width, height: c?.height, draws: info?.render?.calls, triangles: info?.render?.triangles, textures: info?.memory?.textures, buffers: Math.round(((window.KeiPipeline?.active !== undefined ? window.KeiPipeline.stats.vram : 0)) / 1048576) };
        }
        return {
            view,
            // Called when a picture begins; the former one is complete then.
            frame(now) {
                if (!on()) { if (current) { try { renderer.getContext().endQuery(ext.TIME_ELAPSED_EXT); } catch { /* lost */ } current = null; } times = []; return; }
                const g = gl();
                times.push(now); if (times.length > 600) times.shift();
                if (g && ext) {
                    try {
                        if (current) { g.endQuery(ext.TIME_ELAPSED_EXT); pending.push(current); current = null; }
                        read(g);
                        if (pending.length < 8) { current = g.createQuery(); g.beginQuery(ext.TIME_ELAPSED_EXT, current); }
                    } catch { ext = null; current = null; }
                }
                if (gpu.length > 600) gpu.splice(0, gpu.length - 600);
                if (now - shownAt > 500 && prefs.meter) {
                    shownAt = now;
                    const f = facts(), n = (v, d = 1) => (v === null || v === undefined ? "—" : v.toFixed(d));
                    view.textContent = `${L().name}  ${n(f.fps)} fps\n95% ${n(f.gap)} ms\nGPU ${n(f.gpu, 2)} ms\n${f.width}×${f.height}\n描画バッファ ${f.buffers} MB`;
                    if (times.length > 120) times = times.slice(-120);
                }
            },
            // Every preset for a few seconds at full pace.
            async measure(report) {
                if (run) return;
                const before = { load: prefs.load, adapt: prefs.adapt };
                run = { rows: [] };
                prefs.adapt = false;
                try {
                    for (const id of Object.keys(LOADS)) {
                        prefs.load = id; relax();
                        report(`${LOADS[id].name} を計測しています…`);
                        await new Promise(r => setTimeout(r, 2500));
                        times = []; gpu = [];
                        const keep = setInterval(() => { activeUntil = performance.now() + 500; }, 100);
                        await new Promise(r => setTimeout(r, 6000));
                        clearInterval(keep);
                        run.rows.push({ preset: LOADS[id].name, ...facts() });
                    }
                    const n = (v, d = 1) => (v === null || v === undefined ? "—" : Number(v).toFixed(d));
                    const gpuName = (() => { const g = renderer?.getContext?.(), x = g?.getExtension?.("WEBGL_debug_renderer_info"); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : "不明"; })();
                    return [`GPU: ${gpuName}`, "品質 | fps | 95%間隔ms | GPU ms | GPU 95% | 解像度 | 描画バッファMB", ...run.rows.map(r => [r.preset, n(r.fps), n(r.gap), n(r.gpu, 2), n(r.gpu95, 2), `${r.width}x${r.height}`, r.buffers].join(" | "))].join("\n");
                } finally { run = null; Object.assign(prefs, before); relax(); }
            },
        };
    })();
    window.KeiFilm.meter = meter;

    // ---- 詳細設定
    const box = document.getElementById("film-settings");
    if (!box) return;
    function choices(label, options, key) {
        const row = el("div", "switch-styles");
        row.setAttribute("role", "group");
        row.setAttribute("aria-label", label);
        for (const [id, text] of options) {
            const b = el("button", "pill", text);
            b.type = "button"; b.dataset.value = String(id);
            b.addEventListener("click", () => { prefs[key] = id; if (key === "hour") journey = null; save(); relax(); });
            row.append(b);
        }
        return row;
    }
    const caption = text => el("div", "popover-note", text);
    function toggle(text, key) {
        const row = el("label", "switch-row"), input = el("input");
        input.type = "checkbox"; input.checked = prefs[key]; input.dataset.key = key;
        input.addEventListener("change", () => { prefs[key] = input.checked; save(); relax(); });
        row.append(input, " " + text);
        return row;
    }
    const lights = choices("光の描画", [[true, "新しい光"], [false, "以前の描画"]], "light");
    const hours = choices("時間帯", Object.entries(HOURS), "hour");
    const skies = choices("天気", [["daily", "今日の天気"], ...Object.entries(WEATHER).map(([id, v]) => [id, v[0]])], "weather"), forecast = el("p", "popover-note");
    const loads = choices("品質", Object.entries(LOADS).map(([id, v]) => [id, v.name]), "load");
    const travel = el("button", "sheet-tool", "1日を早送り"), row = el("label", "switch-row"), glow = el("input"), output = el("output"), note = el("p", "popover-note"), state = el("p", "popover-note");
    state.id = "kei-light-state"; state.setAttribute("role", "status");
    document.addEventListener("kei:light-state", () => sync());
    travel.type = "button";
    travel.addEventListener("click", () => { journey = journey ? null : { at: performance.now(), from: hour() }; sync(); });
    glow.type = "range"; glow.min = "0"; glow.max = "1"; glow.step = "0.05"; glow.value = String(prefs.glow);
    glow.addEventListener("input", () => { prefs.glow = Number(glow.value); save(); sync(); });
    row.append("光のにじみ ", glow, output);
    const bench = el("button", "sheet-tool", "各品質を計測"), result = el("textarea");
    bench.type = "button"; result.readOnly = true; result.rows = 7; result.hidden = true; result.setAttribute("aria-label", "計測結果");
    bench.addEventListener("click", async () => {
        bench.disabled = true; result.hidden = false;
        try { result.value = await meter.measure(text => { result.value = text; }) ?? ""; } catch { result.value = "計測できませんでした。"; }
        bench.disabled = false; sync();
    });
    const whenLit = [caption("時間帯"), hours, travel, caption("天気"), skies, forecast, row];
    box.append(lights, state, ...whenLit, caption("品質"), loads, note, toggle("重いときは解像度を自動で下げる", "adapt"), toggle("速度を画面に表示する", "meter"), bench, result);
    sync = () => {
        for (const [group, v] of [[lights, prefs.light], [hours, prefs.hour], [skies, prefs.weather], [loads, prefs.load]])
            for (const b of group.children) b.setAttribute("aria-pressed", String(b.dataset.value === String(v)));
        for (const n of whenLit) n.hidden = !prefs.light;
        meter.view.hidden = !prefs.meter;
        forecast.textContent = `今日は「${WEATHER[today()][0]}」の日です。` + (prefs.weather === "daily" ? "日付が変わると、次の天気に移ります。" : "いまは選んだ天気で表示しています。");
        travel.textContent = journey ? "早送りを止める" : "1日を早送り";
        output.textContent = `${Math.round(prefs.glow * 100)}%`;
        const room = window.KeiRoomLight, pipe = window.KeiPipeline;
        state.hidden = !prefs.light || !room;
        state.textContent = !room ? "" : room.failed ? `新しい光を使えないため、以前の描画で表示しています。理由: ${room.reason ?? "不明"}`
            : pipe?.failed ? `映像の仕上げだけ使えません。理由: ${pipe.reason ?? "不明"}`
            : room.state === "building" ? "新しい光を準備しています。終わるまでは以前の描画で表示します（初回は数十秒かかることがあります）。"
            : room.state === "on" ? `新しい光で表示しています（準備 ${((room.warmTime ?? 0) / 1000).toFixed(1)} 秒）。` : "";
        const l = L();
        note.textContent = `${l.note}。静かなとき毎秒${l.rest}枚、動くとき毎秒${l.moving}枚、解像度${Math.round(l.scale * scale * 100)}%。` + (scale < 1 ? "（重かったため解像度を下げています）" : "") + "VRM と3Dの部屋に使います。";
    };
    sync();
    // The line about the day is right after midnight too.
    let shownDay = today();
    setInterval(() => { if (today() !== shownDay) { shownDay = today(); window.KeiFilm.stir(); sync(); } }, 30000);
})();
