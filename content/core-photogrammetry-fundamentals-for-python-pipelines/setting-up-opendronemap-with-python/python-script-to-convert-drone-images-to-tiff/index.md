---
title: "Python Script to Convert Drone Images to TIFF"
description: "Convert raw drone JPEGs to lossless, tiled GeoTIFFs in Python without destroying feature descriptors or fabricating a fake geotransform — a focused converter, an edge-case matrix, and a verification snippet."
slug: python-script-to-convert-drone-images-to-tiff
type: article
breadcrumb: "Convert Drone Images to TIFF"
datePublished: 2026-02-18
dateModified: 2026-06-25
---

# Python Script to Convert Drone Images to TIFF

You point a reconstruction job at a folder of converted TIFFs and the run either dies during feature matching or produces a holed, low-confidence sparse cloud — even though the source JPEGs looked fine. The usual cause is the conversion itself: a one-line `PIL.Image.open(src).save(dst)` re-encodes the frame with lossy compression, drops the GPS sub-IFD, or writes an untiled strip image that the engine cannot stream. This page gives you a small, deterministic Python converter that turns raw drone captures into lossless, tiled GeoTIFFs that a photogrammetry engine ingests cleanly. It is the input-preparation step that feeds [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/), and it sits inside the broader [core photogrammetry fundamentals for Python pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/).

## Why naive JPEG-to-TIFF conversion breaks the pipeline

Three properties of the conversion decide whether the output is reconstruction-grade, and the obvious shortcuts get all three wrong.

**Lossy re-encoding destroys feature descriptors.** Structure-from-motion matches frames by computing local descriptors (SIFT/AKAZE-style) around keypoints. JPEG and the GDAL `JPEG` TIFF compressor both apply a DCT quantization that smears high-frequency texture — exactly the signal those descriptors key on. Saving a TIFF with `compress="jpeg"` therefore looks like a TIFF but matches like a degraded JPEG. The fix is to use a strictly lossless compressor (`deflate`, `lzw`, or `zstd`) so pixel values survive the round trip bit-for-bit.

**The GPS fix lives in a sub-IFD, not the main EXIF dictionary.** With Pillow, `img.getexif()[GPSInfo]` returns only an *offset* into the file, not the coordinate values. The latitude/longitude rationals live in a separate GPS sub-IFD that you must open explicitly with `get_ifd(ExifTags.IFD.GPSInfo)`. Code that reads the top-level dictionary silently produces georeferencing-free TIFFs, and the camera positions never reach the bundle adjustment. This is the same EXIF-GPS extraction concern handled at folder scale in [structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/).

**A single frame must not carry a geotransform.** A common mistake is to synthesize an affine transform from one GPS point so the TIFF "looks georeferenced". A single nadir frame has no scale, rotation, or footprint until it is oriented against its neighbours — fabricating a transform writes a corrupt position that fights the reconstruction. The correct behavior is to store the camera position as metadata tags and let the SfM/ODM stage solve georeferencing, using the project CRS later enforced through [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).

<svg viewBox="0 0 760 500" role="img" aria-label="Single-frame conversion data flow. The correct pipeline runs down the left: a raw drone JPEG with lossy DCT compression and GPS in a sub-IFD is decoded to an 8-bit RGB array, normalising palette or grayscale frames to three bands; the GPS sub-IFD is read with get_ifd(GPSInfo) and any missing or out-of-range fix is dropped; the frame is written as a lossless tiled GeoTIFF using deflate compression, 512 pixel tiles, and an identity transform; the result is a reconstruction-grade input that SfM or ODM ingests cleanly. Three naive shortcuts branch off to the right as failures: re-encoding with JPEG compression makes feature matching fail; reading only the top-level getexif GPSInfo entry yields no georeference; fabricating an affine transform from one GPS point writes a corrupt camera position." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>One frame, from raw JPEG to reconstruction-grade GeoTIFF — and the three shortcuts that break it</title>
  <desc>A vertical four-stage converter (decode to RGB, read GPS sub-IFD, write lossless tiled GeoTIFF, reconstruction-grade input) with three amber side-branches showing the naive shortcuts that lead to failed feature matching, lost georeference, and a corrupt camera position.</desc>
  <defs>
    <marker id="tiff-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
    <marker id="tiff-arrow-warn" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="var(--accent-gold)" stroke-width="1.7"/>
    </marker>
  </defs>
  <!-- column headers -->
  <text x="210" y="28" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">Correct converter</text>
  <text x="595" y="28" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">Naive shortcut → failure</text>
  <!-- main vertical arrows -->
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.55" marker-end="url(#tiff-arrow)">
    <path d="M210,100 L210,132"/>
    <path d="M210,196 L210,228"/>
    <path d="M210,292 L210,324"/>
    <path d="M210,388 L210,420"/>
  </g>
  <!-- branch arrows -->
  <g fill="none" stroke="var(--accent-gold)" stroke-width="1.7" opacity="0.85" marker-end="url(#tiff-arrow-warn)">
    <path d="M360,166 L448,166"/>
    <path d="M360,262 L448,262"/>
    <path d="M360,358 L448,358"/>
  </g>
  <!-- stage 1 -->
  <rect x="60" y="40" width="300" height="60" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="210" y="65" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Raw drone JPEG</text>
  <text x="210" y="85" text-anchor="middle" font-size="11" fill="var(--muted)">lossy DCT · GPS in sub-IFD</text>
  <!-- stage 2 -->
  <rect x="60" y="136" width="300" height="60" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="210" y="161" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Decode → 8-bit RGB array</text>
  <text x="210" y="181" text-anchor="middle" font-size="11" fill="var(--muted)">palette / grayscale → 3 bands</text>
  <!-- stage 3 -->
  <rect x="60" y="232" width="300" height="60" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="210" y="257" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Read GPS sub-IFD</text>
  <text x="210" y="277" text-anchor="middle" font-size="11" fill="var(--primary-700)">get_ifd(GPSInfo) · drop missing / out-of-range</text>
  <!-- stage 4 -->
  <rect x="60" y="328" width="300" height="60" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="210" y="353" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Write lossless tiled GeoTIFF</text>
  <text x="210" y="373" text-anchor="middle" font-size="10" fill="var(--primary-700)">deflate · 512 px tiles · identity transform · GPS_* tags</text>
  <!-- stage 5 -->
  <rect x="60" y="424" width="300" height="60" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="210" y="449" text-anchor="middle" font-size="13.5" font-weight="600" fill="var(--text)">Reconstruction-grade input</text>
  <text x="210" y="469" text-anchor="middle" font-size="11" fill="var(--accent-green)">SfM / ODM ingests cleanly</text>
  <!-- failure branch 1 -->
  <rect x="448" y="136" width="292" height="60" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="594" y="161" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--text)">re-encode with compress="jpeg"</text>
  <text x="594" y="181" text-anchor="middle" font-size="11" fill="var(--accent-gold)">→ DCT smears texture · feature matching fails</text>
  <!-- failure branch 2 -->
  <rect x="448" y="232" width="292" height="60" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="594" y="257" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--text)">read top-level getexif()[GPSInfo]</text>
  <text x="594" y="277" text-anchor="middle" font-size="11" fill="var(--accent-gold)">→ only a byte offset · no georeference</text>
  <!-- failure branch 3 -->
  <rect x="448" y="328" width="292" height="60" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="594" y="353" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--text)">fabricate affine from one GPS point</text>
  <text x="594" y="373" text-anchor="middle" font-size="11" fill="var(--accent-gold)">→ corrupt camera position fights SfM</text>
</svg>

## Minimal reproducible converter

This is the focused, single-frame solution. It forces 8-bit RGB, writes a lossless tiled GeoTIFF, and records the GPS fix as metadata only. Every line that prevents one of the failures above is commented.

```python
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image, ExifTags


def _dms_to_deg(dms, ref):
    """Convert an EXIF (deg, min, sec) rational triple to signed decimal degrees."""
    d, m, s = (float(x) for x in dms)
    deg = d + m / 60.0 + s / 3600.0
    return -deg if ref in ("S", "W") else deg  # southern/western hemisphere is negative


def read_gps(img):
    """Read lat/lon from the GPS sub-IFD — getexif()[GPSInfo] is only a byte offset."""
    gps = img.getexif().get_ifd(ExifTags.IFD.GPSInfo)
    if not gps:
        return None  # missing GPS is normal indoors; do not invent a position
    try:
        lat = _dms_to_deg(gps[ExifTags.GPS.GPSLatitude], gps.get(ExifTags.GPS.GPSLatitudeRef, "N"))
        lon = _dms_to_deg(gps[ExifTags.GPS.GPSLongitude], gps.get(ExifTags.GPS.GPSLongitudeRef, "E"))
    except (KeyError, TypeError, ZeroDivisionError):
        return None  # malformed rational → drop the fix rather than write garbage
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None  # out-of-range value is corrupt, not a real coordinate
    return lat, lon


def to_geotiff(src: str, dst: str) -> None:
    """Write one drone frame as a lossless, tiled RGB GeoTIFF with GPS metadata."""
    with Image.open(src) as im:
        if im.mode != "RGB":
            im = im.convert("RGB")          # force 3-band 8-bit for feature matching
        arr = np.asarray(im)                # shape: height x width x 3
        gps = read_gps(im)                  # read GPS before the file handle closes

    profile = {
        "driver": "GTiff", "height": arr.shape[0], "width": arr.shape[1],
        "count": 3, "dtype": arr.dtype, "photometric": "RGB",
        "compress": "deflate",              # lossless — JPEG recompression kills descriptors
        "tiled": True, "blockxsize": 512, "blockysize": 512,  # power-of-two tiles stream well
        "bigtiff": "IF_SAFER",              # auto-promote past the 4 GB classic-TIFF limit
    }
    with rasterio.open(dst, "w", **profile) as out:
        out.write(np.moveaxis(arr, -1, 0))  # rasterio wants band-first: 3 x height x width
        if gps:                              # store position as tags; never a fake transform
            out.update_tags(GPS_LATITUDE=f"{gps[0]:.8f}", GPS_LONGITUDE=f"{gps[1]:.8f}")


if __name__ == "__main__":
    to_geotiff("raw/DJI_0001.JPG", "tif/DJI_0001.tif")
```

Install the two dependencies into a virtual environment first: `pip install "rasterio>=1.3" "Pillow>=10" "numpy>=1.24"`. Rasterio bundles GDAL wheels on most platforms, so no separate GDAL build is required for this step.

## Edge-case matrix

The converter is small, but real flight folders are full of irregular frames. This is the behavior you should expect — and assert — for each variant.

| Input variant | What goes wrong naively | Expected handling here |
| --- | --- | --- |
| No GPS sub-IFD (indoor / RTK-denied) | Code crashes on a missing key, or writes a 0,0 position | `read_gps` returns `None`; TIFF is written without GPS tags |
| Southern / western hemisphere (`S` / `W` ref) | Sign dropped → point lands in the wrong hemisphere | `GPSLatitudeRef`/`GPSLongitudeRef` negate the decimal degrees |
| Malformed rational (zero denominator) | `ZeroDivisionError` aborts the whole batch | Caught; the single frame is dropped, others continue |
| Latitude > 90 or longitude > 180 | Corrupt fix written as a real camera position | Range check returns `None`, tags omitted |
| Palette / grayscale PNG (telemetry overlay) | 1-band or indexed array breaks 3-band write | `convert("RGB")` normalizes to 8-bit, 3 channels |
| 100 MP+ medium-format frame | `numpy` allocates many GB and may OOM | `bigtiff="IF_SAFER"` + tiled write streams blocks; cap dimensions upstream if RAM-bound |

## Verify the output before you trust it

Conversion failures are silent — a bad TIFF opens fine and only collapses during reconstruction. Run this assertion pass on the output before promoting a batch.

```python
import rasterio
from rasterio import Affine


def verify(path: str) -> None:
    with rasterio.open(path) as ds:
        assert ds.count == 3, "expected 3 RGB bands for feature matching"
        assert ds.profile["compress"].lower() in {"deflate", "lzw", "zstd"}, "lossy compression"
        assert ds.profile["tiled"], "writer produced strips, not tiles"
        assert ds.transform == Affine.identity(), "single frame must not carry a geotransform"
        has_gps = "GPS_LATITUDE" in ds.tags()
    print(f"{path}: OK (georeferenced={has_gps})")


verify("tif/DJI_0001.tif")
```

A passing run guarantees a 3-band, losslessly compressed, tiled image with no fabricated transform — the exact contract the reconstruction engine expects. Equivalent one-liners are `gdalinfo tif/DJI_0001.tif` (look for `Block=512x512`, `COMPRESSION=DEFLATE`, and the absence of a `Pixel Size`/`Origin` line).

## When to escalate

This single-frame converter is deliberately narrow. Move up to the parent workflow when:

- You need to process whole flight folders with logging, retries, and a manifest — that batch loop and its CLI belong to [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/), which consumes these TIFFs directly.
- You actually need to *reproject* or stamp a survey CRS onto a true orthomosaic (not a single frame) — that is a reprojection job covered in [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).
- Many frames are being dropped for missing GPS or the block has thin coverage — diagnose capture geometry with the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) before blaming the converter.

## Related

- [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [Managing Coordinate Reference Systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/)

← [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Convert drone images to lossless tiled GeoTIFF in Python",
  "description": "Convert raw drone JPEGs to lossless, tiled RGB GeoTIFFs in Python, reading the GPS sub-IFD into metadata tags without fabricating a geotransform, then verify the output.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Decode and normalize to 8-bit RGB",
      "text": "Open the frame with Pillow and convert palette or grayscale modes to 3-band 8-bit RGB so feature matching has the channels it needs."
    },
    {
      "@type": "HowToStep",
      "name": "Read the GPS sub-IFD",
      "text": "Open the GPS sub-IFD with get_ifd(IFD.GPSInfo), convert the deg/min/sec rationals to signed decimal degrees, and drop missing, malformed, or out-of-range fixes."
    },
    {
      "@type": "HowToStep",
      "name": "Write a lossless tiled GeoTIFF",
      "text": "Write the array with rasterio using deflate compression, 512-pixel tiles, and BigTIFF safety, storing the GPS position as metadata tags rather than a fabricated affine transform."
    },
    {
      "@type": "HowToStep",
      "name": "Verify the output contract",
      "text": "Assert that the output has three bands, lossless compression, internal tiling, and an identity transform before passing it to the reconstruction engine."
    }
  ]
}
</script>
