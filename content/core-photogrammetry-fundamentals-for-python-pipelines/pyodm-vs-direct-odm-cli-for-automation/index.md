---
title: "PyODM vs Direct ODM CLI for Automation"
description: "Compare driving OpenDroneMap from Python via the PyODM/NodeODM REST client versus shelling out to docker run opendronemap/odm: job control, progress, parallelism, retries, and error handling."
slug: pyodm-vs-direct-odm-cli-for-automation
type: guide
breadcrumb: "PyODM vs Direct ODM CLI"
datePublished: 2026-07-13
dateModified: 2026-07-13
---

# PyODM vs Direct ODM CLI for Automation

When you automate OpenDroneMap (ODM) from Python you have two structurally different control paths, and the choice shapes every operational property that follows: how you read progress, how you run more than one reconstruction at once, how you recover from a mid-job failure, and how much infrastructure you have to keep alive. The first path drives ODM through **PyODM**, the official Python client for a running **NodeODM** REST service — you submit an image list, receive a task handle, and poll a structured status object over HTTP. The second path treats ODM as a black-box binary and shells out to `docker run opendronemap/odm` with `subprocess`, reading an exit code and a stream of console text. Both invoke the identical reconstruction engine (OpenSfM → OpenMVS → meshing → orthophoto); what differs is the API surface around it. This page submits the *same* job both ways, then compares the two on the dimensions that actually decide a production pipeline. It is a decision-stage companion to [setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/), which builds the resumable wrapper this page's recommendation plugs into.

**Audience and prerequisites.** This guide targets Python 3.10+ on a 64-bit host running Docker Engine 24+, with 16 GB RAM for small blocks and 32–64 GB for corridor surveys. You should be comfortable with `subprocess`, blocking versus polling I/O, and the fact that ODM's heavy native dependencies live inside the container, so your host Python version never touches reconstruction. Both approaches assume the imagery has already passed an ingestion gate; if EXIF, sensor, or CRS problems reach either control path they fail identically and opaquely, which is why the diagnostic methodology in [troubleshooting ingestion and CRS failures](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/) belongs upstream of whichever driver you pick.

## Prerequisites

Install the host-side orchestration stack into a clean virtual environment. Only PyODM and Docker are strictly required to reproduce the two paths below; `tenacity` is optional but makes the retry comparison concrete rather than hand-rolled.

| Library | Minimum version | Install command | Role in the comparison |
| --- | --- | --- | --- |
| Python | 3.10 | (system / pyenv) | `match` on task status, structural typing |
| Docker Engine | 24.0 | system package manager | Runs `opendronemap/odm` and `opendronemap/nodeodm` |
| pyodm | ≥ 1.5 | `pip install "pyodm>=1.5"` | REST client for the NodeODM path |
| opendronemap/nodeodm | 3.x | `docker pull opendronemap/nodeodm:latest` | Long-lived REST service PyODM talks to |
| opendronemap/odm | 3.x | `docker pull opendronemap/odm:latest` | One-shot CLI image for the subprocess path |
| tenacity | ≥ 8.2 | `pip install "tenacity>=8.2"` | Declarative retry/backoff for the resilience section |

Confirm both images are present with `docker image inspect opendronemap/nodeodm opendronemap/odm`, and start a NodeODM instance for the REST path with `docker run -d -p 3000:3000 opendronemap/nodeodm`. The CLI path needs no long-running service — it starts and tears down a container per job.

## Conceptual architecture

The two paths diverge the moment control leaves your Python process. On the PyODM path, your code is a thin REST client: it hands an image list and an options dictionary to a NodeODM daemon that owns the task queue, spawns the reconstruction worker, and exposes a structured status endpoint. Your process can disconnect and reconnect to the same task by UUID, because the *daemon* — not your script — is the durable owner of the job. On the CLI path, your Python process is the parent of the container: it blocks (or times out) on a single `subprocess` call, the job's lifetime is bound to that call, and the only channel back is an exit code plus whatever the container wrote to stdout/stderr. Neither is universally better; they trade a persistent service and richer telemetry against a zero-infrastructure, single-binary invocation.

<svg viewBox="0 0 820 500" role="img" aria-labelledby="pvc-title pvc-desc" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:auto;max-width:800px;margin:0 auto;font-family:inherit">
  <title id="pvc-title">Two control paths from a Python pipeline into the OpenDroneMap reconstruction engine</title>
  <desc id="pvc-desc">A shared Python pipeline box at the top branches into two columns. The left column is the PyODM path: a PyODM client calls a long-lived NodeODM REST service over HTTP on port 3000, which owns a worker pool running OpenSfM, OpenMVS, and meshing, and the client polls a structured status object and downloads assets by task UUID. The right column is the direct CLI path: subprocess.run launches a one-shot docker run of the ODM image, the ODM CLI runs the same reconstruction stages inside that container, and the parent process reads an exit code and console text and then reads output files off the mounted volume. Both columns reach the same reconstruction engine; the left path keeps a persistent service and structured telemetry while the right path is a single blocking invocation.</desc>
  <rect class="svg-canvas" x="0" y="0" width="820" height="500" fill="var(--surface)"/>
  <defs>
    <marker id="pvc-head" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
    <marker id="pvc-head-g" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--accent-green)"/></marker>
  </defs>
  <!-- shared top -->
  <rect x="300" y="20" width="220" height="56" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.6"/>
  <text x="410" y="44" text-anchor="middle" font-size="14" font-weight="650" fill="var(--text)">Python pipeline</text>
  <text x="410" y="63" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">same image list + options</text>
  <!-- column headers -->
  <text x="170" y="106" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">PyODM → NodeODM (REST)</text>
  <text x="650" y="106" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">subprocess → docker CLI</text>
  <!-- branch arrows -->
  <line x1="360" y1="76" x2="200" y2="126" stroke="currentColor" stroke-width="1.6" marker-end="url(#pvc-head)"/>
  <line x1="460" y1="76" x2="620" y2="126" stroke="currentColor" stroke-width="1.6" marker-end="url(#pvc-head)"/>
  <!-- LEFT column boxes -->
  <rect x="60" y="128" width="220" height="58" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="170" y="152" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">PyODM client</text>
  <text x="170" y="171" text-anchor="middle" font-size="11.5" fill="var(--muted)">Node · create_task()</text>
  <rect x="60" y="222" width="220" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="170" y="246" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">NodeODM REST service</text>
  <text x="170" y="265" text-anchor="middle" font-size="11.5" fill="var(--muted)">HTTP :3000 · owns queue</text>
  <rect x="60" y="316" width="220" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="170" y="340" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">Worker pool</text>
  <text x="170" y="359" text-anchor="middle" font-size="11.5" fill="var(--muted)">OpenSfM → OpenMVS → mesh</text>
  <rect x="60" y="410" width="220" height="60" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="170" y="434" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">Poll status · UUID</text>
  <text x="170" y="453" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">progress % · download_assets</text>
  <!-- RIGHT column boxes -->
  <rect x="540" y="128" width="220" height="58" rx="10" fill="var(--surface)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="650" y="152" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">subprocess.run()</text>
  <text x="650" y="171" text-anchor="middle" font-size="11.5" fill="var(--muted)">docker run (one-shot)</text>
  <rect x="540" y="222" width="220" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="650" y="246" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">ODM CLI in container</text>
  <text x="650" y="265" text-anchor="middle" font-size="11.5" fill="var(--muted)">console stdout / stderr</text>
  <rect x="540" y="316" width="220" height="58" rx="10" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="650" y="340" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">Same reconstruction</text>
  <text x="650" y="359" text-anchor="middle" font-size="11.5" fill="var(--muted)">OpenSfM → OpenMVS → mesh</text>
  <rect x="540" y="410" width="220" height="60" rx="10" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="650" y="434" text-anchor="middle" font-size="13" font-weight="650" fill="var(--text)">Parse exit code</text>
  <text x="650" y="453" text-anchor="middle" font-size="11.5" fill="var(--primary-700)">read files off volume</text>
  <!-- vertical connectors LEFT -->
  <line x1="170" y1="186" x2="170" y2="220" stroke="currentColor" stroke-width="1.6" marker-end="url(#pvc-head)"/>
  <line x1="170" y1="280" x2="170" y2="314" stroke="currentColor" stroke-width="1.6" marker-end="url(#pvc-head)"/>
  <line x1="170" y1="374" x2="170" y2="408" stroke="var(--accent-green)" stroke-width="1.8" marker-end="url(#pvc-head-g)"/>
  <!-- vertical connectors RIGHT -->
  <line x1="650" y1="186" x2="650" y2="220" stroke="currentColor" stroke-width="1.6" marker-end="url(#pvc-head)"/>
  <line x1="650" y1="280" x2="650" y2="314" stroke="currentColor" stroke-width="1.6" marker-end="url(#pvc-head)"/>
  <line x1="650" y1="374" x2="650" y2="408" stroke="var(--accent-green)" stroke-width="1.8" marker-end="url(#pvc-head-g)"/>
</svg>

Each numbered step below submits an identical reconstruction — a densified survey with a DSM and a 2 cm orthophoto — first through PyODM and then through the CLI, so the differences you read in the comparison table are grounded in code you can run side by side.

## Step 1: Prepare one job specification for both drivers

Define the job once so neither path can drift from the other. The shared specification is an image list, an ODM options mapping, and an output directory. The subtle detail here is that PyODM accepts options as a Python dict with hyphenated keys, while the CLI wants the same options expanded into `--flag value` argument pairs; a single translator keeps them in lock-step and prevents the classic bug where one driver runs at `high` feature quality and the other at `medium`.

```python
from pathlib import Path

# One source of truth for the reconstruction, shared by both drivers.
JOB_OPTIONS: dict[str, object] = {
    "feature-quality": "high",
    "pc-quality": "medium",
    "dsm": True,                 # boolean flags are presence-only on the CLI
    "orthophoto-resolution": 2.0,
}

def image_list(project_dir: Path) -> list[str]:
    """Absolute paths to every JPEG in the project's images/ folder."""
    imgs = sorted(str(p) for ext in ("*.JPG", "*.jpg")
                  for p in (project_dir / "images").glob(ext))
    if not imgs:
        raise FileNotFoundError(f"No JPEGs under {project_dir / 'images'}")
    return imgs

def options_to_cli_args(options: dict[str, object]) -> list[str]:
    """Expand the shared options dict into ODM CLI argument tokens."""
    args: list[str] = []
    for key, value in options.items():
        if isinstance(value, bool):
            if value:                      # presence-only: --dsm, no value
                args.append(f"--{key}")
        else:
            args += [f"--{key}", str(value)]
    return args
```

The `options_to_cli_args` translator is the load-bearing piece: boolean options such as `--dsm` are *presence-only* flags on the CLI (you never write `--dsm true`), whereas PyODM expects `"dsm": True`. Getting this wrong silently disables the DSM on one path only, so both drivers pull from the same `JOB_OPTIONS` dict and the expansion is tested rather than duplicated by hand.

## Step 2: Submit and monitor via PyODM (NodeODM REST)

PyODM's contract is a handle-and-poll model. `Node.create_task` uploads the images and returns a `Task` whose `info()` method yields a structured object — a `TaskStatus` enum plus a floating-point `progress` percentage and a `processing_time`. Because the task lives in the NodeODM daemon, the monitor loop below can be killed and restarted against the same UUID without losing the job. This is the property that makes PyODM the natural fit for a scheduler or a web backend that must survive its own restarts.

```python
import time
import logging
from pathlib import Path
from pyodm import Node
from pyodm.types import TaskStatus

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

def run_via_pyodm(project_dir: Path, host: str = "localhost",
                  port: int = 3000, poll_s: int = 5) -> str:
    """Submit the shared job to NodeODM and poll structured status until done."""
    node = Node(host, port)
    task = node.create_task(image_list(project_dir), options=JOB_OPTIONS)
    logging.info("NodeODM task created: %s", task.uuid)

    while True:
        info = task.info()                       # one REST round-trip
        if info.status == TaskStatus.COMPLETED:
            break
        if info.status in (TaskStatus.FAILED, TaskStatus.CANCELED):
            # Server-side failure carries a human-readable message.
            raise RuntimeError(f"NodeODM task {info.status.name}: {info.last_error}")
        logging.info("status=%s progress=%.1f%%", info.status.name, info.progress)
        time.sleep(poll_s)

    out = project_dir / "odm_assets"
    task.download_assets(str(out))               # pulls the asset archive
    logging.info("Assets downloaded to %s", out)
    return task.uuid
```

The `info.progress` value is the feature the CLI path cannot cheaply match: it is a real percentage the daemon computes from the stage it is executing, so a dashboard can show a moving bar rather than a spinner. Note also that `download_assets` retrieves a structured archive by UUID — you never touch the container filesystem directly. For long jobs on a shared node, gate submission behind the daemon health check and reconnect logic covered in the [OpenDroneMap setup workflow](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/) rather than assuming the service is always reachable.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="pyo-t pyo-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pyo-t">Where the job boundary sits in each driver</title>
  <desc id="pyo-d">Two deployment sketches. In the PyODM sketch, the orchestrator holds a network client that speaks to a NodeODM service over HTTP; the service owns the queue, the working directory and the process, so the orchestrator can crash and reconnect to the same task by its identifier. In the direct CLI sketch, the orchestrator owns a subprocess directly; the working directory is local and the process is a child, so if the orchestrator dies the job dies with it and there is no identifier to reconnect to. A note contrasts the two failure behaviours.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="py-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <text x="215" y="36" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--primary-700)">PyODM → NodeODM</text>
  <rect x="60" y="56" width="310" height="60" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="215" y="82" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">orchestrator process</text>
  <text x="215" y="102" text-anchor="middle" font-size="11.5" fill="var(--text)">holds only a task id</text>
  <line x1="215" y1="116" x2="215" y2="142" stroke="currentColor" stroke-width="1.6" marker-end="url(#py-a)"/>
  <text x="228" y="136" text-anchor="start" font-size="11" fill="var(--text-soft)">HTTP</text>
  <rect x="60" y="146" width="310" height="104" rx="9" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.7"/>
  <text x="215" y="174" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">NodeODM service</text>
  <text x="215" y="196" text-anchor="middle" font-size="11.5" fill="var(--text)">owns the queue</text>
  <text x="215" y="216" text-anchor="middle" font-size="11.5" fill="var(--text)">owns the working directory</text>
  <text x="215" y="236" text-anchor="middle" font-size="11.5" fill="var(--text)">owns the process lifetime</text>
  <rect x="60" y="278" width="310" height="72" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="215" y="306" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--accent-green)">orchestrator restart is survivable</text>
  <text x="215" y="328" text-anchor="middle" font-size="11.5" fill="var(--text)">reconnect by task id, keep the run</text>
  <text x="645" y="36" text-anchor="middle" font-size="13.5" font-weight="700" fill="var(--accent-violet)">Direct ODM CLI</text>
  <rect x="490" y="56" width="310" height="60" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
  <text x="645" y="82" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">orchestrator process</text>
  <text x="645" y="102" text-anchor="middle" font-size="11.5" fill="var(--text)">holds the child pid</text>
  <line x1="645" y1="116" x2="645" y2="142" stroke="currentColor" stroke-width="1.6" marker-end="url(#py-a)"/>
  <text x="658" y="136" text-anchor="start" font-size="11" fill="var(--text-soft)">fork/exec</text>
  <rect x="490" y="146" width="310" height="104" rx="9" fill="var(--surface-2)" stroke="var(--accent-violet)" stroke-width="1.7"/>
  <text x="645" y="174" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">odm subprocess</text>
  <text x="645" y="196" text-anchor="middle" font-size="11.5" fill="var(--text)">local working directory</text>
  <text x="645" y="216" text-anchor="middle" font-size="11.5" fill="var(--text)">stdout is the only progress signal</text>
  <text x="645" y="236" text-anchor="middle" font-size="11.5" fill="var(--text)">child of the orchestrator</text>
  <rect x="490" y="278" width="310" height="72" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="645" y="306" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--accent-gold)">orchestrator restart loses the job</text>
  <text x="645" y="328" text-anchor="middle" font-size="11.5" fill="var(--text)">no id to reconnect to; re-run from scratch</text>
  <text x="430" y="382" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Everything else about the two paths is equivalent — the same engine, the same options. This is the difference that decides.</text>
</svg>

*Figure 2 — The two drivers differ in one structural way: who owns the running job. On a laptop that is a detail; on a queue that restarts deployments it is the whole decision.*

## Step 3: Submit and monitor via the direct ODM CLI (subprocess)

The CLI path collapses submission and monitoring into a single blocking call. You build the `docker run` argument vector, mount a `datasets` directory so the container can read `images/` and write results back to the host, and inspect the returned `CompletedProcess`. There is no task handle and no progress endpoint — the process either returns `0` with the outputs on the mounted volume, or a non-zero code with the diagnosis buried in the console tail.

```python
import subprocess
import logging
from pathlib import Path

ODM_IMAGE = "opendronemap/odm:3.5.4"    # pin the tag for reproducibility

def run_via_cli(datasets_dir: Path, project_name: str,
                timeout_s: int = 86_400) -> Path:
    """Run the identical job as a one-shot docker container via subprocess."""
    cmd = [
        "docker", "run", "--rm",
        "--memory=24g", "--memory-swap=24g",     # equal values disable swap
        "-v", f"{datasets_dir}:/datasets",
        ODM_IMAGE,
        "--project-path", "/datasets", project_name,
        *options_to_cli_args(JOB_OPTIONS),        # same options as PyODM
    ]
    logging.info("exec: %s", " ".join(cmd))
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_s)
    except subprocess.TimeoutExpired:
        logging.error("ODM exceeded %d s; container terminated.", timeout_s)
        raise

    if proc.returncode != 0:
        # 137 = OOM kill, 1 = pipeline/alignment failure, 139 = native segfault.
        tail = proc.stderr[-1500:] or proc.stdout[-1500:]
        logging.error("ODM exit %d\n%s", proc.returncode, tail)
        raise RuntimeError(f"ODM CLI failed with exit code {proc.returncode}")

    ortho = datasets_dir / project_name / "odm_orthophoto" / "odm_orthophoto.tif"
    logging.info("ODM CLI completed; orthophoto at %s", ortho)
    return ortho
```

The whole telemetry story here is the exit code and the console text, which is why decoding those codes is a skill in itself — a `137` is the kernel OOM killer, a `1` is a pipeline failure such as bundle-adjustment divergence, and the two demand opposite fixes. The dedicated walkthroughs for [resolving ODM exit code 1 and 137](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/resolving-odm-exit-code-1-and-137-oom/) and [fixing OpenSfM bundle adjustment divergence](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/fixing-opensfm-bundle-adjustment-divergence/) are the CLI path's substitute for a structured error object.

## Step 4: Add retries and parallelism to each path

Resilience looks different on each path. On PyODM you retry the *submission* — a busy node returns a queue error — and let the daemon own the running job, so a retry never restarts a reconstruction that is already progressing. On the CLI you retry the *whole container*, because the job and the call are the same thing; that makes CLI retries simpler to reason about but far more expensive, since a failure on hour eleven restarts from zero unless you checkpoint. Parallelism inverts the same asymmetry: NodeODM (or a ClusterODM front end) queues and schedules concurrent tasks for you, whereas concurrent CLI jobs are just multiple `subprocess` calls you must throttle yourself so you do not oversubscribe RAM.

```python
import concurrent.futures as cf
from pathlib import Path
from tenacity import retry, stop_after_attempt, wait_exponential

@retry(stop=stop_after_attempt(3),
       wait=wait_exponential(multiplier=30, max=300))
def submit_pyodm_with_retry(project_dir: Path) -> str:
    """Retry only the submission; the daemon owns the running task."""
    return run_via_pyodm(project_dir)

def run_cli_blocks_parallel(datasets_dir: Path, names: list[str],
                            max_parallel: int = 2) -> list[Path]:
    """Throttle concurrent CLI containers so total RAM stays bounded."""
    with cf.ThreadPoolExecutor(max_workers=max_parallel) as pool:
        futures = {pool.submit(run_via_cli, datasets_dir, n): n for n in names}
        return [f.result() for f in cf.as_completed(futures)]
```

The `max_parallel` cap is not optional on the CLI path: two `--pc-quality high` containers on a 32 GB host will race each other into the OOM killer. NodeODM makes the same guarantee by refusing to start a queued task until the running one frees resources, which is the operational reason teams running many jobs gravitate to the REST path even though the CLI is simpler for a single reconstruction.

<svg viewBox="0 0 840 380" role="img" aria-labelledby="rty-t rty-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rty-t">Which failures are worth retrying, and which are not</title>
  <desc id="rty-d">A triage chart splitting job failures into three classes. Transient failures — a connection reset, a service still starting, a temporary disk-full — are retried with exponential backoff and usually succeed. Resource failures — an out-of-memory kill reported as exit 137 — are retried only after reducing the submodel size, because an identical retry will fail identically. Deterministic failures — an invalid option, a malformed control file, imagery that cannot align — are never retried, because the input has to change first. Each class carries the signal that identifies it.</desc>
  <rect class="svg-canvas" x="0" y="0" width="840" height="380" fill="var(--surface)"/>
  <rect x="40" y="60" width="240" height="230" rx="10" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.7"/>
  <text x="160" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">Transient</text>
  <text x="160" y="122" text-anchor="middle" font-size="11.5" fill="var(--text)">connection reset</text>
  <text x="160" y="142" text-anchor="middle" font-size="11.5" fill="var(--text)">service still starting</text>
  <text x="160" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">transient disk-full</text>
  <text x="160" y="200" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">retry with backoff</text>
  <text x="160" y="224" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">2s, 4s, 8s, 16s — cap at 5</text>
  <text x="160" y="258" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">usually succeeds unchanged</text>
  <rect x="300" y="60" width="240" height="230" rx="10" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.7"/>
  <text x="420" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-gold)">Resource</text>
  <text x="420" y="122" text-anchor="middle" font-size="11.5" fill="var(--text)">exit 137 / SIGKILL</text>
  <text x="420" y="142" text-anchor="middle" font-size="11.5" fill="var(--text)">container memory limit</text>
  <text x="420" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">host swap thrash</text>
  <text x="420" y="200" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">retry only after shrinking</text>
  <text x="420" y="224" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">lower --split, then resubmit</text>
  <text x="420" y="258" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">an identical retry fails identically</text>
  <rect x="560" y="60" width="240" height="230" rx="10" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.7"/>
  <text x="680" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">Deterministic</text>
  <text x="680" y="122" text-anchor="middle" font-size="11.5" fill="var(--text)">unknown option</text>
  <text x="680" y="142" text-anchor="middle" font-size="11.5" fill="var(--text)">malformed gcp_list.txt</text>
  <text x="680" y="162" text-anchor="middle" font-size="11.5" fill="var(--text)">imagery cannot align</text>
  <text x="680" y="200" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">never retry</text>
  <text x="680" y="224" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">fail loudly, surface the log</text>
  <text x="680" y="258" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">the input must change first</text>
  <text x="420" y="330" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">A retry policy that does not classify is a slower way to reach the same failure.</text>
  <text x="420" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Blind retries on the right-hand column are how a five-minute error becomes an overnight one.</text>
</svg>

*Figure 3 — Both drivers need retries; neither can classify a failure for you. The exit code and the last log line are enough to place a failure in one of these three columns, and that placement is the whole policy.*

## Comparison table

Every dimension below flows from the one architectural difference: PyODM talks to a durable service that owns the job, while the CLI makes your process the transient owner of a container.

| Dimension | PyODM (NodeODM REST) | Direct ODM CLI (subprocess) |
| --- | --- | --- |
| Job control | Handle + UUID; reconnect after client restart | Bound to one blocking `subprocess` call |
| Progress / status | Structured `TaskStatus` + numeric `progress` % | Exit code + free-text console scraping |
| Parallel jobs | Node/ClusterODM queues and schedules for you | Manual `ThreadPoolExecutor` throttling required |
| Artifact retrieval | `download_assets()` archive by UUID | Read files off the mounted host volume |
| Error handling | `last_error` message on the status object | Decode exit codes 137 / 1 / 139 from stderr |
| Retries | Retry submission; daemon keeps the running job | Retry the whole container from scratch |
| Ops complexity | Must run and monitor a long-lived NodeODM service | Zero standing infrastructure; one image |
| Best fit | Schedulers, web backends, many concurrent jobs | Cron jobs, CI, single reproducible reconstructions |

## Parameter deep-dive

These are the knobs that most change the behavior of each driver. They are orthogonal to ODM's own reconstruction flags (`--feature-quality`, `--pc-quality`), which are shared by both paths through `JOB_OPTIONS`.

| Parameter | Applies to | Default | Valid range | Effect |
| --- | --- | --- | --- | --- |
| `poll_s` | PyODM | `5` | `1`–`60` | Seconds between status polls; lower gives a smoother bar but more REST traffic. |
| `port` | PyODM | `3000` | `1`–`65535` | NodeODM listen port; must match the `docker run -p` publish. |
| `timeout_s` | CLI | `86_400` | `> 0` | Hard wall-clock cap; a corridor block at `ultra` can legitimately need a full day. |
| `--memory` / `--memory-swap` | CLI | host default | ≤ host RAM | Equal values disable swap so an OOM fails fast instead of thrashing. |
| `max_parallel` | CLI | `2` | `1`–N | Concurrent containers; set from `RAM / per-job peak`, not core count. |
| `stop_after_attempt` | Both | `3` | `1`–`10` | Submission (PyODM) or whole-job (CLI) retry ceiling. |

## Verification and output inspection

Regardless of driver, never trust an exit status alone — assert that the reconstruction actually produced a readable, georeferenced orthophoto with a plausible size. The check below is driver-agnostic: PyODM's `download_assets` and the CLI's mounted volume both land an `odm_orthophoto.tif` you can open and interrogate.

```python
from pathlib import Path
from osgeo import gdal

gdal.UseExceptions()

def verify_orthophoto(ortho: Path, min_bytes: int = 1_000_000) -> None:
    """Assert the orthophoto exists, is non-trivial, and carries a projection."""
    assert ortho.exists(), f"missing orthophoto: {ortho}"
    assert ortho.stat().st_size >= min_bytes, "orthophoto suspiciously small"

    ds = gdal.Open(str(ortho))
    assert ds is not None, "orthophoto is unreadable / corrupt"
    assert ds.GetProjection(), "orthophoto has no CRS — reconstruction lost georeferencing"
    gt = ds.GetGeoTransform()
    assert gt and abs(gt[1]) > 0, "degenerate geotransform"
    print(f"verified {ortho.name}: {ds.RasterXSize}x{ds.RasterYSize} px")
    ds = None
```

The `GetProjection()` assertion is the one that catches a job which "succeeded" but lost its coordinate reference system — a failure that surfaces identically no matter which driver ran it, and that the [ingestion and CRS troubleshooting](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/) methodology traces back to its upstream cause.

## Troubleshooting

**PyODM raises `NodeConnectionError` the moment I call `create_task`.**
The NodeODM daemon is not reachable at the host and port you passed to `Node()`. This is the standing-service tax the CLI path avoids entirely. Confirm the container is running and the port is published with `docker run -d -p 3000:3000 opendronemap/nodeodm`, and that no firewall blocks it. For unattended pipelines, health-check the endpoint before submission and wrap `create_task` in the bounded retry from Step 4.

**The CLI job exits 137 but the same images finish fine through PyODM.**
Your `docker run` used a lower `--memory` cap than the NodeODM container was granted, so dense matching hit the kernel OOM killer on the CLI path only. The reconstruction engine is identical; only the memory budget differed. Raise `--memory`/`--memory-swap` to match, lower `--pc-quality`, or split the block, as detailed in [resolving ODM exit code 1 and 137](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/resolving-odm-exit-code-1-and-137-oom/).

**I need a live progress bar and the CLI only gives me a spinner.**
The CLI writes stage banners to stdout but exposes no numeric progress, so a true percentage bar is a PyODM feature, not a CLI one. If you must stay on the CLI, stream stdout line by line and map the known stage banners (`OpenSfM`, `OpenMVS`, `odm_meshing`, `odm_orthophoto`) to coarse checkpoints — but accept that it is an approximation of the `info.progress` value the REST path gives you for free.

**Running four CLI reconstructions at once thrashes the machine to a halt.**
Concurrent `subprocess` containers do not coordinate memory, so four `high`-quality jobs oversubscribe RAM and swap. Cap concurrency with the `ThreadPoolExecutor(max_workers=...)` throttle from Step 4, sized from `total RAM / per-job peak`. This is exactly the scheduling NodeODM (or ClusterODM) performs automatically, which is why the REST path scales to many jobs with less bespoke code.

**A client restart orphaned my running CLI job but PyODM survived.**
On the CLI, the job's lifetime is bound to the `subprocess` call, so killing the parent kills the container. On PyODM the daemon owns the task, so you reconnect with `Node(host, port)` and re-attach by UUID. If durability across restarts matters, that asymmetry alone is the deciding factor in favor of the REST path.

**Both drivers "succeed" but the orthophoto opens with no CRS.**
Neither driver invented this failure — the reconstruction lost its georeference because the inputs carried malformed or ambiguous coordinate metadata. Run the `verify_orthophoto` assertion after every job and treat a missing projection as a hard failure, then follow the [ingestion and CRS troubleshooting](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/) tree to the offending stage.

## Related

- [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [Troubleshooting Ingestion and CRS Failures](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/troubleshooting-ingestion-and-crs-failures/)
- [Resolving ODM Exit Code 1 and 137 (Out of Memory)](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/resolving-odm-exit-code-1-and-137-oom/)
- [Fixing OpenSfM Bundle Adjustment Divergence](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/fixing-opensfm-bundle-adjustment-divergence/)
- [Structuring Drone Imagery for Batch Processing](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/structuring-drone-imagery-for-batch-processing/)

← [Core Photogrammetry Fundamentals for Python Pipelines](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "PyODM vs Direct ODM CLI for Automation",
  "description": "Submit the same OpenDroneMap reconstruction through PyODM's NodeODM REST client and through a direct docker run subprocess, then compare job control, progress, parallelism, retries, and error handling.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Prepare one job specification for both drivers",
      "text": "Define the image list and an ODM options dict once, and translate booleans into presence-only CLI flags so both drivers run the identical job."
    },
    {
      "@type": "HowToStep",
      "name": "Submit and monitor via PyODM (NodeODM REST)",
      "text": "Create a task on a running NodeODM instance, poll the structured TaskStatus and numeric progress, and download assets by UUID."
    },
    {
      "@type": "HowToStep",
      "name": "Submit and monitor via the direct ODM CLI (subprocess)",
      "text": "Build a docker run argument vector with memory caps, block on subprocess.run with a timeout, and decode the exit code and console tail."
    },
    {
      "@type": "HowToStep",
      "name": "Add retries and parallelism to each path",
      "text": "Retry only submission on PyODM while the daemon owns the running job; retry the whole container and throttle concurrency manually on the CLI."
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
      "name": "PyODM raises NodeConnectionError the moment I call create_task. Why?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The NodeODM daemon is not reachable at the host and port passed to Node(). Confirm the container is running with docker run -d -p 3000:3000 opendronemap/nodeodm, check the firewall, and wrap create_task in a bounded retry after a health check."
      }
    },
    {
      "@type": "Question",
      "name": "The CLI job exits 137 but the same images finish fine through PyODM.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "The docker run used a lower --memory cap than the NodeODM container was granted, so dense matching hit the OOM killer on the CLI path only. Raise --memory and --memory-swap to match, lower --pc-quality, or split the block."
      }
    },
    {
      "@type": "Question",
      "name": "I need a live progress bar and the CLI only gives me a spinner.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "A true percentage bar is a PyODM feature via info.progress. On the CLI you can only stream stdout and map stage banners such as OpenSfM and OpenMVS to coarse checkpoints, which approximates but does not equal the REST progress value."
      }
    },
    {
      "@type": "Question",
      "name": "Running four CLI reconstructions at once thrashes the machine to a halt.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Concurrent subprocess containers do not coordinate memory. Cap concurrency with a ThreadPoolExecutor sized from total RAM divided by per-job peak, which is the scheduling NodeODM performs automatically."
      }
    },
    {
      "@type": "Question",
      "name": "A client restart orphaned my running CLI job but PyODM survived.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "On the CLI the job lifetime is bound to the subprocess call, so killing the parent kills the container. On PyODM the daemon owns the task, so you reconnect with Node(host, port) and re-attach by UUID."
      }
    },
    {
      "@type": "Question",
      "name": "Both drivers succeed but the orthophoto opens with no CRS.",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Neither driver caused it; the reconstruction lost its georeference because the inputs carried malformed or ambiguous coordinate metadata. Assert GetProjection() after every job and trace the cause with the ingestion and CRS troubleshooting tree."
      }
    }
  ]
}
</script>
