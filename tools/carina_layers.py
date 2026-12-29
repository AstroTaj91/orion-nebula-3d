"""Add the X-ray and visible layers and the Gaia DR4 star table to the Carina scene.

    python3 tools/carina_layers.py <webb.jpg> <hubble.jpg> <evt2.fits.gz>

webb.jpg   https://cdn.esawebb.org/archives/images/large/weic2205a.jpg   (near-infrared, the scene's base)
hubble.jpg https://cdn.esahubble.org/archives/images/large/opo0834a.jpg  (visible; NASA, ESA, Hubble Heritage Team)
evt2       Chandra ObsID 13613 level-2 events (HEASARC archive)
Run tools/build_carina.py first. Both pictures are tied to the sky with Gaia DR4 star positions.
"""
import json, os, sys
import cv2, numpy as np
from astropy.io import fits
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_stars_dr4 import gaia, heasarc   # noqa: E402

Image.MAX_IMAGE_PIXELS = None
WEBB, HUB, EVT = sys.argv[1:4]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "carina")
RA0, DEC0 = 159.212625, -58.620017           # Webb picture centre (release page)
N = 2048                                     # side of the square the layers are drawn in
ZP, FLOOR, WIDEN = 0.046, 0.02, 1.3

g = gaia("SELECT source_id,ra,dec,parallax,parallax_error,ruwe,pmra,pmdec,phot_g_mean_mag FROM gaiadr4.gaia_source "
         f"WHERE 1=CONTAINS(POINT('ICRS',ra,dec),CIRCLE('ICRS',{RA0},{DEC0},{4.6 / 60}))")


def tan_as(ra, dec):
    ra, dec, a0, d0 = map(np.radians, (np.asarray(ra, float), np.asarray(dec, float), RA0, DEC0))
    c = np.sin(d0) * np.sin(dec) + np.cos(d0) * np.cos(dec) * np.cos(ra - a0)
    return np.c_[np.degrees(np.cos(dec) * np.sin(ra - a0) / c) * 3600,
                 np.degrees((np.cos(d0) * np.sin(dec) - np.sin(d0) * np.cos(dec) * np.cos(ra - a0)) / c) * 3600]


def register(path, ra_c, dec_c, fov_w, north_deg, work_w=3000):
    """Affine map sky (tangent-plane arcsec) -> picture pixel, fitted to Gaia stars."""
    im = Image.open(path); w0, h0 = im.size
    im.draft("L", (work_w, work_w)); h = round(work_w * h0 / w0)
    a = np.array(im.convert("L").resize((work_w, h), Image.LANCZOS), np.float32)
    s = work_w / (fov_w * 60); th = np.radians(north_deg)
    north = np.array([np.sin(th), -np.cos(th)]); east = np.array([north[1], -north[0]])
    bright = g[g.phot_g_mean_mag < 19.5]
    sky = tan_as(bright.ra, bright.dec); xy = sky - tan_as([ra_c], [dec_c])[0]
    guess = np.array([work_w / 2, h / 2]) + s * (xy[:, :1] * east + xy[:, 1:] * north)
    dog = cv2.GaussianBlur(a, (0, 0), 1.5) - cv2.GaussianBlur(a, (0, 0), 6)
    peaks = np.argwhere((dog == cv2.dilate(dog, np.ones((7, 7)))) & (dog > 18))[:, ::-1].astype(float)
    inb = (guess[:, 0] > -200) & (guess[:, 0] < work_w + 200) & (guess[:, 1] > -200) & (guess[:, 1] < h + 200)
    off = (peaks[None, :, :] - guess[inb][:, None, :]).reshape(-1, 2); off = off[(np.abs(off) < 150).all(1)]
    hist, xe, ye = np.histogram2d(off[:, 0], off[:, 1], bins=100, range=[[-150, 150], [-150, 150]])
    i, j = np.unravel_index(cv2.GaussianBlur(hist.astype(np.float32), (0, 0), 1).argmax(), hist.shape)
    cur, sky = guess[inb] + [(xe[i] + xe[i + 1]) / 2, (ye[j] + ye[j + 1]) / 2], sky[inb]
    for tol in (25, 12, 6, 3):
        d = np.linalg.norm(cur[:, None, :] - peaks[None, :, :], axis=2); k = d.argmin(1); ok = d[np.arange(len(k)), k] < tol
        M, _ = cv2.estimateAffine2D(sky[ok].astype(np.float32), peaks[k[ok]].astype(np.float32),
                                    ransacReprojThreshold=min(tol, 4), maxIters=20000, confidence=0.999)
        cur = sky @ M[:, :2].T + M[:, 2]
    d = np.linalg.norm(cur[:, None, :] - peaks[None, :, :], axis=2).min(1); good = d < 3
    rms = float(np.sqrt(np.mean(d[good] ** 2)) / s)
    print(f"{os.path.basename(path)}: {good.sum()} Gaia stars matched, rms {rms:.3f} arcsec")
    assert good.sum() > 100 and rms < 0.3, "registration failed"
    return M * (w0 / work_w), (w0, h0)


Mw, (W0, H0) = register(WEBB, RA0, DEC0, 7.29, 103.0)
Mh, _ = register(HUB, 159.235875, -58.636872, 6.43, 100.0)
side = max(W0, H0); sc = N / side; pad = np.array([(side - W0) / 2, (side - H0) / 2])
Msq = np.c_[Mw[:, :2] * sc, (Mw[:, 2] + pad) * sc]                 # sky -> pixel of the padded square
top, hh = int(round(pad[1] * sc)), int(round(H0 * sc))
px_of = lambda ra, dec: tan_as(ra, dec) @ Msq[:, :2].T + Msq[:, 2]
arcsec_px = 1 / np.sqrt(abs(np.linalg.det(Msq[:, :2])))


def crop(img):
    img[:top] = 0; img[top + hh:] = 0
    return img


# ---- visible: Hubble warped into the Webb frame
hub = cv2.cvtColor(np.array(Image.open(HUB).convert("RGB")), cv2.COLOR_RGB2BGR)
inv = cv2.invertAffineTransform(Mh)
T = Msq[:, :2] @ inv[:, :2]; t = Msq[:, :2] @ inv[:, 2] + Msq[:, 2]
k = np.sqrt(abs(np.linalg.det(T)))
small = cv2.resize(hub, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
warp = np.c_[T / k, t]
vis = crop(cv2.warpAffine(small, warp, (N, N), flags=cv2.INTER_LINEAR))
cov_vis = cv2.warpAffine(np.ones(small.shape[:2], np.uint8), warp, (N, N), flags=cv2.INTER_NEAREST)[top:top + hh].mean()
cv2.imwrite(os.path.join(OUT, "band_visible.jpg"), vis, [cv2.IMWRITE_JPEG_QUALITY, 88])

# ---- X-ray: Chandra ACIS events in three energy bands
h = fits.open(EVT); hd = h["EVENTS"].header; d = h["EVENTS"].data
names = [n.lower() for n in d.columns.names]; ix, iy = names.index("x") + 1, names.index("y") + 1
xi = np.radians((d["x"] - hd[f"TCRPX{ix}"]) * hd[f"TCDLT{ix}"]); eta = np.radians((d["y"] - hd[f"TCRPX{iy}"]) * hd[f"TCDLT{iy}"])
a0, d0 = np.radians(hd[f"TCRVL{ix}"]), np.radians(hd[f"TCRVL{iy}"])
den = np.cos(d0) - eta * np.sin(d0)
ra = np.degrees(a0 + np.arctan2(xi, den)); dec = np.degrees(np.arctan2(np.sin(d0) + eta * np.cos(d0), np.hypot(xi, den)))
px = px_of(ra, dec)
inframe = (px[:, 0] >= 0) & (px[:, 0] < N) & (px[:, 1] >= top) & (px[:, 1] < top + hh)
energy = np.asarray(d["energy"])
pj = px + np.random.default_rng(1).uniform(-0.5, 0.5, px.shape) * (0.492 / arcsec_px)


def counts(lo, hi):
    sel = inframe & (energy >= lo) & (energy < hi)
    img, _, _ = np.histogram2d(pj[sel, 1], pj[sel, 0], bins=N, range=[[0, N], [0, N]])
    return img.astype(np.float32), int(sel.sum())


chans, tot = [], []
for lo, hi in ((2000, 7000), (1200, 2000), (500, 1200)):          # blue, green, red
    img, n = counts(lo, hi)
    sharp, smooth = cv2.GaussianBlur(img, (0, 0), 2.0 / arcsec_px), cv2.GaussianBlur(img, (0, 0), 7.0 / arcsec_px)
    bg = np.median(smooth[top:top + hh])
    chans.append(0.8 * np.clip(sharp - bg, 0, None) + 1.2 * np.clip(smooth - bg, 0, None)); tot.append(n)
ref = np.percentile(np.stack(chans)[:, top:top + hh], 99.7)
xr = (np.dstack([np.clip(np.arcsinh(6 * c / ref) / np.arcsinh(6), 0, 1) for c in chans]) * 255).astype(np.uint8)
seen, _, _ = np.histogram2d(px[:, 1], px[:, 0], bins=N, range=[[0, N], [0, N]])
cov = cv2.morphologyEx((cv2.GaussianBlur(seen.astype(np.float32), (0, 0), 6 / arcsec_px) > 1e-4).astype(np.uint8),
                       cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
xr[cov == 0] = (10, 8, 8)
cv2.imwrite(os.path.join(OUT, "band_xray.jpg"), crop(xr), [cv2.IMWRITE_JPEG_QUALITY, 90])
cov_x = cov[top:top + hh].mean()

# ---- picture plane for the star view (transparent where there is no picture)
plane = cv2.resize(cv2.imread(os.path.join(OUT, "color.jpg")), (1024, 1024), interpolation=cv2.INTER_AREA)
plane = np.dstack([plane, np.zeros((1024, 1024), np.uint8)])
plane[top // 2:(top + hh) // 2, :, 3] = 255
cv2.imwrite(os.path.join(OUT, "plane_1024.png"), plane)

# ---- stars: Gaia DR4 inside the picture
uv = px_of(g.ra, g.dec) / N
g["u"], g["v"] = uv[:, 0], uv[:, 1]
inpic = (g.u >= 0) & (g.u <= 1) & (g.v >= top / N) & (g.v <= (top + hh) / N)
f = g[inpic & g.parallax.notna()]
s = f[(f.ruwe < 1.4) & (f.parallax / f.parallax_error > 5)].reset_index(drop=True)
clean = s.ruwe < 1.15
s["err"] = np.where(clean, s.parallax_error, WIDEN * s.parallax_error)
core = s[clean & (s.parallax + ZP).between(0.36, 0.50)]            # first guess: stars near 2.3 kpc
med = core.parallax.median(); pm = core[["pmra", "pmdec"]].median()
near_plx = np.abs(s.parallax - med) < 3 * np.hypot(s.err, 0.03)
member = near_plx & (np.hypot(s.pmra - pm.pmra, s.pmdec - pm.pmdec) < 1.5)
s["d"] = 1000 / (s.parallax + ZP)
s["lo"] = 1000 / (s.parallax + ZP + s.err)
s["hi"] = 1000 / np.maximum(s.parallax + ZP - s.err, 0.02)
s["cls"] = np.where(member, 0, np.where(s.parallax > med, 1, 2))
mc = s[member & clean]; wt = 1 / mc.parallax_error ** 2
plx = (wt * (mc.parallax + ZP)).sum() / wt.sum()
sig = ((s.hi - s.lo) / 2)[member]
stars = [[round(float(r.u), 4), round(float(r.v), 4), round(float(r.d), 1), round(float(r.lo), 1), round(float(r.hi), 1),
          int(r.cls), round(float(r.phot_g_mean_mag), 1), round(float(r.pmra - pm.pmra), 2), round(float(r.pmdec - pm.pmdec), 2),
          0, str(r.source_id), ""] for r in s.itertuples()]

# ---- hidden: Chandra sources with an infrared counterpart and no usable Gaia distance
x = heasarc("SELECT source_number,ra,dec,ir_name,ks_mag FROM cargm31cxo")
xp = px_of(x.ra, x.dec)
x_in = (xp[:, 0] >= 0) & (xp[:, 0] < N) & (xp[:, 1] >= top) & (xp[:, 1] < top + hh)
dist = lambda cat: np.linalg.norm(tan_as(x.ra, x.dec)[:, None, :] - tan_as(cat.ra, cat.dec)[None, :, :], axis=2).min(1)
placed, seen_g = dist(s) < 1.0, dist(g) < 1.0
has_ir = x.ir_name.astype(str).str.strip().ne("").values
hid = x_in & ~placed & has_ir
hidden = [[round(float(xp[i, 0] / N), 4), round(float(xp[i, 1] / N), 4), None, int(x.source_number.iloc[i]), int(not seen_g[i])]
          for i in np.where(hid)[0]]

meta = dict(scene="carina", release="Gaia DR4", d_cluster_pc=round(float(1000 / plx), 1),
            d_cluster_err_pc=round(float(1000 * FLOOR / plx ** 2)), n_good=len(s), n_cluster=int(member.sum()),
            n_fore=int((s.cls == 1).sum()), n_back=int((s.cls == 2).sum()), sig_med_pc=round(float(sig.median()), 1),
            sig_best_pc=round(float(sig.min()), 1), relief_pc=1.2, zero_point_mas=ZP, widen_factor=WIDEN,
            n_widened=int((~clean).sum()), n_poor_fit_kept=0, fov_arcmin=round(float(side * sc * arcsec_px / 60), 3),
            picture_half=[0.5, round(0.5 * H0 / W0, 4)], window_pc=[1000, 4000],
            n_hidden=len(hidden), n_hidden_unseen=int(sum(z[4] for z in hidden)), n_xray_in_picture=int(x_in.sum()),
            n_no_counterpart=int((x_in & ~placed & ~has_ir).sum()))
json.dump(dict(meta=meta, stars=stars, hidden=hidden), open(os.path.join(OUT, "stars.json"), "w"), separators=(",", ":"), allow_nan=False)

# ---- tell the viewer about the layers
scene = json.load(open(os.path.join(OUT, "scene.json")))
scene["base_band"] = 2
scene["base_note"] = "Infrared: Webb NIRCam, 0.9 to 4.7 microns, shown in assigned colours."
scene["bands"] = {
    "xray": {"src": "band_xray.jpg", "label": "X-ray",
             "note": "X-ray: Chandra ACIS, one 69 ks observation from 2012 (ObsID 13613), 0.5 to 7 keV, red soft to blue hard. "
                     f"It covers {cov_x:.0%} of the picture; the rest is no data, not darkness. Credit NASA/CXC."},
    "visible": {"src": "band_visible.jpg", "label": "Visible",
                "note": "Visible: Hubble (2006 and 2008), filters for hydrogen, oxygen and sulphur. "
                        f"It covers {cov_vis:.0%} of the Webb picture; black areas are no data. Credit NASA, ESA, Hubble Heritage Team (STScI/AURA)."}}
json.dump(scene, open(os.path.join(OUT, "scene.json"), "w"), indent=1)
print(json.dumps(meta))
print(f"x-ray counts (hard, medium, soft) {tot}; coverage x-ray {cov_x:.0%}, visible {cov_vis:.0%}")
