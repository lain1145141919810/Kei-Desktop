"use strict";
// Starts Kei Studio's core for one project and serves it on a local socket (docs/sdk/STUDIO-CORE.md).
// - As Studio's utility process (Electron utilityProcess.fork): tells the parent { type: "ready", pipe, token }.
// - From the CLI in the same process: start({ ... }) and use the returned core directly.
// If another live core already has the project, it says so ({ owner }) instead of starting a second one.
const crypto = require("node:crypto");
const path = require("node:path");
const { StudioCore } = require("./core");
const { serve, pipeFor } = require("./rpc");
const { readLock } = require("./project");

// options: { project, keiUser, content, builtins }; listen: false opens the project without a socket (one CLI command).
async function start(options, { listen = true } = {}) {
    const core = new StudioCore(options);
    const pipe = pipeFor(options.project), token = crypto.randomBytes(24).toString("hex");
    const lock = core.project.lock({ pipe, token });
    if (!lock.held) return { owner: lock.owner };
    try {
        await core.open();
        if (!listen) return { core, token, stop: () => core.close() };
        const served = await serve(core, { pipe, token });
        if (served.pipe !== pipe) core.project.updateLock({ pipe: served.pipe });
        const stop = () => { served.server.close(); core.close(); };
        return { core, server: served.server, pipe: served.pipe, token, stop };
    } catch (error) { core.close(); throw error; }
}

function argsOf(argv) {
    const get = name => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
    return { project: get("project"), keiUser: get("kei-user"), content: get("content"), workshop: get("workshop"), builtins: JSON.parse(get("builtins") ?? "[]") };
}

if (require.main === module) {
    const tell = msg => { if (process.parentPort) process.parentPort.postMessage(msg); else if (process.send) process.send(msg); else process.stdout.write(`KEI_STUDIO_CORE ${JSON.stringify(msg)}\n`); };
    const options = argsOf(process.argv);
    start({ ...options, project: path.resolve(options.project) }).then(r => {
        if (r.owner) { tell({ type: "owned", pipe: r.owner.pipe, token: r.owner.token }); process.exit(0); }
        tell({ type: "ready", pipe: r.pipe, token: r.token });
        const quit = () => { r.stop(); process.exit(0); };
        process.on("SIGINT", quit); process.on("SIGTERM", quit);
        process.parentPort?.on?.("message", e => { if (e?.data?.type === "stop") quit(); });
    }, error => { tell({ type: "error", code: error.code || "internal_error", message: String(error.message || error) }); process.exit(1); });
}

module.exports = { start, argsOf, readLock };
