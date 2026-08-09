---
title: "Resolving PyODM Connection Refused to NodeODM"
description: "Connection refused, connection reset, and a timeout are three different faults with three different fixes. Distinguish them by where the connection died, and give the client a startup wait rather than a retry loop."
slug: resolving-pyodm-connection-refused-to-nodeodm
type: howto
breadcrumb: "PyODM Connection Refused"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Resolving PyODM Connection Refused to NodeODM

`Node("localhost", 3000)` raises `NodeConnectionError`, the container is listed as running, and `curl` from your shell returns a perfectly good JSON info document. The disagreement is real and it is almost always about *which network namespace* the two ends are in, or about *when* — the service is up but not yet listening.

This page separates the failure modes by their symptom at the socket level, because "cannot connect" covers three distinct conditions that no amount of retrying will fix if you have the wrong one.

## Three failures wearing one message

**Connection refused** means the TCP SYN reached a host and nothing was listening on that port. The host is reachable; the service is not there. Causes: the container is not running, the port is not published, or the port is published on a different interface than the one being dialled.

**Connection reset or a hang followed by a timeout** means something accepted and then dropped, or nothing answered at all. Causes: a firewall dropping packets silently, the wrong host entirely, or a service still initialising and not yet accepting.

**HTTP-level errors** — a 404 or an unexpected payload — mean you connected to *something*, and it is not NodeODM. Usually another service on the same port, or a proxy in front of it.

The distinction matters because only the third condition tells you the network is fine. The first two are network problems and retrying them without changing anything is a way of waiting.

<svg viewBox="0 0 860 400" role="img" aria-labelledby="conn-t conn-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="conn-t">Where a connection dies, and what each stage rules out</title>
  <desc id="conn-d">A connection attempt drawn as four sequential stages: name resolution, TCP handshake, HTTP request, and the NodeODM info response. Beside each stage is the error it produces when it fails and what that failure rules out. A resolution failure names the host; a refused handshake means the host is reachable and nothing is listening; a timeout means packets are being dropped; an unexpected HTTP payload means a different service answered. A note observes that only the last of the four proves the network path is sound, so the first three cannot be fixed by retrying.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="400" fill="var(--surface)"/>
  <defs>
    <marker id="cn-a" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="currentColor"/></marker>
  </defs>
  <g>
    <rect x="60" y="70" width="170" height="64" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="145" y="98" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">resolve host</text>
    <text x="145" y="120" text-anchor="middle" font-size="11.5" fill="var(--text)">DNS or /etc/hosts</text>
    <rect x="260" y="70" width="170" height="64" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="345" y="98" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">TCP handshake</text>
    <text x="345" y="120" text-anchor="middle" font-size="11.5" fill="var(--text)">port 3000</text>
    <rect x="460" y="70" width="170" height="64" rx="9" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.5"/>
    <text x="545" y="98" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">HTTP GET /info</text>
    <rect x="660" y="70" width="170" height="64" rx="9" fill="var(--primary-050)" stroke="var(--accent-green)" stroke-width="1.6"/>
    <text x="745" y="98" text-anchor="middle" font-size="12.5" font-weight="650" fill="var(--text)">NodeODM answers</text>
    <text x="745" y="120" text-anchor="middle" font-size="11.5" fill="var(--text)">version, task slots</text>
  </g>
  <g stroke="currentColor" stroke-width="1.5" marker-end="url(#cn-a)">
    <line x1="234" y1="102" x2="256" y2="102"/>
    <line x1="434" y1="102" x2="456" y2="102"/>
    <line x1="634" y1="102" x2="656" y2="102"/>
  </g>
  <g stroke="var(--accent-red)" stroke-width="1.6" stroke-dasharray="5 4">
    <line x1="145" y1="138" x2="145" y2="184"/>
    <line x1="345" y1="138" x2="345" y2="184"/>
    <line x1="545" y1="138" x2="545" y2="184"/>
  </g>
  <rect x="55" y="188" width="180" height="110" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.5"/>
  <text x="145" y="214" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">name not resolved</text>
  <text x="145" y="240" text-anchor="middle" font-size="11.5" fill="var(--text)">wrong hostname, or</text>
  <text x="145" y="260" text-anchor="middle" font-size="11.5" fill="var(--text)">no service DNS in the</text>
  <text x="145" y="280" text-anchor="middle" font-size="11.5" fill="var(--text)">container network</text>
  <rect x="255" y="188" width="180" height="110" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.5"/>
  <text x="345" y="214" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">refused / timeout</text>
  <text x="345" y="240" text-anchor="middle" font-size="11.5" fill="var(--text)">refused: reachable,</text>
  <text x="345" y="260" text-anchor="middle" font-size="11.5" fill="var(--text)">nothing listening</text>
  <text x="345" y="280" text-anchor="middle" font-size="11.5" fill="var(--text)">timeout: dropped</text>
  <rect x="455" y="188" width="180" height="110" rx="9" fill="var(--surface)" stroke="var(--accent-gold)" stroke-width="1.5"/>
  <text x="545" y="214" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-gold)">wrong service</text>
  <text x="545" y="240" text-anchor="middle" font-size="11.5" fill="var(--text)">404 or unexpected</text>
  <text x="545" y="260" text-anchor="middle" font-size="11.5" fill="var(--text)">payload — the network</text>
  <text x="545" y="280" text-anchor="middle" font-size="11.5" fill="var(--text)">path is fine</text>
  <text x="430" y="344" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Only the rightmost failure proves the path works. The other two are not waiting problems.</text>
  <text x="430" y="370" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">A retry loop around a refused connection is a way of failing more slowly.</text>
</svg>

*Figure 1 — Reading the failure by where it occurred. The socket error is more informative than the exception PyODM raises around it, and it is available.*

## Minimal reproducible solution

Probe the layers separately, in order, and stop at the first one that fails.

```python
import socket
import urllib.request
import json


def probe(host: str, port: int, timeout: float = 3.0) -> str:
    """Return a diagnosis string naming the first layer that failed."""
    try:
        addrs = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        return f"resolve: {host} did not resolve ({exc})"

    family, socktype, proto, _, sockaddr = addrs[0]
    with socket.socket(family, socktype, proto) as sock:
        sock.settimeout(timeout)
        try:
            sock.connect(sockaddr)
        except ConnectionRefusedError:
            return (f"tcp: {sockaddr[0]}:{port} refused — host is reachable, "
                    "nothing is listening on that port")
        except socket.timeout:
            return (f"tcp: {sockaddr[0]}:{port} timed out — packets are being "
                    "dropped; check firewalls and the network the container is on")
        except OSError as exc:
            return f"tcp: {exc}"

    try:
        with urllib.request.urlopen(
                f"http://{host}:{port}/info", timeout=timeout) as resp:
            body = json.loads(resp.read())
    except Exception as exc:
        return f"http: connected, but /info failed ({exc})"

    if "version" not in body:
        return f"http: something answered on {port} and it is not NodeODM: {body!r}"
    return f"ok: NodeODM {body['version']}, {body.get('maxParallelTasks', '?')} slots"
```

Each branch names both the fact and its implication, which is what turns a support conversation into a fix. "Refused" and "timed out" look similar in a stack trace and mean opposite things about the network in between.

## Edge-case matrix

| Situation | Probe says | Fix |
| --- | --- | --- |
| Container not started | `tcp: refused` | Start it; check the exit code of the previous run |
| Port not published | `tcp: refused` | Add `-p 3000:3000` to the run command |
| Published on `127.0.0.1` only | `refused` from another host | Publish on `0.0.0.0` or use the right interface |
| Client inside another container | `resolve` fails | Use the service name on a shared network, not `localhost` |
| Service still initialising | `refused` then works | Wait for readiness, do not fix anything |
| Firewall between hosts | `tcp: timed out` | Open the port; retrying will not |
| Reverse proxy in front | `http:` unexpected payload | Point at the service, or fix the proxy route |
| Two NodeODM instances | `ok` but tasks vanish | You are submitting to one and polling another |

The row that catches almost everyone running the client in a container is the fourth: `localhost` inside a container is that container, not the host and not a sibling. On a shared user-defined network the address is the other container's service name; from a container to the host it is the platform's host gateway alias.

<svg viewBox="0 0 860 402" role="img" aria-labelledby="ns-t ns-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="ns-t">What "localhost" means from three vantage points</title>
  <desc id="ns-d">Three network positions and the address each must use to reach a NodeODM container. From a shell on the host, localhost with the published port works. From inside a sibling container on the same user-defined network, localhost refers to that container itself and the correct address is the NodeODM service name on the internal port. From inside a container with no shared network, neither works and the container must be attached to the network first. A note states that the published-port mapping applies only to traffic arriving from the host side.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="402" fill="var(--surface)"/>
  <rect x="330" y="150" width="200" height="80" rx="10" fill="var(--primary-050)" stroke="var(--primary)" stroke-width="1.8"/>
  <text x="430" y="180" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">NodeODM</text>
  <text x="430" y="202" text-anchor="middle" font-size="11.5" fill="var(--text)">listening on 3000</text>
  <text x="430" y="220" text-anchor="middle" font-size="11" fill="var(--muted)">published as host 3000</text>
  <rect x="40" y="50" width="230" height="86" rx="9" fill="var(--surface-2)" stroke="var(--accent-green)" stroke-width="1.6"/>
  <text x="155" y="78" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">shell on the host</text>
  <text x="155" y="102" text-anchor="middle" font-size="11.5" fill="var(--text)">localhost:3000 works</text>
  <text x="155" y="122" text-anchor="middle" font-size="11" fill="var(--muted)">via the published port</text>
  <rect x="40" y="250" width="230" height="100" rx="9" fill="var(--surface-2)" stroke="var(--accent-gold)" stroke-width="1.6"/>
  <text x="155" y="278" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-gold)">sibling container</text>
  <text x="155" y="302" text-anchor="middle" font-size="11.5" fill="var(--text)">localhost is itself</text>
  <text x="155" y="322" text-anchor="middle" font-size="11.5" fill="var(--text)">use nodeodm:3000</text>
  <text x="155" y="340" text-anchor="middle" font-size="11" fill="var(--muted)">internal port, not published</text>
  <rect x="590" y="150" width="230" height="100" rx="9" fill="var(--surface)" stroke="var(--accent-red)" stroke-width="1.6"/>
  <text x="705" y="178" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-red)">container off the network</text>
  <text x="705" y="202" text-anchor="middle" font-size="11.5" fill="var(--text)">neither address resolves</text>
  <text x="705" y="222" text-anchor="middle" font-size="11.5" fill="var(--text)">attach it to the network</text>
  <text x="705" y="240" text-anchor="middle" font-size="11" fill="var(--muted)">no port mapping helps</text>
  <g stroke="var(--accent-green)" stroke-width="1.8" stroke-dasharray="6 4">
    <line x1="274" y1="94" x2="360" y2="146"/>
  </g>
  <g stroke="var(--accent-gold)" stroke-width="1.8" stroke-dasharray="6 4">
    <line x1="274" y1="296" x2="360" y2="234"/>
  </g>
  <text x="430" y="382" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">The published port maps host traffic only; container-to-container traffic uses the internal port.</text>
</svg>

*Figure 2 — Three vantage points, three correct addresses. A published port is not a global address, which is why a client that works from a shell fails from a worker container.*

## Verification snippet

The right shape for a client is not a retry loop but a bounded readiness wait, because the overwhelmingly common transient case is a service that will be up in a few seconds and is not yet.

```python
import time


def wait_for_node(host: str, port: int, timeout_s: float = 90.0,
                  interval_s: float = 2.0):
    """Block until NodeODM answers, or fail with the last real diagnosis.

    Retries only the conditions that can resolve on their own. A wrong host
    or a wrong service is reported immediately rather than waited on.
    """
    deadline = time.monotonic() + timeout_s
    last = ""
    while time.monotonic() < deadline:
        last = probe(host, port)
        if last.startswith("ok:"):
            from pyodm import Node
            return Node(host, port)
        if last.startswith(("resolve:", "http: something answered")):
            raise RuntimeError(f"not transient — {last}")
        time.sleep(interval_s)
    raise TimeoutError(f"NodeODM not ready after {timeout_s:.0f}s — {last}")
```

Distinguishing transient from permanent inside the wait is the whole point. A refused connection during the first seconds of a container's life is expected and resolves; an unresolvable hostname never will, and waiting ninety seconds to say so wastes ninety seconds on every misconfigured deployment.

Two operational notes are worth adding to any deployment that runs this unattended. Log the resolved address and port alongside the diagnosis on every attempt, not only on failure — a client that silently connected to a stale node is otherwise indistinguishable from one that connected correctly. And treat the node's reported version as part of the run manifest: a fleet where two nodes drift to different engine versions produces two subtly different reconstructions from identical inputs, and the connection layer is the only place that difference is visible before the outputs are compared.

## When to escalate

- **The probe reports `ok` and task submission still fails.** The connection is sound and the problem is elsewhere — most often the payload: an image set larger than the node's configured upload limit, which surfaces as a reset mid-upload rather than as a connection failure.
- **It works, then stops after a few hours.** The node has hit its task limit and is refusing new work rather than refusing connections. Poll `/info` for available slots and treat exhaustion as backpressure, which is what the [scheduler's admission control](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/) exists to handle.
- **Tasks are submitted successfully and never appear.** Two nodes are in play — a stale one from an earlier container and the current one — and the client is round-robining. Pin the address rather than relying on a name that resolves to more than one container.

A final note on where this check belongs. Running the probe once at worker startup, rather than at the first submission, means a misconfigured deployment fails before it has accepted any work — which is the difference between one clear error at boot and a queue full of jobs that each failed after being claimed. The scheduler's health check and this probe are the same call, and wiring them together costs nothing beyond deciding to do it.

Where several nodes are available, probing all of them at startup and recording which answered also gives the scheduler a real capacity figure rather than an assumed one, which is the input its admission control needs and the number most fleets never actually measure.

## Related

- [Setting up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)
- [PyODM vs direct ODM CLI for automation](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/pyodm-vs-direct-odm-cli-for-automation/)
- [Fixing "ODM cannot find images" in the project path](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/fixing-odm-cannot-find-images-in-project-path/)

← [Setting Up OpenDroneMap with Python](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/setting-up-opendronemap-with-python/)

<svg viewBox="0 0 860 360" role="img" aria-labelledby="rdy-t rdy-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="rdy-t">A bounded readiness wait against a blind retry loop</title>
  <desc id="rdy-d">Two client behaviours against the same service startup. The blind retry loop retries every failure identically, so a service that will never appear because of a wrong hostname consumes the full timeout before reporting. The bounded readiness wait classifies each probe: a refused connection is retried because it resolves on its own once the service binds, while an unresolvable hostname or an unexpected service is reported immediately. A timeline shows the service becoming ready after eight seconds, at which point both succeed, and a second timeline shows a misconfigured host where only the classifying client fails fast.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <text x="430" y="42" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">service becomes ready at 8 s — both succeed</text>
  <rect x="120" y="60" width="200" height="24" rx="4" fill="var(--accent-gold)"/>
  <text x="220" y="77" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--on-accent)">refused, retrying</text>
  <rect x="324" y="60" width="120" height="24" rx="4" fill="var(--accent-green)" opacity="0.9"/>
  <text x="384" y="77" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--on-accent)">connected</text>
  <text x="110" y="77" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--text)">either client</text>
  <text x="430" y="150" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text)">hostname is wrong — only one client says so</text>
  <text x="110" y="192" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--text)">blind retry</text>
  <rect x="120" y="175" width="640" height="24" rx="4" fill="var(--accent-red)"/>
  <text x="440" y="192" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--on-accent)">retrying an unresolvable name for the full 90 s</text>
  <text x="110" y="238" text-anchor="end" font-size="11.5" font-weight="650" fill="var(--text)">classifying wait</text>
  <rect x="120" y="221" width="60" height="24" rx="4" fill="var(--accent-green)" opacity="0.9"/>
  <text x="150" y="238" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--on-accent)">fails</text>
  <text x="196" y="238" text-anchor="start" font-size="11.5" font-weight="700" fill="var(--accent-green)">"not transient — host did not resolve"</text>
  <text x="430" y="300" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text)">Retry what can resolve itself; report what cannot.</text>
  <text x="430" y="326" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The classification costs one branch and turns a ninety-second silence into an immediate, actionable message.</text>
</svg>

*Figure 3 — The wait that is worth writing. Most connection failures at startup are genuinely transient; the ones that are not deserve to fail in a second rather than in a minute and a half.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Resolving PyODM Connection Refused to NodeODM",
  "description": "Separate a refused connection, a dropped one and a wrong service by probing name resolution, the TCP handshake and the HTTP response in order, then wait for readiness while failing fast on non-transient faults.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Probe each layer in order",
      "text": "Resolve the host, open a socket, then request the info endpoint, reporting the first layer that fails together with what that failure implies about the network path."
    },
    {
      "@type": "HowToStep",
      "name": "Use the address that matches your vantage point",
      "text": "A published port serves host traffic only; from a sibling container use the service name and the internal port, and attach the client to the shared network if it is not already on it."
    },
    {
      "@type": "HowToStep",
      "name": "Wait for readiness, do not retry blindly",
      "text": "Retry a refused connection, which resolves once the service binds, but report an unresolvable hostname or an unexpected service immediately rather than consuming the full timeout."
    }
  ]
}
</script>
