import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

export const readJson = async file => JSON.parse((await fs.readFile(file, "utf8")).replace(/^\uFEFF/, ""));

// Plugin settings hold absolute paths; keep them valid when the folder is moved
export async function repairPaths(base, dataDir, exists = existsSync) {
    const bundled = {
        "kei.hastsec": { resource_root: "assets/HAST-SEC", node_executable: "runtime/node/node.exe", git_executable: "runtime/git/cmd/git.exe" },
        "kei.sensevoice-asr": { model_dir: "assets/sensevoice-int8" },
    };
    const repaired = [];
    for (const [plugin, fields] of Object.entries(bundled)) {
        const file = path.join(dataDir, "plugin-data", plugin, "kei-settings.json");
        let settings;
        try { settings = await readJson(file); } catch { continue; }
        let changed = false;
        for (const [key, relative] of Object.entries(fields)) {
            const target = path.join(base, relative);
            const current = settings[key];
            // A path into another copy of this folder is stale too; a program installed elsewhere is not.
            const otherCopy = typeof current === "string" && current.replace(/\\/g, "/").toLowerCase().endsWith("/" + relative.toLowerCase());
            const stale = !current || otherCopy || !exists(current);
            if (stale && current !== target && exists(target)) { settings[key] = target; changed = true; }
        }
        if (changed) { await fs.writeFile(file, JSON.stringify(settings, null, 2) + "\n"); repaired.push(plugin); }
    }
    return repaired;
}


// Room images that belong to the original private installation. Sizes are those of the original files.
export const ROOM_IMAGES = { "office-exterior-day-redrawn-candidate.png": 2247538, "office-exterior-night-redrawn-candidate.png": 2508241, "office-floor-directional-shadow.png": 161522 };
export async function restoreRoomImages(base, sources) {
    const restored = [];
    for (const [name, bytes] of Object.entries(ROOM_IMAGES)) {
        const target = path.join(base, "app/assets", name);
        if (existsSync(target)) continue;
        for (const source of sources) {
            const file = path.join(source, name);
            try {
                if ((await fs.stat(file)).size !== bytes) continue;
                await fs.copyFile(file, target);
                restored.push(name);
                break;
            } catch { /* not there */ }
        }
    }
    return restored;
}
