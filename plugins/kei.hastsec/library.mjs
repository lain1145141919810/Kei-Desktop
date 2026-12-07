// Which captured variants really do what their class is called (measured from the hand's path on this rig), and what
// each class is called in her language. A class or variant not listed stays as it is.
const USE = {
    "left-向上举过头部": [0, 2, 3, 4, 5, 6, 7],
    "left-向上抬到头部高度": [0, 1, 2],
    "left-向上抬高": [3, 4, 7],
    "left-向下放低": [0, 1, 2, 3, 4, 5, 6, 7],
    "left-向前移动": [0, 2, 7],
    "left-向右移动": [0, 1, 2, 3, 4, 5, 7],
    "left-向后移动": [0, 1, 2, 3, 5, 7],
    "left-向左移动": [1, 2, 3, 4, 6, 7],
    "left-小幅自然活动": [1, 2, 3, 4, 5, 6, 7],
    "left-挥手打招呼": [5],
    "left-摆动手臂": [0, 1, 2, 3, 5, 6, 7],
    "right-向上举过头部": [3, 4, 5, 6, 7],
    "right-向上抬到头部高度": [0, 1, 2, 5],
    "right-向上抬高": [0, 2, 4, 6, 7],
    "right-向下放低": [0, 1, 2, 3, 4, 5, 6, 7],
    "right-向前移动": [2, 3, 5, 6],
    "right-向右移动": [2, 3, 5],
    "right-向后移动": [0, 2, 3, 4, 5, 6],
    "right-向左移动": [0, 2, 7],
    "right-小幅自然活动": [1, 2, 3, 6],
    "right-挥手打招呼": [3, 4, 5],
    "right-摆动手臂": [0, 3, 4, 5, 6, 7],
};
const NAMES = {
    "向上举过头部": "{}手を頭の上まで上げる",
    "向上抬到头部高度": "{}手を頭の高さまで上げる",
    "向上抬高": "{}手を胸から肩の高さまで上げる",
    "向下放低": "上げた{}手を下ろす",
    "向前移动": "{}手を前に出す",
    "向后移动": "{}手を少し引く",
    "小幅自然活动": "{}手の小さな自然な動き",
    "向左移动": "{}手を彼女の左へ少し動かす",
    "向右移动": "{}手を彼女の右へ少し動かす",
    "摆动手臂": "{}腕を振る",
    "挥手打招呼": "{}手を振って挨拶する",
    "抬腿": "{}足を上げる",
};
export function curated(key, count) {
    const all = Array.from({ length: count }, (_, i) => i), use = (USE[key] ?? all).filter(i => i < count);
    return use.length ? use : all;
}
export function meaning(key) {
    const [side, name] = String(key).split("-");
    return NAMES[name]?.replace("{}", { left: "左", right: "右" }[side] ?? "");
}
