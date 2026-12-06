import { clamp, Rng } from '../sim/math.ts';
import { TEAMS, allEntrants, teamById, type Driver, type Team } from '../sim/teams.ts';
import { noUpgrades, type Upgrades } from '../sim/car.ts';
import { TRACKS } from '../sim/tracks.ts';
import type { EntryConfig } from '../sim/race.ts';

export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
export const SPRINT_POINTS = [8, 7, 6, 5, 4, 3, 2, 1];
/** Money is in millions of US dollars. Cap figure from secondary sources. */
export const COST_CAP = 215;
export const SPRINT_ROUNDS = [2, 6];
export type CareerMode = 'championship' | 'driver' | 'team' | 'full';
export interface ResultRow { driver: string; team: string; position: number; status: string; best: number; }
export type PartId = 'frontWing' | 'rearWing' | 'floor' | 'sidepods' | 'powerUnit' | 'ers' | 'cooling' | 'suspension' | 'brakes' | 'gearbox';
export const PARTS: Record<PartId, { name: string; effects: Partial<Upgrades>; facility: Facility; blurb: string }> = {
  frontWing: { name: 'Front wing', effects: { aero: 0.7 }, facility: 'windTunnel', blurb: 'More downforce' },
  rearWing: { name: 'Rear wing', effects: { drag: -0.8 }, facility: 'windTunnel', blurb: 'Less drag' },
  floor: { name: 'Floor', effects: { aero: 1 }, facility: 'windTunnel', blurb: 'Largest downforce gain' },
  sidepods: { name: 'Sidepods', effects: { drag: -0.5, cooling: 1.5 }, facility: 'windTunnel', blurb: 'Drag and cooling' },
  powerUnit: { name: 'Power unit', effects: { power: 0.8 }, facility: 'factory', blurb: 'Combustion power' },
  ers: { name: 'Energy recovery', effects: { ers: 0.9 }, facility: 'factory', blurb: 'Electrical power' },
  cooling: { name: 'Cooling', effects: { cooling: 2, reliability: 0.4 }, facility: 'factory', blurb: 'Brake cooling and reliability' },
  suspension: { name: 'Suspension', effects: { mechanical: 0.5, tyreCare: 0.6 }, facility: 'simulator', blurb: 'Grip and tyre life' },
  brakes: { name: 'Brakes', effects: { brakes: 2 }, facility: 'simulator', blurb: 'Braking torque' },
  gearbox: { name: 'Gearbox', effects: { weight: -1.2, reliability: 0.3 }, facility: 'factory', blurb: 'Weight and reliability' },
};
export const PROJECT_SIZES = {
  minor: { cost: 3, rounds: 1, gain: 0.5, risk: 0.08 },
  major: { cost: 9, rounds: 2, gain: 1.3, risk: 0.16 },
  concept: { cost: 22, rounds: 4, gain: 3, risk: 0.3 },
} as const;
export type ProjectSize = keyof typeof PROJECT_SIZES;
export type Facility = 'windTunnel' | 'factory' | 'simulator' | 'pitCrew';
export const FACILITY_NAMES: Record<Facility, string> = { windTunnel: 'Wind tunnel', factory: 'Factory', simulator: 'Driver simulator', pitCrew: 'Pit crew training' };
export type StaffRole = 'technical' | 'aero' | 'strategy' | 'engineer';
export const STAFF_NAMES: Record<StaffRole, string> = { technical: 'Technical director', aero: 'Head of aerodynamics', strategy: 'Chief strategist', engineer: 'Race engineer' };
export interface Project { part: PartId; size: ProjectSize; roundsLeft: number; }
export interface CareerState {
  version: 1; mode: CareerMode; seed: number; season: number; round: number; calendar: string[];
  teamId: string; driverId: string; money: number; capSpend: number; reputation: number;
  driverPoints: Record<string, number>; teamPoints: Record<string, number>;
  upgrades: Record<string, Upgrades>; projects: Project[]; facilities: Record<Facility, number>; staff: Record<StaffRole, number>;
  sprintDone?: boolean; news: string[]; history: { season: number; champion: string; constructor: string; yourPosition: number }[];
  offers: { teamId: string; salary: number }[]; salary: number; seasonOver: boolean;
}

export function newCareer(mode: CareerMode, teamId: string, driverId: string, seed = 1): CareerState {
  const team = TEAMS.find((t) => t.id === teamId) ?? TEAMS[0];
  return {
    version: 1, mode, seed, season: 2026, round: 0, calendar: TRACKS.slice(0, 10).map((t) => t.id),
    teamId: team.id, driverId: team.drivers.some((d) => d.id === driverId) ? driverId : team.drivers[0].id,
    money: team.budget * 0.35, capSpend: 0, reputation: mode === 'driver' ? 30 : 50,
    driverPoints: Object.fromEntries(allEntrants().map((e) => [e.driver.id, 0])),
    teamPoints: Object.fromEntries(TEAMS.map((t) => [t.id, 0])),
    upgrades: Object.fromEntries(TEAMS.map((t) => [t.id, noUpgrades()])),
    projects: [], facilities: { windTunnel: 2, factory: 2, simulator: 2, pitCrew: 2 }, staff: { technical: 2, aero: 2, strategy: 2, engineer: 2 },
    news: [`Welcome to the ${2026} season with ${team.name}.`], history: [], offers: [], salary: mode === 'driver' ? 2 : 0, seasonOver: false,
  };
}
export const managesTeam = (c: CareerState) => c.mode === 'team' || c.mode === 'full';
export const isSprintRound = (c: CareerState) => SPRINT_ROUNDS.includes(c.round);
const news = (c: CareerState, text: string) => { c.news.unshift(text); c.news.length = Math.min(c.news.length, 30); };
const sum = (levels: Record<string, number>) => Object.values(levels).reduce((a, b) => a + b, 0);
/** Staff and facility running costs for one round. */
export const operatingCost = (c: CareerState) => 9 + sum(c.staff) * 0.35 + sum(c.facilities) * 0.25;
/** `extraRunning` is what the purchase adds to every later round's running costs; running costs count against the cap. */
const spend = (c: CareerState, cost: number, capped: boolean, extraRunning = 0): string | null => {
  if (c.money < cost) return 'Not enough money.';
  const left = c.seasonOver ? 0 : c.calendar.length - c.round;
  if (c.capSpend + (capped ? cost : 0) + (operatingCost(c) + extraRunning) * left > COST_CAP) return 'That would break the cost cap.';
  c.money -= cost; if (capped) c.capSpend += cost;
  return null;
};

export function startProject(c: CareerState, part: PartId, size: ProjectSize): string | null {
  if (!managesTeam(c)) return 'Only a team principal can order development.';
  if (c.projects.length >= 1 + Math.floor(c.facilities.factory / 2)) return 'The factory is at capacity.';
  if (c.projects.some((p) => p.part === part)) return 'That part is already being developed.';
  const err = spend(c, PROJECT_SIZES[size].cost, true);
  if (err) return err;
  c.projects.push({ part, size, roundsLeft: PROJECT_SIZES[size].rounds });
  return null;
}
export const facilityCost = (level: number) => 8 + level * 7;
export function upgradeFacility(c: CareerState, f: Facility): string | null {
  if (!managesTeam(c)) return 'Only a team principal can invest in facilities.';
  if (c.facilities[f] >= 5) return 'Already at the highest level.';
  const err = spend(c, facilityCost(c.facilities[f]), false, 0.25);
  if (!err) c.facilities[f]++;
  return err;
}
export const staffCost = (level: number) => 3 + level * 3;
export function hireStaff(c: CareerState, role: StaffRole): string | null {
  if (!managesTeam(c)) return 'Only a team principal can hire staff.';
  if (c.staff[role] >= 5) return 'Already the best available.';
  const err = spend(c, staffCost(c.staff[role]), true, 0.35);
  if (!err) c.staff[role]++;
  return err;
}

function applyGain(u: Upgrades, part: PartId, gain: number) {
  for (const [k, v] of Object.entries(PARTS[part].effects) as [keyof Upgrades, number][]) {
    if (k === 'weight') u.weight = clamp(u.weight + v * gain, -12, 12);
    else u[k] = clamp(u[k] + (v * gain) / 100, 0.9, 1.15);
  }
}
export function successChance(c: CareerState, p: Project): number {
  const f = c.facilities[PARTS[p.part].facility];
  // Drivers who give clearer feedback help the engineers get it right.
  const feedback = teamById(c.teamId).drivers.reduce((sum, d) => sum + d.ratings.feedback, 0) / 2;
  return clamp(1 - PROJECT_SIZES[p.size].risk + (f - 2) * 0.04 + (c.staff.technical - 2) * 0.03 + (feedback - 80) * 0.002, 0.4, 0.98);
}

/** The player's team as it actually performs: staff and crew training included. */
export function effective(c: CareerState, team: Team): { team: Team; upgrades: Upgrades } {
  const upgrades = c.upgrades[team.id];
  if (team.id !== c.teamId || !managesTeam(c)) return { team, upgrades };
  const pitCrew = clamp(team.perf.pitCrew + (c.facilities.pitCrew - 2) * 0.025 + (c.staff.strategy - 2) * 0.01, 0.7, 1);
  return { team: { ...team, perf: { ...team.perf, pitCrew } }, upgrades: { ...upgrades, tyreCare: upgrades.tyreCare * (1 + (c.staff.engineer - 2) * 0.006) } };
}

/** Team and driver data for a race, including development and, in driver modes, the player's seat. */
export function careerEntries(c: CareerState): EntryConfig[] {
  const all = allEntrants();
  const entries: EntryConfig[] = all.map((e) => {
    const x = effective(c, e.team);
    return { team: x.team, driver: e.driver, upgrades: x.upgrades, human: e.driver.id === c.driverId };
  });
  // The player starts at the back of the list so grids without qualifying put them last.
  return entries.sort((a, b) => Number(a.human) - Number(b.human));
}

/** Quick result from a performance model, used when the player skips a round. */
export function simulateResult(c: CareerState): ResultRow[] {
  const rng = new Rng(c.seed + c.season * 131 + c.round * 17);
  return allEntrants()
    .map((e) => {
      const x = effective(c, e.team), u = x.upgrades, p = x.team.perf, r = e.driver.ratings;
      const car = (p.power * u.power - 1) * 1.2 + (p.aero * u.aero - 1) * 1.5 + (p.mechanical * u.mechanical - 1) * 1.2 - (p.drag * u.drag - 1) * 0.8 - u.weight * 0.001 + (u.tyreCare * p.tyreCare - 1) * 0.4 + (p.pitCrew - 0.92) * 0.08;
      const score = car * 100 + (r.pace - 85) * 0.22 + (r.racecraft - 85) * 0.08 + rng.range(-3, 3);
      const dnf = rng.next() > 0.55 + p.reliability * u.reliability * 0.42;
      return { driver: e.driver.id, team: e.team.id, score: dnf ? -999 + rng.next() : score, status: dnf ? 'DNF' : 'OK', best: 0 };
    })
    .sort((a, b) => b.score - a.score)
    .map((x, i) => ({ driver: x.driver, team: x.team, status: x.status, best: x.best, position: i + 1 }));
}

export function awardPoints(c: CareerState, results: ResultRow[], sprint = false) {
  const table = sprint ? SPRINT_POINTS : POINTS;
  for (const r of results) {
    const pts = r.status === 'OK' ? table[r.position - 1] ?? 0 : 0;
    c.driverPoints[r.driver] = (c.driverPoints[r.driver] ?? 0) + pts;
    c.teamPoints[r.team] = (c.teamPoints[r.team] ?? 0) + pts;
  }
}
export const driverStandings = (c: CareerState) => allEntrants().map((e) => ({ driver: e.driver, team: e.team, points: c.driverPoints[e.driver.id] ?? 0 })).sort((a, b) => b.points - a.points || a.driver.id.localeCompare(b.driver.id));
export const teamStandings = (c: CareerState) => TEAMS.map((team) => ({ team, points: c.teamPoints[team.id] ?? 0 })).sort((a, b) => b.points - a.points || a.team.id.localeCompare(b.team.id));

/** Scores a Grand Prix and moves the whole championship on by one round. */
export function applyRound(c: CareerState, results: ResultRow[]) {
  if (c.seasonOver) return;
  const rng = new Rng(c.seed + c.season * 977 + c.round * 53);
  awardPoints(c, results);
  const winner = results[0], mine = results.find((r) => r.driver === c.driverId)!;
  const name = (id: string) => allEntrants().find((e) => e.driver.id === id)?.driver.name ?? id;
  news(c, `Round ${c.round + 1}: ${name(winner.driver)} wins. You finished ${mine.status === 'OK' ? 'P' + mine.position : 'DNF'}.`);
  c.reputation = clamp(c.reputation + (mine.status === 'OK' ? (11 - mine.position) * 0.5 : -1), 0, 100);

  if (managesTeam(c)) {
    const team = TEAMS.find((t) => t.id === c.teamId)!;
    const prize = results.filter((r) => r.team === c.teamId && r.status === 'OK').reduce((s, r) => s + (POINTS[r.position - 1] ?? 0) * 0.25, 0);
    const sponsors = (team.budget / 10) * (0.7 + c.reputation / 160);
    const operating = operatingCost(c);
    c.money += prize + sponsors - operating; c.capSpend += operating;
    news(c, `Finance: sponsors $${sponsors.toFixed(1)}M, prize $${prize.toFixed(1)}M, running costs $${operating.toFixed(1)}M.`);
    if (c.money < 0) cutCosts(c);
    for (const p of c.projects) p.roundsLeft--;
    for (const p of c.projects.filter((x) => x.roundsLeft <= 0)) {
      const fac = c.facilities[PARTS[p.part].facility];
      const gain = PROJECT_SIZES[p.size].gain * (0.7 + fac * 0.1 + c.staff.aero * 0.05);
      if (rng.next() < successChance(c, p)) { applyGain(c.upgrades[c.teamId], p.part, gain); news(c, `${PARTS[p.part].name} upgrade delivered and working.`); }
      else { applyGain(c.upgrades[c.teamId], p.part, -gain * 0.2); news(c, `${PARTS[p.part].name} upgrade failed to correlate and lost performance.`); }
    }
    c.projects = c.projects.filter((x) => x.roundsLeft > 0);
  } else c.money += c.salary / 10;

  // Rivals develop at a rate set by budget, in the direction of their strategy.
  const parts: Record<Team['development'], PartId[]> = { aero: ['floor', 'frontWing', 'rearWing'], power: ['powerUnit', 'ers'], mechanical: ['suspension', 'brakes'], reliability: ['cooling', 'gearbox'] };
  for (const team of TEAMS) {
    if (team.id === c.teamId && managesTeam(c)) continue;
    if (rng.next() > team.budget / 330) continue;
    const pool = rng.next() < 0.7 ? parts[team.development] : (Object.keys(PARTS) as PartId[]);
    const part = pool[rng.int(pool.length)];
    applyGain(c.upgrades[team.id], part, rng.range(-0.15, 0.9));
  }
  c.round++; c.sprintDone = false;
  if (c.round >= c.calendar.length) finishSeason(c);
}

/** A team in debt loses a level of staff, or of facilities once the staff are already at the minimum. */
function cutCosts(c: CareerState) {
  const top = <K extends string>(levels: Record<K, number>) => (Object.keys(levels) as K[]).sort((a, b) => levels[b] - levels[a])[0];
  const role = top(c.staff), facility = top(c.facilities);
  if (c.staff[role] > 1) { c.staff[role]--; news(c, `The team is in debt: ${STAFF_NAMES[role].toLowerCase()} budget cut.`); }
  else if (c.facilities[facility] > 1) { c.facilities[facility]--; news(c, `The team is in debt: ${FACILITY_NAMES[facility].toLowerCase()} scaled back.`); }
}

function finishSeason(c: CareerState) {
  c.seasonOver = true;
  const d = driverStandings(c), t = teamStandings(c);
  const yourPosition = d.findIndex((x) => x.driver.id === c.driverId) + 1;
  c.history.push({ season: c.season, champion: d[0].driver.name, constructor: t[0].team.name, yourPosition });
  news(c, `${d[0].driver.name} is champion. ${t[0].team.name} takes the constructors' title.`);
  const prizeRank = t.findIndex((x) => x.team.id === c.teamId);
  if (managesTeam(c)) c.money += 60 - prizeRank * 4;
  if (c.mode === 'driver') {
    const rank = t.map((x) => x.team.id);
    c.offers = rank.map((teamId, i) => ({ teamId, salary: Math.round((14 - i) * (0.4 + c.reputation / 80)) }))
      .filter((o, i) => o.teamId === c.teamId || c.reputation >= 80 - i * 7).slice(0, 4);
  }
}
export function startNextSeason(c: CareerState, teamId?: string) {
  if (!c.seasonOver) return;
  const offer = c.offers.find((o) => o.teamId === teamId);
  if (offer) {
    // The player takes the first seat of the new team; that driver is rested.
    c.teamId = offer.teamId; c.salary = offer.salary;
    c.driverId = TEAMS.find((t) => t.id === offer.teamId)!.drivers[0].id;
    news(c, `You signed for ${TEAMS.find((t) => t.id === offer.teamId)!.name}.`);
  }
  c.season++; c.round = 0; c.seasonOver = false; c.offers = []; c.capSpend = 0; c.projects = [];
  for (const id of Object.keys(c.driverPoints)) c.driverPoints[id] = 0;
  for (const id of Object.keys(c.teamPoints)) c.teamPoints[id] = 0;
  // New season: development gains are partly lost as designs are reset.
  for (const u of Object.values(c.upgrades)) {
    for (const k of Object.keys(u) as (keyof Upgrades)[]) u[k] = k === 'weight' ? u[k] * 0.6 : 1 + (u[k] - 1) * 0.6;
  }
}
export const careerDriver = (c: CareerState): Driver => allEntrants().find((e) => e.driver.id === c.driverId)!.driver;
