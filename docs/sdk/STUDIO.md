# Kei Studio — Kei のそばで使う制作アプリ

Kei Studio は、Model・Scene・Render の3つの制作画面を持つ1つのアプリです。

> 作り直しの設計：`STUDIO-ARCHITECTURE.md`。P0（Core・Command Bus・プロジェクトフォルダ・元に戻す）は `STUDIO-CORE.md`、P1〜P5 のまとめは `STUDIO-FINISH.md`。下の「しくみ」のうち、作品・見た目・合わせ込みの読み書きと場所の編集は、P0 から Core を通ります。
ここで作って確かめたものは、Kei のコアを変えずに、ふつうの導入手順で Kei Desktop で使えます。

| 画面 | 状況 | 開き方 |
|---|---|---|
| Render | S1 | `Kei Render.cmd` |
| Model | S2 | `Kei Model.cmd` |
| Scene | S3 | `Kei Scene.cmd` |

## しくみ
```
Kei Desktop（data/）                          Kei Studio（ブラウザの保存先は data/studio）
  content/content.json  ← パーツ →            同じ ContentLibrary・同じフォルダ
  content/user/works.json・looks.json・fits.json ← 自分の作品・見た目・合わせ込み →  同じ UserStore
```
- **パーツ**：両方のアプリが `data/content` の `ContentLibrary` を開きます。
  - `sync()`：もう一方のアプリが `content.json` を変えていたら読み直します。
  - `watchIndex()`：起動中に変わったことを知らせます。
- **自分の作品・見た目・合わせ込み**：`data/content/user/` のファイルです。
  - 読み書きは `app/src/main/user-store.js` が行います。
  - もう一方のアプリが変えたときは、`kei:user:changed` で届きます。
  - 以前は各ウィンドウの localStorage にありました。更新後の最初の起動で Kei Desktop がファイルへ移します。以後はファイルが正で、localStorage は起動を速くするための写しです。
- **表示する作品**：
  - Kei Desktop は `works.json` の `active` を表示します。
  - Studio は自分で選んだ作品を持ち、`active` は「Kei で確認」（`KeiContent.showInKei(id)`）のときだけ書きます。
  - Kei はすぐ（起動していなければ次の起動時に）その作品に切り替わります。
- **描画**：Studio は Kei の `stage/content.js` を `KeiContentOptions.studio = true` で読み込みます。
  - 描くのは汎用レンダラーだけです。
  - 公式シネマティックや外部レンダラーを使う作品は、`universal.standard` で表示し、そのことを画面に出します。Kei 側の設定は変えません。
- **Studio には AI ホスト・プラグイン・キーがありません。** それらが必要なもの（HAST-SEC、シネマティック、プラグインのページ、外部レンダラー、エージェントの活動）は「Kei で確認」として示します。

## Kei Model（S2）
- **試着室**：同梱パーツ `kei.studio-stage`（`app/assets/content/kei.studio-stage`）。
  - `sdk/samples/make_studio_stage.py` で Blender（Kei Scene Tools）から作ります。
  - 立つ台と腰掛けがあります。演出「立つ・座る・持つ」は公式のモーションと本を使うので、ほかのパーツがなくても、どのキャラクターでも確かめられます。
- **カメラ**：Model はカメラを自分で動かします。キャラクターのまわりを回り（ドラッグ）、寄り（ホイール）、「全身・顔」を切り替えます。頭の高さから距離を決めるので、背の高さが違っても同じように映ります。
- **確認**：画面の実際のモデルから、次を調べて理由と影響を出します。
  - VRM の版
  - 目・胸・指の骨
  - 会話の15の顔に合う表情
  - 口の形とまばたき
  - 再配布できるか（VRM 1.0 は `allowRedistribution`、0.x は CC0・CC_BY）
- **合わせ込み**：`fits.json` に保存します（Kei と同じファイル）。着用は試着で、作品の着用は変えません。
- **自分のパーツ**（`app/src/main/workshop.js`）：読み込んだ VRM・VRMA・GLB は、`data/studio/me.workshop/` のふつうのパッケージに入ります。
  - このフォルダは作業フォルダとして Kei につながっているので、Kei ですぐ使えます。
  - 入れる前に Kei と同じ検査（`readManifest`・`checkGlb`）をし、通らないファイルは残しません。
  - 名前・作者・ライセンスを付けて zip に書き出せます。
- **Kei で確認**：Kei がいま表示している作品のキャラクターを、選んだキャラクターに変えます（確かめてから変えます）。

## Kei Scene（S3）
- **描画とつながり**：Kei と同じ `activity.js`・`bindings.js`・`content.js` を読み込みます。演出を選ぶのも、物のクリックで何をするかを決めるのも Kei と同じ処理で、変更は作品（`works.json`）に入ります。
- **状態を試す**：スイッチで、Kei がふだん受け取るのと同じイベントを出します。
  - `kei:sessions`・`kei:focus`
  - 新しく加えた `kei:session-notice`（作業の完了・失敗）
  - `body.reading-open`・`#user-echo.is-waiting`
  - `KeiActivity.plugin()`（プラグインの活動）

  そのため、優先の順番も Kei と同じになります。
- **Kei が持っているもの（`offers.json`）**：Kei Desktop が、開けるプラグインのページと、見たことのあるプラグインの活動を書き出します。Studio はこれを読んで選択肢にします。アプリのコードはどのプラグインも名指ししません。
- **印**：汎用レンダラーの `marks()` が、場所・カメラ・クリックできる物の画面上の位置を返します。`view(name)` で、そのカメラから見られます。
- **クリック**：`content.js` が `kei:object-click` を出すので、何が起きるかを画面に出せます。演出はその場で再生し、ページを開く動作は「Kei で開きます」と知らせます。
- **Kei 本体の変更**：部屋に待機のモーションがない作品で、何も起きていないときに T ポーズになっていました。作品の最初の演出をするように直しました。
- **部屋の読み込み**：部屋（GLB）も「自分のパーツ」に入ります。読み込むと、その部屋で新しい作品を作る画面になります。印の位置や部屋の形を変えるのは、Blender（Kei Scene Tools）の役目です。

## 入口と最初の一歩（S4）
- 左上の「Model・Scene・Render」で、どの画面からでもほかの画面を開けます（開いていれば前に出ます）。
- Kei Desktop の「詳細設定 → 作品」に「Kei Studio で作る」があります。`kei:studio:open` が、Kei と同じ Electron で `app/src/studio/main.js` を起動します。
- 最初の画面に「はじめての方へ」（見本 → 触る → Kei で確認）。見本はまとめて入れられます。Model と Scene も、空のときは見本を勧めます。
- Windows のショートカット：`Kei のショートカットを作る.cmd`（`scripts/shortcuts.ps1`）で、デスクトップとスタートメニューの「Kei」に作ります。アイコンは `app/assets/icons/`（`sdk/samples/make_studio_icons.py` で作成）。
- 言葉：画面では「シーン」を「部屋」に統一しました（Kei の作品画面と、作品の確認の文も含みます）。

## 場所の編集と効果（S5）
- **場所の編集**（Kei Scene）：
  - 汎用レンダラーの `ground()`・`editPlace()`・`places()` で、その場で動かして見せます。
  - 保存は `app/src/main/glb-edit.js` が部屋の GLB の `anchor.*` ノードに書きます（位置・Y 軸の向き・追加・削除）。BIN チャンクはそのまま写し、親のある場所は断ります。
  - （P1-2 から、画面の編集は作品の配置 `layout` に入り、部屋のファイルには書きません：`STUDIO-LAYOUT.md`。以下は S5 当時の作りです。）
  - `ContentLibrary.writeLinked()` が書くのは作業フォルダだけです。書いたあとも検査に通らなければ、元のファイルに戻します。入れたパッケージや同梱のパッケージは「自分用に複製」（`Workshop.addBytes`）してから動かします。
  - 図：`docs/sdk/images/studio-s5-places.png`
- **効果**（Kei Render）：
  - 自分の見た目の `tune.passes`（3つまで、各 24 KB、数値は `strength` だけ）に入ります。元の見た目の効果のあとに重なります。
  - 見本は `app/src/studio/effects.js` にあります。コンパイルは描画と同じ 1×1 の試し描きで確かめ、エラーはその場に出します。
  - 図：`docs/sdk/images/studio-s5-effects.png`

## 動画からモーションと、外部レンダラーの試験台（S6）
- **動画 → モーション**（Kei Model）：`app/src/main/mocap.js` が、既にある2つのスクリプトを順に動かします。
  - `sdk/samples/mocap/capture.py`：MediaPipe Pose で、動画からコマごとの体の位置を読み取ります。
  - `sdk/samples/mocap/mocap_to_vrma.py`：Blender と VRM Add-on で、その動きを選んだ VRM に合わせ、焼き込んで `.vrma` にします。
  - MediaPipe の環境は、Kei の Python（`runtime/python`、3.11）から `data/studio/mocap/env` に venv を作り、`pip install mediapipe==0.10.14` で入れます（「準備する」）。
  - Blender は、設定（`data/studio/settings.json`）か Program Files から探します。VRM Add-on は、Blender に入っているもの（拡張機能を含む）か、指定したフォルダのものを使います。登録されているかを `get_rna_type()` で確かめます。
  - できた VRMA は「自分のパーツ」に、一度だけ動くモーション（`loop: false`）として入ります。作業用のファイルは毎回消します。
  - 本物で確かめたこと：ジャンピングジャックの動画 4 秒（241 コマ）から、ケイの VRM に合わせた VRMA（108 KB）が約 50 秒でできました。人の映っていない動画と、VRM Add-on がないときは、理由を出して止まります。
- **外部レンダラーの試験台**（Kei Render）：
  - Studio が `entries`・`pages.open/call/close/renderAllowed` に答え、選んだページを1つだけ出します。
  - ページは Kei と同じ `PluginFrameHost`（同じ sandbox）で開き、Render API v2 のやりとりは `content.js` の `openExternal`・`onRender` をそのまま使います。
  - `KeiContent.tryRenderer()`・`stopRenderer()` で、作品の描き方を変えずに試せます。`renderDescription()` で、ページに渡す説明を見られます。
  - `kei:call` は `worker_unavailable` を返します（Studio にはプラグインのホストがありません）。
  - 画面の CSP には `frame-src file:` を足しました。

## ファイル
| ファイル | 役割 |
|---|---|
| `app/src/studio/main.js` | Electron の入口。1つだけ起動し、画面ごとに1ウィンドウ。自分のページからの呼び出しだけ受け付けます |
| `app/src/studio/preload.js` | `window.kei.content`（Kei と同じもの）、`characterAssets`、`studio.*` |
| `app/src/studio/index.html`・`studio.css`・`studio.js` | 画面（ホームと Render） |
| `app/src/studio/model.js` | Kei Model の画面 |
| `app/src/studio/scene.js` | Kei Scene の画面 |
| `app/src/studio/effects.js` | Kei Render の効果の見本 |
| `app/src/studio/marks.js`・`app/src/core/marks.js` | マーク（Model・Scene・Render で直したい所に印とコメント、エージェントに頼む。`STUDIO-MARKS.md`） |
| `app/src/main/glb-edit.js` | 部屋の場所を GLB に書く |
| `app/src/main/mocap.js` | 動画からモーション（MediaPipe → Blender → VRMA） |
| `app/src/main/workshop.js` | 読み込んだファイルを「自分のパーツ」にする |
| `app/assets/content/kei.studio-stage`・`sdk/samples/make_studio_stage.py` | 試着室 |
| `app/src/main/content-service.js` | パーツと自分のファイルの IPC。Kei と Studio で共通 |
| `app/src/main/user-store.js` | works・looks・fits のファイル。壊れない書き込みと、もう一方のアプリの変更の通知 |
| `scripts/studio.mjs`・`Kei Studio.cmd`・`Kei Model.cmd`・`Kei Scene.cmd`・`Kei Render.cmd` | 起動用（`node scripts/studio.mjs model`） |
| `scripts/shortcuts.ps1`・`Kei のショートカットを作る.cmd`・`Kei のショートカットを消す.cmd`・`app/assets/icons/` | Windows のショートカット |
| `docs/guide/Kei Studio をはじめる.md` | 利用者向けの入口 |

## Studio の呼び出し
| 呼び出し | すること |
|---|---|
| `studio.open(tool)` | その画面のウィンドウを開く（開いていれば前に出す） |
| `studio.samples()`・`studio.addSample(folder)` | `samples/content` の見本の一覧と導入 |
| `studio.kei()` | `{ running }`（起動用の `data/launch.lock` で判断） |
| `studio.startKei()` | `scripts/launch.mjs` で Kei Desktop を起動 |
| `studio.help(topic)` | 使い方を開く |

## 画面の決まり（「きれいでシンプルに」）
- 最初に見せるのは「何を開くか」だけ。基本の操作は1画面に5つまでにして、残りは「詳しい設定」にしまいます。
- 絵が空のときは、必ず理由（読み込み中、どのパーツが足りないか）を出します。
- 保存はパネルの下でその場で行います。Electron には `prompt()` がないため使いません。
- アクセントの色は1つ。白い面と温かい紙の地で、余白で足りるところには線を引きません。

## テスト
`tests/app/studio.test.js` で次を確かめています。
- 2つのストアと2つのライブラリ間でのファイル共有
- 本物の入口を、何もしない Electron で読み込めること
- ホームと Render の画面（描画は代役）：空の状態から、見た目を保存して Kei に表示するまで
- 古い localStorage からファイルへの移行
- 自分のパーツ：VRM・VRMA・GLB を入れる、偽物を断る、着ける場所と名前、zip 用の説明
- Kei Model の画面（描画は代役）：確認、合わせ込みのファイルへの保存、表情、試着、モーション、読み込み

- Kei Scene の画面：確認、印、カメラ、状態のスイッチで演出が選ばれること、物のクリックの説明、新しい作品
- `offers` の書き出し（前に見た活動を残すこと）、`kei:session-notice`

描画は本物の汎用レンダラーで、`light-tools/run/scene.mjs`（`docs/sdk/images/studio-s3-scene.png`）と `light-tools/run/model.mjs` を使って確かめています（立つ・座る・持つ、腕の開き、顔、VRM 0.x の読み込みと眼鏡）。
