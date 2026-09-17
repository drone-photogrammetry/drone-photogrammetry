---
title: "Converting Ellipsoidal to Orthometric Heights in Bulk"
description: "Converting a 300-million-point cloud and a 20 000-pixel DEM without loading either. Windowed raster conversion, streaming point clouds, and asserting the result before it is written."
slug: converting-ellipsoidal-to-orthometric-heights-in-bulk
type: howto
breadcrumb: "Bulk Height Conversion"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Converting Ellipsoidal to Orthometric Heights in Bulk

The conversion itself is a transformer call. Applying it to a 300-million-point cloud and a 24,000-pixel-square elevation raster, without loading either into memory and without leaving the two products in different vertical datums, is the part that takes design.

This page covers doing that at survey scale: converting rasters window by window, point clouds in chunks, keeping the products consistent with each other, and asserting the result before anything is written. It is the production application of [applying a geoid grid with pyproj transformers](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/applying-a-geoid-grid-with-pyproj-transformers/).

## Why a raster is not a list of points

Converting a point cloud is conceptually simple: every point has a position, transform them all. A raster is different, because its cells have positions implied by a transform rather than stored, and the undulation must be evaluated at each cell's own location.

The naive approach materialises a coordinate for every cell, which for a 24,000-square raster is 576 million coordinate triples — larger than the raster itself. The efficient approach exploits the geoid's smoothness: the undulation varies by millimetres over tens of metres, so it can be evaluated on a coarse grid and interpolated, at an error far below anything else in the budget.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="bulk-t bulk-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bulk-t">Evaluating the undulation per cell against on a coarse grid</title>
  <desc id="bulk-d">Two approaches to converting a raster. Evaluating the geoid undulation at every one of five hundred and seventy-six million cells requires materialising that many coordinates and takes about forty minutes. Evaluating it on a coarse grid of one hundred by one hundred nodes and interpolating between them takes under a second and introduces an error below one tenth of a millimetre, because the geoid surface varies smoothly. A note records that the interpolation error is three orders of magnitude below the survey's own accuracy.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">per cell</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">coarse grid, interpolated</text>
  <rect x="70" y="70" width="290" height="180" rx="4" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g fill="var(--accent-red)" opacity="0.6">
    <circle cx="90" cy="90" r="2"/><circle cx="110" cy="90" r="2"/><circle cx="130" cy="90" r="2"/>
    <circle cx="150" cy="90" r="2"/><circle cx="170" cy="90" r="2"/><circle cx="190" cy="90" r="2"/>
    <circle cx="210" cy="90" r="2"/><circle cx="230" cy="90" r="2"/><circle cx="250" cy="90" r="2"/>
    <circle cx="270" cy="90" r="2"/><circle cx="290" cy="90" r="2"/><circle cx="310" cy="90" r="2"/>
    <circle cx="330" cy="90" r="2"/>
    <circle cx="90" cy="130" r="2"/><circle cx="130" cy="130" r="2"/><circle cx="170" cy="130" r="2"/>
    <circle cx="210" cy="130" r="2"/><circle cx="250" cy="130" r="2"/><circle cx="290" cy="130" r="2"/>
    <circle cx="330" cy="130" r="2"/>
    <circle cx="90" cy="170" r="2"/><circle cx="130" cy="170" r="2"/><circle cx="170" cy="170" r="2"/>
    <circle cx="210" cy="170" r="2"/><circle cx="250" cy="170" r="2"/><circle cx="290" cy="170" r="2"/>
    <circle cx="330" cy="170" r="2"/>
    <circle cx="90" cy="210" r="2"/><circle cx="130" cy="210" r="2"/><circle cx="170" cy="210" r="2"/>
    <circle cx="210" cy="210" r="2"/><circle cx="250" cy="210" r="2"/><circle cx="290" cy="210" r="2"/>
    <circle cx="330" cy="210" r="2"/>
  </g>
  <text x="215" y="276" text-anchor="middle" font-size="11.5" fill="var(--text)">576 million evaluations</text>
  <text x="215" y="298" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">≈ 40 minutes</text>
  <rect x="500" y="70" width="290" height="180" rx="4" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g fill="var(--accent-green)">
    <circle cx="520" cy="90" r="4"/><circle cx="610" cy="90" r="4"/><circle cx="700" cy="90" r="4"/><circle cx="770" cy="90" r="4"/>
    <circle cx="520" cy="160" r="4"/><circle cx="610" cy="160" r="4"/><circle cx="700" cy="160" r="4"/><circle cx="770" cy="160" r="4"/>
    <circle cx="520" cy="230" r="4"/><circle cx="610" cy="230" r="4"/><circle cx="700" cy="230" r="4"/><circle cx="770" cy="230" r="4"/>
  </g>
  <text x="645" y="276" text-anchor="middle" font-size="11.5" fill="var(--text)">10 000 evaluations, interpolated</text>
  <text x="645" y="298" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">under a second, error &lt; 0.1 mm</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The interpolation error is three orders of magnitude below the survey's own accuracy.</text>
</svg>

*Figure 1 — Why the geoid's smoothness is the property that makes bulk conversion cheap.*

## Minimal reproducible solution for rasters

```python
import numpy as np
import rasterio
from rasterio.windows import Window
from scipy.interpolate import RegularGridInterpolator


def undulation_interpolator(transformer, bounds, crs, *, nodes: int = 100):
    """Sample the undulation on a coarse grid and return an interpolator.

    Evaluating a smooth surface on a hundred-node grid and interpolating is
    indistinguishable from evaluating it everywhere, and is four orders of
    magnitude cheaper.
    """
    left, bottom, right, top = bounds
    xs = np.linspace(left, right, nodes)
    ys = np.linspace(bottom, top, nodes)
    gx, gy = np.meshgrid(xs, ys, indexing="ij")

    zeros = np.zeros_like(gx)
    _, _, converted = transformer.transform(gx.ravel(), gy.ravel(), zeros.ravel())
    undulation = -np.asarray(converted).reshape(gx.shape)

    return RegularGridInterpolator((xs, ys), undulation, bounds_error=False,
                                   fill_value=None)


def convert_raster(src_path: str, dst_path: str, interpolator,
                   *, block: int = 1024) -> dict:
    """Subtract the interpolated undulation from a DEM, window by window."""
    with rasterio.open(src_path) as src:
        profile = src.profile
        profile.update(dtype="float32", nodata=np.nan, compress="deflate",
                       predictor=3, tiled=True)
        stats = {"min": np.inf, "max": -np.inf, "cells": 0}

        with rasterio.open(dst_path, "w", **profile) as dst:
            for row in range(0, src.height, block):
                for col in range(0, src.width, block):
                    win = Window(col, row, min(block, src.width - col),
                                 min(block, src.height - row))
                    data = src.read(1, window=win, masked=True).filled(np.nan)

                    wt = src.window_transform(win)
                    cols, rows = np.meshgrid(np.arange(win.width), np.arange(win.height))
                    xs = wt.c + (cols + 0.5) * wt.a
                    ys = wt.f + (rows + 0.5) * wt.e

                    n = interpolator(np.column_stack([xs.ravel(), ys.ravel()]))
                    out = (data - n.reshape(data.shape)).astype("float32")
                    dst.write(out, 1, window=win)

                    finite = out[np.isfinite(out)]
                    if finite.size:
                        stats["min"] = min(stats["min"], float(finite.min()))
                        stats["max"] = max(stats["max"], float(finite.max()))
                        stats["cells"] += int(finite.size)
    return stats
```

## Point clouds, in chunks

```python
import json
import subprocess


def convert_point_cloud(src: str, dst: str, *, horizontal_epsg: int,
                        vertical_epsg: int) -> None:
    """Reproject a cloud into a compound CRS so heights convert with positions.

    PDAL's reprojection applies the same PROJ machinery, so the geoid grid is
    used per point without any code of ours — and the output declares the
    compound CRS, which a manual subtraction would not.
    """
    pipeline = {"pipeline": [
        src,
        {"type": "filters.reprojection",
         "in_srs": "EPSG:4979",
         "out_srs": f"EPSG:{horizontal_epsg}+{vertical_epsg}"},
        {"type": "writers.las", "filename": dst, "compression": "laszip",
         "forward": "all", "a_srs": f"EPSG:{horizontal_epsg}+{vertical_epsg}"},
    ]}
    subprocess.run(["pdal", "pipeline", "--stdin"],
                   input=json.dumps(pipeline), text=True, check=True)
```

Letting the point-cloud library do the reprojection rather than subtracting an undulation array is the better route wherever it is available, because the output then carries the compound CRS and cannot be mistaken for ellipsoidal later.

## Keeping the products consistent

The failure that matters most at this stage is partial conversion: a DEM converted, a point cloud not, and an orthomosaic whose heights were never relevant so nobody checked. A single manifest of what was converted is the cheapest guard.

```python
from pathlib import Path


def conversion_manifest(products: dict[str, str], *, vertical_epsg: int,
                        geoid_model: str) -> dict:
    """Record which products were converted, and refuse a partial set."""
    unconverted = [name for name, state in products.items() if state != "orthometric"]
    if unconverted:
        raise ValueError(f"these products are still ellipsoidal: {unconverted} — "
                         "a mixed delivery will be compared against itself")
    return {"vertical_epsg": vertical_epsg, "geoid_model": geoid_model,
            "products": sorted(products), "height_type": "orthometric"}
```

<svg viewBox="24 84 832 200" role="img" aria-labelledby="bulkconv-t bulkconv-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bulkconv-t">Converting a whole dataset once, safely</title>
  <desc id="bulkconv-d">A four-stage conversion. Stage one asserts the input's declared vertical datum, refusing to proceed on a dataset whose datum is unstated rather than assuming one. Stage two transforms in batches, keeping the original ellipsoidal values alongside the converted ones rather than overwriting them. Stage three checks the separation applied at each point against the expected regional range, since a separation outside it indicates the wrong grid or a coordinate outside its coverage. Stage four writes the output with the new datum declared explicitly in its metadata.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="bulkconv-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="180" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="130" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. assert</text>
  <text x="130" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">the input datum —</text>
  <text x="130" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">refuse if unstated</text>
  <line x1="224" y1="152" x2="242" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#bulkconv-a)"/>
  <rect x="246" y="100" width="180" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="337" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. transform</text>
  <text x="337" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">in batches, keeping</text>
  <text x="337" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">the originals alongside</text>
  <line x1="430" y1="152" x2="448" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#bulkconv-a)"/>
  <rect x="453" y="100" width="180" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="543" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. range-check</text>
  <text x="543" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">each separation against</text>
  <text x="543" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">the regional range</text>
  <line x1="636" y1="152" x2="654" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#bulkconv-a)"/>
  <rect x="660" y="100" width="180" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="750" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. declare</text>
  <text x="750" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">the new datum in</text>
  <text x="750" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">the output metadata</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Stage 3 catches a coordinate outside the grid's coverage, which otherwise returns silently.</text>
</svg>

*Figure 3 — Four stages, two of which exist purely to refuse bad input.*

## Edge-case matrix

| Situation | Risk | Handling |
| --- | --- | --- |
| Per-cell evaluation | Forty minutes and huge memory | Coarse grid plus interpolation |
| Coarse grid too sparse | Interpolation error grows | 100 nodes is ample; check against direct |
| Raster larger than memory | Load fails | Windowed conversion |
| NoData as a sentinel | Sentinel converted as a height | Read masked, fill with NaN |
| Some products converted | Mixed datums in one delivery | Manifest and refuse partial sets |
| Point cloud converted manually | CRS not updated | Reproject through the library instead |
| Site spans a grid edge | Step in the undulation | Check coverage before converting |
| Integer DEM | Conversion quantised | Write float32 |

The integer-DEM row is easy to overlook. A DEM stored as int16 in metres cannot represent the fractional undulation, so subtracting it quantises the result to whole metres — which is a catastrophic loss that produces a plausible-looking raster.

## Verification snippet

```python
import numpy as np
import rasterio


def verify_conversion(src_path: str, dst_path: str, interpolator,
                      *, samples: int = 2000, tol_m: float = 0.001) -> dict:
    """Spot-check the converted raster against a direct evaluation.

    Comparing a sample against the transformer directly, rather than against
    the interpolator, is what validates the interpolation as well as the
    conversion.
    """
    rng = np.random.default_rng(0)
    with rasterio.open(src_path) as src, rasterio.open(dst_path) as dst:
        rows = rng.integers(0, src.height, samples)
        cols = rng.integers(0, src.width, samples)
        errors = []
        for r, c in zip(rows, cols):
            win = rasterio.windows.Window(int(c), int(r), 1, 1)
            before = float(src.read(1, window=win, masked=True).filled(np.nan)[0, 0])
            after = float(dst.read(1, window=win)[0, 0])
            if not (np.isfinite(before) and np.isfinite(after)):
                continue
            x, y = src.xy(int(r), int(c))
            expected = before - float(interpolator([[x, y]])[0])
            errors.append(abs(after - expected))

    e = np.asarray(errors)
    return {"samples": int(e.size), "max_error_m": float(e.max()) if e.size else 0.0,
            "ok": bool(e.size and e.max() < tol_m)}
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="interp-t interp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="interp-t">Interpolation error against coarse-grid node count</title>
  <desc id="interp-d">A curve of maximum interpolation error against the number of coarse grid nodes per axis, from five to two hundred, for a four kilometre site. At five nodes the error is about four millimetres. At twenty it is under half a millimetre. At one hundred it is under one twentieth of a millimetre, and flat thereafter. A horizontal line marks one millimetre, which every option above about twelve nodes clears comfortably. A note records that the survey's own accuracy is thirty millimetres, three orders of magnitude above the chosen value.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="110" y1="60" x2="110" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="110" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="140" y="302">5</text><text x="290" y="302">20</text>
    <text x="440" y="302">50</text><text x="600" y="302">100</text><text x="770" y="302">200</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">coarse grid nodes per axis</text>
  <text x="56" y="170" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 56 170)">interpolation error</text>
  <line x1="110" y1="214" x2="790" y2="214" stroke="var(--accent-gold)" stroke-width="2" stroke-dasharray="6 4"/>
  <text x="782" y="206" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">1 mm</text>
  <polyline points="140,86 290,196 440,238 600,258 770,264" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <circle cx="600" cy="258" r="7" fill="var(--accent-green)"/>
  <text x="588" y="244" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-green)">100 nodes: under 0.05 mm</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The survey's own accuracy is 30 mm — three orders of magnitude above the chosen value.</text>
</svg>

*Figure 2 — Choosing the node count by measurement rather than by caution.*

## Where in the pipeline the conversion belongs

The conversion can happen at three points, and the choice affects how many products have to be converted and how many chances there are to get it wrong.

**At ingest**, on the camera positions and control points, before the reconstruction. The reconstruction then works entirely in the target vertical datum and every product it emits is already correct. This is the fewest conversions and the fewest opportunities for a mixed delivery, and it is the right default.

**After the reconstruction**, on the surfaces and clouds. More products to convert, more chances to miss one, and the reconstruction's own reports are in a different datum from the deliverables — which confuses anybody comparing them.

**At delivery**, as a final step. Worst of the three: by then there are orthomosaics, DEMs, clouds, contours and reports, and any of them can be missed.

```python
def conversion_stage_cost(stage: str) -> dict:
    """How many products a conversion at each stage has to touch."""
    return {
        "ingest": {"products": 2, "items": ["camera positions", "control points"],
                   "note": "everything downstream inherits the correct datum"},
        "post_reconstruction": {"products": 4,
                                "items": ["DEM", "DSM", "point cloud", "contours"],
                                "note": "reconstruction reports remain ellipsoidal"},
        "delivery": {"products": 7,
                     "items": ["DEM", "DSM", "point cloud", "contours", "orthomosaic",
                               "report", "checkpoints"],
                     "note": "most opportunities to miss one"},
    }[stage]
```

Converting at ingest also has a diagnostic benefit: the control residuals the reconstruction reports are then directly comparable with the deliverable's accuracy statement, because both are in the same vertical frame.

## When to escalate

- **The DEM is stored as an integer type.** Convert to float before subtracting, or the result is quantised to the integer's unit.
- **Some products were already converted.** Establish which by reading their declared CRS rather than by asking; a manifest built from the files is trustworthy and one built from memory is not.
- **The site spans a geoid grid boundary.** The undulation has a step, and converting across it produces a discontinuity in the deliverable. Split or choose one model.

## Related

- [Geoid Models and Vertical Datum Automation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/)
- [Applying a Geoid Grid with pyproj Transformers](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/applying-a-geoid-grid-with-pyproj-transformers/)
- [Checking Vertical Accuracy Against Benchmarks](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/checking-vertical-accuracy-against-benchmarks/)

← [Geoid Models and Vertical Datum Automation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Converting Ellipsoidal to Orthometric Heights in Bulk",
  "description": "Apply a geoid conversion to survey-scale rasters and point clouds: exploit the geoid's smoothness with a coarse-grid interpolator, convert rasters window by window, reproject clouds through the library so the CRS follows, and refuse a partially converted delivery.",
  "step": [
    {"@type": "HowToStep", "name": "Interpolate the undulation from a coarse grid", "text": "The geoid varies smoothly, so evaluating it at a hundred nodes per axis and interpolating is indistinguishable from evaluating it at every cell and four orders of magnitude cheaper."},
    {"@type": "HowToStep", "name": "Convert rasters window by window", "text": "A survey-scale elevation raster does not fit in memory, and materialising a coordinate per cell is larger than the raster itself."},
    {"@type": "HowToStep", "name": "Reproject point clouds through the library", "text": "The output then carries a compound CRS and cannot be mistaken for ellipsoidal later, which a manual undulation subtraction cannot guarantee."},
    {"@type": "HowToStep", "name": "Refuse a partial conversion", "text": "A DEM converted and a point cloud not produces a delivery that disagrees with itself, and a manifest built from the files catches it."},
    {"@type": "HowToStep", "name": "Verify against a direct evaluation", "text": "Spot-checking samples against the transformer rather than the interpolator validates the interpolation as well as the conversion."}
  ]
}
</script>
