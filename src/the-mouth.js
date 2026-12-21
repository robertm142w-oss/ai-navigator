/*!
 * The Mouth — interactive 3D logo component
 * Plain WebGL, zero dependencies, works fully offline.
 *
 * Usage:
 *   const mouth = TheMouth.create('#mouth', { preset: 'cobalt' });
 *   mouth.on('permissions', () => openPermissions());
 *   mouth.on('voice',       () => startVoiceCommand());
 *   mouth.on('map',         () => openMap());
 *   mouth.on('listen',      () => startListening());
 *   mouth.on('earth',       () => openNavigation());
 *   mouth.on('ready',       () => showApp());   // intro finished
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- presets
  var PRESETS = {
    cobalt:   { color: '#1a2fe0', glow: '#4d8dff', gloss: 0.65, label: 'Cobalt' },
    emerald:  { color: '#0f5c2c', glow: '#3ddc84', gloss: 0.35, label: 'Emerald' },
    obsidian: { color: '#101218', glow: '#3fa7ff', gloss: 0.95, label: 'Obsidian' },
    ember:    { color: '#b4210f', glow: '#ff8a1f', gloss: 0.55, label: 'Ember' },
    gold:     { color: '#b9861a', glow: '#ffe08a', gloss: 0.85, label: 'Gold' },
    pearl:    { color: '#d9def0', glow: '#8fb4ff', gloss: 0.75, label: 'Pearl' },
    violet:   { color: '#5b1fd1', glow: '#d36bff', gloss: 0.6,  label: 'Violet' }
  };

  var DEFAULTS = {
    preset: 'cobalt',
    color: null,             // '#rrggbb' overrides preset color
    glow: null,              // '#rrggbb' overrides preset glow
    gloss: null,             // 0..1
    glowAmount: 1.0,         // strength of the glowing face rim
    background: 'studio',    // 'studio' (dark backdrop) or 'transparent'
    shadow: true,
    intro: true,             // play the opening animation on start
    tilt: true,              // react to phone tilt
    haptics: true,           // short vibration on gestures
    idle: true,              // gentle floating when untouched
    swipeThreshold: 45,      // px a finger must travel to count as a swipe
    flickVelocity: 1.1,      // px/ms; a faster upward swipe = Earth morph
    depthMin: -6,            // furthest it can be pushed back
    depthMax: 2.2,           // closest it can be pulled forward
    depthReturn: true,       // drift back to rest after push/pull
    maxPixelRatio: 1.5,      // render resolution cap (battery/perf)
    maxFps: 0,               // 0 = display rate; e.g. 30 for battery saver
    input: 'internal',       // 'external': a controller (src/orb-stage.js) feeds pointer events via mouth.pointer
    unit: null,              // function(cssWidth, cssHeight) -> CSS px per world unit (full-screen stage); null = min(w, h)
    actions: {               // gesture -> event name
      up: 'permissions',
      down: 'voice',
      left: 'map',
      right: 'listen',
      flickUp: 'earth'
    }
  };

  // ---------------------------------------------------------------- shaders
  var VERT = 'attribute vec2 aPos;void main(){gl_Position=vec4(aPos,0.0,1.0);}';

  var FRAG = [
    'precision highp float;',
    'uniform vec2 uRes;uniform float uTime;',
    'uniform mat3 uRot;uniform vec3 uPos;uniform float uScale;',
    'uniform float uMorph,uHorn,uGlowAmt,uGloss,uBg,uShadow;',
    'uniform vec3 uColor,uGlow;',
    'uniform float uUnit,uFloor,uLens;',

    'float smin(float a,float b,float k){float h=clamp(0.5+0.5*(b-a)/k,0.0,1.0);return mix(b,a,h)-k*h*(1.0-h);}',
    'float smax(float a,float b,float k){return -smin(-a,-b,k);}',

    // 2D outline of the carved face: two eye lobes (making the V brow) + scalloped bottom
    'float face(vec2 p){',
    '  vec2 a=(p-vec2(-0.36,0.10))/vec2(0.40,0.50);',
    '  vec2 b=(p-vec2( 0.36,0.10))/vec2(0.40,0.50);',
    '  float e=min(length(a)-1.0,length(b)-1.0)*0.40;',
    '  vec2 cm=(p-vec2(0.0,-0.12))/vec2(0.55,0.36);',
    '  e=smin(e,(length(cm)-1.0)*0.36,0.03);',
    '  float c1=length(p-vec2(-0.47,-0.36))-0.24;',
    '  float c2=length(p-vec2( 0.00,-0.39))-0.24;',
    '  float c3=length(p-vec2( 0.47,-0.36))-0.24;',
    '  return min(e,min(c1,min(c2,c3)));',
    '}',

    // face outline scaled to sit inside a rim, tapering inward as it goes deeper
    'float faceAt(vec3 p){float s=1.12+0.30*max(0.95-p.z,0.0);return face(p.xy*s)/s;}',
    'float sdRoundCone(vec3 p,float r1,float r2,float h){',
    '  float b=(r1-r2)/h;float a=sqrt(1.0-b*b);',
    '  vec2 q=vec2(length(p.xz),p.y);float k=dot(q,vec2(-b,a));',
    '  if(k<0.0)return length(q)-r1;',
    '  if(k>a*h)return length(q-vec2(0.0,h))-r2;',
    '  return dot(q,vec2(a,b))-r1;',
    '}',

    'float horn(vec3 p,float g){',
    '  p.x=abs(p.x);',
    '  vec3 q=p-vec3(0.50,0.62,-0.05);',
    '  float an=0.58;',
    '  float ly=dot(q.xy,vec2(sin(an),cos(an)));',
    '  float lx=dot(q.xy,vec2(cos(an),-sin(an)));',
    '  float yy=max(ly,0.0);lx+=0.95*yy*yy;',
    '  float h=0.74*g;',
    '  return sdRoundCone(vec3(lx,ly,q.z),0.28*g,0.014,h)*0.65;',
    '}',

    'float ring(vec3 p,float rb){',
    '  vec3 q=p-vec3(0.0,0.17,0.80);q.y=-q.y;q.x=abs(q.x);',
    '  vec2 sc=vec2(sin(2.35),cos(2.35));float ra=0.12;',
    '  float k=(sc.y*q.x>sc.x*q.y)?dot(q.xy,sc):length(q.xy);',
    '  return sqrt(max(dot(q,q)+ra*ra-2.0*ra*k,0.0))-rb;',
    '}',

    'float map(vec3 pw){',
    '  vec3 p=uRot*((pw-uPos)/uScale);',
    '  float m=smoothstep(0.0,0.75,uMorph);',
    '  float d=length(p)-1.0;',
    '  float depth=mix(0.30,1.08,m);',
    '  float cav=max(faceAt(p),depth-p.z);',
    '  d=smax(d,-cav,0.035);',
    '  float rb=0.042*(1.0-m);',
    '  if(rb>0.002)d=smin(d,ring(p,rb),0.025);',
    '  float hg=uHorn*(1.0-m);',
    '  if(hg>0.06)d=smin(d,horn(p,hg),0.09);',
    '  return d*uScale;',
    '}',

    'vec3 calcNormal(vec3 p){',
    '  vec2 e=vec2(0.0012,-0.0012)*uScale;',
    '  return normalize(e.xyy*map(p+e.xyy)+e.yyx*map(p+e.yyx)+e.yxy*map(p+e.yxy)+e.xxx*map(p+e.xxx));',
    '}',

    'float calcAO(vec3 p,vec3 n){',
    '  float o=0.0,s=1.0;',
    '  for(int i=0;i<5;i++){float h=(0.015+0.14*float(i)/4.0)*uScale;o+=(h-map(p+n*h))*s;s*=0.85;}',
    '  return clamp(1.0-2.2*o/uScale,0.0,1.0);',
    '}',

    // procedural Earth (no textures, works offline)
    'float hash(vec3 p){p=fract(p*0.3183099+0.1);p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}',
    'float noise(vec3 x){vec3 i=floor(x);vec3 f=fract(x);f=f*f*(3.0-2.0*f);',
    '  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),',
    '             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}',
    'float fbm(vec3 p){float a=0.5,s=0.0;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+vec3(1.7,9.2,3.1);a*=0.5;}return s;}',
    'vec3 earth(vec3 n,out float wet){',
    '  float h=fbm(n*2.1+vec3(3.0));',
    '  float land=smoothstep(0.50,0.525,h);',
    '  vec3 ocean=mix(vec3(0.004,0.02,0.09),vec3(0.01,0.08,0.22),smoothstep(0.30,0.50,h));',
    '  vec3 green=vec3(0.04,0.16,0.035);vec3 dry=vec3(0.32,0.24,0.10);',
    '  float lat=abs(n.y);',
    '  vec3 lc=mix(green,dry,smoothstep(0.56,0.66,h)*smoothstep(0.7,0.2,lat));',
    '  vec3 c=mix(ocean,lc,land);',
    '  float ice=smoothstep(0.80,0.86,lat+(h-0.5)*0.25);',
    '  c=mix(c,vec3(0.8),ice);',
    '  float cl=smoothstep(0.56,0.78,fbm(n*3.3+vec3(uTime*0.015,0.0,0.0)));',
    '  c=mix(c,vec3(0.85),cl*0.65);',
    '  wet=(1.0-land)*(1.0-cl)*(1.0-ice);',
    '  return c;',
    '}',

    'void main(){',
    '  vec2 uv=(gl_FragCoord.xy-0.5*uRes)/uUnit;',
    '  vec3 ro=vec3(0.0,0.0,5.0*uLens);vec3 rd=normalize(vec3(uv,-1.6*uLens));',
    '  float t=-1.0;',
    '  vec3 oc=ro-uPos;float br=2.0*uScale;float b=dot(oc,rd);float c=dot(oc,oc)-br*br;float disc=b*b-c;',
    '  if(disc>0.0){',
    '    float sq=sqrt(disc);float tt=max(-b-sq,0.0);float tmax=-b+sq;',
    '    for(int i=0;i<110;i++){float d=map(ro+rd*tt);if(d<0.0007*tt/uLens){t=tt;break;}tt+=d*0.9;if(tt>tmax)break;}',
    '  }',
    // backdrop + floor shadow (display space)
    '  vec3 bg=mix(vec3(0.20),vec3(0.115),clamp(length(uv*vec2(0.9,1.1))*1.15,0.0,1.0));',
    '  float sh=0.0;',
    '  if(uShadow>0.5&&rd.y<0.0){',
    '    float tf=(uFloor-ro.y)/rd.y;vec3 fp=ro+rd*tf;',
    '    vec2 dd=(fp.xz-uPos.xz)/(uScale*1.05);',
    '    float hgt=max(uPos.y-uFloor,0.0)/uScale;',
    '    sh=0.6*exp(-dot(dd,dd)*1.8)*clamp(1.45-0.35*hgt,0.0,1.0);',
    '  }',
    '  if(t<0.0){',
    '    if(uBg>0.5){gl_FragColor=vec4(bg*(1.0-sh),1.0);}else{gl_FragColor=vec4(0.0,0.0,0.0,sh);}',
    '    return;',
    '  }',
    '  vec3 p=ro+rd*t;vec3 n=calcNormal(p);',
    '  vec3 lp=uRot*((p-uPos)/uScale);',
    '  float ao=calcAO(p,n);',
    '  float inCav=step(faceAt(lp),-0.02)*smoothstep(0.6,0.35,lp.z)*(1.0-smoothstep(0.0,0.75,uMorph));',
    '  ao=mix(ao,1.0,inCav);',
    '  float m=smoothstep(0.0,0.75,uMorph);',
    '  float em=smoothstep(0.35,1.0,uMorph);',
    '  vec3 alb=uColor;float wet=0.0;',
    '  if(em>0.0){vec3 ec=earth(normalize(lp),wet);alb=mix(alb,ec,em);}',
    '  float gloss=mix(uGloss,0.55,em);',
    '  vec3 L=normalize(vec3(-0.45,0.85,0.65));',
    '  vec3 V=-rd;vec3 H=normalize(L+V);',
    '  float dif=max(dot(n,L),0.0);',
    '  float back=max(dot(n,normalize(vec3(0.6,0.2,-0.8))),0.0);',
    '  float spe=pow(max(dot(n,H),0.0),mix(12.0,140.0,gloss))*mix(0.08,1.4,gloss);',
    '  spe*=mix(1.0,wet*1.2+0.1,em);',
    '  float fre=pow(1.0-max(dot(n,V),0.0),3.0);',
    '  vec3 R=reflect(rd,n);',
    '  vec3 env=mix(vec3(0.01),vec3(0.55),smoothstep(-0.3,0.9,R.y));',
    '  vec3 col=alb*(0.10+1.05*dif+0.25*back)*ao;',
    '  col+=alb*0.25*max(n.y*0.5+0.5,0.0)*ao;',
    '  col+=env*fre*mix(0.15,0.7,gloss)*ao*(1.0-0.6*em);',
    '  col+=vec3(spe)*ao;',
    '  float fl=faceAt(lp);',
    '  float lm=1.0-m;',
    // inside of the carved face is shadowed
    '  float inside=step(fl,-0.01)*smoothstep(0.92,0.40,lp.z)*lm;',
    '  col*=mix(1.0,0.13,inside);',
    // glowing rim around the face opening
    '  float edge=exp(-abs(fl)*45.0)*smoothstep(0.30,0.85,lp.z)*lm;',
    '  col+=uGlow*edge*0.55*uGlowAmt;',
    '  col+=uGlow*fre*0.18*uGlowAmt*lm;',
    // Earth atmosphere
    '  col+=vec3(0.15,0.40,1.0)*pow(1.0-max(dot(n,V),0.0),2.2)*0.9*em;',
    '  col=col/(1.0+col*0.35);',
    '  col=pow(max(col,0.0),vec3(1.0/2.2));',
    '  gl_FragColor=vec4(col,1.0);',
    '}'
  ].join('\n');

  // ---------------------------------------------------------------- helpers
  function hexToLinear(hex) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h.replace(/(.)/g, '$1$1');
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) {
      return Math.pow(v / 255, 2.2);
    });
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  var EASE = {
    linear: function (t) { return t; },
    outCubic: function (t) { return 1 - Math.pow(1 - t, 3); },
    inOutCubic: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    outBack: function (t) { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
  };

  function Spring(v, k, c) { this.v = v; this.t = v; this.vel = 0; this.k = k; this.c = c; }
  Spring.prototype.step = function (dt) {
    var f = (this.t - this.v) * this.k - this.vel * this.c;
    this.vel += f * dt; this.v += this.vel * dt;
  };

  // ---------------------------------------------------------------- component
  function TheMouth(container, options) {
    if (typeof container === 'string') container = document.querySelector(container);
    if (!container) throw new Error('TheMouth: container not found');
    this.container = container;
    this.opts = Object.assign({}, DEFAULTS, options || {});
    this.opts.actions = Object.assign({}, DEFAULTS.actions, (options || {}).actions || {});
    this._listeners = {};
    this._tweens = [];
    this._pointers = new Map();
    this._anim = { spinYaw: 0, spinPitch: 0, morph: 0, horn: 1, pop: 0, flash: 0 };
    this.mode = 'idle';
    this.state = 'logo';          // 'logo' | 'busy' | 'earth'
    this._earthSpin = 0; this._earthVel = 0.25;
    this._tilt = { x: 0, y: 0, base: null };
    this._reduced = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.yaw = new Spring(0, 90, 13);
    this.pitch = new Spring(0, 90, 13);
    this.offX = new Spring(0, 70, 12);
    this.offY = new Spring(0, 70, 12);
    this.depth = new Spring(0, 40, 10);
    // External pose (full-screen stage): added on top of the orb's own springs and animations.
    this.pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1, floor: null };
    this._frameHooks = [];

    this._applyLook();
    try { this._initGL(); } catch (error) {
      this.destroy();
      throw error;
    }
    if (!this.gl) {
      this.destroy();
      throw new Error('WebGL context unavailable');
    }
    this._bind();
    this._t0 = performance.now();
    this._last = this._t0;
    this._running = true;
    if (this.opts.intro) this.playIntro();
    else { var self = this; setTimeout(function () { self._emit('ready'); }, 0); }
    this._loop = this._loop.bind(this);
    this._raf = requestAnimationFrame(this._loop);
  }

  TheMouth.prototype._applyLook = function () {
    var p = PRESETS[this.opts.preset] || PRESETS.cobalt;
    this._color = hexToLinear(this.opts.color || p.color);
    this._glow = hexToLinear(this.opts.glow || p.glow);
    this._gloss = this.opts.gloss != null ? this.opts.gloss : p.gloss;
  };

  TheMouth.prototype._initGL = function () {
    var c = document.createElement('canvas');
    c.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;';
    this.container.appendChild(c);
    this.canvas = c;
    var gl = c.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'default' }) ||
             c.getContext('experimental-webgl');
    if (!gl) { this._emit('unsupported'); console.warn('TheMouth: WebGL unavailable'); return; }
    this.gl = gl;
    function sh(type, src) {
      var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('TheMouth shader: ' + gl.getShaderInfoLog(s));
      return s;
    }
    var prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, global.WordFace ? global.WordFace.shader(FRAG,true) : FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('TheMouth link: ' + gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    this.face = global.WordFace?.bind(gl,prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    var names = ['uRes', 'uTime', 'uRot', 'uPos', 'uScale', 'uMorph', 'uHorn', 'uGlowAmt', 'uGloss', 'uBg', 'uShadow', 'uColor', 'uGlow', 'uUnit', 'uFloor', 'uLens'];
    for (var i = 0; i < names.length; i++) this.u[names[i]] = gl.getUniformLocation(prog, names[i]);
    this._resize();
  };

  TheMouth.prototype._resize = function () {
    if(this._releasedBackingStore || !this.gl)return;
    var dpr = Math.min(global.devicePixelRatio || 1, this.opts.maxPixelRatio);
    var w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    var h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    var cap = Math.min(1, Math.sqrt(2500000 / (w * h)));
    w = Math.max(1, Math.floor(w * cap)); h = Math.max(1, Math.floor(h * cap));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
      this.gl.viewport(0, 0, w, h);
    }
  };

  // ---------------------------------------------------------------- events
  TheMouth.prototype.on = function (name, fn) {
    (this._listeners[name] = this._listeners[name] || []).push(fn); return this;
  };
  TheMouth.prototype.off = function (name, fn) {
    var l = this._listeners[name]; if (!l) return this;
    this._listeners[name] = fn ? l.filter(function (f) { return f !== fn; }) : []; return this;
  };
  TheMouth.prototype._emit = function (name, detail) {
    var self = this;
    (this._listeners[name] || []).forEach(function (f) { try { f(detail || {}, self); } catch (e) { console.error(e); } });
    (this._listeners['*'] || []).forEach(function (f) { try { f(name, detail || {}, self); } catch (e) { console.error(e); } });
    try { this.container.dispatchEvent(new CustomEvent('mouth:' + name, { detail: detail || {} })); } catch (e) { /* old webview */ }
  };
  TheMouth.prototype._buzz = function (ms) {
    if (this.opts.haptics && navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) {} }
  };

  // ---------------------------------------------------------------- tweens
  TheMouth.prototype._tween = function (key, to, dur, ease, delay, done) {
    var self = this;
    this._tweens = this._tweens.filter(function (tw) { return tw.key !== key; });
    // 'from' is captured when the tween actually starts (supports delays)
    this._tweens.push({ key: key, from: delay ? null : self._anim[key], to: to, start: performance.now() + (delay || 0),
      dur: Math.max(1, dur), ease: EASE[ease || 'outCubic'], done: done });
  };
  TheMouth.prototype._runTweens = function (now) {
    var list = this._tweens, keep = [];
    this._tweens = []; // callbacks may add new tweens here
    for (var i = 0; i < list.length; i++) {
      var tw = list[i];
      if (now < tw.start) { keep.push(tw); continue; }
      if (tw.from === null) tw.from = this._anim[tw.key];
      var k = clamp((now - tw.start) / tw.dur, 0, 1);
      this._anim[tw.key] = tw.from + (tw.to - tw.from) * tw.ease(k);
      if (k >= 1) { if (tw.done) tw.done(); } else keep.push(tw);
    }
    var added = this._tweens;
    var keys = added.map(function (tw) { return tw.key; });
    this._tweens = keep.filter(function (tw) { return keys.indexOf(tw.key) < 0; }).concat(added);
  };

  // ---------------------------------------------------------------- public animations
  TheMouth.prototype.playIntro = function () {
    var self = this;
    var fast = this._reduced ? 0.35 : 1;
    this.state = 'busy';
    this.depth.v = -28; this.depth.t = 0; this.depth.k = 20; this.depth.c = 6.5; this.depth.vel = 0;
    this._anim.spinYaw = -Math.PI * 4; this._anim.horn = 0.0; this._anim.morph = 0; this._anim.flash = 0;
    this._tween('spinYaw', 0, 1700 * fast, 'outCubic');
    this._tween('horn', 1, 650 * fast, 'outBack', 1050 * fast);
    this._tween('flash', 1, 220 * fast, 'outCubic', 1500 * fast, function () {
      self._tween('flash', 0, 600, 'outCubic');
    });
    setTimeout(function () {
      self.depth.k = 40; self.depth.c = 10;
      self.state = 'logo';
      self._buzz(18);
      self._emit('ready');
    }, 2000 * fast);
  };

  TheMouth.prototype.toEarth = function () {
    if (this.state === 'earth') return;
    var self = this;
    this.state = 'busy';
    this._buzz([10, 40, 10, 40, 25]);
    this._emit('morphstart', { to: 'earth' });
    this._tween('spinPitch', -Math.PI * 4, 1500, 'inOutCubic', 0, function () { self._anim.spinPitch = 0; });
    this._tween('spinYaw', Math.PI * 6, 1700, 'inOutCubic', 0, function () { self._anim.spinYaw = 0; });
    this._tween('morph', 1, 1100, 'inOutCubic', 350);
    this.pitch.t = 0; this.yaw.t = 0;
    setTimeout(function () {
      self.state = 'earth'; self._earthVel = 0.25;
      self._emit('earth', { gesture: 'flickUp' });
    }, 1750);
  };

  TheMouth.prototype.toLogo = function () {
    if (this.state !== 'earth') return;
    var self = this;
    this.state = 'busy';
    this._buzz(15);
    this._tween('spinYaw', -Math.PI * 2, 1100, 'inOutCubic', 0, function () { self._anim.spinYaw = 0; });
    this._tween('morph', 0, 900, 'inOutCubic', 100);
    setTimeout(function () {
      self._earthSpin = 0; self.state = 'logo'; self._emit('logo');
    }, 1150);
  };

  TheMouth.prototype.trigger = function (dir) {
    // dir: 'up' | 'down' | 'left' | 'right' | 'flickUp'
    if (dir === 'flickUp') return this.toEarth();
    if (this.state !== 'logo') return;
    var self = this, name = this.opts.actions[dir];
    this.state = 'busy';
    this._buzz(12);
    var done = function () { self.state = 'logo'; if (name) self._emit(name, { gesture: dir }); };
    var TAU = Math.PI * 2;
    if (dir === 'left' || dir === 'right') {
      var s = dir === 'right' ? 1 : -1;
      this._tween('spinYaw', s * TAU, 650, 'outBack', 0, function () { self._anim.spinYaw = 0; done(); });
    } else {
      var s2 = dir === 'up' ? -1 : 1;
      this._tween('spinPitch', s2 * TAU, 650, 'outBack', 0, function () { self._anim.spinPitch = 0; done(); });
    }
    this._emit('swipe', { direction: dir, action: name });
  };

  TheMouth.prototype.setPreset = function (name) { this.opts.preset = name; this.opts.color = this.opts.glow = this.opts.gloss = null; this._applyLook(); };
  TheMouth.prototype.setColor = function (color, glow, gloss) {
    if (color) this.opts.color = color; if (glow) this.opts.glow = glow; if (gloss != null) this.opts.gloss = gloss;
    this._applyLook();
  };
  TheMouth.prototype.setMode = function (mode) { this.mode = mode || 'idle'; }; // 'idle' | 'listening' | 'thinking'
  TheMouth.prototype.setDepth = function (z) { this.depth.t = clamp(z, this.opts.depthMin, this.opts.depthMax); };
  // ---- full-screen stage support (used by src/orb-stage.js)
  TheMouth.prototype.setPose = function (p) { for (var k in p) if (k in this.pose) this.pose[k] = p[k]; };
  TheMouth.prototype.onFrame = function (fn) { this._frameHooks.push(fn); return this; };
  // CSS px per world unit at the screen plane (perspective is applied by project/unproject)
  TheMouth.prototype.unitPx = function () {
    var w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    return this.opts.unit ? this.opts.unit(w, h) : Math.min(w, h);
  };
  // world (x, y, z) -> CSS px relative to the canvas, plus the orb's apparent radius at that depth
  TheMouth.prototype.project = function (x, y, z, scale) {
    var k = 1.6 / Math.max(0.2, 5 - z) * this.unitPx();
    return { x: this.canvas.clientWidth / 2 + x * k, y: this.canvas.clientHeight / 2 - y * k, r: k * (scale || 1) };
  };
  // CSS px on the canvas -> world (x, y) on the plane at depth z
  TheMouth.prototype.unproject = function (sx, sy, z) {
    var k = 1.6 / Math.max(0.2, 5 - z) * this.unitPx();
    return { x: (sx - this.canvas.clientWidth / 2) / k, y: -(sy - this.canvas.clientHeight / 2) / k };
  };
  TheMouth.prototype.setQuality = function (q) {
    if (q.maxPixelRatio) this.opts.maxPixelRatio = q.maxPixelRatio;
    if (q.maxFps != null) this.opts.maxFps = q.maxFps;
    if (this.gl) this._resize();
  };
  TheMouth.prototype.tap = function () {
    var self = this;
    this._tween('pop', 1, 380, 'linear', 0, function () { self._anim.pop = 0; });
    this._buzz(8);
    this._emit('tap');
  };
  TheMouth.prototype.flash = function (amount) {
    var self = this;
    this._tween('flash', amount || 0.6, 120, 'outCubic', 0, function () { self._tween('flash', 0, 420, 'outCubic'); });
  };

  TheMouth.prototype.pause = function () { this._running = false; this._releasedBackingStore=true; cancelAnimationFrame(this._raf); if(this.canvas){this.canvas.width=1;this.canvas.height=1;} };
  TheMouth.prototype.resume = function () {
    if (this._running || !this.gl) return;
    this._releasedBackingStore=false; this._resize(); this._running = true; this._last = performance.now(); this._raf = requestAnimationFrame(this._loop);
  };
  TheMouth.prototype.destroy = function () {
    this.pause();
    this._unbind && this._unbind();
    this.face?.dispose();
    var ext = this.gl && this.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext();
    this.gl = null;
    if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    this._listeners = {};
  };

  // ---------------------------------------------------------------- input
  TheMouth.prototype._bind = function () {
    var self = this, c = this.canvas, o = this.opts;
    var g = null; // current gesture

    function pinchDist() {
      var pts = Array.from(self._pointers.values());
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
    function down(e) {
      if (o.input !== 'external' && c.setPointerCapture) c.setPointerCapture(e.pointerId);
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      clearTimeout(self._returnTimer);
      if (self._pointers.size === 1) {
        g = { x0: e.clientX, y0: e.clientY, t0: performance.now(), pinch: false, samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }] };
      } else if (self._pointers.size === 2 && g) {
        g.pinch = true; g.pd = pinchDist(); self.depth.k = 60; self.depth.c = 12;
      }
    }
    function move(e) {
      if (!self._pointers.has(e.pointerId) || !g) return;
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (g.pinch && self._pointers.size >= 2) {
        var d = pinchDist();
        self.setDepth(self.depth.t + (d - g.pd) * 0.014);
        g.pd = d;
        self._emit('depth', { depth: self.depth.t });
        return;
      }
      var now = performance.now();
      g.samples.push({ x: e.clientX, y: e.clientY, t: now });
      while (g.samples.length > 2 && now - g.samples[0].t > 90) g.samples.shift();
      var dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      if (self.state === 'earth') {
        var last = g.samples[g.samples.length - 2];
        if (last) self._earthSpin += (e.clientX - last.x) * 0.008;
        self.pitch.t = clamp(dy * 0.004, -0.6, 0.6);
      } else if (self.state === 'logo') {
        self.yaw.t = clamp(dx * 0.006, -1.1, 1.1);
        self.pitch.t = clamp(dy * 0.006, -1.0, 1.0);
        self.offX.t = clamp(dx * 0.0012, -0.35, 0.35);
        self.offY.t = clamp(-dy * 0.0012, -0.35, 0.35);
      }
    }
    function up(e) {
      if (!self._pointers.has(e.pointerId)) return;
      self._pointers.delete(e.pointerId);
      if (self._pointers.size > 0) return;
      self.yaw.t = 0; self.pitch.t = 0; self.offX.t = 0; self.offY.t = 0;
      if (!g) return;
      var gg = g; g = null;
      if (gg.pinch) { scheduleReturn(); return; }
      var dx = e.clientX - gg.x0, dy = e.clientY - gg.y0, dist = Math.hypot(dx, dy);
      var s0 = gg.samples[0], s1 = gg.samples[gg.samples.length - 1];
      var dt = Math.max(1, s1.t - s0.t);
      var vx = (s1.x - s0.x) / dt, vy = (s1.y - s0.y) / dt;
      var elapsed = performance.now() - gg.t0;

      if (self.state === 'earth') {
        if (vy < -o.flickVelocity && Math.abs(dy) > Math.abs(dx)) self.toLogo();
        else self._earthVel = 0.25 + vx * 2.2;
        return;
      }
      if (self.state !== 'logo') return;
      if (dist < 12 && elapsed < 350) {
        self._tween('pop', 1, 380, 'linear', 0, function () { self._anim.pop = 0; });
        self._buzz(8);
        self._emit('tap');
        return;
      }
      if (dist < o.swipeThreshold) return;
      var dir;
      if (Math.abs(dx) > Math.abs(dy)) dir = dx > 0 ? 'right' : 'left';
      else dir = dy > 0 ? 'down' : 'up';
      if (dir === 'up' && -vy > o.flickVelocity) dir = 'flickUp';
      self.trigger(dir);
    }
    function scheduleReturn() {
      if (!o.depthReturn) return;
      clearTimeout(self._returnTimer);
      self._returnTimer = setTimeout(function () {
        self.depth.k = 7; self.depth.c = 4.5; self.depth.t = 0;
      }, 1400);
    }
    function wheel(e) {
      e.preventDefault();
      self.depth.k = 60; self.depth.c = 12;
      self.setDepth(self.depth.t - e.deltaY * 0.004);
      self._emit('depth', { depth: self.depth.t });
      scheduleReturn();
    }
    function orient(e) {
      if (!o.tilt || e.beta == null) return;
      if (!self._tilt.base) self._tilt.base = { b: e.beta, g: e.gamma };
      // slowly re-centre so holding the phone at any angle feels neutral
      self._tilt.base.b += (e.beta - self._tilt.base.b) * 0.01;
      self._tilt.base.g += (e.gamma - self._tilt.base.g) * 0.01;
      self._tilt.x = clamp((e.gamma - self._tilt.base.g) * 0.012, -0.3, 0.3);
      self._tilt.y = clamp((e.beta - self._tilt.base.b) * 0.012, -0.3, 0.3);
    }
    function vis() { if (document.hidden) self.pause(); else self.resume(); }

    var external = o.input === 'external';
    // With external input a controller decides which touches are the orb's classic gestures and feeds them here.
    this.pointer = { down: down, move: move, up: up };
    this.abortGesture = function () {
      g = null; self._pointers.clear();
      self.yaw.t = 0; self.pitch.t = 0; self.offX.t = 0; self.offY.t = 0;
    };
    if (!external) {
      c.addEventListener('pointerdown', down);
      c.addEventListener('pointermove', move);
      c.addEventListener('pointerup', up);
      c.addEventListener('pointercancel', up);
      c.addEventListener('wheel', wheel, { passive: false });
    }
    global.addEventListener('deviceorientation', orient);
    document.addEventListener('visibilitychange', vis);
    var ro = null, onRes = function () { self._resize(); };
    if (global.ResizeObserver) { ro = new ResizeObserver(onRes); ro.observe(this.container); }
    else global.addEventListener('resize', onRes);

    this._unbind = function () {
      if (!external) {
        c.removeEventListener('pointerdown', down);
        c.removeEventListener('pointermove', move);
        c.removeEventListener('pointerup', up);
        c.removeEventListener('pointercancel', up);
        c.removeEventListener('wheel', wheel);
      }
      global.removeEventListener('deviceorientation', orient);
      document.removeEventListener('visibilitychange', vis);
      if (ro) ro.disconnect(); else global.removeEventListener('resize', onRes);
    };
  };

  // ---------------------------------------------------------------- render loop
  function rotMatrix(yaw, pitch, roll) {
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    // M = Ry * Rx * Rz (object -> world), row-major
    var Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
    var Rx = [1, 0, 0, 0, cp, -sp, 0, sp, cp];
    var Rz = [cr, -sr, 0, sr, cr, 0, 0, 0, 1];
    return mul(mul(Ry, Rx), Rz);
  }
  function mul(a, b) {
    var r = new Array(9);
    for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++)
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
  }

  TheMouth.prototype._loop = function (now) {
    if (!this._running) return;
    this._raf = requestAnimationFrame(this._loop);
    if (this.opts.maxFps > 0 && now - this._last < 1000 / this.opts.maxFps - 2) return;
    var dt = Math.min(0.05, (now - this._last) / 1000); this._last = now;
    var t = (now - this._t0) / 1000;
    this._runTweens(now);
    // sub-step springs for stability
    for (var i = 0; i < 2; i++) {
      this.yaw.step(dt / 2); this.pitch.step(dt / 2); this.offX.step(dt / 2); this.offY.step(dt / 2); this.depth.step(dt / 2);
    }
    if (this.state === 'earth') {
      this._earthSpin += this._earthVel * dt;
      this._earthVel += (0.25 - this._earthVel) * Math.min(1, dt * 1.5);
    }
    for (var h = 0; h < this._frameHooks.length; h++) { try { this._frameHooks[h](dt, now, this); } catch (e) { console.error(e); } }
    var a = this._anim, idle = this.opts.idle && !this._reduced ? 1 : 0, P = this.pose;
    var yaw = this.yaw.v + a.spinYaw + this._tilt.x + this._earthSpin + idle * 0.12 * Math.sin(t * 0.6) + P.yaw;
    var pitch = this.pitch.v + a.spinPitch + this._tilt.y + idle * 0.05 * Math.sin(t * 0.8 + 1.0) + P.pitch;
    var roll = idle * 0.04 * Math.sin(t * 0.7 + 2.0) * (1 - a.morph) + P.roll;
    var M = rotMatrix(yaw, pitch, roll);
    var pop = Math.sin(Math.PI * a.pop) * 0.08;
    var scale = (1 + pop) * (P.scale || 1);
    var px = this.offX.v + P.x, py = this.offY.v + idle * 0.05 * Math.sin(t * 1.3) + P.y, pz = this.depth.v + P.z;

    var glow = this.opts.glowAmount * (1 + 1.6 * a.flash);
    if (this.mode === 'listening') glow *= 1.2 + 0.9 * Math.sin(t * 6.0);
    else if (this.mode === 'thinking') glow *= 1.0 + 0.6 * Math.sin(t * 2.5);

    var gl = this.gl, u = this.u;
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.uTime, t);
    gl.uniformMatrix3fv(u.uRot, false, new Float32Array(M)); // column-major of M^T == row-major M (inverse rotation)
    // Full-screen stage: a longer lens (camera and depth both scaled by k) keeps the orb round near the
    // screen edges, e.g. in landscape. Apparent size and position are unchanged: 1.6k / (5k - zk) = 1.6 / (5 - z).
    var lens = 1;
    if (this.opts.unit) lens = Math.max(1, Math.max(this.canvas.clientWidth, this.canvas.clientHeight) / 2 / this.unitPx() / 0.75);
    gl.uniform1f(u.uLens, lens);
    gl.uniform3f(u.uPos, px, py, pz * lens);
    gl.uniform1f(u.uScale, scale);
    gl.uniform1f(u.uMorph, a.morph);
    gl.uniform1f(u.uHorn, a.horn);
    gl.uniform1f(u.uGlowAmt, Math.max(0, glow));
    gl.uniform1f(u.uGloss, this._gloss);
    gl.uniform1f(u.uBg, this.opts.background === 'transparent' ? 0 : 1);
    gl.uniform1f(u.uShadow, this.opts.shadow ? 1 : 0);
    gl.uniform3fv(u.uColor, this._color);
    gl.uniform3fv(u.uGlow, this._glow);
    var dprUsed = this.canvas.width / Math.max(1, this.canvas.clientWidth);
    gl.uniform1f(u.uUnit, this.opts.unit ? this.unitPx() * dprUsed : Math.min(this.canvas.width, this.canvas.height));
    gl.uniform1f(u.uFloor, P.floor != null ? P.floor : -1.3);
    this.face?.update(this.mode);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  TheMouth.create = function (container, options) { return new TheMouth(container, options); };
  TheMouth.PRESETS = PRESETS;
  TheMouth.DEFAULTS = DEFAULTS;

  global.TheMouth = TheMouth;
  if (typeof module !== 'undefined' && module.exports) module.exports = TheMouth;
})(typeof window !== 'undefined' ? window : this);
