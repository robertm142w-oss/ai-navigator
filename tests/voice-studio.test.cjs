const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const engine=()=>import('../www/tools/voice-studio/src/voice-engine.js');
test('voice effects rates and WAV PCM format',async()=>{
 const {VOICE_PRESETS,playbackRate,encodeWavMono16}=await engine();
 assert.equal(playbackRate(VOICE_PRESETS.natural),1);
 assert.ok(playbackRate(VOICE_PRESETS.higher)>1);
 assert.ok(playbackRate(VOICE_PRESETS.deeper)<1);
 assert.ok(playbackRate(VOICE_PRESETS.childlike)>1);
 assert.equal(VOICE_PRESETS.robotic.robot,true);
 assert.equal(playbackRate({pitchSemitones:12,speed:1.8}),2);
 const blob=encodeWavMono16(new Float32Array([-2,-.5,0,.5,2,NaN]),24000);
 const b=Buffer.from(await blob.arrayBuffer());
 assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.toString('ascii',8,12),'WAVE');
 assert.equal(b.readUInt16LE(22),1);assert.equal(b.readUInt32LE(24),24000);assert.equal(b.readUInt16LE(34),16);
 assert.equal(b.readUInt32LE(40),12);assert.deepEqual([44,46,48,50,52,54].map(i=>b.readInt16LE(i)),[-32768,-16384,0,16383,32767,0]);
});
test('mono downmix, source stop and robot graph cleanup',async()=>{
 const {VoiceEngine,VOICE_PRESETS}=await engine();
 let stops=0; const node=()=>({connect(){},start(){},stop(){stops++},gain:{value:0},frequency:{value:0},playbackRate:{value:0}});
 const ctx={state:'running',createBuffer:(ch,len,rate)=>{const a=new Float32Array(len);return {numberOfChannels:ch,length:len,sampleRate:rate,getChannelData:()=>a}},createBufferSource:node,createGain:node,createOscillator:node,createBiquadFilter:node,destination:{}};
 const e=new VoiceEngine({audioContext:ctx});const a=new Float32Array([1,-1]),b=new Float32Array([0,1]);
 e.sourceBuffer=e._toMono({length:2,numberOfChannels:2,sampleRate:24000,getChannelData:i=>i?b:a},ctx);
 assert.deepEqual([...e.sourceBuffer.getChannelData(0)],[.5,0]);
 await e.preview(VOICE_PRESETS.robotic);assert.ok(e.activeSource.osc);e.stopPreview();assert.equal(stops,2);assert.equal(e.activeSource,null);
 e.resetBuffer();assert.equal(e.sourceBuffer,null);
 await assert.rejects(e.exportWav(VOICE_PRESETS.natural),/No audio/);
});
test('voice studio and movie maker have matching device-local audio handoff',()=>{
 const voice=read('www/tools/voice-studio/src/voice-studio.js'),movie=read('www/tools/unified/movie-workspace.js'),index=read('www/index.html');
 for(const marker of ['saveClip(blob,state.fileName)','Filesystem.writeFile','Share.share','engine.resetBuffer()','registerTheWordCommandListener'])assert.ok(voice.includes(marker));
 for(const marker of ['Use Voice Studio audio','listClips','readClip','loadSoundtrack(clip.blob'])assert.ok(movie.includes(marker));
 assert.ok(index.includes("action === 'OPEN_VOICE_STUDIO'"));
 assert.match(read('www/tools/voice-studio/src/clip-store.js'),/s\.add\(record\)/);
});
