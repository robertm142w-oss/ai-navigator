const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../www/tools/calculator.html'),'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
function harness(plugin){
  const input={value:'1 km + 500 m',disabled:false},button={disabled:false},out={textContent:''};
  let submit, timer;
  const form={querySelector:()=>button,addEventListener(type,handler){assert.equal(type,'submit');submit=handler}};
  const els={'form':form,'#result':out,'#expression':input};
  vm.runInNewContext(source,{document:{querySelector:s=>els[s]},window:{Capacitor:{Plugins:{PrismMath:plugin}}},
    setTimeout(fn,ms){assert.equal(ms,5000);timer=fn;return 1},clearTimeout(){timer=null}});
  return {input,button,out,submit:()=>submit({preventDefault(){}}),timeout:()=>timer()};
}
test('actual calculator entry sends one native request at a time and unlocks after reply',async()=>{
 let calls=0,reply;
 const ui=harness({calculate:async ({expression})=>{calls++;assert.equal(expression,'1 km + 500 m');return new Promise(r=>reply=r);}});
 const first=ui.submit();await ui.submit();assert.equal(calls,1);assert.ok(ui.input.disabled&&ui.button.disabled);
 reply({success:true,value:'1.5',unit:'km',dimension:'LENGTH'});await first;
 assert.equal(ui.out.textContent,'1.5 km (LENGTH)');assert.equal(ui.button.disabled,false);
});
test('timed-out calculation cannot queue duplicates and cannot present a stale reply',async()=>{
 let calls=0,reply;
 const ui=harness({calculate:()=>{calls++;return new Promise(r=>reply=r)}});
 const first=ui.submit();ui.timeout();assert.match(ui.out.textContent,/taking too long/);
 await ui.submit();assert.equal(calls,1);assert.equal(ui.button.disabled,true);
 reply({success:true,value:'1.5',unit:'km',dimension:'LENGTH'});await first;
 assert.match(ui.out.textContent,/finished after the time limit/);assert.equal(ui.button.disabled,false);
});
test('missing plugin, invalid expression, and native rejection are explicit',async()=>{
 const without=harness({});await without.submit();assert.match(without.out.textContent,/Install The Word/);
 const error=harness({calculate:async()=>{throw Error('Native failure')}});error.input.value='x'.repeat(257);await error.submit();assert.match(error.out.textContent,/256/);
 error.input.value='2+2';await error.submit();assert.equal(error.out.textContent,'Native failure');assert.equal(error.button.disabled,false);
});
