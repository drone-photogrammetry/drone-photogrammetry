---
title: "Setting Compression and Overviews for Orthomosaic COGs"
description: "Choose compression (DEFLATE vs ZSTD vs JPEG), predictor 2/3, and overview levels and resampling for orthomosaic and DEM COGs to balance file size against web read performance."
slug: setting-compression-and-overviews-for-orthomosaic-cogs
type: article
breadcrumb: "Compression & Overviews for COGs"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Setting Compression and Overviews for Orthomosaic COGs

You have a structurally valid Cloud-Optimized GeoTIFF, but it is either far larger than it should be or it stutters when a web viewer pans and zooms. Both symptoms come down to two tuning decisions that COG validation does not check: which **compression codec and predictor** you applied, and how deep and with what **resampling** you built the overview pyramid. Pick DEFLATE with the wrong predictor and a float DEM stays twice its necessary size; pick `nearest` resampling on a photographic orthomosaic and zoomed-out tiles look blocky; stop the pyramid two levels short and a whole-survey view drags full-resolution pixels across the wire. This page is the decision guide: how to match codec, predictor, and pyramid to the specific raster in front of you.

## Why compression and overview choices depend on the raster type

The right answer is different for an 8-bit RGB orthomosaic and a float32 elevation surface, and getting it wrong is silent — the file is valid either way. Two mechanics drive every choice.

**Compression and predictors exploit local similarity.** Lossless codecs (`DEFLATE`, `ZSTD`, `LZW`) shrink data by finding repeated byte patterns. A *predictor* pre-transforms the pixels to create those patterns: predictor `2` stores each pixel as its horizontal difference from the previous one, which turns a smoothly varying integer band into long runs of small numbers. Predictor `3` does the same but is built for IEEE floating-point layout — applying predictor `2` to `float32` elevation does almost nothing because it differences the raw byte representation, not the values. So an RGB ortho wants predictor `2` and a float DEM wants predictor `3`. For a purely visual RGB ortho you can also drop losslessness entirely and use `JPEG`, which discards high-frequency detail the eye barely notices and shrinks files several-fold — but JPEG on a DEM would corrupt the elevations you are trying to measure.

**Overviews trade file size for zoom-out speed.** Each pyramid level is a downsampled copy, adding roughly a third to file size for the full set, in exchange for letting a client read a coarse tile instead of decoding full-resolution pixels when zoomed out. The resampling method must suit the data: `average` (or `bilinear`) blends neighbouring pixels, which is correct for continuous data — a photographic ortho or a DEM — while `nearest` and `mode` preserve exact original values, which is what a categorical raster (a classification, a palettized mask) needs so downsampling does not invent classes that never existed.

This tuning sits on top of the structural export covered in [exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/), which is the export stage of the wider [DEM/DSM raster export pipeline](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/).

<svg viewBox="0 0 760 268" role="img" aria-labelledby="cogtune-title cogtune-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:720px;margin:0 auto;font-family:inherit">
  <title id="cogtune-title">Choosing codec, predictor, and resampling by raster type</title>
  <desc id="cogtune-desc">A decision diagram branching from a single raster-type question into three outcomes. The top box asks what the raster type is. A branch to RGB 8-bit orthomosaic leads to a box recommending JPEG quality 85 for visual or DEFLATE predictor 2 for lossless, with average resampling. A branch to float32 DEM leads to a box recommending ZSTD or DEFLATE with predictor 3 and average resampling. A branch to palettized or categorical leads to a box recommending DEFLATE predictor 2 with nearest or mode resampling.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="268" fill="var(--surface)"/>
  <defs>
    <marker id="cogtune-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="280" y="20" width="200" height="56" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="380" y="44" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">Raster type?</text>
  <text x="380" y="63" text-anchor="middle" font-size="11" fill="currentColor">dtype + band count</text>
  <!-- three branches -->
  <line x1="330" y1="76" x2="140" y2="150" stroke="currentColor" stroke-width="1.6" marker-end="url(#cogtune-head)"/>
  <line x1="380" y1="76" x2="380" y2="150" stroke="currentColor" stroke-width="1.6" marker-end="url(#cogtune-head)"/>
  <line x1="430" y1="76" x2="620" y2="150" stroke="currentColor" stroke-width="1.6" marker-end="url(#cogtune-head)"/>
  <rect x="24" y="156" width="216" height="88" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="132" y="180" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">RGB 8-bit ortho</text>
  <text x="132" y="201" text-anchor="middle" font-size="11" fill="currentColor">JPEG q85 (visual)</text>
  <text x="132" y="218" text-anchor="middle" font-size="11" fill="currentColor">or DEFLATE predictor 2</text>
  <text x="132" y="235" text-anchor="middle" font-size="11" fill="currentColor">average resampling</text>
  <rect x="272" y="156" width="216" height="88" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="380" y="180" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">float32 DEM</text>
  <text x="380" y="201" text-anchor="middle" font-size="11" fill="currentColor">ZSTD / DEFLATE</text>
  <text x="380" y="218" text-anchor="middle" font-size="11" fill="currentColor">predictor 3</text>
  <text x="380" y="235" text-anchor="middle" font-size="11" fill="currentColor">average resampling</text>
  <rect x="520" y="156" width="216" height="88" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="628" y="180" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">palettized / class</text>
  <text x="628" y="201" text-anchor="middle" font-size="11" fill="currentColor">DEFLATE predictor 2</text>
  <text x="628" y="218" text-anchor="middle" font-size="11" fill="currentColor">nearest / mode</text>
  <text x="628" y="235" text-anchor="middle" font-size="11" fill="currentColor">preserve exact values</text>
</svg>

<svg viewBox="0 0 860 380" role="img" aria-labelledby="pred-t pred-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pred-t">What the compression predictor does to a smooth elevation profile</title>
  <desc id="pred-d">A row of elevation samples shown twice. Above, the raw values along a gentle slope: large numbers that differ from each other only slightly, which a general-purpose compressor cannot exploit because each value is distinct. Below, the same row after the horizontal differencing predictor: the values become a run of small, repeated deltas, which compresses far better. A note explains that predictor 2 differences integers and predictor 3 differences floating-point values, and that using predictor 2 on float data produces a file that is larger than no predictor at all.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="430" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">raw elevation samples along one row</text>
  <g font-size="12" fill="var(--text)" font-weight="650">
    <text x="90" y="96" text-anchor="middle">412.06</text>
    <text x="190" y="96" text-anchor="middle">412.11</text>
    <text x="290" y="96" text-anchor="middle">412.15</text>
    <text x="390" y="96" text-anchor="middle">412.20</text>
    <text x="490" y="96" text-anchor="middle">412.24</text>
    <text x="590" y="96" text-anchor="middle">412.29</text>
    <text x="690" y="96" text-anchor="middle">412.33</text>
    <text x="790" y="96" text-anchor="middle">412.38</text>
  </g>
  <text x="430" y="128" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">every value distinct — nothing for a byte-level compressor to repeat</text>
  <path d="M120,160 H740" fill="none" stroke="var(--border-strong)" stroke-width="1.4" stroke-dasharray="6 4"/>
  <text x="430" y="188" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">after horizontal differencing (PREDICTOR)</text>
  <g font-size="12" fill="var(--text)" font-weight="650">
    <text x="90" y="228" text-anchor="middle">412.06</text>
    <text x="190" y="228" text-anchor="middle">+0.05</text>
    <text x="290" y="228" text-anchor="middle">+0.04</text>
    <text x="390" y="228" text-anchor="middle">+0.05</text>
    <text x="490" y="228" text-anchor="middle">+0.04</text>
    <text x="590" y="228" text-anchor="middle">+0.05</text>
    <text x="690" y="228" text-anchor="middle">+0.04</text>
    <text x="790" y="228" text-anchor="middle">+0.05</text>
  </g>
  <text x="430" y="258" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">a short alphabet of repeating deltas — typically 30–50% smaller after DEFLATE or ZSTD</text>
  <rect x="120" y="286" width="620" height="72" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="430" y="314" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">PREDICTOR=2 differences integers · PREDICTOR=3 differences floats</text>
  <text x="430" y="338" text-anchor="middle" font-size="11.5" fill="var(--text)">Using 2 on a float32 DEM differences the raw bytes of the mantissa and makes the file larger than no predictor at all.</text>
</svg>

*Figure 2 — The predictor is why a DEM compresses well at all. It is also the one option whose wrong value costs you size rather than correctness, which is what makes it easy to leave misconfigured for years.*

## Minimal reproducible solution

The function below picks codec, predictor, and resampling from the raster's dtype and a `visual` flag, then writes the COG. It encodes the decision tree from the diagram so the choice is explicit and testable, not buried in a config file.

```python
import rasterio
from rio_cogeo.cogeo import cog_translate
from rio_cogeo.profiles import cog_profiles

def tuned_cog(src_path: str, dst_path: str, *, visual: bool = False) -> None:
    """Choose compression/predictor/resampling from the raster type, then write."""
    with rasterio.open(src_path) as src:
        dtype = src.dtypes[0]
        bands = src.count
        colormap = src.colormap(1) if bands == 1 else None

    if dtype.startswith("float"):                     # DEM / DSM
        profile = cog_profiles.get("deflate")
        creation = {"predictor": 3}                   # float predictor
        resampling = "average"                        # continuous surface
    elif colormap is not None:                        # palettized / categorical
        profile = cog_profiles.get("deflate")
        creation = {"predictor": 2}
        resampling = "nearest"                         # do NOT invent classes
    elif visual and dtype == "uint8" and bands >= 3:  # RGB ortho, lossy OK
        profile = cog_profiles.get("jpeg")            # sets photometric=YCbCr
        creation = {"quality": 85}
        resampling = "average"
    else:                                             # RGB ortho, lossless
        profile = cog_profiles.get("deflate")
        creation = {"predictor": 2}                   # integer predictor
        resampling = "average"

    profile.update(blockxsize=512, blockysize=512)
    cog_translate(src_path, dst_path, profile,
                  overview_resampling=resampling, **creation)
    print(f"{dtype} bands={bands} -> {profile['compress']} resampling={resampling}")
```

The single most impactful line is `predictor: 3` on the float branch — it is what stops a DEM COG from being twice its necessary size. The `colormap` check runs before the visual branch so a single-band palettized raster never gets JPEG'd (which would destroy its exact class values). The `jpeg` base profile sets YCbCr photometric interpretation, which is what makes JPEG on RGB compress well.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ovc-t ovc-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ovc-t">How many overview levels a raster actually needs</title>
  <desc id="ovc-d">A pyramid of decimation levels for a twenty-thousand by twenty-thousand pixel orthomosaic. Each level halves both dimensions: level two is ten thousand square, level four is five thousand, and so on down to level sixty-four which is roughly three hundred pixels square and fits in a single tile. A marker shows the stopping rule: build levels until the smallest overview fits within one block, because a further level adds a directory entry and saves nothing. Beside the pyramid, the cumulative size overhead is given as approximately a third of the base image.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g>
    <rect x="60" y="54" width="400" height="40" rx="4" fill="var(--primary)" opacity="0.9"/>
    <text x="260" y="80" text-anchor="middle" font-size="12" font-weight="700" fill="var(--on-accent)">base · 20000 × 20000</text>
    <rect x="60" y="102" width="200" height="36" rx="4" fill="var(--primary)" opacity="0.75"/>
    <text x="160" y="126" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--on-accent)">/2 · 10000</text>
    <rect x="60" y="146" width="100" height="32" rx="4" fill="var(--primary)" opacity="0.62"/>
    <text x="110" y="168" text-anchor="middle" font-size="11" font-weight="700" fill="var(--on-accent)">/4</text>
    <rect x="60" y="186" width="50" height="28" rx="4" fill="var(--primary)" opacity="0.5"/>
    <rect x="60" y="222" width="26" height="24" rx="4" fill="var(--primary)" opacity="0.4"/>
    <rect x="60" y="254" width="14" height="20" rx="3" fill="var(--primary)" opacity="0.32"/>
  </g>
  <g font-size="11.5" fill="var(--text)">
    <text x="124" y="206" text-anchor="start">/8 · 2500 px</text>
    <text x="100" y="240" text-anchor="start">/16 · 1250 px</text>
    <text x="88" y="270" text-anchor="start">/32 · 625 px</text>
    <text x="88" y="298" text-anchor="start" font-weight="700" fill="var(--accent-green)">/64 · 312 px — fits one 512 px tile: stop here</text>
  </g>
  <rect x="520" y="70" width="300" height="180" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="670" y="102" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">the stopping rule</text>
  <text x="670" y="132" text-anchor="middle" font-size="11.5" fill="var(--text)">build levels until the smallest</text>
  <text x="670" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">overview fits inside one block</text>
  <text x="670" y="184" text-anchor="middle" font-size="11.5" fill="var(--text)">one more level costs a directory</text>
  <text x="670" y="204" text-anchor="middle" font-size="11.5" fill="var(--text)">entry and saves no requests</text>
  <text x="670" y="234" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">total overhead ≈ 33% of the base</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Too few levels and a zoomed-out client decodes full-resolution tiles it will throw away; too many and you pay for entries nobody requests.</text>
</svg>

*Figure 3 — Overview depth has a terminating condition, and it is not a matter of taste: stop when the top of the pyramid fits in one tile. The one-third size overhead is the price of the whole feature.*

## Edge-case matrix

The inputs a real orthomosaic pipeline produces, and how each should be tuned.

| Input variant | Symptom if mis-tuned | Expected handling |
| --- | --- | --- |
| `uint8` 3-band RGB ortho, web basemap | JPEG artefacts unacceptable, or DEFLATE too large | `visual=True` → JPEG q85; else DEFLATE predictor 2 |
| `float32` single-band DEM | 2× oversized with predictor 2 | DEFLATE/ZSTD predictor 3, average resampling |
| Palettized `uint8` classification | `nearest` skipped → invented classes at zoom-out | DEFLATE predictor 2, `nearest`/`mode` resampling |
| `uint16` multispectral ortho | JPEG unsupported for 16-bit → write error | DEFLATE/ZSTD predictor 2 (never JPEG) |
| RGBA ortho with alpha | JPEG drops the alpha band | DEFLATE with internal mask, keep alpha |
| Very wide mosaic (>20k px) | pyramid too shallow → slow zoom-out | extend factors until top level ≈ one 512 block |

The `uint16` row is a common trap: JPEG in a COG is limited to 8-bit, so a 16-bit multispectral ortho must use a lossless codec — attempting `compress="JPEG"` on it raises a driver error rather than silently downcasting.

## Verification snippet

Confirm the tuning actually landed: the codec and predictor you asked for are on the file, the pyramid is deep enough, and the output is meaningfully smaller than the source.

```python
import os
import rasterio

def assert_tuning(src_path: str, cog_path: str, min_ratio: float = 1.3) -> None:
    with rasterio.open(cog_path) as ds:
        tags = ds.tags(ns="IMAGE_STRUCTURE")
        print("codec:", tags.get("COMPRESSION"), "predictor:", tags.get("PREDICTOR"))
        levels = ds.overviews(1)
        assert len(levels) >= 4, f"pyramid too shallow: {levels}"
    ratio = os.path.getsize(src_path) / os.path.getsize(cog_path)
    assert ratio >= min_ratio, f"compression ratio {ratio:.2f} below target"
    print(f"tuned: overviews={levels}, size ratio={ratio:.2f}x")
```

The `IMAGE_STRUCTURE` tags report the codec and predictor GDAL actually wrote, which catches the case where an option was silently ignored because the GDAL build did not support it. A compression ratio at or below 1.0 on a float DEM is the signature of a missing predictor `3`.

One measurement is worth taking once per project rather than trusting a table: time a realistic read pattern, not just the file size. A codec that produces a 10% smaller file but decodes 40% slower is a poor trade for a raster served to a web map, where every pan and zoom pays the decode cost, and a good trade for an archive that is written once and read rarely. The right compression setting is a property of how the raster will be used, and that is knowable at export time.

## When to escalate

This page tunes a raster that is already a valid COG. Escalate when the problem is elsewhere:

- **The file fails validation outright** (not tiled, no overviews, wrong ordering) — that is a structural fault, fixed in [fixing COG validation errors in GDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/fixing-cog-validation-errors-in-gdal/), not a tuning one.
- **You need the full export walkthrough** with profiles, BigTIFF, and NoData handling — return to [exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/).
- **The write runs out of memory** on a huge mosaic before tuning even matters — see [decoding GDAL "cannot allocate memory" on export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/decoding-gdal-cannot-allocate-memory-on-export/).

Whatever combination you settle on, record it in the run manifest beside the raster it produced, so a later size or performance comparison is between known configurations rather than between guesses.

## Related

- [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)
- [Fixing COG Validation Errors in GDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/fixing-cog-validation-errors-in-gdal/)
- [GDAL vs Rasterio for DEM and Orthomosaic Export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/)

← [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Setting Compression and Overviews for Orthomosaic COGs",
  "description": "Choose compression codec, predictor, and overview levels/resampling for orthomosaic and DEM Cloud-Optimized GeoTIFFs to balance file size against web read performance.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Classify the raster type",
      "text": "Read dtype, band count, and colormap to classify the raster as RGB 8-bit ortho, float32 DEM, or palettized/categorical."
    },
    {
      "@type": "HowToStep",
      "name": "Pick codec and predictor",
      "text": "Use DEFLATE or ZSTD with predictor 2 for integer rasters and predictor 3 for float DEMs; JPEG q85 only for lossy 8-bit RGB, never for DEMs or 16-bit data."
    },
    {
      "@type": "HowToStep",
      "name": "Pick overview resampling and depth",
      "text": "Use average or bilinear for continuous data and nearest or mode for categorical rasters, extending the pyramid until the top level is about one 512 block wide."
    },
    {
      "@type": "HowToStep",
      "name": "Verify codec, pyramid, and size ratio",
      "text": "Assert the written codec and predictor via IMAGE_STRUCTURE tags, that overviews(1) has enough levels, and that the size ratio versus the source clears the target."
    }
  ]
}
</script>
