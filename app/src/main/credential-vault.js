"use strict";
// API keys typed in the admin window. They are encrypted with the OS keychain (Windows DPAPI)
// and pushed to the local host's memory after each connection. Renderers only ever see names.

const fs = require("node:fs");
const path = require("node:path");

const NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;
const VALUE = /^[\x21-\x7e]{1,4096}$/;
const fail = code => Object.assign(new Error(code), { code });

class CredentialVault {
    constructor({ file, safeStorage, push, audit }) {
        this.file = file;
        this.safeStorage = safeStorage;
        this.push = push;       // (name, value|null) => Promise
        this.audit = audit;
        this.items = this.#load();
    }

    #load() {
        try {
            const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
            return new Map(Object.entries(raw.items || {}).filter(([name, value]) => NAME.test(name) && typeof value === "string"));
        } catch { return new Map(); }
    }

    #save() {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const scratch = `${this.file}.${process.pid}.tmp`;
        fs.writeFileSync(scratch, JSON.stringify({ version: 1, items: Object.fromEntries(this.items) }), { mode: 0o600 });
        fs.renameSync(scratch, this.file);
    }

    // Linux without a keyring "encrypts" with a fixed password; that is not storage for a key.
    available() {
        try {
            return this.safeStorage.isEncryptionAvailable() && this.safeStorage.getSelectedStorageBackend?.() !== "basic_text";
        } catch { return false; }
    }

    list() { return { available: this.available(), names: [...this.items.keys()].sort() }; }

    async set(name, value) {
        if (typeof name !== "string" || !NAME.test(name)) throw fail("invalid_credential_ref");
        const clean = typeof value === "string" ? value.trim() : "";
        if (!VALUE.test(clean)) throw fail("invalid_credential");
        if (!this.available()) throw fail("credential_storage_unavailable");
        this.items.set(name, this.safeStorage.encryptString(clean).toString("base64"));
        this.#save();
        this.audit("credential.save", { name });
        await this.push(name, clean);
        return this.list();
    }

    async remove(name) {
        if (!this.items.delete(name)) return this.list();
        this.#save();
        this.audit("credential.remove", { name });
        await this.push(name, null);
        return this.list();
    }

    async pushAll() {
        let failed = 0;
        for (const [name, sealed] of this.items) {
            try { await this.push(name, this.safeStorage.decryptString(Buffer.from(sealed, "base64"))); } catch { failed++; }
        }
        if (failed) this.audit("credential.unreadable", { count: failed });
        return failed;
    }
}

module.exports = { CredentialVault, NAME };
