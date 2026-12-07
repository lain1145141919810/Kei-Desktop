# 借物表与第三方声明 / Third-Party Notices

本项目自有代码使用根目录 [MIT License](./LICENSE)。第三方代码、SDK、运行时组件、角色模型、场景、音视频、字体与外部模型权重继续遵循各自许可。MIT 授权仅覆盖贡献者有权授权的部分。

---

## 核心运行时与开源依赖

| 项目或组件 | 来源 / 仓库 | 许可与用途 |
|---|---|---|
| **Electron** | [electron/electron](https://github.com/electron/electron) | MIT · 跨平台桌面渲染外壳与主进程运行时 |
| **Node.js** | [nodejs/node](https://github.com/nodejs/node) | MIT · 本地脚本、MCP Server 与 Kei Studio Core 运行时 |
| **Python / FastAPI / Uvicorn** | [fastapi/fastapi](https://github.com/fastapi/fastapi) | PSF / MIT / BSD · 本地插件宿主（`host/`）与模型路由服务 |
| **Three.js & @pixiv/three-vrm** | [mrdoob/three.js](https://github.com/mrdoob/three.js) / [pixiv/three-vrm](https://github.com/pixiv/three-vrm) | MIT · Universal Renderer 3D 房间与 VRM 1.0 / VRMA 角色动画渲染 |
| **Model Context Protocol (MCP) SDK** | [modelcontextprotocol](https://github.com/modelcontextprotocol) | MIT · Kei Studio MCP Server 及桌面端外部 MCP 工具集成 |
| **sherpa-onnx & SenseVoice** | [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) / [FunAudioLLM/SenseVoice](https://github.com/FunAudioLLM/SenseVoice) | Apache-2.0 · 可选本地离线语音识别（ASR）插件与模型包 |
| **HAST-SEC** | [lain1145141919810/HAST-SEC](https://github.com/lain1145141919810/HAST-SEC) | 实时角色情绪与物理动作求解资产 |
| **GPT-SoVITS** | [RVC-Boss/GPT-SoVITS](https://github.com/RVC-Boss/GPT-SoVITS) | MIT · 可选本地角色语音合成（TTS）插件接口 |
| **Live2D Cubism Core / Framework** | [Live2D](https://www.live2d.com/) | Live2D 角色渲染支持；遵循 Live2D 原厂许可条款 |
| **Codex CLI / Claude Code / DSH** | [openai/codex](https://github.com/openai/codex) 等 | 可选外部 AI 执行器与协作智能体，遵循各提供方服务条款与许可 |
| **Git for Windows** | [git-for-windows/git](https://github.com/git-for-windows/git) | GPLv2 · 便携运行时内嵌工具 |
| **Inno Setup** | [jrsoftware/issrc](https://github.com/jrsoftware/issrc) | Inno Setup License · Windows 统一双语安装包构建工具 |

---

## 角色、场景与美术素材声明

| 素材 | 说明与权利归属 |
|---|---|
| **Kei 角色模型、表情、动作与开场素材** | 本作品为《碧蓝档案 / Blue Archive》非公式同人二次创作。原角色版权归 Nexon Games / Yostar 等原权利人所有；角色模型与相关素材不纳入自有代码 MIT 授权，严禁用于商业用途。 |
| **项目标志与 6 套应用图标** | `Kei Desktop` 图标基于项目拥有者提供的凯伊 Q 版改绘（保留夕阳、俯身微笑与光环特征）；`Kei Studio` / `Kei Model` / `Kei Scene` / `Kei Render` / `Kei Agent` 为 v1.0.0 全新原创配套图标。 |
| **深夜工作＆黑胶录音室（`me.studio-59a27fe2` v1.0.3）** | 由项目作者 Lain 联合 Kei Studio 3D Mark / Remark 工作流原创制作，其程序化房间、动作与着色器文件按 `CC0-1.0` 收录为官方示例作品。 |
| **实机演示截图（`docs/showcase/`）** | 均采集自 v1.0.0 Windows Electron 实机运行画面（不含任何个人隐私或密钥）；截图中出现的角色素材权利仍归各原权利人。 |

如有署名遗漏、来源核实或权利调整需求，请通过仓库 Issue 联系维护者。
