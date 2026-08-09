---
title: "Fixing Out-of-Memory on the GPU During Dense Matching"
description: "The card has 24 GB and the allocation failed asking for 3. Read the real message, understand fragmentation and the shared-device race, and size the work so the failure cannot recur."
slug: fixing-out-of-memory-on-gpu-during-dense-matching
type: howto
breadcrumb: "GPU Out-of-Memory"
datePublished: 2026-08-09
dateModified: 2026-08-09
---

# Fixing Out-of-Memory on the GPU During Dense Matching

The message is some variant of *"OpenCV(4.9.0) … OutOfMemoryError: failed to allocate 3.1 GB"* on a card with 24 GB, thirty pairs into a block whose first twenty-nine pairs were fine. The instinct is to conclude the card is too small; usually it is not. Device allocation failures in a matching loop come from three causes that look identical in the message and need different fixes: a genuinely oversized request, a fragmented heap after many differently-sized allocations, and another process that arrived between your memory check and your allocation.

This page separates the three and sizes the work so the failure stops recurring rather than moving later into the block.

## Why the message understates the problem

A device allocator does not fail because total free memory is less than the request. It fails because no *contiguous* block of that size exists. After a few hundred allocations of varying sizes — one per image pair, each sized from that pair's dimensions — the free memory is real and scattered, and a 3 GB request fails while `nvidia-smi` reports 9 GB free.

Three consequences follow.

**Failure position is not proportional to size.** The pair that fails is not the largest one; it is the first one large enough to be unsatisfiable given the current fragmentation. Re-running the same block often fails at a different pair.

**Freeing does not immediately help.** Most bindings return freed blocks to a caching allocator rather than to the driver, so the memory is available for a similar-sized request and not for a larger one.

**`nvidia-smi` is not the allocator's view.** It reports what the driver has handed to processes, which includes everything the caching allocator is holding on your behalf. A process showing 20 GB in use may have 15 GB free inside its own cache.

<svg viewBox="0 0 860 380" role="img" aria-labelledby="frg-t frg-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="frg-t">Fragmentation: enough free memory, no contiguous block</title>
  <desc id="frg-d">A device memory bar shown in two states. In the first, after a series of same-sized allocations and frees, the free space is contiguous and a large request succeeds. In the second, after a series of differently-sized allocations and frees, the same total free memory is split into several smaller gaps, none of which is large enough for the request, so the allocation fails even though the sum of free space exceeds it. A note explains that this is why the failing pair is not the largest one and why a re-run fails somewhere else.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <text x="430" y="46" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-green)">uniform tile sizes — free space stays contiguous</text>
  <g>
    <rect x="60" y="64" width="140" height="40" rx="4" fill="var(--primary)" opacity="0.85"/>
    <rect x="204" y="64" width="140" height="40" rx="4" fill="var(--primary)" opacity="0.85"/>
    <rect x="348" y="64" width="452" height="40" rx="4" fill="var(--surface-2)" stroke="var(--accent-green)" stroke-width="1.6"/>
    <text x="574" y="90" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--accent-green)">one contiguous gap — request fits</text>
  </g>
  <text x="430" y="166" text-anchor="middle" font-size="13" font-weight="700" fill="var(--accent-red)">varied tile sizes — same free total, split into gaps</text>
  <g>
    <rect x="60" y="184" width="90" height="40" rx="4" fill="var(--primary)" opacity="0.85"/>
    <rect x="154" y="184" width="110" height="40" rx="4" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <rect x="268" y="184" width="150" height="40" rx="4" fill="var(--primary)" opacity="0.85"/>
    <rect x="422" y="184" width="96" height="40" rx="4" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
    <rect x="522" y="184" width="120" height="40" rx="4" fill="var(--primary)" opacity="0.85"/>
    <rect x="646" y="184" width="154" height="40" rx="4" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.4"/>
  </g>
  <text x="209" y="252" text-anchor="middle" font-size="11" fill="var(--muted)">gap</text>
  <text x="470" y="252" text-anchor="middle" font-size="11" fill="var(--muted)">gap</text>
  <text x="723" y="252" text-anchor="middle" font-size="11" fill="var(--muted)">gap</text>
  <text x="430" y="286" text-anchor="middle" font-size="12" font-weight="700" fill="var(--accent-red)">total free is identical; the largest single gap is not big enough</text>
  <text x="430" y="326" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">This is why the pair that fails is not the largest one, and why re-running the same block fails somewhere else.</text>
  <text x="430" y="352" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">It is also why nvidia-smi can report ample free memory at the moment of an allocation failure.</text>
</svg>

*Figure 1 — Fragmentation, not capacity. The allocator needs one contiguous block, and a loop that requests a different size every iteration is a recipe for having free memory in the wrong shape.*

## Minimal reproducible solution

The fix has two halves that work together: make every allocation the same size, and reuse the buffers instead of reallocating. A fixed tile size, chosen once from the smallest device the fleet will run on, converts a fragmenting workload into a stable one.

```python
import numpy as np


class FixedTileMatcher:
    """Dense matching against pre-allocated, fixed-size device buffers.

    Every pair is processed as one or more tiles of exactly `tile` pixels, so
    the allocator sees a single repeated size and never fragments. The buffers
    are allocated once and reused for the life of the object.
    """

    def __init__(self, tile: tuple[int, int], num_disparities: int = 128,
                 block_size: int = 5, overlap: int = 64):
        import cv2
        self.tw, self.th = tile
        self.overlap = overlap
        self.matcher = cv2.cuda.createStereoSGM(
            minDisparity=0, numDisparities=num_disparities,
            P1=8 * block_size ** 2, P2=32 * block_size ** 2,
        )
        # Allocate once. Later uploads write into these, never reallocate.
        self._left = cv2.cuda_GpuMat(self.th, self.tw, cv2.CV_8UC1)
        self._right = cv2.cuda_GpuMat(self.th, self.tw, cv2.CV_8UC1)

    def _tiles(self, h: int, w: int):
        """Tile origins with an overlap, clamped to the image."""
        step_y = self.th - self.overlap
        step_x = self.tw - self.overlap
        for y in range(0, max(1, h - self.overlap), step_y):
            for x in range(0, max(1, w - self.overlap), step_x):
                yield min(y, max(0, h - self.th)), min(x, max(0, w - self.tw))

    def compute(self, left: np.ndarray, right: np.ndarray) -> np.ndarray:
        h, w = left.shape[:2]
        out = np.zeros((h, w), dtype=np.float32)
        half = self.overlap // 2
        for y, x in self._tiles(h, w):
            ls = left[y:y + self.th, x:x + self.tw]
            rs = right[y:y + self.th, x:x + self.tw]
            if ls.shape != (self.th, self.tw):
                ls = np.pad(ls, ((0, self.th - ls.shape[0]),
                                 (0, self.tw - ls.shape[1])))
                rs = np.pad(rs, ((0, self.th - rs.shape[0]),
                                 (0, self.tw - rs.shape[1])))
            self._left.upload(ls)
            self._right.upload(rs)
            d = self.matcher.compute(self._left, self._right).download()
            d = d.astype(np.float32) / 16.0
            # Trim the halo so edge estimates from a truncated support region
            # are discarded rather than written into the output.
            y0, x0 = (half if y else 0), (half if x else 0)
            y1 = self.th - (half if y + self.th < h else 0)
            x1 = self.tw - (half if x + self.tw < w else 0)
            out[y + y0:y + y1, x + x0:x + x1] = d[y0:y1, x0:x1]
        return out
```

Padding the trailing tiles rather than shrinking them is the point of the whole class. A shrunken final tile is a different allocation size, which reintroduces exactly the fragmentation the fixed size was chosen to avoid — and the padded region is discarded by the halo trim, so it costs a little compute and nothing in correctness.

## Edge-case matrix

| Situation | Symptom | Correct response |
| --- | --- | --- |
| Genuinely oversized request | Fails on the very first pair | Reduce tile size or disparity range |
| Fragmentation | Fails partway, at a different pair each run | Fixed tile size, reused buffers |
| Another process arrived | Fails once, succeeds on retry | Fall back for that pair, do not abort the run |
| Disparity range too large | Fails on every pair at any tile size | Derive the range from altitude and baseline |
| Multiple workers, one device | Each works alone, together they fail | One matching worker per device, gated |
| Leak across pairs | Free memory falls monotonically | Buffers are being reallocated per pair |
| Driver reserves more than expected | First allocation fails on a nearly empty card | Lower the safety fraction, not the tile |

The distinction in the first two rows is the diagnostic one, and it is answered by re-running: a request that is simply too large fails at the same place every time, while fragmentation moves.

## Verification snippet

Two properties are worth asserting: device memory is flat across pairs, and the tiled result matches an untiled one where both fit.

```python
def assert_device_memory_flat(matcher, pairs, tolerance_mb: float = 64.0) -> None:
    """Free VRAM must not trend downward across a long run of pairs."""
    import pynvml
    pynvml.nvmlInit()
    try:
        h = pynvml.nvmlDeviceGetHandleByIndex(0)
        samples: list[float] = []
        for i, (left, right) in enumerate(pairs):
            matcher.compute(left, right)
            if i % 10 == 0:
                samples.append(pynvml.nvmlDeviceGetMemoryInfo(h).free / (1024 ** 2))
    finally:
        pynvml.nvmlShutdown()

    assert len(samples) >= 4, "run more pairs to conclude anything"
    half = len(samples) // 2
    early = sum(samples[:half]) / half
    late = sum(samples[half:]) / (len(samples) - half)
    assert early - late < tolerance_mb, (
        f"device memory is leaking: {early:.0f} MB free → {late:.0f} MB free")
```

A downward trend means buffers are being reallocated somewhere in the loop — most often because an intermediate result is being kept in a list rather than downloaded and released. Note the direction of the comparison: free memory *falling* is the leak, which is the opposite sign from the host-side equivalent that watches resident memory rise.

<svg viewBox="0 0 860 360" role="img" aria-labelledby="lk-t lk-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="lk-t">Free device memory across a long matching run</title>
  <desc id="lk-d">Two traces of free device memory sampled every ten image pairs over a run of two hundred. The healthy trace with fixed-size reused buffers is flat, oscillating within a narrow band for the whole run. The leaking trace, where buffers are reallocated per pair, declines steadily and crosses the allocation floor near pair one hundred and sixty, where the run fails. A marker shows that the failure point is well after the behaviour became visible, so sampling free memory turns a late crash into an early warning.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="360" fill="var(--surface)"/>
  <line x1="90" y1="252" x2="800" y2="252" stroke="var(--accent-red)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="790" y="244" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--accent-red)">allocation floor</text>
  <line x1="90" y1="50" x2="90" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <line x1="90" y1="280" x2="800" y2="280" stroke="var(--border-strong)" stroke-width="1.4"/>
  <g font-size="11" fill="var(--muted)">
    <text x="90" y="302" text-anchor="middle">0</text>
    <text x="268" y="302" text-anchor="middle">50</text>
    <text x="445" y="302" text-anchor="middle">100</text>
    <text x="622" y="302" text-anchor="middle">150</text>
    <text x="790" y="302" text-anchor="middle">200</text>
  </g>
  <text x="445" y="326" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)">image pairs processed</text>
  <text x="40" y="165" text-anchor="middle" font-size="12" font-weight="650" fill="var(--text-soft)" transform="rotate(-90 40 165)">free VRAM</text>
  <polyline points="90,96 179,104 268,98 356,106 445,100 534,104 622,98 711,104 790,100" fill="none" stroke="var(--accent-green)" stroke-width="2.6"/>
  <text x="300" y="84" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--accent-green)">fixed-size reused buffers</text>
  <polyline points="90,98 179,122 268,150 356,178 445,204 534,228 622,252" fill="none" stroke="var(--accent-red)" stroke-width="2.6" stroke-dasharray="7 4"/>
  <circle cx="622" cy="252" r="6" fill="var(--accent-red)"/>
  <text x="612" y="232" text-anchor="end" font-size="12" font-weight="700" fill="var(--accent-red)">run fails here</text>
  <text x="430" y="348" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">The trend is unmistakable by pair fifty — a hundred pairs before the failure — which is what makes periodic sampling worth the two lines it costs.</text>
</svg>

*Figure 2 — A leak is visible long before it is fatal. Sampling free device memory every few pairs converts a crash at pair 160 into a warning at pair 50.*

## When to escalate

- **Fixed tiles and reused buffers, and it still fails at the same pair every run.** This is the genuinely-too-large case: the tile at the chosen disparity range does not fit. Reduce the disparity range if the scene allows it, or halve the tile — the cost volume is linear in the first and quadratic in the second, as set out in [GPU acceleration for dense matching in Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/gpu-acceleration-for-dense-matching-in-python/).
- **Failures only when the fleet is busy.** Multiple workers are sharing one device. Gate matching to one worker per device with the same host-wide lock used for the [memory-bound stage in the scheduler](https://www.dronephotogrammetry.org/core-photogrammetry-fundamentals-for-python-pipelines/orchestrating-photogrammetry-jobs-with-python-schedulers/); a device is a single scarce resource in exactly the same sense as host RAM.
- **The card is fine and the host runs out instead.** The downloaded disparity maps are accumulating on the host. Write each one out as it is produced rather than collecting them, which is the same out-of-core discipline used in [memory management for large point clouds](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/memory-management-for-large-point-clouds/).

## Related

- [GPU acceleration for dense matching in Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/gpu-acceleration-for-dense-matching-in-python/)
- [Detecting CUDA availability and falling back to CPU](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/gpu-acceleration-for-dense-matching-in-python/detecting-cuda-availability-and-falling-back-to-cpu/)
- [Reducing RAM usage during dense matching](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/parallel-processing-strategies-for-alignment/reducing-ram-usage-during-dense-matching/)

← [GPU Acceleration for Dense Matching in Python](https://www.dronephotogrammetry.org/automated-image-alignment-feature-matching-workflows/gpu-acceleration-for-dense-matching-in-python/)

<svg viewBox="0 0 860 380" role="img" aria-labelledby="halo2-t halo2-d" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;font-family:var(--font-sans)">
  <title id="halo2-t">Fixed tiles with a halo, including the padded trailing tile</title>
  <desc id="halo2-d">An image covered by a grid of identically sized tiles that overlap by a halo. The trailing tiles at the right and bottom edges extend past the image and are padded rather than shrunk, so every allocation is the same size. Within each tile, an inner region is marked as written to the output and an outer band as discarded, because estimates there come from a truncated support region. A note states that padding costs a little compute and preserves the single-allocation-size property that prevents fragmentation.</desc>
  <rect class="svg-canvas" x="0" y="0" width="860" height="380" fill="var(--surface)"/>
  <path d="M60,60 H620 V300 H60 Z" fill="var(--surface-2)" stroke="var(--border-strong)" stroke-width="1.8"/>
  <text x="340" y="46" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--text)">image extent</text>
  <g fill="none" stroke="var(--primary)" stroke-width="1.5">
    <path d="M60,60 H260 V220 H60 Z"/>
    <path d="M220,60 H420 V220 H220 Z"/>
    <path d="M380,60 H580 V220 H380 Z"/>
    <path d="M60,180 H260 V340 H60 Z"/>
    <path d="M220,180 H420 V340 H220 Z"/>
    <path d="M380,180 H580 V340 H380 Z"/>
  </g>
  <g fill="var(--accent-green)" opacity="0.16">
    <path d="M220,60 H260 V340 H220 Z"/>
    <path d="M380,60 H420 V340 H380 Z"/>
    <path d="M60,180 H580 V220 H60 Z"/>
  </g>
  <g fill="var(--accent-gold)" opacity="0.18">
    <path d="M580,60 H620 V340 H580 Z"/>
    <path d="M60,300 H620 V340 H60 Z"/>
  </g>
  <text x="676" y="120" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-green)">halo — discarded</text>
  <text x="676" y="142" text-anchor="start" font-size="11.5" fill="var(--text)">estimates from a truncated</text>
  <text x="676" y="162" text-anchor="start" font-size="11.5" fill="var(--text)">support region</text>
  <text x="676" y="212" text-anchor="start" font-size="12" font-weight="700" fill="var(--accent-gold)">padding — beyond the image</text>
  <text x="676" y="234" text-anchor="start" font-size="11.5" fill="var(--text)">keeps every tile the same</text>
  <text x="676" y="254" text-anchor="start" font-size="11.5" fill="var(--text)">size, so the allocator sees</text>
  <text x="676" y="274" text-anchor="start" font-size="11.5" fill="var(--text)">one repeated request</text>
  <text x="430" y="366" text-anchor="middle" font-size="11.5" fill="var(--text-soft)">Shrinking the trailing tile instead would reintroduce the variable allocation sizes that cause the fragmentation in Figure 1.</text>
</svg>

*Figure 3 — Padding rather than shrinking the edge tiles is what keeps every device allocation identical. The extra compute is small; the fragmentation it avoids is what ends runs.*

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "HowTo",
  "name": "Fixing Out-of-Memory on the GPU During Dense Matching",
  "description": "Separate an oversized request, allocator fragmentation, and a shared-device race, then eliminate fragmentation with fixed-size reused device buffers and a padded tile grid.",
  "step": [
    {
      "@type": "HowToStep",
      "name": "Distinguish the three causes",
      "text": "Re-run the block: a request that is simply too large fails at the same pair every time, while fragmentation moves the failure and a shared-device race succeeds on retry."
    },
    {
      "@type": "HowToStep",
      "name": "Fix the tile size and reuse the buffers",
      "text": "Allocate device buffers once at a single tile size and upload into them, so the allocator sees one repeated request rather than a different size per pair."
    },
    {
      "@type": "HowToStep",
      "name": "Pad rather than shrink the trailing tiles",
      "text": "Pad edge tiles up to the fixed size and discard the padded region with the halo trim, since a shrunken final tile reintroduces variable allocation sizes."
    },
    {
      "@type": "HowToStep",
      "name": "Sample free device memory across the run",
      "text": "Record free memory every few pairs and require it to be flat; a downward trend identifies a reallocation or an accumulation long before it becomes fatal."
    }
  ]
}
</script>
