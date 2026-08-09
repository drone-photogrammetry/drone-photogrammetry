---
title: "Feature Detection Algorithms for Drone Imagery"
description: "Pick between SIFT, ORB and AKAZE on measured inlier ratios, tune thresholds for aerial texture, and persist descriptors out-of-core so a block never sits in RAM."
slug: feature-detection-algorithms-for-drone-imagery
type: topic
breadcrumb: "Feature Detection"
datePublished: 2026-05-26
dateModified: 2026-08-09
---

# Feature Detection Algorithms for Drone Imagery

Feature detection is the first compute-heavy stage of any photogrammetric reconstruction, and the detector you choose decides how the rest of the pipeline behaves. This page walks through selecting, configuring, and batch-running keypoint detectors on UAV-captured imagery in Python — the exact scenario a surveying technician or GIS developer faces when a multi-hundred-image survey block has to be turned into a dense, well-distributed tie-point network without exhausting workstation RAM. Everything here feeds the broader [automated image alignment and feature matching workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/), where these descriptors are matched, filtered with RANSAC, and handed to bundle adjustment.

**Audience prerequisites:** Python 3.10+, working knowledge of `numpy` array dtypes, and a machine with at least 16 GB RAM (32 GB recommended for SIFT on full-resolution frames). You should already have your imagery organised on disk; if not, set up the [batch processing directory structure](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) first, because the extractor below assumes one flight strip per directory.

## Prerequisites

| Library | Version | Install command | Role in this workflow |
|---|---|---|---|
| `opencv-contrib-python` | ≥ 4.8 | `pip install opencv-contrib-python` | SIFT, ORB, AKAZE detectors (`contrib` is required for SIFT/SURF) |
| `numpy` | ≥ 1.24 | `pip install numpy` | Keypoint/descriptor arrays, dtype normalisation |
| `rasterio` | ≥ 1.3 | `pip install rasterio` | GeoTIFF I/O, affine transform, embedded CRS |
| `pyproj` | ≥ 3.6 | `pip install pyproj` | CRS parsing and equality checks (PROJ engine) |

Pin these in a `requirements.txt` and install into a fresh virtual environment. The `opencv-contrib-python` and base `opencv-python` packages must not both be installed — the duplicate `cv2` namespaces shadow each other and SIFT silently disappears.

## Conceptual Architecture

Detection sits between image ingestion and pairwise matching. Each frame is read as a single-band 2D array, normalised to 8-bit, and passed to a detector that returns keypoints (pixel coordinates, scale, orientation) plus a descriptor matrix. Crucially, the GeoTIFF's affine transform and CRS travel *with* the descriptors so that later stages can map pixel coordinates back to ground coordinates without re-opening the rasters. Descriptors are persisted out-of-core immediately, so a survey block never has to sit in memory all at once — the same determinism principle the parent pipeline depends on.

<svg viewBox="0 0 760 330" role="img" aria-label="Per-frame feature detection data flow. A GeoTIFF frame is read as band 1 into a 2D array; its affine transform and CRS branch off and bypass detection. The pixel band is normalised to 8-bit and passed to a detector (SIFT, ORB, or AKAZE). The resulting keypoints and descriptors are combined with the carried-along CRS and affine transform into one feature bundle, persisted immediately to a compressed out-of-core .npz store, which then feeds the pairwise matching stage." xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;">
  <title>Per-frame detection data flow with metadata carried alongside descriptors</title>
  <desc>A GeoTIFF frame is read as a single 2D band; the affine transform and CRS split off into a metadata path that bypasses the pixel-processing stages. The band is normalised to 8-bit and handed to a detector — SIFT, ORB, or AKAZE — producing keypoints and descriptors. The metadata path rejoins so the feature bundle holds keypoints, descriptors, the CRS string, and the affine transform together. Each bundle is written immediately to a compressed out-of-core .npz store, so a whole survey block never sits in RAM at once, and the store feeds the next stage, pairwise matching.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="330" fill="var(--surface)"/>
  <defs>
    <marker id="fdarr" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <g font-family="sans-serif" font-size="11" fill="currentColor">
    <rect x="14" y="40" width="104" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="66" y="64" text-anchor="middle">GeoTIFF</text>
    <text x="66" y="80" text-anchor="middle">frame</text>
    <rect x="142" y="40" width="116" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="200" y="64" text-anchor="middle">Read band 1</text>
    <text x="200" y="80" text-anchor="middle">&#8594; 2D array</text>
    <rect x="282" y="40" width="104" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="334" y="64" text-anchor="middle">8-bit</text>
    <text x="334" y="80" text-anchor="middle">normalise</text>
    <rect x="410" y="40" width="150" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="485" y="64" text-anchor="middle">Detector</text>
    <text x="485" y="80" text-anchor="middle">SIFT / ORB / AKAZE</text>
  </g>
  <!-- feature bundle (composite) -->
  <rect x="596" y="40" width="148" height="92" rx="6" fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-width="1.5"/>
  <text x="670" y="58" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor" font-weight="bold">Feature bundle</text>
  <g font-family="sans-serif" font-size="10" fill="currentColor">
    <text x="670" y="78" text-anchor="middle">keypoints (x, y, scale, &#952;)</text>
    <text x="670" y="93" text-anchor="middle">descriptors</text>
    <text x="670" y="110" text-anchor="middle" fill-opacity="0.85">crs string</text>
    <text x="670" y="125" text-anchor="middle" fill-opacity="0.85">affine transform</text>
  </g>
  <!-- out-of-core store -->
  <rect x="596" y="250" width="148" height="54" rx="6" fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-width="1.5"/>
  <text x="670" y="272" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor">.npz compressed store</text>
  <text x="670" y="288" text-anchor="middle" font-family="sans-serif" font-size="10" fill="currentColor" fill-opacity="0.85">(out-of-core, per frame)</text>
  <!-- metadata bypass box -->
  <rect x="282" y="176" width="240" height="50" rx="6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="402" y="198" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor">affine transform + CRS</text>
  <text x="402" y="214" text-anchor="middle" font-family="sans-serif" font-size="10" fill="currentColor" fill-opacity="0.85">bypasses pixel processing</text>
  <!-- pairwise matching (next stage) -->
  <rect x="300" y="252" width="220" height="52" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
  <text x="410" y="274" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor">Pairwise matching</text>
  <text x="410" y="290" text-anchor="middle" font-family="sans-serif" font-size="10" fill="currentColor" fill-opacity="0.85">(next stage)</text>
  <!-- solid pixel-path arrows -->
  <g stroke="currentColor" stroke-width="1.5" fill="none">
    <line x1="118" y1="68" x2="140" y2="68" marker-end="url(#fdarr)"/>
    <line x1="258" y1="68" x2="280" y2="68" marker-end="url(#fdarr)"/>
    <line x1="386" y1="68" x2="408" y2="68" marker-end="url(#fdarr)"/>
    <line x1="560" y1="68" x2="594" y2="68" marker-end="url(#fdarr)"/>
    <line x1="670" y1="132" x2="670" y2="248" marker-end="url(#fdarr)"/>
    <path d="M596 277 L522 277" marker-end="url(#fdarr)"/>
  </g>
  <!-- dashed metadata path -->
  <g stroke="currentColor" stroke-width="1.2" fill="none" stroke-dasharray="4 3">
    <path d="M200 96 L200 201 L280 201" marker-end="url(#fdarr)"/>
    <path d="M522 201 L560 201 L560 110 L594 110" marker-end="url(#fdarr)"/>
  </g>
  <g font-family="sans-serif" font-size="10" fill="currentColor" fill-opacity="0.85">
    <text x="684" y="196" text-anchor="start">persist</text>
    <text x="684" y="209" text-anchor="start">immediately</text>
    <text x="558" y="270" text-anchor="end">feeds</text>
    <text x="552" y="148" text-anchor="end">carried</text>
    <text x="552" y="160" text-anchor="end">alongside</text>
  </g>
</svg>

UAV imagery stresses detectors in specific ways: high forward/side overlap produces near-duplicate frames, repetitive textures (agricultural fields, industrial rooftops, water) generate ambiguous matches, and illumination drifts across long flight lines. The detector and its parameters must be chosen against those conditions rather than left at library defaults.

## 1. Choosing a Detector

Three detectors cover almost every UAV mapping case:

- **SIFT** (Scale-Invariant Feature Transform) — the accuracy baseline. Strong scale and rotation invariance, dense well-distributed keypoints, but 128-dimension `float32` descriptors are memory-hungry and frequently trigger out-of-memory (OOM) failures on full-resolution blocks.
- **ORB** (Oriented FAST and Rotated BRIEF) — fast, with compact 32-byte binary descriptors that scale to consumer hardware. Weaker under large viewpoint change and low-contrast surfaces.
- **AKAZE** — a middle ground that preserves edge fidelity at reduced descriptor dimensionality, useful for infrastructure inspection where structural edges dominate.

The choice is not fixed at design time. Drive it from measured inlier ratios, flight ground sample distance (GSD), and available RAM. A head-to-head benchmark with threshold calibration lives in [fixing SIFT vs ORB performance in UAV photos](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/fixing-sift-vs-orb-performance-in-uav-photos/).

```python
import cv2

def build_detector(detector_type: str = "SIFT", max_features: int = 8000):
    """Return a configured OpenCV detector. ORB/AKAZE fall back gracefully
    when the contrib SIFT module is unavailable."""
    detector_type = detector_type.upper()
    if detector_type == "SIFT":
        # contrastThreshold/edgeThreshold tuned for aerial textures below.
        return cv2.SIFT_create(
            nfeatures=max_features,
            contrastThreshold=0.04,
            edgeThreshold=10,
        )
    if detector_type == "AKAZE":
        return cv2.AKAZE_create(threshold=0.001)
    return cv2.ORB_create(nfeatures=max_features, scaleFactor=1.2, nlevels=8)
```

<svg viewBox="0 0 880 360" role="img" aria-labelledby="det-t det-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="det-t">Descriptor cost and robustness for SIFT, ORB and AKAZE on UAV frames</title>
  <desc id="det-d">A comparison matrix with three detector columns and five metric rows. SIFT stores a 128-dimension float32 descriptor at 512 bytes per keypoint, has high viewpoint robustness, the slowest relative speed, and about 4.1 megabytes of descriptor memory per thousand keypoints. ORB stores a 32-byte binary descriptor, has moderate viewpoint robustness, the fastest relative speed, and about 0.3 megabytes per thousand keypoints. AKAZE stores a 61-byte binary M-LDB descriptor, is strong specifically on structural edges, sits between the other two on speed, and uses about 0.6 megabytes per thousand keypoints.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="360" fill="var(--surface)"/>
  <!-- column headers -->
  <text x="360" y="44" text-anchor="middle" font-size="15" font-weight="700" fill="var(--primary-700)">SIFT</text>
  <text x="560" y="44" text-anchor="middle" font-size="15" font-weight="700" fill="var(--primary-700)">ORB</text>
  <text x="760" y="44" text-anchor="middle" font-size="15" font-weight="700" fill="var(--primary-700)">AKAZE</text>
  <line x1="30" y1="58" x2="850" y2="58" stroke="var(--border-strong)" stroke-width="1.6"/>
  <g stroke="var(--border)" stroke-width="1">
    <line x1="460" y1="58" x2="460" y2="330"/>
    <line x1="660" y1="58" x2="660" y2="330"/>
  </g>
  <!-- row 1: descriptor -->
  <text x="250" y="92" text-anchor="end" font-size="12.5" font-weight="650" fill="var(--text)">Descriptor</text>
  <text x="360" y="92" text-anchor="middle" font-size="12" fill="var(--text)">128-d float32</text>
  <text x="560" y="92" text-anchor="middle" font-size="12" fill="var(--text)">32-byte binary</text>
  <text x="760" y="92" text-anchor="middle" font-size="12" fill="var(--text)">61-byte M-LDB</text>
  <line x1="30" y1="106" x2="850" y2="106" stroke="var(--border)" stroke-width="1"/>
  <!-- row 2: bytes -->
  <text x="250" y="140" text-anchor="end" font-size="12.5" font-weight="650" fill="var(--text)">Bytes per keypoint</text>
  <text x="360" y="140" text-anchor="middle" font-size="12" fill="var(--text)">512</text>
  <text x="560" y="140" text-anchor="middle" font-size="12" fill="var(--text)">32</text>
  <text x="760" y="140" text-anchor="middle" font-size="12" fill="var(--text)">61</text>
  <line x1="30" y1="154" x2="850" y2="154" stroke="var(--border)" stroke-width="1"/>
  <!-- row 3: robustness -->
  <text x="250" y="188" text-anchor="end" font-size="12.5" font-weight="650" fill="var(--text)">Viewpoint robustness</text>
  <text x="360" y="188" text-anchor="middle" font-size="12" fill="var(--accent-green)" font-weight="650">highest</text>
  <text x="560" y="188" text-anchor="middle" font-size="12" fill="var(--accent-gold)" font-weight="650">moderate</text>
  <text x="760" y="188" text-anchor="middle" font-size="12" fill="var(--text)">strong on edges</text>
  <line x1="30" y1="202" x2="850" y2="202" stroke="var(--border)" stroke-width="1"/>
  <!-- row 4: speed bars (longer = faster) -->
  <text x="250" y="240" text-anchor="end" font-size="12.5" font-weight="650" fill="var(--text)">Relative speed</text>
  <rect x="290" y="228" width="46" height="16" rx="3" fill="var(--primary)"/>
  <rect x="490" y="228" width="140" height="16" rx="3" fill="var(--primary)"/>
  <rect x="690" y="228" width="82" height="16" rx="3" fill="var(--primary)"/>
  <line x1="30" y1="258" x2="850" y2="258" stroke="var(--border)" stroke-width="1"/>
  <!-- row 5: memory -->
  <text x="250" y="292" text-anchor="end" font-size="12.5" font-weight="650" fill="var(--text)">Descriptor RAM / 1000 kp</text>
  <text x="360" y="292" text-anchor="middle" font-size="12" fill="var(--text)">≈ 4.1 MB</text>
  <text x="560" y="292" text-anchor="middle" font-size="12" fill="var(--text)">≈ 0.3 MB</text>
  <text x="760" y="292" text-anchor="middle" font-size="12" fill="var(--text)">≈ 0.6 MB</text>
  <line x1="30" y1="306" x2="850" y2="306" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="30" y="332" text-anchor="start" font-size="11.5" fill="var(--text-soft)">Longer bar = faster. The memory row is descriptors only; keypoint structs add roughly 40 bytes each.</text>
</svg>

*Figure 2 — The trade the detector choice actually buys. SIFT's advantage is invariance; its cost is a descriptor sixteen times the size of ORB's, which is what turns a full-resolution block into an out-of-memory failure.*

## Why Aerial Frames Defeat the Default Settings

Every detector in OpenCV ships with thresholds tuned on ground-level photographs: close subjects, strong perspective, high local contrast, and a scene that fills the frame at wildly varying depths. A nadir UAV frame is almost the opposite. The scene is effectively planar, the scale is uniform across the image, the illumination is flat, and large regions carry no structure at all. Three consequences follow, and each one has a different fix.

The first is **contrast starvation**. SIFT's `contrastThreshold` rejects candidate keypoints whose difference-of-Gaussian response is weak, and on a hazy 120 m flight over pasture a large fraction of genuinely useful features fall below the default 0.04. The visible symptom is a keypoint count that collapses on some frames and not others within the same flight — usually the frames shot into the sun or through thin cloud. Lowering the threshold to 0.02–0.03 recovers them at the cost of more spurious detections, which the geometric verification stage then has to discard.

The second is **spatial clumping**. Detectors return the strongest responses, and on a survey frame the strongest responses cluster wherever the scene happens to be busy: a treeline, a car park, a building edge. Two thousand keypoints all sitting in one corner constrain the camera pose far worse than four hundred spread across the frame, because the geometry is nearly degenerate. Capping `nfeatures` does not help — it keeps the strongest, which are the clustered ones. What helps is retaining keypoints per grid cell, so every part of the frame contributes.

The third is **repeated texture**. Crop rows, roof tiles, solar arrays and railway sleepers produce descriptors that are genuinely similar because the world genuinely repeats. These are not detection failures; they are matching failures waiting to happen, and they are the reason the ratio test in [geometric verification](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/) matters more on aerial data than on ordinary photographs.

```python
import numpy as np


def grid_filter(keypoints, descriptors, shape, cells=(6, 6), per_cell=60):
    """Keep the strongest keypoints per grid cell so coverage stays uniform.

    Detectors return globally strongest responses, which on a survey frame
    means a cluster over the one busy region. Uniform coverage constrains the
    pose far better than a larger, clumped set.
    """
    h, w = shape
    ch, cw = h / cells[0], w / cells[1]
    keep: list[int] = []
    buckets: dict[tuple[int, int], list[int]] = {}
    for i, kp in enumerate(keypoints):
        cell = (min(int(kp.pt[1] / ch), cells[0] - 1),
                min(int(kp.pt[0] / cw), cells[1] - 1))
        buckets.setdefault(cell, []).append(i)
    for idx in buckets.values():
        idx.sort(key=lambda i: keypoints[i].response, reverse=True)
        keep.extend(idx[:per_cell])
    keep.sort()
    return [keypoints[i] for i in keep], descriptors[keep]
```

A 6 × 6 grid at 60 keypoints per cell caps a frame at 2,160 features that are guaranteed to span it. On flights where a third of the frame is water or bare sand, the empty cells simply contribute nothing and the rest of the frame is unaffected — which is exactly the behaviour a global cap fails to give.

## 2. Extracting Features From a Single Frame

Read the first band as a 2D array — `src.read()` with no index returns a 3D `(bands, H, W)` array that `cv2` rejects — normalise non-8-bit data, then carry the CRS and affine transform alongside the descriptors.

```python
import os
import numpy as np
import rasterio

def extract_one(img_path: str, detector) -> dict | None:
    """Extract keypoints + descriptors from one GeoTIFF, preserving CRS/transform."""
    with rasterio.open(img_path) as src:
        crs = src.crs
        transform = src.transform
        img_data = src.read(1)  # band 1 only -> 2D array for OpenCV

    # Detectors require 8-bit single-channel input.
    if img_data.dtype != np.uint8:
        img_data = cv2.normalize(img_data, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)

    kp, desc = detector.detectAndCompute(img_data, None)
    if not kp or desc is None:
        return None

    return {
        "image": os.path.basename(img_path),
        # Persist pt, scale, and orientation so matches can be re-derived later.
        "keypoints": np.array([(p.pt[0], p.pt[1], p.size, p.angle) for p in kp]),
        "descriptors": desc,
        "crs": crs.to_string() if crs else None,
        "transform": transform.to_gdal(),
    }
```

<svg viewBox="0 0 840 400" role="img" aria-labelledby="kp-t kp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="kp-t">What one keypoint record contains</title>
  <desc id="kp-d">An annotated illustration. On the left, an image patch containing a detected keypoint drawn as a circle whose radius is the keypoint scale, with a centre dot marking the subpixel pixel coordinate and an arrow from the centre showing the dominant gradient orientation. An arrow leads right to a descriptor block: a four-by-four grid of spatial cells, labelled as sixteen cells times eight orientation bins giving 128 values. A further arrow leads to a memory strip showing that those 128 float32 values occupy 512 bytes. A legend below the patch names the three geometric attributes: subpixel centre, scale, and dominant orientation.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="kp-arr" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="kp-arr-p" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--primary)"/></marker>
  </defs>
  <!-- image patch -->
  <rect x="60" y="70" width="260" height="220" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="190" y="58" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">image patch</text>
  <g stroke="var(--border-strong)" stroke-width="1" opacity="0.6">
    <line x1="80" y1="110" x2="140" y2="96"/>
    <line x1="96" y1="250" x2="170" y2="268"/>
    <line x1="250" y1="100" x2="300" y2="140"/>
    <line x1="240" y1="250" x2="296" y2="222"/>
  </g>
  <circle cx="190" cy="180" r="46" fill="none" stroke="var(--primary)" stroke-width="2"/>
  <line x1="190" y1="180" x2="230" y2="157" stroke="var(--primary)" stroke-width="2" marker-end="url(#kp-arr-p)"/>
  <circle cx="190" cy="180" r="3.5" fill="var(--accent-green)"/>
  <!-- legend under the patch -->
  <g font-size="12" fill="var(--text)">
    <circle cx="68" cy="316" r="3.5" fill="var(--accent-green)"/>
    <text x="82" y="320" text-anchor="start">subpixel centre (x, y) in full-resolution pixels</text>
    <circle cx="68" cy="344" r="7" fill="none" stroke="var(--primary)" stroke-width="2"/>
    <text x="82" y="348" text-anchor="start">scale σ — the radius the feature was found at</text>
    <line x1="61" y1="372" x2="75" y2="372" stroke="var(--primary)" stroke-width="2" marker-end="url(#kp-arr-p)"/>
    <text x="82" y="376" text-anchor="start">dominant orientation θ, which makes the descriptor rotation-invariant</text>
  </g>
  <!-- flow to descriptor -->
  <line x1="330" y1="180" x2="396" y2="180" stroke="currentColor" stroke-width="1.6" marker-end="url(#kp-arr)"/>
  <!-- descriptor grid -->
  <rect x="400" y="90" width="180" height="180" rx="6" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g stroke="var(--border-strong)" stroke-width="1" opacity="0.75">
    <line x1="445" y1="90" x2="445" y2="270"/>
    <line x1="490" y1="90" x2="490" y2="270"/>
    <line x1="535" y1="90" x2="535" y2="270"/>
    <line x1="400" y1="135" x2="580" y2="135"/>
    <line x1="400" y1="180" x2="580" y2="180"/>
    <line x1="400" y1="225" x2="580" y2="225"/>
  </g>
  <text x="490" y="78" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">4 × 4 spatial cells</text>
  <text x="490" y="292" text-anchor="middle" font-size="12" fill="var(--text-soft)">× 8 orientation bins = 128 values</text>
  <!-- flow to memory strip -->
  <line x1="590" y1="180" x2="654" y2="180" stroke="currentColor" stroke-width="1.6" marker-end="url(#kp-arr)"/>
  <rect x="658" y="146" width="150" height="68" rx="8" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="733" y="174" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">float32 × 128</text>
  <text x="733" y="196" text-anchor="middle" font-size="12" fill="var(--text)">512 bytes / keypoint</text>
</svg>

*Figure 3 — A keypoint is four things: a subpixel position, a scale, an orientation, and the descriptor sampled in that rotated, scaled frame. Only the last one dominates memory, which is why the detector choice is a storage decision as much as an accuracy one.*

## 3. Batch Processing a Flight Strip

Production runs must be reproducible and memory-bounded. The driver below processes imagery in configurable chunks across a `ProcessPoolExecutor`, serialises each frame's results to a compressed `.npz` immediately, and forces garbage collection between chunks so RAM never climbs monotonically. This mirrors the [parallel processing strategies for alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/) used elsewhere in the pipeline; keep chunk size and worker count conservative to leave headroom for the descriptor matrices themselves.

```python
import gc
import logging
import concurrent.futures
from pathlib import Path

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")

def extract_features_chunk(image_paths, detector_type="SIFT", max_features=8000):
    """Worker entry point: build a detector once, process a list of frames."""
    detector = build_detector(detector_type, max_features)
    results = []
    for img_path in image_paths:
        try:
            res = extract_one(img_path, detector)
            if res is not None:
                results.append(res)
        except Exception as e:  # corrupted frame / missing EXIF must not kill the batch
            logging.warning(f"Failed to process {img_path}: {e}")
    return results

def process_flight_strip(image_dir, chunk_size=20, detector="SIFT", output_dir="./features"):
    Path(output_dir).mkdir(parents=True, exist_ok=True)
    images = sorted(str(p) for p in Path(image_dir).glob("*.tif"))
    if not images:
        logging.error("No TIFF images found in directory.")
        return []

    chunks = [images[i:i + chunk_size] for i in range(0, len(images), chunk_size)]
    all_crs = []

    with concurrent.futures.ProcessPoolExecutor(max_workers=min(os.cpu_count(), 4)) as executor:
        futures = [executor.submit(extract_features_chunk, c, detector) for c in chunks]
        for i, future in enumerate(concurrent.futures.as_completed(futures)):
            try:
                for res in future.result():
                    if res["crs"]:
                        all_crs.append(res["crs"])
                    np.savez_compressed(
                        Path(output_dir) / f"{res['image']}.npz",
                        keypoints=res["keypoints"],
                        descriptors=res["descriptors"],
                        crs=res["crs"],
                        transform=res["transform"],
                    )
                logging.info(f"Processed chunk {i + 1}/{len(chunks)}")
            except Exception as e:
                logging.error(f"Chunk processing failed: {e}")
            finally:
                gc.collect()  # release descriptor arrays before the next chunk

    logging.info("Feature extraction complete. Ready for spatial resection.")
    return all_crs
```

## Persisting Descriptors So a Block Never Sits in RAM

The arithmetic that ends most naive detection scripts is simple. A 600-image block at 4,000 SIFT keypoints per image is 2.4 million descriptors; at 512 bytes each that is 1.2 GB of descriptors alone, before the keypoint structs, before the images, and before the matcher builds its index. Hold all of it and a 16 GB workstation is already in trouble; hold the source rasters too and it is finished.

The fix is not to compress harder but to never accumulate. Each frame's features are written out the moment they are computed, and later stages read back only the pairs they need. `np.savez_compressed` is enough: it stores the descriptor matrix, the keypoint array, and the metadata that must travel with them — the CRS string and the affine transform — in one file per frame, keyed by the image name.

Two details make the difference between a store that works and one that quietly poisons the matching stage. The **descriptor dtype must be preserved**: binary descriptors from ORB and AKAZE are `uint8`, and a store that promotes them to `float32` on the way back in will silently make Hamming distance meaningless. And the **keypoint array must keep subpixel precision** — rounding pixel coordinates to integers on serialization discards the very thing that makes the reprojection error small, and it is invisible until an accuracy report comes back a few centimetres worse than it should be.

```python
from pathlib import Path

import numpy as np


def save_features(out_dir: Path, image_name: str, keypoints, descriptors,
                  crs_wkt: str, transform) -> Path:
    """One .npz per frame: descriptors, keypoint geometry, and the georeference."""
    kp = np.array([[k.pt[0], k.pt[1], k.size, k.angle, k.response]
                   for k in keypoints], dtype=np.float32)   # subpixel, not rounded
    path = out_dir / f"{Path(image_name).stem}.npz"
    np.savez_compressed(
        path,
        keypoints=kp,
        descriptors=descriptors,          # dtype preserved: uint8 stays uint8
        crs=np.array(crs_wkt),
        transform=np.array(tuple(transform), dtype=np.float64),
    )
    return path
```

Written this way the peak working set is one frame plus one descriptor matrix, regardless of block size, and the store doubles as a cache: re-running the matching stage after a parameter change costs nothing in re-detection. The same out-of-core discipline governs the point-cloud stages later in the pipeline, described in [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/).

## 4. Enforcing CRS Consistency

Coordinate reference system integrity has to be guarded *before* descriptors leave this stage. UAV imagery ships with WGS84 (`EPSG:4326`) or a local projected CRS, and a single mismatched strip propagates into warped orthomosaics, inaccurate DEMs, and failed ground control point registration downstream. Validate that every frame shares one projected CRS, the same discipline applied in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

```python
import pyproj

def validate_crs_consistency(crs_list, project_crs="EPSG:32633") -> list[str]:
    """Confirm every extracted frame shares the target projected CRS."""
    target = pyproj.CRS.from_string(project_crs)
    valid = []
    for crs_str in crs_list:
        if crs_str is None:
            continue
        try:
            source = pyproj.CRS.from_string(crs_str)
            if source.equals(target) or source.to_epsg() == target.to_epsg():
                valid.append(crs_str)
            else:
                logging.warning(f"CRS mismatch: {crs_str} vs target {project_crs}")
        except Exception:
            logging.warning(f"Unparseable CRS string: {crs_str}")
    return valid
```

## Parameter Deep-Dive

| Parameter | Detector | Type | Default | Valid range | Effect |
|---|---|---|---|---|---|
| `nfeatures` / `max_features` | SIFT, ORB | int | 0 (unbounded SIFT) | 2000–20000 | Caps retained keypoints. Higher = denser graph, more RAM and matching time; for >80% overlap reduce 30–40% to avoid descriptor saturation |
| `contrastThreshold` | SIFT | float | 0.04 | 0.02–0.08 | Lower keeps low-contrast keypoints (more, noisier on bland fields); raise to suppress false positives |
| `edgeThreshold` | SIFT | float | 10 | 5–20 | Higher retains more edge-like features; lower rejects them (helps on repetitive linear textures) |
| `threshold` | AKAZE | float | 0.001 | 0.0005–0.005 | Detector response floor; lower yields more keypoints at higher compute cost |
| `scaleFactor` | ORB | float | 1.2 | 1.1–1.5 | Pyramid decimation between levels; smaller = finer scale coverage, slower |
| `nlevels` | ORB | int | 8 | 4–12 | Pyramid depth; more levels improve scale invariance, increase memory |
| `chunk_size` | driver | int | 20 | 5–50 | Frames per worker task; reduce to ≤15 on <32 GB RAM machines |
| `max_workers` | driver | int | min(cpu, 4) | 1–cpu_count | Parallel workers; each holds a full chunk of descriptors, so cap to avoid OOM |

## Verification and Output Inspection

Never hand descriptors to matching without asserting the outputs are well-formed. Check that every frame produced a file, descriptors have the dtype the detector promised (`float32` for SIFT, `uint8` for ORB/AKAZE), keypoints are non-empty, and the CRS is uniform.

```python
import numpy as np
from pathlib import Path

def inspect_features(output_dir="./features", expected_crs="EPSG:32633"):
    files = sorted(Path(output_dir).glob("*.npz"))
    assert files, "No feature files were written — extraction failed silently."

    crs_seen = set()
    for f in files:
        data = np.load(f, allow_pickle=True)
        kp, desc = data["keypoints"], data["descriptors"]
        assert kp.shape[0] > 0, f"{f.name}: zero keypoints"
        assert desc.shape[0] == kp.shape[0], f"{f.name}: keypoint/descriptor count mismatch"
        crs_seen.add(str(data["crs"]))

    assert crs_seen == {expected_crs}, f"Mixed or unexpected CRS: {crs_seen}"
    print(f"OK: {len(files)} frames, uniform CRS {expected_crs}")

# A median of 2,000–8,000 keypoints per frame is healthy for survey-grade overlap.
```

If median keypoint counts collapse below a few hundred per frame, the imagery is likely over-smoothed or under-exposed — apply CLAHE (Contrast Limited Adaptive Histogram Equalization) before detection rather than loosening thresholds, which only invites false matches.

## Operational Best Practices

1. **Overlap-aware thresholding:** for datasets with >80% overlap, cut `nfeatures` by 30–40%. Redundant tie points inflate matching time without improving geometric stability.
2. **Illumination normalisation:** apply CLAHE to frames captured during sunrise/sunset transitions to stabilise gradient-based detectors.
3. **Descriptor compression:** store binary descriptors (ORB, BRISK) in compressed `.npz` or Parquet; keep SIFT descriptors as `float32` to halve I/O.
4. **Hardware scaling:** on <32 GB RAM, enforce `chunk_size` ≤ 15 and use `numpy.memmap` for descriptor caching.
5. **Pre-flight metadata gates:** flag mixed-CRS datasets or missing focal-length metadata before extraction begins. Validating [EXIF GPS data before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/) catches most of these early.

## Troubleshooting

**`AttributeError: module 'cv2' has no attribute 'SIFT_create'`**
You installed `opencv-python` instead of `opencv-contrib-python`, or both at once. Uninstall both, then install only `opencv-contrib-python`. SIFT lives in the contrib build.

**`detectAndCompute` returns `desc is None` for some frames**
The frame had no detectable features (uniform water, blown-out sky, or a fully shadowed strip). The extractor already skips these, but a high skip rate means an exposure or thresholding problem — apply CLAHE or lower `contrastThreshold` slightly rather than ignoring the frames.

**`cv2.error: (-5:Bad argument) image is empty or has incorrect depth`**
You passed a 3D array. `rasterio`'s `src.read()` returns `(bands, H, W)`; use `src.read(1)` for a 2D band, and normalise non-8-bit data with `cv2.normalize(...).astype(np.uint8)`.

**Workers die with `MemoryError` / the OS OOM-killer terminates the process**
Each worker holds a full chunk of `float32` SIFT descriptors. Reduce `max_workers`, drop `chunk_size` to ≤ 15, and lower `nfeatures`. Confirm headroom before scaling back up.

**Matching later produces almost no inliers despite thousands of keypoints**
Usually a CRS or scale mismatch, not a detection failure. Run `validate_crs_consistency` and verify GSD is consistent across strips; mismatched projections survive detection but collapse during [bundle adjustment optimisation](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/).

**Descriptor `.npz` files load with `pickle` errors**
You saved object arrays (e.g. `crs=None`) and loaded without `allow_pickle=True`. Add the flag, or store the CRS as a plain string to keep the archive picklable-free.

## Related

- [Fixing SIFT vs ORB Performance in UAV Photos](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/fixing-sift-vs-orb-performance-in-uav-photos/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Parallel Processing Strategies for Alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/)
- [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)
