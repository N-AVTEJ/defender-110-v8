import './styles/tokens.css';
import './styles/layout.css';
import './styles/type.css';
import './styles/motion.css';

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';

import { CONFIG } from './config';
import { FrameSequenceRenderer } from './scroll/sequence';
import { initScrollTimeline } from './scroll/timeline';
import { EngineAudio } from './audio/engine';
import { StageAudioCues } from './audio/cues';
import { Tachometer } from './ui/tach';
import { RevController } from './ui/revButton';
import { initCursor } from './ui/cursor';
import { initLoader } from './ui/loader';
import { initFilmGrain } from './ui/grain';

gsap.registerPlugin(ScrollTrigger);

function renderStage3Callouts() {
  const svg = document.getElementById('stage3-callouts-svg');
  const labelsWrap = document.getElementById('stage3-callouts-labels');
  if (!svg || !labelsWrap) return;

  svg.innerHTML = '';
  labelsWrap.innerHTML = '';

  CONFIG.stage3Callouts.forEach((c) => {
    const x1 = c.targetX * 10;
    const y1 = c.targetY * 5;
    const x2 = c.labelX * 10;
    const y2 = c.labelY * 5;

    svg.innerHTML += `
      <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(233,230,221,0.55)" stroke-width="1" />
      <circle cx="${x1}" cy="${y1}" r="4" fill="#e0702a" />
    `;

    const el = document.createElement('div');
    el.className = 'callout-tag mono reveal-item';
    el.style.left = `${c.labelX}%`;
    el.style.top = `${c.labelY}%`;
    el.textContent = c.label;
    labelsWrap.appendChild(el);
  });
}

async function bootstrap() {
  const isDevQuery = new URLSearchParams(window.location.search).get('dev') === '1';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const canvas = document.getElementById('sequence-canvas') as HTMLCanvasElement;
  const grainCanvas = document.getElementById('grain-canvas') as HTMLCanvasElement;
  const scrollStageEl = document.getElementById('scroll-stage') as HTMLElement;
  const hudStageEl = document.getElementById('hud-stage') as HTMLElement;
  const progressFillEl = document.getElementById('scroll-progress-fill') as HTMLElement;
  const stage4RpmEl = document.getElementById('stage4-rpm') as HTMLElement;
  const heatShimmerEl = document.getElementById('heat-shimmer') as HTMLElement;
  const tachMountEl = document.getElementById('tach-mount') as HTMLElement;
  const revBtnEl = document.getElementById('rev-button') as HTMLButtonElement;
  const revRingEl = document.getElementById('rev-button-progress') as unknown as SVGCircleElement;
  const muteBtnEl = document.getElementById('mute-toggle') as HTMLButtonElement;
  const devBadgeEl = document.getElementById('dev-badge') as HTMLElement;
  const devHudEl = document.getElementById('dev-hud') as HTMLElement;
  const pendingBadgeEl = document.getElementById('asset-pending-badge') as HTMLElement;
  const captionEl = document.getElementById('audio-caption') as HTMLElement;
  const cursorEl = document.getElementById('custom-cursor') as HTMLElement;

  renderStage3Callouts();
  initCursor(cursorEl);
  initFilmGrain(grainCanvas, reducedMotion);

  const loader = initLoader();
  const tach = new Tachometer(tachMountEl);
  const audio = new EngineAudio();
  const cues = new StageAudioCues(audio, captionEl);
  const sequence = new FrameSequenceRenderer(canvas, reducedMotion);

  // MOTION ASSET PENDING badge: only shown when in dev mode AND stage is pending (§1c, §5)
  pendingBadgeEl.hidden = true;

  await sequence.preload({
    onStage1Progress: (pct) => loader.setProgress(pct),
    onStage1Ready: () => loader.setProgress(100),
    onStageModeChange: (mode) => {
      // Badge only visible in ?dev=1 mode when stage is keyframes or pending (§1c)
      if (isDevQuery) {
        pendingBadgeEl.hidden = mode === 'sequence';
      }
    },
  });

  const soundOn = await loader.showEnter();
  const isAudioFallback = await audio.unlock(!soundOn);

  // Only show PROCEDURAL FALLBACK badge and dev HUD when ?dev=1 is present (§5)
  if (isDevQuery) {
    devHudEl.hidden = false;
    if (isAudioFallback) devBadgeEl.hidden = false;
  }

  const syncMuteLabel = () => {
    const muted = audio.isMuted();
    muteBtnEl.textContent = muted ? 'SOUND: OFF' : 'SOUND: ON';
    muteBtnEl.setAttribute('aria-pressed', String(muted));
  };
  syncMuteLabel();

  muteBtnEl.addEventListener('click', () => {
    audio.toggleMute();
    syncMuteLabel();
  });

  document.addEventListener('visibilitychange', () => {
    audio.setTabVisible(!document.hidden);
  });

  if (!reducedMotion) {
    // Lenis config: lerp 0.08, wheelMultiplier 0.9, syncTouch true (§4)
    const lenis = new Lenis({
      lerp: 0.08,
      wheelMultiplier: 0.9,
      syncTouch: true,
    });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((time) => {
      lenis.raf(time * 1000);
    });
    gsap.ticker.lagSmoothing(0);
  }

  const rev = new RevController(revBtnEl, revRingEl, (intensity) => {
    audio.triggerOverrunPops(intensity);
  });

  let currentStageId = 0;

  initScrollTimeline(
    scrollStageEl,
    {
      // Wire scroll velocity into renderer for motion-blur (§4)
      onFrameTarget: (frame, velocity) => sequence.setTargetFrame(frame, velocity),
      onStageChange: (stage, prev) => {
        currentStageId = stage.id;
        hudStageEl.textContent = stage.label;
        cues.onStageEnter(stage, prev);
        rev.setEnabled(stage.id === 5);
        heatShimmerEl.classList.toggle('is-active', stage.id === 5);
        // Badge only in dev mode (§1c)
        if (isDevQuery) {
          const mode = sequence.getStageMode(stage.id);
          pendingBadgeEl.hidden = mode === 'sequence';
        }
      },
      getTotalScrollHeightVh: () => sequence.getTotalScrollHeightVh(),
      getTotalFrames: () => sequence.getTotalFrames(),
      getStageRange: (stageId) => sequence.getStageRange(stageId),
      onProgress: (p) => {
        progressFillEl.style.transform = `scaleX(${p})`;
      },
      onStage4Progress: (local) => {
        const rpm = Math.round(Math.min(1, local * 1.4) * CONFIG.rev.idleRpm);
        stage4RpmEl.textContent = String(rpm).padStart(3, '0');
      },
    },
    reducedMotion
  );

  cues.onStageEnter(CONFIG.stages[0], null);
  sequence.start();

  let lastTime = performance.now();
  const tick = (now: number) => {
    const dt = (now - lastTime) / 1000;
    lastTime = now;

    let displayRpm = 0;

    if (currentStageId >= 3) {
      // Stage 4 start sound triggers when global frame passes startFrame (§6)
      const currentFrame = sequence.getCurrentFrame();
      if (currentStageId === 3 && currentFrame < CONFIG.startFrame) {
        audio.stopEngine();
      } else {
        if (audio.getState() === 'OFF') {
          audio.startEngine();
          if (currentStageId === 3) {
            captionEl.textContent = '[5.0L V8 CRANK — CATCH — 750 RPM IDLE]';
          }
        }
      }

      const state = rev.step(dt);
      displayRpm = state.rpm;
      audio.updateEngine(state.rpm, state.throttle, state.limiterActive, state.limiterCut);

      if (currentStageId === 5) {
        tach.update(state.rpm, state.limiterJitter);
      }

      const rpmNorm = (state.rpm - CONFIG.rev.idleRpm) / (CONFIG.rev.maxRpm - CONFIG.rev.idleRpm);
      const shake = 0.9 + Math.max(0, rpmNorm) * 2.8;
      const flash = state.limiterActive && state.limiterCut ? 1 : 0;
      sequence.setEffects(shake, flash);

      if (currentStageId === 5) {
        heatShimmerEl.style.opacity = String(0.28 + Math.max(0, rpmNorm) * 0.55);
      }
    } else {
      sequence.setEffects(0, 0);
    }

    // Dev HUD: global frame, measured fps, stage, mode (§5 — only with ?dev=1)
    if (isDevQuery) {
      const mode = sequence.getStageMode(currentStageId);
      const fps = sequence.getMeasuredFps();
      devHudEl.textContent = `F:${String(sequence.getCurrentFrame()).padStart(4, '0')} | FPS:${fps} | S:${currentStageId + 1} | ${mode.toUpperCase()} | ${Math.round(displayRpm)} RPM | ${audio.getState()}`;
    }

    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

void bootstrap();
