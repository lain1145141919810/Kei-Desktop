"use strict";
(function (root) {
    function clean(value) {
        if (typeof value !== "string") return "";
        let text = value;
        for (;;) {
            const match = /<visual\b[^>]*>/i.exec(text);
            if (!match) break;
            const tags = /<\/?visual\b[^>]*>/ig;
            tags.lastIndex = match.index;
            let depth = 0, end = text.length, token;
            while ((token = tags.exec(text))) {
                if (/^<\//.test(token[0])) depth--;
                else if (!/\/\s*>$/.test(token[0])) depth++;
                if (depth === 0) { end = tags.lastIndex; break; }
            }
            text = text.slice(0, match.index) + text.slice(end);
        }
        for (;;) {
            const match = /\[\s*visual\s*:/i.exec(text);
            if (!match) break;
            let depth = 0, quote = null, escaped = false, end = text.length;
            for (let i = match.index; i < text.length; i++) {
                const c = text[i];
                if (quote) {
                    if (escaped) escaped = false;
                    else if (c === "\\") escaped = true;
                    else if (c === quote) quote = null;
                } else if (c === '"' || c === "'") quote = c;
                else if (c === "[") depth++;
                else if (c === "]" && --depth === 0) { end = i + 1; break; }
            }
            text = text.slice(0, match.index) + text.slice(end);
        }
        text = text.replace(/<\/visual\s*>/ig, "");
        return text === value ? value : text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    }
    if (typeof module === "object" && module.exports) module.exports = { clean };
    else root.KeiPublicText = Object.freeze({ clean });
})(typeof window === "object" ? window : globalThis);
