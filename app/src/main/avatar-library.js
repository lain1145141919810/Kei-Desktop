"use strict";
// VRM files the user chose as Kei's appearance. Each is copied into the profile under its SHA-256,
// so nothing outside the profile is read again and a renderer never names a path.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ID = /^[a-f0-9]{64}$/;
const MAX_BYTES = 128 * 1024 * 1024;
const fail = code => Object.assign(new Error(code), { code });

// A self-contained binary glTF with a VRM extension; anything else is refused before it is copied.
function checkVrm(bytes) {
    if (bytes.length < 20 || bytes.toString("latin1", 0, 4) !== "glTF" || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(16) !== 0x4e4f534a) throw fail("avatar_invalid");
    const size = bytes.readUInt32LE(12);
    if (20 + size > bytes.length) throw fail("avatar_invalid");
    let doc;
    try { doc = JSON.parse(bytes.toString("utf8", 20, 20 + size)); } catch { throw fail("avatar_invalid"); }
    const vrm1 = doc.extensions?.VRMC_vrm, vrm0 = doc.extensions?.VRM;
    if (!vrm1 && !vrm0) throw fail("avatar_invalid");
    if ([...(doc.buffers ?? []), ...(doc.images ?? [])].some(item => "uri" in item)) throw fail("avatar_external_resources");
    const name = String(vrm1?.meta?.name ?? vrm0?.meta?.title ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 60);
    return { name, version: vrm1 ? 1 : 0 };
}

class AvatarLibrary {
    constructor(dir, audit = () => {}) {
        this.dir = dir;
        this.audit = audit;
        this.file = path.join(dir, "avatars.json");
        this.data = { active: null, items: [] };
        try {
            const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
            const items = (Array.isArray(raw.items) ? raw.items : []).filter(i => ID.test(i?.id) && typeof i.name === "string" && fs.existsSync(this.#path(i.id)))
                .map(i => ({ id: i.id, name: i.name, version: i.version === 0 ? 0 : 1 }));
            this.data = { active: items.some(i => i.id === raw.active) ? raw.active : null, items };
        } catch { /* first run */ }
    }

    #path(id) { return path.join(this.dir, `${id}.vrm`); }
    #save() {
        fs.mkdirSync(this.dir, { recursive: true });
        const scratch = `${this.file}.${process.pid}.tmp`;
        fs.writeFileSync(scratch, JSON.stringify(this.data));
        fs.renameSync(scratch, this.file);
    }
    list() { return { active: this.data.active, items: this.data.items.map(i => ({ ...i })) }; }

    async add(source) {
        const stat = await fs.promises.stat(source);
        if (!stat.isFile() || stat.size > MAX_BYTES) throw fail(stat.isFile() ? "avatar_too_large" : "avatar_invalid");
        const bytes = await fs.promises.readFile(source);
        const { name, version } = checkVrm(bytes);
        const id = crypto.createHash("sha256").update(bytes).digest("hex");
        if (!this.data.items.some(i => i.id === id)) {
            if (this.data.items.length >= 20) throw fail("avatar_limit");
            fs.mkdirSync(this.dir, { recursive: true });
            await fs.promises.writeFile(this.#path(id), bytes);
            this.data.items.push({ id, name: name || path.basename(source, path.extname(source)).slice(0, 60), version });
        }
        this.data.active = id;
        this.#save();
        this.audit("avatar.add", { id: id.slice(0, 12), version });
        return this.list();
    }
    select(id) {
        if (id !== null && !this.data.items.some(i => i.id === id)) throw fail("avatar_not_found");
        this.data.active = id;
        this.#save();
        return this.list();
    }
    remove(id) {
        if (!this.data.items.some(i => i.id === id)) throw fail("avatar_not_found");
        this.data.items = this.data.items.filter(i => i.id !== id);
        if (this.data.active === id) this.data.active = null;
        this.#save();
        fs.rmSync(this.#path(id), { force: true });
        return this.list();
    }
    async read(id) {
        if (!this.data.items.some(i => i.id === id)) throw fail("avatar_not_found");
        const bytes = await fs.promises.readFile(this.#path(id));
        if (crypto.createHash("sha256").update(bytes).digest("hex") !== id) throw fail("avatar_changed");
        return bytes;
    }
}

module.exports = { AvatarLibrary, checkVrm };
