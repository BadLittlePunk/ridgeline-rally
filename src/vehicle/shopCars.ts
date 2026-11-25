// Shop vehicles: original low-poly designs bought with in-game cash.
// Looks only. Every one of them uses exactly the same hitbox, wheels and physics.
import * as THREE from 'three';

export type ShopBody = 'rally' | 'taxi' | 'icecream' | 'police' | 'hotrod' | 'tractor' | 'bus' | 'monster' | 'firetruck'
  | 'formula' | 'duck' | 'tank' | 'rocket' | 'shark' | 'ufo' | 'pirate';

/** Tools handed to each builder. Front is +z, up is +y, the ground sits at y = -0.485. */
export interface Kit {
  body: THREE.Group;
  paint: THREE.Material;
  brake: THREE.Material;
  M: (color: number, extra?: THREE.MeshLambertMaterialParameters) => THREE.MeshLambertMaterial;
  extrude: (profile: [number, number][], width: number, mat: THREE.Material) => THREE.Mesh;
  /** register a per-frame animation (seconds) */
  anim: (f: (t: number) => void) => void;
}

export interface WheelLook { hidden?: boolean; front?: number; rear?: number; width?: number; out?: number; }

export interface ShopCar { id: ShopBody; name: string; price: number; desc: string; paintable: boolean; wheels?: WheelLook; build: (k: Kit) => void; }

const GROUND = -0.485;

function tools(k: Kit) {
  const put = <T extends THREE.Object3D>(m: T, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): T => {
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.traverse(o => { o.castShadow = true; });
    k.body.add(m);
    return m;
  };
  return {
    put,
    box: (w: number, h: number, l: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => put(new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat), x, y, z, rx, ry, rz),
    cyl: (r1: number, r2: number, h: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0, seg = 10) => put(new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), mat), x, y, z, rx, 0, rz),
    cone: (r: number, h: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0, seg = 8) => put(new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), mat), x, y, z, rx, 0, rz),
    ball: (r: number, mat: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, detail = 1) => { const m = put(new THREE.Mesh(new THREE.IcosahedronGeometry(r, detail), mat), x, y, z); m.scale.set(sx, sy, sz); return m; },
    side: (profile: [number, number][], width: number, mat: THREE.Material) => { const m = k.extrude(profile, width, mat); k.body.add(m); return m; },
    both: (f: (s: 1 | -1) => void) => { f(1); f(-1); },
  };
}

/** Simple saloon shell shared by a few of the cars. */
function saloon(k: Kit, mat: THREE.Material, glass: THREE.Material) {
  const t = tools(k);
  t.side([[1.95, -0.12], [2.0, 0.2], [1.85, 0.4], [0.95, 0.5], [-1.85, 0.52], [-1.98, 0.35], [-1.95, -0.12]], 1.68, mat);
  t.side([[0.95, 0.5], [0.3, 1.05], [-0.95, 1.05], [-1.5, 0.52]], 1.44, glass);
  t.box(1.5, 0.08, 1.35, mat, 0, 1.08, -0.32);
  t.both(s => {
    t.box(0.08, 0.6, 0.1, mat, s * 0.71, 0.78, 0.62, -0.86);
    t.box(0.08, 0.56, 0.1, mat, s * 0.71, 0.78, -0.35);
    t.box(0.08, 0.68, 0.12, mat, s * 0.71, 0.78, -1.22, 0.8);
    t.box(0.32, 0.16, 0.06, k.M(0xfff3c4, { emissive: 0x6a5a2a }), s * 0.56, 0.24, 2.02);
    t.box(0.32, 0.14, 0.06, k.brake, s * 0.56, 0.32, -2.0);
  });
  t.box(1.74, 0.16, 0.16, k.M(0xc9ccd2), 0, -0.02, 2.02);
  t.box(1.74, 0.16, 0.16, k.M(0xc9ccd2), 0, -0.02, -2.0);
}

export const SHOP_CARS: ShopCar[] = [
  {
    id: 'rally', name: 'Stage Rally', price: 800, paintable: true, desc: 'Wide arches, huge wing and a wall of spotlights.', wheels: { out: 0.1, width: 1.2 },
    build: k => {
      const t = tools(k), white = k.M(0xf4f1e8), black = k.M(0x1b1c20), glass = k.M(0x23262d), lamp = k.M(0xfff3c4, { emissive: 0x8a7a3a });
      t.side([[1.95, -0.16], [2.02, 0.12], [1.9, 0.34], [0.95, 0.5], [-1.75, 0.56], [-1.9, 0.4], [-1.9, -0.16]], 1.7, k.paint);
      t.side([[0.95, 0.5], [0.25, 1.04], [-1.2, 1.04], [-1.72, 0.56]], 1.44, glass);
      t.box(1.5, 0.08, 1.5, k.paint, 0, 1.06, -0.48);
      t.both(s => {
        t.box(0.08, 0.62, 0.1, k.paint, s * 0.71, 0.78, 0.6, -0.9); t.box(0.08, 0.6, 0.1, k.paint, s * 0.71, 0.78, -0.45); t.box(0.08, 0.6, 0.14, k.paint, s * 0.71, 0.8, -1.46, 0.75);
        t.box(0.24, 0.3, 1.05, k.paint, s * 0.9, 0.2, 1.22); t.box(0.24, 0.34, 1.05, k.paint, s * 0.9, 0.22, -1.18); // arches
        t.box(0.04, 0.2, 1.7, white, s * 0.88, 0.22, 0); t.box(0.3, 0.3, 0.04, black, s * 0.85, -0.3, -1.66); // stripe, mud flap
        t.box(0.3, 0.14, 0.05, lamp, s * 0.6, 0.2, 2.0); t.box(0.3, 0.14, 0.05, k.brake, s * 0.6, 0.38, -1.92);
        t.box(0.06, 0.42, 0.3, black, s * 0.62, 0.8, -1.82); // wing posts
      });
      for (const x of [-0.45, -0.15, 0.15, 0.45]) t.cyl(0.14, 0.14, 0.12, lamp, x, 0.42, 1.98, Math.PI / 2);
      t.box(1.35, 0.06, 0.08, black, 0, 0.3, 1.98);
      t.box(1.78, 0.06, 0.42, k.paint, 0, 1.04, -1.86);
      t.box(0.4, 0.14, 0.4, black, 0, 1.15, 0.0); t.box(0.5, 0.03, 0.9, white, 0, 0.48, 1.35, 0.17);
      t.box(1.76, 0.1, 0.3, black, 0, -0.16, 2.0);
    },
  },
  {
    id: 'taxi', name: 'City Cab', price: 1000, paintable: false, desc: 'Checkered trim and a lit roof sign.',
    build: k => {
      const t = tools(k), y = k.M(0xf7c52b), black = k.M(0x1b1c20);
      saloon(k, y, k.M(0x23262d));
      t.both(s => { for (let i = 0; i < 12; i++) t.box(0.03, 0.1, 0.15, i % 2 ? black : k.M(0xffffff), s * 0.9, 0.28 + (i % 2 ? 0.05 : -0.05), -0.9 + i * 0.16); });
      t.box(0.75, 0.24, 0.28, k.M(0xfff6d6, { emissive: 0x8a7420 }), 0, 1.24, -0.2); t.box(0.8, 0.05, 0.32, black, 0, 1.13, -0.2);
    },
  },
  {
    id: 'icecream', name: 'Ice Cream Van', price: 1500, paintable: true, desc: 'Giant cone on top, serving window at the side.',
    build: k => {
      const t = tools(k), cream = k.M(0xfff4e6), pink = k.M(0xff8fb1), glass = k.M(0x23262d), waffle = k.M(0xd79a4e);
      t.side([[1.8, -0.12], [1.95, 0.35], [1.75, 0.6], [-1.9, 0.6], [-1.95, -0.12]], 1.7, k.paint);
      t.side([[1.6, 0.6], [1.15, 1.55], [-1.9, 1.6], [-1.92, 0.6]], 1.66, cream);
      t.box(1.4, 0.55, 0.05, glass, 0, 1.06, 1.42, -0.44);
      t.both(s => { t.box(0.04, 0.5, 0.9, glass, s * 0.85, 1.05, -0.5); t.box(0.5, 0.05, 1.2, pink, s * 1.05, 1.38, -0.5, 0, 0, s * -0.35); t.box(0.3, 0.16, 0.05, k.M(0xfff3c4, { emissive: 0x6a5a2a }), s * 0.6, 0.28, 1.93); t.box(0.2, 0.2, 0.05, k.brake, s * 0.7, 0.4, -1.97); });
      t.cone(0.34, 0.8, waffle, 0, 1.95, -0.4, Math.PI); t.ball(0.38, pink, 0, 2.42, -0.4); t.ball(0.3, cream, 0, 2.8, -0.4); t.ball(0.1, k.M(0xe0453a), 0, 3.12, -0.4);
      t.box(1.76, 0.16, 0.16, k.M(0xc9ccd2), 0, -0.02, 1.95);
    },
  },
  {
    id: 'police', name: 'Patrol Cruiser', price: 1800, paintable: false, desc: 'Black and white with flashing lights.',
    build: k => {
      const t = tools(k), white = k.M(0xf4f5f7), black = k.M(0x1d2026);
      saloon(k, black, k.M(0x2a3140));
      t.both(s => { t.box(0.04, 0.42, 1.5, white, s * 0.875, 0.22, -0.1); t.box(0.05, 0.1, 1.5, k.M(0x3d6fe0), s * 0.88, 0.24, -0.1); });
      t.box(1.46, 0.02, 1.3, white, 0, 1.13, -0.32);
      const red = k.M(0xff2b2b, { emissive: 0xff0000 }), blue = k.M(0x2b5bff, { emissive: 0x0033ff });
      t.box(1.1, 0.06, 0.26, black, 0, 1.16, -0.2); t.box(0.48, 0.16, 0.24, red, 0.28, 1.25, -0.2); t.box(0.48, 0.16, 0.24, blue, -0.28, 1.25, -0.2);
      t.box(1.2, 0.4, 0.1, black, 0, 0.1, 2.12);
      k.anim(s => { const on = Math.sin(s * 14) > 0; red.emissiveIntensity = on ? 1.4 : 0.05; blue.emissiveIntensity = on ? 0.05 : 1.4; });
    },
  },
  {
    id: 'hotrod', name: 'Hot Rod', price: 2200, paintable: true, desc: 'Chopped roof, exposed engine, flames down the side.', wheels: { front: 0.9, rear: 1.4, width: 1.5, out: 0.12 },
    build: k => {
      const t = tools(k), black = k.M(0x1b1c20), chrome = k.M(0xd3d6dc), glass = k.M(0x23262d), o = k.M(0xff7a1a), y = k.M(0xffd23f);
      t.side([[1.9, -0.1], [1.9, 0.38], [0.5, 0.5], [-1.5, 0.5], [-1.8, 0.2], [-1.8, -0.15]], 1.05, k.paint);
      t.side([[0.35, 0.5], [0.1, 0.92], [-1.0, 0.92], [-1.35, 0.5]], 1.2, k.paint);
      t.box(1.0, 0.26, 0.05, glass, 0, 0.72, 0.28, -0.5); t.both(s => t.box(0.03, 0.24, 0.6, glass, s * 0.63, 0.74, -0.45));
      t.box(0.6, 0.35, 0.75, chrome, 0, 0.62, 1.1); t.box(0.42, 0.3, 0.5, black, 0, 0.94, 1.1); t.box(0.5, 0.12, 0.35, chrome, 0, 1.14, 1.12);
      t.both(s => {
        for (let i = 0; i < 4; i++) t.cyl(0.045, 0.06, 0.55, chrome, s * 0.55, 0.48, 0.8 + i * 0.2, 0.5, s * 1.1);
        t.cone(0.1, 0.8, o, s * 0.56, 0.22, 0.75, -Math.PI / 2); t.cone(0.07, 0.6, y, s * 0.57, 0.3, 0.6, -Math.PI / 2); t.cone(0.08, 0.6, o, s * 0.56, 0.06, 0.6, -Math.PI / 2);
        t.cyl(0.15, 0.12, 0.12, k.M(0xfff3c4, { emissive: 0x6a5a2a }), s * 0.62, 0.3, 1.85, Math.PI / 2); t.cyl(0.08, 0.08, 0.08, k.brake, s * 0.4, 0.2, -1.82, Math.PI / 2);
      });
      t.box(0.7, 0.5, 0.08, chrome, 0, 0.18, 1.94);
    },
  },
  {
    id: 'tractor', name: 'Farm Tractor', price: 2500, paintable: true, desc: 'Enormous rear wheels and a smoking chimney stack.', wheels: { front: 1.0, rear: 1.9, width: 1.5, out: 0.12 },
    build: k => {
      const t = tools(k), black = k.M(0x24262b), glass = k.M(0x6d8aa0), y = k.M(0xf2c230);
      t.box(0.8, 0.62, 1.9, k.paint, 0, 0.4, 0.95); t.box(0.7, 0.5, 0.06, black, 0, 0.4, 1.92); t.box(0.95, 0.25, 3.0, black, 0, -0.02, 0.1);
      t.box(1.2, 0.9, 1.15, glass, 0, 1.12, -0.75); t.box(1.4, 0.1, 1.45, k.paint, 0, 1.62, -0.75); t.box(1.2, 0.35, 1.2, k.paint, 0, 0.5, -0.75);
      t.both(s => { for (const z of [-0.2, -1.3]) t.box(0.08, 0.95, 0.08, k.paint, s * 0.6, 1.12, z); t.box(0.38, 0.08, 1.35, k.paint, s * 0.95, 1.0, -1.18); t.box(0.16, 0.14, 0.05, k.M(0xfff3c4, { emissive: 0x6a5a2a }), s * 0.25, 0.55, 1.95); t.box(0.14, 0.14, 0.05, k.brake, s * 0.5, 0.45, -1.4); });
      t.cyl(0.06, 0.06, 0.8, black, 0.28, 1.0, 1.2); t.box(0.84, 0.08, 1.4, y, 0, 0.3, 1.0);
      const puff = t.ball(0.14, k.M(0x8c8c90), 0.28, 1.5, 1.15);
      k.anim(s => { const f = (s * 1.4) % 1; puff.position.y = 1.45 + f * 0.6; puff.scale.setScalar(0.5 + f); });
    },
  },
  {
    id: 'bus', name: 'School Bus', price: 3000, paintable: false, desc: 'Big, yellow and late for class.',
    build: k => {
      const t = tools(k), y = k.M(0xf5b921), black = k.M(0x1b1c20), glass = k.M(0x2a3038);
      t.side([[2.35, -0.15], [2.35, 0.45], [1.6, 0.55], [1.5, 1.5], [-2.2, 1.55], [-2.25, -0.15]], 1.78, y);
      t.box(1.5, 0.6, 0.05, glass, 0, 1.08, 1.6, -0.1);
      t.both(s => {
        for (let i = 0; i < 5; i++) t.box(0.04, 0.42, 0.5, glass, s * 0.94, 1.12, 1.05 - i * 0.66);
        t.box(0.04, 0.08, 4.2, black, s * 0.94, 0.72, -0.1); t.box(0.04, 0.08, 4.2, black, s * 0.94, 0.4, -0.1);
        t.cyl(0.12, 0.12, 0.06, k.M(0xfff3c4, { emissive: 0x6a5a2a }), s * 0.65, 0.22, 2.42, Math.PI / 2); t.box(0.2, 0.2, 0.05, k.brake, s * 0.7, 0.5, -2.32);
        t.box(0.2, 0.14, 0.1, k.M(0xe0453a), s * 0.6, 1.52, 1.52);
      });
      t.box(0.9, 0.3, 0.06, black, 0, 0.22, 2.42); t.box(1.86, 0.18, 0.18, black, 0, -0.08, 2.4); t.box(1.86, 0.18, 0.18, black, 0, -0.08, -2.32);
      t.box(0.04, 0.4, 0.4, k.M(0xe0453a), 1.05, 0.95, 1.35, 0, 0.4, 0);
    },
  },
  {
    id: 'monster', name: 'Monster Truck', price: 3500, paintable: true, desc: 'Towering wheels and a sky-high pickup body.', wheels: { front: 1.9, rear: 1.9, width: 2.0, out: 0.3 },
    build: k => {
      const t = tools(k), black = k.M(0x1b1c20), chrome = k.M(0xc9ccd2), glass = k.M(0x23262d), y = k.M(0xffd23f);
      t.side([[2.0, 0.65], [2.05, 1.05], [1.0, 1.2], [-2.0, 1.2], [-2.0, 0.65]], 1.6, k.paint);
      t.side([[0.95, 1.2], [0.4, 1.75], [-0.5, 1.75], [-0.6, 1.2]], 1.4, glass); t.box(1.45, 0.08, 1.0, k.paint, 0, 1.78, -0.05);
      t.box(1.35, 0.06, 1.25, black, 0, 1.22, -1.3);
      t.both(s => {
        t.box(0.07, 0.6, 0.1, k.paint, s * 0.69, 1.48, 0.66, -0.78); t.box(0.07, 0.55, 0.12, k.paint, s * 0.69, 1.48, -0.54);
        for (const z of [1.2, -1.2]) { t.cyl(0.06, 0.06, 0.75, y, s * 0.55, 0.4, z, 0, s * 0.35); }
        t.box(0.1, 0.12, 3.0, chrome, s * 0.55, 0.45, 0);
        t.cone(0.14, 0.9, y, s * 0.83, 0.95, 0.9, -Math.PI / 2); t.box(0.3, 0.16, 0.06, k.M(0xfff3c4, { emissive: 0x6a5a2a }), s * 0.55, 0.95, 2.06); t.box(0.22, 0.2, 0.06, k.brake, s * 0.65, 0.95, -2.02);
      });
      for (const x of [-0.45, -0.15, 0.15, 0.45]) t.cyl(0.1, 0.1, 0.12, k.M(0xfff3c4, { emissive: 0x8a7a3a }), x, 1.92, 0.2, Math.PI / 2);
      t.box(1.2, 0.05, 0.08, black, 0, 1.84, 0.2); t.box(1.5, 0.1, 0.1, chrome, 0, 0.15, 1.2); t.box(1.5, 0.1, 0.1, chrome, 0, 0.15, -1.2);
    },
  },
  {
    id: 'firetruck', name: 'Fire Engine', price: 4000, paintable: false, desc: 'Ladder on the roof, blue lights flashing.',
    build: k => {
      const t = tools(k), red = k.M(0xd62f2a), white = k.M(0xf4f1e8), chrome = k.M(0xc9ccd2), glass = k.M(0x23262d), blue = k.M(0x2b5bff, { emissive: 0x0044ff });
      t.box(1.78, 0.95, 1.5, red, 0, 0.55, 1.35); t.box(1.5, 0.45, 0.05, glass, 0, 0.8, 2.12); t.box(1.78, 1.05, 2.7, red, 0, 0.5, -0.85); t.box(1.82, 0.14, 4.25, white, 0, 0.2, -0.05);
      t.both(s => {
        t.box(0.04, 0.36, 0.6, glass, s * 0.9, 0.8, 1.45);
        for (let i = 0; i < 3; i++) t.box(0.04, 0.5, 0.65, chrome, s * 0.9, 0.62, 0.1 - i * 0.8);
        t.box(0.06, 0.08, 3.4, chrome, s * 0.28, 1.22, -0.35); t.box(0.3, 0.16, 0.05, k.M(0xfff3c4, { emissive: 0x6a5a2a }), s * 0.6, 0.15, 2.12); t.box(0.2, 0.2, 0.05, k.brake, s * 0.7, 0.35, -2.22);
      });
      for (let i = 0; i < 9; i++) t.box(0.56, 0.05, 0.05, chrome, 0, 1.22, 1.2 - i * 0.39);
      t.box(1.2, 0.16, 0.25, blue, 0, 1.12, 1.6); t.box(1.86, 0.2, 0.2, chrome, 0, -0.06, 2.15);
      k.anim(s => { blue.emissiveIntensity = Math.sin(s * 16) > 0 ? 1.5 : 0.1; });
    },
  },
  {
    id: 'formula', name: 'Open Wheeler', price: 4500, paintable: true, desc: 'Low nose, big wings, wheels out in the wind.', wheels: { front: 1.0, rear: 1.08, width: 1.6, out: 0.14 },
    build: k => {
      const t = tools(k), black = k.M(0x1b1c20), white = k.M(0xf4f1e8), visor = k.M(0x2a6ad6);
      t.side([[2.3, -0.24], [2.3, -0.12], [0.7, 0.2], [-0.2, 0.28], [-1.8, 0.2], [-1.9, -0.28], [0.6, -0.3]], 0.56, k.paint);
      t.side([[-0.3, 0.2], [-0.45, 0.72], [-0.7, 0.72], [-1.7, 0.2]], 0.34, k.paint);
      t.both(s => {
        t.box(0.46, 0.3, 1.5, k.paint, s * 0.5, -0.1, -0.45); t.box(0.4, 0.2, 0.05, black, s * 0.5, -0.08, 0.32);
        for (const z of [1.22, -1.18]) { t.box(0.55, 0.04, 0.07, black, s * 0.45, -0.05, z + 0.14); t.box(0.55, 0.04, 0.07, black, s * 0.45, -0.16, z - 0.12); }
        t.box(0.04, 0.28, 0.5, white, s * 0.92, -0.2, 2.1); t.box(0.05, 0.55, 0.45, white, s * 0.62, 0.42, -1.95);
      });
      t.box(1.84, 0.05, 0.45, white, 0, -0.28, 2.1); t.box(1.5, 0.04, 0.2, k.paint, 0, -0.16, 1.98);
      t.box(1.24, 0.05, 0.38, white, 0, 0.66, -1.95); t.box(1.24, 0.05, 0.28, k.paint, 0, 0.46, -1.95, 0.2); t.box(0.1, 0.5, 0.2, black, 0, 0.3, -1.85);
      t.ball(0.2, white, 0, 0.42, 0.05); t.box(0.26, 0.1, 0.12, visor, 0, 0.44, 0.18);
      t.box(0.14, 0.14, 0.05, k.brake, 0, 0.0, -1.95);
    },
  },
  {
    id: 'duck', name: 'Rubber Duck', price: 5500, paintable: true, desc: 'Squeaky clean. Wobbles with excitement.',
    build: k => {
      const t = tools(k), beak = k.M(0xff8a2a), eye = k.M(0x1b1c20), white = k.M(0xffffff);
      t.ball(1.0, k.paint, 0, 0.35, -0.2, 0.95, 0.72, 1.75, 2); t.cone(0.45, 0.9, k.paint, 0, 0.95, -1.75, -0.9);
      const head = new THREE.Group();
      const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); head.add(o); };
      add(new THREE.IcosahedronGeometry(0.62, 2), k.paint, 0, 0, 0); add(new THREE.ConeGeometry(0.3, 0.6, 8).rotateX(Math.PI / 2), beak, 0, -0.1, 0.75, 1.2, 0.5, 1);
      for (const s of [1, -1]) { add(new THREE.IcosahedronGeometry(0.13, 1), white, s * 0.3, 0.16, 0.5); add(new THREE.IcosahedronGeometry(0.075, 1), eye, s * 0.33, 0.17, 0.6); }
      t.put(head, 0, 1.45, 0.75);
      t.both(s => { t.ball(0.5, k.paint, s * 0.85, 0.5, -0.45, 0.35, 0.6, 1.3); t.box(0.2, 0.14, 0.05, k.brake, s * 0.4, 0.2, -1.8); });
      k.anim(s => { head.rotation.z = Math.sin(s * 3) * 0.08; head.position.y = 1.45 + Math.sin(s * 6) * 0.03; });
    },
  },
  {
    id: 'tank', name: 'Battle Tank', price: 6000, paintable: true, desc: 'Armour plates, rolling tracks and a turret that looks around.', wheels: { hidden: true },
    build: k => {
      const t = tools(k), black = k.M(0x24262b), dark = k.M(0x3a3d36), steel = k.M(0x6c7068);
      t.side([[2.0, 0.1], [1.7, 0.42], [-1.9, 0.46], [-2.0, 0.1], [-1.7, -0.2], [1.6, -0.2]], 1.3, k.paint);
      t.box(2.15, 0.1, 3.7, k.paint, 0, 0.4, 0);
      const links: { m: THREE.Object3D; off: number; s: number }[] = [];
      t.both(s => {
        t.side([[1.75, 0.3], [2.05, 0.05], [1.5, GROUND + 0.02], [-1.5, GROUND + 0.02], [-2.05, 0.05], [-1.75, 0.3]], 0.42, black).position.x = s * 0.86;
        for (let i = 0; i < 5; i++) t.cyl(0.24, 0.24, 0.46, steel, s * 0.88, -0.2, 1.3 - i * 0.65, 0, Math.PI / 2, 8);
        for (let i = 0; i < 9; i++) links.push({ m: t.box(0.46, 0.04, 0.1, steel, s * 0.86, GROUND + 0.02, 0), off: i / 9, s });
        t.box(0.2, 0.12, 0.05, k.M(0xfff3c4, { emissive: 0x6a5a2a }), s * 0.5, 0.36, 1.82); t.box(0.2, 0.12, 0.05, k.brake, s * 0.6, 0.3, -2.0);
      });
      const turret = new THREE.Group();
      const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.rotation.x = rx; turret.add(o); };
      add(new THREE.CylinderGeometry(0.62, 0.82, 0.5, 8), k.paint, 0, 0.25, 0); add(new THREE.BoxGeometry(0.5, 0.3, 0.4), dark, 0, 0.24, 0.72);
      add(new THREE.CylinderGeometry(0.1, 0.13, 1.9, 8), dark, 0, 0.26, 1.7, Math.PI / 2); add(new THREE.CylinderGeometry(0.16, 0.16, 0.26, 8), black, 0, 0.26, 2.6, Math.PI / 2);
      add(new THREE.CylinderGeometry(0.26, 0.26, 0.12, 8), dark, 0.2, 0.55, -0.15); add(new THREE.CylinderGeometry(0.015, 0.015, 1.2, 4), black, -0.45, 0.95, -0.45);
      t.put(turret, 0, 0.45, -0.2);
      k.anim(s => {
        turret.rotation.y = Math.sin(s * 0.6) * 0.35;
        for (const l of links) l.m.position.z = 1.5 - ((s * 0.5 + l.off) % 1) * 3.0;
      });
    },
  },
  {
    id: 'rocket', name: 'Rocket Car', price: 7000, paintable: true, desc: 'A jet engine with a seat bolted to it.', wheels: { front: 0.85, rear: 1.15, width: 1.2 },
    build: k => {
      const t = tools(k), white = k.M(0xf4f1e8), dark = k.M(0x2c2f36), glass = k.M(0x4aa6ee), flame = k.M(0xff8a1a, { emissive: 0xff5a00 }), hot = k.M(0xffe27a, { emissive: 0xffc000 });
      t.cyl(0.6, 0.6, 2.9, k.paint, 0, 0.3, -0.2, Math.PI / 2, 0, 12); t.cone(0.6, 1.3, white, 0, 0.3, 1.9, Math.PI / 2, 0, 12); t.cyl(0.5, 0.7, 0.45, dark, 0, 0.3, -1.85, Math.PI / 2, 0, 12);
      t.ball(0.42, glass, 0, 0.78, 0.6, 0.9, 0.7, 1.5); t.cyl(0.61, 0.61, 0.2, white, 0, 0.3, 0.6, Math.PI / 2, 0, 12);
      t.both(s => { t.box(0.8, 0.06, 0.75, white, s * 0.75, 0.15, -1.2, 0, s * -0.3); t.box(0.34, 0.1, 0.16, dark, s * 0.6, -0.1, 1.22); t.box(0.34, 0.1, 0.16, dark, s * 0.6, -0.1, -1.18); t.box(0.1, 0.1, 0.05, k.brake, s * 1.0, 0.18, -1.6); });
      t.box(0.08, 0.95, 0.8, white, 0, 1.05, -1.35, -0.25);
      const f1 = t.cone(0.45, 1.1, flame, 0, 0.3, -2.5, -Math.PI / 2), f2 = t.cone(0.25, 0.8, hot, 0, 0.3, -2.4, -Math.PI / 2);
      k.anim(s => { f1.scale.set(1, 0.8 + Math.abs(Math.sin(s * 23)) * 0.5, 1); f2.scale.set(1, 0.8 + Math.abs(Math.sin(s * 31)) * 0.6, 1); });
    },
  },
  {
    id: 'shark', name: 'Land Shark', price: 7500, paintable: true, desc: 'Teeth at the front, fin on top, tail that swishes.',
    build: k => {
      const t = tools(k), white = k.M(0xf4f1e8), black = k.M(0x1b1c20), red = k.M(0xb3343a);
      t.ball(1.0, k.paint, 0, 0.42, 0.1, 0.92, 0.72, 2.0, 2); t.ball(0.95, white, 0, 0.2, 0.2, 0.86, 0.5, 1.85, 2);
      t.cone(0.45, 1.1, k.paint, 0, 1.4, -0.2, -0.35, 0, 4).scale.x = 0.3;
      t.box(1.0, 0.3, 0.5, red, 0, 0.12, 1.75, 0.2);
      for (let i = 0; i < 7; i++) { t.cone(0.08, 0.22, white, -0.42 + i * 0.14, 0.2, 1.98, Math.PI, 0, 4); t.cone(0.07, 0.18, white, -0.42 + i * 0.14, -0.02, 1.94, 0, 0, 4); }
      t.both(s => { t.ball(0.12, black, s * 0.62, 0.62, 1.3); t.box(0.9, 0.06, 0.5, k.paint, s * 0.98, 0.1, 0.2, 0, s * 0.4, s * -0.3); for (let i = 0; i < 3; i++) t.box(0.03, 0.4, 0.05, black, s * 0.9, 0.42, 0.75 - i * 0.16, 0.25); });
      const tail = new THREE.Group();
      const f = (y: number, rx: number) => { const m = new THREE.Mesh(new THREE.ConeGeometry(0.34, 1.0, 4), k.paint); m.position.set(0, y, -0.35); m.rotation.x = rx; m.scale.x = 0.3; tail.add(m); };
      f(0.45, -0.6); f(-0.2, Math.PI + 0.6); const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.06), k.brake); lamp.position.set(0, 0.1, -0.35); tail.add(lamp);
      t.put(tail, 0, 0.5, -1.9);
      k.anim(s => { tail.rotation.y = Math.sin(s * 5) * 0.35; });
    },
  },
  {
    id: 'ufo', name: 'Hover Saucer', price: 9000, paintable: true, desc: 'No wheels, no problem. Glows as it floats.', wheels: { hidden: true },
    build: k => {
      const t = tools(k), dome = k.M(0x8fe8ff, { transparent: true, opacity: 0.65 }), dark = k.M(0x2c2f36), green = k.M(0x6bd64a), eye = k.M(0x1b1c20), glow = k.M(0x7dffda, { emissive: 0x2affc0 });
      const s1 = new THREE.Group();
      const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); s1.add(o); return o; };
      add(new THREE.CylinderGeometry(0.9, 1.65, 0.36, 16), k.paint, 0, 0.36, 0); add(new THREE.CylinderGeometry(1.65, 0.8, 0.34, 16), dark, 0, 0.02, 0);
      add(new THREE.SphereGeometry(0.82, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), dome, 0, 0.52, 0);
      add(new THREE.IcosahedronGeometry(0.32, 1), green, 0, 0.8, 0); for (const s of [1, -1]) add(new THREE.IcosahedronGeometry(0.1, 1), eye, s * 0.13, 0.86, 0.26);
      add(new THREE.CylinderGeometry(0.7, 0.45, 0.1, 14), glow, 0, -0.2, 0);
      const bulbs: THREE.MeshLambertMaterial[] = [];
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, m = k.M(0xffe27a, { emissive: 0xffb000 }); bulbs.push(m); add(new THREE.IcosahedronGeometry(0.12, 0), m, Math.cos(a) * 1.5, 0.22, Math.sin(a) * 1.5); }
      t.put(s1, 0, 0.1, 0); t.box(0.5, 0.1, 0.06, k.brake, 0, 0.22, -1.66);
      k.anim(s => { s1.position.y = 0.1 + Math.sin(s * 2.5) * 0.07; bulbs.forEach((b, i) => { b.emissiveIntensity = Math.sin(s * 8 - i * 0.63) > 0.3 ? 1.5 : 0.1; }); });
    },
  },
  {
    id: 'pirate', name: 'Pirate Ship', price: 10000, paintable: true, desc: 'Full sail, cannons out, and somehow road legal.',
    build: k => {
      const t = tools(k), wood = k.M(0x7a4e2c), dark = k.M(0x55351d), deck = k.M(0xb98552), black = k.M(0x1b1c20), gold = k.M(0xf2c230), bone = k.M(0xf4f1e8);
      t.side([[2.4, 0.75], [1.7, -0.15], [-1.8, -0.2], [-2.1, 0.95], [-1.1, 0.95], [-1.0, 0.55], [1.4, 0.55]], 1.5, wood);
      t.box(1.54, 0.06, 2.4, deck, 0, 0.6, 0.15); t.both(s => {
        t.box(0.08, 0.16, 3.2, dark, s * 0.78, 0.62, 0); t.box(0.06, 0.08, 3.6, gold, s * 0.8, 0.3, 0);
        for (const z of [0.7, 0, -0.7]) t.cyl(0.08, 0.1, 0.5, black, s * 0.95, 0.42, z, 0, Math.PI / 2);
        t.box(0.2, 0.2, 0.05, k.M(0xfff3c4, { emissive: 0x8a6a1a }), s * 0.5, 0.75, -2.08); t.box(0.2, 0.12, 0.05, k.brake, s * 0.5, 0.45, -2.05);
      });
      t.cyl(0.06, 0.08, 2.6, dark, 0, 1.8, 0.2); t.cyl(0.04, 0.06, 1.5, dark, 0, 0.95, 2.6, 1.15); t.cyl(0.05, 0.05, 1.9, dark, 0, 2.5, 0.2, 0, Math.PI / 2);
      const sail = t.box(1.7, 1.25, 0.06, k.paint, 0, 1.85, 0.32), flag = t.box(0.05, 0.3, 0.5, black, 0, 3.0, -0.08);
      t.ball(0.22, bone, 0, 1.95, 0.4, 1, 1, 0.3); t.box(0.22, 0.12, 0.08, bone, 0, 1.72, 0.4); t.both(s => t.box(0.07, 0.08, 0.08, black, s * 0.08, 1.97, 0.46));
      k.anim(s => { sail.scale.z = 1 + Math.sin(s * 2) * 0.6; flag.rotation.y = Math.sin(s * 5) * 0.4; });
    },
  },
];

export const shopCar = (id: string): ShopCar | undefined => SHOP_CARS.find(c => c.id === id);
