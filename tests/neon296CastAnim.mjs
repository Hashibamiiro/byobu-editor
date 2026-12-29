import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CAST_ANIM_KINDS,
  CAST_ANIM_MIN_MS,
  CAST_ANIM_MAX_MS,
  CAST_ANIM_DEFAULT_MS,
  isCastAnimKind,
  resolveAnimMs,
  castAnimSpecIssue,
  replaceAnimSpecIssue,
  cloneCastAnimSpec,
  cloneReplaceAnimSpec,
  resolveCueActorAnim,
} from '../src/core/castAnim.ts';
import { planCastCue, afterCastIssue } from '../src/core/castCue.ts';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';

const read = (p) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

function makeScript() {
  return {
    cast: {
      narrator: { name: '地の文', slot: 0 },
      a: { name: '翠露', slot: 1 },
      b: { name: '紅玉', slot: 1 },
      c: { name: '蒼', slot: 2 },
    },
    initialCast: ['a'],
    lines: [
      { lineId: 'l0', speaker: 'narrator', text: '1行目' },
      { lineId: 'l1', speaker: 'a', text: '2行目' },
      { lineId: 'l2', speaker: 'narrator', text: '3行目' },
      { lineId: 'l3', speaker: 'narrator', text: '4行目' },
    ],
  };
}

test('castAnim validation, cloning, defaults, bounds (0..3000ms), and resolveCueActorAnim', () => {
  assert.deepEqual(CAST_ANIM_KINDS, ['none', 'fade', 'slide-left', 'slide-right', 'slide-up', 'scale']);
  assert.equal(CAST_ANIM_MIN_MS, 0);
  assert.equal(CAST_ANIM_MAX_MS, 3000);
  assert.equal(CAST_ANIM_DEFAULT_MS, 400);

  for (const kind of CAST_ANIM_KINDS) {
    assert.equal(isCastAnimKind(kind), true);
    assert.equal(castAnimSpecIssue({ kind }, '登場'), null);
    assert.equal(castAnimSpecIssue({ kind, ms: 0 }, '登場'), null);
    assert.equal(castAnimSpecIssue({ kind, ms: 3000 }, '登場'), null);
  }
  assert.equal(isCastAnimKind('spin'), false);
  assert.equal(resolveAnimMs(undefined), 400);
  assert.equal(resolveAnimMs({ kind: 'none', ms: 500 }), 0);
  assert.equal(resolveAnimMs({ kind: 'fade' }), 400);
  assert.equal(resolveAnimMs({ kind: 'slide-up', ms: 650 }), 650);
  assert.equal(resolveAnimMs({ kind: 'scale', ms: 9999 }), 3000);

  // Bounds & malformed shapes rejected
  assert.ok(castAnimSpecIssue({ kind: 'fade', ms: -1 }, '登場'));
  assert.ok(castAnimSpecIssue({ kind: 'fade', ms: 3001 }, '登場'));
  assert.ok(castAnimSpecIssue({ kind: 'fade', ms: 120.5 }, '登場'));
  assert.ok(castAnimSpecIssue({ kind: 'bogus' }, '登場'));
  assert.ok(castAnimSpecIssue({ kind: 'fade', extra: true }, '登場'));
  assert.ok(castAnimSpecIssue('fade', '登場'));

  assert.equal(replaceAnimSpecIssue(undefined), null);
  assert.equal(replaceAnimSpecIssue({ out: { kind: 'slide-left', ms: 300 }, in: { kind: 'slide-right', ms: 500 } }), null);
  assert.ok(replaceAnimSpecIssue({ out: { kind: 'fade', ms: 3001 } }));
  assert.ok(replaceAnimSpecIssue({ in: { kind: 'unknown' } }));
  assert.ok(replaceAnimSpecIssue({ unknown: { kind: 'fade' } }));

  // Cloner returns independent copies and strips empty replaceAnim
  const cloned = cloneCastAnimSpec({ kind: 'scale', ms: 500 }, '登場');
  assert.deepEqual(cloned, { kind: 'scale', ms: 500 });
  assert.equal(cloneReplaceAnimSpec({}), undefined);
  assert.deepEqual(
    cloneReplaceAnimSpec({ out: { kind: 'fade' }, in: { kind: 'slide-up', ms: 450 } }),
    { out: { kind: 'fade' }, in: { kind: 'slide-up', ms: 450 } },
  );

  // resolveCueActorAnim resolves enter/exit/replace.out/replace.in independently
  const replaceCue = {
    replace: { a: 'b' },
    replaceAnim: { out: { kind: 'slide-left', ms: 350 }, in: { kind: 'slide-right', ms: 600 } },
  };
  assert.deepEqual(resolveCueActorAnim([replaceCue], 'a', 'exit'), { kind: 'slide-left', ms: 350 });
  assert.deepEqual(resolveCueActorAnim([replaceCue], 'b', 'enter'), { kind: 'slide-right', ms: 600 });
  assert.equal(resolveCueActorAnim([replaceCue], 'c', 'enter'), undefined);
  assert.equal(resolveCueActorAnim([{ enter: ['c'] }], 'c', 'enter'), undefined);
});

test('planCastCue & afterCastIssue support enterAnim, exitAnim, replaceAnim and strip orphan anims', () => {
  const base = makeScript();

  // Start cue with enterAnim + replaceAnim
  const s1 = planCastCue(base, 1, 'start', {
    enter: ['c'],
    enterAnim: { kind: 'slide-up', ms: 450 },
    replace: { a: 'b' },
    replaceAnim: { out: { kind: 'fade', ms: 300 }, in: { kind: 'scale', ms: 500 } },
  });
  assert.deepEqual(s1.lines[1].enter, ['c']);
  assert.deepEqual(s1.lines[1].enterAnim, { kind: 'slide-up', ms: 450 });
  assert.deepEqual(s1.lines[1].replace, { a: 'b' });
  assert.deepEqual(s1.lines[1].replaceAnim, { out: { kind: 'fade', ms: 300 }, in: { kind: 'scale', ms: 500 } });
  assert.equal(base.lines[1].enterAnim, undefined, 'input script must not be mutated');

  // End cue (afterCast) with exitAnim
  const s2 = planCastCue(s1, 2, 'end', {
    exit: ['c'],
    exitAnim: { kind: 'slide-right', ms: 600 },
  });
  assert.deepEqual(s2.lines[2].afterCast, {
    exit: ['c'],
    exitAnim: { kind: 'slide-right', ms: 600 },
  });
  assert.equal(afterCastIssue(s2.cast, s2.lines[2].afterCast), null);

  // Clear end cue first, then test orphan enterAnim cleanup when enter is cleared
  const s3 = planCastCue(s2, 2, 'end', {});
  assert.equal(s3.lines[2].afterCast, undefined, 'clearing end cue removes afterCast completely');

  const s4 = planCastCue(s3, 1, 'start', {
    enter: [],
    enterAnim: { kind: 'fade', ms: 400 },
    replace: { a: 'b' },
    replaceAnim: { out: { kind: 'none' }, in: { kind: 'fade', ms: 300 } },
  });
  assert.equal(s4.lines[1].enter, undefined);
  assert.equal(s4.lines[1].enterAnim, undefined, 'orphan enterAnim stripped when enter is empty');
  assert.deepEqual(s4.lines[1].replaceAnim, { out: { kind: 'none' }, in: { kind: 'fade', ms: 300 } });

  // Invalid anim in planCastCue and afterCastIssue is rejected
  assert.throws(
    () => planCastCue(base, 0, 'start', { enter: ['c'], enterAnim: { kind: 'fade', ms: 5000 } }),
    /0〜3000ms/,
  );
  assert.ok(afterCastIssue(base.cast, { exit: ['a'], exitAnim: { kind: 'invalid' } }));
  assert.ok(afterCastIssue(base.cast, { replace: { a: 'b' }, replaceAnim: { out: { kind: 'fade', ms: -5 } } }));

  // Backward compatibility when anims are omitted
  const compat = planCastCue(base, 0, 'start', { enter: ['c'] });
  assert.deepEqual(compat.lines[0].enter, ['c']);
  assert.equal('enterAnim' in compat.lines[0], false);
});

test('structurePlan (move, delete transfer, insert) and lineTrash roundtrip preserve cast animation specs', () => {
  const base = makeScript();
  const withAnims = planCastCue(
    planCastCue(base, 1, 'start', {
      enter: ['c'],
      enterAnim: { kind: 'slide-up', ms: 420 },
    }),
    2,
    'end',
    {
      exit: ['c'],
      exitAnim: { kind: 'fade', ms: 500 },
      replace: { a: 'b' },
      replaceAnim: { out: { kind: 'slide-left', ms: 300 }, in: { kind: 'slide-right', ms: 350 } },
    },
  );

  // Insert before line 1 preserves anims on shifted lines
  const inserted = planStructure(withAnims, 0, { kind: 'insert', before: true, speaker: 'narrator', text: '追加' });
  assert.deepEqual(inserted.lines[2].enterAnim, { kind: 'slide-up', ms: 420 });
  assert.deepEqual(inserted.lines[3].afterCast.exitAnim, { kind: 'fade', ms: 500 });
  assert.deepEqual(inserted.lines[3].afterCast.replaceAnim, {
    out: { kind: 'slide-left', ms: 300 },
    in: { kind: 'slide-right', ms: 350 },
  });

  // Move line 1 to index 0 preserves enterAnim
  const moved = planStructure(withAnims, 1, { kind: 'move', to: 0 });
  assert.deepEqual(moved.lines[0].enter, ['c']);
  assert.deepEqual(moved.lines[0].enterAnim, { kind: 'slide-up', ms: 420 });

  // Delete line 1 with cast: 'next' transfers BOTH enter and enterAnim to next line
  const deleteOp = { kind: 'delete', cast: 'next', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
  const archiveTransfer = planLineTrashArchive('work-1', withAnims, 1, [], deleteOp);
  const afterTransferDelete = planStructure(withAnims, 1, deleteOp);
  assert.deepEqual(afterTransferDelete.lines[1].enter, ['c']);
  assert.deepEqual(afterTransferDelete.lines[1].enterAnim, { kind: 'slide-up', ms: 420 });
  // Restoring the transferred line must NOT duplicate enter or leave orphan enterAnim
  const restoredTransfer = planLineTrashRestore('work-1', archiveTransfer.metadata, [], afterTransferDelete, 1, []);
  assert.equal(restoredTransfer.script.lines[1].enter, undefined);
  assert.equal(restoredTransfer.script.lines[1].enterAnim, undefined);
  assert.deepEqual(restoredTransfer.script.lines[2].enterAnim, { kind: 'slide-up', ms: 420 });

  // Delete line 2 (with afterCast anims) with cast: 'drop' and restore via lineTrash preserves all afterCast anims
  const dropOp = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
  const archiveDrop = planLineTrashArchive('work-1', withAnims, 2, [], dropOp);
  const afterDropDelete = planStructure(withAnims, 2, dropOp);
  const restoredDrop = planLineTrashRestore('work-1', archiveDrop.metadata, [], afterDropDelete, 2, []);
  assert.deepEqual(restoredDrop.script.lines[2].afterCast, {
    exit: ['c'],
    exitAnim: { kind: 'fade', ms: 500 },
    replace: { a: 'b' },
    replaceAnim: { out: { kind: 'slide-left', ms: 300 }, in: { kind: 'slide-right', ms: 350 } },
  });
});

test('stage.css and stage components ground feet at bottom center, handle pause, and support all animation kinds', () => {
  const css = read('styles/stage.css');
  assert.match(css, /\.theatre\{[^}]*overflow:hidden/);
  assert.match(css, /\.cast-anim-wrap\{[^}]*transform-origin:bottom center/);
  assert.match(css, /\.cast-anim-enter,\.cast-anim-exit\{[^}]*transform-origin:bottom center/);
  assert.match(css, /var\(--cast-anim-ms,\s*400ms\)/);
  assert.match(css, /@keyframes cast-slide-up-in\{from\{transform:translateY\(calc\(var\(--cast-h,100%\) \* 0\.28\)\)/);
  assert.match(css, /@keyframes cast-slide-up-out\{from\{[^}]*\}to\{transform:translateY\(calc\(var\(--cast-h,100%\) \* 0\.28\)\)/);
  assert.match(css, /@keyframes cast-scale-in\{from\{transform:scale\(0\.88\)/);
  assert.match(css, /@keyframes cast-scale-out\{from\{[^}]*\}to\{transform:scale\(0\.88\)/);
  assert.match(css, /audio-dock\[data-paused=true\][\s\S]*animation-play-state:paused/);
  assert.match(css, /\.theatre\[data-paused=true\][\s\S]*animation-play-state:paused/);

  const theatre = read('components/RightPane/TheatreViewer.tsx');
  assert.match(theatre, /resolveCueActorAnim/);
  assert.match(theatre, /data-cast-ghost="true"/);
  assert.match(theatre, /--cast-anim-ms/);
  assert.match(theatre, /data-paused=\{paused\?'true':undefined\}/);
  assert.match(theatre, /animationPlayState:paused\?'paused':undefined/);

  const visual = read('components/RightPane/VisualPane.tsx');
  assert.match(visual, /<TheatreViewer[^>]*paused=\{!!castTurn\?\.paused\}/);
  assert.match(visual, /resolveCueActorAnim/);
  assert.match(visual, /data-paused=\{castTurn\?\.paused \? 'true' : undefined\}/);
});

test('ChatStream unifies 1-based line number + play icon across nav, soundOpen, and scriptOpen while preserving mode behaviors', () => {
  const chat = read('components/LeftPane/ChatStream.tsx');
  const css = read('styles/stage.css');

  // CSS allows .cue-play buttons inside .cue-row
  assert.match(css, /\.cue-row>button:not\(\.cue-index\):not\(\.cue-play\)\{display:none\}/);

  // soundOpen has 1-based line number + ▶ both triggering requestPreview(i, false)
  assert.match(chat, /soundOpen&&<button className="cue-index sound-index"[^>]*onClick=\{\(\)=>requestPreview\(i,false\)\}>\{i\+1\}<\/button>/);
  assert.match(chat, /soundOpen&&<button type="button" className="cue-play sound-play"[^>]*onClick=\{\(\)=>requestPreview\(i,false\)\}>▶<\/button>/);

  // nav has 1-based line number + ▶ both triggering nav.move(i)
  assert.match(chat, /mark&&nav&&<button className="cue-index"[\s\S]{0,80}onClick=\{\(\)=>nav\.move\(i\)\}/);
  assert.match(chat, /nav&&<button type="button" className="cue-play nav-play"[\s\S]{0,140}onClick=\{\(\)=>nav\.move\(i\)\}>▶<\/button>/);

  // scriptOpen retains 1-based line number + normal play button with full interaction bindings
  assert.match(chat, /scriptOpen&&!soundOpen&&!nav&&<button[^>]*className="cue-index script-index"[^>]*onClick=\{\(\)=>selectScriptLine\(i\)\}[^>]*>\{i\+1\}<\/button>/);
  assert.match(chat, /!soundOpen&&!nav&&<button[^>]*onContextMenu=\{/);
});
