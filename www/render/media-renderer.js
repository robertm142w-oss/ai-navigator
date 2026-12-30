/**
 * Module: word-media-renderer.js
 * Assignment: ASRM EXECUTE — WORD-RENDER-001 (Build 108 Candidate)
 * Owner: Robert Leroy Madrid (ASRM) — All rights & IP retained
 * Target: Samsung Galaxy A17 (SM-A176U, arm64-v8a, 4 GB RAM, Android 15–17 WebView)
 *
 * Complete zero-dependency WebGL 3D Orb ("THE MOUTH") renderer:
 * - Single-draw-call raymarched SDF pipeline (0 textures, 0 framebuffers, 1 vertex buffer)
 * - Preserves Robert's 3D Mouth design: metallic cobalt-cyan sphere, inward-curving horns,
 *   carved V-brow mouth cavity, nose/mouth ring, symmetrical lower teeth, oscillating uvula,
 *   and dual asynchronous electrical orbital rings
 * - Full animations: startup (intro), idle, listening, speaking, thinking, Earth morph,
 *   tap bounce, directional 360° flips, pinch depth, and pointer/gyro tilt
 * - Strict 2.0x DPR cap, 560–655 ms harmonic burst cleanup, WebGL context loss/restore,
 *   full resource deallocation, and functional 2D Canvas fallback
 */

export const PRESETS = {
  cobalt:   { color: '#1a2fe0', glow: '#00e5ff', gloss: 0.72, label: 'Cobalt' },
  emerald:  { color: '#0f5c2c', glow: '#3ddc84', gloss: 0.45, label: 'Emerald' },
  obsidian: { color: '#0a192f', glow: '#00e5ff', gloss: 0.92, label: 'Obsidian' },
  ember:    { color: '#b4210f', glow: '#ff8a1f', gloss: 0.58, label: 'Ember' },
  gold:     { color: '#b9861a', glow: '#ffe08a', gloss: 0.85, label: 'Gold' },
  pearl:    { color: '#d9def0', glow: '#8fb4ff', gloss: 0.75, label: 'Pearl' },
  violet:   { color: '#5b1fd1', glow: '#d36bff', gloss: 0.65, label: 'Violet' }
};

export const VERTEX_SHADER_SRC = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER_SRC = `
precision highp float;

uniform vec2 uRes;
uniform float uTime;
uniform mat3 uRot;
uniform vec3 uPos;
uniform float uScale;
uniform float uMorph;
uniform float uHorn;
uniform float uGlowAmt;
uniform float uGloss;
uniform float uBg;
uniform float uShadow;
uniform float uAudio;
uniform float uBurst;
uniform float uRingSpeed;
uniform vec3 uColor;
uniform vec3 uGlow;

const float FLOOR_Y = -1.3;

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

// 2D outline of the carved face: two eye lobes (V brow) + scalloped bottom
float face(vec2 p) {
  vec2 a = (p - vec2(-0.36, 0.10)) / vec2(0.40, 0.50);
  vec2 b = (p - vec2( 0.36, 0.10)) / vec2(0.40, 0.50);
  float e = min(length(a) - 1.0, length(b) - 1.0) * 0.40;
  vec2 cm = (p - vec2(0.0, -0.12)) / vec2(0.55, 0.36);
  e = smin(e, (length(cm) - 1.0) * 0.36, 0.03);
  float c1 = length(p - vec2(-0.47, -0.36)) - 0.24;
  float c2 = length(p - vec2( 0.00, -0.39)) - 0.24;
  float c3 = length(p - vec2( 0.47, -0.36)) - 0.24;
  return min(e, min(c1, min(c2, c3)));
}

float faceAt(vec3 p) {
  float s = 1.12 + 0.30 * max(0.95 - p.z, 0.0);
  return face(p.xy * s) / s;
}

float sdRoundCone(vec3 p, float r1, float r2, float h) {
  float b = (r1 - r2) / h;
  float a = sqrt(max(1.0 - b * b, 0.0001));
  vec2 q = vec2(length(p.xz), p.y);
  float k = dot(q, vec2(-b, a));
  if (k < 0.0) return length(q) - r1;
  if (k > a * h) return length(q - vec2(0.0, h)) - r2;
  return dot(q, vec2(a, b)) - r1;
}

// Dual symmetrical inward-curving horns anchored at top vertices
float horn(vec3 p, float g) {
  p.x = abs(p.x);
  vec3 q = p - vec3(0.50, 0.62, -0.05);
  float an = 0.58;
  float ly = dot(q.xy, vec2(sin(an), cos(an)));
  float lx = dot(q.xy, vec2(cos(an), -sin(an)));
  float yy = max(ly, 0.0);
  lx += 0.95 * yy * yy;
  float h = 0.74 * g;
  return sdRoundCone(vec3(lx, ly, q.z), 0.28 * g, 0.014, h) * 0.65;
}

// Upper nose/mouth ring feature
float ring(vec3 p, float rb) {
  vec3 q = p - vec3(0.0, 0.17, 0.80);
  q.y = -q.y;
  q.x = abs(q.x);
  vec2 sc = vec2(sin(2.35), cos(2.35));
  float ra = 0.12;
  float k = (sc.y * q.x > sc.x * q.y) ? dot(q.xy, sc) : length(q.xy);
  return sqrt(max(dot(q, q) + ra * ra - 2.0 * ra * k, 0.0)) - rb;
}

// Two symmetrical lower teeth inside the lower mouth cavity
float teeth(vec3 p, float lm) {
  if (lm < 0.02) return 10.0;
  vec3 q = p;
  q.x = abs(q.x) - 0.16;
  q.y -= -0.34;
  q.z -= 0.60;
  return sdRoundCone(q, 0.065 * lm, 0.018 * lm, 0.15 * lm);
}

// Oscillating pendular uvula reacting to audio/speaking amplitude
float uvula(vec3 p, float lm) {
  if (lm < 0.02) return 10.0;
  float swing = sin(uTime * 9.5) * (0.04 + 0.11 * uAudio);
  vec3 q = p - vec3(swing, 0.02, 0.58);
  q.y = -q.y;
  return sdRoundCone(q, 0.048 * lm, 0.022 * lm, 0.16 * lm);
}

// Two eccentric electrical rings rotating asynchronously around the core
float elecRings(vec3 p, float lm) {
  if (lm < 0.02) return 10.0;
  float t1 = uTime * (1.25 * uRingSpeed);
  float c1 = cos(t1), s1 = sin(t1);
  vec3 p1 = vec3(p.x * c1 + p.z * s1, p.y, -p.x * s1 + p.z * c1);
  // Tilt ring 1
  float a1 = 0.52;
  float ca1 = cos(a1), sa1 = sin(a1);
  p1.yz = vec2(p1.y * ca1 - p1.z * sa1, p1.y * sa1 + p1.z * ca1);
  float r1 = length(vec2(length(p1.xz) - 1.24, p1.y)) - (0.016 + 0.008 * uAudio);

  float t2 = -uTime * (1.65 * uRingSpeed) + 1.1;
  float c2 = cos(t2), s2 = sin(t2);
  vec3 p2 = vec3(p.x * c2 + p.z * s2, p.y, -p.x * s2 + p.z * c2);
  float a2 = -0.68;
  float ca2 = cos(a2), sa2 = sin(a2);
  p2.xy = vec2(p2.x * ca2 - p2.y * sa2, p2.x * sa2 + p2.y * ca2);
  float r2 = length(vec2(length(p2.xz) - 1.32, p2.y)) - (0.014 + 0.007 * uBurst);

  return min(r1, r2);
}

float map(vec3 pw, out float matType) {
  vec3 p = uRot * ((pw - uPos) / uScale);
  float m = smoothstep(0.0, 0.75, uMorph);
  float lm = 1.0 - m;

  float d = length(p) - 1.0;
  float depth = mix(0.30, 1.08, m);
  float cav = max(faceAt(p), depth - p.z);
  d = smax(d, -cav, 0.035);

  float rb = 0.042 * lm;
  if (rb > 0.002) d = smin(d, ring(p, rb), 0.025);

  float hg = uHorn * lm;
  if (hg > 0.06) d = smin(d, horn(p, hg), 0.09);

  matType = 0.0; // 0 = metallic chassis, 1 = teeth/uvula, 2 = electrical rings

  float dt = teeth(p, lm);
  if (dt < d) { d = dt; matType = 1.0; }

  float du = uvula(p, lm);
  if (du < d) { d = du; matType = 1.0; }

  float dr = elecRings(p, lm);
  if (dr < d) { d = dr; matType = 2.0; }

  return d * uScale;
}

float mapDist(vec3 pw) {
  float mt;
  return map(pw, mt);
}

vec3 calcNormal(vec3 p) {
  vec2 e = vec2(0.0012, -0.0012) * uScale;
  return normalize(
    e.xyy * mapDist(p + e.xyy) +
    e.yyx * mapDist(p + e.yyx) +
    e.yxy * mapDist(p + e.yxy) +
    e.xxx * mapDist(p + e.xxx)
  );
}

float calcAO(vec3 p, vec3 n) {
  float o = 0.0, s = 1.0;
  for (int i = 0; i < 5; i++) {
    float h = (0.015 + 0.14 * float(i) / 4.0) * uScale;
    o += (h - mapDist(p + n * h)) * s;
    s *= 0.85;
  }
  return clamp(1.0 - 2.2 * o / uScale, 0.0, 1.0);
}

// Procedural 3D Earth (no image textures, 100% offline)
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
        mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
        mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z
  );
}

float fbm(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s;
}

vec3 earth(vec3 n, out float wet) {
  float h = fbm(n * 2.1 + vec3(3.0));
  float land = smoothstep(0.50, 0.525, h);
  vec3 ocean = mix(vec3(0.004, 0.02, 0.09), vec3(0.01, 0.08, 0.22), smoothstep(0.30, 0.50, h));
  vec3 green = vec3(0.04, 0.16, 0.035);
  vec3 dry = vec3(0.32, 0.24, 0.10);
  float lat = abs(n.y);
  vec3 lc = mix(green, dry, smoothstep(0.56, 0.66, h) * smoothstep(0.7, 0.2, lat));
  vec3 c = mix(ocean, lc, land);
  float ice = smoothstep(0.80, 0.86, lat + (h - 0.5) * 0.25);
  c = mix(c, vec3(0.8), ice);
  float cl = smoothstep(0.56, 0.78, fbm(n * 3.3 + vec3(uTime * 0.015, 0.0, 0.0)));
  c = mix(c, vec3(0.85), cl * 0.65);
  wet = (1.0 - land) * (1.0 - cl) * (1.0 - ice);
  return c;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
  vec3 ro = vec3(0.0, 0.0, 5.0);
  vec3 rd = normalize(vec3(uv, -1.6));

  float t = -1.0;
  float hitMat = 0.0;
  vec3 oc = ro - uPos;
  float br = 2.0 * uScale;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - br * br;
  float disc = b * b - c;

  if (disc > 0.0) {
    float sq = sqrt(disc);
    float tt = max(-b - sq, 0.0);
    float tmax = -b + sq;
    for (int i = 0; i < 110; i++) {
      float mt;
      float d = map(ro + rd * tt, mt);
      if (d < 0.0007 * tt) {
        t = tt;
        hitMat = mt;
        break;
      }
      tt += d * 0.9;
      if (tt > tmax) break;
    }
  }

  vec3 bg = mix(vec3(0.08, 0.13, 0.22), vec3(0.02, 0.043, 0.08), clamp(length(uv * vec2(0.9, 1.1)) * 1.15, 0.0, 1.0));
  float sh = 0.0;
  if (uShadow > 0.5 && rd.y < 0.0) {
    float tf = (FLOOR_Y - ro.y) / rd.y;
    vec3 fp = ro + rd * tf;
    vec2 dd = (fp.xz - uPos.xz) / (uScale * 1.05);
    float hgt = max(uPos.y - FLOOR_Y, 0.0) / uScale;
    sh = 0.6 * exp(-dot(dd, dd) * 1.8) * clamp(1.45 - 0.35 * hgt, 0.0, 1.0);
  }

  if (t < 0.0) {
    if (uBg > 0.5) {
      gl_FragColor = vec4(bg * (1.0 - sh), 1.0);
    } else {
      gl_FragColor = vec4(0.0, 0.0, 0.0, sh);
    }
    return;
  }

  vec3 p = ro + rd * t;
  vec3 n = calcNormal(p);
  vec3 lp = uRot * ((p - uPos) / uScale);
  float ao = calcAO(p, n);
  float m = smoothstep(0.0, 0.75, uMorph);
  float lm = 1.0 - m;
  float em = smoothstep(0.35, 1.0, uMorph);

  // Electrical orbital rings: pure luminous cyan/electric-blue plasma
  if (hitMat > 1.5) {
    float pulse = 1.15 + 0.45 * sin(uTime * 12.0 + lp.x * 6.0) + 0.8 * uBurst + 0.6 * uAudio;
    vec3 ringCol = uGlow * pulse * uGlowAmt;
    ringCol = ringCol / (1.0 + ringCol * 0.35);
    ringCol = pow(max(ringCol, 0.0), vec3(1.0 / 2.2));
    gl_FragColor = vec4(ringCol, 1.0);
    return;
  }

  float inCav = step(faceAt(lp), -0.02) * smoothstep(0.6, 0.35, lp.z) * lm;
  ao = mix(ao, 1.0, inCav);

  vec3 alb = uColor;
  float wet = 0.0;
  if (hitMat > 0.5 && hitMat < 1.5) {
    // Teeth & uvula metallic-ivory/cyan tint
    alb = mix(vec3(0.55, 0.72, 0.88), uGlow, 0.22);
  } else if (em > 0.0) {
    vec3 ec = earth(normalize(lp), wet);
    alb = mix(alb, ec, em);
  }

  float gloss = mix(uGloss, 0.55, em);
  vec3 L = normalize(vec3(-0.45, 0.85, 0.65));
  vec3 V = -rd;
  vec3 H = normalize(L + V);
  float dif = max(dot(n, L), 0.0);
  float back = max(dot(n, normalize(vec3(0.6, 0.2, -0.8))), 0.0);
  float spe = pow(max(dot(n, H), 0.0), mix(12.0, 140.0, gloss)) * mix(0.08, 1.4, gloss);
  spe *= mix(1.0, wet * 1.2 + 0.1, em);
  float fre = pow(1.0 - max(dot(n, V), 0.0), 3.0);
  vec3 R = reflect(rd, n);
  vec3 env = mix(vec3(0.01), vec3(0.55), smoothstep(-0.3, 0.9, R.y));

  vec3 col = alb * (0.10 + 1.05 * dif + 0.25 * back) * ao;
  col += alb * 0.25 * max(n.y * 0.5 + 0.5, 0.0) * ao;
  col += env * fre * mix(0.15, 0.7, gloss) * ao * (1.0 - 0.6 * em);
  col += vec3(spe) * ao;

  float fl = faceAt(lp);
  if (hitMat < 0.5) {
    float inside = step(fl, -0.01) * smoothstep(0.92, 0.40, lp.z) * lm;
    col *= mix(1.0, 0.13, inside);
  }

  // Glowing rim around face opening & Fresnel edge
  float edge = exp(-abs(fl) * 45.0) * smoothstep(0.30, 0.85, lp.z) * lm;
  col += uGlow * edge * (0.55 + 0.55 * uBurst) * uGlowAmt;
  col += uGlow * fre * (0.18 + 0.35 * uBurst) * uGlowAmt * lm;

  // Earth atmosphere
  col += vec3(0.15, 0.40, 1.0) * pow(1.0 - max(dot(n, V), 0.0), 2.2) * 0.9 * em;

  col = col / (1.0 + col * 0.35);
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(col, 1.0);
}
`;

function hexToLinear(hex) {
  let h = String(hex || '#1a2fe0').replace('#', '');
  if (h.length === 3) h = h.replace(/(.)/g, '$1$1');
  const n = parseInt(h, 16) || 0x1a2fe0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.pow(v / 255, 2.2));
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

const EASE = {
  linear: (t) => t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outBack: (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }
};

class Spring {
  constructor(v, k, c) {
    this.v = v;
    this.t = v;
    this.vel = 0;
    this.k = k;
    this.c = c;
  }
  step(dt) {
    const f = (this.t - this.v) * this.k - this.vel * this.c;
    this.vel += f * dt;
    this.v += this.vel * dt;
  }
}

function mulMat3(a, b) {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
  }
  return r;
}

function rotMatrix(yaw, pitch, roll) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const Rx = [1, 0, 0, 0, cp, -sp, 0, sp, cp];
  const Rz = [cr, -sr, 0, sr, cr, 0, 0, 0, 1];
  return mulMat3(mulMat3(Ry, Rx), Rz);
}

export class WordMediaRenderer {
  constructor(canvasElement, options = {}) {
    if (!canvasElement) throw new Error('Canvas element required.');
    this.canvas = canvasElement;
    this.opts = Object.assign({
      preset: 'cobalt',
      color: null,
      glow: null,
      gloss: null,
      glowAmount: 1.0,
      background: 'transparent',
      shadow: true,
      idle: true,
      maxPixelRatio: 2.0,
      depthMin: -6.0,
      depthMax: 2.2,
      onFallbackChange: null
    }, options);

    this.gl = null;
    this.ctx2d = null;
    this.program = null;
    this.vertShader = null;
    this.fragShader = null;
    this.quadBuffer = null;
    this.aPosLoc = -1;
    this.uniforms = {};

    this.animationFrameId = null;
    this.burstTimer = null;
    this.burstIntensity = 0.0;
    this._timers = new Set();
    this._tweens = [];
    this.isContextLost = false;
    this.usingFallback2D = false;

    this.dpr = Math.min(
      (typeof window !== 'undefined' && window.devicePixelRatio) || 1,
      Math.min(this.opts.maxPixelRatio || 2.0, 2.0)
    );

    this.mode = 'idle'; // idle | listening | thinking | speaking | earth
    this.state = 'logo'; // logo | busy | earth
    this.audioLevel = 0.0;
    this._earthSpin = 0.0;
    this._earthVel = 0.25;
    this._tilt = { x: 0, y: 0 };
    this._anim = { spinYaw: 0, spinPitch: 0, morph: 0, horn: 1, pop: 0, flash: 0 };
    this._reduced = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;

    this.yaw = new Spring(0, 90, 13);
    this.pitch = new Spring(0, 90, 13);
    this.offX = new Spring(0, 70, 12);
    this.offY = new Spring(0, 70, 12);
    this.depth = new Spring(0, 40, 10);

    this._t0 = performance.now();
    this._last = this._t0;
    this._rotScratch = new Float32Array(9);

    this._applyLook();

    this.boundContextLost = this.handleContextLost.bind(this);
    this.boundContextRestored = this.handleContextRestored.bind(this);
    this._listenersAttached = false;

    this.initContext();
  }

  _applyLook() {
    const p = PRESETS[this.opts.preset] || PRESETS.cobalt;
    this._color = hexToLinear(this.opts.color || p.color);
    this._glow = hexToLinear(this.opts.glow || p.glow);
    this._gloss = this.opts.gloss != null ? this.opts.gloss : p.gloss;
  }

  initContext() {
    if (!this._listenersAttached && this.canvas && typeof this.canvas.addEventListener === 'function') {
      this.canvas.addEventListener('webglcontextlost', this.boundContextLost, false);
      this.canvas.addEventListener('webglcontextrestored', this.boundContextRestored, false);
      this._listenersAttached = true;
    }

    const attribs = {
      alpha: true,
      antialias: false, // Disabled for 4 GB RAM A17 perf; SDF anti-aliasing is intrinsic
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance'
    };

    let gl = null;
    try {
      gl = this.canvas.getContext('webgl', attribs) ||
           this.canvas.getContext('experimental-webgl', attribs);
    } catch (_) {
      gl = null;
    }

    if (!gl) {
      this._activateFallback2D('webgl-unavailable');
      return false;
    }

    this.gl = gl;
    this.usingFallback2D = false;
    this.ctx2d = null;

    if (!this.initShaders() || !this.initBuffers()) {
      this._releaseGLResources();
      this.gl = null;
      this._activateFallback2D('shader-init-failed');
      return false;
    }

    this.resize();
    if (typeof this.opts.onFallbackChange === 'function') {
      this.opts.onFallbackChange(false, 'webgl-ready');
    }
    return true;
  }

  initShaders() {
    const gl = this.gl;
    if (!gl || this.isContextLost) return false;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('[WordMediaRenderer] Shader compile error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, globalThis.WordFace?.shader(FRAGMENT_SHADER_SRC,false) || FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return false;
    }

    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return false;
    }

    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('[WordMediaRenderer] Program link error:', gl.getProgramInfoLog(prog));
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteProgram(prog);
      return false;
    }

    this.vertShader = vs;
    this.fragShader = fs;
    this.program = prog;
    gl.useProgram(prog);
    this.face = globalThis.WordFace?.bind(gl,prog);

    const names = [
      'uRes', 'uTime', 'uRot', 'uPos', 'uScale', 'uMorph', 'uHorn',
      'uGlowAmt', 'uGloss', 'uBg', 'uShadow', 'uAudio', 'uBurst',
      'uRingSpeed', 'uColor', 'uGlow'
    ];
    this.uniforms = {};
    for (let i = 0; i < names.length; i++) {
      this.uniforms[names[i]] = gl.getUniformLocation(prog, names[i]);
    }
    return true;
  }

  initBuffers() {
    const gl = this.gl;
    if (!gl || !this.program || this.isContextLost) return false;

    this.quadBuffer = gl.createBuffer();
    if (!this.quadBuffer) return false;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    // Single full-screen triangle: 3 vertices, zero seam, optimal for mobile tile GPUs
    const vertices = new Float32Array([-1.0, -1.0, 3.0, -1.0, -1.0, 3.0]);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

    this.aPosLoc = gl.getAttribLocation(this.program, 'aPos');
    if (this.aPosLoc >= 0) {
      gl.enableVertexAttribArray(this.aPosLoc);
      gl.vertexAttribPointer(this.aPosLoc, 2, gl.FLOAT, false, 0, 0);
    }
    return true;
  }

  resize() {
    if (!this.canvas) return;
    const rawDpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    this.dpr = Math.min(rawDpr, Math.min(this.opts.maxPixelRatio || 2.0, 2.0));

    const rect = this.canvas.getBoundingClientRect
      ? this.canvas.getBoundingClientRect()
      : { width: this.canvas.clientWidth || 360, height: this.canvas.clientHeight || 360 };
    const cssW = rect.width || this.canvas.clientWidth || 360;
    const cssH = rect.height || this.canvas.clientHeight || 360;

    const width = Math.max(1, Math.floor(cssW * this.dpr));
    const height = Math.max(1, Math.floor(cssH * this.dpr));

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    if (this.gl && !this.isContextLost) {
      this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  _activateFallback2D(reason) {
    this.usingFallback2D = true;
    try {
      this.ctx2d = this.canvas.getContext('2d');
    } catch (_) {
      this.ctx2d = null;
    }
    this.resize();
    if (typeof this.opts.onFallbackChange === 'function') {
      this.opts.onFallbackChange(true, reason);
    }
  }

  handleContextLost(event) {
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    this.isContextLost = true;
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.clearBurst();
    this._releaseGLHandlesOnly();
    this._activateFallback2D('webglcontextlost');
  }

  handleContextRestored() {
    this.isContextLost = false;
    this.usingFallback2D = false;
    this.ctx2d = null;
    if (this.initContext()) {
      this.startRenderLoop();
    }
  }

  _setTimer(fn, ms) {
    const id = setTimeout(() => {
      this._timers.delete(id);
      fn();
    }, ms);
    this._timers.add(id);
    return id;
  }

  _tween(key, to, dur, ease, delay, done) {
    this._tweens = this._tweens.filter((tw) => tw.key !== key);
    this._tweens.push({
      key,
      from: delay ? null : this._anim[key],
      to,
      start: performance.now() + (delay || 0),
      dur: Math.max(1, dur),
      ease: EASE[ease || 'outCubic'] || EASE.outCubic,
      done
    });
  }

  _runTweens(now) {
    const list = this._tweens;
    const keep = [];
    this._tweens = [];
    for (let i = 0; i < list.length; i++) {
      const tw = list[i];
      if (now < tw.start) {
        keep.push(tw);
        continue;
      }
      if (tw.from === null) tw.from = this._anim[tw.key];
      const k = clamp((now - tw.start) / tw.dur, 0, 1);
      this._anim[tw.key] = tw.from + (tw.to - tw.from) * tw.ease(k);
      if (k >= 1) {
        if (typeof tw.done === 'function') tw.done();
      } else {
        keep.push(tw);
      }
    }
    const added = this._tweens;
    const keys = added.map((tw) => tw.key);
    this._tweens = keep.filter((tw) => keys.indexOf(tw.key) < 0).concat(added);
  }

  // --- Public Animation & State Controls ---

  playIntro(onReady = null) {
    const fast = this._reduced ? 0.35 : 1.0;
    this.state = 'busy';
    this.depth.v = -28;
    this.depth.t = 0;
    this.depth.k = 20;
    this.depth.c = 6.5;
    this.depth.vel = 0;
    this._anim.spinYaw = -Math.PI * 4;
    this._anim.horn = 0.0;
    this._anim.morph = 0.0;
    this._anim.flash = 0.0;

    this._tween('spinYaw', 0, 1700 * fast, 'outCubic');
    this._tween('horn', 1, 650 * fast, 'outBack', 1050 * fast);
    this._tween('flash', 1, 220 * fast, 'outCubic', 1500 * fast, () => {
      this._tween('flash', 0, 600 * fast, 'outCubic');
    });

    this._setTimer(() => {
      this.depth.k = 40;
      this.depth.c = 10;
      this.state = 'logo';
      if (typeof onReady === 'function') onReady();
    }, 2000 * fast);
  }

  toEarth(onComplete = null) {
    if (this.state === 'earth') return;
    this.state = 'busy';
    this.mode = 'earth';
    this._tween('spinPitch', -Math.PI * 4, 1500, 'inOutCubic', 0, () => { this._anim.spinPitch = 0; });
    this._tween('spinYaw', Math.PI * 6, 1700, 'inOutCubic', 0, () => { this._anim.spinYaw = 0; });
    this._tween('morph', 1, 1100, 'inOutCubic', 350);
    this.pitch.t = 0;
    this.yaw.t = 0;
    this._setTimer(() => {
      this.state = 'earth';
      this._earthVel = 0.25;
      if (typeof onComplete === 'function') onComplete();
    }, 1750);
  }

  toLogo(onComplete = null) {
    if (this.state !== 'earth') return;
    this.state = 'busy';
    this.mode = 'idle';
    this._tween('spinYaw', -Math.PI * 2, 1100, 'inOutCubic', 0, () => { this._anim.spinYaw = 0; });
    this._tween('morph', 0, 900, 'inOutCubic', 100);
    this._setTimer(() => {
      this._earthSpin = 0;
      this.state = 'logo';
      if (typeof onComplete === 'function') onComplete();
    }, 1150);
  }

  triggerDirectionalSpin(dir, durationMs = 650, onComplete = null) {
    if (dir === 'flickUp') return this.toEarth(onComplete);
    if (this.state !== 'logo') return;
    const clamped = Math.min(Math.max(durationMs, 560), 655);
    const TAU = Math.PI * 2;
    this.state = 'busy';
    const done = () => {
      this.state = 'logo';
      if (typeof onComplete === 'function') onComplete();
    };
    if (dir === 'left' || dir === 'right') {
      const s = dir === 'right' ? 1 : -1;
      this._tween('spinYaw', s * TAU, clamped, 'outBack', 0, () => {
        this._anim.spinYaw = 0;
        done();
      });
    } else {
      const s = dir === 'up' ? -1 : 1;
      this._tween('spinPitch', s * TAU, clamped, 'outBack', 0, () => {
        this._anim.spinPitch = 0;
        done();
      });
    }
  }

  triggerTapBounce() {
    this._tween('pop', 1, 180, 'outCubic', 0, () => {
      this._anim.pop = 0;
    });
  }

  setMode(mode) {
    this.mode = mode || 'idle';
  }

  setAudioLevel(level) {
    this.audioLevel = clamp(Number(level) || 0, 0, 1);
  }

  setTilt(normX, normY) {
    if (this.state === 'earth') {
      this._earthSpin += (Number(normX) || 0) * 0.04;
      this.pitch.t = clamp((Number(normY) || 0) * 0.4, -0.6, 0.6);
    } else {
      this.yaw.t = clamp((Number(normX) || 0) * 0.55, -1.1, 1.1);
      this.pitch.t = clamp((Number(normY) || 0) * 0.5, -1.0, 1.0);
      this.offX.t = clamp((Number(normX) || 0) * 0.18, -0.35, 0.35);
      this.offY.t = clamp(-(Number(normY) || 0) * 0.18, -0.35, 0.35);
    }
  }

  resetTilt() {
    this.yaw.t = 0;
    this.pitch.t = 0;
    this.offX.t = 0;
    this.offY.t = 0;
  }

  setDepth(z) {
    this.depth.t = clamp(Number(z) || 0, this.opts.depthMin, this.opts.depthMax);
  }

  triggerHarmonicBurst(durationMs = 655, onComplete = null) {
    this.clearBurst();
    const clampedDuration = Math.min(Math.max(durationMs, 560), 655);
    const startTime = performance.now();

    const burstTick = (now) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / clampedDuration, 1.0);
      this.burstIntensity = 1.0 - Math.sin(progress * Math.PI * 0.5);

      if (progress < 1.0 && !this.isContextLost) {
        this.burstTimer = requestAnimationFrame(burstTick);
      } else {
        this.clearBurst();
        if (typeof onComplete === 'function') onComplete();
      }
    };
    this.burstTimer = requestAnimationFrame(burstTick);
  }

  clearBurst() {
    if (this.burstTimer) {
      cancelAnimationFrame(this.burstTimer);
      this.burstTimer = null;
    }
    this.burstIntensity = 0.0;
  }

  startRenderLoop() {
    if (this.animationFrameId) return;
    this._last = performance.now();
    const render = (timestamp) => {
      if (!this.isContextLost && this.gl && this.program) {
        this.renderFrame(timestamp);
      } else if (this.usingFallback2D && this.ctx2d) {
        this.renderFallback2D(timestamp);
      }
      this.animationFrameId = requestAnimationFrame(render);
    };
    this.animationFrameId = requestAnimationFrame(render);
  }

  renderFrame(timestamp) {
    const gl = this.gl;
    if (!gl || !this.program || this.isContextLost) return;

    const now = typeof timestamp === 'number' ? timestamp : performance.now();
    const dt = Math.min(0.05, Math.max(0.0001, (now - this._last) / 1000));
    this._last = now;
    const t = (now - this._t0) / 1000;

    this._runTweens(now);

    for (let i = 0; i < 2; i++) {
      this.yaw.step(dt * 0.5);
      this.pitch.step(dt * 0.5);
      this.offX.step(dt * 0.5);
      this.offY.step(dt * 0.5);
      this.depth.step(dt * 0.5);
    }

    if (this.state === 'earth') {
      this._earthSpin += this._earthVel * dt;
      this._earthVel += (0.25 - this._earthVel) * Math.min(1, dt * 1.5);
    }

    const a = this._anim;
    const idle = this.opts.idle && !this._reduced ? 1 : 0;
    const yaw = this.yaw.v + a.spinYaw + this._tilt.x + this._earthSpin + idle * 0.12 * Math.sin(t * 0.6);
    const pitch = this.pitch.v + a.spinPitch + this._tilt.y + idle * 0.05 * Math.sin(t * 0.8 + 1.0);
    const roll = idle * 0.04 * Math.sin(t * 0.7 + 2.0) * (1 - a.morph);

    const M = rotMatrix(yaw, pitch, roll);
    for (let i = 0; i < 9; i++) this._rotScratch[i] = M[i];

    const pop = Math.sin(Math.PI * a.pop) * 0.08;
    const scale = 1.0 + pop;
    const px = this.offX.v;
    const py = this.offY.v + idle * 0.05 * Math.sin(t * 1.3);
    const pz = this.depth.v;

    let glow = this.opts.glowAmount * (1.0 + 1.6 * a.flash + 0.85 * this.burstIntensity);
    let ringSpeed = 1.0 + 1.8 * this.burstIntensity;
    let audio = this.audioLevel;

    if (this.mode === 'listening') {
      glow *= 1.2 + 0.9 * Math.sin(t * 6.0);
      ringSpeed *= 1.6;
    } else if (this.mode === 'speaking') {
      const synthAudio = 0.45 + 0.45 * Math.abs(Math.sin(t * 11.0)) * Math.abs(Math.cos(t * 4.3));
      audio = Math.max(audio, synthAudio);
      glow *= 1.25 + 0.65 * audio;
      ringSpeed *= 1.85;
    } else if (this.mode === 'thinking') {
      glow *= 1.0 + 0.6 * Math.sin(t * 2.5);
      ringSpeed *= 2.1;
    }

    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    if (this.aPosLoc >= 0) {
      gl.enableVertexAttribArray(this.aPosLoc);
      gl.vertexAttribPointer(this.aPosLoc, 2, gl.FLOAT, false, 0, 0);
    }

    gl.clearColor(0.039, 0.098, 0.184, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const u = this.uniforms;
    if (u.uRes) gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    if (u.uTime) gl.uniform1f(u.uTime, t);
    if (u.uRot) gl.uniformMatrix3fv(u.uRot, false, this._rotScratch);
    if (u.uPos) gl.uniform3f(u.uPos, px, py, pz);
    if (u.uScale) gl.uniform1f(u.uScale, scale);
    if (u.uMorph) gl.uniform1f(u.uMorph, a.morph);
    if (u.uHorn) gl.uniform1f(u.uHorn, a.horn);
    if (u.uGlowAmt) gl.uniform1f(u.uGlowAmt, Math.max(0, glow));
    if (u.uGloss) gl.uniform1f(u.uGloss, this._gloss);
    if (u.uBg) gl.uniform1f(u.uBg, this.opts.background === 'transparent' ? 0.0 : 1.0);
    if (u.uShadow) gl.uniform1f(u.uShadow, this.opts.shadow ? 1.0 : 0.0);
    if (u.uAudio) gl.uniform1f(u.uAudio, audio);
    if (u.uBurst) gl.uniform1f(u.uBurst, this.burstIntensity);
    if (u.uRingSpeed) gl.uniform1f(u.uRingSpeed, ringSpeed);
    if (u.uColor) gl.uniform3fv(u.uColor, this._color);
    if (u.uGlow) gl.uniform3fv(u.uGlow, this._glow);

    this.face?.update(this.mode);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  renderFallback2D(timestamp) {
    const ctx = this.ctx2d;
    if (!ctx || !this.canvas) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const t = ((timestamp || performance.now()) - this._t0) / 1000;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(w, h) * 0.28;

    ctx.clearRect(0, 0, w, h);

    // Orbital electrical rings
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t * 0.8);
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.55)';
    ctx.lineWidth = Math.max(1.5, r * 0.04);
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.32, r * 0.55, 0.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Metallic sphere
    const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    grad.addColorStop(0, '#4d8dff');
    grad.addColorStop(0.45, '#1a2fe0');
    grad.addColorStop(1, '#0a192f');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Rim & carved mouth silhouette
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = Math.max(2, r * 0.05);
    ctx.stroke();

    ctx.fillStyle = '#050b14';
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.12, r * 0.45, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.fill();
  }

  _releaseGLHandlesOnly() {
    this.program = null;
    this.vertShader = null;
    this.fragShader = null;
    this.quadBuffer = null;
    this.uniforms = {};
    this.aPosLoc = -1;
  }

  _releaseGLResources() {
    const gl = this.gl;
    if (!gl) {
      this._releaseGLHandlesOnly();
      return;
    }
    try {
      this.face?.dispose();
      if (this.quadBuffer) gl.deleteBuffer(this.quadBuffer);
      if (this.program && this.vertShader) gl.detachShader(this.program, this.vertShader);
      if (this.program && this.fragShader) gl.detachShader(this.program, this.fragShader);
      if (this.vertShader) gl.deleteShader(this.vertShader);
      if (this.fragShader) gl.deleteShader(this.fragShader);
      if (this.program) gl.deleteProgram(this.program);
    } catch (_) {
      // Ignore errors if context is already lost
    }
    this._releaseGLHandlesOnly();
  }

  dispose() {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.clearBurst();
    this._timers.forEach((id) => clearTimeout(id));
    this._timers.clear();
    this._tweens = [];

    if (this.canvas && this._listenersAttached && typeof this.canvas.removeEventListener === 'function') {
      this.canvas.removeEventListener('webglcontextlost', this.boundContextLost);
      this.canvas.removeEventListener('webglcontextrestored', this.boundContextRestored);
      this._listenersAttached = false;
    }

    this._releaseGLResources();
    this.ctx2d = null;
    this.gl = null;
  }
}

if (typeof window !== 'undefined') {
  window.WordMediaRenderer = WordMediaRenderer;
}
