export type V3 = [number, number, number];
export type Quat = [number, number, number, number]; // x y z w
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const wrap = (x: number, m: number) => ((x % m) + m) % m;
/** Signed shortest difference a-b on a loop of length m. */
export const loopDiff = (a: number, b: number, m: number) => wrap(a - b + m / 2, m) - m / 2;
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.sqrt(dot(a, a));
export const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export function qRot(q: Quat, v: V3): V3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}
export const qInvRot = (q: Quat, v: V3): V3 => qRot([-q[0], -q[1], -q[2], q[3]], v);
export const qYaw = (h: number): Quat => [0, Math.sin(h / 2), 0, Math.cos(h / 2)];
/** Integrate orientation by a world-frame angular velocity. */
export function qIntegrate(q: Quat, w: V3, dt: number): Quat {
  const [x, y, z, s] = q, [a, b, c] = w, h = dt / 2;
  const r: Quat = [
    x + h * (a * s + b * z - c * y),
    y + h * (b * s + c * x - a * z),
    z + h * (c * s + a * y - b * x),
    s - h * (a * x + b * y + c * z),
  ];
  const l = Math.hypot(r[0], r[1], r[2], r[3]);
  return [r[0] / l, r[1] / l, r[2] / l, r[3] / l];
}
/** Seeded generator (mulberry32). The simulation never uses Math.random. */
export class Rng {
  state: number;
  constructor(seed: number) { this.state = seed >>> 0; }
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(n: number) { return Math.floor(this.next() * n); }
}
export const hashString = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
