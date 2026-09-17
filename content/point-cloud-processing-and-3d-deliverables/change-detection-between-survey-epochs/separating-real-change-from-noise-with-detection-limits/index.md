---
title: "Separating Real Change from Noise with Detection Limits"
description: "A change map with no threshold is a picture of survey noise. Deriving a limit from stable ground, varying it spatially, and reporting what the survey could and could not have seen."
slug: separating-real-change-from-noise-with-detection-limits
type: howto
breadcrumb: "Detection Limits"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Separating Real Change from Noise with Detection Limits

The client looks at the difference map and asks which of the red areas matter. It is a fair question and, as produced, an unanswerable one: the map shows every cell where the two surveys disagreed by any amount, and most of those disagreements are the surveys rather than the site.

The missing piece is a number — the smallest change this pair of surveys could reliably have seen. With it, the map becomes two categories instead of a continuum, and every coloured cell is one the reader can trust. Without it, the reader is being asked to do the statistics by eye.

This page derives that number from the data, extends it to vary across a site where accuracy varies, and covers how to state it so a reviewer can check it. It is the thresholding step of [change detection between survey epochs](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/).

## Why the limit must come from the data

A sensor datasheet gives a per-point precision under ideal conditions. A survey report gives an RMSE against checkpoints, usually measured on open hardstanding. Neither describes what the pipeline can resolve between two specific flights over one specific site, because the actual limit is set by everything that differed between them: lighting, vegetation state, flight geometry, control quality, processing parameters.

The data already contains the answer. Ground that the site confirms has not changed — a concrete apron, a road, a building roof — should difference to zero. It does not, and the spread of how much it misses by *is* the noise floor. Everything smaller than a couple of standard deviations of that spread is indistinguishable from the surveys disagreeing.

Two properties make this a good estimator. It is empirical, so it captures causes nobody anticipated. And it is checkable: a reviewer can be handed the stable polygon and reproduce the number.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="lim-t lim-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="lim-t">Three candidate detection limits for the same pair of surveys</title>
  <desc id="lim-d">A histogram of elevation differences over stable ground, with three candidate thresholds drawn on it. The sensor datasheet figure of two centimetres sits well inside the distribution, so using it would report most of the stable ground as change. The checkpoint RMSE of four centimetres sits near the shoulder and would still report about a fifth of stable ground as change. The measured limit of seven point eight centimetres, at ninety-five percent of the stable distribution, sits outside almost all of it. A note records how many stable cells each threshold would falsely flag.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <path d="M150,300 C280,300 330,90 430,90 C530,90 580,300 710,300 Z" fill="var(--primary)" opacity="0.24" stroke="var(--primary)" stroke-width="2"/>
  <line x1="150" y1="300" x2="760" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="430" y1="70" x2="430" y2="300" stroke="var(--border)" stroke-width="1.2" stroke-dasharray="5 4"/>
  <line x1="466" y1="80" x2="466" y2="300" stroke="var(--accent-red)" stroke-width="2.4"/>
  <text x="472" y="128" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">datasheet 2 cm</text>
  <text x="472" y="148" text-anchor="start" font-size="11" fill="var(--text)">would flag 61 % of stable ground</text>
  <line x1="538" y1="80" x2="538" y2="300" stroke="var(--accent-gold)" stroke-width="2.4"/>
  <text x="544" y="196" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">checkpoint RMSE 4 cm</text>
  <text x="544" y="216" text-anchor="start" font-size="11" fill="var(--text)">would flag 21 %</text>
  <line x1="646" y1="80" x2="646" y2="300" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="652" y="262" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">measured 7.8 cm</text>
  <text x="652" y="282" text-anchor="start" font-size="11" fill="var(--text)">flags 5 %, as designed</text>
  <text x="430" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">difference over stable ground</text>
  <text x="430" y="368" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Only the third threshold was measured on these two flights over this site.</text>
  <text x="430" y="396" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The other two describe equipment and conditions, not the comparison being made.</text>
</svg>

*Figure 1 — Three numbers that all sound authoritative. Only one of them is about this pair of surveys.*

## Minimal reproducible solution

```python
import numpy as np


def detection_limit(diff: np.ndarray, stable_mask: np.ndarray,
                    *, confidence: float = 1.96,
                    min_cells: int = 500) -> dict:
    """Minimum detectable change, measured over ground known not to have moved.

    Robust estimators throughout. A stable polygon drawn from a site walk
    almost always includes a few cells that were not stable — a repainted
    line, a parked vehicle that moved — and a mean and standard deviation
    would let those set the threshold for the whole map.
    """
    r = diff[stable_mask & np.isfinite(diff)]
    if r.size < min_cells:
        raise ValueError(f"{r.size} stable cells is too few for a stable estimate")

    bias = float(np.median(r))
    sigma = float(np.median(np.abs(r - bias)) * 1.4826)
    limit = confidence * sigma

    return {"detection_limit_m": limit,
            "residual_bias_m": bias,
            "residual_sigma_m": sigma,
            "n_stable_cells": int(r.size),
            "confidence": confidence,
            "expected_false_positive_rate": 2 * (1 - _phi(confidence))}


def _phi(z: float) -> float:
    """Standard normal CDF, without pulling in scipy for one value."""
    import math
    return 0.5 * (1 + math.erf(z / math.sqrt(2)))


def apply_limit(diff: np.ndarray, limit: float, bias: float = 0.0) -> np.ndarray:
    """Mask everything the surveys could not distinguish from agreement."""
    centred = diff - bias
    return np.where(np.isfinite(centred) & (np.abs(centred) > limit),
                    centred, np.nan)
```

Subtracting the residual bias before thresholding is a small step with a large effect. If the two surveys sit 1.5 cm apart on stable ground after registration — which is common and not a failure — then leaving the bias in place makes the threshold asymmetric: change of one sign needs to exceed 6.3 cm and change of the other 9.3 cm. Centring first restores symmetry.

## Sweeping the threshold

A single threshold applied once is a choice nobody can check. Sweeping it and plotting the result turns that choice into evidence.

<svg viewBox="0 0 880 400" role="img" aria-labelledby="dlim-t dlim-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dlim-t">Detected change area against the threshold applied</title>
  <desc id="dlim-d">A curve of detected change area against the threshold applied to a difference raster. At a very low threshold almost the whole site registers as changed, because noise dominates. The curve falls steeply, then flattens into a plateau across a broad range of thresholds, then falls again as genuine change starts being excluded. A note states that the plateau is where the answer is insensitive to the exact threshold, that this is the defensible region to report from, and that a threshold chosen on the steep part of the curve gives a number that changes with the threshold rather than with the site.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="400" fill="var(--surface)"/>
  <line x1="90" y1="56" x2="90" y2="296" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="296" x2="820" y2="296" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="455" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">threshold applied to the difference raster</text>
  <text x="136" y="66" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--primary)">detected change area</text>
  <polyline points="120,80 190,118 260,168 330,206 400,218 470,222 540,224 610,228 680,258 750,284" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <text x="440" y="368" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The plateau is where the answer stops depending on the threshold. Report from there.</text>
</svg>

*Figure 3 — Sweep the threshold; the plateau is the defensible region.*

## Edge-case matrix

| Situation | Naive handling | Correct handling |
| --- | --- | --- |
| Stable set includes ground that moved | Limit inflated, real change hidden | Robust statistics, and re-check the polygon |
| Stable set on hardstanding only | Limit optimistic for vegetated areas | Spatially varying limit, or state the restriction |
| Fewer than a few hundred stable cells | Unstable estimate | Refuse, and say why |
| Strongly non-normal residuals | ±1.96σ is not 95 % | Use empirical percentiles instead |
| Systematic tilt across the site | Single limit misleads | De-trend first, or vary the limit spatially |
| Change smaller than the limit but real | Reported as no change | Correct, and the report should say what was resolvable |
| Two surveys from the same processing run | Limit implausibly small | Flag as a likely duplicate input |
| Seasonal vegetation difference | Huge apparent change | Restrict to ground and structures before differencing |

The non-normal row deserves a note. Residuals from photogrammetric surfaces frequently have heavier tails than a Gaussian, so the 1.96σ figure under-covers. Where that matters, take the empirical 2.5th and 97.5th percentiles of the stable residual and use those directly as the limits — the arithmetic is simpler and makes no distributional assumption.

```python
import numpy as np


def empirical_limits(diff: np.ndarray, stable_mask: np.ndarray,
                     lower_pct: float = 2.5, upper_pct: float = 97.5) -> dict:
    """Asymmetric limits straight from the stable distribution, no assumptions."""
    r = diff[stable_mask & np.isfinite(diff)]
    lo, hi = np.percentile(r, [lower_pct, upper_pct])
    return {"lower_m": float(lo), "upper_m": float(hi),
            "width_m": float(hi - lo), "n": int(r.size)}
```

## A limit that varies across the site

A single number assumes the survey is equally good everywhere, and it never is. Accuracy degrades with distance from control, in areas of poor texture, on steep slopes and under partial vegetation. On a large site the difference between the best and worst areas is routinely a factor of three, which means one global limit is simultaneously too strict in the good areas and too loose in the bad.

The practical approach is to model the limit as a function of an available covariate — most usefully the local point density, which is high where reconstruction went well and low where it did not.

```python
import numpy as np


def spatial_detection_limit(diff: np.ndarray, stable_mask: np.ndarray,
                            density: np.ndarray, *, bins: int = 5,
                            confidence: float = 1.96) -> np.ndarray:
    """Per-cell detection limit, binned by reconstruction point density.

    Cells are grouped into density quantiles; each group's own stable
    residual sets the limit for every cell in that group. Sparse areas
    correctly get a looser threshold than dense ones.
    """
    valid = np.isfinite(diff) & np.isfinite(density)
    edges = np.nanpercentile(density[valid], np.linspace(0, 100, bins + 1))
    out = np.full(diff.shape, np.nan, dtype="float32")

    for i in range(bins):
        in_bin = valid & (density >= edges[i]) & (density <= edges[i + 1])
        r = diff[in_bin & stable_mask]
        if r.size < 200:
            continue                      # not enough stable cells in this bin
        bias = np.median(r)
        sigma = np.median(np.abs(r - bias)) * 1.4826
        out[in_bin] = confidence * sigma
    # Fall back to the global limit wherever a bin had too little stable ground.
    global_r = diff[stable_mask & np.isfinite(diff)]
    gb = np.median(global_r)
    out[np.isnan(out) & valid] = confidence * np.median(np.abs(global_r - gb)) * 1.4826
    return out
```

The payoff is concrete: on a site where the yard reconstructs at 400 points per square metre and the vegetated margin at 30, the yard gets a 4 cm limit and the margin a 12 cm one. Real 6 cm movement in the yard is then reported, where a global 12 cm limit would have suppressed it; and noise in the margin is not reported, where a global 4 cm limit would have filled it with false change.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="spat-t spat-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="spat-t">Global against density-binned detection limits on one site</title>
  <desc id="spat-d">Five density bins across a site, from thirty points per square metre in the vegetated margin to four hundred in the yard. A horizontal line marks a single global limit of eight centimetres. The per-bin limits fall from twelve centimetres in the sparsest bin to four centimetres in the densest. Two annotations mark the consequences of the global line: real six centimetre movement in the dense yard is suppressed, and noise in the sparse margin is reported as change.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="110" y1="60" x2="110" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="110" y1="290" x2="790" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="180" y="312" text-anchor="middle">30</text>
    <text x="320" y="312" text-anchor="middle">80</text>
    <text x="450" y="312" text-anchor="middle">150</text>
    <text x="590" y="312" text-anchor="middle">260</text>
    <text x="730" y="312" text-anchor="middle">400 pts/m²</text>
  </g>
  <text x="450" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">reconstruction point density</text>
  <text x="56" y="175" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 56 175)">detection limit</text>
  <line x1="110" y1="180" x2="790" y2="180" stroke="var(--accent-red)" stroke-width="2.4" stroke-dasharray="7 4"/>
  <text x="782" y="170" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">global 8 cm</text>
  <rect x="150" y="100" width="60" height="190" fill="var(--primary)" opacity="0.4"/>
  <rect x="290" y="132" width="60" height="158" fill="var(--primary)" opacity="0.4"/>
  <rect x="420" y="170" width="60" height="120" fill="var(--primary)" opacity="0.4"/>
  <rect x="560" y="200" width="60" height="90" fill="var(--primary)" opacity="0.4"/>
  <rect x="700" y="222" width="60" height="68" fill="var(--primary)" opacity="0.4"/>
  <text x="180" y="92" text-anchor="middle" font-size="11" font-weight="650" fill="var(--primary-700)">12 cm</text>
  <text x="730" y="214" text-anchor="middle" font-size="11" font-weight="650" fill="var(--primary-700)">4 cm</text>
  <text x="210" y="212" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">global line reports noise here</text>
  <text x="600" y="150" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">and hides real change here</text>
  <text x="430" y="372" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">One number for a site whose accuracy varies by a factor of three is wrong in both directions at once.</text>
</svg>

*Figure 2 — The cost of a single threshold, in the two directions it fails.*

## Verification snippet

```python
import numpy as np


def verify_limit(diff: np.ndarray, stable_mask: np.ndarray,
                 limit: float, expected_rate: float = 0.05) -> dict:
    """The limit must flag stable ground at close to the design rate."""
    s = diff[stable_mask & np.isfinite(diff)]
    rate = float(np.count_nonzero(np.abs(s) > limit) / max(s.size, 1))
    ratio = rate / expected_rate if expected_rate else float("inf")
    verdict = ("as designed" if 0.5 < ratio < 2.0 else
               "limit too tight — stable ground is being reported as change"
               if ratio >= 2.0 else
               "limit too loose — real change may be suppressed")
    return {"observed_false_positive_rate": rate, "expected": expected_rate,
            "verdict": verdict}
```

## When to escalate

- **No stable ground exists.** On a site under complete reconstruction there is nothing to measure against, and the honest answer is that the comparison has no measurable detection limit. Establish a control area — even a small concrete pad — for future flights.
- **The limit exceeds the change the client cares about.** The survey cannot answer their question. Say so before delivering a map; more flights at the same quality will not help, but better control or a lower flying height might.
- **Stable ground shows a spatial pattern rather than scatter.** A tilt or a dome is a georeferencing problem, and thresholding around it will systematically mis-report one half of the site. Fix the survey before setting any limit.

## Related

- [Change Detection Between Survey Epochs](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/)
- [Computing DEM of Difference Rasters in Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/computing-dem-of-difference-rasters-in-python/)
- [Choosing RMSE Thresholds by Survey Class](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/choosing-rmse-thresholds-by-survey-class/)

← [Change Detection Between Survey Epochs](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Separating Real Change from Noise with Detection Limits",
  "description": "Derive a minimum detectable change from the residual disagreement of two surveys over stable ground, centre it on the residual bias, extend it to vary with reconstruction density, and verify that it flags stable ground at the designed rate.",
  "step": [
    {"@type": "HowToStep", "name": "Measure the limit rather than asserting it", "text": "A datasheet precision or a checkpoint RMSE describes equipment and conditions, not this pair of flights over this site."},
    {"@type": "HowToStep", "name": "Use robust statistics", "text": "A stable polygon almost always contains a few cells that were not stable, and a mean and standard deviation would let those set the threshold."},
    {"@type": "HowToStep", "name": "Centre on the residual bias before thresholding", "text": "Leaving a one-centimetre residual offset in place makes the threshold asymmetric between gain and loss."},
    {"@type": "HowToStep", "name": "Vary the limit where accuracy varies", "text": "Binning by reconstruction point density gives sparse areas a looser threshold and dense areas a tighter one, instead of being wrong in both directions at once."},
    {"@type": "HowToStep", "name": "Verify the false-positive rate", "text": "A ninety-five percent limit should flag about five percent of stable cells; substantially more or fewer means the limit is mis-set."}
  ]
}
</script>
