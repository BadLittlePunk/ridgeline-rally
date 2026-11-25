// Third-person chase camera: smooth yaw follow, speed-reactive distance/FOV,
// slope-aware height, airborne stabilisation, terrain anti-clipping and shake.
import * as THREE from 'three';
import { World } from '../world/gen';

export type CamMode = 'chase' | 'far' | 'hood';

export class ChaseCamera {
  mode: CamMode = 'chase';
  private dir = new THREE.Vector3(0, 0, 1);
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private shake = 0;
  private fovKick = 0;
  baseFov = 70;
  private initialised = false;

  constructor(public cam: THREE.PerspectiveCamera, public world: World) {}

  cycle() { this.mode = this.mode === 'chase' ? 'far' : this.mode === 'far' ? 'hood' : 'chase'; }
  addShake(v: number) { this.shake = Math.min(1.2, this.shake + v); }
  kick(v: number) { this.fovKick = Math.max(this.fovKick, v); }
  snap() { this.initialised = false; }

  update(dt: number, carPos: THREE.Vector3, carQuat: THREE.Quaternion, vel: THREE.Vector3, grounded: boolean, boosting: boolean) {
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(carQuat);
    const speed = vel.length();
    // heading target: car's facing, blended toward travel direction at speed (shows drift angle)
    const target = fwd.clone();
    if (grounded) {
      target.y *= 0.65;
    } else {
      // in the air follow the flight path rather than the car's tumbling
      if (speed > 4) target.copy(vel).normalize(); else target.copy(this.dir);
      target.y *= 0.4;
    }
    const flatVel = new THREE.Vector3(vel.x, 0, vel.z);
    if (grounded && flatVel.length() > 8 && flatVel.dot(fwd) > 0) target.lerp(flatVel.normalize().setY(target.y), 0.3);
    target.normalize();
    if (!this.initialised) { this.dir.copy(target); }
    const k = 1 - Math.exp(-(grounded ? 5.5 : 2.2) * dt);
    this.dir.lerp(target, k).normalize();

    let dist = 7.0, height = 2.6, lookAhead = 3, lookUp = 0.9;
    if (this.mode === 'far') { dist = 9.5; height = 3.6; lookAhead = 4; lookUp = 1.2; }
    dist += Math.min(1, speed / 45) * 1.4;
    if (this.mode === 'hood') {
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(carQuat);
      this.pos.copy(carPos).addScaledVector(up, 1.15).addScaledVector(fwd, 0.4);
      this.look.copy(carPos).addScaledVector(up, 1.0).addScaledVector(fwd, 20);
    } else {
      const desired = new THREE.Vector3().copy(carPos).addScaledVector(this.dir, -dist);
      desired.y += height;
      // terrain anti-clipping: sample along the camera ray and lift if blocked
      for (let i = 1; i <= 6; i++) {
        const f = i / 6;
        const px = THREE.MathUtils.lerp(carPos.x, desired.x, f), pz = THREE.MathUtils.lerp(carPos.z, desired.z, f);
        const gh = this.world.height(px, pz) + 0.9;
        const py = THREE.MathUtils.lerp(carPos.y + 1, desired.y, f);
        if (gh > py) desired.y += (gh - py) * (1 / f) * 0.6;
      }
      const ground = this.world.height(desired.x, desired.z) + 1.0;
      if (desired.y < ground) desired.y = ground;
      if (!this.initialised) this.pos.copy(desired);
      const kp = 1 - Math.exp(-14 * dt);
      this.pos.lerp(desired, kp);
      // never let the camera fall too far behind at high speed
      const off = this.pos.clone().sub(carPos);
      const maxD = dist * 1.6;
      if (off.length() > maxD) this.pos.copy(carPos).addScaledVector(off.normalize(), maxD);
      const lookTarget = new THREE.Vector3().copy(carPos).addScaledVector(this.dir, lookAhead);
      lookTarget.y += lookUp;
      if (!this.initialised) this.look.copy(lookTarget);
      this.look.lerp(lookTarget, 1 - Math.exp(-18 * dt));
    }
    this.initialised = true;

    this.cam.position.copy(this.pos);
    if (this.shake > 0.001) {
      const s = this.shake * 0.25;
      this.cam.position.x += (Math.random() - 0.5) * s;
      this.cam.position.y += (Math.random() - 0.5) * s;
      this.cam.position.z += (Math.random() - 0.5) * s;
      this.shake *= Math.exp(-7 * dt);
    }
    this.cam.lookAt(this.look);
    // speed-reactive field of view
    this.fovKick *= Math.exp(-2.5 * dt);
    const fov = this.baseFov + Math.min(1, speed / 50) * 10 + (boosting ? 6 : 0) + this.fovKick * 8;
    this.cam.fov += (fov - this.cam.fov) * (1 - Math.exp(-4 * dt));
    this.cam.updateProjectionMatrix();
  }

  /** cinematic orbit for replays / menu backdrop */
  orbit(dt: number, center: THREE.Vector3, t: number, radius = 11, height = 4) {
    const a = t * 0.25;
    const p = new THREE.Vector3(center.x + Math.cos(a) * radius, 0, center.z + Math.sin(a) * radius);
    p.y = Math.max(center.y + height, this.world.height(p.x, p.z) + 1.5);
    if (this.pos.distanceTo(p) > 60) { this.pos.copy(p); this.look.copy(center); } // first look at this map: no fly-in
    this.pos.lerp(p, 1 - Math.exp(-6 * dt));
    this.cam.position.copy(this.pos);
    this.look.lerp(center, 1 - Math.exp(-8 * dt));
    this.cam.lookAt(this.look);
    this.cam.fov += (60 - this.cam.fov) * 0.1;
    this.cam.updateProjectionMatrix();
    this.initialised = false;
  }
}
