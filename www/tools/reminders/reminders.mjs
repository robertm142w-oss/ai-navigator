import {setTimeout as later,clearTimeout as cancel} from './unlimited-timeout.mjs';
import NonError from './non-error.mjs';
const key='asrm.reminders.v1',day=86400000;
export function advance(items,now){
 return items.map(r=>{
  if(r.done||r.due>now)return r;
  const interval=r.days*day;
  return interval?{...r,due:r.due+(1+Math.floor((now-r.due)/interval))*interval}:{...r,done:true};
 });
}
export function mount(){
 const el=id=>document.getElementById('rem-'+id);
 const native=window.Capacitor?.isNativePlatform?.()===true;
 const api=native?window.Capacitor.Plugins.WordReminders:null;
 let timer,rows=[],busy=false;
 const status=msg=>{el('status').textContent=msg;};
 async function refresh(action='list',data={}){
  if(busy)return;
  busy=true;el('add').disabled=true;
  try{
   await NonError.try(async()=>{
    let enabled=true;
    if(native){
     const result=await api[action](data);
     rows=result.items;enabled=result.enabled;
    }else{
     let saved=JSON.parse(localStorage.getItem(key)||'[]');
     if(action==='add'){
      if(saved.length>=100)throw Error('Full');
      saved.push({...data,id:crypto.randomUUID()});
     }
     if(action==='remove')saved=saved.filter(r=>r.id!==data.id);
     const due=saved.filter(r=>!r.done&&r.due<=Date.now());
     rows=advance(saved,Date.now());
     if(saved.length||action!=='list')localStorage.setItem(key,JSON.stringify(rows));
     if(due.length){el('notice').textContent='Due: '+due.map(r=>r.label).join(', ');el('notice').hidden=false;}
    }
    rows.sort((a,b)=>Number(!!a.done)-Number(!!b.done)||a.due-b.due);
    el('items').replaceChildren();
    for(const r of rows){
     const li=document.createElement('li'),btn=document.createElement('button');
     li.textContent=r.label+' · '+(r.done?'Delivered':new Date(r.due).toLocaleString())+(r.days?' · every '+r.days+' days':'')+' ';
     btn.type='button';btn.textContent=r.done?'Dismiss':'Cancel';btn.onclick=()=>refresh('remove',{id:r.id});
     li.append(btn);el('items').append(li);
    }
    cancel(timer);
    const next=rows.find(r=>!r.done&&r.due>Date.now());
    if(next)timer=later(()=>refresh(),Math.max(0,next.due-Date.now()+50));
    if(action==='add')el('form').reset();
    status(!enabled?'Enable Android notifications to receive alerts.':action==='add'?'Reminder saved.':action==='remove'?'Removed.':rows.length?'':'No reminders yet.');
   });
  }catch(error){
   status(native?'Could not confirm the change. Check notification permission and reopen reminders.':'Could not update reminders. Check local storage.');
   window.WordSafety?.report?.(new Error('Reminder update failed'));
  }finally{busy=false;el('add').disabled=false;}
 }
 el('mode').textContent=native?'Android notifications may arrive late. Repeats use fixed 24-hour days.':'Browser alerts appear here while open or when you return. Repeats use fixed 24-hour days.';
 el('form').onsubmit=e=>{
  e.preventDefault();
  const due=new Date(el('date').value).getTime(),label=el('label').value.trim(),days=Number(el('days').value);
  if(!label||!Number.isFinite(due)||due<=Date.now()||!Number.isInteger(days)||days<0||days>3650)return status('Choose a future time, a name and a valid repeat interval.');
  const overlap=window.PrismAssist?.reminderConflicts?.(rows,due,days)||[];
  if(overlap.length&&!confirm('Another reminder falls in the same minute. Save both?'))return;
  refresh('add',{due,label,days});
 };
 el('open').onclick=()=>{el('panel').showModal();refresh();};
 el('close').onclick=()=>el('panel').close();
 el('notice').onclick=()=>{el('notice').hidden=true;el('open').click();};
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 if(!native)refresh();
}
if(typeof document!=='undefined')mount();
