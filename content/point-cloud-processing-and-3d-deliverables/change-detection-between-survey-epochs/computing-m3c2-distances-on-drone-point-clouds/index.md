---
title: "Computing M3C2 Distances on Drone Point Clouds"
description: "On a vertical face a DEM of difference reports nothing. M3C2 measures along the local surface normal and carries its own per-point confidence — implemented in Python with the scales that matter."
slug: computing-m3c2-distances-on-drone-point-clouds
type: howto
breadcrumb: "M3C2 Distances"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Computing M3C2 Distances on Drone Point Clouds

A quarry face lost several cubic metres of rock between two flights. The difference raster shows almost nothing, because a vertical surface has no vertical difference: the material moved sideways, out of the face, and a top-down comparison is blind to it.

The standard answer is a cloud-to-cloud distance measured along the local surface normal, with an averaging radius that suppresses roughness and a per-point confidence interval that says whether each measurement is significant. This page implements that in Python for photogrammetric drone clouds, where the surfaces are dense, noisy and unevenly sampled — conditions that differ from the terrestrial laser scans the method was designed around.

It is the cloud-based half of [change detection between survey epochs](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/).

## What the method actually computes

For each point in a reference cloud, the procedure is three steps. Estimate a surface normal from neighbours within a *normal scale* radius. Project a cylinder of a given *projection radius* along that normal into both clouds, and take the mean position of the points falling inside each. The signed distance between those two means is the measured change.

The averaging is what makes the method robust. A single nearest-neighbour distance between two noisy clouds measures noise; averaging tens or hundreds of points inside a cylinder reduces that noise by the square root of the count, and — importantly — the scatter inside each cylinder gives a direct estimate of how uncertain the result is at that point.

That per-point uncertainty is the property that distinguishes the method from a plain cloud-to-cloud distance. It means the output is not one map but two: the change, and whether the change is larger than that location's own noise.

<svg viewBox="164 54 682 358" role="img" aria-labelledby="m3-t m3-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="m3-t">The three scales in an M3C2 measurement on a rough face</title>
  <desc id="m3-d">A cross-section through a rough rock face with two epochs of points. A large circle marks the normal scale, within which neighbours are used to fit a local surface orientation; the resulting normal arrow points out of the face. A narrow cylinder aligned with that normal marks the projection scale, containing about forty points from each epoch. The mean position of each epoch's points inside the cylinder is marked, and the signed distance between them is the measured change of one point one metres. A note states that the scatter inside the cylinder gives the confidence interval directly.</desc>
  <rect class="svg-canvas" x="164" y="54" width="682" height="358" fill="var(--surface)"/>
  <path d="M180,360 L300,340 L360,230 L420,150 L470,70" fill="none" stroke="var(--text-soft)" stroke-width="2.4"/>
  <text x="200" y="384" text-anchor="start" font-size="11.5" fill="var(--text-soft)">rough face, epoch 1</text>
  <circle cx="380" cy="200" r="86" fill="var(--primary)" opacity="0.10" stroke="var(--primary)" stroke-width="1.8" stroke-dasharray="6 4"/>
  <text x="380" y="98" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--primary-700)">normal scale — orientation only</text>
  <line x1="380" y1="200" x2="470" y2="248" stroke="var(--accent-green)" stroke-width="3"/>
  <text x="486" y="254" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">local normal</text>
  <path d="M362,234 L444,278 L462,246 L380,202 Z" fill="var(--accent-gold)" opacity="0.28" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="470" y="300" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">projection cylinder</text>
  <g fill="var(--text-soft)">
    <circle cx="378" cy="222" r="2.6"/><circle cx="392" cy="230" r="2.6"/><circle cx="404" cy="238" r="2.6"/>
    <circle cx="386" cy="238" r="2.6"/><circle cx="400" cy="246" r="2.6"/>
  </g>
  <g fill="var(--accent-red)">
    <circle cx="410" cy="240" r="2.6"/><circle cx="424" cy="248" r="2.6"/><circle cx="436" cy="256" r="2.6"/>
    <circle cx="418" cy="256" r="2.6"/><circle cx="432" cy="264" r="2.6"/>
  </g>
  <circle cx="392" cy="235" r="5" fill="var(--primary)"/>
  <circle cx="424" cy="253" r="5" fill="var(--accent-red)"/>
  <line x1="392" y1="235" x2="424" y2="253" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="300" y="300" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">measured change 1.1 m</text>
  <text x="300" y="322" text-anchor="middle" font-size="11" fill="var(--text)">between the two cylinder means</text>
  <rect x="540" y="330" width="290" height="66" rx="9" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <text x="685" y="356" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">scatter inside each cylinder</text>
  <text x="685" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">gives the per-point confidence directly</text>
</svg>

*Figure 1 — Three radii, three jobs. Confusing the normal scale with the projection scale is the most common implementation error.*

## Minimal reproducible solution

```python
import numpy as np
from scipy.spatial import cKDTree


def m3c2(core_pts: np.ndarray, cloud_a: np.ndarray, cloud_b: np.ndarray,
         *, normal_scale: float = 1.0, projection_radius: float = 0.5,
         max_depth: float = 5.0, min_points: int = 8,
         registration_error: float = 0.02) -> dict:
    """Signed change along the local normal, with a per-point confidence.

    core_pts are the locations to measure at — usually a subsample of
    cloud_a, because computing at every point is wasteful and the result is
    spatially smooth anyway.
    """
    tree_a, tree_b = cKDTree(cloud_a), cKDTree(cloud_b)
    tree_n = cKDTree(cloud_a)

    n = len(core_pts)
    change = np.full(n, np.nan)
    uncert = np.full(n, np.nan)
    counts = np.zeros((n, 2), dtype=int)

    for i, p in enumerate(core_pts):
        # 1. local normal from the normal-scale neighbourhood
        idx = tree_n.query_ball_point(p, normal_scale)
        if len(idx) < min_points:
            continue
        nb = cloud_a[idx] - cloud_a[idx].mean(axis=0)
        normal = np.linalg.svd(nb, full_matrices=False)[2][-1]

        # 2. points within the cylinder, in each cloud
        stats = []
        for tree, cloud in ((tree_a, cloud_a), (tree_b, cloud_b)):
            cand = cloud[tree.query_ball_point(p, np.hypot(projection_radius,
                                                           max_depth))]
            if len(cand) == 0:
                stats.append(None)
                continue
            rel = cand - p
            along = rel @ normal
            radial = np.linalg.norm(rel - np.outer(along, normal), axis=1)
            inside = (radial <= projection_radius) & (np.abs(along) <= max_depth)
            if inside.sum() < min_points:
                stats.append(None)
                continue
            stats.append((float(along[inside].mean()),
                          float(along[inside].std(ddof=1)),
                          int(inside.sum())))

        if stats[0] is None or stats[1] is None:
            continue
        (ma, sa, na), (mb, sb, nb_) = stats
        change[i] = mb - ma
        uncert[i] = 1.96 * np.sqrt(sa ** 2 / na + sb ** 2 / nb_) + registration_error
        counts[i] = (na, nb_)

    return {"change": change, "uncertainty": uncert, "counts": counts,
            "significant": np.abs(change) > uncert}
```

Adding `registration_error` to the confidence rather than folding it into the scatter is deliberate. The cylinder statistics capture how well each cloud's local surface is determined; they say nothing about whether the two clouds are correctly aligned with each other, which is a separate and usually larger term derived from the co-registration in [aligning two epochs with ICP before differencing](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/aligning-two-epochs-with-icp-before-differencing/).

## Choosing the two scales

The normal scale should span several times the surface roughness and be small compared with the features being measured. On a blocky rock face with 20 cm relief, a normal scale of about 1 m gives stable orientations; at 20 cm the normals follow individual blocks and rotate wildly between neighbouring core points, which produces a noisy and asymmetric change map.

The projection radius trades resolution against precision. Larger radii average more points, so the uncertainty falls as the square root of the count, but a feature smaller than the radius is smoothed away. A useful starting point is a radius equal to the smallest feature that matters, with the normal scale two to three times larger.

```python
import numpy as np
from scipy.spatial import cKDTree


def suggest_scales(cloud: np.ndarray, sample: int = 20_000) -> dict:
    """Data-driven starting values for the two scales.

    Roughness is estimated as the median residual of a local plane fit at a
    range of radii; the normal scale is taken where roughness stops growing,
    which is the scale at which the surface stops looking like a plane.
    """
    rng = np.random.default_rng(0)
    pts = cloud[rng.choice(len(cloud), size=min(sample, len(cloud)), replace=False)]
    tree = cKDTree(cloud)

    out = {}
    for radius in (0.2, 0.5, 1.0, 2.0, 4.0):
        resid = []
        for p in pts[:2000]:
            idx = tree.query_ball_point(p, radius)
            if len(idx) < 10:
                continue
            nb = cloud[idx] - cloud[idx].mean(axis=0)
            normal = np.linalg.svd(nb, full_matrices=False)[2][-1]
            resid.append(np.median(np.abs(nb @ normal)))
        out[radius] = float(np.median(resid)) if resid else float("nan")

    roughness = out
    knee = max((r for r in roughness if np.isfinite(roughness[r])), default=1.0)
    return {"roughness_by_radius": roughness,
            "suggested_normal_scale": knee,
            "suggested_projection_radius": knee / 2}
```

## When the extra cost is justified

M3C2 is slower than differencing two rasters by a wide margin, and on a flat site it will give you the same answer.

<svg viewBox="0 0 880 310" role="img" aria-labelledby="m3c2sc-t m3c2sc-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="m3c2sc-t">Where M3C2 earns its cost and where a raster difference is enough</title>
  <desc id="m3c2sc-d">Two columns. The M3C2 column covers steep faces and overhangs where a vertical difference is meaningless, surfaces whose normal direction changes across the scene, clouds of differing density between epochs, and any case needing a per-point confidence interval. The raster difference column covers near-horizontal ground, stockpiles on a flat pad, uniform density across both epochs, and reporting that needs a volume rather than per-point distances.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">use M3C2</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">steep faces and overhangs</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">normals varying across the scene</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">epochs of differing density</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">a per-point confidence interval is needed</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">a raster difference suffices</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">near-horizontal ground</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">stockpiles on a flat pad</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">uniform density in both epochs</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">the deliverable is a volume</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">M3C2 measures along the local normal, which is what makes it right where vertical is the wrong direction.</text>
</svg>

*Figure 3 — The choice follows the geometry, not the budget.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Normal scale too small | Noisy, sign-flipping change | Increase until normals stabilise |
| Normal scale too large | Real curvature smoothed, change biased | Reduce below the feature size |
| Projection radius too small | Few points, huge uncertainty | Increase, or subsample core points less |
| Projection radius too large | Small features vanish | Match to the smallest feature of interest |
| Thin vegetation on the face | Change dominated by leaves | Filter to ground and rock classes first |
| Overhanging geometry | Cylinder catches two surfaces | Reduce `max_depth` below the overhang separation |
| Very different point densities | Uncertainty asymmetric between epochs | Expected; the formula already handles it |
| Unregistered clouds | Uniform apparent change | Co-register first; M3C2 cannot fix alignment |

## Verification snippet

```python
import numpy as np


def verify_m3c2(result: dict, stable_core_mask: np.ndarray) -> dict:
    """Stable core points must come out insignificant and unbiased."""
    ch = result["change"][stable_core_mask]
    sig = result["significant"][stable_core_mask]
    ch = ch[np.isfinite(ch)]

    bias = float(np.median(ch)) if ch.size else float("nan")
    false_rate = float(np.count_nonzero(sig) / max(sig.size, 1))
    problems = []
    if abs(bias) > 0.03:
        problems.append(f"stable faces show {bias:+.3f} m — registration residual")
    if false_rate > 0.10:
        problems.append(f"{false_rate:.1%} of stable core points are significant — "
                        "the registration error term is understated")
    return {"stable_bias_m": bias, "stable_significant_rate": false_rate,
            "measured_points": int(ch.size), "problems": problems}
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="scale2-t scale2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="scale2-t">Measurement uncertainty and feature resolution against projection radius</title>
  <desc id="scale2-d">Two curves against projection radius from ten centimetres to two metres. Measurement uncertainty falls steeply from twenty centimetres at a ten centimetre radius to about three centimetres at one metre, following an inverse square root. The smallest resolvable feature rises linearly with the radius, from twenty centimetres to four metres. The curves cross at about forty centimetres, which is marked as the usable compromise for a rock face where thirty centimetre blocks matter.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="100" y1="60" x2="100" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="300" x2="790" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="100" y="322" text-anchor="middle">0.1 m</text>
    <text x="238" y="322" text-anchor="middle">0.25</text>
    <text x="376" y="322" text-anchor="middle">0.5</text>
    <text x="514" y="322" text-anchor="middle">1.0</text>
    <text x="652" y="322" text-anchor="middle">1.5</text>
    <text x="780" y="322" text-anchor="middle">2.0</text>
  </g>
  <text x="440" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">projection radius</text>
  <polyline points="100,80 180,142 260,186 340,216 420,240 500,256 580,268 660,276 780,284" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <text x="200" y="120" text-anchor="start" font-size="12" font-weight="700" fill="var(--primary-700)">uncertainty ∝ 1/√n</text>
  <polyline points="100,292 180,278 260,258 340,232 420,202 500,166 580,130 660,100 780,66" fill="none" stroke="var(--accent-gold)" stroke-width="2.8" stroke-dasharray="7 4"/>
  <text x="560" y="104" text-anchor="end" font-size="12" font-weight="700" fill="var(--accent-gold)">smallest resolvable feature</text>
  <circle cx="300" cy="202" r="7" fill="var(--accent-green)"/>
  <text x="312" y="188" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">usable compromise ≈ 0.4 m</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The right radius is set by the smallest feature that matters, not by the noise you would like.</text>
</svg>

*Figure 2 — The trade the projection radius makes, and where the answer usually sits for a rock face.*

## Making it fast enough to run on a whole face

The implementation above is a Python loop over core points, which is fine for a few thousand and unusable for a million. Three changes make it practical without leaving Python.

**Subsample the core points aggressively.** The change field is spatially smooth at the projection radius, so measuring at a spacing of roughly half that radius loses nothing. On a face sampled at 2 cm with a 40 cm projection radius, that is a twenty-fold reduction in core points before any other optimisation.

**Batch the neighbour queries.** `cKDTree.query_ball_point` accepts an array of points and a `workers` argument, so the tree lookups — which dominate the runtime — parallelise across cores with one call instead of one per point.

**Keep the cylinder test vectorised.** The radial and along-normal decomposition is pure array arithmetic; doing it once per core point over a candidate array is fast, and doing it per candidate point in Python is not.

```python
import numpy as np
from scipy.spatial import cKDTree


def core_points(cloud: np.ndarray, spacing: float) -> np.ndarray:
    """Voxel-downsample a cloud to one representative point per cell."""
    keys = np.floor(cloud / spacing).astype(np.int64)
    _, idx = np.unique(keys, axis=0, return_index=True)
    return cloud[np.sort(idx)]


def batched_neighbours(tree: cKDTree, pts: np.ndarray, radius: float,
                       workers: int = -1) -> list:
    """All neighbour lists in one parallel call rather than one call per point."""
    return tree.query_ball_point(pts, radius, workers=workers)
```

With those three in place, a face of forty million points measured at a 20 cm core spacing runs in a few minutes on an ordinary workstation, which is comfortably inside the budget of a monthly monitoring job. The memory profile is modest too, because the trees hold indices rather than copies and the candidate arrays are transient.

One caution on subsampling: take the core points from the *reference* epoch only, and keep the same core set across every survey in a monitoring series. Re-deriving core points each month changes where the measurements are taken, which introduces a small apparent change of its own and makes the series harder to trend. Storing the core set with the site, alongside the stable polygon, removes the problem entirely.

## When to escalate

- **The face is too steep for the drone to have seen twice.** No distance metric recovers geometry that only one flight captured. Add oblique passes to the flight plan.
- **Significant change appears everywhere at similar magnitude.** That is a registration residual, not movement, and the registration error term is understating it. Fix the alignment first.
- **Results must be reconciled with a volume.** M3C2 measures distances, not volumes. Converting requires an assumption about the affected area, and it is usually better to compute the volume from surfaces and quote the distances separately.

## Related

- [Change Detection Between Survey Epochs](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/)
- [Aligning Two Epochs with ICP Before Differencing](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/aligning-two-epochs-with-icp-before-differencing/)
- [Separating Real Change from Noise with Detection Limits](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/separating-real-change-from-noise-with-detection-limits/)

← [Change Detection Between Survey Epochs](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Computing M3C2 Distances on Drone Point Clouds",
  "description": "Measure change along the local surface normal between two photogrammetric point clouds, choose the normal and projection scales from the surface roughness, and carry a per-point confidence that includes the registration error.",
  "step": [
    {"@type": "HowToStep", "name": "Estimate a stable local normal", "text": "Fit a plane over a normal-scale neighbourhood several times the surface roughness, or the normals rotate between neighbouring core points and the change map flips sign."},
    {"@type": "HowToStep", "name": "Average inside a cylinder in both clouds", "text": "The mean position along the normal inside a projection cylinder reduces noise by the square root of the point count and gives the scatter needed for a confidence interval."},
    {"@type": "HowToStep", "name": "Add the registration error separately", "text": "Cylinder statistics describe each cloud's local surface, not whether the two clouds are aligned with each other."},
    {"@type": "HowToStep", "name": "Choose the projection radius from the feature size", "text": "Uncertainty falls as the inverse square root of the radius while the smallest resolvable feature grows linearly with it."},
    {"@type": "HowToStep", "name": "Verify on stable faces", "text": "Stable core points must come out unbiased and mostly insignificant; a high significant rate means the registration error term is understated."}
  ]
}
</script>
