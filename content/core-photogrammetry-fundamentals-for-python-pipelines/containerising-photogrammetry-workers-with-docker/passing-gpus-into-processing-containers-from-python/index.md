---
title: "Passing GPUs into Processing Containers from Python"
description: "Device passthrough and library support are two different failures with one symptom. Requesting devices from the Python SDK, probing both layers, and sharing one GPU between workers safely."
slug: passing-gpus-into-processing-containers-from-python
type: howto
breadcrumb: "GPU Passthrough"
datePublished: 2026-09-17
dateModified: 2026-09-17
---

# Passing GPUs into Processing Containers from Python

The dense matching job runs at CPU speed inside the container and at GPU speed outside it. The host has a working GPU, the image was built with CUDA support, and the job reports no error — it simply takes eleven times longer.

There are two independent things that must be true for a container to use a GPU, they fail separately, and from the application's point of view they look identical. This page covers requesting the device correctly from Python, distinguishing the two failures, and sharing one GPU between concurrent workers without them destroying each other. It extends [containerising photogrammetry workers with Docker](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/containerising-photogrammetry-workers-with-docker/).

## Two layers, one symptom

**Device passthrough** puts the GPU device nodes and the host's driver libraries into the container. Without it the container has no GPU at all, and any library that probes for one finds nothing.

**Library support** is a property of the image. An OpenCV built without CUDA reports zero CUDA devices even on a machine with four, because it has no code to talk to them.

Both produce "no GPU available" from the application. The first is fixed by a flag on the run; the second requires a different image. Establishing which is present takes two commands and saves an afternoon.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="gpu-t gpu-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gpu-t">The two independent requirements for GPU use in a container</title>
  <desc id="gpu-d">A two-by-two matrix of device passthrough against library support. With neither, the application sees no GPU and runs on the CPU. With passthrough but no library support, nvidia-smi works inside the container while the application still reports zero devices, which is the confusing case. With library support but no passthrough, the library is present and finds nothing. With both, the GPU is usable. Each cell names the remedy: a run flag, a different image, or both.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <text x="290" y="58" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">no passthrough</text>
  <text x="640" y="58" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)">passthrough enabled</text>
  <text x="70" y="140" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)" transform="rotate(-90 70 140)">no CUDA build</text>
  <text x="70" y="290" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--primary-700)" transform="rotate(-90 70 290)">CUDA build</text>
  <rect x="110" y="72" width="350" height="136" rx="9" fill="var(--surface-2)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="285" y="106" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">nothing works</text>
  <text x="285" y="136" text-anchor="middle" font-size="11.5" fill="var(--text)">nvidia-smi: not found</text>
  <text x="285" y="160" text-anchor="middle" font-size="11.5" fill="var(--text)">application: 0 devices</text>
  <text x="285" y="188" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">fix: flag and image</text>
  <rect x="480" y="72" width="350" height="136" rx="9" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="655" y="106" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">the confusing case</text>
  <text x="655" y="136" text-anchor="middle" font-size="11.5" fill="var(--text)">nvidia-smi: works</text>
  <text x="655" y="160" text-anchor="middle" font-size="11.5" fill="var(--text)">application: 0 devices</text>
  <text x="655" y="188" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">fix: rebuild the image</text>
  <rect x="110" y="222" width="350" height="136" rx="9" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="285" y="256" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">library present, no device</text>
  <text x="285" y="286" text-anchor="middle" font-size="11.5" fill="var(--text)">nvidia-smi: not found</text>
  <text x="285" y="310" text-anchor="middle" font-size="11.5" fill="var(--text)">application: 0 devices</text>
  <text x="285" y="338" text-anchor="middle" font-size="11.5" font-weight="650" fill="var(--accent-green)">fix: add the run flag</text>
  <rect x="480" y="222" width="350" height="136" rx="9" fill="var(--surface)" stroke="var(--accent-green)" stroke-width="1.8"/>
  <text x="655" y="266" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">GPU usable</text>
  <text x="655" y="300" text-anchor="middle" font-size="11.5" fill="var(--text)">both layers present</text>
  <text x="655" y="328" text-anchor="middle" font-size="11" fill="var(--muted)">record the driver version in the run manifest</text>
</svg>

*Figure 1 — Four states, three of which report the same thing to the application.*

## Minimal reproducible solution

```python
import docker


def run_gpu_worker(image: str, command: list[str], *, mounts: list,
                   device_ids: list[str] | None = None,
                   memory_limit: str = "24g") -> dict:
    """Run a container with specific GPUs made available.

    device_ids selects which GPUs; None requests all of them. Selecting
    explicitly is what makes concurrent workers possible — two jobs that both
    request all devices will contend for the same memory and fail in ways
    that look like application bugs.
    """
    client = docker.from_env()
    request = docker.types.DeviceRequest(
        device_ids=device_ids if device_ids else None,
        count=-1 if not device_ids else 0,
        capabilities=[["gpu", "compute", "utility"]])

    container = client.containers.run(
        image, command=command, mounts=mounts, detach=True,
        device_requests=[request], mem_limit=memory_limit,
        shm_size="4g",
        environment={"NVIDIA_VISIBLE_DEVICES": ",".join(device_ids) if device_ids else "all"})
    status = container.wait()
    logs = container.logs(tail=300).decode("utf-8", "replace")
    container.remove()
    return {"exit_code": status["StatusCode"], "logs": logs,
            "devices": device_ids or "all"}
```

## Probing both layers

```python
import subprocess


def gpu_diagnostics(image: str) -> dict:
    """Distinguish a passthrough failure from a library failure."""
    findings = {}

    smi = subprocess.run(["docker", "run", "--rm", "--gpus", "all", image,
                          "nvidia-smi", "--query-gpu=name,memory.total,driver_version",
                          "--format=csv,noheader"],
                         capture_output=True, text=True)
    findings["passthrough"] = smi.returncode == 0
    findings["devices"] = smi.stdout.strip().splitlines() if smi.returncode == 0 else []
    if smi.returncode != 0:
        findings["passthrough_error"] = smi.stderr.strip()[:200]

    lib = subprocess.run(
        ["docker", "run", "--rm", "--gpus", "all", image, "python3", "-c",
         "import cv2, json; "
         "print(json.dumps({'opencv': cv2.__version__, "
         "'cuda_devices': cv2.cuda.getCudaEnabledDeviceCount()}))"],
        capture_output=True, text=True)
    findings["library_ok"] = lib.returncode == 0 and '"cuda_devices": 0' not in lib.stdout
    findings["library_output"] = (lib.stdout or lib.stderr).strip()[:200]

    if not findings["passthrough"]:
        findings["diagnosis"] = "device not passed through — install or fix the container toolkit"
    elif not findings["library_ok"]:
        findings["diagnosis"] = "device present, library built without CUDA — rebuild the image"
    else:
        findings["diagnosis"] = "GPU is usable from the application"
    return findings
```

Running this once when a new image or a new host enters service turns the most common support question on a GPU fleet into a one-line answer.

<svg viewBox="24 84 832 200" role="img" aria-labelledby="gpuchk-t gpuchk-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="gpuchk-t">Verifying a GPU is genuinely usable inside the container</title>
  <desc id="gpuchk-d">A four-stage check. Stage one confirms the device is visible, since a container started without the runtime flag sees no device at all. Stage two confirms the driver and runtime versions are compatible, because a container built against a newer runtime than the host driver supports fails at the first allocation rather than at start. Stage three confirms memory can actually be allocated, which is where a device already fully used by another container reveals itself. Stage four runs a small representative kernel and compares its result against the CPU path, which is the only stage that proves the device computes correctly rather than merely responding.</desc>
  <rect class="svg-canvas" x="24" y="84" width="832" height="200" fill="var(--surface)"/>
  <defs>
    <marker id="gpuchk-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="var(--border-strong)"/></marker>
  </defs>
  <rect x="40" y="100" width="180" height="104" rx="9" fill="var(--primary)" opacity="0.20" stroke="var(--primary)" stroke-width="1.5"/>
  <text x="130" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">1. visible</text>
  <text x="130" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">the runtime flag was</text>
  <text x="130" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">passed at all</text>
  <line x1="224" y1="152" x2="242" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#gpuchk-a)"/>
  <rect x="246" y="100" width="180" height="104" rx="9" fill="var(--accent-green)" opacity="0.20" stroke="var(--accent-green)" stroke-width="1.5"/>
  <text x="337" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">2. compatible</text>
  <text x="337" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">container runtime against</text>
  <text x="337" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">host driver version</text>
  <line x1="430" y1="152" x2="448" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#gpuchk-a)"/>
  <rect x="453" y="100" width="180" height="104" rx="9" fill="var(--accent-gold)" opacity="0.24" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="543" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">3. allocatable</text>
  <text x="543" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">memory free, or already</text>
  <text x="543" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">taken by another container</text>
  <line x1="636" y1="152" x2="654" y2="152" stroke="var(--border-strong)" stroke-width="2" marker-end="url(#gpuchk-a)"/>
  <rect x="660" y="100" width="180" height="104" rx="9" fill="var(--accent-violet)" opacity="0.22" stroke="var(--accent-violet)" stroke-width="1.5"/>
  <text x="750" y="136" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">4. correct</text>
  <text x="750" y="162" text-anchor="middle" font-size="10.5" fill="var(--text)">a small kernel against</text>
  <text x="750" y="180" text-anchor="middle" font-size="10.5" fill="var(--text)">the CPU path</text>
  <text x="440" y="264" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Only stage 4 distinguishes a working device from one that merely answers.</text>
</svg>

*Figure 3 — Four checks, and the first three are all passed by a broken setup.*

## Edge-case matrix

| Situation | Symptom | Handling |
| --- | --- | --- |
| Container toolkit not installed | `nvidia-smi` not found in container | Install it on the host |
| Image lacks CUDA build | `nvidia-smi` works, app sees zero | Rebuild or use a CUDA image |
| Driver older than the image's CUDA | Cryptic initialisation error | Driver must be at least as new |
| Two workers, one GPU | Out-of-memory in both | Assign device ids explicitly |
| Multi-GPU host, job uses one | Wasted capacity | Partition by device id |
| `--gpus all` with MIG enabled | Unexpected device list | Reference MIG instances explicitly |
| Container memory limit too low | Killed during transfer | GPU work still needs host memory |
| `shm_size` at the default | Multi-process matcher crashes | Raise it; unrelated to the GPU but coincident |

The driver-version row causes the most confusing failures. A CUDA runtime inside the image requires a host driver at least as new; an older driver produces an initialisation error that names neither version, and the fix is on the host rather than in the image.

```python
def driver_compatible(driver_version: str, required_major: int) -> dict:
    """Is the host driver new enough for the image's CUDA runtime?"""
    try:
        major = int(str(driver_version).split(".")[0])
    except (ValueError, IndexError):
        return {"ok": False, "note": f"cannot parse driver version {driver_version!r}"}
    return {"ok": major >= required_major, "driver_major": major,
            "required_major": required_major,
            "note": ("driver is new enough" if major >= required_major else
                     "host driver is older than the image's CUDA runtime — "
                     "upgrade the host, not the image")}
```

## Sharing one GPU between workers

A single GPU can serve several workers, and doing it naively is worse than not doing it: two jobs that each allocate most of the device memory both fail partway through, having each wasted the time spent up to that point.

```python
import itertools


class GpuPool:
    """Hand out GPU device ids so concurrent workers do not contend.

    A simple exclusive assignment is right for photogrammetry: dense matching
    fills the device memory, so two jobs on one GPU is not a throughput gain,
    it is two failures.
    """

    def __init__(self, device_ids: list[str]):
        self._free = list(device_ids)
        self._in_use: dict[str, str] = {}

    def acquire(self, job_id: str) -> str | None:
        if not self._free:
            return None
        device = self._free.pop(0)
        self._in_use[device] = job_id
        return device

    def release(self, device: str) -> None:
        self._in_use.pop(device, None)
        if device not in self._free:
            self._free.append(device)

    def status(self) -> dict:
        return {"free": list(self._free), "in_use": dict(self._in_use)}
```

Exclusive assignment rather than fractional sharing is the right default here, and it is worth being explicit about why: the memory-bound stages of a photogrammetry pipeline use whatever the device has, so time-slicing two of them produces two slower jobs and a high chance that both exhaust memory.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="pool-t pool-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="pool-t">Exclusive GPU assignment against unmanaged sharing</title>
  <desc id="pool-d">Two timelines on a host with two GPUs and four queued jobs. With exclusive assignment, two jobs run concurrently on one GPU each and the remaining two follow, all four completing in about fifty minutes. With unmanaged sharing, all four jobs start at once on both devices, each allocates most of the memory, and three of the four fail with out-of-memory after twenty minutes of wasted work, leaving one to complete. A note records that unmanaged sharing is slower and less reliable than a queue.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="60" y="52" font-size="12.5" font-weight="700" fill="var(--accent-green)">exclusive assignment — all four complete</text>
  <rect x="60" y="66" width="330" height="26" rx="4" fill="var(--accent-green)" opacity="0.5"/>
  <text x="70" y="84" font-size="11" font-weight="650" fill="var(--text)">job 1 · gpu 0</text>
  <rect x="60" y="98" width="330" height="26" rx="4" fill="var(--accent-green)" opacity="0.5"/>
  <text x="70" y="116" font-size="11" font-weight="650" fill="var(--text)">job 2 · gpu 1</text>
  <rect x="396" y="66" width="330" height="26" rx="4" fill="var(--accent-green)" opacity="0.5"/>
  <text x="406" y="84" font-size="11" font-weight="650" fill="var(--text)">job 3 · gpu 0</text>
  <rect x="396" y="98" width="330" height="26" rx="4" fill="var(--accent-green)" opacity="0.5"/>
  <text x="406" y="116" font-size="11" font-weight="650" fill="var(--text)">job 4 · gpu 1</text>
  <text x="740" y="100" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">50 min</text>
  <text x="60" y="180" font-size="12.5" font-weight="700" fill="var(--accent-red)">unmanaged sharing — three fail</text>
  <rect x="60" y="194" width="170" height="26" rx="4" fill="var(--accent-red)" opacity="0.45"/>
  <text x="70" y="212" font-size="11" font-weight="650" fill="var(--text)">job 1 · OOM</text>
  <rect x="60" y="226" width="170" height="26" rx="4" fill="var(--accent-red)" opacity="0.45"/>
  <text x="70" y="244" font-size="11" font-weight="650" fill="var(--text)">job 2 · OOM</text>
  <rect x="60" y="258" width="170" height="26" rx="4" fill="var(--accent-red)" opacity="0.45"/>
  <text x="70" y="276" font-size="11" font-weight="650" fill="var(--text)">job 3 · OOM</text>
  <rect x="60" y="290" width="666" height="26" rx="4" fill="var(--accent-gold)" opacity="0.5"/>
  <text x="70" y="308" font-size="11" font-weight="650" fill="var(--text)">job 4 · completes, slowly</text>
  <text x="740" y="308" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-red)">90 min</text>
  <text x="430" y="356" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A queue is faster and more reliable than contention, on memory-bound work.</text>
</svg>

*Figure 2 — Why a pool with exclusive assignment beats letting jobs compete.*

## Recording what the GPU contributed

A GPU worker should report what it actually did, for two reasons: to prove the acceleration happened, and to give the scheduler something to plan with.

The proof matters because the fallback path is silent by design. A pipeline that detects no CUDA device and continues on the CPU is behaving correctly, and on a busy fleet nobody notices that every job has been falling back for three weeks until somebody looks at the timings.

```python
import time


def record_gpu_use(stage: str, *, used_gpu: bool, device: str | None,
                   elapsed_s: float, points: int) -> dict:
    """Per-stage record of whether the GPU was used and what it bought."""
    return {"stage": stage, "used_gpu": used_gpu, "device": device,
            "elapsed_s": round(elapsed_s, 1),
            "points_per_second": round(points / max(elapsed_s, 1e-9)),
            "note": ("GPU path" if used_gpu else
                     "CPU fallback — expect roughly an order of magnitude slower")}


def fallback_rate(records: list[dict]) -> dict:
    """How often the fleet has been silently falling back to the CPU."""
    gpu_stages = [r for r in records if r["stage"] in {"dense_matching", "depth_maps"}]
    if not gpu_stages:
        return {"note": "no GPU-eligible stages in this window"}
    fell_back = sum(1 for r in gpu_stages if not r["used_gpu"])
    return {"stages": len(gpu_stages), "fell_back": fell_back,
            "fallback_rate": fell_back / len(gpu_stages),
            "alert": fell_back / len(gpu_stages) > 0.05}
```

An alert on a fallback rate above a few percent is the monitoring that catches a driver upgrade, a toolkit removal or an image rebuild without CUDA — all of which are invisible from the outputs and obvious from the timings.

## When to escalate

- **The driver cannot be upgraded on the host.** Build the image against an older CUDA runtime. The constraint is real and the image is the flexible side.
- **A job needs more GPU memory than any single device has.** Tile the work, or use a device with more memory. Splitting across devices is not automatic for most photogrammetry libraries.
- **Performance is poor with the GPU correctly attached.** The bottleneck may be host-to-device transfer rather than compute, which is a pipeline-shape problem covered in [fixing out-of-memory on GPU during dense matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/gpu-acceleration-for-dense-matching-in-python/fixing-out-of-memory-on-gpu-during-dense-matching/).

## Related

- [Containerising Photogrammetry Workers with Docker](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/containerising-photogrammetry-workers-with-docker/)
- [Detecting CUDA Availability and Falling Back to CPU](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/gpu-acceleration-for-dense-matching-in-python/detecting-cuda-availability-and-falling-back-to-cpu/)
- [GPU Acceleration for Dense Matching in Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/gpu-acceleration-for-dense-matching-in-python/)

← [Containerising Photogrammetry Workers with Docker](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/containerising-photogrammetry-workers-with-docker/)

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Passing GPUs into Processing Containers from Python",
  "description": "Request GPU devices from the Docker Python SDK, distinguish a device passthrough failure from a missing CUDA build in the image, check driver compatibility, and assign devices exclusively so concurrent workers do not contend.",
  "step": [
    {"@type": "HowToStep", "name": "Recognise the two independent layers", "text": "Device passthrough and library support fail separately and report the same thing to the application; one is a run flag and the other is a different image."},
    {"@type": "HowToStep", "name": "Probe both layers explicitly", "text": "Running nvidia-smi inside the container tests passthrough, and asking the library how many CUDA devices it sees tests the build."},
    {"@type": "HowToStep", "name": "Check the host driver is new enough", "text": "A CUDA runtime in the image needs a host driver at least as new, and an older one fails with an error naming neither version."},
    {"@type": "HowToStep", "name": "Assign devices exclusively", "text": "Memory-bound photogrammetry stages fill the device, so two jobs on one GPU is not a throughput gain but two failures."}
  ]
}
</script>
