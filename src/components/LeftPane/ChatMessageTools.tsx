import React, { useLayoutEffect, useRef, useState } from 'react';
import { useViewerStore } from '../../store/useViewerStore';
import { isSummarized } from '../../core/chatEdit';
import type { ChatMessage } from '../../types/storage';
import { useEpisodes } from '../../store/episodes';
import { t, useLanguage } from '../../i18n/runtime';

const SummaryNote: React.FC<{ index: number }> = ({ index }) => {
  const told = useViewerStore((s) => !!s.activeSession && isSummarized(s.activeSession, index));
  return told ? <span className="byobu-chat-note" data-chat-summarized>この発言は長期記憶の要約に含まれています。要約は自動では直りません。</span> : null;
};

/** What can be done with a message already in the chat, one press away from its footer. */
export const MessageTools: React.FC<{ index: number; id: string; later: number; disabled: boolean; onEdit: () => void }> = ({ index, id, later, disabled, onEdit }) => {
  const lang = useLanguage();
  const deleteChatMessage = useViewerStore((s) => s.deleteChatMessage);
  const branchChat = useViewerStore((s) => s.branchChat);
  const [open, setOpen] = useState<'' | 'tools' | 'delete'>('');
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (open) row.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
  const act = (run: () => void) => { setOpen(''); run(); };
  return (
    <>
      <button type="button" data-chat-tools aria-label="この発言の操作" title="編集・削除・分岐" aria-expanded={!!open} disabled={disabled}
        onClick={() => setOpen(open ? '' : 'tools')}>⋯</button>
      {open && !disabled ? (
        <div ref={row} className="byobu-chat-tools" role="group" aria-label="この発言の操作">
          {open === 'tools' ? (
            <>
              <button type="button" data-chat-edit onClick={() => act(onEdit)}>編集</button>
              <button type="button" data-chat-delete onClick={() => setOpen('delete')}>削除…</button>
              <button type="button" data-chat-branch title="この発言までを写した別のチャットで続けます。今のチャットは残ります" onClick={() => act(() => void branchChat(index))}>ここから分岐</button>
              <button type="button" data-chat-keep title="この発言のあたりを、あとで見直せる思い出にします" onClick={() => act(() => useEpisodes.setState({ keep: { from: 'chat', messageId: id } }))}>思い出に残す…</button>
            </>
          ) : (
            <>
              <span className="byobu-chat-note">削除すると元に戻せません。</span>
              <SummaryNote index={index} />
              <button type="button" data-chat-delete-one onClick={() => act(() => void deleteChatMessage(index))}>この発言だけ削除</button>
              {later > 0 ? (
                <button type="button" data-chat-delete-rest onClick={() => act(() => void deleteChatMessage(index, true))}>
                  {t('これ以降をすべて削除（{0}件）', [later + 1], lang)}
                </button>
              ) : null}
              <button type="button" onClick={() => setOpen('')}>やめる</button>
            </>
          )}
        </div>
      ) : null}
    </>
  );
};

/** The text of one message, in place of its bubble's content. */
export const MessageEditor: React.FC<{ index: number; message: ChatMessage; later: number; disabled: boolean; close: () => void }> = ({ index, message, later, disabled, close }) => {
  const lang = useLanguage();
  const editChatMessage = useViewerStore((s) => s.editChatMessage);
  // What is saved replaces this text, and no other that may be shown by then.
  const [origin] = useState(message);
  const text = origin.data, user = origin.role === 'user';
  const [draft, setDraft] = useState(text);
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const whole = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, Math.max(120, Math.round(window.innerHeight * 0.5)))}px`;
  }, [draft]);
  useLayoutEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  // The buttons below the text are what must not be out of sight.
  useLayoutEffect(() => { whole.current?.scrollIntoView({ block: 'nearest' }); whole.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }); }, [asking]);
  const save = (resend: boolean) => {
    if (!resend && draft.trim() === text.trim()) { close(); return; }
    // With `resend` the promise lasts until the reply is there; the box closes as soon as the text is in.
    void editChatMessage(index, draft, resend, { origin, onSaved: close });
  };
  const empty = !draft.trim();
  return (
    <div ref={whole} className="byobu-chat-edit" data-chat-editor>
      <textarea ref={box} aria-label="発言の編集" value={draft} onChange={(e) => { setDraft(e.target.value); setAsking(false); }} />
      <SummaryNote index={index} />
      {asking ? (
        <div className="byobu-chat-tools">
          <span className="byobu-chat-note">{t('この発言より後の{0}件を削除して、返事をもらい直します。残したいときは、先に分岐してください。', [later], lang)}</span>
          <button type="button" data-chat-resend-yes disabled={disabled || empty} onClick={() => save(true)}>削除して送り直す</button>
          <button type="button" onClick={() => setAsking(false)}>やめる</button>
        </div>
      ) : (
        <div className="byobu-chat-tools">
          <button type="button" data-chat-edit-save disabled={disabled || empty} onClick={() => save(false)}>保存</button>
          {user ? <button type="button" data-chat-resend disabled={disabled || empty} title="直した発言で、返事をもらい直します" onClick={() => (later > 0 ? setAsking(true) : save(true))}>送り直す</button> : null}
          <button type="button" data-chat-edit-cancel onClick={close}>取り消す</button>
        </div>
      )}
    </div>
  );
};
