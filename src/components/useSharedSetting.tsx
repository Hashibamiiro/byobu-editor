import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CHANGED_ELSEWHERE, NOT_STORED, settingsKept, settingsWaiting, settingsWipeGeneration, wipedSince, type sharedSetting, type SettingResult } from '../core/browserLocalStorage';
import { useLanguage } from '../i18n/runtime';

export const SETTING_CHANGED = '接続先の設定が、ほかのタブで変えた内容に合わせて変わったため、送信していません。設定を確かめてから、もう一度操作してください。';

/** A setting of a window: shown at once, stored in turn, and what another tab has changed is taken in. `onMerged` puts right those fields still being typed in that it has changed. `active`: whether the window is open, for one that stays mounted. */
export function useSharedSetting<T extends object>(setting: ReturnType<typeof sharedSetting<T>>, clean: (value: T) => T, onMerged: (value: T, mine: T) => void, active = true) {
  const [value, setValue] = useState<T>(() => setting.open());
  const [note, setNote] = useState(() => (setting.notStored() ? NOT_STORED : ''));
  const merged = useRef(onMerged), settling = useRef(-1);
  /** What was asked for in a window that has been closed is not done, though it may be open again. */
  const opened = useRef(0);
  merged.current = onMerged;
  useLayoutEffect(() => { opened.current += 1; return () => { opened.current += 1; }; }, [active]);
  useEffect(() => setting.listen((r: SettingResult<T>) => {
    if (r.value !== r.mine) setValue(r.value);
    if (r.merged) merged.current(r.value, r.mine);
    setNote(!r.saved ? NOT_STORED : r.merged ? CHANGED_ELSEWHERE : '');
  }), [setting]);
  const update = (next: T) => { const made = clean(next); setValue(made); setting.edit(made); };
  const reopen = () => { setValue(setting.open()); setNote(setting.notStored() ? NOT_STORED : ''); };
  /** Before anything is sent: an edit just made (leaving a field, say) is stored first. 'changed': the settings are not those on screen when it was asked for. */
  const settle = async (): Promise<'same' | 'changed' | 'no'> => {
    const mine = opened.current, wipe = settingsWipeGeneration();
    if (settling.current === mine) return 'no';
    if (!settingsWaiting()) return 'same';
    settling.current = mine;
    let changed = false;
    const off = setting.listen((r) => { if (r.merged) changed = true; });
    try { await settingsKept(); } finally { off(); if (settling.current === mine) settling.current = -1; }
    return opened.current !== mine ? 'no' : changed || wipedSince(wipe) ? 'changed' : 'same';
  };
  return { value, update, note, reopen, settle };
}

export const SettingNote: React.FC<{ note: string }> = ({ note }) => {
  useLanguage();
  return note ? <div role={note === NOT_STORED ? 'alert' : 'status'} className={note === NOT_STORED ? 'llm-settings-error' : 'llm-settings-status'} data-setting-note>{note}</div> : null;
};
