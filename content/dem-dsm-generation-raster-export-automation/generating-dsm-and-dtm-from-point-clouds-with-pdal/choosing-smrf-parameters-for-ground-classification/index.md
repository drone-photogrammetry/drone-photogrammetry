---
title: "Choosing SMRF Parameters for Ground Classification"
description: "Four numbers decide what SMRF calls ground. Three of them are measurable from the site rather than tunable by trial, and the fourth is a slope allowance that must exceed the terrain's own steepest gradient."
slug: choosing-smrf-parameters-for-ground-classification
type: howto
breadcrumb: "SMRF Parameters"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Choosing SMRF Parameters for Ground Classification

`filters.smrf` has a handful of parameters and a reputation for needing trial and error. Most of that reputation comes from tuning them against how the output looks rather than deriving them from the site, because three of the four are physical measurements of the terrain and only one is a genuine trade-off.

This page derives each from the site, names the failure each wrong value produces, and gives a check that separates over-filtering from under-filtering.

## What each parameter controls

**`window`** is the maximum size of the morphological opening, in the cloud's horizontal units. It must exceed the largest non-ground object on the site: anything wider than the window is treated as terrain, because the opening cannot see across it to establish that the ground is lower.

**`slope`** is the maximum terrain gradient the filter will accept as ground, as a rise over run. It must exceed the steepest genuine slope on the site; set below it, real ground is rejected and the DTM is trenched.

**`threshold`** is the vertical distance above the provisional ground surface at which a point becomes non-ground. It should be a few times the cloud's own vertical noise and well below the height of the shortest object to remove.

**`scalar`** scales the threshold with the local slope, allowing more tolerance where the surface is steep. On flat sites it does nothing; on steep ones it prevents the threshold from rejecting ground that is simply going uphill.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="smrf-t smrf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="smrf-t">Each SMRF parameter against the site measurement that sets it</title>
  <desc id="smrf-d">A terrain cross-section with a building, a hedge and a steep bank, annotated with the four SMRF parameters and the physical quantity each derives from. The window parameter spans the building's width, labelled as needing to exceed the widest non-ground object. The slope parameter is drawn against the steepest natural bank on the site, labelled as needing to exceed it. The threshold parameter is a small vertical distance above the ground surface, labelled as a few times the cloud's vertical noise and below the shortest object to remove. The scalar parameter is shown widening the threshold on the steep bank.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M50,290 H300 L420,200 H560 L620,244 H810" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="130" y="316" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">bare ground</text>
  <text x="490" y="188" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">plateau</text>
  <path d="M120,290 V190 H240 V290" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="180" y="178" text-anchor="middle" font-size="11" font-weight="650" fill="var(--text)">building</text>
  <g stroke="var(--accent-gold)" stroke-width="2">
    <line x1="120" y1="336" x2="240" y2="336"/>
    <line x1="120" y1="328" x2="120" y2="344"/><line x1="240" y1="328" x2="240" y2="344"/>
  </g>
  <text x="180" y="362" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">window &gt; widest object</text>
  <g stroke="var(--accent-violet)" stroke-width="2.4">
    <line x1="300" y1="290" x2="420" y2="200"/>
  </g>
  <text x="352" y="252" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-violet)">slope &gt; steepest real gradient</text>
  <g fill="var(--accent-green)" opacity="0.3">
    <ellipse cx="680" cy="222" rx="34" ry="24"/>
  </g>
  <line x1="680" y1="246" x2="680" y2="240" stroke="var(--border-strong)" stroke-width="2"/>
  <text x="680" y="196" text-anchor="middle" font-size="11" font-weight="650" fill="var(--text)">hedge</text>
  <g stroke="var(--primary)" stroke-width="2">
    <line x1="760" y1="244" x2="760" y2="224"/>
    <line x1="752" y1="244" x2="768" y2="244"/><line x1="752" y1="224" x2="768" y2="224"/>
  </g>
  <text x="776" y="238" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--primary-700)">threshold</text>
  <text x="430" y="64" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Three of the four are measurements of this site; only scalar is a judgement.</text>
</svg>

*Figure 1 — Each parameter has a physical referent on the ground. Measuring those four things is faster than trying values, and it produces a setting that transfers to the next survey of the same site.*

## Minimal reproducible solution

Derive the parameters from the cloud and from a description of the site, rather than from defaults.

```python
import json
import subprocess

import numpy as np


def derive_smrf(cloud_path: str, widest_object_m: float,
                steepest_slope_pct: float, cell_m: float | None = None) -> dict:
    """SMRF parameters from site measurements and the cloud's own statistics."""
    info = json.loads(subprocess.run(
        ["pdal", "info", "--stats", cloud_path],
        capture_output=True, text=True, check=True).stdout)
    stats = {s["name"]: s for s in info["stats"]["statistic"]}

    count = int(info["stats"]["statistic"][0]["count"])
    bounds = info.get("summary", {}).get("bounds", {})
    area = max((bounds.get("maxx", 1) - bounds.get("minx", 0)) *
               (bounds.get("maxy", 1) - bounds.get("miny", 0)), 1.0)
    spacing = float(np.sqrt(area / max(count, 1)))

    # Vertical noise: a robust spread over a locally flat subsample would be
    # better, but the z standard deviation bounds it usefully for a threshold.
    z_std = float(stats.get("Z", {}).get("stddev", 0.05))

    return {
        "type": "filters.smrf",
        "cell": round(cell_m or max(spacing * 1.5, 0.5), 2),
        "window": round(widest_object_m * 1.2, 1),        # exceed the widest object
        "slope": round(steepest_slope_pct / 100.0 * 1.25, 3),
        "threshold": round(max(3 * z_std, 0.15), 2),
        "scalar": 1.25,
    }
```

The multipliers are margins rather than tuning. `window` at 1.2 times the widest object accounts for the fact that a building measured on a map is smaller than the point cluster on its roof. `slope` at 1.25 times the steepest gradient allows for the noise in the gradient estimate itself. `threshold` at three times the vertical noise makes a false rejection of ground a three-sigma event rather than a routine one.

Two of the three inputs are properties of the site rather than of the data, which is the point: they are stated once per project and reused across every flight of it.

## Edge-case matrix

| Wrong value | Symptom in the DTM | Correct derivation |
| --- | --- | --- |
| `window` too small | Large buildings become terrain | 1.2 × the widest object |
| `window` too large | Slow; real hills flattened | Do not exceed the site's landform scale |
| `slope` too small | Trenches down steep banks | 1.25 × the steepest real gradient |
| `slope` too large | Low vegetation retained on slopes | Measure the gradient, do not guess |
| `threshold` too small | Ground points rejected as noise | 3 × the cloud's vertical noise |
| `threshold` too large | Kerbs and low walls retained | Below the shortest object to remove |
| `cell` too small | Noisy provisional surface | ≈ 1.5 × the mean point spacing |
| `scalar` = 0 | Ground rejected on every slope | 1.0–1.5 on terrain with relief |

The two `window` rows are a genuine tension rather than a right answer. A window large enough to remove a warehouse is also large enough to flatten a small hill, because the filter cannot distinguish a wide flat-topped object from a landform. On sites with both, classifying in two passes — a large window to remove the buildings, a smaller one to recover the terrain detail — is more effective than a compromise value.

## Verification snippet

The check that matters is against surveyed ground points, split by surface, because the two failure directions have opposite signs.

```python
import numpy as np


def assert_classification_balanced(dtm_at_checks: np.ndarray,
                                   surveyed_z: np.ndarray,
                                   on_vegetation: np.ndarray,
                                   tol_m: float = 0.10) -> None:
    """Over- and under-filtering produce opposite biases; test for both.

    on_vegetation is a boolean array marking check points under or beside
    vegetation, which is where retained non-ground shows up.
    """
    dz = dtm_at_checks - surveyed_z

    open_bias = float(np.median(dz[~on_vegetation]))
    assert abs(open_bias) <= tol_m, (
        f"bias on open ground is {open_bias:+.3f} m — with no vegetation to "
        "retain, this is a datum or rasterisation problem, not classification")

    veg_bias = float(np.median(dz[on_vegetation]))
    if veg_bias > tol_m:
        raise AssertionError(
            f"surface sits {veg_bias:+.3f} m above ground under vegetation — "
            "under-filtered: lower the threshold or raise the window")
    if veg_bias < -tol_m:
        raise AssertionError(
            f"surface sits {veg_bias:+.3f} m below ground under vegetation — "
            "over-filtered: real ground was rejected and interpolated across")
```

Separating the two groups is what makes the direction readable. A single combined bias averages an over-filtered trench against an under-filtered canopy and can report zero while both faults are present at full strength.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="bal-t bal-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bal-t">Over- and under-filtering have opposite signatures</title>
  <desc id="bal-d">Three terrain cross-sections with a hedge on a gentle slope. In the under-filtered case the classified ground surface rides over the base of the hedge, sitting above the true ground by a fraction of the vegetation height. In the correctly filtered case the surface follows the true ground beneath the hedge. In the over-filtered case the surface dips below the true ground on the slope beside the hedge, because real ground points on the gradient were rejected and the void was interpolated across. A note gives the sign of the check-point bias in each case: positive, near zero, and negative.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g fill="var(--accent-green)" opacity="0.3">
    <ellipse cx="150" cy="130" rx="40" ry="26"/>
    <ellipse cx="430" cy="130" rx="40" ry="26"/>
    <ellipse cx="710" cy="130" rx="40" ry="26"/>
  </g>
  <text x="150" y="62" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">under-filtered</text>
  <path d="M50,220 C110,214 190,206 260,196" fill="none" stroke="var(--border-strong)" stroke-width="2" stroke-dasharray="6 4"/>
  <path d="M50,220 C110,196 190,168 260,190" fill="none" stroke="var(--accent-gold)" stroke-width="2.8"/>
  <text x="150" y="262" text-anchor="middle" font-size="11.5" fill="var(--text)">surface rides over the hedge base</text>
  <text x="150" y="288" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-gold)">bias: positive</text>
  <text x="430" y="62" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">correct</text>
  <path d="M330,220 C390,214 470,206 540,196" fill="none" stroke="var(--border-strong)" stroke-width="2" stroke-dasharray="6 4"/>
  <path d="M330,220 C390,214 470,206 540,196" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="430" y="262" text-anchor="middle" font-size="11.5" fill="var(--text)">surface follows the true ground</text>
  <text x="430" y="288" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">bias: near zero</text>
  <text x="710" y="62" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">over-filtered</text>
  <path d="M610,220 C670,214 750,206 810,196" fill="none" stroke="var(--border-strong)" stroke-width="2" stroke-dasharray="6 4"/>
  <path d="M610,220 C670,238 750,242 810,204" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="710" y="262" text-anchor="middle" font-size="11.5" fill="var(--text)">real ground rejected, interpolated across</text>
  <text x="710" y="288" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">bias: negative</text>
  <text x="430" y="340" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">A single combined bias averages the two and can report zero while both are present.</text>
  <text x="430" y="364" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why the check points must be split by surface before anything is computed.</text>
</svg>

*Figure 2 — The two failure directions cancel in a combined statistic. Splitting the check points by surface is what makes the sign — and therefore the fix — readable.*

## Recording the parameters as site properties

Because three of the four parameters describe the site rather than the flight, they belong in a per-site configuration rather than in a per-run one. A quarry's widest structure and steepest bank do not change between Tuesday's flight and next month's, so the values derived once are the values every subsequent survey of that site should use.

That has a practical consequence worth stating: a change in the classification parameters between two surveys of the same site makes those surveys incomparable. A volume computed between two epochs differences two surfaces, and if one was classified with a 40 m window and the other with 60 m, part of the reported change is a change in the filter rather than in the ground. Pinning the parameters per site — and recording them in the run manifest so the pinning is visible — is what makes repeat surveys of a working quarry mean anything.

The one parameter that legitimately varies per flight is `cell`, because it follows from the point density, which follows from the flight altitude and the overlap. Deriving it from the cloud each time is correct; deriving the other three each time is how two comparable surveys become two incomparable ones.

## When to escalate

- **No parameter set satisfies both surfaces.** The site has objects at two very different scales, so a single window cannot serve both. Classify in two passes and merge, rather than compromising.
- **The DTM is correct on open ground and wrong under dense canopy regardless of settings.** The cloud has no ground points there. This is the photogrammetric limit described in [removing vegetation from DTM ground surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/), and no filter recovers ground the camera never saw.
- **Classification is stable and the surface still has voids.** Voids come from the rasterisation rather than the classification when the cell size is finer than the ground-point spacing; see [fixing holes and voids in drone DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/).

## Related

- [Generating DSM and DTM from point clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)
- [Removing vegetation from DTM ground surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/)
- [Fixing PDAL pipeline JSON schema errors](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-pdal-pipeline-json-schema-errors/)

← [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)

<svg viewBox="16 56 828 272" role="img" aria-labelledby="two2-t two2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="two2-t">Two-pass classification for a site with objects at two scales</title>
  <desc id="two2-d">A site containing both a wide warehouse and a low kerb, which cannot be served by one window size. A first pass with a large window removes the warehouse but also flattens a small hill. A second pass with a small window run on the points the first pass kept recovers the hill and removes the kerb. The final classification takes the ground points that both passes agree on, plus the terrain the second pass recovered, producing a surface with neither the warehouse nor the flattened hill. A note gives the cost as one additional filter stage.</desc>
  <rect class="svg-canvas" x="16" y="56" width="828" height="272" fill="var(--surface)"/>
  <defs>
    <marker id="t2-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="40" y="80" width="200" height="90" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="140" y="110" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">pass 1 — window 60 m</text>
  <text x="140" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">warehouse removed</text>
  <text x="140" y="154" text-anchor="middle" font-size="11.5" fill="var(--accent-gold)">small hill flattened</text>
  <line x1="244" y1="125" x2="296" y2="125" stroke="currentColor" stroke-width="1.6" marker-end="url(#t2-a)"/>
  <rect x="300" y="80" width="200" height="90" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="400" y="110" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">pass 2 — window 6 m</text>
  <text x="400" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">kerb removed</text>
  <text x="400" y="154" text-anchor="middle" font-size="11.5" fill="var(--accent-green)">hill recovered</text>
  <line x1="504" y1="125" x2="556" y2="125" stroke="currentColor" stroke-width="1.6" marker-end="url(#t2-a)"/>
  <rect x="560" y="80" width="260" height="90" rx="9" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="690" y="110" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">merge</text>
  <text x="690" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">ground where both agree,</text>
  <text x="690" y="154" text-anchor="middle" font-size="11.5" fill="var(--text)">plus terrain pass 2 recovered</text>
  <text x="430" y="230" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">A compromise window serves neither object; two passes serve both.</text>
  <text x="430" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The cost is one extra filter stage, which on a survey-sized cloud is a few minutes.</text>
  <text x="430" y="300" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Record both windows in the run manifest — the pair is the parameter, not either value alone.</text>
</svg>

*Figure 3 — The escape from the window tension. Nothing about SMRF requires a single pass, and a site with a warehouse and a kerb is a two-pass site.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Choosing SMRF Parameters for Ground Classification",
  "description": "Derive SMRF's window, slope, threshold and cell from site measurements and the point cloud's own statistics, and verify with check points split by surface so the two failure directions do not cancel.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Measure the site, not the output",
      "text": "Take the window from the widest non-ground object with a margin, the slope from the steepest genuine gradient, and the cell from the mean point spacing."
    },
    {
      "@type": "HowToStep",
      "name": "Set the threshold from the cloud's noise",
      "text": "Use several times the vertical noise so a false rejection of ground is a rare event, while staying below the height of the shortest object to be removed."
    },
    {
      "@type": "HowToStep",
      "name": "Split the site when scales conflict",
      "text": "A window large enough for a warehouse also flattens a small hill, so classify in two passes and merge rather than choosing a compromise value."
    },
    {
      "@type": "HowToStep",
      "name": "Verify by surface, not overall",
      "text": "Compare against surveyed points split into open ground and vegetated, since over-filtering biases the surface downward and under-filtering upward, and a combined statistic averages them away."
    }
  ]
}
</script>
