import { clamp, lerp, loopDiff, wrap, Rng } from './math.ts';
import { getTrack, type Track } from './tracks.ts';
import { allEntrants, type Driver, type Team } from './teams.ts';
import { bestCompoundForWater, buildCar, defaultSetup, noUpgrades, COMPOUNDS, type Compound, type Setup, type Upgrades } from './car.ts';
import { DT, Vehicle, allAssists, idleInput, type Assists, type DriverInput, type Environment } from './vehicle.ts';
import { AiDriver, type Difficulty, type Other } from './ai.ts';
import { Weather, type WeatherMode } from './weather.ts';

export type SessionType = 'race' | 'sprint' | 'qualifying' | 'practice' | 'timetrial';
export interface EntryConfig { team: Team; driver: Driver; human?: boolean; setup?: Setup; upgrades?: Upgrades; compound?: Compound; assists?: Assists; }
export interface RaceConfig {
  trackId: string; session: SessionType; laps: number; seed: number; difficulty: Difficulty; weather: WeatherMode;
  damage: boolean; penalties: boolean; failures: boolean; entries: EntryConfig[];
}
export function defaultEntries(field = 22, humanDriver = 'VEN', teams?: Team[]): EntryConfig[] {
  const all = allEntrants(teams);
  const me = all.find((e) => e.driver.id === humanDriver) ?? all[0];
  const rest = all.filter((e) => e !== me).slice(0, Math.max(0, field - 1));
  return [...rest.map((e) => ({ team: e.team, driver: e.driver })), { team: me.team, driver: me.driver, human: true }];
}
export interface PitState { phase: 'in' | 'stop' | 'out'; progress: number; speed: number; timer: number; stopTime: number; notes: string[]; fromD: number; }
export interface Car {
  index: number; entry: EntryConfig; v: Vehicle; ai: AiDriver; input: DriverInput; assists: Assists;
  dist: number; lastS: number; lapsDone: number; lapStart: number; lapValid: boolean; lastLap: number; bestLap: number;
  sectors: number[]; sector: number; sectorStart: number; bestSectors: number[];
  position: number; grid: number; finished: boolean; finishTime: number; retired: string | null; active: boolean;
  penalty: number; warnings: number; offTrack: boolean; jumped: boolean; speedingFor: number;
  pitRequest: Compound | null; repairWing: boolean; pit: PitState | null; stops: number; used: Set<Compound>; plannedStop: number;
  retiredAt: number; lastStopLap: number; overtake: boolean; wake: number; slowFor: number; blue: boolean; eliminated: boolean; contactCooldown: number;
}
export interface RaceEvent { time: number; type: 'start' | 'lap' | 'flag' | 'penalty' | 'pit' | 'radio' | 'retire' | 'contact' | 'finish' | 'session'; car?: number; text: string; }
export type Control = 'green' | 'yellow' | 'vsc' | 'sc' | 'red';
const GRID_SPACING = 8;

export class Race {
  cfg: RaceConfig; track: Track; weather: Weather; rng: Rng; cars: Car[] = [];
  phase: 'lights' | 'running' | 'finished' = 'lights';
  time = 0; lights = 0; lightTimer = 0; holdTime: number; control: Control = 'green'; controlTimer = 0; yellowSector = -1; greenAt = 0;
  scDist = 0; events: RaceEvent[] = []; leaderFinished = false; ticks = 0; order: Car[] = [];
  segment = 0; segmentTime = 0; segmentLength = 0; fastest = Infinity; fastestCar = -1;
  private radioTimer = 8; private said = new Map<string, number>();

  constructor(cfg: RaceConfig) {
    this.cfg = cfg;
    this.track = getTrack(cfg.trackId);
    this.rng = new Rng(cfg.seed);
    const refLap = this.track.length / 55;
    const duration = this.isRace ? cfg.laps * refLap : refLap * 6;
    this.weather = new Weather(cfg.weather, cfg.seed, duration, this.track.def.rainChance, this.track.def.temp);
    this.holdTime = this.rng.range(0.4, 2.8);
    const startCompound = bestCompoundForWater(this.weather.water);
    this.cars = cfg.entries.map((entry, index) => {
      const v = new Vehicle(buildCar(entry.team, entry.setup ?? defaultSetup(), entry.upgrades ?? noUpgrades()));
      const dryChoice: Compound = this.isRace ? (this.rng.next() < 0.55 ? 'M' : this.rng.next() < 0.5 ? 'S' : 'H') : 'S';
      v.fitTyres(entry.compound ?? (startCompound === 'M' ? dryChoice : startCompound));
      v.fuel = this.isRace ? cfg.laps * this.track.length * 0.00032 + 3 : 18;
      const ai = new AiDriver(entry.driver, cfg.difficulty, cfg.seed + index * 977);
      const c: Car = {
        index, entry, v, ai, input: idleInput(), assists: entry.human ? entry.assists ?? allAssists() : allAssists(),
        dist: 0, lastS: 0, lapsDone: 0, lapStart: 0, lapValid: true, lastLap: 0, bestLap: Infinity,
        sectors: [0, 0, 0], sector: 0, sectorStart: 0, bestSectors: [Infinity, Infinity, Infinity],
        position: index + 1, grid: index + 1, finished: false, finishTime: 0, retired: null, active: true,
        penalty: 0, warnings: 0, offTrack: false, jumped: false, speedingFor: 0,
        pitRequest: null, repairWing: false, pit: null, stops: 0, used: new Set([v.compound]),
        plannedStop: Math.max(1, Math.round(cfg.laps * (this.rng.range(0.38, 0.58) + (entry.team.strategy === 'aggressive' ? -0.08 : entry.team.strategy === 'conservative' ? 0.08 : 0)))),
        retiredAt: -1, lastStopLap: -9, overtake: false, wake: 0, slowFor: 0, blue: false, eliminated: false, contactCooldown: 0,
      };
      return c;
    });
    this.order = [...this.cars];
    if (this.isRace) this.formGrid(this.cars);
    else {
      this.phase = 'running';
      this.startRun(this.cars);
      if (cfg.session === 'qualifying') { this.segment = 1; this.segmentLength = refLap * 3.4 + 20; }
    }
  }
  get isRace() { return this.cfg.session === 'race' || this.cfg.session === 'sprint'; }
  get humans() { return this.cars.filter((c) => c.entry.human); }
  emit(type: RaceEvent['type'], text: string, car?: number) { this.events.push({ time: this.time, type, text, car }); }
  drainEvents() { return this.events.splice(0); }

  private placeCar(c: Car, s: number, d: number, speed: number) {
    const p = this.track.point(s, d);
    c.v.place(p[0], p[2], this.track.heading(s), this.track, speed);
    c.lastS = c.v.centre.s;
  }
  /** Standing-start grid in the order given. */
  formGrid(order: Car[]) {
    order.forEach((c, i) => {
      const back = 10 + i * GRID_SPACING;
      this.placeCar(c, -back, i % 2 === 0 ? 2.8 : -2.8, 0);
      c.dist = c.lapsDone * this.track.length - back; c.grid = c.position = i + 1; c.pit = null;
    });
    this.phase = 'lights'; this.lights = 0; this.lightTimer = 0;
  }
  /** Rolling release spread around the lap, used for timed sessions. */
  private startRun(cars: Car[]) {
    const L = this.track.length;
    cars.forEach((c, i) => {
      const s = wrap(-90 - (i * (L - 150)) / Math.max(1, cars.length), L);
      this.placeCar(c, s, this.track.nodeAt(s).line, 28);
      c.dist = s - L; c.lapsDone = 0; c.lapStart = this.time; c.lapValid = false; c.sector = 0; c.pit = null; c.active = true; c.retired = null;
      c.v.damage = { frontWing: 0, rearWing: 0, floor: 0, suspension: 0, engine: 0 };
      c.v.fuel = 18; c.v.battery = 4e6; c.v.harvested = 0; c.v.fitTyres(bestCompoundForWater(this.weather.water) === 'M' ? 'S' : bestCompoundForWater(this.weather.water));
    });
  }
  submit(index: number, input: DriverInput) { const c = this.cars[index]; if (c) c.input = input; }
  requestPit(index: number, compound: Compound | null, repairWing = true) {
    const c = this.cars[index];
    if (!c) return;
    c.pitRequest = compound; c.repairWing = repairWing;
  }
  private penalise(c: Car, seconds: number, why: string) {
    if (!this.cfg.penalties || c.finished) return;
    c.penalty += seconds;
    this.emit('penalty', `${c.entry.driver.name}: ${seconds}s penalty, ${why}`, c.index);
  }
  private retire(c: Car, why: string) {
    if (c.retired) return;
    c.retired = why; c.retiredAt = this.time; c.pit = null;
    this.emit('retire', `${c.entry.driver.name} retires: ${why}`, c.index);
  }

  step() {
    this.ticks++;
    this.time += DT;
    const running = this.cars.filter((c) => c.active);
    this.weather.step(DT, running.length);
    if (this.phase === 'lights') this.stepLights();
    if (this.phase === 'finished') return;
    if (this.ticks % 2 === 0) this.think();
    if (this.ticks % 6 === 0) this.relations(running);
    for (const c of running) this.stepCar(c);
    this.collisions(running);
    if (this.phase === 'running') {
      if (this.isRace) this.raceControl(running);
      else if (this.cfg.session === 'qualifying') this.qualifyingClock();
      if (this.ticks % 12 === 0) this.updateOrder();
      this.radio();
    }
  }

  private stepLights() {
    this.lightTimer += DT;
    if (this.lights < 5 && this.lightTimer >= 1) { this.lights++; this.lightTimer = 0; }
    else if (this.lights === 5 && this.lightTimer >= this.holdTime) {
      this.lights = 0; this.phase = 'running'; this.greenAt = this.time;
      for (const c of this.cars) c.lapStart = c.sectorStart = this.time;
      this.emit('start', 'Lights out');
      return;
    }
    for (const c of this.cars) {
      const slot = c.lapsDone * this.track.length - (10 + (c.grid - 1) * GRID_SPACING);
      const moved = c.dist - slot;
      if (c.active && moved > 0.4 && !c.jumped) { c.jumped = true; this.penalise(c, 5, 'jumped the start'); }
    }
  }

  /** AI inputs at 60 Hz. */
  private think() {
    const L = this.track.length;
    for (const c of this.cars) {
      if (!c.active || c.entry.human && !c.finished) continue;
      if (this.phase === 'lights') { c.input = { ...idleInput(), brake: 1 }; continue; }
      const others: Other[] = [];
      for (const o of this.cars) {
        if (o === c || !o.active || o.pit) continue;
        const gap = loopDiff(o.v.centre.s, c.v.centre.s, L);
        if (gap > 90 || gap < -25) continue;
        const raceGap = o.dist - c.dist;
        others.push({ s: o.v.centre.s, d: o.v.centre.d, speed: o.v.speed, lapped: this.isRace && raceGap < -L * 0.6, lapping: this.isRace && raceGap > L * 0.6, stopped: o.v.speed < 4 && (!!o.retired || o.slowFor > 2) });
      }
      let limit = 200;
      if (this.control === 'red') limit = 18;
      else if (this.control === 'vsc') limit = 38;
      else if (this.control === 'sc') limit = this.safetyCarLimit(c);
      else if (this.control === 'yellow' && this.sectorOf(c.v.centre.s) === this.yellowSector) limit = 52;
      if (c.finished) limit = 35;
      if (c.retired) limit = 0;
      c.input = c.ai.drive(c.v, this.track, others, this.weather.water, !this.isRace, limit, this.control === 'sc' || this.control === 'vsc' || !!c.retired);
      if (c.retired) { c.input.throttle = 0; c.input.brake = 1; c.input.boost = false; }
      if (this.isRace) this.strategy(c);
    }
  }
  private safetyCarLimit(c: Car) {
    const ahead = this.order[c.position - 2];
    const gap = c.position === 1 || !ahead ? this.scDist - c.dist : ahead.dist - c.dist;
    return clamp(30 + (gap - 16) * 0.6, 12, 70);
  }
  private strategy(c: Car) {
    if (c.pit || c.pitRequest || c.retired || c.finished || c.lapsDone < c.lastStopLap + 2) return;
    const lap = c.lapsDone + 1, left = this.cfg.laps - c.lapsDone, v = c.v;
    const want = bestCompoundForWater(this.weather.water);
    const wetTyre = (x: Compound) => x === 'I' || x === 'W';
    if (left <= 1) return;
    if (want === 'M' ? wetTyre(v.compound) : v.compound !== want && !(v.compound === 'W' && want === 'I' && this.weather.water > 0.5)) {
      c.pitRequest = want === 'M' ? (left > 12 ? 'M' : 'S') : want;
      return;
    }
    const wear = Math.max(...v.wheels.map((w) => w.wear));
    const mandatory = this.cfg.session === 'race' && this.cfg.laps >= 5 && !wetTyre(v.compound) && c.stops === 0 && (lap >= c.plannedStop || this.control === 'sc' && lap > c.plannedStop - 3);
    if (mandatory || wear > 0.68 || v.damage.frontWing > 0.45 || v.wheels.some((w) => w.punctured)) {
      c.pitRequest = wetTyre(want) ? want : v.compound === 'H' ? 'M' : left > this.cfg.laps * 0.45 ? 'H' : 'M';
    }
  }

  private sectorOf(s: number) { return Math.min(2, Math.floor((s / this.track.length) * 3)); }

  private relations(running: Car[]) {
    const L = this.track.length;
    for (const c of running) {
      let wake = 0; c.blue = false;
      for (const o of running) {
        if (o === c || o.pit) continue;
        const gap = loopDiff(o.v.centre.s, c.v.centre.s, L), side = Math.abs(o.v.centre.d - c.v.centre.d);
        if (gap > 2 && gap < 45 && side < 2.5) wake = Math.max(wake, (1 - gap / 45) * (1 - side / 2.5));
        if (this.isRace && gap < 0 && gap > -35 && o.dist - c.dist > L * 0.6) c.blue = true;
      }
      c.wake = wake;
    }
  }

  private env(c: Car): Environment {
    return { water: this.weather.water, grip: this.weather.grip, airTemp: this.weather.airTemp, wake: c.wake, overtake: c.overtake,
      // Drivers with better tyre management wear their tyres less.
      wearScale: (this.isRace ? clamp(this.track.def.laps / Math.max(1, this.cfg.laps), 1, 2.5) : 1) * (1 + (80 - c.entry.driver.ratings.tyres) * 0.006) };
  }

  private stepCar(c: Car) {
    const L = this.track.length;
    if (c.pit) this.stepPit(c);
    else {
      let input = c.input;
      if (c.retired) input = { ...input, throttle: 0, brake: 1, boost: false };
      c.v.step(input, this.track, this.env(c), c.assists);
      if (!this.cfg.damage) c.v.damage = { frontWing: 0, rearWing: 0, floor: 0, suspension: 0, engine: 0 };
      if (c.v.impact > 7 && c.contactCooldown <= 0) { this.emit('contact', `${c.entry.driver.name} has hit the barrier`, c.index); c.contactCooldown = 2; }
    }
    c.contactCooldown -= DT;
    const s = c.v.centre.s, moved = loopDiff(s, c.lastS, L);
    c.lastS = s;
    const before = c.dist;
    c.dist += moved;
    if (this.phase !== 'running') return;
    if (c.retired) {
      c.slowFor += DT;
      if (c.slowFor > 18) c.active = false; // recovered by marshals
      return;
    }
    // Timing.
    const sector = this.sectorOf(s);
    if (sector === (c.sector + 1) % 3 && moved > 0) {
      const t = this.time - c.sectorStart;
      c.sectors[c.sector] = t;
      if (c.lapValid && c.lapsDone >= 0 && c.dist > 0) c.bestSectors[c.sector] = Math.min(c.bestSectors[c.sector], t);
      c.sector = sector; c.sectorStart = this.time;
    }
    if (c.dist >= (c.lapsDone + 1) * L && before < (c.lapsDone + 1) * L) this.completeLap(c);
    else if (c.dist >= 0 && before < 0 && !this.isRace) { c.lapStart = this.time; c.lapValid = true; c.sector = 0; c.sectorStart = this.time; }
    // Pit entry.
    if (!c.pit && c.pitRequest && !c.finished && Math.abs(loopDiff(s, this.track.pit.entry, L)) < 25 && moved > 0) {
      c.pit = { phase: 'in', progress: wrap(s - this.track.pit.entry + 25, L) - 25, speed: c.v.speed, timer: 0, stopTime: 0, notes: [], fromD: c.v.centre.d };
      this.emit('pit', `${c.entry.driver.name} enters the pit lane`, c.index);
    }
    this.limits(c);
    // Failures and punctures.
    if (this.cfg.failures && this.isRace && this.ticks % 120 === 0 && !c.finished) {
      if (this.rng.next() < (1 - c.v.p.reliability) * 0.0012) {
        if (this.rng.next() < 0.35) this.retire(c, 'power unit failure');
        else { c.v.damage.engine = Math.min(1, c.v.damage.engine + 0.3); this.emit('radio', 'Engine problem, we are losing power.', c.index); }
      }
      for (const w of c.v.wheels) if (!w.punctured && w.wear > 0.9 && this.rng.next() < 0.03) { w.punctured = true; this.emit('radio', 'Puncture! Box this lap.', c.index); }
    }
    // Stranded cars.
    if (c.v.speed < 2 && !c.pit && !c.finished && this.control !== 'red') c.slowFor += DT; else if (!c.retired) c.slowFor = 0;
    if (this.cfg.damage && c.v.damage.engine > 0.85) this.retire(c, 'accident damage');
    else if (!c.entry.human && c.slowFor > 14) this.retire(c, 'stranded');
  }

  private limits(c: Car) {
    if (c.pit || c.finished) return;
    const d = Math.abs(c.v.centre.d), onPit = c.v.centre.surface === 'pit';
    const off = d > c.v.centre.half + 1.9 && !onPit && c.v.speed > 12;
    if (off && !c.offTrack) {
      c.offTrack = true;
      if (!this.isRace) { if (c.lapValid && c.entry.human) this.emit('flag', 'Track limits: lap time deleted', c.index); c.lapValid = false; }
      else {
        c.warnings++;
        if (c.warnings % 4 === 0) this.penalise(c, 5, 'track limits');
        else if (c.entry.human) this.emit('flag', `Track limits warning ${c.warnings % 4} of 3`, c.index);
      }
    } else if (!off && d < c.v.centre.half) c.offTrack = false;
    const limit = onPit ? this.track.pit.limit : this.control === 'vsc' ? 46 : Infinity;
    if (c.v.speed > limit + 3) {
      c.speedingFor += DT;
      if (c.speedingFor > (onPit ? 0.5 : 3.5)) { this.penalise(c, 5, onPit ? 'pit lane speeding' : 'speeding under virtual safety car'); c.speedingFor = -20; }
    } else if (c.speedingFor > 0) c.speedingFor = 0;
  }

  private completeLap(c: Car) {
    const t = this.time - c.lapStart;
    c.lapsDone++; c.lapStart = this.time; c.v.harvested = 0;
    const timed = !this.isRace || c.lapsDone > 1;
    c.lastLap = t;
    if (timed && c.lapValid && !c.finished) {
      if (t < c.bestLap) c.bestLap = t;
      if (t < this.fastest) { this.fastest = t; this.fastestCar = c.index; if (c.lapsDone > 1) this.emit('lap', `Fastest lap: ${c.entry.driver.name} ${formatTime(t)}`, c.index); }
    }
    this.emit('lap', 'lap', c.index);
    c.lapValid = true;
    // Overtake Mode: within one second of the car ahead at the line.
    const ahead = this.order[c.position - 2];
    c.overtake = this.isRace && c.lapsDone >= 1 && !!ahead && (ahead.dist - c.dist) / Math.max(25, c.v.speed) < 1 && this.control === 'green' && this.weather.water < 0.3;
    if (c.overtake && c.entry.human) this.emit('radio', 'Overtake Mode available this lap.', c.index);
    if (this.isRace && (c.lapsDone >= this.cfg.laps || this.leaderFinished) && !c.finished) {
      c.finished = true; c.finishTime = this.time;
      if (!this.leaderFinished) { this.leaderFinished = true; this.emit('finish', `Chequered flag: ${c.entry.driver.name} wins`, c.index); }
      if (this.cfg.session === 'race' && this.cfg.penalties && this.cfg.laps >= 5) {
        const dry = [...c.used].filter((x) => x === 'S' || x === 'M' || x === 'H');
        if (dry.length === c.used.size && dry.length < 2) { c.penalty += 30; this.emit('penalty', `${c.entry.driver.name}: 30s penalty, one dry compound only`, c.index); }
      }
    }
  }

  /** Automated pit lane: the car follows the lane, stops at its box and rejoins. */
  private stepPit(c: Car) {
    const pit = c.pit!, track = this.track, lane = track.pit, L = track.length;
    const span = wrap(lane.exit - lane.entry, L);
    const teamIndex = [...new Set(this.cfg.entries.map((e) => e.team.id))].indexOf(c.entry.team.id);
    const box = wrap(lane.boxes[teamIndex % 11] - lane.entry, L);
    if (pit.phase === 'stop') {
      const busy = this.cars.some((o) => o !== c && o.entry.team.id === c.entry.team.id && o.pit?.phase === 'stop' && o.pit.timer > pit.timer);
      if (!busy) pit.timer += DT;
      if (pit.timer >= pit.stopTime) {
        c.v.fitTyres(c.pitRequest ?? c.v.compound); c.used.add(c.v.compound);
        if (c.repairWing) { c.v.damage.frontWing = c.v.damage.rearWing = 0; c.v.damage.floor *= 0.5; c.v.damage.suspension *= 0.5; }
        c.pitRequest = null; c.stops++; c.lastStopLap = c.lapsDone; pit.phase = 'out';
        this.emit('pit', `${c.entry.driver.name}: ${pit.stopTime.toFixed(2)}s stop${pit.notes.length ? ' (' + pit.notes.join(', ') + ')' : ''}`, c.index);
      }
      pit.speed = 0;
    } else {
      const remaining = pit.phase === 'in' ? box - pit.progress : Infinity;
      const target = Math.min(lane.limit, remaining < 30 ? Math.max(2, Math.sqrt(Math.max(0, remaining) * 12)) : lane.limit);
      pit.speed += clamp(target - pit.speed, -30 * DT, 9 * DT);
      pit.progress += pit.speed * DT;
      if (pit.phase === 'in' && pit.progress >= box) { pit.progress = box; pit.phase = 'stop'; pit.speed = 0; this.planStop(c, pit); }
    }
    const s = wrap(lane.entry + pit.progress, L);
    let d = track.pitOffset(s);
    if (pit.phase === 'in' && pit.progress < 40) d = lerp(pit.fromD, d, clamp((pit.progress + 25) / 65, 0, 1));
    const rejoin = pit.phase === 'out' && pit.progress >= span;
    const p = track.point(s, d);
    c.v.place(p[0], p[2], track.heading(s), track, rejoin ? lane.limit : pit.speed);
    if (rejoin) {
      c.pit = null;
      const q = track.point(s, lane.side * (track.def.width / 2 - 1.5));
      c.v.place(q[0], q[2], track.heading(s), track, lane.limit);
    }
  }
  private planStop(c: Car, pit: PitState) {
    const crew = c.entry.team.perf.pitCrew;
    let total = 0;
    const ops: [string, number][] = [['front jack', 0.25], ['rear jack', 0.1], ['wheel guns off', 0.4], ['old wheels off', 0.35], ['new wheels on', 0.4], ['wheel guns on', 0.45], ['jacks down', 0.25], ['release', 0.2]];
    for (const [name, base] of ops) {
      total += base * (1 + (1 - crew) * 1.6) * this.rng.range(0.92, 1.1);
      if (this.rng.next() < (1 - crew) * 0.12) { total += this.rng.range(0.7, 2.6); pit.notes.push(`slow ${name}`); }
    }
    if (c.repairWing && c.v.damage.frontWing > 0.05) { total += 6.5; pit.notes.push('new front wing'); }
    pit.stopTime = total; pit.timer = 0;
  }

  private collisions(running: Car[]) {
    const solid = running.filter((c) => !c.pit);
    for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i], b = solid[j];
      const dx = b.v.pos[0] - a.v.pos[0], dz = b.v.pos[2] - a.v.pos[2];
      if (dx * dx + dz * dz > 36 || Math.abs(b.v.pos[1] - a.v.pos[1]) > 1.5) continue;
      const fa = a.v.forward, fb = b.v.forward;
      for (const ka of [1.6, 0, -1.6]) for (const kb of [1.6, 0, -1.6]) {
        const x = dx + fb[0] * kb - fa[0] * ka, z = dz + fb[2] * kb - fa[2] * ka, dist = Math.hypot(x, z);
        if (dist >= 1.9 || dist < 1e-4) continue;
        const nx = x / dist, nz = z / dist, push = (1.9 - dist) / 2;
        a.v.pos[0] -= nx * push; a.v.pos[2] -= nz * push; b.v.pos[0] += nx * push; b.v.pos[2] += nz * push;
        const closing = (a.v.vel[0] - b.v.vel[0]) * nx + (a.v.vel[2] - b.v.vel[2]) * nz;
        if (closing <= 0) continue;
        const impulse = closing * 0.575;
        a.v.vel[0] -= nx * impulse; a.v.vel[2] -= nz * impulse; b.v.vel[0] += nx * impulse; b.v.vel[2] += nz * impulse;
        a.v.w[1] += clamp((nx * fa[2] - nz * fa[0]) * ka * closing * 0.02, -0.4, 0.4);
        b.v.w[1] -= clamp((nx * fb[2] - nz * fb[0]) * kb * closing * 0.02, -0.4, 0.4);
        if (this.cfg.damage) { a.v.hit(closing, ka > 0); b.v.hit(closing, kb > 0); }
        if (closing > 4 && a.contactCooldown <= 0 && b.contactCooldown <= 0) {
          a.contactCooldown = b.contactCooldown = 2;
          this.emit('contact', `Contact between ${a.entry.driver.name} and ${b.entry.driver.name}`, a.index);
          const attacker = ka > 0 && kb <= 0 ? a : kb > 0 && ka <= 0 ? b : null;
          if (attacker && closing > 11 && this.phase === 'running' && this.isRace) this.penalise(attacker, 5, 'causing a collision');
        }
      }
    }
  }

  private setControl(c: Control, seconds: number, text: string) {
    this.control = c; this.controlTimer = seconds; this.emit('flag', text);
  }
  private raceControl(running: Car[]) {
    this.controlTimer -= DT;
    if (this.control === 'sc') this.scDist += 30 * DT;
    if (this.ticks % 60 !== 0 || this.leaderFinished) return;
    if (this.time - this.greenAt < 15) return; // let a stalled car on the grid get going
    const stranded = running.filter((c) => !c.pit && !c.finished && (c.retired || c.slowFor > 4) && Math.abs(c.v.centre.d) < c.v.centre.half + 3);
    const wrecks = this.cars.filter((c) => c.retired && c.retiredAt >= 0 && this.time - c.retiredAt < 20);
    if (this.control === 'green' || this.control === 'yellow') {
      if (wrecks.length >= 4) {
        for (const c of wrecks) { c.retiredAt = -1; c.active = false; }
        this.setControl('red', 12, 'Red flag: session suspended');
      }
      else if (stranded.length >= 2) {
        this.setControl('sc', 55, 'Safety car deployed');
        this.updateOrder(); this.scDist = this.order[0].dist + 60;
      } else if (stranded.length === 1 && (stranded[0].retired || stranded[0].slowFor > 6)) this.setControl('vsc', 22, 'Virtual safety car');
      else if (stranded.length === 1) { this.yellowSector = this.sectorOf(stranded[0].v.centre.s); if (this.control !== 'yellow') this.setControl('yellow', 5, `Yellow flag, sector ${this.yellowSector + 1}`); }
      else if (this.control === 'yellow') this.setControl('green', 0, 'Track clear');
    } else if (this.controlTimer <= 0 && stranded.length === 0) {
      if (this.control === 'red') {
        this.setControl('green', 0, 'Standing restart');
        this.updateOrder();
        const survivors = this.order.filter((c) => c.active && !c.retired);
        for (const c of survivors) { c.v.fitTyres(c.pitRequest ?? c.v.compound); c.v.damage.frontWing = 0; c.pitRequest = null; c.used.add(c.v.compound); c.jumped = false; }
        const lead = survivors[0]?.lapsDone ?? 0;
        for (const c of survivors) c.lapsDone = Math.min(c.lapsDone, lead);
        this.formGrid(survivors);
      } else this.setControl('green', 0, this.control === 'sc' ? 'Safety car in. Green flag' : 'VSC ending. Green flag');
    }
  }

  private qualifyingClock() {
    this.segmentTime += DT;
    if (this.segmentTime < this.segmentLength) return;
    this.updateOrder();
    const live = this.order.filter((c) => !c.eliminated);
    const keep = this.segment === 1 ? Math.min(16, live.length) : this.segment === 2 ? Math.min(10, live.length) : live.length;
    for (const c of live.slice(keep)) { c.eliminated = true; c.active = false; }
    if (this.segment >= 3) { this.phase = 'finished'; this.emit('session', 'Qualifying complete'); return; }
    this.emit('session', `Q${this.segment} complete`);
    this.segment++; this.segmentTime = 0;
    const next = live.slice(0, keep);
    for (const c of next) { c.bestLap = Infinity; }
    this.startRun(next);
  }

  updateOrder() {
    if (!this.isRace) {
      const rank = (c: Car) => (c.eliminated ? 1 : 0);
      this.order = [...this.cars].sort((a, b) => rank(a) - rank(b) || (a.eliminated && b.eliminated ? a.position - b.position : a.bestLap - b.bestLap || a.index - b.index));
    } else {
      const L = this.track.length;
      this.order = [...this.cars].sort((a, b) => {
        if (!!a.retired !== !!b.retired) return a.retired ? 1 : -1;
        if (a.finished && b.finished) return b.lapsDone - a.lapsDone || a.finishTime + a.penalty - (b.finishTime + b.penalty);
        const reach = (c: Car) => (c.finished ? c.lapsDone * L + 1 : c.dist);
        return reach(b) - reach(a);
      });
    }
    this.order.forEach((c, i) => (c.position = i + 1));
    if (this.isRace && this.leaderFinished && this.cars.every((c) => c.finished || c.retired || !c.active)) this.phase = 'finished';
    if (this.isRace && this.cars.every((c) => c.retired)) this.phase = 'finished';
  }

  /** Seconds behind the car ahead, estimated from distance and speed. */
  gapAhead(c: Car): number {
    const a = this.order[c.position - 2];
    return a ? (a.dist - c.dist) / Math.max(25, c.v.speed) : 0;
  }

  private say(c: Car, key: string, text: string, every = 45) {
    const k = `${c.index}:${key}`, last = this.said.get(k);
    if (last !== undefined && this.time - last < every) return false;
    this.said.set(k, this.time);
    this.emit('radio', text, c.index);
    return true;
  }
  /** Race engineer: one useful message at a time, based on the actual car and session state. */
  private radio() {
    this.radioTimer -= DT;
    if (this.radioTimer > 0) return;
    this.radioTimer = 9;
    for (const c of this.humans) {
      if (!c.active || c.finished || c.retired) continue;
      const w = Math.max(...c.v.wheels.map((x) => x.wear)), v = c.v;
      const want = bestCompoundForWater(this.weather.water), f = this.weather.forecast();
      const wetNow = v.compound === 'I' || v.compound === 'W';
      if (v.damage.frontWing > 0.25 && this.say(c, 'wing', 'Front wing is damaged. Box and we can change it.')) continue;
      if (want !== 'M' && !wetNow && this.say(c, 'wet', `Track is wet enough for ${COMPOUNDS[want].name.toLowerCase()}s.`)) continue;
      if (want === 'M' && wetNow && this.say(c, 'dry', 'It is drying. Slicks are quicker now.')) continue;
      if (f !== 'steady' && this.say(c, 'forecast', f === 'rain coming' ? 'Radar shows rain in a few minutes.' : 'Rain should ease shortly.', 120)) continue;
      if (w > 0.6 && this.say(c, 'wear', `Tyres are ${Math.round(w * 100)} percent worn. Think about boxing.`, 60)) continue;
      if (v.wheels.some((x) => x.brakeTemp > 1000) && this.say(c, 'brakes', 'Brakes are very hot. Get some clean air.')) continue;
      if (this.isRace && v.fuel < (this.cfg.laps - c.lapsDone) * this.track.length * 0.00026 && this.say(c, 'fuel', 'Fuel is marginal. Lift before the braking zones.', 90)) continue;
      if (v.battery < 4e5 && this.say(c, 'ers', 'Battery is low. Switch to a lower deploy mode.', 60)) continue;
      if (this.isRace && c.lapsDone >= 1) {
        const behind = this.order[c.position];
        const gb = behind ? this.gapAhead(behind) : 99;
        if (gb < 0.8 && this.say(c, 'behind', `${behind.entry.driver.name} is ${gb.toFixed(1)} behind. Defend.`, 30)) continue;
        if (c.position > 1) this.say(c, 'gap', `P${c.position}. Gap ahead ${this.gapAhead(c).toFixed(1)} seconds.`, 40);
      }
    }
  }

  results() {
    this.updateOrder();
    const winner = this.order[0];
    return this.order.map((c) => ({
      position: c.position, index: c.index, driver: c.entry.driver, team: c.entry.team, human: !!c.entry.human,
      time: this.isRace ? (c.finished ? c.finishTime + c.penalty : 0) : c.bestLap,
      gap: this.isRace ? (c.finished && winner.finished ? c.finishTime + c.penalty - winner.finishTime - winner.penalty : 0) : c.bestLap - winner.bestLap,
      laps: c.lapsDone, best: c.bestLap, penalty: c.penalty, stops: c.stops, status: c.retired ? 'DNF' : c.finished || !this.isRace ? 'OK' : 'RUNNING',
    }));
  }
  /** Classifies everyone still running from current pace, for skipping to the end. */
  finishNow() {
    this.updateOrder();
    const L = this.track.length;
    for (const c of this.order) {
      if (c.finished || c.retired) continue;
      const left = Math.max(0, this.cfg.laps * L - c.dist);
      c.finishTime = this.time + left / (this.track.length / (c.bestLap < Infinity ? c.bestLap : L / 55));
      c.finished = true; c.lapsDone = this.cfg.laps;
    }
    this.leaderFinished = true; this.phase = 'finished';
  }
}
export function formatTime(t: number): string {
  if (!Number.isFinite(t) || t <= 0) return '--:--.---';
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(3).padStart(6, '0')}`;
}
