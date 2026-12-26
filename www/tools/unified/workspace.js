import {callBounded} from './media-safety.js';
import {mountMovieWorkspace} from './movie-workspace.js';
import {mountVoiceStudio} from '../voice-studio/src/voice-studio.js';

const routes = {'tools/movie-maker.html':'movie','tools/voice-studio/index.html':'voice','tools/calculator.html':'calculator','tools/openui/index.html':'openui','animation':'animation'};
let context;
let openUIFrame=null,openUIReady=false,pendingUI=null;
function deliverUI(){if(openUIReady&&pendingUI&&openUIFrame?.contentWindow){openUIFrame.contentWindow.postMessage({type:'asrm:openui-render',source:pendingUI},'*');pendingUI=null;}}
window.addEventListener('message',event=>{if(openUIFrame&&event.source===openUIFrame.contentWindow&&event.data?.type==='asrm:openui-ready'){openUIReady=true;deliverUI();}});
const getAudioContext=()=>{
  if(!context||context.state==='closed'){
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)throw Error('Web Audio is unavailable.');
    context=new Audio();
  }
  return context;
};
const shell=document.createElement('section');
shell.id='word-unified-workspace';shell.hidden=true;
shell.setAttribute('aria-label','The Word workspace');
shell.innerHTML='<nav aria-label="Workspace"><button data-view="home">← The Word</button><button data-view="movie">Movie</button><button data-view="animation">Animation</button><button data-view="voice">Voice</button><button data-view="calculator">Calculator</button><button data-view="openui">OpenUI</button></nav><div class="workspace-scroll"></div>';
const style=document.createElement('style');
style.textContent='#word-unified-workspace[hidden]{display:none!important}#word-unified-workspace{position:fixed;inset:0;z-index:10000;background:var(--surface,#101722);color:var(--text,#eef2fb);display:flex;flex-direction:column;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);overflow:hidden}#word-unified-workspace nav{display:flex;flex:0 0 auto;gap:6px;overflow-x:auto;padding:8px;background:#151e2b}#word-unified-workspace nav button{min-width:max-content;min-height:44px;padding:8px 12px;border-radius:10px}#word-unified-workspace nav button[aria-current]{background:#276189;color:white}.workspace-scroll{flex:1;min-height:0;overflow:auto}.workspace-scroll>div[hidden]{display:none!important}';
document.head.append(style);document.body.append(shell);
const main=document.querySelector('main.app'), views=shell.querySelector('.workspace-scroll');
const panels={};let movie,voice,active='home',switching=false;
function panel(name){
  if(!panels[name]){const host=document.createElement('div');host.hidden=true;views.append(host);panels[name]=host;host.attachShadow({mode:'open'});}
  return panels[name];
}
function getMovie(){
  if(!movie){movie=mountMovieWorkspace(panel('movie').shadowRoot,{getAudioContext,onVoice:()=>open('voice')});if(!['movie','animation'].includes(active))movie.suspend();}
  return movie;
}
function getVoice(){
  if(!voice){
    const root=panel('voice').shadowRoot, style=document.createElement('link');style.rel='stylesheet';style.href='tools/voice-studio/src/voice-studio.css';
    const holder=document.createElement('div');root.append(style,holder);
    voice=mountVoiceStudio(holder,{savedClips:true,getAudioContext,onMovie:()=>open('movie'),onClip:async({blob,name})=>{if(!await getMovie().loadSoundtrack(blob,name))throw Error('Audio remains saved in Voice Studio; Movie Maker could not attach it.');}});
  }
  return voice;
}
function getCalculator(){
  const root=panel('calculator').shadowRoot;if(root.firstChild)return;
  root.innerHTML='<style>:host{display:block;padding:20px;color:#eef6ff;font:16px system-ui}form{display:grid;gap:12px}input,button{font:inherit;padding:14px;border:1px solid #51708e;border-radius:12px;background:#182c40;color:inherit}button{background:#006c83}output{display:block;padding:16px;overflow-wrap:anywhere}</style><h2>PRISM Calculator</h2><form><label for="expression">Expression</label><input id="expression" maxlength="256" value="1 km + 500 m" required autocomplete="off"><button>Calculate</button></form><output aria-live="polite">Enter an expression.</output>';
  let pending=false;
  root.querySelector('form').onsubmit=async e=>{
    e.preventDefault();if(pending)return;
    const out=root.querySelector('output'),input=root.querySelector('input'),button=root.querySelector('button'),p=window.Capacitor?.Plugins?.PrismMath;
    const expression=input.value.trim();
    if(typeof p?.calculate!=='function'){out.textContent='PRISM requires The Word Android APK.';return;}
    if(!expression||expression.length>256){out.textContent='Enter an expression of 1–256 characters.';return;}
    pending=true;input.disabled=button.disabled=true;let timedOut=false;
    out.textContent='Calculating…';
    const timer=setTimeout(()=>{timedOut=true;out.textContent='Calculation taking too long. Wait for it to settle before retrying.';},5000);
    try{const r=await p.calculate({expression});out.textContent=timedOut?'The calculation finished after the time limit. Retry when ready.':r.success?r.value+' '+r.unit+' ('+r.dimension+')':r.code+': '+r.message;}
    catch(error){out.textContent=timedOut?'The calculation finished after the time limit. Retry when ready.':error.message;}
    finally{clearTimeout(timer);pending=false;input.disabled=button.disabled=false;}
  };
}
function getOpenUI(){
  const root=panel('openui').shadowRoot;
  if(root.firstChild)return;
  const frame=document.createElement('iframe');
  frame.title='ASRM OpenUI tool';
  frame.setAttribute('sandbox','allow-scripts');
  frame.src='tools/openui/index.html';
  frame.style.cssText='display:block;border:0;width:100%;height:calc(100dvh - 70px);min-height:300px';
  openUIFrame=frame;openUIReady=false;root.append(frame);
}
function disposeOpenUI(){panels.openui?.shadowRoot.replaceChildren();openUIFrame=null;openUIReady=false;pendingUI=null;}
async function showGeneratedUI(source){
  try{const {validate,toOpenUI}=await import('../openui/contract.mjs');pendingUI=toOpenUI(validate(source));if(!await open('openui')||active!=='openui'){pendingUI=null;return false;}deliverUI();return true;}
  catch{pendingUI=null;return false;}
}
async function open(name){
  if(switching)return false;switching=true;
  try{return await openChecked(name);}
  catch(error){if(['movie','animation'].includes(active))try{movie?.resume();}catch{}window.WordSafety?.report(error);return false;}
  finally{switching=false;}
}
async function openChecked(name){
  const next=routes[name]||name;
  if(!['home','movie','animation','voice','calculator','openui'].includes(next)){window.WordSafety?.notice();return false;}
  if(active==='voice'&&next!=='voice'&&!voice.suspend())return true;
  if(['movie','animation'].includes(active)&&!['movie','animation'].includes(next)){if(!movie.canLeave()){return true;}movie.suspend();}
  if(next==='voice')getVoice();else if(['movie','animation'].includes(next))getMovie().resume();else if(next==='calculator')getCalculator();else if(next==='openui')getOpenUI();
  if(active==='openui'&&next!=='openui')disposeOpenUI();
  if(active==='home'&&next!=='home'){try{await callBounded('Stop microphone',()=>window.Capacitor?.Plugins?.WordVoice?.stop?.(),5000);}catch{} if(!history.state?.wordWorkspace)history.pushState({...history.state,wordWorkspace:true},'');}
  active=next;
  document.body.dataset.wordWorkspace=next==='home'?'closed':'open';
  window.dispatchEvent(new CustomEvent('theword:workspace',{detail:{active:next}}));
  if(next==='home'&&history.state?.wordWorkspace)history.back();
  shell.hidden=next==='home';if(main)main.inert=next!=='home';
  Object.entries(panels).forEach(([key,el])=>el.hidden=key!==(next==='animation'?'movie':next));
  shell.querySelectorAll('button[data-view]').forEach(b=>{if(b.dataset.view===next)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  if(next==='animation')movie.setAnimationMode();
  if(next!=='home')views.scrollTop=0;
  return true;
}
shell.addEventListener('click',e=>{const button=e.target.closest?.('button[data-view]');if(button)void open(button.dataset.view);});
document.querySelector('.word-tools')?.addEventListener('click',e=>{const link=e.target.closest('a');const path=link?.getAttribute('href');if(routes[path]){e.preventDefault();void open(path);}});
window.WordWorkspace={open,has:route=>Object.hasOwn(routes,route),getAudioContext,showGeneratedUI};
window.ASRMVoiceStudio={getAudioContext};
window.addEventListener('theword:command',e=>{const a=e.detail?.action;if(a==='OPEN_ANIMATION_MAKER')void open('animation');if(a==='CLOSE_ANIMATION_MAKER')void open('home');});
window.addEventListener('popstate',()=>{if(active!=='home'){void open('home').then(()=>{if(active!=='home'&&!history.state?.wordWorkspace)history.pushState({...history.state,wordWorkspace:true},'');});}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&active!=='home'){e.stopImmediatePropagation();void open('home');}},true);
