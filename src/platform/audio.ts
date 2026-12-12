/**
 * Procedurally synthesised sound cues (Web Audio API). No audio assets to license or load.
 * The AudioContext is created lazily on the first cue, which always follows a user gesture.
 */
import type { AudioPort, SoundCue } from '../application/ports';

export class WebAudioPort implements AudioPort {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private volume = 0.7;
  private muted = false;
  private lastAt: Partial<Record<SoundCue, number>> = {};

  setVolume(volume: number, muted: boolean) {
    this.volume = volume;
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : volume * 0.6;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume * 0.6;
      this.master.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 0.4);
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      let seed = 12345;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        data[i] = (seed / 4294967296) * 2 - 1;
      }
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  play(cue: SoundCue): void {
    if (this.muted || this.volume <= 0) return;
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    // Avoid machine-gunning rapid repeats.
    if ((this.lastAt[cue] ?? -1) > now - 0.06) return;
    this.lastAt[cue] = now;
    switch (cue) {
      case 'grab':
        this.rustle(now, 1600, 0.09, 0.5);
        break;
      case 'release':
        this.rustle(now, 900, 0.14, 0.35);
        break;
      case 'pin':
        this.tone(now, 190, 95, 0.09, 'sine', 0.5);
        break;
      case 'submit':
        this.tone(now, 520, 520, 0.08, 'triangle', 0.25);
        this.tone(now + 0.09, 660, 660, 0.1, 'triangle', 0.25);
        break;
      case 'success':
        [523.25, 659.25, 783.99].forEach((f, i) =>
          this.tone(now + i * 0.09, f, f, 0.35, 'triangle', 0.25),
        );
        break;
      case 'medal':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
          this.tone(now + i * 0.08, f, f, 0.5, 'triangle', 0.28),
        );
        break;
      case 'fail':
        this.tone(now, 392, 370, 0.18, 'sine', 0.25);
        this.tone(now + 0.17, 330, 300, 0.25, 'sine', 0.25);
        break;
    }
  }

  private rustle(t: number, freq: number, dur: number, gain: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(bp).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.2, dur);
  }

  private tone(t: number, f0: number, f1: number, dur: number, type: OscillatorType, gain: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(this.master!);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}
