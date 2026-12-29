# 舞台背景の切り替え（`line.backdrop`）データと保存API

作品の基本背景 `script.background` に、行ごとの指示を重ねます。保存するのは指示だけで、
「今どの背景か」は毎回台本から計算します。途中再生・巻き戻し・再読込でも表示はずれません。

```ts
type BackdropCue =
  | { op: 'show'; asset: string; fx?: 'cut' | 'fade'; ms?: number }   // 登場・差し替え
  | { op: 'hide' | 'reset'; fx?: 'cut' | 'fade'; ms?: number };       // 退場／下の層へ戻す

line.backdrop?: { start?: BackdropCue; end?: BackdropCue };
```

- 指示なしは直前の背景を維持、`hide` は背景なし、`reset` は基本背景。3つは別の結果です。
- `asset` は作品内の画像素材名だけを受け付けます。URL・data URI は拒否します。
- `ms` は 0〜3000 の整数。`fx: 'fade'` で省略すると 600ms です。
- `afterCast` には入れません（未知のキーを不正として扱うため）。

## ボード連動

`byobuWorld.boards[].pins[]` と `cards[]` に `stageBackdrop?: BackdropCue` を宣言します。
ここでの `reset` は台本の背景に戻す指示です。

- 下書きへの挿入では `pendingBackdrop` として予告するだけです。背景つきのピンは、現在地も送信まで変わりません。
- 予告は最後に選んだ項目に従います。背景のない項目を選ぶ、チャットを閉じる・切り替える、送信せずに背景を反映する、のどれかで取り下げます。人物名簿を開いて戻る間は、下書きと予告の両方を残します。
- 入力欄を通らない直接送信は、その操作自身の背景だけを使います。入力欄の下書きと予告には触れません。
- 送信時に最新の作品から規則を読み直し、送った発言の `message.backdrop` に記録します。
  画像がないときや規則が消えたときは、背景を変えずに送信して通知します。ピンの現在地は `message.locationId` に記録し、読み直しでも保ちます。
- 送信しない確定は `session.backdropEvents` に、直前の発言IDとともに記録します（最大64件）。
- 発言を削除すると、その発言に付いた変更も無効になります。
- 表示名や入力文からは判定しません。`boardId` と項目IDだけで照合します。

## API（`src/core/backdrop.ts`）

- `backdropAt(script, index, 'start' | 'end')`：その時点の背景。`''` は背景なし。`index` が負なら再生前なので、作品の基本背景。
- `planBackdropCue(script, index, timing, cue | null)`：複製した台本を返す。`null` は指示の削除。
- `backdropTransition(script, from, to)`：順送り再生のときだけ演出を返す。移動は `null`。同じ再生（`run`）の中で飛ばした行は順送りとして扱う。
- `scriptBackdropAssets(script)`：台本の指示が参照する画像の一覧。
- `resolveSessionBackdrop(messages, events)`：チャットで有効な最後の確定。

保存は `useViewerStore.saveBackdropCue`（競合時は中止）、送信しない確定は `commitBoardBackdrop` です。

## 行の編集

- 移動：指示は行と一緒に動きます。
- 複製：複製先には付けません。
- 削除：次の行へ引き継ぐか、破棄するかを選びます。次の行に開始時の指示があるときは引き継げません。
- 復元：どの順に、どの位置へ戻しても、各行の指示は削除前と同じになります。引き継いだ指示が次の行に変更なしで
  残っていれば、次の行から外して元の行へ戻します（行を移動したときと同じで、指示は元の行についていきます）。
  引き継ぎ先もごみ箱にあるときは、その記録をたどって外します。
- 引き継ぎ先の開始時の指示を作者が変えた場合は、あとで同じ内容に戻しても作者自身の指示として扱い、復元時に外しません。
- `lineTrash.backdropTransferProof`：引き継ぎが実際に起きた記録にだけ付けます。印のない古い記録では、
  次の行の指示が作者自身のものかを区別できないため、次の行には触れず、両方に残します。
- 分割（台本化）：指示がある行は、先に解除するまで分割できません。
