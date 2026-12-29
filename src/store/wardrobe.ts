import { appearanceAt, onstageAt, wearKey, wearValue, wornBy, wornIn } from '../core/appearance';
import { t } from '../i18n/runtime';
import { useScriptNav } from './scriptNav';
import { useViewerStore } from './useViewerStore';

/**
 * What characters have been given to wear, as by a scene in which they change. Beside the script it is written
 * to the line that is shown, and holds from there on; in a chat it belongs to that chat.
 */
const lineShown = (): number => {
  const { stagePosition, activeCartridge } = useViewerStore.getState();
  return stagePosition && stagePosition.owner === activeCartridge ? Math.max(0, stagePosition.index) : 0;
};
const scriptOf = (): any => useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu;

/** '' for the usual clothes. */
export function wornNow(actor: string): string {
  const s = useViewerStore.getState();
  return wornBy(scriptOf(), lineShown(), actor, s.clothingConfirmed[actor], s.chatMode ? wornIn(s.worldAxesState)[actor] : undefined);
}

/** Only until the work is closed: for whoever is not on the stage at this line, or when nothing can be written. */
function forNow(actor: string, outfit?: string): void {
  useViewerStore.setState((s) => {
    const { [actor]: _was, ...others } = s.clothingConfirmed;
    return { clothingConfirmed: outfit !== undefined ? { ...others, [actor]: outfit } : others, clothingPreview: null };
  });
}

let before: Promise<unknown> = Promise.resolve(), visit = 0;
// Closing, reopening (even the same ID), or moving to/from a chat cancels work from the old visit.
useViewerStore.subscribe((s, last) => {
  if (s.activeCartridge?.id !== last.activeCartridge?.id || s.chatMode !== last.chatMode || (s.loading && !last.loading)) visit++;
});
export function wear(workId: string, actor: string, outfit: string): void {
  const s = useViewerStore.getState();
  if (s.activeCartridge?.id !== workId) return;
  // A picture picked by hand would hide the new clothes.
  const { [actor]: _picked, ...portraitSel } = s.portraitSel;
  useViewerStore.setState({ portraitSel });
  forNow(actor);
  if (s.chatMode) { s.selectWorldAxisOption(wearKey(actor), wearValue(outfit), 'immediate'); return; }
  const index = lineShown(), epoch = visit, selected = scriptOf(), lineId = selected?.lines?.[index]?.lineId;
  const sameVisit = () => visit === epoch && useViewerStore.getState().activeCartridge?.id === workId && !useViewerStore.getState().chatMode;
  before = before.then(async () => {
    const now = useViewerStore.getState(), script = scriptOf();
    if (!sameVisit()) return;
    // Do not let a newly inserted or reordered line inherit an earlier line's wardrobe choice.
    if (!script?.lines?.[index] || (lineId ? script.lines[index].lineId !== lineId : script !== selected)) {
      useViewerStore.setState({ error: '着替えの対象行が変更されたため、衣装を保存しませんでした。表示する行を確認して、もう一度選んでください。' });
      return;
    }
    const onStage = onstageAt(script, index).has(actor);
    // Worn on this line alone, it would be gone again on the next.
    if (onStage && (appearanceAt(script, index, actor).outfit ?? '') === outfit && !script.lines[index]?.lineLooks?.[actor]?.outfit) return;
    const unsaved = useScriptNav.getState().dirty;
    if (!onStage || unsaved) {
      forNow(actor, outfit);
      if (unsaved) useViewerStore.setState({ notice: '未保存の本文があるため、着替えは台本に記録していません。表示だけを変えました。' });
      return;
    }
    const undone = now.canUndoStructure;
    try {
      await now.saveLook(index, actor, { outfit }, 'wear', script);
      if (!sameVisit()) return;
      const name = script.cast[actor]?.name || actor;
      const said = outfit ? t('{0}の衣装を、{1}行目から「{2}」にしました。', [name, index + 1, outfit]) : t('{0}の衣装を、{1}行目からいつもの服に戻しました。', [name, index + 1]);
      useViewerStore.setState({ notice: undone ? `${said}${t('行の追加や削除は、これより前へは取り消せなくなりました。')}` : said });
    } catch (e) {
      if (!sameVisit()) return;
      if (lineId && scriptOf()?.lines?.[index]?.lineId !== lineId) {
        useViewerStore.setState({ error: '着替えの対象行が変更されたため、衣装を保存しませんでした。' });
        return;
      }
      forNow(actor, outfit);
      useViewerStore.setState({ error: e instanceof Error ? e.message : '着替えを台本に記録できませんでした。' });
    }
  });
}
