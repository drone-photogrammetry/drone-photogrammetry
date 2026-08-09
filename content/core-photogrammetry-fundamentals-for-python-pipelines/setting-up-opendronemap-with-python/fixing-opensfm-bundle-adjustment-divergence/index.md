---
title: "Fixing OpenSfM Bundle Adjustment Divergence"
description: "Fix OpenSfM and ODM bundle adjustment divergence: rising reprojection RMSE, warped or drifting models, bad GPS priors, thin overlap, wrong camera model, and GCP contamination."
slug: fixing-opensfm-bundle-adjustment-divergence
type: article
breadcrumb: "Fixing OpenSfM Bundle Adjustment Divergence"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# Fixing OpenSfM Bundle Adjustment Divergence

Your ODM run does not crash — it finishes, and the model is wrong. The point cloud bows upward at the edges, flight lines shear apart, or the OpenSfM log shows the reprojection error *climbing* across iterations instead of settling, sometimes ending with a "bundle adjustment did not converge" note. This is divergence: the non-linear solver that jointly refines camera poses, intrinsics, and 3D points has walked away from the true minimum instead of toward it, and every downstream product inherits the distortion. The cause is never the solver itself — it is a bad constraint the solver faithfully honoured: over-tight GPS priors, too few valid matches to pin the geometry, a camera model that does not fit the lens, or a contaminated ground control point (GCP) dragging the solution. This page shows how to read the reprojection statistics, identify which constraint is poisoning the solve, and correct it. It is the reconstruction-quality deep dive for [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/).

## Why bundle adjustment diverges

Bundle adjustment minimizes the sum of squared reprojection residuals — the pixel distance between each observed feature $\mathbf{x}_{ij}$ and where the current camera and point estimates project it, $\pi(K, R_i, t_i, X_j)$:

$$\mathrm{RMSE} = \sqrt{\frac{1}{N}\sum_{i,j}\big\lVert \mathbf{x}_{ij} - \pi(K, R_i, t_i, X_j)\big\rVert_2^{2}}$$

A healthy solve on calibrated drone optics drives this toward roughly 0.3–0.7 normalized pixels and *decreases* monotonically. Divergence — an RMSE that rises or oscillates — has four dominant root causes, each a constraint the solver cannot satisfy without distorting everything else:

1. **Over-weighted GPS priors.** ODM converts GPS accuracy into a prior weight; if standalone-GNSS positions (3–10 m real error) are treated as if they were RTK-tight (centimetres), the solver is forced to honour physically impossible camera positions and warps the block to fit them. This is the most common cause of edge-bowing ("doming").
2. **Insufficient overlap or matches.** When a region has too few tie points, its cameras are under-constrained; the solver has a near-degenerate sub-problem and small errors blow up into drift. Thin cross-strip overlap is the usual culprit.
3. **A wrong camera model.** Forcing a simple perspective model onto a fisheye lens (or the reverse) means the intrinsics can never explain the observations, so residuals never converge and the solver oscillates trying to absorb lens distortion into pose.
4. **GCP contamination.** A single mistyped GCP coordinate, a mislabeled marker, or a GCP with a wrong CRS acts as an enormously heavy, wrong constraint that the least-squares solve spreads across the whole model.

The fix is to relax or correct the offending constraint and let a robust loss suppress the residual outliers, rather than letting one bad prior dominate the squared-error cost.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="dvg-t dvg-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dvg-t">A single gross outlier pulling the reconstruction apart</title>
  <desc id="dvg-d">A schematic of a small reconstruction. Six camera positions sit along a flight line, each observing a cluster of well-triangulated ground points, drawn with short residual lines. One observation is a gross mismatch: a tie point placed far below the ground surface, connected to two cameras by long residual lines. Under a squared cost this single observation contributes more than all the others combined, so the optimiser tilts the entire camera track to reduce it, shown by a ghosted set of displaced camera positions. The caption notes the cost is quadratic in the residual, so one observation at fifty pixels outweighs a thousand at one pixel.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <g fill="var(--primary)">
    <circle cx="120" cy="70" r="7"/><circle cx="230" cy="70" r="7"/><circle cx="340" cy="70" r="7"/>
    <circle cx="450" cy="70" r="7"/><circle cx="560" cy="70" r="7"/><circle cx="670" cy="70" r="7"/>
  </g>
  <text x="395" y="46" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">camera track (solved)</text>
  <g fill="var(--muted)" opacity="0.55">
    <circle cx="126" cy="94" r="7"/><circle cx="234" cy="90" r="7"/><circle cx="342" cy="86" r="7"/>
    <circle cx="452" cy="84" r="7"/><circle cx="563" cy="88" r="7"/><circle cx="674" cy="96" r="7"/>
  </g>
  <text x="674" y="126" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--muted)">tilted by one bad tie</text>
  <g stroke="var(--border-strong)" stroke-width="1" opacity="0.7">
    <line x1="120" y1="78" x2="180" y2="190"/><line x1="230" y1="78" x2="250" y2="196"/>
    <line x1="340" y1="78" x2="330" y2="188"/><line x1="450" y1="78" x2="430" y2="200"/>
    <line x1="560" y1="78" x2="540" y2="190"/><line x1="670" y1="78" x2="620" y2="196"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="180" cy="196" r="4"/><circle cx="250" cy="202" r="4"/><circle cx="330" cy="194" r="4"/>
    <circle cx="430" cy="206" r="4"/><circle cx="540" cy="196" r="4"/><circle cx="620" cy="202" r="4"/>
  </g>
  <text x="400" y="230" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">well-triangulated points — residuals under 1 px</text>
  <line x1="340" y1="78" x2="470" y2="300" stroke="var(--accent-red)" stroke-width="2"/>
  <line x1="450" y1="78" x2="470" y2="300" stroke="var(--accent-red)" stroke-width="2"/>
  <circle cx="470" cy="300" r="6" fill="var(--accent-red)"/>
  <text x="486" y="304" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-red)">one mismatched tie point, ≈ 50 px residual</text>
  <text x="430" y="342" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Under a squared cost, 50² = 2500 — more than a thousand one-pixel observations combined.</text>
  <text x="430" y="366" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The solver is behaving correctly. The cost function is the thing that is wrong.</text>
</svg>

*Figure 1 — Divergence rarely means the optimiser is broken. It usually means one observation is being allowed to speak louder than every good observation put together, which is a property of the loss, not of the data.*

## Minimal reproducible solution

The wrapper below reads the reprojection RMSE from OpenSfM's own statistics, and when it exceeds a convergence threshold re-runs ODM with corrected constraints: a GPS accuracy that matches how the positions were actually captured, an explicit camera model, and — if a control file exists — GCPs seeded so the datum is pinned by survey truth rather than weak GNSS. Matching `--gps-accuracy` to reality is the single highest-leverage change.

```python
import json
import subprocess
import logging
from pathlib import Path

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

def read_reprojection_rmse(project: Path) -> float:
    """Pull the normalized reprojection error from OpenSfM's stats.json."""
    stats = project / "opensfm" / "stats" / "stats.json"
    data = json.loads(stats.read_text())
    rec = data["reconstruction_statistics"]
    # Prefer the normalized error; fall back to the raw pixel RMSE.
    return float(rec.get("reprojection_error_normalized",
                         rec.get("reprojection_error", 99.0)))

def run_with_constraints(datasets: Path, project: str, gps_accuracy_m: float,
                         lens: str = "brown", timeout_s: int = 86_400) -> None:
    """Re-run ODM with priors that match capture reality and a fixed lens model."""
    cmd = [
        "docker", "run", "--rm", "-v", f"{datasets}:/datasets",
        "opendronemap/odm:3.5.4", "--project-path", "/datasets", project,
        "--gps-accuracy", str(gps_accuracy_m),   # standalone ~5.0, RTK ~0.05
        "--camera-lens", lens,                    # brown / perspective / fisheye
        "--dsm", "--orthophoto-resolution", "2.0",
    ]
    gcp = datasets / project / "gcp_list.txt"
    if gcp.is_file():
        cmd += ["--force-gps"]                     # let GCPs anchor over weak GPS
        logging.info("GCP file present; anchoring datum on surveyed control.")
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_s)
    if proc.returncode != 0:
        raise RuntimeError(f"ODM exit {proc.returncode}:\n{(proc.stderr or '')[-1500:]}")

def repair_divergence(datasets: Path, project: str, threshold: float = 1.0) -> None:
    """If the reconstruction diverged, loosen priors and re-run once."""
    rmse = read_reprojection_rmse(datasets / project)
    logging.info("reprojection RMSE = %.3f (threshold %.2f)", rmse, threshold)
    if rmse > threshold:
        # A high RMSE with standalone GPS almost always means over-tight priors.
        run_with_constraints(datasets, project, gps_accuracy_m=5.0, lens="brown")
```

The `--gps-accuracy 5.0` value is deliberate: it tells the solver the camera positions are trustworthy to about five metres, so it stops distorting the geometry to hit centimetre-wrong GNSS fixes and lets the tie-point network define the shape. If you actually flew RTK/PPK, tighten it toward `0.05` instead — the failure mode there is the opposite, a *loose* prior that lets the block drift. Setting `--camera-lens` explicitly (rather than letting ODM auto-detect on a sparse block) stops the solver from absorbing distortion into pose. When a `gcp_list.txt` is present, anchoring on surveyed control is the durable fix; producing that file correctly is covered in [automating GCP detection with Python](https://www.dronephotogrammetry.org/ground-control-point-optimization-coordinate-sync/automating-gcp-detection-with-python/).

<svg viewBox="0 0 840 360" role="img" aria-labelledby="ord-t ord-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ord-t">Fix order for a diverging reconstruction</title>
  <desc id="ord-d">Four remedies arranged left to right in the order they should be attempted, with a note on cost and reversibility under each. First, enable a robust loss, which is a one-line configuration change and almost always the right first move. Second, tighten the outlier threshold used during matching, which removes the offending observations before the solver sees them. Third, supply better initial poses from validated GPS, which shrinks the basin the optimiser has to search. Fourth, and only if the first three fail, reduce the problem: split the block so a local defect cannot propagate. An arrow beneath notes that each step costs more than the one before it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="360" fill="var(--surface)"/>
  <defs>
    <marker id="or-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--text-soft)"/></marker>
  </defs>
  <rect x="30" y="56" width="180" height="150" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="120" y="86" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">1 · robust loss</text>
  <text x="120" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">soft_l1 or huber</text>
  <text x="120" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">f_scale ≈ 2 px</text>
  <text x="120" y="168" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">one line, reversible</text>
  <text x="120" y="190" text-anchor="middle" font-size="11" fill="var(--text-soft)">fixes most cases</text>
  <rect x="230" y="56" width="180" height="150" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="320" y="86" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">2 · tighten matching</text>
  <text x="320" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">lower ratio threshold</text>
  <text x="320" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">stricter RANSAC band</text>
  <text x="320" y="168" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text-soft)">re-run matching</text>
  <text x="320" y="190" text-anchor="middle" font-size="11" fill="var(--text-soft)">minutes, not hours</text>
  <rect x="430" y="56" width="180" height="150" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="520" y="86" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">3 · better priors</text>
  <text x="520" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">validated EXIF or PPK</text>
  <text x="520" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">poses seeded, not guessed</text>
  <text x="520" y="168" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text-soft)">re-run ingestion</text>
  <text x="520" y="190" text-anchor="middle" font-size="11" fill="var(--text-soft)">shrinks the search basin</text>
  <rect x="630" y="56" width="180" height="150" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="720" y="86" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">4 · split the block</text>
  <text x="720" y="114" text-anchor="middle" font-size="11.5" fill="var(--text)">contain the defect</text>
  <text x="720" y="134" text-anchor="middle" font-size="11.5" fill="var(--text)">merge afterwards</text>
  <text x="720" y="168" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-gold)">full re-run</text>
  <text x="720" y="190" text-anchor="middle" font-size="11" fill="var(--text-soft)">last resort, adds seams</text>
  <line x1="30" y1="246" x2="806" y2="246" stroke="var(--text-soft)" stroke-width="2" marker-end="url(#or-a)"/>
  <text x="420" y="274" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">increasing cost and decreasing reversibility →</text>
  <text x="420" y="310" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Work left to right and stop at the first step that converges.</text>
  <text x="420" y="336" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Jumping straight to step four hides the cause and leaves it to recur on the next flight.</text>
</svg>

*Figure 2 — Divergence has four standard remedies and they are not interchangeable. The cheap ones also happen to be the ones that identify the cause, so trying them in order is both faster and more informative.*

## Edge-case matrix

The signature in the log and stats tells you which constraint to correct. Applying the wrong fix — tightening priors on a drifting RTK block, for instance — makes divergence worse.

| Input variant | Downstream symptom if unchecked | Expected handling |
| --- | --- | --- |
| Standalone GPS, tight prior | Edge-bowing / doming, RMSE climbs | Loosen `--gps-accuracy` to ~5.0 m |
| RTK/PPK, loose prior | Whole block drifts off true position | Tighten `--gps-accuracy` to ~0.05 m |
| Thin cross-strip overlap | Under-constrained cameras drift, oscillating RMSE | Add overlap or GCPs; treat sparse edges as missing |
| Fisheye lens, perspective model | Residuals never converge, warped intrinsics | Set `--camera-lens fisheye` to match the sensor |
| One mistyped GCP coordinate | Model sheared toward the bad control point | Remove/fix the GCP; check its CRS and sign |
| GCP in wrong CRS | Systematic offset plus divergence | Reproject control to the project CRS first |

<svg viewBox="0 0 860 340" role="img" aria-labelledby="cvg-t cvg-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="cvg-t">Convergence signature before and after the robust loss</title>
  <desc id="cvg-d">Two cost-versus-iteration traces on the same axes for the same dataset. The first, under a squared loss, falls for three iterations and then climbs steadily away, ending an order of magnitude above where it started. The second, with a soft-L1 loss and a two-pixel scale, falls smoothly and flattens by iteration twelve at a cost roughly two orders of magnitude below the starting value. A marker at iteration three shows where the two traces separate, which is the moment the outlier begins to dominate the squared cost.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="340" fill="var(--surface)"/>
  <line x1="90" y1="40" x2="90" y2="260" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="260" x2="800" y2="260" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="282" text-anchor="middle">0</text>
    <text x="268" y="282" text-anchor="middle">5</text>
    <text x="445" y="282" text-anchor="middle">10</text>
    <text x="622" y="282" text-anchor="middle">15</text>
    <text x="790" y="282" text-anchor="middle">20</text>
    <text x="82" y="264" text-anchor="end">10⁰</text>
    <text x="82" y="205" text-anchor="end">10¹</text>
    <text x="82" y="150" text-anchor="end">10²</text>
    <text x="82" y="95" text-anchor="end">10³</text>
    <text x="82" y="44" text-anchor="end">10⁴</text>
  </g>
  <text x="445" y="306" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">solver iteration</text>
  <text x="38" y="150" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 38 150)">total cost</text>
  <polyline points="90,120 126,150 162,168 198,158 268,124 356,90 445,68 534,54 622,48 710,44 790,42" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="600" y="70" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">squared loss — diverging</text>
  <polyline points="90,120 126,152 162,178 198,200 268,226 356,242 445,250 534,254 622,255 710,256 790,256" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="520" y="238" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">soft_l1 — converged</text>
  <circle cx="162" cy="172" r="5" fill="var(--accent-gold)"/>
  <text x="176" y="164" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--accent-gold)">traces separate at iteration 3</text>
</svg>

*Figure 3 — The two runs are identical up to the third iteration. That is the point at which the outlier's squared contribution starts to exceed everything else, and it is why "it ran fine for a few iterations" is not evidence that the data is sound.*

## Verification snippet

Confirm the re-run actually converged rather than just finishing: assert the reprojection RMSE dropped below threshold and that the observation count did not collapse (a "converged" solve on almost no points is not a fix).

```python
from pathlib import Path

def verify_convergence(project: Path, threshold: float = 1.0,
                       min_observations: int = 5000) -> None:
    """Assert the bundle adjustment converged on a healthy observation set."""
    import json
    rec = json.loads((project / "opensfm" / "stats" / "stats.json").read_text())
    stats = rec["reconstruction_statistics"]
    rmse = float(stats.get("reprojection_error_normalized",
                           stats.get("reprojection_error", 99.0)))
    observations = int(stats.get("observations_count", 0))

    assert rmse <= threshold, f"still diverged: RMSE {rmse:.3f} > {threshold}"
    assert observations >= min_observations, \
        f"converged on too few observations ({observations}); geometry is thin"
    print(f"converged: RMSE {rmse:.3f} over {observations} observations")
```

A pass here means the solver settled on a low, stable residual over a dense tie-point network — the two conditions that together certify a metrically sound block. Track the RMSE across runs so a regression is caught immediately rather than at delivery.

## When to escalate

Escalate when the constraint is correct but the geometry itself cannot support a solve:

- **RMSE stays high even with matched priors and a correct lens.** The tie-point network is too thin. This is a coverage problem — fix it upstream with the [flight overlap validation routine](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/), which rejects sparse blocks before reconstruction.
- **You need to tune the solver's loss function or Jacobian directly.** ODM's flags have a ceiling; the robust-loss and residual-weighting internals live in [optimizing bundle adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/).
- **The divergence is really a GCP residual problem.** If control points are fighting each other, the diagnosis belongs with GCP error distribution rather than the solver — return through [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) and audit the control network.

## Related

- [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Optimizing Bundle Adjustment with Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/optimizing-bundle-adjustment-with-python/)
- [Calculating Optimal Flight Overlap for Python Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/calculating-optimal-flight-overlap-for-python-processing/)

← [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing OpenSfM Bundle Adjustment Divergence",
  "description": "Fix diverging OpenSfM and ODM bundle adjustment by reading the reprojection RMSE, matching GPS prior weight to capture reality, setting the correct camera model, and anchoring on clean GCPs.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Read the reprojection RMSE from OpenSfM stats",
      "text": "Parse opensfm/stats/stats.json for the normalized reprojection error; a value that rises or exceeds about 1.0 normalized pixels indicates divergence."
    },
    {
      "@type": "HowToStep",
      "name": "Match the GPS prior weight to how positions were captured",
      "text": "Set --gps-accuracy near 5.0 m for standalone GNSS to stop doming, or near 0.05 m for RTK/PPK to stop drift, so the solver honours realistic camera positions."
    },
    {
      "@type": "HowToStep",
      "name": "Set the correct camera model and anchor on GCPs",
      "text": "Choose --camera-lens to match the sensor and, when a GCP file exists, force GPS so surveyed control anchors the datum rather than weak GNSS."
    },
    {
      "@type": "HowToStep",
      "name": "Verify convergence on a healthy observation set",
      "text": "Assert the reprojection RMSE dropped below threshold and the observation count did not collapse, so the solve is both stable and well supported."
    }
  ]
}
</script>
