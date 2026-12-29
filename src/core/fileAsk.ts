/**
 * `accept` for a card or a work. A PNG may be a card, but where images are accepted a phone offers its photos and the camera too,
 * and a tap on "open a work" that brings up the camera is alarming. Asked for any kind of file at all, it shows the files.
 * The desktop has no such menu, and there the list is of use.
 */
export function cardAccept(list: string, nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = globalThis.navigator): string {
  const agent = nav?.userAgent ?? '';
  // An iPad says that it is a Mac, and a large Android tablet that it is Linux, as it does wherever the desktop site is asked for.
  return /Android|iPhone|iPad|iPod/i.test(agent) || (/Macintosh|X11; Linux/.test(agent) && (nav?.maxTouchPoints ?? 0) > 1) ? 'application/octet-stream' : list;
}

/** What can be told apart at once, without reading it, and is neither a work nor a card. */
export const notACard = (file: Pick<File, 'type'>): boolean => /^(image|video|audio)\//.test(file.type) && file.type !== 'image/png';
