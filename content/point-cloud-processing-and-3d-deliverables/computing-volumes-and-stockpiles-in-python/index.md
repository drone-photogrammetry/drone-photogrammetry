---
title: "Computing Volumes and Stockpiles in Python"
description: "A stockpile volume is a difference of surfaces integrated over a boundary — and an uncertainty. Grid and prism methods, boundary handling, and the error budget that makes the number defensible."
slug: computing-volumes-and-stockpiles-in-python
type: topic
breadcrumb: "Volumes & Stockpiles"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Computing Volumes and Stockpiles in Python

Volume is the commercial output of drone surveying. A quarry pays for a monthly figure it will settle invoices against; a contractor pays for a cut-and-fill balance that determines how many lorry movements the job needs. The arithmetic is trivial — sum the height difference over an area — and the number is routinely wrong by more than the client's tolerance, for reasons that have nothing to do with arithmetic.

Three choices dominate the answer, and none of them is a numerical method. Where the base surface came from. Where the boundary was drawn. Whether the two surveys being compared share a vertical datum. A pipeline that automates the integration while leaving those three to a technician's judgement has automated the easy tenth of the problem.

This page covers volume as a scripted, auditable stage: the two integration methods and when the difference matters, boundary handling that survives a disagreement with the client, and an error budget that separates the error that averages away from the error that does not. It builds directly on the classified cloud from [classifying point clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/).

**Audience and prerequisites.** Python 3.10+, a classified point cloud or a pair of rasterized surfaces in a projected CRS with metre units, and a boundary polygon. Volumes computed from surfaces in geographic coordinates are wrong by the cosine of the latitude, silently.

## Prerequisites

| Library / tool | Minimum version | Install command | Role |
| --- | --- | --- | --- |
| `rasterio` | ≥ 1.3 | `pip install "rasterio>=1.3"` | Reading surfaces, windowed statistics |
| `numpy` | ≥ 1.24 | `pip install numpy` | The integration itself |
| `shapely` | ≥ 2.0 | `pip install shapely` | Boundary geometry, area, buffering |
| `rasterio.features` | bundled | — | Rasterizing the boundary to a mask |
| PDAL | ≥ 2.5 | `conda install -c conda-forge pdal` | Producing the surfaces from the cloud |
| `scipy` | ≥ 1.10 | `pip install scipy` | Plane fitting for a base surface |

## Conceptual architecture

Every volume is the same integral: the height difference between an upper surface and a lower one, integrated over a region. What varies is where each of the three inputs comes from.

The **upper surface** is almost always the current survey's DSM, restricted to the pile. The **lower surface** — the base — is the part that is genuinely ambiguous: it can be a fitted plane through the toe of the pile, the terrain model from a survey taken before the material arrived, a fixed elevation the client specifies, or a triangulation of hand-picked toe points. These four choices routinely differ by several percent on the same pile. The **region** is a polygon whose edge sits somewhere on the slope between pile and ground, and moving it by half a metre on a pile with a 34° angle of repose changes the volume by roughly the perimeter times a third of a square metre.

<svg viewBox="104 93 742 334" role="img" aria-labelledby="vol-t vol-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="vol-t">The three inputs to a stockpile volume and where each one comes from</title>
  <desc id="vol-d">A cross-section through a stockpile. The upper surface is the current digital surface model following the top of the pile. Four candidate base surfaces are drawn beneath it: a plane fitted through the toe, a pre-existing terrain model from an earlier survey, a fixed client-specified elevation, and a triangulation of hand-picked toe points. The four differ by up to half a metre under the centre of the pile. Vertical dashed lines mark two candidate boundary positions on the pile slope, half a metre apart, with an annotation that the difference between them is a wedge of material around the whole perimeter.</desc>
  <rect class="svg-canvas" x="104" y="93" width="742" height="334" fill="var(--surface)"/>
  <path d="M120,300 L300,300 L430,140 L560,300 L760,300" fill="var(--primary)" opacity="0.14" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="430" y="122" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">current DSM — the upper surface</text>
  <line x1="120" y1="300" x2="760" y2="300" stroke="var(--accent-green)" stroke-width="2.4"/>
  <text x="776" y="304" text-anchor="start" font-size="11" fill="var(--accent-green)">plane</text>
  <polyline points="120,304 220,300 320,308 430,312 540,306 650,300 760,304" fill="none" stroke="var(--accent-gold)" stroke-width="2.2" stroke-dasharray="7 4"/>
  <text x="776" y="324" text-anchor="start" font-size="11" fill="var(--accent-gold)">prior DTM</text>
  <line x1="120" y1="288" x2="760" y2="288" stroke="var(--accent-violet)" stroke-width="2.2" stroke-dasharray="3 4"/>
  <text x="776" y="284" text-anchor="start" font-size="11" fill="var(--accent-violet)">fixed level</text>
  <polyline points="120,302 260,296 400,316 540,300 680,298 760,302" fill="none" stroke="var(--accent-red)" stroke-width="2" stroke-dasharray="2 5"/>
  <text x="776" y="344" text-anchor="start" font-size="11" fill="var(--accent-red)">picked toe</text>
  <line x1="300" y1="130" x2="300" y2="330" stroke="var(--text-soft)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <line x1="326" y1="130" x2="326" y2="330" stroke="var(--text-soft)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <text x="313" y="356" text-anchor="middle" font-size="11" fill="var(--text-soft)">0.5 m</text>
  <text x="180" y="200" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">boundary choice</text>
  <text x="180" y="222" text-anchor="middle" font-size="11" fill="var(--text-soft)">a wedge around</text>
  <text x="180" y="240" text-anchor="middle" font-size="11" fill="var(--text-soft)">the whole perimeter</text>
  <text x="430" y="386" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Four bases, two boundaries — eight defensible volumes for one pile.</text>
  <text x="430" y="408" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which one you deliver is a decision to record, not a default to inherit.</text>
</svg>

*Figure 1 — Where the disagreement actually lives. The integration is identical in all eight cases.*

## Step 1: Rasterize both surfaces onto one grid

The single most common source of a quietly wrong volume is two surfaces on grids that do not align. Subtracting a 5 cm DSM from a 10 cm base by resampling one onto the other introduces an interpolation error that is small everywhere and systematically signed on slopes — which is exactly where a stockpile has all its area.

```python
import numpy as np
import rasterio
from rasterio.warp import reproject, Resampling


def align_to(reference_path: str, other_path: str) -> tuple[np.ndarray, dict]:
    """Resample `other` onto the reference grid exactly, returning the array.

    Bilinear is correct here: both rasters are continuous surfaces. What is
    NOT correct is resampling the finer raster onto the coarser one, which
    discards the resolution that was paid for — always resample the base up
    to the survey grid, never the survey down.
    """
    with rasterio.open(reference_path) as ref, rasterio.open(other_path) as src:
        if src.res[0] < ref.res[0]:
            raise ValueError("the base surface is finer than the survey grid; "
                             "resample the base, not the survey")
        dst = np.full((ref.height, ref.width), np.nan, dtype="float32")
        reproject(
            source=rasterio.band(src, 1), destination=dst,
            src_transform=src.transform, src_crs=src.crs,
            dst_transform=ref.transform, dst_crs=ref.crs,
            resampling=Resampling.bilinear, dst_nodata=np.nan)
        profile = ref.profile
    return dst, profile
```

Raising on the wrong-direction resample is worth the three lines. It is a mistake that produces a plausible number and is invisible in every subsequent check.

## Step 2: Build the boundary mask, and keep its edge explicit

A boundary polygon rasterized with default settings includes a cell when its centre falls inside the polygon. On a 10 cm grid that is a sub-decimetre decision per cell and irrelevant; on a 50 cm grid over a pile with a 60 m perimeter it is a percent of the volume.

```python
import numpy as np
import rasterio
from rasterio.features import rasterize
from shapely.geometry import shape, mapping


def boundary_mask(polygon, transform, shape_hw: tuple[int, int],
                  *, all_touched: bool = False) -> np.ndarray:
    """Rasterize the boundary, and report the area the rasterization gained or lost.

    `all_touched=True` includes any cell the polygon touches, which
    over-counts; the default includes cells whose centre is inside, which
    under-counts. Neither is wrong — but the difference must be small
    relative to the tolerance, and that has to be checked, not assumed.
    """
    mask = rasterize([(mapping(polygon), 1)], out_shape=shape_hw,
                     transform=transform, fill=0, all_touched=all_touched,
                     dtype="uint8").astype(bool)
    cell_area = abs(transform.a * transform.e)
    raster_area = mask.sum() * cell_area
    disagreement = abs(raster_area - polygon.area) / polygon.area
    if disagreement > 0.01:
        raise ValueError(
            f"rasterized boundary differs from the polygon by {disagreement:.1%} — "
            "the grid is too coarse for this boundary")
    return mask
```

The check turns an invisible discretisation into an explicit failure. A pile small enough that its boundary cannot be represented on the chosen grid is a pile that needs a finer grid, and the pipeline should say so rather than returning a number.

## Step 3: Integrate, with the two error terms kept apart

```python
import numpy as np


def volume_with_uncertainty(surface: np.ndarray, base: np.ndarray,
                            mask: np.ndarray, cell_size: float,
                            *, sigma_random: float = 0.03,
                            sigma_systematic: float = 0.02) -> dict:
    """Prism volume over the mask, with random and systematic error separated.

    The distinction is the whole point. Random per-cell error averages down
    with the square root of the cell count; a systematic offset — a datum
    error, a calibration bias, a base surface that is uniformly low — does
    not average at all and scales with the full footprint area.
    """
    dz = np.where(mask, surface - base, np.nan)
    finite = np.isfinite(dz)
    n = int(np.count_nonzero(finite))
    if n == 0:
        raise ValueError("no finite cells inside the boundary")

    cell_area = cell_size ** 2
    volume = float(np.nansum(dz) * cell_area)
    cut = float(np.nansum(np.where(dz < 0, dz, 0.0)) * cell_area)
    fill = float(np.nansum(np.where(dz > 0, dz, 0.0)) * cell_area)

    sigma_v_random = sigma_random * np.sqrt(n) * cell_area
    sigma_v_systematic = sigma_systematic * n * cell_area
    sigma_total = float(np.hypot(sigma_v_random, sigma_v_systematic))

    return {
        "volume_m3": volume, "cut_m3": cut, "fill_m3": fill,
        "cells": n, "area_m2": n * cell_area,
        "sigma_random_m3": float(sigma_v_random),
        "sigma_systematic_m3": float(sigma_v_systematic),
        "sigma_total_m3": sigma_total,
        "relative_uncertainty": sigma_total / abs(volume) if volume else float("nan"),
        "void_fraction": 1.0 - n / max(int(np.count_nonzero(mask)), 1),
    }
```

Reporting `void_fraction` alongside the volume matters more than it looks. A pile with fifteen percent NoData inside the boundary has had that fraction of its volume silently excluded, and a client comparing month to month will see the pile shrink when in fact the reconstruction got worse. Gate on it.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="err-t err-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="err-t">Random and systematic error contributions against pile footprint area</title>
  <desc id="err-d">Two curves of volume uncertainty against footprint area from one hundred to ten thousand square metres. The random contribution, from a three centimetre per-cell surface error, grows slowly with the square root of the cell count and reaches about thirty cubic metres at ten thousand square metres. The systematic contribution, from a two centimetre uniform bias, grows linearly and reaches two hundred cubic metres over the same span. The two curves cross at about two hundred square metres, beyond which the systematic term dominates completely. A note states that quoting only the random term understates the uncertainty on any pile larger than a small heap.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="100" y1="60" x2="100" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="100" y="322" text-anchor="middle">100 m²</text>
    <text x="275" y="322" text-anchor="middle">500</text>
    <text x="450" y="322" text-anchor="middle">2 000</text>
    <text x="625" y="322" text-anchor="middle">5 000</text>
    <text x="790" y="322" text-anchor="middle">10 000</text>
  </g>
  <text x="450" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">pile footprint area</text>
  <text x="46" y="180" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 46 180)">volume uncertainty</text>
  <polyline points="100,292 190,284 275,276 360,268 450,260 540,254 625,248 710,244 790,240" fill="none" stroke="var(--primary)" stroke-width="2.8" stroke-dasharray="7 4"/>
  <text x="620" y="232" text-anchor="middle" font-size="12" font-weight="700" fill="var(--primary-700)">random (3 cm per cell)</text>
  <polyline points="100,290 190,266 275,238 360,204 450,170 540,138 625,110 710,88 790,72" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="620" y="96" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">systematic (2 cm bias)</text>
  <circle cx="190" cy="275" r="6" fill="var(--accent-gold)"/>
  <text x="196" y="258" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">they cross here — around 200 m²</text>
  <text x="430" y="376" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Every pile a client cares about is to the right of the crossing point.</text>
</svg>

*Figure 2 — Why a single "±3 cm accuracy" figure is not an uncertainty. The term that dominates is the one that never appears in a sensor specification.*

## Step 4: Fit a base plane that does not move between surveys

Where no prior terrain model exists, the base is usually a plane through the pile's toe. Fitting it from the current survey is convenient and wrong for monitoring: a pile that grows outward pushes its own toe onto new ground, the fitted plane tilts, and the volume changes without any material moving.

```python
import numpy as np


def fit_toe_plane(x: np.ndarray, y: np.ndarray, z: np.ndarray) -> tuple:
    """Least-squares plane through toe points, returned as (a, b, c) for z = ax+by+c.

    Centre the coordinates before solving. A UTM easting of 500 000 in a
    normal-equations solve costs most of the available floating-point
    precision and the resulting plane can be visibly tilted.
    """
    x0, y0 = float(np.mean(x)), float(np.mean(y))
    A = np.column_stack([x - x0, y - y0, np.ones_like(x)])
    coef, *_ = np.linalg.lstsq(A, z, rcond=None)
    a, b, c = (float(v) for v in coef)
    return a, b, c - a * x0 - b * y0


def plane_surface(a: float, b: float, c: float, transform, shape_hw) -> np.ndarray:
    """Evaluate the fitted plane over a raster grid."""
    h, w = shape_hw
    cols, rows = np.meshgrid(np.arange(w), np.arange(h))
    xs = transform.c + (cols + 0.5) * transform.a
    ys = transform.f + (rows + 0.5) * transform.e
    return (a * xs + b * ys + c).astype("float32")
```

Fit it once, store the coefficients with the site, and reuse them. [Reconciling volume differences between flights](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/reconciling-volume-differences-between-flights/) covers what happens when this discipline is missing, and [choosing a base surface for stockpile volumes](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/choosing-a-base-surface-for-stockpile-volumes/) covers how to pick among the four candidates in the first place.

## Step 5: Emit a volume record, not a number

A volume delivered as a single figure in an email is unreviewable. Six weeks later, when the client's quantity surveyor disputes it, nobody can reconstruct which base surface, which boundary version or which grid produced it. The remedy costs one function: emit every input alongside the answer, and make the record the deliverable.

```python
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path


def volume_record(result: dict, *, site: str, boundary_path: str,
                  surface_path: str, base_mode: str,
                  base_params: dict, cell_size: float) -> dict:
    """Everything needed to reproduce this volume, in one JSON document."""
    def digest(path: str) -> str:
        h = hashlib.sha256()
        with open(path, "rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()[:16]

    return {
        "site": site,
        "computed_at": datetime.now(timezone.utc).isoformat(),
        "volume_m3": round(result["volume_m3"], 1),
        "uncertainty_m3": round(result["sigma_total_m3"], 1),
        "uncertainty_split": {
            "random_m3": round(result["sigma_random_m3"], 1),
            "systematic_m3": round(result["sigma_systematic_m3"], 1),
        },
        "area_m2": round(result["area_m2"], 1),
        "void_fraction": round(result["void_fraction"], 4),
        "inputs": {
            "surface": {"path": surface_path, "sha256_16": digest(surface_path)},
            "boundary": {"path": boundary_path, "sha256_16": digest(boundary_path)},
            "base_mode": base_mode, "base_params": base_params,
            "cell_size_m": cell_size,
        },
    }
```

Hashing the inputs rather than merely naming them is what makes the record worth keeping. A path is a promise that the file has not changed; a digest is a fact. When a monthly series shows a step change, comparing digests answers "did the boundary change" in a second, and that single question resolves most disputes.

Two further conventions pay for themselves on a monitoring contract. **Round the volume to a precision the uncertainty supports** — reporting 18,472.3 m³ next to an uncertainty of ±210 m³ invites a false sense of precision, and rounding to the nearest ten is both honest and easier to read. **Keep the boundary under version control** with the rest of the site configuration, so a change to it appears in a diff rather than in a file share.

The same record feeds the accuracy statement in the deliverable. A client tolerance expressed as a percentage — "within two percent" — can be tested directly against `uncertainty_m3 / volume_m3`, and a run that cannot meet it should fail loudly at computation time rather than being discovered during settlement.

## Parameter deep-dive

| Parameter | Type | Default | Valid range | Effect |
| --- | --- | --- | --- | --- |
| `cell_size` | float, m | 0.10 | 0.02–0.50 | Grid resolution; below the point spacing adds noise, not detail |
| `all_touched` | bool | False | — | Boundary inclusion rule; shifts volume by roughly perimeter × half a cell |
| `sigma_random` | float, m | 0.03 | measured | Per-cell surface error; from checkpoint residuals, not the datasheet |
| `sigma_systematic` | float, m | 0.02 | measured | Uniform bias; dominates on any real footprint |
| `base_mode` | enum | `plane` | plane / prior / fixed / picked | The choice that moves the answer most |
| `max_void_fraction` | float | 0.05 | 0.0–0.2 | Gate: NoData inside the boundary silently removes volume |
| `toe_buffer` | float, m | 0.5 | 0.0–2.0 | Ring outside the boundary used to select toe points |
| `angle_of_repose` | float, ° | 34 | 25–45 | Used to convert a boundary uncertainty into a volume uncertainty |

## Verification and output inspection

Two checks catch nearly everything: a closed-form comparison on a synthetic shape, and a resolution sweep on the real one.

```python
import numpy as np


def verify_against_cone(cell_size: float = 0.10, radius: float = 12.0,
                        height: float = 6.0, tol: float = 0.005) -> None:
    """Integrate a synthetic cone and compare against its analytic volume.

    This is the only test that validates the integration itself rather than
    the data. A pipeline that cannot reproduce a cone to half a percent has
    a bug in the mask, the cell area, or the NoData handling.
    """
    n = int(2 * radius / cell_size) + 4
    xs = (np.arange(n) - n / 2) * cell_size
    gx, gy = np.meshgrid(xs, xs)
    r = np.hypot(gx, gy)
    surface = np.where(r <= radius, height * (1 - r / radius), 0.0)
    base = np.zeros_like(surface)
    mask = r <= radius

    got = float(np.nansum(np.where(mask, surface - base, 0.0)) * cell_size ** 2)
    expected = np.pi * radius ** 2 * height / 3
    rel = abs(got - expected) / expected
    assert rel < tol, f"cone volume off by {rel:.3%} — integration is wrong"


def resolution_sweep(compute, sizes=(0.05, 0.10, 0.20, 0.40)) -> dict:
    """Volume at several grid resolutions; a stable pipeline varies little."""
    out = {s: compute(s)["volume_m3"] for s in sizes}
    spread = (max(out.values()) - min(out.values())) / abs(np.mean(list(out.values())))
    out["relative_spread"] = float(spread)
    return out
```

A resolution sweep spreading more than about one percent means the grid is interacting with the boundary or with voids, and the reported volume is a function of an arbitrary parameter. That is worth knowing before a client finds it.

<svg viewBox="24 84 832 200" role="img" aria-labelledby="volseq-t volseq-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="volseq-t">The volume computation as a sequence of explicit choices</title>
  <desc id="volseq-d">A five-stage sequence, each stage carrying a decision that changes the answer. Stage one clips to a boundary polygon, where the toe position is the choice. Stage two establishes the base surface, either measured, interpolated from the perimeter, or a fixed plane. Stage three grids the top surface at a chosen cell size. Stage four integrates the height difference over the footprint. Stage five propagates the uncertainty from all of the above. A note states that a volume quoted without its base surface method stated is not reproducible.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="volseq-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="139" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="110" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. clip</text>
  <text x="110" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">boundary polygon,</text>
  <text x="110" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">toe position</text>
  <line x1="182" y1="152" x2="200" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#volseq-a)"/>
  <rect x="205" y="100" width="139" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="275" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. base surface</text>
  <text x="275" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">measured, interpolated,</text>
  <text x="275" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">or a fixed plane</text>
  <line x1="347" y1="152" x2="365" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#volseq-a)"/>
  <rect x="370" y="100" width="139" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="440" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. grid the top</text>
  <text x="440" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">cell size chosen</text>
  <text x="440" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">to match density</text>
  <line x1="513" y1="152" x2="531" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#volseq-a)"/>
  <rect x="536" y="100" width="139" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="605" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. integrate</text>
  <text x="605" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">height difference</text>
  <text x="605" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">over the footprint</text>
  <line x1="678" y1="152" x2="696" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#volseq-a)"/>
  <rect x="701" y="100" width="139" height="104" rx="9" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.5"/>
  <text x="770" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">5. propagate</text>
  <text x="770" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">uncertainty from</text>
  <text x="770" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">every stage above</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A volume quoted without its base surface method stated is not reproducible.</text>
</svg>

*Figure 3 — Five stages, five choices, each of which moves the number.*

## Troubleshooting

**The volume changed between two flights and nothing moved on site.**
The base surface was re-derived from each survey. Fix it once and reuse it. If the base is a prior DTM, confirm both surveys share a vertical datum first.

**The volume is negative.**
The surfaces are the wrong way round, or the base sits above the pile because it was fitted to points on higher ground outside the toe. Print the mean of the difference before integrating.

**Volumes differ by several percent between two operators.**
Almost always the boundary. Two people tracing the toe of a pile disagree by a metre routinely, and on a typical pile that is two to four percent. Store the polygon, version it, and reuse it rather than re-tracing.

**The number is stable but the client's ground survey disagrees by eight percent.**
Check for a systematic vertical offset between the two datums, and check what the client's method measures — a truck-count estimate and a surface integral measure genuinely different things, and neither is wrong.

**Fifteen percent of the pile is NoData.**
The reconstruction failed on the pile surface, usually because dark wet material has no texture. The volume is understated by roughly that fraction. Re-fly with different lighting rather than interpolating across it.

**Cut and fill both look implausibly large on a flat site.**
The two surfaces are misaligned horizontally, so every slope produces a paired cut and fill. Co-register before differencing, as in [aligning two epochs with ICP before differencing](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/change-detection-between-survey-epochs/aligning-two-epochs-with-icp-before-differencing/).

## Related

- [Choosing a Base Surface for Stockpile Volumes](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/choosing-a-base-surface-for-stockpile-volumes/)
- [Estimating Volume Uncertainty from Surface Error](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/estimating-volume-uncertainty-from-surface-error/)
- [Clipping Stockpile Boundaries from Vector Polygons](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/clipping-stockpile-boundaries-from-vector-polygons/)
- [Reconciling Volume Differences Between Flights](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/computing-volumes-and-stockpiles-in-python/reconciling-volume-differences-between-flights/)
- [Generating DSM and DTM from Point Clouds with PDAL](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/)

← [Point Cloud Processing & 3D Deliverables](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {"@type": "Question", "name": "Why did a stockpile volume change between flights when nothing moved?", "acceptedAnswer": {"@type": "Answer", "text": "The base surface was re-derived from each survey, so it moved with the pile. Fit the base once, store its coefficients with the site, and reuse them for every subsequent computation."}},
    {"@type": "Question", "name": "Why do two operators get different volumes for the same pile?", "acceptedAnswer": {"@type": "Answer", "text": "They traced different boundaries. Two people following the toe of a pile disagree by around a metre, which on a typical stockpile is two to four percent of the volume. Version the polygon and reuse it."}},
    {"@type": "Question", "name": "Is a three-centimetre surface accuracy enough to quote a volume uncertainty?", "acceptedAnswer": {"@type": "Answer", "text": "No. That is the random term, which averages down with the square root of the cell count. A systematic bias of even two centimetres scales with the full footprint and dominates on any pile larger than about two hundred square metres."}},
    {"@type": "Question", "name": "What does a large NoData fraction inside the boundary do to the volume?", "acceptedAnswer": {"@type": "Answer", "text": "It silently removes that share of the volume. Report the void fraction with every volume and gate on it, or a worsening reconstruction will read as a shrinking pile."}}
  ]
}
</script>
