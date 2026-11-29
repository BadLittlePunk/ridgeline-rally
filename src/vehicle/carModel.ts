// Original low-poly compact car model: a small boxy 80s-style hatchback and variants.
// All bodies share identical physics; only looks differ.
import * as THREE from 'three';
import { shopCar, ShopBody, WheelLook, MatOpts, buildWheel, fuse, RimStyle } from './shopCars';

export type StandardBody = 'hatch' | 'wagon' | 'pickup' | 'van' | 'coupe';
export type BodyKind = StandardBody | ShopBody;
export type WheelStyle = 'classic' | 'sport' | 'offroad' | 'steelie';
export type Accessory = 'none' | 'roofrack' | 'spoiler' | 'roofbox' | 'flag' | 'bullbar' | 'lightbar';
export type Stripe = 'none' | 'side' | 'racing' | 'twotone';
export type Sticker = 'none' | 'star' | 'flame' | 'bolt' | 'heart';
export type Finish = 'gloss' | 'metallic' | 'matte' | 'pearl' | 'chrome';
const FINISH: Record<Finish, MatOpts> = {
  gloss: { metal: 0.25, rough: 0.28, coat: 1 }, metallic: { metal: 0.7, rough: 0.3, coat: 1 }, matte: { metal: 0.05, rough: 0.9 },
  pearl: { metal: 0.4, rough: 0.2, coat: 1 }, chrome: { metal: 1, rough: 0.07 },
};

export interface CarLook {
  body: BodyKind;
  paint: number;
  wheels: WheelStyle;
  accessory: Accessory;
  trail: 'none' | 'smoke' | 'sparkle' | 'rainbow' | 'fire' | 'stardust';
  stripe?: Stripe;
  color2?: number;
  number?: number;      // door number 0-99, -1 for none
  sticker?: Sticker;
  finish?: Finish;      // paint finish
  rimStyle?: RimStyle;  // shop cars: wheel design
  rimColor?: number;    // rim colour (any car)
  glow?: number;        // underglow colour, 0 / undefined = none
}

export const DEFAULT_LOOK: CarLook = { body: 'pip', paint: 0xf2b632, wheels: 'classic', accessory: 'none', trail: 'none', stripe: 'none', color2: 0xf4f1e8, number: -1, sticker: 'none' };


export const WHEEL_RADIUS = 0.36;
/** wheel centre height (body space) with the car standing still on flat ground */
export const REST_AXLE = -0.125;
export const WHEEL_POS: [number, number, number][] = [
  [0.78, -0.2, 1.22], [-0.78, -0.2, 1.22], // front left, front right (x+ = left)
  [0.78, -0.2, -1.18], [-0.78, -0.2, -1.18],
];


export interface CarMeshes {
  root: THREE.Group;       // moves with physics body
  body: THREE.Group;       // tilts slightly with suspension
  wheels: THREE.Group[];   // wheel pivots (steer about y)
  spinners: THREE.Group[]; // spin about x
  paintMats: THREE.Material[];
  brakeMat: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;
  allMats: THREE.Material[];
  /** per-wheel height offset so oversized wheels still sit on the ground */
  wheelLift: number[];
  /** animated parts (turrets, lights, flames); t in seconds */
  anim(t: number): void;
}

export function buildCar(given: Partial<CarLook> | undefined, opts: { ghost?: boolean; ghostColor?: number } = {}): CarMeshes {
  // looks also arrive from other players and saved runs: fall back safely on anything unknown
  const look: CarLook = { ...DEFAULT_LOOK, ...(given ?? {}) };
  if (!shopCar(look.body)) look.body = 'pip';
  const shop = shopCar(look.body)!;
  const anims: ((t: number) => void)[] = [];
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const allMats: THREE.Material[] = [];
  /** reflective material used by the shop cars; identical looks share one material */
  const pool = new Map<string, THREE.MeshStandardMaterial>();
  const real = (color: number, o: MatOpts = {}): THREE.MeshStandardMaterial => {
    const key = color + JSON.stringify(o), shared = !o.glow && pool.get(key);
    if (shared) return shared;
    const base = { color, metalness: o.metal ?? 0, roughness: o.rough ?? 0.5, flatShading: !!o.flat, transparent: o.alpha !== undefined, opacity: o.alpha ?? 1, depthWrite: o.alpha === undefined };
    const m = o.coat && !opts.ghost ? new THREE.MeshPhysicalMaterial({ ...base, clearcoat: o.coat, clearcoatRoughness: 0.08 }) : new THREE.MeshStandardMaterial(base);
    if (o.glow) { m.emissive.set(color); m.emissiveIntensity = o.glow; }
    pool.set(key, m);
    allMats.push(m);
    return m;
  };
  const paintColor = opts.ghost ? (opts.ghostColor ?? 0xffffff) : look.paint;
  const fin: Finish = (look.finish && FINISH[look.finish]) ? look.finish : 'gloss';
  const paint: THREE.Material = real(paintColor, FINISH[fin]);
  if (fin === 'pearl' && (paint as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) { (paint as THREE.MeshPhysicalMaterial).iridescence = 0.9; (paint as THREE.MeshPhysicalMaterial).iridescenceIOR = 1.6; }
  const brake = real(0xb01a1a, { rough: 0.15, glow: 1 });

  const accent = real(opts.ghost ? paintColor : (look.color2 ?? 0xf4f1e8), { metal: 0.2, rough: 0.3, coat: 1 });
  shop.build({ body, paint, accent, brake, mat: real, anim: f => anims.push(f) });
  fuse(body);

  // wheels
  const wl: WheelLook = { ...(shop.wheels ?? {}), ...(look.rimStyle ? { rim: look.rimStyle } : {}), ...(look.rimColor != null ? { rimColor: look.rimColor } : {}) };
  const wheels: THREE.Group[] = [], spinners: THREE.Group[] = [], wheelLift: number[] = [];
  for (let i = 0; i < 4; i++) {
    const pivot = new THREE.Group();
    const [x, y, z] = WHEEL_POS[i];
    const scale = (i < 2 ? wl.front : wl.rear) ?? 1;
    wheelLift.push(WHEEL_RADIUS * (scale - 1));
    // wheel at its resting height (the suspension's static sag), so ghosts, replays and previews sit on the ground
    pivot.position.set(x + Math.sign(x) * (wl.out ?? 0), REST_AXLE + wheelLift[i], z);
    pivot.visible = !wl.hidden;
    const spin = new THREE.Group();
    spin.scale.set(wl.width ?? 1, scale, scale);
    pivot.add(spin);
    if (!wl.hidden) { const wheel = buildWheel({ mat: real }, wl, WHEEL_RADIUS, 0.26, x > 0 ? 1 : -1); fuse(wheel); spin.add(wheel); }
    root.add(pivot);
    wheels.push(pivot); spinners.push(spin);
  }

  // neon underglow: a soft additive pool of light on the ground under the car
  if (look.glow && !opts.ghost) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const gm = new THREE.MeshBasicMaterial({ color: look.glow, map: new THREE.CanvasTexture(c), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    allMats.push(gm);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 5.4), gm);
    pool.rotation.x = -Math.PI / 2; pool.position.y = -0.46; pool.renderOrder = 2;
    root.add(pool);
    anims.push(t => { gm.opacity = 0.8 + 0.2 * Math.sin(t * 2.6); });
  }

  if (opts.ghost) {
    for (const m of allMats) { (m as THREE.MeshLambertMaterial).transparent = true; (m as THREE.MeshLambertMaterial).opacity = 0.38; m.depthWrite = false; }
    root.traverse(o => { (o as THREE.Mesh).castShadow = false; });
  }
  return { root, body, wheels, spinners, paintMats: [paint], brakeMat: brake, allMats, wheelLift, anim: t => { for (const f of anims) f(t); } };
}

export function disposeCar(c: CarMeshes) {
  c.root.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
  c.allMats.forEach(m => { (m as THREE.MeshLambertMaterial).map?.dispose(); m.dispose(); });
}
