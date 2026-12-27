/* Gaia tab. The stars of the Hubble field at their Gaia DR3 distances, each with its 1-sigma distance error drawn as a line.
   Plain Canvas 2D, orthographic view (so the image plane is an exact affine drawing). No libraries.
   Data: stars.json, built from the Gaia DR3 cone service at MAST. Fields per star:
   [u, v, d_pc, d_lo, d_hi, class (0 cluster, 1 foreground, 2 background), G, pmra_rel, pmdec_rel, poor_fit, source_id, name]
   u, v are image fractions from the top-left of the Hubble frame (north up, east left). */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const cv = $('gaia'); if (!cv) return;
const T = (name, data, once) => { if (window.track) window.track(name, data, once); };   // usage counts, see index.html
const ctx = cv.getContext('2d');
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const D_NEAR = 250, D_FAR = 650;                         // distance window that is drawn, pc
const COL = ['#ffb46b', '#8fd3ff', '#c9b8ff'];            // cluster, foreground, background; the shapes differ too
const INK = '#e9e4dc', DIM = '#9a958d', BG = '#04050a';
const FONT = '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
const HOME = { yaw: -1.08, pitch: 0.2, zoom: 1 };
const G = { ready: false, loading: false, failed: false, stars: [], meta: null, img: null, W: 3.4, d0: 392.5, K: 60,
  yaw: HOME.yaw, pitch: HOME.pitch, zoom: 1, stretch: 1, gStretch: 1, bars: true, field: true, sel: -1,
  sway: !REDUCED, t: 0, dirty: true, raf: 0, last: 0, near: 0, far: 0, pts: [] };
const fmt = n => Math.round(n).toLocaleString('en-US');
const greek = s => s.replace('theta1', 'θ¹').replace('theta2', 'θ²');

// ---------------- data ----------------
function load(){
  if (G.ready || G.loading) return; G.loading = true;
  const im = new Image(); im.onload = () => { G.img = im; G.dirty = true; }; im.src = 'plane_1024.jpg';
  fetch('stars.json').then(r => { if (!r.ok) throw new Error('stars.json ' + r.status); return r.json(); }).then(j => {
    G.meta = j.meta; G.d0 = j.meta.d_cluster_pc;
    G.W = 2*G.d0*Math.tan(j.meta.fov_arcmin/60*Math.PI/180/2);            // width of the field at the cluster distance, pc
    G.K = Math.round(0.5*(D_FAR - D_NEAR)/G.W);                           // sky stretch that makes the field half as wide as the distance window
    G.stars = j.stars; G.near = j.stars.filter(s => s[2] < D_NEAR).length; G.far = j.stars.filter(s => s[2] > D_FAR).length;
    G.ready = true; G.loading = false; G.dirty = true; texts();
    const V = window.GAIA_VIEW;        // optional starting view for embeds and tests: {yaw, pitch, zoom, stretch, sway, sel}
    if (V){ for (const k of ['yaw', 'pitch', 'zoom', 'sel']) if (V[k] !== undefined) G[k] = V[k];
      if (V.stretch !== undefined) G.stretch = G.gStretch = V.stretch; G.sway = !!V.sway; texts(); info(); }
    window.__gaiaReady = true;
  }).catch(e => { console.error(e); G.failed = true; G.loading = false; $('gaiaNote').textContent = 'The star table could not be loaded. Reload the page to try again.'; });
}
function texts(){
  const m = G.meta; if (!m) return;
  $('gaiaSub').textContent = 'Gaia DR3 · ' + fmt(m.n_good) + ' stars · cluster at ' + Math.round(m.d_cluster_pc) + ' ± ' + Math.round(m.d_cluster_err_pc) + ' pc';
  $('gaiaNote').innerHTML = 'Gaia puts the cluster at <b>' + Math.round(m.d_cluster_pc) + ' ± ' + Math.round(m.d_cluster_err_pc) + ' pc</b> and separates foreground and background stars. ' +
    'Within the cluster a typical star is known to <b>±' + Math.round(m.sig_med_pc) + ' pc</b> (best ±' + m.sig_best_pc.toFixed(1) + '), and the nebula is about ' + m.relief_pc + ' pc deep in the model. So Gaia cannot place a star inside the nebula.';
  $('gaiaKey').innerHTML = '<span><i class="k0"></i>cluster ' + fmt(m.n_cluster) + '</span><span><i class="k1"></i>foreground ' + fmt(m.n_fore) + '</span><span><i class="k2"></i>background ' + fmt(m.n_back) + '</span>';
  $('gaiaCredit').textContent = 'Stars: ESA Gaia DR3 via MAST. Distance is 1/parallax with a +' + m.zero_point_mas + ' mas zero point; kept RUWE < 1.4 and parallax S/N > 5 (' + m.n_poor_fit_kept + ' bright stars with a poorer fit kept and flagged). ' +
    (G.gStretch > 0.5 ? 'Sky stretched ×' + G.K + ' so the field can be seen; distances are to scale. ' : 'Sky and distance on one scale: the whole Hubble field is the thin sliver at ' + Math.round(m.d_cluster_pc) + ' pc. ') +
    (G.near + G.far) + ' stars outside ' + D_NEAR + ' to ' + D_FAR + ' pc are not drawn (' + G.near + ' nearer, ' + G.far + ' farther). Visits are counted anonymously, without cookies.';
  $('gTrue').setAttribute('aria-pressed', G.gStretch < 0.5); $('gBars').setAttribute('aria-pressed', G.bars); $('gField').setAttribute('aria-pressed', G.field);
}
function info(){
  const s = G.stars[G.sel], el = $('gaiaInfo');
  if (!s){ el.textContent = ''; return; }
  const cls = ['cluster member', 'foreground star', 'background star'][s[5]];
  el.innerHTML = '<b>' + (s[11] ? greek(s[11]) : 'Gaia DR3 ' + s[10]) + '</b> · ' + s[2].toFixed(0) + ' pc (+' + (s[4] - s[2]).toFixed(0) + ' −' + (s[2] - s[3]).toFixed(0) + ') · ' + cls +
    (s[6] != null ? ' · G ' + s[6].toFixed(1) : '') + (s[9] ? ' · fit flagged (RUWE ≥ 1.4)' : '') +
    (s[11] && G.meta.notes && G.meta.notes[s[11]] ? '<br>' + G.meta.notes[s[11]] : '');
}

// ---------------- view ----------------
function basis(){
  const yaw = G.yaw + (G.sway ? 0.2*Math.sin(G.t*0.3) : 0), cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(G.pitch), sp = Math.sin(G.pitch);
  return { ax: [cy, 0, sy], ay: [sy*sp, cp, -cy*sp], az: [-sy*cp, sp, cy*cp] };   // screen right, screen up, toward the viewer
}
function region(){
  const w = cv.clientWidth, h = cv.clientHeight;
  if (w >= 900) return [470, 24, w - 24, h - 30];                                 // wide screens: the panel sits bottom-left, draw to its right
  const top = document.querySelector('.top'), pan = document.querySelector('.panel.only-gaia');
  const pr = pan ? pan.getBoundingClientRect() : null;      // fixed elements have no offsetParent, so test the box itself
  const y0 = top ? top.getBoundingClientRect().bottom + 8 : 110, y1 = pr && pr.height > 0 ? pr.top - 30 : h - 30;
  return [10, y0, w - 10, Math.max(y1, y0 + 120)];
}
function draw(){
  const dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w*dpr) || cv.height !== Math.round(h*dpr)){ cv.width = Math.round(w*dpr); cv.height = Math.round(h*dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = BG; ctx.fillRect(0, 0, w, h);
  if (!G.ready) return;
  const { ax, ay, az } = basis(), R = region(), rw = R[2] - R[0], rh = R[3] - R[1];
  const span = D_FAR - D_NEAR, k = Math.pow(G.K, G.stretch), half = G.W*k/2;
  const s = Math.min(rw/(span*0.882 + 0.5*span*0.47), rh/(0.5*span + span*0.1))*0.94*G.zoom;      // pixels per parsec
  const pz = (G.d0 - (D_NEAR + D_FAR)/2)/G.zoom;                                                 // the screen centre looks at the window's middle, and at the nebula when zoomed in
  const cx = (R[0] + R[2])/2, cyy = (R[1] + R[3])/2;
  const P = (X, Y, Z) => [cx + s*(ax[0]*X + ax[1]*Y + ax[2]*(Z - pz)), cyy - s*(ay[0]*X + ay[1]*Y + ay[2]*(Z - pz))];
  const dzx = s*ax[2], dzy = -s*ay[2];                 // screen step for one parsec toward Earth
  const frontSign = az[2] >= 0 ? 1 : -1;

  // distance axis, drawn under the sky plane
  const yAx = -half - 14/s;
  const a0 = P(0, yAx, G.d0 - D_NEAR), a1 = P(0, yAx, G.d0 - D_FAR);
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(233,228,220,.45)'; ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); ctx.stroke();
  ctx.font = '10px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const step = Math.abs(s*50*ax[2]) > 46 ? 50 : 100, up = P(0, yAx + 1, 0), o0 = P(0, yAx, 0), ux = up[0] - o0[0], uy = up[1] - o0[1], ul = Math.hypot(ux, uy) || 1;
  const label = (t, x, y, col) => { ctx.lineWidth = 3; ctx.strokeStyle = BG; ctx.strokeText(t, x, y); ctx.fillStyle = col; ctx.fillText(t, x, y); };
  for (let d = Math.ceil(D_NEAR/step)*step; d <= D_FAR; d += step){
    const p = P(0, yAx, G.d0 - d); ctx.strokeStyle = 'rgba(233,228,220,.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] - ux/ul*5, p[1] - uy/ul*5); ctx.stroke();
    label(d + (d === Math.ceil(D_NEAR/step)*step ? ' pc' : ''), p[0], p[1] + 8, DIM);
  }
  const earthLeft = a0[0] < a1[0];
  ctx.textAlign = earthLeft ? 'left' : 'right'; label(earthLeft ? '← Earth' : 'Earth →', a0[0], a0[1] + 22, DIM);
  ctx.textAlign = earthLeft ? 'right' : 'left'; label(earthLeft ? 'farther →' : '← farther', a1[0], a1[1] + 22, DIM);
  { const p = P(0, yAx, 0); ctx.strokeStyle = COL[0]; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(p[0], p[1] + 5); ctx.lineTo(p[0], p[1] - 5); ctx.stroke();
    ctx.textAlign = 'center'; label('nebula ' + Math.round(G.d0) + ' pc', p[0], p[1] + 22, COL[0]); }

  // stars: screen position, ends of the error line, which side of the image plane
  const pts = G.pts; pts.length = 0;
  const rs = Math.max(0.55, Math.min(1, 2*half*s/240));          // smaller dots when the plane is drawn small
  for (let i = 0; i < G.stars.length; i++){
    const st = G.stars[i], d = st[2]; if (d < D_NEAR || d > D_FAR) continue; if (!G.field && st[5] !== 0) continue;
    const p = P((st[0] - 0.5)*G.W*k, (0.5 - st[1])*G.W*k, G.d0 - d);
    const lo = Math.max(st[3], D_NEAR), hi = Math.min(st[4], D_FAR), g = st[6] == null ? 16 : st[6];
    pts.push({ i, x: p[0], y: p[1], x0: p[0] + dzx*(d - lo), y0: p[1] + dzy*(d - lo), x1: p[0] - dzx*(hi - d), y1: p[1] - dzy*(hi - d),
      c: st[5], r: rs*Math.max(1.0, Math.min(3.4, 3.3 - 0.2*(g - 7))), front: frontSign*(G.d0 - d) > 0 });
  }
  const group = front => {
    for (let c = 2; c >= 0; c--){
      if (G.bars){ ctx.beginPath(); for (const q of pts) if (q.front === front && q.c === c){ ctx.moveTo(q.x0, q.y0); ctx.lineTo(q.x1, q.y1); }
        ctx.strokeStyle = COL[c]; ctx.globalAlpha = c === 0 ? 0.2 : 0.42; ctx.lineWidth = 1; ctx.stroke(); }
      ctx.globalAlpha = 0.95; ctx.beginPath();
      for (const q of pts) if (q.front === front && q.c === c){
        if (c === 2) ctx.rect(q.x - q.r*0.9, q.y - q.r*0.9, q.r*1.8, q.r*1.8); else { ctx.moveTo(q.x + q.r + (c === 1 ? 0.6 : 0), q.y); ctx.arc(q.x, q.y, q.r + (c === 1 ? 0.6 : 0), 0, 6.2832); } }
      if (c === 1){ ctx.strokeStyle = COL[1]; ctx.lineWidth = 1.3; ctx.stroke(); } else { ctx.fillStyle = COL[c]; ctx.fill(); }
      ctx.globalAlpha = 1;
    }
  };
  group(false);
  // the Hubble image as a plane at the cluster distance
  const O = P(-half, half, 0), ex = P(half, half, 0), ey = P(-half, -half, 0), br = P(half, -half, 0);
  if (G.img){ const N = G.img.naturalWidth; ctx.save(); ctx.globalAlpha = 0.9;
    ctx.setTransform(dpr*(ex[0] - O[0])/N, dpr*(ex[1] - O[1])/N, dpr*(ey[0] - O[0])/N, dpr*(ey[1] - O[1])/N, dpr*O[0], dpr*O[1]);
    ctx.drawImage(G.img, 0, 0); ctx.restore(); }
  ctx.strokeStyle = 'rgba(233,228,220,.55)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(O[0], O[1]); ctx.lineTo(ex[0], ex[1]); ctx.lineTo(br[0], br[1]); ctx.lineTo(ey[0], ey[1]); ctx.closePath(); ctx.stroke();
  group(true);

  // the typical error, drawn to scale above the plane
  { const m = G.meta, top = P(0, half + 16/s, 0), e = m.sig_med_pc, q0 = [top[0] + dzx*e, top[1] + dzy*e], q1 = [top[0] - dzx*e, top[1] - dzy*e];
    ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]);
    for (const q of [q0, q1]){ ctx.moveTo(q[0], q[1] - 4); ctx.lineTo(q[0], q[1] + 4); } ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; label('typical error ±' + Math.round(e) + ' pc', top[0], Math.min(q0[1], q1[1]) - 6, INK); }

  // names of the bright stars, and the selected star
  ctx.textBaseline = 'middle';
  if (G.stretch > 0.5 || G.zoom > 6){      // names in one column beside the stars, spaced so they never overlap
    const named = pts.filter(q => G.stars[q.i][11]).sort((a, b) => a.y - b.y);
    if (named.length){ const lx = Math.max.apply(null, named.map(q => q.x)) + 22; let ly = -1e9; ctx.textAlign = 'left';
      for (const q of named){ const y = Math.max(q.y - 16, ly + 13); ly = y;
        ctx.strokeStyle = 'rgba(233,228,220,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(q.x + 3, q.y - 2); ctx.lineTo(lx - 4, y); ctx.stroke();
        label(greek(G.stars[q.i][11]), lx, y, INK); } } }
  const sel = pts.find(q => q.i === G.sel);
  if (sel){ ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sel.x0, sel.y0); ctx.lineTo(sel.x1, sel.y1); ctx.stroke();
    ctx.beginPath(); ctx.arc(sel.x, sel.y, sel.r + 5, 0, 6.2832); ctx.stroke(); }
  window.__gaiaFrames = (window.__gaiaFrames || 0) + 1;
}
function tick(now){
  G.raf = requestAnimationFrame(tick);
  const dt = Math.min((now - G.last)/1000 || 0.016, 0.05); G.last = now;
  if (G.sway && G.ready){ G.t += dt; G.dirty = true; }
  if (Math.abs(G.gStretch - G.stretch) > 0.002){ G.stretch += (G.gStretch - G.stretch)*(1 - Math.exp(-dt*5)); G.dirty = true; } else if (G.stretch !== G.gStretch){ G.stretch = G.gStretch; G.dirty = true; }
  if (G.dirty){ G.dirty = false; draw(); }
}
const start = () => { if (!G.raf){ G.last = performance.now(); G.dirty = true; G.raf = requestAnimationFrame(tick); } };
const stop = () => { if (G.raf){ cancelAnimationFrame(G.raf); G.raf = 0; } };

// ---------------- input ----------------
const pointers = new Map(); let moved = 0, downAt = 0, pinch = 0;
const hold = () => { T('explore', { view: 'gaia' }, true); if (G.sway){ G.yaw += 0.2*Math.sin(G.t*0.3); G.sway = false; } };
const zoom = f => { G.zoom = Math.max(0.6, Math.min(80, G.zoom*f)); G.dirty = true; };
cv.addEventListener('pointerdown', e => { try { cv.setPointerCapture(e.pointerId); } catch (_) {} pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 1){ moved = 0; downAt = performance.now(); } pinch = 0; });
cv.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) return; const pr = pointers.get(e.pointerId), dx = e.clientX - pr[0], dy = e.clientY - pr[1];
  pointers.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
  if (pointers.size === 1){ if (moved < 6) return; hold(); G.yaw += dx*0.006; G.pitch = Math.max(-1.3, Math.min(1.3, G.pitch + dy*0.006)); G.dirty = true; }
  else if (pointers.size === 2){ const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch){ hold(); zoom(d/pinch); } pinch = d; }
});
const up = e => { if (!pointers.has(e.pointerId)) return; pointers.delete(e.pointerId); pinch = 0;
  if (pointers.size === 0 && moved < 8 && performance.now() - downAt < 400){ const r = cv.getBoundingClientRect(); pick(e.clientX - r.left, e.clientY - r.top); } };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { e.preventDefault(); hold(); zoom(Math.exp(-e.deltaY*0.0012)); }, { passive: false });
cv.addEventListener('keydown', e => { const key = e.key; let used = true;
  if (key === 'ArrowLeft') G.yaw -= 0.08; else if (key === 'ArrowRight') G.yaw += 0.08;
  else if (key === 'ArrowUp') G.pitch = Math.min(1.3, G.pitch + 0.08); else if (key === 'ArrowDown') G.pitch = Math.max(-1.3, G.pitch - 0.08);
  else if (key === '+' || key === '=') zoom(1.18); else if (key === '-') zoom(0.85); else used = false;
  if (used){ e.preventDefault(); hold(); G.dirty = true; } });
function pick(x, y){
  let best = -1, bd = 24*24;
  for (const q of G.pts){ const d = (q.x - x)*(q.x - x) + (q.y - y)*(q.y - y); if (d < bd){ bd = d; best = q.i; } }
  hold(); G.sel = best; G.dirty = true; info();
  if (best >= 0) T('gaia_star', { star: G.stars[best][11] || 'unnamed', group: ['cluster', 'foreground', 'background'][G.stars[best][5]] });
}
$('gTrue').addEventListener('click', () => { G.gStretch = G.gStretch > 0.5 ? 0 : 1; texts(); G.dirty = true; T('gaia_button', { button: 'true_scale' }, true); });
$('gBars').addEventListener('click', () => { G.bars = !G.bars; texts(); G.dirty = true; T('gaia_button', { button: 'errors' }, true); });
$('gField').addEventListener('click', () => { G.field = !G.field; if (G.sel >= 0 && !G.field && G.stars[G.sel][5] !== 0){ G.sel = -1; info(); } texts(); G.dirty = true; T('gaia_button', { button: 'field_stars' }, true); });
$('gReset').addEventListener('click', () => { hold(); G.yaw = HOME.yaw; G.pitch = HOME.pitch; G.zoom = 1; G.gStretch = 1; texts(); G.dirty = true; T('gaia_button', { button: 'reset' }, true); });
window.addEventListener('resize', () => { G.dirty = true; });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { G.dirty = true; });

// ---------------- tabs ----------------
const tabs = { nebula: $('tabNebula'), gaia: $('tabGaia') };
function setTab(t, fromUser){
  document.body.dataset.tab = t;
  for (const k in tabs) if (tabs[k]){ tabs[k].setAttribute('aria-selected', k === t); tabs[k].tabIndex = k === t ? 0 : -1; }
  if (t === 'gaia'){ load(); start(); } else stop();
  if (fromUser || t === 'gaia') T('tab', { tab: t, via: fromUser ? 'button' : 'link' });
  if (fromUser) try { history.replaceState(null, '', t === 'gaia' ? '#gaia' : location.pathname + location.search); } catch (_) {}
}
if (tabs.nebula) tabs.nebula.addEventListener('click', () => setTab('nebula', true));
if (tabs.gaia) tabs.gaia.addEventListener('click', () => setTab('gaia', true));
document.querySelector('.tabs').addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft'){ const t = document.body.dataset.tab === 'gaia' ? 'nebula' : 'gaia'; setTab(t, true); tabs[t].focus(); } });
window.addEventListener('hashchange', () => setTab(location.hash === '#gaia' ? 'gaia' : 'nebula', false));
setTab(location.hash === '#gaia' ? 'gaia' : 'nebula', false);
window.__gaia = G; window.__gaiaDraw = draw;
})();
