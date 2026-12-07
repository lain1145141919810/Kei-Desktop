"use strict";
// Admin: 自分のモデル — add, edit, test and remove models; the same form for every purpose, chat included.
// admin-models.js places one section in each capability card.
(function () {
    const api = window.kei?.models;
    const vault = window.kei?.credentials;
    if (!api?.saveCustom) return;
    const { errorText } = window.KeiPluginFrames;
    const { el, toast } = window.KeiAdminUi;

    // label, API format, base URL, example model
    const PRESETS = {
        chat: [["OpenAI", "openai-chat", "https://api.openai.com/v1", "gpt-4.1-mini"], ["OpenAI（Responses）", "openai-responses", "https://api.openai.com/v1", "gpt-5-mini"],
            ["Anthropic Claude", "anthropic-messages", "https://api.anthropic.com", "claude-sonnet-5-5"], ["Google Gemini", "gemini", "https://generativelanguage.googleapis.com", "gemini-2.5-flash"],
            ["DeepSeek", "openai-chat", "https://api.deepseek.com/v1", "deepseek-chat"], ["Qwen（DashScope）", "openai-chat", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-plus"],
            ["Kimi（Moonshot）", "openai-chat", "https://api.moonshot.cn/v1", "kimi-latest"], ["MiniMax", "openai-chat", "https://api.minimaxi.com/v1", "MiniMax-M3"], ["OpenRouter", "openai-chat", "https://openrouter.ai/api/v1", ""],
            ["Ollama（ローカル）", "ollama", "http://127.0.0.1:11434", "qwen2.5:7b"], ["LM Studio（ローカル）", "openai-chat", "http://127.0.0.1:1234/v1", ""], ["llama.cpp（ローカル）", "openai-chat", "http://127.0.0.1:8080/v1", ""]],
        vision: [["OpenAI", "openai-chat", "https://api.openai.com/v1", "gpt-4.1-mini"], ["Anthropic Claude", "anthropic-messages", "https://api.anthropic.com", "claude-sonnet-5-5"],
            ["Google Gemini", "gemini", "https://generativelanguage.googleapis.com", "gemini-2.5-flash"], ["Qwen（DashScope）", "openai-chat", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-vl-plus"],
            ["SiliconFlow", "openai-chat", "https://api.siliconflow.cn/v1", ""], ["OpenRouter", "openai-chat", "https://openrouter.ai/api/v1", ""],
            ["Ollama（ローカル）", "ollama", "http://127.0.0.1:11434", "qwen2.5vl:7b"], ["LM Studio（ローカル）", "openai-chat", "http://127.0.0.1:1234/v1", ""]],
        embedding: [["SiliconFlow", "openai-embeddings", "https://api.siliconflow.cn/v1", "BAAI/bge-m3"], ["OpenAI", "openai-embeddings", "https://api.openai.com/v1", "text-embedding-3-small"],
            ["Qwen（DashScope）", "openai-embeddings", "https://dashscope.aliyuncs.com/compatible-mode/v1", "text-embedding-v4"], ["Google Gemini", "gemini-embeddings", "https://generativelanguage.googleapis.com", "gemini-embedding-001"],
            ["Jina", "openai-embeddings", "https://api.jina.ai/v1", "jina-embeddings-v3"], ["Ollama（ローカル）", "ollama-embeddings", "http://127.0.0.1:11434", "bge-m3"], ["LM Studio（ローカル）", "openai-embeddings", "http://127.0.0.1:1234/v1", ""]],
        tts: [["OpenAI", "openai-speech", "https://api.openai.com/v1", "gpt-4o-mini-tts"], ["SiliconFlow", "openai-speech", "https://api.siliconflow.cn/v1", ""]],
        asr: [["OpenAI", "openai-transcriptions", "https://api.openai.com/v1", "whisper-1"], ["SiliconFlow", "openai-transcriptions", "https://api.siliconflow.cn/v1", "FunAudioLLM/SenseVoiceSmall"]],
    };
    let open = null;        // { capability, id | null, node }
    let keys = { available: false, names: [] };
    vault?.list().then(reply => { if (reply?.ok) keys = reply.value; }).catch(() => {});
    const hostOf = url => { try { return new URL(url).host; } catch { return ""; } };

    function form(capability, data, owner, item) {
        const chat = capability === "chat";
        const api = owner.backend(capability);
        const f = {};
        const input = (name, props = {}) => (f[name] = el("input", { value: "", ...props }));
        const field = (label, control, wide) => el("label", { class: "field" + (wide ? " wide" : "") }, label, control);
        f.preset = el("select", {}, el("option", { value: "" }, "選ぶと下の欄を埋めます"), ...(PRESETS[capability] || []).map(([label], i) => el("option", { value: String(i) }, label)));
        f.format = el("select", {}, ...(data.customFormats?.[capability] || []).map(x => el("option", { value: x.id }, x.label)));
        if (item) f.format.value = item.apiFormat;
        const listId = `custom-models-${capability}`;
        const list = el("datalist", { id: listId });
        const message = el("p", { class: "form-message", role: "status" });
        const say = (text, tone = "") => { message.textContent = text; message.dataset.tone = tone; };
        const node = el("form", { class: "custom-form", autocomplete: "off" },
            el("h3", { text: item ? "モデルを編集" : "モデルを追加" }),
            el("div", { class: "form-grid" },
                item ? null : field("サービス", f.preset, true),
                field("API 形式", f.format, true),
                field("URL", input("endpoint", { maxlength: "2000", value: item?.endpoint ?? "", placeholder: "例：https://api.example.com/v1" }), true),
                keys.available ? field("API キー", input("key", { type: "password", maxlength: "4096", autocomplete: "off",
                    placeholder: item?.credentialRef ? (item.credentialPresent ? "設定済み（変えるときだけ入力）" : "API キーを入力") : "ローカルモデルなら空欄" }), true) : null,
                field("モデル名", input("model", { maxlength: "120", list: listId, value: item?.model ?? "" })),
                field("表示名（任意）", input("name", { maxlength: "60", value: item && item.name !== item.model ? item.name : "" })),
                capability === "tts" ? field("声の名前（空欄で alloy）", input("voice", { maxlength: "80", value: item?.voice ?? "" })) : null),
            list,
            el("details", { class: "plain-details" }, el("summary", {}, "詳細"), el("div", { class: "form-grid" },
                field("キーの参照名（環境変数名）", input("ref", { maxlength: "100", value: item?.credentialRef ?? "", placeholder: "自動" })),
                field("タイムアウト（秒）", input("timeout", { type: "number", min: "1", max: chat ? "120" : "28", value: String(item?.timeoutSeconds ?? (chat ? 60 : 25)) })),
                chat ? field("オプション（JSON）", input("extra", { maxlength: "400", placeholder: '{"temperature": 0.8, "thinking": {"type": "disabled"}}',
                    value: item?.extra_body && Object.keys(item.extra_body).length ? JSON.stringify(item.extra_body) : "" }), true) : null)),
            el("div", { class: "row" },
                el("button", { type: "submit", class: "small" }, "保存して使う"),
                el("button", { type: "button", class: "ghost small", dataset: { act: "test" } }, "テスト"),
                el("button", { type: "button", class: "ghost small", dataset: { act: "discover" } }, "モデル一覧を取得"),
                el("button", { type: "button", class: "ghost small", dataset: { act: "cancel" } }, "キャンセル")),
            message);
        f.preset.addEventListener("change", () => {
            const preset = PRESETS[capability][Number(f.preset.value)];
            if (f.preset.value === "" || !preset) return;
            [, f.format.value, f.endpoint.value, f.model.value] = preset;
        });
        // A typed key is stored under its service's name before it is used, for a test as well.
        async function payload() {
            const endpoint = f.endpoint.value.trim();
            let credentialRef = f.ref.value.trim() || null;
            const key = f.key?.value.trim();
            if (key) {
                credentialRef = "KEI_KEY_" + (hostOf(endpoint) || "MODEL").toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 60).replace(/^_+|_+$/g, "");
                const saved = await vault.set(credentialRef, key).catch(() => null);
                if (!saved?.ok) throw new Error(errorText(saved?.error?.code));
                keys = saved.value;
                f.key.value = "";
                f.key.placeholder = "設定済み（変えるときだけ入力）";
                f.ref.value = credentialRef;
            }
            let extra = {};
            if (f.extra?.value.trim()) {
                try { extra = JSON.parse(f.extra.value); } catch { throw new Error("オプションは JSON で入力してください。"); }
            }
            const timeoutSeconds = Number.parseInt(f.timeout.value, 10);
            return { capability, apiFormat: f.format.value, endpoint, model: f.model.value.trim(), credentialRef,
                timeoutSeconds: Number.isFinite(timeoutSeconds) ? timeoutSeconds : 25, ...(chat ? { extra_body: extra } : {}), ...(f.voice ? { voice: f.voice.value.trim() } : {}) };
        }
        let busy = false;
        async function run(label, work) {
            if (busy) return;
            busy = true;
            const buttons = node.querySelectorAll("button");
            for (const b of buttons) b.disabled = true;
            say(label);
            try { await work(); } catch (error) { say(error.message, "bad"); }
            busy = false;
            for (const b of buttons) b.disabled = false;
        }
        const call = async promise => {
            const reply = await promise.catch(() => null);
            if (!reply?.ok) throw new Error(errorText(reply?.error?.code));
            return reply.value;
        };
        node.querySelector('[data-act="cancel"]').addEventListener("click", () => { open = null; owner.render(); });
        node.querySelector('[data-act="discover"]').addEventListener("click", () => run("モデル一覧を取得しています…", async () => {
            const body = await payload();
            delete body.model;
            const { models } = await call(api.discoverCustom(body));
            list.replaceChildren(...models.map(id => el("option", { value: id })));
            say(models.length ? `${models.length} 件見つかりました。モデル名の欄で選べます。` : "モデルが見つかりませんでした。", "ok");
        }));
        node.querySelector('[data-act="test"]').addEventListener("click", () => run("確認しています…", async () => {
            const result = await call(api.testCustom(await payload()));
            const time = `${Math.round(result.latencyMs)} ms`;
            if (result.ok) say(capability === "embedding" ? `使えます（${result.detail} 次元 · ${time}）` : `使えます（${time}）`, "ok");
            else say(capability === "vision" ? "応答はありましたが、画像の内容を認識できませんでした。画像に対応したモデルか確認してください。" : "応答はありましたが、内容が正しくありません。", "bad");
        }));
        node.addEventListener("submit", event => {
            event.preventDefault();
            void run("保存しています…", async () => {
                const body = await payload();
                body.name = f.name.value.trim() || body.model;
                if (item) body.id = item.id;
                const saved = await call(api.saveCustom(body));
                open = null;
                owner.changed(capability, saved.models);
                await owner.use(capability, saved.id, body.name);
            });
        });
        return node;
    }

    async function remove(item, button, owner, data) {
        if (button.dataset.confirm === undefined) {
            button.dataset.confirm = "";
            button.textContent = "本当に削除";
            setTimeout(() => { if (button.isConnected) { delete button.dataset.confirm; button.textContent = "削除"; } }, 4000);
            return;
        }
        const reply = await owner.backend(item.capability).deleteCustom(item.id).catch(() => null);
        if (!reply?.ok) return toast(errorText(reply?.error?.code));
        owner.changed(item.capability, reply.value);
        toast(`${item.name} を削除しました`);
    }

    window.KeiCustomModels = {
        editing: () => Boolean(open?.node?.isConnected),
        section(capability, data, owner) {
            if (!data.customFormats?.[capability]?.length) return null;
            const items = (data.custom || []).filter(item => item.capability === capability);
            const box = el("div", { class: "custom-models" });
            for (const item of items) box.append(el("div", { class: "custom-row", dataset: { customId: item.id } },
                el("div", { class: "custom-text" }, el("strong", { text: item.name }), el("small", { text: `${hostOf(item.endpoint)}${item.name === item.model ? "" : ` · ${item.model}`}` })),
                item.credentialRef && !item.credentialPresent ? el("span", { class: "badge warn", text: "キー未設定" }) : null,
                el("button", { type: "button", class: "ghost small", onclick: () => { open = { capability, id: item.id }; owner.render(); } }, "編集"),
                el("button", { type: "button", class: "danger small", onclick: event => remove(item, event.currentTarget, owner, data) }, "削除")));
            if (open?.capability === capability) {
                // Re-renders of other cards keep the form and everything typed in it.
                open.node ??= form(capability, data, owner, items.find(item => item.id === open.id) ?? null);
                box.append(open.node);
            } else box.append(el("button", { type: "button", class: "ghost small add-custom", onclick: () => { open = { capability, id: null }; owner.render(); } }, "＋ モデルを追加"));
            return box;
        },
    };
})();
