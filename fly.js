// Fly mode (Orion). The stars that are in Gaia DR4 are lifted off the Hubble picture and drawn at their own
// depths, and the camera flies in. Data: fly/ (tools/build_fly.py), stars.json (Gaia DR4 and Chandra COUP),
// band_*.jpg and depth.png. The gas depth is the same model as the main view; see the panel text.
(() => {
'use strict';
const $ = id => document.getElementById(id);
if (location.hash.startsWith('#carina') || !$('btnFly')) { if ($('btnFly')) $('btnFly').hidden = true; return; }
const T = (d, once) => { if (window.track) window.track('fly', d, once); };
const EX = 3.0, FOV = 40*Math.PI/180, TAN = Math.tan(FOV/2);
const F = { open: false, built: false, building: false, p: 0, clock: 0, play: true, yaw: 0, pitch: 0, layer: 'visible', gaia: false, mix: 0, xstars: false, sel: -1, last: 0, raf: 0 };
const cv = $('fly');
let gl, U = {}, gasP, starP, mesh, starVAO, starBuf, TEX = {}, DATA, height, D0 = 1.2, M = new Float32Array(16), eye = [0, 0, 1.2], pos = null;

const VS_GAS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec2 t; uniform mat4 mvp; out vec2 uv;
void main(){ uv = t; gl_Position = mvp*vec4(p,1.); }`;
const FS_GAS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D tex; uniform vec2 res; uniform float dim, vis; out vec4 o;
void main(){ vec3 c = texture(tex, uv).rgb; c = mix(c, pow(c, vec3(1.22))*0.96, vis);
  vec2 q = (gl_FragCoord.xy/res - 0.5)*vec2(1.25, 0.9); c *= (1.0 - 0.5*dot(q,q))*dim; o = vec4(c, 1.); }`;
const VS_STAR = `#version 300 es
layout(location=0) in vec3 pa; layout(location=1) in vec3 pg; layout(location=2) in vec3 col; layout(location=3) in vec4 s;  // size, alpha, alpha in Gaia view, kind
uniform mat4 mvp; uniform float camz, hpx, mx, d0, starK, xon; uniform int sel; out vec3 vc; out float va, vb, vk, vsel;
void main(){ vec3 p = mix(pa, pg, mx); gl_Position = mvp*vec4(p,1.);
  float d = camz - p.z, near = clamp((0.30 - d)/0.24, 0., 1.), k = s.w;
  float size = s.x * (1.0 + 0.35*mx) * clamp((d0 - p.z)/max(d, 0.03), 0.4, 6.0) * hpx/1920.0;
  vsel = gl_VertexID == sel ? 1.0 : 0.0;
  gl_PointSize = max(min(size*(1.0 + 1.4*near), 220.0), 2.0) + vsel*34.0;
  va = mix(s.y, s.z, mx) * (1.0 - 0.7*near) * smoothstep(0.02, 0.09, d) * (k > 0.5 ? xon : starK);
  vc = col; vb = near; vk = k; }`;
const FS_STAR = `#version 300 es
precision highp float; in vec3 vc; in float va, vb, vk, vsel; out vec4 o;
void main(){ vec2 q = gl_PointCoord*2.0 - 1.0; float r = length(q); if (r > 1.0) discard;
  if (vsel > 0.5){ float ring = smoothstep(0.08, 0.0, abs(r - 0.82)); float core = exp(-r*r*60.0);
    o = vec4(vec3(1.0, 0.72, 0.42)*ring + vc*core, 1.0); return; }
  float sharp = exp(-r*r*30.0) + 0.28*exp(-r*r*5.0), disc = 0.34*smoothstep(1.0, 0.62, r);
  if (vk > 0.5){ sharp = smoothstep(0.16, 0.0, abs(q.x - q.y)) + smoothstep(0.16, 0.0, abs(q.x + q.y)); sharp = min(sharp, 1.0)*(1.0 - smoothstep(0.55, 0.9, r)); }
  float i = mix(sharp, disc, vb)*va; o = vec4(mix(vc, vec3(1.0), 0.45*exp(-r*r*40.0))*i, 1.0); }`;

function program(vs, fs){
  const sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}
const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(src)); i.src = src; });
const json = src => fetch(src).then(r => { if (!r.ok) throw new Error(src); return r.json(); });
function texture(img){
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const a = gl.getExtension('EXT_texture_filter_anisotropic'); if (a) gl.texParameterf(gl.TEXTURE_2D, a.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return t;
}
// a fixed pseudo-random number per star, for depth inside the cluster where nothing is measured
const rnd = i => { const x = Math.sin((i + 1)*12.9898)*43758.5453; return x - Math.floor(x); };

async function build(){
  gl = cv.getContext('webgl2', { antialias: true });
  if (!gl) throw new Error('This device has no WebGL2.');
  const big = gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096;
  const [fs, main, scene, vis, dep] = await Promise.all([json('fly/stars.json'), json('stars.json'), json('scene.json'),
    loadImg(big ? 'fly/starless.jpg' : 'fly/starless_2048.jpg'), loadImg('depth.png')]);
  const c2 = document.createElement('canvas'); c2.width = dep.width; c2.height = dep.height;
  const x2 = c2.getContext('2d', { willReadFrequently: true }); x2.drawImage(dep, 0, 0);
  const D = x2.getImageData(0, 0, c2.width, c2.height).data, W = c2.width, zmin = scene.zmin, zr = scene.zmax - scene.zmin;
  const at = (i, j) => { const k = (j*W + i)*4; return (D[k]*256 + D[k+1])/65535*zr + zmin; };
  height = (u, v) => { const fx = Math.min(Math.max(u*W - .5, 0), W - 1.001), fy = Math.min(Math.max(v*W - .5, 0), W - 1.001), i = fx|0, j = fy|0, a = fx - i, b = fy - j;
    return ((at(i,j)*(1-a) + at(i+1,j)*a)*(1-b) + (at(i,j+1)*(1-a) + at(i+1,j+1)*a)*b)*EX; };
  const N = Math.min(innerWidth, innerHeight) < 700 ? 384 : 640;
  const V = new Float32Array((N+1)*(N+1)*5), I = new Uint32Array(N*N*6); let k = 0;
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++){ const u = i/N, v = j/N; V.set([u - .5, .5 - v, height(u, v), u, v], k); k += 5; }
  k = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++){ const a = j*(N+1) + i, b = a + 1, d = a + N + 1, e = d + 1; I.set([a,d,b,b,d,e], k); k += 6; }
  gasP = program(VS_GAS, FS_GAS); starP = program(VS_STAR, FS_STAR);
  for (const n of ['mvp','res','dim','vis']) U['g_' + n] = gl.getUniformLocation(gasP, n);
  for (const n of ['mvp','camz','hpx','mx','d0','starK','xon','sel']) U['s_' + n] = gl.getUniformLocation(starP, n);
  mesh = gl.createVertexArray(); gl.bindVertexArray(mesh);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW); mesh.n = I.length;
  TEX.visible = texture(vis);
  DATA = { fs, main, scene, stars: fs.stars, hidden: main.hidden || [] };
  starVAO = gl.createVertexArray(); gl.bindVertexArray(starVAO); starBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, starBuf);
  const stride = 52;
  [[0, 3, 0], [1, 3, 12], [2, 3, 24], [3, 4, 36]].forEach(([loc, n, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride, off); });
  F.built = true; size(); place();
}

// Each point sits on the line from the starting camera through its place in the picture, so the first view matches the picture.
function place(){
  const { stars, hidden, fs } = DATA, d0pc = fs.meta.d0, n = stars.length + hidden.length, P = new Float32Array(n*13);
  pos = new Float32Array(n*6);
  const put = (i, u, v, za, zg, rgb, sz, al, alg, kind) => {
    const zs = height(u, v), fa = (D0 - za)/(D0 - zs), fg = (D0 - zg)/(D0 - zs), x = u - .5, y = .5 - v;
    const row = [x*fa, y*fa, za, x*fg, y*fg, zg, rgb[0], rgb[1], rgb[2], sz, al, alg, kind];
    P.set(row, i*13); pos.set(row.slice(0, 6), i*6);
  };
  stars.forEach((s, i) => {
    const [u, v, r, g, b, rad, peak, , , name, d, , , cls] = s, zs = height(u, v), j = rnd(i);
    const core = Math.hypot(u - 0.443, v - 0.449) < 0.02;              // the Trapezium, four bright stars close together
    // default view: measured foreground and background are honoured; depth inside the cluster is for effect
    const za = zs + (cls === 1 ? 0.20 + 0.36*Math.min(1, Math.max(0, (d0pc - d)/150)) : cls === 2 ? 0.01 + 0.02*j : rad > 8 ? 0.05 + 0.05*j : 0.015 + 0.24*j*j);
    // Gaia view: every measured distance, compressed (asinh), in front of or behind the gas
    const zg = d === null ? za : zs + 0.06 + 0.46*Math.max(-1, Math.min(1, Math.asinh((d0pc - d)/20)/Math.asinh(150/20)));
    const sz = rad > 8 ? (core ? 30 : 42) + rad*(core ? 1.6 : 4.0) : 9 + rad*5.2;
    const al = (core ? 0.55 : cls === 2 ? 0.55 : 1.0)*Math.min(1.1, 0.45 + peak/200);
    put(i, u, v, za, zg, [r/255, g/255, b/255], sz, al, d === null ? 0.0 : Math.min(1.25, al*1.3), 0);
  });
  hidden.forEach((h, i) => { const u = h[0], v = h[1], z = height(u, v) + 0.012;
    put(stars.length + i, u, v, z, z, [0.45, 0.9, 1.0], 17, u > 0 && u < 1 && v > 0 && v < 1 ? 0.85 : 0, 0.5, 1); });
  gl.bindBuffer(gl.ARRAY_BUFFER, starBuf); gl.bufferData(gl.ARRAY_BUFFER, P, gl.STATIC_DRAW);
  starVAO.n = n;
}

function size(){
  const d = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(cv.clientWidth*d), h = Math.round(cv.clientHeight*d);
  if (cv.width !== w || cv.height !== h){ cv.width = w; cv.height = h; }
  const aspect = w/Math.max(1, h), d0 = Math.min(1.2, 1.22/Math.max(1, aspect));    // keep the picture's edges out of view
  if (Math.abs(d0 - D0) > 1e-3){ D0 = d0; if (F.built) place(); }
}

const ease = x => x*x*(3 - 2*x);
function camera(){
  const e = ease(F.p), dist = D0 - (D0 - Math.max(0.56, D0*0.52))*e;
  const drift = [-0.06 + 0.12*e, -0.03 + 0.05*e];
  const yaw = F.yaw, pitch = F.pitch;
  eye = [drift[0] + dist*Math.sin(yaw)*Math.cos(pitch), drift[1] + dist*Math.sin(pitch), dist*Math.cos(yaw)*Math.cos(pitch)];
  const at = [0, 0, 0], w = cv.width, h = cv.height, f = 1/TAN, n = 0.02, fa = 10;
  const z = eye.map((v, i) => v - at[i]), zl = Math.hypot(...z); z.forEach((v, i) => z[i] = v/zl);
  const x = [z[2], 0, -z[0]], xl = Math.hypot(...x); x.forEach((v, i) => x[i] = v/xl);
  const y = [z[1]*x[2] - z[2]*x[1], z[2]*x[0] - z[0]*x[2], z[0]*x[1] - z[1]*x[0]];
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const V = [x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0, -dot(x,eye),-dot(y,eye),-dot(z,eye),1];
  const P = [f*h/w,0,0,0, 0,f,0,0, 0,0,(fa+n)/(n-fa),-1, 0,0,2*fa*n/(n-fa),0];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) M[i*4+j] = P[j]*V[i*4] + P[4+j]*V[i*4+1] + P[8+j]*V[i*4+2] + P[12+j]*V[i*4+3];
}

function draw(){
  size(); camera();
  const w = cv.width, h = cv.height, layer = TEX[F.layer] || TEX.visible, visible = F.layer === 'visible' || !TEX[F.layer];
  gl.viewport(0, 0, w, h); gl.clearColor(0.016, 0.02, 0.04, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.useProgram(gasP); gl.bindVertexArray(mesh); gl.bindTexture(gl.TEXTURE_2D, layer);
  gl.uniformMatrix4fv(U.g_mvp, false, M); gl.uniform2f(U.g_res, w, h); gl.uniform1f(U.g_dim, 1 - 0.45*F.mix); gl.uniform1f(U.g_vis, visible ? 1 : 0);
  gl.drawElements(gl.TRIANGLES, mesh.n, gl.UNSIGNED_INT, 0);
  gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(starP); gl.bindVertexArray(starVAO);
  gl.uniformMatrix4fv(U.s_mvp, false, M); gl.uniform1f(U.s_camz, eye[2]); gl.uniform1f(U.s_hpx, h); gl.uniform1f(U.s_mx, F.mix); gl.uniform1f(U.s_d0, D0);
  gl.uniform1f(U.s_starK, visible ? 1 : F.layer === 'xray' ? 0.35 : 0.65); gl.uniform1f(U.s_xon, F.xstars ? 1 : 0); gl.uniform1i(U.s_sel, F.sel);
  gl.drawArrays(gl.POINTS, 0, starVAO.n);
}

// flight: 14 s in, 14 s back
function step(dt){
  if (F.play){ F.clock = (F.clock + dt/14) % 2; F.p = F.clock < 1 ? F.clock : 2 - F.clock; }
  const target = F.gaia ? 1 : 0; F.mix += Math.max(-dt/0.9, Math.min(dt/0.9, target - F.mix));
}
function loop(now){
  if (!F.open) return;
  F.raf = requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - (F.last || now))/1000); F.last = now;
  step(dt); draw();
}

// ---- panel ----
const fmt = n => Math.round(n).toLocaleString('en-US');
function note(){
  const m = DATA.fs.meta;
  $('flyNote').textContent = F.gaia
    ? 'Only stars with a Gaia DR4 distance, each at that distance (compressed). Typical errors are about 15 pc, far more than the depth of the nebula, so much of the spread is error.'
    : fmt(m.n) + ' stars, each one in Gaia DR4. Positions, colours and images are measured. The depth of the gas is a model, and star depth inside the cluster is for effect. Double-tap hides this panel.';
}
function layerNote(){
  const b = DATA.scene.bands || {};
  $('flyCredit').textContent = (F.layer === 'visible' ? DATA.scene.credit + '. Stars lifted from the picture; the gas behind them is filled in from its surroundings.'
    : ((b[F.layer] && b[F.layer].note) || '').replace(/The central star pulses here on purpose:.*?\(Gagné et al\. 1997\)\. /, '')) + (F.xstars ? ' × marks ' + fmt(DATA.hidden.length) + ' Chandra X-ray stars with no usable Gaia distance.' : '');
}
async function setLayer(name){
  if (name !== 'visible' && !TEX[name]){
    const b = DATA.scene.bands && DATA.scene.bands[name]; if (!b) return;
    $('flyInfo').textContent = 'Loading…';
    try { TEX[name] = texture(await loadImg(b.src)); $('flyInfo').textContent = ''; }
    catch (e) { $('flyInfo').textContent = 'That layer did not load.'; return; }
  }
  F.layer = name; sync(); layerNote(); T({ action: 'layer', layer: name }, true);
}
function sync(){
  for (const [id, on] of [['flyVis', F.layer === 'visible'], ['flyX', F.layer === 'xray'], ['flyIR', F.layer === 'infrared'], ['flyGaia', F.gaia], ['flyXs', F.xstars]]) $(id).setAttribute('aria-pressed', on);
  $('flyPlay').textContent = F.play ? 'Pause' : 'Play';
}
function info(i){
  F.sel = i;
  if (i < 0){ $('flyInfo').textContent = ''; return; }
  const { stars, hidden } = DATA;
  if (i >= stars.length){ const h = hidden[i - stars.length];
    $('flyInfo').textContent = 'Chandra X-ray source COUP ' + h[3] + ' · no usable Gaia distance'; return; }
  const s = stars[i], [, , , , , , , gmag, id, name, d, lo, hi] = s;
  $('flyInfo').textContent = (name ? name.replace('theta1', 'θ¹').replace('theta2', 'θ²') + ' · ' : '') + (gmag === null ? '' : 'G ' + gmag.toFixed(1) + ' · ') +
    (d === null ? 'no usable distance' : fmt(d) + ' pc (' + fmt(lo) + ' to ' + fmt(hi) + ')') + ' · Gaia DR4 ' + id;
}
function pick(cx, cy){
  const r = cv.getBoundingClientRect(), n = starVAO.n; let best = -1, bd = 22;
  for (let i = 0; i < n; i++){
    const extra = i >= DATA.stars.length;
    if (extra && !F.xstars) continue;
    if (!extra && F.gaia && DATA.stars[i][10] === null) continue;
    const o = i*6, k = F.mix, x = pos[o]*(1-k) + pos[o+3]*k, y = pos[o+1]*(1-k) + pos[o+4]*k, z = pos[o+2]*(1-k) + pos[o+5]*k;
    const w = M[3]*x + M[7]*y + M[11]*z + M[15]; if (w <= 0) continue;
    const sx = r.left + (( M[0]*x + M[4]*y + M[8]*z + M[12])/w*0.5 + 0.5)*r.width;
    const sy = r.top + (1 - ((M[1]*x + M[5]*y + M[9]*z + M[13])/w*0.5 + 0.5))*r.height;
    const d = Math.hypot(sx - cx, sy - cy); if (d < bd){ bd = d; best = i; }
  }
  info(best); if (best >= 0) T({ action: 'star' }, true);
}

async function open(){
  if (F.open || F.building) return;
  document.body.classList.add('fly'); cv.tabIndex = 0;
  if (!F.built){
    F.building = true; $('flyNote').textContent = 'Loading the stars and the picture…';
    try { await build(); } catch (e) { F.building = false; $('flyNote').textContent = 'Fly mode could not start. ' + (e && e.message ? e.message : ''); return; }
    F.building = false;
  }
  if (!document.body.classList.contains('fly')) return;      // closed while loading
  panel.hidden = false; F.open = true; F.last = 0; F.clock = 0; F.p = 0;
  F.play = !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  sync(); note(); layerNote(); info(-1); T({ action: 'open' }); window.__fly = F; window.__flyReady = true;
  if (!window.__manualFly) F.raf = requestAnimationFrame(loop);
  window.__flyStep = dt => { step(dt); draw(); };
}
function close(){
  F.open = false; cancelAnimationFrame(F.raf); document.body.classList.remove('fly');
  if (location.hash === '#fly') try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
}

$('btnFly').addEventListener('click', open);
$('flyExit').addEventListener('click', close);
$('flyPlay').addEventListener('click', () => { F.play = !F.play; if (F.play) F.clock = F.p; sync(); });
$('flyVis').addEventListener('click', () => setLayer('visible'));
$('flyX').addEventListener('click', () => setLayer('xray'));
$('flyIR').addEventListener('click', () => setLayer('infrared'));
$('flyGaia').addEventListener('click', () => { F.gaia = !F.gaia; sync(); note(); info(-1); T({ action: 'gaia-depth' }, true); });
$('flyXs').addEventListener('click', () => { F.xstars = !F.xstars; sync(); layerNote(); info(-1); T({ action: 'xray-stars' }, true); });
// drag to look around, pinch or scroll to move, tap a star
const ptr = new Map(); let moved = 0, pinch = 0, lastTap = 0;
const panel = document.querySelector('.flypanel');
const go = dp => { F.play = false; F.p = Math.min(1, Math.max(0, F.p + dp)); sync(); };
cv.addEventListener('pointerdown', e => { try { cv.setPointerCapture(e.pointerId); } catch (_) {} ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size === 1) moved = 0; pinch = 0; });
cv.addEventListener('pointermove', e => {
  const a = ptr.get(e.pointerId); if (!a) return;
  const dx = e.clientX - a[0], dy = e.clientY - a[1]; ptr.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
  if (ptr.size === 2){ const [p, q] = [...ptr.values()], d = Math.hypot(p[0]-q[0], p[1]-q[1]); if (pinch) go((d - pinch)/400); pinch = d; return; }
  F.yaw = Math.min(0.32, Math.max(-0.32, F.yaw - dx/500)); F.pitch = Math.min(0.26, Math.max(-0.26, F.pitch + dy/500));
});
const up = e => { if (ptr.has(e.pointerId) && ptr.size === 1 && moved < 8 && e.type === 'pointerup' && F.open){
    const t = performance.now(); if (t - lastTap < 320){ panel.hidden = !panel.hidden; lastTap = 0; } else { pick(e.clientX, e.clientY); lastTap = t; } } ptr.delete(e.pointerId); pinch = 0; };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); go(-e.deltaY/1500); }, { passive: false });
addEventListener('keydown', e => {
  if (!F.open) return;
  if (e.key === 'Escape') close();
  else if (e.key === 'ArrowUp') go(0.05); else if (e.key === 'ArrowDown') go(-0.05);
  else if (e.key === 'ArrowLeft') F.yaw = Math.min(0.32, F.yaw + 0.04); else if (e.key === 'ArrowRight') F.yaw = Math.max(-0.32, F.yaw - 0.04);
  else return;
  e.preventDefault(); e.stopImmediatePropagation();
}, true);
if (location.hash === '#fly') open();
addEventListener('hashchange', () => { if (location.hash === '#fly') open(); else if (F.open) close(); });
})();
