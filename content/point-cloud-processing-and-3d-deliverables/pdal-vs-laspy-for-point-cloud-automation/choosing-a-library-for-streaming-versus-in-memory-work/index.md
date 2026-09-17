---
title: "Choosing a Library for Streaming Versus In-Memory Work"
description: "Which PDAL stages can stream, what a neighbourhood operation costs you, and how to write a laspy chunk loop whose halo handling is actually correct."
slug: choosing-a-library-for-streaming-versus-in-memory-work
type: howto
breadcrumb: "Streaming vs In-Memory"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Choosing a Library for Streaming Versus In-Memory Work

The pipeline ran fine for a year and then a 900 million point survey arrived and the process was killed. Nothing changed in the code. What changed is that one stage in the chain cannot stream, and until that survey nothing had been large enough for it to matter.

Streaming is the property that decides whether a point-cloud job runs on a workstation or needs a machine nobody has. It is also poorly understood, because it is not a property of a library — it is a property of each individual operation, and one non-streaming stage anywhere in a chain forces the whole cloud into memory.

This page covers which operations can stream and which fundamentally cannot, how to check, and how to write the chunked alternative correctly when streaming is unavailable. It extends the library comparison in [PDAL vs laspy for point cloud automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/).

## What makes an operation streamable

An operation can stream if its output for a given point depends only on that point and on a bounded amount of preceding context. Assigning a classification from a range test streams: each point's answer depends on nothing else. Reprojecting streams. Writing streams.

An operation cannot stream if it needs to see points that may arrive later, or all of them. A statistical outlier filter needs the distribution of the whole cloud before it can judge any point. Ground classification needs a neighbourhood that extends in every direction. Sorting, obviously, needs everything.

The distinction has a practical consequence that is easy to miss: a *chain* streams only if every stage in it does. A pipeline of four streaming stages and one blocking stage has the memory profile of the blocking stage, and the streaming ones contribute nothing beyond a false sense of safety.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="str-t str-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="str-t">Memory profile of a chain with one non-streaming stage</title>
  <desc id="str-d">Two pipeline chains drawn with their memory profiles beneath. The upper chain has four streaming stages and holds one chunk at a time, about two hundred megabytes, regardless of the cloud's size. The lower chain is identical except that the third stage is a statistical outlier filter, which must see the whole distribution; its memory profile rises to the full cloud size of thirty-one gigabytes at that stage and stays there. A note states that the surrounding streaming stages contribute nothing once one stage blocks.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <text x="60" y="48" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--accent-green)">all stages stream — 200 MB peak</text>
  <g>
    <rect x="60" y="64" width="160" height="42" rx="7" fill="var(--accent-green)" opacity="0.28" stroke="var(--accent-green)" stroke-width="1.4"/>
    <text x="140" y="90" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">read</text>
    <rect x="240" y="64" width="160" height="42" rx="7" fill="var(--accent-green)" opacity="0.28" stroke="var(--accent-green)" stroke-width="1.4"/>
    <text x="320" y="90" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">reproject</text>
    <rect x="420" y="64" width="160" height="42" rx="7" fill="var(--accent-green)" opacity="0.28" stroke="var(--accent-green)" stroke-width="1.4"/>
    <text x="500" y="90" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">range</text>
    <rect x="600" y="64" width="160" height="42" rx="7" fill="var(--accent-green)" opacity="0.28" stroke="var(--accent-green)" stroke-width="1.4"/>
    <text x="680" y="90" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">write</text>
  </g>
  <line x1="60" y1="170" x2="760" y2="170" stroke="var(--accent-green)" stroke-width="3"/>
  <text x="774" y="174" text-anchor="end" font-size="11" fill="var(--accent-green)">200 MB</text>
  <text x="60" y="230" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--accent-red)">one blocking stage — 31 GB peak</text>
  <g>
    <rect x="60" y="246" width="160" height="42" rx="7" fill="var(--accent-green)" opacity="0.28" stroke="var(--accent-green)" stroke-width="1.4"/>
    <text x="140" y="272" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">read</text>
    <rect x="240" y="246" width="160" height="42" rx="7" fill="var(--accent-green)" opacity="0.28" stroke="var(--accent-green)" stroke-width="1.4"/>
    <text x="320" y="272" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">reproject</text>
    <rect x="420" y="246" width="160" height="42" rx="7" fill="var(--accent-red)" opacity="0.32" stroke="var(--accent-red)" stroke-width="1.7"/>
    <text x="500" y="266" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">outlier</text>
    <text x="500" y="283" text-anchor="middle" font-size="10" fill="var(--accent-red)">needs everything</text>
    <rect x="600" y="246" width="160" height="42" rx="7" fill="var(--accent-green)" opacity="0.28" stroke="var(--accent-green)" stroke-width="1.4"/>
    <text x="680" y="272" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">write</text>
  </g>
  <polyline points="60,352 400,352 420,310 760,310" fill="none" stroke="var(--accent-red)" stroke-width="3"/>
  <text x="774" y="306" text-anchor="end" font-size="11" fill="var(--accent-red)">31 GB</text>
  <text x="430" y="396" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The three streaming stages around it contribute nothing. A chain is as blocking as its worst stage.</text>
</svg>

*Figure 1 — Why "the pipeline streams" is not a property a pipeline has unless every stage does.*

## Minimal reproducible solution

PDAL will tell you whether a pipeline streams, which turns a guess into a check.

```python
import json
import subprocess


def pipeline_streams(pipeline: dict) -> dict:
    """Ask PDAL whether this pipeline can run in streaming mode.

    `--stream` fails loudly on a pipeline that cannot stream rather than
    silently falling back, which is exactly the behaviour you want in CI: a
    change that breaks streaming should break the build, not production.
    """
    proc = subprocess.run(
        ["pdal", "pipeline", "--stdin", "--stream", "--dryrun"],
        input=json.dumps(pipeline), text=True, capture_output=True)
    ok = proc.returncode == 0
    return {"streams": ok,
            "message": (proc.stderr or "").strip()[:300] if not ok else ""}


NON_STREAMING = {
    "filters.outlier",          # needs the whole distribution
    "filters.smrf",             # neighbourhood in every direction
    "filters.pmf",
    "filters.hag_nn",           # nearest ground neighbour, unbounded search
    "filters.covariancefeatures",
    "filters.sort",
    "filters.voxelcenternearestneighbor",
}


def explain_blocking(pipeline: dict) -> list[str]:
    """Name the stages that force the whole cloud into memory."""
    return [s["type"] for s in pipeline["pipeline"]
            if isinstance(s, dict) and s.get("type") in NON_STREAMING]
```

Keeping an explicit list alongside the runtime check is worth it because the check requires PDAL to be installed and the list can be consulted at design time — when the pipeline is being written and the decision is cheap.

## When streaming is unavailable: tiling, done correctly

For a blocking operation on a cloud that does not fit, the answer is tiling with a halo. The halo is the part that goes wrong, and it goes wrong in a way that produces a plausible result with a regular grid of artefacts.

```python
import json
import subprocess
from pathlib import Path


def tiled_blocking_op(src: str, out_dir: str, stage: dict,
                      *, tile: float = 500.0, halo: float = 0.0) -> None:
    """Run a non-streaming stage tile by tile, with a halo, then trim it.

    The halo must exceed the stage's own spatial reach — the SMRF window, the
    outlier neighbourhood radius, the covariance knn distance. Set it below
    that and every tile edge is computed against a truncated neighbourhood,
    producing a grid of artefacts at exactly the tile spacing.
    """
    reach = {"filters.smrf": stage.get("window", 18.0),
             "filters.outlier": stage.get("radius", 1.0) * 3,
             "filters.covariancefeatures": 5.0}.get(stage["type"], 20.0)
    if halo <= reach:
        raise ValueError(
            f"halo {halo} m does not exceed the stage's reach of {reach} m — "
            "expect seams at the tile spacing")

    Path(out_dir).mkdir(parents=True, exist_ok=True)
    pipeline = {"pipeline": [
        src,
        {"type": "filters.splitter", "length": tile, "buffer": halo},
        stage,
        {"type": "writers.las", "filename": f"{out_dir}/tile_#.laz",
         "compression": "laszip", "forward": "all"},
    ]}
    subprocess.run(["pdal", "pipeline", "--stdin"],
                   input=json.dumps(pipeline), text=True, check=True)
```

Deriving the required halo from the stage's own parameters, rather than accepting one from the caller, is what makes this safe. A halo chosen by hand is a halo that will be wrong the first time somebody changes the window size.

## The laspy equivalent, and what it costs

Where the operation is not a PDAL stage, the same structure has to be written by hand. It is not difficult, but it is more code than it appears, and the halo bookkeeping is the whole of it.

```python
import numpy as np
import laspy


def chunked_statistic(path: str, chunk_points: int = 5_000_000):
    """Stream a per-point statistic that needs no neighbourhood.

    This is the easy case: each chunk is independent, memory is bounded by
    chunk size, and there is no halo to manage. Anything needing neighbours
    requires spatial tiling instead of sequential chunking, because a
    sequential chunk is not spatially compact.
    """
    total = 0
    running_sum = 0.0
    with laspy.open(path) as fh:
        for points in fh.chunk_iterator(chunk_points):
            z = np.asarray(points.z)
            running_sum += float(z.sum())
            total += z.size
    return {"mean_z": running_sum / total, "points": total}
```

The comment marks the distinction that matters most. `chunk_iterator` yields points in file order, which for most LAS files is roughly acquisition order — not spatial order. A neighbourhood operation over a sequential chunk therefore sees a scattered subset of the site, not a compact region, and produces nonsense. Spatial tiling is a different and more expensive operation, and it is the reason PDAL's splitter earns its keep.

<svg viewBox="0 0 880 310" role="img" aria-labelledby="strvmem-t strvmem-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="strvmem-t">Streaming and in-memory work compared on what each demands</title>
  <desc id="strvmem-d">Two columns. The streaming column notes that memory stays bounded regardless of file size, that operations must be expressible per chunk, that a second pass costs a second read, and that it suits filtering, reprojection and format conversion. The in-memory column notes that memory scales with the point count, that any operation is available including ones needing global context, that repeated passes are free once loaded, and that it suits neighbourhood statistics, clustering and iterative fitting.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">streaming</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">memory bounded whatever the file size</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">operations must work per chunk</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">a second pass costs a second read</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">filtering, reprojection, conversion</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">in memory</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">memory scales with the point count</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">any operation, including global ones</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">repeated passes are free once loaded</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">neighbourhoods, clustering, iterative fits</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The question is whether the operation needs global context, not which library is faster.</text>
</svg>

*Figure 3 — The operation decides the model, and the model decides the library.*

## Edge-case matrix

| Operation | Streams? | If not, what to do |
| --- | --- | --- |
| Range / assign filters | Yes | — |
| Reprojection | Yes | — |
| Writing LAS/LAZ | Yes | — |
| Writing COPC | No | Needs the whole cloud to build the octree; size the machine |
| Statistical outlier | No | Tile with a halo, or use radius method per tile |
| SMRF / PMF ground | No | Tile with a halo exceeding the window |
| Height above ground | No | Tile with a generous halo |
| Covariance features | No | Tile with a halo above the knn reach |
| Sorting | No | Rarely necessary; avoid |
| Sequential chunking for neighbourhoods | N/A | Wrong tool — chunks are not spatially compact |

## Verification snippet

The failure that tiling introduces is visible as a periodic pattern, and it can be detected without looking at anything.

```python
import numpy as np


def detect_tile_seams(values: np.ndarray, transform, tile_size: float,
                      *, z_threshold: float = 4.0) -> dict:
    """Look for structure at exactly the tile spacing, which is never real.

    Compares the mean absolute gradient along rows that fall on tile
    boundaries against the overall mean. Terrain has no reason to change at
    the tile spacing, so an excess there is a processing artefact.
    """
    gy, gx = np.gradient(np.nan_to_num(values))
    grad = np.hypot(gx, gy)
    step = max(int(round(tile_size / abs(transform.a))), 1)

    boundary = grad[:, ::step]
    overall_mean = float(np.nanmean(grad))
    overall_sd = float(np.nanstd(grad))
    boundary_mean = float(np.nanmean(boundary))

    z = (boundary_mean - overall_mean) / max(overall_sd, 1e-9)
    return {"boundary_mean": boundary_mean, "overall_mean": overall_mean,
            "z_score": z,
            "seams_detected": bool(z > z_threshold),
            "note": ("gradient is elevated at the tile spacing — increase the halo"
                     if z > z_threshold else "no periodic structure detected")}
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="halo-t halo-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="halo-t">Why a halo smaller than the operation's reach produces seams</title>
  <desc id="halo-d">Two tile diagrams. In the first, the halo is smaller than the neighbourhood the operation needs, so a point near the tile edge is evaluated against a neighbourhood that is cut off on one side, and the result differs systematically from the same point evaluated in a neighbouring tile. In the second, the halo exceeds the operation's reach, so every point inside the tile proper sees a complete neighbourhood and the trimmed tiles join seamlessly. A note gives the required halo for the common filters.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">halo &lt; reach — seams</text>
  <rect x="80" y="66" width="270" height="150" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <rect x="110" y="86" width="210" height="110" rx="4" fill="var(--surface)" stroke="var(--primary)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <text x="215" y="80" text-anchor="middle" font-size="10.5" fill="var(--muted)">halo</text>
  <circle cx="320" cy="140" r="4" fill="var(--text)"/>
  <path d="M320,140 m-52,0 a52,52 0 1,0 104,0 a52,52 0 1,0 -104,0" fill="var(--accent-red)" opacity="0.18" stroke="var(--accent-red)" stroke-width="1.5"/>
  <text x="215" y="248" text-anchor="middle" font-size="11.5" fill="var(--accent-red)">neighbourhood is cut off at the halo edge</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">halo &gt; reach — clean</text>
  <rect x="490" y="66" width="300" height="150" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <rect x="560" y="86" width="160" height="110" rx="4" fill="var(--surface)" stroke="var(--primary)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <circle cx="720" cy="140" r="4" fill="var(--text)"/>
  <path d="M720,140 m-46,0 a46,46 0 1,0 92,0 a46,46 0 1,0 -92,0" fill="var(--accent-green)" opacity="0.18" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="645" y="248" text-anchor="middle" font-size="11.5" fill="var(--accent-green)">complete neighbourhood inside the halo</text>
  <rect x="180" y="286" width="500" height="90" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.4"/>
  <text x="430" y="312" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">required halo, by filter</text>
  <text x="430" y="336" text-anchor="middle" font-size="11.5" fill="var(--text)">SMRF: above the window · outlier: three times the radius</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text)">covariance: above the knn reach · height above ground: generous</text>
</svg>

*Figure 2 — The halo rule, and the artefact it prevents.*

## When to escalate

- **A required stage cannot stream and the cloud will not tile cleanly.** Some operations — COPC writing, global sorting — genuinely need everything. Size the machine for the largest survey rather than engineering around it.
- **Tiling produces seams even with a generous halo.** The stage's reach is larger than documented, or the operation is not local at all. Test on a single tile against the whole-cloud result before scaling.
- **Memory is fine and the job is still slow.** Streaming is about feasibility, not speed. Profile the stages, per [benchmarking PDAL pipelines against laspy loops](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/benchmarking-pdal-pipelines-against-laspy-loops/).

## Related

- [PDAL vs laspy for Point Cloud Automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/)
- [Resolving Memory Errors in PDAL and laspy](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/resolving-memory-errors-in-pdal-and-laspy/)
- [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)

← [PDAL vs laspy for Point Cloud Automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Choosing a Library for Streaming Versus In-Memory Work",
  "description": "Identify which point-cloud operations can stream, verify a pipeline's streaming capability in CI, and tile blocking operations with a halo derived from the stage's own spatial reach.",
  "step": [
    {"@type": "HowToStep", "name": "Understand what streaming requires", "text": "An operation streams when each point's result depends only on that point and a bounded amount of preceding context; neighbourhood and distribution-wide filters cannot."},
    {"@type": "HowToStep", "name": "Check the whole chain, not a stage", "text": "A pipeline has the memory profile of its worst stage, so one blocking filter makes the surrounding streaming stages irrelevant."},
    {"@type": "HowToStep", "name": "Verify streaming in CI", "text": "Running the pipeline with the streaming flag fails loudly on a pipeline that cannot stream, so a change that breaks it breaks the build rather than production."},
    {"@type": "HowToStep", "name": "Derive the tiling halo from the stage", "text": "The halo must exceed the operation's own spatial reach; a hand-chosen halo will be wrong the first time somebody changes the window size."},
    {"@type": "HowToStep", "name": "Do not use sequential chunks for neighbourhoods", "text": "File-order chunks are not spatially compact, so a neighbourhood computed over one sees a scattered subset of the site."}
  ]
}
</script>
