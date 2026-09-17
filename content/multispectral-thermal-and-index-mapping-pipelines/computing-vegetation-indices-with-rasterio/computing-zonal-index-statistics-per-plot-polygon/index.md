---
title: "Computing Zonal Index Statistics per Plot Polygon"
description: "Four hundred plots, one raster, and a loop that must not rasterise the whole extent each time. Windowed zonal stats, robust summaries, and a plot table that joins across flights."
slug: computing-zonal-index-statistics-per-plot-polygon
type: howto
breadcrumb: "Zonal Statistics"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Computing Zonal Index Statistics per Plot Polygon

A variety trial has 420 plots. The index raster is 24,000 pixels square. The obvious implementation — rasterise each plot polygon over the raster extent, mask, summarise — does 420 full-extent rasterisations of a grid that is 99.9 % irrelevant to each one, and takes most of an hour.

The same job done windowed takes about twelve seconds. This page covers that, along with the parts that matter more than speed: which statistics to compute, how to handle plots that are partly outside the flight, and how to produce a table that actually joins to the previous flight's. It is the summarising step of [computing vegetation indices with rasterio](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/).

## Why the windowed form is not just faster

Reading only each plot's own window changes the scaling from *plots × raster area* to *total plot area*, which on a trial is a factor of hundreds. That alone would justify it, but two other properties matter more.

**Memory stays bounded.** A full-extent boolean mask for a 24,000-square raster is 576 MB per plot; the windowed version allocates kilobytes. On a machine also holding the raster, the difference decides whether the job runs.

**Partial plots are handled honestly.** A plot extending past the flight boundary has real, partial coverage. The windowed read with `boundless=True` returns that partial coverage with NaN outside, which is the truth; a naive implementation either raises or silently clips.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="zon-t zon-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="zon-t">Full-extent against windowed zonal statistics</title>
  <desc id="zon-d">Two panels over the same raster. On the left, a full-extent approach rasterises a mask the size of the whole raster for each of four hundred and twenty plots, reading five hundred and seventy-six megabytes per plot and taking about fifty minutes in total. On the right, a windowed approach reads only each plot's own bounding window, a few tens of kilobytes each, and completes in about twelve seconds. A note records that the windowed version also handles plots partly outside the flight boundary correctly, returning their partial coverage rather than raising.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">full extent per plot</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">windowed per plot</text>
  <rect x="70" y="66" width="290" height="190" rx="4" fill="var(--accent-red)" opacity="0.18" stroke="var(--accent-red)" stroke-width="1.6"/>
  <rect x="180" y="130" width="34" height="22" fill="var(--accent-red)" opacity="0.7"/>
  <text x="215" y="284" text-anchor="middle" font-size="11.5" fill="var(--text)">576 MB read · 420 times</text>
  <text x="215" y="306" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">≈ 50 minutes</text>
  <rect x="500" y="66" width="290" height="190" rx="4" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <rect x="610" y="130" width="34" height="22" fill="var(--accent-green)" opacity="0.7" stroke="var(--accent-green)" stroke-width="1.6"/>
  <rect x="604" y="124" width="46" height="34" rx="2" fill="none" stroke="var(--accent-green)" stroke-width="1.4" stroke-dasharray="4 3"/>
  <text x="645" y="284" text-anchor="middle" font-size="11.5" fill="var(--text)">a few tens of kB each</text>
  <text x="645" y="306" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-green)">≈ 12 seconds</text>
  <text x="430" y="352" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Two hundred times faster, and correct on plots that cross the flight boundary.</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Memory stays bounded, which is what decides whether the job runs at all.</text>
</svg>

*Figure 1 — The windowed form, and the three things it buys.*

## Minimal reproducible solution

```python
import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.windows import from_bounds


def zonal_index_stats(index_path: str, plots: list[dict], *,
                      nir_path: str | None = None,
                      min_pixels: int = 50) -> list[dict]:
    """Per-plot index statistics, reading one window per plot.

    Each plot carries an id and a shapely geometry in the raster's CRS.
    Plots partly outside the raster return their partial coverage with a
    flag, because a partly covered plot is a real observation with a caveat
    rather than an error.
    """
    results = []
    with rasterio.open(index_path) as src:
        raster_bounds = src.bounds
        for plot in plots:
            geom = plot["geometry"]
            minx, miny, maxx, maxy = geom.bounds
            outside = (maxx < raster_bounds.left or minx > raster_bounds.right
                       or maxy < raster_bounds.bottom or miny > raster_bounds.top)
            if outside:
                results.append({"id": plot["id"], "usable": False,
                                "note": "plot lies entirely outside the raster"})
                continue

            win = from_bounds(minx, miny, maxx, maxy, transform=src.transform)
            data = src.read(1, window=win, masked=True, boundless=True,
                            fill_value=np.nan).filled(np.nan)
            wt = src.window_transform(win)
            inside = ~geometry_mask([geom], out_shape=data.shape, transform=wt,
                                    invert=False)

            values = data[inside & np.isfinite(data)]
            coverage = float(values.size / max(int(inside.sum()), 1))
            if values.size < min_pixels:
                results.append({"id": plot["id"], "usable": False,
                                "pixels": int(values.size), "coverage": coverage,
                                "note": "too few valid pixels"})
                continue

            q10, q25, q50, q75, q90 = np.percentile(values, [10, 25, 50, 75, 90])
            results.append({
                "id": plot["id"], "usable": True,
                "pixels": int(values.size), "coverage": coverage,
                "median": float(q50), "iqr": float(q75 - q25),
                "p10": float(q10), "p90": float(q90),
                "partial": coverage < 0.95,
            })
    return results
```

The `coverage` figure — valid pixels over plot pixels — is the field that turns a table of medians into something a scientist can filter on. A plot at 0.4 coverage has a median computed from less than half its area, and whether that is acceptable depends on the analysis rather than on the pipeline.

## Which statistics to compute

Four numbers per plot cover almost every downstream use, and each answers a different question.

The **median** is the central tendency, robust to a poor patch that a mean would follow. The **interquartile range** describes within-plot variability, which in a trial is often the finding rather than the noise — a plot with a high median and a wide spread is establishing unevenly. The **tenth percentile** captures the worst part of the plot, which is what determines yield in a stress trial. And the **pixel count with coverage** is what lets somebody decide whether to trust the other three.

A mean and a standard deviation are the conventional choices and are worse for this data, because index distributions within a plot are routinely skewed and both statistics follow the tail.

```python
import numpy as np


def compare_statistics(values: np.ndarray) -> dict:
    """Show why a median is preferred, on a plot with a poor corner."""
    v = values[np.isfinite(values)]
    return {"mean": float(np.mean(v)), "median": float(np.median(v)),
            "sd": float(np.std(v, ddof=1)),
            "iqr": float(np.percentile(v, 75) - np.percentile(v, 25)),
            "skew_indicator": float(np.mean(v) - np.median(v))}
```

A `skew_indicator` far from zero flags a plot whose mean and median disagree, which is exactly the plot where the choice of statistic changes the conclusion.

<svg viewBox="0 0 880 372" role="img" aria-labelledby="zonalerr-t zonalerr-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="zonalerr-t">Three ways a plot mean misleads</title>
  <desc id="zonalerr-d">Three rows. Edge pixels partially covered by the polygon contribute a mixture of plot and alley, and on small plots these can be a substantial fraction of the total, biasing the mean toward the alley's value. Soil and shadow pixels within the plot drag the mean down by an amount that depends on canopy closure rather than on plant health, so a sparse early-season plot and an unhealthy late-season one produce similar means for different reasons. A single outlying pixel from a misregistration artefact or a nodata leak can move a small plot's mean noticeably, which is why a median or a trimmed mean is usually the better statistic.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">partially covered edge pixels</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">mix plot and alley — a large fraction of a small plot</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">soil and shadow within the plot</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">drag the mean by canopy closure, not by plant health</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">a single outlying pixel</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">moves a small plot noticeably — prefer a median or trimmed mean</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Buffer the polygon inward, mask soil, and report a robust statistic. All three are cheap.</text>
</svg>

*Figure 3 — Three biases, all of which survive a visually convincing raster.*

## Edge-case matrix

| Situation | Naive result | Handling |
| --- | --- | --- |
| Plot outside the raster | Exception or empty | Return unusable with a note |
| Plot partly outside | Silently clipped | `boundless=True`, report coverage |
| Plot smaller than a few pixels | Unstable statistics | Minimum pixel count |
| Overlapping plot polygons | Pixels counted twice | Acceptable; note it, or resolve the geometry |
| Polygon in a different CRS | Wrong window, empty result | Assert the CRS before starting |
| Multipolygon plot | Only the first part masked | Pass the geometry as-is; rasterio handles parts |
| Plot with a hole | Hole filled | `geometry_mask` honours interiors by default |
| All pixels masked by canopy masking | No statistics | Report coverage zero, not an error |

## Verification snippet

```python
import numpy as np


def verify_plot_table(rows: list[dict], *, expected_ids: set,
                      min_usable_fraction: float = 0.9) -> dict:
    """Checks a plot statistics table should pass before it is used."""
    ids = {r["id"] for r in rows}
    problems = []

    missing = expected_ids - ids
    if missing:
        problems.append(f"{len(missing)} expected plots are absent: {sorted(missing)[:5]}")
    if len(ids) != len(rows):
        problems.append("duplicate plot ids in the table")

    usable = [r for r in rows if r.get("usable")]
    frac = len(usable) / max(len(rows), 1)
    if frac < min_usable_fraction:
        problems.append(f"only {frac:.0%} of plots are usable")

    partial = [r["id"] for r in usable if r.get("partial")]
    medians = np.array([r["median"] for r in usable])
    return {"plots": len(rows), "usable": len(usable),
            "partial_coverage": partial,
            "median_range": (float(medians.min()), float(medians.max()))
            if medians.size else None,
            "problems": problems}
```

The duplicate-id check catches a mistake that is otherwise very hard to see: a plot layer with a repeated identifier produces a table that joins to the previous flight's table and quietly doubles some rows.

## Joining across flights

The output that a trial actually consumes is one row per plot per flight, and joining those correctly needs the plot identity to be stable. Three practices make it so.

Use the **trial's own plot identifiers**, not row and column positions or an index into a file. Positions change when a layer is re-exported; identifiers do not.

Store the **plot geometry once** with the trial and reuse it for every flight. Re-digitising introduces a few percent of change in every plot, indistinguishable from an effect.

Carry the **flight date and the index provenance** on every row, so a long table can be filtered and audited without reference to an external log.

```python
from datetime import date


def to_long_table(rows: list[dict], *, flight: date, index_name: str,
                  index_version: str, masks: dict) -> list[dict]:
    """One row per plot per flight, carrying everything needed to interpret it."""
    return [{**r, "flight_date": flight.isoformat(),
             "index": index_name, "index_version": index_version,
             "mask_policy": ";".join(f"{k}={v}" for k, v in sorted(masks.items()))}
            for r in rows]
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="join-t join-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="join-t">A long plot table that joins across flights</title>
  <desc id="join-d">A table structure with one row per plot per flight. Columns are plot identifier, flight date, index name and version, median, interquartile range, pixel count, coverage and mask policy. Three rows are shown for plot A-14 across three flight dates, with the median rising from zero point five one to zero point seven two while coverage falls from zero point ninety-eight to zero point ninety-one. A note states that the mask policy column is what makes a comparison between two rows defensible.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g font-size="11" font-weight="700" fill="var(--primary-700)" text-anchor="middle">
    <text x="100" y="76">plot</text>
    <text x="215" y="76">flight</text>
    <text x="330" y="76">index@ver</text>
    <text x="430" y="76">median</text>
    <text x="510" y="76">iqr</text>
    <text x="590" y="76">pixels</text>
    <text x="670" y="76">coverage</text>
    <text x="780" y="76">mask policy</text>
  </g>
  <line x1="40" y1="90" x2="820" y2="90" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--text)" text-anchor="middle">
    <text x="100" y="130">A-14</text><text x="215" y="130">2026-04-02</text><text x="330" y="130">ndvi@2</text>
    <text x="430" y="130">0.51</text><text x="510" y="130">0.09</text><text x="590" y="130">4 812</text>
    <text x="670" y="130">0.98</text><text x="780" y="130">soil=0.2</text>
    <text x="100" y="176">A-14</text><text x="215" y="176">2026-05-11</text><text x="330" y="176">ndvi@2</text>
    <text x="430" y="176">0.66</text><text x="510" y="176">0.07</text><text x="590" y="176">4 640</text>
    <text x="670" y="176">0.95</text><text x="780" y="176">soil=0.2</text>
    <text x="100" y="222">A-14</text><text x="215" y="222">2026-06-18</text><text x="330" y="222">ndvi@2</text>
    <text x="430" y="222">0.72</text><text x="510" y="222">0.06</text><text x="590" y="222">4 402</text>
    <text x="670" y="222">0.91</text><text x="780" y="222">soil=0.2</text>
  </g>
  <line x1="40" y1="246" x2="820" y2="246" stroke="var(--border)" stroke-width="1"/>
  <text x="430" y="288" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">Every row carries what is needed to interpret it, without an external log.</text>
  <text x="430" y="316" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The mask policy column is what makes a comparison between two rows defensible.</text>
  <text x="430" y="352" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Coverage falling while the median rises is a real signal, and only visible because both are recorded.</text>
</svg>

*Figure 2 — The table shape that survives a season. Every column earns its place at analysis time.*

## When to escalate

- **Plot identifiers differ between the field layout and the vector layer.** That is a data management problem and it will silently misattribute results. Resolve it before computing anything.
- **A large share of plots are partial.** The flight boundary was drawn too tight. Re-fly with a wider margin; a trial where the edge plots are partial has lost its replicates at the edges.
- **The statistics look right and the trial analysis disagrees with field observation.** Check the masking composition before the index. A change in canopy fraction is the most common explanation.

## Related

- [Computing Vegetation Indices with Rasterio](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/)
- [Masking Soil and Shadow Before Index Statistics](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/masking-soil-and-shadow-before-index-statistics/)
- [Comparing Index Values Across Flights and Sensors](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/calibrated-vs-uncalibrated-multispectral-workflows/comparing-index-values-across-flights-and-sensors/)

← [Computing Vegetation Indices with Rasterio](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/computing-vegetation-indices-with-rasterio/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Computing Zonal Index Statistics per Plot Polygon",
  "description": "Summarise a vegetation index per trial plot by reading one raster window per polygon, choose robust statistics, report coverage so partial plots are visible, and emit a long table that joins correctly across flights.",
  "step": [
    {"@type": "HowToStep", "name": "Read one window per plot", "text": "Windowed reads change the scaling from plots times raster area to total plot area, keep memory bounded, and handle plots crossing the flight boundary correctly."},
    {"@type": "HowToStep", "name": "Report coverage alongside the statistics", "text": "Valid pixels over plot pixels is the field that lets an analyst decide whether to trust a plot's median."},
    {"@type": "HowToStep", "name": "Prefer median and interquartile range", "text": "Index distributions within a plot are routinely skewed, and both a mean and a standard deviation follow the tail rather than the crop."},
    {"@type": "HowToStep", "name": "Emit a long table with provenance", "text": "One row per plot per flight carrying the date, index version and mask policy is what makes a comparison between two rows defensible."}
  ]
}
</script>
