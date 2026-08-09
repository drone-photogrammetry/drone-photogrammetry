---
title: "Interpreting Reprojection Error Histograms"
description: "A mean of 0.4 px says almost nothing. The shape of the distribution — its tail, its modes, its spatial pattern — says whether the block is sound, over-fitted, or hiding a systematic error."
slug: interpreting-reprojection-error-histograms
type: howto
breadcrumb: "Reprojection Histograms"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Interpreting Reprojection Error Histograms

Every reconstruction report quotes a mean reprojection error, and it is close to useless on its own. A block with a 0.4 px mean can be excellent, can be a well-converged fit to partly wrong data, or can be a solver that discarded a third of its observations to reach that number. The distribution's *shape* distinguishes them, and it costs one plot.

This page reads that shape: what a healthy distribution looks like, the three abnormal shapes and what each means, and why the spatial arrangement of the errors matters at least as much as the histogram.

## What the distribution should look like

Reprojection error is the distance in pixels between where an observation was measured and where the solved geometry says it should be. On a sound block those residuals are dominated by measurement noise in the keypoint localisation, which is approximately Gaussian in each image axis — so their magnitude follows a Rayleigh-like shape: zero at zero, a single peak below one pixel, and a tail that decays quickly.

Three deviations from that shape are diagnostic.

**A heavy tail** — a visible population beyond three or four pixels — means outliers survived into the solution. Under a squared loss those observations dominate the cost, which is the divergence mechanism described in [fixing OpenSfM bundle adjustment divergence](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/fixing-opensfm-bundle-adjustment-divergence/).

**A second mode** — a distinct bump at two or three pixels — means two populations of observations are being fitted at once, typically two camera models or two flights whose intrinsics differ.

**A distribution that is too tight** — almost everything under 0.1 px — means the model has more freedom than the data constrains. That happens when self-calibration is estimating distortion parameters a small block cannot determine, and the price is paid at the block edges where nothing was measured.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="hist-t hist-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="hist-t">Four reprojection-error distributions and what each indicates</title>
  <desc id="hist-d">Four residual distributions on a shared axis of reprojection error in pixels. The healthy shape rises from zero to a single peak below one pixel and decays quickly to nothing by three pixels. The heavy-tailed shape has the same peak plus a long population extending past six pixels, indicating surviving outliers. The bimodal shape has a second distinct bump near two and a half pixels, indicating two populations such as two camera models. The over-fitted shape is a narrow spike below a fifth of a pixel with nothing beyond, indicating more model freedom than the data constrains.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="50" x2="90" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="280" x2="800" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="302" text-anchor="middle">0</text>
    <text x="208" y="302" text-anchor="middle">1</text>
    <text x="327" y="302" text-anchor="middle">2</text>
    <text x="445" y="302" text-anchor="middle">3</text>
    <text x="622" y="302" text-anchor="middle">5</text>
    <text x="790" y="302" text-anchor="middle">7 px</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">reprojection error</text>
  <polyline points="90,278 130,180 170,104 208,86 250,120 300,180 360,232 430,264 520,276 620,279 790,280" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="240" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">healthy</text>
  <polyline points="90,278 130,190 170,124 208,110 250,144 300,190 360,222 430,236 520,240 620,244 700,250 790,262" fill="none" stroke="var(--accent-red)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="600" y="228" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">heavy tail — outliers survived</text>
  <polyline points="90,278 130,196 170,140 208,126 250,176 300,214 340,186 380,166 420,196 470,244 540,268 620,276 790,280" fill="none" stroke="var(--accent-violet)" stroke-width="2.6"/>
  <text x="392" y="148" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-violet)">bimodal — two populations</text>
  <polyline points="90,278 104,140 116,62 128,142 142,258 170,276 208,279 300,280 445,280 790,280" fill="none" stroke="var(--accent-gold)" stroke-width="2.6"/>
  <text x="164" y="52" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-gold)">too tight — over-fitted</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">All four can report a mean between 0.3 and 0.6 pixels. The mean is the one statistic that does not distinguish them.</text>
</svg>

*Figure 1 — Four distributions that a single mean cannot tell apart. Reading the shape takes a glance and rules out three quite different faults.*

## Minimal reproducible solution

Compute the residuals per observation, then report the statistics that describe shape rather than centre.

```python
import numpy as np


def residual_stats(residuals_px: np.ndarray) -> dict:
    """Shape-describing statistics for a reprojection residual set."""
    r = np.asarray(residuals_px, dtype=float)
    r = r[np.isfinite(r)]
    if r.size < 100:
        raise ValueError("too few observations to describe a distribution")

    p50, p95, p99 = np.percentile(r, [50, 95, 99])
    return {
        "n": int(r.size),
        "median_px": float(p50),
        "p95_px": float(p95),
        "p99_px": float(p99),
        "max_px": float(r.max()),
        # Tail heaviness: on a Rayleigh-like shape this ratio sits near 2.
        "tail_ratio": float(p99 / max(p50, 1e-9)),
        # Fraction beyond a threshold a sound block should almost never reach.
        "beyond_3px": float((r > 3.0).mean()),
    }


def classify_shape(stats: dict) -> str:
    if stats["median_px"] < 0.08:
        return "over-fitted: residuals are below plausible keypoint localisation noise"
    if stats["beyond_3px"] > 0.01:
        return f"heavy tail: {stats['beyond_3px']:.1%} of observations beyond 3 px"
    if stats["tail_ratio"] > 5.0:
        return f"tail ratio {stats['tail_ratio']:.1f} — outliers or a second population"
    return "healthy"
```

The over-fitting bound deserves justification. Keypoint localisation on real imagery is good to roughly a tenth of a pixel at best; a median residual below that means the model is reproducing measurement noise, which it can only do by having spare parameters. On a small block that is almost always self-calibration estimating distortion terms the geometry does not determine.

`tail_ratio` is the cheapest single number for the shape. On a Rayleigh distribution the ratio of the 99th percentile to the median is about 2.2; anything above 5 means the tail is not the tail of a single population.

## Edge-case matrix

| Distribution | Median | Beyond 3 px | Meaning |
| --- | --- | --- | --- |
| Healthy | 0.3–0.8 px | < 0.1% | Nothing to do |
| Heavy tail | 0.3–0.8 px | 1–5% | Outliers survived; use a robust loss |
| Bimodal | 0.5–1.2 px | < 1% | Two camera models or two flights |
| Over-fitted | < 0.1 px | ~0% | Too many free parameters |
| Uniformly high | 1.5–3 px | 5–20% | Wrong intrinsics, or blurred imagery |
| Tight with a few extremes | 0.4 px | < 0.1%, max > 20 px | A handful of gross mismatches |
| Bimodal at 0 and 2 px | — | — | Some observations were fixed, not solved |
| Heavy tail on one flight only | varies | localised | Flight-specific, not block-specific |

The last two rows are worth separating out. Observations pinned at exactly zero residual are not being adjusted at all — usually control points weighted so heavily they are effectively fixed, which makes their residual meaningless as a quality measure. And a tail confined to one flight is a data problem in that flight rather than a solver problem in the block.

## Verification snippet

The histogram describes the population; the map describes where it lives. A block can have a textbook distribution and concentrate every large residual in one corner, which is a geometry problem the histogram cannot see.

```python
import numpy as np


def assert_residuals_spatially_uniform(residuals_px: np.ndarray,
                                       positions_xy: np.ndarray,
                                       cells: int = 4, ratio: float = 2.0) -> None:
    """No region of the block may carry a much larger median residual.

    Bins observations on a coarse grid over the block and compares each cell's
    median against the block median, which catches a corner the histogram hides.
    """
    x, y = positions_xy[:, 0], positions_xy[:, 1]
    xi = np.clip(((x - x.min()) / (np.ptp(x) + 1e-9) * cells).astype(int), 0, cells - 1)
    yi = np.clip(((y - y.min()) / (np.ptp(y) + 1e-9) * cells).astype(int), 0, cells - 1)

    overall = float(np.median(residuals_px))
    worst_cell, worst_val = None, 0.0
    for i in range(cells):
        for j in range(cells):
            sel = (xi == i) & (yi == j)
            if sel.sum() < 30:
                continue
            m = float(np.median(residuals_px[sel]))
            if m > worst_val:
                worst_cell, worst_val = (i, j), m

    assert worst_val <= overall * ratio, (
        f"cell {worst_cell} has a median residual of {worst_val:.2f} px against "
        f"{overall:.2f} px overall — the error is concentrated, not distributed")
```

A concentrated residual field has a small number of causes and they are all worth knowing about: a region flown at a different altitude, an area of repetitive texture producing systematically wrong matches, or the edge of the block where camera poses are weakly constrained. All three are visible on the map and invisible in the histogram.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="spat-t spat-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="spat-t">Two blocks with identical histograms and different residual maps</title>
  <desc id="spat-d">Two plan views of a survey block, shaded by median reprojection residual per cell. The first is uniform: every cell sits near the block median, which is what a sound block looks like. The second has the same overall distribution but concentrates its larger residuals in one corner, which indicates a local cause such as a region flown at a different altitude or an area of repetitive texture. A note states that both blocks report the same histogram and the same mean, so only the spatial view distinguishes them.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">uniform — sound</text>
  <g stroke="var(--border-strong)" stroke-width="1">
    <rect x="60" y="66" width="80" height="60" fill="var(--primary)" opacity="0.25"/>
    <rect x="140" y="66" width="80" height="60" fill="var(--primary)" opacity="0.3"/>
    <rect x="220" y="66" width="80" height="60" fill="var(--primary)" opacity="0.22"/>
    <rect x="300" y="66" width="80" height="60" fill="var(--primary)" opacity="0.28"/>
    <rect x="60" y="126" width="80" height="60" fill="var(--primary)" opacity="0.3"/>
    <rect x="140" y="126" width="80" height="60" fill="var(--primary)" opacity="0.24"/>
    <rect x="220" y="126" width="80" height="60" fill="var(--primary)" opacity="0.29"/>
    <rect x="300" y="126" width="80" height="60" fill="var(--primary)" opacity="0.26"/>
    <rect x="60" y="186" width="80" height="60" fill="var(--primary)" opacity="0.27"/>
    <rect x="140" y="186" width="80" height="60" fill="var(--primary)" opacity="0.31"/>
    <rect x="220" y="186" width="80" height="60" fill="var(--primary)" opacity="0.25"/>
    <rect x="300" y="186" width="80" height="60" fill="var(--primary)" opacity="0.28"/>
  </g>
  <text x="215" y="278" text-anchor="middle" font-size="11.5" fill="var(--text)">every cell near the block median</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">concentrated — a local cause</text>
  <g stroke="var(--border-strong)" stroke-width="1">
    <rect x="480" y="66" width="80" height="60" fill="var(--primary)" opacity="0.18"/>
    <rect x="560" y="66" width="80" height="60" fill="var(--primary)" opacity="0.2"/>
    <rect x="640" y="66" width="80" height="60" fill="var(--primary)" opacity="0.19"/>
    <rect x="720" y="66" width="80" height="60" fill="var(--accent-red)" opacity="0.5"/>
    <rect x="480" y="126" width="80" height="60" fill="var(--primary)" opacity="0.2"/>
    <rect x="560" y="126" width="80" height="60" fill="var(--primary)" opacity="0.17"/>
    <rect x="640" y="126" width="80" height="60" fill="var(--primary)" opacity="0.22"/>
    <rect x="720" y="126" width="80" height="60" fill="var(--accent-red)" opacity="0.62"/>
    <rect x="480" y="186" width="80" height="60" fill="var(--primary)" opacity="0.19"/>
    <rect x="560" y="186" width="80" height="60" fill="var(--primary)" opacity="0.21"/>
    <rect x="640" y="186" width="80" height="60" fill="var(--primary)" opacity="0.18"/>
    <rect x="720" y="186" width="80" height="60" fill="var(--primary)" opacity="0.24"/>
  </g>
  <text x="645" y="278" text-anchor="middle" font-size="11.5" fill="var(--text)">two cells carry three times the median</text>
  <text x="430" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Identical histograms, identical means, different blocks.</text>
  <text x="430" y="352" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A concentrated field points at a region: a different altitude, repetitive texture, or a weakly constrained edge.</text>
</svg>

*Figure 2 — Why the map matters as much as the histogram. The distribution answers "how large are the errors"; only the map answers "where", and the second question is the one with an actionable answer.*

## What to record per run

Three numbers and one plot are enough to make this a routine check rather than an investigation, and all four come free from data the solver already produced.

Record the **median**, the **99th percentile** and the **fraction beyond three pixels** in the run manifest alongside the engine version and the worker count. Those three describe the shape well enough that a comparison between two runs is meaningful, which a mean does not support: two blocks with the same mean can differ by an order of magnitude in their tail.

Write the **per-cell residual map** as a small raster next to the outputs. It costs a few kilobytes and it is the artefact that answers "was this region always like that?" when a client queries a particular corner of a deliverable months later.

Accumulated across a fleet, those numbers become a baseline. The useful property is not any single run's value but the distribution of values across runs with the same camera and the same settings — a survey whose tail fraction is five times the fleet norm has something specific wrong with it, and that is visible immediately rather than after somebody thinks to look.

## When to escalate

- **The distribution is healthy and the checkpoint accuracy is poor.** Reprojection error measures internal consistency, not accuracy. A block can be perfectly self-consistent and systematically displaced; that is what independent checkpoints exist to catch, as described in [control points versus checkpoints](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/).
- **Residuals tighten every time self-calibration is given more freedom.** That is the over-fitting signature. Fix the intrinsics from a calibration and solve for pose only; if the residuals rise substantially, the extra parameters were absorbing something real and the calibration is wrong.
- **A second mode appears only after adding a flight.** The two flights have different effective intrinsics — a different camera, a changed zoom, or a firmware update that altered the reported focal length. Reconstruct them with separate camera models rather than forcing one.

## Related

- [Optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Fixing OpenSfM bundle adjustment divergence](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/fixing-opensfm-bundle-adjustment-divergence/)
- [Interpreting GCP residual reports in ODM](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/interpreting-gcp-residual-reports-in-odm/)

← [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)

<svg viewBox="0 0 860 360" role="img" aria-labelledby="ovf2-t ovf2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ovf2-t">Residual against free parameters, inside and outside the block</title>
  <desc id="ovf2-d">A chart of error against the number of free camera parameters allowed to self-calibration. The reprojection residual measured at the observations falls steadily as more parameters are freed, approaching zero. The checkpoint error measured at withheld ground points falls at first, reaches a minimum, and then rises as the extra parameters begin fitting noise. The gap between the two curves beyond the minimum is labelled as over-fitting, and a note states that the residual alone would recommend the rightmost setting, which is the worst one for accuracy.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <line x1="90" y1="50" x2="90" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="270" x2="800" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="130" y="292" text-anchor="middle">f only</text>
    <text x="300" y="292" text-anchor="middle">f, cx, cy</text>
    <text x="480" y="292" text-anchor="middle">+ k1 k2</text>
    <text x="660" y="292" text-anchor="middle">+ k3 p1 p2</text>
    <text x="790" y="292" text-anchor="middle">all</text>
  </g>
  <text x="445" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">free camera parameters →</text>
  <polyline points="130,110 300,160 480,196 660,222 790,238" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <text x="620" y="212" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">reprojection residual</text>
  <polyline points="130,120 300,168 480,190 660,150 790,86" fill="none" stroke="var(--accent-red)" stroke-width="2.8" stroke-dasharray="7 4"/>
  <circle cx="480" cy="190" r="6" fill="var(--accent-green)"/>
  <text x="480" y="172" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">checkpoint minimum</text>
  <text x="700" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">checkpoint error rises</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Optimising on residual alone selects the rightmost setting, which is the worst one for delivered accuracy.</text>
</svg>

*Figure 3 — The reason a smaller residual is not automatically better. The two curves diverge at the point where extra parameters stop describing the camera and start describing the noise.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Interpreting Reprojection Error Histograms",
  "description": "Read the shape of a reprojection residual distribution rather than its mean, distinguish a heavy tail, a second mode and over-fitting, and check the spatial arrangement the histogram cannot show.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Report shape, not centre",
      "text": "Compute the median, the ninety-fifth and ninety-ninth percentiles, the fraction beyond three pixels and the ratio of the tail to the median, since all four abnormal shapes can share a mean."
    },
    {
      "@type": "HowToStep",
      "name": "Classify the deviation",
      "text": "A heavy tail means outliers survived, a second mode means two populations such as two camera models, and a median below plausible localisation noise means the model has more freedom than the data constrains."
    },
    {
      "@type": "HowToStep",
      "name": "Map the residuals spatially",
      "text": "Bin observations on a coarse grid and compare each cell's median against the block median, which catches a concentrated error field that a healthy-looking histogram conceals."
    }
  ]
}
</script>
