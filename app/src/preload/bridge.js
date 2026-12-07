"use strict";
// Privileged bridge for Kei's own windows only. Plugin frames never get a preload
// (nodeIntegrationInSubFrames is off), so nothing here is reachable from a plugin page.

const { contextBridge, ipcRenderer } = require("electron");

const kind = (process.argv.find(arg => arg.startsWith("--kei-window=")) || "").split("=")[1];

function subscribe(channel, callback) {
    const listener = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
}

const common = {
    windowKind: kind,
    uiLocale: {
        get: () => ipcRenderer.invoke("kei:ui-locale:get"),
        set: locale => ipcRenderer.invoke("kei:ui-locale:set", locale),
        onChanged: callback => subscribe("kei:ui-locale:changed", callback),
    },
    status: () => ipcRenderer.invoke("kei:status"),
    onStatus: callback => subscribe("kei:host:status", callback),
    entries: () => ipcRenderer.invoke("kei:entries"),
    onEntriesChanged: callback => subscribe("kei:entries:changed", callback),
    // Round 08: capture status for both windows; a frame's request is relayed by tag only.
    capture: {
        status: () => ipcRenderer.invoke("kei:capture:status"),
        request: (tag, enabled) => ipcRenderer.invoke("kei:capture:request", tag, enabled),
        onStatus: callback => subscribe("kei:capture:status", callback),
    },
    avatars: {
        list: () => ipcRenderer.invoke("kei:avatars:list"),
        import: () => ipcRenderer.invoke("kei:avatars:import"),
        select: id => ipcRenderer.invoke("kei:avatars:select", id),
        remove: id => ipcRenderer.invoke("kei:avatars:remove", id),
        read: id => ipcRenderer.invoke("kei:avatars:read", id),
        onChanged: callback => subscribe("kei:avatars:changed", callback),
    },
    content: {
        list: () => ipcRenderer.invoke("kei:content:list"),
        import: () => ipcRenderer.invoke("kei:content:import"),
        link: () => ipcRenderer.invoke("kei:content:link"),
        importZip: () => ipcRenderer.invoke("kei:content:import-zip"),
        exportPackage: id => ipcRenderer.invoke("kei:content:export-package", id),
        exportBundle: (work, ids) => ipcRenderer.invoke("kei:content:export-bundle", work, ids),
        openBundle: () => ipcRenderer.invoke("kei:content:open-bundle"),
        remove: id => ipcRenderer.invoke("kei:content:remove", id),
        rollback: id => ipcRenderer.invoke("kei:content:rollback", id),
        read: (id, file) => ipcRenderer.invoke("kei:content:read", id, file),
        onChanged: callback => subscribe("kei:content:changed", callback),
        // The user's own works, looks and fits, shared with Kei Studio (docs/sdk/STUDIO.md).
        user: {
            get: name => ipcRenderer.invoke("kei:user:get", name),
            set: (name, value, version) => ipcRenderer.invoke("kei:user:set", name, value, version),
            onChanged: callback => subscribe("kei:user:changed", callback),
        },
    },
    mcpConfirm: (tag, request) => ipcRenderer.invoke("kei:mcp:plugin-confirm", tag, request), // Round 08
    pages: {
        open: (pluginId, entryId) => ipcRenderer.invoke("kei:page:open", pluginId, entryId),
        call: (tag, message) => ipcRenderer.invoke("kei:page:call", tag, message),
        companion: (tag, kind, data) => ipcRenderer.invoke("kei:page:companion", tag, kind, data),
        stageAllowed: tag => ipcRenderer.invoke("kei:page:stage-allowed", tag),
        renderAllowed: tag => ipcRenderer.invoke("kei:page:render-allowed", tag),
        close: (tag, reason) => ipcRenderer.invoke("kei:page:close", tag, reason),
        onEvent: callback => subscribe("kei:page:event", callback),
        onClosed: callback => subscribe("kei:page:closed", callback),
    },
};

if (kind === "desktop") {
    contextBridge.exposeInMainWorld("kei", {
        ...common,
        openAdmin: section => ipcRenderer.invoke("kei:admin:open", section),
        onDisplaySettings: callback => subscribe("kei:display-settings:show", callback),
        characterAssets: { read: id => ipcRenderer.invoke("kei:character:asset", id) },
        studio: { open: tool => ipcRenderer.invoke("kei:studio:open", tool) },
        manualVoice: {
            status: () => ipcRenderer.invoke("kei:manual-voice:status"),
            onEvent: callback => subscribe("kei:manual-voice:event", callback),
        },
        executors: { // read-only list
            list: () => ipcRenderer.invoke("kei:executors:list"),
            onChanged: callback => subscribe("kei:agents:changed", callback),
        },
        legacyAquaSelected: () => ipcRenderer.invoke("kei:legacy:aqua-selected"),
        models: { invoke: (capability, input, localVoiceOnly) => ipcRenderer.invoke("kei:models:invoke", capability, input, localVoiceOnly === true) },
        personas: {
            state: () => ipcRenderer.invoke("kei:personas:state"),
            setCapabilities: capabilities => ipcRenderer.invoke("kei:personas:capabilities", capabilities),
            onChanged: callback => subscribe("kei:persona:changed", callback),
        },
        window: action => ipcRenderer.invoke("kei:window", action),
        // 作業: background executor sessions (list, start, answer, cancel, dismiss finished).
        sessions: {
            list: () => ipcRenderer.invoke("kei:sessions:list"),
            submit: (executorId, input, options) => ipcRenderer.invoke("kei:sessions:submit", executorId, input, options),
            cancel: taskId => ipcRenderer.invoke("kei:sessions:cancel", taskId),
            answer: (taskId, inputId, value) => ipcRenderer.invoke("kei:sessions:answer", taskId, inputId, value),
            dismiss: taskId => ipcRenderer.invoke("kei:sessions:dismiss", taskId),
            onChanged: callback => subscribe("kei:sessions:changed", callback),
            onNotice: callback => subscribe("kei:sessions:notice", callback),
        },
        // Toolbar focus chip: snapshot + the timer's own controls, driven by main.
        focus: {
            status: () => ipcRenderer.invoke("kei:focus:status"),
            control: (action, args) => ipcRenderer.invoke("kei:focus:control", action, args),
            onState: callback => subscribe("kei:focus:state", callback),
            onNotice: callback => subscribe("kei:focus:notice", callback),
        },
        compact: {
            status: () => ipcRenderer.invoke("kei:compact:status"),
            set: (enabled, rect) => ipcRenderer.invoke("kei:compact:set", enabled, rect),
            hit: interactive => ipcRenderer.send("kei:compact:hit", interactive),
            move: (x, y) => ipcRenderer.send("kei:compact:move", x, y),
            geometry: (rect, scale) => ipcRenderer.send("kei:compact:geometry", rect, scale),
            settle: () => ipcRenderer.send("kei:compact:settle"),
            onChanged: callback => subscribe("kei:compact:changed", callback),
            onToggleRequested: callback => subscribe("kei:compact:toggle-requested", callback),
            onProbe: callback => subscribe("kei:compact:probe", callback),
        },
        presentation: {
            status: () => ipcRenderer.invoke("kei:presentation:status"),
            ready: () => ipcRenderer.invoke("kei:presentation:ready"),
            choose: slot => ipcRenderer.invoke("kei:presentation:choose", slot),
            remove: slot => ipcRenderer.invoke("kei:presentation:remove", slot),
            mute: value => ipcRenderer.invoke("kei:presentation:mute", value),
            asset: slot => ipcRenderer.invoke("kei:presentation:asset", slot),
            complete: () => ipcRenderer.invoke("kei:presentation:complete"),
            onClosing: callback => subscribe("kei:presentation:closing", callback),
        },
        proactive: {
            setEnabled: enabled => ipcRenderer.invoke("kei:proactive:set", enabled),
            request: () => ipcRenderer.invoke("kei:proactive:request"),
        },
        captureToggle: () => ipcRenderer.invoke("kei:capture:toggle"), // Round 08
        // Round 09: chat on the trusted active conversation; reading selection relay.
        chat: {
            state: () => ipcRenderer.invoke("kei:chat:state"),
            history: () => ipcRenderer.invoke("kei:chat:history"),
            send: (question, readAloud) => ipcRenderer.invoke("kei:chat:send", question,
                document.getElementById("composer")?.dataset.manualVoiceTicket, readAloud === true),
            resend: requestId => ipcRenderer.invoke("kei:chat:resend", requestId),
            retry: turnId => ipcRenderer.invoke("kei:chat:retry", turnId),
            cancel: turnId => ipcRenderer.invoke("kei:chat:cancel", turnId),
            newConversation: () => ipcRenderer.invoke("kei:chat:new"),
            activate: id => ipcRenderer.invoke("kei:chat:activate", id),
            task: {
                state: turnId => ipcRenderer.invoke("kei:chat:task:state", turnId),
                accept: (turnId, agentId) => ipcRenderer.invoke("kei:chat:task:accept", turnId, agentId),
                decline: turnId => ipcRenderer.invoke("kei:chat:task:decline", turnId),
                onChanged: callback => subscribe("kei:chat:task", callback),
            },
            visual: (kind, turnId) => ipcRenderer.invoke("kei:chat:visual", kind, turnId),
            configState: () => ipcRenderer.invoke("kei:chat:config:get"),
            onConfigChanged: callback => subscribe("kei:chat:config-changed", callback),
            onTurn: callback => subscribe("kei:chat:turn", callback),
            onSwitched: callback => subscribe("kei:chat:switched", callback),
        },
        reading: {
            forward: (tag, selection) => ipcRenderer.invoke("kei:reading:forward", tag, selection),
            readExternal: () => ipcRenderer.invoke("kei:reading:read-external"),
            onSelected: callback => subscribe("kei:reading:selected", callback),
        },
    });
} else if (kind === "admin") {
    contextBridge.exposeInMainWorld("kei", {
        ...common,
        onFocusSection: callback => subscribe("kei:admin:focus", callback),
        openDisplaySettings: () => ipcRenderer.invoke("kei:display-settings:open"),
        chatConfig: {
            get: () => ipcRenderer.invoke("kei:chat:config:get"),
            save: payload => ipcRenderer.invoke("kei:chat:config:save", payload),
            test: payload => ipcRenderer.invoke("kei:chat:config:test", payload),
            saveProfile: payload => ipcRenderer.invoke("kei:chat:profile:save", payload),
            activateProfile: id => ipcRenderer.invoke("kei:chat:profile:activate", id),
            deleteProfile: id => ipcRenderer.invoke("kei:chat:profile:delete", id),
            discover: payload => ipcRenderer.invoke("kei:chat:models:discover", payload),
            setPreferences: payload => ipcRenderer.invoke("kei:chat:preferences", payload),
            onChanged: callback => subscribe("kei:chat:config-changed", callback),
        },
        credentials: { // names only; values go one way
            list: () => ipcRenderer.invoke("kei:credentials:list"),
            set: (name, value) => ipcRenderer.invoke("kei:credentials:set", name, value),
            remove: name => ipcRenderer.invoke("kei:credentials:remove", name),
        },
        agents: {
            get: () => ipcRenderer.invoke("kei:agents:get"),
            save: config => ipcRenderer.invoke("kei:agents:save", config),
            pick: what => ipcRenderer.invoke("kei:agents:pick", what),
            onChanged: callback => subscribe("kei:agents:changed", callback),
        },
        models: {
            list: () => ipcRenderer.invoke("kei:models:list"),
            saveCustom: payload => ipcRenderer.invoke("kei:models:custom:save", payload),
            deleteCustom: id => ipcRenderer.invoke("kei:models:custom:delete", id),
            discoverCustom: payload => ipcRenderer.invoke("kei:models:custom:discover", payload),
            testCustom: payload => ipcRenderer.invoke("kei:models:custom:test", payload),
            select: (capability, selection) => ipcRenderer.invoke("kei:models:select", capability, selection),
        },
        personas: {
            state: () => ipcRenderer.invoke("kei:personas:state"),
            create: payload => ipcRenderer.invoke("kei:personas:create", payload),
            update: (id, payload) => ipcRenderer.invoke("kei:personas:update", id, payload),
            restore: id => ipcRenderer.invoke("kei:personas:restore", id),
            remove: id => ipcRenderer.invoke("kei:personas:delete", id),
            setPairing: payload => ipcRenderer.invoke("kei:personas:pairing", payload),
            preview: payload => ipcRenderer.invoke("kei:personas:preview", payload),
            onChanged: callback => subscribe("kei:persona:changed", callback),
        },
        // Round 07: executor and MCP controls (admin window only; main re-validates).
        executors: {
            list: () => ipcRenderer.invoke("kei:executors:list"),
            recent: () => ipcRenderer.invoke("kei:tasks:recent"),
            events: taskId => ipcRenderer.invoke("kei:tasks:events", taskId),
            submit: (executorId, input, options) => ipcRenderer.invoke("kei:tasks:submit", executorId, input, options),
            cancel: taskId => ipcRenderer.invoke("kei:tasks:cancel", taskId),
            answer: (taskId, inputId, value) => ipcRenderer.invoke("kei:tasks:input", taskId, inputId, value),
            onEvent: callback => subscribe("kei:tasks:event", callback),
            onUpdate: callback => subscribe("kei:tasks:update", callback),
        },
        mcp: {
            list: () => ipcRenderer.invoke("kei:mcp:list"),
            save: (id, definition) => ipcRenderer.invoke("kei:mcp:save", id, definition),
            setEnabled: (id, enabled) => ipcRenderer.invoke("kei:mcp:enabled", id, enabled),
            remove: id => ipcRenderer.invoke("kei:mcp:delete", id),
            tools: (id, mode) => ipcRenderer.invoke("kei:mcp:tools", id, mode),
            call: (serverId, toolName, args) => ipcRenderer.invoke("kei:mcp:call", serverId, toolName, args),
            cancel: requestId => ipcRenderer.invoke("kei:mcp:cancel", requestId),
        },
        plugins: {
            list: () => ipcRenderer.invoke("kei:plugins:list"),
            detail: id => ipcRenderer.invoke("kei:plugins:detail", id),
            install: () => ipcRenderer.invoke("kei:plugins:install"),
            enable: (id, grants) => ipcRenderer.invoke("kei:plugins:enable", id, grants),
            disable: id => ipcRenderer.invoke("kei:plugins:disable", id),
            reload: id => ipcRenderer.invoke("kei:plugins:reload", id),
            uninstall: (id, options) => ipcRenderer.invoke("kei:plugins:uninstall", id, options),
            onChanged: callback => subscribe("kei:plugins:changed", callback),
        },
    });
}
