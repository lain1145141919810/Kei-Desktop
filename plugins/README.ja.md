<div align="center">

# 🧩 Kei Desktop プラグインコレクション / Plugins Collection

**[简体中文](./README.md)** · **[日本語](./README.ja.md)** · **[メイン README へ戻る](../README.ja.md)**

</div>

このフォルダには **Kei Desktop v1.0.0** 向けの **全 12 種類の独立プラグイン** を収録しています。本体とは完全に分離されており、最小権限モデルで安全に導入・有効化できます。

---

## 📦 導入方法

### 方法 1：全プラグインを一括導入（おすすめ）
1. [GitHub Releases](https://github.com/lain1145141919810/Kei-Desktop/releases) から **`KeiDesktop-Plugins-v1.0.0.zip`** をダウンロードして展開します。
2. 展開したフォルダ内の **`Install-All-Plugins.cmd`** をダブルクリック（または **`Kei Setup.cmd`** へ ZIP をドラッグ＆ドロップ）します。
3. **Kei Desktop → 右上「操作」→「管理」→「プラグイン」** を開き、必要な権限を許可して有効化してください。

### 方法 2：必要なプラグインだけ個別に導入
1. **Kei Desktop → 管理 → プラグイン** を開きます。
2. **「プラグインをインストール…」** から任意の `.zip`（例：`kei.music.zip`）を選択します。
3. 権限を確認・許可して有効化すると、再起動なしですぐ使えます。

---

## 📋 全 12 プラグイン一覧

| プラグイン ID | 名称 | バージョン | 概要 | 権限 |
| :--- | :--- | :---: | :--- | :--- |
| `kei.windows-tts` | **Windows SAPI Speech (TTS)** | `1.0.0` | 設定不要で使える Windows 標準音声合成 | `model.provide.tts` |
| `kei.gsv-tts` | **Local GPT-SoVITS (TTS)** | `1.0.0` | ローカル GPT-SoVITS API 連携で高品質なキャラ音声を合成 | `model.provide.tts` |
| `kei.sensevoice-asr` | **SenseVoice ONNX (ASR)** | `1.0.0` | オフライン音声認識（`F10` 音声入力＋別売 VoicePack 対応） | `model.provide.asr` |
| `kei.openai-compat-models` | **OpenAI 互換モデルプロバイダー** | `1.0.0` | OpenAI 互換 API 経由で TTS / ASR / Vision / Embedding を利用 | `model.provide.*` |
| `kei.hastsec` | **HAST-SEC 身体モーション** | `0.2.0` | 会話の感情に合わせたリアルタイム全身 VRM ポーズ生成 | `hastsec.*` |
| `kei.observation` | **画面観察** | `0.1.0` | `Ctrl+Alt+S` で画面を共有し、作業内容を見ながら会話 | `observation.*`, `vision.describe` |
| `kei.focus` | **集中タイマー** | `0.1.1` | ポモドーロ・集中管理とキャラクター演出の連動 | `focus.*` |
| `me.workboard` | **作業スプリント＆デスクボード** | `1.0.0` | スプリント管理パネル。「深夜のワーク＆レコードスタジオ」と連動 | `workboard.*`, `character.stage`, `companion.*` |
| `kei.music` | **ミュージック** | `1.3.0` | 音楽再生に連動してヘッドフォン装着・リズム揺れ・ひとこと反応 | `music.*`, `character.stage`, `companion.*` |
| `kei.bilibili` | **Bilibili** | `1.0.0` | Bilibili 閲覧・検索・MCP ツール連携・同時視聴リアクション | `bili.*`, `mcp.call`, `companion.*` |
| `kei.render-blender` | **Blender レンダラー（見本）** | `1.0.0` | Render API v2 見本：Blender Cycles で静止画レンダリング | `render.scene`, `blender.render` |
| `kei.render-plan` | **見取り図レンダラー（見本）** | `1.0.0` | Render API v2 軽量見本：3D 部屋を 2D 平面図で描画 | `render.scene` |

---

## 💡 補足ガイド

- **オフライン音声認識（`kei.sensevoice-asr`）**：Releases から `KeiDesktop-VoicePack-v1.0.0.zip` をダウンロードし、`KeiDesktop\assets\sensevoice-int8\` へ展開（または `Kei Setup.cmd` で導入）してください。
- **権限の安全性**：すべてのプラグインは無効状態で導入され、ネットワーク通信や外部コマンド実行などは管理画面で明示的に許可するまで動作しません。
