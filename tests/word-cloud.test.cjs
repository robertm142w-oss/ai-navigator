const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
function client(request,storage){const context={window:{}};vm.runInNewContext(fs.readFileSync('src/word-cloud.js','utf8'),context);return context.window.WordCloud.create({request,storage});}
const token='a'.repeat(64);
test('cloud request requires per-question explicit consent and sends no personal memory',async()=>{
 const calls=[],store=new Map(),c=client(async req=>{calls.push(req);return {status:req.url.endsWith('/session')?201:200,url:req.url,data:req.url.endsWith('/session')?{ok:true,token}:{ok:true,answer:'32'}}},{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)});
 await assert.rejects(c.ask('test',false),/permission/);assert.equal(calls.length,0);
 assert.equal(await c.ask('36 minus 9 plus 5',true),'32');
 assert.equal(calls.length,2);
 assert.deepEqual(JSON.parse(JSON.stringify(calls[0].data)),{client:'native'});
 assert.deepEqual(JSON.parse(JSON.stringify(calls[1].data)),{question:'36 minus 9 plus 5',remoteConsent:true});
 assert.equal(calls[1].headers.Authorization,'Bearer '+token);assert.ok(calls.every(x=>x.disableRedirects&&x.url.startsWith('https://asrm-the-word.asrm-global-tech.workers.dev/api/v1/')));
 await c.ask('another question',true);assert.equal(calls.length,3);
});
test('quota or invalid session fails without retrying, leaking tokens or loading local AI',async()=>{
 let called=0;const c=client(async req=>{called++;return {status:429,url:req.url,data:{error:'sensitive server text'}}});
 await assert.rejects(c.ask('test',true),/free cloud reasoning allowance/);assert.equal(called,1);assert.equal(c.busy(),false);
});
test('cancellation blocks subsequent reason call or late answer',async()=>{
 let resolve;const calls=[];const c=client(req=>{calls.push(req);return new Promise(r=>resolve=r)});
 const pending=c.ask('test',true);await assert.rejects(c.ask('second',true),/already working/);
 c.cancel();resolve({status:201,url:calls[0].url,data:{ok:true,token}});
 await assert.rejects(pending,/cancelled/);assert.equal(calls.length,1);
});
