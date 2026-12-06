// Every model in the game is generated here from code: original shapes, no external assets.
import { Builder, rgb, type Mesh, type Renderer, type RGB } from './gl.ts';
import type { Team } from '../sim/teams.ts';
import { COMPOUNDS, type Compound } from '../sim/car.ts';
import type { Track } from '../sim/tracks.ts';
import { Rng, hashString, type V3 } from '../sim/math.ts';

const CARBON: RGB = [0.07, 0.07, 0.08], TYRE: RGB = [0.055, 0.055, 0.06], METAL: RGB = [0.45, 0.47, 0.5];

/** Livery colouring as a function of position on the body. */
function livery(team: Team): (p: V3) => RGB {
  const a = rgb(team.primary), b = rgb(team.secondary), c = rgb(team.accent);
  return ([x, y, z]) => {
    switch (team.livery) {
      case 'stripe': return Math.abs(x) < 0.07 && y > 0.1 ? b : z < -1.3 ? c : a;
      case 'chevron': { const k = z - Math.abs(x) * 1.2 - y; return k > -0.9 && k < -0.35 ? b : k < -1.9 ? b : a; }
      case 'split': return z < -0.55 ? b : z < -0.4 ? c : a;
      case 'flow': { const k = z + y * 2.2; return k > -0.7 && k < -0.35 ? b : k >= -0.35 && k < -0.15 ? c : a; }
      case 'blocks': return z > 1.9 ? b : z < -0.2 && z > -1.0 ? b : z < -1.7 ? c : a;
      case 'band': return z > -0.35 && z < 0.15 ? b : y < 0.0 ? c : a;
      default: return y > -0.02 && y < 0.05 ? c : z < -1.2 ? b : a;
    }
  };
}

export interface CarModel { body: Mesh; frontWing: Mesh; rearFlap: Mesh; wheels: Record<string, Mesh>; steering: Mesh; }

/** A rounded cross-section at z: centre x, half width, bottom, top. `pinch` narrows the underside (undercut). */
function section(z: number, w: number, lo: number, hi: number, x = 0, pinch = 1): V3[] {
  const h = (hi - lo) / 2, cy = lo + h;
  return [[1, 0.1], [0.92, 0.7], [0.55, 1], [-0.55, 1], [-0.92, 0.7], [-1, 0.1], [-0.82 * pinch, -0.75], [-0.5 * pinch, -1], [0.5 * pinch, -1], [0.82 * pinch, -0.75]]
    .map(([u, v]) => [x + u * w, cy + v * h, z] as V3);
}
/** One station across an aerofoil: span position, leading edge height and z, chord, trailing edge rise, thickness. */
function foil(x: number, y: number, z: number, chord: number, rise: number, t = 0.014): V3[] {
  return [[x, y, z], [x, y + rise * 0.35 + t, z - chord * 0.45], [x, y + rise + t * 0.4, z - chord], [x, y + rise, z - chord], [x, y + rise * 0.35, z - chord * 0.45]];
}
/** A thin vertical panel through side-view points [z, y], at x (which may vary per point). */
function plate(b: Builder, pts: [number, number][], x: number | ((y: number) => number), colour: RGB | ((p: V3) => RGB), t = 0.016) {
  const at = typeof x === 'function' ? x : () => x;
  b.loft([-t / 2, t / 2].map((d) => pts.map(([z, y]) => [at(y) + d, y, z] as V3)), colour);
}
function path(b: Builder, points: V3[], r: number, col: RGB) { for (let i = 1; i < points.length; i++) b.bar(points[i - 1], points[i], r, col); }

/** Body coordinates match the physics: origin at the centre of gravity, 0.30 m above ground. */
export function buildCarModel(r: Renderer, team: Team, seat: number): CarModel {
  const paint = livery(team), primary = rgb(team.primary), secondary = rgb(team.secondary), accent = rgb(team.accent), b = new Builder();
  const camera: RGB = seat === 0 ? [0.08, 0.08, 0.08] : [1, 0.82, 0.05];

  // Floor: wide, waisted ahead of the rear tyres, with raised edges and fences at the front.
  const slab = (z: number, w: number): V3[] => [[-w, -0.245, z], [w, -0.245, z], [w, -0.215, z], [-w, -0.215, z]];
  b.loft([slab(1.18, 0.28), slab(0.98, 0.66), slab(0.5, 0.78), slab(-0.85, 0.8), slab(-1.18, 0.56), slab(-1.95, 0.46)], CARBON);
  for (const s of [-1, 1]) {
    b.loft([[0.5, 0.78], [-0.2, 0.795], [-0.85, 0.8]].map(([z, w]) => [[s * w, -0.23, z], [s * (w + 0.015), -0.19, z], [s * (w - 0.05), -0.2, z]] as V3[]), CARBON);
    plate(b, [[1.02, -0.22], [1.0, 0.1], [0.82, 0.13], [0.5, -0.05], [0.45, -0.22]], s * 0.74, CARBON);
    plate(b, [[1.12, -0.22], [1.1, -0.01], [0.9, 0.02], [0.7, -0.22]], s * 0.63, secondary);
    b.bar([s * 0.2, -0.17, 1.1], [s * 0.74, -0.17, 1.0], 0.016, CARBON);
  }

  // Nose and monocoque.
  b.loft([section(2.94, 0.055, -0.15, -0.075), section(2.8, 0.09, -0.17, -0.03), section(2.25, 0.13, -0.14, 0.085), section(1.5, 0.19, -0.16, 0.19), section(0.72, 0.27, -0.2, 0.22)], paint, 7);
  // A dark panel with an accent outline down the top of the nose.
  const deck: V3[] = [[0, 0.089, 2.25], [0.062, 0.196, 1.5], [0.105, 0.226, 0.72], [-0.105, 0.226, 0.72], [-0.062, 0.196, 1.5]];
  for (let i = 1; i < 4; i++) b.tri(deck[0], deck[i], deck[i + 1], CARBON);
  for (let i = 0; i < deck.length; i++) if (i !== 2) b.bar(deck[i], deck[(i + 1) % deck.length], 0.007, accent);
  b.loft([section(0.72, 0.27, -0.2, 0.02), section(-0.55, 0.3, -0.21, 0.02)], paint, 6);
  for (const s of [-1, 1]) b.loft([section(0.72, 0.075, -0.05, 0.22, s * 0.2), section(0.2, 0.085, -0.05, 0.24, s * 0.27), section(-0.55, 0.075, -0.05, 0.25, s * 0.26)], paint, 6);

  // Sidepods: high inlet, deep undercut, then a ramp down to a narrow tail.
  for (const s of [-1, 1]) {
    b.loft([section(0.46, 0.21, 0.02, 0.18, s * 0.5, 0.55), section(0.2, 0.23, -0.06, 0.2, s * 0.5, 0.6), section(-0.35, 0.22, -0.18, 0.18, s * 0.49, 0.75),
      section(-0.95, 0.15, -0.21, 0.07, s * 0.38), section(-1.55, 0.08, -0.21, -0.05, s * 0.27)], paint, 6);
    b.loft([section(0.466, 0.165, 0.065, 0.15, s * 0.5, 0.8), section(0.45, 0.165, 0.065, 0.15, s * 0.5, 0.8)], [0.01, 0.01, 0.012]);
    // Mirrors on stalks.
    b.loft([section(0.68, 0.085, 0.265, 0.34, s * 0.56), section(0.6, 0.075, 0.27, 0.335, s * 0.56)], accent);
    b.bar([s * 0.28, 0.21, 0.58], [s * 0.54, 0.29, 0.63], 0.012, CARBON);
    b.bar([s * 0.6, 0.19, 0.4], [s * 0.57, 0.28, 0.63], 0.01, CARBON);
  }

  // Engine cover and airbox.
  b.loft([section(-0.52, 0.16, 0.0, 0.6), section(-0.75, 0.2, -0.1, 0.6), section(-1.2, 0.2, -0.18, 0.43), section(-1.7, 0.12, -0.17, 0.25), section(-2.0, 0.065, -0.12, 0.1)], paint, 7);
  b.loft([section(-0.512, 0.095, 0.43, 0.575), section(-0.53, 0.095, 0.43, 0.575)], [0.01, 0.01, 0.012]);
  for (const s of [-1, 1]) b.loft([section(-0.3, 0.07, -0.1, 0.2, s * 0.2), section(-1.0, 0.07, -0.12, 0.22, s * 0.16)], paint, 4);
  plate(b, [[-1.0, 0.45], [-1.75, 0.38], [-1.9, 0.2], [-1.5, 0.27]], 0, accent);
  b.box(0, 0.64, -0.7, 0.03, 0.09, 0.06, CARBON);
  b.box(0, 0.69, -0.7, 0.36, 0.028, 0.06, camera); // T-cam

  // Halo.
  const halo: RGB = team.livery === 'stripe' ? accent : primary;
  b.bar([0, 0.2, 0.84], [0, 0.44, 0.58], 0.026, CARBON);
  for (const s of [-1, 1]) {
    path(b, [[0, 0.44, 0.58], [s * 0.12, 0.47, 0.5], [s * 0.24, 0.47, 0.32], [s * 0.3, 0.45, 0.08], [s * 0.3, 0.4, -0.2], [s * 0.26, 0.24, -0.46]], 0.032, halo);
    path(b, [[0, 0.47, 0.58], [s * 0.12, 0.5, 0.5], [s * 0.24, 0.5, 0.32], [s * 0.3, 0.48, 0.08]], 0.008, accent);
  }
  // Driver.
  const helmet: RGB = seat === 0 ? secondary : [1, 0.82, 0.05];
  b.loft([section(-0.12, 0.07, 0.22, 0.34), section(-0.2, 0.125, 0.18, 0.42), section(-0.34, 0.13, 0.18, 0.43), section(-0.43, 0.09, 0.2, 0.38)], helmet);
  b.box(0, 0.33, -0.14, 0.17, 0.05, 0.05, CARBON);

  // Suspension: double wishbones, push/pull rods and brake duct shrouds.
  for (const [z, front] of [[1.836, true], [-1.564, false]] as const) for (const s of [-1, 1]) {
    const hub = front ? 0.66 : 0.6, inner = front ? 0.16 : 0.1;
    for (const [yi, yo] of [[0.14, 0.2], [-0.12, -0.08]]) for (const dz of [0.3, -0.28]) b.bar([s * inner, yi, z + dz], [s * hub, yo, z], 0.017, CARBON);
    b.bar([s * inner, front ? 0.16 : -0.1, z + 0.05], [s * hub, front ? -0.05 : 0.18, z], 0.02, CARBON);
    b.bar([s * inner, 0.02, z - 0.12], [s * hub, 0.04, z - 0.14], 0.012, CARBON); // track rod
    plate(b, [[z + 0.26, -0.14], [z + 0.2, 0.2], [z - 0.2, 0.2], [z - 0.26, -0.14]], s * hub, CARBON, 0.03);
  }

  // Gearbox, exhaust, crash structure, rain light and diffuser.
  b.loft([section(-1.9, 0.1, -0.13, 0.09), section(-2.3, 0.045, -0.12, 0.0)], CARBON);
  const pipe = (z: number, rad: number): V3[] => Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * Math.PI * 2) * rad, 0.15 + Math.sin((i / 12) * Math.PI * 2) * rad, z] as V3);
  b.loft([pipe(-1.8, 0.06), pipe(-2.12, 0.068)], METAL, 1, false);
  b.box(0, -0.06, -2.33, 0.085, 0.13, 0.05, CARBON);
  b.box(0, -0.06, -2.36, 0.045, 0.085, 0.012, [0.95, 0.1, 0.08]);
  b.loft([[[-0.46, -0.245, -1.75], [0.46, -0.245, -1.75], [0.46, -0.225, -1.75], [-0.46, -0.225, -1.75]], [[-0.52, -0.13, -2.18], [0.52, -0.13, -2.18], [0.52, -0.11, -2.18], [-0.52, -0.11, -2.18]]], CARBON);
  for (const x of [-0.46, -0.28, -0.12, 0.12, 0.28, 0.46]) plate(b, [[-1.8, -0.22], [-2.2, -0.12], [-2.22, -0.27]], x, CARBON, 0.01);

  // Rear wing: dished main plane, central pylons and endplates that sweep down and inwards.
  b.loft([-0.53, -0.3, -0.05, 0.05, 0.3, 0.53].map((x) => foil(x, Math.abs(x) < 0.1 ? 0.52 : 0.545 + (Math.abs(x) - 0.3) * 0.05, -1.98, 0.3, 0.07, 0.025)), paint, 2);
  for (const s of [-1, 1]) {
    b.bar([s * 0.04, 0.05, -2.0], [s * 0.04, 0.53, -2.12], 0.018, CARBON);
    const x = (y: number) => s * (y > 0.4 ? 0.555 : 0.3 + (y + 0.05) * 0.567);
    plate(b, [[-2.02, 0.4], [-1.98, 0.62], [-2.2, 0.7], [-2.45, 0.69], [-2.42, 0.4]], x, paint, 0.022);
    plate(b, [[-2.02, 0.4], [-2.42, 0.4], [-2.3, -0.05], [-2.08, -0.05]], x, CARBON, 0.022);
    b.bar([s * 0.1, -0.02, -2.15], [s * 0.34, 0.01, -2.2], 0.016, CARBON);
  }

  // Front wing: four swept elements, curled endplates and footplates. The nose pylons come with it.
  const wing = new Builder();
  const elements: [number, number, number, number, RGB | ((p: V3) => RGB)][] = [[-0.262, 2.98, 0.22, 0.015, CARBON], [-0.225, 2.82, 0.17, 0.035, paint], [-0.175, 2.7, 0.15, 0.05, paint], [-0.115, 2.6, 0.13, 0.055, accent]];
  elements.forEach(([y, z, chord, rise, col], i) => {
    for (const s of [-1, 1]) {
      // The upper elements stop either side of the nose; the main plane runs across.
      const spans = i === 0 ? [0, 0.3, 0.65, 0.94] : [0.1, 0.35, 0.65, 0.94];
      wing.loft(spans.map((x) => foil(s * x, y + (i === 0 ? x * 0.025 : x * x * 0.06), z - x * x * (0.3 - i * 0.04), chord + (i && x > 0.5 ? 0.03 : 0), rise * (0.6 + x * 0.5))), col, 3);
    }
  });
  for (const s of [-1, 1]) {
    plate(wing, [[2.74, -0.25], [2.62, -0.06], [2.38, 0.0], [2.26, -0.04], [2.32, -0.26]], (y) => s * (0.945 + Math.max(0, -0.1 - y) * 0.25), secondary, 0.022);
    wing.loft([[2.66, 0.98], [2.45, 1.02], [2.28, 1.0]].map(([z, x]) => [[s * 0.95, -0.265, z], [s * x, -0.245, z], [s * x, -0.23, z], [s * 0.95, -0.25, z]] as V3[]), CARBON);
    plate(wing, [[2.64, -0.14], [2.38, -0.07], [2.4, -0.1]], s * 0.99, accent, 0.05); // dive plane
    wing.bar([s * 0.055, -0.13, 2.82], [s * 0.07, -0.25, 2.86], 0.014, CARBON);
  }

  const flap = new Builder();
  flap.loft([-0.53, -0.25, 0, 0.25, 0.53].map((x) => foil(x, -0.012 + Math.abs(x) * 0.02, 0, 0.15, 0.02, 0.018)), secondary);

  const wheels: Record<string, Mesh> = {};
  for (const c of ['S', 'M', 'H', 'I', 'W'] as Compound[]) {
    for (const [key, width] of [['f', 0.32], ['r', 0.4]] as const) {
      const w = new Builder(), N = 24, ring = rgb(COMPOUNDS[c].colour), h = width / 2;
      const rubber: RGB = [0.09, 0.09, 0.098];
      for (let i = 0; i < N; i++) {
        const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
        const at = (x: number, rad: number, a: number): V3 => [x, Math.sin(a) * rad, Math.cos(a) * rad];
        const band = (x0: number, r0: number, x1: number, r1: number, col: RGB) => w.quad(at(x0, r0, a0), at(x1, r1, a0), at(x1, r1, a1), at(x0, r0, a1), col);
        // Rounded shoulders around a flat tread.
        band(-h + 0.045, 0.36, h - 0.045, 0.36, TYRE);
        for (const s of [-1, 1]) {
          band(s * (h - 0.045), 0.36, s * (h - 0.012), 0.346, rubber);
          band(s * (h - 0.012), 0.346, s * h, 0.315, rubber);
          band(s * h, 0.315, s * h, 0.29, TYRE);
          band(s * h, 0.29, s * h, 0.265, i % 12 === 0 || i % 12 === 11 ? TYRE : ring); // compound band in two arcs
          band(s * h, 0.265, s * h, 0.23, TYRE);
          // Wheel cover with concentric team-colour rings and a hub nut.
          band(s * h, 0.23, s * (h - 0.01), 0.2, CARBON);
          band(s * (h - 0.01), 0.2, s * (h - 0.012), 0.175, accent);
          band(s * (h - 0.012), 0.175, s * (h - 0.016), 0.13, [0.14, 0.14, 0.15]);
          band(s * (h - 0.016), 0.13, s * (h - 0.016), 0.11, primary);
          band(s * (h - 0.016), 0.11, s * (h - 0.01), 0.055, i % 4 === 0 ? METAL : CARBON);
          w.tri(at(s * (h - 0.01), 0.055, a0), at(s * (h - 0.01), 0.055, a1), [s * (h + 0.025), 0, 0], METAL);
        }
      }
      wheels[key + c] = r.mesh(w);
    }
  }
  // Steering wheel for the cockpit camera.
  const sw = new Builder();
  sw.box(0, 0, 0, 0.26, 0.15, 0.03, CARBON);
  for (const x of [-0.15, 0.15]) sw.box(x, 0, 0, 0.05, 0.2, 0.045, [0.12, 0.12, 0.13]);
  sw.box(0, 0.015, -0.018, 0.13, 0.07, 0.006, [0.05, 0.2, 0.18]);
  [[0.9, 0.2, 0.2], [0.95, 0.75, 0.1], [0.2, 0.8, 0.4], [0.2, 0.5, 0.9]].forEach((col, i) => sw.box(-0.09 + i * 0.06, -0.05, -0.02, 0.025, 0.025, 0.012, col as RGB));
  return { body: r.mesh(b), frontWing: r.mesh(wing), rearFlap: r.mesh(flap), wheels, steering: r.mesh(sw) };
}

export function buildSafetyCar(r: Renderer): Mesh {
  const b = new Builder(), body: RGB = [0.75, 0.77, 0.8];
  b.hull(-2.2, [0.9, -0.05, 0.45], 2.2, [0.85, -0.1, 0.25], body, 0, 4);
  b.hull(-1.1, [0.75, 0.4, 0.85], 0.6, [0.6, 0.35, 0.75], [0.1, 0.12, 0.15]);
  b.box(0, 0.93, -0.3, 0.9, 0.1, 0.25, [1, 0.65, 0]);
  for (const x of [-0.85, 0.85]) for (const z of [-1.4, 1.4]) b.box(x, -0.02, z, 0.3, 0.62, 0.62, TYRE);
  return r.mesh(b);
}

export interface Scene { road: Mesh; paint: Mesh; ground: Mesh; objects: Mesh; line: Mesh; startLights: V3[]; }

export function buildScene(r: Renderer, track: Track, teams: Team[]): Scene {
  const road = new Builder(), paint = new Builder(), ground = new Builder(), objects = new Builder();
  const n = track.n, step = track.length / n, rng = new Rng(hashString(track.def.id));
  const street = track.def.id === 'harbour', sandy = track.def.id === 'desert';
  const grass: RGB = sandy ? [0.62, 0.5, 0.33] : street ? [0.34, 0.35, 0.36] : [0.2, 0.37, 0.17];
  const grass2: RGB = [grass[0] * 0.92, grass[1] * 0.92, grass[2] * 0.92];
  // Spatial hash of the centre line so scenery never lands on another part of the circuit.
  const cells = new Map<string, number[]>();
  track.nodes.forEach((p, i) => { const k = `${Math.floor(p.x / 40)},${Math.floor(p.z / 40)}`; (cells.get(k) ?? cells.set(k, []).get(k)!).push(i); });
  const clear = (x: number, z: number, own: number, margin: number) => {
    const cx = Math.floor(x / 40), cz = Math.floor(z / 40);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const k of cells.get(`${cx + i},${cz + j}`) ?? []) {
      const gap = Math.min(Math.abs(k - own), n - Math.abs(k - own));
      if (gap > 20 && Math.hypot(track.nodes[k].x - x, track.nodes[k].z - z) < track.nodes[k].half + margin) return false;
    }
    return true;
  };
  const base = Math.min(...track.nodes.map((p) => p.y)) - 1.5;
  const strip = (b: Builder, i: number, d0: number, d1: number, lift: number, col: RGB) => {
    const s0 = i * step, s1 = (i + 1) * step;
    const at = (s: number, d: number): V3 => { const p = track.point(s, d); p[1] += lift; return p; };
    b.quad(at(s0, d0), at(s0, d1), at(s1, d1), at(s1, d0), col);
  };
  const wallAt = (s: number, side: number) => {
    const half = track.def.width / 2, inPit = track.inPitRange(s) && side === track.pit.side;
    return inPit ? track.pit.offset + 5 : half + (street ? 3 : 14);
  };
  for (let i = 0; i < n; i++) {
    const p = track.nodes[i], s = i * step, half = p.half, curved = Math.abs(p.curv) > 0.005;
    const shade = 0.17 + ((i * 7919) % 13) * 0.0016;
    // Asphalt in lanes, darker along the rubbered racing line.
    const lanes = 6;
    for (let k = 0; k < lanes; k++) {
      const d0 = -half + (k * 2 * half) / lanes, d1 = -half + ((k + 1) * 2 * half) / lanes;
      const rubber = Math.abs((d0 + d1) / 2 - p.line) < 1.7 ? 0.82 : 1;
      strip(road, i, d0, d1, 0, [shade * rubber, shade * rubber, (shade + 0.008) * rubber]);
    }
    for (const side of [-1, 1]) {
      strip(paint, i, side * (half - 0.35), side * (half - 0.12), 0.004, [0.9, 0.9, 0.88]);
      const inPit = track.inPitRange(s) && side === track.pit.side;
      if (curved && !inPit) strip(paint, i, side * half, side * (half + 1.2), 0.025, Math.floor(i / 2) % 2 ? [0.85, 0.12, 0.12] : [0.93, 0.93, 0.9]);
      const wall = wallAt(s, side);
      const outer = Math.abs(p.curv) > 0.008 && side !== Math.sign(p.curv);
      const col = Math.floor(i / 5) % 2 ? grass : grass2;
      if (!street && outer && !inPit) {
        strip(ground, i, side * half, side * (half + 5), -0.03, col);
        strip(ground, i, side * (half + 5), side * wall, -0.03, [0.66, 0.57, 0.4]);
      } else strip(ground, i, side * half, side * wall, -0.03, col);
      // Barriers and the land beyond them.
      const a = track.point(s, side * wall), b = track.point(s + step, side * wall);
      if (clear(a[0], a[2], i, 2)) {
        const h = street ? 1.2 : 0.9;
        objects.quad(a, b, [b[0], b[1] + h, b[2]], [a[0], a[1] + h, a[2]], Math.floor(i / 3) % 2 ? [0.72, 0.74, 0.77] : street ? [0.8, 0.14, 0.14] : [0.35, 0.37, 0.4]);
        const far = (q: V3, at: number): V3 => { const f = track.point(at, side * (wall + 35)); return clear(f[0], f[2], i, 4) ? [f[0], base, f[2]] : q; };
        ground.quad(a, b, far(b, s + step), far(a, s), grass2);
      }
    }
    // Scenery.
    if (i % 4 === 0) {
      const side = rng.next() < 0.5 ? -1 : 1, d = side * (wallAt(s, side) + rng.range(6, 30)), q = track.point(s, d);
      if (clear(q[0], q[2], i, 20) && !track.inPitRange(s)) {
        const y = (q[1] + base) / 2;
        if (street || track.def.id === 'bayfront') {
          const h = rng.range(7, 30), w = rng.range(7, 14), g = rng.range(0.3, 0.6);
          objects.box(q[0], y + h / 2, q[2], w, h, w, [g, g * 0.98, g * 1.08]);
          for (let f = 2.5; f < h - 1; f += 3) objects.box(q[0], y + f, q[2], w + 0.1, 0.9, w + 0.1, [0.16, 0.2, 0.28]);
        } else if (!sandy || rng.next() < 0.2) {
          const h = rng.range(4, 9);
          objects.box(q[0], y + 1, q[2], 0.5, 2, 0.5, [0.28, 0.19, 0.12]);
          const green: RGB = [0.1, rng.range(0.22, 0.34), 0.12];
          for (let k = 0; k < 3; k++) { const w = (h / 2) * (1 - k * 0.25); objects.hull(q[2] - w / 2, [w / 2, y + 1.6 + k * h * 0.25, y + 1.8 + k * h * 0.25], q[2] + w / 2, [w / 2, y + 1.6 + k * h * 0.25, y + 3 + k * h * 0.25], green, q[0]); }
        } else objects.hull(q[2] - 4, [5, y - 1, y], q[2] + 4, [2, y - 1, y + rng.range(1, 3)], [0.68, 0.55, 0.36], q[0]);
      }
    }
  }
  // Ground plane under everything.
  const xs = track.nodes.map((p) => p.x), zs = track.nodes.map((p) => p.z);
  const x0 = Math.min(...xs) - 600, x1 = Math.max(...xs) + 600, z0 = Math.min(...zs) - 600, z1 = Math.max(...zs) + 600;
  ground.quad([x0, base - 0.2, z0], [x0, base - 0.2, z1], [x1, base - 0.2, z1], [x1, base - 0.2, z0], grass2);
  // Start line, grid slots.
  for (let k = 0; k < 12; k++) for (let j = 0; j < 2; j++) {
    const w = track.def.width / 12, d = -track.def.width / 2 + k * w, at = (s: number, off: number): V3 => { const p = track.point(s, off); p[1] += 0.01; return p; };
    paint.quad(at(j * 0.8, d), at(j * 0.8, d + w), at(j * 0.8 + 0.8, d + w), at(j * 0.8 + 0.8, d), (k + j) % 2 ? [0.05, 0.05, 0.05] : [0.95, 0.95, 0.95]);
  }
  for (let i = 0; i < 22; i++) {
    const s = -(10 + i * 8) + 3, d = i % 2 === 0 ? 2.8 : -2.8, at = (a: number, b: number): V3 => { const p = track.point(a, b); p[1] += 0.012; return p; };
    paint.quad(at(s, d - 1.2), at(s, d + 1.2), at(s + 0.2, d + 1.2), at(s + 0.2, d - 1.2), [0.92, 0.92, 0.9]);
  }
  // Pit lane, boxes and garages in team colours.
  const lane = track.pit, span = (lane.exit - lane.entry + track.length) % track.length;
  for (let u = 0; u < span; u += 2) {
    const s0 = lane.entry + u, s1 = s0 + 2.02, at = (s: number, off: number, y: number): V3 => { const p = track.point(s, track.pitOffset(s) + off); p[1] += y; return p; };
    road.quad(at(s0, -2.8, 0.008), at(s0, 2.8, 0.008), at(s1, 2.8, 0.008), at(s1, -2.8, 0.008), [0.22, 0.22, 0.24]);
    if (u > 55 && u < span - 55) {
      const w = lane.side * (track.def.width / 2 + 2.2), a = track.point(s0, w), b = track.point(s1, w);
      objects.quad(a, b, [b[0], b[1] + 1, b[2]], [a[0], a[1] + 1, a[2]], [0.82, 0.83, 0.85]);
    }
  }
  lane.boxes.forEach((s, i) => {
    const team = teams[i % teams.length], col = rgb(team.primary), second = rgb(team.secondary);
    const at = (ds: number, off: number, y: number): V3 => { const p = track.point(s + ds, lane.side * (lane.offset + off)); p[1] += y; return p; };
    paint.quad(at(-4, -2, 0.02), at(-4, 2, 0.02), at(4, 2, 0.02), at(4, -2, 0.02), [col[0] * 0.5, col[1] * 0.5, col[2] * 0.5]);
    objects.quad(at(-7, 8, 0), at(7, 8, 0), at(7, 8, 5), at(-7, 8, 5), col);
    objects.quad(at(-5, 7.95, 0), at(5, 7.95, 0), at(5, 7.95, 3), at(-5, 7.95, 3), [0.09, 0.09, 0.1]);
    objects.quad(at(-7, 7.9, 3.6), at(7, 7.9, 3.6), at(7, 7.9, 4.2), at(-7, 7.9, 4.2), second);
    objects.quad(at(-7, 6, 5), at(7, 6, 5), at(7, 14, 5), at(-7, 14, 5), [0.25, 0.26, 0.28]);
  });
  // Grandstand opposite the pits, and the start gantry.
  const away = -lane.side;
  for (let s = -80; s < 80; s += 20) {
    for (let tier = 0; tier < 5; tier++) {
      const at = (ds: number, off: number, y: number): V3 => { const p = track.point(s + ds, away * (track.def.width / 2 + (street ? 6 : 17) + off)); p[1] += y; return p; };
      objects.quad(at(0, tier * 1.6, 1 + tier), at(18, tier * 1.6, 1 + tier), at(18, tier * 1.6 + 1.6, 1.4 + tier), at(0, tier * 1.6 + 1.6, 1.4 + tier), [0.3, 0.31, 0.34]);
      objects.quad(at(0, tier * 1.6, -0.5), at(18, tier * 1.6, -0.5), at(18, tier * 1.6, 1 + tier), at(0, tier * 1.6, 1 + tier), tier % 2 ? [0.24, 0.25, 0.28] : [0.2, 0.21, 0.24]);
      if (tier === 4) objects.quad(at(0, 8, -0.5), at(18, 8, -0.5), at(18, 8, 9), at(0, 8, 9), [0.17, 0.18, 0.2]);
      for (let k = 0; k < 24; k++) {
        const q = at(rng.range(0.5, 17.5), tier * 1.6 + 0.6, 1.7 + tier);
        objects.box(q[0], q[1], q[2], 0.45, 0.6, 0.45, rgb(teams[rng.int(teams.length)].primary));
      }
    }
  }
  const startLights: V3[] = [];
  const left = track.point(4, track.def.width / 2 + 1), right = track.point(4, -track.def.width / 2 - 1);
  for (const p of [left, right]) objects.bar(p, [p[0], p[1] + 6.5, p[2]], 0.18, [0.2, 0.21, 0.23]);
  objects.bar([left[0], left[1] + 6.3, left[2]], [right[0], right[1] + 6.3, right[2]], 0.25, [0.2, 0.21, 0.23]);
  for (let i = 0; i < 5; i++) { const p = track.point(3.6, 3.2 - i * 1.6); p[1] += 5.7; startLights.push(p); }
  // Racing line, coloured by how hard the corner ahead is.
  const line = new Builder();
  for (let i = 0; i < n; i += 2) {
    const p = track.nodes[i], slower = track.nodes[(i + 15) % n].vmax < p.vmax - 6 || p.vmax < 40;
    strip(line, i, p.line - 0.18, p.line + 0.18, 0.04, slower ? [0.95, 0.3, 0.2] : [0.25, 0.85, 0.5]);
  }
  return { road: r.mesh(road), paint: r.mesh(paint), ground: r.mesh(ground), objects: r.mesh(objects), line: r.mesh(line), startLights };
}

export function buildMarkers(r: Renderer) {
  const lamp = new Builder(); lamp.box(0, 0, 0, 0.55, 0.55, 0.3, [1, 0.08, 0.05]);
  const off = new Builder(); off.box(0, 0, 0, 0.55, 0.55, 0.3, [0.12, 0.03, 0.03]);
  const shadow = new Builder(); shadow.quad([-1, 0, -2.7], [-1, 0, 2.8], [1, 0, 2.8], [1, 0, -2.7], [0, 0, 0]);
  return { lamp: r.mesh(lamp), lampOff: r.mesh(off), shadow: r.mesh(shadow) };
}
