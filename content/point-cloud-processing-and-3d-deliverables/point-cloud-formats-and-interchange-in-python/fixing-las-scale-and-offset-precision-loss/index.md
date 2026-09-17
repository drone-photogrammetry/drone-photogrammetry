---
title: "Fixing LAS Scale and Offset Precision Loss"
description: "Coordinates that shifted by millimetres, or points scattered across the globe. Both come from two header fields, and both are unrecoverable once written — so detect them before the write."
slug: fixing-las-scale-and-offset-precision-loss
type: howto
breadcrumb: "Scale & Offset Loss"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Fixing LAS Scale and Offset Precision Loss

A survey delivered at 8 mm accuracy comes back from the client's software with every coordinate ending in a round centimetre. Or worse: the cloud opens with points spread across thousands of kilometres, a few of them near the site and the rest in the sea. Both symptoms come from the same two header fields, and neither produces an error when it is written.

The underlying cause is that LAS does not store coordinates as floating-point numbers at all. It stores three signed 32-bit integers per point, and the real coordinate is reconstructed from them through a per-axis scale and offset in the header. Get those two wrong and the file is arithmetically incapable of holding the data — a fact that is invisible until somebody measures something.

This page covers detecting both failures before writing, choosing header values from the data, and what can and cannot be recovered afterwards. It is the detailed version of the header discussion in [point cloud formats and interchange in Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/point-cloud-formats-and-interchange-in-python/).

## The arithmetic, exactly

For each axis, the stored integer is `round((real − offset) / scale)`. Reconstruction is the inverse. Two constraints follow.

The **quantisation** is the scale. A scale of 0.01 rounds every coordinate to the nearest centimetre. This is not an approximation that averages out across a cloud — it is a hard lattice, and a distance measured between two points on it can be out by a full scale unit.

The **range** is the signed 32-bit limit, about ±2.147 billion. The largest representable displacement from the offset is therefore `2.147e9 × scale`. At a scale of 0.001 that is ±2,147 km, which is ample — but only measured *from the offset*. With the offset left at zero and a projected northing of 5.6 million metres, the required integer is 5.6 billion, which overflows and wraps to a negative value. The point lands on the other side of the world.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="quant-t quant-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="quant-t">Coordinate lattice at three header scales</title>
  <desc id="quant-d">Three number lines showing where coordinates can land at different header scales. At a scale of one hundredth, the lattice points are one centimetre apart and a true coordinate of one hundred point three three four metres snaps to one hundred point three three, losing four millimetres. At one thousandth the lattice is one millimetre apart and the same coordinate snaps to one hundred point three three four. At one ten-thousandth the lattice is a tenth of a millimetre apart, finer than any drone survey resolves. A note states that the lost digits cannot be recovered from the written file.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <text x="430" y="44" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">true coordinate 100.3344 m</text>
  <text x="120" y="98" text-anchor="end" font-size="12" font-weight="650" fill="var(--text)">scale 0.01</text>
  <line x1="140" y1="92" x2="790" y2="92" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--accent-red)" stroke-width="2">
    <line x1="200" y1="82" x2="200" y2="102"/><line x1="330" y1="82" x2="330" y2="102"/>
    <line x1="460" y1="82" x2="460" y2="102"/><line x1="590" y1="82" x2="590" y2="102"/>
    <line x1="720" y1="82" x2="720" y2="102"/>
  </g>
  <circle cx="504" cy="92" r="5" fill="var(--text)"/>
  <line x1="504" y1="92" x2="460" y2="92" stroke="var(--accent-red)" stroke-width="3"/>
  <text x="482" y="126" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">snaps to 100.33 — 4.4 mm lost</text>
  <text x="120" y="208" text-anchor="end" font-size="12" font-weight="650" fill="var(--text)">scale 0.001</text>
  <line x1="140" y1="202" x2="790" y2="202" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--accent-green)" stroke-width="1.6">
    <line x1="200" y1="194" x2="200" y2="210"/><line x1="265" y1="194" x2="265" y2="210"/>
    <line x1="330" y1="194" x2="330" y2="210"/><line x1="395" y1="194" x2="395" y2="210"/>
    <line x1="460" y1="194" x2="460" y2="210"/><line x1="525" y1="194" x2="525" y2="210"/>
    <line x1="590" y1="194" x2="590" y2="210"/><line x1="655" y1="194" x2="655" y2="210"/>
    <line x1="720" y1="194" x2="720" y2="210"/>
  </g>
  <circle cx="504" cy="202" r="5" fill="var(--text)"/>
  <text x="504" y="236" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">snaps to 100.334 — 0.4 mm lost</text>
  <text x="120" y="308" text-anchor="end" font-size="12" font-weight="650" fill="var(--text)">scale 0.0001</text>
  <line x1="140" y1="302" x2="790" y2="302" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--primary)" stroke-width="1.2">
    <line x1="200" y1="296" x2="200" y2="308"/><line x1="233" y1="296" x2="233" y2="308"/>
    <line x1="266" y1="296" x2="266" y2="308"/><line x1="299" y1="296" x2="299" y2="308"/>
    <line x1="332" y1="296" x2="332" y2="308"/><line x1="365" y1="296" x2="365" y2="308"/>
    <line x1="398" y1="296" x2="398" y2="308"/><line x1="431" y1="296" x2="431" y2="308"/>
    <line x1="464" y1="296" x2="464" y2="308"/><line x1="497" y1="296" x2="497" y2="308"/>
    <line x1="530" y1="296" x2="530" y2="308"/><line x1="563" y1="296" x2="563" y2="308"/>
    <line x1="596" y1="296" x2="596" y2="308"/><line x1="629" y1="296" x2="629" y2="308"/>
    <line x1="662" y1="296" x2="662" y2="308"/><line x1="695" y1="296" x2="695" y2="308"/>
    <line x1="728" y1="296" x2="728" y2="308"/>
  </g>
  <circle cx="504" cy="302" r="5" fill="var(--text)"/>
  <text x="504" y="336" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--primary-700)">finer than any drone survey resolves</text>
  <text x="430" y="386" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The lost digits are gone. There is no post-processing that recovers them from the file.</text>
</svg>

*Figure 1 — The lattice, at the three scales in common use.*

## Minimal reproducible solution

Compute both header fields from the data, and refuse rather than degrade.

```python
import numpy as np

INT32_SAFE = 2_147_483_000          # a little under the true limit, for rounding


def safe_header_geometry(xyz: np.ndarray, *, precision: float = 0.001,
                         snap_offset: float = 1.0) -> dict:
    """Header scale and offset that hold `precision` without overflow.

    The offset is snapped to a whole metre so it is exactly representable in
    the header's double and reads cleanly to a human. The check is done per
    axis, because a corridor survey can be fine in easting and overflow in
    northing.
    """
    lo, hi = np.asarray(xyz.min(axis=0)), np.asarray(xyz.max(axis=0))
    offset = np.round((lo + hi) / 2.0 / snap_offset) * snap_offset

    reach = np.maximum(np.abs(lo - offset), np.abs(hi - offset))
    needed_scale = reach / INT32_SAFE

    if (needed_scale > precision).any():
        axis = "xyz"[int(np.argmax(needed_scale))]
        raise ValueError(
            f"axis {axis} spans {2 * reach.max():.0f} m about its centre, which needs "
            f"scale {needed_scale.max():.6f} m — coarser than the requested "
            f"{precision} m. Tile the cloud instead of coarsening it.")

    return {"scale": (precision,) * 3,
            "offset": tuple(float(v) for v in offset),
            "headroom": float(precision / needed_scale.max())}
```

The `headroom` figure — how many times more range is available than needed — is worth logging. A value of 1.2 means the survey is close to the limit and a slightly larger extent next month will fail; a value of 400 means there is room to go finer if the survey warrants it.

## Detecting the failure in a file somebody else wrote

Incoming clouds are frequently the problem. Two checks identify both faults from the header alone, without reading a point.

```python
import laspy
import numpy as np


def audit_header(path: str, *, required_precision: float = 0.005) -> dict:
    """Judge an existing file's header against the precision it should carry."""
    with laspy.open(path) as fh:
        h = fh.header
        scales = np.asarray(h.scales)
        offsets = np.asarray(h.offsets)
        mins, maxs = np.asarray(h.mins), np.asarray(h.maxs)

    problems = []
    if (scales > required_precision).any():
        problems.append(
            f"scale {scales.tolist()} is coarser than {required_precision} m — "
            "coordinates in this file are quantised and cannot be improved")

    reach = np.maximum(np.abs(mins - offsets), np.abs(maxs - offsets))
    counts = reach / scales
    if (counts > 2_147_483_647).any():
        problems.append("stored integers exceed int32 — coordinates have wrapped")
    elif (counts > 2.0e9).any():
        problems.append("within 7 % of the int32 limit — a slightly larger "
                        "survey will overflow")

    if (np.abs(offsets) < 1.0).all() and (np.abs(mins) > 1.0e5).any():
        problems.append("offset is at zero for projected coordinates — "
                        "this file is one scale change away from wrapping")

    return {"scales": scales.tolist(), "offsets": offsets.tolist(),
            "max_integer": float(counts.max()), "problems": problems}
```

The third check — offset at zero with large projected coordinates — flags files that are currently correct and fragile. They work at 0.01 scale and break the moment anybody re-writes them at 0.001, which is exactly what a precision-conscious pipeline will do.

<svg viewBox="0 0 880 400" role="img" aria-labelledby="scaleq-t scaleq-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="scaleq-t">Quantisation error against the scale factor chosen</title>
  <desc id="scaleq-d">A rising trace of worst-case coordinate quantisation error against the scale factor declared in a LAS header. At a scale of one tenth of a millimetre the error is negligible against any survey tolerance. At one millimetre it remains far below a photogrammetric survey's accuracy. At one centimetre it becomes comparable with the difference a change detection is trying to resolve. At one decimetre it exceeds the survey accuracy entirely. A note states that the cost of a finer scale is range rather than file size, since the thirty-two bit integer coordinate must still reach across the survey extent.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="400" fill="var(--surface)"/>
  <line x1="90" y1="56" x2="90" y2="296" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="296" x2="820" y2="296" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="455" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">scale factor declared in the header, coarsening to the right</text>
  <text x="146" y="262" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">worst-case quantisation error</text>
  <polyline points="130,276 290,262 450,226 610,150 770,72" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="440" y="368" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A finer scale costs range, not size: the 32-bit coordinate must still span the survey.</text>
</svg>

*Figure 3 — Scale is a range-against-precision trade, and the default is rarely right.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Scale 0.01, mm-accurate survey | Coordinates on a 1 cm lattice | Re-export from the source; the file cannot be fixed |
| Offset 0, projected CRS, fine scale | Points scattered globally | Set offset near the data centre |
| Corridor survey 40 km long | One axis overflows | Tile along the corridor |
| Geographic coordinates (degrees) | Scale of 0.001 ≈ 100 m | Never store lat/long in LAS at metre-style scales |
| Merging tiles with different offsets | Works, but scales must match | Harmonise headers before merging |
| Source in feet, scale in metres | Quantisation 3.3× coarser than intended | Assert the CRS units |
| Re-writing an already-quantised file | Looks fine, precision already gone | Audit the source header before trusting it |
| `forward: all` omitted in PDAL | Defaults silently applied | Always forward, then verify |

The geographic-coordinates row deserves emphasis. A degree is roughly 111 km, so a scale of 0.001 degrees quantises to about 100 m. Storing unprojected coordinates in LAS at a metre-oriented scale is a mistake that produces a file which is obviously wrong once plotted and entirely plausible in the header.

## Verification snippet

Verification is a round trip: write, read back, compare against the array that was written.

```python
import laspy
import numpy as np


def roundtrip_error(path: str, original_xyz: np.ndarray) -> dict:
    """Largest coordinate error introduced by the write, per axis."""
    las = laspy.read(path)
    back = np.column_stack([las.x, las.y, las.z])
    if back.shape != original_xyz.shape:
        raise ValueError(f"point count changed: {original_xyz.shape[0]} → {back.shape[0]}")

    err = np.abs(back - original_xyz)
    scales = np.asarray(las.header.scales)
    worst = err.max(axis=0)

    return {"worst_error_mm": (worst * 1000).tolist(),
            "scale_mm": (scales * 1000).tolist(),
            # A correct write errs by at most half a scale unit per axis.
            "ok": bool((worst <= scales / 2 + 1e-12).all())}
```

Comparing the observed error against half the scale unit is what makes this a real test rather than a tolerance guess. A correct encoding cannot do worse than half a lattice step; anything larger means something other than quantisation is happening — most often an overflow that has wrapped a handful of points.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="ovf-t ovf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ovf-t">Representable range against header scale, with typical coordinates marked</title>
  <desc id="ovf-d">A curve of the maximum representable displacement from the header offset against the header scale, from one ten-thousandth of a metre to one hundredth. At a scale of one ten-thousandth the reach is two hundred and fifteen kilometres; at one thousandth it is two thousand one hundred and forty-seven kilometres; at one hundredth it is twenty-one thousand. Two markers show a UTM northing of five point six million metres and a typical site extent of two kilometres, illustrating that the northing exceeds the reach at fine scales while the site extent never does. A note states that the offset is what converts the first case into the second.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="110" y1="60" x2="110" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="110" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="110" y="312" text-anchor="middle">0.0001</text>
    <text x="280" y="312" text-anchor="middle">0.0005</text>
    <text x="450" y="312" text-anchor="middle">0.001</text>
    <text x="620" y="312" text-anchor="middle">0.005</text>
    <text x="780" y="312" text-anchor="middle">0.01 m</text>
  </g>
  <text x="450" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">header scale</text>
  <text x="50" y="175" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 50 175)">reach from offset</text>
  <polyline points="110,262 280,216 450,190 620,124 780,84" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <text x="300" y="180" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--primary-700)">representable reach</text>
  <line x1="110" y1="152" x2="800" y2="152" stroke="var(--accent-red)" stroke-width="2.2" stroke-dasharray="6 4"/>
  <text x="792" y="144" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">UTM northing 5 600 km, offset 0</text>
  <line x1="110" y1="278" x2="800" y2="278" stroke="var(--accent-green)" stroke-width="2.2" stroke-dasharray="6 4"/>
  <text x="792" y="272" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-green)">site extent 2 km, offset at the centre</text>
  <text x="430" y="374" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The offset is the whole difference between the red line and the green one.</text>
</svg>

*Figure 2 — Why the offset is not an optional nicety. It is what brings the numbers into range at any useful scale.*

## Choosing a precision to standardise on

Rather than deciding per job, most operations are better served by standardising on one scale across the fleet and only deviating with a reason. Three considerations point at the same answer.

A drone survey's own accuracy is rarely better than about 10 mm in the vertical, even with dense ground control. A scale of 1 mm is therefore an order of magnitude finer than the data, which is the right relationship: the encoding should never be the limiting factor, and one order of magnitude of headroom costs nothing. Going to 0.1 mm buys nothing measurable and cuts the representable reach to 215 km, which is still ample but narrows the margin for no benefit.

A scale of 1 mm also keeps the numbers human-readable. Coordinates print as three decimal places, which matches how survey reports quote them, and a technician comparing a file against a coordinate list is not mentally converting anything.

And it is safe for every projected extent a drone survey produces. With the offset at the data centre, 1 mm supports a survey 4,000 km across — which no single flight will ever approach — so the refuse-rather-than-degrade branch effectively never fires for legitimate data. When it does fire, it is telling you something real: usually that a merge combined two sites, or that an outlier at the edge of the solar system survived the noise filter.

Write the chosen scale into the pipeline configuration rather than into each writer call, and audit incoming third-party files against it. That single convention removes an entire class of quiet delivery failure.

## When to escalate

- **The delivered file is already quantised and the source is gone.** Nothing recovers it. Say so plainly and re-derive from the reconstruction if it still exists; an interpolated "improvement" is fabrication.
- **A survey genuinely needs finer than the int32 range allows.** That is a tiling decision. A single file cannot hold a 40 km corridor at 0.1 mm precision, and pretending otherwise produces wrapped coordinates.
- **A client's software rewrites the headers on import.** Some packages normalise scale and offset on load, quietly coarsening the data. Ask what it writes before delivering at a fine scale, and supply COPC or LAZ if it preserves them better.

## Related

- [Point Cloud Formats and Interchange in Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/point-cloud-formats-and-interchange-in-python/)
- [Fixing SRS Lost When Writing LAS Files](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/fixing-srs-lost-when-writing-las-files/)
- [Converting LAS to COPC for Cloud Streaming](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/point-cloud-formats-and-interchange-in-python/converting-las-to-copc-for-cloud-streaming/)

← [Point Cloud Formats and Interchange in Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/point-cloud-formats-and-interchange-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing LAS Scale and Offset Precision Loss",
  "description": "Diagnose and prevent the two LAS header faults that quantise or wrap survey coordinates: a scale coarser than the survey accuracy, and an offset left at zero with projected coordinates.",
  "step": [
    {"@type": "HowToStep", "name": "Understand the integer encoding", "text": "LAS stores three signed 32-bit integers per point; the scale sets the quantisation lattice and the offset sets where the representable range is centred."},
    {"@type": "HowToStep", "name": "Derive both fields from the data", "text": "Place the offset at the data's centre snapped to a whole metre, and refuse to write rather than coarsening the scale when the extent will not fit."},
    {"@type": "HowToStep", "name": "Audit incoming files from the header alone", "text": "A coarse scale, integers near the int32 limit, or a zero offset with projected coordinates each identify a file that is quantised or fragile."},
    {"@type": "HowToStep", "name": "Verify by round trip", "text": "A correct encoding errs by at most half a scale unit per axis; anything larger means an overflow rather than quantisation."}
  ]
}
</script>
