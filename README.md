# Orion Nebula in 3D

An interactive 3D view of the Orion Nebula. Live at https://orion-nebula-3d.vercel.app

**DOI:** [10.5281/zenodo.25728624](https://doi.org/10.5281/zenodo.25728624) (paper and archive, all versions). Code for the tool: https://github.com/AstroTaj91/nebula-relief

Two tabs:

- **Nebula.** One Hubble image turned into a relief volume you can orbit and fly into. A Light slider fades between X-ray, visible and infrared. Zooming into the core loads a full-resolution tile.
- **Gaia stars** (`#gaia`). The stars of the same field at their Gaia DR4 distances, each with its 1-sigma distance error drawn as a line.

The Gaia tab has two more controls:

- **Telescopes slider.** Gaia measures distance from two sides of Earth's orbit, 2 AU apart. The slider moves two Gaia-grade telescopes up to 200 AU apart. At 2 AU you see the real data. Wider settings are a labelled simulation: every error shrinks as 2 AU divided by the separation, and each cluster member settles toward an assumed depth drawn from the cluster's spread on the sky (the cluster is taken to be as deep as it is wide). At about 50 AU the typical error (0.6 pc) matches the nebula's modelled depth.
- **Hidden.** 779 stars that Chandra sees in X-rays, and that have an optical or infrared counterpart, but that have no Gaia DR4 distance passing the filter (248 Gaia does not see at all). Of the 755 with a gas measurement, 48% sit behind heavy gas (log N_H above 22), against 20% of the stars Gaia does place. Another 284 unmatched X-ray sources have no optical or infrared counterpart and are left out, because the survey team judged many of them likely background galaxies (Getman et al. 2005, ApJS 160, 353). Their distances are unknown, so they are drawn on the image plane, coloured by the gas in front. X-ray absorption does not order stars in depth: Gaia's foreground, cluster and background stars overlap in it.

The depth of the nebula is a model, not a measurement. X-ray and infrared images are draped on the depth model built from visible light.

## Carina (Cosmic Cliffs)

Two more tabs, built by `tools/build_carina.py` then `tools/carina_layers.py`.

- **Carina** (`#carina`). The Webb near-infrared picture as a relief volume, with a Light slider to Hubble visible light (48% of the frame) and Chandra X-rays (ObsID 13613, 83% of the frame). Depth is mostly assumed: a cavity wall lit from 1.5 pc above the frame, with the sky set flat behind it. The method has not been validated on real infrared pictures.
- **Carina stars** (`#carina-stars`). Gaia DR4 stars in the frame. A typical star near Carina is known only to about 200 pc, so Gaia separates many foreground stars but cannot place anything in depth.

## Fly mode (Orion)

The **Fly** button (or `#fly`) flies the camera into the nebula. Built by `tools/build_fly.py`, drawn by `fly.js`.

- Only objects that are in Gaia DR4 are lifted off the Hubble picture. In the build of 1 January 2027 that is 718 stars. The typical difference between picture and catalogue position is 0.18 arcsec; about 6 matches are expected by chance. The gas behind each lifted star is filled in from its surroundings.
- **Measured:** star positions, Gaia DR4 distances (tap a star), and the visible, X-ray and infrared images. Colours come from the Hubble image.
- **Modelled or styled:** the depth of the gas, star depth inside the cluster in the default view, star glow, and the removal of diffraction spikes.
- **Gaia depth** shows only stars with a usable distance, each at that distance (compressed). Typical errors are far larger than the depth of the nebula.
- **X-ray stars** marks Chandra sources that have no usable Gaia distance, on the gas surface.

## Deep Field

The **Deep Field** tab (`#deep`) flies back in time through the Hubble Ultra Deep Field. Inputs: `tools/fetch_deepfield.py`; build: `tools/build_deepfield.py`; viewer: `deep.js`.

- 7,309 galaxies detected by Webb (JADES DR2), 670 with a measured redshift (JADES DR4 spectra, then the CANDELS table). The rest are estimates from colour: on 603 galaxies with spectra that pass the same filter, the typical miss is 1.5% in (1+z) and 4.6% are badly wrong.
- Depth is drawn in proportion to lookback time (flat universe, H0 = 70, matter 0.3). The sideways spread is for viewing, not true distance.
- Each galaxy is a round cut-out of the Hubble (XDF) or Webb picture. Gaps between Webb's detectors are filled from the other filters. Foreground stars are left out of the flight.

## What Gaia can and cannot do here

- Cluster distance from 994 members: 395 ± 3 pc (DR4, RUWE < 1.15 members, 0.02 mas systematic floor).
- Typical single-star distance error: ±15 pc. Best: ±1.0 pc.
- Depth of the nebula in the model: about 0.6 pc. Width of the field: 3.4 pc.
- So Gaia separates foreground (97) and background (99) stars from the cluster, but cannot place a star inside the nebula.

## Why the filter differs from DR3

DR4 flags far more of Orion's young stars as poor single-star fits, and some DR4 errors are too small for those stars. In this field, cluster stars with RUWE of 1.15 to 1.4 scatter about 1.3 times more than their quoted errors, so their error bars are widened by that factor. Stars at 1.4 or above are left out, except two bright ones that are flagged. theta2 Ori A has no solid DR4 parallax and is not drawn. The paper (v0.1.1) describes the DR3 version of this view.

## Data

| File | Source | Processing |
|---|---|---|
| `color.jpg`, `color_hi.jpg`, `depth.png` | Hubble ACS mosaic, NASA, ESA, M. Robberto (STScI/ESA) and the HST Orion Treasury Project Team | `nebrelief bake`, nebula-relief 0.1.0 |
| `detail_4096.jpg`, `detail_2048.jpg` | Same mosaic, 18000 px release | 4096 px crop around the Trapezium (0.1 arcsec per pixel) |
| `band_infrared.jpg` | 2MASS J, H, K via NASA SkyView | Reprojected to the Hubble frame; K, H, J as red, green, blue |
| `band_xray.jpg` | Chandra ACIS-I ObsID 4395 (COUP, 100 ks, 2003), NASA/CXC, from HEASARC | Events binned on the Hubble frame in 0.5-1.7, 1.7-2.8 and 2.8-8 keV as red, green, blue |
| `stars.json`, `plane_1024.jpg` | ESA Gaia DR4, ESA Gaia Archive; built by `tools/build_stars_dr4.py` | Tentative zero point +0.046 mas; RUWE < 1.4 and parallax S/N > 5; error bars widened 1.3x for RUWE >= 1.15; members by parallax and proper motion |
| `stars.json` (`hidden`) | Chandra Orion Ultradeep Project catalogue (Getman et al. 2005), HEASARC table `coup` | Sources with an optical or infrared counterpart and no good-parallax Gaia star within 1 arcsec; log N_H from the catalogue's spectral fits; dimming uses N_H/A_V = 1.39e21 cm^-2 per mag (arXiv:1606.07065) |

The Hubble frame was tied to the sky with Gaia positions: 656 stars, 0.17 arcsec RMS. 2MASS lands within 0.05 arcsec of Gaia on that frame (0.4 arcsec scatter); the Chandra image was shifted by its measured 0.8 arcsec offset.

The X-ray pulse of the central star, theta1 Ori C, uses the range (0.26 to 0.41 counts/s) and 15.4 day period measured with ROSAT by Gagné, Caillault, Stauffer & Linsky (1997, ApJ 478, L87), drawn as a plain sine and sped up to 8 seconds. Its 1060 G field is from Gagné et al. (2005, ApJ 628, 986).

## Analytics

The live site counts visits and a few interactions (tab opened, light band chosen, zoom into the core, star tapped, telescope slider range, time in view) with Vercel Web Analytics. It sets no cookies and collects no personal data. The `/v0.1/` snapshot is not instrumented.

## Versions

`/v0.1/` is the unchanged output of nebula-relief v0.1.0 (https://github.com/AstroTaj91/nebula-relief), as described in the software paper. The front page adds the light slider, the core tile and the Gaia tab.

Run locally: `python3 -m http.server` in this folder, then open the printed address.
