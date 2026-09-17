---
title: "Troubleshooting Point Cloud Processing Failures"
description: "Every failure mode in this section in one place: empty outputs, lost coordinate systems, memory kills, silent classification collapse, and the check that catches each before delivery."
slug: troubleshooting-point-cloud-processing-failures
type: topic
breadcrumb: "Troubleshooting"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Troubleshooting Point Cloud Processing Failures

Point-cloud failures divide cleanly into two kinds, and the division decides how to look for them. Loud failures — a process killed, a pipeline raising, a file that will not open — announce themselves and are usually quick to fix once the message is read properly. Quiet failures produce a file that opens, renders and measures, and is wrong.

The quiet ones are the expensive ones, and almost all of them come from a small set of causes: a stage that silently emptied the cloud, a coordinate system that was never written, a classification that did not converge, or an attribute that was dropped in conversion. Each has a deterministic check that takes seconds.

This page aggregates the failure modes from across [point cloud processing and 3D deliverables](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/) into one diagnostic sequence, with the check for each and a pointer to the page that covers it in depth.

**Audience and prerequisites.** Python 3.10+, PDAL and laspy available, and a failing or suspect run to look at. The checks below are ordered by cost, cheapest first.

## Prerequisites

| Library / tool | Minimum version | Install command | Role |
| --- | --- | --- | --- |
| `laspy` | ≥ 2.5 | `pip install "laspy[lazrs]"` | Header reads without decompressing points |
| PDAL | ≥ 2.5 | `conda install -c conda-forge pdal` | `pdal info`, pipeline diagnostics |
| `numpy` | ≥ 1.24 | `pip install numpy` | Distribution checks |
| `psutil` | ≥ 5.9 | `pip install psutil` | Memory headroom before a blocking stage |

## Conceptual architecture

A diagnostic sequence works best as a cascade: cheap checks that rule out whole families of cause, then expensive ones. For a suspect point-cloud run the order is almost always the same.

Start with the **header**, which is free and identifies the largest class of quiet failure — wrong scale, missing CRS, implausible bounds. Then the **counts**: total points, per-class counts, and how they compare with the input. Then the **distribution**: elevation percentiles, point density, extent. Only then the **geometry**, which means actually loading points and looking at neighbourhoods.

Most failures are identified in the first two steps, which together take under a second on a multi-gigabyte file.

<svg viewBox="0 0 860 480" role="img" aria-labelledby="diag-t diag-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="diag-t">Diagnostic cascade for a suspect point cloud run</title>
  <desc id="diag-d">A four-level cascade ordered by cost. The header check is free and catches a missing coordinate reference system, a coarse scale and implausible bounds. The count check is nearly free and catches an emptied stage, a collapsed classification and dropped points. The distribution check is cheap and catches surviving outliers, density collapse and truncated extents. The geometry check is expensive and catches tiling seams, registration residuals and neighbourhood artefacts. A note records that roughly eighty percent of real failures are identified in the first two levels.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="480" fill="var(--surface)"/>
  <defs>
    <marker id="diag-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.5" marker-end="url(#diag-arrow)">
    <path d="M430,124 L430,152"/>
    <path d="M430,224 L430,252"/>
    <path d="M430,324 L430,352"/>
  </g>
  <rect x="120" y="40" width="620" height="84" rx="10" fill="var(--accent-green)" opacity="0.22" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="430" y="70" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">1 · header — free</text>
  <text x="430" y="94" text-anchor="middle" font-size="11.5" fill="var(--text)">missing CRS · coarse scale · implausible bounds · wrong point format</text>
  <text x="430" y="114" text-anchor="middle" font-size="11" fill="var(--muted)">no points decompressed</text>
  <rect x="120" y="140" width="620" height="84" rx="10" fill="var(--primary)" opacity="0.2" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="430" y="170" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">2 · counts — near free</text>
  <text x="430" y="194" text-anchor="middle" font-size="11.5" fill="var(--text)">emptied stage · collapsed classification · dropped points</text>
  <text x="430" y="214" text-anchor="middle" font-size="11" fill="var(--muted)">one pass, or header metadata</text>
  <rect x="120" y="240" width="620" height="84" rx="10" fill="var(--accent-gold)" opacity="0.22" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="430" y="270" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">3 · distribution — cheap</text>
  <text x="430" y="294" text-anchor="middle" font-size="11.5" fill="var(--text)">surviving outliers · density collapse · truncated extent</text>
  <text x="430" y="314" text-anchor="middle" font-size="11" fill="var(--muted)">percentiles over a sample</text>
  <rect x="120" y="340" width="620" height="84" rx="10" fill="var(--accent-red)" opacity="0.18" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="430" y="370" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">4 · geometry — expensive</text>
  <text x="430" y="394" text-anchor="middle" font-size="11.5" fill="var(--text)">tiling seams · registration residual · neighbourhood artefacts</text>
  <text x="430" y="414" text-anchor="middle" font-size="11" fill="var(--muted)">loads points, builds trees</text>
  <text x="430" y="456" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">About four failures in five are identified before level three.</text>
</svg>

*Figure 1 — The cascade. Running it in this order is what keeps diagnosis a minute rather than an afternoon.*

## Step 1: The header check

```python
import laspy
import numpy as np


def header_diagnostics(path: str, *, expect_epsg: int | None = None,
                       max_scale: float = 0.005) -> dict:
    """Everything wrong that can be seen without decompressing a point."""
    with laspy.open(path) as fh:
        h = fh.header
    problems = []

    crs = h.parse_crs()
    if crs is None:
        problems.append("no CRS — the cloud will open at the origin")
    elif expect_epsg and crs.to_epsg() != expect_epsg:
        problems.append(f"CRS is EPSG:{crs.to_epsg()}, expected {expect_epsg}")

    if float(np.max(h.scales)) > max_scale:
        problems.append(f"scale {h.scales.tolist()} coarser than {max_scale} m")

    extent = np.asarray(h.maxs) - np.asarray(h.mins)
    if (extent <= 0).any():
        problems.append("degenerate bounds — the file may be empty or truncated")
    if extent[2] > 2000:
        problems.append(f"vertical extent {extent[2]:.0f} m — surviving outliers")
    if h.point_count == 0:
        problems.append("zero points")

    return {"points": int(h.point_count), "extent": extent.tolist(),
            "scales": h.scales.tolist(), "problems": problems}
```

The vertical-extent check is the highest-yield single line in this section. A photogrammetric cloud with a 2 km vertical range has surviving blunders, and those blunders will defeat every auto-scaled visualisation, every classification and every statistic downstream. The remedy is in [filtering noise and outliers from dense clouds](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/filtering-noise-and-outliers-from-dense-clouds/).

## Step 2: The count check

A stage that produced zero points is the commonest cause of an empty output, and pipelines do not report it — the file is written, it is simply empty, and every stage after it ran on nothing.

```python
import json
import subprocess


def stage_counts(pipeline: dict) -> list[dict]:
    """Point count after each stage, by running truncated pipelines.

    Slower than a single run, but it turns "the output is empty" into "stage
    three emptied it", which is the whole diagnosis.
    """
    stages = pipeline["pipeline"]
    counts = []
    for i in range(1, len(stages) + 1):
        partial = {"pipeline": stages[:i] + [{"type": "filters.stats"}]}
        proc = subprocess.run(["pdal", "pipeline", "--stdin", "--metadata=/dev/stdout"],
                              input=json.dumps(partial), text=True,
                              capture_output=True)
        try:
            meta = json.loads(proc.stdout)
            n = meta["stages"]["filters.stats"]["statistic"][0]["count"]
        except Exception:
            n = None
        label = stages[i - 1].get("type", "reader") if isinstance(stages[i - 1], dict) else "reader"
        counts.append({"stage": i, "type": label, "points": n})
        if n == 0:
            break
    return counts
```

Common culprits: a `filters.range` whose limits exclude everything, a `filters.crop` with bounds in the wrong CRS, or a classification-based filter applied before the classification ran. All three produce an empty result and no error. [Diagnosing empty output from a PDAL pipeline](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/diagnosing-empty-output-from-a-pdal-pipeline/) covers the full set.

## Step 3: The distribution check

```python
import json

import numpy as np
import pdal


def distribution_diagnostics(path: str, sample: int = 2_000_000) -> dict:
    """Percentiles, density and class balance from a sample of the cloud."""
    pipe = pdal.Pipeline(json.dumps({"pipeline": [
        path, {"type": "filters.sample", "radius": 0.0}]}))
    pipe.execute()
    a = pipe.arrays[0]
    if a.size > sample:
        idx = np.random.default_rng(0).choice(a.size, size=sample, replace=False)
        a = a[idx]

    z = a["Z"]
    classes, counts = np.unique(a["Classification"], return_counts=True)
    area = (a["X"].max() - a["X"].min()) * (a["Y"].max() - a["Y"].min())

    problems = []
    tail = float(z.max() - np.percentile(z, 99.9))
    if tail > 50:
        problems.append(f"top 0.1 % of points span {tail:.0f} m — blunders survive")
    if len(classes) == 1:
        problems.append(f"every point is class {int(classes[0])} — "
                        "classification did not run or did not converge")
    ground = dict(zip(classes.tolist(), counts.tolist())).get(2, 0)
    if ground and ground / a.size < 0.05:
        problems.append(f"ground is {ground / a.size:.1%} of points")

    return {"z_percentiles": np.percentile(z, [1, 50, 99, 99.9]).tolist(),
            "density_per_m2": float(a.size / max(area, 1e-9)),
            "classes": dict(zip(classes.tolist(), counts.tolist())),
            "problems": problems}
```

## Step 4: Memory failures, which are their own category

A process killed without a Python traceback is almost always the kernel's out-of-memory killer, and the diagnosis is structural rather than incidental: some stage in the chain cannot stream. Checking headroom *before* starting a blocking stage converts a crash into a useful error.

```python
import psutil


def assert_memory_headroom(point_count: int, *, bytes_per_point: int = 64,
                           factor: float = 2.5) -> None:
    """Refuse to start a blocking stage that clearly will not fit.

    64 bytes per point is a realistic in-memory figure once coordinates,
    classification and a few computed dimensions are present; the factor
    covers the temporaries a neighbourhood filter allocates.
    """
    need = point_count * bytes_per_point * factor
    available = psutil.virtual_memory().available
    if need > available:
        raise MemoryError(
            f"this stage needs about {need / 1e9:.1f} GB and {available / 1e9:.1f} GB "
            "is available — tile the input or use a streaming alternative")
```

The remedies are in [resolving memory errors in PDAL and laspy](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/resolving-memory-errors-in-pdal-and-laspy/) and the streaming analysis in [choosing a library for streaming versus in-memory work](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/choosing-a-library-for-streaming-versus-in-memory-work/).

## Step 5: Reading a PDAL error message properly

PDAL's diagnostics are informative once their structure is understood, and opaque until then. Three shapes account for most of what a pipeline reports.

**A schema or option error names a stage and a key.** `filters.smrf: Option 'windowsize' not recognized` means exactly what it says: the option name is wrong, usually because a parameter was renamed between versions or copied from documentation for a different filter. These are cheap to fix and never indicate a data problem.

**A GDAL or PROJ error surfaces through PDAL without much context.** `Cannot find proj.db` or `PROJ: internal_proj_create: no database context` are environment failures, not pipeline failures — the code is correct and the container is missing its PROJ data. The same message appears in the raster stack, and the fix is documented in [fixing GDAL PROJ database context errors](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/fixing-gdal-proj-database-context-errors/).

**A message about dimensions means a stage was asked for something not present.** `Dimension 'HeightAboveGround' does not exist` almost always means a stage order problem: the filter that creates the dimension runs after the one that consumes it. PDAL executes stages in the order written, and the error is the first sign that the order is wrong.

```python
import json
import subprocess


def run_pipeline(pipeline: dict) -> dict:
    """Run a pipeline and classify any failure into an actionable category."""
    proc = subprocess.run(["pdal", "pipeline", "--stdin"],
                          input=json.dumps(pipeline), text=True,
                          capture_output=True)
    if proc.returncode == 0:
        return {"ok": True}

    err = (proc.stderr or "").strip()
    if "not recognized" in err or "Schema" in err:
        category = "pipeline definition — an option name or type is wrong"
    elif "proj" in err.lower() or "GDAL" in err:
        category = "environment — PROJ or GDAL data is missing or mismatched"
    elif "does not exist" in err and "Dimension" in err:
        category = "stage order — a dimension is consumed before it is created"
    elif "std::bad_alloc" in err or "Killed" in err:
        category = "memory — a stage could not stream"
    else:
        category = "unclassified"
    return {"ok": False, "category": category, "stderr": err[:500]}
```

Classifying the failure before reacting to it is worth the twelve lines, because the four categories have entirely different remedies and the temptation is always to treat every failure as a data problem.

## Step 6: Building the checks into the run rather than the runbook

Every check on this page is a few lines and runs in seconds. The difference between a team that ships quiet failures and one that does not is almost never knowledge of the checks — it is whether they execute automatically.

Three integration points work well. **After every write**, run the header diagnostics; it is free and catches the largest class of delivery fault. **Before every blocking stage**, assert memory headroom; it converts an unexplained kill into a message naming the stage and the shortfall. **Before every delivery**, run the full cascade and compare against the previous run for the same site.

```python
from pathlib import Path


def pipeline_with_gates(src: str, dst: str, stages: list[dict],
                        *, expect_epsg: int, expect_density: float,
                        previous: dict | None = None) -> dict:
    """A processing run with the diagnostics wired in rather than documented."""
    pipeline = {"pipeline": [src, *stages,
                             {"type": "writers.las", "filename": dst,
                              "compression": "laszip", "forward": "all"}]}

    result = run_pipeline(pipeline)
    if not result["ok"]:
        raise RuntimeError(f"{result['category']}: {result['stderr']}")

    report = gate_output(dst, expect_epsg=expect_epsg,
                         expect_density=expect_density,
                         previous_points=(previous or {}).get("points"))
    report["output_bytes"] = Path(dst).stat().st_size
    return report
```

The run record this produces is the same artefact the rest of this section keeps asking for. A month later, when somebody questions a deliverable, the answer to "was this checked" is a stored report rather than a recollection — and on the occasions when something did slip through, the stored reports are what make it possible to find out when it started.

A final note on discipline: resist the urge to lower a threshold when it fires. A ground-fraction gate that trips on one site is telling you something about that site, and the right response is to look rather than to relax the number. Thresholds that have been quietly widened over a year are indistinguishable from no thresholds at all.

## Parameter deep-dive

| Check | Cost | Catches | Threshold |
| --- | --- | --- | --- |
| CRS present | free | Cloud opening at the origin | any absence |
| Scale | free | Quantised coordinates | > 5 mm |
| Vertical extent | free | Surviving blunders | > 2000 m |
| Point count zero | free | An emptied stage | any |
| Per-stage counts | one run per stage | Which stage emptied it | first zero |
| Class histogram | cheap | Classification collapse | single class |
| Ground fraction | cheap | Failed ground filter | < 5 % |
| 99.9th percentile tail | cheap | Outliers below the extent threshold | > 50 m |
| Point density | cheap | Reconstruction collapse | < 20 % of expected |
| Memory headroom | free | The OOM kill, before it happens | need > available |
| Tile seam gradient | expensive | Inadequate halo | z-score > 4 |

## Verification and output inspection

Bundling the cascade into one function that runs on every output is what turns these from debugging tools into a gate.

```python
def gate_output(path: str, *, expect_epsg: int, expect_density: float,
                previous_points: int | None = None) -> dict:
    """Run the cascade and fail the job on anything in it."""
    report = {"header": header_diagnostics(path, expect_epsg=expect_epsg)}
    if report["header"]["problems"]:
        raise ValueError("; ".join(report["header"]["problems"]))

    report["distribution"] = distribution_diagnostics(path)
    if report["distribution"]["problems"]:
        raise ValueError("; ".join(report["distribution"]["problems"]))

    got = report["distribution"]["density_per_m2"]
    if got < 0.2 * expect_density:
        raise ValueError(f"density {got:.0f}/m² is far below the expected "
                         f"{expect_density:.0f}/m² — reconstruction degraded")
    if previous_points and report["header"]["points"] < 0.5 * previous_points:
        raise ValueError("point count halved against the previous run")
    return report
```

Comparing against the previous run is the addition worth making on a monitoring contract. Absolute thresholds catch gross failures; a comparison against last month catches the gradual degradation that absolute thresholds never trip.

## A worked diagnosis

A concrete example shows how quickly the cascade closes a question. A monthly run produces a DTM with no data over half the site, and the job reported success.

The header check passes: CRS present, scale 1 mm, bounds plausible, 214 million points. So the file is not empty and the coordinates are sound — which already rules out the format failures entirely.

The count check shows 214 million points in and 214 million out, so nothing was removed. But the class histogram from the distribution check shows 211 million points in class 1 and three million in class 2. Ground is 1.4 % of the cloud, below the five percent floor, and the gate fires.

That narrows it to the classifier in one step. Looking at the parameters recorded with the run, the SMRF window is 6 m where the previous month used 18 m — somebody changed it while investigating a building that appeared in the terrain, and the change shipped. The small window treats every gentle rise as an object, so most of the site classified as non-ground and the DTM has nothing to interpolate from.

Total elapsed time: under two minutes, none of it spent in a viewer. The three things that made it quick were that the parameters were recorded with the output, that the class histogram was computed automatically, and that the ground-fraction gate had a number attached rather than a judgement.

<svg viewBox="0 0 880 310" role="img" aria-labelledby="pcsymp-t pcsymp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pcsymp-t">Reading a point cloud failure from where it appears</title>
  <desc id="pcsymp-d">Two columns. The fails loudly column lists memory exhaustion, an unreadable file, and a pipeline stage rejecting its input, all of which stop the run and name themselves. The fails quietly column lists an empty output written successfully, a spatial reference silently dropped on write, coordinates quantised by a coarse scale factor, and a filter that matched nothing, all of which produce a file, exit zero, and are discovered downstream by somebody else.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">fails loudly</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">memory exhausted</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">an unreadable file</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">a stage rejecting its input</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">the run stops and names itself</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">fails quietly</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">an empty output, written successfully</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">a spatial reference dropped on write</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">coordinates quantised by a coarse scale</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">a filter that matched nothing</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The right-hand column is why a pipeline needs assertions rather than only error handling.</text>
</svg>

*Figure 3 — The expensive failures are the ones that exit zero.*

<svg viewBox="24 84 832 200" role="img" aria-labelledby="pctriage-t pctriage-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pctriage-t">Triaging a point cloud failure from the outside in</title>
  <desc id="pctriage-d">A four-stage triage. Stage one inspects the file's own header, confirming the point count, the extent and the declared spatial reference are what the survey should have produced. Stage two counts points at each pipeline stage, which localises a disappearance to one filter rather than to the pipeline as a whole. Stage three compares the coordinate ranges against the survey's expected extent, which catches a scale, offset or reference problem that nothing else reports. Stage four inspects the output's header the same way the input's was inspected, since what a writer produced is rarely assumed to differ from what it was given.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="pctriage-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="180" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="130" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. the header</text>
  <text x="130" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">point count, extent,</text>
  <text x="130" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">declared reference</text>
  <line x1="224" y1="152" x2="242" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#pctriage-a)"/>
  <rect x="246" y="100" width="180" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="337" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. stage counts</text>
  <text x="337" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">localise a disappearance</text>
  <text x="337" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">to one filter</text>
  <line x1="430" y1="152" x2="448" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#pctriage-a)"/>
  <rect x="453" y="100" width="180" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="543" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. coordinate ranges</text>
  <text x="543" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">against the survey's</text>
  <text x="543" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">expected extent</text>
  <line x1="636" y1="152" x2="654" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#pctriage-a)"/>
  <rect x="660" y="100" width="180" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="750" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. the output header</text>
  <text x="750" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">checked exactly as the</text>
  <text x="750" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">input's was</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Stage 4 is skipped almost universally, and it is where a silently dropped reference appears.</text>
</svg>

*Figure 4 — Four inspections, and the last is the one nobody performs.*

## Troubleshooting

**The output file is empty and nothing raised.**
A stage emptied the cloud. Run the per-stage count and look for the first zero; a range filter with wrong limits or a crop in the wrong CRS are the usual causes.

**The cloud opens at the origin.**
No CRS in the file, or one written in an encoding the reader does not support. See [fixing SRS lost when writing LAS files](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/fixing-srs-lost-when-writing-las-files/).

**The process was killed with no traceback.**
The kernel's OOM killer. A stage cannot stream; tile the input or size the machine.

**Every point is the same class.**
Either classification never ran, or a preceding filter removed everything it would have classified. Check the per-stage counts and the stage order.

**The classification changes between identical runs.**
The classification was not reset before filtering, so each run built on the last. Begin the pipeline by assigning class zero.

**Elevation statistics are dominated by a handful of points.**
Blunders survived filtering. Check the 99.9th percentile against the maximum; a large gap between them is the signature.

**Attributes the pipeline computed are missing from the output.**
An intermediate stage dropped undeclared extra dimensions. Declare them explicitly on every writer.

## Related

- [Diagnosing Empty Output from a PDAL Pipeline](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/diagnosing-empty-output-from-a-pdal-pipeline/)
- [Fixing SRS Lost When Writing LAS Files](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/fixing-srs-lost-when-writing-las-files/)
- [Resolving Memory Errors in PDAL and laspy](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/resolving-memory-errors-in-pdal-and-laspy/)
- [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)
- [Point Cloud Formats and Interchange in Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/point-cloud-formats-and-interchange-in-python/)

← [Point Cloud Processing & 3D Deliverables](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {"@type": "Question", "name": "Why is a PDAL output file empty with no error?", "acceptedAnswer": {"@type": "Answer", "text": "A stage removed every point and the pipeline continued. Run truncated pipelines and record the count after each stage; the first zero names the offending stage, usually a range filter with wrong limits or a crop in the wrong CRS."}},
    {"@type": "Question", "name": "What does it mean when a point cloud process is killed with no traceback?", "acceptedAnswer": {"@type": "Answer", "text": "The kernel's out-of-memory killer ended it. Some stage in the chain cannot stream, so the whole cloud had to be held in memory. Tile the input with a halo or substitute a streaming alternative."}},
    {"@type": "Question", "name": "How do you spot surviving outliers without opening a viewer?", "acceptedAnswer": {"@type": "Answer", "text": "Compare the maximum elevation against the 99.9th percentile. A large gap between them means a handful of blunders are stretching the extent and will defeat every downstream statistic."}},
    {"@type": "Question", "name": "Why does classification change between identical runs?", "acceptedAnswer": {"@type": "Answer", "text": "The existing classification was not reset, so each run layered decisions on top of the previous one. Begin the pipeline by assigning classification zero."}}
  ]
}
</script>
