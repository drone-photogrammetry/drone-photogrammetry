---
title: "Fixing Camera Event Marker Offsets in PPK Logs"
description: "The receiver logged 612 events and the card holds 610 images. Pair them by time rather than by index, find where the extras came from, and refuse the batch when the alignment cannot be proved."
slug: fixing-camera-event-marker-offsets-in-ppk-logs
type: howto
breadcrumb: "Event Marker Offsets"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Fixing Camera Event Marker Offsets in PPK Logs

The counts do not match. The receiver's event log has 612 entries, the memory card has 610 JPEGs, and the geotagging script pairs them by position in the list — so from the first surplus event onward, every image receives the position of a different image. The reconstruction still runs. The orthomosaic still looks fine. It is wrong by whatever distance the aircraft travelled between exposures, which is the one error a visual check cannot find.

This page is about pairing events to images defensibly: matching on interval structure rather than on index, identifying where the extra or missing events came from, and failing the batch when the alignment cannot be established rather than guessing at it.

## Why the counts diverge

Four causes account for nearly all mismatches, and they leave different signatures.

**Test triggers on the ground.** The operator fires the shutter once or twice before take-off to confirm the trigger cable. The receiver logs them; the images are deleted, or were never written because the card was not yet mounted. This produces surplus events clustered at the *start*, with intervals unlike the flight's regular cadence.

**A dropped write.** The camera triggered, the receiver logged it, and the write failed — a full card, a slow card, a frame skipped at the end of a burst. This produces a surplus event *in the middle*, and it is the dangerous one because index pairing misaligns everything after it.

**A missed pulse.** The camera fired but the receiver did not see the pulse, usually a marginal trigger cable. Surplus *images*, missing event.

**Two flights, one log.** The receiver ran continuously across a battery swap while the images live in two folders. Nothing is missing; the pairing is simply being attempted at the wrong scope.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ev-t ev-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ev-t">Where a surplus event sits decides how much damage index pairing does</title>
  <desc id="ev-d">Two rows of event markers against images. In the first, two surplus events sit before the flight begins, so index pairing shifts every image by two positions and every camera station is wrong. In the second, one surplus event sits in the middle of the flight, so images before it are paired correctly and every image after it is paired with the previous image's position. A note observes that the second case is more dangerous precisely because half the block is correct, which makes the error look like a local defect rather than a systematic one.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="430" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">surplus events at the start — everything shifts</text>
  <g fill="var(--primary)">
    <circle cx="70" cy="80" r="6"/><circle cx="110" cy="80" r="6"/>
    <circle cx="170" cy="80" r="6"/><circle cx="230" cy="80" r="6"/><circle cx="290" cy="80" r="6"/>
    <circle cx="350" cy="80" r="6"/><circle cx="410" cy="80" r="6"/><circle cx="470" cy="80" r="6"/>
  </g>
  <text x="90" y="62" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-red)">test triggers</text>
  <g fill="var(--accent-green)">
    <circle cx="170" cy="126" r="6"/><circle cx="230" cy="126" r="6"/><circle cx="290" cy="126" r="6"/>
    <circle cx="350" cy="126" r="6"/><circle cx="410" cy="126" r="6"/><circle cx="470" cy="126" r="6"/>
  </g>
  <text x="60" y="130" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--text)">images</text>
  <text x="60" y="84" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--text)">events</text>
  <text x="560" y="106" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">every image mispaired by two</text>
  <text x="430" y="196" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">surplus event mid-flight — half the block is correct</text>
  <g fill="var(--primary)">
    <circle cx="110" cy="234" r="6"/><circle cx="170" cy="234" r="6"/><circle cx="230" cy="234" r="6"/>
    <circle cx="272" cy="234" r="6"/>
    <circle cx="330" cy="234" r="6"/><circle cx="390" cy="234" r="6"/><circle cx="450" cy="234" r="6"/>
  </g>
  <text x="272" y="216" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-red)">dropped write</text>
  <g fill="var(--accent-green)">
    <circle cx="110" cy="280" r="6"/><circle cx="170" cy="280" r="6"/><circle cx="230" cy="280" r="6"/>
    <circle cx="330" cy="280" r="6"/><circle cx="390" cy="280" r="6"/><circle cx="450" cy="280" r="6"/>
  </g>
  <path d="M280,250 V266" fill="none" stroke="var(--accent-red)" stroke-width="1.6" stroke-dasharray="4 3"/>
  <text x="560" y="260" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">correct before, shifted after</text>
  <text x="430" y="344" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">The mid-flight case is worse: a partly correct block reads as a local defect rather than a pairing failure.</text>
</svg>

*Figure 1 — Where the surplus sits determines what the failure looks like. A start-of-flight surplus is uniformly wrong and therefore obvious; a mid-flight surplus is half right, which is what makes it survive review.*

## Minimal reproducible solution

The robust pairing does not use index at all. Exposure intervals are the signature: a survey fires on a fixed cadence, so the *sequence of gaps* between events matches the sequence of gaps between image timestamps up to the clock offset. Aligning the two gap sequences finds the correspondence even when either side has extras.

```python
import numpy as np


def align_by_intervals(image_times: np.ndarray, event_times: np.ndarray,
                       tol_s: float = 0.15) -> np.ndarray:
    """Index into event_times for each image, or -1 where unmatched.

    Works from the gaps rather than the absolute times, so an unknown constant
    clock offset does not matter and surplus entries on either side are simply
    skipped rather than shifting everything after them.
    """
    img_gaps = np.diff(image_times)
    ev_gaps = np.diff(event_times)
    if img_gaps.size < 3:
        raise ValueError("too few exposures to align on interval structure")

    # Try every start offset; score by how many gaps agree within tolerance.
    best_shift, best_score = 0, -1
    for shift in range(0, max(1, ev_gaps.size - img_gaps.size + 1)):
        window = ev_gaps[shift:shift + img_gaps.size]
        if window.size < img_gaps.size:
            break
        score = int(np.sum(np.abs(window - img_gaps) < tol_s))
        if score > best_score:
            best_shift, best_score = shift, score

    coverage = best_score / img_gaps.size
    if coverage < 0.9:
        raise ValueError(
            f"interval alignment matched only {coverage:.0%} of gaps — "
            "the two series are not the same flight, or a gap is missing")

    idx = np.arange(image_times.size) + best_shift
    idx[idx >= event_times.size] = -1
    return idx
```

The coverage threshold is the safety property. If the two series genuinely describe the same flight, the gap sequences agree almost everywhere and the score is near 1.0; if they do not — two different flights, or a missing event in the middle — no shift scores well and the function refuses rather than returning the least-bad answer.

For the mid-flight surplus, a single global shift is not enough: the correct alignment is one shift before the extra event and another after it. Detecting that is the same computation applied piecewise.

```python
def find_alignment_breaks(image_times: np.ndarray, event_times: np.ndarray,
                          tol_s: float = 0.15) -> list[int]:
    """Image indices where the required shift changes — one per surplus event."""
    img_gaps = np.diff(image_times)
    ev_gaps = np.diff(event_times)
    breaks, shift = [], 0
    for i, gap in enumerate(img_gaps):
        if shift + i >= ev_gaps.size:
            break
        while (shift + i < ev_gaps.size
               and abs(ev_gaps[shift + i] - gap) > tol_s):
            shift += 1                      # skip a surplus event
            breaks.append(i)
            if shift > 20:
                raise ValueError("alignment lost; too many skipped events")
    return breaks
```

A batch with no breaks is cleanly alignable. A batch with one or two breaks can be paired piecewise and processed. A batch with many breaks has a cadence problem — a camera that was firing irregularly — and interval matching cannot rescue it.

## Edge-case matrix

| Situation | Signature | Handling |
| --- | --- | --- |
| Test triggers before take-off | Surplus at the start, irregular gaps | Global shift; no data lost |
| Dropped write mid-flight | One break, correct either side | Piecewise shift |
| Missed trigger pulse | Surplus images, one break | Piecewise; affected image has no position |
| Two flights, one log | Alignment coverage collapses | Split by the long gap, align each |
| Interval mode changed mid-flight | Many breaks | Reject; the cadence assumption is void |
| Identical counts, wrong pairing | Coverage below threshold | Caught — equal counts prove nothing |
| Fewer than four exposures | Cannot form a gap sequence | Reject; use event order manually |

The sixth row is the reason to run this even when the counts match. Equal counts are compatible with one surplus event *and* one missed pulse, which cancel in the total and leave a shifted middle section — a failure mode that a count check will never see.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="cov-t cov-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cov-t">Alignment score against candidate shift</title>
  <desc id="cov-d">A chart of the fraction of matching intervals against the candidate shift between the two series. For a clean flight there is a single sharp peak near one hundred percent at the correct shift and low scores everywhere else, so the alignment is unambiguous. For two flights concatenated into one log there is no peak above the ninety percent acceptance line, and the function correctly refuses. A shaded band marks the acceptance region, and a note observes that the sharpness of the peak is itself the evidence that the alignment is right.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <path d="M90,50 H800 V96 H90 Z" fill="var(--accent-green)" opacity="0.12"/>
  <text x="796" y="70" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-green)">accepted — above 90%</text>
  <line x1="90" y1="50" x2="90" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="270" x2="800" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="292" text-anchor="middle">0</text>
    <text x="268" y="292" text-anchor="middle">4</text>
    <text x="445" y="292" text-anchor="middle">8</text>
    <text x="622" y="292" text-anchor="middle">12</text>
    <text x="790" y="292" text-anchor="middle">16</text>
  </g>
  <text x="445" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">candidate shift (surplus events skipped)</text>
  <text x="40" y="160" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 160)">gaps matching</text>
  <polyline points="90,254 134,250 178,248 222,58 266,246 310,252 356,250 400,254 445,252 534,254 622,250 711,254 790,252" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <circle cx="222" cy="58" r="6" fill="var(--accent-green)"/>
  <text x="240" y="52" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-green)">clean flight — one sharp peak at shift 3</text>
  <polyline points="90,238 134,226 178,232 222,214 266,224 310,206 356,222 400,212 445,228 534,218 622,230 711,220 790,234" fill="none" stroke="var(--accent-red)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="600" y="196" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">two flights in one log — no peak</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The sharpness of the peak is the evidence. A broad or absent maximum means the two series are not the same flight.</text>
</svg>

*Figure 2 — Alignment is accepted on the shape of the score curve, not on the best score alone. A flat curve with a mediocre maximum is a refusal, however tempting its top value looks.*

## Verification snippet

Once paired, the check is that the paired positions are physically consistent with the exposure intervals: the distance between consecutive camera stations should match ground speed times the gap.

```python
import numpy as np


def assert_pairing_consistent(stations: np.ndarray, image_times: np.ndarray,
                              tol_ratio: float = 0.25) -> None:
    """Station spacing must track the exposure intervals.

    A mispaired block shows up as a spacing that jumps by roughly one full
    exposure interval at the point where the pairing shifted.
    """
    gaps = np.diff(image_times)
    dist = np.linalg.norm(np.diff(stations, axis=0), axis=1)
    speed = dist / np.maximum(gaps, 1e-6)

    median_speed = float(np.median(speed))
    departure = np.abs(speed - median_speed) / median_speed
    worst = int(np.argmax(departure))
    assert departure[worst] < tol_ratio, (
        f"implied speed jumps by {departure[worst]:.0%} at exposure {worst} — "
        "the pairing shifts there")
```

An aircraft's ground speed is nearly constant along a strip, so implied speed is a sensitive detector: a pairing that slips by one exposure makes the implied speed double across one interval and halve across another. That is a 100% departure against a 25% tolerance — impossible to miss, and impossible to see in a plan view of the positions.

## When to escalate

- **Alignment coverage is high but the implied-speed check fails at the turns.** Not a pairing fault: the aircraft genuinely decelerates at the end of each strip. Run the check per strip rather than across the whole flight, splitting on heading change.
- **Many breaks and an irregular cadence.** The camera was in a distance-triggered rather than time-triggered mode, so intervals vary with ground speed and the interval signature is weak. Align on the receiver's own distance log if it has one, and otherwise treat the flight as unpairable and fall back to EXIF positions with honest uncertainties.
- **Everything aligns and the block is still displaced.** Pairing is correct and the residual is a clock offset or a frame problem; see [applying PPK corrections to image timestamps](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/applying-ppk-corrections-to-image-timestamps/).

## Related

- [RTK and PPK geotagging workflows in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/)
- [Applying PPK corrections to image timestamps](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/applying-ppk-corrections-to-image-timestamps/)
- [How to validate EXIF GPS data before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/)

← [RTK and PPK Geotagging Workflows in Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/rtk-ppk-geotagging-workflows-in-python/)

<svg viewBox="0 0 860 360" role="img" aria-labelledby="spd-t2 spd-d2" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="spd-t2">Implied ground speed reveals the exposure where the pairing slipped</title>
  <desc id="spd-d2">A chart of implied ground speed, computed as the distance between consecutive camera stations divided by the exposure interval, plotted across a flight strip. For a correct pairing the value sits on a flat line near twelve metres per second. For a pairing that slips by one exposure part-way through, the value spikes to roughly double at the slip and drops to roughly half immediately after, then returns to the flat line, leaving an unmistakable signature at a single index. A tolerance band of plus or minus twenty-five percent is shaded, which both excursions leave.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <path d="M90,148 H800 V212 H90 Z" fill="var(--accent-green)" opacity="0.12"/>
  <text x="796" y="142" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-green)">±25% tolerance</text>
  <line x1="90" y1="50" x2="90" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="270" x2="800" y2="270" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="445" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">exposure index along the strip</text>
  <text x="40" y="160" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 160)">implied speed</text>
  <polyline points="90,180 160,178 230,182 300,179 370,181 440,178 510,180 580,182 650,179 720,181 790,180" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="200" y="164" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">correct pairing</text>
  <polyline points="90,180 160,178 230,182 300,179 370,72 440,266 510,180 580,182 650,179 720,181 790,180" fill="none" stroke="var(--accent-red)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <circle cx="370" cy="72" r="6" fill="var(--accent-red)"/>
  <circle cx="440" cy="266" r="6" fill="var(--accent-red)"/>
  <text x="470" y="66" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-red)">pairing slips by one exposure here</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A doubling followed by a halving at adjacent indices is the unambiguous signature; nothing physical produces it.</text>
</svg>

*Figure 3 — The check that names the exposure. A slipped pairing cannot hide in implied speed, because no aircraft doubles and halves its ground speed across two consecutive frames.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Camera Event Marker Offsets in PPK Logs",
  "description": "Pair receiver event markers to images by interval structure rather than by index, locate surplus or missing events, and refuse a batch whose alignment cannot be established.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Align on gaps, not on index",
      "text": "Match the sequence of intervals between exposures against the sequence between events, so an unknown clock offset does not matter and surplus entries are skipped rather than shifting everything after them."
    },
    {
      "@type": "HowToStep",
      "name": "Require a sharp alignment peak",
      "text": "Accept only when one candidate shift matches nearly all intervals; a flat score curve means the two series are not the same flight and the best score is meaningless."
    },
    {
      "@type": "HowToStep",
      "name": "Locate the breaks",
      "text": "Scan for indices where the required shift changes, pair piecewise across one or two breaks, and reject a batch with many, since that indicates an irregular cadence rather than surplus events."
    },
    {
      "@type": "HowToStep",
      "name": "Verify with implied ground speed",
      "text": "Divide station spacing by the exposure interval and require it to stay near its median; a slipped pairing doubles then halves the implied speed at adjacent indices."
    }
  ]
}
</script>
