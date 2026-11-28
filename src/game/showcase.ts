// Record replay (for TikTok and the like): the top 100 runs of a track all racing at once, seen from above
// while the camera follows the track record. The top cars are full models with name tags, the rest are
// light-weight markers, so even 100 cars stay smooth. Optional 9:16 framing for phone videos.
import * as THREE from 'three';
import type { World } from '../world/gen';
import type { TopRun } from './net';
import { buildCar, CarMeshes, disposeCar } from '../vehicle/carModel';
import { samplePose } from './ghost';
import { nameTagTexture } from '../world/textures';

const FULL_MODELS = 10;

interface Racer {
  run: TopRun;
  hint: { i: number };
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  roadIdx: number;
  progress: number;
  done: boolean;
  meshes?: CarMeshes;
  tag?: THREE.Sprite;
}

const fmt = (ms: number) => { const s = Math.max(0, ms) / 1000; return `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`; };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export interface ShowcaseOptions { title: string; vertical: boolean; speed: number; /** camera distance multiplier (1 = default) */ zoom?: number }

export class Showcase {
  t = 0;
  racers: Racer[] = [];
  private tokens: THREE.InstancedMesh | null = null;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camDir = new THREE.Vector3(0, 0, 1);
  private camInit = false;
  private ui: HTMLElement;
  private boardAt = 0;
  private ended = false;
  private endT = 0;
  /** what the world should stream in around (the camera target) */
  focus = new THREE.Vector3();
  private m4 = new THREE.Matrix4();
  private one = new THREE.Vector3(1, 1, 1);

  constructor(private world: World, private scene: THREE.Object3D, private cam: THREE.PerspectiveCamera, runs: TopRun[], private opts: ShowcaseOptions, onExit: () => void) {
    const S = world.roads[0].samples;
    runs.forEach((run, i) => {
      const r: Racer = { run, hint: { i: 0 }, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), roadIdx: 6, progress: 0, done: false };
      if (i < FULL_MODELS) {
        r.meshes = buildCar(run.look);
        scene.add(r.meshes.root);
        if (i < 3) {
          const label = i === 0 ? `👑 ${run.name}` : `${i + 1}. ${run.name}`;
          r.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTagTexture(label, i === 0 ? '#ffc42e' : '#ffffff'), depthTest: false, transparent: true }));
          r.tag.scale.set(9, 2.25, 1);
          r.tag.position.y = 4.2;
          r.tag.renderOrder = 10;
          r.meshes.root.add(r.tag);
        }
      }
      this.racers.push(r);
    });
    // everyone below the top 10: one instanced marker shape, coloured from orange (fast) to blue
    const rest = runs.length - FULL_MODELS;
    if (rest > 0) {
      const body = new THREE.BoxGeometry(1.75, 0.6, 3.9).translate(0, 0.0, 0);
      const cabin = new THREE.BoxGeometry(1.4, 0.45, 1.8).translate(0, 0.5, -0.35);
      const geo = mergeBoxes([body, cabin]);
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      this.tokens = new THREE.InstancedMesh(geo, mat, rest);
      this.tokens.castShadow = true;
      this.tokens.frustumCulled = false; // the cars spread far from the mesh's origin; never cull the whole crowd
      const c = new THREE.Color();
      for (let i = 0; i < rest; i++) { c.setHSL(0.08 + 0.5 * (i / Math.max(1, rest - 1)), 0.75, 0.55); this.tokens.setColorAt(i, c); }
      scene.add(this.tokens);
    }
    void S;
    // overlay
    this.ui = document.createElement('div');
    this.ui.id = 'showcase';
    this.ui.className = 'showcase' + (opts.vertical ? ' vertical' : '');
    const lead = runs[0];
    this.ui.innerHTML = `
      <div class="sc-head"><div class="sc-title">${esc(opts.title)}</div><div class="sc-sub">Top ${runs.length} attempt${runs.length === 1 ? '' : 's'}</div></div>
      <div class="sc-timer" id="scTimer">0:00.000</div>
      <div class="sc-rec"><span>Track record</span><b>${fmt(lead.time)}</b><em>${esc(lead.name)}</em></div>
      <div class="sc-board" id="scBoard"></div>
      <div class="sc-brand">Ridgeline Rally</div>
      <div class="sc-end" id="scEnd"></div>
      <button class="btn small sc-exit" id="scExit">Exit</button>`;
    document.body.appendChild(this.ui);
    (this.ui.querySelector('#scExit') as HTMLElement).onclick = onExit;
  }

  /** framing box for 9:16 videos (the canvas is resized to match) */
  get aspect() { return this.opts.vertical ? 9 / 16 : null; }

  update(dt: number) {
    const S = this.world.roads[0].samples;
    this.t += dt * this.opts.speed;
    const tms = this.t * 1000;
    let k = 0;
    for (const r of this.racers) {
      const res = samplePose(r.run.frames, this.t, r.pos, r.quat, r.hint);
      r.done = res.done || tms >= r.run.time;
      // progress along the road for the live order
      let best = Infinity, bi = r.roadIdx;
      for (let j = Math.max(0, r.roadIdx - 4); j < Math.min(S.length, r.roadIdx + 30); j++) { const d = (S[j].x - r.pos.x) ** 2 + (S[j].z - r.pos.z) ** 2; if (d < best) { best = d; bi = j; } }
      r.roadIdx = bi; r.progress = r.done ? 1e9 - r.run.time : bi;
      if (r.meshes) {
        r.meshes.root.position.copy(r.pos);
        r.meshes.root.quaternion.copy(r.quat);
        r.meshes.wheels[0].rotation.y = r.meshes.wheels[1].rotation.y = res.steer;
        for (const s of r.meshes.spinners) s.rotation.x += 0.4;
        r.meshes.anim(this.t);
      } else if (this.tokens) {
        this.m4.compose(r.pos, r.quat, this.one);
        this.tokens.setMatrixAt(k++, this.m4);
      }
    }
    if (this.tokens) this.tokens.instanceMatrix.needsUpdate = true;

    // camera: high above the record run, looking down the road ahead of it
    const lead = this.racers[0];
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(lead.quat).setY(0);
    if (fwd.lengthSq() > 0.01) { fwd.normalize(); if (!this.camInit) this.camDir.copy(fwd); this.camDir.lerp(fwd, 1 - Math.exp(-1.6 * dt)).normalize(); }
    const finished = lead.done;
    const z = this.opts.zoom ?? 1;
    const h = (this.opts.vertical ? 44 : 34) * z + (finished ? Math.min(30, (this.t - lead.run.time / 1000) * 6) : 0);
    const back = (this.opts.vertical ? 20 : 26) * z;
    const want = lead.pos.clone().addScaledVector(this.camDir, -back); want.y = lead.pos.y + h;
    const look = lead.pos.clone().addScaledVector(this.camDir, this.opts.vertical ? 3 : 18);
    if (!this.camInit) { this.camPos.copy(want); this.camLook.copy(look); this.camInit = true; }
    this.camPos.lerp(want, 1 - Math.exp(-3 * dt));
    this.camLook.lerp(look, 1 - Math.exp(-4 * dt));
    this.cam.position.copy(this.camPos);
    this.cam.lookAt(this.camLook);
    this.cam.fov = this.opts.vertical ? 58 : 46;
    this.cam.updateProjectionMatrix();
    this.focus.copy(lead.pos);
    for (const r of this.racers) if (r.tag) { const d = this.cam.position.distanceTo(r.pos); r.tag.scale.set(d * 0.2, d * 0.05, 1); r.tag.position.y = 1.6 + d * 0.05; }

    // overlay
    (this.ui.querySelector('#scTimer') as HTMLElement).textContent = fmt(Math.min(tms, this.racers[this.racers.length - 1].run.time));
    if (performance.now() - this.boardAt > 200) {
      this.boardAt = performance.now();
      const order = [...this.racers].sort((a, b) => b.progress - a.progress).slice(0, 5);
      (this.ui.querySelector('#scBoard') as HTMLElement).innerHTML = order.map((r, i) => `<div class="${r === lead ? 'lead' : ''}"><i>${i + 1}</i><span>${esc(r.run.name)}</span>${r.done ? `<b>${fmt(r.run.time)}</b>` : ''}</div>`).join('');
    }
    if (finished && !this.ended) {
      this.ended = true; this.endT = this.t;
      const end = this.ui.querySelector('#scEnd') as HTMLElement;
      end.innerHTML = `<small>New track record</small><b>${fmt(lead.run.time)}</b><span>${esc(lead.run.name)}</span><em>Can you beat it?</em>`;
      end.classList.add('show');
    }
  }

  /** seconds since the record run crossed the line (null while still racing) */
  get sinceFinish() { return this.ended ? this.t - this.endT : null; }

  dispose() {
    for (const r of this.racers) {
      if (r.meshes) { this.scene.remove(r.meshes.root); disposeCar(r.meshes); }
      if (r.tag) { r.tag.material.map?.dispose(); r.tag.material.dispose(); }
    }
    if (this.tokens) { this.scene.remove(this.tokens); this.tokens.geometry.dispose(); (this.tokens.material as THREE.Material).dispose(); this.tokens.dispose(); }
    this.ui.remove();
    this.racers = [];
  }
}

function mergeBoxes(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  let base = 0;
  for (const g of list) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), ix = g.getIndex()!;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); }
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + base);
    base += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}
