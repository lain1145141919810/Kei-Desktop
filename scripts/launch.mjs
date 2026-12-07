// Starts Kei Desktop from this folder. Everything it reads or writes stays under the folder.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readJson, repairPaths, restoreRoomImages, ROOM_IMAGES } from "./paths.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profile = path.join(root, "data");
const data = path.join(profile, "kei-host");
const logs = path.join(profile, "logs");
const WINDOWS = process.platform === "win32";
await fs.mkdir(logs, { recursive: true });
await fs.mkdir(data, { recursive: true });
const log = line => fs.appendFile(path.join(logs, "launch.log"), `${new Date().toISOString()} ${line}\n`);

// ---- one instance per folder
const lock = path.join(profile, "launch.lock");
const id = randomUUID();
async function acquire() {
    try { return await fs.open(lock, "wx"); } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const old = await fs.readFile(lock, "utf8");
        let pid;
        try { pid = JSON.parse(old).pid; } catch { return null; }
        if (!Number.isSafeInteger(pid) || pid < 1) return null;
        try { process.kill(pid, 0); return null; } catch (failure) { if (failure.code !== "ESRCH") return null; }
        if (await fs.readFile(lock, "utf8") !== old) return null;
        await fs.unlink(lock);
        return fs.open(lock, "wx");
    }
}

// ---- keys the user keeps as Windows user variables; a freshly set one is visible without re-login
async function importedKeys() {
    const names = new Set();
    for (const name of ["chat.json", "chat-profiles-v1.json", "imported-chat-profiles.json"]) {
        const text = await fs.readFile(path.join(data, name), "utf8").catch(() => "");
        for (const match of text.matchAll(/"credentialRef"\s*:\s*"([A-Z_][A-Z0-9_]*)"/g)) names.add(match[1]);
    }
    const found = {};
    for (const name of WINDOWS ? names : []) {
        if (process.env[name]) continue;
        try {
            const row = execFileSync("reg.exe", ["query", "HKCU\\Environment", "/v", name], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
            const value = row.split(/\r?\n/).find(l => l.trimStart().startsWith(name + " "))?.trim().split(/\s+REG_(?:EXPAND_)?SZ\s+/)[1]?.trim();
            if (value) found[name] = value;
        } catch { /* not a user variable */ }
    }
    return found;
}

async function warmUpVoice(started, finished) {
    const file = path.join(data, "connection.json");
    for (let i = 0; i < 75 && !finished(); i++) {
        try {
            if ((await fs.stat(file)).mtimeMs < started - 200) throw new Error();
            const host = await readJson(file);
            if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(host.url)) throw new Error();
            const headers = { Authorization: "Bearer " + host.token, "Content-Type": "application/json" };
            const status = await fetch(host.url + "/v1/models", { headers, redirect: "error", signal: AbortSignal.timeout(1600) });
            if (!status.ok) throw new Error();
            await log("Host ready.");
            if ((await status.json()).data.selections?.tts?.pluginId !== "kei.gsv-tts") return;
            const at = Date.now();
            const reply = await fetch(host.url + "/v1/models/invoke/tts", { method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(23000),
                body: JSON.stringify({ expectedPlugin: "kei.gsv-tts", input: { text: "準備ができました。", voice: "kei", locale: "ja-JP" } }) });
            await reply.arrayBuffer();
            await log(`Voice warm-up HTTP ${reply.status} in ${Date.now() - at} ms.`);
            return;
        } catch { await new Promise(r => setTimeout(r, 250)); }
    }
}

// The motion plugin checks its resources with Git and allows one second. Right after unzipping Git
// has to hash every file again, so the index is refreshed here first, where it may take its time.
function refreshMotionIndex(git, env) {
    return new Promise(resolve => execFile(git, ["-C", path.join(root, "assets/HAST-SEC"), "update-index", "-q", "--refresh"],
        { env, windowsHide: true, timeout: 60000 }, error => resolve(!error)));
}

async function main() {
    if (WINDOWS && root.startsWith("\\\\")) {
        await log("Refused to start from a network path.");
        console.error("\nKei Desktop 无法从网络路径（如 \\\\wsl.localhost）启动，请先将 KeiDesktop 文件夹复制到 C: 等本地磁盘再打开 Kei.cmd。\nKei Desktop はネットワーク上の場所（\\\\wsl.localhost など）からは起動できません。\nKeiDesktop フォルダを C: などの Windows のドライブにコピーしてから、その中の Kei.cmd を開いてください。\n");
        return 2;
    }
    const guard = await acquire();
    if (!guard) { await log("Already open."); return 0; }
    await guard.writeFile(JSON.stringify({ pid: process.pid, id }));
    await guard.close();
    try {
        for (const plugin of await repairPaths(root, data)) await log(`Updated bundled paths for ${plugin}.`);
        // The original SpeechLab installation, if it is still on this PC or next to this folder.
        const originals = [process.env.LOCALAPPDATA, path.dirname(root)].filter(Boolean).map(dir => path.join(dir, "KeiDesktop-SpeechLab/candidate-app/assets"));
        for (const name of await restoreRoomImages(root, originals)) await log(`Restored room image ${name}.`);
        for (const name of Object.keys(ROOM_IMAGES)) if (!await fs.stat(path.join(root, "app/assets", name)).catch(() => null)) await log(`Room image missing: ${name} (a substitute is shown).`);
        const node = path.join(root, "runtime/node", WINDOWS ? "node.exe" : "node");
        const env = { ...process.env, ...await importedKeys(),
            KEI_PROFILE_DIR: profile, KEI_DATA_DIR: data,
            KEI_HOST_PYTHON: path.join(root, "runtime/python", WINDOWS ? "python.exe" : "bin/python3"),
            KEI_HOST_ARTIFACT: path.join(root, "host"), KEI_NODE: node,
            PYTHONPYCACHEPREFIX: path.join(profile, "pycache") };
        for (const key of ["KEI_HOST_CONNECTION", "KEI_CHAT_CONFIG", "KEI_OPEN_ADMIN", "KEI_OFFSCREEN", "KEI_EXECUTOR_DIR", "KEI_EXECUTOR_CONFIG", "ELECTRON_RUN_AS_NODE"]) delete env[key];
        // The bundled resources may belong to another account after copying; trust exactly that folder.
        Object.assign(env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "safe.directory", GIT_CONFIG_VALUE_0: path.join(root, "assets/HAST-SEC").replace(/\\/g, "/") });
        if (!await refreshMotionIndex(path.join(root, "runtime/git/cmd", WINDOWS ? "git.exe" : "git"), env)) await log("Motion resources could not be refreshed.");
        const app = path.join(root, "app");
        const started = Date.now();
        const child = spawn(path.join(root, "runtime/electron", WINDOWS ? "electron.exe" : "electron"), [app, "--disable-gpu-rasterization"], { cwd: app, env, stdio: "ignore" });
        let done = false;
        const exit = new Promise(resolve => {
            child.once("exit", code => { done = true; resolve(code ?? 1); });
            child.once("error", error => { done = true; void log("Could not start: " + error.message); resolve(1); });
        });
        void warmUpVoice(started, () => done).catch(() => {});
        const code = await exit;
        await log("Desktop exited " + code);
        return code;
    } finally {
        const current = JSON.parse(await fs.readFile(lock, "utf8").catch(() => '{"id":null}'));
        if (current.id === id) await fs.unlink(lock);
    }
}

process.exitCode = await main();
