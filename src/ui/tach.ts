import { CONFIG } from '../config';

export class Tachometer {
  private needleEl: SVGLineElement;
  private readoutEl: HTMLElement;
  private lastAriaUpdate = 0;

  constructor(mountEl: HTMLElement) {
    mountEl.innerHTML = `
      <div class="tach">
        <svg class="tach__svg" viewBox="0 0 220 220" aria-hidden="true">
          <circle class="tach__ring" cx="110" cy="110" r="96" />
          <path class="tach__redline" d="${this.describeArc(110, 110, 96, this.rpmToDeg(CONFIG.rev.redlineRpm), this.rpmToDeg(8000))}" />
          ${this.buildTicks()}
          <line id="tach-needle" class="tach__needle" x1="110" y1="110" x2="110" y2="26" />
          <circle class="tach__hub" cx="110" cy="110" r="7" />
        </svg>
        <div class="tach__digital mono">
          <span id="tach-readout" class="tach__value" aria-live="polite">0750</span>
          <span class="tach__unit">RPM &nbsp;×1000</span>
        </div>
      </div>
    `;
    this.needleEl = mountEl.querySelector('#tach-needle') as SVGLineElement;
    this.readoutEl = mountEl.querySelector('#tach-readout') as HTMLElement;
    this.update(CONFIG.rev.idleRpm);
  }

  private rpmToDeg(rpm: number): number {
    const clamped = Math.max(0, Math.min(8000, rpm));
    return -130 + (clamped / 8000) * 260;
  }

  private polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }

  private describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
    const start = this.polarToCartesian(cx, cy, r, endAngle);
    const end = this.polarToCartesian(cx, cy, r, startAngle);
    const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
    return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y}`;
  }

  private buildTicks(): string {
    let svg = '';
    for (let k = 0; k <= 8; k++) {
      const deg = this.rpmToDeg(k * 1000);
      const p1 = this.polarToCartesian(110, 110, 88, deg);
      const p2 = this.polarToCartesian(110, 110, 96, deg);
      const labelPos = this.polarToCartesian(110, 110, 74, deg);
      const isRed = k * 1000 >= CONFIG.rev.redlineRpm;
      svg += `<line class="tach__tick ${isRed ? 'is-red' : ''}" x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" />`;
      svg += `<text class="tach__num ${isRed ? 'is-red' : ''}" x="${labelPos.x}" y="${labelPos.y}">${k}</text>`;
    }
    return svg;
  }

  public update(rpm: number, limiterJitter = 0) {
    const deg = this.rpmToDeg(rpm) + limiterJitter;
    this.needleEl.style.transform = `rotate(${deg.toFixed(2)}deg)`;

    const now = performance.now();
    if (now - this.lastAriaUpdate > 120) {
      this.lastAriaUpdate = now;
      this.readoutEl.textContent = String(Math.round(rpm)).padStart(4, '0');
    }
  }
}
