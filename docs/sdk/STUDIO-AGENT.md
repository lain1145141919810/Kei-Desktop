# 内蔵エージェント・外部の MCP・作業手順（P3）

2026-12-04。`STUDIO-ARCHITECTURE.md` の P3 です。Kei Studio の「Agent」画面（上の帯の「Agent」、ホームの「AI エージェントに頼んで作る」）から使います。

## エージェント（`app/src/core/agent.js`）
- **頼み方**：作りたいものを言葉で頼むと、作品を作り・確かめ・絵を撮って目で確かめ、日本語で報告します。続けて頼むと、前の会話の続きになります。
- **道具**：外部エージェントが `kei-studio-mcp` から使うのと、同じ道具を使います（同じプロセスの中で、`agent:kei-studio` として）。そのため、許可の決まりも同じです。消す・Kei に入れる・チェックポイントに戻す・人が決めた値を変える・Blender のスクリプトは、上の帯の「確認待ち」で人を待ちます。
- **絵**：`render_capture` の絵は、画像として LLM に返します。トークンを抑えるため、新しい2回分だけ絵のまま残し、古いものは「前に見せた絵」という文に置き換えます。
- **止める**：歩数（既定 30）と時間（既定 15 分）に上限があり、「止める」でいつでも止まります。
- **画面**：会話に、エージェントの文・使った道具（小さく）・撮った絵・外部の道具を使う前の問い合わせ（許可する・断る）が並びます。

## つなぐ AI（`app/src/core/llm.js`）
| 種類 | 送り先 | 備考 |
|---|---|---|
| Anthropic（Claude） | `/v1/messages` | 道具の結果の中に絵をそのまま入れる |
| OpenAI 互換 | `<URL>/chat/completions` | OpenAI・LM Studio・Ollama・vLLM など。URL でローカルのモデルも。道具の結果の絵は、続く user のメッセージで渡す |
| Google Gemini | `/models/<モデル>:generateContent` | `functionDeclarations`。スキーマの `additionalProperties` は外す |

- **設定の置き場所**：「モデル」の設定（種類・モデル名・URL）は `data/studio/settings.json` に入ります。
- **API キー**：Studio の main が、OS の鍵保管（Electron `safeStorage`）で暗号化して `data/studio/keys.json` に置きます。エージェントを動かすときだけ Core に渡し、Core は保存しません。鍵保管が使えない PC では保存を断ります。
- **道具の名前**：各 API で使えない文字は置き換えて送り、戻ってきたら元の名前に戻します。

## 外部の MCP（`app/src/core/mcp-client.js`、MCP Client Hub）
- **足し方**：「外部の MCP」で、名前と起動するコマンド（例：`uvx blender-mcp`）を足すと、エージェントが `ext__<サーバー>__<道具>` として使えます。
- **危険度**：道具ごとに決めます。

| 危険度 | 決め方 | 扱い |
|---|---|---|
| read | `readOnlyHint`、または get_/list_/read_… | すぐ使う |
| generate | generate_/create_/render_… | サーバーを「信頼する」にしていれば、すぐ使う。そうでなければ聞く |
| mutate | `destructiveHint`、その他 | 毎回聞く |
| exec | execute/run_code/python/script… | 毎回聞く（引数のコードを見せる） |

- **作ったファイル**：外部の道具が返したファイル（画像・GLB など）は、プロジェクトの `inbox/`（受け入れ箱）に入ります。`inbox_import` か「受け入れ箱」の「取り込む」で、Kei と同じ確認をしてから自分のパーツに入ります。プロジェクトに直接は書きません。
- **設定できる人**：サーバーの設定は、コマンドを動かすことになるので、人（Studio の画面）だけができます。エージェント（内蔵・外部とも）からはできません。

## 作業手順（`app/src/core/workflow.js`）
「作品を一から作る」は6段階です。

| 段階 | まかせたときにすること | 検査 | 人の確認 |
|---|---|---|---|
| キャラクターを確かめる | 骨・表情・足りないもの | validate | — |
| 動きと表情 | 入っている動き、足りない動き | validate | — |
| 部屋・照明・カメラ | 作品を作り、見た目・時間帯、絵で確かめる | validate | する |
| 物の配置と接点 | 配置を変え、重なりなし、絵で確かめる | validate（重なり） | する |
| 演出と機能のつながり | 活動 → 演出、クリック → 機能 | validate | する |
| 確認とパッケージ | 全体の確認・最後の絵・パッケージにする（入れはしない） | validate・reconcile | する |

- **進め方**：段階ごとに「エージェントにまかせる」か「自分でやる」（Model・Scene・Render で作業して「終わった」）を選べます。
- **段階の前**：始める前に、チェックポイントを作ります。
- **終わったら**：検査を通し、人の確認が要る段階は「これでよい」か「やり直す」（直してほしいことを書けます。「この手順の前に戻してからやり直す」で、チェックポイントに戻せます）。
- **置き場所**：手順は `.kei/workflows/` に残り、Studio を閉じても続きから進められます。
- **外部エージェントから**：`workflow_start`・`workflow_status`・`workflow_step_begin`・`workflow_step_done` で同じ手順を進められます。確認は人だけです。

## 確かめたこと
- **自動テスト**：
  - 3社の形への変換（道具・道具の結果・絵）と、返事の読み取り。127.0.0.1 の OpenAI 互換サーバーへの本物の HTTP の送受信。
  - エージェント（返事を決めた順に返す LLM で）：
    - パーツを調べて作品を作り、2回撮った絵が LLM に届くこと（古い絵は文に置き換え）。
    - 消す変更は承認待ちになること。人だけが始められること。
  - 偽の外部 MCP サーバー（stdio）：
    - 読むだけの道具はすぐ使うこと。コードを動かす道具は聞いて断れること（コードが見えること）。
    - 作る道具は聞いて許可すると、絵が受け入れ箱に入ること。
    - エージェントはサーバーを足せないこと。
  - 作業手順：
    - 順番どおりでないと始められないこと。エージェントの段階が検査を通って済むこと。
    - 外部エージェントが手で行う段階を始めて終え、人の確認を待つこと（外部からは承認できないこと）。
    - 段階の前に戻してやり直すと作品が消えること。もう一度作って承認すること。
  - Agent の画面：頼む・道具と絵の表示・問い合わせへの許可・モデルの保存（キーは設定に入らず鍵保管へ）・手順と段階をまかせること。

## 確かめていないこと
- **本物の LLM**：本物の Claude・OpenAI・Gemini・ローカルのモデルでは、まだ試していません（API キーがないため）。返事を決めた順に返す代わりと、偽のサーバーで確かめています。
- **本物の外部 MCP**：Blender MCP などの、本物の外部 MCP サーバーとは、まだつないでいません。
- **鍵保管**：Windows の鍵保管（DPAPI）での保存は、まだ確かめていません。
- **残したこと**：
  - 作業手順の型は、標準の1つだけです（作る・共有する画面はまだ）。
  - MCP の elicitation（クライアント側で聞く仕組み）での承認は、まだありません。

## DeepSeek・URL・接続テスト（2026-12-04、Windows 実機の報告から）
- **AI の種類**：Anthropic・OpenAI 互換・**DeepSeek**・Gemini。
  - 種類を変えると、モデル名の候補（DeepSeek なら `deepseek-chat`・`deepseek-reasoner`）、空のときに使う URL、キーが保存されているかが、その種類のものに変わります。
  - 「キーを消す」で、その種類のキーを消せます。
- **URL**：ベース URL でも、エンドポイントをそのまま貼っても動きます。
  - `…/chat/completions`、Anthropic の `…/v1/messages`、Gemini の `…:generateContent` は、二重に足しません。
  - キーと URL の前後の空白は除きます。
- **文字だけのメッセージ**：OpenAI 互換と DeepSeek には、文字列で送ります（DeepSeek は部品の配列を受け付けません）。
- **画像を読めないモデル**：DeepSeek には、撮った絵の代わりに短い注記を送ります（チャット欄には絵が出ます）。
  - ほかの OpenAI 互換のサーバーが画像を 400/422 で断ったときも、注記に替えて1回だけ送り直し、そのことをチャット欄に出します。
- **`reasoning_content`**：DeepSeek の考えた内容は、次の呼び出しで assistant のメッセージに付けて返します（deepseek-reasoner のツール呼び出しに必要）。ほかの API には送りません。
- **接続テスト**：設定を保存してから、モデルに短く問い合わせます。
  - つながれば、かかった秒数と返事が出ます。
  - だめなら、キー違い・URL かモデル名の違い（404）・つながらない、を言葉で出します。
- **エラーのあと**：実行が失敗したときも、入力欄と「頼む」が戻ります（以前は窓を開き直すまで押せませんでした）。
- **起動の指定**：`settings.json` の `"blender"` は、パスのほかに起動の並び（例：`["flatpak", "run", "org.blender.Blender"]`）も書けます。`kei-studio-mcp` の `KEI_ELECTRON_ARGS`（JSON の並び）は、Electron の前に足す引数です。

## 設定を名前付きで・AI の種類・細かい設定・Codex（2026-12-04）
### 名前付きの設定（プロファイル）
- 右の「モデル」で、設定を名前付きでいくつも持てます（例：「普段」「画像を見る」「Codex」）。
  - 「＋ 新しい設定」「複製」「消す」で増やす・写す・消します。「この設定を使う」が既定です。
- 設定が2つ以上あると、「頼む」の横に「使う設定」が出ます。そのお願いと、手順の「エージェントにまかせる」は、そこで選んだ設定で動きます。
- `settings.json` の `agents: { active, profiles: [...] }` に入ります。前の1つだけの `agent` は「メイン」として読みます。
- API キーは設定ごとに OS の鍵保管へ入ります（`profile:<id>`）。前に AI の種類ごとに保存したキーも、そのまま使えます。

### AI の種類
`app/src/core/llm.js` の `KINDS` が一覧です。画面はこれをコアから読みます。

| 種類 | 話し方 | 空のときの URL | キー |
|---|---|---|---|
| Anthropic | Messages | api.anthropic.com | 要る |
| OpenAI | chat/completions | api.openai.com/v1 | 要る |
| Codex（ChatGPT でログイン） | Codex CLI | — | 要らない（Codex のログイン） |
| DeepSeek | chat/completions（文字だけ） | api.deepseek.com | 要る |
| Gemini | generateContent | generativelanguage.googleapis.com | 要る |
| OpenRouter | chat/completions（`X-Title: Kei Studio` を付ける） | openrouter.ai/api/v1 | 要る |
| Azure OpenAI | chat/completions（`api-key` ヘッダー、`api-version`） | デプロイの URL を入れる | 要る |
| Groq・Mistral・xAI | chat/completions | 各社の公式 | 要る |
| Ollama・LM Studio（この PC） | chat/completions | 127.0.0.1 | 要らない |
| OpenAI 互換（ほか） | chat/completions | URL を入れる | 任意 |

### 細かい設定（「詳しい設定」）
- 温度（0〜2）・出力の長さ（1〜200000）・待つ時間（5〜900 秒、既定 180）。
- 追加のヘッダー：1行に「名前: 値」。Host などは送りません。
- プロキシ：`http://…` だけ使えます。https の API へは CONNECT でトンネルを通します（`core/proxy-fetch.js`）。
- Azure の API のバージョン。Codex の場所。

### Codex（ChatGPT でログイン）
Kei Studio は ChatGPT のログインに触りません。この PC の Codex CLI を、そのログインのまま動かします（`core/codex.js`）。
- 先にコマンドで `codex login` をしておきます。「接続テスト」は `codex login status` で確かめます。
- 動かし方は `codex exec --json --skip-git-repo-check --sandbox read-only -C <プロジェクト> -c mcp_servers.kei-studio.…  [-m モデル] -` です。
  - お願いの文は標準入力で渡し、コマンドの行には載せません。
  - Kei Studio の MCP サーバーは、この実行のときだけ `-c` で渡します。`~/.codex/config.toml` は変えません。
  - Codex 自身の砂場は読み取りだけです。作品づくりは Kei Studio の道具を通るので、消す・Kei に入れるなどは、いつもどおり「確認待ち」になります。
- 続けて頼むと `codex exec … resume <thread_id> -` で同じ会話を続けます。
- Codex の出す行（`item.started` / `item.completed` の `mcp_tool_call`・`agent_message`・`command_execution`、`error`・`turn.failed`）を会話に出します。道具の結果の絵も出します。
- Codex の場所は自動で探します。
  - Windows では npm の `@openai/codex/bin/codex.js` を、同梱の node で動かします。`codex.cmd` はシェルなしでは起動できないためです。
  - 見つからなければ PATH の `codex.exe` を使います。
  - 「詳しい設定」の「Codex の場所」で指定することもできます。
- **確かめたこと**：フラグと行の形は、Codex の公式文書と突き合わせました。動きは、偽の Codex（同じ形の行を出すスクリプト）でテストしました。
- **確かめていないこと**：本物の Codex ではまだ動かしていません（この環境に入っていません）。`mcp_tool_call` の中の欄の名前は、文書に例がないため推測です。

## 全工程の道具と権限（2026-12-04、`kei-studio-agent-full-pipeline-permissions-sync.md` から）
### 承認の前に実行しない（`core/bus.js`）
- 承認が要るコマンド（コード・消す・ファイルの書き換え・Kei を変える）は、外への影響（Blender を動かすなど）を記録するだけにして、承認されたときに1回だけ動かします。
  - 前は、承認の前に一度動き、承認のあとにもう一度動いていました。
- 影響の答え（`{ …元に戻す情報, __result }`）は、履歴に入れずに呼んだ側へ返します。長い文字は後ろの 4000 文字です。承認の結果（`proposal_status`）にも残ります。

### 道具（MCP 46 個、`STUDIO-MCP.md`）
新しく14個足し、5個を広げました。中身は `core/creator.js`・`core/core.js`・`main/workshop.js`・`core/build.js` にあります。
- **作る順**：
  1. 部屋（`room_make`／Blender）→ `inbox_import`
  2. 骨（`character_describe`）→ `clip_create` → `fit_set` → `performance_save`
  3. `vocabulary_list` → `work_create` → `work_bind` → `look_save`
  4. `render_capture`
  5. `package_build` → `package_install` → `work_activate`
- **プラグイン**：`vocabulary_list` のページは、Kei Desktop が知らせたもの（`offers`）と、`data/kei-host/plugins/*/metadata.yaml`（または `manifest.json`）の `slot: extensions` のページです。止めているプラグインは `enabled: false` です。
- **スキーマ**：どの道具も `type` は1つの文字列です（Gemini が配列を受け付けないため）。`performance_save` の段階つきモーションは `motionPhases` で渡します。

### 権限（`core/agent.js`）
| モード | 内蔵の道具の承認待ち | 外の MCP の要確認 |
|---|---|---|
| `ask`（実行前に確認。画面の既定） | 会話の中で聞く（断る／今回だけ許可／全権限を付与）。許可すると、その答え（Blender の出力など）が同じ回でモデルに返る | 会話の中で聞く |
| `allow_all`（全権限を付与） | `studio:allow-all` が自動で承認。履歴に残り、エージェントの変更として元に戻せる | 聞かずに使い、会話にそう書く |
| `queue`（確認待ちキュー。設定がないときの既定） | 上の「確認待ち」に積む（前と同じ） | 会話の中で聞く |

- **変え方**：`agent.permissions({ mode, run?, persist? })` で実行中でも変えられます。`allow_all` にすると、待っている質問はすぐ許可されます。
- **守り**：`agent.configure`・`agent.start`・`agent.answer`・`agent.permissions` は Kei Studio の人だけが呼べます。外のエージェントは `forbidden` です。
- **確認待ちとの重複**：会話で聞いている承認待ちは `proposal.list` で `inline: true` になり、上の「確認待ち」には出しません。人が「確認待ち」で先に決めたときも、実行は続きます。
- **手順**：手順の段（`workflow.run`）も同じ権限で動き、その会話と質問が Agent の画面に出ます。
- **上限**：既定 60 手・1200 秒、上限 120 手・3600 秒。

### 画面
- 入力欄の上に「権限」の切り替え（実行前に確認／全権限を付与／確認待ちキュー）があります。全権限は確認してから付けます。
- 右上に、いまの権限の印が出ます。
- 承認待ちのカードは、内蔵の道具と外の MCP で同じ形です。何をするか・理由の札・引数と、3つのボタンがあります。

### 確かめたこと・確かめていないこと
- **テスト**：決まった順に道具を呼ぶ偽のモデルで、部屋から Kei に表示するまでを全権限で通しました。権限（断る・今回だけ・全権限・実行中の変更・外からの変更を断る）、Blender の流れ（偽の Blender）、元に戻すも確かめました。
- **本物の Blender**：ここには Blender がないので、本物の Blender ではまだ動かしていません。報告では Windows の Blender 5.3 で確かめられています。
- **元の実装との差**：仕様書の元の実装（`<KeiDesktop>`）は読めないので、仕様書から作りました。
  - プラグインは `metadata.yaml` を読みます（この版の Kei の形）。
  - `work_activate` は、プロジェクトの「表示中の作品」を変え、Kei の `works.json` に書かれます。

## モデルはサーバーから選ぶ・実機の修正（2026-12-04、`claude-sync-p11-hotfix.md` から）
### モデルの選び方
- モデル名は打ち込みません。決まった候補もありません。
- API キーと URL を入れると、そのサーバーが持つモデルの一覧を読み込みます（`agent.models` → `llm.js` の `listModels`）。メニューから選びます。
  - 読み込むとき：AI の種類を選んだとき、URL を変えたとき、キーを入れたとき（少し待ってから）、「一覧を読み込む」を押したとき。
  - キーは、保存する前に入れたものでも使います。
  - 種類ごとの聞き先：
    - Anthropic：`/v1/models`
    - Gemini：`/models`（文章を作れるものだけ）
    - OpenAI 互換（OpenAI・DeepSeek・OpenRouter・Groq・Mistral・xAI・Ollama・LM Studio・ほか）：`/models`
    - Azure：URL のデプロイ名
    - Codex：この PC の Codex の設定（`~/.codex/config.toml` の `model`、`models_cache.json`）。先頭は「Codex の既定」です。
- 保存したモデルが一覧にないときは、「（一覧にない）」と付けて残します。
- 読み込めないときは、理由とサーバーの言葉を出します。例：「API キーが違うか、使えません（401 …）」
- 自分の URL（この PC のサーバーなど）は、キーがなくても聞きます。
- AI の種類を変えると、前の種類の URL とモデルは引き継ぎません。

### 実機の修正（4件）
1. 権限の切り替えが `forbidden` になっていたのを直しました。アプリの許可の一覧に `agent.permissions`（と `agent.models`）がありませんでした。
2. OpenAI 互換の修正：
   - DashScope・Aliyun MaaS の Qwen3 は、`enable_thinking` が要ると断られたら、`enable_thinking: false` を付けて1回送り直します。そのサーバーとモデルでは、次から初めから付けます。
   - 画像を断ったと分かる言葉を広げました（`multi-modal`、`expected a string`、`must be string`、`图片`・`图像`・`视觉`）。
3. Codex：Windows では npm・PATH のあと、`config.toml` の `CODEX_CLI_PATH`、`%USERPROFILE%\.codex\plugins\.plugin-appserver\codex.exe`、`%LOCALAPPDATA%\Programs\Codex\resources\codex.exe` も探します（Codex デスクトップ版）。ログインのファイルは読みません。
4. 接続テストの言葉：エラーの種類（`code`）も見て判断し、401・403・404・つながらないときは、サーバーの言葉の先頭 140 文字も出します。

## Codex にも権限を効かせる（2026-12-05、`claude-sync-p13-codex-approval-hotfix-.md` から）
- **Codex 側で止めない**：Codex 0.173 の `codex exec` は、Kei の書き込み系の道具を、Kei に届く前に断っていました。`-c mcp_servers.kei-studio.default_tools_approval_mode="approve"` を渡して、Codex 側では止めないようにしました。
  - 承認は Kei Studio のコマンドの受け口（`CommandBus`）が決めます。
  - Codex 自身の砂場（`--sandbox read-only`）とユーザーの `~/.codex/config.toml` は変えません。
- **権限バーが Codex にも効く**：Codex の実行ごとに、推測できない名前（`codex-<乱数 24 桁>`）を作ります。Kei Studio の MCP サーバーは、その名前でコアにつながります（`KEI_MCP_CLIENT`）。
  - **しくみ**：コマンドの受け口は、承認待ちになったとき `onProposal` で Kei Agent に知らせます（順番待ちの外で知らせるので、承認が自分自身を待って止まることはありません）。Kei Agent はその実行の権限で決めます。
    - `allow_all`：自動で承認します（`studio:allow-all`、元に戻せる）。
    - `ask`：会話の中のカードで聞きます。
    - `queue`：前と同じく「確認待ち」に積みます。
  - **結果の返し方**：結果（Blender の出力、`plugin_test`・`plugin_install` の結果など）は、Codex の同じ道具の呼び出しにそのまま返します。
  - **名前を乱数にした理由**：実行番号からの名前（同期メモの案）は、ほかのエージェントでも名乗れます。乱数の名前はその実行のあいだだけ有効で、終わると忘れます。
- **プラグインの権限の読み方**：`plugin_install` は、権限を Kei のインストーラーと同じ確かめ（`stage_archive`）の結果から取ります。YAML のどの書き方（`[a, b]` でも改行の `- a` でも）でも正しく読みます。
- **テスト**：Windows のパス区切りでも通るように1行直しました。
