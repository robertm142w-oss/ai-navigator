const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const code=fs.readFileSync('src/word-safety.js','utf8');
function load(plugins={}){
  const events={},logs=[],nodes=[];
  const root={Capacitor:{Plugins:plugins},console:{warn:(...x)=>logs.push(x)},addEventListener:(n,f)=>events[n]=f,document:{body:{append(n){n.isConnected=true;nodes.push(n);}},createElement:()=>({style:{},setAttribute(){}})}};
  vm.runInNewContext(code,{window:root,setTimeout:(fn,ms)=>{const timer=setTimeout(fn,ms);if(ms===4500)timer.unref();return timer;},clearTimeout});
  return {s:root.WordSafety,events,logs,nodes};
}
test('startup safety handles thrown errors and rejected promises without leaking command text or closing UI',()=>{
  const {s,events,logs,nodes}=load();let prevented=0;
  assert.equal(typeof events.error,'function');assert.equal(typeof events.unhandledrejection,'function');
  events.error({error:Error('private data'),preventDefault(){prevented++}});
  events.unhandledrejection({reason:Error('private data'),preventDefault(){prevented++}});
  assert.equal(prevented,2);assert.equal(nodes.length,1);assert.equal(nodes[0].textContent,s.FALLBACK);
  assert.equal(JSON.stringify(logs).includes('private data'),false);
});
test('capabilities and launch routes reject unknown keys, prototype names, and missing methods',()=>{
  const {s}=load({WordDevice:{openCamera(){}}});
  assert.equal(s.supports('open camera'),true);assert.equal(s.supports('flashlight'),false);
  assert.equal(s.supports('constructor'),false);assert.equal(s.route('constructor'),null);
  assert.equal(s.route('animation maker'),'animation');
  assert.equal(s.route('toy universe'),'tools/prism-lab/index.html');
  assert.equal(s.isUnwiredLaunch('open toy universe'),false);
  assert.ok(fs.existsSync('www/tools/prism-lab/index.html'));
  assert.equal(s.isUnwiredLaunch('open hologram generator'),true);
  assert.equal(s.isUnwiredLaunch('open camera'),false);
  assert.equal(s.isUnwiredLaunch('open settings'),false);
  assert.equal(s.isUnwiredLaunch('go to work'),false);
});
test('bounded calls recover from sync throws, rejections, hanging promises and late resources',async()=>{
  const {s}=load();let cleanup=0,late=0;
  await assert.rejects(s.call('Camera',()=>{throw Error('missing device')}),/missing device/);
  await assert.rejects(s.call('Export',()=>Promise.reject(Error('encoder failed'))),/encoder failed/);
  let finish;
  await assert.rejects(s.call('Microphone',()=>new Promise(r=>{finish=r}),5,{onTimeout:()=>cleanup++,onLateResolve:()=>late++}),/timed out/);
  assert.equal(cleanup,1);finish('stream');await new Promise(r=>setImmediate(r));assert.equal(late,1);
  assert.equal(await s.call('Next command',()=>42),42);
});
test('media preflight rejects oversized PNG before decoding and limits cumulative media',async()=>{
  const {preflight,imageDimensions,MEDIA_LIMITS}=await import('../www/tools/unified/media-safety.js');
  const png=Buffer.alloc(24);png.writeUInt32BE(0x89504e47,0);png.writeUInt32BE(0x0d0a1a0a,4);png.writeUInt32BE(100000,16);png.writeUInt32BE(100000,20);
  assert.deepEqual(imageDimensions(png),[100000,100000]);
  await assert.rejects(preflight(new Blob([png],{type:'image/png'}),0,0),/resolution/);
  png.writeUInt32BE(640,16);png.writeUInt32BE(360,20);
  await preflight(new Blob([png],{type:'image/png'}),0,0);
  await assert.rejects(preflight(new Blob([png],{type:'image/png'}),MEDIA_LIMITS.clips,0),/Timeline is full/);
  await assert.rejects(preflight(new Blob([png],{type:'image/png'}),0,MEDIA_LIMITS.bytes),/media limit/);
});
test('startup guard is packaged before feature scripts and native calls have boundaries',()=>{
  const index=fs.readFileSync('index.html','utf8');assert.equal(index,fs.readFileSync('www/index.html','utf8'));
  assert.ok(index.indexOf('src/word-safety.js')<index.indexOf('src/voice-face.js'));
  assert.match(index,/await dispatchCommand\(options\)/);assert.match(index,/WordSafety\.supports\(name\)/);
  assert.match(index,/wordSafeCall\('Camera'/);assert.match(index,/wordSafeCall\('Listen'/);
  const mouth=fs.readFileSync('src/the-mouth.js','utf8');assert.match(mouth,/2500000/);assert.match(mouth,/_releasedBackingStore=false; this\._resize\(\)/);
});
