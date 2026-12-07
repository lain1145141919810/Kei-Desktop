"use strict";
// Loads the shell. When it cannot even be loaded, Electron would stay behind without a window and keep the launcher's
// lock; instead the reason is written down and shown, and the process ends.
try { require("./main"); } catch (error) {
    const { app, dialog } = require("electron"), fs = require("node:fs"), path = require("node:path");
    const text = String(error?.stack ?? error).slice(0, 4000);
    try {
        const logs = path.join(process.env.KEI_PROFILE_DIR || app.getPath("userData"), "logs");
        fs.mkdirSync(logs, { recursive: true });
        fs.appendFileSync(path.join(logs, "launch.log"), `${new Date().toISOString()} The shell could not be loaded: ${text}\n`);
    } catch { /* shown below all the same */ }
    try { dialog.showErrorBox("Kei Desktop を起動できませんでした", `${String(error?.message ?? error).slice(0, 300)}\n\n詳しくは data/logs/launch.log を見てください。`); } catch { /* no display */ }
    app.exit(1);
}
