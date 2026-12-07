"use strict";
// Kei Model: a motion from an ordinary video (docs/sdk/WORKFLOW.md, run for the user). Two existing steps, as programs:
//   1. sdk/samples/mocap/capture.py      — MediaPipe Pose → body landmarks per frame (in a Python environment of its own)
//   2. sdk/samples/mocap/mocap_to_vrma.py — Blender + VRM Add-on: landmarks → the character's bones → baked → .vrma
// The Python environment is made once from Kei's own Python (venv + pip install mediapipe); Blender is the user's.
// Everything happens in data/studio/mocap; nothing is sent anywhere but the package download from PyPI at setup.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const WINDOWS = process.platform === "win32";
const MEDIAPIPE = "mediapipe==0.10.14";

function fail(code, detail) { return Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail }); }

// Runs a program; each output line goes to onLine. Resolves with the exit code and the last lines.
function run(command, args, { cwd, onLine = () => {}, env } = {}) {
    return new Promise(resolve => {
        let child;
        try { child = spawn(command, args, { cwd, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", ...env }, windowsHide: true }); }
        catch (error) { resolve({ code: -1, error: error.message, tail: [] }); return; }
        const tail = [];
        let rest = "";
        const take = chunk => {
            rest += chunk.toString("utf8");
            const lines = rest.split(/\r?\n|\r/);
            rest = lines.pop();
            for (const l of lines) if (l.trim()) { tail.push(l); if (tail.length > 30) tail.shift(); onLine(l); }
        };
        child.stdout.on("data", take);
        child.stderr.on("data", take);
        child.on("error", error => resolve({ code: -1, error: error.code === "ENOENT" ? "not_found" : error.message, tail }));
        child.on("close", code => resolve({ code, tail }));
    });
}

class Mocap {
    // root: the KeiDesktop folder; dir: data/studio; settings: () => { blender, vrmAddonFolder, python }
    constructor({ root, dir, settings }) {
        this.root = root;
        this.dir = path.join(dir, "mocap");
        this.settings = settings;
        this.scripts = path.join(root, "sdk", "samples", "mocap");
    }
    get env() { return path.join(this.dir, "env"); }
    // The Python that has MediaPipe: a setting (developers), or the environment made by setup().
    python() {
        const own = this.settings().python;
        if (own) return own;
        const p = path.join(this.env, WINDOWS ? "Scripts\\python.exe" : "bin/python");
        return fs.existsSync(p) ? p : null;
    }
    // Kei's own Python (runtime/python), to make the environment from.
    basePython() {
        const p = path.join(this.root, "runtime", "python", WINDOWS ? "python.exe" : "bin/python3");
        return fs.existsSync(p) ? p : WINDOWS ? null : "python3";
    }
    // Blender: the setting, else the newest one in Program Files (Windows), else "blender" on PATH.
    blender() {
        const own = this.settings().blender;
        if (own) return own;
        if (WINDOWS) {
            const base = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Blender Foundation");
            try {
                const found = fs.readdirSync(base).map(d => path.join(base, d, "blender.exe")).filter(f => fs.existsSync(f));
                found.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
                if (found[0]) return found[0];
            } catch { /* not installed there */ }
        }
        return null;
    }
    async status() {
        const python = this.python();
        let mediapipe = false;
        if (python) mediapipe = (await run(python, ["-c", "import mediapipe, cv2; print('ok')"])).code === 0;
        return { python: python ?? null, mediapipe, blender: this.blender(), canSetup: Boolean(this.basePython()) && !this.settings().python };
    }
    // Makes the environment: python -m venv, then pip install mediapipe (about 100–300 MB, once).
    async setup(onLine) {
        const base = this.basePython();
        if (!base) throw fail("python_missing", "runtime/python が見つかりません");
        fs.mkdirSync(this.dir, { recursive: true });
        onLine("Python の環境を作っています…");
        let r = await run(base, ["-m", "venv", this.env], { onLine });
        if (r.code !== 0) throw fail("setup_failed", r.error ?? r.tail.slice(-3).join(" / "));
        const py = this.python();
        onLine("MediaPipe をダウンロードして入れています（数分かかります）…");
        r = await run(py, ["-m", "pip", "install", "--disable-pip-version-check", "--no-input", MEDIAPIPE], { onLine });
        if (r.code !== 0) throw fail("setup_failed", r.tail.slice(-3).join(" / "));
        return this.status();
    }
    // video → landmarks → .vrma (bytes). character: the VRM bytes the motion is made on.
    async make({ video, character, start = 0, end = null }, onStep) {
        const python = this.python(), blender = this.blender();
        if (!python) throw fail("python_missing", "「準備する」で MediaPipe を入れてください");
        if (!blender) throw fail("blender_missing", "Blender の場所を指定してください");
        if (!fs.statSync(video).isFile()) throw fail("video_missing");
        const job = path.join(this.dir, `job-${Date.now().toString(36)}`);
        fs.mkdirSync(job, { recursive: true });
        try {
            const landmarks = path.join(job, "landmarks.json"), vrm = path.join(job, "character.vrm"), out = path.join(job, "motion.vrma");
            fs.writeFileSync(vrm, character);
            onStep(1, "動画から姿勢を読み取っています…");
            const args = [path.join(this.scripts, "capture.py"), video, landmarks, "--start", String(Math.max(0, Number(start) || 0))];
            if (Number.isFinite(Number(end)) && end !== null && end !== "") args.push("--end", String(end));
            let r = await run(python, args, { onLine: l => onStep(1, l) });
            if (r.code !== 0 || !fs.existsSync(landmarks)) throw fail("capture_failed", r.error ?? r.tail.slice(-2).join(" / "));
            const frames = JSON.parse(fs.readFileSync(landmarks, "utf8")).frames?.length ?? 0;
            if (frames < 2) throw fail("no_person", "動画の中に人が見つかりませんでした");
            onStep(2, `${frames} コマを Blender でキャラクターの動きにしています…`);
            const addon = this.settings().vrmAddonFolder || "-";
            const script = path.join(this.scripts, "mocap_to_vrma.py"), tail = ["--", landmarks, vrm, out, addon];
            const asPython = /^python/i.test(path.basename(blender));
            r = await run(blender, asPython ? [script, ...tail] : ["--background", "--python", script, ...tail], { onLine: l => onStep(2, l) });
            if (!fs.existsSync(out)) {
                const said = r.tail.join("\n");
                if (r.error === "not_found") throw fail("blender_missing", `${blender} が見つかりません`);
                if (/VRM Add-on|io_scene_vrm|vrma/i.test(said)) throw fail("vrm_addon_missing", "Blender に VRM Add-on が入っていません");
                throw fail("convert_failed", r.tail.slice(-2).join(" / "));
            }
            onStep(3, "自分のパーツに入れています…");
            return { bytes: fs.readFileSync(out), frames };
        } finally {
            fs.rmSync(job, { recursive: true, force: true });
        }
    }
}

module.exports = { Mocap, run };
