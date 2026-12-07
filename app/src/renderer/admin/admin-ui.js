"use strict";
// Small shared helpers for the admin pages.
(function () {
    function el(tag, props = {}, ...children) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(props)) {
            if (value === undefined || value === null || value === false) continue;
            if (key === "class") node.className = value;
            else if (key === "text") node.textContent = value;
            else if (key === "value") node.value = value;
            else if (key === "dataset") Object.assign(node.dataset, value);
            else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
            else node.setAttribute(key, value === true ? "" : value);
        }
        node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
        return node;
    }
    let timer;
    function toast(text) {
        const node = document.getElementById("toast");
        node.textContent = text;
        node.classList.add("visible");
        clearTimeout(timer);
        timer = setTimeout(() => node.classList.remove("visible"), 3600);
    }
    // One labelled choice; the pressed button follows at once, the caller saves.
    function segmented(label, options, value, choose) {
        const group = el("div", { class: "segmented", role: "group", "aria-label": label });
        for (const [id, text] of options) group.append(el("button", { type: "button", "aria-pressed": String(id === value), dataset: { value: id }, onclick: () => {
            for (const button of group.children) button.setAttribute("aria-pressed", String(button.dataset.value === id));
            choose(id);
        } }, text));
        return el("div", { class: "segmented-field" }, el("span", { class: "segmented-label", text: label }), group);
    }
    window.KeiAdminUi = Object.freeze({ el, toast, segmented });
})();
