/* The Word: local fault containment. No telemetry, credentials, or command text logged. */
(function(root){
  'use strict';
  const FALLBACK='Not wired in this build yet';
  const SUPPORTED_COMMANDS=Object.freeze({
    'open camera': ['WordDevice','openCamera'],
    'open the camera': ['WordDevice','openCamera'],
    'flashlight': ['WordDevice','setTorch'],
    'calendar draft': ['WordDevice','draftCalendarEvent'],
    'prism calculate': ['PrismMath','calculate'],
    'voice listen': ['WordVoice','listen'],
    'voice speak': ['WordVoice','speak'],
    'voice stop': ['WordVoice','stop'],
    'share reply': ['WordShare','open']
  });
  const ROUTES=Object.freeze({
    'animation maker':'animation','movie maker':'tools/movie-maker.html','video editor':'tools/movie-maker.html',
    'mouth renderer':'render/index.html','mouth animation':'render/index.html','voice renderer':'render/index.html',
    'voice studio':'tools/voice-studio/index.html','voice changer':'tools/voice-studio/index.html','audio editor':'tools/voice-studio/index.html',
    'calculator':'tools/calculator.html','prism':'tools/prism.html','prism visualizer':'tools/prism.html','openui':'tools/openui/index.html','dynamic interface':'tools/openui/index.html', 'toy universe':'tools/prism-lab/index.html','prism research lab':'tools/prism-lab/index.html','orb trials':'orb-game.html','spatial tools':'spatial-demo.html'
  });
  const known=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
  let toastTimer,toast,installed=false;
  function notice(message=FALLBACK){
    try{
      const doc=root.document;if(!doc?.body)return;
      if(!toast||!toast.isConnected){
        toast=doc.createElement('div');toast.id='word-safety-toast';
        toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');
        toast.style.cssText='position:fixed;bottom:calc(env(safe-area-inset-bottom, 0px) + 18px);left:50%;transform:translateX(-50%);max-width:90vw;width:max-content;z-index:2147483647;padding:12px 16px;border-radius:12px;background:#172b3a;color:#fff;box-shadow:0 2px 12px #0008;font:14px system-ui;pointer-events:none';
        doc.body.append(toast);
      }
      toast.textContent=message;toast.hidden=false;clearTimeout(toastTimer);
      toastTimer=setTimeout(()=>{toast.hidden=true;},4500);
    }catch{/* Never let error reporting trigger another exception. */}
  }
  function report(error){
    try{root.console?.warn?.('[The Word] Recovered unexpected application error',error instanceof Error?error.name:'Error');}catch{}
    notice();
  }
  function install(){
    if(installed||typeof root.addEventListener!=='function')return;
    installed=true;
    root.addEventListener('error',e=>{if(e?.error||e?.message){report(e.error);e.preventDefault?.();}});
    root.addEventListener('unhandledrejection',e=>{report(e?.reason);e?.preventDefault?.();});
  }
  function call(label,fn,ms=15000,options={}){
    return new Promise((resolve,reject)=>{
      let done=false;
      const timer=setTimeout(()=>{
        if(done)return;done=true;
        const e=new Error(label+' timed out. You can continue using The Word.');e.code='WORD_TIMEOUT';
        try{Promise.resolve(options.onTimeout?.()).catch(()=>{});}catch{}
        reject(e);
      },ms);
      Promise.resolve().then(()=>{if(typeof fn!=='function')throw Error(FALLBACK);return fn();}).then(value=>{
        if(done){try{options.onLateResolve?.(value);}catch{}return;}
        done=true;clearTimeout(timer);resolve(value);
      },error=>{if(done)return;done=true;clearTimeout(timer);reject(error);});
    });
  }
  function supports(key,plugins=root.Capacitor?.Plugins){
    if(!known(SUPPORTED_COMMANDS,key))return false;
    const [plugin,method]=SUPPORTED_COMMANDS[key];return typeof plugins?.[plugin]?.[method]==='function';
  }
  function route(name){return known(ROUTES,name)?ROUTES[name]:null;}
  function isUnwiredLaunch(name){
    const m=/^(?:please )?(?:open|launch) (?:the |my )?(.+)$/i.exec(String(name).trim().replace(/[.!?]+$/,''));
    if(!m)return false;
    return !route(m[1].toLowerCase())&&!/^(?:camera|flashlight|flash light|torch|settings|owner controls|permissions|queue|task queue|tasks|navigation)$/i.test(m[1]);
  }
  const api={FALLBACK,SUPPORTED_COMMANDS,ROUTES,notice,report,install,call,supports,route,isUnwiredLaunch};
  root.WordSafety=api;install();
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
