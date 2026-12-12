/** One master bus for the streamed menu recording and synthesised one-shot effects. */
import {
  DEFAULT_SETTINGS,
  type AudioPort,
  type Settings,
  type SoundCue,
} from '../application/ports';
import { MenuMusic } from './menuMusic';

type Cue = SoundCue | 'hover' | 'click';

export class WebAudioPort implements AudioPort {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private music: MenuMusic | null = null;
  private settings = DEFAULT_SETTINGS;
  private inMenu = false;
  private lastAt: Partial<Record<Cue, number>> = {};

  constructor() {
    window.addEventListener('pointerdown', this.unlock, true);
    window.addEventListener('keydown', this.unlock, true);
    document.addEventListener('visibilitychange', this.sync);
  }

  configure(settings: Settings, inMenu: boolean) {
    this.settings = settings;
    this.inMenu = inMenu;
    this.sync();
  }

  private get volume() {
    return this.settings.muted || document.hidden ? 0 : this.settings.volume * 0.6;
  }

  // A fresh browser profile can suspend Web Audio until a click or key press.
  private unlock = () => {
    if (!this.volume) return;
    const ctx = this.ensure();
    if (ctx?.state === 'suspended') void ctx.resume().catch(() => {});
    if (this.inMenu && this.settings.musicVolume > 0) this.music?.resume();
  };

  private sync = () => {
    const level = this.inMenu && this.volume ? this.settings.musicVolume : 0;
    const ctx = level ? this.ensure() : this.ctx;
    if (!ctx || !this.master) return;
    this.master.gain.setTargetAtTime(this.volume, ctx.currentTime, 0.012);
    if (level && ctx.state === 'running') {
      this.music ??= new MenuMusic(ctx, this.master);
      this.music.setLevel(level);
    } else {
      this.music?.setLevel(0, !this.volume || ctx.state !== 'running');
    }
  };

  // The title screen offers an unobtrusive prompt only when autoplay is blocked.
  waitingForGesture = () => this.ctx?.state === 'suspended';
  subscribe = (notify: () => void) => {
    const ctx = this.ctx;
    ctx?.addEventListener('statechange', notify);
    return () => ctx?.removeEventListener('statechange', notify);
  };

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      this.ctx.onstatechange = this.sync;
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

  play(cue: Cue): void {
    if (!this.volume) return;
    if ((cue === 'hover' || cue === 'click') && !this.settings.uiSounds) return;
    const ctx = this.ensure();
    // Never queue a series of hover sounds behind the browser's autoplay lock.
    if (!ctx || !this.master || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if ((this.lastAt[cue] ?? -1) > now - (cue === 'hover' ? 0.12 : 0.06)) return;
    this.lastAt[cue] = now;
    switch (cue) {
      case 'hover':
        this.tone(now, 540, 640, 0.065, 'sine', 0.085);
        break;
      case 'click':
        this.tone(now, 460, 285, 0.085, 'sine', 0.19);
        this.rustle(now, 1800, 0.044, 0.14);
        break;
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
    window.removeEventListener('pointerdown', this.unlock, true);
    window.removeEventListener('keydown', this.unlock, true);
    document.removeEventListener('visibilitychange', this.sync);
    this.music?.dispose();
    if (this.ctx) {
      this.ctx.onstatechange = null;
      void this.ctx.close();
    }
    this.ctx = null;
  }
}
