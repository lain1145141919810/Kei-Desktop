// Interactive bilingual (zh-CN / ja) first-run setup wizard for Kei Desktop & Kei Studio.
// Helps users reproduce a complete local setup in minutes: UI language, shortcuts, optional
// Plugins Pack / Voice Pack import, and Kei Studio AI MCP connection.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawn } from "node:child_process";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const LOCALE_FILE = path.join(DATA, "ui-locale.json");

function loadLocale() {
    try {
        const j = JSON.parse(fs.readFileSync(LOCALE_FILE, "utf8"));
        if (j?.locale === "zh-CN" || j?.locale === "ja") return j.locale;
    } catch { /* unset */ }
    return (Intl.DateTimeFormat().resolvedOptions().locale || "").toLowerCase().startsWith("zh") ? "zh-CN" : "ja";
}

function saveLocale(locale) {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(LOCALE_FILE, JSON.stringify({ locale }, null, 2) + "\n", "utf8");
}

function extractZip(zipPath, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    execFileSync("powershell.exe", [
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
    ], { stdio: "inherit" });
}

function refreshShortcuts(locale) {
    const ps = path.join(ROOT, "scripts", "shortcuts.ps1");
    if (!fs.existsSync(ps)) return;
    execFileSync("powershell.exe", [
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps, "-Lang", locale
    ], { stdio: "inherit" });
}

const TXT = {
    "zh-CN": {
        banner: "==================================================\n  Kei Desktop & Kei Studio 首次配置向导 (v1.0.0)\n==================================================",
        langAsk: "1) 选择界面默认语言 [1=简体中文, 2=日本語] (回车保持当前): ",
        langDone: loc => `   ✓ 界面语言已设为 ${loc === "zh-CN" ? "简体中文 (zh-CN)" : "日本語 (ja)"}（随时可在软件内一键切换）`,
        shortcutAsk: "2) 是否刷新桌面与开始菜单的 6 个专属图标快捷方式？[Y/n]: ",
        shortcutDone: "   ✓ 6 个快捷方式（Kei Desktop / Studio / Model / Scene / Render / Agent）已更新。",
        pluginAsk: "3) 如已下载独立插件包（KeiDesktop-Plugins-*.zip 或单个插件 .zip），请拖入路径并回车（跳过请直接回车）: ",
        pluginMissing: "   ! 路径不存在，已跳过。",
        pluginDone: n => `   ✓ 已导入 ${n} 个插件到 data/kei-host/plugins/（启动 Kei Desktop → 管理后台 → 插件 中可按需授权启用）。`,
        voiceAsk: "4) 如已下载离线语音识别包（KeiDesktop-VoicePack-*.zip），请拖入路径并回车（跳过请直接回车）: ",
        voiceDone: "   ✓ 离线语音模型已解压至 assets/sensevoice-int8/。",
        nextSteps: [
            "",
            "--- 下一步只需 1 分钟即可开始使用 ---",
            "  ① 双击「Kei.cmd」或桌面「Kei Desktop」图标启动桌面陪伴",
            "  ② 点击右上角「操作 → 管理后台 → 模型」填入你的对话 API Key（OpenAI / DeepSeek / OpenRouter / 本地 Ollama 等）",
            "  ③ 双击「Kei Studio」体验 3D 房间、角色动作与 3D Mark 标注返工",
            "  ④ 如需把 Kei Studio 接入 Codex / Claude Code，运行「Kei Studio を AI につなぐ.cmd」即可",
            "",
        ].join("\n"),
        launchAsk: "现在直接启动 Kei Desktop 吗？[Y/n]: ",
    },
    "ja": {
        banner: "==================================================\n  Kei Desktop & Kei Studio 初回セットアップ (v1.0.0)\n==================================================",
        langAsk: "1) 表示言語を選んでください [1=简体中文, 2=日本語] (Enter で現在の設定を維持): ",
        langDone: loc => `   ✓ 表示言語を ${loc === "zh-CN" ? "简体中文 (zh-CN)" : "日本語 (ja)"} に設定しました（アプリ内からいつでも切替できます）`,
        shortcutAsk: "2) デスクトップとスタートメニューに 6 種の専用アイコン・ショートカットを作成/更新しますか？[Y/n]: ",
        shortcutDone: "   ✓ 6 種のショートカット（Kei Desktop / Studio / Model / Scene / Render / Agent）を更新しました。",
        pluginAsk: "3) 別途ダウンロードしたプラグインパック（KeiDesktop-Plugins-*.zip 等）があればパスを貼り付けてください（スキップは Enter）: ",
        pluginMissing: "   ! 指定されたパスが見つかりませんでした。スキップします。",
        pluginDone: n => `   ✓ ${n} 個のプラグインを data/kei-host/plugins/ に配置しました（管理画面 → プラグインから有効化できます）。`,
        voiceAsk: "4) 音声認識モデルパック（KeiDesktop-VoicePack-*.zip）があればパスを貼り付けてください（スキップは Enter）: ",
        voiceDone: "   ✓ 音声認識モデルを assets/sensevoice-int8/ に展開しました。",
        nextSteps: [
            "",
            "--- 次のステップ（約 1 分で完了）---",
            "  ① デスクトップの「Kei Desktop」アイコン（または Kei.cmd）から起動",
            "  ② 右上「操作 → 管理 → モデル」でチャット用 API キー（OpenAI / DeepSeek / Ollama 等）を設定",
            "  ③ 「Kei Studio」で 3D 部屋・モーション・3D マーク返工を体験",
            "  ④ Codex / Claude Code 連携は「Kei Studio を AI につなぐ.cmd」を実行",
            "",
        ].join("\n"),
        launchAsk: "今すぐ Kei Desktop を起動しますか？[Y/n]: ",
    },
};

async function installPluginInput(rawPath) {
    const clean = rawPath.trim().replace(/^["']|["']$/g, "");
    if (!clean || !fs.existsSync(clean)) return -1;
    const targetRoot = path.join(DATA, "kei-host", "plugins");
    fs.mkdirSync(targetRoot, { recursive: true });
    let count = 0;
    const tmp = path.join(DATA, ".setup-tmp-" + Date.now());
    try {
        if (fs.statSync(clean).isDirectory()) {
            for (const entry of fs.readdirSync(clean)) {
                const fp = path.join(clean, entry);
                if (entry.toLowerCase().endsWith(".zip")) {
                    const id = path.basename(entry, ".zip");
                    extractZip(fp, path.join(targetRoot, id));
                    count++;
                } else if (fs.existsSync(path.join(fp, "metadata.yaml"))) {
                    await fsp.cp(fp, path.join(targetRoot, entry), { recursive: true, force: true });
                    count++;
                }
            }
        } else if (clean.toLowerCase().endsWith(".zip")) {
            extractZip(clean, tmp);
            // Case A: bundle zip containing *.zip or plugin folders
            const entries = fs.readdirSync(tmp);
            const hasMeta = entries.includes("metadata.yaml");
            if (hasMeta) {
                const id = path.basename(clean, ".zip");
                await fsp.cp(tmp, path.join(targetRoot, id), { recursive: true, force: true });
                count = 1;
            } else {
                const searchDirs = [tmp, ...entries.map(e => path.join(tmp, e)).filter(p => fs.statSync(p).isDirectory())];
                for (const dir of searchDirs) {
                    for (const e of fs.readdirSync(dir)) {
                        const fp = path.join(dir, e);
                        if (e.toLowerCase().endsWith(".zip")) {
                            const id = path.basename(e, ".zip");
                            extractZip(fp, path.join(targetRoot, id));
                            count++;
                        } else if (fs.statSync(fp).isDirectory() && fs.existsSync(path.join(fp, "metadata.yaml"))) {
                            await fsp.cp(fp, path.join(targetRoot, e), { recursive: true, force: true });
                            count++;
                        }
                    }
                    if (count > 0) break;
                }
            }
        }
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    return count;
}

async function main() {
    let locale = loadLocale();
    const rl = readline.createInterface({ input, output });
    try {
        console.log("\n" + TXT[locale].banner + "\n");
        const langAns = (await rl.question(TXT[locale].langAsk)).trim();
        if (langAns === "1") locale = "zh-CN";
        else if (langAns === "2") locale = "ja";
        saveLocale(locale);
        const T = TXT[locale];
        console.log(T.langDone(locale));

        const scAns = (await rl.question(T.shortcutAsk)).trim().toLowerCase();
        if (scAns !== "n" && scAns !== "no") {
            refreshShortcuts(locale);
            console.log(T.shortcutDone);
        }

        const pAns = (await rl.question(T.pluginAsk)).trim();
        if (pAns) {
            const n = await installPluginInput(pAns);
            if (n < 0) console.log(T.pluginMissing);
            else console.log(T.pluginDone(n));
        }

        const vAns = (await rl.question(T.voiceAsk)).trim().replace(/^["']|["']$/g, "");
        if (vAns) {
            if (!fs.existsSync(vAns)) console.log(T.pluginMissing);
            else {
                extractZip(vAns, path.join(ROOT, "assets"));
                console.log(T.voiceDone);
            }
        }

        console.log(T.nextSteps);
        const go = (await rl.question(T.launchAsk)).trim().toLowerCase();
        if (go !== "n" && go !== "no") {
            const node = path.join(ROOT, "runtime", "node", "node.exe");
            const child = spawn(node, [path.join(ROOT, "scripts", "launch.mjs")], {
                cwd: ROOT, detached: true, stdio: "ignore",
            });
            child.unref();
        }
    } finally {
        rl.close();
    }
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
