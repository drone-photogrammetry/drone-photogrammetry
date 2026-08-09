---
title: "Diagnosing Empty or Black Orthomosaic Tiles"
description: "Fix orthomosaic tiles that render all-black or all-nodata in QGIS and web viewers though the file exists: nodata vs 0-fill, missing alpha/mask, wrong band order, and overviews built from nodata."
slug: diagnosing-empty-or-black-orthomosaic-tiles
type: article
breadcrumb: "Empty or Black Tiles"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Diagnosing Empty or Black Orthomosaic Tiles

Your export finished, the GeoTIFF is on disk at the expected size, `gdalinfo` reports the right dimensions and CRS — and yet the orthomosaic opens as a solid black rectangle in QGIS, or the web tiles render as opaque black squares over the basemap. Nothing errored. The file is not corrupt: you can read pixels from it. This is one of the most confusing failure modes in raster export precisely because every obvious signal says the file is fine. The problem is almost never the pixel data itself; it is how the *fill regions* and *band semantics* are declared. A raster where nodata was never set, where the collar around the ortho is stored as literal `0` that a viewer draws as black, where an alpha band is missing, or where the band order was scrambled will all render black while remaining perfectly valid GeoTIFFs. This page shows how to read the raster's statistics and masks to tell those apart, and how to apply the one correct fix for each.

## Why an orthomosaic renders black despite valid pixels

Rendering is an interpretation of pixel values plus metadata, and a black tile is what you get when that interpretation goes wrong in one of five specific ways:

1. **Nodata was never declared, and the collar is `0`.** Orthomosaics are rarely rectangular — the flight footprint leaves a border of fill around the mapped area. If that fill is stored as `0` and no nodata value is set, a viewer treats `0` as a legitimate black pixel. When the fill dominates the tile (common at the edges of a survey), the whole tile reads black.
2. **The alpha or mask band is missing.** RGB orthos often rely on a fourth alpha band or an internal mask to mark transparency. If the export dropped it, the fill is drawn opaque instead of transparent, so edge tiles that are mostly collar render as solid black.
3. **Band order or count is wrong.** A writer that emits bands in `BGR` order, or writes a single-band raster the viewer expects to be RGB, produces a wrong colour interpretation. A single band with a `Gray` interpretation whose values sit near zero renders black even though the data is present.
4. **Scaling or dtype mismatch.** Float reflectance in `[0, 1]` written into a `Byte` raster truncates to `0`; a 16-bit ortho displayed with a 0–255 stretch shows near-black because the real values live in the thousands.
5. **Overviews built from nodata.** If overviews were generated *before* nodata was declared, the downsampling averaged the `0` fill into the real pixels. Zoomed out, the tile is black; zoomed fully in, it looks fine — the classic "black until I zoom in" signature.

The unifying insight is that a black tile is a *metadata* defect, not a pixel defect, so the diagnosis is done by reading statistics and mask flags rather than by staring at the image. This failure sits inside the broader [troubleshooting DEM and raster export failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/) methodology, and the overview-related variant connects directly to [setting compression and overviews for orthomosaic COGs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/setting-compression-and-overviews-for-orthomosaic-cogs/).

<svg viewBox="0 0 780 380" role="img" aria-labelledby="blk-title blk-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:760px;margin:0 auto;font-family:inherit">
  <title id="blk-title">Diagnosing a black orthomosaic tile by reading masks and statistics</title>
  <desc id="blk-desc">A tile that renders black flows into a rasterio inspection reading masks and band statistics. Three causes branch from it: nodata was never set so zero fill is drawn as data, no alpha or mask band exists so the collar is opaque, and the band order or scaling is wrong. All three converge on a single fix: set nodata or add an alpha band, correct the band order, and rebuild overviews after nodata is declared.</desc>
  <rect class="svg-canvas" x="0" y="0" width="780" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="blk-h" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="blk-hg" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
  </defs>
  <!-- symptom -->
  <rect x="290" y="20" width="200" height="52" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="390" y="42" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">Tile renders black</text>
  <text x="390" y="61" text-anchor="middle" font-size="11" fill="var(--muted)">file exists · no error</text>
  <!-- inspect -->
  <rect x="270" y="104" width="240" height="52" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="390" y="126" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">Read masks + stats</text>
  <text x="390" y="145" text-anchor="middle" font-size="11" fill="var(--primary-700)">read_masks · statistics</text>
  <line x1="390" y1="72" x2="390" y2="104" stroke="currentColor" stroke-width="1.6" marker-end="url(#blk-h)"/>
  <!-- causes -->
  <rect x="24" y="188" width="220" height="64" rx="9" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="134" y="214" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">nodata unset</text>
  <text x="134" y="234" text-anchor="middle" font-size="10.5" fill="var(--muted)">0 fill drawn as data</text>
  <rect x="280" y="188" width="220" height="64" rx="9" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="390" y="214" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">no alpha / mask</text>
  <text x="390" y="234" text-anchor="middle" font-size="10.5" fill="var(--muted)">collar opaque black</text>
  <rect x="536" y="188" width="220" height="64" rx="9" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="646" y="214" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">wrong band / scale</text>
  <text x="646" y="234" text-anchor="middle" font-size="10.5" fill="var(--muted)">order or dtype off</text>
  <line x1="360" y1="156" x2="150" y2="188" stroke="currentColor" stroke-width="1.4" marker-end="url(#blk-h)"/>
  <line x1="390" y1="156" x2="390" y2="188" stroke="currentColor" stroke-width="1.4" marker-end="url(#blk-h)"/>
  <line x1="420" y1="156" x2="630" y2="188" stroke="currentColor" stroke-width="1.4" marker-end="url(#blk-h)"/>
  <!-- fix -->
  <rect x="250" y="300" width="280" height="64" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="390" y="326" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">Set nodata / alpha · fix bands</text>
  <text x="390" y="345" text-anchor="middle" font-size="11" fill="var(--primary-700)">then rebuild overviews</text>
  <line x1="134" y1="252" x2="300" y2="300" stroke="var(--accent-green)" stroke-width="1.5" marker-end="url(#blk-hg)"/>
  <line x1="390" y1="252" x2="390" y2="300" stroke="var(--accent-green)" stroke-width="1.5" marker-end="url(#blk-hg)"/>
  <line x1="646" y1="252" x2="480" y2="300" stroke="var(--accent-green)" stroke-width="1.5" marker-end="url(#blk-hg)"/>
</svg>

<svg viewBox="0 0 860 400" role="img" aria-labelledby="blk2-t blk2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="blk2-t">Four ways an orthomosaic renders black while holding valid pixels</title>
  <desc id="blk2-d">Four independent causes drawn as separate panels. First, NoData is declared as zero while zero is also a legitimate dark pixel value, so real data is treated as transparent. Second, an alpha band exists but is all zeros, so every pixel is fully transparent regardless of colour. Third, the data is sixteen-bit but the viewer stretches assuming eight-bit, pushing everything to the bottom of the range. Fourth, band order is misinterpreted, so a four-band raster is read as RGB plus an unused band or in the wrong sequence. Each panel names the single check that confirms it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="40" y="50" width="380" height="150" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="230" y="80" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">1 · NoData collides with real data</text>
  <text x="230" y="108" text-anchor="middle" font-size="11.5" fill="var(--text)">nodata=0, and 0 is also a valid dark pixel</text>
  <text x="230" y="130" text-anchor="middle" font-size="11.5" fill="var(--text)">shadowed areas become transparent</text>
  <text x="230" y="164" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">check: ds.nodata and the actual value histogram</text>
  <rect x="440" y="50" width="380" height="150" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="630" y="80" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">2 · alpha band is all zeros</text>
  <text x="630" y="108" text-anchor="middle" font-size="11.5" fill="var(--text)">colour bands are perfect</text>
  <text x="630" y="130" text-anchor="middle" font-size="11.5" fill="var(--text)">every pixel is fully transparent</text>
  <text x="630" y="164" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">check: ds.colorinterp and band 4 statistics</text>
  <rect x="40" y="216" width="380" height="150" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="230" y="246" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">3 · 16-bit data, 8-bit assumption</text>
  <text x="230" y="274" text-anchor="middle" font-size="11.5" fill="var(--text)">values 0–4095 stretched as if 0–255</text>
  <text x="230" y="296" text-anchor="middle" font-size="11.5" fill="var(--text)">everything collapses to near-black</text>
  <text x="230" y="330" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">check: ds.dtypes and per-band min/max</text>
  <rect x="440" y="216" width="380" height="150" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="630" y="246" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">4 · band order misread</text>
  <text x="630" y="274" text-anchor="middle" font-size="11.5" fill="var(--text)">a 4-band raster read as RGB + spare</text>
  <text x="630" y="296" text-anchor="middle" font-size="11.5" fill="var(--text)">or bands taken in the wrong sequence</text>
  <text x="630" y="330" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">check: ds.count and ds.colorinterp per band</text>
</svg>

*Figure 2 — Four unrelated causes, one symptom. Each is confirmed or eliminated by one metadata read, which is why the diagnosis should start with `rasterio.open` rather than with a viewer.*

## Minimal reproducible solution

Diagnose first, then fix. The routine below reads each band's statistics and its mask so it can distinguish the five causes without opening a viewer. A band whose valid-data mask is entirely zero means the whole band is masked or fill; a band whose `min == max` means it is constant; and a mask that reports "all valid" on a raster with an obvious collar means no transparency was ever declared. It returns a diagnosis code you branch on.

```python
import numpy as np
import rasterio
from rasterio.enums import MaskFlags


def diagnose_black(path: str) -> str:
    """Classify why a tile renders black by reading masks and statistics."""
    with rasterio.open(path) as ds:
        band1 = ds.read(1)
        mask = ds.read_masks(1)                 # 0 = masked/transparent, 255 = valid

        # Case A: mask is entirely 0 -> everything is transparent/fill.
        if mask.max() == 0:
            return "ALL_MASKED"
        # Case B: no mask exists (all_valid) but the data is nearly all zero.
        no_mask = MaskFlags.all_valid in ds.mask_flag_enums[0]
        near_zero = float(np.count_nonzero(band1)) / band1.size < 0.01
        if no_mask and near_zero and ds.nodata is None:
            return "ZERO_FILL_NO_NODATA"         # collar stored as 0, nodata unset
        # Case C: RGB expected but band count or colorinterp is wrong.
        interps = [ci.name for ci in ds.colorinterp]
        if ds.count >= 3 and interps[:3] != ["red", "green", "blue"]:
            return "WRONG_BAND_ORDER"
        # Case D: 16-bit data displayed as if 8-bit (values far above 255).
        if ds.dtypes[0] in ("uint16", "int16") and band1.max() > 255:
            return "SCALE_MISMATCH"
        return "UNKNOWN"
```

Each returned code maps to exactly one fix. The most common by far is `ZERO_FILL_NO_NODATA`, and the correct remedy is a metadata-only change — declare that `0` means nodata — that never rewrites a pixel:

```python
import rasterio


def declare_nodata(path: str, nodata_value: float = 0.0) -> None:
    """Tell viewers that the fill value is transparent, without touching pixels."""
    with rasterio.open(path, "r+") as ds:      # r+ = in-place metadata update
        ds.nodata = nodata_value               # declares fill; does NOT fill
    print(f"nodata={nodata_value} declared on {path}")
```

If the collar must be transparent in an RGB deliverable rather than merely flagged, add an alpha band instead of a scalar nodata, because a scalar nodata cannot distinguish a genuine black pixel in the imagery from fill. Whichever you choose, if the raster already has overviews you must rebuild them *after* declaring nodata — the next section's edge-case matrix explains why, and the [setting compression and overviews for orthomosaic COGs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/setting-compression-and-overviews-for-orthomosaic-cogs/) guide covers doing it correctly at write time.

## Edge-case matrix

These variants each produce a black or empty render, with the correct handling for each.

| Input variant | Downstream symptom if unchecked | Expected handling |
| --- | --- | --- |
| Collar stored as `0`, nodata unset | Whole edge tile renders black | `ds.nodata = 0` (metadata only) |
| RGB collar needs transparency | Black instead of see-through over basemap | Add an alpha band or per-dataset mask |
| Overviews built before nodata set | Black when zoomed out, fine zoomed in | Rebuild overviews after nodata is declared |
| Bands written `BGR` | Colours wrong or channels read as black | Reorder to `RGB`, set `colorinterp` |
| 16-bit ortho, 0–255 stretch | Near-black; real values in the thousands | Apply correct min/max stretch or scale |
| Float `[0,1]` written to `Byte` | Everything truncates to `0` → black | Scale to `[0,255]` before writing, or keep Float |

The overview row is the subtle one: overviews are a cached downsample, so a nodata declaration made afterward does not retroactively fix them. The averaged-in `0` fill is baked into the pyramid until you rebuild it.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="hist-t hist-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="hist-t">What the pixel histogram tells you that the viewer cannot</title>
  <desc id="hist-d">Two histograms of the same raster band. The first, as the viewer displays it, appears as a single spike at zero, consistent with an empty image. The second, computed with the NoData value excluded, reveals a normal well-spread distribution across the mid range, proving the pixels are present and correctly exposed. A note explains that the difference between the two is entirely the masking decision, and that computing statistics with and without the mask is the fastest way to separate a data problem from a display problem.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">as displayed — mask applied</text>
  <line x1="60" y1="70" x2="60" y2="250" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="60" y1="250" x2="370" y2="250" stroke="var(--border-strong)" stroke-width="1.4"/>
  <rect x="64" y="82" width="18" height="168" fill="var(--accent-red)"/>
  <text x="73" y="272" text-anchor="middle" font-size="11" fill="var(--muted)">0</text>
  <text x="370" y="272" text-anchor="end" font-size="11" fill="var(--muted)">255</text>
  <text x="215" y="302" text-anchor="middle" font-size="11.5" fill="var(--text)">one spike at zero — "the image is empty"</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">NoData excluded</text>
  <line x1="490" y1="70" x2="490" y2="250" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="490" y1="250" x2="800" y2="250" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--accent-green)">
    <rect x="530" y="228" width="16" height="22"/><rect x="552" y="206" width="16" height="44"/>
    <rect x="574" y="176" width="16" height="74"/><rect x="596" y="140" width="16" height="110"/>
    <rect x="618" y="118" width="16" height="132"/><rect x="640" y="126" width="16" height="124"/>
    <rect x="662" y="152" width="16" height="98"/><rect x="684" y="186" width="16" height="64"/>
    <rect x="706" y="212" width="16" height="38"/><rect x="728" y="234" width="16" height="16"/>
  </g>
  <text x="500" y="272" text-anchor="middle" font-size="11" fill="var(--muted)">0</text>
  <text x="800" y="272" text-anchor="end" font-size="11" fill="var(--muted)">255</text>
  <text x="645" y="302" text-anchor="middle" font-size="11.5" fill="var(--text)">a normal, well-exposed distribution</text>
  <text x="430" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Same file, same band. The only difference is whether the mask was honoured — which makes this the fastest data-versus-display test available.</text>
</svg>

*Figure 3 — Compute the statistics twice, once masked and once not. If the unmasked histogram is healthy, the pixels are fine and the fault is entirely in how the raster declares what to ignore.*

## Verification snippet

Confirm the fix by asserting on masks and statistics, not by eyeballing the render. The block below proves the tile now has valid, varied pixels and a declared transparency mechanism, and that overviews (if present) agree with the base band's validity.

```python
import numpy as np
import rasterio
from rasterio.enums import MaskFlags


def verify_not_black(path: str) -> None:
    """Assert the tile has real, varied data and a declared fill mechanism."""
    with rasterio.open(path) as ds:
        band1 = ds.read(1)
        # 1. Data is not degenerate (rules out an all-zero / all-fill band).
        assert band1.min() != band1.max(), "band 1 is constant; still all-fill"
        assert np.count_nonzero(band1) > 0, "band 1 is entirely zero"
        # 2. Fill is declared, via nodata or an explicit mask/alpha band.
        has_mask = (MaskFlags.per_dataset in ds.mask_flag_enums[0]
                    or MaskFlags.alpha in ds.mask_flag_enums[0])
        assert ds.nodata is not None or has_mask, "no nodata and no mask declared"
        # 3. If overviews exist, the coarsest one is not entirely fill.
        if ds.overviews(1):
            ov = ds.read(1, out_shape=(ds.height // 8 or 1, ds.width // 8 or 1))
            assert ov.min() != ov.max(), "overview is flat; rebuild after nodata"
    print(f"render OK: varied data, fill declared -> {path}")
```

The overview assertion is what catches the "black until I zoom in" case that the base-band checks miss entirely. If it fails, delete and rebuild the overviews after the nodata declaration.

## When to escalate

The fixes above resolve rendering-metadata faults. Escalate when the black tile is a symptom of something earlier:

- **The pixels really are all fill (no imagery was written).** If `diagnose_black` returns `ALL_MASKED` and the base band is genuinely empty, this is not a rendering bug — the export produced no data, and you should work the metadata-inspection step in the [troubleshooting DEM and raster export failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/) guide to find where the pixels were lost.
- **The tile is black only after COG conversion.** A valid GeoTIFF that renders correctly but breaks as a COG points at overview or masking structure specific to the COG driver; resolve it via [fixing COG validation errors in GDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/fixing-cog-validation-errors-in-gdal/).
- **Colours are present but wrong, not black.** A scrambled but non-black render is a band-order or colour-interpretation problem better handled at write time; see the compression-and-overviews and COG workflows in the [exporting Cloud-Optimized GeoTIFFs with rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/) guide.

## Related

- [Troubleshooting DEM and Raster Export Failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/)
- [Setting Compression and Overviews for Orthomosaic COGs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/setting-compression-and-overviews-for-orthomosaic-cogs/)
- [Fixing COG Validation Errors in GDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/fixing-cog-validation-errors-in-gdal/)

← [Troubleshooting DEM and Raster Export Failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Diagnosing Empty or Black Orthomosaic Tiles",
  "description": "Diagnose and fix orthomosaic tiles that render black despite a valid file: read masks and statistics to classify the cause, then set nodata or alpha, correct band order, and rebuild overviews.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Read masks and statistics to classify the cause",
      "text": "Use rasterio read_masks and band statistics to distinguish an all-masked band, a zero-fill collar with no nodata, a wrong band order, and a scale/dtype mismatch."
    },
    {
      "@type": "HowToStep",
      "name": "Declare nodata or add an alpha band",
      "text": "For a zero collar with no nodata, declare nodata in r+ mode without touching pixels; for an RGB deliverable that needs transparency, add an alpha band or per-dataset mask instead."
    },
    {
      "@type": "HowToStep",
      "name": "Rebuild overviews after nodata is set",
      "text": "If overviews were built before nodata was declared, rebuild them so the averaged-in fill no longer renders the zoomed-out tile black."
    },
    {
      "@type": "HowToStep",
      "name": "Verify with masks and statistics",
      "text": "Assert the band is non-degenerate, that a fill mechanism is declared, and that any overview is not flat, rather than eyeballing the render."
    }
  ]
}
</script>
