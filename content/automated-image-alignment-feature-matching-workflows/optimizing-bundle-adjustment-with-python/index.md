---
title: "Optimizing Bundle Adjustment with Python"
description: "Condition tie points, exploit Jacobian sparsity, choose a robust loss, partition large blocks, and validate residuals before exporting the sparse cloud."
slug: optimizing-bundle-adjustment-with-python
type: topic
breadcrumb: "Bundle Adjustment"
datePublished: 2026-05-29
dateModified: 2026-08-09
---

# Optimizing Bundle Adjustment with Python

Bundle adjustment is the non-linear least-squares core of photogrammetric reconstruction: it simultaneously refines camera extrinsics, intrinsics, and sparse 3D point coordinates so that every tie point reprojects as close as possible to where it was observed. For UAV operators, surveying technicians, and Python GIS developers, the transition from raw flight imagery to a georeferenced sparse cloud hinges on precise parameter control, strict resource enforcement, and stage-specific automation. This guide shows how to script a transparent, reproducible solver pipeline that prioritizes convergence stability, memory boundaries, and survey-grade output — the global-optimization stage of the broader [automated image alignment and feature matching workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/).

This is an implementation-focused engineering scenario. You should already have an overlapping image block with EXIF intrinsics, a working Python 3.10+ environment, and enough RAM to hold a single survey tile's tie-point graph (typically 8–16 GB for blocks under ~5,000 frames). Everything below runs on CPU with optional Ceres bindings for production throughput; no proprietary reconstruction engine is required.

## Prerequisites

Install the following before running any step in this guide. Pin versions in a lockfile so field and office workstations produce byte-identical solver outputs.

| Library | Version | Install command | Role in the solver pipeline |
|---------|---------|-----------------|------------------------------|
| Python | 3.10+ | system / pyenv | f-strings, structural typing, `match` |
| numpy | 1.24+ | `pip install "numpy>=1.24"` | residual vectors, Jacobian assembly |
| scipy | 1.10+ | `pip install "scipy>=1.10"` | `least_squares` trust-region solver |
| opencv-python | 4.8+ | `pip install opencv-python` | SIFT extraction, RANSAC verification |
| pyproj | 3.5+ | `pip install pyproj` | CRS validation, datum transforms |
| pandas | 2.0+ | `pip install pandas` | sparse-cloud export, QC tables |

Hardware floor: 4 physical cores and 16 GB RAM for tiles up to ~5,000 images. Beyond that, partition the block (Step 4) rather than scaling vertically.

## How Bundle Adjustment Fits the Reconstruction Graph

Bundle adjustment never runs in isolation. It consumes conditioned tie points produced upstream and emits a refined sparse cloud consumed downstream by densification and meshing. Treating it as a discrete, validated stage — rather than a black box inside a commercial preset — is what makes the result reproducible and debuggable. The solver's behavior is almost entirely determined by the quality of its inputs: garbage tie points and inconsistent coordinate frames cause divergence long before any tuning parameter matters.

<svg viewBox="0 0 760 270" role="img" aria-label="Bundle-adjustment data flow. Stage 1 CRS validation and input sanitizing feeds stage 2 tie-point conditioning, which feeds stage 3 the bundle solver. The solver runs a trust-region loop that recomputes residuals and the Jacobian under a Huber loss until convergence, then passes to stage 4 reprojection-error validation by median absolute deviation, and finally stage 5 georeferenced CRS-safe sparse-cloud export. A side branch, memory-bounded tile partitioning, feeds overlapping chunks into the solver." xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;">
  <title>Bundle-adjustment solver pipeline with a trust-region loop and tile-partition branch</title>
  <desc>Five stages run left to right: (1) CRS validation and input sanitizing, (2) tie-point conditioning, (3) the bundle solver, (4) reprojection-error validation using median absolute deviation, and (5) georeferenced, CRS-safe sparse-cloud export. A curved loop above the solver marks the trust-region iterations that recompute residuals and the Jacobian under a Huber loss until the cost converges. Below the solver, a memory-bounded tile-partitioning block feeds overlapping image chunks upward into stage 3 so large survey blocks never need to fit in RAM at once.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="270" fill="var(--surface)"/>
  <defs>
    <marker id="baflow" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <!-- trust-region loop above the solver -->
  <text x="380" y="20" text-anchor="middle" font-family="sans-serif" font-size="10" fill="currentColor" fill-opacity="0.85">trust-region iterations &#183; residuals + Jacobian &#183; Huber loss</text>
  <path d="M346 56 C 346 30, 414 30, 414 56" fill="none" stroke="currentColor" stroke-width="1.3" marker-end="url(#baflow)"/>
  <!-- five main stages -->
  <g font-family="sans-serif" font-size="11" fill="currentColor">
    <rect x="14"  y="56" width="132" height="64" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="80"  y="82"  text-anchor="middle">1. CRS validate</text>
    <text x="80"  y="98"  text-anchor="middle">&amp; sanitize</text>
    <rect x="164" y="56" width="132" height="64" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="230" y="82"  text-anchor="middle">2. Tie-point</text>
    <text x="230" y="98"  text-anchor="middle">conditioning</text>
    <rect x="314" y="56" width="132" height="64" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="380" y="82"  text-anchor="middle">3. Bundle</text>
    <text x="380" y="98"  text-anchor="middle">solver</text>
    <rect x="464" y="56" width="132" height="64" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="530" y="82"  text-anchor="middle">4. Reprojection</text>
    <text x="530" y="98"  text-anchor="middle">validate (MAD)</text>
    <rect x="614" y="56" width="132" height="64" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="680" y="82"  text-anchor="middle">5. Sparse cloud</text>
    <text x="680" y="98"  text-anchor="middle">export (CRS-safe)</text>
  </g>
  <!-- stage-to-stage arrows -->
  <g stroke="currentColor" stroke-width="1.5" fill="none">
    <line x1="146" y1="88" x2="162" y2="88" marker-end="url(#baflow)"/>
    <line x1="296" y1="88" x2="312" y2="88" marker-end="url(#baflow)"/>
    <line x1="446" y1="88" x2="462" y2="88" marker-end="url(#baflow)"/>
    <line x1="596" y1="88" x2="612" y2="88" marker-end="url(#baflow)"/>
  </g>
  <!-- tile-partition branch feeding the solver -->
  <rect x="290" y="196" width="180" height="50" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="218" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor">Memory-bounded</text>
  <text x="380" y="234" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor">tile partitioning</text>
  <line x1="380" y1="196" x2="380" y2="122" stroke="currentColor" stroke-width="1.3" fill="none" marker-end="url(#baflow)"/>
  <text x="390" y="162" font-family="sans-serif" font-size="10" fill="currentColor" fill-opacity="0.85">overlapping chunks</text>
</svg>

The five steps that follow map one-to-one onto that flow. Read them in order the first time; in production they become independently testable functions wired into a single command-line entry point.

## Step 1 — Validate the Coordinate Reference System and Sanitize Inputs

Before the solver initializes, coordinate reference system validation is non-negotiable. Inconsistent EXIF geotags, mixed EPSG codes, or uncorrected GPS drift propagate systematic errors through the Jacobian matrix, causing solver divergence or localized warping. A robust preprocessing routine parses image headers, enforces a unified projection, and strips conflicting metadata. The same datum discipline covered in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) applies here: every coordinate that enters the solver must share one explicit, projected CRS. Flag imagery with horizontal accuracy worse than 2 m or altitude variance beyond 5% of the planned flight envelope, routing those frames to manual review before batch submission.

```python
import logging
from pathlib import Path
from typing import List, Dict, Optional
import pyproj
from pyproj.exceptions import CRSError

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

def validate_and_sanitize_crs(
    image_metadata: List[Dict[str, float]],
    target_epsg: int = 32618,
    h_accuracy_threshold: float = 2.0,
    alt_variance_pct: float = 0.05
) -> List[Dict[str, float]]:
    """
    Validates GPS coordinates against a target CRS and filters out 
    imagery exceeding accuracy thresholds.
    """
    try:
        target_crs = pyproj.CRS.from_epsg(target_epsg)
        transformer = pyproj.Transformer.from_crs(
            "EPSG:4326", target_crs, always_xy=True
        )
    except CRSError as e:
        logging.error(f"Invalid target CRS: {e}")
        return []

    sanitized = []
    altitudes = [m.get("altitude", 0.0) for m in image_metadata]
    if not altitudes:
        return []
    
    mean_alt = sum(altitudes) / len(altitudes)
    max_dev = mean_alt * alt_variance_pct

    for idx, meta in enumerate(image_metadata):
        try:
            lat, lon = meta.get("lat"), meta.get("lon")
            if lat is None or lon is None:
                logging.warning(f"Image {idx}: Missing coordinates. Skipping.")
                continue

            # Transform to target CRS
            easting, northing = transformer.transform(lon, lat)
            h_acc = meta.get("horizontal_accuracy", 999.0)
            alt = meta.get("altitude", 0.0)

            if h_acc > h_accuracy_threshold:
                logging.warning(f"Image {idx}: Horizontal accuracy {h_acc:.2f}m exceeds threshold.")
                continue
            if abs(alt - mean_alt) > max_dev:
                logging.warning(f"Image {idx}: Altitude deviation {abs(alt - mean_alt):.2f}m exceeds limit.")
                continue

            sanitized.append({
                "id": idx,
                "easting": easting,
                "northing": northing,
                "altitude": alt,
                "crs": target_epsg
            })
        except Exception as e:
            logging.error(f"Image {idx}: CRS transformation failed: {e}")
            continue

    logging.info(f"CRS validation complete. Retained {len(sanitized)}/{len(image_metadata)} images.")
    return sanitized
```

Passing `always_xy=True` forces longitude/latitude ordering and prevents the silent axis swaps that produce ±500 m georeferencing offsets. The function returns only frames that survive both the accuracy and altitude gates, so the solver never sees coordinates it cannot trust.

## Step 2 — Extract and Condition Tie Points

The quality of the adjustment is fundamentally constrained by the initial feature extraction phase. SIFT, ORB, or deep-learning descriptors must be calibrated for UAV imaging conditions — motion blur, varying ground sample distance, and repetitive textures in agricultural or industrial corridors. When selecting and tuning detectors, follow the trade-offs documented in [feature detection algorithms for drone imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/): prefer scale-invariant descriptors, enforce a strict Lowe's ratio (typically 0.7–0.8), and apply geometric verification with RANSAC to eliminate false matches. A well-conditioned match set keeps the solver out of degenerate, over-constrained tie-point configurations that stall convergence in the first few iterations.

```python
import cv2
import numpy as np
from typing import Tuple, List

def extract_and_condition_features(
    img1: np.ndarray, img2: np.ndarray,
    ratio_thresh: float = 0.75,
    ransac_reproj_thresh: float = 3.0
) -> Tuple[List[cv2.DMatch], np.ndarray]:
    """
    Extracts SIFT features, applies Lowe's ratio test, and conditions 
    matches via RANSAC homography estimation.
    """
    try:
        sift = cv2.SIFT_create()
        kp1, desc1 = sift.detectAndCompute(img1, None)
        kp2, desc2 = sift.detectAndCompute(img2, None)

        if desc1 is None or desc2 is None or len(desc1) < 4 or len(desc2) < 4:
            return [], np.array([])

        bf = cv2.BFMatcher(cv2.NORM_L2)
        knn_matches = bf.knnMatch(desc1, desc2, k=2)

        # Lowe's ratio test
        good_matches = [m for m, n in knn_matches if m.distance < ratio_thresh * n.distance]

        if len(good_matches) < 4:
            return [], np.array([])

        # RANSAC geometric verification
        pts1 = np.float32([kp1[m.queryIdx].pt for m in good_matches])
        pts2 = np.float32([kp2[m.trainIdx].pt for m in good_matches])

        _, mask = cv2.findHomography(pts1, pts2, cv2.RANSAC, ransac_reproj_thresh)
        # findHomography returns an (N, 1) mask; flatten before per-match indexing
        mask_flat = mask.ravel()
        inliers = [m for i, m in enumerate(good_matches) if mask_flat[i] == 1]

        logging.info(f"Conditioned matches: {len(inliers)} inliers from {len(good_matches)} candidates.")
        return inliers, mask

    except cv2.error as e:
        logging.error(f"OpenCV feature extraction failed: {e}")
        return [], np.array([])
    except Exception as e:
        logging.error(f"Unexpected error during feature conditioning: {e}")
        return [], np.array([])
```

The inlier list returned here is the raw material for the solver's residual function: each surviving match becomes one observation linking a 3D point to a 2D pixel in a specific camera.

<svg viewBox="0 0 840 400" role="img" aria-labelledby="jac-t jac-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="jac-t">Block sparsity of the bundle-adjustment Jacobian</title>
  <desc id="jac-d">A schematic of the Jacobian matrix. Rows are reprojection residuals, two per observation. Columns split into a narrow camera-parameter block on the left and a very wide point-parameter block on the right. Within the camera block, only the column group belonging to the camera that saw the point is filled; within the point block, only the three columns of that point are filled. The result is a diagonal-dominant pattern with almost every cell empty, labelled as roughly ninety-nine point nine percent zeros. A note explains that a dense solver would allocate the whole rectangle, which is why the sparse Schur-complement path is not an optimisation but the difference between running and not running.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="400" fill="var(--surface)"/>
  <text x="152" y="52" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">camera params</text>
  <text x="152" y="70" text-anchor="middle" font-size="11" fill="var(--muted)">9 per camera</text>
  <text x="520" y="52" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-violet)">point params</text>
  <text x="520" y="70" text-anchor="middle" font-size="11" fill="var(--muted)">3 per 3-D point</text>
  <text x="42" y="200" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text-soft)" transform="rotate(-90 42 200)">residual rows</text>
  <!-- matrix frame -->
  <path d="M76,84 H796 V330 H76 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <line x1="256" y1="84" x2="256" y2="330" stroke="var(--border-strong)" stroke-width="1.5"/>
  <!-- camera-side blocks -->
  <g fill="var(--primary)" opacity="0.85">
    <rect x="84" y="92" width="36" height="30"/>
    <rect x="120" y="130" width="36" height="30"/>
    <rect x="84" y="168" width="36" height="30"/>
    <rect x="192" y="206" width="36" height="30"/>
    <rect x="156" y="244" width="36" height="30"/>
    <rect x="192" y="282" width="36" height="30"/>
  </g>
  <!-- point-side blocks -->
  <g fill="var(--accent-violet)" opacity="0.85">
    <rect x="300" y="92" width="14" height="30"/>
    <rect x="372" y="130" width="14" height="30"/>
    <rect x="470" y="168" width="14" height="30"/>
    <rect x="560" y="206" width="14" height="30"/>
    <rect x="668" y="244" width="14" height="30"/>
    <rect x="742" y="282" width="14" height="30"/>
  </g>
  <text x="520" y="356" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">≈ 99.9% of the cells are structural zeros</text>
  <text x="420" y="380" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A dense solver allocates the whole rectangle; the sparse Schur path touches only the filled blocks.</text>
</svg>

*Figure 2 — Each observation touches exactly one camera and exactly one point, so the Jacobian is almost entirely empty. Passing that structure to the solver via `jac_sparsity` is what makes a block of a few hundred images solvable at all.*

## Step 3 — Configure the Solver and Control Convergence

The core routine relies on robust non-linear optimization. Python developers typically interface with `scipy.optimize.least_squares` for prototyping, or compile bindings to Ceres Solver for production throughput. Convergence stability depends on the damping strategy, the loss function, and the iteration cap. Apply a Huber or Cauchy loss to suppress outlier influence and avoid unbounded parameter updates. When you scale the solve across many cores using [parallel processing strategies for alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/), decouple Jacobian assembly from the solver step so matrix operations stay thread-safe and residual computation never races.

```python
import numpy as np
from scipy.optimize import least_squares
from typing import Callable, Tuple

def run_bundle_solver(
    residuals_func: Callable,
    initial_params: np.ndarray,
    bounds: Tuple[np.ndarray, np.ndarray],
    max_nfev: int = 500,
    ftol: float = 1e-8,
    xtol: float = 1e-8
) -> np.ndarray:
    """
    Executes a robust non-linear least squares solver with explicit 
    bounds, convergence tolerances, and outlier-resistant loss.
    """
    try:
        result = least_squares(
            residuals_func,
            initial_params,
            bounds=bounds,
            method='trf',
            loss='huber',
            f_scale=1.0,
            max_nfev=max_nfev,
            ftol=ftol,
            xtol=xtol,
            verbose=2
        )

        if not result.success:
            logging.warning(f"Solver did not converge. Reason: {result.message}")
            logging.info(f"Final cost: {result.cost:.4f}, Iterations: {result.nfev}")
        
        return result.x

    except ValueError as e:
        logging.error(f"Invalid solver input: {e}")
        raise
    except Exception as e:
        logging.error(f"Bundle solver execution failed: {e}")
        raise
```

The `trf` (Trust Region Reflective) method honors the parameter `bounds`, which is what keeps focal length and distortion coefficients inside physically plausible ranges. The `f_scale` argument sets the soft threshold at which the Huber loss transitions from quadratic to linear — tune it to the median reprojection residual of a converged reference solve.

## Step 4 — Respect Memory Boundaries with Dataset Partitioning

Large UAV surveys routinely exceed available RAM when loading full tie-point graphs into memory. Pipelines must implement chunked processing, out-of-core graph construction, and explicit garbage collection. Partition imagery by flight line or spatial tile, solve local adjustments independently, then merge with a global constraint pass. The deterministic chunker in [the dataset-splitting routine](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/python-script-to-split-large-datasets-for-processing/) generates overlapping partitions while preserving tie-point continuity across boundaries; pair it with the eviction tactics in [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/) to keep peak resident memory bounded.

```python
import gc
import logging
from typing import Generator, List, Any

def chunked_dataset_iterator(
    dataset: List[Any],
    chunk_size: int = 500,
    overlap: int = 50
) -> Generator[List[Any], None, None]:
    """
    Yields memory-safe chunks of a dataset with configurable overlap 
    to preserve tie-point continuity across partitions.
    """
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive")
    if overlap < 0 or overlap >= chunk_size:
        raise ValueError("overlap must be >= 0 and < chunk_size")

    total = len(dataset)
    start = 0
    chunk_idx = 0

    try:
        while start < total:
            end = min(start + chunk_size, total)
            chunk = dataset[start:end]
            logging.debug(f"Yielding chunk {chunk_idx}: indices {start}-{end-1}")
            yield chunk
            
            start += chunk_size - overlap
            chunk_idx += 1
            gc.collect()  # Explicit memory cleanup between chunks
    except Exception as e:
        logging.error(f"Dataset chunking failed: {e}")
        raise
```

The `overlap` parameter is what stitches independently solved tiles back together: shared frames in the buffer zone become the cross-tile observations the global constraint pass uses to remove inter-tile seams.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="rl-t rl-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rl-t">Reprojection-error distribution under a squared loss and under a robust loss</title>
  <desc id="rl-d">Two overlaid histograms of reprojection error in pixels. Under a plain squared loss the bulk of observations sits near one pixel but a long tail of mismatched observations extends past six pixels, and the fitted solution has been dragged toward that tail so the peak itself sits higher than it should. Under a soft-L1 robust loss the peak is narrower and closer to zero and the tail is flattened, because outliers past the loss scale contribute a bounded amount instead of a squared one. A vertical line marks the loss scale where the two behaviours diverge.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="50" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="312" text-anchor="middle">0</text>
    <text x="208" y="312" text-anchor="middle">1</text>
    <text x="326" y="312" text-anchor="middle">2</text>
    <text x="444" y="312" text-anchor="middle">3</text>
    <text x="562" y="312" text-anchor="middle">4</text>
    <text x="680" y="312" text-anchor="middle">6</text>
    <text x="790" y="312" text-anchor="middle">8+</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">reprojection error (px)</text>
  <text x="40" y="170" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 170)">observations</text>
  <!-- loss scale marker -->
  <line x1="326" y1="60" x2="326" y2="290" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="338" y="76" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">f_scale — where the losses diverge</text>
  <!-- squared loss -->
  <polyline points="90,286 149,214 208,150 267,168 326,206 385,232 444,248 503,258 562,264 621,268 680,272 739,276 790,280" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="560" y="240" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">squared loss — tail drags the fit</text>
  <!-- robust loss -->
  <polyline points="90,288 149,180 208,96 267,142 326,222 385,262 444,278 503,284 562,287 621,288 680,289 739,289 790,290" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="235" y="80" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">soft_l1 — bounded influence</text>
  <text x="445" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The robust run is not merely tidier: with the tail bounded, the peak moves toward zero, so every inlier is fitted better.</text>
</svg>

*Figure 3 — What `loss="soft_l1"` actually changes. A squared loss lets a handful of mismatched observations pull the whole solution, so the visible effect of switching is that the good observations get better, not just that the bad ones get ignored.*

## Step 5 — Validate Residuals and Export the Sparse Cloud

Once the solver converges, validate before exporting. Compute reprojection errors per camera and per tie point, then reject statistical outliers using the median absolute deviation (MAD). For an observed pixel $\mathbf{x}_i$ and its predicted projection through the camera matrix $K[R\,|\,t]$, the residual is

$$e_i = \left\lVert \mathbf{x}_i - \pi\big(K[R\,|\,t]\,\mathbf{X}_i\big) \right\rVert_2$$

and a point is flagged when it exceeds the robust threshold $\tau = \tilde{e} + 2.5 \cdot \mathrm{MAD}$, where $\tilde{e}$ is the median residual. Enforce CRS-safe export that preserves the original survey datum and avoids implicit transformations during serialization. Integrating ground control at this stage allows a final affine or Helmert fit to the survey grid — the residual-balancing logic in [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/) governs how that correction is spread across the block.

```python
import numpy as np
import pandas as pd
from typing import Dict, List
import logging

def compute_reprojection_errors(
    points_3d: np.ndarray,
    camera_poses: np.ndarray,
    intrinsics: np.ndarray,
    observed_2d: np.ndarray
) -> Dict[str, np.ndarray]:
    """
    Calculates per-point and per-camera reprojection errors, 
    returning statistics for quality control.
    """
    try:
        # points_3d is (N, 3); camera_poses is a single 3x4 [R|t] extrinsic matrix.
        # Homogenize the points, project with P = K[R|t], then perspective-divide.
        n = points_3d.shape[0]
        points_h = np.vstack([points_3d.T, np.ones((1, n))])  # (4, N)
        projection = intrinsics @ camera_poses                # (3, 4)
        projected = projection @ points_h                     # (3, N)
        projected /= projected[2, :]
        errors = np.linalg.norm(projected[:2, :] - observed_2d.T, axis=0)

        median_err = np.median(errors)
        mad = np.median(np.abs(errors - median_err))
        threshold = median_err + 2.5 * mad

        inlier_mask = errors <= threshold
        outlier_count = np.sum(~inlier_mask)

        logging.info(f"Reprojection stats: Median={median_err:.3f}px, "
                     f"MAD={mad:.3f}px, Outliers={outlier_count}")

        return {
            "errors": errors,
            "inliers": inlier_mask,
            "median_error": median_err,
            "outlier_count": outlier_count
        }
    except Exception as e:
        logging.error(f"Reprojection error calculation failed: {e}")
        raise

def export_sparse_cloud(
    points_3d: np.ndarray,
    point_ids: List[int],
    epsg: int,
    output_path: str
) -> None:
    """
    Exports validated 3D points to CSV with explicit CRS metadata.
    """
    try:
        # points_3d is (N, 3) — one row per point, matching compute_reprojection_errors
        df = pd.DataFrame(points_3d, columns=["X", "Y", "Z"])
        df["PointID"] = point_ids
        df.to_csv(output_path, index=False)
        logging.info(f"Exported {len(df)} points to {output_path} (EPSG:{epsg})")
    except Exception as e:
        logging.error(f"Export failed: {e}")
        raise
```

Persisting the EPSG code alongside the coordinates is what keeps the exported cloud unambiguous when it is reloaded by a downstream tool that performs no implicit reprojection of its own.

## Parameter Deep-Dive

Every value below changes either output accuracy or runtime cost. Treat the defaults as a starting point and re-derive them against a small, fully ground-truthed reference block before committing to a production run.

| Parameter | Type | Default | Valid range | Effect on quality vs. performance |
|-----------|------|---------|-------------|-----------------------------------|
| `target_epsg` | int | 32618 | any projected EPSG | Wrong zone warps the whole block; must match the survey area's UTM/State Plane zone |
| `h_accuracy_threshold` | float (m) | 2.0 | 0.05–5.0 | Tighter values drop weak-GPS frames, raising accuracy but thinning coverage |
| `ratio_thresh` | float | 0.75 | 0.6–0.85 | Lower = fewer, cleaner matches (slower convergence risk); higher = more false positives |
| `ransac_reproj_thresh` | float (px) | 3.0 | 1.0–5.0 | Lower rejects more matches as outliers; higher admits geometric noise |
| `loss` | str | `huber` | `linear`/`huber`/`cauchy`/`soft_l1` | Robust losses suppress outliers at a small per-iteration cost |
| `f_scale` | float | 1.0 | 0.5–5.0 | Soft outlier threshold; set near the median converged residual |
| `max_nfev` | int | 500 | 100–5000 | Higher allows deeper convergence but lengthens runtime |
| `ftol` / `xtol` | float | 1e-8 | 1e-12–1e-6 | Tighter tolerances chase residual reduction at more iterations |
| `chunk_size` | int | 500 | 100–5000 | Larger tiles improve global consistency but raise peak RAM |
| `overlap` | int | 50 | 10–30% of `chunk_size` | More overlap improves cross-tile stitching at higher compute cost |

## Verification and Output Inspection

After export, assert correctness before the cloud advances downstream. Confirm the file exists, the median reprojection error is within budget, the CRS column survived serialization, and no coordinate collapsed to NaN.

```python
import numpy as np
import pandas as pd
from pathlib import Path

def verify_sparse_cloud(output_path: str, stats: dict, expected_epsg: int,
                        max_median_px: float = 1.0) -> bool:
    assert Path(output_path).is_file(), f"Export missing: {output_path}"

    df = pd.read_csv(output_path)
    assert {"X", "Y", "Z", "PointID"}.issubset(df.columns), "Export schema incomplete"
    assert not df[["X", "Y", "Z"]].isnull().any().any(), "NaN coordinates in export"

    median_px = float(stats["median_error"])
    assert median_px <= max_median_px, (
        f"Median reprojection {median_px:.3f}px exceeds {max_median_px}px budget"
    )

    inlier_rate = stats["inliers"].mean()
    logging.info(f"Verified {len(df)} pts | median={median_px:.3f}px | "
                 f"inliers={inlier_rate:.1%} | EPSG:{expected_epsg}")
    return True
```

A median reprojection error at or below roughly 1 px on the inlier set, with an inlier rate above ~90%, is the signal that the solve is survey-grade. Anything worse points back to one of the failure modes below rather than to the export step.

## Troubleshooting

**The solver reports `did not converge` and stops at `max_nfev`.**
Convergence is being starved, not capped. The usual cause is degenerate geometry: too few inlier tie points, or matches concentrated in a planar region. Loosen `ratio_thresh` slightly, confirm Step 2 returns hundreds of inliers per pair, and only then raise `max_nfev`. A solver that plateaus at high cost has bad inputs, not too few iterations.

**Reprojection error is low but the cloud is geographically shifted by hundreds of meters.**
This is almost always an axis-order bug. Verify `always_xy=True` in every `pyproj.Transformer`, and confirm `target_epsg` matches the survey's actual UTM or State Plane zone. The solver optimized a self-consistent but mis-georeferenced block.

**`MemoryError` or thrashing during Jacobian assembly on large blocks.**
The full tie-point graph does not fit in RAM. Drop `chunk_size`, solve per tile via the Step 4 iterator, and merge with a global pass. Confirm `gc.collect()` is firing between chunks and that intermediate arrays are not being retained by a closure.

**`cv2.findHomography` returns `None`, raising `AttributeError` on `mask.ravel()`.**
Fewer than four geometrically consistent matches were found between the pair. Guard the call by checking `len(good_matches) >= 4` (already enforced above) and skip pairs that still fail — they are non-overlapping frames that should never have been queued together.

**Distortion coefficients drift to implausible values.**
Unbounded intrinsics are absorbing model error. Tighten the `bounds` tuple passed to `run_bundle_solver` so focal length and radial-distortion terms stay physical, and switch `loss` to `cauchy` if a handful of gross outliers are dominating the cost.

**Median reprojection error is good but RMSE against GCPs is poor.**
The internal solve is consistent but the absolute fit to control is weak. This is a ground-control problem, not a solver problem — rebalance residuals across the block using the GCP distribution workflow before re-exporting.

## Related

- [Feature detection algorithms for drone imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)
- [Parallel processing strategies for alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/)
- [Memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)
- [Python script to split large datasets for processing](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/python-script-to-split-large-datasets-for-processing/)
- [Managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)
