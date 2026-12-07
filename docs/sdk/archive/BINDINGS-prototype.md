# つながり（活動・演出・部屋の物）— 開発者向け

## 活動（`window.KeiActivity`）
本当の出来事から作る「いまソフトウェアで起きていること」。演出は活動を変えない。

| ID | 意味 | 出どころ |
|---|---|---|
| `agent.running` / `agent.waiting` | 実行中の作業がある / 確認を待っている | main の作業一覧（`kei:sessions`） |
| `agent.succeeded` / `agent.failed` | 作業が完了 / 失敗した（30 秒） | 作業の知らせ |
| `focus.running` / `focus.break` | 集中タイマーの集中 / 休憩 | `kei:focus` |
| `reading.open` | 読書を開いている | 画面 |
| `conversation.thinking` | 返事を考えている | 画面 |
| `plugin:<プラグインID>:<活動>` | プラグインが申告した活動 | 背景ページの `kei:stage` の `activity`（例 `music.playing`）と `activityLabel` |

`snapshot()`、`is(id)`、`onChange(f)`、`known()`。変化すると `kei:activity` イベント。

## 演出と動作（`window.KeiBindings`）
- `bind(activity, performance)`、`bindObject(objectId, action)`、`current()`、`export()`、`import(text)`、`reset()`。
- 演出 ID（公式オフィス）：`office.home`、`office.desk`、`office.desk-asking`、`office.lounge`、`office.cheer`、`office.troubled`、`none`。
- 動作：`default`、`none`、`open:sessions|focus|reading|admin`、`perform:office.lounge|office.desk`、`page:<プラグインID>/<ページID>`。
- いくつも活動があるときは、`order()` の順（確認待ち → 失敗 → 完了 → 作業中 → 集中 → 休憩 → 読書 → 考え中 → プラグイン）で最初に演出が決まっているもの。
- 書き出し形式：`{"kind":"kei-bindings","version":1,"rules":{...},"objects":{...}}`。

## プラグインから
背景ページの `kei:stage` に `activity`（英小文字・数字・`.`・`-`、48 文字まで）と `activityLabel`（40 文字まで）を入れると活動になる。演出を直接は選ばない（選ぶのはユーザー）。
