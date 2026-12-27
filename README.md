# Orion Nebula in 3D

An interactive 3D view of the Orion Nebula. Live at https://orion-nebula-3d.vercel.app

Two tabs:

- **Nebula.** One Hubble image turned into a relief volume you can orbit and fly into. A Light slider fades between X-ray, visible and infrared. Zooming into the core loads a full-resolution tile.
- **Gaia stars** (`#gaia`). The stars of the same field at their Gaia DR3 distances, each with its 1-sigma distance error drawn as a line.

The depth of the nebula is a model, not a measurement. X-ray and infrared images are draped on the depth model built from visible light.

## What Gaia can and cannot do here

- Cluster distance from 1,119 members: 392 ± 3 pc (weighted mean parallax 2.548 mas, 0.02 mas systematic floor).
- Typical single-star distance error: ±16 pc. Best: ±1.9 pc.
- Depth of the nebula in the model: about 0.6 pc. Width of the field: 3.4 pc.
- So Gaia separates foreground (102) and background (90) stars from the cluster, but cannot place a star inside the nebula.

## Data

| File | Source | Processing |
|---|---|---|
| `color.jpg`, `color_hi.jpg`, `depth.png` | Hubble ACS mosaic, NASA, ESA, M. Robberto (STScI/ESA) and the HST Orion Treasury Project Team | `nebrelief bake`, nebula-relief 0.1.0 |
| `detail_4096.jpg`, `detail_2048.jpg` | Same mosaic, 18000 px release | 4096 px crop around the Trapezium (0.1 arcsec per pixel) |
| `band_infrared.jpg` | 2MASS J, H, K via NASA SkyView | Reprojected to the Hubble frame; K, H, J as red, green, blue |
| `band_xray.jpg` | Chandra ACIS-I ObsID 4395 (COUP, 100 ks, 2003), NASA/CXC, from HEASARC | Events binned on the Hubble frame in 0.5-1.7, 1.7-2.8 and 2.8-8 keV as red, green, blue |
| `stars.json`, `plane_1024.jpg` | ESA Gaia DR3, cone search at MAST | Zero point +0.017 mas; RUWE < 1.4 and parallax S/N > 5; members by parallax and proper motion |

The Hubble frame was tied to the sky with Gaia positions: 656 stars, 0.17 arcsec RMS. 2MASS lands within 0.05 arcsec of Gaia on that frame (0.4 arcsec scatter); the Chandra image was shifted by its measured 0.8 arcsec offset.

The X-ray pulse of the central star, theta1 Ori C, uses the range (0.26 to 0.41 counts/s) and 15.4 day period measured with ROSAT by Gagné, Caillault, Stauffer & Linsky (1997, ApJ 478, L87), drawn as a plain sine and sped up to 8 seconds. Its 1060 G field is from Gagné et al. (2005, ApJ 628, 986).

## Analytics

The live site counts visits and a few interactions (tab opened, light band chosen, zoom into the core, star tapped, time in view) with Vercel Web Analytics. It sets no cookies and collects no personal data. The `/v0.1/` snapshot is not instrumented.

## Versions

`/v0.1/` is the unchanged output of nebula-relief v0.1.0 (https://github.com/AstroTaj91/nebula-relief), as described in the software paper. The front page adds the light slider, the core tile and the Gaia tab.

Run locally: `python3 -m http.server` in this folder, then open the printed address.
