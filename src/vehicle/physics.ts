// Custom arcade rigid-body vehicle: 4 raycast suspension wheels, slip-based tyres,
// surface-dependent grip, handbrake drifting, boost, jump, air control and collisions.
import * as THREE from 'three';
import { World, PLAY_HALF } from '../world/gen';
import { Colliders, Collider } from '../world/colliders';
import { SURFACES, Surface } from '../world/biomes';
import { WHEEL_POS, WHEEL_RADIUS } from './carModel';

export interface CarInput {
  throttle: number;   // 0..1
  brake: number;      // 0..1 (brake, then reverse)
  steer: number;      // -1 (left) .. 1 (right)
  handbrake: boolean;
  boost: boolean;
  jump: boolean;
  pitch: number;      // air control -1..1
}

export const EMPTY_INPUT: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, jump: false, pitch: 0 };

export const TUNING = {
  mass: 1050,
  gravity: 9.81 * 1.35,
  springK: 36000,
  damperC: 3800,
  restLength: 0.42,
  maxAccel: 7.5,           // m/s^2 at standstill (0-100 km/h in ~5 s)
  topSpeed: 33,            // m/s (~119 km/h)
  boostTop: 42,
  boostAccel: 7,
  reverseTop: 11,
  brakeDecel: 18,
  baseMu: 1.25,
  peakSlip: 0.16,          // rad
  maxSteerLow: 0.6,
  maxSteerHigh: 0.2,
  steerRate: 3.8,
  wheelbase: 2.4,
  latAccel: 12.5,          // max cornering acceleration on asphalt (m/s^2, ~1.25 g)
  yawResponse: 6,          // how fast the car reaches the steered turn rate (lower = more weight)
  sideGrip: 4.5,           // how fast sideways sliding is cancelled (lower = slidier)
  driftSideGrip: 1.0,
  driftYaw: 1.9,
  downforce: 2.4,
  airTorque: 3.2,
  jumpVel: 6.2,
  comDrop: 0.32,           // tyre force application lifted toward CoM (anti-roll)
};

export type Tuning = typeof TUNING & {
  /** off-road tyres: minimum grip on dirt, grass, sand, mud, snow and rock */
  offroadGrip?: number;
  /** low road tyres: grip multiplier off tarmac (e.g. 0.8 for slicks) */
  roadTyres?: number;
  /** how much loose surfaces slow the car (1 = normal, lower = rides over sand and mud) */
  roughDrag?: number;
};

/** Every car has six stats from 1 to 10; they decide how it drives. */
export interface CarStats { speed: number; accel: number; boost: number; grip: number; handling: number; drift: number }
export const STAT_NAMES: [keyof CarStats, string][] = [['speed', 'Speed'], ['accel', 'Acceleration'], ['boost', 'Boost'], ['grip', 'Grip'], ['handling', 'Handling'], ['drift', 'Drift']];

/** Turn a car's stats (plus any special traits, e.g. long-travel suspension) into physics tuning. */
export function tuningFor(s: CarStats, extra: Partial<Tuning> = {}): Tuning {
  const top = 29 + 1.0 * s.speed;                       // 30 .. 39 m/s (108 .. 140 km/h)
  return {
    ...TUNING,
    topSpeed: top,
    maxAccel: 6 + 0.45 * s.accel,                        // 6.45 .. 10.5 m/s^2
    boostTop: top + 4 + 0.8 * s.boost,
    boostAccel: 4.5 + 0.5 * s.boost,
    latAccel: 9 + 0.75 * s.grip,                         // cornering limit
    baseMu: 1.0 + 0.05 * s.grip,
    sideGrip: (3.0 + 0.32 * s.grip) * (1.18 - 0.035 * s.drift),
    yawResponse: 3.6 + 0.5 * s.handling,                 // how quickly it turns in
    steerRate: 2.6 + 0.3 * s.handling,
    maxSteerHigh: 0.14 + 0.012 * s.handling,
    driftSideGrip: 1.5 - 0.1 * s.drift,                  // lower = longer, easier slides
    driftYaw: 1.3 + 0.12 * s.drift,
    ...extra,
  };
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _m3 = new THREE.Matrix3(), _m4 = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

export interface WheelState {
  grounded: boolean;
  compression: number;
  prevCompression: number;
  contact: THREE.Vector3;
  normal: THREE.Vector3;
  surface: Surface;
  slip: number;        // lateral slip magnitude (m/s)
  spin: number;        // rotation angle
  steer: number;
  load: number;
}

export interface CarEvents { landing: number; impact: number; padHit: boolean; checkpointWall: boolean; splash: boolean; }

export class VehiclePhysics {
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  quat = new THREE.Quaternion();
  angVel = new THREE.Vector3();
  wheels: WheelState[] = [];
  steer = 0;
  boost = 0.5;            // meter 0..1
  boosting = false;
  padTimer = 0;
  jumpCooldown = 0;
  airTime = 0;
  groundedCount = 0;
  surface: Surface = 'asphalt';
  drifting = false;
  driftAmount = 0;
  /** smoothed accelerations for visual body roll / pitch */
  accelLat = 0;
  accelLong = 0;
  private prevVF = 0;
  upsideTimer = 0;
  waterTimer = 0;
  events: CarEvents = { landing: 0, impact: 0, padHit: false, checkpointWall: false, splash: false };
  T: Tuning = { ...TUNING };
  gear = 1;
  private shiftTimer = 0;
  stats = { driftDistance: 0, maxAir: 0, boosts: 0 };
  private invInertiaBody = new THREE.Vector3();
  private padsUsed = new Set<number>();
  private colliderTmp: Collider[] = [];
  private wasAirborne = false;
  needsRecover = false;

  private computeInertia() {
    const m = this.T.mass, w = 1.7, h = 1.25, l = 3.9;
    const k = 1.6; // arcade: extra inertia for stability
    this.invInertiaBody.set(1 / (k * m / 12 * (h * h + l * l)), 1 / (k * 0.9 * m / 12 * (w * w + l * l)), 1 / (k * m / 12 * (w * w + h * h)));
  }

  /** switch to another car's handling */
  setTuning(t: Tuning) {
    this.T = { ...t };
    this.computeInertia();
  }

  constructor(public world: World, public colliders: Colliders, tune: Tuning = TUNING) {
    this.T = { ...tune };
    this.computeInertia();
    for (let i = 0; i < 4; i++) {
      this.wheels.push({ grounded: false, compression: 0, prevCompression: 0, contact: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), surface: 'asphalt', slip: 0, spin: 0, steer: 0, load: 0 });
    }
  }

  reset(x: number, y: number, z: number, heading: number) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    this.quat.setFromAxisAngle(UP, heading);
    this.steer = 0;
    this.padTimer = 0;
    this.airTime = 0;
    this.upsideTimer = 0;
    this.waterTimer = 0;
    this.padsUsed.clear();
    for (const w of this.wheels) { w.compression = w.prevCompression = 0.1; w.grounded = false; }
    this.needsRecover = false;
  }

  get speed() { return this.vel.length(); }
  forward(out = new THREE.Vector3()) { return out.set(0, 0, 1).applyQuaternion(this.quat); }
  up(out = new THREE.Vector3()) { return out.set(0, 1, 0).applyQuaternion(this.quat); }
  right(out = new THREE.Vector3()) { return out.set(-1, 0, 0).applyQuaternion(this.quat); }
  forwardSpeed() { return this.vel.dot(this.forward(_v4)); }

  private applyImpulseAt(point: THREE.Vector3, impulse: THREE.Vector3) {
    this.vel.addScaledVector(impulse, 1 / this.T.mass);
    const r = _v3.subVectors(point, this.pos);
    const torque = _v2.crossVectors(r, impulse);
    this.angVel.add(this.applyInvInertia(torque));
  }

  private applyInvInertia(v: THREE.Vector3): THREE.Vector3 {
    // I_world^-1 * v = R * Ib^-1 * R^T * v
    _q.copy(this.quat).invert();
    v.applyQuaternion(_q);
    v.multiply(this.invInertiaBody);
    v.applyQuaternion(this.quat);
    return v;
  }

  /** effective inverse mass at a point along a direction */
  private invMassAt(point: THREE.Vector3, n: THREE.Vector3): number {
    const r = _v.subVectors(point, this.pos);
    const rn = _v2.crossVectors(r, n);
    const irn = this.applyInvInertia(rn.clone());
    return 1 / this.T.mass + irn.dot(_v2.crossVectors(r, n));
  }

  step(input: CarInput, dt: number) {
    const T = this.T, w = this.world;
    this.events.landing = 0; this.events.impact = 0; this.events.padHit = false; this.events.splash = false;
    const fwd = this.forward(new THREE.Vector3());
    const up = this.up(new THREE.Vector3());
    const right = this.right(new THREE.Vector3());
    const speed = this.vel.length();
    const vF = this.vel.dot(fwd);

    // ---- steering (speed sensitive, smoothed)
    const maxSteer = THREE.MathUtils.lerp(T.maxSteerLow, T.maxSteerHigh, Math.min(1, Math.abs(vF) / 36));
    const target = -input.steer * maxSteer; // positive angle = left (x+)
    const rate = T.steerRate * (Math.abs(target) < Math.abs(this.steer) || Math.sign(target) !== Math.sign(this.steer) ? 2 : 1);
    this.steer += THREE.MathUtils.clamp(target - this.steer, -rate * dt, rate * dt);

    const force = new THREE.Vector3(0, -T.gravity * T.mass, 0);
    const torque = new THREE.Vector3();
    let grounded = 0;
    let surfGrip = 0, surfDrag = 0;
    const surfCount: Record<string, number> = {};

    // boost
    this.boosting = false;
    if (this.padTimer > 0) { this.padTimer -= dt; this.boosting = true; }
    if (input.boost && this.boost > 0.01) { this.boosting = true; this.boost = Math.max(0, this.boost - dt * 0.4); }

    const reversing = input.brake > 0.1 && vF < 1.5 && input.throttle < 0.1;
    // 5-speed gearbox: a brief power dip on each upshift
    const frac = Math.max(0, vF) / T.topSpeed;
    const newGear = frac < 0.27 ? 1 : frac < 0.48 ? 2 : frac < 0.69 ? 3 : frac < 0.88 ? 4 : 5;
    if (newGear > this.gear && input.throttle > 0) this.shiftTimer = 0.16;
    this.gear = newGear;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    const shiftCut = this.shiftTimer > 0 ? 0.3 : 1;
    const top = this.boosting ? T.boostTop : T.topSpeed;

    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i];
      const [lx, ly, lz] = WHEEL_POS[i];
      const mount = _v.set(lx, ly + 0.4, lz).applyQuaternion(this.quat).add(this.pos);
      const front = i < 2;
      // Cast down along -up, strictly within the wheel's reach: compare both ends with the ground and
      // narrow in between. (Extrapolating past the reach could hit a distant hillside from mid-air.)
      const reach = T.restLength + WHEEL_RADIUS;
      const gap = (d: number) => { const py = mount.y - up.y * d; return py - w.ground(mount.x - up.x * d, mount.z - up.z * d, py + 0.5, undefined, false).h; };
      let hit = false;
      let t = reach;
      if (up.y > 0.1) {
        let hi = reach, gHi = gap(reach);
        if (gHi < 0) {
          let lo = 0, gLo = gap(0);
          if (gLo <= 0) t = 0;
          else {
            for (let it = 0; it < 3; it++) {
              t = lo + (hi - lo) * (gLo / (gLo - gHi));
              const gt = gap(t);
              if (Math.abs(gt) < 0.002) break;
              if (gt > 0) { lo = t; gLo = gt; } else { hi = t; gHi = gt; }
            }
          }
        }
      }
      // full query (slope + surface) once, at the contact point
      const gh = w.ground(mount.x - up.x * t, mount.z - up.z * t, mount.y - up.y * t + 0.5);
      const dist = t;
      wh.prevCompression = wh.compression;
      if (dist < T.restLength + WHEEL_RADIUS && up.y > 0.1) {
        hit = true;
        wh.compression = T.restLength + WHEEL_RADIUS - dist;
        const mv = new THREE.Vector3().subVectors(mount, this.pos).cross(this.angVel).negate().add(this.vel);
        const closing = Math.max(0, -(mv.x * gh.nx + mv.y * gh.ny + mv.z * gh.nz) / Math.max(0.3, up.x * gh.nx + up.y * gh.ny + up.z * gh.nz));
        wh.compression = Math.min(wh.compression, wh.prevCompression + (closing + 2.5) * dt);
      } else {
        wh.compression = 0;
      }
      wh.grounded = hit;
      wh.surface = gh.surface;
      wh.steer = front ? this.steer : 0;
      wh.slip = 0;
      if (!hit) { wh.load = 0; continue; }
      grounded++;
      surfCount[gh.surface] = (surfCount[gh.surface] ?? 0) + 1;
      const sp = SURFACES[gh.surface];
      const wg = this.world.weatherGrip;
      let gripHere = sp.grip * (gh.surface === 'asphalt' ? wg : (1 + wg) / 2);
      if (T.roadTyres && gh.surface !== 'asphalt') gripHere *= T.roadTyres;
      if (T.offroadGrip && gh.surface !== 'asphalt' && gh.surface !== 'ice') gripHere = Math.max(gripHere, T.offroadGrip);
      surfGrip += gripHere; surfDrag += sp.drag * (gh.surface !== 'asphalt' ? T.roughDrag ?? 1 : 1);
      if (gh.water || (mount.y - up.y * dist) < this.world.biome.waterLevel + 0.15) this.events.splash = true;
      const n = wh.normal.set(gh.nx, gh.ny, gh.nz);
      const contact = wh.contact.set(mount.x - up.x * dist, mount.y - up.y * dist, mount.z - up.z * dist);

      // suspension
      const compVel = (wh.compression - wh.prevCompression) / dt;
      let fs = T.springK * wh.compression + T.damperC * compVel;
      if (wh.compression > T.restLength * 0.92) fs += (wh.compression - T.restLength * 0.92) * T.springK * 6; // bump stop
      fs = Math.max(0, Math.min(fs, T.mass * T.gravity * 3.2));
      wh.load = fs;
      const suspF = _v2.copy(up).multiplyScalar(fs);
      // apply suspension at mount
      force.add(suspF);
      torque.add(_v3.subVectors(mount, this.pos).cross(suspF));

      // tyre frame on ground plane
      const wf = _v2.copy(fwd);
      if (front) wf.applyAxisAngle(up, wh.steer);
      wf.addScaledVector(n, -wf.dot(n)).normalize();
      const ws = new THREE.Vector3().crossVectors(n, wf).normalize(); // points left
      // contact velocity
      const r = new THREE.Vector3().subVectors(contact, this.pos);
      const vc = new THREE.Vector3().crossVectors(this.angVel, r).add(this.vel);
      const vLong = vc.dot(wf), vLat = vc.dot(ws);
      wh.spin += (vLong / WHEEL_RADIUS) * dt;

      let mu = T.baseMu * sp.grip;
      const N = Math.max(fs, T.mass * T.gravity * 0.12);
      const rear = !front;
      let latF = 0;
      wh.slip = Math.abs(vLat);

      // longitudinal
      let longF = 0;
      const driveShare = rear ? 0.3 : 0.2; // AWD with rear bias (sums to 1 over 4 wheels)
      if (input.throttle > 0) {
        const vf = Math.max(0, vF);
        let a = T.maxAccel * Math.max(0, 1 - Math.pow(vf / top, 2.1)) * input.throttle * shiftCut;
        if (vF < -1) a += T.brakeDecel * 0.5; // throttle while rolling backwards brakes first
        longF += a * T.mass * driveShare;
      }
      if (this.boosting && (input.throttle > 0 || this.padTimer > 0) && vF < top) longF += T.boostAccel * T.mass * 0.25;
      if (input.brake > 0) {
        if (reversing) {
          if (vF > -T.reverseTop) longF -= T.maxAccel * 0.6 * T.mass * driveShare * input.brake;
        } else if (vF > 0.5) {
          longF -= Math.sign(vLong) * T.brakeDecel * T.mass * 0.25 * input.brake;
        }
      }
      if (input.handbrake && rear) longF -= Math.sign(vLong) * Math.min(Math.abs(vLong) * T.mass * 1.5, T.mass * 5);
      // rolling resistance by surface
      longF -= vLong * sp.drag * T.mass * 0.25 * 3;
      if (input.throttle === 0 && input.brake === 0) longF -= vLong * 0.05 * T.mass * 0.25;

      // friction circle
      const maxF = mu * N * 1.05;
      const fl = Math.hypot(longF * 0.6, latF);
      if (fl > maxF) { const s = maxF / fl; latF *= s; longF *= Math.max(s, 0.55); }

      // drive/brake forces act through the centre of mass: no wheelies or nose-dives
      const tyreF = new THREE.Vector3().addScaledVector(wf, longF).addScaledVector(ws, latF);
      force.add(tyreF);
    }

    this.groundedCount = grounded;
    // dominant surface
    let best = 0;
    for (const k in surfCount) if (surfCount[k] > best) { best = surfCount[k]; this.surface = k as Surface; }

    if (grounded > 0) {
      // landing event
      if (this.wasAirborne && this.airTime > 0.25) this.events.landing = Math.min(1, this.airTime / 1.5 + Math.abs(this.vel.y) / 25);
      this.stats.maxAir = Math.max(this.stats.maxAir, this.airTime);
      this.airTime = 0;
      this.wasAirborne = false;
      // downforce keeps the car planted at speed
      force.addScaledVector(up, -T.downforce * speed * speed * (grounded / 4));
      // ---- grip model (arcade, Swervle-like): the car turns at the rate its front wheels ask for,
      // capped by surface grip, and sideways sliding is cancelled quickly unless drifting.
      const g = grounded / 4;
      const grip = surfGrip / grounded;                  // surface multiplier (asphalt 1, ice 0.18)
      const latV = this.vel.dot(right);                  // + = sliding right
      const slipA = Math.abs(Math.atan2(latV, Math.abs(vF) + 1));
      const steering = Math.abs(input.steer) > 0.1;
      // ways into a drift: handbrake, a hard braking flick into a corner, or sliding far enough under power
      if (input.handbrake && speed > 9 && steering) this.drifting = true;
      if (input.brake > 0 && vF > 16 && Math.abs(input.steer) > 0.7) this.drifting = true;
      if (slipA > 0.22 && speed > 11 && (input.throttle > 0 || input.brake > 0)) this.drifting = true;
      if (this.drifting && (slipA < 0.07 || speed < 6 || (!input.handbrake && input.throttle === 0 && input.brake === 0 && slipA < 0.15))) this.drifting = false;
      this.driftAmount = this.drifting ? Math.min(1, slipA / 0.6) : 0;

      const yawRate = this.angVel.dot(up);
      // kinematic turn rate from steering angle, limited by available cornering grip
      let targetYaw = vF * Math.tan(this.steer) / T.wheelbase;
      const maxYaw = (T.latAccel * Math.max(grip, 0.32)) / Math.max(Math.abs(vF), 4);
      targetYaw = THREE.MathUtils.clamp(targetYaw, -maxYaw, maxYaw);
      let sideGrip = T.sideGrip * grip;
      let yawResp = T.yawResponse * Math.min(1, 0.35 + grip);
      // weight transfer: braking loads the front (sharper turn-in, lighter rear),
      // throttle mid-corner unloads the front and lets the rear step out
      if (steering && vF > 6) {
        if (input.brake > 0) { yawResp *= 1.6; sideGrip *= 0.6; targetYaw *= 1.15; }
        else if (input.throttle > 0 && speed > 12 && Math.abs(input.steer) > 0.5) { sideGrip *= 0.7; targetYaw *= 1.08; }
      }
      // grip fades a little at high speed, so fast corners slide more
      sideGrip *= 1 - Math.min(0.35, speed / 100);
      if (this.drifting) {
        // drifting: steer controls the slide angle, counter-steer straightens out
        targetYaw = -input.steer * T.driftYaw * Math.min(1, speed / 15) * (vF >= 0 ? 1 : -1);
        sideGrip = T.driftSideGrip * (0.5 + grip * 0.5) * (input.handbrake ? 0.6 : input.throttle > 0 ? 1.0 : 1.8);
        yawResp = 3.5;
        // the drift angle settles where the steering asks (about 25-45 deg) instead of spinning round:
        // past it the car stops rotating and the tyres bite harder
        const angleLimit = 0.42 + 0.38 * Math.abs(input.steer);
        if (slipA > angleLimit) {
          targetYaw *= Math.max(0, 1 - (slipA - angleLimit) * 5);
          sideGrip += (slipA - angleLimit) * 7;
        }
        if (speed < T.topSpeed * 0.85) force.addScaledVector(fwd, Math.max(0, input.throttle) * T.mass * 1.2);
        this.boost = Math.min(1, this.boost + dt * 0.22 * this.driftAmount);
        this.stats.driftDistance += speed * dt;
      } else if (input.handbrake) {
        sideGrip *= 0.35;
      }
      const ky = 1 - Math.exp(-yawResp * g * dt);
      this.angVel.addScaledVector(up, (targetYaw - yawRate) * ky);
      // cancel sideways velocity; most of it is redirected forward so corners keep momentum
      const ks = 1 - Math.exp(-sideGrip * g * dt);
      const removed = latV * ks;
      const before = this.vel.length();
      this.vel.addScaledVector(right, -removed);
      if (vF > 2) {
        // redirect rather than destroy: keep most of the speed through corners (never add any)
        const after = this.vel.length();
        const keep = this.drifting ? 0.8 : 0.4; // tyres scrub speed when the car slides
        const target = after + (before - after) * keep;
        if (after > 0.01) this.vel.multiplyScalar(target / after);
      }
      for (const wh of this.wheels) if (wh.grounded) wh.slip = Math.abs(latV) + (this.drifting ? 5 : 0);
      this.accelLat += ((this.angVel.dot(up)) * vF - this.accelLat) * Math.min(1, dt * 8);
      this.accelLong += ((vF - this.prevVF) / dt - this.accelLong) * Math.min(1, dt * 6);
      // jump
      if (input.jump && this.jumpCooldown <= 0 && grounded >= 2) {
        this.vel.addScaledVector(up, T.jumpVel);
        this.jumpCooldown = 0.9;
      }
      // anti-roll / pitch damping for an arcade feel
      const rollRate = this.angVel.dot(fwd), pitchRate = this.angVel.dot(right);
      torque.addScaledVector(fwd, -rollRate * 2200);
      torque.addScaledVector(right, -pitchRate * 1400);
    } else {
      this.airTime += dt;
      this.wasAirborne = true;
      this.drifting = false;
      // air control: steer = yaw, pitch keys = pitch, roll with steer at high air time
      const k = T.airTorque * T.mass;
      torque.addScaledVector(up, -input.steer * k * 0.9);
      torque.addScaledVector(right, input.pitch * k * 0.9);
      torque.addScaledVector(fwd, input.steer * k * 0.25);
      // mild self-levelling so jumps land nicely
      const tiltAxis = _v.crossVectors(up, UP);
      torque.addScaledVector(tiltAxis, T.mass * 1.4);
      this.angVel.multiplyScalar(Math.pow(0.6, dt));
      this.boost = Math.min(1, this.boost + dt * 0.08);
    }
    this.jumpCooldown -= dt;
    this.prevVF = vF;
    if (grounded === 0) { this.accelLat *= 0.95; this.accelLong *= 0.95; }

    // aerodynamic drag
    force.addScaledVector(this.vel, -0.35 * speed);

    // integrate
    this.vel.addScaledVector(force, dt / T.mass);
    this.angVel.add(this.applyInvInertia(torque.multiplyScalar(dt)));
    this.angVel.multiplyScalar(Math.pow(0.85, dt));
    this.pos.addScaledVector(this.vel, dt);
    const wq = new THREE.Quaternion(this.angVel.x * dt * 0.5, this.angVel.y * dt * 0.5, this.angVel.z * dt * 0.5, 0);
    wq.multiply(this.quat);
    this.quat.x += wq.x; this.quat.y += wq.y; this.quat.z += wq.z; this.quat.w += wq.w;
    this.quat.normalize();

    this.collideBody();
    this.collideObstacles();
    this.collideRoadWalls();
    this.checkPads();

    // water & bounds
    const wl = w.biome.waterLevel;
    if (this.pos.y < wl + 0.1) {
      this.vel.multiplyScalar(Math.pow(0.15, dt));
      this.vel.y += T.gravity * 0.8 * dt;
      this.waterTimer += dt;
      if (this.waterTimer > 1.0) this.needsRecover = true;
    } else this.waterTimer = 0;
    if (Math.abs(this.pos.x) > PLAY_HALF * 1.15 || Math.abs(this.pos.z) > PLAY_HALF * 1.15 || this.pos.y < wl - 30) this.needsRecover = true;
    // flipped car auto-recovery
    if (up.y < 0.2 && speed < 3) { this.upsideTimer += dt; if (this.upsideTimer > 2.0) this.needsRecover = true; } else this.upsideTimer = 0;
  }

  private collideBody() {
    // box corners vs ground: keeps the car from sinking on hard landings / rollovers
    const pts = [
      [0.82, -0.05, 1.95], [-0.82, -0.05, 1.95], [0.82, -0.05, -1.85], [-0.82, -0.05, -1.85],
      [0.7, 1.15, 0.5], [-0.7, 1.15, 0.5], [0.7, 1.15, -1.3], [-0.7, 1.15, -1.3],
      [0, 0.55, 2.1], [0, 0.55, -1.95],
    ];
    let budget = 0.15; // metres of push-out allowed this step
    for (const [x, y, z] of pts) {
      const p = _v4.set(x, y, z).applyQuaternion(this.quat).add(this.pos);
      let g = this.world.ground(p.x, p.z, p.y + 1.5, undefined, false);
      const pen = g.h - p.y;
      if (pen <= 0) continue;
      g = this.world.ground(p.x, p.z, p.y + 1.5);
      const n = new THREE.Vector3(g.nx, g.ny, g.nz);
      const push = Math.min(budget, pen * n.y * 0.9);
      budget -= push;
      this.pos.addScaledVector(n, push);
      const point = p.clone();
      const r = new THREE.Vector3().subVectors(point, this.pos);
      const vp = new THREE.Vector3().crossVectors(this.angVel, r).add(this.vel);
      const vn = vp.dot(n);
      if (vn < 0) {
        const j = -(1.25) * vn / this.invMassAt(point, n);
        const imp = n.clone().multiplyScalar(j);
        // friction
        const vt = vp.clone().addScaledVector(n, -vn);
        const vtl = vt.length();
        if (vtl > 0.01) imp.addScaledVector(vt, -Math.min(j * 0.35, vtl * this.T.mass * 0.2) / vtl);
        this.applyImpulseAt(point, imp);
        if (-vn > 4) this.events.impact = Math.max(this.events.impact, Math.min(1, -vn / 15));
      }
    }
  }

  private collideObstacles() {
    const fwd = this.forward(new THREE.Vector3());
    const near = this.colliders.query(this.pos.x, this.pos.z, this.colliderTmp);
    if (!near.length) return;
    for (const off of [-1.3, 0, 1.3]) {
      const cx = this.pos.x + fwd.x * off, cz = this.pos.z + fwd.z * off;
      const cr = 0.95;
      for (const c of near) {
        if (this.pos.y > c.top || this.pos.y + 1.2 < c.bottom) continue;
        const dx = cx - c.x, dz = cz - c.z;
        const d = Math.hypot(dx, dz);
        const minD = cr + (c.hit ?? c.r);
        if (d >= minD || d < 1e-4) continue;
        const nx = dx / d, nz = dz / d;
        const pen = minD - d;
        const shove = Math.min(pen, 0.25); // ease out of deep overlaps instead of jumping
        this.pos.x += nx * shove; this.pos.z += nz * shove;
        const n = new THREE.Vector3(nx, 0, nz);
        const point = new THREE.Vector3(c.x + nx * (c.hit ?? c.r), this.pos.y + 0.4, c.z + nz * (c.hit ?? c.r));
        const r = new THREE.Vector3().subVectors(point, this.pos);
        const vp = new THREE.Vector3().crossVectors(this.angVel, r).add(this.vel);
        const vn = vp.dot(n);
        if (vn < 0) {
          const j = -(1.3) * vn / this.invMassAt(point, n);
          this.applyImpulseAt(point, n.multiplyScalar(j));
          this.vel.multiplyScalar(0.92);
          this.events.impact = Math.max(this.events.impact, Math.min(1, -vn / 18));
        }
      }
    }
  }

  private collideRoadWalls() {
    // bridge railings and tunnel walls keep you on the road
    const nr = this.world.nearestRoad(this.pos.x, this.pos.z, 20, undefined, this.pos.y);
    if (!nr.found) return;
    if (!(nr.tunnel || nr.bridge > 0.55)) return;
    const above = this.pos.y - nr.y;
    if (above < -1 || above > 3.5) return;
    const limit = nr.tunnel ? nr.w + 0.6 : nr.w - 0.3;
    const ad = Math.abs(nr.side);
    if (ad <= limit) return;
    const sgn = Math.sign(nr.side);
    // right-hand normal is (-tz, tx)
    const nx = -nr.tz * sgn, nz = nr.tx * sgn; // direction away from centre
    const pen = ad - limit;
    if (pen > 1.6) return; // outside the rail: driving past it, not on the road
    const slide = Math.min(pen, 0.06);
    this.pos.x -= nx * slide; this.pos.z -= nz * slide;
    const vn = this.vel.x * nx + this.vel.z * nz;
    if (vn > 0) {
      this.vel.x -= nx * vn * 1.3; this.vel.z -= nz * vn * 1.3;
      this.vel.multiplyScalar(0.985);
      // align yaw a little with the wall
      this.angVel.y *= 0.6;
      if (vn > 5) this.events.impact = Math.max(this.events.impact, Math.min(1, vn / 20));
    }
  }

  private checkPads() {
    const w = this.world;
    for (let i = 0; i < w.pads.length; i++) {
      const p = w.pads[i];
      const lx = this.pos.x - p.x, lz = this.pos.z - p.z;
      const a = lx * p.dx + lz * p.dz, b = lx * -p.dz + lz * p.dx;
      if (Math.abs(a) < 3.6 && Math.abs(b) < 2.4 && Math.abs(this.pos.y - p.y) < 2) {
        if (!this.padsUsed.has(i)) {
          this.padsUsed.add(i);
          this.padTimer = 1.3;
          this.boost = Math.min(1, this.boost + 0.35);
          this.events.padHit = true;
          this.stats.boosts++;
          // instant kick along the pad direction
          const along = this.vel.x * p.dx + this.vel.z * p.dz;
          if (along < 30) { this.vel.x += p.dx * 7; this.vel.z += p.dz * 7; }
        }
      } else if (this.padsUsed.has(i) && Math.hypot(lx, lz) > 30) this.padsUsed.delete(i);
    }
  }
}
