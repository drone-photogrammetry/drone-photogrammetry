---
title: "Using Downwelling Light Sensor Data for Irradiance"
description: "Under broken cloud a panel calibration bakes the weather into the reflectance. Reading the DLS record, correcting for aircraft attitude, smoothing without erasing the signal, and knowing when to trust it."
slug: using-downwelling-light-sensor-data-for-irradiance
type: howto
breadcrumb: "Downwelling Irradiance"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Using Downwelling Light Sensor Data for Irradiance

The field looks healthy in the north half of the orthomosaic and stressed in the south. Nothing changes at the boundary on the ground — no soil type change, no irrigation zone, no management difference. What changed is that a cloud passed over halfway through the flight, and the reflectance values were calibrated from a panel photographed before take-off under full sun.

An index built from uncalibrated or panel-only reflectance under variable light is, in part, a map of the weather during the flight. The downwelling light sensor exists to remove that, and using it well is more involved than dividing by a number.

This page covers reading the record, the attitude correction that makes it usable, smoothing it without erasing what matters, and deciding when it should be trusted over the panel. It completes the calibration chain in [radiometric calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/).

## What the sensor measures, and what it does not

A downwelling light sensor is a small upward-facing spectrometer or set of filtered photodiodes on the airframe, sampling incident irradiance in the same bands as the camera, once per frame. Dividing the measured radiance by that irradiance gives a quantity proportional to reflectance, independent of how much light there was.

Two complications stop it from being a straight division.

**Attitude.** The sensor measures irradiance on *its own plane*, which tilts with the aircraft. A bank of 15° during a turn changes the cosine of the incidence angle by several percent, and at low sun angles by much more. Without an attitude correction, the irradiance record contains the flight pattern, and dividing by it stamps the flight pattern into the reflectance.

**Diffuse versus direct.** On a clear day most irradiance is direct sunlight arriving from one direction, and the cosine correction is nearly exact. Under overcast it is nearly all diffuse, arriving from the whole sky, and tilt barely matters. The correct correction is a weighted blend, and the weight depends on conditions the sensor only partly observes.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="dls-t dls-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dls-t">Aircraft attitude entering the irradiance record</title>
  <desc id="dls-d">A flight path drawn as four parallel lines with turns between them. Beneath it, the raw irradiance record shows regular dips coinciding with each turn, where the aircraft banked and the sensor plane tilted away from the sun. The attitude-corrected record is flat across the same turns, retaining only a genuine dip in the middle of the flight where a cloud passed. A note states that an uncorrected record stamps the flight pattern into the reflectance, producing stripes that follow the flight lines rather than the ground.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <path d="M100,60 L700,60 Q760,60 760,84 Q760,108 700,108 L100,108 Q40,108 40,132 Q40,156 100,156 L700,156" fill="none" stroke="var(--primary)" stroke-width="2.4"/>
  <text x="400" y="46" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--primary-700)">flight path — four lines, three turns</text>
  <line x1="100" y1="300" x2="800" y2="300" stroke="var(--border-strong)" stroke-width="1.3"/>
  <polyline points="100,220 220,218 300,254 380,220 500,216 580,252 660,218 780,216" fill="none" stroke="var(--accent-red)" stroke-width="2.6"/>
  <text x="120" y="208" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">raw — dips at every turn</text>
  <polyline points="100,238 220,236 300,238 380,236 460,262 520,264 580,240 660,236 780,234" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="440" y="290" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">attitude-corrected — one real cloud</text>
  <line x1="300" y1="200" x2="300" y2="300" stroke="var(--border)" stroke-width="1" stroke-dasharray="4 4"/>
  <line x1="580" y1="200" x2="580" y2="300" stroke="var(--border)" stroke-width="1" stroke-dasharray="4 4"/>
  <text x="430" y="342" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">An uncorrected record contains the flight, not only the sky.</text>
  <text x="430" y="368" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Dividing by it produces stripes that follow the flight lines rather than the ground.</text>
</svg>

*Figure 1 — The turns are visible in the raw record because the sensor tilted, not because the light changed.*

## Minimal reproducible solution

```python
import numpy as np


def correct_irradiance_for_attitude(raw: np.ndarray, roll_deg: np.ndarray,
                                    pitch_deg: np.ndarray, solar_zenith_deg: float,
                                    solar_azimuth_deg: float, yaw_deg: np.ndarray,
                                    *, direct_fraction: float = 0.7) -> np.ndarray:
    """Convert sensor-plane irradiance to horizontal-plane irradiance.

    The direct component follows the cosine of the angle between the sensor
    normal and the sun; the diffuse component is treated as isotropic and
    essentially unaffected by tilt. The blend weight is the direct fraction,
    which is close to 0.85 under clear sky and near 0.1 under thick overcast.
    """
    roll = np.radians(roll_deg)
    pitch = np.radians(pitch_deg)
    yaw = np.radians(yaw_deg)
    sz = np.radians(solar_zenith_deg)
    sa = np.radians(solar_azimuth_deg)

    # Sensor normal in the local horizontal frame.
    nx = np.sin(pitch) * np.cos(yaw) + np.sin(roll) * np.sin(yaw)
    ny = np.sin(pitch) * np.sin(yaw) - np.sin(roll) * np.cos(yaw)
    nz = np.cos(roll) * np.cos(pitch)

    # Unit vector toward the sun.
    sx = np.sin(sz) * np.cos(sa)
    sy = np.sin(sz) * np.sin(sa)
    sz_ = np.cos(sz)

    cos_sensor = np.clip(nx * sx + ny * sy + nz * sz_, 1e-3, 1.0)
    cos_horizontal = max(np.cos(sz), 1e-3)

    direct = direct_fraction * cos_horizontal / cos_sensor
    diffuse = (1.0 - direct_fraction)
    return raw * (direct + diffuse)
```

The clipping of `cos_sensor` at a small positive value is not cosmetic: during an aggressive turn the term can approach zero, and an unclipped division produces an irradiance spike that then divides into the reflectance and produces a bright stripe.

Estimating the direct fraction is the remaining judgement. The pragmatic approach is to derive it from the record's own variability — a clear-sky flight has a smooth, slowly varying irradiance, while an overcast one is flat and a broken-cloud one is spiky.

```python
import numpy as np


def estimate_direct_fraction(raw: np.ndarray, clear_sky_model: np.ndarray) -> float:
    """Direct fraction from how close the record sits to a clear-sky expectation.

    A flight at 90 % of the clear-sky value is mostly direct; one at 30 % is
    heavily overcast and therefore mostly diffuse. The mapping is approximate
    and is far better than assuming a constant.
    """
    ratio = float(np.median(raw / np.maximum(clear_sky_model, 1e-9)))
    return float(np.clip(1.15 * ratio - 0.15, 0.05, 0.9))
```

## Smoothing without erasing the signal

The raw record is noisy at the per-frame level, and the temptation is to smooth it heavily. That is a mistake: the whole value of the sensor is that it captures fast changes, and a filter wide enough to remove the noise also removes the cloud edge the correction exists for.

```python
import numpy as np


def smooth_irradiance(values: np.ndarray, times_s: np.ndarray,
                      *, window_s: float = 2.0) -> np.ndarray:
    """Median filter over a short time window, preserving genuine steps.

    A median over about two seconds removes single-frame noise while leaving
    a cloud edge — which crosses the field of view in a fraction of a second
    — essentially intact. A mean over the same window rounds the edge off.
    """
    out = np.empty_like(values, dtype=np.float64)
    for i, t in enumerate(times_s):
        sel = np.abs(times_s - t) <= window_s / 2
        out[i] = np.median(values[sel])
    return out
```

A median rather than a mean is the key choice. The signal being preserved is a step, and medians preserve steps while means blur them.

<svg viewBox="0 0 880 372" role="img" aria-labelledby="dlserr-t dlserr-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dlserr-t">Where a downwelling light sensor misreads, and by how much</title>
  <desc id="dlserr-d">Three rows. Aircraft attitude tilts the sensor away from horizontal, and its cosine response means a ten degree bank under a low sun can bias the reading by several per cent unless the attitude is applied as a correction. A low sun elevation magnifies every attitude error, because the cosine response is steepest there, which is why early and late flights carry the largest irradiance uncertainty. Shading by the airframe, propeller or an antenna produces brief dips that correlate with heading rather than with light, and these are visible as a periodic signature in the irradiance series.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="372" fill="var(--surface)"/>
  <rect x="60" y="56" width="760" height="74" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="94" y="84" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">aircraft attitude</text>
  <text x="94" y="108" text-anchor="start" font-size="11.5" fill="var(--text)">cosine response: a 10° bank under a low sun biases by several per cent</text>
  <rect x="60" y="142" width="760" height="74" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="94" y="170" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">low sun elevation</text>
  <text x="94" y="194" text-anchor="start" font-size="11.5" fill="var(--text)">magnifies every attitude error — early and late flights carry the most</text>
  <rect x="60" y="228" width="760" height="74" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="94" y="256" text-anchor="start" font-size="12.5" font-weight="700" fill="var(--text)">airframe shading</text>
  <text x="94" y="280" text-anchor="start" font-size="11.5" fill="var(--text)">brief dips correlated with heading, visible as a periodic signature</text>
  <text x="440" y="340" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">All three are correctable from telemetry the flight already recorded.</text>
</svg>

*Figure 3 — Three biases, each recoverable from the flight log.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| No attitude correction | Stripes following flight lines | Apply the cosine blend |
| Aggressive turns | Irradiance spikes | Clip the cosine term; consider discarding turn frames |
| Clear sky | Correction is nearly pure cosine | Direct fraction near 0.85 |
| Thick overcast | Tilt barely matters | Direct fraction near 0.1 |
| Sensor obstructed by a limb | Sudden drop, unrelated to sky | Detect as an outlier against neighbours |
| Sensor reading zero | Division by zero | Fail the frame rather than substituting |
| Record not time-aligned to frames | Wrong irradiance per frame | Match on timestamp, and verify the offset |
| Sensor and camera bands differ | Wrong band's irradiance applied | Match by centre wavelength, not by index |

The band-matching row catches people with mixed hardware. The sensor's channels and the camera's bands are usually in the same order and occasionally are not; matching by nominal centre wavelength rather than by array position removes the risk.

## Verification snippet

```python
import numpy as np


def verify_irradiance_correction(reflectance_by_frame: dict[int, float],
                                 irradiance_by_frame: dict[int, float]) -> dict:
    """Calibrated reflectance of a fixed target must not track the irradiance.

    Sample the same permanent surface in many frames taken under different
    light. If the calibration worked, its reflectance is flat; if it did not,
    reflectance correlates with irradiance, and the correlation coefficient
    says by how much.
    """
    frames = sorted(set(reflectance_by_frame) & set(irradiance_by_frame))
    r = np.array([reflectance_by_frame[f] for f in frames])
    e = np.array([irradiance_by_frame[f] for f in frames])
    if r.size < 12:
        return {"note": "too few common frames to judge"}

    corr = float(np.corrcoef(r, e)[0, 1])
    return {"frames": int(r.size), "correlation": corr,
            "reflectance_spread": float(r.max() - r.min()),
            "ok": abs(corr) < 0.3,
            "note": ("irradiance is correctly divided out" if abs(corr) < 0.3
                     else "reflectance still tracks the light — check the "
                          "attitude correction and the band matching")}
```

This is the test worth automating, because it needs nothing that a flight does not already have: any permanent surface visible in enough frames will do, and the correlation coefficient is a single interpretable number.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="corr-t corr-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="corr-t">Reflectance of a fixed target against measured irradiance</title>
  <desc id="corr-d">Two scatter plots of a permanent target's calibrated reflectance against the irradiance measured when each frame was taken. On the left, without the irradiance correction, the points lie on a rising line with a correlation of zero point eight nine, showing that reflectance still tracks the light. On the right, after correction, the points form a flat cloud with a correlation of zero point zero six and a spread of about one percent. A note states that the test needs only a permanent surface visible in enough frames.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="215" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">panel only — r = 0.89</text>
  <text x="645" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">with irradiance — r = 0.06</text>
  <line x1="80" y1="70" x2="80" y2="280" stroke="var(--border-strong)" stroke-width="1.3"/>
  <line x1="80" y1="280" x2="370" y2="280" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g fill="var(--accent-red)" opacity="0.8">
    <circle cx="110" cy="248" r="4"/><circle cx="140" cy="240" r="4"/><circle cx="168" cy="226" r="4"/>
    <circle cx="196" cy="222" r="4"/><circle cx="224" cy="204" r="4"/><circle cx="252" cy="196" r="4"/>
    <circle cx="280" cy="178" r="4"/><circle cx="308" cy="168" r="4"/><circle cx="336" cy="152" r="4"/>
  </g>
  <line x1="100" y1="254" x2="350" y2="146" stroke="var(--accent-red)" stroke-width="2" stroke-dasharray="6 4"/>
  <text x="225" y="308" text-anchor="middle" font-size="11" fill="var(--muted)">irradiance →</text>
  <line x1="490" y1="70" x2="490" y2="280" stroke="var(--border-strong)" stroke-width="1.3"/>
  <line x1="490" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.3"/>
  <g fill="var(--accent-green)" opacity="0.8">
    <circle cx="520" cy="200" r="4"/><circle cx="550" cy="196" r="4"/><circle cx="580" cy="204" r="4"/>
    <circle cx="610" cy="198" r="4"/><circle cx="640" cy="202" r="4"/><circle cx="670" cy="196" r="4"/>
    <circle cx="700" cy="203" r="4"/><circle cx="730" cy="199" r="4"/><circle cx="760" cy="201" r="4"/>
  </g>
  <line x1="510" y1="200" x2="770" y2="199" stroke="var(--accent-green)" stroke-width="2" stroke-dasharray="6 4"/>
  <text x="640" y="308" text-anchor="middle" font-size="11" fill="var(--muted)">irradiance →</text>
  <text x="430" y="352" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">A permanent surface in enough frames is all the test needs.</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">One correlation coefficient says whether the light has been divided out.</text>
</svg>

*Figure 2 — The single most informative check available on a calibrated multispectral flight.*

## When to trust the sensor over the panel

Both are measurements of the same physical quantity with different error characteristics, so the question is which to weight.

Under **stable light** the panel is more accurate: it is a direct comparison against a certified surface under the same illumination, with no attitude term and no spectral mismatch. Use the panel, and use the irradiance record only to confirm that the light really was stable.

Under **variable light** the sensor is the only option that can track the variation, so it carries the per-frame shape while the panel sets the absolute level. That combination — panel for scale, sensor for variation — is the standard treatment and is what the reflectance function in the parent page implements.

Where the two disagree systematically, the usual causes are a band mismatch or an attitude correction with the wrong direct fraction, and both are worth resolving rather than picking a winner.

## When to escalate

- **The correction makes the mosaic worse.** Check the band matching and the timestamp alignment before adjusting the physics. Applying the wrong band's irradiance is a common and confusing failure.
- **The sensor was obstructed for part of the flight.** Those frames have no usable irradiance. Interpolating across a short gap is reasonable; across several minutes it is not, and the affected area should be re-flown.
- **Index values still track cloud cover after correction.** The residual is often shadow geometry rather than irradiance — canopy self-shadowing changes with the diffuse fraction, and no radiometric correction addresses it. Flying under consistent conditions is the only reliable remedy.

## Related

- [Radiometric Calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/)
- [Applying Reflectance Panel Calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/applying-reflectance-panel-calibration-in-python/)
- [Fixing Exposure Drift Across a Multispectral Flight](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/fixing-exposure-drift-across-a-multispectral-flight/)

← [Radiometric Calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Using Downwelling Light Sensor Data for Irradiance",
  "description": "Turn a downwelling light sensor record into a per-frame irradiance a calibration can divide by: correct for aircraft attitude with a direct-diffuse blend, smooth with a median rather than a mean, match bands by wavelength, and verify with a fixed target.",
  "step": [
    {"@type": "HowToStep", "name": "Correct for attitude", "text": "The sensor measures irradiance on its own tilted plane, so an uncorrected record contains the flight pattern and dividing by it stamps that pattern into the reflectance."},
    {"@type": "HowToStep", "name": "Blend direct and diffuse components", "text": "Under clear sky the cosine correction is nearly exact; under overcast tilt barely matters. Estimate the direct fraction from how close the record sits to a clear-sky expectation."},
    {"@type": "HowToStep", "name": "Smooth with a median", "text": "The signal worth preserving is a step at a cloud edge, and medians preserve steps while means blur them."},
    {"@type": "HowToStep", "name": "Match bands by wavelength", "text": "The sensor's channels and the camera's bands are usually but not always in the same order; match on centre wavelength rather than array position."},
    {"@type": "HowToStep", "name": "Verify against a fixed target", "text": "A permanent surface's calibrated reflectance must not correlate with the measured irradiance; the correlation coefficient is a single interpretable pass or fail."}
  ]
}
</script>
