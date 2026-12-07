# 制作手順：カメラで撮った動きを Kei のモーションにする

Kei の中ではモーションキャプチャーを動かしません。外部ツールで作った**固定モーション（VRMA）**を受け取ります。
HAST-SEC のリアルタイム動作（公式シネマティック）はそのまま残り、固定モーションと並んで使えます。

**ボタン一つで行うとき**：Kei Model の「読み込む」→「動画からモーションを作る…」が、下の手順 1〜5 を順に動かします（`docs/guide/キャラクターを合わせる.md`）。ここでは、中で何をしているかと、手で行うときの方法を説明します。

## 手順
1. **撮る**：普通のカメラ（スマホ可）で全身が映るように。背景は単純、明るく。
2. **骨の位置を取る**：MediaPipe Pose（BlazePose）。
   - GUI なら Blender の **BlendArMocap**（中身は同じ MediaPipe）。
   - スクリプトなら `sdk/samples/mocap/capture.py <動画> <出力.json>`：全フレームの 3D の関節位置（メートル、腰が原点）。
3. **自分の VRM に移す（リターゲット）**：Blender で VRM を読み込み、関節ごとにエンプティを置き、骨に **Damped Track** などのコンストレイントを付ける。
   Rigify を使う場合は BlendArMocap の「Transfer」。IK を足すなら足先にも。
4. **焼く（ベイク）**：ポーズ → アニメーション → アクションをベイク（**ビジュアルキーイング**、コンストレイントを消す）。
   ここから普通のアクションなので、グラフエディターでぶれ・滑り・手の位置を直す。ループさせるなら最初と最後を合わせる。
5. **書き出す**：ファイル → エクスポート → **VRM Animation (.vrma)**。
   手順 3〜5 をまとめたスクリプト：`sdk/samples/mocap/mocap_to_vrma.py <json> <キャラクター.vrm> <出力.vrma> <VRM Add-on のフォルダ>`。
6. **登録**：`kei-content.json` の `motions` に追加し、演出で使う。ほかの VRM にも自動で合わせる（three-vrm-animation のリターゲット）。

## 検証した結果（2026-12-03）
- 動画：Wikimedia Commons「Performing jumping jacks near the ocean」（CC BY 3.0、11 秒、60fps）。
- MediaPipe 0.10.14（heavy モデル）：670 フレームすべてで人を検出。
- Blender 4.2 ＋ VRM Add-on 4.10.5：Blender で作ったロボ（`robo.vrm`）に Damped Track で移し、ビジュアルキーイングでベイク、VRMA（302 KB）に書き出し。
- Kei の汎用レンダラーで再生：動画の 0.5 / 1.0 / 1.5 秒のポーズ（腕を横・腕を上げて脚を開く・腕を下ろす）と同じ形になることを画像で確認。
- 見本パッケージの「体操する（ビデオから収録した動き）」として収録（`motions/jumping-jacks.vrma`）。
- **残る課題**：腕を上げたときにひじが元より曲がる（体の比率の違い）。手順 4 の手直しで整える部分。指・表情は取っていない。
  BlendArMocap（GUI）そのものはこの環境では試していない（同じ MediaPipe の結果を使うスクリプトで代用）。
