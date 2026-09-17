---
title: "Validating Classification Against Manual Samples"
description: "A rendering shows spread, not bias. How many samples a classification check needs, how to place them without bias, and what the resulting confusion matrix licenses you to claim."
slug: validating-classification-against-manual-samples
type: howto
breadcrumb: "Validating Classification"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Validating Classification Against Manual Samples

Classification results are almost always accepted on sight. Somebody colours the cloud by class, rotates it, decides the buildings look like buildings, and the run proceeds. That check is real but narrow: it detects gross failures — everything in one class, a roof shaped like a hill — and is blind to the two errors that actually reach a client. A uniform bias in the ground class produces a terrain model that is smooth, plausible and wrong. A modest confusion rate between vegetation and buildings produces footprints that are fine everywhere the reviewer happened to look.

This page covers the sampling design and the statistics that turn "it looks right" into a number, and it is the check referenced throughout [classifying point clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/).

## Why sighted inspection fails on exactly the errors that matter

A rendering shows the *shape* of a surface. Shape is a function of the spread of errors around their own mean — the roughness — and vegetation misclassification barely changes that. A ground class that consistently sits on top of 25 cm of grass is as smooth as one sitting on the soil; it is simply 25 cm higher. There is no visual cue whatsoever, because there is nothing in the frame to compare against.

The same logic applies to class confusion. If four percent of tree points are labelled building, they form scattered fragments rather than a visible block, and a reviewer rotating the cloud sees exactly what they expect. The error surfaces later, when somebody dissolves the building class into polygons and gets three hundred spurious footprints.

Both errors are detectable with very few samples, because both are *mean* effects rather than tail effects, and means converge quickly.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="samp-t samp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="samp-t">How the uncertainty in a measured bias shrinks with sample count</title>
  <desc id="samp-d">A curve showing the ninety-five percent confidence half-width on an estimated ground bias against the number of validation samples, for a per-sample scatter of eight centimetres. At ten samples the half-width is about five centimetres, at thirty it is about three, at sixty about two, and at two hundred about one. A marked band shows the region below three centimetres where the estimate is tight enough to act on. A note states that thirty well-placed samples are enough to detect the biases that matter, which is roughly an hour of work.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="90" y="250" width="710" height="50" fill="var(--accent-green)" opacity="0.13"/>
  <text x="700" y="278" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">tight enough to act on</text>
  <line x1="90" y1="60" x2="90" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="322" text-anchor="middle">5</text>
    <text x="230" y="322" text-anchor="middle">15</text>
    <text x="370" y="322" text-anchor="middle">30</text>
    <text x="510" y="322" text-anchor="middle">60</text>
    <text x="650" y="322" text-anchor="middle">120</text>
    <text x="790" y="322" text-anchor="middle">200</text>
  </g>
  <text x="445" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">validation samples</text>
  <text x="40" y="180" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 180)">bias uncertainty</text>
  <polyline points="90,96 160,146 230,186 300,214 370,236 440,252 510,264 580,274 650,282 720,288 790,292" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <circle cx="370" cy="236" r="6" fill="var(--accent-gold)"/>
  <text x="370" y="218" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">30 samples ≈ ±3 cm</text>
  <text x="430" y="376" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Diminishing returns set in early: the hundredth sample buys a tenth of what the tenth bought.</text>
</svg>

*Figure 1 — The economics of validation. Thirty samples resolve the errors that matter; nobody needs three hundred.*

## Minimal reproducible solution

The sample set must be placed by a rule rather than by hand, because hand-placed samples land where the technician expects to find problems, and that is a biased estimator of the site. Stratify by class and by an independent covariate — slope works well — then draw at random inside each stratum.

```python
import json
import numpy as np
import pdal


def draw_validation_samples(las_path: str, per_stratum: int = 8,
                            seed: int = 0) -> list[dict]:
    """Stratified random sample locations for manual classification checking.

    Strata are (class, slope band). Hand-picked samples cluster where the
    technician suspects trouble, which measures the technician rather than the
    classification; a seeded random draw inside each stratum does not.
    """
    pipe = pdal.Pipeline(json.dumps({"pipeline": [
        las_path,
        {"type": "filters.hag_nn"},
        {"type": "filters.covariancefeatures", "knn": 24,
         "feature_set": "Dimensionality"},
    ]}))
    pipe.execute()
    a = pipe.arrays[0]

    rng = np.random.default_rng(seed)
    slope_band = np.digitize(1.0 - a["Planarity"], [0.05, 0.2, 0.5])
    samples = []
    for cls in np.unique(a["Classification"]):
        for band in range(4):
            idx = np.flatnonzero((a["Classification"] == cls) & (slope_band == band))
            if idx.size == 0:
                continue
            take = rng.choice(idx, size=min(per_stratum, idx.size), replace=False)
            for i in take:
                samples.append({
                    "x": float(a["X"][i]), "y": float(a["Y"][i]),
                    "z": float(a["Z"][i]),
                    "assigned_class": int(a["Classification"][i]),
                    "slope_band": int(band),
                    "true_class": None,       # filled in by the reviewer
                })
    return samples
```

Leaving `true_class` as `None` and having a reviewer fill it in from the imagery — without seeing `assigned_class` — is what keeps the exercise honest. A reviewer shown the machine's answer agrees with it far more often than one who is not.

From the completed sheet, two numbers come out: a confusion matrix for the class labels, and a height bias for the ground class.

```python
import numpy as np


def confusion_and_bias(samples: list[dict],
                       measured_ground_z: dict[int, float]) -> dict:
    """Confusion matrix over all classes, plus ground-class height bias.

    `measured_ground_z` maps a sample index to a surveyed ground height where
    one exists — checkpoints, or a total-station shot. Absent that, the bias
    term is skipped and only the label agreement is reported.
    """
    labels = sorted({s["assigned_class"] for s in samples}
                    | {s["true_class"] for s in samples if s["true_class"]})
    index = {c: i for i, c in enumerate(labels)}
    m = np.zeros((len(labels), len(labels)), dtype=int)
    for s in samples:
        if s["true_class"] is None:
            continue
        m[index[s["true_class"]], index[s["assigned_class"]]] += 1

    per_class = {}
    for c, i in index.items():
        tp = m[i, i]
        per_class[int(c)] = {
            "recall": float(tp / m[i].sum()) if m[i].sum() else float("nan"),
            "precision": float(tp / m[:, i].sum()) if m[:, i].sum() else float("nan"),
        }

    resid = [samples[i]["z"] - z for i, z in measured_ground_z.items()
             if samples[i]["assigned_class"] == 2]
    r = np.asarray(resid, dtype=float)
    return {
        "labels": [int(c) for c in labels],
        "matrix": m.tolist(),
        "per_class": per_class,
        "overall_accuracy": float(np.trace(m) / m.sum()) if m.sum() else float("nan"),
        "ground_bias_m": float(np.mean(r)) if r.size else None,
        "ground_rmse_m": float(np.sqrt(np.mean(r ** 2))) if r.size else None,
        "ground_n": int(r.size),
    }
```

## Edge-case matrix

| Sampling variant | What it measures | Verdict |
| --- | --- | --- |
| Hand-picked "interesting" points | The reviewer's suspicions | Not a validation |
| Uniform random over the whole cloud | Mostly ground, since ground dominates | Rare classes never sampled |
| Stratified by class | Every class, including rare ones | Correct; weight results by class share |
| Stratified by class and slope | Class and terrain interaction | Best; catches slope-dependent failures |
| Reviewer sees the assigned class | Agreement, not accuracy | Blind the reviewer |
| Samples drawn from one flight line | That line's geometry | Spread across the survey |
| Fewer than ~10 per class | Nothing usable | Increase or drop the class from the claim |
| Checkpoints reused as samples | Ground bias only | Fine for bias; not for label accuracy |

The last row is worth taking advantage of. Any project doing [checkpoint-based accuracy validation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/) already has surveyed ground points, and they are exactly the truth data the ground-bias term needs — at no extra field cost.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="cm-t cm-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cm-t">A worked confusion matrix and the two claims it supports</title>
  <desc id="cm-d">A four-by-four confusion matrix of true class against assigned class for ground, low vegetation, high vegetation and building. The diagonal holds the large counts: thirty ground, eighteen low vegetation, twenty-six high vegetation and twenty-two building. Off-diagonal cells show six true low vegetation points assigned to ground, four true high vegetation points assigned to building, and two true building points assigned to high vegetation. Annotations read off ground recall of eighty-three percent and building precision of eighty-five percent, and note that the six low vegetation points assigned to ground are the source of a positive height bias.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="430" y="40" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">assigned class →</text>
  <text x="40" y="200" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)" transform="rotate(-90 40 200)">true class ↓</text>
  <g font-size="11.5" font-weight="650" fill="var(--text)">
    <text x="240" y="76" text-anchor="middle">ground</text>
    <text x="370" y="76" text-anchor="middle">low veg</text>
    <text x="500" y="76" text-anchor="middle">high veg</text>
    <text x="630" y="76" text-anchor="middle">building</text>
    <text x="160" y="116" text-anchor="end">ground</text>
    <text x="160" y="176" text-anchor="end">low veg</text>
    <text x="160" y="236" text-anchor="end">high veg</text>
    <text x="160" y="296" text-anchor="end">building</text>
  </g>
  <g stroke="var(--border)" stroke-width="1">
    <rect x="180" y="88" width="120" height="40" fill="var(--accent-green)" opacity="0.4"/>
    <rect x="310" y="88" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="440" y="88" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="570" y="88" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="180" y="148" width="120" height="40" fill="var(--accent-red)" opacity="0.3"/>
    <rect x="310" y="148" width="120" height="40" fill="var(--accent-green)" opacity="0.4"/>
    <rect x="440" y="148" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="570" y="148" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="180" y="208" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="310" y="208" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="440" y="208" width="120" height="40" fill="var(--accent-green)" opacity="0.4"/>
    <rect x="570" y="208" width="120" height="40" fill="var(--accent-gold)" opacity="0.35"/>
    <rect x="180" y="268" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="310" y="268" width="120" height="40" fill="var(--surface-2)"/>
    <rect x="440" y="268" width="120" height="40" fill="var(--accent-gold)" opacity="0.35"/>
    <rect x="570" y="268" width="120" height="40" fill="var(--accent-green)" opacity="0.4"/>
  </g>
  <g font-size="12.5" font-weight="650" fill="var(--text)" text-anchor="middle">
    <text x="240" y="114">30</text><text x="370" y="114">0</text><text x="500" y="114">0</text><text x="630" y="114">0</text>
    <text x="240" y="174">6</text><text x="370" y="174">18</text><text x="500" y="174">0</text><text x="630" y="174">0</text>
    <text x="240" y="234">0</text><text x="370" y="234">0</text><text x="500" y="234">26</text><text x="630" y="234">4</text>
    <text x="240" y="294">0</text><text x="370" y="294">0</text><text x="500" y="294">2</text><text x="630" y="294">22</text>
  </g>
  <text x="430" y="342" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">ground recall 83 % · building precision 85 % · overall 88 %</text>
  <text x="430" y="368" text-anchor="middle" font-size="11.5" fill="var(--accent-red)">The six low-vegetation points called ground are the height bias, in a single cell.</text>
</svg>

*Figure 2 — One matrix, two findings. The off-diagonal cell in the second row is both a label error and the cause of a systematic elevation offset.*

## Verification snippet

The validation itself needs a gate, or it becomes a number somebody records and nobody reads.

```python
def gate_classification(report: dict, *, min_ground_recall: float = 0.90,
                        max_ground_bias_m: float = 0.08,
                        min_overall: float = 0.85) -> None:
    """Fail the run on a classification that does not meet the stated standard."""
    g = report["per_class"].get(2, {})
    if g.get("recall", 0) < min_ground_recall:
        raise ValueError(
            f"ground recall {g.get('recall'):.2f} below {min_ground_recall} — "
            "terrain products would inherit the gaps")
    bias = report.get("ground_bias_m")
    if bias is not None and abs(bias) > max_ground_bias_m:
        raise ValueError(
            f"ground bias {bias:+.3f} m exceeds {max_ground_bias_m} m — "
            "every elevation in the deliverable is offset by this amount")
    if report["overall_accuracy"] < min_overall:
        raise ValueError(f"overall accuracy {report['overall_accuracy']:.2f} below standard")
```

Stating the bias tolerance in metres rather than as a percentage is deliberate: a client's tolerance is a distance, and converting it into a classification metric is the pipeline's job, not theirs.

<svg viewBox="24 66 812 292" role="img" aria-labelledby="gate-t gate-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gate-t">Where the validation gate sits in the run</title>
  <desc id="gate-d">A linear sequence with a gate. Classification produces a classified cloud, which passes into a stratified sample draw and a blind review. The review result enters a gate that tests ground recall, ground bias and overall accuracy. A pass releases the cloud to volume, change detection and surface products. A failure returns to parameter tuning, and the loop is recorded in the run manifest so the number of attempts is visible. A note states that without the gate the validation becomes a number nobody reads.</desc>
  <rect class="svg-canvas" x="24" y="66" width="812" height="292" fill="var(--surface)"/>
  <defs>
    <marker id="gate-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.5" marker-end="url(#gate-arrow)">
    <path d="M216,110 L244,110"/>
    <path d="M416,110 L444,110"/>
    <path d="M616,110 L644,110"/>
    <path d="M540,152 L540,206"/>
    <path d="M330,240 L330,140"/>
  </g>
  <rect x="40" y="82" width="176" height="56" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="128" y="116" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">classified cloud</text>
  <rect x="246" y="82" width="170" height="56" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="331" y="107" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">stratified draw</text>
  <text x="331" y="126" text-anchor="middle" font-size="11" fill="var(--muted)">seeded, per class</text>
  <rect x="446" y="82" width="170" height="56" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="531" y="107" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">blind review</text>
  <text x="531" y="126" text-anchor="middle" font-size="11" fill="var(--muted)">labels hidden</text>
  <rect x="646" y="82" width="174" height="56" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="733" y="107" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">gate</text>
  <text x="733" y="126" text-anchor="middle" font-size="11" fill="var(--primary-700)">recall · bias · overall</text>
  <rect x="446" y="208" width="188" height="60" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="540" y="232" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">retune parameters</text>
  <text x="540" y="252" text-anchor="middle" font-size="11" fill="var(--muted)">attempt count recorded</text>
  <rect x="230" y="212" width="200" height="56" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="330" y="246" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">release to products</text>
  <text x="430" y="312" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">The loop is recorded, so "we tried eleven parameter sets" is visible rather than folklore.</text>
  <text x="430" y="338" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A validation without a gate is a number in a log file.</text>
</svg>

*Figure 3 — Validation as a stage with an exit condition, not a report appended after the fact.*

## Keeping the validation cheap enough to actually run

A check that takes a day is a check that gets skipped under deadline, and a skipped check is worse than no check because the pipeline still claims to have one. Three practices keep the cost low enough that it happens on every job.

**Reuse the review effort across runs.** The sample locations are coordinates, and the true labels attached to them do not change when a parameter does. Store the reviewed sheet keyed by coordinate, and a re-run after a parameter change is a re-scoring rather than a re-review — seconds instead of an hour. Only new strata, or a materially different flight, need fresh labelling.

```python
import json
from pathlib import Path


def rescore_against_cached_truth(samples: list[dict], truth_cache: str,
                                 tol: float = 0.05) -> list[dict]:
    """Attach previously reviewed labels to a freshly classified cloud.

    Matching on rounded coordinates is enough: the samples are drawn from the
    same survey, so a point either exists at that location or the sample is
    new and needs a reviewer.
    """
    cache = {tuple(k.split(",")): v
             for k, v in json.loads(Path(truth_cache).read_text()).items()}
    out = []
    for s in samples:
        key = (f"{s['x']:.2f}", f"{s['y']:.2f}")
        s = dict(s, true_class=cache.get(key))
        out.append(s)
    return out
```

**Review in the imagery, not in the cloud.** Deciding whether a point is building or vegetation is far faster looking at the orthomosaic at that coordinate than rotating a three-dimensional view. A reviewer can label sixty points in twenty minutes from a tiled image viewer; the same work in a point-cloud viewer takes an hour and produces worse labels, because occlusion makes the three-dimensional view genuinely harder to read.

**Stop at the precision you need.** The confidence interval on the bias estimate narrows with the square root of the sample count, so the marginal value of sample sixty-one is small. Fixing the count at thirty per class, and only increasing it when a result lands near a gate threshold, keeps the effort proportional to the decision being made.

A fourth practice is organisational rather than technical: record the validation result in the same manifest as the classification parameters, so a run's claimed accuracy travels with the file rather than living in a spreadsheet that diverges from it. The same manifest discipline is described for job orchestration in [writing a manifest-driven batch runner for ODM](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/writing-a-manifest-driven-batch-runner-for-odm/).

## When to escalate

- **Ground recall is high and the bias persists.** The classifier is finding ground correctly and the ground itself is offset — that is a vertical datum problem, handled in [geoid models and vertical datum automation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/geoid-models-and-vertical-datum-automation/), not a classification one.
- **Accuracy varies strongly between strata.** A classification that works on flat ground and fails on slopes needs terrain-adaptive parameters, not a different threshold.
- **No surveyed ground exists anywhere on site.** Label accuracy can still be measured; height bias cannot. Say so explicitly in the deliverable rather than implying an accuracy that was never tested.

## Related

- [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)
- [Fixing Misclassified Ground Under Dense Canopy](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/fixing-misclassified-ground-under-dense-canopy/)
- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)

← [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Validating Classification Against Manual Samples",
  "description": "Turn a visual classification check into a measured one: draw stratified random samples, have them labelled blind, compute a confusion matrix and a ground height bias, and gate the run on both.",
  "step": [
    {"@type": "HowToStep", "name": "Draw samples by rule, not by hand", "text": "Stratify by class and a terrain covariate and draw at random inside each stratum, because hand-placed samples measure the reviewer's expectations."},
    {"@type": "HowToStep", "name": "Review blind", "text": "Hide the assigned class from the reviewer; a reviewer shown the machine's answer agrees with it far more often than one who is not."},
    {"@type": "HowToStep", "name": "Compute both a confusion matrix and a height bias", "text": "Label agreement and elevation bias are different failures, and only the second changes every number in a terrain deliverable."},
    {"@type": "HowToStep", "name": "Gate the run on the result", "text": "Fail the pipeline when ground recall, ground bias or overall accuracy fall outside the stated standard, so the validation is an exit condition rather than a log entry."}
  ]
}
</script>
