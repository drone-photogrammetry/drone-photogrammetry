---
title: "DEM/DSM Generation & Raster Export Automation"
description: "Turn dense point clouds into DSM and DTM surfaces with PDAL, export validated Cloud-Optimized GeoTIFFs with rasterio, and derive contours and hillshade with GDAL."
slug: dem-dsm-generation-raster-export-automation
type: overview
breadcrumb: "DEM & Export"
datePublished: 2026-06-11
dateModified: 2026-08-09
---

# DEM/DSM Generation & Raster Export Automation

The final stage of a drone photogrammetry pipeline is where geometry becomes a deliverable: a dense point cloud or reconstructed mesh has to be resampled into survey-grade raster surfaces that a GIS, a hydrologist, or a stockpile-volume report can consume directly. For UAV operators, surveying technicians, and Python GIS developers the hard engineering problem here is not calling one tool once — it is producing a Digital Surface Model (DSM), a Digital Terrain Model (DTM, the bare-earth surface), and their derivatives *deterministically*: same point cloud, same configuration, same bytes out, with an explicit horizontal and vertical coordinate reference system (CRS) baked into every file. A DEM that is internally smooth but sits 30 m too high because someone rasterized ellipsoidal heights against an orthometric expectation is worse than no DEM at all, because it looks correct.

Python is the right automation layer for this because the entire raster toolchain — PDAL, rasterio, GDAL, and NumPy — exposes first-class bindings that let a single orchestrator classify ground points, rasterize surfaces, fill voids, compress and tile Cloud-Optimized GeoTIFFs (COGs), and derive contours and hillshades without shelling out to disconnected GUI applications. Each stage validates its inputs, pins its CRS and NoData contract, and writes an inspectable artifact. The dense point clouds consumed here are produced upstream by the [automated image alignment and feature matching workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/), and the horizontal and vertical datum they carry is established during [ground control point optimization and coordinate sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/); this page assumes both are already correct and focuses on turning classified points into validated raster products.

<svg viewBox="0 0 760 528" role="img" aria-label="DEM and raster export pipeline as a directed acyclic graph: a dense point cloud is ground-and-surface classified, then rasterized into a DSM from first returns and a DTM from ground-only points, both are void-filled, exported as a Cloud-Optimized GeoTIFF with compression and overviews, contour and hillshade derivatives are generated, and everything is validated into deliverables." xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;">
  <title>DEM and raster export pipeline DAG</title>
  <desc>A top-down flowchart. A dense point cloud feeds ground and surface classification. Classification branches into two parallel rasterization nodes: a DSM built from first returns and a DTM built from ground-only points. Both merge into a void-filling node, then a Cloud-Optimized GeoTIFF export node applying compression and overviews, then a contour and hillshade derivative node, and finally a validated-deliverables node.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="528" fill="var(--surface)"/>
  <defs>
    <marker id="dem-arr" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <g font-family="sans-serif" font-size="11" fill="currentColor">
    <rect x="290" y="16" width="180" height="44" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="380" y="36" text-anchor="middle" font-weight="bold">Dense point cloud</text>
    <text x="380" y="52" text-anchor="middle" font-size="10" fill-opacity="0.85">from alignment (LAS/LAZ)</text>
    <rect x="270" y="88" width="220" height="48" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="380" y="108" text-anchor="middle">Ground / surface</text>
    <text x="380" y="124" text-anchor="middle">classification (SMRF/PMF)</text>
    <rect x="120" y="164" width="190" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="215" y="188" text-anchor="middle">DSM rasterize</text>
    <text x="215" y="204" text-anchor="middle" font-size="10" fill-opacity="0.85">first returns / max</text>
    <rect x="450" y="164" width="190" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="545" y="188" text-anchor="middle">DTM rasterize</text>
    <text x="545" y="204" text-anchor="middle" font-size="10" fill-opacity="0.85">ground only / IDW</text>
    <rect x="285" y="248" width="190" height="44" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="380" y="275" text-anchor="middle">Void filling (fillnodata)</text>
    <rect x="285" y="320" width="190" height="48" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="380" y="340" text-anchor="middle">COG export</text>
    <text x="380" y="356" text-anchor="middle" font-size="10" fill-opacity="0.85">compress + overviews</text>
    <rect x="285" y="396" width="190" height="44" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="380" y="423" text-anchor="middle">Contour + hillshade</text>
    <rect x="285" y="468" width="190" height="44" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="380" y="495" text-anchor="middle" font-weight="bold">Validated deliverables</text>
  </g>
  <g stroke="currentColor" stroke-width="1.4" fill="none">
    <line x1="380" y1="60" x2="380" y2="86" marker-end="url(#dem-arr)"/>
    <path d="M380 136 L380 150 L215 150 L215 162" marker-end="url(#dem-arr)"/>
    <path d="M380 136 L380 150 L545 150 L545 162" marker-end="url(#dem-arr)"/>
    <path d="M215 220 L215 234 L380 234 L380 246" marker-end="url(#dem-arr)"/>
    <path d="M545 220 L545 234 L380 234 L380 246" marker-end="url(#dem-arr)"/>
    <line x1="380" y1="292" x2="380" y2="318" marker-end="url(#dem-arr)"/>
    <line x1="380" y1="368" x2="380" y2="394" marker-end="url(#dem-arr)"/>
    <line x1="380" y1="440" x2="380" y2="466" marker-end="url(#dem-arr)"/>
  </g>
</svg>

*Figure 1 — The DSM (first-return surface) and DTM (bare-earth surface) are rasterized from the same classified cloud but with different point selections, then share the void-filling, COG-export, and derivative stages that turn them into validated deliverables.*

The four stages below map to the deep-dive guides in this section: point classification and rasterization with PDAL, COG export with rasterio, contour and hillshade derivation with GDAL, and the validation discipline that catches broken exports before they ship. Read this page for the architecture and the contracts between stages; follow each inline link when you need the full runnable implementation.

## Ground and Surface Classification

Every raster surface a drone survey produces is a *selection* of points followed by an interpolation. A DSM keeps the highest return in each neighbourhood — rooftops, canopy, parked vehicles — because it models the visible surface. A DTM keeps only points classified as bare ground and discards everything that sits on top of it. Getting these two surfaces right therefore begins with classification, not rasterization: if vegetation and building points leak into the ground class, the DTM will show phantom mounds where a hedge used to be, and no amount of downstream smoothing recovers the true terrain.

PDAL's Simple Morphological Filter (`filters.smrf`) and Progressive Morphological Filter (`filters.pmf`) are the workhorses here. SMRF slides a morphological opening across a provisional surface grid, flagging any point that rises more than `threshold` metres above the opened surface as non-ground; the `window`, `slope`, and `scalar` parameters control how aggressively it climbs over real terrain relief without swallowing low vegetation. Because the classification result *is* the contract that the rasterization stage depends on, it must be tuned per scene — steep vineyards, flat quarries, and dense urban blocks each want different windows — and the full parameter treatment lives in [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/).

```python
import json
import pdal

def classify_and_rasterize_dtm(las_path: str, out_tif: str,
                               resolution: float = 0.25,
                               target_crs: str = "EPSG:32633+5703") -> int:
    """Classify ground with SMRF, keep class 2, and rasterize a bare-earth DTM.

    target_crs is a compound code: horizontal (UTM 33N) + vertical (EGM2008),
    so the DTM carries an explicit orthometric datum, not raw ellipsoidal height.
    """
    pipeline = {
        "pipeline": [
            {"type": "readers.las", "filename": las_path},
            {"type": "filters.reprojection", "out_srs": target_crs},
            # SMRF ground classification -> writes Classification == 2 for ground
            {"type": "filters.smrf", "scalar": 1.2, "slope": 0.15,
             "threshold": 0.45, "window": 18.0},
            # Keep only ground returns for the bare-earth surface
            {"type": "filters.range", "limits": "Classification[2:2]"},
            {"type": "writers.gdal", "filename": out_tif,
             "resolution": resolution, "radius": resolution * 1.5,
             "output_type": "idw", "gdaldriver": "GTiff",
             "nodata": -9999, "data_type": "float32"},
        ]
    }
    p = pdal.Pipeline(json.dumps(pipeline))
    n_points = p.execute()   # returns the number of points that passed the pipeline
    return n_points
```

The contract this stage emits is precise: a classified cloud in a known compound CRS where `Classification == 2` marks bare ground and every point carries a `ReturnNumber` the DSM stage can filter on. Validate that contract at the boundary — assert that the ground class is non-empty and that the reprojected envelope falls inside the project's expected bounds — because a malformed `filters.smrf` result becomes a wrong DTM two stages later, far from its cause. If the pipeline JSON itself is rejected, the schema-level fixes are catalogued in [fixing PDAL pipeline JSON schema errors](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-pdal-pipeline-json-schema-errors/), and residual vegetation that survives classification is addressed in [removing vegetation from DTM ground surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/).

## DSM/DTM Rasterization and Void Filling

Once points are classified, rasterization maps them onto a regular grid. PDAL's `writers.gdal` bins points into cells and computes one or more statistics per cell — `min`, `max`, `mean`, `idw`, or `count`. A DSM typically uses `max` (or first-return filtering plus `max`) so tall features are preserved; a DTM uses `idw` (inverse-distance weighting) or `mean` over ground points to produce a smooth continuous surface. The two parameters that govern quality are `resolution` (the cell size in CRS units) and `radius` (how far `writers.gdal` searches for points to populate a cell). Set `resolution` finer than your point spacing and cells will be starved of data; set `radius` too large and you smear detail across gaps. A defensible starting point ties the cell size to point density $\rho$ (points per m²):

$$\text{resolution} \gtrsim \frac{1}{\sqrt{\rho}}, \qquad \text{radius} \approx 1.5 \times \text{resolution}$$

Even a well-tuned grid leaves NoData cells wherever occlusion, water absorption, or sparse returns starved the interpolator. These voids must be filled deterministically before export, because most consumers (volume calculations, contouring, flood models) cannot tolerate holes. `rasterio.fill.fillnodata` runs an inverse-distance interpolation across the NoData mask with a bounded search distance, which keeps the fill local and reproducible rather than hallucinating terrain across a wide river. The void-filling parameters — and when to prefer a coarser fallback grid over aggressive filling — are covered in [fixing holes and voids in drone-derived DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/).

```python
import numpy as np
import rasterio
from rasterio.fill import fillnodata

def fill_dem_voids(src_path: str, dst_path: str,
                   max_search: int = 100, smoothing: int = 0) -> float:
    """Fill NoData voids with bounded inverse-distance interpolation.

    Returns the void fraction BEFORE filling so the caller can gate on it:
    a surface that was 40% holes should be re-gridded, not patched.
    """
    with rasterio.open(src_path) as src:
        band = src.read(1)
        profile = src.profile.copy()
        nodata = src.nodata if src.nodata is not None else -9999.0

    valid_mask = (band != nodata).astype("uint8")   # 1 = keep, 0 = interpolate
    void_fraction = 1.0 - valid_mask.mean()

    filled = fillnodata(band, mask=valid_mask,
                        max_search_distance=max_search,
                        smoothing_iterations=smoothing)

    profile.update(dtype="float32", nodata=nodata)
    with rasterio.open(dst_path, "w", **profile) as dst:
        dst.write(filled.astype("float32"), 1)
    return void_fraction
```

Returning the pre-fill void fraction is deliberate: it turns a silent quality problem into a value the orchestrator can threshold on. A 3% void fraction is routine; a 40% void fraction means the grid resolution is finer than the data supports, and patching it produces a smooth-looking lie. Gate on the fraction, do not just fill and forget.

<svg viewBox="40 96 790 284" role="img" aria-labelledby="dsm-t dsm-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dsm-t">DSM and DTM through the same terrain cross-section</title>
  <desc id="dsm-d">A terrain cross-section carrying a building, a stand of trees and an open field. The digital surface model follows the top of everything: it rides over the roof and over the canopy. The digital terrain model follows the bare ground, passing beneath both. Between the two surfaces the vertical gap is labelled as canopy height over the trees and building height over the roof. Over the open field the two surfaces coincide, which is the region where a ground-classification error is invisible. A note states that the difference of the two rasters is the normalised height model.</desc>
  <rect class="svg-canvas" x="40" y="96" width="790" height="284" fill="var(--surface)"/>
  <path d="M60,300 C160,296 220,290 300,288 C380,286 470,292 560,288 C650,284 740,292 800,290 L800,340 L60,340 Z" fill="var(--surface-2)" stroke="none"/>
  <path d="M60,300 C160,296 220,290 300,288 C380,286 470,292 560,288 C650,284 740,292 800,290" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <path d="M300,288 V190 H420 V288" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g fill="var(--accent-green)" opacity="0.35">
    <ellipse cx="540" cy="220" rx="34" ry="30"/>
    <ellipse cx="600" cy="208" rx="38" ry="34"/>
    <ellipse cx="660" cy="226" rx="32" ry="28"/>
  </g>
  <g stroke="var(--border-strong)" stroke-width="2">
    <line x1="540" y1="240" x2="540" y2="288"/>
    <line x1="600" y1="234" x2="600" y2="288"/>
    <line x1="660" y1="248" x2="660" y2="290"/>
  </g>
  <path d="M60,300 C160,296 220,290 300,288 L300,190 L420,190 L420,288 C470,290 500,262 540,190 C570,166 630,166 660,198 C700,240 750,290 800,290" fill="none" stroke="var(--primary)" stroke-width="2.8" stroke-dasharray="8 4"/>
  <text x="140" y="278" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">DTM — bare ground</text>
  <text x="180" y="178" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">DSM — first return, tops of everything</text>
  <g stroke="var(--accent-gold)" stroke-width="1.8">
    <line x1="360" y1="190" x2="360" y2="288"/>
    <line x1="352" y1="190" x2="368" y2="190"/>
    <line x1="352" y1="288" x2="368" y2="288"/>
    <line x1="600" y1="176" x2="600" y2="288"/>
    <line x1="592" y1="176" x2="608" y2="176"/>
    <line x1="592" y1="288" x2="608" y2="288"/>
  </g>
  <text x="348" y="244" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">building height</text>
  <text x="614" y="130" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">canopy height</text>
  <text x="740" y="320" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">open field: the two coincide</text>
  <text x="430" y="360" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">DSM − DTM is the normalised height model, and every stage below produces one or the other, never both by accident.</text>
</svg>

*Figure 3 — The two surfaces this section produces, seen side-on. Over open ground they are the same raster, which is precisely why a ground-classification fault can pass unnoticed on a flat site and ruin a wooded one.*

## Cloud-Optimized GeoTIFF Export

A raster that will live in object storage and be read by web maps and remote clients should be a Cloud-Optimized GeoTIFF: internally tiled, with pre-computed overview pyramids and a header laid out so an HTTP range request can fetch one tile without downloading the whole file. Producing a *valid* COG deterministically is where most export pipelines quietly fail — a file can be a perfectly good GeoTIFF and still fail COG validation because its overviews are missing or its blocks are striped rather than tiled. rasterio drives GDAL's dedicated `COG` driver, which enforces the layout rules for you, and the choice between rasterio and raw GDAL for this step is weighed in [GDAL vs Rasterio for DEM and orthomosaic export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/).

```python
import rasterio
from rasterio.shutil import copy as rio_copy

def write_cog(src_path: str, cog_path: str,
              blocksize: int = 512,
              compress: str = "DEFLATE",
              predictor: int = 3) -> None:
    """Rewrite a plain GeoTIFF as a validated Cloud-Optimized GeoTIFF.

    predictor=3 is the floating-point predictor, correct for continuous DEMs;
    use predictor=2 (horizontal) for integer orthomosaic bands instead.
    """
    cog_options = {
        "driver": "COG",
        "COMPRESS": compress,          # DEFLATE / ZSTD (lossless) or LZW
        "PREDICTOR": predictor,        # 3 = float predictor for elevation rasters
        "BLOCKSIZE": blocksize,        # internal tile size in pixels
        "OVERVIEWS": "AUTO",           # build overview pyramid automatically
        "OVERVIEW_RESAMPLING": "AVERAGE",
        "BIGTIFF": "IF_SAFER",         # switch to BigTIFF past the 4 GB limit
    }
    with rasterio.open(src_path) as src:
        rio_copy(src, cog_path, **cog_options)
```

The two compression knobs matter for DEMs specifically. `COMPRESS=DEFLATE` (or `ZSTD`) is lossless, which is mandatory for elevation data — never ship a lossy-JPEG DEM. The `PREDICTOR=3` floating-point predictor exploits the fact that neighbouring elevation values differ by small amounts, shrinking file size substantially with no accuracy cost; using the wrong predictor for the data type either bloats the file or corrupts it. The full matrix of compression, predictor, blocksize, and overview-resampling choices for both DEMs and RGB orthomosaics is worked through in [exporting Cloud-Optimized GeoTIFFs with rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/) and, for the orthomosaic-specific tuning, in [setting compression and overviews for orthomosaic COGs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/setting-compression-and-overviews-for-orthomosaic-cogs/).

Export is also where the CRS and vertical-datum discipline established during [ground control point optimization](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) has to be re-asserted. GDAL will happily write a file whose horizontal CRS is UTM but whose vertical datum tag is absent, leaving the consumer to guess whether elevations are ellipsoidal or orthometric. Write a compound CRS (for example `EPSG:32633+5703`) into the output profile so the vertical reference travels with the pixels, not in a README nobody reads.

## Contour and Hillshade Derivation

The DEM is rarely the final human-facing product; contours and hillshades are what land in a plan set or a briefing map. GDAL's `DEMProcessing` computes hillshade, slope, aspect, roughness, and colour relief from a DEM in a single call, and `ContourGenerate` walks the grid to emit vector isolines at a fixed interval. Deriving these from the DEM rather than re-processing the point cloud keeps them perfectly registered to the surface they describe — a contour that does not lie on its own DEM is a data-integrity bug waiting to be noticed on site.

Hillshade is an analytic function of the local surface gradient and a fixed illumination direction. For a solar zenith $z_s$, solar azimuth $a_s$, cell slope $S$, and cell aspect $A$, the shaded value is

$$H = 255\,\bigl(\cos z_s \cos S + \sin z_s \sin S \cos(a_s - A)\bigr),$$

which is why the `azimuth` and `altitude` parameters, not the DEM, decide where shadows fall — a point worth remembering when two hillshades of the same site look inconsistent.

```python
from osgeo import gdal, ogr

gdal.UseExceptions()

def derive_hillshade(dem_path: str, hs_path: str,
                     z_factor: float = 1.0,
                     azimuth: float = 315.0, altitude: float = 45.0) -> None:
    """Standard north-west illuminated hillshade with edge handling."""
    gdal.DEMProcessing(
        hs_path, dem_path, "hillshade",
        options=gdal.DEMProcessingOptions(
            zFactor=z_factor, azimuth=azimuth, altitude=altitude,
            computeEdges=True, format="GTiff",
        ),
    )

def derive_contours(dem_path: str, gpkg_path: str, interval: float = 1.0) -> None:
    """Generate elevation contours at a fixed interval into a GeoPackage."""
    src = gdal.Open(dem_path)
    band = src.GetRasterBand(1)
    drv = gdal.GetDriverByName("GPKG")
    dst = drv.Create(gpkg_path, 0, 0, 0, gdal.GDT_Unknown)
    layer = dst.CreateLayer("contours", srs=None, geom_type=ogr.wkbLineString)
    layer.CreateField(ogr.FieldDefn("elev", ogr.OFTReal))
    # band, interval, base, fixedLevels, useNoData, noDataValue, layer, idField, elevField
    gdal.ContourGenerate(band, interval, 0.0, [], 0, 0.0, layer, -1, 0)
    dst = None   # flush and close the GeoPackage
```

Two choices dominate derivative quality. `z_factor` must be `1.0` when horizontal and vertical units match (both metres); it exists precisely to correct the pathological case of a DEM in geographic degrees with elevation in metres, where an uncorrected hillshade renders as noise. The contour `interval` should match the vertical accuracy of the survey — emitting 0.1 m contours from a DEM whose vertical RMSE is 0.15 m manufactures precision that is not in the data. Tooling trade-offs between GDAL's command-line utilities and the rasterio/NumPy path for these derivatives are compared in [GDAL vs Rasterio for DEM and orthomosaic export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/).

## Choosing the Delivery Grid Before Anything Is Rasterised

Every stage above produces rasters, and every raster needs a grid: an origin, a cell size and a coordinate reference system. Deciding those once, at the top of the pipeline, removes a family of problems that are tedious to fix afterwards.

**Align the grid origin to a round number** in the delivery CRS rather than letting it fall wherever the data's bounding box happens to start. Two surveys of the same site flown a year apart will otherwise land on grids offset by a fraction of a cell, and every change-detection subtraction between them silently resamples one onto the other — introducing an interpolation error into precisely the measurement the comparison exists to make.

**Derive the cell size from the point density**, then round it to a value a human would choose. A DEM at 4.7 cm is no more accurate than one at 5 cm and is considerably harder to talk about; a DEM at 2 cm from data that supports 5 cm is a raster with holes and a false claim of detail.

**Fix the CRS before rasterising, not after.** Reprojecting a finished elevation raster resamples heights, which smooths real terrain features and shifts the exact cell boundaries the grid alignment above was chosen to preserve. Reprojecting the point cloud first costs nothing extra and keeps the raster a single, un-resampled product.

None of these three is expensive to decide and all three are expensive to change once a client has the first delivery. They belong in the project configuration alongside the accuracy class, not in whichever stage first needs a number.

## Stage Parameter Reference

These are the thresholds, driver options, and datum settings that govern behaviour across the four stages. Treat the defaults as starting points to tune per platform and per scene, not universal constants.

| Parameter | Stage | Default | Typical range | Effect |
| --- | --- | --- | --- | --- |
| `smrf.window` | Classification | `18.0` m | 8–33 m | Morphological window; larger removes bigger buildings but risks flattening terrain relief |
| `smrf.slope` | Classification | `0.15` | 0.1–0.3 | Terrain slope tolerance; raise on steep sites so hillsides stay in the ground class |
| `smrf.threshold` | Classification | `0.45` m | 0.3–1.0 m | Height above provisional surface to flag as non-ground |
| `resolution` | Rasterization | `0.25` m | 0.05–1.0 m | Output cell size; go no finer than $1/\sqrt{\rho}$ or cells starve |
| `radius` | Rasterization | `0.375` m | 1–2× resolution | `writers.gdal` search radius; too large smears detail across voids |
| `output_type` | Rasterization | `idw` | max / mean / idw / min | Per-cell statistic; `max` for DSM, `idw`/`mean` for DTM |
| `max_search_distance` | Void fill | `100` px | 20–400 px | Bounded fill reach; keep local so wide gaps stay NoData |
| `COMPRESS` | COG export | `DEFLATE` | DEFLATE / ZSTD / LZW | Lossless codec; never lossy for elevation data |
| `PREDICTOR` | COG export | `3` | 2 or 3 | `3` (float) for DEMs, `2` (horizontal) for integer ortho bands |
| `BLOCKSIZE` | COG export | `512` | 256–1024 | Internal tile size; 512 balances range-request granularity and overhead |
| `OVERVIEW_RESAMPLING` | COG export | `AVERAGE` | average / nearest / bilinear | `average` for continuous DEMs, `nearest` for categorical rasters |
| `nodata` | All | `-9999` | project-defined | Sentinel for empty cells; must be consistent across the whole chain |
| `target_crs` | All / export | `EPSG:32633+5703` | project-specific | Compound horizontal+vertical CRS; never leave the vertical datum implicit |
| `azimuth` / `altitude` | Derivatives | `315` / `45` | 0–360 / 0–90 | Hillshade illumination direction; decides where shadows fall |
| `interval` | Derivatives | `1.0` m | ≥ vertical RMSE | Contour spacing; must not exceed the survey's vertical accuracy |

## Failure Modes and Diagnostics

Raster-export failures are usually deterministic and detectable in Python well before a human notices a warped surface or a black tile. The patterns below recur across drone DEM jobs; each has a programmatic symptom and a concrete remediation, and the full runbook is [troubleshooting DEM and raster export failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/).

<svg viewBox="0 0 760 320" role="img" aria-label="Triage tree from a failed or wrong raster export to its root cause. Excessive NoData points to a resolution finer than point density; a large vertical offset points to an ellipsoidal versus orthometric datum mismatch; a failed COG validation points to missing overviews or striped blocks; and terrain spikes in the DTM point to vegetation left in the ground class. Each branch is labelled with its programmatically detectable symptom." xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;">
  <title>Raster-export failure-mode triage tree</title>
  <desc>A decision tree. The root, a failed or wrong raster export, branches into four detectable symptoms, each leading to a root cause. Branch one: void fraction above threshold leads to resolution finer than point density. Branch two: mean elevation offset near the geoid separation leads to ellipsoidal versus orthometric datum mismatch. Branch three: cog_validate returns false leads to missing overviews or non-tiled blocks. Branch four: high local slope variance in bare earth leads to vegetation left in the ground class.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="320" fill="var(--surface)"/>
  <defs>
    <marker id="dem-tarr" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <rect x="290" y="12" width="180" height="44" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
  <text x="380" y="32" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor" font-weight="bold">Raster export failed /</text>
  <text x="380" y="48" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor" font-weight="bold">wrong</text>
  <g stroke="currentColor" stroke-width="1.3" fill="none">
    <path d="M380 56 L380 80 L95 80 L95 110"  marker-end="url(#dem-tarr)"/>
    <path d="M380 56 L380 80 L285 80 L285 110" marker-end="url(#dem-tarr)"/>
    <path d="M380 56 L380 80 L475 80 L475 110" marker-end="url(#dem-tarr)"/>
    <path d="M380 56 L380 80 L665 80 L665 110" marker-end="url(#dem-tarr)"/>
  </g>
  <g font-family="sans-serif" font-size="10" fill="currentColor">
    <rect x="10"  y="112" width="170" height="58" rx="5" fill="none" stroke="currentColor" stroke-width="1.3"/>
    <text x="95"  y="132" text-anchor="middle" font-weight="bold">Excessive NoData</text>
    <text x="95"  y="150" text-anchor="middle" font-family="monospace" font-size="9">void_frac &gt; limit</text>
    <rect x="200" y="112" width="170" height="58" rx="5" fill="none" stroke="currentColor" stroke-width="1.3"/>
    <text x="285" y="132" text-anchor="middle" font-weight="bold">Vertical offset</text>
    <text x="285" y="150" text-anchor="middle" font-family="monospace" font-size="9">mean off ~geoid sep</text>
    <rect x="390" y="112" width="170" height="58" rx="5" fill="none" stroke="currentColor" stroke-width="1.3"/>
    <text x="475" y="132" text-anchor="middle" font-weight="bold">COG invalid</text>
    <text x="475" y="150" text-anchor="middle" font-family="monospace" font-size="9">cog_validate = False</text>
    <rect x="580" y="112" width="170" height="58" rx="5" fill="none" stroke="currentColor" stroke-width="1.3"/>
    <text x="665" y="132" text-anchor="middle" font-weight="bold">DTM spikes</text>
    <text x="665" y="150" text-anchor="middle" font-family="monospace" font-size="9">slope var high</text>
  </g>
  <g stroke="currentColor" stroke-width="1.3" fill="none">
    <line x1="95"  y1="170" x2="95"  y2="222" marker-end="url(#dem-tarr)"/>
    <line x1="285" y1="170" x2="285" y2="222" marker-end="url(#dem-tarr)"/>
    <line x1="475" y1="170" x2="475" y2="222" marker-end="url(#dem-tarr)"/>
    <line x1="665" y1="170" x2="665" y2="222" marker-end="url(#dem-tarr)"/>
  </g>
  <g font-family="sans-serif" font-size="10" fill="currentColor">
    <rect x="10"  y="224" width="170" height="72" rx="5" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.3"/>
    <text x="95"  y="250" text-anchor="middle">Resolution finer</text>
    <text x="95"  y="265" text-anchor="middle">than point density</text>
    <rect x="200" y="224" width="170" height="72" rx="5" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.3"/>
    <text x="285" y="250" text-anchor="middle">Ellipsoidal vs</text>
    <text x="285" y="265" text-anchor="middle">orthometric datum</text>
    <rect x="390" y="224" width="170" height="72" rx="5" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.3"/>
    <text x="475" y="250" text-anchor="middle">Missing overviews /</text>
    <text x="475" y="265" text-anchor="middle">non-tiled blocks</text>
    <rect x="580" y="224" width="170" height="72" rx="5" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.3"/>
    <text x="665" y="250" text-anchor="middle">Vegetation left</text>
    <text x="665" y="265" text-anchor="middle">in ground class</text>
  </g>
</svg>

- **Excessive NoData voids.** Symptom: the exported DEM is riddled with holes and `void_fraction` exceeds your gate. Cause: the grid `resolution` is finer than the point spacing, so cells receive no returns. Detect it by measuring the void fraction directly and re-grid at a coarser cell size rather than mass-filling.

```python
import numpy as np
import rasterio

def void_fraction(path: str, fallback_nodata: float = -9999.0) -> float:
    """Fraction of NoData cells in a single-band raster."""
    with rasterio.open(path) as src:
        arr = src.read(1)
        nd = src.nodata if src.nodata is not None else fallback_nodata
    return float(np.count_nonzero(arr == nd)) / arr.size
```

- **Silent vertical-datum offset.** Symptom: the DEM is internally smooth but its mean elevation is off by an amount close to the local geoid separation (tens of metres in many regions). Cause: ellipsoidal heights were rasterized where the deliverable expected orthometric (geoid-referenced) height. Guard by asserting the mean elevation falls inside the site's known orthometric range and by writing a compound CRS on export.

```python
def assert_orthometric(mean_elev: float, expected: tuple[float, float]) -> None:
    """Fail fast if the DEM mean elevation is outside the site's orthometric range."""
    lo, hi = expected
    if not (lo <= mean_elev <= hi):
        raise ValueError(
            f"Mean elevation {mean_elev:.1f} m outside expected {expected} m; "
            "check for an ellipsoidal vs geoid (vertical datum) mismatch."
        )
```

- **Invalid COG.** Symptom: `rio_cogeo.cog_validate` returns `False` or a downstream tile server cannot range-read the file. Cause: overviews were never built, or the file is striped rather than internally tiled. Remediate by re-exporting through the `COG` driver and validating in CI. The specific validator messages are decoded in [fixing COG validation errors in GDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/fixing-cog-validation-errors-in-gdal/).

```python
from rio_cogeo.cog_validate import cog_validate

is_valid, errors, warnings = cog_validate(cog_path)
if not is_valid:
    raise RuntimeError(f"COG validation failed: {errors}")
```

- **Terrain spikes in the DTM.** Symptom: a supposedly bare-earth surface shows high local slope variance where vegetation stood. Cause: `filters.smrf` left canopy or building points in the ground class. Remediate by tightening `smrf.threshold`/`smrf.window` or adding a height-above-ground filter, as detailed in [removing vegetation from DTM ground surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/).

- **`Cannot allocate memory` on export.** Symptom: GDAL or rasterio aborts while writing a large raster or building overviews. Cause: a whole-array read on a survey-scale DEM, or `BIGTIFF` not enabled past 4 GB. Remediate with windowed reads and `BIGTIFF="IF_SAFER"`, per [decoding GDAL "Cannot Allocate Memory" on export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/decoding-gdal-cannot-allocate-memory-on-export/).

- **Empty or black tiles.** Symptom: the orthomosaic or DEM COG opens but shows all-NoData or all-black tiles at some zoom levels. Cause: a NoData sentinel mismatch between rasterization and export, or overviews resampled with the wrong method. Diagnose per [diagnosing empty or black orthomosaic tiles](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/diagnosing-empty-or-black-orthomosaic-tiles/).

## Integration Checklist

Wire the stages together for a production run by confirming each contract below. These render as interactive toggles.

- [ ] Reproject the input cloud to an explicit compound CRS (horizontal + vertical) before classification, never after export
- [ ] Run `filters.smrf`/`filters.pmf` and assert the ground class (`Classification == 2`) is non-empty
- [ ] Rasterize the DSM from first returns / `max` and the DTM from ground-only points with `idw`/`mean`
- [ ] Set `resolution` no finer than $1/\sqrt{\rho}$ and `radius` to roughly 1.5× resolution
- [ ] Measure the pre-fill void fraction and gate on it; re-grid coarser instead of patching voids above the limit
- [ ] Fill remaining voids with a bounded `max_search_distance` so wide gaps stay NoData
- [ ] Export through the `COG` driver with a lossless codec (`DEFLATE`/`ZSTD`) and `PREDICTOR=3` for elevation
- [ ] Build overview pyramids with `AVERAGE` resampling for continuous DEMs
- [ ] Write the compound CRS and a consistent `nodata` sentinel into every output profile
- [ ] Validate every COG with `cog_validate` in CI and fail the build on errors
- [ ] Derive contours and hillshades from the final DEM, matching contour `interval` to the vertical RMSE
- [ ] Assert the DEM mean elevation against the site's orthometric range and log the CRS, resolution, and point count with each run

By enforcing these contracts, UAV operators and GIS developers can scale DEM and raster export from a single quarry survey to a fleet of recurring monitoring flights without shipping surfaces that are smooth, tiled, and quietly wrong.

## Related

- [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)
- [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)
- [GDAL vs Rasterio for DEM and Orthomosaic Export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/)
- [Troubleshooting DEM and Raster Export Failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/)
- [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)

← [Drone Photogrammetry Pipelines](https://www.dronephotogrammetry.org/)
