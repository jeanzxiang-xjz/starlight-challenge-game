import { SHAKE_COOLDOWN_MS, SHAKE_FULL_MS, SHAKE_MAX_POWER, SHAKE_TAP_MS } from './config';
import type { Game } from './game';
import { sfx } from './audio';

type Source = { kind: 'pointer'; id: number } | { kind: 'key' };

/**
 * The 震一震 button: a tap shakes lightly, holding charges a stronger shake that fires on release.
 * Space drives the same state machine, so the button animates the same way for both.
 */
export class ShakeButton {
  private source: Source | null = null;
  private pressAt = 0;
  private charging = false;
  private full = false;
  private raf = 0;

  constructor(
    private readonly el: HTMLButtonElement,
    private readonly game: Game,
    /** True while something (a modal, the start layer) owns the screen. */
    private readonly blocked: () => boolean,
  ) {
    el.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    el.addEventListener('pointerup', (e) => this.onPointerUp(e));
    el.addEventListener('pointercancel', (e) => this.onPointerLost(e));
    // fires after pointerup too, when the press is already over
    el.addEventListener('lostpointercapture', (e) => this.onPointerLost(e));
    el.addEventListener('click', (e) => {
      // keyboard activation (Enter on the focused button) is a tap; pointer presses are handled above
      if (e.detail === 0 && !this.source && this.canStart()) this.fire(1);
    });
    this.render();
  }

  get pressing() {
    return this.source !== null;
  }

  /** Space pressed (repeats already filtered out). */
  keyDown() {
    if (!this.source) this.begin({ kind: 'key' });
  }

  /** Space released; true if it ended a keyboard press. */
  keyUp() {
    if (this.source?.kind !== 'key') return false;
    this.release();
    return true;
  }

  /** Drops a press without shaking (focus lost, page hidden, a modal opened). */
  cancel() {
    if (!this.source) return;
    const src = this.source;
    this.end();
    if (src.kind === 'pointer' && this.el.hasPointerCapture(src.id)) this.el.releasePointerCapture(src.id);
  }

  private onPointerDown(e: PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (this.source || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!this.begin({ kind: 'pointer', id: e.pointerId })) return;
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
  }

  private onPointerUp(e: PointerEvent) {
    if (this.source?.kind !== 'pointer' || this.source.id !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    this.release();
  }

  private onPointerLost(e: PointerEvent) {
    if (this.source?.kind !== 'pointer' || this.source.id !== e.pointerId) return;
    this.end();
  }

  private canStart() {
    const g = this.game;
    return !this.blocked() && !g.paused && !g.over && !g.cleared;
  }

  private begin(src: Source) {
    sfx.unlock();
    if (!this.canStart()) return false;
    if (this.game.shakeCooldownLeft() > 0) {
      this.restartAnim('denied');
      sfx.denied();
      return false;
    }
    this.source = src;
    this.pressAt = performance.now();
    this.charging = false;
    this.full = false;
    this.el.classList.remove('boing', 'denied');
    this.el.classList.add('pressing');
    this.schedule();
    return true;
  }

  private chargeAt(heldMs: number) {
    return Math.max(0, Math.min(1, (heldMs - SHAKE_TAP_MS) / (SHAKE_FULL_MS - SHAKE_TAP_MS)));
  }

  private release() {
    const held = performance.now() - this.pressAt;
    const power = held < SHAKE_TAP_MS ? 1 : 1 + (SHAKE_MAX_POWER - 1) * this.chargeAt(held);
    this.end();
    this.fire(power);
  }

  private fire(power: number) {
    if (!this.game.shake(power)) return;
    this.el.style.setProperty('--power', ((power - 1) / (SHAKE_MAX_POWER - 1)).toFixed(2));
    this.restartAnim('boing');
    this.schedule();
  }

  private end() {
    this.source = null;
    this.charging = false;
    this.full = false;
    this.game.charge = 0;
    sfx.chargeStop();
    this.el.classList.remove('pressing', 'charging', 'full');
    this.el.style.setProperty('--charge', '0');
  }

  private restartAnim(cls: 'boing' | 'denied') {
    this.el.classList.remove('boing', 'denied');
    void this.el.offsetWidth;
    this.el.classList.add(cls);
  }

  private schedule() {
    if (!this.raf) this.raf = requestAnimationFrame(() => this.tick());
  }

  private tick() {
    this.raf = 0;
    if (this.source) {
      if (!this.canStart()) this.cancel();
      else {
        const held = performance.now() - this.pressAt;
        if (!this.charging && held >= SHAKE_TAP_MS) {
          this.charging = true;
          this.el.classList.add('charging');
          sfx.chargeStart((SHAKE_FULL_MS - SHAKE_TAP_MS) / 1000);
        }
        const c = this.chargeAt(held);
        this.game.charge = c;
        this.el.style.setProperty('--charge', c.toFixed(3));
        if (c >= 1 && !this.full) {
          this.full = true;
          this.el.classList.add('full');
          sfx.chargeFull();
        }
      }
    }
    this.render();
    if (this.source || this.game.shakeCooldownLeft() > 0) this.schedule();
  }

  private render() {
    const cool = this.game.shakeCooldownLeft() / SHAKE_COOLDOWN_MS;
    this.el.style.setProperty('--cool', cool.toFixed(3));
    this.el.classList.toggle('cooling', cool > 0);
  }
}
