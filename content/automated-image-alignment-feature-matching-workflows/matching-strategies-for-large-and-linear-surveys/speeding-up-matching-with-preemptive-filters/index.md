---
title: "Speeding Up Matching with Preemptive Filters"
description: "Rejecting a pair after comparing a hundred descriptors instead of five thousand. Preemptive scoring, feature budgets, descriptor precision and the ordering that makes each one safe."
slug: speeding-up-matching-with-preemptive-filters
type: howto
breadcrumb: "Preemptive Filters"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Speeding Up Matching with Preemptive Filters

The candidate pair list has been reduced as far as position and appearance allow, and matching still takes eleven hours. Most of that time is spent on pairs that produce nothing: two frames that are close enough to be candidates and share no usable ground, or share it at an angle that defeats the descriptors.

The insight behind preemptive filtering is that those pairs can usually be identified cheaply. Comparing the strongest hundred descriptors takes two percent of the time of comparing all five thousand, and if the strongest hundred produce almost nothing, the full comparison will too. This page covers that and three related economies, with the ordering that keeps each one safe. It extends [matching strategies for large and linear surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/).

## Where the time actually goes

Matching a pair has three parts: loading the descriptors, comparing them, and geometrically verifying the result. Comparison dominates, and its cost is the product of the two feature counts — five thousand against five thousand is twenty-five million comparisons per pair.

Two consequences follow. Halving the feature count per image quarters the matching time, which is a much better return than any constant-factor optimisation. And a pair that will fail can be rejected before most of that cost is incurred, provided the rejection test is cheap and correlates with the outcome.

The preemptive test that works is simply the match rate among the strongest features. Features are ordered by response, the strongest are the most repeatable, and if the top hundred produce five matches rather than forty, the pair is not going to succeed.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="pre-t pre-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pre-t">Cost of a pair comparison with and without a preemptive test</title>
  <desc id="pre-d">Two bars showing the cost of evaluating one candidate pair. Without a preemptive test, every pair costs a full comparison of five thousand against five thousand descriptors. With a preemptive test, a pair is first evaluated on its strongest hundred features at two percent of the cost, and only the forty percent that pass proceed to the full comparison. The combined cost is about forty-two percent of the original. A note records that the saving grows as the candidate list becomes more generous, because generous lists contain more pairs that will fail.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="60" y="76" font-size="12.5" font-weight="650" fill="var(--text)">no preemptive test</text>
  <rect x="60" y="88" width="720" height="36" rx="4" fill="var(--accent-red)" opacity="0.5"/>
  <text x="420" y="112" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">every pair: full 5 000 × 5 000 comparison</text>
  <text x="60" y="190" font-size="12.5" font-weight="650" fill="var(--text)">with a preemptive test</text>
  <rect x="60" y="202" width="14" height="36" rx="3" fill="var(--primary)" opacity="0.6"/>
  <text x="86" y="226" text-anchor="start" font-size="11" fill="var(--text)">2 % — top 100 features, every pair</text>
  <rect x="60" y="248" width="288" height="36" rx="4" fill="var(--accent-green)" opacity="0.55"/>
  <text x="204" y="272" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">40 % of pairs proceed</text>
  <text x="364" y="272" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">total ≈ 42 % of the original</text>
  <text x="430" y="342" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The saving grows as the candidate list becomes more generous.</text>
  <text x="430" y="370" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which means it pays for exactly the pairs a cautious pair graph adds.</text>
</svg>

*Figure 1 — Where the two percent buys back the fifty-eight.*

## Minimal reproducible solution

```python
import cv2
import numpy as np


def preemptive_match(desc_a: np.ndarray, desc_b: np.ndarray,
                     *, preview: int = 100, min_preview_matches: int = 8,
                     ratio: float = 0.8) -> dict:
    """Test a pair on its strongest features before committing to the full match.

    Descriptors must be ordered by feature response for this to work — the
    premise is that the strongest features are the most repeatable, so a poor
    match rate among them predicts a poor match rate overall.
    """
    matcher = cv2.BFMatcher(cv2.NORM_L2)

    head_a = desc_a[:preview]
    head_b = desc_b[:preview]
    if len(head_a) < 10 or len(head_b) < 10:
        return {"proceed": False, "reason": "too few features to test"}

    preview_pairs = matcher.knnMatch(head_a, head_b, k=2)
    preview_good = [m for m, n in preview_pairs if m.distance < ratio * n.distance]

    if len(preview_good) < min_preview_matches:
        return {"proceed": False, "preview_matches": len(preview_good),
                "reason": "preview match rate too low"}

    full_pairs = matcher.knnMatch(desc_a, desc_b, k=2)
    good = [m for m, n in full_pairs if m.distance < ratio * n.distance]
    return {"proceed": True, "preview_matches": len(preview_good),
            "matches": len(good), "matches_obj": good}
```

The threshold needs calibrating once per camera and scene type, and calibrating it is straightforward: run without preemption on a few hundred pairs, record the preview count and the final count for each, and choose the preview threshold that rejects the most failures while losing almost no successes.

## Choosing the threshold from data

```python
import numpy as np


def calibrate_preview_threshold(preview_counts: np.ndarray,
                                final_counts: np.ndarray,
                                *, success_threshold: int = 30,
                                max_loss: float = 0.01) -> dict:
    """Pick a preview threshold that loses at most `max_loss` of good pairs.

    The asymmetry is deliberate: rejecting a pair that would have matched
    costs reconstruction strength, while accepting one that will not costs
    only time. The threshold is chosen to protect against the first.
    """
    preview = np.asarray(preview_counts)
    final = np.asarray(final_counts)
    succeeded = final >= success_threshold

    best = None
    for t in range(1, 41):
        kept = preview >= t
        lost = float((succeeded & ~kept).sum() / max(succeeded.sum(), 1))
        if lost > max_loss:
            break
        rejected_failures = float(((~succeeded) & ~kept).sum() / max((~succeeded).sum(), 1))
        best = {"threshold": t, "good_pairs_lost": lost,
                "failures_rejected": rejected_failures}
    return best or {"threshold": 1, "note": "no threshold is safe on this data"}
```

## Three other economies

**A feature budget per image.** Matching cost is quadratic in the feature count, so capping at two thousand strongest features rather than extracting ten thousand cuts the cost by a factor of twenty-five. The reconstruction loses little: tie points are already far denser than the adjustment needs, and the features dropped are the weakest.

**Reduced descriptor precision.** Float descriptors compared in single precision are twice as fast as double and indistinguishable in outcome. Binary descriptors are faster still by a large factor, at some cost in matching quality on difficult imagery.

**Early geometric rejection.** A pair with enough raw matches can still fail geometric verification. Running a cheap fundamental-matrix estimate on a subset before the full one rejects those early.

```python
import cv2
import numpy as np


def feature_budget(keypoints, descriptors, *, budget: int = 2000):
    """Keep the strongest features, which is where the repeatability is."""
    if len(keypoints) <= budget:
        return keypoints, descriptors
    order = np.argsort([-kp.response for kp in keypoints])[:budget]
    return [keypoints[i] for i in order], descriptors[order]


def early_geometric_check(pts_a: np.ndarray, pts_b: np.ndarray,
                          *, sample: int = 200, min_inlier_ratio: float = 0.2) -> bool:
    """Cheap geometric plausibility test on a subset of the matches."""
    if len(pts_a) < 20:
        return False
    idx = np.random.default_rng(0).choice(len(pts_a),
                                          size=min(sample, len(pts_a)), replace=False)
    _, mask = cv2.findFundamentalMat(pts_a[idx], pts_b[idx], cv2.FM_RANSAC, 3.0, 0.99)
    if mask is None:
        return False
    return float(mask.mean()) >= min_inlier_ratio
```

<svg viewBox="0 0 880 310" role="img" aria-labelledby="preempt-t preempt-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="preempt-t">Filters that save time safely and filters that lose reconstructions</title>
  <desc id="preempt-d">Two columns. The safe column lists discarding pairs whose recorded positions are far beyond any plausible overlap, discarding pairs whose viewing directions differ by more than the matcher could bridge anyway, and matching a reduced feature set first and promoting only pairs that pass. The risky column lists a hard cap on pairs per image, which starves a sparsely covered area of the matches it needed, discarding pairs on a low preliminary match count, which is exactly the signature of a difficult but essential loop closure, and discarding by altitude difference, which removes the varied-altitude pairs that constrain the lens.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">saves time safely</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">positions beyond any plausible overlap</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">viewing directions the matcher could not bridge</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">a reduced feature set first, promote what passes</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)"></text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">loses reconstructions</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">a hard cap on pairs per image</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">discarding on a low preliminary count</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">discarding by altitude difference</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">each starves the pairs that mattered most</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The pairs a cheap filter discards first are often the sparse ones holding the block together.</text>
</svg>

*Figure 3 — Filter on geometry, not on how hard a pair looked.*

## Edge-case matrix

| Situation | Risk | Handling |
| --- | --- | --- |
| Descriptors not ordered by response | Preview is a random sample | Sort before extracting the head |
| Preview threshold too high | Good pairs rejected | Calibrate against final match counts |
| Very repetitive scene | Preview matches abundantly, full match fails | Add the early geometric check |
| Feature budget too low | Weak pairs on low-texture ground | Budget per image, not globally |
| Binary descriptors on hard imagery | Faster and worse | Measure the match rate before adopting |
| Loop-closure pairs | Rejected by a tight preview threshold | Exempt appearance candidates |
| Small survey | Preemption overhead exceeds the saving | Skip it below a few hundred images |
| Oblique against nadir pairs | Genuinely low match rate | Lower threshold for cross-view pairs |

The loop-closure row deserves an exemption in code. Appearance candidates are precisely the structurally valuable pairs, and they often have lower match rates than adjacent frames because they view the same ground from a different time and angle. Applying the same preview threshold to them discards the pairs the vocabulary tree was run to find.

## Verification snippet

```python
import numpy as np


def preemption_report(decisions: list[dict], *, success_threshold: int = 30) -> dict:
    """What preemption actually saved and cost on a real run."""
    rejected = [d for d in decisions if not d["proceed"]]
    proceeded = [d for d in decisions if d["proceed"]]
    successes = [d for d in proceeded if d.get("matches", 0) >= success_threshold]

    return {"pairs": len(decisions),
            "rejected_early": len(rejected),
            "rejection_rate": len(rejected) / max(len(decisions), 1),
            "proceeded": len(proceeded),
            "success_rate_among_proceeded": len(successes) / max(len(proceeded), 1),
            "estimated_time_saved": len(rejected) * 0.98 / max(len(decisions), 1),
            "note": ("preemption is paying for itself"
                     if len(rejected) > 0.2 * len(decisions) else
                     "few rejections — the candidate list is already tight and "
                     "preemption is adding overhead")}
```

The last branch matters. On a tightly selected candidate list where most pairs succeed, the preview costs two percent on every pair and rejects almost none, so it is a small net loss. Preemption pays when the candidate list is generous, which is exactly when it is needed.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="thr-t thr-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="thr-t">Choosing the preview threshold from measured pairs</title>
  <desc id="thr-d">Two curves against the preview match threshold from one to twenty-five. The fraction of failing pairs rejected rises steeply from ten percent at a threshold of one to eighty-eight percent at twelve, then flattens. The fraction of good pairs lost stays near zero up to a threshold of nine and then rises sharply, reaching eight percent at twenty-five. A marker at nine shows the chosen threshold, where eighty-one percent of failures are rejected and under one percent of good pairs are lost.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="100" y1="60" x2="100" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="130" y="302">1</text><text x="290" y="302">6</text>
    <text x="420" y="302">9</text><text x="580" y="302">15</text><text x="770" y="302">25</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">preview match threshold</text>
  <polyline points="130,256 290,140 420,110 580,96 770,88" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="600" y="86" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">failures rejected</text>
  <polyline points="130,278 290,276 420,272 580,232 770,168" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="640" y="196" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">good pairs lost</text>
  <line x1="420" y1="60" x2="420" y2="280" stroke="var(--primary)" stroke-width="2" stroke-dasharray="6 4"/>
  <circle cx="420" cy="110" r="7" fill="var(--primary)"/>
  <text x="432" y="72" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--primary-700)">chosen: 81 % rejected, &lt;1 % lost</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The threshold sits where the red curve is still flat, not where the green one peaks.</text>
</svg>

*Figure 2 — A measured threshold rather than a chosen one.*

## Ordering the filters safely

The filters interact, and the order decides whether each remains safe.

Apply the **feature budget first**, because it changes what "the strongest hundred" means and therefore invalidates any threshold calibrated before it. Then the **preview test**, which is cheap and rejects most failures. Then the **full comparison**, and only then the **geometric verification**, which is the most expensive per surviving pair and the most decisive.

Calibrating the preview threshold after the budget is set, and re-calibrating whenever the budget changes, is the discipline that keeps the whole arrangement from silently discarding good pairs. A budget change of a factor of two roughly doubles the preview match count for the same pair, and a threshold calibrated at the old budget becomes far too lenient.

## When to escalate

- **Matching is still too slow with every filter applied.** The candidate list is the lever. Tighten the spatial radius after checking connectivity, or split the survey into blocks.
- **The reconstruction weakened after adding preemption.** The threshold is too high, or appearance candidates were not exempted. Re-calibrate against measured pairs.
- **Preemption rejects almost nothing.** The candidate list is already tight; remove the preview and save its two percent.

## Related

- [Matching Strategies for Large and Linear Surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/)
- [Parallel Processing Strategies for Alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/)
- [Fixing SIFT vs ORB Performance in UAV Photos](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/fixing-sift-vs-orb-performance-in-uav-photos/)

← [Matching Strategies for Large and Linear Surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Speeding Up Matching with Preemptive Filters",
  "description": "Cut matching time by rejecting hopeless pairs after comparing their strongest features, capping the feature budget, and verifying geometry early — with a preview threshold calibrated from measured pairs rather than chosen.",
  "step": [
    {"@type": "HowToStep", "name": "Test the strongest features first", "text": "Comparing the top hundred descriptors costs two percent of a full comparison and predicts its outcome, because the strongest features are the most repeatable."},
    {"@type": "HowToStep", "name": "Calibrate the threshold asymmetrically", "text": "Rejecting a pair that would have matched costs reconstruction strength while accepting one that will not costs only time, so choose the threshold to protect against the first."},
    {"@type": "HowToStep", "name": "Cap the feature budget per image", "text": "Matching cost is quadratic in the feature count, so keeping the strongest two thousand instead of ten thousand cuts the cost by a factor of twenty-five."},
    {"@type": "HowToStep", "name": "Exempt appearance candidates", "text": "Loop-closure pairs view the same ground from a different angle and time, so they match less readily and are exactly the pairs worth keeping."},
    {"@type": "HowToStep", "name": "Order the filters and re-calibrate", "text": "The feature budget changes what the preview measures, so a threshold calibrated before a budget change becomes far too lenient after it."}
  ]
}
</script>
