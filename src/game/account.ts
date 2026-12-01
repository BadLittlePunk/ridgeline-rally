// Server-driven extras: Google sign-in with cloud saves, admin car overrides and gifts, announcements.
import { api } from '../platform';
import { store, saveListeners, addCash } from './storage';
import { SHOP_CARS, shopCar } from '../vehicle/shopCars';
import type { CarStats } from '../vehicle/physics';

export interface ServerConfig { supportUrl: string; redeem: boolean; googleClientId: string; announce: string; admin: boolean }
let cfg: Promise<ServerConfig | null> | null = null;
/** /api/config, fetched once (pass fresh to re-read, e.g. for a new announcement) */
export function serverConfig(fresh = false): Promise<ServerConfig | null> {
  if (!cfg || fresh) cfg = fetch(api('/api/config'), { signal: AbortSignal.timeout(4000) }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  return cfg;
}

// ------------------------------------------------------------------ car overrides (admin panel)
export type CarOverrides = Record<string, { stats?: CarStats; price?: number }>;
/** the stats and prices the game ships with, so overrides can be reset */
export const CAR_DEFAULTS: Record<string, { stats: CarStats; price: number }> = Object.fromEntries(SHOP_CARS.map(c => [c.id, { stats: { ...c.stats }, price: c.price }]));
export let carOverrides: CarOverrides = {};
export function applyCarOverrides(o: CarOverrides) {
  carOverrides = o || {};
  for (const c of SHOP_CARS) {
    const d = CAR_DEFAULTS[c.id], e = carOverrides[c.id];
    c.stats = { ...(e?.stats ?? d.stats) };
    c.price = e?.price ?? d.price;
  }
}
export async function loadCarOverrides() {
  try { const r = await fetch(api('/api/cars'), { signal: AbortSignal.timeout(2500) }); if (r.ok) applyCarOverrides(await r.json()); } catch { /* offline: shipped stats */ }
}

// ------------------------------------------------------------------ gifts (admin panel)
export interface Gift { cash: number; cars: string[]; note: string }
/** Collect any gift waiting for this player; returns it so the UI can say thanks. */
export async function collectGifts(): Promise<Gift | null> {
  try {
    const r = await fetch(api('/api/gifts/' + encodeURIComponent(store.profile.id)));
    if (!r.ok) return null;
    const g: Gift | null = await r.json();
    if (!g) return null;
    if (g.cash) addCash(g.cash);
    for (const id of g.cars || []) { const c = shopCar(id); if (c && !c.supporter && !store.profile.owned.includes(c.id)) store.profile.owned.push(c.id); }
    store.saveProfile();
    return g;
  } catch { return null; }
}

// ------------------------------------------------------------------ Google account + cloud save
const KEY = 'ridgeline:account';
export interface Account { token: string; name: string; picture: string }
export const account = {
  get current(): Account | null { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } },
  set(a: Account | null) { if (a) localStorage.setItem(KEY, JSON.stringify(a)); else localStorage.removeItem(KEY); },
};

function localSave() {
  let tracks = null; try { tracks = JSON.parse(localStorage.getItem('ridgeline:tracks') || 'null'); } catch { /* none */ }
  return { profile: store.profile, settings: store.settings, tracks };
}

export async function pushSave(): Promise<boolean> {
  const a = account.current; if (!a) return false;
  try {
    const r = await fetch(api('/api/cloud'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-account-token': a.token }, body: JSON.stringify(localSave()) });
    if (r.status === 401) account.set(null);
    return r.ok;
  } catch { return false; }
}

let syncTimer = 0;
/** save to the cloud a few seconds after the last change */
export function queueSync() { if (!account.current) return; clearTimeout(syncTimer); syncTimer = window.setTimeout(pushSave, 4000); }
saveListeners.push(queueSync);

/**
 * Finish a Google sign-in. If the account already has progress that is further along than this device,
 * it is loaded ('loaded': the page should reload); otherwise this device's progress is saved to it.
 */
export async function signInWithGoogle(credential: string): Promise<'loaded' | 'saved' | 'error'> {
  try {
    const r = await fetch(api('/api/auth/google'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential }) });
    if (!r.ok) return 'error';
    const d = await r.json();
    account.set({ token: d.token, name: d.name, picture: d.picture });
    const cloud = d.cloud;
    if (cloud?.profile && (cloud.profile.xp ?? 0) > (store.profile.xp ?? 0)) {
      localStorage.setItem('ridgeline:profile', JSON.stringify(cloud.profile));
      if (cloud.settings) localStorage.setItem('ridgeline:settings', JSON.stringify(cloud.settings));
      if (cloud.tracks) localStorage.setItem('ridgeline:tracks', JSON.stringify(cloud.tracks));
      return 'loaded';
    }
    await pushSave();
    return 'saved';
  } catch { return 'error'; }
}

export function signOut() { clearTimeout(syncTimer); account.set(null); (window as any).google?.accounts?.id?.disableAutoSelect?.(); }

let gis: Promise<any> | null = null;
let onCredential: (c: string) => void = () => {};
/** Load Google's sign-in library and draw its button into `el`. */
export async function renderGoogleButton(el: HTMLElement, clientId: string, cb: (credential: string) => void) {
  onCredential = cb;
  gis ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => {
      const g = (window as any).google;
      g.accounts.id.initialize({ client_id: clientId, callback: (resp: { credential: string }) => onCredential(resp.credential), auto_select: false, ux_mode: 'popup' });
      resolve(g);
    };
    s.onerror = () => reject(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
  const g = await gis;
  g.accounts.id.renderButton(el, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', logo_alignment: 'left' });
}
