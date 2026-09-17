---
title: "Camera Calibration and Lens Models in Python"
description: "Brown–Conrady, fisheye and the decision to fix or optimise intrinsics. Why a self-calibrating bundle adjustment bends a survey into a dome, and how to stop it."
slug: camera-calibration-and-lens-models-in-python
type: topic
breadcrumb: "Camera Calibration"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Camera Calibration and Lens Models in Python

A reconstruction can be internally perfect and geometrically wrong. Every image aligns, every tie point reprojects to a fraction of a pixel, and the resulting surface is bowed upward in the middle by forty centimetres over a two-hundred-metre site. The bundle adjustment found a self-consistent solution in which a slightly wrong lens model is compensated by a slightly wrong terrain — and with nadir imagery over flat ground, those two errors are almost indistinguishable.

Camera calibration is where that failure is prevented or created. This page covers the lens models in use, what each parameter does, the decision to fix or optimise the intrinsics, and the flight and control patterns that make a self-calibration safe. It underpins everything in [automated image alignment and feature matching workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/).

**Audience and prerequisites.** Python 3.10+, OpenCV, and a survey with either a calibration flight or well-distributed ground control. The failure this page addresses is invisible without one of the two.

## Prerequisites

| Library / tool | Minimum version | Install command | Role |
| --- | --- | --- | --- |
| `opencv-python` | ≥ 4.8 | `pip install opencv-python` | Calibration solvers, both models |
| `numpy` | ≥ 1.24 | `pip install numpy` | Residual analysis |
| `scipy` | ≥ 1.10 | `pip install scipy` | Surface fitting for dome detection |
| OpenSfM / ODM | ≥ 0.9 | see the setup guide | Where the intrinsics are consumed |

## Conceptual architecture

A lens model maps a direction in space to a pixel. The standard for drone cameras is the Brown–Conrady model: a pinhole projection with focal length and principal point, corrected by radial terms that describe barrel or pincushion distortion and tangential terms that describe a lens not quite parallel to the sensor.

Three radial coefficients and two tangential ones cover almost every rectilinear drone lens. A fisheye needs a different model entirely, because the projection is not a pinhole and fitting radial corrections to it produces coefficients that fit the calibration images and diverge outside them.

The parameter that matters most for survey accuracy is the first radial coefficient, and the reason is geometric: a small error in it changes the apparent scale toward the frame edges, which the bundle adjustment can absorb by tilting the surface. The interaction is strongest when every image looks straight down from the same height — which is exactly a standard mapping flight.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="dome-t dome-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dome-t">How a small lens error becomes a domed surface</title>
  <desc id="dome-d">A cross-section through a survey. The true ground is flat. With a slightly overestimated radial distortion coefficient, the reconstruction compensates by bowing the surface upward in the middle, reaching forty centimetres over two hundred metres, while every tie point still reprojects to under half a pixel. A second panel shows the same survey flown with a cross pattern and oblique frames, where the same lens error cannot be absorbed by a surface deformation and instead shows up as a reprojection residual. A note states that the first case is undetectable from the residuals alone.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">nadir only — error absorbed</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">cross plus obliques — error exposed</text>
  <line x1="50" y1="80" x2="380" y2="80" stroke="var(--primary)" stroke-width="2"/>
  <g stroke="var(--primary)" stroke-width="1.2" opacity="0.6">
    <line x1="90" y1="86" x2="90" y2="110"/><line x1="160" y1="86" x2="160" y2="110"/>
    <line x1="230" y1="86" x2="230" y2="110"/><line x1="300" y1="86" x2="300" y2="110"/>
    <line x1="350" y1="86" x2="350" y2="110"/>
  </g>
  <line x1="50" y1="230" x2="380" y2="230" stroke="var(--text-soft)" stroke-width="2.2" stroke-dasharray="7 4"/>
  <text x="60" y="252" text-anchor="start" font-size="11" fill="var(--text-soft)">true ground</text>
  <path d="M50,230 Q215,176 380,230" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="215" y="166" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">+40 cm dome</text>
  <text x="215" y="286" text-anchor="middle" font-size="11.5" fill="var(--text)">reprojection residual: 0.4 px</text>
  <text x="215" y="308" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">nothing looks wrong</text>
  <line x1="480" y1="80" x2="810" y2="80" stroke="var(--primary)" stroke-width="2"/>
  <g stroke="var(--primary)" stroke-width="1.2" opacity="0.6">
    <line x1="520" y1="86" x2="520" y2="110"/><line x1="590" y1="86" x2="590" y2="110"/>
    <line x1="660" y1="86" x2="660" y2="110"/><line x1="730" y1="86" x2="730" y2="110"/>
    <line x1="780" y1="86" x2="780" y2="110"/>
  </g>
  <g stroke="var(--accent-green)" stroke-width="1.4">
    <line x1="500" y1="96" x2="540" y2="134"/><line x1="790" y1="96" x2="750" y2="134"/>
  </g>
  <text x="645" y="152" text-anchor="middle" font-size="11" fill="var(--accent-green)">oblique views constrain the model</text>
  <line x1="480" y1="230" x2="810" y2="230" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="645" y="252" text-anchor="middle" font-size="11" fill="var(--text-soft)">surface stays flat</text>
  <text x="645" y="286" text-anchor="middle" font-size="11.5" fill="var(--text)">reprojection residual: 1.3 px</text>
  <text x="645" y="308" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">the error is visible</text>
  <text x="430" y="368" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">A worse residual on a correct surface, and a beautiful residual on a bent one.</text>
  <text x="430" y="396" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why residuals alone cannot validate a self-calibrated nadir survey.</text>
</svg>

*Figure 1 — The failure the whole page exists to prevent, and the flight pattern that prevents it.*

## Step 1: Calibrate from a dedicated flight

A calibration flight is a short pattern over a textured area at several altitudes with a cross and obliques. Its purpose is to make the intrinsics observable — to fly the geometry that the mapping flight deliberately does not.

```python
import cv2
import numpy as np


def calibrate_from_points(object_points: list[np.ndarray],
                          image_points: list[np.ndarray],
                          image_size: tuple[int, int],
                          *, fix_tangential: bool = False) -> dict:
    """Solve Brown–Conrady intrinsics from correspondences.

    Fixing the tangential terms is usually right for a modern drone camera:
    sensor-lens alignment is good enough that they solve to near zero, and
    leaving them free lets them absorb error that belongs elsewhere.
    """
    flags = cv2.CALIB_RATIONAL_MODEL
    if fix_tangential:
        flags |= cv2.CALIB_ZERO_TANGENT_DIST

    rms, K, dist, rvecs, tvecs = cv2.calibrateCamera(
        object_points, image_points, image_size, None, None, flags=flags,
        criteria=(cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 100, 1e-6))

    return {"rms_px": float(rms),
            "focal_px": (float(K[0, 0]), float(K[1, 1])),
            "principal_point": (float(K[0, 2]), float(K[1, 2])),
            "k": [float(d) for d in dist.ravel()[:3]],
            "p": [float(d) for d in dist.ravel()[3:5]],
            "K": K, "dist": dist, "views": len(object_points)}
```

An RMS above about one pixel means the model does not fit the lens, which on a rectilinear camera usually means the correspondences are poor and on a wide lens may mean the wrong model. The fisheye case is covered in [fitting a Brown–Conrady model from a calibration flight](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/fitting-a-brown-conrady-model-from-a-calibration-flight/).

## Step 2: Decide whether to fix the intrinsics

Three positions are defensible and the choice depends on the survey's geometry and control.

**Fix the intrinsics** from a prior calibration when the mapping flight is nadir-only with weak control. The lens is not observable in that geometry, so letting the solver adjust it invites the dome.

**Optimise them** when the flight includes obliques, varied altitude or a cross pattern, and when good control exists. The self-calibration is then constrained and will beat a laboratory calibration, because it reflects the lens as flown — temperature, vibration and all.

**Optimise a subset** — focal length and the first radial term, with the rest fixed — as the middle position. It captures the parameters that genuinely drift while denying the solver the freedom to absorb a surface error.

```python
def intrinsics_policy(flight: dict, control: dict) -> dict:
    """Which intrinsics to free, given the survey's geometry and control."""
    has_obliques = flight.get("oblique_fraction", 0.0) > 0.05
    varied_altitude = flight.get("altitude_range_m", 0.0) > 0.15 * flight.get("altitude_m", 1)
    good_control = control.get("gcp_count", 0) >= 5 and control.get("well_distributed", False)

    if has_obliques and good_control:
        return {"policy": "optimise all", "reason": "geometry and control constrain the model"}
    if (has_obliques or varied_altitude) and control.get("gcp_count", 0) >= 3:
        return {"policy": "optimise focal and k1",
                "reason": "partial constraint; free only the parameters that drift"}
    return {"policy": "fix from prior calibration",
            "reason": "nadir-only with weak control — self-calibration will bend the surface"}
```

Encoding the policy rather than leaving it to a default is the point. Most reconstruction software self-calibrates by default, which is right for the geometry it was designed around and wrong for a standard nadir mapping flight with three control points.

## Step 3: Detect the dome before delivering anything

```python
import numpy as np


def detect_dome(x: np.ndarray, y: np.ndarray, residual_z: np.ndarray) -> dict:
    """Fit a quadratic surface to checkpoint residuals and report its curvature.

    A dome is a second-order term in the vertical residual across the site.
    Fitting it explicitly turns "the surface looks bowed" into a number in
    metres that can be compared against a tolerance.
    """
    x0, y0 = x.mean(), y.mean()
    dx, dy = x - x0, y - y0
    A = np.column_stack([dx ** 2 + dy ** 2, dx, dy, np.ones_like(dx)])
    coeffs, *_ = np.linalg.lstsq(A, residual_z, rcond=None)
    curvature = float(coeffs[0])

    span = float(np.hypot(dx, dy).max())
    sag = curvature * span ** 2
    resid = residual_z - A @ coeffs
    return {"curvature_per_m2": curvature,
            "sag_over_site_m": float(sag),
            "residual_after_fit_m": float(np.std(resid, ddof=1)),
            "domed": abs(sag) > 0.05,
            "note": ("a systematic dome or bowl is present — check the lens model"
                     if abs(sag) > 0.05 else "no significant curvature in the residuals")}
```

Checkpoints are what make this possible, and a survey without them cannot detect a dome at all — the reconstruction's own residuals are, as the figure shows, perfectly happy. The checkpoint discipline is in [checkpoint-based accuracy validation in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/).

## Step 4: Fly a calibration pattern that makes the model observable

A calibration flight and a mapping flight want opposite things. A mapping flight wants uniform coverage at constant altitude with the camera pointing down; a calibration flight wants the opposite of all three, because the parameters are only separable when the geometry varies.

Four elements make a calibration pattern work, and none of them takes long.

**Two altitudes.** Flying the same area at, say, 60 m and 100 m separates focal length from distance, which at a single altitude are confounded.

**A cross.** Lines in two perpendicular directions break the correlation between the principal point and a systematic tilt.

**Obliques.** A short orbit at 45° is what constrains the radial terms, because an oblique frame sees the ground at a range of distances within one image.

**A textured target area.** Not a checkerboard on the ground — at survey altitude a printed target is a few pixels. Textured ground with strong features in the frame corners is what the solver needs, because corner coverage is where the distortion terms are determined.

```python
def calibration_flight_plan(centre: tuple[float, float], *, base_altitude_m: float,
                            site_extent_m: float = 150.0) -> list[dict]:
    """A short pattern that makes the intrinsics observable.

    About eight minutes of flying, once per camera per season, which is far
    cheaper than discovering a domed survey after delivery.
    """
    return [
        {"type": "grid", "altitude_m": base_altitude_m, "heading_deg": 0,
         "extent_m": site_extent_m, "overlap": 0.8},
        {"type": "grid", "altitude_m": base_altitude_m, "heading_deg": 90,
         "extent_m": site_extent_m, "overlap": 0.8},
        {"type": "grid", "altitude_m": base_altitude_m * 1.7, "heading_deg": 45,
         "extent_m": site_extent_m, "overlap": 0.75},
        {"type": "orbit", "altitude_m": base_altitude_m, "pitch_deg": -45,
         "radius_m": site_extent_m / 2, "images": 24},
    ]
```

## Step 5: Store the calibration with the camera, not with the job

A calibration belongs to a physical camera and should be stored against its serial number, with the date and the conditions it was measured in. Two conventions make that useful rather than decorative.

Record the **temperature** if it is available. Focal length changes measurably with temperature on the small lenses drone cameras use, and a calibration measured at 5 °C applied to a survey flown at 30 °C carries a small systematic error.

Record the **flight the calibration came from**, so it can be re-derived. A calibration whose provenance is a spreadsheet cell is one nobody will trust in a year.

```python
from datetime import date


def store_calibration(serial: str, calibration: dict, *, source_flight: str,
                      temperature_c: float | None) -> dict:
    """A calibration record tied to the physical camera."""
    return {"camera_serial": serial, "measured_on": date.today().isoformat(),
            "source_flight": source_flight, "temperature_c": temperature_c,
            "focal_px": calibration["focal_px"],
            "principal_point": calibration["principal_point"],
            "k": calibration["k"], "p": calibration["p"],
            "rms_px": calibration["rms_px"], "views": calibration["views"]}


def calibration_age_warning(record: dict, *, max_age_days: int = 180) -> str | None:
    """Prompt a re-calibration before the stored one is too old to trust."""
    from datetime import datetime
    age = (datetime.now().date() - date.fromisoformat(record["measured_on"])).days
    if age > max_age_days:
        return (f"calibration for {record['camera_serial']} is {age} days old — "
                "re-fly the calibration pattern before relying on fixed intrinsics")
    return None
```

The age warning matters because a fixed-intrinsics policy is only as good as the calibration behind it. A camera that has been transported, serviced or simply used for six months has moved, and a stale calibration applied as fixed is worse than a constrained self-calibration.

## Why ground control is not a substitute

A common position is that enough ground control fixes any lens error, so calibration does not matter. It is half right in a way that is worth unpicking.

Control points constrain the reconstruction at the points themselves. A domed surface with control at five points is pulled down to the truth at those five locations and remains domed between them — the deformation redistributes rather than disappearing. With control only around the perimeter, which is the usual layout, the dome is anchored at the edges and free in the middle, which is the worst arrangement.

Control distributed across the interior does suppress doming substantially, and it is the reason a well-controlled survey can self-calibrate safely. But it takes more points than most projects place, and those points cost field time that a calibration flight does not.

The practical hierarchy is: fly a geometry that constrains the lens, calibrate the camera and store it, place control across the interior as well as the perimeter, and keep checkpoints to detect what the first three missed. Each step is cheap and each one catches a different failure, which is why doing one of them and skipping the rest is how domed surveys get delivered.

## Parameter deep-dive

| Parameter | Symbol | Typical | Effect |
| --- | --- | --- | --- |
| Focal length | `f` | 0.85–1.1 × width | Scale; drifts with temperature |
| Principal point | `cx, cy` | near centre | Offsets the whole frame; weakly observable in nadir |
| Radial 1 | `k1` | −0.1 to 0.1 | Dominant distortion; the dome's partner |
| Radial 2 | `k2` | −0.05 to 0.05 | Refines the edges |
| Radial 3 | `k3` | near 0 | Often best fixed at zero |
| Tangential | `p1, p2` | near 0 | Sensor-lens tilt; usually negligible |
| Model | — | Brown–Conrady | Fisheye lenses need their own model |
| Self-calibration | — | geometry-dependent | Default on in most software |

## Verification and output inspection

```python
import numpy as np


def compare_calibrations(a: dict, b: dict, image_width: int) -> dict:
    """Do two calibrations of the same camera agree?

    Focal length is compared as a fraction of image width so the number is
    interpretable, and k1 in absolute terms because its scale is fixed.
    """
    df = abs(a["focal_px"][0] - b["focal_px"][0]) / image_width
    dk1 = abs(a["k"][0] - b["k"][0])
    dpp = float(np.hypot(a["principal_point"][0] - b["principal_point"][0],
                         a["principal_point"][1] - b["principal_point"][1]))

    problems = []
    if df > 0.005:
        problems.append(f"focal length differs by {df:.3%} of image width")
    if dk1 > 0.01:
        problems.append(f"k1 differs by {dk1:.4f}")
    if dpp > 0.01 * image_width:
        problems.append(f"principal point differs by {dpp:.0f} px")
    return {"focal_delta_fraction": df, "k1_delta": dk1,
            "principal_point_delta_px": dpp, "problems": problems,
            "consistent": not problems}
```

Two calibrations of the same camera that disagree materially mean one of them was poorly constrained, and comparing a fresh calibration against the stored one before every season is a cheap way to catch a lens that has been knocked.

<svg viewBox="0 0 880 458" role="img" aria-labelledby="lensterm-t lensterm-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="lensterm-t">The terms of a Brown-Conrady model and what each corrects</title>
  <desc id="lensterm-d">Four rows. The focal length sets image scale and trades directly against the reconstruction's overall scale, which is why it is the parameter a weak network most easily absorbs an error into. The principal point locates the optical axis on the sensor and shifts the whole image; a poorly determined one leans the model. The radial terms k1, k2 and k3 describe how straight lines bow outward or inward with distance from the centre, and k1 does the overwhelming majority of the work on a drone lens. The tangential terms p1 and p2 describe decentring where the lens elements are not perfectly parallel to the sensor, and are small on most modern cameras.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="458" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">focal length</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">image scale — the parameter a weak network most easily absorbs error into</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">principal point</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">where the optical axis meets the sensor; poorly determined, it leans the model</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">radial k1, k2, k3</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">how straight lines bow with radius — k1 does most of the work</text>
  <rect x="60" y="314" width="760" height="74" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="94" y="342" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">tangential p1, p2</text>
  <text x="94" y="366" text-anchor="start" font-size="11.5" fill="var(--text)">decentring, where elements are not parallel to the sensor — usually small</text>
  <text x="440" y="426" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Freeing a term the survey does not constrain lets it absorb error from elsewhere.</text>
</svg>

*Figure 3 — Four groups, very unequal in how much they matter.*

<svg viewBox="0 0 880 310" role="img" aria-labelledby="calflight-t calflight-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="calflight-t">A calibration flight compared with self-calibration on the job</title>
  <desc id="calflight-d">Two columns. The dedicated calibration flight column notes strong geometry with convergent views and varied camera roll, a result that is a property of the camera rather than of the site, reusable across every survey that camera flies, and the need to repeat it after any impact or lens change. The self-calibration on the survey column notes that the geometry is whatever the survey happened to be, that on a nadir grid with perimeter control the parameters are weakly determined, that the result is entangled with that site's terrain, and that it is free.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">a dedicated calibration flight</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">convergent views, varied roll</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">a property of the camera, not the site</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">reusable across every survey</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">repeat after an impact or lens change</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">self-calibration on the job</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">whatever geometry the survey had</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">weakly determined on a nadir grid</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">entangled with that site's terrain</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">free, which is its whole argument</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Twenty minutes of flying once buys the constraint that every later nadir survey lacks.</text>
</svg>

*Figure 4 — The trade is twenty minutes against a parameter nothing else constrains.*

## Troubleshooting

**The surface is domed and the residuals are excellent.**
Self-calibration absorbed a lens error. Fix the intrinsics from a prior calibration, or re-fly with obliques.

**The calibration RMS is above a pixel.**
Poor correspondences, too few views, or the wrong model for a wide lens. Check the number of views before the model: a solve from a handful of images is unconstrained whatever the lens.

**k3 solves to a large value.**
Over-parameterisation. Fix it at zero unless the lens genuinely needs it.

**Two flights of the same camera give different intrinsics.**
Expected to a degree — focal length drifts with temperature — but a large difference means one flight did not constrain the model.

**Undistorted images look worse at the edges.**
The coefficients are being extrapolated beyond the calibration's coverage. Calibrate with points across the whole frame, including the corners, because the distortion terms are determined almost entirely by what happens away from the centre.

**A fisheye lens produces divergent corrections.**
The wrong model. Use the fisheye solver, not radial terms on a pinhole projection; radial terms fitted to a fisheye match the calibration images closely and diverge outside their coverage.

**The reconstruction rejects the supplied intrinsics and solves its own.**
Most engines treat a supplied calibration as an initial estimate unless told otherwise. Setting the parameters as fixed is a separate option from supplying them, and forgetting it produces a self-calibration with a good starting point rather than a fixed one.

## Related

- [Fitting a Brown–Conrady Model from a Calibration Flight](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/fitting-a-brown-conrady-model-from-a-calibration-flight/)
- [Deciding When to Fix Versus Optimise Intrinsics](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/deciding-when-to-fix-versus-optimise-intrinsics/)
- [Handling Rolling Shutter in Fast Flight Lines](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/handling-rolling-shutter-in-fast-flight-lines/)
- [Diagnosing Doming and Bowl Effect in Reconstructions](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/camera-calibration-and-lens-models-in-python/diagnosing-doming-and-bowl-effect-in-reconstructions/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)

← [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {"@type": "Question", "name": "Why is a reconstruction domed when its residuals are excellent?", "acceptedAnswer": {"@type": "Answer", "text": "Self-calibration absorbed a lens error by deforming the surface. With nadir imagery from a constant altitude, a small radial distortion error and a bowed terrain are almost indistinguishable to the bundle adjustment, so the solution is internally consistent and geometrically wrong."}},
    {"@type": "Question", "name": "Should camera intrinsics be fixed or optimised?", "acceptedAnswer": {"@type": "Answer", "text": "Fix them for nadir-only flights with weak control, where the lens is not observable. Optimise them when the flight includes obliques or varied altitude and good control exists, because a self-calibration then reflects the lens as flown."}},
    {"@type": "Question", "name": "How can doming be detected?", "acceptedAnswer": {"@type": "Answer", "text": "Fit a quadratic surface to checkpoint residuals across the site and read off the sag. The reconstruction's own residuals cannot detect it, because the error was absorbed into the solution."}},
    {"@type": "Question", "name": "Why does the third radial coefficient solve to a large value?", "acceptedAnswer": {"@type": "Answer", "text": "Over-parameterisation. For most drone lenses two radial terms are sufficient, and leaving a third free lets it absorb error that belongs elsewhere; fix it at zero unless the lens genuinely needs it."}}
  ]
}
</script>
