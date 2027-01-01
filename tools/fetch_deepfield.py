"""Download the inputs of the Deep Field view into one folder.

    python3 tools/fetch_deepfield.py RAW_DIR

All from MAST (archive.stsci.edu): the JADES DR2 photometric catalogue and DR4 spectroscopic catalogue, the
CANDELS GOODS-S redshift table, the Hubble eXtreme Deep Field pictures, and the Webb NIRCam pixels over the
field. The Webb mosaics are 11 GB each, so only the needed rows are read, by HTTP range request.
"""
import os, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np, requests
from astropy.io import fits
from astropy.wcs import WCS

M = "https://archive.stsci.edu/hlsps/"
FILES = {
    "jades_dr2_phot.fits": "jades/dr2/goods-s/catalogs/hlsp_jades_jwst_nircam_goods-s-deep_photometry_v2.0_catalog.fits",
    "jades_dr4_spec.fits": "jades/dr4/goods-s/catalogs/hlsp_jades_jwst_nirspec_goods-s_clear-prism-gratings-line-fluxes_v1.2_catalog.fits",
    "candels.txt": "candels/goods-s/catalogs/v2/hlsp_candels_hst_wfc3_goodss_multi_v2_redshift-cat.txt",
    **{f"hubble_{f}.fits": f"xdf/hlsp_xdf_hst_acswfc-60mas_hudf_{f}_v1_sci.fits" for f in ("f435w", "f606w", "f775w")},
}
MOSAIC = M + "jades/dr2/goods-s/images/hlsp_jades_jwst_nircam_goods-s-deep_%s_v2.0_drz.fits"
RA0, DEC0, HALF = 53.1625, -27.7914, 2.75          # centre and half-width (arcmin) of the Webb patch
local = threading.local()


def grab(url, a, b):
    if not hasattr(local, "s"):
        local.s = requests.Session()
    for k in range(6):
        try:
            r = local.s.get(url, headers={"Range": f"bytes={a}-{b - 1}"}, timeout=120)
            if r.status_code == 206 and len(r.content) == b - a:
                return r.content
            err = r.status_code
        except Exception as e:                       # noqa: BLE001
            err = type(e).__name__
        time.sleep(2 * (k + 1))
    raise RuntimeError(f"range request failed: {err}")


def sci_header(url):
    off = 0
    for _ in range(3):
        raw = b""
        while True:
            raw += grab(url, off + len(raw), off + len(raw) + 2880 * 8)
            end = next((i for i in range(len(raw) // 80) if raw[i * 80:i * 80 + 8] == b"END     "), None)
            if end is not None:
                break
        hlen = (end * 80 // 2880 + 1) * 2880
        h = fits.Header.fromstring(raw[:hlen].decode("ascii"))
        if h.get("EXTNAME") == "SCI":
            return h, off + hlen
        n = abs(h.get("BITPIX", 8)) // 8 * int(np.prod([h[f"NAXIS{i}"] for i in range(1, h["NAXIS"] + 1)])) if h.get("NAXIS", 0) else 0
        off += hlen + (n + 2879) // 2880 * 2880
    raise RuntimeError("no SCI extension found")


def webb(out, filt):
    """Every second row, column pairs averaged (0.06 arcsec pixels)."""
    url = MOSAIC % filt
    h, start = sci_header(url)
    w = WCS(h).celestial
    c = [(RA0 - dx / 60 / np.cos(np.radians(DEC0)), DEC0 + dy / 60) for dx in (-HALF, HALF) for dy in (-HALF, HALF)]
    x, y = w.world_to_pixel_values([a for a, _ in c], [b for _, b in c])
    x0, x1, y0, y1 = int(x.min()), int(x.max()), int(y.min()), int(y.max())
    x1 -= (x1 - x0) % 2

    def one(j):
        a = start + (j * h["NAXIS1"] + x0) * 4
        v = np.frombuffer(grab(url, a, a + (x1 - x0) * 4), ">f4").astype(np.float32)
        return 0.5 * (v[0::2] + v[1::2])

    with ThreadPoolExecutor(24) as ex:
        img = np.stack(list(ex.map(one, range(y0, y1, 2))))
    np.savez(os.path.join(out, f"webb_{filt}.npz"), img=img, x0=x0, y0=y0, header=w.to_header(relax=True).tostring())
    print("webb", filt, img.shape)


if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    for name, path in FILES.items():
        dst = os.path.join(out, name)
        if not os.path.exists(dst):
            urllib.request.urlretrieve(M + path, dst + ".part")
            os.replace(dst + ".part", dst)
        print(name, os.path.getsize(dst))
    for f in ("f090w", "f200w", "f444w"):
        if not os.path.exists(os.path.join(out, f"webb_{f}.npz")):
            webb(out, f)
