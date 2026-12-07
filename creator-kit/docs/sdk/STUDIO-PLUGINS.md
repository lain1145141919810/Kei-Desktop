# Kei Studio でプラグインを作る（P13）

2026-12-04。`claude-p13-agent-plugin-authoring-spec.md` から作りました。

エージェント（内蔵の Agent、Codex、Claude Code など）は、Kei Studio の中で次のことを最後まで続けてできます。外のエージェントも MCP 経由で同じ道具と承認を使うので、Codex の砂場（読み取りだけ）は緩めません。
1. Kei Desktop のプラグイン（`metadata.yaml`・`main.py`・ページ）を書く
2. 確かめる
3. 本物の worker で試す
4. ZIP にする
5. Kei Desktop に入れて有効にする
6. 作品につなぐ

中身は `app/src/core/plugins.js` と `app/src/core/plugin-check.py` です。

## 置き場所
| 何 | どこ |
|---|---|
| 書いているプラグイン | `<プロジェクト>/plugins/<id>/` |
| 作った ZIP | `<プロジェクト>/build/plugins/<id>-<版>.zip`（ファイルは ZIP の一番上） |
| Kei に入れたもの | `data/kei-host/plugins/<id>`、`data/kei-host/state.json` |

書く・確かめる・ZIP にするは、プロジェクトの中だけで行います。`data/kei-host/` には触れません。

## 道具（MCP 54 個のうち 8 個）と、読める情報 `kei://schema/plugin`
| 道具 | すること | 承認 |
|---|---|---|
| `plugin_list` | 書いているもの・作った ZIP・Kei に入っているもの（有効か・権限・前の失敗）・Kei のホストが動いているか | — |
| `plugin_read` | ファイルの一覧か、1 つの中身（64 KiB まで）。`source: "installed"` で Kei に入っているもの（公式も）を読んで学べる | — |
| `plugin_save` | ファイルを書く・消す。`scaffold`（`page`／`background-activity`／`stage-widget`）で、確かめて試して通るひな形から始められる。元に戻せる。書いたあとすぐ確かめた結果を返す | — |
| `plugin_validate` | 動かさずに確かめる（下の 4 段） | — |
| `plugin_test` | Kei と同じ worker（`kei_host.worker`）を新しいデータフォルダで動かす。起動、アクションの一致、呼び出し、イベントを返す。失敗したら traceback も | **承認待ち**（コードを動かす） |
| `plugin_build` | ZIP にして、Kei のインストーラーと同じ確かめ（`stage_archive`）で読み戻す | — |
| `plugin_install` | Kei に入れて有効にする（下の 2 つの道）。元に戻せる | **承認待ち** |
| `plugin_uninstall` | 止めて外す（データは既定で残す）。元に戻せる | **承認待ち** |

承認待ちは、権限モード（`ask`／`allow_all`／`queue`）のとおりに扱います。全権限なら自動で通ります。

## 確かめる 4 段（`plugin_validate`）
1. **Kei のマニフェスト**：同梱の Python で `host/kei_host/package.py` の `manifest()` をそのまま使います（Kei Desktop と同じ基準）。
2. **Kei Desktop のページの決まり**：`main/page-protocol.js` の `validateEntryMetadata()` を全部の入口に通します。`icon` は 4 文字まで、`title` は 80 文字までです。ホストの基準（16・90）より厳しく、超えると開くときに `malformed_entry` になります。
3. **ページ**：
   - 強制される CSP に反するもの（`<script src>`・`<link href>`・`fetch`・`XMLHttpRequest`・`WebSocket`・`EventSource`・http(s) の画像・CSS の `url(http…)`）を、行の番号つきで出します。
   - `kei:call` で呼ぶアクションが、その入口の `actions` にないとき。
   - `kei:stage`・`kei:situation`・`kei:remark` を、背景でないページや、要る機能・権限なしで使っているとき。
4. **main.py**：読むだけで動かしません（`ast`）。構文の誤り、`initialize` がない、`ctx.register("…")` と `actions` の違い（Kei では `registration_mismatch` で起動しない）を見ます。

どの問題も、どのファイル・行・どう直すか（`fix`）を返します。

## Kei に入れる 2 つの道（`plugin_install`）
- **Kei Desktop が動いているとき**：`data/kei-host/connection.json` のホストに `/v1/status` で確かめ、REST で入れます。
  - 入っていない：`install` → `enable`（grants つき）。再起動なしで有効になります。
  - 入っている：`upgrade`。同じ版なら、データを残して外してから入れ直します（書いて試すたびに版を上げなくてよい）。
- **動いていないとき**：同梱の Python の `stage_archive` で確かめてから、`data/kei-host/plugins/<id>` に置きます。`state.json` を一時ファイルと名前の付け替えで書きます。次に Kei Desktop を起動すると有効になります。
- **元に戻す**：入れる前・外す前のものを `<プロジェクト>/.kei/plugin-undo/` に ZIP で取っておき、「元に戻す」・`history_undo` でそのとおりに戻します。

## 守り
- `kei.*`（Kei の公式）は、エージェントからは書けません・置き換えられません・外せません。人も、外すには `allowBuiltin` が要ります。エージェントには `me.<名前>` を使わせます。
- パスは Kei の決まりのとおりです（英数字と `_ . -`、4 段まで）。`..`・隠しファイル・Windows の予約語は断ります。
- **権限（grants）**：既定は、宣言した権限から高い権限を除いたものです（`mcp.call`・`chat.ask`・`vision.describe`・`attachments.read`。会話・MCP・画面・ファイルに届くもの）。高い権限は、名前で頼まれたときだけ付けます。そのとき承認の名前に「高い権限：…」と出し、Agent の承認カードに赤い「高い権限」の札を付けます。

## ほかの道具とのつながり
- **`vocabulary_list`**：入れたプラグインの `extensions` ページ（`page:<id>/<入口>`）が、すぐ出ます。背景ページが `kei:stage` で言う `activity` は、`plugin:<id>:<activity>` として活動にも出ます。Kei を起動していなくても出ます。
- **`package_build`**：作品が自分のプラグイン（`page:<id>/…`・`plugin:<id>:…`）を使っていると、`companionPlugins: [{ id, version, zip }]` と、一緒に渡す案内を付けます。
- **`INSTRUCTIONS`** と標準の手順にも、プラグインを作る段を足しました。

## 確かめたこと・確かめていないこと
- **確かめたこと（テスト）**：
  - ひな形 3 種が確かめを通ること。4 段の検出。
  - 本物の worker で動かして、承認の前には動かないこと、結果・イベント・`registration_mismatch` が同じ回に返ること。
  - ZIP を作る → Kei を起動していないときに入れる → 言葉に出る → つなぐ → 元に戻す。
  - 偽のホスト（REST）での install・enable・upgrade・入れ直し。
  - `kei.*`・パス・高い権限の守り。
  - 実データで公式の `kei.music` を worker で動かし、答えが返ることも確かめました。
- **確かめていないこと**：
  - Windows の本物の Kei Desktop のホストに入れること（ここではホストを起動していません）。
  - 同梱の Windows の Python（`runtime/python/python.exe`）での実行。ここでは Linux の `python3` に、ホストの `yaml` を使っています。
