---
title: "Troubleshooting Alignment and Matching Failures"
description: "Diagnose drone SfM alignment failures by stage: too few features, broken match graphs, RANSAC inlier collapse, bundle-adjustment divergence, disconnected submodels, dense-matching OOM, and GPS-free drift, with Python checks."
slug: troubleshooting-alignment-and-matching-failures
type: guide
breadcrumb: "Troubleshooting Alignment & Matching"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Troubleshooting Alignment and Matching Failures

Alignment is where a drone photogrammetry pipeline fails most often and most confusingly, because a single visible symptom — a warped orthomosaic, a reconstruction that split into two floating halves, a job the OS killed at 3 a.m. — can originate in any of three upstream stages: feature extraction, pairwise matching, or bundle adjustment. Guessing at the fix wastes hours of recompute. This page is a diagnostic methodology: a numbered sequence that isolates *which stage* actually broke before you change a single parameter, backed by Python checks you can drop into a pipeline to make each failure detectable rather than inferred. It aggregates the alignment-stage failure modes named in the [automated image alignment and feature matching workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/) section and routes each to the deep-dive that repairs it.

**Audience and prerequisites.** This guide targets Python 3.10+ with `opencv-contrib-python`, `numpy`, `scipy`, and `psutil` installed, and assumes you already have a survey block that fails to align cleanly. You should understand the alignment stage contracts — a `float32` descriptor array per frame, a geometrically verified match graph, a single connected component feeding a least-squares solver — because every check below asserts one of those contracts and tells you which one broke. The methodology is deliberately ordered: extraction failures masquerade as matching failures, and matching failures masquerade as solver failures, so you diagnose upstream first.

## Prerequisites

Install the diagnostic stack into the same environment as your reconstruction pipeline so the checks see the exact library builds your production run uses. A mismatched OpenCV between diagnosis and production will read keypoint counts that differ from the ones that actually broke.

| Library | Version | Install command | Role in diagnosis |
| --- | --- | --- | --- |
| Python | 3.10 | (system / pyenv) | `match` statements, structural typing for the check helpers |
| opencv-contrib-python | ≥ 4.8 | `pip install "opencv-contrib-python>=4.8"` | Re-run detection/matching to reproduce extraction and match failures |
| numpy | ≥ 1.24 | `pip install "numpy>=1.24"` | Inlier masks, connected-component union-find, residual arrays |
| scipy | ≥ 1.10 | `pip install "scipy>=1.10"` | Inspect solver status, sparse match-graph connectivity |
| psutil | ≥ 5.9 | `pip install "psutil>=5.9"` | Measure peak RSS to confirm an OOM diagnosis |

Keep a small, known-failing block on hand as a regression fixture. The fastest way to trust a diagnostic is to confirm it fires on a dataset you already know is broken before you point it at a fresh one.

## Conceptual architecture

Every alignment failure belongs to exactly one stage, and the whole point of triage is to place it there before touching parameters. The decision tree below is the methodology in one picture: start from the visible symptom, walk down to the stage that owns it — extraction, matching, or bundle adjustment — run the check that confirms it, and only then apply the fix. The stages map one-to-one to the four alignment deep-dives, so a confirmed diagnosis is also a routing decision. Memory-driven failures cut across stages and are handled by the out-of-core discipline in [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/).

<svg viewBox="0 0 880 520" role="img" aria-labelledby="tamf-title tamf-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:840px;margin:0 auto;font-family:inherit">
  <title id="tamf-title">Diagnostic decision tree routing an alignment symptom to a stage, check, and fix</title>
  <desc id="tamf-desc">A top-down decision tree. The root is a failed or low-quality alignment. It branches to three stage owners. The extraction stage owns too few features on low-texture terrain, checked by keypoints per frame below a floor. The matching stage owns a sparse or broken match graph and RANSAC inlier collapse, checked by inlier ratio and edge count. The bundle adjustment stage owns solver divergence and disconnected submodels, checked by solver status and connected components. Each stage points to its fix: tune the detector, tune the matcher and RANSAC threshold, or condition the solver and reconnect components.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="520" fill="var(--surface)"/>
  <defs>
    <marker id="tamf-ah" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <!-- Root -->
  <rect x="330" y="24" width="220" height="56" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="440" y="48" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor">Alignment failed /</text>
  <text x="440" y="67" text-anchor="middle" font-size="14" font-weight="700" fill="var(--primary-700)">low quality</text>
  <!-- Root to three stages -->
  <g stroke="currentColor" stroke-width="1.5" fill="none">
    <path d="M440 80 L440 108 L150 108 L150 140" marker-end="url(#tamf-ah)"/>
    <path d="M440 80 L440 140" marker-end="url(#tamf-ah)"/>
    <path d="M440 80 L440 108 L730 108 L730 140" marker-end="url(#tamf-ah)"/>
  </g>
  <!-- Stage boxes -->
  <rect x="40" y="142" width="220" height="60" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="150" y="167" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">Extraction</text>
  <text x="150" y="186" text-anchor="middle" font-size="11" fill="currentColor">too few features</text>
  <rect x="330" y="142" width="220" height="60" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="440" y="167" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">Matching</text>
  <text x="440" y="186" text-anchor="middle" font-size="11" fill="currentColor">sparse graph · inlier collapse</text>
  <rect x="620" y="142" width="220" height="60" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="730" y="167" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">Bundle adjustment</text>
  <text x="730" y="186" text-anchor="middle" font-size="11" fill="currentColor">divergence · submodels</text>
  <!-- Stage to check arrows -->
  <g stroke="currentColor" stroke-width="1.5" fill="none">
    <line x1="150" y1="202" x2="150" y2="230" marker-end="url(#tamf-ah)"/>
    <line x1="440" y1="202" x2="440" y2="230" marker-end="url(#tamf-ah)"/>
    <line x1="730" y1="202" x2="730" y2="230" marker-end="url(#tamf-ah)"/>
  </g>
  <!-- Check boxes -->
  <rect x="40" y="232" width="220" height="66" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="150" y="257" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">Check</text>
  <text x="150" y="276" text-anchor="middle" font-size="11" fill="var(--muted)">keypoints/frame &lt; floor</text>
  <text x="150" y="292" text-anchor="middle" font-size="11" fill="var(--muted)">response histogram</text>
  <rect x="330" y="232" width="220" height="66" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="440" y="257" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">Check</text>
  <text x="440" y="276" text-anchor="middle" font-size="11" fill="var(--muted)">inlier ratio &lt; 0.35</text>
  <text x="440" y="292" text-anchor="middle" font-size="11" fill="var(--muted)">edges/frame low</text>
  <rect x="620" y="232" width="220" height="66" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <text x="730" y="257" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">Check</text>
  <text x="730" y="276" text-anchor="middle" font-size="11" fill="var(--muted)">solver status &lt; 0 / NaN</text>
  <text x="730" y="292" text-anchor="middle" font-size="11" fill="var(--muted)">components &gt; 1</text>
  <!-- Check to fix arrows -->
  <g stroke="currentColor" stroke-width="1.5" fill="none">
    <line x1="150" y1="298" x2="150" y2="326" marker-end="url(#tamf-ah)"/>
    <line x1="440" y1="298" x2="440" y2="326" marker-end="url(#tamf-ah)"/>
    <line x1="730" y1="298" x2="730" y2="326" marker-end="url(#tamf-ah)"/>
  </g>
  <!-- Fix boxes -->
  <rect x="40" y="328" width="220" height="66" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="150" y="353" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">Fix</text>
  <text x="150" y="372" text-anchor="middle" font-size="11" fill="var(--primary-700)">lower contrast/FAST</text>
  <text x="150" y="388" text-anchor="middle" font-size="11" fill="var(--primary-700)">upscale · CLAHE</text>
  <rect x="330" y="328" width="220" height="66" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="440" y="353" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">Fix</text>
  <text x="440" y="372" text-anchor="middle" font-size="11" fill="var(--primary-700)">tune ratio + RANSAC</text>
  <text x="440" y="388" text-anchor="middle" font-size="11" fill="var(--primary-700)">add cross-strip overlap</text>
  <rect x="620" y="328" width="220" height="66" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="730" y="353" text-anchor="middle" font-size="12" font-weight="650" fill="currentColor">Fix</text>
  <text x="730" y="372" text-anchor="middle" font-size="11" fill="var(--primary-700)">robust loss · reconnect</text>
  <text x="730" y="388" text-anchor="middle" font-size="11" fill="var(--primary-700)">reduce · re-optimize</text>
  <!-- Memory band -->
  <rect x="230" y="430" width="420" height="60" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="440" y="455" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor">Cross-cutting: dense-matching OOM</text>
  <text x="440" y="474" text-anchor="middle" font-size="11" fill="var(--muted)">measure peak RSS · stream · tile · cap workers</text>
</svg>

The sections below walk the tree in order. Steps 1–3 diagnose each stage; Steps 4–5 handle the two cross-cutting failures — disconnected submodels and memory blowups — that do not belong to a single stage.

## Step 1: Confirm or rule out an extraction failure

The first question is always whether enough usable features even exist. Low-texture terrain — open water, fresh snow, uniform crop canopy, bare desert — starves the detector, and every downstream symptom (few matches, a broken graph, a diverging solver) is a *consequence*, not the cause. Measure keypoints per frame before you touch the matcher. If a frame yields far fewer keypoints than its neighbours, the problem is extraction, and retuning RANSAC will never fix it.

```python
import cv2
import numpy as np


def extraction_health(paths: list[str], floor: int = 2000) -> dict:
    """Report keypoints per frame and flag frames below a usable floor.

    A frame far below the block median is the true origin of most
    downstream matching failures on low-texture terrain.
    """
    sift = cv2.SIFT_create(nfeatures=0, contrastThreshold=0.04)
    counts = {}
    for p in paths:
        gray = cv2.imread(p, cv2.IMREAD_GRAYSCALE)
        kp = sift.detect(gray, None)
        counts[p] = len(kp)
    values = np.array(list(counts.values()))
    median = int(np.median(values))
    starved = [p for p, c in counts.items() if c < floor or c < 0.25 * median]
    return {"median": median, "starved": starved, "counts": counts}


report = extraction_health(["DJI_0100.JPG", "DJI_0101.JPG", "DJI_0102.JPG"])
print(f"median keypoints={report['median']}  starved frames={len(report['starved'])}")
```

If frames are starved, lower `contrastThreshold` (SIFT) or `fastThreshold` (ORB) to recover weak texture, apply CLAHE contrast enhancement before detection, or upscale the frame so fine texture crosses the detector's scale threshold. The full detector-tuning playbook lives in [feature detection algorithms for drone imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/), and the SIFT-versus-ORB trade-off specifically in [fixing SIFT vs ORB performance in UAV photos](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/fixing-sift-vs-orb-performance-in-uav-photos/).

## Step 2: Measure the match graph and catch inlier collapse

Once extraction is healthy, inspect the match graph itself. Two distinct failures live here. A *sparse* graph has too few edges per frame — often from thin overlap or an overly strict Lowe ratio — so the block barely connects. *Inlier collapse* is different: candidate matches are plentiful, but RANSAC's geometric verification rejects nearly all of them, leaving each surviving edge too weak to trust. The check below measures both at once: edges per frame for sparsity and the mean inlier ratio for collapse.

```python
import numpy as np


def match_graph_health(edges: list[tuple[int, int, float]], n_frames: int,
                       min_edges_per_frame: float = 3.0,
                       min_inlier_ratio: float = 0.35) -> dict:
    """Diagnose sparsity and inlier collapse from verified edges.

    `edges` is (frame_i, frame_j, inlier_ratio) per accepted pair.
    """
    degree = np.zeros(n_frames)
    ratios = []
    for i, j, r in edges:
        degree[i] += 1
        degree[j] += 1
        ratios.append(r)
    edges_per_frame = degree.mean() if n_frames else 0.0
    mean_ratio = float(np.mean(ratios)) if ratios else 0.0
    return {
        "sparse": edges_per_frame < min_edges_per_frame,
        "inlier_collapse": mean_ratio < min_inlier_ratio,
        "edges_per_frame": round(float(edges_per_frame), 2),
        "mean_inlier_ratio": round(mean_ratio, 3),
        "isolated_frames": int((degree == 0).sum()),
    }
```

A `sparse` verdict points at overlap or ratio-threshold tuning; an `inlier_collapse` verdict points at the RANSAC threshold, repetitive texture, or planar-scene degeneracy. That collapse is the single most common alignment failure and has its own deep-dive in [fixing "not enough inliers" RANSAC failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/fixing-not-enough-inliers-ransac-failures/); choosing the matching backend that best suits your scene is covered in [OpenCV vs OpenSfM for feature matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/opencv-vs-opensfm-for-feature-matching/).

## Step 3: Detect bundle-adjustment divergence early

If extraction and the match graph are healthy but the reconstruction is still wrong, the failure has moved into the solver. Divergence shows up as a non-negative exit that hides a climbing residual, a `status < 0` from `least_squares`, or non-finite values from a triangulated point behind a camera. Do not wait for the solver to "finish" — instrument the residual so divergence is caught on the iteration it begins.

```python
import numpy as np
from scipy.optimize import least_squares


def diagnose_solve(result, residual_fn, params) -> dict:
    """Classify a bundle-adjustment result as converged or diverging."""
    res = residual_fn(params)
    finite = np.isfinite(res).all()
    median_px = float(np.median(np.abs(res))) if finite else float("inf")
    return {
        "status": result.status,          # scipy: <0 is a failure
        "non_finite": not finite,          # depth<=0 or collinear tracks
        "median_reproj_px": median_px,
        "diverging": (result.status < 0) or (not finite) or (median_px > 4.0),
    }
```

A `non_finite` flag means a track triangulated behind a camera — guard the projection and drop that track. A high median reprojection error with finite residuals usually means a wrong intrinsic matrix from bad EXIF, not a solver setting. The conditioning, robust-loss, and Jacobian-sparsity fixes are all in [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/).

<svg viewBox="0 0 840 400" role="img" aria-labelledby="dv-t dv-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dv-t">Three shapes a bundle-adjustment cost curve takes, and what each means</title>
  <desc id="dv-d">Three small cost-versus-iteration plots side by side. The first, healthy convergence, falls steeply then flattens to a low plateau. The second, divergence, falls briefly and then rises without bound, which indicates a gross outlier or a bad initial pose. The third, stall, drops a little and then runs flat at a high cost, which indicates a degenerate or under-constrained configuration rather than a numerical problem. Under each plot is the first thing to check: outlier rejection for divergence, and the tie-point geometry for a stall.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="400" fill="var(--surface)"/>
  <text x="150" y="40" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">Converging</text>
  <path d="M50,60 H250 V240 H50 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <polyline points="62,80 90,140 120,190 160,218 200,228 238,230" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="150" y="268" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">steep fall, low plateau</text>
  <text x="150" y="290" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">nothing to do</text>
  <text x="420" y="40" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">Diverging</text>
  <path d="M320,60 H520 V240 H320 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <polyline points="332,150 356,182 380,196 410,168 450,116 490,80 508,68" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="420" y="268" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">falls, then climbs away</text>
  <text x="420" y="290" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">check outlier rejection and initial poses</text>
  <text x="690" y="40" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">Stalled</text>
  <path d="M590,60 H790 V240 H590 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  <polyline points="602,92 626,110 656,118 700,120 740,121 778,121" fill="none" stroke="var(--accent-gold)" stroke-width="2.6"/>
  <text x="690" y="268" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">flat at a high cost</text>
  <text x="690" y="290" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">check tie-point geometry, not the solver</text>
  <text x="420" y="336" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">All three are reported as "did not converge". Only the shape distinguishes them.</text>
  <text x="420" y="362" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Log the cost per iteration, always — it is the cheapest diagnostic in the pipeline and it is usually discarded.</text>
</svg>

*Figure 2 — Three different faults, one error message. Keeping the per-iteration cost turns a coin-flip between "bad data" and "bad configuration" into a one-glance answer.*

## Step 4: Reconnect disconnected components and submodels

A block can pass every per-stage check and still reconstruct into two or more pieces floating in independent coordinate frames — OpenSfM calls these separate submodels. The cause is a gap in the view graph: a strip of frames with no verified edge bridging it to the rest. A union-find over accepted edges finds the split deterministically, before the solver wastes time optimising disconnected geometry.

```python
def connected_components(edges: list[tuple[int, int]], n_frames: int) -> list[list[int]]:
    """Union-find over verified edges; returns each connected component."""
    parent = list(range(n_frames))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b, *_ in edges:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    groups: dict[int, list[int]] = {}
    for i in range(n_frames):
        groups.setdefault(find(i), []).append(i)
    return list(groups.values())


components = connected_components([(0, 1), (1, 2), (5, 6)], n_frames=7)
if len(components) > 1:
    print(f"WARNING: {len(components)} disconnected submodels: {components}")
```

The fix is to add the missing edges, not to merge the submodels after the fact. Match the boundary frames of each component against each other with a looser ratio threshold, or fly (or re-process) cross-strip tie imagery so the components share overlap. Once a single component exists, re-optimise. Parallelising that re-match across the boundary frames is covered in [parallel processing strategies for alignment](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/).

## Step 5: Confirm and contain memory blowups

The last cross-cutting failure is the OOM kill: dense matching or descriptor storage exceeds RAM and the OS terminates the process, often with no Python traceback at all. Do not guess — measure peak resident memory and correlate it with the stage that was running. A confirmed OOM is a streaming problem, not a parameter problem.

```python
import psutil
import os


def peak_rss_mb() -> float:
    """Current process resident set size in MB — sample around a stage."""
    return psutil.Process(os.getpid()).memory_info().rss / (1024 ** 2)


before = peak_rss_mb()
# ... run the dense-matching or descriptor-store stage here ...
after = peak_rss_mb()
print(f"stage RSS delta: {after - before:.0f} MB (peak {after:.0f} MB)")
```

If the delta approaches physical RAM, stream descriptors out-of-core, tile the dense-matching workload, and cap worker counts so concurrent processes do not sum past the memory ceiling — the full treatment is in [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/). Drift without GPS is the related symptom here: a block that connects internally but slides off true position because no georeference anchors it. That is a coordinate problem — feed validated GPS priors or surveyed control before optimisation rather than trying to patch it after export.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="cc-t cc-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cc-t">A match graph that has split into components</title>
  <desc id="cc-d">A graph of images as nodes and verified match pairs as edges. On the left, a dense cluster of nodes is heavily interconnected. On the right, a second dense cluster is likewise interconnected. Between them only a single thin edge exists, drawn dashed and labelled as a weak bridge with too few inliers to survive verification. When that edge is dropped the graph becomes two components, and the reconstruction produces two internally consistent submodels that float relative to one another. A note gives the detection: compute connected components on the verified pair graph before reconstruction, not after.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <g stroke="var(--primary)" stroke-width="1.4" opacity="0.75">
    <line x1="110" y1="120" x2="200" y2="90"/><line x1="110" y1="120" x2="180" y2="180"/>
    <line x1="200" y1="90" x2="290" y2="130"/><line x1="180" y1="180" x2="290" y2="130"/>
    <line x1="180" y1="180" x2="150" y2="250"/><line x1="290" y1="130" x2="250" y2="230"/>
    <line x1="150" y1="250" x2="250" y2="230"/><line x1="110" y1="120" x2="290" y2="130"/>
    <line x1="200" y1="90" x2="250" y2="230"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="110" cy="120" r="9"/><circle cx="200" cy="90" r="9"/><circle cx="290" cy="130" r="9"/>
    <circle cx="180" cy="180" r="9"/><circle cx="150" cy="250" r="9"/><circle cx="250" cy="230" r="9"/>
  </g>
  <text x="200" y="60" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">component A — 143 images</text>
  <g stroke="var(--accent-violet)" stroke-width="1.4" opacity="0.75">
    <line x1="580" y1="110" x2="670" y2="90"/><line x1="580" y1="110" x2="650" y2="180"/>
    <line x1="670" y1="90" x2="750" y2="140"/><line x1="650" y1="180" x2="750" y2="140"/>
    <line x1="650" y1="180" x2="620" y2="250"/><line x1="750" y1="140" x2="710" y2="240"/>
    <line x1="620" y1="250" x2="710" y2="240"/><line x1="580" y1="110" x2="750" y2="140"/>
  </g>
  <g fill="var(--accent-violet)">
    <circle cx="580" cy="110" r="9"/><circle cx="670" cy="90" r="9"/><circle cx="750" cy="140" r="9"/>
    <circle cx="650" cy="180" r="9"/><circle cx="620" cy="250" r="9"/><circle cx="710" cy="240" r="9"/>
  </g>
  <text x="670" y="60" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-violet)">component B — 98 images</text>
  <line x1="299" y1="150" x2="571" y2="128" stroke="var(--accent-red)" stroke-width="2" stroke-dasharray="7 5"/>
  <text x="435" y="176" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">single bridge, 11 inliers</text>
  <text x="435" y="198" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">below the verification floor — dropped</text>
  <text x="430" y="308" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Two components reconstruct perfectly and float relative to each other.</text>
  <text x="430" y="332" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Every per-image and per-pair statistic looks healthy, because within each component it is.</text>
  <text x="430" y="360" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Detect it by running connected components on the verified pair graph before reconstruction starts.</text>
</svg>

*Figure 3 — The failure that no per-image metric catches. Connectivity is a property of the graph, so it has to be tested on the graph — one cheap traversal that turns a mystifying double reconstruction into a named, fixable condition.*

## Symptom-signature table

Map the visible symptom to the stage that owns it, the programmatic signature that confirms it, and the fix. This is the triage table to keep open during a failing run.

| Visible symptom | Stage | Detectable signature | First fix |
| --- | --- | --- | --- |
| Whole strip won't register | Extraction | keypoints/frame far below block median | Lower `contrastThreshold`/`fastThreshold`, CLAHE, upscale |
| Few edges, isolated frames | Matching | `edges_per_frame` below floor | Loosen Lowe ratio, add overlap, widen GPS neighbours |
| Matches found, almost none verify | Matching | `mean_inlier_ratio < 0.35` | Tune RANSAC threshold, switch to fundamental matrix |
| Solver won't converge | Bundle adjustment | `status < 0` or median reproj > 4 px | Robust loss, validate `K`, drop bad tracks |
| `NaN`/`inf` in the solve | Bundle adjustment | non-finite residuals, depth ≤ 0 | Guard projection, drop behind-camera tracks |
| Two floating halves | View graph | union-find > 1 component | Re-match boundary frames, add cross-strip overlap |
| Process killed, no traceback | Memory | peak RSS ≈ physical RAM | Stream, tile, cap workers |
| Cloud slides off true position | Georeference | envelope outside project bounds | Feed validated GPS/GCP priors before solve |

## Verification and output inspection

After applying a fix, do not eyeball the orthomosaic — assert that the specific broken contract now holds. The composite check below runs the four structural gates in diagnostic order, so it fails at the earliest broken stage and names it, exactly mirroring the decision tree.

```python
def assert_alignment_healthy(extraction, graph, components, solve) -> None:
    """Run the four stage gates in order; fail at the earliest broken one."""
    assert not extraction["starved"], (
        f"extraction: {len(extraction['starved'])} starved frames")
    assert not graph["sparse"] and not graph["inlier_collapse"], (
        f"matching: edges/frame={graph['edges_per_frame']} "
        f"inlier_ratio={graph['mean_inlier_ratio']}")
    assert len(components) == 1, (
        f"view graph: {len(components)} disconnected submodels")
    assert not solve["diverging"], (
        f"bundle adjustment diverging: {solve}")
    print("alignment healthy: extraction, matching, connectivity, solve all pass")
```

Run this gate on every block before it advances to dense reconstruction. Because it checks upstream stages first, it will never blame the solver for a failure that a starved frame actually caused — which is the single most common misdiagnosis in the whole pipeline.

## Troubleshooting

**Every fix I try changes nothing, and the reconstruction fails at the same place.**
You are almost certainly fixing the wrong stage. Run Step 1 first: a starved frame on low-texture terrain produces symptoms that look like a matching or solver failure, and no amount of RANSAC or solver tuning will help until extraction yields enough keypoints. Diagnose upstream to downstream, never the reverse.

**The match graph looks dense but the reconstruction is still garbage.**
Dense does not mean verified. Check `mean_inlier_ratio`, not raw match count — repetitive texture (crop rows, solar panels, parking lots) produces thousands of confident-but-wrong matches that pass the ratio test and collapse under RANSAC. Route the collapse to the not-enough-inliers repair.

**OpenSfM produced multiple reconstructions instead of one.**
Those are submodels from a disconnected view graph. Run the union-find in Step 4 to find the split, then add verified edges between the boundary frames of each component — re-match them with a looser ratio or supply cross-strip tie imagery. Merging submodels after optimisation is far less reliable than reconnecting before it.

**The solver reports success but the orthomosaic is visibly warped.**
A non-negative exit status can still hide a high residual. Instrument the median reprojection error as in Step 3; if it sits above 3–4 px the block converged to a wrong minimum, usually from a bad intrinsic matrix or a corrupted view-graph edge that should be pruned and re-optimised.

**The process dies with no Python traceback at all.**
That is an OS OOM kill, not a Python exception. Confirm it by sampling peak RSS around each stage as in Step 5; if it approaches physical RAM during dense matching, the fix is streaming and tiling, not a parameter change.

**Cameras align to each other but the whole model is tens of metres off ground truth.**
The internal geometry is fine; the georeference is wrong. This is a coordinate problem — validate GPS priors and datum before the solve, and anchor to surveyed control rather than trying to shift the exported cloud afterward.

## Related

- [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)
- [Fixing "Not Enough Inliers" RANSAC Failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/fixing-not-enough-inliers-ransac-failures/)
- [Feature Detection Algorithms for Drone Imagery](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/feature-detection-algorithms-for-drone-imagery/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Memory Management for Large Point Clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/)

← [Automated Image Alignment & Feature Matching Workflows](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Troubleshooting Alignment and Matching Failures",
  "description": "A stage-ordered diagnostic methodology for drone SfM alignment failures: confirm extraction health, measure the match graph, detect solver divergence, reconnect submodels, and contain memory blowups.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Confirm or rule out an extraction failure",
      "text": "Measure keypoints per frame and flag frames far below the block median before touching the matcher, because low-texture starvation causes most downstream symptoms."
    },
    {
      "@type": "HowToStep",
      "name": "Measure the match graph and catch inlier collapse",
      "text": "Compute edges per frame for sparsity and mean inlier ratio for collapse; a dense graph with a low inlier ratio is repetitive-texture over-matching."
    },
    {
      "@type": "HowToStep",
      "name": "Detect bundle-adjustment divergence early",
      "text": "Instrument the solver status, non-finite residuals, and median reprojection error so divergence is caught on the iteration it begins rather than after it finishes."
    },
    {
      "@type": "HowToStep",
      "name": "Reconnect disconnected components and submodels",
      "text": "Run a union-find over verified edges to find disconnected submodels, then add edges between boundary frames instead of merging pieces after optimisation."
    },
    {
      "@type": "HowToStep",
      "name": "Confirm and contain memory blowups",
      "text": "Sample peak resident memory around each stage; if it approaches physical RAM during dense matching, stream out-of-core, tile the workload, and cap worker counts."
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
      "name": "Every fix I try changes nothing and the reconstruction fails at the same place.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "You are fixing the wrong stage. Run the extraction check first: a starved frame on low-texture terrain mimics matching and solver failures, and no RANSAC or solver tuning helps until extraction yields enough keypoints. Diagnose upstream to downstream."
      }
    },
    {
      "@type": "Question",
      "name": "The match graph looks dense but the reconstruction is still garbage.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Dense does not mean verified. Check the mean inlier ratio, not raw match count. Repetitive texture produces thousands of confident-but-wrong matches that pass the ratio test and collapse under RANSAC; route that to the not-enough-inliers repair."
      }
    },
    {
      "@type": "Question",
      "name": "OpenSfM produced multiple reconstructions instead of one.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Those are submodels from a disconnected view graph. Run a union-find to find the split, then add verified edges between boundary frames by re-matching with a looser ratio or supplying cross-strip tie imagery. Reconnect before optimisation, not after."
      }
    },
    {
      "@type": "Question",
      "name": "The solver reports success but the orthomosaic is visibly warped.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A non-negative exit can hide a high residual. Instrument the median reprojection error; above 3 to 4 pixels the block converged to a wrong minimum, usually from a bad intrinsic matrix or a corrupted edge that should be pruned and re-optimised."
      }
    },
    {
      "@type": "Question",
      "name": "The process dies with no Python traceback at all.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "That is an OS out-of-memory kill, not a Python exception. Confirm by sampling peak resident set size around each stage; if it approaches physical RAM during dense matching, the fix is streaming and tiling, not a parameter change."
      }
    },
    {
      "@type": "Question",
      "name": "Cameras align to each other but the whole model is tens of metres off ground truth.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The internal geometry is fine but the georeference is wrong. Validate GPS priors and datum before the solve and anchor to surveyed control, rather than trying to shift the exported cloud afterward."
      }
    }
  ]
}
</script>
