// Surfaces in the scene that show what is really going on (kei_screen in Blender). They draw Kei's activity
// snapshot, never anything a scene file supplies, so a scene cannot make a screen lie.
import * as THREE from "three";

const TEXT = {
    agent: a => a.find(x => x.id === "agent.waiting") ? ["確認待ち", "エージェントが質問しています"] : a.find(x => x.id === "agent.running") ? ["作業中", "エージェントが作業しています"]
        : a.find(x => x.id === "agent.failed") ? ["失敗", "作業がうまくいきませんでした"] : a.find(x => x.id === "agent.succeeded") ? ["完了", "作業が終わりました"] : ["待機中", "作業はありません"],
    focus: a => a.find(x => x.id === "focus.running") ? ["集中", "集中タイマー"] : a.find(x => x.id === "focus.break") ? ["休憩", "集中タイマー"] : ["—", "集中タイマー"],
    clock: () => { const d = new Date(); return [d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }), d.toLocaleDateString("ja-JP", { month: "long", day: "numeric", weekday: "short" })]; },
};

export function createScreens(activity) {
    const list = [];
    let last = "";
    function add({ kind, mesh }) {
        if (!TEXT[kind] || typeof document === "undefined") return;
        const canvas = document.createElement("canvas");
        canvas.width = 512; canvas.height = 288;
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.flipY = false;
        mesh.material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
        mesh.userData.keiScreen = true;
        list.push({ kind, canvas, texture });
    }
    function draw(s, lines) {
        const g = s.canvas.getContext("2d");
        if (!g) return;
        g.fillStyle = "#0e1726"; g.fillRect(0, 0, 512, 288);
        g.fillStyle = "#e8eef8"; g.textAlign = "center";
        g.font = "bold 72px sans-serif"; g.fillText(lines[0], 256, 140);
        g.font = "28px sans-serif"; g.fillStyle = "#9fb3cf"; g.fillText(lines[1], 256, 200);
        s.texture.needsUpdate = true;
    }
    return {
        add,
        update() {
            if (!list.length) return;
            const active = activity().active ?? [];
            const all = list.map(s => TEXT[s.kind](active));
            const key = JSON.stringify(all);
            if (key === last) return;
            last = key;
            list.forEach((s, i) => draw(s, all[i]));
        },
        clear() { for (const s of list) s.texture.dispose(); list.length = 0; last = ""; },
    };
}
