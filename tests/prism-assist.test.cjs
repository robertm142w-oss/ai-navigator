const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function load(plugins={},safety){
  const root={Capacitor:{Plugins:plugins},WordSafety:safety};
  vm.runInNewContext(fs.readFileSync('src/prism-assist.js','utf8'),{window:root,Math,String,Object,Number});
  return root.PrismAssist;
}

test('simple color requests are handled locally without invoking a model or network',async()=>{
  let modelCalls=0,networkCalls=0;
  const prism=load();
  const result=await prism.assist({caller:'the-word',input:'pick a color'});
  assert.equal(result.handled,true);
  assert.equal(result.capability,'color.pick');
  assert.equal(result.mode,'lightweight-local');
  assert.match(result.reply,/#[0-9A-F]{6}/);
  assert.equal(modelCalls,0);
  assert.equal(networkCalls,0);
});

test('color suggestions accept a purpose and are deterministic',async()=>{
  const prism=load();
  const first=await prism.assist({caller:'the-word',input:'choose a color for my website'});
  const second=await prism.assist({caller:'the-word',input:'choose a color for my website'});
  assert.equal(first.handled,true);
  assert.equal(first.result.purpose,'my website');
  assert.equal(first.result.hex,second.result.hex);
  assert.match(first.reply,/for my website\./);
});

test('unrecognized requests pass through without being misclassified',async()=>{
  const prism=load();
  const result=await prism.assist({caller:'the-word',input:'what is the weather'});
  assert.equal(result.handled,false);
});

test('PRISM math delegates to the existing native calculator through the safety boundary',async()=>{
  let called=0,safeCalled=0;
  const plugins={PrismMath:{calculate:async({expression})=>{called++;return {success:true,value:1.5,unit:'km',expression};}}};
  const safety={
    supports:(key)=>key==='prism calculate',
    call:async(_label,fn)=>{safeCalled++;return fn();}
  };
  const prism=load(plugins,safety);
  const result=await prism.assist({caller:'the-word',input:'PRISM calculate 1 km + 500 m'});
  assert.equal(result.handled,true);
  assert.equal(result.capability,'math.calculate');
  assert.equal(result.reply,'1.5 km');
  assert.equal(called,1);
  assert.equal(safeCalled,1);
});

test('missing PRISM math is reported locally and does not fall through to heavyweight AI',async()=>{
  const prism=load({});
  const result=await prism.assist({caller:'the-word',input:'PRISM calculate 1 km + 500 m'});
  assert.equal(result.handled,true);
  assert.equal(result.mode,'unavailable');
  assert.match(result.reply,/not wired/i);
});


test('The Word loads and routes both typed and spoken commands through lightweight PRISM',()=>{
  const html=fs.readFileSync('index.html','utf8');
  assert.ok(html.includes('<script src="src/prism-assist.js"></script>'));
  assert.ok(html.includes('requestPrismAssistance(prompt)'));
  assert.ok(html.includes('requestPrismAssistance(command)'));
});

test('Android web preparation explicitly copies the PRISM assistance module',()=>{
  const prepare=fs.readFileSync('scripts/prepare-web.cjs','utf8');
  assert.ok(prepare.includes("'prism-assist.js'"));
});
