---
title: "Diagnosing Drifting Camera Poses in Corridor Mapping"
description: "A long thin block bends. The residuals are tiny, the deformation grows with distance from the last constraint, and the fix is geometric rather than numerical: break the chain."
slug: diagnosing-drifting-camera-poses-in-corridor-mapping
type: howto
breadcrumb: "Corridor Pose Drift"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Diagnosing Drifting Camera Poses in Corridor Mapping

An eight-kilometre pipeline survey reconstructs cleanly and the far end is two metres out of position. The reprojection residuals average 0.4 pixels. The control at the start fits perfectly. There are no outliers to remove and no threshold to tighten, because nothing about the reconstruction is *wrong* — it is under-constrained in a way that only long, thin blocks are.

This page explains the mechanism, measures it, and covers the two interventions that actually work.

## Why corridors bend and compact blocks do not

Structure from motion determines relative orientation between overlapping images very well and absolute orientation not at all. In a compact block, every image sees ground that many other images also see, and the network of constraints is dense in two dimensions — an error in one pose is contradicted from several directions at once.

A corridor is a chain. Each image overlaps its neighbours along the strip and, at the ends of the block, nothing else. A small error in relative orientation between two adjacent images propagates to every image after them, and because the errors are systematic rather than random they accumulate rather than cancelling. The result is a smooth bend — in plan, in height, or in both — whose magnitude grows with distance from the nearest constraint.

Three properties make it distinctive. The deformation is *smooth*, so it looks like real terrain rather than an error. It is *anchored*: zero at the control and largest as far from it as possible. And it grows **super-linearly** with corridor length, because the accumulated angular error is itself increasing.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="drf-t drf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="drf-t">How error accumulates along a chain against a network</title>
  <desc id="drf-d">Two block geometries compared. A compact block is drawn as a two-dimensional grid of images where each is connected to several neighbours in different directions, so a pose error is contradicted from multiple sides and stays local. A corridor is drawn as a single chain of images connected only along its length, so a small angular error between two adjacent images is inherited by every image after them and accumulates into a smooth bend. Below, a curve shows positional error against distance along the corridor, rising faster than linearly and anchored at zero where control is placed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="180" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">compact block — a network</text>
  <g stroke="var(--primary)" stroke-width="1.2" opacity="0.6">
    <line x1="70" y1="80" x2="130" y2="80"/><line x1="130" y1="80" x2="190" y2="80"/><line x1="190" y1="80" x2="250" y2="80"/>
    <line x1="70" y1="140" x2="130" y2="140"/><line x1="130" y1="140" x2="190" y2="140"/><line x1="190" y1="140" x2="250" y2="140"/>
    <line x1="70" y1="80" x2="70" y2="140"/><line x1="130" y1="80" x2="130" y2="140"/><line x1="190" y1="80" x2="190" y2="140"/><line x1="250" y1="80" x2="250" y2="140"/>
    <line x1="70" y1="80" x2="130" y2="140"/><line x1="130" y1="80" x2="190" y2="140"/><line x1="190" y1="80" x2="250" y2="140"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="70" cy="80" r="5"/><circle cx="130" cy="80" r="5"/><circle cx="190" cy="80" r="5"/><circle cx="250" cy="80" r="5"/>
    <circle cx="70" cy="140" r="5"/><circle cx="130" cy="140" r="5"/><circle cx="190" cy="140" r="5"/><circle cx="250" cy="140" r="5"/>
  </g>
  <text x="180" y="184" text-anchor="middle" font-size="11.5" fill="var(--text)">an error is contradicted from several directions</text>
  <text x="620" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">corridor — a chain</text>
  <g stroke="var(--primary)" stroke-width="1.2" opacity="0.6">
    <line x1="430" y1="110" x2="490" y2="110"/><line x1="490" y1="110" x2="550" y2="112"/><line x1="550" y1="112" x2="610" y2="116"/>
    <line x1="610" y1="116" x2="670" y2="124"/><line x1="670" y1="124" x2="730" y2="136"/><line x1="730" y1="136" x2="790" y2="152"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="430" cy="110" r="5"/><circle cx="490" cy="110" r="5"/><circle cx="550" cy="112" r="5"/>
    <circle cx="610" cy="116" r="5"/><circle cx="670" cy="124" r="5"/><circle cx="730" cy="136" r="5"/><circle cx="790" cy="152" r="5"/>
  </g>
  <line x1="430" y1="110" x2="790" y2="110" stroke="var(--accent-green)" stroke-width="1.6" stroke-dasharray="6 4"/>
  <text x="620" y="184" text-anchor="middle" font-size="11.5" fill="var(--text)">each error is inherited by everything downstream</text>
  <line x1="90" y1="240" x2="90" y2="330" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="330" x2="800" y2="330" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="445" y="366" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">distance from the nearest control →</text>
  <polyline points="90,328 200,322 320,310 440,290 560,282 680,264 790,242" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <circle cx="90" cy="328" r="6" fill="var(--accent-green)"/>
  <text x="106" y="316" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">zero at the control</text>
  <text x="700" y="234" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">grows faster than linearly</text>
</svg>

*Figure 1 — The structural difference. A corridor has no second dimension in which to contradict an error, so what would be a local wobble in a block becomes a systematic bend.*

## Minimal reproducible solution

Measure the drift before attempting to fix it, because its *shape* names the missing constraint.

```python
import numpy as np


def drift_profile(stations: np.ndarray, control_idx: list[int]) -> dict:
    """Residual from a straight-line fit, as a function of along-track distance.

    Fits the corridor's principal axis, then reports cross-track and vertical
    departure per station relative to the nearest control point.
    """
    centred = stations - stations.mean(axis=0)
    axis = np.linalg.svd(centred[:, :2], full_matrices=False)[2][0]
    along = centred[:, :2] @ axis
    cross = centred[:, :2] @ np.array([-axis[1], axis[0]])

    anchors = along[control_idx]
    distance = np.abs(along[:, None] - anchors[None, :]).min(axis=1)

    order = np.argsort(distance)
    return {
        "distance_m": distance[order],
        "cross_track_m": cross[order],
        "vertical_m": centred[order, 2],
        "corridor_length_m": float(along.max() - along.min()),
    }


def classify_drift(profile: dict) -> str:
    """A curved profile is drift; a step is something else."""
    d, c = profile["distance_m"], profile["cross_track_m"]
    if d.max() < 1.0:
        return "no unconstrained span — drift is not the explanation"
    lin = np.polyfit(d, c, 1)
    quad = np.polyfit(d, c, 2)
    lin_rms = float(np.sqrt(np.mean((np.polyval(lin, d) - c) ** 2)))
    quad_rms = float(np.sqrt(np.mean((np.polyval(quad, d) - c) ** 2)))
    if quad_rms < lin_rms * 0.6:
        return "curved with distance — classic accumulation drift"
    if lin_rms < np.std(c) * 0.5:
        return "linear with distance — a scale or heading error, not accumulation"
    return "no clear trend — look for a local defect rather than drift"
```

Separating curved from linear matters because they have different fixes. Curvature is accumulation, and the remedy is more constraints along the corridor. A linear departure is a single systematic error — a scale factor, or a heading rotation — applied uniformly, and adding control does not remove it so much as hide it at the points you added.

The intervention that works is to break the chain into shorter unconstrained spans. Control every one to two kilometres turns one eight-kilometre accumulation into four two-kilometre ones, and because the growth is super-linear the total is far less than a quarter.

```python
def required_control_spacing(corridor_length_m: float, tolerance_m: float,
                             observed_drift_m: float,
                             observed_span_m: float) -> float:
    """Span between control points that keeps drift inside tolerance.

    Uses the measured drift at a measured span and assumes quadratic growth,
    which matches the observed behaviour of chained blocks more closely than
    a linear model and is conservative if the true exponent is lower.
    """
    if observed_span_m <= 0 or observed_drift_m <= 0:
        raise ValueError("need a measured drift over a measured span")
    k = observed_drift_m / observed_span_m ** 2
    return float((tolerance_m / k) ** 0.5)
```

## Edge-case matrix

| Observation | Meaning | Action |
| --- | --- | --- |
| Curved cross-track profile | Accumulation | Denser control along the corridor |
| Linear cross-track profile | Heading or scale error | Fix the systematic term; control hides it |
| Vertical drift only | Weak height geometry | Add oblique imagery or cross strips |
| Step at one point | A local join, not drift | Treat as a bridge problem |
| Drift symmetric about the centre | Control only at the centre | Move control to the ends |
| Drift on one side only | Control only at one end | Anchor both ends |
| No unconstrained span | Not drift | Look elsewhere entirely |
| Drift changes between runs | Non-determinism, not geometry | Pin the worker count first |

The vertical-only row is worth calling out. Height is the weakest direction in nadir photogrammetry regardless of block shape, and on a corridor it is weak *and* chained. Cross strips flown perpendicular to the corridor at intervals are the geometric fix — each one turns a point on the chain into a small network — and they are cheaper than they look because they need only be a few frames long.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="xstr-t xstr-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="xstr-t">Cross strips convert chain segments into small networks</title>
  <desc id="xstr-d">A corridor flight drawn as two parallel passes along a pipeline. In the first version, only the two parallel passes exist, so the block is a chain and drift accumulates along its whole length. In the second, three short perpendicular cross strips are flown at intervals, each only a few frames long. At each cross strip the images gain neighbours in a second direction, so the chain is interrupted by small two-dimensional networks that arrest accumulation. A note gives the cost as a few minutes of extra flying per cross strip against a drift reduction of roughly the square of the segment ratio.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="430" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">corridor alone — one long chain</text>
  <g stroke="var(--primary)" stroke-width="2.6" fill="none">
    <line x1="60" y1="90" x2="800" y2="90"/>
    <line x1="60" y1="120" x2="800" y2="120"/>
  </g>
  <text x="430" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">accumulation runs the full length</text>
  <text x="430" y="204" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">with three short cross strips</text>
  <g stroke="var(--primary)" stroke-width="2.6" fill="none">
    <line x1="60" y1="250" x2="800" y2="250"/>
    <line x1="60" y1="280" x2="800" y2="280"/>
  </g>
  <g stroke="var(--accent-green)" stroke-width="2.6" fill="none">
    <line x1="245" y1="228" x2="245" y2="302"/>
    <line x1="430" y1="228" x2="430" y2="302"/>
    <line x1="615" y1="228" x2="615" y2="302"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="245" cy="265" r="5"/><circle cx="430" cy="265" r="5"/><circle cx="615" cy="265" r="5"/>
  </g>
  <text x="245" y="326" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-green)">network</text>
  <text x="430" y="326" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-green)">network</text>
  <text x="615" y="326" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-green)">network</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A few minutes of extra flying each, against a drift reduction of roughly the square of the segment-length ratio.</text>
</svg>

*Figure 2 — The geometric fix. A cross strip is short, cheap, and turns one point of the chain into a small network that accumulation cannot pass through unchallenged.*

## Verification snippet

The honest measure is checkpoints along the corridor, particularly at the points furthest from any control.

```python
import numpy as np


def assert_no_residual_drift(check_errors_m: np.ndarray,
                             distance_from_control_m: np.ndarray,
                             tolerance_m: float) -> None:
    """Checkpoint error must not trend with distance from control."""
    assert check_errors_m.max() <= tolerance_m, (
        f"worst checkpoint error {check_errors_m.max():.3f} m exceeds "
        f"tolerance {tolerance_m:.3f} m")

    # A correlation with distance means drift remains, even inside tolerance.
    if len(check_errors_m) >= 4:
        r = float(np.corrcoef(distance_from_control_m, check_errors_m)[0, 1])
        assert r < 0.7, (
            f"checkpoint error correlates with distance from control (r={r:.2f}) "
            "— drift is present and a longer corridor will exceed tolerance")
```

The correlation test is the part that generalises. A corridor can pass its tolerance today and carry a clear distance trend, which means the same configuration on a longer job will fail — and that is worth knowing before the longer job is quoted, not after.

One planning consequence is worth stating plainly, because it changes what gets quoted rather than what gets processed. Drift is a property of the *flight geometry*, so it is decided before any imagery is captured and it cannot be recovered afterwards by better processing. A corridor flown as two parallel passes with control only at its ends has an accuracy ceiling set by its length, and no solver setting raises that ceiling. Estimating the expected drift at quote time — from a previous corridor of known length and known control spacing — turns an unpleasant discovery at delivery into a line item for two extra control points and three cross strips.

## When to escalate

- **Drift persists after doubling the control density.** The accumulation is not the dominant term; look for an unmodelled systematic, most often lens distortion absorbed imperfectly, whose signature is described in [automating camera intrinsic matrix extraction](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/automating-camera-intrinsic-matrix-extraction/).
- **Vertical drift only, with cross strips already flown.** The geometry is as good as nadir imagery allows. Oblique imagery at the ends, or an independent levelling run on the checkpoints, is the next step.
- **The corridor is split into submodels rather than bent.** Different failure entirely — the chain is broken rather than bending, and the diagnosis is in [fixing an OpenSfM reconstruction split into multiple submodels](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/fixing-opensfm-reconstruction-split-into-multiple-submodels/).

## Related

- [Troubleshooting alignment and matching failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/)
- [Optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)

← [Troubleshooting Alignment and Matching Failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/)

<svg viewBox="0 0 860 380" role="img" aria-labelledby="spc-t spc-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="spc-t">Drift against control spacing, at quadratic growth</title>
  <desc id="spc-d">A chart of maximum drift against the spacing between control points along a corridor, assuming drift grows with the square of the unconstrained span. At four kilometre spacing the drift is well over a metre; at two kilometres it falls to roughly a quarter of that; at one kilometre to about a sixteenth. Horizontal lines mark a five centimetre and a three centimetre tolerance, showing that the required spacing for a tight class is under one kilometre. A note observes that because the growth is quadratic, halving the spacing quarters the drift, which is why adding one intermediate control point is unusually effective.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="252" x2="800" y2="252" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="244" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">5 cm tolerance</text>
  <line x1="90" y1="278" x2="800" y2="278" stroke="var(--accent-red)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="296" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">3 cm tolerance</text>
  <line x1="90" y1="50" x2="90" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="150" y="322" text-anchor="middle">0.5 km</text>
    <text x="300" y="322" text-anchor="middle">1 km</text>
    <text x="480" y="322" text-anchor="middle">2 km</text>
    <text x="660" y="322" text-anchor="middle">3 km</text>
    <text x="790" y="322" text-anchor="middle">4 km</text>
  </g>
  <text x="445" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">spacing between control points along the corridor</text>
  <text x="40" y="176" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 176)">maximum drift</text>
  <polyline points="150,294 300,282 480,236 660,158 790,72" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <circle cx="300" cy="282" r="6" fill="var(--accent-green)"/>
  <text x="312" y="270" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">1 km spacing clears both tolerances</text>
  <text x="430" y="370" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Quadratic growth means halving the spacing quarters the drift, which is why one intermediate point buys so much.</text>
</svg>

*Figure 3 — The spacing that follows from a measured drift. Because the relationship is quadratic rather than linear, the first extra control point in the middle of a corridor is worth far more than the tenth.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Diagnosing Drifting Camera Poses in Corridor Mapping",
  "description": "Measure the drift profile of a long thin block, distinguish accumulation from a systematic error by whether the departure is curved or linear, and break the chain with control and cross strips.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Measure the drift profile",
      "text": "Fit the corridor's principal axis and report cross-track and vertical departure as a function of distance from the nearest control point."
    },
    {
      "@type": "HowToStep",
      "name": "Distinguish curvature from a linear trend",
      "text": "Compare quadratic and linear fits: curvature indicates accumulation that more control will fix, while a linear departure is a scale or heading error that control merely hides."
    },
    {
      "@type": "HowToStep",
      "name": "Break the chain",
      "text": "Derive the control spacing from the measured drift assuming quadratic growth, and fly short perpendicular cross strips so segments of the chain become small two-dimensional networks."
    },
    {
      "@type": "HowToStep",
      "name": "Verify with distance-correlated checkpoints",
      "text": "Require both that checkpoint error is inside tolerance and that it does not correlate with distance from control, since a passing corridor with a distance trend will fail on a longer job."
    }
  ]
}
</script>
