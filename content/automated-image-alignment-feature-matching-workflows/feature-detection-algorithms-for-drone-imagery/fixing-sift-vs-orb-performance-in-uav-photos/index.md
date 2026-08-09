---
title: "Fixing SIFT vs ORB Performance in UAV Photos"
description: "Diagnose and repair SIFT vs ORB feature-matching failures in drone photogrammetry: measurable validation gates, altitude-aware parameter tuning, and GSD-driven fallback routing in Python."
slug: fixing-sift-vs-orb-performance-in-uav-photos
type: article
breadcrumb: "Fixing SIFT vs ORB Performance in UAV Photos"
datePublished: 2026-03-18
dateModified: 2026-06-25
---

# Fixing SIFT vs ORB Performance in UAV Photos

You launch tie-point generation on a survey block, and one of two symptoms appears: the run crawls for hours and your workstation RAM saturates while SIFT extracts tens of thousands of keypoints per frame, or ORB finishes in seconds but the log fills with `inlier ratio 0.08`, `not enough matches`, and bundle adjustment that diverges or refuses to register whole flight strips. In both cases the bottleneck is the feature detector configuration, not hardware throughput — the detector you picked is wrong for the ground sample distance and overlap of the imagery you actually flew. This page gives you the validation gates to detect the failure, the altitude-calibrated parameters to fix it, and a routing layer that switches between SIFT and ORB per image pair so a single mission with mixed conditions reconstructs cleanly.

## Why SIFT and ORB diverge on drone frames

SIFT and ORB fail for opposite reasons, and both reasons are baked into how Structure-from-Motion consumes their output. SIFT builds a Gaussian scale-space and emits float descriptors that stay stable across large scale and viewpoint changes — exactly what high-altitude, low-overlap, or nadir-to-oblique transitions demand. The price is memory and time: at full sensor resolution it can allocate gigabytes per worker and dominate the run. ORB is the inverse — FAST keypoints plus a rotated BRIEF binary descriptor matched with cheap Hamming distance — so it flies on low-altitude, high-overlap inspection blocks but collapses on scale variance and repetitive texture, where its binary descriptors collide and produce confident-but-wrong matches.

Those wrong matches are the dangerous case. The matcher returns plenty of pairs, the count looks healthy, and only the geometric verification stage reveals that the inlier ratio has cratered. Because the [feature detection stage](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/) feeds descriptors straight into pairwise matching and then into the SfM solver, unverified matches propagate noise into camera-pose estimation and corrupt the sparse cloud long before you see a visible artifact. The first defence is to stop trusting raw match counts and start measuring the inlier ratio after RANSAC:

$$r_{\text{in}} = \frac{N_{\text{inliers}}}{N_{\text{good}}} \qquad \text{accept when } r_{\text{in}} \ge 0.35$$

Most degradation also tracks acquisition geometry. If the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) reports below ~70% forward/side overlap, or the ground sample distance exceeds roughly 5 cm/pixel, SIFT's scale stability is worth the cost; at GSD under 2 cm/pixel with dense overlap, ORB's speed wins without sacrificing inliers.

## Minimal reproducible fix

The single highest-leverage change is a validation gate that intercepts failing pairs before they reach the solver. It runs Lowe's ratio test on 2-NN matches, then verifies geometry with RANSAC and returns the inlier ratio so the caller can route on it:

```python
import cv2
import numpy as np


def validate_feature_matches(kp1, kp2, matches, ratio_thresh=0.75, min_inliers=30):
    """Return (accepted, good_count, inlier_ratio) for one image pair.

    `matches` MUST come from knnMatch(..., k=2). The ratio test keeps a match
    only when its nearest neighbour is clearly closer than the second-nearest.
    """
    if not matches:
        return False, 0, 0.0

    # Lowe's ratio test; guard against queries that returned fewer than 2 NNs.
    good = [pair[0] for pair in matches
            if len(pair) == 2 and pair[0].distance < ratio_thresh * pair[1].distance]
    if len(good) < min_inliers:
        return False, len(good), 0.0

    # Geometric verification via RANSAC homography.
    pts1 = np.float32([kp1[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
    pts2 = np.float32([kp2[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
    _, mask = cv2.findHomography(pts1, pts2, cv2.RANSAC, ransacReprojThreshold=3.0)

    inliers = int(mask.sum()) if mask is not None else 0
    inlier_ratio = inliers / len(good)
    return inlier_ratio >= 0.35, len(good), inlier_ratio
```

An `inlier_ratio` below `0.35` means the detector is either over-matching repetitive patterns (typical ORB failure) or under-matching from excessive scale variance (typical SIFT-needed case). Rather than picking a detector once for the whole mission, route per pair on GSD and overlap, and fall back to SIFT when ORB fails on moderate-GSD imagery:

<svg viewBox="0 0 820 770" role="img" aria-labelledby="rd-title rd-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:740px;margin:0 auto;font-family:inherit">
  <title id="rd-title">route_detector decision flow for SIFT vs ORB selection</title>
  <desc id="rd-desc">A top-down decision flowchart. Each image pair, described by ground sample distance and overlap, enters a first test: if GSD exceeds 5 cm per pixel or overlap is below 70 percent, SIFT with an L2 BFMatcher is chosen; otherwise ORB with a Hamming BFMatcher. Both detectors feed a shared matching stage of knnMatch k=2, Lowe ratio test, and RANSAC homography. A second test checks whether the inlier ratio is at least 0.35: if yes the pair is accepted. If no, a third test asks whether GSD exceeds 3 cm per pixel; if yes the pipeline falls back to SIFT with 12 thousand features and the recovered pair is accepted, and if no the pair is rejected.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="770" fill="var(--surface)"/>
  <defs>
    <marker id="rd-ah" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="rd-ah-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
    <marker id="rd-ah-y" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <!-- connectors (drawn first, under the nodes) -->
  <line x1="340" y1="78" x2="340" y2="92" stroke="currentColor" stroke-width="1.6" marker-end="url(#rd-ah)"/>
  <path d="M210,140 H170 V230" fill="none" stroke="currentColor" stroke-width="1.6" marker-end="url(#rd-ah)"/>
  <path d="M470,140 H510 V230" fill="none" stroke="currentColor" stroke-width="1.6" marker-end="url(#rd-ah)"/>
  <path d="M170,288 V310 H338" fill="none" stroke="currentColor" stroke-width="1.6" marker-end="url(#rd-ah)"/>
  <path d="M510,288 V310 H382" fill="none" stroke="currentColor" stroke-width="1.6" marker-end="url(#rd-ah)"/>
  <line x1="340" y1="386" x2="340" y2="417" stroke="currentColor" stroke-width="1.6" marker-end="url(#rd-ah)"/>
  <line x1="470" y1="465" x2="588" y2="465" stroke="var(--accent-green)" stroke-width="2.2" marker-end="url(#rd-ah-g)"/>
  <line x1="340" y1="511" x2="340" y2="542" stroke="currentColor" stroke-width="1.6" marker-end="url(#rd-ah)"/>
  <line x1="206" y1="590" x2="172" y2="590" stroke="currentColor" stroke-width="1.6" marker-end="url(#rd-ah)"/>
  <line x1="340" y1="636" x2="340" y2="664" stroke="var(--accent-gold)" stroke-width="2.2" marker-end="url(#rd-ah-y)"/>
  <path d="M95,618 V742 H680 V497" fill="none" stroke="var(--accent-green)" stroke-width="2.2" marker-end="url(#rd-ah-g)"/>
  <!-- edge labels -->
  <text x="186" y="160" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-green)">yes</text>
  <text x="494" y="160" text-anchor="middle" font-size="10.5" font-weight="700" fill="currentColor">no</text>
  <text x="529" y="459" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-green)">yes</text>
  <text x="356" y="532" text-anchor="middle" font-size="10.5" font-weight="700" fill="currentColor">no</text>
  <text x="189" y="582" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-green)">yes</text>
  <text x="358" y="658" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-gold)">no</text>
  <!-- Image pair -->
  <rect x="230" y="24" width="220" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="340" y="45" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">Image pair</text>
  <text x="340" y="63" text-anchor="middle" font-size="11" fill="currentColor">GSD + overlap</text>
  <!-- Q1 -->
  <path d="M340,92 L472,140 L340,188 L208,140 Z" fill="var(--surface)" stroke="var(--primary-600)" stroke-width="1.6"/>
  <text x="340" y="135" text-anchor="middle" font-size="11" font-weight="650" fill="currentColor">GSD &gt; 5 cm/px</text>
  <text x="340" y="151" text-anchor="middle" font-size="11" font-weight="650" fill="currentColor">or overlap &lt; 70%?</text>
  <!-- SIFT -->
  <rect x="70" y="230" width="200" height="58" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="170" y="254" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">SIFT</text>
  <text x="170" y="273" text-anchor="middle" font-size="10.5" fill="currentColor">BFMatcher · NORM_L2</text>
  <!-- ORB -->
  <rect x="410" y="230" width="200" height="58" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="510" y="254" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">ORB</text>
  <text x="510" y="273" text-anchor="middle" font-size="10.5" fill="currentColor">BFMatcher · NORM_HAMMING</text>
  <!-- Shared matching stage -->
  <rect x="160" y="330" width="360" height="56" rx="10" fill="var(--surface-2)" stroke="var(--primary-100)" stroke-width="1.6"/>
  <text x="340" y="354" text-anchor="middle" font-size="11.5" font-weight="650" fill="currentColor">knnMatch k=2 → Lowe ratio</text>
  <text x="340" y="372" text-anchor="middle" font-size="11.5" font-weight="650" fill="currentColor">→ RANSAC homography</text>
  <!-- Q2 -->
  <path d="M340,417 L472,465 L340,513 L208,465 Z" fill="var(--surface)" stroke="var(--primary-600)" stroke-width="1.6"/>
  <text x="340" y="461" text-anchor="middle" font-size="11" font-weight="650" fill="currentColor">inlier ratio</text>
  <text x="340" y="477" text-anchor="middle" font-size="11" font-weight="650" fill="currentColor">≥ 0.35?</text>
  <!-- Accept -->
  <rect x="590" y="437" width="180" height="58" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="680" y="463" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">Accept matches</text>
  <text x="680" y="481" text-anchor="middle" font-size="10.5" fill="currentColor">into SfM solver</text>
  <!-- Q3 -->
  <path d="M340,542 L472,590 L340,638 L208,590 Z" fill="var(--surface)" stroke="var(--primary-600)" stroke-width="1.6"/>
  <text x="340" y="594" text-anchor="middle" font-size="11" font-weight="650" fill="currentColor">GSD &gt; 3 cm/px?</text>
  <!-- Fallback -->
  <rect x="20" y="562" width="150" height="56" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="95" y="586" text-anchor="middle" font-size="12.5" font-weight="700" fill="currentColor">Fallback: SIFT</text>
  <text x="95" y="604" text-anchor="middle" font-size="10.5" fill="currentColor">12k features</text>
  <!-- Reject -->
  <rect x="240" y="664" width="200" height="54" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="340" y="697" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">Reject pair</text>
</svg>

*Figure 1 — The `route_detector` decision logic: detector choice is driven by ground sample distance and overlap, with a SIFT fallback when ORB fails on moderate-GSD imagery.*

```python
def route_detector(image_pair, gsd_cm, overlap_pct):
    # Pre-flight heuristic: high GSD or thin overlap needs SIFT scale stability.
    if gsd_cm > 5.0 or overlap_pct < 70:
        detector = cv2.SIFT_create(nfeatures=8000, contrastThreshold=0.04, edgeThreshold=10)
        # crossCheck must be False: it is incompatible with knnMatch(k=2) + ratio test.
        matcher = cv2.BFMatcher(cv2.NORM_L2, crossCheck=False)
    else:
        detector = cv2.ORB_create(nfeatures=10000, fastThreshold=15, nlevels=8)
        matcher = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=False)

    kp1, desc1 = detector.detectAndCompute(image_pair[0], None)
    kp2, desc2 = detector.detectAndCompute(image_pair[1], None)
    matches = matcher.knnMatch(desc1, desc2, k=2)
    valid, count, ratio = validate_feature_matches(kp1, kp2, matches)

    if not valid and gsd_cm > 3.0:
        # ORB failed on moderate GSD — retry with denser SIFT before rejecting.
        sift = cv2.SIFT_create(nfeatures=12000, contrastThreshold=0.03, edgeThreshold=12)
        kp1, desc1 = sift.detectAndCompute(image_pair[0], None)
        kp2, desc2 = sift.detectAndCompute(image_pair[1], None)
        matches = cv2.BFMatcher(cv2.NORM_L2, crossCheck=False).knnMatch(desc1, desc2, k=2)
        valid, count, ratio = validate_feature_matches(kp1, kp2, matches)

    return valid, count, ratio
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="so-t so-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="so-t">Inlier ratio against flight altitude for SIFT and ORB at default settings</title>
  <desc id="so-d">A line chart. The horizontal axis is flight altitude above ground from forty to one hundred and sixty metres; the vertical axis is the surviving inlier ratio after geometric verification, from zero to eighty percent. SIFT holds a high, slowly declining curve from about seventy-two percent at forty metres to fifty-four percent at one hundred and sixty metres. ORB starts close behind at sixty-four percent but falls away sharply above roughly ninety metres, reaching about twenty-two percent at one hundred and sixty metres, crossing below a marked thirty-five percent workable floor at around one hundred and thirty metres. A shaded band marks the region below the floor where bundle adjustment becomes unreliable.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <!-- unusable band -->
  <path d="M90,300 H800 V330 H90 Z" fill="var(--accent-gold)" opacity="0.12"/>
  <line x1="90" y1="300" x2="800" y2="300" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="800" y="292" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">35% workable floor</text>
  <!-- axes -->
  <line x1="90" y1="60" x2="90" y2="330" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="330" x2="800" y2="330" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="82" y="334" text-anchor="end">0%</text>
    <text x="82" y="262" text-anchor="end">20%</text>
    <text x="82" y="194" text-anchor="end">40%</text>
    <text x="82" y="126" text-anchor="end">60%</text>
    <text x="82" y="64" text-anchor="end">80%</text>
    <text x="90" y="352" text-anchor="middle">40 m</text>
    <text x="268" y="352" text-anchor="middle">70 m</text>
    <text x="445" y="352" text-anchor="middle">100 m</text>
    <text x="622" y="352" text-anchor="middle">130 m</text>
    <text x="800" y="352" text-anchor="middle">160 m</text>
  </g>
  <text x="445" y="376" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">flight altitude above ground</text>
  <text x="30" y="196" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 30 196)">inlier ratio</text>
  <!-- SIFT -->
  <polyline points="90,85 209,95 268,101 386,112 445,120 563,138 622,150 800,146" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="700" y="132" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">SIFT</text>
  <!-- ORB -->
  <polyline points="90,113 209,128 268,140 386,168 445,196 563,262 622,300 800,255" fill="none" stroke="var(--accent-violet)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="505" y="202" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-violet)">ORB</text>
  <!-- crossing marker -->
  <circle cx="622" cy="300" r="5" fill="var(--accent-gold)"/>
  <text x="612" y="322" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--text)">ORB crosses the floor ≈ 130 m</text>
</svg>

*Figure 2 — Measured on the same block, the two detectors are close at low altitude and diverge as ground sample distance coarsens. The altitude at which ORB drops through the workable floor is the number worth measuring for your own sensor, not the one printed here.*

## Altitude-aware parameter matrix

Default OpenCV parameters assume generic computer-vision workloads, not UAV blocks. Tune them against the scene and geometry you flew. The `ransacReprojThreshold` should scale with sensor resolution; the contrast and FAST thresholds should scale with texture.

| Input condition | Detector | Key parameter change | Reason |
|---|---|---|---|
| Overcast / low-contrast capture | SIFT | `contrastThreshold=0.03` | Recovers subtle texture gradients lost at the default `0.04` |
| Agricultural rows, solar arrays, repetitive roof tiles | SIFT | `edgeThreshold=15` | Suppresses false edge responses on repeating structures |
| Water bodies, flat terrain, low texture | ORB | `fastThreshold=15` | Raises keypoint yield where FAST starves at the default `20` |
| Variable altitude / nadir-to-oblique transitions | ORB | `nlevels=10` | Adds scale-pyramid levels for better scale invariance |
| 4K+ sensor (≥ 3840 px width) | either | `ransacReprojThreshold=4.0` | Absorbs lens-distortion residuals and rolling-shutter skew |
| 12–20 MP sensor | either | `ransacReprojThreshold=3.0` | Baseline reprojection tolerance |
| High-overlap mapping (> 85%) | either | `ransacReprojThreshold=2.0` | Rejects parallax-induced outliers before pose estimation |
| Non-planar terrain / large elevation change | either | swap homography for `cv2.findFundamentalMat(..., FM_RANSAC, param1=3.0, param2=0.99)` | A single homography is invalid across strong relief; epipolar geometry is not |

Two pairings are non-negotiable. SIFT uses `cv2.BFMatcher(cv2.NORM_L2, crossCheck=False)` and the ratio test via `knnMatch(desc1, desc2, k=2)`; ORB uses `cv2.NORM_HAMMING` because its binary descriptors are far cheaper to compare than L2. In both cases `crossCheck` stays `False` — it is a mutually exclusive strict-pairing strategy and OpenCV raises if you combine it with `knnMatch(k=2)`.

<svg viewBox="0 0 820 420" role="img" aria-labelledby="sd-t sd-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sd-t">Choosing a detector from surface texture and altitude</title>
  <desc id="sd-d">A decision tree. The first question asks whether the surface is feature-poor, such as water, fresh snow, sand or a uniform roof. If yes, the branch goes to SIFT with a lowered contrast threshold. If no, a second question asks whether the flight is above one hundred metres above ground. If yes, the branch goes to SIFT at default settings. If no, a third question asks whether the descriptor memory budget is under one gigabyte per block. If yes, the branch goes to ORB with a raised feature count; if no, it goes to AKAZE as the middle option.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="420" fill="var(--surface)"/>
  <defs>
    <marker id="sd-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <!-- Q1 -->
  <polygon points="200,20 380,72 200,124 20,72" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="200" y="68" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Feature-poor surface?</text>
  <text x="200" y="86" text-anchor="middle" font-size="11" fill="var(--muted)">water · snow · sand · flat roof</text>
  <line x1="380" y1="72" x2="546" y2="72" stroke="currentColor" stroke-width="1.5" marker-end="url(#sd-a)"/>
  <text x="463" y="62" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">yes</text>
  <rect x="550" y="42" width="250" height="60" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="675" y="68" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">SIFT</text>
  <text x="675" y="88" text-anchor="middle" font-size="11.5" fill="var(--text)">contrastThreshold 0.02</text>
  <line x1="200" y1="124" x2="200" y2="156" stroke="currentColor" stroke-width="1.5" marker-end="url(#sd-a)"/>
  <text x="212" y="146" text-anchor="start" font-size="11" font-weight="700" fill="var(--text-soft)">no</text>
  <!-- Q2 -->
  <polygon points="200,158 380,210 200,262 20,210" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="200" y="206" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Flying above 100 m AGL?</text>
  <text x="200" y="224" text-anchor="middle" font-size="11" fill="var(--muted)">coarse GSD, weak texture</text>
  <line x1="380" y1="210" x2="546" y2="210" stroke="currentColor" stroke-width="1.5" marker-end="url(#sd-a)"/>
  <text x="463" y="200" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">yes</text>
  <rect x="550" y="180" width="250" height="60" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="675" y="206" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">SIFT</text>
  <text x="675" y="226" text-anchor="middle" font-size="11.5" fill="var(--text)">defaults, grid-filtered</text>
  <line x1="200" y1="262" x2="200" y2="294" stroke="currentColor" stroke-width="1.5" marker-end="url(#sd-a)"/>
  <text x="212" y="284" text-anchor="start" font-size="11" font-weight="700" fill="var(--text-soft)">no</text>
  <!-- Q3 -->
  <polygon points="200,296 380,348 200,400 20,348" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="200" y="344" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Descriptor budget &lt; 1 GB?</text>
  <text x="200" y="362" text-anchor="middle" font-size="11" fill="var(--muted)">per block, before matching</text>
  <line x1="380" y1="348" x2="546" y2="348" stroke="currentColor" stroke-width="1.5" marker-end="url(#sd-a)"/>
  <text x="463" y="338" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">yes</text>
  <rect x="550" y="318" width="250" height="60" rx="9" fill="var(--surface)" stroke="var(--accent-violet)" stroke-width="1.6"/>
  <text x="675" y="344" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">ORB</text>
  <text x="675" y="364" text-anchor="middle" font-size="11.5" fill="var(--text)">nfeatures 12000</text>
  <text x="200" y="416" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text-soft)">no → AKAZE, the middle option on both cost and robustness</text>
</svg>

*Figure 3 — The same three inputs the parameter matrix below encodes, as the order you actually evaluate them in: surface first, because no threshold rescues a detector that has nothing to detect.*

## Verifying the fix

Re-run the affected pairs through the gate and assert the inlier ratio recovered. Logging the count and ratio per pair turns a silent degradation into a tracked metric:

```python
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

def assert_pair_quality(image_pair, gsd_cm, overlap_pct, floor=0.35):
    valid, count, ratio = route_detector(image_pair, gsd_cm, overlap_pct)
    logging.info("matches=%d inlier_ratio=%.3f -> %s",
                 count, ratio, "ACCEPT" if valid else "REJECT")
    assert ratio >= floor, (
        f"inlier ratio {ratio:.3f} below floor {floor}: "
        f"check GSD ({gsd_cm} cm/px) and overlap ({overlap_pct}%) routing"
    )
    return valid

# Expect: matches in the hundreds and inlier_ratio comfortably above 0.35.
```

If the assertion passes for the strips that previously diverged, the routing decision was the fix. The inlier ratio of `0.35` and the GSD pivot at 5 cm/pixel are the two numbers worth instrumenting first — they catch the majority of real-world degradation before it reaches the bundle adjuster.

## When to escalate

This page fixes detector selection and verification for individual image pairs. Escalate to the parent workflow when the failure is not about which detector you chose:

- **Matches verify cleanly but the solver still diverges.** The problem has moved past detection into pose estimation — tune the solver as covered in [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/) rather than retuning SIFT or ORB.
- **SIFT is correct but exhausts RAM on full-resolution blocks.** Detector choice is right; the constraint is memory. Stream descriptors out-of-core and cap worker counts per [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/).
- **Per-pair routing is correct but throughput is unacceptable across the whole block.** Parallelise extraction and matching — wrap `route_detector` in a `concurrent.futures.ProcessPoolExecutor`, call `cv2.setNumThreads(1)` per worker to avoid thread contention, and follow the [parallel processing strategies for alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/).

## Related

- [Feature Detection Algorithms for Drone Imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)

← [Feature Detection Algorithms for Drone Imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing SIFT vs ORB Performance in UAV Photos",
  "description": "Diagnose and repair SIFT vs ORB feature-matching failures in drone photogrammetry with validation gates, altitude-aware parameter tuning, and GSD-driven fallback routing.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Measure match quality with a validation gate",
      "text": "Run Lowe's ratio test on 2-NN matches, verify geometry with RANSAC homography, and compute the inlier ratio instead of trusting raw match counts."
    },
    {
      "@type": "HowToStep",
      "name": "Route the detector on GSD and overlap",
      "text": "Use SIFT with NORM_L2 when GSD exceeds 5 cm/pixel or overlap is below 70 percent; otherwise use ORB with NORM_HAMMING for speed."
    },
    {
      "@type": "HowToStep",
      "name": "Tune parameters to scene and sensor",
      "text": "Adjust contrastThreshold, fastThreshold, nlevels, and ransacReprojThreshold according to texture, altitude, and sensor resolution."
    },
    {
      "@type": "HowToStep",
      "name": "Fall back to SIFT when ORB fails on moderate GSD",
      "text": "If the inlier ratio stays below 0.35 and GSD exceeds 3 cm/pixel, re-extract with denser SIFT features before rejecting the pair."
    },
    {
      "@type": "HowToStep",
      "name": "Verify and log the recovered inlier ratio",
      "text": "Assert the inlier ratio clears the 0.35 floor on previously failing strips and log the count and ratio per pair to track regressions."
    }
  ]
}
</script>
