---
title: "Applying PPK Corrections to Image Timestamps"
description: "The camera clock, the receiver clock and GPS time are three different clocks. Reconcile them once, correctly, or every camera station is displaced along the flight direction by an amount nobody can see."
slug: applying-ppk-corrections-to-image-timestamps
type: howto
breadcrumb: "PPK Timestamps"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Applying PPK Corrections to Image Timestamps

The trajectory is centimetre-accurate, the lever arm is measured, the frames are correct — and the reconstruction still sits half a metre off, consistently in the direction the aircraft was flying. That signature is a timing error, and it comes from treating three different clocks as one: the camera's internal clock in the EXIF `DateTimeOriginal` tag, the receiver's clock in the event log, and GPS time in the trajectory.

This page reconciles them. It covers what each clock actually measures, why the leap-second difference between GPS time and UTC is a fixed integer that changes about once a decade, and how to measure the residual offset from the data rather than trusting a specification.

## Why three clocks

**The camera clock** is a consumer-grade oscillator set by hand or by a phone. It drifts — a second a week is unremarkable — and its EXIF timestamp has one-second resolution in the base tag, with sub-second digits only in the optional `SubSecTimeOriginal` field that many cameras never write. At 12 m/s, one second is twelve metres.

**The receiver clock** is disciplined by the GNSS solution and is effectively exact, but it records *GPS time*, which does not observe leap seconds. As of 2026 GPS time runs 18 seconds ahead of UTC. That difference is a fixed integer between leap-second insertions, not a drift.

**The event marker** is the only measurement that ties the two together: a hardware pulse from the camera's hot shoe or flash sync, timestamped by the receiver. It is accurate to well under a millisecond, and it is the quantity to use — the EXIF timestamp is at best a fallback for matching markers to filenames.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="clk-t clk-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="clk-t">Three clocks and the two offsets between them</title>
  <desc id="clk-d">Three parallel timelines. The top is GPS time, used by the trajectory. The middle is UTC, which differs from GPS time by a fixed integer number of leap seconds, currently eighteen. The bottom is the camera clock, which differs from UTC by an arbitrary drifting offset of anything from milliseconds to minutes and has one-second resolution. An event marker is shown as a vertical tick crossing the GPS and UTC timelines exactly, and as a wider uncertain band on the camera timeline. A note states that the leap-second offset is exactly known while the camera offset must be measured from the data.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="86" y="86" text-anchor="end" font-size="12.5" font-weight="700" fill="var(--primary-700)">GPS time</text>
  <line x1="100" y1="80" x2="800" y2="80" stroke="var(--primary)" stroke-width="2.4"/>
  <text x="86" y="176" text-anchor="end" font-size="12.5" font-weight="700" fill="var(--accent-green)">UTC</text>
  <line x1="100" y1="170" x2="800" y2="170" stroke="var(--accent-green)" stroke-width="2.4"/>
  <text x="86" y="266" text-anchor="end" font-size="12.5" font-weight="700" fill="var(--accent-gold)">camera clock</text>
  <line x1="100" y1="260" x2="800" y2="260" stroke="var(--accent-gold)" stroke-width="2.4"/>
  <line x1="420" y1="66" x2="420" y2="94" stroke="var(--text)" stroke-width="2.4"/>
  <line x1="420" y1="156" x2="420" y2="184" stroke="var(--text)" stroke-width="2.4"/>
  <rect x="392" y="246" width="56" height="28" rx="4" fill="var(--accent-gold)" opacity="0.3"/>
  <text x="420" y="46" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">event marker — sub-millisecond</text>
  <text x="420" y="300" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">EXIF timestamp — 1 s resolution, drifting</text>
  <g stroke="var(--border-strong)" stroke-width="1.4" stroke-dasharray="4 4">
    <line x1="640" y1="80" x2="640" y2="170"/>
    <line x1="640" y1="170" x2="640" y2="260"/>
  </g>
  <text x="626" y="128" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--text)">exactly 18 s — a known integer</text>
  <text x="626" y="218" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--accent-gold)">unknown, drifting — must be measured</text>
  <text x="430" y="344" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">One offset comes from a table; the other has to come from the data.</text>
  <text x="430" y="368" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Conflating them is why "we applied the leap seconds" so often fails to fix the along-track shift.</text>
</svg>

*Figure 1 — Two offsets, only one of which is a constant you can look up. Applying the leap-second correction is necessary and not sufficient.*

## Minimal reproducible solution

The conversion runs in one direction: everything becomes GPS seconds of week, the frame the trajectory is already in. The camera clock is used only to *order* and *match* frames, never to position them.

```python
from datetime import datetime, timedelta, timezone

GPS_EPOCH = datetime(1980, 1, 6, tzinfo=timezone.utc)
LEAP_SECONDS_2026 = 18          # GPS − UTC; changes only on a leap-second event


def utc_to_gps_seconds(when: datetime, leap: int = LEAP_SECONDS_2026) -> float:
    """UTC datetime to continuous GPS seconds since the GPS epoch."""
    if when.tzinfo is None:
        raise ValueError("naive datetime: declare the timezone explicitly")
    delta = when.astimezone(timezone.utc) - GPS_EPOCH
    return delta.total_seconds() + leap


def gps_seconds_to_week_tow(gps_seconds: float) -> tuple[int, float]:
    """Split into GPS week and time of week, the form most loggers use."""
    week = int(gps_seconds // 604800)
    return week, gps_seconds - week * 604800
```

Rejecting naive datetimes is the guard that matters most. An EXIF timestamp carries no timezone, and the default assumption — the machine's local zone — silently introduces an offset of whole hours on any laptop not set to UTC. That error is large enough to place a survey in a completely different part of the trajectory, which at least fails loudly; the dangerous variant is a half-hour zone, where the interpolation still succeeds inside a long flight.

With both series in GPS seconds, the residual camera offset is measured rather than assumed:

```python
import numpy as np


def estimate_clock_offset(exif_gps_s: np.ndarray, marker_gps_s: np.ndarray,
                          max_offset_s: float = 120.0) -> float:
    """Median offset between the camera clock and the receiver's markers.

    Both arrays must be sorted and of equal length: pair by order after
    confirming the counts match, because a dropped frame breaks index pairing.
    """
    if exif_gps_s.shape != marker_gps_s.shape:
        raise ValueError(
            f"{exif_gps_s.size} EXIF timestamps vs {marker_gps_s.size} markers — "
            "resolve the count difference before pairing")

    diffs = exif_gps_s - marker_gps_s
    offset = float(np.median(diffs))
    spread = float(np.percentile(diffs, 95) - np.percentile(diffs, 5))
    if abs(offset) > max_offset_s:
        raise ValueError(f"implausible offset {offset:.1f} s — check the timezone")
    if spread > 2.0:
        raise ValueError(
            f"offset spread {spread:.2f} s — the pairing is wrong, not the clock")
    return offset
```

The spread check is what distinguishes a clock offset from a pairing error. A genuine clock offset is *constant*: every frame is off by the same amount, so the spread is bounded by the one-second EXIF resolution. A spread of several seconds means frames have been paired with the wrong markers, and applying the median of that would be applying an average of a mistake.

## Edge-case matrix

| Input variant | Naive handling gives | Correct handling |
| --- | --- | --- |
| EXIF with no timezone | Local-zone assumption, hours of error | Reject; require an explicit zone |
| Camera clock set to local time | A whole-hour offset absorbed as "drift" | Detect via the plausibility bound |
| Leap second inserted mid-project | One-second step between flights | Apply the table value for each flight's date |
| `SubSecTimeOriginal` present | Ignored, 1 s quantisation retained | Use it; it is the only sub-second EXIF source |
| Markers outnumber images | Index pairing misaligns everything after | Fail on the count mismatch |
| Two flights in one trajectory | One median offset for two clocks | Estimate per flight, not per project |
| Rolling shutter | Offset varies down the frame | Out of scope here; model in the reconstruction |
| Camera clock reset mid-flight | Median hides a step change | Check the diff series for a discontinuity |

The last row deserves a specific test rather than a note: a camera that loses power and resets its clock produces two constant offsets rather than one, and a median across both is wrong for every frame.

```python
def assert_single_clock_regime(diffs: np.ndarray, tol_s: float = 0.5) -> None:
    """Reject a batch whose camera clock stepped part-way through."""
    running = np.abs(diffs - np.median(diffs))
    if running.max() > tol_s:
        idx = int(np.argmax(running))
        raise ValueError(
            f"clock discontinuity near frame {idx}: "
            f"offset departs by {running[idx]:.2f} s — split the batch")
```

## Verification snippet

The final check is geometric rather than temporal, and it is the one that catches a residual offset the clock arithmetic missed: project the correction onto the flight heading and require it to be small.

```python
import numpy as np


def along_track_bias(stations: np.ndarray, reference: np.ndarray) -> float:
    """Median displacement along the direction of travel, in metres.

    A residual timing error shows up here and almost nowhere else, because
    the aircraft is moving along its heading and not across it.
    """
    step = np.diff(stations, axis=0)
    heading = step / (np.linalg.norm(step, axis=1, keepdims=True) + 1e-9)
    delta = stations[:-1] - reference[:-1]
    return float(np.median(np.einsum("ij,ij->i", heading, delta)))


def assert_timing_resolved(stations, reference, speed_ms: float,
                           tol_ms: float = 20.0) -> None:
    bias_m = along_track_bias(stations, reference)
    bias_ms = abs(bias_m) / speed_ms * 1000.0
    assert bias_ms < tol_ms, (
        f"along-track bias {bias_m:.3f} m ≈ {bias_ms:.0f} ms of unresolved "
        "clock offset")
```

Twenty milliseconds is a reasonable tolerance: at 12 m/s it is 24 cm, comfortably inside a topographic class and comfortably outside what a correct reconciliation leaves behind. Report the bias in milliseconds as well as metres — the millisecond figure is comparable across flights at different speeds, and it is what a hardware trigger delay looks like.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="bias-t bias-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bias-t">A timing error is along-track and nothing else</title>
  <desc id="bias-d">Two plan views of the same flight strip. In the first, a residual timing offset displaces every camera station along the direction of travel by the same distance, so the whole strip slides forward while its cross-track positions are unchanged. In the second, a positional error unrelated to timing scatters the stations in all directions. Beneath, the projection of the displacement onto the heading is plotted for both: a tight non-zero cluster for the timing error and a zero-centred spread for the positional one. A note gives the conversion between the along-track bias in metres and the clock offset in milliseconds at a given ground speed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="bs-a" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <text x="215" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">timing offset</text>
  <line x1="60" y1="120" x2="380" y2="120" stroke="var(--border-strong)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <g fill="var(--primary)">
    <circle cx="90" cy="120" r="4"/><circle cx="150" cy="120" r="4"/><circle cx="210" cy="120" r="4"/>
    <circle cx="270" cy="120" r="4"/><circle cx="330" cy="120" r="4"/>
  </g>
  <g stroke="var(--accent-gold)" stroke-width="2" marker-end="url(#bs-a)">
    <line x1="90" y1="120" x2="118" y2="120"/><line x1="150" y1="120" x2="178" y2="120"/>
    <line x1="210" y1="120" x2="238" y2="120"/><line x1="270" y1="120" x2="298" y2="120"/>
    <line x1="330" y1="120" x2="358" y2="120"/>
  </g>
  <text x="215" y="166" text-anchor="middle" font-size="11.5" fill="var(--text)">identical displacement, all along the heading</text>
  <text x="645" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">positional error</text>
  <line x1="490" y1="120" x2="810" y2="120" stroke="var(--border-strong)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <g fill="var(--primary)">
    <circle cx="520" cy="120" r="4"/><circle cx="580" cy="120" r="4"/><circle cx="640" cy="120" r="4"/>
    <circle cx="700" cy="120" r="4"/><circle cx="760" cy="120" r="4"/>
  </g>
  <g stroke="var(--accent-red)" stroke-width="2">
    <line x1="520" y1="120" x2="536" y2="104"/><line x1="580" y1="120" x2="566" y2="136"/>
    <line x1="640" y1="120" x2="658" y2="130"/><line x1="700" y1="120" x2="686" y2="106"/>
    <line x1="760" y1="120" x2="774" y2="134"/>
  </g>
  <text x="645" y="166" text-anchor="middle" font-size="11.5" fill="var(--text)">scattered in direction and magnitude</text>
  <line x1="120" y1="250" x2="740" y2="250" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="430" y="228" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">displacement projected onto the heading</text>
  <text x="430" y="272" text-anchor="middle" font-size="11" fill="var(--muted)">0</text>
  <g fill="var(--accent-gold)">
    <circle cx="560" cy="250" r="5"/><circle cx="566" cy="250" r="5"/><circle cx="572" cy="250" r="5"/>
    <circle cx="556" cy="250" r="5"/><circle cx="568" cy="250" r="5"/>
  </g>
  <g fill="var(--accent-red)">
    <circle cx="380" cy="250" r="5"/><circle cx="430" cy="250" r="5"/><circle cx="470" cy="250" r="5"/>
    <circle cx="410" cy="250" r="5"/><circle cx="450" cy="250" r="5"/>
  </g>
  <text x="430" y="322" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">bias in metres ÷ ground speed = clock offset in seconds</text>
  <text x="430" y="348" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Reporting the offset in milliseconds makes it comparable across flights and recognisable as a trigger delay.</text>
</svg>

*Figure 2 — The projection that isolates timing from everything else. A residual clock offset is the only error that displaces every station by the same distance in the direction of travel.*

## When to escalate

- **The bias is stable across flights at the same speed but scales with speed.** That is a real time offset, most often a fixed hardware trigger delay between the shutter opening and the pulse reaching the receiver. Measure it once and apply it as a constant; it is a property of the aircraft, not of the day.
- **The bias differs between strips flown in opposite directions.** That is not timing — a timing error reverses sign with heading and so cancels in the median. Look at the lever arm instead, as described in [RTK and PPK geotagging workflows in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/).
- **Everything reconciles and the block is still displaced uniformly in plan.** Timing is resolved and the remaining error is a frame or epoch mismatch, which is a coordinate problem rather than a temporal one; see [converting WGS84 to a local grid with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/converting-wgs84-to-local-grid-with-python/).

## Related

- [RTK and PPK geotagging workflows in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/)
- [Fixing camera event marker offsets in PPK logs](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/fixing-camera-event-marker-offsets-in-ppk-logs/)
- [How to validate EXIF GPS data before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/)

← [RTK and PPK Geotagging Workflows in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/)

<svg viewBox="0 0 860 360" role="img" aria-labelledby="res-t2 res-d2" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="res-t2">Position error contributed by timestamp resolution, against ground speed</title>
  <desc id="res-d2">A chart of positional uncertainty against ground speed for three timestamp resolutions. A one-second EXIF resolution produces error from four metres at four metres per second to eighteen metres at eighteen metres per second. A ten-millisecond resolution stays under twenty centimetres across the whole range. A one-millisecond hardware event marker stays under two centimetres. Horizontal lines mark a five-centimetre and a three-centimetre survey tolerance, both of which only the hardware marker satisfies at any realistic survey speed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <line x1="90" y1="250" x2="800" y2="250" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="242" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">5 cm tolerance</text>
  <line x1="90" y1="50" x2="90" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="270" x2="800" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="292" text-anchor="middle">4</text>
    <text x="268" y="292" text-anchor="middle">8</text>
    <text x="445" y="292" text-anchor="middle">12</text>
    <text x="622" y="292" text-anchor="middle">15</text>
    <text x="790" y="292" text-anchor="middle">18</text>
  </g>
  <text x="445" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">ground speed (m/s)</text>
  <text x="40" y="160" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 160)">position error (log)</text>
  <polyline points="90,88 268,72 445,62 622,56 790,50" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="430" y="52" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">1 s — EXIF base tag</text>
  <polyline points="90,196 268,180 445,170 622,164 790,158" fill="none" stroke="var(--accent-violet)" stroke-width="2.6"/>
  <text x="430" y="192" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-violet)">10 ms — sub-second EXIF</text>
  <polyline points="90,262 268,258 445,254 622,252 790,250" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="300" y="242" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">1 ms — hardware event marker</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">This is why the event marker is the measurement and the EXIF timestamp is only a way to match filenames to markers.</text>
</svg>

*Figure 3 — Timestamp resolution converted into metres. At any survey speed the EXIF base tag alone cannot support a centimetre-class product, regardless of how good the trajectory is.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Applying PPK Corrections to Image Timestamps",
  "description": "Reconcile the camera clock, the receiver clock and GPS time so camera stations are not displaced along the flight direction, measuring the residual offset from the data rather than assuming it.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Convert everything to GPS seconds",
      "text": "Move all timestamps into continuous GPS seconds, applying the leap-second integer for the flight's date and rejecting naive datetimes that would inherit the machine's local timezone."
    },
    {
      "@type": "HowToStep",
      "name": "Measure the residual camera offset",
      "text": "Take the median difference between EXIF timestamps and event markers, and reject the batch when the spread is large, since a genuine clock offset is constant while a pairing error is not."
    },
    {
      "@type": "HowToStep",
      "name": "Check for a clock discontinuity",
      "text": "Test the difference series for a step change, because a camera that reset mid-flight has two constant offsets and a single median is wrong for every frame."
    },
    {
      "@type": "HowToStep",
      "name": "Verify along-track",
      "text": "Project the station displacement onto the flight heading and require the bias to correspond to under twenty milliseconds of offset, reporting the figure in milliseconds so it is comparable across flights."
    }
  ]
}
</script>
