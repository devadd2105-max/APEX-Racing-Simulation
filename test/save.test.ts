import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSave, defaultSettings } from '../src/client/store.ts';
import { newCareer, operatingCost, startProject, hireStaff, upgradeFacility, applyRound, simulateResult, COST_CAP } from '../src/career/career.ts';

test('damaged or hostile saves fall back to safe values', () => {
  for (const raw of [null, 5, [], { settings: null, setups: null, records: null, career: { version: 1 }, custom: { points: 'x' } },
    { settings: { quality: 'high', pad: null, keys: 3, volume: Infinity, difficulty: 'god', assists: { abs: 'no' } }, setups: { a: null } }]) {
    const s = parseSave(raw);
    assert.equal(s.career, null);
    assert.equal(s.custom, null);
    assert.deepEqual(s.settings, defaultSettings());
  }
});

test('a real career survives export and import', () => {
  const c = newCareer('full', 'WYM', 'x', 2);
  applyRound(c, simulateResult(c));
  const s = parseSave(JSON.parse(JSON.stringify({ settings: defaultSettings(), career: c })));
  assert.deepEqual(s.career, JSON.parse(JSON.stringify(c)));
});

test('spending can never break the cost cap, and debt forces cuts', () => {
  const c = newCareer('team', 'MNZ', 'x', 3);
  c.money = 1e6;
  for (let i = 0; i < 20; i++) { startProject(c, 'floor', 'concept'); hireStaff(c, 'aero'); hireStaff(c, 'technical'); upgradeFacility(c, 'windTunnel'); upgradeFacility(c, 'factory'); }
  while (!c.seasonOver) {
    applyRound(c, simulateResult(c));
    startProject(c, 'floor', 'major');
    assert.ok(c.capSpend <= COST_CAP + 1e-6, `cap spend ${c.capSpend}`);
  }
  const poor = newCareer('team', 'MNZ', 'x', 4);
  poor.money = -500;
  const before = operatingCost(poor);
  applyRound(poor, simulateResult(poor));
  assert.ok(operatingCost(poor) < before);
});
