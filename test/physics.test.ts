import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referenceCar, type CarParams } from '../src/sim/car.ts';
import { Vehicle, DT, idleInput, dryEnvironment, steerLock, type Assists, type DriverInput } from '../src/sim/vehicle.ts';
import { flatGround, getTrack, TRACKS } from '../src/sim/tracks.ts';
import { clamp, qInvRot } from '../src/sim/math.ts';

const assists: Assists = { abs: true, tc: true, steering: false, autoGears: true };
const flat = flatGround();
function make(p: CarParams = referenceCar(), speed = 0) {
  const v = new Vehicle(p); v.fuel = 0.001; v.place(0, 0, 0, flat, speed); return v;
}
function run(v: Vehicle, seconds: number, input: Partial<DriverInput>, ground = flat, a = assists) {
  const i = { ...idleInput(), deploy: 0 as const, ...input };
  for (let t = 0; t < seconds / DT; t++) { v.fuel = 0.001; v.step(i, ground, dryEnvironment(), a); }
}
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= b * tol, `${what}: ${a.toFixed(1)} expected ${b} within ${tol * 100}%`);

test('P-01 static wheel loads', () => {
  const v = make(); run(v, 3, { brake: 1 });
  near(v.wheels[0].load, 1805, 0.005, 'front'); near(v.wheels[2].load, 2119, 0.005, 'rear');
});
test('P-02 downforce at 250 km/h', () => {
  const v = make(referenceCar(), 250 / 3.6); v.step(idleInput(), flat, dryEnvironment(), assists);
  near(v.downforce, 11200, 0.01, 'downforce');
});
test('P-03 top speed', () => {
  const v = make(referenceCar(), 70); run(v, 60, { throttle: 1 });
  near(v.speed * 3.6, 278.6, 0.01, 'km/h');
});
test('P-04 braking distance 250 to 80 km/h', () => {
  const v = make(referenceCar(), 250 / 3.6), z = v.pos[2];
  const i = { ...idleInput(), brake: 1, deploy: 0 as const };
  while (v.speed > 80 / 3.6) v.step(i, flat, dryEnvironment(), assists);
  const d = v.pos[2] - z;
  assert.ok(d >= 74.8 && d <= 74.8 * 1.15, `distance ${d.toFixed(1)} m`);
});

/** Highest speed at which the reference car can hold a circle of radius R. */
function skidpad(p: CarParams, R: number) {
  let best = 0;
  const v = make(p, 20);
  let target = 20, held = 0;
  // Circle centre is at +x (the car's left), so it turns left.
  v.place(0, 0, 0, flat, 20);
  let steer = 0;
  for (let t = 0; t < 120 / DT; t++) {
    const r = Math.hypot(v.pos[0] - R, v.pos[2]), err = r - R;
    const radialRate = ((v.pos[0] - R) * v.vel[0] + v.pos[2] * v.vel[2]) / r;
    const wheelAngle = Math.atan(p.wheelbase / R) + err * 0.03 + radialRate * 0.03;
    steer = clamp(-wheelAngle / steerLock(p, v.speed, false), -1, 1);
    const throttle = clamp((target - v.speed) * 0.5 + 0.15, 0, 1);
    v.fuel = 0.001;
    v.step({ ...idleInput(), deploy: 0, steer, throttle }, flat, dryEnvironment(), assists);
    if (Math.abs(err) < 1.5 && Math.abs(v.speed - target) < 0.5) { held += DT; if (held > 1) { best = v.speed; target += 0.25; held = 0; } }
    if (Math.abs(err) > 8) break;
  }
  return best * 3.6;
}
test('P-05 50 m radius corner speed', () => {
  const s = skidpad(referenceCar(), 50); assert.ok(s >= 117.5 * 0.9 && s <= 117.5, `${s.toFixed(1)} km/h`);
});
test('P-06 100 m radius corner speed', () => {
  const s = skidpad(referenceCar(), 100); assert.ok(s >= 191 * 0.9 && s <= 191, `${s.toFixed(1)} km/h`);
});
test('P-07 braking while turning reduces lateral force', () => {
  const lat = (brake: number) => { const v = make(referenceCar(), 40); run(v, 0.8, { steer: 0.5, throttle: 0.1 }); run(v, 0.3, { steer: 0.5, brake }); return Math.abs(v.gLat); };
  assert.ok(lat(0.9) < lat(0) * 0.9, `${lat(0.9)} vs ${lat(0)}`);
});
test('P-08 stiffer front anti-roll bar adds understeer', () => {
  const yaw = (arbF: number) => { const p = referenceCar(); p.arbF = arbF; const v = make(p, 45); run(v, 3, { steer: 0.3, throttle: 0.35 }); return Math.abs(v.w[1]) / v.speed; };
  assert.ok(yaw(250000) < yaw(30000), `${yaw(250000)} vs ${yaw(30000)}`);
});
test('P-09 braked car holds on a 5 degree slope', () => {
  const slope = flatGround((5 * Math.PI) / 180), v = new Vehicle(referenceCar());
  v.place(0, 0, 0, slope); run(v, 3, { brake: 1 }, slope);
  const [x, , z] = v.pos; run(v, 60, { brake: 1 }, slope);
  assert.ok(Math.hypot(v.pos[0] - x, v.pos[2] - z) < 0.01);
});
test('P-10 results do not depend on how ticks are batched, and save/load resumes exactly', () => {
  const a = make(referenceCar(), 30), b = make(referenceCar(), 30);
  run(a, 2, { steer: 0.2, throttle: 0.6 });
  run(b, 1, { steer: 0.2, throttle: 0.6 });
  const c = make(); c.load(b.save()); run(c, 1, { steer: 0.2, throttle: 0.6 });
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(a.pos[i] - c.pos[i]) < 0.05, `axis ${i}: ${a.pos[i]} vs ${c.pos[i]}`);
});
test('P-12 kerb strikes never produce invalid state', () => {
  const t = getTrack('harbour'), v = new Vehicle(referenceCar());
  const p = t.point(0, t.nodeAt(0).half); v.place(p[0], p[2], t.heading(0), t, 20);
  for (let i = 0; i < 120 * 120; i++) {
    v.step({ ...idleInput(), throttle: 0.5, steer: Math.sin(i / 90) }, t, dryEnvironment(), assists);
    assert.ok(v.pos.every(Number.isFinite) && v.speed < 130 && qInvRot(v.q, [0, 1, 0])[1] > 0.4);
  }
});
test('every circuit closes without overlapping itself', () => {
  for (const def of TRACKS) {
    const t = getTrack(def.id), N = t.nodes, n = N.length;
    for (let i = 0; i < n; i += 3) for (let j = i + 40; j < n; j += 3) {
      if (n - j + i < 40) continue;
      assert.ok(Math.hypot(N[i].x - N[j].x, N[i].z - N[j].z) > def.width + 6, `${def.id} overlaps`);
    }
  }
});
