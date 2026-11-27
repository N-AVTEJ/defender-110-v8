import { CONFIG } from '../config';

export type EngineState = 'OFF' | 'CRANKING' | 'IDLE' | 'REVVING' | 'LIMITER' | 'DECEL';

interface LoadedBand {
  rpm: number;
  buffer: AudioBuffer;
  source?: AudioBufferSourceNode;
  gain?: GainNode;
}

export class EngineAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private cabinFilter: BiquadFilterNode | null = null;
  private lowShelf: BiquadFilterNode | null = null;
  private shaper: WaveShaperNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  private onBands: LoadedBand[] = [];
  private offBands: LoadedBand[] = [];
  private popBuffers: AudioBuffer[] = [];
  private fxBuffers = new Map<string, AudioBuffer>();
  private scBuffer: AudioBuffer | null = null;
  private scSource: AudioBufferSourceNode | null = null;
  private scGain: GainNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private windGain: GainNode | null = null;

  // Improved procedural V8 fallback (no harsh square-wave buzz)
  private fallbackActive = false;
  private fbOscs: OscillatorNode[] = [];
  private fbScOsc: OscillatorNode | null = null;
  private fbScGain: GainNode | null = null;
  private fbNoiseGain: GainNode | null = null;
  private fbLfo: OscillatorNode | null = null;
  private fbEngineGain: GainNode | null = null;

  private state: EngineState = 'OFF';
  private muted = false;
  private unlocked = false;
  private crankTimer: number | null = null;

  constructor() {
    this.muted = localStorage.getItem(CONFIG.audio.storageMuteKey) === 'true';
  }

  public getState(): EngineState {
    return this.state;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public isFallback(): boolean {
    return this.fallbackActive;
  }

  public async unlock(startMuted: boolean): Promise<boolean> {
    if (this.unlocked) return this.fallbackActive;
    this.muted = startMuted;
    localStorage.setItem(CONFIG.audio.storageMuteKey, String(this.muted));

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.buildMasterChain();
    await this.loadAllSamples();
    this.unlocked = true;
    this.applyMuteState();
    return this.fallbackActive;
  }

  private buildMasterChain() {
    if (!this.ctx) return;
    const ctx = this.ctx;

    this.cabinFilter = ctx.createBiquadFilter();
    this.cabinFilter.type = 'lowpass';
    this.cabinFilter.frequency.value = CONFIG.audio.exteriorCutoffHz;
    this.cabinFilter.Q.value = 0.7;

    this.lowShelf = ctx.createBiquadFilter();
    this.lowShelf.type = 'lowshelf';
    this.lowShelf.frequency.value = CONFIG.audio.lowShelfHz;
    this.lowShelf.gain.value = CONFIG.audio.lowShelfGainDb;

    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = this.makeSaturationCurve(10);
    this.shaper.oversample = '2x';

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.006;
    this.compressor.release.value = 0.12;

    const convolver = ctx.createConvolver();
    convolver.buffer = this.createShortIR(ctx, 0.42, 2.8);

    const dryGain = ctx.createGain();
    dryGain.gain.value = 1 - CONFIG.audio.reverbWet;
    const wetGain = ctx.createGain();
    wetGain.gain.value = CONFIG.audio.reverbWet;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.85;

    this.cabinFilter.connect(this.lowShelf);
    this.lowShelf.connect(this.shaper);
    this.shaper.connect(this.compressor);

    this.compressor.connect(dryGain);
    this.compressor.connect(convolver);
    convolver.connect(wetGain);

    dryGain.connect(this.masterGain);
    wetGain.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);
  }

  private makeSaturationCurve(amount: number): Float32Array<ArrayBuffer> {
    const samples = 1024;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  private createShortIR(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return buffer;
  }

  private async fetchAudio(file: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const res = await fetch(`/audio/${file}`);
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      return await this.ctx.decodeAudioData(buf);
    } catch {
      return null;
    }
  }

  private async loadAllSamples() {
    const probe = await this.fetchAudio('idle_ext.wav');
    if (!probe) {
      this.fallbackActive = true;
      console.warn(
        '[EngineAudio] Real Defender V8 audio samples not found in /public/audio/. Using PROCEDURAL FALLBACK V8 model.'
      );
      this.initProceduralFallback();
      return;
    }

    for (const b of CONFIG.audio.onBands) {
      const buffer = b.file === 'idle_ext.wav' ? probe : await this.fetchAudio(b.file);
      if (buffer) this.onBands.push({ rpm: b.rpm, buffer });
    }
    for (const b of CONFIG.audio.offBands) {
      const buffer = b.file === 'idle_ext.wav' ? probe : await this.fetchAudio(b.file);
      if (buffer) this.offBands.push({ rpm: b.rpm, buffer });
    }

    this.scBuffer = await this.fetchAudio('sc_whine.wav');
    for (const popFile of CONFIG.audio.popFiles) {
      const buf = await this.fetchAudio(popFile);
      if (buf) this.popBuffers.push(buf);
    }
    for (const fx of ['startup.wav', 'door_open.wav', 'door_close.wav', 'wind.wav']) {
      const buf = await this.fetchAudio(fx);
      if (buf) this.fxBuffers.set(fx, buf);
    }

    // Pre-start seamless sample loops at 0 gain so state transitions never stack nodes
    const initBands = (bands: LoadedBand[]) => {
      bands.forEach((b) => {
        if (!this.ctx || !this.cabinFilter) return;
        const src = this.ctx.createBufferSource();
        src.buffer = b.buffer;
        src.loop = true;
        const g = this.ctx.createGain();
        g.gain.value = 0;
        src.connect(g);
        g.connect(this.cabinFilter);
        src.start();
        b.source = src;
        b.gain = g;
      });
    };
    initBands(this.onBands);
    initBands(this.offBands);

    if (this.scBuffer && this.ctx && this.cabinFilter) {
      const scSrc = this.ctx.createBufferSource();
      scSrc.buffer = this.scBuffer;
      scSrc.loop = true;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = CONFIG.audio.scHighpassHz;
      this.scGain = this.ctx.createGain();
      this.scGain.gain.value = 0;
      scSrc.connect(hp);
      hp.connect(this.scGain);
      this.scGain.connect(this.cabinFilter);
      scSrc.start();
      this.scSource = scSrc;
    }
  }

  private initProceduralFallback() {
    if (!this.ctx || !this.cabinFilter) return;
    const ctx = this.ctx;

    this.fbEngineGain = ctx.createGain();
    this.fbEngineGain.gain.value = 0;
    this.fbEngineGain.connect(this.cabinFilter);

    // Warm low-pass shaper to eliminate harsh digital buzz
    const warmFilter = ctx.createBiquadFilter();
    warmFilter.type = 'lowpass';
    warmFilter.frequency.value = 420;
    warmFilter.Q.value = 1.2;
    warmFilter.connect(this.fbEngineGain);

    // Cross-plane 5.0L V8 firing harmonics (strong 60-120Hz low end, no square wave)
    const ratios = [0.5, 1.0, 1.5, 2.0, 2.5];
    const gains = [0.55, 0.65, 0.25, 0.18, 0.1];
    const types: OscillatorType[] = ['sine', 'triangle', 'sawtooth', 'triangle', 'sawtooth'];

    // Uneven cross-plane burble modulation at idle
    this.fbLfo = ctx.createOscillator();
    this.fbLfo.frequency.value = 9.5;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.06;
    this.fbLfo.connect(lfoGain);
    lfoGain.connect(this.fbEngineGain.gain);
    this.fbLfo.start();

    ratios.forEach((ratio, idx) => {
      const osc = ctx.createOscillator();
      osc.type = types[idx];
      osc.frequency.value = 50 * ratio;
      const g = ctx.createGain();
      g.gain.value = gains[idx];
      osc.connect(g);
      g.connect(warmFilter);
      osc.start();
      this.fbOscs.push(osc);
    });

    // Bandpass exhaust air/rumble noise
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 240;
    noiseFilter.Q.value = 0.85;

    this.fbNoiseGain = ctx.createGain();
    this.fbNoiseGain.gain.value = 0.08;
    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(this.fbNoiseGain);
    this.fbNoiseGain.connect(this.fbEngineGain);
    noiseSrc.start();

    // Supercharger whine (sawtooth -> 1.5kHz highpass, gain rises with throttle)
    this.fbScOsc = ctx.createOscillator();
    this.fbScOsc.type = 'sawtooth';
    this.fbScOsc.frequency.value = 1800;
    const scHp = ctx.createBiquadFilter();
    scHp.type = 'highpass';
    scHp.frequency.value = CONFIG.audio.scHighpassHz;
    this.fbScGain = ctx.createGain();
    this.fbScGain.gain.value = 0;
    this.fbScOsc.connect(scHp);
    scHp.connect(this.fbScGain);
    this.fbScGain.connect(this.fbEngineGain);
    this.fbScOsc.start();
  }

  /** State machine transition: OFF -> CRANKING -> IDLE (guarded against stacking) */
  public startEngine() {
    if (!this.ctx || this.state !== 'OFF') return;
    this.state = 'CRANKING';
    this.playOneShot('startup.wav');

    if (this.crankTimer) window.clearTimeout(this.crankTimer);
    this.crankTimer = window.setTimeout(() => {
      if (this.state === 'CRANKING') {
        this.state = 'IDLE';
      }
    }, 850);
  }

  /** Reverse-safe shutdown: scrolling back above S4 stops engine cleanly to OFF */
  public stopEngine() {
    if (!this.ctx || this.state === 'OFF') return;
    if (this.crankTimer) {
      window.clearTimeout(this.crankTimer);
      this.crankTimer = null;
    }
    this.state = 'OFF';
    const now = this.ctx.currentTime;

    if (this.fallbackActive) {
      this.fbEngineGain?.gain.setTargetAtTime(0, now, 0.08);
      this.fbScGain?.gain.setTargetAtTime(0, now, 0.05);
    } else {
      this.onBands.forEach((b) => b.gain?.gain.setTargetAtTime(0, now, 0.08));
      this.offBands.forEach((b) => b.gain?.gain.setTargetAtTime(0, now, 0.08));
      this.scGain?.gain.setTargetAtTime(0, now, 0.06);
    }
  }

  public updateEngine(rpm: number, throttle: number, limiterActive: boolean, limiterCut: boolean) {
    if (!this.ctx || this.state === 'OFF') return;

    // Update state machine
    if (this.state !== 'CRANKING') {
      if (limiterActive) this.state = 'LIMITER';
      else if (throttle > 0.15) this.state = 'REVVING';
      else if (rpm > CONFIG.rev.idleRpm + 200) this.state = 'DECEL';
      else this.state = 'IDLE';
    }

    const now = this.ctx.currentTime;
    const normRpm = Math.max(
      0,
      Math.min(1, (rpm - CONFIG.rev.idleRpm) / (CONFIG.rev.maxRpm - CONFIG.rev.idleRpm))
    );

    if (limiterCut) {
      this.masterGain?.gain.setTargetAtTime(this.muted ? 0 : 0.35, now, 0.015);
    } else {
      this.masterGain?.gain.setTargetAtTime(this.muted ? 0 : 0.85, now, 0.025);
    }

    if (this.fallbackActive) {
      const firingHz = (rpm / 60) * 4;
      const ratios = [0.5, 1.0, 1.5, 2.0, 2.5];
      this.fbOscs.forEach((osc, i) => {
        osc.frequency.setTargetAtTime(Math.max(20, firingHz * ratios[i]), now, 0.025);
      });
      this.fbLfo?.frequency.setTargetAtTime(8 + normRpm * 20, now, 0.04);
      this.fbEngineGain?.gain.setTargetAtTime(0.26 + normRpm * 0.32 + throttle * 0.12, now, 0.03);
      this.fbNoiseGain?.gain.setTargetAtTime(0.08 + normRpm * 0.22 + throttle * 0.1, now, 0.03);
      this.fbScOsc?.frequency.setTargetAtTime(1600 + normRpm * 4200, now, 0.03);
      this.fbScGain?.gain.setTargetAtTime(throttle * normRpm * 0.075, now, 0.04);
      return;
    }

    const applyBandSet = (bands: LoadedBand[], weight: number) => {
      if (bands.length === 0) return;
      let lowerIdx = 0;
      for (let i = 0; i < bands.length - 1; i++) {
        if (rpm >= bands[i].rpm) lowerIdx = i;
      }
      const upperIdx = Math.min(bands.length - 1, lowerIdx + 1);
      const lower = bands[lowerIdx];
      const upper = bands[upperIdx];
      const span = Math.max(1, upper.rpm - lower.rpm);
      const t = lowerIdx === upperIdx ? 0 : Math.max(0, Math.min(1, (rpm - lower.rpm) / span));

      const gainLow = Math.cos(t * Math.PI * 0.5) * weight;
      const gainHigh = Math.sin(t * Math.PI * 0.5) * weight;

      bands.forEach((b, idx) => {
        if (!b.gain || !b.source) return;
        const targetGain = idx === lowerIdx ? gainLow : idx === upperIdx ? gainHigh : 0;
        b.gain.gain.setTargetAtTime(targetGain, now, 0.03);
        const rate = Math.max(
          CONFIG.audio.pitchClampMin,
          Math.min(CONFIG.audio.pitchClampMax, rpm / b.rpm)
        );
        b.source.playbackRate.setTargetAtTime(rate, now, 0.025);
      });
    };

    applyBandSet(this.onBands, 0.25 + throttle * 0.75);
    applyBandSet(this.offBands, (1 - throttle) * 0.75);

    if (this.scGain && this.scSource) {
      this.scGain.gain.setTargetAtTime(throttle * normRpm * 0.35, now, 0.04);
      this.scSource.playbackRate.setTargetAtTime(0.8 + normRpm * 0.85, now, 0.03);
    }
  }

  public setCabinFilter(cutoffHz: number, timeConstant = 0.25) {
    if (!this.ctx || !this.cabinFilter) return;
    this.cabinFilter.frequency.setTargetAtTime(cutoffHz, this.ctx.currentTime, timeConstant);
  }

  public setWindLevel(level: number) {
    if (!this.ctx || !this.cabinFilter) return;
    if (!this.windSource && this.fxBuffers.has('wind.wav')) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.fxBuffers.get('wind.wav')!;
      src.loop = true;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0;
      src.connect(this.windGain);
      this.windGain.connect(this.cabinFilter);
      src.start();
      this.windSource = src;
    }
    this.windGain?.gain.setTargetAtTime(level, this.ctx.currentTime, 0.3);
  }

  public playOneShot(name: 'startup.wav' | 'door_open.wav' | 'door_close.wav') {
    if (!this.ctx || !this.cabinFilter) return;
    const buf = this.fxBuffers.get(name);
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = 0.7;
      src.connect(g);
      g.connect(this.cabinFilter);
      src.start();
      return;
    }

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    if (name === 'door_open.wav' || name === 'door_close.wav') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(name === 'door_close.wav' ? 92 : 135, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.14);
      g.gain.setValueAtTime(0.3, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(g);
      g.connect(this.cabinFilter);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (name === 'startup.wav') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(36, now);
      osc.frequency.linearRampToValueAtTime(92, now + 0.42);
      osc.frequency.exponentialRampToValueAtTime(50, now + 0.85);
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
      osc.connect(g);
      g.connect(this.cabinFilter);
      osc.start(now);
      osc.stop(now + 0.92);
    }
  }

  public triggerOverrunPops(intensity: number) {
    if (!this.ctx || !this.cabinFilter || this.muted) return;
    const count = 3 + Math.floor(Math.random() * 5);
    const now = this.ctx.currentTime;

    for (let i = 0; i < count; i++) {
      const delay = 0.08 + i * (0.09 + Math.random() * 0.11);
      if (this.popBuffers.length > 0) {
        const buf = this.popBuffers[Math.floor(Math.random() * this.popBuffers.length)];
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const g = this.ctx.createGain();
        g.gain.value = Math.min(0.85, 0.35 + intensity * 0.5);
        src.connect(g);
        g.connect(this.cabinFilter);
        src.start(now + delay);
      } else {
        const len = Math.floor(this.ctx.sampleRate * 0.032);
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let j = 0; j < len; j++) {
          d[j] = (Math.random() * 2 - 1) * Math.exp(-j / (len * 0.25));
        }
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 550 + Math.random() * 650;
        const g = this.ctx.createGain();
        g.gain.value = Math.min(0.45, 0.18 + intensity * 0.32);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.cabinFilter);
        src.start(now + delay);
      }
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    localStorage.setItem(CONFIG.audio.storageMuteKey, String(this.muted));
    this.applyMuteState();
    return this.muted;
  }

  private applyMuteState() {
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.04);
  }

  public setTabVisible(visible: boolean) {
    if (!this.ctx) return;
    if (!visible && this.ctx.state === 'running') {
      void this.ctx.suspend();
    } else if (visible && this.ctx.state === 'suspended' && this.unlocked) {
      void this.ctx.resume();
    }
  }
}
