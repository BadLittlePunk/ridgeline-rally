// Online services: leaderboards/ghost storage over HTTP and real-time rooms over WebSocket.
import type { RunData } from './ghost';
import type { CarLook } from '../vehicle/carModel';
import { store } from './storage';

export interface BoardEntry { id: string; name: string; time: number; date: string; hasGhost?: boolean; rank?: number; }

export interface RoomPlayer { id: string; name: string; look: CarLook; finished?: number | null; progress?: number; }
export interface RoomInfo { code: string; seed: string; biome?: string; host: string; isPublic: boolean; state: 'lobby' | 'countdown' | 'racing' | 'results'; startAt: number; players: RoomPlayer[]; }

export const net = {
  online: false,
  async ping(): Promise<boolean> {
    try {
      const r = await fetch('/api/health', { signal: AbortSignal.timeout(2000) });
      this.online = r.ok;
    } catch { this.online = false; }
    return this.online;
  },
  async leaderboard(seed: string): Promise<{ entries: BoardEntry[]; online: boolean }> {
    if (this.online) {
      try {
        const r = await fetch(`/api/leaderboard/${encodeURIComponent(seed)}`);
        if (r.ok) return { entries: await r.json(), online: true };
      } catch { /* fall through */ }
    }
    return { entries: store.localBoard(seed).map(e => ({ ...e, hasGhost: e.id === store.profile.id })), online: false };
  },
  async ghost(seed: string, id: string): Promise<RunData | null> {
    if (id === store.profile.id) { const g = store.ghost(seed); if (g) return g; }
    if (!this.online) return null;
    try {
      const r = await fetch(`/api/ghost/${encodeURIComponent(seed)}/${encodeURIComponent(id)}`);
      return r.ok ? await r.json() : null;
    } catch { return null; }
  },
  async submit(run: RunData): Promise<{ rank: number | null; total: number; wr: number | null }> {
    store.addLocalBoard(run.seed, { name: run.name, time: run.time, id: store.profile.id, date: new Date().toISOString() });
    if (this.online) {
      try {
        const r = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...run, id: store.profile.id }) });
        if (r.ok) return await r.json();
      } catch { /* offline */ }
    }
    const b = store.localBoard(run.seed);
    const rank = b.findIndex(e => e.id === store.profile.id) + 1;
    return { rank: rank || null, total: b.length, wr: b[0]?.time ?? null };
  },
};

type Handler = (msg: any) => void;

export class Multiplayer {
  ws: WebSocket | null = null;
  room: RoomInfo | null = null;
  handlers: Record<string, Handler[]> = {};
  connected = false;
  private sendTimer = 0;

  on(t: string, h: Handler) { (this.handlers[t] ??= []).push(h); }
  private emit(t: string, m: any) { (this.handlers[t] ?? []).forEach(h => h(m)); }

  connect(): Promise<boolean> {
    return new Promise(resolve => {
      if (this.ws && this.connected) return resolve(true);
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      let ws: WebSocket;
      try { ws = new WebSocket(`${proto}://${location.host}/ws`); } catch { return resolve(false); }
      this.ws = ws;
      const to = setTimeout(() => { if (!this.connected) { ws.close(); resolve(false); } }, 3000);
      ws.onopen = () => {
        this.connected = true; clearTimeout(to);
        this.send({ t: 'hello', id: store.profile.id, name: store.profile.name, look: store.profile.look });
        resolve(true);
      };
      ws.onclose = () => { this.connected = false; this.room = null; this.emit('disconnect', {}); };
      ws.onerror = () => { clearTimeout(to); resolve(false); };
      ws.onmessage = ev => {
        let m: any; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === 'room') this.room = m.room;
        this.emit(m.t, m);
      };
    });
  }
  send(m: object) { if (this.ws && this.connected) this.ws.send(JSON.stringify(m)); }
  quickJoin(seed: string) { this.send({ t: 'quick', seed }); }
  create(seed: string, isPublic: boolean) { this.send({ t: 'create', seed, isPublic }); }
  join(code: string) { this.send({ t: 'join', code: code.toUpperCase() }); }
  leave() { this.send({ t: 'leave' }); this.room = null; }
  start() { this.send({ t: 'start' }); }
  finish(time: number) { this.send({ t: 'finish', time }); }
  /** throttled pose broadcast (~15 Hz) */
  pose(dt: number, p: number[], q: number[], v: number[], progress: number) {
    this.sendTimer += dt;
    if (this.sendTimer < 1 / 15) return;
    this.sendTimer = 0;
    this.send({ t: 'pose', p, q, v, pr: progress });
  }
}
