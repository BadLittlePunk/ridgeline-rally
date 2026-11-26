// AI rivals for single-player races (CrazyGames build): three cars that follow the main road with a
// corner-aware speed profile, pick lanes to get past each other and the player, bump into the player,
// and finish at roughly gold / silver / bronze pace so there is always someone to race.
import * as THREE from 'three';
import { World, RoadSample } from '../world/gen';
import { buildCar, CarMeshes, disposeCar, DEFAULT_LOOK, CarLook, BodyKind } from '../vehicle/carModel';
import { nameTagTexture } from '../world/textures';

const SPACING = 4;          // metres between road samples
const CAR_LEN = 4.1, CAR_W = 1.9;

interface RivalDef { name: string; look: CarLook; pace: number; color: string }

const DEFS: RivalDef[] = [
  { name: 'Kestrel', pace: 1.06, color: '#ff8a7a', look: { ...DEFAULT_LOOK, body: 'rally' as BodyKind, paint: 0x2f6fdf, color2: 0xf4f1e8, stripe: 'racing', number: 3 } },
  { name: 'Juno', pace: 1.2, color: '#ffd36b', look: { ...DEFAULT_LOOK, body: 'coupe', paint: 0x23a36b, color2: 0x101418, stripe: 'twotone', number: 8 } },
  { name: 'Marlow', pace: 1.4, color: '#9fd8ff', look: { ...DEFAULT_LOOK, body: 'wagon', paint: 0xe9e4d8, color2: 0xd8322a, stripe: 'side', number: 21 } },
];

class Rival {
  meshes: CarMeshes;
  tag: THREE.Sprite;
  s: number;            // distance along the main road
  lat: number;          // sideways offset from the centre line (+ = right)
  latTarget: number;
  v = 0;
  k: number;            // speed multiplier on the base profile
  finishTime: number | null = null;
  launchDelay: number;
  pos = new THREE.Vector3();
  heading = 0;
  constructor(public def: RivalDef, scene: THREE.Object3D, s: number, lat: number, k: number, delay: number) {
    this.meshes = buildCar(def.look);
    scene.add(this.meshes.root);
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTagTexture(def.name, def.color), depthTest: false, transparent: true }));
    this.tag.scale.set(2.4, 0.6, 1);
    this.tag.position.y = 2.25;
    this.tag.renderOrder = 10;
    this.meshes.root.add(this.tag);
    this.s = s; this.lat = lat; this.latTarget = lat; this.k = k; this.launchDelay = delay;
  }
}

export class Rivals {
  cars: Rival[] = [];
  private S: RoadSample[];
  private vProfile: Float32Array;
  private finishS: number;
  private started = false;
  private playerHint = 0;
  /** player progress along the main road (metres) and sideways offset */
  playerS = 0;
  playerLat = 0;
  private right = new THREE.Vector3();

  constructor(private world: World, private scene: THREE.Object3D, private rideH: number, startIndex: number) {
    this.S = world.roads[0].samples;
    const S = this.S, n = S.length;
    const cps = world.checkpoints;
    const endIdx = cps.length ? cps[cps.length - 1].sampleIndex : n - 1;
    this.finishS = S[endIdx].s;
    // corner speed limit per sample (same yardstick the medal times use), then brake / accelerate limits
    const grip = 0.9 + 0.1 * world.weatherGrip;
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = S[Math.max(0, i - 6)], c = S[Math.min(n - 1, i + 18)];
      const curv = 1 - (a.tx * c.tx + a.tz * c.tz);
      v[i] = (curv > 0.4 ? 15 : curv > 0.15 ? 20.5 : curv > 0.05 ? 26.5 : 32) * grip;
    }
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * 9 * SPACING));
    this.vProfile = v;
    // grid: rivals start just ahead of the player, alternating sides
    const s0 = S[startIndex].s, w = S[startIndex].w;
    DEFS.forEach((d, i) => {
      const lat = (i % 2 === 0 ? -1 : 1) * Math.min(2.4, w * 0.45);
      this.cars.push(new Rival(d, scene, s0 + 9 * (DEFS.length - i), lat, 1 / d.pace, 0.15 + i * 0.12));
    });
    this.playerS = s0;
    this.cars.forEach(c => this.place(c, 0));
  }

  start() { this.started = true; }

  private sampleAt(s: number) {
    const S = this.S, f = Math.max(0, Math.min(S.length - 1.001, s / SPACING));
    const i = Math.floor(f), t = f - i, a = S[i], b = S[i + 1];
    return {
      x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
      tx: a.tx + (b.tx - a.tx) * t, tz: a.tz + (b.tz - a.tz) * t, w: a.w + (b.w - a.w) * t, i,
    };
  }

  private place(c: Rival, dt: number) {
    const p = this.sampleAt(c.s);
    const tl = Math.hypot(p.tx, p.tz) || 1, tx = p.tx / tl, tz = p.tz / tl;
    const rx = -tz, rz = tx; // right of travel
    c.pos.set(p.x + rx * c.lat, 0, p.z + rz * c.lat);
    // sit on whatever is under the wheels (road deck, bridge or terrain)
    const ground = Math.max(p.y, this.world.height(c.pos.x, c.pos.z) - 0.05);
    c.pos.y = ground + this.rideH;
    const ahead = this.sampleAt(c.s + 6), behind = this.sampleAt(c.s - 6);
    const pitch = -Math.atan2(ahead.y - behind.y, 12);
    const yaw = Math.atan2(tx, tz) + Math.atan2(c.latTarget - c.lat, 18) * 0.6;
    c.heading = yaw;
    const root = c.meshes.root;
    root.position.copy(c.pos);
    root.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    // wheels: spin with speed, steer into the bend
    const turn = Math.atan2(tx * ahead.tz - tz * ahead.tx, tx * ahead.tx + tz * ahead.tz);
    c.meshes.wheels[0].rotation.y = c.meshes.wheels[1].rotation.y = THREE.MathUtils.clamp(-turn * 2.5, -0.5, 0.5);
    for (const sp of c.meshes.spinners) sp.rotation.x += (c.v * dt) / 0.36;
    c.meshes.anim(performance.now() / 1000);
  }

  /** Where the player is along the road (search near the last known spot). */
  private trackPlayer(pos: THREE.Vector3) {
    const S = this.S;
    let best = Infinity, bi = this.playerHint;
    const lo = Math.max(0, this.playerHint - 25), hi = Math.min(S.length - 1, this.playerHint + 60);
    for (let k = lo; k <= hi; k++) { const d = (S[k].x - pos.x) ** 2 + (S[k].z - pos.z) ** 2; if (d < best) { best = d; bi = k; } }
    if (best > 900) { // lost (shortcut, recovery): full search
      for (let k = 0; k < S.length; k += 2) { const d = (S[k].x - pos.x) ** 2 + (S[k].z - pos.z) ** 2; if (d < best) { best = d; bi = k; } }
    }
    this.playerHint = bi;
    const a = S[bi], dx = pos.x - a.x, dz = pos.z - a.z;
    this.playerS = a.s + dx * a.tx + dz * a.tz;
    this.playerLat = dx * -a.tz + dz * a.tx;
  }

  /**
   * Advance the rivals and resolve bumps with the player. Returns the impact strength (0 = none).
   * `racing` is false before the start; rivals keep driving after the player finishes.
   */
  update(dt: number, raceMs: number, racing: boolean, player: { pos: THREE.Vector3; vel: THREE.Vector3; speed: number }): number {
    this.trackPlayer(player.pos);
    let impact = 0;
    for (const c of this.cars) {
      if (this.started && racing) {
        if (c.launchDelay > 0) c.launchDelay -= dt;
        else {
          const i = Math.min(this.S.length - 1, Math.floor(c.s / SPACING) + 3);
          let target = this.vProfile[i] * c.k;
          // keep the race close: ease off when far ahead of the player, push a little when far behind
          const gap = c.s - this.playerS;
          if (c.finishTime == null) target *= gap > 160 ? 0.78 : gap > 90 ? 0.86 : gap > 40 ? 0.94 : gap < -150 ? 1.1 : gap < -60 ? 1.05 : 1;
          else target = Math.max(0, c.v - 6 * dt) ; // cruise to a stop after the line
          // traffic: don't drive through a car right in front in the same lane
          for (const o of this.cars) {
            if (o === c) continue;
            const ds = o.s - c.s;
            if (ds > 0 && ds < 12 && Math.abs(o.lat - c.lat) < CAR_W + 0.3) {
              const w = this.sampleAt(c.s).w;
              const side = o.lat > 0 ? -1 : 1;
              c.latTarget = THREE.MathUtils.clamp(o.lat + side * 2.6, -w * 0.55, w * 0.55);
              if (ds < 7) target = Math.min(target, o.v);
            }
          }
          const pds = this.playerS - c.s;
          if (pds > 0 && pds < 12 && Math.abs(this.playerLat - c.lat) < CAR_W + 0.4) {
            const w = this.sampleAt(c.s).w;
            c.latTarget = THREE.MathUtils.clamp(this.playerLat + (this.playerLat > 0 ? -2.7 : 2.7), -w * 0.55, w * 0.55);
            if (pds < 6) target = Math.min(target, player.speed);
          }
          const acc = target > c.v ? (c.v < 15 ? 4.2 : 3.2) : -11;
          c.v = target > c.v ? Math.min(target, c.v + acc * dt) : Math.max(target, c.v + acc * dt);
          c.s += c.v * dt;
          c.lat += (c.latTarget - c.lat) * Math.min(1, dt * 1.6);
          if (c.finishTime == null && c.s >= this.finishS) c.finishTime = raceMs;
        }
      }
      // bumping with the player (in the road's frame)
      const ds = this.playerS - c.s, dl = this.playerLat - c.lat;
      if (Math.abs(ds) < CAR_LEN && Math.abs(dl) < CAR_W && Math.abs(player.pos.y - c.pos.y) < 2.5) {
        const p = this.sampleAt(c.s);
        const tl = Math.hypot(p.tx, p.tz) || 1;
        const fx = p.tx / tl, fz = p.tz / tl;
        this.right.set(-fz, 0, fx);
        const overlapLat = CAR_W - Math.abs(dl), overlapLong = CAR_LEN - Math.abs(ds);
        if (overlapLat < overlapLong) {
          // side by side: shove apart sideways
          const sgn = Math.sign(dl) || 1;
          player.pos.addScaledVector(this.right, sgn * overlapLat * 0.6);
          c.lat -= sgn * overlapLat * 0.4; c.latTarget = c.lat;
          const vl = player.vel.dot(this.right);
          if (vl * sgn < 0) { player.vel.addScaledVector(this.right, -vl * 1.4); impact = Math.max(impact, Math.abs(vl) / 8); }
        } else {
          // nose to tail: trade speed
          const sgn = Math.sign(ds) || 1;
          const pv = player.vel.x * fx + player.vel.z * fz;
          player.pos.x += fx * sgn * overlapLong * 0.6; player.pos.z += fz * sgn * overlapLong * 0.6;
          c.s -= sgn * overlapLong * 0.4;
          const rel = pv - c.v;
          if (rel * -sgn > 0) {
            const share = rel * 0.5;
            player.vel.x -= fx * share; player.vel.z -= fz * share;
            c.v = Math.max(0, c.v + share);
            impact = Math.max(impact, Math.abs(rel) / 10);
          }
        }
      }
      this.place(c, dt);
    }
    return impact;
  }

  /** Race position of the player right now (1 = leading) out of cars + 1. */
  position(playerFinishMs: number | null): number {
    let ahead = 0;
    for (const c of this.cars) {
      if (playerFinishMs != null) { if (c.finishTime != null && c.finishTime < playerFinishMs) ahead++; }
      else if (c.finishTime != null || c.s > this.playerS) ahead++;
    }
    return ahead + 1;
  }

  get field() { return this.cars.length + 1; }

  setVisible(v: boolean) { for (const c of this.cars) c.meshes.root.visible = v; }

  /** hide name tags close to the camera */
  fadeTags(cam: THREE.Vector3) {
    for (const c of this.cars) { const d = cam.distanceTo(c.pos); c.tag.visible = d > 8; c.tag.material.opacity = THREE.MathUtils.clamp((d - 8) / 8, 0, 1); }
  }

  /** for the minimap */
  dots() { return this.cars.map(c => ({ x: c.pos.x, z: c.pos.z, color: c.def.color })); }

  dispose() {
    for (const c of this.cars) {
      this.scene.remove(c.meshes.root);
      disposeCar(c.meshes);
      c.tag.material.map?.dispose(); c.tag.material.dispose();
    }
    this.cars = [];
  }
}
