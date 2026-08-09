---
title: "Python Script to Split Large Datasets for Processing"
description: "Split oversized UAV image blocks into spatially buffered tiles in Python so bundle adjustment stops diverging and OOM-killing — without breaking flight-line adjacency."
slug: python-script-to-split-large-datasets-for-processing
type: article
breadcrumb: "Splitting Large Datasets"
datePublished: 2026-03-18
dateModified: 2026-06-25
---

# Python Script to Split Large Datasets for Processing

You queued a 15,000-image survey for [bundle adjustment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/) and the solver either died with `MemoryError` during Jacobian assembly or churned for hours before reporting `did not converge`. The instinctive fix — split the folder into smaller batches by filename or index — made it worse: now the reconstruction has seams, tiles drift apart by metres at their shared edges, and the merged sparse cloud is unusable. This page solves that exact failure: how to cut an oversized image block into solver-sized pieces in Python *without* destroying the spatial adjacency that structure-from-motion depends on.

## Why naive splitting breaks reconstruction

Bundle adjustment is a global least-squares solve over a graph of tie points. Two images contribute a usable constraint only when they observe the same ground features, which on a normal mission means they were captured physically close together with high forward and side overlap. The convergence of the solver therefore depends on the *topology* of that graph, not on the order images sit in a directory.

Sequential chunking — splitting by file index, capture time, or alphabetical sort — severs that topology. A serpentine flight pattern places `DJI_0500.JPG` and `DJI_0501.JPG` next to each other in the list but on opposite ends of adjacent flight lines on the ground; conversely, two frames that overlap heavily can be hundreds of indices apart. Cut the list into blocks and you slice straight through dense tie-point clusters, leaving each piece with a sparse, rank-deficient match matrix. Relative orientation then fails or, worse, succeeds on a degenerate subset and produces a self-consistent but geographically wrong block — the same axis-order-style drift the parent guide warns about, except caused by topology loss rather than a CRS bug.

The correct unit of partition is *space*, not sequence. If you tile the survey by ground position and let neighbouring tiles share a buffer zone of images, every internal seam still has hundreds of cross-tie observations spanning it, so each tile orients independently and the tiles re-register cleanly in a final global pass. That buffer is the whole game: too thin and the seams gap; too thick and you waste memory re-solving the same frames. This builds directly on the same overlap discipline used for [calculating optimal flight overlap for Python processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/) — here you are preserving captured overlap rather than planning it.

<svg viewBox="0 0 760 452" role="img" aria-label="Comparison of two ways to split a serpentine drone survey for bundle adjustment. On the left, a sequential split by file index carves the same boustrophedon flight path into three index-based blocks; because the block boundaries fall between parallel, ground-adjacent flight lines, the dense side-overlap ties that span those lines are severed, shown as dashed seams with cross marks. On the right, spatial buffered tiling covers the survey with four overlapping square tiles whose shared buffer bands still contain cross-tie images, so the ties survive every seam and each tile re-registers cleanly." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title>Sequential index split versus spatial buffered tiling</title>
  <desc>Side-by-side panels over the same serpentine flight path. The left panel splits by file index into three coloured blocks whose boundaries cut the side-overlap ties between adjacent flight lines, marked by gold dashed seams. The right panel covers the survey with four overlapping tiles whose green buffer bands retain cross-tie images across every seam.</desc>
  <rect class="svg-canvas" x="0" y="0" width="760" height="452" fill="var(--surface)"/>
  <defs>
    <marker id="splseam-x" markerWidth="9" markerHeight="9" refX="4.5" refY="4.5">
      <path d="M2,2 L7,7 M7,2 L2,7" fill="none" stroke="var(--accent-gold)" stroke-width="1.5"/>
    </marker>
  </defs>
  <!-- panel headers -->
  <text x="195" y="28" text-anchor="middle" font-size="15" font-weight="700" fill="var(--text)">Sequential split</text>
  <text x="195" y="46" text-anchor="middle" font-size="12" fill="var(--muted)">by file index — ties severed</text>
  <text x="565" y="28" text-anchor="middle" font-size="15" font-weight="700" fill="var(--text)">Spatial buffered tiling</text>
  <text x="565" y="46" text-anchor="middle" font-size="12" fill="var(--muted)">by ground position — ties survive</text>
  <line x1="380" y1="64" x2="380" y2="300" stroke="var(--border)" stroke-width="1.2" stroke-dasharray="3 5"/>
  <!-- ===== LEFT: sequential split ===== -->
  <!-- flight-continuity connectors crossing the block boundaries -->
  <g fill="none" stroke="var(--text-soft)" stroke-width="1.3" stroke-dasharray="3 4" opacity="0.7">
    <path d="M70,150 V180"/>
    <path d="M70,210 V240"/>
  </g>
  <!-- block A -->
  <path d="M70,120 H300 V150 H70" fill="none" stroke="var(--primary)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- block B -->
  <path d="M70,180 H300 V210 H70" fill="none" stroke="var(--accent-green)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- block C -->
  <path d="M70,240 H300 V270 H70" fill="none" stroke="var(--accent-violet)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- severed-tie seams between ground-adjacent lines -->
  <g>
    <line x1="66" y1="165" x2="304" y2="165" stroke="var(--accent-gold)" stroke-width="1.6" stroke-dasharray="6 5" marker-start="url(#splseam-x)" marker-end="url(#splseam-x)"/>
    <line x1="66" y1="225" x2="304" y2="225" stroke="var(--accent-gold)" stroke-width="1.6" stroke-dasharray="6 5" marker-start="url(#splseam-x)" marker-end="url(#splseam-x)"/>
  </g>
  <text x="185" y="289" text-anchor="middle" font-size="11.5" fill="var(--accent-gold)" font-weight="600">side-overlap ties cut at block boundary</text>
  <!-- ===== RIGHT: spatial buffered tiling ===== -->
  <!-- Buffer bands: the shared ground the neighbouring tiles both cover. Drawn
       as filled regions rather than boxes because they are not nodes — they are
       the intersection the tiles above them create. -->
  <g fill="var(--accent-green)" opacity="0.18">
    <path d="M527,112 H587 V278 H527 Z"/>
    <path d="M437,160 H677 V230 H437 Z"/>
  </g>
  <!-- Four ground footprints, deliberately overlapping: the shared strips are
       the buffer. Drawn as outlines rather than boxes because they are map
       extents laid over one survey, not stacked nodes. -->
  <g fill="none" stroke="var(--primary)" stroke-width="1.5">
    <path d="M437,112 H587 V230 H437 Z" fill="var(--primary-050)" opacity="0.85"/>
    <path d="M527,112 H677 V230 H527 Z"/>
    <path d="M437,160 H587 V278 H437 Z"/>
    <path d="M527,160 H677 V278 H527 Z"/>
  </g>
  <!-- continuous survey path beneath tiles -->
  <path d="M445,120 H675 V150 H445 V180 H675 V210 H445 V240 H675 V270 H445" fill="none" stroke="var(--text-soft)" stroke-width="1.6" stroke-linejoin="round" opacity="0.75"/>
  <!-- cross-tie images surviving inside the buffer bands -->
  <g fill="var(--accent-green)" stroke="var(--surface)" stroke-width="0.8">
    <circle cx="557" cy="150" r="3.4"/>
    <circle cx="557" cy="180" r="3.4"/>
    <circle cx="557" cy="210" r="3.4"/>
    <circle cx="495" cy="195" r="3.4"/>
    <circle cx="620" cy="195" r="3.4"/>
    <circle cx="557" cy="195" r="3.4"/>
  </g>
  <text x="557" y="289" text-anchor="middle" font-size="11.5" fill="var(--accent-green)" font-weight="600">cross-ties span every shared buffer</text>
  <!-- ===== legend ===== -->
  <g font-size="12" fill="var(--text-soft)">
    <line x1="40" y1="330" x2="74" y2="330" stroke="var(--accent-gold)" stroke-width="1.6" stroke-dasharray="6 5"/>
    <text x="82" y="334">block boundary — solved in isolation, seam ties lost</text>
    <rect x="40" y="352" width="34" height="14" fill="var(--accent-green)" opacity="0.18"/>
    <rect x="40" y="352" width="34" height="14" fill="none" stroke="var(--accent-green)" stroke-width="1.2"/>
    <text x="82" y="363">shared buffer zone — neighbouring tiles re-register cleanly</text>
    <circle cx="57" cy="386" r="3.4" fill="var(--accent-green)"/>
    <text x="82" y="390">cross-tie image observed by two tiles at once</text>
  </g>
</svg>

## Minimal reproducible solution

The partitioner below takes per-image GPS fixes (the output of your [EXIF GPS validation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/) pass), projects them into a metre-based CRS, and assigns each frame to every overlapping tile. Stride is deliberately smaller than tile size, so adjacent tiles share a buffer. It is intentionally compact — clarity over completeness — and emits a chunk manifest you can feed to the solver one tile at a time.

```python
import json
import math
from collections import defaultdict
from pathlib import Path

from pyproj import Transformer  # reproject to metres — never tile in raw degrees


def load_fixes(manifest: Path) -> dict[str, tuple[float, float]]:
    # Reuse your EXIF GPS validation output: {"DJI_0001.JPG": [lat, lon], ...}
    return json.loads(manifest.read_text())


def covering_indices(coord: float, origin: float, stride: float, tile_m: float) -> range:
    # Every tile whose [t, t + tile_m] span contains coord — normally 1-2 tiles.
    lo = math.ceil((coord - origin - tile_m) / stride)
    hi = math.floor((coord - origin) / stride)
    return range(lo, hi + 1)


def split_with_overlap(fixes, tile_m=800.0, overlap=0.20, min_imgs=50):
    if not 0.10 <= overlap < 0.50:
        raise ValueError("overlap must be in [0.10, 0.50) to buffer seams without bloat")
    lats = [lat for lat, _ in fixes.values()]
    lons = [lon for _, lon in fixes.values()]

    # 1. Pick the UTM zone from the survey centroid and project every fix to metres.
    zone = int((sum(lons) / len(lons) + 180) // 6) + 1
    epsg = (32600 if sum(lats) / len(lats) >= 0 else 32700) + zone  # N: 326xx, S: 327xx
    to_utm = Transformer.from_crs(4326, epsg, always_xy=True)
    pts = {name: to_utm.transform(lon, lat) for name, (lat, lon) in fixes.items()}

    # 2. Stride < tile size means neighbouring tiles share a buffer of cross-ties.
    stride = tile_m * (1.0 - overlap)
    ox = min(x for x, _ in pts.values())
    oy = min(y for _, y in pts.values())

    chunks: dict[str, list[str]] = defaultdict(list)
    for name, (x, y) in pts.items():
        # A frame deliberately lands in every tile that overlaps its position.
        for c in covering_indices(x, ox, stride, tile_m):
            for r in covering_indices(y, oy, stride, tile_m):
                chunks[f"tile_{r:03d}_{c:03d}"].append(name)

    # 3. Drop tiles too sparse to orient; those frames survive in an overlapping neighbour.
    return {tid: imgs for tid, imgs in chunks.items() if len(imgs) >= min_imgs}


if __name__ == "__main__":
    tiles = split_with_overlap(load_fixes(Path("validated_fixes.json")))
    Path("chunks.json").write_text(json.dumps(tiles, indent=2))
    print(f"{len(tiles)} tiles; sizes: {sorted(len(v) for v in tiles.values())}")
```

The three parameters that matter are `tile_m`, `overlap`, and `min_imgs`. Size `tile_m` so a single tile fits the solver's RAM budget — roughly 80–120 MB of descriptors per high-resolution RGB frame, so an 800 m tile carrying ~400 images sits comfortably under 16 GB. Keep `overlap` at 0.20–0.25: below ~0.12 the buffer carries too few cross-ties for the seam to close, which is the same convergence-starvation threshold that produces the parent guide's `did not converge` plateau. `min_imgs` of 50 reflects the floor below which a tile's relative-orientation matrix goes rank-deficient.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="cs-t cs-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cs-t">Submodel size against peak memory and merge-seam error</title>
  <desc id="cs-d">Two curves plotted against images per submodel, from one hundred to twelve hundred. Peak memory rises steadily with submodel size and crosses a marked host limit at about eight hundred images. Merge-seam error falls steeply as submodels grow, because larger submodels have proportionally less seam, flattening after about four hundred images. The region between four hundred and eight hundred is shaded as the usable band where the seam error is already near its floor and memory is still under the limit.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M330,60 H580 V290 H330 Z" fill="var(--accent-green)" opacity="0.12"/>
  <text x="455" y="52" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">usable band: 400–800 images</text>
  <line x1="90" y1="96" x2="800" y2="96" stroke="var(--accent-gold)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="88" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">host memory limit</text>
  <line x1="90" y1="60" x2="90" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="290" x2="800" y2="290" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="312" text-anchor="middle">100</text>
    <text x="270" y="312" text-anchor="middle">400</text>
    <text x="450" y="312" text-anchor="middle">700</text>
    <text x="630" y="312" text-anchor="middle">1000</text>
    <text x="790" y="312" text-anchor="middle">1200</text>
  </g>
  <text x="445" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">images per submodel</text>
  <polyline points="90,278 270,232 450,146 630,74 790,62" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
  <text x="672" y="128" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">peak memory</text>
  <polyline points="90,74 180,132 270,206 360,244 450,262 630,276 790,282" fill="none" stroke="var(--accent-violet)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <text x="196" y="106" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-violet)">merge-seam error</text>
  <text x="445" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Below the band the seams dominate; above it the run does not finish. The band, not a single number, is what to tune inside.</text>
</svg>

*Figure 2 — Splitting trades one failure for another. Small submodels are cheap and seamy; large ones are clean and unrunnable. The usable band is narrow enough that it is worth measuring on your own hardware once rather than guessing every project.*

## Edge-case matrix

Real survey folders are messier than the happy path. The table below lists the input variants that most often corrupt a partition and how the routine above handles each.

| Input variant | Symptom if unhandled | Handling here |
| --- | --- | --- |
| Frame with null / missing GPS | `KeyError` or silent `(0, 0)` placement dragging a tile to null island | Excluded upstream by the EXIF GPS validation pass — only validated fixes enter `load_fixes` |
| Tight isolated cluster below `min_imgs` | Orphan tile with a singular match matrix; relative orientation fails | Tile dropped at step 3; its frames persist in the overlapping neighbour tile |
| Linear corridor (powerline / road) survey | Long thin extent produces many near-empty tiles | Buffered stride keeps consecutive frames co-tiled; sparse end tiles fall below `min_imgs` and merge into neighbours |
| Survey straddling a UTM zone boundary | Metre coordinates shear at the seam, splitting one tile in two | Single centroid-derived zone keeps the whole block in one consistent metric frame |
| Southern-hemisphere mission | Wrong EPSG (northern zone) flips Y, mirroring the layout | Hemisphere test selects `327xx` so northings stay positive |
| One oversized tile exceeding RAM | `MemoryError` during descriptor extraction | Lower `tile_m`; the same fixes re-tile finer with no other change |

<svg viewBox="0 0 820 400" role="img" aria-labelledby="mf-t mf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mf-t">Checks a split manifest must pass before any submodel is queued</title>
  <desc id="mf-d">A four-step validation chain drawn as boxes joined by downward arrows. Step one checks that every image in the source set appears in exactly one submodel, so nothing is lost or duplicated. Step two checks that each submodel shares at least a minimum number of images with a neighbour, which is what lets the merge align them. Step three checks that the submodel adjacency graph is connected, so the block cannot reconstruct into disconnected pieces. Step four checks that each submodel carries at least three ground control observations. Any failure routes right into a single stop box that refuses to queue the job.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="mf-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="mf-r" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-red)"/></marker>
  </defs>
  <rect x="60" y="30" width="330" height="62" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="225" y="56" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">1 · partition is a partition</text>
  <text x="225" y="76" text-anchor="middle" font-size="11.5" fill="var(--text)">every image in exactly one submodel</text>
  <line x1="225" y1="92" x2="225" y2="114" stroke="currentColor" stroke-width="1.5" marker-end="url(#mf-a)"/>
  <rect x="60" y="118" width="330" height="62" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="225" y="144" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">2 · neighbours actually overlap</text>
  <text x="225" y="164" text-anchor="middle" font-size="11.5" fill="var(--text)">shared images ≥ min_overlap_images</text>
  <line x1="225" y1="180" x2="225" y2="202" stroke="currentColor" stroke-width="1.5" marker-end="url(#mf-a)"/>
  <rect x="60" y="206" width="330" height="62" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="225" y="232" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">3 · adjacency graph is connected</text>
  <text x="225" y="252" text-anchor="middle" font-size="11.5" fill="var(--text)">no island that can never be merged</text>
  <line x1="225" y1="268" x2="225" y2="290" stroke="currentColor" stroke-width="1.5" marker-end="url(#mf-a)"/>
  <rect x="60" y="294" width="330" height="62" rx="9" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="225" y="320" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">4 · control reaches every submodel</text>
  <text x="225" y="340" text-anchor="middle" font-size="11.5" fill="var(--text)">≥ 3 GCP observations each</text>
  <g stroke="var(--accent-red)" stroke-width="1.6" stroke-dasharray="6 4" fill="none" marker-end="url(#mf-r)">
    <path d="M394,61 H520"/>
    <path d="M394,149 H520"/>
    <path d="M394,237 H520"/>
    <path d="M394,325 H520"/>
  </g>
  <rect x="524" y="140" width="240" height="106" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="644" y="172" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">Do not queue</text>
  <text x="644" y="196" text-anchor="middle" font-size="11.5" fill="var(--text)">Report the offending submodel</text>
  <text x="644" y="216" text-anchor="middle" font-size="11.5" fill="var(--text)">and re-plan the split.</text>
  <text x="644" y="238" text-anchor="middle" font-size="11" fill="var(--muted)">hours cheaper than merging later</text>
  <text x="410" y="384" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">All four checks are pure set arithmetic on the manifest — they run in under a second and need none of the imagery.</text>
</svg>

*Figure 3 — The split is a plan, and a plan is checkable. Each of these four failures is invisible until the merge stage hours later, where it costs the whole run.*

## Verify the split before you queue it

Never hand a manifest to the solver without asserting two invariants: no frame was silently lost, and neighbouring tiles genuinely share ties. The check below fails loudly if either breaks.

```python
def verify_partition(fixes, tiles):
    assigned = {name for imgs in tiles.values() for name in imgs}
    dropped = set(fixes) - assigned
    # Every frame must survive in at least one retained tile.
    assert not dropped, f"{len(dropped)} frames orphaned, e.g. {sorted(dropped)[:5]}"

    # Overlap is real only if some tile pairs actually share frames.
    members = [set(v) for v in tiles.values()]
    shared = sum(bool(a & b) for i, a in enumerate(members) for b in members[i + 1:])
    print(f"{len(assigned)}/{len(fixes)} frames retained across {len(tiles)} tiles; "
          f"{shared} tile pairs share cross-ties")
    assert shared > 0, "No tiles overlap — bundle adjustment will gap at every seam"
```

A healthy result retains close to 100% of validated frames and reports a non-zero count of overlapping tile pairs. If `dropped` is large, your `tile_m` is too small for the flight density; if `shared` is zero, `overlap` collapsed to zero and you have rebuilt the naive split you were trying to avoid.

## When to escalate

This spatial partitioner is the right tool when the block is simply too large for one solve. Move past it and back to the parent workflow when:

- **The merged tiles still drift after a global pass.** That is no longer a splitting problem but a residual-distribution one — return to [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/) and rebalance against ground control before re-exporting.
- **Individual tiles fit RAM but each tile's *dense* stage still OOM-kills.** Tiling the alignment graph does not bound the densification stage; pair this with [reducing RAM usage during dense matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/reducing-ram-usage-during-dense-matching/).
- **Tiles share frames but not a coordinate frame.** If your fixes were never normalised to one CRS, fix that first with [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/); no buffer can rescue tiles solved in different projections.

## Related

- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Reducing RAM Usage During Dense Matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/reducing-ram-usage-during-dense-matching/)
- [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)
- [How to Validate EXIF GPS Data Before Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/how-to-validate-exif-gps-data-before-processing/)

← [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Python Script to Split Large Datasets for Processing",
  "description": "Partition an oversized UAV image block into spatially buffered tiles in Python so bundle adjustment converges without losing flight-line adjacency.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Project fixes to a metric CRS",
      "text": "Load validated per-image GPS fixes and reproject them from WGS84 into a single centroid-derived UTM zone so distances are measured in metres."
    },
    {
      "@type": "HowToStep",
      "name": "Assign frames to buffered tiles",
      "text": "Walk a grid whose stride is smaller than the tile size, assigning each frame to every overlapping tile so neighbouring tiles share cross-tie images."
    },
    {
      "@type": "HowToStep",
      "name": "Prune sparse tiles",
      "text": "Discard tiles below the minimum-image threshold; their frames survive in an overlapping neighbour, avoiding rank-deficient orientation matrices."
    },
    {
      "@type": "HowToStep",
      "name": "Verify the partition",
      "text": "Assert that no frame was orphaned and that some tile pairs share frames before queueing the manifest for bundle adjustment."
    }
  ]
}
</script>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "Why did splitting my dataset by filename make reconstruction worse?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "File order does not match ground position on a serpentine flight, so index-based chunks cut through dense tie-point clusters and leave each piece with a rank-deficient match matrix. Split by spatial position with buffered overlap instead, so every seam retains cross-tie observations."
      }
    },
    {
      "@type": "Question",
      "name": "How much overlap should buffered tiles share?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Keep the buffer at 20-25 percent of tile size. Below about 12 percent the seam carries too few cross-ties and bundle adjustment fails to converge; well above 30 percent you waste memory re-solving the same frames in multiple tiles."
      }
    },
    {
      "@type": "Question",
      "name": "What size should each tile be?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Size the tile so its frames fit the solver's RAM budget, roughly 80 to 120 MB of descriptors per high-resolution RGB image. An 800 m tile of about 400 frames stays under 16 GB; if a tile still OOM-kills, lower tile_m and re-run."
      }
    },
    {
      "@type": "Question",
      "name": "My southern-hemisphere survey came out mirrored. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A northern UTM EPSG was used, flipping the northing axis. Select an EPSG in the 327xx band for southern latitudes so projected Y stays positive and the tile layout matches the ground."
      }
    }
  ]
}
</script>
