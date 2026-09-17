---
title: "Fixing Visible Seamlines and Colour Banding"
description: "Diagnose which of the four causes is producing a visible seam or a bright stripe in an orthomosaic, then apply the correction that actually reaches it rather than the one that is easiest to run."
slug: fixing-visible-seamlines-and-colour-banding
type: howto
breadcrumb: "Seams & Banding"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Fixing Visible Seamlines and Colour Banding

Two defects get reported with the same words. A **seamline** is a sharp edge where the mosaic switched from one image to another — it follows a footprint boundary and stops abruptly. **Banding** is a broad stripe of different brightness, usually the width of a flight line, with soft edges.

They have different causes and different fixes, and applying the seamline fix to a banding problem is the most common wasted afternoon in mosaic work. This page is the diagnostic path from symptom to correction, within [orthomosaic radiometry and seamline control](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/).

## Telling them apart

Three questions settle it in under a minute.

**Is the edge sharp or soft?** A one-pixel transition is a seamline. A gradient over tens of metres is banding or a hotspot.

**Does the defect follow a flight line?** A stripe the width and orientation of one pass is banding, caused by that line being flown under different light or with a different exposure. A defect that zigzags along image footprints is seamlines.

**Does it repeat at a regular interval?** A bright blob in the middle of every image footprint is the hotspot — real bidirectional reflectance, not an error. It will not respond to any per-image gain because it varies *within* each image.

<svg viewBox="0 0 880 420" role="img" aria-labelledby="fx1-t fx1-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fx1-t">Three mosaic defects distinguished by shape and extent</title>
  <desc id="fx1-d">Three panels. The left panel shows a seamline: a sharp zigzag edge following image footprint boundaries, with the note that the transition is one pixel wide. The middle panel shows banding: a broad soft-edged stripe the width and orientation of one flight line, with the note that its edges are gradients tens of metres across. The right panel shows hotspot: a repeating bright blob at the same position within every image footprint, with the note that it varies within each image and so no per-image gain can reach it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="420" fill="var(--surface)"/>
  <text x="160" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">seamline</text>
  <rect x="40" y="56" width="240" height="220" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <path d="M40 56 L110 56 L110 116 L170 116 L170 186 L120 186 L120 276 L40 276 Z" fill="var(--primary)" opacity="0.16"/>
  <path d="M110 56 L110 116 L170 116 L170 186 L120 186 L120 276" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="160" y="300" text-anchor="middle" font-size="11" fill="var(--text-soft)">sharp: one-pixel transition</text>
  <text x="160" y="320" text-anchor="middle" font-size="11" fill="var(--text-soft)">follows footprint boundaries</text>
  <text x="440" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">banding</text>
  <rect x="320" y="56" width="240" height="220" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <defs>
    <linearGradient id="bandg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--accent-gold)" stop-opacity="0"/>
      <stop offset="45%" stop-color="var(--accent-gold)" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="var(--accent-gold)" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect x="320" y="110" width="240" height="112" fill="url(#bandg)"/>
  <text x="440" y="300" text-anchor="middle" font-size="11" fill="var(--text-soft)">soft: gradient over tens of metres</text>
  <text x="440" y="320" text-anchor="middle" font-size="11" fill="var(--text-soft)">one flight line wide</text>
  <text x="720" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-violet)">hotspot</text>
  <rect x="600" y="56" width="240" height="220" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <defs>
    <radialGradient id="hotg"><stop offset="0%" stop-color="var(--accent-violet)" stop-opacity="0.55"/><stop offset="100%" stop-color="var(--accent-violet)" stop-opacity="0"/></radialGradient>
  </defs>
  <circle cx="660" cy="106" r="34" fill="url(#hotg)"/>
  <circle cx="780" cy="106" r="34" fill="url(#hotg)"/>
  <circle cx="660" cy="226" r="34" fill="url(#hotg)"/>
  <circle cx="780" cy="226" r="34" fill="url(#hotg)"/>
  <text x="720" y="300" text-anchor="middle" font-size="11" fill="var(--text-soft)">repeats within every footprint</text>
  <text x="720" y="320" text-anchor="middle" font-size="11" fill="var(--text-soft)">no per-image gain can reach it</text>
  <text x="440" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Sharp or soft, follows footprints or flight lines, repeats or not — three questions settle it.</text>
</svg>

*Figure 1 — Three defects that get reported with the same sentence.*

## Minimal reproducible solution

Classification can be automated. Measuring how sharp the transition is, and whether the defect aligns with footprints or flight lines, turns a subjective call into a number.

```python
import numpy as np
import rasterio
from scipy import ndimage


def classify_defect(mosaic_path: str, *, band: int = 1,
                    sharp_threshold: float = 4.0) -> dict:
    """Separate sharp edges from broad gradients in a mosaic.

    The ratio of high-frequency to low-frequency variation is the whole test.
    Seamlines put their energy at the pixel scale; banding and hotspot put
    theirs at scales of hundreds of pixels, where a smoothing filter leaves it
    untouched.
    """
    with rasterio.open(mosaic_path) as src:
        img = src.read(band, masked=True).astype("float32")

    filled = img.filled(float(img.mean()))
    smooth = ndimage.uniform_filter(filled, size=129)
    high = filled - smooth

    high_energy = float(np.std(high[~img.mask]))
    low_energy = float(np.std(smooth[~img.mask]))

    return {
        "high_frequency_sd": high_energy,
        "low_frequency_sd": low_energy,
        "ratio": high_energy / low_energy if low_energy else float("inf"),
        "likely": ("seamlines" if high_energy / max(low_energy, 1e-6) > 1.0
                   else "banding or hotspot"),
        "sharp_edges_present": high_energy > sharp_threshold,
    }
```

The threshold is scene-dependent — a mosaic of uniform grass has almost no legitimate high-frequency content, while one of a construction site has a great deal. Run it on a known-good mosaic from the same site first to calibrate what "normal" looks like.

## Fixing seamlines

A seamline that is visible has one of two causes, and they need opposite responses.

**The images genuinely differ.** The balance step failed or was skipped. Feathering here is cosmetic — it converts a sharp edge into a soft one, which remains visible against uniform ground. Fix the balance and re-mosaic.

**The images match but the cut is in the wrong place.** A straight cut across an open field shows even a one-digital-number difference. Re-route the seamline along image content, as described on the topic page, and the same difference becomes invisible.

```python
def diagnose_seam(step_magnitude: float, image_difference: float) -> str:
    """Which seamline fix applies?

    A seam whose step is close to the underlying image difference is a routing
    problem — the cut is simply in a visible place. A step much larger than the
    typical difference means the two images disagree locally, which routing
    cannot fix.
    """
    if image_difference < 1.5:
        return "re-route: images match, the cut is in the wrong place"
    if step_magnitude > 2.5 * image_difference:
        return "local disagreement — check for a shadow or a bad frame"
    return "re-balance: the images genuinely differ across the block"
```

## Fixing banding

Banding along a flight line means that line was captured under different conditions from its neighbours. Three responses, in increasing order of cost.

**Re-run the gain solve including that line.** If the line was excluded — often because its overlaps were below the minimum pixel threshold — it kept its own exposure while everything else moved.

**Weight the solve toward cross-line pairs.** Pairs within a line constrain very little, because those images already share conditions. The pairs that matter are the sideways ones between adjacent lines, and a solve dominated by along-line pairs is under-constrained in exactly the direction the banding runs.

**Re-fly the line.** If it was flown through a different cloud regime, no correction recovers the shadow detail that was never captured. This is the honest answer more often than people like.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="fx2-t fx2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fx2-t">Why cross-line overlap pairs constrain a gain solve and along-line pairs do not</title>
  <desc id="fx2-d">Three parallel flight lines are drawn with their image footprints. Overlap pairs within a single line are marked as weakly constraining, because those frames were captured seconds apart under identical conditions. Overlap pairs between adjacent lines are marked as strongly constraining, because those frames were captured minutes apart under conditions that may differ, which is precisely the difference the solve needs to estimate. A note states that a solve dominated by along-line pairs is under-constrained in the direction the banding runs.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g fill="var(--primary)" opacity="0.18">
    <rect x="90" y="70" width="90" height="60" rx="4"/><rect x="200" y="70" width="90" height="60" rx="4"/>
    <rect x="310" y="70" width="90" height="60" rx="4"/><rect x="420" y="70" width="90" height="60" rx="4"/>
    <rect x="90" y="160" width="90" height="60" rx="4"/><rect x="200" y="160" width="90" height="60" rx="4"/>
    <rect x="310" y="160" width="90" height="60" rx="4"/><rect x="420" y="160" width="90" height="60" rx="4"/>
    <rect x="90" y="250" width="90" height="60" rx="4"/><rect x="200" y="250" width="90" height="60" rx="4"/>
    <rect x="310" y="250" width="90" height="60" rx="4"/><rect x="420" y="250" width="90" height="60" rx="4"/>
  </g>
  <line x1="180" y1="100" x2="200" y2="100" stroke="var(--muted)" stroke-width="4"/>
  <line x1="290" y1="100" x2="310" y2="100" stroke="var(--muted)" stroke-width="4"/>
  <line x1="400" y1="100" x2="420" y2="100" stroke="var(--muted)" stroke-width="4"/>
  <line x1="145" y1="130" x2="145" y2="160" stroke="var(--accent-green)" stroke-width="4"/>
  <line x1="255" y1="130" x2="255" y2="160" stroke="var(--accent-green)" stroke-width="4"/>
  <line x1="365" y1="220" x2="365" y2="250" stroke="var(--accent-green)" stroke-width="4"/>
  <line x1="465" y1="220" x2="465" y2="250" stroke="var(--accent-green)" stroke-width="4"/>
  <text x="560" y="96" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--muted)">along-line pairs</text>
  <text x="560" y="118" text-anchor="start" font-size="11" fill="var(--text-soft)">seconds apart, identical light —</text>
  <text x="560" y="136" text-anchor="start" font-size="11" fill="var(--text-soft)">weakly constraining</text>
  <text x="560" y="196" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">cross-line pairs</text>
  <text x="560" y="218" text-anchor="start" font-size="11" fill="var(--text-soft)">minutes apart, light may differ —</text>
  <text x="560" y="236" text-anchor="start" font-size="11" fill="var(--text-soft)">strongly constraining</text>
  <text x="430" y="350" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A solve dominated by along-line pairs is under-constrained exactly where banding runs.</text>
</svg>

*Figure 2 — The pairs that matter are the sideways ones.*

## Living with the hotspot

The third defect is the one with no clean fix, and recognising that early saves a great deal of time. The hotspot is the bright region where the view direction is close to the anti-solar direction — the ground really does reflect more light back toward the camera there, and every frame shows it at roughly the same place relative to its own centre.

Because it varies *within* each image, no per-image gain touches it. Because it sits at the same relative position in every frame, it repeats across the mosaic at the frame spacing, which is exactly the pattern that makes a mosaic look quilted even after the balance is perfect.

Three responses are available, and only one of them is cheap.

**Crop each frame harder.** Using only the central portion of each image discards the parts of the field of view where the effect is strongest. This requires overlap to spare — around 80% forward and 70% side — but it needs no modelling at all and it is the approach most survey pipelines should reach for first.

**Model it.** A bidirectional reflectance model, fitted per surface type against view and sun geometry, can remove the effect properly. It is the right answer for multispectral work, where the reflectance values themselves are the deliverable, and usually overkill for an RGB mosaic that just needs to look consistent.

**Fly when it is weakest.** The hotspot is most pronounced with a low sun and least pronounced under overcast, where the illumination is close to uniform from every direction. An overcast day that looks disappointing to the pilot produces a noticeably more even mosaic.

```python
def hotspot_severity(frame_means: np.ndarray, centre_means: np.ndarray) -> dict:
    """Compare full-frame brightness with central-crop brightness per image.

    A consistent positive difference across the survey means the discarded
    margins really were brighter, which both confirms the hotspot and estimates
    how much cropping would gain.
    """
    delta = centre_means - frame_means
    return {
        "mean_delta_dn": float(delta.mean()),
        "consistent": bool((delta > 0).mean() > 0.8),
        # Above a couple of DN, cropping is worth the overlap it costs.
        "cropping_worthwhile": float(delta.mean()) > 2.0,
    }
```

<svg viewBox="0 0 880 310" role="img" aria-labelledby="fixmatch-t fixmatch-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fixmatch-t">Matching the fix to the defect, and the mismatches that waste a day</title>
  <desc id="fixmatch-d">Two columns. The correct pairings column lists feathering or re-routing for a sharp seamline, a block gain solve weighted to cross-line pairs for banding along a flight line, and harder cropping or a reflectance model for the repeating hotspot. The wasted effort column lists feathering applied to banding, which changes nothing because the defect is far wider than any blend zone, a gain solve applied to a hotspot, which chases an effect that varies within each frame rather than between frames, and a global contrast stretch applied to any of them, which shifts everything and hides nothing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">the fix reaches the defect</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">seamline → re-route, then feather</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">banding → gain solve, cross-line weighted</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">hotspot → crop harder, or model it</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)"></text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">the fix cannot reach it</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">feathering applied to banding</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">a gain solve applied to the hotspot</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">a global stretch applied to any of them</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">each leaves the defect exactly where it was</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Classify before correcting. The three defects respond to three different things.</text>
</svg>

*Figure 3 — Three fixes, three defects, and six ways to pair them wrongly.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Feathering applied to a banding problem | Nothing changes | Fix the gain solve instead |
| Straight seam over uniform ground | Highly visible | Re-route along content |
| Seam step ≫ image difference | Local disagreement | Find the bad frame |
| One line excluded from the solve | That line bands | Lower the overlap threshold |
| Only along-line pairs used | Solve under-constrained | Weight cross-line pairs |
| Hotspot mistaken for banding | Gains chase a real effect | Model it, or crop each frame harder |
| Defect only visible zoomed out | Overview artefact | Check at native resolution |
| Cloud shadow crossed a line | Detail never captured | Re-fly that line |

## Verification snippet

```python
def confirm_fix(before: dict, after: dict, *, defect: str) -> dict:
    """Confirm the correction reached the defect it was aimed at.

    Checking the wrong statistic is how a fix gets declared successful without
    changing anything visible: a seamline correction moves high-frequency
    energy, a banding correction moves low-frequency energy, and each leaves
    the other largely alone.
    """
    key = "high_frequency_sd" if defect == "seamlines" else "low_frequency_sd"
    other = "low_frequency_sd" if defect == "seamlines" else "high_frequency_sd"
    reduction = (before[key] - after[key]) / before[key] if before[key] else 0.0
    collateral = abs(after[other] - before[other]) / max(before[other], 1e-6)
    return {
        "targeted_reduction": float(reduction),
        "collateral_change": float(collateral),
        "ok": reduction > 0.4 and collateral < 0.25,
    }
```

## When to escalate

- **Neither statistic moves.** The defect is probably in the source imagery — motion blur, a dirty lens, a partly failed sensor — and no mosaicking parameter will reach it.
- **Every fix trades one defect for another.** The overlap is too low to give the seamline search anywhere good to route. Increase side overlap on the next flight.
- **The client sees it and the statistics do not.** Trust the client. Find where they are looking, measure there, and adjust the thresholds rather than the perception.

## Related

- [Orthomosaic Radiometry and Seamline Control](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/)
- [Colour Balancing Images Before Mosaicking](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/colour-balancing-images-before-mosaicking/)
- [Choosing Blending Modes for Orthomosaic Quality](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/choosing-blending-modes-for-orthomosaic-quality/)

← [Orthomosaic Radiometry and Seamline Control](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Visible Seamlines and Colour Banding",
  "description": "Distinguish sharp seamlines from broad banding and from the bidirectional hotspot, then apply the correction that reaches each rather than the one that is easiest to run.",
  "step": [
    {"@type": "HowToStep", "name": "Classify the defect by sharpness and extent", "text": "A one-pixel transition following footprints is a seamline; a soft stripe the width of a flight line is banding; a bright blob repeating within every footprint is the hotspot."},
    {"@type": "HowToStep", "name": "Measure high- against low-frequency energy", "text": "Seamlines put their energy at the pixel scale, banding at scales of hundreds of pixels, so the ratio after a large smoothing filter separates them."},
    {"@type": "HowToStep", "name": "Re-route or re-balance a seamline", "text": "A step close to the underlying image difference is a routing problem; a step much larger than it means the images genuinely disagree and routing cannot help."},
    {"@type": "HowToStep", "name": "Weight the gain solve toward cross-line pairs", "text": "Along-line pairs were captured seconds apart under identical light and constrain almost nothing in the direction banding runs."},
    {"@type": "HowToStep", "name": "Confirm the fix reached the defect", "text": "A seamline correction should move high-frequency energy and leave low-frequency energy alone; checking the wrong statistic declares success without visible change."}
  ]
}
</script>
