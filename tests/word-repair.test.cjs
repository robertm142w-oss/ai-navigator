const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const moduleCode=fs.readFileSync(path.join(__dirname,'../src/word-repair.js'),'utf8');
function engine(){const context=vm.createContext({window:{}});vm.runInContext(moduleCode,context);return context.window.WordRepair;}
function storage(){const map=new Map([['existing-user-data','keep']]);return {map,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};}
test('diagnose from evidence and do not invent a defect',()=>{
 const r=engine();assert.equal(r.diagnose({}).repairId,null);
 assert.equal(r.diagnose({lastExitReason:'LOW_MEMORY'}).repairId,r.ID);
 assert.equal(r.diagnose({totalMemMb:3800}).repairId,r.ID);
});
test('only allowlisted repair and explicit consent can modify isolated policy',()=>{
 const r=engine(),s=storage(),e={interrupted:true};
 assert.equal(r.apply(s,e,false).ok,false);assert.equal(s.map.has(r.KEY),false);
 assert.equal(r.apply(s,e,true,'DISABLE_ALL_OFFLINE_TOOLS').ok,false);
 assert.equal(r.apply(s,{},true).ok,false);assert.equal(s.map.has(r.KEY),false);
});
test('repair passes actual gate tests, survives reload, keeps data, and rolls back',()=>{
 const r=engine(),s=storage(),e={lastExitReason:'LOW_MEMORY'};
 assert.equal(r.permits(r.read(s),'heavy-local-model'),true);
 const a=r.apply(s,e,true);assert.equal(a.ok,true);assert.equal(a.checks.length,7);assert(a.checks.every(c=>c.pass));
 const reopened=engine();const state=reopened.read(s);
 assert.equal(state.active,true);assert.equal(reopened.permits(state,'heavy-local-model'),false);
 assert.equal(reopened.permits(state,'heavy-local-python'),false);
 assert.equal(reopened.permits(state,'calculator'),true);assert.equal(reopened.permits(state,'remote-reasoning'),true);
 assert.equal(reopened.apply(s,e,true).profile.audit.length,1);assert.equal(s.map.get('existing-user-data'),'keep');
 assert.equal(reopened.rollback(s,false).ok,false);assert.equal(reopened.read(s).active,true);
 assert.equal(reopened.rollback(s,true).ok,true);assert.equal(reopened.permits(reopened.read(s),'heavy-local-model'),true);
 assert.equal(reopened.read(s).audit.length,2);assert.equal(s.map.get('existing-user-data'),'keep');
});
test('corrupt or inaccessible records fail closed without altering any data',()=>{
 const r=engine(),s=storage();s.map.set(r.KEY,'bad');
 assert.equal(r.read(s).unreadable,true);assert.equal(r.permits(r.read(s),'heavy-local-model'),false);
 assert.equal(r.apply(s,{interrupted:true},true).ok,false);assert.equal(s.map.get(r.KEY),'bad');
 assert.equal(r.rollback(s,true).ok,false);
});
test('storage failures are not reported as verified repair',()=>{
 const r=engine(),s=storage();s.setItem=()=>{throw Error('quota');};
 assert.equal(r.apply(s,{lowMemory:true},true).ok,false);assert.equal(s.map.has(r.KEY),false);
});
