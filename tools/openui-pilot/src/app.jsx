import React,{useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {examples,validate,toOpenUI} from './contract.mjs';
import {OpenUIProvider,makePrompt} from './provider.jsx';
function App(){
 const [source,setSource]=useState(examples.status),[output,setOutput]=useState(examples.status),[streaming,setStreaming]=useState(false),[error,setError]=useState(''),[renderKey,setRenderKey]=useState(0),[showPrompt,setShowPrompt]=useState(false);
 const timer=useRef(null);const stop=()=>{if(timer.current!==null){clearInterval(timer.current);timer.current=null;}setStreaming(false);};
 useEffect(()=>()=>{clearInterval(timer.current)},[]);
 function run(raw,replay){stop();try{const doc=toOpenUI(validate(raw));setError('');setRenderKey(k=>k+1);if(!replay){setOutput(doc);return;}setOutput('');setStreaming(true);let i=0;timer.current=setInterval(()=>{i+=8;setOutput(doc.slice(0,i));if(i>=doc.length)stop();},35);}catch(e){setError(e.message);}}
 function sample(key){setSource(examples[key]);run(examples[key],false);}
 return <><header>{window.self===window.top?<a href="../../index.html">← The Word</a>:<span>ASRM</span>}<span>OpenUI tool</span></header><main><h1>Dynamic interface studio</h1><p>Preview ASRM-approved components using the OpenUI renderer. Works offline; no model or account required for the examples.</p><div className="actions"><button onClick={()=>sample('status')}>Status card</button><button onClick={()=>sample('checklist')}>Checklist</button></div><label htmlFor="source">OpenUI Lang output</label><textarea id="source" value={source} onChange={e=>setSource(e.target.value)} maxLength={4096} rows={5}/><div className="actions"><button onClick={()=>run(source,false)}>Render</button><button onClick={()=>run(source,true)}>Replay stream</button><button disabled={!streaming} onClick={stop}>Stop</button></div>{error&&<p role="alert">{error}</p>}<section aria-label="Generated interface" className="preview"><OpenUIProvider key={renderKey} response={output} streaming={streaming}/></section><button className="secondary" onClick={()=>setShowPrompt(x=>!x)}>{showPrompt?'Hide':'Show'} model prompt</button>{showPrompt&&<pre>{makePrompt()}</pre>}<footer>ASRM · OpenUI optional rendering provider</footer></main></>;
}
createRoot(document.getElementById('root')).render(<App/>);
