const {test} = require('node:test');
const assert = require('node:assert/strict');
async function setup({network=true, missingBundle=false, missingModel=false}={}) {
    const {createInferenceHandler} = await import('../src/local-ai-runtime.mjs');
    const messages=[], options=[];
    let remote=0, bundles=0;
    const env={backends:{onnx:{wasm:{}}}};
    const runtime={env,pipeline:async (task,id,opts)=>{
        options.push({task,id,opts});
        if(missingModel) throw Error('cache miss');
        return async ()=>[{generated_text:[{content:'test reply'}]}];
    }};
    const handler=createInferenceHandler({
        runtimeFolder:'https://localhost/tools/vendor/local-ai/',
        isOnline:()=>network,
        loadBundled:async ()=>{bundles++;if(missingBundle) throw Error('bundle missing');return runtime;},
        loadRemote:async ()=>{remote++;return runtime;},
        post:value=>messages.push(value)
    });
    return {handler,messages,options,env,counts:()=>({remote,bundles})};
}
const data={role:'assistant',task:'question',dtype:'q4',allowNetwork:false};
test('cached local request configures only local files and packaged WASM, then reuses model',async()=>{
    const h=await setup();
    await h.handler({data});
    assert.equal(h.env.allowRemoteModels,false);
    assert.equal(h.env.allowLocalModels,true);
    assert.equal(h.options[0].opts.local_files_only,true);
    assert.equal(h.env.backends.onnx.wasm.wasmPaths,'https://localhost/tools/vendor/local-ai/');
    assert.equal(h.env.backends.onnx.wasm.numThreads,1);
    assert.equal(h.env.backends.onnx.wasm.proxy,false);
    assert.equal(h.messages.at(-1).reply,'test reply');
    await h.handler({data});
    assert.equal(h.options.length,1);
    assert.deepEqual(h.counts(),{remote:0,bundles:1});
});
test('unavailable bundled runtime cannot fall back to CDN with online permission off or disconnected',async()=>{
    for(const [network,allowNetwork] of [[true,false],[false,true]]){
        const h=await setup({network,missingBundle:true});
        await h.handler({data:{...data,allowNetwork}});
        assert.deepEqual(h.counts(),{remote:0,bundles:1});
        assert.equal(h.messages.at(-1).cacheOnly,true);
        assert.match(h.messages.at(-1).error,/bundled|Packaged/);
    }
});
test('missing cached model reports failure instead of requesting CDN',async()=>{
    const h=await setup({missingModel:true});
    await h.handler({data});
    assert.equal(h.options[0].opts.local_files_only,true);
    assert.equal(h.counts().remote,0);
    assert.match(h.messages.at(-1).error,/cache miss/);
});
test('authorized online browser preview can use existing remote runtime',async()=>{
    const h=await setup({missingBundle:true});
    await h.handler({data:{...data,allowNetwork:true}});
    assert.equal(h.counts().remote,1);
    assert.equal(h.env.allowRemoteModels,true);
    assert.equal(h.options[0].opts.local_files_only,false);
    assert.equal(h.messages.at(-1).reply,'test reply');
});
