---
title: "Orchestrating Photogrammetry Jobs with Python Schedulers"
description: "Run a fleet of reconstruction jobs unattended: model the pipeline as a dependency graph, size the queue from memory rather than cores, make every stage resumable, and keep the state that survives a restart."
slug: orchestrating-photogrammetry-jobs-with-python-schedulers
type: topic
breadcrumb: "Job Orchestration"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Orchestrating Photogrammetry Jobs with Python Schedulers

A single survey is a script. Forty surveys a week, on shared hardware, with reruns and partial failures and a deadline attached to each one, is a scheduling problem — and the scripts that worked beautifully for the single case fail in a specific, predictable way at fleet scale: two jobs start dense matching at the same moment, the host swaps, both are killed, and the queue helpfully restarts them together. This page builds the orchestration layer that prevents that. It covers modelling a reconstruction as a dependency graph, admitting jobs by memory rather than by core count, making every stage resumable so a restart costs minutes instead of hours, and keeping the run state somewhere that survives the orchestrator itself.

Everything here sits above the reconstruction engine rather than inside it. The engine invocation is the one described in [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/), and the driver choice — a long-running service or a subprocess per job — is the one weighed in [PyODM vs direct ODM CLI for automation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/pyodm-vs-direct-odm-cli-for-automation/). What changes at fleet scale is not how a job runs but what decides when it runs and what happens when it does not finish.

**Audience and prerequisites.** Python 3.10+, comfort with subprocesses and a task queue of some kind, and a working single-survey pipeline. No specific scheduler is assumed: the patterns here are expressed in the standard library and map onto Celery, RQ, Prefect, Airflow, or a systemd timer and a database table, because the hard parts are the same in all of them.

## Prerequisites

| Library | Minimum version | Install command | Role |
| --- | --- | --- | --- |
| `psutil` | ≥ 5.9 | `pip install "psutil>=5.9"` | Memory and CPU introspection for admission control |
| `filelock` | ≥ 3.13 | `pip install "filelock>=3.13"` | Cross-process mutual exclusion on a project directory |
| `pydantic` | ≥ 2.6 | `pip install "pydantic>=2.6"` | Validating the job specification before it is queued |
| `tenacity` | ≥ 8.2 | `pip install "tenacity>=8.2"` | Backoff policy for the transient failure class |
| SQLite | bundled | — | Durable run state; any database will do, but one is required |

The dependency worth arguing about is the last one. Run state held in a Python dictionary disappears with the process, and an orchestrator that cannot answer "what was running when I died?" cannot safely restart anything — it either re-runs finished work or abandons unfinished work, and both are worse than the crash.

## Conceptual architecture

A reconstruction is not one task; it is a chain of stages with different resource profiles. Ingestion is I/O-bound and cheap. Feature extraction is CPU-bound and parallel. Dense matching is memory-bound and hostile to concurrency. Export is I/O-bound again. Scheduling them as a single opaque unit means the whole job is sized for its worst stage, so the cheap stages hold a dense-matching-sized reservation while doing almost nothing.

Modelling the pipeline as a graph of stages, each declaring its own resource class, lets the scheduler interleave: several jobs can extract features concurrently while exactly one is in dense matching, and the export of a finished job can proceed alongside both.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="orc-t orc-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="orc-t">Stages, resource classes, and how many may run at once</title>
  <desc id="orc-d">A four-stage pipeline drawn left to right — ingest, features, dense matching, export — with each stage annotated by its resource class and its concurrency limit. Ingest and export are input-output bound and may run many at once. Feature extraction is processor bound and is limited by physical cores. Dense matching is memory bound and is limited to one or two concurrent jobs regardless of how many cores are free. Below, three jobs are shown interleaved in time: job A in dense matching while job B extracts features and job C exports, so the memory-bound resource is never contended.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="or2-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <g>
    <rect x="40" y="50" width="170" height="70" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="125" y="78" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">ingest</text>
    <text x="125" y="100" text-anchor="middle" font-size="11.5" fill="var(--text)">I/O · many at once</text>
    <rect x="240" y="50" width="170" height="70" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="325" y="78" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">features</text>
    <text x="325" y="100" text-anchor="middle" font-size="11.5" fill="var(--text)">CPU · = physical cores</text>
    <rect x="440" y="50" width="170" height="70" rx="9" fill="var(--primary-050)" stroke="var(--accent-red)" stroke-width="1.7"/>
    <text x="525" y="78" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">dense matching</text>
    <text x="525" y="100" text-anchor="middle" font-size="11.5" fill="var(--text)">memory · 1–2 only</text>
    <rect x="640" y="50" width="170" height="70" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="725" y="78" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">export</text>
    <text x="725" y="100" text-anchor="middle" font-size="11.5" fill="var(--text)">I/O · many at once</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#or2-a)">
    <line x1="214" y1="85" x2="236" y2="85"/>
    <line x1="414" y1="85" x2="436" y2="85"/>
    <line x1="614" y1="85" x2="636" y2="85"/>
  </g>
  <text x="430" y="168" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">three jobs interleaved on one host</text>
  <g font-size="12" font-weight="650" fill="var(--text)">
    <text x="90" y="216" text-anchor="end">job A</text>
    <text x="90" y="262" text-anchor="end">job B</text>
    <text x="90" y="308" text-anchor="end">job C</text>
  </g>
  <rect x="110" y="200" width="330" height="22" rx="4" fill="var(--accent-red)" opacity="0.85"/>
  <text x="275" y="216" text-anchor="middle" font-size="11" font-weight="700" fill="var(--on-accent)">dense matching</text>
  <rect x="110" y="246" width="200" height="22" rx="4" fill="var(--primary)" opacity="0.85"/>
  <text x="210" y="262" text-anchor="middle" font-size="11" font-weight="700" fill="var(--on-accent)">features</text>
  <rect x="320" y="246" width="120" height="22" rx="4" fill="var(--border-strong)"/>
  <text x="380" y="262" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text)">waiting</text>
  <rect x="110" y="292" width="160" height="22" rx="4" fill="var(--accent-green)" opacity="0.85"/>
  <text x="190" y="308" text-anchor="middle" font-size="11" font-weight="700" fill="var(--on-accent)">export</text>
  <line x1="440" y1="190" x2="440" y2="326" stroke="var(--accent-red)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <text x="452" y="340" text-anchor="start" font-size="11.5" font-weight="650" fill="var(--accent-red)">B enters dense matching only when A leaves it</text>
  <text x="430" y="378" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">One scarce resource, one queue for it. Everything else runs freely.</text>
</svg>

*Figure 1 — Scheduling by stage rather than by job. The memory-bound stage gets its own narrow gate; the rest of the pipeline is not throttled to match it.*

## Step 1: Describe a job as validated data, not arguments

The first thing a scheduler needs is a job specification it can store, hash, compare and re-submit. Passing a bag of keyword arguments through a queue works until the day two versions of the caller disagree about a default, at which point two jobs that look identical produce different outputs.

```python
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class ReconstructionJob(BaseModel):
    """Everything needed to reproduce one run, and nothing else."""

    project: str = Field(min_length=1)
    images_dir: Path
    gcp_file: Path | None = None
    target_epsg: int
    ortho_resolution_cm: float = Field(gt=0, le=100)
    split: int = Field(default=500, ge=50)
    engine_digest: str            # pinned image, never a floating tag
    priority: Literal["normal", "urgent"] = "normal"

    @field_validator("images_dir")
    @classmethod
    def _must_exist(cls, v: Path) -> Path:
        if not v.is_dir():
            raise ValueError(f"images_dir does not exist: {v}")
        if not any(v.iterdir()):
            raise ValueError(f"images_dir is empty: {v}")
        return v

    def fingerprint(self) -> str:
        """Stable identity for deduplication and cache lookup."""
        import hashlib
        payload = self.model_dump_json(exclude={"priority"}).encode()
        return hashlib.sha256(payload).hexdigest()[:16]
```

Two details earn their keep. Validation happens at submission, so a job with a missing image directory is rejected in milliseconds by the process that has the context to explain it, rather than an hour later by a worker that does not. And `fingerprint()` deliberately excludes `priority`, so re-submitting the same work at a higher priority is recognised as the same work rather than queued twice.

## Step 2: Admit jobs by memory, not by worker slot

Most task queues size their pool in workers. That is the wrong unit for photogrammetry, because a worker's memory footprint varies by two orders of magnitude across stages and by an order of magnitude across datasets. A pool of four workers is safe for four small jobs and fatal for four large ones.

The fix is admission control against a measured budget: before a memory-bound stage starts, ask whether its estimated footprint fits in what is actually free, minus a reserve the operating system keeps for itself.

```python
import psutil
from filelock import FileLock, Timeout


class MemoryGate:
    """A host-wide gate for memory-bound stages.

    The lock file makes this work across processes — a per-process semaphore
    would let two independent workers each believe they were alone.
    """

    def __init__(self, lock_path: str, reserve_gb: float = 4.0):
        self.lock = FileLock(lock_path)
        self.reserve_gb = reserve_gb

    def acquire(self, need_gb: float, timeout_s: float = 3600) -> bool:
        try:
            self.lock.acquire(timeout=timeout_s)
        except Timeout:
            return False
        free_gb = psutil.virtual_memory().available / (1024 ** 3)
        if free_gb - self.reserve_gb < need_gb:
            self.lock.release()
            return False
        return True

    def release(self) -> None:
        if self.lock.is_locked:
            self.lock.release()
```

The estimate for `need_gb` should be measured rather than guessed, and it scales with the dataset. A serviceable model is linear in image count at a fixed resolution — measure two points on your own hardware and interpolate — refreshed whenever the engine version or the default quality settings change.

## Step 3: Make every stage resumable

A job that must restart from zero after any failure is a job whose expected cost rises sharply with its length, because the probability of *some* interruption over eight hours is not small. Resumability turns that into a probability of losing one stage.

The reconstruction engine already leaves stage markers on disk, as described in the [OpenDroneMap setup](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) guide. The orchestrator's job is to read them rather than to keep its own parallel notion of progress, because only the filesystem survives the orchestrator crashing.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="res-t res-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="res-t">Restart cost with and without stage markers</title>
  <desc id="res-d">Two timelines for the same eight-hour job interrupted six hours in. Without resumability, the restart begins at zero and the total elapsed time is fourteen hours. With stage markers, the restart resumes at the last completed stage boundary and the total elapsed time is under seven hours. Beneath, a note explains that the difference is not the failure rate but the cost per failure, and that the marker check is a directory listing rather than a computation.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="430" y="44" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">no resumability — restart from zero</text>
  <rect x="60" y="62" width="440" height="26" rx="4" fill="var(--primary)" opacity="0.6"/>
  <text x="280" y="80" text-anchor="middle" font-size="11" font-weight="700" fill="var(--on-accent)">6 h of work</text>
  <circle cx="500" cy="75" r="6" fill="var(--accent-red)"/>
  <rect x="60" y="98" width="590" height="26" rx="4" fill="var(--primary)" opacity="0.9"/>
  <text x="355" y="116" text-anchor="middle" font-size="11" font-weight="700" fill="var(--on-accent)">8 h, from the beginning</text>
  <text x="660" y="116" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">14 h total</text>
  <text x="430" y="176" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">stage markers — resume at the boundary</text>
  <rect x="60" y="194" width="440" height="26" rx="4" fill="var(--primary)" opacity="0.6"/>
  <text x="280" y="212" text-anchor="middle" font-size="11" font-weight="700" fill="var(--on-accent)">6 h of work</text>
  <circle cx="500" cy="207" r="6" fill="var(--accent-red)"/>
  <rect x="440" y="230" width="150" height="26" rx="4" fill="var(--accent-green)" opacity="0.9"/>
  <text x="515" y="248" text-anchor="middle" font-size="11" font-weight="700" fill="var(--on-accent)">resume</text>
  <text x="600" y="248" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">6.8 h total</text>
  <line x1="440" y1="186" x2="440" y2="264" stroke="var(--accent-green)" stroke-width="1.6" stroke-dasharray="5 4"/>
  <text x="430" y="150" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">the last completed stage boundary</text>
  <text x="430" y="316" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Resumability does not reduce how often jobs fail. It reduces what a failure costs.</text>
  <text x="430" y="342" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The check is a directory listing — cheap enough to run before every attempt, including the first.</text>
</svg>

*Figure 2 — The same interruption, twice. Reading stage markers before starting turns a total loss into the cost of one stage, and the check itself is a filesystem call.*

```python
from pathlib import Path

# Ordered stages and the directory each one leaves behind on success.
STAGE_MARKERS = [
    ("dataset", "images.json"),
    ("opensfm", "opensfm/reconstruction.json"),
    ("openmvs", "opensfm/undistorted/openmvs/scene_dense.ply"),
    ("odm_filterpoints", "odm_filterpoints/point_cloud.ply"),
    ("odm_meshing", "odm_meshing/odm_mesh.ply"),
    ("mvs_texturing", "odm_texturing/odm_textured_model_geo.obj"),
    ("odm_georeferencing", "odm_georeferencing/odm_georeferenced_model.laz"),
    ("odm_orthophoto", "odm_orthophoto/odm_orthophoto.tif"),
]


def resume_stage(project_dir: Path) -> str | None:
    """Name the earliest stage whose output is missing, or None if complete."""
    for stage, marker in STAGE_MARKERS:
        if not (project_dir / marker).exists():
            return stage
    return None
```

One caveat: a marker proves a stage *wrote* something, not that it wrote something valid. A run killed mid-write can leave a truncated file that satisfies `exists()`. For the markers that matter — the georeferenced model, the orthophoto — verify openability rather than existence, which for a raster is one `rasterio.open` and for a point cloud one header read.

## Step 4: Keep run state where a restart can find it

The last piece is durable state. A table with one row per job, updated at each transition, answers the three questions a restarting orchestrator needs: what was running, what finished, and what has been retried too many times already.

```python
import sqlite3
from contextlib import closing

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
  fingerprint   TEXT PRIMARY KEY,
  project       TEXT NOT NULL,
  state         TEXT NOT NULL,          -- queued | running | done | failed
  stage         TEXT,                   -- last stage entered
  attempts      INTEGER NOT NULL DEFAULT 0,
  worker        TEXT,                   -- host:pid that claimed it
  heartbeat_ts  REAL,                   -- updated while running
  last_error    TEXT
);
"""


def claim_next(db: str, worker: str, stale_after_s: float = 900.0) -> str | None:
    """Atomically claim a queued job, or one whose worker stopped reporting."""
    with closing(sqlite3.connect(db, isolation_level="IMMEDIATE")) as con:
        con.executescript(SCHEMA)
        row = con.execute(
            """
            SELECT fingerprint FROM runs
             WHERE state = 'queued'
                OR (state = 'running'
                    AND heartbeat_ts < strftime('%s','now') - ?)
             ORDER BY attempts ASC, rowid ASC LIMIT 1
            """,
            (stale_after_s,),
        ).fetchone()
        if row is None:
            return None
        con.execute(
            """UPDATE runs
                  SET state='running', worker=?, attempts=attempts+1,
                      heartbeat_ts=strftime('%s','now')
                WHERE fingerprint=?""",
            (worker, row[0]),
        )
        con.commit()
        return row[0]
```

The heartbeat is what makes this safe. A worker that dies without updating its row leaves the job in `running` forever unless something can decide the claim has gone stale; the timestamp lets another worker reclaim it after a grace period, and the `attempts` counter stops that from becoming an infinite loop. The transition rules that decide *whether* a reclaim is safe are the subject of [retrying failed photogrammetry jobs idempotently](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/retrying-failed-photogrammetry-jobs-idempotently/).

<svg viewBox="0 0 860 380" role="img" aria-labelledby="st2-t st2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="st2-t">Job state transitions, including the reclaim path</title>
  <desc id="st2-d">A state machine with four states. A validated job enters queued. A worker claim moves it to running and increments its attempt counter. Successful completion moves it to done. A failure moves it either back to queued, if attempts remain and the failure class permits a retry, or to failed. A separate dashed path shows a stale claim: a job left in running by a dead worker returns to queued once its heartbeat has not been updated for the grace period, which is the transition that lets a fleet recover without human intervention.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <defs>
    <marker id="s2-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="s2-b" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-gold)"/></marker>
  </defs>
  <rect x="50" y="150" width="170" height="66" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="135" y="182" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">queued</text>
  <text x="135" y="202" text-anchor="middle" font-size="11.5" fill="var(--text)">validated, waiting</text>
  <line x1="224" y1="183" x2="326" y2="183" stroke="currentColor" stroke-width="1.6" marker-end="url(#s2-a)"/>
  <text x="275" y="172" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text-soft)">claim</text>
  <rect x="330" y="150" width="170" height="66" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="415" y="182" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">running</text>
  <text x="415" y="202" text-anchor="middle" font-size="11.5" fill="var(--text)">heartbeat every 60 s</text>
  <line x1="504" y1="168" x2="606" y2="122" stroke="currentColor" stroke-width="1.6" marker-end="url(#s2-a)"/>
  <text x="556" y="126" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-green)">complete</text>
  <rect x="610" y="76" width="170" height="66" rx="10" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="695" y="108" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">done</text>
  <text x="695" y="128" text-anchor="middle" font-size="11.5" fill="var(--text)">outputs verified</text>
  <line x1="504" y1="198" x2="606" y2="244" stroke="currentColor" stroke-width="1.6" marker-end="url(#s2-a)"/>
  <text x="556" y="248" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-red)">exhausted</text>
  <rect x="610" y="224" width="170" height="66" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="695" y="256" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">failed</text>
  <text x="695" y="276" text-anchor="middle" font-size="11.5" fill="var(--text)">needs a human</text>
  <path d="M415,220 V300 H135 V222" fill="none" stroke="currentColor" stroke-width="1.6" marker-end="url(#s2-a)"/>
  <text x="275" y="318" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text-soft)">retryable failure, attempts remain</text>
  <path d="M415,146 V70 H135 V146" fill="none" stroke="var(--accent-gold)" stroke-width="1.6" stroke-dasharray="6 4" marker-end="url(#s2-b)"/>
  <text x="275" y="60" text-anchor="middle" font-size="11" font-weight="700" fill="var(--accent-gold)">stale heartbeat — worker died</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The dashed path is the one that lets an unattended fleet recover from a host reboot without anyone noticing.</text>
</svg>

*Figure 3 — Four states and two ways back to the queue. The heartbeat path is what distinguishes a fleet that heals itself from one that quietly stops making progress.*

## Parameter deep-dive

| Parameter | Type | Default | Range | Effect |
| --- | --- | --- | --- | --- |
| `reserve_gb` | float | 4.0 | 2–8 | Memory the gate never allocates, so the OS and page cache survive |
| `need_gb` | float | measured | 6–40 | Estimated footprint of the memory-bound stage for this dataset |
| `stale_after_s` | float | 900 | 300–3600 | Heartbeat age after which another worker may reclaim a job |
| `heartbeat_interval_s` | float | 60 | 15–120 | How often a running worker updates its row; must be ≪ `stale_after_s` |
| `max_attempts` | int | 3 | 2–5 | Attempts before a job is parked as `failed` |
| `cpu_stage_slots` | int | physical cores | 2–64 | Concurrency for the CPU-bound stage only |
| `memory_stage_slots` | int | 1 | 1–2 | Concurrency for the memory-bound stage, regardless of cores |
| `claim_timeout_s` | float | 3600 | 600–14400 | How long a worker waits at the memory gate before giving up cleanly |

The relationship between `heartbeat_interval_s` and `stale_after_s` is the one to get right. A ratio below about five invites a healthy but briefly-stalled worker to have its job stolen and run twice; a ratio above about thirty means a dead host holds a job for a quarter of an hour before anyone notices.

## Verification and output inspection

An orchestrator is verified by killing it. The properties worth asserting are that no job is lost, none is run twice concurrently, and the queue drains.

```python
import sqlite3
from contextlib import closing


def assert_queue_invariants(db: str) -> None:
    """Properties that must hold at any moment, checkable in one pass."""
    with closing(sqlite3.connect(db)) as con:
        # 1. No two workers hold the same job.
        dup = con.execute(
            "SELECT fingerprint, COUNT(DISTINCT worker) c FROM runs "
            "WHERE state='running' GROUP BY fingerprint HAVING c > 1"
        ).fetchall()
        assert not dup, f"job claimed by multiple workers: {dup}"

        # 2. Nothing is running without a recent heartbeat.
        stale = con.execute(
            "SELECT fingerprint FROM runs WHERE state='running' "
            "AND heartbeat_ts < strftime('%s','now') - 1800"
        ).fetchall()
        assert not stale, f"running with a stale heartbeat: {stale}"

        # 3. Attempts never exceed the configured ceiling.
        over = con.execute("SELECT fingerprint FROM runs WHERE attempts > 3").fetchall()
        assert not over, f"retried past max_attempts: {over}"

        # 4. Every done job has an orthophoto that opens.
        import rasterio
        for (proj,) in con.execute("SELECT project FROM runs WHERE state='done'"):
            with rasterio.open(f"{proj}/odm_orthophoto/odm_orthophoto.tif") as ds:
                assert ds.count >= 1 and ds.crs is not None
```

Run that after a deliberate `SIGKILL` of a worker mid-job, and again after the fleet has drained the resulting backlog. An orchestrator that passes both is one that can be left alone over a weekend.

## Troubleshooting

**Two workers processed the same project and the outputs are interleaved.**
The claim was not atomic. `sqlite3.connect(..., isolation_level="IMMEDIATE")` takes a write lock at the start of the transaction, which is what makes the select-then-update pair safe; the default deferred mode allows two readers to see the same queued row. On a client-server database, the equivalent is `SELECT ... FOR UPDATE SKIP LOCKED`.

**Jobs sit in `running` forever after a host reboot.**
Nothing reclaims stale claims. Either the heartbeat is not being written during long stages, or `stale_after_s` is longer than anyone waits before intervening manually. Write the heartbeat from a background thread rather than between stages — a dense-matching stage can run for hours without returning to the orchestrator's control flow.

**The memory gate is held by a job that finished.**
The lock was not released on the exception path. Wrap the gate in a context manager, or use `try/finally`; a worker killed by the OOM killer releases the file lock automatically only because the process died, and a worker that raises and continues does not.

**Everything queues behind one enormous survey.**
Ordering by `attempts ASC, rowid ASC` is fair but not priority-aware, and a job that needs 38 GB will block the memory gate whenever it reaches the front. Give the memory gate a size-aware policy: allow a small job to pass a waiting large one when the large one could not start anyway. Without that, a single oversized dataset starves the fleet.

**Retries make the failure worse.**
The failure was not transient. Classify before retrying, as described in [retrying failed photogrammetry jobs idempotently](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/retrying-failed-photogrammetry-jobs-idempotently/); an out-of-memory kill retried unchanged consumes hours to fail identically.

**The `fingerprint` changed and everything re-ran.**
A field was added to the job model, or a default moved. Fingerprints are stable only across a stable schema, so version the model and treat a schema change as a deliberate cache invalidation rather than an accident.

## Related

- [Setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [PyODM vs direct ODM CLI for automation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/pyodm-vs-direct-odm-cli-for-automation/)
- [Structuring drone imagery for batch processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)
- [Retrying failed photogrammetry jobs idempotently](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/retrying-failed-photogrammetry-jobs-idempotently/)
- [Writing a manifest-driven batch runner for ODM](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/writing-a-manifest-driven-batch-runner-for-odm/)

← [Core Photogrammetry Fundamentals](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Orchestrating Photogrammetry Jobs with Python Schedulers",
  "description": "Model a reconstruction pipeline as staged tasks, admit jobs by measured memory rather than worker slots, make every stage resumable from filesystem markers, and hold run state durably so a restart recovers.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Describe a job as validated data",
      "text": "Define the job as a validated model with a stable fingerprint so submissions are checked immediately and duplicate work is recognised rather than queued twice."
    },
    {
      "@type": "HowToStep",
      "name": "Admit jobs by memory rather than worker slot",
      "text": "Gate memory-bound stages behind a host-wide file lock that compares the measured free memory, less a reserve, against the estimated footprint of the stage."
    },
    {
      "@type": "HowToStep",
      "name": "Make every stage resumable",
      "text": "Determine the resume point by checking the reconstruction engine's own stage markers on disk, verifying openability rather than mere existence for the outputs that matter."
    },
    {
      "@type": "HowToStep",
      "name": "Keep run state durably",
      "text": "Store one row per job with state, stage, attempts, worker and heartbeat, and claim work in an immediate transaction so two workers cannot take the same job."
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
      "name": "Two workers processed the same project and the outputs are interleaved.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The claim was not atomic. Use an immediate transaction so the write lock is taken at the start, which makes the select-then-update pair safe; on a client-server database use SELECT ... FOR UPDATE SKIP LOCKED."
      }
    },
    {
      "@type": "Question",
      "name": "Jobs sit in running forever after a host reboot.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Nothing reclaims stale claims. Write the heartbeat from a background thread so it continues during long stages, and set the stale threshold shorter than anyone would wait before intervening."
      }
    },
    {
      "@type": "Question",
      "name": "The memory gate is held by a job that already finished.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The lock was not released on the exception path. Wrap the gate in a context manager or a try/finally block so a raising worker always releases it."
      }
    },
    {
      "@type": "Question",
      "name": "Everything queues behind one enormous survey.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The queue order is fair but not size-aware. Let a small job pass a waiting large one when the large one could not start anyway, otherwise a single oversized dataset starves the fleet."
      }
    },
    {
      "@type": "Question",
      "name": "Retries make the failure worse.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The failure was not transient. Classify failures before retrying: an out-of-memory kill retried unchanged consumes hours to fail in exactly the same way."
      }
    },
    {
      "@type": "Question",
      "name": "The job fingerprint changed and everything re-ran.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A field was added to the job model or a default moved. Fingerprints are stable only across a stable schema, so version the model and treat a schema change as a deliberate cache invalidation."
      }
    }
  ]
}
</script>
