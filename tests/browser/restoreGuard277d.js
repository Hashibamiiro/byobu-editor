// Isolated browser checks for restoration/data guard review fixes (localhost:4183 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {
  exportBackup, exportFullBackup, exportLightBackup, openBackup, restoreOpenedBackup, importBackup,
} from '/src/core/backup.ts';
import {saveProject, openProject} from '/src/core/project.ts';
import {restoreTrash} from '/src/core/assetTrash.ts';
import {zipSync, strToU8, unzipSync, strFromU8} from '/node_modules/fflate/esm/browser.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (fn, label, ms = 8000) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    let value;
    try { value = await fn(); } catch { value = null; }
    if (value) return value;
    await sleep(50);
  }
  throw Error('timeout: ' + label);
};
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const makeWork = (id, extra = {}) => ({
  id, name: 'W' + id, fileName: id + '.charx', importedAt: 1, assetCount: 0,
  card: {data: {name: 'W' + id}}, ...extra,
});
const makeWav = (ms, rate = 8000) => {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2); const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(i * 0.25) * 8000), true);
  return new Uint8Array(buf);
};
const byLabel = (root, label) => [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label);
const counts = () => Promise.all([db.cartridges.count(), db.assets.count(), db.sessions.count(), db.audio.count(), db.prefs.count(), db.assetTrash.count()]);

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4183') throw Error('Use isolated origin http://localhost:4183');
  const failed = [];
  const info = {};
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? ': ' + detail : '')); };
  const rejectMessage = async (fn) => {
    try { await fn(); return ''; } catch (e) { return String(e?.message ?? e); }
  };
  const reset = async () => {
    useViewerStore.setState({overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null, loading: false});
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
    try { localStorage.clear(); } catch {}
    await useViewerStore.getState().bootstrap();
  };

  try {
    // ---------- Real fixture dropped into the shelf ----------
    await reset();
    const fixtureResponse = await fetch(fixtureUrl);
    if (!fixtureResponse.ok) throw Error('fixture fetch failed: ' + fixtureResponse.status);
    const fixtureBytes = new Uint8Array(await fixtureResponse.arrayBuffer());
    const shelf = document.querySelector('[aria-label="作品ファイルを選択"]');
    if (!shelf) throw Error('shelf drop target missing');
    const dt = new DataTransfer();
    dt.items.add(new File([fixtureBytes], 'bell-277c-qa.charx'));
    shelf.dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer: dt}));
    const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'fixture dropped', 20000);
    const fixtureId = active.id;
    const fixture = await db.cartridges.get(fixtureId);
    const fixtureAssets = await db.assets.where('cartridgeId').equals(fixtureId).toArray();
    const fixtureScript = fixture?.card?.data?.extensions?.byobu;
    ok('fixture dropped once', (await db.cartridges.count()) === 1, String(await db.cartridges.count()));
    ok('fixture keeps 65 assets', fixture?.assetCount === 65 && fixtureAssets.length === 65, `${fixture?.assetCount}/${fixtureAssets.length}`);
    ok('fixture keeps lines, sounds, scenes', fixtureScript?.lines?.length === 14 && fixtureScript?.sounds?.length === 5 && fixture?.sceneManifest?.scenes?.length > 0);

    // ---------- Complete single exports are v3 complete and carry no bogus old-format warning ----------
    const fullResult = await exportBackup('full', {mode: 'auto'});
    const fullFile = new File([await fullResult.parts[0].blob.arrayBuffer()], fullResult.parts[0].fileName);
    const fullManifest = JSON.parse(strFromU8(unzipSync(await bytesOf(fullFile))['manifest.json']));
    ok('full complete export is v3 complete', fullManifest.version === 3 && fullManifest.kind === 'full' && fullManifest.scope === 'complete');
    const fullOpened = await openBackup(fullFile);
    ok('full preview has no old warning', fullOpened.info.oldFormat === false && fullOpened.info.scope === 'complete' && !fullOpened.info.warnings.some(w => w.includes('旧形式')), JSON.stringify(fullOpened.info.warnings));
    await restoreOpenedBackup(fullOpened, {mode: 'replace', confirm: () => true});
    ok('fixture full replace roundtrip', (await db.cartridges.count()) === 1 && (await db.assets.where('cartridgeId').equals(fixtureId).count()) === 65);

    const lightBlob = await exportLightBackup();
    const lightText = await lightBlob.text();
    const lightManifest = JSON.parse(lightText);
    const lightFile = new File([lightText], 'fixture-light.json', {type: 'application/json'});
    ok('light complete export is v3 complete', lightManifest.version === 3 && lightManifest.kind === 'light' && lightManifest.scope === 'complete' && lightManifest.audio === undefined);
    const lightOpened = await openBackup(lightFile);
    ok('light preview has no old warning', lightOpened.info.oldFormat === false && !lightOpened.info.warnings.some(w => w.includes('旧形式')), JSON.stringify(lightOpened.info.warnings));
    await restoreOpenedBackup(lightOpened, {mode: 'replace', confirm: () => true});
    ok('fixture light replace roundtrip', (await db.cartridges.count()) === 1 && (await db.assets.where('cartridgeId').equals(fixtureId).count()) === 65);

    // ---------- Legacy formats still accept supported fallback refs and keep the real old warning ----------
    const legacyWork = makeWork('legacy', {
      assetCount: 1,
      card: {data: {name: 'Legacy', extensions: {byobu: {
        cast: {a: {expressions: {normal: 'rubi_creampie_AB'}}},
        lines: [{speaker: 'a', text: 'ok', image: 'rubi_standing'}],
      }}}},
    });
    const legacyLight = {
      format: 'byobu-viewer-backup', version: 1, exportedAt: new Date().toISOString(), kind: 'light',
      cartridges: [legacyWork], assets: [{cartridgeId: 'legacy', name: 'rubi_standing', mime: 'image/png'}],
      sessions: [], prefs: [],
    };
    const legacyOpened = await openBackup(new File([JSON.stringify(legacyLight)], 'legacy-light.json', {type: 'application/json'}));
    ok('legacy light fallback accepted with old warning', legacyOpened.info.oldFormat === true && legacyOpened.info.warnings.some(w => w.includes('旧形式')));

    // ---------- .byobu roundtrip and unique copy names ----------
    const byobuBlob = await saveProject(fixtureId);
    const byobuBytes = await bytesOf(byobuBlob);
    const copy1 = await openProject(new File([byobuBytes.slice()], 'fixture.byobu'));
    const copy2 = await openProject(new File([byobuBytes.slice()], 'fixture.byobu'));
    const copy3 = await openProject(new File([byobuBytes.slice()], 'fixture.byobu'));
    const copyNames = [];
    for (const copy of [copy1, copy2, copy3]) copyNames.push((await db.cartridges.get(copy.id))?.name);
    ok('byobu copies keep unique copy names', new Set(copyNames).size === 3 && copyNames.every(n => n && n.includes('制作コピー')), JSON.stringify(copyNames));
    ok('byobu copy names number sequentially', copyNames[0] === fixture.name + '（制作コピー）' && copyNames[1] === fixture.name + '（制作コピー2）' && copyNames[2] === fixture.name + '（制作コピー3）', JSON.stringify(copyNames));
    ok('byobu copy keeps 65 assets', (await db.assets.where('cartridgeId').equals(copy1.id).count()) === 65);

    // ---------- Corrupt .byobu errors are Japanese and leave DB unchanged ----------
    const beforeErrors = await counts();
    const truncatedErr = await rejectMessage(() => openProject(new File([byobuBytes.slice(0, 40)], 'broken.byobu')));
    ok('truncated byobu error is Japanese', /制作/.test(truncatedErr) && !/invalid|zip|unexpected|JSON/i.test(truncatedErr), truncatedErr);
    const badJsonZip = zipSync({'project.json': strToU8('{broken')});
    const badJsonErr = await rejectMessage(() => openProject(new File([badJsonZip], 'broken-json.byobu')));
    ok('corrupt project.json error is Japanese', /制作ファイルを読み取れませんでした。/.test(badJsonErr) && !/Expected|JSON|position/i.test(badJsonErr), badJsonErr);
    const nullZip = zipSync({'project.json': strToU8('null')});
    const nullErr = await rejectMessage(() => openProject(new File([nullZip], 'null.byobu')));
    ok('null project.json error is Japanese', /未対応|制作/.test(nullErr) && !/TypeError|Cannot read/i.test(nullErr), nullErr);
    ok('corrupt byobu failures leave DB unchanged', JSON.stringify(await counts()) === JSON.stringify(beforeErrors));

    // ---------- Tampered refs are rejected in light backups and .byobu files ----------
    const refManifest = (script, extra = {}) => ({
      format: 'byobu-viewer-backup', version: 3, exportedAt: new Date().toISOString(), kind: 'light', scope: 'complete',
      cartridges: [{
        id: 'r', name: 'R', fileName: 'r.charx', importedAt: 1, assetCount: 2,
        card: {data: {name: 'R', extensions: {byobu: {cast: {a: {}}, lines: [{speaker: 'a', text: 'ok'}], ...script}}}},
        ...extra,
      }],
      assets: [{cartridgeId: 'r', name: 'pic', mime: 'image/png'}, {cartridgeId: 'r', name: 'vo', mime: 'audio/wav'}],
      sessions: [], prefs: [],
    });
    const scene = stages => ({version: 1, scenes: [{id: 's', charId: 'a', label: '場面', stages}]});
    const badRefs = [
      ['line.image audio', refManifest({lines: [{speaker: 'a', text: 'ok', image: 'vo'}]})],
      ['line.art audio', refManifest({lines: [{speaker: 'a', text: 'ok', art: {asset: 'vo'}}]})],
      ['stage image audio', refManifest({}, {sceneManifest: scene([{index: 0, label: 'n', image: 'vo', text: ''}])})],
      ['stage image missing', refManifest({}, {sceneManifest: scene([{index: 0, label: 'n', image: 'lost', text: ''}])})],
      ['stage audio image', refManifest({}, {sceneManifest: scene([{index: 0, label: 'n', image: 'pic', text: '', audio: 'pic'}])})],
      ['stage audio missing', refManifest({}, {sceneManifest: scene([{index: 0, label: 'n', image: 'pic', text: '', audio: 'lost'}])})],
      ['cast expression missing', refManifest({cast: {a: {expressions: {normal: 'lost'}}}, lines: [{speaker: 'a', text: 'ok'}]})],
      ['background missing', refManifest({background: 'lost'})],
    ];
    const beforeRefs = await counts();
    for (const [label, manifest] of badRefs) {
      const message = await rejectMessage(() => importBackup(new File([JSON.stringify(manifest)], 'bad-ref.json', {type: 'application/json'})));
      ok(`reject ${label}`, !!message && /[ぁ-んァ-ヶ一-龯]/.test(message) && !/accepted/i.test(message), message);
    }
    ok('ref rejections leave DB unchanged', JSON.stringify(await counts()) === JSON.stringify(beforeRefs));
    const badProjectScript = {cast: {a: {}}, lines: [{speaker: 'a', text: 'ok', image: 'vo'}], background: 'pic'};
    const badProject = zipSync({
      'project.json': strToU8(JSON.stringify({
        format: 'byobu-project', version: 1,
        work: {name: 'P', fileName: 'p.charx', importedAt: 1, assetCount: 2, card: {data: {name: 'P', extensions: {byobu: badProjectScript}}}},
        assets: [{name: 'pic', mime: 'image/png', size: 3}, {name: 'vo', mime: 'audio/wav', size: 3}],
        audio: [], logs: [],
      })),
      'assets/0': new Uint8Array([1, 2, 3]),
      'assets/1': new Uint8Array([4, 5, 6]),
    });
    const badProjectErr = await rejectMessage(() => openProject(new File([badProject], 'bad-ref.byobu')));
    ok('byobu rejects wrong-kind image ref in Japanese', /画像素材ではありません|CG/.test(badProjectErr), badProjectErr);
    ok('byobu ref rejection leaves DB unchanged', JSON.stringify(await counts()) === JSON.stringify(beforeRefs));

    // ---------- Replace-all confirmation detects trash changes with the same count ----------
    await reset();
    const guardWork = makeWork('guard', {assetCount: 1});
    await db.cartridges.add(guardWork);
    await db.assets.add({cartridgeId: 'guard', name: 'pic.png', mime: 'image/png', blob: new Blob([new Uint8Array([1, 2, 3])], {type: 'image/png'})});
    await db.assetTrash.add({id: 'trash-old', owner: 'guard', name: 'old.png', blob: new Blob([new Uint8Array([1])], {type: 'image/png'}), created: 1, reason: 'delete'});
    const guardBackup = await exportFullBackup();
    const guardOpened = await openBackup(new File([guardBackup], 'guard.zip'));
    let guardMessage = '';
    let confirmText = '';
    try {
      await restoreOpenedBackup(guardOpened, {
        mode: 'replace',
        confirm: async message => {
          confirmText = message;
          await db.assetTrash.delete('trash-old');
          await db.assetTrash.add({id: 'trash-new', owner: 'guard', name: 'new.png', blob: new Blob([new Uint8Array([2])], {type: 'image/png'}), created: 2, reason: 'delete'});
          return true;
        },
      });
      failed.push('same-count trash change during confirm was accepted');
    } catch (e) { guardMessage = String(e?.message ?? e); }
    ok('same-count trash change aborts replace', /確認中にデータが変化/.test(guardMessage), guardMessage);
    ok('confirm message shows trash count', /ごみ箱 1 → 0 件/.test(confirmText), confirmText);
    ok('guard data survives aborted replace', (await db.cartridges.get('guard'))?.assetCount === 1 && !!(await db.assets.get(['guard', 'pic.png'])));
    const guardTrash = await db.assetTrash.toArray();
    ok('guard trash not cleared by aborted replace', guardTrash.length === 1 && guardTrash[0].id === 'trash-new', JSON.stringify(guardTrash.map(r => r.id)));

    // ---------- Trash audio MIME fallback (empty/octet -> current MIME, then name) and trim checks ----------
    await reset();
    const addSoundWork = async (id, assetName, trimEndMs = 1200, sounds = true) => {
      const byobu = {
        cast: {a: {}}, lines: [{speaker: 'a', text: 'ok'}],
        ...(sounds ? {sounds: [{id: 's1', kind: 'se', asset: assetName, start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 0, trimEndMs}]} : {}),
      };
      await db.cartridges.add({id, name: 'W' + id, fileName: id + '.charx', importedAt: 1, assetCount: 0,
        card: {data: {name: 'W' + id, extensions: {byobu}}}});
    };
    const addTrashAudio = async (id, owner, name, type, ms = 500) => {
      const blob = new Blob([makeWav(ms)], type ? {type} : undefined);
      const row = {id, owner, name, blob, created: Date.now(), reason: 'delete'};
      await db.assetTrash.add(row);
      return row;
    };
    await addSoundWork('w-empty', 'se_01.wav');
    await addTrashAudio('t-empty', 'w-empty', 'se_01.wav', '');
    const emptyErr = await rejectMessage(() => restoreTrash('w-empty', 't-empty'));
    ok('empty MIME audio uses name fallback for trim', /1200|より短い|使用範囲/.test(emptyErr), emptyErr);

    await addSoundWork('w-octet', 'se_02.wav');
    await addTrashAudio('t-octet', 'w-octet', 'se_02.wav', 'application/octet-stream');
    const octetErr = await rejectMessage(() => restoreTrash('w-octet', 't-octet'));
    ok('octet MIME audio uses name fallback for trim', /1200|より短い|使用範囲/.test(octetErr), octetErr);

    await addSoundWork('w-current-octet', 'raw_audio_a');
    await db.assets.add({cartridgeId: 'w-current-octet', name: 'raw_audio_a', mime: 'audio/wav', blob: new Blob([new Uint8Array([1, 2, 3])], {type: 'audio/wav'})});
    await addTrashAudio('t-current-octet', 'w-current-octet', 'raw_audio_a', 'application/octet-stream');
    const currentOctetErr = await rejectMessage(() => restoreTrash('w-current-octet', 't-current-octet'));
    ok('octet MIME audio uses current MIME fallback for trim', /1200|より短い|使用範囲/.test(currentOctetErr), currentOctetErr);

    await addSoundWork('w-current-empty', 'raw_audio_b');
    await db.assets.add({cartridgeId: 'w-current-empty', name: 'raw_audio_b', mime: 'audio/wav', blob: new Blob([new Uint8Array([1, 2, 3])], {type: 'audio/wav'})});
    await addTrashAudio('t-current-empty', 'w-current-empty', 'raw_audio_b', '');
    const currentEmptyErr = await rejectMessage(() => restoreTrash('w-current-empty', 't-current-empty'));
    ok('empty MIME audio uses current MIME fallback for trim', /1200|より短い|使用範囲/.test(currentEmptyErr), currentEmptyErr);

    await addSoundWork('w-octet-current-octet', 'se_03.wav');
    await db.assets.add({cartridgeId: 'w-octet-current-octet', name: 'se_03.wav', mime: 'application/octet-stream', blob: new Blob([new Uint8Array([1, 2, 3])], {type: 'application/octet-stream'})});
    await addTrashAudio('t-octet-current-octet', 'w-octet-current-octet', 'se_03.wav', 'application/octet-stream');
    const nameAfterOctetErr = await rejectMessage(() => restoreTrash('w-octet-current-octet', 't-octet-current-octet'));
    ok('octet MIME audio falls back to name when current is generic', /1200|より短い|使用範囲/.test(nameAfterOctetErr), nameAfterOctetErr);

    await addSoundWork('w-ok', 'se_ok.wav', 1200);
    await addTrashAudio('t-ok', 'w-ok', 'se_ok.wav', '', 1500);
    await restoreTrash('w-ok', 't-ok');
    const restoredOk = await db.assets.get(['w-ok', 'se_ok.wav']);
    ok('empty MIME audio restore succeeds with name fallback MIME', restoredOk?.mime === 'audio/wav' && restoredOk?.blob?.type === 'audio/wav', `${restoredOk?.mime}/${restoredOk?.blob?.type}`);
    ok('restored audio row leaves trash', !(await db.assetTrash.get('t-ok')));

    // ---------- Draft rows on restore (conservative saved + draft) ----------
    await addSoundWork('draft-owner', 'draft.wav', 0, false);
    await addTrashAudio('draft-trash', 'draft-owner', 'draft.wav', 'audio/wav', 1200);
    const draftErr = await rejectMessage(() => restoreTrash('draft-owner', 'draft-trash', [
      {id: 'd1', kind: 'se', asset: 'draft.wav', start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 0, trimEndMs: 1500},
    ]));
    ok('draft trim blocks restore', /1500|より短い|使用範囲/.test(draftErr), draftErr);
    ok('blocked draft restore leaves asset absent', !(await db.assets.get(['draft-owner', 'draft.wav'])));
    await restoreTrash('draft-owner', 'draft-trash');
    ok('same restore succeeds without the draft row', !!(await db.assets.get(['draft-owner', 'draft.wav'])));

    await addSoundWork('cons-owner', 'cons.wav', 1500);
    await addTrashAudio('cons-trash', 'cons-owner', 'cons.wav', 'audio/wav', 1200);
    const consErr = await rejectMessage(() => restoreTrash('cons-owner', 'cons-trash', [
      {id: 'd2', kind: 'se', asset: 'cons.wav', start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 0, trimEndMs: 400},
    ]));
    ok('saved + shortened draft stays conservative', /1500|より短い|使用範囲/.test(consErr), consErr);
    ok('conservative rejection leaves asset absent', !(await db.assets.get(['cons-owner', 'cons.wav'])));

    // ---------- Escape inside annotation / replacement cancels only inner ----------
    await reset();
    const importId = (await parseAndStoreCharx(new File([fixtureBytes], 'bell-277c-qa.charx'))).id;
    await useViewerStore.getState().bootstrap();
    await useViewerStore.getState().selectCartridge(importId);
    await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar ready');
    const materialButton = document.querySelector('.byobu-viewer-bar button[aria-label="素材"]');
    ok('material button exists', !!materialButton);
    materialButton?.click();
    const pane = await waitFor(() => document.querySelector('aside.sound-editor.material-pane'), 'material pane');
    await waitFor(() => pane.querySelector('.sound-asset-list > div'), 'asset rows');
    const assetName = 'evening';
    const row = [...pane.querySelectorAll('.sound-asset-list > div')].find(el => byLabel(el, `表示名・メモを編集：${assetName}`));
    ok('annotation asset row exists', !!row);
    byLabel(row, `表示名・メモを編集：${assetName}`).click();
    const annotation = await waitFor(() => row.querySelector('.sound-annotation'), 'annotation open');
    const memo = annotation.querySelector('textarea');
    memo.focus();
    memo.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    await waitFor(() => !row.querySelector('.sound-annotation'), 'annotation closed by Escape');
    ok('Escape in annotation keeps material pane open', !!document.querySelector('aside.sound-editor.material-pane'));

    byLabel(row, `置き換え：${assetName}`).click();
    const replacePanel = await waitFor(() => pane.querySelector('.sound-replace'), 'replace panel open');
    const replaceInput = replacePanel.querySelector('input[type=file]');
    replaceInput.focus();
    replaceInput.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    await waitFor(() => !pane.querySelector('.sound-replace'), 'replace panel closed by Escape');
    ok('Escape in replacement keeps material pane open', !!document.querySelector('aside.sound-editor.material-pane'));

    const paneHeader = pane.querySelector('header strong') || pane.querySelector('header');
    paneHeader.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    await waitFor(() => !document.querySelector('aside.sound-editor.material-pane'), 'material pane closed by outer Escape');
    ok('Escape outside inner closes material pane', !document.querySelector('aside.sound-editor.material-pane'));

    info.fixtureId = fixtureId;
    info.fixtureCopies = copyNames;
    return {failed, info};
  } finally {
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear()))).catch(() => {});
  }
}
