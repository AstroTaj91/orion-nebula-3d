"""Build the Carina "Cosmic Cliffs" scene in carina/ from the Webb NIRCam press image.

    python3 tools/build_carina.py <weic2205a.jpg> [path to a nebula-relief checkout]

Image: https://cdn.esawebb.org/archives/images/large/weic2205a.jpg (NASA, ESA, CSA, STScI).
Needs a nebula-relief that supports a light source outside the picture.
Everything about depth here is a model:
  * the massive stars that carve the cavity are above the frame; we place one effective source 1.5 pc above it
  * the cliffs are a cavity wall (nebula-relief "blister" prior) with relief from image shading
  * the open sky above the ridge is set flat, behind the cliffs
"""
import json, os, sys, tempfile
import cv2
import numpy as np

SRC = sys.argv[1]
sys.path.insert(0, sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "..", "..", "nebula-relief"))
from nebrelief.bake import bake   # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "carina")
FIELD_ARCMIN, DIST_PC, STAR_ABOVE_PC, FLOOR_PC = 7.29, 2300.0, 1.5, 0.5

full = cv2.imread(SRC, cv2.IMREAD_REDUCED_COLOR_2) if os.path.getsize(SRC) > 4e6 else cv2.imread(SRC)
h0, w0 = full.shape[:2]
pic = cv2.resize(full, (8192, round(8192 * h0 / w0)), interpolation=cv2.INTER_AREA)
h, w = pic.shape[:2]
width_pc = DIST_PC * np.deg2rad(FIELD_ARCMIN / 60)
height_pc = width_pc * h / w
with tempfile.TemporaryDirectory() as tmp:
    cv2.imwrite(os.path.join(tmp, "pic.png"), pic)
    cfg = dict(name="Carina · Cosmic Cliffs", image="pic.png", credit="NASA, ESA, CSA, STScI (Webb NIRCam)",
               field_arcmin=FIELD_ARCMIN, distance_pc=DIST_PC, star_xy=[0.5, -STAR_ABOVE_PC / height_pc],
               prior=dict(type="blister", floor_pc=FLOOR_PC, rise_pc=1.2, scale_pc=3.0), depth_default=2.0)
    scene = bake(cfg, OUT, base_dir=tmp)

# ---- the sky: warm (red over blue) material connected to the bottom edge is cloud, the rest is sky ----
n = scene["depth_n"]
png = cv2.imread(os.path.join(OUT, "depth.png")).astype(np.float32)          # B = dust, G/R = height low/high
z = (png[..., 2] * 256 + png[..., 1]) / 65535 * (scene["zmax"] - scene["zmin"]) + scene["zmin"]
cw, ch = n, round(n * h / w)
top = (n - ch) // 2
small = cv2.resize(pic, (cw, ch), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
small = cv2.medianBlur(small, 5)
b, r = cv2.GaussianBlur(small[..., 0], (0, 0), 2.5), cv2.GaussianBlur(small[..., 2], (0, 0), 2.5)
warm = ((r > 1.12 * b) & (r > 0.16)).astype(np.uint8)
warm = cv2.morphologyEx(warm, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)))
warm = cv2.morphologyEx(warm, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
warm[-12:] = 1
_, lab = cv2.connectedComponents(warm)
cloud = np.isin(lab, np.unique(lab[-6:][warm[-6:] > 0])).astype(np.uint8)
reach = cv2.floodFill(np.pad(cloud, ((1, 0), (0, 0))), None, (0, 0), 2)[1][1:]   # sky is what the top edge reaches
# dark dust inside the cliffs can touch a side edge; anything well below the ridge stays cloud
cloud = (reach != 2).astype(np.float32)
mask = np.zeros((n, n), np.float32)
mask[top:top + ch] = cloud
mask[:top] = cloud[0:1].max(); mask[top + ch:] = 1
mask = cv2.GaussianBlur(mask, (0, 0), 4.0)          # a short slope, not a cliff edge the ray marcher can skip
z_sky = -(FLOOR_PC + 0.1) / width_pc
z = z * mask + z_sky * (1 - mask)
zmin, zmax = float(z.min()), float(z.max())
q = np.round((z - zmin) / (zmax - zmin) * 65535).astype(np.uint16)
png[..., 2], png[..., 1], png[..., 0] = q >> 8, q & 255, png[..., 0] * mask
cv2.imwrite(os.path.join(OUT, "depth.png"), png.astype(np.uint8))
scene.update(zmin=zmin, zmax=zmax, show_star=False, wind=False,
             note="Depth is a model: the cliffs are a cavity wall lit from stars above the frame, and the sky is set flat behind them.")
for f in ("index.html", "app.js"):                # the site's own page and viewer are used, not the tool's copies
    if os.path.exists(os.path.join(OUT, f)):
        os.remove(os.path.join(OUT, f))
json.dump(scene, open(os.path.join(OUT, "scene.json"), "w"), indent=1)
cv2.imwrite("/tmp/carina_mask.png", (cloud * 255).astype(np.uint8))
view = np.clip((z[top:top + ch] - zmin) / (zmax - zmin) * 255, 0, 255).astype(np.uint8)
cv2.imwrite("/tmp/carina_height.png", cv2.applyColorMap(view, cv2.COLORMAP_VIRIDIS))
print(f"{OUT}: width {width_pc:.2f} pc, height {height_pc:.2f} pc, cloud covers {cloud.mean():.0%}, height range {zmin*width_pc:+.2f} to {zmax*width_pc:+.2f} pc")
