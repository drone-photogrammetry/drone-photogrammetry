---
title: "Splitting Control and Checkpoints Without Bias"
description: "A random split over a dozen points clusters more often than intuition suggests. Spatial stratification, guaranteeing coverage in both sets, and cross-validation when points are scarce."
slug: splitting-control-and-checkpoints-without-bias
type: howto
breadcrumb: "Splitting the Sets"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Splitting Control and Checkpoints Without Bias

Twelve control points, four held out at random as checkpoints, and all four landed in the western half of the site. The adjustment is now unconstrained in the west and the accuracy measurement says nothing about the east. The split was random, which felt fair, and it produced a result that is biased in both directions at once.

Random splitting works when the sample is large. Survey control sets are small, and over a dozen points a clustered draw is not unlikely — it is the most common single outcome. This page covers splitting deliberately, guaranteeing coverage on both sides, and the alternative when there are too few points to split at all. It supports [checkpoint-based accuracy validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/).

## What a bad split costs

Two failures follow from clustering, and they are not symmetric.

**Clustered checkpoints** measure accuracy where they are and say nothing elsewhere. The survey's accuracy statement is then a statement about one part of a site, which is misleading rather than merely incomplete.

**Clustered control** leaves part of the survey unconstrained, and the deformation modes that constraint would have suppressed — doming, tilt — reappear there. The checkpoints then correctly report poor accuracy in that area, and the cause is the split rather than the survey.

Both are avoidable by making coverage a requirement of the split rather than an outcome of it.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="split-t split-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="split-t">A clustered random split against a spatially stratified one</title>
  <desc id="split-d">Two plan views of the same twelve control points over a site. In the random split, all four checkpoints landed in the western half, leaving the west unconstrained and the east unmeasured. In the stratified split, the site is divided into four cells and one checkpoint is drawn from each, so both sets span the site and every cell retains at least two control points. A note records that over a dozen points a clustered draw is the most common single outcome of a random split.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">random split</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">stratified split</text>
  <rect x="60" y="70" width="310" height="200" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g fill="var(--accent-red)">
    <circle cx="100" cy="110" r="7"/><circle cx="140" cy="160" r="7"/>
    <circle cx="110" cy="210" r="7"/><circle cx="165" cy="120" r="7"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="230" cy="105" r="6"/><circle cx="280" cy="140" r="6"/><circle cx="330" cy="110" r="6"/>
    <circle cx="245" cy="190" r="6"/><circle cx="300" cy="225" r="6"/><circle cx="340" cy="180" r="6"/>
    <circle cx="200" cy="245" r="6"/><circle cx="270" cy="85" r="6"/>
  </g>
  <text x="130" y="292" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-red)">unconstrained</text>
  <text x="285" y="292" text-anchor="middle" font-size="11" fill="var(--text)">unmeasured</text>
  <rect x="490" y="70" width="310" height="200" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g stroke="var(--border)" stroke-width="1.2" stroke-dasharray="4 4">
    <line x1="645" y1="70" x2="645" y2="270"/>
    <line x1="490" y1="170" x2="800" y2="170"/>
  </g>
  <g fill="var(--accent-red)">
    <circle cx="540" cy="120" r="7"/><circle cx="700" cy="112" r="7"/>
    <circle cx="560" cy="230" r="7"/><circle cx="730" cy="222" r="7"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="590" cy="100" r="6"/><circle cx="610" cy="145" r="6"/>
    <circle cx="760" cy="140" r="6"/><circle cx="670" cy="95" r="6"/>
    <circle cx="520" cy="200" r="6"/><circle cx="610" cy="245" r="6"/>
    <circle cx="690" cy="195" r="6"/><circle cx="775" cy="250" r="6"/>
  </g>
  <text x="645" y="292" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">both sets span the site; every cell keeps control</text>
  <text x="430" y="346" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Over a dozen points, the clustered draw is the most common single outcome.</text>
  <text x="430" y="374" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why coverage should be a requirement of the split, not an outcome of it.</text>
</svg>

*Figure 1 — The same points, two splits, and two different surveys.*

## Minimal reproducible solution

```python
import numpy as np


def stratified_split(positions_xy: np.ndarray, *, checkpoint_fraction: float = 0.3,
                     min_control_per_cell: int = 1, seed: int = 0) -> dict:
    """Split so both sets span the site and no cell loses its control.

    Cells are formed from quantiles rather than a regular grid, so an
    irregular site or an uneven point distribution still yields cells with
    comparable populations.
    """
    xy = np.asarray(positions_xy, dtype=float)
    rng = np.random.default_rng(seed)
    n = len(xy)
    if n < 6:
        return {"note": "too few points to split; use cross-validation instead"}

    cells = max(int(np.floor(np.sqrt(n / 3))), 1)
    x_edges = np.quantile(xy[:, 0], np.linspace(0, 1, cells + 1))[1:-1]
    y_edges = np.quantile(xy[:, 1], np.linspace(0, 1, cells + 1))[1:-1]
    key = (np.digitize(xy[:, 0], x_edges) * cells
           + np.digitize(xy[:, 1], y_edges))

    control, checkpoints = [], []
    for cell in np.unique(key):
        members = np.flatnonzero(key == cell)
        rng.shuffle(members)
        take = int(round(len(members) * checkpoint_fraction))
        take = min(take, max(len(members) - min_control_per_cell, 0))
        checkpoints.extend(members[:take].tolist())
        control.extend(members[take:].tolist())

    return {"control": sorted(control), "checkpoints": sorted(checkpoints),
            "cells": int(len(np.unique(key))), "seed": seed,
            "control_count": len(control), "checkpoint_count": len(checkpoints)}
```

Recording the seed is what makes a split reproducible, and reproducibility matters here because the accuracy statement depends on it. A report quoting an accuracy from an unrecorded split cannot be re-derived, which is exactly the property the checkpoint exercise was meant to provide.

## Measuring the quality of a split

```python
import numpy as np
from scipy.spatial import ConvexHull


def split_quality(positions_xy: np.ndarray, control: list[int],
                  checkpoints: list[int]) -> dict:
    """Do both sets cover the site, and does control surround the checkpoints?

    The second question matters: a checkpoint outside the convex hull of the
    control is measuring an extrapolation rather than the survey, and its
    residual will be worse for reasons that are not the survey's fault.
    """
    xy = np.asarray(positions_xy, dtype=float)
    site_hull = ConvexHull(xy)
    site_area = float(site_hull.volume)

    def coverage(indices):
        pts = xy[indices]
        if len(pts) < 3:
            return 0.0
        return float(ConvexHull(pts).volume / max(site_area, 1e-9))

    control_hull = ConvexHull(xy[control]) if len(control) >= 3 else None
    extrapolated = 0
    if control_hull is not None:
        from matplotlib.path import Path
        path = Path(xy[control][control_hull.vertices])
        extrapolated = int((~path.contains_points(xy[checkpoints])).sum())

    return {"control_coverage": coverage(control),
            "checkpoint_coverage": coverage(checkpoints),
            "checkpoints_outside_control_hull": extrapolated,
            "balanced": coverage(control) > 0.7 and coverage(checkpoints) > 0.4,
            "note": ("both sets span the site" if coverage(checkpoints) > 0.4 else
                     "checkpoints do not span the site — the accuracy statement "
                     "applies only where they are")}
```

<svg viewBox="0 0 880 372" role="img" aria-labelledby="splitfail-t splitfail-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="splitfail-t">Three splits that look reasonable and are not</title>
  <desc id="splitfail-d">Three rows. Splitting by whichever points fitted worst, and promoting them to control, guarantees that the remaining checkpoints are the ones the adjustment was always going to fit well, producing an accuracy figure that is a selection effect. Splitting geographically, with all control on one half of the site, leaves the checkpoints extrapolating beyond the control, which measures extrapolation rather than the survey. Splitting after the adjustment has already seen every point measures nothing at all, because no point is independent of the fit any longer.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">by which fitted worst</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">the remaining checkpoints were always going to fit well</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">geographically, one half each</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">the checkpoints extrapolate — that is what gets measured</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">after the adjustment ran</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">no point is independent of the fit any longer</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">All three produce a defensible-sounding number and none of them is a test.</text>
</svg>

*Figure 3 — Three splits, none of which measures the survey.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Random split, few points | Clustered sets | Stratify spatially |
| Checkpoints outside the control hull | Measuring extrapolation | Keep control on the perimeter |
| Corridor site | Cells degenerate to a line | Stratify along the corridor only |
| One point in a large cell | Cell loses control or checkpoint | Merge sparse cells |
| Fewer than six points | Split not viable | Cross-validate instead |
| Unrecorded seed | Accuracy not reproducible | Record it in the manifest |
| Points at very different accuracies | Weak points weight the statistic | Split by quality as well as position |
| Control required at specific points | Split not free | Constrain those to the control set |

The corridor row deserves a note. On a linear site the two-dimensional stratification produces degenerate cells, and the right adaptation is to stratify along the corridor's length only — which preserves the property that matters, that control and checkpoints alternate along its length rather than clustering at one end.

## When points are too few to split

Below about eight points, holding any out weakens the adjustment more than the measurement is worth. Leave-one-out cross-validation gives an accuracy estimate without a permanent split, at the cost of one adjustment run per point.

```python
import numpy as np


def leave_one_out(points: list[dict], run_adjustment) -> dict:
    """Estimate accuracy by holding out each point in turn.

    `run_adjustment` takes the control subset and returns the predicted
    position of the held-out point. Every point contributes to a residual
    while every adjustment keeps all but one constraint, which is the best
    available trade when points are scarce.
    """
    residuals = []
    for i in range(len(points)):
        control = [p for j, p in enumerate(points) if j != i]
        predicted = run_adjustment(control, points[i])
        actual = np.array([points[i]["e"], points[i]["n"], points[i]["h"]])
        residuals.append(predicted - actual)

    r = np.asarray(residuals)
    return {"points": len(points),
            "horizontal_rmse_m": float(np.sqrt(np.mean(
                np.linalg.norm(r[:, :2], axis=1) ** 2))),
            "vertical_rmse_m": float(np.sqrt(np.mean(r[:, 2] ** 2))),
            "note": "leave-one-out; each estimate used all but one constraint"}
```

Cross-validation slightly overestimates the error of the final product, because each fold had one fewer constraint than the delivered adjustment. That is the conservative direction and is the right one for an accuracy claim.

<svg viewBox="44 84 772 284" role="img" aria-labelledby="cv-t cv-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cv-t">Choosing between a split and cross-validation by point count</title>
  <desc id="cv-d">A scale of available control points from five to forty, divided into three regions. Below eight points, a split leaves too little control and leave-one-out cross-validation is preferred despite costing one adjustment run per point. Between eight and fifteen, a stratified split with a smaller checkpoint fraction of about a quarter is workable. Above fifteen, a standard stratified split at thirty percent is straightforward and cross-validation is unnecessary. A note records that cross-validation slightly overestimates the delivered error, which is the conservative direction.</desc>
  <rect class="svg-canvas" x="44" y="84" width="772" height="284" fill="var(--surface)"/>
  <rect x="60" y="100" width="220" height="110" rx="8" fill="var(--accent-gold)" opacity="0.22" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="170" y="132" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">5 – 8 points</text>
  <text x="170" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">leave-one-out</text>
  <text x="170" y="186" text-anchor="middle" font-size="11" fill="var(--muted)">one run per point</text>
  <rect x="300" y="100" width="220" height="110" rx="8" fill="var(--primary)" opacity="0.22" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="410" y="132" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">8 – 15 points</text>
  <text x="410" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">stratified split, 25 %</text>
  <text x="410" y="186" text-anchor="middle" font-size="11" fill="var(--muted)">smaller checkpoint share</text>
  <rect x="540" y="100" width="260" height="110" rx="8" fill="var(--accent-green)" opacity="0.24" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="670" y="132" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">15+ points</text>
  <text x="670" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">stratified split, 30 %</text>
  <text x="670" y="186" text-anchor="middle" font-size="11" fill="var(--muted)">straightforward</text>
  <line x1="60" y1="240" x2="800" y2="240" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="430" y="268" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">available control points</text>
  <text x="430" y="320" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Cross-validation slightly overestimates the delivered error.</text>
  <text x="430" y="348" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is the conservative direction and the right one for a claim.</text>
</svg>

*Figure 2 — Which method suits which point count.*

## Verification snippet

```python
import numpy as np


def split_stability(positions_xy: np.ndarray, residual_fn,
                    *, trials: int = 20) -> dict:
    """How much does the accuracy estimate depend on which split was drawn?

    A large spread across seeds means the estimate is a property of the split
    rather than of the survey, which is a signal that there are too few
    points rather than that the survey is variable.
    """
    estimates = []
    for seed in range(trials):
        split = stratified_split(positions_xy, seed=seed)
        if "note" in split:
            continue
        estimates.append(residual_fn(split["control"], split["checkpoints"]))

    e = np.asarray(estimates, dtype=float)
    if e.size < 5:
        return {"note": "not enough successful splits to assess stability"}
    return {"trials": int(e.size), "mean_m": float(e.mean()),
            "spread_m": float(e.max() - e.min()),
            "relative_spread": float((e.max() - e.min()) / max(e.mean(), 1e-9)),
            "stable": float((e.max() - e.min()) / max(e.mean(), 1e-9)) < 0.5}
```

## Planning the field work around the split

The split is easier when the field campaign anticipated it. Two habits at planning time remove most of the difficulty.

Collect **more points than the adjustment strictly needs**. A survey that needs five control points and collects twelve can hold out four comfortably; one that collects exactly five cannot hold out any. The marginal cost of an extra point is minutes of field time, and it is the cheapest accuracy assurance available.

Place them **with the split in mind**: perimeter points that will stay as control, and interior points that can go either way. That arrangement guarantees the control hull contains the checkpoints without constraining which interior points end up where, and it satisfies the interior-control requirement that suppresses doming at the same time.

A field sheet that marks each point as "must be control", "prefer checkpoint" or "either" costs nothing to produce and makes the processing decision mechanical.

## When to escalate

- **The estimate varies by more than half across seeds.** There are too few points for a stable measurement. Collect more, or cross-validate and say so.
- **Specific points must be control for contractual reasons.** Constrain them and stratify the rest; the split is less balanced and still better than random.
- **Checkpoints consistently fall outside the control hull.** The control is not on the perimeter. That is a field-planning correction rather than a splitting one.

## Related

- [Checkpoint-Based Accuracy Validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/)
- [Computing RMSE and Accuracy Statistics from Checkpoints](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/computing-rmse-and-accuracy-statistics-from-checkpoints/)
- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)

← [Checkpoint-Based Accuracy Validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Splitting Control and Checkpoints Without Bias",
  "description": "Divide a survey's control points into control and checkpoint sets so both span the site: stratify spatially, guarantee control in every cell, record the seed, and cross-validate instead when points are too few to split.",
  "step": [
    {"@type": "HowToStep", "name": "Stratify rather than randomise", "text": "Over a dozen points a clustered draw is the most common single outcome of a random split, leaving part of the site unconstrained and part unmeasured."},
    {"@type": "HowToStep", "name": "Guarantee control in every cell", "text": "A cell that loses all its control is an unconstrained extrapolation, and the checkpoints there will correctly report poor accuracy caused by the split."},
    {"@type": "HowToStep", "name": "Keep checkpoints inside the control hull", "text": "A checkpoint outside it measures an extrapolation rather than the survey, and its residual is worse for reasons unrelated to the survey's quality."},
    {"@type": "HowToStep", "name": "Record the seed", "text": "An accuracy quoted from an unrecorded split cannot be re-derived, which removes the reproducibility the checkpoint exercise existed to provide."},
    {"@type": "HowToStep", "name": "Cross-validate below about eight points", "text": "Leave-one-out uses every point for a residual while each adjustment keeps all but one constraint, and it overestimates the delivered error in the conservative direction."}
  ]
}
</script>
