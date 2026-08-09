---
title: "Parallel Processing Strategies for Alignment"
description: "Partition on ground area rather than image count, size the worker pool from available memory, and return paths rather than arrays across the process boundary."
slug: parallel-processing-strategies-for-alignment
type: topic
breadcrumb: "Parallel Alignment"
datePublished: 2026-05-31
dateModified: 2026-08-09
---

# Parallel Processing Strategies for Alignment

Large-scale UAV photogrammetry routinely exceeds the computational boundaries of single-threaded pipelines. When a survey block holds thousands of high-resolution nadir and oblique frames, the initial alignment stage — feature extraction, pairwise matching, and bundle adjustment — becomes the dominant wall-clock bottleneck while a single core sits pinned at 100% and the rest of the workstation idles. This page shows how to convert that sequential choke point into a distributed, stage-specific workflow that saturates every physical core while holding each worker inside a hard memory ceiling. It is the parallelisation layer that the broader [automated image alignment and feature matching workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/) depend on once a block grows past what one process can hold in RAM.

**Audience prerequisites:** Python 3.10+ (the type-hint and `concurrent.futures` behaviour assumed below is 3.10-era), comfort with `numpy` dtypes and sparse matrices, and a multi-core workstation. The patterns target machines with 6–16 physical cores and 32–128 GB RAM; everything scales down to a laptop if you cap workers and chunk size. Your imagery should already be organised one flight strip per directory — set up the [batch processing directory structure](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) first, because the partitioner below assumes that layout.

## Prerequisites

| Library | Version | Install command | Role in this workflow |
|---|---|---|---|
| `opencv-contrib-python` | ≥ 4.8 | `pip install opencv-contrib-python` | SIFT/AKAZE detectors run inside each worker |
| `numpy` | ≥ 1.24 | `pip install numpy` | Keypoint/descriptor arrays, block assembly |
| `scipy` | ≥ 1.11 | `pip install scipy` | Sparse normal equations and `spsolve` for sub-block bundle adjustment |
| `pyproj` | ≥ 3.6 | `pip install pyproj` | CRS parsing and equality checks before partitioning |
| `rasterio` | ≥ 1.3 | `pip install rasterio` | GeoTIFF I/O, embedded CRS/affine transform |
| `psutil` | ≥ 5.9 | `pip install psutil` | Per-worker RSS sampling and core counts for scheduling |

Pin these in a `requirements.txt` and install into a fresh virtual environment. Do not install `opencv-python` and `opencv-contrib-python` together — the duplicate `cv2` namespaces shadow each other and SIFT silently disappears inside the worker, surfacing only as empty descriptor arrays at runtime.

## Conceptual Architecture

Parallelism here is *stage-local*, not one giant pool. Each alignment stage has a different memory profile and a different unit of work, so each gets its own executor with its own worker cap. Spatial partitioning runs first on the main process and is cheap; feature extraction is embarrassingly parallel at the frame (or tile) level; bundle adjustment is the hard case, because the global problem is coupled and must be split into overlapping sub-blocks that are solved locally and merged. Between stages, intermediate artifacts are persisted to disk so a block never has to sit fully in RAM, and the coordinate reference system (CRS) and affine transform travel alongside the data so geometry is never inferred twice.

<svg viewBox="0 0 690 405" role="img" aria-label="Stage-local parallel alignment pipeline. A survey block of N frames enters stage 1, spatial partition plus CRS validation on the main process. It fans out to a pool of feature-extraction workers capped at cores minus one with an RSS ceiling of two gigabytes each, whose descriptors are persisted to an out-of-core store. From that store an overlap graph builds sub-blocks, which fan out to bundle-adjustment sub-block solvers in a pool smaller than the extraction pool because each transiently spikes memory factorising A-transpose-A. A Schur merge reconciles the shared cameras, and the validated sparse cloud is handed to dense matching." xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:690px;display:block;margin:1.5rem auto;">
  <title>Stage-local parallel processing pipeline for image alignment</title>
  <desc>The block flows left to right across the top row then back right to left across the bottom row. Top row: a survey block of N frames feeds stage 1 spatial partition and CRS validation on the main process, which fans out to a stacked pool of feature-extraction workers (cap of cores minus one, RSS at most 2 GB per worker) writing descriptors to an out-of-core store. The store drops down to the bottom row, where an overlap graph builds sub-blocks that fan out to a stacked pool of bundle-adjustment sub-block solvers, capped lower than the extraction pool because each transiently spikes memory while factorising the square normal matrix A-transpose-A. A Schur merge reconciles shared cameras and emits a validated sparse cloud that is handed off to dense matching.</desc>
  <rect class="svg-canvas" x="0" y="0" width="690" height="405" fill="var(--surface)"/>
  <defs>
    <marker id="ppflow" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <text x="345" y="22" text-anchor="middle" font-family="sans-serif" font-size="10" fill="currentColor" fill-opacity="0.85">Stage-local pools &#8212; each fan-out has its own worker cap and memory ceiling</text>
  <g font-family="sans-serif" font-size="11" fill="currentColor">
    <!-- top row: survey block -> partition/CRS -> extraction workers -> persist -->
    <rect x="16" y="80" width="120" height="52" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="76" y="101" text-anchor="middle">Survey block</text>
    <text x="76" y="116" text-anchor="middle" fill-opacity="0.85">N frames</text>
    <rect x="160" y="72" width="152" height="70" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="236" y="95" text-anchor="middle">1. Spatial partition</text>
    <text x="236" y="110" text-anchor="middle">+ CRS validate</text>
    <text x="236" y="125" text-anchor="middle" fill-opacity="0.85">(main process)</text>
    <!-- extraction worker stack -->
    <rect x="362" y="72" width="140" height="58" rx="6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.5"/>
    <rect x="355" y="79" width="140" height="58" rx="6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.7"/>
    <rect x="348" y="86" width="140" height="58" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="418" y="110" text-anchor="middle">2. Feature extract</text>
    <text x="418" y="125" text-anchor="middle" fill-opacity="0.85">SIFT per tile</text>
    <rect x="528" y="82" width="130" height="52" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="593" y="103" text-anchor="middle">Persist desc.</text>
    <text x="593" y="118" text-anchor="middle" fill-opacity="0.85">out-of-core</text>
    <!-- bottom row: overlap graph -> BA solvers -> merge -> sparse cloud -->
    <rect x="520" y="300" width="140" height="66" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="590" y="329" text-anchor="middle">Overlap graph</text>
    <text x="590" y="344" text-anchor="middle" fill-opacity="0.85">&#8594; sub-blocks</text>
    <!-- BA solver stack -->
    <rect x="362" y="286" width="140" height="66" rx="6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.5"/>
    <rect x="355" y="293" width="140" height="66" rx="6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.7"/>
    <rect x="348" y="300" width="140" height="66" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="418" y="329" text-anchor="middle">3. BA sub-block</text>
    <text x="418" y="344" text-anchor="middle" fill-opacity="0.85">solvers (parallel)</text>
    <rect x="176" y="303" width="140" height="60" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="246" y="329" text-anchor="middle">Schur /</text>
    <text x="246" y="344" text-anchor="middle">merge cameras</text>
    <rect x="16" y="300" width="140" height="66" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="86" y="329" text-anchor="middle">Validated cloud</text>
    <text x="86" y="344" text-anchor="middle" fill-opacity="0.85">&#8594; dense match</text>
  </g>
  <!-- flow arrows -->
  <g stroke="currentColor" stroke-width="1.5" fill="none">
    <line x1="136" y1="106" x2="158" y2="106" marker-end="url(#ppflow)"/>
    <line x1="312" y1="107" x2="346" y2="110" marker-end="url(#ppflow)"/>
    <line x1="490" y1="115" x2="526" y2="108" marker-end="url(#ppflow)"/>
    <line x1="591" y1="134" x2="591" y2="298" marker-end="url(#ppflow)"/>
    <line x1="518" y1="333" x2="504" y2="333" marker-end="url(#ppflow)"/>
    <line x1="346" y1="333" x2="318" y2="333" marker-end="url(#ppflow)"/>
    <line x1="174" y1="333" x2="158" y2="333" marker-end="url(#ppflow)"/>
  </g>
  <!-- fan-out captions / caps -->
  <g font-family="sans-serif" font-size="9.5" fill="currentColor" fill-opacity="0.85">
    <text x="329" y="98" text-anchor="middle">fan-out</text>
    <text x="418" y="60" text-anchor="middle">workers = cores &#8722; 1 &#183; RSS &#8804; 2 GB each</text>
    <text x="601" y="218" text-anchor="start">out-of-core store</text>
    <text x="418" y="278" text-anchor="middle">pool &lt; extraction pool &#183; A&#7488;A memory spikes</text>
  </g>
</svg>

The single most common parallelisation failure is not a crash but silent geometric corruption: a worker processes a strip whose projection was never reconciled with the rest of the block, and the warped tie-points only collapse much later during global optimisation. CRS enforcement therefore happens *before* any work fans out, mirroring the discipline in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

## 1. Spatial Partitioning and CRS Validation

Before spawning workers, normalise every frame to one projected CRS (UTM or state plane — never raw `EPSG:4326` for metric work) and chunk the block with respect to flight-line overlap, terrain relief, and camera baseline. Partitioning that ignores overlap produces seams where sub-blocks share too few tie-points to merge. The amount of forward/side overlap a partition must preserve comes straight from the [flight overlap calculation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) used at capture planning time.

```python
import logging
import pyproj
import rasterio

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

TARGET_CRS = "EPSG:32610"  # UTM Zone 10N — set per project, never leave as 4326

def validate_and_group(image_paths: list[str], target_crs: str = TARGET_CRS) -> list[str]:
    """Return only frames whose embedded CRS matches the project CRS.
    Frames that fail are logged and dropped, never silently reprojected here."""
    target = pyproj.CRS.from_string(target_crs)
    accepted = []
    for path in image_paths:
        try:
            with rasterio.open(path) as src:
                src_crs = src.crs
            if src_crs is None:
                logging.warning("Skipping %s: no embedded CRS", path)
                continue
            source = pyproj.CRS.from_user_input(src_crs.to_string())
            if source.equals(target) or source.to_epsg() == target.to_epsg():
                accepted.append(path)
            else:
                logging.warning("Skipping %s: CRS %s != %s", path, source.to_epsg(), target_crs)
        except Exception as exc:  # unreadable raster must not kill the run
            logging.error("CRS check failed for %s: %s", path, exc)
    return accepted

def partition_block(image_paths: list[str], group_size: int = 60, stride: int = 50) -> list[list[str]]:
    """Split an ordered block into overlapping sub-blocks. The (group_size - stride)
    frame overlap is what later lets the bundle-adjustment merge step tie blocks together."""
    if stride >= group_size:
        raise ValueError("stride must be < group_size or sub-blocks will not overlap")
    blocks = []
    for start in range(0, len(image_paths), stride):
        chunk = image_paths[start:start + group_size]
        if chunk:
            blocks.append(chunk)
        if start + group_size >= len(image_paths):
            break
    return blocks
```

## 2. Parallel Feature Extraction and Descriptor Matching

Keypoint extraction scales almost linearly across workers, but naive parallelisation triggers out-of-memory (OOM) failures because each worker holds a full chunk of `float32` SIFT descriptors. The fix is tile-based processing with a hard per-worker RSS guard and immediate out-of-core persistence. Detector selection and threshold calibration for aerial textures belong upstream in [feature detection algorithms for drone imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/); here the concern is purely how to fan that work out safely.

The orchestration script below validates CRS, spawns one worker per physical core minus one, maps every submitted future back to its source frame, and aborts an individual tile — not the whole batch — when a worker breaches its memory ceiling.

```python
import os
import logging
import psutil
import cv2
import numpy as np
from concurrent.futures import ProcessPoolExecutor, as_completed
from typing import Tuple, Dict

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

# Configuration constants
MAX_WORKER_RAM_MB = 2048
IMAGE_CHUNK_SIZE = (1024, 1024)

def check_memory_limit() -> bool:
    """True while this worker stays inside its RSS budget."""
    rss_mb = psutil.Process(os.getpid()).memory_info().rss / (1024 ** 2)
    return rss_mb < MAX_WORKER_RAM_MB

def extract_chunk_features(image_path: str, tile: Tuple[int, int, int, int]):
    """Extract SIFT keypoints from a single image tile, bounded by the RSS guard."""
    if not check_memory_limit():
        raise MemoryError("Worker exceeded RAM threshold; aborting tile.")

    x, y, w, h = tile
    img = cv2.imread(image_path, cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise FileNotFoundError(f"Failed to load {image_path}")

    patch = img[y:y + h, x:x + w]
    sift = cv2.SIFT_create(contrastThreshold=0.04, edgeThreshold=10)
    kp, desc = sift.detectAndCompute(patch, None)
    # Offset keypoints back into full-frame coordinates so tiles reassemble cleanly.
    pts = np.array([(p.pt[0] + x, p.pt[1] + y) for p in kp], dtype=np.float32)
    return pts, desc

def parallel_feature_pipeline(image_list: list[str]) -> Dict[str, Tuple]:
    """Orchestrate memory-bounded parallel extraction over a validated frame list."""
    results: Dict[str, Tuple] = {}
    workers = max(1, (psutil.cpu_count(logical=False) or 1) - 1)
    with ProcessPoolExecutor(max_workers=workers) as executor:
        # Future objects do not expose their submit args, so map each back to its frame.
        future_to_img = {}
        for img in image_list:
            tiles = [(0, 0, IMAGE_CHUNK_SIZE[0], IMAGE_CHUNK_SIZE[1])]
            for tile in tiles:
                future_to_img[executor.submit(extract_chunk_features, img, tile)] = img

        for future in as_completed(future_to_img):
            img = future_to_img[future]
            try:
                pts, desc = future.result()
                results[img] = (pts, desc)
            except Exception as exc:  # one bad tile must not abort the block
                logging.error("Feature extraction failed for %s: %s", img, exc)
    return results
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="spd-t spd-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="spd-t">Measured speed-up against worker count, and where memory ends it</title>
  <desc id="spd-d">A chart of observed speed-up against the number of parallel workers, from one to sixteen. An ideal linear reference line rises at forty-five degrees. The measured curve tracks it closely to about four workers, bends away between four and eight as shared input-output and the serial merge stage begin to dominate, and then falls sharply after ten workers where total resident memory exceeds the host and the machine begins to swap. A shaded region marks the swapping zone, and a marker notes the practical optimum at eight workers.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M600,54 H800 V290 H600 Z" fill="var(--accent-red)" opacity="0.12"/>
  <text x="700" y="46" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">swapping — throughput collapses</text>
  <line x1="90" y1="54" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="312" text-anchor="middle">1</text>
    <text x="240" y="312" text-anchor="middle">4</text>
    <text x="440" y="312" text-anchor="middle">8</text>
    <text x="620" y="312" text-anchor="middle">12</text>
    <text x="790" y="312" text-anchor="middle">16</text>
    <text x="82" y="294" text-anchor="end">1×</text>
    <text x="82" y="228" text-anchor="end">4×</text>
    <text x="82" y="162" text-anchor="end">8×</text>
    <text x="82" y="96" text-anchor="end">12×</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">parallel workers</text>
  <text x="38" y="176" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 38 176)">speed-up</text>
  <line x1="90" y1="290" x2="790" y2="60" stroke="var(--border-strong)" stroke-width="1.5" stroke-dasharray="5 5"/>
  <text x="640" y="106" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--muted)">ideal linear</text>
  <polyline points="90,290 165,257 240,225 340,196 440,178 520,180 620,206 700,244 790,268" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <circle cx="440" cy="178" r="6" fill="var(--accent-green)"/>
  <text x="430" y="160" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-green)">practical optimum ≈ 8</text>
  <text x="200" y="266" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">measured</text>
  <text x="445" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The bend at four is the serial merge; the collapse after ten is memory, and no scheduler tuning recovers it.</text>
</svg>

*Figure 2 — Worker count has an optimum, not a maximum. The first bend is Amdahl's serial fraction; the cliff is the host running out of memory, which is why the dispatcher sizes the pool from available RAM rather than from core count.*

## 3. Distributed Bundle Adjustment and Pose Optimization

Once tie-points exist, the pipeline resolves camera poses and 3D coordinates through bundle adjustment. Solving the full normal equations monolithically is prohibitive for large surveys — the parameter vector grows with every camera and point. The production approach partitions the camera network into the overlapping sub-blocks produced in step 1, solves each local least-squares problem in parallel, and merges the results through the shared cameras. The mathematical foundations and convergence diagnostics live in [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/); the script below is the parallel-execution wrapper around them.

The critical numerical detail is damping the *square* normal matrix (AᵀA), not the rectangular Jacobian A, so a rank-deficient sub-block degrades gracefully instead of crashing `spsolve` with a singular-matrix error.

```python
import logging
import numpy as np
from scipy.sparse import lil_matrix, csr_matrix, eye
from scipy.sparse.linalg import spsolve
from typing import List, Dict, Tuple

def build_subblock_normal_equations(observations: List[Dict],
                                    camera_params: np.ndarray) -> Tuple[csr_matrix, np.ndarray]:
    """Construct sparse normal equations for one camera sub-block."""
    n_obs = len(observations)
    n_params = len(camera_params)
    A = lil_matrix((n_obs, n_params))
    b = np.zeros(n_obs)

    for i, obs in enumerate(observations):
        try:
            # Simplified single-entry Jacobian row for illustration; the real row
            # is the partial derivative of the reprojection residual w.r.t. each param.
            A[i, obs["param_idx"]] = obs["derivative"]
            b[i] = obs["residual"]
        except KeyError as exc:
            raise ValueError(f"Missing observation field: {exc}")

    return A.tocsr(), b

def solve_subblock_parallel(A_blocks: List[csr_matrix],
                            b_blocks: List[np.ndarray]) -> np.ndarray:
    """Solve each sub-block's damped normal equations, isolating failures per block."""
    deltas = []
    for A, b in zip(A_blocks, b_blocks):
        try:
            # Levenberg-Marquardt style damping on the SQUARE matrix (AᵀA), so a
            # rank-deficient block is regularised instead of crashing spsolve.
            normal = (A.T @ A) + 1e-6 * eye(A.shape[1], format="csr")
            delta = spsolve(normal, A.T @ b)
            deltas.append(delta)
        except Exception as exc:
            logging.error("Sub-block solver failed: %s", exc)
            # Fallback must match the parameter count (A.shape[1]), not the obs count.
            deltas.append(np.zeros(A.shape[1]))
    return np.hstack(deltas)
```

In a real run, `solve_subblock_parallel` is itself dispatched across a `ProcessPoolExecutor`, and the per-block deltas are reconciled on the shared cameras (a Schur-complement reduction or incremental merge) before the global update is applied. Cap the bundle-adjustment pool *lower* than the feature pool: each sparse factorisation transiently allocates far more than a descriptor chunk.

<svg viewBox="0 0 840 400" role="img" aria-labelledby="part-t part-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="part-t">Partitioning by flight strip versus partitioning by ground tile</title>
  <desc id="part-d">Two plans for dividing the same serpentine survey among four workers. On the left, partitioning by flight strip gives each worker a contiguous run of the flight, which balances image counts perfectly but cuts the dense side-overlap ties between neighbouring strips, so cross-strip matches must be redone at merge time. On the right, partitioning by ground tile gives each worker a square of ground with a shared buffer; image counts per worker are uneven, but every strong tie lies inside a worker or inside a buffer, so the merge has real correspondences to work with.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="400" fill="var(--surface)"/>
  <text x="205" y="38" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-gold)">By flight strip</text>
  <text x="205" y="58" text-anchor="middle" font-size="11.5" fill="var(--muted)">even image counts, cut ties</text>
  <g fill="none" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M60,90 H350" stroke="var(--primary)"/>
    <path d="M60,140 H350" stroke="var(--accent-green)"/>
    <path d="M60,190 H350" stroke="var(--accent-violet)"/>
    <path d="M60,240 H350" stroke="var(--accent-gold)"/>
  </g>
  <g stroke="var(--accent-red)" stroke-width="1.6" stroke-dasharray="5 4">
    <line x1="56" y1="115" x2="354" y2="115"/>
    <line x1="56" y1="165" x2="354" y2="165"/>
    <line x1="56" y1="215" x2="354" y2="215"/>
  </g>
  <text x="205" y="286" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">every strip-to-strip tie is severed</text>
  <text x="205" y="308" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">merge must re-match across each seam</text>
  <text x="620" y="38" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-green)">By ground tile</text>
  <text x="620" y="58" text-anchor="middle" font-size="11.5" fill="var(--muted)">uneven counts, ties preserved</text>
  <g fill="var(--accent-green)" opacity="0.16">
    <path d="M596,80 H644 V260 H596 Z"/>
    <path d="M470,152 H770 V188 H470 Z"/>
  </g>
  <g fill="none" stroke="var(--primary)" stroke-width="1.6">
    <path d="M470,80 H644 V188 H470 Z"/>
    <path d="M596,80 H770 V188 H596 Z"/>
    <path d="M470,152 H644 V260 H470 Z"/>
    <path d="M596,152 H770 V260 H596 Z"/>
  </g>
  <path d="M478,92 H762 V122 H478 V152 H762 V182 H478 V212 H762 V242 H478" fill="none" stroke="var(--text-soft)" stroke-width="1.6" opacity="0.7"/>
  <g fill="var(--accent-green)">
    <circle cx="620" cy="122" r="3.6"/>
    <circle cx="620" cy="170" r="3.6"/>
    <circle cx="620" cy="212" r="3.6"/>
    <circle cx="540" cy="170" r="3.6"/>
    <circle cx="700" cy="170" r="3.6"/>
  </g>
  <text x="620" y="286" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">shared buffers keep the cross-ties</text>
  <text x="620" y="308" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">merge aligns on real correspondences</text>
  <text x="420" y="356" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Balance the partition on ground area, then accept the uneven image counts.</text>
  <text x="420" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A perfectly balanced worker queue that destroys the tie graph is slower overall, because the merge pays it back.</text>
</svg>

*Figure 3 — The tempting partition is the one that balances the queue. The correct one is the one that respects the match graph, because work the merge has to redo is not work that was parallelised.*

## 4. Resource Orchestration and Pipeline Handoff

Production pipelines must throttle dynamically rather than assume a fixed core budget. Sample resident set size (RSS) and swap utilisation, and degrade worker counts when usage approaches roughly 85% of physical RAM — swapping a descriptor block to disk is catastrophically slower than processing one fewer block in parallel.

```python
import psutil
import logging

def recommend_workers(per_worker_mb: int, headroom_frac: float = 0.85) -> int:
    """Cap workers by BOTH physical cores and available RAM, whichever is tighter."""
    cores = max(1, (psutil.cpu_count(logical=False) or 1) - 1)
    avail_mb = psutil.virtual_memory().available / (1024 ** 2)
    ram_cap = max(1, int((avail_mb * headroom_frac) // per_worker_mb))
    workers = min(cores, ram_cap)
    if ram_cap < cores:
        logging.info("RAM-bound: capping at %d workers (cores=%d)", workers, cores)
    return workers
```

Once alignment converges, validate the sparse cloud — reprojection error, tie-point distribution, camera calibration stability — before handing off to dense reconstruction. This boundary is where memory pressure cascades worst: an undersized handoff floods dense matching with redundant points and reproduces the OOM you just escaped. The downstream techniques that keep that transition inside budget are in [reducing RAM usage during dense matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/reducing-ram-usage-during-dense-matching/), and broader out-of-core strategies in [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/).

## Where the Parallel Speed-Up Actually Leaks

Two costs are absent from the mental model that predicts linear scaling, and on a photogrammetry block both are large.

The first is **input-output contention**. Feature extraction is compute-bound only once the frame is in memory; getting it there is a 20–40 MB read per image, and eight workers reading concurrently from one spinning disk or one network mount are not eight times faster at reading — they are frequently slower than one, because the access pattern turns sequential reads into a seek storm. On NVMe this barely registers; on an NFS-mounted archive it can dominate everything else. Staging a worker's images to local scratch before the pool starts is unglamorous and routinely the largest single win available.

The second is **memory-driven descheduling**. A pool sized by core count assumes every worker's footprint is small, but a dense-matching worker holding a cost volume is not small. Once the sum of the footprints crosses available RAM the kernel begins reclaiming pages, and throughput does not degrade gracefully — it collapses, because the pages being reclaimed are the ones about to be touched again. This is the cliff in the measured curve above, and no amount of scheduler tuning recovers it: the fix is a smaller pool.

A third, subtler leak is worth naming because it looks like a bug rather than a cost. Python's `ProcessPoolExecutor` pickles arguments and results across the process boundary. Returning a large NumPy array from a worker copies it twice — once to serialize, once to reconstruct — and for descriptor matrices that is both slow and a memory spike proportional to the pool size. Workers should return *paths*, not payloads: write the result to the out-of-core store and hand back the filename.

```python
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import psutil


def sized_pool(per_worker_mb: float, reserve_mb: float = 2048.0,
               hard_cap: int | None = None) -> int:
    """Workers that fit in RAM, never more than the cores can use."""
    free_mb = psutil.virtual_memory().available / (1024 ** 2)
    by_memory = max(1, int((free_mb - reserve_mb) // per_worker_mb))
    by_cpu = psutil.cpu_count(logical=False) or 1
    n = min(by_memory, by_cpu)
    return min(n, hard_cap) if hard_cap else n


def run_extraction(images: list[Path], out_dir: Path, per_worker_mb: float) -> list[Path]:
    """Fan out extraction; workers return output paths, never arrays."""
    written: list[Path] = []
    with ProcessPoolExecutor(max_workers=sized_pool(per_worker_mb)) as pool:
        futures = {pool.submit(extract_to_store, img, out_dir): img for img in images}
        for fut in as_completed(futures):
            written.append(fut.result())          # a Path, a few dozen bytes
    return written
```

`per_worker_mb` should be measured once on a representative frame rather than guessed, and re-measured when the detector or the image size changes — it is the number the whole pool size hangs on. The same admission-control principle applied at a finer grain, per dense-matching task rather than per pool, is developed in [reducing RAM usage during dense matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/reducing-ram-usage-during-dense-matching/).

## Parameter Deep-Dive

| Parameter | Stage | Type | Default | Valid range | Effect on quality vs. performance |
|---|---|---|---|---|---|
| `group_size` | partition | int | 60 | 20–150 | Frames per sub-block. Larger blocks tie together more cameras (stronger geometry) but cost more memory and longer per-block solves |
| `stride` | partition | int | 50 | < `group_size` | Step between sub-blocks; `group_size - stride` is the shared-frame overlap that lets blocks merge. Too small wastes compute, too large starves the merge of common cameras |
| `MAX_WORKER_RAM_MB` | extraction | int | 2048 | 1024–8192 | Hard per-worker RSS ceiling. Lower to fit more workers; raise for full-resolution SIFT on large tiles |
| `IMAGE_CHUNK_SIZE` | extraction | tuple | (1024, 1024) | 512²–4096² | Tile dimensions. Smaller tiles bound memory but add tile-seam overhead and more keypoint offset bookkeeping |
| `max_workers` (extraction) | extraction | int | cores − 1 | 1–cpu_count | Parallel extractors; each holds a descriptor chunk, so cap by RAM, not just cores |
| `contrastThreshold` | extraction | float | 0.04 | 0.02–0.08 | SIFT response floor; lower keeps low-contrast keypoints (denser, noisier on bland fields) |
| damping `1e-6` | bundle adj. | float | 1e-6 | 1e-9–1e-3 | AᵀA regularisation. Higher stabilises rank-deficient blocks but slows convergence; lower is sharper but risks singular solves |
| `headroom_frac` | orchestration | float | 0.85 | 0.6–0.9 | Fraction of available RAM the scheduler will commit before throttling workers |

## Verification and Output Inspection

Never pass a partition or a sub-block solution downstream without asserting it is well-formed. Check that partitions actually overlap, that extraction produced descriptors for the frames it accepted, and that bundle-adjustment deltas are finite (a `NaN` delta means a sub-block diverged and the merge would silently poison the global solution).

```python
import numpy as np

def verify_partitions(blocks: list[list[str]], group_size: int, stride: int) -> None:
    assert blocks, "Partitioning produced no sub-blocks — empty or unreadable input."
    overlap = group_size - stride
    for a, b in zip(blocks, blocks[1:]):
        shared = set(a) & set(b)
        assert len(shared) >= max(1, overlap // 2), (
            f"Adjacent sub-blocks share only {len(shared)} frames; merge will be weak."
        )

def verify_extraction(results: dict) -> None:
    assert results, "No features extracted — every frame failed or was skipped."
    for img, (pts, desc) in results.items():
        assert desc is not None and len(desc) > 0, f"{img}: zero descriptors"
        assert pts.shape[0] == desc.shape[0], f"{img}: keypoint/descriptor count mismatch"

def verify_deltas(delta: np.ndarray) -> None:
    assert np.isfinite(delta).all(), "Non-finite bundle-adjustment update — a sub-block diverged."
    # A healthy converging step is small; a huge norm signals an under-damped block.
    assert np.linalg.norm(delta) < 1e3, "Update norm implausibly large; raise damping."

# Example usage stitched together:
# blocks = partition_block(accepted, group_size=60, stride=50)
# verify_partitions(blocks, 60, 50)
# feats = parallel_feature_pipeline(accepted)
# verify_extraction(feats)
```

A healthy survey block shows adjacent sub-blocks sharing close to `group_size - stride` frames, a median of a few thousand keypoints per frame, and bundle-adjustment update norms that shrink monotonically across iterations.

## Troubleshooting

**Workers die with `MemoryError` or the OS OOM-killer terminates the process**
Each extraction worker holds a full chunk of `float32` SIFT descriptors, and each bundle-adjustment worker transiently allocates more during factorisation. Lower `MAX_WORKER_RAM_MB`, shrink `IMAGE_CHUNK_SIZE`, and let `recommend_workers` cap the pool by available RAM rather than core count. Confirm headroom before scaling back up.

**`scipy.sparse.linalg.MatrixRankWarning` or a singular-matrix error during bundle adjustment**
The sub-block is rank-deficient — too few observations for its parameter count, common at block edges. Damping AᵀA (the `1e-6 * eye(...)` term) is what prevents the crash; raise it for unstable edge blocks, and make `group_size` large enough that every block has redundant observations.

**Matching produces almost no inliers despite thousands of keypoints**
Usually a CRS or scale mismatch rather than a detection failure. A frame that slipped through with a projection different from the project CRS survives extraction but collapses in optimisation. Run `validate_and_group` before fan-out and confirm GSD consistency across strips.

**Parallel extraction is barely faster than single-threaded**
You are I/O-bound or oversubscribed, not compute-bound. Reading full-resolution rasters from a spinning disk serialises the workers; stage imagery on NVMe or memory-map it. Spawning more workers than physical cores also thrashes the cache — keep `max_workers` at `cores - 1`.

**Sub-block solutions look fine individually but the merged cloud has seams**
The partition overlap is too small for the merge to reconcile shared cameras. Increase `group_size - stride` (lower `stride`) so adjacent blocks share more frames, and re-run `verify_partitions` to confirm the shared-frame count before solving.

**`BrokenProcessPool` with no Python traceback**
A worker was killed by the OS (almost always OOM) or segfaulted inside a native `cv2`/`scipy` call. Reproduce the offending frame in a single process to surface the real error, then apply the memory guard from step 2.

## Related

- [Feature Detection Algorithms for Drone Imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Reducing RAM Usage During Dense Matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/reducing-ram-usage-during-dense-matching/)
- [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)
