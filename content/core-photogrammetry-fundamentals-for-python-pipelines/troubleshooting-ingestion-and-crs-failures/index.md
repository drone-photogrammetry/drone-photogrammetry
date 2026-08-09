---
title: "Troubleshooting Ingestion and CRS Failures"
description: "A diagnostic methodology for drone-pipeline ingestion and CRS failures: malformed EXIF GPS, mixed-sensor metadata, wrong EPSG, axis-order swaps, vertical datum drift, and TIFF conversion pitfalls."
slug: troubleshooting-ingestion-and-crs-failures
type: guide
breadcrumb: "Troubleshooting Ingestion and CRS Failures"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Troubleshooting Ingestion and CRS Failures

Most reconstruction disasters are not reconstruction bugs — they are ingestion and coordinate-reference-system (CRS) defects that entered the pipeline unchecked and only surfaced hours later as a warped orthomosaic, a model floating in the ocean, or a hard crash inside PROJ. This page is the diagnostic reference for the entire Fundamentals stage: it collects the ingestion and CRS failure modes that recur across drone survey work — malformed or missing EXIF GPS, mixed-sensor metadata, wrong or ambiguous EPSG codes, axis-order swaps, vertical datum drift, batch-structure mistakes, and TIFF-conversion pitfalls — and gives you a single repeatable methodology to localize any of them to a specific stage before you attempt a fix. Rather than a grab-bag of tips, it is a decision procedure: reproduce the failure on the smallest possible input, inspect the EXIF and CRS metadata, isolate which stage first corrupts the data, and only then apply the targeted remediation that the deeper pages implement in full. This aggregator sits under [core photogrammetry fundamentals for Python pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/) and points outward to every fix it references.

**Audience and prerequisites.** This guide targets Python 3.10+ on a 64-bit OS with GDAL 3.4+ and PROJ 9+ installed. You should understand EXIF sub-IFDs, EPSG authority codes, the difference between geographic and projected CRSs, and ellipsoidal versus orthometric height. The methodology is deliberately tool-light: you need only enough tooling to *read* metadata (Pillow or exiftool), *interrogate* a CRS (pyproj), and *inspect* a raster (GDAL). The fixes themselves live in the linked pages; this page's job is to tell you which one you need.

## Prerequisites

Install the inspection stack into an isolated environment. The single most consequential detail is that GDAL and pyproj must resolve the *same* PROJ build and data directory — a mismatch is itself one of the failure modes catalogued below, so verify it before you trust any CRS diagnosis.

| Library | Minimum version | Install command | Role in diagnosis |
| --- | --- | --- | --- |
| Python | 3.10 | (system / pyenv) | `match` on symptom class, typed metadata records |
| Pillow | ≥ 10.0 | `pip install "Pillow>=10"` | Read EXIF GPS and sensor sub-IFDs |
| exiftool | ≥ 12.0 | system package manager | Ground-truth EXIF dump when Pillow disagrees |
| GDAL (`osgeo`) | ≥ 3.4 | `conda install -c conda-forge gdal>=3.4` | Inspect raster CRS, geotransform, band stats |
| pyproj | ≥ 3.6 | `pip install "pyproj>=3.6"` | Parse EPSG/WKT, check axis order and area of use |

Confirm parity with `python -c "import pyproj, osgeo.gdal as g; print(pyproj.proj_version_str, g.__version__)"`. If the PROJ version pyproj reports differs from the one GDAL was built against, expect the CRS-lookup crash covered in [fixing GDAL PROJ database context errors](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/fixing-gdal-proj-database-context-errors/) and resolve that before chasing any other symptom.

## How this section is organized

This page fans out to the deep-dives that fix each failure class. Malformed GPS metadata is diagnosed with the routine in [how to validate EXIF GPS data before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/); CRS parsing, axis order, and reprojection rules live in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/); batch layout and mixed-sensor separation are covered by [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/); the PROJ-environment crash has its own deep dive in [fixing GDAL PROJ database context errors](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/fixing-gdal-proj-database-context-errors/); and the reconstruction engine that consumes the cleaned inputs is wired up in [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/). The decision tree below is how you route a symptom to the right one of those pages.

<svg viewBox="0 0 820 360" role="img" aria-labelledby="tic-title tic-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:800px;margin:0 auto;font-family:inherit">
  <title id="tic-title">Diagnostic decision tree routing an ingestion or CRS symptom to its root cause and fix</title>
  <desc id="tic-desc">A decision tree. The root, an ingestion or CRS failure, branches into four detectable symptoms across a row. Symptom one is positions collapsing to Null Island, detected when latitude and longitude are both near zero, whose cause is malformed or missing EXIF GPS. Symptom two is a kilometre-scale horizontal offset, detected when the output envelope falls outside the project area of use, whose cause is an axis-order swap or a wrong EPSG code. Symptom three is heights off by twenty to forty metres, detected by comparing against a known geoid height, whose cause is vertical datum or geoid drift. Symptom four is a hard PROJ or CRS lookup crash, detected by a PROJ exception mentioning proj.db, whose cause is a PROJ_DATA path or a GDAL to PROJ build mismatch.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="360" fill="var(--surface)"/>
  <defs>
    <marker id="tic-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <!-- root -->
  <rect x="310" y="16" width="200" height="48" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="410" y="37" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">Ingestion / CRS failure</text>
  <text x="410" y="55" text-anchor="middle" font-size="11" fill="var(--primary-700)">start here · isolate the stage</text>
  <!-- root to symptoms connectors -->
  <g stroke="currentColor" stroke-width="1.3" fill="none">
    <path d="M410 64 L410 88 L104 88 L104 112" marker-end="url(#tic-head)"/>
    <path d="M410 64 L410 88 L308 88 L308 112" marker-end="url(#tic-head)"/>
    <path d="M410 64 L410 88 L512 88 L512 112" marker-end="url(#tic-head)"/>
    <path d="M410 64 L410 88 L716 88 L716 112" marker-end="url(#tic-head)"/>
  </g>
  <!-- symptom row -->
  <rect x="16" y="114" width="176" height="64" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="104" y="136" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Null Island collapse</text>
  <text x="104" y="155" text-anchor="middle" font-size="10.5" fill="var(--muted)">lat, lon ≈ 0</text>
  <text x="104" y="170" text-anchor="middle" font-size="10.5" fill="var(--muted)">model in the sea</text>
  <rect x="220" y="114" width="176" height="64" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="308" y="136" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">km-scale offset</text>
  <text x="308" y="155" text-anchor="middle" font-size="10.5" fill="var(--muted)">envelope outside</text>
  <text x="308" y="170" text-anchor="middle" font-size="10.5" fill="var(--muted)">area of use</text>
  <rect x="424" y="114" width="176" height="64" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="512" y="136" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Height off 20–40 m</text>
  <text x="512" y="155" text-anchor="middle" font-size="10.5" fill="var(--muted)">dz vs known</text>
  <text x="512" y="170" text-anchor="middle" font-size="10.5" fill="var(--muted)">geoid height</text>
  <rect x="628" y="114" width="176" height="64" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="716" y="136" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">PROJ / CRS crash</text>
  <text x="716" y="155" text-anchor="middle" font-size="10.5" fill="var(--muted)">exception names</text>
  <text x="716" y="170" text-anchor="middle" font-size="10.5" fill="var(--muted)">proj.db</text>
  <!-- symptom to cause connectors -->
  <g stroke="currentColor" stroke-width="1.3" fill="none">
    <line x1="104" y1="178" x2="104" y2="222" marker-end="url(#tic-head)"/>
    <line x1="308" y1="178" x2="308" y2="222" marker-end="url(#tic-head)"/>
    <line x1="512" y1="178" x2="512" y2="222" marker-end="url(#tic-head)"/>
    <line x1="716" y1="178" x2="716" y2="222" marker-end="url(#tic-head)"/>
  </g>
  <!-- cause row -->
  <rect x="16" y="224" width="176" height="82" rx="8" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.4"/>
  <text x="104" y="250" text-anchor="middle" font-size="11.5" fill="var(--text)">Malformed / missing</text>
  <text x="104" y="267" text-anchor="middle" font-size="11.5" fill="var(--text)">EXIF GPS</text>
  <text x="104" y="290" text-anchor="middle" font-size="10.5" fill="var(--muted)">validate before SfM</text>
  <rect x="220" y="224" width="176" height="82" rx="8" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.4"/>
  <text x="308" y="250" text-anchor="middle" font-size="11.5" fill="var(--text)">Axis swap or</text>
  <text x="308" y="267" text-anchor="middle" font-size="11.5" fill="var(--text)">wrong EPSG</text>
  <text x="308" y="290" text-anchor="middle" font-size="10.5" fill="var(--muted)">always_xy · verify code</text>
  <rect x="424" y="224" width="176" height="82" rx="8" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.4"/>
  <text x="512" y="250" text-anchor="middle" font-size="11.5" fill="var(--text)">Vertical datum /</text>
  <text x="512" y="267" text-anchor="middle" font-size="11.5" fill="var(--text)">geoid drift</text>
  <text x="512" y="290" text-anchor="middle" font-size="10.5" fill="var(--muted)">use compound CRS</text>
  <rect x="628" y="224" width="176" height="82" rx="8" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.4"/>
  <text x="716" y="250" text-anchor="middle" font-size="11.5" fill="var(--text)">PROJ_DATA path /</text>
  <text x="716" y="267" text-anchor="middle" font-size="11.5" fill="var(--text)">build mismatch</text>
  <text x="716" y="290" text-anchor="middle" font-size="10.5" fill="var(--muted)">set env · pin versions</text>
  <!-- footer note -->
  <text x="410" y="336" text-anchor="middle" font-size="11" fill="var(--muted)">Mixed-sensor and batch-structure faults present as any of the above — separate by camera model first.</text>
</svg>

The four steps below are the methodology that populates that tree: you reproduce, you inspect metadata, you isolate the stage, and you dispatch to the fix.

## Step 1: Reproduce the failure on the smallest input and pin the environment

An intermittent ingestion bug that "only happens on the big flight" is almost always deterministic on a two-image subset once you control the environment. The first move is to shrink the input to the smallest set that still fails and to snapshot the versions that govern CRS behaviour, because a result that changes between machines is itself a diagnosis (a PROJ mismatch) rather than random noise. Capture the environment and the failing set together so the reproduction is portable to a colleague or a CI runner.

```python
import sys
import shutil
import logging
from pathlib import Path

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

def snapshot_environment() -> dict[str, str]:
    """Record the versions that actually decide CRS and metadata behaviour."""
    import pyproj
    from osgeo import gdal
    from PIL import __version__ as pil_version
    env = {
        "python": sys.version.split()[0],
        "gdal": gdal.__version__,
        "proj": pyproj.proj_version_str,
        "pyproj": pyproj.__version__,
        "pillow": pil_version,
        "proj_data_dir": pyproj.datadir.get_data_dir(),
    }
    for k, v in env.items():
        logging.info("env %-14s %s", k, v)
    return env

def minimal_failing_set(src: Path, dst: Path, names: list[str]) -> Path:
    """Copy just the frames that reproduce the failure into an isolated folder."""
    (dst / "images").mkdir(parents=True, exist_ok=True)
    for name in names:
        shutil.copy2(src / name, dst / "images" / name)
    logging.info("Reproduction set: %d frames in %s", len(names), dst)
    return dst
```

The `proj_data_dir` line is the one operators overlook: if it points somewhere that does not contain `proj.db`, every CRS lookup downstream is already doomed, and you save hours by catching it here rather than mid-reconstruction. With a portable reproduction in hand, move to the metadata inspection that tells you *what* is wrong.

## Step 2: Inspect EXIF GPS and sensor metadata

Ingestion failures that manifest as collapsed or offset positions begin in the EXIF. Read the GPS sub-IFD and, critically, the camera make and model in the same pass — because a "mixed-sensor" flight silently blends two intrinsic models and two GPS-offset conventions into one bundle, and the only reliable tell is that the frames report different `Make`/`Model` tags. This inspection does not fix anything; it classifies the frame so Step 4 can dispatch it.

```python
from pathlib import Path
from PIL import Image
from PIL.ExifTags import GPSTAGS, IFD

def inspect_metadata(path: Path) -> dict[str, object]:
    """Extract sensor identity and raw GPS presence for one frame."""
    with Image.open(path) as img:
        exif = img.getexif()
        make = exif.get(0x010F)                 # Make
        model = exif.get(0x0110)                # Model
        gps = exif.get_ifd(IFD.GPSInfo)         # GPS sub-IFD (0x8825)
    tags = {GPSTAGS.get(k, k): v for k, v in gps.items()} if gps else {}
    has_coords = "GPSLatitude" in tags and "GPSLongitude" in tags
    return {
        "file": path.name,
        "sensor": f"{make} {model}".strip(),
        "has_gps_ifd": bool(gps),
        "has_coords": has_coords,
        "lat_ref": tags.get("GPSLatitudeRef"),
        "lon_ref": tags.get("GPSLongitudeRef"),
    }

def sensor_set(image_dir: Path) -> set[str]:
    """More than one entry means a mixed-sensor batch that must be split."""
    return {inspect_metadata(p)["sensor"] for p in sorted(image_dir.glob("*.JPG"))}
```

If `sensor_set` returns more than one distinct camera, stop and separate the flight by model before anything else — the mixed-sensor handling in [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) is the correct fix, and no amount of CRS tuning will rescue a bundle built from two cameras. If the sensor is uniform but coordinates are missing, zeroed, or hemisphere-flipped, hand the frame to the [EXIF GPS validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/), which enumerates every GPS failure code.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="dtree-t dtree-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dtree-t">Separating a metadata fault from a projection fault in two questions</title>
  <desc id="dtree-d">A two-question triage. The first question asks whether the coordinates are wrong by a large amount, thousands of kilometres or landing at the origin. If yes, the fault is in reading the metadata — EXIF parsing, axis order or a dropped hemisphere reference — and the fix is at ingest. If no, the second question asks whether the offset is roughly constant across the whole survey. A constant offset points at a datum or geoid problem, while an offset that varies across the block points at the reconstruction geometry rather than at the coordinates. Each leaf names the page that covers the fix.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="dt-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <polygon points="240,30 420,86 240,142 60,86" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="240" y="82" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">wrong by kilometres,</text>
  <text x="240" y="100" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">or sitting at (0, 0)?</text>
  <line x1="424" y1="86" x2="516" y2="86" stroke="currentColor" stroke-width="1.5" marker-end="url(#dt-a)"/>
  <text x="470" y="76" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">yes</text>
  <rect x="520" y="52" width="300" height="70" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="670" y="80" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">metadata fault — fix at ingest</text>
  <text x="670" y="102" text-anchor="middle" font-size="11.5" fill="var(--text)">EXIF parse · axis order · hemisphere ref</text>
  <line x1="240" y1="142" x2="240" y2="176" stroke="currentColor" stroke-width="1.5" marker-end="url(#dt-a)"/>
  <text x="252" y="166" text-anchor="start" font-size="11" font-weight="700" fill="var(--text-soft)">no</text>
  <polygon points="240,178 420,234 240,290 60,234" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="240" y="230" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">is the offset the same</text>
  <text x="240" y="248" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">everywhere in the block?</text>
  <path d="M424,234 H470 V203" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#dt-a)"/>
  <text x="486" y="228" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">yes</text>
  <rect x="520" y="168" width="300" height="70" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="670" y="196" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">datum or geoid fault</text>
  <text x="670" y="218" text-anchor="middle" font-size="11.5" fill="var(--text)">missing grid · wrong vertical datum</text>
  <path d="M424,262 H470 V297" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="6 4" marker-end="url(#dt-a)"/>
  <text x="486" y="278" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text-soft)">no</text>
  <rect x="520" y="278" width="300" height="70" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="670" y="306" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">geometry fault, not coordinates</text>
  <text x="670" y="328" text-anchor="middle" font-size="11.5" fill="var(--text)">control layout · distortion · weak block</text>
  <text x="430" y="382" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Two questions, answerable from the coordinates alone, split three failure families that have nothing in common.</text>
</svg>

*Figure 2 — Almost every ingestion or CRS complaint resolves into one of three families, and the split is decided by magnitude and uniformity — both of which are measurable before any tool is opened.*

## Step 3: Interrogate and reconcile the CRS metadata

Once the EXIF is trusted, the remaining failures are coordinate-system failures: an ambiguous or wrong EPSG code, a swapped axis order, or a vertical datum mismatch. Interrogate the declared CRS directly — do not assume the number on the deliverable spec is the number in the file. The routine below parses the CRS, reports whether it is geographic or projected, prints the authority-declared axis order (the source of the classic easting/northing swap), and surfaces the area of use so an out-of-envelope output is caught as a wrong-zone error rather than a mystery.

```python
import pyproj

def interrogate_crs(crs_input: str) -> dict[str, object]:
    """Report the properties that cause silent CRS ingestion failures."""
    crs = pyproj.CRS.from_user_input(crs_input)
    axes = [(ax.abbrev, ax.direction) for ax in crs.axis_info]
    aou = crs.area_of_use
    return {
        "name": crs.name,
        "authority": crs.to_authority(),        # (auth, code) or None if ambiguous
        "is_geographic": crs.is_geographic,
        "is_projected": crs.is_projected,
        "axis_order": axes,                     # e.g. lat-first vs lon-first
        "is_vertical_compound": len(crs.sub_crs_list) > 1 if crs.is_compound else False,
        "area_of_use": (aou.west, aou.south, aou.east, aou.north) if aou else None,
    }

# A wrong-zone diagnosis: does the output envelope fall inside the CRS area of use?
def envelope_in_area_of_use(crs_input: str, cx: float, cy: float) -> bool:
    info = interrogate_crs(crs_input)
    w, s, e, n = info["area_of_use"]
    return w <= cx <= e and s <= cy <= n
```

Two results here map straight to fixes. If `to_authority()` returns `None`, the CRS string is ambiguous and must be pinned to an explicit EPSG code, per [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/). If `axis_order` shows a latitude-first authority, any code that fed raw `(x, y)` without `always_xy=True` produced swapped coordinates — the km-scale-offset branch of the tree. And if the CRS is not a vertical compound while the deliverable needs orthometric height, the 20–40 m height error is a geoid model that PROJ never applied.

## Step 4: Isolate the failing stage and dispatch the fix

With a classification in hand, the last step is a small dispatcher that maps the symptom to the stage that first corrupts the data and to the page that fixes it. Isolation matters because the *symptom* stage (a warped orthomosaic at export) is rarely the *cause* stage (a swapped axis at ingestion); fixing the export does nothing. The dispatcher below is not a magic repair — it is a router that turns a triage result into a single, unambiguous next action.

```python
from enum import Enum

class Symptom(Enum):
    NULL_ISLAND = "coords collapse to 0,0"
    KM_OFFSET = "envelope outside area of use"
    HEIGHT_DRIFT = "z off by 20-40 m"
    PROJ_CRASH = "PROJ cannot find proj.db"
    MIXED_SENSOR = "more than one camera model"

FIX_ROUTES = {
    Symptom.NULL_ISLAND: "validate EXIF GPS before processing",
    Symptom.KM_OFFSET: "managing coordinate reference systems in GDAL (axis/EPSG)",
    Symptom.HEIGHT_DRIFT: "managing coordinate reference systems in GDAL (compound CRS)",
    Symptom.PROJ_CRASH: "fixing GDAL PROJ database context errors",
    Symptom.MIXED_SENSOR: "structuring drone imagery for batch processing",
}

def dispatch(symptom: Symptom) -> str:
    """Route a classified symptom to the stage-specific remediation page."""
    route = FIX_ROUTES[symptom]
    logging.info("Isolated symptom %s -> fix: %s", symptom.name, route)
    return route
```

The value of the enum is that it forces you to *name* the failure before acting, which is what stops the common anti-pattern of re-running the whole reconstruction hoping a defect resolves itself. Each route corresponds to exactly one linked page below.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="env-t env-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="env-t">The environment facts that must be captured with a reproduction</title>
  <desc id="env-d">A record card listing the facts that determine whether a CRS or ingestion failure reproduces. It names the PROJ version and its data directory, the GDAL version, whether PROJ network access is enabled, the list of installed transformation grids, the rasterio and pyproj versions, and the locale, which affects decimal separators in some parsers. Beside it, a short note explains that a bug report without these is not reproducible, because two of them can differ between a developer machine and a container built from the same requirements file.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <rect x="50" y="46" width="440" height="264" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.6"/>
  <text x="270" y="78" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--primary-700)">capture with every reproduction</text>
  <g font-size="12" fill="var(--text)">
    <text x="80" y="112" text-anchor="start">pyproj.proj_version_str</text>
    <text x="80" y="140" text-anchor="start">pyproj.datadir.get_data_dir()</text>
    <text x="80" y="168" text-anchor="start">rasterio.__gdal_version__</text>
    <text x="80" y="196" text-anchor="start">PROJ_NETWORK — on or off</text>
    <text x="80" y="224" text-anchor="start">installed grid files (name and size)</text>
    <text x="80" y="252" text-anchor="start">pyproj / rasterio package versions</text>
    <text x="80" y="280" text-anchor="start">LC_NUMERIC — decimal separator</text>
  </g>
  <text x="670" y="92" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">Why each one matters</text>
  <text x="670" y="126" text-anchor="middle" font-size="11.5" fill="var(--text)">The data directory decides which</text>
  <text x="670" y="146" text-anchor="middle" font-size="11.5" fill="var(--text)">transformation is even available.</text>
  <text x="670" y="180" text-anchor="middle" font-size="11.5" fill="var(--text)">Network access decides whether a</text>
  <text x="670" y="200" text-anchor="middle" font-size="11.5" fill="var(--text)">missing grid is fetched or skipped.</text>
  <text x="670" y="234" text-anchor="middle" font-size="11.5" fill="var(--text)">Locale decides whether "48,14"</text>
  <text x="670" y="254" text-anchor="middle" font-size="11.5" fill="var(--text)">parses as one number or two.</text>
  <text x="670" y="292" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">Two of these differ routinely between</text>
  <text x="670" y="312" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">a laptop and its own container.</text>
</svg>

*Figure 3 — A CRS bug that "cannot be reproduced" is usually a bug that was reproduced against a different PROJ data directory. These seven lines make the difference between a report and a repro.*

## Symptom-signature table

Use this table as a fast lookup once you have run the inspection steps. Each row pairs a concrete symptom or error string with the stage it originates in, the Python detection you run, and the page that carries the full remediation.

| Symptom / error | Origin stage | Detection | Remediation |
| --- | --- | --- | --- |
| Model collapses to 0°N 0°E | EXIF ingestion | `abs(lat) < 1e-9 and abs(lon) < 1e-9` | [Validate EXIF GPS before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/) |
| Whole model offset by kilometres | CRS / axis order | `always_xy` omitted; envelope outside `area_of_use` | [Managing CRS in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) |
| Heights wrong by 20–40 m | Vertical datum | `dz` vs known geoid height exceeds tolerance | [Managing CRS in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) |
| `PROJ: Cannot find proj.db` | PROJ environment | `pyproj.datadir.get_data_dir()` lacks `proj.db` | [Fixing GDAL PROJ database context errors](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/fixing-gdal-proj-database-context-errors/) |
| Two intrinsic models in one bundle | Batch structure | `sensor_set()` returns > 1 entry | [Structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) |
| `KeyError` mid-batch on GPS tag | EXIF ingestion | tag-presence check fails on one frame | [Validate EXIF GPS before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/) |
| TIFF loses geotag after conversion | Format standardization | output raster `GetProjection()` empty | [Managing CRS in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) |
| `CRSError: Invalid projection` | CRS parsing | `to_authority()` returns `None` | [Managing CRS in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) |

## Verification and output inspection

After a fix, verify that the failure class you diagnosed is actually gone before re-running the full flight. The assertions below encode the three most common repairs — a non-null coordinate, a metre-based projected CRS with a known authority, and an output envelope that falls inside the CRS area of use.

```python
import pyproj

def verify_ingestion(lat: float, lon: float, crs_input: str,
                     cx: float, cy: float) -> None:
    """Assert the diagnosed failure class is resolved."""
    # 1. Not the Null Island collapse.
    assert not (abs(lat) < 1e-9 and abs(lon) < 1e-9), "coords still at 0,0"

    # 2. CRS is unambiguous, projected, and metre-based.
    crs = pyproj.CRS.from_user_input(crs_input)
    assert crs.to_authority() is not None, "CRS is still ambiguous"
    assert crs.is_projected, "target CRS is not projected"
    assert crs.axis_info[0].unit_name in {"metre", "meter"}, "CRS is not metre-based"

    # 3. Output centroid lands inside the CRS area of use (not a wrong zone).
    aou = crs.area_of_use
    assert aou.west <= cx <= aou.east and aou.south <= cy <= aou.north, "wrong zone"
    print("ingestion verified:", crs.to_authority())
```

Passing all three does not certify the whole pipeline, but it certifies that the specific defect you isolated no longer reaches the reconstruction engine. Feed the cleaned set forward to [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) and audit the final raster's CRS one more time at export.

## Troubleshooting

**Every image validates individually, yet the merged reconstruction still warps.**
Per-frame validation cannot catch a *mixed-sensor* batch: each camera's GPS and intrinsics are internally consistent, but blending two models warps the block. Run `sensor_set()` from Step 2 first; if it returns more than one camera, split the flight by model before reconstruction rather than tuning CRS parameters that were never the problem.

**The horizontal position is correct but the whole surface sits 30 m too low.**
You are mixing ellipsoidal and orthometric height. PROJ only applies a geoid shift when the target is a compound or 3D CRS and the geoid grid is installed. Confirm with `interrogate_crs`, build a compound target CRS, and verify the grid is present — the same vertical-datum handling described in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

**Results differ between my laptop and the CI runner for identical inputs.**
The two machines resolve different PROJ builds or data directories, so CRS operations select different paths — a non-reproducible result is a version diagnosis, not a data one. Run `snapshot_environment()` on both, pin `pyproj` and GDAL exactly, and if the crash names `proj.db`, follow [fixing GDAL PROJ database context errors](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/fixing-gdal-proj-database-context-errors/).

**Converting my JPEGs to TIFF stripped the geotag and now the CRS is gone.**
Format standardization that does not carry the EXIF/geo metadata forward silently unreferences the frame. Preserve the EXIF block on save and re-inspect with `GetProjection()`; the correct conversion is the one that round-trips the geotag, as shown in the [drone-image-to-TIFF workflow](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/python-script-to-convert-drone-images-to-tiff/).

**`pyproj.CRS.from_user_input` accepts my string but the output lands in the wrong hemisphere.**
The CRS parsed fine, so this is an axis-order or sign issue at *use*, not at parse. Check `axis_order` from Step 3: a latitude-first authority combined with raw `(x, y)` input swaps your coordinates. Rebuild every transformer with `always_xy=True` and re-verify the envelope against the area of use.

**A single corrupt frame kills the whole ingestion batch with an exception.**
One malformed EXIF record should never abort a run. Wrap per-frame inspection so a failure flags the frame and continues, exactly as the [EXIF GPS validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/) does by returning a status instead of raising, then quarantine flagged frames for review.

## Related

- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)
- [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [How to Validate EXIF GPS Data Before Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/)
- [Fixing GDAL PROJ Database Context Errors](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/fixing-gdal-proj-database-context-errors/)

← [Core Photogrammetry Fundamentals for Python Pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Troubleshooting Ingestion and CRS Failures",
  "description": "A repeatable methodology for drone-pipeline ingestion and CRS failures: reproduce on a minimal set, inspect EXIF and sensor metadata, interrogate the CRS, isolate the failing stage, and dispatch the fix.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Reproduce the failure on the smallest input and pin the environment",
      "text": "Shrink the input to the smallest failing subset and snapshot Python, GDAL, PROJ, pyproj, and the PROJ data directory so the reproduction is portable and version drift is caught early."
    },
    {
      "@type": "HowToStep",
      "name": "Inspect EXIF GPS and sensor metadata",
      "text": "Read the GPS sub-IFD together with camera make and model; more than one sensor means a mixed-sensor batch that must be split before any CRS work."
    },
    {
      "@type": "HowToStep",
      "name": "Interrogate and reconcile the CRS metadata",
      "text": "Parse the declared CRS and report authority, axis order, projected status, and area of use to expose ambiguous EPSG codes, axis swaps, and missing vertical datums."
    },
    {
      "@type": "HowToStep",
      "name": "Isolate the failing stage and dispatch the fix",
      "text": "Classify the symptom with an enum and route it to the single stage-specific remediation page rather than re-running the whole reconstruction."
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
      "name": "Every image validates individually, yet the merged reconstruction still warps. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Per-frame validation cannot catch a mixed-sensor batch: each camera is internally consistent but blending two intrinsic models warps the block. Run sensor_set() first and split the flight by camera model before reconstruction."
      }
    },
    {
      "@type": "Question",
      "name": "The horizontal position is correct but the whole surface sits 30 m too low.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "You are mixing ellipsoidal and orthometric height. PROJ only applies a geoid shift when the target is a compound or 3D CRS and the geoid grid is installed. Build a compound target CRS and confirm the grid is present."
      }
    },
    {
      "@type": "Question",
      "name": "Results differ between my laptop and the CI runner for identical inputs.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The machines resolve different PROJ builds or data directories, so CRS operations select different paths. Snapshot the environment on both, pin pyproj and GDAL, and if the crash names proj.db follow the PROJ database context fix."
      }
    },
    {
      "@type": "Question",
      "name": "Converting my JPEGs to TIFF stripped the geotag and now the CRS is gone.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Format standardization that does not carry the EXIF and geo metadata forward silently unreferences the frame. Preserve the EXIF block on save and re-inspect with GetProjection() so the conversion round-trips the geotag."
      }
    },
    {
      "@type": "Question",
      "name": "from_user_input accepts my string but the output lands in the wrong hemisphere.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The CRS parsed fine, so this is an axis-order or sign issue at use. A latitude-first authority combined with raw (x, y) input swaps coordinates. Rebuild every transformer with always_xy=True and re-verify the envelope against the area of use."
      }
    },
    {
      "@type": "Question",
      "name": "A single corrupt frame kills the whole ingestion batch with an exception.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "One malformed EXIF record should never abort a run. Wrap per-frame inspection so a failure flags the frame and continues, returning a status instead of raising, then quarantine flagged frames for review."
      }
    }
  ]
}
</script>
