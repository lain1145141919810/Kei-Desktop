<div align="center">

# 🧩 Kei Desktop 独立插件集 / Plugins Collection

**[简体中文](./README.md)** · **[日本語](./README.ja.md)** · **[返回主文档](../README.md)**

</div>

本目录包含 **Kei Desktop v1.0.0** 的全部 **12 款独立官方与扩展插件**。插件与主程序完全解耦，采用最小权限沙箱授权机制——你可以按需挑选单个 `.zip` 安装，也可以一键导入全部插件。

---

## 📦 安装方式

### 方式一：一键导入全部插件（推荐）
1. 从 [GitHub Releases](https://github.com/lain1145141919810/Kei-Desktop/releases) 下载 **`KeiDesktop-Plugins-v1.0.0.zip`** 并解压。
2. 双击解压后的 **`Install-All-Plugins.cmd`**（或运行主目录下的 **`Kei Setup.cmd`** 拖入 ZIP）。
3. 打开 **Kei Desktop → 右上角「操作」→「管理后台」→「插件」**，勾选所需权限并启用。

### 方式二：单个插件按需安装
1. 打开 **Kei Desktop → 管理后台 → 插件**。
2. 点击 **「安装插件…」**，选择任意单个插件包（如 `kei.music.zip`）。
3. 查看权限说明后勾选授权并启用即可，无需重启程序。

---

## 📋 全部 12 款插件一览

| 插件 ID | 名称 | 版本 | 功能简介 | 权限声明 |
| :--- | :--- | :---: | :--- | :--- |
| `kei.windows-tts` | **Windows SAPI 语音合成** | `1.0.0` | 零配置调用系统原生语音朗读（开箱即用） | `model.provide.tts` |
| `kei.gsv-tts` | **Local GPT-SoVITS (TTS)** | `1.0.0` | 对接本地 GPT-SoVITS 角色声线服务 | `model.provide.tts` |
| `kei.sensevoice-asr` | **SenseVoice ONNX 离线语音识别** | `1.0.0` | 本地离线语音转文字（配合 `F10` 语音输入与可选 VoicePack） | `model.provide.asr` |
| `kei.openai-compat-models` | **OpenAI 兼容模型提供方** | `1.0.0` | 接入任意兼容 OpenAI 接口的 TTS / ASR / Vision / Embedding | `model.provide.*` |
| `kei.hastsec` | **HAST-SEC 物理动作求解** | `0.2.0` | 根据对话情绪实时合成自然全身 VRM 姿态与手势 | `hastsec.*` |
| `kei.observation` | **屏幕观察与视觉理解** | `0.1.0` | `Ctrl+Alt+S` 授权截屏，让 Kei 看见并理解你的当前工作画面 | `observation.*`, `vision.describe` |
| `kei.focus` | **专注计时器** | `0.1.1` | 番茄钟与专注任务管理，联动角色工作状态 | `focus.*` |
| `me.workboard` | **工作冲刺＆桌面任务板** | `1.0.0` | 桌面待办冲刺面板，直接联动「深夜工作＆黑胶录音室」场景演出 | `workboard.*`, `character.stage`, `companion.*` |
| `kei.music` | **音乐播放器** | `1.3.0` | 本地音乐播放，实时联动角色佩戴耳机随节奏律动与主动搭话 | `music.*`, `character.stage`, `companion.*` |
| `kei.bilibili` | **Bilibili 联动扩展** | `1.0.0` | 浏览与检索 B 站内容，支持主动伴看与 MCP 工具扩展 | `bili.*`, `mcp.call`, `companion.*` |
| `kei.render-blender` | **Blender 外部渲染器示例** | `1.0.0` | Render API v2 示例：调用本地 Blender Cycles 渲染静帧 | `render.scene`, `blender.render` |
| `kei.render-plan` | **平面图渲染器示例** | `1.0.0` | Render API v2 轻量示例：将 3D 房间实时渲染为 2D 俯视平面图 | `render.scene` |

---

## 💡 进阶配置提示

- **离线语音输入（`kei.sensevoice-asr`）**：在 Releases 下载 `KeiDesktop-VoicePack-v1.0.0.zip`，解压到 `KeiDesktop\assets\sensevoice-int8\`（或拖入 `Kei Setup.cmd`），再启用插件并在 **管理后台 → 模型 → 语音识别** 中选中即可。
- **角色定制声线（`kei.gsv-tts`）**：启动本地 GPT-SoVITS API 后，在插件配置中填入服务地址即可获得高还原角色语音。
- **权限安全**：所有插件默认以**停用状态**导入，网络访问、外部执行与主动搭话均需在管理后台显式授权。
