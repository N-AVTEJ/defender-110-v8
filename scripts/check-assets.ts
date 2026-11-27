import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from '../src/config';

const publicDir = path.resolve('public');

console.log('=== DEFENDER 110 V8 ASSET REPORT ===\n');

// Read manifest if present
interface ManifestEntry {
  stage: number;
  frameCount: number;
  width: number;
  height: number;
  fps: number;
}
let manifestEntries: ManifestEntry[] = [];
const manifestPath = path.join(publicDir, 'frames', 'manifest.json');
if (fs.existsSync(manifestPath)) {
  try {
    const raw = fs.readFileSync(manifestPath, 'utf-8').replace(/^\uFEFF/, '').trim();
    manifestEntries = JSON.parse(raw || '[]') as ManifestEntry[];
    console.log(`  Manifest: ${manifestPath} (${manifestEntries.length} stage entries)\n`);
  } catch {
    console.log(`  Manifest: parse error at ${manifestPath}\n`);
  }
} else {
  console.log(`  Manifest: not found at ${manifestPath} (run 'npm run build:frames' to generate)\n`);
}

for (const stage of CONFIG.stages) {
  const stageNum = stage.id + 1;
  const framesDir = path.join(publicDir, 'frames', stage.folder);
  const framesDirMobile = path.join(publicDir, 'frames', `${stage.folder}_m`);
  const videoFile = path.join(publicDir, 'video', `stage${stageNum}.mp4`);
  const keyframesDir = path.join(publicDir, 'keyframes');
  const expected = stage.endFrame - stage.startFrame + 1;

  const frameFiles = fs.existsSync(framesDir)
    ? fs.readdirSync(framesDir).filter((f) => f.endsWith('.webp'))
    : [];
  const mobileFiles = fs.existsSync(framesDirMobile)
    ? fs.readdirSync(framesDirMobile).filter((f) => f.endsWith('.webp'))
    : [];
  const keyframeFiles = fs.existsSync(keyframesDir)
    ? fs.readdirSync(keyframesDir).filter((f) => f.startsWith(`stage${stageNum}_`) && f.endsWith('.webp'))
    : [];

  // Find manifest entry for this stage
  const mEntry = manifestEntries.find((e) => e.stage === stageNum);
  const fpsStr = mEntry ? `${mEntry.fps}fps` : '30fps (default)';
  const dimsStr = mEntry ? `${mEntry.width}×${mEntry.height}` : '';

  if (frameFiles.length > 0) {
    const mobileStr = mobileFiles.length > 0 ? ` | mobile: ${mobileFiles.length}` : ' | mobile: MISSING';
    console.log(
      `  [Mode A: Frames]    ${stage.label.padEnd(20)} -> ${frameFiles.length}/${mEntry?.frameCount ?? expected} frames @ ${fpsStr} ${dimsStr}${mobileStr}`
    );
  } else if (fs.existsSync(videoFile)) {
    console.log(
      `  [Mode B: Video]     ${stage.label.padEnd(20)} -> found ${videoFile} (run 'npm run build:frames')`
    );
  } else if (keyframeFiles.length > 0) {
    console.log(
      `  [Mode C: Keyframes] ${stage.label.padEnd(20)} -> ${keyframeFiles.length} still(s) (temporary fallback — MOTION ASSET PENDING)`
    );
  } else {
    console.log(
      `  [Pending]           ${stage.label.padEnd(20)} -> graceful dark studio fallback`
    );
  }
}

const audioDir = path.join(publicDir, 'audio');
const wavCount = fs.existsSync(audioDir)
  ? fs.readdirSync(audioDir).filter((f) => f.endsWith('.wav')).length
  : 0;

console.log(`\nAudio: ${wavCount > 0 ? `${wavCount} WAV samples found` : '0 WAV samples (procedural V8 fallback active)'}`);

// Summary line
console.log('\nTo extract frames from video: npm run build:frames');
console.log('To generate frames from keyframe stills: npm run build:frames:from-keyframes');
