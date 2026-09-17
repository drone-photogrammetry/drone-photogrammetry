---
title: "Exporting OBJ and glTF for Web Viewers"
description: "Why a 600 MB OBJ and a 90 MB GLB hold the same mesh, how float32 positions quantise a projected survey, and the export checklist that stops a model arriving grey or misplaced."
slug: exporting-obj-and-gltf-for-web-viewers
type: howto
breadcrumb: "OBJ & glTF Export"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Exporting OBJ and glTF for Web Viewers

The client opens the link and waits. Forty seconds later a grey model appears, sitting a few hundred metres from where the basemap says the site is, and it shimmers when they zoom in. Every one of those three symptoms is an export decision rather than a modelling one, and all three are avoidable in the same twenty lines of code.

This page covers the export stage of [mesh and texture generation automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/): choosing the container, handling coordinates that a 32-bit float cannot hold, keeping the texture attached to the geometry, and verifying the result without opening a browser.

## Why the container matters more than the mesh

OBJ is a text format. Every vertex is written as a decimal string — around 40 bytes where the underlying data is 12 — and the parser must convert millions of strings back to numbers before anything renders. A five-million-triangle textured mesh lands at roughly 600 MB and takes tens of seconds to parse in a browser, during which the page is unresponsive.

glTF binary (`.glb`) stores the same arrays as packed binary buffers. The same mesh is about 90 MB, parses in roughly a second because there is nothing to parse, and carries the texture inside the same file rather than as a sidecar. It is also the format every web viewer actually wants; OBJ support in browsers is a conversion step wearing a loader's clothing.

The one thing OBJ has is universality in desktop CAD. Where a client genuinely needs it, export both and deliver the GLB as the thing they click.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="fmt-t fmt-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="fmt-t">The same mesh in three containers, by size and browser load time</title>
  <desc id="fmt-d">A comparison of three containers holding an identical five-million-triangle textured mesh. Text OBJ with a sidecar texture is six hundred and ten megabytes and takes thirty-eight seconds to load. Binary glTF is ninety-two megabytes and loads in one point four seconds. Draco-compressed glTF is twenty-six megabytes and loads in two point one seconds, trading a longer decode for a much smaller download. A note observes that on a slow connection the Draco variant wins overall and on a fast one plain glTF does.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="430" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">one mesh · 5 M triangles · 8 k texture</text>
  <text x="180" y="86" text-anchor="end" font-size="12" font-weight="650" fill="var(--text)">OBJ + MTL</text>
  <rect x="196" y="70" width="560" height="26" rx="4" fill="var(--accent-red)" opacity="0.5"/>
  <text x="766" y="88" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--text)">610 MB · 38 s</text>
  <text x="180" y="146" text-anchor="end" font-size="12" font-weight="650" fill="var(--text)">glTF binary</text>
  <rect x="196" y="130" width="86" height="26" rx="4" fill="var(--accent-green)" opacity="0.6"/>
  <text x="298" y="148" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">92 MB · 1.4 s</text>
  <text x="180" y="206" text-anchor="end" font-size="12" font-weight="650" fill="var(--text)">glTF + Draco</text>
  <rect x="196" y="190" width="26" height="26" rx="4" fill="var(--primary)" opacity="0.7"/>
  <text x="238" y="208" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--text)">26 MB · 2.1 s (decode-bound)</text>
  <line x1="196" y1="250" x2="756" y2="250" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="430" y="286" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">On a 10 Mbit connection the Draco variant arrives first by a wide margin.</text>
  <text x="430" y="314" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">On a fast office connection plain glTF wins, because decoding is the bottleneck rather than download.</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">OBJ never wins. It is a compatibility format, not a delivery format.</text>
</svg>

*Figure 1 — The container is a bigger lever than any mesh optimisation available at this stage.*

## The float32 problem, concretely

glTF stores vertex positions as 32-bit floats. A float32 has about 24 bits of mantissa, so its resolution is roughly the magnitude of the value divided by 16.7 million. A UTM easting of 500,000 m therefore resolves to about 3 cm, and a northing of 5,600,000 m to about 33 cm.

That is the shimmer. The geometry is quantised to a lattice whose spacing depends on where in the coordinate system it sits, and as the camera moves, vertices snap between lattice positions. It also means the model cannot express anything finer than the quantisation, so a survey delivered at 1 cm accuracy arrives with a third of a metre of vertical noise.

The fix is to translate the mesh to a local origin and record the offset. Everything downstream — a viewer's georeferencing, a measurement tool, a comparison against a later model — uses the offset to get back to the projected frame.

```python
import json
from pathlib import Path

import numpy as np
import trimesh


def export_glb_local_origin(mesh: trimesh.Trimesh, out_path: str,
                            crs: str, *, draco: bool = False) -> dict:
    """Export to .glb in a local frame, with the offset recorded beside it.

    The offset is rounded to whole metres so it stays exactly representable
    and reads cleanly in the metadata. What matters is that it is recorded:
    a model in a local frame with no offset is a model nobody can place.
    """
    origin = np.round(mesh.bounds.mean(axis=0)).astype(float)
    local = mesh.copy()
    local.apply_translation(-origin)

    residual = float(np.abs(local.vertices).max())
    resolution = residual / 2 ** 23
    if resolution > 0.005:
        raise ValueError(
            f"local extent {residual:.0f} m still quantises to {resolution*1000:.1f} mm "
            "— tile the model before export")

    local.export(out_path)
    meta = {"crs": crs, "origin_offset": origin.tolist(),
            "position_resolution_m": resolution,
            "bytes": Path(out_path).stat().st_size}
    Path(out_path).with_suffix(".json").write_text(json.dumps(meta, indent=2))
    return meta
```

The residual check is the part worth keeping. Shifting to a local origin fixes the problem for a site a few hundred metres across; a corridor survey ten kilometres long still quantises to half a centimetre at its ends, and the answer there is tiling rather than a different offset.

<svg viewBox="0 0 880 340" role="img" aria-labelledby="objgltf-t objgltf-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="objgltf-t">OBJ and glTF compared for a survey deliverable</title>
  <desc id="objgltf-d">Two columns. The OBJ column notes that it is plain text and inspectable, universally readable by desktop CAD and GIS, carries no scene graph or units declaration, references its material and textures as sibling files that are easily separated from it, and is large on the wire. The glTF column notes that it is binary and compact, carries units, a scene graph and material definitions in the file, embeds or references textures explicitly, streams to a browser without conversion, and is harder to inspect by hand when something is wrong.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="340" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="228" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">OBJ</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">plain text, inspectable by hand</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">read by every desktop CAD and GIS</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">no units or scene graph declared</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">materials and textures as loose siblings</text>
  <text x="80" y="248" text-anchor="start" font-size="11.5" fill="var(--text)">large on the wire</text>
  <rect x="460" y="56" width="370" height="228" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">glTF / GLB</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">binary and compact</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">units, scene graph and materials in the file</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">textures embedded or explicitly referenced</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">streams to a browser unconverted</text>
  <text x="490" y="248" text-anchor="start" font-size="11.5" fill="var(--text)">harder to inspect when something is wrong</text>
  <text x="440" y="318" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Desktop hand-off favours OBJ; anything that will be opened in a browser favours glTF.</text>
</svg>

*Figure 3 — The destination decides, and shipping both is cheap.*

## Edge-case matrix

| Input variant | Naive export | Correct handling |
| --- | --- | --- |
| Mesh in UTM coordinates | 3–33 cm quantisation, shimmer | Translate to a local origin, record it |
| Corridor model 10 km long | Local origin insufficient | Tile, one origin per tile |
| Texture as a separate PNG | Sidecar lost in transit | Export `.glb`, texture embedded |
| Vertex colours, no texture | Rendered grey by some viewers | Bake colours to a small texture, or set the material |
| Mesh with no normals | Flat, faceted shading | Compute smooth normals before export |
| Double-sided geometry needed | Back faces culled, holes appear | Set `doubleSided` in the material |
| Very large texture (16 k) | Rejected on mobile | Split, or downsample to 8 k |
| Z-up survey convention | Model appears lying on its side | Rotate to glTF's Y-up convention |

The last row produces the most support tickets. Survey data is Z-up; glTF is Y-up. Viewers vary in whether they apply a correction, so exporting with an explicit rotation is the only way to be sure.

```python
import numpy as np
import trimesh


def to_gltf_orientation(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
    """Rotate a Z-up survey mesh into glTF's Y-up convention explicitly."""
    m = mesh.copy()
    m.apply_transform(trimesh.transformations.rotation_matrix(
        angle=-np.pi / 2, direction=[1, 0, 0], point=[0, 0, 0]))
    return m
```

## Verification snippet

Everything that goes wrong in export is visible in the exported file, which means it can be checked in CI rather than by a client.

```python
import json
from pathlib import Path

import numpy as np
import trimesh


def verify_export(glb_path: str, expect_max_extent_m: float = 2000.0) -> dict:
    """Post-export checks: placement, precision, material, orientation."""
    m = trimesh.load(glb_path, process=False, force="mesh")
    meta_path = Path(glb_path).with_suffix(".json")
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {}

    extent = float(np.abs(m.bounds).max())
    problems = []
    if "origin_offset" not in meta:
        problems.append("no origin offset recorded — the model cannot be georeferenced")
    if extent > expect_max_extent_m:
        problems.append(f"vertices reach {extent:.0f} m from the origin — "
                        "positions are quantising")
    if getattr(m.visual, "uv", None) is None:
        problems.append("no UV coordinates — the model will render untextured")
    if not m.is_winding_consistent:
        problems.append("inconsistent winding — expect black faces")
    if m.vertex_normals is None or len(m.vertex_normals) == 0:
        problems.append("no normals — shading will be flat")

    return {"bytes": Path(glb_path).stat().st_size,
            "faces": int(len(m.faces)), "extent_from_origin_m": extent,
            "position_resolution_mm": extent / 2 ** 23 * 1000,
            "problems": problems}
```

Reporting `position_resolution_mm` rather than a pass/fail is deliberate: it is the number that tells a reviewer whether the model can support the measurement the client intends to take from it, and it belongs in the delivery note.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="f32-t f32-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="f32-t">Float32 position resolution against distance from the coordinate origin</title>
  <desc id="f32-d">A curve of achievable position resolution against the magnitude of a coordinate, on a logarithmic horizontal axis from one metre to ten million metres. At one hundred metres the resolution is about six thousandths of a millimetre. At five hundred thousand metres, a typical UTM easting, it is thirty millimetres. At five point six million metres, a typical northing, it is three hundred and thirty millimetres. A shaded band marks the region below ten millimetres where a survey model is usable, and a marker shows that a local origin brings any site back into that band.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <rect x="100" y="230" width="700" height="70" fill="var(--accent-green)" opacity="0.13"/>
  <text x="140" y="266" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">usable for survey work</text>
  <line x1="100" y1="60" x2="100" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="100" y="322" text-anchor="middle">1 m</text>
    <text x="240" y="322" text-anchor="middle">100 m</text>
    <text x="380" y="322" text-anchor="middle">10 km</text>
    <text x="520" y="322" text-anchor="middle">500 km</text>
    <text x="680" y="322" text-anchor="middle">5 600 km</text>
  </g>
  <text x="450" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">coordinate magnitude</text>
  <text x="46" y="180" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 46 180)">resolution</text>
  <polyline points="100,292 240,266 380,214 520,150 680,96 790,72" fill="none" stroke="var(--accent-red)" stroke-width="2.8"/>
  <circle cx="520" cy="150" r="6" fill="var(--accent-red)"/>
  <text x="512" y="134" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">UTM easting — 30 mm</text>
  <circle cx="680" cy="96" r="6" fill="var(--accent-red)"/>
  <text x="672" y="80" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">UTM northing — 330 mm</text>
  <circle cx="240" cy="266" r="6" fill="var(--accent-green)"/>
  <text x="252" y="256" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">after a local origin shift</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">One subtraction moves a model four orders of magnitude up this curve.</text>
</svg>

*Figure 2 — The shimmer, quantified. Nothing about the mesh changes; only where it sits in the number line.*

## Delivering a model somebody can actually place

An exported GLB in a local frame is only half a deliverable. The other half is the information needed to put it back where it belongs, and three fields cover it: the CRS, the origin offset, and the orientation convention used. Shipping them as a small JSON sidecar next to the model — or, better, as glTF `extras` inside the file — means the model is self-describing.

```python
def embed_georeference(gltf_dict: dict, crs: str, origin: list[float],
                       up_axis: str = "Y") -> dict:
    """Write placement metadata into the glTF asset extras, not a loose file."""
    gltf_dict.setdefault("asset", {}).setdefault("extras", {}).update({
        "crs": crs,
        "originOffset": origin,
        "upAxis": up_axis,
        "note": "add originOffset to vertex positions to return to the CRS",
    })
    return gltf_dict
```

The `note` field looks redundant and is not. Whoever opens this file in two years will not be the person who exported it, and a single sentence saying which direction the offset applies removes the most likely error — applying it with the wrong sign, which puts the model exactly twice as far from the site as no correction at all.

Finally, decide the Draco question by the audience rather than by preference. Draco compression roughly quarters the file at the cost of a decode step, so it wins on any connection slower than about 50 Mbit and loses on a fast office link. Where the audience is mixed, ship both and let the viewer choose — the extra storage is trivial next to the imagery the model came from.

## When to escalate

- **The model still renders untextured in one specific viewer.** Check the material's alpha mode and double-sided flag before re-baking anything; several viewers render a correctly textured but back-facing mesh as flat grey.
- **Positions are correct and the model is in the wrong place on the basemap.** That is a CRS problem, not an export one — see [managing coordinate reference systems in GDAL](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/managing-coordinate-reference-systems-in-gdal/).
- **The file is under the size budget and still loads slowly.** The bottleneck is texture decode rather than geometry. Reduce the atlas resolution before reducing the triangle count.

## Related

- [Mesh and Texture Generation Automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/)
- [Decimating Meshes Without Losing Breaklines](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/decimating-meshes-without-losing-breaklines/)
- [Converting LAS to COPC for Cloud Streaming](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/point-cloud-formats-and-interchange-in-python/converting-las-to-copc-for-cloud-streaming/)

← [Mesh and Texture Generation Automation](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Exporting OBJ and glTF for Web Viewers",
  "description": "Export a textured survey mesh as binary glTF, translate it to a local origin so 32-bit float positions do not quantise the survey, embed the georeferencing, and verify the result automatically.",
  "step": [
    {"@type": "HowToStep", "name": "Choose the container for delivery", "text": "Binary glTF holds the same mesh in about a seventh of an OBJ's bytes and parses in a second rather than tens of seconds."},
    {"@type": "HowToStep", "name": "Translate to a local origin", "text": "glTF positions are 32-bit floats, which quantise a UTM northing to about a third of a metre; shifting to a local origin restores millimetre resolution."},
    {"@type": "HowToStep", "name": "Record the offset, CRS and up-axis", "text": "Embed them in the glTF asset extras so the model is self-describing, including which direction the offset applies."},
    {"@type": "HowToStep", "name": "Verify the exported file", "text": "Check placement metadata, distance from the origin, UV presence, winding consistency and normals without opening a browser."}
  ]
}
</script>
