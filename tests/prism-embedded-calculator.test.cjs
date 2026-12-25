const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const s=fs.readFileSync('www/tools/unified/workspace.js','utf8');
const source=s.slice(s.indexOf('function getCalculator(){'),s.indexOf('async function open(name)'));
test('embedded calculator single-flights native calls and suppresses late responses',async()=>{
 let calls=0,resolve,timer;const input={value:'1 km + 500 m'},button={},out={},form={};
 const root={firstChild:null,querySelector:key=>({form,input,button,output:out})[key]};
 const context={panel:()=>({shadowRoot:root}),window:{Capacitor:{Plugins:{PrismMath:{calculate:()=>{calls++;return new Promise(r=>{resolve=r})}}}}},setTimeout:(f,ms)=>{assert.equal(ms,5000);timer=f;return 1},clearTimeout(){}};
 vm.createContext(context);vm.runInContext(source+'\ngetCalculator()',context);
 const event={preventDefault(){}};const pending=form.onsubmit(event);
 await form.onsubmit(event);assert.equal(calls,1);assert.equal(button.disabled,true);
 timer();assert.match(out.textContent,/taking too long/);await form.onsubmit(event);assert.equal(calls,1);
 resolve({success:true,value:'1.5',unit:'km',dimension:'LENGTH'});await pending;
 assert.match(out.textContent,/finished after the time limit/);assert.equal(button.disabled,false);
});
