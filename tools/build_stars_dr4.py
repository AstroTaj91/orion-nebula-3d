"""Rebuild stars.json from Gaia DR4 (ESA Gaia Archive) and the Chandra COUP catalogue (HEASARC).

    python3 tools/build_stars_dr4.py stars.json

Rules (see README): parallax S/N > 5 and RUWE < 1.4; error bars widened 1.3x for RUWE >= 1.15;
cluster distance from RUWE < 1.15 members only; +0.046 mas global DR4 zero point (tentative).
"""
import base64, io, json, struct, sys, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
import numpy as np, pandas as pd

ESA = "https://gea.esac.esa.int/tap-server/tap"
HEASARC = "https://heasarc.gsfc.nasa.gov/xamin/vo/tap/sync"
RA, DEC = 83.8221, -5.3911
ZP, FLOOR, WIDEN = 0.046, 0.02, 1.3
# sky (tangent-plane arcsec) -> image fraction; fitted to the Gaia DR3 registration of the Hubble mosaic
CU = [-0.000555606261814681, -9.680942415117924e-09, 0.43680587251666075]
CV = [1.4578781509339547e-07, -0.0005554771998618783, 0.4538930737122661]
NAMED = {"theta1 Ori A": (83.8159452, -5.3873141), "theta1 Ori C": (83.8186197, -5.3896961),
         "theta1 Ori B": (83.8172307, -5.3852122), "theta2 Ori A": (83.8454267, -5.416054),
         "theta2 Ori B": (83.8600083, -5.4168864)}


def gaia(adql, wait=600):
    data = urllib.parse.urlencode(dict(REQUEST="doQuery", LANG="ADQL", FORMAT="csv", PHASE="RUN", QUERY=adql)).encode()
    job = urllib.request.urlopen(ESA + "/async", data=data, timeout=60).geturl()
    t0 = time.time()
    while True:
        phase = urllib.request.urlopen(job + "/phase", timeout=60).read().decode().strip()
        if phase == "COMPLETED":
            break
        if phase in ("ERROR", "ABORTED") or time.time() - t0 > wait:
            raise RuntimeError(f"Gaia job {phase}: {job}")
        time.sleep(2)
    return pd.read_csv(io.BytesIO(urllib.request.urlopen(job + "/results/result", timeout=300).read()))


def heasarc(adql):
    """HEASARC TAP returns VOTable with a BINARY stream."""
    d = urllib.parse.urlencode(dict(REQUEST="doQuery", LANG="ADQL", FORMAT="votable", QUERY=adql)).encode()
    root = ET.fromstring(urllib.request.urlopen(HEASARC, data=d, timeout=600).read())
    tag = lambda e: e.tag.split("}")[-1]
    fields = [(e.get("name"), e.get("datatype"), e.get("arraysize")) for e in root.iter() if tag(e) == "FIELD"]
    buf = base64.b64decode(next(e for e in root.iter() if tag(e) == "STREAM").text)
    fmt = {"double": ">d", "float": ">f", "int": ">i", "long": ">q", "short": ">h", "unsignedByte": ">B"}
    pos, rows = 0, []
    while pos < len(buf):
        row = []
        for _, dt, size in fields:
            if dt == "char":
                if size and size.endswith("*"):
                    n = struct.unpack_from(">i", buf, pos)[0]; pos += 4
                else:
                    n = int(size or 1)
                row.append(buf[pos:pos + n].decode("latin-1").rstrip("\x00 ")); pos += n
            else:
                row.append(struct.unpack_from(fmt[dt], buf, pos)[0]); pos += struct.calcsize(fmt[dt])
        rows.append(row)
    return pd.DataFrame(rows, columns=[f[0] for f in fields])


def tan_xy(ra, dec):
    ra, dec, ra0, dec0 = map(np.radians, (np.asarray(ra, float), np.asarray(dec, float), RA, DEC))
    c = np.sin(dec0) * np.sin(dec) + np.cos(dec0) * np.cos(dec) * np.cos(ra - ra0)
    return (np.degrees(np.cos(dec) * np.sin(ra - ra0) / c) * 3600,
            np.degrees((np.cos(dec0) * np.sin(dec) - np.sin(dec0) * np.cos(dec) * np.cos(ra - ra0)) / c) * 3600)


def uv(ra, dec):
    a, b = tan_xy(ra, dec)
    A = np.c_[a, b, np.ones(len(np.atleast_1d(a)))]
    return A @ CU, A @ CV


def match(cat, ra, dec, tol=1.0):
    """Index of the nearest catalogue star within tol arcsec, else -1."""
    p, q = np.c_[tan_xy(ra, dec)], np.c_[tan_xy(cat.ra, cat.dec)]
    out = np.full(len(p), -1)
    for k in range(0, len(p), 200):
        d = np.hypot(p[k:k + 200, None, 0] - q[None, :, 0], p[k:k + 200, None, 1] - q[None, :, 1])
        j = d.argmin(1)
        out[k:k + 200] = np.where(d[np.arange(len(j)), j] < tol, j, -1)
    return out


def main(path):
    old = json.load(open(path))
    cone = f"1=CONTAINS(POINT('ICRS',ra,dec),CIRCLE('ICRS',{RA},{DEC},0.36))"
    q = gaia("SELECT source_id,ra,dec,parallax,parallax_error,pmra,pmdec,phot_g_mean_mag,ruwe "
             f"FROM gaiadr4.gaia_source WHERE {cone}")
    coup = heasarc("SELECT coup_number,ra,dec,log_nh,optical_id_number,ir_name,vmag,imag,jmag,hmag,ks_mag,lmag FROM coup")
    blank = lambda c: coup[c].astype(str).str.strip().isin(["", "nan", "-2147483648", "-32768", "0"])
    counterpart = ~blank("optical_id_number") | ~blank("ir_name")
    for c in ("vmag", "imag", "jmag", "hmag", "ks_mag", "lmag"):
        counterpart |= coup[c].notna() & (coup[c].astype(float).abs() < 90)

    fu, fv = uv(q.ra, q.dec)
    inframe = (fu >= 0) & (fu <= 1) & (fv >= 0) & (fv <= 1)
    f = q[inframe & q.parallax.notna().values].reset_index(drop=True)
    f["u"], f["v"] = uv(f.ra, f.dec)
    snr = f.parallax / f.parallax_error > 5
    good, clean = snr & (f.ruwe < 1.4), snr & (f.ruwe < 1.15)
    f["name"], f["poor"], keep = "", 0, good.copy()
    for name, (ra, dec) in NAMED.items():
        j = match(q, [ra], [dec], 0.6)[0]
        if j < 0 or not q.parallax.iloc[j] / q.parallax_error.iloc[j] > 5:
            continue                      # no solid DR4 parallax (theta2 Ori A): leave it out
        k = match(f, [ra], [dec], 0.6)[0]
        if k >= 0:
            f.loc[k, "name"] = name; keep[k] = True; f.loc[k, "poor"] = int(not good[k])
    f["clean"] = clean
    g = f[keep].reset_index(drop=True)
    g["err"] = np.where(g.clean, g.parallax_error, WIDEN * g.parallax_error)
    med = g.parallax[g.poor == 0].median()
    in_plx = np.abs(g.parallax - med) < 3 * np.hypot(g.err, 0.05)
    pm = g[in_plx & g.clean][["pmra", "pmdec"]].median()
    member = in_plx & (np.hypot(g.pmra - pm.pmra, g.pmdec - pm.pmdec) < 3)
    g["d"] = 1000 / (g.parallax + ZP)
    g["lo"] = 1000 / (g.parallax + ZP + g.err)
    g["hi"] = 1000 / (g.parallax + ZP - g.err)
    g["cls"] = np.where(member, 0, np.where(g.parallax > med, 1, 2))
    core = g[member & g.clean]
    w = 1 / core.parallax_error ** 2
    plx = (w * (core.parallax + ZP)).sum() / w.sum()
    sig = (g.hi - g.lo)[member & (g.poor == 0)] / 2
    placed = match(g, coup.ra, coup.dec) >= 0
    hid = ~placed & counterpart.values
    unseen = match(q[q.parallax.notna() | q.ra.notna()], coup.ra, coup.dec) < 0
    hu, hv = uv(coup.ra, coup.dec)

    stars = [[round(float(r.u), 4), round(float(r.v), 4), round(float(r.d), 1), round(float(r.lo), 1),
              round(float(r.hi), 1), int(r.cls), round(float(r.phot_g_mean_mag), 1),
              round(float(r.pmra - pm.pmra), 2), round(float(r.pmdec - pm.pmdec), 2), int(r.poor),
              str(r.source_id), r["name"]] for _, r in g.iterrows()]
    hidden = [[round(float(hu[i]), 4), round(float(hv[i]), 4),
               None if pd.isna(coup.log_nh.iloc[i]) else round(float(coup.log_nh.iloc[i]), 2),
               int(coup.coup_number.iloc[i]), int(unseen[i])] for i in np.where(hid)[0]]
    nh = [h[2] for h in hidden if h[2] is not None]
    meta = dict(old["meta"])
    meta.update(
        release="Gaia DR4", source="ESA Gaia Archive, TAP cone search, queried 29 December 2026",
        n_field=int(inframe.sum()), n_parallax=int((inframe & q.parallax.notna().values).sum()),
        n_good=int((g.poor == 0).sum()), n_cluster=int(member.sum()), n_fore=int((g.cls == 1).sum()),
        n_back=int((g.cls == 2).sum()), d_cluster_pc=round(float(1000 / plx), 2),
        d_cluster_err_pc=round(float(1000 * FLOOR / plx ** 2), 1), sig_med_pc=round(float(sig.median()), 1),
        sig_best_pc=round(float(sig.min()), 1), zero_point_mas=ZP,
        pm_cluster_masyr=[round(float(pm.pmra), 3), round(float(pm.pmdec), 3)],
        cuts="ruwe < 1.4 and parallax S/N > 5; errors widened 1.3x for ruwe >= 1.15; cluster distance from ruwe < 1.15 only",
        widen_factor=WIDEN, n_widened=int((~g.clean & (g.poor == 0)).sum()), n_poor_fit_kept=int(g.poor.sum()),
        n_hidden=len(hidden), n_hidden_unseen=int(sum(h[4] for h in hidden)), n_hidden_nh=len(nh),
        hidden_heavy_share=round(float(np.mean([x > 22 for x in nh])), 4),
        placed_heavy_share=round(float((coup.log_nh[placed].dropna() > 22).mean()), 3),
        n_no_counterpart=int((~placed & ~counterpart.values).sum()))
    json.dump(dict(meta=meta, stars=stars, hidden=hidden), open(path, "w"), separators=(",", ":"), allow_nan=False)
    print(json.dumps({k: v for k, v in meta.items() if k not in ("fields", "notes", "hidden_fields")}))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "stars.json")
