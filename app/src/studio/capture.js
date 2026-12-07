"use strict";
// Kei Studio's unseen drawing window (docs/sdk/STUDIO-MCP.md): one work, drawn by Kei's own Universal Renderer through
// stage/content.js (what Kei Desktop shows), from the angles asked, as JPEG pictures. Kei Studio's main process opens
// this page with ?job=…, and gets the pictures back with kei.studio.captureDone(result).
(function () {
    const ANGLES = { front: { yaw: 0, pitch: 0.06 }, "three-quarter": { yaw: 0.65, pitch: 0.1 }, left: { yaw: Math.PI / 2, pitch: 0.06 }, right: { yaw: -Math.PI / 2, pitch: 0.06 },
        back: { yaw: Math.PI, pitch: 0.08 }, top: { yaw: 0.4, pitch: 1.05, far: 1.7 }, face: { yaw: 0.15, pitch: 0.04, face: true } };
    const pause = ms => new Promise(r => setTimeout(r, ms));
    async function until(test, ms = 30000, what = "") {
        const end = Date.now() + ms;
        while (!test()) { if (Date.now() > end) throw Object.assign(new Error(`timeout: ${what}`), { code: "render_timeout" }); await pause(50); }
    }

    // Frames the character as Kei Model does (head height decides the distance, so any body size looks the same).
    function frame(stage, angle) {
        const T = stage.three, cam = stage.camera, vrm = stage.vrm?.(), a = ANGLES[angle];
        if (!vrm || !a) return false;
        const head = vrm.humanoid?.getNormalizedBoneNode("head")?.getWorldPosition(new T.Vector3()), root = vrm.scene.getWorldPosition(new T.Vector3());
        if (!head) return false;
        const height = Math.max(0.5, head.y - root.y + 0.12);
        const target = a.face ? head.clone().add(new T.Vector3(0, 0.02, 0)) : root.clone().add(new T.Vector3(0, height * 0.55, 0));
        let distance = a.face ? 0.75 : Math.max(1.6, height * 2.1) * (a.far ?? 1);
        const yaw = vrm.scene.rotation.y + a.yaw + (vrm.meta?.metaVersion === "0" ? Math.PI : 0);
        const dir = new T.Vector3(Math.sin(yaw) * Math.cos(a.pitch), Math.sin(a.pitch), Math.cos(yaw) * Math.cos(a.pitch));
        // Never behind a wall: if the room is between her and the camera, the camera comes in front of it. What is close
        // to her (the chair she sits in, what she holds) is not a wall.
        const inside = o => { for (let n = o; n; n = n.parent) if (n === vrm.scene) return true; return false; };
        const hit = a.face ? null : new T.Raycaster(target, dir, 0.9, distance).intersectObject(stage.world ?? stage.three.scene, true).find(h => h.object.isMesh && h.object.visible && !inside(h.object));
        if (hit) distance = Math.max(0.9, hit.distance - 0.12);
        cam.position.copy(target).addScaledVector(dir, distance);
        cam.lookAt(target);
        cam.fov = a.face ? 30 : 35;
        cam.updateProjectionMatrix();
        return true;
    }

    // job: { work, angles, width, height, performance?, time?, settle }. opts.grab(stage, angle, job) → { mime, data } (the
    // test harness reads pixels itself); opts.advance(frames) moves the stage on (default: its own step at 30 fps).
    async function run(job, opts = {}) {
        const C = window.KeiContent, notes = [];
        await until(() => C && C.works().some(w => w.id === job.work), 15000, "work");
        await C.choose(job.work);
        await until(() => !C.busy() && C.stage(), 60000, "stage");
        const stage = C.stage();
        stage.resize?.();
        if (Number.isFinite(job.time)) stage.setTime?.(job.time);      // the light only; the work keeps its own time setting
        if (job.performance && !C.perform(job.performance)) notes.push(`演出 ${job.performance} を始められませんでした`);
        if (job.performance && !C.performances().some(p => p.id === job.performance)) notes.push(`演出 ${job.performance} はこの作品では使えません（validate を見てください）`);
        const advance = opts.advance ?? (async n => { for (let i = 0; i < n; i++) { stage.step?.(1 / 30); if (i % 10 === 9) await pause(0); } });
        await advance(job.settle ?? 60);       // motions fade in over ~40 frames: earlier pictures look like a T-pose
        const grab = opts.grab ?? ((s, angle) => {
            const url = s.capture(job.width);
            if (!url) throw Object.assign(new Error("the canvas could not be read"), { code: "render_failed" });
            return { mime: "image/jpeg", data: url.slice(url.indexOf(",") + 1) };
        });
        const images = [];
        // Play-in-Editor: the performance playing, pictures at a pace, where she is at each, and (in Electron) a video.
        if (job.clip) {
            const fps = Math.max(1, Math.min(10, job.clip.fps ?? 4)), count = Math.max(1, Math.min(40, Math.round((job.clip.seconds ?? 5) * fps)));
            const angle = job.angles[0] ?? "scene", trace = [];
            let recorder = null, chunks = [];
            const canvas = document.getElementById("kei-generic-stage");
            if (job.clip.video && typeof MediaRecorder === "function" && canvas?.captureStream) {
                try { recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm" }); recorder.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); }; recorder.start(); } catch { recorder = null; }
            }
            for (let i = 0; i < count; i++) {
                await advance(Math.round(30 / fps));
                if (angle !== "scene") frame(stage, angle);
                const snap = stage.snapshot?.() ?? {};
                trace.push({ t: +(i / fps).toFixed(2), position: snap.position ?? null, step: snap.step ?? null, seated: snap.seated ?? null, motion: snap.motion ?? null });
                images.push({ angle: `f${i}`, ...(await grab(stage, angle, job)) });
            }
            let video = null;
            if (recorder) {
                await new Promise(r => { recorder.onstop = r; recorder.stop(); });
                const blob = new Blob(chunks, { type: "video/webm" });
                const buf = new Uint8Array(await blob.arrayBuffer());
                let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
                video = { mime: "video/webm", data: btoa(bin) };
            }
            return { images, trace, video, notes, performance: C.performing?.() ?? null };
        }
        for (const angle of job.angles) {
            await advance(2);
            if (angle !== "scene" && !frame(stage, angle)) { notes.push(`${angle}：キャラクターが見つからないので部屋のカメラで描きました`); }
            images.push({ angle, ...(await grab(stage, angle, job)) });
        }
        const n = C.notice?.();
        if (n) notes.push(String(n));
        for (const p of C.report?.()?.performances ?? []) if (!p.ok) notes.push(`${p.title}：${(p.reasons ?? []).join("、")}`);
        return { images, notes, performance: C.performing?.() ?? null };
    }
    window.KeiStudioCapture = run;

    // In Kei Studio's unseen window: the job is in the address, the answer goes back to main.
    const job = new URLSearchParams(location.search).get("job");
    if (job && window.kei?.studio?.captureDone) {
        void run(JSON.parse(job)).then(result => window.kei.studio.captureDone(result),
            error => window.kei.studio.captureDone({ error: { code: error.code ?? "render_failed", message: String(error.message ?? error).slice(0, 300) } }));
    }
})();
