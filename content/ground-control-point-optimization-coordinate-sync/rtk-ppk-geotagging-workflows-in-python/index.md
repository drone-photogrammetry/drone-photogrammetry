---
title: "RTK and PPK Geotagging Workflows in Python"
description: "Replace metre-accurate EXIF positions with centimetre-accurate camera stations: read the trajectory, interpolate at the exposure instant, correct the lever arm, and write positions the reconstruction can trust."
slug: rtk-ppk-geotagging-workflows-in-python
type: topic
breadcrumb: "RTK / PPK Geotagging"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# RTK and PPK Geotagging Workflows in Python

An ordinary drone writes a GPS position into each image's EXIF that is good to a few metres. An RTK or PPK-equipped aircraft records a trajectory good to a couple of centimetres — but that trajectory is a separate file, sampled on its own clock, referenced to the antenna rather than to the camera. Turning it into a per-image camera station is a short, unglamorous pipeline that every survey-grade workflow depends on, and every step of it has a way to be quietly wrong.

This page builds that pipeline: parse the trajectory, pair each exposure with the trajectory instant it actually occurred at, correct for the offset between antenna and sensor, and write positions with honest uncertainties. Done correctly it reduces the ground control needed for a given accuracy class; done carelessly it produces a survey that is precisely wrong, which is worse than one that is imprecisely right.

The accuracy this feeds is measured against the thresholds in [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/), and the positions it produces are consumed by the same solver that uses [ground control points](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/).

**Audience and prerequisites.** Python 3.10+, a post-processed trajectory from the flight, and the camera's EXIF. Familiarity with coordinate reference systems as handled in [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/) is assumed.

## Prerequisites

| Library | Minimum version | Install command | Role |
| --- | --- | --- | --- |
| `pandas` | ≥ 2.2 | `pip install "pandas>=2.2"` | Trajectory tables and time-based joins |
| `numpy` | ≥ 1.26 | `pip install "numpy>=1.26"` | Interpolation and rotation arithmetic |
| `pyproj` | ≥ 3.6 | `pip install "pyproj>=3.6"` | Datum and epoch handling for the output frame |
| `piexif` | ≥ 1.1 | `pip install "piexif>=1.1"` | Writing GPS tags back into the imagery |

## Conceptual architecture

Four quantities have to be reconciled: *where the antenna was*, *when the shutter fired*, *where the sensor is relative to the antenna*, and *in what frame the answer should be expressed*. Each is a separate source of error and each has a distinct fix.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="ppk-t ppk-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ppk-t">From a post-processed trajectory to a camera station</title>
  <desc id="ppk-d">A four-stage chain. The post-processed trajectory supplies antenna positions at a high sample rate on GPS time. Camera event markers supply the instant each shutter fired, also on GPS time. Interpolating the trajectory at each event instant gives the antenna position at exposure. Applying the lever arm — the fixed offset from antenna to sensor, rotated by the aircraft attitude — gives the camera station. Finally the station is expressed in the delivery frame with its epoch declared. Each stage is annotated with the error it introduces when omitted: tens of centimetres for interpolation, up to a decimetre for the lever arm, and metres for the frame.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="pk-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="40" y="60" width="180" height="72" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="130" y="88" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">trajectory</text>
  <text x="130" y="110" text-anchor="middle" font-size="11.5" fill="var(--text)">antenna, 5–20 Hz</text>
  <rect x="40" y="164" width="180" height="72" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="130" y="192" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">event markers</text>
  <text x="130" y="214" text-anchor="middle" font-size="11.5" fill="var(--text)">shutter instants</text>
  <line x1="224" y1="96" x2="286" y2="132" stroke="currentColor" stroke-width="1.6" marker-end="url(#pk-a)"/>
  <line x1="224" y1="200" x2="286" y2="164" stroke="currentColor" stroke-width="1.6" marker-end="url(#pk-a)"/>
  <rect x="290" y="112" width="180" height="72" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="380" y="140" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">interpolate</text>
  <text x="380" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">antenna at exposure</text>
  <line x1="474" y1="148" x2="536" y2="148" stroke="currentColor" stroke-width="1.6" marker-end="url(#pk-a)"/>
  <rect x="540" y="112" width="180" height="72" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="630" y="140" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">lever arm</text>
  <text x="630" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">antenna → sensor</text>
  <path d="M630,188 V240 H380 V262" fill="none" stroke="currentColor" stroke-width="1.6" marker-end="url(#pk-a)"/>
  <rect x="290" y="266" width="180" height="72" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="380" y="294" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">camera station</text>
  <text x="380" y="316" text-anchor="middle" font-size="11.5" fill="var(--text)">in the delivery frame</text>
  <g font-size="11.5" font-weight="650" fill="var(--accent-gold)">
    <text x="380" y="102" text-anchor="middle">omit → 10–40 cm</text>
    <text x="630" y="102" text-anchor="middle">omit → up to 10 cm</text>
    <text x="560" y="300" text-anchor="start">wrong frame → metres</text>
  </g>
  <text x="430" y="372" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Three independent errors, three independent fixes — and each one is invisible in the delivered product.</text>
</svg>

*Figure 1 — The chain from trajectory to camera station. The magnitudes matter: skipping interpolation costs more than the lever arm, and getting the frame wrong costs more than both together.*

## Step 1: Pair each exposure with a trajectory instant

The trajectory is sampled on a fixed rate; the shutter fires whenever it fires. Rounding to the nearest trajectory sample introduces a position error equal to the ground speed times half the sample interval — at 12 m/s and 5 Hz, that is 1.2 m, which discards the entire benefit of the RTK receiver.

Linear interpolation between the bracketing samples reduces that to the trajectory's own noise, because over a tenth of a second an aircraft's motion is very nearly linear.

```python
import numpy as np
import pandas as pd


def interpolate_at_events(traj: pd.DataFrame, events: pd.Series) -> pd.DataFrame:
    """Antenna position at each exposure instant.

    traj: columns gps_time, east, north, up (already in the working CRS)
    events: GPS times of the shutter, one per image, index = image name
    """
    t = traj["gps_time"].to_numpy(dtype=float)
    if not np.all(np.diff(t) > 0):
        raise ValueError("trajectory times are not strictly increasing")

    te = events.to_numpy(dtype=float)
    if te.min() < t.min() or te.max() > t.max():
        raise ValueError("an exposure falls outside the trajectory span")

    out = {axis: np.interp(te, t, traj[axis].to_numpy(dtype=float))
           for axis in ("east", "north", "up")}
    return pd.DataFrame(out, index=events.index)
```

The two guards are not decoration. A trajectory with a non-monotonic time column — which happens when two processing sessions are concatenated — makes `np.interp` return silently wrong values rather than raising. And an exposure outside the trajectory span means the logger started late or stopped early, and extrapolation there is unbounded.

## Step 2: Apply the lever arm

The antenna is on top of the aircraft; the sensor is underneath it. On a typical multirotor that offset is 20–40 cm, and it rotates with the aircraft: at a heading of 0° the antenna may be 25 cm above and 5 cm behind the sensor, and at 180° the horizontal component points the other way. Ignoring it leaves a heading-dependent error that partly cancels over a serpentine flight and does not cancel at all on a single-direction corridor.

```python
import numpy as np


def apply_lever_arm(east, north, up, yaw_deg, pitch_deg, roll_deg,
                    arm_body=(0.05, 0.0, -0.28)):
    """Shift antenna positions to the sensor.

    arm_body is the sensor relative to the antenna in the body frame,
    metres, as (forward, right, down). Rotation is yaw-pitch-roll applied
    in that order, which matches the convention of most flight logs.
    """
    y, p, r = (np.radians(np.asarray(a, dtype=float))
               for a in (yaw_deg, pitch_deg, roll_deg))
    fx, fy, fz = arm_body

    # Body → local level (east, north, up).
    de = (fx * (np.cos(y) * np.cos(p))
          + fy * (np.cos(y) * np.sin(p) * np.sin(r) - np.sin(y) * np.cos(r))
          + fz * (np.cos(y) * np.sin(p) * np.cos(r) + np.sin(y) * np.sin(r)))
    dn = (fx * (np.sin(y) * np.cos(p))
          + fy * (np.sin(y) * np.sin(p) * np.sin(r) + np.cos(y) * np.cos(r))
          + fz * (np.sin(y) * np.sin(p) * np.cos(r) - np.cos(y) * np.sin(r)))
    du = (-fx * np.sin(p) + fy * np.cos(p) * np.sin(r) + fz * np.cos(p) * np.cos(r))
    return east + de, north + dn, up + du
```

Getting the *sign* of the vertical component right is the most common error, and it is worth verifying empirically rather than from a diagram: compare the resulting camera heights against a known ground elevation plus the flight height, and confirm the correction moved them the way you expected.

## Step 3: Declare the frame, including its epoch

An RTK correction service delivers positions in the frame of its reference stations, which for a global service is a realisation of ITRF at the epoch of observation. A national grid is usually a plate-fixed frame at a fixed epoch. Between the two lies plate motion of a few centimetres per year — irrelevant at metre accuracy and dominant at centimetre accuracy.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="epo-t epo-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="epo-t">Plate motion between the observation epoch and the frame epoch</title>
  <desc id="epo-d">A chart of accumulated horizontal displacement against years since a frame's reference epoch, for three plate velocities: two centimetres per year, four centimetres per year and seven centimetres per year. All three grow linearly. Horizontal lines mark the horizontal tolerance of two survey classes — three centimetres for volumetric work and five centimetres for topographic mapping. The four-centimetre-per-year line crosses the volumetric tolerance within one year, showing that at centimetre accuracy the epoch difference is not a refinement but the dominant term.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="90" y1="230" x2="800" y2="230" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="222" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">3 cm — volumetric class</text>
  <line x1="90" y1="170" x2="800" y2="170" stroke="var(--accent-red)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="162" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">5 cm — topographic class</text>
  <line x1="90" y1="50" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="312" text-anchor="middle">0</text>
    <text x="268" y="312" text-anchor="middle">5</text>
    <text x="445" y="312" text-anchor="middle">10</text>
    <text x="622" y="312" text-anchor="middle">15</text>
    <text x="790" y="312" text-anchor="middle">20</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">years between the observation epoch and the frame epoch</text>
  <text x="40" y="170" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 170)">displacement</text>
  <polyline points="90,290 268,254 445,218 622,182 790,148" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="700" y="140" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">2 cm/yr</text>
  <polyline points="90,290 268,218 445,146 622,74 758,20" fill="none" stroke="var(--accent-violet)" stroke-width="2.6"/>
  <text x="600" y="70" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-violet)">4 cm/yr</text>
  <polyline points="90,290 220,210 350,130 460,60" fill="none" stroke="var(--accent-red)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="380" y="52" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">7 cm/yr</text>
  <text x="430" y="364" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">At metre accuracy none of this matters. At centimetre accuracy it is frequently the largest single term in the budget.</text>
</svg>

*Figure 2 — Why the epoch belongs in the manifest. A correctly RTK-positioned survey delivered in the wrong epoch is wrong by more than the receiver's precision, and the error grows every year.*

The practical rule is to keep two things explicit: the frame the trajectory was computed in, and the frame the deliverable is contracted in. Where they differ, the transformation between them is time-dependent and `pyproj` will apply it if — and only if — both epochs are supplied.

## Step 4: Write positions with honest uncertainties

The solver weights camera positions by their stated accuracy. A pipeline that writes centimetre positions with a default metre uncertainty gets no benefit from the receiver, and one that writes centimetre uncertainties for a fix that was actually a float solution over-trusts them.

Post-processing software reports a solution quality per epoch. Carry it through: fixed-integer epochs get the receiver's specification, float epochs get several times that, and single-point epochs are excluded from the weighting entirely rather than being pretended into the block.

```python
QUALITY_SIGMA_M = {1: 0.02, 2: 0.15, 5: 2.0}   # fixed, float, single


def station_sigma(quality: int, base_h: float = 0.02, base_v: float = 0.03):
    """Horizontal and vertical one-sigma for a camera station."""
    scale = QUALITY_SIGMA_M.get(int(quality), 5.0) / QUALITY_SIGMA_M[1]
    return base_h * scale, base_v * scale
```

Vertical uncertainty is deliberately larger than horizontal: GNSS geometry constrains height about half as well as plan position, and stating them as equal is a claim the receiver does not make.

### How much ground control an RTK survey still needs

The usual reason to fit an RTK receiver is to reduce the ground control burden, and the usual overcorrection is to eliminate it. Accurate camera positions constrain the *translation* of a block extremely well and constrain two other things poorly.

The first is **scale in the vertical**, which is weakly determined by nadir imagery regardless of how well the camera positions are known, because the rays that intersect at a ground point are close to parallel. A small error in the assumed focal length or in the lever arm's vertical component appears as a scale error in height, and camera positions alone cannot separate it from a genuine elevation difference.

The second is **systematic deformation** — the gentle bowl that appears when self-calibration absorbs radial distortion imperfectly. Camera positions constrain where the block sits, not whether it is flat, so a bowl of several centimetres can coexist with camera stations that all agree with the trajectory to a centimetre.

Both are exactly what a small number of well-placed check points detect, which is why the honest reduction is *fewer* control points rather than none. A workable pattern for a well-configured RTK block is three to five surveyed points: one near each end of the longest dimension and one near the centre, used as check points rather than as control. If they agree with the reconstruction, the block is validated and no control was needed. If they do not, they are already in place to be promoted to control and the flight does not need repeating.

That arrangement also protects against the failure this whole workflow is most exposed to: a systematic error in the trajectory itself. A base station entered at the wrong height, or a correction stream referenced to a different frame, biases every camera position identically — and a block constrained only by camera positions will happily reproduce that bias with excellent internal residuals. Independent ground truth is the only thing that sees it.

## Parameter deep-dive

| Parameter | Type | Typical | Range | Effect |
| --- | --- | --- | --- | --- |
| trajectory rate | Hz | 10 | 5–100 | Interpolation error scales with the gap between samples |
| `arm_body` | (m, m, m) | (0.05, 0, −0.28) | ±0.5 m | Antenna-to-sensor offset in the body frame |
| time offset | s | 0 | ±0.05 | Residual bias between camera and receiver clocks |
| `base_h` | m | 0.02 | 0.01–0.05 | Horizontal one-sigma for a fixed solution |
| `base_v` | m | 0.03 | 0.02–0.08 | Vertical one-sigma for a fixed solution |
| observation epoch | decimal year | flight date | — | Required whenever frames differ in epoch |
| fixed-solution fraction | — | > 0.95 | 0.8–1.0 | Below this, treat the flight as float-quality throughout |

## Verification and output inspection

Two checks catch nearly everything. The first compares the corrected stations against the raw EXIF positions: the difference should be small, structured, and consistent with the lever arm — not random and not metres.

```python
import numpy as np


def sanity_check_stations(corrected, exif, ground_speed_ms: float = 12.0) -> None:
    """The correction should be centimetres, not metres, and not random."""
    d = np.linalg.norm(corrected[["east", "north"]].to_numpy()
                       - exif[["east", "north"]].to_numpy(), axis=1)
    median, p99 = float(np.median(d)), float(np.percentile(d, 99))
    assert median < 5.0, f"median shift {median:.2f} m — check the frame, not the arm"
    assert p99 < 15.0, f"99th percentile shift {p99:.2f} m — outliers in the pairing"

    # A residual clock offset shows up as a shift along the flight direction.
    step = np.diff(corrected[["east", "north"]].to_numpy(), axis=0)
    heading = step / (np.linalg.norm(step, axis=1, keepdims=True) + 1e-9)
    along = np.einsum("ij,ij->i", heading, (corrected[["east", "north"]]
                                            .to_numpy()[:-1]
                                            - exif[["east", "north"]].to_numpy()[:-1]))
    bias = float(np.median(along))
    assert abs(bias) < 0.5, (
        f"along-track bias {bias:.2f} m ≈ {bias / ground_speed_ms * 1000:.0f} ms "
        "of clock offset — reconcile the event markers")
```

The along-track projection is the useful part: a clock offset produces a shift *in the direction of travel* and nothing else, so projecting the correction onto the flight heading isolates it from every other error source. A 40 ms residual at 12 m/s is half a metre, and it is invisible in a plan view of the positions.

The second check is the only one that measures accuracy rather than consistency: withhold surveyed check points and compare, exactly as in [control points versus checkpoints](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/).

## Troubleshooting

**Every camera station is shifted by a constant metre-scale amount.**
A frame or epoch mismatch, not a lever arm — the lever arm cannot produce a metre. Compare the declared frame of the trajectory against the delivery frame and check whether both epochs were supplied to the transformation.

**The shift is constant in magnitude but rotates with the flight lines.**
That is the lever arm, uncorrected or corrected with the wrong sign. Its horizontal component points along the aircraft heading, so it reverses between adjacent strips of a serpentine pattern.

**Interpolation raises "an exposure falls outside the trajectory span".**
The receiver logged a shorter interval than the camera shot for. The frames outside the span have no valid position; drop them rather than extrapolating, and check whether the logger was started after the first exposure.

**The reconstruction is worse with PPK positions than with EXIF.**
Almost always over-tight uncertainties: stations stated at 2 cm when the solution was float force the solver to fit noise. Check the fixed-solution fraction and scale the sigmas by quality.

**Positions are excellent in plan and poor in height.**
Either the vertical uncertainty was stated equal to the horizontal, or the antenna height above the sensor was applied with the wrong sign, which produces exactly twice the lever arm as a constant vertical bias.

**Event markers outnumber images, or the reverse.**
The camera triggered without recording, or recorded without triggering the marker. Match on time rather than on index, and reject the batch if the count difference exceeds a frame or two — an index-based pairing after a dropped frame misaligns every subsequent image.

## Related

- [Coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)
- [Applying PPK corrections to image timestamps](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/applying-ppk-corrections-to-image-timestamps/)
- [Fixing camera event marker offsets in PPK logs](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/fixing-camera-event-marker-offsets-in-ppk-logs/)
- [How to validate EXIF GPS data before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/)

← [Ground Control Point Optimization & Coordinate Sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/)

<svg viewBox="0 0 860 380" role="img" aria-labelledby="lev-t lev-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="lev-t">The lever arm reverses between adjacent flight strips</title>
  <desc id="lev-d">A plan view of a serpentine flight with camera positions on four parallel strips flown in alternating directions. The horizontal component of the antenna-to-sensor offset points along the aircraft heading, so its correction arrows point one way on the eastbound strips and the opposite way on the westbound ones. A note explains that this reversal is the signature that distinguishes an uncorrected lever arm from a frame offset, which shifts every strip identically, and that on a single-direction corridor the two are indistinguishable without an independent check.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="lv-a" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <g stroke="var(--primary)" stroke-width="2.4" fill="none">
    <path d="M80,80 H600"/><path d="M80,150 H600"/><path d="M80,220 H600"/><path d="M80,290 H600"/>
  </g>
  <g font-size="11.5" font-weight="650" fill="var(--primary-700)">
    <text x="620" y="84" text-anchor="start">eastbound</text>
    <text x="620" y="154" text-anchor="start">westbound</text>
    <text x="620" y="224" text-anchor="start">eastbound</text>
    <text x="620" y="294" text-anchor="start">westbound</text>
  </g>
  <g stroke="var(--accent-gold)" stroke-width="2" marker-end="url(#lv-a)">
    <line x1="160" y1="80" x2="196" y2="80"/><line x1="300" y1="80" x2="336" y2="80"/><line x1="440" y1="80" x2="476" y2="80"/>
    <line x1="196" y1="150" x2="160" y2="150"/><line x1="336" y1="150" x2="300" y2="150"/><line x1="476" y1="150" x2="440" y2="150"/>
    <line x1="160" y1="220" x2="196" y2="220"/><line x1="300" y1="220" x2="336" y2="220"/><line x1="440" y1="220" x2="476" y2="220"/>
    <line x1="196" y1="290" x2="160" y2="290"/><line x1="336" y1="290" x2="300" y2="290"/><line x1="476" y1="290" x2="440" y2="290"/>
  </g>
  <text x="430" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">A frame offset shifts every strip the same way; the lever arm reverses with heading.</text>
  <text x="430" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">On a single-direction corridor the two signatures coincide, which is why corridor work needs an independent check.</text>
</svg>

*Figure 3 — The diagnostic that separates the two constant-magnitude errors. A serpentine flight distinguishes them for free; a corridor does not, and that is worth knowing before the flight rather than after.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "RTK and PPK Geotagging Workflows in Python",
  "description": "Convert a post-processed trajectory into per-image camera stations: interpolate at the exposure instant, apply the antenna-to-sensor lever arm, express the result in the delivery frame with its epoch, and state honest uncertainties.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Interpolate the trajectory at each exposure",
      "text": "Linearly interpolate between bracketing trajectory samples rather than rounding to the nearest, and reject non-monotonic times or exposures outside the logged span."
    },
    {
      "@type": "HowToStep",
      "name": "Apply the lever arm",
      "text": "Rotate the fixed antenna-to-sensor offset from the body frame into local level using yaw, pitch and roll, and verify the vertical sign against a known ground elevation."
    },
    {
      "@type": "HowToStep",
      "name": "Declare the frame and the epoch",
      "text": "Record both the frame the trajectory was computed in and the delivery frame, supplying both epochs so a time-dependent transformation is applied where they differ."
    },
    {
      "@type": "HowToStep",
      "name": "State uncertainties by solution quality",
      "text": "Scale each station's horizontal and vertical sigma by the post-processing solution quality, keeping vertical looser than horizontal, so the solver weights the positions honestly."
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "Every camera station is shifted by a constant metre-scale amount.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "That is a frame or epoch mismatch, not a lever arm, which cannot produce a metre. Compare the trajectory's frame against the delivery frame and confirm both epochs were supplied to the transformation."
      }
    },
    {
      "@type": "Question",
      "name": "The shift is constant in magnitude but rotates with the flight lines.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "That is the lever arm, uncorrected or applied with the wrong sign. Its horizontal component follows the aircraft heading, so it reverses between adjacent strips of a serpentine pattern."
      }
    },
    {
      "@type": "Question",
      "name": "Interpolation reports an exposure outside the trajectory span.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The receiver logged a shorter interval than the camera shot for. Drop those frames rather than extrapolating, and check whether the logger started after the first exposure."
      }
    },
    {
      "@type": "Question",
      "name": "The reconstruction is worse with PPK positions than with EXIF.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The stated uncertainties are too tight. Stations declared at two centimetres when the solution was float force the solver to fit noise; scale the sigmas by the per-epoch solution quality."
      }
    },
    {
      "@type": "Question",
      "name": "Positions are excellent in plan and poor in height.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Either the vertical uncertainty was stated equal to the horizontal, or the antenna height was applied with the wrong sign, which produces a constant vertical bias of twice the lever arm."
      }
    },
    {
      "@type": "Question",
      "name": "Event markers outnumber the images, or the reverse.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A frame was recorded without a marker or a marker without a frame. Match on time rather than index, and reject the batch on a large count difference, because an index-based pairing misaligns everything after a dropped frame."
      }
    }
  ]
}
</script>
