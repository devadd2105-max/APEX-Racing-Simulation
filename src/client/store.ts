import type { CareerState } from '../career/career.ts';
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
export function load(): SaveData {
  const blank: SaveData = { settings: defaultSettings(), career: null, setups: {}, records: {}, custom: null, name: 'Driver' };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!raw) return blank;
    const s = { ...blank.settings, ...raw.settings };
    s.keys = { ...DEFAULT_KEYS, ...raw.settings?.keys };
    return { ...blank, ...raw, settings: s, career: raw.career?.version === 1 ? raw.career : null };
  } catch { return blank; }
}
export function save(data: SaveData) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode: play continues without saving */ }
}
export const setupFor = (data: SaveData, track: string): Setup => (data.setups[track] ? clampSetup(data.setups[track]) : defaultSetup());
