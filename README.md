# Orion Nebula in 3D

An interactive 3D view of the Orion Nebula. Live at https://orion-nebula-3d.vercel.app

**DOI:** [10.5281/zenodo.25728624](https://doi.org/10.5281/zenodo.25728624) (paper and archive, all versions). Code for the tool: https://github.com/AstroTaj91/nebula-relief

Two tabs:

- **Nebula.** One Hubble image turned into a relief volume you can orbit and fly into. A Light slider fades between X-ray, visible and infrared. Zooming into the core loads a full-resolution tile.
- **Gaia stars** (`#gaia`). The stars of the same field at their Gaia DR3 distances, each with its 1-sigma distance error drawn as a line.

The Gaia tab has two more controls:

- **Telescopes slider.** Gaia measures distance from two sides of Earth's orbit, 2 AU apart. The slider moves two Gaia-grade telescopes up to 200 AU apart. At 2 AU you see the real data. Wider settings are a labelled simulation: every error shrinks as 2 AU divided by the separation, and each cluster member settles toward an assumed depth drawn from the cluster's spread on the sky (the cluster is taken to be as deep as it is wide). At about 55 AU the typical error (0.6 pc) matches the nebula's modelled depth.
- **Hidden.** 605 stars that Chandra sees in X-rays, and that have an optical or infrared counterpart, but that Gaia cannot place (324 it does not see at all). Of the 578 with a gas measurement, 58% sit behind heavy gas (log N_H above 22), against 18% of the stars Gaia can place. Another 284 unmatched X-ray sources have no optical or infrared counterpart and are left out, because the survey team judged many of them likely background galaxies (Getman et al. 2005, ApJS 160, 353). Their distances are unknown, so they are drawn on the image plane, coloured by the gas in front. X-ray absorption does not order stars in depth: Gaia's foreground, cluster and background stars overlap in it.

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
| `stars.json` (`hidden`) | Chandra Orion Ultradeep Project catalogue (Getman et al. 2005), HEASARC table `coup` | Sources with an optical or infrared counterpart and no good-parallax Gaia star within 1 arcsec; log N_H from the catalogue's spectral fits; dimming uses N_H/A_V = 1.39e21 cm^-2 per mag (arXiv:1606.07065) |

The Hubble frame was tied to the sky with Gaia positions: 656 stars, 0.17 arcsec RMS. 2MASS lands within 0.05 arcsec of Gaia on that frame (0.4 arcsec scatter); the Chandra image was shifted by its measured 0.8 arcsec offset.

The X-ray pulse of the central star, theta1 Ori C, uses the range (0.26 to 0.41 counts/s) and 15.4 day period measured with ROSAT by Gagné, Caillault, Stauffer & Linsky (1997, ApJ 478, L87), drawn as a plain sine and sped up to 8 seconds. Its 1060 G field is from Gagné et al. (2005, ApJ 628, 986).

## Analytics

The live site counts visits and a few interactions (tab opened, light band chosen, zoom into the core, star tapped, telescope slider range, time in view) with Vercel Web Analytics. It sets no cookies and collects no personal data. The `/v0.1/` snapshot is not instrumented.

## Versions

`/v0.1/` is the unchanged output of nebula-relief v0.1.0 (https://github.com/AstroTaj91/nebula-relief), as described in the software paper. The front page adds the light slider, the core tile and the Gaia tab.

Run locally: `python3 -m http.server` in this folder, then open the printed address.
