import { add, clamp, cross, dot, lerp, norm, qIntegrate, qInvRot, qRot, qYaw, scale, sub, type Quat, type V3 } from './math.ts';
import { COMPOUNDS, wetGrip, type CarParams, type Compound } from './car.ts';
import { newSample, type Ground, type Surface, type TrackSample } from './tracks.ts';

export const DT = 1 / 120;
const SUBSTEPS = 4, G = 9.81, RHO = 1.2, RHO_REF = 1.225;
export const ES_CAPACITY = 4e6, HARVEST_LIMIT = 8e6;
export type DeployMode = 0 | 1 | 2 | 3; // off, save, balanced, attack
export interface DriverInput { steer: number; throttle: number; brake: number; clutch: number; shift: -1 | 0 | 1; boost: boolean; straight: boolean; deploy: DeployMode; }
export const idleInput = (): DriverInput => ({ steer: 0, throttle: 0, brake: 0, clutch: 0, shift: 0, boost: false, straight: false, deploy: 2 });
export interface Assists { abs: boolean; tc: boolean; steering: boolean; autoGears: boolean; }
export const allAssists = (): Assists => ({ abs: true, tc: true, steering: true, autoGears: true });
export interface Environment { water: number; grip: number; airTemp: number; wake: number; overtake: boolean; wearScale: number; }
export const dryEnvironment = (): Environment => ({ water: 0, grip: 1, airTemp: 25, wake: 0, overtake: false, wearScale: 1 });
export interface Damage { frontWing: number; rearWing: number; floor: number; suspension: number; engine: number; }
const SURFACE: Record<Surface, { mu: number; crr: number }> = {
  asphalt: { mu: 1, crr: 0 }, pit: { mu: 1, crr: 0 }, kerb: { mu: 0.92, crr: 0.005 }, grass: { mu: 0.52, crr: 0.06 }, gravel: { mu: 0.42, crr: 0.3 },
};
export interface Wheel {
  omega: number; kappa: number; alpha: number; comp: number; load: number; surfTemp: number; coreTemp: number; wear: number;
  brakeTemp: number; punctured: boolean; surface: Surface; spinAngle: number;
}
const newWheel = (): Wheel => ({ omega: 0, kappa: 0, alpha: 0, comp: 0, load: 0, surfTemp: 80, coreTemp: 80, wear: 0, brakeTemp: 350, punctured: false, surface: 'asphalt', spinAngle: 0 });
const PEAK_SLIP = 0.11, PEAK_ANGLE = 0.105, SHAPE_C = 1.45, SHAPE_B = Math.tan(Math.PI / (2 * SHAPE_C));

/** Normalised combined-slip curve: 1 at s = 1, falling to about 0.76 when fully sliding. */
export const slipCurve = (s: number) => Math.sin(SHAPE_C * Math.atan(SHAPE_B * s));
/** 2026 electrical power limit against speed (secondary-source figures, not verified against FIA text). */
export function ersLimit(speedKmh: number, overtake: boolean): number {
  const v = speedKmh;
  const kw = overtake ? 7100 - 20 * v : v < 340 ? 1800 - 5 * v : 6900 - 20 * v;
  return clamp(kw, 0, 350) * 1000;
}

export function steerLock(p: CarParams, speed: number, assisted: boolean): number {
  const full = 0.36;
  return assisted ? Math.min(full, Math.atan((p.wheelbase * (14 + 0.0075 * speed * speed)) / Math.max(1, speed * speed)) + 0.03) : full;
}

export class Vehicle {
  p: CarParams; compound: Compound = 'M';
  pos: V3 = [0, 0.3, 0]; q: Quat = [0, 0, 0, 1]; vel: V3 = [0, 0, 0]; w: V3 = [0, 0, 0];
  wheels: Wheel[] = [newWheel(), newWheel(), newWheel(), newWheel()];
  gear = 1; rpm = 4000; shiftTimer = 0; steerAngle = 0;
  fuel = 40; battery = ES_CAPACITY; harvested = 0; ersPowerNow = 0;
  damage: Damage = { frontWing: 0, rearWing: 0, floor: 0, suspension: 0, engine: 0 };
  straightOpen = false; impact = 0; slipping = 0; throttleOut = 0; brakeOut = 0; gLat = 0; gLong = 0; downforce = 0;
  sample: TrackSample[] = [newSample(), newSample(), newSample(), newSample()];
  centre: TrackSample = newSample();

  constructor(p: CarParams) { this.p = p; }
  get mass() { return this.p.mass + this.fuel * (this.p.aeroPlatform ? 1 : 0); }
  get forward(): V3 { return qRot(this.q, [0, 0, 1]); }
  get speed() { return Math.hypot(this.vel[0], this.vel[1], this.vel[2]); }
  get heading() { const f = this.forward; return Math.atan2(f[0], f[2]); }
  private hardpoint(i: number): V3 {
    const p = this.p, front = i < 2;
    return [(i % 2 === 0 ? 1 : -1) * p.trackWidth / 2, 0, front ? p.wheelbase * (1 - p.frontWeight) : -p.wheelbase * p.frontWeight];
  }
  private staticLoad(i: number) { return (this.p.mass * G * (i < 2 ? this.p.frontWeight : 1 - this.p.frontWeight)) / 2; }
  private spring(i: number) { return i < 2 ? this.p.springF : this.p.springR; }

  /** Puts the car at rest on the ground at (x,z) facing the heading. */
  place(x: number, z: number, heading: number, ground: Ground, speed = 0) {
    const s = ground.sample(x, z, -1, this.centre);
    this.pos = [x, s.height + this.p.cg, z];
    const flat = qYaw(heading), up: V3 = [s.normal[0], s.normal[1], s.normal[2]], axis = cross([0, 1, 0], up);
    this.q = qIntegrate(flat, axis, 1);
    this.vel = scale(this.forward, speed); this.w = [0, 0, 0];
    this.gear = speed > 1 ? this.bestGear(speed) : 1;
    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i];
      wh.omega = speed / this.p.radius; wh.kappa = 0; wh.alpha = 0; wh.comp = this.staticLoad(i) / this.spring(i); wh.load = this.staticLoad(i);
      this.sample[i].index = s.index;
    }
  }
  private bestGear(speed: number) {
    for (let g = 0; g < this.p.gears.length; g++) if (this.rpmFor(speed, g + 1) < 11300) return g + 1;
    return this.p.gears.length;
  }
  private rpmFor(speed: number, gear: number) { return ((speed / this.p.radius) * this.p.gears[gear - 1] * 60) / (2 * Math.PI); }
  fitTyres(c: Compound) {
    this.compound = c;
    for (const w of this.wheels) { w.wear = 0; w.punctured = false; w.surfTemp = w.coreTemp = c === 'I' || c === 'W' ? 55 : 80; }
  }

  step(input: DriverInput, ground: Ground, env: Environment, assist: Assists) {
    this.impact = 0;
    this.shiftTimer = Math.max(0, this.shiftTimer - DT);
    this.gearbox(input, assist);
    for (let i = 0; i < SUBSTEPS; i++) this.substep(DT / SUBSTEPS, input, ground, env, assist);
    this.walls(ground);
  }
  private gearbox(input: DriverInput, a: Assists) {
    const v = dot(this.vel, this.forward), n = this.p.gears.length;
    if (this.shiftTimer > 0) return;
    if (a.autoGears) {
      // Reverse stays selected until the driver asks for a forward gear.
      if (this.gear === -1) { if (input.shift === 1 && Math.abs(v) < 1) this.gear = 1; return; }
      if (this.gear < n && this.rpm > 11500 && this.wheels[2].kappa < 0.1) { this.gear++; this.shiftTimer = 0.06; }
      else if (this.gear > 1 && this.rpmFor(Math.abs(v), this.gear - 1) < 10600) { this.gear--; this.shiftTimer = 0.06; }
      // Holding the brake at a standstill with a downshift request selects reverse.
      else if (this.gear === 1 && Math.abs(v) < 0.5 && input.shift === -1) this.gear = -1;
    } else if (input.shift === 1 && this.gear < n) { this.gear += this.gear === -1 ? 2 : 1; this.shiftTimer = 0.06; }
    else if (input.shift === -1) {
      if (this.gear > 1 && this.rpmFor(Math.abs(v), this.gear - 1) < 12800) { this.gear--; this.shiftTimer = 0.06; }
      else if (this.gear === 1 && Math.abs(v) < 0.5) this.gear = -1;
    }
  }

  private substep(h: number, input: DriverInput, ground: Ground, env: Environment, assist: Assists) {
    const p = this.p, mass = this.mass, q = this.q;
    const fwd = qRot(q, [0, 0, 1]), left = qRot(q, [1, 0, 0]), up = qRot(q, [0, 1, 0]);
    const vFwd = dot(this.vel, fwd), speed = this.speed;
    ground.sample(this.pos[0], this.pos[2], this.centre.index, this.centre);

    // Steering: lock narrows with speed when assisted so digital input stays controllable.
    const lock = steerLock(p, speed, assist.steering);
    const target = -clamp(input.steer, -1, 1) * lock;
    this.steerAngle += clamp(target - this.steerAngle, -2.4 * h, 2.4 * h);

    let force: V3 = [0, -mass * G, 0];
    let torque: V3 = [0, 0, 0];
    const apply = (f: V3, at: V3) => { force = add(force, f); torque = add(torque, cross(sub(at, this.pos), f)); };

    // Suspension.
    const comps = [0, 0, 0, 0], contacts: V3[] = [], normals: V3[] = [];
    for (let i = 0; i < 4; i++) {
      const hp = add(this.pos, qRot(q, this.hardpoint(i)));
      const s = ground.sample(hp[0], hp[2], this.sample[i].index, this.sample[i]);
      const n: V3 = [s.normal[0], s.normal[1], s.normal[2]];
      const dist = ((hp[1] - s.height) * n[1]) / Math.max(0.5, dot(up, n));
      comps[i] = p.cg + this.staticLoad(i) / this.spring(i) - dist;
      contacts.push(sub(hp, scale(up, dist)));
      normals.push(n);
      this.wheels[i].surface = s.surface;
    }
    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i], c = comps[i], other = comps[i ^ 1], k = this.spring(i);
      const rate = clamp((c - wh.comp) / h, -2, 2);
      wh.comp = c;
      let fz = 0;
      if (c > 0) {
        fz = k * c + rate * p.damper * (rate > 0 ? 1 : 1.5) + (i < 2 ? p.arbF : p.arbR) * (c - Math.max(0, other)) * 0.5;
        const over = c - (this.staticLoad(i) / k + 0.045);
        if (over > 0) fz += over * 900000;
      }
      wh.load = clamp(fz, 0, 60000);
      if (wh.load > 0) apply(scale(normals[i], wh.load), contacts[i]);
    }

    // Aerodynamics, dependent on ride height, mode, damage and wake.
    this.straightOpen = input.straight && input.brake < 0.05 && speed > 20;
    let cla = this.straightOpen ? p.claStraight : p.cla, cda = this.straightOpen ? p.cdaStraight : p.cda, balance = p.balance;
    if (p.aeroPlatform) {
      const rideF = p.rideF - ((comps[0] + comps[1]) / 2 - this.staticLoad(0) / p.springF);
      const rideR = p.rideR - ((comps[2] + comps[3]) / 2 - this.staticLoad(2) / p.springR);
      const mean = (rideF + rideR) / 2;
      let floor = 1 + clamp((0.06 - mean) * 2.2, -0.08, 0.07);
      if (rideF < 0.006) floor *= 0.86; // floor stall
      floor *= 1 - this.damage.floor * 0.18;
      const yaw = Math.abs(dot(this.vel, left)) / Math.max(10, speed);
      cla *= floor * (1 - Math.min(0.25, yaw * 0.8)) * (1 - this.damage.frontWing * 0.14 - this.damage.rearWing * 0.2);
      cda *= 1 + this.damage.frontWing * 0.05 + this.damage.floor * 0.03 - this.damage.rearWing * 0.08;
      balance = clamp(balance + (rideR - rideF - 0.06) * 0.35 - this.damage.frontWing * 0.1 + this.damage.rearWing * 0.07, 0.3, 0.55);
    }
    cla *= 1 - env.wake * 0.2; cda *= 1 - env.wake * 0.28;
    const rho = p.aeroPlatform ? RHO : RHO_REF, dyn = 0.5 * rho * vFwd * vFwd;
    this.downforce = dyn * cla;
    apply(scale(up, -this.downforce * balance), add(this.pos, scale(fwd, p.wheelbase * (1 - p.frontWeight))));
    apply(scale(up, -this.downforce * (1 - balance)), add(this.pos, scale(fwd, -p.wheelbase * p.frontWeight)));
    if (speed > 0.01) force = add(force, scale(this.vel, -0.5 * rho * cda * speed));

    // Powertrain.
    let throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    if (assist.tc && this.gear > 0) {
      // Traction control watches both wheelspin and the combined slip of the rear tyres.
      let excess = 0;
      for (const w of [this.wheels[2], this.wheels[3]]) {
        excess = Math.max(excess, (w.kappa - 0.09) * 9, w.kappa > 0.015 ? (Math.hypot(w.kappa / PEAK_SLIP, w.alpha / PEAK_ANGLE) - 0.9) * 1.6 : 0);
      }
      throttle *= clamp(1 - excess, 0.08, 1);
    } else if (assist.tc && this.gear === -1) {
      const spin = Math.max(Math.abs(this.wheels[2].kappa), Math.abs(this.wheels[3].kappa));
      throttle *= clamp(1 - (spin - 0.12) * 6, 0.05, 1);
    }
    this.throttleOut = throttle;
    const omegaDrive = (this.wheels[2].omega + this.wheels[3].omega) / 2;
    const ratio = this.gear === -1 ? -14 : p.gears[this.gear - 1];
    const wheelRpm = Math.abs((omegaDrive * ratio * 60) / (2 * Math.PI));
    this.rpm = Math.max(wheelRpm, 4000 + throttle * (wheelRpm < 7000 ? 4500 : 0));
    let power = p.icePower;
    if (!p.flatPower) {
      const r = this.rpm;
      power *= r < 7000 ? lerp(0.35, 0.72, (r - 4000) / 3000) : r < 10500 ? lerp(0.72, 1, (r - 7000) / 3500) : r < 12600 ? 1 - (r - 10500) * 0.00002 : 0;
    }
    if (this.fuel <= 0) power = 0;
    power *= 1 - this.damage.engine * 0.35;
    // Energy store: deploy under full throttle, harvest under braking and lift.
    let electric = 0;
    if (p.ersPower > 0) {
      const share = input.boost ? 1 : [0, 0.4, 0.65, 0.9][input.deploy];
      if (throttle > 0.92 && vFwd > 22 && this.battery > 0 && this.gear > 0) {
        electric = Math.min(p.ersPower, ersLimit(speed * 3.6, env.overtake)) * share;
        this.battery = Math.max(0, this.battery - electric * h);
      }
      let regen = 0;
      if (vFwd > 15 && brake > 0.05) regen = Math.min(350000, brake * p.brakeTorque * (1 - p.brakeBias) * omegaDrive);
      else if (vFwd > 30 && throttle < 0.1) regen = 90000;
      if (regen > 0 && this.battery < ES_CAPACITY && this.harvested < HARVEST_LIMIT) {
        const e = Math.min(regen * h * 0.9, ES_CAPACITY - this.battery);
        this.battery += e; this.harvested += e;
      }
    }
    this.ersPowerNow = electric;
    let drive = 0;
    if (this.shiftTimer <= 0 && input.clutch < 0.5) {
      const engineOmega = (this.rpm * 2 * Math.PI) / 60;
      const avail = this.gear === -1 ? Math.min(power, 80000) : power + electric;
      // Torque is capped so power cannot blow up at very low road speed.
      drive = Math.min((avail * throttle) / engineOmega, 900) * ratio * p.efficiency;
      if (wheelRpm > 12500) drive = 0;
      if (throttle < 0.05 && wheelRpm > 4500) drive = -60 * ratio * Math.sign(omegaDrive);
    }
    this.fuel = Math.max(0, this.fuel - (p.aeroPlatform ? (power * throttle * h) / (43e6 * 0.46) : 0));
    const lockTorque = clamp((this.wheels[2].omega - this.wheels[3].omega) * 600 * p.diff, -2500 * p.diff, 2500 * p.diff);

    // Tyres.
    let slipPowerMax = 0;
    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i], front = i < 2, n = normals[i], surf = SURFACE[wh.surface];
      let steer = front ? this.steerAngle : 0;
      steer += (i % 2 === 0 ? 1 : -1) * this.damage.suspension * (front ? 0.025 : -0.012) + this.damage.suspension * 0.012;
      let wf = add(scale(fwd, Math.cos(steer)), scale(left, Math.sin(steer)));
      wf = norm(sub(wf, scale(n, dot(wf, n))));
      const wl = cross(n, wf);
      const rel = sub(contacts[i], this.pos), worldW = qRot(q, this.w);
      const vc = add(this.vel, cross(worldW, rel));
      const vx = dot(vc, wf), vy = dot(vc, wl), ref = Math.max(Math.abs(vx), 4);
      const kappa = clamp((wh.omega * p.radius - vx) / ref, -2, 2);
      const alphaTarget = Math.atan2(vy, ref);
      wh.alpha += (alphaTarget - wh.alpha) * Math.min(1, ((Math.abs(vx) + 4) / 0.35) * h);
      wh.kappa = kappa;

      const c = COMPOUNDS[this.compound];
      const temp = wh.surfTemp * 0.6 + wh.coreTemp * 0.4;
      const tempGrip = p.aeroPlatform ? 1 - Math.min(0.14, ((temp - c.optimum) / 70) ** 2 * 0.13) : 1;
      const wearGrip = 1 - wh.wear * 0.1 - Math.max(0, wh.wear - 0.7) * 0.7;
      const sens = clamp(1 - (p.loadSens * (wh.load - 2000)) / 2000, 0.55, 1.1);
      let mu = p.mu * (front ? 1 : p.rearGrip) * sens * surf.mu * tempGrip * wearGrip * env.grip;
      if (p.aeroPlatform) mu *= c.grip * wetGrip(this.compound, env.water);
      if (wh.punctured) mu *= 0.35;

      const sx = kappa / PEAK_SLIP, sy = wh.alpha / PEAK_ANGLE, s = Math.hypot(sx, sy);
      const total = mu * wh.load * slipCurve(s);
      let fx = s > 1e-6 ? (total * sx) / s : 0;
      const fy = s > 1e-6 ? (-total * sy * p.latGrip) / s : 0;

      // Implicit wheel-speed update keeps the stiff slip loop stable at any road speed.
      const driveHere = front ? 0 : drive / 2 + (i === 2 ? -lockTorque : lockTorque);
      const stiff = mu * wh.load * SHAPE_C * SHAPE_B / PEAK_SLIP;
      const inertia = p.wheelInertia + (front ? 0 : 0.5);
      const gain = s < 1 ? (stiff * p.radius) / ref : 0;
      const dOmega = (h * (driveHere - fx * p.radius)) / (inertia + h * gain * p.radius);
      wh.omega += dOmega;
      fx += (gain * dOmega) * (s < 1 ? 1 : 0);

      const fade = wh.brakeTemp > 1000 ? Math.max(0.65, 1 - (wh.brakeTemp - 1000) / 900) : wh.brakeTemp < 250 ? 0.88 + wh.brakeTemp / 2100 : 1;
      let brakeT = brake * p.brakeTorque * (front ? p.brakeBias : 1 - p.brakeBias) * 0.5 * (p.aeroPlatform ? fade : 1);
      if (assist.abs && kappa < -0.09 && Math.abs(vx) > 3) brakeT *= clamp(1 + (kappa + 0.09) * 14, 0.15, 1);
      if (brakeT > 0) {
        const cut = (brakeT * h) / inertia;
        wh.omega = Math.abs(wh.omega) <= cut ? 0 : wh.omega - Math.sign(wh.omega) * cut;
        if (assist.abs && wh.omega * vx < 0) wh.omega = 0;
      }
      wh.spinAngle = (wh.spinAngle + wh.omega * h) % (Math.PI * 2);

      // Gravel drags hardest on a moving car; from rest it can still be crawled out of.
      const drag = wh.surface === 'gravel' ? surf.crr * (0.35 + 0.65 * Math.min(1, speed / 15)) : surf.crr;
      const roll = -(p.crr + drag) * wh.load * clamp(vx / 0.5, -1, 1);
      if (wh.load > 0) apply(add(scale(wf, fx + roll), scale(wl, fy)), contacts[i]);

      // Heat and wear from sliding energy.
      const slipPower = Math.abs(fx * (wh.omega * p.radius - vx)) + Math.abs(fy * vy);
      slipPowerMax = Math.max(slipPower, slipPowerMax);
      if (p.aeroPlatform) {
        const heat = Math.min(slipPower, 120000) * 0.55 + 0.015 * wh.load * Math.abs(vx);
        const cooling = (22 + 1.4 * speed) * (1 + env.water * 1.8) * (wh.surfTemp - env.airTemp);
        const core = 160 * (wh.surfTemp - wh.coreTemp);
        wh.surfTemp += ((heat - cooling - core) * h) / 7000;
        wh.coreTemp += (core * h) / 18000;
        const hot = 1 + Math.max(0, wh.surfTemp - c.optimum - 20) * 0.025;
        wh.wear = Math.min(1, wh.wear + slipPower * 6.5e-8 * c.wear * p.wearFactor * env.wearScale * hot * h * (this.compound === 'I' || this.compound === 'W' ? 1 + (1 - env.water) * 2 : 1));
        const bp = brakeT * Math.abs(wh.omega);
        wh.brakeTemp += ((bp - (14 + 2.2 * speed) * p.coolFactor * (wh.brakeTemp - env.airTemp)) * h) / 3200;
      }
    }
    this.slipping = clamp(slipPowerMax / 60000, 0, 1);
    this.brakeOut = brake;

    // Integrate the rigid body.
    const accel = scale(force, 1 / mass);
    this.gLat = dot(add(accel, [0, G, 0]), left) / G; this.gLong = dot(add(accel, [0, G, 0]), fwd) / G;
    this.vel = add(this.vel, scale(accel, h));
    const I = p.inertia, tb = qInvRot(q, torque), wb = this.w;
    const gyro = cross(wb, [I[0] * wb[0], I[1] * wb[1], I[2] * wb[2]]);
    this.w = [wb[0] + (h * (tb[0] - gyro[0])) / I[0], wb[1] + (h * (tb[1] - gyro[1])) / I[1], wb[2] + (h * (tb[2] - gyro[2])) / I[2]];
    this.w[1] *= 1 - 0.15 * h;

    // Static friction: a braked, stationary car must not creep.
    if (brake > 0.5 && input.throttle < 0.05 && Math.hypot(this.vel[0], this.vel[2]) < 0.25) {
      this.vel = [0, this.vel[1], 0]; this.w[1] = 0;
      for (const wh of this.wheels) { wh.omega = 0; wh.alpha = 0; wh.kappa = 0; }
    }
    this.pos = add(this.pos, scale(this.vel, h));
    this.q = qIntegrate(this.q, qRot(this.q, this.w), h);

    // Recovery guard: never let the model run away.
    const upNow = qRot(this.q, [0, 1, 0]);
    if (upNow[1] < 0.5 || !Number.isFinite(this.pos[0] + this.pos[1] + this.pos[2])) {
      if (!Number.isFinite(this.pos[0] + this.pos[2])) this.pos = [0, p.cg, 0];
      const hd = this.heading;
      this.q = qYaw(Number.isFinite(hd) ? hd : 0); this.w = [0, 0, 0]; this.vel = [0, 0, 0];
      this.pos[1] = this.centre.height + p.cg;
    }
  }

  private walls(ground: Ground) {
    const s = ground.sample(this.pos[0], this.pos[2], this.centre.index, this.centre);
    const over = Math.abs(s.d) - (s.wall - 1);
    if (over <= 0) return;
    const side = Math.sign(s.d), nx = s.tz * side, nz = -s.tx * side;
    this.pos[0] -= nx * over; this.pos[2] -= nz * over;
    const vn = this.vel[0] * nx + this.vel[2] * nz;
    if (vn <= 0) return;
    this.vel[0] -= nx * vn * 1.2; this.vel[2] -= nz * vn * 1.2;
    this.vel[0] *= 0.97; this.vel[2] *= 0.97; this.w[1] *= 0.6;
    this.hit(vn);
  }
  /** Applies damage from an impact with the given closing speed (m/s). */
  hit(closing: number, front = true) {
    this.impact = Math.max(this.impact, closing);
    if (closing < 4) return;
    const sev = (closing - 4) / 22, d = this.damage;
    if (front) d.frontWing = Math.min(1, d.frontWing + sev * 1.2); else d.rearWing = Math.min(1, d.rearWing + sev);
    d.floor = Math.min(1, d.floor + sev * 0.5);
    d.suspension = Math.min(1, d.suspension + Math.max(0, sev - 0.25));
    if (sev > 0.8) d.engine = Math.min(1, d.engine + sev - 0.6);
  }

  static readonly STATE_SIZE = 13 + 4 * 10 + 13;
  save(out: Float64Array = new Float64Array(Vehicle.STATE_SIZE)): Float64Array {
    let i = 0;
    for (const v of [...this.pos, ...this.q, ...this.vel, ...this.w]) out[i++] = v;
    for (const w of this.wheels) for (const v of [w.omega, w.kappa, w.alpha, w.comp, w.load, w.surfTemp, w.coreTemp, w.wear, w.brakeTemp, w.punctured ? 1 : 0]) out[i++] = v;
    const d = this.damage;
    for (const v of [this.gear, this.rpm, this.shiftTimer, this.steerAngle, this.fuel, this.battery, this.harvested, d.frontWing, d.rearWing, d.floor, d.suspension, d.engine, 'SMHIW'.indexOf(this.compound)]) out[i++] = v;
    return out;
  }
  load(a: ArrayLike<number>) {
    let i = 0;
    const take = (n: number) => Array.from({ length: n }, () => a[i++]);
    this.pos = take(3) as V3; this.q = take(4) as Quat; this.vel = take(3) as V3; this.w = take(3) as V3;
    for (const w of this.wheels) {
      const [omega, kappa, alpha, comp, load, surfTemp, coreTemp, wear, brakeTemp, punct] = take(10);
      Object.assign(w, { omega, kappa, alpha, comp, load, surfTemp, coreTemp, wear, brakeTemp, punctured: punct > 0.5 });
    }
    const [gear, rpm, shiftTimer, steerAngle, fuel, battery, harvested, frontWing, rearWing, floor, suspension, engine, c] = take(13);
    Object.assign(this, { gear, rpm, shiftTimer, steerAngle, fuel, battery, harvested, compound: 'SMHIW'[c] as Compound });
    this.damage = { frontWing, rearWing, floor, suspension, engine };
    this.centre.index = -1;
    for (const s of this.sample) s.index = -1;
  }
}
