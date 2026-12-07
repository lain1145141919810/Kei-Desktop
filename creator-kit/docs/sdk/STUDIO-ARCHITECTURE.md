# Kei Studio 2 — 全体アーキテクチャ再設計

2026-12-03。`kei-studio`（いまの Kei Studio S1〜S6）に、次の5つを加える前提で、全体をゼロベースで設計し直した案です。

- 3D の直接編集
- 内蔵エージェントによる一気通貫の制作
- 外部エージェント向け MCP サーバー
- Blender / VRM 上級者向けの非破壊ワークフロー
- `kei-desktop` への反映

**状況（2026-12-04）**：§7 はすすめのとおりに決まりました。**P0（基盤）は実装済み**で、中身と残したことは `STUDIO-CORE.md` にあります。P1 は3回に分けます：P1-1 外部エージェント（`kei-studio-mcp`・描画ワーカー、**済**、`STUDIO-MCP.md`）、P1-2 部屋の直接編集とオーバーレイ（**済**、`STUDIO-LAYOUT.md`）、P1-3 形式 3 と反映（**済**、`STUDIO-PACKAGE.md`）。**P1 はここまでで済み**。P2〜P5 も済み（まとめと、確かめていないことは `STUDIO-FINISH.md`）。P0 は、ビルドの要らない JavaScript で書きました（TypeScript は P1 から）。

関連：`DESIGN.md`（共通の型）、`STUDIO.md`（S1〜S6 の現状）、`CONTENT.md`（形式 2）。

---

## 0. 結論（要点10個）

1. **プロジェクトの正は1か所。** 新しく作る「Studio Core」（UI のない Node プロセス）が、プロジェクトの状態を1つだけ持ちます。GUI・内蔵エージェント・外部エージェント（MCP）・Blender のどれも、状態を直接書きません。**型の決まったコマンド**を Core に送り、Core が検証・適用・記録・配信します。
2. **元のファイルは書き換えません（オーバーレイ方式）。** `.vrm`・`.glb`・`.blend` は読むだけです。Studio で決めたことは、プロジェクトの JSON（オーバーレイ）に入ります。対象はアンカー・配置・装着・アクションの紐づけ・表情の対応・SpringBone の調整などです。S5 の「部屋の GLB に場所を書き込む」方式（`glb-edit.js`）はやめます。
3. **紐づけは論理 ID で行います。** 元のファイルの中の物は、ファイルのハッシュではなく次の順で見つけます。
   - Blender のカスタムプロパティ `kei_id`（glTF の `extras` に残ります）
   - VRM ヒューマノイドの骨の名前・表情のプリセット名
   - ノードのパス

   Blender や外部ツールで書き出し直しても、紐づけは消えません。見つからなくなったものは「迷子」として残し、勝手に消しません。
4. **編集するプロジェクトと、Kei に入れるパッケージを分けます。** Studio はプロジェクトフォルダを編集します（Git で管理しやすい形）。Kei Desktop が受け取るのは、ビルドして検証した**実行用パッケージ**（`kei-content` 形式 3）だけです。いまのように、両方のアプリが `data/content` を直接共有して書き合う形はやめます。
5. **見た目と動きのズレをなくすため、同じコードを使います。** レンダラー・ソルバー（IK・握り・着座・視線・経路）・インタラクションの実行部を、共通のパッケージにします。Studio と Kei Desktop は同じ版を読み込みます。対象は汎用レンダラー（Universal）です。公式シネマティックは対象外で、「Kei で確認」で見ます。
6. **MCP の内向きと外向きを分けます。**
   - **MCP Client Hub**：Blender MCP など外部の制作ツールを呼びます。結果は必ず「受け入れ箱」と検査を通してからプロジェクトに入ります。
   - **`kei-studio-mcp`**：外部エージェントを受け入れます。Core のコマンドを、権限の範囲（スコープ）つきで公開します。
7. **内蔵エージェントも外部エージェントも、同じ道具を使います。** 内蔵エージェントは、`kei-studio-mcp` と同じ道具一式をプロセス内で呼びます。実装は1つです。
8. **人とエージェントの分担は「固定（ピン）」と「確認点」で決めます。**
   - 人が手で直した値は自動で固定され、エージェントは確認なしに上書きできません。
   - 削除・元ファイルの変更・スクリプト実行・Kei への反映は、必ず人の承認を待ちます。
9. **作業手順（ワークフロー）は再開できる段階の並びです。** 各段階には、入力・出力・自動検査・人の確認があります。各段階の終わりにチェックポイントを作り、そこへ戻れます。
10. **作る順番：先に Core と MCP サーバー、内蔵エージェントは後。** Claude Code や Codex はもうあるので、MCP サーバーができた時点でエージェントによる制作が始められます。内蔵エージェントは同じ道具の上に後から載せます。

---

## 1. 現状と、作り直す理由

| いまの作り（S1〜S6） | 新しい要件とぶつかる点 |
|---|---|
| Kei と Studio が `data/content` と `user/*.json` を直接共有し、フォルダの監視で同期（後から書いた方が勝つ） | 4つの操作元が同時に書くと、変更が消える。Undo/Redo も変更履歴もない |
| 画面（Model・Scene・Render）がそれぞれ自分の状態を持ち、IPC でファイルを読み書きする | エージェントや MCP から同じ操作を呼べない（操作が UI のコードの中にある） |
| 部屋の場所は GLB の `anchor.*` ノードに書く（`glb-edit.js`） | Blender で書き出し直すと消える、または Blender 側の変更とぶつかる |
| HAST のモーションは `modelFingerprint`（ファイルのハッシュ）で紐づく | VRM を書き出し直すだけで紐づけが切れる |
| 作品（work）は「活動 → 演出」「役割 → 機能」の表 | キャラクター × アイテム × 位置の接点、条件、状態の変化、複数のアクションを表せない |
| 汎用レンダラーは Studio と Kei で同じ bundle だが、動き・座る位置は演出の数値に書く | 着座の高さ・握る位置・経路をその場で解く共通の部品がない |
| Studio には AI ホストがない | 内蔵エージェント・MCP Client を置く場所がない |

**そのまま使うもの**（作り直した形で入れます）：
- 共通の型（体・場所・手・役割・活動）
- 汎用レンダラー 2.0（層・見た目のパイプライン）
- `ContentLibrary` の検査・zip・版の規則
- Kei Scene Tools（Blender アドオン）
- `mocap.js`（動画からモーション）
- `kei.render-blender` の常駐 Blender サーバー
- 描画の検証環境（`light-tools/run`）

---

## 2. 全体アーキテクチャ

### 2.1 層の構成

```
┌──────────────────────────────── 操作元（クライアント）────────────────────────────────┐
│ ① Studio UI（Electron）    ② 内蔵エージェント   ③ 外部エージェント     ④ Blender / 外部ツール │
│  Model・Scene・Agent・      （Core 内で動く）    Claude Code・Codex     Kei Bridge アドオン、   │
│  Workflow の各画面                              （MCP）                ファイル監視、CLI        │
└─────┬───────────────────────────┬───────────────────┬────────────────────┬─────────────┘
      │ JSON-RPC（MessagePort）   │ プロセス内呼び出し │ MCP（stdio／HTTP） │ ローカルソケット・ファイル
┌─────▼───────────────────────────▼───────────────────▼────────────────────▼─────────────┐
│                          Studio Core（UI なしの Node プロセス、1プロジェクトに1つ）       │
│ ┌ 入口 ───────────────────────────────────────────────────────────────────────────────┐ │
│ │ Session（誰が・どの権限で）  ·  kei-studio-mcp サーバー  ·  Bridge サーバー  ·  CLI     │ │
│ └──────────────────────────────────────┬────────────────────────────────────────────┘ │
│ ┌ Command Bus ─────────────────────────▼────────────────────────────────────────────┐ │
│ │ 検証（スキーマ・権限・ピン）→ トランザクション → 適用 → 逆操作の記録 → 変更を配信  │ │
│ │ Undo/Redo（操作元ごと）·  チェックポイント  ·  承認待ちの提案                       │ │
│ └──────────────────────────────────────┬────────────────────────────────────────────┘ │
│ ┌ プロジェクトのモデル ───────────────▼────────────────────────────────────────────┐ │
│ │ エンティティの表（論理 ID）· 操作ログ · 照合（元ファイル ⇔ オーバーレイ）           │ │
│ └──────────────────────────────────────────────────────────────────────────────────┘ │
│ ┌ サービス ───────────────────────────────────────────────────────────────────────────┐ │
│ │ 取り込み・照合 │ 検証（衝突・互換・到達）│ ビルド・反映 │ ワークフロー実行 │ エージェント実行 │ │
│ │ MCP Client Hub │ Blender Bridge │ VRM 解析 │ 動画モーション │ 描画ワーカー（撮影・PIE）  │ │
│ └──────────────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────┬──────────────────────────────────────────────┘
                                        │ ビルド（形式 3）→ 段階的な導入 → 戻せる
┌───────────────────────────────────────▼──────────────────────────────────────────────┐
│ kei-desktop：ContentLibrary（形式 3）· 共通の実行部（@kei/runtime・@kei/solve・@kei/interact）│
│            · 機能の一覧（offers）· プレビューの受け口                                      │
└──────────────────────────────────────────────────────────────────────────────────────┘

共通のパッケージ（Studio と Desktop が同じ版を使う）
  @kei/schema    型・JSON Schema・移行（TS と Python の検証の両方に出す）
  @kei/runtime   汎用レンダラー（いまの sdk/generic-renderer を発展させたもの）
  @kei/solve     IK・握り・着座・視線・経路・衝突。決まった刻み（60 Hz）で、同じ入力なら同じ結果
  @kei/interact  きっかけ → 条件 → アクションの状態機械
```

### 2.2 各モジュールの役割

| モジュール | 役割 | いまのコードからの移り先 |
|---|---|---|
| **Session** | 接続ごとに「誰か（人・内蔵・外部 ID・Blender）」と「スコープ」を持つ。全コマンドに `actor` を付ける | 新規 |
| **Command Bus** | コマンドの登録・検証・適用。逆操作（inverse patch）を作る。トランザクション（開始・確定・中止）、変更の配信 | 新規。`glb-edit.js`・`fit.js`・`works.js` の書き込み部分はコマンドになる |
| **プロジェクトのモデル** | エンティティの表（§3）。読むだけの元ファイルの説明と、オーバーレイを合わせた「解いた状態」を出す | `content-library.js` の読み取り部分 |
| **操作ログ** | 確定したトランザクションを追記（`.kei/oplog.jsonl`）。クラッシュ後の復元、エージェントの作業の監査に使う | 新規 |
| **取り込み・照合** | 元ファイルの読み込み、`kei_id` の付与、書き出し直したときの照合レポート | `workshop.js`・`readManifest`・`checkGlb` |
| **検証** | スキーマ、互換性（骨・表情・アンカーの型）、衝突・干渉、歩ける範囲への到達、Kei Desktop の実行部の版 | `content-library.js` の互換性の確認 |
| **描画ワーカー** | 見えない Electron ウィンドウで `@kei/runtime` を動かす。多方向の撮影・短い動画・Play-in-Editor の記録 | `light-tools/run` の考え方。`stage.capture` |
| **ビルド・反映** | プロジェクト → 形式 3 のパッケージ → Kei Desktop へ段階的に導入（戻せる） | `ContentLibrary.packageZip/addZip` |
| **ワークフロー実行** | 段階・確認点・再開（§5） | 新規 |
| **エージェント実行** | LLM の接続、道具の呼び出し、画像での確認、予算と停止 | 新規（考え方は `kei_host/llm.py`・`model_providers.py`） |
| **MCP Client Hub** | 外部 MCP サーバーの設定・接続・道具の一覧・危険度・受け入れ箱 | 新規（設計は `kei_host/mcp_client` と `mcp-service.js` に揃える） |
| **Blender Bridge** | Blender のアドオンとのソケット、`.blend` を開く、保存で再取り込み、`bpy` スクリプト、ベイク | Kei Scene Tools・`mocap.js`・`render-blender/server.py` |
| **VRM 解析** | ヒューマノイド・SpringBone・MToon・表情の読み取り、VRM 0 → 1 の正規化、オーバーレイの焼き込み | `model.js` の確認、`fit.js` の表情の対応 |

### 2.3 フロントエンドと Core のやりとり

- **プロセス**：Electron の main が Core を `utilityProcess` として起動し、UI のウィンドウと `MessagePort` でつなぎます。CLI や MCP からは、Core が開くローカルソケット（Windows は名前付きパイプ `\\.\pipe\kei-studio-<プロジェクト>`）に入ります。プロジェクトごとにロックファイルがあり、Core は1つしか動きません。
- **プロトコル**：JSON-RPC 2.0。
  - 要求：`command.apply`・`query.*`・`tx.begin/commit/abort`・`history.undo`…
  - 通知：`state.patch`（版つきの JSON Patch）・`presence`・`job.progress`・`approval.request`
- **版**：プロジェクト全体の版（`rev`）と、エンティティごとの版。コマンドには `baseRev` を付けます。ほかの誰かが先に同じエンティティを変えていたら、`conflict`（いまの値つき）で断ります。後から書いた方が黙って勝つことはありません。
- **ドラッグ中の扱い（60 fps の操作）**：
  - ドラッグ中の値は「仮の値」として UI の中だけで動かします。Core へは `presence` として約10回／秒で送り、ほかの画面とエージェントにはプレビューとして見せます。
  - 手を離したときに、コマンドを1つ確定します。Undo はこの1つ単位です。
  - ドラッグ中は、そのエンティティに短い「編集中」の印が付きます。エージェントの書き込みは `busy` で待たされます。
- **ほかのアプリとの同期**：Kei Desktop とは、反映（§3.6）とプレビューの受け口（§3.7）だけでつながります。互いのファイルを監視し合う形はやめます。

### 2.4 Command Bus の決まり

```ts
// コマンドの形（すべての操作元で共通）
{ type: "scene.placement.move", target: "kid:01JF…", args: { position: [1.2, 0, -0.4], snap: "floor" },
  baseRev: 412, actor: "user" | "agent:internal/run-7" | "mcp:claude-code" | "bridge:blender" , reason?: "…" }
```

- **コマンドは登録制です。** 各コマンドが持つもの：入力のスキーマ、必要なスコープ、危険度（`safe`・`destructive`・`external`・`exec`）、適用、逆操作。UI のボタンも MCP の道具も、この登録表から作ります。
- **トランザクション**：
  - 複数のコマンドを全部適用するか、何も適用しません。
  - 途中で検証に失敗したら、全部戻します。
  - エージェントの1回の作業は、1つのトランザクションか、名前の付いたチェックポイントの範囲にまとめます。
- **Undo/Redo**：
  - 操作元ごとに履歴を持ちます。人の Ctrl+Z は人の操作だけを戻します。
  - 戻す操作のあとに、ほかの操作元が同じ値を変えていた場合は、戻さずに理由を出します（戻すと相手の作業を壊すため）。
  - エージェントの作業は、トランザクション単位でまとめて戻せます。
- **ピン（固定）**：人が UI で直したプロパティには `pinnedBy: user` が付きます。エージェントのコマンドがピンの値を変えるときは、承認待ちの提案になります。ピンは UI で外せます。
- **承認待ちの提案**：`destructive`・`external`・`exec` のコマンドと、ピンを越えるコマンドは、適用されずに提案として保留されます。提案には差分・画像・理由が付きます。人が Studio の画面で承認すると適用されます。MCP のクライアントが elicitation に対応していれば、そちらでも承認できます。

### 2.5 推奨する技術

| 部分 | 推奨 | 理由・代わり |
|---|---|---|
| アプリ | Electron（いまのまま） | Kei と同じ配布物。描画ワーカーも同じ Chromium |
| 言語 | **TypeScript**（新しいモジュールから。既存の JS は JSDoc ＋ `tsc --checkJs` で段階的に） | スキーマの型を Core・UI・MCP で共有できる |
| スキーマ | TypeBox か Zod → JSON Schema（Python のホスト側は `jsonschema` で同じものを検証） | 1つの定義から TS の型と JSON Schema の両方 |
| 3D | three.js（いまの r18x）＋ `@pixiv/three-vrm`・`three-vrm-animation` | いまのまま |
| ギズモ | three の `TransformControls` を土台に、スナップ・軸の制限・数値入力を付けた自作のもの | 標準のものはスナップの面と IK のハンドルが足りない |
| レイキャスト・干渉 | `three-mesh-bvh` | 速く、WASM が要らない |
| 歩ける範囲 | `recast-navigation-js`（Recast/Detour の WASM） | Studio で焼いて、Kei で同じライブラリで経路を出す |
| IK | `@kei/solve` に自作：腕と脚は2本の骨の解析解、背骨と首は FABRIK、視線は首と目の配分 | 小さく決定的。HAST-SEC の関節の範囲（`arms.mjs` の limiter）を使い回す |
| MCP | 公式の `@modelcontextprotocol/sdk`（TypeScript）を、サーバーとクライアントの両方に | stdio と Streamable HTTP、elicitation |
| LLM | Core に薄い共通の接続口：OpenAI 互換（LM Studio・Ollama・vLLM を含む）・Anthropic Messages・Gemini。画像入力と道具の呼び出しを揃える | 大きなフレームワークに縛られない。鍵は OS の鍵保管（Electron `safeStorage`）に名前で保存 |
| 操作ログ | JSON Lines と、定期的なスナップショット | 中身が読める・Git の外 |
| Blender | Kei Scene Tools を「Kei Bridge」に広げる：保存のフック、ソケット、操作。重い処理は `blender -b` を別に起動 | Blender 4.2 以降、VRM Add-on |
| テスト | node:test ＋ jsdom（いまのまま）、描画は `light-tools/run` の Mesa 検証環境 | 同じプロジェクトを Studio と Desktop の実行部で描いて、画素の差を比べる |

---

## 3. プロジェクトの構成とアセット契約

### 3.1 プロジェクトフォルダ（Git で管理できる形）

```
library-room.keiproj/
  kei.project.json            プロジェクトの説明：id・スキーマの版・対象の Kei の版・元ファイルの一覧
  sources/                    元ファイル（Studio は読むだけ。大きいものは Git LFS をすすめる）
    characters/kei.vrm
    rooms/library.blend       Blender で開く元
    rooms/library.glb         書き出し（Bridge が保存のたびに作る）
    motions/sit-read.vrma
    props/book.glb
  entities/                   1つのエンティティに1つの JSON（差分が読みやすい、ぶつかりにくい）
    characters/kei.json       キャラクター：元ファイル・表情の対応・SpringBone の調整・MToon の調整
    props/book.json
    rooms/library.json        部屋：元ファイル・家具ノードの紐づけ・歩ける範囲の設定
    placements/…json          配置：何を・どこに（ワールド座標か、骨に付けるか、ほかの物に付けるか）
    anchors/…json             場所：型・親・位置のずれ・接点
    interactions/…json        キャラクター × アイテム × 位置
    bindings/…json            きっかけ → アクション
    clips/…json               Studio で作ったポーズ・キーフレーム（ヒューマノイドに正規化）
    looks/…json  cameras/…json
  workflows/
    templates/…json           自分用の作業手順
    runs/<id>.json            実行の記録（再開用。Git に入れるかは選べる）
  inbox/                      外部ツールや MCP が作った物の受け入れ箱（検査前）
  .kei/                       Git に入れない：キャッシュ・サムネイル・操作ログ・ロック・照合の結果
  build/                      Git に入れない：形式 3 のパッケージ
```

- 1つのエンティティを1つの小さな JSON にするので、Git の差分とマージが読めます。キーの順番と数値の桁は Core が揃えて書きます。
- エンティティの ID は `kid`（ULID）です。人が読む名前（`slug`）は別に持ち、変えても参照は切れません。
- 既存の `kei-content` 形式 2 のパッケージや作品（`works.json`）は、「プロジェクトに取り込む」で変換します（§6 の P0）。

### 3.2 論理 ID と照合（書き出し直しても消えない仕組み）

元のファイルの中の物を指すときは、**セレクター**を使います。上から順に試します。

| 対象 | 1番目 | 2番目 | 3番目 |
|---|---|---|---|
| GLB のノード（家具など） | `extras.kei_id`（Blender のカスタムプロパティ） | ノードのパス（親からの名前） | 形の特徴（三角形の数・大きさ・位置の近さ）。この場合は候補として出すだけ |
| VRM の骨 | ヒューマノイドの骨の名前（`hips`・`rightHand` …） | — | — |
| VRM の表情 | プリセット名（`happy` …）・カスタム名 | — | — |
| SpringBone | 根元の骨（ヒューマノイド名、なければノードのパス）＋鎖の順番 | — | — |
| マテリアル | 名前 | 使っているメッシュ＋番号 | — |

- **`kei_id` の付け方**：
  - Blender のアドオンが、リンクした時点で各オブジェクトに付けます。
  - Blender の外で作った GLB には、取り込み時にパスから決めた ID を付けて、オーバーレイ側に記録します。
- **照合レポート**：元ファイルが変わるたびに、次の5つに分けます。
  - 一致
  - 名前が変わった（`kei_id` で見つかった）
  - 候補あり（人の確認が要る）
  - 迷子
  - 新しい物
- **迷子の扱い**：迷子のオーバーレイ（アンカー・紐づけ）は消しません。画面で「つなぎ直す」を出し、ビルドではその部分だけ外して警告します。
- **ハッシュの役割**：中身のハッシュは、キャッシュの更新と、ビルドの再現性の確認にだけ使います。紐づけには使いません。
- **キャラクターの互換性**：ファイルのハッシュの代わりに**骨格の指紋（rig signature）**を使います。中身は次のとおりです。
  - ヒューマノイドの骨の集合
  - 休みの姿勢での骨の長さの比（量子化したもの）
  - VRM の版

  HAST-SEC のモーションや、合わせ込みの値の互換性は、これで判断します。VRM をテクスチャだけ変えて書き出し直しても、互換のままです。

### 3.3 オーバーレイの原則（非破壊）

- **元ファイルは読むだけです。** Studio が `.vrm`・`.glb`・`.blend` に書くのは、次の2つだけです。
  - 「焼き込んで書き出す」：オーバーレイを含めた新しいファイルを、別名で作ります。
  - Blender Bridge 経由の書き戻し：人の承認が要ります。
- **オーバーレイが持つもの**：
  - 配置のずれ（元のノードからの差、または新しい配置）
  - アンカー：親ノードのセレクター＋相対位置。親の家具が Blender で動けば、アンカーも一緒に動きます
  - 接点、アクションの紐づけ、機能のつながり
  - 表情の対応
  - SpringBone のパラメーターの上書き
  - MToon のパラメーターの上書き
  - 部屋のレイアウトの変更（家具を動かす・消す・足す）
- **重ね方**：解いた状態 ＝ 元ファイルを読んだ結果 ＋ オーバーレイ。これは Core の照合が作り、UI・検証・ビルドはすべて同じ「解いた状態」を見ます。
- **ぶつかったとき**：Blender で家具を消し、Studio ではその家具に機能を紐づけていた場合は、迷子として残ります。勝手に別の家具に付け替えません。

### 3.4 エンティティのスキーマ（主なもの）

```jsonc
// entities/anchors/window-seat.json — 場所（スポット）
{ "kid": "01JF8Q…", "kind": "anchor", "slug": "window-seat", "type": "seat",
  "parent": { "room": "kid:room-library", "node": { "keiId": "armchair_02", "path": "Furniture/Armchair.002" } },
  "local": { "position": [0, 0.42, 0.05], "yaw": 3.14159 },
  "contacts": { "seat": [0, 0.42, 0.05], "back": [0, 0.75, -0.22], "feet": [0, 0, 0.35] },
  "approach": { "from": [0, 0, 0.8], "radius": 0.3 },        // 歩いて来る位置。歩ける範囲の上か検証する
  "camera": "kid:cam-window",
  "pins": ["local.position"] }                                  // 人が手で決めた値

// entities/placements/book-on-desk.json — アイテムの配置
{ "kid": "01JF8R…", "kind": "placement", "item": "kid:prop-book",
  "attach": { "to": "world", "surface": "desk-top", "position": [0.3, 0.76, -0.1], "rotation": [0, 0.4, 0] },
  // 骨に付けるとき: { "to": "bone", "bone": "rightHand", "grip": "kid:grip-book-right" }
  // ほかの物に付けるとき: { "to": "item", "item": "kid:placement-desk", "node": "…" }
  "collision": "box", "state": { "open": false } }

// entities/interactions/read-at-window.json — キャラクター × アイテム × 位置
{ "kid": "01JF8S…", "kind": "interaction", "slug": "read-at-window",
  "requires": { "anchor": { "type": "seat" }, "items": [{ "role": "book", "as": "book" }] },
  "body": {
    "seat":  { "anchor": "kid:anchor-window-seat", "hipHeight": "auto" },        // 自動＝ソルバーが骨格から解く
    "hands": { "left":  { "grip": "book.spine", "ik": true },
               "right": { "free": true } },                                      // HAST-SEC の身振り用に空ける
    "lookAt": { "target": "book.pages", "talk": "camera" },
    "feet":  { "plant": "anchor.contacts.feet" } },
  "motion": { "start": "kid:clip-sit-down", "loop": "kid:clip-read-loop", "end": "kid:clip-stand-up",
              "talk": { "clip": "kid:clip-sit-talk", "overlay": "right-arm" } },
  "item":   { "book": { "onStart": { "state": { "open": true } }, "onEnd": { "state": { "open": false } } } },
  "camera": "kid:cam-window", "expression": "relaxed", "physics": "seated-soft" }

// entities/bindings/book-click.json — きっかけ → アクション
{ "kid": "01JF8T…", "kind": "binding",
  "when": { "click": { "placement": "kid:placement-book" } },        // ほかに activity・near・time・state
  "if":   { "activity.not": "agent.running" },
  "do": [
    { "perform": "kid:interaction-read-at-window" },                    // 演出のアクション
    { "desktop": "open:reading" }                                       // 機能のアクション（Kei の機能）
    // プラグイン: { "desktop": "page:<プラグインID>/<ページID>" } — アプリのコードはプラグインを名指ししない
  ] }

// entities/clips/wave-01.json — Studio で作ったポーズ・キーフレーム
{ "kid": "01JF8U…", "kind": "clip", "space": "vrm-humanoid-normalized", "fps": 30, "loop": false,
  "tracks": { "rightUpperArm": { "times": [0, 0.4], "rotations": [[0,0,0,1], [0.2,0,0.6,0.77]] },
              "ik.rightHand": { "times": [0.4], "positions": [[0.35, 1.45, 0.1]], "space": "hips" } },
  "expressions": { "happy": { "times": [0, 0.3], "values": [0, 0.8] } },
  "exports": { "vrma": true, "hast20": { "mask": ["rightUpperArm", "rightLowerArm", "rightHand"],
               "triggerScenario": "あいさつで手を振るとき", "category": "greeting" } } }
```

- **アクションは2種類で、権限が違います。**
  - **演出のアクション**（`perform`・`expression`・`itemState`・`physics`・`camera`）：作品の中で閉じていて、安全です。
  - **機能のアクション**（`desktop: open:*`・`page:*`・`plugin-action:*`）：Kei の機能を動かします。導入するときに、使う機能の一覧を見せて許可をもらいます。
- **機能の名前**：いまの語（`open:sessions|focus|reading|admin`・`page:<ID>/<ページ>`・`perform:<演出>`）をそのまま使い、`plugin-action:<ID>/<動作>` を足します。どの機能が使えるかは、Kei が書く機能の一覧（いまの `offers`）で決まります。
- **ソルバーで解く値は「auto」で書きます。** 座る高さ・握る位置・視線などです。数値で固定することもできます（ピン）。auto の値は、Kei 側でもキャラクターごとに同じソルバーで解くので、キャラクターを入れ替えても合います。

### 3.5 Kei Desktop 向けのパッケージ（形式 3）

ビルドは、プロジェクト → 解いた状態 → 検証 → **形式 3**、の順に行います。

```
kei.library-room-1.2.0/
  kei-content.json     format: 3。解いた状態を平らにしたもの（kid はそのまま、slug は表示用）
  runtime.json         必要な共通の実行部の版：{ "@kei/runtime": "^3.0", "@kei/solve": "^1.2", "@kei/interact": "^1.0" }
  rooms/library.glb    元の GLB（オーバーレイの配置を焼き込むかは、ビルドの設定で選ぶ）
  rooms/library.nav    焼いた歩ける範囲（Detour のナビメッシュ）
  characters/…vrm      元の VRM。オーバーレイは JSON のまま、Kei が読み込むときに当てる
  motions/…vrma        クリップから作った VRMA
  motions/hast/…json   クリップから作った 20 Hz の JSON（HAST の身振り：mask・triggerScenario・rigSignature）
  interactions.json  bindings.json  anchors.json  looks/…
  checks.json          ビルド時の検証の結果と、撮影した確認画像の一覧
```

- **形式 2 も引き続き読めます。** 形式 3 は、形式 2 の演出（`performances`）を interaction の一種として表せます。
- **20 Hz の身振り（HAST の経路）**：いまはプラグインが `motions` を返すとき、`mask`・`triggerScenario`・`modelFingerprint`（ハッシュ）を付けています。形式 3 からは、`characterId`（論理 ID）と `rigSignature` を付けます。ハッシュは、あれば参考として扱うだけにします。
- **ライセンス**：VRM の再配布の可否（`allowRedistribution`・0.x のライセンス）を、ビルドのときに確かめます。再配布できない物は、パッケージに入れず名前と版だけを書きます（いまの `.keiwork` と同じ規則）。

### 3.6 Kei Desktop 側で必要な受け口の変更

| 変更 | 内容 |
|---|---|
| **形式 3 の読み込み** | `ContentLibrary` に形式 3 を足す。検証は `@kei/schema` の同じ JSON Schema（JS と Python の両方）で行う |
| **共通の実行部** | `stage/generic/` を `@kei/runtime`・`@kei/solve`・`@kei/interact` に置き換える。版は `runtime.json` と照らし、メジャー版が合わないパッケージは理由を出して使わない |
| **インタラクションの実行** | `bindings.js` の「活動 → 演出」「役割 → 機能」を、`@kei/interact` の「きっかけ → 条件 → アクション」に広げる。機能のアクションは、いまの `KeiBindings.actions()` に渡すだけ（機能の実装は変えない） |
| **機能の一覧** | いまの `offers` を「機能の一覧」として正式にする。`open:*`、プラグインのページと動作、活動の一覧を Kei が書き出し、Studio はそれを選択肢にする。アプリのコードはプラグインを名指ししない（いまの規則のまま） |
| **反映の受け口** | Studio のビルドを受け取り、一時フォルダで検査 → `content.json` を入れ替え → 表示中の作品を読み直す。1つ前の版を残し、「元に戻す」を出す。導入時に、使う機能のアクションへの許可を聞く |
| **プレビューの受け口**（任意） | Studio と Kei が両方起動していれば、Studio の解いた状態を Kei の画面で一時的に表示する（ローカルソケット、保存はしない）。公式シネマティックの見え方を確かめるのに使う |
| **HAST の紐づけ** | プラグインのモーションを `modelFingerprint` だけでなく `rigSignature` でも照合する（`host.py` の `motions` の検査に1項目足す） |
| **やめるもの** | Studio が `data/content/user/*.json` と `content.json` を直接書くこと（S1〜S6）。移行の期間は読むだけにする |

### 3.7 見た目と動きのズレをなくす仕組み（WYSIWYG）

1. **同じコード**：Studio の画面、Studio の描画ワーカー、Kei Desktop が、同じ版の `@kei/runtime`・`@kei/solve`・`@kei/interact` を読み込みます。ビルドに版が入り、Kei は合わないパッケージを断ります。
2. **決まった刻みで計算**：ソルバーと、インタラクションの状態機械は 60 Hz の決まった刻みで進みます。描画のコマ数（Eco の 10〜15 fps など）が変わっても、同じ時刻なら同じ姿勢になります。乱数（まばたき・揺らぎ）は、作品ごとの種から作ります。
3. **auto の値はその場で解く**：座る高さ・握る位置・視線などを、Studio でキャラクターごとの数値として焼き込みません。同じソルバーが Kei でも解きます。数値で固定したい人はピンを使います。
4. **歩ける範囲はビルドで焼く**：Studio で焼いた `.nav` を、Kei も同じ Detour で使います。家具を動かすと、Studio で焼き直しが自動で走ります（数百 ms、待たずに続けられます）。
5. **同じ絵になるかの検査**：同じプロジェクトを Studio の描画ワーカーと Kei の実行部で描いて、画素の差を比べます。CI では Mesa の検証環境で行います。差が出たら、ビルドの検証で警告します。
6. **対象外**：公式シネマティック（焼き込みの GI・専用の動き）は同じにしません。Studio は汎用レンダラーで見せ、そのことを画面に出します。シネマティックの見え方は、プレビューの受け口で Kei の画面で見ます。

---

## 4. 双方向 MCP の設計

### 4.1 境界

```
             ┌──────────────── Studio Core ────────────────┐
外部エージェント ──MCP──▶ kei-studio-mcp ──▶ Command Bus ──▶ プロジェクト
（Claude Code・Codex）     （受け入れる側）    ▲   │
                                              │   └─▶ 承認待ち ──▶ Studio の画面で人が承認
内蔵エージェント ──（プロセス内、同じ道具）───┘
     │
     └─▶ MCP Client Hub（呼ぶ側）──MCP──▶ Blender MCP・VRM の MCP・生成の MCP …
                │
                └─▶ 結果のファイル → inbox/ → 取り込みと検査 → コマンドで登録
```

- **受け入れる側**（`kei-studio-mcp`）は、Core のコマンドとクエリを公開するだけです。プロジェクトに書く経路は Command Bus しかありません。
- **呼ぶ側**（MCP Client Hub）が外部ツールから受け取った物は、直接プロジェクトに入りません。ファイルは `inbox/` に入り、取り込みの検査を通ってから、コマンド（`asset.import`）で登録されます。
- **外部エージェントが、Studio 経由で外部の MCP を呼ぶ道具は出しません。** 外部エージェントは、自分で Blender MCP などにつなげます。そうしないと権限の境界が二重になるからです。Blender と Studio をつなぐ必要があるときは、Studio の `blender.*` の道具（Bridge 経由）を使います。

### 4.2 MCP Client Hub（内蔵エージェント用）

- **設定画面**：サーバーの追加（stdio のコマンド・HTTP の URL）、接続テスト、道具の一覧、道具ごとの許可。よく使うもの（Blender MCP など）はテンプレートから1クリックで足せます。
- **秘密の値**：API キーは OS の鍵保管（`safeStorage`）に名前で置きます。設定ファイルには名前だけを書きます（Kei の `credentialRef` と同じ考え方）。
- **危険度の分類**（道具ごと。初期値は自動で推定し、人が変えられます）：

| 危険度 | 例 | 既定の扱い |
|---|---|---|
| `read` | シーンの情報を読む、画像を撮る | 確認なし |
| `generate` | モーション・テクスチャ・モデルを作る（新しいファイルを `inbox/` へ） | 確認なし。取り込みは検査を通す |
| `mutate-external` | Blender のシーンを変える | 作業ごとに1回確認。`.blend` は先に控えを取る |
| `exec` | 任意の Python を動かす（`execute_blender_code` など） | 毎回確認。コードを見せる |

- **どのエージェントがどのサーバーを使えるか**：ワークフローの段階ごとに、使える MCP サーバーと道具を決めます。たとえばモーションの段階では、モーション生成の MCP だけを使えます。
- **記録**：すべての呼び出しの入力・出力の要約・時間を、ワークフローの記録に残します。

### 4.3 `kei-studio-mcp`（外部エージェント用）

**接続**
- **stdio**：`kei-studio mcp --project <path>`。動いている Core があればそのソケットにつなぎ、なければ UI なしの Core を起動します。エージェントの設定は `claude mcp add kei-studio -- kei-studio mcp --project …` の1行です。
- **Streamable HTTP**：`127.0.0.1` だけで待ち受けます。トークンは Studio の画面で発行し、スコープと期限を付けます。

**スコープ**：`read`・`edit`・`render`・`workflow`・`import`・`blender`・`script`・`export`・`deploy`。既定は `read edit render workflow` です。`script`・`deploy` は、画面で明示的に許可しないと出ません。

**Resources**

| URI | 中身 |
|---|---|
| `kei://project` | プロジェクトの説明、元ファイル、版、未解決の照合・迷子 |
| `kei://schema/{kind}` | エンティティの JSON Schema（エージェントが正しい形で書けるように） |
| `kei://entities/{kid}` | 1つのエンティティ（オーバーレイと、解いた値の両方） |
| `kei://scene/{room}` | 部屋の解いた状態：家具・配置・アンカー・カメラ・歩ける範囲の概要 |
| `kei://character/{kid}` | 骨格・表情・SpringBone・MToon・骨格の指紋 |
| `kei://vocabulary` | 共通の語：アンカーの型・役割・活動・Kei の機能の一覧（`offers` から） |
| `kei://validation/latest` | 最後の検証の結果 |
| `kei://captures/{id}` | 撮った画像・動画（`image/png`・`video/webm`） |
| `kei://history` | 操作ログの要約・チェックポイント |
| `kei://workflow/runs/{id}` | ワークフローの状態・承認待ち |

**Tools**（主なもの）

| 分類 | 道具 | 危険度・スコープ |
|---|---|---|
| 参照 | `project_info`・`entity_query`（種類・名前・タグで探す）・`entity_get`・`scene_describe` | read |
| 編集（まとめて） | `edit_apply { commands[], dryRun?, checkpoint? }`：コマンドを1つのトランザクションで。`dryRun` で差分と検証の結果だけを返す | edit |
| 編集（よく使う形） | `pose_set`（FK の回転・IK の目標）・`expression_set`・`item_attach`・`item_place`・`room_layout_move`・`anchor_upsert`・`interaction_upsert`・`binding_upsert`・`clip_keyframe`・`look_set` | edit |
| 履歴 | `checkpoint_create`・`checkpoint_restore`・`history_undo`（その接続の作業だけ） | edit。`checkpoint_restore` は destructive |
| 検証 | `validate { scope: schema・compat・collision・reach・desktop・license }` | read |
| 描画 | `render_capture { target, angles: ["front","left","top","character-eye"…], size }`<br>`render_clip { seconds, fps≤30, camera }`<br>`play_interaction { interaction, simulate: { activity, click } }`：Play-in-Editor。姿勢・接点・衝突の記録と、何枚かの画像を返す | render |
| 取り込み | `asset_import { path }`（`inbox/` かプロジェクトの中だけ）・`reconcile_report`・`reconcile_resolve` | import |
| Blender | `blender_open`・`blender_sync`・`blender_bake { kind: motion・light・nav }`・`blender_run_script { code }` | blender。`run_script` は script（毎回承認） |
| ワークフロー | `workflow_list`・`workflow_start`・`workflow_status`・`workflow_step_complete`・`workflow_resume`・`workflow_cancel` | workflow |
| 出力 | `export_build`（パッケージを作るだけ）・`export_deploy`（Kei へ反映。承認待ち）・`desktop_status` | export／deploy |

- **画像の返し方**：撮影の道具は、MCP の画像（`image` の内容）を直接返します。動画は `kei://captures/{id}` の Resource で返し、要約として数枚のコマの画像を付けます。エージェントは自分の視覚で確かめられます。
- **破壊的な操作の確認**：削除・チェックポイントへの復元・元ファイルの書き戻し・スクリプト・反映は、すぐには適用されず `{ status: "pending_approval", proposal: "<id>", diff, preview }` を返します。
  - Studio の画面に承認の知らせが出ます。
  - クライアントが elicitation に対応していれば、その場で聞きます。
  - エージェントは `workflow_status` か `proposal_wait` で結果を待ちます。
- **戻す仕組み**：外部エージェントの接続ごとに、自動でチェックポイントを作ります。画面の「このエージェントの変更を戻す」で、その接続の作業だけを戻せます。後から人が同じ値を変えていれば、その部分は残して知らせます。
- **書く前の前提**：`edit_apply` は `baseRev` を取ります（なければいまの版）。合わなければ `conflict` といまの値を返し、黙って上書きしません。

---

## 5. 作業手順（ワークフロー）と人の参加

### 5.1 実行の仕組み

- ワークフローは**段階の並び**です（あとで並行も足せるよう、依存関係のある形で持ちます）。各段階は次のものを持ちます。
  - 入力：エンティティの参照
  - 出力：作る・変えるエンティティ
  - 使える道具と MCP サーバー
  - 自動の検査（ゲート）
  - 人の確認の要否
- **1つの段階の流れ**：
  1. **計画**：エージェントが何をするかを書きます。人が確認するかは設定で選べます。
  2. **実行**：コマンドを、その段階のトランザクションの範囲で行います。
  3. **自動の検査**
  4. **人の確認**：設定によります。
  5. **チェックポイント**
- **状態**：`待ち → 計画 → 実行中 → 検査 → 確認待ち → 完了`。ほかに `差し戻し`・`人が作業中`・`止めた` があります。`workflows/runs/<id>.json` に保存するので、アプリを閉じても続きから再開できます。
- **人が途中で触ったとき**：
  - 実行中の段階が扱うエンティティを人が変えると、その段階は「人が作業中」になり、エージェントは止まります。
  - 人が「続けて」を押すと、エージェントはいまの状態を読み直します。人が変えた値はピンになっているので、そこを避けて続けます。
- **どこからでも手で**：すべての段階は、人が UI だけで行えます。「この段階は自分でやる」を押すと、検査だけが残ります。エージェントがなくても、手順書として使えます。
- **予算と停止**：段階ごとに、道具の呼び出し回数・トークン・時間の上限があります。止めるボタンはいつでも効きます。止めた時点のトランザクションは確定しないで戻します。

### 5.2 標準の6段階

| 段階 | 入力 | 出力 | 自動の検査 | 人が入るところ |
|---|---|---|---|---|
| **1. モデルの取り込みと設計** | `.vrm`・`.glb`・`.blend`、外部 MCP で作ったもの | キャラクター・小物のエンティティ、`kei_id`、VRM の正規化、表情の対応、骨格の指紋 | VRM の版・必須の骨・指と目の骨・16の顔の対応・口とまばたき・ライセンス・ポリゴン数とテクスチャの大きさ | 表情の対応の確認、MToon と SpringBone の調整、Blender で直して戻す |
| **2. モーションと表情の設計** | キャラクター、使いたい演出の一覧、動画・生成の MCP | クリップ（キーフレーム）、VRMA、20 Hz の身振り（mask・triggerScenario） | 関節の範囲（`arms.mjs` の limiter）・足の滑り・ループのつながり・体の貫通・ほかの骨格での再生 | ギズモで FK/IK の手直し、Blender のグラフエディター |
| **3. 部屋の構築**（レイアウト・照明・カメラ） | 部屋の GLB・`.blend`、家具 | 配置のオーバーレイ、照明、カメラ、歩ける範囲 | 家具どうしの干渉・床に付いているか・出入り口から各場所へ歩けるか・カメラが壁の中にないか | ドラッグで家具を動かす（スナップ・干渉の表示）、Blender で形を直す |
| **4. アイテムの配置と接点** | 部屋、小物、キャラクター | 配置（ワールド・骨・物に付ける）、握る位置、座る接点、視線の目標 | 手が物に届くか（IK が解けるか）・指の貫通・座ったときに体が椅子に埋まらないか・複数のキャラクターで解けるか | ビューポートで握る位置や接点をドラッグ、ピン |
| **5. アクションの紐づけ** | 場所、アイテム、インタラクション、Kei の機能の一覧 | インタラクション、紐づけ（きっかけ → 条件 → アクション） | 紐づけ先がすべてあるか・同じきっかけの重なり・機能のアクションが Kei の一覧にあるか・Play-in-Editor（活動とクリックを模擬） | Play-in-Editor を自分で動かす、紐づけの表を直す |
| **6. 検証・パッケージ・反映** | プロジェクト全体 | 形式 3 のパッケージ、検証レポート、確認画像、Kei への反映 | 全検査、ビルドの再現性、Kei の実行部の版、同じ絵になるかの比較 | **反映は必ず人が承認**。Kei で確認したあとに戻すことも |

### 5.3 内蔵エージェントの画面

- **見せ方**：「きれいでシンプルに」の決まり（`STUDIO.md`）に合わせます。
  - 最初の画面には、指示の入力欄と、進行中のワークフローの段階だけを出します。
  - モデルの選択、MCP サーバー、権限は「詳しい設定」にしまいます。
- **作業中の表示**：エージェントが変えているエンティティは、ビューポートで印を付けます。撮った確認画像は、会話の中に並べます。
- **承認**：差分（前と後の画像、値の表）を見て、「適用」「直して適用」「却下」を選びます。

---

## 6. 段階的な実装ロードマップ

**P0（基盤）とP1（最初に使える形）を確実に作り、そのあとは結果を見て順番を変えます。** 各段階で、Windows の実機で確かめる項目を一緒に渡します。

| 段階 | 中身 | 使えるようになること | そのまま使う既存のもの |
|---|---|---|---|
| **P0 基盤**（**済**、`STUDIO-CORE.md`） | Studio Core のプロセス、Command Bus、トランザクション、Undo/Redo、操作ログ、プロジェクトフォルダ、`@kei/schema`。形式 2 と `works.json` からの取り込み。いまの3画面を Core 経由に書き換え（見た目は変えない） | Undo/Redo、Kei と Studio で変更がぶつからない、プロジェクトを Git で管理 | 3画面の UI、ContentLibrary の検査 |
| **P1 MVP**（**済**：`STUDIO-MCP.md`・`STUDIO-LAYOUT.md`・`STUDIO-PACKAGE.md`） | `kei-studio-mcp`（参照・`edit_apply`・検証・`render_capture`・チェックポイント）。描画ワーカー。Scene の直接編集（家具・アイテム・アンカーのギズモ、床・机・壁へのスナップ、干渉の表示、オーバーレイに保存）。きっかけ → アクションの紐づけ（クリック → Kei の機能）。形式 3 のビルドと、戻せる反映 | **Claude Code から部屋を作って、画像で確かめて、Kei に入れる**。Studio で家具を動かして、物に機能を付ける | 汎用レンダラー、`marks()`・`editPlace()` |
| **P2 Model** | ポーズの編集（FK、手足・頭・視線・腰の IK ドラッグ）、表情のスライダー、アイテムの装着（骨・ワールド）、キーフレーム → VRMA と 20 Hz の書き出し。`@kei/solve` の最初の版（2本の骨の IK・握り・着座・視線）を Kei にも入れる。論理 ID と照合レポート。Blender Bridge（開く・保存で再取り込み） | ビューポートでポーズとモーションを作る。Blender で直しても紐づけが残る | `fit.js`・`measure()`・Kei Scene Tools・`mocap.js` |
| **P3 エージェント** | 内蔵エージェント（LLM の接続口、画像での確認）、MCP Client Hub、ワークフローの実行と6段階のテンプレート、ピン、承認の画面 | 指示1つで段階的に作り、途中で手を入れて再開する | `kei_host` の LLM と MCP の考え方 |
| **P4 深く** | 歩ける範囲（Recast）と経路探索、移動に合わせた自動の更新、Play-in-Editor の記録と動画の撮影、接点の検証（指・座面）、SpringBone・MToon の直接の調整と焼き込み、`bpy` スクリプトとベイク | 三者の接点を細かく作り込み、その場で確かめる | `seq`（歩く・座る）・`look.js` |
| **P5 仕上げ** | Kei のプレビューの受け口（シネマティックの確認）、同じ絵になるかの CI、CLI の整備、ワークフローのテンプレートの共有 | 公開できる品質と作業の流れ | `light-tools/run` |

### 確かめ方
- 各段階の自動テスト：Command Bus（ぶつかり・戻す・ピン）、照合（名前の変更・迷子）、MCP（スコープ・承認待ち・`conflict`）、ビルドの再現性。
- 描画：Mesa の検証環境で、Studio の描画ワーカーと Kei の実行部の画素の差を比べます。
- **この環境では Chromium（Electron の画面）を起動できません。** 画面の操作感・ギズモのドラッグ・Windows の名前付きパイプ・実際の GPU は、各段階で Windows の実機で確かめてもらう必要があります。

---

## 7. 着手前に決めること（トレードオフ）

| # | 決めること | すすめ | 代わりとその代償 |
|---|---|---|---|
| 1 | **Core の言語** | Node（TypeScript）。three.js のソルバーと描画をそのまま共有できる | Python（`kei_host` と共有できる）。ただしソルバーを2つの言語で持つことになり、ズレの元になる |
| 2 | **アンカーの正の置き場所** | プロジェクトのオーバーレイ（Blender では読むだけの印として見せる） | いまの「GLB に書く」。Blender だけで完結するが、書き出し直しで消える・ぶつかる。**S5 の場所の編集の保存先が変わる**（取り込みで移行する） |
| 3 | **Studio と Kei の共有のしかた** | プロジェクト → ビルド → 反映（Kei は完成したパッケージだけを読む） | いまの「同じ `data/content` を直接共有」。すぐ反映されるが、4つの操作元の安全は保てない。プレビューの受け口で即時性を補う |
| 4 | **ズレをなくす対象** | 汎用レンダラーだけ。公式シネマティックは Kei でのプレビューで確かめる | シネマティックも Studio に入れる。ただしソースのない bundle を Studio に持ち込むことになり、重く壊れやすい |
| 5 | **モーションの正** | Studio のクリップ（ヒューマノイドに正規化したキーフレーム）を正にし、VRMA と 20 Hz の JSON は書き出し | VRMA を正にする。外部ツールとは素直だが、IK の目標・表情・Kei 用の情報（mask・triggerScenario）を持てない |
| 6 | **同時編集の範囲** | 1人のユーザーと複数の操作元（ローカル）。Core が順番を決め、版で衝突を見つける | 複数人の共同編集（CRDT）。いまの要件には重すぎる。Git での分担で足りるか確認したい |
| 7 | **LLM の鍵と接続** | Studio の Core が自分で持つ（鍵は OS の鍵保管）。設定は Kei からの取り込みも可能にする | Kei のホスト（Python）を経由する。設定は1か所になるが、Studio が Kei の起動に依存する |
| 8 | **エージェントの権限の既定** | 編集・描画・ワークフローまでは確認なし。削除・スクリプト・反映は毎回確認 | もっと緩くすると速いが、Blender のスクリプト（任意コード）が最大の危険 |
| 9 | **UI なしでの撮影** | 見えない Electron のウィンドウ（GPU を使う）。GPU がない CI では Mesa | 自前の WebGL を node で（いまの検証環境）。軽いが Windows の見え方とは違う |
| 10 | **元ファイルの容量と Git** | `sources/` は Git LFS をすすめ、`.kei/`・`build/` は除外 | すべて Git に入れる。VRM や `.blend` が大きいとリポジトリが重くなる |
| 11 | **プラグインとの境界** | 機能のアクションは「Kei の機能の一覧」の語だけを使い、Studio も Kei のアプリコードもプラグインを名指ししない（いまの規則のまま） | — |
| 12 | **Blender の版** | Blender 4.2 LTS 以降、VRM Add-on は拡張機能（4.2 以降）。Bridge は両方の入れ方に対応 | 古い Blender にも対応すると、アドオンの試験が倍になる |

### 確認したいこと
1. §7 の 1〜3（Core の言語・アンカーの置き場所・共有のしかた）は、構成の土台なので最初に決めたいです。すすめのとおりでよいですか。
2. いちばん先に欲しいのは「外部エージェント（Claude Code）から作れる」ことですか、それとも「Studio の画面で直接ドラッグできる」ことですか。P1 は両方を小さく含めていますが、どちらを厚くするかで順番が変わります。
3. 使う予定の外部 MCP（Blender MCP の具体的な実装、VRM・モーション生成の MCP）は決まっていますか。Client Hub の最初のテンプレートと、危険度の初期値に使います。
4. 内蔵エージェントで最初に使う LLM（Anthropic・OpenAI 互換・ローカル）はどれですか。
