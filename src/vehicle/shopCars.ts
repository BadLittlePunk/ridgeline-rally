// Shop vehicles: original designs bought with in-game cash, built from smooth lofted bodywork
// with clear-coat paint, glass and metal that reflect the sky.
// Looks only. Every one of them uses exactly the same hitbox, wheels and physics.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type ShopBody = 'rally' | 'taxi' | 'icecream' | 'police' | 'hotrod' | 'tractor' | 'bus' | 'monster' | 'firetruck'
  | 'formula' | 'duck' | 'tank' | 'rocket' | 'shark' | 'ufo' | 'pirate' | 'aurora' | 'goldrally' | 'woodie';

/** Tools handed to each builder. Front is +z, left is +x, up is +y; the ground sits at y = -0.485. */
export interface Kit {
  body: THREE.Group;
  paint: THREE.Material;
  brake: THREE.Material;
  mat: (color: number, o?: MatOpts) => THREE.MeshStandardMaterial;
  /** register a per-frame animation (seconds) */
  anim: (f: (t: number) => void) => void;
}
export interface MatOpts { metal?: number; rough?: number; glow?: number; coat?: number; alpha?: number; flat?: boolean }

export type RimStyle = 'five' | 'multi' | 'steel' | 'lug' | 'slick' | 'deep';
export interface WheelLook { hidden?: boolean; front?: number; rear?: number; width?: number; out?: number; rim?: RimStyle; rimColor?: number; whitewall?: boolean }
export interface ShopCar { id: ShopBody; name: string; price: number; desc: string; paintable: boolean; wheels?: WheelLook; build: (k: Kit) => void; /** thank-you car for supporters (not for sale) */ supporter?: boolean }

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

export const SHOP_CARS: ShopCar[] = [
  {
    id: 'rally', name: 'Stage Rally', price: 800, paintable: true, desc: 'Wide-body stage car with carbon wing, roof scoop and light pod.', wheels: { out: 0.13, width: 1.15, rim: 'five', rimColor: 0xe9e4d4 },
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
    id: 'taxi', name: 'City Cab', price: 1000, paintable: false, desc: 'Glossy yellow saloon with checker trim and a lit roof sign.', wheels: { out: 0.05, rim: 'steel', rimColor: 0xc9ccd0 },
    build: k => {
      const t = tools(k), s = stock(k);
      saloon(k, k.mat(0xf2b90f, { metal: 0.1, rough: 0.3, coat: 1 }), s);
      t.both(d => { for (let r = 0; r < 2; r++) for (let i = 0; i < 22; i++) if ((i + r) % 2) t.put(new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.055, 0.075), s.trim), d * 0.862, 0.31 - r * 0.055, -0.84 + i * 0.075); });
      t.box(0.78, 0.2, 0.26, k.mat(0xfff3c8, { rough: 0.3, glow: 0.55 }), 0, 1.27, -0.36); t.box(0.84, 0.05, 0.3, s.trim, 0, 1.16, -0.36); t.box(0.4, 0.06, 0.005, s.trim, 0, 1.28, -0.228);
    },
  },
  {
    id: 'icecream', name: 'Ice Cream Van', price: 1500, paintable: true, desc: 'Round-nosed van with a serving hatch, awning and giant cone.', wheels: { out: 0.05, rim: 'steel', whitewall: true },
    build: k => {
      const t = tools(k), s = stock(k), cream = k.mat(0xfff3df, { rough: 0.35, coat: 0.8 }), pink = k.mat(0xff8fb0, { rough: 0.55 }), waffle = k.mat(0xc98a45, { rough: 0.8 });
      t.loft([{ z: -2.0, w: 0.78, lo: -0.2, hi: 0.55, n: 5 }, { z: -1.85, w: 0.87, lo: -0.28, hi: 0.62, n: 6 }, { z: 0.8, w: 0.87, lo: -0.28, hi: 0.62, n: 6 }, { z: 1.6, w: 0.86, lo: -0.28, hi: 0.6, n: 5 }, { z: 2.0, w: 0.78, lo: -0.22, hi: 0.5, n: 4 }, { z: 2.12, w: 0.66, lo: -0.12, hi: 0.38, n: 3.4 }], k.paint, 44);
      t.loft([{ z: -1.98, w: 0.78, lo: 0.5, hi: 1.5, n: 5 }, { z: -1.82, w: 0.86, lo: 0.5, hi: 1.62, n: 6, top: 0.94 }, { z: 0.7, w: 0.86, lo: 0.5, hi: 1.64, n: 6, top: 0.94 }, { z: 1.2, w: 0.84, lo: 0.5, hi: 1.5, n: 5, top: 0.9 }, { z: 1.7, w: 0.8, lo: 0.5, hi: 0.95, n: 4 }, { z: 1.9, w: 0.74, lo: 0.5, hi: 0.6, n: 4 }], cream, 44);
      t.loft([{ z: 0.95, w: 0.66, lo: 1.1, hi: 1.5, n: 5, top: 0.94 }, { z: 1.22, w: 0.72, lo: 0.86, hi: 1.5, n: 5, top: 0.9 }, { z: 1.7, w: 0.7, lo: 0.72, hi: 1.0, n: 4.4, top: 0.95 }, { z: 1.86, w: 0.64, lo: 0.66, hi: 0.72, n: 4 }], s.glass, 32);
      t.both(d => { t.box(0.03, 0.46, 0.6, s.glass, d * 0.83, 1.08, 0.95, 0, 0, d * 0.06); t.box(0.04, 0.07, 3.5, s.chrome, d * 0.875, 0.56, -0.15); t.cyl(0.15, 0.15, 0.1, s.chrome, d * 0.54, 0.28, 2.06, Math.PI / 2); t.cyl(0.125, 0.125, 0.03, s.lens, d * 0.54, 0.28, 2.12, Math.PI / 2); t.box(0.14, 0.26, 0.05, k.brake, d * 0.7, 0.36, -2.0); t.box(0.14, 0.2, 0.09, s.trim, d * 0.95, 0.95, 1.5); });
      t.box(0.04, 0.6, 1.3, s.glass, 0.84, 1.12, -0.55); t.box(0.22, 0.04, 1.4, s.chrome, 0.95, 0.8, -0.55);
      for (let i = 0; i < 7; i++) t.box(0.5, 0.03, 0.2, i % 2 ? s.white : pink, 1.06, 1.46, 0.05 - i * 0.2, 0, 0, -0.4);
      t.box(1.42, 0.12, 0.14, s.chrome, 0, -0.1, 2.02); t.box(1.5, 0.12, 0.1, s.chrome, 0, -0.14, -2.0); plate(k, 2.17, 0.02); plate(k, -2.02, 0.14);
      t.cone(0.36, 0.85, waffle, 0, 2.0, -0.6, Math.PI); t.ball(0.4, pink, 0, 2.5, -0.6, 1, 0.85, 1); t.ball(0.33, cream, 0.02, 2.82, -0.6, 1, 0.85, 1); t.ball(0.25, k.mat(0x7a4a30, { rough: 0.5 }), 0, 3.07, -0.6, 1, 0.8, 1); t.ball(0.09, k.mat(0xd0202c, { rough: 0.15, coat: 1 }), 0, 3.3, -0.6);
      arches(k, k.paint, 0.875);
    },
  },
  {
    id: 'police', name: 'Patrol Cruiser', price: 1800, paintable: false, desc: 'Two-tone pursuit saloon with push bar and flashing light bar.', wheels: { out: 0.05, rim: 'steel', rimColor: 0x2a2c30 },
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
    id: 'hotrod', name: 'Hot Rod', price: 2200, paintable: true, desc: 'Chopped coupe, open chrome V8 and fat whitewalls.', wheels: { front: 0.92, rear: 1.3, width: 1.5, out: 0.1, rim: 'deep', whitewall: true },
    build: k => {
      const t = tools(k), s = stock(k), o = k.mat(0xff6a13, { rough: 0.3, coat: 1 }), y = k.mat(0xffc61a, { rough: 0.3, coat: 1 });
      t.loft([{ z: -1.85, w: 0.42, lo: -0.16, hi: 0.36, n: 3 }, { z: -1.55, w: 0.62, lo: -0.2, hi: 0.55, n: 3.4 }, { z: -0.7, w: 0.66, lo: -0.2, hi: 0.6, n: 4 }, { z: 0.2, w: 0.58, lo: -0.18, hi: 0.56, n: 4 }, { z: 0.9, w: 0.4, lo: -0.14, hi: 0.4, n: 4 }, { z: 1.75, w: 0.32, lo: -0.1, hi: 0.36, n: 4 }], k.paint, 36);
      t.loft([{ z: -1.45, w: 0.52, lo: 0.45, hi: 0.55, n: 3.4 }, { z: -1.15, w: 0.58, lo: 0.45, hi: 0.9, n: 4, top: 0.85 }, { z: -0.5, w: 0.58, lo: 0.45, hi: 0.95, n: 4.4, top: 0.85 }, { z: 0.02, w: 0.56, lo: 0.45, hi: 0.88, n: 4, top: 0.88 }, { z: 0.2, w: 0.52, lo: 0.45, hi: 0.56, n: 3.4 }], k.paint, 32);
      t.box(0.82, 0.2, 0.03, s.glass, 0, 0.73, 0.12, -0.5); t.box(0.6, 0.16, 0.03, s.glass, 0, 0.72, -1.33, 0.6); t.both(d => { t.box(0.02, 0.2, 0.62, s.glass, d * 0.55, 0.73, -0.5, 0, 0, d * 0.16); });
      t.box(0.36, 0.3, 0.72, s.steel, 0, 0.42, 1.02); t.both(d => { t.box(0.2, 0.2, 0.72, s.chrome, d * 0.24, 0.56, 1.02, 0, 0, d * -0.7); for (let i = 0; i < 4; i++) { t.cyl(0.035, 0.03, 0.5, s.chrome, d * 0.5, 0.42, 0.76 + i * 0.18, 0.35, d * 1.0); } t.cyl(0.06, 0.06, 1.7, s.chrome, d * 0.7, -0.12, -0.1, Math.PI / 2); });
      t.box(0.3, 0.16, 0.5, s.chrome, 0, 0.72, 1.02); t.cyl(0.14, 0.14, 0.42, s.steel, 0, 0.86, 1.02, Math.PI / 2); t.box(0.34, 0.2, 0.34, s.chrome, 0, 1.0, 0.98); t.box(0.3, 0.14, 0.03, s.trim, 0, 1.02, 1.16);
      t.box(0.66, 0.5, 0.1, s.chrome, 0, 0.16, 1.82); for (let i = 0; i < 9; i++) t.box(0.02, 0.42, 0.04, s.trim, -0.24 + i * 0.06, 0.16, 1.88);
      t.both(d => {
        t.ball(0.15, s.chrome, d * 0.56, 0.3, 1.72, 1, 1, 1.15); t.cyl(0.12, 0.12, 0.03, s.lens, d * 0.56, 0.3, 1.88, Math.PI / 2); t.cyl(0.02, 0.02, 0.4, s.chrome, d * 0.4, 0.26, 1.72, 0, Math.PI / 2);
        t.cyl(0.025, 0.025, 1.0, s.chrome, d * 0.55, -0.1, 1.22, 0, Math.PI / 2); t.cyl(0.07, 0.07, 0.03, k.brake, d * 0.38, 0.16, -1.82, Math.PI / 2);
        for (const [m, z, l, yy, r] of [[o, 0.45, 0.9, 0.24, 0.1], [y, 0.5, 0.6, 0.24, 0.06], [o, 0.3, 0.7, 0.42, 0.07], [o, 0.3, 0.7, 0.06, 0.07]] as [THREE.Material, number, number, number, number][]) t.cone(r, l, m, d * 0.535, yy, z, -Math.PI / 2).scale.x = 0.25;
      });
    },
  },
  {
    id: 'tractor', name: 'Farm Tractor', price: 2500, paintable: true, desc: 'Glass cab, exhaust stack and huge lugged tyres.', wheels: { front: 1.1, rear: 1.85, width: 1.6, out: 0.12, rim: 'lug', rimColor: 0xf0c230 },
    build: k => {
      const t = tools(k), s = stock(k), y = k.mat(0xf0c230, { rough: 0.4, coat: 0.6 });
      t.loft([{ z: 0.0, w: 0.42, lo: 0.1, hi: 0.78, n: 5 }, { z: 0.9, w: 0.42, lo: 0.08, hi: 0.76, n: 5 }, { z: 1.7, w: 0.39, lo: 0.1, hi: 0.68, n: 4.4 }, { z: 1.98, w: 0.34, lo: 0.16, hi: 0.58, n: 3.6 }], k.paint, 36);
      t.box(0.56, 0.36, 0.04, s.trim, 0, 0.38, 1.99); for (let i = 0; i < 5; i++) t.box(0.5, 0.015, 0.02, s.steel, 0, 0.25 + i * 0.065, 2.02);
      t.box(0.5, 0.3, 2.9, s.trim, 0, 0.0, 0.3); t.box(0.7, 0.5, 0.9, s.steel, 0, 0.1, -0.9); t.box(0.9, 0.16, 0.3, s.trim, 0, -0.06, 1.95);
      t.box(1.16, 0.95, 1.12, s.glass, 0, 1.14, -0.72); t.loft([{ z: -1.5, w: 0.6, lo: 1.58, hi: 1.7, n: 4 }, { z: -0.72, w: 0.74, lo: 1.58, hi: 1.78, n: 4 }, { z: 0.08, w: 0.64, lo: 1.58, hi: 1.7, n: 4 }], k.paint, 32);
      t.both(d => {
        for (const z of [-0.17, -1.27]) t.box(0.07, 0.98, 0.07, s.trim, d * 0.57, 1.12, z);
        t.loft([{ z: -1.9, w: 0.2, lo: 0.6, hi: 0.68, n: 4 }, { z: -1.5, w: 0.22, lo: 0.95, hi: 1.02, n: 4 }, { z: -1.1, w: 0.22, lo: 1.02, hi: 1.09, n: 4 }, { z: -0.7, w: 0.2, lo: 0.95, hi: 1.02, n: 4 }, { z: -0.35, w: 0.18, lo: 0.62, hi: 0.69, n: 4 }], k.paint, 20).position.x = d * 0.86;
        t.box(0.1, 0.12, 0.06, s.lens, d * 0.22, 0.6, 1.9); t.box(0.14, 0.1, 0.06, s.lens, d * 0.5, 1.68, 0.06); t.box(0.14, 0.16, 0.05, k.brake, d * 0.72, 0.85, -1.85); t.box(0.02, 0.08, 1.5, y, d * 0.425, 0.5, 0.95); t.box(0.3, 0.03, 0.3, s.trim, d * 0.62, 0.1, -0.1);
      });
      t.cyl(0.05, 0.05, 0.9, s.chrome, 0.3, 1.1, 1.1); t.cyl(0.07, 0.07, 0.4, s.trim, 0.3, 0.95, 1.1); const flap = live(t.cyl(0.055, 0.055, 0.015, s.trim, 0.3, 1.56, 1.08));
      k.anim(q => { flap.rotation.x = -0.5 - Math.abs(Math.sin(q * 18)) * 0.35; });
    },
  },
  {
    id: 'bus', name: 'School Bus', price: 3000, paintable: false, desc: 'Full-length bus with rub rails, stop sign and warning lamps.', wheels: { out: 0.1, width: 1.2, rim: 'steel', rimColor: 0x2a2c30 },
    build: k => {
      const t = tools(k), s = stock(k), y = k.mat(0xf2a900, { rough: 0.32, coat: 0.9 });
      t.loft([{ z: -2.35, w: 0.82, lo: -0.15, hi: 1.5, n: 6 }, { z: -2.2, w: 0.93, lo: -0.25, hi: 1.68, n: 7, top: 0.96 }, { z: 1.2, w: 0.93, lo: -0.25, hi: 1.68, n: 7, top: 0.96 }, { z: 1.42, w: 0.9, lo: -0.25, hi: 1.58, n: 6, top: 0.95 }], y, 48);
      t.loft([{ z: 1.35, w: 0.8, lo: -0.22, hi: 0.74, n: 5 }, { z: 2.0, w: 0.74, lo: -0.2, hi: 0.66, n: 4.6 }, { z: 2.32, w: 0.66, lo: -0.14, hi: 0.52, n: 4 }, { z: 2.4, w: 0.56, lo: -0.06, hi: 0.4, n: 3.4 }], y, 40);
      t.box(1.5, 0.6, 0.04, s.glass, 0, 1.12, 1.44, -0.05); t.box(1.0, 0.45, 0.03, s.glass, 0, 1.1, -2.34);
      t.both(d => {
        for (let i = 0; i < 6; i++) t.box(0.02, 0.42, 0.46, s.glass, d * 0.918, 1.14, 1.0 - i * 0.56);
        for (const yy of [0.78, 0.5, 0.16]) t.box(0.025, 0.05, 3.5, s.trim, d * 0.93, yy, -0.45);
        t.cyl(0.12, 0.12, 0.05, s.lens, d * 0.52, 0.26, 2.37, Math.PI / 2); t.ringTube(0.12, 0.02, s.chrome, d * 0.52, 0.26, 2.39, Math.PI * 2, 0); t.cyl(0.09, 0.09, 0.04, k.brake, d * 0.66, 0.5, -2.36, Math.PI / 2);
        t.box(0.03, 0.03, 0.5, s.trim, d * 0.95, 0.9, 1.7, 0.3); t.box(0.04, 0.26, 0.16, s.trim, d * 1.0, 0.95, 1.92);
      });
      const lamps = [0.62, 0.36, -0.36, -0.62].map((x, i) => { const m = k.mat(i === 0 || i === 3 ? 0xd81f26 : 0xf0951d, { rough: 0.15, glow: 1 }); t.cyl(0.09, 0.09, 0.06, m, x, 1.55, 1.46, Math.PI / 2); return m; });
      t.box(0.86, 0.14, 0.03, s.trim, 0, 1.55, 1.455); t.box(0.7, 0.3, 0.04, s.trim, 0, 0.24, 2.39); for (let i = 0; i < 4; i++) t.box(0.64, 0.015, 0.02, s.chrome, 0, 0.14 + i * 0.07, 2.42);
      t.box(1.36, 0.16, 0.16, s.trim, 0, -0.1, 2.32); t.box(1.8, 0.16, 0.12, s.trim, 0, -0.14, -2.38);
      const sign = live(t.cyl(0.22, 0.22, 0.03, k.mat(0xc9202a, { rough: 0.4 }), 1.06, 0.95, 0.95, Math.PI / 2, 0, 8)); t.box(0.3, 0.06, 0.04, s.white, 1.06, 0.95, 0.95);
      arches(k, s.trim, 0.93); k.anim(q => { lamps.forEach((m, i) => { m.emissiveIntensity = (Math.sin(q * 6) > 0) === (i < 2) ? 1.8 : 0.1; }); sign.rotation.z = Math.sin(q * 1.5) * 0.05; });
    },
  },
  {
    id: 'monster', name: 'Monster Truck', price: 3500, paintable: true, desc: 'Lifted pickup on coil-overs with a tube chassis.', wheels: { front: 1.85, rear: 1.85, width: 2.1, out: 0.3, rim: 'lug', rimColor: 0xd0d3d8 },
    build: k => {
      const t = tools(k), s = stock(k), spring = k.mat(0xf2c21a, { rough: 0.35, coat: 0.6 });
      t.loft([{ z: -2.1, w: 0.74, lo: 0.75, hi: 1.22, n: 4.4 }, { z: -1.95, w: 0.82, lo: 0.66, hi: 1.28, n: 5 }, { z: 0, w: 0.82, lo: 0.64, hi: 1.28, n: 5 }, { z: 0.95, w: 0.82, lo: 0.64, hi: 1.26, n: 4.6 }, { z: 1.75, w: 0.8, lo: 0.66, hi: 1.18, n: 4.2 }, { z: 2.1, w: 0.7, lo: 0.74, hi: 1.04, n: 3.6 }], k.paint, 44);
      t.loft([{ z: -0.72, w: 0.68, lo: 1.15, hi: 1.28, n: 4 }, { z: -0.6, w: 0.72, lo: 1.15, hi: 1.82, n: 5, top: 0.8 }, { z: -0.1, w: 0.72, lo: 1.15, hi: 1.86, n: 5, top: 0.8 }, { z: 0.3, w: 0.72, lo: 1.15, hi: 1.78, n: 5, top: 0.82 }, { z: 0.85, w: 0.7, lo: 1.15, hi: 1.4, n: 4.2 }, { z: 1.02, w: 0.64, lo: 1.15, hi: 1.24, n: 4 }], s.glass, 40);
      t.loft([{ z: -0.66, w: 0.56, lo: 1.74, hi: 1.82, n: 3 }, { z: -0.2, w: 0.58, lo: 1.78, hi: 1.9, n: 3.4 }, { z: 0.32, w: 0.55, lo: 1.7, hi: 1.8, n: 3 }], k.paint, 28);
      t.box(1.36, 0.04, 1.18, s.trim, 0, 1.285, -1.35); t.both(d => {
        t.box(0.05, 0.72, 0.06, k.paint, d * 0.62, 1.52, 0.62, -0.8, 0, d * 0.2); t.box(0.06, 0.56, 0.14, k.paint, d * 0.63, 1.52, -0.6, 0.05, 0, d * 0.2);
        for (const z of [FRONT, REAR]) { for (let i = 0; i < 7; i++) t.put(new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.022, 6, 14), spring), d * 0.52, 0.24 + i * 0.07, z, Math.PI / 2); t.cyl(0.035, 0.035, 0.7, s.chrome, d * 0.52, 0.45, z); t.box(0.1, 0.1, 0.55, s.trim, d * 0.42, 0.18, z - Math.sign(z) * 0.3); }
        t.cyl(0.05, 0.05, 2.9, s.steel, d * 0.4, 0.5, 0, Math.PI / 2); t.cyl(0.035, 0.035, 0.95, s.trim, d * 0.55, 1.62, -0.9, 0.5);
        t.box(0.3, 0.14, 0.08, s.lens, d * 0.5, 0.98, 2.06, 0, d * 0.3); t.box(0.14, 0.26, 0.06, k.brake, d * 0.66, 1.0, -2.08); t.box(0.01, 0.4, 0.01, s.trim, d * 0.825, 0.98, 0.45); t.box(0.02, 0.04, 0.14, s.chrome, d * 0.83, 1.12, 0.0);
        for (let i = 0; i < 3; i++) t.cone(0.1 - i * 0.02, 0.9 - i * 0.15, spring, d * 0.822, 1.04 - i * 0.12, 0.9, -Math.PI / 2).scale.x = 0.15;
      });
      for (const x of [-0.42, -0.14, 0.14, 0.42]) { t.cyl(0.1, 0.09, 0.1, s.trim, x, 1.98, 0.02, Math.PI / 2); t.cyl(0.085, 0.085, 0.02, s.lens, x, 1.98, 0.08, Math.PI / 2); } t.cyl(0.03, 0.03, 1.2, s.trim, 0, 1.9, 0.02, 0, Math.PI / 2);
      for (const z of [FRONT, REAR]) { t.cyl(0.09, 0.09, 1.9, s.steel, 0, 0.18, z, 0, Math.PI / 2); t.ball(0.2, s.steel, 0, 0.18, z); } t.box(0.7, 0.2, 0.05, s.trim, 0, 0.96, 2.1); t.box(1.4, 0.14, 0.12, s.chrome, 0, 0.72, 2.12);
    },
  },
  {
    id: 'firetruck', name: 'Fire Engine', price: 4000, paintable: false, desc: 'Cab-over pumper with roller shutters, gauges and a ladder.', wheels: { out: 0.08, width: 1.25, rim: 'lug', rimColor: 0xd9dde2 },
    build: k => {
      const t = tools(k), s = stock(k), red = k.mat(0xb3121a, { metal: 0.1, rough: 0.24, coat: 1 }), gold = k.mat(0xe6b32a, { metal: 0.5, rough: 0.3 });
      t.loft([{ z: 0.62, w: 0.9, lo: -0.25, hi: 1.22, n: 6 }, { z: 1.7, w: 0.92, lo: -0.25, hi: 1.24, n: 6, top: 0.94 }, { z: 2.1, w: 0.88, lo: -0.22, hi: 1.1, n: 5, top: 0.92 }, { z: 2.24, w: 0.78, lo: -0.12, hi: 0.9, n: 4.4 }], red, 44);
      t.loft([{ z: -2.3, w: 0.86, lo: -0.2, hi: 1.05, n: 7 }, { z: -2.2, w: 0.92, lo: -0.25, hi: 1.12, n: 8 }, { z: 0.52, w: 0.92, lo: -0.25, hi: 1.12, n: 8 }], red, 44);
      t.loft([{ z: 1.95, w: 0.84, lo: 0.6, hi: 1.08, n: 6 }, { z: 2.14, w: 0.83, lo: 0.6, hi: 1.07, n: 6 }, { z: 2.24, w: 0.79, lo: 0.61, hi: 1.0, n: 6 }, { z: 2.27, w: 0.75, lo: 0.63, hi: 0.96, n: 6 }], s.glass, 36);
      t.both(d => {
        t.box(0.02, 0.4, 0.5, s.glass, d * 0.9, 0.84, 1.75); t.box(0.02, 0.4, 0.42, s.glass, d * 0.905, 0.84, 1.15);
        for (const z of [0.1, -0.62, -1.72]) { t.box(0.02, 0.62, 0.58, s.steel, d * 0.925, 0.66, z); for (let i = 0; i < 9; i++) t.box(0.006, 0.01, 0.56, s.trim, d * 0.937, 0.4 + i * 0.065, z); }
        t.box(0.022, 0.1, 4.2, s.white, d * 0.925, 0.2, 0); t.box(0.024, 0.02, 4.2, gold, d * 0.926, 0.27, 0);
        for (let i = 0; i < 3; i++) t.cyl(0.055, 0.055, 0.02, s.chrome, d * 0.94, 0.86 - i * 0.16, 0.56, 0, Math.PI / 2);
        t.box(0.34, 0.14, 0.05, s.lens, d * 0.56, 0.2, 2.22); t.box(0.2, 0.18, 0.04, k.brake, d * 0.66, 0.34, -2.31); t.cyl(0.022, 0.022, 3.3, s.steel, d * 0.28, 1.34, -0.7, Math.PI / 2); t.cyl(0.022, 0.022, 0.6, s.chrome, d * 0.96, 0.9, 1.45);
      });
      for (let i = 0; i < 11; i++) t.cyl(0.016, 0.016, 0.56, s.steel, 0, 1.34, 0.8 - i * 0.3, 0, Math.PI / 2, 8);
      t.cyl(0.2, 0.2, 0.5, k.mat(0xd9b45a, { rough: 0.9 }), 0.5, 1.22, -0.3, 0, Math.PI / 2); t.cyl(0.07, 0.11, 0.5, s.chrome, 0, 1.4, 0.85, -0.6);
      t.box(0.9, 0.34, 0.05, s.chrome, 0, 0.36, 2.24); for (let i = 0; i < 6; i++) t.box(0.84, 0.02, 0.02, s.trim, 0, 0.23 + i * 0.052, 2.27); t.box(1.62, 0.2, 0.16, s.chrome, 0, -0.12, 2.22);
      const b1 = k.mat(0x1f52e0, { rough: 0.1, glow: 1 }), b2 = k.mat(0x1f52e0, { rough: 0.1, glow: 1 }); t.box(1.3, 0.05, 0.28, s.trim, 0, 1.26, 1.8); t.box(0.56, 0.12, 0.24, b1, 0.34, 1.33, 1.8); t.box(0.56, 0.12, 0.24, b2, -0.34, 1.33, 1.8);
      arches(k, s.chrome, 0.925); k.anim(q => { const on = Math.sin(q * 15) > 0; b1.emissiveIntensity = on ? 2.4 : 0.1; b2.emissiveIntensity = on ? 0.1 : 2.4; });
    },
  },
  {
    id: 'formula', name: 'Open Wheeler', price: 4500, paintable: true, desc: 'Sculpted sidepods, halo, carbon wings and slick tyres.', wheels: { front: 1.0, rear: 1.06, width: 1.75, out: 0.16, rim: 'slick', rimColor: 0x15171a },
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
    id: 'duck', name: 'Rubber Duck', price: 5500, paintable: true, desc: 'Soft-touch vinyl, shiny eyes and a happy wobble.', wheels: { rim: 'steel', whitewall: true },
    build: k => {
      const t = tools(k), beak = k.mat(0xff7a14, { rough: 0.3, coat: 0.7 }), eye = k.mat(0x08090a, { rough: 0.05, coat: 1 }), white = k.mat(0xffffff, { rough: 0.2 });
      t.loft([{ z: -2.1, w: 0.1, lo: 0.95, hi: 1.12, n: 2 }, { z: -1.75, w: 0.36, lo: 0.4, hi: 1.0, n: 2 }, { z: -1.2, w: 0.74, lo: -0.12, hi: 0.92, n: 2.2 }, { z: -0.2, w: 0.9, lo: -0.28, hi: 0.94, n: 2.4 }, { z: 0.8, w: 0.84, lo: -0.24, hi: 1.0, n: 2.3 }, { z: 1.4, w: 0.56, lo: -0.05, hi: 0.86, n: 2.1 }, { z: 1.68, w: 0.14, lo: 0.26, hi: 0.54, n: 2 }], k.paint, 44);
      const head = new THREE.Group();
      t.ball(0.64, k.paint, 0, 0, 0, 1, 0.97, 1, head); t.ball(0.3, beak, 0, -0.14, 0.58, 1.15, 0.28, 0.95, head); t.ball(0.26, beak, 0, -0.25, 0.54, 1.0, 0.22, 0.85, head);
      for (const d of [1, -1]) { t.ball(0.14, white, d * 0.27, 0.17, 0.49, 1, 1.2, 0.7, head); t.ball(0.095, eye, d * 0.275, 0.18, 0.56, 1, 1.2, 0.6, head); t.ball(0.03, white, d * 0.25, 0.24, 0.62, 1, 1, 1, head); }
      t.put(head, 0, 1.5, 0.75);
      t.both(d => { t.ball(0.55, k.paint, d * 0.84, 0.42, -0.35, 0.26, 0.6, 1.35); t.ball(0.07, k.brake, d * 0.45, 0.4, -1.62); });
      arches(k, k.paint, 0.87); k.anim(q => { head.rotation.z = Math.sin(q * 3) * 0.08; head.position.y = 1.5 + Math.sin(q * 6) * 0.03; });
    },
  },
  {
    id: 'tank', name: 'Battle Tank', price: 6000, paintable: true, desc: 'Sloped armour, running tracks, skirts and a live turret.', wheels: { hidden: true },
    build: k => {
      const t = tools(k), s = stock(k), dark = k.mat(0x2b2e29, { metal: 0.4, rough: 0.65 }), track = k.mat(0x1b1c1c, { metal: 0.5, rough: 0.7 });
      const plateMat = k.paint as THREE.MeshStandardMaterial; if ('roughness' in plateMat) { plateMat.roughness = 0.75; plateMat.metalness = 0.15; if ('clearcoat' in plateMat) (plateMat as THREE.MeshPhysicalMaterial).clearcoat = 0; }
      t.loft([{ z: -2.1, w: 0.62, lo: -0.1, hi: 0.36, n: 8 }, { z: -1.95, w: 0.64, lo: -0.28, hi: 0.5, n: 8 }, { z: 0.6, w: 0.64, lo: -0.28, hi: 0.5, n: 8 }, { z: 1.5, w: 0.64, lo: -0.24, hi: 0.34, n: 8 }, { z: 2.1, w: 0.6, lo: -0.02, hi: 0.1, n: 6 }], k.paint, 40);
      t.box(2.2, 0.06, 3.7, k.paint, 0, 0.42, -0.08); t.both(d => { for (let i = 0; i < 5; i++) t.box(0.05, 0.36, 0.68, k.paint, d * 1.1, 0.22, 1.36 - i * 0.72); });
      const links: { m: THREE.InstancedMesh; d: number }[] = [], wheels: THREE.Object3D[] = [], N = 46, dummy = new THREE.Object3D();
      const R = 0.27, L = 1.62; const at = (u: number): [number, number, number] => { // stadium loop: position (y, z) and angle
        const P = 2 * (2 * L) + 2 * Math.PI * R, q = ((u % 1) + 1) % 1 * P, cy = GROUND + R + 0.03;
        if (q < 2 * L) return [cy - R, L - q, 0];
        if (q < 2 * L + Math.PI * R) { const a = (q - 2 * L) / R; return [cy - Math.cos(a) * R, -L - Math.sin(a) * R, -a]; }
        if (q < 4 * L + Math.PI * R) return [cy + R, -L + (q - 2 * L - Math.PI * R), Math.PI];
        const a = (q - 4 * L - Math.PI * R) / R; return [cy + Math.cos(a) * R, L + Math.sin(a) * R, Math.PI - a];
      };
      t.both(d => {
        const belt = live(t.put(new THREE.InstancedMesh(new THREE.BoxGeometry(0.44, 0.045, 0.155), track, N), 0, 0, 0)); belt.frustumCulled = false; links.push({ m: belt, d });
        for (let i = 0; i < 6; i++) { const g = new THREE.Group(); t.cyl(0.22, 0.22, 0.36, s.rubber, 0, 0, 0, 0, Math.PI / 2, 22, g); t.cyl(0.15, 0.15, 0.38, dark, 0, 0, 0, 0, Math.PI / 2, 14, g); for (let b = 0; b < 5; b++) t.cyl(0.025, 0.025, 0.4, s.steel, 0, Math.cos(b * 1.257) * 0.1, Math.sin(b * 1.257) * 0.1, 0, Math.PI / 2, 8, g); t.put(g, d * 0.86, GROUND + 0.27, 1.5 - i * 0.6); wheels.push(g); }
        t.box(0.2, 0.12, 0.1, s.lens, d * 0.75, 0.5, 1.7); t.box(0.16, 0.08, 0.04, k.brake, d * 0.8, 0.34, -1.95); t.cyl(0.07, 0.07, 0.5, s.steel, d * 0.7, 0.52, -1.75, Math.PI / 2);
        for (let i = 0; i < 2; i++) t.box(0.34, 0.2, 0.5, dark, d * 0.88, 0.54, -0.5 - i * 0.6);
      });
      for (let i = 0; i < 6; i++) t.box(0.9, 0.02, 0.06, dark, 0, 0.51, -1.1 - i * 0.12); t.both(d => t.ringTube(0.08, 0.025, s.steel, d * 0.35, 0.02, 2.12, Math.PI * 2, 0));
      const tur = new THREE.Group();
      const loft = (secs: Sec[], m: THREE.Material) => { const o = new THREE.Mesh(loftGeometry(secs, 36), m); o.castShadow = true; tur.add(o); };
      loft([{ z: -1.0, w: 0.5, lo: 0.04, hi: 0.4, n: 5 }, { z: -0.6, w: 0.76, lo: 0, hi: 0.5, n: 4, top: 0.8 }, { z: 0.2, w: 0.8, lo: 0, hi: 0.5, n: 4, top: 0.76 }, { z: 0.75, w: 0.55, lo: 0.04, hi: 0.42, n: 4, top: 0.8 }, { z: 0.95, w: 0.28, lo: 0.1, hi: 0.36, n: 3.4 }], k.paint);
      const gun = new THREE.Group(); t.box(0.4, 0.3, 0.3, dark, 0, 0, 0, 0, 0, 0, gun); t.cyl(0.085, 0.105, 2.1, k.paint, 0, 0, 1.15, Math.PI / 2, 0, 20, gun); t.cyl(0.12, 0.12, 0.4, k.paint, 0, 0, 1.0, Math.PI / 2, 0, 20, gun); t.cyl(0.13, 0.13, 0.28, dark, 0, 0, 2.3, Math.PI / 2, 0, 20, gun); t.cyl(0.055, 0.055, 0.02, s.trim, 0, 0, 2.45, Math.PI / 2, 0, 16, gun); t.put(gun, 0, 0.24, 0.95, 0, 0, 0, tur);
      t.cyl(0.24, 0.26, 0.12, dark, 0.26, 0.54, -0.15, 0, 0, 20, tur); t.cyl(0.2, 0.2, 0.03, k.paint, 0.26, 0.61, -0.15, 0, 0, 20, tur); t.box(0.16, 0.12, 0.14, s.glass, -0.28, 0.54, 0.2, 0, 0, 0, tur); t.cyl(0.012, 0.018, 1.5, s.trim, -0.5, 1.15, -0.6, -0.08, 0, 6, tur); t.cyl(0.03, 0.03, 0.7, dark, 0.26, 0.72, 0.1, Math.PI / 2, 0, 12, tur); t.box(0.06, 0.1, 0.2, dark, 0.26, 0.7, -0.2, 0, 0, 0, tur);
      t.both(d => { for (let i = 0; i < 3; i++) t.cyl(0.045, 0.045, 0.2, dark, d * 0.72, 0.34, 0.3 + i * 0.13, 0.9, d * -0.4, 12, tur); });
      t.put(tur, 0, 0.46, -0.15);
      k.anim(q => {
        tur.rotation.y = Math.sin(q * 0.55) * 0.32; gun.rotation.x = -0.03 + Math.sin(q * 0.8) * 0.04;
        const u = (q * 0.16) % 1; for (const l of links) { for (let i = 0; i < N; i++) { const [y, z, a] = at(i / N + u); dummy.position.set(l.d * 0.86, y, z); dummy.rotation.x = a; dummy.updateMatrix(); l.m.setMatrixAt(i, dummy.matrix); } l.m.instanceMatrix.needsUpdate = true; }
        for (const w of wheels) w.rotation.x = q * 4.6;
      });
    },
  },
  {
    id: 'rocket', name: 'Rocket Car', price: 7000, paintable: true, desc: 'Land-speed streamliner with afterburner and stabiliser fins.', wheels: { front: 0.8, rear: 1.0, width: 0.9, rim: 'slick', rimColor: 0xc9ccd0 },
    build: k => {
      const t = tools(k), s = stock(k), flame = k.mat(0xff7a12, { glow: 1.6, alpha: 0.85 }), hot = k.mat(0xfff0a8, { glow: 2 });
      t.loft([{ z: -2.05, w: 0.5, lo: -0.14, hi: 0.86, n: 2 }, { z: -1.6, w: 0.56, lo: -0.22, hi: 0.94, n: 2.1 }, { z: -0.4, w: 0.58, lo: -0.28, hi: 0.96, n: 2.2 }, { z: 0.8, w: 0.5, lo: -0.26, hi: 0.78, n: 2.1 }, { z: 1.7, w: 0.3, lo: -0.18, hi: 0.4, n: 2 }, { z: 2.3, w: 0.1, lo: -0.06, hi: 0.14, n: 2 }, { z: 2.5, w: 0.02, lo: 0.02, hi: 0.06, n: 2 }], k.paint, 44);
      t.loft([{ z: 0.0, w: 0.2, lo: 0.8, hi: 0.95, n: 2.2 }, { z: 0.35, w: 0.3, lo: 0.6, hi: 1.12, n: 2.2 }, { z: 0.8, w: 0.27, lo: 0.5, hi: 0.98, n: 2.2 }, { z: 1.25, w: 0.12, lo: 0.45, hi: 0.66, n: 2 }], s.glass, 32);
      for (const z of [-1.0, -0.2]) t.loft([{ z: z - 0.06, w: 0.575, lo: -0.27, hi: 0.955, n: 2.15 }, { z: z + 0.06, w: 0.58, lo: -0.275, hi: 0.96, n: 2.15 }], s.white, 44).scale.setScalar(1.012);
      t.cyl(0.4, 0.5, 0.4, s.steel, 0, 0.36, -2.2, Math.PI / 2, 0, 32); t.cyl(0.36, 0.36, 0.42, s.trim, 0, 0.36, -2.205, Math.PI / 2, 0, 32); for (let i = 0; i < 12; i++) t.box(0.03, 0.05, 0.3, s.trim, Math.cos(i * 0.5236) * 0.44, 0.36 + Math.sin(i * 0.5236) * 0.44, -2.25);
      t.both(d => { t.box(0.9, 0.035, 0.5, k.paint, d * 0.8, 0.2, -1.45, 0, d * 0.35, d * -0.25); t.ball(0.2, s.trim, d * 0.62, 0.3, 0.35, 0.5, 1, 1.3); t.box(0.03, 0.16, 0.03, k.brake, d * 1.2, 0.1, -1.7); t.box(0.5, 0.06, 0.12, s.steel, d * 0.6, AXLE, FRONT); t.box(0.5, 0.06, 0.12, s.steel, d * 0.62, AXLE, REAR); });
      t.loft([{ z: -2.1, w: 0.03, lo: 0.8, hi: 1.75, n: 3 }, { z: -1.75, w: 0.045, lo: 0.8, hi: 1.75, n: 3 }, { z: -1.0, w: 0.03, lo: 0.8, hi: 1.0, n: 3 }], k.paint, 20); t.cyl(0.02, 0.02, 0.5, s.chrome, 0, 0.04, 2.7, Math.PI / 2);
      const f1 = live(t.cone(0.34, 1.3, flame, 0, 0.36, -3.0, -Math.PI / 2, 0, 24)), f2 = live(t.cone(0.2, 0.9, hot, 0, 0.36, -2.85, -Math.PI / 2, 0, 24)); f1.castShadow = f2.castShadow = false;
      k.anim(q => { f1.scale.set(1, 0.85 + Math.abs(Math.sin(q * 23)) * 0.4, 1); f2.scale.set(1, 0.8 + Math.abs(Math.sin(q * 31)) * 0.5, 1); });
    },
  },
  {
    id: 'shark', name: 'Land Shark', price: 7500, paintable: true, desc: 'Sleek skin, gills, rows of teeth and a swishing tail.', wheels: { rim: 'five', rimColor: 0x2a2c30 },
    build: k => {
      const t = tools(k), white = k.mat(0xf2f4f5, { rough: 0.45 }), tooth = k.mat(0xffffff, { rough: 0.25 }), eye = k.mat(0x060708, { rough: 0.04, coat: 1 }), gum = k.mat(0x8e2730, { rough: 0.6 }), trim = k.mat(0x1a1c20, { rough: 0.8 });
      t.loft([{ z: -2.0, w: 0.16, lo: 0.24, hi: 0.62, n: 2 }, { z: -1.4, w: 0.48, lo: -0.02, hi: 0.86, n: 2.1 }, { z: -0.5, w: 0.82, lo: -0.22, hi: 1.04, n: 2.3 }, { z: 0.4, w: 0.88, lo: -0.26, hi: 1.06, n: 2.3 }, { z: 1.2, w: 0.78, lo: 0.04, hi: 0.98, n: 2.2 }, { z: 1.9, w: 0.5, lo: 0.34, hi: 0.82, n: 2.1 }, { z: 2.35, w: 0.16, lo: 0.5, hi: 0.68, n: 2 }], k.paint, 48);
      t.loft([{ z: -1.5, w: 0.36, lo: -0.06, hi: 0.4, n: 2 }, { z: -0.4, w: 0.78, lo: -0.28, hi: 0.42, n: 2.3 }, { z: 0.5, w: 0.85, lo: -0.3, hi: 0.4, n: 2.3 }, { z: 1.2, w: 0.66, lo: -0.24, hi: 0.2, n: 2.2 }, { z: 1.7, w: 0.42, lo: -0.16, hi: 0.04, n: 2 }, { z: 1.85, w: 0.2, lo: -0.1, hi: -0.02, n: 2 }], white, 48);
      t.ball(0.5, gum, 0, 0.2, 1.35, 1.1, 0.42, 0.95);
      for (const [n, r, y, z0, up] of [[15, 0.56, 0.33, 1.42, 1], [13, 0.5, 0.02, 1.3, 0]]) for (let i = 0; i < n; i++) { const a = -1.15 + (i / (n - 1)) * 2.3; t.cone(0.045, 0.15, tooth, Math.sin(a) * r, y, z0 + Math.cos(a) * r * 0.72 - 0.1, up ? Math.PI : 0, 0, 8); }
      t.loft([{ z: -0.85, w: 0.02, lo: 0.9, hi: 1.1, n: 2.4 }, { z: -0.55, w: 0.06, lo: 0.9, hi: 1.72, n: 2.4 }, { z: -0.2, w: 0.07, lo: 0.9, hi: 1.5, n: 2.4 }, { z: 0.3, w: 0.02, lo: 0.92, hi: 1.05, n: 2.4 }], k.paint, 24);
      t.both(d => { t.ball(0.085, eye, d * 0.66, 0.66, 1.36); const fin = t.loft([{ z: -0.5, w: 0.06, lo: -0.02, hi: 0.02, n: 2 }, { z: -0.1, w: 0.42, lo: -0.03, hi: 0.03, n: 2 }, { z: 0.35, w: 0.3, lo: -0.03, hi: 0.03, n: 2 }, { z: 0.6, w: 0.06, lo: -0.02, hi: 0.02, n: 2 }], k.paint, 20); fin.position.set(d * 1.1, 0.16, 0.05); fin.rotation.set(0, d * 0.5, d * -0.35); for (let i = 0; i < 4; i++) t.box(0.02, 0.36 - i * 0.03, 0.03, trim, d * (0.87 - i * 0.004), 0.5, 0.78 - i * 0.13, 0.25); });
      const tail = new THREE.Group(); const lobe = (secs: Sec[], rx: number) => { const o = new THREE.Mesh(loftGeometry(secs, 20), k.paint); o.castShadow = true; o.rotation.x = rx; tail.add(o); };
      lobe([{ z: -0.5, w: 0.02, lo: 0.75, hi: 0.95 }, { z: -0.2, w: 0.05, lo: 0.1, hi: 0.8 }, { z: 0.15, w: 0.08, lo: -0.1, hi: 0.3 }], 0); lobe([{ z: -0.35, w: 0.02, lo: -0.6, hi: -0.5 }, { z: -0.12, w: 0.05, lo: -0.5, hi: -0.02 }, { z: 0.15, w: 0.08, lo: -0.2, hi: 0.1 }], 0);
      t.ball(0.06, k.brake, 0, 0.02, -0.12, 1, 1, 1, tail); t.put(tail, 0, 0.44, -2.05); arches(k, k.paint, 0.86);
      k.anim(q => { tail.rotation.y = Math.sin(q * 5) * 0.4; });
    },
  },
  {
    id: 'ufo', name: 'Hover Saucer', price: 9000, paintable: true, desc: 'Brushed-metal disc, glass dome, running lights, no wheels.', wheels: { hidden: true },
    build: k => {
      const t = tools(k), s = stock(k), dome = k.mat(0x9fe9ff, { rough: 0.03, alpha: 0.35, coat: 1 }), green = k.mat(0x5cc24a, { rough: 0.4, coat: 0.4 }), eye = k.mat(0x050607, { rough: 0.03, coat: 1 }), glow = k.mat(0x5affd2, { glow: 1.6 });
      const g = new THREE.Group(); const lathe = (p: [number, number][], m: THREE.Material) => { const o = new THREE.Mesh(new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 48), m); o.castShadow = true; g.add(o); };
      lathe([[0.82, 0.6], [1.05, 0.5], [1.45, 0.34], [1.72, 0.2], [1.8, 0.12]], k.paint); lathe([[1.8, 0.12], [1.78, 0.06], [1.6, 0.0], [1.1, -0.12], [0.7, -0.2], [0, -0.22]], s.steel); lathe([[1.84, 0.15], [1.86, 0.11], [1.84, 0.07]], s.chrome); lathe([[0.86, 0.6], [0.9, 0.63], [0.86, 0.66], [0.8, 0.64]], s.chrome);
      const d = new THREE.Mesh(new THREE.SphereGeometry(0.82, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), dome); d.position.y = 0.62; g.add(d);
      t.ball(0.22, green, 0, 0.72, 0, 1, 1.1, 0.8, g); t.ball(0.28, green, 0, 1.06, 0.02, 1, 1.08, 0.95, g); for (const q of [1, -1]) t.ball(0.1, eye, q * 0.12, 1.08, 0.22, 0.8, 1.3, 0.5, g); t.box(0.5, 0.14, 0.2, s.trim, 0, 0.66, 0.42, -0.4, 0, 0, g);
      t.cyl(0.62, 0.5, 0.08, glow, 0, -0.24, 0, 0, 0, 36, g); for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; t.box(0.02, 0.01, 0.5, s.trim, Math.cos(a) * 1.3, 0.415, Math.sin(a) * 1.3, 0, -a + Math.PI / 2, 0, g); }
      const bulbs: THREE.MeshStandardMaterial[] = []; for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, m = k.mat(0xffcf5a, { glow: 1 }); bulbs.push(m); t.ball(0.07, m, Math.cos(a) * 1.7, 0.06, Math.sin(a) * 1.7, 1, 1, 1, g); }
      t.put(g, 0, 0.08, 0); t.box(0.5, 0.05, 0.05, k.brake, 0, 0.2, -1.84);
      k.anim(q => { g.position.y = 0.08 + Math.sin(q * 2.5) * 0.06; bulbs.forEach((b, i) => { b.emissiveIntensity = Math.sin(q * 8 - i * 0.785) > 0.2 ? 1.8 : 0.08; }); glow.emissiveIntensity = 1.4 + Math.sin(q * 9) * 0.5; });
    },
  },
  {
    id: 'pirate', name: 'Pirate Ship', price: 10000, paintable: true, desc: 'Planked hull, brass cannons, rigging and billowing sails.', wheels: { rim: 'steel', rimColor: 0x6b4526 },
    build: k => {
      const t = tools(k), s = stock(k), wood = k.mat(0x6b4122, { rough: 0.7, coat: 0.15 }), dark = k.mat(0x3c2412, { rough: 0.75 }), deck = k.mat(0xa9773f, { rough: 0.8 }), brass = k.mat(0xd9a93a, { metal: 0.9, rough: 0.28 }), iron = k.mat(0x26282b, { metal: 0.6, rough: 0.5 }), rope = k.mat(0xc9ab78, { rough: 1 }), bone = k.mat(0xf2efe6, { rough: 0.7 });
      t.loft([{ z: -2.1, w: 0.62, lo: 0.1, hi: 0.98, n: 4 }, { z: -1.9, w: 0.74, lo: -0.16, hi: 0.98, n: 3.6 }, { z: -1.0, w: 0.8, lo: -0.28, hi: 0.62, n: 3 }, { z: 0.3, w: 0.82, lo: -0.28, hi: 0.56, n: 2.8 }, { z: 1.3, w: 0.66, lo: -0.22, hi: 0.66, n: 2.6 }, { z: 2.0, w: 0.3, lo: 0.0, hi: 0.84, n: 2.4 }, { z: 2.35, w: 0.06, lo: 0.4, hi: 0.94, n: 2.2 }], wood, 44);
      t.loft([{ z: -1.2, w: 0.7, lo: 0.52, hi: 0.585, n: 6 }, { z: 0.3, w: 0.74, lo: 0.5, hi: 0.575, n: 6 }, { z: 1.3, w: 0.56, lo: 0.58, hi: 0.66, n: 6 }], deck, 28); t.loft([{ z: -2.02, w: 0.6, lo: 0.92, hi: 1.0, n: 6 }, { z: -1.3, w: 0.66, lo: 0.92, hi: 1.0, n: 6 }], deck, 28);
      t.both(d => {
        for (const [y, w] of [[0.34, 0.835], [0.14, 0.84]]) t.box(0.03, 0.05, 2.4, dark, d * w, y, 0.0); t.box(0.04, 0.06, 2.5, brass, d * 0.8, 0.56, 0.05);
        for (const z of [0.62, 0.0, -0.62]) { t.box(0.04, 0.2, 0.22, dark, d * 0.83, 0.38, z); t.cyl(0.07, 0.085, 0.4, iron, d * 0.96, 0.38, z, 0, Math.PI / 2); t.cyl(0.09, 0.09, 0.05, brass, d * 1.15, 0.38, z, 0, Math.PI / 2); }
        for (let i = 0; i < 6; i++) t.cyl(0.025, 0.03, 0.26, dark, d * 0.62, 1.1, -1.35 - i * 0.13, 0, 0, 10); t.box(0.05, 0.05, 0.8, dark, d * 0.62, 1.24, -1.68);
        t.box(0.16, 0.2, 0.16, k.mat(0xffc76a, { glow: 1 }), d * 0.5, 1.4, -2.0); t.box(0.2, 0.05, 0.2, brass, d * 0.5, 1.52, -2.0); t.box(0.18, 0.12, 0.04, k.brake, d * 0.5, 0.42, -2.1);
        for (const z of [0.75, 0.35, -0.05]) { const r = t.cyl(0.012, 0.012, 2.2, rope, d * 0.4, 1.6, z * 0.6 + 0.15, (z - 0.35) * 0.25, d * 0.36, 6); r.castShadow = false; }
      });
      for (let i = 0; i < 3; i++) t.box(0.3, 0.24, 0.03, k.mat(0xffd98a, { glow: 0.5 }), -0.36 + i * 0.36, 0.72, -2.1);
      t.cyl(0.05, 0.075, 2.9, dark, 0, 1.95, 0.25); t.cyl(0.035, 0.06, 1.5, dark, 0, 1.14, 2.75, 1.15); for (const [y, l] of [[2.75, 1.3], [1.25, 2.0], [2.05, 1.7]]) t.cyl(0.035, 0.035, l, dark, 0, y, 0.32, 0, Math.PI / 2); t.cyl(0.2, 0.16, 0.2, wood, 0, 3.05, 0.25); t.ball(0.1, brass, 0, 1.0, 2.42, 1, 1.4, 1.2);
      const sails: THREE.Mesh[] = []; for (const [w, h, y] of [[1.8, 0.74, 1.64], [1.5, 0.62, 2.4]]) { const g = new THREE.PlaneGeometry(w, h, 14, 8), p = g.getAttribute('position'); for (let i = 0; i < p.count; i++) { const u = p.getX(i) / w, v = p.getY(i) / h; p.setZ(i, Math.cos(u * Math.PI) * Math.cos(v * Math.PI) * 0.34); } g.computeVertexNormals(); const front = t.put(new THREE.Mesh(g, k.paint), 0, y, 0.36); const back = t.put(new THREE.Mesh(g, k.paint), 0, y, 0.36); back.scale.x = -1; const g2 = g.clone(); const ix = g2.getIndex()!; const a = ix.array as Uint16Array; for (let i = 0; i < a.length; i += 3) { const q = a[i]; a[i] = a[i + 1]; a[i + 1] = q; } g2.computeVertexNormals(); back.geometry = g2; back.scale.x = 1; sails.push(live(front), live(back)); }
      t.ball(0.17, bone, 0, 1.72, 0.72, 1, 1, 0.25); t.box(0.18, 0.1, 0.05, bone, 0, 1.55, 0.71); t.both(d => { t.ball(0.045, iron, d * 0.065, 1.72, 0.765, 1, 1, 0.4); const b = t.cyl(0.022, 0.022, 0.5, bone, 0, 1.45, 0.68, 0, 0, 8); b.rotation.z = d * 1.1; });
      const flag = live(t.box(0.02, 0.3, 0.5, iron, 0, 3.3, 0.0)); arches(k, dark, 0.8); k.anim(q => { for (const m of sails) m.scale.z = 1 + Math.sin(q * 1.8) * 0.14; flag.rotation.y = Math.sin(q * 5) * 0.4; });
    },
  },
  // ------------------------------------------------------------------ supporter thank-you cars
  {
    id: 'aurora', name: 'Aurora GT', price: 0, supporter: true, paintable: true, desc: 'Low mid-engine coupe with an underglow that shifts colour.', wheels: { out: 0.06, width: 1.25, rim: 'multi', rimColor: 0x1c1e22 },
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
    id: 'goldrally', name: 'Golden Stage', price: 0, supporter: true, paintable: false, desc: 'The stage rally car in polished gold, with gold rims.', wheels: { out: 0.13, width: 1.15, rim: 'five', rimColor: 0xe8c45a },
    build: k => {
      const gold = k.mat(0xe2b54b, { metal: 1, rough: 0.22 });
      const rally = SHOP_CARS.find(c => c.id === 'rally')!;
      rally.build({ ...k, paint: gold });
    },
  },
  {
    id: 'woodie', name: 'Surf Woodie', price: 0, supporter: true, paintable: true, desc: 'Classic estate with wood panels and a board on the roof.', wheels: { out: 0.05, rim: 'steel', whitewall: true, rimColor: 0xd9dde2 },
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
const live = <T extends THREE.Object3D>(o: T): T => { o.userData.live = true; return o; };

export const shopCar = (id: string): ShopCar | undefined => SHOP_CARS.find(c => c.id === id);
