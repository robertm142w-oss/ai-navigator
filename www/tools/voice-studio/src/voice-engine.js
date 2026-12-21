import {callBounded} from '../../unified/media-safety.js';
/* Raphael's offline voice engine, with bounded inputs and lifecycle guards for Android. */
export const VOICE_PRESETS = {
  natural: {label:'Natural',pitchSemitones:0,speed:1,robot:false,warmth:0},
  higher: {label:'Higher-Pitched',pitchSemitones:5,speed:1,robot:false,warmth:1},
  deeper: {label:'Deeper',pitchSemitones:-5,speed:1,robot:false,warmth:-1},
  childlike: {label:'Childlike',pitchSemitones:7,speed:1.06,robot:false,warmth:2},
  robotic: {label:'Robotic',pitchSemitones:-1,speed:.98,robot:true,warmth:0}
};
export const MAX_SECONDS=60, MAX_BYTES=12*1024*1024;
export function playbackRate(settings={}) {
  const pitch=Number(settings.pitchSemitones??0),speed=Number(settings.speed??1);
  if(!Number.isFinite(pitch)||!Number.isFinite(speed))throw Error('Invalid effect settings.');
  return Math.max(.5,Math.min(2,Math.max(.5,Math.min(1.8,speed))*Math.pow(2,Math.max(-12,Math.min(12,pitch))/12)));
}
export class VoiceEngine {
  constructor(options={}) {
    this.sharedCtx=options.audioContext||null;this.getSharedContext=options.getAudioContext;this.ctx=null;this.sourceBuffer=null;
    this.activeSource=null;this.mediaRecorder=null;this.mediaStream=null;this.recordedChunks=[];
    this.recordedBytes=0;this.generation=0;this.starting=false;this.disposed=false;this.timer=null;
  }
  getContext(){
    if(this.disposed)throw Error('Voice Studio closed.');
    if(this.getSharedContext)this.sharedCtx=this.getSharedContext();
    if(this.sharedCtx&&this.sharedCtx.state!=='closed')return this.sharedCtx;
    if(!this.ctx||this.ctx.state==='closed'){
      const AC=globalThis.AudioContext||globalThis.webkitAudioContext;
      if(!AC)throw Error('Web Audio is unavailable on this device.');
      this.ctx=new AC({sampleRate:24000});
    }
    return this.ctx;
  }
  async startRecording({onLimit,onError}={}){
    if(this.starting||this.mediaRecorder)throw Error('Recording already active.');
    if(!globalThis.navigator?.mediaDevices?.getUserMedia||!globalThis.MediaRecorder)throw Error('Microphone recording unavailable.');
    this.stopPreview();this.starting=true;const gen=++this.generation;
    this.recordedChunks=[];this.recordedBytes=0;
    let stream;
    try{
      stream=await callBounded('Microphone permission',()=>navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,channelCount:1}}),30000,{onLateResolve:late=>late?.getTracks().forEach(t=>t.stop())});
      if(gen!==this.generation||this.disposed)throw Error('Recording cancelled.');
      this.mediaStream=stream;
      const mime=MediaRecorder.isTypeSupported?.('audio/webm;codecs=opus')?'audio/webm;codecs=opus':'';
      const recorder=new MediaRecorder(stream,mime?{mimeType:mime,audioBitsPerSecond:64000}:{audioBitsPerSecond:64000});
      this.mediaRecorder=recorder;
      recorder.ondataavailable=e=>{
        if(!e.data?.size||gen!==this.generation)return;
        if(this.recordedBytes+e.data.size>MAX_BYTES){onLimit?.();return;}
        this.recordedBytes+=e.data.size;this.recordedChunks.push(e.data);
      };
      recorder.onerror=e=>{if(gen===this.generation){this.cancelRecording();onError?.(e.error?.message||'Recorder failed.');}};
      recorder.start(250);
      this.timer=setTimeout(()=>onLimit?.(),MAX_SECONDS*1000);
    }catch(error){stream?.getTracks().forEach(t=>t.stop());this._stopStream();this.mediaRecorder=null;throw error;}
    finally{this.starting=false;}
  }
  async stopRecording(){
    const recorder=this.mediaRecorder;
    if(!recorder||recorder.state==='inactive'){this.cancelRecording();return null;}
    const gen=this.generation;clearTimeout(this.timer);
    return new Promise((resolve,reject)=>{
      let finished=false;
      const finish=(error,value)=>{if(finished)return;finished=true;clearTimeout(watchdog);this._stopStream();if(this.mediaRecorder===recorder)this.mediaRecorder=null;if(error)reject(error);else resolve(value);};
      const watchdog=setTimeout(()=>finish(Error('Recorder stop timed out.')),8000);
      recorder.onerror=e=>finish(Error(e.error?.message||'Recorder failed.'));
      recorder.onstop=async()=>{
        this._stopStream();const chunks=this.recordedChunks;this.recordedChunks=[];this.recordedBytes=0;
        if(gen!==this.generation||this.disposed){finish(Error('Recording cancelled.'));return;}
        if(!chunks.length){finish(Error('Recording is empty.'));return;}
        try{const buffer=await this.decodeBlob(new Blob(chunks,{type:recorder.mimeType||'audio/webm'}),gen);finish(null,buffer);}catch(e){finish(e);}
      };
      try{recorder.stop();}catch(e){finish(e);}
    });
  }
  _stopStream(){this.mediaStream?.getTracks().forEach(t=>t.stop());this.mediaStream=null;}
  cancelRecording(){
    ++this.generation;clearTimeout(this.timer);
    const r=this.mediaRecorder;this.mediaRecorder=null;
    if(r){r.ondataavailable=null;r.onstop=null;r.onerror=null;try{if(r.state!=='inactive')r.stop();}catch{}}
    this._stopStream();this.recordedChunks=[];this.recordedBytes=0;
  }
  async decodeBlob(blob,gen=++this.generation){
    if(!blob?.size||blob.size>MAX_BYTES)throw Error('Choose an audio file smaller than 12 MB.');
    const ctx=this.getContext();const decoded=await callBounded('Decode audio',async()=>ctx.decodeAudioData(await blob.arrayBuffer()),20000);
    if(gen!==this.generation||this.disposed)throw Error('Audio import cancelled.');
    if(!decoded.length||decoded.duration>MAX_SECONDS+1)throw Error('Choose a clip up to 60 seconds.');
    const mono=this._toMono(decoded,ctx);this.stopPreview();this.sourceBuffer=mono;return mono;
  }
  _toMono(buffer,ctx){
    if(buffer.numberOfChannels===1)return buffer;
    const mono=ctx.createBuffer(1,buffer.length,buffer.sampleRate),out=mono.getChannelData(0);
    for(let c=0;c<buffer.numberOfChannels;c++){
      const data=buffer.getChannelData(c);for(let i=0;i<data.length;i++)out[i]+=data[i]/buffer.numberOfChannels;
    }
    return mono;
  }
  _buildGraph(ctx,buffer,settings){
    const source=ctx.createBufferSource();source.buffer=buffer;
    const rate=playbackRate(settings);source.playbackRate.value=rate;
    let current=source,osc=null;
    if(settings.warmth){
      const filter=ctx.createBiquadFilter();filter.type=settings.warmth>0?'highshelf':'lowshelf';
      filter.frequency.value=settings.warmth>0?2800:320;filter.gain.value=settings.warmth*3;
      current.connect(filter);current=filter;
    }
    if(settings.robot){
      osc=ctx.createOscillator();osc.type='sawtooth';osc.frequency.value=55;
      const mod=ctx.createGain(),carrier=ctx.createGain();mod.gain.value=0;carrier.gain.value=.8;
      osc.connect(carrier);carrier.connect(mod.gain);current.connect(mod);current=mod;osc.start(0);
    }
    const master=ctx.createGain();master.gain.value=.92;current.connect(master);master.connect(ctx.destination);
    return {source,osc,playbackRate:rate};
  }
  async preview(settings,onEnded){
    this.stopPreview();if(!this.sourceBuffer)throw Error('No audio loaded.');
    const ctx=this.getContext(),gen=this.generation;
    if(ctx.state==='suspended')await callBounded('Resume audio',()=>ctx.resume(),8000);
    if(gen!==this.generation||this.disposed)return;
    const graph=this._buildGraph(ctx,this.sourceBuffer,settings);this.activeSource=graph;
    graph.source.onended=()=>{
      try{graph.osc?.stop();}catch{}
      if(this.activeSource===graph){this.activeSource=null;onEnded?.();}
    };
    graph.source.start(0);
  }
  stopPreview(){
    const graph=this.activeSource;this.activeSource=null;if(!graph)return;
    try{graph.source.onended=null;graph.source.stop();}catch{}
    try{graph.osc?.stop();}catch{}
  }
  resetBuffer(){this.stopPreview();this.cancelRecording();this.sourceBuffer=null;}
  async exportWav(settings){
    if(!this.sourceBuffer)throw Error('No audio loaded.');
    const buffer=this.sourceBuffer,sampleRate=buffer.sampleRate,rate=playbackRate(settings);
    const Offline=globalThis.OfflineAudioContext||globalThis.webkitOfflineAudioContext;
    if(!Offline)throw Error('Offline rendering unavailable.');
    const offline=new Offline(1,Math.max(1,Math.ceil(buffer.length/rate)),sampleRate);
    const graph=this._buildGraph(offline,buffer,settings);graph.source.start(0);
    const rendered=await callBounded('Render audio',()=>offline.startRendering(),30000);
    return encodeWavMono16(rendered.getChannelData(0),sampleRate);
  }
  dispose(){if(this.disposed)return;this.resetBuffer();this.disposed=true;if(this.ctx&&this.ctx!==this.sharedCtx&&this.ctx.state!=='closed')this.ctx.close().catch(()=>{});}
}
export function encodeWavMono16(samples,sampleRate){
  if(!Number.isInteger(sampleRate)||sampleRate<=0)throw Error('Invalid sample rate.');
  const buffer=new ArrayBuffer(44+samples.length*2),view=new DataView(buffer);
  const string=(o,s)=>{for(let i=0;i<s.length;i++)view.setUint8(o+i,s.charCodeAt(i));};
  string(0,'RIFF');view.setUint32(4,36+samples.length*2,true);string(8,'WAVE');string(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);
  view.setUint32(28,sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);string(36,'data');view.setUint32(40,samples.length*2,true);
  for(let i=0;i<samples.length;i++){const s=Number.isFinite(samples[i])?Math.max(-1,Math.min(1,samples[i])):0;view.setInt16(44+i*2,s<0?s*32768:s*32767,true);}
  return new Blob([buffer],{type:'audio/wav'});
}
