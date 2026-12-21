// Same-origin, device-local handoff. Never upload audio or overwrite prior clips.
const DB='asrm-voice-studio-handoff-v1', STORE='clips';
function open(){
  return new Promise((resolve,reject)=>{
    if(!globalThis.indexedDB)return reject(Error('Local clip storage unavailable.'));
    const r=indexedDB.open(DB,1);
    r.onupgradeneeded=()=>{const s=r.result.createObjectStore(STORE,{keyPath:'id'});s.createIndex('created','created');};
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Local clip storage is busy.'));
  });
}
async function transact(mode,operation){
  const db=await open();
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,mode);let value;
    tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Local storage transaction cancelled.'));
    try{operation(tx.objectStore(STORE),v=>{value=v;});}catch(e){tx.abort();reject(e);}
  });}finally{db.close();}
}
export async function saveClip(blob,name){
  if(!(blob instanceof Blob)||!blob.size||blob.size>16*1024*1024)throw Error('Invalid or oversized WAV clip.');
  const id=globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2);
  const record={id,name:String(name).slice(0,128),created:Date.now(),blob};
  await transact('readwrite',s=>s.add(record));return {id,name:record.name};
}
export function listClips(limit=30){
  return transact('readonly',(s,done)=>{
    const entries=[],r=s.index('created').openCursor(null,'prev');
    r.onsuccess=()=>{const c=r.result;if(!c||entries.length>=limit){done(entries);return;}const {id,name,created}=c.value;entries.push({id,name,created});c.continue();};
  });
}
export function readClip(id){return transact('readonly',(s,done)=>{const r=s.get(id);r.onsuccess=()=>done(r.result||null);});}
