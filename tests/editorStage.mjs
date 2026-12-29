import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=name=>readFileSync(new URL(`../src/${name}`,import.meta.url),'utf8');

test('take editor stops preview, confirms unsaved edits, and closes before titlebar panels open',()=>{
 const take=src('components/LeftPane/TakeEditor.tsx');
 const bar=src('components/LeftPane/ViewerBar.tsx');
 const chat=src('components/LeftPane/ChatStream.tsx');
 assert.match(take,/useEditorControl\('take'/);
 assert.match(take,/confirm\(/);
 assert.match(take,/stop\(\)/);
 assert.match(bar,/const \{stage,sound,take\}=useEditorControls\(\)/);
 assert.match(bar,/if\(take&&!take\(\)\)return/);
 assert.match(chat,/const guard=useEditorControls\.getState\(\)\.take;if\(guard\)guard\(\)/);
});

test('numeric drafts reset when the edited line, target, point, or field changes',()=>{
 const s=src('components/RightPane/TheatreStage.tsx');
 assert.match(s,/function Numeric\(\{label,value,min,max,apply,scope\}/);
 assert.match(s,/useEffect\(\(\)=>\{?setRaw\(null\)\}?,\[scope\]\)/);
 assert.match(s,/key=\{`\$\{start\}:\$\{line\}:\$\{target\}:\$\{point\}:\$\{label\}`\}/);
 assert.match(s,/<Numeric label=\{`CG\$\{label\}ms`\} scope=\{`\$\{start\}:\$\{line\}:\$\{label\}`\}/);
 assert.match(s,/<Numeric label="移動ms" scope=\{`\$\{start\}:\$\{line\}:\$\{point\}:移動ms`\}/);
 assert.match(s,/<Numeric label="前の間" scope=\{`\$\{start\}:\$\{line\}:前の間`\}/);
});

test('CG editor pins its original start line when the edited range shrinks',()=>{
 const s=src('components/RightPane/TheatreStage.tsx');
 assert.match(s,/const \[cgStart,setCgStart\]=useState<number\|null>\(null\)/);
 assert.match(s,/const activeFrame=cg&&cgStart!==null\?cueAt\(pendingCG\?\?script\.lines,cgStart\):frame/);
 assert.match(s,/const start=cg&&cgStart!==null\?cgStart:frame\?\.start\?\?line/);
 assert.match(s,/setCgStart\(cueAt\(script\.lines,line\)\?\.start\?\?line\)/);
 assert.match(s,/function updateCG\(value:Art\|null,end=activeFrame\?\.end\?\?line\)/);
});

test('clearing an emotion removes the property so dirty comparison stays exact',()=>{
 const s=src('components/RightPane/TheatreStage.tsx');
 assert.match(s,/if\(p\.emotion===''\)delete actor\.emotion/);
 assert.match(s,/delete actors\[id\]/);
 assert.match(s,/if\(Object\.keys\(actors\)\.length===0\)delete next\.actors/);
});

test('audio-synced camera retries for the animation handle instead of silently stopping',()=>{
 const s=src('components/RightPane/CameraFrame.tsx');
 assert.match(s,/getAnimations\(\)\[0\]/);
 assert.doesNotMatch(s,/if\(!a\)return;/);
 assert.match(s,/requestAnimationFrame\(startTick\)/);
});
