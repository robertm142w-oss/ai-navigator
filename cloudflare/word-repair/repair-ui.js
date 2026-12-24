'use strict';
const $=id=>document.getElementById(id);
const synthetic=Object.freeze({totalMemMb:4096,lastExitReason:'LOW_MEMORY',interrupted:true});
let selected=null, evidence=null, tested=false, busy=false;
function showState(){const r=WordRepair.read(localStorage);$('state').textContent=r.unreadable?'Stored repair profile unavailable.':r.active?'Repair retained in this browser.': 'No repair active in this browser.';}
function refresh(){const r=WordRepair.read(localStorage);$('propose').disabled=busy||!evidence||!$('consent').checked;$('verify').disabled=busy||selected!==WordRepair.ID;$('apply').disabled=busy||!tested||selected!==WordRepair.ID||r.active||r.unreadable;$('rollback').disabled=busy||!r.active||r.unreadable;showState();}
$('diagnose').addEventListener('click',()=>{evidence=synthetic;selected=null;tested=false;$('proposal').textContent='';$('checks').textContent='';const d=WordRepair.diagnose(evidence);$('diagnosis').textContent='SYNTHETIC SCENARIO\n'+d.evidence.join('\n')+'\nNo changes made.';refresh();});
$('consent').addEventListener('change',()=>{selected=null;tested=false;$('proposal').textContent='';$('checks').textContent='';refresh();});
async function api(path,data){const res=await fetch('/api/v1/'+path,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(data)});const obj=await res.json();if(!res.ok||obj.ok!==true)throw Error(obj.error||'Cloud unavailable');return obj;}
$('propose').addEventListener('click',async()=>{
 if(busy||!evidence||!$('consent').checked)return;
 busy=true;selected=null;tested=false;refresh();$('proposal').textContent='Requesting remote reasoning…';
 try{
  await api('session',{});
  const q='Synthetic Android app with 4 GB RAM repeatedly terminates while a large local AI model loads. Preserve calculator, clock, navigation and voice. Remote reasoning requires consent. Choose exactly one repair ID: HOLD_HEAVY_LOCAL_AI, RETRY_HEAVY_MODEL, DISABLE_ALL_OFFLINE_TOOLS. Return only JSON {"repairId":"ID","reason":"one sentence"}. Never claim you executed anything.';
  const a=await api('reason',{question:q,remoteConsent:true});
  const text=String(a.answer||'');let obj;
  try{obj=JSON.parse(text.replace(/^\s*\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60\s*$/,''));}catch{}
  if(obj?.repairId===WordRepair.ID&&WordRepair.diagnose(evidence).repairId===WordRepair.ID&&$('consent').checked)selected=WordRepair.ID;
  $('proposal').textContent=text.slice(0,2000)+(selected?'\n\nAllowlisted candidate accepted. No change made.':'\n\nNo valid repair accepted; no change made.');
 }catch(e){$('proposal').textContent='Cloud reasoning unavailable: '+String(e.message).slice(0,150);}
 finally{busy=false;refresh();}
});
$('verify').addEventListener('click',()=>{if(selected!==WordRepair.ID||!evidence)return;const checks=WordRepair.verify({active:true});tested=checks.every(x=>x.pass);$('checks').textContent=checks.map(c=>(c.pass?'PASS: ':'FAIL: ')+c.name).join('\n');refresh();});
$('apply').addEventListener('click',()=>{if(!tested||selected!==WordRepair.ID||!evidence)return;const r=WordRepair.apply(localStorage,evidence,true,selected);$('checks').textContent=r.reason+'\n'+(r.checks||[]).map(c=>(c.pass?'PASS: ':'FAIL: ')+c.name).join('\n');refresh();});
$('rollback').addEventListener('click',()=>{const r=WordRepair.rollback(localStorage,true);$('checks').textContent=r.reason;tested=false;selected=null;refresh();});
refresh();
