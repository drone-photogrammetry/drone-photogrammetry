---
title: "Fixing COG Validation Errors in GDAL"
description: "Diagnose and fix GDAL COG validation failures: not tiled, overviews missing, wrong IFD ordering, and block-size mismatch, then re-emit a valid Cloud-Optimized GeoTIFF via the COG driver."
slug: fixing-cog-validation-errors-in-gdal
type: article
breadcrumb: "Fixing COG Validation Errors"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Fixing COG Validation Errors in GDAL

You exported a GeoTIFF you believed was cloud-optimized, ran GDAL's `validate_cloud_optimized_geotiff.py` (or `rio cogeo validate`), and it printed `<file> is NOT a valid cloud optimized GeoTIFF` followed by a list of concrete faults: *The file is not tiled*, *The file does not have overviews*, *The offset of the main IFD should be after the offset of the overview IFDs*, or *Overview block size mismatch*. The raster still opens in QGIS and draws correctly, which is exactly why this is confusing — the file is a valid GeoTIFF, it is just not laid out the way a range-request client needs. This page maps each error string to the byte-level cause and gives the minimal re-emit that fixes it deterministically.

## Why GDAL rejects a GeoTIFF as "not a valid COG"

A COG is a GeoTIFF with three extra structural guarantees, and the validator checks each one independently. First, the pixels must be stored in **internal tiles** (square blocks), not the horizontal **strips** a default GeoTIFF uses — strips force a client to read a full image-width band to sample any tile. Second, the file must embed **decimated overviews**, a downsampled pyramid, so a zoomed-out request does not read full-resolution pixels. Third — the subtle one — the **IFD ordering** must place the overview image file directories and their tile offsets *ahead* of the main full-resolution image in the byte stream, so the very first HTTP range request lands on the header and pyramid index. A file can satisfy two of these and fail the third; the validator reports exactly which.

The reason a normal write fails ordering is mechanical: GDAL's classic `GTiff` driver writes the main image first and appends overviews afterward (or builds them in a sidecar `.ovr`), so the offsets come out backwards for streaming even when tiling and overviews are both present. The dedicated `COG` driver exists precisely to reorganize the whole file on close so the offsets are correct. Getting this right is the export stage of the [DEM/DSM raster export pipeline](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/), and the full authoring path is covered in [exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/).

<svg viewBox="0 0 760 300" role="img" aria-labelledby="cogfix-title cogfix-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:720px;margin:0 auto;font-family:inherit">
  <title id="cogfix-title">Invalid versus valid COG byte layout</title>
  <desc id="cogfix-desc">Two horizontal byte-layout strips compared. The top strip, labelled invalid, shows a header followed immediately by full-resolution image tiles and then overviews appended at the end, so a client must seek to the end for the pyramid. The bottom strip, labelled valid COG, shows a header, then the overview image file directories and overview tiles, then the full-resolution image tiles, so the first range request reaches the pyramid index. An arrow labelled re-emit via COG driver connects the invalid strip to the valid strip.</desc>
  <defs>
    <marker id="cogfix-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
  </defs>
  <text x="380" y="30" text-anchor="middle" font-size="13" font-weight="700" fill="var(--muted)">Invalid: overviews appended at end</text>
  <rect x="40" y="44" width="90" height="52" rx="6" fill="var(--primary-050)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="85" y="75" text-anchor="middle" font-size="12" fill="currentColor">header</text>
  <rect x="146" y="44" width="380" height="52" rx="6" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="336" y="75" text-anchor="middle" font-size="12" fill="currentColor">full-resolution image tiles</text>
  <rect x="542" y="44" width="180" height="52" rx="6" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="632" y="69" text-anchor="middle" font-size="12" fill="currentColor">overviews</text>
  <text x="632" y="86" text-anchor="middle" font-size="10.5" fill="currentColor">(seek to end)</text>
  <line x1="380" y1="120" x2="380" y2="176" stroke="var(--accent-green)" stroke-width="2" marker-end="url(#cogfix-head)"/>
  <text x="398" y="152" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">re-emit via COG driver</text>
  <text x="380" y="204" text-anchor="middle" font-size="13" font-weight="700" fill="var(--muted)">Valid COG: pyramid index first</text>
  <rect x="40" y="218" width="90" height="52" rx="6" fill="var(--primary-050)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="85" y="249" text-anchor="middle" font-size="12" fill="currentColor">header</text>
  <rect x="146" y="218" width="200" height="52" rx="6" fill="var(--surface-2)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="246" y="243" text-anchor="middle" font-size="12" fill="currentColor">overview IFDs</text>
  <text x="246" y="260" text-anchor="middle" font-size="10.5" fill="currentColor">+ overview tiles</text>
  <rect x="362" y="218" width="360" height="52" rx="6" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="542" y="249" text-anchor="middle" font-size="12" fill="currentColor">full-resolution image tiles</text>
</svg>

## Minimal reproducible solution

Almost every validation error is fixed by the same move: re-emit the raster through GDAL's `COG` driver, which enforces tiling, builds overviews, and fixes IFD ordering in one pass. The routine below runs the validator, and on failure re-emits with the correct options and re-validates. It is intentionally small so the fix is auditable.

```python
from rio_cogeo.cogeo import cog_translate, cog_validate
from rio_cogeo.profiles import cog_profiles

def repair_cog(src_path: str, dst_path: str, *, is_float: bool = False) -> None:
    """Validate a raster and, if it fails, re-emit a correct COG."""
    valid, errors, warnings = cog_validate(src_path)   # structural check
    if valid:
        print(f"already a valid COG: warnings={warnings}")
        return

    print(f"invalid COG, re-emitting. errors={errors}")
    # 'deflate' base profile: tiled 512, DEFLATE, correct IFD ordering.
    profile = cog_profiles.get("deflate")
    profile.update(blockxsize=512, blockysize=512)
    # predictor 3 for float DEMs, 2 for integer rasters — this is a creation option.
    creation = {"predictor": 3 if is_float else 2}

    cog_translate(
        src_path,
        dst_path,
        profile,
        overview_resampling="average",   # 'nearest' for categorical rasters
        **creation,
    )
    ok, errs, warns = cog_validate(dst_path)            # re-validate the output
    assert ok, f"still invalid after re-emit: {errs}"
    print(f"repaired -> {dst_path}, warnings={warns}")
```

`cog_translate` streams the source in windows, so it never loads the whole raster into RAM, and the `cog_profiles.get("deflate")` base already sets `tiled=True` with a 512 block — the two conditions that fix the *not tiled* and *block size* errors. Passing `overview_resampling` is what fixes the *overviews missing* error, and writing through this driver at all is what fixes the *IFD ordering* error. If you would rather drive this from the command line, `gdal_translate -of COG -co COMPRESS=DEFLATE -co PREDICTOR=2 in.tif out.tif` produces the identical layout.

## Edge-case matrix

The exact validator message tells you which guarantee failed. Map it to the cause and the fix.

| Validator error | Root cause | Expected fix |
| --- | --- | --- |
| `The file is not tiled` | Written as strips (no `tiled=True`) | Re-emit via COG driver; base profile sets 512 tiling |
| `The file does not have overviews` | No embedded pyramid, or overviews in a sidecar `.ovr` | Pass `overview_resampling`; COG driver embeds them internally |
| `The main IFD should be after the overview IFDs` | GTiff wrote main image before overviews | Re-emit via COG driver, which reorders IFDs on close |
| `Overview block size mismatch` | Overviews tiled at a different block size than the main image | Re-emit so overviews inherit the main 512 block size |
| `Missing NoData / mask` (warning) | NoData not written or mask not internal | Set `nodata` on export, or add an internal alpha/mask band |
| `The block size is not a power of two` | Non-standard `blockxsize` (e.g. 500) | Set `blockxsize=blockysize=512` |

The block-size *mismatch* case is the sneaky one: a file can be tiled and have overviews and still fail because the overviews were built at 128 while the main image is 512, so a client cannot use one tiling scheme for both. Re-emitting from source resolution through the COG driver forces both to the same block size.

## Verification snippet

After the repair, assert the three structural guarantees independently so a regression tells you *which* one broke, not just that validation failed.

```python
import rasterio
from rio_cogeo.cogeo import cog_validate

def assert_valid_cog(path: str) -> None:
    with rasterio.open(path) as ds:
        assert ds.profile["tiled"] is True, "not tiled"
        assert ds.profile["blockxsize"] == 512, "unexpected block size"
        assert len(ds.overviews(1)) >= 3, f"too few overviews: {ds.overviews(1)}"
    ok, errors, _ = cog_validate(path)
    assert ok, f"structural validation failed: {errors}"
    print("COG verified:", ds.overviews(1))
```

Run this in CI as a hard gate. The `overviews(1)` list also confirms the pyramid depth — an empty list means the *overviews missing* error will recur, and fewer than three levels usually means the source was too small or the factors were truncated.

## When to escalate

The re-emit above fixes structural (layout) faults. Escalate to the parent guide when the problem is not layout:

- **The re-emit succeeds but the file is huge or slow** — that is a compression/overview *tuning* problem, not a validity one. Work through codec, predictor, and pyramid depth in [exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/) and the dedicated [setting compression and overviews for orthomosaic COGs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/setting-compression-and-overviews-for-orthomosaic-cogs/) page.
- **`cog_translate` itself aborts on memory** on a very large mosaic — the layout is fine but the process is exhausting RAM; see [decoding GDAL "cannot allocate memory" on export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/decoding-gdal-cannot-allocate-memory-on-export/).
- **You are choosing between the CLI validator and a scripted check** for a whole export stage — the trade-offs live in [GDAL vs Rasterio for DEM and orthomosaic export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/).

## Related

- [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)
- [Setting Compression and Overviews for Orthomosaic COGs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/setting-compression-and-overviews-for-orthomosaic-cogs/)
- [GDAL vs Rasterio for DEM and Orthomosaic Export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/)

← [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing COG Validation Errors in GDAL",
  "description": "Diagnose GDAL COG validation failures (not tiled, overviews missing, wrong IFD ordering, block-size mismatch) and re-emit a valid Cloud-Optimized GeoTIFF via the COG driver.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Run the validator and read the specific error",
      "text": "Run validate_cloud_optimized_geotiff.py or cog_validate and map the message to the failed guarantee: tiling, overviews, or IFD ordering."
    },
    {
      "@type": "HowToStep",
      "name": "Re-emit through the COG driver",
      "text": "Re-translate the raster with the COG driver using a deflate base profile at 512 block size, predictor 3 for float or 2 for integer, and overview_resampling to embed the pyramid."
    },
    {
      "@type": "HowToStep",
      "name": "Re-validate and assert structure",
      "text": "Re-run cog_validate on the output and assert tiled is true, block size is 512, and overviews(1) returns at least three levels."
    }
  ]
}
</script>
