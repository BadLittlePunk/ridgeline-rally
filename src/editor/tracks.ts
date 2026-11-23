// Saved custom tracks, share-link encoding and stable track ids (used as leaderboard seeds).
import type { TrackDef } from '../world/gen';
import { hashString } from '../world/rng';

export interface SavedTrack { id: string; def: TrackDef; updated: number; }

const KEY = 'ridgeline:tracks';

export function blankTrack(): TrackDef {
  return { v: 1, name: 'My Track', biome: 'green', terrain: Math.random().toString(36).slice(2, 8), points: [], ramps: [], pads: [] };
}

/** Round coordinates so ids and links stay short and stable. */
export function normalise(def: TrackDef): TrackDef {
  const r = (n: number) => Math.round(n * 10) / 10;
  return {
    v: 1, name: (def.name || 'Untitled').slice(0, 40), biome: def.biome, terrain: String(def.terrain).slice(0, 24),
    points: def.points.map(([x, z]) => [r(x), r(z)] as [number, number]).slice(0, 80),
    ramps: def.ramps.map(([x, z, b]) => [r(x), r(z), b ? 1 : 0] as [number, number, number]).slice(0, 30),
    pads: def.pads.map(([x, z]) => [r(x), r(z)] as [number, number]).slice(0, 30),
    ...(def.surface ? { surface: def.surface } : {}),
  };
}

/** Same layout => same id, so everyone driving a shared track shares a leaderboard. The name is not part of it. */
export function trackSeed(def: TrackDef): string {
  const n = normalise(def);
  const key = JSON.stringify([n.biome, n.terrain, n.points, n.ramps, n.pads, n.surface ?? '']);
  return 'track-' + hashString(key).toString(36) + hashString(key + '#').toString(36);
}

export function encodeTrack(def: TrackDef): string {
  const json = JSON.stringify(normalise(def));
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  bytes.forEach(b => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeTrack(code: string): TrackDef | null {
  try {
    const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
    const json = new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    const d = JSON.parse(json);
    if (!d || !Array.isArray(d.points) || typeof d.biome !== 'string') return null;
    return normalise({ v: 1, name: d.name, biome: d.biome, terrain: d.terrain ?? 'x', points: d.points, ramps: d.ramps ?? [], pads: d.pads ?? [], surface: d.surface });
  } catch { return null; }
}

export function shareLink(def: TrackDef): string {
  return `${location.origin}${location.pathname}?track=${encodeTrack(def)}`;
}

export const savedTracks = {
  list(): SavedTrack[] {
    try { return (JSON.parse(localStorage.getItem(KEY) || '[]') as SavedTrack[]).sort((a, b) => b.updated - a.updated); } catch { return []; }
  },
  save(id: string | null, def: TrackDef): string {
    const all = this.list().filter(t => t.id !== id);
    const nid = id ?? Math.random().toString(36).slice(2, 10);
    all.push({ id: nid, def: normalise(def), updated: Date.now() });
    localStorage.setItem(KEY, JSON.stringify(all));
    return nid;
  },
  remove(id: string) {
    localStorage.setItem(KEY, JSON.stringify(this.list().filter(t => t.id !== id)));
  },
};
