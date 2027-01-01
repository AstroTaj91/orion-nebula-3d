/* Gaia tab. The stars of the Hubble field at their Gaia DR4 distances, each with its 1-sigma distance error drawn as a line.
   Plain Canvas 2D, orthographic view (so the image plane is an exact affine drawing). No libraries.
   Data: stars.json, built by tools/build_stars_dr4.py from the ESA Gaia Archive (DR4). Fields per star:
   [u, v, d_pc, d_lo, d_hi, class (0 cluster, 1 foreground, 2 background), G, pmra_rel, pmdec_rel, poor_fit, source_id, name]
   u, v are image fractions from the top-left of the Hubble frame (north up, east left).
   Two additions:
   - Telescope slider. At 2 AU (Gaia) the view is the real data. Beyond that it is a simulation: each error shrinks as
     2 AU / separation, and cluster members settle toward an ASSUMED depth (the cluster taken to be as deep as it is wide).
     The noise is not re-drawn: it is each star's real Gaia offset from its assumed depth, scaled down.
   - Hidden stars. Chandra X-ray sources with an optical or infrared counterpart that Gaia cannot place: [u, v, log N_H, COUP number, 1 if Gaia has no source].
     They have no distance, so they are drawn on the image plane. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const cv = $('gaia'); if (!cv) return;
const T = (name, data, once) => { if (window.track) window.track(name, data, once); };   // usage counts, see index.html
const ctx = cv.getContext('2d');
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const CARINA = location.hash.startsWith('#carina');      // the same view draws either nebula's stars
let D_NEAR = 250, D_FAR = 650;                           // distance window drawn with the real data, pc
let AU_TRUE = 50;   // separation where the typical error matches the model depth; set from the data on load
const AU_GAIA = 2, AU_MAX = 200, AU_OPEN = 20;   // Gaia's baseline; slider end; where the view starts and stops closing in
const HCOL = ['#ffd9df', '#ff8fa6', '#ff3d6e', '#b9b4ad'];     // hidden stars: light, medium, heavy gas in front; grey = not measured
const COL = ['#ffb46b', '#8fd3ff', '#c9b8ff'];            // cluster, foreground, background; the shapes differ too
const INK = '#e9e4dc', DIM = '#9a958d', BG = '#04050a';
const FONT = '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
const HOME = { yaw: -1.08, pitch: 0.2, zoom: 1 };
const G = { ready: false, loading: false, failed: false, stars: [], meta: null, img: null, W: 3.4, d0: 392.5, K: 60,
  yaw: HOME.yaw, pitch: HOME.pitch, zoom: 1, stretch: 1, gStretch: 1, bars: true, field: true, sel: -1,
  sway: !REDUCED, t: 0, dirty: true, raf: 0, last: 0, near: 0, far: 0, pts: [],
  au: AU_GAIA, gAu: AU_GAIA, z: [], hid: [], hidden: false, hpts: [], selH: -1, topic: 'gaia' };
const sim = () => G.au > AU_GAIA*1.01;
// The drawn window follows the telescope separation. Up to 20 AU it stays put while the errors shrink.
// From 20 to 55 AU it closes in on the nebula until sky and distance share one scale. Beyond that it holds.
function win(au){
  if (CARINA) return { f: 1, H: (D_FAR - D_NEAR)/2, near: D_NEAR, far: D_FAR, K: (D_FAR - D_NEAR)/2/G.W };   // fixed window, errors are far wider than Orion's
  const t = Math.max(0, Math.min(1, Math.log(au/AU_OPEN)/Math.log(AU_TRUE/AU_OPEN)));
  const H = 200*Math.pow(1.25*G.W/200, t);                 // pc; 200 gives the 250 to 650 pc window
  return { f: AU_GAIA/au, H, near: G.d0 - 0.71*H, far: G.d0 + 1.29*H, K: Math.max(1, H/G.W) };
}
const fe = e => e >= 9.95 ? String(Math.round(e)) : e >= 0.995 ? e.toFixed(1) : e.toFixed(2);     // an error in pc, to a sensible precision
function mulberry(a){ return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0)/4294967296; }; }
// Assumed depth of each cluster member for the simulation, pc (positive = farther). Drawn, with a fixed seed, from the
// members' own east-west offsets on the sky. The Trapezium stars sit 0.15 pc in front, as in the nebula model.
function assumeDepths(){
  const rnd = mulberry(42), mem = []; for (let i = 0; i < G.stars.length; i++) if (G.stars[i][5] === 0) mem.push(i);
  const xs = mem.map(i => (G.stars[i][0] - 0.5)*G.W).sort((a, b) => a - b), med = xs[xs.length >> 1], off = xs.map(x => x - med);
  for (let i = off.length - 1; i > 0; i--){ const j = Math.floor(rnd()*(i + 1)), t = off[i]; off[i] = off[j]; off[j] = t; }
  G.z = new Array(G.stars.length).fill(0);
  mem.forEach((i, n) => { G.z[i] = /^theta1/.test(G.stars[i][11] || '') ? -0.15 : off[n]*(rnd() < 0.5 ? -1 : 1); });
}
// where a star is drawn and how long its error line is, for the current telescope separation
function place(i, f){
  const st = G.stars[i]; let d = st[2]; const dl = (d - st[3])*f, dh = (st[4] - d)*f;
  if (f < 0.99 && st[5] === 0) d = G.d0 + G.z[i]*(1 - f) + (d - G.d0)*f;
  return [d, d - dl, d + dh];
}
const fmt = n => Math.round(n).toLocaleString('en-US');
const greek = s => s.replace('theta1', 'θ¹').replace('theta2', 'θ²');

// ---------------- data ----------------
function load(){
  if (G.ready || G.loading) return; G.loading = true;
  const im = new Image(); im.onload = () => { G.img = im; G.dirty = true; }; im.src = CARINA ? 'carina/plane_1024.png' : 'plane_1024.jpg';
  fetch(CARINA ? 'carina/stars.json' : 'stars.json').then(r => { if (!r.ok) throw new Error('stars.json ' + r.status); return r.json(); }).then(j => {
    G.meta = j.meta; G.d0 = j.meta.d_cluster_pc;
    if (j.meta.window_pc) [D_NEAR, D_FAR] = j.meta.window_pc;
    if (CARINA){ $('rowAu').hidden = true; $('auEnds').hidden = true;      // no telescope simulation here: it needs assumed depths we have not set
      const h = document.querySelector('.top .hint.only-gaia'); if (h) h.textContent = 'Dot: a star at its measured distance. Line: its error (1 sigma). Drag to turn, tap a star.';
      cv.setAttribute('aria-label', 'Stars in the Carina Cosmic Cliffs field at their Gaia distances, each with a line showing its distance error.'); }
    AU_TRUE = Math.round(AU_GAIA*j.meta.sig_med_pc/j.meta.relief_pc);
    G.W = 2*G.d0*Math.tan(j.meta.fov_arcmin/60*Math.PI/180/2);            // width of the field at the cluster distance, pc
    G.K = Math.round(0.5*(D_FAR - D_NEAR)/G.W);                           // sky stretch that makes the field half as wide as the distance window
    G.stars = j.stars; G.near = j.stars.filter(s => s[2] < D_NEAR).length; G.far = j.stars.filter(s => s[2] > D_FAR).length;
    G.hid = j.hidden || []; assumeDepths(); if (!G.hid.length && $('gHidden')) $('gHidden').hidden = true;
    G.ready = true; G.loading = false; G.dirty = true; texts();
    const V = window.GAIA_VIEW;        // optional starting view for embeds and tests: {yaw, pitch, zoom, stretch, sway, sel}
    if (V){ for (const k of ['yaw', 'pitch', 'zoom', 'sel']) if (V[k] !== undefined) G[k] = V[k];
      if (V.stretch !== undefined) G.stretch = G.gStretch = V.stretch; G.sway = !!V.sway;
      if (V.au !== undefined){ G.au = G.gAu = V.au; G.topic = V.au > AU_GAIA*1.01 ? 'sim' : 'gaia'; if ($('au')) $('au').value = Math.log(V.au/AU_GAIA)/Math.log(AU_MAX/AU_GAIA); }
      if (V.hidden){ G.hidden = true; G.topic = 'hidden'; }
      texts(); info(); }
    window.__gaiaReady = true;
  }).catch(e => { console.error(e); G.failed = true; G.loading = false; $('gaiaNote').textContent = 'The star table could not be loaded. Reload the page to try again.'; });
}
function texts(){
  const m = G.meta; if (!m) return;
  if (CARINA) return carinaTexts(m);
  $('gaiaSub').textContent = 'Gaia DR4 · ' + fmt(m.n_good) + ' stars · cluster at ' + Math.round(m.d_cluster_pc) + ' ± ' + Math.round(m.d_cluster_err_pc) + ' pc';
  const au = G.gAu, e = m.sig_med_pc*AU_GAIA/au, auTxt = au < 9.95 ? au.toFixed(1) : String(Math.round(au));
  const ref = Math.abs(Math.log(au/10.4)) < 0.12 ? ' (about Jupiter\'s orbit, side to side)' : Math.abs(Math.log(au/60.1)) < 0.12 ? ' (about Neptune\'s orbit, side to side)' : '';
  if (G.topic === 'hidden' && G.hidden && G.hid.length)
    $('gaiaNote').innerHTML = '<b>× ' + fmt(m.n_hidden) + ' more stars</b> show up in Chandra X-rays, but Gaia DR4 has no distance for them that passes our filter (' + fmt(m.n_hidden_unseen) + ' it does not see at all). ' +
      'Of those with a gas measurement, ' + Math.round(m.hidden_heavy_share*100) + '% sit behind heavy gas, against ' + Math.round(m.placed_heavy_share*100) + '% of the stars Gaia does place. Their distances are unknown, so they are drawn on the image. Redder means more gas in front.';
  else if (au > AU_GAIA*1.01)
    $('gaiaNote').innerHTML = '<b>Simulation.</b> Two Gaia-grade telescopes <b>' + auTxt + ' AU</b> apart' + ref + ' would know a typical star to <b>±' + fe(e) + ' pc</b>' +
      (e <= m.relief_pc*1.02 ? ', as fine as the nebula\'s ' + m.relief_pc + ' pc depth or finer. Stars could be placed inside it.' : e <= G.W ? ', smaller than the field but coarser than the nebula\'s ' + m.relief_pc + ' pc depth.' : ', still more than the whole field (' + G.W.toFixed(1) + ' pc).') +
      ' Depths inside the cluster are assumed here, not measured.';
  else
    $('gaiaNote').innerHTML = 'Gaia puts the cluster at <b>' + Math.round(m.d_cluster_pc) + ' ± ' + Math.round(m.d_cluster_err_pc) + ' pc</b> and separates foreground and background stars. ' +
      'Within the cluster a typical star is known to <b>±' + Math.round(m.sig_med_pc) + ' pc</b> (best ±' + m.sig_best_pc.toFixed(1) + '), and the nebula is about ' + m.relief_pc + ' pc deep in the model. So Gaia cannot place a star inside the nebula.';
  if ($('auOut')) $('auOut').textContent = au > AU_GAIA*1.01 ? auTxt + ' AU' : '2 AU';
  if ($('gHidden')){ $('gHidden').setAttribute('aria-pressed', G.hidden); }
  $('gaiaKey').innerHTML = '<span><i class="k0"></i>cluster ' + fmt(m.n_cluster) + '</span><span><i class="k1"></i>foreground ' + fmt(m.n_fore) + '</span><span><i class="k2"></i>background ' + fmt(m.n_back) + '</span>' +
    (G.hidden && G.hid.length ? '<span class="k3">× hidden ' + fmt(m.n_hidden) + '</span>' : '');
  $('gaiaCredit').textContent = 'Stars: ESA Gaia DR4, from the ESA Gaia Archive. Distance is 1/parallax with the tentative DR4 zero point of +' + m.zero_point_mas + ' mas; kept RUWE < 1.4 and parallax S/N > 5 (' + m.n_poor_fit_kept + ' bright stars with a poorer fit kept and flagged). Error bars are widened ' + m.widen_factor + '× for the ' + fmt(m.n_widened) + ' stars with RUWE of 1.15 or more, and the cluster distance uses only stars below that. ' +
    (G.gStretch > 0.5 ? 'With the real data the sky is stretched ×' + G.K + ' so the field can be seen; distances are to scale. ' : 'Sky and distance on one scale: the whole Hubble field is the thin sliver at ' + Math.round(m.d_cluster_pc) + ' pc. ') +
    (G.near + G.far) + ' stars outside ' + D_NEAR + ' to ' + D_FAR + ' pc are not drawn (' + G.near + ' nearer, ' + G.far + ' farther). ' +
    'Telescope slider: 2 AU is Gaia and shows the real data. Wider settings are a simulation: every error shrinks as 2 AU divided by the separation, at Gaia\'s precision, and each member settles toward an assumed depth drawn from the cluster\'s spread on the sky (the cluster taken to be as deep as it is wide). Past 20 AU the view closes in on the nebula, so field stars leave the frame. ' +
    (G.hid.length ? 'Hidden stars: Chandra Orion Ultradeep Project catalogue (Getman et al. 2005) via HEASARC: sources with an optical or infrared counterpart and no Gaia DR4 star passing the filter within 1 arcsec. Another ' + m.n_no_counterpart + ' unmatched X-ray sources have no such counterpart. The survey team judged many of these likely distant galaxies (Getman et al. 2005, ApJS 160, 353), so they are left out. Gas in front is the X-ray absorption, log N_H; heavy means above 22. Dimming uses N_H/A_V = 1.39e21 per cm² per magnitude (arXiv:1606.07065). Some of that gas may be the star\'s own disk. ' : '') +
    'Visits are counted anonymously, without cookies.';
  $('gTrue').setAttribute('aria-pressed', G.gStretch < 0.5); $('gBars').setAttribute('aria-pressed', G.bars); $('gField').setAttribute('aria-pressed', G.field);
}
function carinaTexts(m){
  $('gaiaSub').textContent = 'Gaia DR4 · ' + fmt(m.n_good) + ' stars · Carina at ' + fmt(m.d_cluster_pc) + ' ± ' + fmt(m.d_cluster_err_pc) + ' pc';
  $('gaiaNote').innerHTML = G.topic === 'hidden' && G.hidden && G.hid.length
    ? '<b>× ' + fmt(m.n_hidden) + ' more stars</b> show up in Chandra X-rays, but Gaia has no usable distance for them (' + fmt(m.n_hidden_unseen) + ' it does not see at all). Their distances are unknown, so they are drawn on the picture.'
    : 'Gaia separates many foreground and background stars from those near Carina. But a typical star near Carina is known only to <b>±' + Math.round(m.sig_med_pc) + ' pc</b>, far more than the few parsecs the cliffs span, so Gaia cannot place a star in depth here.';
  if ($('gHidden')) $('gHidden').setAttribute('aria-pressed', G.hidden);
  $('gaiaKey').innerHTML = '<span><i class="k0"></i>near Carina ' + fmt(m.n_cluster) + '</span><span><i class="k1"></i>foreground ' + fmt(m.n_fore) + '</span><span><i class="k2"></i>background ' + fmt(m.n_back) + '</span>' +
    (G.hidden && G.hid.length ? '<span class="k3">× hidden ' + fmt(m.n_hidden) + '</span>' : '');
  $('gaiaCredit').textContent = 'Stars: ESA Gaia DR4, from the ESA Gaia Archive. Distance is 1/parallax with the tentative DR4 zero point of +' + m.zero_point_mas + ' mas; kept RUWE < 1.4 and parallax S/N > 5, errors widened ' + m.widen_factor + '× for RUWE of 1.15 or more (a factor measured in the Orion field). Near Carina means parallax and proper motion that match the group. ' +
    (G.gStretch > 0.5 ? 'The sky is stretched ×' + G.K + ' so the picture can be seen; distances are to scale. ' : 'Sky and distance on one scale: the whole picture is the thin sliver at ' + fmt(m.d_cluster_pc) + ' pc. ') +
    (G.near + G.far) + ' stars outside ' + D_NEAR + ' to ' + D_FAR + ' pc are not drawn. Picture: NASA, ESA, CSA, STScI (Webb). Hidden stars: Chandra X-ray catalogue of the region (Preibisch et al. 2014) via HEASARC, sources with an infrared counterpart and no usable Gaia star within 1 arcsec. Visits are counted anonymously, without cookies.';
  $('gTrue').setAttribute('aria-pressed', G.gStretch < 0.5); $('gBars').setAttribute('aria-pressed', G.bars); $('gField').setAttribute('aria-pressed', G.field);
}
function info(){
  const s = G.stars[G.sel], el = $('gaiaInfo'), h = G.hid[G.selH];
  if (h && G.hidden){
    let gas = 'gas in front not measured';
    if (h[2] != null){ const av = Math.pow(10, h[2])/1.39e21, fac = Math.pow(10, 0.4*av);
      const times = fac < 1.5 ? 'almost none' : fac >= 1e12 ? 'more than a trillion times' : 'about ' + fmt(Number(fac.toPrecision(1))) + ' times';
      gas = 'gas in front: log N_H ' + h[2].toFixed(1) + (fac < 1.5 ? ', which dims visible light very little' : ', enough to dim visible light ' + times); }
    if (CARINA){ el.innerHTML = '<b>Chandra source ' + h[3] + '</b> · seen in X-rays · ' + (h[4] ? 'no Gaia source' : 'Gaia sees it but has no usable distance') + ' · distance unknown'; return; }
    el.innerHTML = '<b>COUP ' + h[3] + '</b> · seen in X-rays by Chandra · ' + (h[4] ? 'no Gaia source' : 'Gaia sees it but has no usable distance') + ' · ' + gas + ' · distance unknown';
    return; }
  if (!s){ el.textContent = ''; return; }
  const cls = [CARINA ? 'near Carina' : 'cluster member', 'foreground star', 'background star'][s[5]];
  el.innerHTML = '<b>' + (s[11] ? greek(s[11]) : 'Gaia DR4 ' + s[10]) + '</b> · ' + s[2].toFixed(0) + ' pc (+' + (s[4] - s[2]).toFixed(0) + ' −' + (s[2] - s[3]).toFixed(0) + ') · ' + cls +
    (s[6] != null ? ' · G ' + s[6].toFixed(1) : '') + (s[9] ? ' · fit flagged (RUWE ≥ 1.4)' : '') +
    (G.gAu > AU_GAIA*1.01 ? ' · simulated at ' + Math.round(G.gAu) + ' AU: ±' + fe((s[4] - s[3])/2*AU_GAIA/G.gAu) + ' pc' : '') +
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
  const wn = win(G.au), near = wn.near, far = wn.far, f = wn.f;
  const span = far - near, k = Math.pow(wn.K, G.stretch), half = G.W*k/2;
  const s = Math.min(rw/(span*0.882 + 0.5*span*0.47), rh/(0.5*span + span*0.1))*0.94*G.zoom;      // pixels per parsec
  const pz = (G.d0 - (near + far)/2)/G.zoom;                                                 // the screen centre looks at the window's middle, and at the nebula when zoomed in
  const cx = (R[0] + R[2])/2, cyy = (R[1] + R[3])/2;
  const P = (X, Y, Z) => [cx + s*(ax[0]*X + ax[1]*Y + ax[2]*(Z - pz)), cyy - s*(ay[0]*X + ay[1]*Y + ay[2]*(Z - pz))];
  const dzx = s*ax[2], dzy = -s*ay[2];                 // screen step for one parsec toward Earth
  const frontSign = az[2] >= 0 ? 1 : -1;

  // distance axis, drawn under the sky plane
  const yAx = -half - 14/s;
  const a0 = P(0, yAx, G.d0 - near), a1 = P(0, yAx, G.d0 - far);
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(233,228,220,.45)'; ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); ctx.stroke();
  ctx.font = '10px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  let step = 100; for (const c of [0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) if (Math.abs(s*c*ax[2]) > 46){ step = c; break; }
  const t0 = Math.ceil(near/step - 1e-9)*step, up = P(0, yAx + 1, 0), o0 = P(0, yAx, 0), ux = up[0] - o0[0], uy = up[1] - o0[1], ul = Math.hypot(ux, uy) || 1;
  const label = (t, x, y, col) => { ctx.lineWidth = 3; ctx.strokeStyle = BG; ctx.strokeText(t, x, y); ctx.fillStyle = col; ctx.fillText(t, x, y); };
  for (let d = t0; d <= far + 1e-9; d += step){
    const p = P(0, yAx, G.d0 - d); ctx.strokeStyle = 'rgba(233,228,220,.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] - ux/ul*5, p[1] - uy/ul*5); ctx.stroke();
    label((step < 1 ? d.toFixed(1) : String(Math.round(d))) + (d === t0 ? ' pc' : ''), p[0], p[1] + 8, DIM);
  }
  const earthLeft = a0[0] < a1[0];
  ctx.textAlign = earthLeft ? 'left' : 'right'; label(earthLeft ? '← Earth' : 'Earth →', a0[0], a0[1] + 22, DIM);
  ctx.textAlign = earthLeft ? 'right' : 'left'; label(earthLeft ? 'farther →' : '← farther', a1[0], a1[1] + 22, DIM);
  { const p = P(0, yAx, 0); ctx.strokeStyle = COL[0]; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(p[0], p[1] + 5); ctx.lineTo(p[0], p[1] - 5); ctx.stroke();
    ctx.textAlign = 'center'; label((CARINA ? 'Carina ' : 'nebula ') + Math.round(G.d0) + ' pc', p[0], p[1] + 22, COL[0]); }

  // stars: screen position, ends of the error line, which side of the image plane
  const pts = G.pts; pts.length = 0;
  const rs = Math.max(0.55, Math.min(1, 2*half*s/240));          // smaller dots when the plane is drawn small
  for (let i = 0; i < G.stars.length; i++){
    const st = G.stars[i]; if (!G.field && st[5] !== 0) continue;
    const pl = place(i, f), d = pl[0]; if (d < near || d > far) continue;
    const p = P((st[0] - 0.5)*G.W*k, (0.5 - st[1])*G.W*k, G.d0 - d);
    const lo = Math.max(pl[1], near), hi = Math.min(pl[2], far), g = st[6] == null ? 16 : st[6];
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
  const O = P(-half, half, 0), ex = P(half, half, 0), ey = P(-half, -half, 0);
  const hy = G.meta.picture_half ? half*2*G.meta.picture_half[1] : half;
  const c0 = P(-half, hy, 0), c1 = P(half, hy, 0), c2 = P(half, -hy, 0), c3 = P(-half, -hy, 0);
  if (G.img){ const N = G.img.naturalWidth; ctx.save(); ctx.globalAlpha = 0.9;
    ctx.setTransform(dpr*(ex[0] - O[0])/N, dpr*(ex[1] - O[1])/N, dpr*(ey[0] - O[0])/N, dpr*(ey[1] - O[1])/N, dpr*O[0], dpr*O[1]);
    ctx.drawImage(G.img, 0, 0); ctx.restore(); }
  ctx.strokeStyle = 'rgba(233,228,220,.55)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(c0[0], c0[1]); ctx.lineTo(c1[0], c1[1]); ctx.lineTo(c2[0], c2[1]); ctx.lineTo(c3[0], c3[1]); ctx.closePath(); ctx.stroke();
  // hidden stars: X-ray sources with no Gaia distance, drawn as crosses on the image plane
  const hp = G.hpts; hp.length = 0;
  if (G.hidden && G.hid.length){
    const a = Math.max(1.5, 2.1*rs);
    for (let i = 0; i < G.hid.length; i++){ const h = G.hid[i], p = P((h[0] - 0.5)*G.W*k, (0.5 - h[1])*G.W*k, 0);
      hp.push({ i, x: p[0], y: p[1], b: h[2] == null ? 3 : h[2] > 22.3 ? 2 : h[2] > 21.5 ? 1 : 0 }); }
    for (let b = 3; b >= 0; b--){ if (b === 2) continue; ctx.beginPath();
      for (const q of hp) if (q.b === b){ ctx.moveTo(q.x - a, q.y - a); ctx.lineTo(q.x + a, q.y + a); ctx.moveTo(q.x - a, q.y + a); ctx.lineTo(q.x + a, q.y - a); }
      ctx.strokeStyle = HCOL[b]; ctx.lineWidth = 1; ctx.globalAlpha = 0.7; ctx.stroke(); }
    ctx.beginPath(); for (const q of hp) if (q.b === 2){ ctx.moveTo(q.x - a, q.y - a); ctx.lineTo(q.x + a, q.y + a); ctx.moveTo(q.x - a, q.y + a); ctx.lineTo(q.x + a, q.y - a); }
    ctx.strokeStyle = HCOL[2]; ctx.lineWidth = 1.1; ctx.globalAlpha = 0.85; ctx.stroke(); ctx.globalAlpha = 1;
    const sh = hp.find(q => q.i === G.selH);
    if (sh){ ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sh.x, sh.y, a + 5, 0, 6.2832); ctx.stroke(); }
  }
  group(true);

  // the typical error, drawn to scale above the plane
  { const m = G.meta, top = P(0, (m.picture_half ? half*2*m.picture_half[1] : half) + 16/s, 0), e = m.sig_med_pc*f, q0 = [top[0] + dzx*e, top[1] + dzy*e], q1 = [top[0] - dzx*e, top[1] - dzy*e];
    ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(q0[0], q0[1]); ctx.lineTo(q1[0], q1[1]);
    for (const q of [q0, q1]){ ctx.moveTo(q[0], q[1] - 4); ctx.lineTo(q[0], q[1] + 4); } ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; label('typical error ±' + fe(e) + ' pc', top[0], Math.min(q0[1], q1[1]) - 6, INK);
    // the nebula's modelled depth, to the same scale, once it is big enough to see
    const dn = m.relief_pc/2, n0 = [top[0] + dzx*dn, top[1] + dzy*dn + 12], n1 = [top[0] - dzx*dn, top[1] - dzy*dn + 12];
    if (Math.hypot(n1[0] - n0[0], n1[1] - n0[1]) > 5){ ctx.strokeStyle = COL[0]; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(n0[0], n0[1]); ctx.lineTo(n1[0], n1[1]); ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; label('nebula depth ' + m.relief_pc + ' pc', Math.max(n0[0], n1[0]) + 8, (n0[1] + n1[1])/2, COL[0]); }
    if (sim()){ ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.font = '11px ' + FONT;
      label('SIMULATION · ' + (G.au < 9.95 ? G.au.toFixed(1) : Math.round(G.au)) + ' AU apart · depths assumed', cx, R[1] + 2, '#ffd27a'); ctx.font = '10px ' + FONT; } }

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
  if (G.au !== G.gAu){ const L = Math.log(G.gAu/G.au); G.au = Math.abs(L) < 0.004 ? G.gAu : G.au*Math.exp(L*(1 - Math.exp(-dt*9))); G.dirty = true; }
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
  let best = -1, bestH = -1, bd = 24*24;
  for (const q of G.pts){ const d = (q.x - x)*(q.x - x) + (q.y - y)*(q.y - y); if (d < bd){ bd = d; best = q.i; } }
  for (const q of G.hpts){ const d = (q.x - x)*(q.x - x) + (q.y - y)*(q.y - y); if (d < bd){ bd = d; bestH = q.i; best = -1; } }
  hold(); G.sel = best; G.selH = bestH; G.dirty = true; info();
  if (bestH >= 0) T('hidden_star', { gas: G.hid[bestH][2] == null ? 'unknown' : G.hid[bestH][2] > 22 ? 'heavy' : 'light' });
  if (best >= 0) T('gaia_star', { star: G.stars[best][11] || 'unnamed', group: ['cluster', 'foreground', 'background'][G.stars[best][5]] });
}
$('gTrue').addEventListener('click', () => { G.gStretch = G.gStretch > 0.5 ? 0 : 1; texts(); G.dirty = true; T('gaia_button', { button: 'true_scale' }, true); });
$('gBars').addEventListener('click', () => { G.bars = !G.bars; texts(); G.dirty = true; T('gaia_button', { button: 'errors' }, true); });
$('gField').addEventListener('click', () => { G.field = !G.field; if (G.sel >= 0 && !G.field && G.stars[G.sel][5] !== 0){ G.sel = -1; info(); } texts(); G.dirty = true; T('gaia_button', { button: 'field_stars' }, true); });
if ($('au')){
  const vTrue = () => Math.log(AU_TRUE/AU_GAIA)/Math.log(AU_MAX/AU_GAIA);
  $('au').addEventListener('input', e => { let v = parseFloat(e.target.value); if (v < 0.02) v = 0; else if (Math.abs(v - vTrue()) < 0.012) v = vTrue();      // settle on Gaia and on the matching separation
    hold(); G.gAu = AU_GAIA*Math.pow(AU_MAX/AU_GAIA, v); if (REDUCED) G.au = G.gAu; G.topic = v > 0 ? 'sim' : 'gaia'; texts(); info(); G.dirty = true; });
  $('au').addEventListener('change', () => T('telescope', { au: G.gAu < 2.03 ? '2' : G.gAu < 10 ? '2 to 10' : G.gAu < 45 ? '10 to 45' : G.gAu < 57 ? 'near 50' : 'over 57' }));
}
if ($('gHidden')) $('gHidden').addEventListener('click', () => { G.hidden = !G.hidden; G.topic = G.hidden ? 'hidden' : (G.gAu > AU_GAIA*1.01 ? 'sim' : 'gaia'); if (!G.hidden){ G.selH = -1; info(); }
  texts(); G.dirty = true; T('gaia_button', { button: 'hidden_stars' }, true); });
$('gReset').addEventListener('click', () => { hold(); G.yaw = HOME.yaw; G.pitch = HOME.pitch; G.zoom = 1; G.gStretch = 1; G.gAu = AU_GAIA; if ($('au')) $('au').value = 0; G.topic = G.hidden ? 'hidden' : 'gaia'; texts(); G.dirty = true; T('gaia_button', { button: 'reset' }, true); });
window.addEventListener('resize', () => { G.dirty = true; });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { G.dirty = true; });

// ---------------- tabs ----------------
// Each nebula has a picture view and a star view. Changing nebula reloads the page, so one viewer serves both.
const HASH = { nebula: '', gaia: '#gaia', carina: '#carina', cstars: '#carina-stars', deep: '#deep' };
const tabs = { nebula: $('tabNebula'), gaia: $('tabGaia'), carina: $('tabCarina'), cstars: $('tabCarinaStars'), deep: $('tabDeep') };
const nameOf = hash => Object.keys(HASH).find(k => HASH[k] === hash) || 'nebula';
const isStars = k => k === 'gaia' || k === 'cstars', isCarina = k => k === 'carina' || k === 'cstars';
function show(k, via){
  const stars = isStars(k);
  document.body.dataset.tab = stars ? 'gaia' : 'nebula';
  for (const t in tabs) if (tabs[t]){ tabs[t].setAttribute('aria-selected', t === k); tabs[t].tabIndex = t === k ? 0 : -1; }
  if (stars){ load(); start(); } else stop();
  if (window.Deep){ if (k === 'deep') window.Deep.open(); else window.Deep.close(); }
  if (via === 'button' || k !== 'nebula') T('tab', { tab: k, via });
}
function go(k){
  try { history.replaceState(null, '', location.pathname + location.search + HASH[k]); } catch (_) {}
  if (isCarina(k) !== CARINA) location.reload(); else show(k, 'button');
}
for (const k in tabs) if (tabs[k]) tabs[k].addEventListener('click', () => go(k));
document.querySelector('.tabs').addEventListener('keydown', e => {      // arrows move the focus; Enter or Space opens
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const list = Object.values(tabs).filter(Boolean), i = list.indexOf(document.activeElement);
  if (i >= 0){ e.preventDefault(); list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length].focus(); } });
window.addEventListener('hashchange', () => { const k = nameOf(location.hash); if (isCarina(k) !== CARINA) location.reload(); else show(k, 'link'); });
show(nameOf(location.hash), 'link');
window.__gaia = G; window.__gaiaDraw = draw; window.__gaiaPlace = place;
})();
