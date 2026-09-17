---
title: "Separating Buildings from Vegetation in Point Clouds"
description: "Non-ground is not one class. Planarity, height above ground and the colour a photogrammetric point already carries, combined into a building/vegetation split that survives review."
slug: separating-buildings-from-vegetation-in-point-clouds
type: howto
breadcrumb: "Buildings vs Vegetation"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Separating Buildings from Vegetation in Point Clouds

A ground filter answers one question and leaves a second one open. After [classifying point clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/) has run, the cloud holds a ground class and an undifferentiated mass of everything else — roofs, trees, hedges, parked vehicles, scaffolding and the occasional crane. The moment a deliverable needs building footprints, canopy height, or a vegetation mask for a volume boundary, that mass has to be split.

The symptom that brings people here is usually one of two: a building-footprint extraction that returns tree crowns as buildings, or a canopy height model with rectangular holes where the roofs were counted as vegetation. Both come from using a single feature where two are needed.

## Why one feature is never enough

Height above ground separates tall things from short things and nothing more. A twelve-metre tree and a twelve-metre warehouse are identical to it. Planarity — how well a point's neighbourhood fits a plane — separates flat things from rough things, and on its own it promotes every stretch of tarmac and every flat-topped hedge into the building class.

The features are complementary because their failure modes do not overlap. A pitched roof has lower planarity than a flat one but is still far more planar than any canopy at the same height. A dense conifer can present a locally smooth surface but never at the scale of a roof plane. And the colour a photogrammetric point carries from its source imagery adds a third axis that is nearly free: a roof is rarely green, and a summer canopy almost always is.

The mistake worth naming is computing planarity at the wrong scale. Planarity is derived from the eigenvalues of the local covariance matrix over `knn` neighbours. With `knn` at 8 on a 2 cm cloud, that neighbourhood spans about 10 cm — a scale at which roof gravel is rough and leaves are smooth. The feature inverts. The neighbourhood must span at least a metre for the descriptor to mean what its name suggests.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="scale-t scale-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="scale-t">Planarity inverts when the neighbourhood is smaller than the surface texture</title>
  <desc id="scale-d">Two panels comparing a gravel roof and a leaf canopy at two neighbourhood scales. At a ten centimetre neighbourhood the roof's gravel appears rough and scores low planarity while a single leaf surface appears smooth and scores high, so the classifier's decision is inverted. At a one and a half metre neighbourhood the roof plane dominates and scores high planarity while the canopy's branching structure scores low, which is the intended behaviour. A note states that the neighbourhood must span the structure being described, not its texture.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="240" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">neighbourhood 0.1 m — inverted</text>
  <text x="640" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">neighbourhood 1.5 m — correct</text>
  <rect x="60" y="66" width="360" height="130" rx="8" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <polyline points="80,150 92,142 104,152 116,140 128,150 140,141 152,151 164,143 176,150 188,142 200,152" fill="none" stroke="var(--text-soft)" stroke-width="2"/>
  <text x="140" y="176" text-anchor="middle" font-size="11" fill="var(--text)">gravel roof</text>
  <text x="140" y="124" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">planarity 0.41</text>
  <path d="M260,152 q22,-16 44,0" fill="none" stroke="var(--accent-green)" stroke-width="2"/>
  <text x="304" y="176" text-anchor="middle" font-size="11" fill="var(--text)">one leaf</text>
  <text x="304" y="124" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">planarity 0.95</text>
  <rect x="460" y="66" width="360" height="130" rx="8" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.2"/>
  <line x1="480" y1="148" x2="620" y2="148" stroke="var(--text-soft)" stroke-width="2.4"/>
  <text x="550" y="176" text-anchor="middle" font-size="11" fill="var(--text)">roof plane</text>
  <text x="550" y="124" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">planarity 0.97</text>
  <path d="M680,160 l14,-30 l16,26 l14,-36 l16,30 l14,-22" fill="none" stroke="var(--accent-green)" stroke-width="2"/>
  <text x="716" y="180" text-anchor="middle" font-size="11" fill="var(--text)">canopy volume</text>
  <text x="716" y="118" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">planarity 0.28</text>
  <text x="430" y="248" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">A descriptor answers a question about the scale it is computed at.</text>
  <text x="430" y="276" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">On a 2 cm cloud, knn = 8 spans 10 cm. Roofs need a neighbourhood measured in metres.</text>
  <rect x="200" y="300" width="460" height="56" rx="8" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.4"/>
  <text x="430" y="324" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">rule of thumb</text>
  <text x="430" y="344" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">knn ≈ (1.5 m ÷ point spacing)² capped at 64 neighbours</text>
</svg>

*Figure 1 — The single most common cause of an inverted building mask, and its fix.*

## Minimal reproducible solution

Three features, one pass, explicit thresholds.

```python
import json
import subprocess


def split_nonground(src: str, dst: str, *, knn: int = 32,
                    planarity_min: float = 0.92, roof_min_height: float = 2.5,
                    egi_max_for_roof: float = 0.05) -> None:
    """Split non-ground points into buildings (6), high (5) and low (3) vegetation.

    The rules are evaluated in order, and each one excludes the classes already
    assigned, so a point can only be claimed once. Colour is used as a veto on
    the building class rather than as a positive vegetation test: a grey tree
    is rare, a green roof is not.
    """
    egi = "(2.0 * Green - Red - Blue) / (Red + Green + Blue + 1)"
    pipeline = {"pipeline": [
        src,
        {"type": "filters.hag_nn"},
        {"type": "filters.covariancefeatures", "knn": knn,
         "feature_set": "Dimensionality", "threads": 4},
        {"type": "filters.ferry", "dimensions": "=>ExcessGreen"},
        {"type": "filters.assign", "value": [
            f"ExcessGreen = {egi}",
            # buildings: planar, tall, and not green
            f"Classification = 6 WHERE Classification != 2"
            f" && Planarity > {planarity_min}"
            f" && HeightAboveGround > {roof_min_height}"
            f" && ExcessGreen < {egi_max_for_roof}",
            # high vegetation: tall, not already a building
            f"Classification = 5 WHERE Classification != 2 && Classification != 6"
            f" && HeightAboveGround > {roof_min_height}",
            # low vegetation: short but off the ground
            f"Classification = 3 WHERE Classification != 2 && Classification != 6"
            f" && Classification != 5 && HeightAboveGround > 0.3",
        ]},
        {"type": "writers.las", "filename": dst, "compression": "laszip",
         "forward": "all", "extra_dims": "Planarity=float,ExcessGreen=float"},
    ]}
    subprocess.run(["pdal", "pipeline", "--stdin"],
                   input=json.dumps(pipeline), text=True, check=True)
```

Using colour as a veto rather than a test is the design decision that matters. A positive rule — "green means vegetation" — misfires on green roofs, algae-covered flat roofs and any surface photographed under a green canopy's reflected light. A veto — "a building must not be strongly green" — fails safe: the worst case is a green roof landing in vegetation, which is visible and rare, rather than a whole tree line landing in buildings.

Carrying `Planarity` and `ExcessGreen` out as extra dimensions costs about eight bytes per point and buys the ability to answer "why was this classified that way" without re-running anything.

## Edge-case matrix

| Input variant | Naive behaviour | Correct handling |
| --- | --- | --- |
| Pitched roof | Planarity below a flat-roof threshold, lands in vegetation | Lower `planarity_min` to ~0.88, or segment planes and test per segment |
| Green roof / algae | Vetoed out of buildings | Accept, or disable the colour veto where known |
| Dense conifer crown | Locally smooth at small `knn`, lands in buildings | Neighbourhood ≥ 1.5 m |
| Leafless winter tree | Low excess-green, no veto applied | Colour veto contributes nothing; rely on planarity |
| Scaffolding, cranes | Tall and non-planar, lands in vegetation | Add a dedicated class by bounding box, or accept |
| Parked vehicles | Below `roof_min_height`, lands in low vegetation | Expected; exclude by area if footprints matter |
| Shaded facades (dark RGB) | Excess-green denominator near zero | The +1 term keeps it finite |
| Building under canopy | Roof points sparse, planarity unstable | No reliable automated answer; flag the region |

## Verification snippet

The useful test is not "did it run" but "does the split agree with something independent". Building footprints are usually available as a vector layer, and a spatial agreement rate against them is a one-off cost that pays for itself.

```python
import json
import numpy as np
import pdal
from shapely.geometry import Point, shape
from shapely.strtree import STRtree


def footprint_agreement(las_path: str, footprints_geojson: str,
                        sample: int = 50_000) -> dict:
    """Agreement between classified buildings and a known footprint layer."""
    geoms = [shape(f["geometry"])
             for f in json.load(open(footprints_geojson))["features"]]
    tree = STRtree(geoms)

    pipe = pdal.Pipeline(json.dumps({"pipeline": [las_path]}))
    pipe.execute()
    arr = pipe.arrays[0]
    idx = np.random.default_rng(0).choice(arr.size, size=min(sample, arr.size),
                                          replace=False)

    inside_and_building = inside = building = 0
    for i in idx:
        p = Point(float(arr["X"][i]), float(arr["Y"][i]))
        in_fp = any(geoms[j].contains(p) for j in tree.query(p))
        is_b = int(arr["Classification"][i]) == 6
        inside += in_fp
        building += is_b
        inside_and_building += in_fp and is_b

    recall = inside_and_building / inside if inside else float("nan")
    precision = inside_and_building / building if building else float("nan")
    return {"precision": precision, "recall": recall,
            "sampled": int(idx.size), "in_footprint": int(inside)}
```

Interpret the two numbers separately. Low recall with high precision means the thresholds are conservative — roofs are being missed, usually pitched ones. High recall with low precision means something else is being called a building, and the usual culprit is a flat-topped hedge or a stretch of raised hardstanding that cleared the height test.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="pr-t pr-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pr-t">Reading precision and recall against a footprint layer</title>
  <desc id="pr-d">A two-by-two grid of outcomes. High precision with low recall means conservative thresholds missing pitched roofs, and the fix is to lower the planarity cutoff. Low precision with high recall means non-buildings are being claimed, usually flat hedges or raised hardstanding, and the fix is to raise the height floor. Low on both means the neighbourhood scale is wrong and planarity is meaningless. High on both is the target state. A note observes that the two numbers point at different parameters, which is why a single accuracy figure is not actionable.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="270" y="52" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">low recall</text>
  <text x="620" y="52" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">high recall</text>
  <text x="76" y="140" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)" transform="rotate(-90 76 140)">high prec.</text>
  <text x="76" y="290" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)" transform="rotate(-90 76 290)">low prec.</text>
  <rect x="110" y="70" width="320" height="140" rx="9" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="270" y="106" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">conservative</text>
  <text x="270" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">pitched roofs missed</text>
  <text x="270" y="160" text-anchor="middle" font-size="11.5" fill="var(--text)">fix: lower planarity_min</text>
  <text x="270" y="186" text-anchor="middle" font-size="11" fill="var(--muted)">to about 0.88</text>
  <rect x="460" y="70" width="320" height="140" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="620" y="112" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">target state</text>
  <text x="620" y="144" text-anchor="middle" font-size="11.5" fill="var(--text)">record the thresholds and move on</text>
  <text x="620" y="176" text-anchor="middle" font-size="11" fill="var(--muted)">re-measure when the season changes</text>
  <rect x="110" y="226" width="320" height="140" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="270" y="262" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">scale is wrong</text>
  <text x="270" y="290" text-anchor="middle" font-size="11.5" fill="var(--text)">planarity means nothing here</text>
  <text x="270" y="316" text-anchor="middle" font-size="11.5" fill="var(--text)">fix: raise knn to span ~1.5 m</text>
  <text x="270" y="342" text-anchor="middle" font-size="11" fill="var(--muted)">check point spacing first</text>
  <rect x="460" y="226" width="320" height="140" rx="9" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="620" y="262" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">over-claiming</text>
  <text x="620" y="290" text-anchor="middle" font-size="11.5" fill="var(--text)">flat hedges, raised hardstanding</text>
  <text x="620" y="316" text-anchor="middle" font-size="11.5" fill="var(--text)">fix: raise roof_min_height</text>
  <text x="620" y="342" text-anchor="middle" font-size="11" fill="var(--muted)">and keep the colour veto on</text>
</svg>

*Figure 2 — Two numbers, four diagnoses, four different parameters. A single "accuracy" figure collapses this into something nobody can act on.*

<svg viewBox="24 84 812 256" role="img" aria-labelledby="ord2-t ord2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ord2-t">Rule evaluation order and what each rule may still claim</title>
  <desc id="ord2-d">A horizontal cascade of four rule stages. Ground is assigned first and is never revisited. The building rule may claim only points that are not ground. The high vegetation rule may claim only points that are neither ground nor building. The low vegetation rule may claim only what remains above a thirty centimetre height floor. Each stage shows the share of a typical site cloud it claims, from sixty-one percent ground down to four percent low vegetation, with nine percent left unclassified. A note states that writing the exclusions into every rule is what makes the cascade order-independent to read and re-runnable.</desc>
  <rect class="svg-canvas" x="24" y="84" width="812" height="256" fill="var(--surface)"/>
  <defs>
    <marker id="ord2-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.7" opacity="0.5" marker-end="url(#ord2-arrow)">
    <path d="M220,150 L246,150"/>
    <path d="M414,150 L440,150"/>
    <path d="M608,150 L634,150"/>
  </g>
  <rect x="40" y="100" width="180" height="100" rx="9" fill="var(--accent-gold)" opacity="0.22" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="130" y="132" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">ground (2)</text>
  <text x="130" y="158" text-anchor="middle" font-size="11.5" fill="var(--text)">from SMRF</text>
  <text x="130" y="182" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">61%</text>
  <rect x="248" y="100" width="166" height="100" rx="9" fill="var(--primary)" opacity="0.22" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="331" y="132" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">building (6)</text>
  <text x="331" y="158" text-anchor="middle" font-size="11.5" fill="var(--text)">planar · tall · not green</text>
  <text x="331" y="182" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">8%</text>
  <rect x="442" y="100" width="166" height="100" rx="9" fill="var(--accent-green)" opacity="0.24" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="525" y="132" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">high veg (5)</text>
  <text x="525" y="158" text-anchor="middle" font-size="11.5" fill="var(--text)">tall, not a building</text>
  <text x="525" y="182" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">18%</text>
  <rect x="636" y="100" width="184" height="100" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.6"/>
  <text x="728" y="132" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-violet)">low veg (3)</text>
  <text x="728" y="158" text-anchor="middle" font-size="11.5" fill="var(--text)">above 0.3 m only</text>
  <text x="728" y="182" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">4%</text>
  <text x="430" y="252" text-anchor="middle" font-size="12" fill="var(--text)">remaining 9% stays unclassified — which is the honest answer for it</text>
  <text x="430" y="292" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Every rule names the classes it may not touch.</text>
  <text x="430" y="320" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">That is what makes the cascade safe to re-run and readable out of order.</text>
</svg>

*Figure 3 — The cascade, with a typical mixed-use site's shares. The unclassified remainder is a feature: forcing every point into a class hides the ambiguity rather than resolving it.*

## Calibrating the thresholds on a site you know

Default thresholds are a starting point, not an answer. The values that work on a suburban business park fail on a livestock farm with polytunnels, and both fail on a construction site where the "buildings" are shipping containers and partially erected steel frames. Calibration takes about twenty minutes per site type and only has to happen once.

The procedure is to pick one small area where the truth is obvious — a block of four known buildings and a stand of known trees — and sweep the two thresholds over it, reading the precision and recall at each combination rather than choosing by eye.

```python
import itertools
import numpy as np


def sweep_thresholds(features: np.ndarray, truth: np.ndarray,
                     planarity_grid=(0.86, 0.89, 0.92, 0.95),
                     height_grid=(1.5, 2.0, 2.5, 3.5)) -> list[dict]:
    """Grid-search the two building thresholds against a hand-labelled patch.

    `features` carries Planarity and HeightAboveGround per point; `truth` is a
    boolean array that is True for points a reviewer called building.
    """
    rows = []
    for pmin, hmin in itertools.product(planarity_grid, height_grid):
        pred = (features["Planarity"] > pmin) & (features["HeightAboveGround"] > hmin)
        tp = int(np.count_nonzero(pred & truth))
        fp = int(np.count_nonzero(pred & ~truth))
        fn = int(np.count_nonzero(~pred & truth))
        rows.append({
            "planarity_min": pmin, "min_height": hmin,
            "precision": tp / (tp + fp) if tp + fp else 0.0,
            "recall": tp / (tp + fn) if tp + fn else 0.0,
        })
    return sorted(rows, key=lambda r: -(2 * r["precision"] * r["recall"]
                                        / max(r["precision"] + r["recall"], 1e-9)))
```

Two things usually emerge from the sweep. The first is that the surface is flat near the optimum — several combinations score within a percentage point of each other, which means the exact value does not matter and arguing about it is wasted effort. The second is that the ridge runs diagonally: a lower planarity cutoff can be compensated by a higher height floor, because both exclude the same population of flat low clutter. Knowing the shape of that trade-off is more useful than knowing the peak, because it tells you which knob to turn when a new site misbehaves.

Record the chosen pair per site type in the job definition rather than in code. A pipeline that reads thresholds from the job is one where a new site type is a configuration change; a pipeline with the numbers inline is one where it is a release.

## When to escalate

- **Precision and recall are both poor after fixing the scale.** The reconstruction is probably too sparse on roofs — a common outcome when flight overlap was tuned for terrain rather than structures. See [calculating optimal flight overlap for Python processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/).
- **The site has buildings under canopy.** Photogrammetry has no data there at all, and no classifier can produce it. Flag the region and state it in the deliverable.
- **Footprints are the actual deliverable.** Point classification is the wrong tool for a vector product; extract planes and fit polygons instead, using this classification only as the input mask.

## Related

- [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)
- [Fixing Misclassified Ground Under Dense Canopy](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/fixing-misclassified-ground-under-dense-canopy/)
- [Removing Vegetation from DTM Ground Surfaces](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/generating-dsm-and-dtm-from-point-clouds-with-pdal/removing-vegetation-from-dtm-ground-surfaces/)

← [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Separating Buildings from Vegetation in Point Clouds",
  "description": "Split the non-ground class of a photogrammetric point cloud into buildings and vegetation using planarity at the correct neighbourhood scale, height above ground, and colour as a veto, then measure the result against a footprint layer.",
  "step": [
    {"@type": "HowToStep", "name": "Set the neighbourhood to span the structure", "text": "Planarity computed over a neighbourhood smaller than the surface texture inverts the classification. Choose knn so the neighbourhood spans roughly one and a half metres."},
    {"@type": "HowToStep", "name": "Compute height above ground first", "text": "Every subsequent rule is expressed relative to the ground surface, which is the only frame that behaves the same on a slope as on flat ground."},
    {"@type": "HowToStep", "name": "Use colour as a veto, not a test", "text": "Require that a building candidate is not strongly green rather than asserting that green points are vegetation, so the failure mode is a green roof rather than a whole tree line."},
    {"@type": "HowToStep", "name": "Measure against known footprints", "text": "Sample the classified cloud against a vector footprint layer and read precision and recall separately, because each points at a different parameter."}
  ]
}
</script>
