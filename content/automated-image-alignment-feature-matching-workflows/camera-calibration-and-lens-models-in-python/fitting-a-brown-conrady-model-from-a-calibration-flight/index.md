---
title: "Fitting a Brown–Conrady Model from a Calibration Flight"
description: "Solving intrinsics from aerial imagery rather than a checkerboard: correspondences from a reconstruction, parameter selection, conditioning, and knowing when the fit is unconstrained."
slug: fitting-a-brown-conrady-model-from-a-calibration-flight
type: howto
breadcrumb: "Fitting Brown–Conrady"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Fitting a Brown–Conrady Model from a Calibration Flight

The classic camera calibration uses a printed checkerboard held at various angles a metre from the lens. At survey altitude that is useless: a target large enough to fill the frame at 80 m would be the size of a tennis court, and a camera focused at infinity behaves differently from one focused at a metre anyway.

Calibrating a survey camera therefore means solving the intrinsics from aerial imagery, using tie points from a reconstruction as the correspondences. This page covers doing that, choosing which parameters to solve for, and — most importantly — recognising when the result is unconstrained rather than wrong. It supports the policy decisions in [camera calibration and lens models in Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/).

## What makes an aerial calibration different

**The correspondences are tie points, not targets.** They come from the matching stage and carry its errors, which means a calibration is only as good as the reconstruction that produced its input.

**Scale comes from outside.** A checkerboard has known dimensions; a landscape does not. Without ground control or accurate camera positions, the whole solution is scale-free and the focal length is undetermined.

**Depth variation is small.** A flat site at constant altitude gives every point almost the same depth, which is the geometry in which focal length and camera height are least separable.

All three point the same way: the calibration flight's job is to introduce the variation that a mapping flight lacks, and without that variation the solve is ill-conditioned regardless of how many images it has.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="cond-t cond-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cond-t">Parameter uncertainty against flight geometry</title>
  <desc id="cond-d">Four flight geometries compared by the uncertainty they leave in the calibration parameters. A single-altitude nadir grid leaves focal length very poorly determined and the first radial term poorly determined. Adding a second altitude improves focal length substantially. Adding a cross pattern improves the principal point. Adding an oblique orbit improves the radial terms, leaving all four parameters well determined. A note states that each element addresses a different parameter, which is why the full pattern is needed rather than more images of the same geometry.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <g font-size="11" font-weight="700" fill="var(--primary-700)" text-anchor="middle">
    <text x="440" y="70">focal</text>
    <text x="560" y="70">principal pt</text>
    <text x="680" y="70">k1</text>
    <text x="790" y="70">k2</text>
  </g>
  <line x1="40" y1="84" x2="820" y2="84" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="12" font-weight="650" fill="var(--text)" text-anchor="end">
    <text x="400" y="124">nadir grid, one altitude</text>
    <text x="400" y="180">+ second altitude</text>
    <text x="400" y="236">+ cross pattern</text>
    <text x="400" y="292">+ oblique orbit</text>
  </g>
  <g font-size="13" font-weight="700" text-anchor="middle">
    <text x="440" y="126" fill="var(--accent-red)">poor</text><text x="560" y="126" fill="var(--accent-red)">poor</text>
    <text x="680" y="126" fill="var(--accent-gold)">weak</text><text x="790" y="126" fill="var(--accent-red)">poor</text>
    <text x="440" y="182" fill="var(--accent-green)">good</text><text x="560" y="182" fill="var(--accent-red)">poor</text>
    <text x="680" y="182" fill="var(--accent-gold)">weak</text><text x="790" y="182" fill="var(--accent-red)">poor</text>
    <text x="440" y="238" fill="var(--accent-green)">good</text><text x="560" y="238" fill="var(--accent-green)">good</text>
    <text x="680" y="238" fill="var(--accent-gold)">weak</text><text x="790" y="238" fill="var(--accent-gold)">weak</text>
    <text x="440" y="294" fill="var(--accent-green)">good</text><text x="560" y="294" fill="var(--accent-green)">good</text>
    <text x="680" y="294" fill="var(--accent-green)">good</text><text x="790" y="294" fill="var(--accent-green)">good</text>
  </g>
  <text x="430" y="352" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Each element addresses a different parameter.</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why more images of the same geometry never fix an ill-conditioned solve.</text>
</svg>

*Figure 1 — Why the calibration pattern has four parts rather than one.*

## Minimal reproducible solution

```python
import cv2
import numpy as np


def calibrate_from_reconstruction(object_points: list[np.ndarray],
                                  image_points: list[np.ndarray],
                                  image_size: tuple[int, int],
                                  *, solve_k3: bool = False,
                                  solve_tangential: bool = False) -> dict:
    """Solve Brown–Conrady intrinsics from reconstruction tie points.

    Parameters are disabled rather than solved by default. Every free
    parameter is one more thing that can absorb error from the others, and on
    a modern drone lens k3 and the tangential terms genuinely are near zero.
    """
    flags = 0
    if not solve_k3:
        flags |= cv2.CALIB_FIX_K3
    if not solve_tangential:
        flags |= cv2.CALIB_ZERO_TANGENT_DIST

    rms, K, dist, rvecs, tvecs = cv2.calibrateCamera(
        object_points, image_points, image_size, None, None, flags=flags,
        criteria=(cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 200, 1e-7))

    per_view = []
    for i, (obj, img) in enumerate(zip(object_points, image_points)):
        projected, _ = cv2.projectPoints(obj, rvecs[i], tvecs[i], K, dist)
        err = np.linalg.norm(projected.reshape(-1, 2) - img.reshape(-1, 2), axis=1)
        per_view.append(float(np.mean(err)))

    return {"rms_px": float(rms), "K": K, "dist": dist,
            "focal_px": (float(K[0, 0]), float(K[1, 1])),
            "principal_point": (float(K[0, 2]), float(K[1, 2])),
            "k": [float(v) for v in dist.ravel()[:3]],
            "per_view_error_px": per_view,
            "views": len(object_points)}
```

Disabling parameters by default rather than solving everything is the choice that most improves a calibration's stability. A solve with every term free will always report a lower RMS, because it has more freedom to fit; whether the extra terms describe the lens or the noise is a different question, and on aerial correspondences it is usually the noise.

## Judging whether the solve is constrained

```python
import cv2
import numpy as np


def parameter_uncertainty(object_points, image_points, image_size,
                          *, flags: int = 0) -> dict:
    """Standard deviations of the solved intrinsics, which OpenCV can report.

    A calibration with a low RMS and a huge focal-length uncertainty is not a
    good calibration; it is an underdetermined one that happened to fit. The
    uncertainties are what distinguish the two, and they are free.
    """
    rms, K, dist, _, _, std_int, _, _ = cv2.calibrateCameraExtended(
        object_points, image_points, image_size, None, None, flags=flags)

    labels = ["fx", "fy", "cx", "cy", "k1", "k2", "p1", "p2", "k3"]
    stds = {name: float(v) for name, v in zip(labels, std_int.ravel())}

    problems = []
    if stds["fx"] / float(K[0, 0]) > 0.01:
        problems.append(f"focal length is uncertain by {stds['fx'] / K[0, 0]:.1%} — "
                        "add a second altitude")
    if stds["cx"] > 0.02 * image_size[0]:
        problems.append("principal point is poorly determined — add a cross pattern")
    if stds["k1"] > 0.01:
        problems.append("k1 is poorly determined — add oblique frames")

    return {"rms_px": float(rms), "std": stds, "problems": problems,
            "constrained": not problems}
```

Reporting the uncertainties alongside the values is the practice that distinguishes a usable calibration from a plausible one, and it costs one different function call.

<svg viewBox="24 84 832 200" role="img" aria-labelledby="calfit-t calfit-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="calfit-t">The calibration fit from capture to a usable parameter set</title>
  <desc id="calfit-d">A five-stage sequence. Stage one captures a pattern or a well-featured scene from convergent viewpoints at varied roll and distance. Stage two detects correspondences to sub-pixel accuracy, since the fit cannot be better than the measurements feeding it. Stage three solves for intrinsics and poses together, because they are correlated and solving either alone biases both. Stage four examines the residual field for structure, which reveals an unmodelled effect that a lower total residual would hide. Stage five records the result against the camera serial and the date, since a calibration without provenance cannot be applied confidently later.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="calfit-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="139" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="110" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. capture</text>
  <text x="110" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">convergent views,</text>
  <text x="110" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">varied roll and range</text>
  <line x1="182" y1="152" x2="200" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#calfit-a)"/>
  <rect x="205" y="100" width="139" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="275" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. detect</text>
  <text x="275" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">sub-pixel</text>
  <text x="275" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">correspondences</text>
  <line x1="347" y1="152" x2="365" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#calfit-a)"/>
  <rect x="370" y="100" width="139" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="440" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. solve</text>
  <text x="440" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">intrinsics and poses</text>
  <text x="440" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">together, not apart</text>
  <line x1="513" y1="152" x2="531" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#calfit-a)"/>
  <rect x="536" y="100" width="139" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="605" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. inspect</text>
  <text x="605" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">residual field for</text>
  <text x="605" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">structure, not just size</text>
  <line x1="678" y1="152" x2="696" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#calfit-a)"/>
  <rect x="701" y="100" width="139" height="104" rx="9" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.5"/>
  <text x="770" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">5. record</text>
  <text x="770" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">against camera serial</text>
  <text x="770" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">and date</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Stage 4 is the one most often skipped, and the one that finds an unmodelled effect.</text>
</svg>

*Figure 3 — Five stages; the fourth is where a bad fit is caught.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Single altitude | Focal length uncertain | Add a second altitude |
| Nadir only | k1 uncertain | Add obliques |
| One flight direction | Principal point uncertain | Add a cross |
| Few tie points near the corners | Distortion extrapolated | Choose views with corner coverage |
| All terms solved | Low RMS, unstable values | Fix k3 and tangential |
| No control or camera positions | Scale-free, focal undetermined | Supply either |
| Tie points from a poor reconstruction | Calibration inherits the errors | Fix the matching first |
| Fisheye lens | Divergent radial terms | Use the fisheye model |

The corner-coverage row deserves attention because it is easy to satisfy and easy to miss. Distortion is determined almost entirely by points far from the image centre, so a set of views whose tie points cluster in the middle produces a distortion model that is extrapolated everywhere it matters.

```python
import numpy as np


def corner_coverage(image_points: list[np.ndarray],
                    image_size: tuple[int, int]) -> dict:
    """What share of the frame's outer region carries correspondences."""
    w, h = image_size
    cx, cy = w / 2, h / 2
    max_r = float(np.hypot(cx, cy))

    radii = []
    for pts in image_points:
        p = pts.reshape(-1, 2)
        radii.extend(np.hypot(p[:, 0] - cx, p[:, 1] - cy) / max_r)

    r = np.asarray(radii)
    outer = float((r > 0.7).mean())
    return {"points": int(r.size), "outer_region_fraction": outer,
            "adequate": outer > 0.15,
            "note": ("corner coverage is adequate" if outer > 0.15 else
                     "few correspondences beyond 70 % of the frame radius — "
                     "the distortion model is extrapolated at the edges")}
```

## Verification snippet

```python
import cv2
import numpy as np


def holdout_check(object_points, image_points, image_size,
                  *, holdout: int = 5) -> dict:
    """Calibrate on most views and test on the rest.

    A calibration that fits its own views and fails on held-out ones has
    fitted noise, which is exactly what over-parameterisation produces and
    exactly what an in-sample RMS cannot show.
    """
    n = len(object_points)
    if n <= holdout + 5:
        return {"note": "not enough views for a holdout"}

    train_obj, train_img = object_points[:-holdout], image_points[:-holdout]
    test_obj, test_img = object_points[-holdout:], image_points[-holdout:]

    rms, K, dist, _, _ = cv2.calibrateCamera(train_obj, train_img, image_size, None, None,
                                             flags=cv2.CALIB_FIX_K3 | cv2.CALIB_ZERO_TANGENT_DIST)
    errors = []
    for obj, img in zip(test_obj, test_img):
        ok, rvec, tvec = cv2.solvePnP(obj, img, K, dist)
        if not ok:
            continue
        proj, _ = cv2.projectPoints(obj, rvec, tvec, K, dist)
        errors.append(float(np.mean(np.linalg.norm(
            proj.reshape(-1, 2) - img.reshape(-1, 2), axis=1))))

    test_rms = float(np.mean(errors)) if errors else float("nan")
    return {"train_rms_px": float(rms), "test_rms_px": test_rms,
            "ratio": test_rms / max(float(rms), 1e-9),
            "overfitted": test_rms > 2 * float(rms)}
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="hold-t hold-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="hold-t">Training and holdout error against the number of free parameters</title>
  <desc id="hold-d">Two curves against the number of free calibration parameters, from four to nine. The training error falls steadily from zero point nine pixels to zero point five as parameters are added. The holdout error falls to a minimum of zero point six at six parameters and then rises to one point four at nine, the classic overfitting shape. A marker at six parameters shows the best generalising model, corresponding to focal length, principal point and two radial terms.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="110" y1="60" x2="110" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="110" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="150" y="302">4</text><text x="290" y="302">5</text><text x="430" y="302">6</text>
    <text x="570" y="302">7</text><text x="710" y="302">9</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">free parameters</text>
  <text x="56" y="170" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 56 170)">error</text>
  <polyline points="150,120 290,152 430,178 570,196 710,208" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <text x="600" y="228" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--primary-700)">training error — always falls</text>
  <polyline points="150,128 290,146 430,162 570,120 710,72" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="640" y="66" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">holdout error — rises past six</text>
  <circle cx="430" cy="162" r="7" fill="var(--accent-green)"/>
  <text x="430" y="146" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">best: f, cx, cy, k1, k2</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">An in-sample RMS cannot show this, which is why the holdout is worth the five views.</text>
</svg>

*Figure 2 — The reason to disable parameters rather than solve them.*

## Getting the correspondences in the first place

The calibration above needs object points and image points, and on an aerial flight those come from a reconstruction rather than from a target. Two sources work, with different trade-offs.

**Tie points from a completed reconstruction** are plentiful and free. Their object coordinates come from the same solution whose intrinsics are being estimated, which sounds circular and is acceptable in practice provided the reconstruction was well controlled: the geometry constrains the solution, and re-solving the intrinsics against the resulting points refines rather than invents them.

**Surveyed points visible in the imagery** — control targets, or any identifiable feature whose coordinates were measured — are independent and far fewer. A handful of them scattered across the frame is worth more than thousands of tie points clustered in the middle, because they break the circularity.

The arrangement that works uses both: tie points for coverage and surveyed points as an independent check on the result, which is exactly the holdout above with better data.

## When to escalate

- **The uncertainties are large despite a full calibration pattern.** The tie points may be poor. Look at the reconstruction before the calibration.
- **The lens is fisheye or strongly wide-angle.** Use the fisheye model; radial terms fitted to it will fit the views and diverge outside them.
- **Calibrations vary substantially between flights of the same camera.** Beyond the expected thermal drift, that means the geometry is not constraining the solve. Compare the reported uncertainties across the flights.

## Related

- [Camera Calibration and Lens Models in Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/)
- [Deciding When to Fix Versus Optimise Intrinsics](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/deciding-when-to-fix-versus-optimise-intrinsics/)
- [Automating Camera Intrinsic Matrix Extraction](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/automating-camera-intrinsic-matrix-extraction/)

← [Camera Calibration and Lens Models in Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fitting a Brown–Conrady Model from a Calibration Flight",
  "description": "Solve camera intrinsics from aerial tie points rather than a checkerboard: fly a pattern that makes each parameter observable, disable the terms that should be near zero, report parameter uncertainties, and validate on held-out views.",
  "step": [
    {"@type": "HowToStep", "name": "Fly variation, not more of the same", "text": "A second altitude constrains focal length, a cross constrains the principal point and obliques constrain the radial terms; more images of one geometry fix none of them."},
    {"@type": "HowToStep", "name": "Disable parameters by default", "text": "Every free term can absorb error from the others, and on a modern drone lens the third radial and both tangential terms are genuinely near zero."},
    {"@type": "HowToStep", "name": "Report the parameter uncertainties", "text": "A low RMS with a large focal-length uncertainty is an underdetermined solve that happened to fit, and the uncertainties are what distinguish it from a good one."},
    {"@type": "HowToStep", "name": "Check corner coverage", "text": "Distortion is determined by correspondences far from the image centre, so tie points clustered in the middle produce a model extrapolated everywhere it matters."},
    {"@type": "HowToStep", "name": "Validate on held-out views", "text": "A calibration that fits its own views and fails on others has fitted noise, which an in-sample residual cannot reveal."}
  ]
}
</script>
