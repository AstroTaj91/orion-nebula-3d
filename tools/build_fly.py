"""Build the data for Fly mode: fly/starless.jpg, fly/starless_2048.jpg and fly/stars.json.

    python3 tools/build_fly.py

Only objects that are in Gaia DR4 are lifted off the picture; every other point of light stays painted
on the gas. Positions and colours come from the Hubble mosaic (color_hi.jpg), distances from stars.json
(Gaia DR4, built by build_stars_dr4.py). The gas under a lifted star is filled in from its surroundings.
"""
import json, os, sys
import cv2, numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_stars_dr4 import gaia, CU, CV, RA, DEC, tan_xy   # noqa: E402

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
N = 4096
AS_PER_PX = 1 / abs(CU[0]) / N                       # picture scale, arcsec per pixel

# ---- 1. every Gaia DR4 source in the field, with or without a distance
q = gaia("SELECT source_id,ra,dec,phot_g_mean_mag,phot_bp_mean_mag,phot_rp_mean_mag FROM gaiadr4.gaia_source "
         f"WHERE 1=CONTAINS(POINT('ICRS',ra,dec),CIRCLE('ICRS',{RA},{DEC},0.36))")
xi, eta = tan_xy(q.ra, q.dec)
A = np.c_[xi, eta, np.ones(len(q))]
G = np.c_[A @ CU, A @ CV] * N                        # Gaia positions in picture pixels

# ---- 2. point-like things in the picture
img = cv2.resize(cv2.imread(os.path.join(ROOT, "color_hi.jpg")), (N, N), interpolation=cv2.INTER_AREA)
g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
th = cv2.morphologyEx(g, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))
noise = np.sqrt(cv2.blur(np.minimum(th, 25) ** 2, (101, 101))) + 2.0
found = []


def blobs(mask, lo, hi, ratio, fill, source, min_peak=0):
    n, lab, st, cen = cv2.connectedComponentsWithStats(mask.astype(np.uint8), 8)
    for i in range(1, n):
        x, y, w, h, area = st[i]
        if area < lo or area > hi or max(w, h) > ratio * min(w, h) or area < fill * w * h:
            continue
        sel = lab[y:y + h, x:x + w] == i
        peak = float(source[y:y + h, x:x + w][sel].max())
        if peak < min_peak:
            continue
        col = img[y:y + h, x:x + w][sel].astype(np.float32).mean(0)
        found.append(dict(x=float(cen[i][0]), y=float(cen[i][1]), r=float(np.sqrt(area / np.pi)), peak=peak,
                          rgb=[int(col[2]), int(col[1]), int(col[0])]))


blobs(th > np.maximum(22, 3.5 * noise), 5, 700, 2.2, 0.42, th, 35)
wide = cv2.morphologyEx(g, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (61, 61)))
first = list(found); found = []
blobs((g > 228) & (wide > 30), 60, 6000, 1.8, 0.5, g)            # saturated stars
big = found
found = big + [s for s in first if all((s["x"] - b["x"]) ** 2 + (s["y"] - b["y"]) ** 2 > (b["r"] + 6) ** 2 for b in big)]

# ---- 3. keep only what Gaia also has there, one detection per Gaia source (bright ones first)


def match(x, y, radius_px, taken):
    d = np.hypot(G[:, 0] - x, G[:, 1] - y)
    near = [k for k in np.where(d < radius_px)[0] if k not in taken]
    return min(near, key=lambda k: d[k]) if near else -1


def run(dx=0.0):
    taken, out = set(), []
    for s in sorted(found, key=lambda s: -s["r"] * s["peak"]):
        tol = max(1.0, 0.6 * s["r"] * AS_PER_PX) if s["r"] > 6 else 1.0          # arcsec
        k = match(s["x"] + dx, s["y"], tol / AS_PER_PX, taken)
        if k >= 0:
            taken.add(k); out.append((s, k))
    return out


pairs = run()
# Saturated bright stars blur into each other, so their centres come from Gaia, not from the picture.
bright_added = 0
for k in np.where(q.phot_g_mean_mag < 9.5)[0]:
    x, y = G[k]
    if not (8 <= x < N - 8 and 8 <= y < N - 8) or g[int(y), int(x)] < 200:
        continue
    pairs = [(s_, k_) for s_, k_ in pairs if k_ != k and np.hypot(s_["x"] - x, s_["y"] - y) > 9]
    r_ = float(np.clip(17 - 1.1 * q.phot_g_mean_mag.iloc[k], 7, 12))
    pairs.append((dict(x=float(x), y=float(y), r=r_, peak=255.0, rgb=[232, 238, 255]), int(k)))
    bright_added += 1
chance = len(run(dx=30 / AS_PER_PX))                 # same test with every point shifted 30 arcsec: accidental matches
sep = [float(np.hypot(G[k, 0] - s["x"], G[k, 1] - s["y"]) * AS_PER_PX) for s, k in pairs]

# ---- 4. repaint the gas under the lifted stars (and their diffraction spikes)
mask = np.zeros((N, N), np.uint8)
for s, _ in pairs:
    grow = 1.9 if s["r"] > 6 else 1.7
    cv2.circle(mask, (int(round(s["x"])), int(round(s["y"]))), int(s["r"] * grow + 3), 255, -1)
rr = np.arange(22, 130)
spikes = 0
for s, _ in pairs:
    if not (s["peak"] > 150 and s["r"] > 6):
        continue
    def arms(a):
        for k in range(4):
            t = a + k * np.pi / 2
            yield (np.clip((s["x"] + rr * np.cos(t)).astype(int), 0, N - 1), np.clip((s["y"] + rr * np.sin(t)).astype(int), 0, N - 1))
    angs = np.linspace(0, np.pi / 2, 91)
    score = [np.mean([np.median(th[yy, xx]) for xx, yy in arms(a)]) for a in angs]
    k = int(np.argmax(score))
    if score[k] >= 3.0:
        spikes += 1
        for t in angs[k] + np.arange(4) * np.pi / 2:
            cv2.line(mask, (int(s["x"]), int(s["y"])), (int(s["x"] + 140 * np.cos(t)), int(s["y"] + 140 * np.sin(t))), 255, 7)
fill = cv2.inpaint(img, mask, 6, cv2.INPAINT_TELEA)
soft = cv2.GaussianBlur(mask.astype(np.float32) / 255, (0, 0), 2)[..., None]
clean = (img * (1 - soft) + fill * soft).astype(np.uint8)
os.makedirs(os.path.join(ROOT, "fly"), exist_ok=True)
cv2.imwrite(os.path.join(ROOT, "fly", "starless.jpg"), clean, [cv2.IMWRITE_JPEG_QUALITY, 88])
cv2.imwrite(os.path.join(ROOT, "fly", "starless_2048.jpg"), cv2.resize(clean, (2048, 2048), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 88])

# ---- 5. star table: Gaia distance where the quality filter allows one
main = json.load(open(os.path.join(ROOT, "stars.json")))
dist = {row[10]: row for row in main["stars"]}
names = {row[10]: row[11] for row in main["stars"] if row[11]}
stars = []
for s, k in pairs:
    sid = str(q.source_id.iloc[k]); row = dist.get(sid)
    stars.append([round(s["x"] / N, 5), round(s["y"] / N, 5), s["rgb"][0], s["rgb"][1], s["rgb"][2], round(s["r"], 1), int(s["peak"]),
                  round(float(q.phot_g_mean_mag.iloc[k]), 2) if np.isfinite(q.phot_g_mean_mag.iloc[k]) else None,
                  sid, names.get(sid, ""),
                  row[2] if row else None, row[3] if row else None, row[4] if row else None, row[5] if row else -1])
meta = dict(release="Gaia DR4", d0=main["meta"]["d_cluster_pc"], n=len(stars),
            n_dist=sum(x[10] is not None for x in stars), n_fore=sum(x[13] == 1 for x in stars),
            n_back=sum(x[13] == 2 for x in stars), n_cluster=sum(x[13] == 0 for x in stars),
            n_painted=max(0, len(found) - len(pairs)), match_median_arcsec=round(float(np.median(sep)), 3), chance_matches=chance,
            repainted=round(float((mask > 0).mean()), 4),
            fields=["u", "v", "r", "g", "b", "radius_px4096", "peak", "Gmag", "gaia_dr4_id", "name", "d_pc", "d_lo", "d_hi", "class"])
json.dump(dict(meta=meta, stars=stars), open(os.path.join(ROOT, "fly", "stars.json"), "w"), separators=(",", ":"), allow_nan=False)
print(json.dumps({k: v for k, v in meta.items() if k != "fields"}))
print("bright from Gaia positions", bright_added, "| candidates", len(found), "| lifted", len(pairs), "| spikes repainted", spikes, "| named", [x[9] for x in stars if x[9]])
cv2.imwrite("/tmp/fly_check.jpg", np.hstack([img[1400:2200, 1400:2200], clean[1400:2200, 1400:2200]]))
