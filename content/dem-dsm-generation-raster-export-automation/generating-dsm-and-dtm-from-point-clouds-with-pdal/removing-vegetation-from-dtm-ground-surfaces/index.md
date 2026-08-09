---
title: "Removing Vegetation from DTM Ground Surfaces"
description: "Eliminate tree and shrub artefacts left in a PDAL bare-earth DTM: match filters.smrf slope, window, scalar, and threshold to your terrain and add a height-above-ground filter, then verify against ground truth."
slug: removing-vegetation-from-dtm-ground-surfaces
type: article
breadcrumb: "Removing Vegetation from a DTM"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Removing Vegetation from DTM Ground Surfaces

Your bare-earth DTM should be smooth, but a hillshade of it shows the opposite: a stippled carpet of bumps where the tree line runs, raised welts along hedgerows, and soft mounds over dense shrubs. `filters.smrf` classified those canopy and understorey returns as ground, so they rasterized into the DTM as false terrain — and any contour, slope map, or cut/fill volume computed from it inherits the error. This page explains why vegetation survives ground filtering, gives one focused re-tuning of SMRF plus a height guard, and shows when the cloud itself is the limit.

## Why vegetation survives the ground filter

`filters.smrf` decides ground membership morphologically: it slides a growing structuring element (the `window`) across the cloud and marks a point as ground when it sits within an elevation tolerance of the locally opened surface. That tolerance is not a single number — it scales with the local slope through `scalar`, on top of a base `threshold`. Vegetation slips through in three ways. Low, dense shrubs sit within `threshold` of the true ground and are simply indistinguishable by height alone. Tree canopy survives when `window` is smaller than the tree crown, because SMRF's opening never fully removes an object wider than its largest structuring element. And on genuinely steep terrain a `slope`/`scalar` pair tuned for flat ground inflates the tolerance so far that mid-height vegetation qualifies as ground.

The fix is therefore never a single knob. You widen `window` until it exceeds your largest vegetation footprint, tighten `threshold` so low canopy no longer qualifies, set `slope` to the steepest *real* terrain grade so the tolerance is not over-inflated, and then add a second, independent filter that rejects points by their height above the SMRF surface — catching whatever morphology missed. This is the most common DTM defect out of [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/), and getting it right is what separates a survey-grade bare-earth model from a decorative one.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="veg-t veg-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="veg-t">Why photogrammetric clouds cannot see under a canopy</title>
  <desc id="veg-d">A comparison of what two sensors record over the same stand of trees. On the left, a photogrammetric cloud built from imagery: every point sits on the canopy surface, because a camera records only the first thing along each ray, so there is no ground beneath the trees at all. On the right, a lidar cloud: some pulses penetrate gaps in the canopy and return from the ground, producing a sparse but real set of ground points beneath the trees. A note states the consequence — a ground filter can only classify points that exist, so under dense canopy a photogrammetric DTM is interpolated, not measured.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="215" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">photogrammetric cloud</text>
  <path d="M50,300 H380" fill="none" stroke="var(--border-strong)" stroke-width="2.2"/>
  <g fill="var(--accent-green)" opacity="0.3">
    <ellipse cx="140" cy="180" rx="56" ry="42"/>
    <ellipse cx="250" cy="168" rx="60" ry="46"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="96" cy="176" r="3"/><circle cx="122" cy="152" r="3"/><circle cx="152" cy="146" r="3"/><circle cx="180" cy="160" r="3"/>
    <circle cx="200" cy="150" r="3"/><circle cx="232" cy="132" r="3"/><circle cx="264" cy="130" r="3"/><circle cx="296" cy="150" r="3"/>
    <circle cx="60" cy="298" r="3"/><circle cx="80" cy="298" r="3"/><circle cx="330" cy="298" r="3"/><circle cx="358" cy="298" r="3"/>
  </g>
  <text x="215" y="252" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">no points at all beneath the canopy</text>
  <text x="215" y="332" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">a camera records the first surface along each ray</text>
  <text x="645" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-violet)">lidar cloud</text>
  <path d="M480,300 H810" fill="none" stroke="var(--border-strong)" stroke-width="2.2"/>
  <g fill="var(--accent-green)" opacity="0.3">
    <ellipse cx="570" cy="180" rx="56" ry="42"/>
    <ellipse cx="680" cy="168" rx="60" ry="46"/>
  </g>
  <g fill="var(--accent-violet)">
    <circle cx="526" cy="176" r="3"/><circle cx="552" cy="152" r="3"/><circle cx="582" cy="146" r="3"/><circle cx="610" cy="160" r="3"/>
    <circle cx="630" cy="150" r="3"/><circle cx="662" cy="132" r="3"/><circle cx="694" cy="130" r="3"/><circle cx="726" cy="150" r="3"/>
    <circle cx="556" cy="296" r="3"/><circle cx="600" cy="298" r="3"/><circle cx="648" cy="296" r="3"/><circle cx="700" cy="298" r="3"/><circle cx="742" cy="296" r="3"/>
  </g>
  <text x="645" y="252" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">sparse ground returns through canopy gaps</text>
  <text x="645" y="332" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">some pulses reach the ground and come back</text>
  <text x="430" y="366" text-anchor="middle" font-size="11.5" fill="var(--text)">A ground filter can only classify points that exist — under dense canopy a photogrammetric DTM is interpolated, not measured.</text>
</svg>

*Figure 1 — Before tuning any filter, know which of these two clouds you have. No parameter recovers ground the sensor never saw, and treating the interpolated result as a measurement is the error this page exists to prevent.*

## Minimal reproducible solution

The pipeline below re-runs ground classification with SMRF parameters matched to a vegetated site, then uses `filters.hag_delaunay` to compute each point's Height Above Ground and `filters.range` to keep only ground points that are also within a few centimetres of that surface. The height filter is the crucial addition: SMRF assigns the class, and the HAG gate independently vetoes any "ground" point floating above the terrain.

```python
import json
import pdal


def build_devegetated_dtm(infile: str, outfile: str, resolution: float = 0.25) -> dict:
    """PDAL pipeline: SMRF ground classification + height-above-ground veto."""
    return {
        "pipeline": [
            {"type": "readers.las", "filename": infile},
            {
                "type": "filters.smrf",
                "slope": 0.25,     # set to the steepest REAL terrain grade
                "window": 33.0,    # exceed the widest tree crown on site
                "threshold": 0.30, # tighter: low canopy no longer counts as ground
                "scalar": 1.10,    # modest slope-scaling; avoid over-inflating tolerance
            },
            {"type": "filters.range", "limits": "Classification[2:2]"},  # keep ground
            {"type": "filters.hag_delaunay"},   # adds HeightAboveGround dimension
            # Veto any "ground" point sitting >0.15 m above the terrain surface.
            {"type": "filters.range", "limits": "HeightAboveGround[:0.15]"},
            {
                "type": "writers.gdal",
                "filename": outfile,
                "resolution": resolution,
                "output_type": "idw",
                "radius": resolution * 2.0,
                "gdaldriver": "GTiff",
                "nodata": -9999.0,
            },
        ]
    }


pipeline = pdal.Pipeline(json.dumps(build_devegetated_dtm("cloud.laz", "dtm.tif")))
pipeline.execute()
```

The order matters: `filters.hag_delaunay` must run *after* SMRF has set classes so it references the SMRF ground surface, and the second `filters.range` runs after HAG so it can read the new `HeightAboveGround` dimension. Set the HAG ceiling (`0.15` m here) to just above your survey's vertical noise floor — tight enough to drop grass and low shrubs, loose enough not to erode real micro-relief. Because this widens `window`, watch the DTM for over-smoothing across real ridgelines; if breaklines soften, reduce `window` a step and lean harder on the HAG gate instead.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="sen-t sen-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sen-t">Ground-filter sensitivity: what each parameter trades away</title>
  <desc id="sen-d">A two-axis trade space. The horizontal axis is how aggressive the ground filter is; the vertical axis is error in the resulting DTM. Two error curves cross. Vegetation left in the surface falls steeply as aggressiveness increases, then flattens. Real ground removed rises slowly at first, then steeply once the filter starts rejecting steep natural slopes. Their sum is a U-shaped total-error curve with a broad minimum, marked as the operating window. Annotations note that the minimum shifts left on steep sites and right on densely vegetated flat ones.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M340,60 H540 V290 H340 Z" fill="var(--accent-green)" opacity="0.12"/>
  <text x="440" y="52" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">operating window</text>
  <line x1="90" y1="60" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="445" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">filter aggressiveness (smaller window, tighter slope, lower threshold) →</text>
  <text x="40" y="176" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 176)">DTM error</text>
  <polyline points="90,90 200,150 310,208 440,244 570,262 700,272 790,278" fill="none" stroke="var(--accent-gold)" stroke-width="2.6"/>
  <text x="230" y="128" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-gold)">vegetation left in</text>
  <polyline points="90,284 200,278 310,268 440,248 570,196 700,120 790,72" fill="none" stroke="var(--accent-violet)" stroke-width="2.6"/>
  <text x="672" y="94" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-violet)">real ground removed</text>
  <polyline points="90,84 200,142 310,186 440,204 570,164 700,102 790,64" fill="none" stroke="var(--primary)" stroke-width="2.8" stroke-dasharray="7 4"/>
  <text x="440" y="228" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">total error</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The minimum moves left on steep terrain and right on flat, densely vegetated ground — which is why one parameter set never serves a whole region.</text>
</svg>

*Figure 2 — There is no setting that removes all vegetation and keeps all ground. The parameters choose which of two errors you would rather carry, and the site decides where that balance sits.*

## Edge-case matrix

| Input variant | Downstream symptom if unchecked | Expected handling |
|---------------|---------------------------------|-------------------|
| Dense low shrubs within `threshold` | DTM sits 10–30 cm high across scrub | Tighten `threshold`; add HAG veto below the shrub height |
| Tree crowns wider than `window` | Circular mounds under every large tree | Raise `window` above the widest crown diameter |
| Steep slope with flat-tuned `scalar` | Mid-height brush admitted as ground on hillsides | Set `slope` to the true max grade; lower `scalar` |
| Real breakline (retaining wall, cut) | Over-wide `window` erases the wall edge | Reduce `window`; rely on HAG gate, not morphology, for veg |
| Ground points genuinely sparse under canopy | Tightening filters leaves NoData holes | Accept NoData or fill; do not loosen to backfill vegetation |
| Building edges misread as vegetation | Roof eaves clipped into the DTM | HAG gate removes them correctly; verify against a footprint layer |

The steep-slope case is the subtle one: operators raise `scalar` to stop SMRF eating real terrain on a hillside, and in doing so widen the tolerance enough to re-admit brush. Fix it by first setting `slope` to the actual steepest grade on site, which lets you keep `scalar` modest and preserves both the hillside and the de-vegetation.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="chk-t chk-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="chk-t">Checking a DTM against surveyed points on both surface types</title>
  <desc id="chk-d">A verification layout. Surveyed check points are split into two groups: points on open, unvegetated ground and points beneath or beside vegetation. The DTM is sampled at both. On open ground the residuals are small and symmetric, which confirms the vertical datum and the rasterisation. In vegetated areas the residuals are positive and skewed, showing that the surface sits above the true ground where vegetation was not fully removed. A note explains that reporting a single combined figure hides exactly the error this check exists to find.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <rect x="50" y="54" width="360" height="220" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="230" y="86" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">check points on open ground</text>
  <line x1="90" y1="180" x2="370" y2="180" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="230" y="202" text-anchor="middle" font-size="11" fill="var(--muted)">0</text>
  <g fill="var(--accent-green)">
    <circle cx="140" cy="170" r="4"/><circle cx="180" cy="188" r="4"/><circle cx="220" cy="174" r="4"/>
    <circle cx="256" cy="186" r="4"/><circle cx="292" cy="172" r="4"/><circle cx="330" cy="184" r="4"/>
  </g>
  <text x="230" y="236" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">small, symmetric about zero</text>
  <text x="230" y="258" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">datum and rasterisation are sound</text>
  <rect x="450" y="54" width="360" height="220" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="630" y="86" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">check points under vegetation</text>
  <line x1="490" y1="180" x2="770" y2="180" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="630" y="202" text-anchor="middle" font-size="11" fill="var(--muted)">0</text>
  <g fill="var(--accent-gold)">
    <circle cx="540" cy="150" r="4"/><circle cx="580" cy="132" r="4"/><circle cx="620" cy="158" r="4"/>
    <circle cx="656" cy="120" r="4"/><circle cx="692" cy="146" r="4"/><circle cx="730" cy="164" r="4"/>
  </g>
  <text x="630" y="236" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">positive and skewed — surface sits high</text>
  <text x="630" y="258" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">vegetation was not fully removed</text>
  <text x="430" y="308" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Report the two groups separately.</text>
  <text x="430" y="334" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A single combined RMSE averages a real bias against a clean sample and reports a number that describes neither.</text>
</svg>

*Figure 3 — Split the check points by surface before computing anything. The vegetated residuals are one-sided by construction, so mixing them into a symmetric sample turns a systematic bias into an innocent-looking spread.*

## Verification snippet

Compare the de-vegetated DTM against surveyed check points on bare ground: every check point should now sit within tolerance, and the DTM's local roughness over known-vegetated polygons should collapse toward the ground's true smoothness.

```python
import numpy as np
import rasterio

CHECKS = [(500123.4, 5210987.6, 212.44), (500140.1, 5211002.3, 213.07)]  # x, y, z_true
with rasterio.open("dtm.tif") as src:
    residuals = []
    for x, y, z_true in CHECKS:
        z_dtm = next(src.sample([(x, y)]))[0]     # bilinear-free nearest sample
        residuals.append(z_dtm - z_true)

residuals = np.array(residuals)
rmse = float(np.sqrt(np.mean(residuals**2)))
# Ground check points must clear the survey tolerance now that veg is gone.
assert rmse < 0.10, f"DTM still {rmse:.3f} m off ground truth — veg likely remains"
print(f"ground-check RMSE {rmse:.3f} m, max |residual| {np.abs(residuals).max():.3f} m")
```

A persistently high RMSE on bare-ground checks after re-tuning means vegetation is still classified as ground; tighten the HAG ceiling before touching SMRF again, since the height veto is the more surgical control.

Seasonality is worth a note in the project record too. The same site flown in leaf-off conditions yields a substantially better DTM than one flown in full canopy, using identical parameters, because more of the ground was visible to the camera. A parameter set tuned on a winter flight will over-filter a summer one, and comparing two surfaces produced that way attributes the difference to the terrain rather than to the foliage.

## When to escalate

SMRF and a height gate remove vegetation the cloud *saw through*; they cannot manufacture ground the sensor never reached. Return to [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/) or reconsider capture when:

- **Canopy is closed and no ground returns exist beneath it**; photogrammetry (unlike multi-return LiDAR) sees only the top surface, so no filter can recover terrain that was never reconstructed.
- **De-vegetation leaves large NoData under the tree line**, which is a coverage limit, not a tuning problem — the residual voids are handled in [fixing holes and voids in drone-derived DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/).
- **The pipeline itself errors on `filters.hag_delaunay` or the HAG range**, which is a stage-name or dimension problem covered in [fixing PDAL pipeline JSON schema errors](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-pdal-pipeline-json-schema-errors/).

## Related

- [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)
- [Fixing Holes and Voids in Drone-Derived DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/)
- [Fixing PDAL Pipeline JSON Schema Errors](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-pdal-pipeline-json-schema-errors/)

← [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Removing Vegetation from DTM Ground Surfaces",
  "description": "Eliminate tree and shrub artefacts left in a PDAL bare-earth DTM by matching filters.smrf slope, window, scalar, and threshold to the terrain and adding a height-above-ground veto filter.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Match SMRF parameters to the terrain",
      "text": "Widen window past the largest tree crown, tighten threshold so low canopy no longer counts as ground, and set slope to the steepest real grade so the tolerance is not over-inflated on hillsides."
    },
    {
      "@type": "HowToStep",
      "name": "Add a height-above-ground veto",
      "text": "Run filters.hag_delaunay after SMRF to compute HeightAboveGround, then filters.range to keep only ground points within a few centimetres of the surface, catching vegetation morphology missed."
    },
    {
      "@type": "HowToStep",
      "name": "Verify against ground check points",
      "text": "Sample the DTM at surveyed bare-ground check points and assert the RMSE clears survey tolerance; a high RMSE means vegetation is still classified as ground."
    }
  ]
}
</script>
