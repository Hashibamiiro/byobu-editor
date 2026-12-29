import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  readTakeDraft,
  takeDraftIssue,
  sanitizeTakeDraftOnLine,
  sanitizeTakeDraftsInScript,
  sanitizeTakeDraftsInCard,
  sanitizeTakeDraftsInWork,
  countTakeDraftsInScript,
  countTakeDraftsInCard,
  countTakeDraftsInWork,
  stripTakeDraftFromLine,
  stripTakeDraftsFromCard,
} from '../src/core/takeDraft.ts';
import { checkWorks } from '../src/core/projectFormat.ts';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  estimatePartBytes,
  planBackupGroups,
  validateManifest,
} from '../src/core/backupModel.ts';
import {
  DEFAULT_INCLUDE_TAKE_DRAFT,
  takeDraftExportEnabled,
} from '../src/components/backupLineTrashModel.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const validDraft = (over = {}) => ({
  text: '<whisper>ささやき</whisper> テスト読み',
  voice: 'mockvoice',
  seed: '42',
  sourceText: '本文',
  sourceSpeaker: 'a',
  savedAt: 1700000000000,
  ...over,
});

const makeWork = (id = 'w1', lines = [{ lineId: 'l1', speaker: 'a', text: '本文' }]) => ({
  id,
  name: 'テスト作品',
  fileName: 'test.charx',
  importedAt: 1000,
  assetCount: 1,
  card: {
    data: {
      name: 'テスト作品',
      extensions: {
        byobu: {
          cast: { a: { name: 'A' } },
          lines,
        },
      },
    },
  },
});

const makeAssets = (cartridgeId = 'w1', full = true) => [
  { cartridgeId, name: 'pic', mime: 'image/png', ...(full ? { path: 'assets/0' } : {}) },
];

const makeLineTrashRow = (over = {}) => ({
  id: 'lt-1',
  owner: 'w1',
  index: 0,
  created: 2000,
  speaker: 'a',
  text: '削除した本文',
  line: { lineId: 'l-del', speaker: 'a', text: '削除した本文' },
  lineId: 'l-del',
  takeCount: 0,
  memoCount: 0,
  ...over,
});

const baseManifest = (over = {}) => ({
  format: BACKUP_FORMAT,
  version: BACKUP_VERSION,
  exportedAt: '2026-12-19T00:00:00.000Z',
  kind: 'full',
  scope: 'complete',
  cartridges: [makeWork()],
  assets: makeAssets('w1', true),
  sessions: [],
  prefs: [],
  audio: [],
  ...over,
});

test('takeDraft sanitize/validate/count helpers preserve valid drafts and reject or clean corrupt drafts', () => {
  const draft = validDraft();
  const cleanLine = { lineId: 'l1', speaker: 'a', text: '本文' };
  const validLine = { lineId: 'l1', speaker: 'a', text: '本文', takeDraft: { ...draft, extraField: 'drop-me' } };
  const corruptLine = { lineId: 'l1', speaker: 'a', text: '本文', takeDraft: { text: 123, voice: 'v', seed: '0', sourceText: '本文', sourceSpeaker: 'a', savedAt: 1 } };

  assert.equal(takeDraftIssue(cleanLine), null);
  assert.equal(takeDraftIssue(validLine), null);
  assert.match(takeDraftIssue(corruptLine, '1行目の') ?? '', /1行目の読み上げ下書き/);
  assert.match(takeDraftIssue({ takeDraft: null }) ?? '', /読み上げ下書き/);
  assert.match(takeDraftIssue({ takeDraft: 'bad' }) ?? '', /読み上げ下書き/);

  assert.equal(sanitizeTakeDraftOnLine(cleanLine), cleanLine);
  const sanitized = sanitizeTakeDraftOnLine(validLine);
  assert.deepEqual(sanitized.takeDraft, draft);
  assert.equal('extraField' in sanitized.takeDraft, false);
  assert.equal('extraField' in validLine.takeDraft, true, 'input must not be mutated');

  const cleanedCorrupt = sanitizeTakeDraftOnLine(corruptLine);
  assert.equal('takeDraft' in cleanedCorrupt, false);

  const script = { cast: { a: {} }, lines: [cleanLine, validLine, corruptLine] };
  const sanitizedScript = sanitizeTakeDraftsInScript(script);
  assert.equal('takeDraft' in sanitizedScript.lines[0], false);
  assert.deepEqual(sanitizedScript.lines[1].takeDraft, draft);
  assert.equal('takeDraft' in sanitizedScript.lines[2], false);
  assert.equal(countTakeDraftsInScript(script), 1);
  assert.equal(countTakeDraftsInScript(sanitizedScript), 1);

  const work = makeWork('w1', [validLine, cleanLine]);
  assert.equal(countTakeDraftsInWork(work), 1);
  assert.equal(countTakeDraftsInCard(work.card), 1);
  const sanitizedWork = sanitizeTakeDraftsInWork(work);
  assert.deepEqual(sanitizedWork.card.data.extensions.byobu.lines[0].takeDraft, draft);
  assert.equal(readTakeDraft(sanitizedWork.card.data.extensions.byobu.lines[0])?.text, draft.text);

  const noDraftWork = makeWork('w2', [cleanLine]);
  assert.equal(sanitizeTakeDraftsInWork(noDraftWork), noDraftWork);
  assert.equal(sanitizeTakeDraftsInCard(noDraftWork.card), noDraftWork.card);
  assert.equal(countTakeDraftsInWork(noDraftWork), 0);
});

test('checkWorks accepts valid takeDraft and legacy lines without drafts, and rejects corrupt takeDraft', () => {
  const legacyWork = makeWork('w1', [{ lineId: 'l1', speaker: 'a', text: '本文' }]);
  assert.doesNotThrow(() => checkWorks([legacyWork], makeAssets('w1', false), [], [], false));

  const draftWork = makeWork('w1', [{ lineId: 'l1', speaker: 'a', text: '本文', takeDraft: validDraft() }]);
  assert.doesNotThrow(() => checkWorks([draftWork], makeAssets('w1', false), [], [], false));

  const badCases = [
    { takeDraft: 'oops' },
    { takeDraft: { ...validDraft(), savedAt: -1 } },
    { takeDraft: { ...validDraft(), seed: 'abc' } },
    { takeDraft: { ...validDraft(), text: 42 } },
    { takeDraft: { ...validDraft(), voice: null } },
  ];
  for (const bad of badCases) {
    const work = makeWork('w1', [{ lineId: 'l1', speaker: 'a', text: '本文', ...bad }]);
    assert.throws(() => checkWorks([work], makeAssets('w1', false), [], [], false), /読み上げ下書き/);
  }
});

test('validateManifest enforces includeTakeDraft rules for full, light, legacy, and deleted-line drafts', () => {
  // Backward compatibility: v1, v2, v3 without includeTakeDraft remain valid.
  const legacyLight = {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: '2026-01-01T00:00:00.000Z',
    kind: 'light',
    cartridges: [makeWork()],
    assets: makeAssets('w1', false),
    sessions: [],
    prefs: [],
  };
  validateManifest(legacyLight);
  validateManifest({ ...legacyLight, version: 2, kind: 'full', assets: makeAssets('w1', true), audio: [] });
  validateManifest(baseManifest());
  validateManifest(baseManifest({ includeTakeDraft: false }));
  validateManifest(baseManifest({ kind: 'light', audio: undefined, assets: makeAssets('w1', false), includeTakeDraft: false }));

  // Full backup with includeTakeDraft: true preserves valid active-line drafts.
  const activeDraftWork = makeWork('w1', [{ lineId: 'l1', speaker: 'a', text: '本文', takeDraft: validDraft() }]);
  validateManifest(baseManifest({ includeTakeDraft: true, cartridges: [activeDraftWork] }));

  // Deleted-line drafts are valid ONLY when BOTH includeLineTrash and includeTakeDraft are true.
  const deletedWithDraft = makeLineTrashRow({
    line: { lineId: 'l-del', speaker: 'a', text: '削除した本文', takeDraft: validDraft({ sourceText: '削除した本文' }) },
  });
  validateManifest(baseManifest({
    includeLineTrash: true,
    includeTakeDraft: true,
    lineTrash: [deletedWithDraft],
    lineTrashAudio: [],
  }));

  // Deleted-line draft when includeTakeDraft is omitted or false MUST be rejected.
  assert.throws(
    () => validateManifest(baseManifest({ includeLineTrash: true, lineTrash: [deletedWithDraft], lineTrashAudio: [] })),
    /削除した行/,
  );
  assert.throws(
    () => validateManifest(baseManifest({ includeLineTrash: true, includeTakeDraft: false, lineTrash: [deletedWithDraft], lineTrashAudio: [] })),
    /削除した行/,
  );

  // Corrupt deleted-line draft even when both flags are true MUST be rejected.
  const deletedWithCorruptDraft = makeLineTrashRow({
    line: { lineId: 'l-del', speaker: 'a', text: '削除した本文', takeDraft: { text: 1 } },
  });
  assert.throws(
    () => validateManifest(baseManifest({
      includeLineTrash: true,
      includeTakeDraft: true,
      lineTrash: [deletedWithCorruptDraft],
      lineTrashAudio: [],
    })),
    /削除した行/,
  );

  // Light backup or non-v3 or non-boolean includeTakeDraft MUST be rejected.
  assert.throws(
    () => validateManifest(baseManifest({ kind: 'light', audio: undefined, assets: makeAssets('w1', false), includeTakeDraft: true })),
    /対応していないバックアップ形式/,
  );
  assert.throws(
    () => validateManifest({ ...legacyLight, version: 1, includeTakeDraft: false }),
    /対応していないバックアップ形式/,
  );
  assert.throws(
    () => validateManifest({ ...legacyLight, version: 2, kind: 'full', assets: makeAssets('w1', true), audio: [], includeTakeDraft: true }),
    /対応していないバックアップ形式/,
  );
  assert.throws(
    () => validateManifest(baseManifest({ includeTakeDraft: 'yes' })),
    /壊れています/,
  );
});

test('estimatePartBytes and planBackupGroups account for includeTakeDraft on full only', () => {
  const work = makeWork('w1', [{ lineId: 'l1', speaker: 'a', text: '本文', takeDraft: validDraft() }]);
  const payload = {
    work,
    assets: [{ cartridgeId: 'w1', name: 'pic', mime: 'image/png', size: 10 }],
    sessions: [],
    audio: [],
    blobBytes: 10,
    audioBytes: 0,
  };
  const fullOff = estimatePartBytes('full', [payload], 0, { includeTakeDraft: false });
  const fullOn = estimatePartBytes('full', [payload], 0, { includeTakeDraft: true });
  assert.ok(fullOn > fullOff, 'full manifest with includeTakeDraft: true includes the flag bytes');

  const lightOff = estimatePartBytes('light', [payload], 0, { includeTakeDraft: false });
  const lightOn = estimatePartBytes('light', [payload], 0, { includeTakeDraft: true });
  assert.equal(lightOn, lightOff, 'light estimate always ignores includeTakeDraft');

  const groups = planBackupGroups([payload], { kind: 'full', includeTakeDraft: true });
  assert.equal(groups.length, 1);
});

test('takeDraftExportEnabled is default-OFF and full-backup-only', () => {
  assert.equal(DEFAULT_INCLUDE_TAKE_DRAFT, false);
  assert.equal(takeDraftExportEnabled('full', false), false);
  assert.equal(takeDraftExportEnabled('full', true), true);
  assert.equal(takeDraftExportEnabled('light', true), false);
  assert.equal(takeDraftExportEnabled('light', false), false);
});

test('.byobu (project.ts) defaults includeTakeDraft to OFF, preserves valid drafts when ON, and never sets consent', () => {
  const code = read('src/core/project.ts');
  assert.match(code, /options\?:\{includeTakeDraft\?:boolean\}/);
  assert.match(code, /const includeTakeDraft=options\?\.includeTakeDraft===true;/);
  assert.match(code, /includeTakeDraft\?sanitizeTakeDraftsInCard\(work\.card\):stripTakeDraftsFromCard\(work\.card\)/);
  assert.match(code, /p\.includeTakeDraft!==true\?stripTakeDraftsFromCard\(p\.work\.card\):p\.work\.card/);
  assert.match(code, /sanitizeTakeDraftsInCard\(checkedCard\)/);
  assert.doesNotMatch(code, /setTakeDraftConsent|TAKE_DRAFT_CONSENT_PREFIX|byobu:take-draft-consent/, 'openProject must never set localStorage take-draft consent');
});

test('backup.ts defaults includeTakeDraft to OFF, excludes light/settings, gates lineTrash drafts on BOTH flags, and never grants consent', () => {
  const code = read('src/core/backup.ts');
  // Light backup always excludes takeDraft even if includeTakeDraft: true is passed.
  assert.match(code, /const includeTakeDraft = kind === 'full' && options\.includeTakeDraft === true;/);
  // Active lines strip when OFF, sanitize when ON.
  assert.match(code, /takeDraftOn \? sanitizeTakeDraftsInWork\(c\) : stripTakeDraftsFromWork\(c\)/);
  // Deleted lines include draft ONLY when BOTH includeLineTrash and includeTakeDraft are ON.
  assert.match(code, /const lineTrashDraftOn = lineTrashOn && takeDraftOn;/);
  assert.match(code, /\(args\.includeLineTrash && args\.includeTakeDraft\)/);
  assert.match(code, /const keepLineTrashDraft = manifest\.kind === 'full' && manifest\.includeLineTrash === true && manifest\.includeTakeDraft === true;/);
  assert.match(code, /const keepLineTrashDraft = keepTakeDraft && manifest\.includeLineTrash === true;/);
  // Restore preserves drafts only when full && includeTakeDraft === true; light always strips.
  assert.match(code, /const keepTakeDraft = manifest\.kind === 'full' && manifest\.includeTakeDraft === true;/);
  // Settings/legacy single exports never enable includeTakeDraft.
  assert.match(code, /exportLightBackup[\s\S]{0,120}exportBackup\('light', \{ mode: 'single' \}\)/);
  assert.match(code, /exportFullBackup[\s\S]{0,120}exportBackup\('full', \{ mode: 'single' \}\)/);
  // Never sets or transfers localStorage consent.
  assert.doesNotMatch(code, /setTakeDraftConsent|TAKE_DRAFT_CONSENT_PREFIX|byobu:take-draft-consent/);
});

test('ByobuEmpty and SettingsModal wire independent default-OFF checkboxes and exclude drafts from Settings backups', () => {
  const empty = read('src/components/ByobuEmpty.tsx');
  assert.match(empty, /const \[projectIncludeTakeDraft,\s*setProjectIncludeTakeDraft\] = useState\(false\)/);
  assert.match(empty, /const \[includeTakeDraft,\s*setIncludeTakeDraft\] = useState\(false\)/);
  assert.match(empty, /data-project-take-draft-export/);
  assert.match(empty, /data-take-draft-export/);
  assert.match(empty, /読み上げ下書きを含める/);
  assert.match(empty, /setIncludeTakeDraft\(false\)/, 'switching to light must clear includeTakeDraft');
  assert.match(empty, /setProjectIncludeTakeDraft\(false\)/, 'opening .byobu save resets checkbox to default OFF');
  assert.match(empty, /includeTakeDraft:\s*takeDraftExportEnabled\(exportKind,\s*includeTakeDraft\)/);
  assert.match(empty, /saveProject\(target, logs, \{aliases, memos\}, \{includeTakeDraft: true\}\)/);
  assert.match(empty, /data-take-draft-preview/);

  const settings = read('src/components/SettingsModal.tsx');
  assert.doesNotMatch(settings, /includeTakeDraft|data-take-draft-export/);
  assert.match(settings, /読み上げ下書きも入りません/);
});

test('public .charx export still strips takeDraft unconditionally', () => {
  const pack = read('src/core/packAudio.ts');
  const pub = read('src/core/publicVoice.ts');
  assert.match(pack, /delete line\.takeDraft/);
  assert.match(pub, /delete line\.takeDraft/);
  assert.doesNotMatch(pack, /includeTakeDraft/);
  assert.doesNotMatch(pub, /includeTakeDraft/);
  // Verify strip helpers still remove drafts cleanly.
  const line = { speaker: 'a', text: 'x', takeDraft: validDraft() };
  assert.equal('takeDraft' in stripTakeDraftFromLine(line), false);
  const card = makeWork('w1', [line]).card;
  assert.equal('takeDraft' in stripTakeDraftsFromCard(card).data.extensions.byobu.lines[0], false);
});
