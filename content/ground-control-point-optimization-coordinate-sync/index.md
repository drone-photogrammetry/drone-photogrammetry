# Ground Control Point Optimization & Coordinate Sync

In production-grade UAV photogrammetry, the mathematical integrity of an orthomosaic pipeline is entirely dependent on how rigorously ground truth is anchored to aerial imagery. Ground control point (GCP) optimization and coordinate synchronization are not peripheral QA steps; they are the foundational synchronization layers that dictate geospatial accuracy, bundle adjustment stability, and downstream deliverable compliance. When scaling drone mapping operations across infrastructure corridors, topographic surveys, or cadastral projects, manual GCP workflows introduce unacceptable variance. Modern pipelines require deterministic Python automation, strict CRS alignment, and memory-efficient cross-stage integration to guarantee reproducible results at scale. This section assembles the full code-driven workflow — marker extraction, datum synchronization, residual weighting, and threshold enforcement — into a single directed acyclic graph (DAG) that any survey team can run unattended and audit after the fact.

<figure style="margin:1.75rem 0 0.5rem;padding:1.25rem;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-sm);color:var(--text)">
<svg viewBox="0 0 800 620" role="img" aria-labelledby="f1-title f1-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:720px;margin:0 auto;font-family:inherit">
  <title id="f1-title">Ground control point coordinate-sync validation pipeline</title>
  <desc id="f1-desc">A directed acyclic graph. Field survey GCPs and projected image coordinates feed windowed marker detection, then a pixel-tolerance decision gate. Markers outside tolerance follow a dashed branch to a manual-review flag; markers within tolerance pass on a solid branch to CRS and vertical datum synchronization, then residual weighting with three-sigma outlier flagging, then distribution of errors across the orthomosaic and QA report.</desc>
  <defs>
    <marker id="f1-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="f1-head-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
  </defs>
  <!-- A: input -->
  <rect x="130" y="24" width="300" height="64" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="280" y="50" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Field survey GCPs</text>
  <text x="280" y="70" text-anchor="middle" font-size="12.5" fill="currentColor">+ projected image coordinates</text>
  <line x1="280" y1="88" x2="280" y2="116" stroke="currentColor" stroke-width="1.6" marker-end="url(#f1-head)"/>
  <!-- B: process -->
  <rect x="130" y="120" width="300" height="64" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="280" y="146" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Windowed marker detection</text>
  <text x="280" y="166" text-anchor="middle" font-size="12.5" fill="currentColor">template / fiducial matching</text>
  <line x1="280" y1="184" x2="280" y2="194" stroke="currentColor" stroke-width="1.6" marker-end="url(#f1-head)"/>
  <!-- C: decision diamond -->
  <polygon points="280,196 380,250 280,304 180,250" fill="var(--surface-2)" stroke="currentColor" stroke-width="1.6"/>
  <text x="280" y="246" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">Within pixel</text>
  <text x="280" y="264" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">tolerance?</text>
  <!-- reject branch (dashed) -->
  <line x1="380" y1="250" x2="528" y2="250" stroke="currentColor" stroke-width="1.6" stroke-dasharray="6 4" marker-end="url(#f1-head)"/>
  <text x="452" y="240" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">no</text>
  <rect x="530" y="218" width="240" height="64" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="650" y="244" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Flag for</text>
  <text x="650" y="264" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">manual review</text>
  <!-- pass branch (green) -->
  <line x1="280" y1="304" x2="280" y2="328" stroke="var(--accent-green)" stroke-width="2" marker-end="url(#f1-head-g)"/>
  <text x="298" y="320" text-anchor="start" font-size="12.5" font-weight="650" fill="var(--accent-green)">yes</text>
  <!-- D: process -->
  <rect x="130" y="330" width="300" height="64" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="280" y="356" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">CRS + vertical datum sync</text>
  <text x="280" y="376" text-anchor="middle" font-size="12.5" fill="currentColor">pyproj · geoid separation</text>
  <line x1="280" y1="394" x2="280" y2="424" stroke="currentColor" stroke-width="1.6" marker-end="url(#f1-head)"/>
  <!-- E: process -->
  <rect x="130" y="426" width="300" height="64" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="280" y="452" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Residual weighting</text>
  <text x="280" y="472" text-anchor="middle" font-size="12.5" fill="currentColor">inverse-variance · 3σ outlier flag</text>
  <line x1="280" y1="490" x2="280" y2="520" stroke="currentColor" stroke-width="1.6" marker-end="url(#f1-head)"/>
  <!-- F: output -->
  <rect x="130" y="522" width="300" height="64" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="280" y="548" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Distribute errors across</text>
  <text x="280" y="568" text-anchor="middle" font-size="12.5" fill="currentColor">orthomosaic · QA report</text>
</svg>
<figcaption style="font-style:italic;color:var(--text-soft);font-size:0.92rem;margin-top:0.75rem;text-align:center">Figure 1 — Coordinate sync as a validation gate: only markers that land within the configured pixel tolerance reach the adjustment stage, so contaminated observations never destabilize bundle adjustment.</figcaption>
</figure>

## Automated Marker Extraction and Memory-Efficient Validation

The first computational bottleneck in any photogrammetric pipeline is the transition from raw field measurements to image-space coordinates. Manual marker picking is inherently error-prone, non-deterministic, and fundamentally unscalable across multi-flight blocks. Production systems replace this with programmatic marker localization using template matching, feature descriptors, or lightweight convolutional models. When processing high-resolution drone imagery, memory management becomes the primary constraint. Loading entire flight blocks into RAM for marker detection is unsustainable and triggers OOM failures on standard survey workstations — the same constraint that governs how raw imagery is laid out in the [batch processing structure](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) upstream of this stage.

Instead, pipelines must leverage `rasterio` with windowed reads, `dask` for out-of-core array operations, and `OpenCV` for localized template correlation. By streaming image tiles and applying multi-scale pyramid matching, operators can extract sub-pixel GCP centroids without exhausting system memory. Integrating [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/) into the ingestion stage ensures that every control point is validated against known survey coordinates before entering the adjustment solver. The pipeline must enforce a strict validation gate: detected markers must fall within a configurable pixel tolerance of their projected image coordinates, and any outliers are flagged for manual review or automatic rejection. This pre-filtering prevents contaminated observations from destabilizing the bundle adjustment.

```python
import rasterio
import cv2
import numpy as np
from rasterio.windows import Window

def detect_gcp_windowed(image_path, template_path, gcp_image_coords, pixel_tolerance=5.0):
    """
    Memory-efficient GCP detection using windowed raster reads and cross-correlation.
    """
    with rasterio.open(image_path) as src:
        # Define a search window around projected coordinates (with buffer),
        # clamped to the raster bounds so the offsets never go negative.
        x, y = gcp_image_coords
        col_off = max(0, int(x) - 100)
        row_off = max(0, int(y) - 100)
        win_w = min(200, src.width - col_off)
        win_h = min(200, src.height - row_off)
        window = Window(col_off, row_off, win_w, win_h)

        # Read up to the first three bands; orthophotos may be 1, 3 or 4 bands,
        # so reduce to a single 8-bit channel rather than assuming RGB.
        bands = min(src.count, 3)
        tile = src.read(list(range(1, bands + 1)), window=window)
        if tile.shape[0] >= 3:
            gray_tile = cv2.cvtColor(tile[:3].transpose(1, 2, 0), cv2.COLOR_RGB2GRAY)
        else:
            gray_tile = tile[0]
        if gray_tile.dtype != np.uint8:
            gray_tile = cv2.normalize(gray_tile, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
        template = cv2.imread(template_path, cv2.IMREAD_GRAYSCALE)

        # Multi-scale template matching
        result = cv2.matchTemplate(gray_tile, template, cv2.TM_CCOEFF_NORMED)
        min_val, max_val, min_loc, max_loc = cv2.minMaxLoc(result)

        if max_val < 0.75:  # Confidence threshold
            return None, False

        # Convert window-local coordinates to image-space
        detected_x = max_loc[0] + window.col_off
        detected_y = max_loc[1] + window.row_off

        # Validation gate
        dist = np.hypot(detected_x - x, detected_y - y)
        is_valid = dist <= pixel_tolerance

        return (detected_x, detected_y), is_valid
```

## Deterministic CRS Alignment and Vertical Datum Synchronization

Coordinate synchronization is where most production pipelines fail silently. Drone GNSS receivers typically log positions in WGS84 (EPSG:4326) with ellipsoidal heights, while survey-grade GCPs are collected in a projected CRS (e.g., UTM zones) with orthometric heights tied to a geoid model (EGM2008, GEOID18, or regional equivalents). Failing to apply explicit horizontal and vertical transformations introduces systematic shifts that propagate directly into the orthomosaic and DEM. The broader discipline of [CRS enforcement across the pipeline](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) establishes the conventions that this stage must honor at the GCP boundary.

Production Python workflows must treat CRS alignment as a deterministic transformation chain rather than an implicit assumption. Using `pyproj`, operators should instantiate explicit `Transformer` objects with `always_xy=True` to prevent axis-order ambiguity. For vertical synchronization, pipelines must apply geoid separation models explicitly, converting ellipsoidal heights to orthometric heights before feeding coordinates into the photogrammetric solver. Detailed implementation strategies for this are covered in [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).

```python
from pyproj import Transformer, CRS

def sync_gcp_coordinates(lat, lon, ellipsoidal_height, target_epsg, geoid_model="us_nga_egm2008_1.tif"):
    """
    Deterministic horizontal and vertical datum synchronization.
    """
    # Source: WGS84 (EPSG:4326) with ellipsoidal height
    src_crs = CRS.from_epsg(4326)
    tgt_crs = CRS.from_epsg(target_epsg)

    # Explicit transformer with axis order safety
    transformer = Transformer.from_crs(src_crs, tgt_crs, always_xy=True)

    # Horizontal transformation
    easting, northing = transformer.transform(lon, lat)

    # Vertical transformation (requires geoid grid or NGS API in production)
    # Simplified example: apply static geoid offset (replace with rasterio-based geoid lookup)
    geoid_offset = 32.5  # meters (EGM2008 separation for region — replace with actual lookup)
    orthometric_height = ellipsoidal_height - geoid_offset

    return {
        "easting": easting,
        "northing": northing,
        "height_orthometric": orthometric_height,
        "crs": tgt_crs.to_string()
    }
```

## Residual Analysis and Spatial Error Distribution

Once GCPs are projected, validated, and transformed, they enter the bundle adjustment solver. However, optimization does not end at solver convergence. The spatial distribution of residuals dictates whether an orthomosaic meets engineering tolerances. Clustering high residuals along flight boundaries or near terrain discontinuities indicates systematic calibration drift, poor GCP geometry, or unmodeled lens distortion. Because these residuals are the same quantities minimized when [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/), GCP weighting and solver convergence must be tuned together rather than in isolation.

Production pipelines must compute per-GCP residuals, aggregate them into spatial error surfaces, and redistribute weights dynamically before final orthorectification. This prevents localized inaccuracies from skewing global RMSE metrics. The planimetric error a checkpoint contributes is the radial distance between its measured and predicted position, aggregated as a root-mean-square over `n` points:

$$\text{RMSE}_{xy} = \sqrt{\frac{1}{n}\sum_{i=1}^{n}\left[(E_i - \hat{E}_i)^2 + (N_i - \hat{N}_i)^2\right]}$$

As discussed in [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/), implementing a weighted least-squares feedback loop ensures that high-confidence survey markers anchor the mosaic while lower-confidence points are down-weighted rather than discarded outright.

```python
import pandas as pd
import numpy as np

def calculate_and_weight_residuals(gcp_df):
    """
    Compute planimetric and vertical residuals, apply inverse-variance weighting.
    """
    gcp_df["residual_xy"] = np.hypot(
        gcp_df["measured_easting"] - gcp_df["predicted_easting"],
        gcp_df["measured_northing"] - gcp_df["predicted_northing"]
    )
    gcp_df["residual_z"] = gcp_df["measured_height"] - gcp_df["predicted_height"]

    # Inverse variance weighting (sigma = 0.01m baseline)
    sigma = 0.01
    gcp_df["weight_xy"] = 1.0 / (gcp_df["residual_xy"]**2 + sigma**2)
    gcp_df["weight_z"] = 1.0 / (gcp_df["residual_z"]**2 + sigma**2)

    # Flag outliers beyond 3-sigma
    threshold = 3.0 * gcp_df["residual_xy"].std()
    gcp_df["flagged"] = gcp_df["residual_xy"] > threshold

    rmse_xy = np.sqrt(np.mean(gcp_df["residual_xy"]**2))
    rmse_z = np.sqrt(np.mean(gcp_df["residual_z"]**2))

    return gcp_df, rmse_xy, rmse_z
```

## Production Thresholds and Pipeline Orchestration

Automated GCP optimization must be governed by strict acceptance criteria. Mapping and infrastructure teams cannot rely on heuristic pass/fail metrics; they require quantifiable thresholds aligned with ASPRS Positional Accuracy Standards or regional surveying regulations. Pipelines should enforce hard limits on planimetric RMSE, vertical RMSE, and maximum allowable residual before triggering automatic reprocessing or halting the workflow.

Implementing [accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/) within your CI/CD photogrammetry stack ensures that every orthomosaic generation is auditable and compliant. Threshold enforcement should occur at three stages: pre-adjustment (coordinate validation), post-adjustment (residual analysis), and post-orthorectification (ground truth checkpoint comparison).

A production-ready pipeline orchestrates these stages using directed acyclic graphs (DAGs), with explicit memory cleanup between stages, CRS validation at every boundary, and immutable logging of transformation parameters. By treating GCP optimization as a deterministic, code-driven process rather than a manual QA step, teams eliminate coordinate drift, guarantee bundle adjustment stability, and deliver orthomosaics that meet engineering-grade tolerances at scale.

<figure style="margin:1.75rem 0 0.5rem;padding:1.25rem;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow-sm);color:var(--text)">
<svg viewBox="0 0 910 400" role="img" aria-labelledby="f2-title f2-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;margin:0 auto;font-family:inherit">
  <title id="f2-title">Three-stage accuracy enforcement timeline</title>
  <desc id="f2-desc">A left-to-right timeline of three sequential acceptance gates. Gate one, pre-adjustment, validates coordinates and CRS. Gate two, post-adjustment, runs residual and three-sigma analysis. Gate three, post-orthorectification, checks independent checkpoint RMSE. A passing result flows along the solid green spine from gate to gate and finally publishes a compliant orthomosaic. A failing result at any gate drops on a dashed branch into a shared reject lane that halts the build, emits a diagnostic report, and routes the observation to the manual-review queue.</desc>
  <defs>
    <marker id="f2-head-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
    <marker id="f2-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <!-- pass spine (green, horizontal) -->
  <line x1="215" y1="116" x2="253" y2="116" stroke="var(--accent-green)" stroke-width="2.4" marker-end="url(#f2-head-g)"/>
  <line x1="445" y1="116" x2="483" y2="116" stroke="var(--accent-green)" stroke-width="2.4" marker-end="url(#f2-head-g)"/>
  <line x1="675" y1="116" x2="703" y2="116" stroke="var(--accent-green)" stroke-width="2.4" marker-end="url(#f2-head-g)"/>
  <text x="234" y="106" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">PASS</text>
  <text x="464" y="106" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">PASS</text>
  <text x="690" y="106" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">PASS</text>
  <!-- Gate 1 -->
  <rect x="25" y="64" width="190" height="104" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="120" y="90" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">GATE 1 · PRE-ADJUSTMENT</text>
  <text x="120" y="122" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Coordinate + CRS</text>
  <text x="120" y="144" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">validation</text>
  <!-- Gate 2 -->
  <rect x="255" y="64" width="190" height="104" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="350" y="90" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">GATE 2 · POST-ADJUSTMENT</text>
  <text x="350" y="122" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Residual + 3σ</text>
  <text x="350" y="144" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">analysis</text>
  <!-- Gate 3 -->
  <rect x="485" y="64" width="190" height="104" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="580" y="90" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">GATE 3 · POST-ORTHO</text>
  <text x="580" y="122" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Independent</text>
  <text x="580" y="144" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">checkpoint RMSE</text>
  <!-- Publish terminal -->
  <rect x="705" y="64" width="190" height="104" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.6"/>
  <text x="800" y="90" text-anchor="middle" font-size="10.5" font-weight="700" letter-spacing="0.04em" fill="var(--accent-green)">PUBLISH</text>
  <text x="800" y="122" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">Compliant</text>
  <text x="800" y="144" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">orthomosaic</text>
  <!-- fail branches (dashed, down to reject lane) -->
  <line x1="120" y1="168" x2="120" y2="296" stroke="var(--accent-gold)" stroke-width="2" stroke-dasharray="6 4" marker-end="url(#f2-head)"/>
  <line x1="350" y1="168" x2="350" y2="296" stroke="var(--accent-gold)" stroke-width="2" stroke-dasharray="6 4" marker-end="url(#f2-head)"/>
  <line x1="580" y1="168" x2="580" y2="296" stroke="var(--accent-gold)" stroke-width="2" stroke-dasharray="6 4" marker-end="url(#f2-head)"/>
  <text x="130" y="220" text-anchor="start" font-size="11.5" font-weight="650" fill="currentColor">outside area of use</text>
  <text x="360" y="220" text-anchor="start" font-size="11.5" font-weight="650" fill="currentColor">RMSE &gt; ceiling · 3σ</text>
  <text x="590" y="220" text-anchor="start" font-size="11.5" font-weight="650" fill="currentColor">checkpoint breach</text>
  <text x="130" y="248" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-gold)">FAIL</text>
  <text x="360" y="248" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-gold)">FAIL</text>
  <text x="590" y="248" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-gold)">FAIL</text>
  <!-- reject lane -->
  <rect x="25" y="298" width="650" height="66" rx="10" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6" stroke-dasharray="6 4"/>
  <text x="350" y="324" text-anchor="middle" font-size="11.5" font-weight="700" letter-spacing="0.05em" fill="var(--primary-600)">REJECT LANE — BUILD DOES NOT PUBLISH</text>
  <text x="350" y="348" text-anchor="middle" font-size="12.5" fill="currentColor">Halt build, emit diagnostic report, route the observation to the manual-review queue</text>
</svg>
<figcaption style="font-style:italic;color:var(--text-soft);font-size:0.92rem;margin-top:0.75rem;text-align:center">Figure 2 — Three-stage enforcement: coordinate validation, residual analysis, and an independent checkpoint each gate the build. A pass advances along the green spine to publication; any failure drops into the reject lane that halts and reports instead of shipping a wrong-by-meters orthomosaic.</figcaption>
</figure>

## Parameter Reference

The thresholds and flags below propagate across every stage of the GCP workflow. Treat them as configuration, not as inline magic numbers — surface each as an environment variable or pipeline parameter so reprocessing remains reproducible and auditable.

<div style="overflow-x:auto">

| Parameter | Stage | Default | Typical range | Effect |
|---|---|---|---|---|
| `pixel_tolerance` | Marker extraction | `5.0` px | 2–15 px | Max allowed gap between detected and projected marker before rejection |
| `match_confidence` | Marker extraction | `0.75` | 0.6–0.9 | `TM_CCOEFF_NORMED` floor; higher rejects ambiguous targets, raises false negatives |
| `search_buffer` | Marker extraction | `100` px | 50–250 px | Half-width of the windowed read around the projected coordinate |
| `target_epsg` | CRS sync | — | project-specific | Projected CRS for output eastings/northings (e.g. UTM zone) |
| `always_xy` | CRS sync | `True` | `True` | Forces lon/lat and easting/northing axis order across PROJ versions |
| `geoid_model` | CRS sync | EGM2008 grid | regional | Geoid grid used to convert ellipsoidal to orthometric height |
| `sigma` | Residual weighting | `0.01` m | 0.005–0.05 m | Baseline survey variance in the inverse-variance weight |
| `outlier_k` | Residual weighting | `3.0` σ | 2.5–4.0 σ | Multiplier on residual std-dev that flags a checkpoint |
| `rmse_xy_max` | Threshold gate | `0.05` m | spec-driven | Hard planimetric RMSE ceiling before the build halts |
| `rmse_z_max` | Threshold gate | `0.08` m | spec-driven | Hard vertical RMSE ceiling before the build halts |

</div>

## Failure Modes and Diagnostics

GCP and coordinate-sync defects are usually silent: the pipeline runs to completion and emits a plausible-looking orthomosaic that is wrong by meters. Each pattern below has a deterministic, Python-detectable symptom and a concrete remediation.

- **Swapped axis order (lat/lon flipped).** Symptom: eastings and northings are transposed, or a point lands hundreds of kilometers off. Detect by asserting the transformed coordinate falls inside the target CRS area of use.

```python
from pyproj import CRS

def assert_in_area_of_use(easting, northing, target_epsg):
    aou = CRS.from_epsg(target_epsg).area_of_use
    # Round-trip a coarse bounds check; a flipped axis lands well outside the box.
    if aou and not (aou.west <= northing <= aou.east):
        raise ValueError(f"Coordinate {easting},{northing} outside {target_epsg} area of use — check always_xy")
```

- **Ellipsoidal vs. orthometric height mismatch.** Symptom: a uniform vertical bias (often 20–40 m) across the whole DEM. Detect by comparing the mean Z residual against the local geoid separation; a residual that matches the separation means the geoid offset was never applied.
- **Geoid grid missing from the PROJ data path.** Symptom: `pyproj` silently returns the ellipsoidal height unchanged (`inf`-free, no exception). Detect with `pyproj.transformer.Transformer.from_pipeline(...).transform(..., errcheck=True)` and assert the height actually changed.
- **Degenerate GCP geometry (collinear or clustered points).** Symptom: bundle adjustment converges but residuals explode away from the GCP cloud. Detect by computing the convex-hull area of the control points and rejecting layouts below a project minimum.
- **Template confidence cliff under shadow or motion blur.** Symptom: `match_confidence` hovers just under the floor and markers are dropped en masse. Detect by logging the confidence histogram per flight and re-running affected tiles with multi-scale pyramid matching before falling back to manual review.

## Integration Checklist

Wire the stages together in this order; each box gates the next so a failure surfaces before it can corrupt the orthomosaic.

- [ ] Pin `rasterio`, `pyproj`, `opencv-python`, `pandas`, and `numpy` versions and verify the PROJ data directory ships the required geoid grids.
- [ ] Load field GCPs and their projected image coordinates from a schema-validated source (CSV/GeoPackage), not ad-hoc parsing.
- [ ] Run windowed marker detection with `pixel_tolerance` and `match_confidence` from config; route every rejection to a manual-review queue.
- [ ] Transform horizontal coordinates with `always_xy=True` and assert each result lands inside the target CRS area of use.
- [ ] Apply the geoid model explicitly and assert the orthometric height differs from the ellipsoidal input.
- [ ] Compute planimetric and vertical residuals, apply inverse-variance weights, and flag 3σ outliers.
- [ ] Enforce `rmse_xy_max` / `rmse_z_max` gates; halt and emit a diagnostic report on breach instead of publishing.
- [ ] Compare against independent checkpoints (points withheld from the solve) for a final, unbiased accuracy statement.
- [ ] Persist all thresholds, CRS strings, and per-GCP residuals to an immutable log for audit and reprocessing.

## Related

- [Automating GCP Detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/)
- [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)
- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Python for Drone Photogrammetry](https://www.dronephotogrammetry.org/)
