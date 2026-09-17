---
title: "Choosing a Base Surface for Stockpile Volumes"
description: "Four candidate bases — fitted plane, prior terrain, fixed level, picked toe — differ by several percent on the same pile. How to choose one, and how to stop it moving between surveys."
slug: choosing-a-base-surface-for-stockpile-volumes
type: howto
breadcrumb: "Base Surface Choice"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Choosing a Base Surface for Stockpile Volumes

Two competent people process the same flight over the same stockpile and return volumes that differ by six percent. Neither made a mistake. One fitted a plane through the toe of the pile; the other used the terrain model from a survey flown before the material arrived. On a pile sitting in a shallow depression those two surfaces differ by thirty centimetres under the middle, and thirty centimetres over two thousand square metres is six hundred cubic metres.

The base surface is the largest discretionary choice in a volume computation, and it is usually made implicitly by whichever tool is in front of the operator. This page makes it explicit: what each candidate assumes, when each is right, and how to stop the chosen one drifting between surveys.

## Why the base is a modelling assumption, not a measurement

The upper surface is measured: the drone saw the top of the pile and the reconstruction recorded it. The base is, by definition, the surface *under* the material — which the drone never saw. Every base is therefore a statement about what would be there if the pile were removed, and the four common candidates encode four different statements.

A **fitted plane** says the ground beneath is flat and continues the slope of the surrounding hardstanding. On a yard that has been graded, this is close to true. On natural ground with a hollow, it is not.

A **prior terrain model** says the ground beneath is what was measured before the material arrived. This is the only candidate grounded in observation, and it is right whenever it exists and whenever the ground has not been disturbed since — which on an active site is a real qualification, because loaders scrape the base as they work.

A **fixed level** says the ground is a constant elevation the client has specified, usually a design formation level. This is not an estimate of reality at all; it is a contractual reference, and a volume against it answers "how much material is above the design level", which is often exactly the question.

A **picked toe triangulation** says the ground follows a surface interpolated through points a person selected around the base of the pile. It is the most flexible and the least reproducible: two operators pick different points, and the result depends on the pick.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="base-t base-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="base-t">What each base surface assumes about the ground beneath the pile</title>
  <desc id="base-d">Four panels, each showing the same stockpile cross-section over a different assumed base. The fitted plane runs straight through the toe and sits above a real hollow in the ground. The prior terrain model follows the hollow exactly, giving the largest volume. The fixed design level runs horizontally below both, answering a contractual question rather than a physical one. The picked toe triangulation follows an irregular path through selected points and lands between the others. Volume figures under each panel read eleven thousand nine hundred, twelve thousand five hundred, thirteen thousand eight hundred and twelve thousand one hundred cubic metres respectively.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <g stroke="var(--primary)" stroke-width="2.2" fill="var(--primary)" fill-opacity="0.12">
    <path d="M40,150 L96,74 L152,150 Z"/>
    <path d="M250,150 L306,74 L362,150 Z"/>
    <path d="M460,150 L516,74 L572,150 Z"/>
    <path d="M670,150 L726,74 L782,150 Z"/>
  </g>
  <line x1="40" y1="150" x2="152" y2="150" stroke="var(--accent-green)" stroke-width="3"/>
  <path d="M40,150 q56,26 112,0" fill="none" stroke="var(--text-soft)" stroke-width="1.6" stroke-dasharray="4 4"/>
  <text x="96" y="196" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">fitted plane</text>
  <text x="96" y="218" text-anchor="middle" font-size="11" fill="var(--text-soft)">assumes flat ground</text>
  <text x="96" y="244" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">11 900 m³</text>
  <path d="M250,150 q56,26 112,0" fill="none" stroke="var(--accent-gold)" stroke-width="3"/>
  <text x="306" y="196" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-gold)">prior terrain</text>
  <text x="306" y="218" text-anchor="middle" font-size="11" fill="var(--text-soft)">the only measured base</text>
  <text x="306" y="244" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">12 500 m³</text>
  <line x1="460" y1="176" x2="572" y2="176" stroke="var(--accent-violet)" stroke-width="3"/>
  <path d="M460,150 q56,26 112,0" fill="none" stroke="var(--text-soft)" stroke-width="1.6" stroke-dasharray="4 4"/>
  <text x="516" y="212" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-violet)">fixed level</text>
  <text x="516" y="234" text-anchor="middle" font-size="11" fill="var(--text-soft)">a contractual datum</text>
  <text x="516" y="260" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">13 800 m³</text>
  <polyline points="670,150 698,158 726,166 754,156 782,150" fill="none" stroke="var(--accent-red)" stroke-width="3"/>
  <text x="726" y="196" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">picked toe</text>
  <text x="726" y="218" text-anchor="middle" font-size="11" fill="var(--text-soft)">depends on the operator</text>
  <text x="726" y="244" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">12 100 m³</text>
  <text x="430" y="322" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Same pile, same flight, same software: a sixteen percent spread.</text>
  <text x="430" y="350" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">None of these is a processing error. They answer four different questions.</text>
  <text x="430" y="384" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The deliverable must say which question was answered.</text>
</svg>

*Figure 1 — Four bases, four volumes, one pile. The spread is larger than any tolerance a client would accept, and it is invisible in the output file.*

## Minimal reproducible solution

Make the base an explicit, named, stored decision. The function below produces any of the four from a single declaration, and — critically — it persists the chosen base so that the next survey uses the same one.

```python
import json
from pathlib import Path

import numpy as np
import rasterio


def resolve_base(mode: str, *, site_config: str, transform, shape_hw,
                 toe_xyz=None, prior_path=None) -> tuple[np.ndarray, dict]:
    """Produce the base surface for a site, reusing a stored one where it exists.

    The site config is the contract: once a base has been fixed for a site,
    later surveys read it back rather than re-deriving it, which is what stops
    a pile's volume moving when nothing has been delivered or removed.
    """
    cfg_path = Path(site_config)
    cfg = json.loads(cfg_path.read_text()) if cfg_path.exists() else {}

    if mode == "plane":
        if "plane" in cfg:
            a, b, c = cfg["plane"]                    # reuse the frozen fit
        else:
            if toe_xyz is None:
                raise ValueError("no stored plane and no toe points supplied")
            a, b, c = fit_toe_plane(*toe_xyz)
            cfg["plane"] = [a, b, c]
            cfg_path.write_text(json.dumps(cfg, indent=2))
        surface = plane_surface(a, b, c, transform, shape_hw)
        params = {"plane": [a, b, c], "frozen": "plane" in cfg}

    elif mode == "prior":
        if prior_path is None:
            raise ValueError("prior mode needs a pre-existing terrain raster")
        surface, _ = align_to_grid(prior_path, transform, shape_hw)
        params = {"prior": prior_path}

    elif mode == "fixed":
        level = cfg["fixed_level_m"]                  # must be in the config
        surface = np.full(shape_hw, level, dtype="float32")
        params = {"fixed_level_m": level}

    else:
        raise ValueError(f"unknown base mode {mode!r}")

    return surface, {"base_mode": mode, **params}
```

The `frozen` flag in the returned parameters is small and load-bearing. A volume computed against a freshly fitted plane and one computed against a frozen plane are not comparable, and a monitoring series that silently mixes them will show steps that look like material movement.

Note that picked-toe mode is deliberately absent. It can be supported — as a stored polygon of picked points, treated exactly like the frozen plane — but it should never be re-picked per survey, and making it awkward to do so is a feature.

## Edge-case matrix

| Situation | Best base | Why |
| --- | --- | --- |
| Graded yard, no prior survey | Fitted plane, frozen | Ground genuinely is near-planar |
| Pre-clearance survey exists | Prior terrain | The only measured option |
| Contract references a formation level | Fixed level | Answers the question actually asked |
| Pile on natural undulating ground | Prior terrain, else picked toe | A plane misses the hollow |
| Pile against a retaining wall | Prior terrain or fixed | A plane fit is unconstrained on one side |
| Pile growing outward each month | Frozen plane or prior | A re-fitted plane tilts as the toe moves |
| Base scraped by loaders since the prior survey | Fitted plane | The prior terrain no longer exists |
| Two piles sharing a toe | One base per pile, both frozen | A shared fit tilts toward the larger pile |

The scraped-base row is the one that catches monitoring contracts. A prior terrain model is the best base right up until a loader takes fifteen centimetres off the yard while working the pile, after which it is systematically wrong in a direction that inflates the volume. Re-surveying the base whenever the pile is fully cleared — and noting the date in the site config — is the cheap remedy.

## Verification snippet

Because the four bases are cheap to evaluate, the strongest verification is to compute all of them and look at the spread. A small spread means the choice does not matter on this pile; a large one means it matters a great deal and the delivered figure needs its assumption stated prominently.

```python
import numpy as np


def base_sensitivity(surface: np.ndarray, mask: np.ndarray, cell: float,
                     bases: dict[str, np.ndarray]) -> dict:
    """Volume under every candidate base, plus the spread between them."""
    vols = {}
    for name, base in bases.items():
        dz = np.where(mask, surface - base, np.nan)
        vols[name] = float(np.nansum(dz) * cell ** 2)

    values = np.array(list(vols.values()))
    spread = float((values.max() - values.min()) / abs(values.mean()))
    verdict = ("base choice is immaterial here" if spread < 0.02
               else "state the base assumption prominently in the deliverable")
    return {"volumes_m3": vols, "relative_spread": spread, "verdict": verdict}
```

Running this once per site, at the start of a monitoring contract, is twenty seconds of compute that settles an argument before it happens. On a graded yard the spread is often under one percent and the whole question evaporates. On natural ground it is frequently five to eight percent, and knowing that before the first invoice is worth considerably more than the compute.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="sens2-t sens2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sens2-t">Base sensitivity on two site types</title>
  <desc id="sens2-d">Two grouped bar charts comparing volumes from four base surfaces. On a graded concrete yard the four bars are almost the same height, spanning under one percent, so the base choice is immaterial. On natural undulating ground the same four bases produce bars spanning about nine percent, with the fixed level highest and the fitted plane lowest. A note states that the sensitivity test takes seconds and determines whether the base assumption needs to appear in the deliverable at all.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="230" y="48" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">graded yard — spread 0.8 %</text>
  <text x="630" y="48" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">natural ground — spread 9.1 %</text>
  <line x1="80" y1="300" x2="400" y2="300" stroke="var(--border-strong)" stroke-width="1.3"/>
  <rect x="106" y="176" width="46" height="124" fill="var(--accent-green)" opacity="0.55"/>
  <rect x="166" y="174" width="46" height="126" fill="var(--accent-gold)" opacity="0.55"/>
  <rect x="226" y="172" width="46" height="128" fill="var(--accent-violet)" opacity="0.55"/>
  <rect x="286" y="175" width="46" height="125" fill="var(--accent-red)" opacity="0.5"/>
  <g font-size="10.5" fill="var(--muted)" text-anchor="middle">
    <text x="129" y="318">plane</text>
    <text x="189" y="318">prior</text>
    <text x="249" y="318">fixed</text>
    <text x="309" y="318">picked</text>
  </g>
  <line x1="480" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.3"/>
  <rect x="506" y="204" width="46" height="96" fill="var(--accent-green)" opacity="0.55"/>
  <rect x="566" y="178" width="46" height="122" fill="var(--accent-gold)" opacity="0.55"/>
  <rect x="626" y="140" width="46" height="160" fill="var(--accent-violet)" opacity="0.55"/>
  <rect x="686" y="196" width="46" height="104" fill="var(--accent-red)" opacity="0.5"/>
  <g font-size="10.5" fill="var(--muted)" text-anchor="middle">
    <text x="529" y="318">plane</text>
    <text x="589" y="318">prior</text>
    <text x="649" y="318">fixed</text>
    <text x="709" y="318">picked</text>
  </g>
  <text x="430" y="358" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The same test answers "does this matter here?" before anyone argues about it.</text>
  <text x="430" y="382" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">On the left, pick any base. On the right, the base is the deliverable's headline assumption.</text>
</svg>

*Figure 2 — Run the sensitivity once per site. It converts a general worry into a site-specific fact.*

<svg viewBox="0 0 860 380" role="img" aria-labelledby="freeze-t freeze-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="freeze-t">A monitoring series with a re-fitted base against a frozen one</title>
  <desc id="freeze-d">Two monthly volume series over eight months for a pile that received four deliveries and no removals. The frozen-base series rises in four clean steps and holds flat between them. The re-fitted-base series rises too, but dips between deliveries and shows a false reduction in month five, because the widening pile pushed its own toe onto lower ground and tilted the fitted plane. A note states that the false reduction triggered a stock-loss investigation that found nothing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="60" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="312" text-anchor="middle">Jan</text>
    <text x="190" y="312" text-anchor="middle">Feb</text>
    <text x="290" y="312" text-anchor="middle">Mar</text>
    <text x="390" y="312" text-anchor="middle">Apr</text>
    <text x="490" y="312" text-anchor="middle">May</text>
    <text x="590" y="312" text-anchor="middle">Jun</text>
    <text x="690" y="312" text-anchor="middle">Jul</text>
    <text x="790" y="312" text-anchor="middle">Aug</text>
  </g>
  <text x="40" y="175" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 175)">volume</text>
  <polyline points="90,262 190,262 290,214 390,214 490,166 590,166 690,118 790,118" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="300" y="196" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-green)">frozen base — four clean steps</text>
  <polyline points="90,264 190,256 290,218 390,226 490,188 590,176 690,126 790,132" fill="none" stroke="var(--accent-red)" stroke-width="2.8" stroke-dasharray="7 4"/>
  <circle cx="490" cy="188" r="6" fill="var(--accent-red)"/>
  <text x="498" y="212" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">false reduction — nothing left the site</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Freezing the base is not a refinement. It is what makes a monitoring series mean anything.</text>
</svg>

*Figure 3 — The cost of a base that moves. The investigation this triggered cost more than the whole survey programme.*

## When to escalate

- **The prior terrain model and the current one disagree on bare hardstanding.** That is a datum or alignment problem, not a base-surface one, and differencing anything before fixing it will mislead. See [aligning two epochs with ICP before differencing](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/aligning-two-epochs-with-icp-before-differencing/).
- **The client's own figure disagrees and both bases are defensible.** The two numbers answer different questions. Put both in the report with their assumptions named rather than negotiating toward a single figure.
- **The pile sits partly outside the survey extent.** No base choice fixes missing data. Re-fly with a wider boundary; a volume from a truncated pile is not a volume.

## Related

- [Computing Volumes and Stockpiles in Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/)
- [Reconciling Volume Differences Between Flights](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/reconciling-volume-differences-between-flights/)
- [Estimating Volume Uncertainty from Surface Error](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/estimating-volume-uncertainty-from-surface-error/)

← [Computing Volumes and Stockpiles in Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Choosing a Base Surface for Stockpile Volumes",
  "description": "Pick between a fitted plane, a prior terrain model, a fixed contractual level and a picked toe triangulation for a stockpile volume, then freeze the choice so a monitoring series stays comparable.",
  "step": [
    {"@type": "HowToStep", "name": "Recognise the base as an assumption", "text": "The drone never saw the ground under the pile, so every base is a statement about what would be there if the material were removed."},
    {"@type": "HowToStep", "name": "Run a base sensitivity test", "text": "Compute the volume under all four candidate bases once per site; a spread under two percent means the choice is immaterial there."},
    {"@type": "HowToStep", "name": "Freeze the chosen base in the site configuration", "text": "Store the plane coefficients or the prior raster reference so later surveys reuse them instead of re-deriving a base that moves with the pile."},
    {"@type": "HowToStep", "name": "Name the assumption in the deliverable", "text": "Where the sensitivity is large, the base assumption is the headline caveat on the number and belongs in the report, not the metadata."}
  ]
}
</script>
