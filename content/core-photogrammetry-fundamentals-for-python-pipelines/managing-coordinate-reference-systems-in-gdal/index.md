---
title: "Managing Coordinate Reference Systems in GDAL"
description: "Validate CRS metadata, reproject in memory-aware batches, audit datum consistency across stages, and handle vertical datums and geoid grids explicitly."
slug: managing-coordinate-reference-systems-in-gdal
type: topic
breadcrumb: "CRS in GDAL"
datePublished: 2026-05-27
dateModified: 2026-08-09
---

# Managing Coordinate Reference Systems in GDAL

When a drone survey moves from a single test flight to a multi-mission corridor, the most common source of silent, survey-invalidating error is not feature matching or densification — it is an inconsistent coordinate reference system (CRS). Raw imagery arrives in WGS84 geographic degrees, ground control is collected in a projected survey grid, and the orthomosaic must be delivered in a municipal datum. If any stage reprojects implicitly or carries an ambiguous EPSG code, the output point cloud is scaled, sheared, or shifted by sub-meter to multi-meter amounts that no downstream step can recover. This page shows surveying technicians and Python GIS developers how to enforce CRS correctness with GDAL — validating projection metadata at ingest, reprojecting in memory-bounded batches with `gdalwarp`, and auditing datum consistency across every stage of an automated photogrammetry run.

**Audience prerequisites.** You should be comfortable with Python 3.10+, virtual environments, and basic geodesy concepts (geographic vs. projected CRS, datum, EPSG authority codes, UTM zones). The workflow assumes GDAL 3.4+ built against PROJ 9.x, because the datum-grid handling and `IsSame()` semantics used below changed materially in the PROJ 6 transition and stabilized afterward. A workstation with 16 GB RAM is sufficient for tiled orthomosaic reprojection; warping uncompressed multi-gigabyte rasters benefits from an NVMe scratch disk. This is the spatial-reference enforcement stage of [core photogrammetry fundamentals for Python pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/), where georeferencing is treated as a pipeline dependency rather than an afterthought.

## Prerequisites

Install the following into a clean virtual environment. GDAL's Python bindings must match the system GDAL library version, so prefer a conda/mamba environment or a wheel pinned to your installed GDAL.

| Library | Version | Install command |
| --- | --- | --- |
| GDAL (CLI + `osgeo` bindings) | ≥ 3.4 | `conda install -c conda-forge gdal>=3.4` |
| PROJ (datum/grid engine) | ≥ 9.0 | `conda install -c conda-forge proj>=9` |
| `pyproj` | ≥ 3.6 | `pip install "pyproj>=3.6"` |
| PROJ datum grids | latest | `projsync --system-directory --all` |

The `osgeo.gdal` and `osgeo.osr` modules ship with the GDAL bindings; there is no separate package. Run `gdalinfo --version` and `python -c "from osgeo import gdal; print(gdal.__version__)"` and confirm the two strings agree before processing survey data — a binding/library mismatch is the most frequent cause of spurious WKT parsing failures.

## Conceptual architecture

CRS handling in a photogrammetry pipeline is a boundary-validation problem, not a one-off conversion. The CRS is read once from each dataset's header, asserted against an expected target, and only then allowed downstream; reprojection happens at a single controlled point (`gdalwarp`) rather than implicitly inside multiple tools. Peak correctness depends on three guarantees holding end to end: every raster carries an explicit EPSG authority code rather than a bare WKT string, the horizontal and vertical datums are validated together (an orthomosaic and its DSM must agree), and every reprojection is captured in an audit trail so a silent datum shift cannot pass undetected.

This stage sits between ingest and reconstruction. The structuring conventions from [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) determine how flight blocks map to the raster files validated here, and the absolute-accuracy datum handling mirrors [coordinate transformation workflows in pyproj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/), which the ground-control stage uses to align surveyed marks to the same grid.

<svg viewBox="0 0 760 510" role="img" aria-label="CRS enforcement data flow. Raw GeoTIFF, DSM and orthomosaic files on disk pass into validate_crs(), which reads the projection WKT once and extracts the EPSG authority code. A decision gate asks whether the EPSG matches the project target: on a match the data flows straight to audit; on a mismatch gdalwarp reprojects it to the target EPSG with memory-aware tiling and logs the operation to an audit-log sink before rejoining the flow. audit_pipeline_crs() then asserts that every output shares one EPSG, producing a certified deliverable." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>CRS enforcement data flow for a GDAL photogrammetry pipeline</title>
  <desc>A top-down flowchart. Raster files are validated once, routed through a single EPSG-match decision gate, reprojected by gdalwarp only on mismatch (with every reprojection captured by an audit-log sink), and finally cross-checked by an audit step that certifies one consistent EPSG across all outputs.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="510" fill="var(--surface)"/>
  <defs>
    <marker id="crs1-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <!-- connectors -->
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.55" marker-end="url(#crs1-arrow)">
    <path d="M230,74 L230,102"/>
    <path d="M230,158 L230,192"/>
    <path d="M230,298 L230,344"/>
    <path d="M360,246 L436,246"/>
    <path d="M520,273 L520,373 L384,373"/>
    <path d="M230,400 L230,438"/>
  </g>
  <!-- audit-log sink connector (dotted) -->
  <g fill="none" stroke="currentColor" stroke-width="1.6" opacity="0.5" stroke-dasharray="4 4" marker-end="url(#crs1-arrow)">
    <path d="M640,273 L640,438"/>
  </g>
  <!-- branch labels -->
  <text x="240" y="324" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">match</text>
  <text x="398" y="238" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text-soft)">mismatch</text>
  <text x="656" y="360" text-anchor="start" font-size="11" fill="var(--muted)">log</text>
  <!-- Input -->
  <rect x="80" y="20" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="230" y="43" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Raw GeoTIFF · DSM · orthomosaic</text>
  <text x="230" y="61" text-anchor="middle" font-size="12" fill="var(--muted)">on disk · per flight block</text>
  <!-- validate_crs -->
  <rect x="80" y="104" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="230" y="127" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">validate_crs()</text>
  <text x="230" y="145" text-anchor="middle" font-size="12" fill="var(--muted)">read WKT once · extract EPSG code</text>
  <!-- Decision diamond -->
  <polygon points="230,194 360,246 230,298 100,246" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="230" y="242" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">EPSG == target?</text>
  <text x="230" y="260" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">IsSame() check</text>
  <!-- gdalwarp -->
  <rect x="440" y="219" width="280" height="54" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="580" y="242" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">gdalwarp → target EPSG</text>
  <text x="580" y="260" text-anchor="middle" font-size="12" fill="var(--muted)">memory-aware tiled BigTIFF</text>
  <!-- audit_pipeline_crs -->
  <rect x="80" y="346" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="230" y="369" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">audit_pipeline_crs()</text>
  <text x="230" y="387" text-anchor="middle" font-size="12" fill="var(--muted)">assert one EPSG across all outputs</text>
  <!-- deliverable -->
  <rect x="80" y="440" width="300" height="50" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="230" y="470" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Certified deliverable</text>
  <!-- audit-log sink -->
  <rect x="440" y="440" width="280" height="50" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.4" stroke-dasharray="5 4"/>
  <text x="580" y="463" text-anchor="middle" font-size="13" font-weight="600" fill="var(--text)">Audit-log sink</text>
  <text x="580" y="480" text-anchor="middle" font-size="11.5" fill="var(--muted)">every reprojection recorded</text>
</svg>

## 1. Validate the CRS and extract projection metadata

Before any transformation occurs, the input dataset must be explicitly validated. A common failure point in batch processing is that EXIF GPS tags lack a defined datum, GeoTIFF headers carry ambiguous EPSG codes, or drone firmware defaults to WGS84 geographic coordinates instead of a projected system. The following routine performs CRS extraction with explicit exception handling and deterministic resource cleanup — note the `try/finally` that releases the dataset's file descriptor, which matters under high-throughput directory scans.

```python
import logging
from pathlib import Path
from osgeo import gdal, osr

# Enable GDAL exceptions and configure logging
gdal.UseExceptions()
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s"
)

def validate_crs(raster_path: str | Path) -> osr.SpatialReference:
    """Extract and validate CRS from a raster dataset. Raises ValueError on failure."""
    raster_path = Path(raster_path)
    if not raster_path.is_file():
        raise FileNotFoundError(f"Raster not found: {raster_path}")

    ds = None
    try:
        ds = gdal.Open(str(raster_path), gdal.GA_ReadOnly)
        proj_wkt = ds.GetProjection()
        if not proj_wkt:
            raise ValueError(f"No CRS defined in {raster_path.name}")

        srs = osr.SpatialReference()
        srs.ImportFromWkt(proj_wkt)

        if srs.IsGeographic():
            logging.warning(
                f"Geographic CRS detected in {raster_path.name}. "
                "A projected CRS (e.g. UTM) is strongly recommended for photogrammetry."
            )

        # Verify EPSG code availability (PROJCS for projected, GEOGCS for geographic)
        epsg = srs.GetAuthorityCode("PROJCS") or srs.GetAuthorityCode("GEOGCS")
        if not epsg:
            logging.warning("No EPSG authority code found. Falling back to WKT validation.")

        return srs
    except Exception as e:
        logging.error(f"CRS validation failed for {raster_path.name}: {e}")
        raise
    finally:
        if ds is not None:
            ds = None  # Explicitly release the file descriptor
```

Memory constraints become critical when validating large orthomosaics or dense DSMs. Opening datasets without explicit closure exhausts OS-level file descriptors during high-throughput batch operations, and GDAL's block cache can consume uncontrolled RAM during metadata reads. Set `gdal.SetCacheMax()` at pipeline initialization (see the parameter table below) and pair every `Open()` with a `finally` release. When planning the survey, remember that the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) shapes the spatial distribution of tie points, which in turn governs how CRS transformations propagate through bundle adjustment.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="axo-t axo-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="axo-t">Authority axis order versus the order every pipeline assumes</title>
  <desc id="axo-d">Two coordinate pairs traced through a transform. In the upper path, PROJ honours the EPSG authority definition, so EPSG 4326 is latitude first and a caller who passes longitude first has silently swapped the two values; the result lands in the wrong hemisphere, thousands of kilometres away, with no error raised. In the lower path, the transformer is built with always underscore x y set to true, which pins easting-northing and longitude-latitude ordering, so the same call produces the intended coordinate. A note explains that the failure is not detectable from the returned numbers alone because both are valid coordinates.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="ax-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <text x="430" y="36" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">The same call, twice</text>
  <rect x="40" y="70" width="200" height="76" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="140" y="100" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">transform(11.6, 48.1)</text>
  <text x="140" y="122" text-anchor="middle" font-size="11.5" fill="var(--text)">caller means lon, lat</text>
  <line x1="244" y1="108" x2="290" y2="108" stroke="currentColor" stroke-width="1.6" marker-end="url(#ax-a)"/>
  <rect x="294" y="70" width="230" height="76" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="409" y="100" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">authority order (default)</text>
  <text x="409" y="122" text-anchor="middle" font-size="11.5" fill="var(--text)">EPSG:4326 is lat, lon</text>
  <line x1="528" y1="108" x2="574" y2="108" stroke="currentColor" stroke-width="1.6" marker-end="url(#ax-a)"/>
  <rect x="578" y="70" width="240" height="76" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="698" y="100" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--accent-red)">wrong hemisphere</text>
  <text x="698" y="122" text-anchor="middle" font-size="11.5" fill="var(--text)">no exception raised</text>
  <rect x="40" y="200" width="200" height="76" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="140" y="230" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">transform(11.6, 48.1)</text>
  <text x="140" y="252" text-anchor="middle" font-size="11.5" fill="var(--text)">caller means lon, lat</text>
  <line x1="244" y1="238" x2="290" y2="238" stroke="currentColor" stroke-width="1.6" marker-end="url(#ax-a)"/>
  <rect x="294" y="200" width="230" height="76" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="409" y="230" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">always_xy=True</text>
  <text x="409" y="252" text-anchor="middle" font-size="11.5" fill="var(--text)">lon, lat pinned</text>
  <line x1="528" y1="238" x2="574" y2="238" stroke="currentColor" stroke-width="1.6" marker-end="url(#ax-a)"/>
  <rect x="578" y="200" width="240" height="76" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="698" y="230" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--accent-green)">intended coordinate</text>
  <text x="698" y="252" text-anchor="middle" font-size="11.5" fill="var(--text)">reproducible across PROJ versions</text>
  <text x="430" y="318" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Both results are valid coordinates, so nothing downstream can tell them apart.</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The only reliable detection is an area-of-use assertion immediately after the transform.</text>
</svg>

*Figure 2 — Axis order is not a preference the library gets wrong; it is a property of the authority definition that the rest of the toolchain quietly disagrees with. Pinning it once at the boundary removes the entire failure class.*

## 2. Reproject in memory-aware batches with gdalwarp

Once validated, coordinate transformations are best executed through GDAL's command-line utilities for throughput. `gdalwarp` is the standard for reprojection, resampling, and tiling, but unoptimized invocations cause memory thrashing or silent datum shifts. The wrapper below targets an explicit EPSG, enables multi-threaded warping, writes a tiled BigTIFF so the output stays usable at scale, and captures `stderr` for an audit trail.

```python
import subprocess
import logging
from pathlib import Path

def run_gdalwarp(
    src_path: Path,
    dst_path: Path,
    target_epsg: int,
    resampling: str = "cubic",
    compression: str = "DEFLATE",
    num_threads: str = "ALL_CPUS",
) -> None:
    """Execute gdalwarp with strict CRS targeting and memory-aware tiling."""
    if not src_path.exists():
        raise FileNotFoundError(f"Source raster missing: {src_path}")

    cmd = [
        "gdalwarp",
        "-t_srs", f"EPSG:{target_epsg}",   # explicit target — never let CRS be inferred
        "-r", resampling,
        "-multi",                          # parallelize across input/output bands
        "-wo", f"NUM_THREADS={num_threads}",
        "-co", f"COMPRESS={compression}",
        "-co", "TILED=YES",
        "-co", "BIGTIFF=YES",              # required once output exceeds 4 GB
        "-co", f"NUM_THREADS={num_threads}",
        str(src_path),
        str(dst_path),
    ]

    logging.info("Executing: %s", " ".join(cmd))
    try:
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        logging.info("Transformation complete: %s", dst_path.name)
    except subprocess.CalledProcessError as e:
        logging.error("gdalwarp failed for %s:\n%s", src_path.name, e.stderr)
        raise RuntimeError("CRS transformation aborted due to CLI error.") from e
```

Always verify that the target EPSG matches your regional survey grid — for example EPSG:26918 for UTM Zone 18N on the NAD83 datum — to avoid centimeter-scale distortion in infrastructure deliverables. When integrating with an open-source reconstruction engine, [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) supplies the environment configuration that passes geoid offsets and the target projection into the warping stage, so the engine and the warp agree on a single grid.

## 3. Audit datum consistency across pipeline stages

Automated workflows rarely touch a single raster. They chain raw imagery, sparse point clouds, digital surface models, and orthomosaics, and CRS consistency must hold across all of them. The audit utility below compares each output against the expected target using `osr.SpatialReference.IsSame()`, which evaluates true geodetic equivalence rather than a brittle string match — important because the same projection can be serialized as different but equivalent WKT.

```python
import logging
from pathlib import Path
from typing import List, Dict
from osgeo import gdal, osr

def audit_pipeline_crs(raster_paths: List[Path], expected_epsg: int) -> Dict[str, bool]:
    """Verify all pipeline outputs share the target EPSG code. Returns a pass/fail dict."""
    results: Dict[str, bool] = {}
    target_srs = osr.SpatialReference()
    target_srs.ImportFromEPSG(expected_epsg)

    for path in raster_paths:
        ds = None
        try:
            ds = gdal.Open(str(path), gdal.GA_ReadOnly)
            proj = ds.GetProjection()

            if not proj:
                results[str(path)] = False
                continue

            srs = osr.SpatialReference()
            srs.ImportFromWkt(proj)

            # IsSame() compares geodetic definitions, not WKT text
            matches = bool(srs.IsSame(target_srs))
            results[str(path)] = matches

            if not matches:
                logging.warning("CRS mismatch in %s. Expected EPSG:%s", path.name, expected_epsg)
        except Exception as e:
            logging.error("Audit failed for %s: %s", path.name, e)
            results[str(path)] = False
        finally:
            if ds is not None:
                ds = None

    return results
```

This audit is critical for teams delivering to municipal GIS departments or infrastructure contractors. Datum shifts between NAD83(2011) and WGS84(G1762) introduce sub-meter errors that compound during orthorectification. When calibrating the UAV payload, note that [automating camera intrinsic matrix extraction](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/automating-camera-intrinsic-matrix-extraction/) feeds the photogrammetric solver, which relies on a consistent spatial reference to compute accurate exterior orientations.

<svg viewBox="0 0 840 380" role="img" aria-labelledby="grid-t grid-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="grid-t">What happens when a datum shift grid is missing</title>
  <desc id="grid-d">A decision flow for a datum transformation. PROJ looks for the best available transformation between the source and target datums. If the required grid file is present, it applies the rigorous grid-based shift, accurate to a few centimetres. If the grid is absent, PROJ does not fail: it falls back to a lower-accuracy transformation, typically a seven-parameter or null transformation, which can be a metre or more out, and the call returns normally. A branch on the right shows the detection: query the transformer's accuracy and its description, and reject any pipeline that resolved to a fallback rather than the grid.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="gr-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="40" y="40" width="260" height="66" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="170" y="68" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Transformer.from_crs(...)</text>
  <text x="170" y="90" text-anchor="middle" font-size="11.5" fill="var(--text)">PROJ picks the best available path</text>
  <polygon points="170,124 320,176 170,228 20,176" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="170" y="172" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">shift grid</text>
  <text x="170" y="190" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">installed?</text>
  <line x1="170" y1="106" x2="170" y2="120" stroke="currentColor" stroke-width="1.6" marker-end="url(#gr-a)"/>
  <line x1="324" y1="158" x2="396" y2="120" stroke="currentColor" stroke-width="1.6" marker-end="url(#gr-a)"/>
  <text x="352" y="126" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-green)">yes</text>
  <rect x="400" y="76" width="300" height="76" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="550" y="106" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">rigorous grid shift</text>
  <text x="550" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">accuracy ≈ 0.01–0.05 m</text>
  <line x1="324" y1="194" x2="396" y2="238" stroke="currentColor" stroke-width="1.6" stroke-dasharray="6 4" marker-end="url(#gr-a)"/>
  <text x="352" y="238" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-gold)">no</text>
  <rect x="400" y="212" width="300" height="86" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="550" y="242" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">silent fallback path</text>
  <text x="550" y="264" text-anchor="middle" font-size="11.5" fill="var(--text)">7-parameter or null transform</text>
  <text x="550" y="284" text-anchor="middle" font-size="11.5" fill="var(--accent-gold)">error ≥ 1 m · call still succeeds</text>
  <text x="420" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Detection: read transformer.accuracy and transformer.description and refuse the fallback.</text>
  <text x="420" y="360" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Set PROJ_NETWORK=ON, or ship the grids in the image — do not let the run choose silently.</text>
</svg>

*Figure 3 — The dangerous property of a missing grid is that nothing breaks. PROJ degrades to a coarser transformation and returns, so the error arrives as a metre of bias in a delivered surface rather than as a stack trace.*

## 4. Handle vertical datums and geoid grids

Horizontal agreement is only half of survey-grade correctness. A DSM whose elevations are referenced to the ellipsoid (WGS84 heights) cannot be compared to a deliverable referenced to an orthometric datum such as NAVD88 without applying a geoid model — the two differ by tens of meters in many regions. `gdalwarp` performs the vertical shift when both the source and target CRS encode a vertical component and the matching geoid grid is present in the PROJ data directory.

```python
import subprocess
import logging

def warp_with_vertical_datum(
    src_path: str,
    dst_path: str,
    s_srs: str = "EPSG:4979",        # WGS84 3D (ellipsoidal height)
    t_srs: str = "EPSG:26918+5703",  # UTM 18N (NAD83) + NAVD88 orthometric height
) -> None:
    """Reproject horizontally and vertically; requires the regional geoid grid installed."""
    cmd = [
        "gdalwarp",
        "-s_srs", s_srs,
        "-t_srs", t_srs,
        "-overwrite",
        src_path,
        dst_path,
    ]
    try:
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        logging.info("Vertical datum transform complete: %s", dst_path)
    except subprocess.CalledProcessError as e:
        # A missing geoid grid surfaces here as a PROJ "grid not found" error
        logging.error("Vertical warp failed:\n%s", e.stderr)
        raise RuntimeError("Geoid grid likely missing; run projsync.") from e
```

The compound EPSG syntax `horizontal+vertical` (for example `EPSG:26918+5703`) tells PROJ to chain a horizontal and a vertical CRS. If the relevant geoid grid is not installed, PROJ falls back to a null vertical transform and the heights pass through unchanged — a silent failure that the verification step below is designed to catch.

### Compound CRS, and why the horizontal code alone is not enough

A projected EPSG code such as 25832 describes horizontal position only. It says nothing about the vertical reference, so a file tagged with it carries heights of an unstated kind — ellipsoidal from the GNSS, orthometric if something applied a geoid, or an arbitrary local zero if a previous stage subtracted one. Nothing in the metadata distinguishes these, and every downstream tool will treat whatever is there as authoritative.

A **compound CRS** names both halves: a horizontal code and a vertical code combined into one identifier, which GDAL and PROJ both understand and both preserve through a warp. Declaring one at export costs a line and removes the ambiguity permanently — the file now states which surface its heights are measured from, and a later transformation between two compound systems will apply the geoid model rather than silently passing heights through unchanged.

The habit worth adopting is to treat any elevation product without a declared vertical CRS as unverified until proven otherwise. It is the cheapest possible guard against the class of error that a visual inspection can never catch.

## Parameter deep-dive

Every parameter that materially affects output quality, performance, or correctness in the routines above:

| Parameter | Type | Default | Valid range / values | Effect on output vs. performance |
| --- | --- | --- | --- | --- |
| `target_epsg` | int | — (required) | any EPSG projected code | Sets the deliverable grid. A wrong but valid code reprojects cleanly to the wrong place — validate against the survey spec. |
| `resampling` | str | `cubic` | `near`, `bilinear`, `cubic`, `cubicspline`, `lanczos` | `near` preserves classification/label rasters; `cubic`/`lanczos` smooth continuous orthomosaics at higher CPU cost. |
| `compression` | str | `DEFLATE` | `NONE`, `LZW`, `DEFLATE`, `ZSTD` | `ZSTD`/`DEFLATE` shrink output; `NONE` is fastest to write but largest on disk. |
| `num_threads` | str/int | `ALL_CPUS` | `1` … `ALL_CPUS` | More threads raise warp throughput until disk I/O saturates; on network shares, fewer threads can be faster. |
| `TILED` (creation opt) | bool flag | `YES` (set) | `YES` / `NO` | Tiled output enables windowed reads downstream; untiled (stripped) forces full-row reads and inflates memory. |
| `BIGTIFF` (creation opt) | str | `YES` (set) | `YES`, `NO`, `IF_NEEDED`, `IF_SAFER` | Required once output exceeds the 4 GB classic-TIFF limit; omit it and large warps fail mid-write. |
| `gdal.SetCacheMax(bytes)` | int | 5% of RAM | e.g. `512 * 1024**2` | Caps the GDAL block cache. Too low slows reads; too high competes with the warp working set and triggers swap. |
| `expected_epsg` (audit) | int | — (required) | any EPSG code | The single source of truth every stage is asserted against; pin it once per project. |

## Verification and output inspection

Reprojection that "succeeds" at the CLI level can still be wrong — a missing geoid grid passes heights through unchanged, and a bare WKT output can lack the explicit EPSG code clients require. Assert the output's correctness programmatically before certifying a deliverable.

```python
from osgeo import gdal, osr

def assert_output_crs(dst_path: str, expected_epsg: int) -> None:
    """Fail loudly unless the output carries the expected EPSG authority code."""
    gdal.UseExceptions()
    ds = gdal.Open(dst_path, gdal.GA_ReadOnly)
    try:
        srs = osr.SpatialReference()
        srs.ImportFromWkt(ds.GetProjection())

        code = srs.GetAuthorityCode("PROJCS") or srs.GetAuthorityCode("GEOGCS")
        assert code is not None, "Output has no EPSG authority code (raw WKT only)."
        assert int(code) == expected_epsg, f"Output EPSG {code} != expected {expected_epsg}"

        # Reject negative or wrapped extents that signal a bad transform
        gt = ds.GetGeoTransform()
        assert gt[1] > 0 and gt[5] < 0, f"Unexpected pixel geometry: {gt}"
        print(f"PASS: {dst_path} -> EPSG:{code}")
    finally:
        ds = None


if __name__ == "__main__":
    assert_output_crs("ortho_utm18n.tif", expected_epsg=26918)
```

For vertical datums, cross-check a known control point's published orthometric height against the warped DSM with `gdallocationinfo -valonly -geoloc dsm.tif <x> <y>`; a difference equal to the local geoid undulation (tens of meters) means the geoid grid was not applied and the warp silently fell back to ellipsoidal heights.

## Troubleshooting

<details>
<summary><code>ds.GetProjection()</code> returns an empty string on a file I know is georeferenced</summary>

The georeferencing may live in a sidecar (`.tfw` world file, `.aux.xml`, or `.prj`) that was separated from the raster, or the file uses GCPs instead of an affine transform. Check `gdalinfo` for a "GCP Projection" block and read it with `ds.GetGCPProjection()`. If a `.prj`/world file exists, keep it alongside the raster — GDAL only reads sidecars from the same directory.
</details>

<details>
<summary><code>gdalwarp</code> reports success but the output is shifted by tens of meters</summary>

A datum shift was applied (or skipped) unintentionally. Set both `-s_srs` and `-t_srs` explicitly instead of relying on the embedded CRS, and confirm the horizontal datums (e.g. NAD83 vs. WGS84) are what you expect. Verify direction against a surveyed mark using [coordinate transformation workflows in pyproj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/) before trusting the batch.
</details>

<details>
<summary>PROJ raises "grid not found" or heights are unchanged after a vertical warp</summary>

The required geoid grid is not installed. Run <code>projsync --system-directory --all</code> (or fetch the specific grid named in the error), and confirm <code>PROJ_DATA</code> points at the directory containing it. Until the grid is present, PROJ silently uses a null vertical transform, so the verification cross-check against a control point is mandatory.
</details>

<details>
<summary><code>srs.IsSame()</code> returns False for two CRS that should be identical</summary>

The two definitions differ in axis order, an attached vertical component, or a TOWGS84 parameter block. Compare them with <code>srs.ExportToProj4()</code> to see the discrepancy, and normalize axis handling with <code>srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)</code> before comparing, since GDAL 3 honors authority axis order by default.
</details>

<details>
<summary><code>gdalwarp</code> is killed by the OOM killer (exit code 137) on a large orthomosaic</summary>

The block cache plus the warp working set exceeded RAM. Lower the cache with <code>gdal.SetCacheMax</code> or the <code>--config GDAL_CACHEMAX 512</code> flag, ensure <code>-wo OPTIMIZE_SIZE=YES</code> is acceptable for your case, and write tiled BigTIFF so the writer streams blocks instead of buffering whole rows.
</details>

<details>
<summary>The bindings raise <code>TypeError</code> or a version mismatch on <code>from osgeo import gdal</code></summary>

The `osgeo` Python bindings were built against a different GDAL library than the one on the system path. Confirm <code>gdalinfo --version</code> matches <code>gdal.__version__</code>; if they differ, reinstall both from a single channel (conda-forge) into one clean environment rather than mixing pip wheels with a system GDAL.
</details>

## Related

- [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)
- [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [Automating Camera Intrinsic Matrix Extraction](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/automating-camera-intrinsic-matrix-extraction/)
- [Coordinate Transformation Workflows in pyproj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)

← [Core Photogrammetry Fundamentals for Python Pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/)
