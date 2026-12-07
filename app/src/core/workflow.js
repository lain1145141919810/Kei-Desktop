"use strict";
// Workflows (docs/sdk/STUDIO-AGENT.md): a making of a work in steps, each done by the agent or by the person, checked by
// gates, looked at by the person where it matters, with a checkpoint before each step (so a step can be done again).
// Runs are kept in <project>/.kei/workflows/<id>.json and continue after Kei Studio is closed.
//   step status: waiting → running (agent) | manual (person) → checking → review → done ; failed / redo come back to waiting
const fs = require("node:fs");
const path = require("node:path");

const fail = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });

const STANDARD = {
    id: "standard", title: "作品を一から作る", steps: [
        { id: "model", title: "キャラクターを確かめる", gates: ["validate"], review: false,
          goal: "Check the character the person wants (library_list characters, character_describe — 'kei' is the official one): VRM version, bones, expressions, morphTargets. Say what fits Kei and what is missing. If the goal asks for faces of its own, set them with fit_set (faces, expressions). Change nothing else unless asked." },
        { id: "motion", title: "動きと表情", gates: ["validate"], review: false,
          goal: "See which motions and performances exist (library_list motions/performances, workshop_list). Make what the goal needs: clip_create (bonesDeg, hipsOffset, expressions, exportMotion: true) or mocap_video_to_vrma from a video; then performance_save (anchor, motion, expression, hold, wear)." },
        { id: "room", title: "部屋・照明・カメラ", gates: ["validate"], review: true,
          goal: "Make the work (work_create) in the room the goal asks for — room_make, or blender_run_script writing a .glb into KEI_INBOX_DIR and inbox_import (kind scenes, extra home/camera) — choose the look (look_save when it needs its own) and time of day. Look at it with render_capture (scene and three-quarter)." },
        { id: "items", title: "物の配置と接点", gates: ["validate"], review: true,
          goal: "Arrange the room for the goal (room_describe, layout_set): move furniture, place props (own ones via blender_run_script + inbox_import kind props), keep places reachable, no overlaps. Look at it with render_capture." },
        { id: "bindings", title: "演出と機能のつながり", gates: ["validate"], review: true,
          goal: "Connect Kei's activities to performances and clicks on things to Kei's functions or plugin pages: vocabulary_list, then work_bind (performances, rules, objects, roles, wear). Try a click with play_interaction. Say what each click does." },
        { id: "package", title: "確認とパッケージ", gates: ["validate", "reconcile"], review: true,
          goal: "Check everything (validate, reconcile_report), take final pictures (render_capture front, three-quarter, scene) and make a package (package_build). Install it (package_install) and show it in Kei (work_activate) only if the goal asks; these wait for the person unless the run has full permissions." },
    ] };
const TEMPLATES = { standard: STANDARD };

class Workflows {
    // core: StudioCore; agents: AgentRunner (or null: only manual steps)
    constructor(core, agents) { this.core = core; this.agents = agents; this.dir = path.join(core.project.dir, ".kei", "workflows"); this.listeners = new Set(); }
    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    #emit(run) { for (const fn of this.listeners) try { fn(run); } catch { /* next */ } }
    #file(id) { if (!/^w-[a-z0-9-]{1,40}$/.test(String(id))) throw fail("not_found", id); return path.join(this.dir, `${id}.json`); }
    #save(run) { fs.mkdirSync(this.dir, { recursive: true }); const f = this.#file(run.id); fs.writeFileSync(`${f}.tmp`, JSON.stringify(run, null, 2)); fs.renameSync(`${f}.tmp`, f); this.#emit(run); return run; }
    get(id) { try { return JSON.parse(fs.readFileSync(this.#file(id), "utf8")); } catch { throw fail("not_found", id); } }
    list() {
        let files = []; try { files = fs.readdirSync(this.dir).filter(f => /^w-.*\.json$/.test(f)); } catch { return []; }
        return files.map(f => { try { const r = JSON.parse(fs.readFileSync(path.join(this.dir, f), "utf8")); return { id: r.id, title: r.title, goal: r.goal, at: r.at, status: r.status, current: r.steps.find(s => s.status !== "done" && s.status !== "skipped")?.id ?? null }; } catch { return null; } }).filter(Boolean).sort((a, b) => b.at - a.at);
    }
    // The standard template, and the project's own (entities of kind "wftemplate": shared with the project, by Git or
    // a package): { title, steps: [{ id, title, goal, gates: ["validate", "reconcile"], review }] }.
    #all() {
        const own = {};
        for (const id of this.core.project.list("wftemplate")) {
            const d = this.core.project.get("wftemplate", id).data;
            const steps = (Array.isArray(d?.steps) ? d.steps : []).slice(0, 20).filter(s => /^[a-z][a-z0-9-]{0,31}$/.test(s?.id ?? "") && typeof s.goal === "string")
                .map(s => ({ id: s.id, title: String(s.title ?? s.id).slice(0, 40), goal: s.goal.slice(0, 2000), gates: (Array.isArray(s.gates) ? s.gates : ["validate"]).filter(g => ["validate", "reconcile"].includes(g)), review: s.review !== false }));
            if (steps.length && new Set(steps.map(s => s.id)).size === steps.length) own[id] = { id, title: String(d.title ?? id).slice(0, 60), steps, own: true };
        }
        return { ...TEMPLATES, ...own };
    }
    templates() { return Object.values(this.#all()).map(t => ({ id: t.id, title: t.title, own: Boolean(t.own), steps: t.steps.map(s => ({ id: s.id, title: s.title, review: s.review })) })); }

    start({ template = "standard", goal }) {
        const t = this.#all()[template];
        if (!t) throw fail("not_found", template);
        if (!goal || typeof goal !== "string") throw fail("invalid_request", "goal");
        const run = { id: `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, template, title: t.title, goal: goal.slice(0, 2000), at: Date.now(), status: "active",
            steps: t.steps.map(s => ({ id: s.id, title: s.title, goal: s.goal, gates: s.gates, review: s.review, status: "waiting", notes: [], checkpoint: null, agentRun: null })) };
        return this.#save(run);
    }
    #step(run, stepId) { const s = run.steps.find(x => x.id === stepId); if (!s) throw fail("not_found", stepId); return s; }
    #previous(run, step) { const i = run.steps.indexOf(step); return run.steps.slice(0, i).every(s => s.status === "done" || s.status === "skipped"); }
    #begin(run, step, session) { if (!this.#previous(run, step)) throw fail("step_order", "the steps before are not done"); step.checkpoint = this.core.checkpoint(session, `手順「${step.title}」の前`).id; step.notes = []; }

    // The agent does a step: its goal, the whole goal and what earlier steps said. Gates run when it finishes.
    runStep(session, { run: runId, step: stepId, settings, feedback, permissionMode }) {
        if (!this.agents) throw fail("agent_unavailable");
        const run = this.get(runId), step = this.#step(run, stepId);
        if (!["waiting", "redo"].includes(step.status)) throw fail("step_state", step.status);
        this.#begin(run, step, session);
        step.status = "running";
        const before = run.steps.filter(s => s.status === "done").map(s => `- ${s.title}: ${s.summary ?? "done"}`).join("\n");
        const context = `Workflow "${run.title}". The person's goal: ${run.goal}\nSteps done so far:\n${before || "(none)"}\nThis step: ${step.title}. ${step.goal}${feedback ? `\nThe person asked to redo it: ${feedback}` : ""}`;
        const { run: agentRun } = this.agents.start({ goal: `「${step.title}」をしてください。`, settings, context, permissionMode, budget: { steps: 60, seconds: 1200 } }, (id, event) => {
            // The conversation shows a step's work too (and its questions, to answer there).
            this.core?.emitAgentEvent?.(id, event);
            if (event.type === "done" || event.type === "error") void this.#finish(runId, stepId, event).catch(() => {});
        });
        step.agentRun = agentRun;
        this.#save(run);
        return { run: run.id, step: step.id, agentRun };
    }
    async #finish(runId, stepId, event) {
        const run = this.get(runId), step = this.#step(run, stepId);
        if (step.status !== "running") return;
        if (event.type === "error") { step.status = "failed"; step.notes.push(`エージェントが止まりました：${event.message}`); this.#save(run); return; }
        step.summary = String(event.text ?? "").slice(0, 1500);
        await this.#gates(run, step);
    }
    // The person does a step by hand (Kei Studio's screens); "終わった" runs the gates.
    manual(session, { run: runId, step: stepId }) {
        const run = this.get(runId), step = this.#step(run, stepId);
        if (!["waiting", "redo", "failed"].includes(step.status)) throw fail("step_state", step.status);
        this.#begin(run, step, session);
        step.status = "manual";
        return this.#save(run);
    }
    async complete(session, { run: runId, step: stepId, summary }) {
        const run = this.get(runId), step = this.#step(run, stepId);
        if (!["manual", "running"].includes(step.status)) throw fail("step_state", step.status);
        if (typeof summary === "string") step.summary = summary.slice(0, 1500);
        return this.#gates(run, step);
    }
    async #gates(run, step) {
        step.status = "checking"; this.#save(run);
        const results = [];
        for (const g of step.gates) {
            try {
                if (g === "validate") { const v = await this.core.validate({}); results.push({ gate: g, ok: v.ok, problems: v.works.flatMap(w => w.problems.map(p => `${w.title}：${p}`)) }); }
                if (g === "reconcile") { const r = await this.core.reconcile(); results.push({ gate: g, ok: r.ok, problems: r.items.flatMap(i => i.lost) }); }
            } catch (error) { results.push({ gate: g, ok: false, problems: [`${error.code ?? "error"}: ${error.detail ?? error.message}`] }); }
        }
        step.gateResults = results;
        const ok = results.every(r => r.ok);
        step.status = !ok ? "failed" : step.review ? "review" : "done";
        if (!ok) step.notes.push("検査で直したほうがよいところが見つかりました");
        if (run.steps.every(s => s.status === "done" || s.status === "skipped")) run.status = "done";
        return this.#save(run);
    }
    // The person looks: approve, or ask for it again (optionally going back to the checkpoint before the step).
    approve(session, { run: runId, step: stepId }) {
        const run = this.get(runId), step = this.#step(run, stepId);
        if (!["review", "failed"].includes(step.status)) throw fail("step_state", step.status);
        step.status = "done"; step.approvedBy = session.actor;
        if (run.steps.every(s => s.status === "done" || s.status === "skipped")) run.status = "done";
        return this.#save(run);
    }
    async redo(session, { run: runId, step: stepId, feedback, restore = false }) {
        const run = this.get(runId), step = this.#step(run, stepId);
        if (step.status === "running") throw fail("step_state", "running");
        let restored = null;
        if (restore && step.checkpoint) restored = await this.core.bus.apply(session, [{ type: "project.restore", args: { checkpoint: step.checkpoint } }], { label: `手順「${step.title}」の前に戻す` });
        step.status = "redo"; step.feedback = typeof feedback === "string" ? feedback.slice(0, 1000) : null;
        for (const s of run.steps.slice(run.steps.indexOf(step) + 1)) if (s.status !== "waiting") s.status = "waiting";
        run.status = "active";
        this.#save(run);
        return { run, restored };
    }
    skip(session, { run: runId, step: stepId }) { const run = this.get(runId), step = this.#step(run, stepId); step.status = "skipped"; if (run.steps.every(s => s.status === "done" || s.status === "skipped")) run.status = "done"; return this.#save(run); }
}

module.exports = { Workflows, TEMPLATES };
