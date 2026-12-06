/** Single source of truth for every constructor and driver. Rename or recolour here. */
export interface DriverRatings {
  pace: number; qualifying: number; racecraft: number; wet: number; tyres: number;
  consistency: number; experience: number; aggression: number; feedback: number;
}
export interface Driver { id: string; name: string; abbr: string; number: number; ratings: DriverRatings; }
export interface CarPerformance { power: number; aero: number; drag: number; mechanical: number; tyreCare: number; reliability: number; pitCrew: number; }
export interface Team {
  id: string; name: string; primary: string; secondary: string; accent: string;
  livery: 'stripe' | 'chevron' | 'split' | 'flow' | 'blocks' | 'band' | 'pin';
  character: string; strategy: 'aggressive' | 'balanced' | 'conservative';
  development: 'aero' | 'power' | 'mechanical' | 'reliability';
  budget: number; perf: CarPerformance; drivers: [Driver, Driver];
}
function d(name: string, abbr: string, number: number, r: number[]): Driver {
  const [pace, qualifying, racecraft, wet, tyres, consistency, experience, aggression, feedback] = r;
  return { id: abbr, name, abbr, number, ratings: { pace, qualifying, racecraft, wet, tyres, consistency, experience, aggression, feedback } };
}
const p = (power: number, aero: number, drag: number, mechanical: number, tyreCare: number, reliability: number, pitCrew: number): CarPerformance =>
  ({ power, aero, drag, mechanical, tyreCare, reliability, pitCrew });

export const TEAMS: Team[] = [
  { id: 'MNZ', name: 'Scuderia Monza', primary: '#E80020', secondary: '#FFFFFF', accent: '#080808', livery: 'stripe', character: 'Strong engine, demanding on tyres', strategy: 'aggressive', development: 'power', budget: 215,
    perf: p(1.012, 1.004, 1.0, 1.0, 0.985, 0.955, 0.94), drivers: [d('Rocco Ventresca', 'VEN', 8, [93, 96, 89, 86, 82, 85, 78, 80, 84]), d('Davide Orsini', 'ORS', 21, [91, 89, 94, 95, 90, 90, 97, 62, 93])] },
  { id: 'MCW', name: 'McWoking Motorsport', primary: '#FF8000', secondary: '#141414', accent: '#FF8000', livery: 'chevron', character: 'Class-leading aerodynamics and tyre use', strategy: 'balanced', development: 'aero', budget: 215,
    perf: p(1.006, 1.022, 0.995, 1.01, 1.02, 0.975, 0.96), drivers: [d('Callum Wexford', 'WEX', 4, [94, 93, 88, 91, 86, 87, 84, 66, 86]), d('Rasmus Teller', 'TEL', 36, [93, 91, 91, 82, 89, 92, 70, 68, 83])] },
  { id: 'SSA', name: 'Stuttgart Silver Arrows', primary: '#C8CCCE', secondary: '#000000', accent: '#27F4D2', livery: 'pin', character: 'Powerful and reliable all-rounder', strategy: 'conservative', development: 'power', budget: 215,
    perf: p(1.016, 1.006, 0.998, 1.0, 0.995, 0.98, 0.93), drivers: [d('Elliot Marsh', 'MRS', 19, [91, 93, 87, 88, 85, 90, 82, 70, 90]), d('Nils Brandauer', 'BRA', 72, [88, 89, 82, 84, 78, 79, 45, 74, 72])] },
  { id: 'BBR', name: 'Blue Bird Racing', primary: '#1E2B58', secondary: '#E8002D', accent: '#FFCC00', livery: 'flow', character: 'Low drag, built around its lead driver', strategy: 'aggressive', development: 'aero', budget: 215,
    perf: p(0.998, 1.012, 0.978, 0.995, 1.0, 0.965, 0.985), drivers: [d('Viktor Stahl', 'STA', 2, [97, 96, 96, 97, 90, 94, 88, 92, 91]), d('Rafael Quintero', 'QUI', 39, [86, 86, 81, 80, 79, 77, 42, 78, 70])] },
  { id: 'ZRB', name: 'Zeta Pay Racing Birds', primary: '#FFFFFF', secondary: '#3671C6', accent: '#3671C6', livery: 'band', character: 'Junior squad, nimble in slow corners', strategy: 'balanced', development: 'mechanical', budget: 165,
    perf: p(0.992, 0.978, 0.99, 1.012, 1.0, 0.965, 0.9), drivers: [d('Joel Lindgren', 'LGN', 24, [84, 83, 83, 82, 80, 80, 55, 76, 74]), d('Anton Vesely', 'VES', 47, [82, 83, 77, 78, 76, 72, 28, 72, 66])] },
  { id: 'MCO', name: 'Martin & Co. Racing', primary: '#00665E', secondary: '#CEDC00', accent: '#101010', livery: 'band', character: 'Big investment, gentle on tyres', strategy: 'conservative', development: 'aero', budget: 210,
    perf: p(0.993, 0.986, 1.0, 0.998, 1.025, 0.955, 0.92), drivers: [d('Mateus Aragao', 'ARA', 15, [90, 87, 95, 89, 92, 91, 99, 78, 96]), d('Hugh Pemberton', 'PEM', 88, [80, 79, 80, 86, 79, 76, 76, 70, 68])] },
  { id: 'BMT', name: 'BMT Alfina Racing', primary: '#0090FF', secondary: '#FF87BC', accent: '#FF87BC', livery: 'blocks', character: 'Efficient chassis, midfield power', strategy: 'balanced', development: 'mechanical', budget: 175,
    perf: p(0.99, 0.981, 0.992, 1.006, 1.0, 0.96, 0.9), drivers: [d('Theo Marchand', 'MAR', 9, [85, 85, 85, 84, 82, 82, 79, 72, 80]), d('Bruno Ilkay', 'ILK', 51, [80, 81, 78, 77, 75, 70, 38, 83, 66])] },
  { id: 'WYM', name: 'Weeyums Racing', primary: '#64C4FF', secondary: '#041E42', accent: '#041E42', livery: 'split', character: 'Slippery in a straight line, light on downforce', strategy: 'balanced', development: 'reliability', budget: 180,
    perf: p(1.008, 0.972, 0.972, 0.995, 0.995, 0.975, 0.91), drivers: [d('Sam Okafor', 'OKA', 26, [87, 86, 86, 83, 86, 87, 74, 66, 86]), d('Tomas Reyna', 'REY', 57, [88, 87, 90, 86, 89, 90, 85, 68, 92])] },
  { id: 'MOD', name: 'Modi Works GP', primary: '#C8CED4', secondary: '#F50537', accent: '#111111', livery: 'chevron', character: 'New works engine, still learning', strategy: 'aggressive', development: 'power', budget: 200,
    perf: p(0.996, 0.968, 1.005, 0.99, 0.98, 0.93, 0.89), drivers: [d('Kai Dreyer', 'DRE', 29, [85, 85, 85, 86, 84, 86, 90, 62, 86]), d('Arjun Menon', 'MEN', 7, [82, 84, 78, 79, 79, 76, 36, 70, 72])] },
  { id: 'SDL', name: 'Sadillax Motorsport', primary: '#FFFFFF', secondary: '#0B0B0B', accent: '#D4D7DC', livery: 'split', character: 'Brand new entry with deep pockets', strategy: 'conservative', development: 'reliability', budget: 205,
    perf: p(0.987, 0.958, 1.01, 0.985, 0.98, 0.94, 0.88), drivers: [d('Ivan Castell', 'CAS', 13, [84, 80, 87, 85, 93, 82, 94, 68, 84]), d('Piet Hollander', 'HOL', 68, [83, 86, 78, 76, 82, 88, 92, 48, 88])] },
  { id: 'HAZ', name: 'Haas American GP', primary: '#FFFFFF', secondary: '#E6002B', accent: '#000000', livery: 'blocks', character: 'Lean operation, sharp in qualifying', strategy: 'aggressive', development: 'mechanical', budget: 160,
    perf: p(1.002, 0.974, 0.994, 0.992, 0.975, 0.955, 0.9), drivers: [d('Cole Harlan', 'HAR', 33, [84, 86, 80, 80, 78, 78, 40, 75, 72]), d('Julien Sabatier', 'SAB', 92, [83, 82, 84, 87, 82, 82, 80, 82, 78])] },
];
export const teamById = (id: string): Team => TEAMS.find((t) => t.id === id) ?? TEAMS[0];
export interface Entrant { team: Team; driver: Driver; seat: 0 | 1; }
export const allEntrants = (teams: Team[] = TEAMS): Entrant[] =>
  teams.flatMap((team) => team.drivers.map((driver, seat) => ({ team, driver, seat: seat as 0 | 1 })));
