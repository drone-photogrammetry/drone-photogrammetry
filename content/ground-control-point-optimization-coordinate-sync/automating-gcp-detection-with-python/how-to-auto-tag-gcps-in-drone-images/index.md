---
title: "How to Auto-Tag GCPs in Drone Images"
description: "Replace manual centroid clicking with a deterministic, memory-bounded Python routine that detects AprilTag/ArUco ground control points in UAV frames, refines them to subpixel precision, and writes a CRS-correct marker table."
slug: how-to-auto-tag-gcps-in-drone-images
type: article
breadcrumb: "Auto-Tag GCPs"
datePublished: 2026-03-04
dateModified: 2026-06-25
---

# How to Auto-Tag GCPs in Drone Images

You opened a folder of 600 flight frames and started clicking the centre of every black-and-white target by hand — and three problems showed up immediately: the work is slow, two operators place the same marker two pixels apart, and when the orthomosaic comes back warped you have no audit trail to explain why. The symptom is almost always the same: marker pixel coordinates that drift by a few pixels per frame, which the bundle adjuster turns into centimetres of horizontal error across the block. This page solves exactly that task — turning a directory of georeferenced drone images into a repeatable, subpixel-accurate ground control point (GCP) table — with a single focused Python routine. It is the hands-on companion to [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/), and it feeds the broader [ground control point optimization and coordinate sync](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/) workflow that anchors imagery to surveyed ground truth.

## Why manual and naive tagging drift

Three mechanics make hand-tagging unreliable, and each one has a programmatic fix.

**Integer-pixel centroids are not survey-grade.** A human click — or a contour's integer moment — lands on a whole pixel. At a typical 2.5 cm ground sample distance, a one-pixel placement error is already 2.5 cm of horizontal control error before triangulation even starts. Survey deliverables need the centroid resolved *between* pixels.

**Full-frame loading is non-deterministic under memory pressure.** A naive `cv2.imread()` of a 4K (or stitched multi-gigapixel) frame can exhaust RAM mid-batch, and an OOM kill part-way through a 600-frame run leaves a half-written manifest. Streaming fixed tiles keeps the working set bounded and the run reproducible.

**CRS ambiguity silently biases the whole network.** Pixel coordinates mean nothing until they are lifted into a projected frame. If the image CRS and the target CRS disagree on datum (NAD83 vs. WGS84 is the classic trap), an untransformed coordinate is off by sub-metre amounts that no later weighting can unwind — the same hazard handled in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

The fix for all three is a deterministic detector: match a known marker pattern, refine its centroid below the pixel grid, and transform it through a datum-aware pipeline — never a stochastic neural detector that can return slightly different coordinates on identical input.

<svg viewBox="0 0 920 312" role="img" aria-labelledby="autotag-title autotag-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:820px;margin:0 auto;font-family:inherit">
  <title id="autotag-title">Auto-tagging data flow from frame folder to GCP manifest</title>
  <desc id="autotag-desc">A six-stage left-to-right then right-to-left snake diagram. Stage one is a folder of georeferenced GeoTIFF frames. It flows into stage two, a windowed tile read with rasterio in 2048-pixel tiles, marked bounded RAM because only one tile is resident at a time. That flows into stage three, marker detection with OpenCV using AprilTag or ArUco dictionaries. The flow turns downward into stage four, subpixel refinement with cv2.cornerSubPix, marked plus or minus 0.25 pixels. That flows left into stage five, the pixel-to-world transform with a datum-aware pyproj Transformer. That flows left into stage six, the GCP manifest CSV holding marker id, pixel coordinates and world coordinates.</desc>
  <rect class="svg-canvas" x="0" y="0" width="920" height="312" fill="var(--surface)"/>
  <defs>
    <marker id="autotag-arw" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <!-- Row 1 -->
  <rect x="20" y="20" width="270" height="96" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="155" y="60" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">1 · Frame folder</text>
  <text x="155" y="82" text-anchor="middle" font-size="12" fill="currentColor">georeferenced .tif batch</text>
  <rect x="325" y="20" width="270" height="96" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="460" y="54" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">2 · Windowed tile read</text>
  <text x="460" y="76" text-anchor="middle" font-size="12" fill="currentColor">rasterio · 2048 px tile</text>
  <rect x="402" y="86" width="116" height="22" rx="11" fill="none" stroke="var(--accent-green)" stroke-width="1.4"/>
  <text x="460" y="101" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">bounded RAM</text>
  <rect x="630" y="20" width="270" height="96" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="765" y="60" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">3 · Detect markers</text>
  <text x="765" y="82" text-anchor="middle" font-size="12" fill="currentColor">OpenCV · AprilTag / ArUco</text>
  <!-- Row 1 arrows -->
  <line x1="290" y1="68" x2="325" y2="68" stroke="currentColor" stroke-width="1.6" marker-end="url(#autotag-arw)"/>
  <line x1="595" y1="68" x2="630" y2="68" stroke="currentColor" stroke-width="1.6" marker-end="url(#autotag-arw)"/>
  <!-- Turn down -->
  <line x1="765" y1="116" x2="765" y2="196" stroke="currentColor" stroke-width="1.6" marker-end="url(#autotag-arw)"/>
  <!-- Row 2 -->
  <rect x="630" y="196" width="270" height="96" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="765" y="230" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">4 · Subpixel refine</text>
  <text x="765" y="252" text-anchor="middle" font-size="12" fill="currentColor">cv2.cornerSubPix</text>
  <rect x="715" y="262" width="100" height="22" rx="11" fill="none" stroke="var(--accent-green)" stroke-width="1.4"/>
  <text x="765" y="277" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">±0.25 px</text>
  <rect x="325" y="196" width="270" height="96" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="460" y="240" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">5 · Pixel → world</text>
  <text x="460" y="262" text-anchor="middle" font-size="12" fill="currentColor">pyproj · datum-aware</text>
  <rect x="20" y="196" width="270" height="96" rx="10" fill="var(--primary-050)" stroke="var(--primary-100)" stroke-width="1.5"/>
  <text x="155" y="240" text-anchor="middle" font-size="15" font-weight="650" fill="currentColor">6 · GCP manifest</text>
  <text x="155" y="262" text-anchor="middle" font-size="12" fill="currentColor">CSV · id · px · world</text>
  <!-- Row 2 arrows (leftward) -->
  <line x1="630" y1="244" x2="595" y2="244" stroke="currentColor" stroke-width="1.6" marker-end="url(#autotag-arw)"/>
  <line x1="325" y1="244" x2="290" y2="244" stroke="currentColor" stroke-width="1.6" marker-end="url(#autotag-arw)"/>
</svg>

<svg viewBox="0 0 860 380" role="img" aria-labelledby="prj-t prj-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="prj-t">Predicting where a control point should appear before searching for it</title>
  <desc id="prj-d">A projection chain used to narrow the search. The surveyed ground coordinate is transformed into the camera frame using the approximate exterior orientation from the flight log and the intrinsic matrix, giving a predicted pixel position. A search window of fixed radius is opened around that prediction, and template matching runs only inside it. Beside the chain, the cost comparison is given: searching a full twenty-megapixel frame versus searching a two-hundred-pixel window is four orders of magnitude less work, and it also removes almost every opportunity for a false match elsewhere in the frame.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="pr-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="50" y="54" width="190" height="70" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="145" y="82" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">surveyed ground XYZ</text>
  <text x="145" y="104" text-anchor="middle" font-size="11.5" fill="var(--text)">in the project CRS</text>
  <line x1="244" y1="89" x2="290" y2="89" stroke="currentColor" stroke-width="1.6" marker-end="url(#pr-a)"/>
  <rect x="294" y="54" width="190" height="70" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="389" y="82" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">exterior orientation</text>
  <text x="389" y="104" text-anchor="middle" font-size="11.5" fill="var(--text)">approximate, from the log</text>
  <line x1="488" y1="89" x2="534" y2="89" stroke="currentColor" stroke-width="1.6" marker-end="url(#pr-a)"/>
  <rect x="538" y="54" width="190" height="70" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="633" y="82" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">predicted pixel (u, v)</text>
  <text x="633" y="104" text-anchor="middle" font-size="11.5" fill="var(--text)">good to tens of pixels</text>
  <path d="M180,170 H700 V320 H180 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="440" y="152" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">full frame — 5472 × 3648</text>
  <rect x="400" y="216" width="90" height="70" rx="4" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.8"/>
  <circle cx="445" cy="251" r="4" fill="var(--accent-green)"/>
  <text x="445" y="306" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--primary-700)">200 px search window</text>
  <text x="430" y="352" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Four orders of magnitude less correlation work — and almost no chance of matching clutter elsewhere in the frame.</text>
</svg>

*Figure 2 — Auto-tagging is a search problem only if you decline the information you already have. The flight log narrows a twenty-megapixel frame to a window a few hundred pixels wide.*

## Minimal reproducible solution

The routine below takes one georeferenced frame and a target EPSG code, streams it in 2048-pixel tiles so only one tile is ever resident in RAM, detects AprilTag/ArUco fiducials, refines each centroid with `cv2.cornerSubPix`, and emits a CRS-correct row per marker. It is intentionally tight; wire it into a directory loop for production, or use the full audit-logging version on the parent page.

```python
#!/usr/bin/env python3
"""auto_tag_gcps.py — tag AprilTag/ArUco GCPs in one georeferenced frame."""
import csv
import sys
from pathlib import Path

import cv2
import numpy as np
import rasterio
from rasterio.windows import Window
from pyproj import Transformer

TILE = 2048  # stream the frame in fixed tiles; never load it whole

def make_detector():
    params = cv2.aruco.DetectorParameters()
    params.minMarkerPerimeterRate = 0.02   # ignore targets smaller than 2% of the tile
    params.maxMarkerPerimeterRate = 0.50   # ignore blobs larger than half the tile
    dictionary = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_APRILTAG_36h11)
    return cv2.aruco.ArucoDetector(dictionary, params)

def auto_tag(path: Path, target_crs: str) -> list[dict]:
    det, rows = make_detector(), []
    crit = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 1e-3)
    with rasterio.open(path) as src:
        bands = [1, 2, 3] if src.count >= 3 else [1]
        to_world = Transformer.from_crs(src.crs, target_crs, always_xy=True)
        for y in range(0, src.height, TILE):
            for x in range(0, src.width, TILE):
                win = Window(x, y, min(TILE, src.width - x), min(TILE, src.height - y))
                tile = src.read(bands, window=win)              # only this tile in RAM
                gray = (cv2.cvtColor(tile[:3].transpose(1, 2, 0), cv2.COLOR_RGB2GRAY)
                        if tile.shape[0] >= 3 else tile[0])
                if gray.dtype != np.uint8:                      # 16-bit multispectral -> 8-bit
                    gray = cv2.normalize(gray, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
                corners, ids, _ = det.detectMarkers(gray)
                if ids is None:
                    continue
                for marker, mid in zip(corners, ids.ravel()):
                    c = marker.reshape(-1, 2).mean(axis=0).astype(np.float32)[None, None]
                    rx, ry = cv2.cornerSubPix(gray, c, (15, 15), (-1, -1), crit)[0, 0]
                    px, py = float(rx) + x, float(ry) + y        # tile-local -> frame pixel
                    wx, wy = to_world.transform(*(src.transform * (px, py)))
                    rows.append({"image": path.name, "id": int(mid),
                                 "px_x": px, "px_y": py, "world_x": wx, "world_y": wy})
    return rows

if __name__ == "__main__":
    out = auto_tag(Path(sys.argv[1]), sys.argv[2])               # frame.tif  EPSG:32610
    writer = csv.DictWriter(sys.stdout,
                            fieldnames=["image", "id", "px_x", "px_y", "world_x", "world_y"])
    writer.writeheader()
    writer.writerows(out)
```

Run it against a single frame and inspect the manifest on stdout:

```bash
python auto_tag_gcps.py ./raw_flight_data/DJI_0042.tif EPSG:32610
```

Two design choices carry the accuracy budget. First, `cv2.cornerSubPix` with a 15×15 search window and termination criteria `(EPS + MAX_ITER, 30, 1e-3)` walks each integer centroid to the gradient minimum, holding localization to roughly ±0.25 px under clean lighting. Second, the pixel-to-world step chains `rasterio`'s affine transform with a single `pyproj.Transformer`, so the datum conversion happens in one datum-aware hop instead of drifting through chained GDAL calls — the same discipline detailed in [coordinate transformation workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/).

If your targets are printed crosshairs or solid circles rather than coded fiducials, swap `detectMarkers` for a contour gate: keep candidate contours whose area falls in a sane band and whose circularity $C = \dfrac{4\pi A}{P^{2}}$ (computed from contour area $A$ and perimeter $P$, where $C = 1$ is a perfect circle) exceeds 0.85, then push their moment centroids through the same `cornerSubPix` refinement.

## Edge-case matrix

Real flight folders are never clean. The table below lists the input variants that break a first draft and the handling the routine above already encodes — or the one-line change that adds it.

| Input variant | Symptom if unhandled | Expected handling |
|---|---|---|
| 16-bit multispectral frame | `cornerSubPix` / `detectMarkers` raise on non-8-bit input | `cv2.normalize(...).astype(np.uint8)` collapses to 8-bit grayscale before detection |
| NIR/SWIR extra bands | Detection runs on the wrong channel, finds nothing | `bands = [1, 2, 3]` isolates visible RGB before conversion |
| Target straddles a tile seam | Marker is split, dropped or double-counted | Use the audit version's overlapping windows; for the minimal script, enlarge `TILE` past the target footprint |
| Image CRS ≠ target CRS | World coords off by sub-metre datum shift | `Transformer.from_crs(src.crs, target_crs)` performs the datum-aware hop; abort if `src.crs is None` |
| Frame with no markers | Empty rows, easy to mistake for a crash | `if ids is None: continue` skips cleanly; the manifest simply gains no rows for that frame |
| Motion blur / vibration | Valid targets rejected as too small | Lower `minMarkerPerimeterRate` to ~0.015 and raise `adaptiveThreshWinSizeMin` to 7 |
| Low-altitude false positives | Spurious markers near GSD limit | Raise `maxMarkerPerimeterRate` filtering and tighten `minMarkerPerimeterRate` toward 0.08 |

<svg viewBox="0 0 860 360" role="img" aria-labelledby="obs-t obs-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="obs-t">One control point, many observations, and the outlier among them</title>
  <desc id="obs-d">A single ground control point observed in seven photographs. Six observations agree to within a pixel when reprojected against the current solution; the seventh is displaced by tens of pixels, having matched a similar-looking feature nearby. A per-observation residual plot shows six points clustered near zero and one far out. The correct handling is to drop the single observation, not the control point: removing the whole point discards six good measurements and weakens the block, while keeping it drags the solution.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">seven images see the same target</text>
  <g fill="none" stroke="var(--border-strong)" stroke-width="1.4">
    <path d="M60,70 H150 V134 H60 Z"/><path d="M170,70 H260 V134 H170 Z"/><path d="M280,70 H370 V134 H280 Z"/>
    <path d="M60,152 H150 V216 H60 Z"/><path d="M170,152 H260 V216 H170 Z"/><path d="M280,152 H370 V216 H280 Z"/>
    <path d="M170,234 H260 V298 H170 Z"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="105" cy="102" r="4"/><circle cx="215" cy="102" r="4"/><circle cx="325" cy="102" r="4"/>
    <circle cx="105" cy="184" r="4"/><circle cx="215" cy="184" r="4"/><circle cx="325" cy="184" r="4"/>
  </g>
  <circle cx="240" cy="278" r="4" fill="var(--accent-red)"/>
  <text x="215" y="322" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">one observation matched a lookalike nearby</text>
  <text x="640" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">per-observation residual</text>
  <line x1="480" y1="80" x2="480" y2="250" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="480" y1="250" x2="810" y2="250" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g fill="var(--accent-green)">
    <circle cx="520" cy="238" r="5"/><circle cx="560" cy="242" r="5"/><circle cx="600" cy="236" r="5"/>
    <circle cx="640" cy="244" r="5"/><circle cx="680" cy="238" r="5"/><circle cx="720" cy="240" r="5"/>
  </g>
  <circle cx="770" cy="110" r="6" fill="var(--accent-red)"/>
  <text x="770" y="94" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">42 px</text>
  <text x="640" y="278" text-anchor="middle" font-size="11.5" fill="var(--text)">six within a pixel, one far out</text>
  <text x="430" y="342" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Drop the observation, not the point — removing the point discards six good measurements and weakens the block.</text>
</svg>

*Figure 3 — Auto-tagging produces observations, and outliers live at the observation level. Reports that reject whole control points on a single bad tag steadily strip a survey of the control it actually measured.*

## Verify the fix worked

Before the manifest reaches bundle adjustment, assert the two properties that actually matter — that the world coordinates landed inside the project bounds, and that no duplicate marker IDs slipped in from overlapping detections:

```python
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

def verify(rows: list[dict], bounds: tuple[float, float, float, float]) -> None:
    minx, miny, maxx, maxy = bounds
    assert rows, "no GCPs detected — check marker dictionary and band selection"
    ids = [r["id"] for r in rows]
    assert len(ids) == len(set(ids)), f"duplicate marker IDs: {ids}"
    for r in rows:
        assert minx <= r["world_x"] <= maxx and miny <= r["world_y"] <= maxy, \
            f"GCP {r['id']} at ({r['world_x']:.2f}, {r['world_y']:.2f}) is outside project bounds"
    logging.info("verified %d GCPs, all inside bounds, IDs unique", len(rows))

# verify(out, bounds=(500000, 4180000, 501000, 4181000))  # project AOI in EPSG:32610
```

A clean run logs the GCP count and exits silently; any failed assertion names the offending marker so you can pull the source frame instead of chasing the error through the orthomosaic later.

## When to escalate

This single-frame routine is deliberately narrow. Move up to the parent workflow when:

- **You need per-marker residuals and an audit log**, not just coordinates — accuracy budgeting and outlier policy belong to [setting accuracy thresholds for survey projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/).
- **Targets routinely straddle tile boundaries or the batch exceeds one folder** — the overlapping-window reader and concurrent batch structure live in [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/), built on the same windowed I/O used when [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/).
- **The orthomosaic warps despite a clean tag pass** — that is a residual-distribution problem, handled in [distributing GCP errors across orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/), not a detection problem.

## Related

- [Automating GCP Detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/)
- [Coordinate Transformation Workflows in PyProj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/)
- [Setting Accuracy Thresholds for Survey Projects](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/setting-accuracy-thresholds-for-survey-projects/)
- [Distributing GCP Errors Across Orthomosaics](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/distributing-gcp-errors-across-orthomosaics/)

← [Automating GCP Detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "How to Auto-Tag GCPs in Drone Images",
  "description": "Detect AprilTag/ArUco ground control points in georeferenced UAV frames, refine them to subpixel precision, and export a CRS-correct marker table with a memory-bounded Python routine.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Stream the frame in bounded tiles",
      "text": "Open each georeferenced image with rasterio and read it in fixed 2048-pixel windows so only one tile is resident in RAM at a time."
    },
    {
      "@type": "HowToStep",
      "name": "Normalise to 8-bit grayscale",
      "text": "Isolate the visible RGB bands and normalise 16-bit multispectral tiles to an 8-bit single channel that detectMarkers and cornerSubPix accept."
    },
    {
      "@type": "HowToStep",
      "name": "Detect and refine markers",
      "text": "Detect AprilTag/ArUco fiducials deterministically, then refine each centroid with cv2.cornerSubPix to roughly a quarter-pixel."
    },
    {
      "@type": "HowToStep",
      "name": "Transform pixels to world coordinates",
      "text": "Chain the rasterio affine transform with a single pyproj Transformer to lift refined pixel coordinates into the target CRS without datum drift."
    },
    {
      "@type": "HowToStep",
      "name": "Write and verify the manifest",
      "text": "Emit one CSV row per marker and assert that every world coordinate falls inside the project bounds and that marker IDs are unique."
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
      "name": "Why are my auto-tagged GCPs a few pixels off between operators or runs?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Integer-pixel centroids — from a human click or a raw contour moment — are not survey-grade. Pass every candidate through cv2.cornerSubPix with a 15x15 window so the centroid is resolved between pixels to about a quarter of a pixel, which removes the run-to-run drift."
      }
    },
    {
      "@type": "Question",
      "name": "The script raises an error on multispectral imagery. What is wrong?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "detectMarkers and cornerSubPix require an 8-bit single-channel image, but multispectral frames are 16-bit and carry extra NIR/SWIR bands. Select the visible RGB bands and run cv2.normalize(...).astype(np.uint8) before detection."
      }
    },
    {
      "@type": "Question",
      "name": "Detection finds nothing on a frame I know contains targets. What should I check?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Confirm the marker dictionary matches the printed targets (for example DICT_APRILTAG_36h11) and that minMarkerPerimeterRate is not rejecting them. On blurred or high-altitude frames lower minMarkerPerimeterRate toward 0.015 and raise adaptiveThreshWinSizeMin."
      }
    },
    {
      "@type": "Question",
      "name": "My world coordinates are off by less than a metre even though detection looks fine. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The image CRS and the target CRS disagree on datum — NAD83 versus WGS84 is the classic case. Always build a pyproj Transformer from src.crs to the target EPSG so the datum-aware transform runs, and abort if src.crs is None."
      }
    }
  ]
}
</script>
