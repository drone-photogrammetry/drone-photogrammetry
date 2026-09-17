---
title: "Recovering Yaw, Pitch and Roll from Vendor Tags"
description: "Gimbal angles and airframe angles are different things, sign conventions differ by vendor, and the rotation order is rarely stated. Converting vendor tags into a usable camera orientation."
slug: recovering-yaw-pitch-and-roll-from-vendor-tags
type: howto
breadcrumb: "Yaw, Pitch & Roll"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Recovering Yaw, Pitch and Roll from Vendor Tags

The XMP has six attitude numbers: gimbal yaw, pitch and roll, and flight yaw, pitch and roll. A pipeline needs one camera orientation. Choosing the wrong three, or combining them in the wrong order, produces orientations that are plausible, self-consistent and wrong by tens of degrees — which a reconstruction will treat as a bad initial estimate and either reject or, worse, converge around.

This page covers which set to use, what the sign conventions mean, and how to turn three angles into a rotation the rest of a pipeline can consume. It builds on the extraction in [reading XMP drone tags with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/reading-xmp-drone-tags-with-python/).

## Gimbal against airframe

The two sets describe different objects and only one of them describes the camera.

**Flight (airframe) attitude** is the aircraft's orientation: which way the nose points, how far it is banked into a turn, how far it is pitched forward to fly. On a gimballed aircraft this says nothing directly about the camera, because the gimbal is actively cancelling most of it.

**Gimbal attitude** is the camera's orientation, and on most vendors it is reported in the *world* frame rather than relative to the airframe — so it is directly usable and does not need composing with the flight attitude. On a minority it is reported relative to the airframe, and composing is then required.

Establishing which convention an aircraft uses is a five-minute test and not a guess: over a straight, level flight line the gimbal yaw of a world-frame reporter equals the flight yaw, while a body-frame reporter reads near zero.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="gy-t gy-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gy-t">Distinguishing a world-frame from a body-frame gimbal report</title>
  <desc id="gy-d">Two scatter plots of gimbal yaw against flight yaw over a survey with flight lines in two directions. In the world-frame case the points lie on the one-to-one line, because the gimbal yaw equals the aircraft heading. In the body-frame case the points cluster near zero gimbal yaw regardless of heading, because the value is relative to the airframe. A note states that the test takes one flight and removes a guess that is wrong by up to one hundred and eighty degrees.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">world-frame report</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">body-frame report</text>
  <line x1="80" y1="70" x2="80" y2="280" stroke="var(--border-strong)" stroke-width="1.3"/>
  <line x1="80" y1="280" x2="370" y2="280" stroke="var(--border-strong)" stroke-width="1.3"/>
  <line x1="90" y1="270" x2="360" y2="80" stroke="var(--accent-green)" stroke-width="2" stroke-dasharray="6 4"/>
  <g fill="var(--accent-green)" opacity="0.85">
    <circle cx="120" cy="248" r="4"/><circle cx="150" cy="226" r="4"/><circle cx="182" cy="204" r="4"/>
    <circle cx="240" cy="160" r="4"/><circle cx="276" cy="136" r="4"/><circle cx="320" cy="106" r="4"/>
  </g>
  <text x="225" y="306" text-anchor="middle" font-size="11" fill="var(--muted)">flight yaw →</text>
  <text x="56" y="175" text-anchor="middle" font-size="11" fill="var(--muted)" transform="rotate(-90 56 175)">gimbal yaw</text>
  <line x1="490" y1="70" x2="490" y2="280" stroke="var(--border-strong)" stroke-width="1.3"/>
  <line x1="490" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g fill="var(--accent-gold)" opacity="0.85">
    <circle cx="530" cy="256" r="4"/><circle cx="570" cy="252" r="4"/><circle cx="610" cy="258" r="4"/>
    <circle cx="660" cy="254" r="4"/><circle cx="706" cy="256" r="4"/><circle cx="750" cy="252" r="4"/>
  </g>
  <line x1="500" y1="254" x2="780" y2="254" stroke="var(--accent-gold)" stroke-width="2" stroke-dasharray="6 4"/>
  <text x="640" y="306" text-anchor="middle" font-size="11" fill="var(--muted)">flight yaw →</text>
  <text x="430" y="352" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">One flight over lines in two directions settles it.</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Guessing wrong is an orientation error of up to a hundred and eighty degrees.</text>
</svg>

*Figure 1 — The test, which needs no equipment and no documentation.*

## Minimal reproducible solution

```python
import numpy as np


def detect_gimbal_frame(gimbal_yaw: np.ndarray, flight_yaw: np.ndarray) -> dict:
    """Is gimbal yaw reported in the world frame or relative to the airframe?

    Angles are compared on the unit circle so that the wrap at 180 degrees
    does not corrupt the correlation — a subtraction in degrees would.
    """
    g = np.radians(np.asarray(gimbal_yaw, dtype=float))
    f = np.radians(np.asarray(flight_yaw, dtype=float))
    ok = np.isfinite(g) & np.isfinite(f)
    if ok.sum() < 30:
        return {"frame": "unknown", "note": "not enough paired angles"}

    diff = np.angle(np.exp(1j * (g[ok] - f[ok])))
    spread = float(np.std(diff))
    mean_offset = float(np.degrees(np.angle(np.mean(np.exp(1j * diff)))))
    gimbal_spread = float(np.std(np.angle(np.exp(1j * g[ok]))))

    if spread < 0.15:
        return {"frame": "world", "constant_offset_deg": mean_offset,
                "note": "gimbal yaw tracks the aircraft heading"}
    if gimbal_spread < 0.15:
        return {"frame": "body", "note": "gimbal yaw is near-constant; compose with flight yaw"}
    return {"frame": "unknown", "note": "neither pattern is clear; check a straight line only"}
```

Comparing angles through complex exponentials rather than by subtraction is the detail that makes this work across the ±180° wrap. A survey with flight lines at 179° and −179° is flying the same direction, and arithmetic on the degrees would make it look like a 358° difference.

## Building a rotation from three angles

Three angles are meaningless without a rotation order and an axis convention, and vendors rarely state either. The aerospace convention — yaw about the down axis, then pitch about the new east axis, then roll about the new north axis, applied intrinsically — is the right default and should be verified rather than assumed.

```python
import numpy as np


def rotation_from_ypr(yaw_deg: float, pitch_deg: float, roll_deg: float) -> np.ndarray:
    """Rotation matrix from yaw, pitch and roll in the aerospace convention.

    Intrinsic Z-Y-X: yaw first about the down axis, then pitch, then roll.
    The order matters: applying the same three angles in X-Y-Z order gives a
    different orientation whenever more than one of them is non-zero.
    """
    y, p, r = np.radians([yaw_deg, pitch_deg, roll_deg])
    cz, sz = np.cos(y), np.sin(y)
    cy, sy = np.cos(p), np.sin(p)
    cx, sx = np.cos(r), np.sin(r)

    Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    return Rz @ Ry @ Rx


def camera_orientation(record: dict, *, gimbal_frame: str,
                       nadir_is_negative_ninety: bool = True) -> np.ndarray:
    """One camera rotation from whichever attitude fields this aircraft writes."""
    pitch = record["gimbal_pitch"]
    if not nadir_is_negative_ninety:
        pitch = -pitch

    if gimbal_frame == "world":
        return rotation_from_ypr(record["gimbal_yaw"], pitch, record["gimbal_roll"])
    body = rotation_from_ypr(record["gimbal_yaw"], pitch, record["gimbal_roll"])
    airframe = rotation_from_ypr(record["flight_yaw"], record.get("flight_pitch", 0.0),
                                 record.get("flight_roll", 0.0))
    return airframe @ body
```

<svg viewBox="0 0 880 372" role="img" aria-labelledby="attconv-t attconv-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="attconv-t">Three conventions that must be pinned before an attitude means anything</title>
  <desc id="attconv-d">Three rows. The rotation order matters, since applying the same three angles as yaw then pitch then roll, or in another order, produces different orientations, and the difference is largest exactly where the angles are largest. The sign convention for pitch and roll differs between manufacturers, and a sign error produces a model that is mirrored about one axis rather than obviously wrong. The reference frame must be identified as either the aircraft body or the gimbal, because on a gimballed camera these differ by however much the gimbal was compensating, which is usually most of the aircraft's attitude.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">rotation order</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">the same three angles in a different order is a different orientation</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">sign convention</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">differs by manufacturer; an error mirrors the model rather than breaking it</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">body or gimbal frame</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">on a gimballed camera these differ by most of the aircraft's attitude</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">All three are stated in the vendor's documentation and in none of the tags themselves.</text>
</svg>

*Figure 3 — Three conventions, none of them recorded in the file.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Gimbal reported in body frame | Orientations wrong by the heading | Compose with the airframe attitude |
| Inverted pitch convention | Nadir reads +90 | Negate before use |
| Rotation order assumed wrong | Small errors on level flight, large in turns | Verify against a known frame |
| Yaw wrap at ±180° | Averages and differences corrupt | Work on the unit circle |
| Gimbal roll always zero | Normal on a three-axis gimbal | Not a fault |
| Attitude absent on some frames | Gaps in the orientation series | Interpolate short gaps only |
| Aircraft with no gimbal | Camera attitude equals airframe attitude | Use the flight fields directly |
| Two aircraft in one dataset | Different conventions in one set | Detect and convert per aircraft |

The rotation-order row is the one that hides longest. On a nadir survey flown level, roll and pitch are near zero and every plausible order gives nearly the same answer; the error only appears on the oblique frames and in turns, which is where somebody eventually notices that a few images are badly placed.

## Verification snippet

```python
import numpy as np


def verify_orientations(rotations: list[np.ndarray],
                        positions: np.ndarray) -> dict:
    """Do the derived orientations agree with the direction of travel?

    On a straight flight line a nadir camera's image-space right axis should
    be perpendicular to the direction of travel. Checking that costs nothing
    and catches a wrong rotation order or a body-frame mix-up immediately.
    """
    pos = np.asarray(positions, dtype=float)
    if len(rotations) < 20 or pos.shape[0] != len(rotations):
        return {"note": "not enough paired orientations and positions"}

    headings = np.diff(pos[:, :2], axis=0)
    norms = np.linalg.norm(headings, axis=1, keepdims=True)
    headings = headings / np.maximum(norms, 1e-9)

    angles = []
    for R, h in zip(rotations[:-1], headings):
        forward = R[:2, 0] / max(np.linalg.norm(R[:2, 0]), 1e-9)
        angles.append(float(np.degrees(np.arccos(np.clip(abs(forward @ h), -1, 1)))))

    a = np.asarray(angles)
    return {"median_deviation_deg": float(np.median(a)),
            "p95_deviation_deg": float(np.percentile(a, 95)),
            "ok": float(np.median(a)) < 15.0,
            "note": ("orientations agree with the flight path" if np.median(a) < 15
                     else "orientations disagree with the direction of travel — "
                          "check the frame convention and the rotation order")}
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ord-t3 ord-d3" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ord-t3">Orientation error from the wrong rotation order, against bank angle</title>
  <desc id="ord-d3">A curve of angular orientation error against the aircraft's bank angle, for the same three angles applied in the wrong rotation order. At zero bank the error is zero, which is why a level nadir survey hides the problem entirely. At ten degrees of bank the error is about two degrees, at thirty degrees of bank about fourteen, and at forty-five degrees about twenty-six. A note states that the error appears only in turns and on obliques, which is where it is eventually noticed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="100" y1="60" x2="100" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="100" y="302">0°</text><text x="270" y="302">10°</text>
    <text x="440" y="302">25°</text><text x="610" y="302">35°</text><text x="780" y="302">45°</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">aircraft bank angle</text>
  <text x="48" y="170" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 48 170)">orientation error</text>
  <polyline points="100,278 270,258 440,208 610,148 780,78" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <circle cx="100" cy="278" r="6" fill="var(--accent-green)"/>
  <text x="118" y="272" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">level flight — no error at all</text>
  <circle cx="780" cy="78" r="6" fill="var(--accent-red)"/>
  <text x="766" y="70" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">26° in a steep turn</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The fault is invisible on a level nadir survey and unmistakable on obliques.</text>
</svg>

*Figure 2 — Why a wrong rotation order survives so long before anybody sees it.*

## Recording the convention with the data

The conventions this page recovers are properties of an aircraft, not of a dataset, and they should be stored as such. A small per-model record — gimbal frame, pitch sign, rotation order, and how each was established — turns the detection above into a one-off exercise per airframe rather than a step in every job.

```python
AIRCRAFT_CONVENTIONS = {
    "model-a": {"gimbal_frame": "world", "nadir_pitch": -90,
                "rotation_order": "ZYX intrinsic",
                "established": "detected from survey 2026-03-14, verified against flight path"},
}


def convention_for(model: str) -> dict:
    """Look up an aircraft's attitude conventions, refusing to guess."""
    if model not in AIRCRAFT_CONVENTIONS:
        raise KeyError(f"no attitude convention recorded for {model!r} — "
                       "run the detection on a survey before processing")
    return AIRCRAFT_CONVENTIONS[model]
```

Raising for an unknown model is deliberate. A new aircraft entering a fleet is exactly when a wrong assumption is most likely and least likely to be noticed, and a five-minute detection run is a cheap price for never having to unpick it later.

## When to escalate

- **Orientations disagree with the flight path and the convention has been checked.** The gimbal may have been in a mode that does not track the aircraft, or the tags may belong to a different frame entirely. Compare against the flight log.
- **A mixed-fleet dataset.** Detect and convert per aircraft rather than per dataset. One conversion applied to two conventions is wrong for one of them.
- **Attitude is needed to survey-grade accuracy.** Gimbal encoders are not survey instruments; their absolute accuracy is degrees rather than fractions of a degree. Use attitude to seed a reconstruction, not to replace one.

## Related

- [Reading XMP Drone Tags with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/reading-xmp-drone-tags-with-python/)
- [Validating and Repairing EXIF Metadata at Scale](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/)
- [Diagnosing Drifting Camera Poses in Corridor Mapping](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/diagnosing-drifting-camera-poses-in-corridor-mapping/)

← [Validating and Repairing EXIF Metadata at Scale](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Recovering Yaw, Pitch and Roll from Vendor Tags",
  "description": "Turn vendor attitude tags into a usable camera orientation: establish whether gimbal angles are world-frame or body-frame, normalise the pitch sign, build a rotation in a stated order, and verify against the direction of travel.",
  "step": [
    {"@type": "HowToStep", "name": "Separate gimbal from airframe attitude", "text": "Flight attitude describes the aircraft and says nothing about a gimballed camera; gimbal attitude describes the camera and on most vendors is already in the world frame."},
    {"@type": "HowToStep", "name": "Detect the reporting frame from the data", "text": "Over straight flight lines, a world-frame gimbal yaw tracks the aircraft heading while a body-frame one stays near zero — a five-minute test that replaces a guess."},
    {"@type": "HowToStep", "name": "Compare angles on the unit circle", "text": "Subtracting degrees corrupts any comparison across the plus or minus one hundred and eighty degree wrap."},
    {"@type": "HowToStep", "name": "State the rotation order explicitly", "text": "Three angles are meaningless without an order; the wrong one produces no error on level flight and tens of degrees in a turn."},
    {"@type": "HowToStep", "name": "Verify against the direction of travel", "text": "On a straight line a nadir camera's axes have a known relationship to the flight path, which catches a frame mix-up immediately."}
  ]
}
</script>
