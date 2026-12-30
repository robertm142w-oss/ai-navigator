const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
test('main page starts the new animation without a preview click',()=>{
  for(const page of ['index.html','www/index.html']){
    assert.match(read(page),/type="module" src="render\/opening.js"/);
    assert.match(read(page),/href="render\/opening.css"/);
  }
  assert.match(read('www/render/opening.js'),/installOpening\(document, window, WordMediaRenderer\)/);
});
function setup(reduced=false,fail=false){
  const log=[], handlers={};
  const listen=(type,fn)=>handlers[type]=fn;
  const motion={matches:reduced,addEventListener:listen};
  const win={matchMedia:()=>motion,requestAnimationFrame:f=>f(),addEventListener:listen,
    setTimeout(f,ms){handlers.timeout=f;assert.equal(ms,5500)},clearTimeout(){}};
  const doc={hidden:true,readyState:'complete',addEventListener:listen,
    getElementById:()=>({addEventListener:listen}),body:{append:()=>log.push('shown')},
    createElement:()=>({setAttribute(){},append(){},remove:()=>log.push('removed'),classList:{add:n=>log.push(n)}})};
  class Renderer {
    constructor(){this.program=!fail}
    startRenderLoop(){log.push('loop')}
    playIntro(fn){log.push('spin');fn()}
    triggerHarmonicBurst(ms){log.push(ms)}
    toEarth(fn){log.push('earth');fn()}
    dispose(){log.push('disposed')}
  }
  const code=read('www/render/opening.js').replace(/^import .*;/,'').replace('export function','function');
  new Function('document','window','WordMediaRenderer',code)(doc,win,Renderer);
  assert.deepEqual(log,[]);
  doc.hidden=false; handlers.visibilitychange();
  return {log,handlers};
}
test('visible launch, timed burst, Earth, teardown and manual replay',()=>{
  const {log,handlers}=setup();
  assert.deepEqual(log,['shown','loop','spin','burst',655,'earth','returning']);
  handlers.timeout();assert.deepEqual(log.slice(-2),['removed','disposed']);
  handlers.click(); handlers.pointerdown();assert.equal(log.filter(x=>x==='disposed').length,2);
});
test('reduced motion waits for explicit replay',()=>{
  const {log,handlers}=setup(true);assert.deepEqual(log,[]);handlers.click();assert.ok(log.includes('spin'));
});
test('no WebGL leaves an animated compass with automatic cleanup',()=>{
  const {log,handlers}=setup(false,true);assert.ok(log.includes('compass'));handlers.timeout();assert.equal(log.at(-1),'removed');
});
