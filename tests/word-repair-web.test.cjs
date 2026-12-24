const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'..');
const core=fs.readFileSync(path.join(root,'src/word-repair.js'),'utf8');
const ui=fs.readFileSync(path.join(root,'cloudflare/word-repair/repair-ui.js'),'utf8');
function launch(storage,answer='{"repairId":"HOLD_HEAVY_LOCAL_AI","reason":"safe"}'){
 const elements=new Map,requests=[];
 const get=id=>{if(!elements.has(id))elements.set(id,{textContent:'',disabled:false,checked:false,handlers:{},addEventListener(n,f){this.handlers[n]=f}});return elements.get(id);};
 const env=vm.createContext({document:{getElementById:get},localStorage:storage,fetch:async(path,init)=>{
  requests.push({path,body:JSON.parse(init.body)});
  return {ok:true,json:async()=>({ok:true,answer})};
 }});
 env.window=env;
 vm.runInContext(core,env);vm.runInContext(ui,env);
 return {get,requests,click:async(id)=>{const e=get(id);if(!e.disabled)await e.handlers.click();},change:async(id)=>{await get(id).handlers.change();}};
}
function store(){const m=new Map;return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};}
test('web repair UI gates remote consent, independent verification, persistence, and rollback',async()=>{
 const s=store(),a=launch(s);
 await a.click('diagnose');assert.match(a.get('diagnosis').textContent,/SYNTHETIC/);
 await a.click('propose');assert.equal(a.requests.length,0);
 a.get('consent').checked=true;await a.change('consent');await a.click('propose');
 assert.equal(a.requests.length,2);assert.equal(a.requests[1].body.remoteConsent,true);
 assert.equal(a.get('apply').disabled,true);
 await a.click('verify');assert.match(a.get('checks').textContent,/PASS/);
 await a.click('apply');assert.match(a.get('state').textContent,/retained/);
 assert.match(launch(s).get('state').textContent,/retained/);
 await a.click('rollback');assert.match(a.get('state').textContent,/No repair active/);
});
test('unapproved model repair is never executed',async()=>{
 const a=launch(store(),'{"repairId":"DISABLE_ALL_OFFLINE_TOOLS"}');
 await a.click('diagnose');a.get('consent').checked=true;await a.change('consent');await a.click('propose');
 assert.equal(a.get('verify').disabled,true);assert.equal(a.get('apply').disabled,true);
 assert.match(a.get('proposal').textContent,/No valid repair/);
});
