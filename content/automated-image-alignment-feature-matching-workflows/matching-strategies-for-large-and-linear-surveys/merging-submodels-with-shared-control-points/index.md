---
title: "Merging Submodels with Shared Control Points"
description: "A reconstruction that split into three pieces, each internally sound. Estimating the similarity transform between them, choosing what to merge on, and when a merge should be refused."
slug: merging-submodels-with-shared-control-points
type: howto
breadcrumb: "Merging Submodels"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Merging Submodels with Shared Control Points

The reconstruction finished and produced three models instead of one. Each covers part of the site, each is internally consistent, and none of them is georeferenced the same way as the others — two are in arbitrary frames and one picked up the control points.

Merging them is a registration problem: find the similarity transform — rotation, translation and scale — that brings each submodel into a common frame, then re-run the adjustment over the combined set. This page covers estimating that transform robustly, choosing what to merge on, and recognising the cases where a merge should be refused rather than forced. It follows the diagnosis in [matching strategies for large and linear surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/).

## What can be merged on

Three kinds of correspondence can tie two submodels together, and they differ in strength.

**Shared control points** are the strongest. A control point visible in both submodels has a known real-world coordinate, so each submodel can be transformed into the real frame independently and the merge is not really a registration at all. Three well-distributed shared points are sufficient; four or more allow a residual check.

**Shared camera positions** work when both submodels contain the same image, which happens when a split occurred mid-line. The camera centres are estimated rather than measured, so the transform inherits their error, but there are usually many of them.

**Shared tie points** are weakest and most plentiful. They require the matching to have found correspondences across the split, which is precisely what failed — but a targeted re-match limited to the boundary region often succeeds where the global pass did not.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="merge-t merge-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="merge-t">Three kinds of correspondence for merging submodels</title>
  <desc id="merge-d">Two submodels shown side by side with three kinds of link between them. Shared control points, drawn as three targets, have known real-world coordinates and place each submodel independently, giving the strongest merge with a residual check possible from a fourth point. Shared camera positions, drawn as several camera symbols in the overlap, are numerous but carry their own estimation error. Shared tie points, drawn as many small dots, are most plentiful and weakest, and exist only if a targeted re-match succeeds where the global pass failed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="50" y="80" width="330" height="200" rx="9" fill="var(--primary)" opacity="0.14" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="215" y="110" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">submodel A</text>
  <rect x="480" y="80" width="330" height="200" rx="9" fill="var(--accent-gold)" opacity="0.16" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="645" y="110" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">submodel B</text>
  <g stroke="var(--accent-green)" stroke-width="2.4">
    <line x1="330" y1="150" x2="530" y2="150"/>
    <line x1="330" y1="180" x2="530" y2="180"/>
    <line x1="330" y1="210" x2="530" y2="210"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="330" cy="150" r="7"/><circle cx="530" cy="150" r="7"/>
    <circle cx="330" cy="180" r="7"/><circle cx="530" cy="180" r="7"/>
    <circle cx="330" cy="210" r="7"/><circle cx="530" cy="210" r="7"/>
  </g>
  <text x="430" y="138" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">shared control — strongest</text>
  <g stroke="var(--primary)" stroke-width="1.4" opacity="0.7">
    <line x1="350" y1="238" x2="510" y2="238"/><line x1="350" y1="250" x2="510" y2="250"/>
    <line x1="350" y1="262" x2="510" y2="262"/>
  </g>
  <text x="430" y="282" text-anchor="middle" font-size="11" fill="var(--primary-700)">shared cameras — numerous, estimated</text>
  <g fill="var(--text-soft)" opacity="0.7">
    <circle cx="360" cy="118" r="2.5"/><circle cx="392" cy="122" r="2.5"/><circle cx="424" cy="116" r="2.5"/>
    <circle cx="456" cy="124" r="2.5"/><circle cx="488" cy="118" r="2.5"/><circle cx="376" cy="128" r="2.5"/>
    <circle cx="440" cy="128" r="2.5"/><circle cx="504" cy="126" r="2.5"/>
  </g>
  <text x="430" y="104" text-anchor="middle" font-size="11" fill="var(--text-soft)">shared tie points — plentiful, weakest</text>
  <text x="430" y="330" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Three shared control points make the merge a placement rather than a registration.</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why control distributed across a survey is worth more than control at its edges.</text>
</svg>

*Figure 1 — Three routes to a merge, in decreasing order of strength.*

## Minimal reproducible solution

```python
import numpy as np


def similarity_transform(source: np.ndarray, target: np.ndarray) -> dict:
    """Least-squares rotation, scale and translation mapping source onto target.

    The closed-form solution — Umeyama's — is exact for the least-squares
    problem and needs no iteration, which matters because it will be called
    inside a RANSAC loop.
    """
    src = np.asarray(source, dtype=float)
    tgt = np.asarray(target, dtype=float)
    if src.shape != tgt.shape or src.shape[0] < 3:
        raise ValueError("need at least three matched points of the same shape")

    mu_s, mu_t = src.mean(axis=0), tgt.mean(axis=0)
    cs, ct = src - mu_s, tgt - mu_t
    covariance = ct.T @ cs / len(src)

    U, D, Vt = np.linalg.svd(covariance)
    S = np.eye(3)
    if np.linalg.det(U) * np.linalg.det(Vt) < 0:
        S[2, 2] = -1.0                       # forbid a reflection

    R = U @ S @ Vt
    var_s = float((cs ** 2).sum() / len(src))
    scale = float(np.trace(np.diag(D) @ S) / max(var_s, 1e-12))
    t = mu_t - scale * R @ mu_s

    residuals = tgt - (scale * (R @ src.T).T + t)
    return {"R": R, "scale": scale, "t": t,
            "rms_m": float(np.sqrt((residuals ** 2).sum(axis=1).mean())),
            "max_m": float(np.linalg.norm(residuals, axis=1).max()),
            "points": len(src)}
```

Forbidding a reflection is the detail that prevents a spectacular failure. Without the determinant correction, a poorly conditioned point set can produce a mirrored transform that fits the points and turns the submodel inside out — visually obvious and arithmetically plausible.

## Rejecting bad correspondences

A single mismatched point drags a least-squares similarity transform substantially, so the estimation belongs inside a robust loop.

```python
import numpy as np


def robust_similarity(source: np.ndarray, target: np.ndarray,
                      *, threshold_m: float = 0.5, iterations: int = 500,
                      seed: int = 0) -> dict:
    """RANSAC over similarity transforms, with a final fit on the inliers."""
    rng = np.random.default_rng(seed)
    n = len(source)
    if n < 4:
        return {**similarity_transform(source, target), "inliers": list(range(n)),
                "note": "too few points for a robust fit"}

    best_inliers: list[int] = []
    for _ in range(iterations):
        sample = rng.choice(n, size=3, replace=False)
        try:
            fit = similarity_transform(source[sample], target[sample])
        except (ValueError, np.linalg.LinAlgError):
            continue
        predicted = fit["scale"] * (fit["R"] @ source.T).T + fit["t"]
        errors = np.linalg.norm(target - predicted, axis=1)
        inliers = np.flatnonzero(errors < threshold_m).tolist()
        if len(inliers) > len(best_inliers):
            best_inliers = inliers

    if len(best_inliers) < 3:
        return {"merged": False, "note": "no consistent transform found"}
    final = similarity_transform(source[best_inliers], target[best_inliers])
    return {**final, "inliers": best_inliers,
            "inlier_fraction": len(best_inliers) / n, "merged": True}
```

<svg viewBox="24 84 832 200" role="img" aria-labelledby="mergeseq-t mergeseq-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mergeseq-t">Merging two submodels through shared control</title>
  <desc id="mergeseq-d">A four-stage sequence. Stage one identifies control points observed in both submodels, which must number at least three and be well distributed rather than collinear. Stage two estimates a similarity transform — rotation, translation and scale — from those shared observations. Stage three applies the transform and inspects the residuals at the shared points, since a large residual here means the submodels disagree about their shared geometry and merging will not fix it. Stage four re-runs a bundle adjustment over the combined model so the seam is optimised rather than merely stitched.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="mergeseq-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="180" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="130" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. shared control</text>
  <text x="130" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">at least three,</text>
  <text x="130" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">well distributed</text>
  <line x1="224" y1="152" x2="242" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#mergeseq-a)"/>
  <rect x="246" y="100" width="180" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="337" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. similarity fit</text>
  <text x="337" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">rotation, translation</text>
  <text x="337" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">and scale</text>
  <line x1="430" y1="152" x2="448" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#mergeseq-a)"/>
  <rect x="453" y="100" width="180" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="543" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. inspect residuals</text>
  <text x="543" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">large here means the models</text>
  <text x="543" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">genuinely disagree</text>
  <line x1="636" y1="152" x2="654" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#mergeseq-a)"/>
  <rect x="660" y="100" width="180" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="750" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. re-adjust</text>
  <text x="750" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">optimise the seam,</text>
  <text x="750" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">not merely stitch it</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Skipping stage 4 leaves a discontinuity at the join that every derived product inherits.</text>
</svg>

*Figure 3 — Four stages, and the last is what makes it a model rather than a mosaic.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Fewer than three shared points | Transform undetermined | Re-match the boundary, or refuse |
| All shared points collinear | Rotation about the line is free | Need points off the line |
| Shared points clustered | Transform good locally, poor far away | Distribute the correspondences |
| One bad correspondence | Least-squares fit dragged | RANSAC |
| Scale differs greatly between submodels | One has no metric constraint | Expected; the similarity handles it |
| Reflection in the fit | Submodel turned inside out | Forbid it in the solver |
| Submodels overlap barely | High residual after merge | Consider refusing the merge |
| Submodels do not overlap at all | No correspondences exist | Refuse; a gap cannot be bridged |

The collinear case is the one that catches corridor surveys. Three control points along a road are collinear, and a similarity transform fitted to them is free to rotate about that line — so the merged model is correct along the corridor and can be tilted across it. Any point off the line resolves it.

```python
import numpy as np


def check_geometry(points: np.ndarray, *, min_spread_ratio: float = 0.05) -> dict:
    """Is this point set well conditioned for a similarity transform?"""
    centred = points - points.mean(axis=0)
    singular = np.linalg.svd(centred, compute_uv=False)
    ratio = float(singular[-1] / max(singular[0], 1e-12))
    return {"singular_values": singular.tolist(),
            "conditioning_ratio": ratio,
            "well_conditioned": ratio > min_spread_ratio,
            "note": ("points span three dimensions adequately" if ratio > min_spread_ratio
                     else "points are nearly collinear or coplanar — the transform is "
                          "free to rotate about the degenerate direction")}
```

## Verification snippet

```python
import numpy as np


def verify_merge(transform: dict, holdout_source: np.ndarray,
                 holdout_target: np.ndarray, *, tolerance_m: float = 0.1) -> dict:
    """Apply the transform to points it was not fitted on.

    A merge that fits its own correspondences and fails on held-out ones has
    fitted the errors, which is exactly what a clustered or minimal
    correspondence set produces.
    """
    predicted = transform["scale"] * (transform["R"] @ holdout_source.T).T + transform["t"]
    errors = np.linalg.norm(holdout_target - predicted, axis=1)
    return {"holdout_points": len(errors),
            "rms_m": float(np.sqrt((errors ** 2).mean())),
            "max_m": float(errors.max()),
            "acceptable": float(np.sqrt((errors ** 2).mean())) < tolerance_m,
            "ratio_to_fit": float(np.sqrt((errors ** 2).mean())
                                  / max(transform.get("rms_m", 1e-9), 1e-9))}
```

A holdout RMS more than about twice the fit RMS means the correspondences were not representative — usually because they were clustered in one part of the overlap. The remedy is more correspondences spread across the shared area, not a better solver.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="dist-t dist-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dist-t">Merge error across a site for clustered and distributed correspondences</title>
  <desc id="dist-d">Two plan views of merged submodels with error magnitude shown across the site. With correspondences clustered in one corner, the error is near zero there and grows to thirty-eight centimetres at the far end of the merged model. With correspondences distributed across the shared area, the error stays below six centimetres everywhere. A note records that both fits report a similar residual on their own correspondences, so the fit statistic does not distinguish them.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">clustered correspondences</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">distributed correspondences</text>
  <rect x="60" y="66" width="310" height="190" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g fill="var(--accent-green)">
    <circle cx="100" cy="106" r="5"/><circle cx="124" cy="120" r="5"/><circle cx="110" cy="136" r="5"/>
  </g>
  <g stroke="var(--accent-red)" stroke-width="2.2">
    <line x1="180" y1="150" x2="188" y2="156"/><line x1="240" y1="170" x2="256" y2="182"/>
    <line x1="300" y1="190" x2="324" y2="208"/>
  </g>
  <text x="300" y="238" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">38 cm at the far end</text>
  <rect x="490" y="66" width="310" height="190" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g fill="var(--accent-green)">
    <circle cx="530" cy="106" r="5"/><circle cx="640" cy="96" r="5"/><circle cx="750" cy="112" r="5"/>
    <circle cx="560" cy="210" r="5"/><circle cx="690" cy="220" r="5"/><circle cx="770" cy="196" r="5"/>
  </g>
  <g stroke="var(--accent-green)" stroke-width="2.2">
    <line x1="600" y1="150" x2="604" y2="153"/><line x1="680" y1="160" x2="684" y2="163"/>
    <line x1="740" y1="150" x2="744" y2="153"/>
  </g>
  <text x="645" y="238" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">under 6 cm everywhere</text>
  <text x="430" y="316" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Both fits report a similar residual on their own correspondences.</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why the holdout, not the fit, is the number that matters.</text>
</svg>

*Figure 2 — Why correspondence distribution matters more than correspondence count.*

## When to refuse the merge

Not every split should be merged. Three situations argue for delivering the submodels separately or re-processing instead.

**No genuine overlap.** If the submodels cover disjoint areas, there is nothing to register on and any transform is an extrapolation. Deliver them as separate products with their own georeferencing.

**Overlap without structure.** Water, bare soil or a featureless field between two blocks provides correspondences that are unreliable, and a merge built on them will be locally plausible and globally wrong.

**A holdout that will not come down.** If the merge cannot achieve the survey's tolerance across the shared area, forcing it produces a product that is worse than either submodel. Re-processing with a better pair graph is the right answer.

After a successful merge, the combined model should be re-adjusted rather than left as two transformed pieces. The similarity transform is a rigid placement; a joint bundle adjustment over the combined observations distributes the residual error properly and is what makes the merged model as good as one that never split.

## When to escalate

- **Submodels keep appearing on every run.** The pair graph is the problem, not the merge. Fix the matching rather than merging repeatedly.
- **The merge succeeds and the combined model has a discontinuity.** The transform was applied without a joint re-adjustment. Re-run the bundle over the merged observations.
- **Control exists in only one submodel.** Merge first, then georeference the combined model. Transforming an ungeoreferenced submodel onto a georeferenced one is exactly what the similarity transform is for.

## Related

- [Matching Strategies for Large and Linear Surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/)
- [Fixing an OpenSfM Reconstruction Split Into Multiple Submodels](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/fixing-opensfm-reconstruction-split-into-multiple-submodels/)
- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)

← [Matching Strategies for Large and Linear Surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Merging Submodels with Shared Control Points",
  "description": "Bring fragmented reconstruction submodels into one frame: estimate a similarity transform from shared control, cameras or tie points, reject outliers robustly, verify on held-out correspondences, and re-adjust the merged model.",
  "step": [
    {"@type": "HowToStep", "name": "Prefer shared control points", "text": "A control point visible in both submodels has a known coordinate, so each submodel is placed independently and the merge becomes a placement rather than a registration."},
    {"@type": "HowToStep", "name": "Forbid reflections in the solver", "text": "Without a determinant correction a poorly conditioned point set can produce a mirrored transform that fits the points and turns the submodel inside out."},
    {"@type": "HowToStep", "name": "Estimate robustly", "text": "A single mismatched correspondence drags a least-squares similarity substantially, so the fit belongs inside a RANSAC loop."},
    {"@type": "HowToStep", "name": "Check the conditioning", "text": "Collinear control along a corridor leaves the transform free to rotate about that line, so the merged model is correct along the corridor and can be tilted across it."},
    {"@type": "HowToStep", "name": "Verify on held-out points and re-adjust", "text": "A holdout error far above the fit means clustered correspondences, and a joint bundle adjustment over the merged observations is what removes the seam."}
  ]
}
</script>
