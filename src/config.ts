export type TextAnchor = 'bottom-left' | 'top-right' | 'top-left' | 'center-low';

export interface CalloutAnchor {
  id: string;
  label: string;
  targetX: number; // % over frame where the actual interior part sits
  targetY: number;
  labelX: number;  // % over frame where the text label sits
  labelY: number;
}

export interface StageConfig {
  id: number;
  slug: string;
  label: string;
  startPct: number;
  endPct: number;
  restPct: number; // 6% of stage scroll held as rest so the beat lands (task spec §1)
  startFrame: number;
  endFrame: number;
  folder: string;
  textAnchor: TextAnchor;
  audioCue: 'wind' | 'door_open' | 'seated' | 'engine_start' | 'exterior' | 'rear_v8';
}

export const CONFIG = {
  scroll: {
    totalHeightVh: 900,
    // scrub: true is set in timeline.ts (Lenis already smooths; no extra scrub stacking)
    boundaryCrossfadeFrames: 0, // No crossfade — chained continuous timeline
    mobileBreakpointPx: 768,
    mobileFrameStep: 2,
    preloadCoarseStep: 6, // Coarse pass: every 6th frame first (§4)
    viewportHeightPerHundredFrames: 1.1, // ~1.1vh per 100 frames (§4)
    holdZonePct: 0.06, // 6% hold at stage ends (§4)
  },
  spring: {
    stiffness: 140, // critically-damped spring (§4)
    damping: 22,
    maxFramesPerTick: 60, // prevent huge jumps on fast scroll
  },
  frames: {
    total: 480,
    widthDesktop: 1920,
    heightDesktop: 804,
    widthMobile: 960,
    heightMobile: 540,
  },
  // Frame index at which stage 4 engine-start audio should trigger (§6 — configurable)
  startFrame: 251,
  stage3Callouts: [
    {
      id: 'pivi',
      label: 'PIVI PRO / 11.4″ CURVED GLASS',
      targetX: 46,
      targetY: 48,
      labelX: 12,
      labelY: 32,
    },
    {
      id: 'console',
      label: 'FIXED-CENTER-CONSOLE / MAGNESIUM BEAM',
      targetX: 55,
      targetY: 68,
      labelX: 72,
      labelY: 74,
    },
  ] as CalloutAnchor[],
  rev: {
    idleRpm: 750,
    maxRpm: 7200,
    redlineRpm: 6500,
    limiterFloorRpm: 7050,
    limiterHz: 13.5,
    jitterRpm: 15,
    accelBaseRate: 1.55,
    accelMidBoost: 0.75,
    accelTopTaper: 0.55,
    decelRate: 2.35,
    undershootRpm: 600,
    idleHuntRate: 4.5,
  },
  audio: {
    interiorCutoffHz: 550,
    seatedAmbienceCutoffHz: 400,
    exteriorCutoffHz: 18000,
    scHighpassHz: 1500,
    lowShelfHz: 120,
    lowShelfGainDb: 3.5,
    reverbWet: 0.08,
    pitchClampMin: 0.75,
    pitchClampMax: 1.35,
    storageMuteKey: 'defender_v8_muted',
    onBands: [
      { rpm: 750, file: 'idle_ext.wav' },
      { rpm: 1500, file: 'on_1500.wav' },
      { rpm: 2500, file: 'on_2500.wav' },
      { rpm: 3500, file: 'on_3500.wav' },
      { rpm: 4500, file: 'on_4500.wav' },
      { rpm: 5500, file: 'on_5500.wav' },
      { rpm: 6500, file: 'on_6500.wav' },
      { rpm: 7200, file: 'on_7200_limiter.wav' },
    ],
    offBands: [
      { rpm: 750, file: 'idle_ext.wav' },
      { rpm: 2500, file: 'off_2500.wav' },
      { rpm: 4500, file: 'off_4500.wav' },
      { rpm: 6500, file: 'off_6500.wav' },
    ],
    popFiles: [
      'pops_01.wav',
      'pops_02.wav',
      'pops_03.wav',
      'pops_04.wav',
      'pops_05.wav',
      'pops_06.wav',
      'pops_07.wav',
      'pops_08.wav',
    ],
  },
  stages: [
    {
      id: 0,
      slug: 'approach',
      label: '01 / APPROACH',
      startPct: 0.0,
      endPct: 0.15,
      restPct: 0.06,
      startFrame: 1,
      endFrame: 90,
      folder: 'stage1',
      textAnchor: 'bottom-left',
      audioCue: 'wind',
    },
    {
      id: 1,
      slug: 'door-opens',
      label: '02 / DOOR OPENS',
      startPct: 0.15,
      endPct: 0.3,
      restPct: 0.06,
      startFrame: 91,
      endFrame: 170,
      folder: 'stage2',
      textAnchor: 'top-right',
      audioCue: 'door_open',
    },
    {
      id: 2,
      slug: 'seated',
      label: '03 / SEATED',
      startPct: 0.3,
      endPct: 0.45,
      restPct: 0.06,
      startFrame: 171,
      endFrame: 250,
      folder: 'stage3',
      textAnchor: 'center-low',
      audioCue: 'seated',
    },
    {
      id: 3,
      slug: 'engine-start',
      label: '04 / ENGINE START',
      startPct: 0.45,
      endPct: 0.6,
      restPct: 0.06,
      startFrame: 251,
      endFrame: 330,
      folder: 'stage4',
      textAnchor: 'top-left',
      audioCue: 'engine_start',
    },
    {
      id: 4,
      slug: 'get-out',
      label: '05 / GET OUT',
      startPct: 0.6,
      endPct: 0.75,
      restPct: 0.06,
      startFrame: 331,
      endFrame: 410,
      folder: 'stage5',
      textAnchor: 'bottom-left',
      audioCue: 'exterior',
    },
    {
      id: 5,
      slug: 'rear-v8',
      label: '06 / REAR VIEW + V8',
      startPct: 0.75,
      endPct: 1.0,
      restPct: 0.06,
      startFrame: 411,
      endFrame: 480,
      folder: 'stage6',
      textAnchor: 'center-low',
      audioCue: 'rear_v8',
    },
  ] as StageConfig[],
} as const;
