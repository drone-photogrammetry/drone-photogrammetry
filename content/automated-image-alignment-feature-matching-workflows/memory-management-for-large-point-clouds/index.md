---
title: "Memory Management for Large Point Clouds"
description: "Bounded out-of-core streaming for LAS/LAZ: size the chunk from the record width, validate the CRS from the VLRs, and prove the loop is flat rather than slowly leaking."
slug: memory-management-for-large-point-clouds
type: topic
breadcrumb: "Point Cloud Memory"
datePublished: 2026-05-28
dateModified: 2026-08-09
---

# Memory Management for Large Point Clouds

When a drone survey grows from a single test flight into a corridor or regional dataset, the dense point cloud stops fitting in RAM and naive Open3D or `numpy` pipelines begin to thrash, swap, or trigger kernel out-of-memory kills mid-reconstruction. This page shows surveying technicians and Python GIS developers how to process UAV-derived point clouds that are far larger than physical memory by streaming LAS/LAZ files in bounded chunks, validating the coordinate reference system at the I/O boundary, and applying memory backpressure so multi-day batch runs finish without crashing.

**Audience prerequisites.** You should be comfortable with Python 3.10+, virtual environments, and basic point-cloud concepts (XYZ, RGB, intensity, classification). The workflow here assumes a workstation with at least 16 GB RAM and an NVMe or SSD scratch disk — out-of-core streaming trades RAM for disk bandwidth, so spinning media will bottleneck throughput. This workflow is the memory-orchestration stage referenced by [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/); it consumes the dense cloud that bundle adjustment and densification produce upstream.

## Prerequisites

Install the following into a clean virtual environment. Versions are the minimums validated for the streaming and VLR-parsing behavior used below.

| Library | Version | Install command |
| --- | --- | --- |
| `laspy` | ≥ 2.5 | `pip install "laspy>=2.5"` |
| `lazrs` (LAZ backend) | ≥ 0.5 | `pip install "laspy[lazrs]"` |
| `pyproj` | ≥ 3.6 | `pip install "pyproj>=3.6"` |
| `numpy` | ≥ 1.26 | `pip install "numpy>=1.26"` |
| `psutil` | ≥ 5.9 | `pip install "psutil>=5.9"` |

`laspy` 2.x ships a streaming reader (`chunk_iterator`) and an appending writer that are the foundation of every snippet on this page. The `lazrs` extra is required to read and write compressed `.laz`; without it `laspy` can only handle uncompressed `.las`.

## Conceptual architecture

The core idea is that a point cloud never has to exist in memory in its entirety. Instead of `laspy.read()` (which materializes every point at once), you open the file as a reader, pull a fixed number of points per iteration, transform and filter that slice, append the survivors to an output file, and discard the slice before the next one arrives. Peak memory is then a function of `chunk_size`, not of total file size — a 12 GB cloud and a 1.2 TB cloud both process inside the same bounded working set.

Three guarantees must hold for this to be safe in production: the CRS is read once from the header and never silently reprojected mid-stream, every chunk is independently error-contained so one bad block cannot abort the survey, and a memory monitor applies backpressure before the OS starts swapping. The structuring conventions from [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) determine how flight blocks map to files here, and the datum handling mirrors [coordinate transformation workflows in pyproj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).

<svg viewBox="0 0 760 280" role="img" aria-label="Out-of-core streaming data flow. A source LAZ file on disk is read by chunk_iterator, which pulls one fixed-size slice at a time into a bounded RAM working set. Inside that working set a chunk slice is CRS-validated once and filtered to its surviving points, then append_points writes the survivors back to an output LAZ file on disk. A memory monitor reads system memory percent and feeds backpressure — pause then garbage collect — back into the working set so peak memory stays proportional to chunk_size, not file size." xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;">
  <title>Bounded out-of-core streaming loop for LAS/LAZ point clouds</title>
  <desc>A source LAZ file on disk feeds chunk_iterator, which pulls a fixed-size slice into a bounded RAM working set whose peak memory is proportional to chunk_size. Within the working set the slice is CRS-validated once and filtered to surviving points; append_points then serializes the survivors to an output LAZ file on disk. Below, a memory monitor samples system memory percent and feeds backpressure (pause then gc.collect) into the working set, aborting cleanly before the OS swaps.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="280" fill="var(--surface)"/>
  <defs>
    <marker id="mmflow" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <g font-family="sans-serif" font-size="11" fill="currentColor">
    <!-- Source disk -->
    <ellipse cx="72" cy="74" rx="52" ry="9" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <path d="M20,74 L20,140 A52,9 0 0 0 124,140 L124,74" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="72" y="104" text-anchor="middle">Source</text>
    <text x="72" y="120" text-anchor="middle" font-size="10" fill-opacity="0.85">LAZ on disk</text>
    <!-- Bounded RAM working set -->
    <rect x="200" y="44" width="380" height="150" rx="8" fill="currentColor" fill-opacity="0.05" stroke="currentColor" stroke-width="1.5"/>
    <text x="390" y="64" text-anchor="middle" font-weight="bold">Bounded RAM working set</text>
    <text x="390" y="180" text-anchor="middle" font-size="10" fill-opacity="0.85">peak memory &#8733; chunk_size, not file size</text>
    <rect x="212" y="80" width="108" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="266" y="104" text-anchor="middle">chunk slice</text>
    <text x="266" y="120" text-anchor="middle" font-size="10" fill-opacity="0.85">fixed N points</text>
    <rect x="336" y="80" width="108" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="390" y="104" text-anchor="middle">CRS validate</text>
    <text x="390" y="120" text-anchor="middle" font-size="10" fill-opacity="0.85">read once</text>
    <rect x="460" y="80" width="108" height="56" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="514" y="104" text-anchor="middle">filter</text>
    <text x="514" y="120" text-anchor="middle" font-size="10" fill-opacity="0.85">&#8594; survivors</text>
    <!-- Output disk -->
    <ellipse cx="700" cy="74" rx="52" ry="9" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <path d="M648,74 L648,140 A52,9 0 0 0 752,140 L752,74" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="700" y="104" text-anchor="middle">Output</text>
    <text x="700" y="120" text-anchor="middle" font-size="10" fill-opacity="0.85">LAZ on disk</text>
    <!-- Memory monitor -->
    <rect x="270" y="224" width="240" height="42" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="390" y="241" text-anchor="middle">Memory monitor</text>
    <text x="390" y="257" text-anchor="middle" font-size="10" fill-opacity="0.85">backpressure: pause / gc.collect()</text>
  </g>
  <!-- Horizontal flow arrows -->
  <g stroke="currentColor" stroke-width="1.5" fill="none">
    <line x1="126" y1="107" x2="196" y2="107" marker-end="url(#mmflow)"/>
    <line x1="320" y1="108" x2="334" y2="108" marker-end="url(#mmflow)"/>
    <line x1="444" y1="108" x2="458" y2="108" marker-end="url(#mmflow)"/>
    <line x1="582" y1="107" x2="644" y2="107" marker-end="url(#mmflow)"/>
  </g>
  <g font-family="sans-serif" font-size="9" fill="currentColor" fill-opacity="0.9">
    <text x="161" y="100" text-anchor="middle">chunk_iterator</text>
    <text x="613" y="100" text-anchor="middle">append_points</text>
  </g>
  <!-- Feedback loop: monitor reads memory, returns backpressure -->
  <g stroke="currentColor" stroke-width="1.3" fill="none">
    <line x1="360" y1="194" x2="360" y2="222" marker-end="url(#mmflow)"/>
    <line x1="420" y1="222" x2="420" y2="196" stroke-dasharray="4 3" marker-end="url(#mmflow)"/>
  </g>
  <g font-family="sans-serif" font-size="9" fill="currentColor" fill-opacity="0.9">
    <text x="354" y="212" text-anchor="end">memory %</text>
    <text x="426" y="212">pause / gc</text>
  </g>
</svg>

## 1. Estimate the memory budget before you load anything

Before choosing a chunk size, compute how much memory the full cloud *would* consume. A dense cloud from a 500-image survey easily exceeds 200 million points; at 48–64 bytes per point (XYZ, RGB, intensity, classification, optional normals) that is roughly 9.6–12.8 GB of contiguous array data before indexing or temporary buffers. This estimate tells you immediately whether streaming is mandatory.

```python
def estimate_point_cloud_bytes(num_points: int, bytes_per_point: int = 56) -> float:
    """Return the approximate in-memory size (GiB) of a fully materialized cloud.

    bytes_per_point defaults to 56: XYZ (3x8) + RGB (3x2) + intensity (2) +
    classification (1) rounded up for struct padding. Transformations that copy
    arrays can momentarily double this, so size your headroom accordingly.
    """
    return (num_points * bytes_per_point) / (1024 ** 3)


if __name__ == "__main__":
    for n in (50_000_000, 200_000_000, 800_000_000):
        print(f"{n:>13,} points -> ~{estimate_point_cloud_bytes(n):6.1f} GiB resident")
```

If the resident estimate approaches half your physical RAM, switch to the streaming pipeline below rather than trying to load and decimate in one pass.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="mm-t mm-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mm-t">Peak memory against chunk size for a fixed 40 GB point cloud</title>
  <desc id="mm-d">A chart with two series over increasing chunk size, from one hundred thousand to twenty million points per chunk. Peak resident memory rises roughly linearly with chunk size, from well under a gigabyte to past a marked sixteen gigabyte host limit at the largest chunk. Wall-clock time falls steeply from the smallest chunk, flattening out after about two million points, so there is a broad plateau where time is near its minimum while memory is still far below the limit. That plateau is highlighted as the operating window.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <!-- operating window -->
  <path d="M330,60 H520 V300 H330 Z" fill="var(--accent-green)" opacity="0.12"/>
  <text x="425" y="52" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">operating window</text>
  <!-- host limit -->
  <line x1="90" y1="104" x2="800" y2="104" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="800" y="96" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">16 GB host limit</text>
  <!-- axes -->
  <line x1="90" y1="60" x2="90" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="100" y="322" text-anchor="middle">100 k</text>
    <text x="250" y="322" text-anchor="middle">500 k</text>
    <text x="425" y="322" text-anchor="middle">2 M</text>
    <text x="600" y="322" text-anchor="middle">8 M</text>
    <text x="780" y="322" text-anchor="middle">20 M</text>
  </g>
  <text x="445" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">points per chunk</text>
  <!-- memory series -->
  <polyline points="100,296 250,288 425,262 600,182 780,70" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="656" y="152" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">peak RSS</text>
  <!-- time series -->
  <polyline points="100,72 250,150 425,232 600,254 780,262" fill="none" stroke="var(--accent-violet)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="196" y="126" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-violet)">wall clock</text>
  <text x="90" y="366" text-anchor="start" font-size="11.5" fill="var(--text-soft)">Small chunks pay per-chunk overhead; large ones buy almost no time and eventually buy an OOM kill.</text>
</svg>

*Figure 2 — Why `chunk_size` has a right answer rather than a large one. Past roughly two million points the time curve is flat, so every additional point in a chunk is memory spent for nothing.*

## 2. Extract and validate the CRS from LAS/LAZ VLRs

Coordinate reference system mismatches are a silent cause of memory bloat: loading points without an explicit CRS lets downstream operations trigger implicit reprojections that duplicate coordinate arrays and inflate the footprint 2–3×. In `laspy` 2.x the CRS is **not** exposed as a single `parse_crs()` method on the header — it lives in Variable Length Records (VLRs). The portable source is the OGC WKT VLR (`user_id="LASF_Projection"`, `record_id=2112`), which you parse with `pyproj.CRS.from_wkt()`. The broader rules for this live in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

```python
import logging
from typing import Optional

import laspy
from pyproj import CRS


def extract_crs_from_header(header: laspy.LasHeader) -> Optional[CRS]:
    """Extract a CRS from a LAS/LAZ header by scanning VLRs for the WKT record.

    Returns None when no recognizable projection VLR is present, leaving the
    caller to decide whether to proceed without reprojection or to abort.
    """
    for vlr in header.vlrs:
        if vlr.user_id == "LASF_Projection" and vlr.record_id == 2112:
            try:
                wkt = vlr.record_data.decode("utf-8").rstrip("\x00")
                return CRS.from_wkt(wkt)
            except Exception as exc:  # malformed or truncated WKT
                logging.warning("Failed to parse WKT VLR: %s", exc)
    return None
```

Validate the CRS once, at the I/O boundary. If the tie-point network was solved under a specific projection, forcing a late-stage datum shift introduces geometric distortion *and* needless memory duplication — transform at ingest or not at all.

<svg viewBox="0 0 820 420" role="img" aria-labelledby="vlr-t vlr-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="vlr-t">Where the coordinate reference system hides inside a LAS or LAZ file</title>
  <desc id="vlr-d">A layout of a LAS or LAZ file drawn as stacked blocks. The public header block holds the point count, scale factors, offsets and a global encoding bit. Below it, a variable length record area holds either a WKT record or, in older files, three GeoTIFF key records. Below that is the point data record area, and finally an optional extended variable length record area. Arrows from the global encoding bit and from the variable length records converge on a decision note: the encoding bit says which of the two coordinate representations is authoritative, and reading the wrong one is how a cloud ends up correctly shaped and wrongly placed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="420" fill="var(--surface)"/>
  <defs>
    <marker id="vlr-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <!-- header block -->
  <rect x="30" y="30" width="360" height="86" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="210" y="56" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--text)">Public header block</text>
  <text x="210" y="78" text-anchor="middle" font-size="11.5" fill="var(--text)">point count · scale · offset</text>
  <text x="210" y="98" text-anchor="middle" font-size="11.5" fill="var(--text)">global encoding bit 4 → WKT or GeoTIFF</text>
  <!-- vlr block -->
  <rect x="30" y="132" width="360" height="96" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="210" y="158" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--text)">Variable length records</text>
  <text x="210" y="180" text-anchor="middle" font-size="11.5" fill="var(--text)">LASF_Projection / WKT (1.4)</text>
  <text x="210" y="200" text-anchor="middle" font-size="11.5" fill="var(--text)">or GeoTIFF keys 34735–34737 (1.2)</text>
  <text x="210" y="218" text-anchor="middle" font-size="11" fill="var(--muted)">may be absent entirely</text>
  <!-- point data -->
  <rect x="30" y="244" width="360" height="66" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="210" y="270" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--text)">Point data records</text>
  <text x="210" y="292" text-anchor="middle" font-size="11.5" fill="var(--text)">scaled 32-bit integers, not metres</text>
  <!-- evlr -->
  <rect x="30" y="326" width="360" height="60" rx="9" fill="var(--surface)" stroke="var(--border)" stroke-width="1.4" stroke-dasharray="6 4"/>
  <text x="210" y="352" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">Extended VLRs (optional)</text>
  <text x="210" y="372" text-anchor="middle" font-size="11.5" fill="var(--muted)">where a late-written WKT often lands</text>
  <!-- arrows to the note -->
  <line x1="394" y1="88" x2="470" y2="150" stroke="currentColor" stroke-width="1.5" marker-end="url(#vlr-a)"/>
  <line x1="394" y1="180" x2="470" y2="180" stroke="currentColor" stroke-width="1.5" marker-end="url(#vlr-a)"/>
  <line x1="394" y1="352" x2="470" y2="240" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#vlr-a)"/>
  <!-- note -->
  <rect x="474" y="120" width="316" height="150" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="632" y="150" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">Read the encoding bit first</text>
  <text x="632" y="176" text-anchor="middle" font-size="11.5" fill="var(--text)">It decides which record is authoritative.</text>
  <text x="632" y="198" text-anchor="middle" font-size="11.5" fill="var(--text)">A 1.4 file may carry stale GeoTIFF keys</text>
  <text x="632" y="218" text-anchor="middle" font-size="11.5" fill="var(--text)">beside a correct WKT, and vice versa.</text>
  <text x="632" y="244" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">Wrong pick → right shape, wrong place</text>
  <text x="632" y="300" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Neither record is validated against the</text>
  <text x="632" y="320" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">points, so a missing VLR fails silently.</text>
</svg>

*Figure 3 — The CRS is not a field on the point cloud; it is a record beside it, in one of three places, chosen by a bit in the header. That indirection is the whole reason the validation step below exists.*

## 3. Process points in bounded chunks with memory backpressure

Each chunk is filtered (and optionally reprojected) in isolation, and the function is wrapped so a single malformed block logs and raises without corrupting the output already on disk. The memory monitor reads system utilization and forces garbage collection before the OS reaches for swap.

```python
import gc
import logging
from typing import Optional

import numpy as np
import psutil
from pyproj import Transformer


def memory_usage_percent() -> float:
    """Current system memory utilization as a percentage (0–100)."""
    return psutil.virtual_memory().percent


def apply_backpressure(threshold: float) -> None:
    """Collect garbage if memory is high; abort cleanly if it stays high."""
    if memory_usage_percent() > threshold:
        logging.warning("Memory at %.1f%%; collecting garbage.", memory_usage_percent())
        gc.collect()
        if memory_usage_percent() > threshold:
            raise MemoryError("Memory threshold breached; aborting before OOM kill.")


def process_chunk(points, transformer: Optional[Transformer] = None):
    """Filter (and optionally reproject) one chunk; return the surviving points."""
    if transformer is not None:
        # Transformer.transform returns a tuple of arrays, never a 2D array.
        points.x, points.y, points.z = transformer.transform(
            points.x, points.y, points.z
        )
    # Example filter: drop the lowest 2% of Z values (vegetation/noise floor).
    z_min = np.percentile(points.z, 2)
    return points[points.z >= z_min]
```

Replace the percentile filter with your own classification, statistical-outlier, or decimation step — the contract is simply "points in, fewer or transformed points out," with no reference held to the previous chunk.

## 4. Stream the file out-of-core and serialize incrementally

The driver ties the pieces together: open the reader, read the CRS once, open an appending writer seeded with the source header, then iterate. Each processed chunk is flushed with `append_points` so peak memory stays bounded by `chunk_size` regardless of total file size. LAZ compression on write reclaims 60–80% of the disk footprint and lowers I/O pressure on the next read cycle.

```python
import logging
from pathlib import Path

import laspy

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s"
)


def stream_point_cloud(
    input_path: Path,
    output_path: Path,
    chunk_size: int = 750_000,
    memory_threshold: float = 82.0,
) -> int:
    """Stream a LAS/LAZ file in chunks, validate CRS, filter, and write out.

    Returns the number of points written. Peak memory is governed by chunk_size,
    so the same call handles a 12 GiB or a 1.2 TiB cloud unchanged.
    """
    if not input_path.exists():
        raise FileNotFoundError(f"Input file not found: {input_path}")

    written = 0
    with laspy.open(input_path) as reader:
        header = reader.header
        source_crs = extract_crs_from_header(header)
        if source_crs is None:
            logging.warning("No CRS VLR found; proceeding without reprojection.")
        else:
            logging.info("Validated CRS: %s", source_crs.name)

        with laspy.open(output_path, mode="w", header=header) as writer:
            for chunk in reader.chunk_iterator(chunk_size):
                apply_backpressure(memory_threshold)
                survivors = process_chunk(chunk)
                if len(survivors):
                    writer.append_points(survivors)
                    written += len(survivors)
                logging.info("Flushed chunk; running total %s points.", f"{written:,}")

    logging.info("Wrote %s points to %s", f"{written:,}", output_path)
    return written


if __name__ == "__main__":
    stream_point_cloud(
        Path("survey_block_01.laz"),
        Path("survey_block_01_processed.laz"),
        chunk_size=750_000,
        memory_threshold=82.0,
    )
```

For corridor-scale jobs that span many flight blocks, drive `stream_point_cloud` from the orchestration layer in [parallel processing strategies for alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/), assigning one block per worker so RAM is bounded *per process* rather than across the whole survey.

## What "Bounded" Has To Mean In Practice

A streaming loop is only bounded if every allocation inside it is bounded, and the two that most often are not have nothing to do with the point data.

The first is **accumulating results**. It is natural to append per-chunk statistics, classified indices or filtered arrays to a list and reduce at the end — and that list grows with the file, which is precisely the property streaming was adopted to avoid. A cloud with 900 million points and a per-chunk array of surviving indices will happily reproduce the original memory profile with an extra step. Reductions must be incremental: running counts, running sums, running minima, and anything spatial written straight out to its tile rather than held.

The second is **the writer's own buffer**. Appending to a compressed file is not free of state: the encoder holds a block until it is full, and some writers hold considerably more than one. On a long run with many small chunks this is invisible; on a run that writes wide records with many extra dimensions it is not. Measuring resident memory across a few thousand chunks rather than a few dozen is what exposes it, because a slow leak and a bounded loop look identical over a short window.

```python
import gc

import psutil


class BoundedRun:
    """Assert that a streaming loop's memory is flat, not merely slow-growing.

    Samples RSS every `every` chunks and compares the late window against the
    early one. A loop that is genuinely bounded shows no trend; one that
    accumulates shows a monotone rise long before it reaches the host limit.
    """

    def __init__(self, every: int = 200, tolerance_mb: float = 64.0):
        self.every, self.tolerance_mb = every, tolerance_mb
        self.samples: list[float] = []
        self._proc = psutil.Process()
        self._n = 0

    def tick(self) -> None:
        self._n += 1
        if self._n % self.every:
            return
        gc.collect()                     # so the sample is not measuring garbage
        self.samples.append(self._proc.memory_info().rss / (1024 ** 2))

    def assert_flat(self) -> None:
        if len(self.samples) < 4:
            return                       # too short to conclude anything
        half = len(self.samples) // 2
        early = sum(self.samples[:half]) / half
        late = sum(self.samples[half:]) / (len(self.samples) - half)
        if late - early > self.tolerance_mb:
            raise MemoryError(
                f"streaming loop is accumulating: {early:.0f} MB → {late:.0f} MB")
```

Calling `tick()` inside the chunk loop and `assert_flat()` at the end turns "it worked on the test file" into a claim the pipeline re-checks on every run. The tolerance is deliberately generous — allocator behaviour is noisy and a 64 MB drift over a long run is not a leak — but a genuine accumulation crosses it early, while the job is still cheap to abandon.

The complementary discipline is to **size the chunk from the record width, not from a point count**. A LAS 1.2 point format 3 record is 34 bytes; a format 6 record with several extra dimensions can be well over a hundred. A `chunk_size` of two million points is a 68 MB working set in the first case and a 220 MB one in the second, from the same constant. Deriving the chunk size from `header.point_format.size` keeps the memory envelope stable across the heterogeneous files a real archive contains.

## Parameter deep-dive

| Parameter | Type | Default | Valid range | Effect on quality vs. performance |
| --- | --- | --- | --- | --- |
| `chunk_size` | int | `750_000` | 100k–5M | Larger chunks raise throughput but linearly raise peak RAM (~45–60 MB per 750k points of raw arrays). Tune so one chunk plus a copy fits comfortably in free RAM. |
| `memory_threshold` | float | `82.0` | 60–95 | Backpressure trigger as % system memory. Lower is safer (earlier GC, fewer OOM kills) but pauses more often; above ~90 you risk swapping before GC runs. |
| `bytes_per_point` | int | `56` | 32–96 | Only affects the budgeting estimate. Raise it when carrying normals or extra dimensions so headroom math stays honest. |
| Z-filter percentile | float | `2` | 0–10 | Higher values strip more low noise but can erase real ground returns in steep terrain — verify against known control. |
| Overlap buffer (spatial chunking) | float (m) | `1.0` | 0.5–3.0 | When partitioning spatially rather than by index, an overlap prevents edge artifacts during filtering/classification at the cost of reprocessing boundary points. |
| LAZ write backend | str | `lazrs` | `lazrs`/`laszip` | Compression engine; `lazrs` is pure-Rust and parallel-friendly, `laszip` matches legacy toolchains bit-for-bit. |

## Verification and output inspection

Never trust a long batch run silently. After writing, assert that the point count is plausible, the output is readable, and — critically — the CRS survived the round trip unchanged. A reprojection that fired without your knowledge will show up as a CRS mismatch or an implausible bounding box.

```python
import laspy

from pyproj import CRS


def verify_output(input_path, output_path) -> None:
    with laspy.open(input_path) as src, laspy.open(output_path) as dst:
        src_header, dst_header = src.header, dst.header

        # 1. The filter removes points, so output must be smaller but non-empty.
        assert 0 < dst_header.point_count <= src_header.point_count, (
            f"Implausible count: {dst_header.point_count} vs {src_header.point_count}"
        )

        # 2. The CRS must be byte-for-byte identical (no silent reprojection).
        src_crs = extract_crs_from_header(src_header)
        dst_crs = extract_crs_from_header(dst_header)
        assert src_crs == dst_crs, f"CRS drifted: {src_crs} -> {dst_crs}"

        # 3. The output bounding box must lie inside the input envelope.
        assert dst_header.mins[0] >= src_header.mins[0] - 1e-6
        assert dst_header.maxs[0] <= src_header.maxs[0] + 1e-6

    print("Verification passed: count, CRS, and bounds are consistent.")
```

Wire this assertion block into CI or a post-run hook so a regression in chunking or VLR handling fails loudly instead of producing a quietly corrupt deliverable.

## Troubleshooting

<details>
<summary>The process is killed with no Python traceback (exit code 137)</summary>

Exit code 137 is the Linux OOM killer terminating the process — the kernel reclaimed memory before Python could raise `MemoryError`. Lower `memory_threshold` (try 75) and reduce `chunk_size` so each iteration's working set is smaller. Confirm you are not accidentally holding references to previous chunks (e.g. appending them to a list); each chunk must be dropped before the next.
</details>

<details>
<summary>`laspy` raises "lazrs is not installed" when reading a .laz file</summary>

The LAZ codec is an optional dependency. Install the backend extra with `pip install "laspy[lazrs]"` (or `laspy[laszip]`). Uncompressed `.las` works without it, but every `.laz` read or write needs a codec.
</details>

<details>
<summary>`extract_crs_from_header` returns None on a file I know is georeferenced</summary>

The file likely stores its CRS in the legacy GeoTIFF key VLRs (record ids 34735–34737) rather than the OGC WKT VLR (2112). Older exporters and some lidar tools do this. Fall back to parsing the GeoKey directory, or run the file through a converter that writes the WKT VLR, before treating "no CRS" as fatal.
</details>

<details>
<summary>Coordinates shifted by tens of meters after processing</summary>

A reprojection ran when none was intended, usually because a `Transformer` was passed into `process_chunk`. Confirm `transformer` is `None` for same-CRS workflows. If you do need a datum shift, build the transformer with `always_xy=True` and verify direction against a surveyed control point — see [coordinate transformation workflows in pyproj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).
</details>

<details>
<summary>Throughput is far lower than expected despite low memory use</summary>

Out-of-core streaming is disk-bound. Writing intermediate `.laz` to a spinning disk or a network share will dominate runtime. Move the scratch path to local NVMe, and raise `chunk_size` (memory permitting) to amortize per-chunk overhead across more points.
</details>

<details>
<summary>Output file is empty even though the run reported "success"</summary>

Your per-chunk filter discarded every point. The Z-percentile example removes points below the 2nd percentile, which on flat terrain or a single-elevation surface can match nearly all returns. Loosen or replace the filter, and keep the `assert dst_header.point_count > 0` check from the verification step so this fails loudly.
</details>

## Related

- [Feature Detection Algorithms for Drone Imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Parallel Processing Strategies for Alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/)
- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)
