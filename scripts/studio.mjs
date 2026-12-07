// Starts Kei Studio (docs/sdk/STUDIO.md): node scripts/studio.mjs [home|render|model|scene]
// It uses the same folder as Kei Desktop (data/), so what is made here is in Kei. Kei need not be running.
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WINDOWS = process.platform === "win32";
const tool = ["home", "render", "model", "scene"].includes(process.argv[2]) ? process.argv[2] : "home";
const profile = path.join(root, "data");
await fs.mkdir(path.join(profile, "logs"), { recursive: true });
const electron = path.join(root, "runtime/electron", WINDOWS ? "electron.exe" : "electron");
const env = { ...process.env, KEI_PROFILE_DIR: profile, KEI_NODE: path.join(root, "runtime/node", WINDOWS ? "node.exe" : "node") };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [path.join(root, "app/src/studio/main.js"), `--tool=${tool}`, "--disable-gpu-rasterization"], { cwd: path.join(root, "app"), env, stdio: "ignore", detached: true, windowsHide: false });
child.once("error", async error => {
    await fs.appendFile(path.join(profile, "logs", "studio.log"), `${new Date().toISOString()} Could not start: ${error.message}\n`);
    console.error("Kei Studio を起動できませんでした：" + error.message);
    process.exitCode = 2;
});
child.once("spawn", () => child.unref());
