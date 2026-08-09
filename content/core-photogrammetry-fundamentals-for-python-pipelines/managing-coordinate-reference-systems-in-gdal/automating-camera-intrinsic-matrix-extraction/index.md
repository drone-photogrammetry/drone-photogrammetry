---
title: "Automating Camera Intrinsic Matrix Extraction"
description: "Extract and validate the camera intrinsic matrix (K) from UAV EXIF metadata in Python, with deterministic focal-length, principal-point, and fallback routing for mixed-fleet photogrammetry pipelines."
slug: automating-camera-intrinsic-matrix-extraction
type: article
breadcrumb: "Camera Intrinsic Matrix Extraction"
datePublished: 2026-02-18
dateModified: 2026-06-25
---

# Automating Camera Intrinsic Matrix Extraction

You run a batch of imagery from a mixed UAV fleet through Structure-from-Motion and the reconstruction either refuses to converge or produces an orthomosaic that is visibly stretched, sheared, or scaled wrong — yet the same pipeline worked perfectly last week on a single airframe. The usual culprit is the camera intrinsic matrix (`K`): a focal length transcribed by hand, a value scraped from an unverified EXIF dump, or a single hardcoded `K` reused across two payloads with different sensors. When `K` is wrong, every 2D-to-3D projection is wrong, so bundle adjustment diverges and georeferencing drifts. This page shows how to extract and validate `K` automatically at ingest, before a single feature is detected, so a swapped gimbal or a firmware revision can no longer silently corrupt a run.

## Why intrinsic errors surface downstream, not at ingest

The intrinsic matrix defines the optical projection geometry of the payload — it maps 3D scene rays onto the 2D pixel grid. UAV manufacturers do not store `K` directly; they store focal length in millimetres and sensor dimensions, and the pipeline is expected to derive pixel-space focal lengths (`fx`, `fy`) itself. That derivation is deterministic, but the *inputs* are fragile, which is why a bad `K` rarely throws an error at the point it is built and instead detonates later inside the solver.

The conversion from physical millimetres to pixels is:

$$f_x = \frac{f_{\text{mm}}}{w_{\text{sensor}}}\, W_{\text{px}} \qquad f_y = \frac{f_{\text{mm}}}{h_{\text{sensor}}}\, H_{\text{px}}$$

The principal point $(c_x, c_y)$ defaults to the image centre $(W_{\text{px}}/2,\ H_{\text{px}}/2)$ unless a measured calibration value is available. Lens distortion coefficients (`k1, k2, p1, p2, k3`) live separately in EXIF MakerNotes or manufacturer calibration files (`.cal`, `.xml`); they are applied during undistortion and must **never** be folded into the `3×3` intrinsic matrix.

Three input failures account for nearly every corrupted `K` in a fleet pipeline:

- **Stripped MakerNotes.** Aggressive post-processing (DJI Fly exports, Lightroom round-trips, automated cloud uploaders) drops proprietary calibration tags, so the principal point and distortion silently fall back to defaults.
- **35 mm-equivalent focal length misuse.** `FocalLengthIn35mmFilm` is populated for marketing and is wrong for metric calibration — using it inflates `fx`/`fy` by the crop factor and guarantees solver divergence.
- **Non-square pixel artefacts.** Older payloads or transcoded video frames can present `fx ≠ fy`. Modern UAV cameras hold `|fx - fy| / max(fx, fy) < 0.02`; a larger spread signals corrupted EXIF or a wrong sensor-dimension override.

Because `K` is consumed by every later stage, it has to be validated at the boundary. This is the calibration dependency that feeds both the [feature detection algorithms for drone imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/) that match keypoints across frames and the spatial-reference enforcement covered in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/), where the projected point cloud must land in the correct datum.

<svg viewBox="0 0 760 506" role="img" aria-label="Data flow for automated intrinsic matrix extraction. A UAV JPG or TIFF on disk is read by exifread to obtain the real focal length in millimetres and the image width and height in pixels. From those the pipeline derives the pixel intrinsics fx, fy, cx, and cy. These pass into a validation gate that checks focal symmetry, principal-point drift, and focal plausibility. Frames that pass emit a normalized 3 by 3 K matrix to K_matrix.npy. Frames that fail branch sideways into a priority-ordered fallback chain: first a manufacturer calibration file, then a self-calibration seed, then a fleet baseline registry mapping camera model to K." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>Automated extraction and validation of the camera intrinsic matrix K</title>
  <desc>A vertical pipeline reads EXIF focal length and image dimensions from a UAV frame, derives the pixel intrinsics fx, fy, cx, cy, and routes them through a validation gate. Passing frames emit a 3x3 K to a .npy file; failing frames fall through a manufacturer calibration file, a self-calibration seed, and a fleet baseline registry.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="506" fill="var(--surface)"/>
  <defs>
    <marker id="cik-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.55" marker-end="url(#cik-arrow)">
    <path d="M250,80 L250,108"/>
    <path d="M250,166 L250,194"/>
    <path d="M250,252 L250,280"/>
    <path d="M250,346 L250,398"/>
    <path d="M410,312 L470,312"/>
    <path d="M605,338 L605,366"/>
    <path d="M605,420 L605,448"/>
  </g>
  <text x="264" y="376" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">pass</text>
  <text x="438" y="302" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">fail</text>
  <!-- input -->
  <rect x="90" y="24" width="320" height="56" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="47" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">UAV JPG / TIFF on disk</text>
  <text x="250" y="66" text-anchor="middle" font-size="12" fill="var(--muted)">mixed fleet · per-frame EXIF</text>
  <!-- exifread -->
  <rect x="90" y="110" width="320" height="56" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="133" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">exifread.process_file()</text>
  <text x="250" y="152" text-anchor="middle" font-size="12" fill="var(--muted)">real FocalLength (mm) · image W × H px</text>
  <!-- derive -->
  <rect x="90" y="196" width="320" height="56" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="219" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Derive pixel intrinsics</text>
  <text x="250" y="238" text-anchor="middle" font-size="12" fill="var(--muted)">fx, fy = f / sensor × px · cx, cy = centre</text>
  <!-- gate -->
  <rect x="90" y="280" width="320" height="64" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="250" y="307" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Validation gate</text>
  <text x="250" y="326" text-anchor="middle" font-size="12" fill="var(--primary-700)">focal symmetry · PP drift · focal plausibility</text>
  <!-- pass output -->
  <rect x="90" y="398" width="320" height="56" rx="10" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="250" y="421" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Emit 3×3 K → K_matrix.npy</text>
  <text x="250" y="440" text-anchor="middle" font-size="12" fill="var(--muted)">skew = 0 · K[2,2] = 1</text>
  <!-- fallback header -->
  <text x="605" y="278" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">fallback · priority order</text>
  <!-- f1 -->
  <rect x="470" y="288" width="270" height="50" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="605" y="309" text-anchor="middle" font-size="13" font-weight="600" fill="var(--text)">Manufacturer .cal / .xml</text>
  <text x="605" y="326" text-anchor="middle" font-size="11.5" fill="var(--muted)">bundled with flight log</text>
  <!-- f2 -->
  <rect x="470" y="366" width="270" height="50" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="605" y="387" text-anchor="middle" font-size="13" font-weight="600" fill="var(--text)">Self-calibration seed</text>
  <text x="605" y="404" text-anchor="middle" font-size="11.5" fill="var(--muted)">fx = fy = 0.8 · max(W, H)</text>
  <!-- f3 -->
  <rect x="470" y="448" width="270" height="50" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="605" y="469" text-anchor="middle" font-size="13" font-weight="600" fill="var(--text)">Fleet baseline registry</text>
  <text x="605" y="486" text-anchor="middle" font-size="11.5" fill="var(--muted)">CameraModel → K lookup</text>
</svg>

<svg viewBox="0 0 840 380" role="img" aria-labelledby="K-t K-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="K-t">The intrinsic matrix and where each entry comes from</title>
  <desc id="K-d">The three-by-three camera intrinsic matrix K drawn as a grid, with each non-zero entry annotated by its source. The focal lengths in pixels on the diagonal come from the EXIF focal length in millimetres divided by the sensor pixel pitch, which itself must be derived from the sensor width and the image width because EXIF rarely states pitch directly. The principal point entries in the third column default to the image centre but are only correct if the sensor is centred, which is why they are refined during calibration. The bottom row is structural. A caption warns that using the thirty-five millimetre equivalent focal length here is the single most common error, because it silently rescales the whole reconstruction.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="380" fill="var(--surface)"/>
  <path d="M120,60 H400 V240 H120 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.6"/>
  <g stroke="var(--border-strong)" stroke-width="1" opacity="0.8">
    <line x1="213" y1="60" x2="213" y2="240"/>
    <line x1="307" y1="60" x2="307" y2="240"/>
    <line x1="120" y1="120" x2="400" y2="120"/>
    <line x1="120" y1="180" x2="400" y2="180"/>
  </g>
  <g font-size="14" font-weight="700" fill="var(--text)">
    <text x="166" y="96" text-anchor="middle">fx</text>
    <text x="260" y="96" text-anchor="middle">0</text>
    <text x="353" y="96" text-anchor="middle">cx</text>
    <text x="166" y="156" text-anchor="middle">0</text>
    <text x="260" y="156" text-anchor="middle">fy</text>
    <text x="353" y="156" text-anchor="middle">cy</text>
    <text x="166" y="216" text-anchor="middle">0</text>
    <text x="260" y="216" text-anchor="middle">0</text>
    <text x="353" y="216" text-anchor="middle">1</text>
  </g>
  <text x="260" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">K — intrinsic matrix</text>
  <g font-size="11.5" fill="var(--text)">
    <text x="440" y="86" text-anchor="start" font-weight="700" fill="var(--primary-700)">fx, fy</text>
    <text x="440" y="106" text-anchor="start">focal length (mm) ÷ pixel pitch (mm/px)</text>
    <text x="440" y="126" text-anchor="start">pitch = sensor width ÷ image width</text>
    <text x="440" y="166" text-anchor="start" font-weight="700" fill="var(--accent-violet)">cx, cy</text>
    <text x="440" y="186" text-anchor="start">image centre as a starting value only —</text>
    <text x="440" y="206" text-anchor="start">refined by self-calibration, never assumed final</text>
  </g>
  <rect x="120" y="272" width="600" height="76" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="420" y="300" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">Do not use the 35 mm equivalent focal length here.</text>
  <text x="420" y="322" text-anchor="middle" font-size="11.5" fill="var(--text)">It is the physical focal length rescaled to a different sensor, so it rescales the whole reconstruction —</text>
  <text x="420" y="340" text-anchor="middle" font-size="11.5" fill="var(--text)">a model that looks correct and measures wrong by the crop factor.</text>
</svg>

*Figure 2 — Every entry in K is derived, not read. The two that come straight from EXIF are the two most often taken from the wrong tag.*

## Minimal reproducible solution

The function below is the core of the extractor: it reads the EXIF focal length and image dimensions, derives `fx`/`fy`/`cx`/`cy`, applies the validation thresholds, and returns an OpenCV-compatible `K` plus a structured report. Keep it under one screen; the production wrapper (CLI flags, directory walking, fallback loading) is layered around this without changing the maths.

```python
import os
from typing import Dict, Optional, Tuple

import numpy as np
import exifread
from PIL import Image


def extract_intrinsic_matrix(
    image_path: str,
    sensor_width_mm: float,
    sensor_height_mm: float,
    max_focal_dev_pct: float = 15.0,   # focal symmetry tolerance
    pp_tol_frac: float = 0.05,         # principal-point drift tolerance
    principal_point: Optional[Tuple[float, float]] = None,
) -> Tuple[np.ndarray, Dict]:
    """Derive and validate the 3x3 camera intrinsic matrix from EXIF."""
    with open(image_path, "rb") as f:
        tags = exifread.process_file(f, details=False)

    width_px, height_px = Image.open(image_path).size

    focal_tag = tags.get("EXIF FocalLength")          # real focal, NOT 35mm-equiv
    if focal_tag is None:
        raise ValueError(f"Missing EXIF FocalLength in {os.path.basename(image_path)}")
    focal_mm = float(focal_tag.values[0].num) / float(focal_tag.values[0].den)

    fx = (focal_mm / sensor_width_mm) * width_px      # pixel focal lengths
    fy = (focal_mm / sensor_height_mm) * height_px

    # Use a measured principal point when calibration supplies one, else centre.
    cx, cy = principal_point if principal_point else (width_px / 2.0, height_px / 2.0)

    focal_dev = abs(fx - fy) / max(fx, fy) * 100.0    # validation metrics
    pp_dev = max(abs(cx - width_px / 2.0) / width_px,
                 abs(cy - height_px / 2.0) / height_px)

    report = {
        "image": os.path.basename(image_path),
        "fx": fx, "fy": fy, "cx": cx, "cy": cy,
        "focal_deviation_pct": focal_dev,
        "pp_drift_frac": pp_dev,
        "passed": focal_dev <= max_focal_dev_pct and pp_dev <= pp_tol_frac,
    }

    K = np.array([[fx, 0.0, cx],
                  [0.0, fy, cy],
                  [0.0, 0.0, 1.0]], dtype=np.float64)
    return K, report
```

The validation thresholds baked into the defaults are the ones that matter in production UAV mapping:

- **Focal symmetry:** `|fx - fy| / max(fx, fy) ≤ 0.15`. Exceeding this means non-square pixels, EXIF corruption, or a wrong sensor-dimension override.
- **Principal-point drift:** `|cx - W/2| / W ≤ 0.05` and `|cy - H/2| / H ≤ 0.05`. Larger offsets indicate severe lens decentering or gimbal misalignment.
- **Focal plausibility:** `fx` should fall between `0.8 × W` and `1.5 × W`. Values outside this band almost always trace back to `FocalLengthIn35mmFilm` leaking into the calculation.

For automation, wrap this function in an `argparse` CLI so thresholds and fallbacks are version-controlled rather than edited inline:

| Flag | Type | Default | Purpose |
|------|------|---------|---------|
| `--image-dir` | `str` | `./input/` | Directory of UAV imagery to scan |
| `--sensor-width-mm` | `float` | `13.2` | Physical sensor width (1-inch sensor) |
| `--sensor-height-mm` | `float` | `8.8` | Physical sensor height (1-inch sensor) |
| `--max-focal-deviation-pct` | `float` | `15.0` | Max `%` spread between `fx` and `fy` |
| `--principal-point-tolerance-px` | `float` | `0.05` | Max optical-centre drift (fraction of dimension) |
| `--fallback-k` | `str` | `None` | Path to a pre-calibrated `K` `.npy` |
| `--output-matrix` | `str` | `K_matrix.npy` | Output path for the validated matrix |
| `--strict-validation` | `flag` | `False` | Abort on the first threshold breach |

## Edge-case matrix

| Input variant | Symptom in raw EXIF | Expected handling |
|---|---|---|
| MakerNotes stripped by post-processing | No principal point, no distortion tags | Fall back to image-centre `(W/2, H/2)`; flag run as uncalibrated |
| `FocalLengthIn35mmFilm` present, real `FocalLength` absent | `fx` ≈ 1.5–2.7× plausible | Reject: never substitute 35 mm-equivalent; require true focal |
| Transcoded video frame (`fx ≠ fy`) | `focal_deviation_pct` > 15 | Mark `passed=False`; route to fallback `K` |
| Zero denominator in focal rational | `ZeroDivisionError` on `num/den` | Guard the division; raise a typed `ValueError` |
| Mixed sensors in one `--image-dir` | Per-image `fx` values diverge | Group by `EXIF Model`; emit one `K` per model, not a fleet average |
| Cropped / digitally zoomed frame | Dimensions disagree with sensor mm | Recompute against the true output resolution, not the native sensor |

When validation fails, route to fallback strategies in priority order: first a manufacturer calibration file (`.cal`/`.xml` bundled with the flight log), then a self-calibration seed (`fx = fy = 0.8 × max(W, H)`, `cx = W/2`, `cy = H/2`) handed to `cv2.calibrateCamera` or a COLMAP `PINHOLE` model with `--ImageReader.single_camera 1`, and finally a version-controlled fleet registry mapping `CameraModel → K` for known payloads.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="dist-t dist-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dist-t">How an unmodelled radial distortion term shows up in the survey</title>
  <desc id="dist-d">Two panels over the same square grid of ground targets. On the left, the grid as reconstructed with the correct radial distortion coefficients: straight rows, uniform spacing, and residual arrows that are short and randomly oriented. On the right, the same grid reconstructed with the distortion left at zero: the rows bow outward toward the edges of the frame and the residual arrows grow with radius, all pointing away from the centre. A note states that the centre of the block is unaffected, which is why a check based only on central control passes.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <text x="215" y="40" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-green)">Distortion modelled</text>
  <g stroke="var(--border-strong)" stroke-width="1.2" fill="none">
    <path d="M70,70 H360"/><path d="M70,130 H360"/><path d="M70,190 H360"/><path d="M70,250 H360"/>
    <path d="M70,70 V250"/><path d="M142,70 V250"/><path d="M215,70 V250"/><path d="M287,70 V250"/><path d="M360,70 V250"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="70" cy="70" r="3.4"/><circle cx="215" cy="70" r="3.4"/><circle cx="360" cy="70" r="3.4"/>
    <circle cx="70" cy="190" r="3.4"/><circle cx="215" cy="160" r="3.4"/><circle cx="360" cy="190" r="3.4"/>
    <circle cx="70" cy="250" r="3.4"/><circle cx="215" cy="250" r="3.4"/><circle cx="360" cy="250" r="3.4"/>
  </g>
  <text x="215" y="286" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">residuals short and randomly oriented</text>
  <text x="645" y="40" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-red)">Distortion left at zero</text>
  <g stroke="var(--border-strong)" stroke-width="1.2" fill="none">
    <path d="M500,58 Q645,84 790,58"/><path d="M500,126 Q645,140 790,126"/>
    <path d="M500,194 Q645,182 790,194"/><path d="M500,262 Q645,238 790,262"/>
    <path d="M500,58 Q474,160 500,262"/><path d="M572,66 Q560,160 572,254"/>
    <path d="M645,84 V238"/><path d="M718,66 Q730,160 718,254"/><path d="M790,58 Q816,160 790,262"/>
  </g>
  <g stroke="var(--accent-red)" stroke-width="1.8">
    <line x1="500" y1="58" x2="484" y2="46"/><line x1="790" y1="58" x2="806" y2="46"/>
    <line x1="500" y1="262" x2="484" y2="274"/><line x1="790" y1="262" x2="806" y2="274"/>
    <line x1="572" y1="66" x2="566" y2="58"/><line x1="718" y1="66" x2="724" y2="58"/>
  </g>
  <circle cx="645" cy="160" r="4" fill="var(--accent-green)"/>
  <text x="645" y="286" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">error grows with radius from the centre</text>
  <text x="430" y="322" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">The block centre is right in both panels.</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Control placed only near the launch point therefore validates a reconstruction that is decimetres out at the edges.</text>
</svg>

*Figure 3 — Radial distortion is a radius-dependent error, so it hides exactly where surveyors are most tempted to put their control. Checking the corners is not optional here; it is the only place the fault is visible.*

## Verify the fix worked

After extraction, assert the matrix is structurally sound and physically plausible before letting it reach the solver. This block fails loudly rather than passing a quietly-wrong `K` downstream:

```python
import numpy as np

K, report = extract_intrinsic_matrix("input/DJI_0001.JPG", 13.2, 8.8)
W = 5472  # native sensor width in px for this payload

assert K.shape == (3, 3) and K[2, 2] == 1.0, "K is not a normalized 3x3"
assert K[0, 1] == 0.0 and K[1, 0] == 0.0, "skew must be zero for UAV pinhole"
assert 0.8 * W <= K[0, 0] <= 1.5 * W, f"fx={K[0,0]:.1f} implausible vs width {W}"
assert report["passed"], f"validation failed: {report}"
print(f"OK fx={K[0,0]:.1f} fy={K[1,1]:.1f} drift={report['pp_drift_frac']:.3%}")
```

A passing run prints `fx`/`fy` within a few percent of each other and a sub-5% principal-point drift; group the per-image reports by `EXIF Model` and confirm each model resolves to a single stable `K` before submitting the batch.

One more sanity check is worth running on every new camera model added to a fleet: compute the implied field of view from the extracted focal length and sensor size, and compare it with the manufacturer's published figure. A discrepancy of more than a couple of degrees almost always means the sensor dimensions were guessed rather than read, and it is far easier to catch here than in a reprojection error weeks later.

## When to escalate

- **Reprojection error stays high with a valid `K`.** If bundle adjustment still diverges after `K` passes every assert, the problem is lens distortion or pose, not intrinsics — move to camera self-calibration and the solver tuning in [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/).
- **The orthomosaic is correctly shaped but mislocated.** A correct `K` paired with a wrong datum or axis order still drifts on the ground; that is a spatial-reference fault — return to [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) and the survey-grid alignment in [coordinate transformation workflows in pyproj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).
- **Survey-grade absolute accuracy is required.** EXIF-derived intrinsics get SfM to converge but are not a substitute for a metric calibration target; tie the result to control as described in [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/).

## Related

- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)
- [Feature Detection Algorithms for Drone Imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)

← [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)
