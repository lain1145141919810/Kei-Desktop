# Scene SDK — 部屋・場所・カメラ・照明・演出のつながり

全体の設計は `DESIGN.md`。ここでは部屋（GLB）の作り方と、複数の動きやカメラがつながる演出、時間帯、制作中フォルダを書きます。

## いちばん手軽な作り方：Blender アドオン「Kei Scene Tools」
1. `sdk/blender/kei_scene_tools.zip` を Blender（4.2 以降）の 編集 → プリファレンス → アドオン → インストール で入れる。
2. 3D ビューのサイドバー（N キー）→「Kei」タブ。
   - **場所を置く**：3D カーソルの位置に `anchor.<種類>.<名前>` を置く。矢印の前（Blender の -Y）を向いて立つ。Z 回転で向きを変える。
   - **カメラを置く**：今の視点から `camera.<名前>` を置く。
   - **クリックできる物にする**：選んだ物に表示名・役割・クリックの動作を付ける。
   - **実際の情報を映す画面にする**：エージェントの状態・集中タイマー・時計。
   - **窓にする**：昼に明るく光る（発光のあるマテリアルに）。
   - **時間帯での明るさ**：選んだライトを 日光／照明／夜だけ／いつも同じ に。
   - パネルの下に、場所・カメラ・物の数と、足りないもの（立つ場所がない など）が出る。
3. **Kei のパーツとして書き出す**：フォルダとパッケージID（作者.名前）を指定。`<名前>.glb` と `kei-content.json` ができる（既存の `kei-content.json` のほかの項目は残る）。
4. Kei で「制作中のフォルダをつなぐ」（下記）にすると、書き出すたびに Kei の画面が変わる。

見本の図書館（`samples/content/author.library-scene`）は、このアドオンのボタンだけで作っています（`sdk/samples/make_library.py`）。

## 名前とカスタムプロパティ（アドオンを使わなくても同じ）
書き出し：glTF 2.0、「glTF Binary (.glb)」、含める：カスタムプロパティ・カメラ・パンクチュアルライト。ライトは「Lighting Mode: Raw」がおすすめ。

| Blender で | 名前・プロパティ | Kei での意味 |
|---|---|---|
| エンプティ | `anchor.種類.名前` | 場所。種類は共通の語：`stand`・`seat`（座面の高さに置く）・`desk`・`window`・`bed`・`floor`、通り道は `walk`。-Y を向く。`spot.名前` は `anchor.stand.名前` |
| カメラ | `camera.名前` | 演出で選べるカメラ。`camera.main`（なければ最初のもの）が既定 |
| 物 | `object.名前` または `kei_object = "表示名"` | クリックできる物。子をクリックしても親として扱う |
| 〃 | `kei_role` | 役割（`agent-console`・`bookshelf`・`calendar`・`music` …）。作品ごとに機能を結べる |
| 〃 | `kei_action` | クリックの既定の動作（`open:sessions` など）。ユーザーが変えられる |
| 面 | `kei_screen = "agent"・"focus"・"clock"` | 実際の情報を映す（中身は Kei が描く） |
| 面 | `kei_window = true` | 窓。発光の強さが昼に明るく夜に暗く |
| ライト | `kei_light = "sun"・"lamp"・"night"・"always"` | 時間帯での明るさ。付けないと サン＝sun、ほか＝lamp |
| メッシュ | `kei_shadow = false` | 影を落とさない |

## 演出：ひとつの場面から、つながる場面まで
作り手が複雑さを選べます。

**1 場面**（場所＋カメラ＋モーション）：
```json
{ "id": "me.room/reading", "title": "読む", "anchor": { "type": "seat" }, "camera": "auto", "motion": { "loop": "me.moves/sit-read" } }
```

**つながる場面**（`steps`）：順に演じ、場所が変わるときは立ち上がり → 歩き → 向きを変え → 座る を Kei が行います。
```json
{ "id": "me.moves/break", "title": "一息つく",
  "moves": { "walk": "me.moves/walk", "standUp": "me.moves/stand-up", "sitDown": "me.moves/sit-down" },
  "steps": [
    { "anchor": { "type": "window" }, "via": ["anchor.walk.aisle"], "camera": "track",
      "motion": { "start": "me.moves/stretch", "loop": "me.moves/gaze-out" }, "seconds": 9 },
    { "anchor": { "type": "seat" }, "camera": "auto", "motion": { "loop": "me.moves/sit-read" } }
  ] }
```
- 各ステップは 1 場面と同じ項目（`anchor`・`camera`・`motion`・`expression`・`hold`・`wear`・`talk`）に、`seconds`（その場にいる時間。最後のステップは省くとそのまま）と `via`（通り道の場所の名前）。
- `camera`：名前・`auto`（正面）・`track`（その場のカメラが向きだけ変えて追う）。移動中は部屋のメインカメラが追います。
- `moves`：歩く・立ち上がる・座るモーション。`walk` がないと場所の間は切り替え（確認画面に表示）。
- `loop: true` で最初に戻ってくり返す。
- 話しかけられると、その場の `talk` で答え、答え終わるまで次へ進みません。歩いている途中に話しかけられたら、着いてから向き直ります。
- 作品に歩くモーションがあれば、**演出が変わるときも**（読書 → 待つ など）その場所まで歩きます。

## 時間帯
作品の「時間帯」：いまの時刻に合わせる（既定）／朝／昼／夕方／夜。`kei_light` と `kei_window` を付けたものが変わり、環境光と露出も夜は下がります。どれだけ暗くなるかは部屋の照明の強さしだい（作者の表現）。

## 制作中のフォルダ
作品 →「制作中のフォルダをつなぐ…」で `kei-content.json` のあるフォルダを選ぶと、コピーせずにそのまま読み、変更を見張ります。Blender で書き出し直すと、表示中の作品がすぐ読み直されます（`（制作中）` と表示）。
- 読むのは `kei-content.json` に書いたファイルだけ。リンク（シンボリックリンク）は読みません。
- 「つなぐのをやめる」はつながりを外すだけで、フォルダは消しません。
- 同じ ID のパッケージを入れている間はつなげません（先に削除）。
