import { clamp, loopDiff, wrap, Rng } from './math.ts';
import type { Track } from './tracks.ts';
import type { Driver } from './teams.ts';
import { COMPOUNDS, wetGrip } from './car.ts';
import { idleInput, steerLock, type DriverInput, type Vehicle } from './vehicle.ts';

export type Difficulty = 'rookie' | 'amateur' | 'pro' | 'elite';
export const DIFFICULTY: Record<Difficulty, number> = { rookie: 0.78, amateur: 0.86, pro: 0.93, elite: 0.99 };
export interface Other { s: number; d: number; speed: number; lapped: boolean; lapping: boolean; stopped?: boolean; }

/** Target speed for every track node given the grip this car expects. */
export function speedProfile(track: Track, v: Vehicle, grip: number): Float32Array {
  const N = track.nodes, n = N.length, ds = track.length / n, out = new Float32Array(n);
  const mu = v.p.mu * 0.86 * grip, m = v.mass, k = 0.5 * 1.2 * v.p.cla;
  for (let i = 0; i < n; i++) {
    const den = N[i].lineK - (mu * k) / m;
    out[i] = den <= 1e-5 ? 105 : Math.min(105, Math.sqrt((mu * 9.81) / den));
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = out[(i + 1) % n];
      const cap = mu * (9.81 + (k * next * next) / m) * 0.8;
      const lat = next * next * N[i].lineK;
      const a = Math.min(46, Math.sqrt(Math.max(cap * cap - lat * lat, (cap * 0.3) ** 2)));
      out[i] = Math.min(out[i], Math.sqrt(next * next + 2 * a * ds));
    }
  }
  return out;
}

export class AiDriver {
  driver: Driver; skill: number; rng: Rng;
  offset = 0; bias = 0; mistake = 0; biasTimer = 0; stuck = 0; reversing = 0;
  private profile: Float32Array | null = null; private profileKey = '';
  constructor(driver: Driver, difficulty: Difficulty, seed: number) {
    this.driver = driver; this.skill = DIFFICULTY[difficulty]; this.rng = new Rng(seed);
  }
  /** 0..1 pace factor from ratings, difficulty and conditions. */
  pace(water: number, qualifying: boolean): number {
    const r = this.driver.ratings;
    const base = (qualifying ? r.qualifying : r.pace) / 100;
    const wet = water > 0.08 ? 1 - ((100 - r.wet) / 100) * water * 0.22 : 1;
    return this.skill * (0.885 + base * 0.12) * wet;
  }
  drive(v: Vehicle, track: Track, others: Other[], water: number, qualifying: boolean, speedLimit: number, holdLine: boolean): DriverInput {
    const input = idleInput(), s = v.centre.s, d = v.centre.d, speed = v.speed;
    const key = `${v.compound}|${Math.round(water * 12)}|${Math.round(v.mass / 8)}|${Math.round(v.damage.frontWing * 5 + v.damage.floor * 5)}`;
    if (key !== this.profileKey) {
      this.profileKey = key;
      const grip = COMPOUNDS[v.compound].grip * wetGrip(v.compound, water) * (1 - v.damage.frontWing * 0.1 - v.damage.floor * 0.08);
      this.profile = speedProfile(track, v, grip);
    }
    const prof = this.profile!, n = track.n, step = track.length / n;
    const at = (dist: number) => prof[Math.floor(wrap(dist, track.length) / step) % n];

    // Small errors, more frequent for inconsistent drivers and in the wet.
    this.biasTimer -= 1 / 60;
    if (this.biasTimer <= 0) {
      this.biasTimer = this.rng.range(1.5, 4);
      this.bias = this.rng.range(-1, 1) * ((100 - this.driver.ratings.consistency) / 100) * 0.05;
      this.mistake = this.rng.next() < ((100 - this.driver.ratings.consistency) / 100) * 0.035 * (1 + water * 2) * (1 + (80 - this.driver.ratings.experience) * 0.01) ? this.rng.range(0.3, 1.1) : 0;
    }
    this.mistake = Math.max(0, this.mistake - 1 / 60);

    // Traffic: pick a lateral offset to pass, defend or leave room.
    let want = 0, follow = Infinity, minLat = -99, maxLat = 99;
    const node = track.nodeAt(s + 10 + speed * 0.4);
    const r = this.driver.ratings;
    for (const o of others) {
      const gap = loopDiff(o.s, s, track.length), side = o.d - d;
      if (o.stopped && gap > -2 && gap < 20 + speed * 1.4 && Math.abs(o.d - node.line - this.offset) < 4) {
        // A stationary car is an obstacle to drive round, never one to queue behind.
        want = clamp(o.d + (o.d > 0 ? -3.8 : 3.8) - node.line, -9, 9);
        if (gap < 12 + speed * 0.8 && Math.abs(side) < 2.4) follow = Math.min(follow, 9);
      } else if (Math.abs(gap) < 8 && Math.abs(side) < 4.2) {
        // Alongside: leave a car's width and take a touch of speed off.
        if (side > 0) maxLat = Math.min(maxLat, o.d - 3.2); else minLat = Math.max(minLat, o.d + 3.2);
        if (gap > 0 && Math.abs(side) < 2.2) follow = Math.min(follow, o.speed - 1);
      } else if (gap > 0 && gap < 8 + speed * 0.55 && Math.abs(side) < 2.6) {
        const closing = speed - o.speed;
        if (!holdLine && (closing > 1.5 - r.aggression / 100 + (85 - r.racecraft) * 0.02 || o.lapped)) {
          const passSide = o.d > 0 ? -1 : 1;
          want = clamp(o.d + passSide * 3.2 - node.line, -9, 9);
        }
        if (gap < 9 + speed * 0.2 && Math.abs(side) < 2.4) follow = Math.min(follow, o.speed + (gap - 8) * 0.8);
      } else if (gap < 0 && gap > -18 && o.lapping) want = clamp(node.half - 2 - node.line, -9, 9); // yield under blue flags
      else if (!holdLine && gap < 0 && gap > -12 && o.speed > speed + 1 && r.aggression > 70) want = clamp((o.d - node.line) * 0.4, -2, 2);
    }
    this.offset += clamp(want - this.offset, -3.5 / 60, 3.5 / 60);

    // Pure-pursuit steering towards a point ahead on the line.
    const look = 7 + speed * 0.28;
    const ahead = track.nodeAt(s + look);
    const lateral = clamp(clamp(ahead.line + this.offset, minLat, Math.max(minLat, maxLat)), -ahead.half + 1.1, ahead.half - 1.1);
    const target = track.point(s + look, lateral);
    const dx = target[0] - v.pos[0], dz = target[2] - v.pos[2];
    const f = v.forward, fl = Math.hypot(f[0], f[2]) || 1;
    // Signed angle to the target, positive to the left.
    const angle = Math.atan2(dx * (f[2] / fl) - dz * (f[0] / fl), dx * (f[0] / fl) + dz * (f[2] / fl));
    const dist = Math.hypot(dx, dz);
    const wheelAngle = Math.atan((2 * v.p.wheelbase * Math.sin(angle)) / dist) * 1.08;
    // Counter-steer when the car rotates faster than the path needs.
    const yawWanted = (speed * 2 * Math.sin(angle)) / dist;
    input.steer = clamp(-(wheelAngle + (yawWanted - v.w[1]) * 0.06) / steerLock(v.p, speed, true), -1, 1);

    let pace = this.pace(water, qualifying) + this.bias;
    let goal = Math.min(at(s + speed * 0.12) * pace * (minLat > -99 || maxLat < 99 ? 0.97 : 1), speedLimit, Math.max(0, follow));
    if (this.mistake > 0) goal *= 1.07; // braking too late
    const off = Math.abs(d) > v.centre.half + 0.5;
    if (off) goal = Math.min(goal, 28);
    if (Math.abs(angle) > 0.7) goal = Math.min(goal, 12);
    const err = goal - speed;
    input.throttle = clamp(err * 0.45 + 0.12, 0, 1);
    input.brake = err < -0.7 ? clamp(-err * 0.22, 0, 1) : 0;
    if (input.brake > 0) input.throttle = 0;
    if (speed < 55) input.throttle = Math.min(input.throttle, 0.45 + speed / 80 + (1 - Math.min(1, Math.abs(v.gLat) / 2.5)) * 0.4);
    input.deploy = v.battery > 1.5e6 ? 3 : v.battery > 6e5 ? 2 : 1;
    input.boost = r.aggression > 60 && v.battery > 2e6 && follow < Infinity;
    input.straight = track.straights.some(([a, b]) => s > a && s < b);

    // Recovery from a spin or a wall.
    if (speed < 2 && input.throttle > 0.2) this.stuck += 1 / 60; else this.stuck = Math.max(0, this.stuck - 1 / 120);
    if (this.stuck > 1.5) { this.reversing = 3.2; this.stuck = 0; }
    if (this.reversing > 0) {
      this.reversing -= 1 / 60;
      const along = f[0] * v.centre.tx + f[2] * v.centre.tz;
      if (along < 0.9) {
        input.steer = -input.steer;
        // Stop first: reverse can only be selected at a standstill.
        if (v.gear === -1) { input.throttle = 0.5; input.brake = 0; } else { input.throttle = 0; input.brake = 1; input.shift = -1; }
      }
    }
    if (this.reversing <= 0 && v.gear === -1) { input.throttle = 0; input.brake = 1; input.shift = 1; }
    return input;
  }
}
