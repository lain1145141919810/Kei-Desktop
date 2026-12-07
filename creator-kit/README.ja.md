<div align="center">

# 🛠️ Kei Studio フルパイプライン制作キット / Creator Kit

**[简体中文](./README.md)** · **[日本語](./README.ja.md)** · **[メイン README へ戻る](../README.ja.md)**

</div>

**Kei Creator Kit** は、3D モデラー・テクニカルアーティスト・AI 協調開発者向けの**独立フルパイプライン制作キット**です。**Blender モデリング → 動画モーションキャプチャ／VRMA 出力 → GLSL カスタムシェーダー → Kei Studio 3D マーク／リマーク返工 → Codex / Claude Code MCP 自動連携 → 作品パッケージ配布** まで一気通貫で構築できます。

---

## 📂 キット構成

```text
creator-kit/
├── sdk/
│   ├── blender/
│   │   ├── kei_scene_tools.zip        # Blender アドオン（アンカー・カメラ・クリック対象を規約どおり出力）
│   │   ├── kei_scene_tools/           # Blender アドオンソース
│   │   └── kei_bridge.py              # Blender 実行・AI スクリプト連携ブリッジ
│   ├── generic-renderer/              # Universal Renderer（Three.js + Three-VRM）ソース＆ビルド設定
│   └── samples/                       # 手続き型ルーム・モーション・動画から VRMA 生成（mocap）見本
├── samples/content/                   # 公式サンプル素材パッケージ 6 種
├── showcase-work/
│   └── midnight-workroom/             # 🏆 実機完成サンプル「深夜のワーク＆レコードスタジオ v1.0.3」
│       ├── blender/midnight_workroom.blend       # Blender 原本ファイル
│       ├── package/me.studio-59a27fe2/           # GLB・VRMA 5種・カスタム GLSL 2種を含む完成パッケージ
│       ├── midnight-workroom-v1.0.3.zip          # Kei Studio / Desktop へそのまま導入可能な ZIP
│       └── companion-plugin/me.workboard.zip     # 連動プラグイン「作業スプリント＆デスクボード」
├── mcp/
│   └── kei-studio-mcp.mjs             # Kei Studio MCP サーバー（stdio、Codex / Claude Code 対応）
└── docs/
    ├── guide/                         # クリエイター向け使い方ガイド
    └── sdk/                           # 技術仕様一式（CONTENT / STUDIO-MARKS / STUDIO-MCP / WORKFLOW 等）
```

---

## 🚀 制作ワークフロー

### 1. Blender で部屋・アンカー・カメラを作成
1. Blender の **Edit → Preferences → Add-ons → Install from Disk** から `sdk/blender/kei_scene_tools.zip` を導入します。
2. 立ち位置・座り位置（`anchor.*`）、カメラ（`camera.*`）、クリック可能オブジェクト（`clickable.*`）を配置し、`.glb` で書き出します（`showcase-work/midnight-workroom/blender/midnight_workroom.blend` を実例として参照可能）。

### 2. Codex / Claude Code を MCP で接続
`KeiDesktop` フォルダの **`Kei Studio を AI につなぐ.cmd`** を実行すると、お使いの環境に合わせた MCP 登録コマンドが表示されます：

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

### 3. Kei Studio の 3D マーク／リマークで的確にブラッシュアップ
1. **Kei Scene / Model / Render** の右上 **「● マーク」** から、3D 画面上に直接 **ピン・囲み・フリーハンド・矢印・直線・文字**（7 色）で修正箇所を指示します。
2. 3D ワールド座標・ヒット部位名に加え、全景とクローズアップ画像が自動添付されます。
3. **「エージェントに頼む」** を押すと AI が `mark_list` / `mark_get` で内容を読み取り、修正後に `mark_resolve` で回答を返します（ピンに緑の `✓` が付きます）。
4. 納得できなければ **「まだ直っていない…」** からリマークで再修正を指示でき、確認が終わったら **「直っている」** でクローズして Kei Desktop へ反映できます。

---

## 📚 リファレンスドキュメント

- 3D マーク仕様：[docs/sdk/STUDIO-MARKS.md](./docs/sdk/STUDIO-MARKS.md)
- MCP ツール仕様：[docs/sdk/STUDIO-MCP.md](./docs/sdk/STUDIO-MCP.md)
- コンテンツ規約：[docs/sdk/CONTENT.md](./docs/sdk/CONTENT.md)
- パッケージ配布：[docs/sdk/STUDIO-PACKAGE.md](./docs/sdk/STUDIO-PACKAGE.md)
- プラグイン制作：[docs/sdk/STUDIO-PLUGINS.md](./docs/sdk/STUDIO-PLUGINS.md)
