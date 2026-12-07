"use strict";
// Shared UI locale persistence for Kei Desktop, Kei Desktop Admin, and Kei Studio.
// Keeps a single lightweight JSON file (`ui-locale.json`) in the profile root so switching
// between Simplified Chinese ("zh-CN") and Japanese ("ja") stays in sync across all apps.

const fs = require("node:fs");
const path = require("node:path");

const SUPPORTED = new Set(["ja", "zh-CN"]);

function normalizeLocale(value) {
    if (typeof value !== "string") return null;
    const v = value.trim().toLowerCase();
    if (v === "zh" || v === "zh-cn" || v === "zh_cn" || v === "zh-hans" || v === "cn") return "zh-CN";
    if (v === "ja" || v === "ja-jp" || v === "ja_jp" || v === "jp") return "ja";
    return null;
}

function localeFile(profileDir) {
    return path.join(profileDir, "ui-locale.json");
}

function readArgLocale(argv = process.argv) {
    for (const arg of argv) {
        if (typeof arg !== "string") continue;
        if (arg.startsWith("--ui-lang=")) return normalizeLocale(arg.slice(10));
        if (arg.startsWith("--lang=")) return normalizeLocale(arg.slice(7));
    }
    return normalizeLocale(process.env.KEI_UI_LOCALE || "");
}

function getLocale(profileDir) {
    const forced = readArgLocale();
    if (forced) return forced;
    try {
        const raw = JSON.parse(fs.readFileSync(localeFile(profileDir), "utf8"));
        const saved = normalizeLocale(raw?.locale);
        if (saved) return saved;
    } catch { /* first run or test profile */ }
    return "ja";
}

function setLocale(profileDir, value) {
    const locale = normalizeLocale(value);
    if (!locale || !SUPPORTED.has(locale)) return getLocale(profileDir);
    const file = localeFile(profileDir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ locale }, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, file);
    return locale;
}

function tr(locale, ja, zh) {
    return locale === "zh-CN" ? zh : ja;
}

module.exports = { SUPPORTED, normalizeLocale, localeFile, getLocale, setLocale, tr };
