"use strict";
// Kei Studio's bridge: the same content API Kei Desktop's stage uses (so stage/content.js runs unchanged), plus a few
// Studio calls. No AI host, no plugins, no keys.
const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
    const listener = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("kei", {
    // The renderer test bench (Kei Render): the same calls Kei's pages make, answered by Studio for one local page.
    entries: () => ipcRenderer.invoke("kei:entries"),
    onEntriesChanged: callback => subscribe("kei:entries:changed", callback),
    pages: {
        open: (pluginId, entryId) => ipcRenderer.invoke("kei:page:open", pluginId, entryId),
        close: tag => ipcRenderer.invoke("kei:page:close", tag),
        call: (tag, message) => ipcRenderer.invoke("kei:page:call", tag, message),
        renderAllowed: tag => ipcRenderer.invoke("kei:page:render-allowed", tag),
        onEvent: () => () => {},
        onClosed: () => () => {},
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
        user: {
            get: name => ipcRenderer.invoke("kei:user:get", name),
            // version: the one this window last had (from get or onChanged), so only its own changes are applied.
            set: (name, value, version) => ipcRenderer.invoke("kei:user:set", name, value, version),
            onChanged: callback => subscribe("kei:user:changed", callback),
        },
    },
    characterAssets: { read: id => ipcRenderer.invoke("kei:character:asset", id) },
    studio: {
        open: tool => ipcRenderer.invoke("kei:studio:open", tool),
        locale: {
            get: () => ipcRenderer.invoke("kei:studio:locale-get"),
            set: locale => ipcRenderer.invoke("kei:studio:locale-set", locale),
            onChanged: callback => subscribe("kei:studio:locale-changed", callback),
        },
        history: {
            state: () => ipcRenderer.invoke("kei:studio:history"),
            undo: () => ipcRenderer.invoke("kei:studio:undo"),
            // Takes back the last step of an agent or a command (actor "agent:…" / "cli:…").
            undoOf: actor => ipcRenderer.invoke("kei:studio:undo", actor),
            onActivity: callback => subscribe("kei:studio:activity", callback),
            redo: () => ipcRenderer.invoke("kei:studio:redo"),
            onChanged: callback => subscribe("kei:studio:history", callback),
        },
        proposals: {
            list: () => ipcRenderer.invoke("kei:studio:proposals"),
            decide: (id, approve) => ipcRenderer.invoke("kei:studio:proposal", id, Boolean(approve)),
            onChanged: callback => subscribe("kei:studio:proposals", callback),
        },
        samples: () => ipcRenderer.invoke("kei:studio:samples"),
        addSample: folder => ipcRenderer.invoke("kei:studio:add-sample", folder),
        kei: () => ipcRenderer.invoke("kei:studio:kei"),
        startKei: () => ipcRenderer.invoke("kei:studio:start-kei"),
        help: topic => ipcRenderer.invoke("kei:studio:help", topic),
        workshop: () => ipcRenderer.invoke("kei:studio:workshop"),
        importPart: kind => ipcRenderer.invoke("kei:studio:import-part", kind),
        pickPart: kind => ipcRenderer.invoke("kei:studio:pick-part", kind),
        keepPart: (token, title) => ipcRenderer.invoke("kei:studio:keep-part", token, title),
        dropPart: token => ipcRenderer.invoke("kei:studio:drop-part", token),
        roomMake: (spec, scene) => ipcRenderer.invoke("kei:studio:room-make", spec, scene ?? null),
        updatePart: (id, patch) => ipcRenderer.invoke("kei:studio:update-part", id, patch),
        removePart: id => ipcRenderer.invoke("kei:studio:remove-part", id),
        describeWorkshop: patch => ipcRenderer.invoke("kei:studio:describe-workshop", patch),
        openFolder: () => ipcRenderer.invoke("kei:studio:open-folder"),
        editPlaces: (scene, edits) => ipcRenderer.invoke("kei:studio:edit-places", scene, edits),
        copyScene: scene => ipcRenderer.invoke("kei:studio:copy-scene", scene),
        // The unseen drawing window (capture.html) hands its pictures back.
        // Clips made in Kei Model (kept by the core), and a clip written as a motion into one's own parts.
        // Kei Agent: the core's agent and workflow calls (a fixed list), the API key kept by the OS, and their news.
        agent: {
            call: (method, params) => ipcRenderer.invoke("kei:studio:agent", method, params),
            key: (provider, key) => ipcRenderer.invoke("kei:studio:agent-key", provider, key),
            onEvent: callback => subscribe("kei:studio:agent-event", callback),
            onWorkflow: callback => subscribe("kei:studio:workflow", callback),
            // A request handed over from another window (marks): taken once.
            takeAsk: () => ipcRenderer.invoke("kei:studio:agent-take-ask"),
            onAsk: callback => subscribe("kei:studio:agent-ask", callback),
        },
        // Marks: pins with a comment on a part (Model, Scene, Render), and asking Kei Agent to see to them.
        marks: {
            call: (method, params) => ipcRenderer.invoke("kei:studio:marks", method, params),
            ask: ids => ipcRenderer.invoke("kei:studio:marks-ask", ids),
        },
        clips: () => ipcRenderer.invoke("kei:studio:clips"),
        blenderOpen: ref => ipcRenderer.invoke("kei:studio:blender-open", ref),
        clipSave: (id, clip) => ipcRenderer.invoke("kei:studio:clip-save", id, clip),
        clipExport: (id, loop) => ipcRenderer.invoke("kei:studio:clip-export", id, loop),
        captureDone: result => ipcRenderer.invoke("kei:studio:capture-done", result),
        package: {
            build: spec => ipcRenderer.invoke("kei:studio:package-build", spec),
            install: (id, version) => ipcRenderer.invoke("kei:studio:package-install", id, version),
            save: (id, version) => ipcRenderer.invoke("kei:studio:package-save", id, version),
        },
        bench: { pick: () => ipcRenderer.invoke("kei:studio:bench-pick"), clear: () => ipcRenderer.invoke("kei:studio:bench-clear") },
        mocap: {
            status: () => ipcRenderer.invoke("kei:studio:mocap-status"),
            setup: () => ipcRenderer.invoke("kei:studio:mocap-setup"),
            pick: what => ipcRenderer.invoke("kei:studio:mocap-pick", what),
            make: job => ipcRenderer.invoke("kei:studio:mocap-make", job),
            onProgress: callback => subscribe("kei:studio:progress", callback),
        },
    },
});
