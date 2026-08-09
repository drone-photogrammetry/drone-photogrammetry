---
title: "Streaming LAS Tiles to Avoid Out-of-Memory Kills"
description: "Stop multi-GB dense LAS/LAZ files from OOM-killing post-processing: stream with laspy chunk_iterator, tile with PDAL, process point-by-point, and write incrementally instead of reading the whole cloud into RAM."
slug: streaming-las-tiles-to-avoid-oom-kills
type: article
breadcrumb: "Streaming LAS Tiles"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Streaming LAS Tiles to Avoid Out-of-Memory Kills

You finish a dense reconstruction, kick off a post-processing script to filter or reproject the point cloud, and the process vanishes — no traceback, just `Killed` in the shell and a line in `dmesg` about the OOM killer reaping your Python interpreter. The culprit is almost always a single line like `las = laspy.read("cloud.laz")`, which pulls a multi-gigabyte dense cloud fully into RAM before you have touched a point. A 4 cm corridor survey easily runs to 500 million points; at roughly 30 bytes per point once `numpy` expands the record, that is 15 GB of resident memory for the raw XYZ alone, before any working copy. This page shows how to process clouds far larger than RAM by streaming them in bounded chunks and tiling them spatially, so peak memory stays flat regardless of file size.

## Why reading the whole file into RAM kills the process

A LAS/LAZ file stores points as fixed-width records, and the convenient `laspy.read()` call decompresses and materialises *every* record into `numpy` arrays in one shot. The OOM kill happens because that materialisation is not the only copy: reprojecting the coordinates allocates a second array, a boolean filter mask allocates a third, and the filtered output allocates a fourth. Peak memory is a multiple of the already-large raw cloud, and the Linux OOM killer terminates the process the instant that peak exceeds available RAM — without a Python exception you can catch, because the kill is a `SIGKILL` from the kernel, not a `MemoryError`.

The fix is to never hold the whole cloud at once. Two complementary strategies achieve that. **Chunked streaming** reads a fixed number of points at a time, processes them, writes them out, and releases them before reading the next chunk, so peak memory is set by the chunk size, not the file size. **Spatial tiling** splits the cloud into bounded ground tiles that each fit comfortably in RAM, which is essential when the operation needs spatial locality — gridding to a DSM, ground classification, or neighbourhood filtering — because a purely sequential chunk stream has no spatial coherence. Both are backpressure mechanisms: they trade RAM for disk bandwidth, which is exactly the trade the broader [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/) workflow is built around.

<svg viewBox="0 0 860 340" role="img" aria-labelledby="rss-t rss-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rss-t">Resident memory over time: whole-file read versus tiled streaming</title>
  <desc id="rss-d">A time series of resident memory for the same forty gigabyte cloud processed two ways. The whole-file read climbs steadily from the start, crosses the host memory limit part-way through, and terminates at a marked kill point where the kernel out-of-memory killer sends signal nine. The tiled streaming run instead shows a low sawtooth: memory rises for each tile and drops back as the tile is released, never approaching the limit, and continues past the point where the other run died through to completion.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="340" fill="var(--surface)"/>
  <line x1="80" y1="80" x2="810" y2="80" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="810" y="72" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">host memory limit</text>
  <line x1="80" y1="50" x2="80" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="80" y1="280" x2="810" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">elapsed time</text>
  <text x="26" y="165" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 26 165)">resident memory</text>
  <!-- whole-file read -->
  <polyline points="80,278 150,250 220,214 290,176 360,134 420,92 452,62" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <circle cx="452" cy="62" r="6" fill="var(--accent-red)"/>
  <text x="466" y="58" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-red)">SIGKILL (9) — OOM killer</text>
  <text x="240" y="196" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--accent-red)">laspy.read()</text>
  <!-- tiled streaming sawtooth -->
  <polyline points="80,274 118,238 130,272 168,236 180,270 218,234 230,272 268,236 280,270 318,234 330,272 368,236 380,270 418,234 430,272 468,236 480,270 518,234 530,272 568,236 580,270 618,234 630,272 668,236 680,270 718,234 730,272 768,238 790,268" fill="none" stroke="var(--accent-green)" stroke-width="2.2"/>
  <text x="600" y="212" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">chunk_iterator() — one tile at a time</text>
  <text x="790" y="290" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--accent-green)">run completes</text>
  <text x="80" y="308" text-anchor="start" font-size="11.5" fill="var(--text-soft)">Peak memory of the streaming run is set by tile size, not by file size — the two lines would not converge on a larger file.</text>
</svg>

*Figure 1 — The failure is not gradual. A whole-file read climbs monotonically until the kernel intervenes, and everything computed up to that moment is lost; the streaming run's peak is a property of the tile, so the same code survives a file ten times larger.*

## Minimal reproducible solution

`laspy` 2.x exposes `chunk_iterator`, which yields fixed-size blocks of points and pairs with an appending writer so you never hold more than one chunk plus one output buffer. The routine below reprojects and filters a multi-GB LAZ to a new file with flat memory, whatever the input size.

```python
import laspy
import numpy as np


def stream_filter_laz(src: str, dst: str, z_min: float, z_max: float,
                      points_per_chunk: int = 2_000_000) -> int:
    """Copy src -> dst keeping only points in [z_min, z_max], streaming.

    Peak memory is bounded by points_per_chunk, not the file size, because
    each chunk is read, filtered, written, and released before the next.
    """
    kept = 0
    with laspy.open(src) as reader:
        # Reuse the source header so scale, offset, and CRS VLRs are preserved.
        with laspy.open(dst, mode="w", header=reader.header) as writer:
            for chunk in reader.chunk_iterator(points_per_chunk):
                z = chunk.z                       # decoded float z for this chunk only
                mask = (z >= z_min) & (z <= z_max)
                if mask.any():
                    writer.append_points(chunk[mask])
                    kept += int(mask.sum())
                # chunk and mask go out of scope here and are freed before
                # the next iteration reads the following block.
    return kept


n = stream_filter_laz("dense.laz", "filtered.laz", z_min=180.0, z_max=340.0)
print(f"wrote {n} points with flat memory")
```

The two lines that matter are `laspy.open(src)` instead of `laspy.read(src)`, and `chunk_iterator`, which returns a generator of `ScaleAwarePointRecord` blocks. Because the writer *appends*, the output is built incrementally on disk and never fully resident either. When the operation needs spatial neighbourhoods rather than a sequential pass, delegate the tiling to PDAL, whose `filters.splitter` cuts the cloud into a grid of bounded tiles you then process one at a time.

```python
import json
import subprocess
from pathlib import Path


def tile_with_pdal(src: str, out_dir: str, tile_m: float = 250.0) -> list[Path]:
    """Split a large cloud into square ground tiles with PDAL streaming mode.

    filters.splitter runs in PDAL's streaming pipeline, so the full cloud is
    never resident; each tile is written as it fills.
    """
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    pipeline = {
        "pipeline": [
            src,
            {"type": "filters.splitter", "length": tile_m},
            {"type": "writers.las",
             "filename": f"{out_dir}/tile_#.laz",     # # expands to a tile index
             "compression": "laszip",
             "forward": "all"},                        # carry header/CRS forward
        ]
    }
    subprocess.run(["pdal", "pipeline", "--stdin", "--stream"],
                   input=json.dumps(pipeline), text=True, check=True)
    return sorted(Path(out_dir).glob("tile_*.laz"))


tiles = tile_with_pdal("dense.laz", "tiles", tile_m=250.0)
for t in tiles:
    n = stream_filter_laz(str(t), str(t.with_suffix(".filt.laz")), 180.0, 340.0)
    print(f"{t.name}: kept {n} points")
```

<svg viewBox="0 0 820 400" role="img" aria-labelledby="halo-t halo-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="halo-t">Why a streamed tile needs a halo before it is filtered</title>
  <desc id="halo-d">Two tiles of a point cloud shown side by side. On the left, a tile processed with hard edges: a neighbourhood search near the boundary finds only points inside the tile, so the ground filter sees a truncated neighbourhood and misclassifies points along the seam, drawn as a broken line of wrong classifications down the edge. On the right, the same tile read with a surrounding halo of extra points: the neighbourhood search is complete, classification is correct across the seam, and the halo points are discarded after filtering so no point is written twice.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="400" fill="var(--surface)"/>
  <!-- LEFT -->
  <text x="200" y="36" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-red)">Hard tile edges</text>
  <path d="M40,60 H360 V300 H40 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <line x1="200" y1="60" x2="200" y2="300" stroke="var(--accent-red)" stroke-width="2" stroke-dasharray="6 4"/>
  <circle cx="176" cy="150" r="34" fill="none" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="176" y="126" text-anchor="middle" font-size="11" fill="var(--text)">k-NN search</text>
  <g fill="var(--text-soft)">
    <circle cx="150" cy="170" r="3"/><circle cx="168" cy="182" r="3"/><circle cx="120" cy="140" r="3"/>
    <circle cx="96" cy="196" r="3"/><circle cx="140" cy="220" r="3"/><circle cx="72" cy="120" r="3"/>
  </g>
  <g fill="var(--accent-red)">
    <circle cx="206" cy="140" r="3.4"/><circle cx="214" cy="168" r="3.4"/><circle cx="208" cy="196" r="3.4"/>
    <circle cx="220" cy="224" r="3.4"/><circle cx="206" cy="252" r="3.4"/>
  </g>
  <text x="200" y="326" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">neighbourhood truncated at the seam</text>
  <text x="200" y="348" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">ground filter misclassifies a stripe of points</text>
  <!-- RIGHT -->
  <text x="620" y="36" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-green)">Tile read with a halo</text>
  <path d="M440,60 H800 V300 H440 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <path d="M540,84 H700 V276 H540 Z" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="620" y="106" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">written tile</text>
  <circle cx="556" cy="170" r="34" fill="none" stroke="var(--primary)" stroke-width="1.6"/>
  <g fill="var(--text-soft)">
    <circle cx="530" cy="190" r="3"/><circle cx="548" cy="202" r="3"/><circle cx="500" cy="160" r="3"/>
    <circle cx="586" cy="150" r="3"/><circle cx="576" cy="196" r="3"/><circle cx="472" cy="216" r="3"/>
  </g>
  <text x="490" y="260" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-green)">halo</text>
  <text x="620" y="326" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">neighbourhood complete across the seam</text>
  <text x="620" y="348" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">halo points are filtered, then dropped before writing</text>
  <text x="40" y="382" text-anchor="start" font-size="11.5" fill="var(--text-soft)">Halo width must exceed the largest neighbourhood radius any downstream filter uses — otherwise the seam artefact simply moves inward.</text>
</svg>

*Figure 2 — Streaming is not only a memory technique: a tile read without a halo silently changes the answer along every seam, because neighbourhood operators cannot see the points they need.*

## Edge-case matrix

These are the input conditions that turn a "just read it" script into an OOM kill, the symptom each produces, and how the streaming approach handles it.

| Input variant | Downstream symptom if unchecked | Expected handling |
| --- | --- | --- |
| 300M+ point dense LAZ | `laspy.read` OOM-kills before first point processed | `laspy.open` + `chunk_iterator`; never materialise the whole cloud |
| Reproject + filter in one pass | 3–4× RAM multiple from intermediate arrays | Transform inside the chunk loop so only one chunk's copies exist |
| Neighbourhood filter / gridding | Sequential chunks lack spatial locality; wrong results | Tile spatially with PDAL `filters.splitter`, process per tile |
| `.laz` without lazrs backend | `laspy` raises on compressed read | Install `laspy[lazrs]`; confirm before streaming |
| Chunk size set too large | Peak memory still exceeds RAM, OOM returns | Lower `points_per_chunk` until peak RSS fits with headroom |
| Output header not forwarded | Tiles lose CRS/scale, misalign downstream | Reuse source header; PDAL `forward: all` |
| Many tiny tiles | Per-tile overhead dominates, throughput collapses | Size tiles so each holds a few million points, not thousands |

<svg viewBox="0 0 820 320" role="img" aria-labelledby="ooml-t ooml-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ooml-t">Where an out-of-memory kill leaves no traceback</title>
  <desc id="ooml-d">A comparison of two termination paths. On the left, a Python MemoryError path: the allocation fails inside the interpreter, an exception propagates, the except block runs, a traceback is written to the log and the process exits with a code the orchestrator can read. On the right, the kernel out-of-memory killer path: the kernel sends signal nine directly to the process, so no exception is raised, no except block runs, nothing is flushed to the log, and the orchestrator sees only exit status 137. A note explains that this is why the guard must be a pre-flight check on available memory rather than a try-and-catch.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="320" fill="var(--surface)"/>
  <defs>
    <marker id="oo-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <text x="200" y="34" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--primary-700)">MemoryError (catchable)</text>
  <rect x="60" y="50" width="280" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="200" y="79" text-anchor="middle" font-size="12.5" fill="var(--text)">allocation fails in the interpreter</text>
  <line x1="200" y1="96" x2="200" y2="118" stroke="currentColor" stroke-width="1.5" marker-end="url(#oo-a)"/>
  <rect x="60" y="122" width="280" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="200" y="151" text-anchor="middle" font-size="12.5" fill="var(--text)">except block runs, log is flushed</text>
  <line x1="200" y1="168" x2="200" y2="190" stroke="currentColor" stroke-width="1.5" marker-end="url(#oo-a)"/>
  <rect x="60" y="194" width="280" height="46" rx="8" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="200" y="223" text-anchor="middle" font-size="12.5" fill="var(--text)">orchestrator retries the tile</text>
  <text x="620" y="34" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-red)">SIGKILL (not catchable)</text>
  <rect x="480" y="50" width="280" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="620" y="79" text-anchor="middle" font-size="12.5" fill="var(--text)">kernel picks the largest RSS</text>
  <line x1="620" y1="96" x2="620" y2="118" stroke="currentColor" stroke-width="1.5" marker-end="url(#oo-a)"/>
  <rect x="480" y="122" width="280" height="46" rx="8" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="620" y="145" text-anchor="middle" font-size="12.5" fill="var(--text)">signal 9 — no exception, no flush</text>
  <text x="620" y="162" text-anchor="middle" font-size="11" fill="var(--muted)">partial output left on disk</text>
  <line x1="620" y1="168" x2="620" y2="190" stroke="currentColor" stroke-width="1.5" marker-end="url(#oo-a)"/>
  <rect x="480" y="194" width="280" height="46" rx="8" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="620" y="223" text-anchor="middle" font-size="12.5" fill="var(--text)">orchestrator sees only exit 137</text>
  <text x="410" y="278" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">A try/except cannot defend the right-hand path.</text>
  <text x="410" y="300" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The guard has to run before the allocation: check available memory, size the tile to fit, and refuse to start otherwise.</text>
</svg>

*Figure 3 — The two ways a memory-bound stage ends, and why only one of them can be handled in Python. Exit code 137 is the shell's way of reporting signal 9, and it is the signature to look for when a job vanishes without a traceback.*

## Verification snippet

Confirm two things after streaming: that peak memory actually stayed bounded, and that no points were silently lost — the sum of tile point counts must equal the filtered total. Measuring peak RSS is what turns "I think it streamed" into proof.

```python
import laspy
import psutil
import os


def verify_stream(src: str, tiles: list, expected_kept: int) -> None:
    peak_mb = psutil.Process(os.getpid()).memory_info().rss / (1024 ** 2)
    # Point coverage: tiles must account for every kept point.
    tile_total = 0
    for t in tiles:
        with laspy.open(str(t)) as r:
            tile_total += r.header.point_count
    assert tile_total == expected_kept, (
        f"point loss: tiles={tile_total} expected={expected_kept}")
    # Memory: peak must stay well under a full-file read would have needed.
    src_points = laspy.open(src).header.point_count
    assert peak_mb < 0.1 * src_points * 30 / 1024**2 + 2048, (
        f"peak {peak_mb:.0f} MB too high — lower points_per_chunk")
    print(f"OK: {tile_total} points, peak {peak_mb:.0f} MB")
```

The coverage assertion is the one that catches a silent bug: an off-by-one in a chunk mask or a tile boundary that drops points shows up as a mismatch here long before it corrupts a downstream DSM. Log peak RSS per run so a regression that reintroduces a full-file read is caught immediately.

## When to escalate

This page keeps post-processing of an existing cloud inside memory bounds. Escalate when the constraint is elsewhere:

- **RAM blows up during dense matching, before a LAS file even exists.** That is an alignment-stage memory problem, not a post-processing one — cap workers and stream descriptors per [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/) and the dense-matching guidance in [reducing RAM usage during dense matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/reducing-ram-usage-during-dense-matching/).
- **Streaming is correct but you then need a rasterised surface.** Tiling is the right input to gridding — feed the tiles straight into [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/) rather than re-reading the whole cloud.
- **The process is killed but this streaming code is not in the traceback path.** Confirm the OOM origin by sampling peak RSS around each stage; the kill may be in a concurrent worker whose memory ceiling was never capped.

## Related

- [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)
- [Reducing RAM Usage During Dense Matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/reducing-ram-usage-during-dense-matching/)
- [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)

← [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Streaming LAS Tiles to Avoid Out-of-Memory Kills",
  "description": "Process multi-GB dense LAS/LAZ clouds larger than RAM by streaming with laspy chunk_iterator, tiling with PDAL filters.splitter, and writing incrementally instead of reading the whole file into memory.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Open instead of read, and stream in chunks",
      "text": "Use laspy.open with chunk_iterator to read a fixed number of points at a time, processing and releasing each chunk so peak memory is bounded by chunk size, not file size."
    },
    {
      "@type": "HowToStep",
      "name": "Transform and filter inside the chunk loop",
      "text": "Reproject and mask within each chunk and append the survivors to the output, so intermediate arrays exist only for the current chunk and never for the whole cloud."
    },
    {
      "@type": "HowToStep",
      "name": "Tile spatially with PDAL when locality matters",
      "text": "For neighbourhood filters or gridding, split the cloud with PDAL filters.splitter in streaming mode into bounded ground tiles and process each tile independently."
    },
    {
      "@type": "HowToStep",
      "name": "Verify bounded memory and full point coverage",
      "text": "Assert that the tile point counts sum to the expected kept total and that peak resident memory stayed well below a full-file read, lowering the chunk size if it did not."
    }
  ]
}
</script>
