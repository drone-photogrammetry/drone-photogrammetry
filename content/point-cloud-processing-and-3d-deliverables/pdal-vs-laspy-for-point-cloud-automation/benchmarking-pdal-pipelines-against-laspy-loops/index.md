---
title: "Benchmarking PDAL Pipelines Against laspy Loops"
description: "A benchmark that measures the library rather than the disk cache: warm-up, representative files, peak memory, and the three regimes where the answer flips."
slug: benchmarking-pdal-pipelines-against-laspy-loops
type: howto
breadcrumb: "Benchmarking"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Benchmarking PDAL Pipelines Against laspy Loops

Somebody times a read in both libraries, gets 4.1 seconds against 11.8, and the pipeline architecture is decided. A week later the same test on a different machine gives the opposite ordering, and nobody can explain it.

Point-cloud benchmarks are unusually easy to get wrong, because almost all of the time in a realistic operation goes to decompression and file I/O rather than to the library's own logic — and both of those are dominated by effects that have nothing to do with the code being compared. This page covers measuring honestly, and the three regimes where the answer genuinely differs, extending the comparison in [PDAL vs laspy for point cloud automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/).

## Four ways a point-cloud benchmark lies

**The page cache.** The first read of a 4 GB LAZ pulls it from disk; the second reads it from RAM. Whichever library runs second wins by a factor that has nothing to do with either. Every measurement must either run warm — after a discarded warm-up pass — or drop caches between runs, and the two choices measure different things.

**Unrepresentative files.** A benchmark on a ten-million-point tile says little about behaviour on a four-hundred-million-point survey, because the regime changes: at the small size everything fits in memory and at the large size it does not, and the library that wins is the one that never had to swap.

**Different work.** `laspy.read()` decompresses every dimension in the file. A PDAL pipeline may only materialise the dimensions its stages need. Comparing them directly compares different amounts of work, and the fix is to name the dimensions explicitly on both sides.

**Peak memory ignored.** A run that completes in 40 seconds using 30 GB is not faster than one taking 90 seconds in 3 GB, if the production machine has 16 GB. Wall time alone is the wrong metric for this comparison.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="bm-t bm-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bm-t">The same comparison measured four ways, giving four orderings</title>
  <desc id="bm-d">Four paired bars comparing two libraries under different measurement conditions. Cold cache shows both slow and nearly equal. Warm cache shows both much faster with a clear ordering. Full dimensions versus named dimensions reverses the ordering, because one library was materialising less data. Including peak memory reverses it again on a sixteen gigabyte machine, where the faster run would not have completed at all. A note states that none of the four measurements is wrong, and that each answers a different question.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <g font-size="11.5" font-weight="650" fill="var(--text)" text-anchor="middle">
    <text x="140" y="60">cold cache</text>
    <text x="330" y="60">warm cache</text>
    <text x="530" y="60">named dims</text>
    <text x="730" y="60">peak memory</text>
  </g>
  <line x1="60" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <rect x="104" y="140" width="30" height="150" fill="var(--primary)" opacity="0.5"/>
  <rect x="146" y="146" width="30" height="144" fill="var(--accent-gold)" opacity="0.5"/>
  <rect x="294" y="212" width="30" height="78" fill="var(--primary)" opacity="0.5"/>
  <rect x="336" y="178" width="30" height="112" fill="var(--accent-gold)" opacity="0.5"/>
  <rect x="494" y="230" width="30" height="60" fill="var(--primary)" opacity="0.5"/>
  <rect x="536" y="246" width="30" height="44" fill="var(--accent-gold)" opacity="0.5"/>
  <rect x="694" y="110" width="30" height="180" fill="var(--primary)" opacity="0.5"/>
  <rect x="736" y="238" width="30" height="52" fill="var(--accent-gold)" opacity="0.5"/>
  <text x="694" y="100" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-red)">OOM</text>
  <g font-size="10.5" fill="var(--muted)" text-anchor="middle">
    <text x="119" y="308">A</text><text x="161" y="308">B</text>
    <text x="309" y="308">A</text><text x="351" y="308">B</text>
    <text x="509" y="308">A</text><text x="551" y="308">B</text>
    <text x="709" y="308">A</text><text x="751" y="308">B</text>
  </g>
  <text x="430" y="348" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Four measurements, three different winners, no mistakes.</text>
  <text x="430" y="376" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Each condition answers a different question; the benchmark must state which one it asked.</text>
</svg>

*Figure 1 — Why point-cloud benchmarks are so often contradicted by the next person to run one.*

## Minimal reproducible solution

```python
import gc
import json
import time
import tracemalloc
from statistics import median


def bench(fn, *, repeats: int = 5, warmup: int = 1) -> dict:
    """Time and peak-memory a callable, discarding warm-up runs.

    tracemalloc measures Python allocations only, which is the honest number
    for laspy and an undercount for PDAL, whose work happens in C++. Peak RSS
    from the OS is the fair comparison; tracemalloc is a useful supplement.
    """
    for _ in range(warmup):
        fn()
    gc.collect()

    times = []
    tracemalloc.start()
    for _ in range(repeats):
        gc.collect()
        start = time.perf_counter()
        fn()
        times.append(time.perf_counter() - start)
    _, py_peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    return {"median_s": median(times), "min_s": min(times),
            "spread_s": max(times) - min(times),
            "python_peak_mb": py_peak / 1e6}


def peak_rss_mb() -> float:
    """Process peak resident set size, which includes the C++ side."""
    import resource
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0
```

Reporting the spread alongside the median is what makes a benchmark trustworthy. A spread larger than the difference between the two candidates means the measurement cannot distinguish them, and the correct conclusion is "no measurable difference" rather than whichever number came out lower.

## Making the two sides do the same work

```python
import json

import laspy
import numpy as np
import pdal

DIMS = ["X", "Y", "Z", "Classification"]


def laspy_read(path: str) -> np.ndarray:
    """Read only the dimensions under test."""
    las = laspy.read(path)
    return np.column_stack([las.x, las.y, las.z,
                            las.classification]).astype(np.float64)


def pdal_read(path: str) -> np.ndarray:
    """Read the same dimensions through a minimal pipeline."""
    pipe = pdal.Pipeline(json.dumps({"pipeline": [path]}))
    pipe.execute()
    a = pipe.arrays[0]
    return np.column_stack([a[d] for d in DIMS]).astype(np.float64)


def assert_equivalent(path: str) -> None:
    """A benchmark of two functions that return different things is meaningless."""
    a, b = laspy_read(path), pdal_read(path)
    assert a.shape == b.shape, f"different point counts: {a.shape} vs {b.shape}"
    order_a = np.lexsort((a[:, 2], a[:, 1], a[:, 0]))
    order_b = np.lexsort((b[:, 2], b[:, 1], b[:, 0]))
    assert np.allclose(a[order_a], b[order_b], atol=1e-6), "results differ"
```

The equivalence assertion is not optional. A benchmark where one side quietly returns fewer dimensions, or drops withheld points, is measuring two different operations — and this is the single most common flaw in published comparisons.

<svg viewBox="0 0 880 458" role="img" aria-labelledby="benchhon-t benchhon-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="benchhon-t">What an honest point cloud benchmark has to control</title>
  <desc id="benchhon-d">Four controls are listed. Page cache state must be equalised, because a second run of the same file reads from memory and appears several times faster than the first for reasons unrelated to the library. Output must be verified identical, since a pipeline that skips work is not faster, it is doing less. Peak memory must be recorded alongside wall time, because the streaming and in-memory approaches trade exactly these against each other. The dataset must be representative in both size and density, as a result from a two-million-point sample rarely survives contact with a four-hundred-million-point survey.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="458" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">page cache state</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">a second read comes from memory and looks several times faster</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">identical output</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">a pipeline that skips work is not faster, it is doing less</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">peak memory alongside time</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">streaming and in-memory trade exactly these against each other</text>
  <rect x="60" y="314" width="760" height="74" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="94" y="342" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">a representative dataset</text>
  <text x="94" y="366" text-anchor="start" font-size="11.5" fill="var(--text)">a two-million-point sample rarely survives a real survey</text>
  <text x="440" y="426" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Uncontrolled, any of the four produces a result that reverses on the real workload.</text>
</svg>

*Figure 3 — Four controls, each of which alone can invert the conclusion.*

## Edge-case matrix

| Benchmark condition | What it measures | When it is the right question |
| --- | --- | --- |
| Cold cache, single run | Disk throughput | First-touch latency on a batch server |
| Warm cache, repeated | Library and decompression cost | Iterative development, repeated access |
| File larger than RAM | Whether the job completes at all | Production sizing |
| Named dimensions both sides | Like-for-like read cost | Any fair comparison |
| All dimensions both sides | Full materialisation cost | Archival conversion work |
| Single-threaded | Per-core efficiency | Shared, oversubscribed machines |
| All cores | Wall time for one job | Dedicated processing nodes |
| Peak RSS recorded | Feasibility on the target machine | Always |

The single-threaded row deserves attention on shared infrastructure. PDAL's filters take a `threads` option and will happily consume every core, which looks excellent in a benchmark on an idle machine and degrades every other job on a busy one. Measuring at the concurrency production actually has is the only measurement that predicts production.

## Verification snippet

```python
def report(results: dict[str, dict], threshold: float = 0.15) -> str:
    """Turn two benchmark results into an honest one-line conclusion."""
    (name_a, a), (name_b, b) = results.items()
    ratio = a["median_s"] / b["median_s"]
    noise = (a["spread_s"] + b["spread_s"]) / (a["median_s"] + b["median_s"])

    if noise > abs(1 - ratio):
        return (f"no measurable difference: run-to-run spread ({noise:.0%}) exceeds "
                f"the gap between {name_a} and {name_b}")
    faster, slower = (name_b, name_a) if ratio > 1 else (name_a, name_b)
    return (f"{faster} is {max(ratio, 1/ratio):.2f}× faster than {slower} "
            f"(spread {noise:.0%}); peak RSS "
            f"{a['python_peak_mb']:.0f} vs {b['python_peak_mb']:.0f} MB")
```

<svg viewBox="0 0 860 400" role="img" aria-labelledby="reg-t reg-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="reg-t">Three regimes where the faster library changes</title>
  <desc id="reg-d">Three panels covering the regimes. For plain reading, both libraries land within about twenty percent of each other because the time is spent in shared decompression code. For standard filters such as outlier removal or ground classification, PDAL is roughly fifteen times faster because its implementations are tuned and a hand-rolled equivalent is not. For bespoke per-point arithmetic, laspy is about three times faster because the alternative pays Python costs plus marshalling overhead. A note states the regime should be identified before the benchmark, not after.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="40" y="60" width="240" height="200" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="160" y="94" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">plain reading</text>
  <text x="160" y="132" text-anchor="middle" font-size="11.5" fill="var(--text)">both in the same</text>
  <text x="160" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">decompression code</text>
  <text x="160" y="192" text-anchor="middle" font-size="14" font-weight="700" fill="var(--primary-700)">within 20 %</text>
  <text x="160" y="224" text-anchor="middle" font-size="11" fill="var(--muted)">chunk size matters more</text>
  <rect x="310" y="60" width="240" height="200" rx="10" fill="var(--surface-2)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="430" y="94" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">standard filters</text>
  <text x="430" y="132" text-anchor="middle" font-size="11.5" fill="var(--text)">outlier, SMRF, HAG</text>
  <text x="430" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">tuned for a decade</text>
  <text x="430" y="192" text-anchor="middle" font-size="14" font-weight="700" fill="var(--primary-700)">PDAL ≈ 15×</text>
  <text x="430" y="224" text-anchor="middle" font-size="11" fill="var(--muted)">not a language difference</text>
  <rect x="580" y="60" width="240" height="200" rx="10" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="700" y="94" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">bespoke arithmetic</text>
  <text x="700" y="132" text-anchor="middle" font-size="11.5" fill="var(--text)">one NumPy expression</text>
  <text x="700" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">vs a Python filter stage</text>
  <text x="700" y="192" text-anchor="middle" font-size="14" font-weight="700" fill="var(--accent-gold)">laspy ≈ 3×</text>
  <text x="700" y="224" text-anchor="middle" font-size="11" fill="var(--muted)">marshalling overhead</text>
  <text x="430" y="312" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Identify the regime first. The benchmark then confirms rather than decides.</text>
  <text x="430" y="342" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A single number for "which is faster" is a category error — there are three answers.</text>
</svg>

*Figure 2 — The three regimes, and roughly what to expect in each before measuring anything.*

## Reporting a benchmark somebody else can trust

A benchmark result travels further than the machine it was run on, so it should carry enough context to be re-evaluated. Five items are enough: the library versions, the file used (point count, dimensions, compression), the machine (cores, RAM, storage type), the cache condition, and the concurrency. Without them, a number is folklore within a month.

```python
import platform

import laspy


def benchmark_context(path: str) -> dict:
    """Everything a reader needs to judge whether a result applies to them."""
    import pdal
    with laspy.open(path) as fh:
        h = fh.header
    return {
        "laspy": laspy.__version__,
        "pdal_python": pdal.__version__,
        "file": {"points": int(h.point_count),
                 "point_format": h.point_format.id,
                 "compressed": str(path).endswith(".laz")},
        "machine": {"cpu": platform.processor(),
                    "cores": __import__("os").cpu_count(),
                    "python": platform.python_version()},
        "cache": "warm",          # state it explicitly; the reader cannot infer it
        "concurrency": 1,
    }
```

Two conventions make the results actually useful. Record the benchmark alongside the decision it informed, so that when the decision is revisited the evidence is there. And re-run it when a major version of either library lands — PDAL's filter implementations and laspy's LAZ backends both change materially between releases, and a two-year-old benchmark is a statement about software nobody is running any more.

## What to do with the result

A benchmark's job is to close a question, and closing it means writing down what was decided as well as what was measured. Three outcomes are common and each has a different follow-up.

**A clear winner in the regime that matters.** Adopt it for that stage and move on. Do not generalise the result to other stages — the regimes really are different, and a library that wins the filtering benchmark may lose the header benchmark by a larger factor.

**No measurable difference.** This is the most common outcome for plain reading, and it is a useful one: it means the choice can be made on maintainability, packaging or team familiarity with no performance cost. Record that explicitly, so the next person does not re-run the same benchmark hoping for a different answer.

**A surprising result.** Investigate before acting. Surprises in this area are usually measurement artefacts — a cache effect, a dimension mismatch, or one side quietly running multi-threaded. A result that contradicts the regimes above is more likely to be a flawed benchmark than a discovery.

## When to escalate

- **The two libraries disagree on the result, not just the time.** Stop benchmarking and find out why. A difference in point count or coordinate values is a correctness problem and makes the timing irrelevant.
- **Performance is the deciding factor in an architecture choice.** It usually should not be. Streaming capability, reproducibility and maintainability outlast a factor of two, and the [comparison page](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/) covers the axes that persist.
- **A job is slow and neither library is the bottleneck.** Check storage throughput before rewriting anything; on network-mounted data, both libraries are waiting on the same pipe.

## Related

- [PDAL vs laspy for Point Cloud Automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/)
- [Choosing a Library for Streaming Versus In-Memory Work](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/choosing-a-library-for-streaming-versus-in-memory-work/)
- [Resolving Memory Errors in PDAL and laspy](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/resolving-memory-errors-in-pdal-and-laspy/)

← [PDAL vs laspy for Point Cloud Automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/pdal-vs-laspy-for-point-cloud-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Benchmarking PDAL Pipelines Against laspy Loops",
  "description": "Measure two point-cloud libraries honestly: control the page cache, use representative files, make both sides do the same work, record peak memory, and report enough context for the result to be re-evaluated.",
  "step": [
    {"@type": "HowToStep", "name": "Control the cache condition", "text": "The first read comes from disk and the second from RAM, so whichever library runs second wins for reasons unrelated to either."},
    {"@type": "HowToStep", "name": "Make both sides do the same work", "text": "Name the dimensions explicitly and assert that the two implementations return identical arrays before timing them."},
    {"@type": "HowToStep", "name": "Record peak memory, not only wall time", "text": "A run that completes in half the time using thirty gigabytes is not faster on a sixteen-gigabyte machine; it does not complete."},
    {"@type": "HowToStep", "name": "Report the spread", "text": "When run-to-run variation exceeds the gap between candidates, the honest conclusion is that there is no measurable difference."},
    {"@type": "HowToStep", "name": "Ship the context with the number", "text": "Library versions, file characteristics, machine, cache condition and concurrency are what let somebody else judge whether the result applies to them."}
  ]
}
</script>
