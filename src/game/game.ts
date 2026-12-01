// Game controller: owns the renderer, the current world, the player car, race flow,
// ghosts, replays and multiplayer presence.
import * as THREE from 'three';
import { portal, IS_CRAZYGAMES } from '../platform';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { World, TrackDef } from '../world/gen';
import { WorldView } from '../world/view';
import { BIOMES, BIOME_ORDER, Biome, SURFACES } from '../world/biomes';
import { RNG, hashString, clamp } from '../world/rng';
import { VehiclePhysics, EMPTY_INPUT, CarInput, TUNING, tuningFor } from '../vehicle/physics';
import { shopCar } from '../vehicle/shopCars';
import { buildCar, CarMeshes, disposeCar, WHEEL_POS, CarLook } from '../vehicle/carModel';
import { ChaseCamera } from './camera';
import { Input } from './input';
import { GameAudio } from './audio';
import { Particles, SkidMarks } from './effects';
import { Recorder, GhostCar, RunData, samplePose } from './ghost';
import { store, checkAchievements, Achievement, addXp, addCash } from './storage';
import { DriftScorer, medalFor, TUTORIAL_TIPS as KEY_TIPS, TUTORIAL_TIPS_TOUCH } from './features';
// phones get button names instead of keys in the CrazyGames build
const TUTORIAL_TIPS = IS_CRAZYGAMES && matchMedia('(pointer: coarse)').matches ? TUTORIAL_TIPS_TOUCH : KEY_TIPS;
import { levelOf } from './features';
import { net, hub, Multiplayer, RoomInfo } from './net';
import { nameTagTexture } from '../world/textures';
import { encodeTrack } from '../editor/tracks';
import { Rivals } from './rivals';
import { Showcase } from './showcase';
import { records } from './net';

export type Mode = 'daily' | 'past' | 'practice' | 'random' | 'custom' | 'multi' | 'track' | 'drift' | 'weekly' | 'tutorial' | 'testdrive';
export const TEST_DRIVE_SECONDS = 60;
export type State = 'loading' | 'menu' | 'garage' | 'ready' | 'countdown' | 'racing' | 'finished' | 'replay' | 'lobby' | 'editor' | 'showcase';

export const EPOCH = Date.UTC(2026, 10, 1); // daily #1 = 2026-11-01
export const todayKey = (offsetDays = 0) => new Date(Date.now() - offsetDays * 86400000).toISOString().slice(0, 10);
export const dailySeed = (date: string) => 'daily-' + date;
export const dailyNumber = (date: string) => Math.floor((Date.parse(date + 'T00:00:00Z') - EPOCH) / 86400000) + 1;
export const biomeForSeed = (seed: string): Biome => BIOMES[BIOME_ORDER[Math.floor(new RNG(hashString(seed)).next() * BIOME_ORDER.length)]];
export const fmtTime = (ms: number | null | undefined) => {
  if (ms == null || !isFinite(ms)) return '—';
  const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), x = Math.floor(ms % 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(x).padStart(3, '0')}`;
};

const PHYS_DT = 1 / 120;

class RemoteCar {
  meshes: CarMeshes;
  snaps: { t: number; p: THREE.Vector3; q: THREE.Quaternion }[] = [];
  progress = 0;
  constructor(public id: string, public name: string, look: CarLook, scene: THREE.Object3D) {
    this.meshes = buildCar(look);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTagTexture(name), depthTest: false, transparent: true }));
    sp.scale.set(2.8, 0.7, 1); sp.position.y = 2.3; sp.renderOrder = 10;
    this.meshes.root.add(sp);
    // other players are slightly see-through and never collide
    for (const m of this.meshes.allMats) { (m as THREE.MeshLambertMaterial).transparent = true; (m as THREE.MeshLambertMaterial).opacity = 0.75; }
    scene.add(this.meshes.root);
  }
  push(p: number[], q: number[]) {
    this.snaps.push({ t: performance.now(), p: new THREE.Vector3(p[0], p[1], p[2]), q: new THREE.Quaternion(q[0], q[1], q[2], q[3]) });
    if (this.snaps.length > 30) this.snaps.shift();
  }
  update() {
    const rt = performance.now() - 130;
    const s = this.snaps;
    if (!s.length) return;
    let i = s.length - 1;
    while (i > 0 && s[i - 1].t > rt) i--;
    const a = s[Math.max(0, i - 1)], b = s[i];
    const f = b.t === a.t ? 1 : clamp((rt - a.t) / (b.t - a.t), 0, 1.5);
    this.meshes.root.position.lerpVectors(a.p, b.p, f);
    this.meshes.root.quaternion.slerpQuaternions(a.q, b.q, Math.min(1, f));
    for (const sp of this.meshes.spinners) sp.rotation.x += 0.3;
    this.meshes.anim(performance.now() / 1000);
  }
  dispose(scene: THREE.Object3D) {
    scene.remove(this.meshes.root);
    this.meshes.root.traverse(o => { const s = o as THREE.Sprite; if (s.isSprite) { s.material.map?.dispose(); s.material.dispose(); } });
    disposeCar(this.meshes);
  }
}

export interface UIHooks {
  state(s: State): void;
  loading(text: string, pct: number): void;
  finished(info: FinishInfo): void;
  toast(title: string, sub?: string): void;
  delta(ms: number | null): void;
  room(r: RoomInfo | null): void;
  mpFinish(name: string, time: number): void;
  hint(text: string | null): void;
  testDriveOver(): void;
  cash(amount: number, why: string): void;
  driftEvent(e: { kind: 'bank' | 'lost' | 'combo'; value: number }): void;
  chat(name: string, text: string, emote?: boolean): void;
  /** the record holder of the track being raced changed (or was just loaded) */
  record(r: { name: string; time: number; id: string } | null): void;
}

export interface FinishInfo {
  time: number; pb: number | null; newPB: boolean; rank: number | null; total: number; wr: number | null; submitted: boolean;
  wrName?: string | null;
  cash: { finish: number; medal: number; drift: number; place?: number };
  /** finishing position against the AI rivals (CrazyGames build) */
  place?: number | null; field?: number;
  medal: number; medals: { author: number; gold: number; silver: number; bronze: number }; xp: number; levelUp: number;
  drift: { score: number; rank: number | null; total: number; best: number | null; pb: number } | null;
}

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(70, 1, 0.3, 14000);
  chase!: ChaseCamera;
  input = new Input();
  audio = new GameAudio();
  particles!: Particles;
  skids!: SkidMarks;
  world: World | null = null;
  view: WorldView | null = null;
  phys!: VehiclePhysics;
  car: CarMeshes | null = null;
  mode: Mode = 'daily';
  seed = '';
  label = '';
  state: State = 'loading';
  paused = false;
  raceTime = 0;
  cpIndex = 0;
  splits: number[] = [];
  recorder = new Recorder();
  ghost: GhostCar | null = null;
  ghostRun: RunData | null = null;
  ghostVisible = store.settings.showGhost;
  customGhost: { seed: string; id: string; ghostSeed?: string } | null = null;
  drift = new DriftScorer();
  /** money earned from drifts this run (capped) */
  private driftCash = 0;
  /** a car being tried out from the shop (mode 'testdrive') */
  testLook: CarLook | null = null;
  testLeft = 0;
  /** top-100 record replay (null when not showing one) */
  showcase: Showcase | null = null;
  /** lock the canvas to an aspect ratio (9:16 for phone videos), centred in the window */
  aspectLock: number | null = null;

  /** Load a track and replay its top runs together from above, following the record. */
  async startShowcase(seed: string, mode: Mode, label: string, opts: { vertical?: boolean; n?: number; speed?: number; track?: TrackDef } = {}) {
    const runs = await records.topGhosts(seed, opts.n ?? 100);
    if (!runs.length) throw new Error('No replays on this track yet');
    await this.load(seed, mode, label, 'showcase', opts.track);
    this.car!.root.visible = false;
    this.clearGhost();
    this.rivals?.dispose(); this.rivals = null;
    this.showcase = new Showcase(this.world!, this.scene, this.camera, runs, { title: label, vertical: !!opts.vertical, speed: opts.speed ?? 1 }, () => this.ui.toast('Press Esc to leave the replay'));
    this.aspectLock = this.showcase.aspect;
    this.resize();
  }

  exitShowcase() {
    this.showcase?.dispose(); this.showcase = null;
    this.aspectLock = null;
    this.resize();
    if (this.car) this.car.root.visible = true;
  }

  /** who holds the record on the track being raced (null = nobody yet / not a timed mode) */
  record: { name: string; time: number; id: string } | null = null;
  get hasRecords() { return !['drift', 'multi', 'testdrive', 'tutorial'].includes(this.mode); }
  /** Look up the record holder in the background and tell the UI. */
  fetchRecord() {
    const seed = this.recSeed;
    this.record = null;
    this.ui?.record(null);
    if (!this.hasRecords) return;
    net.leaderboard(seed).then(b => {
      if (seed !== this.recSeed) return; // moved on to another track meanwhile
      const top = b.entries[0];
      this.record = top ? { name: top.name, time: top.time, id: top.id } : null;
      this.ui.record(this.record);
    }).catch(() => { /* offline */ });
  }
  /** AI rivals (CrazyGames build, single-player races) */
  rivals: Rivals | null = null;
  get rivalsOn() { return IS_CRAZYGAMES && ['daily', 'past', 'practice', 'random', 'weekly', 'track', 'custom'].includes(this.mode); }
  /** start a single-player race with a 3-2-1 countdown (used when racing rivals) */
  startCountdown() { this.countdownAt = performance.now() + 3200; this.lastCount = -1; this.setState('countdown'); }

  private payDrift(points: number) {
    if (this.mode === 'testdrive') return;
    const pay = Math.min(500 - this.driftCash, Math.floor(points / 20));
    if (pay <= 0) return;
    this.driftCash += pay;
    addCash(pay);
    this.ui.cash(pay, 'Drift');
  }
  /** coins collected on this map (permanent, by map seed) */
  coinsGot = new Set<number>();
  hubTrackId: string | null = null;
  photoHooks: { active: boolean; update(dt: number): void } | null = null;
  private headlight = new THREE.SpotLight(0xfff2cc, 0, 95, 0.55, 0.6, 1.2);
  private frameImpact = 0;
  /** leaderboard / records key: drift runs and each car class race on separate boards */
  get recSeed() {
    return this.mode === 'drift' ? 'drift:' + this.seed : this.seed;
  }
  /** the custom track being driven (mode 'track') */
  currentTrack: TrackDef | null = null;
  /** track builder hooks, set by the editor */
  editorHooks: { update(dt: number): void; focus(): THREE.Vector3 } | null = null;
  lastRun: RunData | null = null;
  remotes = new Map<string, RemoteCar>();
  mp = new Multiplayer();
  ui!: UIHooks;
  private prevPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private acc = 0;
  private lastFrame = performance.now();
  private time = 0;
  private prevA = -1;
  countdownAt = 0;
  private lastCount = -1;
  private usedShortcut = false;
  private impactCount = 0;
  replay: { car: GhostCar; t: number; speed: number; cinematic: boolean; prev: THREE.Vector3; vel: number } | null = null;
  minimapBase: HTMLCanvasElement | null = null;
  private fps = 60;
  /** dynamic resolution: scales the pixel ratio down when frames get slow */
  private resScale = 1;
  private frameMsAvg = 16;
  private resTimer = 0;
  private resHold = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.applyQuality();
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.particles = new Particles(this.scene);
    this.scene.add(this.headlight, this.headlight.target);
    // soft studio reflections for the shop cars' paint, glass and chrome (the world itself is unaffected)
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
    pm.dispose();
    this.skids = new SkidMarks(this.scene);
    this.input.on('recover', () => this.recover());
    this.input.on('restart', () => { if (this.mode !== 'multi' || this.mp.room?.state !== 'racing') this.restart(); });
    this.input.on('camera', () => { if (this.state === 'replay' && this.replay) this.replay.cinematic = !this.replay.cinematic; else this.chase?.cycle(); });
    this.input.on('ghosts', () => this.toggleGhost());
    this.setupMultiplayer();
    requestAnimationFrame(() => this.frame());
    // fallback ticker: some embedded/background views pause rAF while still visible
    setInterval(() => { if (!document.hidden && performance.now() - this.lastFrame > 250) this.frame(true); }, 50);
  }

  applyQuality() {
    const q = store.settings.quality;
    const cap = q === 'high' ? 1.5 : q === 'medium' ? 1.1 : 0.85;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, cap) * this.resScale);
    this.renderer.shadowMap.enabled = q !== 'low';
  }

  resize() {
    const h = window.innerHeight;
    const w = this.aspectLock ? Math.min(window.innerWidth, Math.round(h * this.aspectLock)) : window.innerWidth;
    const cv = this.renderer.domElement;
    cv.style.width = this.aspectLock ? w + 'px' : '';
    cv.style.left = this.aspectLock ? Math.round((window.innerWidth - w) / 2) + 'px' : '';
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ loading
  async load(seed: string, mode: Mode, label: string, then: State = 'ready', track?: TrackDef) {
    this.setState('loading');
    this.ui.loading('Raising mountains…', 10);
    await new Promise(r => setTimeout(r, 30));
    this.disposeWorld();
    const world = new World({ seed, track, hard: mode === 'weekly', weather: store.settings.weather === 'clear' ? 'clear' : undefined });
    this.ui.loading(`Growing ${world.biome.name.toLowerCase()}…`, 45);
    await new Promise(r => setTimeout(r, 20));
    const view = new WorldView(world, store.settings.quality);
    this.ui.loading('Paving roads…', 85);
    await new Promise(r => setTimeout(r, 20));
    this.world = world; this.view = view;
    this.seed = seed; this.mode = mode; this.label = label;
    this.currentTrack = track ?? null;
    if (mode !== 'testdrive') this.testLook = null;
    this.testLeft = TEST_DRIVE_SECONDS;
    if (this.car) this.car.root.visible = true;
    this.scene.add(view.group);
    this.scene.fog = new THREE.Fog(view.pal.fog, view.pal.fogNear, view.pal.fogFar);
    this.scene.background = new THREE.Color(view.pal.fog);
    this.scene.environmentIntensity = view.pal.night ? 0.18 : world.weather === 'sunset' ? 0.4 : 0.55;
    this.phys = new VehiclePhysics(world, view.colliders, this.carTuning());
    this.audio.setEngine(this.carSpec().sound);
    this.coinsGot = new Set(store.profile.coins[seed] ?? []);
    view.coinMeshes.forEach((m, i) => (m.visible = !this.coinsGot.has(i)));
    this.chase = new ChaseCamera(this.camera, world);
    this.chase.baseFov = store.settings.fov;
    this.rebuildCar();
    this.buildMinimap();
    this.spawnAtStart();
    await this.loadGhost();
    if (!store.profile.stats.biomes.includes(world.biome.id)) { /* recorded on finish */ }
    this.ui.loading('Warming up…', 95);
    try { await Promise.race([this.renderer.compileAsync(this.scene, this.camera), new Promise(r => setTimeout(r, 3000))]); } catch { /* compiled on first use instead */ }
    this.fetchRecord();
    this.ui.loading('Ready!', 100);
    if (then === 'ready' && this.rivals) this.startCountdown(); else this.setState(then);
  }

  /** Terrain (and the road, if the track has points) for the track builder — no car, no race. */
  async loadEditorWorld(def: TrackDef) {
    this.setState('loading');
    this.ui.loading('Shaping terrain…', 30);
    await new Promise(r => setTimeout(r, 30));
    this.disposeWorld();
    const world = new World({ seed: 'editor', track: def });
    const view = new WorldView(world, store.settings.quality);
    view.setCloudsVisible(false); // clouds would sit between the overhead camera and the ground
    this.world = world; this.view = view;
    this.mode = 'track'; this.label = def.name; this.currentTrack = def;
    this.scene.add(view.group);
    this.scene.fog = new THREE.Fog(world.biome.fog, 1800, 7000); // see the whole map from above
    this.scene.background = new THREE.Color(world.biome.fog);
    this.phys = new VehiclePhysics(world, view.colliders);
    this.chase = new ChaseCamera(this.camera, world);
    if (!this.car) this.rebuildCar();
    this.car!.root.visible = false;
    this.clearGhost();
    this.setState('editor');
  }

  private disposeWorld() {
    if (this.view) { this.scene.remove(this.view.group); this.view.dispose(); }
    this.view = null; this.world = null;
    this.clearGhost();
    this.rivals?.dispose(); this.rivals = null;
    if (this.showcase) this.exitShowcase();
    this.particles?.clear(); this.skids?.clear();
    if (this.replay) { this.replay.car.dispose(this.scene); this.replay = null; }
  }

  /** the car being driven right now (a shop test drive, or the player's own) */
  carSpec() { return shopCar(this.mode === 'testdrive' && this.testLook ? this.testLook.body : store.profile.look.body) ?? shopCar('pip')!; }
  /** custom admin stats on the car being driven (only on this player's own save) */
  get customStats() { return store.profile.adminStats?.[this.carSpec().id] ?? null; }
  carTuning() { const c = this.carSpec(); return tuningFor(this.customStats ?? c.stats, c.tune); }

  /** preview: show a look (e.g. in the shop) without wearing it */
  rebuildCar(preview?: CarLook) {
    if (this.car) { this.scene.remove(this.car.root); disposeCar(this.car); }
    this.car = buildCar(preview ?? ((this.mode === 'testdrive' && this.testLook) || store.profile.look));
    this.scene.add(this.car.root);
    if (!preview) {
      this.mp.send({ t: 'look', look: store.profile.look, name: store.profile.name });
      // a different car drives differently
      this.phys?.setTuning(this.carTuning());
      this.audio.setEngine(this.carSpec().sound);
    }
  }

  async loadGhost() {
    this.clearGhost();
    const s = store.settings;
    let run: RunData | null = null;
    let label = '';
    if (this.mode === 'multi' || this.mode === 'drift' || this.mode === 'testdrive') return;
    if (this.customGhost && this.customGhost.seed === this.seed) {
      run = await net.ghost(this.customGhost.ghostSeed ?? this.recSeed, this.customGhost.id);
      label = run ? run.name : '';
    } else if (s.ghostTarget === 'pb') {
      run = store.ghost(this.recSeed); label = 'Personal best';
    } else if (s.ghostTarget === 'wr') {
      const b = await net.leaderboard(this.recSeed);
      const top = b.entries[0];
      if (top) { run = await net.ghost(this.recSeed, top.id); label = 'Record · ' + top.name; }
      if (!run) { run = store.ghost(this.recSeed); label = 'Personal best'; }
    }
    if (run && run.frames?.length) {
      this.ghostRun = run;
      this.ghost = new GhostCar(run, this.scene, label.startsWith('Personal') ? 0x9fd8ff : 0xffd36b, label);
      this.ghost.setVisible(this.ghostVisible);
    }
  }

  clearGhost() {
    if (this.ghost) this.ghost.dispose(this.scene);
    this.ghost = null; this.ghostRun = null;
  }

  toggleGhost() {
    this.ghostVisible = !this.ghostVisible;
    store.settings.showGhost = this.ghostVisible; store.saveSettings();
    this.ghost?.setVisible(this.ghostVisible);
    this.ui.toast(this.ghostVisible ? 'Ghost on' : 'Ghost off');
  }

  // ------------------------------------------------------------------ spawning & race flow
  private startPose(index = 6) {
    const s = this.world!.roads[0].samples[index];
    return { x: s.x, y: s.y + 1.0, z: s.z, heading: Math.atan2(s.tx, s.tz) };
  }

  spawnAtStart() {
    const p = this.startPose();
    this.phys.reset(p.x, p.y, p.z, p.heading);
    // let it settle onto its wheels, so it never hovers in the menu, garage or shop
    for (let i = 0; i < 150; i++) this.phys.step({ ...EMPTY_INPUT, handbrake: true }, PHYS_DT);
    this.phys.vel.set(0, 0, 0); this.phys.angVel.set(0, 0, 0); this.phys.airTime = 0;
    this.prevPos.copy(this.phys.pos); this.prevQuat.copy(this.phys.quat);
    this.raceTime = 0; this.cpIndex = 0; this.splits = []; this.prevA = -1;
    this.recorder.reset();
    this.usedShortcut = false; this.impactCount = 0;
    this.phys.stats = { driftDistance: 0, maxAir: 0, boosts: 0 };
    this.phys.boost = 0.5;
    this.drift.reset();
    this.driftCash = 0;
    this.ui?.hint(this.mode === 'tutorial' ? TUTORIAL_TIPS[0] : null);
    this.view?.setGateState(0);
    this.chase?.snap();
    this.skids.clear(); this.particles.clear();
    this.rivals?.dispose(); this.rivals = null;
    if (this.rivalsOn && this.world) {
      const rideH = this.phys.pos.y - this.world.roads[0].samples[6].y;
      this.rivals = new Rivals(this.world, this.scene, rideH, 6);
    }
  }

  restart() {
    if (!this.world) return;
    if (this.state === 'replay') this.exitReplay();
    if (this.mode === 'multi') { this.spawnAtStart(); this.setState('lobby'); return; }
    this.spawnAtStart();
    if (this.rivals) this.startCountdown(); else this.setState('ready');
  }

  recover() {
    if (!this.world || !['ready', 'racing', 'lobby'].includes(this.state)) return;
    const main = this.world.roads[0];
    let idx: number;
    if (this.phys.needsRecover || this.state === 'lobby') {
      // nearest main-road point, but never beyond the next checkpoint
      let bd = Infinity;
      idx = 6;
      main.samples.forEach((q, i) => { const d = Math.hypot(q.x - this.phys.pos.x, q.z - this.phys.pos.z); if (d < bd) { bd = d; idx = i; } });
      const limit = this.world.checkpoints[this.cpIndex]?.sampleIndex ?? main.samples.length - 1;
      idx = clamp(idx, 6, limit - 3);
    } else {
      idx = this.cpIndex > 0 ? this.world.checkpoints[this.cpIndex - 1].sampleIndex + 2 : 6;
    }
    const p = this.startPose(idx);
    this.phys.reset(p.x, p.y + 0.4, p.z, p.heading);
    this.prevPos.copy(this.phys.pos); this.prevQuat.copy(this.phys.quat);
    this.prevA = -1;
    this.chase.snap();
  }

  setState(s: State) {
    this.state = s;
    this.input.enabled = ['ready', 'racing', 'lobby'].includes(s);
    if (s === 'menu' || s === 'garage') this.paused = false;
    this.ui?.state(s);
  }

  setPaused(p: boolean) {
    // a solo countdown starts again after a pause, so it never jumps straight to GO
    if (!p && this.paused && this.state === 'countdown' && this.mode !== 'multi') this.countdownAt = performance.now() + 3200;
    this.paused = p;
  }

  private beginRace() {
    this.setState('racing');
    this.rivals?.start();
    if (this.mode === 'testdrive') return;
    if (this.mode === 'track' && this.hubTrackId) hub.played(this.hubTrackId);
    store.profile.stats.races++;
    store.saveProfile();
  }

  private passCheckpoint() {
    const w = this.world!;
    this.splits.push(this.raceTime);
    const last = this.cpIndex === w.checkpoints.length - 1;
    // ghost split delta
    let delta: number | null = null;
    if (this.ghostRun && this.ghostRun.splits[this.cpIndex] != null) delta = this.raceTime - this.ghostRun.splits[this.cpIndex];
    else { const rec = store.record(this.recSeed); if (rec && rec.splits[this.cpIndex] != null) delta = this.raceTime - rec.splits[this.cpIndex]; }
    this.ui.delta(delta);
    this.cpIndex++;
    this.view!.setGateState(this.cpIndex);
    if (this.mode === 'tutorial') this.ui.hint(TUTORIAL_TIPS[Math.min(this.cpIndex, TUTORIAL_TIPS.length - 1)]);
    this.prevA = -1;
    if (last) this.finish();
    else this.audio.checkpoint();
  }

  private async finish() {
    if (this.mode === 'testdrive') { this.ui.testDriveOver(); return; } // a try-out: no records, cash or XP
    const time = Math.round(this.raceTime);
    const key = this.recSeed;
    this.audio.finish();
    this.recorder.push(this.raceTime / 1000, this.phys.pos, this.phys.quat, this.phys.steer, 0, true);
    const run: RunData = { seed: key, time, frames: this.recorder.frames.slice(), splits: this.splits.slice(), look: { ...store.profile.look }, name: store.profile.name, date: new Date().toISOString() };
    this.lastRun = run;
    this.setState('finished');
    this.ui.hint(null);
    // stats & achievements
    const p = store.profile, st = p.stats;
    st.finishes++;
    if (this.mode === 'daily' || this.mode === 'past') { if (!st.dailies.includes(this.seed)) st.dailies.push(this.seed); }
    if (this.mode === 'weekly' && !p.weeklies.includes(this.seed)) p.weeklies.push(this.seed);
    if (this.mode === 'tutorial') p.tutorialDone = true;
    if (!st.biomes.includes(this.world!.biome.id)) st.biomes.push(this.world!.biome.id);
    st.driftDistance += this.phys.stats.driftDistance;
    st.maxAir = Math.max(st.maxAir, this.phys.stats.maxAir);
    st.boosts += this.phys.stats.boosts;
    if (this.usedShortcut) st.shortcuts++;
    st.crashes += this.impactCount;
    if (this.ghostRun && time < this.ghostRun.time) st.ghostsBeaten++;
    if (this.mode === 'multi') { st.multiFinishes++; this.mp.finish(time); }

    // medals
    const medals = this.world!.medalTimes();
    const medal = this.mode === 'drift' || this.mode === 'multi' ? 0 : medalFor(time, medals);
    if (medal > (p.medals[key] ?? 0)) p.medals[key] = medal;

    // money: the last drift chain, the finish (longer maps pay more) and the medal
    this.drift.lastEvent = null;
    this.drift.bank();
    const lastDrift = this.drift.lastEvent as { value: number } | null;
    if (lastDrift) this.payDrift(lastDrift.value);
    const cash = { finish: Math.round(60 + this.world!.roads[0].length / 12), medal: [0, 50, 100, 200, 350][medal], drift: this.driftCash };
    if (this.mode === 'daily' || this.mode === 'past') cash.finish += 75;
    if (this.mode === 'weekly') cash.finish += 200;
    const place = this.rivals ? this.rivals.position(time) : null;
    const field = this.rivals?.field;
    if (place) (cash as FinishInfo['cash']).place = [0, 150, 75, 30, 0][place] ?? 0;
    addCash(cash.finish + cash.medal + ((cash as FinishInfo['cash']).place ?? 0));

    // drift score
    let drift: FinishInfo['drift'] = null;
    if (this.mode === 'drift') {
      const score = this.drift.score;
      p.bestDrift = Math.max(p.bestDrift, score);
      const prevBest = store.record(key)?.best ?? 0;
      if (score > prevBest && !this.customStats) store.setRecord(key, { best: score, splits: [], date: run.date! });
      const res = this.customStats ? { rank: null, total: 0, best: null } : await hub.submitScore(key, score);
      drift = { score, rank: res.rank, total: res.total, best: res.best, pb: Math.max(prevBest, score) };
    }

    // XP
    let xp = 100 + medal * 40;
    if (this.mode === 'daily' || this.mode === 'past') xp += 150;
    if (this.mode === 'weekly') xp += 300;
    if (this.mode === 'tutorial') xp += 200;
    if (place === 1) xp += 100;
    if (drift) xp += Math.min(600, drift.score / 80);
    store.saveProfile();
    const levelUp = addXp(xp);
    for (const a of checkAchievements()) this.ui.toast('' + a.name, a.desc + ' — new garage item unlocked!');
    if (levelUp > 0) this.ui.toast(`Level ${levelOf(p.xp)}!`, 'New cosmetics may be unlocked in the Garage');

    if (drift) { this.ui.finished({ time, pb: null, newPB: drift.score >= drift.pb, rank: drift.rank, total: drift.total, wr: null, submitted: true, cash, medal, medals, xp, levelUp, drift }); return; }

    const custom = !!this.customStats;
    if (custom) this.ui.toast('Custom admin stats', 'This time is not saved or submitted to the leaderboard');
    const rec = store.record(key);
    const newPB = !custom && (!rec || time < rec.best);
    if (newPB) {
      store.setRecord(key, { best: time, splits: run.splits, date: run.date! });
      store.setGhost(key, run);
    }
    const pb = newPB ? time : rec?.best ?? time;
    let rank: number | null = null, total = 0, wr: number | null = null, submitted = false;
    if (this.mode !== 'practice' && this.mode !== 'tutorial' && !custom) {
      const res = await net.submit(newPB ? run : { ...run, time: pb, frames: store.ghost(key)?.frames ?? run.frames, splits: rec?.splits ?? run.splits });
      rank = res.rank; total = res.total; wr = res.wr; submitted = true;
      if (res.wr != null && res.wrName) { this.record = { name: res.wrName, time: res.wr, id: rank === 1 ? store.profile.id : this.record?.id ?? '' }; this.ui.record(this.record); }
    }
    this.ui.finished({ time, pb, newPB, rank, total, wr, wrName: this.record?.name ?? null, submitted, cash, medal, medals, xp, levelUp, drift: null, place, field });
  }

  /** Link that loads this map with my ghost to beat. */
  duelLink(): string {
    const q: Record<string, string> = { duel: this.recSeed, id: store.profile.id, map: this.seed, mode: this.mode };
    if (this.currentTrack) q.track = encodeTrack(this.currentTrack);
    return portal.link(q);
  }

  // ------------------------------------------------------------------ replay
  startReplay() {
    if (!this.lastRun) return;
    if (this.replay) this.replay.car.dispose(this.scene);
    const car = new GhostCar(this.lastRun, this.scene, 0xffffff, '', true);
    this.replay = { car, t: 0, speed: 1, cinematic: false, prev: new THREE.Vector3(), vel: 0 };
    if (this.car) this.car.root.visible = false;
    this.ghost?.setVisible(false);
    this.chase.snap();
    this.setState('replay');
  }
  exitReplay() {
    if (this.replay) { this.replay.car.dispose(this.scene); this.replay = null; }
    if (this.car) this.car.root.visible = true;
    this.ghost?.setVisible(this.ghostVisible);
  }

  // ------------------------------------------------------------------ multiplayer
  private startAtLocal = 0;
  private setupMultiplayer() {
    this.mp.on('room', async (m: { room: RoomInfo; now?: number }) => {
      const r = m.room;
      this.ui.room(r);
      // remove remotes no longer present
      for (const [id, rc] of this.remotes) if (!r.players.some(p => p.id === id)) { rc.dispose(this.scene); this.remotes.delete(id); }
      if (this.seed !== r.seed || this.mode !== 'multi') {
        await this.load(r.seed, 'multi', 'Room ' + r.code, 'lobby');
      }
      if (r.state === 'countdown' && this.state !== 'countdown') {
        const serverNow = m.now ?? Date.now();
        this.startAtLocal = performance.now() + (r.startAt - serverNow);
        this.spawnAtStart();
        this.countdownAt = this.startAtLocal;
        this.lastCount = -1;
        this.setState('countdown');
      } else if (r.state === 'lobby' && this.state === 'finished') {
        // host may start again
      }
    });
    this.mp.on('pose', (m: { id: string; p: number[]; q: number[]; pr: number }) => {
      if (!this.mp.room) return;
      let rc = this.remotes.get(m.id);
      if (!rc) {
        const pl = this.mp.room.players.find(p => p.id === m.id);
        if (!pl) return;
        rc = new RemoteCar(m.id, pl.name, pl.look ?? store.profile.look, this.scene);
        this.remotes.set(m.id, rc);
      }
      rc.push(m.p, m.q);
      rc.progress = m.pr;
    });
    this.mp.on('left', (m: { id: string }) => { const rc = this.remotes.get(m.id); if (rc) { rc.dispose(this.scene); this.remotes.delete(m.id); } });
    this.mp.on('finish', (m: { name: string; time: number }) => this.ui.mpFinish(m.name, m.time));
    this.mp.on('error', (m: { message: string }) => this.ui.toast('Multiplayer', m.message));
    this.mp.on('chat', (m: { name: string; text: string }) => this.ui.chat(m.name, m.text));
    this.mp.on('emote', (m: { name: string; e: string }) => { this.ui.chat(m.name, m.e, true); this.audio.emote(); });
    this.mp.on('disconnect', () => { if (this.mode === 'multi') { this.ui.toast('Disconnected from server'); this.ui.room(null); } this.clearRemotes(); });
  }
  clearRemotes() { for (const rc of this.remotes.values()) rc.dispose(this.scene); this.remotes.clear(); }

  // ------------------------------------------------------------------ main loop
  private adaptResolution(dt: number) {
    if (!store.settings.dynamicRes) { if (this.resScale !== 1) { this.resScale = 1; this.applyQuality(); this.resize(); } return; }
    this.frameMsAvg += (dt * 1000 - this.frameMsAvg) * 0.05;
    this.resTimer += dt;
    if (this.resTimer < 1.5) return;
    this.resTimer = 0;
    this.resHold -= 1.5;
    let next = this.resScale;
    if (this.frameMsAvg > 21 && next > 0.55) { next = Math.max(0.55, next - 0.15); this.resHold = 45; }
    else if (this.frameMsAvg < 13 && next < 1 && this.resHold <= 0) { next = Math.min(1, next + 0.1); this.resHold = 20; }
    if (next !== this.resScale) { this.resScale = next; this.frameMsAvg = 16; this.applyQuality(); this.resize(); }
  }

  private frame(fallback = false) {
    if (!fallback) requestAnimationFrame(() => this.frame());
    const now = performance.now();
    let dt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    if (dt > 0.1) dt = 0.1;
    this.fps = this.fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05;
    if (!fallback) this.adaptResolution(dt);
    this.time += dt;
    if (!this.world || !this.view || !this.car) { this.renderer.render(this.scene, this.camera); return; }
    if (this.paused && this.photoHooks?.active) { this.photoHooks.update(dt); this.view.update(dt, this.time, this.car.root.position); this.renderer.render(this.scene, this.camera); this.audio.update(0, 0, 0, 0, false, false, false); return; }
    if (this.paused) { this.renderer.render(this.scene, this.camera); this.audio.update(0, 0, 0, 0, false, false, false); return; }
    if (this.state === 'editor' && this.editorHooks) {
      this.editorHooks.update(dt);
      this.view.update(dt, this.time, this.editorHooks.focus());
      this.audio.update(0, 0, 0, 0, false, false, false);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.state === 'showcase') {
      if (this.showcase) { this.showcase.update(dt); this.view.update(dt, this.time, this.showcase.focus); }
      this.audio.update(0, 0, 0, 0, false, false, false);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const st = this.state;
    const driving = st === 'ready' || st === 'racing' || st === 'lobby' || st === 'countdown' || st === 'finished';
    if (driving) {
      let input: CarInput = this.input.read();
      if (st === 'countdown') {
        input = { ...EMPTY_INPUT, handbrake: true };
        const remain = (this.countdownAt - now) / 1000;
        const c = Math.ceil(remain);
        if (c !== this.lastCount && c >= 0) { this.lastCount = c; if (c > 0 && c <= 3) this.audio.countdown(false); }
        if (remain <= 0) { this.audio.countdown(true); this.raceTime = 0; this.beginRace(); }
      }
      if (st === 'finished') input = { ...EMPTY_INPUT, brake: 0.4 };
      if (st === 'ready' && this.input.anyDriveInput && this.mode !== 'multi') this.beginRace();
      this.acc += dt;
      let steps = 0;
      while (this.acc >= PHYS_DT && steps < 12) {
        this.prevPos.copy(this.phys.pos); this.prevQuat.copy(this.phys.quat);
        this.phys.step(input, PHYS_DT);
        this.acc -= PHYS_DT; steps++;
        if (this.state === 'racing') {
          this.raceTime += PHYS_DT * 1000;
          this.recorder.push(this.raceTime / 1000, this.phys.pos, this.phys.quat, this.phys.steer, PHYS_DT);
          this.drift.update(PHYS_DT, this.phys, this.phys.events.impact);
          const de = this.drift.lastEvent;
          if (de) {
            if (de.kind === 'bank') this.payDrift(de.value);
            if (this.mode === 'drift') this.ui.driftEvent(de);
          }
          this.checkCheckpoint();
          if (this.state !== 'racing') break;
        }
        this.handleEvents();
      }
      if (this.rivals) {
        const bump = this.rivals.update(dt, this.raceTime, this.state === 'racing' || this.state === 'finished', { pos: this.phys.pos, vel: this.phys.vel, speed: this.phys.speed });
        if (bump > 0.15) { this.audio.impact(Math.min(1, bump)); this.chase.addShake(Math.min(0.8, bump)); }
      }
      if (this.phys.needsRecover) { this.recover(); this.ui.toast('Back on the road'); }
      if (this.mode !== 'testdrive') this.checkCoins();
      else if (this.state === 'racing' || this.state === 'ready') {
        const before = Math.ceil(this.testLeft);
        this.testLeft -= dt;
        if (Math.ceil(this.testLeft) !== before) this.ui.hint(this.testLeft > 0 ? `Test drive · ${Math.ceil(this.testLeft)} s left · Esc to stop` : null);
        if (this.testLeft <= 0) this.ui.testDriveOver();
      }
      if (this.state === 'racing' && this.mode !== 'multi') {
        const nr = this.world.nearestRoad(this.phys.pos.x, this.phys.pos.z, 10);
        if (nr.found && nr.road > 0 && nr.dist < nr.w) this.usedShortcut = true;
      }
    }

    if (this.acc > PHYS_DT) this.acc = this.acc % PHYS_DT;

    // headlights at night / in fog
    {
      const wthr = this.world.weather;
      const f = this.phys.forward(new THREE.Vector3());
      this.headlight.position.copy(this.phys.pos).addScaledVector(f, 2.2).add(new THREE.Vector3(0, 0.6, 0));
      this.headlight.target.position.copy(this.phys.pos).addScaledVector(f, 28);
      this.headlight.intensity = wthr === 'night' ? 140 : wthr === 'fog' || wthr === 'rain' ? 40 : 0;
    }

    // interpolate render pose
    const alpha = Math.min(1, this.acc / PHYS_DT);
    const rp = new THREE.Vector3().lerpVectors(this.prevPos, this.phys.pos, alpha);
    const rq = new THREE.Quaternion().slerpQuaternions(this.prevQuat, this.phys.quat, alpha);
    this.car.root.position.copy(rp);
    this.car.root.quaternion.copy(rq);
    this.updateWheels(dt);
    this.car.anim(this.time);

    // ghost
    if (this.ghost) {
      const gt = st === 'racing' || st === 'finished' ? this.raceTime / 1000 : 0;
      this.ghost.update(gt);
      this.ghost.setVisible(this.ghostVisible && !this.rivals && st !== 'replay' && st !== 'menu' && st !== 'garage');
    }
    for (const rc of this.remotes.values()) rc.update();

    // camera (in the garage and shop, slide the view so the side panel doesn't cover the car)
    const vw = window.innerWidth, vh = window.innerHeight;
    if (st === 'garage' && vw > 700) this.camera.setViewOffset(vw, vh, Math.min(260, vw * 0.27), 0, vw, vh);
    else if (st === 'menu' && vw > 700) this.camera.setViewOffset(vw, vh, -Math.min(300, vw * 0.2), vh * 0.04, vw, vh);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
    if (st === 'menu') {
      this.chase.orbit(dt, new THREE.Vector3(rp.x, rp.y + 0.8, rp.z), this.time, 9, 2.5);
    } else if (st === 'garage') {
      this.chase.orbit(dt, new THREE.Vector3(rp.x, rp.y + 0.6, rp.z), this.time * 1.6, 7.2, 1.9);
    } else if (st === 'replay' && this.replay) {
      this.updateReplay(dt);
    } else {
      this.chase.update(dt, rp, rq, this.phys.vel, this.phys.groundedCount > 0, this.phys.boosting);
    }

    if (this.ghost) this.ghost.fadeFor(this.camera.position);
    if (this.rivals) { this.rivals.setVisible(st !== 'replay' && st !== 'menu' && st !== 'garage'); this.rivals.fadeTags(this.camera.position); }

    // effects + audio
    this.updateEffects(dt);
    const active = driving || st === 'replay';
    const offroad = this.phys.groundedCount ? 1 - SURFACES[this.phys.surface].grip * (this.phys.surface === 'asphalt' ? 1 : 0.8) : 0;
    const inp = this.input.read();
    this.audio.update(st === 'replay' ? 20 : this.phys.speed, st === 'replay' ? 0.5 : inp.throttle, this.phys.wheels.reduce((a, w) => Math.max(a, w.grounded ? w.slip : 0), 0), offroad, this.phys.groundedCount === 0, this.phys.boosting, active);

    // multiplayer pose broadcast
    if (this.mode === 'multi' && this.mp.room) {
      const p = this.phys.pos, q = this.phys.quat, v = this.phys.vel;
      this.mp.pose(dt, [p.x, p.y, p.z].map(n => +n.toFixed(2)), [q.x, q.y, q.z, q.w].map(n => +n.toFixed(4)), [v.x, v.y, v.z].map(n => +n.toFixed(2)), this.cpIndex + Math.max(0, this.world.progress(p.x, p.z)));
    }

    this.view.update(dt, this.time, rp);
    this.renderer.render(this.scene, this.camera);
  }

  private checkCoins() {
    const v = this.view!, w = this.world!;
    for (let i = 0; i < w.coins.length; i++) {
      if (this.coinsGot.has(i)) continue;
      const c = w.coins[i];
      if (Math.hypot(this.phys.pos.x - c.x, this.phys.pos.z - c.z) < 2.8 && Math.abs(this.phys.pos.y - c.y) < 3.2) {
        this.coinsGot.add(i);
        v.coinMeshes[i].visible = false;
        store.profile.coins[this.seed] = [...this.coinsGot];
        this.audio.coin();
        addXp(20);
        addCash(25);
        this.ui.cash(25, 'Coin');
        this.ui.toast(`Coin ${this.coinsGot.size}/${w.coins.length}`, this.coinsGot.size === w.coins.length ? 'All coins found on this map!' : '+20 XP');
        for (const a of checkAchievements()) this.ui.toast('' + a.name, a.desc);
      }
    }
  }

  private checkCheckpoint() {
    const w = this.world!;
    const c = w.checkpoints[this.cpIndex];
    if (!c) return;
    const lx = this.phys.pos.x - c.x, lz = this.phys.pos.z - c.z;
    const a = lx * c.dx + lz * c.dz;
    const b = lx * -c.dz + lz * c.dx;
    const near = Math.abs(b) < c.halfWidth + 4 && Math.abs(this.phys.pos.y - c.y) < 6 && Math.abs(a) < 12;
    if (near && this.prevA < 0 && a >= 0) this.passCheckpoint();
    this.prevA = near ? a : -1;
  }

  private handleEvents() {
    const e = this.phys.events;
    if (e.landing > 0.15) { this.audio.land(e.landing); this.chase.addShake(e.landing * 0.6); }
    if (e.impact > 0.15) { this.audio.impact(e.impact); this.chase.addShake(e.impact); if (e.impact > 0.5) this.impactCount++; }
    if (e.padHit) { this.audio.boost(); this.chase.kick(1); }
  }

  private updateWheels(dt: number) {
    const car = this.car!;
    for (let i = 0; i < 4; i++) {
      const w = this.phys.wheels[i];
      const pv = car.wheels[i];
      const targetY = WHEEL_POS[i][1] + 0.4 - (this.phys.T.restLength - w.compression) + car.wheelLift[i];
      pv.position.y += (targetY - pv.position.y) * Math.min(1, dt * 30);
      pv.rotation.y = w.steer;
      car.spinners[i].rotation.x = w.spin;
    }
    // body roll in corners and pitch under braking / acceleration (visual only)
    const roll = THREE.MathUtils.clamp(this.phys.accelLat * 0.006, -0.07, 0.07);
    const pitch = THREE.MathUtils.clamp(-this.phys.accelLong * 0.005, -0.05, 0.06);
    car.body.rotation.z += (roll - car.body.rotation.z) * Math.min(1, dt * 10);
    car.body.rotation.x += (pitch - car.body.rotation.x) * Math.min(1, dt * 10);
    // brake lights
    const inp = this.input.read();
    car.brakeMat.emissive.setHex(inp.brake > 0 || inp.handbrake ? 0xff2010 : 0x300000);
  }

  private updateEffects(dt: number) {
    const ph = this.phys;
    const fwd = ph.forward(new THREE.Vector3()), up = ph.up(new THREE.Vector3());
    const speed = ph.speed;
    const driving = ['ready', 'racing', 'lobby', 'finished', 'countdown'].includes(this.state);
    if (driving) {
      for (let i = 0; i < 4; i++) {
        const w = ph.wheels[i];
        if (!w.grounded) { this.skids.add(i, null); continue; }
        const sp = SURFACES[w.surface];
        const sliding = w.slip > 4.5 || (ph.drifting && i >= 2);
        if (sp.dust && speed > 6 && (w.surface !== 'asphalt') && Math.random() < 0.5) {
          this.particles.emit(w.contact.x, w.contact.y + 0.2, w.contact.z, -fwd.x * 2 + (Math.random() - 0.5) * 2, 1 + Math.random(), -fwd.z * 2 + (Math.random() - 0.5) * 2, sp.dust, 0.18 + speed * 0.006, 0.8, 2.0);
        }
        if (sliding && speed > 6) {
          if (w.surface === 'asphalt' || w.surface === 'ice') {
            this.skids.add(i, w.contact);
            if (Math.random() < 0.6) this.particles.emit(w.contact.x, w.contact.y + 0.25, w.contact.z, (Math.random() - 0.5) * 1.5, 0.8 + Math.random(), (Math.random() - 0.5) * 1.5, [0.92, 0.92, 0.94], 0.45, 1.3, 3);
          } else this.skids.add(i, null);
        } else this.skids.add(i, null);
      }
      // water splashes
      if (ph.events.splash && speed > 3) {
        for (let k = 0; k < 4; k++) this.particles.emit(ph.pos.x + (Math.random() - 0.5) * 2, this.world!.biome.waterLevel + 0.2, ph.pos.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 4, 2 + Math.random() * 3, (Math.random() - 0.5) * 4, [0.85, 0.95, 1], 0.3, 0.7, 1.5);
        if (Math.random() < 0.05) this.audio.splash();
      }
      // boost flame
      if (ph.boosting) {
        const ex = ph.pos.clone().addScaledVector(fwd, -2.0).addScaledVector(up, 0.05);
        for (let sd = -1; sd <= 1; sd += 2) { const q = ex.clone().addScaledVector(ph.right(new THREE.Vector3()), sd * 0.45); this.particles.emit(q.x, q.y, q.z, -fwd.x * 6 + ph.vel.x * 0.8, 0.3, -fwd.z * 6 + ph.vel.z * 0.8, Math.random() < 0.6 ? [1, 0.55, 0.12] : [1, 0.9, 0.4], 0.13, 0.14, 0.5); }
      }
    }
    // cosmetic trail
    const trail = store.profile.look.trail;
    const tp = this.state === 'replay' && this.replay ? this.replay.car.pos : ph.pos;
    if (trail !== 'none' && (speed > 5 || this.state === 'replay') && this.state !== 'menu' && this.state !== 'garage') {
      const q = this.state === 'replay' && this.replay ? this.replay.car.quat : ph.quat;
      const f2 = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      const ex = tp.clone().addScaledVector(f2, -2.1);
      ex.y += 0.3;
      let col = [1, 1, 1];
      if (trail === 'smoke') col = [0.75, 0.75, 0.78];
      if (trail === 'sparkle') col = [[1, 0.9, 0.3], [0.6, 0.9, 1], [1, 0.6, 0.9]][Math.floor(Math.random() * 3)];
      if (trail === 'rainbow') { const c = new THREE.Color().setHSL((this.time * 0.5) % 1, 0.9, 0.6); col = [c.r, c.g, c.b]; }
      if (trail === 'fire') col = Math.random() < 0.5 ? [1, 0.45, 0.1] : [1, 0.85, 0.2];
      if (trail === 'stardust') col = Math.random() < 0.6 ? [1, 0.86, 0.42] : [0.85, 0.95, 1];
      this.particles.emit(ex.x + (Math.random() - 0.5) * 0.5, ex.y, ex.z + (Math.random() - 0.5) * 0.5, 0, trail === 'fire' ? 1.5 : 0.3, 0, col, trail === 'sparkle' ? 0.15 : 0.3, trail === 'smoke' ? 1.2 : 0.8, trail === 'sparkle' ? 0 : 1.5);
    }
    this.particles.update(dt);
  }

  private updateReplay(dt: number) {
    const r = this.replay!;
    r.t += dt * r.speed;
    const dur = this.lastRun!.time / 1000;
    if (r.t > dur + 1.5) r.t = 0;
    r.prev.copy(r.car.pos);
    r.car.update(r.t);
    const vel = r.car.pos.clone().sub(r.prev).divideScalar(Math.max(1e-3, dt * r.speed));
    if (vel.length() < 120) r.vel += (vel.length() - r.vel) * 0.2;
    if (r.cinematic) this.chase.orbit(dt, r.car.pos.clone().setY(r.car.pos.y + 0.8), this.time, 12, 3.5);
    else this.chase.update(dt, r.car.pos, r.car.quat, vel, true, false);
  }

  replaySeek(f: number) { if (this.replay && this.lastRun) { this.replay.t = f * this.lastRun.time / 1000; this.chase.snap(); } }

  // ------------------------------------------------------------------ HUD data
  hud() {
    const w = this.world;
    const ph = this.phys;
    let ghostInfo: { ahead: boolean; meters: number } | null = null;
    if (w && this.ghost && this.ghostVisible && this.state === 'racing') {
      const pp = w.progress(ph.pos.x, ph.pos.z), gp = w.progress(this.ghost.pos.x, this.ghost.pos.z);
      if (pp >= 0 && gp >= 0) ghostInfo = { ahead: pp >= gp, meters: Math.abs(pp - gp) * w.roads[0].length };
    }
    let nextDist = 0;
    if (w) {
      const c = w.checkpoints[Math.min(this.cpIndex, w.checkpoints.length - 1)];
      nextDist = Math.hypot(ph.pos.x - c.x, ph.pos.z - c.z);
    }
    return {
      time: this.raceTime, speed: this.replay ? this.replay.vel : ph?.speed ?? 0, gear: ph?.gear ?? 1, boost: ph?.boost ?? 0, surface: ph?.surface ?? 'asphalt',
      cp: this.cpIndex, cpTotal: w?.checkpoints.length ?? 0, nextDist, ghost: ghostInfo, fps: this.fps,
      replayT: this.replay?.t ?? 0,
      drift: this.mode === 'drift' ? { score: this.drift.score, chain: Math.round(this.drift.chain), combo: this.drift.combo } : null,
      coins: w ? { got: this.coinsGot.size, total: w.coins.length } : { got: 0, total: 0 },
    };
  }

  // ------------------------------------------------------------------ minimap
  private mapXform: { cx: number; cz: number; s: number } = { cx: 0, cz: 0, s: 1 };
  private buildMinimap() {
    const w = this.world!;
    const c = document.createElement('canvas');
    c.width = c.height = 360;
    const g = c.getContext('2d')!;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const s of w.roads[0].samples) { minx = Math.min(minx, s.x); maxx = Math.max(maxx, s.x); minz = Math.min(minz, s.z); maxz = Math.max(maxz, s.z); }
    const cx = (minx + maxx) / 2, cz = (minz + maxz) / 2, span = Math.max(maxx - minx, maxz - minz) * 1.15;
    const s = 360 / span;
    this.mapXform = { cx, cz, s };
    const P = (x: number, z: number) => [180 + (x - cx) * s, 180 + (z - cz) * s];
    // land tint
    const b = w.biome;
    g.fillStyle = '#' + new THREE.Color(b.grassLow).getHexString();
    g.fillRect(0, 0, 360, 360);
    // water & height shading
    for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) {
      const x = cx + ((i + 0.5) / 60 - 0.5) * span, z = cz + ((j + 0.5) / 60 - 0.5) * span;
      const h = w.baseHeight(x, z);
      if (h < b.waterLevel) g.fillStyle = '#' + new THREE.Color(b.water).getHexString();
      else { const l = clamp(h / 120, 0, 1); g.fillStyle = `rgba(255,255,255,${l * 0.35})`; }
      g.fillRect(i * 6, j * 6, 6.5, 6.5);
    }
    for (const road of w.roads) {
      g.strokeStyle = road.kind === 'main' ? '#fffaf0' : 'rgba(255,250,240,0.6)';
      g.lineWidth = road.kind === 'main' ? 9 : 5;
      if (road.kind !== 'main') g.setLineDash([8, 6]); else g.setLineDash([]);
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath();
      road.samples.forEach((q, i) => { const [x, y] = P(q.x, q.z); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.stroke();
    }
    g.setLineDash([]);
    this.minimapBase = c;
  }

  drawMinimap(ctx: CanvasRenderingContext2D, size: number) {
    if (!this.minimapBase || !this.world) return;
    const { cx, cz, s } = this.mapXform;
    const sc = size / 360;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(this.minimapBase, 0, 0, size, size);
    const P = (x: number, z: number) => [(180 + (x - cx) * s) * sc, (180 + (z - cz) * s) * sc];
    this.world.checkpoints.forEach((c, i) => {
      const [x, y] = P(c.x, c.z);
      ctx.fillStyle = i < this.cpIndex ? '#3fae5a' : i === this.cpIndex ? '#ef6a4c' : '#3a2f28';
      ctx.beginPath(); ctx.arc(x, y, i === this.cpIndex ? 5 : 3.5, 0, Math.PI * 2); ctx.fill();
    });
    const dot = (x: number, z: number, col: string, r: number, heading?: number) => {
      const [px, py] = P(x, z);
      ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      if (heading !== undefined) {
        ctx.save(); ctx.translate(px, py); ctx.rotate(heading);
        ctx.beginPath(); ctx.moveTo(0, r * 1.6); ctx.lineTo(r, -r); ctx.lineTo(-r, -r); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
      } else { ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    };
    for (const rc of this.remotes.values()) dot(rc.meshes.root.position.x, rc.meshes.root.position.z, '#3d9be9', 4);
    if (this.ghost && this.ghostVisible && !this.rivals) dot(this.ghost.pos.x, this.ghost.pos.z, '#9fd8ff', 4);
    if (this.rivals) for (const d of this.rivals.dots()) dot(d.x, d.z, d.color, 4);
    const p = this.state === 'replay' && this.replay ? this.replay.car.pos : this.phys.pos;
    const f = this.phys.forward(new THREE.Vector3());
    dot(p.x, p.z, '#ef6a4c', 5, Math.atan2(-f.x, f.z));
    ctx.restore();
  }
}
