---
title: "Choosing Between NodeODM Workers and Local Runs"
description: "A processing service with a queue and a job API, or a container invoked directly. What each costs in latency, observability and failure handling, and which fits a given fleet."
slug: choosing-between-nodeodm-workers-and-local-runs
type: howto
breadcrumb: "NodeODM vs Local"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Choosing Between NodeODM Workers and Local Runs

Two architectures process the same survey with the same engine and produce the same outputs. One runs a long-lived service that accepts jobs over HTTP, queues them and reports progress; the other invokes a container per job and watches the exit code. They differ in almost everything except the result.

The choice is usually made by whichever was set up first, and it is worth making deliberately, because switching later means rewriting the orchestration layer. This page sets out what each costs and where each fits, extending the interface comparison in [pyODM vs direct ODM CLI for automation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/pyodm-vs-direct-odm-cli-for-automation/).

## What each architecture actually is

**A processing service** is a long-running container exposing a job API. A client uploads imagery, receives a task id, polls for progress and downloads results. It owns its own queue, reports percentage progress, and survives the client disconnecting.

**A direct run** launches a container per job with the imagery bind-mounted, waits for it to exit, and reads the results from a mounted directory. There is no upload, no queue and no progress beyond the log.

The differences that matter are not about the engine. They are about where the queue lives, whether the imagery moves, and what happens when something fails.

<svg viewBox="0 0 860 420" role="img" aria-labelledby="node-t node-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="node-t">Data flow for a processing service against a direct container run</title>
  <desc id="node-d">Two pipelines. In the service architecture, the orchestrator uploads imagery over HTTP to a long-running node, which queues the task, processes it and serves the results back for download; the imagery crosses the network twice. In the direct architecture, the orchestrator launches a container with the imagery bind-mounted in place and the output written straight to shared storage, so the imagery never moves. A note records that on a four hundred gigabyte survey the upload and download alone are over an hour on a one gigabit link.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="420" fill="var(--surface)"/>
  <defs>
    <marker id="node-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto-start-reverse">
      <path d="M1.5,1.5 L8.5,5 L1.5,8.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </marker>
  </defs>
  <text x="60" y="52" font-size="12.5" font-weight="700" fill="var(--primary-700)">processing service — imagery crosses the network</text>
  <g fill="none" stroke="currentColor" stroke-width="1.6" opacity="0.5" marker-end="url(#node-arrow)">
    <path d="M226,96 L266,96"/>
    <path d="M446,96 L486,96"/>
    <path d="M666,96 L706,96"/>
  </g>
  <rect x="60" y="70" width="166" height="52" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="143" y="102" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">orchestrator</text>
  <rect x="266" y="70" width="180" height="52" rx="8" fill="var(--accent-gold)" opacity="0.25" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="356" y="96" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">upload 400 GB</text>
  <text x="356" y="114" text-anchor="middle" font-size="10.5" fill="var(--accent-red)">≈ 55 min at 1 Gbit</text>
  <rect x="486" y="70" width="180" height="52" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="576" y="102" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">node queue + process</text>
  <rect x="706" y="70" width="114" height="52" rx="8" fill="var(--accent-gold)" opacity="0.25" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="763" y="102" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">download</text>
  <text x="60" y="222" font-size="12.5" font-weight="700" fill="var(--accent-green)">direct run — imagery stays where it is</text>
  <g fill="none" stroke="currentColor" stroke-width="1.6" opacity="0.5" marker-end="url(#node-arrow)">
    <path d="M226,266 L266,266"/>
    <path d="M556,266 L596,266"/>
  </g>
  <rect x="60" y="240" width="166" height="52" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="143" y="272" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">orchestrator</text>
  <rect x="266" y="240" width="290" height="52" rx="8" fill="var(--accent-green)" opacity="0.24" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="411" y="266" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">container, imagery bind-mounted</text>
  <text x="411" y="284" text-anchor="middle" font-size="10.5" fill="var(--accent-green)">no transfer at all</text>
  <rect x="596" y="240" width="224" height="52" rx="8" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.3"/>
  <text x="708" y="272" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--text)">output on shared storage</text>
  <text x="430" y="356" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">The engine and the results are identical; the hour of transfer is not.</text>
  <text x="430" y="384" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Which makes the choice mostly about where the data already lives.</text>
</svg>

*Figure 1 — Where the survey goes, which is the difference that decides most deployments.*

## Minimal reproducible solution

A single interface over both keeps the decision reversible, which is worth more than picking correctly the first time.

```python
from abc import ABC, abstractmethod
from pathlib import Path


class Backend(ABC):
    """One interface, so the architecture choice is a configuration value."""

    @abstractmethod
    def submit(self, survey_dir: str, output_dir: str, options: dict) -> str: ...

    @abstractmethod
    def poll(self, job_id: str) -> dict: ...


class ServiceBackend(Backend):
    """Submits to a long-running processing node over HTTP."""

    def __init__(self, host: str, port: int = 3000):
        from pyodm import Node
        self._node = Node(host, port)
        self._tasks: dict[str, object] = {}

    def submit(self, survey_dir: str, output_dir: str, options: dict) -> str:
        images = sorted(str(p) for p in Path(survey_dir).glob("*.[jJ][pP][gG]"))
        task = self._node.create_task(images, options)
        self._tasks[task.uuid] = (task, output_dir)
        return task.uuid

    def poll(self, job_id: str) -> dict:
        task, output_dir = self._tasks[job_id]
        info = task.info()
        if str(info.status).endswith("COMPLETED"):
            task.download_assets(output_dir)
        return {"status": str(info.status), "progress": info.progress,
                "message": getattr(info, "last_error", "")}


class DirectBackend(Backend):
    """Launches a container per job with the imagery mounted in place."""

    def __init__(self, image: str):
        import docker
        self._client = docker.from_env()
        self._image = image
        self._containers: dict[str, object] = {}

    def submit(self, survey_dir: str, output_dir: str, options: dict) -> str:
        import docker
        args = []
        for key, value in options.items():
            args += [f"--{key}", str(value)]
        container = self._client.containers.run(
            self._image, command=["--project-path", "/data", "job", *args],
            mounts=[docker.types.Mount("/data/job/images", str(Path(survey_dir).resolve()),
                                       type="bind", read_only=True),
                    docker.types.Mount("/data/job/odm_orthophoto",
                                       str(Path(output_dir).resolve()), type="bind")],
            detach=True)
        self._containers[container.id] = container
        return container.id

    def poll(self, job_id: str) -> dict:
        container = self._containers[job_id]
        container.reload()
        state = container.attrs["State"]
        return {"status": state["Status"],
                "progress": None,                    # no progress without log parsing
                "message": state.get("Error", "")}
```

The asymmetry in `poll` is the honest part: a service reports a percentage and a direct run does not, unless somebody parses the engine's log output. That is the single largest operational difference between the two.

<svg viewBox="0 0 880 310" role="img" aria-labelledby="nodelocal-t nodelocal-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="nodelocal-t">A NodeODM worker compared with a direct local run</title>
  <desc id="nodelocal-d">Two columns. The NodeODM worker column notes a queue and task lifecycle managed for you, progress and logs retrievable over an API, natural horizontal scaling by adding nodes, and the cost of an extra service to deploy and monitor. The local run column notes direct control over every parameter and intermediate file, no network hop for a multi-gigabyte dataset, simpler debugging because the failure is on the machine you are sitting at, and the need to build queueing, retries and progress reporting yourself.</desc>
  <rect class="svg-canvas" x="0" y="0" width="880" height="310" fill="var(--surface)"/>
  <rect x="50" y="56" width="370" height="198" rx="10" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="235" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">a NodeODM worker</text>
  <text x="80" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">queue and task lifecycle managed</text>
  <text x="80" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">progress and logs over an API</text>
  <text x="80" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">scales by adding nodes</text>
  <text x="80" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">an extra service to run and monitor</text>
  <rect x="460" y="56" width="370" height="198" rx="10" fill="var(--accent-red)" opacity="0.20" stroke="var(--accent-red)" stroke-width="1.8"/>
  <text x="645" y="92" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">a direct local run</text>
  <text x="490" y="128" text-anchor="start" font-size="11.5" fill="var(--text)">every parameter and intermediate to hand</text>
  <text x="490" y="158" text-anchor="start" font-size="11.5" fill="var(--text)">no network hop for the dataset</text>
  <text x="490" y="188" text-anchor="start" font-size="11.5" fill="var(--text)">the failure is on the machine you are at</text>
  <text x="490" y="218" text-anchor="start" font-size="11.5" fill="var(--text)">queueing and retries are yours to build</text>
  <text x="440" y="288" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">One machine processing one survey at a time rarely justifies the service; a fleet always does.</text>
</svg>

*Figure 3 — The crossover is fleet size, not preference.*

## Edge-case matrix

| Consideration | Service | Direct run |
| --- | --- | --- |
| Imagery transfer | Uploaded and downloaded | None; mounted in place |
| Progress reporting | Percentage, built in | Log parsing, if at all |
| Queueing | Built in | The orchestrator's job |
| Failure detail | Structured error field | Exit code plus logs |
| Resource limits | Per node | Per container, precise |
| Concurrency control | Node decides | Orchestrator decides |
| Debugging a failed job | Node's working directory | Mounted scratch, still present |
| Cross-machine dispatch | Natural | Needs shared storage |

The last row is the deciding one for many deployments. A service can accept work from anywhere because it takes the imagery with the request; a direct run needs the worker and the storage to see the same filesystem, which on a single site is trivial and across sites is not.

## Verification snippet

```python
import time


def compare_backends(backend_a: Backend, backend_b: Backend,
                     survey_dir: str, out_a: str, out_b: str,
                     options: dict) -> dict:
    """Run the same survey both ways and compare timings and outputs.

    Worth doing once on representative data: the transfer overhead is easy to
    estimate and the queueing and start-up costs are not, and on small jobs
    they dominate.
    """
    results = {}
    for name, backend, out in (("a", backend_a, out_a), ("b", backend_b, out_b)):
        start = time.perf_counter()
        job = backend.submit(survey_dir, out, options)
        while True:
            state = backend.poll(job)
            if state["status"].lower() in {"completed", "exited", "failed"}:
                break
            time.sleep(10)
        results[name] = {"elapsed_s": round(time.perf_counter() - start),
                         "final_status": state["status"]}
    ratio = results["a"]["elapsed_s"] / max(results["b"]["elapsed_s"], 1)
    return {**results, "ratio": round(ratio, 2)}
```

<svg viewBox="0 0 860 380" role="img" aria-labelledby="ovh-t ovh-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ovh-t">Transfer overhead as a share of total job time, by survey size</title>
  <desc id="ovh-d">A curve of transfer overhead as a percentage of total job duration against survey size, for a service architecture on a one gigabit link. On a two hundred image survey the transfer is about thirty percent of the total because processing is short. On a two thousand image survey it falls to about eighteen percent. On a ten thousand image survey it is about fourteen percent, because processing time grows faster than data volume. A note states that the overhead never disappears and matters most on the small, frequent jobs a monitoring programme runs.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <line x1="100" y1="60" x2="100" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="100" y1="280" x2="790" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)" text-anchor="middle">
    <text x="140" y="302">200</text><text x="310" y="302">1 000</text>
    <text x="480" y="302">2 000</text><text x="650" y="302">5 000</text><text x="780" y="302">10 000</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">images in the survey</text>
  <text x="48" y="170" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 48 170)">transfer overhead</text>
  <polyline points="140,96 310,140 480,168 650,186 780,196" fill="none" stroke="var(--primary)" stroke-width="2.8"/>
  <circle cx="140" cy="96" r="6" fill="var(--accent-red)"/>
  <text x="156" y="90" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">30 % on small, frequent jobs</text>
  <circle cx="780" cy="196" r="6" fill="var(--accent-gold)"/>
  <text x="766" y="190" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-gold)">14 %, and never zero</text>
  <text x="430" y="358" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Processing grows faster than data volume, so the share falls — and the minutes do not.</text>
</svg>

*Figure 2 — Where the overhead bites, which is on the jobs a monitoring programme runs most.*

## Failure handling, which differs more than the happy path

Both architectures process a successful job equally well. They diverge when something goes wrong, and that divergence is worth understanding before a fleet depends on either.

A **service** reports failure as a status and an error message on the task. That is convenient and lossy: the message is whatever the engine surfaced, and the working directory that would explain it lives inside the node, where the orchestrator cannot reach it. Recovering the detail means logging into the node, and on a node that has since started three other tasks, the directory may be gone.

A **direct run** fails as a non-zero exit code with the container's full log available and, crucially, the scratch mount still on disk. Every intermediate the engine wrote is there to look at, which turns most diagnoses into a file listing.

```python
def capture_failure(backend: str, job_id: str, *, scratch_dir: str | None,
                    logs: str, exit_code: int | None) -> dict:
    """What can be preserved from a failed job, by architecture."""
    record = {"backend": backend, "job_id": job_id, "exit_code": exit_code,
              "log_tail": logs[-4000:]}
    if backend == "direct" and scratch_dir:
        from pathlib import Path
        record["intermediates"] = sorted(
            str(p.relative_to(scratch_dir)) for p in Path(scratch_dir).rglob("*")
            if p.is_file())[:200]
        record["note"] = "scratch retained; stage outputs are inspectable"
    else:
        record["note"] = ("service task failed; the working directory is inside the "
                          "node and may not survive the next task")
    return record
```

Retaining scratch on failure and clearing it on success is a small scheduler rule that makes the direct architecture substantially easier to operate, and it has no equivalent on the service side without access to the node.

## Which to choose

**Choose a service** when work arrives from machines that do not share storage with the workers, when built-in progress reporting matters to a user interface, or when the operational simplicity of one long-running component outweighs the transfer cost.

**Choose direct runs** when the imagery already sits on storage the workers can see, when precise per-job resource limits matter, or when the orchestration layer already has a queue — which, on any fleet running the discipline in [orchestrating photogrammetry jobs with Python schedulers](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/), it does.

The hybrid that works for larger operations is direct runs for scheduled bulk processing and a service for interactive or externally submitted work, behind the same interface so the choice is a routing decision rather than an architecture.

## When to escalate

- **Transfer time dominates and a service is required.** Put the node next to the storage, so the upload is a local copy rather than a network transfer.
- **Progress reporting is needed from direct runs.** Parse the engine's stage output into a progress estimate; it is coarse but adequate for a user interface.
- **Failures are hard to diagnose either way.** The common remedy is keeping the scratch directory after a failure, which direct runs make trivial and a service usually does not.
- **Both architectures are in use and results disagree.** Compare the engine versions before anything else; two deployments drift apart the moment one of them is updated independently of the other.

## Related

- [pyODM vs Direct ODM CLI for Automation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/pyodm-vs-direct-odm-cli-for-automation/)
- [Resolving pyODM Connection Refused to NodeODM](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/resolving-pyodm-connection-refused-to-nodeodm/)
- [Containerising Photogrammetry Workers with Docker](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/containerising-photogrammetry-workers-with-docker/)

← [pyODM vs Direct ODM CLI for Automation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/pyodm-vs-direct-odm-cli-for-automation/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Choosing Between NodeODM Workers and Local Runs",
  "description": "Decide between a long-running processing service and per-job container runs by comparing transfer overhead, progress reporting, queueing, failure detail and cross-machine dispatch, behind one interface that keeps the choice reversible.",
  "step": [
    {"@type": "HowToStep", "name": "Recognise that the engine is the same", "text": "Both architectures produce identical results; they differ in where the queue lives, whether the imagery moves, and what happens when something fails."},
    {"@type": "HowToStep", "name": "Weigh the transfer overhead", "text": "A service uploads and downloads the survey, which on small frequent monitoring jobs is around thirty percent of the total time and never falls to zero."},
    {"@type": "HowToStep", "name": "Decide on progress and queueing", "text": "A service reports a percentage and owns its queue; a direct run gives an exit code and leaves queueing to the orchestrator, which usually already has one."},
    {"@type": "HowToStep", "name": "Keep the choice behind one interface", "text": "A common submit-and-poll interface makes the architecture a configuration value rather than a rewrite, and allows a hybrid that routes bulk and interactive work differently."}
  ]
}
</script>
