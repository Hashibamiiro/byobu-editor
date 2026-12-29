import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync, readdirSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=p=>readFileSync(path.join(root,p),'utf8');
const readDir=dir=>readdirSync(dir).flatMap(name=>{
 const full=path.join(dir,name);
 return statSync(full).isDirectory()?readDir(full):[full];
});

test('global range stylesheet uses theme tokens for unfilled track, fill and thumb',()=>{
 assert.ok(existsSync(path.join(root,'src/styles/range.css')),'missing src/styles/range.css');
 const css=read('src/styles/range.css');
 assert.match(read('src/main.tsx'),/import ['"]\.\/styles\/range\.css['"]/);
 assert.doesNotMatch(css,/#[0-9a-f]{3,8}\b/i,'range stylesheet must not hard-code colors');
 const base=css.match(/input\[type=["']?range["']?\]\{([^}]*)\}/)?.[1]??'';
 assert.match(base,/appearance:\s*none/);
 assert.match(base,/-webkit-appearance:\s*none/);
 const webkitTrack=css.match(/input\[type=["']?range["']?\]::-webkit-slider-runnable-track\{([^}]*)\}/)?.[1]??'';
 assert.ok(webkitTrack,'missing -webkit-slider-runnable-track');
 assert.match(webkitTrack,/background:[^;]*var\(--fuf-accent\)/);
 assert.match(webkitTrack,/var\(--fuf-border\)/);
 assert.match(webkitTrack,/var\(--range-progress/);
 const webkitThumb=css.match(/input\[type=["']?range["']?\]::-webkit-slider-thumb\{([^}]*)\}/)?.[1]??'';
 assert.ok(webkitThumb,'missing -webkit-slider-thumb');
 assert.match(webkitThumb,/background:\s*var\(--fuf-accent\)/);
 const mozTrack=css.match(/input\[type=["']?range["']?\]::-moz-range-track\{([^}]*)\}/)?.[1]??'';
 assert.match(mozTrack,/background:\s*var\(--fuf-border\)/);
 const mozProgress=css.match(/input\[type=["']?range["']?\]::-moz-range-progress\{([^}]*)\}/)?.[1]??'';
 assert.match(mozProgress,/background:\s*var\(--fuf-accent\)/);
 const mozThumb=css.match(/input\[type=["']?range["']?\]::-moz-range-thumb\{([^}]*)\}/)?.[1]??'';
 assert.match(mozThumb,/background:\s*var\(--fuf-accent\)/);
 assert.match(css,/input\[type=["']?range["']?\]:focus-visible\{[^}]*outline:[^;]*var\(--fuf-accent\)/);
 assert.doesNotMatch(css,/touch-action:\s*none/,'must keep native touch scrolling/gesture behavior');
});

test('RangeInput stays a native range input and syncs progress without swallowing events',()=>{
 assert.ok(existsSync(path.join(root,'src/components/RangeInput.tsx')),'missing src/components/RangeInput.tsx');
 const src=read('src/components/RangeInput.tsx');
 assert.match(src,/import ['"]\.\.\/styles\/range\.css['"]/);
 assert.match(src,/type="range"/);
 assert.match(src,/\.\.\.(props|rest)/);
 assert.match(src,/--range-progress/);
 assert.match(src,/(useLayoutEffect|useEffect)/);
 assert.match(src,/Math\.min\(1\s*,\s*Math\.max\(0/);
 assert.match(src,/onInput=/);
 assert.match(src,/onChange=/);
 assert.match(src,/ref=/);
});

test('every app range slider uses the shared themed native range control',()=>{
 const files=readDir(path.join(root,'src')).filter(f=>/\.(tsx|ts)$/.test(f));
 for(const file of files){
  if(path.basename(file)==='RangeInput.tsx')continue;
  const src=readFileSync(file,'utf8');
  assert.doesNotMatch(src,/<input\b[^>]*type=["']range["']/,`${path.relative(root,file)} still renders a raw range input`);
 }
 const sites=[
  'src/components/RightPane/SoundEditor.tsx',
  'src/components/RightPane/SoundWave.tsx',
  'src/components/LeftPane/ChatStream.tsx',
  'src/components/SettingsModal.tsx',
  'src/components/RightPane/TheatreStage.tsx',
 ];
 for(const site of sites){
  const src=read(site);
  assert.match(src,/import\s*\{\s*RangeInput\s*\}\s*from ['"](\.\.\/)+components\/RangeInput['"]|import\s*\{\s*RangeInput\s*\}\s*from ['"]\.\/RangeInput['"]|import\s*\{\s*RangeInput\s*\}\s*from ['"]\.\.\/RangeInput['"]/,`${site} must import RangeInput`);
  assert.match(src,/<RangeInput\b/,`${site} must render RangeInput`);
 }
});

test('volume, trimming, playback, crop and direction ranges preserve their native bindings',()=>{
 const volume=read('src/components/RightPane/SoundEditor.tsx');
 assert.match(volume,/<RangeInput[^>]*type="range"|<RangeInput[\s\S]{0,240}min="0"[\s\S]{0,120}max="100"[\s\S]{0,160}value=\{t\.volume\}[\s\S]{0,160}onChange=/);
 assert.match(volume,/\{t\.volume\}%/);
 const trim=read('src/components/RightPane/SoundWave.tsx');
 assert.match(trim,/<RangeInput[\s\S]{0,300}aria-label=\{`使用\$\{name\}`\}[\s\S]{0,300}min=\{min\}[\s\S]{0,120}max=\{limit\}[\s\S]{0,120}value=\{i\?b:a\}[\s\S]{0,160}onChange=/);
 assert.match(trim,/aria-label=\{`使用\$\{name\}ms`\}/);
 const playback=read('src/components/LeftPane/ChatStream.tsx');
 assert.match(playback,/<RangeInput[\s\S]{0,200}aria-label="台詞位置"[\s\S]{0,120}min=\{0\}[\s\S]{0,140}max=\{lines\.length-1\}[\s\S]{0,120}value=\{pos\}[\s\S]{0,160}onChange=/);
 const settings=read('src/components/SettingsModal.tsx');
 assert.match(settings,/<RangeInput[\s\S]{0,200}min=\{0\}[\s\S]{0,120}max=\{100\}[\s\S]{0,140}value=\{curFx\}[\s\S]{0,200}onChange=/);
 const stage=read('src/components/RightPane/TheatreStage.tsx');
 assert.match(stage,/<RangeInput[\s\S]{0,260}aria-label=\{label\}[\s\S]{0,300}onPointerDown=\{e=>\{e\.currentTarget\.setPointerCapture\(e\.pointerId\);gesture\.current=1\}\}[\s\S]{0,300}min=\{min\}[\s\S]{0,120}max=\{max\}[\s\S]{0,120}value=\{Math\.round\(value\)\}[\s\S]{0,160}onChange=/);
});

test('obsolete settings/audio range overrides no longer fight the themed range stylesheet',()=>{
 const stage=read('src/styles/stage.css');
 const settingsRule=stage.match(/\.settings-shade input\[type=range\]\{([^}]*)\}/)?.[1]??'';
 assert.doesNotMatch(settingsRule,/appearance|background/);
 const audioRule=stage.match(/\.audio-track input\[type=range\]\{([^}]*)\}/)?.[1]??'';
 assert.doesNotMatch(audioRule,/accent-color/);
});
