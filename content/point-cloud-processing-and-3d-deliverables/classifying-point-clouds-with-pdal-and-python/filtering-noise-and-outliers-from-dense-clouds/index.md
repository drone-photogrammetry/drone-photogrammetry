---
title: "Filtering Noise and Outliers from Dense Clouds"
description: "Photogrammetric outliers are bad geometry, not measurement noise. Statistical and radius filters, why order matters, and how to delete points rather than merely label them."
slug: filtering-noise-and-outliers-from-dense-clouds
type: howto
breadcrumb: "Noise & Outliers"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Filtering Noise and Outliers from Dense Clouds

The symptom is usually second-hand: a digital terrain model with a pit twelve metres deep in the middle of a flat yard, a volume that comes out negative, or a viewer whose auto-scaled elevation ramp renders the entire site in one flat colour because something is four hundred metres up. Open the cloud and the cause is a handful of points — sometimes a dozen out of three hundred million — sitting where nothing exists.

Those points are not noise in the statistical sense. They are the output of stereo matches that were simply wrong, and they are the reason a filtering pass belongs at the very head of the [point cloud processing pipeline](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/), before anything downstream tries to infer structure.

## Why photogrammetric outliers are different

A lidar return that is 10 cm off represents a real surface measured imprecisely. Its error is small, roughly symmetric, and averages out across neighbours. A photogrammetric blunder represents a correspondence that never existed: the matcher paired a window reflection in one image with the window itself in another, triangulated the two rays, and wrote the intersection point. That point can be metres or hundreds of metres from any surface, and there is nothing in its attributes to distinguish it from a good one.

Three generators account for almost all of them. **Repetitive texture** — a car park of identical bays, a corrugated roof, a ploughed field — produces matches that are locally plausible and globally wrong. **Reflection and transparency** — water, glass, wet asphalt — produces points behind or below the real surface, which is why a pond in a photogrammetric cloud so often appears as a crater. **Poor geometry at the survey edge** — the first and last images in a flight line see their content from one direction only — produces a fringe of points with almost no depth constraint.

The practical consequence is that the filter must not assume a distribution centred on the true surface. It must ask a simpler and more robust question: does this point have neighbours where a real surface would put them?

<svg viewBox="34 85 823 326" role="img" aria-labelledby="nz-t nz-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="nz-t">Three generators of photogrammetric outliers in a site cross-section</title>
  <desc id="nz-d">A cross-section through a site showing a ground surface with three outlier populations. Above a car park with repetitive markings, a scatter of points floats several metres up. Beneath a pond, a plume of points descends well below the water surface where reflections were triangulated. At the right-hand survey edge, a thin fringe of points spreads outward where only one viewing direction was available. A note records that all three look identical in the file and differ only in where they sit relative to real geometry.</desc>
  <rect class="svg-canvas" x="34" y="85" width="823" height="326" fill="var(--surface)"/>
  <polyline points="50,250 180,246 300,252 420,250 470,252 560,248 680,254 810,250" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <rect x="120" y="234" width="130" height="14" rx="2" fill="var(--surface-3)" stroke="var(--border-strong)" stroke-width="1.2"/>
  <text x="185" y="228" text-anchor="middle" font-size="11" fill="var(--text-soft)">car park</text>
  <g fill="var(--accent-red)" opacity="0.85">
    <circle cx="140" cy="176" r="3.4"/><circle cx="168" cy="150" r="3.4"/><circle cx="196" cy="188" r="3.4"/>
    <circle cx="222" cy="160" r="3.4"/><circle cx="182" cy="204" r="3.4"/><circle cx="210" cy="132" r="3.4"/>
  </g>
  <text x="185" y="114" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">repetitive texture</text>
  <line x1="420" y1="250" x2="520" y2="250" stroke="var(--primary)" stroke-width="3"/>
  <text x="470" y="240" text-anchor="middle" font-size="11" fill="var(--primary-700)">pond</text>
  <g fill="var(--accent-red)" opacity="0.85">
    <circle cx="440" cy="288" r="3.4"/><circle cx="466" cy="312" r="3.4"/><circle cx="492" cy="296" r="3.4"/>
    <circle cx="456" cy="334" r="3.4"/><circle cx="484" cy="344" r="3.4"/><circle cx="470" cy="270" r="3.4"/>
  </g>
  <text x="470" y="368" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">reflection, triangulated below the surface</text>
  <line x1="790" y1="200" x2="790" y2="300" stroke="var(--border-strong)" stroke-width="1.4" stroke-dasharray="5 4"/>
  <text x="782" y="196" text-anchor="end" font-size="11" fill="var(--muted)">survey edge</text>
  <g fill="var(--accent-red)" opacity="0.85">
    <circle cx="812" cy="228" r="3.4"/><circle cx="828" cy="252" r="3.4"/><circle cx="820" cy="276" r="3.4"/>
    <circle cx="838" cy="238" r="3.4"/><circle cx="806" cy="264" r="3.4"/>
  </g>
  <text x="700" y="160" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">single-direction fringe</text>
  <text x="430" y="392" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">None of the three carries a flag. All three are found by asking whether a point has the neighbours a surface would give it.</text>
</svg>

*Figure 1 — Where the bad points come from. The generators differ; the detection rule does not.*

## Minimal reproducible solution

Two filters, in this order, cover the great majority of cases. The statistical filter catches points whose mean distance to their neighbours is anomalous; the radius filter catches points that have almost no neighbours at all.

```python
import json
import subprocess


def denoise(src: str, dst: str, *, mean_k: int = 12, multiplier: float = 2.2,
            min_neighbors: int = 4, radius: float = 0.35) -> None:
    """Remove photogrammetric blunders from a dense cloud.

    Order matters. The statistical pass runs first because it is the one that
    catches loose clusters — several wrong points agreeing with each other,
    which a radius test happily accepts. The radius pass then sweeps up the
    genuinely isolated points the statistical pass rated as merely unusual.
    """
    pipeline = {"pipeline": [
        src,
        {"type": "filters.outlier", "method": "statistical",
         "mean_k": mean_k, "multiplier": multiplier},
        {"type": "filters.outlier", "method": "radius",
         "min_k": min_neighbors, "radius": radius},
        # Both filters only WRITE class 7. Nothing is deleted until here.
        {"type": "filters.range", "limits": "Classification![7:7]"},
        {"type": "writers.las", "filename": dst,
         "compression": "laszip", "forward": "all"},
    ]}
    subprocess.run(["pdal", "pipeline", "--stdin"],
                   input=json.dumps(pipeline), text=True, check=True)
```

The `filters.range` stage is the one people leave out, and leaving it out produces a file that is byte-for-byte as noisy as its input while the pipeline reports success. PDAL's outlier filters are classifiers: they set `Classification = 7` (low point / noise) and nothing more. The range expression `Classification![7:7]` means "everything except class 7" and is what actually drops the points.

The radius value is in the file's horizontal unit and should be set from the cloud's own point spacing, not guessed. A cloud with 2 cm spacing and a 35 cm radius is asking for hundreds of neighbours; the same radius on a 40 cm-spacing cloud asks for less than one.

```python
import numpy as np
import pdal


def median_point_spacing(path: str, sample: int = 200_000) -> float:
    """Median nearest-neighbour distance, from a random sample of the cloud."""
    pipe = pdal.Pipeline(json.dumps({"pipeline": [
        path, {"type": "filters.sample", "radius": 0.0},
    ]}))
    pipe.execute()
    arr = pipe.arrays[0]
    idx = np.random.default_rng(0).choice(arr.size, size=min(sample, arr.size),
                                          replace=False)
    pts = np.column_stack([arr["X"][idx], arr["Y"][idx], arr["Z"][idx]])

    from scipy.spatial import cKDTree
    d, _ = cKDTree(pts).query(pts, k=2)      # k=2: self, then nearest other
    return float(np.median(d[:, 1]))
```

Set `radius` to roughly three times the median spacing and `min_neighbors` to four, and the filter behaves the same way on a 2 cm survey and a 15 cm one.

## Edge-case matrix

| Input variant | What the naive filter does | Correct handling |
| --- | --- | --- |
| Isolated single points | Removed correctly | Radius pass, `min_k` ≥ 4 |
| Clusters of 20–50 wrong points | Kept — they are each other's neighbours | Statistical pass first, or a connected-component filter |
| Sparse but real edges of the survey | Removed as noise | Crop to the survey boundary before filtering |
| Points under a pond | Kept — locally dense | Mask water by extent, or accept and classify as noise later |
| Legitimately thin features (fences, masts) | Removed | Raise `multiplier`, exclude by height band |
| A cloud already containing class 7 | Old flags reused | Reset classification before filtering |
| Mixed-density cloud (varying texture) | Over-filters the sparse areas | Derive `radius` from local spacing, or tile and filter per tile |
| Fewer than `mean_k` points total | Filter errors or passes everything | Guard on point count before running |

The thin-feature row is the one to weigh for utility surveys. A power line or a fence post is exactly what an aggressive radius filter deletes, and there is no parameter that keeps the fence and removes the reflection plume — they look identical to a neighbourhood test. Where thin structures are the deliverable, filter by height band and leave the near-ground volume alone.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="ord-t ord-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ord-t">What each filter pass catches, and why the order matters</title>
  <desc id="ord-d">A two-row comparison. The top row shows a radius filter applied first: isolated points are removed, but a compact cluster of thirty wrong points survives because its members are each other's neighbours, and the surviving cluster is then indistinguishable from a real feature. The bottom row shows the statistical filter applied first: the cluster's mean neighbour distance is anomalous relative to the whole cloud, so it is marked, and the radius pass afterwards sweeps the remaining isolated points. A note states that a cluster is invisible to a neighbourhood count and visible to a distribution.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="60" y="52" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--accent-red)">radius first — the cluster survives</text>
  <rect x="60" y="66" width="330" height="106" rx="8" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <line x1="80" y1="150" x2="370" y2="150" stroke="var(--accent-green)" stroke-width="2.2"/>
  <g fill="var(--accent-red)" opacity="0.85">
    <circle cx="150" cy="104" r="3.2"/><circle cx="160" cy="112" r="3.2"/><circle cx="142" cy="116" r="3.2"/>
    <circle cx="154" cy="122" r="3.2"/><circle cx="166" cy="100" r="3.2"/><circle cx="138" cy="104" r="3.2"/>
  </g>
  <text x="196" y="112" text-anchor="start" font-size="11" fill="var(--text)">kept: each point has neighbours</text>
  <rect x="470" y="66" width="330" height="106" rx="8" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <line x1="490" y1="150" x2="780" y2="150" stroke="var(--accent-green)" stroke-width="2.2"/>
  <g fill="var(--accent-red)" opacity="0.85">
    <circle cx="560" cy="104" r="3.2"/><circle cx="570" cy="112" r="3.2"/><circle cx="552" cy="116" r="3.2"/>
    <circle cx="564" cy="122" r="3.2"/><circle cx="576" cy="100" r="3.2"/><circle cx="548" cy="104" r="3.2"/>
  </g>
  <text x="606" y="112" text-anchor="start" font-size="11" fill="var(--accent-red)">becomes a "feature"</text>
  <text x="60" y="222" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--accent-green)">statistical first — the cluster is marked</text>
  <rect x="60" y="236" width="330" height="106" rx="8" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <line x1="80" y1="320" x2="370" y2="320" stroke="var(--accent-green)" stroke-width="2.2"/>
  <g fill="var(--accent-red)" opacity="0.5">
    <circle cx="150" cy="274" r="3.2"/><circle cx="160" cy="282" r="3.2"/><circle cx="142" cy="286" r="3.2"/>
    <circle cx="154" cy="292" r="3.2"/><circle cx="166" cy="270" r="3.2"/><circle cx="138" cy="274" r="3.2"/>
  </g>
  <text x="200" y="282" text-anchor="start" font-size="11" fill="var(--text)">mean distance is anomalous</text>
  <rect x="470" y="236" width="330" height="106" rx="8" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <line x1="490" y1="320" x2="780" y2="320" stroke="var(--accent-green)" stroke-width="2.2"/>
  <text x="635" y="286" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">clean surface, thin features intact</text>
  <text x="430" y="376" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A neighbourhood count cannot see a cluster. A distribution over the whole cloud can.</text>
</svg>

*Figure 2 — Order is not a preference. Reversing these two passes leaves the worst artefacts in place.*

## Verification snippet

Verification here is a before-and-after on quantities that a successful filter must move in a known direction.

```python
import numpy as np
import pdal
import json


def filter_report(before: str, after: str) -> dict:
    """Quantify what the filter removed, and fail on implausible results."""
    def stats(path: str) -> dict:
        pipe = pdal.Pipeline(json.dumps({"pipeline": [path]}))
        pipe.execute()
        z = pipe.arrays[0]["Z"]
        return {"n": int(z.size), "z_min": float(z.min()), "z_max": float(z.max()),
                "z_p01": float(np.percentile(z, 1)),
                "z_p99": float(np.percentile(z, 99))}

    a, b = stats(before), stats(after)
    removed = (a["n"] - b["n"]) / a["n"]

    # A filter that removes almost nothing did not run; one that removes a
    # large share is eating the survey.
    assert 0.0001 < removed < 0.05, f"removed {removed:.2%} of points — check parameters"
    # The extremes should contract; the body of the distribution should not.
    assert b["z_max"] <= a["z_max"] and b["z_min"] >= a["z_min"]
    assert abs(b["z_p99"] - a["z_p99"]) < 0.05, "the 99th percentile moved — real surface was removed"
    return {"removed_fraction": removed, "before": a, "after": b}
```

The percentile assertion is what separates a filter from a trim. Removing outliers should collapse the min and max while leaving the first and ninety-ninth percentiles essentially untouched; if the percentiles move, the parameters are aggressive enough to be deleting surface.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="pct-t pct-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pct-t">Elevation range before and after filtering, with percentiles held fixed</title>
  <desc id="pct-d">Two vertical elevation ranges side by side. Before filtering, the full range spans from minus fourteen metres to plus four hundred and six metres, while the first and ninety-ninth percentiles sit in a narrow band between ninety-four and one hundred and thirty-one metres. After filtering, the full range has collapsed onto the percentile band while the percentiles themselves are unchanged to within two centimetres. A note states that a percentile that moves indicates the filter is removing surface rather than blunders.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="240" y="48" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">before</text>
  <text x="620" y="48" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">after</text>
  <line x1="240" y1="70" x2="240" y2="300" stroke="var(--accent-red)" stroke-width="3"/>
  <line x1="222" y1="70" x2="258" y2="70" stroke="var(--accent-red)" stroke-width="3"/>
  <line x1="222" y1="300" x2="258" y2="300" stroke="var(--accent-red)" stroke-width="3"/>
  <text x="270" y="74" text-anchor="start" font-size="11.5" fill="var(--accent-red)">max 406 m</text>
  <text x="270" y="304" text-anchor="start" font-size="11.5" fill="var(--accent-red)">min −14 m</text>
  <rect x="216" y="180" width="48" height="60" rx="4" fill="var(--primary)" opacity="0.35" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="140" y="202" text-anchor="middle" font-size="11" fill="var(--primary-700)">p99 131 m</text>
  <text x="140" y="234" text-anchor="middle" font-size="11" fill="var(--primary-700)">p01 94 m</text>
  <line x1="600" y1="176" x2="600" y2="244" stroke="var(--accent-green)" stroke-width="3"/>
  <line x1="582" y1="176" x2="618" y2="176" stroke="var(--accent-green)" stroke-width="3"/>
  <line x1="582" y1="244" x2="618" y2="244" stroke="var(--accent-green)" stroke-width="3"/>
  <text x="630" y="172" text-anchor="start" font-size="11.5" fill="var(--accent-green)">max 132 m</text>
  <text x="630" y="256" text-anchor="start" font-size="11.5" fill="var(--accent-green)">min 93 m</text>
  <rect x="576" y="180" width="48" height="60" rx="4" fill="var(--primary)" opacity="0.35" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="500" y="202" text-anchor="middle" font-size="11" fill="var(--primary-700)">p99 131 m</text>
  <text x="500" y="234" text-anchor="middle" font-size="11" fill="var(--primary-700)">p01 94 m</text>
  <text x="430" y="336" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The extremes collapse. The percentiles must not move.</text>
  <text x="430" y="360" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">That single asymmetry is the whole acceptance test for an outlier filter.</text>
</svg>

*Figure 3 — What a correct filter does to the elevation distribution, expressed as an assertion rather than a screenshot.*

## When to escalate

- **The filter removes more than a few percent of the cloud.** That is not a noise population; it is a reconstruction problem. Look at the bundle adjustment and the matching before filtering harder — [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/) covers the upstream causes.
- **Outliers concentrate in one part of the site.** A localised plume is a scene problem — water, glass, a repetitive surface — not a parameter problem. Mask the area by extent and record it, rather than tuning the whole-cloud filter around it.
- **Thin real structures are disappearing.** No neighbourhood filter can distinguish a fence from a reflection plume. Restrict filtering to a height band above the structures, or run the classification in [classifying point clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/) first and filter within classes.

## Related

- [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)
- [Resolving Memory Errors in PDAL and laspy](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/troubleshooting-point-cloud-processing-failures/resolving-memory-errors-in-pdal-and-laspy/)
- [Fixing Holes and Voids in Drone DSMs](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/fixing-holes-and-voids-in-drone-dsms/)

← [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Filtering Noise and Outliers from Dense Clouds",
  "description": "Remove photogrammetric blunders from a dense point cloud with a statistical pass followed by a radius pass, delete rather than merely label the noise class, and verify by checking that the elevation extremes collapse while the percentiles hold.",
  "step": [
    {"@type": "HowToStep", "name": "Measure the point spacing", "text": "Derive the radius parameter from the cloud's own median nearest-neighbour distance so the filter behaves identically across surveys of different resolution."},
    {"@type": "HowToStep", "name": "Run the statistical pass first", "text": "A statistical outlier filter compares each point's mean neighbour distance against the whole cloud, which is the only way to catch a compact cluster of wrong points."},
    {"@type": "HowToStep", "name": "Follow with a radius pass", "text": "A radius filter sweeps up genuinely isolated points that the statistical pass rated as merely unusual."},
    {"@type": "HowToStep", "name": "Delete the noise class", "text": "PDAL's outlier filters only set classification 7. Add a range filter excluding class 7, or the output is as noisy as the input."},
    {"@type": "HowToStep", "name": "Verify against percentiles", "text": "A correct filter collapses the elevation minimum and maximum while leaving the first and ninety-ninth percentiles unchanged."}
  ]
}
</script>
