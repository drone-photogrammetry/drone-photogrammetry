---
title: "Automating GCP Detection with Python"
description: "Windowed raster reads, multi-scale template matching, coordinate validation and an audit log that turns manual marker picking into a reproducible stage."
slug: automating-gcp-detection-with-python
type: topic
breadcrumb: "GCP Detection"
datePublished: 2026-06-05
dateModified: 2026-08-09
---

# Automating GCP Detection with Python

Manual ground control point (GCP) identification across hundreds of overlapping UAV frames is slow, operator-dependent, and impossible to audit after the fact. This guide builds a deterministic, script-driven detection pipeline that reads survey imagery under a fixed memory ceiling, locates fiducial targets with multi-scale template matching, validates every hit against the project coordinate reference system, and exports an audit-ready marker table for Agisoft Metashape, Pix4D, or OpenDroneMap. It is written for surveying techs and Python GIS developers running production mapping jobs, and it sits inside the broader [ground control point optimization](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) workflow that anchors aerial imagery to surveyed ground truth.

**Audience prerequisites.** You should be comfortable with Python 3.10+, NumPy array indexing, and basic geodesy (EPSG codes, UTM zones, ellipsoidal vs. orthometric height). Hardware-wise the pipeline is designed to run on a standard 16 GB survey workstation: it never loads a full orthophoto into RAM, so it scales to multi-gigapixel blocks without swap thrashing.

## Prerequisites

Install the detection stack in an isolated environment. Pin the versions below — `rasterio`, `pyproj`, and `OpenCV` each bundle their own native libraries (GDAL, PROJ), and mismatched binaries are the single most common cause of silent CRS errors on field machines.

| Library | Minimum version | Install command | Role in the pipeline |
|---|---|---|---|
| Python | 3.10 | (system / pyenv) | Structural pattern matching, typing |
| rasterio | 1.3 | `pip install "rasterio>=1.3"` | Windowed, memory-mapped raster reads |
| opencv-python | 4.8 | `pip install "opencv-python>=4.8"` | Template matching, image scaling |
| numpy | 1.24 | `pip install "numpy>=1.24"` | Array math, non-maximum suppression |
| pyproj | 3.6 | `pip install "pyproj>=3.6"` | Datum-safe coordinate transforms |

Lock the set with `uv pip compile` or a `conda` lockfile and validate it against a synthetic dataset with known ground truth before any field deployment. Keep the same pinned stack on the build server and the survey laptop — a `pyproj` that ships a different PROJ grid will resolve geoid heights differently and quietly bias your control network.

## How the detection pipeline fits together

The detector is a four-stage directed pipeline. Imagery flows in as windowed chunks, each chunk is searched for known target patterns, every candidate pixel is lifted into projected coordinates and sanity-checked, and only validated markers reach the export stage that feeds bundle adjustment. Treating coordinate validation as a gate — not a post-process — is what keeps contaminated observations out of the least-squares solver, exactly as the parent [coordinate synchronization](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) stage requires.

<svg viewBox="0 0 920 400" role="img" aria-labelledby="gcp-pipe-title gcp-pipe-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:820px;margin:0 auto;font-family:inherit">
  <title id="gcp-pipe-title">Four-stage GCP detection pipeline with a coordinate-validation gate</title>
  <desc id="gcp-pipe-desc">A left-to-right data-flow diagram. Stage one reads imagery in windowed chunks with rasterio, tuned by window size 2048 and overlap 256. Its candidate pixels flow into stage two, multi-scale template matching with OpenCV, tuned by minimum threshold 0.75 and k-sigma 1.5. Validated candidates flow into stage three, CRS validation and transform with pyproj using always_xy and EPSG:32633. Stage three feeds a decision gate that asks whether a coordinate is in bounds. Out-of-bounds hits divert on a dashed branch to a manual-review flag. In-bounds hits pass on a green branch to stage four, the audit-log export as JSON and CSV, gated to a residual budget of 0.05 metres.</desc>
  <rect class="svg-canvas" x="0" y="0" width="920" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="gcp-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="gcp-head-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
    <marker id="gcp-head-d" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <!-- Stage 1: read -->
  <rect x="20" y="24" width="270" height="84" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="155" y="58" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">1 · Windowed read</text>
  <text x="155" y="80" text-anchor="middle" font-size="12" fill="currentColor">rasterio · window 2048 · overlap 256</text>
  <!-- Stage 2: match -->
  <rect x="325" y="24" width="270" height="84" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="460" y="58" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">2 · Template match</text>
  <text x="460" y="80" text-anchor="middle" font-size="12" fill="currentColor">OpenCV · thr 0.75 · k_sigma 1.5</text>
  <!-- Stage 3: validate -->
  <rect x="630" y="24" width="270" height="84" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="765" y="58" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">3 · CRS validate</text>
  <text x="765" y="80" text-anchor="middle" font-size="12" fill="currentColor">pyproj · always_xy · EPSG:32633</text>
  <!-- top-row arrows -->
  <line x1="290" y1="66" x2="325" y2="66" stroke="currentColor" stroke-width="1.6" marker-end="url(#gcp-head)"/>
  <line x1="595" y1="66" x2="630" y2="66" stroke="currentColor" stroke-width="1.6" marker-end="url(#gcp-head)"/>
  <!-- validate down to gate -->
  <line x1="765" y1="108" x2="765" y2="148" stroke="currentColor" stroke-width="1.6" marker-end="url(#gcp-head)"/>
  <!-- decision gate -->
  <polygon points="765,150 835,200 765,250 695,200" fill="var(--surface-2)" stroke="currentColor" stroke-width="1.6"/>
  <text x="765" y="196" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">Coordinate</text>
  <text x="765" y="212" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">in bounds?</text>
  <!-- out-of-bounds branch (dashed, gold) -->
  <line x1="695" y1="200" x2="664" y2="200" stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4" marker-end="url(#gcp-head-d)"/>
  <text x="680" y="190" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">no</text>
  <rect x="410" y="158" width="250" height="84" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="535" y="192" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Flag for manual review</text>
  <text x="535" y="214" text-anchor="middle" font-size="12" fill="currentColor">out-of-bounds hits quarantined</text>
  <!-- in-bounds branch (green) -->
  <line x1="765" y1="250" x2="765" y2="290" stroke="var(--accent-green)" stroke-width="2" marker-end="url(#gcp-head-g)"/>
  <text x="783" y="274" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">yes</text>
  <!-- Stage 4: export -->
  <rect x="630" y="292" width="270" height="84" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="765" y="326" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">4 · Audit-log export</text>
  <text x="765" y="348" text-anchor="middle" font-size="12" fill="currentColor">JSON / CSV · residual ≤ 0.05 m</text>
</svg>

Because each stage has a narrow contract — bytes in, candidate pixels out, then validated coordinates out — the stages can be unit-tested in isolation and recombined behind a single CLI. The sections below implement them in order.

## Step-by-step implementation

### 1. Read imagery in memory-bounded chunks

Drone datasets routinely exceed available RAM, so naive `glob()` loops and full-frame `cv2.imread()` calls are unsustainable in production. The reader below walks each raster in fixed `window_size` tiles with a configurable `overlap` (so a target straddling a tile boundary is never cut in half), processes tiles concurrently, degrades gracefully on corrupt files, and reclaims memory after every window. This is the same windowed-I/O discipline used when [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) upstream.

```python
import logging
import gc
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Dict, List, Optional
import rasterio
from rasterio.windows import Window

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

def read_image_chunks(
    image_path: Path,
    window_size: int = 2048,
    overlap: int = 256,
    max_workers: int = 4,
) -> List[Dict]:
    """Memory-safe chunked reader with graceful degradation."""
    results: List[Dict] = []
    if not image_path.exists():
        logging.error(f"File not found: {image_path}")
        return results

    try:
        with rasterio.open(image_path) as src:
            height, width = src.height, src.width
            step = window_size - overlap  # stride keeps targets whole at seams

            def process_window(row: int, col: int) -> Optional[Dict]:
                try:
                    window = Window(col, row, window_size, window_size)
                    chunk = src.read(window=window, masked=True)
                    return {
                        "file": str(image_path),
                        "row": row,
                        "col": col,
                        "shape": chunk.shape,
                        "status": "loaded",
                    }
                except Exception as exc:  # one bad tile must not kill the block
                    logging.warning(f"Chunk read failed at ({row},{col}): {exc}")
                    return None
                finally:
                    gc.collect()  # release the window buffer immediately

            with ThreadPoolExecutor(max_workers=max_workers) as executor:
                futures = [
                    executor.submit(process_window, row, col)
                    for row in range(0, height, step)
                    for col in range(0, width, step)
                ]
                for future in as_completed(futures):
                    res = future.result()
                    if res:
                        results.append(res)

    except rasterio.errors.RasterioIOError as exc:
        logging.error(f"Rasterio IO error for {image_path}: {exc}")
    except Exception as exc:
        logging.error(f"Unexpected error processing {image_path}: {exc}")

    return results
```

Expose `--max-workers`, `--chunk-size`, and `--overlap` as CLI flags so teams can tune resource use per project scale; for multi-terabyte blocks, pair this reader with `dask` or `joblib` to keep a hard memory ceiling. Full windowed-read semantics are documented in the [Rasterio documentation](https://rasterio.readthedocs.io/en/stable/).

<svg viewBox="0 0 860 380" role="img" aria-labelledby="tgt-t tgt-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="tgt-t">Why a chequered target survives detection and a painted cross does not</title>
  <desc id="tgt-d">Three ground target designs compared for automatic detection. A black-and-white chequer has a single unambiguous centre defined by the intersection of two high-contrast edges, and it survives blur because the intersection is still recoverable from the gradients. A painted cross has a centre defined by thin strokes that vanish once the ground sample distance approaches the stroke width. A circular disc has a strong centroid but no orientation and, being rotationally symmetric, gives no sub-pixel constraint along either axis at low resolution. Each is annotated with the ground sample distance at which it stops being reliable.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="150" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">chequer</text>
  <g>
    <rect x="80" y="66" width="70" height="70" fill="var(--text)"/>
    <rect x="150" y="66" width="70" height="70" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1"/>
    <rect x="80" y="136" width="70" height="70" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1"/>
    <rect x="150" y="136" width="70" height="70" fill="var(--text)"/>
  </g>
  <circle cx="150" cy="136" r="6" fill="none" stroke="var(--accent-green)" stroke-width="2.4"/>
  <text x="150" y="236" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">centre = edge intersection</text>
  <text x="150" y="258" text-anchor="middle" font-size="11.5" fill="var(--text)">recoverable from gradients alone</text>
  <text x="150" y="286" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">reliable to ≈ 1/6 of the target width</text>
  <text x="430" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">painted cross</text>
  <g stroke="var(--text)" stroke-width="10">
    <line x1="360" y1="136" x2="500" y2="136"/>
    <line x1="430" y1="66" x2="430" y2="206"/>
  </g>
  <circle cx="430" cy="136" r="6" fill="none" stroke="var(--accent-gold)" stroke-width="2.4"/>
  <text x="430" y="236" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">centre = thin stroke crossing</text>
  <text x="430" y="258" text-anchor="middle" font-size="11.5" fill="var(--text)">strokes disappear as GSD coarsens</text>
  <text x="430" y="286" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">fails once GSD approaches stroke width</text>
  <text x="710" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">plain disc</text>
  <circle cx="710" cy="136" r="66" fill="var(--text)"/>
  <circle cx="710" cy="136" r="6" fill="none" stroke="var(--accent-red)" stroke-width="2.4"/>
  <text x="710" y="236" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">strong centroid, no orientation</text>
  <text x="710" y="258" text-anchor="middle" font-size="11.5" fill="var(--text)">rotationally symmetric</text>
  <text x="710" y="286" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">weak sub-pixel constraint at low GSD</text>
  <text x="430" y="342" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Target design is a detection parameter you set weeks before the flight.</text>
  <text x="430" y="366" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Size the target so its smallest feature spans at least six pixels at the planned altitude, and no template tuning will be needed.</text>
</svg>

*Figure 2 — Detection reliability is decided in the field, not in the matcher. A chequer works because its centre is defined by edges, which survive the blur that destroys thin painted strokes.*

### 2. Detect GCP candidates with multi-scale template matching

For survey-grade work, precision beats recall: a false positive injects systematic bias into bundle adjustment, while a miss only forces a manual pick. OpenCV's `matchTemplate` with `cv2.TM_CCOEFF_NORMED` is highly effective on high-contrast fiducial targets. Two refinements make it production-grade. First, the acceptance threshold is computed from the local response statistics rather than a static constant — for each scale the cut-off is

$$\tau = \max\bigl(\tau_{\min},\; \mu_R + k\,\sigma_R\bigr)$$

where $\mu_R$ and $\sigma_R$ are the mean and standard deviation of the correlation surface $R$ and $k$ is a sensitivity factor. Second, a multi-scale pyramid absorbs the altitude and lens-distortion variation between flight lines. The deeper tuning of these descriptors is covered in [how to auto-tag GCPs in drone images](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/how-to-auto-tag-gcps-in-drone-images/).

```python
import cv2
import numpy as np
from typing import List, Tuple

def detect_gcp_candidates(
    chunk: np.ndarray,
    template: np.ndarray,
    min_threshold: float = 0.75,
    scale_factors: Tuple[float, ...] = (1.0, 0.75, 0.5),
    k_sigma: float = 1.5,
) -> List[Tuple[int, int, float]]:
    """Multi-scale template matching with adaptive thresholding + NMS."""
    candidates: List[Tuple[int, int, float]] = []
    gray = cv2.cvtColor(chunk, cv2.COLOR_BGR2GRAY) if chunk.ndim == 3 else chunk
    tmpl = cv2.cvtColor(template, cv2.COLOR_BGR2GRAY) if template.ndim == 3 else template

    for scale in scale_factors:
        resized = cv2.resize(tmpl, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        if resized.shape[0] > gray.shape[0] or resized.shape[1] > gray.shape[1]:
            continue  # template larger than the tile at this scale

        result = cv2.matchTemplate(gray, resized, cv2.TM_CCOEFF_NORMED)
        # Adaptive cut-off: floor at min_threshold, lift it where the surface is noisy.
        adaptive = max(min_threshold, float(result.mean()) + k_sigma * float(result.std()))
        ys, xs = np.where(result >= adaptive)
        for x, y in zip(xs, ys):
            candidates.append((int(x), int(y), float(result[y, x])))

    # Greedy non-maximum suppression: keep the strongest hit per target footprint.
    candidates.sort(key=lambda c: c[2], reverse=True)
    min_dist = max(template.shape[:2])
    filtered: List[Tuple[int, int, float]] = []
    for x, y, score in candidates:
        if not any(np.hypot(x - fx, y - fy) < min_dist for fx, fy, _ in filtered):
            filtered.append((x, y, score))
    return filtered
```

Iterate a predefined target library through this function with strict confidence filtering. For descriptor-based alternatives (SIFT/AKAZE) when targets are not standardized, see [feature detection algorithms for drone imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/) and the [OpenCV documentation](https://docs.opencv.org/4.x/).

### 3. Validate and transform candidate coordinates

Pixel coordinates are meaningless without spatial context. Every candidate must be converted from raster space to projected coordinates and validated against the project CRS before ingestion. Using `pyproj` with explicit, strict transformers prevents silent datum shifts; the bounds check runs in geographic space because a projected (UTM metre) target would never satisfy a lat/lon test. The datum-safe conversion patterns here are expanded in [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).

```python
import logging
from pyproj import Transformer, CRS
from typing import Dict, Optional, Tuple

def validate_and_transform_gcp(
    pixel_coords: Tuple[float, float],
    image_meta: Dict,
    target_crs: str = "EPSG:32633",
) -> Optional[Dict]:
    """CRS-safe coordinate validation and transformation."""
    try:
        src_crs = image_meta.get("crs")
        transform = image_meta.get("transform")  # rasterio affine
        if not src_crs or not transform:
            raise ValueError("Missing CRS or affine transform metadata")

        # Pixel -> projected coordinate in the raster's own CRS.
        x, y = transform * pixel_coords

        transformer = Transformer.from_crs(
            CRS.from_user_input(src_crs),
            CRS.from_string(target_crs),
            always_xy=True,  # deterministic axis order; never a silent lat/lon swap
        )
        easting, northing = transformer.transform(x, y)

        # Sanity-check in geographic space (projected metres can't be bounded by deg).
        to_wgs84 = Transformer.from_crs(
            CRS.from_user_input(src_crs), CRS.from_epsg(4326), always_xy=True
        )
        lon, lat = to_wgs84.transform(x, y)
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise ValueError(f"Source coordinates out of bounds: ({lon}, {lat})")

        return {
            "pixel": pixel_coords,
            "projected": (easting, northing),
            "geographic": (lon, lat),
            "source_crs": str(src_crs),
            "target_crs": target_crs,
            "status": "validated",
        }
    except Exception as exc:
        logging.error(f"CRS validation failed: {exc}")
        return None
```

Always confirm that input EXIF/XMP metadata carries accurate `GPSAltitude`, `GPSLatitude`, and `GPSLongitude` tags before transformation; missing or null GPS tags are a frequent silent-failure source. The same `always_xy=True` discipline and grid handling are detailed in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) and the [PyProj documentation](https://pyproj4.github.io/pyproj/stable/).

### 4. Export an audit log for the photogrammetry engine

Even with precise detection, residual error propagates through reconstruction, so the pipeline emits structured JSON and CSV logs carrying confidence scores, spatial residuals, and processing metadata. The CSV drops straight into Metashape / Pix4D / OpenDroneMap GCP import; the JSON preserves the full distribution for compliance reporting. How those residuals are then weighted and spread is covered in [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/).

```python
import json
import csv
import numpy as np
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Dict

def export_audit_log(detections: List[Dict], output_dir: Path, project_id: str) -> Path:
    """Generate structured JSON/CSV audit logs with error metrics."""
    output_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S")

    scores = [d.get("score", 0.0) for d in detections]
    residuals = [d.get("residual_m", 0.0) for d in detections]
    summary = {
        "project_id": project_id,
        "timestamp": stamp,
        "total_detections": len(detections),
        "mean_confidence": float(np.mean(scores)) if scores else 0.0,
        "max_residual_m": float(max(residuals)) if residuals else 0.0,
        "mean_residual_m": float(np.mean(residuals)) if residuals else 0.0,
        "pipeline_version": "1.2.0",
    }

    json_path = output_dir / f"{project_id}_gcp_audit_{stamp}.json"
    json_path.write_text(json.dumps({"summary": summary, "detections": detections}, indent=2))

    csv_path = output_dir / f"{project_id}_gcp_export_{stamp}.csv"
    fields = ["image_path", "pixel_x", "pixel_y", "projected_x", "projected_y",
              "confidence", "residual_m", "status"]
    with open(csv_path, "w", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fields)
        writer.writeheader()
        for d in detections:
            writer.writerow({
                "image_path": d.get("file"),
                "pixel_x": d.get("pixel", (0, 0))[0],
                "pixel_y": d.get("pixel", (0, 0))[1],
                "projected_x": d.get("projected", (0, 0))[0],
                "projected_y": d.get("projected", (0, 0))[1],
                "confidence": d.get("score"),
                "residual_m": d.get("residual_m", 0.0),
                "status": d.get("status"),
            })
    return json_path
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="conf-t conf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="conf-t">Setting the match-confidence floor from the two distributions</title>
  <desc id="conf-d">Two overlapping distributions of normalised cross-correlation score. True target detections cluster high, mostly above zero point eight. False matches on ground clutter cluster lower, mostly below zero point six, with a tail that reaches into the true region. Between them a shaded band from zero point six to zero point eight is the ambiguous region where both occur. Two candidate thresholds are marked: a permissive one at zero point six that admits false matches, and a strict one at zero point eight five that rejects genuine detections on shadowed targets. The recommendation is to place the floor inside the band and route everything ambiguous to review rather than to a decision.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M340,60 H560 V280 H340 Z" fill="var(--accent-gold)" opacity="0.12"/>
  <text x="450" y="52" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">ambiguous band</text>
  <line x1="90" y1="60" x2="90" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="280" x2="800" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="302" text-anchor="middle">0.3</text>
    <text x="270" y="302" text-anchor="middle">0.5</text>
    <text x="450" y="302" text-anchor="middle">0.7</text>
    <text x="630" y="302" text-anchor="middle">0.9</text>
    <text x="790" y="302" text-anchor="middle">1.0</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">normalised cross-correlation score</text>
  <polyline points="90,268 180,232 270,166 360,214 450,256 540,272 630,278 720,279 790,280" fill="none" stroke="var(--accent-red)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="252" y="146" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">false matches on clutter</text>
  <polyline points="90,279 180,278 270,272 360,252 450,204 540,132 630,86 720,124 790,196" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="646" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">true target detections</text>
  <line x1="340" y1="60" x2="340" y2="280" stroke="var(--text-soft)" stroke-width="1.4" stroke-dasharray="4 4"/>
  <line x1="585" y1="60" x2="585" y2="280" stroke="var(--text-soft)" stroke-width="1.4" stroke-dasharray="4 4"/>
  <text x="330" y="356" text-anchor="end" font-size="11.5" fill="var(--text)">0.6 admits clutter</text>
  <text x="595" y="356" text-anchor="start" font-size="11.5" fill="var(--text)">0.85 drops shadowed targets</text>
  <text x="450" y="356" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">review, do not decide</text>
</svg>

*Figure 3 — The two distributions overlap on every real dataset, so no threshold separates them cleanly. The useful design is a floor plus a review queue, not a floor alone.*

### Keeping a human in the loop without keeping a human in the way

Full automation is the wrong target for control-point detection. The detector's job is to handle the ninety-odd percent of observations that are unambiguous and to be honest about the rest, so that the operator's attention lands only where it changes an outcome.

That shapes the interface more than the algorithm. Every rejected candidate should carry the reason it was rejected — below the confidence floor, outside the search window, no candidate found — because those three have different remedies and lumping them into a single "failed" count discards the diagnosis. A point whose observations all fell just under the floor is a threshold problem; a point with no candidate anywhere is usually a target that was moved, obscured or never placed.

The review queue should also be ordered by consequence rather than by confidence. An ambiguous observation on a point that already has six good observations changes almost nothing; the same ambiguity on a point with two observations decides whether that point is usable at all. Sorting the queue by how much each decision moves the solution puts the five minutes an operator actually has where they matter.

Finally, record every manual decision back into the audit log in the same format as the automatic ones. A later re-run should be able to reproduce the whole tagging, including the human parts, without a person being present — otherwise the pipeline is reproducible only while the operator remembers what they clicked.

## Parameter deep-dive

Every knob in the pipeline trades output quality against runtime or memory. Tune from these defaults rather than guessing.

| Parameter | Type | Default | Valid range | Effect on output vs. performance |
|---|---|---|---|---|
| `window_size` | int (px) | 2048 | 512–8192 | Larger tiles cut overhead but raise peak RAM ~quadratically |
| `overlap` | int (px) | 256 | ≥ target footprint | Too small clips targets at seams; too large wastes compute |
| `max_workers` | int | 4 | 1 … `cpu_count()` | More threads speed I/O but contend on GDAL handles |
| `min_threshold` | float | 0.75 | 0.0–1.0 | Floor for correlation; raising it cuts false positives, risks misses |
| `k_sigma` | float | 1.5 | 0.5–3.0 | Higher values demand peaks well above local noise (more precision) |
| `scale_factors` | tuple | (1.0, 0.75, 0.5) | 0.25–1.5 | More scales catch altitude variance at linear runtime cost |
| `target_crs` | str | `EPSG:32633` | any projected EPSG | Must match the project datum/zone or coordinates land far off |

## Verification and output inspection

Never trust a detection run that "completed" without asserting the outputs. The checks below confirm the export exists, that every emitted marker is in a valid state, and that no transformed coordinate exceeds the project's reprojection-error budget — the same accuracy gate formalized in [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/).

```python
import json
from pathlib import Path

def verify_run(json_path: Path, max_residual_m: float = 0.05) -> None:
    """Fail loudly if the detection run did not meet survey tolerances."""
    assert json_path.exists(), f"Audit log missing: {json_path}"

    payload = json.loads(json_path.read_text())
    detections = payload["detections"]
    assert detections, "No GCPs detected — check template library and threshold"

    # Every marker must be validated and inside the residual budget.
    for d in detections:
        assert d["status"] == "validated", f"Unvalidated marker: {d}"
        assert d.get("residual_m", 0.0) <= max_residual_m, (
            f"Residual {d['residual_m']} m exceeds {max_residual_m} m budget"
        )

    # All markers must share the same target CRS — a mixed export corrupts import.
    crs_set = {d["target_crs"] for d in detections}
    assert len(crs_set) == 1, f"Mixed target CRS in export: {crs_set}"
    print(f"OK: {len(detections)} markers, single CRS {crs_set.pop()}")
```

Wire `verify_run` into a `pytest` suite and run it against a fixture with known ground truth so threshold or transform regressions fail CI before they reach the field.

## Troubleshooting

**Why does the detector return thousands of candidates on a single tile?**
The adaptive threshold collapses toward `min_threshold` on low-contrast tiles, so noise clears the bar. Raise `k_sigma` to 2.0–2.5 and lift `min_threshold`; if the target is genuinely faint, fix exposure at capture rather than loosening the filter.

**The script reports `Missing CRS or affine transform metadata`.**
The raster has no embedded georeferencing — common with raw JPGs straight off the drone. Either process the georeferenced orthophoto, or supply the affine transform and CRS from a sidecar (world file / EXIF GPS) before calling `validate_and_transform_gcp`.

**My eastings and northings are swapped or wildly off.**
You almost certainly built a `Transformer` without `always_xy=True`, so PROJ used the CRS's native axis order (lat, lon). Always pass `always_xy=True`, and confirm `target_crs` is the correct UTM zone for the survey area.

**Workers hang or throw `RasterioIOError` under high `max_workers`.**
GDAL dataset handles are not freely shareable across threads. Keep `max_workers` at or below `cpu_count() - 2`, and open the raster inside each worker if you move to a process pool.

**Detection passes but bundle adjustment still diverges.**
Detection precision is only half the chain. Inspect the residual distribution in the JSON log and review [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/) — a few high-residual markers should be flagged for manual review, not fed to the solver.

By standardizing extraction through windowed I/O, adaptive multi-scale matching, and CRS-safe validation, mapping teams achieve repeatable, audit-ready GCP tables across heterogeneous UAV campaigns — with predictable memory use and no operator-dependent variance.

Treat the audit log as the deliverable of this stage, not the tagged images — it is what the accuracy statement will ultimately rest on.

## Related

- [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)
- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)
- [How to Auto-Tag GCPs in Drone Images](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/how-to-auto-tag-gcps-in-drone-images/)
- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)

← [Ground Control Point Optimization & Coordinate Sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/)
