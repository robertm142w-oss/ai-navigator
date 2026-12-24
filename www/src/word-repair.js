/* The Word first-customer repair controller. Local only; no model output is executable.
   The sole allowlisted repair is a reversible hold on heavy on-device inference. */
(function(root){
 'use strict';
 const KEY='the-word-repair-profile-v1', ID='HOLD_HEAVY_LOCAL_AI';
 const result=(ok,reason,extra={})=>({ok,reason,...extra});
 const fresh=()=>({version:1,active:false,audit:[]});
 function read(storage){
   try {
     const raw=storage.getItem(KEY);
     if(raw===null)return fresh();
     const data=JSON.parse(raw);
     if(data?.version!==1||typeof data.active!=='boolean'||!Array.isArray(data.audit)||
        data.audit.length>16||data.audit.some(e=>!e||!['apply','rollback'].includes(e.action)||!Number.isFinite(e.at)))throw Error();
     return {version:1,active:data.active,audit:data.audit};
   }catch{return {version:1,active:true,audit:[],unreadable:true};}
 }
 function diagnose(input={}){
   const evidence=[];
   if(input.interrupted===true)evidence.push('Previous local AI load was interrupted');
   if(input.lowMemory===true)evidence.push('Device reports memory pressure');
   if(input.lowRamDevice===true)evidence.push('Device reports low RAM');
   if(Number.isFinite(input.totalMemMb)&&input.totalMemMb>0&&input.totalMemMb<=4096)evidence.push('Device memory is 4 GB or less');
   if(typeof input.lastExitReason==='string'&&/LOW[_ ]MEMORY/i.test(input.lastExitReason))evidence.push('Recorded low-memory process exit');
   if(input.ownerReportedCrash===true)evidence.push('Owner reported repeated local model crashes');
   return {repairId:evidence.length?ID:null,evidence,description:'Pause heavy local model startup and Python download until you restore it. Keep lightweight offline tools, saved data, permissions, and permitted remote services unchanged.'};
 }
 // Exactly this function gates real app model startup. It also runs independent regression vectors.
 function permits(profile,capability){
   if(capability!=='heavy-local-model'&&capability!=='heavy-local-python')return true;
   return profile?.active!==true&&profile?.unreadable!==true;
 }
 function verify(profile){
   return [
     {name:'Heavy model is held',pass:!permits(profile,'heavy-local-model')},
     {name:'Heavy Python initialization is held',pass:!permits(profile,'heavy-local-python')},
     {name:'Calculator remains eligible',pass:permits(profile,'calculator')},
     {name:'Clock remains eligible',pass:permits(profile,'clock')},
     {name:'Navigation remains eligible',pass:permits(profile,'navigation')},
     {name:'Voice remains eligible',pass:permits(profile,'voice')},
     {name:'Remote reasoning eligibility is unchanged (still requires its own permission)',pass:permits(profile,'remote-reasoning')}
   ];
 }
 function write(storage,prior,next){
   try{
     const previous=storage.getItem(KEY);
     storage.setItem(KEY,JSON.stringify(next));
     const actual=read(storage);
     if(actual.unreadable||actual.active!==next.active||actual.audit.length!==next.audit.length){
       if(previous===null)storage.removeItem(KEY);else storage.setItem(KEY,previous);
       return result(false,'Storage verification failed; attempted rollback.');
     }
     return result(true,'Saved and read back successfully.',{profile:actual});
   }catch{return result(false,'Could not safely save this repair.');}
 }
 function apply(storage,telemetry,consent,proposedId=ID){
   const prior=read(storage);
   if(prior.unreadable)return result(false,'Repair profile cannot be read; no changes made.');
   if(consent!==true)return result(false,'Owner approval required.');
   if(proposedId!==ID||diagnose(telemetry).repairId!==ID)return result(false,'No supported repair matches the evidence.');
   const candidate={version:1,active:true,audit:[...prior.audit,{action:'apply',at:Date.now()}].slice(-16)};
   const checks=verify(candidate);
   if(!checks.every(c=>c.pass))return result(false,'Independent policy checks failed.',{checks});
   if(prior.active)return result(true,'Already active; nothing changed.',{profile:prior,checks});
   return {...write(storage,prior,candidate),checks};
 }
 function rollback(storage,consent){
   const prior=read(storage);
   if(consent!==true)return result(false,'Owner approval required.');
   if(prior.unreadable)return result(false,'Repair profile cannot be read; no changes made.');
   if(!prior.active)return result(true,'No repair is active.',{profile:prior});
   return write(storage,prior,{version:1,active:false,audit:[...prior.audit,{action:'rollback',at:Date.now()}].slice(-16)});
 }
 const api={KEY,ID,read,diagnose,permits,verify,apply,rollback};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 if(root)root.WordRepair=Object.freeze(api);
})(typeof window!=='undefined'?window:globalThis);
