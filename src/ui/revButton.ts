import { CONFIG } from '../config';

export interface RevUpdate {
  rpm: number;
  throttle: number;
  limiterActive: boolean;
  limiterCut: boolean;
  limiterJitter: number;
}

export class RevController {
  private button: HTMLButtonElement;
  private ringProgress: SVGCircleElement;
  private ringCircumference: number;

  private holding = false;
  private enabled = false;
  private rpm: number = CONFIG.rev.idleRpm;
  private throttle = 0;
  private undershootPhase = false;
  private limiterClock = 0;
  private lastVibe = 0;

  private onPop: (intensity: number) => void;

  constructor(
    button: HTMLButtonElement,
    ringProgress: SVGCircleElement,
    onPop: (intensity: number) => void
  ) {
    this.button = button;
    this.ringProgress = ringProgress;
    this.onPop = onPop;

    const r = Number(ringProgress.getAttribute('r')) || 74;
    this.ringCircumference = 2 * Math.PI * r;
    this.ringProgress.style.strokeDasharray = `${this.ringCircumference}`;
    this.ringProgress.style.strokeDashoffset = `${this.ringCircumference}`;

    this.bindEvents();
  }

  private bindEvents() {
    const startHold = () => {
      if (!this.enabled) return;
      this.holding = true;
      this.undershootPhase = false;
      this.button.classList.add('is-holding');
    };

    const endHold = () => {
      if (!this.holding) return;
      this.holding = false;
      this.button.classList.remove('is-holding');
      if (this.rpm > 2800) {
        this.undershootPhase = true;
        const intensity = Math.min(1, (this.rpm - 2500) / (CONFIG.rev.maxRpm - 2500));
        this.onPop(intensity);
      }
    };

    this.button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.button.setPointerCapture(e.pointerId);
      startHold();
    });
    this.button.addEventListener('pointerup', endHold);
    this.button.addEventListener('pointercancel', endHold);

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && this.enabled && !e.repeat) {
        e.preventDefault();
        startHold();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        endHold();
      }
    });
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled && this.holding) {
      this.holding = false;
      this.button.classList.remove('is-holding');
    }
  }

  public step(dt: number): RevUpdate {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.throttle += ((this.holding ? 1 : 0) - this.throttle) * Math.min(1, safeDt * 12);

    let limiterActive = false;
    let limiterCut = false;
    let limiterJitter = 0;

    const norm = (this.rpm - CONFIG.rev.idleRpm) / (CONFIG.rev.maxRpm - CONFIG.rev.idleRpm);

    if (this.holding) {
      const midrangeCurve = Math.sin(Math.max(0, Math.min(1, norm)) * Math.PI);
      const topTaper = norm > 0.8 ? 1 - (norm - 0.8) * CONFIG.rev.accelTopTaper : 1;
      const rate = (CONFIG.rev.accelBaseRate + midrangeCurve * CONFIG.rev.accelMidBoost) * topTaper;

      if (this.rpm >= CONFIG.rev.maxRpm - 40) {
        limiterActive = true;
        this.limiterClock += safeDt * CONFIG.rev.limiterHz * Math.PI * 2;
        const bounce = Math.sin(this.limiterClock);
        limiterCut = bounce < 0;
        this.rpm =
          CONFIG.rev.limiterFloorRpm +
          (bounce * 0.5 + 0.5) * (CONFIG.rev.maxRpm - CONFIG.rev.limiterFloorRpm);
        limiterJitter = bounce * 3.2;
      } else {
        this.rpm += (CONFIG.rev.maxRpm + 200 - this.rpm) * rate * safeDt;
      }
    } else {
      const target = this.undershootPhase ? CONFIG.rev.undershootRpm : CONFIG.rev.idleRpm;
      const rate = this.undershootPhase ? CONFIG.rev.decelRate : CONFIG.rev.idleHuntRate;
      this.rpm += (target - this.rpm) * rate * safeDt;

      if (this.undershootPhase && this.rpm <= CONFIG.rev.undershootRpm + 35) {
        this.undershootPhase = false;
      }
    }

    const jitter = (Math.random() * 2 - 1) * CONFIG.rev.jitterRpm;
    const displayRpm = Math.max(550, Math.min(CONFIG.rev.maxRpm, this.rpm + jitter));

    const fill = Math.max(
      0,
      Math.min(1, (displayRpm - CONFIG.rev.idleRpm) / (CONFIG.rev.maxRpm - CONFIG.rev.idleRpm))
    );
    this.ringProgress.style.strokeDashoffset = `${this.ringCircumference * (1 - fill)}`;

    if (this.holding && 'vibrate' in navigator) {
      const now = performance.now();
      if (now - this.lastVibe > 90) {
        this.lastVibe = now;
        navigator.vibrate(Math.round(8 + fill * 22));
      }
    }

    return {
      rpm: displayRpm,
      throttle: this.throttle,
      limiterActive,
      limiterCut,
      limiterJitter,
    };
  }
}
