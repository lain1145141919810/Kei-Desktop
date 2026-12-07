"use strict";
// Admin: 会話の設定 (reply language, how motions are decided), and the chat models in the shape of
// the other model cards, so admin-models.js and admin-custom-models.js treat them alike.
(function () {
    const api = window.kei?.chatConfig;
    const $ = id => document.getElementById(id);
    if (!api || !$("reply-language")) return;
    const { errorText } = window.KeiPluginFrames;
    const { toast, segmented } = window.KeiAdminUi;
    const LANGUAGES = [["ja", "日本語"], ["auto", "相手に合わせる"], ["zh", "中文"], ["en", "English"]];
    const MOTIONS = [["compose", "AI が自分で作る"], ["library", "用意された動作から選ぶ"]];
    let config = null;

    function render() {
        if (!config) return;
        const save = (key, done) => async value => {
            const reply = await api.setPreferences({ [key]: value }).catch(() => null);
            if (reply?.ok) config = reply.value;
            render();
            toast(reply?.ok ? done : errorText(reply?.error?.code));
        };
        $("reply-language").replaceChildren(segmented("返答の言語", LANGUAGES, config.replyLanguage, save("replyLanguage", "返答の言語を保存しました")));
        $("motion-mode").replaceChildren(segmented("動きの決め方", MOTIONS, config.motionMode, save("motionMode", "動きの決め方を保存しました")));
    }

    const USER = "user.models";
    // The registry view of the chat models.
    function view(data) {
        if (!config) return data;
        const active = config.profiles.find(p => p.active);
        return {
            ...data,
            capabilities: ["chat", ...(data.capabilities || [])],
            providers: [{ pluginId: USER, name: "追加したモデル", capability: "chat", models: config.profiles.map(p => p.id), requiresCredential: false, enabled: true, custom: true }, ...(data.providers || [])],
            selections: { ...(config.configured && active ? { chat: { pluginId: USER, model: active.id, credentialRef: null, state: config.state } } : {}), ...(data.selections || {}) },
            custom: [...config.profiles.map(p => ({ ...p, capability: "chat", apiFormat: p.apiFormat ?? "openai-chat" })), ...(data.custom || [])],
            customFormats: { chat: config.apiFormats, ...(data.customFormats || {}) },
        };
    }
    const took = reply => { if (reply?.ok) { config = reply.value.config ?? reply.value; render(); } return reply; };
    const strip = ({ capability, ...body }) => body;
    window.KeiChatModels = {
        view,
        async refresh() { took(await api.get().catch(() => null)); },
        // Same calls as window.kei.models offers for the other capabilities.
        select: async (_capability, choice) => took(await (choice.pluginId ? api.activateProfile(choice.model) : api.save({ clear: true }))),
        async saveCustom(body) {
            const reply = took(await api.saveProfile(strip(body)));
            return reply?.ok ? { ok: true, value: { id: reply.value.profileId } } : reply;
        },
        deleteCustom: async id => took(await api.deleteProfile(id)),
        discoverCustom: body => api.discover(strip(body)),
        async testCustom(body) {
            const reply = await api.test(strip(body));
            return reply?.ok && !reply.value.ok ? { ok: false, error: { code: reply.value.code } } : reply;
        },
    };
})();
