// Kei Studio's command line (docs/sdk/STUDIO-CORE.md). It talks to the core that has the project open (Kei Studio
// running), or opens the project itself for the one command. Everything goes through the same Command Bus as Studio's
// screens: what the CLI does shows in Studio and Kei, and a person approves what it may not do alone.
//
//   node scripts/kei-studio.mjs info
//   node scripts/kei-studio.mjs list [work|look|fit|project]
//   node scripts/kei-studio.mjs get <kind> <id>
//   node scripts/kei-studio.mjs history [count]
//   node scripts/kei-studio.mjs apply <file.json|-> [--dry-run]     { "label": "…", "commands": [{ "type", "args" }] }
//   node scripts/kei-studio.mjs undo | redo                          (only what this CLI name did)
//   node scripts/kei-studio.mjs proposals                            (what waits for a person; approved in Kei Studio)
//   node scripts/kei-studio.mjs serve                                (keeps the project open until Ctrl+C)
//   node scripts/kei-studio.mjs validate [work] | room <work> | reconcile | character <ref>
//   node scripts/kei-studio.mjs build <work…> [--title T] [--license L] | builds | install <id> <version> | rollback <id>
//   node scripts/kei-studio.mjs clip-export <clip> | workflows | workflow <id> | workflow-start "<goal>" [--template T]
// install and rollback (and other changes to Kei or deletions) wait for approval in Kei Studio.
// Options: --project <folder> (default data/studio/project), --name <who> (the CLI's name in the history, default "cli").
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { connect, local } = require(path.join(root, "app/src/core/rpc.js"));
const { readLock, alive } = require(path.join(root, "app/src/core/project.js"));
const { start } = require(path.join(root, "app/src/core/server.js"));

const argv = process.argv.slice(2);
const option = name => { const i = argv.indexOf(`--${name}`); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const flag = name => { const i = argv.indexOf(`--${name}`); if (i < 0) return false; argv.splice(i, 1); return true; };
const profile = path.resolve(process.env.KEI_PROFILE_DIR || path.join(root, "data"));
const project = path.resolve(option("project") || process.env.KEI_STUDIO_PROJECT || path.join(profile, "studio", "project"));
const name = (option("name") || "cli").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 40) || "cli";
const dryRun = flag("dry-run");
const titleOpt = option("title"), licenseOpt = option("license"), templateOpt = option("template");
const [command = "help", ...rest] = argv;
const out = value => process.stdout.write(JSON.stringify(value, null, 2) + "\n");

const HELP = `Kei Studio CLI — node scripts/kei-studio.mjs <command> [--project <folder>] [--name <who>]
  info | list [kind] | get <kind> <id> | history [n] | apply <file|-> [--dry-run]
  undo | redo | proposals | serve
  validate [work] | room <work> | reconcile | character <ref>
  build <work…> [--title T] [--license L] | builds | install <id> <version> | rollback <id>
  clip-export <clip> | workflows | workflow <id> | workflow-start "<goal>" [--template T]
  Deleting, writing a room file or changing what a person set waits for approval in Kei Studio (not here).`;

async function open() {
    const held = readLock(project);
    if (held && alive(held.pid)) return { client: await connect(held.pipe, held.token, { role: "cli", name }), stop: () => {} };
    const builtins = (() => { const b = path.join(root, "app/assets/content"); try { return fs.readdirSync(b, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(b, d.name)); } catch { return []; } })();
    // Nobody has it open: this process opens it (a socket only for serve, so Studio and others can join).
    const started = await start({ project, keiUser: path.join(profile, "content", "user"), content: path.join(profile, "content"), workshop: path.join(profile, "studio"), builtins }, { listen: command === "serve" });
    if (started.owner) return { client: await connect(started.owner.pipe, started.owner.token, { role: "cli", name }), stop: () => {} };
    return { client: local(started.core, { role: "cli", name }), stop: started.stop };
}

async function main() {
    if (command === "help" || command === "--help") { process.stdout.write(HELP + "\n"); return; }
    const { client, stop } = await open();
    try {
        const call = (method, params) => client.call(method, params);
        switch (command) {
            case "info": out(await call("project.info")); break;
            case "list": out(await call("entity.list", { kind: rest[0] })); break;
            case "get": out(await call("entity.get", { kind: rest[0], id: rest[1] })); break;
            case "history": out(await call("history.list", { limit: Number(rest[0]) || 20 })); break;
            case "apply": {
                const text = !rest[0] || rest[0] === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(rest[0], "utf8");
                const body = JSON.parse(text);
                out(await call("command.apply", Array.isArray(body) ? { commands: body, dryRun } : { ...body, dryRun }));
                break;
            }
            case "undo": out(await call("history.undo")); break;
            case "redo": out(await call("history.redo")); break;
            case "proposals": out(await call("proposal.list")); break;
            case "validate": out(await call("validate", { work: rest[0] })); break;
            case "room": out(await call("room.describe", { work: rest[0] })); break;
            case "reconcile": out(await call("reconcile.report")); break;
            case "character": out(await call("character.describe", { ref: rest[0] })); break;
            case "build": out(await call("package.build", { works: rest, title: titleOpt, license: licenseOpt })); break;
            case "builds": out(await call("package.list")); break;
            case "install": out(await call("package.install", { id: rest[0], version: rest[1] })); break;
            case "rollback": out(await call("package.rollback", { id: rest[0] })); break;
            case "clip-export": out(await call("clip.export", { id: rest[0] })); break;
            case "workflows": out({ workflows: await call("workflow.list"), templates: await call("workflow.templates") }); break;
            case "workflow": out(await call("workflow.get", { run: rest[0] })); break;
            case "workflow-start": out(await call("workflow.start", { goal: rest.join(" "), template: templateOpt })); break;
            case "serve": {
                out({ serving: project });
                await new Promise(resolve => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
                break;
            }
            default: process.stderr.write(HELP + "\n"); process.exitCode = 2;
        }
    } finally { client.close(); stop(); }
}

main().catch(error => { process.stderr.write(`${error.code ?? "error"}: ${error.detail ?? error.message}\n`); process.exitCode = 1; });
