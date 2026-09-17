---
title: "Correcting Vignetting and Lens Falloff"
description: "A quilt pattern in the reflectance mosaic that follows the flight lines rather than the ground. Fitting a radial model, finding the optical centre, and telling falloff from illumination."
slug: correcting-vignetting-and-lens-falloff
type: howto
breadcrumb: "Vignetting"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Correcting Vignetting and Lens Falloff

The reflectance orthomosaic has a regular pattern of darker patches across it. They are not clouds — their edges are straight, they repeat at a fixed spacing, and the spacing matches the distance between frame centres rather than anything on the ground. In the index raster derived from it, the same pattern appears as a systematic bias that shifts a plot's mean depending on where in a frame that plot happened to fall.

This is lens falloff, and on the small optics multispectral cameras carry it reaches 25–40 % at the frame corners. Uncorrected it is one of the largest errors in the whole radiometric chain — larger than most of the effects the chain is carefully removing.

## Where the falloff comes from, and why it is not uniform

Two mechanisms combine. **Optical vignetting** is physical obstruction: light entering at an angle is partly blocked by the lens barrel, and the effect grows with the angle, hence with distance from the optical axis. **Natural falloff** is geometric — the well-known cosine-fourth law — and applies to any lens regardless of construction.

Both are radial about the *optical* centre, which is not the centre of the sensor. Manufacturing tolerances put it tens of pixels away, and correcting about the image centre instead leaves a residual gradient across the frame. That residual is small — a few percent — but it is systematic and it does not average out across a mosaic.

A third contribution is band-dependent. Each band on a multispectral rig has its own lens, so each has its own falloff profile, and applying one band's correction to another introduces a spectral error that varies with position in the frame. That is the worst kind: it looks like a real spatial pattern in the index.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="vgb-t vgb-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="vgb-t">Falloff profiles for five bands of one multispectral rig</title>
  <desc id="vgb-d">Five curves of relative response against distance from the optical centre, one per band. All start at one at the centre and fall toward the corners, but they diverge: the near-infrared band falls to about zero point seven eight while the blue band falls to about zero point sixty-eight, a ten percentage point spread at the frame corner. A note states that applying a single correction to all five bands leaves a spectral error that varies with position in the frame and therefore looks like a real spatial pattern in any index.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="100" y1="60" x2="100" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="290" x2="790" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="100" y="312" text-anchor="middle">centre</text>
    <text x="445" y="312" text-anchor="middle">mid-frame</text>
    <text x="780" y="312" text-anchor="middle">corner</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">distance from the optical centre</text>
  <text x="46" y="175" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 46 175)">relative response</text>
  <polyline points="100,70 220,80 340,100 460,130 580,170 690,208 780,236" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="792" y="240" text-anchor="end" font-size="11" font-weight="700" fill="var(--primary-700)">blue 0.68</text>
  <polyline points="100,70 220,78 340,96 460,124 580,160 690,194 780,220" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="792" y="214" text-anchor="end" font-size="11" font-weight="700" fill="var(--accent-green)">green</text>
  <polyline points="100,70 220,76 340,92 460,116 580,150 690,182 780,206" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="792" y="200" text-anchor="end" font-size="11" font-weight="700" fill="var(--accent-red)">red</text>
  <polyline points="100,70 220,75 340,88 460,110 580,140 690,170 780,192" fill="none" stroke="var(--accent-gold)" stroke-width="2.6"/>
  <text x="792" y="186" text-anchor="end" font-size="11" font-weight="700" fill="var(--accent-gold)">red edge</text>
  <polyline points="100,70 220,74 340,86 460,104 580,132 690,158 780,178" fill="none" stroke="var(--accent-violet)" stroke-width="2.6"/>
  <text x="792" y="172" text-anchor="end" font-size="11" font-weight="700" fill="var(--accent-violet)">NIR 0.78</text>
  <text x="430" y="372" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Ten percentage points of spread at the corner — a position-dependent spectral error if uncorrected.</text>
</svg>

*Figure 1 — Five bands, five lenses, five profiles. One correction for all of them is not an approximation; it is a new error.*

## Minimal reproducible solution

Where the vendor supplies coefficients, use them — they were measured on that unit. Where they do not, fit from a flat field.

```python
import numpy as np


def vignette_map(shape: tuple[int, int], *, centre: tuple[float, float],
                 coeffs: list[float]) -> np.ndarray:
    """Per-pixel multiplicative correction from a radial polynomial.

    The polynomial expresses the response as a function of radius, so the
    correction is its reciprocal. Clipping the denominator keeps a badly
    conditioned polynomial from producing infinities in the far corners.
    """
    h, w = shape
    cy, cx = centre
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.hypot(xx - cx, yy - cy)

    response = np.zeros_like(r, dtype=np.float64)
    for power, c in enumerate(coeffs):
        response += c * r ** power

    response = np.clip(response, 0.2, 1.5)
    return 1.0 / response


def fit_vignette(flat: np.ndarray, *, order: int = 4,
                 centre: tuple[float, float] | None = None) -> dict:
    """Fit a radial response model to a flat-field image.

    Fitting a smooth model rather than dividing by the flat field directly is
    what keeps the flat field's own noise and dust specks out of every
    calibrated frame in the survey.
    """
    h, w = flat.shape
    cy, cx = centre if centre else (h / 2.0, w / 2.0)
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.hypot(xx - cx, yy - cy).ravel()
    v = flat.ravel().astype(np.float64)

    good = np.isfinite(v) & (v > 0)
    design = np.vander(r[good], order + 1, increasing=True)
    coeffs, residuals, *_ = np.linalg.lstsq(design, v[good], rcond=None)
    coeffs = coeffs / coeffs[0]              # normalise so the centre reads 1.0

    model = (np.vander(r, order + 1, increasing=True) @ coeffs).reshape(h, w)
    rms = float(np.sqrt(np.mean((flat[good.reshape(h, w)] -
                                 model[good.reshape(h, w)] * flat.max()) ** 2)))
    return {"coeffs": coeffs.tolist(), "centre": (cy, cx), "fit_rms": rms}
```

Normalising the coefficients so the centre reads exactly 1.0 matters for the same reason the panel step does: the vignette correction must change the *shape* of the frame's response without changing its overall level, or it silently rescales every reflectance value alongside the panel factor.

## Finding the optical centre

Correcting about the wrong centre leaves a gradient. The centre can be recovered from the flat field by minimising the residual of the radial fit over candidate centres.

```python
import numpy as np
from scipy.optimize import minimize


def find_optical_centre(flat: np.ndarray, order: int = 4) -> tuple[float, float]:
    """Locate the centre that makes the response most nearly radial.

    A response that is genuinely radial about some point will fit a radial
    polynomial with a small residual only when that point is used. Searching
    over the centre is therefore a well-posed problem with one clear minimum.
    """
    h, w = flat.shape

    def cost(params):
        cy, cx = params
        yy, xx = np.mgrid[0:h, 0:w]
        r = np.hypot(xx - cx, yy - cy).ravel()
        v = flat.ravel().astype(np.float64)
        good = np.isfinite(v) & (v > 0)
        design = np.vander(r[good], order + 1, increasing=True)
        coeffs, *_ = np.linalg.lstsq(design, v[good], rcond=None)
        return float(np.mean((design @ coeffs - v[good]) ** 2))

    res = minimize(cost, x0=np.array([h / 2, w / 2]), method="Nelder-Mead",
                   options={"xatol": 0.5, "fatol": 1e-3})
    return float(res.x[0]), float(res.x[1])
```

On a typical multispectral sensor this lands 10–60 pixels from the image centre, and correcting about it removes a residual gradient of one to three percent — small, but exactly the size of the effects the survey is measuring.

<svg viewBox="0 0 880 400" role="img" aria-labelledby="vigprof-t vigprof-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="vigprof-t">Radial brightness profile before and after a vignetting correction</title>
  <desc id="vigprof-d">Two radial profiles running from the centre of a frame to its corner. The uncorrected profile is flat near the centre and falls away steadily toward the corner, losing roughly a quarter of its value at the extreme. The corrected profile stays flat across the whole radius. A note states that the residual ripple in the corrected profile is what a validation should measure, because a correction fitted on one aperture and applied at another leaves exactly that signature.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="400" fill="var(--surface)"/>
  <line x1="90" y1="56" x2="90" y2="296" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="296" x2="820" y2="296" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="455" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">radial distance from frame centre to corner</text>
  <text x="146" y="96" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">uncorrected</text>
  <polyline points="130,110 260,116 390,134 520,166 650,208 780,250" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="146" y="182" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">corrected</text>
  <polyline points="130,196 260,196 390,198 520,196 650,200 780,198" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="440" y="368" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Residual ripple after correction is the signature of a profile fitted at a different aperture.</text>
</svg>

*Figure 3 — What a correct falloff profile does to the radial trace.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| No vendor coefficients | Quilt pattern in the mosaic | Fit from a flat field |
| Flat field not actually flat | Correction encodes the target's texture | Use a panel large enough to fill the frame, defocused |
| One correction for all bands | Position-dependent spectral error | Fit or read coefficients per band |
| Correction about the image centre | Residual gradient across the frame | Solve for the optical centre |
| Polynomial order too high | Wild values in the corners | Order 4 is usually right; check the extrapolation |
| Coefficients not normalised | Overall level rescaled | Normalise so the centre reads 1.0 |
| Flat field with dust or noise | Artefacts in every calibrated frame | Fit a smooth model, do not divide directly |
| Aperture changed between flights | Old coefficients no longer apply | Re-measure; falloff depends on aperture |

## Verification snippet

The definitive check is that the same ground looks the same regardless of where in a frame it fell.

```python
import numpy as np


def position_bias(values: np.ndarray, frame_x: np.ndarray, frame_y: np.ndarray,
                  centre: tuple[float, float], bins: int = 5) -> dict:
    """Does a calibrated value depend on where in the frame it was observed?

    Bins observations of the same ground by their radial position within the
    source frame. After a correct vignette correction the bins agree; before
    it, the outer bins read systematically low.
    """
    cy, cx = centre
    r = np.hypot(frame_x - cx, frame_y - cy)
    edges = np.percentile(r, np.linspace(0, 100, bins + 1))

    means = []
    for i in range(bins):
        sel = (r >= edges[i]) & (r <= edges[i + 1]) & np.isfinite(values)
        means.append(float(np.median(values[sel])) if sel.sum() > 50 else np.nan)

    means_arr = np.asarray(means)
    trend = float(np.nanmax(means_arr) - np.nanmin(means_arr))
    baseline = float(np.nanmedian(means_arr))
    return {"bin_medians": means, "relative_trend": trend / max(baseline, 1e-9),
            "ok": trend / max(baseline, 1e-9) < 0.02}
```

A relative trend under about 2 % across the radial bins means the correction is working. Anything larger and the residual is still in the data, and it will appear in the mosaic wherever frame edges overlap frame centres.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="rad-t rad-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rad-t">Median reflectance by radial position in the frame, before and after correction</title>
  <desc id="rad-d">Two series of five radial bins from the frame centre to the corner. Before correction the median reflectance falls steadily from zero point three one at the centre to zero point two two at the corner, a twenty-nine percent trend. After correction the five bins agree within one percent. A horizontal band marks the two percent tolerance. A note states that the same ground observed at different positions in a frame must calibrate to the same value, and that this is the definitive test.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="100" y1="60" x2="100" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="170" y="302">centre</text>
    <text x="320" y="302">inner</text>
    <text x="445" y="302">mid</text>
    <text x="570" y="302">outer</text>
    <text x="720" y="302">corner</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">radial bin within the source frame</text>
  <rect x="100" y="126" width="690" height="28" fill="var(--accent-green)" opacity="0.14"/>
  <text x="780" y="120" text-anchor="end" font-size="11" font-weight="700" fill="var(--accent-green)">±2 % tolerance</text>
  <polyline points="170,104 320,130 445,164 570,200 720,238" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <g fill="var(--accent-red)">
    <circle cx="170" cy="104" r="5"/><circle cx="320" cy="130" r="5"/><circle cx="445" cy="164" r="5"/>
    <circle cx="570" cy="200" r="5"/><circle cx="720" cy="238" r="5"/>
  </g>
  <text x="600" y="258" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">before — 29 % trend</text>
  <polyline points="170,140 320,138 445,142 570,139 720,141" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <g fill="var(--accent-green)">
    <circle cx="170" cy="140" r="5"/><circle cx="320" cy="138" r="5"/><circle cx="445" cy="142" r="5"/>
    <circle cx="570" cy="139" r="5"/><circle cx="720" cy="141" r="5"/>
  </g>
  <text x="280" y="176" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">after — within 1 %</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The same ground, observed at different places in a frame, must calibrate to the same number.</text>
</svg>

*Figure 2 — The definitive test, and the one that needs no external reference.*

## Producing a usable flat field in the field

Where vendor coefficients are unavailable, the flat field has to be captured, and it is easier than it sounds. The requirement is a uniformly lit, uniformly reflective surface filling the frame — which a large reflectance panel, an overcast sky, or a sheet of white card under diffuse light all provide.

Two practical points decide whether the result is usable. **Defocus slightly**, so that any texture in the target is blurred below the scale of the model being fitted; the model is smooth and radial, so fine detail in the target only adds noise to the fit. And **capture several frames and average them**, which removes sensor noise without any additional processing.

An overcast sky is the most accessible option and works well: point the camera up on a uniformly grey day, well away from the sun's position, and the illumination across the frame is flat to within a percent or so. Avoid clear blue sky, which has a strong gradient with angle from the sun and will be fitted as though it were falloff.

## When to escalate

- **The fit residual is large and the target was genuinely flat.** The response may not be radial — a decentred or damaged lens produces an asymmetric pattern that no radial model captures. A two-dimensional surface fit will describe it, but the underlying fault is hardware.
- **Correction improves the mosaic and the index still shows frame patterns.** Check band alignment next; misregistration produces its own frame-correlated artefacts, covered in [fixing band misregistration artifacts in index rasters](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/band-alignment-and-stacking-for-multispectral-sets/fixing-band-misregistration-artifacts-in-index-rasters/).
- **The pattern changed between two flights with the same camera.** The aperture or a lens element moved. Re-derive the coefficients rather than reusing them.

## Related

- [Radiometric Calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/)
- [Fixing Exposure Drift Across a Multispectral Flight](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/fixing-exposure-drift-across-a-multispectral-flight/)
- [Fixing Visible Seamlines and Colour Banding](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/orthomosaic-radiometry-and-seamline-control/fixing-visible-seamlines-and-colour-banding/)

← [Radiometric Calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Correcting Vignetting and Lens Falloff",
  "description": "Remove lens falloff from multispectral frames: use per-band vendor coefficients or fit a radial model to a flat field, solve for the optical centre, normalise so the correction changes shape rather than level, and verify that the same ground calibrates identically wherever in a frame it fell.",
  "step": [
    {"@type": "HowToStep", "name": "Use a per-band correction", "text": "Each band has its own lens and its own profile; one correction for all of them introduces a position-dependent spectral error that looks like a real pattern in the index."},
    {"@type": "HowToStep", "name": "Fit a smooth radial model, not the flat field itself", "text": "Dividing by a flat field directly stamps its noise and dust specks into every calibrated frame in the survey."},
    {"@type": "HowToStep", "name": "Solve for the optical centre", "text": "The optical centre sits tens of pixels from the image centre, and correcting about the wrong point leaves a residual gradient of one to three percent."},
    {"@type": "HowToStep", "name": "Normalise the coefficients", "text": "The correction must change the frame's shape without changing its overall level, or it silently rescales every reflectance value."},
    {"@type": "HowToStep", "name": "Verify by radial position", "text": "Bin observations of the same ground by their radial position within the source frame; after a correct correction the bins agree within about two percent."}
  ]
}
</script>
