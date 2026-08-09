---
title: "Troubleshooting DEM and Raster Export Failures"
description: "Diagnose DEM/DSM and orthomosaic export failures with GDAL, rasterio, and PDAL: empty rasters, wrong CRS, vertical datum drift, OOM writers, black GeoTIFFs, and COG invalidation."
slug: troubleshooting-dem-and-raster-export-failures
type: guide
breadcrumb: "Troubleshooting Export Failures"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Troubleshooting DEM and Raster Export Failures

The final stage of a drone photogrammetry pipeline — turning a classified point cloud into a DEM/DSM and writing an orthomosaic to a distributable GeoTIFF or Cloud-Optimized GeoTIFF (COG) — is where the most expensive failures surface, because they surface *late*. Feature matching converged, bundle adjustment closed, the dense cloud looks correct in a viewer, and then `writers.gdal` emits an all-nodata raster, `gdalwarp` is killed by the OOM reaper, or the ortho opens as a solid black rectangle in QGIS. This page is a diagnostic aggregator for that stage. It does not re-teach how to build a DSM or write a COG — the [DSM and DTM generation with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/) and [exporting Cloud-Optimized GeoTIFFs with rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/) guides do that. Instead it gives you a repeatable methodology: reproduce the failure deterministically, inspect the raster's own metadata, isolate which pipeline stage introduced the fault, and apply the narrowest fix that resolves it.

The failure modes cluster into a small, enumerable set. PDAL rasterization produces empty or all-nodata output when the requested grid does not intersect the point cloud, or every point was filtered out upstream. Outputs carry the wrong CRS — or none at all — when a georeferencing string was dropped between the reconstruction engine and the writer. Vertical values are internally consistent but wrong by 20–40 metres when ellipsoidal and orthometric height are mixed, or feet are written where metres are declared. Memory blows up on large `gdalwarp` or `writers.gdal` calls because the whole raster is allocated at once. And a GeoTIFF that opens black is almost always a nodata, band-order, or overview problem rather than a corrupt file. Each of these has a deterministic Python-observable signature, and the sections below walk the methodology that turns a vague "the export is broken" into a specific, fixable stage fault.

**Audience and prerequisites.** This guide targets Python 3.10+ on a 64-bit OS with at least 8 GB RAM and command-line GDAL available on `PATH`. You should be comfortable reading `gdalinfo` output, know the difference between a projected and geographic CRS, and understand that a raster band's nodata value, mask/alpha band, and colour interpretation are independent pieces of metadata that any one stage can corrupt. The diagnostic commands are non-destructive: they read metadata and statistics, never rewrite pixels, so you can run them freely against a suspect output before deciding on a fix.

## Prerequisites

Install the inspection and remediation stack in an isolated environment and pin the versions below. The single most common cause of "it works on my machine" in raster export is a GDAL version skew between the command-line tools and the `rasterio`/`pdal` wheels that link their own GDAL, because they can resolve nodata, COG structure, and CRS strings differently.

| Library | Minimum version | Install command | Role in diagnosis |
| --- | --- | --- | --- |
| GDAL (CLI) | ≥ 3.6 | `apt install gdal-bin` / `conda install gdal` | `gdalinfo`, `gdalwarp`, `gdal_translate`, COG validation |
| rasterio | ≥ 1.3 | `pip install "rasterio>=1.3"` | Windowed reads, band/mask stats, metadata inspection |
| PDAL | ≥ 2.5 | `conda install -c conda-forge pdal python-pdal` | Point-cloud rasterization, `pdal info` bounds |
| numpy | ≥ 1.24 | `pip install "numpy>=1.24"` | Array-level nodata and finiteness checks |
| Python | 3.10 | (system / pyenv) | `match` statements, structural typing |

Confirm the GDAL versions agree before trusting any diagnosis: `gdalinfo --version` on the shell and `rasterio.__gdal_version__` in Python should report the same major/minor. A mismatch there is itself a root cause, not a footnote. When the fault is specifically a COG that fails validation, cross-reference the dedicated [fixing COG validation errors in GDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/fixing-cog-validation-errors-in-gdal/) workflow, which covers the `validate_cloud_optimized_geotiff` failure codes in depth.

## Conceptual architecture

Diagnosis is a decision tree, not a checklist. You start from a single observed symptom, inspect the raster's declared metadata to narrow the candidate stages, isolate the offending stage by re-running it in isolation against a minimal input, and only then apply a fix — re-verifying against the same metadata you inspected. The tree below is the mental model the rest of this page implements. It deliberately separates *symptom* (what you see) from *stage* (where the fault was introduced) from *fix* (the narrowest change), because the same symptom — a black raster — can originate in rasterization, in the writer's nodata handling, or in the overview build.

<svg viewBox="0 0 920 556" role="img" aria-labelledby="tde-tree-title tde-tree-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:900px;margin:0 auto;font-family:inherit">
  <title id="tde-tree-title">Diagnostic decision tree for DEM and raster export failures</title>
  <desc id="tde-tree-desc">A top-down decision tree. A single observed symptom flows into a metadata inspection step using gdalinfo and rasterio. From there four candidate stages branch out: an all-nodata raster from PDAL rasterization, a wrong or absent CRS on the output, an out-of-memory failure during export, and a raster that opens black in a viewer. Each stage points down to its narrowest fix: check PDAL bounds and set nodata, assign or rewrite the CRS, use windowed IO and cap GDAL_CACHEMAX, and set nodata or alpha and rebuild overviews. All four fixes converge on a final verification step that re-runs gdalinfo statistics and COG validation.</desc>
  <rect class="svg-canvas" x="0" y="0" width="920" height="556" fill="var(--surface)"/>
  <defs>
    <marker id="tde-h" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="tde-hg" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
  </defs>
  <!-- symptom -->
  <rect x="360" y="20" width="200" height="56" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="460" y="44" text-anchor="middle" font-size="14" font-weight="650" fill="var(--text)">Observed symptom</text>
  <text x="460" y="63" text-anchor="middle" font-size="11.5" fill="var(--muted)">empty · wrong CRS · OOM · black</text>
  <!-- inspect -->
  <rect x="330" y="108" width="260" height="56" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="460" y="132" text-anchor="middle" font-size="14" font-weight="650" fill="var(--text)">Inspect metadata</text>
  <text x="460" y="151" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">gdalinfo -stats · rasterio profile</text>
  <line x1="460" y1="76" x2="460" y2="108" stroke="currentColor" stroke-width="1.6" marker-end="url(#tde-h)"/>
  <!-- stage boxes -->
  <rect x="24" y="210" width="176" height="64" rx="9" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="112" y="238" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">All-nodata raster</text>
  <text x="112" y="257" text-anchor="middle" font-size="11" fill="var(--muted)">PDAL rasterization</text>
  <rect x="248" y="210" width="176" height="64" rx="9" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="336" y="238" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Wrong / absent CRS</text>
  <text x="336" y="257" text-anchor="middle" font-size="11" fill="var(--muted)">writer georeferencing</text>
  <rect x="472" y="210" width="176" height="64" rx="9" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="560" y="238" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">OOM on export</text>
  <text x="560" y="257" text-anchor="middle" font-size="11" fill="var(--muted)">gdalwarp · writers.gdal</text>
  <rect x="696" y="210" width="176" height="64" rx="9" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="784" y="238" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Opens black</text>
  <text x="784" y="257" text-anchor="middle" font-size="11" fill="var(--muted)">nodata · bands · overviews</text>
  <!-- inspect to stages -->
  <line x1="430" y1="164" x2="130" y2="210" stroke="currentColor" stroke-width="1.4" marker-end="url(#tde-h)"/>
  <line x1="445" y1="164" x2="340" y2="210" stroke="currentColor" stroke-width="1.4" marker-end="url(#tde-h)"/>
  <line x1="475" y1="164" x2="556" y2="210" stroke="currentColor" stroke-width="1.4" marker-end="url(#tde-h)"/>
  <line x1="490" y1="164" x2="770" y2="210" stroke="currentColor" stroke-width="1.4" marker-end="url(#tde-h)"/>
  <!-- fix boxes -->
  <rect x="24" y="330" width="176" height="88" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="112" y="360" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Fix</text>
  <text x="112" y="380" text-anchor="middle" font-size="11" fill="var(--muted)">check pdal info bounds</text>
  <text x="112" y="398" text-anchor="middle" font-size="11" fill="var(--muted)">set nodata · resolution</text>
  <rect x="248" y="330" width="176" height="88" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="336" y="360" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Fix</text>
  <text x="336" y="380" text-anchor="middle" font-size="11" fill="var(--muted)">assign / rewrite CRS</text>
  <text x="336" y="398" text-anchor="middle" font-size="11" fill="var(--muted)">3D CRS for vertical</text>
  <rect x="472" y="330" width="176" height="88" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="560" y="360" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Fix</text>
  <text x="560" y="380" text-anchor="middle" font-size="11" fill="var(--muted)">windowed IO · tiled</text>
  <text x="560" y="398" text-anchor="middle" font-size="11" fill="var(--muted)">cap GDAL_CACHEMAX</text>
  <rect x="696" y="330" width="176" height="88" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="784" y="360" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Fix</text>
  <text x="784" y="380" text-anchor="middle" font-size="11" fill="var(--muted)">set nodata / alpha</text>
  <text x="784" y="398" text-anchor="middle" font-size="11" fill="var(--muted)">rebuild overviews</text>
  <!-- stage to fix -->
  <line x1="112" y1="274" x2="112" y2="330" stroke="currentColor" stroke-width="1.5" marker-end="url(#tde-h)"/>
  <line x1="336" y1="274" x2="336" y2="330" stroke="currentColor" stroke-width="1.5" marker-end="url(#tde-h)"/>
  <line x1="560" y1="274" x2="560" y2="330" stroke="currentColor" stroke-width="1.5" marker-end="url(#tde-h)"/>
  <line x1="784" y1="274" x2="784" y2="330" stroke="currentColor" stroke-width="1.5" marker-end="url(#tde-h)"/>
  <!-- verify -->
  <rect x="330" y="472" width="260" height="64" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="460" y="500" text-anchor="middle" font-size="14" font-weight="650" fill="var(--text)">Re-verify</text>
  <text x="460" y="519" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">gdalinfo -stats · validate COG</text>
  <line x1="112" y1="418" x2="345" y2="472" stroke="var(--accent-green)" stroke-width="1.6" marker-end="url(#tde-hg)"/>
  <line x1="336" y1="418" x2="420" y2="472" stroke="var(--accent-green)" stroke-width="1.6" marker-end="url(#tde-hg)"/>
  <line x1="560" y1="418" x2="500" y2="472" stroke="var(--accent-green)" stroke-width="1.6" marker-end="url(#tde-hg)"/>
  <line x1="784" y1="418" x2="575" y2="472" stroke="var(--accent-green)" stroke-width="1.6" marker-end="url(#tde-hg)"/>
</svg>

The methodology below is deterministic: each numbered step is a self-contained routine you run in order, and each narrows the search space before the next. Resist the temptation to skip to a fix — a nodata tweak applied to a raster whose real fault is a non-intersecting PDAL bounds will "succeed" while producing the same empty output.

## Step 1: Reproduce the failure deterministically

Before inspecting anything, capture the failure so it happens the same way every time. Intermittent OOM kills and "sometimes black" tiles are almost always deterministic once you pin the exact input, the GDAL environment, and the command. The routine below records the environment that GDAL actually sees and runs the failing export under a captured `stderr`, so the error text — `ERROR 1: Cannot allocate memory`, `no data`, `Attempt to create ... failed` — is preserved verbatim rather than paraphrased from memory.

```python
import os
import subprocess
from pathlib import Path


def reproduce_export(cmd: list[str], workdir: Path) -> dict:
    """Run a failing export command with a pinned, recorded GDAL environment."""
    env = os.environ.copy()
    # Pin the cache so an OOM is reproducible rather than machine-dependent.
    env.setdefault("GDAL_CACHEMAX", "256")          # MB, not a fraction
    env.setdefault("CPL_DEBUG", "ON")               # verbose GDAL internals
    proc = subprocess.run(
        cmd, cwd=workdir, env=env,
        capture_output=True, text=True,
    )
    report = {
        "returncode": proc.returncode,              # -9 = SIGKILL (OOM reaper)
        "gdal_cachemax": env["GDAL_CACHEMAX"],
        "stderr_tail": proc.stderr.strip().splitlines()[-5:],
        "stdout_tail": proc.stdout.strip().splitlines()[-3:],
    }
    return report
```

A `returncode` of `-9` means the kernel OOM-killer sent `SIGKILL`; the process never got to print an error, which is why the log looks truncated. That signature routes you straight to the memory branch and the [decoding GDAL "Cannot allocate memory" on export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/decoding-gdal-cannot-allocate-memory-on-export/) deep-dive. Any other non-zero code with a message in `stderr_tail` means the writer ran far enough to complain, and the message text is your first classifier in Step 2.

## Step 2: Inspect the raster's declared metadata

The output raster carries the evidence of its own defect. Before touching pixels, read the CRS, nodata value, band count, colour interpretation, mask flags, and block layout — these five fields distinguish a CRS fault from a nodata fault from an untiled-read fault. The function below returns a structured profile using rasterio, avoiding a subprocess round-trip and giving you typed values you can assert on.

```python
import rasterio
from rasterio.enums import MaskFlags


def inspect_raster(path: str) -> dict:
    """Extract the metadata fields that classify an export failure."""
    with rasterio.open(path) as ds:
        band_stats = []
        for i in range(1, ds.count + 1):
            # Cheap sampled stats; approx=True avoids a full read on huge files.
            stats = ds.statistics(i, approx=True, clear_cache=True)
            band_stats.append({
                "band": i,
                "colorinterp": ds.colorinterp[i - 1].name,
                "min": stats.min, "max": stats.max, "mean": stats.mean,
                "mask": [f.name for f in ds.mask_flag_enums[i - 1]],
            })
        return {
            "crs": ds.crs.to_string() if ds.crs else None,   # None = no CRS!
            "is_projected": bool(ds.crs and ds.crs.is_projected),
            "nodata": ds.nodata,
            "dtype": ds.dtypes[0],
            "count": ds.count,
            "blockxsize": ds.block_shapes[0][1],             # 1 => untiled
            "overviews": ds.overviews(1),
            "all_valid": MaskFlags.all_valid in ds.mask_flag_enums[0],
            "bands": band_stats,
        }
```

Read the profile like a differential diagnosis. `crs is None` immediately explains a raster that "lands in the ocean" when overlaid — the CRS branch. A band whose `min == max` (often both `0` or both the nodata value) explains a black or flat raster without you opening a viewer. A `blockxsize` equal to the full raster width means the file is *striped*, not *tiled*, which forces GDAL to read entire scanlines and is the structural cause behind both the memory branch and slow COG serving. And `all_valid == True` on a raster that clearly has borders means no mask exists, so the fill value is being drawn as real data — the black-ortho branch.

## Step 3: Isolate the offending stage

With the symptom classified, re-run only the suspect stage against a minimal input so the fault reproduces without the rest of the pipeline confounding it. For a PDAL empty-raster case, the decisive check is whether the requested grid even intersects the point cloud: compare `pdal info` bounds against the pipeline's output extent before blaming the writer. For a CRS case, isolate whether the georeferencing was present on the *input* to the writer or lost by it.

```python
import json
import subprocess


def pdal_bounds(las_path: str) -> dict:
    """Return the point cloud's native bounds and CRS via `pdal info`."""
    out = subprocess.run(
        ["pdal", "info", "--summary", las_path],
        capture_output=True, text=True, check=True,
    )
    summary = json.loads(out.stdout)["summary"]
    bounds = summary["bounds"]
    return {
        "minx": bounds["minx"], "maxx": bounds["maxx"],
        "miny": bounds["miny"], "maxy": bounds["maxy"],
        "srs": summary.get("srs", {}).get("horizontal", ""),
        "num_points": summary["num_points"],
    }


def grid_intersects(cloud: dict, req_minx: float, req_miny: float,
                    req_maxx: float, req_maxy: float) -> bool:
    """True only if the requested raster window overlaps the cloud extent."""
    return not (req_maxx < cloud["minx"] or req_minx > cloud["maxx"]
                or req_maxy < cloud["miny"] or req_miny > cloud["maxy"])
```

If `grid_intersects` returns `False`, the raster is empty because the requested `origin_x`/`origin_y` or a hard-coded bounds string in the `writers.gdal` stage sits in a different coordinate space than the cloud — frequently a metres-vs-degrees confusion, or a UTM extent requested against a cloud still in a local frame. That is a rasterization-stage fault, and the fix lives in the [DSM and DTM generation with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/) guide, alongside the related [fixing PDAL pipeline JSON schema errors](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-pdal-pipeline-json-schema-errors/) guide when the pipeline definition itself is malformed. If `num_points` is near zero, an upstream `filters.range` or `filters.smrf` classification removed every point, and no writer setting can rasterize an empty cloud.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="iso-t iso-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="iso-t">Bisecting an export pipeline to find the stage that broke it</title>
  <desc id="iso-d">A five-stage export chain — point cloud, rasterisation, reprojection, compression and COG re-emission — with a checkpoint written after each stage. A defect is observed in the final product. The bisection walks backward, opening each checkpoint and testing the single property that stage was responsible for: CRS after reprojection, value range after rasterisation, structural validity after re-emission. The first checkpoint that already carries the defect identifies the stage. A note observes that writing the intermediates costs disk and saves the entire class of "somewhere in the pipeline" investigations.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="is-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <g>
    <rect x="40" y="70" width="140" height="54" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="110" y="102" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">point cloud</text>
    <rect x="210" y="70" width="140" height="54" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="280" y="102" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">rasterise</text>
    <rect x="380" y="70" width="140" height="54" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="450" y="102" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">reproject</text>
    <rect x="550" y="70" width="140" height="54" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="620" y="102" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">compress</text>
    <rect x="710" y="70" width="110" height="54" rx="8" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
    <text x="765" y="102" text-anchor="middle" font-size="12" font-weight="650" fill="var(--accent-red)">defect seen</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#is-a)">
    <line x1="184" y1="97" x2="206" y2="97"/>
    <line x1="354" y1="97" x2="376" y2="97"/>
    <line x1="524" y1="97" x2="546" y2="97"/>
    <line x1="694" y1="97" x2="706" y2="97"/>
  </g>
  <g stroke="var(--primary)" stroke-width="1.5" stroke-dasharray="5 4">
    <line x1="270" y1="128" x2="270" y2="176"/>
    <line x1="440" y1="128" x2="440" y2="176"/>
    <line x1="610" y1="128" x2="610" y2="176"/>
  </g>
  <g>
    <rect x="190" y="180" width="160" height="88" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
    <text x="270" y="206" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">checkpoint A</text>
    <text x="270" y="228" text-anchor="middle" font-size="11.5" fill="var(--text)">test value range</text>
    <text x="270" y="250" text-anchor="middle" font-size="11.5" fill="var(--text)">and NoData coverage</text>
    <rect x="360" y="180" width="160" height="88" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
    <text x="440" y="206" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">checkpoint B</text>
    <text x="440" y="228" text-anchor="middle" font-size="11.5" fill="var(--text)">test CRS and</text>
    <text x="440" y="250" text-anchor="middle" font-size="11.5" fill="var(--text)">geotransform</text>
    <rect x="530" y="180" width="160" height="88" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
    <text x="610" y="206" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">checkpoint C</text>
    <text x="610" y="228" text-anchor="middle" font-size="11.5" fill="var(--text)">test structure</text>
    <text x="610" y="250" text-anchor="middle" font-size="11.5" fill="var(--text)">and tags</text>
  </g>
  <text x="430" y="312" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Walk backward. The first checkpoint that already shows the defect names the stage that produced it.</text>
  <text x="430" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Each test checks only the property its stage is responsible for, so a passing checkpoint is genuine evidence rather than an absence of complaints.</text>
  <text x="430" y="374" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Intermediates cost disk. They replace the entire class of "somewhere in the export" investigations.</text>
</svg>

*Figure 2 — Bisection works on pipelines for the same reason it works on commits, provided each stage leaves something behind to inspect. Keeping the intermediates is the whole technique.*

## Step 4: Apply the narrowest fix and re-verify

Only now do you change anything, and you change exactly one thing. Assigning a missing CRS is a metadata-only rewrite that must never touch pixels; setting a nodata value or building a mask changes how existing pixels are *interpreted*, not their values; capping memory changes only the writer's environment. The routine below handles the two most common metadata-only fixes — stamping a known CRS onto a raster that lost it, and declaring the correct nodata — using rasterio's `update` mode so the pixel data is preserved byte-for-byte.

```python
import rasterio
from rasterio.crs import CRS


def repair_metadata(path: str, epsg: int | None = None,
                    nodata: float | None = None) -> None:
    """Stamp a known CRS and/or nodata onto an output without touching pixels."""
    with rasterio.open(path, "r+") as ds:      # r+ = in-place metadata update
        if epsg is not None and ds.crs is None:
            # Only assign when absent; never silently overwrite a real CRS.
            ds.crs = CRS.from_epsg(epsg)
        if nodata is not None:
            ds.nodata = nodata                 # declares fill, does not fill
    # Re-inspect to confirm the fix landed and nothing else changed.
    profile = inspect_raster(path)
    assert profile["crs"] is not None, "CRS still missing after repair"
    if nodata is not None:
        assert profile["nodata"] == nodata, "nodata not applied"
```

Assigning a CRS is correct only when the pixel grid was already in that projection but the label was dropped — it re-labels, it does not reproject. If the grid is genuinely in the wrong projection you must `gdalwarp`/`reproject` the pixels, which resamples them. For a vertical-datum fault (heights consistent but off by a fixed offset), the fix is a 3D or compound target CRS so the geoid separation is applied, exactly as covered in the [coordinate transformation workflows in pyproj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/) guide. For the memory and black-tile branches, the fixes are involved enough to warrant their own pages: [decoding GDAL "Cannot allocate memory" on export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/decoding-gdal-cannot-allocate-memory-on-export/) and [diagnosing empty or black orthomosaic tiles](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/diagnosing-empty-or-black-orthomosaic-tiles/).

## Symptom-signature reference

This table is the fast path: match the error text or visible symptom in the first column, and it names the likely stage, the single command that confirms it, and the remediation. Use it to jump straight to the right numbered step rather than working the whole tree.

| Error text / symptom | Likely stage | Detection command | Remediation |
| --- | --- | --- | --- |
| Raster is all nodata / empty | PDAL rasterization | `pdal info --summary` vs requested bounds | Fix grid origin/bounds so it intersects the cloud; confirm points survived filters |
| Overlay lands in the ocean / wrong place | Missing or wrong CRS | `gdalinfo` shows `Coordinate System is: ` blank | Assign correct CRS with `r+` (re-label) or `gdalwarp -t_srs` (reproject) |
| Heights off by a constant 20–40 m | Vertical datum mix | Compare band mean vs known control height | Use a 3D/compound CRS so geoid separation applies |
| Elevation values 3.28× too large | Units (feet vs metres) | `gdalinfo` unit string vs band max | Convert with a scale, declare `UNIT` correctly |
| `ERROR 1: Cannot allocate memory` | Writer memory | `returncode` and `stderr` from Step 1 | Windowed IO, cap `GDAL_CACHEMAX`, tiled + BIGTIFF output |
| Process killed, `returncode == -9` | OOM reaper | `dmesg` / exit signal | Same as above; reduce warp memory `-wm` |
| GeoTIFF opens solid black | nodata / band / overview | `band min == max` from Step 2 | Set nodata or alpha, fix band order, rebuild overviews |
| COG fails validation | COG structure | `validate_cloud_optimized_geotiff` | Rewrite tiled with internal overviews (see COG guide) |

<svg viewBox="0 0 860 380" role="img" aria-labelledby="nrw-t nrw-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="nrw-t">Narrowing a fix so it does not create the next failure</title>
  <desc id="nrw-d">A comparison of two responses to a diagnosed export failure. The broad response changes several settings at once — compression, block size, resampling and thread count — the export succeeds, and nobody can say which change mattered or what the others cost. The narrow response changes only the setting the diagnosis implicated, re-runs the same verification, and records the change in the run manifest, so the next occurrence is a lookup rather than an investigation. Below, both are shown six months later: the broad fix has accumulated four unexplained settings, the narrow one a short, dated list of reasons.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="40" y="50" width="370" height="180" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="225" y="82" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">broad fix</text>
  <text x="225" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">change compression, block size,</text>
  <text x="225" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">resampling and thread count together</text>
  <text x="225" y="164" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">export succeeds</text>
  <text x="225" y="192" text-anchor="middle" font-size="11.5" fill="var(--text)">nobody knows which change mattered</text>
  <text x="225" y="214" text-anchor="middle" font-size="11.5" fill="var(--text)">or what the other three cost</text>
  <rect x="450" y="50" width="370" height="180" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="635" y="82" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">narrow fix</text>
  <text x="635" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">change only what the diagnosis</text>
  <text x="635" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">implicated, then re-run the same check</text>
  <text x="635" y="164" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">export succeeds</text>
  <text x="635" y="192" text-anchor="middle" font-size="11.5" fill="var(--text)">the change is recorded with its reason</text>
  <text x="635" y="214" text-anchor="middle" font-size="11.5" fill="var(--text)">in the run manifest</text>
  <text x="430" y="280" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">six months later</text>
  <text x="225" y="310" text-anchor="middle" font-size="11.5" fill="var(--accent-red)">four settings nobody dares to touch</text>
  <text x="635" y="310" text-anchor="middle" font-size="11.5" fill="var(--accent-green)">a short dated list, each with a reason</text>
  <text x="430" y="352" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The narrow fix is not tidier for its own sake: it is the only one that leaves the next person able to reverse it safely.</text>
</svg>

*Figure 3 — The temptation after a long diagnosis is to change everything that might help. Configuration accumulated that way is indistinguishable from configuration that is required, which is how export settings become untouchable.*

## Verification and output inspection

A fix is not done until the output passes the same metadata gate you used to diagnose it. The block below is a single acceptance function that asserts the four properties every deliverable raster must have: a real CRS, a declared nodata (or a mask), non-degenerate band statistics (proving the pixels are not all fill), and a tiled, over-viewed structure suitable for distribution. Run it in CI so a regression re-introducing any of these fails the build rather than a user's viewer.

```python
import rasterio
from rasterio.enums import MaskFlags


def assert_deliverable(path: str) -> None:
    """Gate a DEM/ortho export against the four must-have properties."""
    with rasterio.open(path) as ds:
        # 1. Georeferencing exists and is projected (metre-based distances).
        assert ds.crs is not None, "output has no CRS"
        assert ds.crs.is_projected, f"CRS is not projected: {ds.crs}"

        # 2. Fill is declared, either as nodata or an explicit mask/alpha.
        has_mask = any(MaskFlags.per_dataset in ds.mask_flag_enums[b]
                       or MaskFlags.alpha in ds.mask_flag_enums[b]
                       for b in range(ds.count))
        assert ds.nodata is not None or has_mask, "no nodata and no mask"

        # 3. Band statistics are non-degenerate (not an all-black raster).
        s = ds.statistics(1, approx=True)
        assert s.min != s.max, f"band 1 is flat ({s.min}); likely all-fill"

        # 4. Tiled with overviews for memory-safe reads and fast serving.
        assert ds.block_shapes[0][1] != ds.width, "raster is untiled (striped)"
        assert ds.overviews(1), "no overviews built"
    print(f"deliverable OK: {path}")
```

The `s.min != s.max` assertion is the cheapest possible black-raster detector and belongs in every export pipeline — it catches an all-nodata DSM and an all-zero ortho without a human ever opening QGIS. Pair this gate with the COG-specific `validate_cloud_optimized_geotiff` check when the deliverable is a COG, and with a round-trip CRS assertion when a reprojection was part of the fix. Choosing whether GDAL or rasterio drives the final write is itself a decision with tradeoffs, laid out in [GDAL vs rasterio for DEM and orthomosaic export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/).

## Troubleshooting

**PDAL's `writers.gdal` runs without error but the output is entirely nodata. Where do I start?**
Do not touch the writer yet. Run `pdal info --summary` on the input and compare its bounds against the extent your pipeline requests. In the vast majority of cases the requested grid does not intersect the cloud — a UTM origin requested against a cloud still in a local or geographic frame — so every cell is nodata by definition. If the bounds do intersect, check `num_points`: an over-aggressive `filters.range` or ground filter may have removed every point before rasterization.

**`gdalinfo` shows no coordinate system but the pixels look correct. Can I just assign one?**
Only if you are certain the pixel grid is already in that projection and the label was merely dropped. Assigning a CRS in `r+` mode re-labels the file without moving a pixel, which is correct for a lost tag. If the grid is actually in a different projection, assigning the wrong CRS silently misplaces the raster; you must `gdalwarp -t_srs` to resample the pixels into the target grid instead.

**Elevation values are internally consistent but every height is about 20 to 40 metres off against my GCPs.**
You are mixing ellipsoidal and orthometric height. The reconstruction produced ellipsoidal heights and the writer stamped a 2D CRS, so no geoid separation was applied. Rewrite the vertical reference with a 3D or compound CRS that names the geoid model, and re-check a band mean against a surveyed control point. A constant offset is the signature of a datum problem, not a per-pixel error.

**My DEM heights are exactly 3.28 times too large.**
That factor is the metres-to-feet ratio. The source declared US survey feet (or the sensor exported feet) while the writer wrote a metre unit, or vice versa. Confirm the declared `UNIT` in `gdalinfo` against the band's magnitude, then either convert the values with an explicit scale or correct the declared unit — never both.

**`gdalwarp` is killed with no error message and a non-zero exit.**
A killed process with exit signal `-9` is the kernel OOM reaper, not a GDAL bug. GDAL tried to allocate a whole-raster buffer or an oversized cache. Cap `GDAL_CACHEMAX` to a fixed megabyte value, add `-wm` to bound warp memory, and write tiled output with `BIGTIFF=YES`. The full recipe is in the memory-specific deep-dive linked in the reference table above.

**The COG I wrote opens fine locally but fails `validate_cloud_optimized_geotiff`.**
Opening locally only proves the pixels are readable; COG validity is about *structure* — tiling, internal overviews, and IFD ordering. A file written untiled, or with external `.ovr` overviews, is a valid GeoTIFF but an invalid COG. Rewrite it tiled with internal overviews using the COG driver, following the dedicated COG validation workflow rather than patching the existing file.

## Related

- [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)
- [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)
- [GDAL vs Rasterio for DEM and Orthomosaic Export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/)
- [Decoding GDAL "Cannot Allocate Memory" on Export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/decoding-gdal-cannot-allocate-memory-on-export/)
- [Diagnosing Empty or Black Orthomosaic Tiles](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/diagnosing-empty-or-black-orthomosaic-tiles/)

← [DEM/DSM Generation & Raster Export Automation](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Troubleshooting DEM and Raster Export Failures",
  "description": "A diagnostic methodology for DEM/DSM and orthomosaic export failures: reproduce the failure, inspect raster metadata, isolate the offending pipeline stage, and apply the narrowest fix before re-verifying.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Reproduce the failure deterministically",
      "text": "Run the failing export under a pinned GDAL environment with a captured stderr so the exact error text and exit signal (for example -9 for an OOM kill) are preserved."
    },
    {
      "@type": "HowToStep",
      "name": "Inspect the raster's declared metadata",
      "text": "Read the CRS, nodata, band count, colour interpretation, mask flags, and block layout with rasterio to classify a CRS, nodata, or untiled-read fault before touching pixels."
    },
    {
      "@type": "HowToStep",
      "name": "Isolate the offending stage",
      "text": "Re-run only the suspect stage against a minimal input; for PDAL empty rasters compare pdal info bounds against the requested grid extent to confirm intersection."
    },
    {
      "@type": "HowToStep",
      "name": "Apply the narrowest fix and re-verify",
      "text": "Change exactly one thing (assign CRS, declare nodata, cap memory) and re-run the same metadata gate to confirm the fix landed without altering pixels."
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
      "name": "PDAL's writers.gdal runs without error but the output is entirely nodata. Where do I start?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Run pdal info --summary on the input and compare its bounds against the extent your pipeline requests. Usually the requested grid does not intersect the cloud, so every cell is nodata. If the bounds do intersect, check num_points, because an over-aggressive range or ground filter may have removed every point before rasterization."
      }
    },
    {
      "@type": "Question",
      "name": "gdalinfo shows no coordinate system but the pixels look correct. Can I just assign one?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Only if the pixel grid is already in that projection and the label was dropped. Assigning a CRS in r+ mode re-labels the file without moving a pixel. If the grid is actually in a different projection, assigning the wrong CRS misplaces the raster and you must gdalwarp -t_srs to resample instead."
      }
    },
    {
      "@type": "Question",
      "name": "Elevation values are internally consistent but every height is about 20 to 40 metres off against my GCPs.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "You are mixing ellipsoidal and orthometric height. The reconstruction produced ellipsoidal heights and the writer stamped a 2D CRS, so no geoid separation was applied. Rewrite the vertical reference with a 3D or compound CRS naming the geoid model and re-check a band mean against a surveyed control point."
      }
    },
    {
      "@type": "Question",
      "name": "My DEM heights are exactly 3.28 times too large.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "That factor is the metres-to-feet ratio. The source declared feet while the writer wrote a metre unit, or vice versa. Confirm the declared UNIT in gdalinfo against the band magnitude, then either convert the values with an explicit scale or correct the declared unit, never both."
      }
    },
    {
      "@type": "Question",
      "name": "gdalwarp is killed with no error message and a non-zero exit.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A process killed with exit signal -9 is the kernel OOM reaper, not a GDAL bug. GDAL tried to allocate a whole-raster buffer or an oversized cache. Cap GDAL_CACHEMAX to a fixed megabyte value, add -wm to bound warp memory, and write tiled output with BIGTIFF=YES."
      }
    },
    {
      "@type": "Question",
      "name": "The COG I wrote opens fine locally but fails validate_cloud_optimized_geotiff.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Opening locally only proves the pixels are readable; COG validity is about structure, meaning tiling, internal overviews, and IFD ordering. A file written untiled or with external overviews is a valid GeoTIFF but an invalid COG. Rewrite it tiled with internal overviews using the COG driver."
      }
    }
  ]
}
</script>
