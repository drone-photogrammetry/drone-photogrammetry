---
title: "Fixing Not Enough Inliers RANSAC Failures"
description: "Repair 'not enough inliers' and degenerate fundamental/essential matrix errors in drone SfM: tune the Lowe ratio, RANSAC reprojection threshold, USAC, and minimum match count so dropped image pairs reconnect."
slug: fixing-not-enough-inliers-ransac-failures
type: article
breadcrumb: "Fixing Not Enough Inliers"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Fixing Not Enough Inliers RANSAC Failures

Your matcher reports hundreds of candidate matches for an image pair, but the moment geometric verification runs, the log fills with `not enough inliers`, the fundamental matrix comes back `None`, and the edge between those two frames is silently dropped. Repeat that across a strip and the block fractures: pairs that clearly overlap refuse to connect, the view graph splits into components, and bundle adjustment either diverges or leaves whole flight lines unregistered. The matches were never the problem — the *geometric verification* stage is rejecting almost all of them, and the usual reflex of "add more features" makes it worse by feeding the matcher even more ambiguous candidates. This page isolates why RANSAC collapses on drone imagery and gives you the four parameters that actually recover the inliers.

## Why RANSAC rejects nearly every match

RANSAC estimates a geometric model — a fundamental matrix `F` for a general scene, or an essential matrix `E` when the camera is calibrated — by repeatedly sampling a minimal set of correspondences, fitting the model, and counting how many other matches agree with it within a reprojection threshold. An inlier is a match consistent with that model; the "not enough inliers" failure means no sampled model ever gathered enough agreeing matches to be trusted. On drone imagery this collapses for four concrete reasons, and they need opposite fixes, which is why blind parameter changes so often fail.

The first is a **Lowe ratio that is too strict**. The ratio test discards a match whose nearest and second-nearest descriptor distances are close. On aerial scenes with self-similar texture, *most* correct matches are ambiguous by that measure, so a tight ratio like 0.6 throws away the very correspondences RANSAC needs, leaving too few to seed a model. The second is **repetitive texture** itself — crop rows, solar arrays, roof tiles, lane markings — which produces matches that are individually confident but collectively inconsistent, so RANSAC cannot find one model they all fit. The third is a **wrong RANSAC reprojection threshold**: set it too tight and real matches carrying normal lens-distortion and rolling-shutter residuals get scored as outliers; set it too loose and RANSAC locks onto a garbage model. The fourth is **planar-scene degeneracy** — when the overlapping ground is nearly flat, the fundamental matrix is under-constrained (a homography would describe the scene equally well), so `F` is numerically unstable and RANSAC returns a degenerate or `None` result even with plenty of good matches. Placing this failure in the wider alignment picture is the job of [troubleshooting alignment and matching failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/); this page is the focused repair.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ep-t ep-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ep-t">What RANSAC is actually testing when it rejects a match</title>
  <desc id="ep-d">Two camera frames side by side viewing the same scene. A point in the left frame defines an epipolar line in the right frame. Three candidate matches are drawn against that line: one lying on it, accepted as an inlier; one lying just off it within the threshold band, also accepted; and one lying far from it, rejected as an outlier. The threshold band is drawn as a shaded strip either side of the epipolar line, and a label notes that the band width is the reprojection threshold in pixels, so tightening it converts marginal inliers into outliers without any change to the matching itself.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="200" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">frame A</text>
  <path d="M60,60 H340 V270 H60 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <circle cx="220" cy="150" r="6" fill="var(--primary)"/>
  <text x="220" y="130" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">query keypoint</text>
  <text x="640" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">frame B</text>
  <path d="M500,60 H780 V270 H500 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <path d="M500,196 L780,124 L780,152 L500,224 Z" fill="var(--accent-green)" opacity="0.18"/>
  <line x1="500" y1="210" x2="780" y2="138" stroke="var(--accent-green)" stroke-width="2"/>
  <text x="640" y="256" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">epipolar line for that keypoint</text>
  <circle cx="580" cy="190" r="5.5" fill="var(--accent-green)"/>
  <text x="580" y="176" text-anchor="middle" font-size="11" font-weight="650" fill="var(--text)">inlier</text>
  <circle cx="690" cy="152" r="5.5" fill="var(--accent-green)"/>
  <text x="690" y="138" text-anchor="middle" font-size="11" font-weight="650" fill="var(--text)">inlier</text>
  <circle cx="716" cy="220" r="5.5" fill="var(--accent-red)"/>
  <text x="716" y="240" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-red)">outlier</text>
  <line x1="346" y1="150" x2="494" y2="186" stroke="currentColor" stroke-width="1.4" stroke-dasharray="5 4"/>
  <text x="420" y="158" text-anchor="middle" font-size="11" fill="var(--text-soft)">the same 3-D point</text>
  <text x="430" y="300" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">The shaded band is the reprojection threshold, in pixels.</text>
  <text x="430" y="324" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Tighten it and correct matches become outliers; loosen it and a wrong model starts to look supported.</text>
  <text x="430" y="352" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">"Not enough inliers" is therefore as often a threshold statement as a matching one.</text>
</svg>

*Figure 1 — RANSAC never judges whether two patches look alike; the descriptor stage already did that. It judges whether a candidate match is consistent with a single camera geometry, within a pixel band you chose.*

## Minimal reproducible solution

The fix is to loosen the ratio test enough to keep ambiguous-but-correct matches, set a resolution-appropriate RANSAC threshold, and use OpenCV's USAC estimator (`USAC_MAGSAC`), which is markedly more robust to the exact threshold than the legacy `FM_RANSAC`. The routine below verifies one pair and returns the inlier ratio so the caller can decide, rather than dropping the edge silently.

```python
import cv2
import numpy as np


def verify_pair(kp1, desc1, kp2, desc2,
                ratio: float = 0.8,          # looser than 0.75: keep ambiguous matches
                px_thresh: float = 2.0,      # RANSAC reproj threshold, scale with sensor
                min_matches: int = 15) -> tuple[np.ndarray, np.ndarray, float]:
    """Geometrically verify one image pair, returning inlier points + ratio.

    Uses USAC_MAGSAC, which tolerates a wider threshold band than FM_RANSAC
    and is the single highest-leverage change for inlier recovery.
    """
    bf = cv2.BFMatcher(cv2.NORM_L2, crossCheck=False)
    knn = bf.knnMatch(desc1, desc2, k=2)

    # Loosened Lowe ratio: on self-similar aerial texture, a strict ratio
    # discards the correct-but-ambiguous matches RANSAC needs to seed a model.
    good = [m for m, n in (p for p in knn if len(p) == 2)
            if m.distance < ratio * n.distance]
    if len(good) < min_matches:
        return np.empty((0, 2)), np.empty((0, 2)), 0.0

    pts1 = np.float64([kp1[m.queryIdx].pt for m in good])
    pts2 = np.float64([kp2[m.trainIdx].pt for m in good])

    # USAC_MAGSAC weights matches by a soft threshold instead of a hard cutoff,
    # so a slightly-wrong px_thresh no longer collapses the inlier set.
    F, mask = cv2.findFundamentalMat(pts1, pts2, cv2.USAC_MAGSAC,
                                     px_thresh, 0.999, 10000)
    if F is None or mask is None:
        return np.empty((0, 2)), np.empty((0, 2)), 0.0

    inliers = mask.ravel().astype(bool)
    ratio_in = float(inliers.sum()) / len(good)
    return pts1[inliers], pts2[inliers], ratio_in
```

Four knobs did the work. The Lowe `ratio` rose from a strict 0.75 to 0.8 so ambiguous matches survive to the verifier; `px_thresh` is set for the sensor rather than left at a library default; `USAC_MAGSAC` replaces the brittle `FM_RANSAC`; and `min_matches` guards against fitting a model from too few points. If the scene is genuinely near-planar, the fundamental matrix will still misbehave — the production wrapper below detects that case and falls back to a homography model, which *is* the correct geometry for a flat overlap.

```python
def verify_pair_planar_safe(kp1, desc1, kp2, desc2,
                            px_thresh: float = 2.0, ratio: float = 0.8):
    """Try fundamental-matrix verification; if the scene is degenerate-planar,
    fall back to a homography, which is the valid model for a flat overlap.
    """
    pts1, pts2, r_f = verify_pair(kp1, desc1, kp2, desc2, ratio, px_thresh)
    if len(pts1) >= 20 and r_f >= 0.35:
        return pts1, pts2, r_f, "fundamental"

    # Re-match and test a homography for a planar/degenerate scene.
    bf = cv2.BFMatcher(cv2.NORM_L2, crossCheck=False)
    knn = bf.knnMatch(desc1, desc2, k=2)
    good = [m for m, n in (p for p in knn if len(p) == 2)
            if m.distance < ratio * n.distance]
    if len(good) < 15:
        return pts1, pts2, r_f, "rejected"
    p1 = np.float64([kp1[m.queryIdx].pt for m in good])
    p2 = np.float64([kp2[m.trainIdx].pt for m in good])
    H, mask = cv2.findHomography(p1, p2, cv2.USAC_MAGSAC, px_thresh)
    if H is None or mask is None:
        return pts1, pts2, r_f, "rejected"
    m = mask.ravel().astype(bool)
    r_h = float(m.sum()) / len(good)
    return p1[m], p2[m], r_h, "homography"
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="rt-t rt-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rt-t">Lowe ratio distributions on a good pair and on a repetitive-texture pair</title>
  <desc id="rt-d">Two distributions of the nearest to second-nearest descriptor distance ratio. On a well-textured pair the distribution is strongly bimodal: a large mass of true matches below a ratio of about zero point six and a separate mass of ambiguous matches above zero point eight, so a threshold at zero point seven separates them cleanly. On a repetitive-texture pair such as crop rows or roof tiles the two masses merge into a single hump centred near zero point eight, so no threshold separates them and tightening the ratio simply discards nearly everything. A vertical line marks the usual zero point seven threshold across both.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="60" x2="90" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="280" x2="800" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="302" text-anchor="middle">0.3</text>
    <text x="268" y="302" text-anchor="middle">0.5</text>
    <text x="445" y="302" text-anchor="middle">0.7</text>
    <text x="622" y="302" text-anchor="middle">0.9</text>
    <text x="790" y="302" text-anchor="middle">1.0</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">nearest / second-nearest descriptor distance</text>
  <line x1="445" y1="60" x2="445" y2="280" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="456" y="76" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">ratio threshold 0.7</text>
  <polyline points="90,272 179,180 268,110 357,178 445,244 534,222 622,150 711,196 790,262" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="250" y="94" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">well-textured pair</text>
  <polyline points="90,278 179,272 268,258 357,214 445,150 534,104 622,132 711,206 790,266" fill="none" stroke="var(--accent-red)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="596" y="92" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">repetitive texture</text>
  <text x="445" y="352" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">When the two masses merge there is no threshold to find — the fix is more viewpoint diversity, not a smaller number.</text>
</svg>

*Figure 2 — The ratio test works because true matches are usually much closer to their best candidate than to their second-best. Over crop rows or roof tiles that assumption fails outright, and the histogram says so before RANSAC ever runs.*

## Edge-case matrix

These are the input conditions that actually produce inlier collapse on UAV blocks, the downstream symptom each causes if unhandled, and the expected handling.

| Input variant | Downstream symptom if unchecked | Expected handling |
| --- | --- | --- |
| Lowe ratio ≤ 0.65 on self-similar texture | Too few candidates reach RANSAC; edge dropped | Raise ratio to 0.8; keep ambiguous matches for the verifier |
| Repetitive pattern (crop rows, panels) | Many confident-but-inconsistent matches; RANSAC finds no model | USAC_MAGSAC + tighten `px_thresh`; add texture via CLAHE upstream |
| 4K+ sensor, `px_thresh=1.0` | Real matches scored as outliers; inlier ratio craters | Scale `px_thresh` up to 3–4 px for high-resolution frames |
| Near-planar overlap (flat field, water) | Fundamental matrix degenerate or `None` | Fall back to a homography model (planar-safe wrapper) |
| Fewer than `min_matches` after ratio test | RANSAC fits a model from too few points; false-valid edge | Reject the pair explicitly; do not admit degenerate geometry |
| Unseeded RANSAC across a batch | Inlier count varies run to run; non-reproducible drops | `cv2.setRNGSeed(0)` before verification for deterministic results |

<svg viewBox="0 0 860 360" role="img" aria-labelledby="it-t it-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="it-t">Iterations RANSAC needs as the inlier fraction falls</title>
  <desc id="it-d">A curve of the number of random samples required to reach ninety-nine percent confidence of drawing one all-inlier sample, plotted against the inlier fraction for a seven-point model. At an eighty percent inlier fraction only a handful of iterations are needed; at fifty percent it is in the hundreds; at thirty percent it is in the thousands; and at twenty percent it passes thirty thousand. Markers show the default iteration counts of common implementations falling below the curve once the inlier fraction drops under about a third, which is where the estimate silently becomes a lottery rather than a fit.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <line x1="100" y1="50" x2="100" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="270" x2="790" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="130" y="292" text-anchor="middle">20%</text>
    <text x="290" y="292" text-anchor="middle">30%</text>
    <text x="450" y="292" text-anchor="middle">50%</text>
    <text x="610" y="292" text-anchor="middle">65%</text>
    <text x="770" y="292" text-anchor="middle">80%</text>
    <text x="92" y="274" text-anchor="end">10</text>
    <text x="92" y="216" text-anchor="end">10²</text>
    <text x="92" y="158" text-anchor="end">10³</text>
    <text x="92" y="100" text-anchor="end">10⁴</text>
    <text x="92" y="58" text-anchor="end">10⁵</text>
  </g>
  <text x="445" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">inlier fraction among candidate matches</text>
  <text x="44" y="160" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 44 160)">samples needed</text>
  <line x1="100" y1="196" x2="790" y2="196" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="188" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">typical default maxIters = 2000</text>
  <polyline points="130,72 210,124 290,156 370,186 450,208 530,228 610,244 690,256 770,264" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <circle cx="290" cy="156" r="6" fill="var(--accent-red)"/>
  <text x="302" y="146" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">below 33% the default is already short</text>
  <text x="445" y="342" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Raising maxIters buys correctness only while the inlier fraction is merely low; at very low fractions it only buys time.</text>
</svg>

*Figure 3 — The iteration budget is not a tuning knob, it is a function of the inlier fraction. Once that fraction drops below about a third, a default-configured RANSAC is not failing to find the model — it is not looking long enough to find it.*

## Verification snippet

Confirm the fix on a pair that previously failed by asserting the inlier ratio cleared a floor and that enough absolute inliers survived to seed a stable pose. Logging both turns a silent edge-drop into a tracked metric.

```python
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")


def assert_pair_recovered(kp1, desc1, kp2, desc2,
                          min_inliers: int = 20, floor: float = 0.35):
    pts1, pts2, ratio, model = verify_pair_planar_safe(kp1, desc1, kp2, desc2)
    logging.info("model=%s inliers=%d inlier_ratio=%.3f", model, len(pts1), ratio)
    assert model != "rejected", "pair still rejected — inspect texture/overlap"
    assert len(pts1) >= min_inliers, f"only {len(pts1)} inliers (< {min_inliers})"
    assert ratio >= floor, f"inlier ratio {ratio:.3f} below floor {floor}"
    return pts1, pts2
```

If the assertion passes on strips that previously dropped, the verification parameters were the fix. The inlier ratio of `0.35` and the model label are the two values worth logging per pair — a sudden shift to `homography` across a whole strip is a reliable early signal of a flat, degeneracy-prone survey area.

## When to escalate

This page recovers inliers for pairs whose geometry is genuinely there. Escalate when the failure is not about verification parameters:

- **Even a loose ratio and USAC leave a frame with almost no keypoints.** The problem is upstream in extraction, not verification — the frame is starved on low-texture terrain. Return to the extraction diagnosis in [troubleshooting alignment and matching failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/) and retune the detector per [feature detection algorithms for drone imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/).
- **Pairs verify cleanly but the block still fractures into submodels.** Individual edges are fine; the view graph has a connectivity gap. Use the union-find diagnosis in the parent guide to find and bridge the disconnected components.
- **You cannot decide whether to keep hand-tuning OpenCV or move to an integrated matcher.** If you are re-implementing ratio, RANSAC, and pruning by hand, compare the trade-off in [OpenCV vs OpenSfM for feature matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/opencv-vs-opensfm-for-feature-matching/) before investing further in a bespoke verifier.

## Related

- [Troubleshooting Alignment and Matching Failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/)
- [OpenCV vs OpenSfM for Feature Matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/opencv-vs-opensfm-for-feature-matching/)
- [Fixing SIFT vs ORB Performance in UAV Photos](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/fixing-sift-vs-orb-performance-in-uav-photos/)

← [Troubleshooting Alignment and Matching Failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Not Enough Inliers RANSAC Failures",
  "description": "Recover dropped drone SfM image pairs by loosening the Lowe ratio, setting a resolution-appropriate RANSAC threshold, using USAC_MAGSAC, and falling back to a homography on planar scenes.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Loosen the Lowe ratio to keep ambiguous matches",
      "text": "Raise the ratio-test threshold to about 0.8 so correct-but-ambiguous matches on self-similar aerial texture survive to the geometric verifier instead of being discarded before RANSAC."
    },
    {
      "@type": "HowToStep",
      "name": "Set a resolution-appropriate RANSAC threshold and use USAC",
      "text": "Scale the reprojection threshold with sensor resolution and replace FM_RANSAC with USAC_MAGSAC, whose soft threshold tolerates a wider band and stops slightly-wrong thresholds from collapsing the inlier set."
    },
    {
      "@type": "HowToStep",
      "name": "Guard the minimum match count",
      "text": "Reject a pair with fewer than the minimum matches after the ratio test rather than fitting a model from too few points and admitting a false-valid edge."
    },
    {
      "@type": "HowToStep",
      "name": "Fall back to a homography on planar scenes",
      "text": "When the overlap is near-planar and the fundamental matrix is degenerate or None, estimate a homography instead, which is the valid geometric model for a flat scene."
    },
    {
      "@type": "HowToStep",
      "name": "Verify the recovered inlier ratio",
      "text": "Assert the inlier ratio clears a 0.35 floor and enough absolute inliers survived, logging the model type and ratio per pair to catch degeneracy-prone strips."
    }
  ]
}
</script>
