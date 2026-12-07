<div align="center">

<img src="./app/assets/icons/kei-desktop.png" alt="Kei Desktop" width="116" />

# Kei Desktop & Kei Studio

**全新重构的 3D 桌面陪伴助手与 AI 协同 3D 创作工作室**  
<sub>ブルーアーカイブ非公式同人プロジェクト · 原生简体中文 / 日本語实时切换 · 独立插件生态 · 全流程 3D 创作套件</sub>

[![Release](https://img.shields.io/badge/Release-v1.0.0%20Rebuilt-ff4d94?style=for-the-badge)](https://github.com/lain1145141919810/Kei-Desktop/releases)
[![Platform](https://img.shields.io/badge/Windows-x64%20Installer-2563eb?style=for-the-badge&logo=windows)](#%E4%B8%8B%E8%BD%BD%E4%B8%8E%E5%AE%89%E8%A3%85)
[![Bilingual](https://img.shields.io/badge/UI-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87%20%7C%20%E6%97%A5%E6%9C%AC%E8%AA%9E-10b981?style=for-the-badge)](#%E4%B8%AD%E6%97%A5%E5%8F%8C%E8%AF%AD%E5%AE%9E%E6%97%B6%E5%88%87%E6%8D%A2)
[![License](https://img.shields.io/badge/License-MIT-64748b?style=for-the-badge)](./LICENSE)

**[ 🇨🇳 简体中文 ](./README.md)** &nbsp;·&nbsp; **[ 🇯🇵 日本語 ](./README.ja.md)** &nbsp;·&nbsp; **[ 🧩 独立插件集 ](./plugins/README.md)** &nbsp;·&nbsp; **[ 🛠️ 全流程 Creator Kit ](./creator-kit/README.md)**

</div>

---

<p align="center">
  <img src="./docs/showcase/icons_showcase_zh.png" alt="Kei Desktop & Kei Studio 6 套专属程序图标" width="100%" />
</p>

## ✨ 全新重构版核心亮点

**Kei Desktop v1.0.0** 彻底重构了原有的单窗口形态，升级为 **「3D 桌面陪伴本体 + 五合一专业 3D 创作工作室（Kei Studio）+ 沙箱插件生态 + AI 智能体 MCP 闭环」** 四位一体的完整桌面平台：

- **🏠 沉浸式 3D 桌面陪伴（Kei Desktop）**：内置通用 3D 渲染器（VRM 1.0 + Live2D + 自定义 GLB 房间 + GLSL 后期着色器），支持透明桌面小窗、专注计时、屏幕观察、语音对谈（TTS / 离线 ASR）、划词阅读与多智能体任务委派。
- **🌐 原生中 / 日双语统一安装包**：一个安装包同时支持**简体中文**与**日本語**，安装向导可直接选定默认语言，运行期间随时在桌面快捷面板、管理后台与 Studio 顶栏**无损一键热切换**。
- **🎨 Kei Studio 五大专精工具**：每个工具拥有独立专属桌面图标与窗口——**Kei Studio**（总控台）、**Kei Model**（角色贴合校准 / 表情 / 动捕 VRMA）、**Kei Scene**（房间舞台 / 点位 / 互动演出）、**Kei Render**（光影 / 昼夜 / GLSL 滤镜）、**Kei Agent**（内置 Codex / LLM 创作助手）。
- **📍 独创 3D Mark / Remark 空间标注返工闭环**：直接在 3D 视口上用点位、框选、自由圈选、箭头、线条、文字标注不满意的穿模、光影或姿态问题，一键发给 AI（Codex / Claude Code）自动改模返工，并在同一 3D 视口内对比复审、二次打回（Remark）直至完美！
- **🧩 插件与全流程套件清晰解耦**：主安装包开箱即用，**12 款独立插件**单独打包按需授权，**Creator Kit 全流程开发套件**（Blender 插件 + 源码工程 + 渲染器 SDK + MCP 桥接）独立提供。

---

## 📸 实机演示

### 1. 🏠 3D 桌面陪伴：天气与时间系统 · 多形态 CG / Live2D · 联动插件 · 中/日双语

Kei 常驻于可自由切换的 3D 房间中（开箱内置「夏莱办公室」与实机打磨完成的「深夜工作＆黑胶录音室」），不仅支持 **中 / 日双语无损实时切换**，还完整集成了 **实时昼夜时间系统、动态天气与纯算法环境音、VRM / Live2D / 纯净 CG / 透明小窗四形态切换**，以及丰富的**桌面毛玻璃互动插件**：

> 💡 **全部可自由创造**：你在这里看到的 **3D 房间、互动 CG 演出（敲键盘 / 点击 CD 机戴耳机 / 沙发看书）、CG / Live2D / VRM 角色形态、昼夜光影与天气着色器、桌面 3D 道具，乃至音乐 / 任务板 / Bilibili 等联动插件，全部都可以在 `Kei Studio` 中亲手构建，或直接交给 AI 智能体协同打造！**

#### 🎞️ 实机 3D 互动 CG 视频演示（敲键盘 · 点击 CD 机戴耳机 · 沙发看书）

Kei 并非静态看板，而是真正“活在”你的 3D 房间里——忙碌时会自动落座办公桌专注敲键盘，点击桌面上的 **3D CD 机道具** 会亮起青色屏幕并抬起双手戴上粉白耳机随节奏聆听，闲暇时则会走到落地窗边的米白沙发上翻开精装书静心阅读：

<p align="center">
  <img src="./docs/showcase/cg-cd-headphones.webp" alt="点击 3D CD 机触发 Kei 抬手戴上耳机实机 CG" width="88%" /><br/>
  <sub><b>🎧 点击 3D CD 机 · 抬手戴上耳机 CG</b> · 点击桌面 CD 播放器 → 青色屏幕点亮 → HAST-SEC 动作引擎实时演绎双手戴上粉白耳机</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/cg-desk-typing.webp" alt="Kei 办公桌专注敲键盘实机 CG" width="100%" /><br/>
      <sub><b>⌨️ 办公桌专注敲键盘 CG</b> · 双屏发光、自然落座与实时手指敲击键盘动画</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/cg-sofa-reading.webp" alt="Kei 坐在窗边沙发上看书实机 CG" width="100%" /><br/>
      <sub><b>📖 窗边沙发静心看书 CG</b> · 傍晚夕阳落地窗前，手捧金边精装书安坐阅读</sub>
    </td>
  </tr>
</table>

<p align="center">
  <a href="https://github.com/lain1145141919810/Kei-Desktop/releases/download/v1.0.0/KeiDesktop-3D-CG-Showcase-v1.0.0.mp4">
    <img src="https://img.shields.io/badge/%E2%96%B6_%E4%B8%8B%E8%BD%BD%E8%A7%82%E7%9C%8B_720p_%E9%AB%98%E6%B8%85_MP4_%E5%AE%8C%E6%95%B4%E5%90%88%E9%9B%86-2.75_MB-ff4d94?style=for-the-badge" alt="下载观看 720p 高清 MP4 完整合集" />
  </a>
</p>

#### 🌦️ 实时时间系统 & 动态天气系统（7 种时刻 × 6 种天气 × 4 档画质）

按真实季节自动计算日出日落角度与「今日天气」，窗外实时呈现 **晴 / 多云 / 雨 / 雪 / 雾 / 雷雨** 视觉特效，并纯算法合成对应的窗外雨声、落雪寂静、鸟鸣与虫鸣（支持「快进一天」40 秒观赏完整昼夜流转）：

<p align="center">
  <img src="./docs/showcase/desktop-time-weather-zh.png" alt="Kei Desktop 实时时间流转与动态天气系统" width="100%" />
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/desktop-film-settings-zh.png" alt="光影与时间控制面板" width="100%" /><br/>
      <sub><b>光影与时间控制面板</b> · 7 种时段、6 种天气、快进一天、Eco/Balanced/Cinematic/Ultra 四档画质</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/desktop-room-zh.png" alt="Kei Desktop 3D 桌面概览" width="100%" /><br/>
      <sub><b>3D 桌面日常概览</b> · 连接状态、时间问候与底部随时对话栏</sub>
    </td>
  </tr>
</table>

#### 🎬 多形态角色与 CG 展示（VRM 3D · Live2D · 纯净 CG · 自定义 3D 作品）

支持在快捷面板一键切换 **VRM 3D 实时空间**、**Live2D 动态立绘**（含物理摆动与 12 种表情）、**纯净 CG 背景欣赏**、**透明桌面小窗（`Ctrl+Alt+K`）**，以及自己在 **Kei Studio** 中创作导入的任意自定义 3D 房间与演出作品：

<p align="center">
  <img src="./docs/showcase/desktop-modes-cg-zh.png" alt="VRM 3D、Live2D、纯净 CG 与自定义作品场景展示" width="100%" />
</p>

#### 🧩 桌面插件实战（毛玻璃扩展面板 + 3D 房间道具/动作联动）

右上角「扩展」可随时唤出各类独立插件——如 **音乐播放器**（自动在 3D 桌面上摆出可点击的 **3D CD 机**，点击后点亮青色灯效并让 Kei 亲手戴上粉白耳机聆听）、**专注计时器**（顶栏常驻 `25:00` 倒计时）、**工作冲刺＆任务板**（联动桌前专注打字）与 **Bilibili 伴看**：

<p align="center">
  <img src="./docs/showcase/desktop-plugins-live-zh.png" alt="Kei Desktop 各类桌面插件实机演示" width="100%" />
</p>

#### 🌐 中 / 日双语无损实时切换

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/desktop-quickpanel-zh.png" alt="简体中文操作面板" width="100%" /><br/>
      <sub><b>简体中文模式</b> · 快捷面板一键切换语言、主题与角色形态</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/desktop-quickpanel-ja.png" alt="日本語操作パネル" width="100%" /><br/>
      <sub><b>日本語モード</b> · 无需重启，全界面与管理后台/Studio 即时同步切换</sub>
    </td>
  </tr>
</table>

---

### 2. 🎯 Kei Studio 3D Mark / Remark 空间标注与 AI 返工全流程

> **告别“用文字向 AI 形容 3D 穿模位置”的痛苦。** 在 **Kei Scene / Model / Render** 中直接像红笔审片一样在 3D 画面上画框、指箭头、钉图钉，AI 会自动通过 MCP 读取你的 3D 坐标、命中的骨骼/家具名与全景/特写截图，完成修改后点亮绿色 `✓` 并附上修正报告；若仍不满意，直接在卡片上点击 **「尚未修好…」** 发起下一轮 **Remark** 返工！

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-scene-marking-zh.png" alt="Kei Scene 3D 标注模式与多形态工具条" width="100%" /><br/>
      <sub><b>① 3D 空间标注模式</b> · 支持点位 / 框选 / 箭头 / 线条 / 文字与 7 色标记</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-scene-marks-zh.png" alt="Kei Scene Mark 详情卡与 AI 修正复审" width="100%" /><br/>
      <sub><b>② Remark 打回与 AI 修正回执</b> · 原评审 + 红色二次打回 + 绿色 AI 修正说明 + 一键验收/再打回</sub>
    </td>
  </tr>
</table>

#### 🏆 实机 Mark / Remark 返工前后对比（深夜工作＆黑胶录音室）

下图为使用 Kei Studio 的 **3D Mark / Remark** 闭环驱动 AI（Codex + Blender MCP）对实机场景进行多轮严格视觉返工的真实对比效果——本成品已直接收录进主安装包示例与 Creator Kit 中！

<p align="center">
  <img src="./docs/showcase/remark-before-after-zh.png" alt="Kei Studio Mark/Remark 实机返工前后对比" width="100%" />
</p>

<p align="center">
  <img src="./docs/showcase/midnight-studio-gallery-zh.png" alt="深夜工作＆黑胶录音室四态实机展示" width="100%" />
</p>

---

### 3. Kei Studio 创作台 & 管理后台

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-home-zh.png" alt="Kei Studio 创作总控台" width="100%" /><br/>
      <sub><b>Kei Studio 总控台</b> · 统一入口直达 Model / Scene / Render / Agent</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-model-zh.png" alt="Kei Model 角色与表情贴合校准" width="100%" /><br/>
      <sub><b>Kei Model</b> · VRM 1.0 检测、身体贴合、16 种表情、穿戴饰品与动作试播</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-render-zh.png" alt="Kei Render 光影与 GLSL 着色器调优" width="100%" /><br/>
      <sub><b>Kei Render</b> · PBR / 卡通 / 电影感 / 自定义 GLSL 着色器与实时昼夜调节</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/admin-plugins-zh.png" alt="Kei Desktop 管理后台插件权限控制" width="100%" /><br/>
      <sub><b>管理后台 · 细粒度插件权限</b> · 独立插件可视化授权、多模型与人格管理</sub>
    </td>
  </tr>
</table>

---

## 📦 下载与安装

请前往 [**GitHub Releases (v1.0.0)**](https://github.com/lain1145141919810/Kei-Desktop/releases) 按需下载以下独立发布件（已完整内嵌便携 Electron / Node / Python / Git 运行时，**无需预先安装 Python 或配置环境**）：

| 发布件 | 文件名 | 说明 | 必装？ |
| :--- | :--- | :--- | :---: |
| **① 主安装包（中/日统一版）** | `KeiDesktop-Setup-v1.0.0-win64.exe` | 包含 Kei Desktop + Kei Studio 全套 6 个程序与专属图标、便携运行环境、HAST-SEC 动作库及「深夜工作＆黑胶录音室」成品示例 | ✅ 必装 |
| **② 独立插件包（12 款）** | `KeiDesktop-Plugins-v1.0.0.zip` | 含全部 12 款独立 `.zip` 插件（Windows TTS、GPT-SoVITS、SenseVoice ASR、HAST-SEC、画面观察、专注、工作板、音乐、Bilibili、外部渲染器等）与一键导入脚本 | 推荐 |
| **③ 全流程 Creator Kit** | `KeiDesktop-Creator-Kit-v1.0.0.zip` | 含 Blender 导出插件、Universal Renderer 源码、动捕脚本、6 套示例素材、深夜录音室 `.blend` 工程源码与 MCP 桥接工具 | 创作者 |
| **④ 离线语音识别模型包** | `KeiDesktop-VoicePack-v1.0.0.zip` | SenseVoice INT8 ONNX 本地离线语音模型（228 MB），用于 `F10` 离线语音输入 | 可选 |

---

## 🚀 3 分钟极速复现完整桌面体验

### 第一步：安装主程序（中/日一键任选）
1. 运行 **`KeiDesktop-Setup-v1.0.0-win64.exe`**，在弹窗中选择 **简体中文** 或 **日本語**（无需管理员权限，默认安装到 `%LOCALAPPDATA%\KeiDesktop`）。
2. 安装完成后桌面会自动生成 **6 个带专属图标的快捷方式**：`Kei Desktop`、`Kei Studio`、`Kei Model`、`Kei Scene`、`Kei Render`、`Kei Agent`。

### 第二步：填入对话模型 API Key
1. 启动 **Kei Desktop**，点击右上角 **「操作」→「管理后台」→「模型」**。
2. 在 **对话（Chat）** 卡片点击 **「+ 添加模型」**，填入任意 OpenAI 兼容服务（OpenAI / DeepSeek / OpenRouter / Gemini / 本地 Ollama 等）的 API 地址、模型名与密钥并保存。
3. 回到桌面底栏输入一句话，即可开始与 3D 房间中的 Kei 互动对话！

### 第三步：一键补齐插件、离线语音与 AI Studio 联动（可选）
- **导入全部 12 款插件**：解压 `KeiDesktop-Plugins-v1.0.0.zip`，双击 **`Install-All-Plugins.cmd`**（或运行安装目录下的 **`Kei Setup.cmd`** 拖入 ZIP），再到管理后台 → 插件中按需勾选权限启用。
- **启用本地语音**：
  - 零配置朗读：启用 `kei.windows-tts` 并在「模型 → 语音合成」选中即可；
  - 离线语音输入：运行 **`Kei Setup.cmd`** 拖入 `KeiDesktop-VoicePack-v1.0.0.zip`，启用 `kei.sensevoice-asr` 后按 `F10` 即可语音对谈。
- **接入 Codex / Claude Code 自动造房间**：双击安装目录下的 **`Kei Studio を AI につなぐ.cmd`**，按提示把生成的 MCP 配置复制到你的 AI 工具，即可配合 **Kei Studio 3D Mark / Remark** 开启 AI 协同创作！

---

## ⌨️ 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `F10` | 按住 / 触发语音输入（需启用 ASR 模型） |
| `Ctrl + Alt + K` | 切换透明桌面小窗（迷你模式） |
| `Ctrl + Alt + S` | 开启 / 停止授权屏幕观察 |
| `Ctrl + Alt + Q` | 让 Kei 阅读当前选中的文字 |
| `Ctrl + Z` / `Ctrl + Shift + Z` | Kei Studio 全局跨窗口撤销 / 重做 |

---

## 📂 仓库目录结构

```text
Kei-Desktop/
├── app/                     # Electron 主进程、桌面端、管理后台、Kei Studio、6 套原创图标与通用渲染器
├── host/                    # 本地 Python FastAPI 宿主（对话、插件沙箱、MCP 客户端、模型路由）
├── scripts/                 # 便携启动器、双语首次配置向导（setup-wizard.mjs）、快捷方式与 MCP 入口
├── plugins/                 # 12 款独立插件源码与双语说明（详见 plugins/README.md）
├── creator-kit/             # 全流程创作工具链、Blender 插件、深夜录音室 .blend 工程与 SDK 文档
├── samples/                 # 官方示例素材包（含深夜工作＆黑胶录音室 v1.0.3）
├── docs/                    # 实机演示图、用户手册与完整 SDK 规范
├── tests/                   # 核心总线、MCP、Mark 标注与插件沙箱自动化测试（46/46 PASS）
├── LICENSE                  # MIT 开源许可
└── THIRD_PARTY_NOTICES.md   # 第三方依赖与同人素材借物表
```

---

## 📜 开源协议与声明

- 本项目自有代码遵循 [**MIT License**](./LICENSE) 开源。
- 角色模型、动画、音频及第三方运行时组件归属各自权利人，详情请参阅 [**THIRD_PARTY_NOTICES.md**](./THIRD_PARTY_NOTICES.md)。
- 本项目为《碧蓝档案 / Blue Archive》非官方同人二次创作工具，仅供学习、研究与个人桌面陪伴使用，请勿用于商业用途。
