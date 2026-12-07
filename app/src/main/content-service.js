"use strict";
// What a window may do with content (parts, works, looks, fits). Kei Desktop and Kei Studio register the same handlers,
// so a part added in one is the same part in the other (docs/sdk/STUDIO.md).
const fs = require("node:fs");
const path = require("node:path");

const { merge3, same } = require("../core/docs");

const isPlainObject = v => Boolean(v) && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

// The versions of the user's files that this app handed to its windows. A window saves with the version it had; only
// the fields it changed since are applied to what the file holds now (docs/sdk/STUDIO-CORE.md), so a window that has
// not yet seen Kei Studio's change cannot undo it by saving.
class UserVersions {
    constructor(kept = 30) { this.kept = kept; this.map = new Map(); }
    note(name, value) {
        const v = this.map.get(name) ?? { n: 0, docs: new Map() };
        if (!v.docs.has(v.n) || !same(v.docs.get(v.n), value)) {
            v.n += 1;
            v.docs.set(v.n, JSON.parse(JSON.stringify(value ?? null)));
            for (const k of v.docs.keys()) if (k <= v.n - this.kept) v.docs.delete(k);
        }
        this.map.set(name, v);
        return v.n;
    }
    get(name, n) { return this.map.get(name)?.docs.get(n); }
}

// content: ContentLibrary; store: UserStore; dialog: Electron dialog; windowOf(ctx) → BrowserWindow; broadcast(channel, value)
function contentHandlers({ content, store, dialog, windowOf, broadcast, versions = new UserVersions() }) {
    const changed = value => { broadcast("kei:content:changed", value); return { ok: true, value }; };
    return {
        "kei:content:list": async () => ({ ok: true, value: content.list() }),
        "kei:content:import": async ctx => {
            const result = await dialog.showOpenDialog(windowOf(ctx), { title: "コンテンツのフォルダ（kei-content.json があるフォルダ）を選択", properties: ["openDirectory"] });
            if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
            return changed(await content.add(result.filePaths[0]));
        },
        "kei:content:link": async ctx => {
            const result = await dialog.showOpenDialog(windowOf(ctx), { title: "制作中のフォルダ（kei-content.json があるフォルダ）を選択 — 変更はすぐ反映されます", properties: ["openDirectory"] });
            if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
            return changed(content.link(result.filePaths[0]));
        },
        // Distribution (docs/sdk/DISTRIBUTE.md): parts as zip files, works as one .keiwork file with the parts that may travel.
        "kei:content:import-zip": async ctx => {
            const result = await dialog.showOpenDialog(windowOf(ctx), { title: "パーツの zip を選択", properties: ["openFile"], filters: [{ name: "Kei のパーツ", extensions: ["zip", "keipack"] }] });
            if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
            return changed(await content.addZip(result.filePaths[0]));
        },
        "kei:content:export-package": async (ctx, id) => {
            const m = content.manifest(String(id));
            const result = await dialog.showSaveDialog(windowOf(ctx), { title: "パーツを zip に書き出す", defaultPath: `${m.id}-${m.version}.zip`, filters: [{ name: "zip", extensions: ["zip"] }] });
            if (result.canceled || !result.filePath) return { ok: false, canceled: true };
            await fs.promises.writeFile(result.filePath, await content.packageZip(m.id));
            return { ok: true, value: { file: path.basename(result.filePath) } };
        },
        "kei:content:export-bundle": async (ctx, work, ids) => {
            if (!isPlainObject(work) || work.kind !== "kei-work" || !Array.isArray(ids) || ids.length > 100) return { ok: false, error: { code: "invalid_request" } };
            const result = await dialog.showSaveDialog(windowOf(ctx), { title: "作品をパーツごと書き出す", defaultPath: `${String(work.title || "work").replace(/[\\/:*?"<>|]/g, "_").slice(0, 40)}.keiwork`, filters: [{ name: "Kei の作品", extensions: ["keiwork"] }] });
            if (result.canceled || !result.filePath) return { ok: false, canceled: true };
            const { zip, included, excluded } = await content.bundle(work, ids.map(String));
            await fs.promises.writeFile(result.filePath, zip);
            return { ok: true, value: { file: path.basename(result.filePath), bytes: zip.length, included, excluded } };
        },
        "kei:content:open-bundle": async ctx => {
            const result = await dialog.showOpenDialog(windowOf(ctx), { title: "作品（.keiwork）を開く", properties: ["openFile"], filters: [{ name: "Kei の作品", extensions: ["keiwork", "zip"] }] });
            if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
            const value = await content.openBundle(result.filePaths[0]);
            broadcast("kei:content:changed", value.list);
            return { ok: true, value };
        },
        "kei:content:remove": async (_ctx, id) => changed(content.remove(String(id))),
        // The version a package had before its last update comes back (and the newer one is kept, to go forward again).
        "kei:content:rollback": async (_ctx, id) => changed(content.rollback(String(id))),
        "kei:content:read": async (_ctx, id, file) => ({ ok: true, value: await content.read(String(id), String(file)) }),
        // The user's own works, looks and fits: files shared by both apps.
        "kei:user:get": async (_ctx, name) => { const value = store.get(String(name)); return { ok: true, value, version: versions.note(String(name), value) }; },
        "kei:user:set": async (_ctx, name, value, base) => {
            if (typeof name !== "string") return { ok: false, error: { code: "invalid_request" } };
            const had = Number.isInteger(base) ? versions.get(name, base) : undefined;
            let next = value;
            if (had !== undefined) { const now = store.get(name); try { next = merge3(name, had, value, now); } catch { next = value; } }
            store.set(name, next);
            const version = versions.note(name, next);
            broadcast("kei:user:changed", { name, value: next, version });
            return { ok: true, version, ...(same(next, value) ? {} : { value: next }) };
        },
    };
}

module.exports = { contentHandlers, UserVersions };
