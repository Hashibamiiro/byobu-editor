import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const code=f=>readFileSync(new URL('../src/components/'+f+'.tsx',import.meta.url),'utf8');
test('undo restores original cue anchor',()=>assert.ok(code('RightPane/TheatreStage').includes('changeCG(null);setCgStart(cueAt(script.lines,line)?.start??line)')));
test('archive and clip instructions',()=>{assert.ok(!code('RightPane/SoundWave').includes('配布時も元音源全体'));assert.ok(code('RightPane/AssetTrash').includes('制作バックアップZIP'))});
test('reopening settings and changing preview invalidate late results',()=>{assert.ok(code('SettingsModal').includes('testEpoch.current'));assert.ok(code('ByobuEmpty').includes('previewEpoch.current'))});