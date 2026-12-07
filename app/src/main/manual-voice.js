"use strict";

const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const path = require("node:path");

const LOCAL_ASR = "kei.sensevoice-asr";
const MAX_BYTES = 16 * 16000 * 2 + 44;

function createManualVoice({ shortcut, host, context, publish, python, key, spawnProcess = spawn }) {
    const helper = path.join(__dirname, "manual-microphone.py");
    let current = null;
    let permit = null;
    let down = false;
    let release = null;
    let registered = false;
    let closed = false;
    let retry = null;
    let state = "starting";
    const snapshot = () => ({ state, registered, key });
    function update(next) {
        state = next;
        publish({ kind: "state", ...snapshot() });
    }
    function valid(job) {
        const now = context();
        return !closed && current === job && now.ready && now.id === job.id && now.revision === job.revision;
    }
    function cancel() {
        permit = null;
        const job = current;
        current = null;
        if (job?.capture) job.capture.kill();
        if (!closed && job) update(registered ? "idle" : "conflict");
    }
    // sounddevice looks its library up through PATH; without one Python stops before recording.
    const nativeEnv = Object.fromEntries(["SystemRoot","WINDIR","TEMP","TMP"].filter(k => process.env[k]).map(k => [k,process.env[k]]));
    nativeEnv.PATH = [process.env.SystemRoot && path.join(process.env.SystemRoot, "System32"), process.env.SystemRoot].filter(Boolean).join(path.delimiter) || process.env.PATH || "";
    const native = args => spawnProcess(python, ["-I", "-B", "-u", helper, ...args], {
        windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
        env: nativeEnv,
    });
    async function record() {
        const target = context();
        if (closed || !target.ready || !target.id) { update("unavailable"); return; }
        const job = { id: target.id, revision: target.revision, ticket: randomUUID(), capture: null };
        current = job;
        permit = null;
        update("preparing");
        try {
            const options = await host.request("GET", "/v1/models");
            if (!valid(job)) return;
            const selected = options.selections?.asr;
            if (selected?.state !== "ready" || selected.pluginId !== LOCAL_ASR) {
                current = null; update("asr-unavailable"); return;
            }
            const child = native(["--capture"]);
            job.capture = child;
            child.stdin.on("error", () => {});
            update("recording");
            publish({ kind: "started", ticket: job.ticket, conversationId: job.id });
            const wave = await new Promise((resolve, reject) => {
                let length = 0;
                const parts = [];
                const watchdog = setTimeout(() => { child.kill(); reject(new Error("capture_timeout")); }, 24000);
                child.stdout.on("data", chunk => {
                    length += chunk.length;
                    if (length > MAX_BYTES) { child.kill(); return; }
                    parts.push(chunk);
                });
                child.once("error", () => { clearTimeout(watchdog); reject(new Error("capture_failed")); });
                child.once("close", code => {
                    clearTimeout(watchdog);
                    if (code !== 0 || length <= 44 || length > MAX_BYTES) { reject(new Error("capture_failed")); return; }
                    const data = Buffer.concat(parts);
                    if (data.toString("ascii",0,4) !== "RIFF" || data.toString("ascii",8,12) !== "WAVE") { reject(new Error("capture_failed")); return; }
                    resolve(data);
                });
            });
            job.capture = null;
            if (!valid(job)) return;
            update("transcribing");
            const result = await host.request("POST", "/v1/models/invoke/asr", {
                expectedPlugin: LOCAL_ASR, input: {audio: {mime:"audio/wav", base64:wave.toString("base64")}},
            });
            if (!valid(job)) return;
            const text = result.pluginId === LOCAL_ASR && typeof result.output?.text === "string" ? result.output.text.trim() : "";
            if (!text || text.length > 4000) { current = null; update("empty"); return; }
            permit = { ...job, text, expiry: Date.now() + 10000 };
            publish({kind:"transcript", ticket:job.ticket, conversationId:job.id, text});
            current = null; update("idle");
        } catch {
            if (!valid(job)) return;
            current = null;
            update(state === "transcribing" ? "recognition-failed" : "capture-failed");
        }
    }
    function pressed() {
        if (closed || down) return;
        down = true;
        try {
            release = native(["--release", String(111 + Number(key.slice(1)))]);
            release.once("error", () => {down=false;release=null;});
            release.once("close", () => {down=false;release=null;});
        } catch {down=false;return;}
        if (current) {
            if (state === "recording" && current.capture) { update("finishing"); current.capture.stdin.end("stop\n"); }
            else if (state === "preparing") cancel();
            return;
        }
        void record();
    }
    function register() {
        if (closed || registered) return;
        try { registered = shortcut.register(key, pressed); } catch { registered = false; }
        update(registered ? "idle" : "conflict");
        if (!registered) retry = setTimeout(register, 5000);
    }
    function consume(ticket, text) {
        const held = permit;
        permit = null;
        const now = context();
        return Boolean(held && held.ticket === ticket && held.text === text && held.expiry >= Date.now() &&
            now.ready && now.id === held.id && now.revision === held.revision);
    }
    function dispose() {
        closed = true;
        cancel();
        clearTimeout(retry);
        if (registered) shortcut.unregister(key);
        release?.kill();
    }
    return { register, consume, cancel, dispose, snapshot };
}
module.exports = { createManualVoice };
