---
title: "Mesh and Texture Generation Automation"
description: "Turning a dense cloud into a textured mesh a client can open: surface reconstruction choices, decimation against a geometric error budget, UV unwrapping, and glTF export that survives a browser."
slug: mesh-and-texture-generation-automation
type: topic
breadcrumb: "Mesh & Texture"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Mesh and Texture Generation Automation

A textured mesh is the product clients react to. It is also the only product in this section that adds no measurement accuracy whatsoever — a mesh is a resampling of the point cloud, and every step of its production discards information. Knowing that is the key to automating it well: the goal is a file that opens quickly and looks right, not one that preserves every point.

The pipeline has four stages and each has one decision that matters. Surface reconstruction turns points into triangles, and the choice of method decides whether holes are filled or left open. Decimation reduces the triangle count, and the error budget decides whether breaklines survive. UV unwrapping assigns each triangle a patch of texture, and the seam policy decides whether the result has visible joins. Export writes a format, and the format decides whether a browser can open it at all.

This page automates all four from a classified cloud produced by [classifying point clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/).

**Audience and prerequisites.** Python 3.10+, a dense cloud with colour, and enough RAM to hold the mesh — which for a site-scale reconstruction means tiling. Meshing is the most memory-hungry stage in the whole photogrammetry chain.

## Prerequisites

| Library / tool | Minimum version | Install command | Role |
| --- | --- | --- | --- |
| `open3d` | ≥ 0.18 | `pip install open3d` | Poisson and ball-pivoting reconstruction, decimation |
| `trimesh` | ≥ 4.0 | `pip install "trimesh[easy]"` | Mesh repair, format conversion, glTF export |
| `pymeshlab` | ≥ 2023.12 | `pip install pymeshlab` | Quadric decimation with attribute preservation |
| `numpy` | ≥ 1.24 | `pip install numpy` | Vertex arrays, error metrics |
| `pillow` | ≥ 10.0 | `pip install pillow` | Texture atlas assembly |
| PDAL | ≥ 2.5 | `conda install -c conda-forge pdal` | Tiling the cloud before meshing |

## Conceptual architecture

Surface reconstruction has two families and they fail in opposite directions. **Poisson reconstruction** fits an implicit function to oriented points and extracts an isosurface. It produces watertight, smooth meshes and *always* closes holes — including the ones that represent genuinely missing data, which it fills with confident, invented geometry. **Ball pivoting** and the Delaunay family interpolate between actual points and leave holes where there are no points, producing meshes that are honest and often ragged.

For a visual deliverable, Poisson is usually right: the client wants a solid-looking model and an invented patch of ground under a tree is not being measured. For anything a measurement might be taken from, ball pivoting is right, because its holes are the truth. Making that choice explicit in the job definition — and recording it — is what stops a viewer's measurement tool being used on invented geometry.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="mesh-t mesh-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="mesh-t">Poisson and ball-pivoting reconstruction over the same gap in the points</title>
  <desc id="mesh-d">Two cross-sections through a point set containing a genuine gap where no points were reconstructed. The Poisson result spans the gap with a smooth confident surface that looks identical to the measured parts. The ball-pivoting result leaves the gap open, so the missing data is visible in the mesh itself. Below, a summary states that Poisson is correct for a visual deliverable and ball pivoting is correct whenever a measurement might be taken from the mesh, and that the decision belongs in the job definition.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--primary-700)">Poisson — watertight, fills the gap</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">ball pivoting — honest, leaves it open</text>
  <g fill="var(--text-soft)">
    <circle cx="60" cy="150" r="3"/><circle cx="96" cy="142" r="3"/><circle cx="132" cy="152" r="3"/>
    <circle cx="168" cy="144" r="3"/><circle cx="204" cy="150" r="3"/>
    <circle cx="300" cy="148" r="3"/><circle cx="336" cy="142" r="3"/><circle cx="372" cy="150" r="3"/>
  </g>
  <path d="M60,150 Q132,140 204,150 Q252,166 300,148 Q336,142 372,150" fill="none" stroke="var(--primary)" stroke-width="3"/>
  <text x="252" y="192" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-red)">invented here</text>
  <line x1="252" y1="176" x2="252" y2="162" stroke="var(--accent-red)" stroke-width="1.6"/>
  <g fill="var(--text-soft)">
    <circle cx="490" cy="150" r="3"/><circle cx="526" cy="142" r="3"/><circle cx="562" cy="152" r="3"/>
    <circle cx="598" cy="144" r="3"/><circle cx="634" cy="150" r="3"/>
    <circle cx="730" cy="148" r="3"/><circle cx="766" cy="142" r="3"/><circle cx="802" cy="150" r="3"/>
  </g>
  <path d="M490,150 Q562,140 634,150" fill="none" stroke="var(--accent-gold)" stroke-width="3"/>
  <path d="M730,148 Q766,142 802,150" fill="none" stroke="var(--accent-gold)" stroke-width="3"/>
  <text x="682" y="192" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">gap preserved</text>
  <rect x="120" y="236" width="620" height="120" rx="10" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1.3"/>
  <text x="430" y="268" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">the choice is about what the mesh will be used for</text>
  <text x="430" y="296" text-anchor="middle" font-size="11.5" fill="var(--text)">visual deliverable, client presentation, web viewer → Poisson</text>
  <text x="430" y="320" text-anchor="middle" font-size="11.5" fill="var(--text)">anything a measurement might be taken from → ball pivoting</text>
  <text x="430" y="344" text-anchor="middle" font-size="11" fill="var(--muted)">and either way, record which was used alongside the file</text>
  <text x="430" y="392" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A viewer's measure tool cannot tell invented geometry from measured geometry. The metadata can.</text>
</svg>

*Figure 1 — The reconstruction choice is a policy about honesty, not a quality setting.*

## Step 1: Estimate normals before reconstructing anything

Poisson reconstruction needs oriented normals, and the orientation is the part that goes wrong. A normal estimated from a local neighbourhood is ambiguous in sign; if the signs are inconsistent the surface folds back on itself and the result is a mesh full of spikes.

```python
import numpy as np
import open3d as o3d


def prepare_cloud(points: np.ndarray, colors: np.ndarray,
                  *, radius: float = 0.5, max_nn: int = 30,
                  viewpoint_height: float = 120.0) -> o3d.geometry.PointCloud:
    """Load a cloud and orient its normals consistently upward.

    Orienting toward a synthetic camera high above the site is the right
    heuristic for aerial photogrammetry: every surface the drone saw faces
    broadly upward, so a single viewpoint resolves the sign ambiguity without
    the expensive minimum-spanning-tree propagation.
    """
    pcd = o3d.geometry.PointCloud()
    pcd.points = o3d.utility.Vector3dVector(points)
    pcd.colors = o3d.utility.Vector3dVector(colors / 255.0)
    pcd.estimate_normals(
        search_param=o3d.geometry.KDTreeSearchParamHybrid(radius=radius,
                                                          max_nn=max_nn))
    centre = points.mean(axis=0)
    pcd.orient_normals_towards_camera_location(
        np.array([centre[0], centre[1], centre[2] + viewpoint_height]))
    return pcd
```

The viewpoint trick matters for building facades, which face sideways and are the one place the heuristic is weak. Where facades are part of the deliverable, orient with the minimum-spanning-tree method instead and accept the runtime.

## Step 2: Reconstruct, then trim by density

Poisson's most useful output is not the mesh but the per-vertex density it reports alongside it. Low-density vertices are exactly the ones the algorithm invented, and trimming them turns Poisson from a hole-filler into something closer to honest.

```python
import numpy as np
import open3d as o3d


def poisson_mesh(pcd, *, depth: int = 11, density_percentile: float = 4.0):
    """Poisson reconstruction with low-confidence vertices trimmed away.

    depth controls the octree resolution: each increment doubles the linear
    resolution and roughly quadruples memory. 11 suits a site at a few
    centimetres; 13 will exhaust most machines on anything site-scale.
    """
    mesh, densities = o3d.geometry.TriangleMesh.create_from_point_cloud_poisson(
        pcd, depth=depth, width=0, scale=1.1, linear_fit=False)

    d = np.asarray(densities)
    cutoff = np.quantile(d, density_percentile / 100.0)
    mesh.remove_vertices_by_mask(d < cutoff)
    mesh.remove_degenerate_triangles()
    mesh.remove_duplicated_vertices()
    mesh.remove_non_manifold_edges()
    return mesh
```

Trimming at the fourth percentile removes the confident invention over large gaps while leaving the small interpolations that make the mesh pleasant. Raising it toward ten percent produces a mesh close to ball-pivoting honesty with Poisson's smoothness.

## Step 3: Decimate against an error budget, not a face count

"Reduce to two million faces" is the instruction most pipelines carry, and it is the wrong shape of instruction: it produces different geometric error on every site. The right one is "reduce until the mesh deviates from the original by more than 3 cm", which is a statement in survey units that a reader can evaluate.

```python
import numpy as np
import pymeshlab


def decimate_to_error(in_path: str, out_path: str, *,
                      max_error_m: float = 0.03,
                      floor_faces: int = 50_000) -> dict:
    """Binary-search the face count that just meets a geometric error budget."""
    ms = pymeshlab.MeshSet()
    ms.load_new_mesh(in_path)
    original_faces = ms.current_mesh().face_number()

    lo, hi = floor_faces, original_faces
    best = None
    while lo < hi:
        target = (lo + hi) // 2
        ms.load_new_mesh(in_path)
        ms.meshing_decimation_quadric_edge_collapse(
            targetfacenum=target, preserveboundary=True, preservenormal=True,
            preservetopology=True, planarquadric=True)
        ms.apply_filter("compute_scalar_by_distance_from_another_mesh_per_vertex",
                        measuremesh=ms.current_mesh_id(), refmesh=0)
        err = float(np.percentile(np.abs(ms.current_mesh().vertex_scalar_array()), 95))
        if err <= max_error_m:
            best = (target, err)
            hi = target
        else:
            lo = target + 1

    if best is None:
        raise ValueError(f"cannot meet {max_error_m} m even at {floor_faces} faces")
    ms.save_current_mesh(out_path)
    return {"faces": best[0], "p95_error_m": best[1],
            "reduction": 1 - best[0] / original_faces}
```

`preserveboundary` and `planarquadric` together are what keep breaklines — the top of a kerb, the edge of a bench — from being smoothed away. Decimation without them produces a mesh that is dimensionally correct on average and visibly wrong exactly where a viewer looks. [Decimating meshes without losing breaklines](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/decimating-meshes-without-losing-breaklines/) covers the failure in detail.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="dec-t dec-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dec-t">Geometric error against face count for two decimation settings</title>
  <desc id="dec-d">Two curves of ninety-fifth percentile geometric error against remaining face count, from twenty million faces down to fifty thousand. With boundary and planar quadric preservation enabled, the error stays below three centimetres down to about eight hundred thousand faces before rising sharply. With those options disabled, the error passes three centimetres at around four million faces, five times earlier. A horizontal line marks the three centimetre budget and vertical markers show where each curve crosses it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <line x1="100" y1="60" x2="100" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="200" x2="800" y2="200" stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4"/>
  <text x="792" y="192" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">3 cm budget</text>
  <g font-size="11" fill="var(--muted)">
    <text x="100" y="322" text-anchor="middle">20 M</text>
    <text x="240" y="322" text-anchor="middle">8 M</text>
    <text x="380" y="322" text-anchor="middle">4 M</text>
    <text x="520" y="322" text-anchor="middle">1.6 M</text>
    <text x="660" y="322" text-anchor="middle">800 k</text>
    <text x="790" y="322" text-anchor="middle">50 k</text>
  </g>
  <text x="450" y="346" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">remaining faces</text>
  <text x="46" y="180" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 46 180)">geometric error</text>
  <polyline points="100,292 190,288 280,282 380,272 470,256 560,232 660,200 720,142 790,74" fill="none" stroke="var(--accent-green)" stroke-width="2.8"/>
  <text x="560" y="262" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-green)">preserve on</text>
  <polyline points="100,290 190,280 280,254 380,200 470,150 560,114 660,90 720,78 790,68" fill="none" stroke="var(--accent-red)" stroke-width="2.8" stroke-dasharray="7 4"/>
  <text x="250" y="238" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-red)">preserve off</text>
  <circle cx="660" cy="200" r="6" fill="var(--accent-green)"/>
  <circle cx="380" cy="200" r="6" fill="var(--accent-red)"/>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Five times fewer faces for the same fidelity — from two flags, at no runtime cost.</text>
</svg>

*Figure 2 — The budget is the instruction; the face count is the answer. Reversing the two is why meshes ship at arbitrary sizes.*

## Step 4: Export a format the client can actually open

The format decision is usually made badly because OBJ is familiar. OBJ is a text format: a five-million-triangle mesh becomes a 600 MB file that takes a browser thirty seconds to parse. glTF binary (`.glb`) stores the same mesh in about 90 MB and loads in a second, with the texture embedded rather than shipped as a sidecar that gets lost.

```python
from pathlib import Path

import numpy as np
import trimesh


def export_glb(mesh_path: str, texture_path: str, out_path: str,
               *, origin_shift: tuple[float, float, float] | None = None) -> dict:
    """Export a textured mesh as a single self-contained .glb.

    The origin shift is not cosmetic: glTF stores positions as 32-bit floats,
    and a UTM easting of 500 000 leaves about 3 cm of resolution. Shifting to
    a local origin and recording the offset preserves millimetres.
    """
    mesh = trimesh.load(mesh_path, process=False)
    if origin_shift is None:
        origin_shift = tuple(np.asarray(mesh.bounds).mean(axis=0))
    mesh.apply_translation(-np.asarray(origin_shift))

    image = trimesh.load_image = None  # placeholder: material assembled below
    material = trimesh.visual.material.SimpleMaterial(
        image=trimesh.visual.texture.Image.open(texture_path))
    mesh.visual = trimesh.visual.TextureVisuals(uv=mesh.visual.uv,
                                                material=material)
    mesh.export(out_path)
    return {"origin_shift": list(map(float, origin_shift)),
            "faces": int(len(mesh.faces)),
            "bytes": Path(out_path).stat().st_size}
```

The float32 problem in the comment is the one that produces "my model looks fine but jitters when I zoom in". glTF has no double-precision position type, so a mesh exported in projected coordinates is quantised to a few centimetres before it ever reaches the viewer. Shifting to a local origin and recording the offset in the metadata is the standard fix, and [exporting OBJ and glTF for web viewers](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/exporting-obj-and-gltf-for-web-viewers/) covers the rest of the format's constraints.

## Step 5: Unwrap and bake the texture

Between decimation and export sits the stage that decides how the model actually looks. Texturing has two halves: assigning every triangle a region of a two-dimensional image (unwrapping), and filling that image with colour sampled from the source photographs (baking).

Unwrapping is a packing problem. The mesh is cut into patches, each patch is flattened, and the flattened patches are arranged in an atlas. Three parameters govern the outcome. **Patch count** trades distortion against seams: fewer, larger patches mean fewer visible joins but more stretching. **Atlas resolution** sets the texel density, and 8192 pixels square is the practical ceiling — many mobile viewers refuse larger textures outright. **Gutter width** is the padding between packed patches, and it is the parameter that prevents the most common visible artefact.

```python
import numpy as np
import xatlas


def unwrap(vertices: np.ndarray, faces: np.ndarray,
           *, resolution: int = 8192, gutter_px: int = 4) -> dict:
    """Cut, flatten and pack the mesh into a UV atlas.

    The gutter matters more than it sounds. Mip-mapping averages neighbouring
    texels, so patches packed edge to edge bleed into each other at every
    zoom level below full resolution — which is most of the time a viewer
    spends. Four pixels of padding costs about one percent of the atlas and
    removes the artefact entirely.
    """
    atlas = xatlas.Atlas()
    atlas.add_mesh(vertices, faces)
    opts = xatlas.PackOptions()
    opts.resolution = resolution
    opts.padding = gutter_px
    opts.bruteForce = False
    atlas.generate(pack_options=opts)

    vmap, indices, uvs = atlas[0]
    return {"vertices": vertices[vmap], "faces": indices, "uv": uvs,
            "atlas_px": resolution, "charts": atlas.chart_count,
            "utilisation": float(atlas.utilization[0])}
```

Atlas utilisation below about sixty percent is a signal worth acting on: it means the packer could not fit the patches efficiently, usually because the mesh was cut into many small charts by a noisy surface. Smoothing lightly before unwrapping, or reducing the chart count, recovers both texture quality and file size.

Baking then samples each texel from the source imagery. The decision that matters here is which photograph to sample from where several saw the same triangle, and the naive answer — the first one — produces a patchwork of exposures. Choosing by viewing angle and blending across the boundary produces a texture that looks continuous.

```python
import numpy as np


def choose_source_image(triangle_normal: np.ndarray,
                        camera_dirs: np.ndarray,
                        camera_distances: np.ndarray,
                        max_angle_deg: float = 60.0) -> int | None:
    """Pick the best photograph to texture one triangle from.

    Score by how squarely the camera faced the surface, penalised by
    distance. Rejecting oblique views outright avoids the smeared texture
    that comes from sampling a surface seen almost edge-on.
    """
    cos = camera_dirs @ (triangle_normal / np.linalg.norm(triangle_normal))
    ok = cos > np.cos(np.radians(max_angle_deg))
    if not ok.any():
        return None                     # no acceptable view: leave a hole to fill
    score = np.where(ok, cos / np.maximum(camera_distances, 1e-6), -np.inf)
    return int(np.argmax(score))
```

Returning `None` rather than falling back to a bad view is deliberate. A triangle with no square-on observation is better left to a hole-filling pass, which will interpolate from its neighbours, than textured from a photograph that saw it at eighty degrees and recorded four pixels of smear.

Two operational notes close the stage. Bake at the atlas resolution you will ship, not higher — downsampling a 16k atlas to 8k afterwards blurs the seam gutters back into each other. And record the atlas resolution, chart count and utilisation in the run metadata, because a mesh that looks worse than last month's is almost always one whose packing degraded rather than one whose geometry did.

## Parameter deep-dive

| Parameter | Type | Default | Valid range | Effect |
| --- | --- | --- | --- | --- |
| `normal_radius` | float, m | 0.5 | 0.1–2.0 | Neighbourhood for normal estimation; too small is noisy, too large rounds edges |
| Poisson `depth` | int | 11 | 8–13 | Octree resolution; each step quadruples memory |
| `density_percentile` | float | 4.0 | 0–15 | Trims invented geometry; higher approaches ball-pivoting honesty |
| `max_error_m` | float | 0.03 | 0.005–0.20 | Decimation budget in survey units |
| `preserveboundary` | bool | True | — | Keeps breaklines; costs nothing |
| `planarquadric` | bool | True | — | Protects flat regions from over-collapse |
| Texture resolution | px | 8192 | 2048–16384 | Atlas size; above 8192 many mobile viewers fail |
| `origin_shift` | tuple | mesh centre | — | Required for glTF; without it positions quantise to centimetres |
| Tile size | m | 200 | 50–500 | Meshing memory scales with the square; tile before reconstructing |

## Verification and output inspection

Mesh quality is checkable without opening a viewer, and every check below has caught a real defect.

```python
import numpy as np
import trimesh


def inspect_mesh(path: str, *, expect_watertight: bool) -> dict:
    """Structural checks a delivered mesh must pass."""
    m = trimesh.load(path, process=False)
    report = {
        "faces": int(len(m.faces)),
        "vertices": int(len(m.vertices)),
        "watertight": bool(m.is_watertight),
        "winding_consistent": bool(m.is_winding_consistent),
        "has_uv": m.visual.uv is not None if hasattr(m.visual, "uv") else False,
        "degenerate_faces": int(np.count_nonzero(m.area_faces < 1e-12)),
        "bounds": m.bounds.tolist(),
    }
    problems = []
    if expect_watertight and not report["watertight"]:
        problems.append("expected a watertight mesh and got an open one")
    if not report["winding_consistent"]:
        problems.append("inconsistent winding — the viewer will show black patches")
    if not report["has_uv"]:
        problems.append("no UV coordinates — the texture cannot be applied")
    if report["degenerate_faces"]:
        problems.append(f"{report['degenerate_faces']} zero-area faces")
    report["problems"] = problems
    return report
```

Inconsistent winding is the defect worth checking hardest, because its symptom — patches that render black from one angle and correctly from another — is easily mistaken for a texture problem and sends people down the wrong path for an afternoon.

<svg viewBox="24 84 832 200" role="img" aria-labelledby="meshseq-t meshseq-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="meshseq-t">The mesh and texture chain from point cloud to deliverable</title>
  <desc id="meshseq-d">A five-stage chain. Stage one filters and thins the point cloud so the reconstruction is not driven by noise. Stage two reconstructs a surface, where the choice of method sets how the mesh behaves at boundaries and in gaps. Stage three decimates under breakline constraints to a triangle budget the destination can carry. Stage four unwraps UVs into charts and packs an atlas. Stage five bakes texture from the source imagery with adequate chart padding. A note states that a defect at any stage is usually cheapest to fix at that stage rather than downstream.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="meshseq-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="139" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="110" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. filter</text>
  <text x="110" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">thin the cloud so noise</text>
  <text x="110" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">does not drive the mesh</text>
  <line x1="182" y1="152" x2="200" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#meshseq-a)"/>
  <rect x="205" y="100" width="139" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="275" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. reconstruct</text>
  <text x="275" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">method sets behaviour</text>
  <text x="275" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">at boundaries and gaps</text>
  <line x1="347" y1="152" x2="365" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#meshseq-a)"/>
  <rect x="370" y="100" width="139" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="440" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. decimate</text>
  <text x="440" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">to a triangle budget,</text>
  <text x="440" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">breaklines constrained</text>
  <line x1="513" y1="152" x2="531" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#meshseq-a)"/>
  <rect x="536" y="100" width="139" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="605" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. unwrap</text>
  <text x="605" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">UV charts packed</text>
  <text x="605" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">into an atlas</text>
  <line x1="678" y1="152" x2="696" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#meshseq-a)"/>
  <rect x="701" y="100" width="139" height="104" rx="9" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.5"/>
  <text x="770" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">5. bake</text>
  <text x="770" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">texture from imagery,</text>
  <text x="770" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">with chart padding</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A defect is almost always cheapest to fix at the stage that produced it.</text>
</svg>

*Figure 3 — Five stages, each of which can produce a defect the next one cannot fix.*

## Troubleshooting

**The mesh has spikes all over it.**
Normal orientation is inconsistent. Re-orient toward a viewpoint above the site, and check that the cloud was denoised first — a single outlier drags a spike through the surface.

**Poisson produced a bubble around the whole site.**
The octree extended beyond the data and closed the surface at its edge. Trim by density, and crop the result to the cloud's own extent.

**The mesh looks right and the texture is grey.**
Either the UV coordinates were lost during decimation, or the material references a texture file that was not exported alongside it. Export `.glb`, which embeds it.

**The model jitters or shimmers when zoomed in.**
Positions are in projected coordinates and have been quantised to float32. Shift to a local origin before export.

**Meshing runs out of memory.**
Poisson at depth 12 on a site-scale cloud needs tens of gigabytes. Tile the cloud with a buffer, mesh per tile, and merge — the same discipline as tiled classification.

**Black patches that move as the camera moves.**
Inconsistent face winding. Run a winding repair before export rather than adjusting the viewer.

## Related

- [Decimating Meshes Without Losing Breaklines](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/decimating-meshes-without-losing-breaklines/)
- [Fixing Texture Seams and Baking Artifacts](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/fixing-texture-seams-and-baking-artifacts/)
- [Exporting OBJ and glTF for Web Viewers](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/mesh-and-texture-generation-automation/exporting-obj-and-gltf-for-web-viewers/)
- [Classifying Point Clouds with PDAL and Python](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/classifying-point-clouds-with-pdal-and-python/)
- [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)

← [Point Cloud Processing & 3D Deliverables](https://www.dronephotogrammetry.org/point-cloud-processing-and-3d-deliverables/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {"@type": "Question", "name": "Why does a Poisson mesh fill holes that should stay open?", "acceptedAnswer": {"@type": "Answer", "text": "Poisson reconstruction fits an implicit function and extracts a closed isosurface, so it always produces watertight geometry. Trim vertices by the per-vertex density the algorithm reports, or use ball pivoting where the holes are the truth."}},
    {"@type": "Question", "name": "Should decimation target a face count or an error budget?", "acceptedAnswer": {"@type": "Answer", "text": "An error budget in survey units. A fixed face count produces different geometric error on every site, while a three-centimetre budget is a statement a reviewer can evaluate."}},
    {"@type": "Question", "name": "Why does an exported model jitter when zoomed in?", "acceptedAnswer": {"@type": "Answer", "text": "glTF stores positions as 32-bit floats, so coordinates in a projected CRS quantise to a few centimetres. Shift the mesh to a local origin before export and record the offset in the metadata."}},
    {"@type": "Question", "name": "What causes black patches that change with the camera angle?", "acceptedAnswer": {"@type": "Answer", "text": "Inconsistent face winding, which makes some triangles face away from the viewer. Repair the winding before export rather than adjusting the viewer's back-face culling."}}
  ]
}
</script>
