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
async function request(path,data){const r=await fetch(apiBase+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),credentials:'omit',cache:'no-store'});const j=await r.json().catch(()=>({}));if(!r.ok&&r.status!==202)throw Error(j.error||'Connection unavailable');return j;}
function clearPending(){pending=null;code.hidden=true;open.hidden=true;open.removeAttribute('href');poll.hidden=true;}
function disconnected(){session=null;accountButton.textContent='ASRM account';clearPending();start.hidden=false;logout.hidden=true;offline.textContent='Continue offline';desc.textContent='Connect '+names[app]+' to your ASRM account, or continue offline.';}
start.onclick=async()=>{if(busy)return;setBusy(true);clearPending();say('Preparing secure connection…');try{const j=await request('start',{app});const url=new URL(j.verificationUrl);if(url.origin!=='https://asrmglobal.com'||url.pathname!='/asrm-auth/device/connect'||! /^[a-f0-9]{32}$/.test(j.code)||! /^[a-f0-9]{64}$/.test(j.secret)||url.searchParams.get('code')!==j.code)throw Error('Invalid connection response');pending={code:j.code,secret:j.secret};code.textContent='Confirmation code: '+j.code.slice(-6).toUpperCase();code.hidden=false;open.href=url.href;open.hidden=false;poll.hidden=false;say('Open the secure ASRM page in your browser. Sign in or create an account, then approve the matching code. Return here and check the connection.');}catch(e){say(e.message+' — you can continue offline.');}finally{setBusy(false);}};
open.onclick=e=>{const plugin=globalThis.Capacitor?.Plugins?.Browser;if(plugin&&typeof plugin.open==='function'){e.preventDefault();plugin.open({url:open.href}).catch(()=>say('Use your browser to open the secure sign-in link.'));}};
poll.onclick=async()=>{if(busy||!pending)return;setBusy(true);say('Checking approval…');try{const j=await request('poll',pending);if(j.status==='pending'){say('Not approved yet. Complete the sign-in in your browser, then try again.');return;}if(j.status!=='connected'||typeof j.account!=='string'||! /^[a-f0-9]{64}$/.test(j.token))throw Error('Invalid connection response');const verified=await request('me',{token:j.token});if(verified.account!==j.account)throw Error('Account verification failed');session={account:j.account,token:j.token,expiresAt:Date.now()+j.expiresIn*1000};clearPending();accountButton.textContent='ASRM: '+j.account;show();say('Connected securely for this app session.');}catch(e){say(e.message+'. Start a new connection if it expired.');}finally{setBusy(false);}};
logout.onclick=async()=>{if(busy||!session)return;setBusy(true);try{await request('logout',{token:session.token});disconnected();say('Disconnected. Your local app data is unchanged.');}catch(e){disconnected();say('Local session cleared. Server session will expire automatically.');}finally{setBusy(false);}};
offline.onclick=()=>{clearPending();close();};
dialog.addEventListener('cancel',()=>clearPending());
accountButton.onclick=()=>{if(session&&Date.now()>=session.expiresAt)disconnected();show();};
show();
})();
