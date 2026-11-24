// Track Builder: place road control points on the terrain, add ramps and boost pads,
// preview the real road, test drive, save and share.
import * as THREE from 'three';
import { World, TrackDef, TRACK_BOUNDS, TRACK_MIN_LENGTH, PropType, Weather } from '../world/gen';
import { hub } from '../game/net';
import { BIOMES, BIOME_ORDER, BiomeId, Surface } from '../world/biomes';
import type { Game } from '../game/game';
import { blankTrack, normalise, savedTracks, shareLink, trackSeed } from './tracks';

type Tool = 'add' | 'delete' | 'ramp' | 'pad' | 'prop' | 'branch';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export class TrackEditor {
  active = false;
  def: TrackDef = blankTrack();
  savedId: string | null = null;
  private tool: Tool = 'add';
  private overlay = new THREE.Group();
  private history: string[] = [];
  private target = new THREE.Vector3();
  private dist = 900;
  private yaw = 0.7;
  private pitch = 1.0;
  private keys = new Set<string>();
  private drag: { kind: 'point' | 'pan' | 'pending'; index: number; sx: number; sy: number; moved: boolean; button: number } | null = null;
  private hoverPoint = -1;
  private roadBuiltFor = '';     // JSON of the def the 3D road was last built from
  private pathLen = 0;
  private problems: string[] = [];
  private toast: (t: string, s?: string) => void = () => {};
  private sphereGeo = new THREE.SphereGeometry(1, 14, 10);
  private matStart = new THREE.MeshBasicMaterial({ color: 0x3fae5a, depthTest: false });
  private matEnd = new THREE.MeshBasicMaterial({ color: 0x2f2f38, depthTest: false });
  private matMid = new THREE.MeshBasicMaterial({ color: 0xef6a4c, depthTest: false });
  private matHover = new THREE.MeshBasicMaterial({ color: 0xffd36b, depthTest: false });
  private matRamp = new THREE.MeshBasicMaterial({ color: 0xf2a63a, depthTest: false });
  private matPad = new THREE.MeshBasicMaterial({ color: 0x3fd6ff, depthTest: false });
  private matProp = new THREE.MeshBasicMaterial({ color: 0x9b6bd6, depthTest: false });
  private matBranch = new THREE.MeshBasicMaterial({ color: 0xffb84a, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide });
  private branchDraft: number[] = []; // x,z pairs clicked so far for a split route
  private ribbonMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide });

  constructor(private game: Game) {
    this.overlay.renderOrder = 20;
    game.scene.add(this.overlay);
    const canvas = game.renderer.domElement;
    canvas.addEventListener('pointerdown', e => this.onDown(e));
    window.addEventListener('pointermove', e => this.onMove(e));
    window.addEventListener('pointerup', e => this.onUp(e));
    canvas.addEventListener('wheel', e => { if (!this.active) return; e.preventDefault(); this.dist = THREE.MathUtils.clamp(this.dist * Math.exp(e.deltaY * 0.0012), 60, 2200); }, { passive: false });
    canvas.addEventListener('contextmenu', e => { if (this.active) e.preventDefault(); });
    window.addEventListener('keydown', e => this.onKey(e));
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    this.bindPanel();
  }

  setToast(f: (t: string, s?: string) => void) { this.toast = f; }

  // ------------------------------------------------------------------ open / close
  async open(def?: TrackDef, savedId: string | null = null) {
    this.def = normalise(def ?? blankTrack());
    this.savedId = savedId;
    this.history = [];
    if (this.def.points.length) {
      let cx = 0, cz = 0;
      for (const [x, z] of this.def.points) { cx += x; cz += z; }
      this.target.set(cx / this.def.points.length, 0, cz / this.def.points.length);
    } else this.target.set(0, 0, 0);
    this.dist = 1000;
    await this.rebuildWorld(this.def.points.length >= 2);
    this.active = true;
    this.syncPanel();
  }

  close() {
    this.active = false;
    this.overlay.clear();
    $('editor').classList.add('hidden');
  }

  /** Rebuild the 3D world (terrain, and the real road when withRoad). */
  private async rebuildWorld(withRoad: boolean) {
    const def = withRoad ? this.def : { ...this.def, points: [], ramps: [], pads: [] };
    await this.game.loadEditorWorld(def);
    this.roadBuiltFor = withRoad ? JSON.stringify(this.def) : '';
    this.refresh();
  }

  // ------------------------------------------------------------------ per-frame camera
  update(dt: number) {
    const w = this.game.world;
    if (!w) return;
    // keyboard pan / rotate
    const sp = this.dist * 0.9 * dt;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = -fz, rz = fx;
    let mx = 0, mz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) { mx += fx; mz += fz; }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) { mx -= fx; mz -= fz; }
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) { mx += rx; mz += rz; }
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) { mx -= rx; mz -= rz; }
    this.target.x = THREE.MathUtils.clamp(this.target.x + mx * sp, -TRACK_BOUNDS * 1.3, TRACK_BOUNDS * 1.3);
    this.target.z = THREE.MathUtils.clamp(this.target.z + mz * sp, -TRACK_BOUNDS * 1.3, TRACK_BOUNDS * 1.3);
    if (this.keys.has('KeyQ')) this.yaw -= dt * 1.2;
    if (this.keys.has('KeyE')) this.yaw += dt * 1.2;
    const ty = Math.max(w.height(this.target.x, this.target.z), w.biome.waterLevel);
    this.target.y += (ty - this.target.y) * Math.min(1, dt * 6);
    const cam = this.game.camera;
    cam.position.set(
      this.target.x + Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist,
    );
    cam.lookAt(this.target);
    cam.fov = 55; cam.updateProjectionMatrix();
    // keep markers a readable size on screen
    const s = THREE.MathUtils.clamp(this.dist * 0.009, 1.5, 18);
    for (const c of this.overlay.children) if (c.userData.marker && !c.userData.fixed) c.scale.setScalar(s * (c.userData.big ?? 1));
  }
  focus() { return this.target; }

  // ------------------------------------------------------------------ picking
  private ndc(e: PointerEvent | MouseEvent) {
    const r = this.game.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }
  /** Ray-march the height field under the cursor. */
  private pickGround(e: PointerEvent | MouseEvent): THREE.Vector3 | null {
    const w = this.game.world; if (!w) return null;
    this.game.camera.updateMatrixWorld();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(this.ndc(e), this.game.camera);
    const o = rc.ray.origin, d = rc.ray.direction;
    const hAt = (t: number) => { const x = o.x + d.x * t, z = o.z + d.z * t; return o.y + d.y * t - Math.max(w.height(x, z), w.biome.waterLevel); };
    let prev = 0, t = 1;
    if (hAt(0) < 0) return null;
    while (t < 9000) {
      if (hAt(t) < 0) {
        let a = prev, b = t;
        for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (hAt(m) < 0) b = m; else a = m; }
        const p = new THREE.Vector3(o.x + d.x * b, 0, o.z + d.z * b);
        p.y = Math.max(w.height(p.x, p.z), w.biome.waterLevel);
        return p;
      }
      prev = t;
      t += Math.max(2, t * 0.015);
    }
    return null;
  }
  private screenOf(x: number, z: number): THREE.Vector2 {
    const w = this.game.world!;
    this.game.camera.updateMatrixWorld();
    const v = new THREE.Vector3(x, Math.max(w.height(x, z), w.biome.waterLevel) + 2, z).project(this.game.camera);
    const r = this.game.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2((v.x + 1) / 2 * r.width + r.left, (1 - v.y) / 2 * r.height + r.top);
  }
  private pointUnder(e: PointerEvent | MouseEvent, list: number[][], px = 16): number {
    let best = -1, bd = px;
    list.forEach((p, i) => { const s = this.screenOf(p[0], p[1]); const d = Math.hypot(s.x - e.clientX, s.y - e.clientY); if (d < bd) { bd = d; best = i; } });
    return best;
  }

  // ------------------------------------------------------------------ input
  private onDown(e: PointerEvent) {
    if (!this.active) return;
    const pi = this.pointUnder(e, this.def.points);
    if (e.button === 0 && pi >= 0 && this.tool === 'add') {
      this.pushHistory();
      this.drag = { kind: 'point', index: pi, sx: e.clientX, sy: e.clientY, moved: false, button: 0 };
    } else {
      this.drag = { kind: e.button === 0 ? 'pending' : 'pan', index: pi, sx: e.clientX, sy: e.clientY, moved: false, button: e.button };
    }
  }

  private onMove(e: PointerEvent) {
    if (!this.active) return;
    if (!this.drag) {
      const h = this.pointUnder(e, this.def.points);
      if (h !== this.hoverPoint) { this.hoverPoint = h; this.refreshMarkers(); }
      this.game.renderer.domElement.style.cursor = h >= 0 ? (this.tool === 'delete' ? 'not-allowed' : 'grab') : 'crosshair';
      return;
    }
    const dx = e.clientX - this.drag.sx, dy = e.clientY - this.drag.sy;
    if (Math.hypot(dx, dy) > 5) this.drag.moved = true;
    if (this.drag.kind === 'point' && this.drag.moved) {
      const g = this.pickGround(e);
      if (g) {
        this.def.points[this.drag.index] = [THREE.MathUtils.clamp(g.x, -TRACK_BOUNDS, TRACK_BOUNDS), THREE.MathUtils.clamp(g.z, -TRACK_BOUNDS, TRACK_BOUNDS)];
        this.refresh();
      }
    } else if ((this.drag.kind === 'pan' || this.drag.kind === 'pending') && this.drag.moved) {
      this.drag.kind = 'pan';
      const k = this.dist * 0.0016;
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), rx = -fz, rz = fx;
      if (this.drag.button === 2 && e.shiftKey) { this.yaw -= dx * 0.005; }
      else { this.target.x -= (rx * dx - fx * dy) * k; this.target.z -= (rz * dx - fz * dy) * k; }
      this.drag.sx = e.clientX; this.drag.sy = e.clientY;
    }
  }

  private onUp(e: PointerEvent) {
    if (!this.active || !this.drag) return;
    const d = this.drag;
    this.drag = null;
    if (d.kind === 'point') { if (!d.moved) this.history.pop(); this.syncPanel(); return; }
    if (d.kind !== 'pending' || d.moved || d.button !== 0) return;
    // a plain click
    const g = this.pickGround(e);
    switch (this.tool) {
      case 'add': if (g) this.addPoint(g.x, g.z); break;
      case 'delete': {
        const pi = this.pointUnder(e, this.def.points);
        const ri = this.pointUnder(e, this.def.ramps);
        const bi = this.pointUnder(e, this.def.pads);
        const si = this.pointUnder(e, (this.def.props ?? []).map(p => [p[1], p[2]]));
        const vi = this.pointUnder(e, (this.def.branches ?? []).map(b => [b[4], b[5]]));
        this.pushHistory();
        if (pi >= 0) this.def.points.splice(pi, 1);
        else if (ri >= 0) this.def.ramps.splice(ri, 1);
        else if (bi >= 0) this.def.pads.splice(bi, 1);
        else if (si >= 0) this.def.props!.splice(si, 1);
        else if (vi >= 0) this.def.branches!.splice(vi, 1);
        else this.history.pop();
        this.refresh(); break;
      }
      case 'prop': {
        if (!g) break;
        const type = $<HTMLSelectElement>('edProp').value as PropType;
        let rot = 0;
        const sn = this.snapToPath(g.x, g.z, 30);
        if (sn) rot = Math.atan2(-sn.tz, sn.tx); // walls line up with the road
        if (type === 'boulder' && !sn) { this.toast('Place boulders on the road', 'They roll back and forth across it'); break; }
        this.pushHistory();
        (this.def.props ??= []).push([type, g.x, g.z, rot]);
        this.refresh(); break;
      }
      case 'branch': {
        if (!g) break;
        const needRoad = this.branchDraft.length === 0 || this.branchDraft.length === 4;
        const sn = needRoad ? this.snapToPath(g.x, g.z) : null;
        if (needRoad && !sn) { this.toast('Click on the road', this.branchDraft.length ? 'Finish the split route back on the road' : 'Start the split route on the road'); break; }
        this.branchDraft.push(sn ? sn.x : g.x, sn ? sn.z : g.z);
        if (this.branchDraft.length === 6) {
          const [ax, az, mx, mz, bx, bz] = this.branchDraft;
          this.pushHistory();
          (this.def.branches ??= []).push([ax, az, bx, bz, mx, mz]);
          this.branchDraft = [];
          this.toast('Split route added', 'Players can take either way');
        }
        this.setTool('branch');
        this.refresh(); break;
      }
      case 'ramp': case 'pad': {
        if (!g) break;
        const snap = this.snapToPath(g.x, g.z);
        if (!snap) { this.toast('Place it on the road', 'Click on the white road line'); break; }
        this.pushHistory();
        if (this.tool === 'ramp') this.def.ramps.push([snap.x, snap.z, e.shiftKey ? 1 : 0]);
        else this.def.pads.push([snap.x, snap.z]);
        this.refresh(); break;
      }
    }
  }

  private onKey(e: KeyboardEvent) {
    if (!this.active) return;
    if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
    this.keys.add(e.code);
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); this.undo(); return; }
    const tools: Record<string, Tool> = { Digit1: 'add', Digit2: 'delete', Digit3: 'ramp', Digit4: 'pad' };
    if (tools[e.code]) this.setTool(tools[e.code]);
    if ((e.code === 'Delete' || e.code === 'Backspace') && this.hoverPoint >= 0) { this.pushHistory(); this.def.points.splice(this.hoverPoint, 1); this.hoverPoint = -1; this.refresh(); }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  }

  // ------------------------------------------------------------------ editing
  private addPoint(x: number, z: number) {
    x = THREE.MathUtils.clamp(x, -TRACK_BOUNDS, TRACK_BOUNDS); z = THREE.MathUtils.clamp(z, -TRACK_BOUNDS, TRACK_BOUNDS);
    const pts = this.def.points;
    this.pushHistory();
    // clicking near the middle of an existing segment inserts a point there
    let bestSeg = -1, bestD = Math.max(14, this.dist * 0.02);
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      const t = ((x - ax) * dx + (z - az) * dz) / L2;
      if (t <= 0.05 || t >= 0.95) continue;
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (d < bestD) { bestD = d; bestSeg = i; }
    }
    if (bestSeg >= 0) pts.splice(bestSeg + 1, 0, [x, z]);
    else pts.push([x, z]);
    this.refresh();
  }

  private snapToPath(x: number, z: number, maxD = Math.max(12, this.dist * 0.02)) {
    const path = World.trackPath(this.def.points);
    if (!path) return null;
    let bi = -1, bd = maxD;
    path.forEach((p, i) => { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; bi = i; } });
    if (bi < 0) return null;
    const a = path[Math.max(0, bi - 1)], c = path[Math.min(path.length - 1, bi + 1)];
    const l = Math.hypot(c.x - a.x, c.z - a.z) || 1;
    return { x: path[bi].x, z: path[bi].z, tx: (c.x - a.x) / l, tz: (c.z - a.z) / l };
  }

  private pushHistory() { this.history.push(JSON.stringify(this.def)); if (this.history.length > 80) this.history.shift(); }
  undo() { const h = this.history.pop(); if (h) { this.def = JSON.parse(h); this.refresh(); this.syncPanel(); } }

  private setTool(t: Tool) {
    if (t !== this.tool) this.branchDraft = [];
    this.tool = t;
    $('edPropRow').classList.toggle('hidden', t !== 'prop');
    document.querySelectorAll<HTMLElement>('[data-etool]').forEach(b => b.classList.toggle('on', b.dataset.etool === t));
    const hints: Record<Tool, string> = {
      add: 'Click to add road points (click on the line to insert one). Drag points to move them.',
      delete: 'Click a point, ramp or boost pad to remove it.',
      ramp: 'Click on the road to place a jump ramp. Shift+click for a big ramp.',
      pad: 'Click on the road to place a boost pad.',
      prop: 'Pick a scenery type, then click to place it. Walls line up with the road; boulders roll across it.',
      branch: ['Split route: click the road where it should branch off.', 'Now click where the split route should go through.', 'Click the road where it rejoins.'][Math.min(2, this.branchDraft.length / 2)],
    };
    $('edHint').textContent = hints[t];
  }

  // ------------------------------------------------------------------ overlay
  refresh() {
    const w = this.game.world; if (!w) return;
    // remove old ribbon
    for (const c of [...this.overlay.children]) if (c.userData.ribbon) { (c as THREE.Mesh).geometry.dispose(); this.overlay.remove(c); }
    const path = World.trackPath(this.def.points);
    this.problems = [];
    this.pathLen = path ? (path.length - 1) * 4 : 0;
    if (path && path.length > 1) {
      // self-crossing check (same rule as the generator)
      let parallel = false;
      outer: for (let i = 0; i < path.length; i += 2) for (let k = i + 30; k < path.length; k += 2) {
        if (Math.hypot(path[i].x - path[k].x, path[i].z - path[k].z) >= 15.2) continue;
        const ta = path[Math.min(path.length - 1, i + 1)], tb = path[Math.max(0, i - 1)], ka = path[Math.min(path.length - 1, k + 1)], kb = path[Math.max(0, k - 1)];
        const ax = ta.x - tb.x, az = ta.z - tb.z, bx = ka.x - kb.x, bz = ka.z - kb.z;
        const cos = Math.abs(ax * bx + az * bz) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
        if (cos > 0.82) { parallel = true; break outer; } // crossing at an angle becomes an overpass
      }
      if (parallel) this.problems.push('Parts of the road run alongside each other — spread them apart or cross at an angle');
      if (this.pathLen < TRACK_MIN_LENGTH) this.problems.push(`Too short: ${Math.round(this.pathLen)} m of ${TRACK_MIN_LENGTH} m minimum`);
      const pos: number[] = [], idx: number[] = [];
      const half = Math.max(3, this.dist * 0.004);
      for (let i = 0; i < path.length; i++) {
        const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
        let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
        const p = path[i];
        const y = Math.max(w.height(p.x, p.z), w.biome.waterLevel) + 1.5;
        pos.push(p.x - tz * half, y, p.z + tx * half, p.x + tz * half, y, p.z - tx * half);
        if (i < path.length - 1) { const v = i * 2; idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      this.ribbonMat.color.setHex(this.problems.length ? 0xff7a6a : 0xffffff);
      const m = new THREE.Mesh(g, this.ribbonMat);
      m.userData.ribbon = true; m.renderOrder = 19; m.frustumCulled = false;
      this.overlay.add(m);
    } else if (this.def.points.length < 2) this.problems.push('Place at least 2 points');
    this.refreshMarkers();
    this.syncStats();
  }

  private refreshMarkers() {
    const w = this.game.world; if (!w) return;
    for (const c of [...this.overlay.children]) if (c.userData.marker) this.overlay.remove(c);
    const yAt = (x: number, z: number) => Math.max(w.height(x, z), w.biome.waterLevel) + 2.5;
    const n = this.def.points.length;
    this.def.points.forEach(([x, z], i) => {
      const mat = i === this.hoverPoint ? this.matHover : i === 0 ? this.matStart : i === n - 1 && n > 1 ? this.matEnd : this.matMid;
      const m = new THREE.Mesh(this.sphereGeo, mat);
      m.position.set(x, yAt(x, z), z);
      m.userData.marker = true; m.userData.big = i === 0 || i === n - 1 ? 1.4 : 1;
      m.renderOrder = 21;
      this.overlay.add(m);
    });
    for (const [x, z, big] of this.def.ramps) {
      const m = new THREE.Mesh(this.sphereGeo, this.matRamp); m.position.set(x, yAt(x, z), z); m.userData.marker = true; m.userData.big = big ? 1.3 : 0.9; m.renderOrder = 21; this.overlay.add(m);
    }
    for (const [, x, z] of this.def.props ?? []) {
      const m = new THREE.Mesh(this.sphereGeo, this.matProp); m.position.set(x, yAt(x, z), z); m.userData.marker = true; m.userData.big = 0.8; m.renderOrder = 21; this.overlay.add(m);
    }
    for (let i = 0; i < this.branchDraft.length; i += 2) {
      const [x, z] = [this.branchDraft[i], this.branchDraft[i + 1]];
      const m = new THREE.Mesh(this.sphereGeo, this.matHover); m.position.set(x, yAt(x, z), z); m.userData.marker = true; m.userData.big = 1; m.renderOrder = 21; this.overlay.add(m);
    }
    for (const [ax, az, bx, bz, mx, mz] of this.def.branches ?? []) {
      const m = new THREE.Mesh(this.sphereGeo, this.matRamp); m.position.set(mx, yAt(mx, mz), mz); m.userData.marker = true; m.userData.big = 1.1; m.renderOrder = 21; this.overlay.add(m);
      const path = World.trackPath([[ax, az], [mx, mz], [bx, bz]]);
      if (path) {
        const pos: number[] = [], idx: number[] = [];
        path.forEach((p, i) => {
          const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
          let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
          const y = Math.max(w.height(p.x, p.z), w.biome.waterLevel) + 1.4, hw = Math.max(2, this.dist * 0.003);
          pos.push(p.x - tz * hw, y, p.z + tx * hw, p.x + tz * hw, y, p.z - tx * hw);
          if (i < path.length - 1) { const v = i * 2; idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
        });
        const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gg.setIndex(idx);
        const rib = new THREE.Mesh(gg, this.matBranch); rib.userData.marker = true; rib.userData.fixed = true; rib.renderOrder = 19; rib.frustumCulled = false;
        this.overlay.add(rib);
      }
    }
    for (const [x, z] of this.def.pads) {
      const m = new THREE.Mesh(this.sphereGeo, this.matPad); m.position.set(x, yAt(x, z), z); m.userData.marker = true; m.userData.big = 0.9; m.renderOrder = 21; this.overlay.add(m);
    }
    this.update(0);
  }

  // ------------------------------------------------------------------ panel
  private bindPanel() {
    document.querySelectorAll<HTMLElement>('[data-etool]').forEach(b => b.addEventListener('click', () => this.setTool(b.dataset.etool as Tool)));
    const sel = $<HTMLSelectElement>('edBiome');
    sel.innerHTML = BIOME_ORDER.map(id => `<option value="${id}">${BIOMES[id].name}</option>`).join('');
    sel.addEventListener('change', async () => { this.pushHistory(); this.def.biome = sel.value as BiomeId; await this.rebuildWorld(false); });
    $<HTMLSelectElement>('edSurface').addEventListener('change', e => {
      this.pushHistory();
      const v = (e.target as HTMLSelectElement).value;
      if (v) this.def.surface = v as Surface; else delete this.def.surface;
      this.syncStats();
    });
    $<HTMLInputElement>('edName').addEventListener('input', e => { this.def.name = (e.target as HTMLInputElement).value.slice(0, 40); });
    $('edDice').addEventListener('click', async () => { this.pushHistory(); this.def.terrain = Math.random().toString(36).slice(2, 8); $<HTMLInputElement>('edTerrain').value = this.def.terrain; await this.rebuildWorld(false); });
    $<HTMLInputElement>('edTerrain').addEventListener('change', async e => { this.pushHistory(); this.def.terrain = (e.target as HTMLInputElement).value.trim().slice(0, 24) || 'x'; await this.rebuildWorld(false); });
    $<HTMLSelectElement>('edWeather').addEventListener('change', e => { this.pushHistory(); this.def.weather = (e.target as HTMLSelectElement).value as Weather; this.syncStats(); });
    $<HTMLInputElement>('edBank').addEventListener('change', e => { this.pushHistory(); this.def.banking = (e.target as HTMLInputElement).checked; this.syncStats(); });
    $('edPublish').addEventListener('click', async () => {
      if (!this.drivable()) return;
      try { const id = await hub.publish(normalise(this.def)); this.toast('🌍 Published!', `"${this.def.name}" is now in Community tracks (id ${id})`); }
      catch (err) { this.toast('Could not publish', 'The community hub needs the online server'); }
    });
    $('edUndo').addEventListener('click', () => this.undo());
    $('edClear').addEventListener('click', () => { if (!this.def.points.length) return; this.pushHistory(); this.def.points = []; this.def.ramps = []; this.def.pads = []; this.refresh(); this.toast('Track cleared', 'Ctrl+Z to undo'); });
    $('edPreview').addEventListener('click', async () => { if (this.def.points.length < 2) { this.toast('Add at least 2 points first'); return; } await this.rebuildWorld(true); this.toast('Road built', 'Bridges, tunnels and terrain cuts are now shown'); });
    $('edDrive').addEventListener('click', () => this.testDrive());
    $('edSave').addEventListener('click', () => { this.savedId = savedTracks.save(this.savedId, this.def); this.toast('Track saved', this.def.name); });
    $('edShare').addEventListener('click', async () => {
      if (!this.drivable()) return;
      const link = shareLink(this.def);
      try { await navigator.clipboard.writeText(link); this.toast('Share link copied', 'Anyone with the link can race it — same leaderboard for everyone'); }
      catch { prompt('Copy this link:', link); }
    });
  }

  private syncPanel() {
    $<HTMLInputElement>('edName').value = this.def.name;
    $<HTMLSelectElement>('edBiome').value = this.def.biome;
    $<HTMLInputElement>('edTerrain').value = this.def.terrain;
    $<HTMLSelectElement>('edSurface').value = this.def.surface ?? '';
    $<HTMLSelectElement>('edWeather').value = this.def.weather ?? 'clear';
    $<HTMLInputElement>('edBank').checked = !!this.def.banking;
    this.setTool(this.tool);
    this.syncStats();
  }

  private syncStats() {
    const stale = this.roadBuiltFor && this.roadBuiltFor !== JSON.stringify(this.def);
    $('edStats').innerHTML = `<b>${(this.pathLen / 1000).toFixed(2)} km</b> · ${this.def.points.length} points · ${this.def.ramps.length} ramps · ${this.def.pads.length} boost · ${(this.def.props ?? []).length} scenery · ${(this.def.branches ?? []).length} splits`;
    $<HTMLButtonElement>('edPublish').disabled = this.problems.length > 0;
    $('edProblems').innerHTML = this.problems.map(p => `<div class="err">⚠ ${esc(p)}</div>`).join('') + (stale ? '<div class="note" style="text-align:left">Road preview is out of date — press Preview road to rebuild it.</div>' : '');
    $<HTMLButtonElement>('edDrive').disabled = this.problems.length > 0;
    $<HTMLButtonElement>('edShare').disabled = this.problems.length > 0;
  }

  private drivable(): boolean {
    if (this.problems.length) { this.toast('Track not ready', this.problems[0]); return false; }
    return true;
  }

  async testDrive() {
    if (!this.drivable()) return;
    const def = normalise(this.def);
    this.active = false;
    this.overlay.clear();
    $('editor').classList.add('hidden');
    await this.game.load(trackSeed(def), 'track', def.name, 'ready', def);
    const errs = this.game.world?.trackErrors ?? [];
    if (errs.length) { this.toast('Track not ready', errs[0]); await this.open(def, this.savedId); }
  }
}
