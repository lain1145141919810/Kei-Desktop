"use strict";
// One way to talk to a language model, whichever the user connects (docs/sdk/STUDIO-AGENT.md): Anthropic Messages,
// OpenAI-compatible chat completions (OpenAI, DeepSeek, LM Studio, Ollama, vLLM …) and Google Gemini. Messages, tools, tool
// calls and pictures are kept in one neutral form here and turned into each API's own.
//   message = { role: "user" | "assistant", content: [part] }
//   part    = { type: "text", text } | { type: "image", mime, data (base64) }
//           | { type: "tool_call", id, name, args } | { type: "tool_result", id, name, content: [text | image parts], isError }
//           | { type: "reasoning", text }   (DeepSeek's reasoning_content, given back on the next turn; others ignore it)
//   tool    = { name, description, inputSchema }
// The API key is handed in for each call and never kept.
const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
// The kinds of AI a person can pick (Kei Agent's "AI の種類"). wire: how it is spoken to; url: used when the URL is
// left empty; key: false when no API key is asked for. The models are never a fixed list: listModels() asks the server.
// Kei Agent's screen reads this list from the core (agent.settings), so it is said once, here.
const KINDS = {
    anthropic: { label: "Anthropic（Claude）", wire: "anthropic", url: "https://api.anthropic.com" },
    openai: { label: "OpenAI", wire: "openai", url: "https://api.openai.com/v1" },
    codex: { label: "Codex（ChatGPT でログイン）", wire: "codex", url: "", key: false, note: "この PC の Codex CLI を、そのログイン（ChatGPT のプラン）のまま使います。先にコマンドで codex login をしてください。モデル名は空なら Codex の既定です。" },
    deepseek: { label: "DeepSeek", wire: "openai", url: "https://api.deepseek.com", textOnly: true },
    gemini: { label: "Google Gemini", wire: "gemini", url: "https://generativelanguage.googleapis.com/v1beta" },
    openrouter: { label: "OpenRouter", wire: "openai", url: "https://openrouter.ai/api/v1" },
    azure: { label: "Azure OpenAI", wire: "openai", url: "", azure: true, note: "URL に https://<リソース>.openai.azure.com/openai/deployments/<デプロイ名> を入れます。モデル名はデプロイ名です。" },
    groq: { label: "Groq", wire: "openai", url: "https://api.groq.com/openai/v1" },
    mistral: { label: "Mistral", wire: "openai", url: "https://api.mistral.ai/v1" },
    xai: { label: "xAI（Grok）", wire: "openai", url: "https://api.x.ai/v1" },
    ollama: { label: "Ollama（この PC）", wire: "openai", url: "http://127.0.0.1:11434/v1", key: false },
    lmstudio: { label: "LM Studio（この PC）", wire: "openai", url: "http://127.0.0.1:1234/v1", key: false },
    custom: { label: "OpenAI 互換（ほかのサーバー）", wire: "openai", url: "", note: "OpenAI の chat/completions と同じ形で話すサーバーです（vLLM など）。" },
};
const PROVIDERS = Object.keys(KINDS);
const DEFAULTS = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.url]));

// Models that read text only (DeepSeek's chat models): pictures go as a note instead.
const textOnly = (provider, base, model) => Boolean(KINDS[provider]?.textOnly) || /deepseek\.com/i.test(base) || /^deepseek/i.test(model ?? "");
// The fine settings, kept in range: { temperature, maxTokens, timeout (seconds), headers, proxy, apiVersion }.
function tuning(s = {}) {
    const n = (v, a, b) => { if (v === "" || v == null) return undefined; v = Number(v); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : undefined; };
    const headers = {};
    for (const [k, v] of Object.entries(s.headers && typeof s.headers === "object" ? s.headers : {}).slice(0, 20))
        if (/^[A-Za-z0-9-]{1,64}$/.test(k) && !/^(host|content-length|connection)$/i.test(k) && typeof v === "string" && v.length < 2000 && !/[\r\n]/.test(v)) headers[k] = v;
    return { temperature: n(s.temperature, 0, 2), maxTokens: n(s.maxTokens, 1, 200000) ?? 4096,
        timeout: n(s.timeout, 5, 900) ?? 180, headers, proxy: /^http:\/\/[^\s]+$/i.test(s.proxy ?? "") ? s.proxy : undefined,
        apiVersion: /^[0-9a-z.-]{4,30}$/i.test(s.apiVersion ?? "") ? s.apiVersion : "2024-10-21" };
}
// Servers and models that refused a call without enable_thinking: false (base + "\0" + model).
const noThinking = new Set();
const IMAGE_NOTE = "（画像は省きました。このモデルは画像を読めません。結果は文字の説明で確かめてください）";

const textOf = parts => parts.filter(p => p.type === "text").map(p => p.text).join("\n");
const safeName = n => String(n).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);

function toAnthropic(system, messages, tools) {
    const content = p => p.type === "text" ? { type: "text", text: p.text }
        : p.type === "image" ? { type: "image", source: { type: "base64", media_type: p.mime, data: p.data } }
        : p.type === "tool_call" ? { type: "tool_use", id: p.id, name: p.name, input: p.args ?? {} }
        : { type: "tool_result", tool_use_id: p.id, is_error: Boolean(p.isError), content: p.content.map(c => c.type === "image" ? { type: "image", source: { type: "base64", media_type: c.mime, data: c.data } } : { type: "text", text: c.text }) };
    return { system, messages: messages.map(m => ({ role: m.role, content: m.content.filter(p => p.type !== "reasoning").map(content) })),
        tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema })) };
}
// images: false for a model that reads text only (each picture becomes a short note).
function toOpenAI(system, messages, tools, { images = true } = {}) {
    const out = [{ role: "system", content: system }];
    for (const m of messages) {
        if (m.role === "assistant") {
            const calls = m.content.filter(p => p.type === "tool_call"), reasoning = m.content.find(p => p.type === "reasoning");
            out.push({ role: "assistant", content: textOf(m.content) || null, ...(reasoning ? { reasoning_content: reasoning.text } : {}),
                ...(calls.length ? { tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) } : {}) });
            continue;
        }
        // Tool results first (one message each); pictures they carry go in a user message after them.
        const results = m.content.filter(p => p.type === "tool_result"), pictures = [];
        for (const r of results) {
            out.push({ role: "tool", tool_call_id: r.id, content: (r.isError ? "ERROR: " : "") + (textOf(r.content) || (r.content.some(c => c.type === "image") ? "(pictures follow)" : "")) });
            pictures.push(...r.content.filter(c => c.type === "image"));
        }
        let rest = [...m.content.filter(p => p.type === "text" || p.type === "image"), ...pictures];
        if (!images && rest.some(p => p.type === "image")) rest = [...rest.filter(p => p.type === "text"), { type: "text", text: IMAGE_NOTE }];
        // Text alone goes as a plain string (some APIs, DeepSeek among them, take nothing else); pictures as parts.
        if (rest.length) out.push({ role: "user", content: rest.every(p => p.type === "text") ? rest.map(p => p.text).join("\n\n")
            : rest.map(p => p.type === "text" ? { type: "text", text: p.text } : { type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data}` } }) });
    }
    return { messages: out, tools: tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })) };
}
function toGemini(system, messages, tools) {
    const part = p => p.type === "text" ? [{ text: p.text }]
        : p.type === "image" ? [{ inlineData: { mimeType: p.mime, data: p.data } }]
        : p.type === "tool_call" ? [{ functionCall: { name: p.name, args: p.args ?? {} } }]
        : [{ functionResponse: { name: p.name, response: { content: textOf(p.content), isError: Boolean(p.isError) } } }, ...p.content.filter(c => c.type === "image").map(c => ({ inlineData: { mimeType: c.mime, data: c.data } }))];
    // Gemini's schemas take no additionalProperties.
    const plain = s => s && typeof s === "object" ? (Array.isArray(s) ? s.map(plain) : Object.fromEntries(Object.entries(s).filter(([k]) => k !== "additionalProperties").map(([k, v]) => [k, plain(v)]))) : s;
    return { systemInstruction: { parts: [{ text: system }] }, contents: messages.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: m.content.filter(p => p.type !== "reasoning").flatMap(part) })),
        tools: [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, parameters: plain(t.inputSchema) })) }] };
}

// The models the server offers, for the person to choose from (nothing is typed): [{ id, label }], sorted.
// Anthropic /v1/models, Gemini /models (those that generate content), OpenAI-compatible /models; Azure's deployment
// is the one named in its URL.
async function listModels(settings, { fetchImpl } = {}) {
    const provider = settings?.provider, kind = KINDS[provider];
    if (!kind || kind.wire === "codex") throw fail("llm_provider", String(provider));
    const base = String(settings.baseUrl || kind.url).trim().replace(/\/+$/, "");
    if (!base) throw fail("llm_url", "URL を入れてください");
    const T = tuning(settings), wire = kind.wire, key = settings.apiKey ? String(settings.apiKey).trim() : "";
    if (kind.azure) {
        const m = /\/deployments\/([^/?#]+)/.exec(base);
        if (!m) throw fail("llm_url", "URL に …/openai/deployments/<デプロイ名> を入れてください");
        return [{ id: decodeURIComponent(m[1]), label: `${decodeURIComponent(m[1])}（デプロイ）` }];
    }
    const fetcher = fetchImpl ?? (T.proxy ? (u, i) => require("./proxy-fetch").proxyFetch(T.proxy, u, i) : globalThis.fetch);
    let url, headers = { ...T.headers };
    if (wire === "anthropic") { url = `${base.replace(/\/v1\/messages$/, "").replace(/\/v1$/, "")}/v1/models?limit=1000`; headers = { ...headers, "x-api-key": key, "anthropic-version": "2023-06-01" }; }
    else if (wire === "gemini") { url = `${base.replace(/\/models\/[^/]+:generateContent$/, "")}/models?pageSize=1000`; if (key) headers["x-goog-api-key"] = key; }
    else { url = `${base.replace(/\/chat\/completions(\?.*)?$/, "")}/models`; if (key) headers.authorization = `Bearer ${key}`; }
    const timer = AbortSignal.timeout(Math.min(60, T.timeout) * 1000);
    let res;
    try { res = await fetcher(url, { method: "GET", headers, signal: timer }); } catch (error) {
        if (timer.aborted) throw fail("llm_timeout", "時間内に一覧が返りません");
        throw fail("llm_unreachable", `${base}: ${error.message}`);
    }
    const text = await res.text();
    if (!res.ok) throw fail(res.status === 401 || res.status === 403 ? "llm_key" : "llm_error", `${res.status} ${text.slice(0, 300)}`);
    let data; try { data = JSON.parse(text); } catch { throw fail("llm_error", "not JSON"); }
    let list;
    if (wire === "gemini") list = (data.models ?? []).filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent")).map(m => ({ id: String(m.name ?? "").replace(/^models\//, ""), label: m.displayName ?? null }));
    else list = (Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : Array.isArray(data) ? data : []).map(m => typeof m === "string" ? { id: m } : { id: String(m.id ?? m.name ?? m.model ?? ""), label: m.display_name ?? m.name ?? null });
    const seen = new Set();
    return list.filter(m => m.id && !seen.has(m.id) && seen.add(m.id)).slice(0, 2000)
        .map(m => ({ id: m.id, label: m.label && m.label !== m.id ? `${m.label}（${m.id}）` : m.id })).sort((a, b) => a.id.localeCompare(b.id));
}

// settings: { provider (a KINDS key), model, baseUrl?, apiKey?, and the fine settings of tuning() }.
// Returns { text, toolCalls: [{ id, name, args }], stop, usage }.
async function chat(settings, { system, messages, tools = [] }, { fetchImpl, signal } = {}) {
    const provider = settings?.provider, kind = KINDS[provider];
    if (!kind || kind.wire === "codex") throw fail("llm_provider", String(provider));
    if (!settings.model) throw fail("llm_model");
    const base = String(settings.baseUrl || kind.url).trim().replace(/\/+$/, "");
    if (!base) throw fail("llm_url", "URL を入れてください");
    const T = tuning(settings), wire = kind.wire;
    // A proxy when one is set, else the platform's own fetch; every call ends after the timeout.
    const fetcher = fetchImpl ?? (T.proxy ? (u, i) => require("./proxy-fetch").proxyFetch(T.proxy, u, i) : globalThis.fetch);
    const timer = AbortSignal.timeout(T.timeout * 1000), both = signal ? AbortSignal.any([signal, timer]) : timer;
    const names = new Map(tools.map(t => [safeName(t.name), t.name]));
    const renamed = tools.map(t => ({ ...t, name: safeName(t.name) }));
    const msgs = messages.map(m => ({ ...m, content: m.content.map(p => p.type === "tool_call" || p.type === "tool_result" ? { ...p, name: safeName(p.name) } : p) }));
    let url, headers = { "content-type": "application/json", ...T.headers }, body;
    // A full endpoint pasted as the base URL is used as it is (not …/chat/completions/chat/completions).
    if (wire === "anthropic") {
        url = /\/v1\/messages$/.test(base) ? base : /\/v1$/.test(base) ? `${base}/messages` : `${base}/v1/messages`;
        headers = { ...headers, "x-api-key": settings.apiKey ?? "", "anthropic-version": "2023-06-01" };
        body = { model: settings.model, max_tokens: T.maxTokens, ...(T.temperature !== undefined ? { temperature: T.temperature } : {}), ...toAnthropic(system, msgs, renamed) };
    } else if (wire === "openai") {
        url = /\/chat\/completions(\?.*)?$/.test(base) ? base : `${base}/chat/completions`;
        // Azure: the key in api-key, and the API version in the query.
        if (kind.azure) { if (!/[?&]api-version=/.test(url)) url += `${url.includes("?") ? "&" : "?"}api-version=${T.apiVersion}`; if (settings.apiKey) headers["api-key"] = String(settings.apiKey).trim(); }
        else if (settings.apiKey) headers.authorization = `Bearer ${String(settings.apiKey).trim()}`;
        if (provider === "openrouter") headers["x-title"] ??= "Kei Studio";
        body = { model: settings.model, max_tokens: T.maxTokens, ...(T.temperature !== undefined ? { temperature: T.temperature } : {}), ...toOpenAI(system, msgs, renamed, { images: !textOnly(provider, base, settings.model) }) };
        if (!body.tools.length) delete body.tools;
    } else {
        url = /:generateContent$/.test(base) ? base : `${base}/models/${encodeURIComponent(settings.model)}:generateContent`;
        if (settings.apiKey) headers["x-goog-api-key"] = settings.apiKey;
        body = { ...toGemini(system, msgs, renamed), generationConfig: { maxOutputTokens: T.maxTokens, ...(T.temperature !== undefined ? { temperature: T.temperature } : {}) } };
    }
    const send = async b => {
        let res;
        try { res = await fetcher(url, { method: "POST", headers, body: JSON.stringify(b), signal: both }); } catch (error) {
            if (timer.aborted) throw fail("llm_timeout", `${T.timeout} 秒たっても返事がありません`);
            throw fail("llm_unreachable", `${base}: ${error.message}`);
        }
        return { res, text: await res.text() };
    };
    const thinkKey = `${base}\0${settings.model}`;
    if (wire === "openai" && noThinking.has(thinkKey)) body = { ...body, enable_thinking: false };
    let { res, text } = await send(body), imagesDropped = false;
    // Qwen3 on DashScope / Aliyun MaaS: a call that is not streamed must say enable_thinking: false. Once more so,
    // and remembered for this server and model.
    if (wire === "openai" && !res.ok && (res.status === 400 || res.status === 422) && body.enable_thinking === undefined && /enable_thinking/i.test(text)) {
        noThinking.add(thinkKey);
        body = { ...body, enable_thinking: false };
        ({ res, text } = await send(body));
    }
    // An OpenAI-compatible server that turns pictures away: once more, with notes in their place.
    if (wire === "openai" && !res.ok && (res.status === 400 || res.status === 422) && body.messages?.some(m => Array.isArray(m.content) && m.content.some(c => c.type === "image_url"))
        && /image|vision|multi[- ]?modal|variant|expected a string|must be (a )?string|图片|图像|视觉/i.test(text)) {
        body = { ...body, ...toOpenAI(system, msgs, renamed, { images: false }) };
        if (!body.tools?.length) delete body.tools;
        ({ res, text } = await send(body));
        imagesDropped = true;
    }
    if (!res.ok) throw fail(res.status === 401 || res.status === 403 ? "llm_key" : "llm_error", `${res.status} ${text.slice(0, 300)}`);
    let data; try { data = JSON.parse(text); } catch { throw fail("llm_error", "not JSON"); }
    const back = n => names.get(n) ?? n;
    if (wire === "anthropic") {
        const parts = data.content ?? [];
        return { text: parts.filter(p => p.type === "text").map(p => p.text).join("\n"), toolCalls: parts.filter(p => p.type === "tool_use").map(p => ({ id: p.id, name: back(p.name), args: p.input ?? {} })), stop: data.stop_reason, usage: data.usage ?? null };
    }
    if (wire === "openai") {
        const m = data.choices?.[0]?.message ?? {};
        const args = s => { try { return JSON.parse(s || "{}"); } catch { return { _unparsed: String(s).slice(0, 500) }; } };
        return { text: m.content ?? "", toolCalls: (m.tool_calls ?? []).map(c => ({ id: c.id, name: back(c.function?.name), args: args(c.function?.arguments) })), stop: data.choices?.[0]?.finish_reason, usage: data.usage ?? null,
            ...(typeof m.reasoning_content === "string" && m.reasoning_content ? { reasoning: m.reasoning_content } : {}), ...(imagesDropped ? { imagesDropped } : {}) };
    }
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    return { text: parts.filter(p => p.text).map(p => p.text).join("\n"), toolCalls: parts.filter(p => p.functionCall).map((p, i) => ({ id: `g${Date.now().toString(36)}${i}`, name: back(p.functionCall.name), args: p.functionCall.args ?? {} })), stop: data.candidates?.[0]?.finishReason, usage: data.usageMetadata ?? null };
}

module.exports = { chat, listModels, KINDS, PROVIDERS, DEFAULTS, textOnly, tuning, toAnthropic, toOpenAI, toGemini };
