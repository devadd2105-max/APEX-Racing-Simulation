import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRound, careerEntries, COST_CAP, driverStandings, newCareer, simulateResult, startNextSeason, startProject, teamStandings, upgradeFacility } from '../src/career/career.ts';
import { buildCar, defaultSetup } from '../src/sim/car.ts';
import { TEAMS } from '../src/sim/teams.ts';

test('there are 11 teams with two uniquely identified drivers each', () => {
  assert.equal(TEAMS.length, 11);
  const drivers = TEAMS.flatMap((t) => t.drivers);
  assert.equal(new Set(drivers.map((d) => d.id)).size, 22);
  assert.equal(new Set(drivers.map((d) => d.number)).size, 22);
});
test('a full season awards points and produces champions, then a new season resets them', () => {
  const c = newCareer('full', 'MNZ', 'VEN', 5);
  while (!c.seasonOver) applyRound(c, simulateResult(c));
  assert.equal(driverStandings(c).reduce((s, x) => s + x.points, 0), 101 * 10);
  assert.equal(teamStandings(c).reduce((s, x) => s + x.points, 0), 101 * 10);
  assert.equal(c.history.length, 1);
  startNextSeason(c);
  assert.equal(c.season, 2027);
  assert.equal(driverStandings(c)[0].points, 0);
});
test('development costs money, respects the cost cap and changes the car', () => {
  const c = newCareer('team', 'WYM', 'x', 3);
  c.money = 1000; c.capSpend = COST_CAP - 1;
  assert.match(startProject(c, 'floor', 'minor')!, /cost cap/);
  c.capSpend = 0;
  const team = TEAMS.find((t) => t.id === 'WYM')!;
  const before = buildCar(team, defaultSetup(), c.upgrades.WYM).cla;
  let delivered = false;
  for (let i = 0; i < 8 && !delivered; i++) {
    assert.equal(startProject(c, 'floor', 'minor'), null);
    applyRound(c, simulateResult(c));
    delivered = buildCar(team, defaultSetup(), c.upgrades.WYM).cla > before;
  }
  assert.ok(delivered);
  assert.equal(upgradeFacility(c, 'windTunnel'), null);
  assert.equal(c.facilities.windTunnel, 3);
});
test('staff and crew training change how the managed team performs', () => {
  const c = newCareer('team', 'WYM', 'x', 4);
  const before = careerEntries(c).find((e) => e.team.id === 'WYM')!;
  c.staff.strategy = 5; c.staff.engineer = 5;
  const after = careerEntries(c).find((e) => e.team.id === 'WYM')!;
  assert.ok(after.team.perf.pitCrew > before.team.perf.pitCrew);
  assert.ok(after.upgrades!.tyreCare > before.upgrades!.tyreCare);
});
test('drivers cannot order development, and the career entry list marks one human', () => {
  const c = newCareer('driver', 'SDL', 'CAS', 2);
  assert.ok(startProject(c, 'floor', 'minor'));
  const e = careerEntries(c);
  assert.equal(e.filter((x) => x.human).length, 1);
  assert.equal(e.at(-1)!.driver.id, c.driverId);
});
