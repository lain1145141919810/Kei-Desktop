<div align="center">

# 🛠️ Kei Studio 全流程创作套件 / Full-Pipeline Creator Kit

**[简体中文](./README.md)** · **[日本語](./README.ja.md)** · **[返回主文档](../README.md)**

</div>

**Kei Creator Kit** 是面向 3D 美术、技术美术、动作创作者与 AI 协同开发者的**独立全流程开发包**，涵盖从 **Blender 建模 → 动作捕捉/VRMA 导出 → GLSL 自定义着色器 → Kei Studio 3D Mark 标注返工 → Codex / Claude Code MCP 自动化构建 → 成品素材包打包分发** 的完整工具链。

---

## 📂 套件目录结构

```text
creator-kit/
├── sdk/
│   ├── blender/
│   │   ├── kei_scene_tools.zip        # Blender 4.x/5.x 一键安装插件（房间锚点、镜头、点击物体规范导出）
│   │   ├── kei_scene_tools/           # Blender 插件源码
│   │   └── kei_bridge.py              # Blender 批处理与 AI 脚本桥接器
│   ├── generic-renderer/              # Universal Renderer（Three.js + Three-VRM）源码与构建脚本
│   └── samples/                       # 程序化房间/动作/视频动捕转 VRMA（mocap）参考脚本
├── samples/content/                   # 6 套官方标准示例素材包（图书馆、Blender 房间、饰品、机器人等）
├── showcase-work/
│   └── midnight-workroom/             # 🏆 完整实机案例「深夜工作＆黑胶录音室 v1.0.3」
│       ├── blender/midnight_workroom.blend       # Blender 原始工程文件
│       ├── package/me.studio-59a27fe2/           # 含 GLB、5 套 VRMA 动作、双 GLSL 着色器的成品包
│       ├── midnight-workroom-v1.0.3.zip          # 可直接导入 Kei Studio / Desktop 的成品包
│       └── companion-plugin/me.workboard.zip     # 配套桌面冲刺任务板联动插件
├── mcp/
│   └── kei-studio-mcp.mjs             # Kei Studio MCP Server（stdio，支持 Codex / Claude Code 等）
└── docs/
    ├── guide/                         # 创作者入门手册（Model / Scene / Render / 打包发布）
    └── sdk/                           # 完整技术规范（CONTENT / STUDIO-MARKS / STUDIO-MCP / WORKFLOW 等）
```

---

## 🚀 全流程创作工作流

### 1. 在 Blender 中搭建房间与点位
1. 打开 Blender，进入 **Edit → Preferences → Add-ons → Install from Disk**，选择 `sdk/blender/kei_scene_tools.zip` 并启用。
2. 按规范放置角色锚点（`anchor.stand.*`、`anchor.seat.*`）、镜头（`camera.*`）与可点击物体（`clickable.*`）。
3. 导出为 `.glb`（或参考 `showcase-work/midnight-workroom/blender/midnight_workroom.blend` 的完整结构）。

### 2. 接入 AI 智能体（MCP 协同建模与调优）
在已安装的 `KeiDesktop` 目录中双击 **`Kei Studio を AI につなぐ.cmd`**，即可自动生成带本机绝对路径的 MCP 配置：

- **Claude Code**：
  ```bash
  claude mcp add kei-studio -- "<KeiDesktop>\runtime\node\node.exe" "<KeiDesktop>\scripts\kei-studio-mcp.mjs"
  ```
- **Codex (`~/.codex/config.toml`)**：
  ```toml
  [mcp_servers.kei-studio]
  command = "<KeiDesktop>\\runtime\\node\\node.exe"
  args = ["<KeiDesktop>\\scripts\\kei-studio-mcp.mjs"]
  ```

### 3. 在 Kei Studio 中使用 3D Mark / Remark 精准返工
1. 在 **Kei Scene / Model / Render** 中点击右上角 **「● 标注」**，直接在 3D 视口上使用 **点位 / 框选 / 自由圈选 / 箭头 / 线条 / 文字**（7 色可选）标出问题并写下修改要求。
2. 系统自动记录 3D 世界坐标、命中的骨骼/家具部件名，并自动渲染 **全景图 + 局部特写图**。
3. 点击 **「交给 AI 助手」**，Codex / Kei Agent 会通过 `mark_list` / `mark_get` 自动读取你的 3D 标注与截图，修改 Blender 源码、重导 GLB/VRMA 并调用 `mark_resolve` 回复修正说明（图钉自动亮起绿色 `✓`）。
4. 若视觉效果仍未达标，在标注卡片上点击 **「尚未修好…」** 写下补充返工意见即可发起下一轮 **Remark**；确认满意后点击 **「已修好」** 结案并一键同步到 Kei Desktop！

### 4. 视频动捕生成 VRMA（可选）
`sdk/samples/mocap/` 与 **Kei Model** 界面内置支持从普通短视频提取骨骼动作并导出为 `.vrma`，可直接绑定到任意场景演出动作中。

---

## 📚 核心文档导航

- 3D 标注返工协议：[docs/sdk/STUDIO-MARKS.md](./docs/sdk/STUDIO-MARKS.md)
- MCP 工具集规范：[docs/sdk/STUDIO-MCP.md](./docs/sdk/STUDIO-MCP.md)
- 内容素材包规范：[docs/sdk/CONTENT.md](./docs/sdk/CONTENT.md)
- 打包与分享指南：[docs/sdk/STUDIO-PACKAGE.md](./docs/sdk/STUDIO-PACKAGE.md)
- 自定义插件开发：[docs/sdk/STUDIO-PLUGINS.md](./docs/sdk/STUDIO-PLUGINS.md)
