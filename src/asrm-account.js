/* Shared ASRM native account screen. Credentials stay on the real ASRM site. */
(()=>{
'use strict';
const boot=document.currentScript;
const app=boot?.dataset.app;
const names={'the-word':'The Word','the-next-word':'The Next Word','asrm-global':'ASRM Global'};
if(!Object.hasOwn(names,app)||document.getElementById('asrm-account-dialog'))return;
const apiBase='https://asrmglobal.com/asrm-auth/device/';
let pending=null,session=null,busy=false;
const add=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
const css=add('style');css.textContent=`
#asrm-account-dialog{box-sizing:border-box;width:min(92vw,420px);max-height:88dvh;overflow:auto;padding:24px!important;border:1px solid #53697d;border-radius:22px;background:#151f2d!important;color:#f1f6fd!important;font:16px/1.55 system-ui;text-align:left;position:fixed;inset:0;margin:auto;z-index:2147483646}
#asrm-account-dialog::backdrop{background:#070b14df;backdrop-filter:blur(8px)}
#asrm-account-dialog h2{font-size:26px;color:inherit;margin:0 0 8px}
#asrm-account-dialog p{margin:10px 0;overflow-wrap:anywhere}
#asrm-account-dialog button,#asrm-account-dialog a{display:block;width:100%;box-sizing:border-box;margin-top:10px;padding:13px;border:1px solid #50677c;border-radius:12px;background:#23344a;color:#fff;font:650 15px system-ui;text-align:center;text-decoration:none;cursor:pointer}
#asrm-account-dialog .asrm-primary{background:#a2e5ff;color:#102638;border-color:#a2e5ff}
#asrm-account-dialog [hidden]{display:none!important}
#asrm-account-dialog button:disabled{opacity:.5;cursor:wait}
#asrm-account-status{color:#bdcce1;min-height:2em}
#asrm-account-button{min-height:38px;font:600 13px system-ui;padding:8px 12px;border-radius:999px;white-space:nowrap}
#asrm-account-launcher{position:fixed;top:max(14px,env(safe-area-inset-top));right:12px;z-index:10}
`;
document.head.append(css);
const dialog=add('dialog');dialog.id='asrm-account-dialog';dialog.setAttribute('aria-labelledby','asrm-account-heading');
const h=add('h2','ASRM account');h.id='asrm-account-heading';
const desc=add('p','Sign in to connect '+names[app]+' to your ASRM account. Local features remain available without an internet connection.');
const start=add('button','Sign in / Create account','asrm-primary');start.type='button';
const code=add('p');code.hidden=true;
const open=add('a','Open secure sign-in');open.target='_blank';open.rel='noopener noreferrer';open.hidden=true;
const poll=add('button','Check connection');poll.type='button';poll.hidden=true;
const offline=add('button','Continue offline');offline.type='button';
const logout=add('button','Disconnect this app');logout.type='button';logout.hidden=true;
const status=add('p');status.id='asrm-account-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
dialog.append(h,desc,start,code,open,poll,offline,logout,status);document.body.append(dialog);
const accountButton=add('button','ASRM account');accountButton.id='asrm-account-button';accountButton.type='button';
const host=document.querySelector('.topbar-actions')||document.querySelector('#owner-settings');
if(host)host.append(accountButton);else{const wrap=add('div');wrap.id='asrm-account-launcher';wrap.append(accountButton);document.body.append(wrap);}
function say(s){status.textContent=s;}
function show(){if(session){desc.textContent='Connected as '+session.account+'. Your browser account is separate from private local data.';start.hidden=true;logout.hidden=false;offline.textContent='Close';}else{desc.textContent='Sign in to connect '+names[app]+' to your ASRM account. Local features remain available without an internet connection.';start.hidden=false;logout.hidden=true;offline.textContent='Continue offline';}if(!dialog.open){if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');}}
function close(){if(dialog.close)dialog.close();else dialog.removeAttribute('open');}
function setBusy(v){busy=v;start.disabled=v;poll.disabled=v;logout.disabled=v;}
let active, waiting=false;
function reset(){
 pending=null;waiting=false;code.hidden=open.hidden=poll.hidden=true;
 open.removeAttribute('href');start.textContent='Sign in / Create account';
}
function leave(){
 const previous=active;active=null;previous?.abort();setBusy(false);
 reset();say('');close();
}
async function run(fn){
 if(busy)return;
 const ctrl=new AbortController();active=ctrl;setBusy(true);
 const timeout=setTimeout(()=>ctrl.abort(),15000);
 async function request(path,data){
  const r=await fetch(apiBase+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),credentials:'omit',cache:'no-store',signal:ctrl.signal});
  const j=await r.json();
  if(active!==ctrl||ctrl.signal.aborted)throw Error('Cancelled');
  if(!r.ok)throw Error(j.error||'Connection unavailable');
  return j;
 }
 try{await fn(request)}
 catch(e){if(active===ctrl)say((ctrl.signal.aborted?'Connection timed out.':e.message)+' Retry or continue offline.')}
 finally{clearTimeout(timeout);if(active===ctrl){active=null;setBusy(false)}}
}
start.onclick=()=>run(async request=>{
 reset();say('Preparing secure connection…');
 const j=await request('start',{app});
 const url=new URL(j.verificationUrl);
 if(url.origin!=='https://asrmglobal.com'||url.pathname!=='/asrm-auth/device/connect'||!/^[a-f0-9]{32}$/.test(j.code)||!/^[a-f0-9]{64}$/.test(j.secret)||url.searchParams.get('code')!==j.code)throw Error('Invalid connection response');
 pending={code:j.code,secret:j.secret};
 code.textContent='Confirmation code: '+j.code.slice(-6).toUpperCase();
 start.textContent='Get a new code';code.hidden=open.hidden=poll.hidden=false;
 open.href=url.href;
 say('Only approve your matching code. After approval, return to The Word using Android Back or Recent apps.');
});
function check(){
 if(!pending||!dialog.open||busy)return;
 waiting=false;
 run(async request=>{
  say('Checking approval…');
  const j=await request('poll',pending);
  if(j.status==='pending'){say('Waiting for browser approval. Check again after confirming your code.');return}
  if(j.status!=='connected'||typeof j.account!=='string'||!/^[a-f0-9]{64}$/.test(j.token))throw Error('Request a new code.');
  const verified=await request('me',{token:j.token});
  if(verified.account!==j.account)throw Error('Account verification failed');
  session={account:j.account,token:j.token,expiresAt:Date.now()+j.expiresIn*1000};
  reset();accountButton.textContent='ASRM: '+j.account;show();say('Connected. Close to return to The Word.');
 });
}
open.onclick=e=>{
 if(!pending||busy){e.preventDefault();return}
 waiting=true;say('After matching, return here. Tap Check connection if necessary.');
};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&waiting)check()});
window.addEventListener('pageshow',()=>{if(waiting)check()});
poll.onclick=check;
function disconnect(){session=null;reset();accountButton.textContent='ASRM account'}
logout.onclick=()=>{
 if(busy||!session)return;
 const token=session.token;disconnect();show();say('Disconnected locally. Ending server session…');
 run(async request=>{await request('logout',{token});say('Disconnected. Local files are unchanged.')});
};
offline.onclick=leave;
dialog.addEventListener('cancel',e=>{e.preventDefault();leave()});
accountButton.onclick=()=>{if(session&&Date.now()>=session.expiresAt)disconnect();show()};
})();
