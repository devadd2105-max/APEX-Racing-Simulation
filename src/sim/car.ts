import type { Team } from './teams.ts';
import { clamp } from './math.ts';

export type Compound = 'S' | 'M' | 'H' | 'I' | 'W';
export const COMPOUNDS: Record<Compound, { name: string; colour: string; grip: number; wear: number; optimum: number }> = {
  S: { name: 'Soft', colour: '#E53935', grip: 1.0, wear: 1.0, optimum: 98 },
  M: { name: 'Medium', colour: '#F2C84B', grip: 0.983, wear: 0.64, optimum: 102 },
  H: { name: 'Hard', colour: '#F1F1EF', grip: 0.968, wear: 0.43, optimum: 108 },
  I: { name: 'Intermediate', colour: '#3DBA5B', grip: 0.9, wear: 0.8, optimum: 80 },
  W: { name: 'Wet', colour: '#2E7DD7', grip: 0.84, wear: 0.7, optimum: 65 },
};
/** Grip multiplier of a compound on a surface with water level 0..1. */
export function wetGrip(c: Compound, w: number): number {
  if (c === 'I') return 1 - Math.abs(w - 0.3) * 0.34;
  if (c === 'W') return 1 - Math.max(0, 0.75 - w) * 0.17 - w * 0.08;
  return Math.max(0.3, 1 - w * 1.15);
}
export const bestCompoundForWater = (w: number): Compound => (w > 0.62 ? 'W' : w > 0.12 ? 'I' : 'M');

export interface Setup {
  frontWing: number; rearWing: number; arbFront: number; arbRear: number; springFront: number; springRear: number;
  rideFront: number; rideRear: number; brakeBias: number; diff: number; pressure: number; camber: number; finalDrive: number;
}
export const SETUP_LIMITS: Record<keyof Setup, [number, number, number, string]> = {
  frontWing: [1, 11, 1, 'Front wing'], rearWing: [1, 11, 1, 'Rear wing'], arbFront: [1, 11, 1, 'Front anti-roll bar'], arbRear: [1, 11, 1, 'Rear anti-roll bar'],
  springFront: [1, 11, 1, 'Front spring'], springRear: [1, 11, 1, 'Rear spring'], rideFront: [20, 45, 1, 'Front ride height (mm)'], rideRear: [60, 130, 2, 'Rear ride height (mm)'],
  brakeBias: [50, 64, 0.5, 'Brake bias front (%)'], diff: [10, 90, 5, 'Differential locking (%)'], pressure: [19, 25, 0.25, 'Tyre pressure (psi)'], camber: [1, 5, 0.25, 'Negative camber (deg)'], finalDrive: [0.9, 1.1, 0.01, 'Final drive'],
};
export const defaultSetup = (): Setup => ({ frontWing: 6, rearWing: 6, arbFront: 5, arbRear: 5, springFront: 6, springRear: 6, rideFront: 30, rideRear: 90, brakeBias: 57, diff: 50, pressure: 22, camber: 3, finalDrive: 1 });
export const clampSetup = (s: Partial<Setup>): Setup => {
  const out = defaultSetup();
  for (const k of Object.keys(out) as (keyof Setup)[]) {
    const v = s[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = clamp(v, SETUP_LIMITS[k][0], SETUP_LIMITS[k][1]);
  }
  return out;
};

/** Multipliers from research and development; 1 means baseline. */
export interface Upgrades { power: number; aero: number; drag: number; mechanical: number; tyreCare: number; ers: number; cooling: number; brakes: number; weight: number; reliability: number; }
export const noUpgrades = (): Upgrades => ({ power: 1, aero: 1, drag: 1, mechanical: 1, tyreCare: 1, ers: 1, cooling: 1, brakes: 1, weight: 0, reliability: 1 });

export interface CarParams {
  mass: number; wheelbase: number; frontWeight: number; cg: number; trackWidth: number; inertia: [number, number, number];
  radius: number; wheelInertia: number; springF: number; springR: number; damper: number; arbF: number; arbR: number;
  rideF: number; rideR: number; aeroPlatform: boolean;
  cda: number; cla: number; balance: number; cdaStraight: number; claStraight: number;
  icePower: number; ersPower: number; flatPower: boolean; efficiency: number; gears: number[]; brakeTorque: number; brakeBias: number; diff: number;
  mu: number; rearGrip: number; loadSens: number; crr: number; latGrip: number; wearFactor: number; coolFactor: number; reliability: number;
}
export function referenceCar(): CarParams {
  return {
    mass: 800, wheelbase: 3.4, frontWeight: 0.46, cg: 0.3, trackWidth: 1.6, inertia: [1000, 1150, 280],
    radius: 0.36, wheelInertia: 1.2, springF: 190000, springR: 170000, damper: 9000, arbF: 90000, arbR: 60000,
    rideF: 0.03, rideR: 0.09, aeroPlatform: false,
    cda: 1.25, cla: 3.8, balance: 0.45, cdaStraight: 0.95, claStraight: 2.6,
    icePower: 380000, ersPower: 0, flatPower: true, efficiency: 1, gears: [15.2, 11.6, 9.4, 7.9, 6.7, 5.8, 5.1, 4.45], brakeTorque: 14000, brakeBias: 0.57, diff: 0.5,
    mu: 1.7, rearGrip: 1, loadSens: 0.1, crr: 0.015, latGrip: 1, wearFactor: 1, coolFactor: 1, reliability: 1,
  };
}
export function buildCar(team: Team, setup: Setup = defaultSetup(), up: Upgrades = noUpgrades()): CarParams {
  const p = referenceCar(), t = team.perf, wing = (setup.frontWing + setup.rearWing - 12) / 10;
  p.mass = 768 + up.weight;
  p.flatPower = false; p.aeroPlatform = true; p.efficiency = 0.95;
  p.icePower = 400000 * t.power * up.power;
  p.ersPower = 350000 * up.ers;
  p.cla = 3.9 * t.aero * up.aero * (1 + wing * 0.16);
  p.cda = 1.28 * t.drag * up.drag * (1 + wing * 0.13);
  p.claStraight = p.cla * 0.68; p.cdaStraight = p.cda * 0.75;
  p.balance = 0.445 + (setup.frontWing - setup.rearWing) * 0.007;
  p.springF = 190000 * (1 + (setup.springFront - 6) * 0.07);
  p.springR = 170000 * (1 + (setup.springRear - 6) * 0.07);
  p.arbF = 90000 * (0.25 + setup.arbFront * 0.15);
  p.arbR = 60000 * (0.25 + setup.arbRear * 0.15);
  p.rideF = setup.rideFront / 1000; p.rideR = setup.rideRear / 1000;
  p.brakeBias = setup.brakeBias / 100; p.diff = setup.diff / 100;
  p.brakeTorque = 14500 * up.brakes;
  p.gears = p.gears.map((g) => g * setup.finalDrive);
  const press = 1 - (setup.pressure - 22) ** 2 * 0.002;
  p.mu = 1.7 * t.mechanical * up.mechanical * press;
  p.rearGrip = 1.06;
  p.latGrip = 1 - (setup.camber - 3) ** 2 * 0.006;
  p.wearFactor = (1 / (t.tyreCare * up.tyreCare) ** 3) * (1 + Math.max(0, setup.camber - 3) * 0.08);
  p.coolFactor = up.cooling;
  p.reliability = t.reliability * up.reliability;
  return p;
}
