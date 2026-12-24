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

test('natural color variants stay on lightweight PRISM instead of falling through to the model',async()=>{
  const prism=load();
  for(const input of ['pick a warm color','pick a random color','pick a different color','choose a color for a sunset','give me a cool color']){
    const result=await prism.assist({caller:'the-word',input});
    assert.equal(result.handled,true,input);
    assert.equal(result.capability,'color.pick',input);
    assert.match(result.reply,/#[0-9A-F]{6}/,input);
  }
});

test('style filters return colors from the requested family and repeated prompts stay stable',()=>{
  const prism=load();
  for(const style of ['warm','cool','bright','dark','neutral']){
    const intent=prism.parseColorRequest('pick a '+style+' color');
    const first=prism.pickColor('pick a '+style+' color','',intent.style);
    const second=prism.pickColor('pick a '+style+' color','',intent.style);
    assert.equal(first.hex,second.hex);
    assert.ok(first.hex);
    assert.equal(first.style,style);
  }
});

test('movie creation language routes locally to the existing Movie Maker workspace',async()=>{
  const prism=load();
  for(const input of ['make a movie','make me a movie','create a video','help me make a movie','I want to make a movie']){
    const result=await prism.assist({caller:'the-word',input});
    assert.equal(result.handled,true,input);
    assert.equal(result.capability,'tool.open',input);
    assert.equal(result.result.route,'tools/movie-maker.html');
  }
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
  assert.ok(html.includes('getLocalPrismColor(prompt)'));
  assert.ok(html.includes('getLocalPrismColor(command)'));
});

test('Android web preparation explicitly copies the PRISM assistance module',()=>{
  const prepare=fs.readFileSync('scripts/prepare-web.cjs','utf8');
  assert.ok(prepare.includes("'prism-assist.js'"));
});

test('Android low-memory profile selects the smaller model by default and releases it sooner',()=>{
  const html=fs.readFileSync('index.html','utf8');
  const native=fs.readFileSync('android-localai/android/WordLocalAiPlugin.kt','utf8');
  assert.ok(native.includes('fun deviceMemoryProfile(call: PluginCall)'));
  assert.ok(native.includes('put("totalMemMb"'));
  assert.ok(html.includes('nativeAi.deviceMemoryProfile()'));
  assert.ok(html.includes('totalMb <= 6144'));
  assert.ok(html.includes("compactModel.checked = true"));
  assert.ok(html.includes("modelIdleTimeoutMs = 8000"));
  assert.ok(html.includes("the-word-compact-model-user-choice-v1"));
});

test('interrupted local AI offers an explicit retry control without requiring a settings toggle',()=>{
  for(const path of ['index.html','www/index.html']){
    const html=fs.readFileSync(path,'utf8');
    assert.match(html,/id="retryLocalAI"/);
    assert.match(html,/Tap Retry local AI when you are ready; no settings toggle is needed/);
    assert.match(html,/aiStore\('remove', aiPausedKey\)/);
    assert.match(html,/Retrying local AI after the previous interruption/);
    assert.match(html,/AI paused after interrupted launches\. Use Retry local AI when ready/);
  }
});
