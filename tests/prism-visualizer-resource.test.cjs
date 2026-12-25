const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../www/tools/prism.html'),'utf8');
const code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
// Load the actual page's lifecycle functions, with WebGL and scheduler stubs rather than GPU hardware.
const lifecycle=code.slice(code.indexOf('let renderFrame ='),code.indexOf('function initThree()'));
const animate=code.slice(code.indexOf('function animate()'),code.indexOf('window.addEventListener("load"'));
function setup(){
 const callbacks=new Map();let token=0,rendered=0,disposed=0;
 const dimensions=[],removed=[],resources={};
 for(const k of ['geometry','material','texture','renderer','lists','canvas','context'])resources[k]=0;
 const texture={isTexture:true,dispose(){resources.texture++}},geometry={dispose(){resources.geometry++}},material={map:texture,dispose(){resources.material++}};
 const scene={traverse(fn){fn({geometry,material});fn({geometry,material:[material]})}};
 const renderer={domElement:{removeEventListener(t){removed.push(t)},remove(){resources.canvas++}},
   setDrawingBufferSize(...x){dimensions.push(x)},render(){rendered++},renderLists:{dispose(){resources.lists++}},
   dispose(){resources.renderer++},forceContextLoss(){resources.context++}};
 const ctx={renderer,scene,camera:{updateProjectionMatrix(){}},globeTex:texture,rootGroup:{},junctionGroup:{},turnGroup:{},centerHalo:{},centerSphere:{rotation:{y:0}},sphereMeshes:[],coneEdgeMeshes:[],axisGroups:{},
   wrap:{clientWidth:1200,clientHeight:2000},navigator:{deviceMemory:4},
   window:{devicePixelRatio:3,removeEventListener(t){removed.push(t)}},document:{hidden:false,removeEventListener(t){removed.push(t)}},
   state:{autoRotate:true},orbit:{dragging:false,targetTheta:0,theta:0,targetPhi:0,phi:0,radius:24,targetRadius:24},
   THREE:{MathUtils:{lerp:(a,b,r)=>a+(b-a)*r}},updateCameraFromOrbit(){},
   errorBox:{classList:{add(){},remove(){}}},
   requestAnimationFrame(fn){callbacks.set(++token,fn);return token},cancelAnimationFrame(id){callbacks.delete(id)}};
 vm.createContext(ctx);vm.runInContext(lifecycle+animate,ctx);
 const tick=()=>{const [id,fn]=callbacks.entries().next().value;callbacks.delete(id);fn()};
 return {ctx,dimensions,callbacks,tick,resources,removed,get rendered(){return rendered}};
}
test('actual inline PRISM visualizer code parses and installs guarded lifecycle',()=>{
 assert.doesNotThrow(()=>new vm.Script(code));
 assert.match(code,/antialias: false, powerPreference: "low-power"/);
 assert.match(code,/addEventListener\("visibilitychange",onVisibility\)/);
 assert.match(code,/addEventListener\("pagehide",onPageHide\)/);
 assert.match(code,/addEventListener\("webglcontextlost",onContextLost\)/);
});
test('drawing buffer capped at 1.5 million pixels and at device DPR on low-RAM device',()=>{
 const {ctx,dimensions}=setup();
 ctx.resizeRenderer();
 const [w,h,ratio]=dimensions.at(-1);
 assert.ok(w*h*ratio*ratio<=1500000.0001);assert.ok(ratio<=1);
 assert.equal(ctx.cappedPixelRatio(400,800,3,16),2);
 assert.equal(ctx.cappedPixelRatio(400,800,3,4),1);
});
test('one RAF only; hidden/background, context loss and BFCache pause then resume safely',()=>{
 const h=setup(),{ctx,callbacks}=h;
 ctx.startLoop();ctx.startLoop();assert.equal(callbacks.size,1);
 h.tick();assert.equal(h.rendered,1);assert.equal(callbacks.size,1);
 ctx.document.hidden=true;ctx.onVisibility();assert.equal(callbacks.size,0);
 ctx.document.hidden=false;ctx.onVisibility();assert.equal(callbacks.size,1);
 let prevented=false;ctx.onContextLost({preventDefault(){prevented=true}});assert.ok(prevented);assert.equal(callbacks.size,0);ctx.startLoop();assert.equal(callbacks.size,0);
 ctx.onContextRestored();assert.equal(callbacks.size,1);
 ctx.onPageHide({persisted:true});assert.equal(callbacks.size,0);
 ctx.onPageShow({persisted:true});assert.equal(callbacks.size,1);
});
test('nonpersisted pagehide releases each shared GPU resource exactly once and refuses restart',()=>{
 const {ctx,callbacks,resources,removed}=setup();ctx.startLoop();
 ctx.onPageHide({persisted:false});ctx.disposeRenderer();ctx.startLoop();
 assert.equal(callbacks.size,0);assert.deepEqual(resources,{geometry:1,material:1,texture:1,renderer:1,lists:1,canvas:1,context:1});
 assert.ok(removed.includes('webglcontextlost'));assert.ok(removed.includes('resize'));assert.ok(removed.includes('visibilitychange'));
});
