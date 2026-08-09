---
title: "Core Photogrammetry Fundamentals for Python Pipelines"
description: "The deterministic backbone of a UAV mapping pipeline in Python: schema-enforced ingestion, flight-geometry validation, explicit CRS and vertical-datum handling, and resource-aware orchestration of OpenDroneMap."
slug: core-photogrammetry-fundamentals-for-python-pipelines
type: overview
breadcrumb: "Fundamentals"
datePublished: 2026-05-18
dateModified: 2026-08-09
---

# Core Photogrammetry Fundamentals for Python Pipelines

Production-grade UAV mapping requires treating photogrammetry as a deterministic software engineering discipline rather than a black-box operation. Engineering reliable orthomosaic and 3D reconstruction workflows demands strict data schemas, explicit geospatial alignment, and automated resource controls. When surveying teams and GIS developers implement core photogrammetry fundamentals in Python, they eliminate silent georeferencing shifts, prevent out-of-memory failures during dense matching, and establish reproducible directed acyclic graphs (DAGs) that scale from single-mission surveys to enterprise fleet operations. This guide walks the full reconstruction pipeline stage by stage — ingestion, geometric validation, spatial reference enforcement, and orchestration — and links each stage to the in-depth implementation page that covers it.

Python is the correct automation layer for this work because the entire geospatial toolchain — `pyproj`, GDAL, `rasterio`, `shapely`, `numpy`, and the OpenDroneMap (ODM) job API — exposes first-class Python bindings. That lets a single orchestrator validate inputs, transform coordinates, cap memory, and assert output quality without shelling out to disconnected GUI tools. The result is a pipeline whose every run is a function of its inputs: same imagery, same configuration, same orthomosaic, byte-comparable across machines.

<svg viewBox="0 0 760 540" role="img" aria-label="The core photogrammetry pipeline as a directed acyclic graph: UAV imagery and RTK/IMU logs flow into deterministic ingestion, then a flight-geometry validation gate routes failures to a re-flight queue and passes onward through CRS and vertical-datum enforcement, resource-aware orchestration, and finally orthomosaic, DSM, and point-cloud outputs." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>Deterministic photogrammetry pipeline DAG</title>
  <desc>A top-down flowchart. Each stage validates its inputs before the next begins: ingestion, a flight-geometry decision gate that branches to a re-flight queue on failure, CRS and vertical-datum enforcement, resource-aware orchestration, and the final reconstruction products.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="540" fill="var(--surface)"/>
  <defs>
    <marker id="dpf1-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.55" marker-end="url(#dpf1-arrow)">
    <path d="M250,74 L250,108"/>
    <path d="M250,164 L250,184"/>
    <path d="M250,286 L250,316"/>
    <path d="M250,372 L250,396"/>
    <path d="M250,452 L250,476"/>
    <path d="M396,236 L468,236"/>
  </g>
  <!-- A -->
  <rect x="100" y="24" width="300" height="50" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="54" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">UAV imagery + RTK / IMU logs</text>
  <!-- B -->
  <rect x="100" y="110" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="132" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Deterministic ingestion</text>
  <text x="250" y="150" text-anchor="middle" font-size="12" fill="var(--muted)">schema · lazy EXIF scan</text>
  <!-- Decision -->
  <polygon points="250,186 396,236 250,286 104,236" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="250" y="231" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Flight geometry valid?</text>
  <text x="250" y="249" text-anchor="middle" font-size="12" fill="var(--primary-700)">overlap ≥ 75% / 70%</text>
  <!-- Fail branch -->
  <rect x="470" y="210" width="250" height="52" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="595" y="232" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Re-flight / manual review</text>
  <text x="595" y="250" text-anchor="middle" font-size="12" fill="var(--muted)">queue</text>
  <text x="432" y="227" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text-soft)">fail</text>
  <text x="263" y="305" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--primary-700)">pass</text>
  <!-- D -->
  <rect x="100" y="318" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="340" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">CRS + datum enforcement</text>
  <text x="250" y="358" text-anchor="middle" font-size="12" fill="var(--muted)">pyproj · GDAL</text>
  <!-- E -->
  <rect x="100" y="398" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="420" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Resource-aware orchestration</text>
  <text x="250" y="438" text-anchor="middle" font-size="12" fill="var(--muted)">ODM · memory caps · chunking</text>
  <!-- F -->
  <rect x="100" y="478" width="300" height="50" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="250" y="508" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Orthomosaic · DSM · point cloud</text>
</svg>

*Figure 1 — The core pipeline as a deterministic DAG: each stage validates its inputs before the next begins, so failures surface early instead of corrupting downstream reconstruction.*

The four stages below map one-to-one onto that diagram. Two adjacent topic areas extend this foundation: [automated image alignment and feature matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/) takes over once geometry is validated and bundle adjustment begins, and [ground control point optimization](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) tightens the absolute accuracy of the georeferenced outputs this pipeline produces.

## Deterministic Data Ingestion & Schema Enforcement

Before any structure-from-motion (SfM) algorithm executes, the ingestion layer must enforce predictable file organization and metadata extraction. UAV payloads generate heterogeneous outputs: primary RGB/multispectral frames, RTK/PPK position logs, IMU telemetry, and occasionally auxiliary thermal or LiDAR bands. Ad-hoc directory scraping introduces race conditions, path resolution failures, and unpredictable memory spikes in distributed environments. Establishing a [batch processing structure for drone imagery](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) ensures downstream Python workers can resolve image paths, parse EXIF headers, and queue tasks without blocking I/O threads.

Production pipelines bypass full-directory scans by leveraging generator-based file iterators and memory-mapped access to read only the required byte ranges for GPS tags and camera calibration parameters. This lazy ingestion pattern prevents RAM exhaustion when processing multi-mission datasets exceeding 100 GB. The critical detail is that EXIF GPS coordinates are stored as degrees-minutes-seconds (DMS) rational triples, not decimal scalars — extracting them without explicit conversion is the single most common source of imagery that lands "in the ocean" off the coast of Africa at coordinate (0, 0).

```python
import mmap
from pathlib import Path
from typing import Generator, Dict, Any
from exifread import process_file


def _dms_to_degrees(values, ref) -> float:
    """Convert an EXIF GPS DMS rational triple to signed decimal degrees."""
    degrees, minutes, seconds = (float(v) for v in values)
    decimal = degrees + minutes / 60.0 + seconds / 3600.0
    # Southern and Western hemispheres carry a negative sign.
    return -decimal if str(ref).strip().upper() in ("S", "W") else decimal


def lazy_exif_scanner(directory: Path) -> Generator[Dict[str, Any], None, None]:
    """Memory-mapped EXIF extraction for large-scale UAV datasets."""
    for img_path in directory.rglob("*.JPG"):
        try:
            with open(img_path, "rb") as f:
                # Memory-map the file; the OS pages in only the bytes EXIF parsing reads.
                mm = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
                try:
                    # Skip anything without a JPEG start-of-image marker.
                    if mm[:2] != b"\xff\xd8":
                        continue
                    exif = process_file(mm, details=False)
                finally:
                    mm.close()

                lat = exif.get("GPS GPSLatitude")
                lon = exif.get("GPS GPSLongitude")
                alt = exif.get("GPS GPSAltitude")
                focal = exif.get("EXIF FocalLength")
                yield {
                    "path": str(img_path),
                    # GPS tags are DMS rationals, not scalars: convert explicitly.
                    "lat": _dms_to_degrees(lat.values, exif.get("GPS GPSLatitudeRef")) if lat else None,
                    "lon": _dms_to_degrees(lon.values, exif.get("GPS GPSLongitudeRef")) if lon else None,
                    "alt": float(alt.values[0]) if alt else None,
                    "focal": float(focal.values[0]) if focal else None,
                }
        except Exception as e:
            # Route malformed files to a quarantine queue instead of failing the pipeline.
            yield {"path": str(img_path), "error": str(e)}
```

The scanner emits one dictionary per frame and never holds more than a single file in memory, so a worker can stream millions of records into a manifest (Parquet, SQLite, or a message queue) and let later stages join against it. Records carrying an `error` key are not dropped silently — they accumulate in a quarantine table that the operator reviews, because a batch where 30% of frames lack GPS tags signals a flight-controller logging failure rather than a handful of corrupt files. The deeper conventions for naming, partitioning by mission, and deduplicating across overlapping sorties live in the [batch processing structure](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) guide.

## Geometric Validation & SfM Convergence

Photogrammetric reconstruction stability hinges on geometric redundancy. Insufficient forward or side overlap produces sparse tie-point clouds, failed bundle adjustments, and localized voids in the final orthomosaic. Conversely, excessive overlap inflates processing time without proportional accuracy gains. Python pipelines must validate flight geometry before submitting jobs to the matching engine. The [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) parses flight logs, computes effective ground sample distance (GSD), and flags missions that fall below the 75% forward / 70% side threshold required for reliable feature matching.

Ground sample distance — the real-world size each pixel represents — is the anchor for both the overlap geometry and the accuracy budget. It is a direct function of sensor pitch, focal length, and flight altitude:

$$\text{GSD} = \frac{H \cdot p}{f}$$

where $H$ is the above-ground flight altitude, $p$ is the physical pixel pitch of the sensor, and $f$ is the focal length (all in consistent units). A 35 mm-equivalent sensor at 80 m typically yields a GSD around 2 cm/px; pushing altitude to inflate coverage area linearly coarsens GSD and erodes the accuracy ceiling of every downstream product. Validating GSD up front prevents the common mistake of accepting a dataset whose resolution can never meet the survey's tolerance.

These pre-processing checks are typically implemented using `shapely` for footprint polygon intersection and `numpy` for vectorized overlap-matrix calculations. When validation fails, the pipeline automatically routes the dataset to a manual review queue or triggers a re-flight request, preventing wasted compute cycles on geometrically unsound imagery.

```python
import numpy as np
from typing import Tuple


def validate_flight_geometry(
    image_count: int,
    forward_overlap: float,
    side_overlap: float,
    gsd_meters: float,
    min_overlap: Tuple[float, float] = (0.75, 0.70),
) -> dict:
    """Deterministic pre-flight validation for SfM convergence."""
    if image_count < 3:
        return {"status": "FAIL", "reason": "Insufficient image count for triangulation"}

    fwd_pass = forward_overlap >= min_overlap[0]
    side_pass = side_overlap >= min_overlap[1]

    # GSD sanity check: reject datasets with extreme resolution variance.
    if not (0.005 <= gsd_meters <= 0.15):
        return {"status": "WARN", "reason": f"Abnormal GSD detected: {gsd_meters:.3f}m"}

    if fwd_pass and side_pass:
        return {"status": "PASS", "tie_point_estimate": int(image_count * 1200)}

    missing = []
    if not fwd_pass:
        missing.append(f"Forward ({forward_overlap:.1%} < {min_overlap[0]:.0%})")
    if not side_pass:
        missing.append(f"Side ({side_overlap:.1%} < {min_overlap[1]:.0%})")
    return {"status": "FAIL", "reason": f"Overlap deficit: {', '.join(missing)}"}
```

Overlap requirements are not constant across terrain. Flat agricultural fields tolerate the baseline 75/70 split, but forest canopy, water bodies, and uniform surfaces (fresh snow, sand, single-colour roofs) starve the feature detector of distinctive keypoints, so those missions need 80/80 or higher to converge. The same logic that flags low overlap also feeds the downstream [feature matching workflow](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/), where the density of validated tie points determines whether bundle adjustment is well-conditioned or drifts into divergence.

## Spatial Reference Enforcement & Datum Consistency

Silent georeferencing shifts are the most common failure mode in enterprise mapping pipelines. They occur when coordinate reference systems (CRS) are implicitly assumed, vertical datums are mixed, or ellipsoidal heights are treated as orthometric without transformation. A two-metre vertical offset between a GNSS ellipsoidal height and a national orthometric datum will pass every visual inspection and still make a volumetric stockpile calculation wrong by thousands of cubic metres. Python pipelines must therefore enforce explicit spatial alignment at the ingestion boundary. The discipline of [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) establishes a strict validation layer that rejects ambiguous EPSG codes and enforces datum consistency before orthomosaic generation.

The non-negotiable rules are: never trust an implicit CRS, always pin the axis ordering, and treat horizontal and vertical datums as separate, explicitly declared components. `pyproj` raises on ambiguous input if you let it, which turns a class of silent corruption into a loud, fail-fast exception at the pipeline boundary.

```python
from pyproj import CRS, Transformer
from pyproj.exceptions import CRSError
from typing import Optional


def enforce_crs_consistency(
    source_crs: str,
    target_crs: str,
    vertical_datum: Optional[str] = None,
) -> Transformer:
    """Strict CRS validation and transformation pipeline."""
    # from_user_input raises CRSError on ambiguous or undefined CRS strings.
    try:
        src = CRS.from_user_input(source_crs)
        tgt = CRS.from_user_input(target_crs)
    except CRSError as exc:
        raise ValueError(f"Invalid or ambiguous CRS definition provided: {exc}")

    # Promote both CRS to 3D when an explicit vertical datum must be honoured.
    if vertical_datum:
        src = src.to_3d()
        tgt = tgt.to_3d()

    # always_xy enforces (lon, lat) / (easting, northing) ordering across PROJ versions.
    return Transformer.from_crs(src, tgt, always_xy=True)


# Example: WGS84 (EPSG:4326) to ETRS89/UTM Zone 32N (EPSG:25832) with EG2000 vertical.
transformer = enforce_crs_consistency("EPSG:4326", "EPSG:25832", vertical_datum="EPSG:5709")
```

The vertical half of that contract is the one that costs money when it is wrong. A GNSS receiver reports **ellipsoidal** height — the distance from the WGS84 reference ellipsoid, a smooth mathematical figure that no water ever finds. Surveys are delivered in **orthometric** height, measured from the geoid, the equipotential surface that mean sea level approximates. The gap between them is the geoid undulation, and it is not a rounding error: it runs from roughly −105 m south of India to +85 m near Iceland, and varies by several metres across a single large corridor project.

<svg viewBox="40 132 740 260" role="img" aria-labelledby="geoid-title geoid-desc" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="geoid-title">Ellipsoidal height, orthometric height, and the geoid undulation between them</title>
  <desc id="geoid-desc">A vertical cross-section through three stacked surfaces. At the top, a jagged terrain profile. Below it, a gently undulating geoid surface representing mean sea level. Below that, a straight dashed line representing the WGS84 reference ellipsoid. At one survey station, three measured spans are drawn side by side: h from the ellipsoid up to the terrain (the height a GNSS receiver reports), H from the geoid up to the terrain (the height a survey delivers), and N from the ellipsoid up to the geoid (the geoid undulation). A legend states the relationship h equals H plus N, and notes that substituting one for the other shifts every elevation in the deliverable by N.</desc>
  <rect class="svg-canvas" x="40" y="132" width="740" height="260" fill="var(--surface)"/>
  <!-- terrain -->
  <polyline points="60,196 110,176 160,206 210,168 260,188 310,160 330,178 360,166 410,150 460,186 510,164 560,192 610,172 640,180" fill="none" stroke="var(--accent-green)" stroke-width="2.4" stroke-linejoin="round"/>
  <text x="652" y="184" text-anchor="start" font-size="12.5" font-weight="650" fill="var(--accent-green)">terrain</text>
  <!-- geoid -->
  <polyline points="60,274 120,262 180,280 240,268 300,258 330,262 380,270 440,260 500,274 560,264 640,272" fill="none" stroke="var(--primary)" stroke-width="2.4" stroke-linejoin="round"/>
  <text x="652" y="268" text-anchor="start" font-size="12.5" font-weight="650" fill="var(--primary-700)">geoid</text>
  <text x="652" y="284" text-anchor="start" font-size="11" fill="var(--muted)">≈ mean sea level</text>
  <!-- ellipsoid -->
  <line x1="60" y1="314" x2="640" y2="314" stroke="var(--accent-gold)" stroke-width="2.2" stroke-dasharray="7 5"/>
  <text x="652" y="318" text-anchor="start" font-size="12.5" font-weight="650" fill="var(--accent-gold)">ellipsoid</text>
  <text x="652" y="334" text-anchor="start" font-size="11" fill="var(--muted)">WGS84 figure</text>
  <!-- station + leaders -->
  <circle cx="330" cy="178" r="4" fill="var(--accent-green)"/>
  <line x1="330" y1="178" x2="330" y2="314" stroke="var(--text-soft)" stroke-width="1" stroke-dasharray="2 4" opacity="0.8"/>
  <g stroke="var(--text-soft)" stroke-width="1" stroke-dasharray="2 4" opacity="0.7">
    <line x1="330" y1="178" x2="424" y2="178"/>
    <line x1="330" y1="262" x2="424" y2="262"/>
    <line x1="330" y1="314" x2="424" y2="314"/>
  </g>
  <!-- measured spans -->
  <g stroke-width="2" fill="none">
    <line x1="352" y1="178" x2="352" y2="314" stroke="var(--accent-violet)"/>
    <line x1="345" y1="178" x2="359" y2="178" stroke="var(--accent-violet)"/>
    <line x1="345" y1="314" x2="359" y2="314" stroke="var(--accent-violet)"/>
    <line x1="384" y1="178" x2="384" y2="262" stroke="var(--accent-green)"/>
    <line x1="377" y1="178" x2="391" y2="178" stroke="var(--accent-green)"/>
    <line x1="377" y1="262" x2="391" y2="262" stroke="var(--accent-green)"/>
    <line x1="416" y1="262" x2="416" y2="314" stroke="var(--accent-gold)"/>
    <line x1="409" y1="262" x2="423" y2="262" stroke="var(--accent-gold)"/>
    <line x1="409" y1="314" x2="423" y2="314" stroke="var(--accent-gold)"/>
  </g>
  <text x="346" y="250" text-anchor="end" font-size="13" font-weight="700" fill="var(--accent-violet)">h</text>
  <text x="378" y="226" text-anchor="end" font-size="13" font-weight="700" fill="var(--accent-green)">H</text>
  <text x="410" y="294" text-anchor="end" font-size="13" font-weight="700" fill="var(--accent-gold)">N</text>
  <!-- legend -->
  <g font-size="12" fill="var(--text)">
    <text x="60" y="356" text-anchor="start" font-weight="700" fill="var(--accent-violet)">h</text>
    <text x="76" y="356" text-anchor="start">ellipsoidal height — what the GNSS receiver reports</text>
    <text x="60" y="376" text-anchor="start" font-weight="700" fill="var(--accent-green)">H</text>
    <text x="76" y="376" text-anchor="start">orthometric height — what the survey contract asks for</text>
    <text x="440" y="356" text-anchor="start" font-weight="700" fill="var(--accent-gold)">N</text>
    <text x="456" y="356" text-anchor="start">geoid undulation, so that h = H + N</text>
    <text x="440" y="376" text-anchor="start" fill="var(--text-soft)">Swap one for the other and every elevation moves by N.</text>
  </g>
</svg>

*Figure 2 — The three surfaces a UAV elevation lives between. A pipeline that never declares which one it is measuring from produces a DSM that looks perfect and sits tens of metres off vertically.*

Because the offset is a near-constant across a small survey, it survives every plausibility check an operator makes: contours look right, the hillshade looks right, relative volumes between two epochs are even correct. Only an absolute check against a levelled benchmark exposes it. That is why the vertical datum belongs in the manifest as an explicit EPSG code rather than as a default, and why `PROJ_NETWORK=ON` (or a pre-seeded grid directory) matters — without the geoid grid installed, PROJ will happily perform a *horizontal-only* transform and return the ellipsoidal height unchanged, with no warning.

The `always_xy=True` flag deserves emphasis: PROJ honours the authority-defined axis order by default, which means EPSG:4326 is latitude-first. A transformer that silently swaps to (lat, lon) while the rest of the pipeline assumes (lon, lat) ships a dataset rotated and translated by hundreds of kilometres. Pinning the ordering once, at the boundary, removes that entire failure class. Output reprojection — writing the orthomosaic and DSM into the delivery CRS with the correct compression and tiling — is handled in the [CRS management in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) guide, which also covers how absolute accuracy from [ground control point optimization](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) is reconciled against the declared datum.

## Pipeline Orchestration & Resource Management

Once ingestion, validation, and spatial alignment are locked, the pipeline must orchestrate compute resources deterministically. Structure-from-motion and dense matching are highly memory-bound operations that will silently degrade or crash if chunking, tiling, and swap limits are not explicitly managed. [Setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) provides the execution backbone for scalable orthomosaic generation, but production deployments require wrapper logic that enforces memory caps, implements exponential backoff for transient failures, and routes outputs to standardized tiling schemas.

<svg viewBox="0 0 760 430" role="img" aria-label="Memory-tiered orchestration chart. Sparse SfM and meshing stages fit within the RAM cap. Dense matching run without splitting overruns the cap of roughly 20 gigabytes and triggers an out-of-memory kill (signal 137). The --split flag partitions dense matching into sequential submodels, each kept under the cap and merged across a 150-metre overlap." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>Per-stage memory profile against the RAM cap</title>
  <desc>Horizontal memory bars for four reconstruction stages measured against a vertical RAM-cap line near 20 gigabytes. Dense matching without --split extends past the cap into an out-of-memory zone, while the chunked variant stays within budget.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="430" fill="var(--surface)"/>
  <!-- OOM zone + cap line -->
  <rect x="556" y="72" width="154" height="266" fill="var(--accent-gold)" opacity="0.1"/>
  <line x1="556" y1="64" x2="556" y2="350" stroke="var(--accent-gold)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <text x="556" y="54" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text-soft)">RAM cap ≈ 20 GB</text>
  <text x="633" y="92" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">OOM zone</text>
  <!-- Row labels -->
  <g fill="var(--text)" font-size="13">
    <text x="158" y="108" text-anchor="end" font-weight="600">Sparse SfM</text>
    <text x="158" y="160" text-anchor="end" font-weight="600">Dense matching</text>
    <text x="158" y="216" text-anchor="end" font-weight="600">Dense matching</text>
    <text x="158" y="288" text-anchor="end" font-weight="600">Meshing</text>
  </g>
  <g fill="var(--muted)" font-size="11">
    <text x="158" y="176" text-anchor="end">no --split</text>
    <text x="158" y="232" text-anchor="end">--split 500</text>
  </g>
  <!-- Sparse SfM ~6 GB -->
  <rect x="170" y="90" width="116" height="28" rx="4" fill="var(--primary)"/>
  <text x="228" y="108" text-anchor="middle" font-size="12" font-weight="600" fill="var(--on-accent)">≈ 6 GB</text>
  <!-- Dense, no split: ~26 GB overruns cap -->
  <rect x="170" y="150" width="386" height="28" rx="4" fill="var(--primary)"/>
  <rect x="556" y="150" width="116" height="28" rx="4" fill="var(--accent-gold)"/>
  <text x="363" y="168" text-anchor="middle" font-size="12" font-weight="600" fill="var(--on-accent)">≈ 26 GB</text>
  <text x="614" y="197" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text)">SIGKILL 137</text>
  <!-- Dense, split: ~7 GB per submodel -->
  <rect x="170" y="206" width="135" height="28" rx="4" fill="var(--accent-green)"/>
  <text x="237" y="224" text-anchor="middle" font-size="12" font-weight="600" fill="var(--on-accent)">≈ 7 GB</text>
  <text x="315" y="224" text-anchor="start" font-size="11.5" fill="var(--text)">per submodel · × N sequential · 150 m overlap</text>
  <!-- Meshing ~12 GB -->
  <rect x="170" y="274" width="232" height="28" rx="4" fill="var(--primary)"/>
  <text x="286" y="292" text-anchor="middle" font-size="12" font-weight="600" fill="var(--on-accent)">≈ 12 GB</text>
  <!-- Axis -->
  <line x1="170" y1="350" x2="710" y2="350" stroke="currentColor" stroke-width="1.2" opacity="0.35"/>
  <g text-anchor="middle" fill="var(--muted)" font-size="11">
    <text x="170" y="366">0</text>
    <text x="324" y="366">8</text>
    <text x="479" y="366">16</text>
    <text x="633" y="366">24</text>
    <text x="440" y="388" fill="var(--text-soft)" font-weight="600">memory (GB)</text>
  </g>
  <!-- Legend -->
  <g font-size="11.5" fill="var(--text-soft)">
    <rect x="170" y="404" width="14" height="14" rx="3" fill="var(--primary)"/>
    <text x="190" y="415" text-anchor="start">within RAM budget</text>
    <rect x="330" y="404" width="14" height="14" rx="3" fill="var(--accent-gold)"/>
    <text x="350" y="415" text-anchor="start">OOM overflow (137)</text>
    <rect x="510" y="404" width="14" height="14" rx="3" fill="var(--accent-green)"/>
    <text x="530" y="415" text-anchor="start">chunked submodel</text>
  </g>
</svg>

*Figure 3 — Per-stage memory profile against the RAM cap. Dense matching is the one stage that overruns a commodity memory budget; `--split` partitions it into sequential submodels that each fit under the cap and merge along the 150 m overlap buffer, while the `max_memory_gb` guard refuses to spawn before the cap is breached.*

```python
import subprocess
import psutil
import logging
from pathlib import Path


def run_odm_chunk(
    project_dir: Path,
    max_memory_gb: int = 16,
    chunk_size: int = 500,
) -> subprocess.CompletedProcess:
    """Execute ODM with strict memory limits and chunked processing."""
    # Validate available system memory before spawning heavy processes.
    available_ram = psutil.virtual_memory().available / (1024**3)
    if available_ram < max_memory_gb * 0.5:
        raise MemoryError(
            f"Insufficient RAM: {available_ram:.1f}GB available, {max_memory_gb}GB required."
        )

    cmd = [
        "odm",
        "--project-path", str(project_dir),
        "--split", str(chunk_size),
        "--split-overlap", "150",
        "--orthophoto-resolution", "5",
        "--max-concurrency", str(psutil.cpu_count(logical=False)),
    ]

    logging.info("Launching photogrammetry chunk: %s", " ".join(cmd))
    return subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        check=True,
        timeout=7200,  # 2-hour hard timeout to prevent zombie processes.
    )
```

The `--split` / `--split-overlap` pairing is what makes large surveys tractable on commodity hardware: ODM partitions the reconstruction into submodels, processes each within the memory envelope, and merges them along the overlap buffer. Setting the split overlap too low leaves visible seams in the merged orthomosaic; setting it too high reintroduces the memory pressure splitting was meant to relieve. The deeper treatment of Docker memory governance, `pyodm` job submission versus direct CLI invocation, and progress polling lives in the [OpenDroneMap setup](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) guide.

## Reproducibility: pinning what the run actually depended on

A pipeline is only deterministic if the things it silently read are recorded alongside the things it was told. Three inputs routinely change underneath a photogrammetry job without anyone editing a configuration file, and each one changes the numbers in the deliverable.

The first is the **PROJ data directory**. Datum transformations are table-driven, and those tables ship separately from the library; a container rebuilt six months later can resolve the same EPSG pair through a different grid and move every coordinate by a few centimetres. Record `pyproj.datadir.get_data_dir()` and the PROJ version in the run manifest, not just the EPSG codes.

The second is the **reconstruction engine's own version**. ODM's defaults have moved across releases — feature-detector choice, the default orthophoto resolution, whether a stage runs at all — so "the same command" against a `latest` tag is not the same computation. Pin an explicit image digest per project and treat an upgrade as a re-baselining event, with one previously accepted dataset re-run and compared before the new version becomes the default.

The third is **thread count**. Bundle adjustment sums residuals in whatever order the threads finish, and floating-point addition is not associative, so a 16-core host and a 32-core host converge to solutions that differ in the last decimals. This is usually irrelevant and occasionally not: it is enough to flip a marginal dataset from just-passing to just-failing an accuracy gate, which then looks like a mysterious intermittent failure. Fixing the worker count for jobs that must be bit-comparable removes the mystery.

```python
import json
import platform
from pathlib import Path

import pyproj
import rasterio


def build_run_manifest(project_dir: Path, odm_digest: str, workers: int) -> dict:
    """Capture everything that could change the numbers, not just the settings."""
    manifest = {
        "project": project_dir.name,
        "odm_image_digest": odm_digest,      # pin the engine, never ':latest'
        "proj_version": pyproj.proj_version_str,
        "proj_data_dir": pyproj.datadir.get_data_dir(),
        "gdal_version": rasterio.__gdal_version__,
        "python": platform.python_version(),
        "workers": workers,                  # fixed, so summation order is stable
    }
    (project_dir / "run_manifest.json").write_text(json.dumps(manifest, indent=2))
    return manifest
```

Written next to the outputs, that manifest turns "the orthomosaic moved and nobody knows why" into a two-minute diff. It is also what makes the accuracy figures from [ground control point optimization](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) defensible months later, when a client asks which datum realization a delivered surface was tied to.

## Parameter Reference

These are the thresholds, flags, and environment variables that recur across all four stages. Treat them as a single configuration surface — most are wired through a `config.toml` or environment block rather than hard-coded — so a mission profile (urban vs. agricultural vs. corridor) can override them as a set.

| Parameter | Stage | Typical value | Effect |
| --- | --- | --- | --- |
| `forward_overlap` | Validation | 0.75 (0.80 for canopy) | Along-track redundancy; below threshold, tie points collapse |
| `side_overlap` | Validation | 0.70 (0.80 for uniform terrain) | Cross-track redundancy; governs strip-to-strip matching |
| `gsd_meters` | Validation | 0.005 – 0.15 | Ground resolution; sets the accuracy ceiling of all outputs |
| `--split` | Orchestration | 500 | Images per submodel; lower it to fit a tighter RAM budget |
| `--split-overlap` | Orchestration | 150 m | Submodel merge buffer; too low seams, too high wastes memory |
| `--orthophoto-resolution` | Orchestration | 5 cm/px | Output ortho GSD; should not exceed source GSD |
| `--max-concurrency` | Orchestration | physical core count | Parallel workers; logical cores can thrash memory |
| `max_memory_gb` | Orchestration | 16 – 24 | Hard RAM cap enforced before spawn |
| `source_crs` / `target_crs` | CRS | explicit EPSG | Never inferred; ambiguity raises `CRSError` |
| `always_xy` | CRS | `True` | Pins (lon, lat) axis order across PROJ versions |
| `vertical_datum` | CRS | explicit EPSG (e.g. 5709) | Promotes transform to 3D; prevents ellipsoid/orthometric mixups |
| `PROJ_NETWORK` | CRS (env) | `ON` | Allows on-demand grid-shift downloads for datum transforms |
| `timeout` | Orchestration | 7200 s | Kills zombie/hung reconstruction processes |

## Failure Modes & Diagnostics

Each of these failure patterns produces a Python-detectable symptom long before it corrupts a deliverable. Wiring the detections into the pipeline turns silent corruption into an early, actionable signal.

- **Imagery at (0, 0) or in the wrong hemisphere.** EXIF GPS read as a scalar instead of a DMS triple, or a dropped `GPSLatitudeRef` / `GPSLongitudeRef`. Symptom: coordinates cluster at the origin or flip sign. Remediation: validate that every record's `lat`/`lon` fall inside the mission bounding box.
- **Bundle adjustment divergence.** Too few tie points from low overlap or feature-poor terrain. Symptom: ODM logs report a reprojection error growing across iterations, or the sparse cloud has under ~800 points per image. Remediation: re-run [overlap validation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) and raise the overlap floor for the affected terrain class.
- **Silent vertical offset.** Ellipsoidal heights treated as orthometric. Symptom: DSM elevations differ from a known benchmark by a constant offset matching the local geoid undulation. Remediation: declare `vertical_datum` explicitly and confirm the geoid grid is installed.
- **Out-of-memory kill during dense matching.** Submodels too large for the RAM budget. Symptom: process exits with signal 137 / `MemoryError`. Remediation: lower `--split`, confirm `max_memory_gb` guard fires before spawn.
- **A mission that reconstructs into two disconnected pieces.** A gap in coverage — a battery swap, a cloud shadow, a turn flown too tight — leaves no shared features across the seam. Symptom: the reconstruction reports more than one submodel where one was expected, and the two halves are internally consistent but misaligned with each other. Remediation: check the footprint graph for a bridge before processing rather than after, and treat a disconnected graph as a validation failure in the same class as low overlap.
- **An orthomosaic that is sharp in the centre and smeared at the edges.** The outermost strips have overlap on one side only, so their camera poses are weakly constrained. Symptom: reprojection error rises monotonically with distance from the block centre. Remediation: fly one buffer strip beyond the area of interest and clip it away at export, rather than flying exactly to the boundary.
- **Timestamps that disagree between camera and receiver.** The camera's clock drifts while the GNSS log is in true GPS time. Symptom: positions are internally plausible but the whole block is translated along the flight direction by roughly the drift times the ground speed. Remediation: reconcile against the receiver's event markers rather than the camera clock, and reject a batch whose median time offset exceeds one frame interval.

```python
def detect_georeference_drift(records: list, bbox: tuple) -> list:
    """Flag frames whose GPS lands outside the expected mission envelope."""
    min_lon, min_lat, max_lon, max_lat = bbox
    suspects = []
    for r in records:
        lat, lon = r.get("lat"), r.get("lon")
        if lat is None or lon is None:
            suspects.append({"path": r["path"], "issue": "missing_gps"})
        elif not (min_lon <= lon <= max_lon and min_lat <= lat <= max_lat):
            # Coordinates at (0, 0) or a flipped hemisphere land here.
            suspects.append({"path": r["path"], "issue": "out_of_bounds", "lat": lat, "lon": lon})
    return suspects
```

## Integration Checklist

Wire the four stages together in this order; each item is a guard that should fail loudly rather than degrade silently in production.

- [ ] Ingest with a lazy, memory-mapped EXIF scanner and write a per-frame manifest
- [ ] Route frames with missing or malformed GPS to a quarantine table, not the main queue
- [ ] Run `validate_flight_geometry` and reject or re-flight datasets below the overlap floor
- [ ] Compute GSD per mission and confirm it meets the survey accuracy tolerance
- [ ] Resolve `source_crs` / `target_crs` explicitly; let `pyproj` raise on ambiguity
- [ ] Pin `always_xy=True` and declare the vertical datum before any transform
- [ ] Guard ODM launches with a `max_memory_gb` check and a hard `timeout`
- [ ] Tune `--split` / `--split-overlap` to the host RAM budget and merge-seam tolerance
- [ ] Run `detect_georeference_drift` against the mission bounding box on every batch
- [ ] Assert output CRS, resolution, and reprojection error on the final orthomosaic and DSM

By treating photogrammetry as a deterministic pipeline rather than an opaque batch job, teams eliminate silent failures, enforce strict spatial integrity, and maintain predictable memory footprints. The integration of lazy ingestion, geometric validation, explicit CRS enforcement, and resource-aware orchestration transforms UAV mapping from an experimental workflow into a repeatable enterprise standard.

## Related

- [Structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [Calculating optimal flight overlap for Python processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)
- [Managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)
- [Setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Automated image alignment & feature matching workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)

← [Python for Drone Photogrammetry & Orthomosaic Pipelines](https://www.dronephotogrammetry.org/)
