"use strict";
(function () {
    const links = [...document.querySelectorAll(".side a[data-section]")];
    const sections = [...document.querySelectorAll("main > section")];
    const ids = new Set(sections.map(section => section.id));
    let current = null, lastCore = "plugins";
    function select(id, updateHash = true) {
        if (!ids.has(id)) return false;
        current = id;
        if (id !== "plugin-page") lastCore = id;
        for (const section of sections) section.hidden = section.id !== id;
        for (const link of links) {
            if (link.dataset.section === id) link.setAttribute("aria-current", "page");
            else link.removeAttribute("aria-current");
        }
        if (updateHash) history.replaceState(null, "", "#" + id);
        document.querySelector("main").scrollTop = 0;
        document.scrollingElement.scrollTop = 0;
        document.dispatchEvent(new CustomEvent("kei:admin-view", { detail: { id } }));
        return true;
    }
    for (const link of links) link.addEventListener("click", event => {
        event.preventDefault(); select(link.dataset.section);
    });
    document.addEventListener("kei:admin-page", event => {
        if (!event.detail.open && current === "plugin-page") select(lastCore);
    });
    const hash = () => {
        const id = location.hash.slice(1);
        select(ids.has(id) && id !== "plugin-page" ? id : lastCore, false);
    };
    window.addEventListener("hashchange", hash);
    window.kei?.onFocusSection?.(id => select(id));
    window.KeiAdminViews = Object.freeze({ select, current: () => current });
    hash();
})();
