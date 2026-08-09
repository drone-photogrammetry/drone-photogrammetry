---
title: "Decoding GDAL Cannot Allocate Memory on Export"
description: "Fix GDAL 'ERROR 1: Cannot allocate memory' and OOM kills on large ortho/DEM export: whole-raster allocation, GDAL_CACHEMAX, untiled reads, and BIGTIFF windowed block IO in rasterio."
slug: decoding-gdal-cannot-allocate-memory-on-export
type: article
breadcrumb: "GDAL Cannot Allocate Memory"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Decoding GDAL Cannot Allocate Memory on Export

You launch a final export — a `gdalwarp` reprojection of a 40,000 × 35,000 pixel orthomosaic, a `gdal_translate` to a distributable GeoTIFF, or a `rasterio` write of a merged DEM — and the process either aborts with `ERROR 1: Cannot allocate memory` or simply vanishes with exit status `-9` and no message at all. The input is nowhere near your total disk size, the machine has 16 GB of RAM, and a smaller test tile exported fine minutes earlier. The symptom is misleading: GDAL is not leaking memory, and the file is not corrupt. It is being asked to hold an entire raster plane in RAM at once, and on a large ortho that single allocation exceeds what the process — or the kernel — will grant. This page decodes exactly which allocation blows up, and gives you a windowed, cache-capped export that keeps peak resident memory flat regardless of raster size.

## Why GDAL runs out of memory on a large export

A raster's in-memory footprint is not its file size. Compression, tiling, and overviews shrink what lands on disk, but an operation that materialises a full band computes its cost from the *uncompressed* pixel grid. For a single-band Float32 DEM the whole-plane allocation is width × height × 4 bytes; for a 3-band Byte ortho it is width × height × 3. The 40,000 × 35,000 ortho above therefore needs $40000 \times 35000 \times 3 = 4.2\ \text{GB}$ for one interleaved read, and a matching output buffer, before any warp scratch space. When a single `malloc` of that size fails, GDAL surfaces `CPLError` as `ERROR 1: Cannot allocate memory`; when the allocation succeeds on paper but the kernel cannot back it with physical pages, the OOM-killer sends `SIGKILL` and you see exit `-9` with no GDAL message.

Three specific decisions push an export from "streams fine" to "allocates everything":

- **Whole-raster reads.** Calling `ds.read()` with no `window`, or a legacy tool that processes a full band at once, allocates the entire uncompressed plane. This is the dominant cause.
- **An oversized `GDAL_CACHEMAX`.** GDAL's block cache defaults to a *percentage* of RAM in some builds. On a machine shared with a photogrammetry engine, a cache sized at 40% of 16 GB competes directly with the reconstruction process, and the sum OOMs.
- **Untiled (striped) input.** A striped GeoTIFF forces GDAL to read whole scanlines. Windowed access on a striped file still pulls full rows into the cache, so "windowing" a striped raster does not bound memory the way it does on a tiled one.

A fourth, quieter cause is the missing `BIGTIFF` flag: a standard GeoTIFF is capped at 4 GB, and a large uncompressed output either fails to create or triggers workarounds that inflate memory. Understanding that the footprint is driven by the uncompressed grid — not the file — is what makes the fix obvious. The broader menu of export failures this sits within is catalogued in the [troubleshooting DEM and raster export failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/) guide.

<svg viewBox="0 0 760 316" role="img" aria-labelledby="oom-title oom-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:740px;margin:0 auto;font-family:inherit">
  <title id="oom-title">Whole-raster allocation versus windowed block IO on a large export</title>
  <desc id="oom-desc">A large orthomosaic or DEM on the left branches two ways. The top path reads the whole raster plane at once, allocating width times height times bands of uncompressed pixels, which exhausts RAM and triggers a SIGKILL from the out-of-memory reaper. The bottom path reads in 512 by 512 tiled blocks with a capped GDAL cache, so peak resident memory stays bounded and the export succeeds.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="316" fill="var(--surface)"/>
  <defs>
    <marker id="oom-h" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="oom-hd" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
    <marker id="oom-hg" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
  </defs>
  <!-- source -->
  <rect x="24" y="120" width="180" height="76" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="114" y="150" text-anchor="middle" font-size="13.5" font-weight="650" fill="var(--text)">Large ortho / DEM</text>
  <text x="114" y="170" text-anchor="middle" font-size="11.5" fill="var(--muted)">40k × 35k px</text>
  <text x="114" y="187" text-anchor="middle" font-size="11.5" fill="var(--muted)">GB-scale grid</text>
  <!-- top path -->
  <rect x="300" y="28" width="200" height="76" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="400" y="58" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Whole-raster read</text>
  <text x="400" y="78" text-anchor="middle" font-size="11" fill="var(--muted)">alloc W × H × bands</text>
  <text x="400" y="95" text-anchor="middle" font-size="11" fill="var(--muted)">uncompressed plane</text>
  <rect x="536" y="28" width="200" height="76" rx="10" fill="var(--primary-050)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="636" y="58" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">RAM exhausted</text>
  <text x="636" y="78" text-anchor="middle" font-size="11" fill="var(--muted)">SIGKILL · exit −9</text>
  <text x="636" y="95" text-anchor="middle" font-size="11" fill="var(--muted)">ERROR 1: alloc</text>
  <!-- bottom path -->
  <rect x="300" y="212" width="200" height="76" rx="10" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="400" y="242" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Windowed blocks</text>
  <text x="400" y="262" text-anchor="middle" font-size="11" fill="var(--muted)">512 × 512 tiled</text>
  <text x="400" y="279" text-anchor="middle" font-size="11" fill="var(--muted)">cap GDAL_CACHEMAX</text>
  <rect x="536" y="212" width="200" height="76" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="636" y="242" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Peak RSS bounded</text>
  <text x="636" y="262" text-anchor="middle" font-size="11" fill="var(--muted)">export succeeds</text>
  <text x="636" y="279" text-anchor="middle" font-size="11" fill="var(--muted)">BIGTIFF=YES</text>
  <!-- connectors -->
  <line x1="204" y1="150" x2="298" y2="80" stroke="currentColor" stroke-width="1.5" marker-end="url(#oom-h)"/>
  <line x1="204" y1="166" x2="298" y2="240" stroke="currentColor" stroke-width="1.5" marker-end="url(#oom-h)"/>
  <line x1="500" y1="66" x2="534" y2="66" stroke="var(--accent-gold)" stroke-width="1.8" marker-end="url(#oom-hd)"/>
  <line x1="500" y1="250" x2="534" y2="250" stroke="var(--accent-green)" stroke-width="1.8" marker-end="url(#oom-hg)"/>
</svg>

<svg viewBox="0 0 860 380" role="img" aria-labelledby="gcm-t gcm-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gcm-t">Where GDAL's memory actually goes during an export</title>
  <desc id="gcm-d">A breakdown of the allocations that make up peak memory in a GDAL export. The block cache, controlled by GDAL_CACHEMAX, is usually the largest and defaults to a percentage of physical RAM, so it grows on a big machine and does not shrink inside a smaller container. The warp operation's own working buffers scale with the number of threads and the chosen resampling kernel. The output driver holds at least one full block row for tiled writes. Finally, any Python-side array the caller holds is additional. A note points out that GDAL_CACHEMAX expressed as a percentage is read against host RAM, not against the container limit.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="60" y="60" width="420" height="52" rx="8" fill="var(--primary)" opacity="0.85"/>
  <text x="270" y="92" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--on-accent)">block cache — GDAL_CACHEMAX</text>
  <text x="500" y="92" text-anchor="start" font-size="11.5" fill="var(--text)">defaults to a share of host RAM</text>
  <rect x="60" y="124" width="250" height="52" rx="8" fill="var(--accent-violet)" opacity="0.85"/>
  <text x="185" y="156" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--on-accent)">warp working buffers</text>
  <text x="330" y="156" text-anchor="start" font-size="11.5" fill="var(--text)">× threads × resampling kernel width</text>
  <rect x="60" y="188" width="150" height="52" rx="8" fill="var(--accent-green)" opacity="0.85"/>
  <text x="135" y="220" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--on-accent)">driver buffers</text>
  <text x="230" y="220" text-anchor="start" font-size="11.5" fill="var(--text)">at least one full block row for a tiled write</text>
  <rect x="60" y="252" width="110" height="52" rx="8" fill="var(--border-strong)"/>
  <text x="115" y="284" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">your arrays</text>
  <text x="190" y="284" text-anchor="start" font-size="11.5" fill="var(--text)">whatever the Python side is still holding</text>
  <text x="430" y="342" text-anchor="middle" font-size="12" font-weight="650" fill="var(--accent-gold)">GDAL_CACHEMAX as a percentage is read against host RAM, not the container limit.</text>
  <text x="430" y="366" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">On a 256 GB host with a 4 GB container limit, the default cache alone is larger than the container.</text>
</svg>

*Figure 2 — The largest allocation is usually the one nobody set. A percentage cache sized against the host is the standard reason an export that runs on the workstation dies in the container.*

## Minimal reproducible solution

The fix is to never hold a full plane in RAM. The routine below copies any raster to a tiled, BIGTIFF output by iterating the source's *native block windows* and reading/writing one block at a time, with the GDAL cache pinned to a small fixed budget. Peak memory is then roughly one block plus the cache, not the whole raster. It is under 60 lines and depends only on rasterio.

```python
import os
import rasterio
from rasterio.windows import Window

# Pin the cache to a fixed MB budget BEFORE opening any dataset. A fixed
# value (not a percentage) is what keeps a shared machine from OOMing.
os.environ["GDAL_CACHEMAX"] = "256"          # megabytes


def block_copy(src_path: str, dst_path: str, blocksize: int = 512) -> None:
    """Copy a raster block-by-block into a tiled, BIGTIFF GeoTIFF."""
    with rasterio.open(src_path) as src:
        profile = src.profile.copy()
        profile.update(
            driver="GTiff",
            tiled=True,                       # tiled output = windowed reads later
            blockxsize=blocksize,
            blockysize=blocksize,
            compress="deflate",               # shrinks disk, not the read buffer
            bigtiff="YES",                    # lift the 4 GB GeoTIFF ceiling
            num_threads="all_cpus",
        )
        with rasterio.open(dst_path, "w", **profile) as dst:
            # Iterate the SOURCE's block windows so each read is one tile.
            for _, window in src.block_windows(1):
                for band in range(1, src.count + 1):
                    data = src.read(band, window=window)   # ~blocksize² pixels
                    dst.write(data, band, window=window)
```

The load-bearing detail is `src.block_windows(1)`: it yields the raster's *own* tiling, so each `src.read(..., window=window)` pulls exactly one on-disk tile rather than a reconstructed region that might span many. If the source is striped rather than tiled, `block_windows` yields full-width strips — still bounded in height, but you should re-tile early (this routine does, on the output) so downstream steps get true 512 × 512 blocks.

For a reprojection rather than a straight copy, use `gdalwarp` with explicit memory bounds instead of letting it default:

```bash
# -wm bounds warp working memory (MB); creation options force tiled + BIGTIFF.
gdalwarp -t_srs EPSG:32633 \
  -wm 512 --config GDAL_CACHEMAX 256 \
  -co TILED=YES -co BLOCKXSIZE=512 -co BLOCKYSIZE=512 \
  -co COMPRESS=DEFLATE -co BIGTIFF=YES -co NUM_THREADS=ALL_CPUS \
  -multi ortho_in.tif ortho_utm.tif
```

`-wm 512` caps warp scratch memory and `--config GDAL_CACHEMAX 256` caps the block cache; together they bound the two allocations that actually blow up. `-multi` parallelises across the tiled output without raising per-tile memory. Once the export is memory-safe, the choice between driving it from the CLI or from Python is a real tradeoff covered in [GDAL vs rasterio for DEM and orthomosaic export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/).

## Edge-case matrix

These are the input variants that turn a "safe" windowed export back into an OOM, and how to handle each.

| Input variant | Downstream symptom if unchecked | Expected handling |
| --- | --- | --- |
| Striped (untiled) source | `block_windows` yields full-width strips; tall strip still OOMs | Re-tile first, or cap strip height with a custom `Window` |
| `GDAL_CACHEMAX` set as a fraction | Cache scales with RAM; sum with SfM engine OOMs | Set an integer MB value explicitly, not a percentage |
| Output > 4 GB, no BIGTIFF | Create fails or silently truncates near 4 GB | `bigtiff="YES"` / `-co BIGTIFF=YES` |
| Float64 DEM read as whole plane | Double the Float32 footprint, allocation doubles | Windowed read; downcast to Float32 if precision allows |
| `num_threads="all_cpus"` on many cores | Each thread holds a block; peak memory scales with cores | Bound thread count on high-core, low-RAM machines |
| Warp with default `-wm` | Warp scratch grows unbounded on large targets | Always pass an explicit `-wm` in MB |

The striped-source row is the one that most often re-breaks a "fixed" pipeline: windowing a striped raster does not bound memory the way it does on a tiled one, because the smallest readable unit is a full-width strip.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="fixo-t fixo-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fixo-t">Four fixes for an allocation failure, cheapest first</title>
  <desc id="fixo-d">Four remedies in order of cost. Setting GDAL_CACHEMAX to an absolute value that fits the container is a one-line environment change with no effect on output. Reducing the warp thread count lowers concurrent buffers and costs only time. Switching to a windowed block loop bounds memory at one block but requires the export to be rewritten and, for a COG, re-emitted. Splitting the raster into tiles and merging afterwards always works but adds a merge stage and seam handling. Each is annotated with what it costs and what it leaves unchanged.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <rect x="40" y="56" width="185" height="200" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="132" y="86" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">GDAL_CACHEMAX</text>
  <text x="132" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">set an absolute value</text>
  <text x="132" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">that fits the container</text>
  <text x="132" y="170" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">cost: none</text>
  <text x="132" y="198" text-anchor="middle" font-size="11.5" fill="var(--text)">output unchanged</text>
  <text x="132" y="228" text-anchor="middle" font-size="11" fill="var(--muted)">try this first</text>
  <rect x="245" y="56" width="185" height="200" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="337" y="86" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">fewer warp threads</text>
  <text x="337" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">NUM_THREADS lower</text>
  <text x="337" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">fewer concurrent buffers</text>
  <text x="337" y="170" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">cost: wall clock</text>
  <text x="337" y="198" text-anchor="middle" font-size="11.5" fill="var(--text)">output unchanged</text>
  <text x="337" y="228" text-anchor="middle" font-size="11" fill="var(--muted)">near-linear trade</text>
  <rect x="450" y="56" width="185" height="200" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="542" y="86" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">windowed block loop</text>
  <text x="542" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">peak = one block</text>
  <text x="542" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">regardless of size</text>
  <text x="542" y="170" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">cost: a rewrite</text>
  <text x="542" y="198" text-anchor="middle" font-size="11.5" fill="var(--text)">plus a COG re-emit</text>
  <text x="542" y="228" text-anchor="middle" font-size="11" fill="var(--muted)">the durable fix</text>
  <rect x="655" y="56" width="185" height="200" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="747" y="86" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">tile and merge</text>
  <text x="747" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">export pieces separately</text>
  <text x="747" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">stitch afterwards</text>
  <text x="747" y="170" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">cost: a merge stage</text>
  <text x="747" y="198" text-anchor="middle" font-size="11.5" fill="var(--text)">and seam handling</text>
  <text x="747" y="228" text-anchor="middle" font-size="11" fill="var(--muted)">always works, last</text>
  <text x="430" y="300" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">The first two change no pixels. The last two change the shape of the pipeline.</text>
  <text x="430" y="326" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Most allocation failures in containers are solved by the first column alone, which is why it is worth checking before anything is rewritten.</text>
</svg>

*Figure 3 — The four levers in ascending order of disruption. Reaching for the tiling rewrite before checking the cache setting is the common and expensive mistake.*

## Verification snippet

Prove two things after the export: the process peak resident memory stayed within budget, and the output exists and is valid. The block below reads back the result windowed (never whole-plane) and asserts the structural properties that make it memory-safe for the *next* consumer, then reports peak RSS via `resource`.

```python
import resource
import rasterio


def verify_export(path: str, max_peak_mb: float = 1024.0) -> None:
    """Assert the output is valid, tiled, and that peak RSS stayed bounded."""
    with rasterio.open(path) as ds:
        assert ds.width > 0 and ds.height > 0, "output has zero size"
        # Tiled output is the precondition for memory-safe downstream reads.
        assert ds.block_shapes[0][1] != ds.width, "output is striped, not tiled"
        # Windowed read of the first block proves pixels are readable cheaply.
        _, first = next(ds.block_windows(1))
        sample = ds.read(1, window=first)
        assert sample.size > 0, "first block is empty"

    # ru_maxrss is KB on Linux, bytes on macOS; normalise to MB for Linux.
    peak_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0
    assert peak_mb < max_peak_mb, f"peak RSS {peak_mb:.0f} MB exceeded budget"
    print(f"export OK: tiled, readable, peak RSS {peak_mb:.0f} MB")
```

Run this in the same process as the export so `ru_maxrss` reflects the export's real high-water mark. A peak that tracks the whole-raster size means a full-plane read slipped back in somewhere; a peak near one block plus the cache means the windowing held.

## When to escalate

The windowed export bounds *raster* memory, but if the blow-up is upstream of the writer, escalate to the stage that actually owns the data:

- **The OOM is in point-cloud rasterization, not the GeoTIFF write.** If `pdal` or the dense-matching stage is what dies, the raster fix cannot help — stream the cloud instead, following [streaming LAS tiles to avoid out-of-memory kills](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/streaming-las-tiles-to-avoid-oom-kills/) and the broader [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/) guide.
- **The export succeeds but the result is empty or black, not an OOM.** That is a different fault entirely; return to the [troubleshooting DEM and raster export failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/) guide and work the metadata-inspection step.
- **Memory is bounded but the write is now hours long.** The bottleneck has moved from RAM to I/O or compression; tune block size, compression level, and overview strategy in the [exporting Cloud-Optimized GeoTIFFs with rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/) guide.

## Related

- [Troubleshooting DEM and Raster Export Failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/)
- [GDAL vs Rasterio for DEM and Orthomosaic Export](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/gdal-vs-rasterio-for-raster-export/)
- [Streaming LAS Tiles to Avoid Out-of-Memory Kills](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/streaming-las-tiles-to-avoid-oom-kills/)

← [Troubleshooting DEM and Raster Export Failures](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/troubleshooting-dem-and-raster-export-failures/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Decoding GDAL Cannot Allocate Memory on Export",
  "description": "Resolve GDAL 'Cannot allocate memory' errors and OOM kills on large ortho/DEM exports by using windowed block IO, capping GDAL_CACHEMAX, and writing tiled BIGTIFF output.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Pin the GDAL cache to a fixed megabyte budget",
      "text": "Set GDAL_CACHEMAX to an explicit integer megabyte value before opening any dataset so the block cache does not scale with RAM and OOM on a shared machine."
    },
    {
      "@type": "HowToStep",
      "name": "Copy the raster block by block",
      "text": "Iterate the source's native block windows and read/write one tile at a time into a tiled, BIGTIFF GeoTIFF so peak memory is one block plus the cache, not the whole raster."
    },
    {
      "@type": "HowToStep",
      "name": "Bound warp memory for reprojection",
      "text": "For a gdalwarp reprojection pass an explicit -wm in megabytes and --config GDAL_CACHEMAX, and force TILED=YES and BIGTIFF=YES creation options."
    },
    {
      "@type": "HowToStep",
      "name": "Verify peak RSS and output validity",
      "text": "Read the output back windowed, assert it is tiled and readable, and check ru_maxrss to confirm peak resident memory stayed within budget."
    }
  ]
}
</script>
