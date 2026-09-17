---
title: "Fixing Missing or Mismatched Band Metadata"
description: "A five-band stack whose third band might be red edge. Recovering band identity from wavelength, statistics and correlation, then writing it back so the question never recurs."
slug: fixing-missing-or-mismatched-band-metadata
type: howto
breadcrumb: "Band Metadata"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Fixing Missing or Mismatched Band Metadata

A reflectance stack arrives from a subcontractor with five bands and no descriptions. The pipeline needs red and near-infrared. Band 3 and band 5 look about right, and an NDVI computed from them produces a plausible map of the field.

It may well be an NDVI. It may also be a normalised difference between red edge and near-infrared, which is NDRE and has different values, a different saturation point and different agronomic meaning. Nothing in the raster distinguishes them, and the map looks the same either way.

This page covers recovering band identity from the data when the metadata is absent, detecting a mismatch when it is present but wrong, and writing it back so the question is asked once. It is part of the diagnostic sequence in [troubleshooting multispectral and thermal failures](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/troubleshooting-multispectral-and-thermal-failures/).

## Why band identity is not obvious from the data

The temptation is to identify bands by their statistics — near-infrared is the brightest over vegetation, red the darkest — and that works until it does not.

Over a field of healthy crop the ordering is reliable: near-infrared is far brighter than red edge, which is brighter than green, which is brighter than red and blue. Over bare soil the ordering compresses and can invert between adjacent bands. Over a site that is mostly hardstanding, all five bands are similar and the ordering is close to arbitrary.

Correlation between bands is more robust. Adjacent bands are strongly correlated because the underlying reflectance spectrum is smooth, so the correlation matrix has a characteristic band structure: each band correlates most with its neighbours in wavelength. That structure survives a wide range of scenes and recovers the *ordering* even when it cannot pin an absolute identity.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="bid-t bid-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bid-t">Correlation structure of a five-band stack recovers the wavelength ordering</title>
  <desc id="bid-d">A five by five correlation matrix between the bands of an unlabelled stack. The values fall away from the diagonal in a regular pattern: adjacent bands correlate above zero point nine, bands two apart around zero point seven, and the extremes around zero point four. That monotonic decay identifies the wavelength ordering of the bands even when their absolute identity is unknown. A note adds that the red edge to near-infrared step breaks the pattern slightly, which is itself a useful marker.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <g font-size="11.5" font-weight="650" fill="var(--text)" text-anchor="middle">
    <text x="330" y="76">b1</text><text x="410" y="76">b2</text><text x="490" y="76">b3</text>
    <text x="570" y="76">b4</text><text x="650" y="76">b5</text>
  </g>
  <g font-size="11.5" font-weight="650" fill="var(--text)" text-anchor="end">
    <text x="280" y="116">b1</text><text x="280" y="172">b2</text><text x="280" y="228">b3</text>
    <text x="280" y="284">b4</text><text x="280" y="340">b5</text>
  </g>
  <g stroke="var(--border)" stroke-width="1">
    <rect x="294" y="90" width="72" height="40" fill="var(--primary)" opacity="0.75"/>
    <rect x="374" y="90" width="72" height="40" fill="var(--primary)" opacity="0.62"/>
    <rect x="454" y="90" width="72" height="40" fill="var(--primary)" opacity="0.42"/>
    <rect x="534" y="90" width="72" height="40" fill="var(--primary)" opacity="0.28"/>
    <rect x="614" y="90" width="72" height="40" fill="var(--primary)" opacity="0.2"/>
    <rect x="294" y="146" width="72" height="40" fill="var(--primary)" opacity="0.62"/>
    <rect x="374" y="146" width="72" height="40" fill="var(--primary)" opacity="0.75"/>
    <rect x="454" y="146" width="72" height="40" fill="var(--primary)" opacity="0.6"/>
    <rect x="534" y="146" width="72" height="40" fill="var(--primary)" opacity="0.4"/>
    <rect x="614" y="146" width="72" height="40" fill="var(--primary)" opacity="0.26"/>
    <rect x="294" y="202" width="72" height="40" fill="var(--primary)" opacity="0.42"/>
    <rect x="374" y="202" width="72" height="40" fill="var(--primary)" opacity="0.6"/>
    <rect x="454" y="202" width="72" height="40" fill="var(--primary)" opacity="0.75"/>
    <rect x="534" y="202" width="72" height="40" fill="var(--primary)" opacity="0.58"/>
    <rect x="614" y="202" width="72" height="40" fill="var(--primary)" opacity="0.34"/>
    <rect x="294" y="258" width="72" height="40" fill="var(--primary)" opacity="0.28"/>
    <rect x="374" y="258" width="72" height="40" fill="var(--primary)" opacity="0.4"/>
    <rect x="454" y="258" width="72" height="40" fill="var(--primary)" opacity="0.58"/>
    <rect x="534" y="258" width="72" height="40" fill="var(--primary)" opacity="0.75"/>
    <rect x="614" y="258" width="72" height="40" fill="var(--primary)" opacity="0.52"/>
    <rect x="294" y="314" width="72" height="40" fill="var(--primary)" opacity="0.2"/>
    <rect x="374" y="314" width="72" height="40" fill="var(--primary)" opacity="0.26"/>
    <rect x="454" y="314" width="72" height="40" fill="var(--primary)" opacity="0.34"/>
    <rect x="534" y="314" width="72" height="40" fill="var(--primary)" opacity="0.52"/>
    <rect x="614" y="314" width="72" height="40" fill="var(--primary)" opacity="0.75"/>
  </g>
  <text x="430" y="386" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Correlation decays monotonically from the diagonal — the bands are in wavelength order.</text>
  <text x="430" y="410" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The step between red edge and near-infrared breaks the pattern slightly, which marks it.</text>
</svg>

*Figure 1 — Structure that survives most scenes, and recovers the ordering when the labels are gone.*

## Minimal reproducible solution

```python
import numpy as np
import rasterio


CANONICAL = [("blue", 475.0), ("green", 560.0), ("red", 668.0),
             ("red_edge", 717.0), ("nir", 840.0)]


def infer_band_order(stack_path: str, *, sample: int = 200_000) -> dict:
    """Recover the wavelength ordering of an unlabelled stack.

    The correlation matrix of a smooth spectrum decays monotonically from the
    diagonal, so the permutation that makes it do so is the wavelength order.
    With five bands there are only 120 permutations, so an exhaustive search
    is cheaper and more reliable than any heuristic.
    """
    import itertools

    with rasterio.open(stack_path) as src:
        n = src.count
        arr = src.read(masked=True).filled(np.nan).reshape(n, -1)

    good = np.isfinite(arr).all(axis=0)
    cols = np.flatnonzero(good)
    if cols.size > sample:
        cols = np.random.default_rng(0).choice(cols, size=sample, replace=False)
    corr = np.corrcoef(arr[:, cols])

    def monotonic_score(order):
        c = corr[np.ix_(order, order)]
        score = 0.0
        for i in range(n):
            for j in range(i + 2, n):
                score += float(c[i, j - 1] - c[i, j])   # should decay with distance
        return score

    best = max(itertools.permutations(range(n)), key=monotonic_score)
    # The ordering is recovered up to reversal; near-infrared is the brightest
    # band over vegetation, which breaks the tie.
    means = np.nanmean(arr, axis=1)
    if means[best[0]] > means[best[-1]]:
        best = tuple(reversed(best))

    return {"order_indices": [int(i) + 1 for i in best],
            "suggested_names": [name for name, _ in CANONICAL][:n],
            "confidence": float(monotonic_score(best)),
            "note": "ordering inferred from correlation structure; verify before use"}
```

The reversal tie-break uses the one statistic that is reliable across almost every scene: over any vegetated area, near-infrared is the brightest band by a wide margin. Over a site with no vegetation at all the inference should not be trusted, and the function's note says so.

## Detecting a mismatch when metadata is present

Wrong metadata is worse than absent metadata, because nothing prompts a check. The test is whether the declared identities are consistent with the data.

```python
import numpy as np
import rasterio


def validate_band_labels(stack_path: str) -> dict:
    """Are the declared band names consistent with what the pixels show?"""
    with rasterio.open(stack_path) as src:
        names = [d or "" for d in src.descriptions]
        arr = src.read(masked=True).filled(np.nan).reshape(src.count, -1)

    means = {n: float(np.nanmean(arr[i])) for i, n in enumerate(names) if n}
    problems = []

    if "nir" in means and "red" in means and means["nir"] <= means["red"]:
        problems.append("the band labelled nir is not brighter than the one labelled "
                        "red — the labels are probably wrong")
    if "red_edge" in means and "nir" in means and means["red_edge"] > means["nir"]:
        problems.append("red_edge is brighter than nir, which does not happen over "
                        "vegetation")
    if "blue" in means and "green" in means and means["blue"] > means["green"] * 1.3:
        problems.append("blue is much brighter than green — check the ordering")

    return {"means": means, "problems": problems,
            "verdict": "labels consistent with the data" if not problems else
                       "labels disagree with the pixel statistics"}
```

<svg viewBox="0 0 880 372" role="img" aria-labelledby="bandmeta-t bandmeta-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="bandmeta-t">Three metadata failures and what each produces downstream</title>
  <desc id="bandmeta-d">Three rows. Bands in an unexpected order, with no descriptions to detect it, produces an index computed from the wrong two bands, which yields a plausible raster with an inverted or meaningless pattern. A missing nodata declaration produces statistics that silently include the border, biasing every plot mean toward whatever the fill value happens to be. A missing or wrong scale factor produces reflectance values in the thousands or in the thousandths, which is obvious when someone looks and invisible to any automated threshold expressed in the wrong units.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">unexpected band order</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">an index from the wrong two bands — plausible raster, meaningless pattern</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">missing nodata</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">statistics include the border, biasing every plot toward the fill value</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">missing or wrong scale</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">reflectance in the thousands — invisible to a threshold in wrong units</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">All three pass every structural check the file format can perform.</text>
</svg>

*Figure 3 — Three failures no format validator will catch.*

## Edge-case matrix

| Situation | Handling |
| --- | --- |
| No descriptions at all | Infer the ordering, verify, then write them |
| Descriptions present but wrong | Validate against statistics; trust the data |
| Scene with no vegetation | Inference unreliable; obtain the sensor's spec |
| Fewer than five bands | Inference still works; fewer permutations |
| Duplicate descriptions | A writer error; re-derive and re-label |
| Wavelength tags but no names | Sort by wavelength and name canonically |
| Bands from two sensors merged | Ordering is not monotonic; do not infer |
| A thermal band in the stack | Excluded from the correlation structure |

The merged-sensor row is the one where inference must be refused rather than attempted. A stack assembled from two rigs has no single smooth spectrum underlying it, so the correlation structure the method relies on is not there, and a confident wrong answer is the likely output.

## Verification snippet

```python
import numpy as np


def verify_with_known_surface(bands: dict[str, np.ndarray],
                              vegetation_mask: np.ndarray) -> dict:
    """Confirm band identity against the known spectrum of healthy vegetation.

    A vegetated surface has a characteristic shape: low in blue and red,
    moderate in green, rising steeply through red edge to a high plateau in
    near-infrared. Any labelling that does not reproduce it is wrong.
    """
    profile = {name: float(np.nanmedian(arr[vegetation_mask & np.isfinite(arr)]))
               for name, arr in bands.items()}
    expected_order = ["blue", "red", "green", "red_edge", "nir"]
    present = [b for b in expected_order if b in profile]
    values = [profile[b] for b in present]

    ascending = all(values[i] <= values[i + 1] * 1.15 for i in range(len(values) - 1))
    return {"profile": profile, "expected_order": present,
            "matches_vegetation_spectrum": ascending,
            "note": ("labels reproduce the vegetation spectrum" if ascending else
                     "the labelled bands do not form a vegetation spectrum")}
```

Checking against the vegetation spectrum is the strongest available verification because it uses physics rather than convention: the shape is a property of chlorophyll and leaf structure, not of any sensor's naming.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="spec-t spec-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="spec-t">The vegetation spectrum as a check on band labelling</title>
  <desc id="spec-d">Median reflectance of healthy vegetation across five bands, plotted in wavelength order. Blue is low at about zero point zero four, green rises to zero point zero nine, red falls back to zero point zero four, red edge rises steeply to zero point two seven, and near-infrared reaches a plateau at zero point four eight. The green peak and the steep red edge rise are marked as the two features that make the shape unmistakable. A note states that any labelling that does not reproduce this shape is wrong.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="110" y1="60" x2="110" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="110" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="170" y="302">blue</text><text x="300" y="302">green</text><text x="430" y="302">red</text>
    <text x="560" y="302">red edge</text><text x="700" y="302">NIR</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">band, in wavelength order</text>
  <text x="56" y="170" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 56 170)">reflectance</text>
  <polyline points="170,258 300,222 430,258 560,148 700,86" fill="none" stroke="var(--accent-green)" stroke-width="3"/>
  <g fill="var(--accent-green)">
    <circle cx="170" cy="258" r="6"/><circle cx="300" cy="222" r="6"/><circle cx="430" cy="258" r="6"/>
    <circle cx="560" cy="148" r="6"/><circle cx="700" cy="86" r="6"/>
  </g>
  <text x="300" y="208" text-anchor="middle" font-size="11" font-weight="700" fill="var(--primary-700)">green peak</text>
  <text x="500" y="112" text-anchor="middle" font-size="11" font-weight="700" fill="var(--primary-700)">red edge rise</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A property of chlorophyll and leaf structure, not of any sensor's naming convention.</text>
</svg>

*Figure 2 — The shape every correct labelling reproduces.*

## Writing the metadata back

```python
import rasterio


def relabel_stack(path: str, names: list[str], wavelengths: dict[str, float]) -> None:
    """Write band descriptions and wavelength tags into an existing stack in place."""
    with rasterio.open(path, "r+") as dst:
        if len(names) != dst.count:
            raise ValueError(f"{len(names)} names for {dst.count} bands")
        for i, name in enumerate(names, start=1):
            dst.set_band_description(i, name)
            dst.update_tags(i, WAVELENGTH_NM=f"{wavelengths[name]:.1f}",
                            UNITS="reflectance")
        dst.update_tags(BAND_ORDER=",".join(names),
                        BAND_LABELS_SOURCE="inferred and verified against "
                                           "the vegetation spectrum")
```

Recording *how* the labels were established matters as much as the labels themselves. A stack labelled from the sensor's documentation and one labelled by inference deserve different levels of trust, and the tag says which this is.

## When to escalate

- **The inference and the declared labels disagree.** Get the sensor's specification before overriding either. The declared labels may be right and the scene unusual.
- **The stack contains bands from more than one sensor.** Do not infer; the method's assumption does not hold. Split the stack and label each source separately.
- **No vegetation anywhere in the scene.** The verification cannot run. Use a known surface of any kind whose spectrum is documented, or obtain the specification.

## Related

- [Troubleshooting Multispectral and Thermal Failures](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/troubleshooting-multispectral-and-thermal-failures/)
- [Building a Band-Stacked GeoTIFF with Rasterio](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/band-alignment-and-stacking-for-multispectral-sets/building-a-band-stacked-geotiff-with-rasterio/)
- [Computing Vegetation Indices with Rasterio](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/)

← [Troubleshooting Multispectral and Thermal Failures](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/troubleshooting-multispectral-and-thermal-failures/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Missing or Mismatched Band Metadata",
  "description": "Recover the wavelength ordering of an unlabelled multispectral stack from its correlation structure, detect declared labels that disagree with the pixel statistics, verify against the vegetation spectrum, and write the identities back into the file.",
  "step": [
    {"@type": "HowToStep", "name": "Use correlation structure, not brightness", "text": "Adjacent bands correlate strongly because the underlying spectrum is smooth, and the permutation that makes the correlation decay monotonically from the diagonal is the wavelength order."},
    {"@type": "HowToStep", "name": "Break the reversal tie with near-infrared brightness", "text": "Over any vegetated area near-infrared is the brightest band by a wide margin, which resolves the one remaining ambiguity."},
    {"@type": "HowToStep", "name": "Validate declared labels against the data", "text": "Wrong metadata is worse than absent metadata because nothing prompts a check; compare the declared identities against the band statistics."},
    {"@type": "HowToStep", "name": "Verify against the vegetation spectrum", "text": "The green peak and the steep red edge rise are properties of chlorophyll rather than of any naming convention, so a labelling that does not reproduce them is wrong."},
    {"@type": "HowToStep", "name": "Record how the labels were established", "text": "A stack labelled from a specification and one labelled by inference deserve different levels of trust, and the tag should say which it is."}
  ]
}
</script>
