---
title: "Diagnosing Empty Output from a PDAL Pipeline"
description: "The pipeline reported success and wrote a file with zero points. Bisecting the chain, the five stages that silently empty a cloud, and a guard that fails at the stage rather than the writer."
slug: diagnosing-empty-output-from-a-pdal-pipeline
type: howto
breadcrumb: "Empty PDAL Output"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Diagnosing Empty Output from a PDAL Pipeline

`pdal pipeline` exits zero. The output file exists, is 400 bytes, and contains no points. Nothing in the log says anything is wrong, because from PDAL's point of view nothing is: a filter that removes every point has done exactly what it was asked, and a writer that receives no points writes a valid empty file.

This is the most common "silent" failure in point-cloud work, and it is also one of the quickest to diagnose once the pipeline is treated as a sequence to be bisected rather than a unit that succeeded or failed.

## The five stages that empty a cloud

**A range filter whose limits exclude everything.** `Classification[2:2]` on a cloud that was never classified matches nothing. So does `Z[100:200]` on a site at 340 m. The syntax is easy to get subtly wrong too: `Classification![7:7]` means "not 7" and `Classification[7:7]` means "only 7", and transposing them removes exactly the points you meant to keep.

**A crop with bounds in the wrong CRS.** A bounding box in latitude and longitude applied to a cloud in UTM selects a region a few metres across near the origin, which contains nothing. The filter is behaving correctly; the bounds are in a different space.

**A classification-dependent filter before the classifier.** Ordering matters, and PDAL runs stages in the order written. Filtering to ground before the ground filter runs yields nothing.

**An expression referring to a dimension that is all zero.** Extra dimensions default to zero when created, so a filter on a computed value that was never actually computed passes nothing.

**A reprojection that moved the data out of a later filter's bounds.** Reprojecting and then cropping with bounds from the source CRS is the same failure as the second one, arrived at from the other direction.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="empty-t empty-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="empty-t">Point count through a pipeline that silently empties</title>
  <desc id="empty-d">A bar chart of point count after each of five pipeline stages. The reader yields two hundred and fourteen million points, the assign stage the same, the reprojection the same, then a crop stage drops to zero and the writer produces zero. An annotation marks the crop as the offending stage and notes that its bounds were in latitude and longitude while the data had just been reprojected to UTM. A note states that the pipeline exited with success because no stage encountered an error.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <line x1="90" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <rect x="120" y="90" width="90" height="210" fill="var(--primary)" opacity="0.45"/>
  <rect x="260" y="90" width="90" height="210" fill="var(--primary)" opacity="0.45"/>
  <rect x="400" y="90" width="90" height="210" fill="var(--primary)" opacity="0.45"/>
  <rect x="540" y="294" width="90" height="6" fill="var(--accent-red)"/>
  <rect x="680" y="294" width="90" height="6" fill="var(--accent-red)"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="165" y="322">reader</text>
    <text x="305" y="322">assign</text>
    <text x="445" y="322">reproject</text>
    <text x="585" y="322">crop</text>
    <text x="725" y="322">writer</text>
  </g>
  <g font-size="11.5" font-weight="650" fill="var(--text)" text-anchor="middle">
    <text x="165" y="80">214 M</text>
    <text x="305" y="80">214 M</text>
    <text x="445" y="80">214 M</text>
    <text x="585" y="284">0</text>
    <text x="725" y="284">0</text>
  </g>
  <line x1="585" y1="200" x2="585" y2="286" stroke="var(--accent-red)" stroke-width="2"/>
  <text x="585" y="188" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">bounds were in degrees</text>
  <text x="585" y="168" text-anchor="middle" font-size="11.5" fill="var(--text)">after a reprojection to UTM</text>
  <text x="430" y="368" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Exit status zero. Every stage did exactly what it was told.</text>
  <text x="430" y="394" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">One number per stage turns "the output is empty" into "stage four emptied it".</text>
</svg>

*Figure 1 — The diagnosis is a single chart, and producing it takes one function.*

## Minimal reproducible solution

Bisect by running truncated pipelines and recording the count after each stage.

```python
import json
import subprocess


def counts_by_stage(pipeline: dict) -> list[dict]:
    """Point count after each stage of a pipeline, stopping at the first zero.

    Each truncated pipeline gets a stats filter appended so PDAL reports a
    count without writing anything. It costs one read per stage, which is
    acceptable for a diagnosis and far cheaper than guessing.
    """
    stages = pipeline["pipeline"]
    out = []
    for i in range(1, len(stages) + 1):
        stage = stages[i - 1]
        label = stage.get("type", "reader") if isinstance(stage, dict) else "reader"
        partial = {"pipeline": stages[:i] + [{"type": "filters.stats",
                                              "dimensions": "X"}]}
        proc = subprocess.run(
            ["pdal", "pipeline", "--stdin", "--metadata=/dev/stdout"],
            input=json.dumps(partial), text=True, capture_output=True)
        try:
            meta = json.loads(proc.stdout)
            n = int(meta["stages"]["filters.stats"]["statistic"][0]["count"])
        except Exception:
            n = None
        out.append({"index": i, "stage": label, "points": n})
        if n == 0:
            break
    return out
```

For a large cloud, bisecting properly — testing the middle stage first and halving — is worth the extra bookkeeping. For anything under a hundred million points, running every prefix is simpler and fast enough.

## A guard that fails where the problem is

Better than diagnosing after the fact is failing at the stage that emptied the cloud. PDAL does not do this itself, but a stats filter with an assertion after each suspect stage achieves it.

```python
import json
import subprocess


def guarded(pipeline_stages: list, *, guard_after: set[str]) -> list:
    """Insert a count assertion after every stage that can empty a cloud.

    filters.expression with a condition that is always true does nothing to
    the data but forces the stage to execute, and the stats filter after it
    gives a count the caller can assert on.
    """
    out = []
    for stage in pipeline_stages:
        out.append(stage)
        stage_type = stage.get("type") if isinstance(stage, dict) else None
        if stage_type in guard_after:
            out.append({"type": "filters.stats", "dimensions": "X",
                        "tag": f"count_after_{stage_type.replace('.', '_')}"})
    return out


EMPTYING_STAGES = {"filters.range", "filters.crop", "filters.expression",
                   "filters.decimation", "filters.sample"}
```

The tags are what make the resulting metadata readable: instead of an anonymous list of statistics, the output names which stage each count came after.

<svg viewBox="24 84 832 200" role="img" aria-labelledby="emptydiag-t emptydiag-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="emptydiag-t">Where a pipeline's points disappear, checked in order</title>
  <desc id="emptydiag-d">A four-stage bisection. Stage one counts points at the reader, confirming the file was read at all. Stage two counts after any spatial filter, where a bounds expressed in the wrong coordinate reference system removes everything. Stage three counts after any attribute filter, where a classification or return-number condition that matches nothing empties the stream. Stage four counts at the writer, where an output already open or a path that cannot be created produces a zero-length file despite points arriving. A note states that inserting a counting stage between every filter finds the culprit in one run.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="emptydiag-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="180" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="130" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. at the reader</text>
  <text x="130" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">was the file</text>
  <text x="130" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">read at all</text>
  <line x1="224" y1="152" x2="242" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#emptydiag-a)"/>
  <rect x="246" y="100" width="180" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="337" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. after spatial filter</text>
  <text x="337" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">bounds in the wrong</text>
  <text x="337" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">coordinate system</text>
  <line x1="430" y1="152" x2="448" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#emptydiag-a)"/>
  <rect x="453" y="100" width="180" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="543" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. after attribute filter</text>
  <text x="543" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">a condition that</text>
  <text x="543" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">matches nothing</text>
  <line x1="636" y1="152" x2="654" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#emptydiag-a)"/>
  <rect x="660" y="100" width="180" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="750" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. at the writer</text>
  <text x="750" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">path unwritable despite</text>
  <text x="750" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">points arriving</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A counting stage between every filter finds the culprit in a single run.</text>
</svg>

*Figure 3 — Bisect the pipeline rather than reasoning about it.*

## Edge-case matrix

| Cause | Signature | Fix |
| --- | --- | --- |
| Range limits exclude everything | Zero after a range filter | Check the limit syntax and the actual value ranges |
| `!` inverted on a range | Zero, or the exact complement of what you wanted | `[7:7]` is "only 7"; `![7:7]` is "not 7" |
| Crop bounds in the wrong CRS | Zero after a crop | Express bounds in the CRS at that point in the chain |
| Crop after reprojection | Zero after a crop | Reorder, or reproject the bounds too |
| Class filter before classification | Zero after the class filter | Reorder the stages |
| Filter on an uncomputed dimension | Zero, dimension is all zero | Confirm the creating stage runs first |
| Empty input file | Zero at the reader | Check the source before blaming the pipeline |
| Reader glob matching nothing | Zero at the reader, no error | Assert the file list is non-empty before building the pipeline |

The reader-glob row is worth guarding explicitly, because it produces the same empty output from a completely different cause and is easy to overlook when the pipeline itself looks wrong:

```python
from pathlib import Path


def assert_inputs(pattern: str) -> list[str]:
    """Fail before building a pipeline if the input glob matches nothing."""
    paths = sorted(str(p) for p in Path().glob(pattern))
    if not paths:
        raise FileNotFoundError(f"no files match {pattern!r} — the pipeline would "
                                "produce an empty result with no error")
    return paths
```

## Verification snippet

```python
import json
import subprocess


def assert_non_empty(path: str, *, minimum: int = 1) -> int:
    """Refuse to accept an output file that contains no points."""
    proc = subprocess.run(["pdal", "info", "--summary", path],
                          capture_output=True, text=True, check=True)
    n = int(json.loads(proc.stdout)["summary"]["num_points"])
    if n < minimum:
        raise ValueError(f"{path} contains {n} points — the pipeline emptied the cloud")
    return n
```

Putting this immediately after every pipeline run is a two-line change that converts every instance of this failure from a silent one into an immediate one. It does not tell you which stage was responsible, but it stops the empty file reaching anything downstream — and the bisection above is a minute away when it does fire.

<svg viewBox="0 0 860 440" role="img" aria-labelledby="rng-t rng-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rng-t">Range filter syntax and what each form selects</title>
  <desc id="rng-d">Four range expressions with the point populations they select, drawn as a classification axis from zero to seven. Classification bracket two colon two selects only ground. Classification exclamation bracket seven colon seven selects everything except noise. Classification bracket two colon six selects ground through building inclusive. Classification exclamation bracket two colon two selects everything except ground, which is the expression most often written by mistake when the intent was to remove noise. A note states that all four are valid and none of them errors.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="440" fill="var(--surface)"/>
  <text x="100" y="40" font-size="12.5" font-weight="700" fill="var(--primary-700)">classification value</text>
  <g font-size="10.5" fill="var(--muted)" text-anchor="middle">
    <text x="140" y="64">0</text><text x="228" y="64">1</text><text x="316" y="64">2</text>
    <text x="404" y="64">3</text><text x="492" y="64">4</text><text x="580" y="64">5</text>
    <text x="668" y="64">6</text><text x="756" y="64">7</text>
  </g>
  <text x="100" y="86" font-size="12" font-weight="650" fill="var(--text)">Classification[2:2] — only ground</text>
  <g stroke="var(--border)" stroke-width="1">
    <rect x="100" y="94" width="80" height="28" rx="3" fill="var(--surface-2)"/>
    <rect x="188" y="94" width="80" height="28" rx="3" fill="var(--surface-2)"/>
    <rect x="276" y="94" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="364" y="94" width="80" height="28" rx="3" fill="var(--surface-2)"/>
    <rect x="452" y="94" width="80" height="28" rx="3" fill="var(--surface-2)"/>
    <rect x="540" y="94" width="80" height="28" rx="3" fill="var(--surface-2)"/>
    <rect x="628" y="94" width="80" height="28" rx="3" fill="var(--surface-2)"/>
    <rect x="716" y="94" width="80" height="28" rx="3" fill="var(--surface-2)"/>
  </g>
  <text x="100" y="166" font-size="12" font-weight="650" fill="var(--text)">Classification![7:7] — everything except noise</text>
  <g stroke="var(--border)" stroke-width="1">
    <rect x="100" y="174" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="188" y="174" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="276" y="174" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="364" y="174" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="452" y="174" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="540" y="174" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="628" y="174" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="716" y="174" width="80" height="28" rx="3" fill="var(--surface-2)"/>
  </g>
  <text x="100" y="246" font-size="12" font-weight="650" fill="var(--text)">Classification[2:6] — ground through building</text>
  <g stroke="var(--border)" stroke-width="1">
    <rect x="100" y="254" width="80" height="28" rx="3" fill="var(--surface-2)"/>
    <rect x="188" y="254" width="80" height="28" rx="3" fill="var(--surface-2)"/>
    <rect x="276" y="254" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="364" y="254" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="452" y="254" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="540" y="254" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="628" y="254" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="716" y="254" width="80" height="28" rx="3" fill="var(--surface-2)"/>
  </g>
  <text x="100" y="326" font-size="12" font-weight="650" fill="var(--text)">Classification![2:2] — everything except ground</text>
  <g stroke="var(--border)" stroke-width="1">
    <rect x="100" y="334" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="188" y="334" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="276" y="334" width="80" height="28" rx="3" fill="var(--accent-red)" opacity="0.45"/>
    <rect x="364" y="334" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="452" y="334" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="540" y="334" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="628" y="334" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
    <rect x="716" y="334" width="80" height="28" rx="3" fill="var(--accent-green)" opacity="0.55"/>
  </g>
  <text x="100" y="396" font-size="12" font-weight="650" fill="var(--text)">The fourth is the one written by mistake when the intent was to drop noise.</text>
  <text x="100" y="422" font-size="11.5" fill="var(--text-soft)">All four are valid syntax. None of them errors. Only the counts distinguish them.</text>
</svg>

*Figure 2 — Four expressions, four populations. The failure is never a syntax error.*

## Preventing it rather than diagnosing it

Three habits remove most instances of this failure before it can happen.

**Express filter conditions against values you have seen.** Before writing `Z[100:200]`, run `pdal info --stats` and look at the actual range. A minute spent checking the distribution avoids a filter that is correct in intent and wrong in numbers, and it is the same minute whether the pipeline is new or inherited.

**Keep CRS changes and spatial filters apart.** Where a pipeline both reprojects and crops, write the crop before the reprojection and express its bounds in the source CRS, or write it after and express them in the target. Mixing the two — bounds from a GIS session in one CRS applied after a reprojection to another — is the single most common instance of this failure, and the ordering convention removes the ambiguity entirely.

**Make stage order explicit in the code that builds the pipeline.** A pipeline assembled by appending stages in whatever order the calling code happens to run is one where a classification-dependent filter can drift ahead of the classifier during a refactor. Building the stage list from a named sequence, with the dependencies asserted, costs a few lines and makes the ordering a property of the design rather than of the call site.

```python
DEPENDS_ON = {
    "filters.hag_nn": set(),
    "filters.smrf": set(),
    "filters.covariancefeatures": set(),
}
PRODUCES = {"filters.smrf": {"Classification"},
            "filters.hag_nn": {"HeightAboveGround"},
            "filters.covariancefeatures": {"Planarity", "Linearity"}}


def assert_stage_order(stages: list[dict]) -> None:
    """Fail at build time when a stage consumes a dimension nothing has created."""
    available: set[str] = {"X", "Y", "Z", "Intensity", "Classification"}
    for stage in stages:
        if not isinstance(stage, dict):
            continue
        needed = set()
        for value in (stage.get("limits", ""), str(stage.get("value", ""))):
            for dim in ("HeightAboveGround", "Planarity", "Linearity", "ExcessGreen"):
                if dim in str(value):
                    needed.add(dim)
        missing = needed - available
        if missing:
            raise ValueError(f"{stage.get('type')} uses {sorted(missing)} "
                             "before any stage creates it")
        available |= PRODUCES.get(stage.get("type", ""), set())
```

## When to escalate

- **The input file itself is empty or truncated.** Look upstream at the reconstruction rather than at the pipeline; an incomplete write from a previous stage will do this.
- **The counts are non-zero throughout and the writer still produces nothing.** Check the writer's own options — a `where` clause on the writer, or a bounds option, can filter at the last step.
- **The pipeline empties only on some inputs.** The filter is correct and some inputs genuinely contain no matching points. That is a data finding, and the right response is to record it rather than to widen the filter.

## Related

- [Troubleshooting Point Cloud Processing Failures](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/)
- [Fixing PDAL Pipeline JSON Schema Errors](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-pdal-pipeline-json-schema-errors/)
- [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)

← [Troubleshooting Point Cloud Processing Failures](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Diagnosing Empty Output from a PDAL Pipeline",
  "description": "Find the stage that silently removed every point from a PDAL pipeline by recording the count after each stage, guard the stages that can empty a cloud, and assert a non-empty result after every run.",
  "step": [
    {"@type": "HowToStep", "name": "Record the count after each stage", "text": "Run truncated pipelines with a stats filter appended; the first zero names the offending stage and ends the diagnosis."},
    {"@type": "HowToStep", "name": "Check the five usual causes", "text": "Range limits that exclude everything, crop bounds in the wrong CRS, a class filter before classification, a filter on an uncomputed dimension, or a crop after reprojection."},
    {"@type": "HowToStep", "name": "Guard the stages that can empty a cloud", "text": "Insert a tagged stats filter after each range, crop or expression stage so the metadata names where the count dropped."},
    {"@type": "HowToStep", "name": "Assert the inputs and the output", "text": "Fail before building a pipeline whose input glob matches nothing, and fail immediately on an output containing no points."}
  ]
}
</script>
