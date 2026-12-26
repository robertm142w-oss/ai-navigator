const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const folder='../www/tools/reminders/';
test('real unlimited-timeout splits 60 days and cancels the remaining chunk',async()=>{
 const t=await import(folder+'unlimited-timeout.mjs');
 const original=[global.setTimeout,global.clearTimeout,global.performance];
 const queue=new Map();let now=0,id=0,fired=0;
 try{
  global.performance={now:()=>now};
  global.setTimeout=(fn,delay)=>{assert(delay<=t.MAX_TIMEOUT);queue.set(++id,{fn,delay});return id};
  global.clearTimeout=i=>queue.delete(i);
  const tick=()=>{const [i,v]=queue.entries().next().value;queue.delete(i);now+=v.delay;v.fn()};
  t.setTimeout(()=>fired++,60*86400000);
  tick();tick();assert.equal(fired,0);tick();assert.equal(fired,1);assert.equal(now,60*86400000);
  let handle=t.setTimeout(()=>fired++,30*86400000);tick();t.clearTimeout(handle);assert.equal(queue.size,0);
 }finally{[global.setTimeout,global.clearTimeout,global.performance]=original}
});
test('catch-up advances from original deadline and skips missed repeats',async()=>{
 const {advance}=await import(folder+'reminders.mjs'),day=86400000;
 const rows=advance([{days:30,due:day},{days:0,due:day}],92*day);
 assert.equal(rows[0].due,121*day);assert.equal(rows[1].done,true);
 assert.deepEqual(advance(rows,92*day),rows);
});
test('PRISM checks future conflicts without preventing cancellation',()=>{
 const ctx={};vm.runInNewContext(fs.readFileSync(require.resolve('../src/prism-assist.js'),'utf8'),ctx);
 const conflicts=ctx.PrismAssist.reminderConflicts;
 assert.equal(conflicts([{days:7,due:0}],86400000,30).length,1);
 assert.equal(conflicts([{days:7,due:0}],86400000,0).length,0);
 assert.equal(conflicts([{days:0,due:0,done:true}],0,0).length,0);
});
test('non-error normalizes rejected values and preserves native errors',async()=>{
 const {default:N}=await import(folder+'non-error.mjs');
 await assert.rejects(N.try(async()=>{throw 'unavailable'}),e=>N.isNonError(e)&&e.value==='unavailable');
 const err=Error('native');assert.throws(()=>N.try(()=>{throw err}),e=>e===err);
});
