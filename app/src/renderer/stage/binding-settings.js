"use strict";
// 詳細設定 → 演出と機能のつながり: the user's own table of activities, performances and things in the room.
(function () {
    const box = document.getElementById("binding-settings"), B = window.KeiBindings, A = window.KeiActivity;
    if (!box || !B || !A) return;
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
    const now = el("p", "popover-note"), rules = el("div", "binding-rows"), objects = el("div", "binding-rows"), tools = el("div", "switch-styles");
    now.id = "binding-now"; now.setAttribute("role", "status");
    const reset = el("button", "pill", "最初の設定に戻す"), share = el("button", "pill", "書き出す・読み込む"), text = el("textarea"), load = el("button", "pill", "読み込む");
    reset.type = share.type = load.type = "button"; text.hidden = load.hidden = true; text.rows = 6; text.setAttribute("aria-label", "つながりの設定（JSON）");
    tools.append(reset, share);
    box.append(now, el("div", "popover-note", "このとき、ケイは"), rules, el("div", "popover-note", "部屋の物をクリックしたら"), objects, tools, text, load);
    function select(options, value, label, change) {
        const s = el("select");
        s.setAttribute("aria-label", label);
        for (const o of options) s.add(new Option(o.label, o.id));
        if (!options.some(o => o.id === value)) s.add(new Option(B.missingAction?.(value) ?? value + "（見つかりません）", value));
        s.value = value;
        s.addEventListener("change", () => change(s.value));
        return s;
    }
    function row(label, control) { const r = el("label", "binding-row"); r.append(el("span", null, label), control); return r; }
    function render() {
        const table = B.table(), known = A.known(), order = B.order(), perfs = B.performances();
        const ids = [...order.filter(id => known.some(k => k.id === id)), ...known.map(k => k.id).filter(id => !order.includes(id)), ...Object.keys(table.rules).filter(id => !known.some(k => k.id === id))];
        rules.replaceChildren(...[...new Set(ids)].map(id => row(known.find(k => k.id === id)?.label ?? id, select(perfs, table.rules[id] ?? "none", "演出", v => { B.bind(id, v); render(); }))));
        const actions = B.actions();
        const things = window.KeiCharacterStage?.get(document.getElementById("character-stage"))?.objects?.() ?? [];
        objects.replaceChildren(...(things.length ? things.map(t => row(t.label, select(actions, table.objects[t.id] ?? "default", "クリックしたときの動作", v => { B.bindObject(t.id, v); render(); }))) : [el("div", "popover-note", "3Dの部屋が表示されると選べます。")]));
        status();
    }
    function status() {
        const on = A.snapshot().active, c = B.current();
        now.textContent = (on.length ? "いま：" + on.map(a => a.label).join("・") + "。" : "いま：特になし。") + (c ? `演出：${B.performances().find(p => p.id === c.performance)?.label}` : "");
    }
    reset.addEventListener("click", () => { B.reset(); render(); });
    share.addEventListener("click", () => { text.hidden = load.hidden = !text.hidden; if (!text.hidden) text.value = B.export(); });
    load.addEventListener("click", () => { try { B.import(text.value); render(); now.textContent = "読み込みました。"; } catch { now.textContent = "読み込めませんでした（Kei の「つながり」の書き出しを貼ってください）。"; } });
    A.onChange(() => { render(); });
    B.onActions?.(render);
    document.addEventListener("kei:office-ready", render);
    setInterval(status, 2000);
})();
