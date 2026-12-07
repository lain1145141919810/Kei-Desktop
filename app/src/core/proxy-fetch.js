"use strict";
// A small fetch for the agent's API calls through an HTTP proxy (the user's "プロキシ" setting): https goes through a
// CONNECT tunnel, http is sent to the proxy whole. Only what llm.js uses: method, headers, a text body, a signal; the
// answer has ok, status and text(). Proxy credentials may be in the URL (http://user:pass@host:port).
const http = require("node:http");
const https = require("node:https");
const tls = require("node:tls");

const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });

function proxyFetch(proxyUrl, url, init = {}) {
    const proxy = new URL(proxyUrl), target = new URL(url);
    if (proxy.protocol !== "http:") return Promise.reject(fail("proxy_unsupported", "http:// のプロキシだけ使えます"));
    const auth = proxy.username ? { "proxy-authorization": `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}` } : {};
    const body = init.body == null ? null : Buffer.from(String(init.body));
    const headers = { ...(init.headers ?? {}), host: target.host, ...(body ? { "content-length": body.length } : {}) };
    return new Promise((resolve, reject) => {
        const done = (fn, v) => { init.signal?.removeEventListener?.("abort", onAbort); fn(v); };
        let req = null, tunnel = null;
        const onAbort = () => { req?.destroy(); tunnel?.destroy(); done(reject, fail("aborted", "止めました")); };
        if (init.signal?.aborted) return onAbort();
        init.signal?.addEventListener?.("abort", onAbort, { once: true });
        const answer = res => {
            const chunks = [];
            res.on("data", c => chunks.push(c));
            res.on("end", () => { const text = Buffer.concat(chunks).toString("utf8"); done(resolve, { ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: async () => text }); });
            res.on("error", e => done(reject, e));
        };
        if (target.protocol === "http:") {
            // Plain http: the whole URL to the proxy.
            req = http.request({ host: proxy.hostname, port: proxy.port || 80, method: init.method ?? "GET", path: target.href, headers: { ...headers, ...auth } }, answer);
            req.on("error", e => done(reject, e));
            if (body) req.write(body);
            req.end();
            return;
        }
        // https: a tunnel first, then TLS to the API through it.
        tunnel = http.request({ host: proxy.hostname, port: proxy.port || 80, method: "CONNECT", path: `${target.hostname}:${target.port || 443}`, headers: { host: `${target.hostname}:${target.port || 443}`, ...auth } });
        tunnel.on("connect", (res, socket) => {
            if (res.statusCode !== 200) { socket.destroy(); return done(reject, fail("proxy_refused", `プロキシが ${res.statusCode} を返しました`)); }
            const secure = tls.connect({ socket, servername: target.hostname });
            req = https.request({ createConnection: () => secure, host: target.hostname, method: init.method ?? "GET", path: target.pathname + target.search, headers }, answer);
            req.on("error", e => done(reject, e));
            if (body) req.write(body);
            req.end();
        });
        tunnel.on("error", e => done(reject, fail("proxy_unreachable", `${proxy.host}: ${e.message}`)));
        tunnel.end();
    });
}

module.exports = { proxyFetch };
