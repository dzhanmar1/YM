// Real-time Web Audio API Analyser service for reactive visualizations,
// with non-invasive captureStream analyser support (Android) and a musical
// multi-harmonic rhythm synthesizer fallback when live FFT is unavailable or silent (iOS / background).

import { getCurrentAudioTime } from './audioBridge';

const EMPTY_ARRAY = new Uint8Array(0);
const SYNTH_BIN_COUNT = 512;
const SILENT_FRAMES_THRESHOLD = 18;

function hashTrackSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

class AudioVisualizerService {
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array | null = null;
  private timeData: Uint8Array | null = null;

  private captureAnalyser: AnalyserNode | null = null;
  private captureFreqData: Uint8Array | null = null;
  private captureTimeData: Uint8Array | null = null;

  private synthFreqData: Uint8Array = new Uint8Array(SYNTH_BIN_COUNT);
  private synthTimeData: Uint8Array = new Uint8Array(SYNTH_BIN_COUNT).fill(128);

  private listeners: Set<(freq: Uint8Array, time: Uint8Array) => void> = new Set();
  private rafId: number | null = null;

  private isPlaying = false;
  private trackSeed = 0.37;
  private trackBpm = 122;
  private silentFrames = 0;
  private usingFallbackSynth = false;

  // Smooth fallback synthesizer state
  private synthEnvelope = 0;
  private lastSynthWallMs = 0;
  private lastSynthComputeMs = 0;
  private synthClockSec = 0;
  private lastSampledAudioSec: number | null = null;

  init(analyserNode: AnalyserNode) {
    this.analyser = analyserNode;
    this.freqData = new Uint8Array(analyserNode.frequencyBinCount);
    this.timeData = new Uint8Array(analyserNode.frequencyBinCount);
    this.silentFrames = 0;
    this.usingFallbackSynth = false;
    if (this.listeners.size > 0 && this.rafId === null) {
      this.startLoop();
    }
  }

  /**
   * Attaches or detaches a secondary read-only AnalyserNode (e.g. from audio.captureStream() on Android)
   * without interfering with the primary Web Audio graph.
   */
  setCaptureAnalyser(analyserNode: AnalyserNode | null) {
    this.captureAnalyser = analyserNode;
    if (analyserNode) {
      this.captureFreqData = new Uint8Array(analyserNode.frequencyBinCount);
      this.captureTimeData = new Uint8Array(analyserNode.frequencyBinCount);
      this.silentFrames = 0;
      if (this.listeners.size > 0 && this.rafId === null) {
        this.startLoop();
      }
    } else {
      this.captureFreqData = null;
      this.captureTimeData = null;
    }
  }

  /**
   * Keeps fallback rhythm synthesizer synchronized with playback state and current track feel.
   */
  setPlaybackState(isPlaying: boolean, trackSeedKey?: string | null) {
    this.isPlaying = Boolean(isPlaying);
    if (trackSeedKey) {
      const h = hashTrackSeed(trackSeedKey);
      this.trackSeed = h;
      // Organic musical tempo range per track (108..134 BPM)
      this.trackBpm = 108 + Math.round(h * 26);
    }
    if (!this.isPlaying) {
      this.silentFrames = 0;
    } else if (this.listeners.size > 0 && this.rafId === null) {
      this.startLoop();
    }
  }

  private getActiveAnalyser(): {
    node: AnalyserNode;
    freq: Uint8Array;
    time: Uint8Array;
  } | null {
    if (this.analyser && this.freqData && this.timeData) {
      return { node: this.analyser, freq: this.freqData, time: this.timeData };
    }
    if (this.captureAnalyser && this.captureFreqData && this.captureTimeData) {
      return { node: this.captureAnalyser, freq: this.captureFreqData, time: this.captureTimeData };
    }
    return null;
  }

  isReady(): boolean {
    return (
      this.analyser !== null ||
      this.captureAnalyser !== null ||
      this.isPlaying ||
      this.synthEnvelope > 0.004
    );
  }

  private updateSyntheticSpectrum(activePlaying: boolean): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // Avoid recomputing multiple times inside the exact same animation frame
    if (this.lastSynthComputeMs > 0 && now - this.lastSynthComputeMs < 6) {
      return;
    }
    const rawDt = this.lastSynthWallMs > 0 ? (now - this.lastSynthWallMs) / 1000 : 1 / 60;
    const dt = Math.min(0.1, Math.max(0.001, rawDt));
    this.lastSynthWallMs = now;
    this.lastSynthComputeMs = now;

    // Smooth attack while playing, organic decay to 0 when paused
    if (activePlaying) {
      this.synthEnvelope += (1 - this.synthEnvelope) * (1 - Math.exp(-dt * 6.5));
    } else {
      this.synthEnvelope *= Math.exp(-dt * 7.5);
      if (this.synthEnvelope < 0.002) {
        this.synthEnvelope = 0;
        this.synthFreqData.fill(0);
        this.synthTimeData.fill(128);
        return;
      }
    }

    // Track real audio playback clock smoothly at 60fps without 250ms timeupdate stair-stepping
    const liveAudioTime = getCurrentAudioTime();
    if (activePlaying && liveAudioTime !== null && Number.isFinite(liveAudioTime)) {
      if (
        this.lastSampledAudioSec === null ||
        Math.abs(liveAudioTime - this.lastSampledAudioSec) > 0.45
      ) {
        this.synthClockSec = liveAudioTime;
      } else {
        // Gently pull internal 60fps clock toward real media element time
        this.synthClockSec += dt;
        const drift = liveAudioTime - this.synthClockSec;
        if (Math.abs(drift) > 0.04) {
          this.synthClockSec += drift * 0.25;
        }
      }
      this.lastSampledAudioSec = liveAudioTime;
    } else if (activePlaying) {
      this.synthClockSec += dt;
    }

    const t = this.synthClockSec;
    const seed = this.trackSeed;
    const bps = this.trackBpm / 60;
    const beat = t * bps + seed * 4.0;
    const beatIdx = Math.floor(beat);
    const beatFrac = beat - beatIdx;
    const barBeat = ((beatIdx % 4) + 4) % 4;
    const barIdx = Math.floor(beatIdx / 4);

    // Subtle phrase/bar macro dynamics (verses vs choruses feel alive, never static)
    const phraseSwell =
      0.74 +
      0.18 * Math.sin(t * 0.37 + seed * 6.28) +
      0.08 * Math.cos(t * 0.89 + seed * 3.14);
    const barVar = 0.86 + 0.14 * Math.sin(barIdx * 1.7 + seed * 11.3);

    // 1. Sub-bass & Kick drum impulse (sharp front edge for real beatFlux trigger!)
    const isDownbeat = barBeat === 0;
    const isStrongBeat = barBeat === 0 || barBeat === 2;
    const kickAccent = isDownbeat ? 1.0 : isStrongBeat ? 0.88 : 0.72;
    // Syncopated ghost kick on beat 2.75 every second bar
    const ghostPhase = barBeat === 2 && barIdx % 2 === 1 && beatFrac > 0.72 ? beatFrac - 0.72 : -1;
    const ghostKick = ghostPhase >= 0 ? 0.48 * Math.exp(-ghostPhase * 18.0) : 0;
    const kickPulse = kickAccent * Math.exp(-beatFrac * 7.8) + ghostKick;
    const subBody = 0.28 + 0.26 * (Math.sin(t * 1.65 + seed * 5.1) * 0.5 + 0.5);
    const subLevel = Math.min(1.0, (subBody + kickPulse * 0.82) * phraseSwell * barVar);

    // 2. Bass punch (bins 4..14)
    const bassGroove = 0.24 + 0.22 * (Math.sin(beat * Math.PI * 0.5 + seed * 2.4) * 0.5 + 0.5);
    const punchLevel = Math.min(1.0, (bassGroove + kickPulse * 0.78) * phraseSwell);

    // 3. Snare / Clap bursts on backbeats (beats 1 & 3) -> drives snareFlux detector
    const isBackbeat = barBeat === 1 || barBeat === 3;
    const snarePulse = isBackbeat ? Math.exp(-beatFrac * 10.5) * (barBeat === 3 ? 0.96 : 0.84) : 0;

    // 4. Vocals & melodic mid-range (multi-harmonic organic movement)
    const vocalWave =
      0.32 +
      0.24 * Math.sin(t * 1.38 + seed * 9.0) +
      0.18 * Math.sin(t * 2.41 + seed * 4.2) +
      0.12 * Math.cos(t * 3.85 + seed * 1.7);
    const midLevel = Math.min(1.0, Math.max(0.1, (vocalWave * 0.75 + snarePulse * 0.45) * phraseSwell));

    // 5. Hi-hat & air treble (8th/16th rhythmic shimmer)
    const eighthFrac = (beat * 2) % 1;
    const hatAccent = Math.floor(beat * 2) % 2 === 1 ? 0.95 : 0.52;
    const hatPulse = hatAccent * Math.exp(-eighthFrac * 12.0);
    const airWave = 0.16 + 0.14 * (Math.sin(t * 4.7 + seed * 7.3) * 0.5 + 0.5);
    const trebleLevel = Math.min(1.0, (airWave + hatPulse * 0.52 + snarePulse * 0.38) * phraseSwell);

    const env = this.synthEnvelope * 255;

    // Populate 512 FFT bins with natural spectral contour & per-bin organic ripple
    for (let i = 0; i < SYNTH_BIN_COUNT; i++) {
      let amp = 0;
      const ripple = 0.9 + 0.1 * Math.sin(i * 0.47 + t * 6.2 + seed * 12.0);

      if (i < 4) {
        // Sub-bass fundamental (0..3)
        const weight = 1.0 - i * 0.08;
        amp = subLevel * weight * ripple;
      } else if (i < 14) {
        // Bass punch & upper kick harmonics (4..13)
        const u = (i - 4) / 10;
        amp = (punchLevel * (1 - u * 0.3) + subLevel * 0.22 * (1 - u)) * ripple;
      } else if (i < 84) {
        // Vocals, guitars, synths & snare body (14..83)
        const u = (i - 14) / 70;
        const vocalBell = Math.sin(u * Math.PI);
        const snareBody = i >= 28 ? snarePulse * 0.55 * (1 - Math.abs(u - 0.55)) : 0;
        const harmonic = 0.85 + 0.15 * Math.cos(u * 14.0 - t * 3.4 + seed * 8.0);
        amp = (midLevel * (0.48 + 0.52 * vocalBell) + snareBody) * harmonic * ripple;
      } else if (i < 220) {
        // Presence, snare snap & hi-hats (84..219)
        const u = (i - 84) / 136;
        const rolloff = 1.0 - u * 0.58;
        const snareSnap = i < 115 ? snarePulse * 0.48 * (1 - (i - 84) / 31) : 0;
        const shimmer = 0.8 + 0.2 * Math.sin(u * 22.0 + t * 9.1 + seed * 5.0);
        amp = (trebleLevel * rolloff + snareSnap) * shimmer * ripple;
      } else {
        // Upper air tail (220..511)
        const u = (i - 220) / (SYNTH_BIN_COUNT - 220);
        const decay = Math.pow(Math.max(0, 1 - u), 1.8);
        amp = trebleLevel * 0.42 * decay * ripple;
      }

      const byteVal = Math.max(0, Math.min(255, Math.round(amp * env)));
      this.synthFreqData[i] = byteVal;
    }

    // Also synthesize matching time-domain oscilloscope curve centered around 128
    const baseAmp = (0.18 + subLevel * 0.42 + midLevel * 0.28 + trebleLevel * 0.12) * this.synthEnvelope;
    for (let i = 0; i < SYNTH_BIN_COUNT; i++) {
      const p = (i / SYNTH_BIN_COUNT) * Math.PI * 2;
      const wave =
        Math.sin(p * 2 + t * 14.0) * (0.55 * subLevel) +
        Math.sin(p * 7 - t * 23.0 + seed * 6.0) * (0.3 * midLevel) +
        Math.sin(p * 19 + t * 41.0) * (0.15 * trebleLevel);
      this.synthTimeData[i] = Math.max(0, Math.min(255, Math.round(128 + wave * baseAmp * 110)));
    }
  }

  getFrequencyData(): Uint8Array {
    const active = this.getActiveAnalyser();
    if (active) {
      active.node.getByteFrequencyData(active.freq);

      // Detect whether real FFT actually carries audio signal or is stuck at 0s (e.g. mobile/CORS/suspended capture)
      let maxVal = 0;
      const len = active.freq.length;
      for (let i = 0; i < len; i += 2) {
        const v = active.freq[i];
        if (v > maxVal) {
          maxVal = v;
          if (maxVal > 2) break;
        }
      }

      if (maxVal > 1) {
        this.silentFrames = 0;
        this.usingFallbackSynth = false;
        this.synthEnvelope *= 0.8;
        return active.freq;
      }

      if (this.isPlaying) {
        this.silentFrames++;
        if (this.silentFrames >= SILENT_FRAMES_THRESHOLD) {
          this.usingFallbackSynth = true;
          this.updateSyntheticSpectrum(true);
          return this.synthFreqData;
        }
      } else {
        this.silentFrames = 0;
        this.usingFallbackSynth = false;
      }

      return active.freq;
    }

    // No Web Audio AnalyserNode attached (iOS native playback / Android background or unsupported captureStream)
    if (this.isPlaying || this.synthEnvelope > 0.004) {
      this.usingFallbackSynth = true;
      this.updateSyntheticSpectrum(this.isPlaying);
      return this.synthFreqData;
    }

    this.usingFallbackSynth = false;
    return EMPTY_ARRAY;
  }

  getTimeDomainData(): Uint8Array {
    const active = this.getActiveAnalyser();
    if (active && !this.usingFallbackSynth) {
      active.node.getByteTimeDomainData(active.time);
      return active.time;
    }
    if (this.isPlaying || this.synthEnvelope > 0.004) {
      this.updateSyntheticSpectrum(this.isPlaying);
      return this.synthTimeData;
    }
    return EMPTY_ARRAY;
  }

  /**
   * Returns normalized energy metrics (0.0 to 1.0)
   * bass: sub-bass & kick (bins 0-12, ~0-350Hz)
   * mid: vocals, synths (bins 12-60, ~350-2500Hz)
   * treble: hi-hats, air (bins 60-140, ~2500-12000Hz)
   * overall: average energy across all frequencies
   * peak: highest instantaneous frequency amplitude
   */
  getEnergy(isPlaying = true): { bass: number; mid: number; treble: number; overall: number; peak: number } {
    if (!isPlaying) {
      if (!this.getActiveAnalyser()) {
        this.updateSyntheticSpectrum(false);
        if (this.synthEnvelope <= 0.002) {
          return { bass: 0, mid: 0, treble: 0, overall: 0, peak: 0 };
        }
      } else {
        return { bass: 0, mid: 0, treble: 0, overall: 0, peak: 0 };
      }
    }

    let data = this.getFrequencyData();
    if (isPlaying && data.length === 0) {
      this.updateSyntheticSpectrum(true);
      data = this.synthFreqData;
    }

    const len = data ? data.length : 0;

    let bassSum = 0;
    let midSum = 0;
    let trebleSum = 0;
    let peak = 0;

    const bassEnd = Math.min(len, Math.max(8, Math.round(len * 0.045)));
    const midEnd = Math.min(len, Math.max(bassEnd + 1, Math.round(len * 0.24)));

    if (len > 0) {
      for (let i = 0; i < len; i++) {
        const val = data[i];
        if (val > peak) peak = val;

        if (i < bassEnd) {
          bassSum += val;
        } else if (i < midEnd) {
          midSum += val;
        } else {
          trebleSum += val;
        }
      }
    }

    const bassCount = bassEnd || 1;
    const midCount = Math.max(1, midEnd - bassEnd);
    const trebleCount = Math.max(1, len - midEnd);

    const rawBass = bassSum / (bassCount * 255);
    const rawMid = midSum / (midCount * 255);
    const rawTreble = trebleSum / (trebleCount * 255);
    const rawPeak = peak / 255;
    const rawOverall = (bassSum + midSum + trebleSum) / ((len || 1) * 255);

    return {
      bass: Math.min(1, rawBass),
      mid: Math.min(1, rawMid),
      treble: Math.min(1, rawTreble),
      overall: Math.min(1, rawOverall),
      peak: Math.min(1, rawPeak),
    };
  }

  /**
   * Subscribe to 60fps tick callback
   */
  subscribe(cb: (freq: Uint8Array, time: Uint8Array) => void): () => void {
    this.listeners.add(cb);
    if (this.rafId === null && (this.isReady() || this.isPlaying)) {
      this.startLoop();
    }
    return () => {
      this.listeners.delete(cb);
      if (this.listeners.size === 0 && this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    };
  }

  private startLoop() {
    const tick = () => {
      if (this.listeners.size === 0) {
        this.rafId = null;
        return;
      }
      const f = this.getFrequencyData();
      const t = this.getTimeDomainData();
      this.listeners.forEach((cb) => cb(f, t));
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
}

export const audioVisualizer = new AudioVisualizerService();
