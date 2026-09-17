---
title: "Fixing Misclassified Ground Under Dense Canopy"
description: "Under closed canopy a photogrammetric cloud has no ground points at all. How to tell an interpolated terrain surface from a measured one, and what to deliver when the data is absent."
slug: fixing-misclassified-ground-under-dense-canopy
type: howto
breadcrumb: "Ground Under Canopy"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Fixing Misclassified Ground Under Dense Canopy

A woodland edge runs across the survey. The digital terrain model is smooth and plausible everywhere, including under the trees, and a client using it to design a drainage run finds the levels are two metres out. Nothing in the file says so. The contours are as clean under the canopy as over the adjacent field.

What happened is not a classification error in the ordinary sense. The classifier did its job on the points it was given. Under a closed canopy a photogrammetric cloud contains no ground points to classify, so the lowest returns — leaves, branches, the occasional glimpse through a gap — became the ground class, and the interpolation between them produced a surface that looks exactly like terrain.

## Why photogrammetry has no data under trees

The distinction that matters is between a sensor that can see through gaps and one that cannot. Airborne lidar emits a pulse that penetrates a canopy through small openings and returns several times; the last return is usually the ground, which is why lidar produces bare-earth models in forest at all. Photogrammetry reconstructs a point only where the same piece of the world is visible and matchable in at least two images. Under a closed canopy there is no such piece of ground: it is occluded in every frame, or visible in one frame from one angle and never matched.

The result is not sparse ground. It is absent ground. And a filter such as SMRF, described in [classifying point clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/), has no way to express "there was nothing here". It selects the lowest points in each window, and under a canopy those are canopy.

<svg viewBox="24 123 814 268" role="img" aria-labelledby="can-t can-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="can-t">Why a canopy produces a terrain surface that is entirely invented</title>
  <desc id="can-d">A cross-section through a field running into woodland. Over the open field, reconstructed points sit densely on the true ground and the classified terrain follows it exactly. Under the closed canopy, the only reconstructed points are on the leaf surface eighteen metres up, with nothing beneath; the classified terrain therefore follows the underside of the canopy rather than the ground, sitting about two metres above the true surface at the woodland edge and far higher inside. A note records that the interpolated surface is visually indistinguishable from the measured one.</desc>
  <rect class="svg-canvas" x="24" y="123" width="814" height="268" fill="var(--surface)"/>
  <polyline points="40,300 140,296 240,302 340,298 440,306 540,312 640,316 760,318 820,320" fill="none" stroke="var(--text-soft)" stroke-width="2.2" stroke-dasharray="7 5"/>
  <text x="60" y="340" text-anchor="start" font-size="11.5" fill="var(--text-soft)">true ground</text>
  <g fill="var(--accent-gold)">
    <circle cx="60" cy="298" r="2.6"/><circle cx="95" cy="296" r="2.6"/><circle cx="130" cy="295" r="2.6"/>
    <circle cx="165" cy="298" r="2.6"/><circle cx="200" cy="300" r="2.6"/><circle cx="235" cy="301" r="2.6"/>
    <circle cx="270" cy="300" r="2.6"/><circle cx="305" cy="298" r="2.6"/><circle cx="340" cy="297" r="2.6"/>
    <circle cx="375" cy="300" r="2.6"/>
  </g>
  <polyline points="40,300 140,296 240,302 340,298 400,302" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="200" y="272" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">open field: classified = measured</text>
  <path d="M430,200 q24,-42 50,-4 q24,-34 46,4 q26,-30 48,2 q26,-24 46,4 q24,-20 44,2 q22,-16 40,4" fill="none" stroke="var(--accent-green)" stroke-width="2.4"/>
  <g fill="var(--accent-gold)">
    <circle cx="452" cy="186" r="2.6"/><circle cx="500" cy="176" r="2.6"/><circle cx="548" cy="180" r="2.6"/>
    <circle cx="596" cy="176" r="2.6"/><circle cx="644" cy="182" r="2.6"/><circle cx="692" cy="180" r="2.6"/>
    <circle cx="740" cy="186" r="2.6"/><circle cx="788" cy="190" r="2.6"/>
  </g>
  <text x="620" y="152" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text-soft)">every reconstructed point is canopy</text>
  <polyline points="400,302 460,232 540,216 620,214 700,218 790,224" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="620" y="252" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">classified "ground" — invented</text>
  <line x1="700" y1="218" x2="700" y2="316" stroke="var(--accent-red)" stroke-width="1.6" stroke-dasharray="4 4"/>
  <text x="712" y="272" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">error grows inward</text>
  <text x="430" y="372" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Nothing in the output distinguishes the left half from the right half. That is the whole problem.</text>
</svg>

*Figure 1 — The surface under the canopy is not badly measured. It was never measured.*

## Minimal reproducible solution

The fix is not a better filter. It is a mask: find where the ground class is really ground and where it is a guess, and carry that distinction into the deliverable. The signal is the vertical spread of points above each ground candidate together with the density of the ground class itself.

```python
import json
import numpy as np
import pdal


def ground_confidence_grid(las_path: str, cell: float = 5.0,
                           min_ground_per_cell: int = 3,
                           canopy_cover_max: float = 0.6) -> dict:
    """Per-cell verdict: measured ground, sparse ground, or no ground at all.

    Two independent signals. Ground point density says whether the classifier
    had anything to work with. Canopy cover — the share of points in the cell
    that sit well above the local ground — says whether an absence is because
    the area is occluded or simply because it was outside the flight.
    """
    pipe = pdal.Pipeline(json.dumps({"pipeline": [
        las_path, {"type": "filters.hag_nn"}]}))
    pipe.execute()
    a = pipe.arrays[0]

    ix = np.floor(a["X"] / cell).astype(np.int64)
    iy = np.floor(a["Y"] / cell).astype(np.int64)
    keys = ix * 1_000_003 + iy

    is_ground = a["Classification"] == 2
    is_canopy = a["HeightAboveGround"] > 2.0

    verdict = {}
    for k in np.unique(keys):
        m = keys == k
        n_ground = int(np.count_nonzero(is_ground & m))
        cover = float(np.count_nonzero(is_canopy & m) / max(np.count_nonzero(m), 1))
        if n_ground >= min_ground_per_cell and cover < canopy_cover_max:
            verdict[int(k)] = "measured"
        elif n_ground > 0:
            verdict[int(k)] = "sparse"
        else:
            verdict[int(k)] = "absent"
    return verdict
```

Three states, not two. "Sparse" is the interesting one: a cell with one or two ground points under 80 % canopy cover has ground of a kind, but a surface interpolated from it carries an uncertainty an order of magnitude larger than the open-field value, and it should be delivered with that uncertainty attached rather than silently averaged into the same product.

Writing the verdict out as a raster alongside the terrain model is the part that makes it useful downstream:

```python
import numpy as np
import rasterio
from rasterio.transform import from_origin


def write_confidence_raster(verdict: dict, bounds: tuple, cell: float,
                            crs: str, out_path: str) -> None:
    """Emit the ground-confidence verdict as a companion raster to the DTM."""
    minx, miny, maxx, maxy = bounds
    w = int(np.ceil((maxx - minx) / cell))
    h = int(np.ceil((maxy - miny) / cell))
    codes = {"measured": 1, "sparse": 2, "absent": 3}
    grid = np.zeros((h, w), dtype="uint8")

    for key, state in verdict.items():
        ix, iy = divmod(key, 1_000_003)
        col = int(ix - np.floor(minx / cell))
        row = int(h - 1 - (iy - np.floor(miny / cell)))
        if 0 <= row < h and 0 <= col < w:
            grid[row, col] = codes[state]

    with rasterio.open(out_path, "w", driver="GTiff", height=h, width=w,
                       count=1, dtype="uint8", crs=crs, nodata=0,
                       transform=from_origin(minx, maxy, cell, cell)) as dst:
        dst.write(grid, 1)
        dst.update_tags(1, CLASSES="1=measured, 2=sparse, 3=no ground data")
```

## Edge-case matrix

| Input variant | Naive DTM behaviour | Correct handling |
| --- | --- | --- |
| Closed broadleaf canopy, summer | Smooth invented surface | Mark absent, do not interpolate |
| Same woodland, leaf-off winter flight | Partly real ground | Re-fly in winter if terrain under trees is required |
| Open woodland, scattered trees | Mostly correct | Mark sparse; interpolation is defensible |
| Hedge line, 2 m wide | Interpolated across, usually fine | Mark sparse; the span is short |
| Building overhang, canopy-like | Ground absent under it | Same treatment as canopy |
| Tall crop (maize, at height) | Ground absent, error ≈ crop height | Mark absent; this is frequently missed |
| Deep shadow under canopy edge | Points present but noisy | Filter noise first, then re-assess |
| Water body | No ground, no canopy | Separate mask; different failure |

The tall-crop row catches teams out most often, because the visual signature is not obviously "forest". A maize field in August has closed cover at two and a half metres and behaves exactly like a canopy, which turns an apparently open agricultural site into one where half the terrain model is invented.

## Verification snippet

Verification means testing the claim rather than the appearance. If checkpoints exist under and outside the canopy, the difference between their residual distributions is the whole finding.

```python
import numpy as np


def canopy_bias_report(residuals_open: np.ndarray,
                       residuals_canopy: np.ndarray) -> dict:
    """Compare DTM residuals inside and outside canopy; fail if they differ."""
    def summary(r):
        r = r[np.isfinite(r)]
        return {"n": int(r.size), "bias": float(np.mean(r)),
                "rmse": float(np.sqrt(np.mean(r ** 2)))}

    op, cp = summary(residuals_open), summary(residuals_canopy)
    ratio = cp["rmse"] / op["rmse"] if op["rmse"] else float("inf")

    report = {"open": op, "canopy": cp, "rmse_ratio": ratio}
    if ratio > 3.0:
        report["verdict"] = (
            "canopy terrain is not a measurement — deliver it masked, "
            f"not blended ({cp['rmse']:.2f} m vs {op['rmse']:.2f} m)")
    elif cp["bias"] > 0.3:
        report["verdict"] = (
            f"systematic +{cp['bias']:.2f} m under canopy: the ground class "
            "is following vegetation")
    else:
        report["verdict"] = "canopy and open terrain agree within tolerance"
    return report
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="conf-t conf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="conf-t">Three ground-confidence states across a survey, and what each licenses</title>
  <desc id="conf-d">A three-column table of the confidence states. Measured ground has three or more ground points per cell and canopy cover below sixty percent, licensing full delivery with the normal accuracy statement. Sparse ground has one or two ground points per cell under heavier cover, licensing delivery with an inflated uncertainty and an explicit note. Absent ground has no ground points at all, licensing only a hole in the deliverable and a statement that the terrain there was not surveyed. A note observes that collapsing the three into one product is what produces the two-metre design error.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="40" y="60" width="240" height="230" rx="10" fill="var(--surface-2)" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="160" y="94" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">measured</text>
  <text x="160" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">≥ 3 ground points / cell</text>
  <text x="160" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">cover &lt; 60 %</text>
  <line x1="70" y1="172" x2="250" y2="172" stroke="var(--border-strong)" stroke-width="1.2"/>
  <text x="160" y="200" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">deliver normally</text>
  <text x="160" y="226" text-anchor="middle" font-size="11" fill="var(--muted)">site accuracy statement</text>
  <text x="160" y="250" text-anchor="middle" font-size="11" fill="var(--muted)">applies as written</text>
  <rect x="310" y="60" width="240" height="230" rx="10" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.8"/>
  <text x="430" y="94" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">sparse</text>
  <text x="430" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">1–2 ground points / cell</text>
  <text x="430" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">heavier cover</text>
  <line x1="340" y1="172" x2="520" y2="172" stroke="var(--border-strong)" stroke-width="1.2"/>
  <text x="430" y="200" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">deliver with a wider band</text>
  <text x="430" y="226" text-anchor="middle" font-size="11" fill="var(--muted)">inflate the stated uncertainty</text>
  <text x="430" y="250" text-anchor="middle" font-size="11" fill="var(--muted)">and say where it applies</text>
  <rect x="580" y="60" width="240" height="230" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.9"/>
  <text x="700" y="94" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">absent</text>
  <text x="700" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">no ground points</text>
  <text x="700" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">closed canopy or tall crop</text>
  <line x1="610" y1="172" x2="790" y2="172" stroke="var(--border-strong)" stroke-width="1.2"/>
  <text x="700" y="200" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">deliver a hole</text>
  <text x="700" y="226" text-anchor="middle" font-size="11" fill="var(--muted)">state that terrain here</text>
  <text x="700" y="250" text-anchor="middle" font-size="11" fill="var(--muted)">was not surveyed</text>
  <text x="430" y="336" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Collapsing three states into one product is what produced the two-metre design error.</text>
  <text x="430" y="364" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A hole in a deliverable is an honest answer. A smooth invented surface is not.</text>
</svg>

*Figure 2 — What each confidence state licenses. The mask is cheap; the alternative is a client discovering the problem on site.*

<svg viewBox="0 0 860 380" role="img" aria-labelledby="sens-t sens-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sens-t">Ground point recovery against canopy cover for two sensing methods</title>
  <desc id="sens-d">A curve of recovered ground point density against canopy cover from zero to one hundred percent. Photogrammetry falls steeply, reaching effectively zero ground points by about seventy percent cover. Lidar declines gradually and still returns usable ground density at ninety-five percent cover. A shaded band beyond seventy percent cover marks the region where a photogrammetric terrain model is entirely interpolated. A note states that no processing parameter moves the photogrammetry curve, because the limitation is the absence of a matchable observation.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="546" y="60" width="254" height="230" fill="var(--accent-red)" opacity="0.10"/>
  <text x="674" y="52" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">terrain entirely interpolated</text>
  <line x1="90" y1="60" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="312" text-anchor="middle">0 %</text>
    <text x="268" y="312" text-anchor="middle">25 %</text>
    <text x="445" y="312" text-anchor="middle">50 %</text>
    <text x="622" y="312" text-anchor="middle">75 %</text>
    <text x="790" y="312" text-anchor="middle">100 %</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">canopy cover</text>
  <text x="40" y="175" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 175)">ground points</text>
  <polyline points="90,80 160,104 230,142 300,186 370,226 440,256 510,276 580,286 650,289 720,290 790,290" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="300" y="172" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-red)">photogrammetry</text>
  <polyline points="90,84 160,92 230,102 300,114 370,128 440,146 510,168 580,192 650,216 720,240 790,258" fill="none" stroke="var(--primary)" stroke-width="2.8" stroke-dasharray="7 4"/>
  <text x="600" y="176" text-anchor="start" font-size="12" font-weight="700" fill="var(--primary-700)">lidar</text>
  <text x="430" y="364" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">No parameter moves the lower curve: the observation does not exist to be processed.</text>
</svg>

*Figure 3 — The limit is physical. Recognising it early converts an argument about filter settings into a scoping decision about the survey.*

## What to put in the deliverable

Once the confidence grid exists, the question becomes contractual rather than technical: what does the client receive for the cells marked absent. There are three defensible answers and one indefensible one.

**A hole.** The terrain raster carries NoData under closed canopy and the accompanying report states the extent. This is the honest default, and it is the only option that cannot mislead. Clients occasionally object that a model with holes "looks unfinished", which is a conversation worth having before the flight rather than after.

**An interpolated surface, flagged.** The holes are filled by interpolation from the surrounding measured ground, the interpolated cells are marked in the companion raster, and the report states the expected error. This is reasonable for narrow gaps — a hedge line, a few isolated trees — where the interpolation spans metres rather than tens of metres. It stops being reasonable when the gap is large enough that the interpolation is unconstrained in the middle.

**A surface from another source.** Where national lidar or an earlier ground survey covers the wooded area, splicing it in produces a complete model, provided the vertical datums are reconciled first and the provenance of each cell is recorded. The reconciliation is the hard part and is covered in [converting ellipsoidal to orthometric heights in bulk](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/converting-ellipsoidal-to-orthometric-heights-in-bulk/).

The indefensible answer is the default behaviour of most software: interpolate silently, deliver a seamless surface, and say nothing. It is indefensible not because the surface is wrong — an interpolation is a reasonable estimate — but because nothing in the product distinguishes an estimate from a measurement, and the client has no way to know which they are standing on.

```python
import numpy as np


def apply_confidence_mask(dtm: np.ndarray, confidence: np.ndarray,
                          policy: str = "hole") -> np.ndarray:
    """Apply the delivery policy for cells where ground was never observed.

    confidence: 1 measured, 2 sparse, 3 absent (0 outside the survey).
    """
    out = dtm.astype("float32").copy()
    absent = confidence == 3
    if policy == "hole":
        out[absent] = np.nan
    elif policy == "flagged":
        pass                     # values retained; the companion raster carries the flag
    else:
        raise ValueError(f"unknown delivery policy {policy!r}")
    return out
```

Whichever policy is chosen, write it into the run manifest next to the file. Six months later, when somebody asks whether the terrain under the trees was measured, the answer should be in the metadata rather than in somebody's memory.

## When to escalate

- **The terrain under canopy is the deliverable.** Photogrammetry cannot produce it. Either fly leaf-off, commission lidar for that area, or survey it on the ground — and price accordingly before the flight rather than after the processing.
- **The absent mask covers more than a small fraction of the site.** That is a scoping conversation, not a processing one. A site that is thirty percent woodland needs its terrain deliverable defined before anyone processes anything.
- **Ground appears under canopy after a parameter change.** Be suspicious. Loosening the classifier until points appear does not create measurements; verify against the confidence grid and sampled checkpoints, per [validating classification against manual samples](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/validating-classification-against-manual-samples/).

## Related

- [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)
- [Separating Buildings from Vegetation in Point Clouds](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/separating-buildings-from-vegetation-in-point-clouds/)
- [Fixing Holes and Voids in Drone DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/)

← [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Misclassified Ground Under Dense Canopy",
  "description": "Detect where a photogrammetric terrain model is interpolated rather than measured by building a per-cell ground-confidence grid, deliver the three states separately, and verify against checkpoints inside and outside the canopy.",
  "step": [
    {"@type": "HowToStep", "name": "Recognise the data is absent, not sparse", "text": "Under closed canopy a photogrammetric cloud contains no ground observations at all, so no classifier parameter can recover terrain there."},
    {"@type": "HowToStep", "name": "Build a ground-confidence grid", "text": "Score each cell by ground point density and canopy cover into measured, sparse and absent states."},
    {"@type": "HowToStep", "name": "Ship the confidence raster with the terrain model", "text": "A companion raster tagged with the three states lets every downstream user see where the surface is a measurement."},
    {"@type": "HowToStep", "name": "Verify with checkpoints on both sides of the edge", "text": "Compare residual bias and RMSE inside and outside canopy; a ratio above three means the canopy terrain is not a measurement."}
  ]
}
</script>
