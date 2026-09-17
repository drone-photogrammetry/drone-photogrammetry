---
title: "Normalizing Timestamps and Timezones in EXIF"
description: "EXIF has no timezone. A PPK match that fails by exactly one hour, a survey that spans a daylight-saving boundary, and the sub-second field that decides whether geotagging works at all."
slug: normalizing-timestamps-and-timezones-in-exif
type: howto
breadcrumb: "Timestamps & Timezones"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Normalizing Timestamps and Timezones in EXIF

The PPK geotagging run reports that no camera events matched any image. The trajectory covers the flight, the image count is right, and the timestamps look correct in every viewer. They are out by exactly 3,600 seconds.

EXIF's `DateTimeOriginal` has no timezone. It is a local wall-clock time with no indication of which locality, and whether it is UTC, local standard time or local summer time depends on how the camera's clock was set — which is a decision somebody made months ago and did not record.

This page covers establishing what the timestamps actually mean, normalising them to a single frame, and handling the sub-second precision that trajectory matching depends on. It supports the ingest work in [validating and repairing EXIF metadata at scale](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/).

## What each timestamp field actually means

**`DateTimeOriginal`** is when the shutter fired, in the camera's local time, to one-second resolution. No offset.

**`OffsetTimeOriginal`** carries the UTC offset when the camera knows it, which many drone cameras do not write. When it is present, the ambiguity disappears.

**`SubSecTimeOriginal`** carries fractional seconds. Its absence is the quiet killer for PPK: at 8 m/s, one second of uncertainty is eight metres of position error, which is larger than everything the correction was meant to achieve.

**`GPSDateStamp` and `GPSTimeStamp`** are, when present, UTC by definition. That makes them the most useful field on the whole image for resolving the ambiguity, and they are routinely ignored.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="ts-t ts-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ts-t">The timestamp fields available on a drone image and what each resolves</title>
  <desc id="ts-d">Four fields compared. DateTimeOriginal gives local wall-clock time to one-second resolution with no timezone, resolving nothing on its own. OffsetTimeOriginal gives the UTC offset when present, which removes the ambiguity entirely. SubSecTimeOriginal gives fractional seconds, without which one second of uncertainty is eight metres of position error at typical survey speed. GPS time stamp fields are UTC by definition and resolve the offset directly by comparison with DateTimeOriginal. A note records that the last of these is present more often than it is used.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="40" y="70" width="380" height="110" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="230" y="100" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">DateTimeOriginal</text>
  <text x="230" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">local wall clock, 1 s resolution</text>
  <text x="230" y="154" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">resolves nothing on its own</text>
  <rect x="440" y="70" width="380" height="110" rx="9" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="630" y="100" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">OffsetTimeOriginal</text>
  <text x="630" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">the UTC offset, when written</text>
  <text x="630" y="154" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">removes the ambiguity entirely</text>
  <rect x="40" y="200" width="380" height="110" rx="9" fill="var(--accent-gold)" opacity="0.2" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="230" y="230" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">SubSecTimeOriginal</text>
  <text x="230" y="258" text-anchor="middle" font-size="11.5" fill="var(--text)">fractional seconds</text>
  <text x="230" y="284" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">without it, 8 m of PPK error</text>
  <rect x="440" y="200" width="380" height="110" rx="9" fill="var(--primary)" opacity="0.2" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="630" y="230" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">GPSDateStamp / GPSTimeStamp</text>
  <text x="630" y="258" text-anchor="middle" font-size="11.5" fill="var(--text)">UTC by definition</text>
  <text x="630" y="284" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--primary-700)">resolves the offset directly</text>
  <text x="430" y="358" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The bottom-right field answers the question and is the one most often ignored.</text>
  <text x="430" y="384" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Comparing it against DateTimeOriginal gives the camera's offset, measured rather than assumed.</text>
</svg>

*Figure 1 — Four fields, one of which resolves the ambiguity by itself.*

## Minimal reproducible solution

Measure the offset from the images rather than assuming it.

```python
from datetime import datetime, timedelta, timezone

import numpy as np


def infer_utc_offset(records: list[dict]) -> dict:
    """Recover the camera's UTC offset by comparing local and GPS timestamps.

    GPSTimeStamp is UTC by definition, so the difference between it and
    DateTimeOriginal is the camera's offset — measured from the data rather
    than assumed from the site's location.
    """
    deltas = []
    for r in records:
        local = r.get("DateTimeOriginal")
        gps_date, gps_time = r.get("GPSDateStamp"), r.get("GPSTimeStamp")
        if not (local and gps_date and gps_time):
            continue
        try:
            lt = datetime.strptime(local, "%Y:%m:%d %H:%M:%S")
            gt = datetime.strptime(f"{gps_date} {gps_time}", "%Y:%m:%d %H:%M:%S")
        except ValueError:
            continue
        deltas.append((lt - gt).total_seconds())

    if not deltas:
        return {"offset_hours": None,
                "note": "no GPS timestamps — the offset cannot be measured"}

    arr = np.array(deltas)
    median = float(np.median(arr))
    spread = float(np.percentile(arr, 95) - np.percentile(arr, 5))
    rounded = round(median / 900) * 900          # offsets are quarter-hour multiples

    return {"offset_seconds": rounded,
            "offset_hours": rounded / 3600.0,
            "samples": int(arr.size),
            "spread_seconds": spread,
            "confident": spread < 3.0,
            "note": ("offset measured from GPS timestamps" if spread < 3.0 else
                     "GPS and local times disagree inconsistently — a clock drifted")}
```

Rounding to the nearest quarter hour encodes a real constraint: every timezone offset in use is a multiple of fifteen minutes, so a measured value of 3,598 seconds is one hour with a two-second clock error rather than an unusual offset.

## Handling the survey that crosses a boundary

Two boundaries cause trouble, and both are rare enough to be forgotten and common enough to happen.

A **daylight-saving transition** during a flight shifts the wall clock by an hour partway through, so timestamps jump or repeat. A survey flown across the change is best handled by converting everything through the GPS timestamps rather than by applying a single offset.

A **midnight crossing** breaks any code that sorts on time-of-day rather than on a full datetime, and produces an ordering where the last frames of a flight precede the first.

```python
import pandas as pd


def to_utc(df: pd.DataFrame, offset_seconds: int) -> pd.DataFrame:
    """Convert to UTC, preferring GPS time where it exists.

    A per-image preference for GPS time handles a daylight-saving transition
    for free, because each image carries its own unambiguous UTC reading.
    """
    out = df.copy()
    local = pd.to_datetime(out["DateTimeOriginal"], format="%Y:%m:%d %H:%M:%S",
                           errors="coerce")
    from_offset = (local - pd.Timedelta(seconds=offset_seconds)).dt.tz_localize("UTC")

    gps = pd.to_datetime(out.get("GPSDateStamp", "").astype(str) + " "
                         + out.get("GPSTimeStamp", "").astype(str),
                         format="%Y:%m:%d %H:%M:%S", errors="coerce",
                         utc=True)

    out["timestamp"] = gps.fillna(from_offset)
    out["timestamp_source"] = np.where(gps.notna(), "GPS (UTC)",
                                       f"local minus {offset_seconds}s")

    subsec = pd.to_numeric(out.get("SubSecTimeOriginal", 0), errors="coerce").fillna(0)
    out["timestamp"] = out["timestamp"] + pd.to_timedelta(subsec / 1000.0, unit="s")
    out["has_subsecond"] = subsec.gt(0)
    return out
```

<svg viewBox="0 0 880 372" role="img" aria-labelledby="tzfault-t tzfault-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="tzfault-t">Three timestamp faults, and how each announces itself</title>
  <desc id="tzfault-d">Three rows. A naive local timestamp with no offset recorded is the common case, and it announces itself as a constant whole-hour discrepancy against a trajectory, which is easy to spot and easy to correct once suspected. A camera clock drifting against true time announces itself as a discrepancy that grows across the flight, and correcting it needs a linear fit rather than a constant offset. A camera clock set to a wholly wrong date announces itself immediately and is the least damaging of the three, precisely because nobody can overlook it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">naive local time, no offset</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">a constant whole-hour discrepancy against the trajectory</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">clock drift</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">a discrepancy that grows across the flight — needs a fit, not an offset</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">a wholly wrong date</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">obvious, and therefore the least damaging of the three</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The first is the dangerous one: a whole-hour error looks like a plausible time.</text>
</svg>

*Figure 3 — Three faults, and the subtlest is the most common.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| No offset tag, no GPS time | Offset unknowable | Assume, record the assumption, flag it |
| GPS time present | Offset measurable | Use it; the ambiguity disappears |
| Camera clock drifted | GPS and local disagree inconsistently | Use GPS time per image |
| DST transition mid-flight | Timestamps jump or repeat | Prefer GPS time per image |
| Midnight crossing | Ordering breaks | Sort on full datetime, never time of day |
| No sub-second field | PPK matches poorly | Match on sequence, or accept metre-level error |
| Sub-second in a vendor tag | Appears absent | Check XMP as well as EXIF |
| Two cameras, different clocks | Timestamps not comparable | Offset each separately |

The no-sub-second case deserves a fallback rather than a failure, because it is common on older aircraft:

```python
import numpy as np


def match_by_sequence(image_times, event_times) -> dict:
    """Pair images to camera events by order when sub-second time is unavailable.

    Requires that no image and no event is missing, which is checkable: the
    counts must match and the interval patterns must correlate.
    """
    if len(image_times) != len(event_times):
        return {"matched": False,
                "note": f"{len(image_times)} images against {len(event_times)} events "
                        "— sequence matching needs an exact correspondence"}
    di = np.diff(np.sort(np.asarray(image_times, dtype=float)))
    de = np.diff(np.sort(np.asarray(event_times, dtype=float)))
    corr = float(np.corrcoef(di, de)[0, 1]) if di.size > 2 else 0.0
    return {"matched": corr > 0.95, "interval_correlation": corr,
            "note": "sequence matching is safe only when the intervals agree"}
```

## Verification snippet

```python
import numpy as np
import pandas as pd


def verify_timestamps(df: pd.DataFrame, *, expected_interval_s: float) -> dict:
    """Do the normalised timestamps describe a single coherent flight?"""
    t = pd.to_datetime(df["timestamp"], utc=True).sort_values()
    gaps = t.diff().dt.total_seconds().dropna()

    problems = []
    if (gaps <= 0).any():
        problems.append("non-monotonic timestamps — a clock reset or a merge")
    if gaps.max() > 20 * expected_interval_s:
        problems.append(f"largest gap is {gaps.max():.0f} s — two flights merged")
    median = float(gaps.median()) if len(gaps) else float("nan")
    if abs(median - expected_interval_s) > 0.3 * expected_interval_s:
        problems.append(f"median interval {median:.1f} s against an expected "
                        f"{expected_interval_s:.1f} s — images may be missing")
    if not df.get("has_subsecond", pd.Series(dtype=bool)).all():
        problems.append("some images lack sub-second time — PPK accuracy will suffer")

    return {"images": len(df), "duration_min": float((t.max() - t.min()).total_seconds() / 60),
            "median_interval_s": median, "problems": problems}
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="off-t2 off-d2" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="off-t2">Position error from timestamp uncertainty at survey speed</title>
  <desc id="off-d2">A curve of position error against timestamp uncertainty for an aircraft flying at eight metres per second. At one millisecond the error is under a centimetre. At ten milliseconds it is eight centimetres. At one hundred milliseconds it is eighty centimetres. At one second, the resolution of the EXIF field without a sub-second tag, it is eight metres. A shaded band marks the region below three centimetres where the timing is not the limiting factor for a PPK survey.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="100" y="230" width="700" height="60" fill="var(--accent-green)" opacity="0.13"/>
  <text x="740" y="256" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-green)">timing is not the limit here</text>
  <line x1="100" y1="60" x2="100" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="130" y="312">1 ms</text>
    <text x="300" y="312">10 ms</text>
    <text x="470" y="312">100 ms</text>
    <text x="640" y="312">500 ms</text>
    <text x="780" y="312">1 s</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">timestamp uncertainty</text>
  <text x="48" y="175" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 48 175)">position error</text>
  <polyline points="130,282 300,248 470,196 640,130 780,80" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <circle cx="780" cy="80" r="6" fill="var(--accent-red)"/>
  <text x="768" y="68" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">8 m — EXIF without sub-second</text>
  <circle cx="300" cy="248" r="6" fill="var(--accent-green)"/>
  <text x="316" y="240" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">8 cm at 10 ms</text>
  <text x="430" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A centimetre-accurate trajectory is wasted on a one-second timestamp.</text>
</svg>

*Figure 2 — Why the sub-second field decides whether a PPK survey was worth flying.*

## Setting the camera up so none of this is needed

Every technique above exists to recover information that could have been recorded correctly at capture. Three settings, checked once per aircraft, remove the problem permanently.

**Set the camera clock to UTC.** Not local time. The offset then has one value, it is zero, and nothing about daylight saving or site location enters the pipeline. Operators occasionally object because image timestamps in a file browser no longer match the time of day, which is a small cost against the class of failure it removes.

**Enable GPS time stamping.** Where the camera supports writing `GPSDateStamp` and `GPSTimeStamp`, turn it on. It makes every image self-describing in UTC and removes the need to infer anything.

**Confirm sub-second recording.** Where the camera can write `SubSecTimeOriginal`, it should. Where it cannot, that is a hard limit on what any PPK workflow with that aircraft can deliver, and it is better known before a client is promised centimetres.

A short checklist covering those three, run when an aircraft enters service and after every firmware update, is cheaper than any of the recovery code on this page — and firmware updates are exactly when these settings quietly revert.

## When to escalate

- **No GPS timestamps and no offset tag.** The offset cannot be measured from the images. Establish it from the flight log, or from a photograph of a clock, and record the method.
- **The camera clock drifted during the flight.** GPS time per image handles it; a single offset does not. If neither is available, the survey's timing is not trustworthy for PPK.
- **Sub-second time is absent and centimetre accuracy is required.** The hardware cannot support the claim. Sequence matching helps only when nothing is missing.

## Related

- [Validating and Repairing EXIF Metadata at Scale](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/)
- [Applying PPK Corrections to Image Timestamps](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/applying-ppk-corrections-to-image-timestamps/)
- [Fixing Camera Event Marker Offsets in PPK Logs](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/fixing-camera-event-marker-offsets-in-ppk-logs/)

← [Validating and Repairing EXIF Metadata at Scale](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Normalizing Timestamps and Timezones in EXIF",
  "description": "Resolve the timezone ambiguity in EXIF timestamps by measuring the camera's offset against its GPS time stamps, convert a survey to UTC per image, and handle missing sub-second precision explicitly.",
  "step": [
    {"@type": "HowToStep", "name": "Measure the offset rather than assuming it", "text": "GPS time stamps are UTC by definition, so the difference against DateTimeOriginal is the camera's offset, rounded to the nearest quarter hour."},
    {"@type": "HowToStep", "name": "Prefer GPS time per image", "text": "A per-image UTC reading handles a clock drift or a daylight-saving transition mid-flight, which a single applied offset cannot."},
    {"@type": "HowToStep", "name": "Treat missing sub-second time as a hardware limit", "text": "At eight metres per second, one second of uncertainty is eight metres of position error, which is larger than everything a PPK correction achieves."},
    {"@type": "HowToStep", "name": "Verify the series is one coherent flight", "text": "Non-monotonic timestamps, a gap far above the capture interval, or a median interval away from the expected rate each indicate a merge or missing images."}
  ]
}
</script>
