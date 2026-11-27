import { CONFIG, StageConfig } from '../config';

export type StageAssetMode = 'sequence' | 'keyframes' | 'pending';

export interface FrameManifest {
  stage: number;
  frameCount: number;
  width: number;
  height: number;
  fps: number;
}

export interface TimelineFrameEntry {
  stageId: number;
  desktopUrl: string;
  mobileUrl: string;
}

export interface StageFrameRange {
  stageId: number;
  startFrame: number; // 1-based global frame index
  endFrame: number;   // 1-based global frame index
}

export interface SequenceCallbacks {
  onStage1Progress: (pct: number) => void;
  onStage1Ready: () => void;
  onStageModeChange?: (mode: StageAssetMode) => void;
}

// LRU cache window: keep decoded bitmaps within ±N frames of current position.
const LRU_WINDOW = 120;

export class FrameSequenceRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  // Global frame (1-based) → ImageBitmap
  private bitmaps = new Map<number, ImageBitmap>();
  private loadingFrames = new Set<number>();
  private stageKeyframes = new Map<number, ImageBitmap>();
  private stageModes = new Map<number, StageAssetMode>();
  private manifests = new Map<number, FrameManifest>();

  // Chained global timeline (§3): concatenates stages, drops duplicated boundary frame
  private timelineFrames: TimelineFrameEntry[] = [];
  private stageRanges: StageFrameRange[] = [];
  private totalFrames: number = CONFIG.frames.total;
  private hasAnySequence = false;

  private isMobile: boolean;
  private reducedMotion: boolean;

  // Spring physics state (§4)
  private targetFrame = 1;
  private currentFrame = 1.0;
  private velocity = 0.0;
  private scrollVelocity = 0;

  private lastDrawnFrameExact = -1;
  private resizeTimer: number | null = null;
  private rafId: number | null = null;

  // Effects driven by scroll velocity and RPM
  private shakeAmp = 0;
  private limiterFlash = 0;

  // FPS measurement
  private fpsFrameCount = 0;
  private fpsLastTime = 0;
  private measuredFps = 0;

  private onStageModeChange?: (mode: StageAssetMode) => void;

  constructor(canvas: HTMLCanvasElement, reducedMotion: boolean) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2D Canvas context unavailable');
    this.ctx = ctx;
    this.reducedMotion = reducedMotion;
    this.isMobile = window.matchMedia(`(max-width: ${CONFIG.scroll.mobileBreakpointPx}px)`).matches;

    // Initialize default stage ranges from config until manifest is loaded
    this.stageRanges = CONFIG.stages.map((s) => ({
      stageId: s.id,
      startFrame: s.startFrame,
      endFrame: s.endFrame,
    }));

    this.resize();
    window.addEventListener('resize', this.handleResize, { passive: true });
  }

  private handleResize = () => {
    if (this.resizeTimer) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      this.isMobile = window.matchMedia(`(max-width: ${CONFIG.scroll.mobileBreakpointPx}px)`).matches;
      this.resize();
      this.lastDrawnFrameExact = -1;
    }, 120);
  };

  public resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  public getStageMode(stageId: number): StageAssetMode {
    return this.stageModes.get(stageId) ?? 'pending';
  }

  public getCurrentFrame(): number {
    return Math.round(this.currentFrame);
  }

  public getTotalFrames(): number {
    return this.totalFrames;
  }

  public getTotalScrollHeightVh(): number {
    if (!this.hasAnySequence) {
      return CONFIG.scroll.totalHeightVh;
    }
    // ~1.1 viewport heights per 100 frames (§4)
    return Math.max(400, Math.round((this.totalFrames / 100) * CONFIG.scroll.viewportHeightPerHundredFrames * 100));
  }

  public getStageRange(stageId: number): StageFrameRange {
    return (
      this.stageRanges.find((r) => r.stageId === stageId) ??
      this.stageRanges[0]
    );
  }

  public getMeasuredFps(): number {
    return this.measuredFps;
  }

  private getStageForFrame(frameNum: number): StageConfig {
    const range =
      this.stageRanges.find((r) => frameNum >= r.startFrame && frameNum <= r.endFrame) ??
      this.stageRanges[this.stageRanges.length - 1];
    return CONFIG.stages[range.stageId] ?? CONFIG.stages[CONFIG.stages.length - 1];
  }

  private frameUrl(globalFrame: number): string {
    const entry = this.timelineFrames[globalFrame - 1];
    if (entry) {
      return this.isMobile ? entry.mobileUrl : entry.desktopUrl;
    }
    const stage = this.getStageForFrame(globalFrame);
    const range = this.getStageRange(stage.id);
    const localFrame = Math.max(1, globalFrame - range.startFrame + 1);
    const padded = String(localFrame).padStart(4, '0');
    const variant = this.isMobile ? `${stage.folder}_m` : stage.folder;
    return `/frames/${variant}/${padded}.webp`;
  }

  private async fetchBitmap(url: string): Promise<ImageBitmap | null> {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('image')) return null;
      const blob = await res.blob();
      return await createImageBitmap(blob);
    } catch {
      return null;
    }
  }

  private async loadSingleFrame(frameNum: number): Promise<ImageBitmap | null> {
    if (frameNum < 1 || frameNum > this.totalFrames) return null;
    if (this.bitmaps.has(frameNum)) {
      return this.bitmaps.get(frameNum)!;
    }
    if (this.loadingFrames.has(frameNum)) return null;
    this.loadingFrames.add(frameNum);
    try {
      const bmp = await this.fetchBitmap(this.frameUrl(frameNum));
      if (bmp) {
        this.bitmaps.set(frameNum, bmp);
        this.evictLRU();
      }
      return bmp;
    } finally {
      this.loadingFrames.delete(frameNum);
    }
  }

  /** Evict bitmaps outside the LRU window around the current frame */
  private evictLRU() {
    if (this.bitmaps.size <= LRU_WINDOW * 2) return;
    const current = Math.round(this.currentFrame);
    for (const [f, bmp] of this.bitmaps) {
      if (Math.abs(f - current) > LRU_WINDOW) {
        bmp.close();
        this.bitmaps.delete(f);
      }
    }
  }

  private async tryFetchManifest(): Promise<FrameManifest[] | null> {
    try {
      const res = await fetch('/frames/manifest.json');
      if (!res.ok) return null;
      const data = await res.json();
      return Array.isArray(data) ? data : null;
    } catch {
      return null;
    }
  }

  /**
   * Build chained global timeline from manifest.json (§3).
   * Concatenates stages and drops the duplicated boundary frame (frame 1 of stage N+1)
   * when the previous stage also has sequence frames.
   */
  private buildGlobalTimeline() {
    if (this.manifests.size === 0) return;

    const frames: TimelineFrameEntry[] = [];
    const ranges: StageFrameRange[] = [];
    let prevHadFrames = false;

    for (const stage of CONFIG.stages) {
      const stageNum = stage.id + 1;
      const m = this.manifests.get(stageNum);
      if (m && m.frameCount > 0) {
        this.hasAnySequence = true;
        this.stageModes.set(stage.id, 'sequence');
        const startLocal = prevHadFrames && m.frameCount > 1 ? 2 : 1;
        const startGlobal = frames.length + 1;

        for (let lf = startLocal; lf <= m.frameCount; lf++) {
          const padded = String(lf).padStart(4, '0');
          frames.push({
            stageId: stage.id,
            desktopUrl: `/frames/${stage.folder}/${padded}.webp`,
            mobileUrl: `/frames/${stage.folder}_m/${padded}.webp`,
          });
        }

        const endGlobal = frames.length;
        ranges.push({ stageId: stage.id, startFrame: startGlobal, endFrame: endGlobal });
        prevHadFrames = true;
      } else {
        const fallbackCount = stage.endFrame - stage.startFrame + 1;
        const startGlobal = frames.length + 1;
        for (let lf = 1; lf <= fallbackCount; lf++) {
          const padded = String(lf).padStart(4, '0');
          frames.push({
            stageId: stage.id,
            desktopUrl: `/frames/${stage.folder}/${padded}.webp`,
            mobileUrl: `/frames/${stage.folder}_m/${padded}.webp`,
          });
        }
        ranges.push({ stageId: stage.id, startFrame: startGlobal, endFrame: frames.length });
        prevHadFrames = false;
      }
    }

    if (frames.length > 0) {
      this.timelineFrames = frames;
      this.stageRanges = ranges;
      this.totalFrames = frames.length;
    }
  }

  private async detectStageAssets(stage: StageConfig): Promise<StageAssetMode> {
    if (this.stageModes.get(stage.id) === 'sequence') {
      return 'sequence';
    }

    const range = this.getStageRange(stage.id);
    // Mode A: Probe first frame of stage
    const firstFrame = await this.loadSingleFrame(range.startFrame);
    if (firstFrame) {
      this.hasAnySequence = true;
      this.stageModes.set(stage.id, 'sequence');
      return 'sequence';
    }

    // Mode C: Temporary keyframe fallback (/public/keyframes/stageN_a.webp)
    const bmp = await this.fetchBitmap(`/keyframes/stage${stage.id + 1}_a.webp`);
    if (bmp) {
      this.stageKeyframes.set(stage.id, bmp);
      this.stageModes.set(stage.id, 'keyframes');
      return 'keyframes';
    }

    this.stageModes.set(stage.id, 'pending');
    return 'pending';
  }

  public async preload(callbacks: SequenceCallbacks): Promise<void> {
    this.onStageModeChange = callbacks.onStageModeChange;

    const manifestData = await this.tryFetchManifest();
    if (manifestData) {
      for (const entry of manifestData) {
        this.manifests.set(entry.stage, entry);
      }
      this.buildGlobalTimeline();
    }

    // Detect Stage 1 first
    const stage1 = CONFIG.stages[0];
    const stage1Range = this.getStageRange(stage1.id);
    const mode1 = await this.detectStageAssets(stage1);
    this.onStageModeChange?.(mode1);

    if (mode1 === 'sequence') {
      // Coarse pass: every 6th frame (§4)
      const coarseStep = CONFIG.scroll.preloadCoarseStep;
      const coarseFrames: number[] = [];
      for (let f = stage1Range.startFrame; f <= stage1Range.endFrame; f += coarseStep) {
        coarseFrames.push(f);
      }
      let loaded = 0;
      const batchSize = 8;
      for (let i = 0; i < coarseFrames.length; i += batchSize) {
        const batch = coarseFrames.slice(i, i + batchSize);
        await Promise.all(batch.map((f) => this.loadSingleFrame(f)));
        loaded += batch.length;
        callbacks.onStage1Progress(Math.min(50, Math.round((loaded / Math.max(1, coarseFrames.length)) * 50)));
      }

      // Dense pass: fill the rest of Stage 1
      const denseFrames: number[] = [];
      for (let f = stage1Range.startFrame; f <= stage1Range.endFrame; f++) {
        if (!this.bitmaps.has(f)) denseFrames.push(f);
      }
      loaded = 0;
      for (let i = 0; i < denseFrames.length; i += batchSize) {
        const batch = denseFrames.slice(i, i + batchSize);
        await Promise.all(batch.map((f) => this.loadSingleFrame(f)));
        loaded += batch.length;
        callbacks.onStage1Progress(50 + Math.min(50, Math.round((loaded / Math.max(1, denseFrames.length)) * 50)));
      }
    } else {
      callbacks.onStage1Progress(100);
    }

    callbacks.onStage1Ready();
    this.renderFrame(1, performance.now());

    // Stream remaining stages in background (§4)
    void this.streamRemainingStages();
  }

  private async streamRemainingStages() {
    const step = this.isMobile ? CONFIG.scroll.mobileFrameStep : 1;
    for (let i = 1; i < CONFIG.stages.length; i++) {
      const stage = CONFIG.stages[i];
      const range = this.getStageRange(stage.id);
      const mode = await this.detectStageAssets(stage);
      this.onStageModeChange?.(mode);
      if (mode === 'sequence') {
        // Coarse pass
        for (let f = range.startFrame; f <= range.endFrame; f += CONFIG.scroll.preloadCoarseStep * step) {
          await this.loadSingleFrame(f);
        }
        // Dense fill
        for (let f = range.startFrame; f <= range.endFrame; f += step) {
          if (!this.bitmaps.has(f)) await this.loadSingleFrame(f);
        }
      }
    }
  }

  public setTargetFrame(frame: number, scrollVelocity = 0) {
    this.targetFrame = Math.max(1, Math.min(this.totalFrames, frame));
    this.scrollVelocity = scrollVelocity;
    if (this.reducedMotion) {
      this.currentFrame = this.targetFrame;
    }
  }

  public setEffects(shakeAmp: number, limiterFlash: number) {
    this.shakeAmp = this.reducedMotion ? 0 : shakeAmp;
    this.limiterFlash = this.reducedMotion ? 0 : limiterFlash;
  }

  public start() {
    if (this.rafId !== null) return;
    let lastTime = performance.now();

    const loop = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));
      lastTime = now;

      if (!this.reducedMotion) {
        // Critically-damped spring: stiffness ~140, damping ~22 (§4)
        const { stiffness, damping, maxFramesPerTick } = CONFIG.spring;
        const force = stiffness * (this.targetFrame - this.currentFrame) - damping * this.velocity;
        this.velocity += force * dt;
        const maxVel = maxFramesPerTick / dt;
        this.velocity = Math.max(-maxVel, Math.min(maxVel, this.velocity));
        this.currentFrame += this.velocity * dt;
        this.currentFrame = Math.max(1, Math.min(this.totalFrames, this.currentFrame));
      } else {
        this.currentFrame = this.targetFrame;
        this.velocity = 0;
      }

      // On-demand decode near current position if evicted by LRU
      const nearestTarget = Math.round(this.currentFrame);
      if (this.hasAnySequence && !this.bitmaps.has(nearestTarget) && !this.loadingFrames.has(nearestTarget)) {
        void this.loadSingleFrame(nearestTarget);
      }

      // FPS measurement
      this.fpsFrameCount++;
      if (now - this.fpsLastTime >= 1000) {
        this.measuredFps = Math.round((this.fpsFrameCount * 1000) / (now - this.fpsLastTime));
        this.fpsFrameCount = 0;
        this.fpsLastTime = now;
      }

      const scrollShake = Math.abs(this.velocity) * 0.025 + Math.abs(this.scrollVelocity) * 0.003;
      const needsDynamicRedraw = this.shakeAmp > 0.05 || scrollShake > 0.05 || this.limiterFlash > 0.01;
      const frameDelta = Math.abs(this.currentFrame - this.lastDrawnFrameExact);
      if (frameDelta > 0.005 || needsDynamicRedraw) {
        this.lastDrawnFrameExact = this.currentFrame;
        this.renderFrame(this.currentFrame, now);
      }

      this.applyMotionBlur();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  /** CSS blur(0–1.5px) on canvas proportional to velocity (§4) */
  private applyMotionBlur() {
    if (this.reducedMotion) return;
    const absVel = Math.abs(this.velocity);
    const blurPx = Math.min(1.5, (absVel / 15) * 1.5);
    if (blurPx < 0.05) {
      this.canvas.style.filter = 'contrast(1.06) saturate(0.94) sepia(0.05)';
    } else {
      this.canvas.style.filter = `contrast(1.06) saturate(0.94) sepia(0.05) blur(${blurPx.toFixed(2)}px)`;
    }
  }

  private drawCover(bmp: ImageBitmap, alpha = 1, shakeX = 0, shakeY = 0) {
    const { width: cw, height: ch } = this.canvas;
    const imgRatio = bmp.width / bmp.height;
    const canvasRatio = cw / ch;

    let drawW = cw;
    let drawH = ch;
    if (canvasRatio > imgRatio) {
      drawW = cw;
      drawH = cw / imgRatio;
    } else {
      drawH = ch;
      drawW = ch * imgRatio;
    }

    const offsetX = (cw - drawW) * 0.5 + shakeX;
    const offsetY = (ch - drawH) * 0.5 + shakeY;

    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(bmp, offsetX, offsetY, drawW, drawH);
    this.ctx.restore();
  }

  private getNearestBitmap(frameNum: number): ImageBitmap | null {
    const rounded = Math.round(frameNum);
    if (this.bitmaps.has(rounded)) return this.bitmaps.get(rounded)!;
    for (let offset = 1; offset <= 16; offset++) {
      if (this.bitmaps.has(rounded - offset)) return this.bitmaps.get(rounded - offset)!;
      if (this.bitmaps.has(rounded + offset)) return this.bitmaps.get(rounded + offset)!;
    }
    return null;
  }

  /**
   * Sub-frame interpolation: blend floor(f) and ceil(f) with globalAlpha = fractional part (§4).
   */
  private renderSequenceFrame(exactFrame: number, shakeX: number, shakeY: number) {
    const lo = Math.floor(exactFrame);
    const hi = Math.min(this.totalFrames, lo + 1);
    const frac = exactFrame - lo;

    const bmpLo = this.getNearestBitmap(lo);
    const bmpHi = this.getNearestBitmap(hi);

    if (!bmpLo && !bmpHi) return;

    if (bmpLo) {
      this.drawCover(bmpLo, 1, shakeX, shakeY);
    }
    if (bmpHi && hi !== lo && frac > 0.01) {
      this.drawCover(bmpHi, frac, shakeX, shakeY);
    }
  }

  private renderFrame(exactFrame: number, now: number) {
    const { width: cw, height: ch } = this.canvas;
    const frameNum = Math.round(exactFrame);
    const stage = this.getStageForFrame(frameNum);
    const mode = this.getStageMode(stage.id);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    // Camera shake: subtle scroll-velocity shake + RPM shake (§4)
    const scrollShake = this.reducedMotion ? 0 : Math.min(1.5, Math.abs(this.velocity) * 0.025);
    const totalShake = this.shakeAmp + scrollShake;
    const shakeX = totalShake > 0.05 ? Math.sin(now * 0.055) * totalShake * dpr : 0;
    const shakeY = totalShake > 0.05 ? Math.cos(now * 0.071) * totalShake * dpr : 0;

    this.ctx.fillStyle = '#0b0d0c';
    this.ctx.fillRect(0, 0, cw, ch);

    if (mode === 'sequence') {
      // Global chained frame timeline: NO crossfades between stages (§3)
      this.renderSequenceFrame(exactFrame, shakeX, shakeY);
    } else if (mode === 'keyframes') {
      // Temporary keyframe still fallback — no zoom/crossfade hacks (§3)
      const bmp = this.stageKeyframes.get(stage.id);
      if (bmp) {
        this.drawCover(bmp, 1, shakeX, shakeY);
      }
    } else {
      // Graceful dark studio fallback
      const grad = this.ctx.createRadialGradient(
        cw * 0.5 + shakeX,
        ch * 0.46 + shakeY,
        cw * 0.04,
        cw * 0.5,
        ch * 0.5,
        cw * 0.72
      );
      grad.addColorStop(0, '#181d1a');
      grad.addColorStop(0.55, '#0f1210');
      grad.addColorStop(1, '#090b0a');
      this.ctx.fillStyle = grad;
      this.ctx.fillRect(0, 0, cw, ch);
    }

    // Shared color grade: slightly crushed blacks (§5)
    this.ctx.fillStyle = 'rgba(0, 0, 0, 0.04)';
    this.ctx.fillRect(0, 0, cw, ch);

    if (this.limiterFlash > 0.01) {
      this.ctx.fillStyle = `rgba(224, 112, 42, ${this.limiterFlash * 0.14})`;
      this.ctx.fillRect(0, 0, cw, ch);
    }
  }
}
