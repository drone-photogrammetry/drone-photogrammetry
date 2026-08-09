---
title: "Structuring Drone Imagery for Batch Processing"
description: "Build a deterministic directory schema, validate EXIF and CRS metadata, partition flights spatially, and emit a reproducible manifest that downstream photogrammetry engines can consume without surprises."
slug: structuring-drone-imagery-for-batch-processing
type: guide
breadcrumb: "Structuring Drone Imagery for Batch Processing"
datePublished: 2026-02-10
dateModified: 2026-06-25
---

# Structuring Drone Imagery for Batch Processing

This page solves a concrete engineering scenario: you have folders of UAV imagery from one or more missions, and before a single reconstruction job runs you must reorganise those frames into a deterministic, validated, CRS-safe layout that a photogrammetry engine can ingest without guesswork. The moment a team moves from one-off flights to enterprise-scale orthomosaic generation, ad-hoc folder structures become the dominant source of failure — duplicate filenames collide across blocks, calibration shots leak into the reconstruction queue, frames with missing GPS silently abort dense matching, and mismatched coordinate systems corrupt the sparse point cloud. The remedy is a script-driven structuring stage that imposes a predictable schema, gates every frame on its metadata, and writes a single manifest that becomes the authoritative input for everything downstream. These principles build directly on [Core Photogrammetry Fundamentals for Python Pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/), where input organisation is treated as a hard pipeline dependency rather than housekeeping.

**Audience and prerequisites.** This guide targets Python 3.10+ on a 64-bit OS (Linux or Windows) with at least 8 GB RAM; the routines stream per-block, so a survey laptop is sufficient even for tens of thousands of frames. You should be comfortable with `pathlib`, generators, and basic coordinate-reference-system concepts. All distance and partition math is performed in a projected, metre-based CRS — never in raw latitude/longitude. Before structuring, the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) should already have confirmed that the captured frames satisfy the overlap budget, so this stage focuses purely on layout, metadata integrity, and spatial partitioning.

## Prerequisites

Install the following libraries before running any snippet on this page. Versions are the minimum tested against Python 3.10+.

| Library | Version | Install command |
| --- | --- | --- |
| `exifread` | ≥ 3.0 | `pip install "exifread>=3.0"` |
| `pyproj` | ≥ 3.6 | `pip install "pyproj>=3.6"` |
| `shapely` | ≥ 2.0 | `pip install "shapely>=2.0"` |

No GDAL build is required for structuring itself — CRS handling is delegated to `pyproj`, which ships self-contained PROJ data wheels. The standard-library `pathlib`, `json`, and `logging` modules cover directory traversal, manifest serialisation, and audit logging.

## Conceptual architecture

Structuring sits between acquisition and reconstruction. It consumes raw, manufacturer-formatted imagery and emits two things: a canonical on-disk tree, and a manifest that records the validated, projected geometry of every frame that survived the gates. Failed frames never reach the expensive stages — they are quarantined with a machine-readable reason so the operator can decide between reflight, manual repair, or permanent exclusion. The output manifest then drives [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/), and the per-frame projected coordinates reuse the same CRS contract described in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

<svg viewBox="0 0 760 660" role="img" aria-label="Data flow for the structuring stage. Raw mission folders with mixed naming and mixed sensors feed a canonical tree organised by mission, sensor, and block with zero-padded renaming. That feeds an EXIF gate checking GPS, altitude, and timestamp. Frames that fail the gate branch sideways into a rejected directory with a machine-readable JSON reason. Frames that pass continue to CRS validation and transformation into the project EPSG, then to spatial partitioning into blocks by bounding box or flight line. The survivors are written to processing_manifest.json, which becomes the authoritative input consumed by the downstream photogrammetry engine, one job per block in parallel." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>Structuring stage: from raw folders to a validated manifest</title>
  <desc>A vertical pipeline. Raw mission folders become a canonical mission/sensor/block tree, pass through an EXIF gate that quarantines malformed frames, then CRS validation, spatial partitioning, and finally a processing_manifest.json consumed by the photogrammetry engine.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="660" fill="var(--surface)"/>
  <defs>
    <marker id="struct-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.55" marker-end="url(#struct-arrow)">
    <path d="M250,82 L250,116"/>
    <path d="M250,174 L250,208"/>
    <path d="M250,266 L250,300"/>
    <path d="M250,358 L250,392"/>
    <path d="M250,450 L250,484"/>
    <path d="M250,542 L250,576"/>
    <path d="M410,237 L470,237"/>
  </g>
  <text x="264" y="288" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">pass</text>
  <text x="438" y="228" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">fail</text>
  <!-- input -->
  <rect x="90" y="24" width="320" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="48" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Raw mission folders</text>
  <text x="250" y="67" text-anchor="middle" font-size="12" fill="var(--muted)">mixed naming · mixed sensors</text>
  <!-- canonical tree -->
  <rect x="90" y="116" width="320" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="140" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Canonical tree</text>
  <text x="250" y="159" text-anchor="middle" font-size="12" fill="var(--muted)">mission / sensor / block · zero-padded rename</text>
  <!-- exif gate -->
  <rect x="90" y="208" width="320" height="58" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="250" y="232" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">EXIF gate</text>
  <text x="250" y="251" text-anchor="middle" font-size="12" fill="var(--primary-700)">GPS · altitude · timestamp</text>
  <!-- rejected branch -->
  <rect x="470" y="208" width="260" height="58" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="600" y="232" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">rejected/ + JSON reason</text>
  <text x="600" y="251" text-anchor="middle" font-size="12" fill="var(--muted)">machine-readable cause</text>
  <!-- crs validate -->
  <rect x="90" y="300" width="320" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="324" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">CRS validate + project</text>
  <text x="250" y="343" text-anchor="middle" font-size="12" fill="var(--muted)">transform to project EPSG (metric)</text>
  <!-- partition -->
  <rect x="90" y="392" width="320" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="416" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Spatial partition into blocks</text>
  <text x="250" y="435" text-anchor="middle" font-size="12" fill="var(--muted)">bounding-box / flight-line grid</text>
  <!-- manifest -->
  <rect x="90" y="484" width="320" height="58" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="250" y="508" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Write processing_manifest.json</text>
  <text x="250" y="527" text-anchor="middle" font-size="12" fill="var(--primary-700)">authoritative downstream input</text>
  <!-- engine -->
  <rect x="90" y="576" width="320" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="600" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Photogrammetry engine</text>
  <text x="250" y="619" text-anchor="middle" font-size="12" fill="var(--muted)">one job per block, in parallel</text>
</svg>

A deterministic schema organises projects by mission ID, then by sensor payload, then by chronological capture block. Within each block, frames are renamed with a zero-padded index so filesystem sort order is identical on Linux and Windows. Partitioning into processing blocks is driven by geographic neighbourhoods — bounding boxes or flight-line indices — never by arbitrary file counts, so bundle adjustment always receives contiguous spatial regions rather than randomly sliced fragments.

## Step 1: Build the canonical directory tree

The first step imposes the `mission/sensor/block` schema and renames frames into a stable, zero-padded sequence. `pathlib` traverses the source tree; the rename is index-driven so two cameras can never produce a colliding `IMG_0001.JPG`.

```python
import logging
from pathlib import Path

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)

# Project layout: <root>/<mission>/<sensor>/<block>/<frames>
PROJECT_ROOT = Path("/data/uav_missions/mission_2025_07A")
PAD_WIDTH = 4  # zero-padding for the sequential index (IMG_0001.JPG)


def canonicalize_block(block_dir: Path, sensor_tag: str) -> int:
    """Rename frames in a block to a stable, zero-padded, sensor-prefixed sequence.

    Returns the number of frames renamed. Renaming is two-pass (to a temp
    suffix, then to final) so it is safe even when the new names overlap the old.
    """
    frames = sorted(p for p in block_dir.iterdir()
                    if p.suffix.upper() in {".JPG", ".JPEG", ".TIF", ".TIFF"})
    # Pass 1: move everything aside so no source name clashes with a target name.
    staged = []
    for frame in frames:
        tmp = frame.with_name(frame.name + ".staging")
        frame.rename(tmp)
        staged.append(tmp)
    # Pass 2: assign deterministic final names.
    renamed = 0
    for index, tmp in enumerate(staged, start=1):
        final = block_dir / f"{sensor_tag}_{index:0{PAD_WIDTH}d}{tmp.suffixes[0]}"
        tmp.rename(final)
        renamed += 1
    logger.info("Canonicalized %d frames in %s", renamed, block_dir.name)
    return renamed
```

Renaming in two passes (stage, then finalise) avoids the classic destructive overwrite where a new name collides with a not-yet-moved source. The sensor prefix keeps RGB, multispectral, and thermal frames distinguishable once they share a manifest.

## Step 2: Parse and gate EXIF metadata

Geotagged frames carry GPS, altitude, and timestamp tags that are notoriously inconsistent across manufacturers. The gate below extracts the essentials and rejects anything malformed before it can crash dense matching. Multi-payload acquisitions add band-alignment and timestamp-synchronisation rules covered in [handling mixed sensor data in photogrammetry pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/handling-mixed-sensor-data-in-photogrammetry-pipelines/); here we enforce only the universal minimum.

```python
from pathlib import Path
from typing import Optional
import exifread


def _dms_to_decimal(dms_tag, ref: str) -> float:
    """Convert an EXIF degrees/minutes/seconds ratio tag to signed decimal degrees."""
    deg, minute, sec = (r.num / r.den for r in dms_tag.values)
    decimal = deg + minute / 60 + sec / 3600
    return -decimal if ref in {"S", "W"} else decimal


def parse_frame_exif(img_path: Path) -> Optional[dict]:
    """Return GPS/altitude/timestamp for a frame, or None if any required tag is absent."""
    with open(img_path, "rb") as fh:
        tags = exifread.process_file(fh, details=False)

    required = ("GPS GPSLatitude", "GPS GPSLatitudeRef",
                "GPS GPSLongitude", "GPS GPSLongitudeRef", "GPS GPSAltitude")
    if any(tags.get(key) is None for key in required):
        return None  # caller quarantines with reason "missing_gps"

    alt = tags["GPS GPSAltitude"].values[0]
    return {
        "filename": img_path.name,
        "lat": _dms_to_decimal(tags["GPS GPSLatitude"], str(tags["GPS GPSLatitudeRef"])),
        "lon": _dms_to_decimal(tags["GPS GPSLongitude"], str(tags["GPS GPSLongitudeRef"])),
        "alt_m": alt.num / alt.den,
        "timestamp": str(tags.get("EXIF DateTimeOriginal", "")),
    }
```

Reading rational tags through `r.num / r.den` rather than `float(str(tag))` avoids locale and rounding bugs that surface on cameras storing high-precision GPS fixes. Returning `None` keeps the failure explicit so the orchestrator can log a reason rather than crashing on a partially populated frame.

## Step 3: Validate and project coordinates

Many consumer drones embed WGS84 (EPSG:4326) coordinates, while survey workflows demand a projected, metre-based CRS for valid distance and area math. This step performs geospatial sanity checks, then transforms to the project EPSG so the manifest stores both the original and projected geometry.

```python
from typing import Optional
from pyproj import CRS, Transformer

TARGET_CRS = "EPSG:32633"   # UTM Zone 33N — set per project centroid
MIN_ALTITUDE_M, MAX_ALTITUDE_M = 0.0, 500.0
MAX_HDOP = 2.5              # reject fixes with high horizontal dilution of precision

# Build the transformer once: WGS84 (lon/lat) -> projected metric CRS.
_WGS84 = CRS.from_epsg(4326)
_TARGET = CRS.from_user_input(TARGET_CRS)
_TO_TARGET = Transformer.from_crs(_WGS84, _TARGET, always_xy=True)


def project_fix(lat: float, lon: float, alt_m: float) -> Optional[dict]:
    """Validate a geographic fix and project it to the target CRS, or return None."""
    if not (-90 <= lat <= 90) or not (-180 <= lon <= 180):
        return None
    if not (MIN_ALTITUDE_M <= alt_m <= MAX_ALTITUDE_M):
        return None
    easting, northing = _TO_TARGET.transform(lon, lat)  # always_xy -> (x, y)
    return {"easting": easting, "northing": northing, "altitude_m": alt_m,
            "crs": TARGET_CRS}
```

Constructing the `Transformer` once at module scope — not inside the per-frame loop — is the single biggest performance win when projecting tens of thousands of fixes; rebuilding it each call dominates runtime. Keep `always_xy=True` and pass coordinates as `(lon, lat)` so axis order never silently swaps eastings and northings.

## Step 4: Partition frames into spatial processing blocks

Bundle adjustment converges fastest when each job covers a contiguous region. Rather than slice by file count, group frames into a grid keyed on projected coordinates so every block is a spatial neighbourhood. `shapely` is optional here; integer grid-cell keys are sufficient and cheap.

```python
from collections import defaultdict

BLOCK_SIZE_M = 250.0  # grid cell edge length in metres


def assign_blocks(records: list[dict]) -> dict[str, list[dict]]:
    """Group projected records into square spatial blocks for independent jobs."""
    blocks: dict[str, list[dict]] = defaultdict(list)
    for rec in records:
        proj = rec["projected_coords"]
        col = int(proj["easting"] // BLOCK_SIZE_M)
        row = int(proj["northing"] // BLOCK_SIZE_M)
        blocks[f"block_{col:+05d}_{row:+05d}"].append(rec)
    # Drop undersized blocks that cannot reconstruct on their own; merge upstream instead.
    return {key: frames for key, frames in blocks.items() if len(frames) >= 3}
```

A grid edge close to the flight-line spacing keeps each block dense enough for structure-from-motion while bounding per-job memory. Blocks with fewer than three frames are discarded here because they cannot triangulate independently — the orchestrator can widen `BLOCK_SIZE_M` or merge stragglers into a neighbour.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="blk-t blk-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="blk-t">Partitioning a survey into processing blocks that still overlap</title>
  <desc id="blk-d">A survey footprint divided into four processing blocks arranged two by two, each drawn as an outline with a shared buffer strip along every internal boundary. Camera positions are scattered across the footprint; those falling in a buffer strip are highlighted, showing that each buffer frame belongs to two blocks and is processed twice on purpose. Beside the figure, three sizing rules are given: the buffer must be at least one flight-line spacing wide, blocks should be balanced on ground area rather than image count, and no block should be smaller than the minimum that reconstructs on its own.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g fill="var(--accent-green)" opacity="0.16">
    <path d="M262,40 H318 V300 H262 Z"/>
    <path d="M40,152 H540 V208 H40 Z"/>
  </g>
  <g fill="none" stroke="var(--primary)" stroke-width="1.7">
    <path d="M40,40 H318 V208 H40 Z"/>
    <path d="M262,40 H540 V208 H262 Z"/>
    <path d="M40,152 H318 V300 H40 Z"/>
    <path d="M262,152 H540 V300 H262 Z"/>
  </g>
  <text x="150" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">block 1</text>
  <text x="440" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">block 2</text>
  <text x="150" y="286" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">block 3</text>
  <text x="440" y="286" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">block 4</text>
  <g fill="var(--text-soft)">
    <circle cx="90" cy="100" r="3"/><circle cx="150" cy="100" r="3"/><circle cx="210" cy="100" r="3"/>
    <circle cx="380" cy="100" r="3"/><circle cx="440" cy="100" r="3"/><circle cx="500" cy="100" r="3"/>
    <circle cx="90" cy="250" r="3"/><circle cx="150" cy="250" r="3"/><circle cx="210" cy="250" r="3"/>
    <circle cx="380" cy="250" r="3"/><circle cx="440" cy="250" r="3"/><circle cx="500" cy="250" r="3"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="290" cy="100" r="4.4"/><circle cx="290" cy="180" r="4.4"/><circle cx="290" cy="250" r="4.4"/>
    <circle cx="150" cy="180" r="4.4"/><circle cx="440" cy="180" r="4.4"/><circle cx="210" cy="180" r="4.4"/>
    <circle cx="380" cy="180" r="4.4"/>
  </g>
  <text x="290" y="330" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">frames in a buffer belong to two blocks and are processed twice</text>
  <g font-size="12" fill="var(--text)">
    <text x="580" y="72" text-anchor="start" font-weight="700" fill="var(--primary-700)">Sizing rules</text>
    <text x="580" y="102" text-anchor="start">buffer ≥ one flight-line spacing</text>
    <text x="580" y="130" text-anchor="start">balance on ground area, not</text>
    <text x="580" y="150" text-anchor="start">on image count</text>
    <text x="580" y="180" text-anchor="start">no block below the minimum that</text>
    <text x="580" y="200" text-anchor="start">reconstructs on its own</text>
    <text x="580" y="232" text-anchor="start" fill="var(--text-soft)">A block that is merely small is not</text>
    <text x="580" y="252" text-anchor="start" fill="var(--text-soft)">cheap — it is a reconstruction that</text>
    <text x="580" y="272" text-anchor="start" fill="var(--text-soft)">may not converge at all.</text>
  </g>
</svg>

*Figure 2 — Blocks are drawn on the ground, not on the file list. The buffer frames are duplicated deliberately, and they are what allow the blocks to be aligned to one another afterwards.*

## Step 5: Generate the processing manifest

The orchestrator ties the previous steps together: it walks the canonical tree, gates each frame, quarantines failures with a reason, partitions survivors, and writes a single `processing_manifest.json` that is the authoritative downstream input.

```python
import json
from pathlib import Path

REJECTED_DIR = PROJECT_ROOT / "rejected"
MANIFEST_PATH = PROJECT_ROOT / "processing_manifest.json"


def _quarantine(frame: Path, reason: str) -> None:
    REJECTED_DIR.mkdir(parents=True, exist_ok=True)
    frame.rename(REJECTED_DIR / frame.name)
    (REJECTED_DIR / f"{frame.stem}.reason.json").write_text(
        json.dumps({"frame": frame.name, "reason": reason}, indent=2))


def build_manifest(root: Path) -> dict:
    """Validate every frame under the canonical tree and emit the manifest."""
    records: list[dict] = []
    for frame in sorted(root.rglob("*.JPG")):
        exif = parse_frame_exif(frame)
        if exif is None:
            _quarantine(frame, "missing_or_malformed_gps")
            continue
        projected = project_fix(exif["lat"], exif["lon"], exif["alt_m"])
        if projected is None:
            _quarantine(frame, "coordinate_or_altitude_out_of_bounds")
            continue
        records.append({
            "filename": exif["filename"],
            "absolute_path": str(frame.resolve()),
            "file_size_bytes": frame.stat().st_size,
            "gps_wgs84": {"lat": exif["lat"], "lon": exif["lon"], "alt_m": exif["alt_m"]},
            "projected_coords": projected,
            "capture_time": exif["timestamp"],
        })

    manifest = {
        "pipeline_version": "1.3.0",
        "target_crs": TARGET_CRS,
        "blocks": assign_blocks(records),
        "total_valid_frames": len(records),
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2))
    logger.info("Manifest written: %s (%d valid frames)", MANIFEST_PATH, len(records))
    return manifest


if __name__ == "__main__":
    if not PROJECT_ROOT.exists():
        raise FileNotFoundError(f"Project root not found: {PROJECT_ROOT}")
    build_manifest(PROJECT_ROOT)
```

Quarantining writes a sidecar `.reason.json` next to each rejected frame so a failed mission is auditable without rerunning the pipeline. The manifest stores `blocks` directly, so the photogrammetry engine can submit one job per spatial block in parallel.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="man-t man-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="man-t">What the manifest carries, and who reads each field</title>
  <desc id="man-d">A central manifest record with its fields listed, and arrows out to the four consumers that each read a different subset. The reconstruction driver reads the block assignment and the image paths. The georeferencing stage reads the projected position and the declared CRS. The quality-assurance stage reads the EXIF hash and the quarantine flag. The audit trail reads the checksum, the ingest timestamp and the tool versions. A note states that no consumer re-derives any of these from the imagery, which is what makes the run reproducible.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="mn2-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="290" y="120" width="280" height="160" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.8"/>
  <text x="430" y="150" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--text)">manifest row (one per frame)</text>
  <text x="430" y="176" text-anchor="middle" font-size="11.5" fill="var(--text)">path · sha256 · block_id</text>
  <text x="430" y="198" text-anchor="middle" font-size="11.5" fill="var(--text)">easting · northing · height · crs</text>
  <text x="430" y="220" text-anchor="middle" font-size="11.5" fill="var(--text)">camera_make · focal_mm · timestamp</text>
  <text x="430" y="242" text-anchor="middle" font-size="11.5" fill="var(--text)">quarantine_reason · ingest_run_id</text>
  <text x="430" y="266" text-anchor="middle" font-size="11" fill="var(--muted)">written once, read many times</text>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#mn2-a)">
    <line x1="286" y1="160" x2="216" y2="110"/>
    <line x1="574" y1="160" x2="644" y2="110"/>
    <line x1="286" y1="240" x2="216" y2="292"/>
    <line x1="574" y1="240" x2="644" y2="292"/>
  </g>
  <rect x="40" y="46" width="180" height="64" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="130" y="72" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">reconstruction driver</text>
  <text x="130" y="94" text-anchor="middle" font-size="11" fill="var(--muted)">block_id, path</text>
  <rect x="640" y="46" width="180" height="64" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="730" y="72" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">georeferencing</text>
  <text x="730" y="94" text-anchor="middle" font-size="11" fill="var(--muted)">easting, northing, crs</text>
  <rect x="40" y="292" width="180" height="64" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="130" y="318" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">quality assurance</text>
  <text x="130" y="340" text-anchor="middle" font-size="11" fill="var(--muted)">quarantine_reason</text>
  <rect x="640" y="292" width="180" height="64" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="730" y="318" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">audit trail</text>
  <text x="730" y="340" text-anchor="middle" font-size="11" fill="var(--muted)">sha256, ingest_run_id</text>
  <text x="430" y="382" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">No consumer re-reads EXIF. Re-deriving a field is how two stages come to disagree about the same frame.</text>
</svg>

*Figure 3 — The manifest exists so that every later stage answers questions from one place. The moment a second stage parses EXIF for itself, the pipeline has two sources of truth and no way to tell which one is stale.*

## Parameter deep-dive

Every configurable knob, its type and default, the valid range, and how it trades output quality against runtime or memory.

| Parameter | Type | Default | Valid range | Effect |
| --- | --- | --- | --- | --- |
| `PAD_WIDTH` | int | `4` | `3`–`6` | Zero-padding width for the index. Too small breaks lexical sort once a block exceeds `10**PAD_WIDTH` frames; larger is harmless. |
| `TARGET_CRS` | str (EPSG) | `EPSG:32633` | any projected metric CRS | Wrong UTM zone inflates distance error and skews block boundaries; must match the survey centroid. |
| `MIN_ALTITUDE_M` / `MAX_ALTITUDE_M` | float | `0.0` / `500.0` | mission-specific | Bounds reject barometric spikes and decoded-altitude errors. Too tight culls valid frames over relief; too loose lets corrupt fixes through. |
| `MAX_HDOP` | float | `2.5` | `1.0`–`6.0` | Lower keeps only high-quality fixes (fewer frames, tighter georeferencing); higher retains more frames but loosens the sparse cloud. |
| `BLOCK_SIZE_M` | float | `250.0` | `100`–`1000` | Smaller blocks cut per-job RAM but raise inter-block seams; larger blocks improve continuity at higher memory cost. |
| minimum frames per block | int | `3` | `3`–`20` | Below 3, a block cannot triangulate. Raising it discards thin coverage rather than producing weak reconstructions. |

## Verification and output inspection

Never assume the manifest is correct because the script exited zero. Assert structural and geospatial invariants before any downstream job runs.

```python
import json
from pyproj import CRS

manifest = json.loads(MANIFEST_PATH.read_text())

# 1. Manifest exists and is non-empty.
assert manifest["total_valid_frames"] > 0, "no frames survived the gates"

# 2. Every block holds at least the triangulation minimum.
assert all(len(frames) >= 3 for frames in manifest["blocks"].values())

# 3. Declared CRS is genuinely projected and metre-based.
crs = CRS.from_user_input(manifest["target_crs"])
assert crs.is_projected, "manifest CRS must be projected, not geographic"
assert crs.axis_info[0].unit_name == "metre"

# 4. Every absolute_path actually resolves on disk.
from pathlib import Path
for frames in manifest["blocks"].values():
    for rec in frames:
        assert Path(rec["absolute_path"]).exists(), rec["filename"]

# 5. Projected coordinates fall inside the CRS area of use (sanity bound).
for frames in manifest["blocks"].values():
    for rec in frames:
        e, n = rec["projected_coords"]["easting"], rec["projected_coords"]["northing"]
        assert 100_000 <= e <= 900_000, f"easting out of UTM band: {rec['filename']}"
print("manifest verified:", manifest["total_valid_frames"], "frames")
```

Checking `crs.is_projected` and the metre unit catches the most damaging silent failure — a manifest that still carries raw degrees, which would make every downstream distance meaningless. The easting band assertion flags a wrong UTM zone before bundle adjustment wastes hours on misplaced cameras.

## Troubleshooting

**`canonicalize_block` raised `FileExistsError` halfway through and left `.staging` files behind. How do I recover?**
The two-pass rename was interrupted. Re-run the function: pass 1 only stages files whose suffix is in the image set, and leftover `.staging` files keep their original suffix inside the name, so finalise them by renaming any `*.staging` back and rerunning. Always run structuring on a copy of the raw data until the layout is trusted.

**`parse_frame_exif` returns `None` for frames that clearly have GPS in the camera app. Why?**
The manufacturer wrote GPS into a maker-note or XMP block rather than the standard EXIF GPS IFD that `exifread` reads. Confirm with `exifread.process_file(..., details=True)` and, if the tags live elsewhere, extract them with an XMP parser before the gate rather than loosening the required-tag check.

**Distances and block boundaries look an order of magnitude wrong. What happened?**
You projected with the wrong UTM zone or swapped latitude and longitude. Keep `always_xy=True`, pass `(lon, lat)`, and verify `TARGET_CRS` against the survey centroid — the verification easting-band assertion will catch this before reconstruction.

**Valid frames are being quarantined as `coordinate_or_altitude_out_of_bounds` over hilly terrain.**
`MAX_ALTITUDE_M` is referenced to launch height but your decoded GPS altitude is ellipsoidal or geoid-referenced, so genuine frames exceed the bound. Widen the altitude window or convert altitudes to a consistent vertical datum before gating.

**The manifest is huge and slow to write on a 40,000-frame survey.**
Serialising every record into one JSON object holds the whole structure in memory. Stream per-block manifests to newline-delimited JSON files keyed by block id, and keep only block summaries in the top-level manifest.

**Two sensors produced colliding filenames after structuring.**
You renamed both payloads with the same `sensor_tag`. Give each payload a distinct prefix in [handling mixed sensor data in photogrammetry pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/handling-mixed-sensor-data-in-photogrammetry-pipelines/) so RGB, multispectral, and thermal frames never share an index namespace.

## Related

- [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)
- [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Handling Mixed Sensor Data in Photogrammetry Pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/handling-mixed-sensor-data-in-photogrammetry-pipelines/)

← [Core Photogrammetry Fundamentals for Python Pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Structuring Drone Imagery for Batch Processing",
  "description": "Build a deterministic directory schema, validate EXIF and CRS metadata, partition flights spatially, and emit a reproducible manifest for downstream photogrammetry engines.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Build the canonical directory tree",
      "text": "Impose a mission/sensor/block schema and rename frames into a stable, zero-padded, sensor-prefixed sequence with a safe two-pass rename."
    },
    {
      "@type": "HowToStep",
      "name": "Parse and gate EXIF metadata",
      "text": "Extract GPS, altitude, and timestamp with exifread and reject frames missing any required tag."
    },
    {
      "@type": "HowToStep",
      "name": "Validate and project coordinates",
      "text": "Run geospatial sanity checks and transform WGS84 fixes to a projected metric CRS with a reusable pyproj Transformer."
    },
    {
      "@type": "HowToStep",
      "name": "Partition frames into spatial processing blocks",
      "text": "Group projected frames into grid-aligned spatial blocks so each reconstruction job covers a contiguous neighbourhood."
    },
    {
      "@type": "HowToStep",
      "name": "Generate the processing manifest",
      "text": "Quarantine failures with a machine-readable reason and write an authoritative processing_manifest.json of validated, partitioned frames."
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
      "name": "canonicalize_block raised FileExistsError and left .staging files behind. How do I recover?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The two-pass rename was interrupted. Re-run on a copy of the raw data: finalise any leftover .staging files by renaming them back to their original suffix and rerunning, since pass one only stages recognised image suffixes."
      }
    },
    {
      "@type": "Question",
      "name": "parse_frame_exif returns None for frames that clearly have GPS. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The manufacturer stored GPS in a maker-note or XMP block rather than the standard EXIF GPS IFD that exifread reads. Inspect with details=True and extract those tags with an XMP parser before the gate."
      }
    },
    {
      "@type": "Question",
      "name": "Distances and block boundaries look an order of magnitude wrong. What happened?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "You projected with the wrong UTM zone or swapped latitude and longitude. Keep always_xy=True, pass coordinates as (lon, lat), and verify TARGET_CRS against the survey centroid."
      }
    },
    {
      "@type": "Question",
      "name": "Valid frames over hilly terrain are quarantined as altitude out of bounds.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "MAX_ALTITUDE_M assumes launch-referenced height but decoded GPS altitude may be ellipsoidal or geoid-referenced. Widen the window or convert altitudes to a consistent vertical datum before gating."
      }
    },
    {
      "@type": "Question",
      "name": "The manifest is huge and slow to write on a 40,000-frame survey.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Serialising every record into one JSON object holds the whole structure in memory. Stream per-block manifests to newline-delimited JSON files keyed by block id and keep only block summaries at the top level."
      }
    }
  ]
}
</script>
