/* nebula-relief viewer, site build. Plain WebGL2, no libraries. Loads scene.json written by `nebrelief bake`.
   Site additions over v0.1 (kept unchanged in /v0.1/): a light-band fade (scene.bands) and a full-resolution core tile (scene.detail).
   Model: the main ionization front is a glowing sheet on a height field z = depth * H(x,y),
   with an exponential glow in front of it and an opaque molecular cloud behind it.
   The fragment shader ray-marches the box and integrates the sheet and glow analytically per step.
   Particles are simulated on the GPU with transform feedback and collide with the same height field. */
(() => {
'use strict';
// ---- filled from scene.json at boot ----
const META = { base: 1, zmin: -0.1, zmax: 0.1, W_ly: null, HN: 768, name: 'Nebula', hasStar: false };
const STAR = [9, 9, 9];                                        // box coords: x right, y up, z toward Earth
const FOV = 34 * Math.PI / 180, TANF = Math.tan(FOV / 2);

const $ = id => document.getElementById(id);
// One viewer, two nebulae: #carina loads the scene in carina/ (the tab buttons reload the page to switch).
const BASE = location.hash.startsWith('#carina') ? 'carina/' : '';
const HALF = [0.5, 0.5];   // half size of the picture inside the square box (less than 0.5 where the picture is not square)
const T = (name, data, once) => { if (window.track) window.track(name, data, once); };   // usage counts, see index.html
const canvas = $('gl'), msg = $('msg');
const fail = t => { msg.hidden = false; msg.textContent = t; };
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
if (!gl) { fail('This view needs WebGL2, which this browser does not offer. Try a current Safari, Chrome or Firefox.'); return; }
const MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const NP = MOBILE ? 16000 : 40000;
const STEPS = (MOBILE ? 72 : 96) * (BASE ? 2 : 1);   // the Cosmic Cliffs have long grazing paths along the ridge

// ---------------- shaders ----------------
const VS_FULL = `#version 300 es
void main(){ vec2 p = vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2)); gl_Position = vec4(p*2.0-1.0, 0.0, 1.0); }`;

const FS_VOL = `#version 300 es
precision highp float; precision highp sampler2D; precision highp sampler3D;
uniform sampler2D uColor, uHeight, uBand, uDetail; uniform sampler3D uNoise;
uniform float uBandMix, uBandSize, uDetOn, uDetEq, uStarGain; uniform vec4 uDetRect;
uniform float uSolid; uniform vec2 uRes, uHalf; uniform vec3 uEye, uRight, uUp, uFwd, uStar;
uniform float uTanF, uDepth, uZlo, uZhi, uTime, uThick, uGlow, uGlowH, uTexSize, uShift;
out vec4 o;
float H(vec2 xy){ return uDepth * textureLod(uHeight, vec2(xy.x + 0.5, 0.5 - xy.y), 0.0).r; }
float erfa(float x){ float a = abs(x); float t = 1.0/(1.0 + 0.3275911*a);
  float y = 1.0 - (((((1.061405429*t - 1.453152027)*t) + 1.421413741)*t - 0.284496736)*t + 0.254829592)*t*exp(-a*a);
  return sign(x)*y; }
float edgeFade(vec2 xy){ vec2 e = uHalf - abs(xy); return smoothstep(0.0, 0.025, min(e.x, e.y)); }
// image colour at uv. pt = size of one screen pixel in box units. bias blurs (used by the glow).
// The full-resolution core tile takes over where the base image would be magnified;
// uBandMix fades to another light band (X-ray or infrared), which is draped on the same depth model.
vec3 img(vec2 uv, float pt, float bias){
  float lb = log2(max(uTexSize*pt, 1e-6));
  vec3 c = textureLod(uColor, uv, max(lb, 0.0) + bias).rgb;
  if (uDetOn > 0.0 && bias == 0.0 && lb < 0.6){
    vec2 d = (uv - uDetRect.xy)/(uDetRect.zw - uDetRect.xy); vec2 e = min(d, 1.0 - d);
    float w = uDetOn*smoothstep(0.0, 0.04, min(e.x, e.y))*(1.0 - smoothstep(-0.4, 0.6, lb));
    if (w > 0.0) c = mix(c, textureLod(uDetail, d, max(log2(max(uDetEq*pt, 1e-6)), 0.0)).rgb, w);
  }
  if (uBandMix > 0.0) c = mix(c, textureLod(uBand, uv, max(log2(max(uBandSize*pt, 1e-6)), 0.0) + bias).rgb, uBandMix);
  return c;
}
void main(){
  vec2 ndc = (gl_FragCoord.xy*2.0 - uRes)/uRes.y; ndc.y -= uShift;
  vec3 rd = normalize(uFwd + ndc.x*uTanF*uRight + ndc.y*uTanF*uUp);
  vec3 inv = 1.0/rd;
  vec3 ta = (vec3(-uHalf,uZlo) - uEye)*inv, tb = (vec3(uHalf,uZhi) - uEye)*inv;
  vec3 tmn = min(ta,tb), tmx = max(ta,tb);
  float tn = max(max(tmn.x,tmn.y), max(tmn.z, 0.0)), tf = min(min(tmx.x,tmx.y), tmx.z);
  vec3 C = vec3(0.0); float T = 1.0;
  float px = 2.0*uTanF/uRes.y;
  float jit = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (tf > tn){
    float t = tn + 1e-4; vec3 p = uEye + rd*t; float d0 = p.z - H(p.xy);
    if (d0 < -2.5*uThick){
      // ray enters through a cut face of the molecular cloud
      C = vec3(0.030, 0.019, 0.017) * (0.6 + 0.4*smoothstep(-0.4, 0.0, d0)); T = 0.0;
    } else {
      for (int i = 0; i < ${STEPS}; i++){
        float ds = clamp(d0*0.38, uThick*0.9, 0.05);
        if (i == 0) ds *= 0.25 + jit;
        ds = min(ds, tf - t); if (ds <= 1e-5) break;
        vec3 p1 = p + rd*ds; float d1 = p1.z - H(p1.xy);
        float dd = d1 - d0;
        // glowing sheet: exact integral of a Gaussian layer across this step
        float a = abs(dd) > 1e-6 ? ds/abs(dd)*0.5*abs(erfa(d1/uThick) - erfa(d0/uThick))
                                 : ds*exp(-(d0*d0)/(uThick*uThick))/(uThick*1.7724539);
        float pt = px*(t + ds);
        if (d0 > 0.0 && d1 <= 0.0) a = max(a, uSolid);        // a steep wall stays solid when seen at a grazing angle
        if (a > 2e-3){
          float f = abs(dd) > 1e-6 ? clamp(d0/(d0 - d1), 0.0, 1.0) : 0.5;
          vec3 ps = mix(p, p1, f);
          vec3 c = img(vec2(ps.x + 0.5, 0.5 - ps.y), pt, 0.0);
          float w = (1.0 - exp(-1.3*a))/(1.0 - exp(-1.3));       // limb brightening, saturating
          C += T*c*w*edgeFade(ps.xy)*(1.0 - 0.6*uGlow);
          T *= exp(-2.5*a);
        }
        // soft glow filling the cavity in front of the sheet (blurred colour, turbulent)
        float g0 = max(d0, 0.0), g1 = max(d1, 0.0);
        if (g0 + g1 > 0.0 && uGlow > 0.0){
          float ag = abs(g1 - g0) > 1e-6 ? ds/abs(g1 - g0)*abs(exp(-g0/uGlowH) - exp(-g1/uGlowH))
                                         : ds*exp(-g0/uGlowH)/uGlowH;
          vec3 pm = p + rd*(ds*0.5);
          vec3 q = pm*vec3(5.0, 5.0, 5.0/max(uDepth*0.4, 1.0)) + vec3(0.013, 0.0, 0.021)*uTime;
          float n = 0.65*textureLod(uNoise, q, 0.0).r + 0.35*textureLod(uNoise, q*2.7 + 0.37, 0.0).r;
          vec3 cg = img(vec2(pm.x + 0.5, 0.5 - pm.y), pt, 4.5);
          C += T*cg*ag*uGlow*mix(0.25, 1.75, n)*edgeFade(pm.xy);
        }
        p = p1; d0 = d1; t += ds;
        if (d0 < -2.5*uThick){ T = 0.0; break; }
        if (T < 0.01) break;
      }
    }
  }
  // theta1 Ori C: the star that lights the nebula, floating above the floor
  float ts = dot(uStar - uEye, rd);
  if (ts > 0.0){ vec3 qv = uEye + rd*ts - uStar; float r2 = dot(qv,qv)/(ts*ts*px*px);  // in pixels^2
    C += vec3(0.80, 0.90, 1.0)*(2.2/(r2 + 2.2))*0.85*uStarGain; }
  vec3 col = mix(C, 1.0 - exp(-C), smoothstep(0.75, 1.5, C));
  col += (jit - 0.5)/255.0;
  o = vec4(max(col, 0.0) + vec3(0.016, 0.020, 0.039)*T, 1.0);
}`;

const VS_LINE = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uVP; void main(){ gl_Position = uVP*vec4(aPos,1.0); }`;
const FS_LINE = `#version 300 es
precision mediump float; uniform vec4 uCol; out vec4 o; void main(){ o = uCol; }`;

const PART_COMMON = `
precision highp float; precision highp sampler2D; precision highp sampler3D;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aVel; layout(location=2) in vec2 aMisc;
uniform sampler2D uHeight; uniform float uDepth;
float H(vec2 xy){ return uDepth * textureLod(uHeight, vec2(xy.x + 0.5, 0.5 - xy.y), 0.0).r; }`;

const VS_SIM = `#version 300 es
${PART_COMMON}
uniform sampler3D uNoise;
uniform float uDt, uTime, uZhi, uSpeed, uSpawn; uniform vec3 uStar, uBurstN; uniform vec4 uBurst;
out vec3 vPos; out vec3 vVel; out vec2 vMisc;
float h1(float n){ return fract(sin(n)*43758.5453123); }
vec3 rdir(float s){ float z = h1(s*1.31 + 0.17)*2.0 - 1.0, a = h1(s*2.17 + 3.1)*6.2831853, q = sqrt(max(1.0 - z*z, 0.0));
  return vec3(q*cos(a), q*sin(a), z); }
void main(){
  float seed = float(gl_VertexID)*0.61803 + floor(uTime*60.0)*0.0137;
  vec3 p = aPos, v = aVel; float life = aMisc.x, heat = aMisc.y;
  bool dead = life <= 0.0 || abs(p.x) > 0.5 || abs(p.y) > 0.5 || p.z > uZhi;
  if (dead){
    vec3 d = rdir(seed);
    if (uBurst.w > 0.5 && h1(seed*5.3) < 0.45){
      p = uBurst.xyz + uBurstN*0.008 + d*0.006; v = normalize(uBurstN*1.3 + d)*uSpeed*(0.35 + 0.9*h1(seed*9.1));
      heat = 1.0; life = 2.0 + 3.5*h1(seed*4.4);
    } else if (h1(seed*3.7) < uSpawn){
      p = uStar + d*0.004; v = d*uSpeed*(0.55 + 0.9*h1(seed*7.7)); heat = 0.4; life = 4.0 + 7.0*h1(seed*2.9);
    } else { p = vec3(9.0); v = vec3(0.0); life = -1.0; heat = 0.0; }
  } else {
    vec3 q = p*3.0 + vec3(0.0, 0.0, uTime*0.03);
    vec3 tb = vec3(textureLod(uNoise, q, 0.0).r, textureLod(uNoise, q + 0.31, 0.0).r, textureLod(uNoise, q + 0.67, 0.0).r) - 0.5;
    v += tb*uDt*uSpeed*0.9;
    p += v*uDt;
    float m = 0.007, d = p.z - H(p.xy);
    if (d < m){
      float e = 1.5/768.0;
      vec3 n = normalize(vec3(H(p.xy - vec2(e,0.0)) - H(p.xy + vec2(e,0.0)), H(p.xy - vec2(0.0,e)) - H(p.xy + vec2(0.0,e)), 2.0*e));
      float vn = dot(v, n);
      if (vn < 0.0){ v -= 1.06*vn*n; v *= 0.93; heat = 1.0; }   // shock on the cloud face, then slide along it
      p += n*(m - d);
      v += n*uSpeed*0.25*uDt;                                   // photo-evaporation lifts gas off the face
    }
    heat *= exp(-uDt*0.9); life -= uDt;
  }
  vPos = p; vVel = v; vMisc = vec2(life, heat);
}`;
const FS_NONE = `#version 300 es
precision mediump float; out vec4 o; void main(){ o = vec4(0.0); }`;

const VS_PART = `#version 300 es
${PART_COMMON}
uniform mat4 uVP; uniform vec3 uEye, uStar; uniform float uPx;
out vec4 vCol;
void main(){
  float life = aMisc.x, heat = aMisc.y;
  if (life <= 0.0){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vCol = vec4(0.0); return; }
  vec4 clip = uVP*vec4(aPos, 1.0); gl_Position = clip;
  vec3 te = uEye - aPos; float L = min(length(te), 0.6); vec3 dir = normalize(te); float vis = 1.0;
  for (int i = 1; i <= 6; i++){ vec3 q = aPos + dir*(L*float(i)/6.0);
    if (abs(q.x) < 0.5 && abs(q.y) < 0.5 && q.z < H(q.xy) - 0.004) vis = 0.0; }
  vec3 col = mix(vec3(1.0, 0.52, 0.22), vec3(0.72, 0.88, 1.0), heat);
  float size = uPx*(0.0040 + 0.0045*heat)/max(clip.w, 0.01), cs = clamp(size, 1.5, 12.0);
  float a = vis*smoothstep(0.0, 0.6, life)*(0.13 + 0.87*heat);
  a *= smoothstep(0.008, 0.07, length(aPos - uStar));          // do not pile light onto the star itself
  a *= clamp(4.0/cs, 0.12, 1.0);                               // close up: many soft specks, not a white-out
  vCol = vec4(col, a);
  gl_PointSize = cs;
}`;
const FS_PART = `#version 300 es
precision mediump float; in vec4 vCol; out vec4 o;
void main(){ float r = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.05, r); o = vec4(vCol.rgb*vCol.a*a*0.4, 1.0); }`;

function program(vs, fs, tfVaryings){
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]){
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  if (tfVaryings) gl.transformFeedbackVaryings(p, tfVaryings, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++){ const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}

// ---------------- assets ----------------
const loadImage = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('could not load ' + src)); im.src = src; });
let Hcpu = null;      // Float32Array HN*HN, box units at true scale
function decodeHeight(img){
  const N = META.HN, c = document.createElement('canvas'); c.width = c.height = N;
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, N, N);
  const d = ctx.getImageData(0, 0, N, N).data, out = new Float32Array(N*N), k = (META.zmax - META.zmin)/65535;
  for (let i = 0; i < N*N; i++) out[i] = META.zmin + (d[i*4]*256 + d[i*4 + 1])*k;
  return out;
}
function Hs(x, y){   // CPU bilinear sample, same mapping as the shader
  const N = META.HN, fx = Math.min(Math.max((x + 0.5)*N - 0.5, 0), N - 1.001), fy = Math.min(Math.max((0.5 - y)*N - 0.5, 0), N - 1.001);
  const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, i = y0*N + x0;
  return (Hcpu[i]*(1 - tx) + Hcpu[i + 1]*tx)*(1 - ty) + (Hcpu[i + N]*(1 - tx) + Hcpu[i + N + 1]*tx)*ty;
}

// ---------------- state ----------------
const S = { depth: 4, band: 1, wind: !REDUCED, sway: !REDUCED, box: true,
  yaw: 0, pitch: 0, dist: 3, target: [0, 0, 0], gYaw: 0, gPitch: 0, gDist: 3, gTarget: [0, 0, 0],
  burst: [0, 0, 0, 0], burstN: [0, 0, 1], burstUntil: 0, scale: MOBILE ? 0.75 : 1, time: 0 };
const zlo = () => S.depth*META.zmin - 0.04, zhi = () => S.depth*META.zmax + 0.12;
const shift = () => canvas.clientWidth < canvas.clientHeight*0.8 ? 0.2 : 0.0;   // portrait: lift the view clear of the panel
function homeView(){
  const aspect = canvas.clientWidth/Math.max(canvas.clientHeight, 1);
  const need = (zhi() - zlo())/2 + 0.54/(TANF*Math.min(aspect, 1.0));
  S.gYaw = 0; S.gPitch = 0; S.gDist = Math.max(need, 2.4); S.gTarget = [0, 0, (zlo() + zhi())/2];
}
function camera(t){
  const sy = S.sway ? 0.42*Math.sin(t*0.21) : 0, sp = S.sway ? 0.12*Math.sin(t*0.16 + 1.0) : 0;
  const yaw = S.yaw + sy, pitch = Math.max(-1.25, Math.min(1.25, S.pitch + sp));
  const cp = Math.cos(pitch), T = S.target;
  const eye = [T[0] + S.dist*Math.sin(yaw)*cp, T[1] + S.dist*Math.sin(pitch), T[2] + S.dist*Math.cos(yaw)*cp];
  if (Hcpu && Math.abs(eye[0]) < 0.5 && Math.abs(eye[1]) < 0.5){ const h = S.depth*Hs(eye[0], eye[1]) + 0.02; if (eye[2] < h) eye[2] = h; }
  const f = norm([T[0] - eye[0], T[1] - eye[1], T[2] - eye[2]]);
  const r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
  return { eye, f, r, u };
}
const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0]/l, v[1]/l, v[2]/l]; };
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
function viewProj(cam, aspect){
  const { eye, f, r, u } = cam, n = 0.01, fa = 30, t = 1/TANF;
  const V = [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1];
  const P = [t/aspect, 0, 0, 0, 0, t, 0, 0, 0, -shift(), (fa + n)/(n - fa), -1, 0, 0, 2*fa*n/(n - fa), 0];
  const M = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let rw = 0; rw < 4; rw++){ let s = 0; for (let k = 0; k < 4; k++) s += P[k*4 + rw]*V[c*4 + k]; M[c*4 + rw] = s; }
  return M;
}
function rayAt(cx, cy, cam){
  const w = canvas.clientWidth, h = canvas.clientHeight, nx = (cx*2 - w)/h, ny = (h - cy*2)/h - shift();
  return norm([cam.f[0] + nx*TANF*cam.r[0] + ny*TANF*cam.u[0], cam.f[1] + nx*TANF*cam.r[1] + ny*TANF*cam.u[1], cam.f[2] + nx*TANF*cam.r[2] + ny*TANF*cam.u[2]]);
}
function pick(cx, cy){   // first hit of the pointer ray with the cloud face
  const cam = camera(S.time), rd = rayAt(cx, cy, cam), e = cam.eye;
  let tn = 0, tf = 1e9; const lo = [-HALF[0], -HALF[1], zlo()], hi = [HALF[0], HALF[1], zhi()];
  for (let i = 0; i < 3; i++){ const a = (lo[i] - e[i])/rd[i], b = (hi[i] - e[i])/rd[i]; tn = Math.max(tn, Math.min(a, b)); tf = Math.min(tf, Math.max(a, b)); }
  if (tf <= tn) return null;
  const n = 500, dt = (tf - tn)/n;
  for (let i = 1; i <= n; i++){ const t = tn + dt*i, x = e[0] + rd[0]*t, y = e[1] + rd[1]*t, z = e[2] + rd[2]*t;
    if (z < S.depth*Hs(x, y)){ const eps = 1.5/META.HN;
      const nrm = norm([S.depth*(Hs(x - eps, y) - Hs(x + eps, y)), S.depth*(Hs(x, y - eps) - Hs(x, y + eps)), 2*eps]);
      return { p: [x, y, S.depth*Hs(x, y)], n: nrm }; } }
  return null;
}

// ---------------- GL setup ----------------
let progVol, progLine, progSim, progPart, texColor, texHeight, texNoise, texBlank, texSize = 4096;
// optional extras named in scene.json, each loaded only when first needed
const BANDS = {};                 // key -> { src, label, note, tex, req }   keys: xray, visible, infrared (one of them is the base image)
let DETAIL = null;                // { src, rect:[u0,v0,u1,v1], tex, req, eq }
function imageTex(img){
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}
function needBand(key){
  const b = BANDS[key]; if (!b || b.req) return; b.req = true; sync();
  loadImage(b.src).then(im => { b.tex = imageTex(im); b.size = im.naturalWidth; sync(); }).catch(e => { console.error(e); b.failed = true; sync(); });
}
function needDetail(){
  const d = DETAIL; if (!d || d.req) return; d.req = true;
  loadImage(d.src).then(im => { d.tex = imageTex(im); d.eq = im.naturalWidth/(d.rect[2] - d.rect[0]); window.__detail = true; }).catch(e => console.error(e));
}
// Slider positions: 0 X-ray, 1 visible, 2 infrared. The scene's base image sits at META.base (Orion: visible; Carina: infrared).
// The two layers on either side of the slider are cross-faded: `from` is drawn, `to` is mixed over it by `mix`.
const POS = ['xray', 'visible', 'infrared'], NAME = { xray: 'X-ray', visible: 'Visible', infrared: 'Infrared' };
const ready = i => i === META.base || !!(BANDS[POS[i]] && BANDS[POS[i]].tex);
function layers(){
  const v = S.band, lo = v <= 1 ? 0 : 1, hi = lo + 1;
  const from = META.base === lo || META.base === hi ? META.base : 1, to = from === lo ? hi : lo;
  if (!ready(from)) return { from: META.base, to: null, mix: 0 };
  return { from, to, mix: ready(to) ? Math.min(1, Math.abs(v - from)) : 0 };
}
const texOf = i => i === META.base ? texColor : BANDS[POS[i]].tex;
const sizeOf = i => i === META.base ? texSize : BANDS[POS[i]].size || 2048;
// In X-ray light the central star theta1 Ori C brightens and fades as it rotates. Measured with ROSAT: 0.26 to 0.41 counts/s,
// period 15.4 days (Gagne et al. 1997, ApJ 478, L87). Drawn as a plain sine with that range; one cycle is shown in 8 seconds.
const starGain = () => { if (S.band >= 1 || !META.hasStar) return 1; const m = ready(0) ? Math.min(1, 1 - S.band) : 0, lo = 0.26/0.41;
  const g = REDUCED ? (1 + lo)/2 : lo + (1 - lo)*(0.5 + 0.5*Math.cos(S.time*2*Math.PI/8)); return 1 + (g - 1)*m; };
let vaoEmpty, lineVao, lineBuf, lineCount = 0, pBuf = [], pVao = [], pSrc = 0;
function buildLines(){
  const a = -HALF[0], b = HALF[0], c = -HALF[1], d = HALF[1], lo = zlo(), hi = zhi(), v = [];
  const E = (x0, y0, z0, x1, y1, z1) => v.push(x0, y0, z0, x1, y1, z1);
  for (const z of [lo, hi]){ E(a, c, z, b, c, z); E(b, c, z, b, d, z); E(b, d, z, a, d, z); E(a, d, z, a, c, z); }
  for (const [x, y] of [[a, c], [b, c], [b, d], [a, d]]) E(x, y, lo, x, y, hi);
  const tk = 0.018;   // tick marks every quarter along the front-bottom edges, like a plot frame
  for (let i = 1; i < 4; i++){ const s = a + i*(b - a)/4, q = c + i*(d - c)/4; E(s, c, hi, s, c - tk, hi); E(a, q, hi, a - tk, q, hi); E(b, q, hi, b + tk, q, hi); E(s, d, hi, s, d + tk, hi); }
  lineCount = v.length/3; gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
}
function setup(colorImg, heightImg){
  progVol = program(VS_FULL, FS_VOL); progLine = program(VS_LINE, FS_LINE);
  progSim = program(VS_SIM, FS_NONE, ['vPos', 'vVel', 'vMisc']); progPart = program(VS_PART, FS_PART);
  vaoEmpty = gl.createVertexArray();
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  texColor = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texColor);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, colorImg); gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  texSize = colorImg.naturalWidth;
  texBlank = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texBlank);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  Hcpu = decodeHeight(heightImg);
  texHeight = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texHeight);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, META.HN, META.HN, 0, gl.RED, gl.FLOAT, Hcpu);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const NN = 32, nd = new Uint8Array(NN*NN*NN); let sd = 1234567;
  for (let i = 0; i < nd.length; i++){ sd = (sd*1664525 + 1013904223) >>> 0; nd[i] = sd >>> 24; }
  texNoise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, texNoise);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, NN, NN, NN, 0, gl.RED, gl.UNSIGNED_BYTE, nd);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
  lineBuf = gl.createBuffer(); lineVao = gl.createVertexArray(); gl.bindVertexArray(lineVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  buildLines();
  const init = new Float32Array(NP*8); for (let i = 0; i < NP; i++){ init[i*8] = init[i*8 + 1] = init[i*8 + 2] = 9; init[i*8 + 6] = -1; }
  for (let k = 0; k < 2; k++){
    pBuf[k] = gl.createBuffer(); pVao[k] = gl.createVertexArray(); gl.bindVertexArray(pVao[k]);
    gl.bindBuffer(gl.ARRAY_BUFFER, pBuf[k]); gl.bufferData(gl.ARRAY_BUFFER, init, gl.DYNAMIC_COPY);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
  }
  gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
}
let L = { from: 1, to: null, mix: 0 };   // the layers bound for this frame
function bindTex(){
  L = layers();
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texOf(L.from));
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texHeight);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D, texNoise);
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, L.to !== null && ready(L.to) ? texOf(L.to) : texBlank);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, DETAIL && DETAIL.tex ? DETAIL.tex : texBlank);
}
function resize(){
  const dpr = Math.min(window.devicePixelRatio || 1, 2)*S.scale;
  const w = Math.max(2, Math.round(canvas.clientWidth*dpr)), h = Math.max(2, Math.round(canvas.clientHeight*dpr));
  if (canvas.width !== w || canvas.height !== h){ canvas.width = w; canvas.height = h; }
}

// ---------------- frame ----------------
let last = 0, acc = 0, accN = 0, CREDIT = '';
function frame(now){
  requestAnimationFrame(frame);
  if (document.body.dataset.tab === 'gaia' || document.body.classList.contains('fly') || document.body.classList.contains('deep')){ last = now; return; }      // the Gaia view owns the screen
  const dt = Math.min((now - last)/1000 || 0.016, 0.05); last = now; S.time += dt;
  if (DETAIL && !DETAIL.req && S.dist < 1.5){ needDetail(); T('zoom_core', {}, true); }
  acc += dt; accN++;
  if (accN >= 40){ const ms = acc/accN*1000; acc = 0; accN = 0;   // keep it smooth: trade resolution for frame rate
    if (ms > 26 && S.scale > 0.4) S.scale = Math.max(0.4, S.scale*0.85); else if (ms < 14 && S.scale < 1) S.scale = Math.min(1, S.scale*1.12); }
  resize();
  const k = 1 - Math.exp(-dt*7);
  S.yaw += (S.gYaw - S.yaw)*k; S.pitch += (S.gPitch - S.pitch)*k; S.dist += (S.gDist - S.dist)*k;
  for (let i = 0; i < 3; i++) S.target[i] += (S.gTarget[i] - S.target[i])*k;
  const cam = camera(S.time), W = canvas.width, Hh = canvas.height, vp = viewProj(cam, W/Hh);
  bindTex();
  // 1) particles: simulate
  if (S.wind){
    gl.useProgram(progSim.p); const u = progSim.u;
    gl.uniform1i(u.uHeight, 1); gl.uniform1i(u.uNoise, 2); gl.uniform1f(u.uDepth, S.depth); gl.uniform1f(u.uDt, dt); gl.uniform1f(u.uTime, S.time);
    gl.uniform1f(u.uZhi, zhi()); gl.uniform1f(u.uSpeed, 0.11); gl.uniform1f(u.uSpawn, META.hasStar ? dt*0.5 : 0.0); gl.uniform3fv(u.uStar, STAR);
    const b = S.burst.slice(); b[3] = now < S.burstUntil ? 1 : 0; gl.uniform4fv(u.uBurst, b); gl.uniform3fv(u.uBurstN, S.burstN);
    gl.bindBuffer(gl.ARRAY_BUFFER, null); gl.bindVertexArray(pVao[pSrc]);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, pBuf[1 - pSrc]);
    gl.enable(gl.RASTERIZER_DISCARD); gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, NP); gl.endTransformFeedback(); gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); pSrc = 1 - pSrc;
  }
  // 2) volume
  gl.viewport(0, 0, W, Hh); gl.disable(gl.BLEND);
  gl.useProgram(progVol.p); { const u = progVol.u;
    gl.uniform1i(u.uColor, 0); gl.uniform1i(u.uHeight, 1); gl.uniform1i(u.uNoise, 2);
    gl.uniform2f(u.uRes, W, Hh); gl.uniform3fv(u.uEye, cam.eye); gl.uniform3fv(u.uRight, cam.r); gl.uniform3fv(u.uUp, cam.u); gl.uniform3fv(u.uFwd, cam.f); gl.uniform3fv(u.uStar, STAR);
    gl.uniform1f(u.uTanF, TANF); gl.uniform1f(u.uDepth, S.depth); gl.uniform1f(u.uZlo, zlo()); gl.uniform1f(u.uZhi, zhi()); gl.uniform1f(u.uTime, S.time);
    gl.uniform1f(u.uThick, 0.004); gl.uniform1f(u.uGlow, 0.30); gl.uniform1f(u.uGlowH, 0.012 + 0.014*S.depth); gl.uniform1f(u.uTexSize, sizeOf(L.from)); gl.uniform1f(u.uShift, shift()); gl.uniform2fv(u.uHalf, HALF); gl.uniform1f(u.uSolid, BASE ? 1.2 : 0.0);
    const d = DETAIL && DETAIL.tex ? DETAIL : null;
    gl.uniform1i(u.uBand, 3); gl.uniform1i(u.uDetail, 4); gl.uniform1f(u.uBandMix, L.mix); gl.uniform1f(u.uBandSize, L.to !== null && ready(L.to) ? sizeOf(L.to) : 2048);
    gl.uniform1f(u.uStarGain, META.showStar ? starGain() : 0); gl.uniform1f(u.uDetOn, d ? 1 : 0); gl.uniform1f(u.uDetEq, d ? d.eq : 1); gl.uniform4fv(u.uDetRect, d ? d.rect : [0, 0, 1, 1]); }
  gl.bindVertexArray(vaoEmpty); gl.drawArrays(gl.TRIANGLES, 0, 3);
  // 3) frame box
  gl.enable(gl.BLEND);
  if (S.box){ gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(progLine.p); gl.uniformMatrix4fv(progLine.u.uVP, false, vp); gl.uniform4f(progLine.u.uCol, 0.91, 0.89, 0.86, 0.34);
    gl.bindVertexArray(lineVao); gl.drawArrays(gl.LINES, 0, lineCount); }
  // 4) particles: draw
  if (S.wind){ gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(progPart.p); const u = progPart.u;
    gl.uniform1i(u.uHeight, 1); gl.uniform1f(u.uDepth, S.depth); gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform3fv(u.uEye, cam.eye); gl.uniform3fv(u.uStar, STAR); gl.uniform1f(u.uPx, Hh/(2*TANF));
    gl.bindVertexArray(pVao[pSrc]); gl.drawArrays(gl.POINTS, 0, NP); }
  gl.bindVertexArray(null);
  window.__frames = (window.__frames || 0) + 1;
}

// ---------------- input ----------------
const pointers = new Map(); let moved = 0, downAt = 0, lastTap = 0, pinch = null;
const stopSway = () => { T('explore', { view: 'nebula' }, true); if (S.sway){ const c = camera(S.time), T = S.target; const d = [c.eye[0] - T[0], c.eye[1] - T[1], c.eye[2] - T[2]];
  S.yaw = S.gYaw = Math.atan2(d[0], d[2]); S.pitch = S.gPitch = Math.asin(Math.max(-1, Math.min(1, d[1]/Math.hypot(d[0], d[1], d[2])))); S.sway = false; sync(); } };
canvas.addEventListener('pointerdown', e => { try { canvas.setPointerCapture(e.pointerId); } catch (_) {} pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 1){ moved = 0; downAt = performance.now(); } else pinch = null; });
canvas.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) return; const prev = pointers.get(e.pointerId), dx = e.clientX - prev[0], dy = e.clientY - prev[1];
  pointers.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
  if (pointers.size === 1){
    if (moved < 6) return; stopSway();
    if (e.shiftKey || e.buttons === 2) pan(dx, dy);
    else { const sp = 0.006*Math.min(1, S.dist/1.2 + 0.25); S.gYaw -= dx*sp; S.gPitch = Math.max(-1.2, Math.min(1.2, S.gPitch + dy*sp)); S.gYaw = Math.max(-1.35, Math.min(1.35, S.gYaw)); }
  } else if (pointers.size === 2){
    const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mx = (a[0] + b[0])/2, my = (a[1] + b[1])/2;
    if (pinch){ stopSway(); zoom(pinch.d/d); pan(mx - pinch.mx, my - pinch.my); }
    pinch = { d, mx, my };
  }
});
const up = e => { if (!pointers.has(e.pointerId)) return; pointers.delete(e.pointerId); pinch = null;
  if (pointers.size === 0 && moved < 8 && performance.now() - downAt < 350){ const r = canvas.getBoundingClientRect(); tap(e.clientX - r.left, e.clientY - r.top); } };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => { e.preventDefault(); stopSway(); zoom(Math.exp(e.deltaY*0.0012)); }, { passive: false });
canvas.addEventListener('keydown', e => { const k = e.key; let used = true;
  if (k === 'ArrowLeft') S.gYaw = Math.max(-1.35, S.gYaw - 0.08); else if (k === 'ArrowRight') S.gYaw = Math.min(1.35, S.gYaw + 0.08);
  else if (k === 'ArrowUp') S.gPitch = Math.min(1.2, S.gPitch + 0.08); else if (k === 'ArrowDown') S.gPitch = Math.max(-1.2, S.gPitch - 0.08);
  else if (k === '+' || k === '=') zoom(0.85); else if (k === '-') zoom(1.18); else used = false;
  if (used){ e.preventDefault(); stopSway(); } });
function zoom(f){ S.gDist = Math.max(0.07, Math.min(7, S.gDist*f)); }
function pan(dx, dy){ const c = camera(S.time), s = 2*TANF*S.dist/Math.max(canvas.clientHeight, 1);
  for (let i = 0; i < 3; i++) S.gTarget[i] = Math.max(-0.7, Math.min(0.7, S.gTarget[i] - c.r[i]*dx*s + c.u[i]*dy*s)); }
function tap(x, y){
  const hit = pick(x, y); if (!hit) return; const now = performance.now(); T('tap_cloud', {}, true);
  S.burst = [hit.p[0], hit.p[1], hit.p[2], 1]; S.burstN = hit.n; S.burstUntil = now + 320;
  if (!S.wind && !META.noWind){ S.wind = true; sync(); }
  if (now - lastTap < 380){ T('fly_in', {}, true); stopSway(); S.gTarget = [hit.p[0], hit.p[1], hit.p[2] + 0.01]; S.gDist = Math.max(0.1, S.gDist*0.45); lastTap = 0; } else lastTap = now;
}
function sync(){
  $('btnWind').setAttribute('aria-pressed', S.wind); $('btnSway').setAttribute('aria-pressed', S.sway); $('btnBox').setAttribute('aria-pressed', S.box);
  $('depthOut').textContent = '×' + S.depth.toFixed(1);
  const lo = $('lightOut');
  if (lo){ const v = S.band, i = Math.round(v), baseKey = POS[META.base];
    const near = Math.abs(v - i) < 0.005, seg = v <= 1 ? [0, 1] : [1, 2];
    const other = near ? i : seg.find(j => j !== META.base && (seg.includes(META.base) || j === i));
    const key = POS[other], b = BANDS[key];
    lo.textContent = other === META.base ? NAME[key] : !b ? NAME[baseKey] : b.failed ? 'not loaded' : !b.tex ? 'loading…' : near ? b.label
      : (key === 'infrared' ? 'IR' : NAME[key]) + ' ' + Math.round((1 - Math.abs(v - other))*100) + '%';
    $('credit').textContent = other === META.base || !b ? (META.baseNote ? META.baseNote + ' ' : '') + CREDIT
      : b.note + ' Draped on the depth model built from ' + (META.base === 1 ? 'visible light' : 'the ' + baseKey + ' picture') + '.'; }
  $('scale').textContent = (META.W_ly ? 'box ' + META.W_ly.toFixed(1) + ' light-years wide · ' : '') + 'depth ×' + S.depth.toFixed(1) + (S.depth === 1 && META.W_ly ? ' (true scale)' : '');
}
$('depth').addEventListener('input', e => { const old = (zlo() + zhi())/2; S.depth = parseFloat(e.target.value); S.gTarget[2] += (zlo() + zhi())/2 - old; if (lineBuf) buildLines(); sync(); });
const needBands = () => { for (const k in BANDS) needBand(k); };
if ($('light')) $('light').addEventListener('input', e => { let v = parseFloat(e.target.value); if (Math.abs(v - Math.round(v)) < 0.04) v = Math.round(v);   // settle on a layer
  S.band = v; if (v !== META.base) needBands(); sync(); });
if ($('light')) $('light').addEventListener('change', () => T('light', { band: Number.isInteger(S.band) ? POS[S.band] : S.band < 0.5 ? 'xray' : S.band > 1.5 ? 'infrared' : 'mixed' }));
$('depth').addEventListener('change', () => T('depth', { depth: S.depth }));
$('btnWind').addEventListener('click', () => { S.wind = !S.wind; sync(); T('nebula_button', { button: 'wind' }, true); });
$('btnSway').addEventListener('click', () => { if (S.sway) stopSway(); else { S.sway = true; sync(); } T('nebula_button', { button: 'sway' }, true); });
$('btnBox').addEventListener('click', () => { S.box = !S.box; sync(); T('nebula_button', { button: 'box' }, true); });
$('btnReset').addEventListener('click', () => { homeView(); T('nebula_button', { button: 'reset' }, true); });
window.addEventListener('resize', () => { if (S.gDist > 2) homeView(); });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail('The graphics context was lost. Reload the page to restart the render.'); });

// ---------------- boot ----------------
(async () => {
  try {
    const scene = await (await fetch(BASE + 'scene.json')).json();
    Object.assign(META, { zmin: scene.zmin, zmax: scene.zmax, W_ly: scene.width_ly, HN: scene.depth_n || 768, name: scene.name || 'Nebula', hasStar: !!scene.star_xy });
    if (scene.star_xy){ STAR[0] = scene.star_xy[0] - 0.5; STAR[1] = 0.5 - scene.star_xy[1]; STAR[2] = 0.0; } else { S.wind = false; $('btnWind').hidden = true; }
    META.showStar = scene.show_star !== false; META.noWind = scene.wind === false;
    if (META.noWind){ S.wind = false; $('btnWind').hidden = true; const h = document.querySelector('.top .hint.only-nebula'); if (h) h.textContent = 'Drag to orbit. Pinch or scroll to zoom. Double-tap to fly in.'; }
    if (scene.picture_half){ HALF[0] = scene.picture_half[0]; HALF[1] = scene.picture_half[1]; }
    S.depth = scene.depth_default || 4; $('depth').value = S.depth;
    $('title').textContent = META.name; document.title = META.name + ' · relief volume';
    const COUNTED = ' Visits are counted anonymously, without cookies.';
    CREDIT = (scene.credit ? 'Image: ' + scene.credit + '. ' : '') + (scene.note || 'Depth is modelled from the image' + (META.W_ly ? '; ×1 is true scale.' : '.')) + COUNTED; $('credit').textContent = CREDIT;
    META.base = scene.base_band === undefined ? 1 : scene.base_band; META.baseNote = scene.base_note || '';
    for (const k of POS) if (scene.bands && scene.bands[k]) BANDS[k] = Object.assign({ tex: null, req: false }, scene.bands[k], { src: BASE + scene.bands[k].src });
    S.band = META.base; if ($('light')) $('light').value = META.base;
    if (scene.detail) DETAIL = { src: MOBILE && scene.detail.src_mobile ? scene.detail.src_mobile : scene.detail.src, rect: scene.detail.rect, tex: null, req: false, eq: 1 };
    if (!Object.keys(BANDS).length && $('rowLight')){ $('rowLight').hidden = true; $('lightEnds').hidden = true; }
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const colorSrc = (!MOBILE && maxTex >= 8192 && scene.color_hi) ? scene.color_hi : scene.color;
    const [colorImg, heightImg] = await Promise.all([loadImage(BASE + colorSrc), loadImage(BASE + (scene.depth || 'depth.png'))]);
    setup(colorImg, heightImg); sync(); homeView();
    const V = window.ORION_VIEW;   // optional starting view for embeds and tests: {yaw, pitch, dist, target, depth, sway, time}
    if (V){ if (V.depth){ S.depth = V.depth; buildLines(); sync(); homeView(); } S.sway = !!V.sway; if (V.wind === false) S.wind = false; sync();
      if (V.band !== undefined){ S.band = V.band; if ($('light')) $('light').value = V.band; if (V.band !== META.base) needBands(); sync(); }
      if (V.yaw !== undefined) S.gYaw = V.yaw; if (V.pitch !== undefined) S.gPitch = V.pitch; if (V.dist) S.gDist = V.dist; if (V.target) S.gTarget = V.target.slice(); if (V.time) S.time = V.time; }
    S.yaw = S.gYaw; S.pitch = S.gPitch; S.dist = S.gDist; S.target = S.gTarget.slice();
    msg.hidden = true; window.__ready = true; window.__S = S;
    requestAnimationFrame(frame);
  } catch (err){ console.error(err); fail('The render could not start: ' + err.message); }
})();
})();
