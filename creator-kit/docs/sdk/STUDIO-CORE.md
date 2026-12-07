# Kei Studio Core（P0）— プロジェクトの状態を持つ1つの場所

2026-12-04。`STUDIO-ARCHITECTURE.md` のロードマップの P0（基盤）で作ったものです。画面の見た目は変えず、裏の作りを「Core を通す」形に変えました。

## できたこと
- **Studio Core**：画面のない Node のプロセスです。プロジェクトを開き、状態を1つだけ持ちます。Studio はふつう、これを Electron の `utilityProcess` として起動します。
- **Command Bus**：変更はすべて決まった形の命令（コマンド）で届き、ひとまとまり（トランザクション）として、全部行うか何もしないかのどちらかになります。
- **元に戻す・やり直す**：操作元ごとに履歴を持ちます。Studio の画面では、左上の矢印と Ctrl+Z／Ctrl+Shift+Z（Ctrl+Y）で使えます。履歴はプロジェクトに残るので、Studio を閉じて開き直しても続けられます。
- **プロジェクトフォルダ**：1つの物を1つの JSON にして、キーを並べて書きます（Git で差分が読めます）。操作ログも残します。
- **Kei Desktop との同期**：Kei の `data/content/user/{works,looks,fits}.json` を最初に取り込み、その後も両方向で合わせます。Kei 側の保存も、版つきの3方向マージで、Studio の変更を消さなくなりました。
- **承認待ち**：自動の操作元（いまは CLI）が、消す・部屋のファイルを書き換える・人が決めた値を変える、をしようとしたときは、適用せずに提案として残します。Studio の画面で人が許可・却下します。
- **CLI**：`node scripts/kei-studio.mjs`。Studio の画面と同じ Bus を通ります。

## プロジェクトの置き場所
既定は `data/studio/project/` です（環境変数 `KEI_STUDIO_PROJECT` で変えられます）。

```
data/studio/project/
  kei.project.json             format・id・title・seq（エンティティのファイルに入っている最後の変更）
  .gitignore                   .kei/ と build/
  entities/works/<id>.json     作品 1 つ   { kind, id, rev, data, pins }
  entities/looks/<id>.json     見た目 1 つ
  entities/fits/<id>.json      キャラクター 1 人の合わせ込み
  entities/projects/kei.json   Kei で表示する作品（active）と、各一覧の並び順
  .kei/oplog.jsonl             確定した変更（前と後）。8 MB で oplog.1.jsonl へ
  .kei/state.json              元に戻す・やり直すの履歴と、承認待ち（4 MB を超えたら古い順に捨てる）
  .kei/thumbs/<id>.txt         作品の小さな絵（作品の一部ではなくキャッシュ。履歴に入らない）
  .kei/published/<doc>.json    最後に Kei のファイルへ書いたもの（次のマージの土台）
  .kei/core.lock               いま開いている Core の { pid, pipe, token }
```

- ファイル名には ID をそのまま使います。記号や大文字があるときだけ、読める部分に短いハッシュを付けます。Windows で大文字と小文字だけ違う2つの ID が、同じファイルにならないようにするためです。
- 書く順番は「操作ログ → エンティティのファイル → `kei.project.json` の seq」です。途中で落ちても、次に開いたときに、ログにあってファイルにない変更をもう一度適用します。
- パーツ（`kei-content` 形式 2）は今までどおり `data/content` にあり、プロジェクトは ID で参照します。P1 でプロジェクトの `sources/` とオーバーレイに移ります。

## しくみ
```
Studio の画面 ──IPC──▶ Studio の main ──JSON-RPC（名前付きパイプ）──┐
CLI（node scripts/kei-studio.mjs）──────── JSON-RPC か同じプロセス ──┤
                                                                    ▼
                                          Studio Core（app/src/core/）
                                    Command Bus → プロジェクトフォルダ
                                          │  ▲
                        書き出し（publish）│  │取り込み（watch → 3方向マージ → 「kei」の変更として）
                                          ▼  │
                           data/content/user/works.json・looks.json・fits.json ◀── Kei Desktop
```

| ファイル | 役割 |
|---|---|
| `app/src/core/docs.js` | works・looks・fits のファイルとエンティティの変換、フィールド単位の差分、3方向マージ（Kei Desktop も使う） |
| `app/src/core/bus.js` | Command Bus：登録・検査・トランザクション・逆の記録・元に戻す・ピン・承認待ち・続けた操作をまとめる |
| `app/src/core/project.js` | プロジェクトフォルダ：読み書き・操作ログ・復元・履歴の保存・ロック |
| `app/src/core/core.js` | Studio Core：Bus・フォルダ・Kei のファイル・場所の編集をつなぐ。RPC で出す呼び出しの表 |
| `app/src/core/rpc.js` | 1行1件の JSON-RPC 2.0。最初に hello（ロックファイルの token）。同じプロセスで呼ぶ `local()` もある |
| `app/src/core/server.js` | Core を起動して待ち受ける（utilityProcess の入口、CLI からも使う） |
| `scripts/kei-studio.mjs` | CLI |

### 操作元と権限
| 操作元 | actor | 人か | できること |
|---|---|---|---|
| Studio の画面 | `studio` | 人 | すべて。承認もできる |
| Kei Desktop（ファイル経由） | `kei` | 人 | 読む・変える |
| CLI | `cli:<名前>` | 自動 | 読む・変える。消す・部屋のファイル・ピンを越える変更は承認待ち |
| 取り込み | `system` | — | 最初の取り込みだけ（履歴に入らない） |

- **ピン**：人が変えたフィールドには `pins: { フィールド: actor }` が付きます。自動の操作元がピンの付いたフィールドを変えようとすると、承認待ちになります。
- **承認**：承認された提案は、元の操作元の名前で適用され、記録に `approvedBy` が付きます。自動の操作元は、自分の提案を承認できません。
- **CLI から承認できない理由**：エージェントも CLI を使えるからです。承認は Studio の画面だけでできます。

### 命令（コマンド）
| type | 危険度 | すること |
|---|---|---|
| `entity.create` `{ kind, id, data }` | safe | 新しく作る（あればエラー） |
| `entity.put` `{ kind, id, data }` | safe | 作るか、置き換える |
| `entity.update` `{ kind, id, set, unset }` | safe | フィールドを変える・消す |
| `entity.delete` `{ kind, id }` | destructive | 消す |
| `places.edit` `{ scene, edits }` | source | 部屋の GLB の場所を動かす・足す・消す（作業フォルダの部屋だけ）。元に戻せる |

- **`baseRev`**：命令に付けると、そのエンティティがその版から変わっていたときに `conflict`（いまの値つき）で断ります。
- **`dryRun`**：変わるものと、承認が要るかだけを返し、何も変えません。

### Core の呼び出し（JSON-RPC）
| method | 中身 |
|---|---|
| `hello { token, role, name }` | 最初に必ず。`role`：`studio`・`cli` |
| `project.info`・`entity.list { kind }`・`entity.get { kind, id }` | 読む |
| `user.get { name }` → `{ value, version }` | Kei 形式の works・looks・fits（`offers` は Kei のものをそのまま） |
| `user.write { name, value, base }` | 画面がまるごと保存する。`base` の版から画面が変えたフィールドだけを適用する |
| `command.apply { commands, label, dryRun }` | 命令をまとめて適用する |
| `tx.begin { label }`・`tx.commit`・`tx.abort` | 何回かの `command.apply` を1つにまとめる。接続が切れたら自動で中止する |
| `history.state`・`history.undo`・`history.redo`・`history.list { limit }` | 履歴。元に戻すのは、呼んだ操作元の変更だけ |
| `proposal.list`・`proposal.approve { id }`・`proposal.reject { id }` | 承認待ち（承認できるのは人の操作元だけ） |

**Core からの知らせ**：`user.changed { name, value, version }`・`history.changed`・`proposals.changed { count }`。

### 元に戻すの決まり
- 戻すときは、フィールドごとに「この操作で書いた値のままか」を確かめます。ほかの操作元が後から同じフィールドを変えていれば、戻さずに `undo_conflict` と、その物の名前を返します。
- 別のフィールドの変更は、そのまま残ります。たとえば、Studio で腕の開きを変えたあとに Kei で名前を変えた場合、腕の開きだけが戻ります。
- 同じ操作元が同じフィールドを2秒以内に続けて変えたときは、1回にまとめます。スライダーを動かした分は1回で戻ります。
- 新しい変更をすると、やり直しの履歴は消えます。

### Kei Desktop 側の変更
- **版つきの保存**：`kei:user:get` と `kei:user:changed` に版（version）を付けました。窓は `kei:user:set(name, value, version)` で、持っていた版を添えて保存します。main は、その版から窓が変えたフィールドだけを、いまのファイルに当てます（`content-service.js` の `UserVersions` と `merge3`）。
- **今までできなかったこと**：Kei の窓が Studio の変更をまだ受け取っていない間に保存しても、その変更を消さなくなりました。
- **古い窓**：版を付けない古い窓の保存は、今までどおり上書きです。
- `stage/content.js` と Kei Model は、受け取った版を覚えて保存に添えます。

## CLI
```
node scripts/kei-studio.mjs info
node scripts/kei-studio.mjs list work
node scripts/kei-studio.mjs get work <id>
node scripts/kei-studio.mjs history 20
node scripts/kei-studio.mjs apply cmds.json [--dry-run] [--name tools]
node scripts/kei-studio.mjs undo --name tools
node scripts/kei-studio.mjs proposals
node scripts/kei-studio.mjs serve
```

- **つなぐ先**：Studio が動いていれば、その Core につなぎます。動いていなければ、その1回のために自分でプロジェクトを開いて閉じます。そのあいだ、ソケットは開きません。
- **`serve`**：Ctrl+C まで開いたままにします。Studio もあとからこれに加わります。
- **出力**：JSON です。

## 確かめたこと（自動テスト、この環境）
- `tests/app/core.test.js`（10件）：
  - マージ
  - Bus（全部か何もしないか、`baseRev`、明示のトランザクション、操作元ごとの元に戻す、戻せないとき、続けた操作のまとめ、ピンと承認）
  - プロジェクトフォルダ（並べたキー、変わった ID、履歴と提案が残ること、落ちたあとの復元、ロック）
  - Core と Kei のファイル（最初の取り込み、Kei の同時の変更が残ること、小さな絵は履歴に入らないこと、開き直したときの取り込み）
  - 実際の見本の部屋（`author.library-scene`）の場所を動かして戻す
  - ソケット（token、知らせ、二重に開かない）
  - CLI
  - Kei Desktop 側の版つき保存
- `tests/app/studio.test.js`：
  - Studio の本物の入口が、代わりの Electron で Core を別プロセスとして起動すること
  - 画面からの保存・元に戻す・やり直すが、Kei のファイルまで届くこと
  - 上の帯の矢印・ショートカット（文字の入力欄では効かない）・戻せないときの文・承認の知らせ
- 全体：JS 113件、Python 63件が合格です。

## 確かめていないこと・P0 で残したこと
- **Windows 実機での確認**：本物の Electron の `utilityProcess`、名前付きパイプ、矢印の見た目は、まだ確かめていません。この環境では画面を起動できず、ローカルソケットでも待ち受けられません。
  - そのためテストでは、Node の子プロセスと TCP（127.0.0.1）で代わりにしています。ローカルソケットが断られたときに TCP に切り替える処理は、本番のコードにも入れています。
- **言語**：設計では TypeScript をすすめましたが、P0 は**ビルドの要らない JavaScript（CommonJS）**で書きました。Kei は Windows でソースのまま動くので、P0 でビルドの手順を増やさないためです。P1 で MCP の SDK（npm のパッケージ）を入れるときに、ビルドと型の検査をまとめて入れる予定です。
- **`@kei/schema`（JSON Schema）**：まだです。いまの検査は、ファイルの形（ID・配列・オブジェクト）と命令の形までです。
- **Core を通していない処理**：Model の「自分のパーツ」の読み込み、見本の導入、動画からモーションは、今までどおり main で直接行います。これらはファイルの取り込みなので、P1 の取り込みと検査の流れで Core に移します。
- **場所の保存先**：場所は、まだ部屋の GLB に書きます。オーバーレイへの移行は P1 です。
- **元に戻すの範囲**：元に戻すは Studio のすべての窓で共通です。Model の窓で Ctrl+Z を押すと、Render でした変更が戻ることがあります。矢印に指を置くと、何が戻るかが出ます。
- **明示のトランザクション中の読み取り**：トランザクションを開いているあいだは、ほかの読み取りにも途中の値が見えます。書き込みは待たされます。
