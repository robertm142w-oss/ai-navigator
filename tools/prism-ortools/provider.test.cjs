const test=require('node:test');const assert=require('node:assert/strict');const {optimize}=require('./provider.cjs');const example=require('./example.json');
test('real provider solves through one-shot desktop process',async()=>{const r=await optimize(example);assert.equal(r.status,'optimal');assert.equal(r.objective,6);assert.equal(r.assignments.length,3);});
test('missing optional runtime is safely unavailable',async()=>{const r=await optimize(example,{python:'asrm-does-not-exist-python'});assert.equal(r.status,'unavailable');});
test('oversized request is refused before execution',async()=>{const r=await optimize('a'.repeat(65536));assert.equal(r.status,'invalid');});
test('optimizer output becomes a read-only generated table',async()=>{const {resultToOpenUI}=require('./openui_result.cjs');const r=await optimize(example);let s=resultToOpenUI(r);assert.match(s,/^root = ResultTable\(/);assert.match(s,/door_1/);assert.match(s,/cost 6/);});
