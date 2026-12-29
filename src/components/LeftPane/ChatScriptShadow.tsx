import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useViewerStore } from '../../store/useViewerStore';
import { scriptSentOf } from '../../core/chatEdit';
import { chatScript, scriptContextRows, type ScriptSent } from '../../core/scriptContext';
import { t, useLanguage } from '../../i18n/runtime';
import { StoryText } from '../StoryText';

const FEW = 5;
const MORE = 40;

/**
 * What the chat goes on from, as the AI is given it. Until the first message that is the
 * script as it stands; from then on the copy taken with it.
 */
export function useChatScript(): { text: string; sent?: ScriptSent } | null {
  const script = useViewerStore((s) => s.activeCartridge?.card.data.extensions?.byobu);
  const wanted = useViewerStore((s) => s.llmConfig.scriptContext !== false);
  const session = useViewerStore((s) => s.activeSession);
  const started = !!session?.messages.length;
  const shown = useMemo(() => chatScript(script, session, wanted), [started ? null : script, started, session?.scriptContext, session?.scriptContextOff, wanted]);
  // Told by the last reply, in the variant shown.
  const reply = [...session?.messages ?? []].reverse().find((m) => m.role === 'char');
  return shown ? { text: shown.text, sent: scriptSentOf(reply) } : null;
}

/** The script above the chat: to be read, not to be changed here. */
export const ChatScriptShadow: React.FC<{ text: string; sent?: ScriptSent; scroller: React.RefObject<HTMLDivElement | null> }> = ({ text, sent, scroller }) => {
  const lang = useLanguage();
  const cast = useViewerStore((s) => s.activeCartridge?.card.data.extensions?.byobu?.cast);
  const rows = useMemo(() => scriptContextRows(text, Object.values(cast ?? {}).map((a) => String((a as { name?: unknown } | null)?.name ?? ''))), [text, cast]);
  const [count, setCount] = useState(FEW);
  const fromEnd = useRef<number | null>(null);
  const show = (next: number) => {
    const el = scroller.current;
    fromEnd.current = el ? el.scrollHeight - el.scrollTop : null;
    setCount(next);
  };
  // What was being read stays where it is while lines come in above it.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && fromEnd.current !== null) el.scrollTo({ top: el.scrollHeight - fromEnd.current, behavior: 'instant' });
    fromEnd.current = null;
  }, [count]);

  const from = Math.max(0, rows.length - count);
  const cut = sent ? Math.max(0, rows.length - sent.lines) : 0;
  const note = <div className="byobu-chat-sent-from" data-script-sent-from role="note">{cut === rows.length ? '長さの都合で、台本はAIに送られていません' : 'ここより前の台本は、長さの都合でAIに送られていません'}</div>;
  return (
    <section className="byobu-chat-shadow" data-chat-shadow={rows.length} aria-label="これまでの台本">
      <div className="byobu-chat-shadow-head">
        <span title="直すときは本編台本で編集します">これまでの台本</span>
        {from > 0 ? <button type="button" data-shadow-more onClick={() => show(count + MORE)}>{t('前の台本を表示（あと{0}行）', [from], lang)}</button> : null}
        {count > FEW && rows.length > FEW ? <button type="button" data-shadow-less onClick={() => show(FEW)}>たたむ</button> : null}
      </div>
      {rows.slice(from).map((row, i) => (
        <React.Fragment key={from + i}>
          {cut > 0 && cut < rows.length && from + i === cut ? note : null}
          {sent?.part && from + i === cut ? <div className="byobu-chat-sent-from" data-script-sent-part role="note">次の行は、長さの都合で終わりの部分だけがAIに送られています</div> : null}
          <p data-i18n-ignore>
            {row.name ? <span className="byobu-chat-line-speaker">{row.name}</span> : null}
            <StoryText text={row.text} />
          </p>
        </React.Fragment>
      ))}
      {cut === rows.length ? note : null}
      <div className="byobu-chat-sent-from" data-chat-starts role="separator">ここからチャット</div>
    </section>
  );
};
