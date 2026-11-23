// DOM user interface: menus, modals, garage, HUD, results, replay controls, toasts.
import { Game, State, fmtTime, todayKey, dailySeed, dailyNumber, biomeForSeed, Mode } from '../game/game';
import { store, ACHIEVEMENTS, BODIES, WHEELS, TRAILS, ACCESSORIES, PAINTS, isUnlocked, Item } from '../game/storage';
import { net, RoomInfo, BoardEntry } from '../game/net';
import type { TrackEditor } from '../editor/editor';
import { savedTracks, decodeTrack, trackSeed } from '../editor/tracks';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export class UI {
  private screens = ['menu', 'modal', 'garage', 'hud', 'pause', 'results', 'replayBar', 'lobby', 'loading', 'editor'];
  editor!: TrackEditor;
  private deltaTimer = 0;
  private gtab = 'body';
  private mpResults: { name: string; time: number }[] = [];
  private returnTo: 'menu' | 'pause' | 'results' | null = null;

  constructor(private game: Game) {
    game.ui = {
      state: s => this.onState(s),
      loading: (t, p) => { $('loadText').textContent = t; $('loadBar').style.width = p + '%'; },
      finished: info => this.showResults(info),
      toast: (t, s) => this.toast(t, s),
      delta: ms => this.showDelta(ms),
      room: r => this.renderRoom(r),
      mpFinish: (name, time) => { this.mpResults.push({ name, time }); this.toast(`🏁 ${name}`, `finished in ${fmtTime(time)}`); this.renderMpResults(); },
    };
    document.addEventListener('click', e => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!el) return;
      this.game.audio.ensure();
      this.game.audio.click();
      this.action(el.dataset.act!, el);
    });
    document.addEventListener('pointerdown', () => this.game.audio.ensure(), { once: true });
    game.input.on('pause', () => this.togglePause());
    game.input.bindTouch($('touch'));
    $('garageTabs').addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-gtab]'); if (!b) return;
      this.gtab = b.dataset.gtab!;
      $('garageTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      this.renderGarage();
    });
    $<HTMLInputElement>('replaySeek').addEventListener('input', e => this.game.replaySeek(+(e.target as HTMLInputElement).value / 1000));
    this.hudLoop();
    setInterval(() => this.updateCountdown(), 1000);
  }

  // ------------------------------------------------------------------ state
  private show(...ids: string[]) { for (const s of this.screens) $(s).classList.toggle('hidden', !ids.includes(s)); }

  private onState(s: State) {
    const g = this.game;
    switch (s) {
      case 'loading': this.show('loading'); break;
      case 'menu': this.show('menu'); this.refreshMenu(); break;
      case 'garage': this.show('garage'); this.renderGarage(); break;
      case 'ready': case 'racing': case 'countdown':
        this.show('hud', ...(g.mode === 'multi' && s !== 'racing' ? ['lobby'] : []));
        break;
      case 'lobby': this.show('hud', 'lobby'); break;
      case 'finished': if (g.mode === 'multi') this.show('hud', 'results'); break;
      case 'replay': this.show('hud', 'replayBar'); break;
      case 'editor': this.show('editor'); break;
    }
    $('hudTrack').textContent = g.label;
    document.querySelectorAll<HTMLElement>('[data-trackonly]').forEach(el => el.classList.toggle('hidden', g.mode !== 'track' || !g.currentTrack));
    $('mpList').classList.toggle('hidden', g.mode !== 'multi' || !['racing', 'finished'].includes(s));
    $('minimap').classList.toggle('hidden', !store.settings.showMinimap);
  }

  private togglePause() {
    const g = this.game;
    if (!['ready', 'racing', 'lobby', 'countdown'].includes(g.state) && !g.paused) return;
    if (!$('modal').classList.contains('hidden')) { this.closeModal(); return; }
    g.setPaused(!g.paused);
    $('pause').classList.toggle('hidden', !g.paused);
  }

  // ------------------------------------------------------------------ actions
  private async action(act: string, el: HTMLElement) {
    const g = this.game;
    switch (act) {
      case 'play-daily': await this.playDaily(0); break;
      case 'practice': {
        const d = todayKey();
        if (g.seed !== dailySeed(d) || g.mode === 'multi') await g.load(dailySeed(d), 'practice', 'Practice', 'ready');
        else { g.mode = 'practice'; g.label = 'Practice'; g.restart(); }
        await g.loadGhost();
        this.toast('Practice mode', 'Times are not submitted to the leaderboard');
        break;
      }
      case 'random': {
        const seed = 'r-' + Math.random().toString(36).slice(2, 8);
        await g.load(seed, 'random', 'Seed ' + seed.slice(2), 'ready');
        break;
      }
      case 'open-seed': this.openSeed(); break;
      case 'open-past': this.openPast(); break;
      case 'open-board': this.openBoard(g.seed || dailySeed(todayKey())); break;
      case 'open-multi': this.openMulti(); break;
      case 'open-settings': this.openSettings(); break;
      case 'open-garage': g.setState('garage'); break;
      case 'open-builder': if (g.mode === 'multi') { g.mp.leave(); g.clearRemotes(); } await this.editor.open(); break;
      case 'open-tracks': this.openTracks(); break;
      case 'editor-exit': this.editor.close(); await this.quitToMenu(); break;
      case 'edit-track': {
        const t = g.currentTrack; if (!t) break;
        g.setPaused(false); $('pause').classList.add('hidden'); $('results').classList.add('hidden');
        if (g.state === 'replay') g.exitReplay();
        const saved = savedTracks.list().find(x => trackSeed(x.def) === trackSeed(t));
        await this.editor.open(t, saved?.id ?? null);
        break;
      }
      case 'close-garage': store.saveProfile(); g.rebuildCar(); g.setState('menu'); break;
      case 'close-modal': this.closeModal(); break;
      case 'pause': this.togglePause(); break;
      case 'resume': this.togglePause(); break;
      case 'restart': g.setPaused(false); $('pause').classList.add('hidden'); g.restart(); break;
      case 'recover': g.setPaused(false); $('pause').classList.add('hidden'); g.recover(); break;
      case 'toggle-ghost': g.toggleGhost(); break;
      case 'quit': await this.quitToMenu(); break;
      case 'retry': if (g.mode === 'multi') { $('results').classList.add('hidden'); g.restart(); } else { await g.loadGhost(); g.restart(); } break;
      case 'replay': g.startReplay(); break;
      case 'replay-exit': g.exitReplay(); g.setState('finished'); this.show('results'); break;
      case 'replay-speed': {
        if (!g.replay) break;
        const speeds = [1, 0.5, 0.25, 2];
        g.replay.speed = speeds[(speeds.indexOf(g.replay.speed) + 1) % speeds.length];
        el.textContent = g.replay.speed + '×';
        break;
      }
      case 'replay-cam': if (g.replay) g.replay.cinematic = !g.replay.cinematic; break;
      case 'mp-start': g.mp.start(); break;
      case 'mp-leave': g.mp.leave(); g.clearRemotes(); this.renderRoom(null); await this.quitToMenu(); break;
      case 'copy-invite': {
        const code = g.mp.room?.code; if (!code) break;
        const link = `${location.origin}${location.pathname}?room=${code}`;
        try { await navigator.clipboard.writeText(link); this.toast('Invite link copied', link); } catch { this.toast('Room code', code); }
        break;
      }
    }
  }

  async playDaily(daysAgo: number) {
    const d = todayKey(daysAgo);
    const n = dailyNumber(d);
    await this.game.load(dailySeed(d), daysAgo ? 'past' : 'daily', `#${n}${daysAgo ? ' · ' + d : ''}`, 'ready');
  }

  async quitToMenu() {
    const g = this.game;
    if (this.editor?.active) this.editor.close();
    g.setPaused(false);
    $('pause').classList.add('hidden');
    if (g.state === 'replay') g.exitReplay();
    if (g.mode === 'multi') { g.mp.leave(); g.clearRemotes(); }
    const d = dailySeed(todayKey());
    if (g.seed !== d || g.mode === 'multi') await g.load(d, 'daily', `#${dailyNumber(todayKey())}`, 'menu');
    else { g.mode = 'daily'; g.label = `#${dailyNumber(todayKey())}`; g.spawnAtStart(); g.setState('menu'); }
  }

  // ------------------------------------------------------------------ menu
  async refreshMenu() {
    const g = this.game;
    const d = todayKey();
    const seed = dailySeed(d);
    $('dailyNo').textContent = '#' + dailyNumber(d);
    $('dailyBiome').textContent = biomeForSeed(seed).name;
    $('profileName').textContent = store.profile.name;
    const rec = store.record(seed);
    $('dailyPB').textContent = fmtTime(rec?.best);
    // map thumbnail
    const c = $<HTMLCanvasElement>('dailyMap');
    const ctx = c.getContext('2d')!;
    if (g.minimapBase && g.seed === seed) { ctx.drawImage(g.minimapBase, 30, 30, 300, 300 * 110 / 150, 0, 0, 150, 110); }
    const online = await net.ping();
    $('netStatus').textContent = online ? '🟢 online' : '⚪ offline (local records)';
    const b = await net.leaderboard(seed);
    $('dailyWR').textContent = b.entries[0] ? `${fmtTime(b.entries[0].time)}` : '—';
    this.updateCountdown();
  }

  private updateCountdown() {
    const now = new Date();
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const s = Math.max(0, Math.floor((next - now.getTime()) / 1000));
    const el = $('dailyCountdown');
    if (el) el.textContent = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  // ------------------------------------------------------------------ modals
  private openModal(title: string, html: string, returnTo: 'menu' | 'pause' | 'results' | null = null) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modal').classList.remove('hidden');
    this.returnTo = returnTo;
  }
  private closeModal() { $('modal').classList.add('hidden'); }

  private openSeed() {
    this.openModal('Custom seed', `
      <div class="field">Seed (any text — everyone with the same seed gets the same world)<input type="text" id="seedIn" maxlength="40" placeholder="e.g. alpine-sunday" /></div>
      <div class="note">Biome is chosen from the seed. Try a few!</div>
      <button class="btn primary" id="seedGo">Generate &amp; drive</button>`);
    const go = async () => {
      const v = $<HTMLInputElement>('seedIn').value.trim().slice(0, 40) || 'ridgeline';
      this.closeModal();
      await this.game.load('c-' + v, 'custom', 'Seed ' + v, 'ready');
    };
    $('seedGo').onclick = go;
    $<HTMLInputElement>('seedIn').onkeydown = e => { if (e.key === 'Enter') go(); };
    $<HTMLInputElement>('seedIn').focus();
  }

  private openTracks() {
    const list = savedTracks.list();
    const rows = list.map(t => {
      const rec = store.record(trackSeed(t.def));
      return `<div class="row"><span class="nm">${esc(t.def.name)}<small class="muted"> · ${t.def.points.length} pts</small></span><span class="tm">${rec ? fmtTime(rec.best) : ''}</span>
        <button class="btn small primary" data-tplay="${t.id}">Race</button><button class="btn small" data-tedit="${t.id}">Edit</button><button class="btn small" data-tdel="${t.id}">✕</button></div>`;
    }).join('');
    this.openModal('My tracks', `${rows || '<div class="note">No saved tracks yet — build one in the Track Builder!</div>'}
      <div class="field">Open a shared track link<input type="text" id="tCode" placeholder="Paste a ?track=… link" /></div>
      <div class="btn-row"><button class="btn" id="tOpen">Race shared track</button><button class="btn primary" id="tNew">🛠 New track</button></div>`);
    const find = (id: string) => list.find(t => t.id === id)!;
    $('modalBody').querySelectorAll<HTMLElement>('[data-tplay]').forEach(b => b.onclick = async () => { const t = find(b.dataset.tplay!); this.closeModal(); await this.game.load(trackSeed(t.def), 'track', t.def.name, 'ready', t.def); });
    $('modalBody').querySelectorAll<HTMLElement>('[data-tedit]').forEach(b => b.onclick = async () => { const t = find(b.dataset.tedit!); this.closeModal(); await this.editor.open(t.def, t.id); });
    $('modalBody').querySelectorAll<HTMLElement>('[data-tdel]').forEach(b => b.onclick = () => {
      const t = find(b.dataset.tdel!);
      if (!confirm(`Delete "${t.def.name}"? This can't be undone.`)) return;
      savedTracks.remove(t.id); this.openTracks();
    });
    $('tNew').onclick = async () => { this.closeModal(); await this.editor.open(); };
    $('tOpen').onclick = async () => {
      const v = $<HTMLInputElement>('tCode').value.trim();
      const code = v.includes('track=') ? v.split('track=')[1].split('&')[0] : v;
      const def = decodeTrack(code);
      if (!def) { this.toast('That link doesn\'t contain a track'); return; }
      this.closeModal();
      await this.game.load(trackSeed(def), 'track', def.name, 'ready', def);
    };
  }

  private openPast() {
    let html = '';
    for (let i = 1; i <= 21; i++) {
      const d = todayKey(i);
      const n = dailyNumber(d);
      if (n < 1) break;
      const rec = store.record(dailySeed(d));
      html += `<div class="row clickable" data-past="${i}"><span class="rank">#${n}</span><span class="nm">${d} · ${biomeForSeed(dailySeed(d)).name}</span><span class="tm">${rec ? fmtTime(rec.best) : 'not raced'}</span></div>`;
    }
    this.openModal('Previous challenges', html || '<div class="note">No previous days yet.</div>');
    $('modalBody').querySelectorAll<HTMLElement>('[data-past]').forEach(r => r.onclick = async () => { this.closeModal(); await this.playDaily(+r.dataset.past!); });
  }

  async openBoard(seed: string) {
    const g = this.game;
    const isDaily = seed.startsWith('daily-');
    const title = isDaily ? `Leaderboard · #${dailyNumber(seed.slice(6))}` : `Leaderboard · ${g.label || seed}`;
    this.openModal(title, `<div class="tabs" id="boardTabs"><button class="on" data-bt="all">Global</button><button data-bt="friends">Friends</button></div><div id="boardList"><div class="note">Loading…</div></div>`);
    const res = await net.leaderboard(seed);
    const render = (filter: string) => {
      const friends = new Set(store.profile.friends.map(f => f.id));
      let entries: BoardEntry[] = res.entries.map((e, i) => ({ ...e, rank: e.rank ?? i + 1 }));
      if (filter === 'friends') entries = entries.filter(e => friends.has(e.id) || e.id === store.profile.id);
      const me = store.profile.id;
      const rows = entries.map(e => `
        <div class="row ${e.id === me ? 'me' : ''}">
          <span class="rank">${e.rank}</span><span class="nm">${esc(e.name)}</span><span class="tm">${fmtTime(e.time)}</span>
          ${e.hasGhost !== false ? `<button class="btn small" data-ghost="${esc(e.id)}">Race ghost</button>` : ''}
          ${e.id !== me ? `<button class="btn small" data-friend="${esc(e.id)}" data-name="${esc(e.name)}">${friends.has(e.id) ? '★' : '☆'}</button>` : ''}
        </div>`).join('');
      $('boardList').innerHTML = (res.online ? '' : '<div class="note">Server offline — showing local records on this device.</div>') + (rows || '<div class="note">No times yet. Be the first!</div>');
      $('boardList').querySelectorAll<HTMLElement>('[data-ghost]').forEach(b => b.onclick = async () => {
        g.customGhost = { seed, id: b.dataset.ghost! };
        this.closeModal();
        if (g.seed !== seed) {
          const mode: Mode = isDaily ? (seed === dailySeed(todayKey()) ? 'daily' : 'past') : g.mode;
          await g.load(seed, mode, isDaily ? `#${dailyNumber(seed.slice(6))}` : g.label, 'ready');
        } else { await g.loadGhost(); g.restart(); }
        $('results').classList.add('hidden');
        this.onState(g.state);
        this.toast('Ghost loaded', 'Racing against ' + b.closest('.row')!.querySelector('.nm')!.textContent);
      });
      $('boardList').querySelectorAll<HTMLElement>('[data-friend]').forEach(b => b.onclick = () => {
        const id = b.dataset.friend!, name = b.dataset.name!;
        const f = store.profile.friends;
        const i = f.findIndex(x => x.id === id);
        if (i >= 0) f.splice(i, 1); else f.push({ id, name });
        store.saveProfile();
        render(filter);
      });
    };
    render('all');
    $('boardTabs').querySelectorAll<HTMLElement>('[data-bt]').forEach(b => b.onclick = () => {
      $('boardTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      render(b.dataset.bt!);
    });
  }

  private openSettings() {
    const s = store.settings, p = store.profile;
    this.openModal('Settings', `
      <div class="field">Driver name<input type="text" id="setName" maxlength="20" value="${esc(p.name)}" /></div>
      <div class="field">Graphics quality<select id="setQ"><option value="high">High</option><option value="medium">Medium</option><option value="low">Low (fast)</option></select></div>
      <div class="field">Volume<input type="range" id="setVol" min="0" max="1" step="0.05" value="${s.volume}" /></div>
      <div class="field">Field of view <span id="fovV">${s.fov}°</span><input type="range" id="setFov" min="55" max="90" step="1" value="${s.fov}" /></div>
      <div class="field">Ghost to race<select id="setGhost"><option value="pb">My personal best</option><option value="wr">World record</option><option value="none">No ghost</option></select></div>
      <div class="field">Speed units<select id="setUnits"><option value="kmh">km/h</option><option value="mph">mph</option></select></div>
      <label class="check"><input type="checkbox" id="setMap" ${s.showMinimap ? 'checked' : ''}/> Show minimap</label>
      <label class="check"><input type="checkbox" id="setDyn" ${s.dynamicRes ? 'checked' : ''}/> Dynamic resolution (smoother on slower computers)</label>
      <label class="check"><input type="checkbox" id="setShowGhost" ${s.showGhost ? 'checked' : ''}/> Show ghost car</label>
      <button class="btn primary" id="setSave">Save</button>
      <div class="note">Quality changes rebuild the current map.</div>`);
    $<HTMLSelectElement>('setQ').value = s.quality;
    $<HTMLSelectElement>('setGhost').value = s.ghostTarget === 'custom' ? 'pb' : s.ghostTarget;
    $<HTMLSelectElement>('setUnits').value = s.units;
    $<HTMLInputElement>('setVol').oninput = e => this.game.audio.setVolume(+(e.target as HTMLInputElement).value);
    $<HTMLInputElement>('setFov').oninput = e => { $('fovV').textContent = (e.target as HTMLInputElement).value + '°'; };
    $('setSave').onclick = async () => {
      const g = this.game;
      const q = $<HTMLSelectElement>('setQ').value as typeof s.quality;
      const qChanged = q !== s.quality;
      p.name = $<HTMLInputElement>('setName').value.trim().slice(0, 20) || p.name;
      s.quality = q;
      s.volume = +$<HTMLInputElement>('setVol').value;
      s.fov = +$<HTMLInputElement>('setFov').value;
      const gt = $<HTMLSelectElement>('setGhost').value as typeof s.ghostTarget;
      const ghostChanged = gt !== s.ghostTarget;
      s.ghostTarget = gt;
      s.units = $<HTMLSelectElement>('setUnits').value as typeof s.units;
      s.showMinimap = $<HTMLInputElement>('setMap').checked;
      s.dynamicRes = $<HTMLInputElement>('setDyn').checked;
      s.showGhost = $<HTMLInputElement>('setShowGhost').checked;
      g.ghostVisible = s.showGhost;
      store.saveSettings(); store.saveProfile();
      g.audio.setVolume(s.volume);
      if (g.chase) g.chase.baseFov = s.fov;
      g.mp.send({ t: 'look', look: p.look, name: p.name });
      this.closeModal();
      $('profileName').textContent = p.name;
      $('minimap').classList.toggle('hidden', !s.showMinimap);
      if (ghostChanged) { g.customGhost = null; await g.loadGhost(); }
      if (qChanged && g.world) {
        g.applyQuality();
        const wasPaused = g.paused;
        g.setPaused(false); $('pause').classList.add('hidden');
        const st = g.state === 'menu' ? 'menu' : g.mode === 'multi' ? 'lobby' : 'ready';
        await g.load(g.seed, g.mode, g.label, st);
        void wasPaused;
      }
    };
  }

  private async openMulti() {
    const g = this.game;
    this.openModal('Multiplayer', '<div class="note">Connecting…</div>');
    const ok = await g.mp.connect();
    if (!ok) {
      $('modalBody').innerHTML = `<div class="err">Can't reach the multiplayer server.</div>
        <div class="note" style="text-align:left">Online play needs the bundled Node server running next to the game. Start everything with <kbd>npm run dev</kbd> (client + server), or <kbd>npm run server</kbd> in a second terminal. Single-player, ghosts and local records work without it.</div>
        <button class="btn" id="mpRetry">Retry</button>`;
      $('mpRetry').onclick = () => this.openMulti();
      return;
    }
    $('modalBody').innerHTML = `
      <div class="field">Your name<input type="text" id="mpName" maxlength="20" value="${esc(store.profile.name)}" /></div>
      <button class="btn primary big" id="mpQuick">Quick race (public)</button>
      <div class="note">Joins a public room on today's daily map.</div>
      <div class="btn-row"><button class="btn" id="mpCreate">Create private room</button></div>
      <div class="field">Join with code<input type="text" id="mpCode" maxlength="5" placeholder="ABCDE" style="text-transform:uppercase" /></div>
      <button class="btn" id="mpJoin">Join room</button>`;
    const saveName = () => {
      const n = $<HTMLInputElement>('mpName').value.trim().slice(0, 20);
      if (n) { store.profile.name = n; store.saveProfile(); g.mp.send({ t: 'hello', id: store.profile.id, name: n, look: store.profile.look }); }
    };
    this.mpResults = [];
    $('mpQuick').onclick = () => { saveName(); this.closeModal(); g.mp.quickJoin(dailySeed(todayKey())); };
    $('mpCreate').onclick = () => { saveName(); this.closeModal(); g.mp.create('m-' + Math.random().toString(36).slice(2, 8), false); };
    $('mpJoin').onclick = () => { saveName(); const c = $<HTMLInputElement>('mpCode').value.trim(); if (c.length >= 4) { this.closeModal(); g.mp.join(c); } };
  }

  async joinFromLink(code: string) {
    const ok = await this.game.mp.connect();
    if (ok) this.game.mp.join(code); else this.toast('Multiplayer server unavailable', 'Run npm run dev to enable online rooms');
  }

  private renderRoom(r: RoomInfo | null) {
    const g = this.game;
    if (!r) { $('lobby').classList.add('hidden'); return; }
    $('lobbyCode').textContent = r.code;
    $('lobbyType').textContent = r.isPublic ? 'public' : 'private';
    const me = store.profile.id;
    const sorted = [...r.players].sort((a, b) => (a.finished ?? 1e12) - (b.finished ?? 1e12));
    $('lobbyPlayers').innerHTML = sorted.map(p => `<div class="row ${p.id === me ? 'me' : ''}"><span class="nm">${p.id === r.host ? '👑 ' : ''}${esc(p.name)}</span><span class="tm">${p.finished ? fmtTime(p.finished) : ''}</span></div>`).join('');
    const isHost = r.host === me;
    const btn = $<HTMLButtonElement>('mpStartBtn');
    btn.disabled = !isHost || r.state === 'countdown' || r.state === 'racing';
    btn.textContent = r.state === 'racing' ? 'Race in progress' : isHost ? (r.state === 'results' ? 'Race again' : 'Start race') : 'Waiting for host';
    $('lobbyMsg').textContent = r.state === 'lobby' ? 'Warm up while you wait — drive anywhere!' : r.state === 'results' ? 'Race over! Host can start another.' : r.state === 'countdown' ? 'Get ready…' : 'Racing!';
    if (r.state === 'countdown') this.mpResults = [];
    if (['lobby', 'results'].includes(r.state) && g.state !== 'finished' && g.state !== 'loading') { $('lobby').classList.remove('hidden'); }
    // in-race standings
    $('mpList').innerHTML = [...r.players].map(p => ({ p, pr: p.id === me ? g.hud().cp : (g.remotes.get(p.id)?.progress ?? 0) }))
      .sort((a, b) => (a.p.finished ?? 1e12) - (b.p.finished ?? 1e12) || b.pr - a.pr)
      .map((x, i) => `<div><span>${i + 1}. ${esc(x.p.name)}</span><b>${x.p.finished ? fmtTime(x.p.finished) : ''}</b></div>`).join('');
    this.renderMpResults();
  }

  private renderMpResults() {
    const r = this.game.mp.room;
    if (!r) { $('resMulti').classList.add('hidden'); return; }
    const done = r.players.filter(p => p.finished).sort((a, b) => a.finished! - b.finished!);
    $('resMulti').classList.toggle('hidden', !done.length);
    $('resMulti').innerHTML = '<div class="label">Room results</div>' + done.map((p, i) => `<div class="row"><span class="rank">${i + 1}</span><span class="nm">${esc(p.name)}</span><span class="tm">${fmtTime(p.finished)}</span></div>`).join('');
  }

  // ------------------------------------------------------------------ garage
  private renderGarage() {
    const p = store.profile, look = p.look;
    const body = $('garageBody');
    const reqName = (id?: string) => ACHIEVEMENTS.find(a => a.id === id)?.name ?? '';
    const items = <T extends string>(list: Item<T>[], cur: T, key: 'body' | 'wheels' | 'trail' | 'accessory') => list.map(it => {
      const ok = isUnlocked(it.req);
      return `<div class="gitem ${it.id === cur ? 'on' : ''} ${ok ? '' : 'locked'}" data-k="${key}" data-v="${it.id}" data-ok="${ok}">${ok ? '' : '🔒 '}${it.name}${ok ? '' : `<small>Unlock: ${reqName(it.req)}</small>`}</div>`;
    }).join('');
    switch (this.gtab) {
      case 'body': body.innerHTML = items(BODIES, look.body, 'body'); break;
      case 'wheels': body.innerHTML = items(WHEELS, look.wheels, 'wheels'); break;
      case 'trail': body.innerHTML = items(TRAILS, look.trail, 'trail'); break;
      case 'accessory': body.innerHTML = items(ACCESSORIES, look.accessory, 'accessory'); break;
      case 'paint': body.innerHTML = PAINTS.map(c => `<div class="gitem ${c === look.paint ? 'on' : ''}" data-k="paint" data-v="${c}" data-ok="true"><div class="swatch" style="background:#${c.toString(16).padStart(6, '0')}"></div></div>`).join(''); break;
      case 'achievements': body.innerHTML = ACHIEVEMENTS.map(a => `<div class="gitem ach ${p.achievements[a.id] ? 'on' : 'locked'}"><span class="ic">${p.achievements[a.id] ? '🏅' : '🔒'}</span><div>${a.name}<small>${a.desc}</small></div></div>`).join(''); break;
    }
    body.querySelectorAll<HTMLElement>('[data-k]').forEach(el => el.onclick = () => {
      if (el.dataset.ok !== 'true') { this.toast('Locked', 'Earn the award to unlock this item'); return; }
      const k = el.dataset.k!, v = el.dataset.v!;
      if (k === 'paint') look.paint = +v; else (look as any)[k] = v;
      store.saveProfile();
      this.game.rebuildCar();
      this.renderGarage();
    });
  }

  // ------------------------------------------------------------------ results
  private showResults(info: { time: number; pb: number | null; newPB: boolean; rank: number | null; total: number; wr: number | null; submitted: boolean }) {
    const g = this.game;
    $('resTitle').textContent = g.mode === 'practice' ? 'Practice run' : `${g.label} complete`;
    $('resTime').textContent = fmtTime(info.time);
    $('resBadge').classList.toggle('hidden', !info.newPB);
    $('resPB').textContent = fmtTime(info.pb);
    $('resRank').textContent = info.submitted && info.rank ? `#${info.rank} of ${info.total}` : g.mode === 'practice' ? 'practice' : '—';
    $('resWR').textContent = fmtTime(info.wr);
    const gap = info.wr != null ? info.time - info.wr : null;
    $('resGap').textContent = gap == null ? '—' : gap <= 0 ? 'RECORD!' : '+' + (gap / 1000).toFixed(3) + 's';
    this.renderMpResults();
    setTimeout(() => { if (g.state === 'finished') this.show('hud', 'results'); }, 900);
  }

  // ------------------------------------------------------------------ HUD
  private showDelta(ms: number | null) {
    const el = $('hudDelta');
    if (ms == null) { el.classList.remove('show'); return; }
    el.textContent = (ms <= 0 ? '−' : '+') + (Math.abs(ms) / 1000).toFixed(3);
    el.className = 'hud-delta show ' + (ms <= 0 ? 'good' : 'bad');
    clearTimeout(this.deltaTimer);
    this.deltaTimer = window.setTimeout(() => el.classList.remove('show'), 2200);
  }

  toast(title: string, sub?: string) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = esc(title) + (sub ? `<small>${esc(sub)}</small>` : '');
    $('toasts').appendChild(t);
    setTimeout(() => t.remove(), 3800);
  }

  private hudLoop() {
    const mm = $<HTMLCanvasElement>('minimap').getContext('2d')!;
    let lastCp = -1;
    const tick = () => {
      requestAnimationFrame(tick);
      const g = this.game;
      if ($('hud').classList.contains('hidden') && g.state !== 'replay') return;
      if (!g.world) return;
      const h = g.hud();
      const mph = store.settings.units === 'mph';
      $('hudTimer').textContent = fmtTime(g.state === 'replay' ? h.replayT * 1000 : h.time);
      $('hudSpeed').textContent = String(Math.round(h.speed * (mph ? 2.237 : 3.6)));
      $('hudUnits').textContent = mph ? 'mph' : 'km/h';
      $('hudGear').textContent = String(h.gear);
      ($('boostFill') as HTMLElement).style.width = Math.round(h.boost * 100) + '%';
      $('hudSurface').textContent = h.surface;
      $('cpCount').textContent = `${h.cp}/${h.cpTotal}`;
      $('cpDist').textContent = `${Math.round(h.nextDist)} m`;
      if (lastCp !== h.cp + h.cpTotal * 100) {
        lastCp = h.cp + h.cpTotal * 100;
        $('cpPips').innerHTML = Array.from({ length: h.cpTotal }, (_, i) => `<i class="${i < h.cp ? 'on' : ''}"></i>`).join('');
      }
      const gh = $('hudGhost');
      if (h.ghost) { gh.textContent = `${h.ghost.ahead ? 'AHEAD' : 'BEHIND'} of ghost · ${Math.round(h.ghost.meters)} m`; gh.className = 'hud-ghost ' + (h.ghost.ahead ? 'ahead' : 'behind'); }
      else gh.textContent = '';
      // centre messages
      const c = $('hudCenter');
      if (g.state === 'ready') {
        c.innerHTML = `<div class="start-card"><h3>Drive to start</h3><div class="keys"><span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> drive</span><span><kbd>Space</kbd> handbrake / drift</span><span><kbd>Shift</kbd> boost</span><span><kbd>J</kbd> jump</span></div><div class="keys" style="margin-top:6px;color:#8b7a68"><span><kbd>R</kbd> recover</span><span><kbd>F</kbd> restart</span><span><kbd>C</kbd> camera</span><span><kbd>G</kbd> ghost</span><span><kbd>Esc</kbd> pause</span></div></div>`;
      } else if (g.state === 'countdown') {
        const remain = Math.ceil((g.countdownAt - performance.now()) / 1000);
        c.innerHTML = `<div class="big">${remain > 0 ? remain : 'GO!'}</div>`;
      } else if (g.state === 'racing' && h.time < 900 && g.mode === 'multi') {
        c.innerHTML = `<div class="big">GO!</div>`;
      } else c.innerHTML = '';
      if (store.settings.showMinimap) g.drawMinimap(mm, 180);
      if (g.state === 'replay' && g.lastRun) {
        $('replayTime').textContent = fmtTime(h.replayT * 1000);
        $<HTMLInputElement>('replaySeek').value = String(Math.round((h.replayT * 1000 / g.lastRun.time) * 1000));
      }
    };
    tick();
  }
}
