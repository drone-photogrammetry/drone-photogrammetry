---
title: "Deciding When Radiometric Calibration Is Worth It"
description: "A decision procedure with four questions and a measurable test, so a programme commits to a workflow on evidence rather than on orthodoxy or on what the last job did."
slug: deciding-when-radiometric-calibration-is-worth-it
type: howto
breadcrumb: "Is Calibration Worth It"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Deciding When Radiometric Calibration Is Worth It

A new multispectral programme has to decide whether to calibrate before it flies, because the decision is not reversible after the fact — the panel images either exist or they do not. It is usually made by whoever has the strongest opinion, and the opinions divide along lines that have little to do with the work being done.

There is a better procedure: four questions with concrete answers, and one measurement that settles the remaining doubt. This page sets it out, as the operational companion to [calibrated vs uncalibrated multispectral workflows](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/calibrated-vs-uncalibrated-multispectral-workflows/).

## The four questions

**Will any two flights be compared?** If the deliverable is ever a change, a trend or a time series, calibration is required. If every deliverable is a single map read on its own, it is not.

**Will values be compared against anything external?** A published threshold, another operator's data, a laboratory measurement. If so, calibration is necessary — though, as the parent page notes, rarely sufficient, because band centres differ between sensors.

**Will the flights be under stable light?** A programme flying only in settled conditions within an hour of solar noon has already removed much of what calibration corrects. One flying whenever the client asks, under whatever sky, has not.

**Will the panel be captured reliably?** A partially calibrated archive is harder to use than either a complete one or none, so this is a question about process rather than intent.

<svg viewBox="0 0 860 440" role="img" aria-labelledby="dec-t dec-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="dec-t">Decision procedure for committing to a calibration workflow</title>
  <desc id="dec-d">A decision tree with four questions. Asking whether any two flights will be compared leads, on yes, straight to the calibrated workflow. On no, asking whether values will be compared against anything external leads, on yes, to calibrated. On no, asking whether the flights will be under stable light leads, on no, to calibrated. On yes, the uncalibrated workflow is adequate, with a note that the panel should be captured anyway because the decision is reversible only in that direction.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="440" fill="var(--surface)"/>
  <defs>
    <marker id="dec-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <g fill="none" stroke="currentColor" stroke-width="1.6" opacity="0.5" marker-end="url(#dec-arrow)">
    <path d="M290,78 L290,112"/>
    <path d="M290,166 L290,200"/>
    <path d="M290,254 L290,288"/>
    <path d="M500,52 L596,52"/>
    <path d="M500,140 L596,140"/>
    <path d="M500,228 L596,228"/>
  </g>
  <rect x="80" y="28" width="420" height="50" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="290" y="58" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">will any two flights be compared?</text>
  <rect x="80" y="116" width="420" height="50" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="290" y="146" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">compared against external values?</text>
  <rect x="80" y="204" width="420" height="50" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="290" y="234" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">flights always under stable light?</text>
  <rect x="80" y="292" width="420" height="64" rx="9" fill="var(--accent-green)" opacity="0.2" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="290" y="318" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">uncalibrated is adequate</text>
  <text x="290" y="340" text-anchor="middle" font-size="11" fill="var(--muted)">capture the panel anyway</text>
  <rect x="600" y="28" width="220" height="48" rx="9" fill="var(--primary)" opacity="0.22" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="710" y="58" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">calibrated — required</text>
  <rect x="600" y="116" width="220" height="48" rx="9" fill="var(--primary)" opacity="0.22" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="710" y="146" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">calibrated — necessary</text>
  <rect x="600" y="204" width="220" height="48" rx="9" fill="var(--primary)" opacity="0.22" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="710" y="234" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">calibrated — strongly</text>
  <g font-size="11" font-weight="700" fill="var(--text-soft)">
    <text x="540" y="44" text-anchor="middle">yes</text>
    <text x="540" y="132" text-anchor="middle">yes</text>
    <text x="540" y="220" text-anchor="middle">no</text>
    <text x="302" y="100" text-anchor="start">no</text>
    <text x="302" y="188" text-anchor="start">no</text>
    <text x="302" y="276" text-anchor="start">yes</text>
  </g>
  <text x="430" y="400" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">One branch reaches the uncalibrated answer, and even it captures the panel.</text>
  <text x="430" y="424" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Because the processing decision is reversible and the capture decision is not.</text>
</svg>

*Figure 1 — Four questions, one of which most programmes answer "yes" to immediately.*

## Minimal reproducible solution

Where the answers leave genuine doubt — typically a programme doing within-flight ranking under mostly stable light — the doubt is measurable on a single pilot flight processed both ways.

```python
import numpy as np
from scipy.stats import spearmanr


def pilot_decision(uncal_by_plot: dict[str, float],
                   cal_by_plot: dict[str, float],
                   *, rank_threshold: float = 0.95,
                   top_agreement_threshold: float = 0.85) -> dict:
    """Decide from one pilot flight whether calibration changes any decision.

    The test is deliberately about decisions rather than values. Calibration
    changes every number by construction; what matters is whether it changes
    which plots a reader would act on.
    """
    plots = sorted(set(uncal_by_plot) & set(cal_by_plot))
    if len(plots) < 12:
        return {"verdict": "inconclusive", "note": "need at least 12 common plots"}

    u = np.array([uncal_by_plot[p] for p in plots])
    c = np.array([cal_by_plot[p] for p in plots])
    rho = float(spearmanr(u, c).statistic)

    k = max(len(plots) // 5, 1)
    top_u = set(np.array(plots)[np.argsort(-u)][:k])
    top_c = set(np.array(plots)[np.argsort(-c)][:k])
    agreement = len(top_u & top_c) / k

    changes = rho < rank_threshold or agreement < top_agreement_threshold
    return {
        "plots": len(plots), "rank_correlation": rho,
        "top_quintile_agreement": float(agreement),
        "verdict": "calibrate" if changes else "uncalibrated is sufficient here",
        "note": ("calibration reorders the plots a reader would act on"
                 if changes else
                 "calibration changes values but not decisions on this flight"),
    }
```

Running this on one flight is an afternoon's work and replaces an argument that otherwise recurs at every planning meeting. It is worth repeating once per season, because the answer depends on the crop stage as much as on the method.

<svg viewBox="0 0 880 310" role="img" aria-labelledby="calworth-t calworth-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="calworth-t">When the calibration effort pays and when it does not</title>
  <desc id="calworth-d">Two columns. The pays column lists any deliverable compared across dates, any threshold expressed as an absolute index value, work feeding a model trained on calibrated data, and any programme where a client may later ask for a time series. The does not pay column lists single-flight scouting where the answer is which area to walk to, work where the deliverable is a visual map rather than a number, a one-off survey with no successor, and cases where the panel and irradiance data would in any case be unusable because of the conditions flown.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">the effort pays</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">comparison across dates</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">an absolute index threshold</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">feeding a model trained on calibrated data</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">a programme that may want a time series</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">it does not</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">single-flight scouting</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">a visual map rather than a number</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">a one-off with no successor</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">conditions that make the references unusable anyway</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The decision is cheap to make and expensive to revisit, because uncalibrated flights cannot be fixed later.</text>
</svg>

*Figure 3 — Decide before the flight; the data cannot be calibrated afterwards.*

## Edge-case matrix

| Situation | Answer |
| --- | --- |
| Single-map scouting, stable light | Uncalibrated is adequate; capture the panel |
| Any time series | Calibrate |
| Trial with statistical analysis | Calibrate |
| Research to be published | Calibrate, and record everything |
| Contractor flying for several clients | Calibrate; you cannot know the later use |
| Flights whenever the client asks | Calibrate; the light will vary |
| Sensor without a panel option | Uncalibrated; state the limitation clearly |
| Programme already uncalibrated for a season | Start calibrated now, overlap, document the step |

The contractor row is the one most often got wrong. Data flown for a client becomes their archive, and a contractor has no visibility of what it will be compared against in two years. Calibrating by default is the only defensible position when the future use is unknown.

## What the decision commits you to

Choosing the calibrated workflow is a commitment to a process rather than to a piece of software, and it is worth being explicit about what that process is so it can be audited.

Every flight captures panel images before and after, under illumination representative of the flight, with a check that neither is shadowed or saturated. The panel's certificate values are stored once per panel and referenced rather than retyped. The downwelling record is checked for obstruction. And a permanent ground target is flown over on every survey, giving a continuous independent check that the whole chain is working.

```python
def calibration_readiness(flight: dict) -> list[str]:
    """Pre-flight checks for a calibrated workflow, run before take-off."""
    problems = []
    if not flight.get("panel_id"):
        problems.append("no panel assigned to this flight")
    if flight.get("panel_certificate_age_years", 0) > 3:
        problems.append("panel certificate is over three years old")
    if not flight.get("dls_present"):
        problems.append("no downwelling sensor and the sky is variable")
    if not flight.get("permanent_target_in_plan"):
        problems.append("flight plan does not cover the permanent target")
    if flight.get("exposure_mode") != "manual":
        problems.append("auto-exposure is enabled on a radiometric capture")
    return problems
```

Running that as a checklist item rather than a processing-time discovery is what keeps the archive complete, which is the property the whole workflow depends on.

## Verification snippet

```python
import numpy as np


def revisit_decision(target_by_flight: dict[str, float],
                     decisions_changed: list[bool]) -> dict:
    """Re-examine the choice after a season, using what actually happened."""
    values = np.array(list(target_by_flight.values()), dtype=float)
    spread = float(values.max() - values.min()) if values.size > 1 else 0.0
    changed = sum(decisions_changed)

    if spread > 0.05:
        verdict = ("the permanent target moved by more than a crop change would — "
                   "an uncalibrated series here is not interpretable")
    elif changed:
        verdict = f"calibration changed the acted-on set on {changed} flights"
    else:
        verdict = "no flight this season needed the calibrated product"
    return {"flights": int(values.size), "target_spread": spread,
            "flights_where_it_mattered": changed, "verdict": verdict}
```

Revisiting the decision with a season's evidence is more useful than making it perfectly at the start. A programme that finds calibration never changed an action has learned something worth acting on; one that finds it changed the answer three times has justified the whole apparatus.

<svg viewBox="158 23 537 354" role="img" aria-labelledby="pil-t pil-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pil-t">Plot rankings with and without calibration on a pilot flight</title>
  <desc id="pil-d">Two ranked lists of twenty plots connected by lines showing how each plot's rank changes between the uncalibrated and calibrated products. Most lines are nearly horizontal, indicating unchanged rank. Three plots near the middle of the ranking cross substantially, moving by four to six places. The top four plots are identical in both lists. A note records a rank correlation of zero point ninety-seven and full agreement in the top quintile, so calibration changed values without changing the plots a reader would act on.</desc>
  <rect class="svg-canvas" x="158" y="23" width="537" height="354" fill="var(--surface)"/>
  <text x="230" y="52" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">uncalibrated rank</text>
  <text x="630" y="52" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">calibrated rank</text>
  <g stroke="var(--border-strong)" stroke-width="1.6" opacity="0.6">
    <line x1="280" y1="80" x2="580" y2="80"/>
    <line x1="280" y1="104" x2="580" y2="104"/>
    <line x1="280" y1="128" x2="580" y2="128"/>
    <line x1="280" y1="152" x2="580" y2="152"/>
    <line x1="280" y1="176" x2="580" y2="200"/>
    <line x1="280" y1="200" x2="580" y2="248"/>
    <line x1="280" y1="224" x2="580" y2="176"/>
    <line x1="280" y1="248" x2="580" y2="224"/>
    <line x1="280" y1="272" x2="580" y2="272"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="280" cy="80" r="5"/><circle cx="280" cy="104" r="5"/>
    <circle cx="280" cy="128" r="5"/><circle cx="280" cy="152" r="5"/>
  </g>
  <g fill="var(--accent-green)">
    <circle cx="580" cy="80" r="5"/><circle cx="580" cy="104" r="5"/>
    <circle cx="580" cy="128" r="5"/><circle cx="580" cy="152" r="5"/>
  </g>
  <g fill="var(--accent-red)">
    <circle cx="280" cy="176" r="5"/><circle cx="280" cy="200" r="5"/><circle cx="280" cy="224" r="5"/>
    <circle cx="580" cy="176" r="5"/><circle cx="580" cy="200" r="5"/><circle cx="580" cy="248" r="5"/>
  </g>
  <text x="430" y="304" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">top quintile identical · rank correlation 0.97</text>
  <text x="430" y="330" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Calibration changed every value and none of the decisions, on this flight.</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which is a measurable answer rather than a position.</text>
</svg>

*Figure 2 — The pilot test, read as a change in decisions rather than a change in numbers.*

## Writing the decision down

A decision that lives in somebody's head is one that will be re-made differently by the next person. The output of this procedure should be a short document stored with the programme, and three sections cover it.

**What was decided, and when.** The workflow chosen, the date, and who made the call. A year later, the most common question is why the first four flights of a season differ from the rest, and this answers it.

**The evidence.** The pilot result, with its rank correlation and top-quintile agreement, and the answers to the four questions. Evidence makes the decision reviewable rather than defensible only by authority.

**What would change it.** A statement of the conditions under which the choice should be revisited: a new crop, a change of client, a move to time-series deliverables, or a season in which calibration changed an action. Writing the trigger down is what makes the review actually happen.

```python
from datetime import date


def decision_record(workflow: str, pilot: dict, answers: dict,
                    *, decided_by: str) -> dict:
    """The record that makes a workflow decision reviewable later."""
    return {"workflow": workflow, "decided_on": date.today().isoformat(),
            "decided_by": decided_by, "pilot_result": pilot,
            "question_answers": answers,
            "revisit_if": ["new crop or client",
                           "deliverables become a time series",
                           "calibration changes an action in any flight",
                           "the permanent target moves by more than 0.05"]}
```

The `revisit_if` list is the part that earns its place. Most programmes never revisit the decision at all, and the ones that do usually do so after a problem rather than before.

## When to escalate

- **The answer differs between crops or stages.** It will. Run the pilot once per crop and record the result rather than generalising from one trial.
- **A client insists on calibration for work that does not need it.** Provide it; the cost is small and the argument is not worth having. Provide the pilot result too, so the decision is informed.
- **The programme cannot capture the panel reliably.** That is a process problem with a process fix. Until it is fixed, a consistently uncalibrated archive is more useful than a patchy calibrated one.

## Related

- [Calibrated vs Uncalibrated Multispectral Workflows](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/calibrated-vs-uncalibrated-multispectral-workflows/)
- [Comparing Index Values Across Flights and Sensors](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/calibrated-vs-uncalibrated-multispectral-workflows/comparing-index-values-across-flights-and-sensors/)
- [Applying Reflectance Panel Calibration in Python](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/radiometric-calibration-in-python/applying-reflectance-panel-calibration-in-python/)

← [Calibrated vs Uncalibrated Multispectral Workflows](https://www.dronephotogrammetry.org/multispectral-thermal-and-index-mapping-pipelines/calibrated-vs-uncalibrated-multispectral-workflows/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Deciding When Radiometric Calibration Is Worth It",
  "description": "Commit a multispectral programme to a workflow using four concrete questions and a pilot test that measures whether calibration changes decisions rather than values.",
  "step": [
    {"@type": "HowToStep", "name": "Ask whether any two flights will be compared", "text": "If the deliverable is ever a change, a trend or a time series, calibration is required; a single map read on its own does not need it."},
    {"@type": "HowToStep", "name": "Ask about external comparisons and light stability", "text": "Published thresholds need calibration, and a programme flying under whatever sky the client's schedule allows needs it too."},
    {"@type": "HowToStep", "name": "Run a pilot flight both ways", "text": "Compare the plot ordering, not the values: calibration changes every number by construction, and what matters is whether it changes which plots a reader would act on."},
    {"@type": "HowToStep", "name": "Capture the panel regardless", "text": "The processing decision can be revisited at any time; the capture decision cannot, because an uncalibrated archive can never be calibrated afterwards."},
    {"@type": "HowToStep", "name": "Revisit the decision with a season's evidence", "text": "Count the flights on which calibration changed the acted-on set, and check that a permanent target's index stayed stable."}
  ]
}
</script>
