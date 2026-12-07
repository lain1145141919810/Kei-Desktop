# 仕上げ（P5）と、ロードマップ全体の状況

2026-12-04。`STUDIO-ARCHITECTURE.md` の P5 と、P0〜P5 のまとめです。

## P5 でしたこと
- **Studio と Kei で同じ絵になるかの検査**（`light-tools/run/wysiwyg.mjs`）：同じ作品を2通りに描き、画素で比べます。
  - **2通りの描き方**：
    - Kei Desktop と同じ描き方：Studio モードではない `content.js`。演出は Kei 本物の `activity.js`・`bindings.js` が、活動（読書を開いている）から選びます。
    - Kei Studio の撮影の窓の描き方：Studio モードの `content.js` と `capture.js`。
  - **結果**：配置を変えた図書館で読書するケイは、差の平均 0.01、32 を超える差の画素が 0.02%（手と本のわずかな揺れ）で、同じ絵でした（`images/p5-same-picture.png`）。
  - **分かったこと**：最初に比べたときは、大きな差が出ました。描き方の違いではなく、Kei では活動がないと演出が始まらないためでした。Studio の撮影は演出を指定して撮るので、Kei で同じ姿を見るには、その演出を活動に紐づけてください（Kei Scene の「このとき、ケイは」）。
- **CLI**（`scripts/kei-studio.mjs`）：
  - 確かめる：`validate`・`room`・`reconcile`・`character`
  - パッケージ：`build`・`builds`・`install`・`rollback`（`install`・`rollback` は Studio の承認待ち）
  - そのほか：`clip-export`・`workflows`・`workflow`・`workflow-start`
- **自分の作業手順の型**：プロジェクトに `wftemplate` のエンティティを置くと、標準の型と並んで選べます。型は `{ title, steps: [{ id, title, goal, gates, review }] }` です。プロジェクトのファイルなので、Git やパッケージで共有できます。
- **Kei での確認**：公式シネマティックなど Kei だけの見え方は、今までどおり各画面の「Kei で確認」で、Kei Desktop の画面で見ます。保存せずに一時的に見せる受け口は作りませんでした。今の「Kei で確認」で足り、受け口を増やすと Kei Desktop を複雑にするためです。

## ロードマップの状況
| 段階 | 状況 | 文書 |
|---|---|---|
| P0 基盤（Core・Command Bus・Undo・プロジェクトフォルダ・Kei との安全な同期） | 済 | `STUDIO-CORE.md` |
| P1-1 外部エージェント（`kei-studio-mcp`・描画ワーカー） | 済 | `STUDIO-MCP.md` |
| P1-2 部屋の配置（家具・物・場所、重なり、オーバーレイ） | 済 | `STUDIO-LAYOUT.md` |
| P1-3 パッケージ・戻せる導入・クリックできる置いた物 | 済 | `STUDIO-PACKAGE.md` |
| P2 ポーズ・キーフレーム → VRMA、骨格の指紋、照合、Blender との往復 | 済（Blender での動作は未確認） | `STUDIO-POSE.md` |
| P3 内蔵エージェント・外部の MCP・作業手順 | 済（本物の LLM では未確認） | `STUDIO-AGENT.md` |
| P4 歩ける範囲・Play-in-Editor・揺れと見た目・接点 | 済 | `STUDIO-LAYOUT.md`・`STUDIO-POSE.md`・`STUDIO-MCP.md` |
| P5 同じ絵の検査・CLI・手順の型 | 済 | この文書 |

## 設計から変えたこと（理由つき）
- **TypeScript・MCP SDK・npm のパッケージは使わなかった**：Kei は Windows でソースのまま動くので、ビルドの手順と依存を増やしませんでした。MCP（stdio）・JSON-RPC・LLM の接続口・VRMA の書き出し・経路探索は、自分で書いています。
- **ナビメッシュ（Recast）の代わりに 10 cm の格子と A***：同じ理由（WASM の依存を増やさない）です。部屋の大きさでは十分速いです（8 m 四方で 6400 マス）。
- **部屋の配置は、プロジェクトではなく作品の中に入れた**：Kei Desktop がすでに読んでいる作品のファイルに入るので、受け口を増やさずに Kei に届き、`.keiwork` やパッケージにもそのまま入ります。
- **パッケージ（形式 3）は配る形**：P0 から Studio の作品は Kei にすぐ届いているので、Kei への反映ではなく、配って受け取る形と、戻せる導入にしました。

## 確かめていないこと（Windows で見てほしいこと）
- Kei Studio の画面全体（この環境では Chromium を起動できません）
  - 上の帯の矢印、承認の知らせ、配置のドラッグ、ポーズのハンドル、Agent の画面
- Electron の `utilityProcess`、名前付きパイプ、見えない窓での撮影、`--headless`、MediaRecorder の動画
- 本物の LLM（Claude・OpenAI・Gemini・ローカル）、本物の外部 MCP（Blender MCP など）、Windows の鍵保管（DPAPI）
- Blender（`kei_bridge.py`・Kei Scene Tools 1.1）。bpy をこの環境に入れることが許されず、構文の確認だけです。
- 揺れの骨（SpringBone）を持つ本物の VRM での揺れの調整
- Kei Model で作った動きを、Kei の会話中の身振り（HAST-SEC の 20 Hz の経路）に使う受け口（まだありません）
