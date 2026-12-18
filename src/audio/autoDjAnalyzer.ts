import { loadStoredTrackFile } from './sessionHistoryDb';
import type { PlayerTrack, TrackCueAnalysis } from '../types/audio';

const ANALYSIS_CACHE = new Map<string, TrackCueAnalysis>();
const SILENCE_THRESHOLD_LINEAR = 0.0125; // ~ -38 dB
const SLICE_ANALYZE_BYTES = 384 * 1024; // Small slice only — never decode entire song in RAM

export function getCachedTrackCue(trackId: string | undefined): TrackCueAnalysis | null {
  if (!trackId) return null;
  return ANALYSIS_CACHE.get(trackId) ?? null;
}

function estimateSpectralBalance(
  channels: Float32Array[],
  sampleRate: number,
  startSec: number,
  durationSec: number
): { bassRatio: number; highRatio: number } {
  const start = Math.floor(Math.min(durationSec * 0.4, startSec + 1) * sampleRate);
  const len = Math.min(channels[0].length - start, Math.floor(sampleRate * 1.5));
  if (len < 256) return { bassRatio: 0.5, highRatio: 0.5 };

  let lowAccum = 0;
  let highAccum = 0;
  let totalAccum = 0;
  let prev = 0;
  let lp = 0;
  const alpha = 0.04;
  const step = 4;

  for (let i = start; i < start + len; i += step) {
    const s = channels[0][i] || 0;
    lp = lp + alpha * (s - lp);
    const hp = s - prev;
    prev = s;
    lowAccum += lp * lp;
    highAccum += hp * hp;
    totalAccum += s * s;
  }

  const total = Math.max(1e-6, totalAccum);
  const bassRatio = Math.max(0, Math.min(1, (lowAccum / total) * 1.4));
  const highRatio = Math.max(0, Math.min(1, (highAccum / total) * 0.9));
  return {
    bassRatio: Number(bassRatio.toFixed(2)),
    highRatio: Number(highRatio.toFixed(2)),
  };
}

function computeWindowRms(
  channels: Float32Array[],
  startSample: number,
  endSample: number
): number {
  const len = Math.max(1, endSample - startSample);
  const step = Math.max(1, Math.floor(len / 64));
  let sumSq = 0;
  let count = 0;
  for (let s = startSample; s < endSample; s += step) {
    let mono = 0;
    for (let c = 0; c < channels.length; c++) {
      mono += channels[c][s] || 0;
    }
    mono /= channels.length;
    sumSq += mono * mono;
    count++;
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}

function estimateBpmFast(
  channels: Float32Array[],
  sampleRate: number,
  startSec: number,
  durationSec: number
): number | null {
  const analyzeStart = Math.floor(Math.min(durationSec * 0.25, startSec + 1.5) * sampleRate);
  const analyzeSpanSec = Math.min(18, Math.max(6, durationSec - analyzeStart / sampleRate - 0.5));
  if (analyzeSpanSec < 6) return null;

  const frameSec = 0.01;
  const frameSamples = Math.max(1, Math.floor(sampleRate * frameSec));
  const numFrames = Math.floor((analyzeSpanSec * sampleRate) / frameSamples);
  if (numFrames < 350) return null;

  const env = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    const pos = analyzeStart + f * frameSamples;
    env[f] = computeWindowRms(channels, pos, Math.min(channels[0].length, pos + frameSamples));
  }

  const flux = new Float32Array(numFrames);
  for (let f = 1; f < numFrames; f++) {
    const diff = env[f] - env[f - 1];
    flux[f] = diff > 0 ? diff : 0;
  }

  const minBpm = 70;
  const maxBpm = 165;
  const minLag = Math.floor((60 / maxBpm) / frameSec);
  const maxLag = Math.ceil((60 / minBpm) / frameSec);

  let bestLag = -1;
  let bestScore = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    const limit = numFrames - lag;
    for (let i = 0; i < limit; i++) {
      score += flux[i] * flux[i + lag];
    }
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || bestScore <= 1e-6) return null;
  let bpm = 60 / (bestLag * frameSec);
  while (bpm < 78) bpm *= 2;
  while (bpm > 158) bpm /= 2;
  return Math.round(bpm);
}

export async function analyzeTrackForAutoDj(
  track: PlayerTrack | null | undefined,
  knownDurationSec = 0
): Promise<TrackCueAnalysis> {
  if (!track) {
    return {
      trimStartSec: 0,
      trimEndSec: Math.max(0, knownDurationSec),
      rmsLinear: 0.18,
      estimatedBpm: null,
      analyzedAt: Date.now(),
    };
  }

  const cached = ANALYSIS_CACHE.get(track.id);
  if (cached) return cached;

  let file = track.file;
  if (!file && track.storedSessionId) {
    file = (await loadStoredTrackFile(track.storedSessionId, track)) ?? undefined;
  }
  if (!file && track.handle) {
    try {
      file = await track.handle.getFile();
    } catch {
      file = undefined;
    }
  }

  const fallbackDur = Math.max(0, track.duration || knownDurationSec);
  if (!file || file.size === 0) {
    const basic: TrackCueAnalysis = {
      trimStartSec: 0,
      trimEndSec: fallbackDur,
      rmsLinear: 0.18,
      estimatedBpm: null,
      analyzedAt: Date.now(),
    };
    ANALYSIS_CACHE.set(track.id, basic);
    return basic;
  }

  try {
    // Decode only a tiny slice asynchronously on a throwaway OfflineAudioContext
    const slice = file.slice(0, Math.min(file.size, SLICE_ANALYZE_BYTES));
    const arrayBuffer = await slice.arrayBuffer();
    const OfflineCtx =
      window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
        .webkitOfflineAudioContext;

    if (!OfflineCtx) {
      throw new Error('OfflineAudioContext unavailable');
    }

    const offline = new OfflineCtx(1, 44100, 44100);
    const decoded = await offline.decodeAudioData(arrayBuffer);
    const sr = decoded.sampleRate;
    const sliceDur = decoded.duration;
    const totalDur = fallbackDur > 0 ? fallbackDur : sliceDur;
    const channels: Float32Array[] = [decoded.getChannelData(0)];

    const winSamples = Math.max(1, Math.floor(sr * 0.05));
    const maxLeadScan = Math.min(decoded.length, Math.floor(12 * sr));
    let trimStartSec = 0;
    for (let pos = 0; pos + winSamples <= maxLeadScan; pos += winSamples) {
      const rms = computeWindowRms(channels, pos, pos + winSamples);
      if (rms >= SILENCE_THRESHOLD_LINEAR) {
        trimStartSec = Math.max(0, pos / sr - 0.06);
        break;
      }
    }

    const numSamples = 32;
    let sumRmsSq = 0;
    let activeWindows = 0;
    for (let i = 0; i < numSamples; i++) {
      const start = Math.floor((i / numSamples) * Math.max(1, decoded.length - winSamples));
      const wRms = computeWindowRms(channels, start, Math.min(decoded.length, start + winSamples));
      if (wRms > SILENCE_THRESHOLD_LINEAR * 0.5) {
        sumRmsSq += wRms * wRms;
        activeWindows++;
      }
    }
    const rmsLinear = activeWindows > 0 ? Math.sqrt(sumRmsSq / activeWindows) : 0.18;
    const estimatedBpm = estimateBpmFast(channels, sr, trimStartSec, sliceDur);
    const spectral = estimateSpectralBalance(channels, sr, trimStartSec, sliceDur);

    const result: TrackCueAnalysis = {
      trimStartSec: Number(trimStartSec.toFixed(2)),
      trimEndSec: Number(totalDur.toFixed(2)),
      rmsLinear: Math.max(0.03, Math.min(0.8, rmsLinear)),
      estimatedBpm,
      bassRatio: spectral.bassRatio,
      highRatio: spectral.highRatio,
      analyzedAt: Date.now(),
    };
    ANALYSIS_CACHE.set(track.id, result);
    return result;
  } catch {
    const basic: TrackCueAnalysis = {
      trimStartSec: 0,
      trimEndSec: fallbackDur,
      rmsLinear: 0.18,
      estimatedBpm: null,
      analyzedAt: Date.now(),
    };
    ANALYSIS_CACHE.set(track.id, basic);
    return basic;
  }
}

export function computeAutoGainMatch(
  outgoing: TrackCueAnalysis | null,
  incoming: TrackCueAnalysis | null
): number {
  if (!outgoing || !incoming || incoming.rmsLinear <= 0.01) return 1;
  const ratio = outgoing.rmsLinear / incoming.rmsLinear;
  // Clamp between -6 dB (0.5x) and +6 dB (1.85x) so quiet songs get boosted gently without clipping
  return Math.max(0.55, Math.min(1.85, ratio));
}

export function computeGentleTempoRate(
  outgoingBpm: number | null | undefined,
  incomingBpm: number | null | undefined,
  baseUserSpeed: number
): number {
  if (!outgoingBpm || !incomingBpm || outgoingBpm <= 0 || incomingBpm <= 0) {
    return baseUserSpeed;
  }
  let ratio = outgoingBpm / incomingBpm;
  if (ratio < 0.65) ratio *= 2;
  if (ratio > 1.45) ratio /= 2;

  // Only gently nudge within ±6% (0.94..1.06) so vocals always stay natural
  if (ratio < 0.86 || ratio > 1.16) {
    return baseUserSpeed;
  }
  const clampedFactor = Math.max(0.94, Math.min(1.06, ratio));
  return Math.max(0.5, Math.min(2.0, baseUserSpeed * clampedFactor));
}
