// Shop vehicles: original designs bought with in-game cash, built from smooth lofted bodywork
// with clear-coat paint, glass and metal that reflect the sky.
// Looks only. Every one of them uses exactly the same hitbox, wheels and physics.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CarStats, Tuning } from './physics';

export type ShopBody = 'pip' | 'dart' | 'roadster' | 'haul' | 'kaze' | 'buggy' | 'vulcan' | 'classic' | 'rally' | 'volt' | 'trophy' | 'touring' | 'police' | 'gt' | 'formula' | 'apex'
  | 'aurora' | 'goldrally' | 'woodie';
/** Retired novelty cars and what they cost (owners are refunded). */
export const RETIRED_CARS: Record<string, number> = { icecream: 1500, tractor: 2500, bus: 3000, firetruck: 4000, duck: 5500, shark: 7500, ufo: 9000, pirate: 10000, taxi: 1000, hotrod: 2200, monster: 3500, tank: 6000, rocket: 7000 };

/** Tools handed to each builder. Front is +z, left is +x, up is +y; the ground sits at y = -0.485. */
export interface Kit {
  body: THREE.Group;
  paint: THREE.Material;
  /** second colour (the player's accent / stripe colour) */
  accent: THREE.Material;
  brake: THREE.Material;
  mat: (color: number, o?: MatOpts) => THREE.MeshStandardMaterial;
  /** register a per-frame animation (seconds) */
  anim: (f: (t: number) => void) => void;
}
export interface MatOpts { metal?: number; rough?: number; glow?: number; coat?: number; alpha?: number; flat?: boolean }

export type RimStyle = 'five' | 'multi' | 'steel' | 'lug' | 'slick' | 'deep';
export interface WheelLook { hidden?: boolean; front?: number; rear?: number; width?: number; out?: number; rim?: RimStyle; rimColor?: number; whitewall?: boolean }
export type EngineSound = 'small' | 'turbo' | 'v8' | 'truck' | 'race';
export interface ShopCar {
  id: ShopBody; name: string; price: number; desc: string; paintable: boolean; wheels?: WheelLook; build: (k: Kit) => void;
  /** how it drives (1-10 each) */
  stats: CarStats;
  /** special traits on top of the stats (suspension travel, off-road tyres, weight) */
  tune?: Partial<Tuning>;
  sound: EngineSound;
  /** short type label shown in the shop */
  kind: string;
  /** the free car everyone starts with */
  starter?: boolean;
  /** thank-you car for supporters (not for sale) */
  supporter?: boolean;
}

const GROUND = -0.485, AXLE = -0.125, FRONT = 1.22, REAR = -1.18;

/** A cross-section of a lofted body: half width, bottom, top, roundness (2 = oval, 6 = nearly square), top taper. */
type Sec = { z: number; w: number; lo: number; hi: number; n?: number; top?: number };

function loftGeometry(secs: Sec[], ring = 36, steps = 5): THREE.BufferGeometry {
  const at = (i: number) => secs[Math.max(0, Math.min(secs.length - 1, i))];
  const cr = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  const rows: Required<Sec>[] = [];
  for (let i = 0; i < secs.length - 1; i++) for (let k = 0; k < steps; k++) {
    const t = k / steps, f = (g: (s: Sec) => number) => cr(g(at(i - 1)), g(at(i)), g(at(i + 1)), g(at(i + 2)), t);
    rows.push({ z: secs[i].z + (secs[i + 1].z - secs[i].z) * t, w: Math.max(0.01, f(s => s.w)), lo: f(s => s.lo), hi: f(s => s.hi), n: f(s => s.n ?? 4), top: f(s => s.top ?? 1) });
  }
  const e = secs[secs.length - 1];
  rows.push({ z: e.z, w: e.w, lo: e.lo, hi: e.hi, n: e.n ?? 4, top: e.top ?? 1 });
  const pos: number[] = [], idx: number[] = [];
  for (const r of rows) for (let a = 0; a < ring; a++) {
    const th = (a / ring) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th), p = 2 / r.n;
    const y = (r.lo + r.hi) / 2 + ((r.hi - r.lo) / 2) * Math.sign(s) * Math.pow(Math.abs(s), p);
    const taper = 1 + (r.top - 1) * ((y - r.lo) / Math.max(1e-4, r.hi - r.lo));
    pos.push(r.w * taper * Math.sign(c) * Math.pow(Math.abs(c), p), y, r.z);
  }
  for (let i = 0; i < rows.length - 1; i++) for (let a = 0; a < ring; a++) {
    const b = (a + 1) % ring, p = i * ring + a, q = i * ring + b, u = p + ring, v = q + ring;
    idx.push(p, q, u, q, v, u);
  }
  for (const end of [0, rows.length - 1]) {
    const c = pos.length / 3, r = rows[end];
    pos.push(0, (r.lo + r.hi) / 2, r.z);
    for (let a = 0; a < ring; a++) { const p = end * ring + a, q = end * ring + ((a + 1) % ring); if (end === 0) idx.push(c, q, p); else idx.push(c, p, q); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function tools(k: Kit) {
  const put = <T extends THREE.Object3D>(m: T, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, parent: THREE.Object3D = k.body): T => {
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.traverse(o => { o.castShadow = true; o.receiveShadow = true; });
    parent.add(m);
    return m;
  };
  const t = {
    put,
    /** soft-edged box */
    box: (w: number, h: number, l: number, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, parent?: THREE.Object3D) => put(new THREE.Mesh(new RoundedBoxGeometry(w, h, l, 1, Math.min(w, h, l) * 0.24), m), x, y, z, rx, ry, rz, parent),
    cyl: (r1: number, r2: number, h: number, m: THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0, seg = 20, parent?: THREE.Object3D) => put(new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), m), x, y, z, rx, 0, rz, parent),
    cone: (r: number, h: number, m: THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0, seg = 18, parent?: THREE.Object3D) => put(new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), m), x, y, z, rx, 0, rz, parent),
    ball: (r: number, m: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, parent?: THREE.Object3D) => { const o = put(new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), m), x, y, z, 0, 0, 0, parent); o.scale.set(sx, sy, sz); return o; },
    loft: (secs: Sec[], m: THREE.Material, ring?: number) => put(new THREE.Mesh(loftGeometry(secs, ring), m), 0, 0, 0),
    ringTube: (r: number, tube: number, m: THREE.Material, x: number, y: number, z: number, arc = Math.PI, ry = Math.PI / 2) => put(new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 24, arc), m), x, y, z, 0, ry, 0),
    both: (f: (s: 1 | -1) => void) => { f(1); f(-1); },
  };
  return t;
}

const stock = (k: Kit) => ({
  glass: k.mat(0x0c1116, { metal: 0.2, rough: 0.06, coat: 1 }),
  chrome: k.mat(0xd9dde2, { metal: 1, rough: 0.14 }),
  trim: k.mat(0x17191d, { rough: 0.55 }),
  rubber: k.mat(0x101113, { rough: 0.95 }),
  steel: k.mat(0x8b9097, { metal: 0.85, rough: 0.42 }),
  white: k.mat(0xf1f2f2, { rough: 0.35, coat: 0.8 }),
  lens: k.mat(0xfdf6de, { rough: 0.08, glow: 0.45, coat: 1 }),
  amber: k.mat(0xf08a1d, { rough: 0.2, glow: 0.2 }),
});
type Stock = ReturnType<typeof stock>;

/** Dark wheel wells with a raised lip, so wheels sit inside the bodywork. */
function arches(k: Kit, lip: THREE.Material, x: number, r = 0.43, zs = [FRONT, REAR], flare = 0.025) {
  const t = tools(k), well = k.mat(0x08090a, { rough: 1 });
  for (const z of zs) t.both(s => {
    t.cyl(r, r, 0.3, well, s * (x - 0.145), AXLE + 0.02, z, 0, Math.PI / 2, 28);
    t.ringTube(r + 0.005, flare, lip, s * x, AXLE + 0.02, z);
  });
}

function plate(k: Kit, z: number, y: number) { tools(k).box(0.44, 0.12, 0.02, k.mat(0xeef0ee, { rough: 0.4 }), 0, y, z); }

/** Modern saloon shared by the cab, the cruiser and the rally car. */
function saloon(k: Kit, body: THREE.Material, s: Stock, o: { wide?: number; hatch?: boolean } = {}) {
  const t = tools(k), w = 0.86 + (o.wide ?? 0), tail = o.hatch ? -1.86 : -2.08;
  t.loft([
    { z: tail, w: w * 0.8, lo: -0.1, hi: 0.46, n: 4 }, { z: tail + 0.14, w: w * 0.93, lo: -0.24, hi: 0.53, n: 4.4 }, { z: -1.2, w, lo: -0.28, hi: 0.57, n: 4.6, top: 0.95 },
    { z: 0, w, lo: -0.28, hi: 0.55, n: 4.6, top: 0.95 }, { z: 0.95, w, lo: -0.28, hi: 0.52, n: 4.4, top: 0.94 }, { z: 1.65, w: w * 0.96, lo: -0.26, hi: 0.4, n: 4, top: 0.93 },
    { z: 2.02, w: w * 0.86, lo: -0.2, hi: 0.26, n: 3.6 }, { z: 2.12, w: w * 0.74, lo: -0.12, hi: 0.16, n: 3.2 },
  ], body, 44);
  const back = o.hatch ? -1.78 : -1.52, rb = o.hatch ? -1.35 : -0.92;
  t.loft([
    { z: back, w: 0.66, lo: 0.42, hi: 0.5, n: 4 }, { z: back + 0.12, w: 0.72, lo: 0.42, hi: 0.63, n: 4.2, top: 0.92 }, { z: rb, w: 0.75, lo: 0.42, hi: 1.05, n: 5, top: 0.78 },
    { z: -0.4, w: 0.76, lo: 0.42, hi: 1.12, n: 5, top: 0.78 }, { z: 0.1, w: 0.76, lo: 0.42, hi: 1.08, n: 5, top: 0.78 }, { z: 0.72, w: 0.74, lo: 0.42, hi: 0.72, n: 4.4, top: 0.9 }, { z: 1.0, w: 0.68, lo: 0.42, hi: 0.5, n: 4 },
  ], s.glass, 40);
  t.loft([
    { z: rb - 0.06, w: 0.57, lo: 0.98, hi: 1.05, n: 3 }, { z: rb + 0.14, w: 0.6, lo: 1.0, hi: 1.105, n: 3.4 }, { z: -0.4, w: 0.61, lo: 1.03, hi: 1.145, n: 3.6 }, { z: 0.06, w: 0.6, lo: 1.0, hi: 1.105, n: 3.4 }, { z: 0.22, w: 0.56, lo: 0.96, hi: 1.04, n: 3 },
  ], body, 28);
  t.both(d => {
    t.box(0.05, 0.78, 0.06, body, d * 0.65, 0.77, 0.54, -0.94, 0, d * 0.22); // windscreen pillar
    t.box(0.05, 0.56, 0.07, s.trim, d * 0.665, 0.79, -0.34, 0, 0, d * 0.27); // door pillar
    t.box(0.06, o.hatch ? 0.66 : 0.78, 0.16, body, d * 0.64, 0.76, (back + rb) / 2 + 0.02, o.hatch ? 0.62 : 0.8, 0, d * 0.22);
    for (const z of [0.78, -0.34, -1.02]) t.box(0.006, 0.52, 0.012, s.trim, d * (w - 0.004), 0.22, z); // door gaps
    t.box(0.02, 0.035, 0.16, s.chrome, d * (w + 0.002), 0.4, -0.14); t.box(0.02, 0.035, 0.16, s.chrome, d * (w + 0.002), 0.4, -0.86);
    t.box(0.17, 0.12, 0.09, body, d * (w + 0.04), 0.62, 0.62); t.box(0.14, 0.09, 0.01, s.chrome, d * (w + 0.04), 0.62, 0.572);
    t.box(0.04, 0.07, 1.7, s.trim, d * (w - 0.015), -0.24, 0.02);
    t.box(0.36, 0.13, 0.1, s.lens, d * 0.53, 0.22, 2.035, 0, d * 0.3); t.box(0.4, 0.03, 0.06, s.trim, d * 0.53, 0.3, 2.02, 0, d * 0.3);
    t.box(0.14, 0.06, 0.05, s.amber, d * 0.66, -0.08, 2.0, 0, d * 0.4);
    t.box(0.34, 0.12, 0.06, k.brake, d * 0.55, 0.34, tail - 0.0, 0, d * -0.25);
    t.cyl(0.045, 0.05, 0.14, s.chrome, d * 0.5, -0.24, tail + 0.02, Math.PI / 2);
  });
  t.box(0.62, 0.15, 0.04, s.trim, 0, 0.12, 2.105); for (let i = 0; i < 4; i++) t.box(0.56, 0.012, 0.02, s.chrome, 0, 0.07 + i * 0.035, 2.13);
  t.box(1.1, 0.14, 0.06, s.trim, 0, -0.13, 2.06); t.box(1.36, 0.16, 0.08, s.trim, 0, -0.16, tail + 0.02);
  t.box(0.5, 0.012, 0.02, s.trim, 0.2, 0.53, 0.97, 0, 0.2); t.box(0.5, 0.012, 0.02, s.trim, -0.3, 0.53, 0.97, 0, 0.2);
  plate(k, 2.13, -0.1); plate(k, tail - 0.03, 0.16);
  arches(k, body, w + 0.005);
}


/** Point-to-point bar (pillars, tubes): a rounded box from a to b. */
function strut(k: Kit, m: THREE.Material, a: [number, number, number], b: [number, number, number], w = 0.06, d = 0.08) {
  const t = tools(k), dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = dir.length();
  const mesh = t.put(new THREE.Mesh(new RoundedBoxGeometry(w, L, d, 1, Math.min(w, d) * 0.3), m), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

interface Shell { w?: number; front?: number; rear?: number; belt?: number; roof?: number; nose?: number; doors?: 3 | 5; screen?: number; hatch?: number; trim?: THREE.Material; tail?: number }
/** Modern hatchback shell: lofted body, glasshouse, roof, pillars, shut lines, lights, bumpers and plates. Returns key points for extras. */
function hatchShell(k: Kit, body: THREE.Material, s: Stock, o: Shell = {}) {
  const t = tools(k), w = o.w ?? 0.84, F = o.front ?? 2.0, R = o.rear ?? -1.8, belt = o.belt ?? 0.5, roof = o.roof ?? 1.17, nose = o.nose ?? 0.27;
  const scr = o.screen ?? 1.02, hz = o.hatch ?? R + 0.24, trim = o.trim ?? s.trim, tail = o.tail ?? belt + 0.02;
  // lower body: rounded tub with a gentle shoulder line
  t.loft([
    { z: R, w: w * 0.86, lo: -0.14, hi: tail - 0.06, n: 4 }, { z: R + 0.12, w: w * 0.97, lo: -0.27, hi: tail, n: 4.8, top: 0.96 },
    { z: -0.9, w, lo: -0.29, hi: belt + 0.04, n: 5.2, top: 0.95 }, { z: 0.5, w, lo: -0.29, hi: belt + 0.02, n: 5.2, top: 0.95 },
    { z: 1.25, w: w * 0.99, lo: -0.28, hi: belt - 0.04, n: 4.8, top: 0.93 }, { z: F - 0.36, w: w * 0.95, lo: -0.27, hi: nose + 0.12, n: 4.2, top: 0.92 },
    { z: F - 0.07, w: w * 0.86, lo: -0.22, hi: nose, n: 3.6 }, { z: F, w: w * 0.72, lo: -0.13, hi: nose - 0.09, n: 3 },
  ], body, 48);
  // glasshouse: steep hatch, raked screen
  t.loft([
    { z: hz - 0.08, w: w * 0.74, lo: belt - 0.03, hi: belt + 0.06, n: 4 }, { z: hz, w: w * 0.8, lo: belt - 0.03, hi: roof - 0.12, n: 5, top: 0.8 },
    { z: hz + 0.28, w: w * 0.86, lo: belt - 0.03, hi: roof - 0.01, n: 5.6, top: 0.79 }, { z: (hz + scr) / 2, w: w * 0.88, lo: belt - 0.03, hi: roof, n: 5.6, top: 0.79 },
    { z: scr - 0.55, w: w * 0.86, lo: belt - 0.03, hi: roof - 0.08, n: 5.2, top: 0.8 }, { z: scr, w: w * 0.8, lo: belt - 0.03, hi: belt + 0.09, n: 4.4, top: 0.9 },
    { z: scr + 0.1, w: w * 0.74, lo: belt - 0.03, hi: belt + 0.01, n: 4 },
  ], s.glass, 44);
  // roof skin
  t.loft([
    { z: hz + 0.16, w: w * 0.66, lo: roof - 0.14, hi: roof - 0.07, n: 3 }, { z: hz + 0.34, w: w * 0.71, lo: roof - 0.05, hi: roof + 0.035, n: 3.4 },
    { z: scr - 0.62, w: w * 0.71, lo: roof - 0.06, hi: roof + 0.025, n: 3.4 }, { z: scr - 0.48, w: w * 0.66, lo: roof - 0.12, hi: roof - 0.05, n: 3 },
  ], body, 30);
  const px = (y: number) => w * (0.8 + 0.06 * (roof - y) / (roof - belt));
  t.both(d => {
    strut(k, body, [d * px(belt + 0.05), belt + 0.05, scr], [d * w * 0.69, roof - 0.04, scr - 0.55], 0.05, 0.09);             // A pillar
    strut(k, body, [d * px(belt + 0.04), belt + 0.04, hz + 0.02], [d * w * 0.69, roof - 0.05, hz + 0.32], 0.06, 0.24);        // C pillar
    if ((o.doors ?? 5) === 5) strut(k, trim, [d * px(belt), belt, -0.32], [d * w * 0.7, roof - 0.04, -0.36], 0.05, 0.07);      // B pillar
    const gaps = (o.doors ?? 5) === 5 ? [scr - 0.1, -0.32, hz + 0.55] : [scr - 0.1, -0.55];
    for (const z of gaps) t.box(0.006, 0.6, 0.012, trim, d * (w - 0.004), 0.17, z);
    t.box(0.025, 0.035, 0.15, s.chrome, d * (w + 0.002), belt - 0.1, (o.doors ?? 5) === 5 ? 0.2 : -0.2);
    if ((o.doors ?? 5) === 5) t.box(0.025, 0.035, 0.15, s.chrome, d * (w + 0.002), belt - 0.1, hz + 0.75);
    t.box(0.17, 0.11, 0.09, body, d * (w + 0.05), belt + 0.13, scr - 0.08); t.box(0.14, 0.085, 0.01, s.chrome, d * (w + 0.05), belt + 0.13, scr - 0.13); // mirror
    t.box(0.04, 0.07, 2.1, trim, d * (w - 0.012), -0.24, -0.1); // sill
    // headlight: dark housing + lens + LED strip
    t.box(0.42, 0.13, 0.12, trim, d * w * 0.6, nose - 0.01, F - 0.12, -0.15, d * 0.32);
    t.box(0.38, 0.1, 0.06, s.lens, d * w * 0.6, nose - 0.01, F - 0.08, -0.15, d * 0.32);
    t.box(0.3, 0.018, 0.04, k.mat(0xeaf6ff, { glow: 0.8, rough: 0.1 }), d * w * 0.6, nose - 0.075, F - 0.06, -0.15, d * 0.32);
    t.box(0.12, 0.05, 0.05, s.amber, d * w * 0.84, -0.06, F - 0.14, 0, d * 0.45);
    // tail light wrapping the corner
    t.box(0.32, 0.12, 0.07, k.brake, d * w * 0.7, tail - 0.09, R + 0.03, 0, d * -0.3);
    t.box(0.12, 0.3, 0.07, k.brake, d * w * 0.9, tail - 0.18, R + 0.14, 0, d * -0.9);
  });
  // grille, intake, bumpers, plates, wiper, exhaust
  t.box(w * 0.7, 0.07, 0.04, s.chrome, 0, nose - 0.04, F - 0.03);
  t.box(w * 1.0, 0.16, 0.06, trim, 0, -0.07, F - 0.08); for (let i = 0; i < 3; i++) t.box(w * 0.9, 0.012, 0.02, s.steel, 0, -0.11 + i * 0.04, F - 0.05);
  t.box(w * 2.04, 0.1, 0.1, trim, 0, -0.22, F - 0.2); t.box(w * 2.0, 0.12, 0.1, trim, 0, -0.18, R + 0.06);
  plate(k, F + 0.01, 0.08); plate(k, R - 0.01, tail - 0.32);
  t.box(0.36, 0.015, 0.02, s.trim, 0.08, roof - 0.2, hz + 0.04, 0.4);
  t.cyl(0.04, 0.045, 0.12, s.chrome, w * 0.5, -0.24, R + 0.03, Math.PI / 2);
  return { w, F, R, belt, roof, nose, scr, hz, tail };
}

/** Pickup truck with crew cab and open bed. */
function pickup(k: Kit, body: THREE.Material, s: Stock) {
  const t = tools(k), w = 0.9, F = 2.25, R = -2.5, belt = 0.72, roof = 1.42;
  const trim = s.trim, bedZ0 = -0.62;
  t.loft([{ z: bedZ0 + 0.05, w: w * 0.98, lo: -0.18, hi: belt + 0.02, n: 6 }, { z: 1.0, w, lo: -0.18, hi: belt + 0.04, n: 6, top: 0.97 }, { z: 1.85, w: w * 0.99, lo: -0.18, hi: belt - 0.02, n: 5.6, top: 0.96 }, { z: F - 0.05, w: w * 0.95, lo: -0.16, hi: belt - 0.08, n: 5 }, { z: F, w: w * 0.86, lo: -0.12, hi: belt - 0.14, n: 4 }], body, 44);
  // cab glass and roof
  t.loft([{ z: bedZ0 + 0.12, w: w * 0.84, lo: belt - 0.02, hi: roof - 0.05, n: 6, top: 0.86 }, { z: 0.2, w: w * 0.86, lo: belt - 0.02, hi: roof, n: 6, top: 0.86 }, { z: 0.72, w: w * 0.85, lo: belt - 0.02, hi: roof - 0.06, n: 6, top: 0.87 }, { z: 1.12, w: w * 0.8, lo: belt - 0.02, hi: belt + 0.1, n: 5, top: 0.9 }, { z: 1.2, w: w * 0.76, lo: belt - 0.02, hi: belt + 0.02, n: 4 }], s.glass, 40);
  t.loft([{ z: bedZ0 + 0.1, w: w * 0.8, lo: roof - 0.06, hi: roof + 0.02, n: 4 }, { z: 0.65, w: w * 0.82, lo: roof - 0.04, hi: roof + 0.04, n: 4 }, { z: 0.78, w: w * 0.78, lo: roof - 0.1, hi: roof - 0.02, n: 3.4 }], body, 30);
  // bed: sides, floor, tailgate, rails
  t.both(d => {
    t.box(0.08, belt + 0.18, -R + bedZ0 - 0.02, body, d * (w - 0.04), (belt - 0.18) / 2 + 0.0, (R + bedZ0) / 2 - 0.0);
    t.box(0.1, 0.04, -R + bedZ0 - 0.1, trim, d * (w - 0.04), belt + 0.11, (R + bedZ0) / 2);
    strut(k, body, [d * w * 0.8, belt, 1.12], [d * w * 0.74, roof - 0.04, 0.72], 0.06, 0.1);
    strut(k, body, [d * w * 0.83, belt, bedZ0 + 0.14], [d * w * 0.76, roof - 0.04, bedZ0 + 0.16], 0.08, 0.16);
    strut(k, trim, [d * w * 0.84, belt, -0.05], [d * w * 0.77, roof - 0.04, -0.07], 0.05, 0.07);
    for (const z of [1.08, -0.05, bedZ0 + 0.02]) t.box(0.006, 0.8, 0.012, trim, d * (w - 0.004), 0.28, z);
    t.box(0.025, 0.04, 0.17, s.chrome, d * (w + 0.003), belt - 0.12, 0.5); t.box(0.025, 0.04, 0.17, s.chrome, d * (w + 0.003), belt - 0.12, -0.4);
    t.box(0.2, 0.15, 0.1, trim, d * (w + 0.08), belt + 0.16, 1.05); // tow mirror
    t.box(0.12, 0.05, 1.9, trim, d * (w + 0.06), -0.24, 0.2); // running board
    t.box(0.36, 0.22, 0.07, s.lens, d * w * 0.62, belt - 0.2, F - 0.02, 0, d * 0.12); t.box(0.38, 0.03, 0.05, k.mat(0xeaf6ff, { glow: 0.8 }), d * w * 0.62, belt - 0.33, F);
    t.box(0.1, 0.38, 0.06, k.brake, d * (w - 0.02), belt - 0.06, R + 0.02);
    t.box(0.06, 0.04, 0.03, s.amber, d * 0.42, roof + 0.05, 0.62);
    // fender flares
    for (const z of [FRONT + 0.03, REAR - 0.25]) { const f = t.loft([{ z: z - 0.62, w: 0.04, lo: 0.0, hi: 0.25 }, { z: z - 0.32, w: 0.11, lo: -0.04, hi: 0.45 }, { z, w: 0.13, lo: 0.12, hi: 0.5 }, { z: z + 0.32, w: 0.11, lo: -0.04, hi: 0.45 }, { z: z + 0.62, w: 0.04, lo: 0.0, hi: 0.25 }], trim, 20); f.position.x = d * (w - 0.02); }
  });
  t.box(w * 2 - 0.12, 0.06, -R + bedZ0 - 0.1, trim, 0, 0.16, (R + bedZ0) / 2);
  t.box(w * 2 - 0.04, belt + 0.12, 0.08, body, 0, (belt - 0.12) / 2, R + 0.02); t.box(0.5, 0.06, 0.02, s.chrome, 0, belt - 0.12, R - 0.02);
  // big chrome grille and bumper
  t.box(w * 1.3, 0.38, 0.06, trim, 0, belt - 0.27, F - 0.01); for (let i = 0; i < 4; i++) t.box(w * 1.28, 0.025, 0.03, s.chrome, 0, belt - 0.42 + i * 0.1, F + 0.01);
  t.box(w * 2.06, 0.2, 0.18, s.chrome, 0, -0.08, F + 0.02); t.box(w * 2.04, 0.2, 0.16, s.chrome, 0, -0.06, R - 0.04);
  t.box(0.12, 0.12, 0.3, s.steel, 0, -0.2, R - 0.2); plate(k, F + 0.12, -0.08); plate(k, R - 0.13, 0.16);
  t.box(0.06, 0.08, 0.4, trim, 0.0, roof + 0.07, 0.2);
  return { w, F, R, belt, roof };
}

export const SHOP_CARS: ShopCar[] = [
  {
    id: 'pip', name: 'Pip Hatch', price: 0, starter: true, paintable: true, desc: 'Cheerful city hatchback. Easy to drive, happy anywhere, slow on the straights.', wheels: { out: 0.03, rim: 'multi', rimColor: 0xc4c8ce },
    stats: { speed: 4, accel: 4, boost: 4, grip: 5, handling: 6, drift: 4 }, sound: 'small', kind: 'City hatch',
    build: k => {
      const t = tools(k), s = stock(k);
      const h = hatchShell(k, k.paint, s, { w: 0.83, front: 1.98, rear: -1.72, belt: 0.52, roof: 1.2, nose: 0.3 });
      arches(k, s.trim, h.w + 0.006, 0.43, [FRONT, REAR], 0.03);
      t.both(d => t.box(0.03, 0.03, 1.3, s.steel, d * 0.5, h.roof + 0.06, -0.5)); // roof rails
    },
  },
  {
    id: 'dart', name: 'Dart GTI', price: 900, paintable: true, desc: 'Hot hatch with a turbo four: quick off the line and darty in the bends.', wheels: { front: 1.06, rear: 1.06, out: 0.08, width: 1.2, rim: 'multi', rimColor: 0x24272c },
    stats: { speed: 5, accel: 5, boost: 4, grip: 6, handling: 6, drift: 3 }, sound: 'turbo', kind: 'Hot hatch',
    build: k => {
      const t = tools(k), s = stock(k), red = k.mat(0xd81f26, { rough: 0.3 }), carbon = k.mat(0x16181b, { metal: 0.35, rough: 0.32, coat: 0.6 });
      const h = hatchShell(k, k.paint, s, { w: 0.86, front: 2.02, rear: -1.76, belt: 0.5, roof: 1.12, nose: 0.27, doors: 3 });
      // flared arches, skirts, splitter, roof spoiler, twin exhausts, red accents
      for (const z of [FRONT, REAR]) t.both(d => { const f = t.loft([{ z: z - 0.6, w: 0.03, lo: -0.02, hi: 0.2 }, { z: z - 0.3, w: 0.1, lo: -0.06, hi: 0.36 }, { z, w: 0.12, lo: 0.08, hi: 0.4 }, { z: z + 0.3, w: 0.1, lo: -0.06, hi: 0.36 }, { z: z + 0.6, w: 0.03, lo: -0.02, hi: 0.2 }], k.paint, 20); f.position.x = d * 0.85; });
      arches(k, carbon, 0.965, 0.44, [FRONT, REAR], 0.02);
      t.both(d => t.box(0.05, 0.08, 1.4, carbon, d * 0.95, -0.24, -0.1));
      t.box(1.5, 0.03, 0.12, carbon, 0, -0.28, h.F - 0.02); t.box(w2(h), 0.02, 0.012, red, 0, -0.06, h.F - 0.045);
      t.loft([{ z: h.hz + 0.3, w: 0.58, lo: h.roof - 0.02, hi: h.roof + 0.03, n: 3 }, { z: h.hz + 0.06, w: 0.62, lo: h.roof - 0.06, hi: h.roof + 0.0, n: 3 }, { z: h.hz - 0.04, w: 0.6, lo: h.roof - 0.1, hi: h.roof - 0.06, n: 3 }], k.paint, 24); // roof spoiler
      for (const x of [-0.1, 0.1]) t.cyl(0.055, 0.06, 0.14, s.chrome, x, -0.25, h.R + 0.02, Math.PI / 2);
      t.box(0.8, 0.1, 0.12, carbon, 0, -0.3, h.R + 0.08); // diffuser
    },
  },
  {
    id: 'haul', name: 'Haul Pickup', price: 1200, paintable: true, desc: 'Full-size crew-cab pickup: heavy, boosty, loves gravel and slides wide.', wheels: { front: 1.12, rear: 1.12, out: 0.1, width: 1.25, rim: 'five', rimColor: 0x2a2c30 },
    stats: { speed: 4, accel: 4, boost: 7, grip: 4, handling: 4, drift: 6 }, tune: { offroadGrip: 0.8, roughDrag: 0.6, mass: 1450, springK: 32000, restLength: 0.48 }, sound: 'truck', kind: 'Pickup',
    build: k => {
      const s = stock(k);
      pickup(k, k.paint, s);
    },
  },
  {
    id: 'roadster', name: 'Breeze Roadster', price: 1500, paintable: true, desc: 'Featherweight open two-seater: carves corners like nothing else, but slow and fussy off the tarmac.', wheels: { out: 0.05, width: 1.1, rim: 'five', rimColor: 0xc4c8ce },
    stats: { speed: 4, accel: 5, boost: 3, grip: 7, handling: 8, drift: 2 }, tune: { mass: 900, roadTyres: 0.85 }, sound: 'small', kind: 'Roadster',
    build: k => {
      const t = tools(k), s = stock(k), w = 0.82, seat = k.mat(0x2a1c16, { rough: 0.7 });
      t.loft([
        { z: -1.86, w: w * 0.84, lo: -0.12, hi: 0.36, n: 4 }, { z: -1.72, w: w * 0.97, lo: -0.26, hi: 0.44, n: 4.6, top: 0.94 }, { z: -0.9, w, lo: -0.28, hi: 0.47, n: 5, top: 0.92 },
        { z: 0.3, w, lo: -0.28, hi: 0.44, n: 5, top: 0.92 }, { z: 1.25, w: w * 0.98, lo: -0.27, hi: 0.38, n: 4.6, top: 0.92 }, { z: 1.8, w: w * 0.9, lo: -0.24, hi: 0.26, n: 4 },
        { z: 1.98, w: w * 0.72, lo: -0.16, hi: 0.14, n: 3.2 },
      ], k.paint, 48);
      // open cockpit: dark tub, two seats, roll hoops, windscreen frame
      t.loft([{ z: -0.95, w: 0.66, lo: 0.2, hi: 0.47, n: 5 }, { z: -0.1, w: 0.68, lo: 0.2, hi: 0.47, n: 5 }, { z: 0.25, w: 0.6, lo: 0.24, hi: 0.45, n: 4.6 }], k.mat(0x111214, { rough: 0.8 }), 32);
      t.both(d => {
        t.box(0.44, 0.08, 0.5, seat, d * 0.32, 0.36, -0.42); t.box(0.44, 0.5, 0.1, seat, d * 0.32, 0.62, -0.7, -0.2);
        t.put(new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.03, 8, 16, Math.PI), s.chrome), d * 0.32, 0.72, -0.86, 0, Math.PI / 2, 0).rotation.set(0, Math.PI / 2, 0);
        strut(k, s.chrome, [d * 0.62, 0.46, 0.42], [d * 0.56, 0.86, 0.14], 0.035, 0.035);
        t.box(0.16, 0.09, 0.08, k.paint, d * (w + 0.03), 0.52, 0.36);
        t.cyl(0.13, 0.13, 0.09, s.trim, d * 0.55, 0.3, 1.74, Math.PI / 2 - 0.3); t.cyl(0.11, 0.11, 0.02, s.lens, d * 0.55, 0.31, 1.79, Math.PI / 2 - 0.3);
        t.box(0.24, 0.07, 0.05, k.brake, d * 0.52, 0.32, -1.86, 0, d * -0.2);
        t.box(0.04, 0.06, 1.8, s.trim, d * (w - 0.012), -0.24, 0.0);
        for (const z of [0.25]) t.box(0.006, 0.5, 0.012, s.trim, d * (w - 0.004), 0.12, z);
      });
      t.box(1.14, 0.38, 0.03, s.glass, 0, 0.66, 0.2, -0.45); t.box(1.18, 0.04, 0.05, s.chrome, 0, 0.84, 0.12, -0.45);
      t.box(0.5, 0.12, 0.04, s.trim, 0, -0.04, 1.96); t.cyl(0.04, 0.045, 0.12, s.chrome, 0.35, -0.22, -1.86, Math.PI / 2); t.cyl(0.04, 0.045, 0.12, s.chrome, -0.35, -0.22, -1.86, Math.PI / 2);
      t.loft([{ z: -1.6, w: 0.3, lo: 0.44, hi: 0.46 }, { z: -1.1, w: 0.34, lo: 0.47, hi: 0.53 }, { z: -0.95, w: 0.3, lo: 0.47, hi: 0.5 }], k.accent, 20); // headrest fairing
      plate(k, 1.99, -0.06); plate(k, -1.88, 0.1);
      arches(k, k.paint, w + 0.006);
    },
  },
  {
    id: 'kaze', name: 'Kaze S', price: 1800, paintable: true, desc: '90s turbo coupe built for sliding: the best drift car, at the cost of grip.', wheels: { out: 0.14, width: 1.25, rim: 'deep', rimColor: 0xd9dde2 },
    stats: { speed: 5, accel: 5, boost: 4, grip: 3, handling: 4, drift: 10 }, sound: 'turbo', kind: 'Drift coupe',
    build: k => {
      const t = tools(k), s = stock(k), carbon = k.mat(0x1c1e22, { metal: 0.35, rough: 0.35, coat: 0.6 }), red = k.mat(0xd81f26, { rough: 0.3 });
      saloon(k, k.paint, s, { wide: 0.02 });
      // bolt-on over-fenders with rivets
      for (const z of [FRONT, REAR]) t.both(d => {
        const f = t.loft([{ z: z - 0.6, w: 0.04, lo: -0.02, hi: 0.22 }, { z: z - 0.3, w: 0.13, lo: -0.05, hi: 0.4 }, { z, w: 0.16, lo: 0.1, hi: 0.45 }, { z: z + 0.3, w: 0.13, lo: -0.05, hi: 0.4 }, { z: z + 0.6, w: 0.04, lo: -0.02, hi: 0.22 }], k.paint, 20);
        f.position.x = d * 0.87;
        for (let i = 0; i < 7; i++) { const a = -1.2 + i * 0.4; t.ball(0.018, s.chrome, d * 1.02, AXLE + 0.02 + Math.cos(a) * 0.5, z + Math.sin(a) * 0.5); }
      });
      arches(k, carbon, 1.02, 0.44, [FRONT, REAR], 0.02);
      // swan-neck wing on tall stalks
      t.box(1.7, 0.03, 0.34, carbon, 0, 1.32, -1.86, 0.08); t.both(d => { t.box(0.02, 0.2, 0.42, carbon, d * 0.86, 1.32, -1.86); t.box(0.04, 0.5, 0.08, carbon, d * 0.42, 1.04, -1.82, -0.25); });
      // carbon lip, canards, tow hook, roof vent, side vents, bonnet vents
      t.box(1.5, 0.03, 0.16, carbon, 0, -0.28, 2.06); t.both(d => { t.box(0.24, 0.02, 0.14, carbon, d * 0.78, -0.05, 2.0, 0, 0, d * -0.3); t.box(0.03, 0.18, 0.4, carbon, d * 0.885, 0.12, 1.66); });
      t.box(0.06, 0.06, 0.12, red, 0.42, -0.2, 2.14);
      t.loft([{ z: -0.55, w: 0.16, lo: 1.1, hi: 1.13 }, { z: -0.3, w: 0.2, lo: 1.1, hi: 1.19 }, { z: -0.1, w: 0.2, lo: 1.09, hi: 1.18 }], carbon, 18);
      for (const x of [-0.25, 0.25]) for (let i = 0; i < 4; i++) t.box(0.26, 0.012, 0.03, s.trim, x, 0.535, 1.25 + i * 0.07);
      t.both(d => t.box(0.03, 0.014, 1.45, s.white, d * 0.885, 0.36, -0.12)); // pin stripe
    },
  },
  {
    id: 'buggy', name: 'Dune Buggy', price: 2000, paintable: true, desc: 'Tube-frame buggy on long-travel shocks: unstoppable on sand, dirt and snow, nervous on fast tarmac.', wheels: { front: 1.08, rear: 1.2, out: 0.22, width: 1.35, rim: 'lug', rimColor: 0x2a2c30 },
    stats: { speed: 4, accel: 7, boost: 5, grip: 6, handling: 7, drift: 2 }, tune: { mass: 820, offroadGrip: 0.95, roughDrag: 0.45, springK: 25000, damperC: 2500, restLength: 0.56, airTorque: 4.8, jumpVel: 7.4, roadTyres: 0.95 }, sound: 'truck', kind: 'Buggy',
    build: k => {
      const t = tools(k), s = stock(k), tube = k.mat(0x1d1f23, { metal: 0.6, rough: 0.4 }), seat = k.mat(0x1a1b1e, { rough: 0.8 }), led = k.mat(0xfff6dc, { rough: 0.1, glow: 1.2 });
      // small fibreglass tub
      t.loft([{ z: -1.2, w: 0.6, lo: -0.1, hi: 0.3, n: 4 }, { z: -0.2, w: 0.66, lo: -0.16, hi: 0.36, n: 4.6 }, { z: 0.9, w: 0.6, lo: -0.12, hi: 0.32, n: 4.4 }, { z: 1.7, w: 0.42, lo: 0.0, hi: 0.26, n: 3.6 }, { z: 1.95, w: 0.3, lo: 0.06, hi: 0.18, n: 3 }], k.paint, 36);
      t.both(d => {
        t.box(0.42, 0.08, 0.5, seat, d * 0.28, 0.36, -0.4); t.box(0.42, 0.55, 0.1, seat, d * 0.28, 0.66, -0.68, -0.2);
        // roll cage
        strut(k, tube, [d * 0.58, 0.3, 0.55], [d * 0.48, 1.25, -0.05]); strut(k, tube, [d * 0.6, 0.3, -0.85], [d * 0.48, 1.25, -0.75]);
        strut(k, tube, [d * 0.48, 1.25, -0.05], [d * 0.48, 1.25, -0.75]); strut(k, tube, [d * 0.6, 0.3, -0.85], [d * 0.55, 0.2, -1.75]);
        strut(k, tube, [d * 0.48, 1.25, -0.75], [d * 0.5, 0.45, -1.7]); strut(k, tube, [d * 0.58, 0.3, 0.55], [d * 0.45, 0.2, 1.75]);
        strut(k, tube, [d * 0.45, 0.2, 1.75], [d * 0.62, 0.0, 1.2], 0.05, 0.05); strut(k, tube, [d * 0.55, 0.2, -1.75], [d * 0.68, 0.0, -1.2], 0.05, 0.05); // suspension arms
        t.cyl(0.06, 0.06, 0.6, s.chrome, d * 0.62, 0.3, 1.0, -0.45); t.cyl(0.06, 0.06, 0.6, s.chrome, d * 0.64, 0.35, -1.05, 0.45); // shocks
        t.box(0.12, 0.2, 0.05, k.brake, d * 0.42, 0.3, -1.78);
      });
      strut(k, tube, [0.48, 1.25, -0.05], [-0.48, 1.25, -0.05]); strut(k, tube, [0.48, 1.25, -0.75], [-0.48, 1.25, -0.75]);
      // rear engine, exhausts, roof lights, front bumper
      t.box(0.7, 0.36, 0.5, k.mat(0x3a3d42, { metal: 0.7, rough: 0.4 }), 0, 0.28, -1.35); t.box(0.5, 0.14, 0.34, s.steel, 0, 0.52, -1.35);
      t.cyl(0.05, 0.05, 0.5, s.chrome, 0.22, 0.4, -1.75, Math.PI / 2 - 0.3); t.cyl(0.05, 0.05, 0.5, s.chrome, -0.22, 0.4, -1.75, Math.PI / 2 - 0.3);
      t.box(0.9, 0.1, 0.12, tube, 0, 1.32, -0.05); for (let i = 0; i < 4; i++) t.box(0.18, 0.08, 0.02, led, -0.3 + i * 0.2, 1.32, 0.02);
      strut(k, tube, [0.5, 0.05, 1.98], [-0.5, 0.05, 1.98], 0.06, 0.06);
      t.both(d => { t.cyl(0.08, 0.08, 0.06, s.trim, d * 0.3, 0.3, 1.9, Math.PI / 2); t.cyl(0.065, 0.065, 0.02, s.lens, d * 0.3, 0.3, 1.94, Math.PI / 2); });
      t.box(0.5, 0.02, 0.6, k.accent, 0, 0.33, 1.1, -0.1);
    },
  },
  {
    id: 'vulcan', name: 'Vulcan V8', price: 2400, paintable: true, desc: 'Big-block muscle car: savage straight-line speed, lazy steering, endless smoke.', wheels: { front: 1.0, rear: 1.1, out: 0.07, width: 1.3, rim: 'five', rimColor: 0x24272c },
    stats: { speed: 6, accel: 6, boost: 5, grip: 3, handling: 4, drift: 7 }, tune: { mass: 1350, brakeDecel: 16 }, sound: 'v8', kind: 'Muscle car',
    build: k => {
      const t = tools(k), s = stock(k), w = 0.9;
      // long bonnet, short deck, fastback
      t.loft([
        { z: -2.2, w: w * 0.88, lo: -0.12, hi: 0.42, n: 5 }, { z: -2.06, w: w * 0.98, lo: -0.26, hi: 0.5, n: 5.6, top: 0.95 }, { z: -1.3, w, lo: -0.28, hi: 0.53, n: 5.6, top: 0.93 },
        { z: 0.2, w, lo: -0.28, hi: 0.5, n: 5.6, top: 0.94 }, { z: 1.3, w: w * 0.99, lo: -0.28, hi: 0.48, n: 5.4, top: 0.94 }, { z: 2.05, w: w * 0.96, lo: -0.26, hi: 0.4, n: 5, top: 0.94 },
        { z: 2.3, w: w * 0.9, lo: -0.2, hi: 0.32, n: 4.4 }, { z: 2.36, w: w * 0.8, lo: -0.12, hi: 0.24, n: 4 },
      ], k.paint, 48);
      t.loft([
        { z: -1.75, w: 0.62, lo: 0.46, hi: 0.52, n: 4 }, { z: -1.5, w: 0.68, lo: 0.46, hi: 0.72, n: 4.6, top: 0.8 }, { z: -0.7, w: 0.73, lo: 0.46, hi: 0.98, n: 5.2, top: 0.78 },
        { z: -0.15, w: 0.74, lo: 0.46, hi: 1.02, n: 5.2, top: 0.78 }, { z: 0.35, w: 0.72, lo: 0.46, hi: 0.86, n: 5, top: 0.8 }, { z: 0.72, w: 0.68, lo: 0.46, hi: 0.54, n: 4.4, top: 0.9 }, { z: 0.82, w: 0.62, lo: 0.46, hi: 0.48, n: 4 },
      ], s.glass, 42);
      t.loft([{ z: -1.25, w: 0.56, lo: 0.82, hi: 0.86, n: 3 }, { z: -0.7, w: 0.62, lo: 0.95, hi: 1.035, n: 3.4 }, { z: -0.1, w: 0.62, lo: 0.98, hi: 1.065, n: 3.4 }, { z: 0.15, w: 0.58, lo: 0.93, hi: 0.99, n: 3 }], k.paint, 28);
      t.both(d => {
        strut(k, k.paint, [d * 0.66, 0.52, 0.76], [d * 0.6, 1.0, 0.18], 0.05, 0.09);
        strut(k, k.paint, [d * 0.7, 0.5, -1.62], [d * 0.62, 0.84, -1.2], 0.05, 0.12);
        for (const z of [0.72, -0.85]) t.box(0.006, 0.62, 0.012, s.trim, d * (w - 0.004), 0.17, z);
        t.box(0.025, 0.035, 0.18, s.chrome, d * (w + 0.002), 0.36, -0.55);
        t.box(0.16, 0.1, 0.1, k.paint, d * (w + 0.04), 0.6, 0.62);
        // hip line over the rear wheel
        const hip = t.loft([{ z: -2.0, w: 0.02, lo: 0.2, hi: 0.4 }, { z: -1.4, w: 0.08, lo: 0.1, hi: 0.5 }, { z: -0.9, w: 0.08, lo: 0.1, hi: 0.5 }, { z: -0.4, w: 0.02, lo: 0.2, hi: 0.44 }], k.paint, 18); hip.position.x = d * (w - 0.03);
        // recessed round headlights and quad round tail lights
        t.cyl(0.12, 0.12, 0.08, s.trim, d * 0.62, 0.22, 2.3, Math.PI / 2); t.cyl(0.095, 0.095, 0.02, s.lens, d * 0.62, 0.22, 2.35, Math.PI / 2);
        t.cyl(0.07, 0.07, 0.02, s.lens, d * 0.38, 0.22, 2.33, Math.PI / 2);
        for (const x of [0.62, 0.38]) t.cyl(0.085, 0.085, 0.04, k.brake, d * x, 0.3, -2.22, Math.PI / 2);
        t.cyl(0.06, 0.065, 0.16, s.chrome, d * 0.55, -0.24, -2.2, Math.PI / 2); t.cyl(0.06, 0.065, 0.16, s.chrome, d * 0.4, -0.24, -2.2, Math.PI / 2);
        t.box(0.05, 0.07, 2.2, s.trim, d * (w - 0.012), -0.24, 0.0);
      });
      // bonnet bulge with scoop, black grille, ducktail, accent stripes
      t.loft([{ z: 0.85, w: 0.3, lo: 0.47, hi: 0.5 }, { z: 1.3, w: 0.36, lo: 0.47, hi: 0.58 }, { z: 1.9, w: 0.36, lo: 0.44, hi: 0.52 }, { z: 2.15, w: 0.3, lo: 0.4, hi: 0.43 }], k.paint, 24);
      t.box(0.36, 0.1, 0.2, s.trim, 0, 0.6, 1.5); t.box(0.32, 0.06, 0.02, k.mat(0x050505, { rough: 1 }), 0, 0.6, 1.61);
      t.box(1.5, 0.22, 0.05, s.trim, 0, 0.18, 2.34); for (let i = 0; i < 5; i++) t.box(1.46, 0.012, 0.02, s.steel, 0, 0.09 + i * 0.045, 2.36);
      t.box(1.68, 0.05, 0.22, k.paint, 0, 0.53, -2.08, -0.25);
      for (const x of [-0.13, 0.13]) { t.loft([{ z: -2.0, w: 0.075, lo: 0.535, hi: 0.548, n: 2 }, { z: -1.45, w: 0.075, lo: 0.535, hi: 0.548, n: 2 }], k.accent, 8).position.x = x; t.loft([{ z: 0.86, w: 0.075, lo: 0.503, hi: 0.516, n: 2 }, { z: 1.3, w: 0.075, lo: 0.583, hi: 0.596, n: 2 }, { z: 1.9, w: 0.075, lo: 0.523, hi: 0.536, n: 2 }, { z: 2.18, w: 0.075, lo: 0.433, hi: 0.446, n: 2 }], k.accent, 8).position.x = x; t.box(0.15, 0.012, 1.0, k.accent, x, 1.068, -0.42); }
      t.box(1.84, 0.12, 0.12, s.trim, 0, -0.18, 2.32); t.box(1.84, 0.12, 0.12, s.trim, 0, -0.16, -2.2);
      plate(k, 2.39, -0.08); plate(k, -2.24, 0.12);
      arches(k, k.paint, w + 0.006);
    },
  },
  {
    id: 'classic', name: 'Marina 74', price: 2600, paintable: true, desc: '70s grand tourer: chrome bumpers, vinyl roof and a lazy straight-six that loves a long slide.', wheels: { out: 0.04, rim: 'steel', whitewall: true, rimColor: 0xd9dde2 },
    stats: { speed: 6, accel: 5, boost: 4, grip: 5, handling: 5, drift: 6 }, tune: { mass: 1250 }, sound: 'v8', kind: 'Classic coupe',
    build: k => {
      const t = tools(k), s = stock(k), w = 0.88;
      t.loft([
        { z: -2.25, w: w * 0.96, lo: -0.14, hi: 0.44, n: 7 }, { z: -2.12, w, lo: -0.24, hi: 0.5, n: 8, top: 0.97 }, { z: -0.6, w, lo: -0.26, hi: 0.5, n: 8, top: 0.97 },
        { z: 1.4, w, lo: -0.26, hi: 0.48, n: 8, top: 0.97 }, { z: 2.18, w: w * 0.99, lo: -0.24, hi: 0.44, n: 7.5 }, { z: 2.28, w: w * 0.95, lo: -0.16, hi: 0.38, n: 6 },
      ], k.paint, 48);
      t.loft([
        { z: -1.25, w: 0.7, lo: 0.47, hi: 0.52, n: 5 }, { z: -1.05, w: 0.76, lo: 0.47, hi: 0.92, n: 6, top: 0.84 }, { z: -0.45, w: 0.78, lo: 0.47, hi: 1.02, n: 6.5, top: 0.83 },
        { z: 0.2, w: 0.78, lo: 0.47, hi: 1.01, n: 6.5, top: 0.83 }, { z: 0.62, w: 0.74, lo: 0.47, hi: 0.6, n: 5.5, top: 0.9 }, { z: 0.72, w: 0.7, lo: 0.47, hi: 0.5, n: 5 },
      ], s.glass, 40);
      t.loft([{ z: -1.0, w: 0.66, lo: 0.88, hi: 0.94, n: 4 }, { z: -0.8, w: 0.7, lo: 0.98, hi: 1.05, n: 4.6 }, { z: 0.15, w: 0.7, lo: 0.98, hi: 1.05, n: 4.6 }, { z: 0.3, w: 0.66, lo: 0.93, hi: 0.98, n: 4 }], k.accent, 30); // vinyl roof
      t.both(d => {
        strut(k, s.chrome, [d * 0.74, 0.5, 0.66], [d * 0.66, 1.0, 0.24], 0.04, 0.05);
        strut(k, k.paint, [d * 0.76, 0.5, -1.1], [d * 0.67, 1.0, -0.75], 0.05, 0.22);
        t.box(0.006, 0.6, 0.012, s.trim, d * (w - 0.004), 0.18, 0.78); t.box(0.006, 0.6, 0.012, s.trim, d * (w - 0.004), 0.18, -0.85);
        t.box(0.02, 0.03, 4.3, s.chrome, d * (w + 0.003), 0.3, 0.0); // chrome waist line
        t.box(0.02, 0.04, 0.16, s.chrome, d * (w + 0.003), 0.4, -0.5);
        t.cyl(0.05, 0.03, 0.12, s.chrome, d * (w + 0.04), 0.58, 0.55, 0, Math.PI / 2);
        for (const x of [0.6, 0.38]) { t.cyl(0.09, 0.09, 0.06, s.chrome, d * x, 0.24, 2.29, Math.PI / 2); t.cyl(0.075, 0.075, 0.02, s.lens, d * x, 0.24, 2.32, Math.PI / 2); }
        t.box(0.36, 0.13, 0.04, k.brake, d * 0.55, 0.3, -2.27);
        t.cyl(0.045, 0.05, 0.14, s.chrome, d * 0.45, -0.22, -2.25, Math.PI / 2);
      });
      t.box(1.0, 0.18, 0.04, s.trim, 0, 0.24, 2.3); for (let i = 0; i < 4; i++) t.box(0.98, 0.012, 0.02, s.chrome, 0, 0.17 + i * 0.045, 2.32);
      t.box(1.86, 0.12, 0.14, s.chrome, 0, -0.08, 2.33); t.box(1.86, 0.12, 0.14, s.chrome, 0, -0.06, -2.3); // chrome bumpers
      plate(k, 2.41, -0.08); plate(k, -2.38, 0.12);
      arches(k, k.paint, w + 0.006);
    },
  },
  {
    id: 'rally', name: 'Stage Rally', price: 3000, paintable: true, desc: 'All-wheel-drive stage car: grips on every surface and launches hard out of hairpins.', wheels: { out: 0.13, width: 1.15, rim: 'five', rimColor: 0xe9e4d4 },
    stats: { speed: 5, accel: 7, boost: 5, grip: 7, handling: 6, drift: 2 }, tune: { offroadGrip: 0.95, roughDrag: 0.6 }, sound: 'turbo', kind: 'Rally car',
    build: k => {
      const t = tools(k), s = stock(k), carbon = k.mat(0x1c1e22, { metal: 0.35, rough: 0.35, coat: 0.6 });
      saloon(k, k.paint, s, { hatch: true });
      for (const z of [FRONT, REAR]) t.both(d => { const a = t.loft([{ z: z - 0.62, w: 0.05, lo: 0, hi: 0.25 }, { z: z - 0.34, w: 0.14, lo: 0.02, hi: 0.42 }, { z, w: 0.17, lo: 0.16, hi: 0.47 }, { z: z + 0.34, w: 0.14, lo: 0.02, hi: 0.42 }, { z: z + 0.62, w: 0.05, lo: 0, hi: 0.25 }], k.paint, 20); a.position.x = d * 0.86; });
      arches(k, carbon, 1.0, 0.43, [FRONT, REAR], 0.02);
      t.box(1.62, 0.035, 0.42, carbon, 0, 1.24, -1.78, 0.1); t.both(d => { t.box(0.03, 0.4, 0.3, carbon, d * 0.5, 1.05, -1.74, 0.3); t.box(0.03, 0.22, 0.46, carbon, d * 0.82, 1.24, -1.78); t.box(0.28, 0.26, 0.03, s.rubber, d * 0.86, -0.3, -1.62); t.box(0.02, 0.16, 1.5, s.white, d * 0.872, 0.16, 0.02); });
      t.loft([{ z: -0.5, w: 0.14, lo: 1.1, hi: 1.16 }, { z: -0.15, w: 0.22, lo: 1.1, hi: 1.24 }, { z: 0.05, w: 0.22, lo: 1.08, hi: 1.23 }], carbon, 20);
      t.box(1.16, 0.16, 0.14, carbon, 0, 0.36, 1.86); for (const x of [-0.42, -0.14, 0.14, 0.42]) { t.cyl(0.125, 0.11, 0.14, s.trim, x, 0.41, 1.92, Math.PI / 2); t.cyl(0.105, 0.105, 0.02, s.lens, x, 0.41, 1.995, Math.PI / 2); }
      t.box(1.42, 0.04, 0.4, carbon, 0, -0.26, 1.94); t.cyl(0.2, 0.2, 0.012, s.white, 0.878, 0.2, -0.32, 0, Math.PI / 2); t.cyl(0.2, 0.2, 0.012, s.white, -0.878, 0.2, -0.32, 0, Math.PI / 2);
      t.cyl(0.008, 0.008, 0.6, s.trim, 0.2, 1.4, -0.9, -0.3);
    },
  },
  {
    id: 'volt', name: 'Volt EV', price: 3200, paintable: true, desc: 'Electric saloon: instant, silent launches out of every corner, but a small boost battery and modest top speed.', wheels: { out: 0.04, width: 1.1, rim: 'multi', rimColor: 0x3a3f46 },
    stats: { speed: 5, accel: 10, boost: 3, grip: 6, handling: 6, drift: 2 }, tune: { mass: 1500, roadTyres: 0.9 }, sound: 'race', kind: 'Electric',
    build: k => {
      const t = tools(k), s = stock(k), led = k.mat(0xeaf6ff, { rough: 0.1, glow: 1, coat: 1 }), black = k.mat(0x0d0f12, { metal: 0.3, rough: 0.2, coat: 1 });
      saloon(k, k.paint, s);
      // smooth grille-less nose, full-width light bars, glass roof, aero covers
      t.box(1.2, 0.2, 0.06, k.paint, 0, 0.12, 2.1); t.box(1.5, 0.025, 0.04, led, 0, 0.32, 2.07);
      t.box(1.5, 0.03, 0.04, k.brake, 0, 0.42, -2.09);
      t.loft([{ z: -0.9, w: 0.6, lo: 1.03, hi: 1.12, n: 3.4 }, { z: -0.4, w: 0.62, lo: 1.06, hi: 1.16, n: 3.6 }, { z: 0.05, w: 0.6, lo: 1.03, hi: 1.12, n: 3.4 }], black, 28);
      t.box(1.1, 0.06, 0.08, black, 0, -0.12, 2.1); t.box(0.04, 0.012, 0.6, k.accent, 0, 0.53, 1.4);
    },
  },
  {
    id: 'trophy', name: 'Dune Trophy', price: 3600, paintable: true, desc: 'Long-travel desert truck: soaks up jumps, grips off-road and flies further.', wheels: { front: 1.22, rear: 1.22, width: 1.4, out: 0.24, rim: 'lug', rimColor: 0x2a2c30 },
    stats: { speed: 6, accel: 5, boost: 8, grip: 5, handling: 3, drift: 5 }, tune: { offroadGrip: 0.92, roughDrag: 0.5, springK: 27000, damperC: 2700, restLength: 0.55, airTorque: 4.6, jumpVel: 7.4, mass: 1350 }, sound: 'truck', kind: 'Trophy truck',
    build: k => {
      const t = tools(k), s = stock(k), tube = k.mat(0x1d1f23, { metal: 0.6, rough: 0.4 }), led = k.mat(0xfff6dc, { rough: 0.1, glow: 1.2, coat: 1 });
      // fibreglass nose, cab and bed sides, sitting high on the long-travel suspension
      t.loft([{ z: 0.0, w: 0.86, lo: 0.0, hi: 0.62, n: 5 }, { z: 1.2, w: 0.86, lo: 0.0, hi: 0.58, n: 5, top: 0.94 }, { z: 1.9, w: 0.8, lo: 0.05, hi: 0.44, n: 4 }, { z: 2.18, w: 0.66, lo: 0.12, hi: 0.32, n: 3.4 }], k.paint, 40);
      t.loft([{ z: -0.95, w: 0.8, lo: 0.6, hi: 0.64, n: 5 }, { z: -0.8, w: 0.82, lo: 0.6, hi: 1.28, n: 6, top: 0.86 }, { z: 0.15, w: 0.82, lo: 0.6, hi: 1.3, n: 6, top: 0.86 }, { z: 0.6, w: 0.8, lo: 0.6, hi: 0.86, n: 5, top: 0.9 }, { z: 0.8, w: 0.76, lo: 0.6, hi: 0.64, n: 4 }], s.glass, 36);
      t.loft([{ z: -0.85, w: 0.7, lo: 1.24, hi: 1.3, n: 3 }, { z: -0.5, w: 0.74, lo: 1.27, hi: 1.34, n: 3.4 }, { z: 0.15, w: 0.73, lo: 1.25, hi: 1.32, n: 3.4 }], k.paint, 28);
      t.loft([{ z: -0.95, w: 0.86, lo: 0.0, hi: 0.66, n: 5 }, { z: 0.0, w: 0.86, lo: 0.0, hi: 0.66, n: 5 }], k.paint, 36);
      t.both(d => {
        t.box(0.06, 0.42, 1.55, k.paint, d * 0.83, 0.38, -1.72); // bed sides
        t.box(0.05, 0.72, 0.06, k.paint, d * 0.78, 0.98, 0.62, -0.5); // A-pillar
        strut(k, tube, [d * 0.62, 1.3, -0.92], [d * 0.62, 0.42, -2.42], 0.07, 0.07); // cage from the roof down to the rear shocks
        strut(k, tube, [d * 0.62, 0.9, -1.65], [d * 0.62, 0.36, -1.25], 0.05, 0.05);
        t.cyl(0.07, 0.07, 0.55, s.chrome, d * 0.62, 0.15, -1.25, 0.6); // rear shocks
        t.cyl(0.07, 0.07, 0.55, s.chrome, d * 0.62, 0.15, 1.2, -0.6); // front shocks
        t.box(0.16, 0.08, 0.06, led, d * 0.5, 0.38, 2.15, 0, d * 0.3);
        t.box(0.12, 0.2, 0.05, k.brake, d * 0.8, 0.5, -2.5);
        t.box(0.2, 0.06, 0.6, tube, d * 0.86, 0.02, 1.2); t.box(0.2, 0.06, 0.6, tube, d * 0.86, 0.02, -1.2); // fender flares
      });
      t.box(1.66, 0.06, 1.55, tube, 0, 0.18, -1.72); // bed floor
      t.box(1.6, 0.3, 0.06, k.paint, 0, 0.36, -2.5); // tailgate
      // spare tyre lying in the bed
      t.put(new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.14, 10, 22), s.rubber), 0, 0.42, -1.75, Math.PI / 2);
      t.cyl(0.2, 0.2, 0.12, s.steel, 0, 0.42, -1.75);
      // roof light bar and front bumper tube
      t.box(1.4, 0.12, 0.14, tube, 0, 1.42, 0.12); for (let i = 0; i < 6; i++) t.box(0.18, 0.08, 0.02, led, -0.55 + i * 0.22, 1.42, 0.2);
      t.cyl(0.04, 0.04, 1.5, tube, 0, 0.12, 2.22, 0, Math.PI / 2); t.both(d => t.cyl(0.035, 0.035, 0.4, tube, d * 0.6, 0.25, 2.1, -0.5));
      t.box(0.6, 0.1, 0.03, s.trim, 0, 0.3, 2.19); // grille
      t.cyl(0.012, 0.012, 1.0, tube, -0.55, 1.85, -0.4, -0.2); // whip antenna
      t.box(0.08, 0.3, 0.06, k.mat(0xef6a4c, { rough: 0.5 }), -0.55, 2.4, -0.48);
      plate(k, -2.54, 0.36);
    },
  },
  {
    id: 'touring', name: 'Touring Coupe', price: 4000, paintable: true, desc: 'Wide-arch circuit racer on slick tyres: superb grip and turn-in on tarmac, lost on loose surfaces.', wheels: { out: 0.15, width: 1.3, rim: 'multi', rimColor: 0x16181b },
    stats: { speed: 6, accel: 6, boost: 4, grip: 8, handling: 7, drift: 1 }, tune: { roadTyres: 0.68, downforce: 3.0 }, sound: 'race', kind: 'Touring car',
    build: k => {
      const t = tools(k), s = stock(k), carbon = k.mat(0x16181b, { metal: 0.35, rough: 0.32, coat: 0.6 });
      saloon(k, k.paint, s, { wide: 0.03 });
      for (const z of [FRONT, REAR]) t.both(d => { const a = t.loft([{ z: z - 0.66, w: 0.04, lo: -0.04, hi: 0.24 }, { z: z - 0.36, w: 0.16, lo: -0.06, hi: 0.44 }, { z, w: 0.19, lo: 0.1, hi: 0.48 }, { z: z + 0.36, w: 0.16, lo: -0.06, hi: 0.44 }, { z: z + 0.66, w: 0.04, lo: -0.04, hi: 0.24 }], k.paint, 22); a.position.x = d * 0.88; });
      arches(k, carbon, 1.05, 0.44, [FRONT, REAR], 0.02);
      t.box(1.84, 0.035, 0.3, carbon, 0, -0.28, 2.06); t.both(d => { t.box(0.26, 0.02, 0.14, carbon, d * 0.8, -0.04, 2.0, 0, 0, d * -0.3); t.box(0.06, 0.08, 1.6, carbon, d * 1.04, -0.24, 0.0); });
      t.box(1.8, 0.04, 0.34, carbon, 0, 1.08, -1.9, 0.08); t.both(d => { t.box(0.03, 0.26, 0.4, carbon, d * 0.9, 1.06, -1.9); t.box(0.05, 0.34, 0.07, carbon, d * 0.4, 0.84, -1.86, -0.2); });
      t.both(d => { t.box(0.02, 0.2, 2.0, k.accent, d * 0.885, 0.2, -0.1); t.cyl(0.24, 0.24, 0.012, s.white, d * 0.89, 0.3, -0.3, 0, Math.PI / 2); });
      t.box(0.2, 0.06, 0.25, carbon, 0, 1.15, 0.05); t.box(0.06, 0.06, 0.1, k.mat(0xd81f26, { rough: 0.3 }), 0.45, -0.2, 2.14);
    },
  },
  {
    id: 'police', name: 'Interceptor', price: 4500, paintable: false, desc: 'Pursuit saloon with a tuned V8 and the biggest boost tank, but a handful in the bends.', wheels: { out: 0.05, rim: 'steel', rimColor: 0x2a2c30 },
    stats: { speed: 7, accel: 6, boost: 8, grip: 4, handling: 4, drift: 2 }, tune: { mass: 1400 }, sound: 'v8', kind: 'Pursuit car',
    build: k => {
      const t = tools(k), s = stock(k);
      saloon(k, k.mat(0x0e1116, { metal: 0.2, rough: 0.25, coat: 1 }), s);
      t.both(d => { t.box(0.012, 0.5, 1.75, s.white, d * 0.862, 0.2, -0.12); t.box(0.016, 0.05, 1.75, k.mat(0x2f62d8, { rough: 0.3 }), d * 0.864, 0.2, -0.12); t.cyl(0.05, 0.05, 0.1, s.chrome, d * 0.86, 0.72, 0.86, Math.PI / 2); });
      t.loft([{ z: -0.9, w: 0.58, lo: 1.03, hi: 1.115, n: 3.4 }, { z: -0.4, w: 0.6, lo: 1.05, hi: 1.155, n: 3.6 }, { z: 0.05, w: 0.59, lo: 1.02, hi: 1.115, n: 3.4 }], s.white, 28);
      const red = k.mat(0xd81f26, { rough: 0.12, glow: 1, coat: 1 }), blue = k.mat(0x1f52e0, { rough: 0.12, glow: 1, coat: 1 });
      t.box(1.12, 0.05, 0.28, s.trim, 0, 1.18, -0.36); t.box(0.5, 0.11, 0.26, red, 0.3, 1.25, -0.36); t.box(0.5, 0.11, 0.26, blue, -0.3, 1.25, -0.36); t.box(0.12, 0.11, 0.26, s.white, 0, 1.25, -0.36);
      for (const y of [0.02, 0.24]) t.cyl(0.03, 0.03, 1.1, s.trim, 0, y, 2.24, 0, Math.PI / 2); t.both(d => t.box(0.05, 0.42, 0.14, s.trim, d * 0.38, 0.1, 2.18));
      k.anim(q => { const on = Math.sin(q * 14) > 0; red.emissiveIntensity = on ? 2.2 : 0.05; blue.emissiveIntensity = on ? 0.05 : 2.2; });
    },
  },
  {
    id: 'gt', name: 'Vanta GT', price: 6000, paintable: true, desc: 'Mid-engine supercar: huge straight-line pace on tarmac, low road tyres struggle on dirt and snow.', wheels: { front: 1.04, rear: 1.1, out: 0.1, width: 1.3, rim: 'multi', rimColor: 0x24272c },
    stats: { speed: 8, accel: 7, boost: 4, grip: 7, handling: 6, drift: 1 }, tune: { roadTyres: 0.7 }, sound: 'race', kind: 'Supercar',
    build: k => {
      const t = tools(k), s = stock(k), carbon = k.mat(0x16181b, { metal: 0.35, rough: 0.32, coat: 0.6 }), led = k.mat(0xeaf6ff, { rough: 0.1, glow: 0.9, coat: 1 });
      t.loft([
        { z: -2.12, w: 0.8, lo: -0.12, hi: 0.36, n: 4 }, { z: -1.98, w: 0.95, lo: -0.27, hi: 0.47, n: 4.8 }, { z: -1.2, w: 1.0, lo: -0.3, hi: 0.5, n: 5, top: 0.9 },
        { z: -0.2, w: 0.95, lo: -0.3, hi: 0.42, n: 5, top: 0.88 }, { z: 0.85, w: 0.98, lo: -0.3, hi: 0.4, n: 5, top: 0.9 }, { z: 1.65, w: 0.94, lo: -0.28, hi: 0.3, n: 4.4 },
        { z: 2.08, w: 0.82, lo: -0.25, hi: 0.13, n: 3.4 }, { z: 2.2, w: 0.62, lo: -0.2, hi: 0.03, n: 3 },
      ], k.paint, 48);
      t.loft([
        { z: -1.6, w: 0.5, lo: 0.36, hi: 0.42, n: 4 }, { z: -1.25, w: 0.64, lo: 0.36, hi: 0.72, n: 4.6, top: 0.74 }, { z: -0.45, w: 0.69, lo: 0.34, hi: 0.88, n: 5, top: 0.7 },
        { z: 0.15, w: 0.69, lo: 0.33, hi: 0.83, n: 5, top: 0.72 }, { z: 0.78, w: 0.63, lo: 0.31, hi: 0.42, n: 4 }, { z: 0.98, w: 0.56, lo: 0.3, hi: 0.33, n: 3.6 },
      ], s.glass, 40);
      t.loft([{ z: -1.12, w: 0.44, lo: 0.7, hi: 0.75, n: 3 }, { z: -0.6, w: 0.52, lo: 0.82, hi: 0.9, n: 3.4 }, { z: 0.0, w: 0.52, lo: 0.8, hi: 0.87, n: 3.4 }, { z: 0.28, w: 0.42, lo: 0.73, hi: 0.77, n: 3 }], k.paint, 28);
      t.both(d => {
        t.box(0.04, 0.2, 0.62, carbon, d * 0.97, 0.12, -0.72); // side intake
        t.box(0.36, 0.035, 0.08, led, d * 0.6, 0.13, 2.06, 0, d * 0.42); // slim LED headlight
        t.box(0.16, 0.08, 0.06, s.trim, d * 0.74, 0.1, 2.0, 0, d * 0.5);
        t.box(0.15, 0.08, 0.1, k.paint, d * 0.78, 0.5, 0.75); // mirrors
        t.box(0.05, 0.06, 1.9, carbon, d * 0.985, -0.25, 0.0); // side skirt
        t.cyl(0.05, 0.055, 0.12, s.chrome, d * 0.18, -0.2, -2.1, Math.PI / 2); t.cyl(0.05, 0.055, 0.12, s.chrome, d * 0.32, -0.2, -2.1, Math.PI / 2);
      });
      t.box(1.5, 0.045, 0.04, k.brake, 0, 0.3, -2.11); // full-width tail light bar
      t.box(1.62, 0.12, 0.34, carbon, 0, -0.27, -1.98); for (let i = -3; i <= 3; i++) t.box(0.02, 0.14, 0.32, carbon, i * 0.2, -0.24, -2.02); // diffuser
      t.box(1.56, 0.03, 0.18, carbon, 0, -0.29, 2.1); // splitter
      t.box(1.5, 0.03, 0.26, carbon, 0, 0.5, -1.92, 0.12); t.both(d => t.box(0.03, 0.12, 0.2, carbon, d * 0.5, 0.43, -1.9)); // ducktail wing
      for (let i = 0; i < 5; i++) t.box(0.42, 0.012, 0.03, s.trim, 0, 0.405, 1.2 + i * 0.08); // bonnet vents
      plate(k, -2.14, 0.06);
      arches(k, k.paint, 0.985);
    },
  },
  {
    id: 'formula', name: 'Open Wheeler', price: 8000, paintable: true, desc: 'Single-seater on slicks: ferocious grip on tarmac, almost undriveable on loose surfaces.', wheels: { front: 1.0, rear: 1.06, width: 1.75, out: 0.16, rim: 'slick', rimColor: 0x15171a },
    stats: { speed: 7, accel: 7, boost: 3, grip: 8, handling: 7, drift: 1 }, tune: { mass: 820, roadTyres: 0.6 }, sound: 'race', kind: 'Race car',
    build: k => {
      const t = tools(k), s = stock(k), carbon = k.mat(0x15171a, { metal: 0.4, rough: 0.35, coat: 0.6 });
      t.loft([{ z: -1.95, w: 0.16, lo: -0.2, hi: 0.06, n: 3 }, { z: -1.3, w: 0.26, lo: -0.28, hi: 0.4, n: 3 }, { z: -0.6, w: 0.34, lo: -0.3, hi: 0.5, n: 3.2 }, { z: 0.1, w: 0.34, lo: -0.3, hi: 0.3, n: 3.6 }, { z: 0.9, w: 0.27, lo: -0.26, hi: 0.22, n: 3.4 }, { z: 1.7, w: 0.19, lo: -0.24, hi: 0.06, n: 3 }, { z: 2.25, w: 0.13, lo: -0.24, hi: -0.1, n: 2.6 }], k.paint, 36);
      t.loft([{ z: -0.85, w: 0.1, lo: 0.36, hi: 0.5, n: 3 }, { z: -0.5, w: 0.16, lo: 0.36, hi: 0.78, n: 2.6 }, { z: -0.36, w: 0.15, lo: 0.4, hi: 0.8, n: 2.6 }], k.paint, 24); t.ball(0.1, s.trim, 0, 0.66, -0.36, 1, 0.8, 0.3);
      t.both(d => {
        const pod = t.loft([{ z: -1.4, w: 0.06, lo: -0.28, hi: -0.1, n: 3 }, { z: -0.8, w: 0.2, lo: -0.3, hi: 0.08, n: 3.4 }, { z: 0.0, w: 0.26, lo: -0.3, hi: 0.2, n: 4 }, { z: 0.32, w: 0.24, lo: -0.26, hi: 0.18, n: 4 }], k.paint, 28); pod.position.x = d * 0.48; t.box(0.4, 0.3, 0.02, s.trim, d * 0.48, -0.04, 0.33);
        for (const [z, b] of [[FRONT, 0.2], [REAR, 0.2]]) for (const yy of [-0.02, -0.2]) for (const off of [-0.16, 0.16]) { const a = t.cyl(0.018, 0.018, 0.6, carbon, d * (0.28 + b), yy, z + off / 2, 0, Math.PI / 2, 8); a.rotation.y = d * off * 1.8; }
        t.box(0.02, 0.26, 0.5, carbon, d * 0.95, -0.28, 2.16); t.box(0.02, 0.62, 0.5, carbon, d * 0.6, 0.36, -1.98); t.box(0.1, 0.06, 0.08, carbon, d * 0.5, 0.36, 0.62);
        t.ringTube(0.3, 0.022, carbon, d * 0.0, 0.46, 0.1, Math.PI, 0).rotation.set(-Math.PI / 2, 0, 0);
      });
      t.cyl(0.022, 0.022, 0.26, carbon, 0, 0.36, 0.44); for (const [z, yy, c] of [[2.24, -0.33, 0.1], [2.1, -0.28, 0.2], [1.96, -0.22, 0.32]]) t.box(1.88, 0.015, 0.16, z > 2.2 ? k.paint : carbon, 0, yy, z, c);
      for (const [z, yy, c] of [[-1.92, 0.62, 0.1], [-2.06, 0.56, 0.45]]) t.box(1.2, 0.02, 0.24, z > -2 ? k.paint : carbon, 0, yy, z, c); t.box(0.04, 0.7, 0.2, carbon, 0, 0.22, -1.92); t.box(1.1, 0.14, 0.4, carbon, 0, -0.3, -1.9, 0.3);
      t.ball(0.15, k.mat(0xf3f4f5, { rough: 0.15, coat: 1 }), 0, 0.4, 0.0); t.box(0.24, 0.08, 0.1, k.mat(0x1b2f55, { metal: 0.6, rough: 0.1 }), 0, 0.42, 0.11); t.box(0.1, 0.14, 0.03, k.brake, 0, -0.08, -2.0);
    },
  },
  {
    id: 'apex', name: 'Apex R', price: 10000, paintable: true, desc: 'Track-only hypercar: unmatched top speed, but twitchy, heavy steering and hopeless off the tarmac.', wheels: { front: 1.04, rear: 1.12, out: 0.12, width: 1.4, rim: 'multi', rimColor: 0x16181b },
    stats: { speed: 9, accel: 7, boost: 6, grip: 5, handling: 4, drift: 1 }, tune: { downforce: 3.0, roadTyres: 0.68 }, sound: 'race', kind: 'Hypercar',
    build: k => {
      const t = tools(k), s = stock(k), carbon = k.mat(0x15171a, { metal: 0.4, rough: 0.3, coat: 0.7 }), led = k.mat(0xeaf6ff, { rough: 0.1, glow: 1, coat: 1 });
      t.loft([
        { z: -2.25, w: 0.86, lo: -0.16, hi: 0.3, n: 4.4 }, { z: -2.1, w: 0.98, lo: -0.28, hi: 0.4, n: 5, top: 0.92 }, { z: -1.2, w: 1.02, lo: -0.31, hi: 0.44, n: 5.2, top: 0.86 },
        { z: -0.3, w: 0.96, lo: -0.31, hi: 0.38, n: 5.2, top: 0.84 }, { z: 0.8, w: 0.99, lo: -0.31, hi: 0.32, n: 5, top: 0.86 }, { z: 1.6, w: 0.95, lo: -0.3, hi: 0.22, n: 4.4 },
        { z: 2.1, w: 0.84, lo: -0.28, hi: 0.08, n: 3.6 }, { z: 2.28, w: 0.64, lo: -0.25, hi: -0.02, n: 3 },
      ], k.paint, 52);
      // teardrop canopy
      t.loft([{ z: -1.25, w: 0.3, lo: 0.36, hi: 0.4, n: 3 }, { z: -0.9, w: 0.5, lo: 0.34, hi: 0.66, n: 4, top: 0.7 }, { z: -0.35, w: 0.62, lo: 0.32, hi: 0.8, n: 4.6, top: 0.66 }, { z: 0.2, w: 0.62, lo: 0.31, hi: 0.76, n: 4.6, top: 0.68 }, { z: 0.8, w: 0.52, lo: 0.29, hi: 0.4, n: 4 }, { z: 1.0, w: 0.4, lo: 0.28, hi: 0.3, n: 3.4 }], s.glass, 40);
      t.loft([{ z: -1.18, w: 0.22, lo: 0.4, hi: 0.44, n: 2.6 }, { z: -0.8, w: 0.4, lo: 0.6, hi: 0.69, n: 3 }, { z: -0.3, w: 0.46, lo: 0.75, hi: 0.83, n: 3.2 }, { z: 0.1, w: 0.44, lo: 0.72, hi: 0.79, n: 3 }, { z: 0.3, w: 0.34, lo: 0.66, hi: 0.7, n: 2.6 }], k.paint, 28);
      // engine cover fins and louvres
      t.box(0.03, 0.18, 1.0, k.paint, 0, 0.48, -1.6); for (let i = 0; i < 6; i++) t.box(0.7, 0.012, 0.05, carbon, 0, 0.45, -1.3 - i * 0.12, 0.25);
      t.both(d => {
        // huge side intakes, mirrors on stalks, slim LED lights
        t.loft([{ z: -1.3, w: 0.02, lo: -0.05, hi: 0.3 }, { z: -0.9, w: 0.12, lo: -0.1, hi: 0.32 }, { z: -0.5, w: 0.06, lo: -0.05, hi: 0.3 }], carbon, 16).position.x = d * 0.96;
        t.box(0.04, 0.3, 0.42, k.mat(0x050506, { rough: 1 }), d * 1.0, 0.1, -0.85);
        t.box(0.16, 0.07, 0.09, k.paint, d * 0.74, 0.48, 0.55); t.box(0.03, 0.12, 0.03, carbon, d * 0.66, 0.42, 0.55);
        t.box(0.42, 0.03, 0.06, led, d * 0.6, 0.08, 2.15, 0, d * 0.5); t.box(0.46, 0.07, 0.1, s.trim, d * 0.6, 0.06, 2.12, 0, d * 0.5);
        t.box(0.5, 0.03, 0.04, k.brake, d * 0.55, 0.3, -2.22, 0, d * -0.3);
        t.box(0.06, 0.08, 2.4, carbon, d * 1.0, -0.26, -0.1);
        t.box(0.03, 0.3, 0.5, carbon, d * 0.75, 1.1, -2.1); strut(k, carbon, [d * 0.36, 0.42, -1.75], [d * 0.36, 1.1, -2.0], 0.05, 0.12); // wing endplates + swan necks
      });
      t.box(1.5, 0.04, 0.42, carbon, 0, 1.12, -2.08, 0.14); t.box(1.5, 0.03, 0.18, carbon, 0, 1.2, -2.26, 0.55); // two-element wing
      t.box(1.5, 0.03, 0.28, carbon, 0, -0.29, 2.12); t.both(d => t.box(0.3, 0.02, 0.16, carbon, d * 0.86, -0.12, 2.06, 0, 0, d * -0.25)); // splitter + canards
      t.box(1.6, 0.12, 0.34, carbon, 0, -0.26, -2.1); for (let i = -3; i <= 3; i++) t.box(0.02, 0.14, 0.3, carbon, i * 0.2, -0.22, -2.12); // diffuser
      t.cyl(0.08, 0.09, 0.14, s.chrome, 0, 0.05, -2.24, Math.PI / 2); t.box(1.3, 0.025, 0.03, k.brake, 0, 0.36, -2.21);
      t.box(0.5, 0.02, 0.4, k.accent, 0, 0.33, 1.25, -0.08);
      arches(k, k.paint, 1.03, 0.44, [FRONT, REAR], 0.025);
    },
  },
  {
    id: 'aurora', name: 'Aurora GT', price: 0, supporter: true, paintable: true, desc: 'Low coupe with colour-shifting underglow. Supporter thank-you: drives like the Dart GTI.', wheels: { out: 0.06, width: 1.25, rim: 'multi', rimColor: 0x1c1e22 },
    stats: { speed: 5, accel: 5, boost: 4, grip: 6, handling: 6, drift: 3 }, sound: 'turbo', kind: 'Supporter car',
    build: k => {
      const t = tools(k), s = stock(k), carbon = k.mat(0x15171a, { metal: 0.4, rough: 0.3, coat: 0.7 });
      t.loft([{ z: -2.15, w: 0.8, lo: -0.06, hi: 0.42, n: 5 }, { z: -2.0, w: 0.9, lo: -0.24, hi: 0.5, n: 5 }, { z: -1.1, w: 0.94, lo: -0.28, hi: 0.52, n: 4.6, top: 0.9 }, { z: 0.2, w: 0.92, lo: -0.28, hi: 0.4, n: 4.4, top: 0.9 }, { z: 1.2, w: 0.9, lo: -0.27, hi: 0.26, n: 4, top: 0.92 }, { z: 1.95, w: 0.82, lo: -0.24, hi: 0.08, n: 3.6 }, { z: 2.2, w: 0.68, lo: -0.2, hi: -0.04, n: 3 }], k.paint, 48);
      t.loft([{ z: -1.25, w: 0.5, lo: 0.36, hi: 0.5, n: 4 }, { z: -0.9, w: 0.64, lo: 0.36, hi: 0.86, n: 4.4, top: 0.72 }, { z: -0.3, w: 0.68, lo: 0.32, hi: 0.92, n: 4.4, top: 0.72 }, { z: 0.35, w: 0.66, lo: 0.3, hi: 0.78, n: 4.2, top: 0.75 }, { z: 0.95, w: 0.6, lo: 0.24, hi: 0.36, n: 3.8 }], s.glass, 40);
      t.loft([{ z: -0.95, w: 0.44, lo: 0.82, hi: 0.86, n: 3 }, { z: -0.4, w: 0.47, lo: 0.88, hi: 0.94, n: 3.2 }, { z: 0.15, w: 0.44, lo: 0.82, hi: 0.86, n: 3 }], k.paint, 28);
      t.both(d => {
        const intake = t.loft([{ z: -1.3, w: 0.04, lo: 0.0, hi: 0.3 }, { z: -0.9, w: 0.1, lo: -0.02, hi: 0.32 }, { z: -0.55, w: 0.04, lo: 0.04, hi: 0.26 }], carbon, 18); intake.position.x = d * 0.89;
        t.box(0.34, 0.06, 0.12, s.lens, d * 0.52, 0.12, 2.02, 0, d * 0.35); t.box(0.7, 0.05, 0.06, k.brake, d * 0.36, 0.38, -2.12); t.box(0.14, 0.08, 0.1, k.paint, d * 0.86, 0.48, 0.42);
        t.cyl(0.06, 0.06, 0.12, s.chrome, d * 0.24, -0.14, -2.12, Math.PI / 2);
      });
      t.box(1.6, 0.04, 0.32, carbon, 0, 0.58, -1.95, 0.08); t.both(d => t.box(0.04, 0.18, 0.2, carbon, d * 0.6, 0.5, -1.9));
      t.box(1.5, 0.04, 0.3, carbon, 0, -0.27, 2.06); t.box(1.3, 0.08, 0.3, carbon, 0, -0.27, -2.02, -0.3); plate(k, -2.16, 0.14);
      const glow = k.mat(0x37e2ff, { glow: 2.2 });
      t.box(1.5, 0.02, 3.4, glow, 0, -0.31, 0).castShadow = false;
      arches(k, k.paint, 0.93);
      const c = new THREE.Color();
      k.anim(q => { c.setHSL((q * 0.07) % 1, 0.9, 0.55); glow.color.copy(c); glow.emissive.copy(c); });
    },
  },
  {
    id: 'goldrally', name: 'Golden Stage', price: 0, supporter: true, paintable: false, desc: 'The stage rally car in polished gold. Supporter thank-you: drives like the Dart GTI.', wheels: { out: 0.13, width: 1.15, rim: 'five', rimColor: 0xe8c45a },
    stats: { speed: 5, accel: 5, boost: 4, grip: 6, handling: 6, drift: 3 }, sound: 'turbo', kind: 'Supporter car',
    build: k => {
      const gold = k.mat(0xe2b54b, { metal: 1, rough: 0.22 });
      const rally = SHOP_CARS.find(c => c.id === 'rally')!;
      rally.build({ ...k, paint: gold });
    },
  },
  {
    id: 'woodie', name: 'Surf Woodie', price: 0, supporter: true, paintable: true, desc: 'Classic estate with wood panels and a board. Supporter thank-you: drives like the Pip.', wheels: { out: 0.05, rim: 'steel', whitewall: true, rimColor: 0xd9dde2 },
    stats: { speed: 4, accel: 4, boost: 4, grip: 5, handling: 6, drift: 4 }, sound: 'small', kind: 'Supporter car',
    build: k => {
      const t = tools(k), s = stock(k), wood = k.mat(0x9a5f30, { rough: 0.55, coat: 0.6 }), trimWood = k.mat(0xe2c79a, { rough: 0.5, coat: 0.5 });
      t.loft([{ z: -2.1, w: 0.82, lo: -0.18, hi: 0.5, n: 5 }, { z: -1.95, w: 0.88, lo: -0.27, hi: 0.56, n: 5.5 }, { z: 0.9, w: 0.88, lo: -0.27, hi: 0.54, n: 5.5 }, { z: 1.7, w: 0.86, lo: -0.25, hi: 0.44, n: 4.6, top: 0.95 }, { z: 2.08, w: 0.78, lo: -0.18, hi: 0.3, n: 3.8 }], k.paint, 44);
      t.loft([{ z: -2.05, w: 0.78, lo: 0.48, hi: 1.08, n: 6, top: 0.92 }, { z: -1.9, w: 0.82, lo: 0.48, hi: 1.12, n: 6, top: 0.88 }, { z: 0.2, w: 0.82, lo: 0.48, hi: 1.12, n: 6, top: 0.88 }, { z: 0.75, w: 0.78, lo: 0.48, hi: 0.66, n: 4.6, top: 0.92 }, { z: 0.95, w: 0.72, lo: 0.48, hi: 0.52, n: 4 }], s.glass, 40);
      t.loft([{ z: -2.0, w: 0.66, lo: 1.06, hi: 1.12, n: 3 }, { z: -1.8, w: 0.69, lo: 1.08, hi: 1.15, n: 3 }, { z: 0.1, w: 0.69, lo: 1.08, hi: 1.15, n: 3 }, { z: 0.3, w: 0.64, lo: 1.04, hi: 1.1, n: 3 }], k.paint, 28);
      t.both(d => {
        t.box(0.02, 0.5, 2.9, wood, d * 0.885, 0.2, -0.55); t.box(0.03, 0.05, 2.95, trimWood, d * 0.89, 0.46, -0.55); t.box(0.03, 0.05, 2.95, trimWood, d * 0.89, -0.05, -0.55);
        for (const z of [-1.95, -0.9, 0.1, 0.85]) t.box(0.035, 0.52, 0.05, trimWood, d * 0.892, 0.2, z);
        for (const z of [-1.9, -0.75, 0.3]) t.box(0.05, 0.62, 0.06, k.paint, d * 0.77, 0.8, z);
        t.cyl(0.14, 0.14, 0.06, s.chrome, d * 0.56, 0.24, 2.06, Math.PI / 2); t.cyl(0.115, 0.115, 0.02, s.lens, d * 0.56, 0.24, 2.09, Math.PI / 2); t.box(0.12, 0.2, 0.05, k.brake, d * 0.7, 0.34, -2.1);
        for (const z of [-1.6, -0.2]) t.box(0.05, 0.08, 0.06, s.chrome, d * 0.55, 1.2, z);
      });
      t.box(1.62, 0.18, 0.14, s.chrome, 0, -0.08, 2.1); t.box(1.62, 0.16, 0.12, s.chrome, 0, -0.08, -2.12); t.box(0.7, 0.18, 0.04, s.chrome, 0, 0.12, 2.12);
      for (let i = 0; i < 5; i++) t.box(0.64, 0.015, 0.02, s.trim, 0, 0.05 + i * 0.035, 2.14); plate(k, -2.14, 0.16);
      t.box(1.2, 0.04, 0.05, s.trim, 0, 1.23, -1.6); t.box(1.2, 0.04, 0.05, s.trim, 0, 1.23, -0.2);
      const board = t.loft([{ z: -2.3, w: 0.04, lo: 1.26, hi: 1.3, n: 2 }, { z: -1.9, w: 0.24, lo: 1.25, hi: 1.31, n: 2 }, { z: -0.6, w: 0.28, lo: 1.25, hi: 1.31, n: 2 }, { z: 0.5, w: 0.22, lo: 1.26, hi: 1.31, n: 2 }, { z: 0.85, w: 0.03, lo: 1.29, hi: 1.33, n: 2 }], k.mat(0x2fc0c8, { rough: 0.25, coat: 1 }), 24);
      board.position.y = 0.0;
      t.box(0.02, 0.012, 2.8, s.white, 0, 1.315, -0.7);
      arches(k, k.paint, 0.885);
    },
  },
];

/** Detailed wheel (tyre with rounded shoulders, rim, spokes, brake disc) of radius r and width w, axle along x; outer face towards `side`. */
export function buildWheel(k: Pick<Kit, 'mat'>, look: WheelLook, r: number, w: number, side: 1 | -1): THREE.Group {
  const g = new THREE.Group(), rim = look.rim ?? 'five';
  const rubber = k.mat(0x121315, { rough: 0.92 }), metal = k.mat(look.rimColor ?? 0xc4c8ce, { metal: 0.9, rough: 0.26 }), dark = k.mat(0x1b1d20, { metal: 0.5, rough: 0.5 });
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.x = rx; o.castShadow = true; g.add(o); return o; };
  const ri = rim === 'lug' ? r * 0.52 : rim === 'slick' ? r * 0.6 : r * 0.66, h = w / 2;
  const prof = [[ri, -h * 0.82], [r * 0.86, -h], [r * 0.965, -h * 0.88], [r, -h * 0.6], [r, h * 0.6], [r * 0.965, h * 0.88], [r * 0.86, h], [ri, h * 0.82], [ri, -h * 0.82]].map(([x, y]) => new THREE.Vector2(x, y));
  add(new THREE.LatheGeometry(prof, 36).rotateZ(Math.PI / 2), rubber);
  if (rim === 'lug') for (let i = 0; i < 22; i++) { const a = (i / 22) * Math.PI * 2; const o = add(new THREE.BoxGeometry(w * 0.52, r * 0.1, r * 0.1), rubber, (i % 2 ? 1 : -1) * w * 0.23, Math.cos(a) * r * 0.985, Math.sin(a) * r * 0.985, a); o.castShadow = false; }
  else if (rim !== 'slick') for (const x of [-0.3, 0, 0.3]) add(new THREE.TorusGeometry(r * 0.995, 0.006, 4, 36).rotateY(Math.PI / 2), dark, x * w);
  if (look.whitewall) add(new THREE.TorusGeometry(r * 0.8, r * 0.045, 6, 36).rotateY(Math.PI / 2), k.mat(0xf4f1e8, { rough: 0.7 }), side * h * 0.95);
  add(new THREE.CylinderGeometry(ri, ri, w * 0.78, 32, 1, true).rotateZ(Math.PI / 2), metal); // barrel
  add(new THREE.TorusGeometry(ri, r * 0.035, 8, 36).rotateY(Math.PI / 2), metal, side * h * 0.84);
  add(new THREE.CylinderGeometry(ri * 0.98, ri * 0.98, 0.01, 28).rotateZ(Math.PI / 2), dark, side * h * 0.1);
  add(new THREE.CylinderGeometry(ri * 0.72, ri * 0.72, 0.025, 28).rotateZ(Math.PI / 2), k.mat(0x8f949a, { metal: 1, rough: 0.35 }), side * h * 0.22); // brake disc
  const face = side * h * (rim === 'deep' ? 0.3 : 0.68);
  if (rim === 'steel') {
    add(new THREE.CylinderGeometry(ri * 0.95, ri * 0.8, 0.05, 28).rotateZ(Math.PI / 2 * -side), metal, face);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; add(new THREE.CylinderGeometry(ri * 0.1, ri * 0.1, 0.06, 10).rotateZ(Math.PI / 2), dark, face, Math.cos(a) * ri * 0.68, Math.sin(a) * ri * 0.68); }
  } else {
    const n = rim === 'five' || rim === 'deep' ? 5 : rim === 'slick' ? 9 : rim === 'lug' ? 6 : 10;
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; const o = add(new RoundedBoxGeometry(0.045, ri * 0.92, ri * (n > 8 ? 0.13 : 0.24), 1, 0.012), metal, face, Math.cos(a) * ri * 0.5, Math.sin(a) * ri * 0.5, a); o.castShadow = false; }
  }
  add(new THREE.CylinderGeometry(ri * 0.24, ri * 0.3, 0.07, 20).rotateZ(Math.PI / 2 * -side), metal, face + side * 0.02);
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2 + 0.3; add(new THREE.CylinderGeometry(0.014, 0.014, 0.05, 6).rotateZ(Math.PI / 2), dark, face + side * 0.035, Math.cos(a) * ri * 0.17, Math.sin(a) * ri * 0.17); }
  return g;
}

/**
 * Fuse a vehicle's static parts into one mesh per material, so a car with 200 parts draws in about a dozen calls.
 * Parts marked live() move on their own and are left alone; groups are fused within themselves.
 */
export function fuse(root: THREE.Object3D) {
  const by = new Map<THREE.Material, THREE.Mesh[]>();
  for (const o of [...root.children]) {
    const m = o as THREE.Mesh;
    if (m.isMesh) { if (!m.userData.live) { const a = by.get(m.material as THREE.Material) ?? []; a.push(m); by.set(m.material as THREE.Material, a); } }
    else if (o.children.length) fuse(o);
  }
  for (const [mat, list] of by) {
    if (list.length < 2) continue;
    const parts = list.map(m => {
      m.updateMatrix();
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal') g.deleteAttribute(n);
      g.applyMatrix4(m.matrix);
      return g;
    });
    const geo = mergeGeometries(parts);
    if (!geo) continue;
    parts.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = !mat.transparent;
    mesh.receiveShadow = true;
    for (const m of list) { root.remove(m); m.geometry.dispose(); }
    root.add(mesh);
  }
}
const w2 = (h: { w: number }) => h.w * 1.6;
const live = <T extends THREE.Object3D>(o: T): T => { o.userData.live = true; return o; };

export const shopCar = (id: string): ShopCar | undefined => SHOP_CARS.find(c => c.id === id);
