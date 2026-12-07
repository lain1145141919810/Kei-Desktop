"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { webcrypto } = require("node:crypto");

// A fixed build manifest, never a renderer-supplied filesystem path.
class CharacterAssets {
    constructor(root) { this.root = path.resolve(root); this.pending = new Map(); }
    async read(id) {
        if (typeof id !== "string" || !/^(vrm|moc|physics|office|officeLight|officeDetail|texture\d+|monitorVideo[01]|readingHairR16)$/.test(id)) throw Object.assign(new Error(), { code: "asset_unknown" });
        if (!this.pending.has(id)) {
            const promise = this.load(id).catch(error => { this.pending.delete(id); throw error; });
            this.pending.set(id, promise);
        }
        return this.pending.get(id);
    }
    async load(id) {
        const root = await fs.realpath(this.root);
        const index = JSON.parse(await fs.readFile(path.join(root, "index.json"), "utf8"));
        const asset = Object.hasOwn(index, id) ? index[id] : null;
        if (!asset || !/^[a-f0-9]{64}\.bin$/.test(asset.file) || !Number.isSafeInteger(asset.bytes) || asset.bytes < 1 || asset.bytes > 128 * 1024 * 1024)
            throw Object.assign(new Error(), { code: "asset_unknown" });
        const file = await fs.realpath(path.join(root, asset.file));
        if (path.dirname(file) !== root) throw Object.assign(new Error(), { code: "asset_outside_package" });
        const handle = await fs.open(file, "r");
        let bytes;
        try {
            if ((await handle.stat()).size !== asset.bytes) throw Object.assign(new Error(), { code: "asset_changed" });
            bytes = await handle.readFile();
        } finally { await handle.close(); }
        const digest = Buffer.from(await webcrypto.subtle.digest("SHA-256", bytes)).toString("hex");
        if (digest !== asset.file.slice(0, 64)) throw Object.assign(new Error(), { code: "asset_changed" });
        return bytes;
    }
}
module.exports = { CharacterAssets };
