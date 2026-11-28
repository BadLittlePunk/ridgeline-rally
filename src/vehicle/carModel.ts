// Original low-poly compact car model: a small boxy 80s-style hatchback and variants.
// All bodies share identical physics; only looks differ.
import * as THREE from 'three';
import { shopCar, ShopBody, WheelLook, MatOpts, buildWheel, fuse, RimStyle } from './shopCars';

export type StandardBody = 'hatch' | 'wagon' | 'pickup' | 'van' | 'coupe';
export type BodyKind = StandardBody | ShopBody;
const STANDARD: string[] = ['hatch', 'wagon', 'pickup', 'van', 'coupe'];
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

export const DEFAULT_LOOK: CarLook = { body: 'hatch', paint: 0xf2b632, wheels: 'classic', accessory: 'none', trail: 'none', stripe: 'none', color2: 0xf4f1e8, number: -1, sticker: 'none' };

function decalTexture(draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!; draw(g);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export const WHEEL_RADIUS = 0.36;
/** wheel centre height (body space) with the car standing still on flat ground */
export const REST_AXLE = -0.125;
export const WHEEL_POS: [number, number, number][] = [
  [0.78, -0.2, 1.22], [-0.78, -0.2, 1.22], // front left, front right (x+ = left)
  [0.78, -0.2, -1.18], [-0.78, -0.2, -1.18],
];

function extrudeSide(profile: [number, number][], width: number, mat: THREE.Material): THREE.Mesh {
  // profile in (z, y); extrude along x, centred
  const shape = new THREE.Shape();
  profile.forEach(([z, y], i) => (i ? shape.lineTo(z, y) : shape.moveTo(z, y)));
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 1 });
  g.translate(0, 0, -width / 2);
  g.rotateY(-Math.PI / 2); // shape x(z) -> world z, extrusion -> world x
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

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
  const shop = shopCar(look.body);
  if (!shop && !STANDARD.includes(look.body)) look.body = 'hatch';
  const anims: ((t: number) => void)[] = [];
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const allMats: THREE.Material[] = [];
  const M = (color: number, extra: THREE.MeshLambertMaterialParameters = {}) => {
    const m = new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });
    allMats.push(m);
    return m;
  };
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
  const paint: THREE.Material = shop ? real(paintColor, FINISH[fin]) : fin !== 'gloss' && !opts.ghost ? real(paintColor, { ...FINISH[fin], flat: true }) : M(paintColor);
  if (fin === 'pearl' && (paint as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) { (paint as THREE.MeshPhysicalMaterial).iridescence = 0.9; (paint as THREE.MeshPhysicalMaterial).iridescenceIOR = 1.6; }
  const paintDark = M(new THREE.Color(look.paint).multiplyScalar(0.8).getHex());
  const glass = M(0x23262d);
  const chrome = M(0xc9ccd2);
  const black = M(0x1b1c20);
  const head = M(0xfff3c4, { emissive: 0x6a5a2a });
  const brake = shop ? real(0xb01a1a, { rough: 0.15, glow: 1 }) : M(0xd8382f, { emissive: 0x300000 });
  const interior = M(0x34363d);

  if (shop) { shop.build({ body, paint, brake, mat: real, anim: f => anims.push(f) }); fuse(body); }
  else {
  const W = 1.66;
  const lower = (len: number): [number, number][] => [
    [len / 2, -0.12], [len / 2 + 0.06, 0.18], [len / 2 - 0.05, 0.4], [len / 2 - 0.9, 0.5],
    [-len / 2 + 0.1, 0.55], [-len / 2, 0.42], [-len / 2 - 0.02, -0.12],
  ];
  let len = 3.75;
  let cabin: [number, number][] = [];
  let roofY = 1.12;
  switch (look.body) {
    case 'hatch': cabin = [[0.62, 0.5], [-0.05, 1.1], [-1.45, 1.1], [-1.82, 0.55]]; break;
    case 'wagon': len = 4.05; cabin = [[0.62, 0.5], [-0.05, 1.12], [-1.9, 1.12], [-2.0, 0.55]]; roofY = 1.14; break;
    case 'coupe': cabin = [[0.4, 0.5], [-0.35, 0.98], [-1.2, 0.98], [-1.85, 0.55]]; roofY = 1.0; break;
    case 'pickup': len = 4.1; cabin = [[0.75, 0.5], [0.15, 1.12], [-0.75, 1.12], [-0.8, 0.55]]; break;
    case 'van': len = 3.95; cabin = [[1.2, 0.5], [0.55, 1.42], [-1.9, 1.42], [-1.98, 0.55]]; roofY = 1.44; break;
  }
  const lowerMesh = extrudeSide(lower(len), W, paint);
  lowerMesh.position.z = 0.1;
  body.add(lowerMesh);
  // glass cabin, slightly narrower
  const cab = extrudeSide(cabin, W - 0.22, opts.ghost ? paint : glass);
  cab.position.z = 0.1;
  body.add(cab);
  // body-coloured roof slab and pillars
  const roofLen = Math.abs(cabin[2][0] - cabin[1][0]) + 0.1;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(W - 0.16, 0.08, roofLen), paint);
  roof.position.set(0, roofY + 0.02, 0.1 + (cabin[1][0] + cabin[2][0]) / 2);
  roof.castShadow = true;
  body.add(roof);
  const pillar = (z0: number, y0: number, z1: number, y1: number) => {
    for (const sd of [-1, 1]) {
      const dz = z1 - z0, dy = y1 - y0, L = Math.hypot(dz, dy);
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.08, L, 0.12), paint);
      p.position.set(sd * (W / 2 - 0.12), (y0 + y1) / 2, 0.1 + (z0 + z1) / 2);
      p.rotation.x = Math.atan2(dz, dy);
      body.add(p);
    }
  };
  pillar(cabin[0][0], cabin[0][1], cabin[1][0], cabin[1][1]);
  pillar(cabin[3][0], cabin[3][1], cabin[2][0], cabin[2][1]);
  if (look.body !== 'pickup' && look.body !== 'coupe') pillar(-0.75, 0.55, -0.75, roofY);
  // interior seats visible through glass
  if (!opts.ghost) {
    for (const sd of [-1, 1]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.5, 0.15), interior);
      seat.position.set(sd * 0.36, 0.8, -0.45);
      seat.rotation.x = -0.15;
      body.add(seat);
    }
  }
  if (look.body === 'pickup') {
    // open bed
    const bedL = 1.55;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(W - 0.1, 0.06, bedL), black);
    floor.position.set(0, 0.5, -1.15);
    body.add(floor);
    for (const sd of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, bedL), paint);
      side.position.set(sd * (W / 2 - 0.02), 0.7, -1.15);
      body.add(side);
    }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(W, 0.32, 0.08), paint);
    tail.position.set(0, 0.7, -1.92);
    body.add(tail);
  }
  // bumpers
  const fb = new THREE.Mesh(new THREE.BoxGeometry(W + 0.08, 0.16, 0.18), chrome);
  fb.position.set(0, 0.0, len / 2 + 0.16);
  const rb = fb.clone(); rb.position.z = -len / 2 + 0.04;
  body.add(fb, rb);
  // lights
  for (const sd of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.05), head);
    h.position.set(sd * 0.55, 0.28, len / 2 + 0.17);
    body.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.05), brake);
    t.position.set(sd * 0.6, 0.36, -len / 2 + 0.06);
    body.add(t);
  }
  // grille
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.04), black);
  grille.position.set(0, 0.28, len / 2 + 0.17);
  body.add(grille);
  // side stripe trim
  for (const sd of [-1, 1]) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, len - 0.5), paintDark);
    trim.position.set(sd * (W / 2 + 0.05), 0.25, 0.1);
    body.add(trim);
  }
  // livery (cosmetic)
  if (!opts.ghost) {
    const c2 = M(look.color2 ?? 0xf4f1e8);
    if (look.stripe === 'side') for (const sd of [-1, 1]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, len - 0.6), c2); st.position.set(sd * (W / 2 + 0.06), 0.3, 0.1); body.add(st); }
    if (look.stripe === 'twotone') for (const sd of [-1, 1]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.26, len - 0.3), c2); st.position.set(sd * (W / 2 + 0.055), 0.04, 0.1); body.add(st); }
    if (look.stripe === 'racing') for (const x of [-0.2, 0.2]) {
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, 0.95), c2); hood.position.set(x, 0.52, len / 2 - 0.4); hood.rotation.x = 0.1; body.add(hood);
      const rf = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, roofLen * 0.95), c2); rf.position.set(x, roofY + 0.07, roof.position.z); body.add(rf);
    }
    if (look.number !== undefined && look.number >= 0) {
      const tex = decalTexture(g => { g.fillStyle = '#fffaf0'; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill(); g.fillStyle = '#1d1f24'; g.font = '900 72px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(look.number), 64, 70); });
      const nm = new THREE.MeshLambertMaterial({ map: tex, transparent: true }); allMats.push(nm);
      for (const sd of [-1, 1]) { const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), nm); pl.position.set(sd * (W / 2 + 0.065), 0.28, -0.1); pl.rotation.y = sd * Math.PI / 2; body.add(pl); }
    }
    if (look.sticker && look.sticker !== 'none') {
      const glyph = { star: '★', flame: '🔥', bolt: '⚡', heart: '♥' }[look.sticker];
      const col = { star: '#ffd23f', flame: '#ff6a2a', bolt: '#ffe14a', heart: '#ff4f7b' }[look.sticker];
      const tex = decalTexture(g => { g.fillStyle = col; g.font = '100px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(glyph, 64, 70); });
      const sm = new THREE.MeshLambertMaterial({ map: tex, transparent: true }); allMats.push(sm);
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), sm); pl.rotation.x = -Math.PI / 2 + 0.1; pl.position.set(0, 0.54, len / 2 - 0.45); body.add(pl);
    }
  }

  // accessories
  switch (look.accessory) {
    case 'roofrack': {
      for (const sd of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, roofLen * 0.9), black); r.position.set(sd * 0.6, roofY + 0.14, roof.position.z); body.add(r); }
      for (const z of [-0.4, 0.2]) { const r = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.05, 0.06), black); r.position.set(0, roofY + 0.18, roof.position.z + z); body.add(r); }
      break;
    }
    case 'roofbox': {
      const bx = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.28, 1.25), M(0x2c2f36));
      bx.position.set(0, roofY + 0.2, roof.position.z); bx.castShadow = true; body.add(bx); break;
    }
    case 'spoiler': {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(W, 0.05, 0.32), black);
      wing.position.set(0, roofY + 0.05, cabin[2][0] + 0.05);
      body.add(wing); break;
    }
    case 'flag': {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.4), black);
      pole.position.set(-0.6, roofY + 0.7, -1.2); body.add(pole);
      const fl = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.3, 0.45), M(0xef6a4c));
      fl.position.set(-0.6, roofY + 1.25, -1.45); body.add(fl); break;
    }
    case 'bullbar': {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.5, 0.08), black);
      bar.position.set(0, 0.25, len / 2 + 0.3); body.add(bar); break;
    }
    case 'lightbar': {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.14), black);
      bar.position.set(0, roofY + 0.12, roof.position.z + roofLen / 2 - 0.1); body.add(bar);
      for (let i = 0; i < 4; i++) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.02), head); l.position.set(-0.45 + i * 0.3, roofY + 0.12, roof.position.z + roofLen / 2 - 0.02); body.add(l); }
      break;
    }
  }

  }

  // wheels
  const wl: WheelLook = shop ? { ...(shop.wheels ?? {}), ...(look.rimStyle ? { rim: look.rimStyle } : {}), ...(look.rimColor != null ? { rimColor: look.rimColor } : {}) } : {};
  const wheels: THREE.Group[] = [], spinners: THREE.Group[] = [], wheelLift: number[] = [];
  const r = look.wheels === 'offroad' ? WHEEL_RADIUS * 1.08 : WHEEL_RADIUS;
  const tyreW = look.wheels === 'offroad' ? 0.34 : 0.26;
  const tyreG = new THREE.CylinderGeometry(r, r, tyreW, 12); tyreG.rotateZ(Math.PI / 2);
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
    if (shop) {
      if (!wl.hidden) { const wheel = buildWheel({ mat: real }, wl, WHEEL_RADIUS, 0.26, x > 0 ? 1 : -1); fuse(wheel); spin.add(wheel); }
      root.add(pivot);
      wheels.push(pivot); spinners.push(spin);
      continue;
    }
    const tyre = new THREE.Mesh(tyreG, black);
    tyre.castShadow = true;
    spin.add(tyre);
    const sd = x > 0 ? 1 : -1;
    const rimMat = look.rimColor != null ? M(look.rimColor) : look.wheels === 'sport' ? M(0x2c2f36) : look.wheels === 'steelie' ? M(0xe0e2e6) : chrome;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.6, 0.04, look.wheels === 'classic' ? 10 : 6), rimMat);
    rim.rotation.z = Math.PI / 2; rim.position.x = sd * (tyreW / 2 + 0.005);
    spin.add(rim);
    if (look.wheels === 'sport' || look.wheels === 'offroad') {
      for (let k = 0; k < 5; k++) {
        const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, r * 1.1, 0.07), look.wheels === 'sport' ? chrome : M(0x8a8f99));
        sp.position.x = sd * (tyreW / 2 + 0.02);
        sp.rotation.x = (k / 5) * Math.PI;
        spin.add(sp);
      }
    } else {
      const hub = new THREE.Mesh(new THREE.BoxGeometry(0.05, r * 0.35, r * 0.35), black);
      hub.position.x = sd * (tyreW / 2 + 0.02); spin.add(hub);
    }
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
