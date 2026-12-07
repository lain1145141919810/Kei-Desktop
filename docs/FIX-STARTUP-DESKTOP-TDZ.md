# KeiDesktop 起動不能の修正報告（`main.js` `DESKTOP` 初期化前参照）

- **対象ディレクトリ**：`<KeiDesktop>`
- **対象ファイル**：`app/src/main/main.js`
- **日付**：2026-12-02

---

## 現象・原因

01:24 の更新後、`Kei.cmd` から起動してもウィンドウが開かず、2 回目以降は `data/logs/launch.log` に `Already open.` のみが記録される状態になっていました。

Electron の標準エラー出力を確認したところ、ロード時に以下の例外が発生していました：

```text
App threw an error during load
ReferenceError: Cannot access 'DESKTOP' before initialization
    at Object.<anonymous> (<KeiDesktop>\app\src\main\main.js:455:34)
```

- `app/src/main/main.js` L455–457 で追加された `kei:page:stage-allowed` および `kei:page:companion` ハンドラが `DESKTOP` を参照している一方、`const DESKTOP = ["desktop"];` の宣言が L769 に置かれていたため、TDZ（Temporal Dead Zone）による `ReferenceError` が発生していました。
- エラー発生後、Electron プロセスがバックグラウンドで停止したまま `data/launch.lock` を保持し続け、後続の起動がすべて `Already open.` として終了していました。

---

## 修正内容

### `app/src/main/main.js`（L323–325, 旧 L769）

`const DESKTOP = ["desktop"];` を `ANY`・`ADMIN` の直下へ移動し、L769 側の宣言を削除しました。

```diff
 const ANY = ["desktop", "admin"];
 const ADMIN = ["admin"];
+const DESKTOP = ["desktop"];
 const avatars = new AvatarLibrary(path.join(app.getPath("userData"), "avatars"), audit);
```

```diff
 });
-const DESKTOP = ["desktop"];
 const manualVoicePreference = (() => {
```

あわせて、ハングしていた旧 Electron / Node プロセスと残留 `data/launch.lock` をクリーンアップしました。

---

## 検証結果

1. **起動検証（`KEI_SHELL_TRACE=1`）**
   - `shell.start` → `host.connected` → `host.ready` → `chat.resume` → `persona.capabilities` まで正常到達、`stderr` 出力なし。
2. **メインプロセス単体テスト**
   - `runtime/node/node.exe --test tests/app/main.test.js`：**21 / 21 PASS**。

---

## Claude への引き継ぎメモ

- 配布先 `<KeiDesktop>\app\src\main\main.js` のみ直接修正しています。上流ソース側でも `const DESKTOP = ["desktop"];` を `const ADMIN = ["admin"];` の直下へ移動して同期してください。
- 可能であれば、`main.js` のモジュールロード検証（起動スモークテスト）をテスト工程に含めておくと、今回のようなトップレベル参照エラーを事前に検知できます。
