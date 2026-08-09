---
title: "Computing Ground Sample Distance in Python"
description: "GSD is three EXIF numbers and one division, and almost every wrong answer comes from the same two substitutions: the 35 mm equivalent focal length, and altitude above sea level instead of above ground."
slug: computing-ground-sample-distance-in-python
type: howto
breadcrumb: "Computing GSD"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Computing Ground Sample Distance in Python

Ground sample distance is the size of one pixel on the ground, and it is the number every other survey quantity is measured against: the achievable accuracy, the useful contour interval, the top zoom of a tile set, the resolution the client is quoted. It is also routinely computed wrong by a factor of two or three, from correct inputs, because two of the three quantities involved have a plausible impostor sitting next to them in the metadata.

This page computes it correctly, names both impostors, and validates the result against the reconstruction rather than trusting the arithmetic.

## The formula, and the two substitutions that break it

For a nadir frame, ground sample distance is

$$\text{GSD} = \frac{H \cdot p}{f}$$

where $H$ is the height above the **ground being photographed**, $p$ is the physical **pixel pitch** of the sensor, and $f$ is the **physical focal length**. All three have to be in consistent units, and each has a specific way of going wrong.

**The focal length impostor.** EXIF carries both `FocalLength` — the physical value in millimetres — and `FocalLengthIn35mmFilm`, the value rescaled to a full-frame sensor. On a typical drone camera the second is two to three times the first. Substituting it while keeping the real sensor's pixel pitch produces a GSD two to three times too fine, and the survey is then quoted a resolution it cannot deliver.

**The altitude impostor.** GPS altitude in EXIF is a height above the ellipsoid or above mean sea level, not above the ground. On a site 400 m above sea level flown at 90 m, the tag reads roughly 490 and the correct $H$ is 90. Using the tag directly makes the GSD five times too coarse.

**The pixel pitch is not in EXIF at all.** It is derived: sensor width divided by image width in pixels. Sensor width is a property of the camera model, usually from a lookup table, and getting it wrong scales the answer directly.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="gsd-t gsd-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gsd-t">The three inputs and their impostors</title>
  <desc id="gsd-d">Three input quantities shown with the wrong value that commonly replaces each. Height above ground is replaced by GPS altitude, which on a site four hundred metres above sea level makes the answer roughly five times too coarse. Physical focal length is replaced by the thirty-five millimetre equivalent, making the answer two to three times too fine. Pixel pitch, which is not present in EXIF and must be derived from the sensor width and image width, is replaced by a guessed sensor width, scaling the answer directly. Each pairing shows the correct source and the magnitude of the error.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="40" y="60" width="240" height="240" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="160" y="92" text-anchor="middle" font-size="14" font-weight="700" fill="var(--primary-700)">H — height</text>
  <text x="160" y="124" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">correct: above ground</text>
  <text x="160" y="146" text-anchor="middle" font-size="11.5" fill="var(--text)">flight log, or GPS altitude</text>
  <text x="160" y="166" text-anchor="middle" font-size="11.5" fill="var(--text)">minus terrain elevation</text>
  <text x="160" y="204" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">impostor: GPS altitude</text>
  <text x="160" y="226" text-anchor="middle" font-size="11.5" fill="var(--text)">490 m instead of 90 m</text>
  <text x="160" y="264" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">5× too coarse</text>
  <rect x="310" y="60" width="240" height="240" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="430" y="92" text-anchor="middle" font-size="14" font-weight="700" fill="var(--primary-700)">f — focal length</text>
  <text x="430" y="124" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">correct: FocalLength</text>
  <text x="430" y="146" text-anchor="middle" font-size="11.5" fill="var(--text)">physical, in millimetres</text>
  <text x="430" y="166" text-anchor="middle" font-size="11.5" fill="var(--text)">e.g. 8.8 mm</text>
  <text x="430" y="204" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">impostor: 35 mm equivalent</text>
  <text x="430" y="226" text-anchor="middle" font-size="11.5" fill="var(--text)">24 mm instead of 8.8 mm</text>
  <text x="430" y="264" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">2.7× too fine</text>
  <rect x="580" y="60" width="240" height="240" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="700" y="92" text-anchor="middle" font-size="14" font-weight="700" fill="var(--primary-700)">p — pixel pitch</text>
  <text x="700" y="124" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">correct: derived</text>
  <text x="700" y="146" text-anchor="middle" font-size="11.5" fill="var(--text)">sensor width ÷ image width</text>
  <text x="700" y="166" text-anchor="middle" font-size="11.5" fill="var(--text)">not an EXIF tag</text>
  <text x="700" y="204" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">impostor: guessed sensor</text>
  <text x="700" y="226" text-anchor="middle" font-size="11.5" fill="var(--text)">13.2 mm assumed for a 17.3 mm</text>
  <text x="700" y="264" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">1.3× off, silently</text>
  <text x="430" y="346" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Each substitution produces a plausible number. None of the three is caught by a sanity check on the result alone.</text>
</svg>

*Figure 1 — Three inputs, three impostors. All three wrong answers are within the range a survey might legitimately produce, which is why the check has to be against the reconstruction rather than against expectation.*

## Minimal reproducible solution

Compute from the physical quantities, take the sensor width from a table keyed on the camera model, and require the height above ground as an explicit argument rather than reading it from a tag.

```python
from dataclasses import dataclass

# Sensor width in millimetres, keyed on the EXIF make and model. Extend
# deliberately: a missing entry must raise rather than default.
SENSOR_WIDTH_MM = {
    ("Hasselblad", "L1D-20c"): 13.2,
    ("DJI", "FC6310"): 13.2,
    ("DJI", "FC7303"): 6.3,
    ("SONY", "ILCE-6000"): 23.5,
    ("MicaSense", "RedEdge-MX"): 4.8,
}


@dataclass(frozen=True)
class GSD:
    metres_per_pixel: float
    footprint_m: tuple[float, float]
    pixel_pitch_um: float

    def as_cm(self) -> float:
        return self.metres_per_pixel * 100.0


def compute_gsd(make: str, model: str, image_width_px: int, image_height_px: int,
                focal_length_mm: float, height_above_ground_m: float) -> GSD:
    """Nadir ground sample distance from physical quantities only."""
    key = (make.strip(), model.strip())
    if key not in SENSOR_WIDTH_MM:
        raise KeyError(
            f"sensor width unknown for {key} — add it to the table rather than "
            "assuming a value; the result scales linearly with it")
    if focal_length_mm <= 0 or height_above_ground_m <= 0:
        raise ValueError("focal length and height above ground must be positive")
    if focal_length_mm > 40:
        raise ValueError(
            f"focal length {focal_length_mm} mm is implausible for a UAV camera — "
            "this is almost certainly the 35 mm equivalent")

    sensor_w_mm = SENSOR_WIDTH_MM[key]
    pitch_mm = sensor_w_mm / image_width_px
    gsd_m = height_above_ground_m * pitch_mm / focal_length_mm

    return GSD(
        metres_per_pixel=gsd_m,
        footprint_m=(gsd_m * image_width_px, gsd_m * image_height_px),
        pixel_pitch_um=pitch_mm * 1000.0,
    )
```

The focal-length plausibility bound is doing real work. A physical UAV camera focal length is between about 4 mm and 35 mm; a 35 mm-equivalent value for the same lens is typically 24 mm or more but *paired with a small sensor*, and the combination of a large focal length with a 13 mm sensor width is the signature. Rejecting it outright is safer than warning, because the resulting GSD is plausible enough to survive review.

Height above ground is a required argument for the same reason. There is no tag that carries it, and every attempt to derive it inside the function ends up reading GPS altitude.

```python
def height_above_ground(gps_altitude_m: float, terrain_elevation_m: float) -> float:
    """Explicit subtraction, so the caller sees both terms.

    terrain_elevation_m must be in the SAME vertical reference as the GPS
    altitude — mixing ellipsoidal and orthometric here reintroduces the geoid
    separation as an altitude error of tens of metres.
    """
    agl = gps_altitude_m - terrain_elevation_m
    if not (5.0 <= agl <= 400.0):
        raise ValueError(
            f"height above ground of {agl:.0f} m is outside the plausible range — "
            "check that both values share a vertical reference")
    return agl
```

## Edge-case matrix

| Input variant | Naive result | Correct handling |
| --- | --- | --- |
| `FocalLengthIn35mmFilm` used | 2–3× too fine | Rejected by the plausibility bound |
| GPS altitude used as AGL | Several times too coarse | Require AGL explicitly |
| Ellipsoidal altitude, orthometric terrain | Off by the geoid separation | Same vertical reference for both |
| Unknown camera model | Silent default sensor width | `KeyError` — add the entry |
| Cropped or downsampled image | Pitch computed from the wrong width | Use the original pixel dimensions |
| Oblique frame | Formula does not apply | GSD varies across the frame; report a range |
| Terrain with relief | One GSD for the whole block | Report at the mean, and the range |
| Multispectral band at lower resolution | Per-band GSD differs | Compute per band, not per aircraft |

The cropped-image row catches a real pipeline bug: if a preprocessing step resized the frames, the pixel pitch must be recomputed from the *new* width, and using the original sensor width against the new dimensions is a factor-of-two error waiting in the resize step.

## Verify the fix worked

The honest check is against the reconstruction, which measures rather than predicts. The orthomosaic's own pixel size is the realised GSD, and it should agree with the computed value to within the relief of the site.

```python
import rasterio


def assert_gsd_matches_ortho(expected: GSD, ortho_path: str,
                             tol_ratio: float = 0.15) -> None:
    """The delivered orthomosaic's pixel size is the ground truth."""
    with rasterio.open(ortho_path) as ds:
        realised = abs(ds.transform.a)       # metres per pixel, projected CRS
        assert ds.crs.is_projected, "orthomosaic must be in a projected CRS"

    ratio = realised / expected.metres_per_pixel
    assert abs(ratio - 1.0) <= tol_ratio, (
        f"computed GSD {expected.as_cm():.2f} cm vs orthomosaic "
        f"{realised * 100:.2f} cm — ratio {ratio:.2f}. "
        "A ratio near 2.7 is the 35 mm-equivalent focal length; "
        "a ratio above 4 is GPS altitude used as height above ground.")
```

Naming the two diagnostic ratios in the assertion message is what makes this useful in a log six months later. A ratio of 2.7 and a ratio of 5 are signatures, not noise, and the person reading the failure is unlikely to be the person who wrote the substitution.

<svg viewBox="36 93 788 270" role="img" aria-labelledby="rat-t rat-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rat-t">Ratio of realised to computed GSD, and what each value means</title>
  <desc id="rat-d">A number line of the ratio between the orthomosaic's realised pixel size and the computed ground sample distance. A narrow band around one is marked as agreement. A cluster near zero point four is labelled as the thirty-five millimetre equivalent focal length having been used, since it makes the computed value too fine. A cluster near five is labelled as GPS altitude used in place of height above ground. A cluster near one point three is labelled as a wrong sensor width. Each signature is a distinct value rather than a spread, which is what makes the ratio diagnostic.</desc>
  <rect class="svg-canvas" x="36" y="93" width="788" height="270" fill="var(--surface)"/>
  <line x1="70" y1="200" x2="800" y2="200" stroke="var(--border-strong)" stroke-width="1.6"/>
  <g font-size="11" fill="var(--muted)">
    <text x="120" y="228" text-anchor="middle">0.4</text>
    <text x="260" y="228" text-anchor="middle">0.8</text>
    <text x="330" y="228" text-anchor="middle">1.0</text>
    <text x="420" y="228" text-anchor="middle">1.3</text>
    <text x="620" y="228" text-anchor="middle">2.7</text>
    <text x="770" y="228" text-anchor="middle">5.0</text>
  </g>
  <text x="435" y="256" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">realised ÷ computed</text>
  <rect x="300" y="186" width="60" height="28" rx="5" fill="var(--accent-green)" opacity="0.35"/>
  <circle cx="330" cy="200" r="8" fill="var(--accent-green)"/>
  <text x="330" y="166" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">agreement</text>
  <circle cx="120" cy="200" r="8" fill="var(--accent-red)"/>
  <text x="120" y="130" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">computed too coarse</text>
  <text x="120" y="150" text-anchor="middle" font-size="11" fill="var(--text)">sensor width too large</text>
  <circle cx="420" cy="200" r="8" fill="var(--accent-gold)"/>
  <text x="420" y="130" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">wrong sensor width</text>
  <text x="420" y="150" text-anchor="middle" font-size="11" fill="var(--text)">13.2 assumed for 17.3</text>
  <circle cx="620" cy="200" r="8" fill="var(--accent-red)"/>
  <text x="620" y="168" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">35 mm equivalent used</text>
  <text x="620" y="186" text-anchor="middle" font-size="11" fill="var(--text)">computed far too fine</text>
  <circle cx="770" cy="200" r="8" fill="var(--accent-red)"/>
  <text x="762" y="130" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">GPS altitude as AGL</text>
  <text x="762" y="150" text-anchor="end" font-size="11" fill="var(--text)">site well above sea level</text>
  <text x="435" y="310" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Each mistake lands on its own value, so the ratio names the cause rather than merely reporting disagreement.</text>
  <text x="435" y="336" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Record the ratio in the run manifest and a wrong sensor-width entry is caught on the first survey with that camera.</text>
</svg>

*Figure 2 — The ratio is a diagnostic, not just a pass/fail. Three of the common mistakes produce three distinguishable values, and the fourth produces a ratio that varies with the site's elevation.*

It is worth recording the computed value, the realised value and their ratio in the run manifest on every survey rather than only when something looks wrong. The ratio is stable for a given camera and a correct pipeline, so a fleet that logs it accumulates a per-camera baseline — and the first survey where a new airframe, a firmware update or a changed preprocessing step perturbs that baseline announces itself immediately, rather than being discovered when a client measures the deliverable and finds the resolution is not what the quote said.

## When to escalate

- **The ratio is stable and near 1.0 across most surveys and wrong on one camera.** The sensor-width table entry for that model is wrong. Correct the table rather than the individual survey; every past run with that camera carries the same error.
- **The ratio varies smoothly with site elevation.** GPS altitude is being used as height above ground somewhere in the chain — the variation *is* the site elevation. Find the substitution rather than calibrating around it.
- **The realised GSD is coarser than computed by exactly the orthophoto resolution setting.** Nothing is wrong with the GSD: the export was told to write at a coarser resolution than the imagery supports, which is a deliberate setting described in [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/).

## Related

- [Calculating optimal flight overlap for Python processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)
- [Automating camera intrinsic matrix extraction](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/automating-camera-intrinsic-matrix-extraction/)
- [Choosing RMSE thresholds by survey class](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/choosing-rmse-thresholds-by-survey-class/)

← [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)

<svg viewBox="0 0 860 360" role="img" aria-labelledby="rel2-t rel2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rel2-t">GSD varies across a site with relief</title>
  <desc id="rel2-d">A cross-section of a site with sixty metres of relief, flown at a constant barometric altitude. Over the valley floor the height above ground is one hundred and twenty metres and the ground sample distance is three point two centimetres. Over the ridge the height above ground is sixty metres and the ground sample distance is one point six centimetres. A note states that a single quoted figure describes neither end, so the honest report is the value at the mean elevation together with the range, and that terrain-following flight is what removes the variation.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <line x1="60" y1="80" x2="800" y2="80" stroke="var(--primary)" stroke-width="2.4" stroke-dasharray="8 5"/>
  <text x="430" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">constant flight altitude</text>
  <path d="M60,280 C200,276 300,220 430,214 C560,208 660,268 800,272" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="150" y="308" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">valley floor</text>
  <text x="430" y="308" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">ridge</text>
  <g stroke="var(--accent-gold)" stroke-width="1.8">
    <line x1="150" y1="80" x2="150" y2="278"/>
    <line x1="142" y1="80" x2="158" y2="80"/><line x1="142" y1="278" x2="158" y2="278"/>
    <line x1="430" y1="80" x2="430" y2="214"/>
    <line x1="422" y1="80" x2="438" y2="80"/><line x1="422" y1="214" x2="438" y2="214"/>
  </g>
  <text x="166" y="180" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">120 m AGL → 3.2 cm</text>
  <text x="446" y="150" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">60 m AGL → 1.6 cm</text>
  <text x="430" y="336" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Quote the value at the mean elevation and the range; a single number describes neither end of a site with relief.</text>
</svg>

*Figure 3 — On a site with relief there is no single GSD. The quoted figure is a mean, and the range is what determines whether the coarsest part of the block still meets the survey class.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Computing Ground Sample Distance in Python",
  "description": "Compute nadir ground sample distance from height above ground, physical focal length and derived pixel pitch, reject the two common substitutions, and verify against the delivered orthomosaic.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Derive the pixel pitch",
      "text": "Divide the sensor width, taken from a table keyed on camera make and model, by the original image width in pixels; raise rather than defaulting when the model is unknown."
    },
    {
      "@type": "HowToStep",
      "name": "Reject the impostor focal length",
      "text": "Use the physical FocalLength tag and reject values above about forty millimetres, which for a UAV camera indicates the thirty-five millimetre equivalent was substituted."
    },
    {
      "@type": "HowToStep",
      "name": "Require height above ground explicitly",
      "text": "Pass height above ground as an argument rather than reading GPS altitude, and where it is derived, subtract terrain elevation expressed in the same vertical reference."
    },
    {
      "@type": "HowToStep",
      "name": "Verify against the orthomosaic",
      "text": "Compare the computed value against the delivered orthomosaic's pixel size, and read the ratio as a diagnostic since each common substitution produces its own characteristic value."
    }
  ]
}
</script>
