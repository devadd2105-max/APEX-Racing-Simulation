import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Race, defaultEntries, type RaceConfig } from '../src/sim/race.ts';
import { idleInput } from '../src/sim/vehicle.ts';
import { TRACKS, getTrack } from '../src/sim/tracks.ts';

function config(over: Partial<RaceConfig> = {}, field = 22): RaceConfig {
  const entries = defaultEntries(field);
  entries.forEach((e) => delete e.human);
  return { trackId: 'velocita', session: 'race', laps: 3, seed: 11, difficulty: 'pro', weather: 'dry', damage: true, penalties: true, failures: false, entries, ...over };
}
function run(r: Race, limit = 900) {
  const events = [];
  while (r.phase !== 'finished' && r.time < limit) { r.step(); events.push(...r.drainEvents()); }
  return events;
}

test('a full 22 car race runs to the flag with a classified order', () => {
  const r = new Race(config()), events = run(r);
  assert.equal(r.phase, 'finished');
  const res = r.results();
  assert.equal(res.length, 22);
  assert.deepEqual(res.map((x) => x.position), res.map((_, i) => i + 1));
  assert.ok(res.filter((x) => x.status === 'OK').length >= 18, 'most cars finish');
  assert.ok(events.some((e) => e.type === 'finish'));
});
test('the same seed gives the same result', () => {
  const play = () => { const r = new Race(config({ weather: 'changeable', failures: true }, 8)); run(r); return r.cars.map((c) => [c.position, c.v.pos[0], c.v.pos[2], c.finishTime]); };
  assert.deepEqual(play(), play());
});
test('every circuit can be lapped by the computer driver', () => {
  for (const def of TRACKS) {
    const r = new Race(config({ trackId: def.id, laps: 2 }, 1));
    run(r, 400);
    const c = r.cars[0];
    assert.equal(c.finished, true, `${def.id} did not finish`);
    assert.ok(c.v.damage.floor < 0.2, `${def.id} crashed`);
    assert.ok(c.bestLap > getTrack(def.id).length / 90 && c.bestLap < getTrack(def.id).length / 30, `${def.id} lap ${c.bestLap}`);
  }
});
test('moving before the lights go out is penalised', () => {
  const cfg = config({}, 2); cfg.entries[1].human = true;
  const r = new Race(cfg);
  for (let i = 0; i < 480; i++) { r.submit(1, { ...idleInput(), throttle: 0.6 }); r.step(); }
  assert.equal(r.cars[1].jumped, true);
  assert.equal(r.cars[1].penalty, 5);
});
test('a requested stop changes tyres and takes time', () => {
  const r = new Race(config({ laps: 4 }, 2));
  r.cars[0].plannedStop = 99;
  r.requestPit(0, 'H');
  const events = run(r);
  assert.ok(r.cars[0].stops >= 1);
  assert.ok(r.cars[0].used.has('H'));
  assert.ok(events.some((e) => e.type === 'pit' && /s stop/.test(e.text)));
});
test('wet races start on wet-weather tyres', () => {
  const r = new Race(config({ weather: 'wet' }, 4));
  assert.ok(r.cars.every((c) => c.v.compound === 'I' || c.v.compound === 'W'));
});
test('qualifying eliminates six cars in Q1 and six in Q2', () => {
  const r = new Race(config({ session: 'qualifying' }));
  const counts: number[] = [];
  while (r.phase !== 'finished' && r.time < 2000) {
    r.step();
    for (const e of r.drainEvents()) if (e.type === 'session') counts.push(r.cars.filter((c) => !c.eliminated).length);
  }
  assert.deepEqual(counts, [16, 10, 10]);
  assert.ok(r.results()[0].best < Infinity);
});
