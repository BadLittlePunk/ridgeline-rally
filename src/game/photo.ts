// Photo mode: freeze the race, orbit a free camera around the car, apply a filter, save a PNG.
import * as THREE from 'three';
import type { Game } from './game';

const FILTERS: [string, string][] = [
  ['Natural', 'none'], ['Warm', 'sepia(0.25) saturate(1.3) brightness(1.05)'], ['Vivid', 'saturate(1.6) contrast(1.1)'],
  ['Black & white', 'grayscale(1) contrast(1.15)'], ['Vintage', 'sepia(0.6) contrast(0.9) brightness(1.08)'], ['Cool', 'hue-rotate(-15deg) saturate(1.1) brightness(1.04)'],
];

export class PhotoMode {
  active = false;
  private yaw = 0;
  private pitch = 0.25;
  private dist = 9;
  private target = new THREE.Vector3();
  private filter = 0;
  private dragging: { x: number; y: number } | null = null;
  private keys = new Set<string>();

  constructor(private game: Game, private onExit: () => void) {
    const cv = game.renderer.domElement;
    cv.addEventListener('pointerdown', e => { if (this.active) this.dragging = { x: e.clientX, y: e.clientY }; });
    window.addEventListener('pointerup', () => { this.dragging = null; });
    window.addEventListener('pointermove', e => {
      if (!this.active || !this.dragging) return;
      this.yaw -= (e.clientX - this.dragging.x) * 0.006;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - this.dragging.y) * 0.005, -0.15, 1.4);
      this.dragging = { x: e.clientX, y: e.clientY };
    });
    cv.addEventListener('wheel', e => { if (this.active) { e.preventDefault(); this.dist = THREE.MathUtils.clamp(this.dist * Math.exp(e.deltaY * 0.001), 3, 60); } }, { passive: false });
    window.addEventListener('keydown', e => { if (this.active) { this.keys.add(e.code); if (e.code === 'Escape') this.exit(); } });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    document.getElementById('photoFilter')!.addEventListener('click', () => this.cycleFilter());
    document.getElementById('photoSave')!.addEventListener('click', () => this.save());
    document.getElementById('photoHud')!.addEventListener('click', () => document.body.classList.toggle('photo-clean'));
    document.getElementById('photoExit')!.addEventListener('click', () => this.exit());
  }

  enter() {
    const g = this.game;
    this.active = true;
    g.setPaused(true);
    this.target.copy(g.car!.root.position).add(new THREE.Vector3(0, 0.8, 0));
    const off = g.camera.position.clone().sub(this.target);
    this.dist = THREE.MathUtils.clamp(off.length(), 4, 30);
    this.yaw = Math.atan2(off.x, off.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(off.y / this.dist, -0.15, 1));
    document.body.classList.add('photo');
    document.getElementById('photoBar')!.classList.remove('hidden');
    this.applyFilter();
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    document.body.classList.remove('photo', 'photo-clean');
    document.getElementById('photoBar')!.classList.add('hidden');
    this.game.renderer.domElement.style.filter = '';
    this.onExit();
  }

  update(dt: number) {
    const sp = this.dist * dt;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    if (this.keys.has('KeyW')) { this.target.x += fx * sp; this.target.z += fz * sp; }
    if (this.keys.has('KeyS')) { this.target.x -= fx * sp; this.target.z -= fz * sp; }
    if (this.keys.has('KeyA')) { this.target.x += fz * sp; this.target.z -= fx * sp; }
    if (this.keys.has('KeyD')) { this.target.x -= fz * sp; this.target.z += fx * sp; }
    if (this.keys.has('KeyQ')) this.target.y -= sp * 0.5;
    if (this.keys.has('KeyE')) this.target.y += sp * 0.5;
    const cam = this.game.camera;
    cam.position.set(this.target.x + Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist, this.target.y + Math.sin(this.pitch) * this.dist, this.target.z + Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist);
    const w = this.game.world;
    if (w) cam.position.y = Math.max(cam.position.y, w.height(cam.position.x, cam.position.z) + 0.6);
    cam.lookAt(this.target);
    cam.fov += (50 - cam.fov) * 0.2; cam.updateProjectionMatrix();
  }

  private cycleFilter() { this.filter = (this.filter + 1) % FILTERS.length; this.applyFilter(); }
  private applyFilter() {
    this.game.renderer.domElement.style.filter = FILTERS[this.filter][1];
    document.getElementById('photoFilter')!.textContent = 'Filter: ' + FILTERS[this.filter][0];
  }

  /** Render once and save the frame (with the filter baked in) as a PNG download. */
  private save() {
    const g = this.game;
    g.renderer.render(g.scene, g.camera);
    const src = g.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const ctx = c.getContext('2d')!;
    ctx.filter = FILTERS[this.filter][1];
    ctx.drawImage(src, 0, 0);
    ctx.filter = 'none';
    ctx.font = `800 ${Math.round(c.height * 0.025)}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.textAlign = 'right';
    ctx.fillText('RIDGELINE RALLY', c.width - 20, c.height - 20);
    const a = document.createElement('a');
    a.download = `ridgeline-${Date.now()}.png`;
    a.href = c.toDataURL('image/png');
    a.click();
  }
}
