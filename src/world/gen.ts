// Procedural world generation: terrain height field, road network, checkpoints,
// ramps, boost pads, shortcuts and validation. Pure data — no rendering here.
import { Biome, BIOMES, BIOME_ORDER, BiomeId, Surface } from './biomes';
import { Noise2D, RNG, clamp, hashString, lerp, smoothstep } from './rng';

export interface RoadSample {
  x: number; y: number; z: number;
  tx: number; tz: number;      // unit tangent (xz)
  s: number;                   // arc length along branch
  w: number;                   // half width
  surface: Surface;
  bridge: number;              // 0..1 bridge weight
  tunnel: boolean;
  tun?: number;                // smoothed tunnel weight 0..1 (set by buildGrid)
  grade: number;
  bank: number;                // banking slope (height change per metre to the right)
}

export interface Road {
  id: number;
  kind: 'main' | 'shortcut';
  samples: RoadSample[];
  length: number;
  joinA: number; joinB: number;   // for shortcuts: main-road sample indices they connect
}

export interface Ramp { x: number; y: number; z: number; dx: number; dz: number; len: number; width: number; height: number; }
export interface Pad { x: number; y: number; z: number; dx: number; dz: number; }
export interface Checkpoint { x: number; y: number; z: number; dx: number; dz: number; halfWidth: number; s: number; sampleIndex: number; }

export type Weather = 'clear' | 'sunset' | 'night' | 'rain' | 'fog' | 'snow';
export const WEATHERS: Weather[] = ['clear', 'sunset', 'night', 'rain', 'fog', 'snow'];
export type PropType = 'cone' | 'barrel' | 'wall' | 'house' | 'tree' | 'rock' | 'boulder';
export interface Prop { type: PropType; x: number; y: number; z: number; rot: number; }
export interface Mover { x: number; y: number; z: number; ax: number; az: number; amp: number; period: number; phase: number; r: number; }

export interface NearestRoad {
  found: boolean;
  road: number;
  seg: number;
  t: number;
  dist: number;     // unsigned lateral distance
  side: number;     // signed lateral offset
  y: number; w: number; bridge: number; tunnel: boolean; surface: Surface;
  s: number;
  tx: number; tz: number;
  bank: number;
  tun: number;
}

export interface GroundHit { h: number; nx: number; ny: number; nz: number; surface: Surface; onRoad: boolean; water: boolean; }

const SAMPLE_SPACING = 4;
export const PLAY_HALF = 900;         // play area half-size (m)
export const WORLD_HALF = 3200;       // visual terrain extent

/** A player-made track from the Track Builder. Coordinates are world metres (x, z). */
export interface TrackDef {
  v: 1;
  name: string;
  biome: BiomeId;
  terrain: string;                       // terrain seed (shape of hills, rivers, forests)
  points: [number, number][];            // road control points, start -> finish
  ramps: [number, number, number][];     // x, z, big (0/1)
  pads: [number, number][];              // boost pads
  surface?: Surface;                     // road surface override
  width?: number;                        // road half-width override
  weather?: Weather;
  banking?: boolean;                     // bank the corners
  props?: [PropType, number, number, number][];            // type, x, z, rotation
  branches?: [number, number, number, number, number, number][]; // split route: from (x,z) to (x,z) via (x,z)
}

export const TRACK_MIN_LENGTH = 300;
export const TRACK_BOUNDS = PLAY_HALF * 0.9;

export interface WorldOptions { seed: string; biome?: BiomeId; track?: TrackDef; hard?: boolean; weather?: Weather; }

export class World {
  readonly seedStr: string;
  readonly seed: number;
  readonly biome: Biome;
  readonly noise: Noise2D;
  readonly noise2: Noise2D;
  roads: Road[] = [];
  checkpoints: Checkpoint[] = [];
  ramps: Ramp[] = [];
  pads: Pad[] = [];
  patches: { road: number; a: number; b: number; surface: Surface }[] = [];
  attempts = 0;
  validation: string[] = [];

  // layout parameters
  private riverAngle = 0; private riverOffset = 0; private riverAmp = 0;
  private hasRiver = true;
  private lakes: { x: number; z: number; r: number; d: number }[] = [];
  private coastDir = { x: 1, z: 0 };
  private mountainDir = 0;

  // road lookup grid
  private gridCell = 24;
  private gridN = 0;
  private gridOrigin = 0;
  private grid: Int32Array[] = [];
  private segRoad: number[] = [];
  private segIdx: number[] = [];
  private maxInfluence = 34;

  /** set when built from a TrackDef */
  readonly track: TrackDef | null;
  readonly hard: boolean;
  weather: Weather = 'clear';
  /** grip multiplier from weather (wet / snowy roads) */
  weatherGrip = 1;
  coins: { x: number; y: number; z: number }[] = [];
  props: Prop[] = [];
  movers: Mover[] = [];
  crossPoints: { x: number; z: number; r: number }[] = [];
  /** problems that make a custom track undrivable (empty when fine) */
  trackErrors: string[] = [];

  constructor(opts: WorldOptions) {
    this.seedStr = opts.seed;
    this.track = opts.track ?? null;
    this.hard = !!opts.hard;
    // custom tracks take their landscape from the terrain seed so editing points never reshapes the land
    this.seed = hashString(this.track ? 'terrain:' + this.track.terrain : opts.seed);
    const r0 = new RNG(this.seed);
    const biomeId = this.track?.biome ?? opts.biome ?? BIOME_ORDER[Math.floor(r0.next() * BIOME_ORDER.length)];
    this.biome = BIOMES[biomeId];
    this.noise = new Noise2D(this.seed ^ 0x1234);
    this.noise2 = new Noise2D(this.seed ^ 0xabcdef);
    this.weather = opts.weather ?? this.track?.weather ?? this.pickWeather();
    this.weatherGrip = this.weather === 'rain' ? 0.82 : this.weather === 'snow' ? 0.78 : 1;
    if (this.track) this.generateTrack(this.track); else this.generate();
    this.placeCoins();
  }

  private pickWeather(): Weather {
    const r = new RNG(this.seed ^ 0x3ea7).next();
    const table: [Weather, number][] = this.biome.id === 'snow' ? [['clear', 0.4], ['snow', 0.35], ['fog', 0.15], ['night', 0.1]]
      : this.biome.id === 'desert' ? [['clear', 0.55], ['sunset', 0.3], ['night', 0.15]]
      : [['clear', 0.45], ['sunset', 0.15], ['rain', 0.15], ['fog', 0.12], ['night', 0.13]];
    let acc = 0;
    for (const [w, p] of table) { acc += p; if (r < acc) return w; }
    return 'clear';
  }

  /** Target times (ms) for medals, estimated from the route's corners. */
  medalTimes(): { author: number; gold: number; silver: number; bronze: number } {
    const s = this.roads[0]?.samples;
    if (!s) return { author: 0, gold: 0, silver: 0, bronze: 0 };
    const end = this.checkpoints.length ? this.checkpoints[this.checkpoints.length - 1].sampleIndex : s.length - 1;
    let t = 2.5;
    for (let i = 6; i < end; i++) {
      const a = s[Math.max(0, i - 6)], c = s[Math.min(s.length - 1, i + 18)];
      const curv = 1 - (a.tx * c.tx + a.tz * c.tz);
      const v = (curv > 0.4 ? 15 : curv > 0.15 ? 20.5 : curv > 0.05 ? 26.5 : 32) * (0.9 + 0.1 * this.weatherGrip);
      t += SAMPLE_SPACING / v;
    }
    const author = Math.round(t * 1000 * 0.93);
    return { author, gold: Math.round(author * 1.07), silver: Math.round(author * 1.22), bronze: Math.round(author * 1.45) };
  }

  /** Hidden collectibles: above jumps, on shortcuts and off the racing line. */
  private placeCoins() {
    this.coins = [];
    const main = this.roads[0];
    if (!main) return;
    const rng = new RNG(this.seed ^ 0xc0115);
    const ms = main.samples;
    for (const r of this.ramps) {
      if (this.coins.length >= 4) break;
      this.coins.push({ x: r.x + r.dx * (r.len + 11), y: r.y + r.height + 2.6, z: r.z + r.dz * (r.len + 11) });
    }
    for (const rd of this.roads) if (rd.kind === 'shortcut') { const q = rd.samples[Math.floor(rd.samples.length * 0.72)]; this.coins.push({ x: q.x, y: q.y + 1.3, z: q.z }); }
    let tries = 0;
    while (this.coins.length < 10 && tries++ < 300 && ms.length > 50) {
      const i = rng.int(20, ms.length - 20), q = ms[i];
      if (q.bridge > 0.2 || q.tunnel) continue;
      const sd = rng.chance(0.5) ? 1 : -1, off = q.w + rng.range(10, 26);
      const x = q.x - q.tz * sd * off, z = q.z + q.tx * sd * off;
      const h = this.height(x, z);
      if (h < this.biome.waterLevel + 0.5 || Math.abs(h - q.y) > 6) continue;
      if (this.coins.some(c => Math.hypot(c.x - x, c.z - z) < 60)) continue;
      this.coins.push({ x, y: h + 1.3, z });
    }
  }

  get hasRoad() { return this.roads.length > 0; }

  // ---------------------------------------------------------------- terrain
  baseHeight(x: number, z: number): number {
    const b = this.biome, n = this.noise;
    const d = Math.sqrt(x * x + z * z);
    let h = b.hill * (n.fbm(x / 520, z / 520, 5) * 0.9 + (n.ridged(x / 300 + 11, z / 300 - 7, 4) - 0.45) * 0.55);
    // gentle valley floor near the centre of play area keeps routes drivable
    const core = smoothstep(PLAY_HALF * 1.0, PLAY_HALF * 0.35, d);
    h *= lerp(1, 0.8, core);
    h += b.hill * 0.42 + 6; // keep most land above the water table

    // enormous outer mountains
    const ang = Math.atan2(z, x);
    const ringStart = PLAY_HALF * (0.95 + 0.25 * this.noise2.noise(Math.cos(ang) * 2 + 5, Math.sin(ang) * 2));
    let m = smoothstep(ringStart, ringStart + 900, d);
    if (b.coast) {
      const side = (x * this.coastDir.x + z * this.coastDir.z) / (d + 1e-3);
      m *= smoothstep(0.3, -0.4, side);
    }
    const ridges = 0.35 + 0.85 * n.ridged(x / 800 + 3, z / 800 + 9, 6);
    h += b.mountain * m * ridges;
    // a few closer foothill peaks
    h += b.mountain * 0.35 * smoothstep(PLAY_HALF * 0.6, PLAY_HALF * 1.1, d) * Math.max(0, n.ridged(x / 380 - 4, z / 380 + 2, 4) - 0.55) * 2.2;

    if (b.id === 'desert') {
      // mesas: terrace the land
      const step = 13;
      const tq = Math.floor(h / step) * step;
      const f = (h - tq) / step;
      h = lerp(h, tq + step * smoothstep(0.35, 0.65, f), 0.75);
    }
    if (b.id === 'highland') {
      h += 18 * Math.max(0, n.ridged(x / 160, z / 160, 3) - 0.6) * 3;
    }

    // coast: land falls into the sea
    if (b.coast) {
      const side = x * this.coastDir.x + z * this.coastDir.z;
      const s = smoothstep(PLAY_HALF * 0.55, PLAY_HALF * 1.15, side + 90 * this.noise2.noise(x / 400, z / 400));
      h = lerp(h, b.waterLevel - 26, s);
    }

    // river
    if (this.hasRiver) {
      const ca = Math.cos(this.riverAngle), sa = Math.sin(this.riverAngle);
      const u = x * ca + z * sa, v = -x * sa + z * ca;
      const vc = this.riverOffset + this.riverAmp * this.noise2.fbm(u / 650, 3.3, 3);
      const dv = Math.abs(v - vc);
      const k = 1 - smoothstep(12, 60, dv);
      if (k > 0) h = lerp(h, Math.min(h, b.waterLevel - 5), k * smoothstep(PLAY_HALF * 2.2, PLAY_HALF * 1.4, d));
    }
    for (const L of this.lakes) {
      const dl = Math.hypot(x - L.x, z - L.z);
      const k = 1 - smoothstep(L.r * 0.45, L.r, dl + 18 * this.noise2.noise(x / 60, z / 60));
      if (k > 0) h = lerp(h, Math.min(h, b.waterLevel - L.d), k);
    }
    return h;
  }

  /** Terrain height including road carving. visual=true sinks the road bed slightly. */
  height(x: number, z: number, visual = false): number {
    let h = this.baseHeight(x, z);
    // Shortcuts are carved first and the main road over them: each step is continuous, so
    // junctions blend smoothly instead of snapping from one road's height to the other's.
    if (this.nearShortcut(x, z)) {
      const ns = this.nearestRoad(x, z, this.maxInfluence, this._nrS, undefined, 2);
      if (ns.found) h = this.carve(h, ns, visual);
    }
    return this.carveMain(h, x, z, visual);
  }

  /**
   * Shape the ground to the main road. Where two separate stretches are in reach (hairpins, overpasses)
   * both contribute by closeness, so the surface never jumps as "the nearest one" changes.
   * Leaves the nearest stretch in _nrM for callers.
   */
  private carveMain(b: number, x: number, z: number, visual: boolean): number {
    const A = this._nrM, B = this._nrB;
    A.found = B.found = false;
    const gi = Math.floor((x - this.gridOrigin) / this.gridCell), gj = Math.floor((z - this.gridOrigin) / this.gridCell);
    if (gi < 0 || gj < 0 || gi >= this.gridN || gj >= this.gridN) return b;
    const list = this.grid[gj * this.gridN + gi];
    if (!list) return b;
    const sm = this.roads[0].samples;
    let bestA = this.maxInfluence, bestB = this.maxInfluence;
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < list.length; k++) {
        const seg = list[k];
        if (this.segRoad[seg] !== 0) continue;
        const i = this.segIdx[seg], p = sm[i], q = sm[i + 1];
        if (pass === 1 && Math.abs(p.s - A.s) < 30) continue; // same stretch as A (tight hairpins still count as two)
        const dx = q.x - p.x, dz = q.z - p.z;
        let t = ((x - p.x) * dx + (z - p.z) * dz) / (dx * dx + dz * dz);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = x - p.x - dx * t, ez = z - p.z - dz * t, d = Math.sqrt(ex * ex + ez * ez);
        if (pass === 0 ? d < bestA : d < bestB) {
          if (pass === 0) { bestA = d; this.fillNearest(A, i, t, d, ex, ez); } else { bestB = d; this.fillNearest(B, i, t, d, ex, ez); }
        }
      }
      if (!A.found) return b;
    }
    const tA = this.carveWeight(A, visual), tB = B.found ? this.carveWeight(B, visual) : 0;
    const gA = this.carveTarget(b, A, visual);
    if (tB <= 0) return lerp(b, gA, tA);
    // an overpass hardly shapes the ground when another stretch runs beneath it
    const wA = (tA * (1 - 0.97 * A.bridge)) / Math.pow(A.dist * A.dist + 1, 2), wB = (tB * (1 - 0.97 * B.bridge)) / Math.pow(B.dist * B.dist + 1, 2);
    const g = wA + wB > 0 ? (gA * wA + this.carveTarget(b, B, visual) * wB) / (wA + wB) : gA;
    return lerp(b, g, 1 - (1 - tA) * (1 - tB));
  }

  private fillNearest(out: NearestRoad, i: number, t: number, d: number, ex: number, ez: number) {
    const a = this.roads[0].samples[i], c = this.roads[0].samples[i + 1];
    const tx = a.tx + (c.tx - a.tx) * t, tz = a.tz + (c.tz - a.tz) * t, l = Math.hypot(tx, tz) || 1;
    out.found = true; out.road = 0; out.seg = i; out.t = t; out.dist = d;
    out.tx = tx / l; out.tz = tz / l;
    out.side = ex * -out.tz + ez * out.tx;
    out.y = a.y + (c.y - a.y) * t; out.w = a.w + (c.w - a.w) * t;
    out.bridge = a.bridge + (c.bridge - a.bridge) * t;
    out.tunnel = a.tunnel && c.tunnel;
    out.tun = (a.tun ?? 0) + ((c.tun ?? 0) - (a.tun ?? 0)) * t;
    out.surface = t < 0.5 ? a.surface : c.surface;
    out.s = a.s + (c.s - a.s) * t;
    out.bank = a.bank + (c.bank - a.bank) * t;
  }

  private nearShortcut(x: number, z: number): boolean {
    const gi = Math.floor((x - this.gridOrigin) / this.gridCell), gj = Math.floor((z - this.gridOrigin) / this.gridCell);
    return gi >= 0 && gj >= 0 && gi < this.gridN && gj < this.gridN && this.cellShort[gj * this.gridN + gi] === 1;
  }
  private cellShort = new Uint8Array(0);

  /** How strongly a road shapes the ground at a point (1 = fully, 0 = not at all). */
  private carveWeight(nr: NearestRoad, visual: boolean): number {
    const shortcut = this.roads[nr.road].kind === 'shortcut';
    const inner = nr.w + (visual ? lerp(shortcut ? 3 : 1.8, 5.5, nr.tun) : 1.8);
    const fall = shortcut ? 12 : lerp(17, 9, nr.tun);
    return 1 - smoothstep(inner, inner + fall, nr.dist);
  }

  carve(b: number, nr: NearestRoad, visual: boolean): number {
    const t = this.carveWeight(nr, visual);
    return t <= 0 ? b : lerp(b, this.carveTarget(b, nr, visual), t);
  }

  /** Height a road wants the ground to be at: its own surface, or the gap below a bridge. */
  private carveTarget(b: number, nr: NearestRoad, visual: boolean): number {
    let target = nr.y + clamp(nr.side, -nr.w, nr.w) * nr.bank - (visual ? 0.22 : 0);
    if (nr.bridge > 0) {
      const under = Math.min(b, nr.y - 2.5);
      target = lerp(target, under, smoothstep(0.15, 0.85, nr.bridge));
    }
    return target;
  }

  // ---------------------------------------------------------------- queries
  private _nr: NearestRoad = { found: false, road: 0, seg: 0, t: 0, dist: 0, side: 0, y: 0, w: 0, bridge: 0, tunnel: false, surface: 'asphalt', s: 0, tx: 1, tz: 0, bank: 0, tun: 0 };

  /**
   * Nearest road segment. With y given (an object's height) overlapping roads at a crossing are
   * resolved by height; without it the lower, non-bridge road wins (used for terrain shaping).
   */
  nearestRoad(x: number, z: number, maxDist: number, out: NearestRoad = this._nr, y?: number, kind: 0 | 1 | 2 = 0): NearestRoad {
    out.found = false;
    const gi = Math.floor((x - this.gridOrigin) / this.gridCell), gj = Math.floor((z - this.gridOrigin) / this.gridCell);
    if (gi < 0 || gj < 0 || gi >= this.gridN || gj >= this.gridN) return out;
    const list = this.grid[gj * this.gridN + gi];
    if (!list) return out;
    let best = Infinity;
    for (let k = 0; k < list.length; k++) {
      const seg = list[k];
      const ri = this.segRoad[seg];
      if (kind === 1 ? ri !== 0 : kind === 2 && ri === 0) continue; // 1 = main road only, 2 = shortcuts only
      const road = this.roads[ri];
      const i = this.segIdx[seg];
      const a = road.samples[i], c = road.samples[i + 1];
      const dx = c.x - a.x, dz = c.z - a.z;
      const L2 = dx * dx + dz * dz;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / L2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = a.x + dx * t, pz = a.z + dz * t;
      const ex = x - px, ez = z - pz;
      const d = Math.sqrt(ex * ex + ez * ez);
      // prefer the road that we are "inside" when roads overlap at junctions
      const w = lerp(a.w, c.w, t);
      if (d >= maxDist) continue;
      const segY = a.y + (c.y - a.y) * t;
      const br = a.bridge + (c.bridge - a.bridge) * t;
      const score = d - w + (y === undefined ? (br > 0.5 && this.crossPoints.length ? 6 : 0) : Math.abs(y - segY) * 0.8);
      {
        if (out.found && score >= best) continue;
        best = score;
        out.found = true;
        out.road = this.segRoad[seg]; out.seg = i; out.t = t; out.dist = d;
        const tx = a.tx + (c.tx - a.tx) * t, tz = a.tz + (c.tz - a.tz) * t;
        const tl = Math.hypot(tx, tz) || 1;
        out.tx = tx / tl; out.tz = tz / tl;
        out.side = ex * (-out.tz) + ez * out.tx; // right-hand normal (-tz, tx)
        out.y = a.y + (c.y - a.y) * t;
        out.w = w;
        out.bridge = a.bridge + (c.bridge - a.bridge) * t;
        out.tunnel = a.tunnel && c.tunnel;
        out.surface = t < 0.5 ? a.surface : c.surface;
        out.s = a.s + (c.s - a.s) * t;
        out.bank = a.bank + (c.bank - a.bank) * t;
        out.tun = (a.tun ?? 0) + ((c.tun ?? 0) - (a.tun ?? 0)) * t;
      }
    }
    return out;
  }

  private _gh: GroundHit = { h: 0, nx: 0, ny: 1, nz: 0, surface: 'grass', onRoad: false, water: false };
  private _nr2: NearestRoad = { ...this._nr };

  private _nrM: NearestRoad = { ...this._nr };
  private _nrB: NearestRoad = { ...this._nr };
  private _nrS: NearestRoad = { ...this._nr };
  private _nrG: NearestRoad = { ...this._nr };

  /** Ground surface under (x,z) for an object currently at height y. Skip the normal when only the height is needed. */
  ground(x: number, z: number, y: number, out: GroundHit = this._gh, wantNormal = true): GroundHit {
    // the main-road lookup made by height() can be reused unless roads overlap (overpasses)
    let h = this.height(x, z);
    out.onRoad = false;
    out.water = false;
    let deck = false;
    let onRamp = false;
    let nr = this.crossPoints.length ? this.nearestRoad(x, z, this.maxInfluence, this._nr2, y, 1) : Object.assign(this._nr2, this._nrM);
    if (nr.found && nr.dist < nr.w + (nr.bridge > 0.3 ? 1.1 : 0.6) && y > nr.y - 3) {
      const roadH = nr.y + clamp(nr.side, -nr.w, nr.w) * nr.bank;
      h = roadH; deck = true;
      out.onRoad = true;
    } else if (this.nearShortcut(x, z)) {
      const ns = this.nearestRoad(x, z, this.maxInfluence, this._nrG, y, 2);
      if (ns.found && ns.dist < ns.w + 0.6 && y > ns.y - 3) {
        out.onRoad = true;
        nr = ns;
        // trails follow the blended ground; only their bridges need a deck
        if (ns.bridge > 0.3) { h = Math.max(h, ns.y); deck = true; }
      }
    }
    if (wantNormal) {
      if (deck) {
        const g = this.roads[nr.road].samples[nr.seg].grade, kb = nr.bank;
        const gx = nr.tx * g - nr.tz * kb, gz = nr.tz * g + nr.tx * kb;
        const len = Math.sqrt(1 + gx * gx + gz * gz);
        out.nx = -gx / len; out.ny = 1 / len; out.nz = -gz / len;
      } else {
        const e = 0.7;
        const nx = this.height(x - e, z) - this.height(x + e, z), nz = this.height(x, z - e) - this.height(x, z + e);
        const l = Math.sqrt(nx * nx + 4 * e * e + nz * nz);
        out.nx = nx / l; out.ny = (2 * e) / l; out.nz = nz / l;
      }
    } else { out.nx = 0; out.ny = 1; out.nz = 0; }
    // ramps
    for (const r of this.ramps) {
      const lx = x - r.x, lz = z - r.z;
      const a = lx * r.dx + lz * r.dz;
      if (a < 0 || a > r.len) continue;
      const bb = lx * -r.dz + lz * r.dx;
      if (Math.abs(bb) > r.width / 2) continue;
      const f = a / r.len;
      const rh = r.y + r.height * Math.pow(f, 1.35);
      if (rh > h && y > rh - 1.6) {
        h = rh;
        const slope = r.height * 1.35 * Math.pow(Math.max(f, 0.02), 0.35) / r.len;
        const l = Math.sqrt(1 + slope * slope);
        out.nx = -r.dx * slope / l; out.ny = 1 / l; out.nz = -r.dz * slope / l;
        out.onRoad = true; onRamp = true;
      }
    }
    out.h = h;
    out.surface = onRamp ? 'asphalt' : out.onRoad ? this.surfaceOnRoad(nr) : this.offroadSurface(h, out.ny);
    if (h < this.biome.waterLevel - 0.3 && !out.onRoad) out.water = true;
    return out;
  }

  surfaceOnRoad(nr: NearestRoad): Surface {
    for (const p of this.patches) {
      if (p.road === nr.road && nr.seg >= p.a && nr.seg <= p.b) return p.surface;
    }
    return nr.surface;
  }

  offroadSurface(h: number, ny: number): Surface {
    const b = this.biome;
    if (ny < 0.72) return 'rock';
    if (h > 120) return b.peakSurface;
    if (h < b.waterLevel + 2.2) return b.id === 'snow' ? 'snow' : 'sand';
    return b.offroad;
  }

  // ---------------------------------------------------------------- generation
  private generate() {
    for (let attempt = 0; attempt < 40; attempt++) {
      this.attempts = attempt + 1;
      const rng = new RNG(this.seed + attempt * 7919);
      this.validation = [];
      if (this.tryGenerate(rng)) return;
    }
    // fall back to the last attempt even if imperfect (should never happen)
    console.warn('World generation fell back after attempts', this.validation);
  }

  /** river, coast direction and lake count — the landscape around the route */
  private setupLandscape(rng: RNG) {
    const b = this.biome;
    this.roads = []; this.ramps = []; this.pads = []; this.checkpoints = []; this.patches = []; this.lakes = [];
    this.riverAngle = rng.range(0, Math.PI);
    this.riverOffset = rng.range(-250, 250);
    this.riverAmp = rng.range(120, 260);
    this.hasRiver = b.id !== 'desert' || rng.chance(0.4);
    const ca = rng.range(0, Math.PI * 2);
    this.coastDir = { x: Math.cos(ca), z: Math.sin(ca) };
    const nLakes = b.id === 'desert' ? rng.int(0, 1) : rng.int(2, 4);
    return { ca, nLakes };
  }

  private placeLakes(rng: RNG, n: number, path: { x: number; z: number }[]) {
    for (let i = 0, tries = 0; i < n && tries < 60; tries++) {
      const L = { x: rng.range(-PLAY_HALF * 0.85, PLAY_HALF * 0.85), z: rng.range(-PLAY_HALF * 0.85, PLAY_HALF * 0.85), r: rng.range(80, 170), d: rng.range(4, 9) };
      let ok = true;
      for (let k = 0; k < path.length; k += 3) if (Math.hypot(path[k].x - L.x, path[k].z - L.z) < L.r + 25) { ok = false; break; }
      if (ok) { this.lakes.push(L); i++; }
    }
  }

  /** Smooth road path through a track's control points (also used by the editor preview). */
  static trackPath(points: [number, number][]): { x: number; z: number }[] | null {
    if (points.length < 2) return null;
    const pts = points.map(([x, z]) => ({ x: clamp(x, -TRACK_BOUNDS, TRACK_BOUNDS), z: clamp(z, -TRACK_BOUNDS, TRACK_BOUNDS) }));
    return catmull(pts, SAMPLE_SPACING);
  }

  /** Build the world for a player-made track: one attempt, problems reported in trackErrors. */
  private generateTrack(t: TrackDef) {
    const rng = new RNG(this.seed);
    const { nLakes } = this.setupLandscape(rng);
    this.attempts = 1;
    const path = World.trackPath(t.points);
    if (!path || path.length < 4) {
      this.placeLakes(rng, nLakes, []);
      this.buildGrid();
      this.trackErrors = ['Place at least 2 points to make a road'];
      return;
    }
    this.placeLakes(rng, nLakes, path);
    const b = this.biome;
    const main = this.buildRoad(0, 'main', path, t.width ?? 5.6, t.surface ?? b.roadSurface, 0.16, 10, undefined, false)!;
    this.roads.push(main);
    this.buildGrid();
    const errs: string[] = [];
    if (main.length < TRACK_MIN_LENGTH) errs.push(`Track is ${Math.round(main.length)} m — make it at least ${TRACK_MIN_LENGTH} m long`);
    const ms = main.samples;
    // where the road meets itself at an angle the later part becomes an overpass;
    // running alongside itself is not allowed
    const avoid: number[] = [];
    let tooClose = false;
    for (let i = 0; i < ms.length; i += 2) {
      for (let k = i + 30; k < ms.length; k += 2) {
        if (Math.hypot(ms[i].x - ms[k].x, ms[i].z - ms[k].z) >= ms[i].w + ms[k].w + 4) continue;
        const cos = Math.abs(ms[i].tx * ms[k].tx + ms[i].tz * ms[k].tz);
        if (cos > 0.82) { tooClose = true; continue; }
        if (this.crossPoints.some(c => Math.hypot(c.x - ms[k].x, c.z - ms[k].z) < 30)) continue;
        this.raiseOverpass(ms, i, k);
        avoid.push(i, k);
        this.crossPoints.push({ x: ms[k].x, z: ms[k].z, r: ms[k].w * 2 + 8 });
      }
    }
    if (tooClose) errs.push('Parts of the road run alongside each other — spread them apart or cross at an angle');
    if (t.banking) {
      const raw = ms.map((_, i) => { const a = ms[Math.max(0, i - 3)], c = ms[Math.min(ms.length - 1, i + 3)]; return clamp(-(a.tx * c.tz - a.tz * c.tx) * 0.9, -0.2, 0.2); });
      ms.forEach((q, i) => { let acc = 0, n = 0; for (let k = -4; k <= 4; k++) { const j = i + k; if (j >= 0 && j < ms.length) { acc += raw[j]; n++; } } q.bank = q.bridge > 0.5 ? 0 : acc / n; });
    }
    this.buildGrid();
    // player-designed split routes
    for (const br of t.branches ?? []) this.addBranch(br);
    this.buildGrid();
    if (ms[0].y < b.waterLevel + 1) errs.push('The start is under water — move the first point onto land');
    this.trackErrors = errs;

    // checkpoints spread evenly, away from overpasses and split routes
    const blocked = (i: number) => avoid.some(a => Math.abs(a - i) < 14) || this.roads.some(r => r.kind === 'shortcut' && i >= r.joinA - 3 && i <= r.joinB + 3);
    const nCP = clamp(Math.round(main.length / 260), 2, 9);
    for (let k = 1; k <= nCP; k++) {
      let i = Math.round((k / (nCP + 1)) * (ms.length - 1));
      for (let tries = 0; blocked(i) && tries < 200; tries++) i += tries % 2 ? tries : -tries;
      if (i < 12 || i > ms.length - 10 || blocked(i)) continue;
      if (this.checkpoints.some(c => Math.abs(c.sampleIndex - i) < 12)) continue;
      const q = ms[i];
      this.checkpoints.push({ x: q.x, y: q.y, z: q.z, dx: q.tx, dz: q.tz, halfWidth: q.w + 1, s: q.s, sampleIndex: i });
    }
    this.checkpoints.sort((p1, p2) => p1.s - p2.s);
    const fi = Math.max(8, ms.length - 4), fin = ms[fi];
    this.checkpoints.push({ x: fin.x, y: fin.y, z: fin.z, dx: fin.tx, dz: fin.tz, halfWidth: fin.w + 1, s: fin.s, sampleIndex: fi });

    // scenery props and moving boulders
    for (const [type, x, z, rot] of t.props ?? []) {
      if (type === 'boulder') {
        const nr = this.nearestRoad(x, z, 30, { ...this._nr });
        if (!nr.found) continue;
        const q = this.roads[nr.road].samples[nr.seg];
        this.movers.push({ x: q.x, y: q.y, z: q.z, ax: -q.tz, az: q.tx, amp: q.w + 2.5, period: 3.2 + (this.movers.length % 3) * 0.6, phase: this.movers.length * 1.7, r: 1.7 });
      } else {
        this.props.push({ type, x, y: this.height(x, z), z, rot });
      }
    }

    // player-placed ramps and pads snap onto the road
    const snap = (x: number, z: number) => {
      const nr = this.nearestRoad(x, z, 30, { ...this._nr });
      return nr.found ? ms[clamp(Math.round(nr.seg + nr.t), 0, ms.length - 1)] : null;
    };
    for (const [x, z, big] of t.ramps) {
      const q = snap(x, z); if (!q) continue;
      this.ramps.push({ x: q.x, y: q.y, z: q.z, dx: q.tx, dz: q.tz, len: big ? 9 : 6.5, width: big ? 7 : 6, height: big ? 2.6 : 1.5 });
    }
    for (const [x, z] of t.pads) {
      const q = snap(x, z); if (!q) continue;
      this.pads.push({ x: q.x, y: q.y, z: q.z, dx: q.tx, dz: q.tz });
    }
  }

  /** Lift the later crossing section k at least 8 m above section i, with ramps either side. */
  private raiseOverpass(ms: RoadSample[], i: number, k: number) {
    const need = ms[i].y + 8 - ms[k].y;
    const span = 10;
    if (need > 0) {
      const L = Math.ceil(need / 0.13 / SAMPLE_SPACING) + span;
      for (let j = Math.max(0, k - L); j <= Math.min(ms.length - 1, k + L); j++) {
        const dj = Math.abs(j - k);
        const f = dj <= span ? 1 : smoothstep(L, span, dj);
        ms[j].y += need * f;
      }
    }
    for (let j = Math.max(0, k - span - 3); j <= Math.min(ms.length - 1, k + span + 3); j++) {
      const dj = Math.abs(j - k);
      ms[j].bridge = Math.max(ms[j].bridge, dj <= span ? 1 : 1 - (dj - span) / 3);
      ms[j].tunnel = false;
    }
    for (let j = 1; j < ms.length - 1; j++) ms[j].grade = (ms[j + 1].y - ms[j - 1].y) / (2 * SAMPLE_SPACING);
  }

  /** A player-drawn alternative route joining two points of the main road. */
  private addBranch([ax, az, bx, bz, mx, mz]: [number, number, number, number, number, number]) {
    const main = this.roads[0];
    const s = main.samples;
    const idx = (x: number, z: number) => { let bi = -1, bd = 40; s.forEach((q, i) => { const d = Math.hypot(q.x - x, q.z - z); if (d < bd) { bd = d; bi = i; } }); return bi; };
    let ia = idx(ax, az), ib = idx(bx, bz);
    if (ia < 0 || ib < 0) return;
    if (ia > ib) [ia, ib] = [ib, ia];
    if (ib - ia < 15 || ia < 8 || ib > s.length - 8) return;
    const A = s[ia], B = s[ib];
    const dl = Math.hypot(B.x - A.x, B.z - A.z) || 1;
    const path = connector(A, B, { x: mx, z: mz, tx: (B.x - A.x) / dl, tz: (B.z - A.z) / dl });
    if (!path) return;
    if (path.length < 8) return;
    const road = this.buildRoad(this.roads.length, 'shortcut', path, 4.4, main.samples[0].surface, 0.3, 6, [A.y, B.y], false);
    if (!road) return;
    this.settleOnMain(road);
    road.joinA = ia; road.joinB = ib;
    this.roads.push(road);
  }

  private tryGenerate(rng: RNG): boolean {
    const b = this.biome;
    const { ca, nLakes } = this.setupLandscape(rng);

    // ---- main route through serpentine waypoints
    const rot = b.coast ? ca + Math.PI / 2 + rng.range(-0.25, 0.25) : rng.range(0, Math.PI * 2);
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const nW = this.hard ? rng.int(8, 10) : rng.int(6, 8);
    const pts: { x: number; z: number }[] = [];
    let sign = rng.chance(0.5) ? 1 : -1;
    const ext = PLAY_HALF * (this.hard ? 0.8 : 0.72);
    for (let i = 0; i < nW; i++) {
      const f = i / (nW - 1);
      const u = lerp(-ext, ext, f) + rng.range(-40, 40);
      let v = sign * rng.range(0.12, 0.55) * ext;
      if (i === 0 || i === nW - 1) v *= 0.5;
      sign = -sign;
      if (rng.chance(0.2)) sign = -sign; // occasional S-bend instead of hairpin
      const cx = b.coast ? -this.coastDir.x * 110 : 0, cz = b.coast ? -this.coastDir.z * 110 : 0;
      pts.push({ x: u * cr - v * sr + cx, z: u * sr + v * cr + cz });
    }
    // add mid-control perturbation points for winding
    const ctrl: { x: number; z: number }[] = [];
    for (let i = 0; i < pts.length; i++) {
      ctrl.push(pts[i]);
      if (i < pts.length - 1) {
        const a = pts[i], c = pts[i + 1];
        const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2;
        const dx = c.x - a.x, dz = c.z - a.z;
        const L = Math.hypot(dx, dz);
        const off = rng.range(-0.22, 0.22) * L;
        ctrl.push({ x: mx + (-dz / L) * off, z: mz + (dx / L) * off });
      }
    }
    const path = catmull(ctrl, SAMPLE_SPACING);
    if (!path) { this.validation.push('degenerate path'); return false; }
    // lakes are placed beside the route, never on it (the river may cross it: that's a bridge)
    this.placeLakes(rng, nLakes, path);
    const length = (path.length - 1) * SAMPLE_SPACING;
    if (this.hard ? (length < 2600 || length > 4800) : (length < 1500 || length > 3400)) { this.validation.push(`length ${length.toFixed(0)}`); return false; }
    // bounds
    for (const p of path) if (Math.abs(p.x) > PLAY_HALF * 0.95 || Math.abs(p.z) > PLAY_HALF * 0.95) { this.validation.push('out of bounds'); return false; }

    const main = this.buildRoad(0, 'main', path, this.hard ? 4.8 : 5.6, b.roadSurface, this.hard ? 0.17 : 0.14, 12);
    if (!main) return false;
    this.roads.push(main);
    if (!this.checkSelfIntersection(main)) { this.validation.push('self intersection'); return false; }
    // reject routes that are mostly under water/bridges or tunnels
    let bridgeLen = 0, tunnelLen = 0;
    for (const s of main.samples) { if (s.bridge > 0.5) bridgeLen++; if (s.tunnel) tunnelLen++; }
    if (bridgeLen > main.samples.length * 0.25 || tunnelLen > main.samples.length * 0.2) { this.validation.push('too many bridges/tunnels'); return false; }
    this.buildGrid();

    // ---- shortcuts
    this.makeShortcuts();
    this.buildGrid();

    // ---- checkpoints, avoiding shortcut spans (shortcuts must not skip a checkpoint)
    const ms = main.samples;
    const nCP = clamp(Math.round(main.length / 300), 5, 9);
    const blocked = (i: number) => this.roads.some(r => r.kind === 'shortcut' && i >= r.joinA - 3 && i <= r.joinB + 3);
    for (let k = 1; k <= nCP; k++) {
      let i = Math.round((k / (nCP + 1)) * (ms.length - 1));
      let tries = 0;
      while (blocked(i) && tries < 400) { i += (tries % 2 ? 1 : -1) * tries; tries++; i = clamp(i, 5, ms.length - 6); }
      if (blocked(i)) continue;
      const s = ms[i];
      if (this.checkpoints.some(c => Math.abs(c.sampleIndex - i) < 15)) continue;
      this.checkpoints.push({ x: s.x, y: s.y, z: s.z, dx: s.tx, dz: s.tz, halfWidth: s.w + 1, s: s.s, sampleIndex: i });
    }
    this.checkpoints.sort((a, c) => a.s - c.s);
    // finish line as final checkpoint
    const fin = ms[ms.length - 4];
    this.checkpoints.push({ x: fin.x, y: fin.y, z: fin.z, dx: fin.tx, dz: fin.tz, halfWidth: fin.w + 1, s: fin.s, sampleIndex: ms.length - 4 });

    // ---- ramps and boost pads on straight, gentle sections
    this.placeFeatures(rng);

    // ---- surface patches (ice on snow roads, mud in forests...)
    if (b.patch) {
      const n = rng.int(1, 3);
      for (let k = 0; k < n; k++) {
        const a = rng.int(40, ms.length - 60);
        const len = rng.int(8, 16);
        if (this.ramps.some(r => r.y && Math.abs(this.sampleIndexAt(r.x, r.z) - a) < len + 6)) continue;
        this.patches.push({ road: 0, a, b: a + len, surface: b.patch });
      }
    }
    return this.validate();
  }

  private sampleIndexAt(x: number, z: number): number {
    const nr = this.nearestRoad(x, z, 30);
    return nr.found && nr.road === 0 ? nr.seg : -999;
  }

  private buildRoad(id: number, kind: 'main' | 'shortcut', path: { x: number; z: number }[], w: number, surface: Surface, maxGrade: number, smoothWin: number, endY?: [number, number], strict = true): Road | null {
    const n = path.length;
    const samples: RoadSample[] = [];
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) raw[i] = this.baseHeight(path[i].x, path[i].z);
    // smooth heights
    let y = boxSmooth(raw, smoothWin);
    y = boxSmooth(y, Math.round(smoothWin / 2));
    const minY = this.biome.waterLevel + 2.2;
    for (let i = 0; i < n; i++) y[i] = Math.max(y[i], minY);
    if (endY) {
      // blend to join heights
      const bl = Math.min(12, Math.floor(n / 3));
      for (let i = 0; i < n; i++) {
        const fa = 1 - smoothstep(0, bl, i), fb = smoothstep(n - 1 - bl, n - 1, i);
        y[i] = lerp(y[i], endY[0], fa);
        y[i] = lerp(y[i], endY[1], fb);
      }
    } else {
      // flat start/finish
      for (let i = 0; i < 10; i++) y[i] = y[10];
    }
    // grade limit forward + backward
    const g = maxGrade * SAMPLE_SPACING;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < n; i++) y[i] = clamp(y[i], y[i - 1] - g, y[i - 1] + g);
      for (let i = n - 2; i >= 0; i--) y[i] = clamp(y[i], y[i + 1] - g, y[i + 1] + g);
    }
    if (endY) {
      // both ends are fixed to the main road: stay within the grade limit of each, then smooth
      for (let i = 0; i < n; i++) {
        const lo = Math.max(endY[0] - g * i, endY[1] - g * (n - 1 - i)), hi = Math.min(endY[0] + g * i, endY[1] + g * (n - 1 - i));
        if (lo > hi && strict) { this.validation.push('shortcut too steep'); return null; }
        y[i] = lo > hi ? lerp(endY[0], endY[1], i / (n - 1)) : clamp(y[i], lo, hi);
      }
      for (let it = 0; it < 8; it++) for (let i = 1; i < n - 1; i++) y[i] = (y[i - 1] + 2 * y[i] + y[i + 1]) / 4;
    }
    for (let i = 0; i < n; i++) {
      const p0 = path[Math.max(0, i - 1)], p1 = path[Math.min(n - 1, i + 1)];
      let tx = p1.x - p0.x, tz = p1.z - p0.z;
      const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const ya = y[Math.max(0, i - 1)], yb = y[Math.min(n - 1, i + 1)];
      const grade = (yb - ya) / (tl || 1);
      samples.push({ x: path[i].x, y: y[i], z: path[i].z, tx, tz, s: i * SAMPLE_SPACING, w, surface, bridge: 0, tunnel: false, grade, bank: 0 });
    }
    // bridges & tunnels
    const br = new Float32Array(n), tu = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const s = samples[i];
      const bh = Math.min(this.baseHeight(s.x, s.z), this.baseHeight(s.x - s.tz * w, s.z + s.tx * w), this.baseHeight(s.x + s.tz * w, s.z - s.tx * w));
      br[i] = (bh < s.y - 8 || bh < this.biome.waterLevel + 0.3) ? 1 : 0;
      tu[i] = kind === 'main' && this.baseHeight(s.x, s.z) > s.y + 11 ? 1 : 0;
    }
    // dilate & smooth bridge weights
    const brd = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = 0; for (let k = -3; k <= 3; k++) m = Math.max(m, br[clamp(i + k, 0, n - 1)]); brd[i] = m; }
    const brs = boxSmooth(brd, 3);
    // tunnels: keep runs of length >= 8
    let run = 0;
    for (let i = 0; i <= n; i++) {
      if (i < n && tu[i]) { run++; continue; }
      if (run > 0 && run < 8) for (let k = i - run; k < i; k++) tu[k] = 0;
      run = 0;
    }
    for (let i = 0; i < n; i++) { samples[i].bridge = brs[i]; samples[i].tunnel = !!tu[i] && brs[i] < 0.01; }
    // grade validation
    if (strict) for (const s of samples) if (Math.abs(s.grade) > maxGrade * 1.25 + 0.01) { this.validation.push(`grade ${s.grade.toFixed(2)} on ${kind}`); return null; }
    return { id, kind, samples, length: (n - 1) * SAMPLE_SPACING, joinA: -1, joinB: -1 };
  }

  private checkSelfIntersection(r: Road): boolean {
    const s = r.samples;
    for (let i = 0; i < s.length; i += 2) {
      for (let k = i + 30; k < s.length; k += 2) {
        const d = Math.hypot(s[i].x - s[k].x, s[i].z - s[k].z);
        if (d < s[i].w + s[k].w + 18) return false;
      }
    }
    return true;
  }

  private makeShortcuts() {
    // own random stream, so shortcut choices never disturb the rest of the map
    const rng = new RNG((this.seed ^ 0x5c07a1) + this.attempts * 7919);
    const s = this.roads[0].samples;
    const open = (i: number) => { for (let k = i - 12; k <= i + 12; k++) if (!s[k] || s[k].bridge > 0.05 || s[k].tunnel) return false; return true; };
    const cands: { a: number; b: number; gain: number }[] = [];
    for (let a = 24; a < s.length - 60; a += 3) {
      if (!open(a)) continue;
      for (let bb = a + 40; bb < Math.min(s.length - 20, a + 200); bb += 3) {
        const dx = s[bb].x - s[a].x, dz = s[bb].z - s[a].z, d = Math.hypot(dx, dz), arc = (bb - a) * SAMPLE_SPACING;
        if (d < 70 || d > 300 || d > arc * 0.55) continue;
        // leave and rejoin roughly in the direction of travel
        if ((s[a].tx * dx + s[a].tz * dz) / d < 0.1 || (s[bb].tx * dx + s[bb].tz * dz) / d < 0.1) continue;
        cands.push({ a, b: bb, gain: arc - d });
      }
    }
    cands.sort((p, q) => q.gain - p.gain);
    let made = 0;
    for (const c of cands) {
      if (made >= 2) break;
      if (this.roads.some(r => r.kind === 'shortcut' && !(c.b < r.joinA - 25 || c.a > r.joinB + 25))) continue;
      if (!open(c.b)) continue;
      const A = s[c.a], B = s[c.b];
      const path = connector(A, B);
      if (!path || path.length < 14 || minRadius(path) < 17) continue;
      if ((path.length - 1) > (c.b - c.a) * 0.72) continue;
      // must stay clear of the rest of the main road
      let clear = true;
      for (let i = 10; i < path.length - 10 && clear; i++) {
        for (let k = 0; k < s.length; k += 2) {
          if (Math.abs(k - c.a) < 16 || Math.abs(k - c.b) < 16) continue;
          if (Math.hypot(path[i].x - s[k].x, path[i].z - s[k].z) < 20) { clear = false; break; }
        }
      }
      if (!clear) continue;
      const road = this.buildRoad(this.roads.length, 'shortcut', path, 4, 'dirt', 0.2, 8, [A.y, B.y]);
      if (!road || road.samples.some(q => q.bridge > 0.05)) continue; // trails have no bridges
      this.settleOnMain(road);
      if (road.samples.some(q => Math.abs(q.grade) > 0.26)) continue;
      road.joinA = c.a; road.joinB = c.b;
      this.roads.push(road);
      made++;
      // a small jump where the trail is straight and not climbing
      const rs = road.samples;
      for (let m = Math.floor(rs.length * 0.3); m < rs.length * 0.6 && m + 18 < rs.length - 14; m++) {
        const q = rs[m];
        let ok = true;
        for (let k = m - 4; k <= m + 17 && ok; k++) if (rs[k].tx * q.tx + rs[k].tz * q.tz < 0.985 || Math.abs(rs[k].grade - q.grade) > 0.06) ok = false;
        if (!ok || q.grade > 0.06 || rng.chance(0.3)) continue;
        this.ramps.push({ x: q.x, y: q.y, z: q.z, dx: q.tx, dz: q.tz, len: 8, width: 6.5, height: 1.2 });
        break;
      }
    }
  }

  /** Match a side road's heights to the blended ground beside the main road, so joins are flush. */
  private settleOnMain(road: Road) {
    const nr = { ...this._nr };
    const rs = road.samples;
    for (const q of rs) {
      this.nearestRoad(q.x, q.z, this.maxInfluence, nr, undefined, 1);
      if (nr.found) q.y = lerp(q.y, nr.y + clamp(nr.side, -nr.w, nr.w) * nr.bank, this.carveWeight(nr, false));
    }
    rs.forEach((q, i) => {
      const a = rs[Math.max(0, i - 1)], c = rs[Math.min(rs.length - 1, i + 1)];
      q.grade = (c.y - a.y) / (Math.hypot(c.x - a.x, c.z - a.z) || 1);
    });
  }

  private placeFeatures(rng: RNG) {
    const s = this.roads[0].samples;
    const curv = (i: number) => {
      const a = s[Math.max(0, i - 6)], c = s[Math.min(s.length - 1, i + 6)];
      return 1 - (a.tx * c.tx + a.tz * c.tz);
    };
    const straightAhead = (i: number, n: number) => {
      for (let k = i; k < Math.min(s.length - 1, i + n); k++) {
        if (curv(k) > 0.02) return false;
        if (s[k].bridge > 0.05 || s[k].tunnel) return false;
      }
      return true;
    };
    const used: number[] = [];
    const nearUsed = (i: number, gap: number) => used.some(u => Math.abs(u - i) < gap) || this.checkpoints.some(c => Math.abs(c.sampleIndex - i) < 6);
    // ramps: need straight landing zone of ~70m, not uphill steeply
    let ramps = 0;
    const target = this.hard ? rng.int(4, 6) : rng.int(2, 4);
    for (let tries = 0; tries < 300 && ramps < target; tries++) {
      const i = rng.int(25, s.length - 40);
      if (nearUsed(i, 30)) continue;
      if (!straightAhead(i - 4, 22)) continue;
      if (s[i + 12].y - s[i].y > 2.5) continue; // landing shouldn't be much higher
      if (this.roads.some(r => r.kind === 'shortcut' && i >= r.joinA - 6 && i <= r.joinA + 6)) continue;
      const q = s[i];
      const big = rng.chance(0.35);
      this.ramps.push({ x: q.x, y: q.y, z: q.z, dx: q.tx, dz: q.tz, len: big ? 9 : 6.5, width: big ? 7 : 6, height: big ? 2.6 : 1.5 });
      used.push(i); ramps++;
    }
    // boost pads: before climbs or on straights
    let pads = 0;
    const padTarget = rng.int(3, 5);
    for (let tries = 0; tries < 300 && pads < padTarget; tries++) {
      const i = rng.int(20, s.length - 30);
      if (nearUsed(i, 20)) continue;
      if (!straightAhead(i - 2, 8)) continue;
      const q = s[i];
      this.pads.push({ x: q.x, y: q.y, z: q.z, dx: q.tx, dz: q.tz });
      used.push(i); pads++;
    }
  }

  private validate(): boolean {
    const main = this.roads[0];
    // connectivity: consecutive samples close together
    for (const r of this.roads) {
      for (let i = 1; i < r.samples.length; i++) {
        const a = r.samples[i - 1], b = r.samples[i];
        if (Math.hypot(a.x - b.x, a.z - b.z) > SAMPLE_SPACING * 2.5) { this.validation.push('road gap'); return false; }
        if (Math.abs(a.y - b.y) > SAMPLE_SPACING * 0.4) { this.validation.push('road step'); return false; }
      }
    }
    // shortcuts must connect to main road at both ends
    for (const r of this.roads) {
      if (r.kind !== 'shortcut') continue;
      const a = r.samples[0], b = r.samples[r.samples.length - 1];
      const A = main.samples[r.joinA], B = main.samples[r.joinB];
      if (Math.hypot(a.x - A.x, a.z - A.z) > 6 || Math.hypot(b.x - B.x, b.z - B.z) > 6) { this.validation.push('shortcut disconnected'); return false; }
    }
    // checkpoints reachable: each lies on the main road, in order
    if (this.checkpoints.length < 4) { this.validation.push('too few checkpoints'); return false; }
    for (let i = 1; i < this.checkpoints.length; i++) if (this.checkpoints[i].s <= this.checkpoints[i - 1].s) { this.validation.push('checkpoint order'); return false; }
    for (const c of this.checkpoints) {
      const nr = this.nearestRoad(c.x, c.z, 10);
      if (!nr.found || nr.dist > 1) { this.validation.push('checkpoint off road'); return false; }
    }
    // jumps achievable: ramp landing zone exists and is not walled
    for (const r of this.ramps) {
      const lx = r.x + r.dx * (r.len + 25), lz = r.z + r.dz * (r.len + 25);
      const nr = this.nearestRoad(lx, lz, 20);
      if (!nr.found) { this.validation.push('ramp landing missing'); return false; }
      if (nr.y - (r.y + r.height) > 3) { this.validation.push('ramp landing too high'); return false; }
    }
    // the start must not be submerged
    if (main.samples[0].y < this.biome.waterLevel + 1) { this.validation.push('start under water'); return false; }
    return true;
  }

  private buildGrid() {
    const cell = this.gridCell;
    this.gridOrigin = -PLAY_HALF * 1.2;
    this.gridN = Math.ceil((PLAY_HALF * 2.4) / cell);
    const tmp: number[][] = new Array(this.gridN * this.gridN);
    for (const r of this.roads) r.samples.forEach((q, i) => { let n = 0; for (let k = -2; k <= 2; k++) if (r.samples[clamp(i + k, 0, r.samples.length - 1)].tunnel) n++; q.tun = n / 5; });
    this.cellShort = new Uint8Array(this.gridN * this.gridN);
    this.segRoad = []; this.segIdx = [];
    const R = this.maxInfluence + 6;
    for (let r = 0; r < this.roads.length; r++) {
      const s = this.roads[r].samples;
      for (let i = 0; i < s.length - 1; i++) {
        const seg = this.segRoad.length;
        this.segRoad.push(r); this.segIdx.push(i);
        const minx = Math.min(s[i].x, s[i + 1].x) - R, maxx = Math.max(s[i].x, s[i + 1].x) + R;
        const minz = Math.min(s[i].z, s[i + 1].z) - R, maxz = Math.max(s[i].z, s[i + 1].z) + R;
        const i0 = Math.max(0, Math.floor((minx - this.gridOrigin) / cell)), i1 = Math.min(this.gridN - 1, Math.floor((maxx - this.gridOrigin) / cell));
        const j0 = Math.max(0, Math.floor((minz - this.gridOrigin) / cell)), j1 = Math.min(this.gridN - 1, Math.floor((maxz - this.gridOrigin) / cell));
        for (let j = j0; j <= j1; j++) for (let ii = i0; ii <= i1; ii++) {
          const k = j * this.gridN + ii;
          (tmp[k] ??= []).push(seg);
          if (r > 0) this.cellShort[k] = 1;
        }
      }
    }
    this.grid = new Array(this.gridN * this.gridN);
    for (let k = 0; k < tmp.length; k++) if (tmp[k]) this.grid[k] = Int32Array.from(tmp[k]);
  }

  /** progress along main road for HUD / multiplayer ordering (0..1) */
  progress(x: number, z: number): number {
    if (!this.roads.length) return -1;
    const nr = this.nearestRoad(x, z, 60, { ...this._nr });
    if (!nr.found) return -1;
    const r = this.roads[nr.road];
    if (r.kind === 'main') return nr.s / r.length;
    const m = this.roads[0];
    const sa = m.samples[r.joinA].s, sb = m.samples[r.joinB].s;
    return lerp(sa, sb, nr.s / r.length) / m.length;
  }
}

function boxSmooth(a: Float32Array, win: number): Float32Array {
  const n = a.length, out = new Float32Array(n);
  if (win <= 0) { out.set(a); return out; }
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = -win; k <= win; k++) {
      const j = i + k;
      if (j < 0 || j >= n) continue;
      s += a[j]; c++;
    }
    out[i] = s / c;
  }
  return out;
}

/** Uniform Catmull-Rom through points, resampled at fixed arc-length spacing. */
function catmull(pts: { x: number; z: number }[], spacing: number): { x: number; z: number }[] | null {
  if (pts.length < 2) return null;
  const dense: { x: number; z: number }[] = [];
  const P = (i: number) => pts[clamp(i, 0, pts.length - 1)];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const steps = 40;
    for (let k = 0; k < steps; k++) {
      const t = k / steps, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push({ x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  dense.push(pts[pts.length - 1]);
  return resample(dense, spacing);
}

interface Dir { x: number; z: number; tx: number; tz: number }

/** Smooth road from A to B (optionally through M) that leaves and arrives along each end's direction. */
function connector(A: Dir, B: Dir, M?: Dir): { x: number; z: number }[] | null {
  const dense: { x: number; z: number }[] = [];
  const piece = (p: Dir, q: Dir) => {
    const h = clamp(Math.hypot(q.x - p.x, q.z - p.z) * 0.4, 20, 90);
    for (let k = 0; k < 120; k++) {
      const t = k / 120, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      dense.push({
        x: a * p.x + b * (p.x + p.tx * h) + c * (q.x - q.tx * h) + d * q.x,
        z: a * p.z + b * (p.z + p.tz * h) + c * (q.z - q.tz * h) + d * q.z,
      });
    }
  };
  if (M) { piece(A, M); piece(M, B); } else piece(A, B);
  dense.push({ x: B.x, z: B.z });
  return resample(dense, SAMPLE_SPACING);
}

/** Tightest corner radius along a path of evenly spaced points. */
function minRadius(p: { x: number; z: number }[]): number {
  let r = Infinity;
  for (let i = 2; i < p.length - 2; i++) {
    const ax = p[i].x - p[i - 2].x, az = p[i].z - p[i - 2].z, bx = p[i + 2].x - p[i].x, bz = p[i + 2].z - p[i].z;
    const ang = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
    r = Math.min(r, (2 * SAMPLE_SPACING) / Math.max(ang, 1e-6));
  }
  return r;
}

function resample(dense: { x: number; z: number }[], spacing: number): { x: number; z: number }[] | null {
  const out = [dense[0]];
  let acc = 0;
  for (let i = 1; i < dense.length; i++) {
    let a = dense[i - 1];
    const b = dense[i];
    let d = Math.hypot(b.x - a.x, b.z - a.z);
    while (acc + d >= spacing) {
      const t = (spacing - acc) / d;
      const p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
      out.push(p);
      a = p;
      d = Math.hypot(b.x - a.x, b.z - a.z);
      acc = 0;
    }
    acc += d;
  }
  return out.length > 3 ? out : null;
}
