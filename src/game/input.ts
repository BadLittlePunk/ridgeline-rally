import { CarInput } from '../vehicle/physics';

type Action = 'recover' | 'restart' | 'camera' | 'ghosts' | 'pause';

export class Input {
  private keys = new Set<string>();
  private touch = { left: false, right: false, gas: false, brake: false, drift: false, boost: false, jump: false };
  private listeners: Partial<Record<Action, () => void>> = {};
  enabled = true;
  steerSmoothed = 0;
  anyDriveInput = false;

  constructor() {
    window.addEventListener('keydown', e => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const k = e.code;
      if (!this.keys.has(k)) this.onPress(k);
      this.keys.add(k);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  on(a: Action, f: () => void) { this.listeners[a] = f; }

  private onPress(k: string) {
    if (!this.enabled && k !== 'Escape' && k !== 'KeyP') return;
    if (k === 'KeyR') this.listeners.recover?.();
    if (k === 'KeyF') this.listeners.restart?.();
    if (k === 'KeyC') this.listeners.camera?.();
    if (k === 'KeyG') this.listeners.ghosts?.();
    if (k === 'Escape' || k === 'KeyP') this.listeners.pause?.();
  }

  bindTouch(root: HTMLElement) {
    root.querySelectorAll<HTMLElement>('[data-touch]').forEach(el => {
      const key = el.dataset.touch as keyof typeof this.touch;
      const set = (v: boolean) => (e: Event) => { e.preventDefault(); this.touch[key] = v; el.classList.toggle('on', v); };
      el.addEventListener('touchstart', set(true), { passive: false });
      el.addEventListener('touchend', set(false), { passive: false });
      el.addEventListener('touchcancel', set(false), { passive: false });
      el.addEventListener('mousedown', set(true));
      el.addEventListener('mouseup', set(false));
      el.addEventListener('mouseleave', set(false));
    });
  }

  read(): CarInput {
    const k = this.keys, t = this.touch;
    let throttle = (k.has('KeyW') || k.has('ArrowUp') || t.gas) ? 1 : 0;
    let brake = (k.has('KeyS') || k.has('ArrowDown') || t.brake) ? 1 : 0;
    let steer = ((k.has('KeyD') || k.has('ArrowRight') || t.right) ? 1 : 0) - ((k.has('KeyA') || k.has('ArrowLeft') || t.left) ? 1 : 0);
    let handbrake = k.has('Space') || t.drift;
    let boost = k.has('ShiftLeft') || k.has('ShiftRight') || t.boost;
    let jump = k.has('KeyJ') || k.has('KeyE') || t.jump;
    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const ax = gp.axes[0] ?? 0;
      if (Math.abs(ax) > 0.12) steer = ax;
      const rt = gp.buttons[7]?.value ?? 0, lt = gp.buttons[6]?.value ?? 0;
      if (rt > 0.05) throttle = rt;
      if (lt > 0.05) brake = lt;
      if (gp.buttons[0]?.pressed) jump = true;
      if (gp.buttons[1]?.pressed || gp.buttons[5]?.pressed) handbrake = true;
      if (gp.buttons[2]?.pressed || gp.buttons[4]?.pressed) boost = true;
      break;
    }
    if (!this.enabled) { throttle = brake = steer = 0; handbrake = boost = jump = false; }
    this.anyDriveInput = throttle > 0 || brake > 0;
    return { throttle, brake, steer, handbrake, boost, jump, pitch: brake - throttle };
  }
}
