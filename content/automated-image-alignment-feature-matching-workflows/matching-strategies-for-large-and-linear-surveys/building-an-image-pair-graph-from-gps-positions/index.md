---
title: "Building an Image Pair Graph from GPS Positions"
description: "Turning EXIF positions into a candidate pair list: projecting to a metric frame, deriving the radius from the footprint, handling terrain relief, and checking connectivity before matching."
slug: building-an-image-pair-graph-from-gps-positions
type: howto
breadcrumb: "Pair Graph from GPS"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Building an Image Pair Graph from GPS Positions

Feature matching over every pair of a large survey is not slow, it is infeasible — fifty million comparisons for ten thousand images. The single most effective reduction uses information the survey already carries: two frames taken far apart cannot overlap, so their pair never needs testing.

Doing that correctly takes more than a distance threshold. The positions are in degrees and the threshold is in metres, the right radius depends on the altitude and the sensor, terrain relief changes the footprint, and a radius that is slightly too small fragments the reconstruction in a way that looks like a matching failure. This page covers each of those, as the implementation detail behind [matching strategies for large and linear surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/).

## Working in a metric frame

EXIF positions are latitude and longitude in degrees, and a degree is not a distance. A degree of longitude is 111 km at the equator and 71 km at 50° north, so a threshold in degrees is a different threshold at every latitude and a different one in each axis.

Projecting to a local metric frame before doing any geometry removes the problem entirely and costs one transformation. An east-north-up frame centred on the survey is the natural choice: distances are metres, the axes are orthogonal, and nothing about the arithmetic depends on where the site is.

```python
import numpy as np
from pyproj import CRS, Transformer


def to_local_enu(lat: np.ndarray, lon: np.ndarray, alt: np.ndarray) -> dict:
    """Project geographic positions into a local metric frame.

    A transverse Mercator centred on the survey keeps distortion under a part
    per million across any site a drone can fly, so distances in the frame
    are metres to well within the accuracy anything downstream needs.
    """
    lat0, lon0 = float(np.mean(lat)), float(np.mean(lon))
    local = CRS.from_proj4(
        f"+proj=tmerc +lat_0={lat0} +lon_0={lon0} +k=1 +x_0=0 +y_0=0 "
        "+ellps=WGS84 +units=m +no_defs")
    transformer = Transformer.from_crs(CRS.from_epsg(4326), local, always_xy=True)
    east, north = transformer.transform(lon, lat)
    return {"enu": np.column_stack([east, north, alt]),
            "origin": (lat0, lon0), "crs": local.to_proj4()}
```

## Deriving the radius from the geometry

The radius should be the distance beyond which two frames cannot share ground, which follows from the sensor and the altitude rather than from experience.

```python
import numpy as np


def footprint_width(altitude_m: float, sensor_width_mm: float,
                    focal_mm: float) -> float:
    """Ground width covered by one frame, from the sensor geometry."""
    return altitude_m * sensor_width_mm / max(focal_mm, 1e-9)


def pair_radius(altitude_m: float, sensor_width_mm: float, focal_mm: float,
                *, relief_m: float = 0.0, margin: float = 1.15) -> dict:
    """Radius within which two frames may overlap.

    Relief matters in the direction that surprises people: ground closer to
    the aircraft has a smaller footprint, so a hilltop reduces the overlap
    and the radius must be computed at the lowest altitude above ground
    anywhere in the survey rather than at the nominal one.
    """
    effective_altitude = max(altitude_m - relief_m, 1.0)
    width = footprint_width(effective_altitude, sensor_width_mm, focal_mm)
    return {"footprint_m": width, "radius_m": width * margin,
            "effective_altitude_m": effective_altitude,
            "note": ("relief reduces the footprint on high ground, so the radius is "
                     "computed there" if relief_m > 0 else "flat-terrain assumption")}
```

Computing at the *lowest* height above ground is the conservative choice and the right one. A survey flown at 100 m over a site with a 40 m hill has a footprint on the hilltop that is only 60 % of the one in the valley, and a radius derived from the nominal altitude will exclude genuine overlaps exactly where the terrain is most interesting.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="fp-t fp-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fp-t">How terrain relief shrinks the frame footprint and the overlap</title>
  <desc id="fp-d">A cross-section showing an aircraft flying a constant barometric altitude over terrain with a forty metre hill. Over the valley the height above ground is one hundred metres and the frame footprint is one hundred and twenty metres wide, giving generous overlap between consecutive frames. Over the hilltop the height above ground is sixty metres and the footprint is seventy-two metres, so consecutive frames overlap far less. A note states that a pair radius derived from the nominal altitude excludes genuine overlaps exactly where the terrain is most complex.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="60" y1="70" x2="800" y2="70" stroke="var(--primary)" stroke-width="2.4"/>
  <text x="120" y="60" text-anchor="start" font-size="11" fill="var(--primary-700)">constant flight altitude</text>
  <polyline points="60,300 220,296 340,294 430,240 520,236 620,292 800,296" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="80" y="322" text-anchor="start" font-size="11" fill="var(--accent-green)">terrain</text>
  <g stroke="var(--accent-gold)" stroke-width="1.5" opacity="0.8">
    <line x1="160" y1="76" x2="90" y2="296"/><line x1="160" y1="76" x2="230" y2="296"/>
    <line x1="260" y1="76" x2="190" y2="296"/><line x1="260" y1="76" x2="330" y2="294"/>
  </g>
  <text x="180" y="200" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">120 m footprint</text>
  <g stroke="var(--accent-red)" stroke-width="1.5" opacity="0.8">
    <line x1="440" y1="76" x2="398" y2="240"/><line x1="440" y1="76" x2="482" y2="238"/>
    <line x1="500" y1="76" x2="458" y2="238"/><line x1="500" y1="76" x2="542" y2="236"/>
  </g>
  <text x="470" y="180" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">72 m footprint</text>
  <text x="470" y="272" text-anchor="middle" font-size="11" fill="var(--text)">40 m hill</text>
  <text x="430" y="352" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The footprint shrinks where the ground rises, and so does the overlap.</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A radius from the nominal altitude excludes pairs exactly where the terrain is most complex.</text>
</svg>

*Figure 1 — Why the radius is computed at the lowest height above ground rather than the nominal altitude.*

## Building the graph

```python
import numpy as np
from scipy.spatial import cKDTree


def build_pair_graph(enu: np.ndarray, radius_m: float,
                     *, sequential_window: int = 4,
                     max_pairs_per_image: int = 400) -> dict:
    """Candidate pairs from position, plus capture-order neighbours.

    Capping per image rather than globally keeps the graph even: a global cap
    truncated in index order would leave the end of a survey unmatched, which
    is a failure mode that produces a reconstruction missing its last lines.
    """
    tree = cKDTree(enu[:, :2])
    pairs = set()

    for i in range(len(enu)):
        neighbours = tree.query_ball_point(enu[i, :2], radius_m)
        neighbours = [j for j in neighbours if j != i]
        if len(neighbours) > max_pairs_per_image:
            distances = np.linalg.norm(enu[neighbours, :2] - enu[i, :2], axis=1)
            keep = np.argsort(distances)[:max_pairs_per_image]
            neighbours = [neighbours[k] for k in keep]
        for j in neighbours:
            pairs.add((min(i, j), max(i, j)))

    for i in range(len(enu)):
        for j in range(i + 1, min(i + sequential_window + 1, len(enu))):
            pairs.add((i, j))

    return {"pairs": sorted(pairs), "count": len(pairs),
            "mean_per_image": 2 * len(pairs) / max(len(enu), 1)}
```

<svg viewBox="0 0 880 372" role="img" aria-labelledby="pairgraph-t pairgraph-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pairgraph-t">What a position-derived pair graph must include beyond nearest neighbours</title>
  <desc id="pairgraph-d">Three rows. Along-track neighbours are the obvious pairs and are what a naive radius query returns, but a graph containing only these produces a chain that drifts, because nothing ties one flight line to the next. Cross-track pairs between adjacent lines are what make the block rigid, and they are the pairs a simple distance threshold under-weights because side overlap is smaller than forward overlap. Loop closures, where the flight revisits an earlier area, are few in number and disproportionately valuable, because they are the only observations that constrain accumulated drift.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">along-track neighbours</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">what a naive radius query returns — a chain that drifts</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">cross-track pairs</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">what makes the block rigid; under-weighted by a plain distance threshold</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">loop closures</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">few, and the only observations that constrain accumulated drift</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A graph of along-track pairs alone reconstructs beautifully and is bent.</text>
</svg>

*Figure 3 — Three pair types, and only the first is found by accident.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Threshold in degrees | Different radius per latitude and axis | Project to a metric frame |
| Nominal altitude used with relief | Pairs missing on high ground | Compute at the lowest height above ground |
| Missing positions on some frames | Those frames get no spatial pairs | Sequential window covers them |
| Wrong positions | Wrong pairs both ways | Sanity-check positions first |
| Very dense capture | Hundreds of neighbours per image | Cap per image, nearest first |
| Two flights merged | Spurious long-distance pairs | Split by time gap before pairing |
| Variable altitude survey | One radius is wrong everywhere | Per-image radius from each frame's altitude |
| Oblique orbit around a structure | Positions close, views opposed | Add appearance candidates |

The oblique-orbit row is a genuine limitation of position-based pairing. Two frames on opposite sides of a building are metres apart and share no ground at all, while two frames on the same side are further apart and overlap completely. Position alone cannot tell them apart, and the remedy is appearance-based candidates or gimbal-attitude filtering.

```python
import numpy as np


def filter_by_view_direction(enu: np.ndarray, yaw_deg: np.ndarray,
                             pairs: list, *, max_angle_deg: float = 100.0) -> list:
    """Drop pairs whose cameras were pointing in incompatible directions.

    Two frames a few metres apart looking in opposite directions share no
    ground, and testing the pair wastes matching time and occasionally
    produces a confident wrong match on a repetitive facade.
    """
    yaw = np.radians(np.asarray(yaw_deg, dtype=float))
    direction = np.column_stack([np.cos(yaw), np.sin(yaw)])
    limit = np.cos(np.radians(max_angle_deg))
    return [(i, j) for i, j in pairs
            if float(direction[i] @ direction[j]) > limit]
```

## Verification snippet

```python
import networkx as nx
import numpy as np


def verify_pair_graph(pairs: list, n_images: int,
                      *, min_median_degree: int = 8) -> dict:
    """Connectivity and redundancy checks before any matching runs."""
    graph = nx.Graph()
    graph.add_nodes_from(range(n_images))
    graph.add_edges_from(pairs)

    components = list(nx.connected_components(graph))
    degrees = np.array([d for _, d in graph.degree()])
    problems = []

    if len(components) > 1:
        sizes = sorted((len(c) for c in components), reverse=True)
        problems.append(f"{len(components)} components, largest {sizes[0]} of {n_images} "
                        "— the reconstruction will fragment")
    if float(np.median(degrees)) < min_median_degree:
        problems.append(f"median degree {np.median(degrees):.0f} is below "
                        f"{min_median_degree} — single match failures will disconnect images")
    isolated = int((degrees == 0).sum())
    if isolated:
        problems.append(f"{isolated} images have no candidate pairs at all")

    return {"components": len(components), "median_degree": float(np.median(degrees)),
            "min_degree": int(degrees.min()), "isolated": isolated,
            "problems": problems, "ready": not problems}
```

Running this before matching converts hours of wasted compute into a message. A disconnected graph will always produce a fragmented reconstruction, and it takes a second to detect and minutes to fix by widening the radius.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="deg-t deg-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="deg-t">Median graph degree and reconstruction outcome against pair radius</title>
  <desc id="deg-d">Two curves against the pair radius expressed as a multiple of the frame footprint, from zero point six to two times. Median graph degree rises from three at zero point six to twenty-six at two times. Reconstruction success, shown as the fraction of images included, is only sixty percent at zero point six, rises steeply to ninety-nine percent by one point one and is flat thereafter. A knee is marked at one point one five, where connectivity is achieved and the pair count has not yet begun to grow quadratically for nothing.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="110" y1="60" x2="110" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="110" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="140" y="302">0.6×</text><text x="290" y="302">0.9×</text>
    <text x="440" y="302">1.15×</text><text x="600" y="302">1.5×</text><text x="770" y="302">2.0×</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">pair radius, as a multiple of the frame footprint</text>
  <polyline points="140,266 290,218 440,168 600,116 770,72" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <text x="620" y="108" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--primary-700)">median degree</text>
  <polyline points="140,224 290,142 440,88 600,84 770,82" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="300" y="120" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">images reconstructed</text>
  <circle cx="440" cy="88" r="7" fill="var(--accent-gold)"/>
  <text x="452" y="70" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-gold)">the knee — 99 % at the smallest radius</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Beyond the knee the pair count keeps growing quadratically and the outcome does not improve.</text>
</svg>

*Figure 2 — Where to choose the radius, measured on the survey rather than assumed.*

## Splitting merged flights before pairing

A directory containing two flights produces spatial pairs between them wherever they overlap, which is usually correct, and sequential pairs across the join, which is not: the last frame of one flight and the first of the next are adjacent in index order and may be kilometres apart.

```python
import numpy as np


def split_by_time_gap(timestamps_s: np.ndarray, *, gap_s: float = 600.0) -> list[dict]:
    """Group frames into flights by looking for long gaps in capture time."""
    order = np.argsort(timestamps_s)
    t = np.asarray(timestamps_s, dtype=float)[order]
    breaks = np.flatnonzero(np.diff(t) > gap_s) + 1
    groups = np.split(order, breaks)
    return [{"flight": i, "indices": g.tolist(),
             "duration_min": float((t[breaks[i - 1] if i else 0] - t[0]) / 60)}
            for i, g in enumerate(groups)]
```

Sequential pairing should then run within each flight rather than across the whole directory, which is a one-line change and removes a small population of nonsensical pairs that occasionally produce a confident wrong match.

## When to escalate

- **The graph is disconnected at every radius.** Coverage has a genuine gap — the survey missed an area, or a section was flown at a different altitude. Widening will not bridge it.
- **Positions are present and the graph still fragments.** Check the positions first; a hemisphere or datum error produces exactly this.
- **The survey has no positions.** Fall back to appearance-based pairing, covered in [using vocabulary trees for large dataset matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/using-vocabulary-trees-for-large-dataset-matching/).

## Related

- [Matching Strategies for Large and Linear Surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/)
- [Using Vocabulary Trees for Large Dataset Matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/using-vocabulary-trees-for-large-dataset-matching/)
- [How to Validate EXIF GPS Data Before Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/)

← [Matching Strategies for Large and Linear Surveys](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/matching-strategies-for-large-and-linear-surveys/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Building an Image Pair Graph from GPS Positions",
  "description": "Turn EXIF camera positions into a candidate matching pair list: project to a local metric frame, derive the radius from the sensor footprint at the lowest height above ground, cap per image, and verify the graph's connectivity before matching.",
  "step": [
    {"@type": "HowToStep", "name": "Project to a metric frame first", "text": "A degree is not a distance and varies with latitude and axis, so a threshold applied to geographic coordinates is a different threshold everywhere."},
    {"@type": "HowToStep", "name": "Derive the radius from the footprint", "text": "Compute it at the lowest height above ground in the survey, because a hilltop has a smaller footprint and less overlap than the nominal altitude implies."},
    {"@type": "HowToStep", "name": "Cap candidates per image, not globally", "text": "A global cap truncated in index order leaves the end of a survey unmatched, producing a reconstruction missing its last flight lines."},
    {"@type": "HowToStep", "name": "Split merged flights before sequential pairing", "text": "The last frame of one flight and the first of the next are adjacent in index order and may be kilometres apart."},
    {"@type": "HowToStep", "name": "Verify connectivity before matching", "text": "A disconnected graph always produces a fragmented reconstruction, and detecting it takes a second where discovering it takes hours."}
  ]
}
</script>
