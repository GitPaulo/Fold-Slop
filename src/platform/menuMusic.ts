/** Stream the original loop. Decoding two minutes into a stereo AudioBuffer would keep
 * tens of MB resident even during gameplay. The same element resumes on returning to menus.
 */
import musicUrl from '../assets/forget-me-not.ogg?url';

export class MenuMusic {
  private readonly track = new Audio(musicUrl);
  private readonly level: GainNode;
  private stopTimer: number | undefined;

  constructor(
    private readonly ctx: AudioContext,
    output: AudioNode,
  ) {
    this.track.loop = true;
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    ctx.createMediaElementSource(this.track).connect(this.level).connect(output);
  }

  setLevel(volume: number, immediate = false) {
    window.clearTimeout(this.stopTimer);
    const gain = this.level.gain;
    const now = this.ctx.currentTime;
    gain.cancelScheduledValues(now);
    if (immediate) gain.setValueAtTime(volume, now);
    else gain.setTargetAtTime(volume, now, volume ? 0.16 : 0.065);

    if (volume > 0) {
      this.resume();
    } else if (immediate) {
      this.track.pause();
    } else if (!this.track.paused) {
      this.stopTimer = window.setTimeout(() => this.track.pause(), 350);
    }
  }

  resume() {
    if (!this.track.paused || this.track.error) return;
    // A browser can block the media element independently of the Web Audio context.
    void this.track.play().catch((error: DOMException) => {
      if (error.name !== 'NotAllowedError' && error.name !== 'AbortError')
        console.warn('Menu music unavailable', error);
    });
  }

  dispose() {
    window.clearTimeout(this.stopTimer);
    this.track.pause();
    this.track.removeAttribute('src');
    this.track.load();
    this.level.disconnect();
  }
}
