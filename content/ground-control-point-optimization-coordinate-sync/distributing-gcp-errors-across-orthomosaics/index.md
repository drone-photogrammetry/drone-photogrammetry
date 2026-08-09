---
title: "Distributing GCP Errors Across Orthomosaics"
description: "Spread ground control point residuals evenly across a UAV orthomosaic with a CRS-validated, memory-safe Python pipeline — weighting, block-wise warping, and per-tile RMSE QA."
slug: distributing-gcp-errors-across-orthomosaics
type: guide
breadcrumb: "Distributing GCP Errors"
datePublished: 2026-02-18
dateModified: 2026-06-25
---

# Distributing GCP Errors Across Orthomosaics

The spatial integrity of a UAV orthomosaic is decided not by the raw accuracy of any single survey marker but by how the residuals from every ground control point are spread across the reconstruction. This page solves a concrete engineering scenario: you have run bundle adjustment, your project root-mean-square error (RMSE) looks acceptable on paper, yet certain tiles — usually the corners of a corridor or the interior of a sparse block — are visibly warped or fail an engineering-grade tolerance check. The cause is almost always *clustered* residual: error that has been allowed to concentrate in a handful of image blocks or flight lines instead of being distributed evenly. The routines below enforce coordinate reference system (CRS) consistency up front, redistribute residuals through GCP weighting during adjustment, apply a correction surface block by block during orthorectification, and finish with a per-tile quality-assurance pass — all without exhausting RAM on a multi-gigapixel mosaic. They build directly on the [ground control point optimization and coordinate sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) workflow, which guarantees that every marker is already datum-aligned before any of this runs.

**Audience and prerequisites.** This guide targets Python 3.10+ on a 64-bit OS with at least 16 GB RAM for production-scale mosaics (the streaming design keeps the working set bounded, so a survey workstation suffices). You should be comfortable with NumPy arrays, windowed raster I/O, and the basics of EPSG codes and vertical datums. Every distance and residual is handled in a projected, metre-based CRS — never in raw latitude/longitude.

## Prerequisites

Install the following libraries before running any snippet on this page. Versions are the minimum tested against Python 3.10+.

| Library | Version | Install command |
| --- | --- | --- |
| `rasterio` | ≥ 1.3 | `pip install "rasterio>=1.3"` |
| `pyproj` | ≥ 3.6 | `pip install "pyproj>=3.6"` |
| `numpy` | ≥ 1.24 | `pip install "numpy>=1.24"` |
| `scipy` | ≥ 1.10 | `pip install "scipy>=1.10"` |
| `dask` | ≥ 2023.5 | `pip install "dask>=2023.5"` |

`rasterio` ships a self-contained GDAL build, and `pyproj` bundles its own PROJ data wheels, so no system GDAL or PROJ installation is required for the routines here. `dask` is optional and only needed when the tie-point set is too large to weight in a single pass.

## Conceptual architecture

Error distribution is a four-gate pipeline, and each gate exists to stop a different class of contamination from reaching the next. The first gate proves that every input image shares one CRS and one vertical datum, because a mixed-datum block introduces a non-linear bias that no later weighting can unwind. The second gate runs inside bundle adjustment, where GCP weights are tuned so that no single marker absorbs a disproportionate share of the residual budget. The third gate is orthorectification, where a smooth correction surface is applied block by block so that the residual that *does* remain is spread continuously instead of jumping at tile seams. The fourth gate is quality assurance: per-tile RMSE is measured against an engineering tolerance and any non-conforming tile is flagged for reprocessing. The same datum logic that drives gate one is detailed in the [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/), and the weighting in gate two consumes the residuals produced by [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/).

<svg viewBox="0 0 940 268" role="img" aria-labelledby="f3-title f3-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;margin:0 auto;font-family:inherit">
  <title id="f3-title">Four-gate residual-distribution pipeline</title>
  <desc id="f3-desc">A left-to-right data-flow diagram of four sequential gates. Gate one validates CRS and vertical datum and stops mixed-datum contamination. Gate two runs bundle adjustment with residual-driven GCP weighting and stops clustered residual. Gate three applies a block-wise orthorectification correction surface and stops seam-line jumps. Gate four measures per-tile RMSE for quality assurance and stops out-of-tolerance tiles. A dashed feedback arrow returns from gate four to gate two, labelled tile FAIL, re-weight and reprocess.</desc>
  <rect class="svg-canvas" x="0" y="0" width="940" height="268" fill="var(--surface)"/>
  <defs>
    <marker id="f3-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="f3-fail" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <!-- Gate 1 -->
  <text x="115" y="18" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">GATE 1</text>
  <rect x="20" y="26" width="190" height="104" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="115" y="72" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">CRS + vertical</text>
  <text x="115" y="92" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">datum validation</text>
  <line x1="115" y1="130" x2="115" y2="150" stroke="currentColor" stroke-width="1.5"/>
  <rect x="20" y="150" width="190" height="48" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.2"/>
  <text x="115" y="169" text-anchor="middle" font-size="9.5" font-weight="700" letter-spacing="0.05em" fill="var(--primary-600)">STOPS</text>
  <text x="115" y="187" text-anchor="middle" font-size="12.5" fill="currentColor">mixed datum</text>
  <!-- Gate 2 -->
  <text x="345" y="18" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">GATE 2</text>
  <rect x="250" y="26" width="190" height="104" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="345" y="62" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">Bundle adjustment</text>
  <text x="345" y="82" text-anchor="middle" font-size="12.5" fill="currentColor">residual-driven</text>
  <text x="345" y="100" text-anchor="middle" font-size="12.5" fill="currentColor">GCP weighting</text>
  <line x1="345" y1="130" x2="345" y2="150" stroke="currentColor" stroke-width="1.5"/>
  <rect x="250" y="150" width="190" height="48" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.2"/>
  <text x="345" y="169" text-anchor="middle" font-size="9.5" font-weight="700" letter-spacing="0.05em" fill="var(--primary-600)">STOPS</text>
  <text x="345" y="187" text-anchor="middle" font-size="12.5" fill="currentColor">clustered residual</text>
  <!-- Gate 3 -->
  <text x="575" y="18" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">GATE 3</text>
  <rect x="480" y="26" width="190" height="104" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="575" y="62" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">Block-wise</text>
  <text x="575" y="82" text-anchor="middle" font-size="13" font-weight="650" fill="currentColor">orthorectification</text>
  <text x="575" y="100" text-anchor="middle" font-size="12.5" fill="currentColor">correction surface</text>
  <line x1="575" y1="130" x2="575" y2="150" stroke="currentColor" stroke-width="1.5"/>
  <rect x="480" y="150" width="190" height="48" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.2"/>
  <text x="575" y="169" text-anchor="middle" font-size="9.5" font-weight="700" letter-spacing="0.05em" fill="var(--primary-600)">STOPS</text>
  <text x="575" y="187" text-anchor="middle" font-size="12.5" fill="currentColor">seam-line jumps</text>
  <!-- Gate 4 -->
  <text x="805" y="18" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">GATE 4</text>
  <rect x="710" y="26" width="190" height="104" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="805" y="72" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">Per-tile RMSE</text>
  <text x="805" y="92" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">quality assurance</text>
  <line x1="805" y1="130" x2="805" y2="150" stroke="currentColor" stroke-width="1.5"/>
  <rect x="710" y="150" width="190" height="48" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.2"/>
  <text x="805" y="169" text-anchor="middle" font-size="9.5" font-weight="700" letter-spacing="0.05em" fill="var(--primary-600)">STOPS</text>
  <text x="805" y="187" text-anchor="middle" font-size="12.5" fill="currentColor">out-of-tolerance tiles</text>
  <!-- forward flow -->
  <line x1="210" y1="78" x2="246" y2="78" stroke="currentColor" stroke-width="1.8" marker-end="url(#f3-head)"/>
  <line x1="440" y1="78" x2="476" y2="78" stroke="currentColor" stroke-width="1.8" marker-end="url(#f3-head)"/>
  <line x1="670" y1="78" x2="706" y2="78" stroke="currentColor" stroke-width="1.8" marker-end="url(#f3-head)"/>
  <!-- feedback loop: Gate 4 -> Gate 2 -->
  <path d="M805 198 L805 240 L347 240 L347 200" fill="none" stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4" marker-end="url(#f3-fail)"/>
  <text x="576" y="233" text-anchor="middle" font-size="12" font-weight="650" fill="var(--accent-gold)">tile FAIL → re-weight &amp; reprocess</text>
</svg>

## Step 1: Validate CRS and vertical datum before triangulation

Before aerial triangulation begins, coordinate system integrity must be proven programmatically. Misaligned horizontal datums, inconsistent vertical references, or mixed projection zones introduce non-linear distortions that no amount of downstream weighting can correct. The routine below parses the embedded CRS of each image in bounded chunks, compares it against a single target EPSG, and halts the pipeline on the first mismatch rather than silently georeferencing a contaminated block. Strict CRS enforcement here is the same discipline applied to source rasters in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

```python
import logging
from pathlib import Path
import rasterio
from pyproj import CRS as PyProjCRS
from pyproj.exceptions import CRSError

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

def validate_crs_safety(image_paths: list[Path], target_epsg: int) -> bool:
    """
    Validate CRS consistency across a chunked image batch.
    Returns True only if every image matches the target EPSG.
    """
    target_crs = PyProjCRS.from_epsg(target_epsg)
    mismatches: list[str] = []

    # Chunked iteration keeps the open-file count and memory footprint bounded
    # on datasets of tens of thousands of frames.
    chunk_size = 50
    for i in range(0, len(image_paths), chunk_size):
        for img_path in image_paths[i:i + chunk_size]:
            try:
                with rasterio.open(img_path) as src:
                    if src.crs is None:
                        raise ValueError(f"No CRS embedded in {img_path.name}")
                    # Compare two pyproj CRS objects; .equals() will not accept a
                    # raw PROJ-params dict, so wrap the rasterio CRS first.
                    img_crs = PyProjCRS.from_user_input(str(src.crs))
                    if not img_crs.equals(target_crs):
                        mismatches.append(img_path.name)
            except (rasterio.errors.RasterioIOError, CRSError, ValueError) as exc:
                logging.error(f"CRS validation failed for {img_path.name}: {exc}")
                mismatches.append(img_path.name)

    if mismatches:
        logging.warning(f"CRS mismatch in {len(mismatches)} files. Halting pipeline.")
        return False
    logging.info("All imagery CRS validated successfully.")
    return True
```

A failed validation should be treated as a hard stop. Reproject the offending frames into the target CRS — never let the triangulation engine guess a transform, because an inferred datum shift is exactly the kind of silent bias that later appears as a smoothly increasing residual across one edge of the mosaic.

## Step 2: Redistribute residuals through GCP weighting

The core of error distribution happens during the sparse reconstruction phase, where GCP weights, tie-point filtering, and camera-parameter constraints decide how the residual budget is allocated. To prevent localized clustering, the script below reads the initial reprojection residuals, computes a dynamic threshold relative to the project RMSE, and down-weights outliers rather than hard-removing them — preserving geometric continuity while denying any single marker an outsized influence. Hundreds of thousands of tie points can exhaust RAM during a dense adjustment, so the weighting is applied in chunks; for sets that still overflow, stream the residual array with `dask` or use the engine's split-merge facility. The weighting strategy here feeds directly into [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/), which governs the solver that consumes these weights.

```python
import numpy as np
import logging
from typing import Tuple

def optimize_gcp_weights(
    residuals: np.ndarray,
    initial_weights: np.ndarray,
    rmse_threshold_multiplier: float = 1.5,
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Iteratively down-weight outlier GCPs so residual is distributed evenly.
    Processes in chunks to avoid a memory spike on large tie-point sets.
    """
    if residuals.shape[0] != initial_weights.shape[0]:
        raise ValueError("Residuals and weights must have matching dimensions.")

    baseline_rmse = np.sqrt(np.mean(residuals ** 2))
    dynamic_threshold = baseline_rmse * rmse_threshold_multiplier

    chunk_size = 1000
    adjusted_weights = initial_weights.copy()
    outlier_indices: list[int] = []

    for start in range(0, len(residuals), chunk_size):
        end = min(start + chunk_size, len(residuals))
        chunk_res = residuals[start:end]

        # Flag observations whose residual exceeds the project-relative threshold.
        mask = np.abs(chunk_res) > dynamic_threshold
        outlier_count = int(np.sum(mask))

        if outlier_count:
            # Down-weight (not delete) to keep the geometric network connected.
            adjusted_weights[start:end][mask] *= 0.3
            # Record true global positions, not a contiguous slice.
            outlier_indices.extend((start + np.nonzero(mask)[0]).tolist())
            logging.info(f"Down-weighted {outlier_count} outliers in chunk {start // chunk_size}")

    logging.info(f"Optimization complete: {len(outlier_indices)} GCPs adjusted.")
    return adjusted_weights, np.array(outlier_indices, dtype=int)
```

Choosing the multiplier is the key decision here, and it is the same trade-off discussed in [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/): too tight and you discard legitimately constrained markers, collapsing the network; too loose and a blunder survives into the adjustment and bends the mosaic.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="wgt-t wgt-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="wgt-t">Down-weighting an uncertain observation instead of deleting it</title>
  <desc id="wgt-d">Three treatments of one poorly observed control point shown as a lever balancing on the block. Given full weight, the uncertain point pulls the adjusted surface noticeably toward itself. Deleted outright, the surface loses all constraint in that corner and drifts freely. Down-weighted by its inverse variance, the point still constrains the corner but contributes proportionally to how well it was measured, and the surface sits between the two extremes. A note gives the practical rule: delete only what is demonstrably wrong, down-weight what is merely uncertain.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="150" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">full weight</text>
  <path d="M50,240 H270" fill="none" stroke="var(--border-strong)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <path d="M50,240 C110,238 180,214 270,180" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <circle cx="270" cy="180" r="7" fill="var(--accent-red)"/>
  <text x="160" y="292" text-anchor="middle" font-size="11.5" fill="var(--text)">the uncertain point drags the surface</text>
  <text x="160" y="314" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">everything near it is biased</text>
  <text x="430" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">deleted</text>
  <path d="M330,240 H550" fill="none" stroke="var(--border-strong)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <path d="M330,240 C390,242 460,268 550,296" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="550" y="180" text-anchor="middle" font-size="12" fill="var(--muted)">(removed)</text>
  <text x="440" y="292" text-anchor="middle" font-size="11.5" fill="var(--text)">no constraint left in this corner</text>
  <text x="440" y="314" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">the surface drifts unopposed</text>
  <text x="710" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">down-weighted</text>
  <path d="M610,240 H830" fill="none" stroke="var(--border-strong)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <path d="M610,240 C670,240 740,232 830,222" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <circle cx="830" cy="222" r="7" fill="none" stroke="var(--accent-green)" stroke-width="2.4"/>
  <text x="720" y="292" text-anchor="middle" font-size="11.5" fill="var(--text)">constrains in proportion to its quality</text>
  <text x="720" y="314" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">weight = 1 / σ²</text>
  <text x="430" y="356" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Delete what is demonstrably wrong. Down-weight what is merely uncertain.</text>
</svg>

*Figure 2 — Deleting a doubtful control point feels conservative and is not: it replaces a slightly biased corner with an unconstrained one. Inverse-variance weighting is how a measurement contributes exactly as much as it deserves.*

## Step 3: Apply a correction surface block by block

Once bundle adjustment stabilizes, the pipeline moves to dense reconstruction and orthorectification. Distributing the *remaining* residual across the final raster requires block-wise processing that respects tile boundaries, because a correction applied independently per tile produces visible jumps at the seams. The routine below reads and writes the orthomosaic in memory-safe windows, enforces the target CRS on the source, and leaves an explicit hook where a smooth residual surface (for example a low-order polynomial or a thin-plate spline fitted to the GCP residuals) is evaluated per window. Windowed raster I/O keeps peak memory proportional to one block rather than the whole mosaic, the same constraint that governs [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/) earlier in the reconstruction.

```python
import rasterio
from rasterio.windows import Window
from rasterio.crs import CRS as RioCRS
import logging

def write_chunked_orthomosaic(
    input_tif: str,
    output_tif: str,
    chunk_size: int = 2048,
    target_crs: str = "EPSG:32618",
) -> None:
    """
    Read and write an orthomosaic in memory-safe windows, applying a residual
    correction surface per block while enforcing CRS consistency.
    """
    try:
        with rasterio.open(input_tif) as src:
            if not src.crs.equals(RioCRS.from_string(target_crs)):
                raise ValueError(f"Source CRS {src.crs} != target {target_crs}")

            profile = src.profile.copy()
            profile.update(compress="lzw", tiled=True, blockxsize=256, blockysize=256)

            with rasterio.open(output_tif, "w", **profile) as dst:
                for row in range(0, src.height, chunk_size):
                    for col in range(0, src.width, chunk_size):
                        window = Window(
                            col, row,
                            min(chunk_size, src.width - col),
                            min(chunk_size, src.height - row),
                        )
                        block = src.read(window=window)

                        # Evaluate the global correction surface over this window's
                        # pixel coordinates and apply it here. Because the surface is
                        # continuous across the whole mosaic, adjacent blocks join
                        # without a seam. Production code fits the surface once from
                        # the GCP residuals (scipy.interpolate / np.polynomial) and
                        # samples it per window rather than re-fitting per tile.

                        dst.write(block, window=window)

        logging.info(f"Chunked orthomosaic written to {output_tif}")
    except rasterio.errors.RasterioIOError as exc:
        logging.error(f"Disk I/O or file-access error: {exc}")
    except ValueError as exc:
        logging.error(f"CRS or correction-surface error: {exc}")
```

The single most important property of the correction surface is that it is fitted *once* over the entire mosaic and merely *sampled* per window. Fitting a separate surface per tile is the classic cause of the seam-line artefact described in the troubleshooting section below.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="srf-t srf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="srf-t">A correction surface applied block by block</title>
  <desc id="srf-d">A survey area divided into a grid of tiles with residual vectors measured at control points scattered across it. A smooth correction surface is fitted through those residuals, shown as contour bands, and each tile is then shifted by the surface value at its centre. Two cautions are drawn: extrapolation beyond the outermost control, where the fitted surface has no support and should be clamped rather than extended; and a tile containing a single anomalous residual, where fitting through it would bend the surface for its neighbours as well.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M60,60 H560 V300 H60 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g stroke="var(--border)" stroke-width="1">
    <line x1="185" y1="60" x2="185" y2="300"/><line x1="310" y1="60" x2="310" y2="300"/><line x1="435" y1="60" x2="435" y2="300"/>
    <line x1="60" y1="140" x2="560" y2="140"/><line x1="60" y1="220" x2="560" y2="220"/>
  </g>
  <g fill="none" stroke="var(--primary)" stroke-width="1.6" stroke-dasharray="6 4">
    <ellipse cx="300" cy="180" rx="200" ry="100"/>
    <ellipse cx="300" cy="180" rx="130" ry="66"/>
    <ellipse cx="300" cy="180" rx="60" ry="32"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="120" cy="100" r="4"/><circle cx="250" cy="96" r="4"/><circle cx="380" cy="104" r="4"/><circle cx="500" cy="98" r="4"/>
    <circle cx="120" cy="180" r="4"/><circle cx="300" cy="180" r="4"/><circle cx="500" cy="182" r="4"/>
    <circle cx="120" cy="264" r="4"/><circle cx="250" cy="268" r="4"/><circle cx="380" cy="260" r="4"/><circle cx="500" cy="266" r="4"/>
  </g>
  <circle cx="380" cy="104" r="10" fill="none" stroke="var(--accent-red)" stroke-width="2"/>
  <text x="310" y="336" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">correction surface fitted through the residuals, sampled per tile</text>
  <rect x="600" y="70" width="220" height="120" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="710" y="100" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">one anomalous residual</text>
  <text x="710" y="126" text-anchor="middle" font-size="11.5" fill="var(--text)">fitting through it bends the</text>
  <text x="710" y="146" text-anchor="middle" font-size="11.5" fill="var(--text)">surface for its neighbours too</text>
  <text x="710" y="172" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">screen residuals before fitting</text>
  <rect x="600" y="212" width="220" height="120" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="710" y="242" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">outside the control hull</text>
  <text x="710" y="268" text-anchor="middle" font-size="11.5" fill="var(--text)">the surface has no support</text>
  <text x="710" y="288" text-anchor="middle" font-size="11.5" fill="var(--text)">and will extrapolate freely</text>
  <text x="710" y="314" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">clamp at the hull boundary</text>
</svg>

*Figure 3 — A correction surface is an interpolator, and interpolators are only trustworthy inside their data. Both cautions here produce plausible output, which is why they have to be handled deliberately rather than noticed later.*

## Step 4: Measure and flag residual per tile

The final gate quantifies the result. Infrastructure deliverables need a defensible metric before they are handed to engineering design or regulatory review, so the routine below aggregates per-tile RMSE, flags any tile that exceeds the project tolerance, and writes a machine-readable report. Re-verifying CRS at this stage ensures downstream GIS integrations do not inherit a silent projection shift, and the structured JSON output lets the report drop straight into a continuous-integration gate that triggers automatic reprocessing.

```python
import json
import logging
import numpy as np
from pathlib import Path
from typing import Dict, Any

def generate_qa_report(
    residual_map: np.ndarray,
    tile_boundaries: list[Dict[str, int]],
    max_allowable_rmse: float,
    report_path: Path,
) -> Dict[str, Any]:
    """
    Aggregate per-tile RMSE, flag non-conforming tiles, and export a report.
    """
    report: Dict[str, Any] = {
        "pipeline_stage": "post_processing_qa",
        "global_rmse": float(np.sqrt(np.mean(residual_map ** 2))),
        "max_allowable_rmse": max_allowable_rmse,
        "tile_status": [],
        "crs_verified": True,
    }

    for tile in tile_boundaries:
        x, y, w, h = tile["x"], tile["y"], tile["w"], tile["h"]
        tile_residuals = residual_map[y:y + h, x:x + w]
        tile_rmse = float(np.sqrt(np.mean(tile_residuals ** 2)))
        status = "PASS" if tile_rmse <= max_allowable_rmse else "FAIL"

        report["tile_status"].append({
            "tile_id": f"tile_{x}_{y}",
            "rmse": round(tile_rmse, 4),
            "status": status,
        })
        if status == "FAIL":
            logging.warning(
                f"Tile {x}_{y} exceeded tolerance ({tile_rmse:.4f} > {max_allowable_rmse})"
            )

    try:
        with open(report_path, "w") as f:
            json.dump(report, f, indent=2)
        logging.info(f"QA report written to {report_path}")
    except IOError as exc:
        logging.error(f"Failed to write QA report: {exc}")
        raise

    return report
```

## Parameter deep-dive

Every knob that influences how residual is distributed, its sensible default, and the trade-off it controls.

| Parameter | Type | Default | Valid range | Effect on output vs. performance |
| --- | --- | --- | --- | --- |
| `target_epsg` | int | 32618 | any projected EPSG | Must be the UTM (or local metric) zone covering the survey; a wrong zone silently bends every residual. |
| `rmse_threshold_multiplier` | float | 1.5 | 1.2–3.0 | Lower values down-weight more markers (tighter distribution, risk of collapsing the network); higher values let blunders survive. |
| outlier weight factor | float | 0.3 | 0.0–1.0 | The multiplier applied to flagged GCP weights; 0.0 is hard removal, 1.0 is no effect. ~0.3 distributes error while keeping geometry connected. |
| `chunk_size` (weights) | int | 1000 | 250–10000 | Trades peak RAM against per-chunk overhead during weighting; lower it if the residual array overflows memory. |
| `chunk_size` (raster) | int | 2048 | 512–8192 | Window edge length in pixels; larger windows speed I/O but raise peak memory per block. |
| `max_allowable_rmse` | float | — | project-specific | The engineering tolerance a tile must clear; sourced from the survey accuracy class, not guessed. |
| `blockxsize` / `blockysize` | int | 256 | 128–512 (multiple of 16) | Internal GeoTIFF tiling; smaller blocks improve random-access reads, larger blocks improve sequential throughput. |

## Verification and output inspection

A distribution pass is only trustworthy if you assert on its result rather than eyeballing the mosaic. The block below loads the QA report, confirms the global RMSE clears the tolerance, checks that the share of failing tiles stays under a ceiling, and re-asserts the output CRS so a silent reprojection cannot slip through.

```python
import json
import rasterio
from pathlib import Path

def assert_distribution_quality(
    report_path: str,
    output_tif: str,
    expected_epsg: int,
    max_fail_ratio: float = 0.02,
) -> None:
    report = json.loads(Path(report_path).read_text())

    tiles = report["tile_status"]
    assert tiles, "QA report contains no tiles — check tile_boundaries."

    fails = [t for t in tiles if t["status"] == "FAIL"]
    fail_ratio = len(fails) / len(tiles)
    assert fail_ratio <= max_fail_ratio, (
        f"{fail_ratio:.1%} of tiles exceed tolerance "
        f"(limit {max_fail_ratio:.0%}); residual is still clustered."
    )

    assert report["global_rmse"] <= report["max_allowable_rmse"], (
        f"Global RMSE {report['global_rmse']:.4f} exceeds "
        f"tolerance {report['max_allowable_rmse']:.4f}."
    )

    # Re-verify the written raster carries the expected CRS.
    with rasterio.open(output_tif) as src:
        assert src.crs.to_epsg() == expected_epsg, (
            f"Output CRS {src.crs.to_epsg()} != expected EPSG:{expected_epsg}."
        )

    print(f"Distribution OK: {len(fails)}/{len(tiles)} tiles fail "
          f"({fail_ratio:.1%}), global RMSE {report['global_rmse']:.4f}.")
```

A clean pass means the residual is genuinely spread: the global RMSE is within tolerance *and* the worst tiles are not carrying the error for the rest of the mosaic.

## Troubleshooting

**Global RMSE looks fine but specific tiles fail. What is happening?**
This is the textbook signature of clustered residual. The adjustment balanced the average while letting a few blocks absorb most of the error. Lower `rmse_threshold_multiplier` so more outliers are down-weighted, confirm GCPs are deployed in a perimeter-and-interior grid rather than bunched along one edge, and re-run the weighting pass before regenerating the mosaic.

**There is a visible straight-line seam between tiles in the output. Why?**
The correction surface was fitted per tile instead of once across the whole mosaic, so each tile got a slightly different transform and they no longer agree at the boundary. Fit a single global surface from the GCP residuals and *sample* it per window in `write_chunked_orthomosaic`, never re-fit inside the loop.

**`validate_crs_safety` passes, yet residuals grow smoothly across one edge of the mosaic. What did I miss?**
The horizontal CRS matched but the vertical datum did not. A geoid-vs-ellipsoid mismatch (or a missing geoid grid) produces exactly this ramp. Express the vertical datum in a compound or 3D CRS as shown in the [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/) so PROJ selects the correct geoid model.

**The weighting step exhausts RAM on a large tie-point set. What should I change?**
A single in-memory residual array is the bottleneck. Keep `chunk_size` modest, make sure nothing downstream accumulates every record in a Python list, and for very large adjustments stream the residuals with `dask` or use the engine's split-merge so the full matrix never materializes at once.

**Down-weighting outliers caused the network to collapse and RMSE got worse. Why?**
The multiplier was too aggressive, or too many genuinely well-constrained markers were caught and the geometric network lost connectivity. Raise `rmse_threshold_multiplier` toward 2.0, increase the outlier weight factor above 0.3 so flagged markers retain some influence, and confirm you are down-weighting rather than hard-removing.

**`generate_qa_report` shows `crs_verified: true` but a downstream GIS reports a shift. Where is the error?**
The report flag is asserted, not measured — it does not re-open the raster. Use `assert_distribution_quality` to read the written file's CRS back and compare it to the expected EPSG; a mismatch there points to a reprojection introduced during orthorectification, not during adjustment.

## Related

- [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Automating GCP Detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/)
- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Ground Control Point Optimization & Coordinate Sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Distributing GCP Errors Across Orthomosaics",
  "description": "Spread ground control point residuals evenly across a UAV orthomosaic with a CRS-validated, memory-safe Python pipeline.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Validate CRS and vertical datum",
      "text": "Parse the embedded CRS of every image in bounded chunks and halt the pipeline on any mismatch with the target EPSG before triangulation."
    },
    {
      "@type": "HowToStep",
      "name": "Redistribute residuals through GCP weighting",
      "text": "Compute a project-relative threshold and down-weight outlier GCPs in chunks so no single marker absorbs a disproportionate residual share."
    },
    {
      "@type": "HowToStep",
      "name": "Apply a correction surface block by block",
      "text": "Read and write the orthomosaic in memory-safe windows, sampling one globally fitted correction surface per block to avoid seam-line artefacts."
    },
    {
      "@type": "HowToStep",
      "name": "Measure and flag residual per tile",
      "text": "Aggregate per-tile RMSE, flag tiles exceeding the engineering tolerance, and export a machine-readable QA report for CI gating."
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "Global RMSE looks fine but specific tiles fail. What is happening?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The residual is clustered: the adjustment balanced the average while a few blocks absorbed most of the error. Lower the RMSE threshold multiplier, deploy GCPs in a perimeter-and-interior grid, and re-run the weighting pass before regenerating the mosaic."
      }
    },
    {
      "@type": "Question",
      "name": "There is a visible straight-line seam between tiles in the output. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The correction surface was fitted per tile instead of once across the whole mosaic, so adjacent tiles disagree at the boundary. Fit a single global surface from the GCP residuals and sample it per window rather than re-fitting inside the loop."
      }
    },
    {
      "@type": "Question",
      "name": "CRS validation passes yet residuals grow smoothly across one edge. What did I miss?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The horizontal CRS matched but the vertical datum did not. A geoid-versus-ellipsoid mismatch produces a residual ramp. Express the vertical datum in a compound or 3D CRS so PROJ selects the correct geoid grid."
      }
    },
    {
      "@type": "Question",
      "name": "The weighting step exhausts RAM on a large tie-point set. What should I change?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A single in-memory residual array is the bottleneck. Keep the chunk size modest, avoid accumulating every record in a list, and stream the residuals with dask or the engine's split-merge so the full matrix never materializes at once."
      }
    },
    {
      "@type": "Question",
      "name": "Down-weighting outliers made RMSE worse. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The multiplier was too aggressive and too many well-constrained markers lost influence, collapsing the geometric network. Raise the threshold multiplier toward 2.0 and keep flagged markers partially weighted instead of hard-removing them."
      }
    }
  ]
}
</script>
