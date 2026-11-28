// Online services: leaderboards/ghost storage over HTTP and real-time rooms over WebSocket.
import type { RunData } from './ghost';
import type { CarLook } from '../vehicle/carModel';
import { store } from './storage';
import { api, wsUrl } from '../platform';

export interface BoardEntry { id: string; name: string; time: number; date: string; hasGhost?: boolean; rank?: number; club?: string; supporter?: boolean; }
export interface ScoreEntry { id: string; name: string; score: number; club?: string; rank?: number; supporter?: boolean; }
export interface HubTrack { id: string; name: string; author: string; def: import('../world/gen').TrackDef; plays: number; votes: number; rating: number; created: string; }

export interface RoomPlayer { id: string; name: string; look: CarLook; finished?: number | null; progress?: number; supporter?: boolean; }
export interface RoomInfo { code: string; seed: string; biome?: string; host: string; isPublic: boolean; state: 'lobby' | 'countdown' | 'racing' | 'results'; startAt: number; players: RoomPlayer[]; }

export const net = {
  online: false,
  async ping(): Promise<boolean> {
    try {
      const r = await fetch(api('/api/health'), { signal: AbortSignal.timeout(2000) });
      this.online = r.ok;
    } catch { this.online = false; }
    return this.online;
  },
  async leaderboard(seed: string): Promise<{ entries: BoardEntry[]; online: boolean }> {
    if (this.online) {
      try {
        const r = await fetch(api(`/api/leaderboard/${encodeURIComponent(seed)}`));
        if (r.ok) return { entries: await r.json(), online: true };
      } catch { /* fall through */ }
    }
    return { entries: store.localBoard(seed).map(e => ({ ...e, hasGhost: e.id === store.profile.id })), online: false };
  },
  async ghost(seed: string, id: string): Promise<RunData | null> {
    if (id === store.profile.id) { const g = store.ghost(seed); if (g) return g; }
    if (!this.online) return null;
    try {
      const r = await fetch(api(`/api/ghost/${encodeURIComponent(seed)}/${encodeURIComponent(id)}`));
      return r.ok ? await r.json() : null;
    } catch { return null; }
  },
  async submit(run: RunData): Promise<{ rank: number | null; total: number; wr: number | null; wrName?: string | null }> {
    store.addLocalBoard(run.seed, { name: run.name, time: run.time, id: store.profile.id, date: new Date().toISOString() });
    if (this.online) {
      try {
        const r = await fetch(api('/api/run'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...run, id: store.profile.id, club: store.profile.club }) });
        if (r.ok) return await r.json();
      } catch { /* offline */ }
    }
    const b = store.localBoard(run.seed);
    const rank = b.findIndex(e => e.id === store.profile.id) + 1;
    return { rank: rank || null, total: b.length, wr: b[0]?.time ?? null };
  },
};

export interface RecordEvent { seed: string; id: string; name: string; time: number; prevId: string | null; prevName: string | null; prevTime: number | null; at: number }
export interface TopRun extends RunData { rank: number; club?: string }

/** New track records since a time (for the pop-up) and the top runs of a track with their ghosts. */
export const records = {
  async since(t: number): Promise<{ now: number; records: RecordEvent[] } | null> {
    if (!net.online) return null;
    try { const r = await fetch(api(`/api/records?since=${t}`)); return r.ok ? await r.json() : null; } catch { return null; }
  },
  async topGhosts(seed: string, n = 100): Promise<TopRun[]> {
    const r = await fetch(api(`/api/ghosts/${encodeURIComponent(seed)}?n=${n}`));
    if (!r.ok) throw new Error('Could not load the replays');
    return (await r.json()).map((x: TopRun) => ({ ...x, seed }));
  },
};

export const hub = {
  async post(url: string, body: object) {
    const r = await fetch(api(url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    return r.json();
  },
  async scores(seed: string): Promise<{ entries: ScoreEntry[]; online: boolean }> {
    if (net.online) { try { const r = await fetch(api(`/api/scores/${encodeURIComponent(seed)}`)); if (r.ok) return { entries: await r.json(), online: true }; } catch { /* offline */ } }
    const local = JSON.parse(localStorage.getItem('ridgeline:dscore:' + seed) || '[]') as ScoreEntry[];
    return { entries: local, online: false };
  },
  async submitScore(seed: string, score: number): Promise<{ rank: number | null; total: number; best: number | null }> {
    const me = { id: store.profile.id, name: store.profile.name, score, club: store.profile.club };
    const key = 'ridgeline:dscore:' + seed;
    const local = (JSON.parse(localStorage.getItem(key) || '[]') as ScoreEntry[]).filter(e => e.id !== me.id || e.score > score);
    if (!local.some(e => e.id === me.id)) local.push(me);
    local.sort((a, b) => b.score - a.score);
    localStorage.setItem(key, JSON.stringify(local.slice(0, 50)));
    if (net.online) { try { return await this.post('/api/score', { seed, ...me }); } catch { /* offline */ } }
    return { rank: local.findIndex(e => e.id === me.id) + 1, total: local.length, best: local[0]?.score ?? null };
  },
  async tracks(sort: 'top' | 'new'): Promise<HubTrack[]> { const r = await fetch(api(`/api/tracks?sort=${sort}`)); return r.ok ? r.json() : []; },
  async today(): Promise<HubTrack | null> { try { const r = await fetch(api('/api/tracks/today')); return r.ok ? r.json() : null; } catch { return null; } },
  async publish(def: import('../world/gen').TrackDef): Promise<string> { return (await this.post('/api/tracks', { def, author: store.profile.name, authorId: store.profile.id })).id; },
  async rate(id: string, stars: number): Promise<HubTrack> { return this.post(`/api/tracks/${id}/rate`, { voter: store.profile.id, stars }); },
  async played(id: string) { try { await this.post(`/api/tracks/${id}/play`, {}); } catch { /* ignore */ } },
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
      let ws: WebSocket;
      try { ws = new WebSocket(wsUrl()); } catch { return resolve(false); }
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
  chat(text: string) { this.send({ t: 'chat', text }); }
  emote(e: string) { this.send({ t: 'emote', e }); }
  /** throttled pose broadcast (~15 Hz) */
  pose(dt: number, p: number[], q: number[], v: number[], progress: number) {
    this.sendTimer += dt;
    if (this.sendTimer < 1 / 15) return;
    this.sendTimer = 0;
    this.send({ t: 'pose', p, q, v, pr: progress });
  }
}
