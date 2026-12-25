const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
test('packaged Stage One toy universe executes the real baseline with local UI controls',async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../www/tools/prism-lab/index.html'),'utf8');
 assert.match(html,/href="..\/..\/index.html"/);
 assert.doesNotMatch(html,/https?:\/\/[^"'\s]*\.js/);
 const ids=new Map(),element=()=>({textContent:'',value:'',attributes:{},children:[],setAttribute(k,v){this.attributes[k]=v},append(v){this.children.push(v)},addEventListener(){},click(){this.onclick?.()}});
 for(const m of html.matchAll(/id="([^"]+)"/g))ids.set(m[1],element());
 globalThis.document={getElementById:id=>ids.get(id),createElement:element,addEventListener(){},hidden:false};globalThis.window={addEventListener(){}};
 try {
  const js=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const engine=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  assert.equal(engine.MODEL_ID,'newtonian-nbody-light-tracer-v1');
  const $=id=>ids.get(id);
  $('year').onclick();assert.equal($('days').textContent,'365.25');assert.ok(Number($('drift').textContent)<.01);
  assert.ok($('trail').attributes.points.split(' ').length>=365);
  $('reset').onclick();assert.equal($('days').textContent,'0.00');
  $('launch').onclick();for(let i=0;i<9;i++)$('pulse').onclick();assert.match($('light-info').textContent,/Arrived/);
 } finally {delete globalThis.document;delete globalThis.window}
});
