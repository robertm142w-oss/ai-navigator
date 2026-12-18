// The same owner-provided surface is used on the gesture stage and during launch.
(function () {
  const artwork = new Image();
  artwork.src = new URL('mouth.webp', document.currentScript.src).href;
  window.WordFace = {
    shader(source, stage) {
      const unit = stage ? 'uUnit' : 'min(uRes.x,uRes.y)';
      const depth = stage ? 'uPos.z/uLens' : 'uPos.z';
      return source.replace(/void main\s*\(\s*\)/,'void drawEarth()') + `
uniform sampler2D uFace;
uniform float uVoice;
void main(){
  if(uMorph>=0.65){ drawEarth(); return; }
  float k=1.6/max(0.2,5.0-${depth});
  vec2 q=((gl_FragCoord.xy-0.5*uRes)/${unit}/k-uPos.xy)/uScale;
  q.y=-q.y;
  float tilt=uRot[0].z;
  q.x/=0.55+0.45*abs(uRot[0].x);
  q.y/=0.55+0.45*abs(uRot[1].y);
  vec2 uv=q*0.345+vec2(0.50,0.51);
  vec2 local=uv-vec2(0.5,0.548);
  float center=1.0-smoothstep(0.08,0.30,length(local));
  uv+=center*vec2(tilt,-uRot[1].z)*0.034;
  uv.y-=center*uVoice*0.008*sin(11.0*uTime);
  vec3 metal=texture2D(uFace,uv).rgb;
  float inside=1.0-smoothstep(0.405,0.498,max(abs(uv.x-0.5),abs(uv.y-0.5)));
  float arc=atan(local.y,local.x);
  float charge=pow(0.5+0.5*sin(4.0*arc-4.5*uTime+20.0*length(local)),4.0);
  float electric=smoothstep(0.09,0.50,metal.g-metal.r)*(1.0-smoothstep(0.24,0.29,length(local)));
  metal+=vec3(0.17,0.82,0.88)*electric*(0.36*charge+0.25*uVoice+max(0.0,uGlowAmt-1.0)*0.45);
  float fade=smoothstep(0.12,0.65,uMorph);
  vec4 face=vec4(metal*inside,inside);
  if(fade>0.0){drawEarth();gl_FragColor=mix(face,gl_FragColor,fade);}
  else gl_FragColor=face;
}`;
    },
    bind(gl,program) {
      const tex=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,17,23,255]));
      const voice=gl.getUniformLocation(program,'uVoice');
      let loaded=false;
      return {
        update(mode) {
          if(!loaded && artwork.naturalWidth && artwork.complete){
            gl.bindTexture(gl.TEXTURE_2D,tex);
            gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,artwork);
            loaded=true;
          }
          gl.uniform1f(voice, mode==='speaking'?1:mode==='listening'?0.7:mode==='thinking'?0.45:0);
        },
        dispose(){gl.deleteTexture(tex);}
      };
    }
  };
})();
