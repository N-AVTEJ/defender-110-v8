import { CONFIG, StageConfig } from '../config';
import { EngineAudio } from './engine';

export class StageAudioCues {
  private audio: EngineAudio;
  private captionEl: HTMLElement | null;

  constructor(audio: EngineAudio, captionEl: HTMLElement | null) {
    this.audio = audio;
    this.captionEl = captionEl;
  }

  private setCaption(text: string) {
    if (this.captionEl) {
      this.captionEl.textContent = text;
    }
  }

  public onStageEnter(stage: StageConfig, prev: StageConfig | null) {
    // Reverse-safe: scrolling back above Stage 4 shuts off the engine cleanly
    if (stage.id < 3) {
      this.audio.stopEngine();
    }

    switch (stage.audioCue) {
      case 'wind':
        this.audio.setCabinFilter(CONFIG.audio.exteriorCutoffHz);
        this.audio.setWindLevel(0.18);
        this.setCaption('[LOW WIND AMBIENCE]');
        break;

      case 'door_open':
        this.audio.setCabinFilter(CONFIG.audio.exteriorCutoffHz);
        this.audio.setWindLevel(0.14);
        if (!prev || prev.id < stage.id) {
          this.audio.playOneShot('door_open.wav');
          this.setCaption('[HEAVY DOOR UNLATCH + CHIME]');
        }
        break;

      case 'seated':
        if (!prev || prev.id < stage.id) {
          this.audio.playOneShot('door_close.wav');
        }
        this.audio.setCabinFilter(CONFIG.audio.seatedAmbienceCutoffHz, 0.3);
        this.audio.setWindLevel(0.05);
        this.setCaption('[DOOR THUD — CABIN SILENCED]');
        break;

      case 'engine_start':
        this.audio.setCabinFilter(CONFIG.audio.interiorCutoffHz, 0.25);
        this.setCaption('[5.0L V8 IGNITION READY]');
        break;

      case 'exterior':
        if (!prev || prev.id < stage.id) {
          this.audio.playOneShot('door_close.wav');
        }
        this.audio.setCabinFilter(CONFIG.audio.exteriorCutoffHz, 0.35);
        this.audio.startEngine();
        this.setCaption('[DOOR CLOSE — EXTERIOR V8 IDLE]');
        break;

      case 'rear_v8':
        this.audio.setCabinFilter(CONFIG.audio.exteriorCutoffHz, 0.2);
        this.audio.startEngine();
        this.setCaption('[QUAD EXHAUSTS — HOLD TO REV TO 7200 RPM]');
        break;
    }
  }
}
