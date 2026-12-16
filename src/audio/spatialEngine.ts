import type { SpatialPreset, SpatialSettings } from '../types';

export const SPATIAL_PRESETS: Record<SpatialPreset, Omit<SpatialSettings, 'enabled' | 'preset'>> = {
  studio: {
    azimuthDeg: 0,
    elevationDeg: 8,
    distance: 1.05,
    reverbMix: 0.16,
    bassBoostDb: 1.5,
    vocalPresenceDb: 2.0,
  },
  cinema: {
    azimuthDeg: 0,
    elevationDeg: 14,
    distance: 1.45,
    reverbMix: 0.34,
    bassBoostDb: 4.5,
    vocalPresenceDb: 3.0,
  },
  lounge: {
    azimuthDeg: -22,
    elevationDeg: 4,
    distance: 1.25,
    reverbMix: 0.28,
    bassBoostDb: 3.0,
    vocalPresenceDb: 0.5,
  },
  bypass: {
    azimuthDeg: 0,
    elevationDeg: 0,
    distance: 1.0,
    reverbMix: 0,
    bassBoostDb: 0,
    vocalPresenceDb: 0,
  },
};

export const DEFAULT_SPATIAL_SETTINGS: SpatialSettings = {
  enabled: true,
  preset: 'studio',
  ...SPATIAL_PRESETS.studio,
};

function createImpulseResponse(
  ctx: AudioContext,
  durationSec: number,
  decay: number,
  dampingHz: number
): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const channelData = impulse.getChannelData(ch);
    let lp = 0;
    const alpha = Math.min(1, (2 * Math.PI * dampingHz) / ctx.sampleRate);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      const white = (Math.random() * 2 - 1) * env;
      lp += alpha * (white - lp);
      channelData[i] = lp * 0.7;
    }
  }
  return impulse;
}

export class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private sourceMap = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private connectedEl: HTMLMediaElement | null = null;
  private activeSource: MediaElementAudioSourceNode | null = null;

  private bassFilter: BiquadFilterNode | null = null;
  private vocalFilter: BiquadFilterNode | null = null;
  private panner: PannerNode | null = null;
  private convolver: ConvolverNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;
  private lastPresetImpulse: SpatialPreset | null = null;

  private connectedStream: MediaStream | null = null;
  private activeStreamSource: MediaStreamAudioSourceNode | null = null;

  private ensureGraph(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.bassFilter = this.ctx.createBiquadFilter();
      this.bassFilter.type = 'lowshelf';
      this.bassFilter.frequency.value = 110;

      this.vocalFilter = this.ctx.createBiquadFilter();
      this.vocalFilter.type = 'peaking';
      this.vocalFilter.frequency.value = 2800;
      this.vocalFilter.Q.value = 1.1;

      this.panner = this.ctx.createPanner();
      this.panner.panningModel = 'HRTF';
      this.panner.distanceModel = 'inverse';
      this.panner.refDistance = 1;
      this.panner.maxDistance = 10;
      this.panner.rolloffFactor = 1.15;

      this.convolver = this.ctx.createConvolver();
      this.dryGain = this.ctx.createGain();
      this.wetGain = this.ctx.createGain();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -16;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 3;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.18;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.82;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1;

      this.bassFilter.connect(this.vocalFilter);
      this.vocalFilter.connect(this.panner);

      this.panner.connect(this.dryGain);
      this.panner.connect(this.convolver);
      this.convolver.connect(this.wetGain);

      this.dryGain.connect(this.compressor);
      this.wetGain.connect(this.compressor);
      this.compressor.connect(this.analyser);
      this.analyser.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    return true;
  }

  public attach(mediaEl: HTMLMediaElement, settings: SpatialSettings): boolean {
    if (!this.ensureGraph() || !this.ctx || !this.bassFilter) return false;

    if (this.connectedEl !== mediaEl) {
      if (this.activeSource) {
        try {
          this.activeSource.disconnect();
        } catch {
          // Ignore disconnect errors on previous element
        }
      }

      let source = this.sourceMap.get(mediaEl);
      if (!source) {
        try {
          source = this.ctx.createMediaElementSource(mediaEl);
          this.sourceMap.set(mediaEl, source);
        } catch {
          return false;
        }
      }
      source.connect(this.bassFilter);
      this.activeSource = source;
      this.connectedEl = mediaEl;
    }

    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02);
    }
    this.applySettings(settings);
    return true;
  }

  public attachStream(stream: MediaStream, settings: SpatialSettings, gainLevel = 1): boolean {
    if (!this.ensureGraph() || !this.ctx || !this.bassFilter) return false;

    if (this.connectedStream !== stream) {
      this.detachStream();
      try {
        const streamSource = this.ctx.createMediaStreamSource(stream);
        streamSource.connect(this.bassFilter);
        this.activeStreamSource = streamSource;
        this.connectedStream = stream;
      } catch {
        return false;
      }
    }

    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(Math.max(0, Math.min(1.5, gainLevel)), this.ctx.currentTime, 0.02);
    }
    this.applySettings(settings);
    return true;
  }

  public detachStream(): void {
    if (this.activeStreamSource) {
      try {
        this.activeStreamSource.disconnect();
      } catch {
        // Ignore disconnect error
      }
      this.activeStreamSource = null;
    }
    this.connectedStream = null;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02);
    }
  }

  public setMasterGain(level: number): void {
    if (!this.masterGain || !this.ctx) return;
    this.masterGain.gain.setTargetAtTime(Math.max(0, Math.min(1.5, level)), this.ctx.currentTime, 0.02);
  }

  public async resume(): Promise<boolean> {
    if (!this.ctx) return false;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return false;
      }
    }
    return this.ctx.state === 'running';
  }

  public applySettings(settings: SpatialSettings): void {
    if (
      !this.ctx ||
      !this.bassFilter ||
      !this.vocalFilter ||
      !this.panner ||
      !this.dryGain ||
      !this.wetGain ||
      !this.convolver
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const isActive = settings.enabled && settings.preset !== 'bypass';

    if (this.lastPresetImpulse !== settings.preset) {
      this.lastPresetImpulse = settings.preset;
      if (settings.preset === 'cinema') {
        this.convolver.buffer = createImpulseResponse(this.ctx, 1.4, 2.4, 4200);
      } else if (settings.preset === 'lounge') {
        this.convolver.buffer = createImpulseResponse(this.ctx, 0.95, 2.8, 3200);
      } else {
        this.convolver.buffer = createImpulseResponse(this.ctx, 0.65, 3.2, 5400);
      }
    }

    const bassGain = isActive ? settings.bassBoostDb : 0;
    const vocalGain = isActive ? settings.vocalPresenceDb : 0;
    const wet = isActive ? settings.reverbMix : 0;
    const dry = 1 - wet * 0.35;

    this.bassFilter.gain.setTargetAtTime(bassGain, now, 0.03);
    this.vocalFilter.gain.setTargetAtTime(vocalGain, now, 0.03);
    this.dryGain.gain.setTargetAtTime(dry, now, 0.03);
    this.wetGain.gain.setTargetAtTime(wet, now, 0.03);

    if (isActive) {
      const az = (settings.azimuthDeg * Math.PI) / 180;
      const el = (settings.elevationDeg * Math.PI) / 180;
      const r = settings.distance;
      const x = Math.sin(az) * Math.cos(el) * r;
      const y = Math.sin(el) * r;
      const z = -Math.cos(az) * Math.cos(el) * r;

      this.panner.positionX.setTargetAtTime(x, now, 0.03);
      this.panner.positionY.setTargetAtTime(y, now, 0.03);
      this.panner.positionZ.setTargetAtTime(z, now, 0.03);
    } else {
      this.panner.positionX.setTargetAtTime(0, now, 0.03);
      this.panner.positionY.setTargetAtTime(0, now, 0.03);
      this.panner.positionZ.setTargetAtTime(-1, now, 0.03);
    }
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  public getState(): AudioContextState | 'uninitialized' {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }
}

export const sharedSpatialEngine = new SpatialAudioEngine();
