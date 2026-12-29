# 削除した行の保管（Line Trash）API

端末内で削除した台本の1行と、その行に保存されていたテイク・採用・メモを保持する仕組みです。

## 保存先（DB v4）

| テーブル | 主キー / インデックス | 内容 |
| --- | --- | --- |
| `db.lineTrash` | `id`, `owner` | 行のメタデータ（`index` / `speaker` / `text` / `created` / 行全体の複製 `line` / 前後の `lineId` / `takeCount` / `memoCount`） |
| `db.lineTrashAudio` | `[trashId+key]`, `trashId`, `owner` | 保存済みテイク・採用・メモの実バイト（`take:` / `choice:` / `note:` キー） |

音声バイトはメタデータに埋め込まず別テーブルに `ArrayBuffer` として保存します。Blob URL・ファイルパス・エフェメラルなテイク・`enabled` やキャッシュなどの非構造行は保存しません。

## API（`src/core/lineTrash.ts`）

### `archiveDeletedLine(owner, script, index, audioRows): Promise<string>`

削除前の `script` と、その時点の `audioRows` から、削除する行（0始まり `index`）を保管し、保管IDを返します。

- `line` 全体（`audioParts` の埋め込み音声参照を含む）を複製して保持します。元の埋め込み音声バイト（`db.assets`）は読み取り・変更・複製せず、参照名だけを残します。
- `audioRows` からは、その行に紐づく保存済みテイク（`take:`）、その採用（`choice:<index>`）、それらのテイクのメモ（`note:<takeId>`）だけを、バイト列を複製して保管します。
- 呼び出し元の store トランザクション内で、`planStructureAudioRows` で削除する**前**に呼び出してください。

### `restoreDeletedLine(owner, id, script, index, audioRows): Promise<{script, audioRows}>`

現在の `script` の 0始まり挿入スロット `index`（`0..script.lines.length`、末尾挿入可）へ行を戻します。

- 構造の再配置は `planStructure(script, ..., {kind:'insert', ...})` を使い、既存の `book` / CG範囲 / 音響を行挿入に合わせて移動します。
- `audioRows` には現在の全音声行を渡し、返り値の `audioRows` は挿入後の全音声行です。既存テイク・採用を1行ずつずらし、保管したテイク・採用・メモを挿入位置へ復元します。
- 行ID・テイクIDが既存データと衝突する場合は新しいIDを割り当て、採用とメモの参照も付け替えます。
- 削除時に次の行へ引き継がれた登場・退場・交代・CGは次の行から取り戻さず、復元行にも重複させません。引き継がれた場面・演出・音響も次の行に残します。
- 計画・検証がすべて成功した後で保管行と保管バイトを削除します。失敗時は保管を残します。

### `listDeletedLines(owner, script?): Promise<LineTrashSummary[]>`

`{id, index, speaker, text, created, takeCount, memoCount, suggestedIndex?}` を新しい順で返します。

- メタデータのみ読み、`lineTrashAudio` は読みません。
- `script` を渡すと、保管時の隣接行ID（`prevLineId` / `nextLineId`）から現在の台本の挿入スロットを `suggestedIndex` として算出します（見つからなければ省略）。

### `purgeDeletedLine(owner, id): Promise<void>`

保管メタデータと音声バイトを削除します。存在しない・別作品のIDはエラーにします。

## store トランザクション

`archiveDeletedLine` / `restoreDeletedLine` は呼び出し元の `rw` トランザクションに参加します。store 側は `db.lineTrash` と `db.lineTrashAudio` をトランザクションテーブルに含めてください（例: `db.transaction('rw', db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio, ...)`）。

## テスト

```bash
node --test tests/lineTrash.mjs          # 純粋計画・衝突・引き継ぎ効果
node tests/browser/run-lineTrash286.mjs   # 実 IndexedDB（localhost:4184, 隔離プロファイル）
```

ブラウザテストは保管・一覧（音声テーブル未読込の計測付き）・復元・衝突・効果引き継ぎ・完全削除・storeトランザクション連携を確認します。
