import {callBounded} from '../../unified/media-safety.js';
import { VoiceEngine, VOICE_PRESETS, MAX_SECONDS } from './voice-engine.js';
import { saveClip, listClips, readClip } from './clip-store.js';
// Existing IndexedDB records stay intact. Sharing never removes a saved recording.
export function createSavedClipLibrary({save=saveClip,list=listClips,read=readClip,share=exportClip}={}){
  return {
    async save(blob,name){return save(blob,name);},
    async list(){return (await list(100));},
    async share(id){
      if(!id)throw Error('Select a saved recording first.');
      const record=await read(id);
      if(!record?.blob)throw Error('Saved recording unavailable.');
      await share(record.blob,record.name,true);
      return record.name;
    }
  };
}
export function mountVoiceStudio(container, options={}){
  const engine=new VoiceEngine({audioContext:options.audioContext,getAudioContext:options.getAudioContext});
  const state={preset:'natural',pitchSemitones:0,speed:1,robot:false,warmth:0,recording:false,hasAudio:false,busy:false,fileName:'asrm-voice.wav'};
  let alive=true;
  const library=createSavedClipLibrary(options.clipLibrary);
  container.innerHTML=`<section class="vs-card" aria-label="ASRM Voice Studio">
    <header class="vs-header"><h1>Voice Studio</h1><span class="vs-badge">Offline</span></header>
    <p class="vs-note">Record or import a clip up to 60 seconds. Your audio stays on this device.</p>
    <div class="vs-row"><button id="vs-rec-btn" class="vs-btn vs-primary">Record voice</button><button id="vs-import-btn" class="vs-btn">Import audio</button><input id="vs-import" type="file" accept="audio/*" hidden></div>
    <p id="vs-status" class="vs-status" role="status" aria-live="polite">Ready. Record or import an audio clip.</p>
    <div class="vs-presets" role="group" aria-label="Voice effects">${Object.entries(VOICE_PRESETS).map(([key,p])=>`<button class="vs-chip" data-preset="${key}" aria-pressed="${key==='natural'}">${p.label}</button>`).join('')}</div>
    <div class="vs-controls"><label>Pitch: <span id="vs-pitch-val">0</span> semitones<input id="vs-pitch" type="range" min="-12" max="12" step="1" value="0"></label>
    <label>Speed: <span id="vs-speed-val">1.00</span> ×<input id="vs-speed" type="range" min=".5" max="1.8" step=".05" value="1"></label></div>
    <p class="vs-note">Pitch and speed are linked by playback rate in this lightweight engine. The presets are voice effects, not voice cloning.</p>
    <div class="vs-row"><button id="vs-preview" class="vs-btn">Preview</button><button id="vs-stop" class="vs-btn">Stop</button><button id="vs-reset" class="vs-btn">Reset</button></div>
    <div class="vs-row"><button id="vs-export" class="vs-btn vs-accent">Export WAV</button><button id="vs-share" class="vs-btn vs-accent">Share WAV</button></div>
    <div class="vs-row"><button id="vs-movie" class="vs-btn vs-primary">Send audio to Movie Maker</button></div>
    <a href="../movie-maker.html" id="vs-movie-link">Open Movie Maker</a>
    <section id="vs-library" hidden>
      <h2>Saved recordings</h2>
      <p class="vs-note" id="vs-library-note">Save multiple edited clips on this device, then share each WAV to Movie Maker. Saving does not replace earlier clips.</p>
      <div class="vs-row"><button id="vs-save-local" class="vs-btn">Save recording</button><button id="vs-refresh-local" class="vs-btn">Refresh recordings</button></div>
      <label>Choose a saved recording (latest 100)<select id="vs-local-list" aria-label="Saved recordings"><option value="">No clip selected</option></select></label>
      <div class="vs-row"><button id="vs-share-local" class="vs-btn vs-accent">Share saved WAV</button></div>
    </section>
    </section>`;
  const $=id=>container.querySelector('#'+id);
  const rec=$('vs-rec-btn'),input=$('vs-import'),status=$('vs-status'),chips=[...container.querySelectorAll('.vs-chip')];
  function setStatus(s){if(alive)status.textContent=s;}
  if(options.savedClips){
    $('vs-library').hidden=false;
    if(options.onMovie)$('vs-library-note').textContent='Save multiple edited clips on this device. Open Movie Maker and select Use Voice Studio audio to choose a saved recording; saving here never replaces your soundtrack.';
  }
  async function refreshLibrary(selectId){
    const entries=await callBounded('Load saved recordings',()=>library.list(),4000);
    if(!alive)return;
    const picker=$('vs-local-list'),previous=selectId||picker.value;
    picker.replaceChildren();
    const blank=document.createElement('option');blank.value='';blank.textContent='Choose a recording';picker.append(blank);
    for(const clip of entries){
      const opt=document.createElement('option');opt.value=clip.id;opt.textContent=clip.name+' · '+new Date(clip.created).toLocaleString();picker.append(opt);
    }
    if(entries.some(c=>c.id===previous))picker.value=previous;
    update();
  }
  function update(){
    rec.textContent=state.recording?'Stop recording':'Record voice';rec.classList.toggle('recording',state.recording);
    rec.disabled=state.busy;
    $('vs-import-btn').disabled=state.busy||state.recording;
    for(const id of ['vs-preview','vs-stop','vs-reset','vs-export','vs-share','vs-movie'])$(id).disabled=!state.hasAudio||state.busy||state.recording;
    for(const c of [...chips,$('vs-pitch'),$('vs-speed')])c.disabled=state.busy||state.recording;
    $('vs-save-local').disabled=!state.hasAudio||state.busy||state.recording;
    $('vs-refresh-local').disabled=state.busy||state.recording;
    $('vs-local-list').disabled=state.busy||state.recording;
    $('vs-share-local').disabled=!$('vs-local-list').value||state.busy||state.recording;
  }
  function applyPreset(key){
    if(!Object.hasOwn(VOICE_PRESETS,key))return;
    Object.assign(state,VOICE_PRESETS[key],{preset:key});
    $('vs-pitch').value=state.pitchSemitones;$('vs-pitch-val').textContent=state.pitchSemitones;
    $('vs-speed').value=state.speed;$('vs-speed-val').textContent=state.speed.toFixed(2);
    chips.forEach(c=>{c.classList.toggle('active',c.dataset.preset===key);c.setAttribute('aria-pressed',String(c.dataset.preset===key));});
  }
  function custom(){state.preset='custom';chips.forEach(c=>{c.classList.remove('active');c.setAttribute('aria-pressed','false');});}
  function settings(){return {...state};}
  async function operation(fn){if(state.busy||!alive)return;state.busy=true;update();try{await fn();}catch(e){setStatus(e.message||String(e));}finally{state.busy=false;state.hasAudio=!!engine.sourceBuffer;update();}}
  async function finishRecording(){
    if(!state.recording||state.busy)return;
    await operation(async()=>{
      try{const buffer=await engine.stopRecording();if(buffer){state.fileName='voice-'+Date.now()+'.wav';setStatus('Recorded '+buffer.duration.toFixed(1)+' seconds.');}}
      finally{state.recording=false;}
    });
  }
  rec.addEventListener('click',()=>{
    if(state.recording){void finishRecording();return;}
    void operation(async()=>{
      await engine.startRecording({onLimit:()=>{void finishRecording();},onError:message=>{state.recording=false;setStatus(message);update();}});
      state.recording=true;setStatus('Recording microphone… automatically stops at '+MAX_SECONDS+' seconds.');
    });
  });
  $('vs-import-btn').addEventListener('click',()=>input.click());
  input.addEventListener('change',()=>{const file=input.files?.[0];input.value='';if(!file)return;void operation(async()=>{
    setStatus('Loading '+file.name+'…');const buffer=await engine.decodeBlob(file);
    const name=file.name.replace(/\.[^.]+$/,'').replace(/[^\w -]/g,'_').slice(0,64);
    state.fileName='edited-'+(name||'voice')+'.wav';setStatus('Loaded '+buffer.duration.toFixed(1)+' seconds.');
  });});
  chips.forEach(c=>c.addEventListener('click',()=>applyPreset(c.dataset.preset)));
  $('vs-pitch').addEventListener('input',()=>{custom();state.pitchSemitones=Number($('vs-pitch').value);$('vs-pitch-val').textContent=state.pitchSemitones;});
  $('vs-speed').addEventListener('input',()=>{custom();state.speed=Number($('vs-speed').value);$('vs-speed-val').textContent=state.speed.toFixed(2);});
  $('vs-preview').addEventListener('click',()=>{void operation(async()=>{setStatus('Playing preview…');await engine.preview(settings(),()=>setStatus('Preview finished.'));});});
  $('vs-stop').addEventListener('click',()=>{engine.stopPreview();setStatus('Stopped.');});
  $('vs-reset').addEventListener('click',()=>{if(!confirm('Clear the current audio clip? Saved and exported clips will not be affected.'))return;engine.resetBuffer();applyPreset('natural');state.hasAudio=false;update();setStatus('Reset complete.');});
  $('vs-export').addEventListener('click',()=>{void operation(async()=>{
    setStatus('Rendering WAV…');const blob=await engine.exportWav(settings());await exportClip(blob,state.fileName,false);setStatus('Export prepared. Choose a destination in the save/share dialog.');
  });});
  $('vs-share').addEventListener('click',()=>{void operation(async()=>{
    setStatus('Rendering WAV…');const blob=await engine.exportWav(settings());await exportClip(blob,state.fileName,true);setStatus('Share dialog completed.');
  });});
  $('vs-movie').addEventListener('click',()=>{void operation(async()=>{
    setStatus('Rendering audio for Movie Maker…');const blob=await engine.exportWav(settings());await saveClip(blob,state.fileName);
    if(options.onClip)await options.onClip({blob,name:state.fileName});
    setStatus(options.onClip?'Audio attached to your current movie timeline.':'Audio saved locally. In Movie Maker, choose Use Voice Studio audio.');
  });});
  $('vs-save-local').addEventListener('click',()=>{void operation(async()=>{
    setStatus('Rendering WAV for local storage…');
    const blob=await engine.exportWav(settings());
    const saved=await library.save(blob,state.fileName);
    try{await refreshLibrary(saved.id);setStatus('Recording saved locally. Share it whenever you are ready.');}
    catch(e){setStatus('Recording saved. Refresh the list to see it: '+(e.message||String(e)));}
  });});
  $('vs-refresh-local').addEventListener('click',()=>{void operation(async()=>{await refreshLibrary();setStatus('Recordings refreshed.');});});
  $('vs-local-list').addEventListener('change',update);
  $('vs-share-local').addEventListener('click',()=>{void operation(async()=>{
    setStatus('Preparing saved WAV…');
    const name=await library.share($('vs-local-list').value);
    setStatus('Prepared '+name+'. Choose Movie Maker or save the WAV, then import it as a soundtrack.');
  });});
  const leave=e=>{if(options.onMovie){e.preventDefault();if(!state.recording&&!state.busy){engine.stopPreview();options.onMovie();}else setStatus('Finish recording or export before leaving.');return;}if(state.recording||state.busy){e.preventDefault();setStatus('Finish recording or export before leaving.');}else if(state.hasAudio&&!confirm('Leave Voice Studio? Export or send any unsaved audio first.'))e.preventDefault();};
  $('vs-movie-link').addEventListener('click',leave);
  const onHidden=()=>{if(document.hidden){engine.stopPreview();if(state.recording&&!state.busy)void finishRecording();else if(engine.starting){engine.cancelRecording();setStatus('Microphone request cancelled.');}}};
  const destroy=()=>{if(!alive)return;alive=false;document.removeEventListener('visibilitychange',onHidden);globalThis.removeEventListener('pagehide',destroy);engine.dispose();};
  document.addEventListener('visibilitychange',onHidden);globalThis.addEventListener('pagehide',destroy);
  applyPreset('natural');update();if(options.savedClips)void operation(()=>refreshLibrary());return {destroy,applyPreset,suspend:()=>{if(state.recording||state.busy)return false;engine.stopPreview();return true;},canLeave:()=>!state.busy&&!state.recording&&(!state.hasAudio||confirm('Leave Voice Studio? Export or send any unsaved audio first.'))};
}
function blobToBase64(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(reader.error);reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(blob);});}
export async function exportClip(blob,name,share){
  const p=globalThis.Capacitor?.Plugins;
  if(p?.Filesystem&&p?.Share){
    const safe=(name.replace(/[^\w .-]/g,'_').replace(/^\.+/, '')||'voice.wav').slice(0,100);
    const path=Date.now()+'-'+safe;
    const data=await callBounded('Prepare audio export',()=>blobToBase64(blob),12000);
    const saved=await callBounded('Save audio',()=>p.Filesystem.writeFile({path,data,directory:'CACHE'}),20000);
    await callBounded('Share audio',()=>p.Share.share({title:'ASRM Voice Studio clip',files:[saved.uri],dialogTitle:'Save or share WAV'}),120000);
    return;
  }
  if(share&&globalThis.File&&navigator.canShare&&navigator.share){
    const file=new File([blob],name,{type:'audio/wav'});
    if(navigator.canShare({files:[file]})){await callBounded('Share audio',()=>navigator.share({files:[file],title:name}),120000);return;}
  }
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
}
export function registerTheWordCommandListener(onOpen){
  const handler=e=>{const a=e?.detail?.action||e?.detail;if(a==='OPEN_VOICE_STUDIO'||a==='voice-studio')onOpen?.(e.detail);};
  globalThis.addEventListener('theword:command',handler);return ()=>globalThis.removeEventListener('theword:command',handler);
}
