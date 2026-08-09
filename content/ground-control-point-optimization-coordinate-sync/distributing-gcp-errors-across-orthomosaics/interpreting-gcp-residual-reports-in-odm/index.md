---
title: "Interpreting GCP Residual Reports in ODM"
description: "Read OpenDroneMap's odm_georeferencing GCP residual output to tell a bad GCP from a bad flight — X/Y/Z residuals, RMSE, which marker to drop, and a Python parser that flags outliers over threshold."
slug: interpreting-gcp-residual-reports-in-odm
type: article
breadcrumb: "Interpreting GCP Residual Reports"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Interpreting GCP Residual Reports in ODM

Your OpenDroneMap run finished, the project RMSE printed by `odm_georeferencing` reads 0.14 m, and you are about to sign off — but one marker in the report shows a Z residual of 0.62 m while every other value sits under 5 cm. Is that one bad ground control point, or is the whole flight tilted? The residual report holds the answer, but only if you read it as per-marker signed X/Y/Z components rather than a single averaged number. This page shows exactly what ODM's georeferencing output contains, how to parse it in Python, and how the *shape* of the residuals tells you whether to drop a marker, re-shoot the observation, or escalate to a datum problem that no single GCP edit will fix.

## Why ODM residual reports are misread

After bundle adjustment and georeferencing, ODM writes a georeferencing summary under `odm_georeferencing/` (commonly `odm_georeferencing_gcp_utm_offset.txt` plus the per-marker statistics that also surface in the run log). For each control point it reports the residual — the vector from the surveyed coordinate to where the adjusted model actually placed the marker — as separate easting (X), northing (Y), and vertical (Z) components in metres, then aggregates them into a root-mean-square error. The trap is treating the aggregate RMSE as the quality metric. RMSE is a mean; it hides *distribution*. A project RMSE of 0.14 m can come from ten markers all at 0.14 m (a uniformly mediocre network) or from nine markers at 0.03 m and one at 0.60 m (a near-perfect network with one bad marker). Those two cases demand opposite actions — the first is a systematic problem, the second is a single outlier you delete — and the aggregate number cannot distinguish them.

The three signatures worth separating are: a **single-marker spike** (one X/Y/Z component far above the rest, usually a mis-clicked image observation or a fat-fingered surveyed coordinate); a **systematic bias** (every marker offset in the same direction, which is a CRS, zone, or axis problem, not a marker problem); and a **vertical-only bias** (X and Y clean, every Z off by a similar amount, which is an ellipsoidal-versus-orthometric height mismatch). Reading the per-marker components is how you tell them apart, and it is the first move in the broader [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/) workflow.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ir-flow-title ir-flow-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:800px;margin:0 auto;font-family:inherit">
  <title id="ir-flow-title">Classifying ODM GCP residuals into three actionable patterns</title>
  <desc id="ir-flow-desc">A top box parses the per-marker residuals into signed X, Y, and Z components and the RMSE. Three arrows fan down from it to three outcome boxes: a single-marker spike, meaning one component is far above the rest, which is fixed by dropping or re-shooting one marker; a systematic bias, meaning the error grows across the site or all markers shift the same way, which is a CRS or zone problem; and a vertical-only bias, meaning X and Y are clean while every Z is off by a similar amount, which is a geoid or datum mismatch.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="ir-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="250" y="30" width="360" height="72" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.6"/>
  <text x="430" y="60" text-anchor="middle" font-size="14.5" font-weight="650" fill="currentColor">Parse per-marker residuals</text>
  <text x="430" y="82" text-anchor="middle" font-size="11.5" fill="currentColor">signed X / Y / Z · project RMSE</text>
  <!-- fan-out arrows -->
  <line x1="360" y1="102" x2="180" y2="246" stroke="currentColor" stroke-width="1.6" marker-end="url(#ir-head)"/>
  <line x1="430" y1="102" x2="430" y2="246" stroke="currentColor" stroke-width="1.6" marker-end="url(#ir-head)"/>
  <line x1="500" y1="102" x2="680" y2="246" stroke="currentColor" stroke-width="1.6" marker-end="url(#ir-head)"/>
  <text x="250" y="176" text-anchor="middle" font-size="11" font-weight="700" fill="var(--muted)">one spike</text>
  <text x="452" y="176" text-anchor="middle" font-size="11" font-weight="700" fill="var(--muted)">all shifted</text>
  <text x="612" y="176" text-anchor="middle" font-size="11" font-weight="700" fill="var(--muted)">z-only</text>
  <!-- outcome boxes -->
  <rect x="40" y="248" width="240" height="96" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="160" y="280" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">Single-marker spike</text>
  <text x="160" y="302" text-anchor="middle" font-size="11" fill="currentColor">mis-tag / bad survey value</text>
  <text x="160" y="322" text-anchor="middle" font-size="11" fill="currentColor">→ drop or re-shoot 1 marker</text>
  <rect x="310" y="248" width="240" height="96" rx="10" fill="var(--surface)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="430" y="280" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">Systematic bias</text>
  <text x="430" y="302" text-anchor="middle" font-size="11" fill="currentColor">all markers offset alike</text>
  <text x="430" y="322" text-anchor="middle" font-size="11" fill="currentColor">→ CRS / zone problem</text>
  <rect x="580" y="248" width="240" height="96" rx="10" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="700" y="280" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">Vertical-only bias</text>
  <text x="700" y="302" text-anchor="middle" font-size="11" fill="currentColor">XY clean · every Z off</text>
  <text x="700" y="322" text-anchor="middle" font-size="11" fill="currentColor">→ geoid / datum fix</text>
</svg>

## Minimal reproducible solution

The routine below parses a residual table into per-marker records, computes each marker's horizontal and total error, and flags any marker whose total residual exceeds a multiple of the project RMSE. That flag is the single decision the report exists to support: which marker, if any, is the outlier. It is intentionally small so the classification logic is auditable at a glance. Adapt the `_parse_line` split to your exact report layout — the columns are marker name, then signed X, Y, Z residuals in metres.

```python
import math
from pathlib import Path

def _parse_line(line: str) -> tuple[str, float, float, float] | None:
    # Expected: "gcp_name  dx  dy  dz" (residuals in metres). Skip headers/blanks.
    cols = line.split()
    if len(cols) < 4:
        return None
    try:
        return cols[0], float(cols[1]), float(cols[2]), float(cols[3])
    except ValueError:
        return None                                   # header row, not data

def flag_outliers(report: Path, k: float = 3.0) -> list[dict]:
    """Return per-marker residual records, flagging any total error > k * RMSE."""
    records = []
    for line in Path(report).read_text().splitlines():
        parsed = _parse_line(line.strip())
        if parsed is None:
            continue
        name, dx, dy, dz = parsed
        horiz = math.hypot(dx, dy)                     # horizontal magnitude
        total = math.sqrt(dx * dx + dy * dy + dz * dz) # 3D residual magnitude
        records.append({"marker": name, "dx": dx, "dy": dy, "dz": dz,
                        "horiz": horiz, "total": total})

    if not records:
        raise ValueError("no residual rows parsed — check the report path/format")

    # Project RMSE from the 3D residuals, then flag markers over k * RMSE.
    rmse = math.sqrt(sum(r["total"] ** 2 for r in records) / len(records))
    for r in records:
        r["rmse_ratio"] = r["total"] / rmse if rmse else 0.0
        r["flag"] = "OUTLIER" if r["rmse_ratio"] > k else "OK"
    return records
```

The `k` multiplier is the knob: `k=3.0` flags a marker whose 3D residual is more than three times the project RMSE, which reliably catches a single mis-tagged point without tripping on ordinary spread. Lower it to `2.0` for a tight network where you want to scrutinise borderline markers. Critically, the routine flags but does not delete — deletion is a judgement call you make after checking whether the outlier is a bad *observation* (re-clickable) or a bad *surveyed coordinate* (must drop).

### Production wrapper: iterate to a clean network

Flagging once is not enough, because removing the worst marker changes the RMSE and can promote a previously-borderline marker into a new outlier. The wrapper below re-computes after each removal, stops when no marker exceeds the threshold, and refuses to strip the network below a minimum count so it cannot dissolve your control entirely.

```python
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

def iterate_removals(records: list[dict], k: float = 3.0,
                     min_markers: int = 5) -> list[dict]:
    """Iteratively drop the single worst outlier until the network is clean."""
    kept = list(records)
    while len(kept) > min_markers:
        rmse = math.sqrt(sum(r["total"] ** 2 for r in kept) / len(kept))
        worst = max(kept, key=lambda r: r["total"])
        if rmse == 0 or worst["total"] / rmse <= k:
            break                                      # no outlier left — done
        logging.info("Dropping %s (total %.3f m, %.1fx RMSE)",
                     worst["marker"], worst["total"], worst["total"] / rmse)
        kept.remove(worst)
    else:
        logging.warning("Hit min_markers=%d floor — stop dropping, re-survey instead",
                        min_markers)
    return kept
```

Hitting the `min_markers` floor is itself a signal: if you are still deleting markers when only five remain, the problem is not a handful of bad points, it is a bad flight or a systematic error, and you should stop and re-check the CRS before you delete your way to a meaningless "clean" RMSE.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="rep-t rep-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rep-t">Reading an ODM ground control report line by line</title>
  <desc id="rep-d">An annotated layout of the report ODM writes after a georeferenced run. A per-point section lists each control point with its residual in easting, northing and elevation, and the number of image observations that survived. A summary line gives the overall root-mean-square error. Three annotations explain what each part does and does not mean: the per-point residuals describe only the points that were used, the observation count reveals a point that was almost dropped, and the summary is an average that a single large residual can hide inside.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="40" y="50" width="450" height="270" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="265" y="80" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">geo_registration report (excerpt)</text>
  <g font-size="11.5" fill="var(--text)">
    <text x="70" y="112" text-anchor="start">point       dE      dN      dZ    obs</text>
    <text x="70" y="140" text-anchor="start">GCP01    0.012  -0.008   0.021    6</text>
    <text x="70" y="164" text-anchor="start">GCP02   -0.005   0.014  -0.017    5</text>
    <text x="70" y="188" text-anchor="start">GCP03    0.089  -0.061   0.140    2</text>
    <text x="70" y="212" text-anchor="start">GCP04    0.003   0.007   0.011    7</text>
    <text x="70" y="236" text-anchor="start">GCP05   -0.010  -0.004   0.019    6</text>
    <text x="70" y="276" text-anchor="start" font-weight="700">RMSE  0.041 m horizontal, 0.068 m vertical</text>
  </g>
  <rect x="520" y="60" width="300" height="80" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="670" y="88" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">GCP03 has only 2 observations</text>
  <text x="670" y="110" text-anchor="middle" font-size="11.5" fill="var(--text)">barely triangulated — its residual is</text>
  <text x="670" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">large because it is weakly constrained</text>
  <rect x="520" y="156" width="300" height="80" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="670" y="184" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">the RMSE hides GCP03</text>
  <text x="670" y="206" text-anchor="middle" font-size="11.5" fill="var(--text)">one point at 14 cm averaged with four</text>
  <text x="670" y="224" text-anchor="middle" font-size="11.5" fill="var(--text)">at 2 cm still reports under 7 cm</text>
  <rect x="520" y="252" width="300" height="68" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="670" y="280" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">these are control residuals</text>
  <text x="670" y="302" text-anchor="middle" font-size="11.5" fill="var(--text)">not an accuracy statement</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Read the observation column first: a low count explains a large residual and usually points at a tagging problem, not a survey one.</text>
</svg>

*Figure 2 — The report is three different statements printed together. Reading the summary alone discards the two columns that explain it.*

## Edge-case matrix

These are the residual patterns real ODM projects produce and what each one actually means.

| Residual pattern | Downstream symptom if unchecked | Expected handling |
| --- | --- | --- |
| One marker's total >> 3× RMSE, rest clean | that marker drags the adjustment, warps nearby tiles | flag, inspect the image observation, re-click or drop |
| All markers offset the same X/Y direction | whole model shifted, RMSE may still look small | systematic bias — stop, check CRS/zone, do not delete markers |
| X and Y under 5 cm, every Z ~0.3 m high | DSM sits above true ground, volumes wrong | vertical datum mismatch — apply a geoid via compound CRS |
| RMSE low but two adjacent markers both high | local warp in one block, corners fail tolerance | densify control there; distribute error across tiles |
| Marker present in report but dz blank/NaN | parser skips it, silent under-count | guard the float cast; treat unparsable Z as missing, not zero |
| Fewer markers in report than in gcp_list.txt | dropped markers had too few image observations | re-tag those markers with ≥3 observations before re-run |

A systematic bias masquerading as low RMSE is the dangerous one: because the error is uniform, the root-mean-square of the residuals *about their own mean* can look acceptable even though every point is displaced. Never read RMSE without also reading the mean signed residual per axis.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="rms-t rms-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rms-t">Why a mean hides what a maximum reveals</title>
  <desc id="rms-d">Two sets of control residuals with the same root-mean-square error. In the first, every point sits near four centimetres — a uniformly moderate result that describes the whole block honestly. In the second, nine points sit near one centimetre and one sits at thirteen, which produces the same summary figure but describes a block that is excellent everywhere except one corner. Beneath, three statistics are compared for their usefulness: the mean and RMSE are identical across both sets, while the maximum and the ninety-fifth percentile separate them immediately.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">uniformly moderate</text>
  <line x1="60" y1="70" x2="60" y2="220" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="60" y1="220" x2="380" y2="220" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--primary)">
    <circle cx="90" cy="168" r="5"/><circle cx="122" cy="172" r="5"/><circle cx="154" cy="164" r="5"/><circle cx="186" cy="176" r="5"/><circle cx="218" cy="166" r="5"/>
    <circle cx="250" cy="174" r="5"/><circle cx="282" cy="168" r="5"/><circle cx="314" cy="170" r="5"/><circle cx="346" cy="166" r="5"/><circle cx="370" cy="172" r="5"/>
  </g>
  <text x="215" y="252" text-anchor="middle" font-size="11.5" fill="var(--text)">every point near 4 cm</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">one bad corner</text>
  <line x1="490" y1="70" x2="490" y2="220" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="490" y1="220" x2="810" y2="220" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--primary)">
    <circle cx="520" cy="206" r="5"/><circle cx="552" cy="208" r="5"/><circle cx="584" cy="204" r="5"/><circle cx="616" cy="210" r="5"/><circle cx="648" cy="206" r="5"/>
    <circle cx="680" cy="208" r="5"/><circle cx="712" cy="204" r="5"/><circle cx="744" cy="209" r="5"/><circle cx="776" cy="206" r="5"/>
  </g>
  <circle cx="800" cy="84" r="6" fill="var(--accent-red)"/>
  <text x="800" y="70" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-red)">13 cm</text>
  <text x="645" y="252" text-anchor="middle" font-size="11.5" fill="var(--text)">nine near 1 cm, one at 13 cm</text>
  <text x="430" y="296" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">both sets report the same RMSE</text>
  <text x="430" y="322" text-anchor="middle" font-size="11.5" fill="var(--text)">mean: identical · RMSE: identical · maximum and 95th percentile: obviously different</text>
  <text x="430" y="346" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Report the maximum alongside the summary, always — it is the statistic a client's own check point will encounter.</text>
</svg>

*Figure 3 — A single number cannot describe a spatial error field. Publishing the maximum next to the RMSE costs one line and prevents the most common misreading of an accuracy report.*

## Verification snippet

After you decide which markers to keep, confirm the surviving network clears tolerance and that no single marker still dominates. This is the proof that a removal actually fixed the network rather than just hiding the number.

```python
records = flag_outliers(Path("odm_georeferencing/gcp_residuals.txt"), k=3.0)
kept = iterate_removals(records, k=3.0, min_markers=5)

import statistics
totals = [r["total"] for r in kept]
assert kept, "no markers survived — network is not salvageable by removal"
assert max(totals) <= 0.10, f"worst residual {max(totals):.3f} m still over 0.10 m"
# No survivor should carry an outsized share after cleanup.
assert max(totals) < 3 * statistics.mean(totals) + 1e-9, "an outlier remains — re-inspect"
print(f"clean network: {len(kept)} markers, worst {max(totals):.3f} m")
```

If the mean-dominance assertion still fires after iterating, the report is telling you the residuals are structural, not a single bad point — which is your cue to leave the marker list alone and go looking for a datum or zone error.

## When to escalate

Reading the report tells you *what* is wrong; fixing a systematic cause belongs to the parent guide and its siblings.

- **The bias is systematic, not per-marker.** Every marker offset the same way is a CRS, zone, or axis problem. Stop editing the marker list and run the ordered checks in [troubleshooting GCP and coordinate errors](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/).
- **You have confirmed which markers are good but the block still warps.** The residuals need spreading, not deleting — return to [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/) for the weighting and block-wise correction approach.
- **You are unsure whether 0.10 m is even the right threshold.** The acceptance number depends on the deliverable class, derived in [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/).

## Related

- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)
- [Troubleshooting GCP and Coordinate Errors](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/)
- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)

← [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Interpreting GCP Residual Reports in ODM",
  "description": "Read OpenDroneMap's per-marker GCP residual output to distinguish a bad control point from a systematic error, flag outliers over threshold, and iterate to a clean control network.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Parse per-marker residual components",
      "text": "Read the residual report into per-marker records of signed X, Y, and Z residuals rather than relying on the aggregate RMSE."
    },
    {
      "@type": "HowToStep",
      "name": "Flag outliers against project RMSE",
      "text": "Compute each marker's 3D residual magnitude and flag any marker whose total exceeds k times the project RMSE, with k around 3.0."
    },
    {
      "@type": "HowToStep",
      "name": "Iterate removals to a clean network",
      "text": "Drop the single worst outlier, recompute RMSE, and repeat until no marker exceeds the threshold, refusing to drop below a minimum marker count."
    },
    {
      "@type": "HowToStep",
      "name": "Classify the residual shape before acting",
      "text": "Separate a single-marker spike from a systematic bias or a vertical-only bias, and escalate systematic and vertical patterns instead of deleting markers."
    }
  ]
}
</script>
