import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=p=>readFileSync(path.join(root,p),'utf8');

test('#3 selecting a cartridge and restoring a backup clear the settings overlay',()=>{
 const store=read('src/store/useViewerStore.ts');
 const select=store.slice(store.indexOf('selectCartridge: async'),store.indexOf('deleteCartridge: async'));
 assert.match(select,/overlayMode:\s*''/,'selectCartridge must reset overlayMode');
 const restore=store.slice(store.indexOf('restoreBackup: async'),store.indexOf('importAllData: async'));
 assert.match(restore,/overlayMode:\s*''/,'restoreBackup must reset overlayMode');
});

test('#4 CG editor header shows the actual start line and removal retargets the current line',()=>{
 assert.ok(existsSync(path.join(root,'src/components/RightPane/TheatreStage.tsx')));
 const stage=read('src/components/RightPane/TheatreStage.tsx');
 assert.match(stage,/\{\(activeFrame\s*\?\s*start\s*:\s*line\)\s*\+\s*1\}行目 · イベントCG/,'header must show the CG start while editing, or the current line when absent');
 assert.doesNotMatch(stage,/\{line\+1\}行目 · イベントCG/,'header must not always show the selected line');
 const at=stage.indexOf('CGを外す');
 assert.ok(at>0);
 const open=stage.lastIndexOf('<button',at);
 const close=stage.indexOf('</button>',at);
 const button=stage.slice(open,close);
 assert.match(button,/updateCG\(null\)/);
 assert.match(button,/setCgStart\(line\)/,'removing CG must move the edit target back to the current line');
});

test('#5 SoundWave numeric trim inputs keep a draft and commit on Enter/blur, cancel on Escape',()=>{
 assert.ok(existsSync(path.join(root,'src/components/RightPane/SoundWave.tsx')));
 const wave=read('src/components/RightPane/SoundWave.tsx');
 assert.match(wave,/<DraftNumber[\s\S]{0,220}aria-label=\{`使用\$\{name\}ms`\}/,'trim numeric input must use the draft component');
 assert.match(wave,/data-typing=/);
 assert.match(wave,/function DraftNumber/);
 const component=wave.slice(wave.indexOf('function DraftNumber'));
 assert.match(component,/onBlur=/,'draft must commit on blur');
 assert.match(component,/onKeyDown=/);
 assert.match(component,/'Enter'/,'Enter must blur/commit');
 assert.match(component,/'Escape'/,'Escape must cancel the draft');
 assert.match(component,/onChange=\{e=>setRaw\(e\.target\.value\)\}/,'typing must only update the local draft');
 assert.match(wave,/stopImmediatePropagation/,'Escape in a draft field must not close the sound editor');
 assert.match(wave,/dataset\.typing/,'capture guard must only intercept draft fields');
});

test('#6 light custom theme keeps settings, viewer bar and direction jump on theme tokens',()=>{
 const settings=read('src/components/SettingsModal.tsx');
 for(const fixed of ['rgba(255,255,255,0.03)','rgba(255,255,255,0.08)','rgba(255,255,255,0.14)','rgba(0,0,0,0.28)','#ffb4b4']){
  assert.ok(!settings.includes(fixed),`SettingsModal still hard-codes ${fixed}`);
 }
 assert.match(settings,/var\(--fuf-surface2\)/);
 assert.match(settings,/var\(--fuf-border\)/);
 assert.match(settings,/color-mix\(in srgb,/,'warnings/deletion should mix with current theme text');

 const bar=read('src/components/LeftPane/ViewerBar.tsx');
 for(const fixed of ['#ffd7d7','rgba(120,30,40,.35)','rgba(255,120,120,.45)']){
  assert.ok(!bar.includes(fixed),`ViewerBar still hard-codes ${fixed}`);
 }
 assert.match(bar,/color-mix\(in srgb,/);
 assert.match(bar,/var\(--fuf-surface2\)|var\(--fuf-surface\)/);
 assert.match(bar,/var\(--fuf-text\)/);

 const css=read('src/styles/stage.css');
 const rule=css.match(/\.direction-jump\{([^}]*)\}/g)??[];
 assert.ok(rule.length>0);
 for(const r of rule)assert.doesNotMatch(r,/background:\s*#251e17/i,'direction jump must follow theme tokens');
 for(const r of rule)assert.doesNotMatch(r,/#[0-9a-f]{3,8}\b/i,'direction jump must not hard-code colors');
 assert.match(css,/\.direction-jump[^{]*\{[^}]*var\(--fuf-/);
});

test('#7 settings modal traps focus and app inerts the work header behind it',()=>{
 const app=read('src/App.tsx');
 assert.match(app,/querySelectorAll<HTMLElement>\('\.work-header'\)/,'App must collect the work header for inert');
 const inert=app.slice(app.indexOf('.work-header'));
 assert.match(inert.slice(0,260),/\.inert\s*=\s*modal|el\.inert\s*=\s*modal/,'work header must be inert while settings modal is open');
 assert.match(app,/header\.forEach\(el=>el\.inert=false\)/,'inert must be cleaned up');

 const settings=read('src/components/SettingsModal.tsx');
 assert.match(settings,/role="dialog"/);
 assert.match(settings,/aria-modal="true"/);
 assert.match(settings,/panelRef/);
 assert.match(settings,/e\.key\s*[!=]==\s*'Tab'/,'must intercept Tab to trap focus');
 assert.match(settings,/focusable/);
 assert.match(settings,/activeElement/);
 assert.match(settings,/previousFocus|returnFocus/i,'must remember the element to restore focus to');
 assert.match(settings,/\.focus\(\)/);
});
