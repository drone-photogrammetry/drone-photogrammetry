---
title: "Reading XMP Drone Tags with Python"
description: "Gimbal attitude, relative altitude and RTK status live in vendor XMP namespaces a generic EXIF reader never sees. Extracting them reliably, and normalising three vendors into one schema."
slug: reading-xmp-drone-tags-with-python
type: howto
breadcrumb: "XMP Drone Tags"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Reading XMP Drone Tags with Python

A pipeline needs the gimbal pitch to tell nadir frames from obliques. The EXIF reader returns exposure, focal length and a GPS position, and nothing about where the camera was pointing. The images definitely contain it — the vendor's own software displays it — but the library cannot find it.

The data is in XMP, in a vendor-specific namespace, and generic EXIF libraries do not look there. This page covers reading it, handling the differences between vendors, and normalising the result into one schema a pipeline can depend on. It is the extraction detail behind [validating and repairing EXIF metadata at scale](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/).

## Where XMP sits and why libraries miss it

XMP is an XML document embedded in the file as an APP1 segment, separate from the EXIF APP1 segment. A library that parses EXIF reads a different segment and never touches it, which is why the data appears absent rather than malformed.

Inside the XMP, every property belongs to a namespace identified by a URI, and vendors define their own. Two aircraft both recording gimbal pitch will use different namespace prefixes and sometimes different property names, so a reader that hard-codes one vendor's names silently returns nothing for another's.

Three further complications are worth knowing before writing any parsing code. Values are stored as strings, including numbers, and some vendors write a leading `+` on positive angles that a naive float conversion handles fine and a regular expression may not. Some properties appear as XML attributes and others as elements, depending on how the writer serialised them. And a small number of models write the XMP twice, with the second copy taking precedence.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="xmp-t xmp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="xmp-t">Segments inside a drone JPEG and which reader sees each</title>
  <desc id="xmp-d">A JPEG file drawn as a sequence of segments. The first application segment holds EXIF, which standard EXIF libraries read. A second application segment holds the XMP XML document, which those libraries do not read and which contains the vendor namespaces with gimbal attitude, relative altitude and RTK fields. A third segment holds vendor MakerNotes in a binary layout. The image data follows. A note states that the data appears absent rather than malformed, which is why the fault is so often misdiagnosed.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="50" y="80" width="150" height="90" rx="6" fill="var(--accent-green)" opacity="0.22" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="125" y="112" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">APP1: EXIF</text>
  <text x="125" y="136" text-anchor="middle" font-size="10.5" fill="var(--text)">exposure, GPS</text>
  <text x="125" y="156" text-anchor="middle" font-size="10.5" fill="var(--accent-green)">libraries read this</text>
  <rect x="215" y="80" width="230" height="90" rx="6" fill="var(--primary)" opacity="0.22" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="330" y="112" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">APP1: XMP (XML)</text>
  <text x="330" y="136" text-anchor="middle" font-size="10.5" fill="var(--text)">gimbal attitude · RTK · relative altitude</text>
  <text x="330" y="156" text-anchor="middle" font-size="10.5" fill="var(--accent-red)">EXIF libraries skip this segment</text>
  <rect x="460" y="80" width="170" height="90" rx="6" fill="var(--accent-gold)" opacity="0.22" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="545" y="112" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">MakerNotes</text>
  <text x="545" y="136" text-anchor="middle" font-size="10.5" fill="var(--text)">binary, undocumented</text>
  <text x="545" y="156" text-anchor="middle" font-size="10.5" fill="var(--muted)">varies with firmware</text>
  <rect x="645" y="80" width="165" height="90" rx="6" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="727" y="120" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text)">image data</text>
  <text x="727" y="144" text-anchor="middle" font-size="10.5" fill="var(--muted)">the pixels</text>
  <text x="430" y="238" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The attitude data is present, well-formed, and in a segment nobody looked at.</text>
  <text x="430" y="266" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why it is reported as "the drone does not record attitude" rather than as a reader problem.</text>
  <rect x="200" y="300" width="460" height="64" rx="9" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <text x="430" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">ExifTool reads all four; most Python EXIF libraries read one</text>
  <text x="430" y="350" text-anchor="middle" font-size="11" fill="var(--text-soft)">which makes the tool choice the whole fix</text>
</svg>

*Figure 1 — Four segments, one file, and the reason the data looks missing.*

## Minimal reproducible solution

```python
import exiftool


VENDOR_SCHEMAS = {
    "generic": {
        "gimbal_yaw": ["GimbalYawDegree", "GimbalYaw"],
        "gimbal_pitch": ["GimbalPitchDegree", "GimbalPitch"],
        "gimbal_roll": ["GimbalRollDegree", "GimbalRoll"],
        "flight_yaw": ["FlightYawDegree", "Yaw"],
        "relative_altitude": ["RelativeAltitude", "AboveGroundAltitude"],
        "rtk_flag": ["RtkFlag", "RtkStatus"],
        "rtk_std_lat": ["RtkStdLat", "GpsLatitudeAccuracy"],
        "rtk_std_lon": ["RtkStdLon", "GpsLongitudeAccuracy"],
        "rtk_std_hgt": ["RtkStdHgt", "GpsAltitudeAccuracy"],
    },
}


def read_xmp(paths: list[str]) -> list[dict]:
    """Normalise every vendor's XMP attitude fields into one schema.

    Reading all XMP properties and then mapping by candidate name is more
    robust than requesting specific tags: a vendor that uses an unexpected
    name still appears in the raw dictionary, where it can be seen and added.
    """
    out = []
    with exiftool.ExifToolHelper() as et:
        for meta in et.get_tags(paths, ["-XMP:all", "-EXIF:Model", "-EXIF:Make"]):
            flat = {k.split(":")[-1]: v for k, v in meta.items()}
            record = {"path": meta.get("SourceFile"),
                      "make": flat.get("Make"), "model": flat.get("Model"),
                      "raw_xmp_keys": sorted(k for k in flat
                                             if k not in {"Make", "Model", "SourceFile"})}
            for canonical, candidates in VENDOR_SCHEMAS["generic"].items():
                value = next((flat[c] for c in candidates if c in flat), None)
                record[canonical] = _to_float(value)
            out.append(record)
    return out


def _to_float(value):
    """Vendors write numbers as strings, sometimes with a leading plus sign."""
    if value is None:
        return None
    try:
        return float(str(value).strip().lstrip("+"))
    except ValueError:
        return None
```

Carrying `raw_xmp_keys` through is the part that saves time on a new aircraft. When the canonical fields come back empty, the raw key list shows immediately what the vendor actually called them, and adding the name to the schema is a one-line change rather than an investigation.

<svg viewBox="0 0 880 372" role="img" aria-labelledby="xmpwhere-t xmpwhere-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="xmpwhere-t">What lives in XMP that EXIF does not carry</title>
  <desc id="xmpwhere-d">Three rows. Flight attitude — the aircraft's yaw, pitch and roll, and separately the gimbal's — is written to XMP by most manufacturers and has no standard EXIF home, which is why a reader that stops at EXIF finds no orientation at all. RTK and PPK status, including the fix quality and the positional standard deviations the receiver reported, lives in XMP and is what distinguishes a centimetre-accurate camera station from a metre-accurate one. Sensor-specific calibration, including per-band irradiance and vignette coefficients on multispectral cameras, lives in XMP because EXIF has no vocabulary for it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">flight and gimbal attitude</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">yaw, pitch and roll — no standard EXIF home at all</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">RTK and PPK status</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">fix quality and reported standard deviations per axis</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">sensor calibration</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">per-band irradiance and vignette coefficients, which EXIF cannot express</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A pipeline that reads EXIF only is discarding the fields that distinguish these aircraft.</text>
</svg>

*Figure 3 — The interesting fields are almost all in the block people skip.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Generic EXIF library used | No attitude fields at all | Use ExifTool |
| Unknown vendor names | Canonical fields empty | Inspect `raw_xmp_keys`, extend the schema |
| Leading `+` on angles | Float conversion fails | Strip before converting |
| Values as attributes not elements | Some parsers miss them | ExifTool handles both |
| Duplicate XMP blocks | Two values for one property | ExifTool returns the effective one |
| Images edited and re-saved | XMP stripped | Re-read from the originals |
| Gimbal pitch sign convention | Nadir is −90 on some, +90 on others | Normalise by model |
| RTK flag values | Vendor-specific codes | Map per vendor; do not assume 1 means fixed |

The pitch-sign row causes real confusion. Most vendors report gimbal pitch as zero at the horizon and −90 pointing straight down; a minority use the opposite sign. A pipeline that filters obliques by `pitch > -80` therefore behaves inversely on those aircraft, keeping exactly the frames it meant to exclude.

```python
def normalise_gimbal_pitch(pitch: float | None, model: str | None,
                           inverted_models: set[str]) -> float | None:
    """Return pitch on a convention where nadir is −90 and the horizon is 0."""
    if pitch is None:
        return None
    return -pitch if model in inverted_models else pitch
```

## Verification snippet

```python
import numpy as np


def verify_attitude(records: list[dict]) -> dict:
    """Are the extracted attitude values physically plausible for this flight?"""
    pitch = np.array([r["gimbal_pitch"] for r in records
                      if r.get("gimbal_pitch") is not None], dtype=float)
    yaw = np.array([r["gimbal_yaw"] for r in records
                    if r.get("gimbal_yaw") is not None], dtype=float)

    problems = []
    coverage = pitch.size / max(len(records), 1)
    if coverage < 0.99:
        problems.append(f"gimbal pitch present on only {coverage:.0%} of images")
    if pitch.size:
        if pitch.min() < -95 or pitch.max() > 95:
            problems.append(f"pitch spans {pitch.min():.0f} to {pitch.max():.0f}° — "
                            "outside the physical range of a gimbal")
        nadir = float(np.mean(np.abs(pitch + 90) < 5))
        if nadir < 0.5 and np.mean(np.abs(pitch - 90) < 5) > 0.5:
            problems.append("most frames are near +90° — the pitch sign convention "
                            "is inverted for this model")
    if yaw.size and (yaw.min() < -181 or yaw.max() > 361):
        problems.append("yaw outside a plausible range — check the units")

    return {"images": len(records), "pitch_coverage": coverage,
            "nadir_fraction": float(np.mean(np.abs(pitch + 90) < 5)) if pitch.size else 0.0,
            "problems": problems}
```

The nadir-fraction check does double duty: it validates the sign convention and it tells the pipeline how much of the survey is oblique, which is exactly what a downstream stage wants to know.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="pitch-t pitch-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pitch-t">Gimbal pitch distribution for a mixed nadir and oblique survey</title>
  <desc id="pitch-d">A histogram of gimbal pitch across a survey. A tall narrow peak sits at minus ninety degrees, containing about seventy-eight percent of frames, which is the nadir mapping pass. A broader cluster sits between minus fifty and minus forty degrees, containing about twenty-two percent, which is an oblique orbit around a structure. A note observes that an inverted sign convention would place both clusters on the positive side, and that a filter written for one convention keeps precisely the wrong frames on the other.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="90" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="130" y="322">−90°</text>
    <text x="290" y="322">−60°</text>
    <text x="450" y="322">−30°</text>
    <text x="610" y="322">0°</text>
    <text x="770" y="322">+30°</text>
  </g>
  <text x="445" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">gimbal pitch</text>
  <rect x="112" y="80" width="40" height="220" fill="var(--primary)" opacity="0.55"/>
  <text x="132" y="68" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--primary-700)">nadir 78 %</text>
  <path d="M290,300 C320,300 330,192 360,192 C390,192 400,300 430,300 Z" fill="var(--accent-gold)" opacity="0.45" stroke="var(--accent-gold)" stroke-width="1.8"/>
  <text x="360" y="178" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">oblique orbit 22 %</text>
  <text x="430" y="376" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">An inverted convention mirrors both clusters, and a pitch filter then keeps exactly the wrong frames.</text>
</svg>

*Figure 2 — The distribution that tells you both the survey structure and whether the sign is right.*

## Using the attitude once it is read

Attitude is not read for its own sake. Three uses account for most of it.

**Separating nadir from oblique frames** so each can be processed appropriately, or so an oblique orbit can be excluded from a terrain product where it would add noise.

**Seeding the reconstruction** with approximate camera orientations, which speeds up matching and reduces the chance of convergence on a wrong solution — particularly on repetitive scenes, as discussed in [fixing an OpenSfM reconstruction split into multiple submodels](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/fixing-opensfm-reconstruction-split-into-multiple-submodels/).

**Diagnosing coverage gaps** by projecting each frame's footprint from its position and attitude, which identifies areas seen from only one direction before the reconstruction discovers them.

```python
import numpy as np


def approximate_footprint(lat: float, lon: float, altitude_m: float,
                          pitch_deg: float, yaw_deg: float,
                          *, fov_deg: float = 84.0) -> dict:
    """Rough ground footprint centre for one frame, for coverage checking.

    Deliberately approximate: it assumes flat terrain and a single field of
    view, which is enough to find areas seen only once and not enough to
    georeference anything.
    """
    off_nadir = np.radians(abs(pitch_deg + 90.0))
    ground_offset_m = altitude_m * np.tan(off_nadir)
    bearing = np.radians(yaw_deg)

    d_north = ground_offset_m * np.cos(bearing)
    d_east = ground_offset_m * np.sin(bearing)
    return {"centre_offset_m": (float(d_east), float(d_north)),
            "swath_m": float(2 * altitude_m * np.tan(np.radians(fov_deg / 2))),
            "off_nadir_deg": float(np.degrees(off_nadir))}
```

## Keeping the schema maintainable

A vendor schema accumulates entries over time, and there are two ways to let it rot. One is to scatter the tag names through the codebase at the point of use; the other is to add a new vendor by copying the whole mapping and editing it.

The arrangement that stays maintainable is a single mapping from canonical field to a list of candidate names, as above, with every vendor's names in the same list. Adding an aircraft is appending one string. Nothing needs to know which vendor produced an image, which is the property that matters on a mixed fleet.

Record which candidate matched, per field, when the table is built. A fleet that suddenly starts matching a different candidate name has had a firmware update, and knowing that in the month it happens is considerably better than discovering it when a field goes empty.

## When to escalate

- **The XMP is genuinely absent.** Some older or third-party cameras do not write it. The aircraft's flight log is the fallback, matched by capture sequence.
- **A new vendor's names are not in the schema.** Inspect `raw_xmp_keys` on a handful of frames and add them. This is a five-minute change, not an investigation.
- **Attitude values are present and implausible.** A gimbal fault or a firmware bug. Check against the flight log before trusting either.

## Related

- [Validating and Repairing EXIF Metadata at Scale](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/)
- [Recovering Yaw, Pitch and Roll from Vendor Tags](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/recovering-yaw-pitch-and-roll-from-vendor-tags/)
- [Automating Camera Intrinsic Matrix Extraction](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/automating-camera-intrinsic-matrix-extraction/)

← [Validating and Repairing EXIF Metadata at Scale](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/validating-and-repairing-exif-metadata-at-scale/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Reading XMP Drone Tags with Python",
  "description": "Extract gimbal attitude, relative altitude and RTK status from the vendor XMP namespaces a generic EXIF library never reads, normalise several vendors into one schema, and validate the values against physical plausibility.",
  "step": [
    {"@type": "HowToStep", "name": "Read the XMP segment, not only EXIF", "text": "XMP is a separate application segment, so a library that parses EXIF returns nothing from it and the data appears absent rather than malformed."},
    {"@type": "HowToStep", "name": "Map vendor names onto one schema", "text": "Read all XMP properties and map by candidate name, keeping the raw key list so an unknown vendor's names are visible immediately."},
    {"@type": "HowToStep", "name": "Normalise the pitch sign convention", "text": "Most vendors report nadir as minus ninety degrees and a minority as plus ninety, so a pitch filter written for one keeps exactly the wrong frames on the other."},
    {"@type": "HowToStep", "name": "Validate against physical limits", "text": "Pitch outside plus or minus ninety-five degrees, yaw outside a plausible range, or coverage below ninety-nine percent each indicate a reading or hardware fault."}
  ]
}
</script>
