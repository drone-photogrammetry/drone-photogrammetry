---
title: "Fixing Texture Seams and Baking Artifacts"
description: "Visible joins, colour steps at patch boundaries and smeared geometry all come from the baking stage. Gutters, view selection, exposure normalisation and the checks that catch each one."
slug: fixing-texture-seams-and-baking-artifacts
type: howto
breadcrumb: "Texture Seams"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Fixing Texture Seams and Baking Artifacts

The model geometry is clean and the texture is a patchwork. Straight lines of colour cut across otherwise uniform tarmac. One wall of a building is noticeably brighter than the wall beside it. At medium zoom, thin bright lines appear along edges that are not there at full resolution. All three are baking faults, and all three have a specific cause.

The stage is the one described in [mesh and texture generation automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/), where the mesh is unwrapped into an atlas and each texel is filled with colour sampled from the source photographs. Every artefact below comes from a decision made in that fill.

## The four faults and what produces each

**Mip bleed.** Thin bright or dark lines appearing only at reduced zoom. The atlas packer placed two patches with no padding between them, and the renderer's mip-map levels average across the boundary. The full-resolution texture is perfect; every level below it is not.

**Exposure steps.** A visible change of brightness along a patch boundary. Two adjacent patches were textured from photographs taken at different exposures — which, on a flight with automatic exposure over varying ground, is most pairs of photographs.

**Smear.** A stretched, low-detail region, usually on a vertical or steeply sloping surface. The patch was textured from a photograph that saw the surface almost edge-on, so a few source pixels were stretched across many texels.

**Ghosting.** Doubled or blurred features where a moving object — a vehicle, a person, a shadow edge — appeared in one source image and not another, and the blend averaged them.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="fault-t fault-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fault-t">Four texture faults, their appearance and their cause</title>
  <desc id="fault-d">Four labelled panels. Mip bleed appears as thin bright lines along patch edges at reduced zoom and is caused by zero padding in the atlas. Exposure steps appear as a brightness change along a patch boundary and are caused by adjacent patches sampled from differently exposed photographs. Smear appears as a stretched low-detail region and is caused by texturing a surface from an oblique view. Ghosting appears as doubled features and is caused by blending images in which a moving object differed. Each panel names its fix: gutter padding, exposure normalisation, view-angle rejection and median rather than mean blending.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <rect x="40" y="50" width="180" height="150" rx="9" fill="var(--surface-2)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <line x1="60" y1="96" x2="200" y2="96" stroke="var(--accent-gold)" stroke-width="3"/>
  <line x1="60" y1="140" x2="200" y2="140" stroke="var(--accent-gold)" stroke-width="3"/>
  <text x="130" y="80" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">mip bleed</text>
  <text x="130" y="170" text-anchor="middle" font-size="11" fill="var(--text)">zero gutter</text>
  <text x="130" y="188" text-anchor="middle" font-size="11" fill="var(--accent-green)">fix: 4 px padding</text>
  <rect x="240" y="50" width="180" height="150" rx="9" fill="var(--surface-2)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <rect x="260" y="92" width="70" height="60" fill="var(--surface-3)"/>
  <rect x="330" y="92" width="70" height="60" fill="var(--border-strong)" opacity="0.6"/>
  <text x="330" y="80" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">exposure step</text>
  <text x="330" y="170" text-anchor="middle" font-size="11" fill="var(--text)">auto-exposure drift</text>
  <text x="330" y="188" text-anchor="middle" font-size="11" fill="var(--accent-green)">fix: normalise per image</text>
  <rect x="440" y="50" width="180" height="150" rx="9" fill="var(--surface-2)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <g stroke="var(--border-strong)" stroke-width="2">
    <line x1="460" y1="100" x2="600" y2="100"/>
    <line x1="460" y1="112" x2="600" y2="112"/>
    <line x1="460" y1="130" x2="600" y2="130"/>
    <line x1="460" y1="152" x2="600" y2="152"/>
  </g>
  <text x="530" y="80" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">smear</text>
  <text x="530" y="176" text-anchor="middle" font-size="11" fill="var(--text)">oblique source view</text>
  <text x="530" y="194" text-anchor="middle" font-size="11" fill="var(--accent-green)">fix: reject &gt; 60°</text>
  <rect x="640" y="50" width="180" height="150" rx="9" fill="var(--surface-2)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <circle cx="710" cy="122" r="22" fill="var(--primary)" opacity="0.35"/>
  <circle cx="736" cy="122" r="22" fill="var(--primary)" opacity="0.35"/>
  <text x="730" y="80" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">ghosting</text>
  <text x="730" y="176" text-anchor="middle" font-size="11" fill="var(--text)">moving object blended</text>
  <text x="730" y="194" text-anchor="middle" font-size="11" fill="var(--accent-green)">fix: median, not mean</text>
  <text x="430" y="256" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Each fault names its own fix once you know which of the four it is.</text>
  <text x="430" y="284" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The diagnostic question is "at what zoom does it appear, and does it follow a patch edge?"</text>
  <rect x="180" y="310" width="500" height="80" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.4"/>
  <text x="430" y="338" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">follows a patch edge, only at low zoom → mip bleed</text>
  <text x="430" y="362" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">follows a patch edge, at every zoom → exposure</text>
  <text x="430" y="384" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">ignores patch edges → smear or ghosting, and the surface angle tells you which</text>
</svg>

*Figure 1 — Four faults with one diagnostic question between them.*

## Minimal reproducible solution

Exposure normalisation is the fix with the largest visible payoff, and it is a global adjustment computed from the overlap between images rather than a per-image guess.

```python
import numpy as np


def solve_exposure_gains(overlap_means: dict[tuple[int, int], tuple[float, float]],
                         n_images: int, damping: float = 0.02) -> np.ndarray:
    """Per-image multiplicative gains that make overlapping regions agree.

    overlap_means maps an image pair to the mean brightness each of the two
    measured over their shared area. Taking logs turns the multiplicative
    problem into a linear least-squares one; the damping term anchors the
    solution so it cannot drift to uniformly black or uniformly white.
    """
    rows, rhs = [], []
    for (i, j), (mi, mj) in overlap_means.items():
        if mi <= 0 or mj <= 0:
            continue
        r = np.zeros(n_images)
        r[i], r[j] = 1.0, -1.0
        rows.append(r)
        rhs.append(np.log(mj) - np.log(mi))

    for i in range(n_images):            # damping: keep gains near unity
        r = np.zeros(n_images)
        r[i] = damping
        rows.append(r)
        rhs.append(0.0)

    log_gain, *_ = np.linalg.lstsq(np.asarray(rows), np.asarray(rhs), rcond=None)
    return np.exp(log_gain)
```

Solving globally rather than pairwise is what makes the result seam-free. A pairwise correction propagates error around the flight and produces a visible gradient from one end of the site to the other; a least-squares solve distributes the disagreement everywhere and the residual per boundary becomes too small to see.

The other three fixes are single parameters. Gutters: pad the atlas by at least four pixels, which the packer will do if asked. Smear: reject source views beyond about sixty degrees from the surface normal, and fill unobserved triangles by interpolation afterward. Ghosting: blend candidate colours with a median rather than a mean, so one anomalous image is outvoted instead of averaged in.

```python
import numpy as np


def blend_texel(candidates: np.ndarray, weights: np.ndarray,
                *, use_median: bool = True) -> np.ndarray:
    """Combine colour candidates for one texel from several source images."""
    if candidates.size == 0:
        return np.array([np.nan, np.nan, np.nan])
    if use_median and len(candidates) >= 3:
        return np.median(candidates, axis=0)          # outvotes a moving object
    w = weights / max(weights.sum(), 1e-9)
    return (candidates * w[:, None]).sum(axis=0)
```

<svg viewBox="0 0 880 372" role="img" aria-labelledby="texart-t texart-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="texart-t">Three texture defects and the stage each originates in</title>
  <desc id="texart-d">Three defects are listed with their origin. A visible seam across a flat surface originates at UV chart boundaries, where two charts sampled different source images and the atlas packed them adjacently. Bleeding between charts originates at bake time, where a texel at a chart edge sampled a neighbouring chart because the padding between them was smaller than the mip chain needs. Ghosting and doubled detail originate in the geometry, where the mesh does not match the surface the images saw, so projecting several images onto it cannot agree.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">a seam across flat surface</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">UV chart boundary — two charts took different source images</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">bleeding between charts</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">bake time — padding smaller than the mip chain needs</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">ghosting and doubled detail</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">geometry — the mesh disagrees with the surface the images saw</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Only the first two are texture problems. The third is fixed in the reconstruction or not at all.</text>
</svg>

*Figure 3 — Two of these are fixed in the bake; the third is not.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Two source images per texel | Median degenerates to mean | Keep the weighted mean below three candidates |
| Uniform overcast light | Exposure solve finds gains near 1 | No harm; the solve is cheap |
| Strong directional sun | Facades differ genuinely | Do not normalise across surface orientations |
| Water surface | Every image disagrees | Mask and fill; no blend is right |
| Vehicles moving through the site | Ghosting | Median blend, and flag high-variance texels |
| Atlas above 8192 px | Some viewers refuse to load | Split into multiple atlases |
| Triangle seen by no acceptable view | Black or undefined texel | Interpolate from neighbours, record the area |
| Texture baked at 16k then downsampled | Gutters blur back together | Bake at the delivery resolution |

## Verification snippet

Two automated checks catch most of this before anyone opens a viewer.

```python
import numpy as np
from PIL import Image


def texture_quality_report(atlas_path: str, uv: np.ndarray,
                           faces: np.ndarray) -> dict:
    """Detect unfilled texels, gutter violations and suspicious variance."""
    img = np.asarray(Image.open(atlas_path).convert("RGB")).astype("float32")
    h, w, _ = img.shape

    # Unfilled texels: exactly black is the fill value used by most bakers.
    unfilled = float(np.count_nonzero((img.sum(axis=2) == 0)) / (h * w))

    # Local variance flags ghosting and smear: both raise it sharply.
    gy, gx = np.gradient(img.mean(axis=2))
    edge_energy = float(np.mean(np.hypot(gx, gy)))

    # UV coverage: a chart touching the atlas edge has no gutter.
    at_edge = float(np.mean((uv < 1e-4) | (uv > 1 - 1e-4)))

    problems = []
    if unfilled > 0.02:
        problems.append(f"{unfilled:.1%} of the atlas is unfilled")
    if at_edge > 0.001:
        problems.append("charts touch the atlas edge — no gutter, expect mip bleed")
    return {"unfilled_fraction": unfilled, "edge_energy": edge_energy,
            "uv_at_edge_fraction": at_edge, "problems": problems}
```

Tracking `edge_energy` across releases is the surprisingly useful one. It is a single number per model, it rises sharply when a bake goes wrong, and it needs no reference to compare against beyond the previous month's value on the same site.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="gut-t gut-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gut-t">Why a gutter is needed at every mip level</title>
  <desc id="gut-d">Three stacked representations of the same pair of atlas patches at successive mip levels. At full resolution the two patches are distinct and the boundary is exact. At the first reduced level, texels straddle the boundary and each averages colour from both patches. At the second reduced level the mixing spans four original texels. A parallel column shows the same patches separated by a four pixel gutter, where the averaging at every level stays inside the padding and never reaches real content.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="230" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">no gutter</text>
  <text x="640" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">4 px gutter</text>
  <g>
    <rect x="80" y="64" width="140" height="40" fill="var(--primary)" opacity="0.45"/>
    <rect x="220" y="64" width="140" height="40" fill="var(--accent-gold)" opacity="0.45"/>
    <text x="374" y="90" text-anchor="start" font-size="11" fill="var(--muted)">full res</text>
    <rect x="80" y="124" width="130" height="40" fill="var(--primary)" opacity="0.45"/>
    <rect x="210" y="124" width="20" height="40" fill="var(--accent-red)" opacity="0.6"/>
    <rect x="230" y="124" width="130" height="40" fill="var(--accent-gold)" opacity="0.45"/>
    <text x="374" y="150" text-anchor="start" font-size="11" fill="var(--muted)">mip 1</text>
    <rect x="80" y="184" width="112" height="40" fill="var(--primary)" opacity="0.45"/>
    <rect x="192" y="184" width="56" height="40" fill="var(--accent-red)" opacity="0.6"/>
    <rect x="248" y="184" width="112" height="40" fill="var(--accent-gold)" opacity="0.45"/>
    <text x="374" y="210" text-anchor="start" font-size="11" fill="var(--muted)">mip 2</text>
  </g>
  <g>
    <rect x="490" y="64" width="130" height="40" fill="var(--primary)" opacity="0.45"/>
    <rect x="620" y="64" width="20" height="40" fill="var(--surface-3)"/>
    <rect x="640" y="64" width="130" height="40" fill="var(--accent-gold)" opacity="0.45"/>
    <rect x="490" y="124" width="126" height="40" fill="var(--primary)" opacity="0.45"/>
    <rect x="616" y="124" width="28" height="40" fill="var(--surface-3)"/>
    <rect x="644" y="124" width="126" height="40" fill="var(--accent-gold)" opacity="0.45"/>
    <rect x="490" y="184" width="118" height="40" fill="var(--primary)" opacity="0.45"/>
    <rect x="608" y="184" width="44" height="40" fill="var(--surface-3)"/>
    <rect x="652" y="184" width="118" height="40" fill="var(--accent-gold)" opacity="0.45"/>
  </g>
  <text x="230" y="256" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">mixing reaches real content at every level</text>
  <text x="640" y="256" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">mixing stays inside the padding</text>
  <text x="430" y="304" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The full-resolution texture is identical in both columns.</text>
  <text x="430" y="332" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why the fault is always reported as "it looks fine until I zoom out".</text>
</svg>

*Figure 2 — One percent of the atlas spent on padding removes an artefact that no amount of re-baking will otherwise fix.*

## Preventing the faults at flight-planning time

Three of the four faults are cheaper to prevent than to fix, and the prevention happens before the drone leaves the ground.

**Lock the exposure.** Automatic exposure is the direct cause of every exposure step in the atlas. A flight flown with fixed shutter, aperture and ISO — set from a test shot over the brightest part of the site — produces images that need almost no normalisation. The cost is blown highlights over bright concrete or crushed detail in shadow, so the setting is a judgement about which part of the site matters. On a mixed site, expose for the mid-tones and accept the extremes; on a quarry, expose for the material.

**Fly obliques over anything vertical.** Smear is the symptom of a surface that only nadir imagery ever saw. A single orbit at 45° around a structure adds a few minutes to the flight and removes the fault entirely, because every facade then has a square-on observation to be textured from. Without it, no processing parameter can recover detail that was never captured at usable resolution.

**Fly when the site is quiet, and fly fast.** Ghosting is caused by things that move between overlapping frames. A site photographed over forty minutes at midday has vehicles, plant and shadows all moving through it; the same site photographed in fifteen minutes early has far fewer moving objects and shorter shadows. Where movement is unavoidable, the median blend handles it — but only if there are at least three candidate views per texel, which is another argument for the overlap discussed in [calculating optimal flight overlap for Python processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/).

Only mip bleed is genuinely a processing-side fault, and it is a one-line fix in the packer. That asymmetry is worth carrying into how a team spends its effort: a checklist item on the flight plan is worth more here than any amount of post-processing sophistication.

```python
def texture_readiness(flight: dict) -> list[str]:
    """Warnings a flight plan should raise before it is flown, for texture quality."""
    warnings = []
    if flight.get("exposure_mode") != "manual":
        warnings.append("auto-exposure: expect exposure steps at patch boundaries")
    if not flight.get("oblique_passes"):
        warnings.append("nadir only: vertical surfaces will smear")
    if flight.get("forward_overlap", 0) < 0.75:
        warnings.append("overlap below 75 %: too few candidate views for a median blend")
    if flight.get("duration_min", 0) > 30 and flight.get("site_active"):
        warnings.append("long flight over an active site: expect ghosting from plant movement")
    return warnings
```

## When to escalate

- **Seams persist after a global exposure solve.** The differences may be genuine — different surfaces under directional light really do differ — and normalising across them makes the model less accurate, not more. Restrict the solve to surfaces of similar orientation.
- **Large regions have no acceptable source view.** The flight did not cover them at a usable angle. Oblique passes are the fix, and they are a flight-planning decision, not a processing one.
- **The texture is right and the model still looks poor.** Check the geometry: a decimation that rounded the breaks, per [decimating meshes without losing breaklines](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/decimating-meshes-without-losing-breaklines/), reads as a texture problem to most viewers.

## Related

- [Mesh and Texture Generation Automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/)
- [Decimating Meshes Without Losing Breaklines](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/decimating-meshes-without-losing-breaklines/)
- [Colour Balancing Images Before Mosaicking](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/colour-balancing-images-before-mosaicking/)

← [Mesh and Texture Generation Automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Texture Seams and Baking Artifacts",
  "description": "Diagnose mip bleed, exposure steps, smear and ghosting in a baked mesh texture, fix each with gutters, a global exposure solve, view-angle rejection and median blending, and verify the atlas automatically.",
  "step": [
    {"@type": "HowToStep", "name": "Identify which of the four faults it is", "text": "Ask whether the artefact follows a patch edge and at which zoom it appears; those two answers separate all four causes."},
    {"@type": "HowToStep", "name": "Solve exposure gains globally", "text": "Fit per-image multiplicative gains by least squares over the overlaps, with a damping term, rather than correcting pairwise and propagating error around the flight."},
    {"@type": "HowToStep", "name": "Pad the atlas and reject oblique views", "text": "Four pixels of gutter removes mip bleed, and rejecting source views beyond sixty degrees removes smear."},
    {"@type": "HowToStep", "name": "Blend with a median where enough candidates exist", "text": "A median outvotes a moving object that a mean would average into a ghost."},
    {"@type": "HowToStep", "name": "Check the atlas automatically", "text": "Measure unfilled fraction, charts touching the atlas edge, and edge energy, and compare the last against the previous release on the same site."}
  ]
}
</script>
