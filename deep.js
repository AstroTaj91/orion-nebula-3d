// Deep Field: fly back in time through the Hubble Ultra Deep Field.
// Every galaxy is a round cut-out of the real picture, placed along its line of sight at a depth set by its redshift
// (lookback time). Data: deep/ (tools/build_deepfield.py). The sideways spread is for viewing, not true distance.
(() => {
'use strict';
const $ = id => document.getElementById(id), cv = $('deep');
if (!cv) return;
const T = (d, once) => { if (window.track) window.track('deep', d, once); };
const FOV = 50*Math.PI/180, TAN = Math.tan(FOV/2), D0 = 1.0, K = 0.2, END = 12.8, SPEED = 0.5;   // K: depth per billion years
const F = { open: false, built: false, building: false, t: 0, play: true, yaw: 0, pitch: 0, layer: 'webb', measured: false, sel: -1, last: 0, raf: 0 };
let gl, prog, plane, U = {}, TEX = {}, DATA, N = 0, times, M = new Float32Array(16), V = new Float32Array(16), P = new Float32Array(16), S = 1;

// ---- time and redshift (flat universe, H0 = 70 km/s/Mpc, matter density 0.3)
const HT = 977.8/70, OM = 0.3, E = z => Math.sqrt(OM*(1 + z)**3 + 1 - OM);
function integrate(z){ const n = 400, x1 = Math.log(1 + z), h = x1/n; let s = 0;        // in ln(1+z)
  for (let i = 0; i <= n; i++){ const w = i === 0 || i === n ? 1 : i % 2 ? 4 : 2; s += w/E(Math.exp(i*h) - 1); } return HT*s*h/3; }
const AGE = integrate(3000), lookback = z => integrate(z);
function zAt(t){ let a = 0, b = 60; for (let i = 0; i < 40; i++){ const m = (a + b)/2; if (lookback(m) < t) a = m; else b = m; } return (a + b)/2; }

const VS = `#version 300 es
layout(location=0) in vec2 c; layout(location=1) in vec4 g; layout(location=2) in float k;   // g: u, v, radius, lookback
uniform mat4 V, P; uniform float S, cam, mo, hpx, whole; uniform int sel; out vec2 uv; out vec2 q; out float a;
void main(){
  float D = ${D0.toFixed(2)} + g.w*${K.toFixed(2)}, d = D - cam*${K.toFixed(2)};
  vec3 w = vec3((g.x - 0.5)*S*D, (0.5 - g.y)*S*D, -D);
  vec4 view = V*vec4(w, 1.0);
  float rad = g.z*S*D;
  float px = rad/max(-view.z, 0.01)*P[1][1]*hpx*0.5;                    // radius on screen, pixels
  float grow = clamp(max(px, 1.1)/max(px, 0.001), 1.0, 4.0), shrink = min(1.0, 0.17*hpx/max(px, 0.001));
  view.xy += c*rad*grow*shrink;
  gl_Position = P*view;
  uv = g.xy + vec2(c.x, -c.y)*g.z; q = c;
  a = smoothstep(0.07, 0.45, d) * (mo > 0.5 && k > 2.5 ? 0.0 : 1.0);
  if (gl_InstanceID == sel) a = max(a, 0.6);
  if (whole > 0.0){ w = vec3(c.x*0.5*S*${D0.toFixed(2)}, c.y*0.5*S*${D0.toFixed(2)}, -${D0.toFixed(2)}); gl_Position = P*V*vec4(w, 1.0); uv = vec2(0.5 + 0.5*c.x, 0.5 - 0.5*c.y); q = vec2(0.0); a = whole; }
}`;
const FS = `#version 300 es
precision highp float; in vec2 uv; in vec2 q; in float a; uniform sampler2D tex; out vec4 o;
void main(){ float r = length(q); if (r > 1.0 || a <= 0.0) discard;
  vec3 c = texture(tex, uv).rgb * a * smoothstep(1.0, 0.55, r); o = vec4(c, 1.0); }`;

const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(src)); i.src = src; });
const big = () => gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096 && Math.min(innerWidth, innerHeight)*(devicePixelRatio || 1) > 1200;
async function texture(layer){
  if (TEX[layer]) return TEX[layer];
  const img = await loadImg('deep/' + layer + (big() ? '.jpg' : '_2048.jpg'));
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return (TEX[layer] = t);
}
async function build(){
  gl = cv.getContext('webgl2', { antialias: false });
  if (!gl) throw new Error('This device has no WebGL2.');
  const r = await fetch('deep/galaxies.json'); if (!r.ok) throw new Error('The galaxy list did not load.');
  DATA = await r.json(); await texture(F.layer);
  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  for (const n of ['V','P','S','cam','mo','hpx','whole','sel']) U[n] = gl.getUniformLocation(prog, n);
  N = DATA.galaxies.length; times = new Float32Array(N);
  const inst = new Float32Array(N*5);
  DATA.galaxies.forEach((g, i) => { times[i] = lookback(g[3]); inst.set([g[0], g[1], g[2], times[i], g[4]], i*5); });
  plane = gl.createVertexArray(); gl.bindVertexArray(plane);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 20, 0); gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16); gl.vertexAttribDivisor(2, 1);
  F.built = true;
}

function camera(){
  const d = Math.min(devicePixelRatio || 1, 2), w = Math.round(cv.clientWidth*d), h = Math.round(cv.clientHeight*d);
  if (cv.width !== w || cv.height !== h){ cv.width = w; cv.height = h; }
  const aspect = w/Math.max(1, h); S = 2*TAN*Math.max(1, aspect);          // the picture fills the screen at the start
  const f = 1/TAN, n = 0.02, fa = 20;
  P.set([f/aspect,0,0,0, 0,f,0,0, 0,0,(fa+n)/(n-fa),-1, 0,0,2*fa*n/(n-fa),0]);
  const cy = Math.cos(F.yaw), sy = Math.sin(F.yaw), cp = Math.cos(F.pitch), sp = Math.sin(F.pitch), z = F.t*K;
  // look-around: turn about a point one unit ahead of the camera, so nearer and farther galaxies slide apart
  const pivot = z + 1.0, R = [cy, sp*sy, -cp*sy, 0, 0, cp, sp, 0, sy, -sp*cy, cp*cy, 0];
  const tx = R[8]*pivot, ty = R[9]*pivot, tz = R[10]*pivot - 1.0;
  V.set([R[0],R[1],R[2],0, R[4],R[5],R[6],0, R[8],R[9],R[10],0, tx,ty,tz,1]);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) M[i*4+j] = P[j]*V[i*4] + P[4+j]*V[i*4+1] + P[8+j]*V[i*4+2] + P[12+j]*V[i*4+3];
}
function draw(){
  camera();
  gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0.008, 0.01, 0.02, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(prog); gl.bindVertexArray(plane); gl.bindTexture(gl.TEXTURE_2D, TEX[F.layer]);
  gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);   // overlapping cut-outs never add up
  gl.uniformMatrix4fv(U.V, false, V); gl.uniformMatrix4fv(U.P, false, P); gl.uniform1f(U.S, S); gl.uniform1f(U.cam, F.t);
  gl.uniform1f(U.mo, F.measured ? 1 : 0); gl.uniform1f(U.hpx, cv.height); gl.uniform1i(U.sel, F.sel);
  const whole = F.measured ? 0 : Math.max(0, 1 - F.t/0.7);
  if (whole > 0){ gl.uniform1f(U.whole, whole); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); }   // the photograph itself, at the start
  gl.uniform1f(U.whole, 0); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);
  ring();
}
// where galaxy i is on screen, in CSS pixels, or null
function screen(i){
  const g = DATA.galaxies[i], D = D0 + times[i]*K, x = (g[0] - 0.5)*S*D, y = (0.5 - g[1])*S*D, z = -D;
  const w = M[3]*x + M[7]*y + M[11]*z + M[15]; if (w <= 0.02) return null;
  const r = cv.getBoundingClientRect(), px = (M[0]*x + M[4]*y + M[8]*z + M[12])/w, py = (M[1]*x + M[5]*y + M[9]*z + M[13])/w;
  if (Math.abs(px) > 1 || Math.abs(py) > 1) return null;
  return { x: r.left + (px*0.5 + 0.5)*r.width, y: r.top + (0.5 - py*0.5)*r.height, r: g[2]*S*D/w*P[5]*r.height*0.5, d: D - F.t*K };
}
function ring(){
  const el = $('deepRing'), s = F.sel >= 0 ? screen(F.sel) : null;
  el.hidden = !s; if (!s) return;
  const r = Math.max(13, Math.min(s.r*1.2, 90));
  el.style.cssText = `left:${s.x - r}px;top:${s.y - r}px;width:${2*r}px;height:${2*r}px`;
}
const fmt = n => Math.round(n).toLocaleString('en-US'), gyr = v => v.toFixed(1) + ' billion';
function hud(){
  const t = F.t;
  $('deepHud').innerHTML = t < 0.05 ? '<b>Today</b> · drag to look around, press play to travel back'
    : `<b>${gyr(t)} years back</b> · redshift ${zAt(t).toFixed(t < 12 ? 2 : 1)} · universe ${gyr(AGE - t)} years old`;
  if (document.activeElement !== $('deepTime')) $('deepTime').value = t;
}
function info(i){
  F.sel = i;
  if (i < 0){ $('deepInfo').textContent = ''; return; }
  const g = DATA.galaxies[i], z = g[3], how = ['measured by Webb', 'measured', 'measured (coarser, Hubble)', 'estimated from colour'][g[4]];
  $('deepInfo').innerHTML = `<b>Redshift ${g[4] === 3 ? '≈ ' + z.toFixed(1) : z.toFixed(3)}</b>, ${how}` +
    (g[4] === 3 ? ` (${g[5]} to ${g[6]})` : '') + `. Light left ${gyr(times[i])} years ago, when the universe was ${gyr(AGE - times[i])} years old.`;
}
function pick(cx, cy){
  let best = -1, bs = 1e9;
  for (let i = 0; i < N; i++){
    if (F.measured && DATA.galaxies[i][4] > 2) continue;
    const s = screen(i); if (!s || s.d < 0.2) continue;
    const d = Math.hypot(s.x - cx, s.y - cy); if (d > Math.max(18, s.r)) continue;
    const score = d - 0.6*Math.min(s.r, 40);                    // prefer the larger galaxy under the finger
    if (score < bs){ bs = score; best = i; }
  }
  info(best); if (best >= 0) T({ action: 'galaxy' }, true);
}
function notes(){
  const m = DATA.meta, n = m.n_webb_spec + m.n_other_spec + m.n_grism;
  $('deepNote').textContent = F.measured ? `Only the ${fmt(n)} galaxies with a measured redshift.`
    : `${fmt(m.n)} galaxies found by Webb. ${fmt(n)} have a measured redshift; the rest are estimates from colour. Double-tap hides this panel.`;
  const c = m.check;
  $('deepCredit').textContent = `Depth follows lookback time. The sideways spread is for viewing, not true distance. Pictures: Hubble eXtreme Deep Field (NASA, ESA, G. Illingworth, D. Magee, P. Oesch, R. Bouwens and the HUDF09 Team), filters F775W, F606W, F435W; Webb NIRCam F444W, F200W, F090W from JADES (NASA, ESA, CSA, STScI), gaps between detectors filled from the other filters. Upright crop ${(m.side_arcsec/60).toFixed(1)} arcmin wide, turned ${Math.abs(Math.round(m.north_angle_deg))}° from north-up. Redshifts: JADES DR4 spectra (grades A to C), then the CANDELS GOODS-S table (Kodra et al.), else the JADES DR2 colour estimate. Estimates tested on ${fmt(c.photo_vs_spec_n)} galaxies with spectra: typical miss ${(100*c.photo_median_abs_dz).toFixed(1)}% in (1+z), ${(100*c.photo_outlier_frac).toFixed(1)}% badly wrong. Faint (signal-to-noise under 10) and uncertain detections are left out. Each galaxy is a round cut-out, so a neighbour can show inside it. Lookback time: flat universe, H0 = 70, matter 0.3. Visits are counted anonymously, without cookies.`;
}
function sync(){
  for (const [id, on] of [['deepWebb', F.layer === 'webb'], ['deepHubble', F.layer === 'hubble'], ['deepMeas', F.measured]]) $(id).setAttribute('aria-pressed', on);
  $('deepPlay').textContent = F.play ? 'Pause' : 'Play';
}
function step(dt){
  if (F.play){ F.t += dt*SPEED*Math.min(1, 0.25 + F.t/2); if (F.t >= END){ F.t = END; F.play = false; sync(); } }
  hud(); draw();
}
function loop(now){
  if (!F.open) return;
  F.raf = requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - (F.last || now))/1000); F.last = now; step(dt);
}
async function open(){
  if (F.open || F.building) return;
  document.body.classList.add('deep'); cv.tabIndex = 0;
  if (!F.built){
    F.building = true; $('deepHud').textContent = 'Loading 7,000 galaxies…';
    try { await build(); } catch (e) { F.building = false; $('deepHud').textContent = 'The Deep Field could not start. ' + (e && e.message ? e.message : ''); return; }
    F.building = false;
  }
  if (!document.body.classList.contains('deep')) return;
  F.open = true; F.last = 0; F.t = 0; F.yaw = F.pitch = 0;
  F.play = !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  $('deepPanel').hidden = false; sync(); notes(); info(-1); T({ action: 'open' }); window.__deep = F;
  window.__deepStep = step; window.__deepReady = true;
  if (!window.__manualDeep) F.raf = requestAnimationFrame(loop); else step(0);
}
function close(){ F.open = false; cancelAnimationFrame(F.raf); document.body.classList.remove('deep'); $('deepRing').hidden = true; }
window.Deep = { open, close };

const go = t => { F.play = false; F.t = Math.min(END, Math.max(0, t)); sync(); if (F.open) { hud(); draw(); } };
$('deepTime').addEventListener('input', e => { go(parseFloat(e.target.value)); T({ action: 'time' }, true); });
$('deepPlay').addEventListener('click', () => { if (!F.play && F.t >= END - 0.01) F.t = 0; F.play = !F.play; sync(); });
async function layer(name){
  try { await texture(name); } catch (e) { $('deepInfo').textContent = 'That picture did not load.'; return; }
  F.layer = name; sync(); if (F.open) draw(); T({ action: 'layer', layer: name }, true);
}
$('deepWebb').addEventListener('click', () => layer('webb'));
$('deepHubble').addEventListener('click', () => layer('hubble'));
$('deepMeas').addEventListener('click', () => { F.measured = !F.measured; sync(); notes(); info(-1); if (F.open) draw(); T({ action: 'measured' }, true); });
const ptr = new Map(); let moved = 0, pinch = 0, lastTap = 0;
cv.addEventListener('pointerdown', e => { try { cv.setPointerCapture(e.pointerId); } catch (_) {} ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size === 1) moved = 0; pinch = 0; });
cv.addEventListener('pointermove', e => {
  const a = ptr.get(e.pointerId); if (!a) return;
  const dx = e.clientX - a[0], dy = e.clientY - a[1]; ptr.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
  if (ptr.size === 2){ const [p, q] = [...ptr.values()], d = Math.hypot(p[0]-q[0], p[1]-q[1]); if (pinch) go(F.t + (d - pinch)/60); pinch = d; return; }
  F.yaw = Math.min(0.35, Math.max(-0.35, F.yaw + dx/400)); F.pitch = Math.min(0.28, Math.max(-0.28, F.pitch + dy/400));
});
const up = e => { if (ptr.has(e.pointerId) && ptr.size === 1 && moved < 8 && e.type === 'pointerup' && F.open){
    const t = performance.now(); if (t - lastTap < 320){ $('deepPanel').hidden = !$('deepPanel').hidden; lastTap = 0; } else { pick(e.clientX, e.clientY); lastTap = t; draw(); } }
  ptr.delete(e.pointerId); pinch = 0; };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); go(F.t - e.deltaY/300); }, { passive: false });
cv.addEventListener('keydown', e => {
  if (e.key === 'ArrowUp') go(F.t + 0.4); else if (e.key === 'ArrowDown') go(F.t - 0.4);
  else if (e.key === 'ArrowLeft') F.yaw = Math.max(-0.35, F.yaw - 0.05); else if (e.key === 'ArrowRight') F.yaw = Math.min(0.35, F.yaw + 0.05);
  else return;
  e.preventDefault(); if (F.open) draw();
});
})();
