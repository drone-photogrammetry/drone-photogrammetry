---
title: "Generating DSM and DTM from Point Clouds with PDAL"
description: "Build deterministic PDAL pipelines that rasterize dense LAS/LAZ point clouds into a DSM and a DTM: SMRF ground classification, writers.gdal resolution and radius tuning, void fill, and rasterio verification."
slug: generating-dsm-and-dtm-from-point-clouds-with-pdal
type: guide
breadcrumb: "Generating DSM and DTM with PDAL"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Generating DSM and DTM from Point Clouds with PDAL

Once dense matching finishes, a drone photogrammetry job leaves you with a multi-million-point LAS or LAZ cloud and a deliverable obligation: two rasters that survey clients actually consume. The first is a Digital Surface Model (DSM), the elevation of everything the sensor saw — canopy, rooflines, parked vehicles. The second is a Digital Terrain Model (DTM, also called a DTM/bare-earth or DEM), the ground surface after every above-ground return has been stripped away. Producing both from the same cloud, reproducibly, on a headless machine, is a pipeline problem, and PDAL is the correct tool because a PDAL pipeline is a declarative JSON document: the same JSON yields the same raster on a field laptop and a cloud worker, with no hidden GUI state. This page builds that pipeline end to end and gates the output against CRS, resolution, and NoData-coverage assertions. It sits inside the broader [DEM/DSM generation and raster export automation](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/) stage, and the GeoTIFFs it emits feed directly into [exporting cloud-optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/).

**Audience and prerequisites.** This guide targets Python 3.10+ on a 64-bit OS with at least 16 GB RAM for typical survey-scale clouds. You should understand the difference between a *return* and a *classification*, know that LAS classification code `2` means ground, and be comfortable reading a raster's affine transform and CRS. Ground classification, rasterization interpolation, and void filling are treated as three separable stages so each can be tuned and unit-tested on its own, exactly as the parent [raster export automation](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/) stage expects.

## Prerequisites

Install the stack in an isolated environment and pin the versions below. The single most common cross-machine discrepancy is a `python-pdal` binding built against a different PDAL core than the one on `PATH`; keep the binding and the CLI in the same conda environment so `pdal --version` and `pdal.__version__` agree.

| Library | Minimum version | Install command | Role in the workflow |
| --- | --- | --- | --- |
| PDAL | ≥ 2.6 | `conda install -c conda-forge pdal` | Point-cloud pipeline engine (readers, filters, writers) |
| python-pdal | ≥ 3.4 | `conda install -c conda-forge python-pdal` | Run pipelines from Python, retrieve metadata as JSON |
| GDAL | ≥ 3.6 | `conda install -c conda-forge gdal` | Raster driver behind `writers.gdal`, void fill, CRS handling |
| rasterio | ≥ 1.3 | `pip install "rasterio>=1.3"` | Read output rasters for verification and NoData inspection |
| numpy | ≥ 1.24 | `pip install "numpy>=1.24"` | Array-level checks on the rasterized grid |

Conda-forge is strongly preferred over pip for PDAL and GDAL because the C++ dependencies (GEOS, PROJ, libLAS) must match exactly; a pip-installed GDAL over a conda PDAL is the usual source of segfaults in `writers.gdal`. Lock the environment and validate it once against a small reference cloud with known extent before any production run.

## Conceptual architecture

The pipeline forks the same input cloud into two rasterization paths and merges them at export. The DSM path rasterizes **all returns** with an aggressive aggregate (`max` or `idw`) so the highest surface wins. The DTM path first runs a morphological ground filter — `filters.smrf` (Simple Morphological Filter) or the older `filters.pmf` (Progressive Morphological Filter) — to stamp classification code `2` onto ground points, keeps only those points with `filters.range`, then rasterizes them. Both rasters are void-filled to close small NoData gaps, and both are written as GeoTIFFs. Because the ground filter is expensive and the rasterization is cheap, the classification runs once and both the ground-only and all-returns rasters are derived from that single classified stream.

<svg viewBox="0 0 1040 380" role="img" aria-labelledby="pdal-arch-title pdal-arch-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:960px;margin:0 auto;font-family:inherit">
  <title id="pdal-arch-title">PDAL pipeline forking a point cloud into a DSM and a DTM raster before void fill and GeoTIFF export</title>
  <desc id="pdal-arch-desc">A left-to-right data-flow diagram. A dense LAS or LAZ point cloud is read by readers.las and forks into two branches. The upper branch takes all returns and rasterizes them with writers.gdal using output_type max or idw to produce the DSM raster. The lower branch runs filters.smrf to classify ground points, keeps only classification code 2, and rasterizes those ground points with idw to produce the DTM raster. Both rasters flow into a void-fill stage that closes small NoData holes with gdal_fillnodata, and the filled result is written out as a GeoTIFF elevation product.</desc>
  <rect class="svg-canvas" x="0" y="0" width="1040" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="pdal-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <!-- input -->
  <rect x="24" y="152" width="170" height="76" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="109" y="184" text-anchor="middle" font-size="14" font-weight="650" fill="var(--text)">LAS / LAZ cloud</text>
  <text x="109" y="204" text-anchor="middle" font-size="11.5" fill="var(--muted)">readers.las</text>
  <!-- top branch box 1: all returns -->
  <rect x="250" y="40" width="180" height="72" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="340" y="70" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">All returns</text>
  <text x="340" y="90" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">no ground filter</text>
  <!-- top branch box 2: DSM raster -->
  <rect x="478" y="40" width="170" height="72" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="563" y="70" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">DSM raster</text>
  <text x="563" y="90" text-anchor="middle" font-size="11.5" fill="var(--muted)">writers.gdal · max / idw</text>
  <!-- bottom branch box 1: smrf -->
  <rect x="250" y="268" width="180" height="72" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="340" y="298" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">filters.smrf</text>
  <text x="340" y="318" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">classify ground → code 2</text>
  <!-- bottom branch box 2: DTM raster -->
  <rect x="478" y="268" width="170" height="72" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="563" y="298" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">DTM raster</text>
  <text x="563" y="318" text-anchor="middle" font-size="11.5" fill="var(--muted)">ground only · idw</text>
  <!-- void fill -->
  <rect x="690" y="152" width="150" height="76" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="765" y="184" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">Void fill</text>
  <text x="765" y="204" text-anchor="middle" font-size="11.5" fill="var(--muted)">close NoData holes</text>
  <!-- geotiff -->
  <rect x="880" y="152" width="140" height="76" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="950" y="184" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">GeoTIFF</text>
  <text x="950" y="204" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">elevation product</text>
  <!-- arrows: input split -->
  <line x1="194" y1="178" x2="248" y2="82" stroke="currentColor" stroke-width="1.6" marker-end="url(#pdal-head)"/>
  <line x1="194" y1="202" x2="248" y2="300" stroke="currentColor" stroke-width="1.6" marker-end="url(#pdal-head)"/>
  <text x="214" y="120" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--muted)">all returns</text>
  <text x="214" y="262" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--muted)">ground path</text>
  <!-- top row internal -->
  <line x1="432" y1="76" x2="476" y2="76" stroke="currentColor" stroke-width="1.6" marker-end="url(#pdal-head)"/>
  <!-- bottom row internal -->
  <line x1="432" y1="304" x2="476" y2="304" stroke="currentColor" stroke-width="1.6" marker-end="url(#pdal-head)"/>
  <!-- merges into void fill -->
  <line x1="650" y1="82" x2="688" y2="176" stroke="currentColor" stroke-width="1.6" marker-end="url(#pdal-head)"/>
  <line x1="650" y1="300" x2="688" y2="204" stroke="currentColor" stroke-width="1.6" marker-end="url(#pdal-head)"/>
  <!-- void fill to geotiff -->
  <line x1="840" y1="190" x2="878" y2="190" stroke="currentColor" stroke-width="1.6" marker-end="url(#pdal-head)"/>
</svg>

Each stage has a narrow contract — points in, points out for the filters; points in, a raster out for `writers.gdal`; a raster in, a filled raster out for the void step — so every part can be validated on its own and recombined behind one command-line entry point. The sections below implement them in order.

## Step 1: Define the pipeline JSON

A PDAL pipeline is a JSON object with a single `"pipeline"` key whose value is an array of stages. The array is read top to bottom: a reader, zero or more filters, and one or more writers. Stages are objects keyed by `"type"` (`readers.las`, `filters.smrf`, `writers.gdal`), and PDAL infers the connection order from array position, so you rarely need explicit `"tag"` wiring for a linear flow. Build the JSON as a native Python dictionary rather than a hand-typed string — that way you interpolate filenames and resolution safely and never ship a trailing-comma syntax error to the field. The DSM pipeline below rasterizes every return; keep it deliberately minimal so the interpolation behaviour is easy to reason about.

```python
def build_dsm_pipeline(infile: str, outfile: str, resolution: float = 0.25) -> dict:
    """Return a PDAL pipeline dict that rasterizes ALL returns into a DSM.

    output_type='max' takes the highest point in each cell so rooftops and
    canopy survive; 'idw' would smooth the surface. resolution is the cell
    size in the point cloud's own horizontal units (metres for a UTM cloud).
    """
    return {
        "pipeline": [
            {"type": "readers.las", "filename": infile},
            {
                "type": "writers.gdal",
                "filename": outfile,
                "resolution": resolution,
                "output_type": "max",     # DSM: keep the top surface
                "radius": resolution * 1.5,  # search radius for cell membership
                "gdaldriver": "GTiff",
                "nodata": -9999.0,
            },
        ]
    }
```

The `radius` deserves attention now because it decides how large a NoData hole appears where point coverage thins — a value near `1.5 * resolution` is a safe default that we tune in the parameter deep-dive. If holes still appear, the dedicated [fixing holes and voids in drone-derived DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/) workflow covers both radius tuning and post-hoc fill.

## Step 2: Run the pipeline via pdal.Pipeline in Python

`python-pdal` executes a pipeline by constructing `pdal.Pipeline` from the JSON string and calling `.execute()`, which returns the number of points that passed through and populates `.metadata` with a JSON tree describing every stage's output — bounds, spatial reference, point count. Wrap execution so a malformed stage raises a clear, catchable error instead of aborting the batch, and always serialise your dict with `json.dumps` rather than trusting `str()`. A pipeline that will not even construct is almost always a JSON-shape or stage-name problem; the [fixing PDAL pipeline JSON schema errors](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-pdal-pipeline-json-schema-errors/) page walks through validating it in isolation.

```python
import json
import logging
import pdal

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
logger = logging.getLogger(__name__)


def run_pipeline(spec: dict) -> pdal.Pipeline:
    """Execute a PDAL pipeline dict and return the executed Pipeline object."""
    pipeline = pdal.Pipeline(json.dumps(spec))
    try:
        count = pipeline.execute()  # raises RuntimeError on a bad stage
    except RuntimeError as exc:
        logger.error("PDAL pipeline failed: %s", exc)
        raise
    logger.info("Pipeline processed %d points", count)
    return pipeline


dsm = build_dsm_pipeline("cloud.laz", "dsm.tif", resolution=0.25)
run_pipeline(dsm)
```

`.execute()` streams points through the whole array in one pass, so peak memory is driven by the widest filter, not by the file size on disk. For clouds that exceed RAM, tile the input first — the [streaming LAS tiles to avoid out-of-memory kills](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/streaming-las-tiles-to-avoid-oom-kills/) approach lets `writers.gdal` accumulate into one grid across tiles without ever holding the full cloud.

## Step 3: Classify ground with filters.smrf

The DTM path diverges here. `filters.smrf` implements the Simple Morphological Filter: it estimates a ground surface by progressively opening the point cloud with a growing structuring element and marking points that sit within a slope-and-elevation tolerance of that surface as classification `2`. After SMRF stamps the classes, `filters.range` with `"limits": "Classification[2:2]"` keeps only ground, and the surviving points feed the same `writers.gdal` — this time with `output_type="idw"` so the bare-earth surface is smoothly interpolated rather than spiky. Vegetation that survives the filter is the single most common DTM defect; tuning SMRF against it is covered in [removing vegetation from DTM ground surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/).

```python
def build_dtm_pipeline(infile: str, outfile: str, resolution: float = 0.25) -> dict:
    """Return a PDAL pipeline dict that classifies ground and rasterizes a DTM."""
    return {
        "pipeline": [
            {"type": "readers.las", "filename": infile},
            {
                "type": "filters.smrf",   # Simple Morphological Filter
                "slope": 0.15,            # max terrain slope (rise/run)
                "window": 18.0,           # max structuring-element size, metres
                "threshold": 0.45,        # elevation tolerance, metres
                "scalar": 1.25,           # elevation-scaling factor
            },
            {"type": "filters.range", "limits": "Classification[2:2]"},  # ground only
            {
                "type": "writers.gdal",
                "filename": outfile,
                "resolution": resolution,
                "output_type": "idw",     # DTM: smooth bare-earth interpolation
                "radius": resolution * 2.0,
                "gdaldriver": "GTiff",
                "nodata": -9999.0,
            },
        ]
    }


run_pipeline(build_dtm_pipeline("cloud.laz", "dtm.tif", resolution=0.25))
```

Prefer `filters.smrf` over `filters.pmf` for drone photogrammetry clouds: SMRF handles the sharp breaklines and steep cut slopes typical of construction sites better and needs fewer parameters. Reach for `filters.pmf` only when you must reproduce a legacy LiDAR workflow that specified it.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="smr-t smr-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="smr-t">How the SMRF ground filter separates ground from everything else</title>
  <desc id="smr-d">A terrain cross-section with a building, a hedge and a sloping field. A morphological opening with a given window is applied to the point cloud, producing a smoothed provisional ground surface drawn beneath the points. Points lying above that surface by more than the scalar threshold are classified as non-ground and shown in one colour; points within the threshold are classified ground and shown in another. Two parameters are annotated on the geometry: the window size, which must exceed the widest non-ground object, and the slope allowance, which must exceed the steepest genuine terrain slope or real ground is rejected.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <path d="M60,300 C220,290 340,278 500,264 C620,254 720,250 800,248" fill="none" stroke="var(--border-strong)" stroke-width="2" stroke-dasharray="7 4"/>
  <text x="150" y="326" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text-soft)">provisional ground after opening</text>
  <g fill="var(--accent-green)">
    <circle cx="80" cy="298" r="3.4"/><circle cx="120" cy="296" r="3.4"/><circle cx="160" cy="294" r="3.4"/><circle cx="200" cy="291" r="3.4"/>
    <circle cx="240" cy="288" r="3.4"/><circle cx="280" cy="285" r="3.4"/><circle cx="440" cy="270" r="3.4"/><circle cx="480" cy="266" r="3.4"/>
    <circle cx="640" cy="252" r="3.4"/><circle cx="680" cy="250" r="3.4"/><circle cx="720" cy="249" r="3.4"/><circle cx="760" cy="248" r="3.4"/>
  </g>
  <g fill="var(--accent-red)">
    <circle cx="320" cy="180" r="3.4"/><circle cx="352" cy="180" r="3.4"/><circle cx="384" cy="180" r="3.4"/><circle cx="416" cy="180" r="3.4"/>
    <circle cx="320" cy="212" r="3.4"/><circle cx="416" cy="212" r="3.4"/>
    <circle cx="530" cy="222" r="3.4"/><circle cx="556" cy="214" r="3.4"/><circle cx="582" cy="220" r="3.4"/><circle cx="600" cy="228" r="3.4"/>
  </g>
  <path d="M316,180 H420 V276" fill="none" stroke="var(--border-strong)" stroke-width="1.4"/>
  <path d="M316,180 V276" fill="none" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--accent-gold)" stroke-width="1.8">
    <line x1="316" y1="330" x2="420" y2="330"/>
    <line x1="316" y1="322" x2="316" y2="338"/>
    <line x1="420" y1="322" x2="420" y2="338"/>
  </g>
  <text x="368" y="356" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">window must exceed the widest object</text>
  <g stroke="var(--primary)" stroke-width="1.8">
    <line x1="760" y1="248" x2="760" y2="220"/>
    <line x1="752" y1="220" x2="768" y2="220"/>
  </g>
  <text x="760" y="206" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--primary-700)">scalar threshold</text>
  <text x="430" y="60" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">green = classified ground · red = classified non-ground</text>
  <text x="430" y="84" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A slope allowance below the terrain's true steepest slope rejects real ground and carves a trench into the DTM.</text>
</svg>

*Figure 2 — Both SMRF parameters are measured against the site, not chosen from a table: the window against the widest building, the slope against the steepest natural gradient.*

## Step 4: Rasterize with writers.gdal

`writers.gdal` is where points become pixels, and its three decisive knobs are `resolution`, `radius`, and `output_type`. `resolution` sets the ground sample distance of the output grid in the cloud's horizontal units. `radius` is the distance from a cell centre within which points are gathered to compute that cell's value; too small and cells go NoData, too large and detail smears across the grid. `output_type` selects the per-cell aggregate. For a DSM you want `max` (the true top surface) or `idw` if you prefer a smoother canopy; for a DTM you want `idw` over the sparse ground points. The inverse-distance weight applied by `idw` for a cell with contributing points at distances $d_i$ is

$$w_i = \frac{d_i^{-p}}{\sum_j d_j^{-p}}, \qquad z_{\text{cell}} = \sum_i w_i\, z_i$$

with power $p = 2$ by default, so nearer points dominate. Choosing the cell size is a coverage calculation: for a cloud spanning $X$ metres with $N$ ground points, a resolution finer than roughly $\sqrt{X^2 / N}$ guarantees empty cells and a hole-riddled raster, so match `resolution` to the actual point density rather than to the client's wish list. You can request multiple aggregates at once by passing `output_type` as an array (`["min", "max", "mean", "idw"]`), which writes a multi-band raster — useful when you want to inspect `max` and `idw` side by side before committing to one.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="gres-t gres-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gres-t">Choosing the raster cell size from the actual point density</title>
  <desc id="gres-d">Three grids drawn over the same patch of point cloud. In the first, the cell is much larger than the mean point spacing, so every cell has many points, the surface is smooth and detail has been averaged away. In the second, the cell is close to the mean spacing, so nearly every cell has at least one point and detail is preserved without holes. In the third, the cell is smaller than the mean spacing, so a checkerboard of cells contains no points at all and the output is riddled with NoData that must then be filled. A rule of thumb is given: set the cell size to roughly one and a half times the mean point spacing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="150" y="46" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">cell ≫ spacing</text>
  <path d="M40,62 H260 V240 H40 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--border-strong)" stroke-width="1"><line x1="150" y1="62" x2="150" y2="240"/><line x1="40" y1="151" x2="260" y2="151"/></g>
  <g fill="var(--primary)">
    <circle cx="70" cy="88" r="2.6"/><circle cx="100" cy="104" r="2.6"/><circle cx="128" cy="86" r="2.6"/><circle cx="82" cy="126" r="2.6"/><circle cx="118" cy="132" r="2.6"/>
    <circle cx="180" cy="92" r="2.6"/><circle cx="216" cy="112" r="2.6"/><circle cx="236" cy="88" r="2.6"/><circle cx="196" cy="130" r="2.6"/>
    <circle cx="76" cy="180" r="2.6"/><circle cx="112" cy="200" r="2.6"/><circle cx="132" cy="176" r="2.6"/><circle cx="92" cy="220" r="2.6"/>
    <circle cx="186" cy="184" r="2.6"/><circle cx="222" cy="204" r="2.6"/><circle cx="240" cy="180" r="2.6"/><circle cx="200" cy="222" r="2.6"/>
  </g>
  <text x="150" y="266" text-anchor="middle" font-size="11.5" fill="var(--text)">no holes, no detail</text>
  <text x="430" y="46" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">cell ≈ 1.5 × spacing</text>
  <path d="M320,62 H540 V240 H320 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--border-strong)" stroke-width="1">
    <line x1="375" y1="62" x2="375" y2="240"/><line x1="430" y1="62" x2="430" y2="240"/><line x1="485" y1="62" x2="485" y2="240"/>
    <line x1="320" y1="106" x2="540" y2="106"/><line x1="320" y1="151" x2="540" y2="151"/><line x1="320" y1="196" x2="540" y2="196"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="346" cy="84" r="2.6"/><circle cx="402" cy="90" r="2.6"/><circle cx="456" cy="82" r="2.6"/><circle cx="512" cy="92" r="2.6"/>
    <circle cx="350" cy="128" r="2.6"/><circle cx="404" cy="132" r="2.6"/><circle cx="460" cy="124" r="2.6"/><circle cx="514" cy="134" r="2.6"/>
    <circle cx="344" cy="172" r="2.6"/><circle cx="400" cy="176" r="2.6"/><circle cx="458" cy="170" r="2.6"/><circle cx="510" cy="178" r="2.6"/>
    <circle cx="348" cy="218" r="2.6"/><circle cx="406" cy="220" r="2.6"/><circle cx="462" cy="214" r="2.6"/><circle cx="516" cy="222" r="2.6"/>
  </g>
  <text x="430" y="266" text-anchor="middle" font-size="11.5" fill="var(--text)">detail preserved, cells filled</text>
  <text x="710" y="46" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">cell &lt; spacing</text>
  <path d="M600,62 H820 V240 H600 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--border-strong)" stroke-width="1">
    <line x1="637" y1="62" x2="637" y2="240"/><line x1="674" y1="62" x2="674" y2="240"/><line x1="710" y1="62" x2="710" y2="240"/>
    <line x1="747" y1="62" x2="747" y2="240"/><line x1="784" y1="62" x2="784" y2="240"/>
    <line x1="600" y1="92" x2="820" y2="92"/><line x1="600" y1="122" x2="820" y2="122"/><line x1="600" y1="151" x2="820" y2="151"/>
    <line x1="600" y1="181" x2="820" y2="181"/><line x1="600" y1="211" x2="820" y2="211"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="618" cy="78" r="2.6"/><circle cx="692" cy="80" r="2.6"/><circle cx="766" cy="76" r="2.6"/>
    <circle cx="654" cy="136" r="2.6"/><circle cx="730" cy="138" r="2.6"/><circle cx="800" cy="134" r="2.6"/>
    <circle cx="620" cy="196" r="2.6"/><circle cx="694" cy="198" r="2.6"/><circle cx="768" cy="194" r="2.6"/>
  </g>
  <text x="710" y="266" text-anchor="middle" font-size="11.5" fill="var(--accent-red)">most cells empty → NoData everywhere</text>
  <text x="430" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Compute the mean spacing from the cloud, then set the resolution — do not pick a round number first.</text>
  <text x="430" y="342" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A DEM at a finer resolution than the data supports is not more detailed; it is the same data with holes punched into it.</text>
</svg>

*Figure 3 — Void-filling is usually treated as a repair step. Most of the voids it repairs were created a stage earlier by choosing a cell size the point density could never fill.*

## Step 5: Verify CRS, resolution, and NoData coverage with rasterio

A raster that wrote without error is not necessarily a correct deliverable. Open both outputs with rasterio and assert the things that silently break downstream: that the CRS survived from the cloud, that the pixel size matches the requested resolution, and that NoData does not swallow more of the grid than you can tolerate. The NoData fraction is the single most useful health metric — a DTM that is 60% NoData means SMRF rejected most of the scene as non-ground, and a DSM with large NoData patches signals a `radius` that is too small for the local point density.

```python
import numpy as np
import rasterio

EXPECTED_EPSG = 32633          # UTM 33N — set to your project CRS
EXPECTED_RES = 0.25
MAX_NODATA_FRACTION = 0.05     # fail if >5% of cells are empty


def verify_raster(path: str) -> None:
    with rasterio.open(path) as src:
        assert src.crs is not None, f"{path}: no CRS written"
        assert src.crs.to_epsg() == EXPECTED_EPSG, f"{path}: wrong CRS {src.crs}"
        # Affine.a is x pixel size; b/-e is y pixel size (negative for north-up).
        assert abs(src.res[0] - EXPECTED_RES) < 1e-6, f"{path}: res {src.res}"

        band = src.read(1, masked=True)
        nodata_fraction = band.mask.mean() if np.ma.is_masked(band) else 0.0
        assert nodata_fraction <= MAX_NODATA_FRACTION, (
            f"{path}: {nodata_fraction:.1%} NoData exceeds "
            f"{MAX_NODATA_FRACTION:.0%} budget"
        )
    print(f"{path}: CRS EPSG:{EXPECTED_EPSG}, res {EXPECTED_RES} m, "
          f"NoData {nodata_fraction:.2%}")


verify_raster("dsm.tif")
verify_raster("dtm.tif")
```

The CRS assertion catches the most damaging silent failure — a raster written with no spatial reference because the source LAS carried no WKT and no `override_srs` was supplied — which would make the product unplaceable on any map. The NoData budget catches a too-fine resolution or a too-tight ground filter before the raster reaches a client. When the NoData fraction is close to but over budget because of scattered pinholes rather than large voids, fill the raster and re-verify; the export-side compression and overview settings for the final GeoTIFF are covered in [setting compression and overviews for orthomosaic COGs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/setting-compression-and-overviews-for-orthomosaic-cogs/).

## Parameter deep-dive

Every parameter trades output fidelity against coverage or runtime. Tune them against a reference cloud with known ground truth, never by guesswork.

| Parameter | Type | Default | Valid range | Effect |
| --- | --- | --- | --- | --- |
| `resolution` | float (m) | `0.25` | `0.02`–`5.0` | Cell size. Finer than the point spacing guarantees NoData holes. |
| `radius` | float (m) | `resolution` | `>0` | Cell search radius. Small → pinholes; large → smeared detail. |
| `output_type` | str / list | `idw` | `min`,`max`,`mean`,`idw`,`count`,`stdev` | Per-cell aggregate. `max` for DSM top surface, `idw` for smooth DTM. |
| `nodata` | float | `-9999` | any sentinel | Value written to empty cells; must match your verification sentinel. |
| `window` (smrf) | float (m) | `18.0` | `5`–`50` | Max structuring-element size; larger removes bigger buildings/trees. |
| `slope` (smrf) | float | `0.15` | `0.01`–`1.0` | Max terrain slope (rise/run); raise on steep sites to keep real ground. |
| `threshold` (smrf) | float (m) | `0.5` | `0.1`–`2.0` | Elevation tolerance for ground membership; lower is stricter. |
| `scalar` (smrf) | float | `1.25` | `0.5`–`3.0` | Scales the elevation threshold with slope; raise in rugged terrain. |

## Troubleshooting

**`pdal.Pipeline` raises `RuntimeError: Unable to convert...` or the process aborts with no raster written.**
The pipeline constructed but a stage failed at runtime, most often `writers.gdal` receiving zero points after a too-strict `filters.range`. Check the point count from `.execute()`; if it is `0`, your `Classification[2:2]` filter removed everything because SMRF classified no ground. Loosen the SMRF `threshold` and confirm the reader actually found points.

**The DSM has NoData craters over water, glass roofs, and low-texture asphalt.**
Dense matching produced no points there, so `writers.gdal` had nothing to interpolate. This is expected physics, not a bug. Widen `radius` modestly, then fill the residual holes; the full remedy is in [fixing holes and voids in drone-derived DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/).

**The DTM is still bumpy with tree and shrub artefacts after ground filtering.**
SMRF's `window` is too small to remove the vegetation footprint, or `threshold`/`scalar` are too loose and admit low canopy as ground. Increase `window` toward the largest non-ground object and tighten `threshold`; the parameter-by-parameter tuning is in [removing vegetation from DTM ground surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/).

**The output raster opens but has no CRS, so it will not overlay in QGIS.**
The source LAS carried no spatial reference and none was supplied. Add `"override_srs": "EPSG:32633"` to `readers.las`, or set `"a_srs"` on `writers.gdal`, using the project CRS you validated during coordinate sync.

**`filters.smrf` runs but takes many minutes on a large cloud.**
SMRF cost scales with the maximum `window`; a 50 m window on a dense urban cloud is expensive. Tile the cloud, classify per tile, then rasterize into a shared grid, and cap `window` at the smallest value that still removes your largest building.

**Every cell in the DTM equals the NoData sentinel.**
`filters.range` kept classification `2`, but SMRF never wrote class `2` because it ran after a filter that had already dropped the needed dimensions, or the classes were reset. Ensure `filters.smrf` precedes `filters.range` in the array and that no earlier stage strips the `Classification` dimension.

## Related

- [Fixing Holes and Voids in Drone-Derived DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/)
- [Removing Vegetation from DTM Ground Surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/)
- [Fixing PDAL Pipeline JSON Schema Errors](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-pdal-pipeline-json-schema-errors/)
- [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)

← [DEM/DSM Generation & Raster Export Automation](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Generating DSM and DTM from Point Clouds with PDAL",
  "description": "Build deterministic PDAL pipelines that rasterize a dense LAS/LAZ point cloud into a DSM and a DTM using SMRF ground classification, writers.gdal, void fill, and rasterio verification.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the pipeline JSON",
      "text": "Construct the PDAL pipeline as a native Python dict with a readers.las stage and a writers.gdal stage, interpolating filename and resolution safely rather than hand-typing JSON."
    },
    {
      "@type": "HowToStep",
      "name": "Run the pipeline via pdal.Pipeline",
      "text": "Serialise the dict with json.dumps, construct pdal.Pipeline, call execute(), and catch RuntimeError so a bad stage raises a clear error instead of aborting the batch."
    },
    {
      "@type": "HowToStep",
      "name": "Classify ground with filters.smrf",
      "text": "Run filters.smrf to stamp classification code 2 onto ground points, keep only ground with filters.range Classification[2:2], and feed those points to writers.gdal for the DTM."
    },
    {
      "@type": "HowToStep",
      "name": "Rasterize with writers.gdal",
      "text": "Rasterize with writers.gdal, choosing output_type max or idw and tuning resolution and radius to the local point density so cells are neither empty nor smeared."
    },
    {
      "@type": "HowToStep",
      "name": "Verify CRS, resolution, and NoData coverage with rasterio",
      "text": "Open the output with rasterio and assert the CRS EPSG, the pixel resolution, and that the NoData fraction stays within budget before releasing the raster."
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
      "name": "pdal.Pipeline raises RuntimeError or the process aborts with no raster written. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The pipeline constructed but a stage failed at runtime, most often writers.gdal receiving zero points after a too-strict filters.range. Check the point count from execute(); if it is 0, SMRF classified no ground. Loosen the SMRF threshold and confirm the reader found points."
      }
    },
    {
      "@type": "Question",
      "name": "The DSM has NoData craters over water, glass roofs, and low-texture asphalt.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Dense matching produced no points there, so writers.gdal had nothing to interpolate. This is expected. Widen radius modestly, then fill the residual holes with gdal_fillnodata or rasterio fill.fillnodata."
      }
    },
    {
      "@type": "Question",
      "name": "The DTM is still bumpy with tree and shrub artefacts after ground filtering.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "SMRF's window is too small to remove the vegetation footprint, or threshold and scalar are too loose and admit low canopy as ground. Increase window toward the largest non-ground object and tighten threshold."
      }
    },
    {
      "@type": "Question",
      "name": "The output raster opens but has no CRS so it will not overlay in QGIS.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The source LAS carried no spatial reference and none was supplied. Add override_srs to readers.las or a_srs to writers.gdal using the project CRS validated during coordinate sync."
      }
    },
    {
      "@type": "Question",
      "name": "filters.smrf runs but takes many minutes on a large cloud.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "SMRF cost scales with the maximum window. Tile the cloud, classify per tile, then rasterize into a shared grid, and cap window at the smallest value that still removes your largest building."
      }
    },
    {
      "@type": "Question",
      "name": "Every cell in the DTM equals the NoData sentinel.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "filters.range kept classification 2 but SMRF never wrote class 2, or an earlier stage stripped the Classification dimension. Ensure filters.smrf precedes filters.range and that no earlier stage removes Classification."
      }
    }
  ]
}
</script>
