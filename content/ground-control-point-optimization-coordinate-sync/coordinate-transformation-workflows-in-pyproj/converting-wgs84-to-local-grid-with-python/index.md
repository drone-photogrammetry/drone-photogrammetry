---
title: "Converting WGS84 to Local Grid with Python"
description: "Transform UAV WGS84 coordinates to a project local grid with pyproj without datum drift: enforce axis order, pin the right PROJ grid shift, chunk large GCP tables, and gate every output against survey tolerance."
slug: converting-wgs84-to-local-grid-with-python
type: article
breadcrumb: "WGS84 to Local Grid"
datePublished: 2026-03-11
dateModified: 2026-06-25
---

# Converting WGS84 to Local Grid with Python

You exported your GNSS log in WGS84 (EPSG:4326), reprojected it to a local UTM or State Plane grid, dropped the eastings and northings into your bundle adjustment, and the orthomosaic came back shifted by a stubborn, constant amount — often a few centimetres, sometimes a clean ±500 m, and occasionally the run never starts at all because pyproj raised `ProjError: no operation available`. The symptom is almost always a *systematic* offset rather than scattered noise: every point is wrong by the same vector, which is the fingerprint of a coordinate-transformation problem, not a survey-measurement one. This page solves exactly that task — turning a table of WGS84 longitude/latitude/altitude fixes into a datum-correct local grid with a single focused Python routine. It is the hands-on companion to [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/), and it feeds the broader [ground control point optimization and coordinate sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) workflow that anchors aerial imagery to surveyed ground truth.

## Why the offset appears

Three mechanics produce a constant offset when shifting from a global geodetic reference to a project-specific grid, and each one has a deterministic fix.

**Axis-order ambiguity flips longitude and latitude.** EPSG:4326 declares its axis order as `(latitude, longitude)`, but virtually every drone and GIS file stores coordinates as `(longitude, latitude)`. If you build a `Transformer` without `always_xy=True`, pyproj honours the authority order and silently swaps your inputs, which is what produces the classic clean ±500 m (or larger) offset. Forcing `always_xy=True` pins the order to `(lon, lat)` in and `(easting, northing)` out regardless of the authority declaration.

**Missing grid shift files force a Helmert fallback.** A correct datum transformation between WGS84 and a regional or legacy datum (NAD83, ETRS89, OSGB36) needs a grid-based shift file — an `.gsb` (NTv2) or `.tif` grid. When PROJ cannot find that grid it does not fail loudly; it falls back to a coarse Helmert approximation that smears every point by sub-decimetre to decimetre amounts. Point PROJ at the grids with `pyproj.datadir.get_data_dir()` or the `PROJ_DATA` environment variable, and prefer a compound or 3D target CRS so vertical (geoid) shifts are resolved too. This is the same CRS contract enforced in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

**Unbounded loads exhaust RAM mid-batch.** A naive `pd.read_csv()` of a multi-million-row RTK/PPK log, or in-memory accumulation of transformed rows, can trigger an OOM kill part-way through a run and leave a half-written output. Streaming the table in bounded chunks keeps the working set fixed and the run reproducible from a few hundred GCPs to multi-gigarow logs.

<svg viewBox="0 0 940 408" role="img" aria-labelledby="cv-flow-title cv-flow-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:860px;margin:0 auto;font-family:inherit">
  <title id="cv-flow-title">WGS84-to-local-grid transform pipeline with a survey-tolerance gate</title>
  <desc id="cv-flow-desc">A left-to-right data-flow diagram. Step one reads a WGS84 CSV of longitude, latitude and altitude. Step two builds the pyproj Transformer once with always_xy true, from EPSG:4326 to the target grid, resolving the PROJ grid shift file (gsb or tif) so the datum shift is grid-based rather than a coarse Helmert fallback. Step three streams the table in bounded chunks of 25 to 50 thousand rows to cap RAM. Step four runs one vectorised PROJ transform per chunk. The transformed rows reach a decision gate that asks whether each row is free of NaN, inside the projection bounds, and within a 0.02 metre drift against known control. Failing rows divert on a dashed gold branch to flagged rows held in QA quarantine. Passing rows continue on a green branch to a local-grid CSV of easting, northing and height that feeds bundle adjustment.</desc>
  <rect class="svg-canvas" x="0" y="0" width="940" height="408" fill="var(--surface)"/>
  <defs>
    <marker id="cv-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="cv-head-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
    <marker id="cv-head-d" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <!-- Step 1: WGS84 input -->
  <rect x="20" y="24" width="200" height="86" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="120" y="52" text-anchor="middle" font-size="14.5" font-weight="650" fill="currentColor">1 · WGS84 CSV</text>
  <text x="120" y="74" text-anchor="middle" font-size="11.5" fill="currentColor">EPSG:4326</text>
  <text x="120" y="92" text-anchor="middle" font-size="11.5" fill="currentColor">lon · lat · alt</text>
  <!-- Step 2: build transformer -->
  <rect x="245" y="24" width="200" height="86" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="345" y="52" text-anchor="middle" font-size="14.5" font-weight="650" fill="currentColor">2 · Build Transformer</text>
  <text x="345" y="74" text-anchor="middle" font-size="11.5" fill="currentColor">once · always_xy=True</text>
  <text x="345" y="92" text-anchor="middle" font-size="11.5" fill="currentColor">4326 → target grid</text>
  <!-- grid-shift annotation under step 2 -->
  <line x1="345" y1="110" x2="345" y2="124" stroke="var(--accent-gold)" stroke-width="1.4" stroke-dasharray="5 3"/>
  <rect x="258" y="124" width="174" height="30" rx="7" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.3" stroke-dasharray="5 3"/>
  <text x="345" y="143" text-anchor="middle" font-size="11" fill="currentColor">PROJ grid shift · .gsb / .tif</text>
  <!-- Step 3: stream chunks -->
  <rect x="470" y="24" width="200" height="86" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="570" y="52" text-anchor="middle" font-size="14.5" font-weight="650" fill="currentColor">3 · Stream chunks</text>
  <text x="570" y="74" text-anchor="middle" font-size="11.5" fill="currentColor">bounded RAM</text>
  <text x="570" y="92" text-anchor="middle" font-size="11.5" fill="currentColor">25k–50k rows each</text>
  <!-- Step 4: vectorised transform -->
  <rect x="695" y="24" width="200" height="86" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="795" y="52" text-anchor="middle" font-size="14.5" font-weight="650" fill="currentColor">4 · Transform</text>
  <text x="795" y="74" text-anchor="middle" font-size="11.5" fill="currentColor">one vectorised</text>
  <text x="795" y="92" text-anchor="middle" font-size="11.5" fill="currentColor">PROJ call per chunk</text>
  <!-- top-row arrows -->
  <line x1="220" y1="67" x2="245" y2="67" stroke="currentColor" stroke-width="1.6" marker-end="url(#cv-head)"/>
  <line x1="445" y1="67" x2="470" y2="67" stroke="currentColor" stroke-width="1.6" marker-end="url(#cv-head)"/>
  <line x1="670" y1="67" x2="695" y2="67" stroke="currentColor" stroke-width="1.6" marker-end="url(#cv-head)"/>
  <!-- step 4 down to gate -->
  <line x1="795" y1="110" x2="795" y2="156" stroke="currentColor" stroke-width="1.6" marker-end="url(#cv-head)"/>
  <!-- decision gate -->
  <polygon points="795,158 877,212 795,266 713,212" fill="var(--surface-2)" stroke="currentColor" stroke-width="1.6"/>
  <text x="795" y="200" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">NaN · bounds ·</text>
  <text x="795" y="216" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">drift OK?</text>
  <text x="795" y="238" text-anchor="middle" font-size="10.5" fill="currentColor">tol = 0.02 m</text>
  <!-- fail branch (dashed, gold) -->
  <line x1="713" y1="212" x2="455" y2="212" stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4" marker-end="url(#cv-head-d)"/>
  <text x="585" y="202" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">fail</text>
  <rect x="245" y="170" width="200" height="84" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="345" y="204" text-anchor="middle" font-size="14" font-weight="650" fill="currentColor">Flagged rows</text>
  <text x="345" y="226" text-anchor="middle" font-size="11.5" fill="currentColor">QA quarantine · review</text>
  <!-- pass branch (green) -->
  <line x1="795" y1="266" x2="795" y2="312" stroke="var(--accent-green)" stroke-width="2" marker-end="url(#cv-head-g)"/>
  <text x="813" y="294" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">pass</text>
  <!-- export -->
  <rect x="695" y="314" width="200" height="80" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="795" y="346" text-anchor="middle" font-size="14.5" font-weight="650" fill="currentColor">Local-grid CSV</text>
  <text x="795" y="368" text-anchor="middle" font-size="11.5" fill="currentColor">easting · northing · height</text>
  <text x="795" y="384" text-anchor="middle" font-size="11" fill="currentColor">→ bundle adjustment</text>
</svg>

<svg viewBox="20 70 820 292" role="img" aria-labelledby="loc-t loc-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="loc-t">Three transformations between a global fix and a local grid</title>
  <desc id="loc-d">A left-to-right chain from a raw satellite position to a coordinate on a local grid. First the datum transformation, which shifts between reference frames such as WGS84 and a national realisation and is the step that needs a grid file. Second the map projection, which converts curved coordinates to plane easting and northing. Third the local grid adjustment, a site-specific similarity transformation that ties the projection to physical monuments. Each step is annotated with its typical magnitude: metres for the datum, none for the projection, and centimetres to decimetres for the local fit.</desc>
  <rect class="svg-canvas" x="20" y="70" width="820" height="292" fill="var(--surface)"/>
  <defs>
    <marker id="lc-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="40" y="90" width="160" height="80" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="120" y="120" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">GNSS fix</text>
  <text x="120" y="142" text-anchor="middle" font-size="11.5" fill="var(--text)">lat, lon, ellipsoidal h</text>
  <line x1="204" y1="130" x2="246" y2="130" stroke="currentColor" stroke-width="1.6" marker-end="url(#lc-a)"/>
  <rect x="250" y="90" width="170" height="80" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="335" y="120" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">datum transformation</text>
  <text x="335" y="142" text-anchor="middle" font-size="11.5" fill="var(--text)">needs a shift grid</text>
  <line x1="424" y1="130" x2="466" y2="130" stroke="currentColor" stroke-width="1.6" marker-end="url(#lc-a)"/>
  <rect x="470" y="90" width="170" height="80" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="555" y="120" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">map projection</text>
  <text x="555" y="142" text-anchor="middle" font-size="11.5" fill="var(--text)">easting, northing</text>
  <line x1="644" y1="130" x2="686" y2="130" stroke="currentColor" stroke-width="1.6" marker-end="url(#lc-a)"/>
  <rect x="690" y="90" width="130" height="80" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="755" y="120" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">local grid</text>
  <text x="755" y="142" text-anchor="middle" font-size="11.5" fill="var(--text)">site fit</text>
  <g font-size="11.5" fill="var(--text)">
    <text x="335" y="212" text-anchor="middle" font-weight="700" fill="var(--accent-gold)">typically 0.5–2 m</text>
    <text x="335" y="234" text-anchor="middle">skip it and everything is biased</text>
    <text x="555" y="212" text-anchor="middle" font-weight="700" fill="var(--accent-green)">exact, no error introduced</text>
    <text x="555" y="234" text-anchor="middle">purely a change of representation</text>
    <text x="755" y="212" text-anchor="middle" font-weight="700" fill="var(--accent-gold)">0.02–0.2 m</text>
    <text x="755" y="234" text-anchor="middle">ties to monuments</text>
  </g>
  <rect x="120" y="272" width="620" height="70" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="430" y="300" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">The offset people report is almost always step one, attributed to step three.</text>
  <text x="430" y="324" text-anchor="middle" font-size="11.5" fill="var(--text)">A missing datum grid produces a uniform metre-scale shift that looks exactly like a bad local fit.</text>
</svg>

*Figure 2 — Three transformations, only two of which can introduce error. Knowing which one produced an offset is a matter of magnitude and uniformity, both measurable before anything is changed.*

## Minimal reproducible solution

The routine below reads a WGS84 coordinate table, builds the `Transformer` exactly once (it is expensive to construct, cheap to reuse), transforms every row in a single vectorised PROJ call, and tags each output with a `PASS`/`FAIL` status before it can reach the solver. It is intentionally tight — under 40 lines — so the accuracy-critical decisions are visible; the parent page wraps the same core in a chunked, CLI-driven pipeline for large inventories.

```python
#!/usr/bin/env python3
"""wgs84_to_local.py — datum-safe WGS84 -> local grid transform for GCP tables."""
import sys

import numpy as np
import pandas as pd
from pyproj import Transformer
from pyproj.exceptions import ProjError


def to_local_grid(df: pd.DataFrame, target_epsg: int, tol_m: float = 0.02) -> pd.DataFrame:
    # Build the transformer once; always_xy forces (lon, lat) in / (E, N) out.
    try:
        tf = Transformer.from_crs(4326, target_epsg, always_xy=True)
    except ProjError as exc:                              # bad EPSG or missing grid
        sys.exit(f"CRS init failed: {exc} — check PROJ_DATA grids and EPSG code")

    lon = df["lon"].to_numpy(np.float64)
    lat = df["lat"].to_numpy(np.float64)
    alt = df.get("alt", pd.Series(np.zeros(len(df)))).to_numpy(np.float64)

    east, north, up = tf.transform(lon, lat, alt)         # one vectorised PROJ call
    out = pd.DataFrame({"easting": east, "northing": north, "elevation": up})

    out["status"] = "PASS"
    out.loc[out[["easting", "northing"]].isna().any(axis=1), "status"] = "FAIL_NAN"
    out.loc[(out["easting"] < 0) | (out["northing"] < 0), "status"] = "FAIL_BOUNDS"

    if {"ref_e", "ref_n"}.issubset(df.columns):           # optional known-point check
        drift = np.hypot(out["easting"] - df["ref_e"].to_numpy(),
                         out["northing"] - df["ref_n"].to_numpy())
        out.loc[(drift > tol_m) & (out["status"] == "PASS"), "status"] = "FAIL_DRIFT"
    return out


if __name__ == "__main__":
    table = pd.read_csv(sys.argv[1])                      # columns: lon, lat, [alt]
    result = to_local_grid(table, int(sys.argv[2]))       # e.g. 32610 for UTM 10N
    result.to_csv(sys.stdout, index=False)
```

Run it against a coordinate export and inspect the status column:

```bash
python wgs84_to_local.py ./gcps_wgs84.csv 32610
```

Two lines carry the entire accuracy budget. `Transformer.from_crs(4326, target_epsg, always_xy=True)` builds a deterministic operation with the correct axis order — drop `always_xy` and you reintroduce the ±500 m swap. Passing all three arrays into a single `tf.transform(lon, lat, alt)` keeps the vertical component in the same datum-aware hop instead of letting elevation drift through an untracked default. The same discipline, scaled to chunked streaming and concurrent workers, is detailed in [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).

## Edge-case matrix

Real coordinate exports are never clean. The table lists the input variants that break a first draft and the handling the routine above encodes — or the one-line change that adds it.

| Input variant | Symptom if unhandled | Expected handling |
|---|---|---|
| `(lat, lon)` axis order | Clean ±500 m systematic offset | `always_xy=True` pins `(lon, lat)` input ordering |
| Missing NTv2/geoid grid | Sub-decimetre datum smear, no error | Set `PROJ_DATA`; verify with `pyproj.datadir.get_data_dir()` |
| Invalid / wrong EPSG | `ProjError: no operation available` | `try/except ProjError`, exit with the offending code |
| Point outside zone bounds | `inf`/`NaN` in easting or northing | `FAIL_NAN` status flags the row before it reaches the solver |
| Wrong UTM hemisphere | Negative or absurd northing | `FAIL_BOUNDS` status catches sign violations |
| No `alt` column | `KeyError` on elevation | `df.get("alt", ...)` defaults height to zero |
| 10⁶+ row log | OOM kill mid-run | Stream in 25k–50k chunks (parent pipeline) |

<svg viewBox="38 58 800 308" role="img" aria-labelledby="fit-t fit-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fit-t">Residuals that reveal which parameter the local fit is missing</title>
  <desc id="fit-d">Three residual patterns over a set of monuments, each diagnostic of a different missing parameter. Uniform arrows all pointing the same way indicate a missing translation. Arrows growing with distance from the centroid and pointing outward indicate a missing scale factor. Arrows arranged tangentially around the centroid indicate a missing rotation. A fourth panel shows residuals with no pattern at all, which is what a correct fit looks like and what a mis-measured monument produces when it is the only one wrong.</desc>
  <rect class="svg-canvas" x="38" y="58" width="800" height="308" fill="var(--surface)"/>
  <defs>
    <marker id="ft-a" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <g stroke="var(--accent-gold)" stroke-width="1.8" marker-end="url(#ft-a)">
    <line x1="60" y1="90" x2="86" y2="78"/><line x1="120" y1="110" x2="146" y2="98"/><line x1="60" y1="150" x2="86" y2="138"/>
    <line x1="120" y1="170" x2="146" y2="158"/><line x1="90" y1="130" x2="116" y2="118"/>
  </g>
  <text x="110" y="212" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">uniform</text>
  <text x="110" y="234" text-anchor="middle" font-size="11.5" fill="var(--text)">missing translation</text>
  <g stroke="var(--accent-gold)" stroke-width="1.8" marker-end="url(#ft-a)">
    <line x1="330" y1="130" x2="310" y2="112"/><line x1="370" y1="130" x2="392" y2="110"/>
    <line x1="330" y1="150" x2="308" y2="170"/><line x1="370" y1="150" x2="394" y2="172"/>
    <line x1="350" y1="106" x2="350" y2="82"/><line x1="350" y1="174" x2="350" y2="198"/>
  </g>
  <circle cx="350" cy="140" r="3" fill="var(--text-soft)"/>
  <text x="350" y="234" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">radial, growing outward</text>
  <text x="350" y="256" text-anchor="middle" font-size="11.5" fill="var(--text)">missing scale factor</text>
  <g stroke="var(--accent-gold)" stroke-width="1.8" marker-end="url(#ft-a)">
    <line x1="580" y1="100" x2="606" y2="110"/><line x1="620" y1="140" x2="610" y2="166"/>
    <line x1="580" y1="180" x2="554" y2="170"/><line x1="540" y1="140" x2="550" y2="114"/>
  </g>
  <circle cx="580" cy="140" r="3" fill="var(--text-soft)"/>
  <text x="580" y="234" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">tangential</text>
  <text x="580" y="256" text-anchor="middle" font-size="11.5" fill="var(--text)">missing rotation</text>
  <g stroke="var(--accent-green)" stroke-width="1.8">
    <line x1="750" y1="100" x2="762" y2="108"/><line x1="790" y1="130" x2="780" y2="140"/>
    <line x1="756" y1="170" x2="770" y2="162"/><line x1="800" y1="170" x2="790" y2="158"/>
  </g>
  <text x="775" y="234" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">no pattern</text>
  <text x="775" y="256" text-anchor="middle" font-size="11.5" fill="var(--text)">the fit is correct</text>
  <text x="430" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Plot the residual vectors before adjusting anything — the pattern names the missing term.</text>
  <text x="430" y="342" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A single arrow out of place among an otherwise patternless set is a mis-measured monument, not a model defect.</text>
</svg>

*Figure 3 — Residual magnitude tells you a fit is wrong; residual *pattern* tells you which parameter is missing. Plotting the vectors takes a minute and replaces most of the guesswork.*

## Verify the fix worked

Before the local-grid table reaches bundle adjustment, assert that nothing failed the gate and — when you have surveyed monuments to check against — that the residual against known control is within tolerance. The horizontal root-mean-square error over the passing subset is

$$\text{RMSE} = \sqrt{\frac{1}{n}\sum_{i=1}^{n}\left[(E_i - E_i^{\text{ref}})^2 + (N_i - N_i^{\text{ref}})^2\right]}$$

```python
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

def verify(out: "pd.DataFrame", df: "pd.DataFrame", tol_m: float = 0.02) -> None:
    failed = out.loc[out["status"] != "PASS"]
    assert failed.empty, f"{len(failed)} rows failed: {failed['status'].value_counts().to_dict()}"
    if {"ref_e", "ref_n"}.issubset(df.columns):
        rmse = float(np.sqrt(((out["easting"] - df["ref_e"]) ** 2 +
                              (out["northing"] - df["ref_n"]) ** 2).mean()))
        assert rmse <= tol_m, f"RMSE {rmse:.4f} m exceeds tolerance {tol_m} m"
        logging.info("verified %d coords, RMSE %.4f m within tolerance", len(out), rmse)
```

A clean run logs the count and RMSE and exits silently; any failed assertion names the failure class so you can pull the source rows instead of chasing a warped orthomosaic later. A 0.02 m horizontal tolerance aligns with typical RTK/PPK control standards — see [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/) for choosing project-specific budgets.

## Common error messages

**`ProjError: no operation available between EPSG:4326 and EPSG:xxxx`.** PROJ could not find a transformation path, almost always because the required grid shift file is absent. Confirm the grid directory with `pyproj.datadir.get_data_dir()`, install the relevant grids, and re-check that the target EPSG code actually exists.

**Every transformed point is offset by a constant ±500 m or more.** The longitude and latitude were swapped. Rebuild the transformer with `always_xy=True` so the `(lon, lat)` input order is honoured.

**Output eastings or northings are `inf` or `NaN`.** The input coordinates fall outside the valid bounds of the target projection — typically the wrong UTM zone or hemisphere for that longitude. Filter or re-zone before transforming; the `FAIL_NAN` status isolates these rows automatically.

## When to escalate

This single-table routine is deliberately narrow. Move up to the parent workflow when:

- **The input no longer fits comfortably in memory** — multi-million-row RTK logs need the chunked, `ParquetWriter`-backed streaming pipeline on [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).
- **The grid is correct but the mosaic still warps** — a clean transform with residuals concentrated in one corner is a residual-distribution problem handled in [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/), not a transformation problem.
- **You need to certify the network against a stated accuracy budget** — outlier policy and tolerance selection belong to [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/).

## Related

- [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)
- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Converting WGS84 to Local Grid with Python",
  "description": "Transform a table of WGS84 longitude/latitude/altitude coordinates into a project local grid with pyproj, enforcing axis order and datum grid shifts and gating every output against survey tolerance.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Build a deterministic transformer once",
      "text": "Create a single pyproj Transformer from EPSG:4326 to the target EPSG with always_xy=True so longitude/latitude ordering is pinned and the operation is reused for every row."
    },
    {
      "@type": "HowToStep",
      "name": "Pin the datum grid shift",
      "text": "Ensure PROJ can find the required NTv2 or geoid grid via PROJ_DATA so it performs a grid-based datum shift instead of a coarse Helmert fallback."
    },
    {
      "@type": "HowToStep",
      "name": "Transform in one vectorised call",
      "text": "Pass longitude, latitude and altitude arrays into a single transform call so horizontal and vertical components stay in the same datum-aware hop."
    },
    {
      "@type": "HowToStep",
      "name": "Gate each output",
      "text": "Tag every transformed row PASS or FAIL by checking for NaN propagation, projection bounds violations, and drift beyond the survey tolerance before it reaches bundle adjustment."
    },
    {
      "@type": "HowToStep",
      "name": "Verify against known control",
      "text": "Assert no rows failed the gate and that the horizontal RMSE against surveyed monuments stays within the project tolerance."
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
      "name": "Why is every point offset by a constant amount after I convert WGS84 to UTM?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "EPSG:4326 declares its axis order as (latitude, longitude) but drone and GIS files store (longitude, latitude). Without always_xy=True, pyproj swaps your inputs and produces a clean systematic offset, often around 500 m. Rebuild the transformer with always_xy=True to pin the (lon, lat) order."
      }
    },
    {
      "@type": "Question",
      "name": "What causes ProjError: no operation available between EPSG:4326 and my target?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "PROJ could not find a transformation path, usually because the required grid shift file is missing. Confirm the grid directory with pyproj.datadir.get_data_dir(), install the relevant NTv2 or geoid grids, set PROJ_DATA, and verify the target EPSG code exists."
      }
    },
    {
      "@type": "Question",
      "name": "Why are some transformed coordinates inf or NaN?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Those input points fall outside the valid bounds of the target projection, typically the wrong UTM zone or hemisphere for that longitude. Filter or re-zone the inputs before transforming; a FAIL_NAN status flag isolates them before they corrupt bundle adjustment."
      }
    },
    {
      "@type": "Question",
      "name": "My transform looks correct but coordinates are still off by a few centimetres. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "PROJ fell back to a Helmert approximation because the grid-based datum shift file was not found, smearing every point by sub-decimetre amounts. Point PROJ at the correct .gsb/.tif grids and use a compound or 3D target CRS so the vertical geoid shift is resolved too."
      }
    }
  ]
}
</script>
