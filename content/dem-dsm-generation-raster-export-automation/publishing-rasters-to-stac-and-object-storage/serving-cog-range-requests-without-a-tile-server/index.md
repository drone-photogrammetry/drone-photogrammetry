---
title: "Serving COG Range Requests Without a Tile Server"
description: "A browser can read a Cloud-Optimized GeoTIFF straight from object storage using HTTP range requests. Get the CORS and caching configuration right and the tile server disappears."
slug: serving-cog-range-requests-without-a-tile-server
type: howto
breadcrumb: "Range Requests"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Serving COG Range Requests Without a Tile Server

The whole point of the Cloud-Optimized GeoTIFF layout is that a client can fetch the few kilobytes it needs rather than the whole file. When that works, a web map reads a four-gigabyte orthomosaic directly from object storage and there is no tile server to deploy, scale, monitor or pay for.

When it does not work, the failure is almost never in the raster. It is in the storage configuration — CORS headers, range support, or a transport encoding that should not be there. This page covers getting that right and proving it, as part of [publishing rasters to STAC and object storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/).

## What the client actually does

A client opening a COG makes a small, predictable sequence of requests, and understanding it explains every configuration requirement that follows.

First it fetches the **header** — the first few kilobytes, holding the TIFF image file directory, the geo-referencing tags and the offsets of every internal tile. From that it knows the raster's extent, its overview levels, and exactly where in the file any given tile lives.

Then it decides which **overview level** matches the zoom being displayed, and issues one range request per tile it needs from that level. At a low zoom that is a handful of small reads against a coarse pyramid level; at full zoom it is a handful of reads against full-resolution tiles.

Nothing else is transferred. A four-gigabyte mosaic viewed at a regional zoom costs perhaps two hundred kilobytes.

<svg viewBox="44 57 792 263" role="img" aria-labelledby="rr1-t rr1-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rr1-t">The request sequence a client makes against a Cloud-Optimized GeoTIFF</title>
  <desc id="rr1-d">A file layout is drawn as a long horizontal bar. At its start is the header block, holding the image file directory, georeferencing tags and the byte offsets of every internal tile. After it come the overview levels from coarsest to finest, and finally the full-resolution tile data occupying most of the length. Three arrows show the client's requests: one small request for the header, then one request per tile needed from the matching overview level, and nothing else. A note states that a four-gigabyte mosaic viewed at a regional zoom costs roughly two hundred kilobytes.</desc>
  <rect class="svg-canvas" x="44" y="57" width="792" height="263" fill="var(--surface)"/>
  <rect x="60" y="150" width="40" height="60" rx="4" fill="var(--accent-gold)" opacity="0.5" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <rect x="104" y="150" width="50" height="60" rx="4" fill="var(--accent-green)" opacity="0.4" stroke="var(--accent-green)" stroke-width="1.6"/>
  <rect x="158" y="150" width="70" height="60" rx="4" fill="var(--accent-green)" opacity="0.28" stroke="var(--accent-green)" stroke-width="1.6"/>
  <rect x="232" y="150" width="110" height="60" rx="4" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.6"/>
  <rect x="346" y="150" width="474" height="60" rx="4" fill="var(--primary)" opacity="0.16" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="80" y="232" text-anchor="middle" font-size="10" fill="var(--text-soft)">header</text>
  <text x="200" y="232" text-anchor="middle" font-size="10" fill="var(--text-soft)">overviews, coarse → fine</text>
  <text x="583" y="232" text-anchor="middle" font-size="10" fill="var(--text-soft)">full-resolution tiles</text>
  <line x1="80" y1="120" x2="80" y2="146" stroke="var(--accent-gold)" stroke-width="2.4"/>
  <text x="80" y="110" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-gold)">1</text>
  <line x1="190" y1="120" x2="190" y2="146" stroke="var(--accent-green)" stroke-width="2.4"/>
  <line x1="215" y1="120" x2="215" y2="146" stroke="var(--accent-green)" stroke-width="2.4"/>
  <text x="203" y="110" text-anchor="middle" font-size="11" font-weight="650" fill="var(--accent-green)">2</text>
  <text x="300" y="86" text-anchor="start" font-size="11.5" fill="var(--text-soft)">1 — header: directory, geo tags, tile offsets</text>
  <text x="300" y="108" text-anchor="start" font-size="11.5" fill="var(--text-soft)">2 — one range request per needed tile at the matching level</text>
  <text x="440" y="300" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Nothing else is transferred. A 4 GB mosaic at regional zoom costs about 200 KB.</text>
</svg>

*Figure 1 — Two kinds of request, and no third.*

## Minimal reproducible solution

The bucket configuration is short, and every line of it exists because omitting it produces a specific failure.

```python
import json


def cors_configuration(origins: list[str]) -> dict:
    """CORS rules that let a browser read a COG by range request.

    Both header lists are mandatory and are the usual omission. Without Range
    in the allowed headers the preflight fails; without Content-Range and
    Content-Length in the exposed headers the fetch succeeds but the client
    cannot tell which bytes it received, which surfaces as a corrupt-file
    error rather than as a permissions problem.
    """
    return {
        "CORSRules": [{
            "AllowedOrigins": origins,
            "AllowedMethods": ["GET", "HEAD"],
            "AllowedHeaders": ["Range", "If-None-Match", "Origin"],
            "ExposeHeaders": [
                "Content-Range", "Content-Length",
                "Accept-Ranges", "ETag",
            ],
            "MaxAgeSeconds": 3600,
        }]
    }


def apply_cors(client, bucket: str, origins: list[str]) -> None:
    client.put_bucket_cors(
        Bucket=bucket, CORSConfiguration=cors_configuration(origins))
```

Wildcard origins are acceptable for genuinely public deliverables and a mistake for anything else — a permissive CORS policy on a private bucket does not grant access, but it does let any page attempt it, which turns an authorisation boundary into an audit problem.

## Proving it works from the outside

Configuration that looks right and a service that behaves are different claims. Three checks, each catching a distinct failure.

```python
import requests


def probe_cog_endpoint(url: str, *, origin: str) -> dict:
    """Exercise exactly what a browser will do, and report what fails.

    Testing from Python without an Origin header passes in cases where a
    browser will fail, because CORS is only enforced cross-origin. Sending the
    header is what makes this probe representative.
    """
    problems = []
    headers = {"Origin": origin}

    head = requests.head(url, headers=headers, timeout=20)
    if head.status_code >= 400:
        problems.append(f"HEAD returned {head.status_code}")
    if head.headers.get("Accept-Ranges") != "bytes":
        problems.append("Accept-Ranges is not bytes — ranges unsupported")
    if head.headers.get("Content-Encoding"):
        problems.append(
            f"Content-Encoding {head.headers['Content-Encoding']} breaks ranges")

    allowed = head.headers.get("Access-Control-Allow-Origin")
    if allowed not in (origin, "*"):
        problems.append(f"origin {origin} not allowed (got {allowed})")

    exposed = head.headers.get("Access-Control-Expose-Headers", "").lower()
    for needed in ("content-range", "content-length"):
        if needed not in exposed:
            problems.append(f"{needed} is not exposed to the browser")

    part = requests.get(url, headers={**headers, "Range": "bytes=0-4095"},
                        timeout=20)
    if part.status_code != 206:
        problems.append(f"range request returned {part.status_code}, want 206")
    elif part.content[:2] not in (b"II", b"MM"):
        problems.append("first bytes are not a TIFF header")
    elif len(part.content) != 4096:
        problems.append(f"asked for 4096 bytes, received {len(part.content)}")

    return {"ok": not problems, "problems": problems,
            "bytes_for_header": len(part.content)}
```

The length check at the end catches the transport-compression failure that every other check passes: a gzipped object returns a 200 with the whole file, or a 206 with the wrong byte count, and a client reading tile offsets from those bytes produces nonsense.

## When a tile server is still the answer

Direct range reads are not universally better. Four situations genuinely call for a server in front.

**On-the-fly reprojection.** A COG in a national grid served to a web map in Web Mercator has to be reprojected somewhere. A client can do it, slowly and per tile; a server does it once and caches.

**Dynamic styling.** Changing the stretch on a float32 DEM, applying a colour ramp, or compositing bands on demand is server work. Baking a styled 8-bit visual product is the alternative, and often the better one.

**Access control per user.** Object storage grants access to an object. Anything finer — this client sees this site only — needs a layer that knows who is asking.

**Very high concurrency.** A public map with thousands of simultaneous viewers issues an enormous number of small requests. A tile cache in front collapses them.

<svg viewBox="34 40 792 282" role="img" aria-labelledby="rr2-t rr2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rr2-t">When direct range reads suffice and when a tile server is required</title>
  <desc id="rr2-d">Two columns. The direct column covers a raster already in the display projection, fixed styling baked into an eight-bit visual product, access granted at the object level, and modest concurrency; the note is that no server is needed at all. The tile server column covers on-the-fly reprojection from a national grid to Web Mercator, dynamic styling such as changing the stretch on a float elevation model, per-user access control finer than object permissions, and very high concurrency where a cache collapses many small requests.</desc>
  <rect class="svg-canvas" x="34" y="40" width="792" height="282" fill="var(--surface)"/>
  <rect x="50" y="56" width="360" height="250" rx="10" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="230" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">direct range reads suffice</text>
  <text x="80" y="132" text-anchor="start" font-size="11.5" fill="var(--text)">already in the display projection</text>
  <text x="80" y="162" text-anchor="start" font-size="11.5" fill="var(--text)">fixed styling, baked into 8-bit visual</text>
  <text x="80" y="192" text-anchor="start" font-size="11.5" fill="var(--text)">access granted at the object level</text>
  <text x="80" y="222" text-anchor="start" font-size="11.5" fill="var(--text)">modest concurrency</text>
  <text x="80" y="266" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--accent-green)">no server to deploy or pay for</text>
  <rect x="450" y="56" width="360" height="250" rx="10" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.8"/>
  <text x="630" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">a tile server is required</text>
  <text x="480" y="132" text-anchor="start" font-size="11.5" fill="var(--text)">reprojection from a national grid</text>
  <text x="480" y="162" text-anchor="start" font-size="11.5" fill="var(--text)">dynamic stretch on a float DEM</text>
  <text x="480" y="192" text-anchor="start" font-size="11.5" fill="var(--text)">per-user access, finer than objects</text>
  <text x="480" y="222" text-anchor="start" font-size="11.5" fill="var(--text)">very high concurrency</text>
  <text x="480" y="266" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--accent-gold)">a cache collapses many small reads</text>
</svg>

*Figure 2 — The four reasons, and no others worth deploying for.*

## Putting a CDN in front

Object storage answers range requests correctly and answers them from one region. A viewer on the other side of the world pays that latency on every tile, and at high zoom a map view is a dozen sequential-ish requests, so the round trips add up into something the user perceives as sluggishness rather than as distance.

A CDN removes most of that, provided it is configured to pass ranges through rather than to normalise them. Three settings decide it: range requests must be forwarded to the origin rather than collapsed into a full-object fetch, the `Range` header must be part of the cache key so two different byte ranges are not served the same cached response, and the CORS headers set at the origin must be forwarded rather than stripped.

Because deliverable keys are never overwritten, the cache policy can be maximally aggressive — the immutable `Cache-Control` set at upload does the work, and no invalidation is ever needed for pixel data. The catalogue JSON is the exception and wants a short time to live, which is a good reason to keep it on a separate path prefix with its own cache behaviour rather than trying to express both policies in one rule.

<svg viewBox="0 0 880 372" role="img" aria-labelledby="corsfail-t corsfail-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="corsfail-t">How each configuration fault presents to whoever reports it</title>
  <desc id="corsfail-d">Three rows. A missing Range entry in the allowed headers presents as the map simply never loading the layer, with a preflight failure visible only in the browser's own console and nothing at all in the server logs. Missing Content-Range in the exposed headers presents as a corrupt file error, because the client receives bytes it cannot locate within the file and concludes the raster is damaged. A transport encoding set on the object presents as a layer that works when the whole file is downloaded and fails in every browser, which reliably sends people to investigate the raster rather than the storage.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">Range not allowed</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">the layer never loads; visible only in the browser console</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">Content-Range not exposed</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">reported as a corrupt file — the client cannot place the bytes</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">a transport encoding set</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">works on download, fails in every browser — sends people to the raster</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">None of the three reports itself as a configuration problem, which is why the probe matters.</text>
</svg>

*Figure 3 — Three faults, three misleading symptoms.*

## Edge-case matrix

| Situation | Effect | Handling |
| --- | --- | --- |
| Range missing from allowed headers | Preflight fails | Add it to AllowedHeaders |
| Content-Range not exposed | Reads as file corruption | Add it to ExposeHeaders |
| Content-Encoding set | Wrong bytes returned | Remove it at the origin |
| Raster striped, not tiled | Whole rows fetched | Re-export as a valid COG |
| No overviews | Full resolution at every zoom | Build overviews on export |
| CDN strips Range | Silent whole-file transfer | Configure range pass-through |
| Wildcard CORS on private data | Audit exposure | Enumerate the origins |
| Probe without an Origin header | Passes, browser fails | Send Origin in the probe |

## Verification snippet

```python
def cost_of_a_view(url: str, *, origin: str, tiles: int = 12) -> dict:
    """Estimate what one map view actually transfers.

    If this is not far smaller than the file, the layout is not working — the
    usual causes are a striped raster or missing overviews, both of which
    validate as GeoTIFFs and neither of which behaves as a COG.
    """
    head = requests.head(url, headers={"Origin": origin}, timeout=20)
    total = int(head.headers.get("Content-Length", 0))

    probe = requests.get(url, headers={"Origin": origin,
                                       "Range": "bytes=0-16383"}, timeout=20)
    header_bytes = len(probe.content)
    estimate = header_bytes + tiles * 64 * 1024

    return {
        "file_bytes": total,
        "estimated_view_bytes": estimate,
        "fraction": estimate / total if total else 1.0,
        "behaving_as_cog": (estimate / total if total else 1.0) < 0.02,
    }
```

## When to escalate

- **The probe passes and the browser still fails.** Look at a CDN or proxy between the two. Stripping or rewriting `Range` is the usual cause and is invisible from a direct probe against the origin.
- **Every zoom transfers the full resolution.** The raster has no overviews. Re-export it; no amount of serving configuration compensates.
- **Reads are correct but slow.** Latency per request dominates at high zoom. A CDN in front, or a larger internal tile size on export, both help — and the second is free.

## Related

- [Publishing Rasters to STAC and Object Storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/)
- [Tiling and Serving Orthomosaics as XYZ Tiles](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/tiling-and-serving-orthomosaics-as-xyz-tiles/)
- [Uploading COGs to Object Storage with Python](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/uploading-cogs-to-object-storage-with-python/)

← [Publishing Rasters to STAC and Object Storage](https://www.dronephotogrammetry.org/dem-dsm-generation-raster-export-automation/publishing-rasters-to-stac-and-object-storage/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Serving COG Range Requests Without a Tile Server",
  "description": "Configure object storage so a browser can read a Cloud-Optimized GeoTIFF directly by HTTP range request, prove it from outside, and recognise the cases that still need a tile server.",
  "step": [
    {"@type": "HowToStep", "name": "Understand the two request kinds", "text": "A client fetches the header for tile offsets, then one range request per tile at the matching overview level, and nothing else."},
    {"@type": "HowToStep", "name": "Allow Range and expose Content-Range", "text": "Without the first the preflight fails; without the second the fetch succeeds but the client cannot tell which bytes it received, which surfaces as file corruption."},
    {"@type": "HowToStep", "name": "Probe with an Origin header", "text": "Testing from Python without one passes in cases where a browser fails, because CORS is only enforced cross-origin."},
    {"@type": "HowToStep", "name": "Check the returned byte count", "text": "A transport-compressed object returns the whole file or the wrong count, and a client reading tile offsets from those bytes produces nonsense."},
    {"@type": "HowToStep", "name": "Deploy a tile server only for the four real reasons", "text": "On-the-fly reprojection, dynamic styling, per-user access control and very high concurrency; otherwise direct range reads need no server at all."}
  ]
}
</script>
