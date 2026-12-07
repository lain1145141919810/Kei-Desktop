"use strict";
// Bilingual runtime UI engine for Kei Desktop, Kei Desktop Admin, and Kei Studio.
// Supports instant lossless switching between Simplified Chinese ("zh-CN") and Japanese ("ja"),
// backed by a curated dictionary (window.KEI_I18N_ZH) and persisted across all windows via IPC.

(function () {
    const STORAGE_KEY = "kei.ui.locale";
    const ATTRS = ["placeholder", "title", "aria-label", "alt"];
    const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "PATH", "PRE", "CODE"]);
    const SKIP_SELECTOR = "[data-no-i18n], .talk-line.is-me, .talk-line.is-agent, .chat-message-text, .bubble-text, pre, code, .bench-json, .effect-error, .mocap-progress";

    const origText = new WeakMap();
    const lastText = new WeakMap();
    const origAttrs = new WeakMap();
    const lastAttrs = new WeakMap();
    let origTitle = null;
    let lastTitle = null;
    let currentLocale = "ja";
    let compiledPatterns = null;
    let applying = false;
    let observer = null;
    let pendingNodes = new Set();
    let flushTimer = 0;

    function normalize(v) {
        if (typeof v !== "string") return null;
        const s = v.trim().toLowerCase();
        if (s === "zh" || s === "zh-cn" || s === "zh_cn" || s === "zh-hans" || s === "cn") return "zh-CN";
        if (s === "ja" || s === "ja-jp" || s === "ja_jp" || s === "jp") return "ja";
        return null;
    }

    function getDict() {
        return window.KEI_I18N_ZH || { exact: {}, patterns: [] };
    }

    function getPatterns() {
        if (compiledPatterns) return compiledPatterns;
        const raw = getDict().patterns || [];
        compiledPatterns = [];
        for (const item of raw) {
            if (!item || typeof item.regex !== "string" || typeof item.replace !== "string") continue;
            try {
                compiledPatterns.push({ re: new RegExp(item.regex), rep: item.replace });
            } catch { /* ignore invalid pattern */ }
        }
        return compiledPatterns;
    }

    function hasJa(text) {
        return /[\u3040-\u30ff\u4e00-\u9faf]/.test(text);
    }

    function translateExactOrPattern(jaText) {
        if (typeof jaText !== "string" || !jaText) return jaText;
        if (!hasJa(jaText)) return jaText;
        const dict = getDict().exact || {};
        if (Object.prototype.hasOwnProperty.call(dict, jaText)) return dict[jaText];

        // Preserve leading/trailing whitespace around trimmed lookup
        const m = jaText.match(/^(\s*)([\s\S]*?)(\s*)$/);
        if (m) {
            const [, lead, core, trail] = m;
            if (core && Object.prototype.hasOwnProperty.call(dict, core)) {
                return lead + dict[core] + trail;
            }
            // Collapse internal runs of whitespace (common in multi-line HTML text nodes)
            const norm = core.replace(/\s+/g, " ");
            if (norm !== core && Object.prototype.hasOwnProperty.call(dict, norm)) {
                return lead + dict[norm] + trail;
            }
            // Try template regex patterns on core
            for (const p of getPatterns()) {
                if (p.re.test(core)) {
                    const out = core.replace(p.re, p.rep);
                    if (out !== core) return lead + out + trail;
                }
            }
            // Fallback: handle multi-line / punctuated compound segments separated by " · " or "\n"
            if (core.includes(" · ")) {
                const parts = core.split(" · ");
                let changed = false;
                const mapped = parts.map(part => {
                    const t = translateExactOrPattern(part);
                    if (t !== part) changed = true;
                    return t;
                });
                if (changed) return lead + mapped.join(" · ") + trail;
            }
            if (core.includes("\n")) {
                const lines = core.split("\n");
                let changed = false;
                const mapped = lines.map(line => {
                    const t = translateExactOrPattern(line);
                    if (t !== line) changed = true;
                    return t;
                });
                if (changed) return lead + mapped.join("\n") + trail;
            }
        }
        return jaText;
    }

    function t(jaText) {
        return currentLocale === "zh-CN" ? translateExactOrPattern(jaText) : jaText;
    }

    function shouldSkipElement(el) {
        if (!el || el.nodeType !== 1) return false;
        if (SKIP_TAGS.has(el.tagName)) return true;
        if (el.closest && el.closest(SKIP_SELECTOR)) return true;
        return false;
    }

    function translateTextNode(node) {
        const parent = node.parentElement;
        if (!parent || shouldSkipElement(parent)) return;
        // Never mutate textarea text content (it's editable input value!)
        if (parent.tagName === "TEXTAREA" || parent.isContentEditable) return;
        // In Kei Mark cards, keep user-written mark body text & AI fix descriptions untouched (allow small headers to translate)
        if (parent.closest && parent.closest(".mark-note")) return;
        if (parent.closest && parent.closest(".mark-fix") && parent.tagName !== "SMALL") return;
        if (parent.tagName === "P" && parent.closest && parent.closest(".mark-card") && !parent.classList.contains("mark-empty")) {
            // Only translate known UI labels inside mark-card paragraphs, not arbitrary user comments
            const raw = origText.has(node) ? origText.get(node) : node.nodeValue;
            if (!Object.prototype.hasOwnProperty.call(getDict().exact || {}, (raw || "").trim())) return;
        }

        const cur = node.nodeValue || "";
        if (!origText.has(node)) {
            if (!hasJa(cur)) return;
            origText.set(node, cur);
        } else if (lastText.has(node) && cur !== lastText.get(node)) {
            // App JS genuinely replaced the node's text since we last rendered it
            origText.set(node, cur);
        }

        const base = origText.get(node);
        const target = currentLocale === "zh-CN" ? translateExactOrPattern(base) : base;
        if (cur !== target) node.nodeValue = target;
        lastText.set(node, target);
    }

    function translateAttributes(el) {
        if (!el || el.nodeType !== 1 || SKIP_TAGS.has(el.tagName)) return;
        if (el.hasAttribute("data-no-i18n")) return;
        let map = origAttrs.get(el);
        let lmap = lastAttrs.get(el);
        for (const attr of ATTRS) {
            if (!el.hasAttribute(attr)) continue;
            const cur = el.getAttribute(attr);
            if (!cur) continue;
            if (!map) { map = {}; origAttrs.set(el, map); }
            if (!lmap) { lmap = {}; lastAttrs.set(el, lmap); }
            if (!(attr in map)) {
                if (!hasJa(cur)) continue;
                map[attr] = cur;
            } else if (attr in lmap && cur !== lmap[attr]) {
                map[attr] = cur;
            }
            const base = map[attr];
            const target = currentLocale === "zh-CN" ? translateExactOrPattern(base) : base;
            if (cur !== target) el.setAttribute(attr, target);
            lmap[attr] = target;
        }
    }

    function applySubtree(root) {
        if (!root) return;
        if (root.nodeType === 3) {
            translateTextNode(root);
            return;
        }
        if (root.nodeType !== 1 && root.nodeType !== 9) return;
        if (root.nodeType === 1) {
            translateAttributes(root);
            if (shouldSkipElement(root)) return;
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        let cur = walker.nextNode();
        while (cur) {
            if (cur.nodeType === 3) translateTextNode(cur);
            else if (cur.nodeType === 1) translateAttributes(cur);
            cur = walker.nextNode();
        }
    }

    function syncTitle() {
        if (origTitle === null && document.title) origTitle = document.title;
        if (origTitle !== null) {
            if (lastTitle !== null && document.title !== lastTitle) origTitle = document.title;
            const target = currentLocale === "zh-CN" ? translateExactOrPattern(origTitle) : origTitle;
            if (document.title !== target) document.title = target;
            lastTitle = target;
        }
    }

    function applyAll() {
        applying = true;
        try {
            document.documentElement.lang = currentLocale;
            document.documentElement.dataset.uiLocale = currentLocale;
            syncTitle();
            if (document.body) applySubtree(document.body);
            updateSwitchers();
        } finally {
            applying = false;
        }
    }

    function scheduleFlush() {
        if (flushTimer) return;
        flushTimer = window.setTimeout(() => {
            flushTimer = 0;
            const nodes = [...pendingNodes];
            pendingNodes.clear();
            applying = true;
            try {
                syncTitle();
                for (const n of nodes) {
                    if (n.isConnected) applySubtree(n);
                }
            } finally {
                applying = false;
            }
        }, 16);
    }

    function startObserver() {
        if (observer || !document.documentElement) return;
        observer = new MutationObserver(records => {
            if (applying) return;
            for (const r of records) {
                if (r.type === "characterData") {
                    pendingNodes.add(r.target);
                } else if (r.type === "attributes") {
                    pendingNodes.add(r.target);
                } else if (r.type === "childList") {
                    for (const n of r.addedNodes) pendingNodes.add(n);
                }
            }
            if (pendingNodes.size) scheduleFlush();
        });
        observer.observe(document.documentElement, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
            attributeFilter: ATTRS,
        });
    }

    // ---- Built-in bilingual switcher pills (Desktop Quick Panel, Admin Sidebar & Desktop Card, Studio Top Bar)
    const switchers = new Set();

    function makeSwitcher(extraClass = "") {
        const box = document.createElement("div");
        box.className = `kei-lang-switch ${extraClass}`.trim();
        box.setAttribute("role", "group");
        box.setAttribute("data-no-i18n", "1");
        box.setAttribute("aria-label", "Language / 语言 / 言語");
        for (const [loc, label] of [["zh-CN", "中文"], ["ja", "日本語"]]) {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = label;
            b.dataset.locale = loc;
            b.addEventListener("click", () => void setLocale(loc, true));
            box.appendChild(b);
        }
        switchers.add(box);
        updateSwitchers();
        return box;
    }

    function updateSwitchers() {
        for (const box of switchers) {
            for (const b of box.querySelectorAll("button[data-locale]")) {
                const on = b.dataset.locale === currentLocale;
                b.classList.toggle("is-on", on);
                b.classList.toggle("active", on);
                b.setAttribute("aria-pressed", String(on));
            }
        }
    }

    function mountSwitchers() {
        // 1. Kei Desktop Quick Panel (#quick-panel)
        const quickPanel = document.getElementById("quick-panel");
        if (quickPanel && !quickPanel.querySelector(".kei-lang-block")) {
            const block = document.createElement("div");
            block.className = "quick-block kei-lang-block";
            const title = document.createElement("div");
            title.className = "quick-title";
            title.textContent = "表示言語";
            const seg = makeSwitcher("segmented");
            block.append(title, seg);
            quickPanel.insertBefore(block, quickPanel.firstChild);
        }
        // 2. Kei Admin Sidebar footer (.side-foot) & Desktop section (#desktop)
        const sideFoot = document.querySelector(".side-foot");
        if (sideFoot && !sideFoot.querySelector(".kei-lang-switch")) {
            const wrap = document.createElement("div");
            wrap.className = "kei-admin-lang";
            wrap.appendChild(makeSwitcher("kei-lang-pill"));
            sideFoot.insertBefore(wrap, sideFoot.firstChild);
        }
        const adminDesktop = document.getElementById("desktop");
        if (adminDesktop && !adminDesktop.querySelector(".kei-lang-card")) {
            const card = document.createElement("article");
            card.className = "card kei-lang-card";
            const h2 = document.createElement("h2");
            h2.textContent = "表示言語";
            const row = makeSwitcher("row kei-lang-row");
            card.append(h2, row);
            const firstCard = adminDesktop.querySelector("article.card");
            if (firstCard) adminDesktop.insertBefore(card, firstCard);
            else adminDesktop.appendChild(card);
        }
        // 3. Kei Studio Top Bar (#bar-lang, immune to #bar-end.replaceChildren())
        const barLang = document.getElementById("bar-lang") || document.getElementById("bar-end");
        if (barLang && !barLang.querySelector(".kei-lang-switch")) {
            const sw = makeSwitcher("kei-studio-lang");
            barLang.appendChild(sw);
        }
    }

    async function setLocale(next, persist = false) {
        const norm = normalize(next);
        if (!norm) return currentLocale;
        const changed = norm !== currentLocale;
        currentLocale = norm;
        try { localStorage.setItem(STORAGE_KEY, norm); } catch { /* ignore */ }
        applyAll();
        if (persist) {
            try {
                if (window.kei?.uiLocale?.set) await window.kei.uiLocale.set(norm);
                else if (window.kei?.studio?.locale?.set) await window.kei.studio.locale.set(norm);
            } catch { /* ignore */ }
        }
        if (changed) {
            window.dispatchEvent(new CustomEvent("kei:locale-changed", { detail: { locale: norm } }));
        }
        return currentLocale;
    }

    async function init() {
        // Fast initial locale from URL param or localStorage cache before IPC responds
        const q = normalize(new URLSearchParams(location.search).get("lang") || "");
        let cached = null;
        try { cached = normalize(localStorage.getItem(STORAGE_KEY) || ""); } catch { /* ignore */ }
        if (q) currentLocale = q;
        else if (cached) currentLocale = cached;

        mountSwitchers();
        startObserver();
        applyAll();

        // Sync authoritative locale from main process (ui-locale.json)
        try {
            const api = window.kei?.uiLocale || window.kei?.studio?.locale;
            if (api?.get) {
                const res = await api.get();
                const loc = normalize(typeof res === "string" ? res : res?.locale || res?.value);
                if (loc && loc !== currentLocale) {
                    currentLocale = loc;
                    try { localStorage.setItem(STORAGE_KEY, loc); } catch { /* ignore */ }
                    applyAll();
                }
            }
            if (api?.onChanged) {
                api.onChanged(loc => {
                    const norm = normalize(typeof loc === "string" ? loc : loc?.locale || loc?.value);
                    if (norm) void setLocale(norm, false);
                });
            }
        } catch { /* standalone or test harness without IPC */ }
    }

    window.KeiI18n = {
        getLocale: () => currentLocale,
        setLocale: loc => setLocale(loc, true),
        t,
        apply: () => applyAll(),
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => void init(), { once: true });
    } else {
        void init();
    }
})();
