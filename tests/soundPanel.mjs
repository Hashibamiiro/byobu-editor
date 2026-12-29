import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../src/components/RightPane/'+name,import.meta.url),'utf8');
const editor=read('SoundEditor.tsx'),css=read('soundEditor.css'),assets=read('SoundAssets.tsx'),timelineCss=read('soundTimeline.css');

test('sound panel minimizes to header and restores scroll position',()=>{
 assert.match(editor,/minimized/);
 assert.match(editor,/setMinimized/);
 assert.match(editor,/scrollTop/);
 assert.match(editor,/最小化/);
 assert.match(editor,/元に戻す/);
 assert.match(css,/\.sound-editor\.minimized\{[^}]*height:auto/);
 assert.match(css,/\.sound-editor\.minimized\s*>\s*:not\(header\)/);
});

test('drag and placement clamp inside reading-mode bounds',()=>{
 assert.match(editor,/data-art/);
 assert.match(editor,/byobu-chat-scroll/);
 assert.match(editor,/function bounds/);
 assert.match(editor,/Math\.max\([^)]*Math\.min/);
 assert.match(editor,/maxHeight/);
});

test('per-track mute is temporary, distinct from enabled, and emits byobu-mute',()=>{
 assert.match(editor,/byobu-mute/);
 assert.match(editor,/new CustomEvent\('byobu-mute',\{detail:\{id[^}]*muted/);
 assert.match(editor,/className="[^"]*mix-request[^"]*"[^>]*>[\s\S]{0,160}?ミュート/);
 assert.match(editor,/setMuted/);
 const handler=editor.slice(editor.indexOf('function toggleMute'),editor.indexOf('function preview'));
 assert.ok(handler.length>0);
 assert.doesNotMatch(handler,/enabled/);
});

test('muted sample preview is blocked and stopped',()=>{
 const preview=editor.slice(editor.indexOf('function preview'),editor.indexOf('async function add'));
 assert.match(preview,/muted\[/);
 assert.match(preview,/return/);
 assert.match(editor,/muted\[t\.id\][^\n]*stop\(\)|stop\(\)[^\n]*muted/);
});

test('material annotation labels stack and inventory scrollbar is themed',()=>{
 assert.match(assets,/className="sound-annotation"/);
 assert.match(assets,/className="sound-asset-list"/);
 assert.match(assets,/<span>表示名<\/span>/);
 assert.match(assets,/<span>メモ<\/span>/);
 assert.match(css,/\.sound-editor \.sound-annotation label\{[^}]*display:grid/);
 assert.match(css,/\.sound-asset-list\{[^}]*scrollbar-color:var\(--fuf-accent/);
});

test('sound editor and timeline use themed scrollbars',()=>{
 assert.match(css,/\.sound-editor\{[^}]*scrollbar-color:var\(--fuf-accent/);
 assert.match(css,/\.sound-editor \*::-webkit-scrollbar/);
 assert.match(timelineCss,/scrollbar-color:var\(--fuf-accent\)/);
 assert.match(timelineCss,/::-webkit-scrollbar/);
});
