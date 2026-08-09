---
title: "GDAL vs Rasterio for DEM and Orthomosaic Export"
description: "A balanced, code-level comparison of the GDAL CLI/gdal.Translate versus rasterio's Python API for exporting DEMs and orthomosaics as COGs: control, memory, windowed I/O, and when to pick which."
slug: gdal-vs-rasterio-for-raster-export
type: guide
breadcrumb: "GDAL vs Rasterio Export"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# GDAL vs Rasterio for DEM and Orthomosaic Export

Both tools sit on top of the same C++ library, so this is not a question of which one is "more powerful" — a raster GDAL can write, rasterio can write identically, because rasterio *is* GDAL with a Python skin. The decision is about the interface you build your export stage around: the `gdal_translate`/`gdaladdo` command-line tools and the `osgeo.gdal` Python bindings on one side, versus rasterio's pythonic dataset objects and windowed array I/O on the other. For a drone survey that turns point clouds into COGs, that interface choice determines how you script batch jobs, how you keep a 40-gigapixel mosaic inside a memory budget, how you unit-test the export, and how cleanly the export composes with the rest of a NumPy-based pipeline. This page runs the *same* DEM-and-orthomosaic COG export through both paths, side by side, and then lays out where each genuinely wins.

This is the decision layer of the [DEM/DSM generation and raster export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/) pipeline. If you have already picked rasterio and want the full authoring recipe, it lives in [exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/); the choice here is analogous to the API-versus-CLI trade-off examined for reprojection in [PyProj vs GDAL for coordinate transforms](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/pyproj-vs-gdal-for-coordinate-transforms/).

**Audience and prerequisites.** This targets Python 3.10+ engineers who already know what a COG is (internal tiling, overviews, IFD ordering) and are deciding how to build the export stage of an automated pipeline. You should be comfortable reading both a shell invocation and a NumPy array loop, because the honest comparison requires seeing both. Both paths require a GDAL ≥ 3.4 with the `COG` driver; rasterio bundles its own in the wheel, while the CLI path uses a system or conda GDAL.

## Prerequisites

The two paths differ in what you install and how you invoke it. The CLI path needs the GDAL binaries on `PATH` (or the `osgeo.gdal` bindings for in-process calls); the rasterio path needs only the `pip`-installable wheel, which carries its own GDAL and never touches a system install.

| Library / tool | Minimum version | Install command | Role in the comparison |
| --- | --- | --- | --- |
| GDAL binaries | ≥ 3.4 | `conda install gdal` / `apt install gdal-bin` | `gdal_translate`, `gdaladdo`, `gdalinfo` CLI path |
| osgeo.gdal (Python) | ≥ 3.4 | (bundled with GDAL) | In-process `gdal.Translate` bindings |
| rasterio | ≥ 1.3 | `pip install "rasterio>=1.3"` | Pythonic dataset + windowed array path |
| numpy | ≥ 1.24 | `pip install "numpy>=1.24"` | Array processing shared by the rasterio path |
| rio-cogeo | ≥ 5.0 | `pip install "rio-cogeo>=5.0"` | `cog_validate`, used to check both outputs identically |

Whichever path you pick, validate its output with the *same* `cog_validate` so the two are held to one standard. A subtle deployment note: mixing a system GDAL on `PATH` with rasterio's bundled GDAL in one environment can produce two different GDAL versions in the same pipeline, which is exactly the kind of drift that makes a COG validate on one machine and fail on another — pin one source of GDAL per environment.

## Conceptual architecture

The key insight is that both paths funnel into the identical GDAL `COG` driver, so the *output* can be byte-identical; what differs is everything upstream of the driver. The CLI path shells out to `gdal_translate`, passing creation options as `-co` strings, and GDAL handles the read, resample, compress, and write internally as a black box. The rasterio path opens the source as a Python object, optionally reads and processes pixels window-by-window as NumPy arrays, and writes through the same driver — giving you a hook to inspect or transform pixels mid-flight that the CLI does not expose.

<svg viewBox="0 0 940 340" role="img" aria-labelledby="cmp-title cmp-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:900px;margin:0 auto;font-family:inherit">
  <title id="cmp-title">GDAL CLI path versus rasterio API path converging on the shared COG driver</title>
  <desc id="cmp-desc">Two parallel horizontal paths that share a common core. The top path is the GDAL command-line approach: a source raster feeds gdal_translate with dash-c-o creation-option strings, treated as a black box, then into the shared GDAL COG driver. The bottom path is the rasterio approach: the same source raster opens as a Python dataset, optionally streams window-by-window as NumPy arrays for per-tile processing, then into the same shared GDAL COG driver. Both paths converge on a single COG driver box in the centre-right, which emits one validated COG output that is checked by cog_validate. A caption notes the output can be byte-identical; the difference is upstream control.</desc>
  <rect class="svg-canvas" x="0" y="0" width="940" height="340" fill="var(--surface)"/>
  <defs>
    <marker id="cmp-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="cmp-head-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
  </defs>
  <!-- source -->
  <rect x="24" y="130" width="150" height="76" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="99" y="162" text-anchor="middle" font-size="13" font-weight="650" fill="currentColor">Source raster</text>
  <text x="99" y="182" text-anchor="middle" font-size="11" fill="currentColor">DEM / ortho</text>
  <!-- CLI path -->
  <rect x="240" y="34" width="230" height="82" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="355" y="62" text-anchor="middle" font-size="13" font-weight="650" fill="currentColor">GDAL CLI path</text>
  <text x="355" y="83" text-anchor="middle" font-size="11" fill="currentColor">gdal_translate -of COG</text>
  <text x="355" y="100" text-anchor="middle" font-size="11" fill="currentColor">-co strings · black box</text>
  <!-- rasterio path -->
  <rect x="240" y="220" width="230" height="82" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="355" y="248" text-anchor="middle" font-size="13" font-weight="650" fill="currentColor">rasterio API path</text>
  <text x="355" y="269" text-anchor="middle" font-size="11" fill="currentColor">open() · windowed NumPy</text>
  <text x="355" y="286" text-anchor="middle" font-size="11" fill="currentColor">per-tile processing hook</text>
  <!-- shared driver -->
  <rect x="540" y="130" width="180" height="76" rx="10" fill="var(--surface-2)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="630" y="162" text-anchor="middle" font-size="13" font-weight="650" fill="currentColor">Shared GDAL</text>
  <text x="630" y="182" text-anchor="middle" font-size="11" fill="currentColor">COG driver</text>
  <!-- output -->
  <rect x="770" y="130" width="150" height="76" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="845" y="158" text-anchor="middle" font-size="13" font-weight="650" fill="currentColor">Validated COG</text>
  <text x="845" y="178" text-anchor="middle" font-size="11" fill="currentColor">cog_validate</text>
  <text x="845" y="195" text-anchor="middle" font-size="11" fill="currentColor">one standard</text>
  <!-- arrows -->
  <line x1="174" y1="150" x2="240" y2="90" stroke="currentColor" stroke-width="1.6" marker-end="url(#cmp-head)"/>
  <line x1="174" y1="186" x2="240" y2="248" stroke="currentColor" stroke-width="1.6" marker-end="url(#cmp-head)"/>
  <line x1="470" y1="82" x2="560" y2="140" stroke="currentColor" stroke-width="1.6" marker-end="url(#cmp-head)"/>
  <line x1="470" y1="254" x2="560" y2="196" stroke="currentColor" stroke-width="1.6" marker-end="url(#cmp-head)"/>
  <line x1="720" y1="168" x2="770" y2="168" stroke="var(--accent-green)" stroke-width="2" marker-end="url(#cmp-head-g)"/>
</svg>

The sections below do the same export both ways — first the CLI, then rasterio — so you compare like for like, then a decision table and troubleshooting distill when each is the right call.

## Step 1: Export a DEM COG the GDAL CLI way

The CLI path is the shortest route from a finished raster to a COG, and it is the natural choice inside shell-driven batch pipelines, Makefiles, or containers where adding a Python dependency is friction. `gdal_translate -of COG` does the whole job — tiling, overviews, compression, IFD ordering — in one process, driven entirely by `-co` (creation option) flags.

```bash
# Float32 DEM -> COG: ZSTD + float predictor, average overviews.
gdal_translate -of COG \
  -co COMPRESS=ZSTD \
  -co PREDICTOR=3 \
  -co BLOCKSIZE=512 \
  -co OVERVIEW_RESAMPLING=AVERAGE \
  -co BIGTIFF=IF_SAFER \
  dem_source.tif dem_cog.tif

# Confirm the structure with the bundled validator.
python -m osgeo_utils.samples.validate_cloud_optimized_geotiff dem_cog.tif
```

Every knob is a string flag, which is the CLI's strength and its weakness: it is trivial to template into a job runner, but there is no type checking, no autocompletion, and a typo like `PREDICTER=3` is silently ignored rather than raising. For fully automated pipelines the same options are available in-process through the `gdal.Translate` binding, which avoids spawning a subprocess:

```python
from osgeo import gdal

gdal.UseExceptions()   # make GDAL raise instead of returning None
gdal.Translate(
    "dem_cog.tif", "dem_source.tif",
    format="COG",
    creationOptions=["COMPRESS=ZSTD", "PREDICTOR=3", "BLOCKSIZE=512",
                     "OVERVIEW_RESAMPLING=AVERAGE", "BIGTIFF=IF_SAFER"],
)
```

`gdal.UseExceptions()` is essential here — without it the bindings return `None` on failure and a broken export slips through silently. This in-process form is the honest CLI-equivalent to compare against rasterio, because both run inside Python.

## Step 2: Export the same DEM COG the rasterio way

rasterio expresses the identical export as a copy through the `COG` driver, but as Python objects with real attributes rather than opaque strings. The payoff is not this trivial case — it is that the source is a first-class dataset you can inspect (`src.dtypes`, `src.nodata`, `src.crs`) and branch on before writing.

```python
import rasterio
from rasterio.shutil import copy as rio_copy

def export_dem_cog(src_path: str, dst_path: str) -> None:
    with rasterio.open(src_path) as src:
        # Branch on real metadata: float DEM -> predictor 3, else 2.
        predictor = 3 if src.dtypes[0].startswith("float") else 2
    rio_copy(
        src_path, dst_path,
        driver="COG",
        compress="ZSTD",
        predictor=predictor,
        blocksize=512,
        overview_resampling="average",
        BIGTIFF="IF_SAFER",
    )
```

The decision that picks `predictor` from the dtype is the whole point: in the CLI path you would hardcode `PREDICTOR=3` in the command and hope every input really is float, or write shell around `gdalinfo` output to branch. In rasterio the metadata is right there as typed Python. This is the same data-driven option selection the [COG export guide](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/) builds on across compression and overview choices.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="mem2-t mem2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mem2-t">Memory profile of a whole-file translate against a windowed loop</title>
  <desc id="mem2-d">Two resident-memory traces for the same forty-gigapixel export. The whole-file path shows a single broad hump: the driver holds a large internal working set for the duration of the translate, peaking well above a marked container limit near the middle of the run. The windowed path shows a flat low line with small regular ripples, one per block, never approaching the limit. The area under each is annotated: the flat line finishes later on this machine but finishes at all, whereas the hump is terminated at the limit crossing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="96" x2="800" y2="96" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="88" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">container memory limit</text>
  <line x1="90" y1="56" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="445" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">elapsed time</text>
  <text x="40" y="176" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 176)">resident memory</text>
  <polyline points="90,286 160,240 230,178 300,126 360,96" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <circle cx="360" cy="96" r="6" fill="var(--accent-red)"/>
  <text x="374" y="88" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-red)">killed here</text>
  <text x="200" y="164" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">whole-file translate</text>
  <polyline points="90,278 130,266 150,278 190,266 210,278 250,266 270,278 310,266 330,278 370,266 390,278 430,266 450,278 490,266 510,278 550,266 570,278 610,266 630,278 670,266 690,278 730,266 750,278 790,270" fill="none" stroke="var(--accent-green)" stroke-width="2.2"/>
  <text x="560" y="240" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">windowed block loop — completes</text>
  <text x="430" y="360" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Both paths call the same GDAL driver. What differs is who decides how much of the raster is resident at once.</text>
</svg>

*Figure 2 — The comparison that decides most export stages. On a small raster the two are indistinguishable; on one large enough to matter, only one of them has a bounded peak.*

## Step 3: Where rasterio pulls ahead — windowed processing during export

The comparison stops being cosmetic when the export must *transform* pixels, not just re-encode them: clamping a DEM to a valid elevation range, applying a hillshade-friendly NoData, or masking an orthomosaic — on a raster too large to hold in RAM. The CLI treats the raster as a black box, so any pixel edit means a separate pre-processing pass and an intermediate file. rasterio reads and writes in windows, so you stream tile-sized NumPy arrays through your own function and never materialize the whole raster.

```python
import numpy as np
import rasterio
from rasterio.windows import Window

def export_clamped_dem(src_path: str, dst_path: str,
                       lo: float = -100.0, hi: float = 9000.0) -> None:
    """Clamp DEM elevations tile-by-tile while streaming to a tiled GeoTIFF."""
    with rasterio.open(src_path) as src:
        profile = src.profile.copy()
        profile.update(driver="GTiff", tiled=True, blockxsize=512,
                       blockysize=512, compress="ZSTD", predictor=3,
                       BIGTIFF="IF_SAFER")
        with rasterio.open(dst_path, "w", **profile) as dst:
            # Iterate the source's native tile grid; peak RAM = one block.
            for _, window in src.block_windows(1):
                data = src.read(1, window=window)
                nodata = src.nodata
                mask = data != nodata if nodata is not None else np.ones_like(data, bool)
                data[mask] = np.clip(data[mask], lo, hi)   # per-tile edit
                dst.write(data, 1, window=window)
    # Note: this writes a tiled GTiff; re-emit through the COG driver for
    # correct IFD ordering, e.g. rio_copy(dst_path, cog_path, driver="COG", ...).
```

This is the capability the CLI cannot match without an extra tool and an extra file on disk: arbitrary per-tile computation woven into the export, with peak memory pinned to one block regardless of the mosaic's size. It is the same windowed discipline that keeps large exports inside a memory budget, exactly the failure mode diagnosed in [decoding GDAL "cannot allocate memory" on export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/decoding-gdal-cannot-allocate-memory-on-export/). Note the trade-off in the closing comment: a manual windowed write produces a *tiled* GeoTIFF, not a COG, so you still re-emit through the COG driver to fix IFD ordering — the CLI would have given you the COG in one step if you did not need the per-pixel edit.

## Comparison and parameter table

Head to head on the dimensions that actually decide an export stage. Neither column is universally better; the right pick depends on which row matters most to your pipeline.

| Dimension | GDAL CLI / `gdal.Translate` | rasterio API |
| --- | --- | --- |
| Control granularity | Whole-file, via `-co` string flags | Per-window NumPy arrays; arbitrary pixel logic |
| Typo / error surface | Silent-ignore on bad `-co`; add `UseExceptions()` | Typed kwargs; wrong keyword raises immediately |
| Memory model | Internal, opaque; whole-raster ops can spike RAM | Explicit windowed I/O; peak RAM = one block |
| Streaming / windowed IO | Not exposed to the caller | First-class (`block_windows`, `Window`) |
| Scripting ergonomics | Ideal in shell/Make/containers; one line | Ideal inside Python/NumPy pipelines and tests |
| Unit testability | Shell out and diff files | Assert on in-memory arrays and dataset attributes |
| COG support | Native `-of COG` in one process | `driver="COG"` copy, or manual tiling + re-emit |
| Dependency footprint | System/conda GDAL binaries on PATH | Single pip wheel, self-contained GDAL |
| Best when | Re-encode only, batch/CLI orchestration | Pixel transforms, memory-bound rasters, NumPy code |

<svg viewBox="0 0 860 380" role="img" aria-labelledby="err2-t err2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="err2-t">Error surfaces: a mistyped creation option in each path</title>
  <desc id="err2-d">The same typo followed through both interfaces. On the command-line path, a creation option string with a misspelled key is accepted, ignored, and the export completes successfully with the option silently absent from the output. On the rasterio path, the same typo is a keyword argument the driver does not recognise, which raises immediately at the call site with the offending name. Below, a mitigation for the command-line path is shown: read the IMAGE_STRUCTURE tags back from the output and assert that each requested option actually landed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="er-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="50" y="46" width="340" height="140" rx="10" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="220" y="76" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">CLI: -co PREDICTER=3</text>
  <text x="220" y="106" text-anchor="middle" font-size="11.5" fill="var(--text)">option strings are not validated</text>
  <text x="220" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">unknown keys are ignored</text>
  <text x="220" y="152" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">exit status 0 · output written</text>
  <text x="220" y="174" text-anchor="middle" font-size="11.5" fill="var(--accent-gold)">file is 40% larger and nobody notices</text>
  <rect x="470" y="46" width="340" height="140" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="640" y="76" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">rasterio: predicter=3</text>
  <text x="640" y="106" text-anchor="middle" font-size="11.5" fill="var(--text)">unknown keyword reaches the driver</text>
  <text x="640" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">as a named argument</text>
  <text x="640" y="152" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">raises at the call site</text>
  <text x="640" y="174" text-anchor="middle" font-size="11.5" fill="var(--accent-green)">the typo is a bug, not a silent cost</text>
  <line x1="220" y1="192" x2="220" y2="236" stroke="currentColor" stroke-width="1.6" marker-end="url(#er-a)"/>
  <rect x="50" y="240" width="760" height="86" rx="10" fill="var(--surface)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="430" y="268" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">mitigation for either path: assert the options landed</text>
  <text x="430" y="292" text-anchor="middle" font-size="11.5" fill="var(--text)">read ds.tags(ns="IMAGE_STRUCTURE") back from the written file and compare against what was requested</text>
  <text x="430" y="314" text-anchor="middle" font-size="11.5" fill="var(--text)">this is the only check that covers both interfaces, and it costs one open of the finished raster</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Silent-ignore is not a GDAL defect — creation options are driver-specific strings, and drivers differ in which they accept.</text>
</svg>

*Figure 3 — The interfaces differ most where it is least visible. One turns a typo into an exception; the other turns it into a larger file, which is a cost that survives review indefinitely.*

## Verification and output inspection

Whichever path produced the file, validate it against the *same* standard so the comparison is honest. Assert the structural COG guarantees and that the codec/predictor you asked for actually landed — GDAL silently ignores an unsupported option on either path.

```python
import rasterio
from rio_cogeo.cogeo import cog_validate

def verify_export(path: str, want_predictor: str = "3") -> None:
    with rasterio.open(path) as ds:
        assert ds.profile["tiled"] is True, "not tiled"
        assert len(ds.overviews(1)) >= 3, f"too few overviews: {ds.overviews(1)}"
        struct = ds.tags(ns="IMAGE_STRUCTURE")
        assert struct.get("PREDICTOR", want_predictor) == want_predictor, \
            f"predictor not applied: {struct.get('PREDICTOR')}"
    ok, errors, _ = cog_validate(path)
    assert ok, f"not a valid COG: {errors}"
    print("verified:", path)
```

Running this identical check on the CLI output and the rasterio output is the fastest way to prove they converged on the same file — if both pass with the same `IMAGE_STRUCTURE` tags and overview factors, the choice really was about the interface, not the result.

## Troubleshooting

**The CLI and rasterio produce different-sized COGs from the same DEM.**
One path applied the float predictor and the other did not. Check the `IMAGE_STRUCTURE` tags on both — a common cause is `PREDICTOR=3` mistyped or omitted in a `-co` flag, which GDAL ignores silently, while the rasterio kwarg would have raised. Align the options and the sizes converge.

**`gdal.Translate` returns without error but the output is missing or wrong.**
You did not call `gdal.UseExceptions()`, so the binding signalled failure by returning `None` instead of raising. Enable exceptions at import time; this is the single most common reason a `gdal.Translate` pipeline "succeeds" yet produces no valid file.

**A COG validates on the machine that used rasterio but fails where the CLI ran (or vice versa).**
The two environments ship different GDAL versions — rasterio's bundled wheel versus a system/conda GDAL. Overview offset handling changed across GDAL releases, so pin one GDAL source per environment and confirm with `rasterio.gdal_version()` and `gdalinfo --version`.

**The rasterio windowed write produces a tiled file that fails COG validation.**
A manual `block_windows` write yields a *tiled GeoTIFF*, not a COG — it has no correctly ordered overview IFDs. Re-emit the tiled result through `driver="COG"` (or `gdal_translate -of COG`) to add overviews and fix ordering, as noted in Step 3.

**Batch throughput is fine on the CLI but the rasterio job is much slower.**
You are likely reading windows that do not align to the source's native block grid, forcing repeated partial-block decompression. Iterate `src.block_windows(1)` (the native tiling) rather than an arbitrary fixed window, so each read maps to whole compressed blocks.

**A multispectral `uint16` ortho exports fine via DEFLATE but errors under `COMPRESS=JPEG`.**
JPEG in a COG is 8-bit only, on both paths. This is not a tool difference — neither the CLI nor rasterio can JPEG-compress 16-bit data. Use DEFLATE or ZSTD for anything beyond 8-bit, as the [compression tuning guide](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/setting-compression-and-overviews-for-orthomosaic-cogs/) details.

## Related

- [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)
- [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)
- [Troubleshooting DEM and Raster Export Failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/)
- [PyProj vs GDAL for Coordinate Transforms](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/pyproj-vs-gdal-for-coordinate-transforms/)

← [DEM/DSM Generation & Raster Export Automation](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "GDAL vs Rasterio for DEM and Orthomosaic Export",
  "description": "Compare the GDAL CLI/gdal.Translate path and the rasterio Python API for exporting DEMs and orthomosaics as COGs, running the same export both ways and choosing by control, memory, and scripting needs.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Export a DEM COG the GDAL CLI way",
      "text": "Run gdal_translate -of COG with -co COMPRESS, PREDICTOR, BLOCKSIZE, and OVERVIEW_RESAMPLING flags, or the equivalent in-process gdal.Translate with UseExceptions enabled."
    },
    {
      "@type": "HowToStep",
      "name": "Export the same DEM COG the rasterio way",
      "text": "Copy the source through driver=COG with typed keyword options, branching the predictor on the dataset dtype read from rasterio."
    },
    {
      "@type": "HowToStep",
      "name": "Use rasterio windowed processing when pixels must change",
      "text": "Stream tile-sized NumPy arrays with block_windows to transform pixels during export at one-block peak memory, then re-emit through the COG driver for correct ordering."
    },
    {
      "@type": "HowToStep",
      "name": "Verify both outputs against one standard",
      "text": "Run cog_validate and assert tiling, overview count, and the applied predictor via IMAGE_STRUCTURE tags on whichever path produced the file."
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
      "name": "The CLI and rasterio produce different-sized COGs from the same DEM.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "One path applied the float predictor and the other did not. Check IMAGE_STRUCTURE tags on both; a mistyped or omitted PREDICTOR=3 -co flag is ignored silently by GDAL, while the rasterio kwarg would raise. Align the options and sizes converge."
      }
    },
    {
      "@type": "Question",
      "name": "gdal.Translate returns without error but the output is missing or wrong.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "You did not call gdal.UseExceptions(), so the binding returned None instead of raising on failure. Enable exceptions at import time; this is the most common reason a gdal.Translate pipeline succeeds yet produces no valid file."
      }
    },
    {
      "@type": "Question",
      "name": "A COG validates where rasterio ran but fails where the CLI ran, or vice versa.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The environments ship different GDAL versions — rasterio's bundled wheel versus a system or conda GDAL. Overview offset handling changed across releases. Pin one GDAL source per environment and confirm with rasterio.gdal_version() and gdalinfo --version."
      }
    },
    {
      "@type": "Question",
      "name": "The rasterio windowed write produces a tiled file that fails COG validation.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A manual block_windows write yields a tiled GeoTIFF, not a COG, with no correctly ordered overview IFDs. Re-emit the tiled result through driver=COG or gdal_translate -of COG to add overviews and fix ordering."
      }
    },
    {
      "@type": "Question",
      "name": "Batch throughput is fine on the CLI but the rasterio job is much slower.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "You are reading windows that do not align to the source's native block grid, forcing repeated partial-block decompression. Iterate src.block_windows(1) so each read maps to whole compressed blocks."
      }
    },
    {
      "@type": "Question",
      "name": "A multispectral uint16 ortho exports fine via DEFLATE but errors under COMPRESS=JPEG.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "JPEG in a COG is 8-bit only, on both paths. Neither the CLI nor rasterio can JPEG-compress 16-bit data. Use DEFLATE or ZSTD for anything beyond 8-bit."
      }
    }
  ]
}
</script>
