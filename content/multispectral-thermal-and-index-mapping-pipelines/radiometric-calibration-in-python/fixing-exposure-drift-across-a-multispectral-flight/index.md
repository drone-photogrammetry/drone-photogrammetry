---
title: "Fixing Exposure Drift Across a Multispectral Flight"
description: "Auto-exposure, sensor warming and gain steps each leave a signature in the reflectance mosaic. Detecting drift from overlap, separating its three causes, and fitting a per-frame correction."
slug: fixing-exposure-drift-across-a-multispectral-flight
type: howto
breadcrumb: "Exposure Drift"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Fixing Exposure Drift Across a Multispectral Flight

The reflectance mosaic has a gradient across it: the first flight line is consistently brighter than the last, by three or four percent, with nothing on the ground to explain it. Or there is a sharp step in the middle, where two adjacent flight lines disagree along their whole shared edge.

Both are drift — a change in the relationship between incident light and recorded digital number that the calibration chain did not remove. The chain normalises out the exposure and gain the camera *reported*, so anything that changes the response without changing those reported values survives it, and there are three such things.

This page covers detecting drift from frame overlap, separating its causes, and fitting a correction that does not destroy real variation. It follows the calibration chain in [radiometric calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/).

## Three causes with three signatures

**Auto-exposure lag.** The camera adjusts exposure as the scene brightness changes, and it adjusts after the change rather than before. Over a boundary between dark crop and bright stubble, several frames are exposed for the wrong scene. The signature is a transient: a few frames out of step, correlated with scene content, recovering within a second or two.

**Sensor warming.** A CMOS sensor's dark current roughly doubles for every 6–8 °C of temperature rise, and the sensor warms through a flight. If the dark level used in calibration was measured cold, the correction is increasingly wrong as the flight proceeds. The signature is monotonic: a smooth gradient from the first line to the last, strongest in the darkest parts of the scene.

**Gain steps.** Where the camera switches ISO, the response changes by a discrete factor, and the reported gain does not always describe the change exactly — sensor gain stages are not perfectly linear. The signature is a step: a discontinuity at a specific frame index, identical across the whole frame.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="drift-t drift-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="drift-t">Three drift signatures across a flight's frame sequence</title>
  <desc id="drift-d">Three stacked traces of residual brightness against frame number across a flight of about nine hundred frames. The auto-exposure trace is flat with three short transients that recover within a few frames each, coinciding with scene boundaries. The sensor-warming trace is a smooth monotonic rise of about four percent from the first frame to the last. The gain-step trace is flat with one discrete step of two percent at frame four hundred and twenty. A note states that the three are separable by shape alone, which is what makes the diagnosis mechanical.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="70" y="52" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-gold)">auto-exposure — transients</text>
  <line x1="70" y1="100" x2="800" y2="100" stroke="var(--border)" stroke-width="1"/>
  <polyline points="70,100 200,100 215,78 235,96 240,100 420,100 435,120 455,102 460,100 620,100 635,80 655,98 660,100 800,100" fill="none" stroke="var(--accent-gold)" stroke-width="2.4"/>
  <text x="70" y="172" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-red)">sensor warming — monotonic</text>
  <line x1="70" y1="220" x2="800" y2="220" stroke="var(--border)" stroke-width="1"/>
  <polyline points="70,232 180,228 290,222 400,216 510,210 620,204 710,200 800,196" fill="none" stroke="var(--accent-red)" stroke-width="2.4"/>
  <text x="70" y="292" text-anchor="start" font-size="12" font-weight="700" fill="var(--primary-700)">gain step — discontinuity</text>
  <line x1="70" y1="340" x2="800" y2="340" stroke="var(--border)" stroke-width="1"/>
  <polyline points="70,344 420,344 420,326 800,326" fill="none" stroke="var(--primary)" stroke-width="2.4"/>
  <text x="430" y="384" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Separable by shape alone — which is what makes the diagnosis mechanical rather than a judgement.</text>
</svg>

*Figure 1 — Three causes, three shapes. Identifying which one is present decides the correction.*

## Minimal reproducible solution

Drift is measured from overlap: where two frames see the same ground, they should report the same reflectance, and the ratio between them is the relative drift.

```python
import numpy as np


def overlap_ratios(frames: list[dict], min_shared_px: int = 2000) -> list[dict]:
    """Relative brightness between every overlapping pair of frames.

    `frames` carry a calibrated array and a mask of the ground each covers.
    Only the shared region is compared, and only where both are valid, so a
    ratio reflects the cameras rather than the scene.
    """
    out = []
    for i, a in enumerate(frames):
        for j in range(i + 1, len(frames)):
            b = frames[j]
            shared = a["footprint"] & b["footprint"]
            if shared.sum() < min_shared_px:
                continue
            va = a["values"][shared]
            vb = b["values"][shared]
            ok = np.isfinite(va) & np.isfinite(vb) & (va > 0) & (vb > 0)
            if ok.sum() < min_shared_px:
                continue
            out.append({"i": i, "j": j,
                        "log_ratio": float(np.median(np.log(vb[ok] / va[ok]))),
                        "pixels": int(ok.sum())})
    return out


def solve_frame_gains(pairs: list[dict], n_frames: int,
                      damping: float = 0.01) -> np.ndarray:
    """Per-frame multiplicative gains that make all overlaps agree.

    Working in logs makes it a linear least-squares problem. The damping row
    anchors the solution, which is otherwise determined only up to a global
    scale — and the global scale is what the panel calibration already fixed.
    """
    rows, rhs = [], []
    for p in pairs:
        row = np.zeros(n_frames)
        row[p["i"]], row[p["j"]] = 1.0, -1.0
        rows.append(row)
        rhs.append(p["log_ratio"])
    for k in range(n_frames):
        row = np.zeros(n_frames)
        row[k] = damping
        rows.append(row)
        rhs.append(0.0)

    log_gain, *_ = np.linalg.lstsq(np.asarray(rows), np.asarray(rhs), rcond=None)
    return np.exp(log_gain)
```

Solving globally rather than chaining frame to frame is what keeps the correction from accumulating error along a flight line. A pairwise chain drifts; a least-squares solve over all overlaps distributes the disagreement and leaves a residual too small to see.

## Constraining the correction so it does not eat real signal

An unconstrained per-frame gain can absorb genuine variation — if a whole flight line really is over a different crop, the solver will happily call that a camera difference. Two constraints prevent it.

```python
import numpy as np


def constrain_gains(gains: np.ndarray, frame_times: np.ndarray,
                    *, max_deviation: float = 0.08,
                    smoothness_s: float = 60.0) -> np.ndarray:
    """Keep the correction small and slowly varying.

    Real drift is gradual and modest; a solved gain of 1.4 on one frame is
    the solver explaining a scene difference. Clipping and temporal smoothing
    together restrict the correction to the shape drift actually takes.
    """
    clipped = np.clip(gains, 1 - max_deviation, 1 + max_deviation)
    smoothed = np.empty_like(clipped)
    for i, t in enumerate(frame_times):
        sel = np.abs(frame_times - t) <= smoothness_s / 2
        smoothed[i] = np.median(clipped[sel])
    return smoothed
```

The smoothing window is the parameter that encodes "drift is slow". A sixty-second median lets a warming trend through and blocks a per-frame correction that would be fitting scene content. Where the diagnosis found a gain step rather than a trend, the window should be applied on each side of the step separately, so the discontinuity survives.

<svg viewBox="0 0 880 310" role="img" aria-labelledby="expdrift-t expdrift-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="expdrift-t">Drift that the exposure record explains and drift that it does not</title>
  <desc id="expdrift-d">Two columns. The explained column lists a step change at a shutter or ISO change, a smooth ramp as the camera tracked brightening conditions, and per-band differences following each band's own exposure, all of which divide out from the recorded exposure fields. The unexplained column lists sensor warm-up over the first minutes of a flight, a drift that continues after exposure normalisation, and a change correlated with temperature rather than with light, none of which the exposure record contains and all of which need either a warm-up period or an empirical drift model.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">the exposure record explains</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">a step at a shutter or ISO change</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">a smooth ramp tracking conditions</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">per-band differences following each band's exposure</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">all of it divides out</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">it does not explain</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">sensor warm-up over the first minutes</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">drift continuing after normalisation</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">change correlated with temperature, not light</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">needs a warm-up period or a drift model</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Normalise by exposure first; whatever is left is the drift actually worth modelling.</text>
</svg>

*Figure 3 — Subtract what the camera recorded before modelling anything.*

## Edge-case matrix

| Situation | Signature | Handling |
| --- | --- | --- |
| Auto-exposure transients | Short spikes at scene boundaries | Fix exposure at capture; correct per frame if not |
| Sensor warming | Smooth monotonic trend | Temperature-dependent dark model, or a fitted trend |
| Gain step | Discontinuity at one frame | Solve the two segments separately |
| A genuinely different flight line | Looks like a step | Constrain the correction; check the ground |
| Very low overlap | Few pairs, unstable solve | Raise overlap; the solve needs redundancy |
| Water or shadow in the overlap | Ratios dominated by non-surfaces | Mask before computing ratios |
| Drift in one band only | Band-specific sensor issue | Solve per band; never share a correction |
| Correction exceeds 8 % | Not drift | Investigate before applying anything |

## Verification snippet

```python
import numpy as np


def residual_after_correction(pairs: list[dict], gains: np.ndarray) -> dict:
    """How well the solved gains reconcile the overlaps."""
    before, after = [], []
    for p in pairs:
        before.append(p["log_ratio"])
        after.append(p["log_ratio"] - (np.log(gains[p["i"]]) - np.log(gains[p["j"]])))
    b, a = np.abs(np.asarray(before)), np.abs(np.asarray(after))
    return {"pairs": len(pairs),
            "median_disagreement_before": float(np.median(b)),
            "median_disagreement_after": float(np.median(a)),
            "improvement": float(1 - np.median(a) / max(np.median(b), 1e-9)),
            "ok": float(np.median(a)) < 0.01}
```

A median residual under about one percent in log space means the overlaps now agree to within a percent, which is below anything visible in a mosaic and below the accuracy any index claims.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="gsolve-t gsolve-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gsolve-t">Chained against globally solved gain corrections along a flight line</title>
  <desc id="gsolve-d">A flight line of twelve frames with their correction factors plotted. The chained solution, propagating frame to frame from the first, accumulates error and reaches a seven percent deviation by the twelfth frame. The globally solved version stays within one percent of unity across all twelve, because the disagreement is distributed across every overlap rather than accumulated along a path. A note states that the chained result looks correct at every individual junction and is wrong overall.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="90" y1="70" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="180" x2="800" y2="180" stroke="var(--border)" stroke-width="1.2" stroke-dasharray="5 4"/>
  <text x="80" y="184" text-anchor="end" font-size="11" fill="var(--muted)">1.00</text>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="130" y="312">1</text><text x="310" y="312">4</text>
    <text x="490" y="312">8</text><text x="730" y="312">12</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">frame along the flight line</text>
  <polyline points="130,180 190,174 250,166 310,156 370,148 430,138 490,128 550,118 610,110 670,100 730,92" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="600" y="90" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">chained — 7 % by frame 12</text>
  <polyline points="130,180 190,178 250,182 310,179 370,181 430,178 490,182 550,180 610,178 670,181 730,179" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="240" y="212" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">globally solved — within 1 %</text>
  <text x="430" y="372" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The chained result is correct at every junction and wrong overall, which is why it survives review.</text>
</svg>

*Figure 2 — Why the correction is solved rather than propagated.*

## Preventing it at capture

Most drift is avoidable, and the avoidance is cheaper than every correction above.

**Fix the exposure.** Radiometric capture with auto-exposure active introduces a per-frame variable that the calibration must then undo. Setting shutter, aperture and ISO from a test shot over a representative part of the site removes the transient class of drift entirely, at the cost of accepting clipping in the brightest areas.

**Let the camera warm up.** A sensor powered on and flown immediately warms fastest during the first few minutes, which is exactly when the flight starts. Five minutes of idle time on the ground moves the steepest part of the warming curve out of the survey.

**Avoid ISO changes mid-flight.** Where the camera must change gain, doing it between flight lines rather than within one keeps the discontinuity aligned with a mosaic seam instead of cutting across a field.

None of these requires equipment. All three are flight-plan or checklist items, and a survey flown with them needs the correction on this page as a verification rather than as a repair.

## When to escalate

- **The solved correction exceeds about eight percent.** That is not drift. Look for a gain step the metadata did not report, a change in aperture, or a calibration applied with the wrong panel values.
- **Drift appears in one band only.** A single sensor is misbehaving. Correcting it per band is right in the short term, and the hardware needs checking.
- **The correction reconciles overlaps and the index still shows flight-line structure.** The residual is likely band misalignment or vignetting rather than exposure, both of which produce frame-correlated patterns of their own.

## Related

- [Radiometric Calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/)
- [Correcting Vignetting and Lens Falloff](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/correcting-vignetting-and-lens-falloff/)
- [Colour Balancing Images Before Mosaicking](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/colour-balancing-images-before-mosaicking/)

← [Radiometric Calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Exposure Drift Across a Multispectral Flight",
  "description": "Detect and correct brightness drift across a multispectral flight by measuring overlap ratios, solving per-frame gains globally, constraining the correction so it cannot absorb real variation, and preventing the three causes at capture.",
  "step": [
    {"@type": "HowToStep", "name": "Identify the signature", "text": "Auto-exposure lag appears as short transients, sensor warming as a monotonic trend, and a gain change as a discrete step; the three are separable by shape alone."},
    {"@type": "HowToStep", "name": "Measure ratios over overlap", "text": "Where two frames see the same ground they should report the same reflectance, and the median log ratio between them is the relative drift."},
    {"@type": "HowToStep", "name": "Solve globally, not by chaining", "text": "Propagating a correction frame to frame accumulates error along a flight line; a least-squares solve over all overlaps distributes it instead."},
    {"@type": "HowToStep", "name": "Constrain the correction", "text": "Clipping to a few percent and smoothing over about a minute restricts the fit to the shape drift actually takes, so it cannot absorb a genuinely different flight line."},
    {"@type": "HowToStep", "name": "Prevent it at capture", "text": "Fixed exposure, a warm-up period and ISO changes only between flight lines remove most drift before any correction is needed."}
  ]
}
</script>
