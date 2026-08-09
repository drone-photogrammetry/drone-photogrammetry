---
title: "Troubleshooting GCP and Coordinate Errors"
description: "A diagnostic methodology for GCP and coordinate failures in UAV surveys: axis swaps, wrong UTM zone, vertical datum mismatch, GCP mis-tagging, high residuals, gcp_list.txt format errors, poor control distribution."
slug: troubleshooting-gcp-and-coordinate-errors
type: guide
breadcrumb: "Troubleshooting GCP and Coordinate Errors"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Troubleshooting GCP and Coordinate Errors

Ground control point failures rarely announce themselves as errors. More often the pipeline runs to completion, the orthomosaic looks plausible, and only a check against surveyed truth reveals that the whole model is offset by a UTM zone, tilted by a vertical datum confusion, or warped because one mis-tagged marker dragged the least-squares solution toward it. This page is the aggregator for that failure class: it gives a repeatable diagnostic methodology that turns a vague "the georeferencing is wrong" into a specific, code-checkable root cause — axis-order swap, wrong UTM zone or flipped hemisphere, ellipsoidal-versus-orthometric height mismatch, GCP mis-tagging or bad image observations, high residuals from an over-weighted marker, a malformed `gcp_list.txt`, or too few and poorly distributed control points. It belongs to the [ground control point optimization and coordinate sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) stage, and it deliberately routes each confirmed cause to the deep-dive that fixes it rather than duplicating those fixes here.

**Audience and prerequisites.** This guide targets Python 3.10+ on a 64-bit OS with at least 8 GB RAM. You should be comfortable reading a residual report, know your project's target CRS and vertical datum, and understand the difference between a horizontal error (metres of offset in easting/northing) and a vertical one (metres of offset in height). The methodology is ordered deliberately: cheap, deterministic checks first (axis order, zone) before expensive ones (re-tagging markers), because the earlier a failure is located the less compute it wastes. The detection side of this work is covered in [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/), and the transform side in [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).

## Prerequisites

The diagnostic snippets below read residual reports, re-validate CRS declarations, and compare coordinate bands. They need only the core geospatial stack; no reconstruction engine is invoked during diagnosis.

| Library | Minimum version | Install command | Role in diagnosis |
| --- | --- | --- | --- |
| Python | 3.10 | (system / pyenv) | Typed checks, `match` on symptom codes |
| numpy | ≥ 1.24 | `pip install "numpy>=1.24"` | Residual statistics, outlier detection |
| pyproj | ≥ 3.6 | `pip install "pyproj>=3.6"` | Re-validate CRS, confirm axis order and zone |
| pandas | ≥ 2.0 | `pip install "pandas>=2.0"` | Parse residual/GCP tables into frames |

Keep one pinned PROJ across the environment; a diagnosis that assumes the field laptop and the processing server resolve datum shifts identically is only valid if their PROJ grids match.

## Conceptual architecture: the diagnostic decision tree

Effective GCP debugging is a sequence of elimination gates, ordered cheapest-first. Each gate asks one yes/no question about the coordinate data; a "no" routes you to a specific, named cause and its fix guide, while a "yes" advances to the next, more expensive question. Only when every gate passes should you conclude the residuals are irreducible and the control network itself needs densifying. The tree below is the exact order the numbered steps implement.

<svg viewBox="0 0 820 620" role="img" aria-labelledby="tg-tree-title tg-tree-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:780px;margin:0 auto;font-family:inherit">
  <title id="tg-tree-title">Ordered diagnostic decision tree for GCP and coordinate errors</title>
  <desc id="tg-tree-desc">A top-to-bottom spine of four diagnostic checks, each of which branches right to a named cause when it fails and continues down when it passes. Check one asks whether axis order and CRS are sane; failing it means swap lon and lat or fix always_xy. Check two asks whether the UTM zone and hemisphere are correct; failing it means reproject to the right zone. Check three asks whether the vertical datum is consistent; failing it means use a geoid or compound CRS. Check four asks whether GCP tagging and distribution are acceptable; failing it means re-tag markers or add control. When every check passes, the flow reaches a green terminal box: residuals are within tolerance.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="620" fill="var(--surface)"/>
  <defs>
    <marker id="tg-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="tg-head-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
    <marker id="tg-head-d" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <!-- spine checks -->
  <rect x="60" y="30" width="320" height="64" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="220" y="58" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">1 · Axis order + CRS sane?</text>
  <text x="220" y="78" text-anchor="middle" font-size="11" fill="currentColor">always_xy · EPSG resolves</text>
  <rect x="60" y="150" width="320" height="64" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="220" y="178" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">2 · UTM zone + hemisphere?</text>
  <text x="220" y="198" text-anchor="middle" font-size="11" fill="currentColor">easting band · N/S sign</text>
  <rect x="60" y="270" width="320" height="64" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="220" y="298" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">3 · Vertical datum consistent?</text>
  <text x="220" y="318" text-anchor="middle" font-size="11" fill="currentColor">ellipsoidal vs orthometric</text>
  <rect x="60" y="390" width="320" height="64" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="220" y="418" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">4 · Tagging + distribution OK?</text>
  <text x="220" y="438" text-anchor="middle" font-size="11" fill="currentColor">observations · spread</text>
  <!-- terminal -->
  <rect x="60" y="510" width="320" height="64" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="220" y="538" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">Residuals within tolerance</text>
  <text x="220" y="558" text-anchor="middle" font-size="11" fill="currentColor">accept · export</text>
  <!-- cause boxes -->
  <rect x="520" y="30" width="240" height="64" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="640" y="58" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">Swap (lon,lat)</text>
  <text x="640" y="78" text-anchor="middle" font-size="11" fill="currentColor">fix always_xy / axis map</text>
  <rect x="520" y="150" width="240" height="64" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="640" y="178" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">Reproject to right zone</text>
  <text x="640" y="198" text-anchor="middle" font-size="11" fill="currentColor">correct EPSG / hemisphere</text>
  <rect x="520" y="270" width="240" height="64" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="640" y="298" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">Use geoid / compound CRS</text>
  <text x="640" y="318" text-anchor="middle" font-size="11" fill="currentColor">align height datum</text>
  <rect x="520" y="390" width="240" height="64" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="640" y="418" text-anchor="middle" font-size="12.5" font-weight="650" fill="currentColor">Re-tag / add control</text>
  <text x="640" y="438" text-anchor="middle" font-size="11" fill="currentColor">drop outlier · densify</text>
  <!-- pass arrows down spine -->
  <line x1="220" y1="94" x2="220" y2="148" stroke="var(--accent-green)" stroke-width="1.8" marker-end="url(#tg-head-g)"/>
  <line x1="220" y1="214" x2="220" y2="268" stroke="var(--accent-green)" stroke-width="1.8" marker-end="url(#tg-head-g)"/>
  <line x1="220" y1="334" x2="220" y2="388" stroke="var(--accent-green)" stroke-width="1.8" marker-end="url(#tg-head-g)"/>
  <line x1="220" y1="454" x2="220" y2="508" stroke="var(--accent-green)" stroke-width="1.8" marker-end="url(#tg-head-g)"/>
  <text x="238" y="126" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-green)">pass</text>
  <text x="238" y="246" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-green)">pass</text>
  <text x="238" y="366" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-green)">pass</text>
  <text x="238" y="486" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-green)">pass</text>
  <!-- fail branches right -->
  <line x1="380" y1="62" x2="518" y2="62" stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4" marker-end="url(#tg-head-d)"/>
  <line x1="380" y1="182" x2="518" y2="182" stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4" marker-end="url(#tg-head-d)"/>
  <line x1="380" y1="302" x2="518" y2="302" stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4" marker-end="url(#tg-head-d)"/>
  <line x1="380" y1="422" x2="518" y2="422" stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4" marker-end="url(#tg-head-d)"/>
  <text x="449" y="52" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">fail</text>
  <text x="449" y="172" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">fail</text>
  <text x="449" y="292" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">fail</text>
  <text x="449" y="412" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">fail</text>
</svg>

The numbered steps below walk the spine top to bottom. Run them in order; skipping ahead to re-tagging markers before you have ruled out an axis swap is the classic way to waste an afternoon "fixing" data that was never wrong.

## Step 1: Reproduce the failure and build a symptom signature

Before touching any fix, quantify what "wrong" means. Read the residual report or compare a handful of transformed control coordinates against their surveyed truth, and record the *shape* of the error: is it a constant offset (whole model shifted), a systematic tilt (grows across the site), a single spike (one marker), or a vertical-only discrepancy? These four shapes map almost one-to-one onto the four gates. The helper below turns a control-versus-computed table into a signature.

```python
import numpy as np

def error_signature(surveyed: np.ndarray, computed: np.ndarray) -> dict:
    """Classify the shape of a control-vs-computed coordinate error.

    surveyed / computed: (N, 3) arrays of easting, northing, height (metres).
    """
    d = computed - surveyed                       # per-point residual vectors
    horiz = np.hypot(d[:, 0], d[:, 1])            # horizontal error magnitude
    vert = np.abs(d[:, 2])                        # vertical error magnitude
    mean_h = float(horiz.mean())
    return {
        "mean_horizontal_m": round(mean_h, 3),
        "mean_vertical_m": round(float(vert.mean()), 3),
        "max_single_horiz_m": round(float(horiz.max()), 3),
        # a near-constant offset points at zone/axis; a lone spike at tagging.
        "looks_like_constant_offset": bool(horiz.std() < 0.2 * mean_h + 1e-9),
        "vertical_dominates": bool(vert.mean() > 3 * horiz.mean() + 1e-9),
    }
```

A `looks_like_constant_offset` of `True` with a large magnitude sends you straight to Steps 2 and 3; `vertical_dominates` jumps you to Step 4's height gate; a single dominant `max_single_horiz_m` points at a mis-tagged marker in Step 5. The residual report from OpenDroneMap is the richest source for this signature — reading it marker by marker is covered in [interpreting GCP residual reports in ODM](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/interpreting-gcp-residual-reports-in-odm/).

## Step 2: Rule out axis-order and CRS misdeclaration first

The cheapest and most common failure is an axis swap: coordinates passed as `(lat, lon)` into a transformer expecting `(lon, lat)`, or a CRS object honouring an authority's latitude-first order. The signature is a large, structured offset where easting and northing look transposed. Re-validate the declared CRS and confirm the transform direction before anything else.

```python
import pyproj

def check_axis_and_crs(sample_lon: float, sample_lat: float, target_epsg: str) -> None:
    tgt = pyproj.CRS.from_user_input(target_epsg)
    assert tgt.is_projected, f"{target_epsg} is not projected — cannot hold metres"

    # always_xy=True forces (lon, lat) in; without it EPSG:4326 is lat-first.
    tf = pyproj.Transformer.from_crs("EPSG:4326", target_epsg, always_xy=True)
    e, n = tf.transform(sample_lon, sample_lat)

    # A swapped call would put a longitude-scaled value where northing belongs.
    assert 100_000 <= e <= 900_000, f"easting {e:.1f} outside UTM band — check axis order"
    print(f"axis/CRS OK: E={e:.1f} N={n:.1f} via {tgt.name}")
```

If this gate fails, the fix is not in this page — it is the `always_xy` / axis-mapping discipline detailed in [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/). Rebuild every transformer with the correct axis contract and re-derive the control coordinates before proceeding.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="sig-t sig-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="sig-t">Offset signatures and the fault each one indicates</title>
  <desc id="sig-d">Four plan views of the same survey block, each showing a different pattern of displacement between measured and reconstructed control. A uniform shift of every point in the same direction indicates a datum or geoid fault. A rotation about the block centre indicates a convergence or grid-north confusion. A radial expansion indicates a scale error, usually from a wrong altitude or focal length. A single displaced point among an otherwise clean set indicates a tagging or survey blunder at that point alone. Each signature is paired with its first diagnostic step.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="sg-a" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <g stroke="var(--accent-gold)" stroke-width="1.8" marker-end="url(#sg-a)">
    <line x1="70" y1="80" x2="96" y2="92"/><line x1="130" y1="80" x2="156" y2="92"/><line x1="190" y1="80" x2="216" y2="92"/>
    <line x1="70" y1="140" x2="96" y2="152"/><line x1="130" y1="140" x2="156" y2="152"/><line x1="190" y1="140" x2="216" y2="152"/>
  </g>
  <text x="140" y="196" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">uniform shift</text>
  <text x="140" y="218" text-anchor="middle" font-size="11.5" fill="var(--text)">datum or geoid</text>
  <text x="140" y="240" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">check the declared vertical datum first</text>
  <g stroke="var(--accent-gold)" stroke-width="1.8" marker-end="url(#sg-a)">
    <line x1="330" y1="80" x2="356" y2="92"/><line x1="450" y1="80" x2="470" y2="100"/>
    <line x1="330" y1="152" x2="352" y2="134"/><line x1="450" y1="152" x2="430" y2="136"/>
  </g>
  <circle cx="390" cy="116" r="3" fill="var(--text-soft)"/>
  <text x="390" y="196" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">rotation</text>
  <text x="390" y="218" text-anchor="middle" font-size="11.5" fill="var(--text)">grid convergence or true-north mix-up</text>
  <text x="390" y="240" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">check which north the heading used</text>
  <g stroke="var(--accent-gold)" stroke-width="1.8" marker-end="url(#sg-a)">
    <line x1="590" y1="94" x2="570" y2="76"/><line x1="710" y1="94" x2="734" y2="76"/>
    <line x1="590" y1="140" x2="568" y2="158"/><line x1="710" y1="140" x2="736" y2="158"/>
  </g>
  <circle cx="650" cy="116" r="3" fill="var(--text-soft)"/>
  <text x="650" y="196" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">radial expansion</text>
  <text x="650" y="218" text-anchor="middle" font-size="11.5" fill="var(--text)">scale error</text>
  <text x="650" y="240" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">check flight altitude and focal length</text>
  <g fill="var(--accent-green)">
    <circle cx="330" cy="300" r="4"/><circle cx="390" cy="300" r="4"/><circle cx="450" cy="300" r="4"/>
    <circle cx="330" cy="330" r="4"/><circle cx="450" cy="330" r="4"/>
  </g>
  <line x1="390" y1="330" x2="424" y2="348" stroke="var(--accent-red)" stroke-width="2" marker-end="url(#sg-a)"/>
  <text x="640" y="306" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">one point displaced</text>
  <text x="640" y="328" text-anchor="middle" font-size="11.5" fill="var(--text)">tagging or survey blunder at that point</text>
  <text x="640" y="350" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">re-check its observations before anything else</text>
</svg>

*Figure 2 — Four signatures, four unrelated causes, and one glance to tell them apart. Plotting the displacement vectors is the first thing to do and is skipped surprisingly often.*

## Step 3: Confirm the UTM zone and hemisphere

A model that is internally consistent but globally displaced by hundreds of kilometres is almost always a wrong UTM zone or a flipped hemisphere — a southern-hemisphere site processed as northern, so northings are off by 10,000,000 m (the false-northing offset). The check derives the *correct* zone from a representative longitude/latitude and compares it to the declared EPSG.

```python
import math

def expected_utm_epsg(lon: float, lat: float) -> str:
    """Return the EPSG code for the UTM zone that actually contains this point."""
    zone = int(math.floor((lon + 180) / 6) % 60) + 1
    # 326xx = northern hemisphere, 327xx = southern.
    base = 32600 if lat >= 0 else 32700
    return f"EPSG:{base + zone}"

def check_zone(lon: float, lat: float, declared_epsg: str) -> None:
    want = expected_utm_epsg(lon, lat)
    assert declared_epsg.upper() == want, (
        f"declared {declared_epsg} but point belongs in {want} "
        f"(wrong zone or hemisphere flip)")
    print(f"zone OK: {want}")
```

A hemisphere flip is the sub-case that catches people out: the horizontal position can look right in easting but be exactly 10,000 km wrong in northing. If the declared code and the derived code disagree, reproject with the correct one — the transform mechanics are again in the [coordinate transformation](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/) guide.

## Step 4: Separate vertical-datum errors from horizontal ones

When `vertical_dominates` is true, heights are off by a roughly constant tens-of-metres bias while horizontal position is fine. This is the ellipsoidal-versus-orthometric mismatch: GNSS reports ellipsoidal height, the survey control is orthometric (geoid-referenced), and no geoid model bridged them. The bias equals the local geoid undulation. The check flags a suspiciously constant vertical offset.

```python
import numpy as np

def check_vertical_datum(surveyed_z: np.ndarray, computed_z: np.ndarray) -> None:
    dz = computed_z - surveyed_z
    bias, spread = float(dz.mean()), float(dz.std())
    # A near-constant multi-metre bias with tight spread == geoid undulation,
    # not random noise. Typical undulations run tens of metres.
    if abs(bias) > 2.0 and spread < 1.0:
        raise AssertionError(
            f"constant vertical bias {bias:.2f} m — ellipsoidal/orthometric "
            f"mismatch; apply a geoid model via a compound CRS")
    print(f"vertical datum OK: bias {bias:.2f} m, spread {spread:.2f} m")
```

The remedy is a compound or 3D target CRS that pairs the horizontal grid with a geoid-based height, so PROJ applies the correct undulation. Confirm the geoid grid is installed before trusting the fix, exactly as the vertical-datum troubleshooting in the [PyProj transformation guide](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/) describes.

## Step 5: Inspect GCP tagging, observations, distribution, and file format

If the first four gates pass and residuals are still high, the problem is in the control network itself: a mis-clicked image observation, a marker with too few images, a malformed `gcp_list.txt`, or control clustered in one corner leaving the rest of the block unconstrained. Parse the GCP file and check both its format and its geometry before re-running.

```python
from pathlib import Path

def audit_gcp_list(path: Path, min_obs: int = 3) -> list[str]:
    """Validate ODM-style gcp_list.txt structure and per-marker observation count."""
    problems: list[str] = []
    lines = [ln.strip() for ln in Path(path).read_text().splitlines() if ln.strip()]
    if not lines:
        return ["empty gcp_list.txt"]
    if not (lines[0].upper().startswith("EPSG:") or "+proj" in lines[0].lower()):
        problems.append("first line must be a CRS (EPSG:xxxxx or a PROJ string)")

    obs: dict[str, int] = {}                       # image-observations per marker
    for ln in lines[1:]:
        cols = ln.split()
        # geo_x geo_y geo_z im_x im_y image_name [gcp_name]
        if len(cols) < 6:
            problems.append(f"row has {len(cols)} cols, need >= 6: {ln[:40]}")
            continue
        name = cols[6] if len(cols) > 6 else f"{cols[0]}_{cols[1]}"
        obs[name] = obs.get(name, 0) + 1

    for name, count in obs.items():
        if count < min_obs:
            problems.append(f"marker {name} has {count} observations (< {min_obs})")
    return problems
```

Under-observed or clustered control is a distribution problem: how those residuals then get spread across the model is the subject of [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/), and the acceptance thresholds that decide whether the remaining residuals are tolerable at all come from [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/).

<svg viewBox="0 0 860 360" role="img" aria-labelledby="ord3-t ord3-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ord3-t">Diagnostic order: cheapest and most-likely first</title>
  <desc id="ord3-d">Five diagnostic steps arranged by cost and by how often each is the actual cause. Checking axis order and the declared CRS is nearly free and is the most common cause. Confirming the UTM zone and hemisphere is likewise nearly free. Verifying the vertical datum and geoid grid costs a little more and is the next most common. Inspecting control observations and distribution costs more still. Re-running the reconstruction is by far the most expensive and is almost never the fix. An arrow shows that following the order strictly resolves most cases before any compute is spent.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <defs>
    <marker id="o3-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--text-soft)"/></marker>
  </defs>
  <g>
    <rect x="40" y="60" width="150" height="140" rx="9" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
    <text x="115" y="88" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">1 · axis order</text>
    <text x="115" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">and declared CRS</text>
    <text x="115" y="146" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">seconds</text>
    <text x="115" y="172" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">most common cause</text>
    <rect x="204" y="60" width="150" height="140" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="279" y="88" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">2 · UTM zone</text>
    <text x="279" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">and hemisphere</text>
    <text x="279" y="146" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">seconds</text>
    <text x="279" y="172" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">zone edges especially</text>
    <rect x="368" y="60" width="150" height="140" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="443" y="88" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">3 · vertical datum</text>
    <text x="443" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">and geoid grid</text>
    <text x="443" y="146" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">a minute</text>
    <text x="443" y="172" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">uniform Z offsets</text>
    <rect x="532" y="60" width="150" height="140" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="607" y="88" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">4 · observations</text>
    <text x="607" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">and distribution</text>
    <text x="607" y="146" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">minutes</text>
    <text x="607" y="172" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">per-point residuals</text>
    <rect x="696" y="60" width="150" height="140" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
    <text x="771" y="88" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">5 · re-run</text>
    <text x="771" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">the reconstruction</text>
    <text x="771" y="146" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">hours</text>
    <text x="771" y="172" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">rarely the fix</text>
  </g>
  <line x1="40" y1="238" x2="840" y2="238" stroke="var(--text-soft)" stroke-width="2" marker-end="url(#o3-a)"/>
  <text x="430" y="268" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">increasing cost, decreasing likelihood →</text>
  <text x="430" y="308" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Most coordinate complaints are resolved in the first two columns, before any compute is spent.</text>
  <text x="430" y="334" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Starting at column five is common, expensive, and usually ends by discovering a column-one fault anyway.</text>
</svg>

*Figure 3 — The order is not arbitrary: cost rises left to right while likelihood falls, so working strictly left to right is both the fastest route and the cheapest one.*

## Symptom-signature reference

Read the observed symptom in the left column, match it to the signature, and jump to the step that isolates it.

| Observed symptom | Likely signature | Root cause | Diagnostic step |
| --- | --- | --- | --- |
| Easting/northing look transposed | structured constant offset | axis-order swap | Step 2 |
| Model displaced hundreds of km | large constant offset | wrong UTM zone | Step 3 |
| Northing off by ~10,000 km | constant vertical-of-northing jump | hemisphere flip | Step 3 |
| Heights off by tens of metres, XY fine | constant vertical bias, tight spread | ellipsoidal vs orthometric | Step 4 |
| One marker's residual dominates | single horizontal spike | mis-tagged image observation | Step 5 |
| `gcp_list.txt` rejected by ODM | parse error on first/row lines | file format / missing CRS line | Step 5 |
| Corners warp, centre fine | error grows with distance | too few / clustered control | Step 5 |

## Verification and output inspection

After applying a fix, re-run the signature helper on the corrected control set and assert the errors dropped below the project tolerance. The verification is the same regardless of which gate you fixed — a clean signature is the only proof the fix worked.

```python
import numpy as np

def verify_fixed(surveyed: np.ndarray, computed: np.ndarray,
                 h_tol: float = 0.05, v_tol: float = 0.10) -> None:
    d = computed - surveyed
    horiz = np.hypot(d[:, 0], d[:, 1])
    vert = np.abs(d[:, 2])
    assert horiz.max() <= h_tol, f"horizontal residual {horiz.max():.3f} m > {h_tol} m"
    assert vert.max() <= v_tol, f"vertical residual {vert.max():.3f} m > {v_tol} m"
    # No single marker should carry an outsized share of the total error.
    assert horiz.max() < 3 * horiz.mean() + 1e-9, "one marker still dominates — re-check tagging"
    print(f"verified: max horiz {horiz.max():.3f} m, max vert {vert.max():.3f} m")
```

If the per-marker dominance assertion still fires after re-tagging, the offending observation is genuinely bad and should be dropped rather than re-weighted; the residual report tells you which one in [interpreting GCP residual reports in ODM](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/interpreting-gcp-residual-reports-in-odm/).

## Troubleshooting

**My orthomosaic is offset by a constant amount everywhere but the shape is correct.**
A uniform offset across the whole model is a datum or zone problem, not a tagging one. Run Step 2 and Step 3: confirm `always_xy` is set and that the declared UTM zone matches the one derived from a representative coordinate. A hemisphere flip shows up as a northing that is wrong by the 10,000,000 m false-northing offset.

**One control point shows a huge residual and the rest are fine.**
That marker's image observations are almost certainly mis-clicked, or its surveyed coordinate was transcribed wrong. Do not re-weight it — inspect its residual in the ODM report, correct the observation if the image pick was off, and if the surveyed value itself is suspect, drop the marker and re-run. Step 5's audit flags markers with too few observations that make a bad pick impossible to detect.

**Horizontal accuracy is fine but every height is off by the same ~30 metres.**
This is the ellipsoidal-versus-orthometric mismatch from Step 4. GNSS gives ellipsoidal height, your control is orthometric, and the constant bias is the local geoid undulation. Fix it with a compound/3D target CRS that applies a geoid model, and confirm the geoid grid is installed rather than silently skipped.

**ODM rejects my `gcp_list.txt` before processing starts.**
The file format is strict: the first line must be a CRS (an `EPSG:xxxxx` code or a PROJ string), and each subsequent row needs at least six whitespace-separated columns — geo x/y/z, image x/y, and the image filename. Run the `audit_gcp_list` helper from Step 5; a common cause is a missing CRS header line or rows padded with tabs that split into the wrong column count.

**Residuals are low on average but corner tiles are visibly warped.**
Low mean RMSE hides clustered residual. Your control is too sparse or bunched in one region, leaving the extremities unconstrained. Densify control at the corners and along the perimeter, then spread the remaining error with the weighting approach in distributing GCP errors across orthomosaics; a good average is not the same as a well-conditioned network.

**Two machines produce different coordinates for the same GCP set.**
The installs resolve different PROJ grids or versions, so datum shifts differ. Pin `pyproj` and GDAL to one shared PROJ, point both at the same `PROJ_DATA` directory, and re-run the diagnosis; until parity is confirmed, any cross-machine residual comparison is meaningless.

## Related

- [Automating GCP Detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/)
- [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)
- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)
- [Interpreting GCP Residual Reports in ODM](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/interpreting-gcp-residual-reports-in-odm/)

← [Ground Control Point Optimization & Coordinate Sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Troubleshooting GCP and Coordinate Errors",
  "description": "An ordered diagnostic methodology for isolating GCP and coordinate failures in UAV surveys: symptom signature, axis order, UTM zone and hemisphere, vertical datum, and GCP tagging and distribution.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Reproduce the failure and build a symptom signature",
      "text": "Compare computed control coordinates against surveyed truth and classify the error shape: constant offset, tilt, single spike, or vertical-only."
    },
    {
      "@type": "HowToStep",
      "name": "Rule out axis-order and CRS misdeclaration",
      "text": "Re-validate the target CRS is projected and rebuild transformers with always_xy=True; a swapped easting outside the UTM band signals an axis swap."
    },
    {
      "@type": "HowToStep",
      "name": "Confirm the UTM zone and hemisphere",
      "text": "Derive the correct UTM EPSG from a representative longitude and latitude and compare it to the declared code; a northing off by the false-northing offset is a hemisphere flip."
    },
    {
      "@type": "HowToStep",
      "name": "Separate vertical-datum errors from horizontal",
      "text": "Flag a near-constant multi-metre vertical bias with tight spread as an ellipsoidal versus orthometric mismatch and fix it with a compound CRS geoid model."
    },
    {
      "@type": "HowToStep",
      "name": "Inspect GCP tagging, observations, distribution, and file format",
      "text": "Audit gcp_list.txt structure and per-marker observation counts, and check control distribution before dropping or re-tagging a marker."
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
      "name": "My orthomosaic is offset by a constant amount everywhere but the shape is correct.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A uniform offset is a datum or zone problem, not tagging. Confirm always_xy is set and that the declared UTM zone matches the one derived from a representative coordinate; a northing wrong by the 10,000,000 m false-northing offset is a hemisphere flip."
      }
    },
    {
      "@type": "Question",
      "name": "One control point shows a huge residual and the rest are fine.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "That marker's image observations are likely mis-clicked or its surveyed coordinate transcribed wrong. Inspect its residual in the ODM report, correct the observation, and if the surveyed value is suspect, drop the marker and re-run rather than re-weighting it."
      }
    },
    {
      "@type": "Question",
      "name": "Horizontal accuracy is fine but every height is off by the same ~30 metres.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "This is the ellipsoidal versus orthometric mismatch. GNSS gives ellipsoidal height, the control is orthometric, and the constant bias is the local geoid undulation. Fix it with a compound or 3D target CRS that applies a geoid model, and confirm the geoid grid is installed."
      }
    },
    {
      "@type": "Question",
      "name": "ODM rejects my gcp_list.txt before processing starts.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The format is strict: the first line must be a CRS (EPSG:xxxxx or a PROJ string) and each row needs at least six whitespace-separated columns. Audit it programmatically; common causes are a missing CRS header or tabs splitting rows into the wrong column count."
      }
    },
    {
      "@type": "Question",
      "name": "Residuals are low on average but corner tiles are visibly warped.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Low mean RMSE hides clustered residual. Control is too sparse or bunched, leaving extremities unconstrained. Densify control at corners and the perimeter, then distribute the remaining error with weighting; a good average is not a well-conditioned network."
      }
    },
    {
      "@type": "Question",
      "name": "Two machines produce different coordinates for the same GCP set.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The installs resolve different PROJ grids or versions, so datum shifts differ. Pin pyproj and GDAL to one shared PROJ, point both at the same PROJ_DATA directory, and re-run; until parity is confirmed any cross-machine residual comparison is meaningless."
      }
    }
  ]
}
</script>
