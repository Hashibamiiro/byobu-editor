import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../src/components/RightPane/'+name,import.meta.url),'utf8');
const editor=read('soundEditor.css'),timeline=read('soundTimeline.css'),wave=read('SoundWave.tsx');

test('sound dialog surfaces and controls use the active theme palette, not fixed brown',()=>{
 for(const css of [editor,timeline])assert.doesNotMatch(css,/#[0-9a-f]{3,8}\b/i);
 assert.doesNotMatch(wave,/#[0-9a-f]{3,8}\b/i);
 assert.match(editor,/\.sound-editor\{[^}]*border:1px solid var\(--fuf-border\)[^}]*background:var\(--fuf-surface\)[^}]*color:var\(--fuf-text\)/);
 assert.match(editor,/\.sound-editor>header,\.sound-editor footer\{[^}]*background:var\(--fuf-surface2\)/);
 assert.match(editor,/\.sound-editor fieldset\{[^}]*border:1px solid var\(--fuf-border\)[^}]*background:var\(--fuf-surface2\)/);
 assert.match(editor,/\.sound-editor :is\(button,select,input\[type=number\]\)\{[^}]*background:var\(--fuf-bg\)[^}]*border:1px solid var\(--fuf-border\)/);
 assert.match(editor,/\.sound-editor button\.primary[^{]*\{[^}]*background:var\(--fuf-accent\)[^}]*color:var\(--fuf-bg\)/);
 assert.match(editor,/\.sound-editor input\{accent-color:var\(--fuf-accent\)\}/);
 assert.match(editor,/\.sound-details\{[^}]*border-top:1px solid var\(--fuf-border\)/);
 assert.match(editor,/\.sound-details summary\{[^}]*color:var\(--fuf-accent\)/);
});

test('material inventory inline colors are overridden by theme tokens',()=>{
 assert.match(editor,/\.sound-editor input\[type=search\]\{[^}]*background:var\(--fuf-bg\)!important[^}]*color:var\(--fuf-text\)!important[^}]*border:1px solid var\(--fuf-border\)!important/);
 assert.match(editor,/\.sound-editor \.sound-asset-list>div\{[^}]*border-top:1px solid var\(--fuf-border\)!important/);
});

test('timeline selection, status and wave drawing follow theme vars and classes',()=>{
 assert.match(timeline,/\.sound-timeline\{[^}]*border:1px solid var\(--fuf-border\)/);
 assert.match(timeline,/\.sound-editor \.sound-script>button\[aria-current=step\]\{[^}]*var\(--fuf-accent\)/);
 assert.match(timeline,/\.sound-editor \.sound-script>button\[aria-pressed=true\]\{[^}]*var\(--fuf-accent\)/);
 assert.match(timeline,/\.sound-script b,\.sound-timeline \[role=status\]\{[^}]*color:var\(--fuf-accent\)/);
 assert.match(wave,/className="wave-canvas"/);
 for(const cls of ['wave-lane-voice','wave-lane-fx','wave-trimmed','wave-trim','wave-speech','wave-playhead'])
  assert.ok(timeline.includes('.'+cls),'missing CSS for .'+cls);
 assert.match(timeline,/\.wave-canvas\{[^}]*background:var\(--fuf-bg\)/);
 assert.match(timeline,/\.wave-lane-voice\{[^}]*fill:var\(--fuf-prose\)/);
 assert.match(timeline,/\.wave-lane-fx\{[^}]*fill:var\(--fuf-accent\)/);
 assert.match(timeline,/\.wave-trimmed\{[^}]*fill:var\(--fuf-bg\)/);
 assert.match(timeline,/\.wave-trim\{[^}]*stroke:var\(--fuf-accent\)/);
 assert.match(timeline,/\.wave-speech\{[^}]*stroke:var\(--fuf-text\)/);
 assert.match(timeline,/\.wave-playhead\{[^}]*stroke:var\(--fuf-text\)/);
});
