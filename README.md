# DEFENDER 110 V8 — Scroll-Driven Interactive Experience

An Awwwards-grade, scroll-scrubbed photographic sequence and real-time Web Audio engine for the **Land Rover Defender 110 V8** (5.0L Supercharged AJ-V8 Gen III).

## Quick Start

```bash
npm install
npm run dev
```

- **Default URL (`/`):** Clean, production-grade UI with zero dev text or gray test frames.
- **Dev HUD (`/?dev=1`):** Enables the subtle 11px corner HUD (frame index, stage, RPM, audio state) and the `PROCEDURAL FALLBACK` badge if WAV samples are not yet loaded.

---

## Where to Put Files (Auto-Detected Asset Modes)

Swapping in real photographic assets requires **zero code changes**:

| Mode | Where to Put Files | Build Command | Runtime Behavior |
| :--- | :--- | :--- | :--- |
| **Mode A (Preferred)** | `public/frames/stage1/0001.webp` … `stage6/0480.webp` (plus `stageN-mobile/` 960px) | None (auto-detected) | Full 60fps DPR-aware `ImageBitmap` scrubbing + 6-frame boundary crossfade |
| **Mode B (Keyframes)** | `public/keyframes/stage1_a.webp`, `stage1_b.webp` (optional `_c`, `_d`) | `npm run build:frames` (optional `ffmpeg` `minterpolate`) | Uses interpolated frames if built, or falls back to runtime dolly scale/pan + crossfade |
| **Mode C (Video Clips)** | `public/video/stage1.mp4` … `stage6.mp4` | `npm run extract:frames` | Extracts 30fps 1920px desktop + 960px mobile WebP sequences |
| **Audio Samples** | `public/audio/*.wav` (`idle_ext.wav`, `on_1500.wav`…`on_7200_limiter.wav`, `sc_whine.wav`, `pops_01..08.wav`, etc.) | None (auto-detected) | Equal-power RPM-banded crossfading; falls back to procedural V8 model if missing |

Check which mode each stage is using at any time:
```bash
npm run check:assets
```

---

## Tuning Constants (`src/config.ts`)
- **Scroll & Transitions:** `CONFIG.scroll.totalHeightVh` (`900`), `scrub` (`1.2`), `frameLerp` (`0.12`), `boundaryCrossfadeFrames` (`6`).
- **Stage 3 Callouts:** `CONFIG.stage3Callouts` holds `%` coordinates (`targetX`, `targetY`, `labelX`, `labelY`) so the drawn SVG lines can be aligned to the Pivi Pro screen and fixed center console once real interior frames are dropped in.
- **Rev Physics:** `CONFIG.rev` controls acceleration curve, `13.5 Hz` fuel-cut limiter bounce, and `600 RPM` decel undershoot.
