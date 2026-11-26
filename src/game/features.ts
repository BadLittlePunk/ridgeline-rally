// Progression and mode helpers: medals, XP/levels, drift scoring, weekly seeds, the tutorial track.
import type { TrackDef } from '../world/gen';
import type { VehiclePhysics } from '../vehicle/physics';

// ------------------------------------------------------------------ medals
export const MEDALS = ['none', 'bronze', 'silver', 'gold', 'author'] as const;
export const MEDAL_ICON = ['', '🥉', '🥈', '🥇', '💎'];
export function medalFor(time: number, m: { author: number; gold: number; silver: number; bronze: number }): number {
  if (!m.author) return 0;
  return time <= m.author ? 4 : time <= m.gold ? 3 : time <= m.silver ? 2 : time <= m.bronze ? 1 : 0;
}

// ------------------------------------------------------------------ XP and levels
export const levelOf = (xp: number) => Math.floor(Math.sqrt(xp / 150)) + 1;
export const xpForLevel = (lvl: number) => 150 * (lvl - 1) * (lvl - 1);

// ------------------------------------------------------------------ weekly challenge
export function weekKey(d = new Date()): string {
  // ISO week number
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
}
export const weeklySeed = (key = weekKey()) => 'weekly-' + key;

// ------------------------------------------------------------------ drift scoring
/** Points for angle x speed while drifting; chained drifts multiply; a crash loses the current chain. */
export class DriftScorer {
  total = 0;
  chain = 0;
  combo = 1;
  private grace = 0;
  private wasDrifting = false;
  lastEvent: { kind: 'bank' | 'lost' | 'combo'; value: number } | null = null;

  reset() { this.total = 0; this.chain = 0; this.combo = 1; this.grace = 0; this.wasDrifting = false; this.lastEvent = null; }

  update(dt: number, ph: VehiclePhysics, impact: number) {
    this.lastEvent = null;
    const speed = ph.speed;
    if (impact > 0.5 && this.chain > 0) {
      this.lastEvent = { kind: 'lost', value: Math.round(this.chain) };
      this.chain = 0; this.combo = 1; this.grace = 0;
    }
    const drifting = ph.drifting && speed > 8 && ph.groundedCount > 0;
    if (drifting) {
      if (!this.wasDrifting && this.grace > 0) { this.combo = Math.min(8, this.combo + 1); this.lastEvent = { kind: 'combo', value: this.combo }; }
      const lat = Math.abs(ph.vel.dot(ph.right()));
      const angleDeg = Math.atan2(lat, Math.abs(ph.forwardSpeed()) + 0.5) * 57.3;
      this.chain += angleDeg * speed * dt * 0.35 * this.combo;
      this.grace = 1.4;
    } else if (this.chain > 0) {
      this.grace -= dt;
      if (this.grace <= 0) { this.bank(); }
    }
    this.wasDrifting = drifting;
  }

  bank() {
    if (this.chain <= 0) return;
    this.total += this.chain;
    this.lastEvent = { kind: 'bank', value: Math.round(this.chain) };
    this.chain = 0; this.combo = 1; this.grace = 0;
  }

  get score() { return Math.round(this.total + this.chain); }
}

// ------------------------------------------------------------------ tutorial
export const TUTORIAL_TRACK: TrackDef = {
  v: 1, name: 'Driving School', biome: 'green', terrain: 'school1', weather: 'clear',
  points: [[-420, -120], [-260, -150], [-120, -60], [-10, 60], [140, 40], [260, -60], [360, 10], [380, 180], [250, 280], [80, 260], [-60, 330], [-220, 300]],
  ramps: [], pads: [], banking: true,
};

/** The same hints for phones and tablets (on-screen buttons instead of keys). */
export const TUTORIAL_TIPS_TOUCH: string[] = [
  'Hold ▲ to accelerate and ◀ ▶ to steer. Follow the road to the first checkpoint gate.',
  'Brake with ◼ before corners. Slow in, fast out!',
  'Drift! Tap DRIFT while turning, then keep ▲ held and steer into the slide.',
  'Steer the other way to straighten out of a drift.',
  'Drifting and airtime fill your boost bar. Hold BOOST on the straights.',
  'Tap JUMP to hop. In the air, ▲ ◼ tilt the nose and ◀ ▶ rotate.',
  'Stuck or upside down? The game puts you back on the road.',
  'Hunt for gold coins hidden off the racing line on every map!',
  'Beat the medal times — bronze, silver, gold and the 💎 author time.',
  'Nice driving! Time to race for real.',
];

/** Hints shown as the player passes checkpoints (index = checkpoints passed). */
export const TUTORIAL_TIPS: string[] = [
  'Hold W to accelerate and A / D to steer. Follow the road to the first checkpoint gate.',
  'Brake with S before corners. Steering is gentler at high speed — slow in, fast out.',
  'Drift! Tap Space (handbrake) while turning, then hold the throttle and steer into the slide.',
  'Counter-steer (steer the other way) to straighten out of a drift.',
  'Drifting and airtime fill your boost bar. Hold Shift to boost on the straights.',
  'Press J to jump. Use W / S in the air to tilt the nose, A / D to rotate.',
  'Stuck or upside down? Press R to recover at the last checkpoint. F restarts the run.',
  'Hunt for gold coins hidden off the racing line on every map!',
  'Beat the medal times — bronze, silver, gold and the 💎 author time.',
  'Nice driving! Try today\'s Daily Challenge or build your own track in the Track Builder.',
];
