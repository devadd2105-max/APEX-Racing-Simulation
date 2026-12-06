import { clamp } from '../sim/math.ts';
import { idleInput, type DeployMode, type DriverInput } from '../sim/vehicle.ts';
import type { Settings } from './store.ts';

export type Action = 'camera' | 'pit' | 'tyre' | 'reset' | 'pause' | 'deploy' | 'debug';
export class Controls {
  private down = new Set<string>(); private pressed: string[] = [];
  private steer = 0; private throttle = 0; private brake = 0; private shift: -1 | 0 | 1 = 0;
  private padPrev: boolean[] = [];
  deploy: DeployMode = 2;
  touch = { left: false, right: false, throttle: false, brake: false, boost: false };
  actions: Action[] = []; source: 'keyboard' | 'gamepad' | 'touch' = 'keyboard';
  settings: Settings;
  /** Set while the options screen is waiting for a new key. */
  capture: ((code: string) => void) | null = null;
  constructor(settings: Settings) {
    this.settings = settings;
    addEventListener('keydown', (e) => {
      if (this.capture) { e.preventDefault(); this.capture(e.code); this.capture = null; return; }
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'F3' || Object.values(this.settings.keys).includes(e.code) && document.body.classList.contains('driving')) e.preventDefault();
      if (!e.repeat) this.pressed.push(e.code);
      this.down.add(e.code); this.source = 'keyboard';
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }
  private act(a: Action) {
    if (a === 'deploy') this.deploy = ((this.deploy + 1) % 4) as DeployMode;
    this.actions.push(a);
  }
  /** Called once per rendered frame. */
  read(dt: number, manualGears: boolean): DriverInput {
    const k = this.settings.keys, has = (a: string) => this.down.has(k[a]);
    for (const code of this.pressed.splice(0)) {
      if (code === k.shiftUp) this.shift = 1;
      else if (code === k.shiftDown) this.shift = -1;
      else if (code === 'F3') this.act('debug');
      else for (const a of ['camera', 'pit', 'tyre', 'reset', 'pause', 'deploy'] as const) if (code === k[a]) this.act(a);
    }
    const t = this.touch;
    const left = has('left') || t.left, right = has('right') || t.right;
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    const rate = target === 0 || Math.sign(target) !== Math.sign(this.steer) ? 6 : 3;
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);
    this.throttle = clamp(this.throttle + (has('throttle') || t.throttle ? 6 : -10) * dt, 0, 1);
    this.brake = clamp(this.brake + (has('brake') || t.brake ? 6 : -12) * dt, 0, 1);
    if (t.left || t.right || t.throttle || t.brake) this.source = 'touch';
    const out = idleInput();
    out.steer = this.steer; out.throttle = this.throttle; out.brake = this.brake;
    out.boost = has('boost') || t.boost; out.straight = has('aero'); out.clutch = has('clutch') ? 1 : 0; out.deploy = this.deploy;
    const pad = typeof navigator.getGamepads === 'function' ? [...navigator.getGamepads()].find((p) => p?.connected) : null;
    if (pad) {
      const cfg = this.settings.pad, axis = pad.axes[cfg.steerAxis] ?? 0;
      const value = (i: number) => pad.buttons[i]?.value ?? 0;
      const steer = Math.abs(axis) < cfg.deadzone ? 0 : (Math.sign(axis) * (Math.abs(axis) - cfg.deadzone)) / (1 - cfg.deadzone);
      if (steer || value(cfg.throttle) > 0.05 || value(cfg.brake) > 0.05) this.source = 'gamepad';
      if (this.source === 'gamepad') { out.steer = steer * Math.abs(steer) * 0.4 + steer * 0.6; out.throttle = value(cfg.throttle); out.brake = value(cfg.brake); }
      const edge = (i: number) => !!pad.buttons[i]?.pressed && !this.padPrev[i];
      if (edge(5)) this.shift = 1;
      if (edge(4)) this.shift = -1;
      if (edge(3)) this.act('camera');
      if (edge(2)) this.act('pit');
      if (edge(1)) this.act('deploy');
      if (edge(9)) this.act('pause');
      out.boost = out.boost || !!pad.buttons[0]?.pressed;
      this.padPrev = pad.buttons.map((b) => b.pressed);
    }
    // Gear requests: manual shifting, or choosing reverse (down at a standstill) and leaving it (up).
    out.shift = this.shift;
    return out;
  }
  requestShift(direction: 1 | -1) { this.shift = direction; }
  /** Drops anything held or queued, so a new session does not start with input left over from the menus. */
  reset() {
    this.down.clear(); this.pressed.length = 0; this.actions.length = 0;
    this.steer = this.throttle = this.brake = 0; this.shift = 0; this.deploy = 2;
    for (const k of Object.keys(this.touch) as (keyof Controls['touch'])[]) this.touch[k] = false;
  }
  /** A gear change request is consumed by exactly one simulation tick. */
  consumeShift() { this.shift = 0; }
}
