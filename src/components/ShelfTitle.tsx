import { useLanguage, type Language } from '../i18n/runtime';
import ja from '../assets/logo/ja.svg?raw';
import en from '../assets/logo/en.svg?raw';
import zhCN from '../assets/logo/zh-CN.svg?raw';
import zhTW from '../assets/logo/zh-TW.svg?raw';
import ko from '../assets/logo/ko.svg?raw';
import './shelfTitle.css';

const LOGOS: Record<Language, string> = { ja, en, 'zh-CN': zhCN, 'zh-TW': zhTW, ko };

/** Shelf heading. Inlined (bundled files only) so its ink can follow the paper colour. */
export function ShelfTitle({ dark, children }: { dark: boolean; children: string }) {
  const lang = useLanguage();
  return (
    <h1 className="byobu-shelf-title" data-dark={dark}>
      <span className="byobu-shelf-logo" data-shelf-logo={lang} aria-hidden="true" dangerouslySetInnerHTML={{ __html: LOGOS[lang] }} />
      <span className="byobu-shelf-title-text">{children}</span>
    </h1>
  );
}
