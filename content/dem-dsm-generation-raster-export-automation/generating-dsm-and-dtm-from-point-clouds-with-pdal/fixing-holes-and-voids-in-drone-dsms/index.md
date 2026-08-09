---
title: "Fixing Holes and Voids in Drone-Derived DSMs"
description: "Diagnose and fill NoData holes in a drone DSM over water, glass, and low-texture roofs: tune PDAL writers.gdal radius, then close residual voids with rasterio fill.fillnodata or gdal_fillnodata and verify."
slug: fixing-holes-and-voids-in-drone-dsms
type: article
breadcrumb: "Fixing Holes and Voids in DSMs"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Fixing Holes and Voids in Drone-Derived DSMs

You rasterized a dense cloud into a DSM, opened it in QGIS, and found dark craters punched through the surface: a rectangular void over the retention pond, ragged holes across the glazed atrium roof, and a scatter of pinholes over freshly poured concrete. Those cells hold your NoData sentinel (`-9999`), and any downstream volume calculation, contour, or hillshade will either fail or produce garbage where they fall. This page explains why those voids form, gives one focused routine that closes them, and shows where the fix ends and a re-processing decision begins.

## Why NoData voids appear in a DSM

`writers.gdal` can only interpolate a cell from points that exist near it. A void appears wherever no point landed within the cell's search `radius`, and drone photogrammetry produces point-free zones for two distinct reasons. The first is physical: dense stereo matching needs texture, so calm water, clean glass, wet asphalt, and uniform white membrane roofs return almost no matchable features and therefore no points. No amount of rasterization can invent a surface the sensor never reconstructed. The second is sampling: where coverage is merely thin — a flight-line gap, a single missed overlap strip — points exist but are sparser than the cell grid, so cells fall between them and go empty.

The two causes want different fixes. Sampling voids close by widening the `writers.gdal` `radius` so each cell reaches a real neighbour; texture voids have no nearby point at any radius and must be filled by interpolating across the hole from its rim. Conflating them is the usual mistake: cranking `radius` to swallow a genuine texture void smears the entire raster to erase one pond. The correct order is to set `radius` for the sampling floor, then fill the physical voids as a separate raster post-process. This void handling is the most common defect coming out of [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/), and it must be resolved before the raster reaches [exporting cloud-optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/).

<svg viewBox="0 0 860 380" role="img" aria-labelledby="void-t void-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="void-t">Four causes of a DSM void, which look identical in the raster</title>
  <desc id="void-d">A DSM tile with four holes, each annotated with a different cause. The first is water, which returns no usable match and never will. The second is occlusion behind a tall building, where the ground was simply never seen from two directions. The third is a resolution void, where the grid is finer than the point spacing so the cell had no point to average. The fourth is a filter void, where the ground classifier removed real ground on a steep slope. Beside each, the correct treatment is named: mask water, re-fly or accept for occlusion, coarsen the grid for resolution, and re-tune the filter for the fourth.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M40,50 H430 V300 H40 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g fill="var(--bg)" stroke="var(--accent-red)" stroke-width="1.6">
    <ellipse cx="120" cy="110" rx="52" ry="30"/>
    <path d="M250,90 H340 V150 H250 Z"/>
    <circle cx="130" cy="230" r="26"/>
    <path d="M280,200 L360,214 L344,262 L266,246 Z"/>
  </g>
  <text x="120" y="114" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">1</text>
  <text x="295" y="124" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">2</text>
  <text x="130" y="234" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">3</text>
  <text x="312" y="234" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">4</text>
  <text x="235" y="326" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">every void is the same NoData value in the raster</text>
  <g font-size="12" fill="var(--text)">
    <text x="470" y="76" text-anchor="start" font-weight="700" fill="var(--accent-red)">1 · water</text>
    <text x="470" y="98" text-anchor="start">no texture to match, ever — mask it, do not fill it</text>
    <text x="470" y="140" text-anchor="start" font-weight="700" fill="var(--accent-red)">2 · occlusion</text>
    <text x="470" y="162" text-anchor="start">ground never seen twice — re-fly obliquely or accept</text>
    <text x="470" y="204" text-anchor="start" font-weight="700" fill="var(--accent-red)">3 · resolution</text>
    <text x="470" y="226" text-anchor="start">grid finer than the point spacing — coarsen the grid</text>
    <text x="470" y="268" text-anchor="start" font-weight="700" fill="var(--accent-red)">4 · over-filtering</text>
    <text x="470" y="290" text-anchor="start">real ground removed on a slope — re-tune, do not interpolate</text>
  </g>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Interpolating across all four treats a diagnosis as a rendering problem: three of them are fixed upstream, and one must never be filled at all.</text>
</svg>

*Figure 1 — The raster cannot tell you which void it is holding. Filling first and asking later produces a smooth surface that invents elevations over water and hides a mis-tuned ground filter.*

## Minimal reproducible solution

The routine below reads the holed DSM, builds a boolean mask of NoData cells, and fills them with `rasterio.fill.fillnodata`, which interpolates each void inward from its valid rim using an inverse-distance weighting bounded by `max_search_distance` (in pixels). Bounding the search distance is the safety valve: it lets small pinholes and thin gaps close while leaving a genuinely huge void — a whole lake — untouched, so you never hallucinate a flat plane across an area the sensor never saw.

```python
import numpy as np
import rasterio
from rasterio.fill import fillnodata

NODATA = -9999.0


def fill_dsm_voids(src_path: str, dst_path: str,
                   max_search_distance: float = 12.0,
                   smoothing_iterations: int = 0) -> float:
    """Fill small NoData voids in a DSM and return the fraction filled.

    max_search_distance is in PIXELS: a cell is only filled if a valid
    cell lies within that many pixels, so large physical voids stay NoData.
    """
    with rasterio.open(src_path) as src:
        band = src.read(1)                       # single elevation band
        profile = src.profile
        # Mask is True where data is VALID (fillnodata's convention).
        valid = band != NODATA
        before = (~valid).mean()                 # NoData fraction before fill

        filled = fillnodata(
            band,
            mask=valid.astype(np.uint8),         # 1 = keep, 0 = interpolate
            max_search_distance=max_search_distance,
            smoothing_iterations=smoothing_iterations,
        )
        after = (filled == NODATA).mean()        # residual NoData after fill

    profile.update(dtype="float32", nodata=NODATA, count=1)
    with rasterio.open(dst_path, "w", **profile) as dst:
        dst.write(filled.astype(np.float32), 1)  # preserves CRS + transform

    return before - after                        # fraction of cells recovered
```

The `mask` argument follows rasterio's convention where `1`/`True` marks cells to *keep* and `0` marks cells to *interpolate* — inverting it fills the wrong pixels and destroys your real surface, so keep the `valid = band != NODATA` line exactly as written. Leave `smoothing_iterations` at `0` for survey DSMs where you must not alter measured elevations; raise it to `1`–`2` only for visualization products where a smoother filled patch matters more than metric fidelity. If you would rather stay inside the GDAL toolchain, the command-line equivalent is `gdal_fillnodata.py -md 12 dsm.tif dsm_filled.tif`, which uses the same algorithm with `-md` as the pixel search distance.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="fil-t fil-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fil-t">What each fill method does across a void, in profile</title>
  <desc id="fil-d">A cross-section through a void in a DSM, with the true ground shown as a dashed reference. Three fill results are overlaid. Nearest-neighbour fill produces a flat plateau at the edge value with an abrupt step. Inverse-distance weighting produces a smooth bowl that sags below the true surface in the middle of a wide void. A triangulated fill spans the gap linearly between the rim points, which tracks the truth closely on a planar site and cuts corners across a curved one. The widths at which each becomes unacceptable are annotated.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <path d="M60,240 H300" fill="none" stroke="var(--border-strong)" stroke-width="2.4"/>
  <path d="M560,240 H800" fill="none" stroke="var(--border-strong)" stroke-width="2.4"/>
  <path d="M300,240 C360,196 500,196 560,240" fill="none" stroke="var(--text-soft)" stroke-width="2" stroke-dasharray="7 4"/>
  <text x="430" y="188" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text-soft)">true surface (unknown to the filler)</text>
  <path d="M300,240 H430 V240 H560" fill="none" stroke="var(--accent-gold)" stroke-width="2.4"/>
  <path d="M300,240 C360,286 500,286 560,240" fill="none" stroke="var(--accent-violet)" stroke-width="2.4"/>
  <path d="M300,240 L560,240" fill="none" stroke="var(--accent-green)" stroke-width="2.4" stroke-dasharray="3 3"/>
  <g stroke="var(--border-strong)" stroke-width="1.2" stroke-dasharray="4 4">
    <line x1="300" y1="150" x2="300" y2="300"/>
    <line x1="560" y1="150" x2="560" y2="300"/>
  </g>
  <text x="430" y="322" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">void width</text>
  <g font-size="12" fill="var(--text)">
    <line x1="80" y1="70" x2="120" y2="70" stroke="var(--accent-gold)" stroke-width="2.4"/>
    <text x="132" y="74" text-anchor="start">nearest — flat, steps at the rim; fine below ~3 cells</text>
    <line x1="80" y1="98" x2="120" y2="98" stroke="var(--accent-violet)" stroke-width="2.4"/>
    <text x="132" y="102" text-anchor="start">inverse distance — sags in wide voids, smooth at the rim</text>
    <line x1="80" y1="126" x2="120" y2="126" stroke="var(--accent-green)" stroke-width="2.4" stroke-dasharray="3 3"/>
    <text x="132" y="130" text-anchor="start">triangulated — linear span; best on planar ground, cuts curvature</text>
  </g>
  <text x="430" y="348" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">None of the three recovers information. Past a few cells wide, every one of them is fabricating terrain with a different bias.</text>
</svg>

*Figure 2 — Fill methods differ in how they are wrong, not in whether they are. Choosing one is choosing which artefact you would rather explain to whoever measures volumes from the result.*

## Edge-case matrix

| Input variant | Downstream symptom if unchecked | Expected handling |
|---------------|---------------------------------|-------------------|
| Pinholes over concrete (sparse points) | Speckled hillshade, tiny volume errors | Widen `writers.gdal` radius first, then `fillnodata` mops up residue |
| Large water body (no points at any radius) | `fillnodata` invents a sloped plane across the lake | Keep `max_search_distance` small so the void stays NoData; mask water explicitly |
| Void touches the raster edge | Fill has no rim on one side, produces a directional ramp | Buffer the extent or clip the edge void before fill |
| NoData stored as `NaN`, not `-9999` | `band != NODATA` misses every void, nothing fills | Detect with `np.isnan`; normalise to one sentinel on read |
| Multi-band raster (min/max/idw) | Only band 1 filled, others still holed | Loop bands or fill the single band you export |
| Filled value below true ground | Negative volumes in cut/fill reports | Cap the fill to the local elevation range and flag outliers |

The lake case is the one that bites: a large physical void filled with a bounded search stays honestly empty, but an unbounded fill produces a plausible-looking ramp that no one notices until a volume report is wrong. When water covers a meaningful area, digitise a mask and hold those cells at NoData deliberately rather than trusting the distance bound alone.

<svg viewBox="0 0 860 340" role="img" aria-labelledby="mask-t mask-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mask-t">Recording which cells were filled, alongside the surface</title>
  <desc id="mask-d">Two rasters written side by side by the same export. On the left, the filled elevation surface, continuous and free of NoData. On the right, a binary provenance mask at the same grid, where every filled cell is marked. Arrows show both being written from one process. A note explains that without the mask the filled cells are indistinguishable from measured ones, so any downstream volume or slope computation silently includes fabricated terrain, and that the mask costs a fraction of the elevation raster because it compresses to almost nothing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="340" fill="var(--surface)"/>
  <defs>
    <marker id="mk-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="330" y="40" width="200" height="52" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="430" y="72" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">fill step</text>
  <line x1="360" y1="96" x2="240" y2="132" stroke="currentColor" stroke-width="1.5" marker-end="url(#mk-a)"/>
  <line x1="500" y1="96" x2="620" y2="132" stroke="currentColor" stroke-width="1.5" marker-end="url(#mk-a)"/>
  <path d="M60,140 H420 V282 H60 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="240" y="170" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">dsm_filled.tif</text>
  <text x="240" y="196" text-anchor="middle" font-size="11.5" fill="var(--text)">continuous float32 surface</text>
  <text x="240" y="218" text-anchor="middle" font-size="11.5" fill="var(--text)">no NoData remaining</text>
  <text x="240" y="252" text-anchor="middle" font-size="11.5" fill="var(--accent-gold)">measured and invented cells look identical</text>
  <path d="M440,140 H800 V282 H440 Z" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="620" y="170" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">dsm_fill_mask.tif</text>
  <text x="620" y="196" text-anchor="middle" font-size="11.5" fill="var(--text)">uint8, 1 where the cell was filled</text>
  <text x="620" y="218" text-anchor="middle" font-size="11.5" fill="var(--text)">same grid, same transform</text>
  <text x="620" y="252" text-anchor="middle" font-size="11.5" fill="var(--accent-green)">compresses to a fraction of a percent</text>
  <text x="430" y="316" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Any volume, slope or change-detection result computed later can then be reported with the fraction of fabricated area it rests on.</text>
</svg>

*Figure 3 — The fill is defensible only if it is labelled. Writing the mask in the same pass costs almost nothing and is the difference between a surface with known provenance and a surface with a story.*

## Verification snippet

Confirm the fill closed the sampling voids without touching the elevation of cells that already had data — a fill that shifts valid pixels means the mask convention was inverted.

```python
import numpy as np
import rasterio

NODATA = -9999.0
with rasterio.open("dsm.tif") as a, rasterio.open("dsm_filled.tif") as b:
    orig, fill = a.read(1), b.read(1)

valid_before = orig != NODATA
# 1. Valid cells must be untouched by the fill.
assert np.allclose(orig[valid_before], fill[valid_before]), "fill altered real data"
# 2. NoData fraction must drop.
before = (~valid_before).mean()
after = (fill == NODATA).mean()
assert after < before, "fill recovered no cells — check the mask convention"
print(f"NoData {before:.2%} -> {after:.2%}, recovered {before - after:.2%}")
```

If assertion 1 fails, `mask` was inverted; if assertion 2 fails with no change, either there were no voids within `max_search_distance` or the sentinel did not match the stored NoData value.

Finally, report the filled fraction with the deliverable. A DSM that is 2% interpolated and one that is 25% interpolated are different products, and only the metadata distinguishes them once the surface is continuous.

## When to escalate

Filling is cosmetic repair of a sampling problem; it cannot recover a surface the reconstruction never built. Return to [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/) and reprocess when:

- **Voids cover a large, structured region** (a whole flight strip), which points to a coverage or overlap failure upstream, not a rasterization gap — re-fly or re-match rather than fill.
- **The holes trace real texture-poor surfaces you must measure** (water level, glass roof height); no interpolation is metrically valid there, so capture control on those surfaces or accept NoData.
- **Widening `radius` alone would close the voids**, in which case fix it at the source in `writers.gdal` and re-rasterize, because a correctly sampled grid is always better than a filled one.

## Related

- [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)
- [Removing Vegetation from DTM Ground Surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/)
- [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)

← [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Holes and Voids in Drone-Derived DSMs",
  "description": "Diagnose and close NoData voids in a drone DSM by tuning the PDAL writers.gdal radius for sampling gaps and filling residual physical voids with rasterio fill.fillnodata under a bounded search distance.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Separate sampling voids from texture voids",
      "text": "Determine whether a void is a sampling gap that widening writers.gdal radius will close or a physical texture void over water or glass that must be filled inward from its rim."
    },
    {
      "@type": "HowToStep",
      "name": "Fill residual voids with a bounded search",
      "text": "Read the DSM, build a valid-cell mask, and call rasterio fill.fillnodata with a small max_search_distance so small holes close while large physical voids stay NoData."
    },
    {
      "@type": "HowToStep",
      "name": "Verify the fill preserved real data",
      "text": "Assert that valid cells are unchanged by the fill and that the NoData fraction dropped, catching an inverted mask or a mismatched sentinel."
    }
  ]
}
</script>
