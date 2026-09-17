---
title: "Reporting Accuracy in a Machine-Readable Manifest"
description: "An accuracy figure in a PDF is a claim nobody can query. A JSON manifest carrying the residuals, the method and the inputs turns a season of surveys into a dataset."
slug: reporting-accuracy-in-a-machine-readable-manifest
type: howto
breadcrumb: "Accuracy Manifest"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Reporting Accuracy in a Machine-Readable Manifest

A survey's accuracy is computed, written into a report, and effectively lost. Six months later, the questions that matter — has accuracy drifted, which camera produces the best results, did that firmware update change anything — require somebody to open forty PDFs and retype numbers.

The remedy is to emit the accuracy as structured data alongside the human-readable report, from the same computation. This page covers what that manifest should contain, how to keep it stable across a programme, and what becomes possible once it exists. It completes [checkpoint-based accuracy validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/).

## What belongs in the manifest

Four groups of fields, and the temptation is to include only the first.

**The statistics** — horizontal and vertical RMSE, bias, scatter, maximum, checkpoint count, confidence level. These are what the report quotes.

**The residuals themselves**, per checkpoint. They allow every statistic to be recomputed, which turns a disagreement into a traceable difference of method rather than an impasse.

**The method** — how the split was made, the seed, the confidence multiplier, whether blunders were excluded and which. Without it, two manifests are not comparable.

**The inputs** — the reconstruction's parameters, the camera, the control set, the datum, the software versions. These are what makes a trend across a season interpretable rather than merely visible.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="man-t man-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="man-t">Four groups of fields in an accuracy manifest and what each enables</title>
  <desc id="man-d">Four stacked groups. The statistics group enables the report to quote a figure. The per-checkpoint residuals group enables every statistic to be recomputed and a disagreement to be traced. The method group, covering the split, the seed, the confidence multiplier and any exclusions, enables two manifests to be compared at all. The inputs group, covering camera, parameters, control set, datum and software versions, enables a trend across a season to be attributed to a cause. A note states that most reports carry only the first group.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <rect x="80" y="60" width="700" height="72" rx="9" fill="var(--accent-green)" opacity="0.22" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="120" y="90" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">statistics</text>
  <text x="120" y="114" text-anchor="start" font-size="11.5" fill="var(--text)">RMSE, bias, scatter, count, confidence — what the report quotes</text>
  <rect x="80" y="146" width="700" height="72" rx="9" fill="var(--primary)" opacity="0.22" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="120" y="176" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">residuals, per checkpoint</text>
  <text x="120" y="200" text-anchor="start" font-size="11.5" fill="var(--text)">every statistic recomputable — a disagreement becomes traceable</text>
  <rect x="80" y="232" width="700" height="72" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="120" y="262" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">method</text>
  <text x="120" y="286" text-anchor="start" font-size="11.5" fill="var(--text)">split, seed, multiplier, exclusions — without it, manifests are not comparable</text>
  <rect x="80" y="318" width="700" height="72" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="120" y="348" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">inputs</text>
  <text x="120" y="372" text-anchor="start" font-size="11.5" fill="var(--text)">camera, parameters, control, datum, versions — what makes a trend attributable</text>
</svg>

*Figure 1 — Four groups. Most reports carry the top one.*

## Minimal reproducible solution

```python
from datetime import date, datetime, timezone
import json
from pathlib import Path


MANIFEST_VERSION = "1.2"


def accuracy_manifest(*, survey_id: str, flight_date: date, statistics: dict,
                      residuals: list[dict], method: dict, inputs: dict) -> dict:
    """The structured record that accompanies every accuracy statement.

    A version field on the manifest itself is what lets the schema evolve
    without breaking a programme's history: a reader can handle both the
    old shape and the new one, which a schemaless document cannot support.
    """
    return {
        "manifest_version": MANIFEST_VERSION,
        "survey_id": survey_id,
        "flight_date": flight_date.isoformat(),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "statistics": statistics,
        "residuals": residuals,
        "method": method,
        "inputs": inputs,
    }


def write_manifest(manifest: dict, path: str) -> str:
    """Write it next to the deliverables, sorted so diffs are readable."""
    out = Path(path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(manifest, indent=2, sort_keys=True, default=str))
    return str(out)
```

Sorting the keys is a small choice with a real benefit: two manifests from consecutive months diff cleanly, so a change in method or inputs is visible at a glance rather than buried in reordered fields.

## Keeping it comparable across a programme

A manifest is only useful if this month's can be compared with last month's, which requires the fields to mean the same thing. Two mechanisms hold that.

```python
REQUIRED_FIELDS = {
    "statistics": ["horizontal", "vertical", "checkpoints", "confidence"],
    "method": ["split", "seed", "confidence_multiplier", "excluded"],
    "inputs": ["camera_serial", "control_set_id", "vertical_datum",
               "software_versions", "intrinsics_policy"],
}


def validate_manifest(manifest: dict) -> dict:
    """Refuse a manifest that cannot be compared with the rest of the series."""
    problems = []
    if manifest.get("manifest_version") != MANIFEST_VERSION:
        problems.append(f"version {manifest.get('manifest_version')} — "
                        f"expected {MANIFEST_VERSION}")
    for group, fields in REQUIRED_FIELDS.items():
        present = manifest.get(group, {})
        missing = [f for f in fields if f not in present]
        if missing:
            problems.append(f"{group} is missing {missing}")
    if not manifest.get("residuals"):
        problems.append("no per-checkpoint residuals — statistics cannot be recomputed")
    return {"valid": not problems, "problems": problems}


def comparable(a: dict, b: dict) -> dict:
    """Are two manifests methodologically comparable?"""
    differences = []
    for field in ("confidence_multiplier", "split"):
        if a["method"].get(field) != b["method"].get(field):
            differences.append(f"method.{field}: {a['method'].get(field)} vs "
                               f"{b['method'].get(field)}")
    for field in ("vertical_datum", "intrinsics_policy"):
        if a["inputs"].get(field) != b["inputs"].get(field):
            differences.append(f"inputs.{field}: {a['inputs'].get(field)} vs "
                               f"{b['inputs'].get(field)}")
    return {"comparable": not differences, "differences": differences}
```

The `comparable` check is what turns a trend from an observation into evidence. Two accuracy figures that differ because the method changed are not a trend, and a series that silently mixes them will be interpreted as one.

## What becomes possible once it exists

A season of manifests is a dataset, and three questions become one-line queries.

**Which camera performs best?** Group by camera serial and compare distributions. The answer is occasionally surprising and always more convincing than an impression.

**Did that change matter?** Split the series at the date of a firmware update, a new geoid model or a processing change and compare the two halves.

**Is anything drifting?** Fit a trend to horizontal RMSE and to vertical bias separately; the second is the one worth alerting on, because a drifting bias is a datum problem developing.

```python
import pandas as pd


def manifests_to_frame(manifests: list[dict]) -> pd.DataFrame:
    """Flatten a programme's manifests into one queryable table."""
    rows = []
    for m in manifests:
        rows.append({
            "survey_id": m["survey_id"],
            "flight_date": pd.to_datetime(m["flight_date"]),
            "checkpoints": m["statistics"]["checkpoints"],
            "h_rmse": m["statistics"]["horizontal"]["rmse_m"],
            "v_rmse": m["statistics"]["vertical"]["rmse_m"],
            "v_bias": m["statistics"]["vertical"].get("bias_m"),
            "camera": m["inputs"]["camera_serial"],
            "datum": m["inputs"]["vertical_datum"],
            "intrinsics": m["inputs"]["intrinsics_policy"],
            "software": m["inputs"]["software_versions"].get("reconstruction"),
        })
    return pd.DataFrame(rows).sort_values("flight_date")
```

<svg viewBox="0 0 880 310" role="img" aria-labelledby="manrep-t manrep-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="manrep-t">A report and a manifest, and why both are produced</title>
  <desc id="manrep-d">Two columns. The report column notes that it is written for a person, that it states one figure in a sentence a client can act on, that it carries context and caveats in prose, and that it cannot be queried across a season. The manifest column notes that it is written for a program, that it carries every residual and every input so any figure can be recomputed, that it makes a season of surveys a dataset, and that it is unreadable as a client deliverable. A closing note states that both come from the same computation, which is what stops them disagreeing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">the report</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">written for a person</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">one figure, in an actionable sentence</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">context and caveats in prose</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">cannot be queried across a season</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">the manifest</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">written for a program</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">every residual and every input</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">a season of surveys becomes a dataset</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">unreadable as a client deliverable</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Both are generated from the same computation, which is what stops them disagreeing.</text>
</svg>

*Figure 3 — Two audiences, one source.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Statistics only, no residuals | Nothing recomputable | Include per-checkpoint rows |
| No method recorded | Manifests not comparable | Record split, seed and multiplier |
| Schema changed mid-season | Series breaks | Version the manifest |
| Blunders excluded silently | Statistics not reproducible | Record which and why |
| Manifest in a PDF | Not machine-readable | JSON alongside the report |
| Keys unordered | Diffs unreadable | Sort on write |
| Coordinates in the residuals | Possible confidentiality issue | Offsets only, where required |
| Manifest not stored with the data | Drifts from the deliverable | Write it next to the products |

The confidentiality row comes up on defence and utility sites, where publishing checkpoint coordinates is not acceptable. Residual *components* without absolute positions preserve every statistic on this page while revealing nothing about where the points are.

## Verification snippet

```python
import numpy as np


def recompute_from_manifest(manifest: dict, *, tol: float = 1e-6) -> dict:
    """Recompute the quoted statistics from the stored residuals.

    A manifest whose statistics cannot be derived from its own residuals is
    internally inconsistent, which usually means one of the two was edited by
    hand after generation.
    """
    r = np.array([[x["d_east"], x["d_north"], x["d_height"]]
                  for x in manifest["residuals"]], dtype=float)
    h = float(np.sqrt(np.mean(np.linalg.norm(r[:, :2], axis=1) ** 2)))
    v = float(np.sqrt(np.mean(r[:, 2] ** 2)))

    quoted_h = manifest["statistics"]["horizontal"]["rmse_m"]
    quoted_v = manifest["statistics"]["vertical"]["rmse_m"]

    problems = []
    if abs(h - quoted_h) > tol:
        problems.append(f"horizontal RMSE recomputes to {h:.6f}, quoted {quoted_h:.6f}")
    if abs(v - quoted_v) > tol:
        problems.append(f"vertical RMSE recomputes to {v:.6f}, quoted {quoted_v:.6f}")
    if len(r) != manifest["statistics"]["checkpoints"]:
        problems.append("checkpoint count disagrees with the residual rows")

    return {"consistent": not problems, "problems": problems}
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ser2-t ser2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ser2-t">A season of manifests, with a change correlated against the series</title>
  <desc id="ser2-d">A series of twelve monthly horizontal accuracy figures. The first seven sit between two point eight and three point four centimetres. A marked vertical line at survey eight indicates a firmware update recorded in the manifests' inputs. The following five surveys sit between four point one and four point six centimetres. A note states that the correlation is visible only because the manifests recorded which software version produced each survey, and that the report text alone would not have supported it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="60" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="10.5" fill="var(--muted)" text-anchor="middle">
    <text x="130" y="312">1</text><text x="250" y="312">4</text>
    <text x="430" y="312">8</text><text x="610" y="312">11</text><text x="760" y="312">12</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">monthly surveys</text>
  <polyline points="130,220 190,212 250,226 310,216 370,222 430,218 490,150 550,142 610,156 670,146 730,152 790,148" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <g fill="var(--primary)">
    <circle cx="130" cy="220" r="5"/><circle cx="250" cy="226" r="5"/><circle cx="430" cy="218" r="5"/>
    <circle cx="490" cy="150" r="5"/><circle cx="670" cy="146" r="5"/><circle cx="790" cy="148" r="5"/>
  </g>
  <line x1="460" y1="60" x2="460" y2="290" stroke="var(--accent-red)" stroke-width="2.4" stroke-dasharray="6 4"/>
  <text x="470" y="80" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">firmware update, recorded in inputs</text>
  <text x="250" y="200" text-anchor="middle" font-size="11" font-weight="650" fill="var(--text)">2.8 – 3.4 cm</text>
  <text x="640" y="128" text-anchor="middle" font-size="11" font-weight="650" fill="var(--text)">4.1 – 4.6 cm</text>
  <text x="430" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Visible only because the manifests recorded which version produced each survey.</text>
</svg>

*Figure 2 — What a season of manifests makes answerable that a season of reports does not.*

## Where the manifest should live

A manifest that sits in a different place from the data it describes will eventually describe different data. Three placement rules keep the two together.

Write it **next to the deliverables**, in the same directory as the orthomosaic and the DEM, not in a separate reports folder. When somebody copies the products to a client's storage, the accuracy record travels with them rather than being left behind — and a deliverable that arrives without its manifest is then visibly incomplete, which is exactly the signal you want.

Name it **deterministically**, `accuracy.json` or `<survey_id>.accuracy.json`, never with a timestamp in the filename. A timestamped name produces four near-identical files after four reruns and no way to tell which one the report quoted. If earlier runs matter, keep them in a `history/` subdirectory with the generation timestamp *inside* the file, where the `generated_at` field already records it.

Treat it as **generated, never edited**. The moment a manifest is opened in an editor to adjust a number, the verification on this page stops meaning anything, because the residuals and the statistics can be brought into agreement by hand. If a figure is wrong, the fix belongs in the computation that produced it, and the manifest is regenerated. A read-only file permission on write is a cheap way to make that habit stick.

## When to escalate

- **The manifest and the report disagree.** One was edited by hand. Regenerate both from the same computation and remove the manual step.
- **The schema needs to change.** Bump the version and keep a reader for the old shape. A programme's history is worth more than a tidy schema.
- **Checkpoint coordinates cannot be published.** Store residual components only; every statistic survives and nothing locational is revealed.

## Related

- [Checkpoint-Based Accuracy Validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/)
- [Computing RMSE and Accuracy Statistics from Checkpoints](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/computing-rmse-and-accuracy-statistics-from-checkpoints/)
- [Writing a Manifest-Driven Batch Runner for ODM](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/writing-a-manifest-driven-batch-runner-for-odm/)

← [Checkpoint-Based Accuracy Validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Reporting Accuracy in a Machine-Readable Manifest",
  "description": "Emit a survey's accuracy as structured data alongside the report: statistics, per-checkpoint residuals, the method and the inputs, versioned so a programme's history stays comparable and queryable.",
  "step": [
    {"@type": "HowToStep", "name": "Include the residuals, not only the statistics", "text": "Per-checkpoint rows let every figure be recomputed, which turns a disagreement into a traceable difference of method rather than an impasse."},
    {"@type": "HowToStep", "name": "Record the method", "text": "The split, the seed, the confidence multiplier and any exclusions are what make two manifests comparable at all."},
    {"@type": "HowToStep", "name": "Record the inputs", "text": "Camera, control set, datum, intrinsics policy and software versions are what make a trend across a season attributable to a cause."},
    {"@type": "HowToStep", "name": "Version the manifest and sort its keys", "text": "A version lets the schema evolve without breaking the history, and sorted keys make two months diff cleanly."},
    {"@type": "HowToStep", "name": "Verify it against itself", "text": "A manifest whose quoted statistics cannot be recomputed from its own residuals has been edited by hand after generation."}
  ]
}
</script>
