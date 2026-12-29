# 情報のみ行（line.infoOnly）データと保存API

台本の1行を、本文と舞台演出（登場・退場・交代・CG・表情など）だけを表示し、
音声の生成・再生を行わない「情報のみ」の行として手動で切り替えられます。

## データ形式

各行（`card.data.extensions.byobu.lines[index]`）に任意の真偽値を持ちます。

```ts
type ByobuLine = {
  // ...既存フィールド
  infoOnly?: boolean; // true のときだけ情報のみ。false / 省略は通常の行。
  reading?: string;   // 本文と別の読み上げ文（空文字不可）。本文変更保存で古い値は削除。
};
```

- `infoOnly === true` の行だけが情報のみとして扱われます。文字列 `"true"` や数値は不正です。
- 切り替えは既存の音声参照（`audioParts` / `detachedAudioParts`）、音声確認情報
  （`voiceReview`）、`reading`、テイク・メモ・採用状態を一切変更しません。
- 解除（`false`）すると `infoOnly` プロパティを削除し、元の行データへ完全に戻ります。
- `.byobu` / 制作バックアップ / 通常の作品カードでは値をそのまま保持します。
  鑑賞用 `.charx` の書き出しでは、情報のみ行の同梱音声参照と採用テイクを出力しません
  （制作側のデータは変更しません）。
- 情報のみ行は台本化（行の分割）できません。先に情報のみを解除してください。

## API

### 純粋関数（`src/core/scriptEdit.ts`）

- `lineInfoOnly(line): boolean`
  - 行がオブジェクトで `line.infoOnly === true` のときだけ `true`。
- `setLineInfoOnly(script, index, infoOnly): any`
  - 入力を変更せず複製した台本を返す。`infoOnly === true` で `infoOnly: true` を設定、
    `false` でプロパティを削除する。それ以外のフィールドは保持する。
  - 行番号・真偽値・既存の `infoOnly` 型を検証し、不正なら日本語エラーを投げる。

`scriptEditIssue` は `infoOnly` が真偽値であること、`reading` が空でない文字列で
あることを検証し、`checkWorks`・`.byobu` 復元・`.charx` 取り込み・バックアップ・
行のごみ箱検証から共有されます。

### Store（`useViewerStore`）

```ts
setLineInfoOnly(index: number, infoOnly: boolean): Promise<void>
```

- `db.cartridges` のみを1トランザクションで更新し、`db.audio`・素材・テイク・メモ・
  採用状態には触れません。
- 保存開始時の作品カードとアクティブ作品が変わっていた場合は競合エラーで中止します。
- 未保存の本文、演出編集、再生中、音声の準備中は `assertStructureReady` により拒否します。
- 成功・競合時に構造の取り消し／やり直し履歴を無効化し、古い履歴で上書きさせません。

### ScriptEditor

- 行見出しの［情報のみ］ボタン（`data-info-only-toggle`、`aria-pressed`）で即時保存します。
- ダイアログに `data-info-only`、行見出しに状態表示（`data-info-only-status`）と
  説明（`data-info-only-note`）を表示します。
- 未保存の本文がある間は切り替えボタンを無効化します。
- 情報のみ行では台本化アシスタントを無効化し、理由を表示します。
- 読み上げプレビューは `reading` があれば本文未変更時のみそれを使い、本文を編集した
  ときは現在の本文（draft）を優先します。本文変更を保存すると古い `reading` は
  削除され、新しい本文を古い読みで再生しません。

## 再生との連携

再生・TTS側は `line.infoOnly === true` の行を音声生成・再生の対象外とし、舞台演出と
送り操作は継続します。本モジュールはマーカーと永続化だけを担当します。
