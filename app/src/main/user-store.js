"use strict";
// The user's own works, looks and character fits, as files that Kei Desktop and Kei Studio share (docs/sdk/STUDIO.md).
// Each name is one JSON file under <content>/user/. Writes are atomic; a change made by the other app is noticed
// through a folder watch and reported with onChange(name), so both windows show the same thing.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const NAMES = new Set(["works", "looks", "fits", "offers"]);   // offers: pages and plugin activities Kei has (written by Kei, read by Studio)
const LIMIT = 16 * 1024 * 1024;        // works carry small thumbnails

function fail(code) { return Object.assign(new Error(code), { code }); }
const digest = text => crypto.createHash("sha256").update(text).digest("hex");

class UserStore {
    constructor(dir, onChange = () => {}) {
        this.dir = dir;
        this.onChange = onChange;
        this.known = new Map();      // name -> digest of what this process last read or wrote
        this.watcher = null;
        this.timers = new Map();
    }
    #file(name) {
        if (!NAMES.has(name)) throw fail("invalid_name");
        return path.join(this.dir, `${name}.json`);
    }
    // null when nothing was saved yet (the caller may then bring in what it kept before).
    get(name) {
        const file = this.#file(name);
        let text;
        try { text = fs.readFileSync(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
        this.known.set(name, digest(text));
        try { return JSON.parse(text); } catch { return null; }
    }
    set(name, value) {
        const file = this.#file(name);
        const text = JSON.stringify(value ?? null);
        if (Buffer.byteLength(text) > LIMIT) throw fail("too_large");
        fs.mkdirSync(this.dir, { recursive: true });
        const scratch = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
        fs.writeFileSync(scratch, text);
        fs.renameSync(scratch, file);
        this.known.set(name, digest(text));
        return true;
    }
    watch() {
        if (this.watcher) return;
        fs.mkdirSync(this.dir, { recursive: true });
        try {
            this.watcher = fs.watch(this.dir, (_event, file) => {
                const name = String(file ?? "").replace(/\.json$/, "");
                for (const n of NAMES.has(name) ? [name] : NAMES) {
                    clearTimeout(this.timers.get(n));
                    this.timers.set(n, setTimeout(() => this.#check(n), 120));
                }
            });
            this.watcher.on("error", () => {});
            this.watcher.unref?.();
        } catch { /* not watchable: each app still sees the other's changes on its next start */ }
    }
    // Only a change this process did not make itself is reported.
    #check(name) {
        let text;
        try { text = fs.readFileSync(this.#file(name), "utf8"); } catch { return; }
        const d = digest(text);
        if (this.known.get(name) === d) return;
        this.known.set(name, d);
        try { this.onChange(name, JSON.parse(text)); } catch { /* half-written by an old app: the next event has it */ }
    }
    close() { this.watcher?.close(); this.watcher = null; for (const t of this.timers.values()) clearTimeout(t); }
}

module.exports = { UserStore, NAMES };
