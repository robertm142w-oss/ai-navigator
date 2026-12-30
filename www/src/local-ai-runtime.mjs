// Dedicated inference worker. The APK bundles the runtime; it never contains model
// weights. A cache-only request may only use same-origin runtime/model cache files.
const modelId = 'onnx-community/Qwen2.5-0.5B-Instruct';
export function createInferenceHandler({runtimeFolder, loadBundled, loadRemote, post, isOnline}) {
let model, dtypeInUse;
return async ({data}) => {
    const allowNetwork = data.allowNetwork === true && isOnline();
    try {
        if (!['q4','q8'].includes(data.dtype)) throw Error('Invalid local model precision');
        if (!model || dtypeInUse !== data.dtype) {
            let runtime, bundled = true;
            try {
                runtime = await loadBundled();
            } catch (error) {
                if (!allowNetwork) throw Error('Packaged offline AI runtime unavailable');
                // Browser previews without Android assets retain the existing
                // owner-authorized online runtime path.
                bundled = false;
                runtime = await loadRemote();
            }
            const {pipeline, env} = runtime;
            env.allowLocalModels = !allowNetwork;
            env.allowRemoteModels = allowNetwork;
            env.localModelPath = new URL('models/', runtimeFolder).href;
            env.useBrowserCache = true;
            env.backends.onnx.wasm.numThreads = 1;
            env.backends.onnx.wasm.proxy = false;
            if (bundled) env.backends.onnx.wasm.wasmPaths = runtimeFolder;
            model = await pipeline('text-generation', modelId, {
                device:'wasm', dtype:data.dtype, local_files_only:!allowNetwork,
                progress_callback:p=>{if(p.status==='progress') post({progress:Math.round(p.progress||0)});}
            });
            dtypeInUse = data.dtype;
        }
        post({phase:'generating', modelReady:true});
        const result = await model([{role:'system',content:data.role},{role:'user',content:data.task}],{max_new_tokens:256,do_sample:false});
        const reply = result[0].generated_text;
        post({reply:Array.isArray(reply)?String(reply[reply.length-1].content):String(reply)});
    } catch (error) {
        post({error:String(error?.message||error).slice(0,1000), cacheOnly:!allowNetwork});
    }
};
}
