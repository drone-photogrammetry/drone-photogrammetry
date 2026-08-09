---
title: "Reducing RAM Usage During Dense Matching"
description: "Stop OOM kills during Multi-View Stereo on UAV imagery: cap resident memory with tiling, a memory-derived worker count, and forced process recycling in a focused Python dispatcher."
slug: reducing-ram-usage-during-dense-matching
type: article
breadcrumb: "Reducing RAM During Dense Matching"
datePublished: 2026-03-04
dateModified: 2026-06-25
---

# Reducing RAM Usage During Dense Matching

You launch dense matching on a multi-hundred-image block, the run climbs for twenty minutes, and then the process vanishes — `dmesg` shows a line like `Out of memory: Killed process 18442 (DensifyPointCloud)`, the depth-map directory holds a few orphaned `.dmap` files, and the final `.ply` is either missing or truncated. This is the single most common failure mode when surveying technicians and Python GIS developers scale Multi-View Stereo (MVS) past a test flight. Dense matching is the most memory-intensive phase of UAV photogrammetry, and resident set size grows non-linearly with sensor resolution, forward overlap, and thread count, so a configuration that ran fine on 80 images detonates on 800. This page shows how to hold peak RAM under a hard ceiling by partitioning the block into tiles, deriving a safe worker count from available memory, and forcing process recycling between tiles — the memory-control layer beneath the broader [parallel processing strategies for alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/).

## Why dense matching exhausts RAM

Sparse alignment stores one small descriptor set and one camera pose per image; dense matching abandons that compact representation and computes a *per-pixel* depth estimate for every frame. Patch-based optimisation and plane-sweep stereo both materialise large intermediate buffers — a depth map, a normal map, and a confidence map at (or near) full image resolution — for each view in the current working set, and they hold several neighbouring views in memory simultaneously to cross-check depth hypotheses.

Three properties of drone data make this explosive rather than merely large:

- **Resolution scales the buffer quadratically.** A 20 MP frame needs roughly four times the depth-buffer memory of a 5 MP frame. Float32 depth + normal + confidence maps for a single 5472 × 3648 frame already approach 300 MB before any neighbour views are loaded.
- **High forward overlap inflates the working set.** At 80% overlap every surface point is seen by many frames, so the densifier keeps more simultaneous views resident to fuse them. Overlap is what makes the reconstruction accurate — it is also what makes it memory-hungry. Setting overlap correctly upstream, via the [optimal flight overlap calculation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/), is the first lever, but it cannot be lowered enough to fix dense matching without harming the model.
- **Concurrency multiplies everything.** Peak RAM is approximately the per-view working set times the number of concurrent workers. Spawn eight workers against an 8 GB-per-tile job and you have implicitly requested 64 GB.

A single unpartitioned tile across 4K-plus imagery at 80% overlap can exceed 32 GB of resident memory before depth fusion even begins. The fix is therefore not "use less memory per pixel" — the algorithm's appetite is fixed — but **bound the work in space and bound the concurrency**, so the product of working-set size and worker count never crosses physical RAM. This is the same out-of-core discipline applied downstream in [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/), pushed one stage earlier into densification.

The maximum safe worker count follows directly from available memory and the measured per-worker buffer size:

$$
\text{max\_workers} = \left\lfloor \frac{\text{RAM}_{\text{avail}} \times 0.75}{\text{buffer}_{\text{worker}}} \right\rfloor
$$

The `0.75` reserves 25% headroom for OS paging, the page cache that the densifier's own file I/O fills, and Python's garbage collector — without it the box wedges into swap at exactly the moment fusion peaks.

<svg viewBox="0 0 760 360" role="img" aria-label="Peak RAM comparison between two densification strategies against a fixed physical RAM ceiling. The left bar, an unpartitioned block, rises far past the dashed physical RAM line into a red OOM kill zone, so the process is killed. The right bar, tiled work with capped workers, is built from three stacked segments — each one worker holding a 4 GB per-tile working set — and its top sits below the RAM line, leaving a labelled 25 percent headroom gap reserved for the OS page cache, file I/O, and the garbage collector." xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;">
  <title>Peak resident memory: unpartitioned block versus tiled, worker-capped densification</title>
  <desc>Two vertical bars share a baseline and a dashed horizontal physical RAM ceiling. The left bar, an unpartitioned block, overshoots the ceiling into a red OOM kill zone and is terminated by the kernel. The right bar is composed of three stacked worker segments, each a 4 GB per-tile working set, whose combined height stays below the ceiling; the gap between the bar top and the ceiling is annotated as 25 percent headroom for OS paging, the densifier's page cache, and Python garbage collection.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="360" fill="var(--surface)"/>
  <defs>
    <pattern id="oomhatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="8" stroke="var(--accent-red)" stroke-width="2"/>
    </pattern>
  </defs>
  <g font-family="sans-serif" font-size="12" fill="currentColor">
    <!-- Physical RAM ceiling -->
    <line x1="56" y1="120" x2="704" y2="120" stroke="currentColor" stroke-width="1.5" stroke-dasharray="7 4"/>
    <text x="704" y="115" text-anchor="end" font-size="11" font-weight="bold">physical RAM ceiling</text>
    <!-- Baseline -->
    <line x1="56" y1="300" x2="704" y2="300" stroke="currentColor" stroke-width="1.5"/>
    <text x="56" y="318" font-size="10" fill-opacity="0.8">0 GB</text>
    <!-- LEFT: unpartitioned block -->
    <!-- below-ceiling body -->
    <rect x="150" y="120" width="160" height="180" fill="currentColor" fill-opacity="0.10" stroke="currentColor" stroke-width="1.5"/>
    <!-- OOM overshoot above ceiling -->
    <rect x="150" y="46" width="160" height="74" fill="url(#oomhatch)" stroke="var(--accent-red)" stroke-width="1.5"/>
    <rect x="150" y="46" width="160" height="74" fill="var(--accent-red)" fill-opacity="0.12"/>
    <text x="230" y="38" text-anchor="middle" font-size="11" font-weight="bold">OOM kill zone</text>
    <text x="230" y="86" text-anchor="middle" font-size="11">peak RSS &gt; RAM</text>
    <text x="230" y="200" text-anchor="middle" font-weight="bold">Unpartitioned</text>
    <text x="230" y="218" text-anchor="middle">block</text>
    <text x="230" y="338" text-anchor="middle" font-size="11" fill-opacity="0.85">working set &#215; 8 workers</text>
    <!-- RIGHT: tiled + capped workers, three stacked segments -->
    <!-- worker 3 -->
    <rect x="450" y="160" width="160" height="46" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.5"/>
    <text x="530" y="188" text-anchor="middle" font-size="11">worker 3 &#183; 4 GB</text>
    <!-- worker 2 -->
    <rect x="450" y="206" width="160" height="46" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.5"/>
    <text x="530" y="234" text-anchor="middle" font-size="11">worker 2 &#183; 4 GB</text>
    <!-- worker 1 -->
    <rect x="450" y="252" width="160" height="48" fill="currentColor" fill-opacity="0.08" stroke="currentColor" stroke-width="1.5"/>
    <text x="530" y="282" text-anchor="middle" font-size="11">worker 1 &#183; 4 GB</text>
    <text x="530" y="338" text-anchor="middle" font-size="11" fill-opacity="0.85">per-tile working set &#215; N workers</text>
    <!-- headroom bracket between bar top (160) and ceiling (120) -->
    <line x1="630" y1="120" x2="630" y2="160" stroke="currentColor" stroke-width="1"/>
    <line x1="626" y1="120" x2="634" y2="120" stroke="currentColor" stroke-width="1"/>
    <line x1="626" y1="160" x2="634" y2="160" stroke="currentColor" stroke-width="1"/>
    <text x="642" y="136" font-size="10">25% headroom</text>
    <text x="642" y="150" font-size="10" fill-opacity="0.8">OS cache &#183; I/O &#183; GC</text>
    <text x="530" y="146" text-anchor="middle" font-size="11" font-weight="bold">Tiled + capped workers</text>
  </g>
</svg>

## Minimal memory-bounded dispatcher

The routine below is the focused fix: it measures real available RAM, derives a worker count from the formula above, and dispatches tiles through a `multiprocessing.Pool` with `maxtasksperchild=1` so every tile runs in a fresh process that is torn down — and its memory fully reclaimed — before the next begins. Replace `mvs_engine` and its flags with your actual binary (`colmap`, `OpenMVS/DensifyPointCloud`, or the ODM `--pc-quality` workflow); flag names vary by tool, so consult your engine's CLI reference for the exact equivalents.

```python
import os
import logging
import subprocess
from pathlib import Path
from multiprocessing import Pool

import psutil  # >= 5.9

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")


def safe_worker_count(buffer_gb: float = 4.0) -> int:
    """Workers that fit available RAM with 25% headroom, capped at core count."""
    avail_gb = psutil.virtual_memory().available / (1024 ** 3)
    by_memory = int((avail_gb * 0.75) / buffer_gb)        # the formula above
    return max(1, min(by_memory, os.cpu_count() or 4))    # never exceed cores


def run_tile(args: tuple[int, int, int, Path]) -> bool:
    """Densify one spatial tile in its own process with a hard memory cap."""
    x, y, size, out_dir = args
    name = f"tile_{x}_{y}"
    cmd = [
        "mvs_engine", "--input", "aligned_block",
        "--tile-size", f"{size}x{size}", "--tile-offset", f"{x},{y}",
        "--overlap", "10%", "--pc-quality", "medium",
        "--max-memory-mb", "4096",            # engine-side ceiling, mirrors buffer_gb
        "--output", str(out_dir / name),
    ]
    try:
        subprocess.run(cmd, check=True, capture_output=True, text=True)
        logging.info("completed %s", name)
        return True
    except subprocess.CalledProcessError as exc:
        logging.error("failed %s: %s", name, exc.stderr.strip()[:200])
        return False


def densify(block_w: int, block_h: int, tile: int = 2000, overlap: float = 0.10):
    out_dir = Path("dense_chunks"); out_dir.mkdir(parents=True, exist_ok=True)
    step = int(tile * (1 - overlap))                       # buffered tile stride
    tiles = [(x, y, tile, out_dir)
             for x in range(0, block_w, step)
             for y in range(0, block_h, step)]
    workers = safe_worker_count(buffer_gb=4.0)
    logging.info("dispatching %d tiles across %d workers", len(tiles), workers)
    with Pool(processes=workers, maxtasksperchild=1) as pool:  # 1 = recycle each tile
        results = pool.map(run_tile, tiles)
    logging.info("done: %d/%d tiles succeeded", sum(results), len(tiles))
```

Three lines carry the whole result. `safe_worker_count` ties concurrency to *current* free memory rather than a hard-coded number, so the same script survives a 16 GB laptop and a 128 GB workstation. The `step = int(tile * (1 - overlap))` stride leaves a 10% buffer between adjacent tiles, which is what lets depth maps stitch without a visible seam at tile boundaries. And `maxtasksperchild=1` is the part most pipelines omit: C-extension densifiers allocate through their own allocator, so Python's reference counting never returns that memory until the *process* exits — recycling after every tile guarantees a clean slate and prevents the slow creep that kills long batch runs.

A `2000 × 2000` pixel tile with 10% overlap is the workable default. Pair it with a tiered quality pass — run `medium` (or `low`) first to validate geometry and locate low-texture zones such as water or uniform asphalt, then re-run only the validated regions of interest at `high`. This avoids paying the high-quality memory and time cost on the entire block and typically cuts total processing time by 40–60%. The tiering is the densification counterpart of the spatial split described in the [dataset-splitting routine](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/python-script-to-split-large-datasets-for-processing/).

<svg viewBox="0 0 840 380" role="img" aria-labelledby="disp-t disp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="disp-t">Admission control in the memory-bounded dispatcher</title>
  <desc id="disp-d">A state machine with four states. From idle, the dispatcher measures free memory and moves to admit if the next task's estimated footprint fits within the reserve, or to hold if it does not. From admit it moves to running, and on completion returns to idle with the footprint released. From hold it waits for a running task to finish and then re-measures, returning to the decision rather than queueing blindly. A note states that the estimate is per task and measured, not assumed, and that the reserve exists so the operating system itself is never squeezed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="ds-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="50" y="150" width="170" height="70" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="135" y="180" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">IDLE</text>
  <text x="135" y="200" text-anchor="middle" font-size="11.5" fill="var(--text)">measure free RAM</text>
  <polygon points="352,120 472,185 352,250 232,185" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="352" y="180" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">fits in budget</text>
  <text x="352" y="198" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">minus reserve?</text>
  <line x1="228" y1="185" x2="206" y2="185" stroke="currentColor" stroke-width="1.5" marker-end="url(#ds-a)"/>
  <rect x="560" y="60" width="230" height="76" rx="10" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="675" y="90" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">ADMIT → RUNNING</text>
  <text x="675" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">footprint charged to the pool</text>
  <rect x="560" y="238" width="230" height="76" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="675" y="268" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">HOLD</text>
  <text x="675" y="290" text-anchor="middle" font-size="11.5" fill="var(--text)">wait for a completion, re-measure</text>
  <path d="M476,168 H556" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#ds-a)"/>
  <path d="M476,202 H556" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="6 4" marker-end="url(#ds-a)"/>
  <text x="516" y="158" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">yes</text>
  <text x="516" y="224" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">no</text>
  <path d="M675,318 V344 H135 V228" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="6 4" marker-end="url(#ds-a)"/>
  <path d="M675,52 V30 H135 V142" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#ds-a)"/>
  <text x="405" y="22" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text-soft)">on completion, release the footprint</text>
  <text x="405" y="366" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text-soft)">re-measure rather than queue blindly — the estimate ages</text>
</svg>

*Figure 2 — The dispatcher never asks "is there a free core?" It asks "will this task's measured footprint still fit once the reserve is protected?", which is the only question that prevents an out-of-memory kill.*

## Edge-case matrix

The dispatcher must degrade predictably, not silently, when inputs are hostile. Each row is a condition the routine above is built to survive.

| Input variant | Symptom if unhandled | Expected handling |
| --- | --- | --- |
| `available RAM < buffer_gb` | `by_memory` rounds to 0, `Pool(processes=0)` raises | `max(1, ...)` floors workers at 1; tile still runs, just serially |
| Free RAM > total cores × buffer | over-subscription, context-switch thrash | `min(by_memory, cpu_count())` caps workers at physical cores |
| Working dir on SATA SSD, not NVMe | workers starve, buffers queue, RAM inflates | require ≥ 2000 MB/s scratch; depth/normal maps are written at high frequency |
| C-extension leak across tiles | RSS creeps until OOM mid-batch | `maxtasksperchild=1` forces full teardown after each tile |
| One tile fails (low texture / no parallax) | `pool.map` aborts the whole block | `run_tile` catches `CalledProcessError`, returns `False`, batch continues |
| Fusion peak exceeds RAM despite caps | hard OOM kill, no recovery | 16 GB swap as a slow safety net; keep `vm.swappiness` at 10–30 |

<svg viewBox="0 0 860 380" role="img" aria-labelledby="dm-t dm-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dm-t">Where the memory goes during dense matching</title>
  <desc id="dm-d">A stacked breakdown of resident memory for one dense-matching task at three window sizes: five, seven and nine pixels. Four components are stacked in each column: the two rectified source images, which stay constant; the cost volume, which grows steeply with window size and dominates at nine pixels; the disparity and confidence buffers, which grow modestly; and library overhead, which is constant. A dashed line marks the per-task budget, which the nine-pixel column exceeds entirely because of the cost volume.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="110" y1="88" x2="790" y2="88" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="80" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">per-task budget</text>
  <line x1="110" y1="56" x2="110" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="110" y1="300" x2="790" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <!-- window 5 -->
  <rect x="180" y="264" width="110" height="36" fill="var(--primary)"/>
  <rect x="180" y="214" width="110" height="50" fill="var(--accent-violet)"/>
  <rect x="180" y="192" width="110" height="22" fill="var(--accent-green)"/>
  <rect x="180" y="176" width="110" height="16" fill="var(--border-strong)"/>
  <text x="235" y="322" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">window 5</text>
  <!-- window 7 -->
  <rect x="380" y="264" width="110" height="36" fill="var(--primary)"/>
  <rect x="380" y="152" width="110" height="112" fill="var(--accent-violet)"/>
  <rect x="380" y="122" width="110" height="30" fill="var(--accent-green)"/>
  <rect x="380" y="106" width="110" height="16" fill="var(--border-strong)"/>
  <text x="435" y="322" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">window 7</text>
  <!-- window 9 -->
  <rect x="580" y="264" width="110" height="36" fill="var(--primary)"/>
  <rect x="580" y="96" width="110" height="168" fill="var(--accent-violet)"/>
  <rect x="580" y="60" width="110" height="36" fill="var(--accent-green)"/>
  <text x="635" y="322" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">window 9</text>
  <text x="635" y="50" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">over budget</text>
  <!-- legend -->
  <g font-size="11.5" fill="var(--text)">
    <rect x="110" y="344" width="14" height="14" rx="3" fill="var(--accent-violet)"/>
    <text x="130" y="356" text-anchor="start">cost volume</text>
    <rect x="248" y="344" width="14" height="14" rx="3" fill="var(--accent-green)"/>
    <text x="268" y="356" text-anchor="start">disparity + confidence</text>
    <rect x="440" y="344" width="14" height="14" rx="3" fill="var(--primary)"/>
    <text x="460" y="356" text-anchor="start">rectified image pair</text>
    <rect x="626" y="344" width="14" height="14" rx="3" fill="var(--border-strong)"/>
    <text x="646" y="356" text-anchor="start">library overhead</text>
  </g>
</svg>

*Figure 3 — Only one of the four components responds to the window parameter, and it is the one that dominates. That is why halving the window buys far more headroom than halving the image size, and why the other three are not worth optimising first.*

## Verifying the ceiling holds

Capping workers is worthless if the per-tile working set was estimated wrong. Sample peak RSS while a single tile runs and assert it stayed inside the budget before trusting the configuration on a full block.

```python
import time
import psutil
import subprocess


def assert_tile_within_budget(cmd: list[str], budget_gb: float = 4.0,
                              poll_s: float = 0.5) -> None:
    """Run one tile, sample peak RSS, and fail if it breaches the budget."""
    proc = subprocess.Popen(cmd)
    ps = psutil.Process(proc.pid)
    peak = 0
    while proc.poll() is None:
        try:                                   # sum children: the engine forks
            rss = ps.memory_info().rss + sum(
                c.memory_info().rss for c in ps.children(recursive=True))
            peak = max(peak, rss)
        except psutil.NoSuchProcess:
            break
        time.sleep(poll_s)
    peak_gb = peak / (1024 ** 3)
    assert proc.returncode == 0, f"tile exited {proc.returncode} (likely OOM)"
    assert peak_gb <= budget_gb * 1.1, (        # 10% sampling tolerance
        f"peak {peak_gb:.1f} GB breached {budget_gb} GB budget — lower buffer_gb")
    print(f"OK: peak {peak_gb:.1f} GB within {budget_gb} GB budget")
```

Feed `buffer_gb` in `safe_worker_count` the value you actually measured here, not a guess. If a single tile already peaks above the budget, the tile itself is too large — shrink `tile` to `1500` or `1000` before adding concurrency, because no worker-count maths can rescue a tile that does not fit on its own.

## When to escalate

This per-host tiling fix is sufficient for most corridor and regional surveys, but stop and move up to the [parallel processing strategies for alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/) when:

- **A single 1000 × 1000 tile still OOMs at `low` quality.** The working set for one view exceeds your machine's RAM regardless of concurrency; you need cross-host distribution or a GPU densifier with managed VRAM spill, not finer tiling.
- **Tiling produces seam artefacts or depth discontinuities** at block boundaries that the 10% overlap does not absorb — the parent page covers block partitioning and tie-point redundancy that preserve geometric continuity across tiles.
- **The bottleneck has moved from RAM to wall-clock** even though memory now stays bounded. Scheduling, per-stage worker pools, and disk-throughput tuning belong to the parent workflow rather than this single-stage memory cap.

## Related

- [Parallel Processing Strategies for Alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/)
- [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)
- [Python Script to Split Large Datasets for Processing](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/python-script-to-split-large-datasets-for-processing/)

← [Parallel Processing Strategies for Alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Reducing RAM Usage During Dense Matching",
  "description": "Hold peak memory under a hard ceiling during Multi-View Stereo on UAV imagery by tiling the block, deriving a safe worker count from available RAM, and forcing process recycling between tiles.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Derive a safe worker count from available RAM",
      "text": "Measure free memory with psutil and divide by the per-worker buffer with 25% headroom, capping the result at the physical core count."
    },
    {
      "@type": "HowToStep",
      "name": "Partition the block into buffered tiles",
      "text": "Split the aligned block into 2000x2000 pixel tiles with a 10% overlap stride so depth maps stitch without seam artefacts."
    },
    {
      "@type": "HowToStep",
      "name": "Dispatch tiles with forced process recycling",
      "text": "Run tiles through a multiprocessing Pool with maxtasksperchild=1 so each tile executes in a fresh process whose C-extension memory is fully reclaimed before the next starts."
    },
    {
      "@type": "HowToStep",
      "name": "Verify the per-tile ceiling holds",
      "text": "Sample peak RSS of the engine and its children for one tile and assert it stayed within the budget before running the full block."
    }
  ]
}
</script>
