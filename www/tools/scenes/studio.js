'use strict';
const $=id=>document.getElementById(id), canvas=$('stage'), ctx=canvas.getContext('2d'),audio=new Audio();
const msg=s=>$('status').textContent=s;
let project,images={},pos=0,index=-1,total=0,running=false,frame,recorder,stream,ac,track,world,limit,started,base,download;
const fileData=f=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(f)});
function makeWorld(){
 const B=BABYLON, view=document.createElement('canvas');view.width=960;view.height=540;
 const engine=new B.Engine(view,true,{preserveDrawingBuffer:true}),scene=new B.Scene(engine);
 scene.clearColor=new B.Color4(.008,.014,.038,1);
 const camera=new B.ArcRotateCamera('camera',-1.57,1.4,8,B.Vector3.Zero(),scene);
 const light=new B.HemisphericLight('sky',new B.Vector3(1,1,-1),scene);
 const glow=new B.GlowLayer('halo',scene,{blurKernelSize:32});glow.intensity=1.3;
 const rings=[-1,1].map(side=>{
  const path=Array.from({length:97},(_,i)=>{let a=.42+i/96*(Math.PI*2-.84);return new B.Vector3(side*Math.cos(a),Math.sin(a),.16*Math.sin(2*a))});
  const m=B.MeshBuilder.CreateTube('arc',{path,radius:.026,tessellation:10},scene);
  const mat=new B.StandardMaterial('gold',scene);mat.emissiveColor=new B.Color3(1,.64,.23);m.material=mat;return m;
 });
 const star=B.MeshBuilder.CreateSphere('star',{diameter:.025,segments:4},scene);star.material=rings[0].material;
 for(let i=1;i<340;i++)star.createInstance('dust').position.set(11*Math.sin(i*123.41),6*Math.sin(i*18.21),-1-i%13);
 star.position.z=-10;
 return (t,join)=>{
  camera.alpha=-1.57+.65*(1-t);camera.radius=8-t;
  rings.forEach((m,i)=>{m.position.x=(2*i-1)*(join?1.8-.87*t:1.45+.34*Math.cos(t*6));m.rotation.y=(i?1:-1)*(1-t)*1.6});
  scene.render();ctx.drawImage(view,0,0)
 }
}
function line(s,y,size){
 ctx.font='600 '+size+'px system-ui';ctx.textAlign='center';ctx.fillStyle='#070f1fd9';ctx.fillRect(0,y-size-8,960,size+21);ctx.fillStyle='white';ctx.fillText(s,480,y,905)
}
function timing(){
 total=0;project.scenes.forEach(s=>{s.start=total;total+=s.duration});$('seek').max=total
}
function draw(time){
 if(!project)return
 pos=Math.max(0,Math.min(time,total));$('seek').value=pos;
 const j=project.scenes.findLastIndex(s=>s.start<=pos),s=project.scenes[j],local=pos-s.start;
 if(index!==j){
  index=j;$('list').selectedIndex=j;$('title').textContent=s.title;$('script').value=s.script;$('sec').value=s.duration;$('fx').value=s.fx||'board'
  $('sec').disabled=!!project.audio||!!project.cues?.length
 }
 $('clock').textContent=pos.toFixed(1)+' / '+total.toFixed(1)+' s';
 const shot=s.shots.filter(a=>a.at<=local).pop()||s.shots[0],img=images[shot.art]
 ctx.fillStyle='#081020';ctx.fillRect(0,0,960,540)
 if(img){
  let z=Math.max(1,Math.min(2,+shot.zoom||1)),w=Math.min(img.width,img.height*16/9)/z,h=w*9/16;
  ctx.drawImage(img,Math.min(img.width-w,Math.max(0,img.width*(+shot.x||.5)-w/2)),(img.height-h)/2,w,h,0,0,960,540)
 }
 if(s.fx==='lights'||s.fx==='join'){
  try{world??=makeWorld();world(local/s.duration,s.fx==='join')}catch{msg('3D unavailable. Showing the reference board.')}
 }
 if(s.card)line(s.card,285,41)
 if($('subs').checked){
  const cue=project.cues?.find(c=>c.start<=pos&&pos<c.end)
  if(cue){let lines=cue.text.match(/.{1,65}(?:\s|$)|\S+/g)||[];lines.forEach((l,i)=>line(l,503-(lines.length-1-i)*42,23))}
 }
}
async function load(p){
 if(!p.scenes?.length||p.scenes.length>500||!p.scenes.every(s=>typeof s.title==='string'&&typeof s.script==='string'&&Number.isFinite(s.duration)&&s.duration>=.25&&s.duration<=3600&&s.shots?.length&&s.shots.every(k=>Object.hasOwn(p.art,k.art))))throw Error('Check the scene list, durations and pictures.')
 if(p.audio&&!/^data:audio\//.test(p.audio))throw Error('Use embedded audio.')
 let map=Object.create(null),pixels=0
 for(const [id,src] of Object.entries(p.art)){
  if(!/^data:image\/(jpeg|png|webp);base64,/.test(src))throw Error('Unsupported image')
  const img=new Image();img.src=src;await img.decode();pixels+=img.width*img.height;if(pixels>39000000)throw Error('Reduce picture sizes to fit this device.');map[id]=img
 }
 project=p;images=map;index=-1;audio.removeAttribute('src');if(p.audio)audio.src=p.audio;audio.load()
 $('list').replaceChildren(...p.scenes.map((s,i)=>new Option((i+1)+' · '+s.title,i)))
 timing();draw(0);msg(p.name+' · '+p.scenes.length+' scenes'+(p.audio?' · Soundtrack':' · Silent'))
}
async function raw(files){
 const text=files.find(f=>/\.(fountain|txt)$/i.test(f.name)),pics=files.filter(f=>/^image\//.test(f.type)).sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}))
 if(!text)throw Error('Select a screenplay and numbered pictures together.')
 const parts=(await text.text()).replaceAll('\r','').split(/^(?=\.?INT\.|EXT\.|INTERCUT WITH|\.ILLUSTRATED|MONTAGE - )/m).filter(x=>/^(\.?INT\.|EXT\.|INTERCUT WITH|\.ILLUSTRATED|MONTAGE - )/.test(x))
 if(!parts.length||parts.length!==pics.length)throw Error(parts.length+' scenes and '+pics.length+' pictures. Supply one per scene.')
 const art={},sound=files.find(f=>/^audio\//.test(f.type))
 for(const [i,pic] of pics.entries())art[i]=await fileData(pic)
 return {name:text.name,art,audio:sound?await fileData(sound):null,scenes:parts.map((script,i)=>({title:script.split('\n')[0],script,duration:6,shots:[{at:0,art:i}]}))}
}
for(const id of ['open','raw','replace'])$(id).onchange=async e=>{
 const files=[...e.target.files];e.target.value='';if(!files.length)return
 stop();try{
  if(files.reduce((n,f)=>n+f.size,0)>64000000)throw Error('Use files under 64 MB combined.')
  if(id==='replace'){
   if(!project)return
   const key='edit'+index,src=await fileData(files[0]),p={...project,art:{...project.art,[key]:src},scenes:project.scenes.slice()},time=pos
   p.scenes[index]={...p.scenes[index],shots:[{at:0,art:key}],fx:'board'};await load(p);draw(time)
  }else await load(id==='raw'?await raw(files):JSON.parse(await files[0].text()))
 }catch(err){msg(err.message)}
}
async function save(blob,name){
 const plugins=window.Capacitor?.Plugins
 if(plugins?.Filesystem&&plugins.Share){
  const data=(await fileData(blob)).split(',')[1],path=Date.now()+'-'+name
  const f=await plugins.Filesystem.writeFile({path,data,directory:'CACHE'})
  await plugins.Share.share({title:name,files:[f.uri]});return
 }
 if(download)URL.revokeObjectURL(download)
 const a=document.createElement('a');download=URL.createObjectURL(blob);a.href=download;a.download=name;a.textContent='Save '+name;$('result').replaceChildren(a);a.click()
}
function lock(active){
 for(const id of ['files','edit','prev','next','one','all','play','seek','subs'])$(id).disabled=active
 $('stop').disabled=!active
}
function stop(){
 cancelAnimationFrame(frame);running=false;audio.pause();
 if(recorder?.state==='recording')recorder.stop()
 else lock(false)
 stream?.getTracks().forEach(t=>t.stop());stream=null
}
function tick(){
 if(!running)return
 const t=project.audio?audio.currentTime:base+(performance.now()-started)/1000
 if(t>=limit||project.audio&&audio.ended){draw(Math.max(base,limit-.001));stop();return}
 draw(t);frame=requestAnimationFrame(tick)
}
async function start(mode){
 if(!project||running)return
 lock(true);running=true
 try{
  const s=project.scenes[index];base=mode==='one'?s.start:mode==='all'||pos>=total-.01?0:pos
  limit=mode==='one'?s.start+s.duration:total;draw(base)
  if(project.audio){
   if(!ac){ac=new AudioContext();track=ac.createMediaElementSource(audio);track.connect(ac.destination)}
   await ac.resume();audio.currentTime=base
  }
  if(mode){
   stream=canvas.captureStream(24)
   let dest
   if(project.audio){dest=ac.createMediaStreamDestination();track.connect(dest);stream.addTrack(dest.stream.getAudioTracks()[0])}
   const chunks=[];let bytes=0,failed=false
   recorder=new MediaRecorder(stream,{videoBitsPerSecond:limit-base>240?330000:950000,audioBitsPerSecond:64000})
   const ext=recorder.mimeType.includes('mp4')?'mp4':'webm',name=(mode==='one'?'Scene-'+(index+1):'Movie')+'.'+ext
   recorder.ondataavailable=e=>{bytes+=e.data.size;if(bytes>40000000){failed=true;stop()}else chunks.push(e.data)}
   recorder.onerror=()=>{failed=true;stop()}
   recorder.onstop=async()=>{
    const type=recorder.mimeType;recorder=null;if(dest)track.disconnect(dest)
    try{if(failed||!bytes)throw Error('Recording failed or exceeded 40 MB. Export one scene at a time.')
     await save(new Blob(chunks,{type}),name);msg('Recording ready · '+name)
    }catch(e){msg(e.message)}finally{lock(false)}
   }
   recorder.start(500)
  }
  if(project.audio)await audio.play()
  started=performance.now();msg(mode?'Recording…':'Playing');tick()
 }catch(e){stop();msg(e.message)}
}
$('seek').oninput=()=>draw(+$('seek').value)
$('list').onchange=()=>draw(project.scenes[$('list').selectedIndex].start)
for(const [id,d] of [['prev',-1],['next',1]])$(id).onclick=()=>project&&draw(project.scenes[index+d]?.start??pos)
$('sec').onchange=()=>{if(project){project.scenes[index].duration=Math.max(.25,Math.min(3600,+$('sec').value));timing();index=-1;draw(pos)}}
$('script').oninput=()=>{if(project)project.scenes[index].script=$('script').value}
$('fx').onchange=()=>{if(project){project.scenes[index].fx=$('fx').value;draw(pos)}}
$('subs').onchange=()=>draw(pos)
$('save').onclick=()=>project&&save(new Blob([JSON.stringify(project)],{type:'application/json'}),'Scenes.json').catch(e=>msg(e.message))
$('play').onclick=()=>start('');$('one').onclick=()=>start('one');$('all').onclick=()=>start('all');$('stop').onclick=()=>{stop();msg('Stopped')}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)stop()})
line('THE WORD   /   SCENE STUDIO',280,32)
