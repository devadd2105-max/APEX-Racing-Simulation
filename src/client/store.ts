import type { CareerState } from '../career/career.ts';
import { TEAMS, allEntrants } from '../sim/teams.ts';
import { clampSetup, defaultSetup, type Setup } from '../sim/car.ts';
import type { Assists } from '../sim/vehicle.ts';
import type { TrackDef } from '../sim/tracks.ts';
import type { Difficulty } from '../sim/ai.ts';

export type Preset = 'casual' | 'advanced' | 'professional';
export interface Settings {
  preset: Preset; difficulty: Difficulty; assists: Assists; autoAero: boolean; brakeAssist: boolean; racingLine: boolean;
  volume: number; voice: boolean; hudScale: number; quality: number; reducedShake: boolean;
  keys: Record<string, string>; pad: { steerAxis: number; throttle: number; brake: number; deadzone: number };
}
export const DEFAULT_KEYS: Record<string, string> = {
  throttle: 'ArrowUp', brake: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', shiftUp: 'KeyE', shiftDown: 'KeyQ', clutch: 'KeyZ',
  boost: 'Space', aero: 'KeyF', deploy: 'KeyM', camera: 'KeyC', pit: 'KeyB', tyre: 'KeyV', reset: 'KeyR', pause: 'Escape',
};
export const PRESETS: Record<Preset, Pick<Settings, 'assists' | 'autoAero' | 'brakeAssist' | 'racingLine'>> = {
  casual: { assists: { abs: true, tc: true, steering: true, autoGears: true }, autoAero: true, brakeAssist: true, racingLine: true },
  advanced: { assists: { abs: true, tc: true, steering: true, autoGears: true }, autoAero: false, brakeAssist: false, racingLine: true },
  professional: { assists: { abs: false, tc: false, steering: false, autoGears: false }, autoAero: false, brakeAssist: false, racingLine: false },
};
export const defaultSettings = (): Settings => ({
  preset: 'casual', difficulty: 'amateur', ...structuredClone(PRESETS.casual), volume: 0.6, voice: false, hudScale: 1, quality: 1, reducedShake: false,
  keys: { ...DEFAULT_KEYS }, pad: { steerAxis: 0, throttle: 7, brake: 6, deadzone: 0.08 },
});
const KEY = 'apexgp.v1';
export interface SaveData { settings: Settings; career: CareerState | null; setups: Record<string, Setup>; records: Record<string, number>; custom: TrackDef | null; name: string; }
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Keeps each value of `raw` only where it has the same type as the default. */
function like<T extends object>(base: T, raw: unknown): T {
  const from = obj(raw), out = { ...base } as Obj;
  for (const [k, v] of Object.entries(base)) {
    if (v && typeof v === 'object') out[k] = like(v as object, from[k]);
    else if (typeof from[k] === typeof v && (typeof v !== 'number' || finite(from[k]))) out[k] = from[k];
  }
  return out as T;
}
function validCareer(c: unknown): CareerState | null {
  const x = obj(c) as unknown as CareerState;
  if (x.version !== 1 || !TEAMS.some((t) => t.id === x.teamId && t.drivers.length) || !allEntrants().some((e) => e.driver.id === x.driverId)) return null;
  const lists = [x.calendar, x.news, x.history, x.offers, x.projects], maps = [x.driverPoints, x.teamPoints, x.upgrades, x.facilities, x.staff];
  const numbers = [x.season, x.round, x.money, x.capSpend, x.reputation, x.seed];
  return lists.every(Array.isArray) && maps.every((m) => Object.keys(obj(m)).length > 0) && numbers.every(finite) && TEAMS.every((t) => x.upgrades[t.id]) ? x : null;
}
function validTrack(t: unknown): TrackDef | null {
  const x = obj(t) as unknown as TrackDef;
  const points = Array.isArray(x.points) && x.points.length >= 6 && x.points.every((p) => Array.isArray(p) && finite(p[0]) && finite(p[1]));
  return points && x.id === 'custom' && finite(x.width) && finite(x.laps) && finite(x.temp) && finite(x.rainChance) && typeof x.name === 'string' ? x : null;
}
/** Turns anything (an old save, a hand-edited import) into a save the game can run on. */
export function parseSave(raw: unknown): SaveData {
  const r = obj(raw), defaults = defaultSettings(), settings = like(defaults, r.settings);
  if (!(settings.preset in PRESETS)) settings.preset = defaults.preset;
  if (!['rookie', 'amateur', 'pro', 'elite'].includes(settings.difficulty)) settings.difficulty = defaults.difficulty;
  settings.quality = Math.min(1, Math.max(0.4, settings.quality));
  settings.volume = Math.min(1, Math.max(0, settings.volume));
  settings.hudScale = Math.min(1.5, Math.max(0.7, settings.hudScale));
  const records = Object.fromEntries(Object.entries(obj(r.records)).filter(([, v]) => finite(v))) as Record<string, number>;
  const setups = Object.fromEntries(Object.entries(obj(r.setups)).map(([k, v]) => [k, clampSetup(obj(v))]));
  return { settings, career: validCareer(r.career), setups, records, custom: validTrack(r.custom), name: typeof r.name === 'string' ? r.name.slice(0, 16) : 'Driver' };
}
export function load(): SaveData {
  try { return parseSave(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return parseSave(null); }
}
export function save(data: SaveData) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode: play continues without saving */ }
}
export const setupFor = (data: SaveData, track: string): Setup => (data.setups[track] ? clampSetup(data.setups[track]) : defaultSetup());
