# kei-studio-mcp — 外部エージェントから Kei Studio を使う（P1-1）

2026-12-04。`STUDIO-ARCHITECTURE.md` の §4.3 のうち、最初に使える範囲を作りました。Claude Code や Codex などの MCP クライアントから、次のことができます。

- 入っているパーツを調べる
- 作品を作る・直す
- Kei と同じ判定で確かめる
- Kei と同じ描画で絵を撮って、目で確かめる
- 戻す

変更はすべて、Studio の画面と同じ Command Bus（`STUDIO-CORE.md`）を通ります。

## つなぎ方
`Kei Studio を AI につなぐ.cmd` を開くと、この Kei の場所に合わせた登録の1行が出ます（`node scripts/kei-studio-mcp.mjs --setup` と同じです）。

```
Claude Code:   claude mcp add kei-studio -- "<KeiDesktop>\runtime\node\node.exe" "<KeiDesktop>\scripts\kei-studio-mcp.mjs"
Codex:         ~/.codex/config.toml に [mcp_servers.kei-studio] command = "…node.exe"  args = ["…kei-studio-mcp.mjs"]
```

- **プロジェクト**：既定は `data/studio/project` です。ほかを使うときは `--project <フォルダ>` を付けます。
- **Studio が開いているとき**：その Core に加わります。
- **Studio が開いていないとき**：このプロセスがプロジェクトを開きます。あとから開いた Studio も、ここに加わります。
- **絵を撮るとき**：絵を描ける窓がなければ、Kei Studio を見えない状態（`--headless`）で起動します。セッションが終わると一緒に終わります。

## 道具（tools）
| 道具 | すること | 確認 |
|---|---|---|
| `project_info` | プロジェクトの概要、承認待ちの数、いま描けるか | — |
| `library_list` | 入っている部屋（場所・カメラ・役割のある物）、キャラクター、演出、モーション、小物、身に着ける物、見た目 | — |
| `entity_query`・`entity_get` | 作品・見た目・合わせ込みの一覧と中身（版 `rev` とピン） | — |
| `work_create` | 部屋とキャラクターから作品を作る。合う演出は Kei と同じ規則で自動で選ぶ。確認の結果も返す | — |
| `edit_apply` | 命令をまとめて1つのトランザクションで。`dryRun` で変わるものだけを見る | 消す・部屋のファイル・ピンを越える変更は承認待ち |
| `validate` | Kei と同じ判定：足りないパーツ、この部屋とキャラクターで使えない演出とその理由 | — |
| `render_capture` | Kei の汎用レンダラーで絵を撮る。向き：`front`・`three-quarter`・`left`・`right`・`back`・`top`・`face`・`scene`（部屋のカメラ）。演出と時刻を選べる | — |
| `room_describe` | 作品の部屋の家具（ID・大きさ・位置・向き）、場所、置いた物、重なり（P1-2、`STUDIO-LAYOUT.md`） | — |
| `layout_set` | 作品の部屋の配置を変える（家具を動かす・回す・隠す、小物を置く、場所を動かす）。終わったあとの重なりを返す | 人が決めた配置を変えるときは承認待ち |
| `package_build` | 作品をパッケージ（形式 3 の zip）にする。検証で問題があれば止まる（`force` で作る）。Kei は変えない（P1-3、`STUDIO-PACKAGE.md`） | — |
| `package_list` | 作ったパッケージと、Kei に入っているパッケージ（戻れる前の版） | — |
| `package_install`・`package_rollback` | Kei に入れる・前の版に戻す | **毎回承認待ち** |
| `play_interaction` | Play-in-Editor（P4）：演出を流して（物のクリックを指定すると、その物に紐づいた演出）、決まった間隔の絵（最大 8 枚を返す）・キャラクターの位置の記録・短い動画（`kei://captures/<id>/video`、Electron のみ）を撮る | — |
| `checkpoint_create`・`checkpoint_list` | プロジェクト全体を覚えておく | — |
| `checkpoint_restore` | チェックポイントに戻す | **毎回承認待ち** |
| `history_list`・`history_undo` | 履歴と、このエージェントの最後の変更を戻す | — |
| `proposal_status` | 承認待ちが、許可・却下・まだのどれか | — |
| `mark_list`・`mark_get` | 人が Model・Scene・Render で付けたマーク（部品にピン・囲んだ範囲・矢印・線・文字とコメント、人が選んだ色）の一覧と、1つの中身（人が見た絵2枚・部品・位置・カメラ）。`STUDIO-MARKS.md` | — |
| `mark_resolve` | マークに、何を変えたかを返事する。マークは「直した」になり、人が確かめる（済みにするのは人だけ） | — |
| `character_describe` | キャラクターの骨・`rest`（親からの位置、`clip_create` 用）・表情・シェイプキー（`morphTargets`）。`kei` は公式キャラクター | — |
| `clip_export` | クリップをモーション（VRMA）にする。`rest` がなければキャラクターから補う | — |
| `blender_run_script` | Blender で bpy を動かす。ない `.blend` は作る。`KEI_INBOX_DIR` などを渡し、`exit`・`output`・`inbox`（書いたファイル）を返す | **承認待ち**（全権限なら自動） |
| `inbox_list`・`inbox_import` | 受け入れ箱のファイルを Kei と同じ確認で自分のパーツへ。`extra` で詳細（部屋の home・camera、身に着け方、ループ）。部屋なら場所・カメラ・物を返す | — |
| `workshop_list` | 自分のパーツ全部（演出・見た目・`.blend` も） | — |
| `workshop_part_update` | 自分のパーツの詳細（題・部屋の home/camera/look/idle/character・身に着け方・ループ） | — |
| `workshop_part_replace`・`workshop_part_remove` | 自分のパーツの中身を受け入れ箱のファイルで差し替える（ID はそのまま）・消す。元に戻せる | **承認待ち** |
| `clip_create` | キーフレームの動き＋表情。`bonesDeg`（度）か四元数、`hipsOffset`、`exportMotion: true` でモーションまで | — |
| `fit_set` | キャラクターの合わせ込み（16 の顔、自分の表情、体、手、身に着け方、持ち方、揺れ、見た目） | — |
| `performance_save`・`performance_delete` | 自分の演出を作る・変える（場所の短い名前は `anchor.<種類>.<名前>` に）・消す（元に戻せる） | 消すのは承認待ち |
| `mocap_status`・`mocap_video_to_vrma` | 動画からモーションの準備の確認と、作る | 作るのは承認待ち |
| `vocabulary_list` | つなげる言葉：活動、Kei の機能、入っているプラグインのページ（`page:<プラグイン>/<入口>`）、役割、場所の種類、16 の顔、骨 | — |
| `work_bind` | 作品の演出・規則・クリック（プラグインのページも）・役割・身に着ける物・見た目・時刻を1回で。確認の結果も返す | 人が決めた値は承認待ち |
| `look_save` | 見た目を保存（プロジェクト用 `mine/…`、または `.glsl` つきで自分のパーツ `me.workshop/…`）。作品に付けることも | — |
| `work_activate` | 作品を Kei Desktop で表示する（先に確認、`force` でそのまま）。元に戻せる | **承認待ち** |
| `room_make`・`workflow_*` | 数値から部屋を作る・作り直す、手順 | 作り直しは承認待ち |

**撮った絵の返し方**：MCP の画像として返し、プロジェクトの `.kei/captures/` にも残します（新しい 30 回分）。

## 読める情報（resources）
| URI | 中身 |
|---|---|
| `kei://project` | プロジェクトの概要 |
| `kei://library` | 入っているパーツ |
| `kei://vocabulary` | 共通の語：活動・役割・Kei の機能（`offers.json` のプラグインのページを含む）・場所の型 |
| `kei://schema/work` | 作品の形と例 |
| `kei://validation/latest` | 最後の確認の結果 |
| `kei://history` | 履歴 |
| `kei://entities/{kind}/{id}` | 1つのエンティティ |
| `kei://captures/{id}/{angle}` | 撮った絵 |

## 人との分担
- **名前**：エージェントは `agent:<クライアント名>` として記録されます（例：`agent:claude-code`）。
- **知らせと「戻す」**：エージェントが何かを変えると、Studio の画面の下に「claude-code：作品「…」を変える」と出ます。
  - 「戻す」を押すと、その変更を戻します。戻すのは、あなたの名前で行います。
  - あとから人が同じところを変えていたときは、戻さずに理由を出します。
- **承認待ち**：消す・部屋のファイルを書き換える・チェックポイントに戻す・人が決めた値を変える、の4つは、すぐには行いません。
  - Studio の画面で「許可する・却下する」を選びます。
  - エージェントは、`proposal_status` で結果を知ります。
- **エージェントからできないこと**：自分の提案を承認すること、人の変更を戻すこと。
- **Studio が開いていないとき**：承認待ちはプロジェクトに残り、次に Studio を開いたときに出ます。

## しくみ
```
エージェント ──MCP（stdio）──▶ scripts/kei-studio-mcp.mjs（app/src/core/mcp.js）
                                   │ JSON-RPC（role "mcp"）
                                   ▼
                              Studio Core ──render.capture──▶ Kei Studio の見えない窓（studio/capture.html）
                                                               stage/content.js（Kei と同じ）→ 汎用レンダラー
```

- **描く係**：Kei Studio（画面ありでも `--headless` でも）は、Core につながると `render.capture` を引き受けます（`provide`）。
- **撮り方**：撮影の頼みが来るたびに、見えない窓を1つ開きます。作品を表示し、演出を始めて少し待ち（既定は 180 コマ、約6秒）、向きごとにカメラを置いて JPEG にします。
- **カメラの置き方**：Kei Model と同じく、キャラクターの頭の高さから距離を決めます。キャラクターとカメラのあいだに壁があるときは、壁の手前に寄せます。座っている椅子や持ち物は、壁として数えません。
- **MCP の作り**：SDK を使わずに、MCP の stdio（1行1件の JSON-RPC）を直接書いています。
  - 対応する版：2025-11-25・2025-06-18・2025-03-26・2024-11-05
  - 能力：`tools` と `resources`

## 確かめたこと
- **自動テスト**（`tests/app/core.test.js`）：
  - stdio で `initialize`・`tools/list`・`tools/call`・`resources/read` が答えること
  - 消す変更が承認待ちになること
  - 描ける窓がないと Kei Studio を `--headless` で起動し、その窓が撮った絵が MCP の画像として返ること（Electron の代わりのプログラムで確かめました）
  - エージェントの変更を戻すと、Kei のファイルからも消えること
- **Core**：部品の一覧、Kei の規則での作品づくり、壊れた参照の見つけ方、チェックポイントの承認と復元、人によるエージェントの変更の取り消し、ソケット越しの撮影の取り次ぎ、窓を閉じたら描けなくなること。
- **本物の描画**（検証環境の Mesa）：`light-tools/run/capture.mjs` で、本物の `content.js`・汎用レンダラー・`capture.js` を使って、図書館で読書する公式のケイを7方向から撮りました（`images/p1-render-capture.png`）。

## 確かめていないこと
- **Windows の Electron**：見えない窓で描けるか、`--headless` で起動したときの動き、撮影の速さは、まだ確かめていません。見えない窓には `backgroundThrottling: false` を指定し、描くときは自分でコマを進めています。
- **本物の MCP クライアント**：Claude Code・Codex から実際に登録して使うことは、まだ試していません。この環境の設定を勝手に変えないためです。
- **次の段階に回したこと**：
  - 短い動画の撮影
  - Play-in-Editor の記録
  - Streamable HTTP での接続
  - MCP の elicitation による承認

## Play-in-Editor（P4、2026-12-04）
- **撮り方**：`render.play`（MCP `play_interaction`）は、見えない窓で演出を流しながら、`fps`（10 まで）ごとに絵を撮り、位置・連鎖の何歩目か・座っているかを記録します。
- **動画**：Electron では、キャンバスを MediaRecorder で webm にもして、撮った絵と一緒に残します。
- **クリックを指定したとき**：`click` に物の ID・名前・名札を書くと、Core が Kei と同じ判定（`rolesOf`）でクリックの動作を求めます。演出（`perform:*`）ならそれを流し、ほかの機能ならその動作を返します（機能そのものは Kei でしか開きません）。
- **確かめたこと**：本物の描画（Mesa）で、図書館の「一息つく」を 1 秒ごとに 12 枚撮りました。ケイが（-0.32, 0.6）から窓辺（-2.85, 0.6）まで約3秒で歩いて着き、伸びをして眺める様子と、その位置の記録が取れました（`images/p4-play.png`）。動画（MediaRecorder）は Electron でしか動かないので、まだ確かめていません。
