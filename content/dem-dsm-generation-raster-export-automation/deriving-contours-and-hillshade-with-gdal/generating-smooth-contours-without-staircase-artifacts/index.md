---
title: "Generating Smooth Contours Without Staircase Artifacts"
description: "Contours that follow the pixel grid in right-angled steps are not a drawing problem. They come from a DEM quantised in elevation, and smoothing the lines afterwards moves them off the surface."
slug: generating-smooth-contours-without-staircase-artifacts
type: howto
breadcrumb: "Smooth Contours"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Generating Smooth Contours Without Staircase Artifacts

The contour set comes back looking like a pixel-art staircase: long runs along cell edges joined by right-angle turns, every line following the raster grid rather than the terrain. It is unmistakably wrong and the instinct — run a line-smoothing filter over the geometry — makes the drawing look correct while moving the contours off the surface they claim to describe.

The staircase is a symptom of the DEM, not of the contour generator. This page identifies which of the three causes produced it and fixes each at the source.

## Three ways a DEM produces stepped contours

**Elevation quantisation.** The DEM is stored as an integer type, or as a float that was rounded, so elevations take discrete values. A contour at 118.0 m then follows the boundary between cells valued 118 and 119, which is a cell edge — so the line is literally a staircase because the surface is.

**Nearest-neighbour resampling.** A DEM reprojected or resampled with nearest-neighbour carries each output cell the value of one input cell. Every cell in a block of four then shares a value, and the contour traces the block boundary.

**A grid coarser than the contour interval implies.** With a 50 cm interval on a 1 m grid over gentle terrain, consecutive cells often differ by less than the interval, so a contour crosses whole runs of identical cells and follows their edges.

All three produce the same appearance and have the same cure: the surface must vary smoothly at the scale the contour interval samples.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="stair-t stair-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="stair-t">A quantised surface and the contour it produces</title>
  <desc id="stair-d">Two elevation profiles across the same slope with the contour each produces. In the first, elevations are quantised to whole metres, so the profile is a staircase of flat treads and the contour at a given level runs along a cell edge for the whole width of a tread before stepping. In the second, elevations vary continuously, so the profile is a smooth ramp and the contour crosses each cell at an interpolated position, producing a smooth line. A note states that the contour generator interpolates within cells in both cases, and that it is the surface rather than the interpolation that differs.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">quantised elevations</text>
  <polyline points="50,240 110,240 110,212 170,212 170,184 230,184 230,156 290,156 290,128 350,128" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <line x1="50" y1="198" x2="350" y2="198" stroke="var(--primary)" stroke-width="1.6" stroke-dasharray="6 4"/>
  <text x="200" y="190" text-anchor="middle" font-size="11" fill="var(--primary-700)">contour level</text>
  <path d="M50,290 H170 V318 H290 V290" fill="none" stroke="var(--accent-red)" stroke-width="3"/>
  <text x="215" y="348" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">the contour follows cell edges</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">continuous elevations</text>
  <polyline points="490,240 550,224 610,204 670,180 730,154 790,128" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <line x1="490" y1="198" x2="790" y2="198" stroke="var(--primary)" stroke-width="1.6" stroke-dasharray="6 4"/>
  <text x="640" y="190" text-anchor="middle" font-size="11" fill="var(--primary-700)">contour level</text>
  <path d="M490,300 C560,296 620,306 700,298 C740,294 770,300 790,296" fill="none" stroke="var(--accent-green)" stroke-width="3"/>
  <text x="645" y="348" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">the contour crosses cells at interpolated points</text>
  <text x="430" y="376" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The generator interpolates within cells in both cases; only the surface differs.</text>
</svg>

*Figure 1 — The staircase is in the data. A contour generator can only interpolate between the values it is given, and between two identical values there is nothing to interpolate.*

## Minimal reproducible solution

Diagnose first, because the three causes have different fixes and one of them is not a smoothing problem at all.

```python
import numpy as np
import rasterio


def diagnose_quantisation(dem_path: str) -> str:
    """Name the cause from the DEM's values, not from the contour geometry."""
    with rasterio.open(dem_path) as ds:
        band = ds.read(1, masked=True)
        dtype = ds.dtypes[0]
        cell = abs(ds.transform.a)

    vals = band.compressed()
    if vals.size < 1000:
        return "too little valid data to diagnose"

    if dtype.startswith(("int", "uint")):
        return f"integer dtype {dtype} — elevations are quantised to 1 unit"

    # Distinct values relative to sample size: heavy repetition means either
    # rounding or nearest-neighbour resampling.
    sample = vals[:: max(1, vals.size // 200_000)]
    distinct_ratio = np.unique(sample).size / sample.size
    if distinct_ratio < 0.02:
        return (f"only {distinct_ratio:.1%} distinct values — rounded elevations "
                "or nearest-neighbour resampling")

    # Local relief per cell against the contour interval matters too.
    gy, gx = np.gradient(band.filled(np.nan))
    step = float(np.nanmedian(np.hypot(gx, gy)))
    return f"continuous; median elevation change per cell is {step:.3f} m at {cell:.2f} m cells"
```

The distinct-value ratio is the diagnostic that separates rounding from nearest-neighbour resampling in practice. A genuinely continuous float DEM has almost as many distinct values as cells; anything below a couple of percent means values are being repeated at scale, and repeated values are what a staircase is made of.

The fix is at the surface, in this order.

```python
import numpy as np
import rasterio
from scipy.ndimage import gaussian_filter


def prepare_for_contours(src_path: str, dst_path: str,
                         sigma_cells: float = 1.0) -> None:
    """Write a float32 DEM, smoothed enough that the interval is resolvable.

    Casting to float32 removes integer quantisation; the smoothing then
    removes the residual terracing that rounding left behind.
    """
    with rasterio.open(src_path) as src:
        band = src.read(1, masked=True)
        profile = src.profile

    arr = band.filled(np.nan).astype(np.float32)
    valid = np.isfinite(arr)

    num = gaussian_filter(np.where(valid, arr, 0.0), sigma_cells)
    den = gaussian_filter(valid.astype(np.float32), sigma_cells)
    out = np.where(den > 1e-6, num / np.maximum(den, 1e-6), np.nan)
    out[~valid] = np.nan

    profile.update(dtype="float32", nodata=np.nan, compress="deflate", predictor=3)
    with rasterio.open(dst_path, "w", **profile) as dst:
        dst.write(out, 1)
        dst.update_tags(CONTOUR_PREP_SIGMA_CELLS=str(sigma_cells))
```

Recording the sigma in the tags is what makes a later revision reproducible, and it is the same value the [contour and hillshade workflow](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/deriving-contours-and-hillshade-with-gdal/) uses for every other derived product — so the contours and the slope raster describe one surface.

## Edge-case matrix

| Cause | Diagnostic | Fix |
| --- | --- | --- |
| Integer DEM | dtype is int or uint | Cast to float32, then smooth |
| Rounded floats | very few distinct values | Smooth; the information is gone |
| Nearest-neighbour resampling | values repeat in blocks | Resample again from the source, bilinear |
| Interval finer than the relief | continuous, small per-cell change | Widen the interval |
| Interval finer than the accuracy | continuous | Widen; see the interval rule |
| Smoothing applied to the lines | geometry departs from the DEM | Undo; smooth the surface instead |
| Voids filled with a constant | flat plateaus, ringed by contours | Fill properly, or contour unfilled |
| Contours from a hillshade | nonsense | Contour the DEM, not a rendering |

The nearest-neighbour row is the one worth going back for. If the DEM was resampled that way, smoothing recovers a plausible surface and not the original one — the information was discarded at the resample. Going back to the source raster and resampling bilinearly costs one command and produces a genuinely better DEM.

## Verify the fix worked

Two things must hold: the lines must be smooth, and they must still lie on the surface.

```python
import numpy as np
import fiona
import rasterio


def contour_turn_angles(gpkg: str, layer: str | None = None) -> np.ndarray:
    """Interior angles at contour vertices, in degrees."""
    angles = []
    with fiona.open(gpkg, layer=layer) as src:
        for feat in src:
            pts = np.asarray(feat["geometry"]["coordinates"], dtype=float)[:, :2]
            if len(pts) < 3:
                continue
            v1, v2 = pts[1:-1] - pts[:-2], pts[2:] - pts[1:-1]
            cos = np.einsum("ij,ij->i", v1, v2) / (
                np.linalg.norm(v1, axis=1) * np.linalg.norm(v2, axis=1) + 1e-12)
            angles.append(np.degrees(np.arccos(np.clip(cos, -1, 1))))
    return np.concatenate(angles) if angles else np.array([])


def assert_smooth_and_on_surface(gpkg: str, dem_path: str,
                                 max_right_angle_frac: float = 0.02,
                                 tol_m: float = 0.02) -> None:
    """Smooth lines that still sit at their stated elevation."""
    ang = contour_turn_angles(gpkg)
    right = float(np.mean(np.abs(ang - 90.0) < 5.0))
    assert right <= max_right_angle_frac, (
        f"{right:.1%} of vertices turn through ~90° — the staircase remains")

    worst = 0.0
    with rasterio.open(dem_path) as dem, fiona.open(gpkg) as src:
        for feat in src:
            elev = float(feat["properties"]["elev"])
            pts = [tuple(p[:2]) for p in feat["geometry"]["coordinates"][::10]]
            for v in dem.sample(pts, indexes=1):
                if np.isfinite(v[0]):
                    worst = max(worst, abs(float(v[0]) - elev))
    assert worst <= tol_m, (
        f"contours depart from the DEM by up to {worst:.3f} m — the geometry "
        "was smoothed rather than the surface")
```

Running both assertions together is the point. Line smoothing passes the first and fails the second; leaving the DEM quantised passes the second and fails the first. Only fixing the surface passes both.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="two-t two-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="two-t">Three approaches against the two tests</title>
  <desc id="two-d">A comparison table of three approaches against two acceptance tests. Leaving the quantised DEM alone fails the smoothness test and passes the on-surface test. Smoothing the contour geometry after generation passes the smoothness test and fails the on-surface test, because the lines have been moved away from the elevations they claim. Smoothing the DEM before generating passes both. A note observes that each single test can be satisfied by an approach that is wrong, which is why both are needed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g font-size="12.5" font-weight="700" fill="var(--primary-700)">
    <text x="520" y="76" text-anchor="middle">smooth geometry?</text>
    <text x="720" y="76" text-anchor="middle">on the surface?</text>
  </g>
  <line x1="40" y1="92" x2="820" y2="92" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g font-size="12.5" font-weight="650" fill="var(--text)">
    <text x="380" y="146" text-anchor="end">leave the DEM quantised</text>
    <text x="380" y="216" text-anchor="end">smooth the contour lines</text>
    <text x="380" y="286" text-anchor="end">smooth the DEM first</text>
  </g>
  <g font-size="13" font-weight="700" text-anchor="middle">
    <text x="520" y="146" fill="var(--accent-red)">fails</text><text x="720" y="146" fill="var(--accent-green)">passes</text>
    <text x="520" y="216" fill="var(--accent-green)">passes</text><text x="720" y="216" fill="var(--accent-red)">fails</text>
    <text x="520" y="286" fill="var(--accent-green)">passes</text><text x="720" y="286" fill="var(--accent-green)">passes</text>
  </g>
  <g stroke="var(--border)" stroke-width="1">
    <line x1="40" y1="176" x2="820" y2="176"/><line x1="40" y1="246" x2="820" y2="246"/>
  </g>
  <rect x="36" y="256" width="788" height="42" rx="6" fill="var(--accent-green)" opacity="0.1"/>
  <text x="430" y="348" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Each test alone can be satisfied by an approach that is wrong.</text>
</svg>

*Figure 2 — Why both assertions are needed. The tempting fix passes exactly the test that was being looked at, which is what makes it tempting.*

## When to escalate

- **The DEM is float, has plenty of distinct values, and contours still step.** The interval is finer than the terrain's relief per cell, so consecutive cells straddle several intervals in some places and none in others. Widen the interval rather than smoothing further; smoothing at that point starts erasing real features.
- **Smoothing enough to fix the steps erases a kerb or a bund.** The interval is too fine for the data. This is the accuracy question rather than a rendering one, and it is resolved by the two-to-three-times-RMSE rule in the [contour workflow](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/deriving-contours-and-hillshade-with-gdal/).
- **Contours are smooth in the open and stepped over one region.** That region was filled or resampled differently — usually a void patched with a constant. Check the fill mask before touching the smoothing, since the plateau is data, not quantisation.

Finally, resist the temptation to fix this at the drawing stage even when it is quicker. A contour set that has been geometrically smoothed carries no record of the fact, so the next person to sample the DEM along those lines — for a profile, a volume, or a cross-section — gets values that disagree with the contour labels and has no way to know why. Smoothing the surface leaves the two products consistent by construction, and the sigma recorded in the raster tags says exactly what was done.

## Related

- [Deriving contours and hillshade with GDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/deriving-contours-and-hillshade-with-gdal/)
- [Computing slope and aspect rasters in Python](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/deriving-contours-and-hillshade-with-gdal/computing-slope-and-aspect-rasters-in-python/)
- [Fixing holes and voids in drone DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/)

← [Deriving Contours and Hillshade with GDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/deriving-contours-and-hillshade-with-gdal/)

<svg viewBox="0 0 860 360" role="img" aria-labelledby="sig-t sig-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sig-t">Choosing the smoothing sigma against what it erases</title>
  <desc id="sig-d">A chart of two quantities against the Gaussian smoothing sigma in cells. The fraction of contour vertices turning through approximately ninety degrees falls steeply as sigma rises, reaching near zero by about one cell. The smallest terrain feature that survives grows steadily with sigma, passing a typical kerb height at about one and a half cells and a bund at about three. A shaded band between one and one and a half cells is marked as the working range where the staircase is gone and real features are retained.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <path d="M250,50 H370 V270 H250 Z" fill="var(--accent-green)" opacity="0.14"/>
  <text x="310" y="42" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">working range</text>
  <line x1="90" y1="50" x2="90" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="270" x2="800" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="292" text-anchor="middle">0</text>
    <text x="250" y="292" text-anchor="middle">1.0</text>
    <text x="370" y="292" text-anchor="middle">1.5</text>
    <text x="530" y="292" text-anchor="middle">2.5</text>
    <text x="740" y="292" text-anchor="middle">4.0</text>
  </g>
  <text x="445" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">Gaussian sigma, in cells</text>
  <polyline points="90,68 150,120 210,192 250,242 310,262 370,266 530,269 740,270" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="180" y="106" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">right-angle vertices</text>
  <polyline points="90,266 150,258 210,246 250,232 310,210 370,186 530,132 740,64" fill="none" stroke="var(--primary)" stroke-width="2.8" stroke-dasharray="7 4"/>
  <text x="620" y="112" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">smallest surviving feature</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Below the band the staircase remains; above it a kerb has been smoothed away and the DEM no longer shows it.</text>
</svg>

*Figure 3 — The sigma is a survey decision. One cell removes the artefact; three removes features the client is paying to see, and nothing in the contour geometry distinguishes the two.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Generating Smooth Contours Without Staircase Artifacts",
  "description": "Trace stepped contours to elevation quantisation, nearest-neighbour resampling or an over-fine interval, fix the surface rather than the geometry, and verify smoothness and fidelity together.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Diagnose from the DEM's values",
      "text": "Check the data type and the ratio of distinct values to samples: an integer type or heavy value repetition identifies quantisation or nearest-neighbour resampling as the cause."
    },
    {
      "@type": "HowToStep",
      "name": "Fix the surface",
      "text": "Cast to float, apply a void-preserving Gaussian smoothing sized in cells, and record the sigma in the raster tags so every derived product shares one surface."
    },
    {
      "@type": "HowToStep",
      "name": "Verify smoothness and fidelity together",
      "text": "Require both that few contour vertices turn through right angles and that sampling the DEM at contour vertices returns their stated elevation, since each test alone is satisfied by a wrong approach."
    }
  ]
}
</script>
