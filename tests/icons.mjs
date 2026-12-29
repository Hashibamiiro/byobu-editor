import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('shared line SVG icon controls keep title tooltips and exact aria labels',()=>{
 assert.ok(existsSync(new URL('../src/components/IconControls.tsx',import.meta.url)));
 assert.ok(existsSync(new URL('../src/styles/icons.css',import.meta.url)));
 const icons=read('src/components/IconControls.tsx');
 const css=read('src/styles/icons.css');
 assert.match(icons,/import '\.\.\/styles\/icons\.css'/);
 assert.match(icons,/viewBox="0 0 24 24"/);
 assert.match(icons,/fill="none"/);
 assert.match(icons,/stroke="currentColor"/);
 assert.match(icons,/strokeLinecap="round"/);
 assert.match(icons,/strokeLinejoin="round"/);
 assert.match(icons,/aria-hidden="true"/);
 assert.match(icons,/focusable="false"/);
 for(const name of ['back','stage','sound','assets','import','settings','reset','minimize','restore','close'])
  assert.match(icons,new RegExp(`\\b${name}:`),`icon ${name}`);
 assert.match(icons,/export const IconButton/);
 assert.match(icons,/aria-label=\{label\}/);
 assert.match(icons,/title=\{title \?\? label\}/);
 assert.match(icons,/type=\{type\}/);
 assert.match(css,/\.byobu-icon-button/);
 assert.match(css,/\.byobu-icon-button:focus-visible/);
 assert.match(css,/touch-action:\s*manipulation/);
});

test('ViewerBar uses shared icon controls for back and all toggles without changing names/state',()=>{
 const bar=read('src/components/LeftPane/ViewerBar.tsx');
 assert.match(bar,/IconButton|IconControls/);
 assert.match(bar,/useSyncMainHeaderHeight/);
 for(const [icon,label] of [['back','屏風に戻る'],['stage','演出'],['sound','音響'],['assets','素材'],['import','読込'],['settings','設定']]){
  assert.match(bar,new RegExp(`icon="${icon}"`),icon);
  assert.match(bar,new RegExp(`label="${label}"`),label);
 }
 assert.match(bar,/label="演出"[\s\S]{0,220}aria-expanded=\{editing\}/);
 assert.match(bar,/label="音響"[\s\S]{0,220}aria-expanded=\{mixing\}/);
 assert.match(bar,/label="素材"[\s\S]{0,220}aria-expanded=\{materials\}/);
 assert.match(bar,/label="設定"[\s\S]{0,220}aria-expanded=\{settings\}/);
 assert.match(bar,/disabled=\{!stage\}/);
 assert.match(bar,/disabled=\{!!castTurn&&!mixing\}/);
 assert.doesNotMatch(bar,/>\s*◀/);
 assert.match(bar,/if\(take&&!take\(\)\)return/);
 assert.match(bar,/if\(editing&&!stage\?\.\(\)\)return/);
 assert.match(bar,/if\(mixing&&!sound\?\.\(\)\)return/);
});

test('SoundEditor header controls are icon buttons and preserve drag/minimize behavior',()=>{
 const editor=read('src/components/RightPane/SoundEditor.tsx');
 assert.match(editor,/IconButton/);
 assert.match(editor,/className="sound-reset"[\s\S]{0,180}icon="reset"[\s\S]{0,180}label="位置を戻す"|icon="reset"[\s\S]{0,180}label="位置を戻す"[\s\S]{0,180}className="sound-reset"/);
 assert.match(editor,/icon=\{minimized\?'restore':'minimize'\}/);
 assert.match(editor,/label=\{minimized\?'元に戻す':'最小化'\}/);
 assert.match(editor,/aria-expanded=\{!minimized\}/);
 assert.match(editor,/className="sound-minimize mix-request"/);
 assert.match(editor,/label="閉じる"[\s\S]{0,120}disabled=\{busy\}/);
 assert.match(editor,/className="sound-handle"/);
 assert.match(editor,/onPointerDown=\{e=>\{/);
 assert.match(editor,/onPointerMove=\{e=>\{/);
 assert.match(editor,/onLostPointerCapture=/);
 assert.match(editor,/minimized/);
 assert.match(editor,/setMinimized/);
 assert.match(editor,/scrollTop/);
});

test('SoundEditor distinguishes work enablement from preview mute with help',()=>{
 const editor=read('src/components/RightPane/SoundEditor.tsx');
 assert.match(editor,/作品で有効/);
 assert.match(editor,/試聴ミュート/);
 assert.doesNotMatch(editor,/>\s*有効\s*</);
 assert.doesNotMatch(editor,/>\s*ミュート\s*</);
 assert.match(editor,/sound-mute mix-request/);
 assert.match(editor,/aria-describedby=/);
 assert.match(editor,/試聴ミュート[^<]{0,160}保存されません|保存されません[^<]{0,160}試聴ミュート/);
 assert.match(editor,/作品で有効[^<]{0,160}保存|保存[^<]{0,120}作品で有効/);
 const mute=editor.slice(editor.indexOf('toggleMute'),editor.indexOf('function preview'));
 assert.ok(mute.length>0);
 assert.doesNotMatch(mute,/enabled/);
});

test('SoundAssets exposes icon close, themed row border and clarified alias note',()=>{
 const assets=read('src/components/RightPane/SoundAssets.tsx');
 const app=read('src/App.tsx');
 assert.match(assets,/IconButton/);
 assert.match(assets,/label="閉じる"/);
 assert.match(assets,/onClose/);
 assert.match(app,/SoundAssets[\s\S]{0,300}onClose=/);
 assert.doesNotMatch(assets,/#665340/i);
 assert.match(assets,/borderTop:'1px solid var\(--fuf-border\)'/);
 assert.match(assets,/表示名を継承/);
 assert.match(assets,/クリップ名/);
 assert.match(assets,/メモ[^<]{0,80}含まれ/);
});

test('SettingsModal uses icon close, drops Viewer wording and keeps backup calls',()=>{
 const settings=read('src/components/SettingsModal.tsx');
 assert.match(settings,/IconButton/);
 assert.match(settings,/className="settings-head"/);
 assert.match(settings,/label="閉じる"/);
 assert.doesNotMatch(settings,/>\s*Viewer\s*</);
 assert.match(settings,/exportAllData\('light'\)/);
 assert.match(settings,/exportAllData\('full'\)/);
 assert.match(settings,/importAllData\(f\)/);
 assert.match(settings,/別作品として追加/);
 assert.doesNotMatch(settings,/復元は追加ではなく/);
 assert.match(settings,/deleteAll\(\)/);
 assert.match(settings,/backupInputRef\.current\?\.click\(\)/);
});

test('new icons CSS matches panel headers to the measured main header height',()=>{
 const css=read('src/styles/icons.css');
 assert.match(css,/--byobu-main-header-h/);
 assert.match(css,/height:\s*var\(--byobu-main-header-h,\s*44px\)/);
 assert.match(css,/\.sound-editor\s*>\s*header\.mix-request/);
 assert.match(css,/\.sound-editor\.material-pane\s*>\s*header/);
 assert.match(css,/\.settings-head/);
 assert.match(css,/@container\s*\(\s*max-width:\s*540px\s*\)/);
 assert.match(css,/@media\s*\(\s*max-width:\s*699px\s*\)/);
 assert.match(css,/min-width:\s*34px/);
 assert.doesNotMatch(css,/#665340/i);
});
