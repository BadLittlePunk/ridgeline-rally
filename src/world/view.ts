// Builds the Three.js scene for a generated World: terrain, water, sky, roads,
// bridges, tunnels, forests, rocks, grass, clouds, gates, ramps and boost pads.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { World, PLAY_HALF, WORLD_HALF, Road, NearestRoad, Weather } from './gen';
import type { Collider } from './colliders';
import { Colliders } from './colliders';
import { RNG, smoothstep, clamp } from './rng';
import { bannerTexture, checkerTexture, chevronTexture, dotTexture, stripeTexture } from './textures';

export interface Gate { group: THREE.Group; banner: THREE.MeshLambertMaterial; index: number; posts: THREE.MeshLambertMaterial; }

const tmpC = new THREE.Color(), tmpC2 = new THREE.Color();

function prep(g: THREE.BufferGeometry, color?: number): THREE.BufferGeometry {
  let ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute('uv');
  if (ng.getAttribute('uv1')) ng.deleteAttribute('uv1');
  ng.computeVertexNormals();
  if (color !== undefined) {
    const c = new THREE.Color(color);
    const n = ng.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  }
  return ng;
}

function jitter(g: THREE.BufferGeometry, rng: RNG, amt: number) {
  // jitter shared vertex positions consistently (by rounded position key)
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const map = new Map<string, number[]>();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let o = map.get(k);
    if (!o) { o = [rng.range(-amt, amt), rng.range(-amt, amt), rng.range(-amt, amt)]; map.set(k, o); }
    p.setXYZ(i, p.getX(i) + o[0], p.getY(i) + o[1], p.getZ(i) + o[2]);
  }
  g.computeVertexNormals();
}

export class WorldView {
  group = new THREE.Group();
  colliders = new Colliders();
  gates: Gate[] = [];
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  private waterUniform = { value: 0 };
  private padTex: THREE.Texture | null = null;
  private clouds: THREE.Group = new THREE.Group();
  setCloudsVisible(v: boolean) { this.clouds.visible = v; }
  sunDir = new THREE.Vector3(0.45, 0.8, 0.35).normalize();
  /** spatially chunked objects: culled by distance and only cast shadows when near the player */
  private cullables: { obj: THREE.Object3D; cx: number; cz: number; r: number; minDist: number; maxDist: number; shadowDist: number }[] = [];
  private cullTick = 0;
  quality: 'low' | 'medium' | 'high';

  constructor(public world: World, quality: 'low' | 'medium' | 'high' = 'high') {
    this.quality = quality;
    const b = world.biome;
    this.pal = this.weatherPalette(world.weather);
    this.hemi = new THREE.HemisphereLight(this.pal.hemiSky, this.pal.hemiGround, this.pal.hemi);
    this.group.add(this.hemi);
    this.sun = new THREE.DirectionalLight(this.pal.sun, this.pal.sunI);
    this.sun.castShadow = quality !== 'low';
    const sm = quality === 'high' ? 2048 : 1024;
    this.sun.shadow.mapSize.set(sm, sm);
    const sc = this.sun.shadow.camera;
    sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 10; sc.far = 500;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    this.group.add(this.sun, this.sun.target);

    this.buildSky();
    this.buildTerrain();
    this.buildWater();
    for (const r of world.roads) this.buildRoad(r);
    this.buildStructures();
    this.buildFeatures();
    this.buildScenery();
    this.buildClouds();
    this.buildCoins();
    this.buildProps();
    this.buildPrecipitation();
    if (world.weather === 'night' || world.weather === 'rain' || world.weather === 'fog') this.clouds.visible = world.weather !== 'night';
  }

  // ------------------------------------------------------------------ weather
  pal!: { skyTop: number; horizon: number; fog: number; fogNear: number; fogFar: number; sun: number; sunI: number; hemiSky: number; hemiGround: number; hemi: number; stars: number; night: boolean };
  private weatherPalette(w: Weather) {
    const b = this.world.biome;
    const base = { skyTop: b.skyTop, horizon: b.skyHorizon, fog: b.fog, fogNear: 260, fogFar: 3000, sun: b.sun, sunI: 2.1, hemiSky: b.ambientSky, hemiGround: b.ambientGround, hemi: 1.25, stars: 0, night: false };
    switch (w) {
      case 'sunset': this.sunDir.set(0.85, 0.22, 0.3).normalize(); return { ...base, skyTop: 0x4a6fb5, horizon: 0xffb37a, fog: 0xf0b58e, sun: 0xffa35c, sunI: 1.7, hemiSky: 0xffc9a0, hemiGround: 0x6a5040, hemi: 1.0 };
      case 'night': this.sunDir.set(-0.4, 0.7, 0.3).normalize(); return { ...base, skyTop: 0x070d24, horizon: 0x1d2a52, fog: 0x18203c, fogNear: 120, fogFar: 1800, sun: 0x9fb4ff, sunI: 0.5, hemiSky: 0x5a6aa8, hemiGround: 0x1c1c2a, hemi: 0.78, stars: 1, night: true };
      case 'rain': return { ...base, skyTop: 0x75828f, horizon: 0xa9b3bb, fog: 0x98a3ab, fogNear: 90, fogFar: 1300, sun: 0xdde6ee, sunI: 0.9, hemi: 1.05 };
      case 'fog': return { ...base, fog: 0xd9e2e6, horizon: 0xd9e2e6, fogNear: 25, fogFar: 380, sunI: 1.3 };
      case 'snow': return { ...base, skyTop: 0xa6b5c6, horizon: 0xe4ecf4, fog: 0xdde6ee, fogNear: 70, fogFar: 900, sunI: 1.2 };
      default: return base;
    }
  }

  private precip: THREE.Object3D | null = null;
  private precipSpeed = 0;
  private buildPrecipitation() {
    const w = this.world.weather;
    if (w !== 'rain' && w !== 'snow') return;
    const n = this.quality === 'low' ? 900 : 2200;
    const pos = new Float32Array(n * (w === 'rain' ? 6 : 3));
    const rng = new RNG(7);
    for (let i = 0; i < n; i++) {
      const x = rng.range(-45, 45), y = rng.range(0, 40), z = rng.range(-45, 45);
      if (w === 'rain') pos.set([x, y, z, x + 0.05, y - 0.9, z], i * 6); else pos.set([x, y, z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.precip = w === 'rain'
      ? new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xc8d6e2, transparent: true, opacity: 0.55 }))
      : new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, map: dotTexture(), size: 0.2, transparent: true, opacity: 0.9, depthWrite: false }));
    this.precip.frustumCulled = false;
    this.precipSpeed = w === 'rain' ? 26 : 2.2;
    this.group.add(this.precip);
  }

  // ------------------------------------------------------------------ coins
  coinMeshes: THREE.Mesh[] = [];
  private buildCoins() {
    const g = new THREE.CylinderGeometry(0.9, 0.9, 0.22, 16);
    g.rotateX(Math.PI / 2);
    const m = new THREE.MeshLambertMaterial({ color: 0xffcf3a, emissive: 0x6a4a00 });
    for (const c of this.world.coins) {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(c.x, c.y, c.z);
      mesh.castShadow = true;
      this.group.add(mesh);
      this.coinMeshes.push(mesh);
    }
  }

  // ------------------------------------------------------------------ props & moving boulders
  private movers: { mesh: THREE.Mesh; col: Collider; m: World['movers'][number] }[] = [];
  private buildProps() {
    const w = this.world;
    const M = (c: number) => new THREE.MeshLambertMaterial({ color: c, flatShading: true });
    const add = (mesh: THREE.Object3D, x: number, y: number, z: number, rot: number) => { mesh.position.set(x, y, z); mesh.rotation.y = rot; mesh.traverse(o => { o.castShadow = true; o.receiveShadow = true; }); this.group.add(mesh); };
    for (const p of w.props) {
      const grp = new THREE.Group();
      switch (p.type) {
        case 'cone': {
          const c = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.85, 10), M(0xf27a2a)); c.position.y = 0.42; grp.add(c);
          const band = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.14, 10), M(0xffffff)); band.position.y = 0.5; grp.add(band);
          this.colliders.add({ x: p.x, z: p.z, r: 0.35, top: p.y + 1, bottom: p.y - 1, kind: 'cone' }); break;
        }
        case 'barrel': {
          const c = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.1, 12), M(0xd2453a)); c.position.y = 0.55; grp.add(c);
          this.colliders.add({ x: p.x, z: p.z, r: 0.5, top: p.y + 1.2, bottom: p.y - 1, kind: 'barrel' }); break;
        }
        case 'wall': {
          const c = new THREE.Mesh(new THREE.BoxGeometry(6, 1.3, 0.6), M(0xd8d0c0)); c.position.y = 0.65; grp.add(c);
          for (const t of [-2.2, 0, 2.2]) this.colliders.add({ x: p.x + Math.cos(p.rot) * t, z: p.z - Math.sin(p.rot) * t, r: 0.9, top: p.y + 1.4, bottom: p.y - 1, kind: 'wall' });
          break;
        }
        case 'house': {
          const body = new THREE.Mesh(new THREE.BoxGeometry(6, 3.6, 5), M(0xf3e6cf)); body.position.y = 1.8; grp.add(body);
          const roof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 2.4, 4), M(0xc8553d)); roof.position.y = 4.8; roof.rotation.y = Math.PI / 4; grp.add(roof);
          const door = new THREE.Mesh(new THREE.BoxGeometry(1, 1.8, 0.1), M(0x7a5236)); door.position.set(0, 0.9, 2.52); grp.add(door);
          this.colliders.add({ x: p.x, z: p.z, r: 3.6, top: p.y + 6, bottom: p.y - 1, kind: 'house' }); break;
        }
        case 'tree': {
          const t = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 2.4, 6), M(0x7a5236)); t.position.y = 1.2; grp.add(t);
          for (let k = 0; k < 3; k++) { const c = new THREE.Mesh(new THREE.ConeGeometry(2.3 - k * 0.6, 3, 7), M(w.biome.treeColors[0])); c.position.y = 2.7 + k * 1.8; grp.add(c); }
          this.colliders.add({ x: p.x, z: p.z, r: 0.5, top: p.y + 8, bottom: p.y - 1, kind: 'tree' }); break;
        }
        case 'rock': {
          const r = new THREE.Mesh(new THREE.IcosahedronGeometry(2.2, 0), M(w.biome.rock)); r.position.y = 0.8; r.scale.set(1.2, 0.8, 1); grp.add(r);
          this.colliders.add({ x: p.x, z: p.z, r: 2.2, top: p.y + 3, bottom: p.y - 1, kind: 'rock' }); break;
        }
      }
      add(grp, p.x, p.y, p.z, p.rot);
    }
    const bg = new THREE.IcosahedronGeometry(1, 1);
    for (const m of w.movers) {
      const mesh = new THREE.Mesh(bg, M(w.biome.rock));
      mesh.scale.setScalar(m.r);
      mesh.castShadow = true;
      this.group.add(mesh);
      const col: Collider = { x: m.x, z: m.z, r: m.r, hit: m.r, top: m.y + 4, bottom: m.y - 2, kind: 'boulder' };
      this.colliders.add(col, m.amp + m.r + 2);
      this.movers.push({ mesh, col, m });
    }
  }

  private updateMovers(time: number) {
    for (const { mesh, col, m } of this.movers) {
      const s = Math.sin((time / m.period) * Math.PI * 2 + m.phase);
      const x = m.x + m.ax * s * m.amp, z = m.z + m.az * s * m.amp;
      col.x = x; col.z = z;
      mesh.position.set(x, this.world.height(x, z) + m.r * 0.85, z);
      mesh.rotation.x = s * 4; mesh.rotation.z = s * 2;
    }
  }

  /** Split instances into grid cells so frustum + distance culling can skip most of them. */
  private addChunked<T extends { x: number; z: number }>(geom: THREE.BufferGeometry, mat: THREE.Material, items: T[],
    write: (m: THREE.InstancedMesh, i: number, t: T) => void,
    opts: { cell: number; castShadow?: boolean; receiveShadow?: boolean; minDist?: number; maxDist: number; shadowDist?: number }) {
    const cells = new Map<string, T[]>();
    for (const t of items) {
      const k = Math.floor(t.x / opts.cell) + ',' + Math.floor(t.z / opts.cell);
      let a = cells.get(k); if (!a) { a = []; cells.set(k, a); } a.push(t);
    }
    for (const list of cells.values()) {
      const m = new THREE.InstancedMesh(geom, mat, list.length);
      list.forEach((t, i) => write(m, i, t));
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      m.receiveShadow = !!opts.receiveShadow;
      const casts = !!opts.castShadow && this.quality !== 'low';
      m.castShadow = casts;
      this.group.add(m);
      const bs = m.boundingSphere!;
      this.cullables.push({ obj: m, cx: bs.center.x, cz: bs.center.z, r: bs.radius, minDist: opts.minDist ?? -Infinity, maxDist: opts.maxDist, shadowDist: casts ? (opts.shadowDist ?? 0) : -1 });
    }
  }

  // ------------------------------------------------------------------ sky
  private buildSky() {
    const b = this.world.biome;
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new THREE.Color(this.pal.skyTop) }, horizon: { value: new THREE.Color(this.pal.horizon) },
        sunDir: { value: this.sunDir }, sunCol: { value: new THREE.Color(this.pal.sun) }, uStars: { value: this.pal.stars },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }`,
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunCol; uniform float uStars; varying vec3 vDir;
        float hash(vec3 p){ p = fract(p*0.3183099+0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        void main(){ float h = clamp(vDir.y, -0.2, 1.0); float t = pow(clamp(h*1.6,0.0,1.0), 0.65);
          vec3 c = mix(horizon, top, t);
          float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
          c += sunCol * (pow(s, 600.0)*1.5 + pow(s, 12.0)*0.18);
          if (uStars > 0.0 && h > 0.05) { vec3 q = floor(normalize(vDir)*420.0); float st = step(0.9985, hash(q)); c += vec3(st) * uStars * smoothstep(0.05, 0.3, h); }
          if (h < 0.0) c = horizon;
          gl_FragColor = vec4(c, 1.0); }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), mat);
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    this.group.add(sky);
    this.skyMesh = sky;
  }
  skyMesh!: THREE.Mesh;

  // ------------------------------------------------------------------ terrain
  private terrainColor(x: number, z: number, h: number, ny: number, nr: NearestRoad | null, out: THREE.Color) {
    const w = this.world, b = w.biome, n = w.noise2;
    const v = n.fbm(x / 110, z / 110, 3);
    const v2 = n.noise(x / 23 + 50, z / 23);
    out.set(b.grassLow);
    tmpC.set(b.grassHigh);
    out.lerp(tmpC, clamp(smoothstep(-10, 90, h) * 0.7 + v * 0.6 + 0.2, 0, 1));
    if (b.id === 'desert') {
      // strata bands
      const band = 0.5 + 0.5 * Math.sin(h * 0.45 + v * 3);
      tmpC.set(b.rock); out.lerp(tmpC, band * 0.35 * smoothstep(5, 30, h));
    }
    out.offsetHSL(0, 0, v2 * 0.025);
    // rock on steep slopes
    const rk = smoothstep(0.76, 0.58, ny + v * 0.05);
    if (rk > 0) { tmpC.set(b.rock); tmpC.offsetHSL(0, 0, v2 * 0.04); out.lerp(tmpC, rk); }
    // peaks/snow
    const snowLine = b.id === 'snow' ? 70 : b.id === 'desert' ? 9999 : 165;
    const sn = smoothstep(snowLine - 20, snowLine + 25, h + v * 40) * smoothstep(0.55, 0.75, ny);
    if (sn > 0) { tmpC.set(b.peak); out.lerp(tmpC, sn); }
    // shore and lake beds
    const wl = b.waterLevel;
    const sh = smoothstep(wl + 2.8, wl + 0.6, h);
    if (sh > 0) { tmpC.set(b.shore); out.lerp(tmpC, sh); }
    if (h < wl) { tmpC.set(b.waterDeep); out.lerp(tmpC, clamp((wl - h) / 9, 0, 0.85)); }
    // road verge
    if (nr && nr.found) {
      const vergeEnd = nr.w + (nr.tunnel ? 7 : 3.8);
      const vg = 1 - smoothstep(nr.w + 0.4, vergeEnd, nr.dist);
      if (vg > 0 && nr.bridge < 0.5) { tmpC.set(nr.tunnel ? b.rock : b.dirt); out.lerp(tmpC, vg * 0.85); }
    }
  }

  private buildTerrainGrid(half: number, step: number, inner: boolean, holeHalf: number): THREE.Group {
    const w = this.world;
    const n = Math.round((half * 2) / step) + 1;
    const skirt = inner ? 1 : 0;
    const N = n + skirt * 2;
    const pos = new Float32Array(N * N * 3);
    const col = new Float32Array(N * N * 3);
    const hs = new Float32Array(N * N);
    const nrs: (NearestRoad | null)[] = new Array(N * N).fill(null);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const ii = clamp(i - skirt, 0, n - 1), jj = clamp(j - skirt, 0, n - 1);
        const x = -half + ii * step, z = -half + jj * step;
        let h: number;
        let nr: NearestRoad | null = null;
        if (inner) {
          h = w.height(x, z, true);
          const r = w.nearestRoad(x, z, 34);
          if (r.found) nr = { ...r };
        } else {
          h = w.baseHeight(x, z);
          if (Math.abs(x) < holeHalf && Math.abs(z) < holeHalf) h -= 60;
        }
        const isSkirt = i !== ii + skirt || j !== jj + skirt;
        if (isSkirt) h -= 40;
        const k = j * N + i;
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
        hs[k] = h; nrs[k] = nr;
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
      // alternate diagonal for nicer low-poly look
      if ((i + j) % 2) idx.push(a, c, b, b, c, d); else idx.push(a, c, d, a, d, b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nor = g.getAttribute('normal') as THREE.BufferAttribute;
    for (let k = 0; k < N * N; k++) {
      this.terrainColor(pos[k * 3], pos[k * 3 + 2], hs[k], nor.getY(k), nrs[k], tmpC2);
      col[k * 3] = tmpC2.r; col[k * 3 + 1] = tmpC2.g; col[k * 3 + 2] = tmpC2.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    // split into tiles that share vertex buffers so the camera can cull what it can't see
    const tiles = inner ? 7 : 3;
    const group = new THREE.Group();
    const per = Math.ceil((N - 1) / tiles);
    for (let tj = 0; tj < tiles; tj++) for (let ti = 0; ti < tiles; ti++) {
      const i0 = ti * per, i1 = Math.min(N - 1, (ti + 1) * per), j0 = tj * per, j1 = Math.min(N - 1, (tj + 1) * per);
      if (i0 >= i1 || j0 >= j1) continue;
      const sub: number[] = [];
      let minY = Infinity, maxY = -Infinity;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const q = (j * (N - 1) + i) * 6;
        for (let k = 0; k < 6; k++) sub.push(idx[q + k]);
        const h = hs[j * N + i]; if (h < minY) minY = h; if (h > maxY) maxY = h;
      }
      const tg = new THREE.BufferGeometry();
      tg.setAttribute('position', g.getAttribute('position'));
      tg.setAttribute('normal', g.getAttribute('normal'));
      tg.setAttribute('color', g.getAttribute('color'));
      tg.setIndex(sub);
      const x0 = pos[(j0 * N + i0) * 3], z0 = pos[(j0 * N + i0) * 3 + 2], x1 = pos[(j1 * N + i1) * 3], z1 = pos[(j1 * N + i1) * 3 + 2];
      tg.boundingSphere = new THREE.Sphere(new THREE.Vector3((x0 + x1) / 2, (minY + maxY) / 2, (z0 + z1) / 2), Math.hypot(x1 - x0, z1 - z0, maxY - minY + 80) / 2);
      const m = new THREE.Mesh(tg, mat);
      m.receiveShadow = inner;
      group.add(m);
    }
    return group;
  }

  private buildTerrain() {
    const innerHalf = PLAY_HALF * 1.18;
    const step = this.quality === 'low' ? 7 : 5;
    const inner = this.buildTerrainGrid(innerHalf, step, true, 0);
    const outer = this.buildTerrainGrid(WORLD_HALF, 50, false, innerHalf - 30);
    this.group.add(inner, outer);
  }

  // ------------------------------------------------------------------ water
  private buildWater() {
    const b = this.world.biome;
    const mat = new THREE.MeshPhongMaterial({
      color: b.water, specular: 0xffffff, shininess: 90, transparent: true, opacity: 0.82, flatShading: true,
    });
    const u = this.waterUniform;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = u;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wpw = modelMatrix * vec4(position, 1.0);
        transformed.y += sin(wpw.x*0.09 + uTime*1.3)*0.22 + cos(wpw.z*0.11 + uTime*1.1)*0.22 + sin((wpw.x+wpw.z)*0.21 + uTime*2.0)*0.08;`);
    };
    const near = new THREE.PlaneGeometry(PLAY_HALF * 2.6, PLAY_HALF * 2.6, 110, 110);
    near.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(near, mat);
    m.position.y = b.waterLevel;
    m.receiveShadow = true;
    const far = new THREE.PlaneGeometry(WORLD_HALF * 2.6, WORLD_HALF * 2.6, 1, 1);
    far.rotateX(-Math.PI / 2);
    const fm = new THREE.Mesh(far, new THREE.MeshLambertMaterial({ color: b.water }));
    fm.position.y = b.waterLevel - 0.6;
    this.group.add(m, fm);
  }

  // ------------------------------------------------------------------ roads
  private roadColor(surface: string): number {
    const b = this.world.biome;
    switch (surface) {
      case 'asphalt': return 0x50545e;
      case 'dirt': return b.dirt;
      case 'ice': return 0xbfe6f5;
      case 'mud': return 0x6b4a30;
      case 'sand': return 0xe8cf94;
      default: return 0x50545e;
    }
  }

  private buildRoad(road: Road) {
    const s = road.samples, n = s.length;
    const w = this.world;
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const lift = 0.06;
    const verge = new THREE.Color(w.biome.dirt).multiplyScalar(0.92);
    for (let i = 0; i < n; i++) {
      const p = s[i];
      const nx = -p.tz, nz = p.tx;
      const patch = w.patches.find(q => q.road === road.id && i >= q.a && i <= q.b);
      const c = new THREE.Color(this.roadColor(patch ? patch.surface : p.surface));
      if (p.surface === 'dirt' && !patch) c.offsetHSL(0, 0, w.noise2.noise(p.x / 15, p.z / 15) * 0.03);
      const sw = p.w + 1.1;
      const dropS = p.bridge > 0.3 ? 0 : 0.16;
      const pts: [number, number, THREE.Color][] = [[-sw, -dropS, verge], [-p.w, 0, c], [0, 0.04, c], [p.w, 0, c], [sw, -dropS, verge]];
      for (const [off, dy, cc] of pts) {
        const vx = p.x + nx * off, vz = p.z + nz * off;
        let vy = p.y + lift + dy + Math.max(-p.w, Math.min(p.w, off)) * p.bank;
        if (road.kind === 'shortcut' && p.bridge < 0.3) {
          // trails lie on the blended ground and tuck under the main road where they meet
          const m = w.nearestRoad(vx, vz, 12, undefined, undefined, 1);
          vy = w.height(vx, vz) + (m.found && m.dist < m.w + 0.5 ? -0.12 : lift + dy);
        }
        pos.push(vx, vy, vz);
        col.push(cc.r, cc.g, cc.b);
      }
    }
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < 4; k++) {
      const a = i * 5 + k, b2 = a + 1, c = a + 5, d = c + 1;
      idx.push(a, b2, c, b2, d, c); // counter-clockwise seen from above
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);

    // markings on asphalt
    if (road.kind === 'main' && s[0].surface === 'asphalt') {
      const lines = (off: number, width: number, dashed: boolean, color: number) => {
        const lp: number[] = [], li: number[] = [];
        let v = 0;
        for (let i = 0; i < n - 1; i++) {
          if (dashed && Math.floor(i / 2) % 2) continue;
          if (w.patches.some(q => q.road === road.id && i >= q.a && i <= q.b)) continue;
          const a = s[i], b2 = s[i + 1];
          for (const q of [a, b2]) {
            const nx = -q.tz, nz = q.tx;
            lp.push(q.x + nx * (off - width / 2), q.y + lift + 0.045 + (off === 0 ? 0.04 : 0.008) + (off - width / 2) * q.bank, q.z + nz * (off - width / 2));
            lp.push(q.x + nx * (off + width / 2), q.y + lift + 0.045 + (off === 0 ? 0.04 : 0.008) + (off + width / 2) * q.bank, q.z + nz * (off + width / 2));
          }
          li.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
          v += 4;
        }
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
        lg.setIndex(li); lg.computeVertexNormals();
        const lm = new THREE.Mesh(lg, new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
        lm.receiveShadow = true;
        this.group.add(lm);
      };
      lines(-s[0].w + 0.5, 0.3, false, 0xf4f1e8);
      lines(s[0].w - 0.5, 0.3, false, 0xf4f1e8);
      lines(0, 0.28, true, 0xf2c94c);
      // kerbs on tight corners
      this.buildKerbs(road);
    }
  }

  private buildKerbs(road: Road) {
    const s = road.samples;
    const tex = stripeTexture('#ffffff', '#e8503a');
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    let v = 0;
    for (let i = 3; i < s.length - 4; i++) {
      const a = s[i - 3], c = s[i + 3];
      const cross = a.tx * c.tz - a.tz * c.tx;
      if (Math.abs(cross) < 0.12 || s[i].bridge > 0.3 || s[i].tunnel) continue;
      if (this.world.roads.some(r => r.kind === 'shortcut' && (Math.abs(i - r.joinA) < 12 || Math.abs(i - r.joinB) < 12))) continue; // keep turn-offs open
      // kerb on the inside of the corner
      const side = cross > 0 ? 1 : -1;
      for (const q of [s[i], s[i + 1]]) {
        const nx = -q.tz * side, nz = q.tx * side;
        pos.push(q.x + nx * (q.w - 0.1), q.y + 0.2 + side * q.w * q.bank, q.z + nz * (q.w - 0.1));
        pos.push(q.x + nx * (q.w + 1.0), q.y + 0.08 + side * q.w * q.bank, q.z + nz * (q.w + 1.0));
      }
      uv.push(i * 0.5, 0, i * 0.5, 1, (i + 1) * 0.5, 0, (i + 1) * 0.5, 1);
      idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
      if (side < 0) { const L = idx.length; [idx[L - 6], idx[L - 5]] = [idx[L - 5], idx[L - 6]]; [idx[L - 3], idx[L - 2]] = [idx[L - 2], idx[L - 3]]; }
      v += 4;
    }
    if (!v) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.receiveShadow = true;
    this.group.add(m);
  }

  // ------------------------------------------------------------------ bridges & tunnels
  private buildStructures() {
    const w = this.world;
    for (const road of w.roads) {
      const s = road.samples;
      // ---- bridges
      const deckPos: number[] = [], deckIdx: number[] = [];
      const railPos: number[] = [], railIdx: number[] = [];
      const pillars: THREE.Matrix4[] = [];
      const posts: THREE.Matrix4[] = [];
      let dv = 0, rv = 0;
      for (let i = 0; i < s.length - 1; i++) {
        const a = s[i], c = s[i + 1];
        if (a.bridge < 0.25 && c.bridge < 0.25) continue;
        for (const side of [-1, 1]) {
          // side wall + underside
          const quad = (p: THREE.Vector3[]) => { for (const q of p) deckPos.push(q.x, q.y, q.z); deckIdx.push(dv, dv + 1, dv + 2, dv + 2, dv + 1, dv + 3); dv += 4; };
          const e = (q: typeof a, off: number, dy: number) => new THREE.Vector3(q.x - q.tz * off, q.y + dy, q.z + q.tx * off);
          const W = a.w + 1.1;
          if (side < 0) quad([e(a, -W, 0.05), e(c, -W, 0.05), e(a, -W, -1.4), e(c, -W, -1.4)]);
          else quad([e(c, W, 0.05), e(a, W, 0.05), e(c, W, -1.4), e(a, W, -1.4)]);
          // railing
          const rh = 1.0;
          const R = (q: typeof a, dy: number) => new THREE.Vector3(q.x - q.tz * side * (a.w + 0.6), q.y + dy, q.z + q.tx * side * (a.w + 0.6));
          for (const q of [R(a, rh), R(c, rh), R(a, rh - 0.25), R(c, rh - 0.25)]) railPos.push(q.x, q.y, q.z);
          railIdx.push(rv, rv + 2, rv + 1, rv + 1, rv + 2, rv + 3); rv += 4;
          if (i % 2 === 0) {
            const m = new THREE.Matrix4().makeTranslation(a.x - a.tz * side * (a.w + 0.6), a.y + 0.5, a.z + a.tx * side * (a.w + 0.6));
            posts.push(m);
          }
        }
        // underside
        {
          const e = (q: typeof a, off: number) => new THREE.Vector3(q.x - q.tz * off, q.y - 1.4, q.z + q.tx * off);
          const W = a.w + 1.1;
          for (const q of [e(a, W), e(c, W), e(a, -W), e(c, -W)]) deckPos.push(q.x, q.y, q.z);
          deckIdx.push(dv, dv + 1, dv + 2, dv + 2, dv + 1, dv + 3); dv += 4;
        }
        if (i % 6 === 0 && a.bridge > 0.6 && !w.crossPoints.some(c => Math.hypot(c.x - a.x, c.z - a.z) < c.r)) {
          const ground = w.baseHeight(a.x, a.z) - 3;
          const hgt = a.y - 1.4 - ground;
          if (hgt > 1) {
            const m = new THREE.Matrix4().compose(new THREE.Vector3(a.x, ground + hgt / 2, a.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(a.tx, a.tz)), new THREE.Vector3(a.w * 1.4, hgt, 1.6));
            pillars.push(m);
          }
        }
      }
      if (dv) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
        g.setIndex(deckIdx); g.computeVertexNormals();
        const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xcfc6b4, side: THREE.DoubleSide }));
        m.castShadow = true; m.receiveShadow = true;
        this.group.add(m);
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
        rg.setIndex(railIdx); rg.computeVertexNormals();
        const rm = new THREE.Mesh(rg, new THREE.MeshLambertMaterial({ color: 0xe8503a, side: THREE.DoubleSide }));
        rm.castShadow = true;
        this.group.add(rm);
        const pg = new THREE.BoxGeometry(0.18, 1.0, 0.18);
        const pm = new THREE.InstancedMesh(pg, new THREE.MeshLambertMaterial({ color: 0xf4f1e8 }), posts.length);
        posts.forEach((m2, k) => pm.setMatrixAt(k, m2));
        this.group.add(pm);
        if (pillars.length) {
          const pil = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xb9ae9a }), pillars.length);
          pillars.forEach((m2, k) => pil.setMatrixAt(k, m2));
          pil.castShadow = true; pil.receiveShadow = true;
          this.group.add(pil);
        }
      }

      // ---- tunnels
      let i = 0;
      while (i < s.length) {
        if (!s[i].tunnel) { i++; continue; }
        let j = i;
        while (j < s.length && s[j].tunnel) j++;
        this.buildTunnel(road, Math.max(0, i - 1), Math.min(s.length - 1, j));
        i = j;
      }
    }
  }

  private buildTunnel(road: Road, a: number, b: number) {
    const s = road.samples;
    const w = s[a].w;
    const prof = (r: number, hgt: number) => {
      const out: [number, number][] = [];
      const N = 8;
      for (let k = 0; k <= N; k++) {
        const ang = Math.PI * k / N;
        out.push([Math.cos(ang) * r, Math.max(0, Math.sin(ang)) * hgt]);
      }
      return out;
    };
    const inner = prof(w + 1.6, 7.2), outer = prof(w + 3.6, 10);
    const pos: number[] = [], idx: number[] = [], col: number[] = [];
    const ci = new THREE.Color(0x8f8a82), co = new THREE.Color(this.world.biome.rock);
    const P = inner.length;
    const ring = (q: typeof s[0], p: [number, number][], c: THREE.Color) => {
      for (const [l, u] of p) { pos.push(q.x - q.tz * l, q.y + u - 0.3, q.z + q.tx * l); col.push(c.r, c.g, c.b); }
    };
    const base = () => pos.length / 3;
    // inner surface
    const i0 = base();
    for (let k = a; k <= b; k++) ring(s[k], inner, ci);
    for (let k = 0; k < b - a; k++) for (let m = 0; m < P - 1; m++) {
      const v0 = i0 + k * P + m; idx.push(v0, v0 + 1, v0 + P, v0 + 1, v0 + P + 1, v0 + P);
    }
    const o0 = base();
    for (let k = a; k <= b; k++) ring(s[k], outer, co);
    for (let k = 0; k < b - a; k++) for (let m = 0; m < P - 1; m++) {
      const v0 = o0 + k * P + m; idx.push(v0, v0 + P, v0 + 1, v0 + 1, v0 + P, v0 + P + 1);
    }
    // portals
    const stone = new THREE.Color(0xd6cfc0);
    for (const k of [a, b]) {
      const p0 = base();
      ring(s[k], inner, stone); ring(s[k], outer.map(([l, u]) => [l * 1.08, u * 1.06] as [number, number]), stone);
      for (let m = 0; m < P - 1; m++) { const v0 = p0 + m; idx.push(v0, v0 + P, v0 + 1, v0 + 1, v0 + P, v0 + P + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true }));
    m.castShadow = true; m.receiveShadow = true;
    this.group.add(m);
    // ceiling lights
    const lights: THREE.Matrix4[] = [];
    for (let k = a + 1; k < b; k += 3) lights.push(new THREE.Matrix4().makeTranslation(s[k].x, s[k].y + 6.7, s[k].z));
    if (lights.length) {
      const lm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 0.2, 0.8), new THREE.MeshBasicMaterial({ color: 0xfff1b8 }), lights.length);
      lights.forEach((mm, k) => lm.setMatrixAt(k, mm));
      this.group.add(lm);
    }
  }

  // ------------------------------------------------------------------ gates, ramps, pads
  private buildFeatures() {
    const w = this.world;
    if (!w.hasRoad) return; // bare terrain (track builder)
    const main = w.roads[0].samples;
    const mkGate = (x: number, y: number, z: number, dx: number, dz: number, hw: number, label: string, color: string, index: number) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = Math.atan2(dx, dz);
      const postMat = new THREE.MeshLambertMaterial({ color: 0xf4efe6 });
      const postG = new THREE.BoxGeometry(0.7, 6.5, 0.7);
      for (const sd of [-1, 1]) {
        const p = new THREE.Mesh(postG, postMat);
        p.position.set(sd * (hw + 1.4), 3.25, 0);
        p.castShadow = true;
        g.add(p);
        // collider for each post
        const wx = x + (-dz) * 0 + Math.cos(g.rotation.y) * sd * (hw + 1.4);
        const wz = z - Math.sin(g.rotation.y) * sd * (hw + 1.4);
        this.colliders.add({ x: wx, z: wz, r: 0.6, top: y + 7, bottom: y - 2, kind: 'post' });
      }
      const banner = new THREE.MeshLambertMaterial({ map: bannerTexture(label, color), emissive: 0x000000 });
      const bm = new THREE.Mesh(new THREE.BoxGeometry((hw + 1.4) * 2 + 0.7, 1.5, 0.4), [postMat, postMat, postMat, postMat, banner, banner]);
      bm.position.y = 6.2;
      bm.castShadow = true;
      g.add(bm);
      this.group.add(g);
      const gate: Gate = { group: g, banner, index, posts: postMat };
      return gate;
    };
    // start line
    const st = main[3];
    this.gates.push(mkGate(st.x, st.y, st.z, st.tx, st.tz, st.w, 'START', '#ef6a4c', -1));
    this.addLine(st, checkerTexture(16, 2));
    w.checkpoints.forEach((c, i) => {
      const last = i === w.checkpoints.length - 1;
      const gate = mkGate(c.x, c.y, c.z, c.dx, c.dz, c.halfWidth - 1, last ? 'FINISH' : `CHECKPOINT ${i + 1}`, last ? '#2f2f38' : '#3d9be9', i);
      this.gates.push(gate);
      if (last) this.addLine(main[c.sampleIndex], checkerTexture(16, 2));
    });

    // ramps
    const rampMat = new THREE.MeshLambertMaterial({ map: stripeTexture('#f2a63a', '#2f2f38'), flatShading: true });
    for (const r of w.ramps) {
      const N = 6;
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      const hw = r.width / 2;
      for (let k = 0; k <= N; k++) {
        const f = k / N, hh = r.height * Math.pow(f, 1.35);
        for (const sd of [-1, 1]) { pos.push(sd * hw, hh + 0.05, f * r.len); uv.push(sd < 0 ? 0 : 4, f * 2); }
      }
      for (let k = 0; k < N; k++) { const v = k * 2; idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); }
      // back face and sides
      const vb = pos.length / 3;
      pos.push(-hw, 0, r.len, hw, 0, r.len, -hw, r.height + 0.05, r.len, hw, r.height + 0.05, r.len);
      uv.push(0, 0, 1, 0, 0, 1, 1, 1);
      idx.push(vb, vb + 2, vb + 1, vb + 1, vb + 2, vb + 3);
      for (const sd of [-1, 1]) {
        const v0 = pos.length / 3;
        for (let k = 0; k <= N; k++) {
          const f = k / N, hh = r.height * Math.pow(f, 1.35);
          pos.push(sd * hw, -0.3, f * r.len, sd * hw, hh + 0.05, f * r.len); uv.push(0, 0, 0, 0);
        }
        for (let k = 0; k < N; k++) { const v = v0 + k * 2; if (sd > 0) idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); else idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, rampMat);
      m.position.set(r.x, r.y, r.z);
      m.rotation.y = Math.atan2(r.dx, r.dz);
      m.castShadow = true; m.receiveShadow = true;
      this.group.add(m);
    }
    // boost pads
    this.padTex = chevronTexture();
    const padMat = new THREE.MeshBasicMaterial({ map: this.padTex, transparent: true, opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -6 });
    for (const p of w.pads) {
      const g = new THREE.PlaneGeometry(4.2, 7);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, padMat);
      m.position.set(p.x, p.y + 0.16, p.z);
      m.rotation.y = Math.atan2(p.dx, p.dz) + Math.PI;
      this.group.add(m);
    }
  }

  private addLine(q: { x: number; y: number; z: number; tx: number; tz: number; w: number }, tex: THREE.Texture) {
    const g = new THREE.PlaneGeometry(q.w * 2, 1.6);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -6 }));
    m.position.set(q.x, q.y + 0.16, q.z);
    m.rotation.y = Math.atan2(q.tx, q.tz);
    m.receiveShadow = true;
    this.group.add(m);
  }

  // ------------------------------------------------------------------ scenery
  private treeGeoms(kind: string, rng: RNG): { trunk: THREE.BufferGeometry; leaves: THREE.BufferGeometry; trunkColor: number } {
    switch (kind) {
      case 'pine':
      case 'snowpine': {
        const trunk = prep(new THREE.CylinderGeometry(0.25, 0.4, 2.4, 5).translate(0, 1.2, 0));
        const parts: THREE.BufferGeometry[] = [];
        for (let k = 0; k < 3; k++) {
          const c = new THREE.ConeGeometry(2.4 - k * 0.6, 3.2 - k * 0.3, 7).translate(0, 2.6 + k * 1.9, 0);
          parts.push(prep(c, kind === 'snowpine' ? 0xffffff : 0xffffff));
          if (kind === 'snowpine') parts.push(prep(new THREE.ConeGeometry(1.15 - k * 0.3, 1.1, 7).translate(0, 3.7 + k * 1.9, 0), 0xffffff));
        }
        const leaves = mergeGeometries(parts)!;
        jitter(leaves, rng, 0.12);
        return { trunk, leaves, trunkColor: 0x7a5236 };
      }
      case 'birch': {
        const trunk = prep(new THREE.CylinderGeometry(0.18, 0.26, 4.5, 5).translate(0, 2.25, 0));
        const l = new THREE.IcosahedronGeometry(1.9, 0); l.scale(1, 1.5, 1); l.translate(0, 5.2, 0);
        const leaves = prep(l, 0xffffff); jitter(leaves, rng, 0.2);
        return { trunk, leaves, trunkColor: 0xeeeae0 };
      }
      case 'cactus': {
        const parts = [prep(new THREE.CylinderGeometry(0.45, 0.5, 4.2, 6).translate(0, 2.1, 0), 0xffffff)];
        const arm = (sd: number, h: number) => {
          parts.push(prep(new THREE.CylinderGeometry(0.3, 0.3, 1.2, 6).rotateZ(Math.PI / 2).translate(sd * 0.8, h, 0), 0xffffff));
          parts.push(prep(new THREE.CylinderGeometry(0.3, 0.3, 1.6, 6).translate(sd * 1.3, h + 0.7, 0), 0xffffff));
        };
        arm(1, 2.0); arm(-1, 2.7);
        const leaves = mergeGeometries(parts)!;
        const trunk = prep(new THREE.CylinderGeometry(0.01, 0.01, 0.01, 3));
        return { trunk, leaves, trunkColor: 0x6f9a3e };
      }
      case 'palm': {
        const segs: THREE.BufferGeometry[] = [];
        for (let k = 0; k < 5; k++) segs.push(prep(new THREE.CylinderGeometry(0.22, 0.3, 1.3, 5).translate(k * 0.18, 0.65 + k * 1.2, 0)));
        const trunk = mergeGeometries(segs)!;
        const fr: THREE.BufferGeometry[] = [];
        for (let k = 0; k < 6; k++) {
          const f = new THREE.ConeGeometry(0.6, 3.6, 4); f.scale(1, 1, 0.25); f.rotateZ(-Math.PI / 2 + 0.45); f.translate(1.6, 0, 0); f.rotateY(k * Math.PI / 3); f.translate(0.9, 6.1, 0);
          fr.push(prep(f, 0xffffff));
        }
        return { trunk, leaves: mergeGeometries(fr)!, trunkColor: 0x9c7a52 };
      }
      default: { // round
        const trunk = prep(new THREE.CylinderGeometry(0.28, 0.42, 2.6, 5).translate(0, 1.3, 0));
        const parts: THREE.BufferGeometry[] = [];
        const a = new THREE.IcosahedronGeometry(2.3, 0); a.translate(0, 3.9, 0); parts.push(prep(a, 0xffffff));
        const b = new THREE.IcosahedronGeometry(1.5, 0); b.translate(1.2, 3.3, 0.5); parts.push(prep(b, 0xffffff));
        const c = new THREE.IcosahedronGeometry(1.4, 0); c.translate(-1.0, 3.5, -0.7); parts.push(prep(c, 0xffffff));
        const leaves = mergeGeometries(parts)!; jitter(leaves, rng, 0.2);
        return { trunk, leaves, trunkColor: 0x7a5236 };
      }
    }
  }

  /** Distant stand-in: same silhouette and colour, about a tenth of the triangles. */
  private farTree(kind: string): THREE.BufferGeometry {
    switch (kind) {
      case 'pine': case 'snowpine': return prep(new THREE.ConeGeometry(2.2, 7.8, 5, 1, true).translate(0, 4.7, 0), 0xffffff);
      case 'birch': return prep(new THREE.OctahedronGeometry(2.1, 0).scale(1, 1.5, 1).translate(0, 5, 0), 0xffffff);
      case 'cactus': return prep(new THREE.CylinderGeometry(0.5, 0.5, 4.2, 4, 1, true).translate(0, 2.1, 0), 0xffffff);
      case 'palm': return prep(new THREE.OctahedronGeometry(2.4, 0).scale(1, 0.35, 1).translate(0.9, 6, 0), 0xffffff);
      default: return prep(new THREE.OctahedronGeometry(2.7, 0).translate(0, 3.4, 0), 0xffffff);
    }
  }

  private buildScenery() {
    const w = this.world, b = w.biome;
    const rng = new RNG(w.seed ^ 0x51ce);
    const q = this.quality;
    type Inst = { x: number; y: number; z: number; s: number; r: number; c: number; col?: number };
    const byKind = new Map<string, Inst[]>();
    const nr: NearestRoad = { found: false, road: 0, seg: 0, t: 0, dist: 0, side: 0, y: 0, w: 0, bridge: 0, tunnel: false, surface: 'asphalt', s: 0, tx: 1, tz: 0, bank: 0, tun: 0 };
    const start = w.hasRoad ? w.roads[0].samples[0] : { x: 1e9, z: 1e9 };
    const place = (x: number, z: number, outer: boolean) => {
      const dens = b.treeDensity;
      const cluster = w.noise2.fbm(x / 260 + 40, z / 260 - 40, 3);
      const thresh = b.id === 'forest' ? -0.25 : 0.05;
      if (cluster < thresh) return;
      const r = w.nearestRoad(x, z, 34, nr);
      if (r.found && r.dist < r.w + (r.road > 0 ? 6.5 : 4.5)) return; // extra room beside narrow trails
      if (Math.hypot(x - start.x, z - start.z) < 25) return;
      const h = w.height(x, z, true);
      if (h < b.waterLevel + 1.2) return;
      const hx = w.baseHeight(x + 3, z) - w.baseHeight(x - 3, z), hz = w.baseHeight(x, z + 3) - w.baseHeight(x, z - 3);
      if (Math.hypot(hx, hz) / 6 > 0.75) return;
      if (h > (b.id === 'snow' ? 150 : 200)) return;
      const kind = b.treeKinds[Math.floor(rng.next() * b.treeKinds.length)];
      const s = (b.id === 'forest' ? rng.range(1.0, 2.0) : rng.range(0.8, 1.5)) * (outer ? 2.0 : 1);
      const list = byKind.get(kind) ?? []; byKind.set(kind, list);
      list.push({ x, y: h - 0.2, z, s, r: rng.range(0, Math.PI * 2), c: Math.floor(rng.next() * b.treeColors.length) });
      if (!outer) this.colliders.add({ x, z, r: kind === 'cactus' ? 0.6 * s : 0.45 * s, top: h + 6 * s, bottom: h - 2, kind: 'tree' });
      void dens;
    };
    const stepIn = (q === 'low' ? 14 : q === 'medium' ? 11 : 9) / Math.sqrt(Math.max(0.2, b.treeDensity));
    for (let x = -PLAY_HALF * 1.15; x < PLAY_HALF * 1.15; x += stepIn) {
      for (let z = -PLAY_HALF * 1.15; z < PLAY_HALF * 1.15; z += stepIn) {
        if (rng.next() > 0.55) continue;
        place(x + rng.range(-stepIn, stepIn) * 0.5, z + rng.range(-stepIn, stepIn) * 0.5, false);
      }
    }
    // outer forests climbing the mountains
    const stepOut = stepIn * 3.2;
    for (let x = -2400; x < 2400; x += stepOut) for (let z = -2400; z < 2400; z += stepOut) {
      if (Math.abs(x) < PLAY_HALF * 1.15 && Math.abs(z) < PLAY_HALF * 1.15) continue;
      if (rng.next() > 0.5) continue;
      place(x + rng.range(-stepOut, stepOut) * 0.5, z + rng.range(-stepOut, stepOut) * 0.5, true);
    }
    const dummy = new THREE.Object3D();
    const place3 = (t: Inst) => { dummy.position.set(t.x, t.y, t.z); dummy.rotation.set(0, t.r, 0); dummy.scale.setScalar(t.s); dummy.updateMatrix(); return dummy.matrix; };
    const inPlay = (t: Inst) => Math.abs(t.x) < PLAY_HALF * 1.15 && Math.abs(t.z) < PLAY_HALF * 1.15;
    for (const [kind, list] of byKind) {
      const g = this.treeGeoms(kind, rng);
      const trunkMat = new THREE.MeshLambertMaterial({ color: g.trunkColor, flatShading: true });
      const leafMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
      for (const t of list) { tmpC.set(kind === 'cactus' ? 0x6f9a3e : b.treeColors[t.c]); tmpC.offsetHSL(0, 0, rng.range(-0.03, 0.03)); t.col = tmpC.getHex(); }
      const sets: [Inst[], number, number][] = [[list.filter(inPlay), 170, 1500], [list.filter(t => !inPlay(t)), 1100, 6000]];
      for (const [set, cell, maxDist] of sets) {
        if (!set.length) continue;
        const outer = maxDist > 2000;
        // far away a tree is a handful of triangles; full detail and shadows only close by
        this.addChunked(this.farTree(kind), leafMat, set, (m, i, t) => { m.setMatrixAt(i, place3(t)); m.setColorAt(i, tmpC.setHex(t.col!)); }, { cell, minDist: outer ? undefined : 160, maxDist });
        if (outer) continue;
        this.addChunked(g.trunk, trunkMat, set, (m, i, t) => m.setMatrixAt(i, place3(t)), { cell, castShadow: true, maxDist: 160, shadowDist: 75 });
        this.addChunked(g.leaves, leafMat, set, (m, i, t) => { m.setMatrixAt(i, place3(t)); m.setColorAt(i, tmpC.setHex(t.col!)); }, { cell, castShadow: true, receiveShadow: true, maxDist: 160, shadowDist: 75 });
      }
    }

    // rocks and boulders
    const rockG = prep(new THREE.IcosahedronGeometry(1, 0)); jitter(rockG, rng, 0.25);
    const rocks: Inst[] = [];
    const nRocks = Math.floor(500 * b.rockiness);
    for (let k = 0; k < nRocks; k++) {
      const big = rng.chance(0.08);
      const x = rng.range(-PLAY_HALF * 1.1, PLAY_HALF * 1.1), z = rng.range(-PLAY_HALF * 1.1, PLAY_HALF * 1.1);
      const r = w.nearestRoad(x, z, 34, nr);
      const s = big ? rng.range(6, 16) : rng.range(0.6, 2.4);
      if (r.found && r.dist < r.w + 3 + s) continue;
      const h = w.height(x, z, true);
      rocks.push({ x, y: h - s * 0.3, z, s, r: rng.range(0, 6.28), c: 0 });
      this.colliders.add({ x, z, r: s * 0.85, top: h + s * 0.8, bottom: h - 3, kind: 'rock' });
    }
    // rocky outcrops beside the road for drama
    const ms = w.hasRoad ? w.roads[0].samples : [];
    for (let i = 20; i < ms.length - 20; i += rng.int(15, 40)) {
      const p = ms[i]; if (p.bridge > 0.2 || p.tunnel) continue;
      const sd = rng.chance(0.5) ? 1 : -1, off = p.w + rng.range(9, 16);
      const x = p.x - p.tz * sd * off, z = p.z + p.tx * sd * off;
      const r = w.nearestRoad(x, z, 34, nr);
      if (r.found && r.dist < r.w + 6) continue;
      const s = rng.range(2.5, 5);
      const h = w.height(x, z, true);
      if (h < b.waterLevel) continue;
      rocks.push({ x, y: h - s * 0.3, z, s, r: rng.range(0, 6.28), c: 0 });
      this.colliders.add({ x, z, r: s * 0.85, top: h + s, bottom: h - 3, kind: 'rock' });
    }
    for (const t of rocks) { tmpC.set(b.rock); tmpC.offsetHSL(0, 0, rng.range(-0.06, 0.06)); t.col = tmpC.getHex(); }
    this.addChunked(rockG, new THREE.MeshLambertMaterial({ flatShading: true }), rocks, (m, i, t) => {
      dummy.position.set(t.x, t.y, t.z); dummy.rotation.set(t.r * 0.3, t.r, t.r * 0.2); dummy.scale.set(t.s * 1.2, t.s * 0.8, t.s); dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix); m.setColorAt(i, tmpC.setHex(t.col!));
    }, { cell: 400, castShadow: true, receiveShadow: true, maxDist: 1000, shadowDist: 75 });

    // grass tufts & flowers (Hoone's signature detail)
    if (b.id !== 'snow') {
      const tuftParts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 4; k++) {
        const c = new THREE.ConeGeometry(0.09, 0.8 + (k % 2) * 0.35, 3);
        c.translate(0, 0.4, 0); c.rotateZ((k - 1.5) * 0.25); c.rotateY(k * 1.7); c.translate(Math.cos(k * 2) * 0.12, 0, Math.sin(k * 2) * 0.12);
        tuftParts.push(prep(c));
      }
      const tuftG = mergeGeometries(tuftParts)!;
      const tufts: Inst[] = [];
      const flowers: Inst[] = [];
      const count = q === 'low' ? 5000 : q === 'medium' ? 10000 : 18000;
      for (let k = 0; k < count; k++) {
        // concentrate near the main road
        if (!ms.length) break; // no road yet: no roadside grass
        const i = rng.int(0, ms.length - 1);
        const p = ms[i];
        const sd = rng.chance(0.5) ? 1 : -1;
        const off = p.w + 1.6 + Math.pow(rng.next(), 1.6) * 70;
        const x = p.x - p.tz * sd * off + rng.range(-3, 3), z = p.z + p.tx * sd * off + rng.range(-3, 3);
        const r = w.nearestRoad(x, z, 34, nr);
        if (r.found && r.dist < r.w + 1.2) continue;
        if (r.found && r.tunnel) continue;
        const h = w.height(x, z, true);
        if (h < b.waterLevel + 0.6) continue;
        (rng.chance(b.id === 'desert' ? 0.02 : 0.12) ? flowers : tufts).push({ x, y: h - 0.05, z, s: rng.range(0.7, 1.5), r: rng.range(0, 6.28), c: rng.int(0, 3) });
      }
      const gcol = new THREE.Color(b.id === 'desert' ? 0xb7a050 : b.grassHigh);
      for (const t of tufts) { tmpC.copy(gcol); tmpC.offsetHSL(rng.range(-0.02, 0.02), 0, rng.range(-0.08, 0.05)); t.col = tmpC.getHex(); }
      this.addChunked(tuftG, new THREE.MeshLambertMaterial({ flatShading: true }), tufts, (m, i, t) => {
        m.setMatrixAt(i, place3(t)); m.setColorAt(i, tmpC.setHex(t.col!));
      }, { cell: 140, receiveShadow: true, maxDist: 240 });
      const fg = prep(new THREE.IcosahedronGeometry(0.22, 0).translate(0, 0.55, 0));
      const fc = [0xffffff, 0xffd84a, 0xff7aa8, 0xb48cff];
      this.addChunked(fg, new THREE.MeshLambertMaterial({ flatShading: true }), flowers, (m, i, t) => {
        m.setMatrixAt(i, place3(t)); m.setColorAt(i, tmpC.set(fc[t.c]));
      }, { cell: 140, maxDist: 200 });
    }
  }

  private buildClouds() {
    const rng = new RNG(this.world.seed ^ 0xc10d);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x9aa8b8, flatShading: true, fog: false, transparent: true, opacity: 0.95 });
    const g = new THREE.IcosahedronGeometry(1, 1);
    for (let k = 0; k < 34; k++) {
      const c = new THREE.Group();
      const n = rng.int(4, 8);
      for (let i = 0; i < n; i++) {
        const m = new THREE.Mesh(g, mat);
        const s = rng.range(18, 40);
        m.scale.set(s * 1.3, s * 0.7, s);
        m.position.set(i * 22 - n * 11 + rng.range(-8, 8), rng.range(-6, 10), rng.range(-14, 14));
        c.add(m);
      }
      const a = rng.range(0, Math.PI * 2), d = rng.range(500, 3200);
      c.position.set(Math.cos(a) * d, rng.range(280, 520), Math.sin(a) * d);
      c.rotation.y = rng.range(0, Math.PI);
      this.clouds.add(c);
    }
    this.group.add(this.clouds);
  }

  update(dt: number, time: number, focus: THREE.Vector3) {
    this.updateMovers(time);
    for (const c of this.coinMeshes) c.rotation.y = time * 2.5;
    if (this.precip) {
      this.precip.position.set(focus.x, focus.y - 5, focus.z);
      const arr = ((this.precip as THREE.Points).geometry.getAttribute('position') as THREE.BufferAttribute);
      const a = arr.array as Float32Array, stride = this.precip instanceof THREE.LineSegments ? 6 : 3;
      const dy = this.precipSpeed * dt;
      for (let i = 0; i < a.length; i += stride) {
        a[i + 1] -= dy; if (stride === 6) a[i + 4] -= dy; else { a[i] += Math.sin(time + i) * 0.01; }
        if (a[i + 1] < 0) { a[i + 1] += 40; if (stride === 6) a[i + 4] += 40; }
      }
      arr.needsUpdate = true;
    }
    this.waterUniform.value = time;
    if (this.padTex) this.padTex.offset.y = (time * 1.6) % 1;
    for (const c of this.clouds.children) { c.position.x += dt * 4; if (c.position.x > 3400) c.position.x -= 6800; }
    // shadow camera follows the player
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 220);
    this.sun.target.position.copy(focus);
    this.skyMesh.position.copy(focus);
    if (this.cullTick++ % 8 === 0) {
      for (const c of this.cullables) {
        const d = Math.hypot(c.cx - focus.x, c.cz - focus.z) - c.r;
        c.obj.visible = d < c.maxDist && d >= c.minDist;
        if (c.shadowDist >= 0) c.obj.castShadow = d < c.shadowDist;
      }
    }
  }

  setGateState(passed: number) {
    for (const g of this.gates) {
      if (g.index < 0) continue;
      if (g.index < passed) g.banner.emissive.setHex(0x1e7a32);
      else if (g.index === passed) g.banner.emissive.setHex(0x3a3a10);
      else g.banner.emissive.setHex(0x000000);
    }
  }

  dispose() {
    this.group.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) { (x as THREE.MeshLambertMaterial).map?.dispose(); x.dispose(); }
    });
    this.sun.shadow.dispose(); // frees the shadow map
  }
}
