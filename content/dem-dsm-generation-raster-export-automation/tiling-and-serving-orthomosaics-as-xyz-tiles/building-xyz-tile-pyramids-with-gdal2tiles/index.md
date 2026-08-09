---
title: "Building XYZ Tile Pyramids with gdal2tiles"
description: "One command, six decisions. Which zooms, which scheme, which format, how many processes, what to do with the alpha band, and how to know the run finished rather than stopped."
slug: building-xyz-tile-pyramids-with-gdal2tiles
type: howto
breadcrumb: "gdal2tiles Pyramids"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Building XYZ Tile Pyramids with gdal2tiles

`gdal2tiles.py` turns a raster into a directory of web tiles in a single invocation, and the defaults are wrong for a survey orthomosaic in several ways at once: the wrong tile scheme, a zoom range guessed rather than computed, no alpha handling, and a single process on a job that will take hours. Each is a flag, and each one silently produces output that looks finished.

This page covers the six decisions the command actually encodes, and how to verify the run completed rather than merely stopped.

## What the defaults get wrong

**The tile scheme.** Without `--xyz`, tiles are written in the TMS convention, whose row index counts from the south. Every tile is correct and every tile is in the wrong place for a web map client, which renders the map mirrored about the equator.

**The zoom range.** `--zoom` defaults to a range derived from the raster, which is usually one or two levels beyond what the imagery supports. Each surplus level quadruples the tile count while upsampling.

**Transparency.** An orthomosaic has an irregular footprint. Without an alpha band in the source, the area outside it is written as opaque black, which sits over whatever basemap the client has beneath.

**Parallelism.** `--processes` defaults to one. On a survey-sized raster that is the difference between forty minutes and six hours.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="dflt-t dflt-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dflt-t">Four defaults and what each costs</title>
  <desc id="dflt-d">Four rows comparing a default setting against the correct one for a survey orthomosaic. The tile scheme defaults to TMS, whose row index counts from the south, producing a map mirrored about the equator; the correct setting is XYZ. The zoom range defaults beyond the source resolution, quadrupling the tile count per surplus level; the correct range is computed from the ground sample distance. Transparency defaults to none, writing opaque black outside the footprint; the correct approach adds a destination alpha band during the warp. Parallelism defaults to a single process, taking hours instead of minutes.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g font-size="12.5" font-weight="700" fill="var(--primary-700)">
    <text x="400" y="62" text-anchor="middle">default</text>
    <text x="660" y="62" text-anchor="middle">correct for a survey</text>
  </g>
  <line x1="40" y1="76" x2="820" y2="76" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g font-size="12.5" font-weight="650" fill="var(--text)">
    <text x="250" y="116" text-anchor="end">tile scheme</text>
    <text x="250" y="186" text-anchor="end">zoom range</text>
    <text x="250" y="256" text-anchor="end">transparency</text>
    <text x="250" y="326" text-anchor="end">parallelism</text>
  </g>
  <g font-size="11.5" text-anchor="middle">
    <text x="400" y="112" fill="var(--accent-red)" font-weight="650">TMS</text>
    <text x="400" y="132" fill="var(--text)">map is mirrored</text>
    <text x="400" y="182" fill="var(--accent-red)" font-weight="650">guessed from the raster</text>
    <text x="400" y="202" fill="var(--text)">×4 tiles per surplus level</text>
    <text x="400" y="252" fill="var(--accent-red)" font-weight="650">none</text>
    <text x="400" y="272" fill="var(--text)">black outside the footprint</text>
    <text x="400" y="322" fill="var(--accent-red)" font-weight="650">1 process</text>
    <text x="400" y="342" fill="var(--text)">hours instead of minutes</text>
  </g>
  <g font-size="11.5" text-anchor="middle">
    <text x="660" y="112" fill="var(--accent-green)" font-weight="650">--xyz</text>
    <text x="660" y="182" fill="var(--accent-green)" font-weight="650">computed from the GSD</text>
    <text x="660" y="252" fill="var(--accent-green)" font-weight="650">-dstalpha at the warp</text>
    <text x="660" y="322" fill="var(--accent-green)" font-weight="650">--processes = cores</text>
  </g>
  <g stroke="var(--border)" stroke-width="1">
    <line x1="40" y1="148" x2="820" y2="148"/><line x1="40" y1="218" x2="820" y2="218"/><line x1="40" y1="288" x2="820" y2="288"/>
  </g>
</svg>

*Figure 1 — Four flags separate a working tile set from a plausible-looking one. Three of the four defaults produce output that renders without error.*

## Minimal reproducible solution

Compute the zoom range, warp with alpha and pixel alignment, then generate — as one function so the three steps cannot drift apart.

```python
import math
import subprocess
from pathlib import Path

import rasterio
from rasterio.warp import transform_bounds


def build_pyramid(src: Path, out_dir: Path, processes: int = 8,
                  tile_format: str = "PNG") -> tuple[int, int]:
    """Warp to Web Mercator and generate an XYZ pyramid. Returns (min, max) zoom."""
    warped = out_dir.parent / f"{src.stem}_3857.tif"

    subprocess.run(
        ["gdalwarp", "-t_srs", "EPSG:3857", "-r", "cubic", "-tap",
         "-dstalpha", "-multi", "-wo", "NUM_THREADS=ALL_CPUS",
         "-co", "TILED=YES", "-co", "COMPRESS=DEFLATE",
         "-overwrite", str(src), str(warped)],
        check=True,
    )

    with rasterio.open(warped) as ds:
        west, south, east, north = transform_bounds(ds.crs, "EPSG:4326", *ds.bounds)
        gsd_m = abs(ds.transform.a)          # already metres in 3857

    lat = math.radians((north + south) / 2)
    max_zoom = max(0, math.ceil(math.log2(156_543.03 * math.cos(lat) / gsd_m)))
    span_deg = max(east - west, north - south)
    min_zoom = max(0, int(math.floor(math.log2(360.0 / max(span_deg, 1e-9)))))

    subprocess.run(
        ["gdal2tiles.py", "--xyz", f"--zoom={min_zoom}-{max_zoom}",
         f"--processes={processes}", "--resampling=cubic",
         f"--tiledriver={tile_format}", "--webviewer=none",
         "--exclude",                       # skip fully transparent tiles
         str(warped), str(out_dir)],
        check=True,
    )
    return min_zoom, max_zoom
```

`--exclude` is worth knowing about: it skips tiles that are entirely transparent, which on a survey with an irregular footprint removes a substantial fraction of the files and every one of them would have been a 300-byte blank PNG. The client's map renders nothing there either way, and the deployment is meaningfully smaller.

Deriving `max_zoom` from the ground sample distance including the cosine-of-latitude term is what stops the run generating levels that upsample. At 60° north that term alone saves a full zoom level, which is four times the tiles of everything below it combined.

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| `--xyz` omitted | Map mirrored vertically | Regenerate; renaming does not work |
| No alpha in the source | Black outside the footprint | Warp with `-dstalpha` |
| JPEG tiles with an alpha band | Alpha silently dropped | Use PNG or WebP, or ship a mask |
| Zoom beyond the source GSD | Huge tile count, no detail | Compute the range |
| Single process | Hours of wall clock | Set `--processes` |
| Source not in Web Mercator | gdal2tiles warps implicitly | Warp explicitly, with `-tap` |
| Very large raster | Memory pressure per process | Fewer processes, or tile the source |
| Run interrupted | Partial pyramid, looks complete | Verify coverage, do not assume |

The interrupted-run row is the one that reaches production. A pyramid that stopped at zoom 19 of a 14–21 range contains hundreds of thousands of correct tiles and is missing the two levels the client will actually use at close range; nothing about the directory says so.

## Verification snippet

Check coverage per zoom level against what the raster's bounds imply, rather than checking that the command exited zero.

```python
import math
from pathlib import Path

import rasterio
from rasterio.warp import transform_bounds


def _tile_range(west, south, east, north, z):
    n = 2 ** z
    def xy(lon, lat):
        x = int((lon + 180.0) / 360.0 * n)
        y = int((1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n)
        return x, y
    x0, y0 = xy(west, north)
    x1, y1 = xy(east, south)
    return x0, y0, x1, y1


def assert_pyramid_complete(tile_dir: Path, warped_src: Path,
                            min_zoom: int, max_zoom: int,
                            min_present_frac: float = 0.6) -> None:
    """Every zoom level must exist and be substantially populated."""
    with rasterio.open(warped_src) as ds:
        west, south, east, north = transform_bounds(ds.crs, "EPSG:4326", *ds.bounds)

    for z in range(min_zoom, max_zoom + 1):
        level = tile_dir / str(z)
        assert level.is_dir(), f"zoom {z} missing entirely — the run stopped early"

        x0, y0, x1, y1 = _tile_range(west, south, east, north, z)
        expected = (x1 - x0 + 1) * (y1 - y0 + 1)
        present = sum(1 for _ in level.glob("*/*"))
        # --exclude removes transparent tiles, so require a fraction not all.
        frac = present / max(expected, 1)
        assert frac >= min_present_frac, (
            f"zoom {z}: {present} of ~{expected} tiles present ({frac:.0%}) — "
            "either the run was interrupted or the footprint is unexpectedly sparse")
```

The fractional threshold rather than an exact count is what makes this compatible with `--exclude`: a survey whose footprint is a diagonal strip legitimately fills about half its bounding box, and requiring every tile would fail on correct output. Sixty percent is a reasonable floor for a survey block and should be lowered deliberately for genuinely thin corridors.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="cov-t2 cov-d2" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cov-t2">Tile count per zoom level, complete and interrupted</title>
  <desc id="cov-d2">A bar chart of tiles present per zoom level from fourteen to twenty-one, for two runs. In the complete run, the count quadruples at each level and the top level holds the overwhelming majority of the files. In the interrupted run, the counts are identical up to zoom nineteen and then stop: zoom twenty and twenty-one have no tiles at all. A note observes that the interrupted directory contains over ninety percent of the correct tile names by count of levels but under a tenth of the files, and that nothing in the directory signals the omission.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="50" x2="90" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="280" x2="800" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="130" y="302" text-anchor="middle">14</text>
    <text x="220" y="302" text-anchor="middle">15</text>
    <text x="310" y="302" text-anchor="middle">16</text>
    <text x="400" y="302" text-anchor="middle">17</text>
    <text x="490" y="302" text-anchor="middle">18</text>
    <text x="580" y="302" text-anchor="middle">19</text>
    <text x="670" y="302" text-anchor="middle">20</text>
    <text x="760" y="302" text-anchor="middle">21</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">zoom level</text>
  <g fill="var(--accent-green)" opacity="0.8">
    <rect x="112" y="274" width="36" height="6"/>
    <rect x="202" y="268" width="36" height="12"/>
    <rect x="292" y="256" width="36" height="24"/>
    <rect x="382" y="234" width="36" height="46"/>
    <rect x="472" y="196" width="36" height="84"/>
    <rect x="562" y="140" width="36" height="140"/>
    <rect x="652" y="82" width="36" height="198"/>
    <rect x="742" y="56" width="36" height="224"/>
  </g>
  <text x="700" y="46" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">complete</text>
  <g stroke="var(--accent-red)" stroke-width="2.4" stroke-dasharray="6 4" fill="none">
    <path d="M634,50 V300"/>
  </g>
  <text x="712" y="176" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">interrupted run</text>
  <text x="712" y="198" text-anchor="middle" font-size="11.5" fill="var(--accent-red)">stops here</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Six of eight levels are present and under a tenth of the files; the directory looks populated and the client sees nothing at close zoom.</text>
</svg>

*Figure 2 — Why per-level verification matters. Tile counts are so lopsided toward the top levels that an interrupted run still produces a convincing directory.*

## Making the pyramid self-describing

A tile directory carries no metadata, so the last step of the generation is to write the three small files that turn it into something a client can open without instructions.

A **TileJSON document** at the root states the URL template, the zoom range, the bounds and a sensible centre. Every common web-map library reads it directly, which removes the round of correspondence that otherwise begins with "what zoom levels are in this?".

A **provenance record** — the source raster's name and checksum, the run identifier, the generation date, the resampling and the tile format — is what makes two revisions distinguishable six months later. Without it, two directories differing by one reprocessing are indistinguishable except by comparing pixels.

A **minimal viewer page**, twenty lines against a mapping library, is what makes the deliverable openable by a non-technical recipient. It is the single highest-leverage file in the set for reducing support traffic, and it is generated rather than written.

All three values are already known at the moment the pyramid is generated, so writing them costs a few lines at the end of the function that produced the tiles.

## When to escalate

- **Generation is I/O-bound rather than CPU-bound.** Past about eight processes the bottleneck is writing hundreds of thousands of small files. A filesystem tuned for large files handles this badly; writing to a local disk and syncing afterwards is usually faster than generating directly onto network storage.
- **The pyramid is correct and the client still sees blank areas.** The tiles exist and the server is not serving them, most often because the deployment stopped at a directory-count limit. Compare the file count on disk against the count at the destination.
- **The raster is large enough that generation is impractical.** This is the case the [on-demand serving path](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/tiling-and-serving-orthomosaics-as-xyz-tiles/) exists for: a COG plus a tile service has no generation step at all, and for a deliverable still under review it is usually the better answer.

## Related

- [Tiling and serving orthomosaics as XYZ tiles](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/tiling-and-serving-orthomosaics-as-xyz-tiles/)
- [Fixing misaligned tiles and wrong Web Mercator extents](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/tiling-and-serving-orthomosaics-as-xyz-tiles/fixing-misaligned-tiles-and-wrong-web-mercator-extents/)
- [Exporting Cloud-Optimized GeoTIFFs with rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)

← [Tiling and Serving Orthomosaics as XYZ Tiles](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/tiling-and-serving-orthomosaics-as-xyz-tiles/)

<svg viewBox="143 52 702 322" role="img" aria-labelledby="fmt-t fmt-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fmt-t">Tile format against total pyramid size and transparency support</title>
  <desc id="fmt-d">Three tile formats compared for a survey orthomosaic pyramid. PNG is lossless and supports an alpha channel, producing the largest pyramid at roughly four point two gigabytes. JPEG is lossy and has no alpha, producing the smallest at about one point one gigabytes but rendering the area outside the footprint as opaque black. WebP is lossy and supports alpha, at about zero point six gigabytes, and is the smallest option that still handles the irregular footprint. A note observes that only PNG is appropriate where pixel values carry meaning rather than appearance.</desc>
  <rect class="svg-canvas" x="143" y="52" width="702" height="322" fill="var(--surface)"/>
  <g font-size="12.5" font-weight="650" fill="var(--text)">
    <text x="240" y="98" text-anchor="end">PNG</text>
    <text x="240" y="176" text-anchor="end">JPEG</text>
    <text x="240" y="254" text-anchor="end">WebP</text>
  </g>
  <rect x="260" y="76" width="480" height="30" rx="4" fill="var(--primary)"/>
  <text x="754" y="98" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">4.2 GB</text>
  <rect x="260" y="154" width="126" height="30" rx="4" fill="var(--accent-gold)"/>
  <text x="400" y="176" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">1.1 GB</text>
  <rect x="260" y="232" width="69" height="30" rx="4" fill="var(--accent-green)"/>
  <text x="343" y="254" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">0.6 GB</text>
  <g font-size="11.5" font-weight="650">
    <text x="600" y="176" text-anchor="start" fill="var(--accent-red)">no alpha — black outside the footprint</text>
    <text x="470" y="254" text-anchor="start" fill="var(--accent-green)">alpha supported</text>
    <text x="470" y="98" text-anchor="start" fill="var(--on-accent)">alpha supported, lossless</text>
  </g>
  <text x="430" y="322" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">For a visual orthomosaic, WebP is the smallest option that still handles the footprint.</text>
  <text x="430" y="346" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">For any raster whose pixel values carry meaning, PNG is the only correct choice regardless of size.</text>
</svg>

*Figure 3 — The format decision in the terms that matter: size, transparency, and whether the pixels are a picture or a measurement.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Building XYZ Tile Pyramids with gdal2tiles",
  "description": "Generate a web tile pyramid from a survey orthomosaic with the correct scheme, a computed zoom range, transparency preserved, and per-level verification that the run completed.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Warp explicitly with alpha and pixel alignment",
      "text": "Reproject to Web Mercator with target-aligned pixels and a destination alpha band, so tile boundaries fall on whole pixels and the irregular footprint stays transparent."
    },
    {
      "@type": "HowToStep",
      "name": "Compute the zoom range",
      "text": "Derive the maximum zoom from the ground sample distance including the cosine-of-latitude term, and the minimum from the survey extent, rather than accepting the default range."
    },
    {
      "@type": "HowToStep",
      "name": "Generate with the XYZ scheme and parallelism",
      "text": "Pass the xyz flag so the row index counts from the north, set the process count, and exclude fully transparent tiles to avoid writing blank files."
    },
    {
      "@type": "HowToStep",
      "name": "Verify coverage per level",
      "text": "Compare the tiles present at each zoom against the count the raster's bounds imply, since an interrupted run leaves a directory that looks populated while missing the levels the client uses."
    }
  ]
}
</script>
