---
title: "Fixing NoData and Alpha Band Confusion in Exports"
description: "Two mechanisms describe the same thing — which pixels are absent — and they disagree. Pick one per raster type, make it survive the export, and never let a NoData value collide with a real measurement."
slug: fixing-nodata-and-alpha-band-confusion-in-exports
type: howto
breadcrumb: "NoData & Alpha"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Fixing NoData and Alpha Band Confusion in Exports

The orthomosaic has a black border in one viewer, a transparent one in another, and a client's GIS reports its minimum elevation as −32,768. All three are the same problem: two independent mechanisms exist for saying "this pixel has no data", the export carried one and not the other, and different software prefers different ones.

This page picks the right mechanism per raster type, makes it survive the export chain, and eliminates the failure where a sentinel value collides with a real measurement.

## Two mechanisms, three ways they diverge

**A NoData value** is a number declared in the raster's metadata: any pixel holding that value is absent. It costs nothing in storage, works for any band count, and has one weakness — the value must be one the data can never legitimately take.

**An alpha band** is an extra band carrying per-pixel opacity. It cannot collide with anything, it is what browsers and image viewers understand, and it costs a full band of storage plus the requirement that everything downstream knows to consult it.

Three divergences follow.

**A value that collides.** Elevation NoData of −9999 is safe; 0 is not, because sea level is a real elevation. On imagery, 0 is a real black pixel and choosing it makes every shadow transparent.

**One mechanism set and not the other.** A raster with an alpha band and no NoData renders correctly in a browser and reports its statistics over the whole rectangle in a GIS. The reverse renders black in a browser and computes correctly.

**Neither surviving a stage.** Several operations drop one or both. A translate that changes data type may drop the NoData declaration; a compositing step may flatten alpha into the colour bands.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="nd-t nd-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="nd-t">Which consumers honour which mechanism</title>
  <desc id="nd-d">A matrix of four consumers against the two absence mechanisms. A web browser or image viewer honours an alpha band and ignores a NoData value entirely. A desktop GIS honours both, preferring NoData for statistics. A raster statistics computation honours NoData and ignores alpha, so a raster with alpha alone reports statistics over the whole rectangle including the empty border. A tile server honours alpha and treats NoData inconsistently depending on the driver. A note concludes that a survey deliverable needs both mechanisms set consistently, because its consumers span the whole matrix.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g font-size="12.5" font-weight="700" fill="var(--primary-700)">
    <text x="520" y="66" text-anchor="middle">NoData value</text>
    <text x="720" y="66" text-anchor="middle">alpha band</text>
  </g>
  <line x1="40" y1="80" x2="820" y2="80" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g font-size="12.5" font-weight="650" fill="var(--text)">
    <text x="400" y="126" text-anchor="end">browser / image viewer</text>
    <text x="400" y="186" text-anchor="end">desktop GIS</text>
    <text x="400" y="246" text-anchor="end">raster statistics</text>
    <text x="400" y="306" text-anchor="end">tile server</text>
  </g>
  <g font-size="13" font-weight="700" text-anchor="middle">
    <text x="520" y="126" fill="var(--accent-red)">ignored</text><text x="720" y="126" fill="var(--accent-green)">honoured</text>
    <text x="520" y="186" fill="var(--accent-green)">honoured</text><text x="720" y="186" fill="var(--accent-green)">honoured</text>
    <text x="520" y="246" fill="var(--accent-green)">honoured</text><text x="720" y="246" fill="var(--accent-red)">ignored</text>
    <text x="520" y="306" fill="var(--accent-gold)">driver-dependent</text><text x="720" y="306" fill="var(--accent-green)">honoured</text>
  </g>
  <g stroke="var(--border)" stroke-width="1">
    <line x1="40" y1="150" x2="820" y2="150"/><line x1="40" y1="210" x2="820" y2="210"/><line x1="40" y1="270" x2="820" y2="270"/>
  </g>
  <text x="430" y="356" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">No single mechanism satisfies every consumer, so a deliverable sets both — consistently.</text>
</svg>

*Figure 1 — Why the answer is "both". Each mechanism is ignored by some consumer a survey deliverable will meet, so setting one and not the other guarantees the raster is wrong somewhere.*

## Minimal reproducible solution

Choose the NoData value from the data type and the physical range, then set both mechanisms and assert they agree.

```python
import numpy as np
import rasterio

# NoData sentinels that cannot collide with a real measurement.
SAFE_NODATA = {
    "float32": float("nan"),      # cannot equal any measurement, by definition
    "float64": float("nan"),
    "int16": -32768,              # the type's minimum; no elevation reaches it
    "int32": -2147483648,
    "uint8": None,                # every value is legitimate — use alpha only
    "uint16": None,
}


def choose_nodata(dtype: str, data_min: float | None = None):
    """A sentinel that cannot be a real value, or None if the type has none."""
    if dtype not in SAFE_NODATA:
        raise ValueError(f"no safe sentinel defined for {dtype}")
    nd = SAFE_NODATA[dtype]
    if nd is not None and data_min is not None and data_min <= nd:
        raise ValueError(
            f"data reaches {data_min}, at or below the sentinel {nd} — "
            "widen the data type rather than picking a value inside the range")
    return nd


def export_with_absence(src_path: str, dst_path: str) -> None:
    """Write a raster whose absent pixels are described both ways."""
    with rasterio.open(src_path) as src:
        profile = src.profile.copy()
        data = src.read(masked=True)
        dtype = src.dtypes[0]

    valid = ~np.ma.getmaskarray(data).any(axis=0)
    nd = choose_nodata(dtype, float(data.min()) if data.count() else None)

    if nd is None:
        # Unsigned integer imagery: alpha is the only safe mechanism.
        profile.update(count=src.count + 1, nodata=None)
        alpha = np.where(valid, 255, 0).astype(dtype)
        with rasterio.open(dst_path, "w", **profile) as dst:
            dst.write(data.filled(0))
            dst.write(alpha, src.count + 1)
            dst.colorinterp = (*src.colorinterp, rasterio.enums.ColorInterp.alpha)
    else:
        profile.update(nodata=nd)
        with rasterio.open(dst_path, "w", **profile) as dst:
            dst.write(data.filled(nd))
            dst.write_mask(np.where(valid, 255, 0).astype("uint8"))
```

The `uint8` case returning `None` is the important asymmetry. Eight-bit imagery uses every value from 0 to 255 legitimately, so *no* sentinel is safe — choosing one makes some real pixels disappear. Alpha is the only correct mechanism there, and pretending otherwise is how shadows become holes.

For float elevation, NaN is the ideal sentinel because it is the one value that compares unequal to everything including itself, so a collision is impossible by construction. It requires the readers to handle it, which every modern raster library does.

## Edge-case matrix

| Raster | Safe NoData | Alpha needed? | Failure if wrong |
| --- | --- | --- | --- |
| float32 DEM | NaN | no | Sentinel appears in statistics |
| int16 DEM | −32768 | no | 0 collides with sea level |
| uint8 RGB ortho | **none** | yes | Shadows become transparent |
| uint16 multispectral | none | yes | Dark pixels become absent |
| Classification raster | a class code outside the scheme | no | A real class disappears |
| Float DEM saved as int | −32768, after scaling | no | Precision lost silently |
| Ortho with a mask band | — | mask, not alpha | Some readers ignore a mask |
| Reprojected raster | inherited | inherited | Warp may drop either |

The mask-versus-alpha distinction in the seventh row is worth knowing. GDAL supports an internal mask band, which is smaller than a full alpha band and honoured by GDAL-based readers; browsers and image viewers do not see it. For a raster that will be tiled for the web, a real alpha band is the safer choice even though it is larger.

## Verification snippet

Verify that both mechanisms agree, and that neither was dropped along the way.

```python
import numpy as np
import rasterio


def assert_absence_consistent(path: str) -> None:
    """The NoData mask and the alpha band must describe the same pixels."""
    with rasterio.open(path) as ds:
        nd = ds.nodata
        has_alpha = rasterio.enums.ColorInterp.alpha in ds.colorinterp

        assert nd is not None or has_alpha, (
            "raster declares neither a NoData value nor an alpha band — "
            "its empty border will be treated as data by every consumer")

        if nd is not None and has_alpha:
            ai = list(ds.colorinterp).index(rasterio.enums.ColorInterp.alpha) + 1
            alpha = ds.read(ai)
            band = ds.read(1, masked=True)
            nd_mask = np.ma.getmaskarray(band)
            disagree = float(np.mean(nd_mask != (alpha == 0)))
            assert disagree < 0.001, (
                f"NoData and alpha disagree on {disagree:.2%} of pixels — "
                "one of them was set after the other and they have drifted")

        # A sentinel must not appear as a legitimate value anywhere.
        if nd is not None and not (isinstance(nd, float) and np.isnan(nd)):
            valid = ds.read(1, masked=True).compressed()
            assert not np.any(valid == nd), (
                f"the NoData value {nd} occurs among valid pixels — it collides "
                "with real measurements and some of them will vanish")
```

The collision assertion is the one that catches the worst outcome, and it is cheap. A raster whose NoData value also occurs as real data loses those pixels to every consumer that honours the declaration, and the loss is scattered rather than at the border — so it does not look like a masking problem at all.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="coll-t coll-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="coll-t">A colliding sentinel removes scattered real pixels</title>
  <desc id="coll-d">Two views of a DEM whose NoData value was set to zero. The elevation histogram shows a large population near sea level, including genuine zero-elevation cells on a tidal flat. In the rendered raster, those cells are treated as absent and appear as scattered holes across the flat rather than as a border, so the fault does not resemble a masking problem. A note contrasts this with a correctly chosen sentinel, where the only absent pixels are at the survey boundary and the histogram is untouched.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">nodata = 0 on a coastal DEM</text>
  <line x1="60" y1="200" x2="370" y2="200" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="60" y1="80" x2="60" y2="200" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--primary)">
    <rect x="66" y="100" width="18" height="100"/>
    <rect x="88" y="130" width="18" height="70"/>
    <rect x="110" y="150" width="18" height="50"/>
    <rect x="132" y="164" width="18" height="36"/>
    <rect x="154" y="176" width="18" height="24"/>
    <rect x="176" y="184" width="18" height="16"/>
  </g>
  <rect x="66" y="100" width="18" height="100" fill="var(--accent-red)" opacity="0.6"/>
  <text x="75" y="92" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-red)">0 m</text>
  <text x="215" y="224" text-anchor="middle" font-size="11" fill="var(--muted)">elevation →</text>
  <path d="M60,250 H370 V340 H60 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--bg)">
    <circle cx="110" cy="280" r="6"/><circle cx="160" cy="300" r="7"/><circle cx="220" cy="272" r="5"/>
    <circle cx="270" cy="310" r="6"/><circle cx="320" cy="286" r="6"/><circle cx="190" cy="322" r="5"/>
  </g>
  <text x="215" y="366" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">scattered holes across the tidal flat</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">nodata = NaN</text>
  <line x1="490" y1="200" x2="800" y2="200" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="490" y1="80" x2="490" y2="200" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--accent-green)">
    <rect x="496" y="100" width="18" height="100"/>
    <rect x="518" y="130" width="18" height="70"/>
    <rect x="540" y="150" width="18" height="50"/>
    <rect x="562" y="164" width="18" height="36"/>
    <rect x="584" y="176" width="18" height="24"/>
    <rect x="606" y="184" width="18" height="16"/>
  </g>
  <text x="645" y="224" text-anchor="middle" font-size="11" fill="var(--muted)">elevation → (unchanged)</text>
  <path d="M490,250 H800 V340 H490 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <path d="M490,250 H540 V340 H490 Z" fill="var(--bg)"/>
  <text x="645" y="366" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">absence only at the survey boundary</text>
</svg>

*Figure 2 — The signature of a colliding sentinel. Absence at a boundary is a masking decision; absence scattered through the data is a value collision, and the histogram shows which.*

## When to escalate

- **Both mechanisms are set and a client's software still shows a black border.** That software honours neither, which some older desktop packages genuinely do not. Supply a boundary polygon alongside the raster; it is the one representation everything can consume.
- **The alpha band survives the export and is lost at the tiling stage.** JPEG tiles cannot carry alpha. Use PNG or WebP for anything with an irregular footprint, as covered in [building XYZ tile pyramids with gdal2tiles](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/tiling-and-serving-orthomosaics-as-xyz-tiles/building-xyz-tile-pyramids-with-gdal2tiles/).
- **Statistics are computed over the whole rectangle despite a NoData declaration.** The statistics were cached before the declaration was set. Recompute them explicitly rather than trusting the stored values, which several tools persist in a sidecar file.

Where a deliverable will be consumed by software you cannot predict, shipping the survey boundary as a vector alongside the raster removes the ambiguity entirely: it is the one representation of "where the data is" that every GIS reads identically.

## Related

- [Troubleshooting DEM and raster export failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/)
- [Diagnosing empty or black orthomosaic tiles](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/diagnosing-empty-or-black-orthomosaic-tiles/)
- [Exporting Cloud-Optimized GeoTIFFs with rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)

← [Troubleshooting DEM and Raster Export Failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/)

<svg viewBox="16 56 828 250" role="img" aria-labelledby="chain-t chain-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="chain-t">Where an absence declaration gets dropped along an export chain</title>
  <desc id="chain-d">A four-stage export chain with the absence mechanisms tracked through it. The rasterisation stage sets a NoData value. A type conversion to eight-bit drops it, because no eight-bit sentinel is safe, and nothing replaces it. A compositing step flattens the alpha band into the colour bands. The final Cloud-Optimized GeoTIFF therefore carries neither mechanism, and its border renders as opaque black. Each transition is annotated with what was lost, and a note recommends asserting the declaration after every stage rather than only at the end.</desc>
  <rect class="svg-canvas" x="16" y="56" width="828" height="250" fill="var(--surface)"/>
  <defs>
    <marker id="ch-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <g>
    <rect x="40" y="80" width="160" height="60" rx="9" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.6"/>
    <text x="120" y="106" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">rasterise</text>
    <text x="120" y="126" text-anchor="middle" font-size="11" fill="var(--accent-green)">NoData set</text>
    <rect x="240" y="80" width="160" height="60" rx="9" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
    <text x="320" y="106" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">convert to 8-bit</text>
    <text x="320" y="126" text-anchor="middle" font-size="11" fill="var(--accent-gold)">NoData dropped</text>
    <rect x="440" y="80" width="160" height="60" rx="9" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
    <text x="520" y="106" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">composite</text>
    <text x="520" y="126" text-anchor="middle" font-size="11" fill="var(--accent-gold)">alpha flattened</text>
    <rect x="640" y="80" width="180" height="60" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
    <text x="730" y="106" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">COG export</text>
    <text x="730" y="126" text-anchor="middle" font-size="11" fill="var(--accent-red)">neither mechanism</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#ch-a)">
    <line x1="204" y1="110" x2="236" y2="110"/>
    <line x1="404" y1="110" x2="436" y2="110"/>
    <line x1="604" y1="110" x2="636" y2="110"/>
  </g>
  <text x="430" y="196" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Each stage is individually reasonable; the loss is cumulative and invisible.</text>
  <text x="430" y="240" text-anchor="middle" font-size="12" font-weight="650" fill="var(--accent-green)">Assert the declaration after every stage, not only at the end.</text>
  <text x="430" y="278" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The assertion is two lines and it names the stage that dropped it, which the final raster cannot.</text>
</svg>

*Figure 3 — Absence declarations are lost stage by stage, and the final raster records only the outcome. Checking after each stage is the difference between a fix and an archaeology exercise.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing NoData and Alpha Band Confusion in Exports",
  "description": "Set both absence mechanisms consistently, choose a NoData sentinel that cannot collide with a real measurement, and assert the declaration survives every stage of the export chain.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Choose a sentinel from the data type",
      "text": "Use NaN for float rasters and the type minimum for signed integers; for unsigned eight-bit imagery no sentinel is safe, so alpha is the only correct mechanism."
    },
    {
      "@type": "HowToStep",
      "name": "Set both mechanisms",
      "text": "Declare the NoData value and write a mask or alpha band, since browsers honour alpha, statistics honour NoData, and a survey deliverable meets both kinds of consumer."
    },
    {
      "@type": "HowToStep",
      "name": "Assert they agree and do not collide",
      "text": "Require the NoData mask and the alpha band to describe the same pixels, and require the sentinel never to occur among valid values, which would delete real measurements."
    },
    {
      "@type": "HowToStep",
      "name": "Check after every stage",
      "text": "Type conversion and compositing each drop one mechanism, so verify the declaration after each stage rather than only on the final raster."
    }
  ]
}
</script>
