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

test('Saved recordings preserve multiple independent clips and share selected original bytes',async()=>{
  const {createSavedClipLibrary}=await import('../www/tools/voice-studio/src/voice-studio.js');
  const clips=[];const handed=[];
  const library=createSavedClipLibrary({
    save:async(blob,name)=>{const id=String(clips.length+1);clips.push({id,name,blob});return {id,name};},
    list:async()=>clips.map(({id,name})=>({id,name})),
    read:async id=>clips.find(c=>c.id===id),
    share:async(blob,name,isShare)=>{handed.push({bytes:[...new Uint8Array(await blob.arrayBuffer())],name,isShare});}
  });
  await library.save(new Blob([new Uint8Array([1,2])],{type:'audio/wav'}),'one.wav');
  await library.save(new Blob([new Uint8Array([3,4])],{type:'audio/wav'}),'two.wav');
  assert.equal((await library.list()).length,2);
  assert.equal(await library.share('2'),'two.wav');
  assert.equal(await library.share('1'),'one.wav');
  assert.deepEqual(handed,[{bytes:[3,4],name:'two.wav',isShare:true},{bytes:[1,2],name:'one.wav',isShare:true}]);
  assert.equal((await library.list()).length,2);
  await assert.rejects(library.share('missing'),/unavailable/);
  assert.match(read('www/tools/voice-studio/index.html'),/savedClips:true/);
});
test('Standalone mount renders saved list and shares selected clip from the actual button',async()=>{
  const {mountVoiceStudio}=await import('../www/tools/voice-studio/src/voice-studio.js');
  class El {
    constructor(){this.value='';this.items=[];this.events={};this.classList={toggle(){},remove(){}};}
    addEventListener(k,fn){this.events[k]=fn;}
    replaceChildren(){this.items=[];this.value='';}
    append(el){this.items.push(el);}
    click(){this.events.click?.({});}
    setAttribute(){}
  }
  const elements=new Map();
  const container={
    set innerHTML(html){for(const m of html.matchAll(/id="([^"]+)"/g))elements.set(m[1],new El());},
    querySelector(s){return elements.get(s.slice(1));},querySelectorAll(){return [];}
  };
  const old={document:globalThis.document,add:globalThis.addEventListener,remove:globalThis.removeEventListener};
  globalThis.document={createElement:()=>new El(),addEventListener(){},removeEventListener(){}};
  globalThis.addEventListener=()=>{};globalThis.removeEventListener=()=>{};
  const shared=[];
  let studio;let opened=0;
  try{
    studio=mountVoiceStudio(container,{savedClips:true,onMovie:()=>opened++,clipLibrary:{
      list:async()=>[{id:'a',name:'voice-one.wav',created:1},{id:'b',name:'voice-two.wav',created:2}],
      read:async id=>({name:id==='a'?'voice-one.wav':'voice-two.wav',blob:new Blob(['fixture'])}),
      share:async(_blob,name,flag)=>shared.push([name,flag])
    }});
    await new Promise(resolve=>setImmediate(resolve));
    const picker=elements.get('vs-local-list'),button=elements.get('vs-share-local');
    assert.equal(elements.get('vs-library').hidden,false);
    assert.deepEqual(picker.items.map(o=>o.value),['','a','b']);
    assert.equal(button.disabled,true);
    picker.value='b';picker.events.change();
    assert.equal(button.disabled,false);
    button.click();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(shared,[['voice-two.wav',true]]);
    assert.match(elements.get('vs-status').textContent,/voice-two.wav/);
    assert.equal(picker.items.length,3);
    assert.match(elements.get('vs-library-note').textContent,/Use Voice Studio audio/);
    elements.get('vs-movie-link').events.click({preventDefault(){}});assert.equal(opened,1);assert.equal(picker.items.length,3);
  } finally {
    studio?.destroy();globalThis.document=old.document;globalThis.addEventListener=old.add;globalThis.removeEventListener=old.remove;
  }
});

test('Word workspace opts into saved clips, retaining existing direct handoff and shared audio context',()=>{const s=read('www/tools/unified/workspace.js');assert.match(s,/mountVoiceStudio\(holder,\{savedClips:true,getAudioContext,onMovie:/);assert.match(s,/onClip:async\(\{blob,name\}\)=>\{if\(!await getMovie\(\).loadSoundtrack\(blob,name\)\)throw Error/);});
