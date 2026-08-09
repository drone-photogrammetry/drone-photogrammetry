---
title: "Detecting Checkerboard Targets with OpenCV"
description: "A chequered ground target has a corner defined by two edges, which survives blur that destroys everything else. Find it to a tenth of a pixel with a saddle-point refinement rather than a template match."
slug: detecting-checkerboard-targets-with-opencv
type: howto
breadcrumb: "Checkerboard Targets"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Detecting Checkerboard Targets with OpenCV

Template matching finds a chequered ground target to about a pixel, which at a 2 cm ground sample distance is 2 cm of avoidable error added to every control observation. The target's own geometry supports far better than that: the centre of a chequer is a *saddle point* in image intensity, and a saddle point can be located to a fraction of a pixel from the gradients around it, without any assumption about scale, rotation or illumination.

This page finds the target with a coarse search and then refines it to sub-pixel accuracy, which is where the accuracy actually comes from.

## Why the corner beats the pattern

A template match slides a picture of the target across the image and reports where the correlation peaks. Three properties limit it. The peak is quantised to whole pixels unless it is interpolated. The template must match the target's apparent *scale*, which changes with altitude and terrain. And it must match its *rotation*, which changes with the aircraft's heading.

The saddle-point view discards all three assumptions. At the centre of a two-by-two chequer, intensity increases along one diagonal and decreases along the other, so the second-derivative matrix has one positive and one negative eigenvalue — a determinant that is strongly negative. That property is invariant to rotation, to uniform scaling, and to any monotonic change in brightness, which is exactly the set of things that vary between frames.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="sad-t sad-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sad-t">Why the chequer centre is a saddle point</title>
  <desc id="sad-d">A two-by-two chequer with dark squares on one diagonal and light squares on the other. Two profiles are drawn through its centre. Along the dark-to-dark diagonal, intensity dips to a minimum at the centre. Along the light-to-light diagonal, intensity rises to a maximum at the same point. Because one direction has a minimum and the perpendicular direction has a maximum, the centre is a saddle, and the determinant of the second-derivative matrix is strongly negative there and near zero everywhere else. A note states that this property does not depend on the target's rotation, scale, or overall brightness.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="80" y="70" width="90" height="90" fill="var(--text)"/>
  <rect x="170" y="70" width="90" height="90" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1"/>
  <rect x="80" y="160" width="90" height="90" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1"/>
  <rect x="170" y="160" width="90" height="90" fill="var(--text)"/>
  <circle cx="170" cy="160" r="7" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <line x1="80" y1="70" x2="260" y2="250" stroke="var(--accent-red)" stroke-width="2" stroke-dasharray="5 4"/>
  <line x1="260" y1="70" x2="80" y2="250" stroke="var(--primary)" stroke-width="2" stroke-dasharray="5 4"/>
  <text x="170" y="284" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">the saddle point</text>
  <text x="500" y="66" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">along the dark diagonal</text>
  <line x1="360" y1="140" x2="640" y2="140" stroke="var(--border-strong)" stroke-width="1.2"/>
  <polyline points="360,96 420,110 480,140 500,148 520,140 580,110 640,96" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="500" y="176" text-anchor="middle" font-size="11" fill="var(--text)">a minimum at the centre</text>
  <text x="500" y="222" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">along the light diagonal</text>
  <line x1="360" y1="296" x2="640" y2="296" stroke="var(--border-strong)" stroke-width="1.2"/>
  <polyline points="360,296 420,282 480,252 500,244 520,252 580,282 640,296" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="500" y="332" text-anchor="middle" font-size="11" fill="var(--text)">a maximum at the same point</text>
  <text x="740" y="150" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">invariant to</text>
  <text x="740" y="176" text-anchor="middle" font-size="11.5" fill="var(--text)">rotation</text>
  <text x="740" y="198" text-anchor="middle" font-size="11.5" fill="var(--text)">uniform scale</text>
  <text x="740" y="220" text-anchor="middle" font-size="11.5" fill="var(--text)">brightness and contrast</text>
  <text x="430" y="366" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Exactly the three things a template match must be told, and the three that vary most between frames.</text>
</svg>

*Figure 1 — The geometric property the detector exploits. A saddle is defined by the relationship between two directions, which no change of viewpoint or exposure alters.*

## Minimal reproducible solution

Two stages: a cheap search for candidates using the saddle response, then a sub-pixel refinement on the best one.

```python
import cv2
import numpy as np


def saddle_response(gray: np.ndarray, sigma: float = 2.0) -> np.ndarray:
    """Negative determinant of the Hessian — large at chequer centres.

    Smoothing first sets the scale at which saddles are sought; sigma should
    be roughly a quarter of the expected square size in pixels.
    """
    g = cv2.GaussianBlur(gray.astype(np.float32), (0, 0), sigma)
    gxx = cv2.Sobel(g, cv2.CV_32F, 2, 0, ksize=3)
    gyy = cv2.Sobel(g, cv2.CV_32F, 0, 2, ksize=3)
    gxy = cv2.Sobel(g, cv2.CV_32F, 1, 1, ksize=3)
    det = gxx * gyy - gxy * gxy
    return np.maximum(-det, 0.0)          # saddles have a negative determinant


def find_target(gray: np.ndarray, search_centre: tuple[int, int],
                radius_px: int = 100, square_px: float = 24.0) -> tuple[float, float]:
    """Locate a chequer centre near a predicted position, to sub-pixel accuracy."""
    cx, cy = search_centre
    x0, y0 = max(0, cx - radius_px), max(0, cy - radius_px)
    x1 = min(gray.shape[1], cx + radius_px)
    y1 = min(gray.shape[0], cy + radius_px)
    patch = gray[y0:y1, x0:x1]
    if patch.size == 0:
        raise ValueError("search window falls outside the image")

    resp = saddle_response(patch, sigma=square_px / 4.0)
    _, peak, _, loc = cv2.minMaxLoc(resp)
    if peak <= 0:
        raise ValueError("no saddle response in the search window")

    # Sub-pixel refinement: cornerSubPix solves for the point where the
    # gradient is orthogonal to every edge vector in its neighbourhood, which
    # for a chequer is the saddle to a fraction of a pixel.
    corner = np.array([[loc]], dtype=np.float32)
    win = max(5, int(square_px // 2) | 1)
    cv2.cornerSubPix(
        patch, corner, (win, win), (-1, -1),
        (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 40, 0.001),
    )
    return float(corner[0, 0, 0] + x0), float(corner[0, 0, 1] + y0)
```

`cornerSubPix` is the part that produces the accuracy. It refines by requiring the image gradient at every pixel in a window to be perpendicular to the vector from the candidate to that pixel — a condition satisfied exactly at a saddle and only there — and converges to roughly a twentieth of a pixel on a well-exposed target.

The `sigma` and window sizes both derive from the target's apparent square size in pixels, which follows from the physical target size and the ground sample distance. Deriving them rather than fixing them is what makes the detector work at two altitudes without retuning.

## Edge-case matrix

| Condition | Effect on the response | Handling |
| --- | --- | --- |
| Target rotated | None — saddle is rotation-invariant | Works unchanged |
| Altitude changed | Square size in pixels changes | Derive sigma from the GSD |
| Partial shadow across the target | Response weakens, position holds | Usually still converges |
| Target partly occluded | Saddle destroyed if the centre is covered | Reject; use another frame |
| Motion blur | Response falls with the square of blur | Reject the frame, not the target |
| Specular glare on one square | Contrast inverted locally | Reject; the saddle sign flips |
| Repeating pattern nearby | Multiple candidate peaks | The search window resolves it |
| Target at the frame edge | Refinement window truncated | Reject; refinement is unreliable |

The repeating-pattern row is why the search window matters as much as the detector. Paving, roof tiles and farm buildings all produce saddle responses, and a whole-frame search finds dozens. Restricting the search to a window predicted from the flight log — the approach described in [how to auto-tag GCPs in drone images](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/how-to-auto-tag-gcps-in-drone-images/) — reduces the problem to picking the strongest peak in a region where only one target exists.

## Verify the fix worked

Sub-pixel accuracy is a claim, and it is testable by consistency: the same physical target observed in several frames should triangulate to a single ground point.

```python
import numpy as np


def assert_subpixel_consistency(observations: list[tuple[float, float]],
                                projections: list, tol_px: float = 0.3) -> None:
    """Observations of one target must agree after projection to the ground.

    Reprojects the triangulated position back into each frame and requires the
    departure from the measured pixel to be small — which is only achievable
    if the measurements were sub-pixel to begin with.
    """
    ground = _triangulate(observations, projections)
    errs = []
    for (u, v), P in zip(observations, projections):
        uh, vh = P(ground)
        errs.append(float(np.hypot(uh - u, vh - v)))
    worst = max(errs)
    assert worst <= tol_px, (
        f"worst reprojection {worst:.2f} px across {len(errs)} observations — "
        "the detections are not sub-pixel, or one of them is on a different "
        "feature entirely")
```

A tolerance of 0.3 px is achievable with saddle refinement and not achievable with an unrefined template match, so this assertion also serves as a regression test on the detector itself: if someone replaces the refinement with a simpler peak pick, the test fails.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="sub-t sub-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sub-t">Detection accuracy converted into ground error</title>
  <desc id="sub-d">A bar comparison of three detection methods at a two centimetre ground sample distance. A whole-pixel template peak gives roughly one pixel of error, which is two centimetres on the ground. A parabolic interpolation of the correlation peak gives about a third of a pixel, or six millimetres. A saddle-point refinement gives about a twentieth of a pixel, or one millimetre. A note observes that the third is well below the accuracy of the control survey itself, so the detector stops being the limiting term.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <g font-size="12" font-weight="650" fill="var(--text)">
    <text x="270" y="98" text-anchor="end">whole-pixel peak</text>
    <text x="270" y="166" text-anchor="end">parabolic interpolation</text>
    <text x="270" y="234" text-anchor="end">saddle refinement</text>
  </g>
  <rect x="290" y="78" width="440" height="28" rx="4" fill="var(--accent-red)"/>
  <text x="744" y="98" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">≈ 20 mm</text>
  <rect x="290" y="146" width="146" height="28" rx="4" fill="var(--accent-gold)"/>
  <text x="450" y="166" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">≈ 6 mm</text>
  <rect x="290" y="214" width="24" height="28" rx="4" fill="var(--accent-green)"/>
  <text x="328" y="234" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">≈ 1 mm</text>
  <line x1="360" y1="60" x2="360" y2="270" stroke="var(--primary)" stroke-width="1.6" stroke-dasharray="6 4"/>
  <text x="372" y="286" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--primary-700)">typical control survey accuracy — 10 mm</text>
  <text x="430" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Only the third method puts the detector below the control survey's own uncertainty.</text>
  <text x="430" y="350" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Above that line the detector is the limiting term, and improving the survey buys nothing.</text>
</svg>

*Figure 2 — What sub-pixel refinement is worth at survey resolutions. The gain is not marginal: it moves the detector from being the dominant error term to being negligible.*

## When to escalate

- **The response is strong and the refinement moves the point by several pixels.** The refinement window is larger than the target's squares, so it is being pulled by structure outside the chequer. Derive the window from the square size rather than fixing it.
- **Detections are consistent within a frame and inconsistent between frames.** The targets were physically moved between flights, or two similar targets exist near each other. Compare the triangulated positions against the surveyed coordinates before assuming a detector fault.
- **The target is visible to a human and produces no saddle response.** Almost always blur or a very oblique view. Both destroy the second-derivative structure, and neither is recoverable by tuning; use a different frame, which is what having several observations per point is for.

One practical note on the targets themselves. A matte finish matters more than the colour contrast: a glossy painted board produces specular glare that inverts the local contrast at exactly the moment the sun is behind the aircraft, which is when most of the frames covering that target are taken. Unpainted concrete pavers or a matte vinyl print outlast painted plywood in both weather and detection reliability, and the difference shows up as the fraction of frames in which a given target is found at all.

## Related

- [Automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/)
- [How to auto-tag GCPs in drone images](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/how-to-auto-tag-gcps-in-drone-images/)
- [Fixing GCP file format errors in ODM](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/fixing-gcp-file-format-errors-in-odm/)

← [Automating GCP Detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/)

<svg viewBox="0 0 860 380" role="img" aria-labelledby="sz-t sz-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sz-t">Sizing the target from the planned ground sample distance</title>
  <desc id="sz-d">A relationship between physical target size and flight altitude for three ground sample distances. The requirement is that each chequer square spans at least six pixels, so at a two centimetre ground sample distance a square must be at least twelve centimetres and a four-square target at least twenty-four centimetres across. At four centimetres per pixel the target must be at least forty-eight centimetres, and at eight centimetres per pixel nearly a metre. A note observes that a target sized for one altitude becomes undetectable if the flight is raised, which is a planning decision rather than a processing one.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="60" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="150" y="312" text-anchor="middle">1 cm/px</text>
    <text x="330" y="312" text-anchor="middle">2 cm/px</text>
    <text x="520" y="312" text-anchor="middle">4 cm/px</text>
    <text x="720" y="312" text-anchor="middle">8 cm/px</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">ground sample distance</text>
  <text x="40" y="176" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 176)">minimum target size</text>
  <polyline points="150,272 330,240 520,176 720,72" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <g fill="var(--primary)">
    <circle cx="150" cy="272" r="6"/><circle cx="330" cy="240" r="6"/><circle cx="520" cy="176" r="6"/><circle cx="720" cy="72" r="6"/>
  </g>
  <g font-size="11.5" font-weight="650" fill="var(--text)">
    <text x="150" y="258" text-anchor="middle">12 cm</text>
    <text x="330" y="226" text-anchor="middle">24 cm</text>
    <text x="520" y="162" text-anchor="middle">48 cm</text>
    <text x="720" y="58" text-anchor="middle">96 cm</text>
  </g>
  <text x="430" y="364" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Six pixels per square is the working minimum; a target sized for 2 cm/px stops working if the flight is raised to 4.</text>
</svg>

*Figure 3 — The target size is a flight-planning decision made weeks before processing. No refinement recovers a chequer whose squares are three pixels across.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Detecting Checkerboard Targets with OpenCV",
  "description": "Locate a chequered ground target to sub-pixel accuracy using the saddle-point property of its centre, which is invariant to rotation, scale and brightness, then refine with cornerSubPix.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Compute a saddle response",
      "text": "Smooth at a scale derived from the expected square size and take the negative determinant of the Hessian, which is large at a chequer centre and near zero elsewhere."
    },
    {
      "@type": "HowToStep",
      "name": "Search only where the target should be",
      "text": "Restrict the search to a window predicted from the flight log, since paving and roof tiles produce saddle responses across the rest of the frame."
    },
    {
      "@type": "HowToStep",
      "name": "Refine to sub-pixel",
      "text": "Apply cornerSubPix with a window derived from the square size, which converges to roughly a twentieth of a pixel on a well-exposed target."
    },
    {
      "@type": "HowToStep",
      "name": "Verify by multi-view consistency",
      "text": "Triangulate the observations of one target and require the reprojection into each frame to fall within a few tenths of a pixel, which an unrefined peak cannot achieve."
    }
  ]
}
</script>
