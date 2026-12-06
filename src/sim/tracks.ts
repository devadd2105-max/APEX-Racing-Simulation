import { clamp, lerp, wrap, loopDiff, hashString, Rng, type V3 } from './math.ts';

/** Control point: x, z (metres), elevation. All circuits are original layouts. */
export interface TrackDef {
  id: string; name: string; country: string; points: [number, number, number?][];
  width: number; laps: number; character: string; rainChance: number; temp: number;
}
export const TRACKS: TrackDef[] = [
  { id: 'harbour', name: 'Lantern Harbour', country: 'Fictional coast city', width: 11, laps: 38, rainChance: 0.25, temp: 29, character: 'Tight street circuit with close walls',
    points: [[0,0],[260,0],[500,0],[600,70],[560,170],[620,280],[560,380],[420,360],[330,430],[190,420],[150,320],[20,300],[-90,390],[-230,360],[-270,230],[-190,140],[-250,40],[-160,0]] },
  { id: 'altura', name: 'Altura Ridge', country: 'Highlands', width: 13, laps: 40, rainChance: 0.35, temp: 18, character: 'Climbing and falling mountain circuit',
    points: [[0,0,0],[350,0,2],[700,10,8],[880,120,18],[850,300,28],[660,330,24],[560,450,30],[640,600,36],[500,720,30],[280,640,20],[250,470,14],[60,420,16],[-120,520,12],[-300,420,6],[-330,200,2],[-230,30,0]] },
  { id: 'velocita', name: 'Parco Velocita', country: 'Parkland', width: 13.5, laps: 36, rainChance: 0.2, temp: 26, character: 'Long straights and heavy braking',
    points: [[0,0],[500,0],[1000,0],[1120,60],[1100,150],[1180,230],[1150,400],[980,470],[500,420],[380,500],[260,430],[-250,470],[-420,380],[-460,180],[-380,40],[-220,0]] },
  { id: 'marshfield', name: 'Marshfield', country: 'Airfield', width: 15, laps: 34, rainChance: 0.45, temp: 17, character: 'Fast sweeping corners that load the tyres',
    points: [[0,0],[400,-20],[650,40],[760,200],[660,330],[760,470],[900,560],[820,720],[560,700],[420,560],[240,600],[80,730],[-160,700],[-220,520],[-80,400],[-260,300],[-340,120],[-200,0]] },
  { id: 'kaminari', name: 'Kaminari', country: 'Forest hills', width: 12.5, laps: 36, rainChance: 0.5, temp: 21, character: 'Flowing esses and a hairpin',
    points: [[0,0,0],[300,0,0],[470,90,4],[430,230,8],[550,330,12],[500,460,14],[620,570,12],[560,700,10],[380,690,8],[330,540,10],[180,480,12],[-40,600,14],[-250,560,10],[-250,420,8],[-80,320,6],[-110,190,4],[-290,140,2],[-270,20,0],[-150,0,0]] },
  { id: 'desert', name: 'Qamar Dunes', country: 'Desert', width: 14, laps: 36, rainChance: 0.03, temp: 38, character: 'Stop-start under floodlight heat',
    points: [[0,0],[420,0],[800,0],[860,110],[760,180],[470,170],[420,260],[520,360],[780,370],[830,500],[700,580],[100,560],[40,440],[150,340],[100,230],[-180,260],[-300,160],[-240,20],[-140,0]] },
  { id: 'lakeside', name: 'Sankt Oriel', country: 'Alpine lake', width: 13, laps: 42, rainChance: 0.4, temp: 22, character: 'Short lap, big elevation',
    points: [[0,0,0],[330,0,6],[620,40,22],[650,170,30],[520,220,26],[300,180,18],[210,280,20],[330,370,26],[560,380,24],[580,500,16],[420,560,12],[-20,500,6],[-180,360,3],[-220,120,0],[-140,10,0]] },
  { id: 'bayfront', name: 'Meridian Bayfront', country: 'Waterfront', width: 12, laps: 38, rainChance: 0.55, temp: 31, character: 'Humid, bumpy, many 90 degree turns',
    points: [[0,0],[300,0],[500,0],[540,50],[540,180],[600,230],[780,240],[820,300],[790,420],[700,440],[420,420],[370,470],[360,580],[300,620],[100,610],[60,540],[60,360],[10,320],[-200,310],[-250,250],[-240,60],[-190,0]] },
  { id: 'pampas', name: 'Rio Cobre', country: 'Plateau', width: 14, laps: 40, rainChance: 0.45, temp: 24, character: 'Anti-clockwise with a long climb to the line',
    points: [[0,0,12],[-300,0,6],[-480,80,0],[-420,200,0],[-200,190,2],[-60,300,3],[-200,420,4],[-420,430,5],[-460,560,6],[-300,640,8],[200,600,10],[330,480,8],[200,380,9],[220,250,11],[430,180,13],[440,40,14],[300,0,14]] },
  { id: 'nordkapp', name: 'Fjellring', country: 'Northern forest', width: 12, laps: 30, rainChance: 0.6, temp: 12, character: 'Longest lap, fast and unforgiving',
    points: [[0,0,0],[450,0,4],[800,80,14],[900,300,22],[760,440,16],[900,620,24],[1050,820,30],[900,980,26],[620,920,18],[500,720,22],[300,700,24],[220,880,28],[0,960,20],[-250,880,14],[-300,660,18],[-100,520,12],[-150,360,8],[-380,300,6],[-420,100,2],[-250,0,0]] },
];

export type Surface = 'asphalt' | 'kerb' | 'grass' | 'gravel' | 'pit';
export interface TrackNode { x: number; y: number; z: number; tx: number; tz: number; nx: number; nz: number; curv: number; bank: number; slope: number; half: number; line: number; lineK: number; vmax: number; }
export interface TrackSample {
  s: number; d: number; index: number; height: number; normal: V3; surface: Surface; half: number; wall: number; tx: number; tz: number;
}
export interface Ground { sample(x: number, z: number, hint: number, out: TrackSample): TrackSample; }
export const newSample = (): TrackSample => ({ s: 0, d: 0, index: -1, height: 0, normal: [0, 1, 0], surface: 'asphalt', half: 50, wall: 1e9, tx: 0, tz: 1 });

/** Infinite flat plane used by physics tests; slope tilts it about the x axis. */
export function flatGround(slope = 0): Ground {
  const t = Math.tan(slope), l = Math.hypot(t, 1);
  return { sample: (x, z, _h, o) => { o.height = z * t; o.normal = [0, 1 / l, -t / l]; o.surface = 'asphalt'; o.half = 1e6; o.wall = 1e9; o.d = x; o.s = z; o.index = 0; o.tx = 0; o.tz = 1; return o; } };
}

export interface PitLane { entry: number; exit: number; side: 1 | -1; offset: number; boxes: number[]; limit: number; }

const SPACING = 2;
function catmull(p0: number, p1: number, p2: number, p3: number, t: number, t0: number, t1: number, t2: number, t3: number) {
  const a1 = lerp(p0, p1, (t - t0) / (t1 - t0)), a2 = lerp(p1, p2, (t - t1) / (t2 - t1)), a3 = lerp(p2, p3, (t - t2) / (t3 - t2));
  const b1 = lerp(a1, a2, (t - t0) / (t2 - t0)), b2 = lerp(a2, a3, (t - t1) / (t3 - t1));
  return lerp(b1, b2, (t - t1) / (t2 - t1));
}

export class Track implements Ground {
  def: TrackDef; nodes: TrackNode[] = []; length = 0; pit!: PitLane;
  corners: { s: number; dir: number }[] = [];
  straights: [number, number][] = [];
  constructor(def: TrackDef) {
    this.def = def;
    this.build();
    this.buildRacingLine();
    this.buildPit();
    this.buildFeatures();
  }
  get n() { return this.nodes.length; }
  private build() {
    const P = this.def.points, m = P.length, dense: [number, number, number][] = [];
    for (let i = 0; i < m; i++) {
      const c = [P[(i + m - 1) % m], P[i], P[(i + 1) % m], P[(i + 2) % m]];
      const t = [0];
      for (let k = 1; k < 4; k++) t.push(t[k - 1] + Math.sqrt(Math.hypot(c[k][0] - c[k - 1][0], c[k][1] - c[k - 1][1])));
      for (let j = 0; j < 40; j++) {
        const u = lerp(t[1], t[2], j / 40);
        const at = (a: number) => catmull(c[0][a] ?? 0, c[1][a] ?? 0, c[2][a] ?? 0, c[3][a] ?? 0, u, t[0], t[1], t[2], t[3]);
        dense.push([at(0), at(1), at(2)]);
      }
    }
    const cum = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1], b = dense[i % dense.length];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.length = cum[dense.length];
    const count = Math.round(this.length / SPACING), step = this.length / count;
    let k = 0;
    const pts: V3[] = [];
    for (let i = 0; i < count; i++) {
      const s = i * step;
      while (cum[k + 1] < s) k++;
      const a = dense[k], b = dense[(k + 1) % dense.length], u = (s - cum[k]) / (cum[k + 1] - cum[k] || 1);
      pts.push([lerp(a[0], b[0], u), lerp(a[2], b[2], u), lerp(a[1], b[1], u)]);
    }
    const heading = pts.map((_, i) => { const a = pts[(i + count - 1) % count], b = pts[(i + 1) % count]; return Math.atan2(b[0] - a[0], b[2] - a[2]); });
    const rawCurv = heading.map((_, i) => loopDiff(heading[(i + 1) % count], heading[(i + count - 1) % count], Math.PI * 2) / (2 * step));
    this.nodes = pts.map((p, i) => {
      let curv = 0;
      for (let j = -3; j <= 3; j++) curv += rawCurv[(i + j + count) % count] / 7;
      const tx = Math.sin(heading[i]), tz = Math.cos(heading[i]);
      return { x: p[0], y: p[1], z: p[2], tx, tz, nx: tz, nz: -tx, curv, bank: clamp(curv * 3.5, -0.07, 0.07),
        slope: (pts[(i + 1) % count][1] - pts[(i + count - 1) % count][1]) / (2 * step), half: this.def.width / 2, line: 0, lineK: 0, vmax: 90 };
    });
  }
  /** Relaxes lateral offsets towards the minimum-curvature path inside the track edges. */
  private buildRacingLine() {
    const N = this.nodes, n = N.length;
    const off = new Float64Array(n);
    for (const stride of [16, 8, 4, 2, 1]) {
      for (let it = 0; it < 120; it++) {
        for (let i = 0; i < n; i++) {
          const a = N[(i - stride + n) % n], b = N[(i + stride) % n], c = N[i];
          const ax = a.x + a.nx * off[(i - stride + n) % n], az = a.z + a.nz * off[(i - stride + n) % n];
          const bx = b.x + b.nx * off[(i + stride) % n], bz = b.z + b.nz * off[(i + stride) % n];
          const target = ((ax + bx) / 2 - c.x) * c.nx + ((az + bz) / 2 - c.z) * c.nz;
          const lim = c.half - 1.4;
          off[i] = clamp(off[i] + (target - off[i]) * 0.8, -lim, lim);
        }
      }
    }
    N.forEach((p, i) => (p.line = off[i]));
    // Cornering speed limit from the curvature of the line itself (reference grip, with downforce).
    const stride = 4;
    for (let i = 0; i < n; i++) {
      const q = (j: number) => { const c = N[(j + n) % n]; return [c.x + c.nx * c.line, c.z + c.nz * c.line]; };
      const a = q(i - stride), b = q(i), c = q(i + stride);
      const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      const k = (2 * area) / (ab * bc * ca || 1);
      N[i].lineK = k;
      const mu = 1.5, aeroK = (0.5 * 1.2 * 3.6) / 830;
      const den = k - mu * aeroK;
      N[i].vmax = den <= 1e-5 ? 100 : Math.min(100, Math.sqrt((mu * 9.81) / den));
    }
  }
  private buildPit() {
    // The longest low-curvature run containing the start line hosts the pit lane.
    const n = this.n, step = this.length / n;
    let back = 0, fwd = 0;
    while (back < 220 / step && Math.abs(this.nodes[(n - back - 1) % n].curv) < 0.006) back++;
    while (fwd < 220 / step && Math.abs(this.nodes[fwd].curv) < 0.006) fwd++;
    const entry = wrap(-back * step, this.length), exit = wrap(fwd * step, this.length);
    const span = wrap(exit - entry, this.length);
    // Pit lane goes on the outside of the loop.
    let turn = 0;
    for (const p of this.nodes) turn += p.curv;
    const side: 1 | -1 = turn > 0 ? -1 : 1;
    const boxes = Array.from({ length: 11 }, (_, i) => wrap(entry + span * 0.22 + (span * 0.56 * i) / 10, this.length));
    this.pit = { entry, exit, side, offset: this.def.width / 2 + 7, boxes, limit: 80 / 3.6 };
  }
  private buildFeatures() {
    const n = this.n, step = this.length / n;
    for (let i = 0; i < n; i++) {
      const c = Math.abs(this.nodes[i].curv);
      if (c > 0.012 && c >= Math.abs(this.nodes[(i + n - 1) % n].curv) && c >= Math.abs(this.nodes[(i + 1) % n].curv)) {
        const s = i * step, last = this.corners[this.corners.length - 1];
        if (!last || s - last.s > 60) this.corners.push({ s, dir: Math.sign(this.nodes[i].curv) });
      }
    }
    // Active-aero zones: stretches where the line needs no real cornering for at least 180 m.
    let start = -1;
    for (let i = 0; i <= n; i++) {
      const open = i < n && this.nodes[i].vmax > 95;
      if (open && start < 0) start = i;
      if (!open && start >= 0) { if ((i - start) * step > 180) this.straights.push([start * step + 20, i * step - 30]); start = -1; }
    }
  }
  nodeAt(s: number): TrackNode { return this.nodes[Math.floor(wrap(s, this.length) / (this.length / this.n)) % this.n]; }
  /** World position at distance s and lateral offset d (positive = left of travel). */
  point(s: number, d: number): V3 {
    const step = this.length / this.n, u = wrap(s, this.length) / step, i = Math.floor(u) % this.n, t = u - Math.floor(u);
    const a = this.nodes[i], b = this.nodes[(i + 1) % this.n];
    return [lerp(a.x + a.nx * d, b.x + b.nx * d, t), lerp(a.y + d * a.bank * -1, b.y + d * b.bank * -1, t), lerp(a.z + a.nz * d, b.z + b.nz * d, t)];
  }
  heading(s: number) { const p = this.nodeAt(s); return Math.atan2(p.tx, p.tz); }
  inPitRange(s: number) { return wrap(s - this.pit.entry, this.length) <= wrap(this.pit.exit - this.pit.entry, this.length); }
  /** Lateral centre of the pit lane at s, blending in from the track edge. */
  pitOffset(s: number): number {
    const u = wrap(s - this.pit.entry, this.length), span = wrap(this.pit.exit - this.pit.entry, this.length);
    if (u > span) return 0;
    const ramp = clamp(Math.min(u, span - u) / 50, 0, 1);
    return this.pit.side * lerp(this.def.width / 2 - 1.5, this.pit.offset, ramp);
  }
  nearest(x: number, z: number, hint: number): number {
    const N = this.nodes, n = N.length;
    const dist = (i: number) => (N[i].x - x) ** 2 + (N[i].z - z) ** 2;
    let best = hint, bd = hint >= 0 ? dist(hint) : Infinity;
    if (hint >= 0) {
      for (let k = -8; k <= 8; k++) { const i = (hint + k + n) % n, v = dist(i); if (v < bd) { bd = v; best = i; } }
      if (bd < 900) return best;
    }
    for (let i = 0; i < n; i++) { const v = dist(i); if (v < bd) { bd = v; best = i; } }
    return best;
  }
  sample(x: number, z: number, hint: number, o: TrackSample): TrackSample {
    const i = this.nearest(x, z, hint), p = this.nodes[i], n = this.n, step = this.length / n;
    const along = clamp((x - p.x) * p.tx + (z - p.z) * p.tz, -step, step);
    const d = (x - p.x) * p.nx + (z - p.z) * p.nz;
    o.index = i; o.s = wrap(i * step + along, this.length); o.d = d; o.half = p.half; o.tx = p.tx; o.tz = p.tz;
    const dc = clamp(d, -p.half - 6, p.half + 6);
    o.height = p.y + p.slope * along - dc * p.bank;
    const nx = -p.slope * p.tx + p.bank * p.nx, nz = -p.slope * p.tz + p.bank * p.nz, l = Math.hypot(nx, 1, nz);
    o.normal[0] = nx / l; o.normal[1] = 1 / l; o.normal[2] = nz / l;
    const ad = Math.abs(d), inPit = this.inPitRange(o.s);
    o.surface = 'asphalt';
    if (ad > p.half) {
      const outside = Math.sign(d) !== Math.sign(p.curv);
      if (ad < p.half + 1.2 && Math.abs(p.curv) > 0.005) { o.surface = 'kerb'; o.height += 0.018 * (0.5 + 0.5 * Math.cos(o.s * 6.3)); }
      else if (ad > p.half + 5 && outside && Math.abs(p.curv) > 0.008) o.surface = 'gravel';
      else o.surface = 'grass';
    }
    o.wall = p.half + (this.def.id === 'harbour' ? 3 : 14);
    if (inPit && Math.sign(d) === this.pit.side) {
      o.wall = this.pit.offset + 5;
      if (ad > p.half - 1 && Math.abs(d - this.pitOffset(o.s)) < 3.5) o.surface = 'pit';
    }
    return o;
  }
}
const cache = new Map<string, Track>();
export function getTrack(id: string): Track {
  let t = cache.get(id);
  if (!t) cache.set(id, (t = new Track(TRACKS.find((d) => d.id === id) ?? TRACKS[0])));
  return t;
}
/** Registers a user-made circuit from the editor so every system can load it by id. */
export function registerTrack(def: TrackDef): Track {
  const t = new Track(def);
  const i = TRACKS.findIndex((x) => x.id === def.id);
  if (i >= 0) TRACKS[i] = def; else TRACKS.push(def);
  cache.set(def.id, t);
  return t;
}
export const trackSeed = (id: string) => new Rng(hashString(id));
