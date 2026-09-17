---
title: "Detecting Blunders in Checkpoint Residuals"
description: "One mistyped coordinate can double a survey's quoted RMSE. Separating genuine blunders from real error — without quietly deleting the evidence — is a defined statistical procedure."
slug: detecting-blunders-in-checkpoint-residuals
type: howto
breadcrumb: "Detecting Blunders"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Detecting Blunders in Checkpoint Residuals

A checkpoint set of twenty produces nineteen residuals under four centimetres and one at thirty-one. The quoted RMSE is 8.2 cm, which fails the specification. Delete the outlier and it becomes 3.1 cm, which passes comfortably.

Both numbers are defensible and only one is honest, and which one depends entirely on *why* that point is at thirty-one centimetres. This page sets out how to answer that question with a procedure rather than an instinct, so that the decision can be written down and defended. It belongs to [checkpoint-based accuracy validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/).

## Blunder versus genuine error

The distinction is about mechanism, not magnitude.

A **blunder** is a point whose measured value is wrong: a transposed northing, a rod height not subtracted, a target photographed after it was moved, a point observed in the wrong datum, two points whose identifiers were swapped in the field book. The reconstruction is fine; the reference is not. Including it measures the note-taking, not the survey.

A **genuine large error** is a point where the reconstruction really is that far out: a corner with no control nearby, a patch of water or moving vegetation, a steep face seen from one direction only. Excluding it hides exactly the weakness the checkpoint existed to expose.

The statistics cannot tell these apart. Only evidence can — which is why a blunder test is a way of *nominating suspects*, never a way of removing them.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="bl1-t bl1-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bl1-t">The same large residual reached by two different mechanisms</title>
  <desc id="bl1-d">Two paths lead to an identical thirty-one centimetre residual. The upper path, labelled blunder, runs from a wrong reference value — a transposed coordinate, an unsubtracted rod height, a moved target — through to the residual, with the note that the reconstruction is correct. The lower path, labelled genuine error, runs from a genuinely weak reconstruction — no nearby control, water, a steep single-view face — through to the same residual, with the note that the reconstruction is wrong. A closing note states that the residual is identical in both cases, so only evidence outside the statistics can distinguish them.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="50" y="70" width="270" height="86" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="185" y="98" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">blunder</text>
  <text x="185" y="120" text-anchor="middle" font-size="11" fill="var(--text)">transposed coordinate, rod height,</text>
  <text x="185" y="138" text-anchor="middle" font-size="11" fill="var(--text)">moved target — the reference is wrong</text>
  <rect x="50" y="244" width="270" height="86" rx="9" fill="var(--accent-red)" opacity="0.22" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="185" y="272" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">genuine error</text>
  <text x="185" y="294" text-anchor="middle" font-size="11" fill="var(--text)">no nearby control, water, steep</text>
  <text x="185" y="312" text-anchor="middle" font-size="11" fill="var(--text)">single-view face — the model is wrong</text>
  <line x1="320" y1="113" x2="520" y2="176" stroke="var(--accent-gold)" stroke-width="2.4"/>
  <line x1="320" y1="287" x2="520" y2="224" stroke="var(--accent-red)" stroke-width="2.4"/>
  <rect x="520" y="160" width="290" height="80" rx="9" fill="var(--primary)" opacity="0.2" stroke="var(--primary)" stroke-width="1.8"/>
  <text x="665" y="192" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">residual = 31 cm</text>
  <text x="665" y="216" text-anchor="middle" font-size="11" fill="var(--text)">identical in both cases</text>
  <text x="430" y="372" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">No statistic separates these. Only evidence outside the residual can.</text>
</svg>

*Figure 1 — Two mechanisms, one number.*

## Minimal reproducible solution

The standard test is the normalised residual against a robust scale. Robust matters: the mean and standard deviation are themselves pulled by the blunder you are trying to find, so a point large enough to matter masks itself.

```python
import numpy as np


def robust_scale(values: np.ndarray) -> float:
    """Median absolute deviation, scaled to be comparable with a standard deviation.

    The 1.4826 factor makes the MAD of normally distributed data equal its
    standard deviation, so the thresholds below keep their usual meaning while
    the estimate itself stays immune to a handful of gross outliers.
    """
    median = np.median(values)
    mad = np.median(np.abs(values - median))
    return float(1.4826 * mad)


def nominate_blunders(residuals: np.ndarray, ids: list[str],
                      *, threshold: float = 3.5) -> list[dict]:
    """Nominate suspect checkpoints. Nominating is not excluding."""
    scale = robust_scale(residuals)
    if scale == 0.0:                       # identical residuals, degenerate set
        return []
    centre = float(np.median(residuals))
    scores = np.abs(residuals - centre) / scale
    return [
        {"id": ids[i], "residual_m": float(residuals[i]),
         "score": float(scores[i]), "threshold": threshold}
        for i in np.argsort(-scores) if scores[i] > threshold
    ]
```

A threshold of 3.5 on the robust score is the usual starting point. It flags roughly one point in two thousand from clean normal data, which on a twenty-point set means a flag is far more likely to be real than to be chance.

## Why the robust scale is not optional

Substituting the ordinary standard deviation produces a test that fails exactly when it is needed. With nineteen residuals near 3 cm and one at 31 cm, the sample standard deviation is inflated by the outlier itself to around 6.5 cm, so the offender scores about 4.3 — near the threshold, and one more blunder would push it safely under. This is *masking*, and it is why a rule of "anything over three sigma" quietly misses pairs of blunders.

```python
def compare_scales(residuals: np.ndarray) -> dict:
    """Show how much the outlier inflates a non-robust scale estimate."""
    classical = float(np.std(residuals, ddof=1))
    robust = robust_scale(residuals)
    worst = float(np.max(np.abs(residuals - np.median(residuals))))
    return {
        "classical_sd_m": classical,
        "robust_scale_m": robust,
        "inflation_factor": classical / robust if robust else float("inf"),
        "worst_score_classical": worst / classical if classical else float("inf"),
        "worst_score_robust": worst / robust if robust else float("inf"),
    }
```

Run this on any set where a nomination sits near the threshold. An inflation factor above about 1.5 says the classical estimate has already been captured by the very points you are testing.

## Investigating a nomination

A nomination is a task, and there are five checks that between them explain almost every real blunder.

**Compare against the field record.** A transposition shows up immediately when the manifest value is set beside the field book. This finds more blunders than the other four combined.

**Check the residual's direction.** A rod height produces a residual that is almost purely vertical and close to a round number — 1.5 m, 2.0 m, or the instrument height. A datum mistake produces a large vertical offset shared by every point, not one.

**Check the pattern across neighbours.** If the three nearest checkpoints are also elevated, the problem is regional weakness, not a bad point. A single high residual surrounded by clean ones points at the point itself.

**Look at the imagery.** Open the photographs covering the target. A target that is partly obscured, badly lit, or visibly in a different place between flight lines answers the question outright.

**Check for a swap.** Two points whose residuals are large and roughly opposite are usually the same two identifiers, exchanged.

```python
def characterise(residual: dict, *, tolerance: float = 0.05) -> list[str]:
    """Cheap hypotheses for a nominated point, to direct the investigation."""
    notes = []
    de, dn, dh = residual["d_east"], residual["d_north"], residual["d_height"]
    horizontal = float(np.hypot(de, dn))

    if abs(dh) > 4 * max(horizontal, 1e-6):
        notes.append("almost purely vertical — check rod or antenna height")
    for common in (1.0, 1.5, 1.8, 2.0):
        if abs(abs(dh) - common) < tolerance:
            notes.append(f"vertical offset near {common} m — likely an instrument height")
    if horizontal > 4 * max(abs(dh), 1e-6):
        notes.append("almost purely horizontal — check identification or transposition")
    if abs(abs(de) - abs(dn)) < tolerance and horizontal > 0.2:
        notes.append("easting and northing offsets similar — possible transposition")
    return notes or ["no characteristic signature — inspect imagery and field record"]
```

<svg viewBox="0 0 880 400" role="img" aria-labelledby="maskeff-t maskeff-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="maskeff-t">Robust and classical scores for the same outlier as blunders accumulate</title>
  <desc id="maskeff-d">Two traces showing the score assigned to the largest residual as additional blunders are introduced into a checkpoint set. The classical score, computed against the sample standard deviation, starts above the threshold with one blunder present and falls steadily as further blunders inflate the estimate, dropping below the threshold by the third. The robust score, computed against the median absolute deviation, stays high and roughly flat throughout. A note states that this is masking, and that it is why a three-sigma rule quietly misses pairs.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="400" fill="var(--surface)"/>
  <line x1="90" y1="56" x2="90" y2="296" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="296" x2="820" y2="296" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="455" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">number of blunders present in the checkpoint set</text>
  <text x="156" y="76" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">robust score</text>
  <polyline points="140,90 300,94 460,92 620,98 780,96" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="156" y="136" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">classical score</text>
  <polyline points="140,150 300,194 460,236 620,264 780,278" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="440" y="368" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">This is masking: each blunder inflates the estimate the next one is tested against.</text>
</svg>

*Figure 3 — Why the scale estimate has to be robust.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Classical sigma used | Large blunders mask themselves | Use the robust scale |
| Two blunders present | Each hides the other | Robust scale handles both |
| Fewer than about eight checkpoints | MAD unstable | Investigate every point by hand |
| Every residual large | Scale inflates, nothing flags | Suspect datum or scale, not points |
| Flagged point simply deleted | Statistics become unfalsifiable | Record the exclusion and the reason |
| Vertical offset near 2 m | Instrument height | Correct the reference, re-run |
| Two opposite large residuals | Identifiers swapped | Swap back and re-run |
| Flagged point at the perimeter | Probably genuine weakness | Keep it; the figure is telling you something |

The fifth row is the one that matters most. An exclusion without a recorded reason turns an accuracy statement into an assertion, because nothing in the manifest lets a reader check whether the removal was justified.

## Verification snippet

```python
def resolve_nomination(nomination: dict, *, verdict: str, evidence: str) -> dict:
    """Close out a nomination with an explicit, recorded decision.

    Every nomination ends in exactly one of three states. The function refuses
    anything else, which is what stops a survey from quietly shipping with a
    point that was removed because it was inconvenient.
    """
    allowed = {"blunder_excluded", "genuine_retained", "corrected_and_reprocessed"}
    if verdict not in allowed:
        raise ValueError(f"verdict must be one of {sorted(allowed)}")
    if verdict == "blunder_excluded" and len(evidence.strip()) < 20:
        raise ValueError("an exclusion needs recorded evidence, not a label")
    return {
        "checkpoint": nomination["id"],
        "residual_m": nomination["residual_m"],
        "score": nomination["score"],
        "verdict": verdict,
        "evidence": evidence,
    }


def audit_exclusions(resolutions: list[dict], total_checkpoints: int) -> dict:
    """Is the exclusion rate itself defensible?"""
    excluded = [r for r in resolutions if r["verdict"] == "blunder_excluded"]
    rate = len(excluded) / total_checkpoints if total_checkpoints else 0.0
    return {
        "excluded": len(excluded),
        "rate": rate,
        # Above roughly one in ten, the problem is the field procedure rather
        # than a run of bad luck, and the survey should be re-observed.
        "acceptable": rate <= 0.10,
        "ids": [r["checkpoint"] for r in excluded],
    }
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="bl2-t bl2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bl2-t">Three permitted outcomes for a nominated checkpoint</title>
  <desc id="bl2-d">A nominated checkpoint feeds an investigation, which must end in exactly one of three recorded outcomes. Excluded as a blunder, which requires written evidence and a corrected field record. Retained as a genuine error, which keeps the residual in the statistics and reports the weakness. Corrected and reprocessed, where the reference value is fixed and the adjustment run again. A closing note states that a fourth outcome — quiet deletion — leaves the accuracy statement unfalsifiable.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="330" y="50" width="200" height="60" rx="9" fill="var(--primary)" opacity="0.2" stroke="var(--primary)" stroke-width="1.8"/>
  <text x="430" y="78" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">nomination</text>
  <text x="430" y="98" text-anchor="middle" font-size="11" fill="var(--text)">investigate</text>
  <line x1="400" y1="110" x2="180" y2="186" stroke="var(--border-strong)" stroke-width="2"/>
  <line x1="430" y1="110" x2="430" y2="186" stroke="var(--border-strong)" stroke-width="2"/>
  <line x1="460" y1="110" x2="680" y2="186" stroke="var(--border-strong)" stroke-width="2"/>
  <rect x="55" y="190" width="250" height="110" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="180" y="218" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">excluded as a blunder</text>
  <text x="180" y="244" text-anchor="middle" font-size="11" fill="var(--text)">written evidence required,</text>
  <text x="180" y="262" text-anchor="middle" font-size="11" fill="var(--text)">field record corrected,</text>
  <text x="180" y="280" text-anchor="middle" font-size="11" fill="var(--text)">exclusion in the manifest</text>
  <rect x="325" y="190" width="210" height="110" rx="9" fill="var(--accent-red)" opacity="0.22" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="430" y="218" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">retained as genuine</text>
  <text x="430" y="244" text-anchor="middle" font-size="11" fill="var(--text)">stays in the statistics,</text>
  <text x="430" y="262" text-anchor="middle" font-size="11" fill="var(--text)">weakness reported</text>
  <rect x="555" y="190" width="250" height="110" rx="9" fill="var(--accent-green)" opacity="0.22" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="680" y="218" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">corrected, reprocessed</text>
  <text x="680" y="244" text-anchor="middle" font-size="11" fill="var(--text)">reference value fixed,</text>
  <text x="680" y="262" text-anchor="middle" font-size="11" fill="var(--text)">adjustment re-run</text>
  <text x="430" y="352" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A fourth outcome — quiet deletion — leaves the accuracy statement unfalsifiable.</text>
</svg>

*Figure 2 — The three endings a nomination is allowed to have.*

## When to escalate

- **More than one checkpoint in ten is nominated.** The field procedure is producing the blunders, and re-observation is cheaper than arguing about which removals are justified.
- **Every residual is large.** This is not a blunder problem. Check the datum, the geoid model and the scale before touching any individual point.
- **A nomination cannot be resolved either way.** Retain it, and say in the report that it was retained without explanation. A slightly worse figure that is true is worth more than a good one that is not.

## Related

- [Checkpoint-Based Accuracy Validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/)
- [Computing RMSE and Accuracy Statistics from Checkpoints](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/computing-rmse-and-accuracy-statistics-from-checkpoints/)
- [Reporting Accuracy in a Machine-Readable Manifest](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/reporting-accuracy-in-a-machine-readable-manifest/)

← [Checkpoint-Based Accuracy Validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Detecting Blunders in Checkpoint Residuals",
  "description": "Separate mistyped or mis-observed checkpoints from genuinely large reconstruction errors using a robust normalised residual test, then resolve every nomination with recorded evidence.",
  "step": [
    {"@type": "HowToStep", "name": "Score residuals against a robust scale", "text": "The median absolute deviation, scaled by 1.4826, resists the very outliers being tested, so a large blunder cannot mask itself the way it does against a sample standard deviation."},
    {"@type": "HowToStep", "name": "Treat a flag as a nomination, not an exclusion", "text": "The statistics cannot distinguish a wrong reference value from a genuinely weak reconstruction; only evidence can."},
    {"@type": "HowToStep", "name": "Characterise the residual's direction", "text": "A purely vertical offset near a round number indicates an instrument height; similar easting and northing offsets indicate a transposition."},
    {"@type": "HowToStep", "name": "Resolve into one of three recorded outcomes", "text": "Excluded with written evidence, retained as genuine, or corrected and reprocessed. Quiet deletion makes the accuracy statement unfalsifiable."},
    {"@type": "HowToStep", "name": "Audit the exclusion rate", "text": "Above roughly one checkpoint in ten, the field procedure is the problem and the survey should be re-observed."}
  ]
}
</script>
