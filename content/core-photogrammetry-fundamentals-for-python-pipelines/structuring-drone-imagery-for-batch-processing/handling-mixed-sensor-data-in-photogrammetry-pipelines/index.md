---
title: "Handling Mixed Sensor Data in Photogrammetry Pipelines"
description: "Stop mixed-sensor drone datasets from crashing Structure-from-Motion: validate divergent EXIF intrinsics, harmonize GSD and radiometry, tune cross-sensor matching, and route fallbacks in Python."
slug: handling-mixed-sensor-data-in-photogrammetry-pipelines
type: article
breadcrumb: "Handling Mixed Sensor Data in Photogrammetry Pipelines"
datePublished: 2026-03-22
dateModified: 2026-06-25
---

# Handling Mixed Sensor Data in Photogrammetry Pipelines

You feed a single reconstruction job imagery from two drones — or one drone carrying an RGB, multispectral, and thermal payload — and the run dies during sparse alignment. The log shows `Reconstruction failed`, a sparse cloud that splits into two disconnected components, or a bundle adjuster that bows the model into a dome. The frames look fine in a viewer, so the failure feels random. It is not: the moment imagery from heterogeneous cameras, focal lengths, or staggered flight campaigns enters the same Structure-from-Motion (SfM) solver without explicit harmonization, the geometric and radiometric divergence between sensors breaks feature matching and destabilizes the optimization. This page gives you the intrinsics-consistency gate that catches the problem before ingest, the harmonization steps that make the frames matchable, and a routing layer that isolates a payload rather than letting it poison the whole block. It is the mixed-sensor edge case of [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/), where every frame is gated on its metadata before a job is queued.

## Why mixed sensors break SfM alignment

SfM assumes a consistent pinhole camera model per image group: a stable focal length, a known principal point, and a predictable sensor footprint. When you mix payloads, three of those assumptions break at once. First, focal lengths and sensor dimensions differ between cameras, so a bundle adjuster that refines a single shared intrinsic set is fed contradictory geometry and either diverges or bends the surface into the classic bowl/dome artifact. Second, the cameras fly at different altitudes or carry different lenses, so their ground sampling distance (GSD) diverges — and once the per-pixel scale between two frames differs by more than a few percent, SIFT-class descriptors lose the scale invariance they rely on and matching collapses to a handful of inliers. Third, RGB, thermal, and multispectral sensors record entirely different radiometry, so a descriptor computed on a thermal frame has almost nothing in common with one computed on the RGB frame of the same scene.

The dangerous part is that none of this announces itself. EXIF is frequently incomplete or silently wrong — a missing focal-plane resolution tag, a mislabeled sensor, a focal length that drifts 4% across a "single" camera profile because two firmware revisions reported it differently. Because [batch processing structure](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/) feeds whatever it finds straight into the engine, a single mislabeled payload corrupts camera-pose estimation long before any visible artifact appears. The fix is a deterministic validation gate that groups frames by true camera intrinsics, flags divergence, and refuses to let an inconsistent profile reach the solver. The georeferencing side of the same problem — frames arriving in mismatched coordinate systems — is handled separately by [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

## Minimal reproducible fix

The highest-leverage change is a pre-ingest gate that parses EXIF, groups frames by their real camera profile, and rejects any profile whose focal length, resolution, or derived sensor size is internally inconsistent. Focal length and the focal-plane tags live in the Exif sub-IFD (`0x8769`), not the 0th IFD — reading them from the wrong directory is itself a common source of phantom "missing" intrinsics.

```python
import logging
from pathlib import Path
from PIL import Image

logging.basicConfig(level=logging.INFO, format="[%(levelname)s] %(message)s")

# focal-plane resolution unit tag -> millimetres per unit
_UNIT_MM = {2: 25.4, 3: 10.0, 4: 1.0, 5: 0.001}


def profile_images(image_dir: str, max_focal_variance: float = 0.03) -> dict:
    """Group frames by camera and flag intrinsics that will break bundle adjustment."""
    profiles: dict[str, dict] = {}
    for img_path in Path(image_dir).glob("*.[Jj][Pp][Gg]"):
        with Image.open(img_path) as img:
            exif = img.getexif()
            sub = exif.get_ifd(0x8769)            # Exif sub-IFD holds the real intrinsics
            make = str(exif.get(271, "Unknown")).strip()
            model = str(exif.get(272, "Unknown")).strip()
            focal_mm = float(sub.get(37386, 0))   # FocalLength, already in mm
            width, height = img.size

            unit = _UNIT_MM.get(sub.get(41488, 2), 25.4)
            fp_x, fp_y = float(sub.get(41486, 0)), float(sub.get(41487, 0))
            sensor_w = (width / fp_x) * unit if fp_x else 0.0   # derive sensor size

        key = f"{make}_{model}"
        p = profiles.setdefault(key, {"focal": [], "res": set(), "sensor_w": set()})
        p["focal"].append(focal_mm)
        p["res"].add((width, height))
        p["sensor_w"].add(round(sensor_w, 2))

    for cam, p in profiles.items():
        mean = sum(p["focal"]) / len(p["focal"]) if p["focal"] else 0.0
        var = (max(p["focal"]) - min(p["focal"])) / mean if mean else 0.0
        if var > max_focal_variance:
            logging.warning("%s: focal variance %.2f%% > %.0f%% — lock intrinsics, do not refine",
                            cam, var * 100, max_focal_variance * 100)
        if len(p["res"]) > 1:
            logging.warning("%s: mixed resolutions %s — resample to a common GSD", cam, p["res"])
        if len(p["sensor_w"]) > 1:
            logging.warning("%s: inconsistent sensor width %s — verify calibration sheet", cam, p["sensor_w"])
    return profiles
```

A profile that trips the focal-variance warning must be reconstructed with intrinsics **locked** (refinement disabled) rather than refined per image, and a profile that mixes resolutions must be resampled to a shared GSD before ingest. Both actions are covered next.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="mx-t mx-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mx-t">Two payloads over one site, and the three things that differ</title>
  <desc id="mx-d">Two flight footprints over the same area, one from an RGB payload flown low and one from a multispectral payload flown higher. Three differences are annotated between them: ground sample distance, because the sensors and altitudes differ; spectral response, because the multispectral bands do not overlap the RGB channels; and exposure timing, because the two payloads trigger independently. Each difference is paired with the reconstruction stage it breaks — feature scale for GSD, descriptor similarity for spectral response, and position interpolation for timing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M60,60 H420 V250 H60 Z" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="240" y="88" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">RGB payload · 70 m</text>
  <text x="240" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">GSD 1.9 cm · 3 bands · 1 Hz</text>
  <g fill="var(--primary)">
    <circle cx="110" cy="150" r="3"/><circle cx="150" cy="150" r="3"/><circle cx="190" cy="150" r="3"/><circle cx="230" cy="150" r="3"/><circle cx="270" cy="150" r="3"/><circle cx="310" cy="150" r="3"/><circle cx="350" cy="150" r="3"/>
    <circle cx="110" cy="200" r="3"/><circle cx="150" cy="200" r="3"/><circle cx="190" cy="200" r="3"/><circle cx="230" cy="200" r="3"/><circle cx="270" cy="200" r="3"/><circle cx="310" cy="200" r="3"/><circle cx="350" cy="200" r="3"/>
  </g>
  <text x="240" y="232" text-anchor="middle" font-size="11" fill="var(--muted)">dense exposures, fine texture</text>
  <path d="M470,60 H800 V250 H470 Z" fill="var(--surface-2)" stroke="var(--accent-violet)" stroke-width="1.7"/>
  <text x="635" y="88" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-violet)">Multispectral · 120 m</text>
  <text x="635" y="112" text-anchor="middle" font-size="11.5" fill="var(--text)">GSD 8.1 cm · 5 narrow bands · 0.5 Hz</text>
  <g fill="var(--accent-violet)">
    <circle cx="520" cy="150" r="4"/><circle cx="600" cy="150" r="4"/><circle cx="680" cy="150" r="4"/><circle cx="760" cy="150" r="4"/>
    <circle cx="520" cy="200" r="4"/><circle cx="600" cy="200" r="4"/><circle cx="680" cy="200" r="4"/><circle cx="760" cy="200" r="4"/>
  </g>
  <text x="635" y="232" text-anchor="middle" font-size="11" fill="var(--muted)">sparse exposures, coarse texture</text>
  <g font-size="11.5" fill="var(--text)">
    <text x="430" y="292" text-anchor="middle" font-weight="700">4× GSD ratio → feature scales do not overlap</text>
    <text x="430" y="316" text-anchor="middle" font-weight="700">disjoint spectral bands → descriptors are not comparable</text>
    <text x="430" y="340" text-anchor="middle" font-weight="700">independent triggers → positions must be interpolated, not matched by index</text>
  </g>
  <text x="430" y="368" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Any one of the three alone is manageable; together they are why a naive merged folder simply fails to align.</text>
</svg>

*Figure 2 — Two payloads do not produce one dataset. Each of the three differences breaks a different stage, which is why the fix is a routing decision at ingest rather than a parameter later on.*

## Harmonizing GSD and radiometry across payloads

Once the gate has grouped frames, bring every group onto a common pixel footprint. The target GSD for a frame is set by the capture geometry:

$$\text{GSD}_{\text{cm/px}} = \frac{S_w \cdot H \cdot 100}{f \cdot I_w}$$

where $S_w$ is sensor width (mm), $H$ is flight altitude (m), $f$ is focal length (mm), and $I_w$ is image width (px). When two payloads' computed GSD differ by more than ±5%, resample the coarser imagery to the finer footprint before matching. GDAL handles the resample deterministically:

```bash
# Resample to a unified 2.5 cm/px footprint with tiled, compressed output
gdalwarp -tr 0.025 0.025 -r bilinear -co COMPRESS=LZW -co TILED=YES \
         -co BLOCKXSIZE=256 -co BLOCKYSIZE=256 \
         input_mixed_sensor.tif output_harmonized.tif
```

Radiometry needs its own pass. RGB and thermal frames will never share descriptors directly, so do not try to match across spectra — match within each spectrum and fuse later. Where you must align a thermal or NIR band to RGB for fusion, estimate an affine warp with `cv2.findHomography(..., cv2.RANSAC, maxIters=5000)` on co-registered control points rather than relying on the SfM solver to bridge the gap. The working thresholds:

- GSD: `abs(gsd_current - gsd_target) / gsd_target > 0.05` triggers a resample.
- Radiometric offset within a spectrum: a mean channel delta above ~15 DN warrants histogram matching before extraction.
- Cross-spectrum alignment: affine homography on shared control points, never direct descriptor matching.

## Tuning cross-sensor feature matching and bundle adjustment

Even after harmonization, descriptors carry more noise across sensors than within one. The [feature detection stage](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/) needs a higher noise floor and a relaxed ratio, and the solver must not refine focal length when EXIF variance is high. These COLMAP flags hold a mixed block together:

| Parameter | Flag | Recommended value | Rationale |
|-----------|------|-------------------|-----------|
| Feature detection threshold | `--SiftExtraction.peak_threshold` | `0.003` | Suppresses sensor noise in thermal/multispectral bands |
| Max feature count | `--SiftExtraction.max_num_features` | `12000` | Caps memory on high-res mixed datasets |
| Matching ratio | `--SiftMatching.max_ratio` | `0.85` | Relaxed from 0.80 to absorb cross-sensor descriptor drift |
| Geometric verification | `--Mapper.filter_max_reproj_error` | `4.0` | Tolerates parallax from mixed-altitude flights |
| Focal-length refinement | `--Mapper.ba_refine_focal_length` | `0` | Lock intrinsics when EXIF focal variance exceeds 3% |

Driving COLMAP through its CLI keeps the flags identical to the table above and avoids `pycolmap` option objects whose names change between releases:

```python
import subprocess
from pathlib import Path

def run_locked_sfm(image_dir: str) -> None:
    """Run COLMAP sparse reconstruction with locked intrinsics for mixed-sensor stability."""
    image_path = Path(image_dir)
    db_path = image_path / "database.db"
    sparse_path = image_path / "sparse"
    sparse_path.mkdir(exist_ok=True)

    subprocess.run([
        "colmap", "feature_extractor",
        "--database_path", str(db_path),
        "--image_path", str(image_path),
        "--SiftExtraction.peak_threshold", "0.003",
        "--SiftExtraction.max_num_features", "12000",
    ], check=True)

    subprocess.run([
        "colmap", "exhaustive_matcher",
        "--database_path", str(db_path),
        "--SiftMatching.max_ratio", "0.85",
    ], check=True)

    subprocess.run([
        "colmap", "mapper",
        "--database_path", str(db_path),
        "--image_path", str(image_path),
        "--output_path", str(sparse_path),
        "--Mapper.ba_refine_focal_length", "0",
        "--Mapper.filter_max_reproj_error", "4.0",
    ], check=True)
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="rt2-t rt2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rt2-t">Routing mixed payloads: reconstruct separately, then co-register</title>
  <desc id="rt2-d">A pipeline that splits at ingest. Frames are classified by camera make, model and band count into an RGB group and a multispectral group. Each group runs its own reconstruction with its own camera model, producing two independent products. The two are then co-registered through shared ground control rather than through shared features, because their descriptors are not comparable. A rejected alternative is drawn below and crossed through: throwing both groups into one reconstruction, which forces a single camera model onto two different sensors.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="rt2-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="40" y="106" width="170" height="66" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="125" y="134" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">classify at ingest</text>
  <text x="125" y="156" text-anchor="middle" font-size="11" fill="var(--muted)">make · model · band count</text>
  <line x1="214" y1="124" x2="266" y2="86" stroke="currentColor" stroke-width="1.5" marker-end="url(#rt2-a)"/>
  <line x1="214" y1="154" x2="266" y2="192" stroke="currentColor" stroke-width="1.5" marker-end="url(#rt2-a)"/>
  <rect x="270" y="52" width="200" height="66" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="370" y="80" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">RGB reconstruction</text>
  <text x="370" y="102" text-anchor="middle" font-size="11" fill="var(--muted)">its own camera model</text>
  <rect x="270" y="160" width="200" height="66" rx="9" fill="var(--surface-2)" stroke="var(--accent-violet)" stroke-width="1.6"/>
  <text x="370" y="188" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">multispectral run</text>
  <text x="370" y="210" text-anchor="middle" font-size="11" fill="var(--muted)">its own camera model</text>
  <line x1="474" y1="86" x2="530" y2="124" stroke="currentColor" stroke-width="1.5" marker-end="url(#rt2-a)"/>
  <line x1="474" y1="192" x2="530" y2="154" stroke="currentColor" stroke-width="1.5" marker-end="url(#rt2-a)"/>
  <rect x="534" y="106" width="280" height="66" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="674" y="134" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">co-register on ground control</text>
  <text x="674" y="156" text-anchor="middle" font-size="11" fill="var(--muted)">shared coordinates, not shared features</text>
  <rect x="120" y="256" width="620" height="70" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6" stroke-dasharray="6 4"/>
  <text x="430" y="284" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">rejected: one folder, one reconstruction</text>
  <text x="430" y="308" text-anchor="middle" font-size="11.5" fill="var(--text)">forces a single camera model onto two sensors — the fit absorbs the difference as distortion</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Co-registering finished products is boring and reliable; matching across payloads is neither.</text>
</svg>

*Figure 3 — The routing decision belongs at ingest, where the metadata that distinguishes the payloads is still present. Downstream, both groups look like anonymous frames and the distinction cannot be recovered.*

## Deterministic fallback routing

A mixed block will sometimes refuse to register no matter how the matcher is tuned, and an automated run must degrade gracefully instead of aborting. Route on the alignment report: when inlier counts or reprojection error breach their bounds, fall back to sequential pairwise alignment with ground control point injection, and if that still fails, isolate the offending payload and process it on its own rather than letting it fragment the whole reconstruction.

<svg viewBox="0 0 760 540" role="img" aria-label="PipelineRouter fallback decision tree. A cross-sensor match report carrying inlier count, reprojection error, and track length feeds the first gate: are inliers at least 30 and mean reprojection error at most 2.0 pixels? If yes, the block proceeds to dense bundle adjustment. If no, the router falls back to sequential pairwise alignment with ground control point injection, then asks whether the block recovered. If recovered, it proceeds to dense bundle adjustment; if not, the offending payload is isolated for separate processing so it cannot fragment the whole reconstruction." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>PipelineRouter deterministic fallback routing for a mixed-sensor block</title>
  <desc>The cross-sensor match report enters a gate on inlier count and reprojection error. Passing blocks proceed to dense bundle adjustment. Failing blocks degrade to sequential pairwise alignment with GCP injection; if that recovers they rejoin dense reconstruction, otherwise the payload is isolated for separate processing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="540" fill="var(--surface)"/>
  <defs>
    <marker id="msr-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.55" marker-end="url(#msr-arrow)">
    <path d="M230,82 L230,110"/>
    <path d="M230,206 L230,244"/>
    <path d="M230,306 L230,336"/>
    <path d="M230,432 L230,468"/>
    <path d="M322,158 L603,158 L603,298"/>
    <path d="M322,384 L603,384 L603,374"/>
  </g>
  <text x="244" y="230" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">no</text>
  <text x="400" y="150" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">yes</text>
  <text x="244" y="456" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">no</text>
  <text x="400" y="376" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">yes</text>
  <!-- match report -->
  <rect x="80" y="28" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="230" y="50" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Cross-sensor match report</text>
  <text x="230" y="69" text-anchor="middle" font-size="11.5" fill="var(--muted)">inliers · reproj error · track length</text>
  <!-- gate 1 -->
  <polygon points="230,110 322,158 230,206 138,158" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="230" y="153" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--text)">inliers ≥ 30 &amp;</text>
  <text x="230" y="170" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--text)">reproj ≤ 2.0 px?</text>
  <!-- fallback -->
  <rect x="80" y="246" width="300" height="60" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="230" y="270" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Fallback: sequential pairwise</text>
  <text x="230" y="289" text-anchor="middle" font-size="11.5" fill="var(--muted)">alignment + GCP injection</text>
  <!-- gate 2 -->
  <polygon points="230,336 322,384 230,432 138,384" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="230" y="389" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--text)">Recovered?</text>
  <!-- isolate -->
  <rect x="80" y="468" width="300" height="54" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <text x="230" y="490" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Isolate payload</text>
  <text x="230" y="509" text-anchor="middle" font-size="11.5" fill="var(--muted)">for separate processing</text>
  <!-- proceed -->
  <rect x="478" y="300" width="250" height="74" rx="10" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="603" y="332" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Proceed to dense</text>
  <text x="603" y="351" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">bundle adjustment</text>
  <text x="603" y="368" text-anchor="middle" font-size="11" fill="var(--muted)">single connected component</text>
</svg>

*Figure 1 — `PipelineRouter` decision logic: alignment proceeds only when inlier counts and reprojection error stay within bounds; otherwise the controller degrades to pairwise alignment, GCP injection, or payload isolation.*

```python
class PipelineRouter:
    def __init__(self, min_inliers: int = 30, max_reproj_error: float = 2.0):
        self.min_inliers = min_inliers
        self.max_reproj_error = max_reproj_error

    def evaluate_alignment(self, match_report: dict) -> str:
        inliers = match_report.get("num_inliers", 0)
        mean_error = match_report.get("mean_reproj_error", 0.0)
        if inliers < self.min_inliers or mean_error > self.max_reproj_error:
            logging.warning("Alignment threshold breached; routing to fallback strategy.")
            return "fallback_pairwise"
        return "proceed_bundle_adjustment"

    def execute_fallback(self, strategy: str, image_subset: list) -> None:
        if strategy == "fallback_pairwise":
            logging.info("Sequential pairwise alignment with GCP injection on %d frames.", len(image_subset))
            # e.g. cv2.estimateAffinePartial2D, or OpenDroneMap --force-gcp
        elif strategy == "proceed_bundle_adjustment":
            logging.info("Proceeding to dense reconstruction.")
```

## Edge-case matrix

The validation gate must handle malformed metadata, not just the happy path. These are the input variants that recur in real mixed-sensor blocks and the behavior the gate should enforce:

| Input variant | Symptom | Expected handling |
|---|---|---|
| Missing focal-plane tags (41486/41487) | `sensor_w == 0.0` | Skip sensor-size check; fall back to a calibration-sheet lookup keyed on make/model |
| Focal length read from 0th IFD instead of sub-IFD | `focal_mm == 0` for a valid camera | Read tag 37386 from `get_ifd(0x8769)`, never the top-level IFD |
| Same model, two firmware focal reports | focal variance 3–5% within one key | Trip the warning; reconstruct with `ba_refine_focal_length=0` |
| Two payloads sharing make/model but different lenses | grouped as one profile, bimodal focal set | Split the profile on focal-length clustering before reconstruction |
| Thermal frames matched against RGB | near-zero inliers, disconnected components | Match within spectrum only; align cross-spectrum via affine homography |
| Mixed resolutions in one profile | descriptor scale mismatch, low inlier ratio | Resample to a shared GSD before extraction |

## Verifying the fix

Re-run the affected directory through the gate and assert that every camera profile is internally consistent before any job is queued. Turning the warnings into a hard assertion converts a silent reconstruction failure into a fast, local error:

```python
def assert_profiles_consistent(image_dir: str, max_focal_variance: float = 0.03) -> bool:
    profiles = profile_images(image_dir, max_focal_variance)
    for cam, p in profiles.items():
        mean = sum(p["focal"]) / len(p["focal"]) if p["focal"] else 0.0
        var = (max(p["focal"]) - min(p["focal"])) / mean if mean else 0.0
        assert var <= max_focal_variance, f"{cam}: focal variance {var:.2%} — lock intrinsics or split profile"
        assert len(p["res"]) == 1, f"{cam}: mixed resolutions {p['res']} — resample before ingest"
        assert len(p["sensor_w"]) == 1, f"{cam}: inconsistent sensor width {p['sensor_w']}"
    logging.info("All %d camera profile(s) consistent — safe to queue.", len(profiles))
    return True

# Expect: one clean profile per distinct camera, and no AssertionError.
```

If the assertion passes and the reconstruction that previously fragmented now registers as a single connected component, the metadata divergence was the fix.

## When to escalate

This page fixes per-sensor intrinsics, harmonization, and routing. Escalate when the failure is no longer about which sensor produced the frame:

- **Profiles are consistent but the model still bows or diverges.** The problem has moved into the optimization itself — tune the solver as covered in [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/) rather than retuning the gate.
- **Fallback routing keeps choosing GCP injection.** If pairwise alignment only succeeds with control points, the block needs a real ground-control workflow before reconstruction; wire it through [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) and its `--force-gcp` path.
- **Every payload reconstructs alone but they will not georeference together.** The remaining divergence is spatial-reference, not sensor — resolve it with [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/) before fusing the outputs.

## Related

- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)
- [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)

← [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Handling Mixed Sensor Data in Photogrammetry Pipelines",
  "description": "Prevent mixed-sensor drone datasets from breaking Structure-from-Motion by validating divergent EXIF intrinsics, harmonizing GSD and radiometry, tuning cross-sensor matching, and routing fallbacks in Python.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Gate frames on camera intrinsics before ingest",
      "text": "Parse EXIF from the sub-IFD, group frames by make/model, and flag any profile whose focal length, resolution, or derived sensor size is internally inconsistent."
    },
    {
      "@type": "HowToStep",
      "name": "Harmonize GSD and radiometry across payloads",
      "text": "Resample imagery to a common ground sample distance when GSD differs by more than five percent, and match within each spectrum rather than across RGB, thermal, and multispectral bands."
    },
    {
      "@type": "HowToStep",
      "name": "Tune cross-sensor matching and lock intrinsics",
      "text": "Lower the SIFT peak threshold, relax the matching ratio to 0.85, and disable focal-length refinement in COLMAP when EXIF focal variance exceeds three percent."
    },
    {
      "@type": "HowToStep",
      "name": "Route fallbacks deterministically",
      "text": "When inlier counts or reprojection error breach their bounds, fall back to pairwise alignment with GCP injection, and isolate a problematic payload for separate processing if it still fails."
    },
    {
      "@type": "HowToStep",
      "name": "Verify profile consistency",
      "text": "Assert that every camera profile is internally consistent and that the previously fragmented reconstruction now registers as a single connected component."
    }
  ]
}
</script>
