---
title: "Versioning Deliverables with Checksums and Manifests"
description: "Reprocessing happens. A deliverable manifest with content digests, an immutable key scheme and a supersession record is what keeps saved maps working and a dispute resolvable."
slug: versioning-deliverables-with-checksums-and-manifests
type: howto
breadcrumb: "Versioning Deliverables"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Versioning Deliverables with Checksums and Manifests

Four months after delivery, a client says the volumes do not match the drawings. Somebody reprocessed that survey in March after a geoid correction, and nobody can now say with certainty which orthomosaic the drawings were traced from — because the file was overwritten at the same path and the only date on it is the upload timestamp.

The whole dispute is avoidable with two conventions that cost nothing to adopt: never overwrite, and record a content digest for everything shipped. This page sets them out, completing [publishing rasters to STAC and object storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/).

## Immutable keys, explicit supersession

The rule is one sentence: **a key, once written, always returns the same bytes**. A reprocessed deliverable goes to a new key, and the relationship between old and new is recorded rather than implied by a filename.

This costs storage, which is the objection raised every time. A superseded orthomosaic moved to an archive tier costs a small fraction of a penny per gigabyte per month — against which the cost of one unresolvable dispute is not a close comparison.

What the rule buys is that every URL ever handed out keeps meaning what it meant. A map saved in September still renders September's pixels in March, and when somebody asks why the March version differs, the answer is a diff between two things that both still exist.

<svg viewBox="54 37 600 339" role="img" aria-labelledby="vr1-t vr1-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="vr1-t">Overwriting a key compared with writing a new one and recording supersession</title>
  <desc id="vr1-d">Two timelines. The upper timeline shows one key written in September and overwritten in March; a saved map made in September silently starts returning March pixels, and the September version no longer exists anywhere, so the difference cannot be examined. The lower timeline shows two keys, one per version, with a supersession link from the September version to the March version; the saved map keeps returning September pixels, both versions remain available, and the difference between them can be examined directly.</desc>
  <rect class="svg-canvas" x="54" y="37" width="600" height="339" fill="var(--surface)"/>
  <text x="70" y="66" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--accent-red)">overwrite in place</text>
  <rect x="70" y="82" width="230" height="56" rx="7" fill="var(--accent-red)" opacity="0.24" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="185" y="106" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">ortho.tif — September</text>
  <text x="185" y="126" text-anchor="middle" font-size="10.5" fill="var(--text)">overwritten in March</text>
  <text x="330" y="106" text-anchor="start" font-size="11.5" fill="var(--text-soft)">the saved map silently returns March pixels;</text>
  <text x="330" y="128" text-anchor="start" font-size="11.5" fill="var(--text-soft)">September no longer exists, so nothing can be compared</text>
  <text x="70" y="216" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--accent-green)">new key, recorded supersession</text>
  <rect x="70" y="232" width="230" height="56" rx="7" fill="var(--accent-green)" opacity="0.22" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="185" y="256" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">2026-09-17/ortho.tif</text>
  <text x="185" y="276" text-anchor="middle" font-size="10.5" fill="var(--text)">still intact</text>
  <rect x="70" y="304" width="230" height="56" rx="7" fill="var(--primary)" opacity="0.2" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="185" y="328" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">2026-09-17-r2/ortho.tif</text>
  <text x="185" y="348" text-anchor="middle" font-size="10.5" fill="var(--text)">supersedes the above</text>
  <line x1="310" y1="260" x2="310" y2="332" stroke="var(--border-strong)" stroke-width="2"/>
  <text x="330" y="256" text-anchor="start" font-size="11.5" fill="var(--text-soft)">the saved map keeps returning September pixels;</text>
  <text x="330" y="278" text-anchor="start" font-size="11.5" fill="var(--text-soft)">both versions remain available and the difference</text>
  <text x="330" y="300" text-anchor="start" font-size="11.5" fill="var(--text-soft)">between them can be examined directly</text>
</svg>

*Figure 1 — The same reprocessing, two policies.*

## Minimal reproducible solution

The deliverable manifest is the record of what was shipped, and it is what a dispute is resolved against.

```python
import hashlib
from datetime import datetime, timezone
from pathlib import Path


MANIFEST_VERSION = "1.0"


def digest_file(path: str, *, block: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(block), b""):
            h.update(chunk)
    return h.hexdigest()


def deliverable_manifest(*, survey_id: str, version: str, files: dict[str, str],
                         supersedes: str | None, reason: str | None,
                         inputs: dict) -> dict:
    """The shipping record for one version of one survey's deliverables.

    `supersedes` and `reason` together are what make a version history
    readable. A chain of versions with no stated reason for any of them is an
    audit trail that records that something changed and not what or why, which
    is the part anybody actually needs.
    """
    if supersedes and not reason:
        raise ValueError("a superseding version must state why it exists")

    return {
        "manifest_version": MANIFEST_VERSION,
        "survey_id": survey_id,
        "version": version,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "supersedes": supersedes,
        "reason": reason,
        "inputs": inputs,
        "files": {
            name: {
                "sha256": digest_file(path),
                "bytes": Path(path).stat().st_size,
            }
            for name, path in files.items()
        },
    }
```

The `reason` requirement is deliberately enforced in code. A version chain where every entry says only that it superseded the last is barely better than an overwrite, because the question that arrives later is always *why*, and reconstructing it from memory four months on is guesswork presented as fact.

## What counts as a version

Not every reprocessing produces a new deliverable version, and treating every re-run as one fills a bucket with near-identical copies. The test is whether a consumer's work could change.

**A new version** when the pixels or the geometry change: a different datum, corrected control, a re-flown line, a changed processing parameter that moves values.

**Not a new version** when only non-substantive things change: recompression at the same values, added overviews, a corrected typo in a metadata field. These are amendments to the same version, and the digest changing is expected — which is exactly why the manifest records a digest per file rather than one per version.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="vr2-t vr2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="vr2-t">Which reprocessing runs warrant a new deliverable version</title>
  <desc id="vr2-d">Two groups. The new version group covers a changed vertical or horizontal datum, corrected or re-observed ground control, a re-flown flight line, and any processing parameter change that moves pixel values or geometry; the criterion is that a consumer's work could change. The amendment group covers recompression at identical values, added overview levels, and a corrected metadata typo; the criterion is that no consumer's result can differ. A note states that the manifest records a digest per file rather than per version precisely because amendments change digests without changing meaning.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="50" y="56" width="360" height="240" rx="10" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.8"/>
  <text x="230" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">a new version</text>
  <text x="80" y="132" text-anchor="start" font-size="11.5" fill="var(--text)">changed vertical or horizontal datum</text>
  <text x="80" y="162" text-anchor="start" font-size="11.5" fill="var(--text)">corrected or re-observed control</text>
  <text x="80" y="192" text-anchor="start" font-size="11.5" fill="var(--text)">a re-flown flight line</text>
  <text x="80" y="222" text-anchor="start" font-size="11.5" fill="var(--text)">a parameter change that moves values</text>
  <text x="80" y="266" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--accent-gold)">a consumer's work could change</text>
  <rect x="450" y="56" width="360" height="240" rx="10" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="630" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">an amendment</text>
  <text x="480" y="132" text-anchor="start" font-size="11.5" fill="var(--text)">recompression at identical values</text>
  <text x="480" y="162" text-anchor="start" font-size="11.5" fill="var(--text)">added overview levels</text>
  <text x="480" y="192" text-anchor="start" font-size="11.5" fill="var(--text)">a corrected metadata typo</text>
  <text x="480" y="266" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--accent-green)">no consumer's result can differ</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Digests are recorded per file, not per version, because amendments change them without changing meaning.</text>
</svg>

*Figure 2 — The test is whether somebody's answer could change.*

## Linking versions in the catalogue

STAC has a standard way to express this, and using it means a client discovers the newest version without knowing the naming convention. The `version` extension adds a `version` property and `predecessor-version` / `successor-version` links, plus a `deprecated` flag on superseded items.

```python
import pystac


def link_versions(old: pystac.Item, new: pystac.Item, *,
                  old_version: str, new_version: str) -> None:
    """Record supersession in both directions and deprecate the old item.

    Linking both ways matters: a client that arrives at the old item by a saved
    URL needs to find the new one, and a client at the new item needs to know
    what it replaced in order to explain a difference to somebody.
    """
    ext = "https://stac-extensions.github.io/version/v1.2.0/schema.json"
    for item in (old, new):
        if ext not in item.stac_extensions:
            item.stac_extensions.append(ext)

    old.properties["version"] = old_version
    new.properties["version"] = new_version
    old.properties["deprecated"] = True

    old.add_link(pystac.Link("successor-version", new,
                             media_type=pystac.MediaType.JSON))
    new.add_link(pystac.Link("predecessor-version", old,
                             media_type=pystac.MediaType.JSON))
```

Deprecating rather than deleting is the important half. A client that follows a saved link lands on something that still renders, sees the deprecation flag, and can follow the successor link when it chooses to — which is a considerably better experience than a broken URL and considerably safer than silently receiving different pixels.

<svg viewBox="24 84 832 200" role="img" aria-labelledby="verseq-t verseq-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="verseq-t">Recording a new version as part of the run that produced it</title>
  <desc id="verseq-d">A four-stage sequence. Stage one digests every file the run produced, before any upload. Stage two writes the deliverable manifest with the version, the supersession link and the stated reason. Stage three uploads to a new immutable key derived from the version. Stage four marks the previous STAC item deprecated and links the two in both directions. A note states that performing these afterwards as a separate manual step is how the record and the data diverge, because the person doing it has already mentally finished the job.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="verseq-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="180" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="130" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. digest</text>
  <text x="130" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">every file, before</text>
  <text x="130" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">any upload</text>
  <line x1="224" y1="152" x2="242" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#verseq-a)"/>
  <rect x="246" y="100" width="180" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="337" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. manifest</text>
  <text x="337" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">version, supersession</text>
  <text x="337" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">and the stated reason</text>
  <line x1="430" y1="152" x2="448" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#verseq-a)"/>
  <rect x="453" y="100" width="180" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="543" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. upload</text>
  <text x="543" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">to a new immutable</text>
  <text x="543" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">key per version</text>
  <line x1="636" y1="152" x2="654" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#verseq-a)"/>
  <rect x="660" y="100" width="180" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="750" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. link</text>
  <text x="750" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">deprecate the old item,</text>
  <text x="750" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">link both ways</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Done afterwards as a separate manual step, the record and the data diverge within a season.</text>
</svg>

*Figure 3 — Four stages that belong inside the run, not after it.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Key overwritten | Saved maps change silently | New key per version |
| No digest recorded | Cannot prove what shipped | Digest every file |
| Version with no reason | History records nothing useful | Require it in code |
| Recompression treated as a version | Bucket fills with copies | Amendment instead |
| Old item deleted | Saved references break | Deprecate, do not delete |
| Only a successor link | Old URL is a dead end | Link both directions |
| Manifest apart from the data | Drifts from the deliverable | Same prefix |
| Digest of a compressed copy | Cannot compare | Digest the shipped bytes |

## Verification snippet

```python
def audit_version_chain(manifests: list[dict]) -> dict:
    """Check a survey's version history is complete and consistent.

    Three failures are worth catching automatically: a chain with a gap, where
    a manifest supersedes a version nobody recorded; a fork, where two versions
    claim the same predecessor; and a digest repeated across versions, which
    means an identical file was shipped as though it had changed.
    """
    by_version = {m["version"]: m for m in manifests}
    problems = []

    superseded = [m["supersedes"] for m in manifests if m["supersedes"]]
    for target in superseded:
        if target not in by_version:
            problems.append(f"version {target} is superseded but not recorded")

    for target in set(superseded):
        claimants = [m["version"] for m in manifests if m["supersedes"] == target]
        if len(claimants) > 1:
            problems.append(f"{target} superseded by several: {claimants}")

    seen: dict[str, str] = {}
    for m in manifests:
        for name, entry in m["files"].items():
            key = f"{name}:{entry['sha256']}"
            if key in seen and seen[key] != m["version"]:
                problems.append(
                    f"{name} identical in {seen[key]} and {m['version']}")
            seen[key] = m["version"]

    roots = [m["version"] for m in manifests if not m["supersedes"]]
    if len(roots) != 1:
        problems.append(f"expected exactly one original version, found {roots}")

    return {"versions": len(manifests), "ok": not problems,
            "problems": problems}
```

The duplicate-digest check earns its place surprisingly often. It catches a reprocessing run that produced a byte-identical output — which means the change that motivated it did not reach the deliverable, and the new version is a lie by omission rather than by statement.

## When to escalate

- **Storage cost is genuinely a constraint.** Move superseded versions to an archive tier rather than deleting them. Retrieval in hours is acceptable for something nobody is actively using and infinitely better than absence.
- **A version was overwritten before the policy existed.** Record what is known, mark the gap explicitly, and do not reconstruct a digest from a copy. A stated unknown is worth more than a plausible fabrication.
- **Two teams disagree about what was delivered.** This is precisely what the manifests exist for, and the resolution takes minutes rather than an afternoon of recollection. Compare digests against the recorded values; whichever file matches is the one that shipped, and the question stops being a matter of opinion.

## Related

- [Publishing Rasters to STAC and Object Storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/)
- [Uploading COGs to Object Storage with Python](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/uploading-cogs-to-object-storage-with-python/)
- [Reporting Accuracy in a Machine-Readable Manifest](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/checkpoint-based-accuracy-validation-in-python/reporting-accuracy-in-a-machine-readable-manifest/)

← [Publishing Rasters to STAC and Object Storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Versioning Deliverables with Checksums and Manifests",
  "description": "Keep object storage keys immutable, record a content digest for every shipped file, and link versions in the catalogue so saved references keep working and a dispute stays resolvable.",
  "step": [
    {"@type": "HowToStep", "name": "Never overwrite a key", "text": "A key, once written, always returns the same bytes, so every URL ever handed out keeps meaning what it meant."},
    {"@type": "HowToStep", "name": "Require a reason for every new version", "text": "A chain where each entry says only that it superseded the last records that something changed and not what or why."},
    {"@type": "HowToStep", "name": "Distinguish versions from amendments", "text": "A new version is warranted when a consumer's work could change; recompression and added overviews are amendments."},
    {"@type": "HowToStep", "name": "Link versions in both directions and deprecate", "text": "A deprecated item still resolves, so a saved reference keeps working while telling its holder that something newer exists."},
    {"@type": "HowToStep", "name": "Audit the chain automatically", "text": "Gaps, forks and byte-identical outputs across versions each indicate a real problem, and the last means the change that motivated a reprocess never reached the deliverable."}
  ]
}
</script>
