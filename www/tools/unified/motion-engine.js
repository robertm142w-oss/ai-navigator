// Gemini Animation Maker: pan, zoom and fades integrated into the existing
// timeline and export renderer, not a competing recorder or canvas.
export function drawMotion(ctx,canvas,image,w,h,direction,progress){
  const p=Math.max(0,Math.min(1,Number(progress)||0)), W=canvas.width,H=canvas.height;
  let scale=Math.min(W/w,H/h),dx=0,alpha=1;
  if(direction==='zoomIn')scale*=1+.15*p;
  if(direction==='zoomOut')scale*=1.15-.15*p;
  if(direction==='panLeft'||direction==='panRight'){
    scale=Math.max(W/w,H/h)*1.18;
    dx=(direction==='panLeft'?1:-1)*W*.08*(1-2*p);
  }
  if(direction==='fade')alpha=Math.min(1,p*5,(1-p)*5);
  ctx.save();
  try{ctx.globalAlpha=alpha;let dw=w*scale,dh=h*scale;ctx.drawImage(image,(W-dw)/2+dx,(H-dh)/2,dw,dh);}
  finally{ctx.restore();}
}
