# パーツのパッケージ（kei-content 形式 2）— 制作者向け

設計の全体は `DESIGN.md`。演出は具体的な部屋ではなく**型**（アンカーの種類・手・役割）で書くと、ほかの作者の部屋やキャラクターと組み合わさります。

フォルダ 1 つ＋ `kei-content.json`。**コードは入れられません**（許される拡張子：`.glb .vrm .vrma .glsl .json .png .jpg .webp`。形式 1 も読める）。
導入は 詳細設定 → シーンと描画 →「コンテンツを追加…」でフォルダを選ぶ。Kei は検査してからプロフィールへコピーし、以後はファイル名でだけ読みます（改ざんされたファイルは読みません）。

```json
{
  "kind": "kei-content", "format": 2,
  "id": "me.cafe", "version": "1.0.0", "title": "カフェ", "author": "…", "license": "CC0-1.0",
  "requires": [{ "id": "me.motions", "version": "1.2.0" }],
  "characters":   [{ "id": "me.cafe/robo", "title": "ロボ", "file": "robo.vrm" }],
  "motions":      [{ "id": "me.cafe/type", "title": "タイピング", "file": "motions/type.vrma", "loop": true }],
  "scenes":       [{ "id": "me.cafe/cafe", "title": "カフェ", "file": "cafe.glb", "character": "me.cafe/robo",
                     "home": "spot.home", "camera": "camera.main", "idle": "me.cafe/idle", "look": "generic.standard" }],
  "props":        [{ "id": "me.cafe/cup", "title": "カップ", "file": "cup.glb" }],
  "wearables":    [{ "id": "me.cafe/apron-badge", "title": "名札", "file": "badge.glb", "bone": "chest", "offset": [0.05, 0.05, 0.1] }],
  "performances": [{ "id": "me.cafe/tea", "title": "座ってお茶", "anchor": { "type": "seat" }, "camera": "auto",
                     "motion": { "start": "me.cafe/sit-down", "loop": "me.cafe/sip", "end": "me.cafe/stand-up" },
                     "hold": [{ "prop": "me.cafe/cup", "hand": "right", "offset": [0.03, 0, 0.05], "rotation": [0, 0, 0] }],
                     "talk": { "motion": "me.cafe/sit-talk", "look": "camera", "overlay": "left-arm" }, "wear": ["me.cafe/apron-badge"],
                     "expression": "relaxed" }],
  "looks":        [{ "id": "me.cafe/ink", "title": "インク", "base": "toon", "outline": 1.2, "exposure": 1.0,
                     "environment": 0.6, "shadows": true, "background": "#efe8da", "post": "ink.glsl",
                     "uniforms": { "paper": [0.96, 0.93, 0.86], "amount": 0.85 } }],
  "bindings":     { "rules": { "agent.running": "me.cafe/tea" }, "roles": { "agent-console": "open:sessions" } },
  "files": ["textures/extra.png"]
}
```

## 規則
- ID は `パッケージID/名前`。自分のパッケージの物は自分の ID で始める。**ほかのパッケージの物も参照できる**（`requires` に書く）。
- 演出の `anchor.type`（`seat`・`stand`・`desk`・`bed`・`window` など自由な語）があるシーンなら、どこでも使える。`scene` を書くとそのシーン専用。
- `camera: "auto"` は自動の正面カメラ。名前を書いてそのシーンにないときも自動になる。
- `hold`：小道具を左手・右手に。オフセットと回転は手の骨の向き（VRM ヒューマノイドの共通の軸）で、キャラクターが違っても同じ意味。
- `talk`：話しかけられたとき。`motion`（話す姿勢）、`look`（`camera`／`none`）、`overlay`：HAST-SEC の身振りに使わせる骨（`upper`・`right-arm`・`left-arm`・`head`・`none`・`all`）。
- `bindings.roles`：シーンの作者が、物の役割ごとにすすめる機能。
- `wearables`・演出の `wear`：身に着ける物（`MODEL.md`）。
- `character` を省いたシーンは、ケイ（公式の VRM）が立つ。
- GLB・VRM・VRMA は**外部ファイルを参照しない**こと（Blender の glTF 書き出しで「glTF Binary (.glb)」）。
- `bindings` は**おすすめ**。ユーザーが「このシーンのおすすめのつながりを使う」を押したときだけ使われる。
- 上限：1 ファイル 128 MB、合計 512 MB、パッケージ 100 個。

## 足りないとき
- `requires` が未導入・古い → 一覧に「不足：…」。そのシーンを選んでいても公式オフィスに戻し、**選択は残す**。導入すれば戻る。
- つながりの表が未導入の演出を指している → 消さずに「未導入のコンテンツを使うつながり」として表示。
- 描画（ルック）のシェーダーがコンパイルできない → 理由を表示して標準の描画で続ける。

関連：`SCENE.md`（Blender での印の付け方）、`RENDER.md`（ルックと Render API）、`WORKFLOW.md`（制作手順）、`DESIGN.md`（活動と役割の一覧）。
