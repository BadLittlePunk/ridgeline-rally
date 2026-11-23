// Pooled particles (dust, drift smoke, boost flames, cosmetic trails) and skid marks.
import * as THREE from 'three';

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; grow: number; r: number; g: number; b: number; }

export class Particles {
  private mesh: THREE.InstancedMesh;
  private ps: P[] = [];
  private max = 900;
  private dummy = new THREE.Object3D();
  private col = new THREE.Color();

  constructor(scene: THREE.Object3D) {
    const g = new THREE.IcosahedronGeometry(0.5, 0);
    const m = new THREE.MeshLambertMaterial({ flatShading: true, transparent: true, opacity: 0.75, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(g, m, this.max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.setColorAt(0, this.col.setRGB(1, 1, 1));
    scene.add(this.mesh);
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number[], size: number, life: number, grow = 1.5) {
    if (this.ps.length >= this.max) this.ps.shift();
    this.ps.push({ x, y, z, vx, vy, vz, life, max: life, size, grow, r: color[0], g: color[1], b: color[2] });
  }

  update(dt: number) {
    let n = 0;
    for (let i = this.ps.length - 1; i >= 0; i--) {
      const p = this.ps[i];
      p.life -= dt;
      if (p.life <= 0) { this.ps.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vx *= 0.96; p.vz *= 0.96; p.vy = p.vy * 0.96 + 0.4 * dt;
    }
    for (const p of this.ps) {
      const f = p.life / p.max;
      const s = p.size * (1 + (1 - f) * p.grow) * Math.min(1, f * 3);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.setScalar(s);
      this.dummy.rotation.set(p.x, p.y, p.z);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(n, this.dummy.matrix);
      this.mesh.setColorAt(n, this.col.setRGB(p.r, p.g, p.b));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear() { this.ps.length = 0; this.mesh.count = 0; }
}

export class SkidMarks {
  private mesh: THREE.InstancedMesh;
  private idx = 0;
  private max = 1200;
  private last: (THREE.Vector3 | null)[] = [null, null, null, null];
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Object3D) {
    const g = new THREE.PlaneGeometry(0.28, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({ color: 0x1a1a1a, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8 });
    this.mesh = new THREE.InstancedMesh(g, m, this.max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }

  add(wheel: number, p: THREE.Vector3 | null) {
    const prev = this.last[wheel];
    if (!p) { this.last[wheel] = null; return; }
    if (prev) {
      const d = prev.distanceTo(p);
      if (d < 0.35) return;
      if (d < 3) {
        this.dummy.position.set((prev.x + p.x) / 2, (prev.y + p.y) / 2 + 0.1, (prev.z + p.z) / 2);
        this.dummy.rotation.set(0, Math.atan2(p.x - prev.x, p.z - prev.z), 0);
        this.dummy.scale.set(1, 1, d);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(this.idx, this.dummy.matrix);
        this.idx = (this.idx + 1) % this.max;
        this.mesh.count = Math.min(this.max, this.mesh.count + 1);
        this.mesh.instanceMatrix.needsUpdate = true;
      }
    }
    this.last[wheel] = p.clone();
  }

  clear() { this.mesh.count = 0; this.idx = 0; this.last = [null, null, null, null]; }
}
