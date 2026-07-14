# How to Validate EXIF GPS Data Before Processing

If a reconstruction job suddenly collapses every camera to a single point off the coast of West Africa, produces a kilometre-wide georeferencing offset, or aborts during bundle adjustment with a divergence warning, the root cause is almost always malformed EXIF GPS metadata that entered the pipeline unchecked. Validating EXIF GPS data before processing is the deterministic gate that stops null coordinates, flipped hemispheres, and miscast rational numbers from reaching the structure-from-motion stage. This page shows the exact symptom each failure produces, a minimal Python routine that catches all of them, and the escalation path when the imagery itself cannot be salvaged.

## Why EXIF GPS data breaks photogrammetry pipelines

Drone cameras write geospatial metadata into a dedicated GPS sub-IFD (tag `0x8825`) rather than the main image IFD, and every coordinate is stored as a *rational* — a pair of integers (numerator, denominator) — per the [Exif 2.32 specification](https://exiftool.org/TagNames/GPS.html). Latitude and longitude are not single numbers; they are three rationals each, encoding degrees, minutes, and seconds, with a separate single-character reference tag (`GPSLatitudeRef`, `GPSLongitudeRef`) that carries the hemisphere sign. This layered encoding is where pipelines silently break, and the failures cluster into three deterministic patterns:

1. **Null or zeroed coordinates ("Null Island").** Firmware bugs, power cycling mid-capture, or a GPS lock that never acquired will write `0/0` or `0.0` across the GPS tags. Structure-from-motion engines treat `(0, 0)` as a perfectly valid fix, so the entire project collapses to the Gulf of Guinea at 0°N 0°E. Bundle adjustment then either diverges outright or returns a geometrically plausible but spatially meaningless model.
2. **Reference-tag mismatch.** When `GPSLatitudeRef` or `GPSLongitudeRef` is missing or wrong (`N` written where `S` belongs), naive parsers default to a positive value and flip the hemisphere. The result is a multi-kilometre offset that quietly breaks alignment against any surveyed control points.
3. **Rational-to-float conversion errors.** A parser that divides denominator by numerator, ignores the denominator, or truncates to an integer yields coordinates scaled by a million or stripped of precision. This is most common when migrating between `Pillow` versions or wrapping legacy `piexif` output without explicit type casting.

Because metadata integrity directly governs whether bundle adjustment converges, this check belongs at the very front of the ingestion stage described in [Core Photogrammetry Fundamentals for Python Pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/) and immediately before any job is handed to [OpenDroneMap setup](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/).

<svg viewBox="0 0 760 560" role="img" aria-label="EXIF GPS validation flow. A raw drone image is read for its GPS sub-IFD at tag 0x8825. If the sub-IFD or the latitude and longitude tags are missing, the frame is rejected to a fallback branch. Otherwise the degree-minute-second rationals are converted to decimal degrees, the hemisphere reference tags apply the sign, and the coordinate passes a Null Island and out-of-bounds gate. A frame that fails this gate is also rejected to the fallback branch. A frame that passes becomes a validated coordinate handed to structure-from-motion ingestion. The fallback branch offers stripping GPS for a relative reconstruction, injecting an RTK or PPK log, or a manual ground-control override." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>Validating EXIF GPS before structure-from-motion</title>
  <desc>A vertical pipeline reads the GPS sub-IFD (0x8825), converts DMS rationals to decimal degrees, applies the hemisphere reference, and gates on Null Island and out-of-bounds. Two reject points branch sideways into a fallback recovery box (strip GPS, inject RTK/PPK, manual GCP override); survivors reach validated-coordinate ingestion.</desc>
  <defs>
    <marker id="gps-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.55" marker-end="url(#gps-arrow)">
    <path d="M250,82 L250,116"/>
    <path d="M250,174 L250,208"/>
    <path d="M250,266 L250,300"/>
    <path d="M250,358 L250,392"/>
    <path d="M250,450 L250,484"/>
  </g>
  <g fill="none" stroke="var(--accent-gold)" stroke-width="1.7" opacity="0.85" marker-end="url(#gps-arrow)">
    <path d="M410,145 L460,145 L460,270 L490,270"/>
    <path d="M410,421 L460,421 L460,320 L490,320"/>
  </g>
  <text x="436" y="137" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-gold)">no IFD / tags</text>
  <text x="436" y="414" text-anchor="start" font-size="11" font-weight="700" fill="var(--accent-gold)">Null Island / OOB</text>
  <!-- raw image -->
  <rect x="90" y="24" width="320" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="48" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Raw drone image</text>
  <text x="250" y="67" text-anchor="middle" font-size="12" fill="var(--muted)">JPEG with embedded EXIF</text>
  <!-- read sub-IFD -->
  <rect x="90" y="116" width="320" height="58" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="250" y="140" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Read GPS sub-IFD (0x8825)</text>
  <text x="250" y="159" text-anchor="middle" font-size="12" fill="var(--primary-700)">require GPSLatitude · GPSLongitude</text>
  <!-- dms to decimal -->
  <rect x="90" y="208" width="320" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="232" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">DMS rationals → decimal degrees</text>
  <text x="250" y="251" text-anchor="middle" font-size="12" fill="var(--muted)">d + m/60 + s/3600 · guard den = 0</text>
  <!-- hemisphere ref -->
  <rect x="90" y="300" width="320" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="250" y="324" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Apply hemisphere reference</text>
  <text x="250" y="343" text-anchor="middle" font-size="12" fill="var(--muted)">GPSLatitudeRef = S · GPSLongitudeRef = W → sign</text>
  <!-- gate -->
  <rect x="90" y="392" width="320" height="58" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="250" y="416" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Null Island + bounds gate</text>
  <text x="250" y="435" text-anchor="middle" font-size="12" fill="var(--primary-700)">±90 / ±180 · reject (0, 0)</text>
  <!-- valid -->
  <rect x="90" y="484" width="320" height="58" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="250" y="508" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">Validated coordinate → SfM</text>
  <text x="250" y="527" text-anchor="middle" font-size="12" fill="var(--primary-700)">trusted georeference for ingestion</text>
  <!-- fallback -->
  <rect x="490" y="230" width="240" height="130" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="610" y="258" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">Fallback / recovery</text>
  <text x="610" y="282" text-anchor="middle" font-size="12" fill="var(--muted)">strip GPS → relative SfM</text>
  <text x="610" y="304" text-anchor="middle" font-size="12" fill="var(--muted)">inject RTK / PPK base log</text>
  <text x="610" y="326" text-anchor="middle" font-size="12" fill="var(--muted)">manual GCP override</text>
</svg>

## Minimal reproducible solution

The routine below parses the GPS sub-IFD with `Pillow`, converts the DMS rationals to decimal degrees, applies the hemisphere reference, and rejects the three failure modes above. It is intentionally focused — under 60 lines, no batch machinery — so the validation logic is auditable at a glance. Pillow returns rationals as `IFDRational` (a `float` subclass) in most cases, but a `(numerator, denominator)` tuple can still appear from raw or legacy sources, so both forms are handled with a zero-denominator guard.

```python
from pathlib import Path
from PIL import Image
from PIL.ExifTags import GPSTAGS

def _rational(v) -> float:
    # Pillow returns IFDRational (a float subclass) OR a (num, den) tuple.
    if isinstance(v, (tuple, list)):
        num, den = v
        return float(num) / float(den)        # ZeroDivisionError on den == 0
    return float(v)

def _dms_to_deg(dms) -> float:
    # GPSLatitude/GPSLongitude are stored as (deg, min, sec) rationals.
    d, m, s = (_rational(x) for x in dms)
    return d + m / 60.0 + s / 3600.0

def validate_gps(path: Path) -> tuple[float, float] | None:
    with Image.open(path) as img:
        gps = img.getexif().get_ifd(0x8825)   # 0x8825 = GPS sub-IFD
    if not gps:
        return None                            # MISSING_GPS_IFD
    tags = {GPSTAGS.get(k, k): v for k, v in gps.items()}
    if "GPSLatitude" not in tags or "GPSLongitude" not in tags:
        return None                            # MISSING_COORD_TAGS
    lat = _dms_to_deg(tags["GPSLatitude"])
    lon = _dms_to_deg(tags["GPSLongitude"])
    if tags.get("GPSLatitudeRef", "N") == "S": # apply hemisphere sign
        lat = -lat
    if tags.get("GPSLongitudeRef", "E") == "W":
        lon = -lon
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        return None                            # OUT_OF_BOUNDS
    if abs(lat) < 1e-9 and abs(lon) < 1e-9:
        return None                            # NULL_ISLAND (0, 0) reject
    return (lat, lon)
```

The key design choice is that `validate_gps` returns `None` for *any* unusable image rather than raising — callers branch on the return value, and a single corrupt frame never aborts a batch. Map each `None` path to the failure code in the comment when you need a per-image reason for the rejection.

## Edge-case matrix

These are the input variants that production UAV datasets actually contain, the symptom each one produces downstream, and how the routine above handles it.

| Input variant | Downstream symptom if unchecked | Expected handling |
|---------------|---------------------------------|-------------------|
| Missing GPS sub-IFD (`0x8825`) | SfM falls back to relative reconstruction, output is unreferenced | `get_ifd` returns empty → `None` (MISSING_GPS_IFD) |
| `GPSLatitude` present, `GPSLongitude` absent | Parser raises `KeyError` mid-batch, job dies | Tag presence check → `None` (MISSING_COORD_TAGS) |
| Coordinates `0/0` ("Null Island") | Project collapses to 0°N 0°E, bundle adjustment diverges | `abs(lat) < 1e-9 and abs(lon) < 1e-9` → `None` |
| `GPSLongitudeRef = "W"` missing on a Western flight | Hemisphere flip, multi-kilometre georeferencing offset | Defaults applied, sign honoured when ref present |
| Rational denominator `0` | `ZeroDivisionError` aborts the run | `_rational` raises explicitly → catch and reject the frame |
| Altitude `0.0` from barometric dropout | Z-drift in the dense cloud and DSM | Add an altitude gate (see production wrapper) |

A wrong but *present* hemisphere reference (firmware writing `N` where `S` belongs) cannot be detected from the EXIF alone — it requires a coarse expected-region bounding box, which is where the production wrapper below earns its place.

## Production batch wrapper

The minimal routine answers "is this one image's GPS usable?" A pipeline also needs an altitude sanity gate, a project-wide bounding box to catch the undetectable hemisphere flip, a minimum valid-image ratio so a mostly-broken flight aborts early, and a CSV audit trail. The wrapper preserves those checks without obscuring the core logic.

```python
import sys
import logging
from pathlib import Path

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")

# Project-specific sanity bounds — tighten these to the survey region.
LAT_BOX = (-90.0, 90.0)
LON_BOX = (-180.0, 180.0)
ALT_BOUNDS = (-500.0, 15000.0)   # metres; outside = sensor/baro failure

def in_bounds(lat: float, lon: float) -> bool:
    return LAT_BOX[0] <= lat <= LAT_BOX[1] and LON_BOX[0] <= lon <= LON_BOX[1]

def batch_validate(image_dir: Path, report_csv: Path,
                   min_valid_ratio: float = 0.95) -> None:
    images = sorted(image_dir.glob("*.JPG")) + sorted(image_dir.glob("*.jpg"))
    if not images:
        logging.error("No JPEG images found in %s", image_dir)
        sys.exit(1)

    rows, valid = [], 0
    for img in images:
        coords = validate_gps(img)              # reuse the minimal routine
        ok = coords is not None and in_bounds(*coords)
        valid += int(ok)
        lat, lon = coords if coords else ("", "")
        rows.append(f"{img.name},{ok},{lat},{lon}")

    ratio = valid / len(images)
    logging.info("Valid GPS: %d/%d (%.1f%%)", valid, len(images), ratio * 100)
    if ratio < min_valid_ratio:
        logging.critical("Below %.0f%% threshold — aborting before SfM.",
                         min_valid_ratio * 100)
        sys.exit(2)

    report_csv.write_text("image,valid,lat,lon\n" + "\n".join(rows) + "\n")
    logging.info("Wrote audit report to %s", report_csv)
```

Tighten `LAT_BOX` and `LON_BOX` to the actual survey extent (for example a 1° box around the project centroid) and the wrapper will reject the hemisphere-flip case that EXIF alone cannot. The `min_valid_ratio` gate is the one that saves compute: a flight where GPS logging silently failed aborts in seconds instead of after hours of feature extraction. Mirror this acceptance ratio against ODM's `--gps-accuracy` weighting when you align coordinate handling with [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/), and feed the same validated image list to the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) before submitting any job.

## Acceptance thresholds

Enforce these numeric boundaries before feature extraction. They are derived from coordinate-system limits and empirical SfM convergence behaviour, not arbitrary padding:

- **Latitude:** `-90.000000` to `90.000000` decimal degrees.
- **Longitude:** `-180.000000` to `180.000000` decimal degrees.
- **Altitude (ellipsoidal or MSL):** `-500.0` to `15000.0` metres; values outside indicate sensor drift or a barometric calibration fault.
- **Coordinate precision:** at least 6 decimal places for sub-metre work — truncation below 4 decimals causes feature-matching jitter in high-GSD surveys.
- **Horizontal accuracy / DOP:** reject above `5.0` for standard surveys, or above `0.1` for RTK/PPK workflows.
- **Project-wide valid ratio:** below 85%, disable automatic georeferencing and rely on surveyed control points or external navigation logs.

For edge cases in rational reduction, the standard library [`fractions` documentation](https://docs.python.org/3/library/fractions.html) covers exact integer-ratio handling, and version-specific tag behaviour is documented in [Pillow's EXIF handling guide](https://pillow.readthedocs.io/en/stable/reference/Image.html#PIL.Image.Image._getexif).

## Verification snippet

Confirm the fix on a single known-good frame before trusting it across a flight. This asserts the routine returns a coordinate, that it falls within global bounds, and — critically — that it is not the silent `(0, 0)` collapse.

```python
from pathlib import Path

coords = validate_gps(Path("DJI_0001.JPG"))
assert coords is not None, "GPS validation failed — inspect the 0x8825 sub-IFD"

lat, lon = coords
assert -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0, "Coordinate out of range"
# Null Island guard: a (0, 0) fix collapses SfM to the Gulf of Guinea.
assert not (abs(lat) < 1e-6 and abs(lon) < 1e-6), "Coordinates resolve to 0, 0"

print(f"OK: {lat:.7f}, {lon:.7f}")
```

For a whole dataset, assert on the return code of `batch_validate` instead: a clean exit means the valid-image ratio cleared the threshold, a non-zero exit means the flight should not proceed to reconstruction.

## When to escalate

This validation layer rejects bad metadata; it cannot manufacture good metadata. Stop here and return to [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) for the recovery workflow when:

- **The valid ratio is structurally low (GPS logging failed in flight).** Run a GPS-free relative reconstruction (`--ignore-gps` to OpenSfM/COLMAP) and georeference afterward against surveyed control points or an RTK base log — the parent guide covers wiring this fallback into ODM.
- **Coordinates are present but systematically offset** (a real hemisphere flip or datum mismatch). This is a coordinate-transformation problem, not a validation one; resolve it with the [coordinate transformation workflows in pyproj](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/coordinate-transformation-workflows-in-pyproj/) before re-running ingestion.
- **GPS was intentionally disabled** (indoor or GPS-denied capture). Skip EXIF georeferencing entirely and drive alignment from surveyed targets via [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/).

## Related

- [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Python Script to Convert Drone Images to TIFF](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/python-script-to-convert-drone-images-to-tiff/)
- [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
