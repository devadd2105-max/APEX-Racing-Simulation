import test from 'node:test';
import assert from 'node:assert/strict';
import { Race, defaultEntries } from '../src/sim/race.ts';
import { Vehicle, allAssists, dryEnvironment, idleInput } from '../src/sim/vehicle.ts';
import { buildCar } from '../src/sim/car.ts';
import { TEAMS } from '../src/sim/teams.ts';
import { flatGround } from '../src/sim/tracks.ts';

test('a car stopped in gravel can drive out, forwards and backwards', () => {
  for (const reverse of [false, true]) {
    const ground = flatGround(), base = ground.sample.bind(ground);
    ground.sample = (...a: Parameters<typeof base>) => { const s = base(...a); s.surface = 'gravel'; return s; };
    const v = new Vehicle(buildCar(TEAMS[0]));
    v.place(0, 0, 0, ground);
    const input = idleInput();
    if (reverse) { input.shift = -1; v.step(input, ground, dryEnvironment(), allAssists()); input.shift = 0;
      // One tap must leave reverse engaged before any pedal is pressed.
      for (let i = 0; i < 60; i++) v.step(input, ground, dryEnvironment(), allAssists());
      assert.equal(v.gear, -1);
    }
    input.throttle = 0.5;
    for (let i = 0; i < 120 * 6; i++) v.step(input, ground, dryEnvironment(), allAssists());
    assert.ok(Math.hypot(v.pos[0], v.pos[2]) > 5, `moved ${Math.hypot(v.pos[0], v.pos[2]).toFixed(1)} m`);
  }
});

test('computer cars drive round a stationary car instead of queueing', () => {
  const race = new Race({ trackId: 'velocita', session: 'race', laps: 3, seed: 5, difficulty: 'pro', weather: 'dry', damage: false, penalties: false, failures: false,
    entries: defaultEntries(2).map((e) => ({ ...e, human: false })) });
  while (race.phase === 'lights') race.step();
  const [blocker, chaser] = race.cars;
  blocker.retired = 'test'; blocker.retiredAt = -100;
  const start = chaser.dist;
  const ahead = race.track.point(blocker.v.centre.s + 60, race.track.nodeAt(blocker.v.centre.s + 60).line);
  blocker.v.place(ahead[0], ahead[2], race.track.heading(blocker.v.centre.s + 60), race.track);
  for (let i = 0; i < 120 * 15; i++) race.step();
  assert.ok(chaser.dist - start > 200, `advanced ${(chaser.dist - start).toFixed(0)} m`);
});

test('computer cars get back on track from any heading beside the barrier', () => {
  let failed = 0;
  for (const side of [-1, 1]) for (let h = 0; h < 8; h++) {
    const r = new Race({ trackId: 'velocita', session: 'race', laps: 3, seed: 3, difficulty: 'pro', weather: 'dry', damage: false, penalties: false, failures: false,
      entries: defaultEntries(1).map((e) => ({ ...e, human: false })) });
    while (r.phase === 'lights') r.step();
    const c = r.cars[0], p = r.track.point(700, side * (r.track.nodeAt(700).half + 4));
    c.v.place(p[0], p[2], r.track.heading(700) + (h * Math.PI) / 4, r.track);
    c.lastS = c.v.centre.s;
    let t = 0;
    while (t < 14 * 120 && !(Math.abs(c.v.centre.d) < c.v.centre.half && c.v.speed > 10)) { r.step(); t++; }
    if (t >= 14 * 120) failed++;
  }
  assert.equal(failed, 0);
});
