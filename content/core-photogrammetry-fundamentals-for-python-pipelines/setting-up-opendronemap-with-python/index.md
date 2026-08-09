---
title: "Setting Up OpenDroneMap with Python"
description: "Provision the ODM Docker runtime, validate the input set, build a memory-aware invocation, enforce the output CRS, and assemble a resumable production pipeline."
slug: setting-up-opendronemap-with-python
type: topic
breadcrumb: "OpenDroneMap Setup"
datePublished: 2026-05-30
dateModified: 2026-08-09
---

# Setting Up OpenDroneMap with Python

When a drone mapping operation outgrows the OpenDroneMap (ODM) desktop GUI, the bottleneck is no longer the reconstruction algorithm — it is the orchestration around it. A scripted ODM run has to provision a container, gate the input set on metadata quality, cap memory so dense matching cannot trigger the kernel OOM killer, pin an explicit coordinate reference system, and recover cleanly when a 12-hour job dies on its last stage. This page shows UAV operators, surveying technicians, and Python GIS developers how to wrap ODM in a deterministic, resumable Python pipeline that produces survey-grade orthomosaics, DSMs, and point clouds without manual babysitting. This is the reconstruction-engine stage of [core photogrammetry fundamentals for Python pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/), where ODM is treated as one auditable step in a larger automated run rather than an interactive application.

**Audience prerequisites.** You should be comfortable with Python 3.10+, virtual environments, and the shell. ODM itself runs inside Docker, so reconstruction does not depend on your host Python version — but the wrapper, the metadata gate, and the CRS audit do. Plan for at least 16 GB of RAM for small blocks (under ~300 images) and 32–64 GB for corridor surveys; dense matching and meshing are the memory-hungry stages. An NVMe scratch disk materially shortens the I/O-bound densification phase. This workflow assumes ODM 3.x (the `opendronemap/odm` image) and GDAL 3.4+ for the output audit.

## Prerequisites

Install the host-side tooling into a clean virtual environment. ODM and its native dependencies (OpenSfM, OpenMVS, PDAL) stay inside the container; only the orchestration libraries are installed locally.

| Component | Version | Install command |
| --- | --- | --- |
| Docker Engine | ≥ 24.0 | system package manager / `docker.io` |
| `opendronemap/odm` image | 3.x | `docker pull opendronemap/odm:latest` |
| `pyodm` (NodeODM client) | ≥ 1.5 | `pip install "pyodm>=1.5"` |
| `psutil` (RAM probing) | ≥ 5.9 | `pip install "psutil>=5.9"` |
| Pillow (EXIF gate) | ≥ 10.0 | `pip install "Pillow>=10"` |
| GDAL (`osgeo` bindings) | ≥ 3.4 | `conda install -c conda-forge gdal>=3.4` |

Confirm the container can see your CPU and memory budget before processing survey data: `docker run --rm opendronemap/odm --help` should print the argument reference, and {% raw %}`docker info --format '{{.MemTotal}}'`{% endraw %} should report the memory the daemon is allowed to allocate. On Docker Desktop, the VM memory limit — not host RAM — is what bounds an ODM run.

## Conceptual architecture

A scripted ODM pipeline is a linear sequence of gates, not a single black-box call. Imagery is validated and standardized first, because every defect that reaches reconstruction (missing GPS, mixed bit depth, inadequate overlap) costs hours before it surfaces as a failure. The validated set is then handed to ODM through one controlled invocation — either `pyodm` against a NodeODM instance or a direct `docker run` — with memory flags chosen from the live RAM budget. Finally, the georeferenced outputs are audited for CRS correctness before they are promoted to delivery storage. Each gate either passes its artifacts downstream or aborts with a diagnostic; nothing reaches the next stage implicitly.

Two upstream stages feed this one. The directory conventions from [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) decide how flight blocks map to the `images/` folder ODM consumes, and the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) must run before submission so that sparse-coverage blocks are rejected rather than reconstructed into a holed point cloud.

<svg viewBox="0 0 760 678" role="img" aria-label="Scripted OpenDroneMap pipeline data flow. Raw drone images on disk pass into an EXIF/GPS gate that validates metadata and standardizes the set to uncompressed TIFF. A decision gate then asks whether flight overlap is sufficient: insufficient blocks are rejected and the run aborts; sufficient blocks pass to a memory-aware docker run or pyodm submission. If that container is killed by the OOM killer (exit 137) or the subprocess timeout, the run loops through a retry stage that injects conservative flags such as --split and low feature quality before re-entering the container. A successful run emits ODM outputs — orthophoto.tif, dsm.tif and the dense point cloud — which flow into the CRS audit validate_and_assign_crs(), producing a certified deliverable." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>Scripted OpenDroneMap pipeline: gates, the reconstruction container, and the retry loop</title>
  <desc>A top-down flowchart. Drone images are validated and standardized, gated on flight overlap, reconstructed in a memory-capped ODM container whose OOM or timeout failures are routed through a conservative-flag retry loop, and finally audited for a consistent coordinate reference system before delivery.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="678" fill="var(--surface)"/>
  <defs>
    <marker id="odm-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <!-- main connectors -->
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.55" marker-end="url(#odm-arrow)">
    <path d="M250,74 L250,100"/>
    <path d="M250,158 L250,192"/>
    <path d="M250,300 L250,344"/>
    <path d="M250,406 L250,436"/>
    <path d="M250,494 L250,524"/>
    <path d="M250,580 L250,606"/>
    <path d="M380,246 L466,246"/>
  </g>
  <!-- retry loop connectors -->
  <g fill="none" stroke="currentColor" stroke-width="1.6" opacity="0.6" stroke-dasharray="5 4" marker-end="url(#odm-arrow)">
    <path d="M400,362 L496,362"/>
    <path d="M496,392 L400,392"/>
  </g>
  <!-- branch labels -->
  <text x="262" y="324" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">overlap OK</text>
  <text x="423" y="238" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text-soft)">sparse</text>
  <text x="448" y="356" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-gold)">exit 137 / timeout</text>
  <text x="448" y="406" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--muted)">retry</text>
  <!-- 1. raw images -->
  <rect x="100" y="20" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="43" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Raw drone images</text>
  <text x="250" y="61" text-anchor="middle" font-size="12" fill="var(--muted)">on disk · images/ per flight block</text>
  <!-- 2. EXIF gate -->
  <rect x="100" y="104" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="127" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">EXIF / GPS gate</text>
  <text x="250" y="145" text-anchor="middle" font-size="12" fill="var(--muted)">validate metadata · standardize to TIFF</text>
  <!-- 3. overlap decision -->
  <polygon points="250,194 380,246 250,300 120,246" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="250" y="242" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Overlap sufficient?</text>
  <text x="250" y="260" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">pre-submission check</text>
  <!-- reject branch -->
  <rect x="470" y="219" width="250" height="54" rx="10" fill="var(--surface)" stroke="var(--text-soft)" stroke-width="1.4" stroke-dasharray="5 4"/>
  <text x="595" y="242" text-anchor="middle" font-size="13" font-weight="600" fill="var(--text)">Reject block · abort</text>
  <text x="595" y="260" text-anchor="middle" font-size="11.5" fill="var(--muted)">no holed reconstruction</text>
  <!-- 4. ODM container -->
  <rect x="100" y="346" width="300" height="60" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="250" y="369" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Memory-aware ODM run</text>
  <text x="250" y="387" text-anchor="middle" font-size="12" fill="var(--muted)">docker run / pyodm · --memory cap</text>
  <text x="250" y="402" text-anchor="middle" font-size="11" fill="var(--primary-700)">OpenSfM → OpenMVS → mesh</text>
  <!-- retry box -->
  <rect x="500" y="346" width="220" height="60" rx="10" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="5 4"/>
  <text x="610" y="370" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--text)">Conservative retry</text>
  <text x="610" y="387" text-anchor="middle" font-size="11" fill="var(--muted)">--split · low feature</text>
  <text x="610" y="401" text-anchor="middle" font-size="11" fill="var(--muted)">quality · backoff</text>
  <!-- 5. outputs -->
  <rect x="100" y="438" width="300" height="56" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="461" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">ODM outputs</text>
  <text x="250" y="479" text-anchor="middle" font-size="11.5" fill="var(--muted)">orthophoto.tif · dsm.tif · point cloud</text>
  <!-- 6. CRS audit -->
  <rect x="100" y="526" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="549" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">validate_and_assign_crs()</text>
  <text x="250" y="567" text-anchor="middle" font-size="12" fill="var(--muted)">confirm EPSG · reproject if needed</text>
  <!-- 7. deliverable -->
  <rect x="100" y="608" width="300" height="50" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="250" y="638" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Certified deliverable</text>
</svg>

## 1. Provision the Docker runtime and verify the image

ODM runs most predictably as a Docker container that mounts a project directory containing an `images/` subfolder. Pin the image tag rather than tracking `latest` so a reconstruction is reproducible across machines, and confirm the daemon is reachable before any job is built.

```python
import subprocess
import logging

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

ODM_IMAGE = "opendronemap/odm:3.5.4"  # pin the tag for reproducible runs

def ensure_odm_image(image: str = ODM_IMAGE) -> None:
    """Verify the Docker daemon is up and the pinned ODM image is present."""
    # `docker info` returns non-zero if the daemon is unreachable.
    info = subprocess.run(["docker", "info"], capture_output=True, text=True)
    if info.returncode != 0:
        raise RuntimeError("Docker daemon is not reachable. Start Docker before processing.")

    have = subprocess.run(
        ["docker", "image", "inspect", image],
        capture_output=True, text=True,
    )
    if have.returncode != 0:
        logging.info("Image %s not found locally; pulling...", image)
        pull = subprocess.run(["docker", "pull", image], capture_output=True, text=True)
        if pull.returncode != 0:
            raise RuntimeError(f"Failed to pull {image}: {pull.stderr}")
    logging.info("ODM image %s is ready.", image)
```

## 2. Validate and standardize the input image set

Raw drone imagery rarely meets photogrammetric ingestion standards untouched. Corrupted or absent EXIF metadata silently degrades georeferencing, so a metadata gate is mandatory before reconstruction — the full check is covered in [validating EXIF GPS data before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/). Standardizing formats removes codec-related stalls during feature extraction; converting mixed JPEG/PNG/RAW inputs to uncompressed TIFF gives consistent bit depth and color space, as the [drone-image-to-TIFF conversion script](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/python-script-to-convert-drone-images-to-tiff/) shows in depth.

```python
import logging
from pathlib import Path
from PIL import Image, ExifTags

def validate_and_standardize_images(input_dir: Path, output_dir: Path,
                                    min_images: int = 50) -> int:
    """Reject images without GPS EXIF and write the rest as uncompressed TIFF."""
    output_dir.mkdir(parents=True, exist_ok=True)
    valid = 0

    for img_path in sorted(input_dir.glob("*.[jJ][pP][gG]")):
        try:
            with Image.open(img_path) as img:
                exif = img.getexif()
                if not exif:
                    logging.warning("No EXIF in %s; skipping.", img_path.name)
                    continue

                # The top-level GPS tag (0x8825) is only an offset; resolve the
                # GPS sub-IFD explicitly or the latitude lookup below fails.
                gps_ifd = exif.get_ifd(ExifTags.IFD.GPSInfo)
                if not gps_ifd or ExifTags.GPS.GPSLatitude not in gps_ifd:
                    logging.warning("Missing GPS metadata in %s; skipping.", img_path.name)
                    continue

                tiff_path = output_dir / f"{img_path.stem}.tif"
                img.save(tiff_path, format="TIFF", compression=None,
                         exif=img.info.get("exif"))
                valid += 1
        except Exception as exc:  # noqa: BLE001 — log and continue the batch
            logging.error("Failed on %s: %s", img_path.name, exc)
            continue

    if valid < min_images:
        raise ValueError(f"Insufficient valid images ({valid}/{min_images}); aborting.")
    logging.info("Standardized %d images into %s", valid, output_dir)
    return valid
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="mnt-t mnt-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mnt-t">How the container sees the project directory</title>
  <desc id="mnt-d">A diagram of the bind mount between host and container. On the host, a project directory holds an images subdirectory and, after the run, an odm_orthophoto subdirectory. That directory is mounted into the container at a fixed path, and ODM is told the project path relative to that mount, not the host path. Three common mistakes are annotated: passing the host path to the container, which makes the images invisible; omitting the images subdirectory, which ODM requires by exact name; and writing outputs as root, which leaves files the host user cannot delete.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="mn-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <text x="200" y="40" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--primary-700)">host filesystem</text>
  <rect x="50" y="58" width="300" height="150" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="200" y="86" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">/srv/surveys/site-42/</text>
  <text x="200" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">images/          ← exact name, required</text>
  <text x="200" y="138" text-anchor="middle" font-size="11.5" fill="var(--text)">gcp_list.txt</text>
  <text x="200" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">odm_orthophoto/   ← written by the run</text>
  <text x="200" y="188" text-anchor="middle" font-size="11" fill="var(--muted)">owned by the invoking user</text>
  <line x1="356" y1="130" x2="470" y2="130" stroke="currentColor" stroke-width="1.8" marker-end="url(#mn-a)"/>
  <text x="413" y="118" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text-soft)">bind mount</text>
  <text x="600" y="40" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-violet)">container</text>
  <rect x="474" y="58" width="300" height="150" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="624" y="86" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">/datasets/site-42/</text>
  <text x="624" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">the only path ODM ever sees</text>
  <text x="624" y="142" text-anchor="middle" font-size="11.5" fill="var(--text)">--project-path /datasets</text>
  <text x="624" y="170" text-anchor="middle" font-size="11.5" fill="var(--text)">plus the dataset name</text>
  <text x="624" y="192" text-anchor="middle" font-size="11" fill="var(--muted)">runs as uid 0 unless told otherwise</text>
  <rect x="50" y="248" width="230" height="112" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="165" y="276" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">host path passed in</text>
  <text x="165" y="300" text-anchor="middle" font-size="11.5" fill="var(--text)">container sees nothing;</text>
  <text x="165" y="320" text-anchor="middle" font-size="11.5" fill="var(--text)">ODM reports "no images",</text>
  <text x="165" y="340" text-anchor="middle" font-size="11.5" fill="var(--text)">not "no such path"</text>
  <rect x="300" y="248" width="230" height="112" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="415" y="276" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">images/ misnamed</text>
  <text x="415" y="300" text-anchor="middle" font-size="11.5" fill="var(--text)">"imgs", "IMAGES" and</text>
  <text x="415" y="320" text-anchor="middle" font-size="11.5" fill="var(--text)">"photos" all fail the same</text>
  <text x="415" y="340" text-anchor="middle" font-size="11.5" fill="var(--text)">way — silently, as empty</text>
  <rect x="550" y="248" width="230" height="112" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="665" y="276" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-gold)">outputs owned by root</text>
  <text x="665" y="300" text-anchor="middle" font-size="11.5" fill="var(--text)">the next run cannot clean</text>
  <text x="665" y="320" text-anchor="middle" font-size="11.5" fill="var(--text)">them; pass --user with the</text>
  <text x="665" y="340" text-anchor="middle" font-size="11.5" fill="var(--text)">host uid and gid</text>
</svg>

*Figure 2 — Almost every "ODM found no images" report is this diagram. The container has its own filesystem namespace, so the path the orchestrator knows and the path ODM needs are never the same string.*

## 3. Build a memory-aware ODM invocation

The single most common cause of a failed unattended run is an out-of-memory kill during dense matching or meshing. A robust wrapper reads the live RAM budget and injects conservative flags — submodel splitting, lower feature quality — before the container ever starts, rather than discovering the limit by crashing. Always set `--memory` and `--memory-swap` to the same value so the container cannot lean on swap, which turns an OOM crash into hours of thrashing.

```python
import psutil
import subprocess
import logging
from pathlib import Path

def run_odm(project_dir: Path, image: str = ODM_IMAGE,
            timeout_s: int = 86_400) -> None:
    """Run ODM via Docker with RAM-aware flag injection and a hard timeout."""
    gib = 1024 ** 3
    available = psutil.virtual_memory().available

    flags = [
        "docker", "run", "--rm",
        "--memory=24g", "--memory-swap=24g",  # equal values disable swap
        "-v", f"{project_dir}/images:/images:ro",
        "-v", f"{project_dir}/odm:/odm",
        image, "--project-path", "/odm",
    ]

    if available < 16 * gib:
        logging.warning("Low RAM (%.1f GiB); enabling conservative flags.", available / gib)
        flags += ["--feature-quality", "low",
                  "--split", "500", "--split-overlap", "100"]
    else:
        flags += ["--feature-quality", "high", "--dsm", "--orthophoto"]

    logging.info("Launching ODM container...")
    try:
        result = subprocess.run(flags, capture_output=True, text=True, timeout=timeout_s)
    except subprocess.TimeoutExpired:
        logging.error("ODM exceeded the %d s timeout; terminating.", timeout_s)
        raise

    if result.returncode != 0:
        # Exit 137 is the OOM killer; 1 is usually alignment / bundle failure.
        logging.error("ODM exited %d: %s", result.returncode, result.stderr[-2000:])
        raise RuntimeError("ODM processing failed; inspect the tail of stderr.")
    logging.info("ODM processing completed.")
```

For a long-running NodeODM service you can swap the `docker run` call for `pyodm`, which gives structured progress polling instead of a blocking subprocess:

```python
from pyodm import Node

def submit_via_nodeodm(image_paths: list[str], host: str = "localhost",
                       port: int = 3000) -> str:
    """Submit a task to a running NodeODM instance and block until done."""
    node = Node(host, port)
    task = node.create_task(
        image_paths,
        options={"feature-quality": "high", "dsm": True, "orthophoto-resolution": 2.0},
    )
    task.wait_for_completion()       # raises on server-side failure
    task.download_assets("./odm_out")
    return task.info().uuid
```

## 4. Enforce the coordinate reference system on outputs

ODM defaults to WGS84 with the EGM96 geoid unless told otherwise, which introduces a vertical datum shift the moment outputs are merged with a local survey grid. Validate the CRS of every georeferenced raster ODM emits and reproject explicitly — never let a downstream tool guess. The detailed enforcement and audit patterns live in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/); the routine below is the minimal guard that belongs at the end of an ODM run.

```python
import logging
from pathlib import Path
from osgeo import gdal, osr

gdal.UseExceptions()

def validate_and_assign_crs(geo_tiff: Path, target_epsg: int = 32610) -> Path:
    """Confirm a raster's CRS and reproject to the target EPSG if it differs."""
    ds = gdal.Open(str(geo_tiff))
    if ds is None:
        raise RuntimeError(f"Failed to open raster: {geo_tiff}")
    try:
        srs = osr.SpatialReference()
        srs.ImportFromWkt(ds.GetProjection())
        # AutoIdentifyEPSG populates the AUTHORITY node; without it
        # GetAuthorityCode often returns None and reprojection is skipped.
        srs.AutoIdentifyEPSG()
        current = srs.GetAuthorityCode(None)
        if current is None:
            raise RuntimeError(f"Could not identify source CRS for {geo_tiff}.")

        if int(current) == target_epsg:
            logging.info("%s already in EPSG:%d.", geo_tiff.name, target_epsg)
            return geo_tiff

        out_path = geo_tiff.parent / f"{geo_tiff.stem}_epsg{target_epsg}.tif"
        gdal.Warp(
            str(out_path), ds,
            options=gdal.WarpOptions(
                dstSRS=f"EPSG:{target_epsg}", resampleAlg="cubic",
                format="GTiff", creationOptions=["COMPRESS=LZW", "BIGTIFF=YES"],
            ),
        )
        logging.info("Reprojected %s → EPSG:%d", geo_tiff.name, target_epsg)
        return out_path
    finally:
        ds = None  # release the file descriptor even if Warp raises
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="stg-t stg-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="stg-t">ODM stages, their outputs, and where a resumable run picks up</title>
  <desc id="stg-d">A vertical pipeline of six ODM stages: dataset load, structure from motion, multi-view stereo, meshing and texturing, georeferencing, and orthophoto and DEM generation. Beside each stage is the directory it writes, which is also the marker a resumable runner checks for. To the right, a rerun-from marker shows that supplying the appropriate stage name skips everything already complete, so a failure in the last stage costs minutes rather than a full re-run. A note warns that changing an option that affects an earlier stage invalidates the later markers, and the runner must then be told to start earlier.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="st-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <g>
    <rect x="60" y="42" width="250" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="185" y="70" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">dataset</text>
    <rect x="60" y="98" width="250" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="185" y="126" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">opensfm</text>
    <rect x="60" y="154" width="250" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="185" y="182" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">openmvs</text>
    <rect x="60" y="210" width="250" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="185" y="238" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">mvs_texturing</text>
    <rect x="60" y="266" width="250" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="185" y="294" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">georeferencing</text>
    <rect x="60" y="322" width="250" height="46" rx="8" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.6"/>
    <text x="185" y="350" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">odm_orthophoto</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#st-a)">
    <line x1="185" y1="88" x2="185" y2="94"/>
    <line x1="185" y1="144" x2="185" y2="150"/>
    <line x1="185" y1="200" x2="185" y2="206"/>
    <line x1="185" y1="256" x2="185" y2="262"/>
    <line x1="185" y1="312" x2="185" y2="318"/>
  </g>
  <g font-size="11.5" fill="var(--text)">
    <text x="340" y="70" text-anchor="start">writes images.json — the resume marker</text>
    <text x="340" y="126" text-anchor="start">writes reconstruction.json</text>
    <text x="340" y="182" text-anchor="start">writes the dense point cloud</text>
    <text x="340" y="238" text-anchor="start">writes the textured mesh</text>
    <text x="340" y="294" text-anchor="start">writes the georeferenced model</text>
    <text x="340" y="350" text-anchor="start">writes the orthophoto and DEM</text>
  </g>
  <path d="M700,60 V344" fill="none" stroke="var(--primary)" stroke-width="2" stroke-dasharray="6 4"/>
  <text x="756" y="200" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)" transform="rotate(90 756 200)">--rerun-from &lt;stage&gt;</text>
  <text x="430" y="392" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Changing an option that affects an earlier stage invalidates every marker after it — resume from that stage, not from the failure.</text>
</svg>

*Figure 3 — Each stage leaves a directory behind, and that directory is what makes a run resumable. A failure in the final stage should never cost the reconstruction that preceded it.*

## 5. Assemble a resumable production pipeline

A production run chains the gates above into discrete, checkpointed stages so a failure on stage four does not force a re-run of stages one through three. Record a completion marker per stage, add bounded retries for the transient parts (a NodeODM submission can fail on a busy server), and only promote outputs once the CRS audit passes.

```python
import time
import logging
from pathlib import Path

def run_pipeline(project_dir: Path, target_epsg: int = 32610) -> None:
    """End-to-end ODM run with per-stage checkpoints and a single retry."""
    raw = project_dir / "raw"
    images = project_dir / "images"
    odm_out = project_dir / "odm"

    if not (images / ".validated").exists():
        validate_and_standardize_images(raw, images)
        (images / ".validated").touch()

    if not (odm_out / "odm_orthophoto" / "odm_orthophoto.tif").exists():
        for attempt in range(2):
            try:
                ensure_odm_image()
                run_odm(project_dir)
                break
            except RuntimeError as exc:
                wait = 2 ** attempt * 30  # exponential backoff
                logging.warning("ODM attempt %d failed (%s); retry in %ds.",
                                attempt + 1, exc, wait)
                time.sleep(wait)
        else:
            raise RuntimeError("ODM failed after retries; aborting promotion.")

    ortho = odm_out / "odm_orthophoto" / "odm_orthophoto.tif"
    validate_and_assign_crs(ortho, target_epsg)
    logging.info("Pipeline complete for %s", project_dir)
```

### Reading progress without parsing the log

ODM's console output is designed for a human watching a terminal, and building an orchestrator around parsing it is a standing source of breakage: the wording changes between releases, stages print at different verbosities, and a partially buffered line can be read mid-write. The stable signal is the filesystem. Each stage writes its outputs into a known directory, so progress can be inferred from what exists rather than from what was printed.

That gives a progress model with two useful properties. It survives a version upgrade, because directory names change far less often than log wording. And it is correct after a restart, because the directories are still there — a log-parsing orchestrator that restarts has no idea how far the previous attempt got, while a filesystem-based one simply re-reads the state.

The one thing the filesystem cannot tell you is whether a stage is *stuck*. For that, watch the modification time of the newest file under the project directory: a stage that has written nothing for substantially longer than its expected duration is either hung or swapping, and both warrant intervention rather than patience.

## Parameter deep-dive

These are the flags that most affect the quality-versus-runtime trade-off in a scripted run. Pass them after the image arguments in `docker run` or inside the `pyodm` `options` dict.

| Parameter | Type | Default | Valid range | Effect |
| --- | --- | --- | --- | --- |
| `--feature-quality` | enum | `high` | ultra / high / medium / low / lowest | Lower settings downsample images before feature extraction — large RAM/time savings, fewer tie points. |
| `--split` | int | `999999` | ≥ 1 | Images per submodel; splitting bounds peak memory on large blocks at the cost of merge overhead. |
| `--split-overlap` | float (m) | `150` | ≥ 0 | Buffer shared between submodels; too low causes seams, too high inflates redundant compute. |
| `--min-num-features` | int | `10000` | 1000–100000 | Features kept per image; raise for low-texture terrain, lower to cut matching time. |
| `--matcher-distance` | int (m) | `0` (off) | ≥ 0 | Restricts matching to neighbors within N meters using GPS — speeds up high-overlap corridor flights. |
| `--orthophoto-resolution` | float (cm/px) | `5` | > 0 | Output ground sampling distance; finer values multiply orthophoto size and write time. |
| `--dsm` / `--dtm` | flag | off | — | Generate the surface / terrain model; each adds a gridding pass over the dense cloud. |
| `--pc-quality` | enum | `medium` | ultra / high / medium / low / lowest | Dense point-cloud density; the single biggest driver of meshing memory. |

## Verification and output inspection

Never promote ODM outputs on exit code alone — assert that the expected artifacts exist, are readable, carry a defined CRS, and have plausible extent. A truncated orthophoto or a raster with a null projection passes the process check but fails delivery.

```python
import logging
from pathlib import Path
from osgeo import gdal, osr

def verify_outputs(odm_out: Path, expected_epsg: int) -> None:
    """Assert ODM produced a readable, georeferenced orthophoto."""
    ortho = odm_out / "odm_orthophoto" / "odm_orthophoto.tif"
    assert ortho.exists() and ortho.stat().st_size > 0, "orthophoto missing or empty"

    ds = gdal.Open(str(ortho))
    assert ds is not None, "orthophoto is unreadable / corrupt"

    srs = osr.SpatialReference()
    srs.ImportFromWkt(ds.GetProjection())
    srs.AutoIdentifyEPSG()
    code = srs.GetAuthorityCode(None)
    assert code is not None and int(code) == expected_epsg, \
        f"orthophoto CRS is {code}, expected {expected_epsg}"

    gt = ds.GetGeoTransform()
    assert gt and abs(gt[1]) > 0, "orthophoto has a degenerate geotransform"
    logging.info("Outputs verified: %d x %d px, EPSG:%s",
                 ds.RasterXSize, ds.RasterYSize, code)
    ds = None
```

## Troubleshooting

<details>
<summary>ODM exits with code 137 during dense matching or meshing</summary>

Exit 137 is the kernel OOM killer: the container's working set exceeded its `--memory` cap. Lower `--pc-quality` and `--feature-quality`, enable `--split`/`--split-overlap` to bound peak memory per submodel, and make sure `--memory` and `--memory-swap` are equal so the run cannot silently thrash on swap. On Docker Desktop, raise the VM memory limit — the host's free RAM is irrelevant if the VM is capped lower.
</details>

<details>
<summary>Reconstruction finishes but the orthophoto has holes or floats away from the survey grid</summary>

This is almost always an input-geometry or datum problem rather than an ODM bug. Run the overlap check before submission so sparse blocks are rejected, and confirm every image passed the GPS EXIF gate — a handful of frames with null GPS pull the bundle adjustment off true. If the geometry is sound but the model sits in the wrong place, the CRS audit in step 4 will catch the EGM96-vs-local-grid vertical shift.
</details>

<details>
<summary><code>pyodm.exceptions.NodeConnectionError</code> when submitting a task</summary>

The NodeODM service is not reachable at the host/port given to `Node()`. Confirm the container is running and the port is published (`docker run -p 3000:3000 opendronemap/nodeodm`), and that no firewall blocks it. For unattended pipelines, gate submission behind the `ensure_odm_image` / daemon check and wrap the call in the bounded retry shown in step 5.
</details>

<details>
<summary>The run is killed by the 24-hour <code>subprocess</code> timeout</summary>

A corridor block at `ultra` quality can legitimately exceed a day. Either raise `timeout_s`, or cut runtime by lowering `--feature-quality`/`--pc-quality` and enabling `--matcher-distance` so matching only considers GPS-adjacent neighbors. Splitting the dataset and merging submodels usually finishes faster than one monolithic high-quality pass.
</details>

<details>
<summary><code>GetAuthorityCode()</code> returns <code>None</code> on an ODM output raster</summary>

ODM wrote a valid projection WKT without an embedded EPSG authority node. Call `srs.AutoIdentifyEPSG()` before `GetAuthorityCode(None)` — without it the lookup returns `None` and the conditional reprojection in step 4 is silently skipped. If identification still fails, the source CRS is genuinely ambiguous and must be set explicitly rather than assumed.
</details>

## Related

- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)
- [How to Validate EXIF GPS Data Before Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/)
- [Python Script to Convert Drone Images to TIFF](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/python-script-to-convert-drone-images-to-tiff/)

← [Core Photogrammetry Fundamentals for Python Pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/)
