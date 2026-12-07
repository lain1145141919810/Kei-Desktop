"use strict";
// Work Kei proposes in a reply. The proposal is always read back from the host's stored turn, so
// a renderer can only accept or decline it, never change what would run.

const { sanitizeTask } = require("./chat-service");
const { canAutoRun } = require("./service-validation");

const TURN_ID = /^[A-Za-z0-9_-]{1,100}$/;
const GENERIC_APPS = [
    [/^(?:ブラウザー?|ウェブブラウザ|浏览器|網頁瀏覽器|(?:web )?browser)$/i, ["Microsoft Edge", "Google Chrome", "Firefox", "Brave", "Vivaldi", "Opera"]],
    [/^(?:メモ帳|记事本|notepad)$/i, ["メモ帳", "记事本", "Notepad"]],
    [/^(?:電卓|计算器|calculator)$/i, ["電卓", "计算器", "Calculator"]],
];

const query = text => encodeURIComponent(text).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());

class TaskProposals {
    constructor({ host, store, sessions, executors, audit, publish, report }) {
        Object.assign(this, { host, store, sessions, executors, audit, publish, report });
        this.busy = new Set();
        this.deciding = new Map();  // turnId -> automatic start in progress
        this.running = new Map();   // taskId -> where its result is told
    }

    // A task finished: Kei tells the result in the conversation it came from. True when she will.
    finished(taskId, kind) {
        const origin = this.running.get(taskId);
        if (!origin || !["succeeded", "failed", "cancelled"].includes(kind)) return false;
        this.running.delete(taskId);
        if (kind === "cancelled" || !this.report) return false;
        Promise.resolve(this.report({ ...origin, taskId })).catch(() => {});
        return true;
    }

    // The card asks before it shows itself, so it never flashes up for work that starts by itself.
    async settled(turnId) {
        await this.deciding.get(turnId);
        return this.state(turnId);
    }

    async #turn(turnId) {
        if (typeof turnId !== "string" || !TURN_ID.test(turnId)) return null;
        const turn = await this.host.request("GET", `/v1/chat/turns/${turnId}`);
        const task = sanitizeTask(turn.task);
        return task && turn.status === "completed" && turn.conversationId === this.store.active ? { turn, task } : null;
    }

    state(turnId) { return typeof turnId === "string" && TURN_ID.test(turnId) ? this.store.decision(turnId) : null; }

    async decline(turnId) {
        if (!await this.#turn(turnId) || this.state(turnId)) return { ok: false, error: { code: "task_proposal_closed" } };
        this.#record(turnId, "declined");
        return { ok: true, decision: "declined" };
    }

    async accept(turnId, agentId) {
        if (this.busy.has(turnId)) return { ok: false, error: { code: "task_proposal_closed" } };
        this.busy.add(turnId);
        try {
            const found = await this.#turn(turnId);
            if (!found || this.state(turnId)) return { ok: false, error: { code: "task_proposal_closed" } };
            return await this.#run(turnId, found.task, agentId);
        } finally { this.busy.delete(turnId); }
    }

    auto(turn) {
        if (this.busy.has(turn.turnId) || this.state(turn.turnId)) return Promise.resolve();
        this.busy.add(turn.turnId);
        const work = (async () => {
            try {
                await this.executors.list();
                if (!canAutoRun(turn.task, turn, this.executors.executors, this.executors.settings)) return;
                await this.#run(turn.turnId, turn.task, null, true);
            } finally { this.busy.delete(turn.turnId); this.deciding.delete(turn.turnId); }
        })();
        this.deciding.set(turn.turnId, work.catch(() => {}));
        return work;
    }

    #record(turnId, value, extra = {}) {
        this.store.decide(turnId, value);
        this.audit("task.proposal", { turnId, decision: value, auto: extra.auto === true });
        this.publish({ turnId, decision: value, ...extra });
    }

    async #run(turnId, task, agentId, auto = false) {
        if (task.kind === "app") return this.#openApp(turnId, task.app);
        const conversationId = this.store.active;   // the user may switch while it starts
        const reply = await this.sessions.submit(typeof agentId === "string" && agentId ? agentId : task.agent, task.request);
        if (!reply.ok) return reply;
        this.running.set(reply.task.id, { turnId, conversationId, title: task.request });
        const agent = this.executors.executors?.find(e => e.id === reply.task.executorId)?.name;
        this.#record(turnId, "accepted", { auto, agent: agent ?? null });
        return { ok: true, decision: "accepted" };
    }

    async #openApp(turnId, name) {
        const wanted = GENERIC_APPS.find(([pattern]) => pattern.test(name))?.[1] ?? [name];
        for (const candidate of wanted) {
            const { apps = [] } = await this.host.request("GET", `/v1/computer/apps?query=${query(candidate)}`);
            const app = apps.find(a => a.name.toLowerCase() === candidate.toLowerCase()) ?? (apps.length === 1 ? apps[0] : null);
            if (!app) continue;
            await this.host.request("POST", "/v1/computer/apps/open", { id: app.id, confirmed: true });
            this.#record(turnId, "accepted");
            return { ok: true, decision: "accepted", app: app.name };
        }
        return { ok: false, error: { code: "app_not_found" } };
    }
}

module.exports = { TaskProposals };
