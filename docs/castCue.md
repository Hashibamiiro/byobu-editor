# キャスト演出（登場・退場・交代）データと保存API

ネイティブ舞台台本の行には、開始時の演出（既存の `line.enter` / `line.exit` /
`line.replace` および `line.enterAnim` / `line.exitAnim` / `line.replaceAnim`）と、
行の終了時の演出（`line.afterCast`）を保持できます。

```ts
export type CastAnimKind =
  | 'none'
  | 'fade'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'scale';

export type CastAnimSpec = {
  kind: CastAnimKind;
  ms?: number; // 0..3000 の整数（既定 400ms、kind === 'none' は 0ms）
};

export type ReplaceAnimSpec = {
  out?: CastAnimSpec; // 交代で出る人（退場）
  in?: CastAnimSpec;  // 交代で入る人（登場）
};

export type CastCue = {
  enter?: string[];
  exit?: string[];
  replace?: Record<string, string>;
  enterAnim?: CastAnimSpec;
  exitAnim?: CastAnimSpec;
  replaceAnim?: ReplaceAnimSpec;
};

line.enter / line.exit / line.replace             // 行の開始時（start）
line.enterAnim / line.exitAnim / line.replaceAnim // 行の開始時（start）のアニメーション
line.afterCast?: CastCue                          // 行の終了時（end、アニメーション含む）
```

## 登退場アニメーション（`src/core/castAnim.ts`）

開始時（`line.enterAnim` / `line.exitAnim` / `line.replaceAnim`）および終了時
（`line.afterCast.enterAnim` / `line.afterCast.exitAnim` / `line.afterCast.replaceAnim`）の
両方で、登場・退場・交代の見せ方を指定できます。

- 対応する種別（`kind`）:
  - `none`（即時）
  - `fade`（フェード）
  - `slide-left`（左から／左へ）
  - `slide-right`（右から／右へ）
  - `slide-up`（下から／下へ、足元基準）
  - `scale`（拡大・縮小／縮小、足元基準）
- 時間（`ms`）: `0`〜`3000`ms の整数（既定 `400`ms）。`kind: 'none'` のときは `0`ms 扱いとなり、`ms` は省略されます。範囲外や非整数の値は検証で拒否されます。
- 交代（`replaceAnim`）: `out`（出る人・退場）と `in`（入る人・登場）をそれぞれ独立して指定できます。
- 省略時の既定挙動: `enterAnim` / `exitAnim` / `replaceAnim` を省略（`undefined`）した場合は、既存の既定の視覚表現（デフォルト動作）がそのまま維持されます。対応する `enter` / `exit` / `replace` が空になった場合、孤立したアニメーション指定は保存時に自動で取り除かれます。

## 公開API（`src/core/castCue.ts`）

- `castIds(script, index, phase: 'before' | 'start' | 'end'): string[]`
  - 行 `index` の開始前（`before`）／開始時演出の適用後（`start`）／終了時演出の
    適用後（`end`）に舞台にいるキャストIDを、キャスト定義順で返す。
  - `start` はその行の表示中、`end` は次の行に引き継がれる状態。
- `planCastCue(script, index, timing: 'start' | 'end', cue: CastCue): any`
  - 複製した台本を返す（入力を変更しない）。
  - そのタイミングの既存フィールドを全て置き換える。`{}` は完全に解除。
    `afterCast` が空になった場合はプロパティ自体を削除する。
  - 台本全体の時系列を検証する：未来の行の登場・退場・交代との競合、同じ枠への
    登場（最大7人・暗黙の追い出し禁止）、既に舞台上の人物の重複登場、舞台に
    いない人物の退場・交代元、交代元と異なる枠の交代先を拒否する。
  - 舞台外話者になること自体は許可し、保存時に `offstageSpeakerWarnings` で
    明示確認する。
- `castIdsAtPosition(script, position): string[]`
  - 先頭 `position` 行の開始・終了演出をすべて適用した後の舞台メンバー。
- `afterCastIssue(cast, rawAfterCast, prefix?): string | null`
  - 保存データ・取り込み時の `afterCast` 形と参照先の検証。

## 他モジュールの扱い

- `stage.ts` / `speakerEdit.ts` / `structurePlan.ts` / `appearance.ts` / `native.ts`
  は `afterCast` を時系列に沿って適用する。行の表示中は終了時演出をまだ適用せず、
  次の行では適用済みになる。
- 構造の削除（`cast: 'next' | 'drop'`）は `afterCast` も他のキャスト演出と同様に
  次の行へ引き継ぐか破棄する。行のごみ箱の `transferredCast` には `afterCast` を
  含め、復元時に二重に戻さない。
- `.byobu` / 制作バックアップ / `.charx` / プロジェクト検証は `afterCast` を保持し、
  不正な形・未登録キャスト参照を拒否する。

## Store 保存（`useViewerStore.saveCastCue` / `saveCastCuesBatch`）

```ts
saveCastCue(index, timing, cue, baseScript, allowOffstage): Promise<void>
saveCastCuesBatch(steps, baseScript, allowOffstage): Promise<void>
```

- `db.cartridges` のみを更新し、音声・素材・再生状態には触れない。
- `saveCastCuesBatch` は複数の登退場変更（提案適用や複数退場の一括移動）を 1 回のトランザクションで原子的に適用する。
- `baseScript` とアクティブなカードが保存開始時のスナップショットと一致しなければ
  競合エラーで中止する。
- 変更後の台本で `offstageSpeakerWarnings` が発生し、`allowOffstage` が `true` で
  なければ保存を拒否する。
- 成功・競合時に構造の取り消し／やり直し履歴を無効化する。
