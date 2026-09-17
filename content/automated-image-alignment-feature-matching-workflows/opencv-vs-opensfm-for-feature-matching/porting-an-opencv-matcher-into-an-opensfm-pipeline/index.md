---
title: "Porting an OpenCV Matcher into an OpenSfM Pipeline"
description: "A prototype matcher that works better on your imagery, and a reconstruction engine that expects its own formats. Feature files, match files, coordinate conventions and the tests that prove the port."
slug: porting-an-opencv-matcher-into-an-opensfm-pipeline
type: howto
breadcrumb: "Porting a Matcher"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Porting an OpenCV Matcher into an OpenSfM Pipeline

A prototype in OpenCV matches a difficult dataset — a repetitive orchard, a low-texture quarry — noticeably better than the reconstruction engine's own matcher. The obvious next step is to use it for the real job, and the obvious obstacle is that the engine expects features and matches in its own files, with its own conventions.

The port is not difficult and it has three traps that produce a reconstruction which runs, converges and is wrong: a coordinate convention that differs from OpenCV's, an index convention in the match records, and a feature ordering that the engine relies on. This page covers the conversion and the tests that catch each trap. It extends the comparison in [OpenCV vs OpenSfM for feature matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/opencv-vs-opensfm-for-feature-matching/).

## The three conventions that differ

**Coordinate normalisation.** OpenCV keypoints are in pixels with the origin at the top-left corner. OpenSfM stores features in a normalised frame centred on the image, scaled by the larger dimension, so a pixel coordinate must be converted rather than written directly. Writing pixels into a normalised field produces features that all sit far outside the image, and the engine quietly finds no matches.

**Index basis.** Match records reference features by index into each image's feature array. If the arrays are written in a different order from the one the matcher used, every match points at the wrong feature — and because the indices are all valid, nothing errors.

**Feature ordering.** Some pipelines assume features are sorted by scale or response. An arbitrary order is usually accepted and occasionally interacts with downsampling steps that keep "the first N".

<svg viewBox="0 0 860 400" role="img" aria-labelledby="conv-t conv-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="conv-t">Pixel coordinates against the normalised convention</title>
  <desc id="conv-d">Two coordinate frames over the same image. In the OpenCV pixel frame the origin is the top-left corner, x increases right and y increases down, and a point at the image centre has coordinates two thousand by fifteen hundred. In the normalised frame the origin is the image centre and both axes are divided by the larger image dimension, so the same point is at zero, zero and the image corners are at plus or minus zero point five in the long axis. A note records that writing pixel values into the normalised field puts every feature far outside the image and yields silently zero matches.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">OpenCV pixels</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">normalised</text>
  <rect x="80" y="70" width="270" height="180" rx="4" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--primary)" stroke-width="2">
    <line x1="80" y1="70" x2="180" y2="70"/><line x1="80" y1="70" x2="80" y2="150"/>
  </g>
  <text x="188" y="66" text-anchor="start" font-size="11" fill="var(--primary-700)">+x</text>
  <text x="70" y="160" text-anchor="end" font-size="11" fill="var(--primary-700)">+y</text>
  <circle cx="215" cy="160" r="6" fill="var(--accent-gold)"/>
  <text x="228" y="164" text-anchor="start" font-size="11" fill="var(--text)">(2000, 1500)</text>
  <text x="215" y="272" text-anchor="middle" font-size="11" fill="var(--muted)">origin at the top-left corner</text>
  <rect x="510" y="70" width="270" height="180" rx="4" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g stroke="var(--accent-green)" stroke-width="2">
    <line x1="645" y1="160" x2="745" y2="160"/><line x1="645" y1="160" x2="645" y2="90"/>
  </g>
  <text x="753" y="164" text-anchor="start" font-size="11" fill="var(--accent-green)">+x</text>
  <text x="645" y="82" text-anchor="middle" font-size="11" fill="var(--accent-green)">−y</text>
  <circle cx="645" cy="160" r="6" fill="var(--accent-gold)"/>
  <text x="658" y="150" text-anchor="start" font-size="11" fill="var(--text)">(0, 0)</text>
  <text x="645" y="272" text-anchor="middle" font-size="11" fill="var(--muted)">origin at the centre, scaled by the long axis</text>
  <text x="430" y="330" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Pixels written into the normalised field land hundreds of image-widths away.</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The engine finds no matches and reports no error, which is the worst combination.</text>
</svg>

*Figure 1 — The conversion, and what skipping it looks like.*

## Minimal reproducible solution

```python
import numpy as np


def to_normalised(keypoints_xy: np.ndarray, width: int, height: int) -> np.ndarray:
    """Convert OpenCV pixel coordinates to the centred, scaled convention.

    The scale factor is the larger image dimension for both axes, which
    preserves the aspect ratio — dividing each axis by its own dimension
    would distort the features and produce a subtly wrong reconstruction
    rather than an obviously broken one.
    """
    size = float(max(width, height))
    centred = keypoints_xy.astype(np.float64) - np.array([width / 2.0, height / 2.0])
    return centred / size


def to_pixels(normalised_xy: np.ndarray, width: int, height: int) -> np.ndarray:
    """The inverse, for verification."""
    size = float(max(width, height))
    return normalised_xy * size + np.array([width / 2.0, height / 2.0])
```

Using the larger dimension for both axes rather than each axis's own is the subtle half of this. Both conventions are self-consistent; only one matches what the engine expects, and the wrong one produces a reconstruction that converges to a slightly stretched solution — which will pass every internal check and fail against ground control.

## Writing the feature and match files

```python
import gzip
import pickle
from pathlib import Path

import numpy as np


def write_features(path: str, keypoints, descriptors, colors,
                   width: int, height: int) -> dict:
    """Write features in the engine's expected structure.

    Order is fixed here and must not change afterwards, because the match
    records reference these rows by index. Any later sort invalidates every
    match file that was written against this one.
    """
    xy = np.array([kp.pt for kp in keypoints], dtype=np.float64)
    scale = np.array([kp.size / max(width, height) for kp in keypoints], dtype=np.float64)
    angle = np.array([np.radians(kp.angle) for kp in keypoints], dtype=np.float64)

    points = np.column_stack([to_normalised(xy, width, height), scale, angle])
    payload = {"points": points.astype(np.float32),
               "descriptors": np.asarray(descriptors, dtype=np.float32),
               "colors": np.asarray(colors, dtype=np.uint8)}

    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wb") as fh:
        pickle.dump(payload, fh)
    return {"features": len(points), "path": path}


def write_matches(path: str, matches_by_image: dict[str, np.ndarray]) -> dict:
    """Write match index pairs for one image against its candidates."""
    payload = {name: np.asarray(pairs, dtype=np.int32)
               for name, pairs in matches_by_image.items()}
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wb") as fh:
        pickle.dump(payload, fh)
    return {"images_matched": len(payload),
            "total_matches": int(sum(len(v) for v in payload.values()))}
```

## Verifying the port before trusting it

Three tests catch all three traps, and they run in seconds on a handful of images.

```python
import numpy as np


def verify_coordinates(normalised: np.ndarray) -> dict:
    """Normalised features must lie within about half a unit of the origin."""
    radius = np.linalg.norm(normalised[:, :2], axis=1)
    outside = float((radius > 0.75).mean())
    return {"max_radius": float(radius.max()), "fraction_outside": outside,
            "ok": outside < 0.001,
            "note": ("coordinates look normalised" if outside < 0.001 else
                     "features lie far outside the image — pixels were written "
                     "into a normalised field")}


def verify_match_indices(matches: np.ndarray, n_features_a: int,
                         n_features_b: int) -> dict:
    """Match indices must reference existing features in both images."""
    if len(matches) == 0:
        return {"ok": True, "note": "no matches to check"}
    bad_a = int((matches[:, 0] >= n_features_a).sum())
    bad_b = int((matches[:, 1] >= n_features_b).sum())
    duplicates = len(matches) - len({tuple(m) for m in matches.tolist()})
    return {"out_of_range_a": bad_a, "out_of_range_b": bad_b,
            "duplicates": duplicates,
            "ok": bad_a == 0 and bad_b == 0 and duplicates == 0}


def verify_round_trip(keypoints_xy: np.ndarray, width: int, height: int,
                      *, tol_px: float = 1e-6) -> dict:
    """Normalising and un-normalising must return the original pixels."""
    back = to_pixels(to_normalised(keypoints_xy, width, height), width, height)
    error = float(np.abs(back - keypoints_xy).max())
    return {"max_error_px": error, "ok": error < tol_px}
```

The index check is the one that catches the most damaging trap. Out-of-range indices produce an error the engine reports; in-range but *wrong* indices do not, and the round-trip test on coordinates plus a visual check of a few matched pairs is what exposes them.

<svg viewBox="0 0 880 458" role="img" aria-labelledby="portmap-t portmap-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="portmap-t">What has to be reconciled when an OpenCV matcher meets a pipeline</title>
  <desc id="portmap-d">Four rows. Coordinate conventions differ: an image-pixel origin and a normalised camera coordinate are both common, and a mismatch produces matches that look correct and reconstruct into nonsense. Feature identity must be stable, because the pipeline refers to features by index across stages and a matcher that re-detects per pair breaks those references. The match file format must carry what the pipeline expects, including any confidence or inlier flag it uses downstream. And the camera model must agree, since a matcher assuming a pinhole camera and a pipeline applying distortion will disagree about where a point is by exactly the distortion.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="458" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">coordinate conventions</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">pixel origin versus normalised camera — plausible matches, nonsense model</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">stable feature identity</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">the pipeline refers to features by index across stages</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">match file format</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">including any confidence or inlier flag used downstream</text>
  <rect x="60" y="314" width="760" height="74" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="94" y="342" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">the camera model</text>
  <text x="94" y="366" text-anchor="start" font-size="11.5" fill="var(--text)">a pinhole matcher and a distorting pipeline disagree by the distortion</text>
  <text x="440" y="426" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Three of the four fail silently. Only the last produces an error anybody notices.</text>
</svg>

*Figure 3 — Four contracts, mostly implicit.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Pixels in a normalised field | Zero matches, no error | Convert; check the radius |
| Per-axis normalisation | Slightly stretched reconstruction | Scale both axes by the larger dimension |
| Features re-sorted after writing | Matches point at wrong features | Fix the order before writing anything |
| Descriptor dtype mismatch | Engine errors or silently misreads | Write float32 for float descriptors |
| Binary descriptors | May not be supported | Check before porting an ORB prototype |
| Angle in degrees | Orientation ignored or wrong | Convert to radians |
| Scale in pixels | Feature scales misinterpreted | Normalise by the same factor |
| Colors absent | Point cloud renders grey | Sample the image at each keypoint |

The angle and scale rows are easy to miss because nothing fails: the reconstruction runs with orientation information that is wrong by a factor of 57, and the effect is a modest loss of matching quality that looks like the imagery being difficult.

## Deciding whether the port is worth it

Before porting, it is worth confirming that the prototype's advantage survives contact with the full pipeline. A matcher that finds more raw matches does not necessarily produce a better reconstruction — the engine's own matcher may be discarding matches its geometric verification would reject anyway.

```python
def compare_reconstructions(a: dict, b: dict) -> dict:
    """Compare two pipelines on what matters, not on match counts.

    More matches is not the goal. More images reconstructed, more tie points
    surviving the adjustment and better checkpoint accuracy are.
    """
    return {
        "images_reconstructed": (a["images"], b["images"]),
        "tie_points": (a["tie_points"], b["tie_points"]),
        "mean_track_length": (a["mean_track_length"], b["mean_track_length"]),
        "checkpoint_rmse_m": (a["checkpoint_rmse_m"], b["checkpoint_rmse_m"]),
        "better": ("custom" if (b["images"] >= a["images"]
                                and b["checkpoint_rmse_m"] <= a["checkpoint_rmse_m"])
                   else "stock"),
        "note": "raw match count is not in this comparison, deliberately",
    }
```

Mean track length is the quiet indicator worth watching. A matcher producing many pairwise matches that do not chain into long tracks is finding correspondences that the adjustment cannot use, and the reconstruction will be no stronger for them.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="port-t port-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="port-t">Match count against reconstruction quality for two matchers</title>
  <desc id="port-d">Four measures compared between a stock matcher and a ported custom one on a repetitive orchard dataset. The custom matcher finds two point one times as many raw matches. It reconstructs ninety-eight percent of images against eighty-one percent. Its mean track length is four point six against three point one. Its checkpoint accuracy is three point one centimetres against five point eight. A note states that the raw match count is the least informative of the four and is the one usually quoted.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="60" y="62" font-size="12" font-weight="650" fill="var(--text)">raw matches — the least informative measure</text>
  <rect x="60" y="72" width="300" height="24" rx="4" fill="var(--border-strong)" opacity="0.5"/>
  <rect x="60" y="100" width="630" height="24" rx="4" fill="var(--primary)" opacity="0.5"/>
  <text x="706" y="118" text-anchor="start" font-size="11" fill="var(--text)">2.1× more</text>
  <text x="60" y="164" font-size="12" font-weight="650" fill="var(--text)">images reconstructed</text>
  <rect x="60" y="174" width="486" height="24" rx="4" fill="var(--border-strong)" opacity="0.5"/>
  <text x="562" y="192" text-anchor="start" font-size="11" fill="var(--text)">81 %</text>
  <rect x="60" y="202" width="588" height="24" rx="4" fill="var(--accent-green)" opacity="0.55"/>
  <text x="664" y="220" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-green)">98 %</text>
  <text x="60" y="266" font-size="12" font-weight="650" fill="var(--text)">checkpoint accuracy — lower is better</text>
  <rect x="60" y="276" width="348" height="24" rx="4" fill="var(--accent-red)" opacity="0.5"/>
  <text x="424" y="294" text-anchor="start" font-size="11" fill="var(--text)">5.8 cm</text>
  <rect x="60" y="304" width="186" height="24" rx="4" fill="var(--accent-green)" opacity="0.55"/>
  <text x="262" y="322" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-green)">3.1 cm</text>
  <text x="430" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The port is justified here — but by the bottom two rows, not the top one.</text>
</svg>

*Figure 2 — The comparison that decides whether a port is worth maintaining.*

## When to escalate

- **The port produces zero matches.** Check the coordinate convention first; it accounts for most instances and produces exactly this symptom.
- **The reconstruction is stretched.** Per-axis normalisation. Scale both axes by the larger dimension.
- **The custom matcher wins on matches and loses on checkpoints.** It is finding correspondences the adjustment cannot use. Compare mean track length before investigating further.

## Related

- [OpenCV vs OpenSfM for Feature Matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/opencv-vs-opensfm-for-feature-matching/)
- [Matching Strategies for Large and Linear Surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/)
- [Fixing SIFT vs ORB Performance in UAV Photos](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/fixing-sift-vs-orb-performance-in-uav-photos/)

← [OpenCV vs OpenSfM for Feature Matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/opencv-vs-opensfm-for-feature-matching/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Porting an OpenCV Matcher into an OpenSfM Pipeline",
  "description": "Feed a custom OpenCV matcher's output into a reconstruction engine: convert pixel coordinates to the normalised convention, keep the feature order fixed so match indices remain valid, write the expected file structures, and verify the port on coordinates, indices and reconstruction quality.",
  "step": [
    {"@type": "HowToStep", "name": "Convert the coordinate convention", "text": "Features are stored centred on the image and scaled by the larger dimension; writing pixels into that field puts every feature far outside the image and yields zero matches with no error."},
    {"@type": "HowToStep", "name": "Scale both axes by the same factor", "text": "Per-axis normalisation is self-consistent and produces a subtly stretched reconstruction that passes every internal check and fails against ground control."},
    {"@type": "HowToStep", "name": "Fix the feature order before writing", "text": "Match records reference features by row index, so any later sort points every match at the wrong feature while remaining in range and erroring nowhere."},
    {"@type": "HowToStep", "name": "Verify coordinates, indices and a round trip", "text": "Three checks that run in seconds catch all three conversion traps, including the one that produces no error message."},
    {"@type": "HowToStep", "name": "Judge the port on reconstruction, not match count", "text": "More pairwise matches that do not chain into long tracks give the adjustment nothing; compare images reconstructed, track length and checkpoint accuracy instead."}
  ]
}
</script>
