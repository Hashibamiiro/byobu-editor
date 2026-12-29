import Dexie, { type Table } from 'dexie';
import { sameBytes } from '../core/sameBytes.ts';
import { type FileOwner, stillTheWork, WorkMoved } from '../core/settingsImportText.ts';
import { sameWork } from './sameWork.ts';
import { assetWriteRevision } from './assetWriteRevision.ts';
import type {
  AssetRecord,
  CartridgeRecord,
  PrefRecord,
  SessionRecord,
} from '../types/storage';

export interface AssetTrashRecord {
  id:string; owner:string; name:string; blob:Blob; created:number;
  reason:'replace'|'delete'; alias?:string; memo?:string;
  /** Empty means same logical material as the live asset; otherwise a detached family. */
  materialFamily?:string;
  groupId?:string; groupSize?:number; groupIndex?:number;
}
/** Metadata for one deleted script line. Audio bytes live in lineTrashAudio. */
export interface LineTrashRecord {
  id: string;
  owner: string;
  /** Zero-based position in the script at deletion time. */
  index: number;
  created: number;
  speaker: string;
  text: string;
  /** Full cloned line object, including embedded-audio references (audioParts). */
  line: any;
  lineId?: string;
  prevLineId?: string;
  nextLineId?: string;
  /**
   * Delete decisions that actually moved effects to the following line.
   * Undefined on legacy records (restore then falls back to the holder match).
   * `transferredCast` lists the line keys (enter/exit/replace/afterCast) that were moved;
   * `transferredCg` is true when `art` was moved. Dropped CG references stay on
   * `line.art` so asset guards and validation still see them.
   */
  transferredCast?: string[];
  transferredCg?: boolean;
  /** This line was within another line's CG: whose, and which line it followed.
   *  `tail` was only written by 6.4.8. */
  closedCg?: { lineId: string; asset: string; span: number; after?: string; tail?: string[] };
  /** This line had a CG of its own: the lines it covered, and the ones around them. */
  heldCg?: { lines: string[]; until?: string; before?: string; others?: string[] };
  /** True when the line's backdrop change was handed to the following line. */
  transferredBackdrop?: boolean;
  /** Only written when the original next line was known to have no start cue. */
  backdropTransferProof?: 'verified-next-v1';
  takeCount: number;
  memoCount: number;
}
/** Persisted take/choice/memo bytes belonging to one lineTrash record. */
export interface LineTrashAudioRecord {
  trashId: string;
  owner: string;
  /** Original db.audio key (take:..., choice:..., note:...). */
  key: string;
  data: ArrayBuffer;
}
export class ByobuDatabase extends Dexie {
  assetTrash!: Table<AssetTrashRecord,string>;
  cartridges!: Table<CartridgeRecord, string>;
  assets!: Table<AssetRecord, [string, string]>;
  sessions!: Table<SessionRecord, string>;
  audio!: Table<{owner:string; key:string; data:ArrayBuffer}, [string,string]>;
  prefs!: Table<PrefRecord, string>;
  lineTrash!: Table<LineTrashRecord, string>;
  lineTrashAudio!: Table<LineTrashAudioRecord, [string, string]>;

  constructor() {
    super('byobu_viewer_db_v1');
    this.use(sameWork);
    this.use(assetWriteRevision);
    this.version(1).stores({
      cartridges: 'id, importedAt, name',
      assets: '[cartridgeId+name], cartridgeId',
      sessions: 'id, cartridgeId, updatedAt',
      prefs: 'key',
    });
    this.version(2).stores({audio:'[owner+key],owner'});
    this.version(3).stores({assetTrash:'id,owner'});
    this.version(4).stores({
      lineTrash: 'id, owner',
      lineTrashAudio: '[trashId+key], trashId, owner',
    });
  }
}

export const db = new ByobuDatabase();

/**
 * For what is kept for a work outside the database, where nothing is looked at on its way: `store` runs only if the work is still
 * the one this tab shows. A backup cannot be restored while the work is being read. With `about`, the same holds for that material:
 * its name may be that of another by now.
 */
export async function forTheSameWork(shown: FileOwner, store: () => void, about?: AssetRecord): Promise<void> {
  await db.transaction(about ? 'rw' : 'r', db.cartridges, db.assets, async () => {
    stillTheWork(shown, await db.cartridges.get(shown.id));
    const now = about && await db.assets.get([shown.id, about.name]);
    if (about && !(now && now.annotationRevision === about.annotationRevision && await Dexie.waitFor(sameBytes(now.blob, about.blob)))) throw new WorkMoved('この素材は、ほかの画面で差し替えまたは削除されました。表示名・メモは保存していません。素材管理を開き直して確かめてください。');
    store();
  });
}
