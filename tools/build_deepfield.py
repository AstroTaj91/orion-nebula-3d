"""Build the Deep Field view's data: deep/hubble.jpg, deep/webb.jpg and deep/galaxies.json.

    python3 tools/build_deepfield.py RAW_DIR        (inputs from tools/fetch_deepfield.py)

Galaxies are JADES DR2 detections (Webb) with signal-to-noise of at least 10. Each gets one redshift, the
first available of: JADES DR4 spectroscopy (grade A, B or C), CANDELS spectroscopy, CANDELS grism, and
otherwise the JADES photometric estimate. The kind is stored with every galaxy.
"""
import json, os, sys
import cv2, numpy as np
from astropy.io import fits
from astropy.wcs import WCS

RAW = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "deep")
N = 4096
AS = 1 / 3600

# ---- 1. an upright square inside the Hubble deep area (the data there is a tilted square)
hub = {f: fits.open(os.path.join(RAW, f"hubble_{f}.fits"))[0] for f in ("f435w", "f606w", "f775w")}
hw = WCS(hub["f606w"].header)
valid = (hub["f606w"].data != 0).astype(np.uint8)
valid = cv2.morphologyEx(valid, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
cnt = max(cv2.findContours(valid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0], key=cv2.contourArea)
(cx, cy), (rw, rh), ang = cv2.minAreaRect(cnt)
side_px = 0.985 * min(rw, rh)
ang = ((ang + 45) % 90) - 45                          # the turn that stands the square upright, least rotation
c, s = np.cos(np.radians(ang)), np.sin(np.radians(ang))
# output pixel (i, j), j downward  ->  Hubble pixel (x, y), y upward
j, i = np.mgrid[0:N, 0:N].astype(np.float64)
du, dv = (i + 0.5) / N - 0.5, 0.5 - (j + 0.5) / N
X = cx + side_px * (c * du - s * dv)
Y = cy + side_px * (s * du + c * dv)
ra_g, dec_g = hw.pixel_to_world_values(X, Y)
side_arcsec = side_px * 0.06


def sample(img, x, y):
    return cv2.remap(np.nan_to_num(img).astype(np.float32), x.astype(np.float32), y.astype(np.float32), cv2.INTER_LINEAR)


def colour(r, g, b, weights, soft, white, path):
    chans = []
    for band, w in zip((b, g, r), (weights[2], weights[1], weights[0])):
        band = band - np.median(band[::7, ::7])
        noise = np.median(np.abs(band[::7, ::7])) * 1.4826
        chans.append(np.clip(band - 1.3 * noise, 0, None) * w)
    stack = np.dstack(chans)
    total = stack.mean(axis=2)
    top = np.percentile(total[::3, ::3], white)
    gain = np.arcsinh(total / (soft * top)) / np.arcsinh(1 / soft) / np.maximum(total, 1e-12)   # keeps colour in bright cores
    img = (np.clip(stack * gain[..., None], 0, 1) * 255).astype(np.uint8)
    cv2.imwrite(path, img, [cv2.IMWRITE_JPEG_QUALITY, 82])
    cv2.imwrite(path.replace(".jpg", "_2048.jpg"), cv2.resize(img, (2048, 2048), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 82])
    return img


os.makedirs(OUT, exist_ok=True)
zp = {"f435w": 25.68, "f606w": 26.51, "f775w": 25.69}     # AB zero points from the XDF release notes
hb = {f: sample(h.data, X, Y) * 10 ** (-0.4 * (zp[f] - 26.0)) for f, h in hub.items()}
hubble = colour(hb["f775w"], hb["f606w"], hb["f435w"], (0.85, 1.0, 1.4), 0.03, 99.7, os.path.join(OUT, "hubble.jpg"))

wb = {}
for f in ("f090w", "f200w", "f444w"):
    z = np.load(os.path.join(RAW, f"webb_{f}.npz"))
    w = WCS(fits.Header.fromstring(str(z["header"])))
    x, y = w.world_to_pixel_values(ra_g, dec_g)
    wb[f] = sample(z["img"], (x - int(z["x0"]) - 0.5) / 2, (y - int(z["y0"])) / 2)
# Webb's detectors leave gaps that differ between filters: fill a missing filter with the mean of the others
cube = np.stack([wb[f] for f in ("f090w", "f200w", "f444w")])
seen = np.stack([cv2.erode((np.abs(c) > 0).astype(np.uint8), np.ones((7, 7), np.uint8)).astype(bool) for c in cube])
mean = (cube * seen).sum(0) / np.maximum(seen.sum(0), 1)
for k, f in enumerate(("f090w", "f200w", "f444w")):
    wb[f] = np.where(seen[k], cube[k], mean)
webb = colour(wb["f444w"], wb["f200w"], wb["f090w"], (1.3, 0.85, 1.15), 0.03, 99.6, os.path.join(OUT, "webb.jpg"))

# ---- 2. sky -> picture coordinates for the catalogues
def uv(ra, dec):
    x, y = hw.world_to_pixel_values(ra, dec)
    a, b = (x - cx) / side_px, (y - cy) / side_px
    return c * a + s * b + 0.5, 0.5 - (-s * a + c * b)


def match(ra1, de1, ra2, de2, tol):
    """For each list 1 object, the list 2 row that belongs to it, or -1. A row goes to its nearest object only."""
    p1 = np.c_[ra1 * np.cos(np.radians(-27.79)), de1] / AS
    p2 = np.c_[ra2 * np.cos(np.radians(-27.79)), de2] / AS
    out, best_d = np.full(len(p1), -1), np.full(len(p1), np.inf)
    for m in range(len(p2)):
        d = np.linalg.norm(p1 - p2[m], axis=1); k = d.argmin()
        if d[k] < tol and d[k] < best_d[k]:
            out[k], best_d[k] = m, d[k]
    return out


cat = fits.open(os.path.join(RAW, "jades_dr2_phot.fits"))
size, photz, kron, flag = (cat[n].data for n in ("SIZE", "PHOTOZ", "KRON", "FLAG"))
snr = np.nan_to_num(np.fmax(kron["F200W_KRON"] / kron["F200W_KRON_ei"], kron["F444W_KRON"] / kron["F444W_KRON_ei"]))
u, v = uv(size["RA"], size["DEC"])
inside = (u > 0.003) & (u < 0.997) & (v > 0.003) & (v < 0.997)
star = flag["FLAG_ST"] == 1
field = np.where(inside & ~star)[0]

sp = fits.open(os.path.join(RAW, "jades_dr4_spec.fits"))["Obs_info"].data
good = (sp["z_Spec"] > 0.01) & np.isin(np.char.strip(np.asarray(sp["z_Spec_flag"]).astype(str)), ["A", "B", "C"])
sp = sp[good]
rows = [l.split() for l in open(os.path.join(RAW, "candels.txt")) if l.strip() and not l.startswith("#")]
cra = np.array([float(r[2]) for r in rows]); cde = np.array([float(r[3]) for r in rows])
ctype = np.array([r[5] for r in rows]); cspec = np.array([float(r[6]) for r in rows]); cgr = np.array([float(r[8]) for r in rows])
measured_c = ((ctype == "s") & (cspec > 0.01)) | ((ctype == "g") & (cgr > 0.01))

ra, dec = np.array(size["RA"][field]), np.array(size["DEC"][field])
mj = match(ra, dec, np.array(sp["RA_TARG"]), np.array(sp["DEC_TARG"]), 0.2)
use = np.where(measured_c)[0]
mc = match(ra, dec, cra[use], cde[use], 0.3)
mc = np.where(mc >= 0, use[np.maximum(mc, 0)], -1)

# a measured redshift always keeps a galaxy; an estimate from colours must be bright, tight and believable
zp_ = np.array(photz["EAZY_z_a"][field], float)
width = (photz["EAZY_u68"][field] - photz["EAZY_l68"][field]) / (1 + zp_)
has_z = (mj >= 0) | (mc >= 0)
bright = snr[field] >= 10
sure = (zp_ > 0.01) & (zp_ < 14.5) & (width < 0.4)
keep = has_z | (bright & sure)
ids, mj, mc = field[keep], mj[keep], mc[keep]

zout = np.array(photz["EAZY_z_a"][ids], float)
lo, hi = np.array(photz["EAZY_l68"][ids], float), np.array(photz["EAZY_u68"][ids], float)
kind = np.full(len(ids), 3)                           # 0 Webb spectrum, 1 other spectrum, 2 grism, 3 colours only
for n in range(len(ids)):
    m = mc[n]
    if m >= 0:
        zout[n], kind[n] = (cspec[m], 1) if ctype[m] == "s" else (cgr[m], 2)
    if mj[n] >= 0:
        zout[n], kind[n] = sp["z_Spec"][mj[n]], 0
lo, hi = np.nan_to_num(lo, nan=0.0), np.nan_to_num(hi, nan=0.0)

# ---- 3. checks: how good are the estimates, and do two sets of measurements agree
pz = np.array(photz["EAZY_z_a"][ids], float)
meas = (kind <= 1) & (bright & sure)[keep]          # estimates that pass the same filter as those shown
dz = (pz[meas] - zout[meas]) / (1 + zout[meas])
both = [(sp["z_Spec"][mj[n]], cspec[mc[n]]) for n in range(len(ids)) if mj[n] >= 0 and mc[n] >= 0 and ctype[mc[n]] == "s" and cspec[mc[n]] > 0.01]
dd = np.array([abs(a - b) / (1 + a) for a, b in both])
check = dict(photo_vs_spec_n=int(meas.sum()), photo_median_abs_dz=round(float(np.median(np.abs(dz))), 4),
             photo_outlier_frac=round(float((np.abs(dz) > 0.15).mean()), 3),
             two_spectra_n=len(dd), two_spectra_agree_frac=round(float((dd < 0.01).mean()), 3) if len(dd) else None)

r_as = np.clip(1.5 * np.nan_to_num(size["R_KRON"][ids], nan=0.2) + 0.08, 0.16, 4.0)
gal = [[round(float(u[k]), 5), round(float(v[k]), 5), round(float(r_as[n] / side_arcsec), 5), round(float(zout[n]), 3), int(kind[n]),
        round(float(lo[n]), 2), round(float(hi[n]), 2), int(size["ID"][k])] for n, k in enumerate(ids)]
gal.sort(key=lambda g: g[3])
meta = dict(n=len(gal), n_webb_spec=int((kind == 0).sum()), n_other_spec=int((kind == 1).sum()), n_grism=int((kind == 2).sum()),
            n_photo=int((kind == 3).sum()), side_arcsec=round(float(side_arcsec), 1), north_angle_deg=round(float(ang), 1),
            left_out_faint=int((~bright & ~has_z).sum()), left_out_uncertain=int((bright & ~sure & ~has_z).sum()), left_out_stars=int((inside & star).sum()),
            z_max=round(float(zout.max()), 2), check=check,
            fields=["u", "v", "radius", "z", "kind", "photz_l68", "photz_u68", "jades_dr2_id"])
json.dump(dict(meta=meta, galaxies=gal), open(os.path.join(OUT, "galaxies.json"), "w"), separators=(",", ":"), allow_nan=False)
print(json.dumps({k: v for k, v in meta.items() if k != "fields"}))
print("z pct", np.percentile(zout, [1, 25, 50, 75, 99]).round(2), "| measured z pct", np.percentile(zout[meas], [25, 50, 75]).round(2))
for name, img in (("hubble", hubble), ("webb", webb)):
    cv2.imwrite(f"/tmp/deep_{name}.jpg", cv2.resize(img, (900, 900), interpolation=cv2.INTER_AREA))
    cv2.imwrite(f"/tmp/deep_{name}_zoom.jpg", img[1500:2300, 1500:2300])
cv2.imwrite("/tmp/deep_pair.jpg", np.hstack([cv2.imread("/tmp/deep_hubble.jpg"), cv2.imread("/tmp/deep_webb.jpg")]))
cv2.imwrite("/tmp/deep_zoom.jpg", np.hstack([cv2.imread("/tmp/deep_hubble_zoom.jpg"), cv2.imread("/tmp/deep_webb_zoom.jpg")]))
