---
title: "Masking Soil and Shadow Before Index Statistics"
description: "A plot mean that tracks row spacing and sun angle more than crop health. Building soil, shadow and boundary masks that are consistent across flights — and reporting what they removed."
slug: masking-soil-and-shadow-before-index-statistics
type: howto
breadcrumb: "Soil & Shadow Masking"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Masking Soil and Shadow Before Index Statistics

The plot means came back lower than last month across the whole trial, uniformly, with no treatment pattern. The crop did not go backwards; the sun was lower, the rows cast more shadow, and the proportion of shadowed pixels inside each plot went up. The index of the *crop* did not change at all.

A plot mean over every pixel inside a polygon is a mixture of crop, soil, shadow and track, weighted by how much of each the polygon happens to contain. Masking is what turns it into a measurement of the crop, and doing it consistently is what makes two flights comparable. This page covers the three masks that matter, the consistency problem they introduce, and how to report what they removed. It is the masking detail behind [computing vegetation indices with rasterio](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/).

## Three confounders, three masks

**Soil between rows.** At a row spacing of 12 cm and a ground resolution of 2 cm, roughly a third of pixels in an early-season plot are soil. As the canopy closes that fraction falls to near zero, so an unmasked plot mean rises through the season partly because there is less soil in it — an effect that has nothing to do with the plants getting greener.

**Shadow.** Canopy self-shadowing depends on sun elevation, row orientation and canopy architecture. A flight at 10 am and one at noon over an identical crop produce different shadow fractions and therefore different unmasked means.

**Plot boundary.** The outer two or three pixels of any plot are mixed — part crop, part track, part neighbouring plot — and any residual band misalignment concentrates its artefacts there.

Each mask removes a different confounder, and none of them substitutes for the others.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="conf-t conf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="conf-t">Unmasked plot mean against the true canopy index across a season</title>
  <desc id="conf-d">Two series across five flights from early season to canopy closure. The masked canopy index rises smoothly and modestly from zero point five eight to zero point seven four. The unmasked plot mean rises much more steeply from zero point three one to zero point seven one, because the soil fraction inside the plot falls from thirty-four percent to four percent over the same period. A third trace shows the soil fraction falling, annotated as the cause. A note states that most of the apparent growth in the unmasked series is the disappearance of soil from the average.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="110" y1="60" x2="110" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="110" y1="290" x2="790" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="10.5" fill="var(--muted)" text-anchor="middle">
    <text x="160" y="312">flight 1</text>
    <text x="310" y="312">2</text>
    <text x="450" y="312">3</text>
    <text x="600" y="312">4</text>
    <text x="750" y="312">5</text>
  </g>
  <polyline points="160,124 310,116 450,108 600,100 750,94" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="480" y="94" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">masked canopy index — modest, real growth</text>
  <polyline points="160,244 310,208 450,170 600,130 750,104" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <text x="250" y="240" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">unmasked plot mean</text>
  <polyline points="160,178 310,206 450,232 600,254 750,268" fill="none" stroke="var(--accent-gold)" stroke-width="2.4" stroke-dasharray="7 4"/>
  <text x="600" y="276" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">soil fraction: 34 % → 4 %</text>
  <text x="430" y="352" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Most of the unmasked rise is soil leaving the average, not chlorophyll arriving.</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why an unmasked series always looks more dramatic than the crop it describes.</text>
</svg>

*Figure 1 — The same crop, two series. One of them is mostly an artefact of composition.*

## Minimal reproducible solution

```python
import numpy as np
from scipy import ndimage


def build_masks(index: np.ndarray, nir: np.ndarray, plot_mask: np.ndarray, *,
                soil_threshold: float = 0.20,
                shadow_percentile: float = 10.0,
                boundary_px: int = 2) -> dict:
    """Soil, shadow and boundary masks, and the canopy mask that survives all three.

    Each mask is returned separately as well as combined, because the share
    each one removes is itself a reported quantity — a plot whose shadow
    fraction doubled between flights has changed in a way the index does not
    describe.
    """
    interior = ndimage.binary_erosion(plot_mask, iterations=boundary_px)
    finite = np.isfinite(index) & np.isfinite(nir)

    soil = interior & finite & (index <= soil_threshold)
    vegetated = interior & finite & (index > soil_threshold)

    if vegetated.any():
        cutoff = np.percentile(nir[vegetated], shadow_percentile)
        shadow = vegetated & (nir <= cutoff)
    else:
        shadow = np.zeros_like(vegetated)

    canopy = vegetated & ~shadow
    total = max(int(np.count_nonzero(plot_mask)), 1)
    return {
        "canopy": canopy,
        "fractions": {
            "soil": float(np.count_nonzero(soil) / total),
            "shadow": float(np.count_nonzero(shadow) / total),
            "boundary": float(np.count_nonzero(plot_mask & ~interior) / total),
            "canopy": float(np.count_nonzero(canopy) / total),
            "nodata": float(np.count_nonzero(interior & ~finite) / total),
        },
    }
```

Using near-infrared rather than overall brightness for the shadow test is the detail that makes it work. Vegetation is bright in near-infrared under direct and diffuse light alike, so a low near-infrared value within a vegetated pixel indicates shade rather than sparse cover — which a brightness test cannot distinguish.

## The consistency problem

A mask built from a threshold on the data is not the same mask between flights, and that inconsistency can manufacture change. Two approaches resolve it, and the right one depends on what is being measured.

**Fixed thresholds** — the same soil cutoff and the same shadow percentile every flight — make the masks comparable by construction. The risk is that a fixed threshold that suits early season removes real canopy later, or vice versa.

**Adaptive thresholds with reported fractions** — derive the cutoff per flight but report what each mask removed — keep the mask appropriate and make the inconsistency visible rather than hidden. A reader can then see that the canopy fraction changed and judge accordingly.

```python
def choose_threshold_policy(stage: str) -> dict:
    """Which masking policy suits which kind of comparison."""
    return {
        "within_flight": {"policy": "adaptive",
                          "note": "ranking plots in one flight; the mask is common"},
        "between_flights": {"policy": "fixed",
                            "note": "a moving threshold manufactures change"},
        "seasonal_trajectory": {"policy": "fixed, with fractions reported",
                                "note": "the composition change is itself a finding"},
    }[stage]
```

Whichever is chosen, it must be recorded with the statistics. Two plot medians computed with different soil thresholds are not comparable, and nothing in the numbers says so.

<svg viewBox="0 0 880 310" role="img" aria-labelledby="maskord-t maskord-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="maskord-t">Masking before the statistic compared with masking after</title>
  <desc id="maskord-d">Two columns. The masking before column notes that soil and shadow pixels never enter the mean, that the resulting statistic describes the canopy rather than the canopy plus its background, that the masked fraction is itself a reportable measure of canopy closure, and that the mask must be recorded for the number to be reproducible. The masking after column notes that the statistic mixes canopy and background, that it moves with canopy closure independently of plant health, and that two plots at different growth stages become incomparable for a reason nothing in the output reveals.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">mask before the statistic</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">soil and shadow never enter the mean</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">the statistic describes the canopy</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">the masked fraction measures canopy closure</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">record the mask or it is not reproducible</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">mask after, or not at all</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">the statistic mixes canopy and background</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">moves with closure, not with health</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">plots at different stages become incomparable</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">and nothing in the output says so</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The masked fraction is a deliverable in its own right, not an intermediate to discard.</text>
</svg>

*Figure 3 — Masking order decides what the number is about.*

## Edge-case matrix

| Situation | Naive behaviour | Handling |
| --- | --- | --- |
| Early season, sparse crop | Mask removes most of the plot | Report canopy fraction; expect a small sample |
| Closed canopy | Soil mask removes nothing | Expected; shadow mask does the work |
| Dry senescent crop | Low index, masked as soil | Raise the soil threshold for senescence |
| Very low sun | Large shadow fraction | Fixed percentile still works; report the fraction |
| Overcast, no shadow | Shadow percentile removes real canopy | Skip the shadow mask under diffuse light |
| Weeds between rows | Counted as canopy | No spectral fix; use row geometry if it matters |
| Plot smaller than the boundary buffer | Nothing survives erosion | Reduce the buffer, or reject the plot |
| Tramlines inside a plot | Counted as soil, correctly | Fine, provided the fraction is reported |

The overcast row deserves care because it is a genuine trap. Under fully diffuse light there is no shadow to remove, so a shadow mask that always discards the darkest ten percent of canopy is discarding real, slightly less vigorous crop. Detecting the condition is easy — the near-infrared distribution within the canopy is much narrower — and skipping the mask is the right response.

```python
import numpy as np


def shadow_mask_warranted(nir: np.ndarray, vegetated: np.ndarray,
                          *, min_relative_spread: float = 0.12) -> bool:
    """Is there enough variation in canopy brightness for a shadow mask to mean anything?"""
    values = nir[vegetated & np.isfinite(nir)]
    if values.size < 200:
        return False
    spread = float(np.percentile(values, 90) - np.percentile(values, 10))
    return spread / max(float(np.median(values)), 1e-9) > min_relative_spread
```

## Verification snippet

```python
import numpy as np


def masking_report(fractions_by_flight: dict[str, dict]) -> dict:
    """Did the masking stay comparable across a series of flights?"""
    keys = ["soil", "shadow", "canopy"]
    findings = []
    series = {k: [f[k] for f in fractions_by_flight.values()] for k in keys}

    for k in keys:
        values = np.asarray(series[k])
        swing = float(values.max() - values.min())
        if k == "shadow" and swing > 0.15:
            findings.append(f"shadow fraction ranges {values.min():.0%}–{values.max():.0%}"
                            " — flights were under different illumination")
        if k == "canopy" and swing > 0.4:
            findings.append(f"canopy fraction ranges {values.min():.0%}–{values.max():.0%}"
                            " — composition change dominates any index change")
    return {"series": series, "findings": findings,
            "comparable": not findings}
```

The canopy-fraction swing is the number to watch. When it moves by more than about forty points across a series, the plots are compositionally different enough that comparing their index medians is comparing different things, and the honest report says so.

<svg viewBox="0 0 860 460" role="img" aria-labelledby="frac-t frac-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="frac-t">Mask composition of one plot across three flights</title>
  <desc id="frac-d">Three stacked bars showing what each mask removed from the same plot on three flights. In flight one, thirty-four percent soil, nine percent shadow, six percent boundary and fifty-one percent canopy. In flight two, eighteen percent soil, twenty-two percent shadow because it was flown later in the day, six percent boundary and fifty-four percent canopy. In flight three, four percent soil, eleven percent shadow, six percent boundary and seventy-nine percent canopy. A note observes that flight two's larger shadow fraction is an illumination difference rather than a crop difference.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="460" fill="var(--surface)"/>
  <text x="60" y="58" font-size="12" font-weight="650" fill="var(--text)">flight 1 — early season</text>
  <rect x="60" y="68" width="245" height="28" fill="var(--accent-gold)" opacity="0.55"/>
  <rect x="305" y="68" width="65" height="28" fill="var(--primary)" opacity="0.45"/>
  <rect x="370" y="68" width="43" height="28" fill="var(--accent-violet)" opacity="0.45"/>
  <rect x="413" y="68" width="367" height="28" fill="var(--accent-green)" opacity="0.55"/>
  <text x="60" y="152" font-size="12" font-weight="650" fill="var(--text)">flight 2 — flown later in the day</text>
  <rect x="60" y="162" width="130" height="28" fill="var(--accent-gold)" opacity="0.55"/>
  <rect x="190" y="162" width="158" height="28" fill="var(--primary)" opacity="0.45"/>
  <rect x="348" y="162" width="43" height="28" fill="var(--accent-violet)" opacity="0.45"/>
  <rect x="391" y="162" width="389" height="28" fill="var(--accent-green)" opacity="0.55"/>
  <text x="60" y="246" font-size="12" font-weight="650" fill="var(--text)">flight 3 — canopy closed</text>
  <rect x="60" y="256" width="29" height="28" fill="var(--accent-gold)" opacity="0.55"/>
  <rect x="89" y="256" width="79" height="28" fill="var(--primary)" opacity="0.45"/>
  <rect x="168" y="256" width="43" height="28" fill="var(--accent-violet)" opacity="0.45"/>
  <rect x="211" y="256" width="569" height="28" fill="var(--accent-green)" opacity="0.55"/>
  <g font-size="11" fill="var(--text)">
    <rect x="60" y="322" width="14" height="10" fill="var(--accent-gold)" opacity="0.55"/>
    <text x="82" y="332">soil</text>
    <rect x="180" y="322" width="14" height="10" fill="var(--primary)" opacity="0.45"/>
    <text x="202" y="332">shadow</text>
    <rect x="320" y="322" width="14" height="10" fill="var(--accent-violet)" opacity="0.45"/>
    <text x="342" y="332">boundary</text>
    <rect x="470" y="322" width="14" height="10" fill="var(--accent-green)" opacity="0.55"/>
    <text x="492" y="332">canopy</text>
  </g>
  <text x="430" y="392" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Flight 2's shadow fraction is an illumination difference, not a crop difference.</text>
  <text x="430" y="420" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Reporting the composition is what lets a reader tell the two apart.</text>
  <text x="430" y="448" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Canopy share rises from 51 % to 79 % across the three, which moves any unmasked mean on its own.</text>
</svg>

*Figure 2 — Publishing the mask composition alongside the index turns an invisible confounder into a visible one.*

## When to escalate

- **Canopy fraction is below about a fifth.** The statistic is being computed on a small and possibly unrepresentative sample of the plot. Report it with the fraction and treat it as indicative.
- **Weeds are inflating the canopy fraction.** No spectral mask separates weed from crop reliably at these bands. Row-geometry masking helps where rows are regular; otherwise it is a limitation to state.
- **Two flights disagree and the fractions are similar.** The masking is not the explanation, so the difference is either real or lies in the calibration. Check a permanent target before looking further at the crop.
- **Masks must match an external protocol.** Trial protocols sometimes specify a fixed threshold. Follow it and report the fractions anyway, so the effect of the specified mask is visible.

## Related

- [Computing Vegetation Indices with Rasterio](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/)
- [Computing Zonal Index Statistics per Plot Polygon](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/computing-zonal-index-statistics-per-plot-polygon/)
- [Choosing Between NDVI, NDRE and GNDVI](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/choosing-between-ndvi-ndre-and-gndvi/)

← [Computing Vegetation Indices with Rasterio](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Masking Soil and Shadow Before Index Statistics",
  "description": "Remove soil, shadow and plot-boundary pixels before summarising a vegetation index, keep the masking consistent between flights, and report what each mask removed so a composition change cannot be mistaken for a crop change.",
  "step": [
    {"@type": "HowToStep", "name": "Mask soil, shadow and the plot boundary separately", "text": "Each removes a different confounder, and none substitutes for the others; the fractions each removes are themselves reportable quantities."},
    {"@type": "HowToStep", "name": "Use near-infrared for the shadow test", "text": "Vegetation is bright in near-infrared under direct and diffuse light alike, so a low value within a vegetated pixel means shade rather than sparse cover."},
    {"@type": "HowToStep", "name": "Fix the thresholds when comparing flights", "text": "A threshold derived per flight is not the same mask between flights, and a moving mask manufactures change."},
    {"@type": "HowToStep", "name": "Skip the shadow mask under overcast", "text": "With no shadow to remove, a fixed shadow percentile discards real, slightly less vigorous canopy; the narrow near-infrared spread detects the condition."},
    {"@type": "HowToStep", "name": "Report the composition", "text": "A canopy fraction that swings by more than about forty points across a series means the plots are compositionally different enough that their medians are not comparable."}
  ]
}
</script>
