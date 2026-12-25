const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync('www/tools/unified/movie-workspace.js','utf8');
const block=source.slice(source.indexOf('async function loadSoundtrack('),source.indexOf("\n$('addAudio')"));
test('soundtrack replacement preserves original until candidate metadata is valid',async()=>{
 const existing={name:'old'},originalBlob={size:4},revoked=[],created=[];let dirty=0,removed=0,pending;
 const controls={volume:{value:'.65'},audioName:{textContent:'original'},audioTrack:{textContent:'original'},removeAudio:{classList:{remove(){}}}};
 const ctx={audioLoading:false,exporting:false,importing:false,restoringProject:false,clips:[{bytes:10}],MEDIA_LIMITS:{audioBytes:16,bytes:128},audio:existing,audioBlob:originalBlob,audioURL:'old',audioName:'original',$:id=>controls[id],status(){},stop(){},removeAudio:()=>removed++,markDirty:()=>dirty++,Audio:function(){this.duration=5;this.pause=()=>{};this.removeAttribute=()=>{};this.load=()=>{};created.push(this)},URL:{createObjectURL:()=>('candidate-'+created.length),revokeObjectURL:u=>revoked.push(u)},wait:()=>new Promise((resolve,reject)=>pending={resolve,reject})};
 vm.createContext(ctx);vm.runInContext(block,ctx);
 assert.equal(await ctx.loadSoundtrack(null),false);
 const bad=ctx.loadSoundtrack({size:8},'bad');assert.equal(ctx.audioLoading,true);assert.equal(await ctx.loadSoundtrack({size:3},'busy'),false);
 pending.reject(Error('corrupt'));assert.equal(await bad,false);assert.equal(ctx.audio,existing);assert.equal(ctx.audioBlob,originalBlob);assert.equal(removed,0);assert.equal(dirty,0);assert.deepEqual(revoked,['candidate-1']);
 assert.equal(await ctx.loadSoundtrack({size:17},'oversize'),false);assert.equal(created.length,1);
 const invalid=ctx.loadSoundtrack({size:5},'invalid');created[1].duration=NaN;pending.resolve();assert.equal(await invalid,false);assert.equal(ctx.audio,existing);assert.equal(removed,0);assert.equal(dirty,0);assert.deepEqual(revoked,['candidate-1','candidate-2']);
 const valid=ctx.loadSoundtrack({size:5},'new');pending.resolve();assert.equal(await valid,true);assert.equal(ctx.audio,created[2]);assert.equal(ctx.audioName,'new');assert.equal(ctx.audioURL,'candidate-3');assert.equal(removed,1);assert.equal(dirty,1);assert.equal(ctx.audioLoading,false);assert.deepEqual(revoked,['candidate-1','candidate-2']);
 ctx.restoringProject=true;assert.equal(await ctx.loadSoundtrack({size:2},'restore'),false);const restore=ctx.loadSoundtrack({size:2},'restore',true);pending.resolve();assert.equal(await restore,true);
});
test('export releases capture resources before native saving and cancellation settles the frame loop',()=>{
 const body=source.slice(source.indexOf('async function saveMovie()'));
 assert.match(body,/releaseEncodingResources\(\);\$\('cancel'\).classList.add\('hidden'\);status\('Video encoded\. Saving…'\);await deliver/);
 assert.match(body,/parts.length=0/);assert.match(body,/stream.getTracks\(\).forEach/);assert.match(body,/canvas.width=1;canvas.height=1/);
 assert.match(body,/\$\('cancel'\).onclick=\(\)=>\{abort=true;finishExport\?\.\(\);\}/);
});
