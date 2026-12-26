// PRISM desktop provider: one isolated process per optimization, no shell or network.
const {spawn}=require('node:child_process');
const path=require('node:path');
const VERSION='prism.assignment.v1';
const DEFAULT_PYTHON=path.join(__dirname,'.venv',process.platform==='win32'?'Scripts':'bin',process.platform==='win32'?'python.exe':'python');
function optimize(request,{python=DEFAULT_PYTHON}={}){
 return new Promise(resolve=>{
  const failure=(status,message)=>({version:VERSION,status,message});
  let data;try{data=JSON.stringify(request);}catch{return resolve(failure('invalid','Request is not JSON serializable.'));}
  if(typeof data!=='string'||Buffer.byteLength(data)>65536)return resolve(failure('invalid','Request exceeds local provider limit.'));
  let child;
  try{child=spawn(python,[path.join(__dirname,'prism_optimize.py')],{cwd:__dirname,stdio:['pipe','pipe','ignore'],windowsHide:true,shell:false});}
  catch{return resolve(failure('unavailable','Install the optional OR-Tools provider.'));}
  let done=false,bytes=0,chunks=[];
  const finish=value=>{if(done)return;done=true;clearTimeout(timer);resolve(value);};
  const timer=setTimeout(()=>{child.kill();finish(failure('timeout','Optimization exceeded process deadline.'));},10000);
  child.on('error',()=>finish(failure('unavailable','Install the optional OR-Tools provider.')));
  child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>65536){child.kill();finish(failure('error','Provider response exceeded limit.'));}else chunks.push(chunk);});
  child.stdin.on('error',()=>{});child.stdin.end(data);
  child.on('close',()=>{if(done)return;try{const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(result.version!==VERSION||!['optimal','feasible','infeasible','unknown','invalid','unavailable','model_invalid'].includes(result.status))throw Error('Invalid provider result');finish(result);}catch{finish(failure('error','Provider did not return a valid result.'));}});
 });
}
module.exports={optimize,VERSION};
