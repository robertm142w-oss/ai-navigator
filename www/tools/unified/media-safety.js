// Conservative A17 working-set limits. Originals are never modified.
export const MEDIA_LIMITS=Object.freeze({clips:24,bytes:128*1024*1024,imageBytes:12*1024*1024,imagePixels:16_000_000,previewPixels:1280*720,videoPixels:1920*1080,exportBytes:32*1024*1024,audioBytes:16*1024*1024});
export function callBounded(label,fn,ms=15000,options={}){
  if(globalThis.WordSafety)return globalThis.WordSafety.call(label,fn,ms,options);
  return new Promise((resolve,reject)=>{
    let done=false;const timer=setTimeout(()=>{if(done)return;done=true;try{Promise.resolve(options.onTimeout?.()).catch(()=>{});}catch{}reject(Error(label+' timed out.'));},ms);
    Promise.resolve().then(fn).then(v=>{if(done){try{options.onLateResolve?.(v);}catch{}return;}done=true;clearTimeout(timer);resolve(v);},e=>{if(!done){done=true;clearTimeout(timer);reject(e);}});
  });
}
export function assertPixels(w,h,limit){
  if(!Number.isFinite(w)||!Number.isFinite(h)||w<1||h<1||w*h>limit)throw Error('Media resolution exceeds this device’s safe editing limit.');
}
export function imageDimensions(bytes){
  const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  const d=new DataView(b.buffer,b.byteOffset,b.byteLength);
  if(b.length>=24&&d.getUint32(0)===0x89504e47&&d.getUint32(4)===0x0d0a1a0a)return [d.getUint32(16),d.getUint32(20)];
  if(b.length>=12&&b[0]===0xff&&b[1]===0xd8){
    for(let i=2;i+9<b.length;){
      if(b[i++]!==0xff)break;while(i<b.length&&b[i]===0xff)i++;const marker=b[i++];
      if(marker===0xda||marker===0xd9)break;if(marker===0xd8||marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      if(i+2>b.length)break;const len=d.getUint16(i);if(len<2||i+len>b.length)break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&len>=7)return [d.getUint16(i+5),d.getUint16(i+3)];
      i+=len;
    }
  }
  if(b.length>=10&&String.fromCharCode(...b.slice(0,3))==='GIF')return [d.getUint16(6,true),d.getUint16(8,true)];
  if(b.length>=30&&String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP'){
    const kind=String.fromCharCode(...b.slice(12,16));
    if(kind==='VP8X')return [1+b[24]+(b[25]<<8)+(b[26]<<16),1+b[27]+(b[28]<<8)+(b[29]<<16)];
    if(kind==='VP8 '&&b[23]===0x9d&&b[24]===1&&b[25]===0x2a)return [d.getUint16(26,true)&0x3fff,d.getUint16(28,true)&0x3fff];
    if(kind==='VP8L'&&b[20]===0x2f){const packed=d.getUint32(21,true);return [1+(packed&0x3fff),1+((packed>>>14)&0x3fff)];}
  }
  return null;
}
export async function preflight(file,clips,usedBytes){
  if(clips>=MEDIA_LIMITS.clips)throw Error('Timeline is full. Remove a clip before adding another.');
  if(!file.size||usedBytes+file.size>MEDIA_LIMITS.bytes)throw Error('Timeline media limit reached. Remove a clip or choose a smaller file.');
  if(file.type.startsWith('image/')){
    if(file.size>MEDIA_LIMITS.imageBytes)throw Error('Choose an image under 12 MB.');
    if(!/^image\/(jpeg|png|gif|webp)$/.test(file.type))throw Error('Use JPEG, PNG, GIF or WebP for safe image editing.');
    const dimensions=imageDimensions(await file.slice(0,1024*1024).arrayBuffer());
    if(!dimensions)throw Error('Could not verify image dimensions safely. Choose a standard photo.');
    assertPixels(...dimensions,MEDIA_LIMITS.imagePixels);
  }
}
