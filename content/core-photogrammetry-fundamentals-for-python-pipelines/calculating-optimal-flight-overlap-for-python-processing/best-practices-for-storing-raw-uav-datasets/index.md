---
title: "Best Practices for Storing Raw UAV Datasets"
description: "Store raw drone imagery, telemetry, and calibration files in a deterministic, checksum-verified layout so OpenDroneMap never aborts mid-run or warps an orthomosaic from silently corrupted input."
slug: best-practices-for-storing-raw-uav-datasets
type: article
breadcrumb: "Storing Raw UAV Datasets"
datePublished: 2026-02-10
dateModified: 2026-06-25
---

# Best Practices for Storing Raw UAV Datasets

You re-open a survey folder three weeks after the flight, launch the reconstruction, and the run dies with `Not enough images` — or worse, it finishes but the orthomosaic is visibly warped, with seams and doubled rooftops. The imagery looks fine in a thumbnail viewer, so the failure feels random. It is not. The dataset was stored on cloud-synced or consumer media that silently stripped EXIF, locked files during indexing, or flipped a single bit during transfer, and nothing in the pipeline checked. This page fixes the root layer: a deterministic, integrity-verified storage layout for raw imagery, telemetry, RTK/PPK corrections, and calibration files, with a single Python ingest routine that refuses to let a corrupted dataset reach the expensive stages.

## Why raw storage quietly breaks photogrammetry pipelines

Raw UAV imagery is the immutable source of truth for every downstream product — tie-point matching, bundle adjustment, point-cloud densification, and the final orthomosaic. Once the structure-from-motion engine has consumed it, there is no recovering geometry the storage layer threw away. Three storage-side failure modes account for the overwhelming majority of "the data looks fine but the reconstruction is wrong" tickets:

1. **Silent EXIF loss.** Cloud-sync clients (Dropbox, OneDrive, Google Drive) and some image-management tools rewrite JPEGs to generate previews, dropping the `GPSLatitude`, `GPSLongitude`, `GPSAltitude`, and `Make`/`Model` tags. OpenDroneMap then skips those frames or falls back to GPS-free relative reconstruction, which drifts. The fix at parse time is covered in [how to validate EXIF GPS data before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/), but prevention starts with never storing active datasets where a sync daemon can touch them.
2. **Bit-level corruption during offload.** SD-card reads, USB hubs, and SMB/NFS mounts occasionally flip bytes. A corrupted JPEG either fails to decode (a hard error you at least notice) or decodes with garbage in a tile region, injecting phantom features that derail matching. Without a checksum captured at the source, you cannot tell a good copy from a bad one.
3. **Non-deterministic paths.** Flat dumps, OS-dependent separators, and dynamically named folders break the relative-path parsing that batch processors rely on, producing `FileNotFoundError` or, on locked files, `PermissionError` mid-run. A predictable tree is a hard dependency of any [batch processing structure](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/), not a tidiness preference.

The canonical layout that defeats all three is a project-centric, ISO 8601 date-stamped hierarchy with explicit role separation:

```text
/project_root/
├── 2025-05-12_site_alpha/
│   ├── raw_imagery/
│   │   ├── flight_01/
│   │   │   ├── DJI_0001.JPG
│   │   │   └── DJI_0001.XMP
│   │   └── flight_02/
│   ├── telemetry/
│   │   ├── flight_01.csv
│   │   └── rtk_corrections.pos
│   ├── calibration/
│   │   └── camera_lens_profile.json
│   └── metadata/
│       └── exif_manifest.csv
```

Names use ISO 8601 dates (`YYYY-MM-DD`), flight identifiers (`flight_XX`), and zero-padded frame numbers (`DJI_0001.JPG`) so a glob sorts in capture order and no path exceeds the Windows 260-character limit.

<svg viewBox="0 0 760 400" role="img" aria-label="Verified ingest data flow. An SD card DCIM directory feeds a compute SHA-256 at source step, then an rsync checksum copy into the project root, then a verify-manifest decision. On PASS the data lands in the canonical tree with raw_imagery, telemetry, calibration, and metadata directories; on FAIL it is quarantined for reflight and never queued for OpenDroneMap. A forbidden-destinations note marks cloud-sync and Git-tracked directories as invalid write targets; the destination must be local NVMe or SSD." xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:760px;display:block;margin:1.5rem auto;">
  <title>Verified ingest flow for raw UAV datasets</title>
  <desc>Left to right across the top: the SD card DCIM directory is hashed with SHA-256 at the source, then rsync copies it with checksum into the project root. The copy drops into a verify-manifest decision diamond that re-hashes every file. The PASS branch routes right and down into the canonical tree, a box listing raw_imagery, telemetry, calibration, and metadata directories. The FAIL branch routes left and down into a quarantine-and-reflight box, where the dataset is never queued for OpenDroneMap. A dashed forbidden-destinations annotation marks cloud-sync clients and Git-tracked directories as invalid copy targets, requiring local NVMe or SSD storage.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="uavflow" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
      <path d="M0,0 L0,6 L8,3 z" fill="currentColor"/>
    </marker>
  </defs>
  <text x="380" y="24" text-anchor="middle" font-family="sans-serif" font-size="11" fill="currentColor" fill-opacity="0.85">Verified ingest &#8212; hash at the source, then assert integrity before reconstruction</text>
  <g font-family="sans-serif" font-size="11.5" fill="currentColor">
    <!-- top row: SD card -> SHA-256 -> rsync -->
    <rect x="30" y="54" width="150" height="54" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="105" y="78" text-anchor="middle">SD card / DCIM</text>
    <text x="105" y="94" text-anchor="middle" fill-opacity="0.85">read-only source</text>
    <rect x="215" y="54" width="170" height="54" rx="6" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="300" y="78" text-anchor="middle">Compute SHA-256</text>
    <text x="300" y="94" text-anchor="middle" fill-opacity="0.85">at source, pre-copy</text>
    <rect x="420" y="54" width="180" height="54" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="510" y="78" text-anchor="middle">rsync --checksum</text>
    <text x="510" y="94" text-anchor="middle" fill-opacity="0.85">&#8594; project_root</text>
    <!-- decision diamond -->
    <polygon points="510,150 580,195 510,240 440,195" fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.5"/>
    <text x="510" y="191" text-anchor="middle">Verify</text>
    <text x="510" y="206" text-anchor="middle">manifest</text>
    <!-- PASS branch: canonical tree -->
    <rect x="590" y="250" width="160" height="140" rx="6" fill="none" stroke="currentColor" stroke-width="1.5"/>
    <text x="670" y="272" text-anchor="middle" font-size="12">Canonical tree</text>
    <g font-family="monospace" font-size="11" fill-opacity="0.92">
      <text x="606" y="296">raw_imagery/</text>
      <text x="606" y="316">telemetry/</text>
      <text x="606" y="336">calibration/</text>
      <text x="606" y="356">metadata/</text>
    </g>
    <!-- FAIL branch: quarantine -->
    <rect x="30" y="250" width="180" height="70" rx="6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 3"/>
    <text x="120" y="282" text-anchor="middle">Quarantine + reflight</text>
    <text x="120" y="302" text-anchor="middle" fill-opacity="0.85" font-size="10.5">never queued for ODM</text>
    <!-- forbidden destinations note -->
    <rect x="250" y="300" width="300" height="82" rx="6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="4 3" stroke-opacity="0.8"/>
    <circle cx="270" cy="322" r="7" fill="none" stroke="currentColor" stroke-width="1.4"/>
    <line x1="265" y1="327" x2="275" y2="317" stroke="currentColor" stroke-width="1.4"/>
    <text x="286" y="326" font-size="11.5">Forbidden destinations</text>
    <g font-size="10.5" fill-opacity="0.85">
      <text x="264" y="346">cloud-sync: Dropbox / OneDrive / Drive</text>
      <text x="264" y="363">Git-tracked / version-controlled dirs</text>
      <text x="264" y="378" fill-opacity="0.7">destination must be local NVMe / SSD</text>
    </g>
  </g>
  <!-- arrows -->
  <g fill="none" stroke="currentColor" stroke-width="1.6">
    <line x1="180" y1="81" x2="211" y2="81" marker-end="url(#uavflow)"/>
    <line x1="385" y1="81" x2="416" y2="81" marker-end="url(#uavflow)"/>
    <line x1="510" y1="108" x2="510" y2="146" marker-end="url(#uavflow)"/>
    <!-- PASS -->
    <polyline points="580,195 670,195 670,246" marker-end="url(#uavflow)"/>
    <!-- FAIL -->
    <polyline points="440,195 120,195 120,246" marker-end="url(#uavflow)"/>
  </g>
  <g font-family="sans-serif" font-size="11" fill="currentColor" font-weight="bold">
    <text x="626" y="189" text-anchor="middle">PASS</text>
    <text x="300" y="189" text-anchor="middle">FAIL</text>
  </g>
</svg>

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ar-t ar-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ar-t">Three tiers of a raw UAV archive and what each guarantees</title>
  <desc id="ar-d">Three stacked tiers. The immutable tier holds the card image exactly as captured, checksummed and never written to again; it is the only copy that can settle a dispute about what the sensor recorded. The working tier holds a derived, normalised copy that processing reads and may rewrite freely. The products tier holds outputs, which are reproducible from the working tier plus a manifest and therefore expendable. Arrows run downward only, with a note that any arrow pointing back upward is the defect this layout exists to prevent.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="ar-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <rect x="90" y="36" width="480" height="86" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.8"/>
  <text x="330" y="66" text-anchor="middle" font-size="14" font-weight="700" fill="var(--text)">Immutable — the card image</text>
  <text x="330" y="88" text-anchor="middle" font-size="11.5" fill="var(--text)">byte-for-byte copy · SHA-256 per file · write-once</text>
  <text x="330" y="108" text-anchor="middle" font-size="11.5" fill="var(--text)">the only evidence of what the sensor actually recorded</text>
  <text x="600" y="82" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--primary-700)">never rewritten</text>
  <line x1="330" y1="122" x2="330" y2="146" stroke="currentColor" stroke-width="1.6" marker-end="url(#ar-a)"/>
  <rect x="90" y="150" width="480" height="86" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="330" y="180" text-anchor="middle" font-size="14" font-weight="700" fill="var(--text)">Working — normalised for processing</text>
  <text x="330" y="202" text-anchor="middle" font-size="11.5" fill="var(--text)">renamed · re-tagged · converted · quarantine applied</text>
  <text x="330" y="222" text-anchor="middle" font-size="11.5" fill="var(--text)">may be deleted and rebuilt from the tier above</text>
  <text x="600" y="196" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text-soft)">freely rewritable</text>
  <line x1="330" y1="236" x2="330" y2="260" stroke="currentColor" stroke-width="1.6" marker-end="url(#ar-a)"/>
  <rect x="90" y="264" width="480" height="80" rx="10" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="330" y="294" text-anchor="middle" font-size="14" font-weight="700" fill="var(--text)">Products — orthomosaic, DSM, cloud</text>
  <text x="330" y="316" text-anchor="middle" font-size="11.5" fill="var(--text)">reproducible from working tier + run manifest</text>
  <text x="330" y="336" text-anchor="middle" font-size="11.5" fill="var(--text)">expendable by design</text>
  <text x="600" y="304" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--accent-green)">regenerable</text>
  <text x="700" y="238" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">No arrow points up.</text>
  <text x="700" y="260" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A pipeline that edits</text>
  <text x="700" y="278" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">EXIF in place has none</text>
  <text x="700" y="296" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">of these guarantees.</text>
</svg>

*Figure 2 — The tiering is a claim about reversibility, not about disks. Anything that can be regenerated is allowed to be destroyed; the one tier that cannot be regenerated is the one nothing is ever permitted to write to.*

## Minimal reproducible solution: a verified ingest

The routine below is the whole fix in under 60 lines. It computes a SHA-256 for every image **at the source** before any copy, materializes the canonical tree, and writes a manifest. Verification (next section) replays the same hashes against the destination, so a flipped bit is caught before the dataset is ever queued for reconstruction.

```python
import hashlib
import shutil
from pathlib import Path

# Directories every project must contain; ingest creates them deterministically.
REQUIRED_DIRS = ("raw_imagery", "telemetry", "calibration", "metadata")
IMAGE_EXTS = {".jpg", ".jpeg", ".tif", ".tiff", ".dng"}


def _sha256(path: Path, chunk: int = 1 << 16) -> str:
    """Stream a file through SHA-256 so large frames never load fully into RAM."""
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(chunk), b""):
            h.update(block)
    return h.hexdigest()


def ingest_flight(source: Path, project: Path, flight_id: str) -> Path:
    """Copy one flight into the canonical tree and emit a SHA-256 manifest.

    `source`  — the SD-card flight directory (read-only).
    `project` — e.g. project_root / "2025-05-12_site_alpha".
    Returns the manifest path; raises on a structurally empty source.
    """
    for sub in REQUIRED_DIRS:                       # idempotent: safe to re-run.
        (project / sub).mkdir(parents=True, exist_ok=True)

    dest = project / "raw_imagery" / flight_id
    dest.mkdir(parents=True, exist_ok=True)
    images = sorted(p for p in source.iterdir() if p.suffix.lower() in IMAGE_EXTS)
    if not images:
        raise ValueError(f"No imagery found in {source} — wrong card or path?")

    manifest = project / "metadata" / f"{flight_id}.sha256"
    with manifest.open("w") as mf:
        for img in images:
            digest = _sha256(img)                   # hash BEFORE the copy.
            shutil.copy2(img, dest / img.name)      # copy2 preserves mtime + EXIF.
            mf.write(f"{digest}  {flight_id}/{img.name}\n")
    return manifest
```

`shutil.copy2` is deliberate: a plain `copy` discards the file modification time that some PPK tooling correlates against, and any re-encoding step would mutate the EXIF block. The hash is taken from the original bytes, so it certifies the source, not the copy.

## Edge-case matrix

Storage ingest meets messier inputs than a clean SD card. Handle each explicitly rather than letting it surface as a confusing failure three stages later.

| Input variant | Symptom if ignored | Expected handling |
| --- | --- | --- |
| Cloud-synced destination (Dropbox/OneDrive) | `PermissionError` / `.JPG` locked mid-read; EXIF stripped on sync | Refuse to write under a synced or Git-tracked path; store on local NVMe/SSD only |
| Path exceeds 260 chars (Windows/NTFS) | `FileNotFoundError` on otherwise-present files | Validate full path length at ingest; shorten the project slug, never the frame name |
| Mixed sensor frames in one folder | Single sensor profile assumed; calibration mismatch | Split by EXIF `Model` into separate flights — see [handling mixed sensor data in photogrammetry pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/handling-mixed-sensor-data-in-photogrammetry-pipelines/) |
| Sidecar `.XMP`/`.DNG` without a JPEG twin | Orphaned metadata or skipped raw frames | Treat raw extensions as imagery; copy sidecars alongside their stem, never standalone |
| Re-running ingest after a partial copy | Duplicate or half-written frames | `mkdir(exist_ok=True)` + manifest replay makes ingest idempotent; re-verify before processing |
| Bit flip during transfer | Garbage tile injects phantom tie-points | Source-side SHA-256 + destination verification rejects the dataset before reconstruction |

<svg viewBox="0 0 840 340" role="img" aria-labelledby="cs-t2 cs-d2" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cs-t2">Where a copy can go wrong between card and archive</title>
  <desc id="cs-d2">A left-to-right chain from the memory card through a card reader, a filesystem copy, and a network transfer into the archive. Below each hop is the failure it can introduce: a card with developing bad blocks returns truncated files, a copy interrupted mid-write leaves a short file with a plausible name, and a network transfer can silently truncate on a dropped connection. A checksum computed at the card and re-verified after the archive write spans the whole chain, drawn as a bracket beneath it, and is the only check that covers all three hops at once.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="340" fill="var(--surface)"/>
  <defs>
    <marker id="cs-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <g>
    <rect x="40" y="60" width="160" height="60" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="120" y="96" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">memory card</text>
    <rect x="240" y="60" width="160" height="60" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="320" y="96" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">reader + copy</text>
    <rect x="440" y="60" width="160" height="60" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="520" y="96" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">network transfer</text>
    <rect x="640" y="60" width="160" height="60" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
    <text x="720" y="96" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">archive</text>
  </g>
  <g stroke="currentColor" stroke-width="1.6" marker-end="url(#cs-a)">
    <line x1="204" y1="90" x2="234" y2="90"/>
    <line x1="404" y1="90" x2="434" y2="90"/>
    <line x1="604" y1="90" x2="634" y2="90"/>
  </g>
  <g font-size="11.5" fill="var(--accent-red)" font-weight="650">
    <text x="120" y="152" text-anchor="middle">bad blocks →</text>
    <text x="120" y="170" text-anchor="middle">truncated JPEG</text>
    <text x="320" y="152" text-anchor="middle">interrupted write →</text>
    <text x="320" y="170" text-anchor="middle">short file, right name</text>
    <text x="520" y="152" text-anchor="middle">dropped connection →</text>
    <text x="520" y="170" text-anchor="middle">silent truncation</text>
  </g>
  <path d="M120,206 V232 H720 V206" fill="none" stroke="var(--accent-green)" stroke-width="2"/>
  <text x="420" y="256" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">SHA-256 taken at the card, re-verified after the archive write</text>
  <text x="420" y="282" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">File size and file count catch none of these three: all of them leave a plausible file behind.</text>
  <text x="420" y="308" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The digest is the only check that spans every hop, and it costs one read of data you are already reading.</text>
</svg>

*Figure 3 — Three different hops, three different truncations, one check that covers all of them. Comparing file counts between card and archive is the reassurance that misses every case here.*

## Verify the copy before anything reads it

Ingest is only trustworthy if you assert on it. The check below replays the manifest against the destination tree; a single mismatch raises, halting the pipeline before a corrupted frame reaches the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) or the reconstruction engine.

```python
def verify_manifest(manifest: Path, project: Path) -> int:
    """Re-hash every listed file; raise on the first mismatch. Returns count verified."""
    raw_root = project / "raw_imagery"
    verified = 0
    with manifest.open() as mf:
        for line in mf:
            if not line.strip():
                continue
            expected, rel = line.split(maxsplit=1)
            target = raw_root / rel.strip()
            if not target.exists():
                raise FileNotFoundError(f"Missing after copy: {rel.strip()}")
            if _sha256(target) != expected:
                raise RuntimeError(f"CHECKSUM MISMATCH (corrupt copy): {rel.strip()}")
            verified += 1
    assert verified > 0, "Empty manifest — ingest wrote nothing."
    print(f"Integrity OK: {verified} frames match their source hashes.")
    return verified
```

For network transfers, `rsync -avz --checksum --progress` followed by `sha256sum -c manifest.sha256 --status` enforces the same guarantee at the shell level, and `tar --zstd` produces a lossless archive once a dataset is verified and ready for cold storage.

## When to escalate

This storage-layer fix is necessary but not always sufficient. Escalate to the parent workflow when:

- **Verification passes but reconstruction still warps the orthomosaic.** The bytes are intact, so the problem is upstream geometry, not storage — re-run the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) to confirm the capture actually met its forward and side overlap budget.
- **Manifests verify but ODM skips frames.** EXIF was lost before ingest (in-camera or during a prior copy), not in storage. Move to [how to validate EXIF GPS data before processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/) and reinject corrections from the telemetry logs.
- **Storage is sound but the run is I/O-bound or OOMs.** This is a processing-configuration concern; tune cache and streaming in [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) rather than touching the dataset.

## Related

- [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)
- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [How to Validate EXIF GPS Data Before Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/)

← [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Best Practices for Storing Raw UAV Datasets",
  "description": "Store raw drone imagery, telemetry, and calibration files in a deterministic, checksum-verified layout so corrupted or EXIF-stripped data never reaches the photogrammetry pipeline.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Materialize the canonical project tree",
      "text": "Create a date-stamped project with explicit raw_imagery, telemetry, calibration, and metadata directories so batch processors resolve paths deterministically."
    },
    {
      "@type": "HowToStep",
      "name": "Hash at the source and ingest",
      "text": "Compute a streaming SHA-256 for every frame before copying, then use shutil.copy2 to preserve modification time and EXIF while writing a manifest."
    },
    {
      "@type": "HowToStep",
      "name": "Verify the copy against the manifest",
      "text": "Re-hash every destination file against the manifest and raise on the first mismatch, halting the pipeline before corrupted input reaches reconstruction."
    },
    {
      "@type": "HowToStep",
      "name": "Archive verified datasets",
      "text": "Compress verified projects with lossless tar --zstd for cold storage while retaining local checksum manifests for rapid retrieval."
    }
  ]
}
</script>
