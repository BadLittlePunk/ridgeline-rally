// Run recording & playback (ghosts and replays). 30 Hz pose samples.
import * as THREE from 'three';
import { buildCar, CarLook, CarMeshes, disposeCar } from '../vehicle/carModel';
import { nameTagTexture } from '../world/textures';

export interface RunData {
  seed: string;
  time: number;          // ms
  frames: number[];      // flat [t, x, y, z, qx, qy, qz, qw, steer] * n
  splits: number[];
  look: CarLook;
  name: string;
  id?: string;
  date?: string;
}

export const FRAME = 9;
export const REC_HZ = 30;

export class Recorder {
  frames: number[] = [];
  private acc = 0;
  reset() { this.frames = []; this.acc = 0; }
  push(t: number, pos: THREE.Vector3, q: THREE.Quaternion, steer: number, dt: number, force = false) {
    this.acc += dt;
    if (!force && this.acc < 1 / REC_HZ && this.frames.length) return;
    this.acc = 0;
    const r = (v: number, d: number) => Math.round(v * d) / d;
    this.frames.push(r(t, 1000), r(pos.x, 100), r(pos.y, 100), r(pos.z, 100), r(q.x, 10000), r(q.y, 10000), r(q.z, 10000), r(q.w, 10000), r(steer, 100));
  }
}

const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();

export function samplePose(frames: number[], t: number, outPos: THREE.Vector3, outQ: THREE.Quaternion, hint = { i: 0 }): { steer: number; done: boolean } {
  const n = frames.length / FRAME;
  if (n === 0) return { steer: 0, done: true };
  let i = Math.min(hint.i, n - 1);
  if (frames[i * FRAME] > t) i = 0;
  while (i < n - 1 && frames[(i + 1) * FRAME] <= t) i++;
  hint.i = i;
  const a = i * FRAME;
  if (i >= n - 1) {
    outPos.set(frames[a + 1], frames[a + 2], frames[a + 3]);
    outQ.set(frames[a + 4], frames[a + 5], frames[a + 6], frames[a + 7]).normalize();
    return { steer: frames[a + 8], done: true };
  }
  const b = a + FRAME;
  const f = (t - frames[a]) / Math.max(1e-6, frames[b] - frames[a]);
  outPos.set(frames[a + 1] + (frames[b + 1] - frames[a + 1]) * f, frames[a + 2] + (frames[b + 2] - frames[a + 2]) * f, frames[a + 3] + (frames[b + 3] - frames[a + 3]) * f);
  qa.set(frames[a + 4], frames[a + 5], frames[a + 6], frames[a + 7]).normalize();
  qb.set(frames[b + 4], frames[b + 5], frames[b + 6], frames[b + 7]).normalize();
  outQ.slerpQuaternions(qa, qb, f);
  return { steer: frames[a + 8] + (frames[b + 8] - frames[a + 8]) * f, done: false };
}

/** A translucent, non-colliding car that replays a recorded run. */
export class GhostCar {
  meshes: CarMeshes;
  private hint = { i: 0 };
  private tag: THREE.Sprite;
  pos = new THREE.Vector3();
  quat = new THREE.Quaternion();
  done = false;

  constructor(public run: RunData, scene: THREE.Object3D, color: number, label: string, solid = false) {
    this.meshes = buildCar(run.look, solid ? {} : { ghost: true, ghostColor: color });
    scene.add(this.meshes.root);
    const mat = new THREE.SpriteMaterial({ map: nameTagTexture(label), depthTest: false, transparent: true });
    this.tag = new THREE.Sprite(mat);
    this.tag.scale.set(2.6, 0.65, 1);
    this.tag.position.y = 2.2;
    this.tag.renderOrder = 10;
    this.meshes.root.add(this.tag);
    if (solid) this.tag.visible = false;
  }

  update(t: number) {
    const r = samplePose(this.run.frames, t, this.pos, this.quat, this.hint);
    this.done = r.done;
    this.meshes.root.position.copy(this.pos);
    this.meshes.root.quaternion.copy(this.quat);
    this.meshes.wheels[0].rotation.y = this.meshes.wheels[1].rotation.y = r.steer;
    for (const s of this.meshes.spinners) s.rotation.x += 0.3;
    this.meshes.anim(t);
  }

  setVisible(v: boolean) { this.meshes.root.visible = v; }

  /** fade out when close to the camera so the ghost never blocks the view */
  fadeFor(camPos: THREE.Vector3) {
    const d = camPos.distanceTo(this.pos);
    const f = THREE.MathUtils.clamp((d - 4) / 10, 0, 1);
    for (const m of this.meshes.allMats) (m as THREE.MeshLambertMaterial).opacity = 0.38 * f;
    this.tag.visible = d > 9;
    this.tag.material.opacity = THREE.MathUtils.clamp((d - 9) / 8, 0, 1);
  }

  dispose(scene: THREE.Object3D) {
    scene.remove(this.meshes.root);
    disposeCar(this.meshes);
    (this.tag.material as THREE.SpriteMaterial).map?.dispose();
    this.tag.material.dispose();
  }
}

/** Time at which the recorded run passed the point closest to (x,z) — used for live ghost deltas. */
export function ghostTimeAtProgress(splits: number[], cpIndex: number): number | null {
  return cpIndex < splits.length ? splits[cpIndex] : null;
}
