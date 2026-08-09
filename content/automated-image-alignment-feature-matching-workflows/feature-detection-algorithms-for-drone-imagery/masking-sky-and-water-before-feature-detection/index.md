---
title: "Masking Sky and Water Before Feature Detection"
description: "Water and sky produce keypoints that move between frames because the scene itself moves. Exclude them at detection, not at matching, and build the mask from the physics rather than from a colour threshold."
slug: masking-sky-and-water-before-feature-detection
type: howto
breadcrumb: "Masking Sky and Water"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Masking Sky and Water Before Feature Detection

A coastal survey reconstructs the land correctly and puts a scatter of points twenty metres below the sea surface. An oblique flight over a reservoir produces camera poses that wander. In both cases the detector found plenty of keypoints on the water, matched a good fraction of them, and the geometry it inferred from them is nonsense — because the features it matched were sun glint and wave crests, which move between exposures.

This page excludes those regions before detection, using masks derived from what the surfaces physically do rather than from a colour range that a different day's light will break.

## Why water and sky are not merely low-texture

Sand is *hard* to match; water is *impossible* to match correctly, and the distinction changes the remedy. A sand flat has real, stationary structure that a lowered [contrast threshold](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/tuning-sift-contrast-threshold-for-low-texture-scenes/) recovers. Water has plenty of high-contrast structure and it is not attached to the ground: a wave crest photographed two seconds apart is a different wave, and specular glint moves with the observer rather than with the scene.

That produces matches which pass the ratio test — the descriptors genuinely are similar — and then pass geometric verification often enough to matter, because a set of moving points can be consistent with *some* camera geometry. The result is a small population of confident, wrong correspondences distributed over the water area, pulling the solution toward a geometry that explains them.

Sky behaves the same way for a different reason: on an oblique or corridor flight, cloud edges are strong features at effectively infinite distance, so they constrain rotation and provide no scale, and a solver that treats them as ground points produces a badly conditioned block.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="wat-t wat-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="wat-t">A stationary feature and a moving one, two seconds apart</title>
  <desc id="wat-d">Two frames of the same scene taken two seconds apart, showing a shoreline with land above and water below. On the land, a rock produces a keypoint at the same ground position in both frames, so the correspondence is correct and the ray intersection is well conditioned. On the water, a sun-glint highlight appears in both frames at positions that correspond to no fixed ground point, because the glint follows the observer; the descriptors match, the correspondence is accepted, and the triangulated point lands below the water surface at an arbitrary depth. A note states that this is a correct match of an incorrect assumption, which is why filtering after matching does not remove it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="215" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">frame at t</text>
  <path d="M50,60 H380 V170 H50 Z" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <path d="M50,170 H380 V300 H50 Z" fill="var(--primary)" opacity="0.25"/>
  <path d="M50,170 H380" stroke="var(--border-strong)" stroke-width="1.6"/>
  <text x="215" y="96" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">land</text>
  <text x="215" y="290" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">water</text>
  <circle cx="140" cy="130" r="6" fill="var(--accent-green)"/>
  <text x="140" y="116" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">rock</text>
  <circle cx="250" cy="220" r="6" fill="var(--accent-red)"/>
  <text x="250" y="206" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-red)">glint</text>
  <text x="645" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">frame at t + 2 s</text>
  <path d="M480,60 H810 V170 H480 Z" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <path d="M480,170 H810 V300 H480 Z" fill="var(--primary)" opacity="0.25"/>
  <path d="M480,170 H810" stroke="var(--border-strong)" stroke-width="1.6"/>
  <circle cx="556" cy="130" r="6" fill="var(--accent-green)"/>
  <text x="556" y="116" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">same rock</text>
  <circle cx="700" cy="248" r="6" fill="var(--accent-red)"/>
  <text x="700" y="234" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-red)">different wave</text>
  <line x1="146" y1="130" x2="550" y2="130" stroke="var(--accent-green)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <line x1="256" y1="220" x2="694" y2="248" stroke="var(--accent-red)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <text x="430" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Both correspondences pass the ratio test. One of them describes a ground point and the other does not.</text>
  <text x="430" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">This is a correct match of an incorrect assumption, which is why post-hoc outlier filtering does not reliably remove it.</text>
</svg>

*Figure 1 — The failure is not a bad match. It is a good match between two things that are not the same point in the world, and the descriptor has no way to know.*

## Minimal reproducible solution

The robust mask comes from properties water and sky have and land does not, combined so that no single cue has to carry the decision.

```python
import cv2
import numpy as np


def water_sky_mask(bgr: np.ndarray, horizon_frac: float | None = None) -> np.ndarray:
    """Return a uint8 mask: 255 where detection is allowed, 0 where excluded.

    Three cues, combined by voting, so a single unusual condition — flat light,
    turbid water, a white roof — cannot decide the outcome alone.
    """
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    h, s, v = cv2.split(hsv)

    # 1. Saturation: water and sky are far less saturated than vegetation or
    #    bare earth, and this holds across most illumination.
    low_sat = s < 60

    # 2. Local texture energy: computed over a window large enough that wave
    #    texture averages out but a field boundary does not.
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    mean = cv2.blur(gray, (31, 31))
    energy = cv2.blur((gray - mean) ** 2, (31, 31))
    smooth = energy < np.percentile(energy, 25)

    # 3. Blue dominance: both water and sky sit toward the blue end.
    b, g_, r = cv2.split(bgr.astype(np.int16))
    bluish = (b - r) > 12

    votes = low_sat.astype(np.uint8) + smooth.astype(np.uint8) + bluish.astype(np.uint8)
    excluded = votes >= 2

    if horizon_frac is not None:          # oblique frame: sky is above the horizon
        cut = int(bgr.shape[0] * horizon_frac)
        excluded[:cut, :] = True

    mask = np.where(excluded, 0, 255).astype(np.uint8)
    # Close small holes so isolated boats or rocks do not fragment the mask.
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))
    return cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
```

The voting arrangement is what makes this survive a real dataset. A colour threshold alone fails on turbid brown water; a texture threshold alone excludes fresh asphalt; a blue-channel test alone excludes a blue roof. Requiring two of three keeps each cue's failure isolated.

OpenCV detectors accept the mask directly, which is the whole point — excluding at detection rather than filtering afterwards means the descriptors are never computed and the matcher never sees them.

```python
def detect_masked(gray: np.ndarray, mask: np.ndarray, detector) -> tuple:
    """Detect only where the mask permits. Excluded regions cost nothing."""
    return detector.detectAndCompute(gray, mask)
```

## Edge-case matrix

| Scene | Cue that fails alone | Voting result |
| --- | --- | --- |
| Clear blue water | none | Excluded correctly |
| Turbid brown water | blue dominance | Excluded on saturation + texture |
| Fresh asphalt | texture | Kept — saturation and blue disagree |
| Blue metal roof | blue dominance | Kept — texture and saturation disagree |
| Water with strong glint | texture | Excluded on saturation + blue |
| Snow | saturation, texture | **Excluded** — usually correct, sometimes not |
| Shallow water over sand | blue, saturation | Kept — often correct, features are real |
| Overcast sky, oblique | blue dominance | Excluded on saturation + texture |

The snow row is the honest limitation: snow votes like water on two of three cues and is genuinely excluded. On a winter survey that is frequently the right outcome and occasionally not, and the correct response is an explicit per-project override rather than weakening the cue set for everyone.

The shallow-water row is the opposite case: over sand in clear water the bottom really is visible and stationary, the features are real, and keeping them is correct — which the voting happens to get right because the seabed is textured and reasonably saturated.

## Verification snippet

The check is that masking removed matches rather than merely pixels, and that the removed matches were the bad ones.

```python
import numpy as np


def assert_mask_improves_geometry(unmasked_inliers: np.ndarray,
                                  masked_inliers: np.ndarray,
                                  water_polygon_test) -> None:
    """Masking should remove correspondences over water and keep the rest."""
    over_water_before = int(sum(water_polygon_test(p) for p in unmasked_inliers))
    over_water_after = int(sum(water_polygon_test(p) for p in masked_inliers))
    on_land_before = len(unmasked_inliers) - over_water_before
    on_land_after = len(masked_inliers) - over_water_after

    assert over_water_after < over_water_before * 0.1, (
        f"{over_water_after} of {over_water_before} water correspondences "
        "survived — the mask is not covering the water")
    assert on_land_after >= on_land_before * 0.95, (
        f"land correspondences fell from {on_land_before} to {on_land_after} — "
        "the mask is over-eager and is excluding usable ground")
```

Asserting both directions is what stops the mask being tuned into a blunt instrument. A mask that excludes half the frame will certainly remove every water correspondence, and it will also remove the shoreline detail that ties the land block together across the bay.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="msk-t msk-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="msk-t">Two failure directions for a mask</title>
  <desc id="msk-d">Three versions of the same coastal frame. In the first, no mask is applied and correspondences are found on both land and water, including a dense set over the water that is wrong. In the second, an over-eager mask excludes the water and a wide strip of the shoreline, removing the very correspondences that connect the two sides of the bay. In the third, a correctly sized mask follows the waterline and keeps the shoreline detail, removing the water correspondences and none of the land ones. A note states that both failure directions are quantifiable, so the mask can be tuned against numbers rather than appearance.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="150" y="44" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">no mask</text>
  <path d="M40,60 H260 V190 H40 Z" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <path d="M40,190 H260 V300 H40 Z" fill="var(--primary)" opacity="0.25"/>
  <g fill="var(--accent-green)">
    <circle cx="70" cy="100" r="3.4"/><circle cx="120" cy="130" r="3.4"/><circle cx="180" cy="96" r="3.4"/><circle cx="230" cy="150" r="3.4"/><circle cx="150" cy="176" r="3.4"/>
  </g>
  <g fill="var(--accent-red)">
    <circle cx="80" cy="230" r="3.4"/><circle cx="140" cy="260" r="3.4"/><circle cx="200" cy="220" r="3.4"/><circle cx="240" cy="270" r="3.4"/><circle cx="110" cy="290" r="3.4"/>
  </g>
  <text x="150" y="326" text-anchor="middle" font-size="11" fill="var(--accent-red)">water correspondences kept</text>
  <text x="430" y="44" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">over-eager mask</text>
  <path d="M320,60 H540 V190 H320 Z" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <path d="M320,150 H540 V300 H320 Z" fill="var(--border-strong)" opacity="0.6"/>
  <g fill="var(--accent-green)">
    <circle cx="350" cy="100" r="3.4"/><circle cx="400" cy="130" r="3.4"/><circle cx="460" cy="96" r="3.4"/>
  </g>
  <text x="430" y="326" text-anchor="middle" font-size="11" fill="var(--accent-gold)">shoreline detail lost too</text>
  <text x="710" y="44" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">correct mask</text>
  <path d="M600,60 H820 V190 H600 Z" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <path d="M600,190 H820 V300 H600 Z" fill="var(--border-strong)" opacity="0.6"/>
  <g fill="var(--accent-green)">
    <circle cx="630" cy="100" r="3.4"/><circle cx="680" cy="130" r="3.4"/><circle cx="740" cy="96" r="3.4"/><circle cx="790" cy="150" r="3.4"/><circle cx="710" cy="176" r="3.4"/>
  </g>
  <text x="710" y="326" text-anchor="middle" font-size="11" fill="var(--accent-green)">land kept, water removed</text>
  <text x="430" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Both directions are measurable, so the mask can be tuned against correspondence counts rather than against how it looks.</text>
</svg>

*Figure 2 — The two ways to get a mask wrong. Only comparing counts on both sides of the waterline distinguishes an effective mask from an aggressive one.*

## When to escalate

- **The mask is correct and the reconstruction still places points under water.** Some correspondences were formed before masking — check that the mask is passed to `detectAndCompute` and not applied afterwards, since a mask used only at match time still allows the descriptors to exist and be matched from the other frame's side.
- **A coastal block splits at the waterline.** Masking removed the water and the two land areas were only connected through it. This is a flight-planning issue rather than a masking one: the survey needs a strip that crosses the water at a point where both shores are visible in the same frame.
- **Snow-covered ground is being excluded.** The voting cannot distinguish snow from water on two of its three cues. Add an explicit per-project override that disables the saturation cue for winter surveys, rather than lowering the vote threshold, which would weaken the mask everywhere.

One last operational note. Store the mask alongside the frame in the out-of-core feature store, rather than recomputing it when the matching stage runs. Masks are cheap to compute once and awkward to reproduce later — the cue thresholds may have moved, and a mask that differs between the detection run and a subsequent diagnostic run makes the diagnostic worthless. It also gives the export stage something to clip against, so the same waterline that excluded features from the reconstruction can exclude fabricated elevations from the delivered surface.

## Related

- [Feature detection algorithms for drone imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)
- [Tuning the SIFT contrast threshold for low-texture scenes](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/tuning-sift-contrast-threshold-for-low-texture-scenes/)
- [Fixing holes and voids in drone DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/)

← [Feature Detection Algorithms for Drone Imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)

<svg viewBox="0 0 860 360" role="img" aria-labelledby="vot-t vot-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="vot-t">Three cues, and what each one alone gets wrong</title>
  <desc id="vot-d">A table of three mask cues against four surfaces. Low saturation excludes water and sky correctly but also excludes fresh asphalt. Low texture energy excludes water and asphalt but also excludes a smooth roof. Blue dominance excludes water and sky but also excludes a blue metal roof. Requiring two of the three votes excludes only water and sky, because each surface that a single cue mistakes is rescued by the other two disagreeing. A note observes that snow is the exception, voting like water on two cues.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <g font-size="12" font-weight="700" fill="var(--primary-700)">
    <text x="330" y="66" text-anchor="middle">low saturation</text>
    <text x="500" y="66" text-anchor="middle">low texture</text>
    <text x="660" y="66" text-anchor="middle">blue dominant</text>
    <text x="800" y="66" text-anchor="middle">≥ 2 votes</text>
  </g>
  <line x1="40" y1="80" x2="830" y2="80" stroke="var(--border-strong)" stroke-width="1.5"/>
  <g font-size="12" font-weight="650" fill="var(--text)">
    <text x="230" y="118" text-anchor="end">water</text>
    <text x="230" y="166" text-anchor="end">sky</text>
    <text x="230" y="214" text-anchor="end">fresh asphalt</text>
    <text x="230" y="262" text-anchor="end">blue metal roof</text>
    <text x="230" y="310" text-anchor="end">snow</text>
  </g>
  <g font-size="13" font-weight="700" text-anchor="middle">
    <text x="330" y="118" fill="var(--accent-red)">yes</text><text x="500" y="118" fill="var(--accent-red)">yes</text><text x="660" y="118" fill="var(--accent-red)">yes</text><text x="800" y="118" fill="var(--accent-red)">excluded</text>
    <text x="330" y="166" fill="var(--accent-red)">yes</text><text x="500" y="166" fill="var(--accent-red)">yes</text><text x="660" y="166" fill="var(--accent-red)">yes</text><text x="800" y="166" fill="var(--accent-red)">excluded</text>
    <text x="330" y="214" fill="var(--accent-red)">yes</text><text x="500" y="214" fill="var(--accent-red)">yes</text><text x="660" y="214" fill="var(--accent-green)">no</text><text x="800" y="214" fill="var(--accent-red)">excluded</text>
    <text x="330" y="262" fill="var(--accent-green)">no</text><text x="500" y="262" fill="var(--accent-red)">yes</text><text x="660" y="262" fill="var(--accent-red)">yes</text><text x="800" y="262" fill="var(--accent-red)">excluded</text>
    <text x="330" y="310" fill="var(--accent-red)">yes</text><text x="500" y="310" fill="var(--accent-red)">yes</text><text x="660" y="310" fill="var(--accent-green)">no</text><text x="800" y="310" fill="var(--accent-gold)">excluded</text>
  </g>
  <text x="430" y="346" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Asphalt and a blue roof are excluded here too — which is why the texture window must be large enough to keep road markings and roof edges.</text>
</svg>

*Figure 3 — The cue table, including its honest failures. Two of the surfaces below the fold are excluded by the voting as written, which is why the window sizes matter as much as the vote count.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Masking Sky and Water Before Feature Detection",
  "description": "Exclude water and sky at detection rather than filtering afterwards, using a vote of saturation, texture energy and blue dominance so no single cue's failure decides the mask.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Combine three independent cues",
      "text": "Require at least two of low saturation, low local texture energy and blue dominance, so turbid water, fresh asphalt and a blue roof are each rescued by the cues that disagree."
    },
    {
      "@type": "HowToStep",
      "name": "Mask at detection, not at matching",
      "text": "Pass the mask to the detector so descriptors over water are never computed, since a mask applied after matching still allows the other frame to propose the correspondence."
    },
    {
      "@type": "HowToStep",
      "name": "Verify in both directions",
      "text": "Require water correspondences to fall by an order of magnitude and land correspondences to remain, which prevents the mask being tuned into an aggressive one that removes shoreline detail."
    }
  ]
}
</script>
