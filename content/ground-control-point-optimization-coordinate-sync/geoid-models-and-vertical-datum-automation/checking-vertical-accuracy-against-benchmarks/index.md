---
title: "Checking Vertical Accuracy Against Benchmarks"
description: "The only test that catches a wrong vertical datum. Choosing benchmarks, separating bias from scatter, handling a benchmark network's own errors, and stating the result defensibly."
slug: checking-vertical-accuracy-against-benchmarks
type: howto
breadcrumb: "Benchmark Checking"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Checking Vertical Accuracy Against Benchmarks

Every internal check a photogrammetry pipeline performs is a consistency check: the residuals, the control fit, the overlap agreement. None of them can detect an error that shifted everything by the same amount, and a wrong vertical datum does exactly that.

The only test that catches it compares the survey against heights established independently — published benchmarks, a levelling run, or control measured by a method that does not share the survey's assumptions. This page covers doing that comparison properly: which points to use, how to read the result, and how to state it in a way that survives a client's own check. It completes [geoid models and vertical datum automation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/).

## What makes a comparison independent

A comparison is only as good as the independence of the reference, and three things can quietly destroy it.

**The reference was used as control.** A point that constrained the adjustment will agree with the survey by construction, whatever the datum. Reference points must be held out.

**The reference came from the same GNSS session.** A base station with a wrong height propagates the same error into both the control and the reference, and they agree perfectly while both are wrong.

**The reference was converted with the same geoid model.** If the published value was itself derived from an ellipsoidal measurement through the model under test, the comparison tests nothing about the model.

A genuinely independent reference is a levelled benchmark: a height established by spirit levelling from a national network, which never touches a satellite or a geoid model.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="bench-t bench-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bench-t">What each kind of reference can and cannot detect</title>
  <desc id="bench-d">Four reference types against what they can detect. A control point used in the adjustment detects nothing, because it agrees by construction. A held-out checkpoint from the same GNSS session detects reconstruction error but not a datum or base-station error, because it shares them. A checkpoint converted with the same geoid model detects reconstruction and base-station error but not a model error. A levelled benchmark from a national network detects all three, because its height was established without a satellite or a geoid model.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <g font-size="11" font-weight="700" fill="var(--primary-700)" text-anchor="middle">
    <text x="530" y="70">reconstruction</text>
    <text x="660" y="70">base station</text>
    <text x="790" y="70">geoid model</text>
  </g>
  <line x1="40" y1="84" x2="820" y2="84" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="12" font-weight="650" fill="var(--text)" text-anchor="end">
    <text x="480" y="126">control used in the adjustment</text>
    <text x="480" y="186">checkpoint, same GNSS session</text>
    <text x="480" y="246">checkpoint, same geoid model</text>
    <text x="480" y="306">levelled benchmark</text>
  </g>
  <g font-size="13" font-weight="700" text-anchor="middle">
    <text x="530" y="128" fill="var(--accent-red)">no</text><text x="660" y="128" fill="var(--accent-red)">no</text>
    <text x="790" y="128" fill="var(--accent-red)">no</text>
    <text x="530" y="188" fill="var(--accent-green)">yes</text><text x="660" y="188" fill="var(--accent-red)">no</text>
    <text x="790" y="188" fill="var(--accent-red)">no</text>
    <text x="530" y="248" fill="var(--accent-green)">yes</text><text x="660" y="248" fill="var(--accent-green)">yes</text>
    <text x="790" y="248" fill="var(--accent-red)">no</text>
    <text x="530" y="308" fill="var(--accent-green)">yes</text><text x="660" y="308" fill="var(--accent-green)">yes</text>
    <text x="790" y="308" fill="var(--accent-green)">yes</text>
  </g>
  <text x="430" y="360" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Only the bottom row tests the datum, because only it was established without one.</text>
  <text x="430" y="386" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Every row above it shares an assumption with the survey and agrees with it for that reason.</text>
</svg>

*Figure 1 — Independence is a property of how the reference was measured, not of whether it was held out.*

## Minimal reproducible solution

```python
import numpy as np


def benchmark_comparison(survey_h: np.ndarray, published_h: np.ndarray,
                         *, published_sigma_m: float = 0.01) -> dict:
    """Compare survey heights against published benchmark values.

    Bias and scatter are reported separately because they mean different
    things: a bias is a datum or systematic error and a scatter is ordinary
    measurement noise, and a single RMSE conflates them.
    """
    d = np.asarray(survey_h, dtype=float) - np.asarray(published_h, dtype=float)
    d = d[np.isfinite(d)]
    if d.size < 2:
        return {"note": "at least two benchmarks are needed"}

    bias = float(np.mean(d))
    scatter = float(np.std(d, ddof=1))
    standard_error = scatter / np.sqrt(d.size)
    combined = float(np.hypot(standard_error, published_sigma_m))

    return {"benchmarks": int(d.size),
            "bias_m": bias, "scatter_m": scatter,
            "bias_uncertainty_m": combined,
            "bias_significant": abs(bias) > 2 * combined,
            "rmse_m": float(np.sqrt(np.mean(d ** 2))),
            "residuals_m": d.tolist()}
```

Folding the published values' own uncertainty into the bias uncertainty is what keeps the conclusion honest. A measured bias of 2 cm against benchmarks known to 1 cm, from four points, is not significantly different from zero — and reporting it as a 2 cm datum error would send somebody looking for a fault that is not there.

## Interpreting the result

The magnitude of the bias usually names its cause, which makes the diagnosis quick.

```python
def diagnose_bias(bias_m: float, local_undulation_m: float,
                  antenna_height_m: float) -> str:
    """Name the likely cause from the size of the bias."""
    candidates = {
        "vertical datum (geoid undulation applied backwards)": 2 * local_undulation_m,
        "vertical datum (geoid undulation not applied)": local_undulation_m,
        "antenna height applied with the wrong sign": 2 * antenna_height_m,
        "antenna height not applied": antenna_height_m,
    }
    for cause, expected in sorted(candidates.items(), key=lambda kv: -abs(kv[1])):
        if abs(abs(bias_m) - abs(expected)) < max(0.1 * abs(expected), 0.02):
            return f"{cause} — the bias matches {expected:+.3f} m"
    if abs(bias_m) < 0.05:
        return "no significant systematic offset"
    return "systematic offset of unknown origin — investigate the control chain"
```

The doubled values are worth including because a sign error is at least as common as an omission, and it produces exactly twice the offset. A bias of 96 m in a region with a 48 m undulation is unmistakable once the doubling is in the candidate list and baffling when it is not.

<svg viewBox="0 0 880 372" role="img" aria-labelledby="benchread-t benchread-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="benchread-t">Reading a benchmark comparison: three patterns and their causes</title>
  <desc id="benchread-d">Three rows. A constant offset across every benchmark, of a metre or more, indicates a vertical datum problem — the wrong geoid, no geoid, or one applied twice. A small constant offset of a few centimetres indicates an antenna or rod height not accounted for, which is arithmetic rather than datum. An offset that varies smoothly across the site indicates a geoid grid of insufficient resolution for the terrain, or a tilted reconstruction, and the two are distinguished by whether the variation follows the geoid's own gradient or the survey's geometry.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">a constant offset of metres</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">vertical datum — wrong geoid, no geoid, or applied twice</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">a constant offset of centimetres</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">antenna or rod height — arithmetic, not datum</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">an offset varying across the site</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">grid resolution or a tilted reconstruction</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The size and the spatial pattern of the offset name the cause between them.</text>
</svg>

*Figure 3 — Three patterns, three quite different remedies.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Benchmark used as control | Agrees by construction | Hold it out |
| Benchmark from the same GNSS session | Shares the base station error | Use a levelled benchmark |
| Published value derived through the same geoid | Tests nothing about the model | Prefer levelled heights |
| Fewer than four benchmarks | Bias uncertain | Report the uncertainty with the bias |
| Benchmark disturbed or destroyed | One large residual | Robust statistics, and inspect it |
| Benchmarks clustered | Bias measured in one place | Distribute across the site |
| Benchmark network has its own tilt | Systematic pattern in residuals | Fit a trend before concluding |
| Survey older than a datum revision | Legitimate difference | Compare the datum definitions |

The clustered-benchmarks row deserves a check of its own, because a bias measured at one end of a site says nothing about the other:

```python
import numpy as np


def benchmark_distribution(positions_xy: np.ndarray, site_bounds: tuple) -> dict:
    """Do the benchmarks cover the site, or one corner of it?"""
    left, bottom, right, top = site_bounds
    site_area = max((right - left) * (top - bottom), 1e-9)

    xy = np.asarray(positions_xy, dtype=float)
    hull_extent = (xy[:, 0].max() - xy[:, 0].min()) * (xy[:, 1].max() - xy[:, 1].min())
    coverage = float(hull_extent / site_area)

    return {"benchmarks": len(xy), "coverage_fraction": coverage,
            "adequate": coverage > 0.3 and len(xy) >= 4,
            "note": ("benchmarks span the site" if coverage > 0.3 else
                     "benchmarks are clustered — the bias is measured where they are "
                     "and says little about the rest of the survey")}
```

## Verification snippet

```python
import numpy as np


def check_for_trend(positions_xy: np.ndarray, residuals_m: np.ndarray) -> dict:
    """Is the difference a constant offset, or does it vary across the site?

    A constant is a datum or antenna error. A trend is a tilt, which points
    at the control distribution or a datum realisation difference rather than
    at the geoid model.
    """
    xy = np.asarray(positions_xy, dtype=float)
    d = np.asarray(residuals_m, dtype=float)
    if d.size < 4:
        return {"note": "need at least four benchmarks to separate a trend"}

    centred = xy - xy.mean(axis=0)
    A = np.column_stack([centred, np.ones(len(d))])
    coeffs, *_ = np.linalg.lstsq(A, d, rcond=None)
    gradient = float(np.hypot(coeffs[0], coeffs[1])) * 1000  # mm per metre
    residual = d - A @ coeffs

    return {"offset_m": float(coeffs[2]),
            "tilt_mm_per_100m": gradient * 100,
            "scatter_after_trend_m": float(np.std(residual, ddof=1)),
            "is_tilt": gradient * 100 > 5.0,
            "note": ("a tilt is present — check control distribution and the datum "
                     "realisation" if gradient * 100 > 5 else
                     "the difference is a constant offset")}
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="bias-t2 bias-d2" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bias-t2">Benchmark residuals for four common causes</title>
  <desc id="bias-d2">Four residual patterns across a site. A correct survey shows residuals scattered about zero within two centimetres. An omitted geoid conversion shows every residual offset by the local undulation of forty-eight metres. An antenna height applied with the wrong sign shows every residual offset by twice the antenna height, about three point six metres. A tilted control network shows residuals rising linearly from minus four centimetres at one end to plus four at the other. A note states that the pattern names the cause without further investigation.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="200" x2="800" y2="200" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="80" y="204" text-anchor="end" font-size="11" fill="var(--muted)">0</text>
  <g fill="var(--accent-green)">
    <circle cx="130" cy="196" r="5"/><circle cx="180" cy="204" r="5"/><circle cx="230" cy="198" r="5"/>
    <circle cx="280" cy="203" r="5"/>
  </g>
  <text x="205" y="166" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">correct — ±2 cm</text>
  <g fill="var(--accent-red)">
    <circle cx="360" cy="96" r="5"/><circle cx="405" cy="94" r="5"/><circle cx="450" cy="98" r="5"/>
    <circle cx="495" cy="95" r="5"/>
  </g>
  <text x="428" y="74" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">geoid not applied — 48 m</text>
  <g fill="var(--accent-gold)">
    <circle cx="560" cy="152" r="5"/><circle cx="600" cy="150" r="5"/><circle cx="640" cy="154" r="5"/>
    <circle cx="680" cy="151" r="5"/>
  </g>
  <text x="620" y="130" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">antenna sign — 3.6 m</text>
  <g fill="var(--primary)">
    <circle cx="700" cy="248" r="5"/><circle cx="735" cy="232" r="5"/>
    <circle cx="770" cy="216" r="5"/><circle cx="795" cy="206" r="5"/>
  </g>
  <line x1="690" y1="254" x2="800" y2="202" stroke="var(--primary)" stroke-width="2" stroke-dasharray="5 4"/>
  <text x="740" y="286" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--primary-700)">tilt — control or datum</text>
  <text x="430" y="336" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The pattern names the cause before any investigation.</text>
  <text x="430" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why bias, tilt and scatter are reported separately rather than as one RMSE.</text>
</svg>

*Figure 2 — Four patterns, four causes, one comparison.*

## Stating the result

A vertical accuracy statement that survives a client's own check has four parts: the number of benchmarks, the bias with its uncertainty, the scatter, and the datum and model the comparison was against.

The most common weakness is stating an RMSE alone. An RMSE of 5 cm made of a 4 cm bias and 3 cm scatter is a datum problem; the same RMSE made of no bias and 5 cm scatter is an ordinary survey. A client checking against their own data will find the first and not the second, and a statement that distinguished them would have avoided the conversation.

```python
def vertical_accuracy_statement(comparison: dict, trend: dict,
                                vertical_datum: str, geoid_model: str) -> str:
    """The paragraph that belongs in the survey report."""
    parts = [
        f"Heights are referenced to {vertical_datum}, converted using the "
        f"{geoid_model} geoid model.",
        f"Compared against {comparison['benchmarks']} independent levelled benchmarks, "
        f"the survey shows a mean difference of {comparison['bias_m']:+.3f} m "
        f"(±{comparison['bias_uncertainty_m']:.3f} m) "
        f"with a scatter of {comparison['scatter_m']:.3f} m.",
    ]
    if trend.get("is_tilt"):
        parts.append(f"A residual tilt of {trend['tilt_mm_per_100m']:.0f} mm per 100 m "
                     "is present across the site.")
    return " ".join(parts)
```

## When to escalate

- **The bias is significant and matches no candidate cause.** Work back through the control chain: base station height, antenna height, the control survey's own datum, then the conversion.
- **No independent benchmarks exist near the site.** A levelling run from the nearest benchmark is the proper answer. Where that is impractical, state that the vertical datum is unverified rather than implying it was checked.
- **The benchmark network itself is suspect.** Older networks have their own distortions. Compare against several benchmarks and treat a consistent pattern as informative rather than as the survey's fault.

## Related

- [Geoid Models and Vertical Datum Automation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/)
- [Checkpoint-Based Accuracy Validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/)
- [Resolving Vertical Datum Mismatch in GCP Heights](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/resolving-vertical-datum-mismatch-in-gcp-heights/)

← [Geoid Models and Vertical Datum Automation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Checking Vertical Accuracy Against Benchmarks",
  "description": "Test a survey's vertical datum against independently levelled benchmarks: hold the references out, separate bias from scatter and tilt, fold the published uncertainty into the conclusion, and state the result so a client's own check agrees with it.",
  "step": [
    {"@type": "HowToStep", "name": "Use a genuinely independent reference", "text": "A control point agrees by construction, a checkpoint from the same GNSS session shares the base station error, and one converted through the same geoid model tests nothing about it."},
    {"@type": "HowToStep", "name": "Separate bias, tilt and scatter", "text": "A constant offset is a datum or antenna error, a tilt points at control distribution, and scatter is ordinary measurement noise; a single RMSE conflates all three."},
    {"@type": "HowToStep", "name": "Fold in the reference's own uncertainty", "text": "A two-centimetre bias from four benchmarks known to a centimetre is not significantly different from zero, and reporting it as a datum error sends somebody chasing a fault that is not there."},
    {"@type": "HowToStep", "name": "Match the bias against candidate causes", "text": "The local undulation, twice it, the antenna height and twice it cover most systematic offsets, and a sign error is at least as common as an omission."},
    {"@type": "HowToStep", "name": "State all four components", "text": "An RMSE alone cannot distinguish a datum problem from an ordinary survey, and a client checking against their own data will find the difference."}
  ]
}
</script>
