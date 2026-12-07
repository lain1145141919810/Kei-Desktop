# Render SDK — 同じ作品を、好きな描き方で

描き方を変えても、作品（キャラクター・部屋・演出・つながり）はそのまま、会話・エージェント・プラグインもそのまま動きます（受け入れテスト：`tests/app/ui.test.js` の acceptance）。

| 方式 | 何をする | 誰のため |
|---|---|---|
| **公式シネマティック** | 公式オフィスの高品質な描画（焼き込み GI・キャッシュ）。汎用化せず維持 | 公式の作品 |
| **汎用（Universal）** | 任意の GLB・VRM・VRMA。PBR／トゥーン、影、時間帯。見た目は「ルック」で調整 | みんな・クリエイター |
| **外部（External Render API）** | プラグインのレンダラーページ（three.js・Babylon.js・SVG・外部プログラム…）が描く | 開発者 |

## 1. みんな：画面を見ながら調整して、保存・共有
作品 →「見た目を調整（光・色・にじみ・輪郭）」。動かすと画面がすぐ変わります。
- 土台（標準／トゥーン）、影、明るさ、まわりの光
- 日光の強さ・色（青↔暖）・**向き**（影の向きが変わる）、照明の強さ（時間帯の変化はその上に）
- コントラスト・鮮やかさ・色温度・周辺を暗く、光のにじみ（ブルーム）とにじむ明るさ、輪郭線
- 「この見た目を保存…」で自分の見た目に。保存するのは**元の描き方＋調整だけ**なので小さく、「書き出す」で文字にして渡せます。
  受け取った人に元の描き方（パッケージの見た目）がなければ「未導入」と表示され、入れると使えます。

## 2. クリエイター：後処理とマテリアルをパッケージで配る
`kei-content.json` の `looks`：
```json
{ "id": "me.pack/watercolor", "title": "水彩", "base": "standard", "exposure": 1.05,
  "sun": { "intensity": 1.2, "warmth": 0.3, "angle": 40 }, "lamps": { "intensity": 0.8 },
  "grade": { "contrast": 1.05, "saturation": 0.85, "warmth": 0.2, "vignette": 0.3 }, "bloom": { "strength": 0.3, "threshold": 0.9 }, "outline": 0.4,
  "passes": [ { "post": "paper.glsl", "uniforms": { "amount": 0.8 } }, { "post": "bleed.glsl" } ],
  "materials": [
    { "match": "glass|window", "kind": "tweak", "roughness": 0.05, "opacity": 0.4, "tint": "#ddeeff" },
    { "match": "shelf|book", "kind": "toon" },
    { "match": "^rug", "kind": "glsl", "fragment": "rug.glsl", "uniforms": { "stripes": 3 } },
    { "match": ".*", "target": "character", "kind": "tweak", "tint": "#fff4e8" } ] }
```
**描く順番**：部屋とキャラクター（HDR）→ ブルーム → 合成（トーンマッピング・明るさ・色の調整・輪郭線・周辺減光、sRGB）→ `passes` を順に。

**後処理（`passes`）**：フラグメントシェーダー 1 枚ずつ（24 KB まで、6 枚まで）。前の段の絵を受け取って次へ。
入力：`tColor`（前の段の絵・表示用の sRGB）・`tDepth`（深度 0〜1）・`resolution`・`time`・`cameraNear`／`cameraFar`・`varying vec2 vUv`・`strength`、＋自分の `uniforms`（数値か 2〜4 要素の配列）。`gl_FragColor` に書く。

**マテリアル（`materials`）**：メッシュ名かマテリアル名を `match`（正規表現）で選び、順に適用。
- `tweak`：`roughness`・`metalness`・`tint`（色を掛ける）・`emissive`（発光の強さ）・`opacity`
- `toon`：2 段の陰影
- `glsl`：自分のシェーダー（部屋のメッシュのみ。キャラクターのスキンには使えない）。入力：`map`・`color`・`time`・`sunDirection`、頂点からは `vUv`・`vNormal`・`vWorld`（`vertex` を省いたとき）、＋自分の `uniforms`
- `target`：`scene`（既定）・`character`・`all`

コンパイルできないシェーダーは、その部分だけ外して理由（ドライバーのエラー）を表示し、残りで描き続けます。

## 3. 開発者：External Render API v2
外部レンダラーは**プラグイン**の `renderer` 枠（権限 `render.scene`、機能 `renderer-pages-v1`、ページ 6 MiB まで）。隔離された iframe（ネットワークなし）で、Kei とは `postMessage` だけで話します。

### ページ → Kei（答えは `{ type: "kei:result", id, ok, result | error }`）
| type | 内容 | 答え |
|---|---|---|
| `kei:render-ready` | 準備完了（15 秒以内） | 作品の説明（下記） |
| `kei:render-read` | `{ package, file }`（この作品が使うパッケージのファイルのみ）または `{ official: "character" }` | `{ bytes: ArrayBuffer }` |
| `kei:render-pick` | `{ object }`：クリックされた物 | 動作はユーザーのつながりどおり |
| `kei:render-error` | `{ message }`：描けない → 汎用に戻す（選択は残す） | — |

### 作品の説明（`api: 2`）
```js
{ api: 2, work: { id, title }, package,
  scene: { id, title, package, file, home, camera, anchors[{name,type}], cameras[], objects[{id,label,role,action}], screens[] },
  character: { id, package, file } | { id: "kei", official: true },
  motions: [{ id, package, file, loop }], props: [{ id, package, file }], wearables: [{ id, package, file }],
  performances: [{ id, title, anchor, camera, motion, hold, wear, talk, steps, moves, … }] }
```

### Kei → ページ
- `{ type: "kei:render", kind: "state", state }`（変わるたび）：`performance`・`conversation`（listening／speaking）・`overlay`（HAST-SEC の身振りのクリップ）・`face`・`gesture`・`activity[]`・`labels`・`speaking`・`thinking`・`environment { theme, hour }`
- **`{ type: "kei:render", kind: "pose", pose }`（10 回／秒、v2）**：その瞬間の体そのもの。固定モーション・会話・HAST-SEC・顔の層をすべて重ねた結果。
  ```js
  pose = { root: { position: [x,y,z], yaw }, hips: [x,y,z], bones: { hips: [x,y,z,w], spine: …, leftUpperArm: … },   // 正規化ボーンのローカル回転（休み = 単位、VRM 1.0 の軸）
           expressions: { happy: 0.45, … }, camera: { position, quaternion, fov },
           attached: [{ id, kind: "hold"|"wear", position, quaternion, scale }] }                         // 手に持つ物・身に着ける物
  ```
  外部レンダラーはモーションの再生を作らなくても、`bones` をそのまま自分の骨に当てれば同じ姿になります。
- 会話の内容・鍵・ほかのプラグインのデータは渡しません。

### 外部プログラムで描く：見本 `kei.render-blender`
Blender がケイの部屋・キャラクター・小物を、Kei のその瞬間の姿勢とカメラで描きます（Cycles か EEVEE の一枚絵。姿勢が変わると描き直し）。
- 入れ方：`kei.render-blender-1.0.0.zip` を管理 → プラグインで入れ、権限を許可。設定で Blender の実行ファイル（VRM Add-on が入っていないときはそのフォルダ）。
- 仕組み：ページがファイルを 1 MiB ずつワーカーに渡し（ハッシュで保存、二度目は渡さない）、ワーカーが Blender を 1 つ起動したままにして JSON で頼み、PNG を受け取ってページが表示。
- `server.py`（Blender 内）：VRM ヒューマノイドの骨名で姿勢を当てる（軸は glTF → Blender）。自分の描画プログラムをつなぐときの手本にしてください。

## 汎用レンダラーのソース
`sdk/generic-renderer/src`（`npm install && npm run build` → `app/src/renderer/stage/generic/kei-generic-stage.js`、ソースマップ付き）。three r184・`@pixiv/three-vrm` 3.5.4・`@pixiv/three-vrm-animation` 3.5.4。公式の圧縮済みバンドルには依存しません。
開発中は `window.KeiGenericStageModule` に同じ契約のモジュールを入れると差し替わります。
