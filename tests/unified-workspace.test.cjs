const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
test('Gemini motion renderer shares movie canvas, draws bounded transforms and restores state',async()=>{
 const {drawMotion}=await import('../www/tools/unified/motion-engine.js');
 const draws=[];let saves=0,restores=0;
 const ctx={save(){saves++},restore(){restores++},drawImage(...args){draws.push([this.globalAlpha,...args.slice(1)])}};
 for(const mode of ['static','zoomIn','zoomOut','panLeft','panRight','fade'])drawMotion(ctx,{width:640,height:360},{},640,360,mode,.5);
 assert.equal(saves,6);assert.equal(restores,6);
 assert.equal(draws[0][3],640);assert.ok(draws[1][3]>640);assert.ok(draws[2][3]>640);
 assert.ok(draws[3][3]>640); assert.equal(draws[5][0],1);
 drawMotion(ctx,{width:640,height:360},{},640,360,'fade',0);assert.equal(draws.at(-1)[0],0);
});
test('media workspace mounts real shared controller and does not navigate away',()=>{
 const index=read('www/index.html'),workspace=read('www/tools/unified/workspace.js'),movie=read('www/tools/unified/movie-workspace.js');
 assert.equal(index,read('index.html'));
 assert.ok(index.includes('window.WordWorkspace.open(tool)'));
 assert.match(workspace,/mountMovieWorkspace\(panel\('movie'\)/);
 assert.match(workspace,/mountVoiceStudio\(holder,\{savedClips:true,getAudioContext/);
 assert.match(workspace,/onClip:.*loadSoundtrack/);
 assert.match(workspace,/next==='animation'\?'movie':next/);
 assert.doesNotMatch(workspace,/<iframe|location\.assign|fetch\(/);
 assert.match(movie,/drawMotion\(ctx,canvas/);
 assert.match(movie,/finishExport\?\.\(\)/);
 assert.match(movie,/toDirectory:'DATA'/);
 assert.match(movie,/id=\\\"fullscreen\\\"/);
 assert.match(movie,/id=\\\"audioTrack\\\"/);
 assert.match(movie,/id=\\\"captionTrack\\\"/);
 assert.match(movie,/function undo\(\)/);
 assert.match(movie,/function redo\(\)/);
});
test('voice context is shared lazily and never closed by module disposal',async()=>{
 const {VoiceEngine}=await import('../www/tools/voice-studio/src/voice-engine.js');
 let called=0,closed=0;const ctx={state:'running',close(){closed++}};
 const e=new VoiceEngine({getAudioContext:()=>{called++;return ctx}});
 assert.equal(called,0);assert.equal(e.getContext(),ctx);e.dispose();assert.equal(closed,0);
});

test('unified movie export keeps 720p within the 32 MB device memory budget',()=>{
 const movie=read('www/tools/unified/movie-workspace.js');
 assert.match(movie,/maxDuration=Number\(\$\('quality'\)\.value\)===720\?100:180/);
 assert.match(movie,/bytes>MEDIA_LIMITS\.exportBytes/);
});

test('unified movie workspace saves and restores timeline projects locally',()=>{
 const movie=read('www/tools/unified/movie-workspace.js');
 assert.match(movie,/the-word-movie-workspace-v1/);
 assert.match(movie,/clips:clips\.map\(c=>\(\{name:c\.name,kind:c\.kind,blob:c\.blob/);
 assert.match(movie,/restoreProjectRecord/);
 assert.match(movie,/autoSaveTimer=setTimeout/);
 assert.match(movie,/canLeave:.*dirty/);
 assert.match(movie,/id='saveProject'/);
 assert.match(movie,/id='openProject'/);
});

test('movie autosave includes soundtrack bytes and flushes on backgrounding',()=>{
 const movie=read('www/tools/unified/movie-workspace.js');
 assert.match(movie,/clips\.reduce\(\(sum,c\)=>sum\+c\.bytes,0\)\+\(audioBlob\?\.size\|\|0\)/);
 assert.match(movie,/addEventListener\('pagehide'/);
 assert.match(movie,/if\(dirty\)void saveProject\(\)/);
});

test('movie workspace unloads inactive video decoders and cancels stale media loads',()=>{
 const movie=read('www/tools/unified/movie-workspace.js');
 assert.match(movie,/c\.kind==='video'&&c\.el!==currentVideo/);
 assert.match(movie,/currentVideo\.removeAttribute\('src'\)/);
 assert.match(movie,/removeEventListener\('abort',aborted\)/);
});

test('unified movie workspace module parses as JavaScript',()=>{
 const {spawnSync}=require('node:child_process');
 const movie=read('www/tools/unified/movie-workspace.js');
 const checked=spawnSync(process.execPath,['--input-type=module','--check'],{input:movie,encoding:'utf8'});
 assert.equal(checked.status,0,checked.stderr||checked.stdout||'Movie workspace syntax check failed.');
});

test('restoring a saved movie blocks concurrent user imports',()=>{
 const movie=read('www/tools/unified/movie-workspace.js');
 assert.match(movie,/restoringProject&&!fromRestore/);
 assert.match(movie,/await addFiles\(\[file\],true\)/);
});
