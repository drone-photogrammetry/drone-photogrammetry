---
title: "Change Detection Between Survey Epochs"
description: "Two flights, six months apart, and a map covered in change that is mostly the surveys disagreeing. Co-registration, detection limits, DEM differencing and cloud-to-cloud distances in Python."
slug: change-detection-between-survey-epochs
type: topic
breadcrumb: "Change Detection"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Change Detection Between Survey Epochs

Monitoring is where drone surveying earns repeat work: a quarry face checked monthly, a landfill cell tracked through filling, an embankment watched for movement after heavy rain. In every case the deliverable is not a survey but a *difference*, and differences are far more sensitive to processing errors than the surveys they come from — because the signal is small and the errors are not.

A two-centimetre disagreement between two surveys is excellent survey work. On a site where the real movement being watched for is five centimetres, it is also half the signal. That ratio is what makes change detection a discipline of its own rather than a subtraction.

This page covers the four things that separate a defensible change map from a noisy one: co-registering the epochs on ground that did not move, deriving a detection limit from the data rather than asserting one, choosing between raster differencing and cloud-to-cloud distances, and reporting the result so a reviewer can check it. It builds on the classified clouds from [classifying point clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/).

**Audience and prerequisites.** Python 3.10+, two surveys of the same site in the same projected CRS with the same vertical datum, and some ground that is known not to have changed. That last item is a requirement, not a convenience: without stable ground there is nothing to co-register against and no way to measure the detection limit.

## Prerequisites

| Library / tool | Minimum version | Install command | Role |
| --- | --- | --- | --- |
| `numpy` | ≥ 1.24 | `pip install numpy` | Differencing, statistics |
| `rasterio` | ≥ 1.3 | `pip install "rasterio>=1.3"` | Surface I/O, aligned grids |
| `open3d` | ≥ 0.18 | `pip install open3d` | ICP registration, normals for M3C2 |
| PDAL | ≥ 2.5 | `conda install -c conda-forge pdal` | Cloud filtering, tiling |
| `scipy` | ≥ 1.10 | `pip install scipy` | KD-trees, connected components |
| `shapely` | ≥ 2.0 | `pip install shapely` | Stable-ground and change-area polygons |

## Conceptual architecture

The pipeline has a fixed shape. Both epochs are filtered to comparable content — the same classes, the same extent — then co-registered on stable ground, then differenced, then thresholded against a limit derived from the residual disagreement, then summarised into areas and volumes.

Two decisions inside that shape do the work. The first is *what counts as stable*: a polygon of hardstanding, roofs and roads that the site confirms has not been touched. The co-registration and the detection limit both come from it, so a poorly chosen stable set corrupts everything downstream. The second is *raster or cloud*: a DEM of difference is fast, easy to read and measures only vertical change, while a cloud-to-cloud distance measures change in whatever direction it occurred and is the only correct choice on a vertical face.

<svg viewBox="0 0 860 500" role="img" aria-labelledby="cd-t cd-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cd-t">The change detection pipeline from two epochs to a reported difference</title>
  <desc id="cd-d">A top-down flowchart. Two epochs enter a filtering stage that restricts both to the same classes and extent. They then pass into co-registration against a stable-ground polygon, which also feeds a detection limit estimator. A branch chooses between raster differencing for broadly horizontal surfaces and a cloud-to-cloud distance for vertical faces. Both converge on thresholding by the detection limit, then on a summary stage producing changed area, volume and a coherence measure. A note marks the stable-ground polygon as the input everything else depends on.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="500" fill="var(--surface)"/>
  <defs>
    <marker id="cd-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.5" marker-end="url(#cd-arrow)">
    <path d="M200,74 L200,104"/>
    <path d="M660,74 L660,104"/>
    <path d="M430,156 L430,186"/>
    <path d="M430,238 L430,268"/>
    <path d="M250,300 L250,332"/>
    <path d="M610,300 L610,332"/>
    <path d="M250,392 L250,420"/>
    <path d="M610,392 L610,420"/>
    <path d="M132,214 L186,214"/>
  </g>
  <rect x="110" y="24" width="180" height="50" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="200" y="54" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">epoch 1</text>
  <rect x="570" y="24" width="180" height="50" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="660" y="54" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">epoch 2</text>
  <rect x="110" y="106" width="640" height="50" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="430" y="136" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">filter both to the same classes and extent</text>
  <rect x="190" y="188" width="480" height="50" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="430" y="218" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">co-register on stable ground</text>
  <rect x="30" y="190" width="100" height="48" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="80" y="212" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">stable</text>
  <text x="80" y="228" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">polygon</text>
  <rect x="230" y="270" width="400" height="30" rx="8" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <text x="430" y="290" text-anchor="middle" font-size="12" fill="var(--text)">which comparison fits the geometry?</text>
  <rect x="140" y="334" width="220" height="58" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="250" y="358" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">raster difference</text>
  <text x="250" y="378" text-anchor="middle" font-size="11" fill="var(--muted)">vertical change, fast</text>
  <rect x="500" y="334" width="220" height="58" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="610" y="358" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">cloud-to-cloud</text>
  <text x="610" y="378" text-anchor="middle" font-size="11" fill="var(--muted)">any direction, faces</text>
  <rect x="140" y="422" width="580" height="54" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="430" y="444" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">threshold, summarise, report</text>
  <text x="430" y="464" text-anchor="middle" font-size="11" fill="var(--muted)">changed area · volume · coherence · detection limit</text>
</svg>

*Figure 1 — Everything hangs off the stable-ground polygon. It is the one input a site visit should establish, not a technician.*

## Step 1: Co-register on ground that did not move

The two epochs are independently georeferenced, which means they carry independent errors. Differencing them without reconciling those errors turns a systematic offset into apparent site-wide movement — the single most common way a change map ends up entirely coloured.

```python
import numpy as np
import open3d as o3d


def coregister_on_stable(cloud_a: np.ndarray, cloud_b: np.ndarray,
                         stable_mask_a: np.ndarray, stable_mask_b: np.ndarray,
                         *, max_distance: float = 0.5) -> dict:
    """Rigid-body fit of epoch B onto epoch A, using stable ground only.

    Fitting on the whole site is the classic mistake: real change then drags
    the transform, and the result under-reports exactly the movement being
    looked for. Only stable ground may inform the registration.
    """
    pa = o3d.geometry.PointCloud()
    pa.points = o3d.utility.Vector3dVector(cloud_a[stable_mask_a])
    pb = o3d.geometry.PointCloud()
    pb.points = o3d.utility.Vector3dVector(cloud_b[stable_mask_b])
    pa.estimate_normals()

    result = o3d.pipelines.registration.registration_icp(
        pb, pa, max_distance, np.eye(4),
        o3d.pipelines.registration.TransformationEstimationPointToPlane())

    t = result.transformation
    shift = np.linalg.norm(t[:3, 3])
    rot_deg = np.degrees(np.arccos(np.clip((np.trace(t[:3, :3]) - 1) / 2, -1, 1)))
    return {"transform": t, "fitness": result.fitness,
            "inlier_rmse": result.inlier_rmse,
            "translation_m": float(shift), "rotation_deg": float(rot_deg)}
```

Inspect the transform before applying it. A translation of a few centimetres is ordinary; one of half a metre means the surveys disagree badly enough that something upstream is wrong, and applying the fit would hide it. A rotation of more than a few hundredths of a degree on a site a few hundred metres across is similarly a red flag rather than a correction. [Aligning two epochs with ICP before differencing](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/aligning-two-epochs-with-icp-before-differencing/) covers the diagnostics in full.

## Step 2: Derive the detection limit from the residual

After co-registration the two surveys still disagree on stable ground, and that residual disagreement is the noise floor of the whole exercise. Measuring it is what turns a colourful difference raster into a map with a defensible threshold.

```python
import numpy as np


def detection_limit(stable_diff: np.ndarray, *, confidence: float = 1.96) -> dict:
    """Level of change below which the two surveys cannot be distinguished.

    Robust statistics throughout: a median and a scaled median absolute
    deviation, because the stable set almost always contains a few cells
    that were not as stable as the site believed.
    """
    r = stable_diff[np.isfinite(stable_diff)]
    if r.size < 500:
        raise ValueError(f"only {r.size} stable cells — the limit would be unstable")

    bias = float(np.median(r))
    sigma = float(np.median(np.abs(r - bias)) * 1.4826)
    return {"residual_bias_m": bias, "residual_sigma_m": sigma,
            "detection_limit_m": confidence * sigma,
            "n_stable_cells": int(r.size)}
```

Publishing the limit alongside the map is what makes the product reviewable. "No significant change" means nothing on its own; "no change exceeding ±7 cm, which is the 95 % limit measured over 18,400 stable cells" is a statement a reviewer can accept or challenge.

## Step 3: Difference, and choose the right comparison

A DEM of difference is a subtraction of two aligned rasters. It is fast, trivially mappable, and measures only the vertical component of any change — which on a quarry face or a retaining wall is close to none of it.

```python
import numpy as np
import rasterio


def dem_of_difference(path_a: str, path_b: str, out_path: str,
                      limit: float) -> dict:
    """Vertical difference between two aligned surfaces, thresholded."""
    with rasterio.open(path_a) as a, rasterio.open(path_b) as b:
        if a.transform != b.transform or a.shape != b.shape:
            raise ValueError("rasters are not on the same grid — resample first")
        za = a.read(1, masked=True).filled(np.nan)
        zb = b.read(1, masked=True).filled(np.nan)
        profile = a.profile

    diff = zb - za
    significant = np.where(np.abs(diff) > limit, diff, np.nan)

    profile.update(dtype="float32", nodata=np.nan, count=1)
    with rasterio.open(out_path, "w", **profile) as dst:
        dst.write(significant.astype("float32"), 1)
        dst.update_tags(1, DETECTION_LIMIT_M=f"{limit:.4f}")

    cell = abs(profile["transform"].a * profile["transform"].e)
    return {"changed_area_m2": float(np.isfinite(significant).sum() * cell),
            "net_volume_m3": float(np.nansum(significant) * cell),
            "gain_m3": float(np.nansum(np.where(significant > 0, significant, 0)) * cell),
            "loss_m3": float(np.nansum(np.where(significant < 0, significant, 0)) * cell)}
```

Writing the detection limit into the raster's own tags means the threshold travels with the product. A change raster whose threshold is recorded only in a report is one that will eventually be re-interpreted with the wrong assumption.

Where the geometry is not broadly horizontal, the vertical difference understates the change by the cosine of the surface angle — and on a vertical face it reports zero regardless of how much material moved. The correct tool there is a cloud-to-cloud distance measured along the local surface normal, covered in [computing M3C2 distances on drone point clouds](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/computing-m3c2-distances-on-drone-point-clouds/).

<svg viewBox="0 0 860 400" role="img" aria-labelledby="dod-t dod-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dod-t">Vertical difference against normal distance on a sloping face</title>
  <desc id="dod-d">A cross-section of a quarry face at about seventy degrees, shown before and after a rockfall. The true movement is perpendicular to the face and measures one point two metres. The vertical difference between the two surfaces at the same plan position measures only zero point four metres, because the surfaces are nearly parallel in the vertical direction. Annotations give the relationship between the two measures as the cosine of the surface angle, and note that on a truly vertical face the vertical difference is zero however much material moved.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <path d="M140,320 L300,320 L520,90 L700,90" fill="none" stroke="var(--text-soft)" stroke-width="2.6"/>
  <text x="200" y="282" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">epoch 1</text>
  <path d="M140,320 L330,320 L548,90 L700,90" fill="none" stroke="var(--accent-red)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="600" y="72" text-anchor="start" font-size="11.5" fill="var(--accent-red)">epoch 2</text>
  <line x1="410" y1="196" x2="452" y2="228" stroke="var(--accent-green)" stroke-width="3"/>
  <text x="466" y="230" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-green)">normal distance 1.2 m — the real movement</text>
  <line x1="410" y1="196" x2="410" y2="248" stroke="var(--primary)" stroke-width="3"/>
  <text x="396" y="230" text-anchor="end" font-size="12" font-weight="700" fill="var(--primary-700)">vertical 0.4 m</text>
  <rect x="170" y="290" width="520" height="70" rx="9" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <text x="430" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">vertical difference = normal distance × cos(surface angle from horizontal)</text>
  <text x="430" y="342" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">At 70° that is a third of the movement. At 90° it is none of it.</text>
</svg>

*Figure 2 — Why a DEM of difference is the wrong instrument on a face. It is not imprecise; it is measuring a different quantity.*

## Step 4: Summarise into something a client reads

A change raster is an intermediate. What a monitoring report needs is a handful of numbers and a small number of named regions, and producing them automatically stops every month's report being a manual exercise.

```python
import numpy as np
from scipy import ndimage


def summarise_change(diff: np.ndarray, cell: float, limit: float,
                     min_area_m2: float = 5.0) -> dict:
    """Connected change regions above a minimum area, with per-region totals."""
    signif = np.isfinite(diff) & (np.abs(diff) > limit)
    labelled, n = ndimage.label(signif)

    regions = []
    for i in range(1, n + 1):
        m = labelled == i
        area = float(m.sum() * cell ** 2)
        if area < min_area_m2:
            continue
        vol = float(np.nansum(diff[m]) * cell ** 2)
        ys, xs = np.nonzero(m)
        regions.append({"id": i, "area_m2": area, "volume_m3": vol,
                        "mean_change_m": float(np.nanmean(diff[m])),
                        "centroid_px": (float(ys.mean()), float(xs.mean())),
                        "direction": "gain" if vol > 0 else "loss"})

    regions.sort(key=lambda r: -abs(r["volume_m3"]))
    return {"regions": regions[:20], "region_count": len(regions),
            "total_changed_area_m2": sum(r["area_m2"] for r in regions),
            "net_volume_m3": sum(r["volume_m3"] for r in regions)}
```

The minimum-area filter is doing real work. Below about five square metres, a "region" is a handful of cells that cleared the threshold by chance, and a report listing four hundred of them buries the three that matter.

## Step 5: Build a monitoring series, not a pair of surveys

A single difference answers "what changed since last time". A monitoring contract asks a harder question: "is this moving, and how fast". Answering it needs the pipeline to treat the surveys as a series rather than as independent pairs, and three practices make that work.

**Register everything to the first epoch, not to the previous one.** Chaining registrations accumulates error: each fit carries a small residual, and after twelve months the twelfth survey is several centimetres from the first through nothing but drift. Registering every epoch directly onto a single reference — usually the first, or a dedicated control survey — keeps every difference comparable to every other.

**Track a fixed set of monitoring points.** A time series of elevation at named locations is far more useful to an engineer than a series of maps, because it can be plotted, trended and compared against a trigger level. The points cost nothing to define and are sampled from each epoch in the same way.

```python
import numpy as np


def sample_monitoring_points(surface: np.ndarray, transform,
                             points_xy: list[tuple[float, float]],
                             window: int = 3) -> list[float]:
    """Median elevation in a small window at each monitoring point.

    A single-cell sample is noisy; a three-by-three median is stable and
    still local enough to track a real movement of a few centimetres.
    """
    out = []
    inv = ~transform
    h, w = surface.shape
    for x, y in points_xy:
        col, row = (int(v) for v in inv * (x, y))
        r0, r1 = max(row - window // 2, 0), min(row + window // 2 + 1, h)
        c0, c1 = max(col - window // 2, 0), min(col + window // 2 + 1, w)
        patch = surface[r0:r1, c0:c1]
        finite = patch[np.isfinite(patch)]
        out.append(float(np.median(finite)) if finite.size else float("nan"))
    return out
```

**Report rates, with their own uncertainty.** A point that has moved 4 cm over six surveys has a trend that can be fitted, and the standard error of that trend is usually far smaller than the detection limit of any single pair — which means a series can detect movement that no individual difference could. This is the strongest argument for monitoring at a regular interval rather than on demand: the statistics improve with every flight.

```python
import numpy as np


def movement_rate(times_days: np.ndarray, elevations_m: np.ndarray) -> dict:
    """Linear trend through a monitoring point's history, with its uncertainty."""
    ok = np.isfinite(elevations_m)
    t, z = times_days[ok], elevations_m[ok]
    if t.size < 4:
        return {"verdict": "too few epochs to fit a trend"}

    A = np.column_stack([t, np.ones_like(t)])
    (slope, intercept), residuals, *_ = np.linalg.lstsq(A, z, rcond=None)
    resid = z - (slope * t + intercept)
    se = float(np.sqrt(np.sum(resid ** 2) / (t.size - 2)
                       / np.sum((t - t.mean()) ** 2)))

    return {"rate_mm_per_year": float(slope * 365.25 * 1000),
            "rate_se_mm_per_year": float(se * 365.25 * 1000),
            "significant": bool(abs(slope) > 1.96 * se),
            "epochs": int(t.size)}
```

A trend that is significant at the 95 % level after eight flights, each individually unable to resolve the movement, is the product a monitoring contract is really buying. Reporting it alongside the maps changes the conversation from "did anything change this month" to "this is moving at 11 ± 3 mm per year", which is a statement an engineer can design against.

## Parameter deep-dive

| Parameter | Type | Default | Valid range | Effect |
| --- | --- | --- | --- | --- |
| `max_distance` (ICP) | float, m | 0.5 | 0.1–2.0 | Correspondence cutoff; too large lets real change pull the fit |
| Registration set | mask | stable only | — | Including changed ground biases the transform toward zero change |
| `confidence` | float | 1.96 | 1.0–3.0 | 1.96 is the 95 % level; state whichever is used |
| `limit` | float, m | derived | — | Never assert it from a datasheet |
| `cell_size` | float, m | 0.10 | 0.05–0.50 | Finer grids raise noise per cell without adding information |
| `min_area_m2` | float | 5.0 | 1–50 | Suppresses chance threshold crossings |
| M3C2 `normal_scale` | float, m | 1.0 | 0.3–5.0 | Scale at which the surface normal is estimated |
| M3C2 `projection_scale` | float, m | 0.5 | 0.2–2.0 | Cylinder radius for averaging along the normal |

## Verification and output inspection

The strongest check is one the data provides for free: the stable set should show no change after processing.

```python
import numpy as np


def verify_stable_shows_nothing(diff: np.ndarray, stable_mask: np.ndarray,
                                limit: float, tol: float = 0.02) -> dict:
    """Stable ground must come out clean, or the pipeline is reporting noise."""
    s = diff[stable_mask & np.isfinite(diff)]
    exceed = float(np.count_nonzero(np.abs(s) > limit) / max(s.size, 1))
    bias = float(np.median(s))

    problems = []
    if exceed > 0.05:
        problems.append(f"{exceed:.1%} of stable cells exceed the limit — "
                        "the limit is too tight or the registration failed")
    if abs(bias) > tol:
        problems.append(f"stable ground shows a {bias:+.3f} m offset after "
                        "co-registration — check the vertical datum")
    return {"stable_exceed_fraction": exceed, "stable_bias_m": bias,
            "problems": problems}
```

By construction about five percent of stable cells should exceed a 95 % limit. Substantially more means something is unaccounted for; substantially fewer means the limit is conservative and real change is being suppressed. Both are worth knowing before the map is published.

<svg viewBox="0 0 880 458" role="img" aria-labelledby="cdchain-t cdchain-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cdchain-t">The error chain a change figure inherits</title>
  <desc id="cdchain-d">Four stages are stacked, each contributing error to the final change figure. Capture contributes the two epochs' own survey accuracy. Registration contributes the residual after aligning the epochs to each other. Surfacing contributes gridding and interpolation error. Differencing contributes nothing new but propagates all three. A note states that the detection limit is derived from the accumulated total, so a change smaller than it is not a measurement regardless of how clearly it appears in the raster.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="458" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">capture</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">each epoch's own survey accuracy, from its checkpoints</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">registration</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">the residual after aligning the two epochs to each other</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">surfacing</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">gridding and interpolation error, worst where coverage was sparse</text>
  <rect x="60" y="314" width="760" height="74" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="94" y="342" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">differencing</text>
  <text x="94" y="366" text-anchor="start" font-size="11.5" fill="var(--text)">adds nothing new, and propagates all three</text>
  <text x="440" y="426" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A change smaller than the accumulated total is not a measurement, however clear it looks.</text>
</svg>

*Figure 3 — Every change figure carries this chain with it.*

## Troubleshooting

**The whole site shows uniform change.**
A datum or georeferencing offset, not movement. Check the median difference over stable ground before anything else; co-registration should remove it.

**Change appears as paired gain and loss on opposite slopes.**
A horizontal misalignment between epochs. The pattern is a dipole and sums to near zero. Re-run the registration with a tighter correspondence distance.

**The change map is entirely coloured.**
No detection limit was applied, or it was asserted rather than measured. Derive it from the stable residual.

**A vertical face shows no change after a visible rockfall.**
A DEM of difference measures only the vertical component. Use a cloud-to-cloud distance along the surface normal.

**The registration reports excellent fitness and the result is wrong.**
The stable set probably included ground that moved, so the transform absorbed real change. Shrink the stable set to surfaces the site can confirm.

**Change is reported where vegetation grew.**
Expected, and usually not what the client means by change. Filter both epochs to ground and structures before differencing, using the classes from the classification stage.

## Related

- [Computing DEM of Difference Rasters in Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/computing-dem-of-difference-rasters-in-python/)
- [Separating Real Change from Noise with Detection Limits](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/separating-real-change-from-noise-with-detection-limits/)
- [Computing M3C2 Distances on Drone Point Clouds](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/computing-m3c2-distances-on-drone-point-clouds/)
- [Aligning Two Epochs with ICP Before Differencing](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/aligning-two-epochs-with-icp-before-differencing/)
- [Reconciling Volume Differences Between Flights](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/reconciling-volume-differences-between-flights/)

← [Point Cloud Processing & 3D Deliverables](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {"@type": "Question", "name": "Why does a change map show movement across the whole site?", "acceptedAnswer": {"@type": "Answer", "text": "A georeferencing or vertical datum offset between the two epochs is being read as movement. Measure the median difference over stable ground and co-register before differencing."}},
    {"@type": "Question", "name": "Should the epochs be co-registered on the whole site?", "acceptedAnswer": {"@type": "Answer", "text": "No. Fitting on everything lets real change pull the transform, which under-reports exactly the movement being watched for. Register on stable ground only."}},
    {"@type": "Question", "name": "Why does a vertical quarry face show no change after a rockfall?", "acceptedAnswer": {"@type": "Answer", "text": "A DEM of difference measures only the vertical component of change, which is zero on a vertical surface however much material moved. Use a cloud-to-cloud distance measured along the local surface normal."}},
    {"@type": "Question", "name": "Where should the detection limit come from?", "acceptedAnswer": {"@type": "Answer", "text": "From the residual disagreement of the two surveys over stable ground, not from a sensor datasheet. Publish the limit and the number of stable cells it was measured from alongside the map."}}
  ]
}
</script>
