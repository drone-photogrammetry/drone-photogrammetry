---
title: "Deriving Contours and Hillshade with GDAL"
description: "Contours, hillshade, slope and aspect are all derived from one DEM and all inherit its noise. Smooth deliberately, choose an interval the data supports, and know which product is measurement and which is illustration."
slug: deriving-contours-and-hillshade-with-gdal
type: topic
breadcrumb: "Contours & Hillshade"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Deriving Contours and Hillshade with GDAL

A DEM is rarely the deliverable. What the client opens is a contour set they will draft against, a hillshade they will place under an orthomosaic, or a slope raster feeding a stability analysis. All three are derived from the same elevation grid by short, well-defined operations — and all three amplify whatever noise that grid contains, because every one of them is a derivative.

This page covers the derivation chain: how much to smooth and where, how to choose a contour interval the data actually supports, why hillshade is illustration while slope is measurement, and how to keep the whole set consistent so the contours a client drafts against agree with the surface they are drawn from.

The DEM this consumes is the one produced in [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/), and the export conventions are those of [exporting Cloud-Optimized GeoTIFFs with rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/).

**Audience and prerequisites.** Python 3.10+, GDAL ≥ 3.6 with its Python bindings or the CLI on `PATH`, and a DEM whose vertical datum you can state.

## Prerequisites

| Library / tool | Minimum version | Install command | Role |
| --- | --- | --- | --- |
| GDAL | ≥ 3.6 | `conda install gdal` / `apt install gdal-bin` | `gdaldem`, `gdal_contour` |
| `rasterio` | ≥ 1.3 | `pip install "rasterio>=1.3"` | Reading the DEM, writing derived rasters |
| `scipy` | ≥ 1.11 | `pip install "scipy>=1.11"` | Gaussian smoothing before differentiation |
| `fiona` | ≥ 1.9 | `pip install "fiona>=1.9"` | Reading contour output for validation |

## Conceptual architecture

Every product on this page is a spatial derivative of elevation, and derivatives amplify high-frequency content. A DEM with 3 cm of per-cell noise at a 5 cm grid has an implied slope noise of over 30° between adjacent cells — which is why an unsmoothed hillshade of a photogrammetric DEM looks like sandpaper and why contours drawn from one wander.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="der-t der-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="der-t">One DEM, four derived products, and where smoothing belongs</title>
  <desc id="der-d">A derivation tree. At the root is the elevation grid. A single smoothing step branches from it, and from that smoothed grid four products are derived: contours, slope, aspect and hillshade. Each product is labelled with the order of derivative it takes — contours are level sets of the surface itself, slope and aspect are first derivatives, and hillshade combines the first derivatives with a light direction. A note beside the smoothing step states that smoothing once, before the branch, is what keeps the four products mutually consistent, whereas smoothing separately per product makes contours disagree with the slope raster.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="dv-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="330" y="40" width="200" height="60" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="430" y="66" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">DEM</text>
  <text x="430" y="88" text-anchor="middle" font-size="11.5" fill="var(--text)">with per-cell noise</text>
  <line x1="430" y1="104" x2="430" y2="130" stroke="currentColor" stroke-width="1.6" marker-end="url(#dv-a)"/>
  <rect x="330" y="134" width="200" height="60" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="430" y="160" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">smooth once</text>
  <text x="430" y="182" text-anchor="middle" font-size="11.5" fill="var(--text)">before the branch</text>
  <text x="560" y="160" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--primary-700)">smoothing per product is what makes</text>
  <text x="560" y="180" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--primary-700)">contours disagree with slope</text>
  <g stroke="currentColor" stroke-width="1.6" marker-end="url(#dv-a)">
    <path d="M430,198 V222 H130 V256" fill="none"/>
    <path d="M430,198 V222 H330 V256" fill="none"/>
    <path d="M430,198 V222 H530 V256" fill="none"/>
    <path d="M430,198 V222 H730 V256" fill="none"/>
  </g>
  <rect x="50" y="260" width="160" height="80" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="130" y="286" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">contours</text>
  <text x="130" y="308" text-anchor="middle" font-size="11" fill="var(--muted)">level sets — 0th order</text>
  <text x="130" y="328" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-green)">measurement</text>
  <rect x="250" y="260" width="160" height="80" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="330" y="286" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">slope</text>
  <text x="330" y="308" text-anchor="middle" font-size="11" fill="var(--muted)">1st derivative</text>
  <text x="330" y="328" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-green)">measurement</text>
  <rect x="450" y="260" width="160" height="80" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="530" y="286" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">aspect</text>
  <text x="530" y="308" text-anchor="middle" font-size="11" fill="var(--muted)">1st derivative</text>
  <text x="530" y="328" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-green)">measurement</text>
  <rect x="650" y="260" width="160" height="80" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="730" y="286" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">hillshade</text>
  <text x="730" y="308" text-anchor="middle" font-size="11" fill="var(--muted)">1st derivative + light</text>
  <text x="730" y="328" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-gold)">illustration</text>
  <text x="430" y="376" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Three of the four are measurements a client may compute against; one is a picture, and it is worth labelling which.</text>
</svg>

*Figure 1 — The derivation tree. Smoothing belongs above the branch, once, so the four products describe the same surface rather than four slightly different ones.*

## Step 1: Smooth deliberately, and record how much

The smoothing kernel is a survey decision, not an aesthetic one: it sets the smallest terrain feature that survives into the deliverable. A Gaussian with a standard deviation of one cell removes most per-cell noise and preserves features a few cells across; three cells produces a visibly cleaner product and erases a kerb.

```python
import numpy as np
import rasterio
from scipy.ndimage import gaussian_filter


def smooth_dem(src_path: str, dst_path: str, sigma_cells: float = 1.0) -> None:
    """Gaussian-smooth a DEM, preserving NoData rather than smearing it."""
    with rasterio.open(src_path) as src:
        band = src.read(1, masked=True)
        profile = src.profile

    filled = band.filled(np.nan)
    valid = np.isfinite(filled)

    # Normalised convolution: smooth values and the mask, then divide, so
    # cells beside a void are not pulled toward zero by the void itself.
    num = gaussian_filter(np.where(valid, filled, 0.0), sigma_cells)
    den = gaussian_filter(valid.astype(float), sigma_cells)
    out = np.where(den > 1e-6, num / np.maximum(den, 1e-6), profile["nodata"])
    out[~valid] = profile["nodata"]           # voids stay voids

    with rasterio.open(dst_path, "w", **profile) as dst:
        dst.write(out.astype(profile["dtype"]), 1)
        dst.update_tags(SMOOTH_SIGMA_CELLS=str(sigma_cells))
```

The normalised convolution matters at every void edge. A plain Gaussian treats a NoData cell as a zero elevation, which drags the cells around every void several metres downward and produces a ring of false depression that contours will faithfully draw. Recording the sigma in the raster's tags means a later comparison between two epochs can check that both were smoothed the same way.

## Step 2: Choose an interval the data supports

A contour interval finer than the DEM's vertical accuracy draws lines the data cannot justify: the contours are then mapping noise, and they wander in a way that looks like terrain detail. The conventional rule is an interval of at least twice the vertical RMSE, and at least three times where the client will draft against them.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="int-t int-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="int-t">Contour interval against DEM vertical accuracy</title>
  <desc id="int-d">A chart with vertical RMSE on the horizontal axis and contour interval on the vertical. A diagonal band marks intervals between twice and three times the RMSE, labelled as the defensible region. Below the band, an interval finer than twice the RMSE is marked as drawing noise, with an illustration of two contour lines wandering around each other. Above the band, an interval much coarser than three times the RMSE is marked as discarding real terrain detail the survey paid for. Three worked points show typical combinations: five centimetre RMSE with a twenty-five centimetre interval, three centimetres with ten, and ten centimetres with fifty.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M90,258 L790,84 L790,150 L90,272 Z" fill="var(--accent-green)" opacity="0.16"/>
  <line x1="90" y1="50" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="312" text-anchor="middle">2 cm</text>
    <text x="268" y="312" text-anchor="middle">5 cm</text>
    <text x="445" y="312" text-anchor="middle">8 cm</text>
    <text x="622" y="312" text-anchor="middle">12 cm</text>
    <text x="790" y="312" text-anchor="middle">15 cm</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">DEM vertical RMSE</text>
  <text x="40" y="170" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 170)">contour interval</text>
  <text x="440" y="176" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">defensible: 2–3 × RMSE</text>
  <text x="300" y="266" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">below — the contours map noise</text>
  <text x="560" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-gold)">above — detail the survey paid for is discarded</text>
  <g fill="var(--primary)">
    <circle cx="268" cy="196" r="6"/><circle cx="150" cy="240" r="6"/><circle cx="560" cy="128" r="6"/>
  </g>
  <text x="268" y="182" text-anchor="middle" font-size="11" font-weight="650" fill="var(--primary-700)">5 cm → 25 cm</text>
  <text x="150" y="226" text-anchor="middle" font-size="11" font-weight="650" fill="var(--primary-700)">3 cm → 10 cm</text>
  <text x="560" y="114" text-anchor="middle" font-size="11" font-weight="650" fill="var(--primary-700)">10 cm → 50 cm</text>
  <text x="430" y="364" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The RMSE here is the checkpoint figure, not the control residual — using the smaller number justifies an interval the data cannot support.</text>
</svg>

*Figure 2 — The interval follows from the measured vertical accuracy. Quoting a finer interval than the band allows is a claim about the data that the accuracy report contradicts.*

```python
import subprocess


def contours(dem_path: str, out_path: str, interval_m: float,
             index_every: int = 5, layer: str = "contours") -> None:
    """Generate contours with an index attribute for cartographic weighting."""
    subprocess.run(
        ["gdal_contour", "-a", "elev", "-i", str(interval_m),
         "-f", "GPKG", "-nln", layer, "-amin", "elev_min", "-amax", "elev_max",
         dem_path, out_path],
        check=True,
    )
    # Index contours are every Nth line; tag them so the map can weight them.
    subprocess.run(
        ["ogrinfo", out_path, "-dialect", "SQLite", "-sql",
         f"UPDATE {layer} SET is_index = "
         f"(CAST(elev / {interval_m} AS INTEGER) % {index_every} = 0)"],
        check=True,
    )
```

## Step 3: Hillshade is illustration; slope is measurement

`gdaldem hillshade` combines slope and aspect with an assumed light direction to produce an 8-bit image. It is invaluable for reading terrain and it is not a measurement: change the azimuth and the same landscape looks different, and features aligned with the light direction disappear entirely.

That last property is worth stating to clients. A hillshade lit from the north-west — the conventional default, because human perception reads north-west lighting as convex — makes north-west-trending features nearly invisible. On a site whose main structures run that way, a second hillshade at a different azimuth, or a multi-directional hillshade, is not decoration but the difference between seeing the site and not.

```python
import subprocess


def hillshade(dem_path: str, out_path: str, azimuth: float = 315.0,
              altitude: float = 45.0, z_factor: float = 1.0,
              multidirectional: bool = False) -> None:
    cmd = ["gdaldem", "hillshade", dem_path, out_path,
           "-az", str(azimuth), "-alt", str(altitude), "-z", str(z_factor),
           "-compute_edges", "-co", "COMPRESS=DEFLATE"]
    if multidirectional:
        cmd.append("-multidirectional")       # ignores -az; lights from four
    subprocess.run(cmd, check=True)


def slope_and_aspect(dem_path: str, slope_path: str, aspect_path: str) -> None:
    """Slope in degrees and aspect in degrees clockwise from north."""
    for mode, out in (("slope", slope_path), ("aspect", aspect_path)):
        subprocess.run(
            ["gdaldem", mode, dem_path, out, "-compute_edges",
             "-co", "COMPRESS=DEFLATE", "-co", "PREDICTOR=3"],
            check=True,
        )
```

`-compute_edges` deserves a mention: without it, `gdaldem` leaves a one-cell NoData border on every output because the 3 × 3 window has no neighbours there. Across a tiled workflow that border becomes a visible grid of missing lines, and it is one flag away.

The `z_factor` is only ever 1.0 when horizontal and vertical units match. On a DEM in a geographic CRS — degrees horizontally, metres vertically — slope computed with the default is meaningless by roughly a factor of 100,000. Reproject to a projected CRS before deriving anything.

### Contours across a void, and other places the lines lie

A contour generator has no notion of confidence. Given a filled DEM it will draw through interpolated ground with exactly the same weight it gives measured ground, and the resulting lines are indistinguishable on paper. On a site with a large water body or a deep occlusion behind a building, that means a client drafts against contours that were invented by a fill algorithm.

Three habits keep this honest. **Contour the unfilled surface** where the deliverable permits it, so voids appear as gaps and the reader can see them. **Clip the contour set to the fill mask** described in [fixing holes and voids in drone DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/) when the deliverable must be continuous, and ship the mask alongside. And **never contour across water at all**: a water surface returns no reliable elevation, the fill invents one, and contours over a lake are pure fiction that looks like bathymetry.

The same argument applies at the survey boundary. Contours generated to the raster's edge continue into the region where the block had control on one side only, which is where the reconstruction is weakest. Clipping the contour set to the area of interest, inset from the flown extent rather than coincident with it, discards exactly the lines least supported by the data.

## Parameter deep-dive

| Parameter | Type | Default | Range | Effect |
| --- | --- | --- | --- | --- |
| `sigma_cells` | float | 1.0 | 0.5–3.0 | Smallest surviving feature; record it in the raster tags |
| `interval_m` | float | 2–3 × RMSE | — | Contour spacing; below 2 × RMSE the lines map noise |
| `index_every` | int | 5 | 4–10 | Every Nth contour drawn heavier and labelled |
| `azimuth` | ° | 315 | 0–360 | Light direction; features along it become invisible |
| `altitude` | ° | 45 | 25–65 | Light elevation; lower exaggerates relief |
| `z_factor` | float | 1.0 | — | Vertical exaggeration; **must** be 1.0 in a projected CRS |
| `-compute_edges` | flag | on | — | Prevents a NoData border on every derived raster |

### Cartographic weight is part of the deliverable

A contour set with every line the same weight is technically complete and practically hard to read. The convention that makes contours legible is hierarchy: index contours every fourth or fifth interval, drawn heavier and carrying an elevation label, with intermediate contours lighter and unlabelled. That is a property of the data — an attribute on each feature — not of the styling, because a client who opens the layer in their own software will not inherit your symbology.

Two further attributes are worth writing at generation time. The **source surface**, so a DSM contour set is never confused with a DTM one. And the **smoothing sigma**, so a later revision can be produced identically rather than approximately. Both are single fields, both are known at the moment of generation, and both are impossible to recover afterwards from the geometry alone.

Labels themselves are best left to the client's cartography. Placing them at generation time bakes in a scale assumption — a label spacing that reads well at 1:500 is unreadable at 1:2000 — and the elevation attribute is all any mapping package needs to place its own.

## Verification and output inspection

The check that matters is consistency: contours must lie on the surface they claim to describe. Sampling the DEM along each contour vertex and comparing against the contour's own elevation attribute catches a whole class of mistakes — contours generated from a different (unsmoothed, or differently-projected) DEM than the one shipped.

```python
import fiona
import numpy as np
import rasterio


def assert_contours_match_dem(gpkg: str, dem_path: str, tol_m: float = 0.02,
                              sample_every: int = 10) -> None:
    """Every contour vertex should sit at its stated elevation on the DEM."""
    worst = 0.0
    with rasterio.open(dem_path) as dem, fiona.open(gpkg) as src:
        for feat in src:
            elev = float(feat["properties"]["elev"])
            coords = feat["geometry"]["coordinates"]
            pts = [tuple(p[:2]) for p in coords[::sample_every]]
            if not pts:
                continue
            for val in dem.sample(pts, indexes=1):
                if np.isfinite(val[0]):
                    worst = max(worst, abs(float(val[0]) - elev))
    assert worst <= tol_m, (
        f"contour vertices depart from the DEM by up to {worst:.3f} m — "
        "the contours were generated from a different raster")
```

A tolerance of half a cell's worth of interpolation is generous; anything larger means the two products disagree, which a client will discover by drafting against the contours and finding the surface elsewhere.

## Troubleshooting

**Contours are dense, wandering squiggles rather than smooth lines.**
The interval is finer than the DEM's vertical noise. Either smooth more, or widen the interval to at least twice the checkpoint RMSE. Post-smoothing the *lines* instead is the wrong fix — it makes them look right while leaving them off the surface, which the verification above will catch.

**A ring of concentric contours surrounds every void.**
The smoothing treated NoData as zero elevation and pulled the surrounding cells down. Use the normalised convolution above, or mask before smoothing.

**Slope values are absurd — thousands of degrees.**
The DEM is in a geographic CRS, so horizontal units are degrees and vertical are metres. Reproject to a projected CRS; `z_factor` is a workaround that is only correct at one latitude.

**Hillshade has a grid of thin dark lines.**
Each tile was shaded independently without `-compute_edges`, leaving a NoData border. Add the flag, or shade the mosaic rather than the tiles.

**The client says the terrain "looks flat" in one direction.**
Features aligned with the light azimuth are invisible by construction. Supply a second azimuth or use `-multidirectional`; this is a property of hillshading, not a defect in the DEM.

**Contours disagree with the DSM but agree with the DTM, or vice versa.**
Two surfaces are in play and the contour set was generated from the other one. Name the source surface in the contour layer's metadata — a contour file that does not say which surface it came from is ambiguous the moment both are delivered.

Ship the smoothed DEM alongside the contours, not only the raw one. It is the surface the lines were actually drawn from, and a client who wants to reproduce or extend the contour set needs it rather than the noisier original.

## Related

- [Generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)
- [Generating smooth contours without staircase artifacts](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/deriving-contours-and-hillshade-with-gdal/generating-smooth-contours-without-staircase-artifacts/)
- [Computing slope and aspect rasters in Python](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/deriving-contours-and-hillshade-with-gdal/computing-slope-and-aspect-rasters-in-python/)
- [Exporting Cloud-Optimized GeoTIFFs with rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)
- [Fixing holes and voids in drone DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/)

← [DEM/DSM Generation & Raster Export Automation](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/)

<svg viewBox="0 0 860 380" role="img" aria-labelledby="lit-t lit-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="lit-t">Features aligned with the light azimuth disappear from a hillshade</title>
  <desc id="lit-d">Two hillshades of the same terrain containing three linear features: one running north-east, one running north-west and one running east-west. Under the conventional north-west light, the north-west-trending feature is invisible because both of its flanks receive the same illumination, while the other two are clearly modelled. Under a north-east light the invisible feature becomes visible and the north-east-trending one disappears instead. A note explains that this is inherent to directional shading and that a multi-directional hillshade or a second azimuth is the remedy.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="215" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">light from the north-west (315°)</text>
  <path d="M50,60 H380 V280 H50 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g stroke="var(--text)" stroke-width="5" opacity="0.75">
    <line x1="90" y1="240" x2="200" y2="100"/>
  </g>
  <g stroke="var(--border)" stroke-width="5" opacity="0.35">
    <line x1="230" y1="100" x2="340" y2="240"/>
  </g>
  <g stroke="var(--text)" stroke-width="5" opacity="0.75">
    <line x1="80" y1="270" x2="350" y2="270"/>
  </g>
  <text x="150" y="312" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">NW-trending feature invisible</text>
  <text x="645" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">light from the north-east (45°)</text>
  <path d="M480,60 H810 V280 H480 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g stroke="var(--border)" stroke-width="5" opacity="0.35">
    <line x1="520" y1="240" x2="630" y2="100"/>
  </g>
  <g stroke="var(--text)" stroke-width="5" opacity="0.75">
    <line x1="660" y1="100" x2="770" y2="240"/>
    <line x1="510" y1="270" x2="780" y2="270"/>
  </g>
  <text x="590" y="312" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">NE-trending feature invisible</text>
  <text x="430" y="348" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">No single azimuth shows every feature. This is geometry, not a rendering fault.</text>
  <text x="430" y="372" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Ship a multi-directional hillshade, or two azimuths, whenever linear features matter to the client.</text>
</svg>

*Figure 3 — The systematic blindness of directional shading. Worth knowing before a client reports that a road or a pipeline trench "is not in the data".*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Deriving Contours and Hillshade with GDAL",
  "description": "Derive contours, slope, aspect and hillshade from one DEM: smooth once before the branch, choose an interval the measured accuracy supports, and treat hillshade as illustration rather than measurement.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Smooth once, above the branch",
      "text": "Apply a normalised Gaussian convolution that preserves voids rather than pulling their neighbours down, record the sigma in the raster tags, and derive every product from that one smoothed grid."
    },
    {
      "@type": "HowToStep",
      "name": "Choose the contour interval from the checkpoint RMSE",
      "text": "Set the interval to between two and three times the measured vertical RMSE, so the lines describe terrain rather than noise."
    },
    {
      "@type": "HowToStep",
      "name": "Derive slope and aspect in a projected CRS",
      "text": "Reproject before differentiating, since a geographic CRS mixes degrees and metres, and pass compute-edges so no NoData border is left on each output."
    },
    {
      "@type": "HowToStep",
      "name": "Verify contours against the DEM",
      "text": "Sample the DEM at contour vertices and require each to sit at its stated elevation, which catches contours generated from a different or differently-smoothed raster."
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "Contours are dense wandering squiggles rather than smooth lines.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The interval is finer than the DEM's vertical noise. Smooth more or widen the interval to at least twice the checkpoint RMSE; smoothing the lines instead leaves them off the surface."
      }
    },
    {
      "@type": "Question",
      "name": "A ring of concentric contours surrounds every void.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The smoothing treated NoData as zero elevation and pulled the surrounding cells down. Use a normalised convolution that divides by a smoothed validity mask, or mask before smoothing."
      }
    },
    {
      "@type": "Question",
      "name": "Slope values are absurd, in the thousands of degrees.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The DEM is in a geographic CRS, so horizontal units are degrees while vertical are metres. Reproject to a projected CRS rather than compensating with a z-factor, which is only correct at one latitude."
      }
    },
    {
      "@type": "Question",
      "name": "The hillshade has a grid of thin dark lines.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Each tile was shaded independently without compute-edges, leaving a one-cell NoData border. Add the flag, or shade the mosaic rather than the tiles."
      }
    },
    {
      "@type": "Question",
      "name": "The terrain looks flat in one direction.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Features aligned with the light azimuth are invisible by construction. Supply a second azimuth or a multi-directional hillshade; this is a property of directional shading, not a defect in the DEM."
      }
    },
    {
      "@type": "Question",
      "name": "Contours agree with one surface and not the other.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The contour set was generated from the DSM while the DTM was delivered, or vice versa. Record the source surface in the contour layer's metadata so the pairing is unambiguous."
      }
    }
  ]
}
</script>
