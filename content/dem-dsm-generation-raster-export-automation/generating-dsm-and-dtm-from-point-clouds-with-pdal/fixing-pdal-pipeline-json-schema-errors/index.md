---
title: "Fixing PDAL Pipeline JSON Schema Errors"
description: "Resolve PDAL 'Unable to parse pipeline', unknown stage, and invalid-option errors: correct the array-vs-object pipeline form, fix stage type names and option value types, and validate in Python before executing."
slug: fixing-pdal-pipeline-json-schema-errors
type: article
breadcrumb: "Fixing PDAL Pipeline JSON Errors"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Fixing PDAL Pipeline JSON Schema Errors

PDAL aborts before it processes a single point: `PDAL: Unable to parse pipeline`, `Couldn't create reader stage of type 'readers.laz'`, or `Invalid option 'window_size' for stage 'filters.smrf'`. Nothing was rasterized, and the traceback points at pipeline construction rather than execution. These are schema errors — the JSON you handed PDAL is well-formed text but does not describe a valid pipeline. This page maps each error class to its cause and gives one routine that validates a pipeline in Python before you ever call `.execute()`.

## Why PDAL rejects a pipeline before running it

A PDAL pipeline has a strict shape that is easy to violate in three ways, and the parser reports each differently. The first is the **container form**: PDAL accepts either a bare JSON array of stages, or an object with a single `"pipeline"` key whose value is that array. Wrapping the array in an object with any *other* top-level key, or nesting the `"pipeline"` key twice, yields `Unable to parse pipeline` because the parser cannot find the stage list where the schema says it lives. The second is **stage identity**: every stage names its type as `"type": "readers.las"`, `"filters.smrf"`, `"writers.gdal"`, and PDAL looks that string up in a registry of compiled plugins. A typo, a wrong family (`readers.laz` does not exist — LAZ is read by `readers.las`), or a driver whose plugin was not built produces `Couldn't create ... stage of type ...`. The third is **option typing**: each stage declares its options with expected value types, and passing a string where a number belongs (`"resolution": "0.25"`), an unknown option name (`window_size` instead of `window`), or the wrong JSON scalar triggers an invalid-option or conversion error.

Because these fail at construction, the fix is always to validate the pipeline object in isolation before running the expensive point processing — exactly the discipline the parent [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/) workflow relies on so a schema typo never wastes a long run.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="pipe-t pipe-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pipe-t">The shape a PDAL pipeline document must have</title>
  <desc id="pipe-d">The anatomy of a PDAL pipeline JSON. The document is an object with a single pipeline key whose value is an array of stages. A stage is either a bare string, interpreted as a filename whose extension selects the reader or writer, or an object with a type key naming the stage explicitly plus its options. Ordering is significant: the array is the execution order, readers first and writers last. Three common rejections are annotated: an array at the top level instead of an object, an unknown option key, and a type name that does not exist, each with the message PDAL emits.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="50" y="46" width="380" height="300" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="240" y="78" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">valid shape</text>
  <text x="240" y="110" text-anchor="middle" font-size="12" fill="var(--text)">{ "pipeline": [ … ] }</text>
  <text x="240" y="140" text-anchor="middle" font-size="11.5" fill="var(--text)">an object at the top, never an array</text>
  <text x="240" y="180" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">each element is a stage:</text>
  <text x="240" y="206" text-anchor="middle" font-size="11.5" fill="var(--text)">"input.laz" — extension picks the reader</text>
  <text x="240" y="228" text-anchor="middle" font-size="11.5" fill="var(--text)">{"type": "filters.smrf", "window": 18}</text>
  <text x="240" y="250" text-anchor="middle" font-size="11.5" fill="var(--text)">"dtm.tif" — extension picks the writer</text>
  <text x="240" y="288" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">array order is execution order</text>
  <text x="240" y="312" text-anchor="middle" font-size="11.5" fill="var(--text)">readers first, writers last, filters between</text>
  <rect x="470" y="46" width="340" height="90" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="640" y="74" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">top-level array</text>
  <text x="640" y="98" text-anchor="middle" font-size="11.5" fill="var(--text)">"expected object, got array"</text>
  <text x="640" y="120" text-anchor="middle" font-size="11.5" fill="var(--text)">the outer braces are not optional</text>
  <rect x="470" y="152" width="340" height="90" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="640" y="180" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">unknown option key</text>
  <text x="640" y="204" text-anchor="middle" font-size="11.5" fill="var(--text)">"Option 'windowsize' not recognized"</text>
  <text x="640" y="226" text-anchor="middle" font-size="11.5" fill="var(--text)">option names are per-stage, not global</text>
  <rect x="470" y="258" width="340" height="90" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="640" y="286" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">unknown stage type</text>
  <text x="640" y="310" text-anchor="middle" font-size="11.5" fill="var(--text)">"Couldn't create stage 'filters.smrf2'"</text>
  <text x="640" y="332" text-anchor="middle" font-size="11.5" fill="var(--text)">check the plugin is present, not just the spelling</text>
  <text x="430" y="380" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">All three are raised before a single point is read, which is why they are cheap to catch and worth validating in CI.</text>
</svg>

*Figure 1 — PDAL validates the document against the stages it can actually construct, so the error messages name three different layers: JSON shape, stage existence, and option names.*

## Minimal reproducible solution

The routine below builds the pipeline as a native Python dict (so JSON syntax is never hand-typed), serialises it with `json.dumps`, constructs `pdal.Pipeline`, and calls `.validate()`. In recent PDAL the constructor already parses and checks the schema, so a bad stage name or malformed container raises immediately with a precise message; wrapping it lets you surface that message and pinpoint the offending stage instead of reading a bare traceback.

```python
import json
import pdal


def validate_pipeline(spec: dict) -> pdal.Pipeline:
    """Construct and validate a PDAL pipeline dict, raising a clear error.

    Catches the three schema faults: wrong container form, unknown stage
    type, and mistyped/unknown option values -- all before execute().
    """
    # 1. Container form: must be {"pipeline": [ ...stages... ]}.
    if "pipeline" not in spec or not isinstance(spec["pipeline"], list):
        raise ValueError("pipeline must be an object with a 'pipeline' array")

    # 2. Every stage must name a type string.
    for i, stage in enumerate(spec["pipeline"]):
        if isinstance(stage, dict) and "type" not in stage and "filename" not in stage:
            raise ValueError(f"stage {i} has neither a 'type' nor an inferable filename")

    text = json.dumps(spec)                 # never hand-type JSON
    pipeline = pdal.Pipeline(text)          # raises on unknown stage / bad option
    pipeline.validate()                     # schema check without processing points
    return pipeline


good = {
    "pipeline": [
        {"type": "readers.las", "filename": "cloud.laz"},   # LAZ read by readers.las
        {"type": "filters.smrf", "window": 18.0},           # 'window', a float
        {"type": "writers.gdal", "filename": "dtm.tif",
         "resolution": 0.25, "output_type": "idw"},         # numbers, not strings
    ]
}
validate_pipeline(good)                     # returns a validated Pipeline
```

The two guard clauses catch the container and missing-type faults with a readable message; `pdal.Pipeline(text)` catches unknown stage names and bad options via PDAL's own registry. Note the three corrections baked into the good example: LAZ files use `readers.las` (not a non-existent `readers.laz`), the SMRF option is `window` (not `window_size`), and `resolution` is the number `0.25` (not the string `"0.25"`). Build every pipeline as a dict and these classes of error largely disappear, because Python's `json.dumps` guarantees valid syntax and correct scalar types.

<svg viewBox="0 0 860 340" role="img" aria-labelledby="ord2-t ord2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ord2-t">Stage order changes the result, not just the validity</title>
  <desc id="ord2-d">Two pipelines with the same three stages in different orders. In the first, an outlier filter runs before the ground classifier, so isolated noise points are removed and the classifier sees clean data, producing a correct ground surface. In the second, the ground classifier runs first, so a low noise point beneath the true ground is classified as ground and pulls the surface down; removing it afterwards does not undo the classification. Both pipelines validate and run without error, which is why order faults are found by inspecting output rather than by reading logs.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="340" fill="var(--surface)"/>
  <defs>
    <marker id="o2-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <text x="430" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">outlier removal before ground classification</text>
  <g>
    <rect x="60" y="58" width="200" height="50" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="160" y="88" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">filters.outlier</text>
    <rect x="330" y="58" width="200" height="50" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="430" y="88" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">filters.smrf</text>
    <rect x="600" y="58" width="200" height="50" rx="8" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.6"/>
    <text x="700" y="88" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">writers.gdal</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#o2-a)">
    <line x1="264" y1="83" x2="326" y2="83"/>
    <line x1="534" y1="83" x2="596" y2="83"/>
  </g>
  <text x="430" y="132" text-anchor="middle" font-size="11.5" fill="var(--text)">the classifier never sees the noise point — ground surface is correct</text>
  <text x="430" y="188" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">ground classification before outlier removal</text>
  <g>
    <rect x="60" y="204" width="200" height="50" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="160" y="234" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">filters.smrf</text>
    <rect x="330" y="204" width="200" height="50" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="430" y="234" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">filters.outlier</text>
    <rect x="600" y="204" width="200" height="50" rx="8" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
    <text x="700" y="234" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">writers.gdal</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#o2-a)">
    <line x1="264" y1="229" x2="326" y2="229"/>
    <line x1="534" y1="229" x2="596" y2="229"/>
  </g>
  <text x="430" y="278" text-anchor="middle" font-size="11.5" fill="var(--text)">a low noise point is classified as ground and drags the surface down; deleting it afterwards changes nothing</text>
  <text x="430" y="316" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Both pipelines validate, both exit zero. The only difference is in the raster.</text>
</svg>

*Figure 2 — Schema validity says the pipeline can run, not that it computes what you meant. Order is the part of a PDAL pipeline that no validator will ever check for you.*

## Edge-case matrix

| Input variant | Error PDAL raises | Expected fix |
|---------------|-------------------|--------------|
| Array wrapped as `{"stages": [...]}` | `Unable to parse pipeline` | Rename the key to `"pipeline"` |
| Bare array `[{...}, {...}]` | none — this form is valid | Accept it, or wrap in `{"pipeline": [...]}` for tooling |
| `"type": "readers.laz"` | `Couldn't create reader stage of type 'readers.laz'` | Use `readers.las`; it reads LAZ transparently |
| `"resolution": "0.25"` (string) | option conversion / invalid-option error | Pass the JSON number `0.25` |
| `"window_size": 18` on `filters.smrf` | `Invalid option 'window_size'` | Correct to `window` |
| Trailing comma in hand-typed JSON | `Unable to parse pipeline` (JSON syntax) | Build the dict in Python; never hand-type |
| Driver plugin not built (e.g. `writers.ept`) | `Couldn't create ... stage of type ...` | Install the plugin build or use an available writer |

The `readers.laz` mistake is the most common because the file extension implies a stage that does not exist — PDAL keeps LAS and LAZ under one `readers.las` reader and detects compression from the file itself. The trailing-comma case is why the routine builds a dict rather than storing a `.json` string in the repository.

<svg viewBox="0 0 860 340" role="img" aria-labelledby="ci2-t ci2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ci2-t">Validating pipelines before they reach a cluster</title>
  <desc id="ci2-d">A two-lane comparison. Without validation, a pipeline is submitted directly to a batch queue, waits behind other jobs, loads a multi-gigabyte cloud, and only then fails on a mistyped option — an hour of wall clock for a one-character error. With validation, a dry-run parses and constructs every stage locally in well under a second, rejecting the same typo before submission; only pipelines that construct successfully are queued. A note observes that PDAL exposes this as a validate-only mode precisely because the two costs differ by four orders of magnitude.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="340" fill="var(--surface)"/>
  <defs>
    <marker id="ci-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <text x="430" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">no pre-flight validation</text>
  <g>
    <rect x="50" y="58" width="170" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="135" y="86" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">submit to queue</text>
    <rect x="270" y="58" width="170" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="355" y="86" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">wait 40 min</text>
    <rect x="490" y="58" width="170" height="46" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="575" y="86" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">load 40 GB cloud</text>
    <rect x="690" y="58" width="120" height="46" rx="8" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
    <text x="750" y="86" text-anchor="middle" font-size="12" font-weight="650" fill="var(--accent-red)">typo → fail</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#ci-a)">
    <line x1="224" y1="81" x2="266" y2="81"/>
    <line x1="444" y1="81" x2="486" y2="81"/>
    <line x1="664" y1="81" x2="686" y2="81"/>
  </g>
  <text x="430" y="132" text-anchor="middle" font-size="11.5" fill="var(--text)">roughly one hour of wall clock spent to discover a one-character error</text>
  <text x="430" y="186" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">with a local dry run</text>
  <g>
    <rect x="130" y="202" width="230" height="46" rx="8" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
    <text x="245" y="230" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">construct every stage locally</text>
    <rect x="420" y="202" width="150" height="46" rx="8" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
    <text x="495" y="230" text-anchor="middle" font-size="12" font-weight="650" fill="var(--accent-red)">typo → fail</text>
    <rect x="630" y="202" width="180" height="46" rx="8" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.6"/>
    <text x="720" y="230" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">only valid jobs queued</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#ci-a)">
    <line x1="364" y1="225" x2="416" y2="225"/>
    <line x1="574" y1="225" x2="626" y2="225"/>
  </g>
  <text x="430" y="276" text-anchor="middle" font-size="11.5" fill="var(--text)">under a second, no points read — stage construction is what validates the option names</text>
  <text x="430" y="316" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The two costs differ by four orders of magnitude, which is why this belongs in CI rather than in a habit.</text>
</svg>

*Figure 3 — Every schema error in this page is detectable without reading a single point. Constructing the pipeline is the validation, and it is fast enough to run on every commit.*

## Verification snippet

After validation passes, confirm PDAL resolved the exact stages you intended by inspecting the pipeline it parsed — a stage silently defaulting to the wrong driver is caught here, before execution.

```python
import json
import pdal

pipeline = validate_pipeline(good)
# pipeline.pipeline is the normalised JSON PDAL actually parsed.
parsed = json.loads(pipeline.pipeline)
types = [s.get("type") for s in parsed["pipeline"] if isinstance(s, dict)]
assert "readers.las" in types, "reader stage did not resolve to readers.las"
assert "writers.gdal" in types, "writer stage missing after parse"
print("validated stages:", types)
```

If `.validate()` raised, the message already names the offending stage and option; if it passed but `types` lists a stage you did not intend, an option name collided with a stage default — re-read the stage's option list and correct the key.

It is worth keeping pipelines in version control as files rather than building them as strings inside Python. A checked-in pipeline can be validated in CI, diffed when a result changes, and re-run months later exactly as it ran the first time. A pipeline assembled from f-strings at call time has none of those properties, and the schema errors it produces are correspondingly harder to reproduce because the document that failed no longer exists anywhere.

## When to escalate

Schema validation gets the pipeline to *run*; it does not guarantee the *result* is correct. Return to [generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/) when:

- **The pipeline validates and executes but produces zero points or an empty raster**, which is a filter-logic problem (a too-strict `filters.range`), not a schema one — the parent guide's troubleshooting covers it.
- **A stage you need reports as an unknown type even though the name is correct**, meaning the plugin was not compiled into your PDAL build; reinstall PDAL from conda-forge so the driver is present.
- **The error surfaces only inside `filters.hag_delaunay` or the SMRF options during de-vegetation**, in which case the tuning context is in [removing vegetation from DTM ground surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/).

One habit removes most of these errors before they happen: start from a working pipeline for the same shape of job and change one stage at a time, validating after each change.

## Related

- [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)
- [Removing Vegetation from DTM Ground Surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/)
- [Fixing Holes and Voids in Drone-Derived DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/)

← [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing PDAL Pipeline JSON Schema Errors",
  "description": "Resolve PDAL pipeline parse errors, unknown stage types, and invalid-option errors by correcting the container form and stage/option schema and validating the pipeline in Python before executing.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Correct the pipeline container form",
      "text": "Ensure the pipeline is either a bare JSON array of stages or an object whose single 'pipeline' key holds that array; any other top-level key causes an Unable to parse pipeline error."
    },
    {
      "@type": "HowToStep",
      "name": "Fix stage type names and option types",
      "text": "Use registered stage names such as readers.las for LAZ, correct option keys like window instead of window_size, and pass numbers as JSON numbers rather than strings."
    },
    {
      "@type": "HowToStep",
      "name": "Validate in Python before executing",
      "text": "Build the pipeline as a dict, serialise with json.dumps, construct pdal.Pipeline, and call validate() to catch schema faults before execute() processes any points."
    }
  ]
}
</script>
