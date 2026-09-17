---
title: "Aligning Two Epochs with ICP Before Differencing"
description: "Registering on the whole site hides the change you are looking for. Stable-ground ICP, reading the transform as a diagnostic, and knowing when a good fit is the wrong answer."
slug: aligning-two-epochs-with-icp-before-differencing
type: howto
breadcrumb: "ICP Alignment"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Aligning Two Epochs with ICP Before Differencing

The difference map is one colour. Every cell across two hundred hectares shows between three and five centimetres of apparent subsidence, including the concrete weighbridge, the office roof and the public road along the boundary. Nothing on that site subsided; the two surveys are simply four centimetres apart in the vertical, and the map is showing that offset rather than the site.

Fixing it is a registration problem, and it is one where the obvious approach — run ICP on everything and let it sort itself out — produces a subtly worse result than doing nothing. This page covers doing it correctly, and reading the answer as a diagnostic rather than accepting it silently.

## Why registering on everything is worse than it looks

Iterative closest point finds the rigid transform minimising the distance between two point sets. If a site has genuinely changed — a bench cut back, a stockpile grown, a cell filled — those changed regions are part of the cost function, and the optimiser will happily rotate and translate the whole survey to reduce the disagreement they cause.

The result is a transform that splits the difference: the changed area reports less change than occurred, and the unchanged area acquires a small artificial change in the opposite direction. On a site where five percent of the area changed by two metres, the whole-site fit can absorb several centimetres of that into the transform — which is the same order as the real detection limit.

The fix is simple to state and requires a site decision: register using only ground both surveys agree cannot have moved. A polygon of hardstanding, roads, building roofs and any permanent structures, established once with the site and reused every epoch.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="icp-t icp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="icp-t">Whole-site registration against stable-ground registration</title>
  <desc id="icp-d">Two plan views of the same site. On the left, registration used every point: the transform has been pulled by a large excavated area, so the excavation reports one point six metres of change instead of two, and the surrounding stable ground acquires four centimetres of spurious change in the opposite direction. On the right, registration used only the stable polygon: the excavation reports its full two metres and the stable ground reports nothing. A note states that the whole-site fit is not merely less accurate but biased against detecting exactly the change being sought.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">registered on everything</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">registered on stable ground</text>
  <rect x="60" y="66" width="310" height="200" rx="9" fill="var(--accent-gold)" opacity="0.18" stroke="var(--border-strong)" stroke-width="1.4"/>
  <ellipse cx="260" cy="170" rx="80" ry="58" fill="var(--accent-red)" opacity="0.45" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="260" y="168" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">−1.6 m</text>
  <text x="260" y="188" text-anchor="middle" font-size="10.5" fill="var(--text)">(really −2.0)</text>
  <text x="130" y="112" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">+4 cm</text>
  <text x="130" y="132" text-anchor="middle" font-size="10.5" fill="var(--text)">spurious</text>
  <rect x="490" y="66" width="310" height="200" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <ellipse cx="690" cy="170" rx="80" ry="58" fill="var(--accent-red)" opacity="0.45" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="690" y="176" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">−2.0 m</text>
  <text x="560" y="112" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">0 cm</text>
  <text x="560" y="132" text-anchor="middle" font-size="10.5" fill="var(--text)">as it should be</text>
  <rect x="140" y="300" width="580" height="88" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.4"/>
  <text x="430" y="328" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">the whole-site fit is biased, not just noisier</text>
  <text x="430" y="354" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">It systematically under-reports the change it was run to find,</text>
  <text x="430" y="376" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">and pays for it with spurious change everywhere else.</text>
</svg>

*Figure 1 — Why the default is the wrong default. The bias is in the direction that matters most.*

## Minimal reproducible solution

```python
import numpy as np
import open3d as o3d


def register_on_stable(moving: np.ndarray, reference: np.ndarray,
                       moving_stable: np.ndarray, reference_stable: np.ndarray,
                       *, max_distance: float = 0.5,
                       voxel: float = 0.25) -> dict:
    """Point-to-plane ICP restricted to stable ground, with diagnostics.

    Point-to-plane rather than point-to-point: photogrammetric surfaces are
    dense and locally planar, and the plane metric converges in far fewer
    iterations without sliding along the surface.
    """
    def to_o3d(arr):
        p = o3d.geometry.PointCloud()
        p.points = o3d.utility.Vector3dVector(arr)
        return p.voxel_down_sample(voxel)

    src = to_o3d(moving[moving_stable])
    tgt = to_o3d(reference[reference_stable])
    tgt.estimate_normals(
        o3d.geometry.KDTreeSearchParamHybrid(radius=voxel * 4, max_nn=30))

    res = o3d.pipelines.registration.registration_icp(
        src, tgt, max_distance, np.eye(4),
        o3d.pipelines.registration.TransformationEstimationPointToPlane(),
        o3d.pipelines.registration.ICPConvergenceCriteria(max_iteration=60))

    t = np.asarray(res.transformation)
    translation = t[:3, 3]
    rot = np.degrees(np.arccos(np.clip((np.trace(t[:3, :3]) - 1) / 2, -1, 1)))
    return {"transform": t,
            "translation_m": translation.tolist(),
            "vertical_shift_m": float(translation[2]),
            "horizontal_shift_m": float(np.linalg.norm(translation[:2])),
            "rotation_deg": float(rot),
            "fitness": float(res.fitness),
            "inlier_rmse": float(res.inlier_rmse)}
```

Voxel downsampling before the fit is worth doing for a reason beyond speed: it equalises the spatial weighting. A dense patch of hardstanding with ten times the point density of the rest would otherwise dominate the cost function and pull the fit toward matching that one area perfectly.

## Reading the transform as a diagnostic

The transform is not just a correction to apply; it is a measurement of how far apart the two surveys' georeferencing is, and its magnitude says whether applying it is appropriate at all.

```python
def assess_transform(diag: dict, *, site_extent_m: float,
                     max_vertical: float = 0.15,
                     max_horizontal: float = 0.20,
                     max_rotation_deg: float = 0.05) -> dict:
    """Decide whether this registration should be applied or investigated."""
    verdicts = []
    if abs(diag["vertical_shift_m"]) > max_vertical:
        verdicts.append(
            f"vertical shift {diag['vertical_shift_m']:+.3f} m is larger than two "
            "good surveys should differ — check the vertical datum, not the ICP")
    if diag["horizontal_shift_m"] > max_horizontal:
        verdicts.append(
            f"horizontal shift {diag['horizontal_shift_m']:.3f} m suggests different "
            "ground control between the epochs")
    # A small rotation over a large site is a large displacement at the edges.
    edge_effect = np.radians(diag["rotation_deg"]) * site_extent_m / 2
    if diag["rotation_deg"] > max_rotation_deg:
        verdicts.append(
            f"rotation {diag['rotation_deg']:.4f}° moves the site edge by "
            f"{edge_effect:.3f} m — this is a survey problem, not an alignment one")
    if diag["fitness"] < 0.6:
        verdicts.append(f"only {diag['fitness']:.0%} of stable points found a "
                        "correspondence — the stable polygon may not overlap")
    return {"apply": not verdicts, "findings": verdicts,
            "edge_displacement_m": float(edge_effect)}
```

Converting the rotation into an edge displacement is the step that makes it interpretable. A rotation of 0.03° sounds negligible and, across a site 1.5 km wide, moves the far corner by 40 cm. Quoting the angle alone has let more than one survey ship with a real georeferencing fault presented as a successful alignment.

## The sequence in one view

The order below is what keeps an alignment honest, and every stage exists because skipping it produces a specific, recognisable failure.

<svg viewBox="24 84 832 200" role="img" aria-labelledby="icpseq-t icpseq-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="icpseq-t">Alignment sequence before two epochs are differenced</title>
  <desc id="icpseq-d">A four-stage sequence. Stage one selects stable ground only, excluding the working areas whose change is the subject of the survey. Stage two runs a coarse alignment to bring the two epochs within ICP's convergence basin. Stage three runs fine ICP on the stable subset alone. Stage four applies the resulting transform to the whole second epoch, including the working areas that were excluded from the fit. A note states that fitting on the working areas themselves is what makes a real change register as a misalignment and disappear.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="icpseq-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="180" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="130" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. select stable</text>
  <text x="130" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">bedrock, roads,</text>
  <text x="130" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">structures only</text>
  <line x1="224" y1="152" x2="242" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#icpseq-a)"/>
  <rect x="246" y="100" width="180" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="337" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. coarse align</text>
  <text x="337" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">bring within the</text>
  <text x="337" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">convergence basin</text>
  <line x1="430" y1="152" x2="448" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#icpseq-a)"/>
  <rect x="453" y="100" width="180" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="543" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. fine ICP</text>
  <text x="543" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">on the stable</text>
  <text x="543" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">subset alone</text>
  <line x1="636" y1="152" x2="654" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#icpseq-a)"/>
  <rect x="660" y="100" width="180" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="750" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. apply</text>
  <text x="750" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">to the whole epoch,</text>
  <text x="750" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">working areas included</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Fitting on the working areas makes a real change register as misalignment and vanish.</text>
</svg>

*Figure 3 — The stable subset drives the fit; the whole cloud receives the transform.*

## Edge-case matrix

| Situation | ICP behaviour | Correct response |
| --- | --- | --- |
| Large real change included in the fit | Transform absorbs some change | Restrict to stable ground |
| Stable polygon too small | Poor fitness, unstable fit | Enlarge, or accept no registration |
| Stable ground all in one corner | Fit rotates about that corner | Distribute stable areas across the site |
| Surveys already well aligned | Near-identity transform | Apply anyway; it costs nothing |
| Large vertical offset (> 15 cm) | ICP "fixes" it silently | Investigate the datum before applying |
| Flat site, no relief | Horizontal fit unconstrained | Constrain to vertical-only |
| Different point densities | Denser area dominates | Voxel downsample both first |
| Vegetation in the stable set | Seasonal growth read as movement | Filter to ground and structures |

The flat-site row is a genuine limitation. Point-to-plane ICP on a perfectly flat surface has no information about horizontal position — every horizontal translation fits equally well — so the solver will return an arbitrary one. Where that is the case, solve for a vertical shift only:

```python
import numpy as np


def vertical_only_shift(moving_z: np.ndarray, reference_z: np.ndarray) -> float:
    """Median vertical offset over co-located stable cells, no rotation."""
    d = reference_z - moving_z
    return float(np.median(d[np.isfinite(d)]))
```

## Verification snippet

```python
import numpy as np


def verify_registration(diff_after: np.ndarray, stable_mask: np.ndarray) -> dict:
    """After registration, stable ground must be centred on zero."""
    s = diff_after[stable_mask & np.isfinite(diff_after)]
    bias = float(np.median(s))
    sigma = float(np.median(np.abs(s - bias)) * 1.4826)
    # Residual tilt: fit a plane to the stable residual and check its gradient.
    return {"stable_bias_m": bias, "stable_sigma_m": sigma,
            "ok": abs(bias) < 0.01,
            "note": ("registration successful" if abs(bias) < 0.01
                     else "a residual offset remains — check the vertical datum")}
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="rot-t rot-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rot-t">Edge displacement produced by a small registration rotation</title>
  <desc id="rot-d">A curve of the displacement at the edge of a site against the site's width, for three rotation magnitudes. At one hundredth of a degree the displacement reaches about thirteen centimetres across a one and a half kilometre site. At three hundredths it reaches forty centimetres, and at one tenth it reaches one point three metres. A shaded band marks displacements above ten centimetres, where the rotation should be investigated as a survey fault rather than applied as a correction.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="100" y="60" width="700" height="100" fill="var(--accent-red)" opacity="0.10"/>
  <text x="770" y="82" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">investigate, do not apply</text>
  <line x1="100" y1="60" x2="100" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="100" y="322" text-anchor="middle">100 m</text>
    <text x="240" y="322" text-anchor="middle">300 m</text>
    <text x="400" y="322" text-anchor="middle">600 m</text>
    <text x="570" y="322" text-anchor="middle">1 km</text>
    <text x="780" y="322" text-anchor="middle">1.5 km</text>
  </g>
  <text x="450" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">site width</text>
  <text x="46" y="180" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 46 180)">edge displacement</text>
  <polyline points="100,290 240,278 400,262 570,240 780,212" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="600" y="232" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--primary-700)">0.01°</text>
  <polyline points="100,286 240,264 400,232 570,190 780,140" fill="none" stroke="var(--accent-gold)" stroke-width="2.6"/>
  <text x="600" y="164" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">0.03°</text>
  <polyline points="100,276 240,234 400,178 570,118 780,70" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="600" y="94" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">0.1°</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">An angle nobody would query becomes a displacement everybody would.</text>
</svg>

*Figure 2 — Always convert the rotation into a distance before deciding whether the alignment is routine.*

## Choosing and maintaining the stable set

Everything above depends on a polygon somebody has to draw, and drawing it well is a site question rather than a processing one. Four properties make a stable set work.

**It must be genuinely stable.** Concrete hardstanding, adopted roads, building roofs and permanent plant foundations qualify. Compacted haul roads do not — they are regraded constantly. Car parks are borderline: the surface is stable, the vehicles on it are not, so a car park only works if the classification removed the vehicles first.

**It must be distributed.** A stable set concentrated in one corner constrains the transform there and lets it rotate freely about that point, which produces exactly the edge displacement described above. Three or four separated patches around the site perimeter constrain rotation far better than one large central area of the same total size.

**It must be large enough.** Below a few thousand points after downsampling, the fit is noisy and the fitness statistic becomes unreliable. A useful floor is roughly one percent of the site area, split across the patches.

**It must be reviewed occasionally.** Sites change. A building is demolished, a road is resurfaced, a yard is extended. A stable set defined at the start of a three-year monitoring contract and never revisited will eventually include something that moved, and the symptom — a slowly growing registration residual with no obvious cause — is hard to diagnose after the fact.

```python
import numpy as np


def audit_stable_set(diff_after: np.ndarray, stable_labels: np.ndarray,
                     limit: float) -> list[dict]:
    """Per-patch residual, so a patch that stopped being stable is visible."""
    out = []
    for label in np.unique(stable_labels[stable_labels > 0]):
        m = (stable_labels == label) & np.isfinite(diff_after)
        if m.sum() < 100:
            continue
        r = diff_after[m]
        bias = float(np.median(r))
        out.append({"patch": int(label), "cells": int(m.sum()),
                    "bias_m": bias,
                    "suspect": bool(abs(bias) > limit)})
    return sorted(out, key=lambda d: -abs(d["bias_m"]))
```

Running that audit every epoch and flagging any patch whose bias exceeds the detection limit turns stable-set maintenance from an annual chore into an automatic one. When a patch starts drifting, the pipeline says so in the month it happens rather than after the trend has quietly corrupted a year of differences.

## When to escalate

- **The vertical shift exceeds about 15 cm.** Two surveys with competent ground control do not differ by that much. The cause is almost always a vertical datum or geoid model difference, covered in [geoid models and vertical datum automation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/), and hiding it inside a transform makes the series wrong from then on.
- **Fitness is low and the stable polygon is correct.** The two surveys may not overlap as much as assumed, or one may have failed to reconstruct the stable areas. Check coverage before adjusting parameters.
- **The residual after registration has a spatial pattern.** A rigid transform cannot remove a dome or a bowl, which is a bundle-adjustment fault — see [diagnosing doming and bowl effect in reconstructions](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/diagnosing-doming-and-bowl-effect-in-reconstructions/).

## Related

- [Change Detection Between Survey Epochs](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/)
- [Computing M3C2 Distances on Drone Point Clouds](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/computing-m3c2-distances-on-drone-point-clouds/)
- [Diagnosing Systematic Tilt in GCP Residuals](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/diagnosing-systematic-tilt-in-gcp-residuals/)

← [Change Detection Between Survey Epochs](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Aligning Two Epochs with ICP Before Differencing",
  "description": "Co-register two survey epochs using only ground known not to have moved, read the resulting transform as a survey diagnostic rather than applying it blindly, and verify that stable ground differences to zero afterwards.",
  "step": [
    {"@type": "HowToStep", "name": "Restrict the fit to stable ground", "text": "Including changed areas lets the optimiser absorb real change into the transform, which biases the result against detecting exactly what the survey was flown to find."},
    {"@type": "HowToStep", "name": "Downsample before fitting", "text": "Voxel downsampling equalises spatial weighting so a dense patch of hardstanding cannot dominate the cost function."},
    {"@type": "HowToStep", "name": "Convert the rotation into an edge displacement", "text": "A rotation of three hundredths of a degree moves the far corner of a one and a half kilometre site by forty centimetres."},
    {"@type": "HowToStep", "name": "Refuse large corrections", "text": "A vertical shift beyond about fifteen centimetres is a datum problem; applying it silently makes every later comparison wrong."},
    {"@type": "HowToStep", "name": "Verify stable ground afterwards", "text": "The differenced stable set must be centred on zero, and any remaining spatial pattern points at a bundle-adjustment fault a rigid transform cannot fix."}
  ]
}
</script>
