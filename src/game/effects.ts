// Pooled particles (dust, drift smoke, boost flames, cosmetic trails) and skid marks.
import * as THREE from 'three';

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; grow: number; r: number; g: number; b: number; }

const VERT = `attribute float size; attribute float alpha; attribute vec3 tint; uniform float scale; varying vec3 vC; varying float vA;
void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vC = tint; vA = alpha * smoothstep(1.2, 4.0, -mv.z); gl_PointSize = min(size * scale / max(0.1, -mv.z), 320.0); gl_Position = projectionMatrix * mv; }`;
const FRAG = `varying vec3 vC; varying float vA;
void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = vA * smoothstep(1.0, 0.15, d); if (a < 0.01) discard; gl_FragColor = vec4(vC, a); }`;

/** Soft round puffs: dust, tyre smoke, splashes, flames and cosmetic trails. */
export class Particles {
  private points: THREE.Points;
  private ps: P[] = [];
  private max = 700;
  private pos = new Float32Array(this.max * 3);
  private tint = new Float32Array(this.max * 3);
  private size = new Float32Array(this.max);
  private alpha = new Float32Array(this.max);
  private geo = new THREE.BufferGeometry();

  constructor(scene: THREE.Object3D) {
    const add = (n: string, a: Float32Array, k: number) => this.geo.setAttribute(n, new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage));
    add('position', this.pos, 3); add('tint', this.tint, 3); add('size', this.size, 1); add('alpha', this.alpha, 1);
    this.geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { scale: { value: 800 } }, transparent: true, depthWrite: false });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    const buf = new THREE.Vector2();
    this.points.onBeforeRender = (r, _s, cam) => { r.getDrawingBufferSize(buf); mat.uniforms.scale.value = buf.y * 0.5 * (cam as THREE.PerspectiveCamera).projectionMatrix.elements[5]; };
    scene.add(this.points);
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number[], size: number, life: number, grow = 1.5) {
    if (this.ps.length >= this.max) return;
    this.ps.push({ x, y, z, vx, vy, vz, life, max: life, size, grow, r: color[0], g: color[1], b: color[2] });
  }

  update(dt: number) {
    let n = 0;
    for (const p of this.ps) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vx *= 0.96; p.vz *= 0.96; p.vy = p.vy * 0.96 + 0.4 * dt;
      const f = p.life / p.max;
      this.pos[n * 3] = p.x; this.pos[n * 3 + 1] = p.y; this.pos[n * 3 + 2] = p.z;
      this.tint[n * 3] = p.r; this.tint[n * 3 + 1] = p.g; this.tint[n * 3 + 2] = p.b;
      this.size[n] = p.size * (1 + (1 - f) * p.grow) * 1.9;
      this.alpha[n] = 0.55 * Math.min(1, f * 1.6) * Math.min(1, (1 - f) * 8 + 0.3);
      this.ps[n++] = p;
    }
    this.ps.length = n;
    this.geo.setDrawRange(0, n);
    if (n) for (const a of Object.values(this.geo.attributes)) (a as THREE.BufferAttribute).needsUpdate = true;
  }

  clear() { this.ps.length = 0; this.geo.setDrawRange(0, 0); }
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
