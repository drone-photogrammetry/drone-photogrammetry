---
title: "Fixing an OpenSfM Reconstruction Split Into Multiple Submodels"
description: "Two internally perfect reconstructions that float relative to each other. Find the bridge that failed, decide whether it can be rebuilt from the imagery you have, and stop guessing at the merge."
slug: fixing-opensfm-reconstruction-split-into-multiple-submodels
type: howto
breadcrumb: "Split Reconstruction"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Fixing an OpenSfM Reconstruction Split Into Multiple Submodels

`reconstruction.json` contains two entries where you expected one. Each is internally excellent — sub-pixel residuals, clean camera track — and the two are unrelated in scale, rotation and position. The orthomosaic, if it renders at all, shows one half correct and the other rotated across it.

The cause is always the same: the match graph is disconnected. The remedy is not always the same, because sometimes the connection is recoverable from imagery you already have and sometimes it was never flown.

## Why the reconstruction splits rather than degrading

Incremental structure from motion grows a reconstruction from a seed pair by repeatedly adding the image with the most correspondences to what is already reconstructed. When no unreconstructed image has enough correspondences with the current model, the process stops and starts a new model from the best remaining pair. Two models therefore mean the *verified* pair graph has two components — not that the imagery is poor, but that no surviving pair of images spans the gap.

The distinction between "few correspondences" and "no verified pairs" matters. A weak bridge with 30 inliers keeps the block together and produces a badly conditioned join. A bridge with 8 inliers is dropped at verification and produces a clean split. The second is more visible and, oddly, easier to fix.

Three conditions cause it, and they are separable from the graph alone.

**A coverage gap.** The aircraft stopped shooting — a battery swap, a data card change, an operator pause — and there is genuinely no imagery over a strip of ground.

**A featureless corridor.** Imagery exists across the gap and it is over water, sand or fresh snow, so the pairs spanning it produce too few inliers to survive verification.

**A pair-selection gap.** The imagery and the features exist, and the candidate pairs that would have connected the halves were never *attempted*, because the selection radius was too small or the positions used to select them were wrong.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="spl-t spl-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="spl-t">Three causes of a disconnected match graph</title>
  <desc id="spl-d">Three flight footprints, each producing two reconstruction components for a different reason. In the first, a coverage gap, no images exist over a strip of ground, so no pair can span it. In the second, a featureless corridor, images exist across the gap but lie over water so the spanning pairs yield too few inliers to survive verification. In the third, a pair-selection gap, both imagery and features exist but the candidate pairs across the gap were never attempted because the spatial selection radius was too small. Each is annotated with the evidence that identifies it and whether it is recoverable without re-flying.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="150" y="44" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">coverage gap</text>
  <g fill="var(--primary)">
    <circle cx="60" cy="90" r="4"/><circle cx="90" cy="90" r="4"/><circle cx="120" cy="90" r="4"/>
    <circle cx="60" cy="120" r="4"/><circle cx="90" cy="120" r="4"/><circle cx="120" cy="120" r="4"/>
    <circle cx="200" cy="90" r="4"/><circle cx="230" cy="90" r="4"/><circle cx="260" cy="90" r="4"/>
    <circle cx="200" cy="120" r="4"/><circle cx="230" cy="120" r="4"/><circle cx="260" cy="120" r="4"/>
  </g>
  <path d="M140,74 H184 V140 H140 Z" fill="var(--accent-red)" opacity="0.16"/>
  <text x="162" y="160" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-red)">no images</text>
  <text x="150" y="200" text-anchor="middle" font-size="11.5" fill="var(--text)">evidence: a hole in the</text>
  <text x="150" y="220" text-anchor="middle" font-size="11.5" fill="var(--text)">position coverage</text>
  <text x="150" y="252" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">re-fly required</text>
  <text x="430" y="44" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">featureless corridor</text>
  <g fill="var(--primary)">
    <circle cx="340" cy="90" r="4"/><circle cx="370" cy="90" r="4"/><circle cx="400" cy="90" r="4"/>
    <circle cx="430" cy="90" r="4"/><circle cx="460" cy="90" r="4"/><circle cx="490" cy="90" r="4"/><circle cx="520" cy="90" r="4"/>
    <circle cx="340" cy="120" r="4"/><circle cx="370" cy="120" r="4"/><circle cx="400" cy="120" r="4"/>
    <circle cx="430" cy="120" r="4"/><circle cx="460" cy="120" r="4"/><circle cx="490" cy="120" r="4"/><circle cx="520" cy="120" r="4"/>
  </g>
  <path d="M415,74 H480 V140 H415 Z" fill="var(--accent-gold)" opacity="0.2"/>
  <text x="447" y="160" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-gold)">water</text>
  <text x="430" y="200" text-anchor="middle" font-size="11.5" fill="var(--text)">evidence: pairs attempted,</text>
  <text x="430" y="220" text-anchor="middle" font-size="11.5" fill="var(--text)">inliers below the floor</text>
  <text x="430" y="252" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-gold)">sometimes recoverable</text>
  <text x="700" y="44" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">pair-selection gap</text>
  <g fill="var(--primary)">
    <circle cx="610" cy="90" r="4"/><circle cx="640" cy="90" r="4"/><circle cx="670" cy="90" r="4"/>
    <circle cx="700" cy="90" r="4"/><circle cx="730" cy="90" r="4"/><circle cx="760" cy="90" r="4"/><circle cx="790" cy="90" r="4"/>
    <circle cx="610" cy="120" r="4"/><circle cx="640" cy="120" r="4"/><circle cx="670" cy="120" r="4"/>
    <circle cx="700" cy="120" r="4"/><circle cx="730" cy="120" r="4"/><circle cx="760" cy="120" r="4"/><circle cx="790" cy="120" r="4"/>
  </g>
  <path d="M685,74 H715 V140 H685 Z" fill="var(--accent-green)" opacity="0.18"/>
  <text x="700" y="160" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--accent-green)">never attempted</text>
  <text x="700" y="200" text-anchor="middle" font-size="11.5" fill="var(--text)">evidence: no candidate</text>
  <text x="700" y="220" text-anchor="middle" font-size="11.5" fill="var(--text)">pairs across the gap</text>
  <text x="700" y="252" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">fully recoverable</text>
  <text x="430" y="322" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">The three are told apart by whether the pairs exist, were attempted, and survived — three counts, not a judgement.</text>
</svg>

*Figure 1 — Three causes with three different prognoses. Only the first requires flying again, and it is the one most often assumed when either of the others is the real condition.*

## Minimal reproducible solution

Read the components from the reconstruction, then ask the pair graph which of the three conditions produced them.

```python
import json
from collections import defaultdict
from pathlib import Path


def components(reconstruction_json: Path) -> list[set[str]]:
    """Image sets per reconstructed model, largest first."""
    models = json.loads(reconstruction_json.read_text())
    return sorted((set(m["shots"].keys()) for m in models), key=len, reverse=True)


def diagnose_split(project: Path) -> str:
    """Name the condition from the candidate and verified pair counts."""
    comps = components(project / "opensfm" / "reconstruction.json")
    if len(comps) < 2:
        return "single component — nothing to diagnose"
    a, b = comps[0], comps[1]

    candidates = _load_candidate_pairs(project)     # what was attempted
    verified = _load_verified_pairs(project)        # what survived RANSAC

    across_candidates = [(i, j) for i, j in candidates
                         if (i in a and j in b) or (i in b and j in a)]
    across_verified = [(i, j) for i, j in verified
                       if (i in a and j in b) or (i in b and j in a)]

    if not across_candidates:
        return ("pair-selection gap: no cross-component pairs were attempted. "
                "Widen the selection radius or fix the positions it uses.")
    if not across_verified:
        return (f"{len(across_candidates)} cross-component pairs attempted, "
                "none verified: the overlap region has no matchable texture, "
                "or the verification threshold is too strict.")
    return (f"{len(across_verified)} cross-component pairs verified but the "
            "reconstruction still split — the bridge is below the minimum "
            "track count the incremental step requires.")
```

Distinguishing "not attempted" from "attempted and rejected" is the entire diagnostic. The first is a configuration problem with a free fix; the second is a data problem whose fix costs something; and the third — verified pairs that exist and are too few — is a threshold that can be relaxed deliberately, accepting a weaker join in exchange for one block.

The fix for the recoverable cases is to force the missing pairs rather than to widen the selection globally, which would multiply matching work across the whole survey.

```python
def force_bridge_pairs(project: Path, a: set[str], b: set[str],
                       positions: dict, k: int = 12) -> list[tuple[str, str]]:
    """The k closest cross-component pairs, appended to the candidate list.

    Targets the join specifically instead of raising the global radius, which
    would add work on every pair in the survey to fix one boundary.
    """
    import numpy as np
    pairs = []
    for i in a:
        for j in b:
            d = np.linalg.norm(np.array(positions[i]) - np.array(positions[j]))
            pairs.append((d, i, j))
    pairs.sort()
    chosen = [(i, j) for _, i, j in pairs[:k]]

    path = project / "opensfm" / "candidate_pairs_extra.txt"
    path.write_text("\n".join(f"{i} {j}" for i, j in chosen))
    return chosen
```

## Edge-case matrix

| Situation | Diagnostic output | Action |
| --- | --- | --- |
| Battery swap mid-block | no cross candidates, positions show a hole | Re-fly the strip |
| Two flights, one project | no cross candidates, two clusters | Correct; merge on control instead |
| Water between two shores | candidates attempted, none verified | Re-fly a crossing, or merge on control |
| Selection radius too small | no cross candidates, positions contiguous | Force the bridge pairs |
| Wrong EXIF positions | no cross candidates, positions implausible | Fix positions; selection was blind |
| Bridge verified but thin | few verified pairs | Relax the track minimum, accept a weak join |
| Three or more components | apply pairwise | Fix the largest join first; it often fixes the rest |
| Components of very unequal size | small one is a few frames | Often simplest to drop the fragment |

Two rows deserve emphasis. **Two flights in one project** is not a failure at all — the correct handling is to reconstruct them separately and co-register on ground control, exactly as for [mixed sensor payloads](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/handling-mixed-sensor-data-in-photogrammetry-pipelines/). And **wrong EXIF positions** produce a selection gap that looks like a coverage gap, because selection is spatial: positions that are wrong send the radius search to the wrong neighbours.

## Verification snippet

After forcing the bridge, verify connectivity on the graph before spending hours on a reconstruction.

```python
def assert_graph_connected(verified_pairs, images) -> None:
    """One connected component over the verified pair graph, with margin."""
    parent = {im: im for im in images}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i, j in verified_pairs:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[ri] = rj

    roots = {find(im) for im in images}
    assert len(roots) == 1, (
        f"verified pair graph still has {len(roots)} components — "
        "reconstruction will split again")

    # A single bridging pair is a connection that one bad match can sever.
    degree = {im: 0 for im in images}
    for i, j in verified_pairs:
        degree[i] += 1
        degree[j] += 1
    weak = [im for im, d in degree.items() if d < 2]
    assert not weak, f"{len(weak)} image(s) hang off a single pair: {weak[:5]}"
```

The second assertion is the one worth keeping permanently. A graph that is connected through exactly one pair is connected in the same sense that a rope bridge is a road: it survives until one match is rejected on a re-run, at which point the block splits again and the cause looks intermittent.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="brg-t brg-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="brg-t">A single bridge against a redundant one</title>
  <desc id="brg-d">Two match graphs joining the same pair of image clusters. In the first, one verified pair connects the two clusters, so the graph is technically connected and losing that single pair on a subsequent run splits the block again. In the second, four verified pairs span the gap, so the connection survives the loss of any one of them and the join is also better conditioned because the relative geometry is over-determined. A note observes that a connectivity check alone passes both, which is why the minimum-degree check matters.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <text x="215" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">one bridging pair</text>
  <g stroke="var(--primary)" stroke-width="1.3" opacity="0.7">
    <line x1="70" y1="110" x2="130" y2="90"/><line x1="70" y1="110" x2="110" y2="150"/>
    <line x1="130" y1="90" x2="110" y2="150"/><line x1="110" y1="150" x2="150" y2="190"/>
    <line x1="130" y1="90" x2="150" y2="190"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="70" cy="110" r="7"/><circle cx="130" cy="90" r="7"/><circle cx="110" cy="150" r="7"/><circle cx="150" cy="190" r="7"/>
  </g>
  <g stroke="var(--accent-violet)" stroke-width="1.3" opacity="0.7">
    <line x1="290" y1="110" x2="350" y2="90"/><line x1="290" y1="110" x2="330" y2="150"/>
    <line x1="350" y1="90" x2="330" y2="150"/><line x1="330" y1="150" x2="290" y2="190"/>
  </g>
  <g fill="var(--accent-violet)">
    <circle cx="290" cy="110" r="7"/><circle cx="350" cy="90" r="7"/><circle cx="330" cy="150" r="7"/><circle cx="290" cy="190" r="7"/>
  </g>
  <line x1="157" y1="185" x2="283" y2="115" stroke="var(--accent-red)" stroke-width="2.4"/>
  <text x="215" y="242" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-red)">lose this pair and the block splits again</text>
  <text x="645" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">four bridging pairs</text>
  <g stroke="var(--primary)" stroke-width="1.3" opacity="0.7">
    <line x1="500" y1="110" x2="560" y2="90"/><line x1="500" y1="110" x2="540" y2="150"/>
    <line x1="560" y1="90" x2="540" y2="150"/><line x1="540" y1="150" x2="580" y2="190"/>
  </g>
  <g fill="var(--primary)">
    <circle cx="500" cy="110" r="7"/><circle cx="560" cy="90" r="7"/><circle cx="540" cy="150" r="7"/><circle cx="580" cy="190" r="7"/>
  </g>
  <g stroke="var(--accent-violet)" stroke-width="1.3" opacity="0.7">
    <line x1="720" y1="110" x2="780" y2="90"/><line x1="720" y1="110" x2="760" y2="150"/>
    <line x1="780" y1="90" x2="760" y2="150"/><line x1="760" y1="150" x2="720" y2="190"/>
  </g>
  <g fill="var(--accent-violet)">
    <circle cx="720" cy="110" r="7"/><circle cx="780" cy="90" r="7"/><circle cx="760" cy="150" r="7"/><circle cx="720" cy="190" r="7"/>
  </g>
  <g stroke="var(--accent-green)" stroke-width="2.2">
    <line x1="587" y1="186" x2="713" y2="116"/><line x1="567" y1="96" x2="713" y2="106"/>
    <line x1="547" y1="146" x2="713" y2="186"/><line x1="587" y1="188" x2="753" y2="152"/>
  </g>
  <text x="645" y="242" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">survives losing any one, and the join is over-determined</text>
  <text x="430" y="304" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">A connectivity check passes both graphs. Only a minimum-degree check separates them.</text>
  <text x="430" y="330" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is why an "intermittent" split that appears on some runs and not others is almost always the left-hand graph.</text>
</svg>

*Figure 2 — Connected is not the same as robustly connected. The left graph passes every connectivity test and fails on the next run when one match falls below threshold.*

## When to escalate

- **The gap is genuinely unflown.** No amount of processing recovers imagery that does not exist. Reconstruct the components separately and co-register them on shared ground control, which is a defensible product; a forced merge without correspondences is not.
- **Forcing the bridge succeeds and the join is visibly distorted.** The bridging pairs exist and are weak, so the relative orientation between the halves is poorly determined. Adding control points near the join constrains it directly and is more reliable than adding more marginal pairs.
- **The split recurs on some runs and not others.** The bridge is a single pair sitting near the verification threshold. Force additional pairs across the join rather than lowering the threshold globally, which would admit weak pairs everywhere.

## Related

- [Troubleshooting alignment and matching failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/)
- [Fixing "not enough inliers" RANSAC failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/fixing-not-enough-inliers-ransac-failures/)
- [Python script to split large datasets for processing](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/python-script-to-split-large-datasets-for-processing/)

← [Troubleshooting Alignment and Matching Failures](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/troubleshooting-alignment-and-matching-failures/)

<svg viewBox="26 46 808 286" role="img" aria-labelledby="cost-t cost-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cost-t">Cost of the three remedies</title>
  <desc id="cost-d">Three remedies for a split reconstruction, ordered by cost. Forcing a dozen targeted cross-component pairs costs a few minutes of matching and no flying. Widening the global selection radius costs a full re-match of the survey, which is hours, to fix one boundary. Re-flying the gap costs a field visit. A note recommends attempting them strictly in that order, since the cheapest remedy also produces the clearest evidence about whether the next one is necessary.</desc>
  <rect class="svg-canvas" x="26" y="46" width="808" height="286" fill="var(--surface)"/>
  <rect x="50" y="70" width="240" height="150" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="170" y="102" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">force 12 targeted pairs</text>
  <text x="170" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">matching only the join</text>
  <text x="170" y="166" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">minutes</text>
  <text x="170" y="196" text-anchor="middle" font-size="11" fill="var(--muted)">try first, always</text>
  <rect x="310" y="70" width="240" height="150" rx="10" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="430" y="102" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">widen the global radius</text>
  <text x="430" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">re-match the whole survey</text>
  <text x="430" y="166" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">hours</text>
  <text x="430" y="196" text-anchor="middle" font-size="11" fill="var(--muted)">fixes one boundary, costs everywhere</text>
  <rect x="570" y="70" width="240" height="150" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="690" y="102" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">re-fly the gap</text>
  <text x="690" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">a field visit</text>
  <text x="690" y="166" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">days</text>
  <text x="690" y="196" text-anchor="middle" font-size="11" fill="var(--muted)">the only fix for a real coverage hole</text>
  <text x="430" y="276" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Work left to right, because the cheapest attempt also produces the evidence that justifies the next one.</text>
  <text x="430" y="304" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Twelve pairs that fail to verify are proof the overlap has no matchable texture — which no amount of re-matching will change.</text>
</svg>

*Figure 3 — Ordering the remedies. The targeted attempt is cheap enough to run before the diagnosis is certain, and its failure is itself the diagnosis.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing an OpenSfM Reconstruction Split Into Multiple Submodels",
  "description": "Diagnose a disconnected match graph by comparing attempted and verified cross-component pairs, force targeted bridging pairs where the connection is recoverable, and check for a robust rather than merely connected graph.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Read the components",
      "text": "Extract the image sets of each reconstructed model from the reconstruction file, largest first, so the join to diagnose is unambiguous."
    },
    {
      "@type": "HowToStep",
      "name": "Compare attempted against verified pairs",
      "text": "Count cross-component pairs that were candidates and those that survived verification; no candidates means a selection gap, candidates without survivors means no matchable texture."
    },
    {
      "@type": "HowToStep",
      "name": "Force targeted bridging pairs",
      "text": "Append the dozen closest cross-component pairs to the candidate list rather than widening the global selection radius, which would add matching work across the whole survey."
    },
    {
      "@type": "HowToStep",
      "name": "Require a robust connection",
      "text": "Check that the verified pair graph has one component and that no image hangs off a single pair, since a one-pair bridge splits again whenever that match falls below threshold."
    }
  ]
}
</script>
