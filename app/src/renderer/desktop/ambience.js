"use strict";
// 環境音: what the weather outside the windows sounds like from inside the room. Everything is synthesized here, nothing is
// loaded; the mixture follows KeiFilm.weather(), so the sound passes over together with the picture.
(function () {
    const TAU = Math.PI * 2;
    function seeded(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
    // Pink noise (Kellet) and small filters.
    function pink(r) { let a = 0, b = 0, c = 0; return () => { const w = r() * 2 - 1; a = .99765 * a + w * .099046; b = .963 * b + w * .2965164; c = .57 * c + w * 1.0526913; return (a + b + c + w * .1848) * .22; }; }
    const low = (f, rate) => { const k = 1 - Math.exp(-TAU * f / rate); let y = 0; return (x) => (y += (x - y) * k); };
    const high = (f, rate) => { const l = low(f, rate); return (x) => x - l(x); };
    // State-variable band-pass whose centre may move.
    function band(rate, q) { let lo = 0, bd = 0; return (x, f) => { const g = 2 * Math.sin(Math.PI * Math.min(f, rate / 6) / rate); lo += g * bd; bd += g * (x - lo - bd / q); return bd / q; }; }
    const YIELD = 4096;

    // A stretch of steady sound made seamless: what comes after the end is faded into the beginning.
    function* steady(rate, seconds, make) {
        const n = Math.round(rate * seconds), f = Math.round(rate * .5), out = [new Float32Array(n), new Float32Array(n)];
        for (let ch = 0; ch < 2; ch++) {
            const next = make(ch), tail = new Float32Array(f);
            for (let i = 0; i < rate * .3; i++) next(0);     // filters settle
            for (let i = 0; i < n + f; i++) { const v = next(i / rate); if (i < n) out[ch][i] = v; else tail[i - n] = v; if (!(i % YIELD)) yield; }
            for (let i = 0; i < f; i++) { const t = i / f * Math.PI / 2; out[ch][i] = out[ch][i] * Math.sin(t) + tail[i] * Math.cos(t); }
        }
        return out;
    }
    // One small sound laid into the loop, running over its end into its beginning.
    function lay(out, rate, at, seconds, pan, wave) {
        const n = out[0].length, m = Math.round(seconds * rate), s = Math.round(at * rate), l = Math.cos((pan + 1) * Math.PI / 4), r = Math.sin((pan + 1) * Math.PI / 4);
        for (let i = 0; i < m; i++) { const v = wave(i / rate), k = (s + i) % n; out[0][k] += v * l; out[1][k] += v * r; }
    }
    function* scatter(out, rate, perSecond, r, place) { const n = Math.round(out[0].length / rate * perSecond); for (let i = 0; i < n; i++) { place(r() * out[0].length / rate, r); if (!(i % 3)) yield; } }
    const empty = (rate, seconds) => [new Float32Array(Math.round(rate * seconds)), new Float32Array(Math.round(rate * seconds))];
    // Slow swelling that fits the loop exactly.
    const swell = (t, seconds, cycles, phase) => Math.sin(TAU * t * cycles / seconds + phase);
    // Every sound is brought to its loudness; single peaks are rounded off.
    function* level(out, rms) {
        let sum = 0;
        for (const ch of out) for (let i = 0; i < ch.length; i++) { sum += ch[i] * ch[i]; if (!(i % (YIELD * 8))) yield; }
        const k = rms / Math.max(1e-9, Math.sqrt(sum / (out[0].length * 2)));
        for (const ch of out) for (let i = 0; i < ch.length; i++) { const v = ch[i] * k; ch[i] = Math.abs(v) < .6 ? v : Math.sign(v) * (.6 + .35 * Math.tanh((Math.abs(v) - .6) / .35)); if (!(i % (YIELD * 8))) yield; }
        return out;
    }
    const drop = (f, decay, a) => (t) => a * Math.min(1, t * 4000) * Math.exp(-t * decay) * Math.sin(TAU * f * t);
    const plop = (f, rise, decay, a) => (t) => a * Math.min(1, t * 700) * Math.exp(-t * decay) * Math.sin(TAU * (f * t + rise * t * t / 2));

    const SOUNDS = {
        // Rain on the panes: its hush, the fine ticking of drops and now and then a heavier one.
        *rain(rate, r) {
            const S = 11, out = yield* steady(rate, S, () => { const p = pink(r), h = high(420, rate), l = low(6200, rate), a = r() * 6; return (t) => l(h(p())) * (1 + .12 * swell(t, S, 2, a) + .07 * swell(t, S, 5, a * 2)); });
            let sum = 0; for (let i = 0; i < out[0].length; i += 7) sum += out[0][i] ** 2;
            const base = Math.sqrt(sum / (out[0].length / 7));
            yield* scatter(out, rate, 70, r, (at) => lay(out, rate, at, .03, r() * 1.8 - .9, drop(1700 + 4600 * r() ** 1.5, 170 + 250 * r(), base * (.5 + 2.2 * r() ** 4))));
            yield* scatter(out, rate, 2.4, r, (at) => { const f = 480 + 700 * r(); lay(out, rate, at, .12, r() * 1.4 - .7, plop(f, f * 6, 42 + 30 * r(), base * (.7 + 1.1 * r()))); });
            return yield* level(out, .085);
        },
        // Heavy rain and the roar of the roof.
        *heavy(rate, r) {
            const S = 13, out = yield* steady(rate, S, () => { const p = pink(r), l = low(2400, rate), h = high(90, rate), a = r() * 6; return (t) => l(h(p())) * (1 + .25 * swell(t, S, 1, a) + .15 * swell(t, S, 3, a)); });
            return yield* level(out, .11);
        },
        // Single drops from the eaves, each with its small room.
        *drip(rate, r) {
            const out = empty(rate, 19);
            yield* scatter(out, rate, 1.1, r, (at) => { const f = 620 + 900 * r(), pan = r() * 1.6 - .8, a = .4 + .6 * r(); lay(out, rate, at, .2, pan, plop(f, f * 9, 34, a)); for (let e = 1; e < 5; e++) lay(out, rate, at + .031 * e + .012 * r(), .16, -pan * .6, plop(f * .98, f * 8, 40 + 8 * e, a * .3 / e)); });
            return yield* level(out, .03);
        },
        *wind(rate, r) {
            const S = 23, out = yield* steady(rate, S, () => { const p = pink(r), b = band(rate, 2.2), c = band(rate, 1.2), a = r() * 6; return (t) => { const g = .5 + .5 * swell(t, S, 2, a), h = .5 + .5 * swell(t, S, 5, a * 1.7), x = p(); return b(x, 260 + 330 * g * (.6 + .4 * h)) * (.35 + g * (.5 + .4 * h)) + .5 * c(x, 170 + 60 * h); }; });
            return yield* level(out, .075);
        },
        // Falling snow swallows sound: a soft, dark hush and grains too fine to count.
        *snow(rate, r) {
            const S = 17, out = yield* steady(rate, S, () => { const p = pink(r), l = low(650, rate), l2 = low(1100, rate), h = high(70, rate), a = r() * 6; return (t) => l2(l(h(p()))) * (1 + .3 * swell(t, S, 1, a)); });
            let sum = 0; for (let i = 0; i < out[0].length; i += 7) sum += out[0][i] ** 2;
            const base = Math.sqrt(sum / (out[0].length / 7));
            yield* scatter(out, rate, 26, r, (at) => lay(out, rate, at, .05, r() * 2 - 1, drop(3200 + 3600 * r(), 90 + 120 * r(), base * (.06 + .16 * r() ** 2))));
            return yield* level(out, .045);
        },
        // The town far below and the air of the room.
        *air(rate, r) {
            const S = 14, out = yield* steady(rate, S, () => { const p = pink(r), l = low(150, rate), l2 = low(260, rate), m = low(900, rate), a = r() * 6; return (t) => { const x = p(); return l2(l(x)) * (1.4 + .4 * swell(t, S, 1, a)) + .4 * m(x); }; });
            return yield* level(out, .035);
        },
        *birds(rate, r) {
            const S = 29, out = empty(rate, S);
            for (let call = 0; call < 11; call++) {
                const at = S * (call + r() * .8) / 11, f = 2300 + 1900 * r(), pan = r() * 1.8 - .9, a = .25 + .75 * r(), notes = 2 + Math.floor(r() * 5), step = .1 + .09 * r(), bend = (r() - .4) * 5200;
                for (let k = 0; k < notes; k++) {
                    const len = step * (.55 + .3 * r()), g = f * (1 + .12 * (r() - .5)), wave = (t) => a * Math.sin(Math.PI * Math.min(1, t / len)) ** 2 * Math.sin(TAU * (g * t + bend * t * t / 2) + .9 * Math.sin(TAU * 28 * t));
                    lay(out, rate, at + k * step, len, pan, wave);
                    for (const [d, v] of [[.083, .22], [.171, .12], [.29, .06]]) lay(out, rate, at + k * step + d, len, -pan * .7, (t) => v * wave(t));
                    yield;
                }
            }
            return yield* level(out, .022);
        },
        // Bell crickets of a warm night.
        *crickets(rate, r) {
            const S = 16, out = empty(rate, S);
            for (let who = 0; who < 5; who++) {
                const f = 3600 + 900 * r(), pan = r() * 1.8 - .9, a = .3 + .7 * r(), every = S / Math.round(S / (1.1 + .9 * r())), off = r() * every;
                for (let at = off; at < S; at += every) { lay(out, rate, at % S, .62, pan, (t) => a * Math.sin(Math.PI * t / .62) ** .7 * (.5 + .5 * Math.sin(TAU * 31 * t)) ** 2 * Math.sin(TAU * f * t)); yield; }
            }
            return yield* level(out, .018);
        },
        // One roll of thunder, far away.
        *thunder(rate, r) {
            const S = 8, n = rate * S, out = empty(rate, S), rolls = Array.from({ length: 5 }, (_, i) => [.05 + i * (.5 + .5 * r()), .4 + .6 * r(), .8 + 1.5 * r()]);
            for (let ch = 0; ch < 2; ch++) {
                const p = pink(r), l = low(140, rate), l2 = low(420, rate);
                for (let i = 0; i < n; i++) {
                    const t = i / rate, x = p();
                    let e = 0;
                    for (const [at, a, d] of rolls) if (t > at) e += a * (1 - Math.exp(-(t - at) * 14)) * Math.exp(-(t - at) / d);
                    out[ch][i] = (l(x) * 3 + l2(x) * .5 * Math.exp(-t * 1.2)) * e * Math.min(1, (S - t) / 1.5);
                    if (!(i % YIELD)) yield;
                }
            }
            return yield* level(out, .1);
        },
    };
    const step = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    // How loud each sound is in this weather at this hour. month is 0..11.
    function mixture(w, hour, month) {
        const day = step(5.2, 6.8, hour) * (1 - step(17.6, 19, hour)), open = (1 - w.cover) * (1 - w.fog), dry = (1 - w.rain) * (1 - w.snow), warm = month >= 6 && month <= 9 ? 1 : month === 5 || month === 10 ? .45 : 0, birds = [.35, .45, .8, 1, 1, .8, .6, .5, .6, .6, .5, .35][month];
        return {
            rain: w.rain * (1 - .3 * w.storm), heavy: .18 * w.rain + .75 * w.storm, drip: .5 * w.rain * (1 - w.storm) + .55 * w.fog * dry,
            wind: .1 * open + .42 * w.cover * dry * (1 - w.fog) + .22 * w.snow + .6 * w.storm + .1 * w.fog, snow: w.snow, air: .5 + .4 * w.fog * dry - .25 * Math.max(w.rain, w.snow),
            birds: day * dry * birds * (open + .3 * w.cover * (1 - w.fog)), crickets: (1 - day) * dry * warm * Math.max(open, .4 * w.cover * (1 - w.fog)), thunder: w.storm,
        };
    }
    // The lightning of light-model.js: when, in this stretch of seven seconds, and how far away it struck. Not every stroke is heard.
    function strike(cell) {
        const r = n => { const x = Math.sin(cell * 91.7 + n * 47.3) * 43758.5; return x - Math.floor(x); };
        return r(2) > .75 || r(4) > .5 ? null : { at: cell * 7 + r(1) * 5, delay: 1.1 + 4.6 * r(5), near: 1 - .65 * r(5), pick: r(6), pan: r(7) * 1.2 - .6 };
    }
    if (typeof module === "object" && module.exports) { module.exports = { SOUNDS, mixture, strike, seeded }; return; }

    const prefs = { on: true, volume: .4 };
    try {
        const saved = JSON.parse(localStorage.getItem("kei-ambience") || "{}");
        if (typeof saved.on === "boolean") prefs.on = saved.on;
        if (saved.volume >= 0 && saved.volume <= 1) prefs.volume = Number(saved.volume);
    } catch { /* defaults */ }
    const save = () => { try { localStorage.setItem("kei-ambience", JSON.stringify(prefs)); } catch { /* session only */ } };
    const THUNDERS = 3;
    let context = null, master = null, hush = null, layers = new Map(), thunders = [], heard = -1, broken = false, resting = 0, making = null;
    const queue = [];
    function open() {
        if (context || broken) return Boolean(context);
        try {
            context = new AudioContext({ latencyHint: "playback" });
            master = context.createGain(); hush = context.createGain();
            master.gain.value = 0; hush.gain.value = 1;
            // Everything at once and at full volume stays clean.
            const limit = context.createDynamicsCompressor();
            limit.threshold.value = -8; limit.ratio.value = 12; limit.attack.value = .004; limit.release.value = .3;
            master.connect(hush); hush.connect(limit); limit.connect(context.destination);
        } catch { broken = true; context = null; }
        return Boolean(context);
    }
    // The sounds are made in slices of a few milliseconds, so that the picture does not stutter.
    function make(name, seed, done) { queue.push({ work: SOUNDS[name](context.sampleRate, seeded(seed)), done }); if (!making) making = setTimeout(work, 0); }
    function work() {
        const end = performance.now() + 4;
        while (queue.length && performance.now() < end) {
            const job = queue[0], r = job.work.next();
            if (!r.done) continue;
            queue.shift();
            const b = context.createBuffer(2, r.value[0].length, context.sampleRate);
            r.value.forEach((data, ch) => b.copyToChannel(data, ch));
            job.done(b);
        }
        making = queue.length ? setTimeout(work, 12) : null;
    }
    const SEEDS = { rain: 11, heavy: 23, drip: 37, wind: 41, snow: 53, air: 61, birds: 73, crickets: 83 };
    function layer(name) {
        let l = layers.get(name);
        if (l) return l;
        l = { gain: context.createGain(), buffer: null, source: null, to: 0, quietSince: 0 };
        l.gain.gain.value = 0;
        l.gain.connect(master);
        layers.set(name, l);
        make(name, SEEDS[name], (b) => { l.buffer = b; });
        return l;
    }
    function thunder(s, loud) {
        while (thunders.length < THUNDERS) { const slot = { buffer: null }; thunders.push(slot); make("thunder", 100 + thunders.length, (b) => { slot.buffer = b; }); }
        const slot = thunders[Math.floor(s.pick * THUNDERS)];
        if (!slot?.buffer) return;
        const source = context.createBufferSource(), gain = context.createGain(), pan = context.createStereoPanner();
        source.buffer = slot.buffer; source.playbackRate.value = .8 + .3 * s.near;
        gain.gain.value = loud * s.near; pan.pan.value = s.pan;
        source.connect(gain); gain.connect(pan); pan.connect(master);
        source.start();
        source.onended = () => pan.disconnect();
    }
    const stage = document.getElementById("character-stage");
    // Kei is heard over the weather, and the microphone hears nothing of it.
    const recording = () => { const b = document.getElementById("manual-voice-recording"); return Boolean(b && !b.hidden); };
    const speaking = () => Boolean(stage?.classList.contains("is-voicing"));
    const wanted = () => prefs.on && prefs.volume > 0 && window.KeiFilm?.light?.() === true && (document.body.dataset.presentationPhase ?? "idle") === "idle";
    function tick() {
        const on = wanted(), now = performance.now();
        if (!on && !context) return;
        if (!open()) return;
        const t = context.currentTime;
        master.gain.setTargetAtTime(on ? prefs.volume ** 1.6 * 2.2 : 0, t, on ? .6 : .35);
        duck();
        if (!on) {
            resting ||= now;
            if (now - resting > 4000 && context.state === "running") void context.suspend();
            heard = Math.floor(now / 7000);
            return;
        }
        resting = 0;
        if (context.state === "suspended") void context.resume().catch(() => {});
        const weather = window.KeiFilm.weather(), m = mixture(weather, window.KeiFilm.hour(), new Date().getMonth());
        for (const name of Object.keys(SEEDS)) {
            const to = m[name] < .015 ? 0 : m[name];
            if (!to && !layers.has(name)) continue;
            const l = layer(name);
            if (to && !l.source && l.buffer) { l.source = context.createBufferSource(); l.source.buffer = l.buffer; l.source.loop = true; l.source.connect(l.gain); l.source.start(0, Math.random() * l.buffer.duration); }
            if (l.source && to !== l.to) { l.gain.gain.setTargetAtTime(to, t, 1.2); l.to = to; }
            if (to) l.quietSince = 0;
            else if (l.source) { l.quietSince ||= now; if (now - l.quietSince > 10000) { l.source.stop(); l.source.disconnect(); l.source = null; } }
        }
        const cell = Math.floor(now / 7000);
        if (cell !== heard) {
            heard = cell;
            const s = m.thunder > .05 ? strike(cell) : null;
            if (s) setTimeout(() => { if (wanted() && context) thunder(s, .5 + .9 * m.thunder); }, Math.max(0, (s.at + s.delay) * 1000 - now));
        }
        show();
    }
    let ducked = null;
    function duck() {
        if (!context) return;
        const to = recording() ? 0 : speaking() ? .3 : document.body.classList.contains("plugin-sound") ? .4 : 1;
        if (to === ducked) return;
        hush.gain.setTargetAtTime(to, context.currentTime, to === 0 ? .04 : to < (ducked ?? 1) ? .15 : .9);
        ducked = to;
    }
    const watch = new MutationObserver(duck);
    if (stage) watch.observe(stage, { attributes: true, attributeFilter: ["class"] });
    watch.observe(document.body, { childList: true, attributes: true, attributeFilter: ["class"] });
    function badge() { const b = document.getElementById("manual-voice-recording"); if (b) watch.observe(b, { attributes: true, attributeFilter: ["hidden"] }); }
    badge();
    document.addEventListener("DOMContentLoaded", badge);
    setInterval(tick, 400);

    // ---- 詳細設定
    const box = document.getElementById("ambience-settings");
    const NAMES = { rain: "窓を打つ雨", heavy: "強い雨", drip: "しずく", wind: "風", snow: "雪の静けさ", air: "遠い街", birds: "鳥の声", crickets: "虫の声", thunder: "遠い雷" };
    let show = () => {};
    window.KeiAmbience = { snapshot: () => ({ ...prefs, playing: [...layers].filter(([, l]) => l.source && l.to).map(([n]) => n), ducked, state: context?.state ?? "off" }) };
    if (!box) return;
    const row = document.createElement("label"), input = document.createElement("input"), volumeRow = document.createElement("label"), volume = document.createElement("input"), output = document.createElement("output"), note = document.createElement("p");
    row.className = volumeRow.className = "switch-row"; note.className = "popover-note"; note.id = "ambience-state"; note.setAttribute("role", "status");
    input.type = "checkbox"; input.checked = prefs.on;
    input.addEventListener("change", () => { prefs.on = input.checked; save(); tick(); show(); });
    row.append(input, " 天気に合わせた環境音を流す");
    volume.type = "range"; volume.min = "0"; volume.max = "1"; volume.step = "0.05"; volume.value = String(prefs.volume);
    volume.addEventListener("input", () => { prefs.volume = Number(volume.value); save(); tick(); show(); });
    volumeRow.append("音量 ", volume, output);
    box.append(row, volumeRow, note);
    show = () => {
        output.textContent = `${Math.round(prefs.volume * 100)}%`;
        volumeRow.hidden = !prefs.on;
        let text = "";
        if (broken) text = "音を出せませんでした。音声出力の設定を確認してください。";
        else if (prefs.on && window.KeiFilm?.light?.() !== true) text = "「新しい光」のときに流れます。";
        else if (prefs.on && wanted()) {
            const m = mixture(window.KeiFilm.weather(), window.KeiFilm.hour(), new Date().getMonth());
            const list = Object.entries(m).filter(([n, v]) => v > (n === "air" ? .3 : .12)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => NAMES[n]);
            text = (list.length ? `いま：${list.join("・")}。` : "") + "ケイが話すと小さくなり、音声入力の間は止まります。";
        }
        if (note.textContent !== text) note.textContent = text;
    };
    show();
})();
