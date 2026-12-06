// The game view reads a Session. LocalSession runs the race in the browser; NetSession follows a server.
import { Race, type Car, type RaceConfig, type RaceEvent } from '../sim/race.ts';
import { DT, Vehicle, type DriverInput, type Environment } from '../sim/vehicle.ts';
import { AiDriver, speedProfile } from '../sim/ai.ts';
import { buildCar, COMPOUNDS, wetGrip, type Compound } from '../sim/car.ts';
import { getTrack, type Track } from '../sim/tracks.ts';
import { allEntrants, type Driver, type Team } from '../sim/teams.ts';
import { clamp, lerp, wrap, type Quat, type V3 } from '../sim/math.ts';
import { controlName, decodeSnapshot, phaseName, type Snapshot } from '../net/protocol.ts';
import type { Settings } from './store.ts';

export interface RenderCar { team: Team; driver: Driver; pos: V3; q: Quat; speed: number; steer: number; gear: number; rpm: number; compound: Compound; damage: number; straight: boolean; active: boolean; pit: boolean; position: number; lap: number; me: boolean; }
export interface TowerRow { index: number; position: number; abbr: string; colour: string; gap: string; compound: Compound; me: boolean; out: boolean; }
export interface Frame { cars: RenderCar[]; phase: 'lights' | 'running' | 'finished'; lights: number; control: string; time: number; water: number; rain: number; }
export interface LapSample { d: number; t: number; speed: number; throttle: number; brake: number; gear: number; }

export abstract class Session {
  track!: Track; me = 0; vehicle!: Vehicle;
  events: RaceEvent[] = [];
  trace: LapSample[] = []; bestTrace: LapSample[] = []; lastTrace: LapSample[] = []; private bestTraced = Infinity;
  abstract update(dt: number, input: DriverInput, consumeShift: () => void): void;
  abstract frame(): Frame;
  abstract tower(): TowerRow[];
  abstract hud(): { position: number; field: number; lap: number; laps: number; lapTime: number; last: number; best: number; penalty: number; dist: number; overtake: boolean; pitting: boolean; segment: string; remaining: number };
  abstract pit(compound: Compound | null): void;
  /** Records the player's telemetry every 5 m for the analysis graphs and the live delta. */
  protected record(dist: number, lapTime: number, valid: boolean, lastLap: number) {
    const d = wrap(dist, this.track.length), last = this.trace[this.trace.length - 1];
    if (last && d < last.d - this.track.length / 2) {
      if (this.trace.length > this.track.length / 8 && this.trace[0].d < 20) {
        this.lastTrace = this.trace;
        if (valid && lastLap > 0 && lastLap < this.bestTraced) { this.bestTraced = lastLap; this.bestTrace = this.trace; }
      }
      this.trace = [];
    }
    const tail = this.trace[this.trace.length - 1];
    if (!tail || d - tail.d >= 5) this.trace.push({ d, t: lapTime, speed: this.vehicle.speed * 3.6, throttle: this.vehicle.throttleOut, brake: this.vehicle.brakeOut, gear: this.vehicle.gear });
  }
  delta(dist: number, lapTime: number): number | null {
    const d = wrap(dist, this.track.length), ref = this.bestTrace.find((s) => s.d >= d);
    return ref && d > 20 ? lapTime - ref.t : null;
  }
}

/** Automatic straight mode and braking assist, applied to the player's input before it reaches the car. */
function driverAids(input: DriverInput, settings: Settings, v: Vehicle, track: Track, profile: Float32Array, water: number): DriverInput {
  const out = { ...input };
  if (settings.autoAero) out.straight = track.straights.some(([a, b]) => v.centre.s > a && v.centre.s < b);
  if (settings.brakeAssist && v.gear > 0) {
    const i = Math.floor(wrap(v.centre.s + v.speed * 0.15, track.length) / (track.length / track.n)) % track.n;
    const target = profile[i] * wetGrip(v.compound, water) ** 0.5;
    if (v.speed > target * 1.03 && v.speed > 12) { out.brake = Math.max(out.brake, clamp((v.speed - target) * 0.12, 0, 1)); out.throttle = 0; }
  }
  return out;
}

export class LocalSession extends Session {
  race: Race; settings: Settings; private acc = 0; private lapValidPrev = true;
  private profile: Float32Array; private assistDriver: AiDriver;
  replay: Float32Array[] = []; ghost: Float32Array | null = null; private lapFrames: number[] = []; private ghostBest = Infinity;
  static readonly STRIDE = 12;
  constructor(cfg: RaceConfig, settings: Settings) {
    super();
    this.settings = settings;
    this.race = new Race(cfg);
    this.track = this.race.track;
    this.me = Math.max(0, cfg.entries.findIndex((e) => e.human));
    const car = this.race.cars[this.me];
    car.assists = settings.assists;
    this.vehicle = car.v;
    this.profile = speedProfile(this.track, car.v, COMPOUNDS[car.v.compound].grip);
    this.assistDriver = new AiDriver(car.entry.driver, 'pro', cfg.seed);
  }
  get car(): Car { return this.race.cars[this.me]; }
  update(dt: number, input: DriverInput, consumeShift: () => void) {
    this.acc = Math.min(0.1, this.acc + dt);
    const car = this.car, race = this.race;
    while (this.acc >= DT) {
      this.acc -= DT;
      const mine = driverAids(input, this.settings, this.vehicle, this.track, this.profile, this.race.weather.water);
      if (!car.finished) race.submit(this.me, mine);
      race.step();
      consumeShift();
      input = { ...input, shift: 0 };
      if (race.phase === 'running' && !car.pit) {
        this.record(car.dist, race.time - car.lapStart, this.lapValidPrev && car.dist > 0, car.lastLap);
        this.lapValidPrev = car.lapValid;
      }
      if (race.ticks % 6 === 0) this.capture();
      for (const e of race.drainEvents()) {
        if (e.type === 'lap' && e.text === 'lap' && e.car === this.me) this.keepGhost(car.lastLap);
        this.events.push(e);
      }
    }
  }
  private capture() {
    const S = LocalSession.STRIDE, f = new Float32Array(this.race.cars.length * S);
    this.race.cars.forEach((c, i) => f.set([...c.v.pos, ...c.v.q, c.v.speed, c.v.steerAngle, c.v.gear, c.v.rpm, c.active ? 1 : 0], i * S));
    this.replay.push(f);
    if (this.replay.length > 20 * 60 * 12) this.replay.shift();
    if (this.race.cfg.session === 'timetrial') this.lapFrames.push(...this.car.v.pos, ...this.car.v.q);
  }
  private keepGhost(time: number) {
    if (this.race.cfg.session === 'timetrial' && this.car.lapValid && this.car.lapsDone > 0 && time < this.ghostBest) { this.ghostBest = time; this.ghost = new Float32Array(this.lapFrames); }
    this.lapFrames = [];
  }
  /** Position of the best-lap ghost at the current point in this lap. */
  ghostCar(): { pos: V3; q: Quat } | null {
    if (!this.ghost) return null;
    const i = Math.min(this.ghost.length / 7 - 1, Math.floor((this.race.time - this.car.lapStart) * 20)) * 7;
    if (i < 0) return null;
    const g = this.ghost;
    return { pos: [g[i], g[i + 1], g[i + 2]], q: [g[i + 3], g[i + 4], g[i + 5], g[i + 6]] };
  }
  reset() {
    const c = this.car, v = c.v, s = v.centre.s, line = this.track.nodeAt(s).line;
    if (c.pit || c.finished || this.race.phase !== 'running') return;
    const p = this.track.point(s, line);
    v.place(p[0], p[2], this.track.heading(s), this.track);
    c.lapValid = false;
    if (this.race.isRace) { c.penalty += 5; this.events.push({ time: this.race.time, type: 'penalty', text: 'Recovered to the track: 5s penalty', car: this.me }); }
  }
  frame(): Frame {
    const r = this.race;
    return { phase: r.phase, lights: r.lights, control: r.control, time: r.time, water: r.weather.water, rain: r.weather.rain,
      cars: r.cars.map((c, i) => ({ team: c.entry.team, driver: c.entry.driver, pos: c.v.pos, q: c.v.q, speed: c.v.speed, steer: c.v.steerAngle, gear: c.v.gear, rpm: c.v.rpm, compound: c.v.compound, damage: c.v.damage.frontWing, straight: c.v.straightOpen, active: c.active, pit: !!c.pit, position: c.position, lap: c.lapsDone, me: i === this.me })) };
  }
  tower(): TowerRow[] {
    const r = this.race;
    return r.order.map((c) => {
      const ahead = r.order[c.position - 2];
      const gap = c.retired ? 'OUT' : c.eliminated ? 'ELIM' : !r.isRace ? (c.bestLap < Infinity ? c.bestLap.toFixed(3) : '-') : c.finished ? 'FIN' : c.pit ? 'PIT' : ahead ? `+${Math.max(0, r.gapAhead(c)).toFixed(1)}` : 'LEAD';
      return { index: c.index, position: c.position, abbr: c.entry.driver.abbr, colour: c.entry.team.primary, gap, compound: c.v.compound, me: c.index === this.me, out: !!c.retired || c.eliminated };
    });
  }
  hud() {
    const r = this.race, c = this.car;
    return { position: c.position, field: r.cars.length, lap: Math.min(c.lapsDone + 1, r.isRace ? r.cfg.laps : 999), laps: r.isRace ? r.cfg.laps : 0,
      lapTime: r.phase === 'running' ? r.time - c.lapStart : 0, last: c.lastLap, best: c.bestLap, penalty: c.penalty, dist: c.dist, overtake: c.overtake, pitting: !!c.pit,
      segment: r.cfg.session === 'qualifying' ? `Q${r.segment}` : '', remaining: r.cfg.session === 'qualifying' ? r.segmentLength - r.segmentTime : 0 };
  }
  pit(compound: Compound | null) { this.race.requestPit(this.me, compound); }
}

interface Pending { seq: number; input: DriverInput; }
export class NetSession extends Session {
  private send: (m: object) => void; private snaps: { at: number; snap: Snapshot }[] = [];
  private pending: Pending[] = []; private seq = 0; private acc = 0; private settings: Settings; private profile: Float32Array;
  private drivers: { team: Team; driver: Driver }[]; private laps: number; private lapStart = 0; private lapsSeen = 0; private offset: V3 = [0, 0, 0];
  constructor(trackId: string, grid: string[], me: number, laps: number, settings: Settings, send: (m: object) => void) {
    super();
    this.track = getTrack(trackId); this.me = me; this.laps = laps; this.send = send; this.settings = settings;
    const all = allEntrants();
    this.drivers = grid.map((id) => all.find((e) => e.driver.id === id)!);
    this.vehicle = new Vehicle(buildCar(this.drivers[me].team));
    this.vehicle.place(0, 0, 0, this.track);
    this.profile = speedProfile(this.track, this.vehicle, COMPOUNDS[this.vehicle.compound].grip);
  }
  private get latest() { return this.snaps[this.snaps.length - 1]?.snap; }
  private env(s: Snapshot): Environment { return { water: s.water, grip: 1, airTemp: this.track.def.temp, wake: 0, overtake: false, wearScale: 1 }; }
  receive(buf: ArrayBuffer) {
    const snap = decodeSnapshot(buf);
    if (this.latest && snap.tick <= this.latest.tick) this.snaps = [];
    this.snaps.push({ at: performance.now(), snap });
    if (this.snaps.length > 20) this.snaps.shift();
    if (snap.cars[this.me].lap !== this.lapsSeen) { this.lapsSeen = snap.cars[this.me].lap; this.lapStart = snap.time; }
    if (phaseName(snap.phase) === 'lights') this.lapStart = snap.time;
    // Reconcile: take the server state, then replay inputs it has not yet applied.
    const before = [...this.vehicle.pos] as V3;
    this.vehicle.load(snap.own);
    this.pending = this.pending.filter((p) => p.seq > snap.ack);
    if (!(snap.cars[this.me].flags & 2)) for (const p of this.pending.slice(-40)) for (let i = 0; i < 2; i++) this.vehicle.step(p.input, this.track, this.env(snap), this.settings.assists);
    // Blend small corrections over a few frames instead of snapping.
    const diff: V3 = [before[0] - this.vehicle.pos[0] + this.offset[0], before[1] - this.vehicle.pos[1] + this.offset[1], before[2] - this.vehicle.pos[2] + this.offset[2]];
    this.offset = Math.hypot(diff[0], diff[2]) < 4 ? diff : [0, 0, 0];
  }
  update(dt: number, input: DriverInput, consumeShift: () => void) {
    this.acc = Math.min(0.1, this.acc + dt);
    const s = this.latest;
    while (this.acc >= DT * 2) {
      this.acc -= DT * 2;
      if (!s) continue;
      const seq = ++this.seq, mine = driverAids(input, this.settings, this.vehicle, this.track, this.profile, s.water);
      this.send({ t: 'input', seq, input: mine });
      this.pending.push({ seq, input: mine });
      if (this.pending.length > 120) this.pending.shift();
      if (!(s.cars[this.me].flags & 2)) for (let i = 0; i < 2; i++) this.vehicle.step(mine, this.track, this.env(s), this.settings.assists);
      consumeShift();
      input = { ...input, shift: 0 };
    }
    this.offset = this.offset.map((v) => v * Math.exp(-dt * 8)) as V3;
    if (s && phaseName(s.phase) === 'running') this.record(s.ownDist, s.time - this.lapStart, s.ownDist > 0, s.ownLastLap);
  }
  frame(): Frame {
    const target = performance.now() - 100;
    let a = this.snaps[0], b = this.snaps[this.snaps.length - 1];
    for (let i = this.snaps.length - 1; i > 0; i--) if (this.snaps[i - 1].at <= target) { a = this.snaps[i - 1]; b = this.snaps[i]; break; }
    const s = this.latest;
    if (!s) return { phase: 'lights', lights: 0, control: 'green', time: 0, water: 0, rain: 0, cars: [] };
    const t = clamp((target - a.at) / Math.max(1, b.at - a.at), 0, 1);
    const cars = this.drivers.map((d, i): RenderCar => {
      const x = a.snap.cars[i], y = b.snap.cars[i], mine = i === this.me, c = s.cars[i];
      const sign = x.q[0] * y.q[0] + x.q[1] * y.q[1] + x.q[2] * y.q[2] + x.q[3] * y.q[3] < 0 ? -1 : 1;
      let q = x.q.map((v, k) => lerp(v, y.q[k] * sign, t)) as Quat;
      const l = Math.hypot(...q) || 1;
      q = q.map((v) => v / l) as Quat;
      const v = this.vehicle;
      return { team: d.team, driver: d.driver, me: mine,
        pos: mine ? [v.pos[0] + this.offset[0], v.pos[1] + this.offset[1], v.pos[2] + this.offset[2]] : [lerp(x.x, y.x, t), lerp(x.y, y.y, t), lerp(x.z, y.z, t)],
        q: mine ? v.q : q, speed: mine ? v.speed : Math.hypot(c.vx, c.vy, c.vz), steer: mine ? v.steerAngle : c.steer, gear: mine ? v.gear : c.gear, rpm: mine ? v.rpm : c.rpm,
        compound: 'SMHIW'[c.compound] as Compound, damage: c.damage, straight: !!(c.flags & 16), active: !!(c.flags & 1), pit: !!(c.flags & 2), position: c.position, lap: c.lap };
    });
    return { phase: phaseName(s.phase), lights: s.lights, control: controlName(s.control), time: s.time, water: s.water, rain: s.water, cars };
  }
  tower(): TowerRow[] {
    const s = this.latest;
    if (!s) return [];
    return s.cars.map((c, i) => ({ index: i, position: c.position, abbr: this.drivers[i].driver.abbr, colour: this.drivers[i].team.primary,
      gap: c.flags & 8 ? 'OUT' : c.flags & 4 ? 'FIN' : c.flags & 2 ? 'PIT' : `L${c.lap + 1}`, compound: 'SMHIW'[c.compound] as Compound, me: i === this.me, out: !!(c.flags & 8) })).sort((a, b) => a.position - b.position);
  }
  hud() {
    const s = this.latest, c = s?.cars[this.me];
    return { position: c?.position ?? 1, field: this.drivers.length, lap: Math.min((c?.lap ?? 0) + 1, this.laps), laps: this.laps,
      lapTime: s && phaseName(s.phase) === 'running' ? s.time - this.lapStart : 0, last: s?.ownLastLap ?? 0, best: s?.ownBestLap || Infinity, penalty: c?.penalty ?? 0,
      dist: s?.ownDist ?? 0, overtake: !!(s && s.ownFlags & 1), pitting: !!(s && s.ownFlags & 2), segment: '', remaining: 0 };
  }
  pit(compound: Compound | null) { this.send({ t: 'pit', compound }); }
}
