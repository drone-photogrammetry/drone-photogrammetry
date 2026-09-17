---
title: "Choosing Blending Modes for Orthomosaic Quality"
description: "Feathering, multi-band blending and hard-cut mosaicking trade sharpness against seam visibility in different ways. The right choice depends on what the mosaic is for, not on which looks best at full extent."
slug: choosing-blending-modes-for-orthomosaic-quality
type: howto
breadcrumb: "Blending Modes"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Choosing Blending Modes for Orthomosaic Quality

Every mosaicking tool offers a blending choice, and the default is usually feathering because it makes the fewest people complain. For a survey deliverable that is not the same thing as being correct: blending trades measurable sharpness for a less visible seam, and on a mosaic that will be digitised against, that trade can be the wrong way round.

This page sets out what each mode does to the pixels, what it costs, and which deliverable each suits. It belongs to [orthomosaic radiometry and seamline control](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/).

## The three modes

**Hard cut.** Every output pixel comes from exactly one source image. Nothing is averaged, so nothing is blurred. Every residual difference appears as a sharp step along the seamline.

**Feathering.** Within a transition zone either side of the seamline, output pixels are a weighted average of the two sources, with the weight running smoothly from one to the other. The step becomes a gradient. Any misregistration between the two images becomes a double image across that zone.

**Multi-band blending.** The images are decomposed into frequency bands. Low frequencies — the broad brightness differences — are blended over a wide zone; high frequencies — the detail — are blended over a very narrow one, or taken from a single source. The brightness step disappears without the detail smearing.

<svg viewBox="0 0 880 430" role="img" aria-labelledby="bm1-t bm1-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bm1-t">What each blending mode does to a brightness step and to image detail</title>
  <desc id="bm1-d">Three columns compare the modes on two rows. On the brightness row, hard cut leaves a sharp step, feathering converts it to a smooth ramp across the transition zone, and multi-band blending removes it over a wide zone. On the detail row, hard cut preserves detail fully with a visible discontinuity, feathering smears detail across the whole transition zone producing a double image where registration is imperfect, and multi-band blending preserves detail because high frequencies are blended over a very narrow zone or taken from one source only.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="430" fill="var(--surface)"/>
  <text x="180" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">hard cut</text>
  <text x="440" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">feathering</text>
  <text x="700" y="42" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">multi-band</text>
  <text x="60" y="108" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text-soft)">brightness across the seam</text>
  <polyline points="70,180 175,180 175,132 290,132" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <polyline points="330,180 415,180 465,132 550,132" fill="none" stroke="var(--accent-gold)" stroke-width="2.8"/>
  <polyline points="590,178 640,176 700,150 760,134 810,132" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="180" y="208" text-anchor="middle" font-size="10.5" fill="var(--text-soft)">sharp step</text>
  <text x="440" y="208" text-anchor="middle" font-size="10.5" fill="var(--text-soft)">ramp across the zone</text>
  <text x="700" y="208" text-anchor="middle" font-size="10.5" fill="var(--text-soft)">removed over a wide zone</text>
  <text x="60" y="264" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text-soft)">detail across the seam</text>
  <rect x="70" y="288" width="220" height="56" rx="6" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="180" y="312" text-anchor="middle" font-size="11" fill="var(--text)">fully preserved,</text>
  <text x="180" y="330" text-anchor="middle" font-size="11" fill="var(--text)">discontinuity visible</text>
  <rect x="330" y="288" width="220" height="56" rx="6" fill="var(--accent-red)" opacity="0.2" stroke="var(--accent-red)" stroke-width="1.5"/>
  <text x="440" y="312" text-anchor="middle" font-size="11" fill="var(--text)">smeared across the zone,</text>
  <text x="440" y="330" text-anchor="middle" font-size="11" fill="var(--text)">doubling if misregistered</text>
  <rect x="590" y="288" width="220" height="56" rx="6" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="700" y="312" text-anchor="middle" font-size="11" fill="var(--text)">preserved: high frequencies</text>
  <text x="700" y="330" text-anchor="middle" font-size="11" fill="var(--text)">blended narrowly or not at all</text>
  <text x="440" y="392" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Multi-band separates the two problems and solves each at its own scale.</text>
</svg>

*Figure 1 — The same seam, three treatments.*

## Minimal reproducible solution

Feathering is a weight computed from distance to the seam, and the distance transform does all the work.

```python
import numpy as np
from scipy import ndimage


def feather_weights(mask_a: np.ndarray, mask_b: np.ndarray,
                    *, width: int = 48) -> np.ndarray:
    """Blend weight for image A, running 1 → 0 across the transition zone.

    Distance to the other image's exclusive area is a better driver than
    distance to the seamline itself: it degrades gracefully where the overlap
    is narrower than the requested width, rather than producing a truncated
    ramp with a residual step at its end.
    """
    only_b = mask_b & ~mask_a
    distance = ndimage.distance_transform_edt(~only_b).astype("float32")
    weight = np.clip(distance / float(width), 0.0, 1.0)
    weight[~mask_a] = 0.0
    return weight


def feather_blend(img_a: np.ndarray, img_b: np.ndarray,
                  mask_a: np.ndarray, mask_b: np.ndarray,
                  *, width: int = 48) -> np.ndarray:
    """Weighted average of two co-registered images across their overlap."""
    wa = feather_weights(mask_a, mask_b, width=width)
    wb = feather_weights(mask_b, mask_a, width=width)
    total = wa + wb
    total[total == 0] = 1.0
    return (img_a.astype("float32") * wa + img_b.astype("float32") * wb) / total
```

The `width` parameter is the whole decision. It should be wide enough that the brightness step is spread below visibility and narrow enough that misregistration does not become a visible double image — which is a real tension, and multi-band blending exists precisely because the two requirements pull in opposite directions.

## Choosing by deliverable

The right mode follows from what the mosaic is for.

**Digitising and measurement.** Hard cut, with well-routed seamlines. Any averaging displaces edges slightly, and an operator digitising a kerb line against a feathered mosaic is tracing a compromise between two views of it. Sharpness is the product; a visible seam along a hedge is an acceptable price.

**Visual presentation and web maps.** Multi-band, or feathering if multi-band is unavailable. The mosaic will be viewed at reduced scale by people who will judge it on appearance, and the sub-pixel displacement is irrelevant to that use.

**Change detection between epochs.** Hard cut, and the same seamlines each time if at all possible. Blending introduces an epoch-specific smoothing that a difference operation will read as change, which is the most insidious error on this page because it looks like a result.

**Input to automated analysis.** Depends on the analysis. Anything that thresholds or classifies on texture is disturbed by feathering; anything that works on broad radiometry is disturbed by hard cuts.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="bm2-t bm2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bm2-t">Blending mode selected by what the mosaic is for</title>
  <desc id="bm2-d">Four deliverable types each map to a recommended mode. Digitising and measurement maps to hard cut with well-routed seamlines, because averaging displaces edges. Visual presentation and web maps map to multi-band blending, or feathering where multi-band is unavailable. Change detection between epochs maps to hard cut with identical seamlines across epochs, because blending introduces an epoch-specific smoothing that differencing reads as change. Automated analysis maps to a conditional answer depending on whether the analysis works on texture or on broad radiometry.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="60" y="54" width="740" height="70" rx="9" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="96" y="82" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">digitising &amp; measurement → hard cut</text>
  <text x="96" y="106" text-anchor="start" font-size="11.5" fill="var(--text)">averaging displaces edges; an operator should trace one view, not a compromise</text>
  <rect x="60" y="138" width="740" height="70" rx="9" fill="var(--primary)" opacity="0.2" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="96" y="166" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">presentation &amp; web maps → multi-band</text>
  <text x="96" y="190" text-anchor="start" font-size="11.5" fill="var(--text)">judged on appearance at reduced scale; sub-pixel displacement is irrelevant</text>
  <rect x="60" y="222" width="740" height="70" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="96" y="250" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">change detection → hard cut, identical seamlines each epoch</text>
  <text x="96" y="274" text-anchor="start" font-size="11.5" fill="var(--text)">blending adds epoch-specific smoothing that differencing reads as change</text>
  <rect x="60" y="306" width="740" height="70" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="96" y="334" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">automated analysis → depends on the analysis</text>
  <text x="96" y="358" text-anchor="start" font-size="11.5" fill="var(--text)">texture methods dislike feathering; broad-radiometry methods dislike hard cuts</text>
</svg>

*Figure 2 — The deliverable decides, not the appearance at full extent.*

## Implementing multi-band blending

The idea behind multi-band blending is that the two requirements pulling against each other — a wide zone for brightness, a narrow one for detail — apply to different parts of the signal, so they can be satisfied separately and recombined.

Decompose each image into a small pyramid of frequency bands. The coarsest band holds the broad brightness differences; the finest holds edges and texture. Blend each band with a zone width proportional to that band's scale, then sum the results. The brightness difference is spread over hundreds of pixels while edges are handed over across two or three.

```python
def gaussian_pyramid(img: np.ndarray, levels: int = 5) -> list[np.ndarray]:
    """Successively smoothed copies, each at half the previous detail scale."""
    out = [img.astype("float32")]
    for _ in range(levels - 1):
        out.append(ndimage.gaussian_filter(out[-1], sigma=2.0))
    return out


def laplacian_pyramid(img: np.ndarray, levels: int = 5) -> list[np.ndarray]:
    """Difference of successive smoothings, plus the smoothest residual.

    Each level holds the detail present at one scale and absent at the next,
    which is exactly the decomposition the blend needs: the finest level is
    edges, the coarsest residual is broad brightness.
    """
    g = gaussian_pyramid(img, levels)
    return [g[i] - g[i + 1] for i in range(levels - 1)] + [g[-1]]


def multiband_blend(img_a: np.ndarray, img_b: np.ndarray,
                    mask_a: np.ndarray, mask_b: np.ndarray,
                    *, levels: int = 5, base_width: int = 6) -> np.ndarray:
    """Blend each frequency band with a zone sized to that band's scale.

    Width doubles per level, so the finest band hands over across a handful of
    pixels and the coarsest across a few hundred — which is the entire trick.
    """
    la = laplacian_pyramid(img_a, levels)
    lb = laplacian_pyramid(img_b, levels)

    out = np.zeros_like(la[0])
    for level in range(levels):
        width = base_width * (2 ** level)
        wa = feather_weights(mask_a, mask_b, width=width)
        wb = feather_weights(mask_b, mask_a, width=width)
        total = wa + wb
        total[total == 0] = 1.0
        out += (la[level] * wa + lb[level] * wb) / total
    return out
```

Five levels with a base width of six pixels gives a finest-band handover of six pixels and a coarsest of ninety-six, which suits typical survey ground sample distances of two to five centimetres. On a coarser mosaic — say, a 15 cm product — halve the level count, because the fine bands hold little beyond noise at that resolution and blending them wastes memory for no visible gain.

The memory cost is real: five levels of float32 for two images is ten times the working set of a hard cut. On large mosaics this is the reason to process by tile, with a halo at least as wide as the coarsest band's blend zone so that no tile boundary falls inside an active transition.

<svg viewBox="0 0 880 372" role="img" aria-labelledby="blendcost-t blendcost-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="blendcost-t">The cost each blending mode imposes, stated as a measurement</title>
  <desc id="blendcost-d">Three rows. A hard cut costs nothing in sharpness and costs a step of whatever the residual radiometric difference is, measured in digital numbers across the seam. Feathering costs sharpness across the transition zone, measurable as a reduction in gradient energy inside the zone, and reduces the step to that difference divided by the zone width. Multi-band blending costs memory and processing time roughly proportional to the level count, and costs sharpness only within the finest band's narrow zone, which is a handful of pixels.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">hard cut</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">no sharpness cost; a step of the full residual difference</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">feathering</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">gradient energy lost across the zone; the step spread over its width</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">multi-band</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">memory and time by level count; sharpness lost over a handful of pixels</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Each cost is measurable, which means the choice can be argued from numbers rather than taste.</text>
</svg>

*Figure 3 — Three modes, three measurable costs.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Feathering a measurement mosaic | Edges displaced | Hard cut instead |
| Wide feather, poor registration | Visible doubling | Narrow the zone or fix alignment |
| Narrow feather, big step | Step merely blurred | Fix the balance, not the blend |
| Feather wider than the overlap | Truncated ramp, residual step | Drive weights from distance, not seam |
| Blending across epochs | Smoothing read as change | Hard cut, consistent seamlines |
| Multi-band on a huge mosaic | Memory pressure | Process by tile with a halo |
| Blending over a building | Double roof | Exclude tall areas from the zone |
| Nodata inside the zone | Weights collapse | Guard the zero-weight case |

## Verification snippet

```python
def sharpness_cost(hard_cut: np.ndarray, blended: np.ndarray,
                   seam_zone: np.ndarray) -> dict:
    """How much detail did blending cost, measured inside the zone only?

    Comparing over the whole mosaic dilutes the effect into invisibility: the
    zone is a small fraction of the area, so a severe local smear barely moves
    a global statistic.
    """
    def energy(a):
        gy, gx = np.gradient(a.astype("float32"))
        return float(np.hypot(gx, gy)[seam_zone].mean())

    before, after = energy(hard_cut), energy(blended)
    return {
        "gradient_before": before,
        "gradient_after": after,
        "detail_retained": after / before if before else 1.0,
        # Below about 0.85, the blend is costing real sharpness where an
        # operator will be digitising.
        "acceptable_for_measurement": (after / before if before else 1.0) > 0.85,
    }
```

## When to escalate

- **No blend width works.** The images are misaligned. Fix the reconstruction; blending cannot hide a registration error, only spread it.
- **Multi-band exhausts memory.** Tile the mosaic with a halo at least as wide as the widest blend zone, and blend each tile independently.
- **Two deliverables want different modes.** Produce both. Mosaicking is cheap next to reconstruction, and a measurement mosaic and a presentation mosaic from the same project is a routine deliverable pair.

## Related

- [Orthomosaic Radiometry and Seamline Control](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/)
- [Fixing Visible Seamlines and Colour Banding](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/fixing-visible-seamlines-and-colour-banding/)
- [Removing Moving Objects and Ghosting from Mosaics](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/removing-moving-objects-and-ghosting-from-mosaics/)

← [Orthomosaic Radiometry and Seamline Control](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Choosing Blending Modes for Orthomosaic Quality",
  "description": "Compare hard-cut, feathered and multi-band mosaicking, and select the mode by what the mosaic is for rather than by how it looks at full extent.",
  "step": [
    {"@type": "HowToStep", "name": "Understand what each mode costs", "text": "Hard cut preserves detail and shows a step; feathering spreads the step and smears detail; multi-band blends low frequencies widely and high frequencies narrowly."},
    {"@type": "HowToStep", "name": "Drive feather weights from distance, not the seam", "text": "Distance to the other image's exclusive area degrades gracefully where the overlap is narrower than the requested blend width."},
    {"@type": "HowToStep", "name": "Choose by deliverable", "text": "Hard cut for digitising and for change detection, multi-band for presentation, and a conditional answer for automated analysis."},
    {"@type": "HowToStep", "name": "Keep seamlines consistent across epochs", "text": "Blending introduces an epoch-specific smoothing that a difference operation reads as real change."},
    {"@type": "HowToStep", "name": "Measure the sharpness cost inside the zone", "text": "The blend zone is a small fraction of the mosaic, so a global sharpness statistic dilutes a severe local smear into invisibility."}
  ]
}
</script>
