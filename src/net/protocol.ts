import { clamp } from '../sim/math.ts';
import { idleInput, Vehicle, type DriverInput } from '../sim/vehicle.ts';
import type { Race } from '../sim/race.ts';
import type { WeatherMode } from '../sim/weather.ts';

export interface RoomSettings { trackId: string; laps: number; weather: WeatherMode; aiFill: boolean; damage: boolean; }
export interface LobbyPlayer { name: string; driverId: string; ready: boolean; host: boolean; connected: boolean; }
export type ClientMessage =
  | { t: 'create'; name: string; settings: RoomSettings }
  | { t: 'join'; name: string; code: string }
  | { t: 'resume'; code: string; token: string }
  | { t: 'seat'; driverId: string }
  | { t: 'assists'; assists: { abs: boolean; tc: boolean; steering: boolean; autoGears: boolean } }
  | { t: 'ready'; value: boolean }
  | { t: 'start' }
  | { t: 'input'; seq: number; input: DriverInput }
  | { t: 'pit'; compound: string | null }
  | { t: 'leave' };
export type ServerMessage =
  | { t: 'joined'; code: string; token: string; you: string }
  | { t: 'lobby'; code: string; settings: RoomSettings; players: LobbyPlayer[]; racing: boolean }
  | { t: 'begin'; settings: RoomSettings; grid: string[]; humans: string[]; yourIndex: number; seed: number }
  | { t: 'event'; type: string; text: string; car?: number }
  | { t: 'results'; rows: { position: number; driver: string; team: string; time: number; status: string; human: boolean }[] }
  | { t: 'error'; message: string };

/** Never trust a client: clamp every field to its legal range. */
export function sanitiseInput(raw: unknown): DriverInput {
  const r = (raw ?? {}) as Record<string, unknown>, out = idleInput();
  const num = (v: unknown, a: number, b: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, a, b) : 0);
  out.steer = num(r.steer, -1, 1); out.throttle = num(r.throttle, 0, 1); out.brake = num(r.brake, 0, 1); out.clutch = num(r.clutch, 0, 1);
  out.shift = r.shift === 1 ? 1 : r.shift === -1 ? -1 : 0;
  out.boost = r.boost === true; out.straight = r.straight === true;
  out.deploy = r.deploy === 0 || r.deploy === 1 || r.deploy === 3 ? r.deploy : 2;
  return out;
}

export interface CarSnapshot {
  x: number; y: number; z: number; q: [number, number, number, number]; vx: number; vy: number; vz: number;
  steer: number; rpm: number; gear: number; lap: number; position: number; compound: number; damage: number; flags: number; penalty: number;
}
export interface Snapshot { tick: number; ack: number; phase: number; lights: number; control: number; time: number; water: number; cars: CarSnapshot[]; own: Float64Array; ownDist: number; ownLastLap: number; ownBestLap: number; ownFlags: number; }
const PHASES = ['lights', 'running', 'finished'] as const, CONTROLS = ['green', 'yellow', 'vsc', 'sc', 'red'] as const;
export const phaseName = (i: number) => PHASES[i] ?? 'running';
export const controlName = (i: number) => CONTROLS[i] ?? 'green';
const HEADER = 20, PER_CAR = 38, OWN_HEAD = 16;

export function encodeSnapshot(race: Race, index: number, ack: number): ArrayBuffer {
  const n = race.cars.length, buf = new ArrayBuffer(HEADER + n * PER_CAR + OWN_HEAD + Vehicle.STATE_SIZE * 8), d = new DataView(buf);
  d.setUint8(0, 1); d.setUint8(1, n); d.setUint8(2, PHASES.indexOf(race.phase)); d.setUint8(3, race.lights);
  d.setUint32(4, race.ticks); d.setUint32(8, ack); d.setFloat32(12, race.time); d.setUint8(16, CONTROLS.indexOf(race.control)); d.setUint8(17, Math.round(race.weather.water * 255));
  let o = HEADER;
  for (const c of race.cars) {
    const v = c.v;
    for (const x of v.pos) { d.setFloat32(o, x); o += 4; }
    for (const x of v.q) { d.setInt16(o, Math.round(x * 32767)); o += 2; }
    for (const x of v.vel) { d.setInt16(o, Math.round(clamp(x, -320, 320) * 100)); o += 2; }
    d.setInt8(o++, Math.round(v.steerAngle * 300)); d.setUint16(o, Math.round(v.rpm)); o += 2;
    d.setInt8(o++, v.gear); d.setUint8(o++, clamp(c.lapsDone, 0, 255)); d.setUint8(o++, c.position);
    d.setUint8(o++, 'SMHIW'.indexOf(v.compound)); d.setUint8(o++, Math.round(v.damage.frontWing * 255));
    d.setUint8(o++, (c.active ? 1 : 0) | (c.pit ? 2 : 0) | (c.finished ? 4 : 0) | (c.retired ? 8 : 0) | (v.straightOpen ? 16 : 0));
    d.setUint8(o++, clamp(Math.round(c.penalty), 0, 255)); o += 2;
  }
  const me = race.cars[index];
  d.setFloat32(o, me.dist); d.setFloat32(o + 4, me.lastLap); d.setFloat32(o + 8, Number.isFinite(me.bestLap) ? me.bestLap : 0);
  d.setUint8(o + 12, (me.overtake ? 1 : 0) | (me.pit ? 2 : 0)); o += OWN_HEAD;
  for (const x of me.v.save()) { d.setFloat64(o, x); o += 8; }
  return buf;
}
export function decodeSnapshot(buf: ArrayBuffer): Snapshot {
  const d = new DataView(buf), n = d.getUint8(1), cars: CarSnapshot[] = [];
  let o = HEADER;
  const f32 = () => { const v = d.getFloat32(o); o += 4; return v; };
  const i16 = () => { const v = d.getInt16(o); o += 2; return v; };
  for (let i = 0; i < n; i++) {
    const x = f32(), y = f32(), z = f32();
    const q: [number, number, number, number] = [i16() / 32767, i16() / 32767, i16() / 32767, i16() / 32767];
    const vx = i16() / 100, vy = i16() / 100, vz = i16() / 100;
    const steer = d.getInt8(o++) / 300, rpm = d.getUint16(o); o += 2;
    const gear = d.getInt8(o++), lap = d.getUint8(o++), position = d.getUint8(o++), compound = d.getUint8(o++), damage = d.getUint8(o++) / 255, flags = d.getUint8(o++), penalty = d.getUint8(o++);
    o += 2;
    cars.push({ x, y, z, q, vx, vy, vz, steer, rpm, gear, lap, position, compound, damage, flags, penalty });
  }
  const ownDist = d.getFloat32(o), ownLastLap = d.getFloat32(o + 4), ownBestLap = d.getFloat32(o + 8), ownFlags = d.getUint8(o + 12);
  o += OWN_HEAD;
  const own = new Float64Array(Vehicle.STATE_SIZE);
  for (let i = 0; i < own.length; i++) { own[i] = d.getFloat64(o); o += 8; }
  return { tick: d.getUint32(4), ack: d.getUint32(8), phase: d.getUint8(2), lights: d.getUint8(3), control: d.getUint8(16), water: d.getUint8(17) / 255, time: d.getFloat32(12), cars, own, ownDist, ownLastLap, ownBestLap, ownFlags };
}
