import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { CONFIG, StageConfig } from '../config';
import { StageFrameRange } from './sequence';

gsap.registerPlugin(ScrollTrigger);

export interface TimelineCallbacks {
  onFrameTarget: (frame: number, velocity: number) => void;
  onStageChange: (stage: StageConfig, prevStage: StageConfig | null) => void;
  onProgress: (progress: number) => void;
  onStage4Progress: (localProgress: number) => void;
  getTotalScrollHeightVh: () => number;
  getTotalFrames: () => number;
  getStageRange: (stageId: number) => StageFrameRange;
}

export function initScrollTimeline(
  stageEl: HTMLElement,
  callbacks: TimelineCallbacks,
  reducedMotion: boolean
) {
  const overlays = Array.from(stageEl.querySelectorAll<HTMLElement>('.stage-overlay'));
  const ticks = Array.from(document.querySelectorAll<HTMLElement>('.stage-rail__tick'));
  let activeStageId = -1;
  let lastProgress = 0;
  let lastProgressTime = performance.now();
  let scrollVelocity = 0; // frames/second estimate

  const setOverlayVisibility = (stageId: number) => {
    overlays.forEach((el, idx) => {
      const isActive = idx === stageId;
      el.classList.toggle('is-active', isActive);
      el.setAttribute('aria-hidden', String(!isActive));
    });
    ticks.forEach((tick, idx) => {
      tick.classList.toggle('is-active', idx === stageId);
    });
  };

  setOverlayVisibility(0);

  const totalHeightVh = callbacks.getTotalScrollHeightVh();

  const tl = gsap.timeline({
    scrollTrigger: {
      trigger: stageEl,
      start: 'top top',
      end: `+=${totalHeightVh}%`,
      pin: true,
      // scrub: true — Lenis already smooths; do not stack heavy scrub on top (§4)
      scrub: reducedMotion ? false : true,
      anticipatePin: 1,
      onUpdate: (self) => {
        const p = self.progress;

        // Estimate scroll velocity in frames/second
        const now = performance.now();
        const dtMs = now - lastProgressTime;
        if (dtMs > 0) {
          const dprogress = Math.abs(p - lastProgress);
          const dframes = dprogress * callbacks.getTotalFrames();
          scrollVelocity = (dframes / dtMs) * 1000;
        }
        lastProgress = p;
        lastProgressTime = now;

        callbacks.onProgress(p);

        const stage =
          CONFIG.stages.find((s, i) =>
            i === CONFIG.stages.length - 1 ? p >= s.startPct : p >= s.startPct && p < s.endPct
          ) ?? CONFIG.stages[0];

        if (stage.id !== activeStageId) {
          const prev = activeStageId >= 0 ? CONFIG.stages[activeStageId] : null;
          activeStageId = stage.id;
          setOverlayVisibility(stage.id);
          callbacks.onStageChange(stage, prev);
        }

        // Global chained timeline (§3): map scroll progress through stage with 6% hold zone at stage ends
        const span = stage.endPct - stage.startPct;
        const rawLocal = Math.max(0, Math.min(1, (p - stage.startPct) / span));
        const activeSpan = 1 - stage.restPct;
        const clampedLocal = Math.min(1, rawLocal / activeSpan);

        const range = callbacks.getStageRange(stage.id);
        const frame = range.startFrame + clampedLocal * (range.endFrame - range.startFrame);
        callbacks.onFrameTarget(frame, scrollVelocity);

        if (stage.id === 3) {
          callbacks.onStage4Progress(clampedLocal);
        }
      },
    },
  });

  tl.to({}, { duration: 1 });
  return tl;
}
