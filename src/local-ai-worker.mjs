// Dedicated worker: runtime imports are local unless the owner permits online use.
import {createInferenceHandler} from './local-ai-runtime.mjs';
const runtimeFolder = new URL('../tools/vendor/local-ai/', import.meta.url).href;
self.onmessage = createInferenceHandler({
    runtimeFolder,
    loadBundled:()=>import(runtimeFolder + 'transformers.min.js'),
    loadRemote:()=>import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2'),
    post:data=>self.postMessage(data),
    isOnline:()=>self.navigator?.onLine !== false
});
