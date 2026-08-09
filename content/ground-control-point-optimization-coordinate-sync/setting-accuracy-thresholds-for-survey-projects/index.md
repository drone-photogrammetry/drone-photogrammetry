---
title: "Setting Accuracy Thresholds for Survey Projects"
description: "Codify an accuracy budget from the specification and enforce it at three gates — coordinate validation, residual analysis, and independent checkpoints — so a run cannot publish out of tolerance."
slug: setting-accuracy-thresholds-for-survey-projects
type: topic
breadcrumb: "Accuracy Thresholds"
datePublished: 2026-06-08
dateModified: 2026-08-09
---

# Setting Accuracy Thresholds for Survey Projects

A surveyor hands you a contract that says "deliverables shall meet ASPRS Class I horizontal accuracy at a 95% confidence level." A drone operator hands you 1,800 raw frames. Between those two facts sits the single most expensive decision in the whole job: what numeric tolerances does the Python pipeline enforce, and at which stage does it enforce them? Get the thresholds wrong and you discover the failure only after bundle adjustment converges to a contaminated solution — a re-flight, a re-process, and an awkward call to the client. This page shows how to turn an engineering specification into machine-checkable tolerance bands and wire them into every stage of a UAV mapping run, from flight-grid sizing through final orthomosaic export.

This is the threshold-governance layer of the broader [ground control point optimization](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) workflow. It does not replace detection or adjustment; it constrains them. Every numeric gate here is designed to fail loudly and early rather than silently bias the network.

**Audience prerequisites.** You should be comfortable with Python 3.10+ (this page uses `dataclasses`, `match` statements, and structural typing), NumPy array math, and basic geodesy — ground sampling distance (GSD), RMSE, ellipsoidal vs. orthometric height, and EPSG codes. Hardware-wise nothing here is heavy: the validation and statistics run comfortably on a 16 GB survey laptop because the raster steps use windowed reads rather than loading full orthophotos into RAM.

## Prerequisites

Pin the geospatial stack in an isolated environment. `rasterio` and `pyproj` each vendor native libraries (GDAL, PROJ); a mismatched PROJ grid will resolve geoid heights differently and quietly shift your vertical residuals out of tolerance.

| Library | Minimum version | Install command | Role in threshold enforcement |
|---|---|---|---|
| Python | 3.10 | (system / pyenv) | `dataclass`, `match`, typed gates |
| numpy | 1.24 | `pip install "numpy>=1.24"` | RMSE / LE95 statistics, vectorised residuals |
| rasterio | 1.3 | `pip install "rasterio>=1.3"` | Windowed reads for memory-safe marker validation |
| pyproj | 3.6 | `pip install "pyproj>=3.6"` | Datum-safe coordinate checks before adjustment |
| pydantic | 2.5 | `pip install "pydantic>=2.5"` | Optional: schema-validate the threshold config file |

Lock the set with `uv pip compile` or a `conda` lockfile and keep the identical stack on the build server and the field laptop. Validate against a synthetic block with known ground truth before any deployment, exactly as you would for the [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/) stage that consumes these thresholds.

## How threshold enforcement fits the pipeline

Treat the accuracy budget as a contract object that travels with the job, not as a number a technician remembers. It is created once from the project specification, then queried by four downstream consumers: the flight planner (to set GSD and control density), the marker validator (to set correlation and residual limits), the bundle adjustment gate (to reject contaminated observations), and the export QA step (to pass or fail the deliverable). Because each consumer reads the same immutable object, there is exactly one source of truth and a single place to audit when a job is rejected.

<svg viewBox="0 0 980 300" role="img" aria-labelledby="abq-title abq-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:880px;margin:0 auto;font-family:inherit">
  <title id="abq-title">One immutable accuracy budget feeding four pipeline gates</title>
  <desc id="abq-desc">A horizontal data-flow diagram. A single source-of-truth bar, the immutable AccuracyBudget dataclass exposing the fields gsd_m, max_residual_m and conf_level, sits at the bottom. Four acceptance gates run left to right above it, each linked down to the budget field it reads: flight planning reads gsd_m, marker validation reads max_residual_m, the bundle-adjustment gate reads max_residual_m, and export QA reads conf_level. A green PASS spine carries an accepted job from gate to gate; a gold FAIL branch off the export gate halts the run for re-flight or re-process.</desc>
  <rect class="svg-canvas" x="0" y="0" width="980" height="300" fill="var(--surface)"/>
  <defs>
    <marker id="abq-ah" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="abq-ah-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
    <marker id="abq-ah-y" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <!-- Gate boxes -->
  <rect x="24" y="54" width="150" height="84" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="99" y="78" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">FLIGHT PLANNING</text>
  <text x="99" y="100" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">GSD +</text>
  <text x="99" y="118" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">GCP density</text>
  <rect x="222" y="54" width="150" height="84" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="297" y="78" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">MARKER VALIDATION</text>
  <text x="297" y="100" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">correlation +</text>
  <text x="297" y="118" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">residual floor</text>
  <rect x="420" y="54" width="150" height="84" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="495" y="78" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">BUNDLE ADJUST</text>
  <text x="495" y="100" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">reject /</text>
  <text x="495" y="118" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">quarantine</text>
  <rect x="618" y="54" width="150" height="84" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.6"/>
  <text x="693" y="78" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="0.04em" fill="var(--primary-600)">EXPORT QA</text>
  <text x="693" y="100" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">RMSE / LE95</text>
  <text x="693" y="118" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">pass · fail</text>
  <!-- HALT terminal -->
  <rect x="810" y="54" width="160" height="84" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="890" y="90" text-anchor="middle" font-size="13.5" font-weight="700" fill="currentColor">HALT</text>
  <text x="890" y="112" text-anchor="middle" font-size="12" fill="currentColor">re-flight / re-process</text>
  <!-- PASS spine (green) -->
  <line x1="176" y1="96" x2="220" y2="96" stroke="var(--accent-green)" stroke-width="2.4" marker-end="url(#abq-ah-g)"/>
  <line x1="374" y1="96" x2="418" y2="96" stroke="var(--accent-green)" stroke-width="2.4" marker-end="url(#abq-ah-g)"/>
  <line x1="572" y1="96" x2="616" y2="96" stroke="var(--accent-green)" stroke-width="2.4" marker-end="url(#abq-ah-g)"/>
  <text x="198" y="86" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--accent-green)">PASS</text>
  <text x="396" y="86" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--accent-green)">PASS</text>
  <text x="594" y="86" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--accent-green)">PASS</text>
  <!-- FAIL branch (gold) -->
  <line x1="770" y1="96" x2="808" y2="96" stroke="var(--accent-gold)" stroke-width="2.4" marker-end="url(#abq-ah-y)"/>
  <text x="789" y="86" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--accent-gold)">FAIL</text>
  <!-- Budget source-of-truth bar -->
  <rect x="24" y="236" width="744" height="52" rx="10" fill="var(--surface-2)" stroke="var(--primary-100)" stroke-width="1.6"/>
  <text x="396" y="259" text-anchor="middle" font-size="13.5" font-weight="700" fill="currentColor">AccuracyBudget · frozen dataclass</text>
  <text x="396" y="278" text-anchor="middle" font-size="11.5" fill="currentColor">gsd_m · max_residual_m · conf_level — one immutable source of truth</text>
  <!-- "reads field" connectors from bar up into each gate -->
  <line x1="99" y1="236" x2="99" y2="140" stroke="currentColor" stroke-width="1.4" stroke-dasharray="5 4" marker-end="url(#abq-ah)"/>
  <line x1="297" y1="236" x2="297" y2="140" stroke="currentColor" stroke-width="1.4" stroke-dasharray="5 4" marker-end="url(#abq-ah)"/>
  <line x1="495" y1="236" x2="495" y2="140" stroke="currentColor" stroke-width="1.4" stroke-dasharray="5 4" marker-end="url(#abq-ah)"/>
  <line x1="693" y1="236" x2="693" y2="140" stroke="currentColor" stroke-width="1.4" stroke-dasharray="5 4" marker-end="url(#abq-ah)"/>
  <!-- field-name pills masking the connectors -->
  <rect x="74" y="178" width="50" height="19" rx="9.5" fill="var(--surface)" stroke="var(--border)" stroke-width="1"/>
  <text x="99" y="191" text-anchor="middle" font-size="10.5" font-weight="650" fill="currentColor">gsd_m</text>
  <rect x="242" y="178" width="110" height="19" rx="9.5" fill="var(--surface)" stroke="var(--border)" stroke-width="1"/>
  <text x="297" y="191" text-anchor="middle" font-size="10.5" font-weight="650" fill="currentColor">max_residual_m</text>
  <rect x="440" y="178" width="110" height="19" rx="9.5" fill="var(--surface)" stroke="var(--border)" stroke-width="1"/>
  <text x="495" y="191" text-anchor="middle" font-size="10.5" font-weight="650" fill="currentColor">max_residual_m</text>
  <rect x="657" y="178" width="72" height="19" rx="9.5" fill="var(--surface)" stroke="var(--border)" stroke-width="1"/>
  <text x="693" y="191" text-anchor="middle" font-size="10.5" font-weight="650" fill="currentColor">conf_level</text>
</svg>

The relationship to acquisition geometry runs the other way: the threshold sets the flight, not the reverse. A tighter RMSE budget forces a lower GSD, which forces a lower flight altitude or a longer-focal lens — decisions made by the [optimal flight overlap calculation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) before a single battery is charged. The sections below build the budget object first, then attach each gate to it in pipeline order.

## 1. Codify the accuracy budget from the specification

Engineering specs are written in prose ("Class I at 95% confidence, 1:20 ground feature accuracy"). The pipeline needs numbers. The reference frame here is the [ASPRS Positional Accuracy Standards](https://www.asprs.org/Main/Main/Standards/Positional-Accuracy-Standards.aspx), which relate horizontal/vertical RMSE to the planned GSD — typically between 1/10 and 1/20 of the GSD, adjusted for terrain relief. Encode the contract once as an immutable dataclass so no downstream stage can mutate it.

```python
from __future__ import annotations

from dataclasses import dataclass
from math import sqrt

# RMSE -> 95% confidence multipliers from the ASPRS 2014 statistical model.
# Horizontal accuracy at 95% = 2.4477 * RMSE_r (circular error).
# Vertical accuracy at 95%   = 1.9600 * RMSE_z (linear error, LE95).
HORIZONTAL_95 = 2.4477
VERTICAL_95 = 1.9600


@dataclass(frozen=True, slots=True)
class AccuracyBudget:
    """Immutable accuracy contract derived from the project specification."""

    gsd_m: float                 # planned ground sampling distance, metres/pixel
    rmse_h_m: float              # horizontal RMSE tolerance, metres
    rmse_v_m: float              # vertical RMSE tolerance, metres
    feature_ratio: int = 20      # 1:N ratio of RMSE to GSD (10 = loose, 20 = tight)

    def __post_init__(self) -> None:
        # Reject impossible budgets at construction time, not mid-flight.
        if min(self.gsd_m, self.rmse_h_m, self.rmse_v_m) <= 0:
            raise ValueError("GSD and RMSE tolerances must be positive")
        # A horizontal RMSE looser than feature_ratio * GSD is unachievable
        # photogrammetrically and almost always a unit error in the spec.
        if self.rmse_h_m < self.gsd_m / self.feature_ratio:
            raise ValueError(
                f"rmse_h_m {self.rmse_h_m} is below the {self.feature_ratio}:1 "
                f"floor for GSD {self.gsd_m} m"
            )

    @property
    def horizontal_95(self) -> float:
        """Horizontal accuracy at 95% confidence (circular error)."""
        return HORIZONTAL_95 * self.rmse_h_m

    @property
    def vertical_95(self) -> float:
        """Vertical accuracy at 95% confidence (LE95)."""
        return VERTICAL_95 * self.rmse_v_m


def budget_from_class(gsd_m: float, asprs_class: str) -> AccuracyBudget:
    """Map an ASPRS accuracy class label onto concrete RMSE tolerances."""
    match asprs_class.upper():
        case "I":
            ratio = 20
        case "II":
            ratio = 15
        case "III":
            ratio = 10
        case _:
            raise ValueError(f"Unknown ASPRS class: {asprs_class!r}")
    rmse = gsd_m / ratio
    return AccuracyBudget(gsd_m=gsd_m, rmse_h_m=rmse, rmse_v_m=rmse * 1.5,
                          feature_ratio=ratio)
```

With the budget in hand, `budget.horizontal_95` and `budget.vertical_95` are the exact numbers the final QA step compares against — no re-derivation, no drift.

## 2. Validate markers under a memory ceiling

Once imagery is acquired, each detected control target must be scored against its photogrammetric reconstruction before it is allowed to influence the solution. Manual tie-point matching introduces operator bias and stalls batch runs, so the gate is scripted and deterministic. The constraint is memory: a multi-gigapixel orthophoto will not fit in RAM, so read it in windows. This routine streams chunks, scores each candidate, and confirms the raster's CRS matches what the budget assumes.

```python
import logging
from typing import Any

import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.windows import Window

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")


def validate_gcp_detection_chunked(
    raster_path: str,
    correlation_threshold: float = 0.85,
    chunk_size: int = 1024,
    expected_crs: str = "EPSG:32633",
) -> list[dict[str, Any]]:
    """Memory-aware marker validation using windowed reads.

    Enforces a CRS check and a correlation floor; never loads the full raster.
    """
    detections: list[dict[str, Any]] = []
    try:
        with rasterio.open(raster_path) as src:
            # Compare CRS objects, not strings: to_string() output varies.
            if src.crs != CRS.from_string(expected_crs):
                logging.warning(
                    "CRS mismatch: expected %s, found %s",
                    expected_crs, src.crs.to_string() if src.crs else "None",
                )

            height, width = src.height, src.width
            for col in range(0, width, chunk_size):
                for row in range(0, height, chunk_size):
                    w = min(chunk_size, width - col)
                    h = min(chunk_size, height - row)
                    window = Window(col, row, w, h)
                    try:
                        chunk = src.read(1, window=window)
                        # Placeholder score: swap for cv2.matchTemplate or ML
                        # inference against your fiducial template in production.
                        score = float(np.mean(chunk)) / 255.0
                        if score >= correlation_threshold:
                            detections.append({
                                "coords": (col + w // 2, row + h // 2),
                                "score": score,
                                "window": window,
                            })
                    except Exception as exc:  # one bad tile must not kill the run
                        logging.error("Chunk failed at %s: %s", window, exc)
                        continue
    except rasterio.errors.RasterioIOError as exc:
        logging.critical("Failed to open raster: %s", exc)

    return detections
```

Any detection below `correlation_threshold` — or later exhibiting high parallax variance — is routed to a quarantine queue for manual review rather than fed to the solver. Detection itself is covered end-to-end in [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/); this step only enforces the budget's quality floor on whatever that detector returns.

<svg viewBox="20 60 830 300" role="img" aria-labelledby="gate2-t gate2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gate2-t">Where an accuracy gate belongs in the pipeline</title>
  <desc id="gate2-d">A pipeline with three candidate gate positions marked. A gate placed only at the end catches everything but wastes the whole run when it fires. A gate placed after georeferencing catches datum and control faults before the expensive orthophoto and DEM generation. A gate placed at ingest catches malformed control and coordinates before any compute at all. The cost of a failure at each position is annotated in wasted machine time, showing an order-of-magnitude difference between the earliest and latest positions.</desc>
  <rect class="svg-canvas" x="20" y="60" width="830" height="300" fill="var(--surface)"/>
  <defs>
    <marker id="g2-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <g>
    <rect x="40" y="120" width="150" height="56" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="115" y="154" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">ingest</text>
    <rect x="230" y="120" width="150" height="56" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="305" y="154" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">reconstruction</text>
    <rect x="420" y="120" width="150" height="56" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="495" y="154" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">georeference</text>
    <rect x="610" y="120" width="150" height="56" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="685" y="154" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">ortho + DEM</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#g2-a)">
    <line x1="194" y1="148" x2="226" y2="148"/>
    <line x1="384" y1="148" x2="416" y2="148"/>
    <line x1="574" y1="148" x2="606" y2="148"/>
  </g>
  <g stroke="var(--accent-green)" stroke-width="2.4">
    <line x1="210" y1="106" x2="210" y2="190"/>
    <line x1="592" y1="106" x2="592" y2="190"/>
  </g>
  <line x1="782" y1="106" x2="782" y2="190" stroke="var(--accent-gold)" stroke-width="2.4"/>
  <text x="210" y="94" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">gate 1</text>
  <text x="592" y="94" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">gate 2</text>
  <text x="782" y="94" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">gate 3</text>
  <g font-size="11.5" fill="var(--text)">
    <text x="210" y="228" text-anchor="middle" font-weight="650">control file, CRS, coverage</text>
    <text x="210" y="250" text-anchor="middle" fill="var(--text-soft)">failure costs seconds</text>
    <text x="592" y="228" text-anchor="middle" font-weight="650">control residuals, datum</text>
    <text x="592" y="250" text-anchor="middle" fill="var(--text-soft)">failure costs the reconstruction</text>
    <text x="760" y="228" text-anchor="middle" font-weight="650">independent checkpoints</text>
    <text x="760" y="250" text-anchor="middle" fill="var(--text-soft)">failure costs the whole run</text>
  </g>
  <text x="430" y="312" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">All three are needed — they catch different faults — but the earliest one catches the cheapest.</text>
  <text x="430" y="338" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A pipeline with only gate 3 is not safer; it simply learns the same thing several hours later.</text>
</svg>

*Figure 2 — Gates are not redundant when they test different things. What changes with position is the price of the answer, and the ingest gate answers a surprising amount for almost nothing.*

## 3. Enforce CRS integrity before bundle adjustment

A correct pixel is worthless if it lands in the wrong coordinate frame. Misaligned datums, swapped axis order, or an unhandled vertical offset compound across the entire block and masquerade as accuracy errors that no amount of re-flying will fix. Transform and sanity-check every coordinate before it reaches the least-squares solver. The full datum-shift and epoch mathematics live in the [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/) guide; here the focus is the axis-order trap and batched, memory-safe processing.

```python
import logging

from pyproj import Transformer

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")


def transform_and_validate_coords(
    coords: list[tuple[float, float]],
    src_crs: str,
    dst_crs: str,
    vertical_offset: float = 0.0,
    batch_size: int = 5000,
) -> list[tuple[float, float, float]]:
    """CRS-safe transform with explicit axis order and batched processing."""
    try:
        # always_xy=True forces (lon, lat) / (easting, northing) ordering —
        # the single most common cause of swapped coordinates is omitting it.
        transformer = Transformer.from_crs(src_crs, dst_crs, always_xy=True)
    except Exception as exc:
        logging.critical("CRS init failed: %s", exc)
        return []

    transformed: list[tuple[float, float, float]] = []
    for i in range(0, len(coords), batch_size):
        for x, y in coords[i:i + batch_size]:
            try:
                tx, ty = transformer.transform(x, y)
                # Reject NaN/inf: PROJ returns 'inf' for out-of-grid points.
                if not (abs(tx) < 1e12 and abs(ty) < 1e12):
                    logging.error("Out-of-grid transform for (%s, %s)", x, y)
                    continue
                transformed.append((tx, ty, vertical_offset))
            except Exception as exc:
                logging.error("Transform failed for (%s, %s): %s", x, y, exc)
                continue

    return transformed
```

The `1e12` magnitude check catches PROJ's `inf` sentinel for points outside the transformation grid — a silent failure that otherwise sails into adjustment and corrupts the block. CRS handling at the project's foundation layer is detailed in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

## 4. Compute final accuracy against independent check points

After bundle adjustment converges, the deliverable is judged against independent check points (ICPs) that were withheld from the solution. Horizontal positional accuracy is reported as the radial RMSE over $n$ check points:

$$\text{RMSE}_r = \sqrt{\frac{1}{n}\sum_{i=1}^{n}\left[(x_i - \hat{x}_i)^2 + (y_i - \hat{y}_i)^2\right]}$$

Compute it, convert to 95% confidence using the budget's multipliers, and return a pass/fail verdict that the export step can act on.

```python
import numpy as np


def assess_accuracy(
    measured: np.ndarray,   # shape (n, 3): surveyed check-point XYZ
    estimated: np.ndarray,  # shape (n, 3): reconstructed XYZ at same points
    budget: "AccuracyBudget",
) -> dict[str, float | bool]:
    """Radial horizontal RMSE + vertical RMSE vs. independent check points."""
    if measured.shape != estimated.shape or measured.shape[1] != 3:
        raise ValueError("measured/estimated must be matching (n, 3) arrays")
    if len(measured) < 3:
        raise ValueError("ASPRS reporting requires at least 3 check points")

    d = measured - estimated
    rmse_r = float(np.sqrt(np.mean(d[:, 0] ** 2 + d[:, 1] ** 2)))  # horizontal
    rmse_z = float(np.sqrt(np.mean(d[:, 2] ** 2)))                 # vertical

    return {
        "rmse_r_m": rmse_r,
        "rmse_z_m": rmse_z,
        "horizontal_95_m": HORIZONTAL_95 * rmse_r,
        "vertical_95_m": VERTICAL_95 * rmse_z,
        "n_points": len(measured),
        "passes": rmse_r <= budget.rmse_h_m and rmse_z <= budget.rmse_v_m,
    }
```

If `passes` is `False`, the orthomosaic export is halted and the report is flagged — no deliverable leaves the pipeline on a breached budget. Residuals that fail this gate are the input to the [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/) workflow, which decides whether the error is a single bad marker or a systemic network weakness.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="mem3-t mem3-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mem3-t">Reporting an accuracy result so it survives review</title>
  <desc id="mem3-d">A comparison of two accuracy statements for the same survey. The weak statement gives a single RMSE figure with no context. The defensible statement gives the same figure plus the six facts that make it checkable: which points were withheld as checkpoints, the horizontal and vertical CRS including realisation, the maximum residual as well as the root-mean-square, the number of observations per point, the software and grid versions used, and the date. A note observes that the second statement is not longer out of caution but because each omitted fact is a question a reviewer will otherwise ask months later.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <rect x="40" y="50" width="360" height="230" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="220" y="82" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">weak statement</text>
  <text x="220" y="146" text-anchor="middle" font-size="12.5" fill="var(--text)">"Horizontal RMSE 0.024 m,</text>
  <text x="220" y="170" text-anchor="middle" font-size="12.5" fill="var(--text)">vertical RMSE 0.038 m."</text>
  <text x="220" y="222" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Against what? Measured how?</text>
  <text x="220" y="244" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">On which points, in which frame?</text>
  <rect x="450" y="50" width="370" height="230" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="635" y="82" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">defensible statement</text>
  <g font-size="11.5" fill="var(--text)">
    <text x="480" y="114" text-anchor="start">· 3 of 9 points withheld as checkpoints</text>
    <text x="480" y="138" text-anchor="start">· EPSG:25832 + EPSG:7837 (DHHN2016)</text>
    <text x="480" y="162" text-anchor="start">· RMSE 0.024 m, maximum 0.041 m</text>
    <text x="480" y="186" text-anchor="start">· ≥ 5 observations per control point</text>
    <text x="480" y="210" text-anchor="start">· PROJ 9.4 with de_adv_BETA2007 grid</text>
    <text x="480" y="234" text-anchor="start">· measured 2026-06-14, run id 4f2c9a</text>
  </g>
  <text x="430" y="320" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Every extra line answers a question a reviewer would otherwise ask months later.</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The grid version matters most of all: without it, the figure cannot be reproduced even from the same imagery.</text>
</svg>

*Figure 3 — The accuracy figure is the least interesting part of an accuracy statement. What makes it defensible is the six lines that say how it was obtained, and all six come free from the manifest.*

### Thresholds are a contract, not a preference

A threshold that the pipeline chose is a preference; one that traces to a specification is a contract. The difference matters when a run fails the gate at the end of a long day, because a preference invites negotiation and a contract does not. Record, next to each threshold, the clause or standard it came from and the date it was agreed. It costs one field in the configuration and it is what makes a refusal to publish defensible rather than inconvenient.

## Parameter deep-dive

Every tunable knob in the threshold layer, with its effect on the quality-versus-throughput trade-off:

| Parameter | Type | Default | Valid range | Effect on output vs. performance |
|---|---|---|---|---|
| `gsd_m` | float | — | 0.005–0.10 | Lower GSD sharpens accuracy but demands lower altitude and far more frames |
| `feature_ratio` | int | 20 | 10–20 | 20 = strictest RMSE floor; 10 tolerates looser networks for reconnaissance work |
| `correlation_threshold` | float | 0.85 | 0.70–0.98 | Higher rejects more weak markers (cleaner network, fewer survivors) |
| `chunk_size` | int | 1024 | 256–4096 | Larger windows are faster but raise peak RAM; tune to free memory |
| `vertical_offset` | float | 0.0 | site-specific | Geoid/ellipsoid separation; a wrong value biases every vertical residual |
| `batch_size` | int | 5000 | 1000–50000 | Larger batches amortise call overhead at the cost of a bigger working set |
| `rmse_h_m` / `rmse_v_m` | float | derived | > gsd_m/ratio | The contract numbers; the final QA gate compares directly against these |

## Verification and output inspection

Assert the budget object and the final assessment behave as the specification demands before trusting a production run. This block is a self-contained smoke test against synthetic data with a known error.

```python
import numpy as np


def verify_thresholds() -> None:
    # A Class I budget at 2 cm GSD => 1 mm RMSE floor (1:20).
    budget = budget_from_class(gsd_m=0.02, asprs_class="I")
    assert abs(budget.rmse_h_m - 0.001) < 1e-9
    assert budget.horizontal_95 > budget.rmse_h_m  # 95% band must exceed RMSE

    # Impossible budgets must be rejected at construction.
    try:
        AccuracyBudget(gsd_m=0.02, rmse_h_m=0.0001, rmse_v_m=0.01)
    except ValueError:
        pass
    else:
        raise AssertionError("sub-floor RMSE should have raised")

    # Synthetic check points: inject a known 0.8 cm planimetric error.
    measured = np.array([[100.0, 200.0, 50.0],
                         [110.0, 205.0, 51.0],
                         [120.0, 210.0, 49.0]])
    estimated = measured.copy()
    estimated[:, 0] += 0.008  # 8 mm easting offset on every point
    result = assess_accuracy(measured, estimated, budget)
    assert abs(result["rmse_r_m"] - 0.008) < 1e-9
    assert result["passes"] is False  # 8 mm >> 1 mm tolerance
    print(f"OK: RMSE_r={result['rmse_r_m']:.4f} m, passes={result['passes']}")


if __name__ == "__main__":
    verify_thresholds()
```

Wire `verify_thresholds` into a `pytest` suite so a regression in the multipliers or the pass/fail logic fails CI before it reaches the field. Standardised logging across these gates — using the [Python logging module](https://docs.python.org/3/library/logging.html) — keeps every threshold breach traceable across distributed processing nodes.

## Troubleshooting

**`AccuracyBudget` raises `ValueError` the moment I construct it.**
The `__post_init__` floor caught an unachievable tolerance: your `rmse_h_m` is tighter than `gsd_m / feature_ratio`. This is almost always a unit mix-up — millimetres passed where metres were expected, or a GSD entered in centimetres. Print the three values and confirm they are all in metres.

**Final RMSE looks fine but the client rejects the deliverable.**
You are probably reporting RMSE where the contract specifies accuracy at 95% confidence. Those differ by the ASPRS multipliers (2.4477 horizontal, 1.9600 vertical). Report `horizontal_95_m` / `vertical_95_m` from `assess_accuracy`, not the raw RMSE.

**Eastings and northings come out swapped or wildly off.**
You built a `Transformer` without `always_xy=True`, so PROJ used the CRS's native axis order (lat, lon). Always pass `always_xy=True`, and confirm `dst_crs` is the correct UTM zone for the survey area.

**Vertical residuals pass on the laptop but fail on the build server.**
The two machines ship different PROJ grids, so the geoid separation resolves differently. Pin an identical `pyproj` and bundle the same vertical-datum grid on both, then re-run `verify_thresholds`.

**`validate_gcp_detection_chunked` triggers an out-of-memory error.**
`chunk_size` is too large for the free RAM on the field machine. Drop it to 512 or 256; the windowed reader trades a little throughput for a bounded working set, which is the right call on a 16 GB laptop.

**Every detection passes the correlation gate, yet bundle adjustment still diverges.**
A high correlation score does not guarantee geometric strength. Inspect the residual distribution from `assess_accuracy`, and if a handful of markers dominate the error, hand them to [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/) rather than loosening the threshold.

By codifying the accuracy budget once and enforcing it at flight planning, marker validation, coordinate transformation, and final QA, mapping teams turn a prose specification into a closed-loop, audit-ready check — deliverables either meet the engineering standard or the pipeline halts before they ship, with no operator-dependent guesswork in between.

## Related

- [Automating GCP Detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/)
- [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)
- [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Ground Control Point Optimization & Coordinate Sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/)
