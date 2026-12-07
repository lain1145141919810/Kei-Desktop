# 背景ページとキャラクターの差し込み口

プラグイン API v1 への追加。特定のプラグインの知識は本体にない。例は `plugins/kei.music`。

## 背景ページ（`background-pages-v1`）
- `metadata.yaml` の `requiresFeatures` に `background-pages-v1`、`entries` に `slot: background`。
- プラグインが有効な間、デスクトップが見えない iframe（`sandbox="allow-scripts allow-forms"`）で開いたままにする。権限・操作・通信の規則は通常のページと同じ。失敗したら約 15 秒後に開き直す。
- 音は `blob:` の `<audio>` で鳴らせる（全ページ共通で `media-src blob:` を許可。ネットワークは不可のまま）。
- 本体から届くもの: `{type:"kei:shell", speaking, recording, ready}`。ケイの発話中・音声入力中・起動演出の終了後。変化時と 5 秒ごと。

## キャラクター（`character-stage-v1`、権限 `character.stage`）
背景ページから `{type:"kei:stage", id, state}` を送る。返事は `kei:result`。`state: null` で元に戻す。ページが閉じる、プラグインを止める・消すと自動で元に戻る。

| 項目 | 内容 |
|---|---|
| `accessories` | 身に着ける物（4 個まで、各 24 部品まで）。全体で 32 KB まで |
| `idle` | `"lounge"`: 待機中はソファで本を読む。仕事と会話が優先 |
| `idleSeconds` | そこへ移るまでの秒数 5〜600（既定 20） |
| `enter` | 最初に着けるときの動き（`hast.compose` の plan）。立っていて空いているときだけ |
| `props` | 部屋に置く物（3 個まで、場所ごとに 1 個）: `{id, spot, label, parts}` |
| `activity` / `activityLabel` | プラグインがいましていること（例 `music.playing`）。ユーザーが「演出と機能のつながり」で演出に結び付けられる |
| `sound` | 音を鳴らしている間 `true`（環境音が小さくなる） |

物: `{bone, parts}`。`bone` は head / neck / chest / leftHand / rightHand。長さは頭の半分の幅を 1 とし、原点は head では頭の中心、ほかは骨の位置。x は本人の左、y は上、z は前。

- 立体: `{shape:"solid", color:"#rrggbb", at, turn(度), size:[x,y,z], square:[縦,横] 0〜0.95, glow 0〜1, mirror}`
- 帯: `{shape:"tube", color, path:[[x,y,z],…] 2〜32 点, width, thick, closed, glow, mirror}`

部屋に置く物: 長さは 10 cm を 1 とし、原点は置いた面、z は部屋の手前。`spot` は desk / counter / shelf。幅・奥行き 50 cm、高さ 40 cm まで。部品に `finish`（matte / laminate / metal / ceramic）を指定でき、`glow` が 0.5 を超えると光る。部屋の家具と同じ光と影で描く。クリックすると背景ページに `{type:"kei:prop", id}` が届き、5 秒以内に 1 回だけ `{type:"kei:open", id, entry}` で自分の `extensions` ページを開ける。

数値だけを受け取り、画像・ファイル・コードは受け取らない。VRM の体と同じトゥーン材質で描く。Live2D では何も着けない。`idle` は 3D の部屋があるときだけ働く。

## 会話への参加（`companion-v1`）
背景ページから送る。文字列は引用データとしてモデルに渡り、指示としては扱わない。

- `{type:"kei:situation", id, data: 文字列 600 字まで | null}`（権限 `companion.situation`）: いまケイ自身がしていること。会話のたびにモデルへ伝わる。180 秒で忘れるので送り直す。
- `{type:"kei:remark", id, data:{event, facts}}`（権限 `companion.remark`）: 起きたことについて、ケイが人格に沿ってひとこと言う。`facts` は 12 項目まで。会話中・入力中・録音中・発話中は言わない。プラグインごとに 2 分以上あける。返事は `{said, text?, code?}`。ソファにいるときは座ったまま話す。会話の履歴には残らない。

## 描画方式（slot `renderer`、permission `render.scene`）
プラグインは「描画方式」も提供できる（External Render API、`docs/sdk/RENDER.md`）。見本：`plugins/kei.render-plan`。
