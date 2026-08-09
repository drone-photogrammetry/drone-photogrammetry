---
title: "Choosing RMSE Thresholds by Survey Class"
description: "Set horizontal and vertical RMSE acceptance thresholds by deliverable class — topographic, volumetric, as-built — and wire them into an automated Python gate keyed on survey class with a KaTeX RMSE definition."
slug: choosing-rmse-thresholds-by-survey-class
type: article
breadcrumb: "RMSE Thresholds by Survey Class"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Choosing RMSE Thresholds by Survey Class

A project manager forwards you a check-shot report: the drone survey's horizontal RMSE is 0.045 m and vertical RMSE is 0.08 m. Is that a pass? The honest answer is *it depends on what the deliverable is* — 0.08 m vertical is comfortable for a topographic contour map, marginal for a stockpile volume, and an outright failure for an as-built foundation check. The single most common accuracy-governance mistake in UAV mapping is applying one hard-coded RMSE number to every job regardless of what the client actually contracted. This page shows how to derive horizontal and vertical thresholds *per survey class*, encode them in a table, and wire that table into an automated acceptance gate so a run that misses its class tolerance fails loudly before anyone signs a deliverable.

## Why one RMSE threshold cannot serve every deliverable

RMSE is the root-mean-square of the residuals between checked coordinates and their surveyed truth. For a single axis of $n$ check points it is

$$\text{RMSE} = \sqrt{\frac{1}{n}\sum_{i=1}^{n}\left(\hat{x}_i - x_i\right)^2}$$

where $\hat{x}_i$ is the computed coordinate and $x_i$ the surveyed truth. Horizontal accuracy combines the easting and northing components in quadrature,

$$\text{RMSE}_r = \sqrt{\text{RMSE}_x^{2} + \text{RMSE}_y^{2}}$$

and vertical accuracy is reported separately because height error is driven by different physics — weak vertical geometry in nadir imagery and geoid/datum handling rather than tie-point matching. The reason a single threshold fails is that these two numbers must be judged against the *tolerance the deliverable can absorb*, and that tolerance varies by an order of magnitude across classes. A contour map with a 0.25 m contour interval tolerates several centimetres of vertical error invisibly; a volumetric stockpile survey converts every centimetre of vertical bias directly into tonnes of miscounted material; an as-built engineering check must resolve position tighter than the construction tolerance it verifies. Deriving the number is the point of the parent [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/) workflow; this page turns those derivations into a class-keyed gate.

<svg viewBox="0 0 880 420" role="img" aria-labelledby="rt-flow-title rt-flow-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:820px;margin:0 auto;font-family:inherit">
  <title id="rt-flow-title">Survey-class thresholds feeding a single RMSE acceptance gate</title>
  <desc id="rt-flow-desc">Three deliverable-class boxes on the left — topographic mapping with horizontal tolerance 0.05 metres and vertical 0.10 metres, volumetric or stockpile with 0.03 and 0.05 metres, and as-built or engineering with 0.02 and 0.03 metres — each feed into a central decision gate that asks whether the measured RMSE is less than or equal to the selected class threshold. If it passes, the flow reaches a green accept-deliverable box; if it fails, it reaches a gold reject or re-fly box.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="420" fill="var(--surface)"/>
  <defs>
    <marker id="rt-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="rt-head-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
    <marker id="rt-head-d" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <!-- class boxes -->
  <rect x="30" y="20" width="250" height="92" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="155" y="52" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">Topographic map</text>
  <text x="155" y="76" text-anchor="middle" font-size="11.5" fill="currentColor">H ≤ 0.05 m · V ≤ 0.10 m</text>
  <rect x="30" y="140" width="250" height="92" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="155" y="172" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">Volumetric / stockpile</text>
  <text x="155" y="196" text-anchor="middle" font-size="11.5" fill="currentColor">H ≤ 0.03 m · V ≤ 0.05 m</text>
  <rect x="30" y="260" width="250" height="92" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="155" y="292" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">As-built / engineering</text>
  <text x="155" y="316" text-anchor="middle" font-size="11.5" fill="currentColor">H ≤ 0.02 m · V ≤ 0.03 m</text>
  <!-- gate -->
  <polygon points="470,186 560,116 650,186 560,256" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.6"/>
  <text x="560" y="180" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">RMSE ≤ class</text>
  <text x="560" y="198" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">threshold?</text>
  <!-- class -> gate -->
  <line x1="280" y1="66" x2="474" y2="175" stroke="currentColor" stroke-width="1.5" marker-end="url(#rt-head)"/>
  <line x1="280" y1="186" x2="468" y2="186" stroke="currentColor" stroke-width="1.5" marker-end="url(#rt-head)"/>
  <line x1="280" y1="306" x2="474" y2="197" stroke="currentColor" stroke-width="1.5" marker-end="url(#rt-head)"/>
  <!-- outcomes -->
  <rect x="700" y="96" width="160" height="80" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="780" y="130" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">Accept</text>
  <text x="780" y="152" text-anchor="middle" font-size="11.5" fill="currentColor">deliverable signed off</text>
  <rect x="700" y="250" width="160" height="80" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="780" y="284" text-anchor="middle" font-size="13.5" font-weight="650" fill="currentColor">Reject / re-fly</text>
  <text x="780" y="306" text-anchor="middle" font-size="11.5" fill="currentColor">densify GCP · re-process</text>
  <!-- gate -> outcomes -->
  <line x1="620" y1="158" x2="698" y2="132" stroke="var(--accent-green)" stroke-width="1.9" marker-end="url(#rt-head-g)"/>
  <path d="M560,256 V290 H696" fill="none" stroke="var(--accent-gold)" stroke-width="1.9" stroke-dasharray="6 4" marker-end="url(#rt-head-d)"/>
  <text x="648" y="128" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">pass</text>
  <text x="628" y="283" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">fail</text>
</svg>

<svg viewBox="0 0 860 380" role="img" aria-labelledby="cls-t cls-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cls-t">Accuracy classes against what each deliverable is used for</title>
  <desc id="cls-d">A ladder of survey classes plotted against required horizontal accuracy, from a coarse planning-grade map at half a metre down to as-built engineering work at two centimetres. Beside each rung is the decision the deliverable supports and therefore the consequence of being wrong: a planning map misplaces a proposed boundary on paper, a volumetric survey misprices a stockpile, and an as-built survey misplaces a structure that has already been built. A note observes that the cost of an error scales far faster than the cost of achieving the accuracy, which is why the class is chosen from the use, never from the equipment.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g>
    <rect x="50" y="60" width="330" height="66" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="215" y="88" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">planning / reconnaissance</text>
    <text x="215" y="110" text-anchor="middle" font-size="11.5" fill="var(--text)">horizontal ≤ 0.50 m</text>
    <rect x="50" y="140" width="330" height="66" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="215" y="168" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">topographic mapping</text>
    <text x="215" y="190" text-anchor="middle" font-size="11.5" fill="var(--text)">horizontal ≤ 0.05 m</text>
    <rect x="50" y="220" width="330" height="66" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <text x="215" y="248" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">volumetric / stockpile</text>
    <text x="215" y="270" text-anchor="middle" font-size="11.5" fill="var(--text)">horizontal ≤ 0.03 m</text>
    <rect x="50" y="300" width="330" height="66" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
    <text x="215" y="328" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">as-built / engineering</text>
    <text x="215" y="350" text-anchor="middle" font-size="11.5" fill="var(--text)">horizontal ≤ 0.02 m</text>
  </g>
  <g font-size="11.5" fill="var(--text)">
    <text x="420" y="90" text-anchor="start" font-weight="650">supports: where might this go?</text>
    <text x="420" y="112" text-anchor="start" fill="var(--text-soft)">an error moves a line on a drawing</text>
    <text x="420" y="170" text-anchor="start" font-weight="650">supports: what is where, on the ground?</text>
    <text x="420" y="192" text-anchor="start" fill="var(--text-soft)">an error misplaces a mapped feature</text>
    <text x="420" y="250" text-anchor="start" font-weight="650">supports: how much material is there?</text>
    <text x="420" y="272" text-anchor="start" fill="var(--text-soft)">an error misprices the stockpile</text>
    <text x="420" y="330" text-anchor="start" font-weight="650">supports: was it built where specified?</text>
    <text x="420" y="352" text-anchor="start" fill="var(--text-soft)">an error disputes a structure already poured</text>
  </g>
  <text x="430" y="36" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Pick the class from the decision the deliverable supports, never from the equipment available.</text>
</svg>

*Figure 2 — The threshold is a property of the decision, not of the drone. Each rung down costs more control and more flying, and each rung down also changes what an error costs whoever relies on the result.*

## Minimal reproducible solution

The solution has two parts: a threshold table that encodes the class-specific tolerances, and a gate function that looks up the right row and evaluates a measured horizontal and vertical RMSE against it. The thresholds below are engineering starting points for RTK/PPK-flown surveys with checked control — tighten them to your contract and local specification, never loosen them to make a marginal run pass.

| Survey class | Horizontal RMSE ≤ | Vertical RMSE ≤ | Typical driver |
| --- | --- | --- | --- |
| Reconnaissance / orthophoto | 0.10 m | 0.20 m | visual context, no measurement |
| Topographic mapping | 0.05 m | 0.10 m | contour interval, planimetric detail |
| Volumetric / stockpile | 0.03 m | 0.05 m | height error → volume error |
| As-built / engineering | 0.02 m | 0.03 m | construction tolerance verification |

The gate keys on the survey class with a `match` statement, computes the combined horizontal RMSE from the per-axis values in quadrature, and returns a structured pass/fail with the reason — so a failing run cannot be silently rounded into acceptance.

```python
from dataclasses import dataclass
from math import hypot

# Class -> (horizontal RMSE limit, vertical RMSE limit) in metres.
THRESHOLDS: dict[str, tuple[float, float]] = {
    "recon":        (0.10, 0.20),
    "topographic":  (0.05, 0.10),
    "volumetric":   (0.03, 0.05),
    "as_built":     (0.02, 0.03),
}

@dataclass(frozen=True)
class AcceptanceResult:
    survey_class: str
    passed: bool
    rmse_h: float
    rmse_v: float
    reason: str

def acceptance_gate(survey_class: str, rmse_x: float, rmse_y: float,
                    rmse_z: float) -> AcceptanceResult:
    """Evaluate measured per-axis RMSE against the class thresholds."""
    match survey_class:
        case cls if cls in THRESHOLDS:
            h_limit, v_limit = THRESHOLDS[cls]
        case _:
            raise KeyError(f"unknown survey_class {survey_class!r}; "
                           f"valid: {sorted(THRESHOLDS)}")

    rmse_h = hypot(rmse_x, rmse_y)          # combine E/N in quadrature
    h_ok = rmse_h <= h_limit
    v_ok = rmse_z <= v_limit
    if h_ok and v_ok:
        reason = "within class tolerance"
    elif not h_ok and not v_ok:
        reason = f"horizontal {rmse_h:.3f}>{h_limit} and vertical {rmse_z:.3f}>{v_limit}"
    elif not h_ok:
        reason = f"horizontal {rmse_h:.3f} m exceeds {h_limit} m"
    else:
        reason = f"vertical {rmse_z:.3f} m exceeds {v_limit} m"
    return AcceptanceResult(survey_class, h_ok and v_ok, rmse_h, rmse_z, reason)
```

The design choice that matters is returning a structured result rather than a bare boolean: the `reason` string tells the operator *which* axis failed, which immediately narrows the fix — a horizontal failure points at control distribution or a CRS problem, a vertical failure points at datum handling or weak height geometry.

## Edge-case matrix

These are the inputs that make a naive gate give the wrong verdict.

| Input variant | Downstream symptom if unchecked | Expected handling |
| --- | --- | --- |
| Horizontal passes, vertical fails | orthomosaic accepted, DSM/volumes wrong | evaluate axes independently, never a single blended RMSE |
| `rmse_x` and `rmse_y` reported separately | operator averages instead of combining | combine in quadrature with `hypot`, not arithmetic mean |
| Unknown `survey_class` string | gate defaults to a lax class, bad data passes | raise `KeyError`, never fall back to a permissive default |
| RMSE computed on GCPs used in adjustment | over-optimistic — measures fit, not accuracy | compute on independent *check points*, not control points |
| Thresholds hard-coded per script | drift between jobs, no audit trail | keep one central table, load it, log the version used |
| Vertical RMSE in feet, limit in metres | unit mismatch silently passes/fails | normalise units at ingestion; assert metres before the gate |

The check-point versus control-point distinction is the subtle one: if you compute RMSE against the same markers the bundle adjustment already fitted, you are measuring how well the solver minimised its own cost function, not independent accuracy. Reserve a subset of surveyed markers as check points, exclude them from adjustment, and run the gate on those.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="bud-t bud-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bud-t">The error budget behind a single threshold</title>
  <desc id="bud-d">A stacked budget showing the independent error sources that combine into a delivered accuracy figure. The control survey itself contributes a base uncertainty. Target identification in the imagery contributes a further term that depends on ground sample distance. The bundle adjustment contributes its own residual. The rasterisation to a finite grid contributes half a cell. These combine in quadrature, not by addition, so the largest term dominates and shaving the smallest ones is wasted effort. A worked total is shown reaching just under the class threshold.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <g font-size="12" font-weight="650" fill="var(--text)">
    <text x="240" y="80" text-anchor="end">control survey</text>
    <text x="240" y="124" text-anchor="end">target identification</text>
    <text x="240" y="168" text-anchor="end">bundle adjustment</text>
    <text x="240" y="212" text-anchor="end">raster cell (half a cell)</text>
    <text x="240" y="272" text-anchor="end">combined in quadrature</text>
  </g>
  <rect x="256" y="62" width="120" height="24" rx="4" fill="var(--primary)"/>
  <text x="386" y="80" text-anchor="start" font-size="11.5" fill="var(--text)">0.010 m — RTK base and rover</text>
  <rect x="256" y="106" width="216" height="24" rx="4" fill="var(--accent-violet)"/>
  <text x="482" y="124" text-anchor="start" font-size="11.5" fill="var(--text)">0.018 m — ≈ 1 px at 1.8 cm GSD</text>
  <rect x="256" y="150" width="156" height="24" rx="4" fill="var(--accent-green)"/>
  <text x="422" y="168" text-anchor="start" font-size="11.5" fill="var(--text)">0.013 m — block residual</text>
  <rect x="256" y="194" width="108" height="24" rx="4" fill="var(--border-strong)"/>
  <text x="374" y="212" text-anchor="start" font-size="11.5" fill="var(--text)">0.009 m — 1.8 cm cell</text>
  <line x1="256" y1="238" x2="700" y2="238" stroke="var(--border-strong)" stroke-width="1.4"/>
  <rect x="256" y="254" width="312" height="24" rx="4" fill="var(--accent-gold)"/>
  <text x="578" y="272" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">0.026 m against a 0.030 m class limit</text>
  <text x="430" y="318" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Terms combine as the square root of the sum of squares, so the largest one dominates.</text>
  <text x="430" y="342" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Halving the smallest term here changes the total by under a millimetre; flying lower to improve GSD changes it by several.</text>
</svg>

*Figure 3 — A threshold is met or missed by a budget, not by a single stage. Quadrature is why effort belongs on the largest term, and why "we could tighten the control survey" is usually the wrong answer.*

## Verification snippet

Assert that the gate accepts a clean run at its class and rejects a run that busts vertical tolerance, so the gate's own logic is proven before it guards a real deliverable.

```python
# A topographic run: horizontal 0.032 m combined, vertical 0.07 m — should pass.
ok = acceptance_gate("topographic", rmse_x=0.021, rmse_y=0.024, rmse_z=0.07)
assert ok.passed, ok.reason
assert ok.rmse_h <= 0.05 and ok.rmse_v <= 0.10

# The same numbers judged as volumetric must fail on vertical (limit 0.05 m).
strict = acceptance_gate("volumetric", rmse_x=0.021, rmse_y=0.024, rmse_z=0.07)
assert not strict.passed
assert "vertical" in strict.reason
print("gate verified:", ok.reason, "|", strict.reason)
```

The second assertion is the whole point of class-keyed thresholds: identical measured accuracy is a pass for one deliverable and a fail for another, and the gate encodes that difference instead of leaving it to a human eyeballing a report.

Note also that horizontal and vertical thresholds are rarely equal, and that the vertical one is usually the binding constraint. Photogrammetric height is derived from the intersection of rays that are nearly parallel on a nadir flight, so vertical accuracy is characteristically one and a half to two times worse than horizontal from the same block. A specification that quotes a single figure for both is either quoting the horizontal one and expecting the vertical to follow, or it has not been read carefully — and it is worth resolving which before the flight rather than after the check points are computed.

## When to escalate

The gate decides pass/fail; when it fails, the fix lives in the sibling clusters.

- **The gate fails and you need to know why the residuals are high.** Read the per-marker report and separate a bad marker from a bad flight in [interpreting GCP residual reports in ODM](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/interpreting-gcp-residual-reports-in-odm/).
- **Horizontal failed with a structured offset.** That is a coordinate error, not a threshold one — run the ordered diagnosis in [troubleshooting GCP and coordinate errors](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/).
- **Residuals cluster in one part of the block.** The error needs redistributing, covered in [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/).

## Related

- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)
- [Interpreting GCP Residual Reports in ODM](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/interpreting-gcp-residual-reports-in-odm/)
- [Troubleshooting GCP and Coordinate Errors](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/)

← [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Choosing RMSE Thresholds by Survey Class",
  "description": "Set horizontal and vertical RMSE acceptance thresholds by deliverable class and wire them into an automated Python acceptance gate keyed on the survey class.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Define the RMSE metric per axis",
      "text": "Compute per-axis RMSE against independent check points and combine easting and northing in quadrature for horizontal accuracy."
    },
    {
      "@type": "HowToStep",
      "name": "Encode class-specific thresholds",
      "text": "Build a table mapping each survey class — reconnaissance, topographic, volumetric, as-built — to its horizontal and vertical RMSE limits in metres."
    },
    {
      "@type": "HowToStep",
      "name": "Wire an acceptance gate keyed on class",
      "text": "Look up the class thresholds with a match statement, evaluate measured horizontal and vertical RMSE independently, and return a structured pass/fail with a reason."
    },
    {
      "@type": "HowToStep",
      "name": "Verify the gate on known runs",
      "text": "Assert the gate accepts a clean run at its class and rejects the same measured accuracy when judged against a stricter class."
    }
  ]
}
</script>
