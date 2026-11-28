// Local persistence: profile, settings, personal records, achievements and unlocks.
import { CarLook, DEFAULT_LOOK, BodyKind, WheelStyle, Accessory, Stripe, Sticker, Finish } from '../vehicle/carModel';
import type { CarClass } from '../vehicle/physics';
import { levelOf } from './features';
import { shopCar, ShopBody, RETIRED_CARS, RimStyle } from '../vehicle/shopCars';
import type { RunData } from './ghost';
import { portal } from '../platform';

export interface Settings {
  quality: 'low' | 'medium' | 'high';
  volume: number;
  fov: number;
  showGhost: boolean;
  ghostTarget: 'pb' | 'wr' | 'custom' | 'none';
  units: 'kmh' | 'mph';
  showMinimap: boolean;
  dynamicRes: boolean;
  weather: 'auto' | 'clear';
  music: number;
}

export interface Profile {
  id: string;
  name: string;
  look: CarLook;
  achievements: Record<string, number>; // id -> unlocked timestamp
  stats: { races: number; finishes: number; dailies: string[]; driftDistance: number; maxAir: number; boosts: number; biomes: string[]; shortcuts: number; crashes: number; multiFinishes: number; ghostsBeaten: number };
  friends: { id: string; name: string }[];
  xp: number;
  carClass: CarClass;
  club: string;
  medals: Record<string, number>;     // best medal per track (0-4)
  coins: Record<string, number[]>;    // collected coin indices per map
  tutorialDone: boolean;
  bestDrift: number;
  weeklies: string[];
  cash: number;
  owned: ShopBody[];                  // cars bought in the shop
  supporter: boolean;                 // redeemed a supporter code (confirmed by the server)
}

export interface Record_ { best: number; splits: number[]; date: string; }

const K = (s: string) => 'ridgeline:' + s;
const load = <T>(k: string, d: T): T => { try { const v = localStorage.getItem(K(k)); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; } };
const save = (k: string, v: unknown) => {
  const json = JSON.stringify(v);
  try { localStorage.setItem(K(k), json); } catch { /* quota */ }
  portal.save(K(k), json); // CrazyGames cloud save (does nothing on the website)
};

function randomName() {
  const a = ['Swift', 'Dusty', 'Turbo', 'Pine', 'Rally', 'Gravel', 'Misty', 'Sunny', 'Ridge', 'Drifty', 'Rapid', 'Lucky'];
  const b = ['Fox', 'Otter', 'Hawk', 'Badger', 'Lynx', 'Moose', 'Hare', 'Falcon', 'Wolf', 'Goat'];
  return a[Math.floor(Math.random() * a.length)] + b[Math.floor(Math.random() * b.length)] + Math.floor(Math.random() * 90 + 10);
}

/** set when retired cars were refunded this session (the menu shows a message once) */
export let refundNotice: { cars: number; cash: number } | null = null;

export const store = {
  settings: load<Settings>('settings', { quality: 'high', volume: 0.6, fov: 70, showGhost: true, ghostTarget: 'pb', units: 'kmh', showMinimap: true, dynamicRes: true, weather: 'auto', music: 0.35 }),
  profile: load<Profile>('profile', {
    id: crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2),
    name: randomName(), look: { ...DEFAULT_LOOK }, achievements: {},
    stats: { races: 0, finishes: 0, dailies: [], driftDistance: 0, maxAir: 0, boosts: 0, biomes: [], shortcuts: 0, crashes: 0, multiFinishes: 0, ghostsBeaten: 0 },
    friends: [], xp: 0, carClass: 'rally', club: '', medals: {}, coins: {}, tutorialDone: false, bestDrift: 0, weeklies: [], cash: 0, owned: [], supporter: false,
  }),
  saveSettings() { save('settings', this.settings); },
  saveProfile() { save('profile', this.profile); },
  record(seed: string): Record_ | null { try { const v = localStorage.getItem(K('rec:' + seed)); return v ? JSON.parse(v) : null; } catch { return null; } },
  setRecord(seed: string, r: Record_) { save('rec:' + seed, r); },
  ghost(seed: string): RunData | null { try { const v = localStorage.getItem(K('ghost:' + seed)); return v ? JSON.parse(v) : null; } catch { return null; } },
  setGhost(seed: string, g: RunData) { save('ghost:' + seed, g); },
  localBoard(seed: string): { name: string; time: number; id: string; date: string }[] {
    try { return JSON.parse(localStorage.getItem(K('board:' + seed)) || '[]'); } catch { return []; }
  },
  addLocalBoard(seed: string, e: { name: string; time: number; id: string; date: string }) {
    const b = this.localBoard(seed).filter(x => x.id !== e.id || x.time < e.time);
    if (!b.some(x => x.id === e.id)) b.push(e);
    b.sort((a, c) => a.time - c.time);
    save('board:' + seed, b.slice(0, 50));
  },
};
// ensure stats shape after upgrades
store.profile.stats = { ...{ races: 0, finishes: 0, dailies: [], driftDistance: 0, maxAir: 0, boosts: 0, biomes: [], shortcuts: 0, crashes: 0, multiFinishes: 0, ghostsBeaten: 0 }, ...store.profile.stats };
store.profile.friends ??= [];
store.profile.xp ??= 0; store.profile.carClass ??= 'rally'; store.profile.club ??= ''; store.profile.medals ??= {};
store.profile.coins ??= {}; store.profile.tutorialDone ??= false; store.profile.bestDrift ??= 0; store.profile.weeklies ??= [];
store.profile.cash ??= 0; store.profile.owned ??= []; store.profile.supporter ??= false;
store.profile.look = { ...DEFAULT_LOOK, ...store.profile.look };
// retired novelty cars: refund what they cost
{
  const p = store.profile;
  const gone = p.owned.filter(id => id in RETIRED_CARS);
  if (gone.length) {
    const refund = gone.reduce((n, id) => n + RETIRED_CARS[id], 0);
    p.owned = p.owned.filter(id => !(id in RETIRED_CARS));
    p.cash += refund;
    refundNotice = { cars: gone.length, cash: refund };
  }
  if ((p.look.body as string) in RETIRED_CARS) p.look.body = 'hatch';
}
if (shopCar(store.profile.look.body) && !ownsCar(store.profile.look.body as ShopBody)) store.profile.look.body = 'hatch';
if (store.profile.look.trail === 'stardust' && !store.profile.supporter) store.profile.look.trail = 'none';
store.saveProfile();

// ------------------------------------------------------------------ achievements
export interface Achievement { id: string; name: string; desc: string; check: (p: Profile) => boolean; }
export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first_finish', name: 'First Finish', desc: 'Finish any race', check: p => p.stats.finishes >= 1 },
  { id: 'daily_1', name: 'Daily Driver', desc: 'Complete a daily challenge', check: p => p.stats.dailies.length >= 1 },
  { id: 'daily_3', name: 'Regular', desc: 'Complete 3 different daily challenges', check: p => p.stats.dailies.length >= 3 },
  { id: 'daily_7', name: 'Devoted', desc: 'Complete 7 different daily challenges', check: p => p.stats.dailies.length >= 7 },
  { id: 'drift_500', name: 'Sideways', desc: 'Drift 500 m in total', check: p => p.stats.driftDistance >= 500 },
  { id: 'drift_3k', name: 'Drift King', desc: 'Drift 3 km in total', check: p => p.stats.driftDistance >= 3000 },
  { id: 'air_2', name: 'Frequent Flyer', desc: 'Stay airborne for 2 seconds', check: p => p.stats.maxAir >= 2 },
  { id: 'boost_20', name: 'Pad Hopper', desc: 'Hit 20 boost pads', check: p => p.stats.boosts >= 20 },
  { id: 'shortcut', name: 'Pathfinder', desc: 'Take a hidden shortcut', check: p => p.stats.shortcuts >= 1 },
  { id: 'biomes_4', name: 'Explorer', desc: 'Race in 4 different biomes', check: p => p.stats.biomes.length >= 4 },
  { id: 'races_10', name: 'Road Warrior', desc: 'Start 10 races', check: p => p.stats.races >= 10 },
  { id: 'ghost', name: 'Ghostbuster', desc: 'Beat a ghost to the finish', check: p => p.stats.ghostsBeaten >= 1 },
  { id: 'multi', name: 'Social Racer', desc: 'Finish a multiplayer race', check: p => p.stats.multiFinishes >= 1 },
  { id: 'crash_25', name: 'Bumper Cars', desc: 'Have 25 big impacts', check: p => p.stats.crashes >= 25 },
  { id: 'gold', name: 'Golden Touch', desc: 'Earn a gold medal', check: p => Object.values(p.medals).some(m => m >= 3) },
  { id: 'author', name: 'Untouchable', desc: 'Beat an author time', check: p => Object.values(p.medals).some(m => m >= 4) },
  { id: 'coins_10', name: 'Treasure Hunter', desc: 'Find all 10 coins on one map', check: p => Object.values(p.coins).some(c => c.length >= 10) },
  { id: 'drift_score', name: 'Smoke Show', desc: 'Score 20,000 in a drift run', check: p => p.bestDrift >= 20000 },
  { id: 'weekly', name: 'Weekend Warrior', desc: 'Finish a weekly challenge', check: p => p.weeklies.length >= 1 },
  { id: 'school', name: 'Graduate', desc: 'Finish the tutorial', check: p => p.tutorialDone },
  { id: 'level_10', name: 'Veteran', desc: 'Reach level 10', check: p => levelOf(p.xp) >= 10 },
];

export function checkAchievements(): Achievement[] {
  const p = store.profile, got: Achievement[] = [];
  for (const a of ACHIEVEMENTS) if (!p.achievements[a.id] && a.check(p)) { p.achievements[a.id] = Date.now(); got.push(a); }
  if (got.length) store.saveProfile();
  return got;
}

// ------------------------------------------------------------------ garage items (cosmetic only)
export interface Item<T> { id: T; name: string; req?: string; }
export const BODIES: Item<BodyKind>[] = [
  { id: 'hatch', name: 'Pip Hatch' }, { id: 'coupe', name: 'Dart Coupé', req: 'first_finish' },
  { id: 'wagon', name: 'Ramble Wagon', req: 'daily_3' }, { id: 'pickup', name: 'Haul Pickup', req: 'drift_500' },
  { id: 'van', name: 'Bumble Van', req: 'air_2' },
];
export const WHEELS: Item<WheelStyle>[] = [
  { id: 'classic', name: 'Classic Hubcap' }, { id: 'steelie', name: 'Steelies' },
  { id: 'sport', name: 'Sport Spokes', req: 'shortcut' }, { id: 'offroad', name: 'Trail Grippers', req: 'biomes_4' },
];
/** Bought, or a supporter thank-you car while supporting. */
export function ownsCar(id: ShopBody): boolean {
  return store.profile.owned.includes(id) || (!!shopCar(id)?.supporter && store.profile.supporter);
}

export const TRAILS: Item<CarLook['trail']>[] = [
  { id: 'stardust', name: 'Stardust', req: 'supporter' },
  { id: 'none', name: 'None' }, { id: 'smoke', name: 'Smoke Puff', req: 'drift_500' },
  { id: 'sparkle', name: 'Sparkles', req: 'boost_20' }, { id: 'rainbow', name: 'Rainbow', req: 'ghost' }, { id: 'fire', name: 'Flames', req: 'daily_7' },
];
export const ACCESSORIES: Item<Accessory>[] = [
  { id: 'none', name: 'None' }, { id: 'roofrack', name: 'Roof Rack' }, { id: 'roofbox', name: 'Roof Box' },
  { id: 'spoiler', name: 'Ducktail Spoiler', req: 'first_finish' }, { id: 'flag', name: 'Antenna Flag', req: 'multi' },
  { id: 'bullbar', name: 'Bull Bar', req: 'crash_25' }, { id: 'lightbar', name: 'Light Bar', req: 'races_10' },
];
export const PAINTS = [
  0xf2b632, 0xffd23f, 0xef6a4c, 0xe8503a, 0xd8322a, 0x9b1d2a, 0xff8fb1, 0xb85cd6, 0x6b3fd6, 0x2f4fd8, 0x3d9be9, 0x2ec4b6,
  0x1f8a5a, 0x4fbf6a, 0x9acd32, 0x8a6a4a, 0xc9a26b, 0xf4f1e8, 0xc9ccd2, 0x9fb4c8, 0x5b6470, 0x2f2f38, 0x14161a, 0xff7a1a,
];
export const FINISHES: Item<Finish>[] = [
  { id: 'gloss', name: 'Gloss' }, { id: 'metallic', name: 'Metallic' }, { id: 'matte', name: 'Matte', req: 'lvl:2' },
  { id: 'pearl', name: 'Pearl', req: 'lvl:4' }, { id: 'chrome', name: 'Chrome', req: 'lvl:8' },
];
export const RIM_STYLES: Item<RimStyle | 'default'>[] = [
  { id: 'default', name: 'Stock' }, { id: 'five', name: 'Five Spoke' }, { id: 'multi', name: 'Mesh' }, { id: 'steel', name: 'Steelies' },
  { id: 'deep', name: 'Deep Dish', req: 'lvl:3' }, { id: 'lug', name: 'Off-Road', req: 'lvl:5' },
];
export const RIM_COLORS = [0xc4c8ce, 0xe9e4d4, 0x24272c, 0x50555c, 0xd4a94a, 0x9a6a3a, 0xd8322a, 0x2f6fdf, 0x2ec4b6, 0xf2b632];
/** underglow colours (unlocked at level 3) */
export const GLOWS = [0x2ef2ff, 0xff2ec8, 0x6aff3a, 0xffc42e, 0x7a5cff, 0xff3a3a, 0xffffff];
export const GLOW_REQ = 'lvl:3';

export const STRIPES: Item<Stripe>[] = [
  { id: 'none', name: 'None' }, { id: 'side', name: 'Side Stripe' }, { id: 'racing', name: 'Racing Stripes', req: 'lvl:2' }, { id: 'twotone', name: 'Two-Tone', req: 'lvl:4' },
];
export const STICKERS: Item<Sticker>[] = [
  { id: 'none', name: 'None' }, { id: 'star', name: 'Star' }, { id: 'flame', name: 'Flame', req: 'lvl:3' }, { id: 'bolt', name: 'Lightning', req: 'lvl:5' }, { id: 'heart', name: 'Heart', req: 'lvl:7' },
];
export const CLASS_REQ: Record<CarClass, string | undefined> = { rally: undefined, muscle: 'lvl:3', buggy: 'lvl:5' };

/** req is an achievement id or 'lvl:N' */
export const isUnlocked = (req?: string) => !req || (req === 'supporter' ? store.profile.supporter : req.startsWith('lvl:') ? levelOf(store.profile.xp) >= +req.slice(4) : !!store.profile.achievements[req]);
export const reqLabel = (req: string | undefined, achName: (id: string) => string) => !req ? '' : req === 'supporter' ? 'Supporter thank-you' : req.startsWith('lvl:') ? `Reach level ${req.slice(4)}` : achName(req);

/** Add in-game money. */
export function addCash(n: number) {
  store.profile.cash += Math.max(0, Math.round(n));
  store.saveProfile();
}

/** Buy a shop car if affordable and not already owned. */
export function buyCar(id: ShopBody): boolean {
  const car = shopCar(id), p = store.profile;
  if (!car || car.supporter || p.owned.includes(id) || p.cash < car.price) return false;
  p.cash -= car.price;
  p.owned.push(id);
  store.saveProfile();
  return true;
}

/** Award XP; returns levels gained. */
export function addXp(n: number): number {
  const before = levelOf(store.profile.xp);
  store.profile.xp += Math.max(0, Math.round(n));
  store.saveProfile();
  return levelOf(store.profile.xp) - before;
}
