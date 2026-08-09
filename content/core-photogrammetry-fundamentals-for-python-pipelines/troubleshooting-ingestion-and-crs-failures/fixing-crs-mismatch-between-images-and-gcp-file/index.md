---
title: "Fixing a CRS Mismatch Between Images and the GCP File"
description: "Camera positions in WGS84 degrees and control in a projected grid: the solver reconciles them badly rather than refusing. Detect the mismatch before submission with a distance check that cannot be fooled."
slug: fixing-crs-mismatch-between-images-and-gcp-file
type: howto
breadcrumb: "Image / GCP CRS Mismatch"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Fixing a CRS Mismatch Between Images and the GCP File

The run completes. The residual report shows control errors of several metres where centimetres were expected, or — worse — a handful of centimetres that look almost acceptable. The imagery is fine, the control survey is fine, and they are expressed in two different coordinate reference systems that the reconstruction has quietly done its best with.

This page detects that mismatch before submission, using a check that does not depend on either file's declared CRS being correct.

## Why the solver does not simply refuse

Two inputs carry position: EXIF camera coordinates, in whatever the receiver wrote, and the control file, whose first line declares its own projection. Nothing enforces agreement between them. The solver treats the camera positions as a weak prior and the control as a strong constraint, so when they disagree it does what it is designed to do — it trusts the control and warps the block to fit.

That produces three distinct outcomes depending on how the two systems differ.

**Different units entirely** — degrees against metres — puts the camera prior thousands of kilometres from the control. The reconstruction usually fails or produces something obviously absurd, which is the benign case.

**Same datum, different projection** — say UTM zone 32 against zone 33 — puts them hundreds of kilometres apart, again obvious.

**Same projection, different datum realisation** — the dangerous case — puts them a metre or two apart. The solve succeeds, the residuals are small, and the delivered product is biased by the datum difference with nothing in the report to say so.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="mm-t2 mm-d2" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mm-t2">Three magnitudes of mismatch and how each ends</title>
  <desc id="mm-d2">Three cases arranged by the size of the disagreement between camera positions and control coordinates. A unit mismatch of thousands of kilometres causes the reconstruction to fail outright and is therefore harmless. A projection mismatch of hundreds of kilometres also fails visibly. A datum-realisation mismatch of one to two metres allows the solve to succeed with small residuals and delivers a biased product, which is marked as the dangerous case because nothing in the output reports it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="40" y="60" width="240" height="220" rx="10" fill="var(--surface-2)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="160" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">units differ</text>
  <text x="160" y="124" text-anchor="middle" font-size="12" fill="var(--text)">degrees vs metres</text>
  <text x="160" y="156" text-anchor="middle" font-size="14" font-weight="700" fill="var(--accent-green)">~10 000 km apart</text>
  <text x="160" y="192" text-anchor="middle" font-size="11.5" fill="var(--text)">reconstruction fails</text>
  <text x="160" y="216" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">harmless — you find out</text>
  <rect x="310" y="60" width="240" height="220" rx="10" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="430" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">projection differs</text>
  <text x="430" y="124" text-anchor="middle" font-size="12" fill="var(--text)">UTM 32 vs UTM 33</text>
  <text x="430" y="156" text-anchor="middle" font-size="14" font-weight="700" fill="var(--accent-gold)">~400 km apart</text>
  <text x="430" y="192" text-anchor="middle" font-size="11.5" fill="var(--text)">fails or looks absurd</text>
  <text x="430" y="216" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">obvious once plotted</text>
  <rect x="580" y="60" width="240" height="220" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="700" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">datum realisation differs</text>
  <text x="700" y="124" text-anchor="middle" font-size="12" fill="var(--text)">same grid, different epoch</text>
  <text x="700" y="156" text-anchor="middle" font-size="14" font-weight="700" fill="var(--accent-red)">1–2 m apart</text>
  <text x="700" y="192" text-anchor="middle" font-size="11.5" fill="var(--text)">solve succeeds, residuals small</text>
  <text x="700" y="216" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">delivered biased, unreported</text>
  <text x="430" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">The bigger the mistake, the safer it is. Only the small one reaches a client.</text>
  <text x="430" y="352" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why the check has to be quantitative rather than a glance at whether the run succeeded.</text>
</svg>

*Figure 1 — Mismatch severity is inverted: the errors that fail loudly cost nothing, and the one that survives to delivery is the smallest.*

## Minimal reproducible solution

The check compares the two point sets *in a common frame* and looks at the distance between the control and the nearest camera positions. Control points are on the ground inside the flight footprint, so on a correct pair that distance is bounded by the flight altitude and the block extent — a few hundred metres at most.

```python
import numpy as np
from pyproj import CRS, Transformer


def control_camera_separation(gcp_xyz: np.ndarray, gcp_crs: str,
                              cam_lonlat: np.ndarray) -> np.ndarray:
    """Horizontal distance from each control point to its nearest camera.

    gcp_xyz: (N, 3) in gcp_crs. cam_lonlat: (M, 2) WGS84 degrees from EXIF.
    Both are moved into the control CRS so the comparison is like for like.
    """
    to_gcp = Transformer.from_crs(CRS.from_user_input("EPSG:4326"),
                                  CRS.from_user_input(gcp_crs), always_xy=True)
    cam_e, cam_n = to_gcp.transform(cam_lonlat[:, 0], cam_lonlat[:, 1])
    cams = np.column_stack([cam_e, cam_n])
    if not np.all(np.isfinite(cams)):
        raise ValueError("camera positions did not transform — check the CRS pair")

    d = np.linalg.norm(gcp_xyz[:, None, :2] - cams[None, :, :], axis=2)
    return d.min(axis=1)


def assert_crs_consistent(gcp_xyz, gcp_crs, cam_lonlat,
                          max_separation_m: float = 500.0) -> None:
    sep = control_camera_separation(gcp_xyz, gcp_crs, cam_lonlat)
    worst = float(sep.max())
    if worst > max_separation_m:
        raise ValueError(
            f"control point {int(np.argmax(sep))} is {worst:,.0f} m from the "
            f"nearest camera — the GCP file's declared CRS ({gcp_crs}) does not "
            "match where the imagery was flown")
```

Using the *nearest* camera rather than the block centroid is deliberate: a survey that legitimately spans several kilometres has a large centroid distance and small nearest-camera distances, so the nearest-neighbour form works on corridors as well as compact blocks.

This catches the first two severity classes decisively. The third — a metre-scale datum difference — is below any threshold that would not also reject legitimate control at the block edge, and it needs a different test.

## Edge-case matrix

| Variant | Separation check | Correct handling |
| --- | --- | --- |
| Degrees written into a metric field | ~10⁷ m | Rejected |
| Wrong UTM zone | ~10⁵ m | Rejected |
| Wrong hemisphere (missing false northing) | ~10⁷ m | Rejected |
| Easting and northing swapped | ~10⁶ m | Rejected |
| Same grid, different datum realisation | ~1 m | **Passes** — needs the epoch check |
| Control legitimately outside the block | up to a few km | Raise the threshold deliberately, per project |
| Camera EXIF absent | transform of empty input | Fall back to the flight plan's extent |
| Vertical datum differs, horizontal agrees | 0 m horizontally | Invisible here; check Z separately |

The last two rows are the reason this check is necessary and not sufficient. It is a *horizontal* test on *camera* positions, so it says nothing about heights and nothing about a datum difference small enough to sit inside the block.

For the metre-scale case, the test is on metadata rather than geometry: compare the declared datum realisation and epoch of both sources and require them to be equal or explicitly transformed.

```python
from pyproj import CRS


def assert_datum_compatible(gcp_crs: str, camera_crs: str = "EPSG:4326") -> None:
    """Same horizontal datum, or an explicit transformation must be declared."""
    a, b = CRS.from_user_input(gcp_crs), CRS.from_user_input(camera_crs)
    da, db = a.datum, b.datum
    if da is None or db is None:
        raise ValueError("a CRS has no datum — it is engineering or undefined")
    if da.name != db.name:
        raise ValueError(
            f"datum mismatch: control is on {da.name}, cameras on {db.name}. "
            "Transform one into the other explicitly, with both epochs supplied, "
            "rather than relying on the solver to absorb the difference.")
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="sep-t sep-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sep-t">Nearest-camera separation, correct and mismatched</title>
  <desc id="sep-d">Two plan views. In the first, control points sit inside a block of camera positions and each control point's nearest camera is tens of metres away, well inside the threshold. In the second, the control points have been transformed with the wrong zone and sit far outside the camera block, so every nearest-camera distance is hundreds of kilometres. A note explains that using the nearest camera rather than the block centroid keeps the test valid for long corridor surveys, where a centroid distance is legitimately large.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">consistent — control inside the block</text>
  <path d="M60,70 H370 V250 H60 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--primary)">
    <circle cx="100" cy="100" r="3"/><circle cx="160" cy="100" r="3"/><circle cx="220" cy="100" r="3"/><circle cx="280" cy="100" r="3"/><circle cx="330" cy="100" r="3"/>
    <circle cx="100" cy="160" r="3"/><circle cx="160" cy="160" r="3"/><circle cx="220" cy="160" r="3"/><circle cx="280" cy="160" r="3"/><circle cx="330" cy="160" r="3"/>
    <circle cx="100" cy="220" r="3"/><circle cx="160" cy="220" r="3"/><circle cx="220" cy="220" r="3"/><circle cx="280" cy="220" r="3"/><circle cx="330" cy="220" r="3"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="130" cy="130" r="6"/><circle cx="300" cy="130" r="6"/><circle cx="215" cy="190" r="6"/><circle cx="130" cy="210" r="6"/><circle cx="300" cy="210" r="6"/>
  </g>
  <text x="215" y="282" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">nearest camera: 20–60 m</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">mismatched — control far outside</text>
  <path d="M490,70 H800 V250 H490 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--primary)">
    <circle cx="530" cy="100" r="3"/><circle cx="590" cy="100" r="3"/><circle cx="650" cy="100" r="3"/><circle cx="710" cy="100" r="3"/><circle cx="760" cy="100" r="3"/>
    <circle cx="530" cy="160" r="3"/><circle cx="590" cy="160" r="3"/><circle cx="650" cy="160" r="3"/><circle cx="710" cy="160" r="3"/><circle cx="760" cy="160" r="3"/>
  </g>
  <g fill="var(--accent-red)">
    <circle cx="520" cy="238" r="6"/><circle cx="560" cy="244" r="6"/><circle cx="600" cy="236" r="6"/>
  </g>
  <text x="645" y="282" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">nearest camera: 412 000 m</text>
  <text x="430" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Nearest-camera distance, not centroid distance — a corridor survey has a large centroid distance legitimately.</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The threshold is a property of the flight, so derive it from the planned block extent rather than fixing it globally.</text>
</svg>

*Figure 2 — The geometric test. It is a comparison between two point sets rather than between two CRS declarations, which is why a mislabelled file cannot defeat it.*

## Verify the fix worked

After correcting the CRS, the same separation check should pass, and one further comparison confirms the correction was a transformation rather than a relabelling.

```python
def assert_transformed_not_relabelled(before: np.ndarray, after: np.ndarray,
                                      min_shift_m: float = 0.001) -> None:
    """A CRS fix that changed no coordinates changed nothing.

    Relabelling a file's declared CRS without transforming its numbers is the
    most common 'fix' and it leaves the data exactly as wrong as before.
    """
    shift = float(np.max(np.linalg.norm(after[:, :2] - before[:, :2], axis=1)))
    assert shift > min_shift_m, (
        "coordinates are unchanged — the declared CRS was edited but the "
        "numbers were not transformed")
```

That assertion exists because editing the header line of a control file is quicker than transforming it, produces a file that passes every syntactic check, and is wrong in exactly the way the original was.

## Where the check belongs

Run it at submission, not at review. The whole value of a geometric consistency test is that it costs milliseconds and runs before any compute is spent, so a mismatched pair is rejected while the operator who assembled it is still at their desk rather than after an overnight reconstruction.

Two placements are worth having. The first is inside the job validation described in [orchestrating photogrammetry jobs with Python schedulers](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/), alongside the other checks that run before a job is queued — it belongs in the same class as "the images directory exists". The second is in whatever tool assembles the control file in the first place, because the mismatch is created there and catching it at creation gives the clearest possible error message: the person who just exported the file is the person who knows which system they meant.

Recording the measured separation in the run manifest, rather than only the pass or fail, is worth the extra field. On a correct pair the number is a property of the flight — roughly the block's half-diagonal — so a survey whose separation is suddenly ten times its usual value has changed something even if it still sits under the threshold. That is the earliest possible warning of a datum realisation drifting, and it costs one number.

## When to escalate

- **The separation check passes and control residuals are still metre-scale.** The horizontal frames agree and something else does not — most often the vertical datum, which this check cannot see. Compare declared vertical references, as in [resolving vertical datum mismatch in GCP heights](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/resolving-vertical-datum-mismatch-in-gcp-heights/).
- **Both frames agree and the residuals form a pattern.** A systematic pattern in the residuals is a geometry problem rather than a coordinate one; the signatures are catalogued in [troubleshooting GCP and coordinate errors](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/).
- **The control file has no declared CRS at all.** Do not guess it from the coordinate magnitudes — several zones produce plausible numbers for the same site. Ask the surveyor; a wrong guess here is the datum-realisation case, which nothing downstream will catch.

## Related

- [Troubleshooting ingestion and CRS failures](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/)
- [Managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)
- [Fixing GCP file format errors in ODM](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/troubleshooting-gcp-and-coordinate-errors/fixing-gcp-file-format-errors-in-odm/)

← [Troubleshooting Ingestion and CRS Failures](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/)

<svg viewBox="0 0 860 360" role="img" aria-labelledby="rel-t rel-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rel-t">Relabelling against transforming</title>
  <desc id="rel-d">Two edits to the same control file. In the first, the projection header is changed and the coordinate numbers are left alone, so the file now claims a different system while describing the same wrong positions; every syntactic check passes and the data is unchanged. In the second, the coordinates are transformed into the target system and the header updated to match, so both the numbers and the declaration change together. A note gives the one-line test that distinguishes them: if no coordinate moved, nothing was fixed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <rect x="50" y="60" width="360" height="200" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="230" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">relabelled</text>
  <text x="230" y="124" text-anchor="middle" font-size="11.5" fill="var(--text)">header: EPSG:25832 → EPSG:25833</text>
  <text x="230" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">easting: 412 883.21 → 412 883.21</text>
  <text x="230" y="176" text-anchor="middle" font-size="11.5" fill="var(--text)">northing: 5 348 102.66 → unchanged</text>
  <text x="230" y="212" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">syntactically valid, semantically identical</text>
  <text x="230" y="238" text-anchor="middle" font-size="11.5" fill="var(--text)">exactly as wrong as before</text>
  <rect x="450" y="60" width="360" height="200" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="630" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">transformed</text>
  <text x="630" y="124" text-anchor="middle" font-size="11.5" fill="var(--text)">header: EPSG:25832 → EPSG:25833</text>
  <text x="630" y="152" text-anchor="middle" font-size="11.5" fill="var(--text)">easting: 412 883.21 → 189 447.02</text>
  <text x="630" y="176" text-anchor="middle" font-size="11.5" fill="var(--text)">northing: 5 348 102.66 → 5 351 986.10</text>
  <text x="630" y="212" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">numbers and declaration moved together</text>
  <text x="630" y="238" text-anchor="middle" font-size="11.5" fill="var(--text)">the same ground position, restated</text>
  <text x="430" y="304" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">If no coordinate moved, nothing was fixed.</text>
  <text x="430" y="330" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">One assertion on the maximum coordinate shift separates the two, and it belongs in the pipeline rather than in a review.</text>
</svg>

*Figure 3 — The most common non-fix. Editing a declaration is faster than transforming coordinates and produces a file that satisfies every check except the one that matters.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing a CRS Mismatch Between Images and the GCP File",
  "description": "Detect disagreement between EXIF camera positions and control coordinates geometrically, before submission, and confirm that the correction transformed the coordinates rather than relabelling them.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Compare the two point sets in one frame",
      "text": "Transform camera positions into the control file's declared CRS and measure each control point's distance to its nearest camera, which is bounded by the flight geometry on a correct pair."
    },
    {
      "@type": "HowToStep",
      "name": "Check the datum separately",
      "text": "A metre-scale realisation difference sits inside any usable distance threshold, so compare the declared datums directly and require an explicit transformation where they differ."
    },
    {
      "@type": "HowToStep",
      "name": "Confirm the fix moved coordinates",
      "text": "Assert that the maximum coordinate shift is non-zero, because editing the declared CRS without transforming the numbers passes every syntactic check and changes nothing."
    }
  ]
}
</script>
