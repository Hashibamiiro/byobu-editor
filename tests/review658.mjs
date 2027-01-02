// Findings of the independent 6.5.7 reviews, faces laid over a standing picture, and the pictures NovelAI is given.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { joinContinuation } from '../src/core/chatEdit.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';
import { missingAliases } from '../src/core/assetAliases.ts';
import { hasUnsaved, isSaving, onUnsavedChange, saveItem, savePromptEdits } from '../src/core/promptEdits.ts';
import { facePartBases, facePartName, faceFor, facesOn, isFacePart, mergeFaces, pictureStem, tellFacePart } from '../src/core/faceParts.ts';
import { applyLook, lookAsset, lookOptions } from '../src/core/appearance.ts';
import { appearanceAsset } from '../src/store/lookPreview.ts';
import { guessExpressionFromFileName, planAddActor, planUpdateActor } from '../src/core/castManager.ts';
import { assetUsages, canDeleteAsset } from '../src/core/assetTrashModel.ts';
import { optionalImages } from '../src/core/packed.ts';
import { expressionBrief } from '../src/core/externalArt.ts';
import { buildNovelAiPayload } from '../src/core/imageGenClient.ts';
import { sanitizeImageGenConfig } from '../src/core/imageGenConfig.ts';
import { hasNaiEconomy, naiReferenceFields, naiReferencePlace, naiReferenceSupport, naiRequestModel, naiSizeFor } from '../src/core/naiImages.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/* ---------- reviews ---------- */
const aliases = (decl, available, used, purpose = 'materialize') => [...missingAliases(decl.map(([name, uri]) => ({ name, uri })), new Set(available), new Set(used), purpose)];
test('a second name is made from the file it names, and from nothing else', () => {
  const two = [['pic', 'assets/red.png'], ['pic', 'assets/blue.png'], ['face', 'assets/blue.png']];
  assert.deepEqual(aliases(two, ['pic'], ['face']), []);
  assert.deepEqual(aliases([['pic', 'a'], ['face', 'a'], ['face', 'b']], ['pic'], ['face']), []);
  assert.deepEqual(aliases([...two, ['blue', 'assets/blue.png']], ['pic', 'blue'], ['face']), [['blue', ['face']]]);
  assert.deepEqual(aliases([['pic', 'embedded://assets/p'], ['pic', './assets/p'], ['face', 'p']], ['pic'], ['face']), [['pic', ['face']]]);
  // It may still be the one in use, so it cannot be deleted.
  assert.deepEqual(aliases(two, ['pic'], ['face'], 'reference'), [['pic', ['face']]]);
});
test('an address that is no file of the package makes no two names one', () => {
  for (const uri of ['ccdefault:', 'https://example.com/a.png', 'data:image/png;base64,AA==']) assert.deepEqual(aliases([['icon', uri], ['bg', uri]], ['icon'], ['bg']), [], uri);
  assert.deepEqual(aliases([['icon', 'embeded://assets/1.png'], ['bg', 'embeded://assets/1.png']], ['icon'], ['bg']), [['icon', ['bg']]]);
});

test('a number set apart is not said again by a size or a price', () => {
  for (const n of ['100', '１２', '20']) for (const rest of ['×80 mm labels.', '✕ 80 mm', '円の切手', '원짜리 우표']) assert.equal(joinContinuation(`発注数：\n${n} `, n + rest), `発注数：\n${n} ${n}${rest}`);
  assert.equal(joinContinuation('The quick brown fo', 'The quick brown fox'), 'The quick brown fox');
});

test('where the history of each reply began survives a saved log', () => {
  const log = (sentFrom) => ({ id: 's', cartridgeId: 'w', kind: 'chat', title: 't', fmIndex: 0, createdAt: 1, updatedAt: 1, scriptstate: {}, messages: [
    { id: 'm1', role: 'user', data: '一', time: 1 }, { id: 'm2', role: 'char', data: '二', time: 1 }, { id: 'm3', role: 'user', data: '三', time: 1 },
    { id: 'm4', role: 'char', data: '乙', time: 1, swipes: ['甲', '乙'], activeSwipe: 1, sentFrom }] });
  const back = (sentFrom) => parseChatLog(JSON.parse(buildChatLog(log(sentFrom), 'work'))).messages[3].sentFrom;
  assert.deepEqual(back([null, 'm3']), [null, 'm3']);
  for (const bad of [[null, 'm4'], [null, 'nobody'], [7, {}]]) assert.equal(back(bad), undefined, JSON.stringify(bad));
});

test('what never got in leaves nothing to be done when it is taken out again', async () => {
  let fail = true; const write = async () => { if (fail) throw Error('disk full'); }, now = (run) => run();
  const save = (id, change) => saveItem('gone', id, change, write, now);
  await assert.rejects(save('x', { create: { id: 'x' } })); assert.equal(hasUnsaved('gone'), true);
  await save('x', { remove: true }); assert.equal(hasUnsaved('gone'), false); assert.equal(await savePromptEdits(['gone']), true);
  // One that is in the database is still to go.
  await assert.rejects(save('y', { remove: true })); assert.equal(hasUnsaved('gone'), true); fail = false; assert.equal(await savePromptEdits(['gone']), true);
});
test('whoever shows a change learns that it is being saved', async () => {
  let open; const gate = new Promise((r) => { open = r; }), seen = []; const stop = onUnsavedChange(() => seen.push(isSaving('busy')));
  const saved = saveItem('busy', 'x', { patch: {} }, () => gate, (run) => run()); assert.equal(isSaving('busy'), true); assert.equal(isSaving('other'), false);
  open(); await saved; await new Promise((r) => setTimeout(r)); stop(); assert.equal(isSaving('busy'), false); assert.equal(seen[0], true); assert.equal(seen.at(-1), false);
});

/* ---------- faces ---------- */
test('a face belongs to the picture its name begins with', () => {
  const names = ['aki_default_standing_normal.png', 'aki_default_standing_angry_patch.avif', 'aki_dress_standing_normal_transparent.webp', 'aki_default_standing_angry.png', 'robbia.png'];
  assert.deepEqual(facePartBases('aki_default_standing_angry_patch.avif', names), ['aki_default_standing_normal.png']);
  assert.deepEqual(facePartBases('aki_dress_standing_sad_patch_1.png', names), ['aki_dress_standing_normal_transparent.webp']);
  assert.deepEqual(facePartBases('aki_coat_standing_sad_patch.png', names), []);
  assert.deepEqual(facePartBases('robbia_sad_patch.png', names), ['robbia.png']);
  assert.deepEqual(facePartBases('aki_default_standing_angry.png', names), []);
  for (const n of ['patch.png', 'dispatch.png', 'aki_patch.png', 'aki_angry_patchwork.png']) assert.equal(isFacePart(n), false, n);
});
test('the name made for a face leads back to its picture, whatever the expression is called', () => {
  for (const base of ['aki_standing_normal.png', 'aki_standing_normal_transparent.png', 'aki_standing_normal_2.webp', 'robbia.png', 'aki_outfit_standing_戦闘服.png', 'v1.2'])
    for (const key of ['angry', 'グー', 'very angry', 'a_b', 'x.y']) {
      const name = facePartName(base, key, 'avif'); assert.ok(isFacePart(name), name); assert.deepEqual(facePartBases(name, [base, name]), [base], name);
      assert.equal(faceFor({ faces: [name] }, base, key), name); assert.equal(faceFor({ faces: [name] }, base, 'other'), undefined);
    }
  assert.equal(pictureStem('Aki_Standing_Normal.PNG'), 'aki_standing');
});

const actor = { name: 'アキ', slot: 1, voice: '', expressions: { normal: 'aki_standing_normal.png', angry: 'aki_standing_angry_patch.avif', グー: 'rock.png' }, outfits: { dress: 'aki_dress_standing_normal.png', coat: 'aki_coat.png' }, faces: ['aki_dress_standing_normal.png', 'aki_dress_standing_angry_patch.avif', 'aki_dress_standing_sad_patch.avif'] };
const script = (a = actor) => ({ cast: { narrator: { name: '', slot: 0 }, aki: a }, initialCast: ['aki'], lines: [{ lineId: '1', speaker: 'aki', text: 'a' }, { lineId: '2', speaker: 'aki', text: 'b', expression: 'angry', looks: { aki: { outfit: 'dress' } } }, { lineId: '3', speaker: 'aki', text: 'c', expression: 'グー' }] });
test('an outfit shows the expression there is a face for, and else itself', () => {
  assert.equal(lookAsset(script(), 'aki', { expression: 'angry' }), 'aki_standing_angry_patch.avif');
  assert.equal(lookAsset(script(), 'aki', { expression: 'angry', outfit: 'dress' }), 'aki_dress_standing_angry_patch.avif');
  assert.equal(lookAsset(script(), 'aki', { expression: 'angry', outfit: 'coat' }), 'aki_coat.png');
  assert.equal(lookAsset(script(), 'aki', { expression: 'グー', outfit: 'dress' }), 'aki_dress_standing_normal.png');
  assert.equal(appearanceAsset(script(), 1, 'aki'), 'aki_dress_standing_angry_patch.avif');
  // The outfit is kept on the next line, whose expression it has no face for.
  assert.equal(appearanceAsset(script(), 2, 'aki'), 'aki_dress_standing_normal.png');
  assert.equal(appearanceAsset(script(), 2, 'aki', { placementEmotion: 'angry' }), 'aki_dress_standing_angry_patch.avif');
  assert.equal(appearanceAsset(script(), 0, 'aki', { placementEmotion: 'angry' }), 'aki_standing_angry_patch.avif');
});
test('both can be chosen together, also an expression only the outfit has', () => {
  const of = lookOptions(script(), 'aki').filter((o) => o.outfit === 'dress').map((o) => o.expression); assert.deepEqual(of, ['normal', 'angry', 'sad']);
  assert.equal(appearanceAsset(applyLook(script(), 0, 'aki', { expression: 'sad', outfit: 'dress' }, 'line'), 0, 'aki'), 'aki_dress_standing_sad_patch.avif');
});
test('a character keeps its faces, and none of nothing', () => {
  // No line may wear what is taken away (6.6.6).
  const bare = (a) => { const s = script(a); for (const l of s.lines) { delete l.outfit; delete l.looks; delete l.lineLooks; } return s; };
  const save = (patch, a = actor) => planUpdateActor(bare(a), 'aki', { name: 'アキ', slot: 1, ...patch }).script.cast.aki.faces;
  assert.deepEqual([...save({})].sort(), ['aki_dress_standing_angry_patch.avif', 'aki_dress_standing_normal.png', 'aki_dress_standing_sad_patch.avif', 'aki_standing_normal.png']);
  assert.ok(!save({ removeFaces: ['aki_dress_standing_sad_patch.avif'] }).includes('aki_dress_standing_sad_patch.avif'));
  // Made again: the new one, not both.
  assert.deepEqual(save({ faces: ['aki_dress_standing_sad_patch_1.avif'] }).filter((n) => /sad/.test(n)), ['aki_dress_standing_sad_patch_1.avif']);
  assert.ok(!save({ outfits: { coat: 'aki_coat.png' } }).some((n) => /dress/.test(n)));
  // The usual picture is another one now, and the face still lies on the old one.
  assert.ok(save({ expressions: { normal: 'new.png', angry: 'aki_standing_angry_patch.avif' } }).includes('aki_standing_normal.png'));
  assert.equal(save({ expressions: { normal: 'aki_standing_normal.png' }, outfits: {} }), undefined);
  const added = planAddActor({ cast: { narrator: { name: '', slot: 0 } }, lines: [{ speaker: 'narrator', text: 'a' }] }, { name: 'ベニ', slot: 0, expressions: { normal: 'x.png' } }); assert.equal(added.script.cast[added.actorId].faces, undefined);
});
test('faces and the pictures under them are in use: not deleted, and in the export', () => {
  const card = { data: { extensions: { byobu: script() } } }, all = [...actor.faces, 'loose.png'];
  for (const n of actor.faces) { assert.ok(assetUsages(card).has(n), n); assert.equal(canDeleteAsset(card, n).ok, false, n); }
  assert.deepEqual(optionalImages(all.map((name) => ({ name, mime: 'image/png' })), [], script(), undefined, true), ['loose.png']);
  assert.deepEqual(facesOn(actor, 'aki_dress_standing_normal.png').map((f) => f.key), ['angry', 'sad']);
  assert.deepEqual(mergeFaces(undefined, [], {}), []);
});
test('a face alone is told by what is painted', () => {
  const base = { width: 832, height: 1216, share: 0.4, bottom: 0.99 }, face = { width: 1662, height: 2432, share: 0.1, bottom: 0.33 };
  assert.equal(tellFacePart(face, base), 'part');
  assert.equal(tellFacePart({ ...face, width: 1024, height: 1024 }, base), 'shape');
  assert.equal(tellFacePart({ ...base, share: 0.38 }, base), 'whole');
  assert.equal(tellFacePart({ ...base, share: 0.2 }, base), 'whole');
  assert.equal(tellFacePart({ ...face, share: 0 }, base), 'whole');
});
test('a file named by the service that made it says nothing about the expression', () => {
  for (const n of ['Gemini_Generated_Image (59).png', 'Gemini_Generated_Image.png', 'ChatGPT Image (2).png']) assert.equal(guessExpressionFromFileName(n), 'normal', n);
  for (const n of ['Gemini_Generated_Image - 2027-01-01T143551.254.png', 'Gemini_Generated_Image_8kq2h68kq2h68kq2.png', 'ChatGPT Image 2027年1月1日 14_35_51.png', '20270101T143551.png']) assert.equal(guessExpressionFromFileName(n), 'normal', n);
  for (const n of ['ChatGPT Image Jan 1, 2027, 02_35_51 PM.png', 'ChatGPT Image Apr 4, 2027 at 11_05_09 AM (2).png', 'ChatGPT Image 2027년 1월 1일 오후 02_35_51.png', 'ChatGPT Image 1 janv. 2027, 14_35_51.png', 'ChatGPT Image 2027. 1. 1. 14_35_51.png', 'ChatGPT Image Jan 1, 2027, 02_35 PM.png', 'ChatGPT Image 2027년 1월 1일 오후 02_35.png', 'ChatGPT Image 1 janv. 2027, 14_35.png', 'ChatGPT Image Jan 1, 2027, 02_35_51 p. m..png', 'ChatGPT Image Jan 1, 2027, 02_35_51\u202fPM.png', 'ChatGPT_Image_Jan_1_2027_02_35_51_PM.png', 'ChatGPT_Image_2027_01_01_02_35_51_PM.png', 'ChatGPT Image 2027年1月1日 02_35_51 下午.png', 'Gemini_Generated_Image_xnpbvdxnpbvdxnpb.png', 'Gemini_Generated_Image_8kq2h68kq2h68kq2 (1).png']) assert.equal(guessExpressionFromFileName(n), 'normal', n);
  for (const [n, key] of [['Gemini_Generated_Image_衣装2.png', '衣装2'], ['Gemini_Generated_Image - 衣装2.png', '衣装2'], ['ChatGPT Image 笑顔2.png', '笑顔2'], ['Gemini_Generated_Image_stage2.png', 'stage2'], ['ChatGPT Image Jan 1, 2027, 02_35_51 PM 照れ2.png', '照れ2'], ['ChatGPT Image Jan 1, 2027, 02_35 PM_照れ2.png', '照れ2'], ['Gemini_Generated_Image_embarrassedsmile.png', 'embarrassedsmile'], ['Gemini_Generated_Image_8kq2h68kq2h68kq2_泣き顔.png', '泣き顔']]) assert.equal(guessExpressionFromFileName(n), key, n);
  assert.equal(guessExpressionFromFileName('Gemini_Generated_Image_angry.png'), 'angry'); assert.equal(guessExpressionFromFileName('aki_standing_衣装2.png'), '衣装2');
  for (const n of ['ChatGPT Image 2027年1月1日 02_35_51 午後.png', 'ChatGPT Image 2027年1月1日 午後2時35分.png', 'ChatGPT Image Jan 1, 2027.png', 'ChatGPT Image 1 janv. 2027.png']) assert.equal(guessExpressionFromFileName(n), 'normal', n);
  for (const [n, id, key] of [['actor_1_standing.png', 'actor_1', 'normal'], ['actor_1.png', 'actor_1', 'normal'], ['yuki_sato_武装時.png', 'yuki_sato', '武装時'], ['happy_standing_sad.png', 'happy', 'sad'], ['happy_standing_normal.png', 'happy', 'normal'], ['happy.png', 'happy', 'happy'], ['x_sad.png', 'sad', 'sad'], ['actor_10_笑顔.png', 'actor_1', '笑顔'], ['aki_standing_衣装2.png', 'aki', '衣装2']]) assert.equal(guessExpressionFromFileName(n, id), key, `${n} of ${id}`);
  assert.equal(guessExpressionFromFileName('ChatGPT Image 笑顔 2027.png'), '笑顔');
  assert.equal(guessExpressionFromFileName('aki_default_standing_angry_patch.avif'), 'angry'); assert.equal(guessExpressionFromFileName('武装時.png'), '武装時');
});
test('the request for faces alone is the one that works with Nano Banana 3', () => {
  assert.equal(expressionBrief('ja', ['angry', 'sad', 'surprised', 'blush', 'happy'], false, false, '', true), '画像サイズと透明背景と顔の明るさと顔にかかる影は維持したままで、顔の色を明るくせずに、5種類の表情差分（怒り・悲しみ・驚き・照れ・笑顔）を、顔にかかる髪は透過させずに顔周辺の髪まで含め、睫毛だけが飛び出さないような差分パッチ形式で、サムネイル形式にはせずに、それぞれ1枚ずつ出力してください。');
  assert.ok(expressionBrief('ja', ['happy'], false, false, '', true).endsWith('サムネイル形式にはせずに、1枚出力してください。'));
  for (const [lang, lighter] of [['en', 'any lighter'], ['zh-CN', '变亮'], ['zh-TW', '變亮'], ['ko', '밝게 하지 말고']]) assert.ok(expressionBrief(lang, ['angry', 'sad'], false, false, '', true).includes(lighter), lang);
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) assert.ok(expressionBrief(lang, ['angry'], true, true, 'メモ', true).endsWith('\nメモ'), lang);
  assert.ok(expressionBrief('ja', ['angry'], true, true, '').startsWith('透明背景と画像サイズを維持したまま'));
});

/* ---------- NovelAI ---------- */
const ref = (more = {}) => ({ base64: 'QQ==', kind: 'character&style', sameOutfit: true, strength: 1, fidelity: 0.8, ...more });
const payload = (more = {}) => buildNovelAiPayload({ model: 'nai-diffusion-5-full', prompt: 'p', width: 832, height: 1216, seed: 5, ...more });
test('economy is the lighter model, and only where there is one', () => {
  assert.equal(naiRequestModel('nai-diffusion-5-full', true, 0), 'nai-diffusion-5-full-medium');
  assert.equal(naiRequestModel('nai-diffusion-5-full', false, 0), 'nai-diffusion-5-full');
  assert.equal(naiRequestModel('nai-diffusion-5-full', true, 1), 'nai-diffusion-5-full');
  for (const m of ['nai-diffusion-4-5-full', 'nai-diffusion-5-curated', 'nai-diffusion-3']) { assert.equal(naiRequestModel(m, true, 0), m); assert.equal(hasNaiEconomy(m), false); }
  const light = payload({ model: 'nai-diffusion-5-full-medium', steps: 28, sampler: 'k_dpmpp_2m' }); assert.equal(light.parameters.steps, 14); assert.equal(light.parameters.sampler, 'k_euler_ancestral');
  assert.equal(payload({ steps: 28 }).parameters.steps, 28);
  const kept = (p) => sanitizeImageGenConfig({ activePresetId: 'n', presets: [{ id: 'n', name: 'n', baseUrl: '/nai', model: 'nai-diffusion-5-full', ...p }] }).presets.find((x) => x.id === 'n').naiEconomy;
  assert.equal(kept({ provider: 'novelai', naiEconomy: true }), true); assert.equal(kept({ provider: 'novelai' }), undefined); assert.equal(kept({ provider: 'gemini', naiEconomy: true }), undefined);
});
test('a picture to draw over is sent as img2img', () => {
  const plain = payload(); assert.equal(plain.action, 'generate'); assert.equal('image' in plain.parameters, false);
  const over = payload({ source: { base64: 'QQ==', strength: 0.456, noise: 2, transparent: false } });
  assert.equal(over.action, 'img2img'); assert.deepEqual([over.parameters.image, over.parameters.strength, over.parameters.noise], ['QQ==', 0.46, 0.99]);
  assert.equal(payload({ source: { base64: 'QQ==', strength: 0, noise: 0, transparent: false } }).parameters.strength, 0.01);
});
test('references: five lists of one length, as each model wants them', () => {
  const five = (m, list) => Object.entries(naiReferenceFields(list, m));
  const v5 = Object.fromEntries(five('nai-diffusion-5-full', [ref({ strength: 9 }), ref({ kind: 'costume' }), ref({ sameOutfit: false }), ref({ kind: 'character' }), ref({ kind: 'character', sameOutfit: false }), ref({ kind: 'style' })]));
  assert.equal(Object.keys(v5).length, 5); for (const v of Object.values(v5)) assert.equal(v.length, 6);
  assert.deepEqual(v5.director_reference_descriptions.map((d) => d.caption.base_caption), ['character&style', 'costume', 'character&style_anyoutfit', 'character_mainoutfit', 'character', 'style']);
  assert.deepEqual([...new Set(v5.director_reference_secondary_strength_values)], [0]); assert.equal(v5.director_reference_strength_values[0], 5);
  const v45 = Object.fromEntries(five('nai-diffusion-4-5-full', [ref({ strength: 9 }), ref({ kind: 'costume' })]));
  assert.deepEqual([v45.director_reference_images.length, v45.director_reference_strength_values, v45.director_reference_secondary_strength_values], [1, [1], [0.2]]);
  for (const m of ['nai-diffusion-3', 'nai-diffusion-4-full', 'nai-diffusion-4-5-full-inpainting']) { assert.equal(naiReferenceSupport(m), null); assert.deepEqual(naiReferenceFields([ref()], m), {}); }
});
test('sizes: the shape of the picture, and no more than a megapixel', () => {
  assert.equal(naiSizeFor(832, 1216), '832x1216'); assert.equal(naiSizeFor(1662, 2432), '832x1216'); assert.equal(naiSizeFor(2432, 1662), '1216x832'); assert.equal(naiSizeFor(3000, 3000), '1024x1024'); assert.equal(naiSizeFor(0, 0), '832x1216');
  for (const [w, h] of [[832, 1216], [1000, 300], [300, 1000], [777, 777]]) {
    const dark = naiReferencePlace(w, h, 'v4.5'), cut = naiReferencePlace(w, h, 'v5');
    assert.ok(dark.w <= dark.width && dark.h <= dark.height && (dark.w === dark.width || dark.h === dark.height)); assert.ok(cut.w >= cut.width && cut.h >= cut.height); assert.ok(cut.width * cut.height <= 1048576 && !(cut.width % 64) && !(cut.height % 64));
  }
});

test('what is new is said in every language', () => {
  for (const [ja, list] of Object.entries(JSON.parse(read('src/i18n/dict/review658.json')))) { assert.equal(list.length, 4, ja); for (const s of list) for (const v of ['{0}', '{1}']) assert.equal(s.includes(v), ja.includes(v), ja); }
});
