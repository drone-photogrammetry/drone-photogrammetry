---
title: "Handling Epoch and Plate Motion in PyProj"
description: "A coordinate is a position at a moment. Transform between a global frame and a plate-fixed one without stating both epochs and you inherit every year of tectonic drift since the frame was defined."
slug: handling-epoch-and-plate-motion-in-pyproj
type: howto
breadcrumb: "Epoch & Plate Motion"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Handling Epoch and Plate Motion in PyProj

A survey positioned by a global correction service and delivered on a national grid comes back eight centimetres out, consistently, in the direction the continent is moving. Nothing is misconfigured in the usual sense: the horizontal datums were transformed, the geoid was applied, the control fits. The missing piece is that both coordinate systems are correct at *different moments*, and the transformation between them was asked to ignore time.

This page makes the epoch explicit, applies the transformation with it, and checks that it was actually used.

## Why a coordinate needs a date

The Earth's crust moves. Australia travels roughly 7 cm a year, North America 1–2 cm, western Europe about 2.5 cm. Two families of reference frame handle that differently.

A **global frame** — the ITRF realisations, and the frames that global correction services broadcast in — is fixed to the Earth as a whole. A point on a moving plate therefore has coordinates that change every year, and a position in such a frame is meaningless without the date it refers to.

A **plate-fixed frame** — most national grids — is attached to its own plate and defined at a fixed reference epoch. Coordinates in it are stable over decades, which is exactly what a cadastre needs.

Transforming between them requires knowing both dates: where the point was when observed, and where the frame says it should be at its reference epoch. Supply only one and the transformation applies a static approximation, which is wrong by the accumulated motion.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ep-t ep-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ep-t">A fixed point in two frames over twenty years</title>
  <desc id="ep-d">A single physical monument shown over twenty years. In the plate-fixed national frame its coordinates never change, because the frame moves with the plate. In the global frame its coordinates drift steadily, accumulating about fifty centimetres over the period at a plate velocity of two and a half centimetres per year. A survey observed in the global frame in the present and delivered on the national grid must therefore be moved backwards by the accumulated motion, and the size of that correction is the vertical gap between the two lines at the observation date.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="60" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="312" text-anchor="middle">2006</text>
    <text x="268" y="312" text-anchor="middle">2011</text>
    <text x="445" y="312" text-anchor="middle">2016</text>
    <text x="622" y="312" text-anchor="middle">2021</text>
    <text x="790" y="312" text-anchor="middle">2026</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">date of observation</text>
  <text x="40" y="176" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 176)">coordinate value</text>
  <line x1="90" y1="250" x2="790" y2="250" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="300" y="238" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">plate-fixed national frame — constant</text>
  <polyline points="90,250 268,206 445,162 622,118 790,76" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <text x="640" y="106" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">global frame — drifts with the plate</text>
  <g stroke="var(--accent-gold)" stroke-width="2">
    <line x1="700" y1="99" x2="700" y2="250"/>
    <line x1="692" y1="99" x2="708" y2="99"/><line x1="692" y1="250" x2="708" y2="250"/>
  </g>
  <text x="716" y="180" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">≈ 50 cm accumulated</text>
  <text x="430" y="364" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The correction is the gap at the observation date — which is why a transformation without dates cannot compute it.</text>
</svg>

*Figure 1 — The same monument in two frames. Neither coordinate is wrong; they describe the position at different moments, and the difference is a measurable quantity rather than an error.*

## Minimal reproducible solution

`pyproj` handles this through 4D coordinates: transform with a time component, and use a `TransformerGroup` when you need to see which operations are available and how accurate each is.

```python
import numpy as np
from pyproj import CRS, Transformer
from pyproj.transformer import TransformerGroup


def epoch_aware_transform(lon: np.ndarray, lat: np.ndarray, h: np.ndarray,
                          observation_epoch: float,
                          source_crs: str, target_crs: str) -> tuple:
    """Transform positions with their observation epoch supplied.

    observation_epoch is a decimal year — 2026.62 for mid-August 2026. The
    fourth coordinate is what lets PROJ apply a time-dependent operation; omit
    it and PROJ silently uses a static approximation.
    """
    src, tgt = CRS.from_user_input(source_crs), CRS.from_user_input(target_crs)

    group = TransformerGroup(src, tgt, always_xy=True)
    if not group.transformers:
        raise ValueError(f"no operation available from {source_crs} to {target_crs}")
    if group.unavailable_operations:
        names = [op.name for op in group.unavailable_operations[:2]]
        raise RuntimeError(
            f"a more accurate operation exists but its grid is missing: {names} — "
            "set PROJ_NETWORK=ON or install the grid")

    tr = group.transformers[0]
    t = np.full_like(np.asarray(lon, dtype=float), observation_epoch)
    e, n, z, _ = tr.transform(lon, lat, h, t)
    return e, n, z, tr.description, tr.accuracy
```

Two guards carry the weight. `TransformerGroup` exposes the *unavailable* operations as well as the available ones, which is the only way to learn that PROJ chose a coarser path because a grid was missing — the ordinary `Transformer.from_crs` simply returns the best it can build and says nothing. And passing the epoch as a fourth coordinate is what selects a time-dependent operation at all; a three-argument call cannot, regardless of how the CRS are declared.

The epoch itself should come from the data rather than from `datetime.now()`:

```python
from datetime import datetime, timezone


def decimal_year(when: datetime) -> float:
    """Convert an acquisition timestamp to the decimal year PROJ expects."""
    if when.tzinfo is None:
        raise ValueError("declare the timezone; a naive timestamp is ambiguous")
    utc = when.astimezone(timezone.utc)
    start = datetime(utc.year, 1, 1, tzinfo=timezone.utc)
    end = datetime(utc.year + 1, 1, 1, tzinfo=timezone.utc)
    return utc.year + (utc - start).total_seconds() / (end - start).total_seconds()
```

Using the flight date rather than the processing date matters when data is reprocessed: a survey flown in 2024 and reprocessed in 2027 must still be transformed at its 2024 epoch, or the reprocessed result will differ from the original delivery by three years of motion.

## Edge-case matrix

| Situation | Without an epoch | With one |
| --- | --- | --- |
| Global frame → plate-fixed grid | Off by the accumulated motion | Correct |
| Plate-fixed → the same grid | No difference | No difference |
| Two global frames, same epoch | Small, from frame realisation | Same |
| Reprocessing an old survey | Uses today's motion | Uses the flight's epoch |
| Slow plate (a few mm/yr) | Under a centimetre | Same, negligible |
| Fast plate (7 cm/yr) | Decimetres over a decade | Correct |
| Post-seismic deformation | Not modelled by a velocity | Needs a deformation model |
| Missing grid for the operation | Coarser path chosen silently | Detected by the group check |

The post-seismic row is the honest limit. A plate velocity model describes steady motion; it does not describe the metre-scale displacements a large earthquake produces, nor the years of decaying afterslip that follow. In affected regions the national agency publishes a deformation model, and the transformation must use it rather than a linear velocity.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="grp-t grp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="grp-t">What TransformerGroup shows that from_crs hides</title>
  <desc id="grp-d">Two views of the same coordinate transformation request. Using the ordinary constructor, one operation is returned and used, with no indication that it was chosen because a better one could not be built. Using a transformer group, the full candidate list is visible: the most accurate operation requires a grid that is not installed and is listed as unavailable, while the operation actually selected is a lower-accuracy fallback. A note observes that the numeric difference between them is around a decimetre, which is invisible in the returned coordinates and decisive for a survey.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="50" y="60" width="350" height="240" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="225" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">Transformer.from_crs</text>
  <text x="225" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">returns one transformer</text>
  <text x="225" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">no indication of what else existed</text>
  <text x="225" y="196" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">chosen: 7-parameter fallback</text>
  <text x="225" y="220" text-anchor="middle" font-size="11.5" fill="var(--text)">accuracy ≈ 0.5 m</text>
  <text x="225" y="262" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">the call succeeds and says nothing</text>
  <rect x="460" y="60" width="350" height="240" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="635" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">TransformerGroup</text>
  <text x="635" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">lists available and unavailable</text>
  <text x="635" y="160" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">unavailable: time-dependent, grid missing</text>
  <text x="635" y="182" text-anchor="middle" font-size="11.5" fill="var(--text)">accuracy ≈ 0.02 m</text>
  <text x="635" y="216" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">available: 7-parameter fallback</text>
  <text x="635" y="238" text-anchor="middle" font-size="11.5" fill="var(--text)">accuracy ≈ 0.5 m</text>
  <text x="635" y="278" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">the gap is visible before it is inherited</text>
  <text x="430" y="340" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">A twenty-five-fold accuracy difference, invisible in the returned coordinates.</text>
  <text x="430" y="366" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Checking the group costs one extra object and is the only way to learn the operation was a fallback.</text>
</svg>

*Figure 2 — Why the group matters. The ordinary constructor is a convenience that quietly hides the one fact a survey pipeline needs: whether the operation it got was the operation it wanted.*

## Verify the fix worked

The check is that the applied displacement matches the plate velocity times the elapsed time, in the direction the plate moves.

```python
import numpy as np


def assert_epoch_correction_plausible(before_en: np.ndarray, after_en: np.ndarray,
                                      years: float, velocity_mm_yr: float,
                                      tol_ratio: float = 0.3) -> None:
    """The shift must match the expected plate motion in size and uniformity."""
    shift = after_en - before_en
    magnitude = np.linalg.norm(shift, axis=1)
    expected_m = abs(velocity_mm_yr) * abs(years) / 1000.0

    median = float(np.median(magnitude))
    assert abs(median - expected_m) <= expected_m * tol_ratio + 0.005, (
        f"applied shift {median * 100:.1f} cm against an expected "
        f"{expected_m * 100:.1f} cm over {years:.1f} years")

    # Plate motion is uniform across a survey-sized area.
    directions = shift / np.maximum(magnitude[:, None], 1e-9)
    spread = float(np.std(np.degrees(np.arctan2(directions[:, 0], directions[:, 1]))))
    assert spread < 5.0, (
        f"shift directions vary by {spread:.1f}° across the survey — plate "
        "motion is uniform at this scale, so this is not plate motion")
```

The directional-uniformity test is the one that catches a misdiagnosis. Over a few kilometres the plate velocity field is constant to well under a degree, so a correction whose direction varies across the block is doing something else — usually a projection difference being absorbed into what was assumed to be an epoch problem.

## When to escalate

- **The correction is applied and a residual offset remains.** The frames differ by more than their epochs; check the datum realisations themselves, which is the [vertical and horizontal datum question](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/resolving-vertical-datum-mismatch-in-gcp-heights/) rather than a temporal one.
- **The region has had a significant earthquake since the frame epoch.** A linear velocity model is not adequate. The national agency's published deformation model is the only correct input, and applying plate motion instead will be wrong by the coseismic displacement.
- **Two surveys of the same site years apart disagree by the plate motion.** They were transformed at their own epochs and are both correct — in different frames. For change detection, transform both to a common epoch before differencing, and record which epoch that was.

Whatever epoch is used, record it. The epoch belongs in the run manifest beside the CRS strings and the PROJ version, and it belongs in the deliverable's metadata, because a coordinate without its epoch cannot be transformed correctly by whoever receives it. A client who is told only "EPSG:7844" has been given a frame and not a position in it, and the first thing they will do is transform it at whatever epoch their software defaults to.

## Related

- [Coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Converting WGS84 to a local grid with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/converting-wgs84-to-local-grid-with-python/)
- [RTK and PPK geotagging workflows in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/)

← [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)

<svg viewBox="0 0 860 380" role="img" aria-labelledby="cd-t cd-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cd-t">Change detection between two epochs, done wrong and right</title>
  <desc id="cd-d">Two surveys of the same quarry, flown four years apart and each correctly transformed at its own epoch in a global frame. Differencing them directly attributes the accumulated plate motion — about ten centimetres — to ground movement, producing a uniform apparent displacement across the whole site including areas that did not change. Transforming both to a common epoch first removes that component, leaving only the real change concentrated in the excavated area. A note states that the give-away is the uniformity: real ground movement is never the same everywhere.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="cd-a" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="var(--accent-red)"/></marker>
    <marker id="cd-b" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="var(--accent-green)"/></marker>
  </defs>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">differenced at different epochs</text>
  <path d="M50,66 H380 V270 H50 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <path d="M150,120 H280 V210 H150 Z" fill="var(--accent-gold)" opacity="0.25"/>
  <text x="215" y="170" text-anchor="middle" font-size="11" font-weight="650" fill="var(--text)">excavated area</text>
  <g stroke="var(--accent-red)" stroke-width="1.8" marker-end="url(#cd-a)">
    <line x1="80" y1="90" x2="106" y2="100"/><line x1="180" y1="90" x2="206" y2="100"/><line x1="290" y1="90" x2="316" y2="100"/>
    <line x1="80" y1="240" x2="106" y2="250"/><line x1="180" y1="240" x2="206" y2="250"/><line x1="290" y1="240" x2="316" y2="250"/>
    <line x1="200" y1="160" x2="226" y2="170"/>
  </g>
  <text x="215" y="296" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">10 cm everywhere, including unchanged ground</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">both moved to a common epoch</text>
  <path d="M480,66 H810 V270 H480 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <path d="M580,120 H710 V210 H580 Z" fill="var(--accent-gold)" opacity="0.25"/>
  <text x="645" y="170" text-anchor="middle" font-size="11" font-weight="650" fill="var(--text)">excavated area</text>
  <g stroke="var(--accent-green)" stroke-width="2.2" marker-end="url(#cd-b)">
    <line x1="620" y1="150" x2="620" y2="186"/><line x1="660" y1="146" x2="660" y2="190"/><line x1="690" y1="152" x2="690" y2="182"/>
  </g>
  <text x="645" y="296" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">change only where the ground actually moved</text>
  <text x="430" y="348" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Uniformity is the give-away: real ground movement is never identical across an entire site.</text>
</svg>

*Figure 3 — The consequence for repeat surveys. Two correct datasets differenced without a common epoch report the continent's motion as the client's.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Handling Epoch and Plate Motion in PyProj",
  "description": "Transform between a global frame and a plate-fixed grid with both epochs supplied, detect when PROJ fell back to a coarser operation, and bring repeat surveys to a common epoch before differencing.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Supply the observation epoch as a fourth coordinate",
      "text": "Pass the acquisition date as a decimal year alongside longitude, latitude and height, since a three-argument call cannot select a time-dependent operation regardless of how the systems are declared."
    },
    {
      "@type": "HowToStep",
      "name": "Inspect the available operations",
      "text": "Build a transformer group and reject the transformation when a more accurate operation is listed as unavailable, because the ordinary constructor selects a fallback silently."
    },
    {
      "@type": "HowToStep",
      "name": "Use the flight date, not today",
      "text": "Derive the epoch from the acquisition timestamp so that reprocessing an old survey reproduces the original delivery rather than adding the intervening years of motion."
    },
    {
      "@type": "HowToStep",
      "name": "Verify size and uniformity",
      "text": "Require the applied shift to match plate velocity times elapsed years, and its direction to be uniform across the survey, since plate motion is constant at that scale."
    }
  ]
}
</script>
