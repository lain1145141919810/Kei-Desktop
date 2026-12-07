<div align="center">

<img src="./app/assets/icons/kei-desktop.png" alt="Kei Desktop" width="116" />

# Kei Desktop & Kei Studio

**フルリビルド版 3D デスクトップアシスタント ＆ AI 協調 3D クリエイティブスタジオ**  
<sub>ブルーアーカイブ非公式同人作品 · 日本語 / 简体中文リアルタイム切替 · 独立プラグイン体系 · フルパイプライン制作キット</sub>

[![Release](https://img.shields.io/badge/Release-v1.0.0%20Rebuilt-ff4d94?style=for-the-badge)](https://github.com/lain1145141919810/Kei-Desktop/releases)
[![Platform](https://img.shields.io/badge/Windows-x64%20Installer-2563eb?style=for-the-badge&logo=windows)](#%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%89%E3%81%A8%E3%82%A4%E3%83%B3%E3%82%B9%E3%83%88%E3%83%BC%E3%83%AB)
[![Bilingual](https://img.shields.io/badge/UI-%E6%97%A5%E6%9C%AC%E8%AA%9E%20%7C%20%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-10b981?style=for-the-badge)](#1-3d-%E3%83%87%E3%82%B9%E3%82%AF%E3%83%88%E3%83%83%E3%83%97--%E6%97%A5%E4%B8%AD%E3%83%90%E3%82%A4%E3%83%AA%E3%83%B3%E3%82%AC%E3%83%AB%E5%88%87%E6%9B%BF)
[![License](https://img.shields.io/badge/License-MIT-64748b?style=for-the-badge)](./LICENSE)

**[ 🇨🇳 简体中文 ](./README.md)** &nbsp;·&nbsp; **[ 🇯🇵 日本語 ](./README.ja.md)** &nbsp;·&nbsp; **[ 🧩 プラグイン集 ](./plugins/README.ja.md)** &nbsp;·&nbsp; **[ 🛠️ Creator Kit ](./creator-kit/README.ja.md)**

</div>

---

<p align="center">
  <img src="./docs/showcase/icons_showcase_ja.png" alt="Kei Desktop & Kei Studio 6 種の専用アプリアイコン" width="100%" />
</p>

## ✨ リビルド版 v1.0.0 の特長

**Kei Desktop v1.0.0** は従来の単一ウィンドウ構成を一新し、**「3D デスクトップ本体 ＋ 5 アプリ構成の制作スタジオ（Kei Studio）＋ 権限管理プラグイン基盤 ＋ AI エージェント MCP 連携」** を統合した新世代アーキテクチャへと進化しました。

- **🏠 3D 空間デスクトップコンパニオン（Kei Desktop）**：汎用 3D レンダラー（VRM 1.0 / Live2D / GLB 部屋 / カスタム GLSL シェーダー）を内蔵。透明小窓モード、集中タイマー、画面観察、音声会話（TTS / オフライン ASR）、選択テキスト読み上げ、エージェント作業依頼に対応。
- **🌐 日本語・中国語バイリンガル統一インストーラー**：1 つの Windows インストーラーで**日本語**と**简体中文**の両方に対応。インストール時に既定言語を選べるほか、起動中もデスクトップ・管理画面・Studio の全画面で**再起動なしに即座に切替可能**です。
- **🎨 Kei Studio 5 つの専用ツール**：それぞれに専用アイコンと独立ウィンドウを用意——**Kei Studio**（ホーム）、**Kei Model**（VRM 合わせ込み・表情・動画モーション化）、**Kei Scene**（部屋・アンカー・演出・3D マーク）、**Kei Render**（光影・時刻・GLSL ルック）、**Kei Agent**（Codex / LLM 共同制作）。
- **📍 3D マーク／リマーク（Mark / Remark）空間フィードバック**：3D ビューポート上にピン・囲み・矢印・直線・テキストで直接修正点を書き込み、AI（Codex / Claude Code）へそのまま修正依頼。AI が修正すると緑の `✓` と返事が返り、不満があれば **「まだ直っていない…」** からリマークで何度でもブラッシュアップできます。
- **🧩 プラグイン集 ＆ Creator Kit を独立配布**：本体インストーラーはクリーンに保ちつつ、**全 12 種のプラグイン**と **Blender / SDK / MCP をまとめた Creator Kit** をそれぞれ単独パッケージとして配布しています。

---

## 📸 実機スクリーンショット

### 1. 🏠 3D デスクトップ：天気＆時間システム・CG／Live2D・拡張プラグイン・日中切替

Kei Desktop は 3D ルーム（「シャーレ執務室」および実機制作した「深夜のワーク＆レコードスタジオ」を同梱）を舞台に、**リアルタイム時刻＆天気システム（環境音合成付）**、**VRM 3D / Live2D / CG / 透明小窓の 4 形態切替**、**各種デスクトップ拡張プラグイン**、そして **日本語 / 简体中文のリアルタイム切替** を備えています。

> 💡 **すべて Kei Studio で自作可能**：ここで紹介している **3D ルーム・インタラクティブ CG 演出（タイピング／CD プレーヤーでヘッドフォン装着／ソファ読書）・CG／Live2D／VRM 表示・時間帯＆天気のカスタムルック／シェーダー・3D 小物配置・そして連動プラグインまで、すべて `Kei Studio` を使って自分で構築（または AI エージェントと共同制作）できます！**

#### 🎞️ 実機 3D インタラクティブ CG 動画デモ（タイピング・CD 機でヘッドフォン装着・ソファ読書）

ケイは静止した立ち絵ではなく、3D ルームの中で実際に生活します——作業中はデスクに着座してキーボードを叩き、机上の **3D CD プレーヤー** をクリックすると青いランプが点灯して両手でヘッドフォンを装着、休憩時には窓辺のソファでハードカバーの本を開いて静かに読書します：

<p align="center">
  <img src="./docs/showcase/cg-cd-headphones.webp" alt="3D CD プレーヤーをクリックしてヘッドフォンを装着する実機 CG" width="88%" /><br/>
  <sub><b>🎧 3D CD プレーヤーをクリック · ヘッドフォン装着 CG</b> · 机上の CD 機をクリック → LED 点灯 → HAST-SEC 動作エンジンで両手を上げてヘッドフォンを装着</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/cg-desk-typing.webp" alt="デスクで集中タイピングする実機 CG" width="100%" /><br/>
      <sub><b>⌨️ デスク集中タイピング CG</b> · デュアルモニター点灯・自然な着座とリアルタイム打鍵モーション</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/cg-sofa-reading.webp" alt="窓辺のソファで読書する実機 CG" width="100%" /><br/>
      <sub><b>📖 窓辺のソファで読書 CG</b> · 夕暮れの窓辺で金縁の本を開いてゆったり読書</sub>
    </td>
  </tr>
</table>

<p align="center">
  <a href="https://github.com/lain1145141919810/Kei-Desktop/releases/download/v1.0.0/KeiDesktop-3D-CG-Showcase-v1.0.0.mp4">
    <img src="https://img.shields.io/badge/%E2%96%B6_720p_HD_MP4_%E3%83%95%E3%83%AB%E5%8B%95%E7%94%BB%E3%82%92%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%89%E3%83%BB%E8%A6%96%E8%81%B4-2.75_MB-ff4d94?style=for-the-badge" alt="720p HD MP4 フル動画をダウンロード・視聴" />
  </a>
</p>

#### 🌦️ リアルタイム時間遷移 ＆ 天気システム（7 時間帯 × 6 天気 × 4 画質）

現実の時刻・季節に合わせて太陽角度や「今日の天気」が自動で変化し、窓外の **晴れ・曇り・雨・雪・霧・雷雨** に連動して雨音・風音・雪の静けさ・鳥や虫の声をリアルタイム合成します（「1日を早送り」で 40 秒の昼夜遷移も鑑賞可能）：

<p align="center">
  <img src="./docs/showcase/desktop-time-weather-ja.png" alt="Kei Desktop リアルタイム時間遷移＆天気システム" width="100%" />
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/desktop-film-settings-zh.png" alt="光と時間コントロールパネル" width="100%" /><br/>
      <sub><b>光と時間パネル</b> · 7 つの時間帯・6 種の天気・1日を早送り・Eco/Balanced/Cinematic/Ultra 画質</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/desktop-room-zh.png" alt="Kei Desktop 3D ステージ概覧" width="100%" /><br/>
      <sub><b>3D デスクトップ待機画面</b> · 接続状態・挨拶カード・チャットバー</sub>
    </td>
  </tr>
</table>

#### 🎬 多彩な表示モード（VRM 3D・Live2D・CG 背景・自作 3D 作品）

ワンクリックで **VRM 3D 空間**、**Live2D 立ち絵**（物理演算＋12 表情）、**純粋 CG 背景ビュー**、**透明小窓（`Ctrl+Alt+K`）**、さらに **Kei Studio** で自作した 3D 部屋や演出作品へ自由に切り替えられます：

<p align="center">
  <img src="./docs/showcase/desktop-modes-cg-ja.png" alt="VRM 3D・Live2D・CG・自作シーン実機一覧" width="100%" />
</p>

#### 🧩 デスクトップ拡張プラグイン実機（3D 道具＆キャラ演出とリアルタイム連動）

右上「拡張」から **ミュージック**（机上にクリックできる **3D CD プレーヤー** を出現させ、再生時は LED 点灯＆両手でヘッドフォンを装着してリスニング）、**集中タイマー**（上部バーに `25:00` 常駐）、**作業スプリント＆デスクボード**、**Bilibili 同時視聴** などをすりガラスパネルで即座に呼び出せます：

<p align="center">
  <img src="./docs/showcase/desktop-plugins-live-ja.png" alt="Kei Desktop 拡張プラグイン実機ギャラリー" width="100%" />
</p>

#### 🌐 日本語 / 简体中文リアルタイム切替

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/desktop-quickpanel-ja.png" alt="日本語クイックパネル" width="100%" /><br/>
      <sub><b>日本語モード</b> · 配色・画面観察・音声・表示言語をワンクリック切替</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/desktop-quickpanel-zh.png" alt="简体中文操作面板" width="100%" /><br/>
      <sub><b>简体中文モード</b> · 再起動なしで全 UI・管理画面・Studio が即時同期切替</sub>
    </td>
  </tr>
</table>

---

### 2. 🎯 Kei Studio 3D マーク／リマーク（Remark）実機ワークフロー

> 3D の貫通・浮き・ライティング崩れを文章だけで AI に伝える必要はもうありません。**Kei Scene / Model / Render** 上に直接 3D マークを打つと、3D 座標・ヒット部位名・全景＆クローズアップ画像が自動生成され、MCP 経由で Codex / Kei Agent に渡されます。修正完了後に実機画面を確認し、必要なら **リマーク（再差し戻し）** で高品質な完成状態へ追い込めます。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-scene-marks-ja.png" alt="Kei Scene 3D マーク詳細カードと AI の返事（日本語）" width="100%" /><br/>
      <sub><b>マーク詳細＆リマーク確認（日本語）</b> · 指摘内容＋差し戻し履歴＋AI の修正報告＋「まだ直っていない… / 直っている」</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-scene-marking-zh.png" alt="Kei Scene 3D マーク描画ツールバー" width="100%" /><br/>
      <sub><b>3D 空間マークツール</b> · ピン・囲み・フリーハンド・矢印・直線・文字（7 色）に対応</sub>
    </td>
  </tr>
</table>

#### 🏆 実機リマーク返工ビフォー／アフター（深夜のワーク＆レコードスタジオ）

実際の 3D マーク／リマーク反復によって、細枠チェアの貫通や影オフの浮遊感を解消し、ウォールナット製ピアノスツール・自然な着座と接地影へ仕上げた実機比較です。この完成作品（v1.0.3）は本体サンプルと Creator Kit の両方に同梱されています。

<p align="center">
  <img src="./docs/showcase/remark-before-after-ja.png" alt="Kei Studio マーク／リマーク実機比較" width="100%" />
</p>

<p align="center">
  <img src="./docs/showcase/midnight-studio-gallery-ja.png" alt="深夜のワーク＆レコードスタジオ 4 シーン実機ギャラリー" width="100%" />
</p>

---

### 3. Kei Studio 制作画面 ＆ 管理ウィンドウ

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-home-ja.png" alt="Kei Studio ホーム画面（日本語）" width="100%" /><br/>
      <sub><b>Kei Studio ホーム</b> · Model / Scene / Render / Agent をひと目で起動</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/admin-plugins-ja.png" alt="Kei Desktop 管理画面・プラグイン権限（日本語）" width="100%" /><br/>
      <sub><b>管理画面 · プラグイン権限</b> · ネットワーク・外部実行などを個別に許可</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-model-zh.png" alt="Kei Model キャラ合わせ込み" width="100%" /><br/>
      <sub><b>Kei Model</b> · VRM 1.0 チェック・体の合わせ込み・表情テスト・モーション試聴</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/showcase/studio-render-zh.png" alt="Kei Render 光影とカスタムシェーダー" width="100%" /><br/>
      <sub><b>Kei Render</b> · 標準 PBR / トゥーン / 映画風 / カスタム GLSL シェーダー編集</sub>
    </td>
  </tr>
</table>

---

## 📦 ダウンロードとインストール

[**GitHub Releases (v1.0.0)**](https://github.com/lain1145141919810/Kei-Desktop/releases) から必要なパッケージをダウンロードしてください。Electron・Node・Python・Git のポータブル実行環境がすべて含まれているため、**事前の環境構築は不要**です。

| パッケージ | ファイル名 | 内容 | 必須 |
| :--- | :--- | :--- | :---: |
| **① 本体インストーラー（日中統一版）** | `KeiDesktop-Setup-v1.0.0-win64.exe` | Kei Desktop ＋ Kei Studio 全 6 アプリ（専用アイコン付）、ポータブル実行環境、HAST-SEC 資産、「深夜のワーク＆レコードスタジオ」同梱 | ✅ 必須 |
| **② 独立プラグイン集（全 12 種）** | `KeiDesktop-Plugins-v1.0.0.zip` | 全 12 プラグインの個別 `.zip`（Windows TTS / GPT-SoVITS / SenseVoice ASR / HAST-SEC / 画面観察 / 集中 / 作業ボード / 音楽 / Bilibili / 外部レンダラー等）＋ 一括導入スクリプト | 推奨 |
| **③ フルパイプライン Creator Kit** | `KeiDesktop-Creator-Kit-v1.0.0.zip` | Blender アドオン、Universal Renderer ソース、動画モーション化ツール、見本 6 種、「深夜のワーク＆レコードスタジオ」`.blend` 原本、MCP 連携スクリプト一式 | 制作者向け |
| **④ オフライン音声認識パック** | `KeiDesktop-VoicePack-v1.0.0.zip` | SenseVoice INT8 ONNX オフライン音声認識モデル（228 MB、`F10` 音声入力用） | 任意 |

---

## 🚀 3 ステップですぐ同じ環境を再現

### Step 1：インストーラーを実行
1. **`KeiDesktop-Setup-v1.0.0-win64.exe`** を起動し、言語ダイアログで **日本語**（または **简体中文**）を選択してインストールします（管理者権限不要、既定先 `%LOCALAPPDATA%\KeiDesktop`）。
2. デスクトップとスタートメニューに専用アイコン付きで **6 種すべてのショートカット** が作成されます。

### Step 2：チャット用 API キーを登録
1. **Kei Desktop** を起動し、右上 **「操作」→「管理」→「モデル」** を開きます。
2. **会話（Chat）** カードの **「＋ モデルを追加」** から OpenAI / DeepSeek / OpenRouter / Gemini / ローカル Ollama 等の接続情報を保存すれば、すぐにケイと会話できます。

### Step 3：プラグイン・音声・AI 制作連携を追加（任意）
- **プラグイン一括導入**：`KeiDesktop-Plugins-v1.0.0.zip` を展開して **`Install-All-Plugins.cmd`** を実行（または **`Kei Setup.cmd`** へ ZIP をドロップ）し、管理画面 → プラグインから必要なものを有効化します。
- **音声機能**：標準音声は `kei.windows-tts` を有効化するだけ。オフライン音声入力は `KeiDesktop-VoicePack-v1.0.0.zip` を **`Kei Setup.cmd`** で取り込み、`kei.sensevoice-asr` を有効化すると `F10` で話しかけられます。
- **Codex / Claude Code で部屋づくり**：インストール先の **`Kei Studio を AI につなぐ.cmd`** を実行すると MCP 登録設定が表示され、Kei Studio の 3D マーク／リマーク機能と連携できます。

---

## ⌨️ ショートカットキー一覧

| キー | 機能 |
| :--- | :--- |
| `F10` | 音声入力の開始／終了（ASR 設定時） |
| `Ctrl + Alt + K` | 透明小窓（コンパクトモード）切替 |
| `Ctrl + Alt + S` | 画面観察の開始／停止 |
| `Ctrl + Alt + Q` | 選択中のテキストをケイに読ませる |
| `Ctrl + Z` / `Ctrl + Shift + Z` | Kei Studio 全体の元に戻す／やり直す |

---

## 📜 ライセンス・クレジット

- 本リポジトリの独自コードは [**MIT License**](./LICENSE) で公開しています。
- キャラクターモデル・モーション・音声・サードパーティ製コンポーネントの権利帰属については [**THIRD_PARTY_NOTICES.md**](./THIRD_PARTY_NOTICES.md) をご確認ください。
- 本作品は「ブルーアーカイブ」の非公式ファンメイド作品であり、個人利用・学習目的で制作されています。
