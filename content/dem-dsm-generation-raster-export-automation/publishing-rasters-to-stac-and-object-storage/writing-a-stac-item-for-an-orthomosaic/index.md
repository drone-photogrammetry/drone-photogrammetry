---
title: "Writing a STAC Item for an Orthomosaic"
description: "Build a valid, useful STAC item for a survey orthomosaic: derive every field from the raster, add the projection and raster extensions, and validate before publishing."
slug: writing-a-stac-item-for-an-orthomosaic
type: howto
breadcrumb: "Writing a STAC Item"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Writing a STAC Item for an Orthomosaic

A STAC item that validates is not necessarily a STAC item that helps. The specification requires very little — a geometry, a bounding box, a datetime, an id — and an item carrying only those is a catalogue entry that answers "does something exist here" and nothing else.

This page covers the fields that make an item genuinely useful for a survey orthomosaic, where each one comes from, and how to check the result before it is published. It belongs to [publishing rasters to STAC and object storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/).

## Derive, never type

Every field on the list below except the datetime and the survey identifier can be read out of the raster. Typing them instead is how a catalogue ends up describing data that does not exist: a transposed EPSG code, a ground sample distance from the plan rather than the product, a bounding box from the previous flight.

<svg viewBox="0 0 880 420" role="img" aria-labelledby="st1-t st1-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="st1-t">Where each STAC item field comes from</title>
  <desc id="st1-d">Item fields are grouped by source. From the raster itself come the geometry and bounding box after transformation to geographic coordinates, the projection EPSG code, the affine transform and shape, the ground sample distance, and the per-band data type, nodata value and statistics. From the processing run come the capture datetime, the survey identifier, the platform and sensor, and the processing software versions. From the upload comes the asset href. A note states that only the second group requires external knowledge, and that typing anything from the first group is how a catalogue comes to describe data that does not exist.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="420" fill="var(--surface)"/>
  <rect x="50" y="60" width="380" height="250" rx="10" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="240" y="94" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">read from the raster</text>
  <text x="80" y="134" text-anchor="start" font-size="11.5" fill="var(--text)">geometry and bbox, transformed to WGS84</text>
  <text x="80" y="162" text-anchor="start" font-size="11.5" fill="var(--text)">proj:epsg, proj:transform, proj:shape</text>
  <text x="80" y="190" text-anchor="start" font-size="11.5" fill="var(--text)">gsd, from the transform's pixel size</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">per-band data type and nodata value</text>
  <text x="80" y="246" text-anchor="start" font-size="11.5" fill="var(--text)">per-band statistics for a sensible stretch</text>
  <text x="80" y="280" text-anchor="start" font-size="11" font-style="italic" fill="var(--text-soft)">no external knowledge required</text>
  <rect x="460" y="60" width="370" height="250" rx="10" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.8"/>
  <text x="645" y="94" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">from the processing run</text>
  <text x="490" y="134" text-anchor="start" font-size="11.5" fill="var(--text)">datetime of capture</text>
  <text x="490" y="162" text-anchor="start" font-size="11.5" fill="var(--text)">survey identifier</text>
  <text x="490" y="190" text-anchor="start" font-size="11.5" fill="var(--text)">platform and sensor</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">processing software versions</text>
  <text x="490" y="246" text-anchor="start" font-size="11.5" fill="var(--text)">asset href, from the upload</text>
  <text x="490" y="280" text-anchor="start" font-size="11" font-style="italic" fill="var(--text-soft)">the run already knows all of these</text>
  <text x="440" y="368" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Typing anything from the left group is how a catalogue comes to describe data that does not exist.</text>
</svg>

*Figure 1 — Two sources, and neither of them is a person retyping.*

## Minimal reproducible solution

```python
from datetime import datetime, timezone
import numpy as np
import pystac
import rasterio
from rasterio.warp import transform_bounds
from shapely.geometry import box, mapping

PROJ_EXT = "https://stac-extensions.github.io/projection/v1.1.0/schema.json"
RASTER_EXT = "https://stac-extensions.github.io/raster/v1.1.0/schema.json"


def orthomosaic_item(cog_path: str, *, item_id: str, href: str,
                     captured: datetime, survey_id: str,
                     platform: str | None = None) -> pystac.Item:
    """A STAC item for one orthomosaic, with every geometric field derived.

    The projection extension holds the raster's own CRS and transform while the
    item geometry stays in WGS84. Both are needed: the first tells a client
    whether the raster will line up with its data, the second is what makes the
    item findable at all.
    """
    with rasterio.open(cog_path) as src:
        west, south, east, north = transform_bounds(
            src.crs, "EPSG:4326", *src.bounds, densify_pts=21)
        epsg = src.crs.to_epsg()
        transform = list(src.transform)[:6] + [0.0, 0.0, 1.0]
        shape = [src.height, src.width]
        gsd = abs(src.transform.a)
        bands = band_metadata(src)

    item = pystac.Item(
        id=item_id,
        geometry=mapping(box(west, south, east, north)),
        bbox=[west, south, east, north],
        datetime=captured.astimezone(timezone.utc),
        properties={
            "gsd": float(gsd),
            "survey:id": survey_id,
            "proj:epsg": epsg,
            "proj:transform": transform,
            "proj:shape": shape,
        },
        stac_extensions=[PROJ_EXT, RASTER_EXT],
    )
    if platform:
        item.properties["platform"] = platform

    item.add_asset("data", pystac.Asset(
        href=href,
        media_type=pystac.MediaType.COG,
        roles=["data", "visual"],
        title="Orthomosaic",
        extra_fields={"raster:bands": bands},
    ))
    return item
```

## Band metadata that earns its place

The raster extension's `raster:bands` array is the field most often omitted and most often missed. It lets a viewer choose a stretch, decide whether a band is elevation or reflectance, and mask nodata — all before requesting a single tile.

```python
def band_metadata(src, *, sample_size: int = 2048) -> list[dict]:
    """Per-band descriptors, with statistics from a decimated read.

    Reading a decimated overview rather than the full resolution keeps this
    cheap on a multi-gigabyte mosaic. The statistics are for choosing a display
    stretch, not for analysis, so an approximation from a reduced read is
    exactly the right accuracy for the cost.
    """
    out = []
    for index in range(1, src.count + 1):
        scale = max(1, max(src.height, src.width) // sample_size)
        data = src.read(index, masked=True,
                        out_shape=(src.height // scale, src.width // scale))
        valid = data.compressed()
        entry = {
            "data_type": src.dtypes[index - 1],
            "nodata": src.nodatavals[index - 1],
        }
        if valid.size:
            entry["statistics"] = {
                "minimum": float(valid.min()),
                "maximum": float(valid.max()),
                "mean": float(valid.mean()),
                "stddev": float(valid.std()),
                # Percentiles are what a viewer should stretch to; min and max
                # are dominated by a handful of outlying pixels on any real
                # survey product.
                "valid_percent": float(100 * valid.size / data.size),
            }
            entry["p2"] = float(np.percentile(valid, 2))
            entry["p98"] = float(np.percentile(valid, 98))
        out.append(entry)
    return out
```

## Choosing an item id

The id has to be unique within the collection and stable across everything except reprocessing. A convention that works: `<site>-<capture-date>` for the first processing of a survey, with `-r2`, `-r3` appended for reprocessed versions.

What to avoid is more instructive. Do not put a random identifier in it — the id is what appears in every link and every error message, and an unreadable one makes a catalogue hostile to debug. Do not put the processing date in it, because reprocessing then produces an id that sorts away from the survey it belongs to. And do not include a status word like `final`, because the next version will also be final.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="st2-t st2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="st2-t">Item identifier conventions that work and that do not</title>
  <desc id="st2-d">Two columns compare identifier conventions. The working column shows site and capture date, with a revision suffix for reprocessed versions, and notes that it sorts chronologically, reads clearly in links and error messages, and keeps reprocessed versions adjacent to their original. The failing column shows three patterns: a random identifier, which makes a catalogue hostile to debug; a processing date, which sorts reprocessed versions away from the survey they belong to; and a status word such as final, which the next version will also be.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <rect x="50" y="60" width="350" height="230" rx="10" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="225" y="94" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">works</text>
  <text x="225" y="130" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">hawkridge-2026-09-17</text>
  <text x="225" y="154" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">hawkridge-2026-09-17-r2</text>
  <text x="225" y="196" text-anchor="middle" font-size="11.5" fill="var(--text)">sorts chronologically</text>
  <text x="225" y="220" text-anchor="middle" font-size="11.5" fill="var(--text)">reads clearly in links and errors</text>
  <text x="225" y="244" text-anchor="middle" font-size="11.5" fill="var(--text)">revisions stay beside the original</text>
  <rect x="440" y="60" width="370" height="230" rx="10" fill="var(--accent-red)" opacity="0.2" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="625" y="94" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">fails</text>
  <text x="625" y="130" text-anchor="middle" font-size="11.5" fill="var(--text)">a random identifier —</text>
  <text x="625" y="150" text-anchor="middle" font-size="11.5" fill="var(--text)">hostile to debug</text>
  <text x="625" y="186" text-anchor="middle" font-size="11.5" fill="var(--text)">the processing date —</text>
  <text x="625" y="206" text-anchor="middle" font-size="11.5" fill="var(--text)">revisions sort away from the survey</text>
  <text x="625" y="242" text-anchor="middle" font-size="11.5" fill="var(--text)">a status word such as "final" —</text>
  <text x="625" y="262" text-anchor="middle" font-size="11.5" fill="var(--text)">the next version is also final</text>
  <text x="430" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The id appears in every link and every error message. Make it readable.</text>
</svg>

*Figure 2 — Identifier conventions, and what each costs later.*

## Footprints that follow the flight

The default footprint — the raster's bounding rectangle — is fine for a compact site and badly wrong for anything else. A linear survey along six kilometres of railway produces a bounding box covering tens of square kilometres of countryside the aircraft never overflew, and every spatial search over that region returns the item as a match.

The fix is to derive the footprint from the valid data mask rather than from the raster's extent. The mask is already there — it is what distinguishes real pixels from the nodata border — and reducing it to a polygon is a standard operation.

```python
import rasterio.features
from shapely.geometry import shape
from shapely.ops import unary_union


def valid_data_footprint(cog_path: str, *, simplify_m: float = 5.0,
                         overview_level: int = 2) -> dict:
    """Polygonise the valid data region and return it in WGS84.

    Working from an overview keeps this fast on a large mosaic, and the
    resulting polygon is simplified anyway — a footprint is for spatial search,
    not for measurement, so a five-metre tolerance loses nothing that matters
    and avoids a geometry with fifty thousand vertices in every catalogue read.
    """
    with rasterio.open(cog_path) as src:
        mask = src.read_masks(1, out_shape=(
            src.height >> overview_level, src.width >> overview_level))
        transform = src.transform * src.transform.scale(
            src.width / mask.shape[1], src.height / mask.shape[0])
        shapes = rasterio.features.shapes(
            (mask > 0).astype("uint8"), mask=mask > 0, transform=transform)
        polygons = [shape(geom) for geom, value in shapes if value == 1]
        merged = unary_union(polygons).simplify(simplify_m)
        source_crs = src.crs

    from rasterio.warp import transform_geom
    return transform_geom(source_crs, "EPSG:4326", mapping(merged),
                          precision=7)
```

Keep the bounding box as the rectangle around that polygon, because STAC requires a bbox and a client uses it as a cheap first filter. The polygon is the second filter, and on corridor and coastal surveys it is what stops an item from matching half the county.

<svg viewBox="0 0 880 310" role="img" aria-labelledby="itemuse-t itemuse-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="itemuse-t">An item that validates compared with one that is usable</title>
  <desc id="itemuse-d">Two columns. The validates column lists a geometry, a bounding box, a datetime and an identifier, which is everything the specification requires and answers only whether something exists in this area. The usable column lists those plus the projection EPSG so a client knows whether the raster aligns with its data, the ground sample distance so it knows whether the detail suffices, per-band statistics so a viewer can choose a stretch, a published asset href rather than a local path, and a footprint following the valid data rather than the raster's rectangle.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">validates</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">a geometry</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">a bounding box</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">a datetime</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">an identifier</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">is usable</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">proj:epsg — does it align with my data</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">gsd — is it detailed enough</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">raster:bands — what stretch should I use</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">a published href, and a real footprint</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The left column answers only whether something exists here. Nobody searches for that alone.</text>
</svg>

*Figure 3 — Validity is the floor, not the goal.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Geometry in the native CRS | Item unsearchable | Transform to WGS84 |
| Bbox from four corners | Search misses the item | Densify the transform |
| No proj:epsg | Client cannot tell if it aligns | Read it from the raster |
| No raster:bands | Viewer guesses the stretch | Derive from a decimated read |
| Naive datetime | Ambiguous by hours | Always attach UTC |
| Statistics from full read | Slow on large mosaics | Read an overview |
| Extension used, not declared | Fails validation | List it in stac_extensions |
| Id contains a status word | Next version contradicts it | Site plus date plus revision |

## Verification snippet

```python
def check_item(item: pystac.Item) -> dict:
    """Validate against the schema, then against usefulness.

    Schema validity is necessary and nowhere near sufficient: an item with a
    geometry, a bbox and a datetime passes validation and answers almost no
    question a consumer will actually ask.
    """
    problems = []
    try:
        item.validate()
    except Exception as exc:                      # noqa: BLE001
        problems.append(f"schema: {exc}")

    for field in ("gsd", "proj:epsg", "proj:shape"):
        if field not in item.properties:
            problems.append(f"missing {field}")

    if item.datetime is None or item.datetime.tzinfo is None:
        problems.append("datetime must be present and timezone-aware")

    data = item.assets.get("data")
    if data is None:
        problems.append("no asset named data")
    else:
        if "raster:bands" not in data.extra_fields:
            problems.append("asset has no raster:bands")
        if not data.href.startswith(("http://", "https://", "s3://")):
            problems.append(f"asset href is not a published URL: {data.href}")

    west, south, east, north = item.bbox
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        problems.append("bbox is not a sane WGS84 extent")

    return {"ok": not problems, "problems": problems}
```

The href check catches the single most common publication mistake: an item written with a local filesystem path still in it, which validates perfectly and is useless to everybody except the machine that produced it.

## When to escalate

- **The raster has no CRS.** Do not invent one. An orthomosaic without a coordinate reference system is not publishable, and guessing is worse than blocking.
- **Validation passes but consumers cannot use it.** Check the href and the datetime timezone first; those two account for most of these reports.
- **The footprint is a rectangle covering large nodata areas.** For an irregular survey boundary, derive the geometry from the valid data mask rather than the raster bounds — a bounding rectangle over a corridor survey claims enormous areas the flight never covered.

## Related

- [Publishing Rasters to STAC and Object Storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/)
- [Exporting Cloud-Optimized GeoTIFFs with Rasterio](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/exporting-cloud-optimized-geotiffs-with-rasterio/)
- [Uploading COGs to Object Storage with Python](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/uploading-cogs-to-object-storage-with-python/)

← [Publishing Rasters to STAC and Object Storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Writing a STAC Item for an Orthomosaic",
  "description": "Derive every geometric field from the raster, add the projection and raster extensions, choose a durable item identifier, and validate for usefulness rather than only for schema conformance.",
  "step": [
    {"@type": "HowToStep", "name": "Derive fields from the raster", "text": "Geometry, bounding box, EPSG, transform, shape and ground sample distance all come out of the file; only the datetime and survey identity need external knowledge."},
    {"@type": "HowToStep", "name": "Transform the footprint to WGS84 with densification", "text": "STAC requires geographic coordinates, and transforming only four corners produces a box systematically too small on a long corridor survey."},
    {"@type": "HowToStep", "name": "Add per-band metadata from a decimated read", "text": "Data type, nodata and display percentiles let a viewer choose a stretch without requesting a tile, and an overview read keeps it cheap."},
    {"@type": "HowToStep", "name": "Choose a readable, durable identifier", "text": "Site plus capture date plus a revision suffix sorts chronologically and keeps reprocessed versions beside their original."},
    {"@type": "HowToStep", "name": "Validate for usefulness, not only schema", "text": "An item with a local filesystem path in its asset href validates perfectly and is useless to everybody except the machine that produced it."}
  ]
}
</script>
