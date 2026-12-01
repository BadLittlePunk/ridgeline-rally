// DOM user interface: menus, modals, garage, HUD, results, replay controls, toasts.
import { Game, State, fmtTime, todayKey, dailySeed, dailyNumber, biomeForSeed, Mode } from '../game/game';
import { store, ACHIEVEMENTS, TRAILS, PAINTS, isUnlocked, Item } from '../game/storage';
import { net, hub, records, RoomInfo, BoardEntry, HubTrack, RecordEvent } from '../game/net';
import type { FinishInfo } from '../game/game';
import { levelOf, xpForLevel, weeklySeed, weekKey, TUTORIAL_TRACK } from '../game/features';
import { reqLabel, buyCar, ownsCar, addCash, FINISHES, RIM_STYLES, RIM_COLORS, GLOWS, GLOW_REQ, refundNotice } from '../game/storage';
import { SHOP_CARS, ShopBody, shopCar } from '../vehicle/shopCars';

const medalDot = (m: number) => m ? `<i class="medal m${m}" title="${['', 'Bronze', 'Silver', 'Gold', 'Author'][m]}"></i>` : '';
const star = '<i class="sup" title="Supporter" aria-label="Supporter"></i>';
const money = (n: number) => '$' + Math.round(n).toLocaleString();
import { STAT_NAMES, CarStats } from '../vehicle/physics';
import type { PhotoMode } from '../game/photo';
import type { TrackEditor } from '../editor/editor';
import { savedTracks, decodeTrack, trackSeed } from '../editor/tracks';
import { api, portal, IS_CRAZYGAMES } from '../platform';
import { logoTap, AdminHost } from './admin';
import { serverConfig, collectGifts, account, signInWithGoogle, signOut, renderGoogleButton, pushSave } from '../game/account';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const ordinal = (n: number) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');

/** Six stat bars; with `vs`, shows how much better or worse than that car each stat is. */
function statBars(st: CarStats, vs?: CarStats) {
  return '<div class="stat-bars">' + STAT_NAMES.map(([k, label]) => {
    const v = st[k], d = vs ? v - vs[k] : 0;
    const delta = !vs || d === 0 ? '' : `<em class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d}</em>`;
    const pc = (n: number) => Math.min(100, n * 10);
    const ghost = vs && d < 0 ? `<i class="was" style="width:${pc(vs[k])}%"></i>` : '';
    const gain = vs && d > 0 ? `<i class="gain" style="left:${pc(vs[k])}%;width:${Math.max(0, pc(v) - pc(vs[k]))}%"></i>` : '';
    return `<div class="stat"><span>${label}</span><div class="bar">${ghost}<i class="val ${v > 10 ? 'over' : ''}" style="width:${pc(vs && d > 0 ? vs[k] : v)}%"></i>${gain}</div><b>${v}</b>${delta}</div>`;
  }).join('') + '</div>';
}
const statTotal = (s: CarStats) => STAT_NAMES.reduce((n, [k]) => n + s[k], 0);
/** the car's two best stats, e.g. "Drift 10 · Handling 7" */
const statSummary = (s: CarStats) => [...STAT_NAMES].sort((a, b) => s[b[0]] - s[a[0]]).slice(0, 2).map(([k, l]) => `${l} ${s[k]}`).join(' · ');

export class UI {
  private screens = ['menu', 'modal', 'garage', 'hud', 'pause', 'results', 'replayBar', 'lobby', 'loading', 'editor', 'shop'];
  private shopOpen = false;
  private shopSel: ShopBody = 'rally';
  editor!: TrackEditor;
  photo!: PhotoMode;
  private rated = new Set<string>();
  private deltaTimer = 0;
  private gtab = 'body';
  private mpResults: { name: string; time: number }[] = [];
  private returnTo: 'menu' | 'pause' | 'results' | null = null;

  constructor(private game: Game) {
    game.ui = {
      state: s => this.onState(s),
      loading: (t, p) => { $('loadText').textContent = t; $('loadBar').style.width = p + '%'; },
      finished: info => {
        if (IS_CRAZYGAMES && this.game.mode === 'tutorial') { this.toast('Driving school complete!', 'Now beat the other drivers'); setTimeout(() => this.finishTutorial(), 1400); return; }
        this.showResults(info);
      },
      toast: (t, s) => this.toast(t, s),
      delta: ms => this.showDelta(ms),
      room: r => this.renderRoom(r),
      cash: (n, why) => {
        const d = document.createElement('div');
        d.textContent = `${why} +${money(n)}`;
        $('cashPops').appendChild(d);
        setTimeout(() => d.remove(), 1600);
      },
      testDriveOver: () => this.endTestDrive(),
      hint: t => { const el = $('hudHint'); el.classList.toggle('hidden', !t); if (t) el.textContent = t; },
      driftEvent: e => {
        if (e.kind === 'bank') this.toast(`+${e.value.toLocaleString()}`, 'Drift banked');
        else if (e.kind === 'lost') this.toast(`Chain lost`, `-${e.value.toLocaleString()} points`);
      },
      record: r => this.showRecord(r),
      chat: (name, text, emote) => { if (!emote && portal.chatDisabled) return; this.addChat(name, text, !!emote); },
      mpFinish: (name, time) => { this.mpResults.push({ name, time }); this.toast(`${name}`, `finished in ${fmtTime(time)}`); this.renderMpResults(); },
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
    if (IS_CRAZYGAMES) this.buildPortalHud();
    this.hudLoop();
    const sendChat = () => { const i = $<HTMLInputElement>('chatIn'); const t = i.value.trim(); if (t && !portal.chatDisabled) { this.game.mp.chat(t); i.value = ''; } };
    $('chatSend').onclick = sendChat;
    $<HTMLInputElement>('chatIn').onkeydown = e => { if (e.key === 'Enter') sendChat(); e.stopPropagation(); };
    document.querySelectorAll<HTMLElement>('[data-emote]').forEach(b => b.onclick = () => this.game.mp.emote(b.dataset.emote!));
    setInterval(() => this.updateCountdown(), 1000);
    this.watchRecords();
    // secret admin panel: tap the menu logo five times
    const adminHost: AdminHost = {
      modal: (t, h) => this.openModal(t, h), close: () => this.closeModal(), toast: (t, s) => this.toast(t, s),
      boards: () => {
        const list = [{ label: `Daily #${dailyNumber(todayKey())}`, seed: dailySeed(todayKey()) }, { label: 'This week', seed: weeklySeed() }];
        if (this.game.world && !list.some(b => b.seed === this.game.recSeed)) list.push({ label: this.game.label || 'Current track', seed: this.game.recSeed });
        return list;
      },
      refreshCar: () => { this.game.rebuildCar(); if (this.shopOpen && this.game.state === 'garage') this.renderShop(); },
    };
    document.querySelector<HTMLElement>('#menu .logo')?.addEventListener('click', () => logoTap(adminHost));
    // account chip in the menu bar
    const chips = document.querySelector('#menu .chips');
    if (chips && !IS_CRAZYGAMES) {
      const b = document.createElement('button'); b.className = 'chip account'; b.id = 'menuAccount'; b.dataset.act = 'open-settings';
      chips.insertBefore(b, chips.querySelector('[data-act="open-settings"]'));
      this.renderAccountChip();
    }
    if (refundNotice) setTimeout(() => this.toast('Novelty cars retired', `Refunded ${money(refundNotice!.cash)} for ${refundNotice!.cars} car${refundNotice!.cars > 1 ? 's' : ''} — check out the new ones in the shop!`), 2500);
  }

  // ------------------------------------------------------------------ state
  private show(...ids: string[]) { for (const s of this.screens) $(s).classList.toggle('hidden', !ids.includes(s)); }

  private onState(s: State) {
    const g = this.game;
    switch (s) {
      case 'loading': this.show('loading'); break;
      case 'menu': this.show('menu'); this.refreshMenu(); break;
      case 'garage': if (this.shopOpen) { this.show('shop'); this.renderShop(); } else { this.show('garage'); this.renderGarage(); } break;
      case 'ready': case 'racing': case 'countdown':
        this.show('hud', ...(g.mode === 'multi' && s !== 'racing' ? ['lobby'] : []));
        break;
      case 'lobby': this.show('hud', 'lobby'); break;
      case 'finished': if (g.mode === 'multi') this.show('hud', 'results'); break;
      case 'replay': this.show('hud', 'replayBar'); break;
      case 'editor': this.show('editor'); break;
      case 'showcase': this.show(); break;
    }
    $('hudTrack').textContent = g.label;
    document.querySelectorAll<HTMLElement>('[data-trackonly]').forEach(el => el.classList.toggle('hidden', g.mode !== 'track' || !g.currentTrack));
    $('mpList').classList.toggle('hidden', g.mode !== 'multi' || !['racing', 'finished'].includes(s));
    $('chatLog').classList.toggle('hidden', g.mode !== 'multi');
    $('hudDrift').classList.toggle('hidden', g.mode !== 'drift');
    if (s !== 'ready' && s !== 'racing' && s !== 'countdown') $('hudHint').classList.add('hidden');
    $('minimap').classList.toggle('hidden', !store.settings.showMinimap);
    $('hudRec').classList.toggle('hidden', !(g.hasRecords && ['ready', 'countdown', 'racing'].includes(s)));
    document.getElementById('skipTut')?.classList.toggle('hidden', !(g.mode === 'tutorial' && ['ready', 'racing'].includes(s)));
  }

  private togglePause() {
    const g = this.game;
    if (g.state === 'showcase') { void this.leaveShowcase(); return; }
    if (g.mode === 'testdrive' && !g.paused) { this.endTestDrive(); return; } // Esc simply ends a test drive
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
      case 'open-board': this.openBoard(g.world ? g.recSeed : dailySeed(todayKey())); break;
      case 'open-multi': this.openMulti(); break;
      case 'open-settings': this.openSettings(); break;
      case 'open-garage': this.shopOpen = false; g.setState('garage'); break;
      case 'open-shop': this.shopOpen = true; g.setState('garage'); break;
      case 'shop-test': this.startTestDrive(); break;
      case 'close-shop': this.shopOpen = false; g.rebuildCar(); g.setState('menu'); break;
      case 'open-builder': if (g.mode === 'multi') { g.mp.leave(); g.clearRemotes(); } await this.editor.open(); break;
      case 'open-tracks': this.openTracks(); break;
      case 'open-hub': this.openHub(); break;
      case 'open-support': this.openSupport(); break;
      case 'play-weekly': await g.load(weeklySeed(), 'weekly', `Weekly ${weekKey().slice(5)}`, 'ready'); break;
      case 'play-drift': { const d = todayKey(); await g.load(dailySeed(d), 'drift', `Drift #${dailyNumber(d)}`, 'ready'); this.toast('Drift mode', 'Score points by drifting — chain drifts for a multiplier, crashing loses the chain'); break; }
      case 'play-tutorial': await g.load('tutorial', 'tutorial', 'Driving School', 'ready', TUTORIAL_TRACK); break;
      case 'photo': $('pause').classList.add('hidden'); this.photo.enter(); break;
      case 'duel': {
        const link = g.duelLink();
        try { await navigator.clipboard.writeText(link); this.toast('Challenge link copied', 'Send it to a friend — they race against your ghost'); } catch { prompt('Copy this link:', link); }
        break;
      }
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
      case 'retry': if (IS_CRAZYGAMES && g.state === 'finished' && g.mode !== 'multi') await this.adBreak('midgame');
        if (g.mode === 'multi') { $('results').classList.add('hidden'); g.restart(); } else { await g.loadGhost(); g.restart(); } break;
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
        const link = portal.link({ room: code });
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
    if (g.mode === 'testdrive') { await this.endTestDrive(); return; }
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
    $('menuCash').textContent = money(store.profile.cash);
    const rec = store.record(seed);
    $('dailyPB').textContent = fmtTime(rec?.best);
    $('dailyMedal').innerHTML = medalDot(store.profile.medals[seed] ?? 0);
    const xp = store.profile.xp, lvl = levelOf(xp), a = xpForLevel(lvl), b2 = xpForLevel(lvl + 1);
    $('profileLevel').textContent = 'Lv ' + lvl;
    ($('xpFill') as HTMLElement).style.width = Math.round(((xp - a) / (b2 - a)) * 100) + '%';
    $('xpText').textContent = `${xp - a}/${b2 - a} XP`;
    // map thumbnail
    const c = $<HTMLCanvasElement>('dailyMap');
    const ctx = c.getContext('2d')!;
    if (g.minimapBase && g.seed === seed) { ctx.drawImage(g.minimapBase, 30, 30, 300, 300 * 110 / 150, 0, 0, 150, 110); }
    const online = await net.ping();
    $('netStatus').classList.toggle('on', online);
    $('netStatus').textContent = online ? 'Online' : 'Offline, times saved on this device';
    if (online && !store.profile.supporter) {
      try { const r = await fetch(api(`/api/supporter/${encodeURIComponent(store.profile.id)}`)); if (r.ok && (await r.json()).supporter) { store.profile.supporter = true; store.saveProfile(); } } catch { /* offline */ }
    }
    document.body.classList.toggle('is-supporter', store.profile.supporter);
    const b = await net.leaderboard(seed);
    if (online && !IS_CRAZYGAMES) {
      collectGifts().then(g => { if (g) { this.banner('Gift from the developer!', [g.cash ? money(g.cash) : '', ...g.cars.map(id => shopCar(id)?.name ?? id)].filter(Boolean).join(' + ') + (g.note ? ' · ' + g.note : '')); $('menuCash').textContent = money(store.profile.cash); } });
      serverConfig(true).then(c => { const a = c?.announce; if (a && localStorage.getItem('ridgeline:seenAnnounce') !== a) { localStorage.setItem('ridgeline:seenAnnounce', a); this.banner('From the developer', a); } });
    }
    this.renderAccountChip();
    const top = b.entries[0];
    $('dailyWR').innerHTML = top ? `${fmtTime(top.time)} <small class="by">${esc(top.name)}${top.id === store.profile.id ? ' (you)' : ''}</small>` : '<small class="by">No record yet</small>';
    this.updateCountdown();
  }

  private updateCountdown() {
    const now = new Date();
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const s = Math.max(0, Math.floor((next - now.getTime()) / 1000));
    const el = $('dailyCountdown');
    if (el) el.textContent = `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  // ------------------------------------------------------------------ top-100 replay
  /** Replay the top runs of a track (a daily/weekly seed, or the track being driven). */
  async openShowcase(seed: string, vertical: boolean, n = 100, speed = 1) {
    const g = this.game;
    const isDaily = seed.startsWith('daily-'), isWeekly = seed.startsWith('weekly-');
    const label = isDaily ? `Daily #${dailyNumber(seed.slice(6))}` : isWeekly ? `Weekly ${seed.slice(12)}` : g.label;
    const mode: Mode = isDaily ? (seed === dailySeed(todayKey()) ? 'daily' : 'past') : isWeekly ? 'weekly' : g.mode;
    const track = !isDaily && !isWeekly ? g.currentTrack ?? undefined : undefined;
    try { await g.startShowcase(seed, mode, label, { vertical, n, speed, track }); }
    catch (e) { this.toast('Replay unavailable', (e as Error).message); if (g.state !== 'menu') await this.quitToMenu(); }
  }
  async leaveShowcase() {
    this.game.exitShowcase();
    await this.quitToMenu();
  }

  // ------------------------------------------------------------------ Google account
  private renderAccountChip() {
    const el = document.getElementById('menuAccount'); if (!el) return;
    const a = account.current;
    el.innerHTML = a ? `${a.picture ? `<img src="${esc(a.picture)}" alt="" referrerpolicy="no-referrer" />` : ''}<span>${esc(a.name || 'Signed in')}</span>` : '<span>Sign in to save</span>';
    el.title = a ? 'Signed in with Google: your progress is saved' : 'Sign in with Google to keep your progress on any device';
  }
  private async renderAccountBox() {
    const box = document.getElementById('setAccount'); if (!box) return;
    const a = account.current;
    if (a) {
      box.innerHTML = `<div class="acct-row">${a.picture ? `<img src="${esc(a.picture)}" alt="" referrerpolicy="no-referrer" />` : ''}<div><b>${esc(a.name || 'Signed in')}</b><small>Your progress is saved to your Google account and follows you to any device.</small></div><button class="btn small" id="acctOut">Sign out</button></div>`;
      $('acctOut').onclick = () => { signOut(); this.renderAccountChip(); this.renderAccountBox(); this.toast('Signed out', 'Progress stays on this device'); };
      return;
    }
    const cfg = await serverConfig();
    if (!document.getElementById('setAccount')) return;
    if (!cfg?.googleClientId) { box.innerHTML = '<div class="note left">Google sign-in isn\'t switched on yet.</div>'; return; }
    box.innerHTML = '<div class="acct-row"><div><b>Keep your progress</b><small>Sign in with Google to save your cars, cash and level, and play on any device.</small></div></div><div id="gBtn" class="g-btn"></div>';
    try {
      await renderGoogleButton($('gBtn'), cfg.googleClientId, async credential => {
        const r = await signInWithGoogle(credential);
        if (r === 'error') { this.toast('Sign-in failed', 'Please try again'); return; }
        if (r === 'loaded') { this.toast('Welcome back!', 'Loading your saved progress…'); setTimeout(() => location.reload(), 900); return; }
        this.toast('Signed in', 'Your progress now saves to your Google account'); this.renderAccountChip(); this.renderAccountBox();
      });
    } catch { box.innerHTML = '<div class="note left">Could not load Google sign-in. Check your connection.</div>'; }
  }

  // ------------------------------------------------------------------ track records
  /** Record holder line under the track name. */
  private showRecord(r: { name: string; time: number; id: string } | null) {
    const el = $('hudRec');
    const mine = r && r.id === store.profile.id;
    el.innerHTML = r ? `<svg class="i" aria-hidden="true"><use href="#i-trophy"/></svg><b>${fmtTime(r.time)}</b><span>${esc(r.name)}${mine ? ' (you)' : ''}</span>` : '<svg class="i" aria-hidden="true"><use href="#i-trophy"/></svg><span>No record yet</span>';
    el.classList.toggle('mine', !!mine);
  }

  /** Friendly name for a leaderboard key. */
  private trackName(seed: string) {
    const base = seed.replace(/^drift:/, '').replace(/:(muscle|buggy)$/, '');
    const cls = /:(muscle|buggy)$/.exec(seed)?.[1];
    let n = base.startsWith('daily-') ? `Daily #${dailyNumber(base.slice(6))}` : base.startsWith('weekly-') ? 'the Weekly' : base === this.game.seed ? this.game.label : 'a track you raced';
    if (cls) n += ` (old ${cls} board)`;
    return n;
  }

  /** Every 25 s, ask the server for new records and pop up the ones on tracks this player cares about. */
  private watchRecords() {
    let since = 0;
    const tick = async () => {
      if (document.hidden) return;
      const res = await records.since(since);
      if (!res) return;
      const first = since === 0;
      since = res.now;
      if (first) return; // only records set from now on
      // several records on one track at once: only the newest matters
      const latest = new Map<string, RecordEvent>();
      for (const r of res.records) latest.set(r.seed, r);
      for (const r of latest.values()) this.onRecord(r);
    };
    setInterval(tick, 25000);
    setTimeout(tick, 4000);
  }

  private onRecord(r: RecordEvent) {
    const g = this.game, me = store.profile.id;
    const today = dailySeed(todayKey());
    if (r.seed === g.recSeed) { g.record = { name: r.name, time: r.time, id: r.id }; this.showRecord(g.record); }
    if (g.state === 'menu' && r.seed === today) this.refreshMenu();
    if (r.id === me) return; // you already saw your own results screen
    const base = r.seed.replace(/:(muscle|buggy)$/, '');
    const relevant = r.seed === g.recSeed || base === today || base.startsWith('weekly-') || !!store.record(r.seed);
    if (!relevant) return;
    const beatMe = r.prevId === me;
    this.banner(beatMe ? `${r.name} took your record!` : `New record: ${r.name}`, `${fmtTime(r.time)} on ${this.trackName(r.seed)}${r.prevTime ? ` · ${((r.prevTime - r.time) / 1000).toFixed(3)} s faster` : ''}`, beatMe);
    if (r.seed === g.recSeed && g.state !== 'racing' && store.settings.ghostTarget === 'wr') void g.loadGhost();
  }

  /** Big gold pop-up at the top of the screen. */
  private banner(title: string, sub: string, alert = false) {
    let el = document.getElementById('recBanner');
    if (!el) { el = document.createElement('div'); el.id = 'recBanner'; el.className = 'rec-banner'; document.body.appendChild(el); }
    el.className = 'rec-banner' + (alert ? ' alert' : '');
    el.innerHTML = `<svg class="i" aria-hidden="true"><use href="#i-trophy"/></svg><div><b>${esc(title)}</b><small>${esc(sub)}</small></div>`;
    void el.offsetWidth;
    el.classList.add('show');
    this.game.audio.ensure(); this.game.audio.checkpoint();
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => el!.classList.remove('show'), 6500);
  }
  private bannerTimer = 0;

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
      <div class="btn-row"><button class="btn" id="tOpen">Race shared track</button><button class="btn primary" id="tNew">New track</button></div>`);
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
    const base = seed.replace(/^drift:/, '').replace(/:(muscle|buggy)$/, '');
    const isDaily = base.startsWith('daily-');
    const isDrift = seed.startsWith('drift:');
    const cls = seed.match(/:(muscle|buggy)$/)?.[1];
    const title = (isDrift ? 'Drift scores' : 'Leaderboard') + ' · ' + (isDaily ? `#${dailyNumber(base.slice(6))}` : base.startsWith('weekly-') ? 'Weekly ' + base.slice(12) : g.label || base) + (cls ? ` · old ${cls} board` : '');
    const canReplay = !isDrift && !cls && (isDaily || base.startsWith('weekly-') || base === g.seed);
    this.openModal(title, `${canReplay ? '<button class="btn primary sc-open" id="boardReplay"><svg class="i" aria-hidden="true"><use href="#i-play"/></svg>Watch the top 100 replay</button>' : ''}<div class="tabs" id="boardTabs"><button class="on" data-bt="all">Global</button><button data-bt="friends">Friends</button><button data-bt="clubs">Clubs</button></div><div id="boardList"><div class="note">Loading…</div></div>`);
    const rb = document.getElementById('boardReplay');
    if (rb) rb.onclick = () => { this.closeModal(); $('results').classList.add('hidden'); $('pause').classList.add('hidden'); g.setPaused(false); void this.openShowcase(base, false); };
    type Row = { id: string; name: string; club?: string; value: number; rank: number; hasGhost?: boolean; supporter?: boolean };
    let rows: Row[] = [], online = false;
    if (isDrift) { const r = await hub.scores(seed); online = r.online; rows = r.entries.map((e, i) => ({ id: e.id, name: e.name, club: e.club, supporter: e.supporter, value: e.score, rank: e.rank ?? i + 1, hasGhost: false })); }
    else { const r = await net.leaderboard(seed); online = r.online; rows = r.entries.map((e: BoardEntry, i) => ({ id: e.id, name: e.name, club: e.club, supporter: e.supporter, value: e.time, rank: e.rank ?? i + 1, hasGhost: e.hasGhost })); }
    const fmt = (v: number) => isDrift ? v.toLocaleString() + ' pts' : fmtTime(v);
    const render = (filter: string) => {
      const friends = new Set(store.profile.friends.map(f => f.id));
      const me = store.profile.id;
      let html = '';
      if (filter === 'clubs') {
        // club standings: every member's placing earns points (1st = 100, 2nd = 99, ...)
        const pts = new Map<string, { score: number; members: number }>();
        for (const r of rows) if (r.club) { const c = pts.get(r.club) ?? { score: 0, members: 0 }; c.score += Math.max(1, 101 - r.rank); c.members++; pts.set(r.club, c); }
        html = [...pts.entries()].sort((x, y) => y[1].score - x[1].score).map(([club, c], i) => `<div class="row ${club === store.profile.club ? 'me' : ''}"><span class="rank">${i + 1}</span><span class="nm">[${esc(club)}] <small class="muted">${c.members} driver${c.members > 1 ? 's' : ''}</small></span><span class="tm">${c.score} pts</span></div>`).join('')
          || '<div class="note">No clubs on this board yet. Set a club tag in Settings to represent yours!</div>';
      } else {
        const list = filter === 'friends' ? rows.filter(e => friends.has(e.id) || e.id === me) : rows;
        html = list.map(e => `
          <div class="row ${e.id === me ? 'me' : ''}">
            <span class="rank">${e.rank}</span><span class="nm">${e.club ? `<small class="muted">[${esc(e.club)}]</small> ` : ''}${esc(e.name)}${e.supporter ? star : ''}</span><span class="tm">${fmt(e.value)}</span>
            ${!isDrift && e.hasGhost !== false ? `<button class="btn small" data-ghost="${esc(e.id)}">Race ghost</button>` : ''}
            ${e.id !== me ? `<button class="btn small" data-friend="${esc(e.id)}" data-name="${esc(e.name)}">${friends.has(e.id) ? '★' : '☆'}</button>` : ''}
          </div>`).join('') || `<div class="note">No ${isDrift ? 'scores' : 'times'} yet. Be the first!</div>`;
      }
      $('boardList').innerHTML = (online ? '' : '<div class="note">Server offline — showing local records on this device.</div>') + html;
      $('boardList').querySelectorAll<HTMLElement>('[data-ghost]').forEach(b => b.onclick = async () => {
        g.customGhost = { seed: base, id: b.dataset.ghost!, ghostSeed: seed };
        this.closeModal();
        if (g.seed !== base) {
          const mode: Mode = isDaily ? (base === dailySeed(todayKey()) ? 'daily' : 'past') : base.startsWith('weekly-') ? 'weekly' : g.mode;
          await g.load(base, mode, isDaily ? `#${dailyNumber(base.slice(6))}` : g.label, 'ready', g.currentTrack ?? undefined);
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

  // ------------------------------------------------------------------ community tracks
  async openHub() {
    this.openModal('Community tracks', `<div id="hubToday"></div><div class="tabs" id="hubTabs"><button class="on" data-ht="top">Top rated</button><button data-ht="new">Newest</button></div><div id="hubList"><div class="note">Loading…</div></div>
      <div class="note">Build a track in the Builder and press Publish to share it here.</div>`);
    if (!(await net.ping())) { $('hubList').innerHTML = '<div class="err">The community hub needs the online server.</div>'; return; }
    const row = (t: HubTrack) => `<div class="row"><span class="nm">${esc(t.name)} <small class="muted">by ${esc(t.author || 'someone')} · ${t.plays} plays</small></span>
      <span class="stars">${t.votes ? '★'.repeat(Math.round(t.rating)) + '☆'.repeat(5 - Math.round(t.rating)) : '<small class="muted">unrated</small>'}</span>
      <button class="btn small primary" data-hrace="${t.id}">Race</button></div>`;
    let cache: HubTrack[] = [];
    const bind = () => $('modalBody').querySelectorAll<HTMLElement>('[data-hrace]').forEach(b => b.onclick = async () => {
      const t = cache.find(x => x.id === b.dataset.hrace)!;
      this.closeModal();
      this.game.hubTrackId = t.id;
      const { trackSeed } = await import('../editor/tracks');
      await this.game.load(trackSeed(t.def), 'track', t.name, 'ready', t.def);
    });
    const today = await hub.today();
    if (today) { cache.push(today); $('hubToday').innerHTML = `<div class="hub-today"><div class="label">Track of the day</div>${row(today)}</div>`; }
    const load = async (sort: 'top' | 'new') => {
      const list = await hub.tracks(sort);
      cache = [...(today ? [today] : []), ...list];
      $('hubList').innerHTML = list.map(row).join('') || '<div class="note">No tracks published yet — be the first!</div>';
      bind();
    };
    $('hubTabs').querySelectorAll<HTMLElement>('[data-ht]').forEach(b => b.onclick = () => { $('hubTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); load(b.dataset.ht as 'top' | 'new'); });
    await load('top');
  }

  // ------------------------------------------------------------------ supporting the game
  async openSupport() {
    const p = store.profile;
    this.openModal('Support the game', '<div class="note">Loading…</div>');
    let cfg = { supportUrl: '', redeem: false };
    try { const r = await fetch(api('/api/config')); if (r.ok) cfg = await r.json(); } catch { /* offline */ }
    const perks = SHOP_CARS.filter(c => c.supporter).map(c => `<li><b>${c.name}</b> <span class="muted">${c.desc}</span></li>`).join('')
      + '<li><b>Stardust trail</b> <span class="muted">A golden sparkle behind your car.</span></li><li><b>Supporter star</b> <span class="muted">Next to your name on every leaderboard and in race rooms.</span></li>';
    $('modalBody').innerHTML = `
      <div class="support-hero">${p.supporter ? '<b>Thank you for supporting Ridgeline Rally!</b><span>Your perks are unlocked on this device.</span>' : '<b>Ridgeline Rally is free, with no ads.</b><span>If you enjoy it, chipping in keeps the servers running and new maps coming. Supporters get a thank-you:</span>'}</div>
      <ul class="perks">${perks}</ul>
      <div class="note left">All perks are looks only. They never make you faster.</div>
      ${p.supporter ? '<button class="btn primary" id="supTry">Try your supporter cars</button>' : cfg.supportUrl ? `<a class="btn primary big" href="${encodeURI(cfg.supportUrl)}" target="_blank" rel="noopener noreferrer">Support on Ko-fi</a><div class="note left">After supporting you'll get a code. Enter it below.</div>` : '<div class="note left">The support link isn\'t set up yet. Check back soon!</div>'}
      ${!p.supporter && cfg.redeem ? '<div class="field">Have a supporter code?<div class="ed-row"><input type="text" id="supCode" maxlength="20" placeholder="RR-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false" /><button class="btn" id="supRedeem">Redeem</button></div></div><div id="supMsg" class="note left" role="status"></div>' : ''}`;
    const tryBtn = document.getElementById('supTry');
    if (tryBtn) tryBtn.onclick = () => { this.closeModal(); this.shopSel = SHOP_CARS.find(c => c.supporter)!.id; this.shopOpen = true; this.game.setState('garage'); };
    const btn = document.getElementById('supRedeem') as HTMLButtonElement | null;
    if (!btn) return;
    const go = async () => {
      const code = $<HTMLInputElement>('supCode').value.trim(), msg = $('supMsg');
      if (!code) return;
      btn.disabled = true; msg.textContent = 'Checking…'; msg.className = 'note left';
      try {
        const r = await fetch(api('/api/redeem'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, id: p.id, name: p.name }) });
        const out = await r.json().catch(() => ({}));
        if (r.ok && out.supporter) {
          p.supporter = true; store.saveProfile(); document.body.classList.add('is-supporter');
          this.toast('Supporter perks unlocked', 'Thank you! Find your cars in the shop.');
          this.openSupport();
        } else { msg.textContent = out.error || 'That code could not be redeemed.'; msg.className = 'err'; btn.disabled = false; }
      } catch { msg.textContent = 'Could not reach the server. Try again in a moment.'; msg.className = 'err'; btn.disabled = false; }
    };
    btn.onclick = go;
    $<HTMLInputElement>('supCode').onkeydown = e => { if (e.key === 'Enter') go(); };
  }

  private addChat(name: string, text: string, emote: boolean) {
    const log = $('chatLog');
    const d = document.createElement('div');
    if (emote) d.className = 'emote';
    d.innerHTML = `<b>${esc(name)}</b> ${esc(text)}`;
    log.appendChild(d);
    while (log.children.length > 6) log.firstChild!.remove();
    setTimeout(() => d.remove(), 9000);
  }

  private openSettings() {
    const s = store.settings, p = store.profile;
    this.openModal('Settings', `
      ${IS_CRAZYGAMES ? '' : '<div class="account-box" id="setAccount"><div class="note left">Checking sign-in…</div></div>'}
      <div class="field">Driver name<input type="text" id="setName" maxlength="20" value="${esc(p.name)}" /></div>
      <div class="field">Club tag (up to 5 letters — shown on leaderboards, clubs compete)<input type="text" id="setClub" maxlength="5" value="${esc(p.club)}" style="text-transform:uppercase" /></div>
      <div class="field">Weather<select id="setWeather"><option value="auto">Varies by map (rain, night, fog, snow…)</option><option value="clear">Always clear</option></select></div>
      <div class="field">Music volume<input type="range" id="setMusic" min="0" max="1" step="0.05" value="${s.music}" /></div>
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
    if (!IS_CRAZYGAMES) void this.renderAccountBox();
    $<HTMLSelectElement>('setGhost').value = s.ghostTarget === 'custom' ? 'pb' : s.ghostTarget;
    $<HTMLSelectElement>('setUnits').value = s.units;
    $<HTMLSelectElement>('setWeather').value = s.weather;
    $<HTMLInputElement>('setMusic').oninput = e => (window as any).music?.setVolume(+(e.target as HTMLInputElement).value);
    $<HTMLInputElement>('setVol').oninput = e => this.game.audio.setVolume(+(e.target as HTMLInputElement).value);
    $<HTMLInputElement>('setFov').oninput = e => { $('fovV').textContent = (e.target as HTMLInputElement).value + '°'; };
    $('setSave').onclick = async () => {
      const g = this.game;
      const q = $<HTMLSelectElement>('setQ').value as typeof s.quality;
      const qChanged = q !== s.quality;
      const qChangedFlag = () => qChanged;
      p.name = $<HTMLInputElement>('setName').value.trim().slice(0, 20) || p.name;
      s.quality = q;
      s.volume = +$<HTMLInputElement>('setVol').value;
      s.fov = +$<HTMLInputElement>('setFov').value;
      const gt = $<HTMLSelectElement>('setGhost').value as typeof s.ghostTarget;
      const ghostChanged = gt !== s.ghostTarget;
      s.ghostTarget = gt;
      s.units = $<HTMLSelectElement>('setUnits').value as typeof s.units;
      s.showMinimap = $<HTMLInputElement>('setMap').checked;
      p.club = $<HTMLInputElement>('setClub').value.replace(/[^\w]/g, '').slice(0, 5).toUpperCase();
      const wNew = $<HTMLSelectElement>('setWeather').value as typeof s.weather;
      const weatherChanged = wNew !== s.weather;
      s.weather = wNew;
      s.music = +$<HTMLInputElement>('setMusic').value;
      (window as any).music?.setVolume(s.music);
      if (weatherChanged && g.world && !qChangedFlag()) setTimeout(() => g.load(g.seed, g.mode, g.label, g.state === 'menu' ? 'menu' : 'ready', g.currentTrack ?? undefined), 0);
      s.dynamicRes = $<HTMLInputElement>('setDyn').checked;
      s.showGhost = $<HTMLInputElement>('setShowGhost').checked;
      g.ghostVisible = s.showGhost;
      store.saveSettings(); store.saveProfile();
      g.audio.setVolume(s.volume);
      if (IS_CRAZYGAMES) this.applyVolume();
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

  /** CrazyGames instant multiplayer: go straight into a new private room. The free server can take a while to wake up. */
  async startInstantRoom() {
    const g = this.game;
    this.toast('Starting a private room…', 'Invite friends with the invite button');
    for (let i = 0; i < 8; i++) {
      if (await g.mp.connect()) { this.mpResults = []; g.mp.create('m-' + Math.random().toString(36).slice(2, 8), false); return; }
      await new Promise(r => setTimeout(r, 2500));
    }
    this.toast('Multiplayer server unavailable', 'Try Multiplayer from the menu in a minute');
  }

  /** Join a friend's room from the CrazyGames page while already playing. */
  async joinRoomNow(code: string) {
    const g = this.game;
    if (g.mp.room?.code === code) return;
    if (g.mp.room) { g.mp.leave(); g.clearRemotes(); this.renderRoom(null); }
    g.setPaused(false); $('pause').classList.add('hidden'); $('results').classList.add('hidden'); this.closeModal();
    await this.joinFromLink(code);
  }

  async joinFromLink(code: string) {
    const ok = await this.game.mp.connect();
    if (ok) this.game.mp.join(code); else this.toast('Multiplayer server unavailable', 'Run npm run dev to enable online rooms');
  }

  private inviteShown = '';
  private renderRoom(r: RoomInfo | null) {
    const g = this.game;
    if (IS_CRAZYGAMES) { // CrazyGames' invite button while in a room
      const code = r?.code ?? '';
      if (code !== this.inviteShown) { if (code) portal.showInvite({ room: code }); else portal.hideInvite(); this.inviteShown = code; }
      portal.room(r ? { code: r.code, joinable: r.players.length < 8 } : null);
    }
    if (!r) { $('lobby').classList.add('hidden'); return; }
    $('lobbyCode').textContent = r.code;
    $('lobbyType').textContent = r.isPublic ? 'public' : 'private';
    const me = store.profile.id;
    const sorted = [...r.players].sort((a, b) => (a.finished ?? 1e12) - (b.finished ?? 1e12));
    $('lobbyPlayers').innerHTML = sorted.map(p => `<div class="row ${p.id === me ? 'me' : ''}"><span class="nm">${p.id === r.host ? '<small class="muted">host </small>' : ''}${esc(p.name)}${p.supporter ? star : ''}</span><span class="tm">${p.finished ? fmtTime(p.finished) : ''}</span></div>`).join('');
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
    const swatch = (k: string, c: number, on: boolean, h = 0) => `<div class="gitem ${on ? 'on' : ''}" data-k="${k}" data-v="${c}" data-ok="true"><div class="swatch" style="${h ? `height:${h}px;` : ''}background:#${c.toString(16).padStart(6, '0')}"></div></div>`;
    const body = $('garageBody');
    const reqName = (id?: string) => ACHIEVEMENTS.find(a => a.id === id)?.name ?? '';
    const items = <T extends string>(list: Item<T>[], cur: T, key: 'body' | 'wheels' | 'trail' | 'accessory' | 'stripe' | 'sticker' | 'finish' | 'rimStyle') => list.map(it => {
      const ok = isUnlocked(it.req);
      return `<div class="gitem ${it.id === cur ? 'on' : ''} ${ok ? '' : 'locked'}" data-k="${key}" data-v="${it.id}" data-ok="${ok}">${ok ? '' : ''}${it.name}${ok ? '' : `<small>Unlock: ${reqLabel(it.req, reqName)}</small>`}</div>`;
    }).join('');
    switch (this.gtab) {
      case 'livery': body.innerHTML = `<div class="label" style="grid-column:span 2">Accent colour</div><div class="swatch-grid">` + PAINTS.map(c => swatch('color2', c, c === look.color2)).join('') + '</div>'
        + `<div class="note" style="grid-column:span 2">Used for racing stripes and trim on cars that have them (Vulcan V8, Apex R, Kaze S, Stage Rally).</div>`; break;
      case 'body': {
        const mine = SHOP_CARS.filter(c => ownsCar(c.id));
        const cur = shopCar(look.body) ?? mine[0];
        const custom = store.profile.adminStats?.[cur.id];
        body.innerHTML = `<div class="car-card" style="grid-column:span 2"><div class="car-title"><b>${esc(cur.name)}</b><small>${esc(cur.kind)}${custom ? ' · <span class="up">custom admin stats</span>' : ''}</small></div>${statBars(custom ?? cur.stats)}</div>`
          + mine.map(c => `<div class="gitem car-pick ${c.id === look.body ? 'on' : ''}" data-k="body" data-v="${c.id}" data-ok="true">${esc(c.name)}<small>${esc(c.kind)} · ${statSummary(c.stats)}</small></div>`).join('')
          + `<div class="note" style="grid-column:span 2">Want more? Buy cars in the shop: every car has its own speed, grip and drift.</div>`;
        break;
      }
      case 'wheels': {
        const hidden = shopCar(look.body)?.wheels?.hidden;
        body.innerHTML = (hidden ? '<div class="note" style="grid-column:span 2">This car has no visible wheels.</div>' : `<div class="label" style="grid-column:span 2">Rim design</div>` + items(RIM_STYLES, look.rimStyle ?? 'default', 'rimStyle'))
          + (hidden ? '' : `<div class="label" style="grid-column:span 2">Rim colour</div><div class="swatch-grid"><div class="gitem ${look.rimColor == null ? 'on' : ''}" data-k="rimColor" data-v="" data-ok="true">Stock</div>` + RIM_COLORS.map(c => swatch('rimColor', c, look.rimColor === c)).join('') + '</div>');
        break;
      }
      case 'trail': body.innerHTML = items(TRAILS, look.trail, 'trail'); break;
      case 'accessory': {
        const glowOk = isUnlocked(GLOW_REQ);
        body.innerHTML = `<div class="label" style="grid-column:span 2">Underglow${glowOk ? '' : ` <small class="muted">· ${reqLabel(GLOW_REQ, reqName)}</small>`}</div><div class="swatch-grid"><div class="gitem ${!look.glow ? 'on' : ''}" data-k="glow" data-v="" data-ok="true">Off</div>`
          + GLOWS.map(c => `<div class="gitem ${look.glow === c ? 'on' : ''} ${glowOk ? '' : 'locked'}" data-k="glow" data-v="${c}" data-ok="${glowOk}"><div class="swatch glow" style="height:26px;background:#${c.toString(16).padStart(6, '0')};box-shadow:0 0 12px #${c.toString(16).padStart(6, '0')}"></div></div>`).join('') + '</div>';
        break;
      }
      case 'paint': body.innerHTML = `<div class="label" style="grid-column:span 2">Finish</div>` + items(FINISHES, look.finish ?? 'gloss', 'finish')
        + `<div class="label" style="grid-column:span 2">Colour</div><div class="swatch-grid">` + PAINTS.map(c => swatch('paint', c, c === look.paint)).join('') + '</div>'
        + `<label class="field custom-colour" style="grid-column:span 2">Any colour<input type="color" id="gPaint" value="#${look.paint.toString(16).padStart(6, '0')}" /></label>`
        + (shopCar(look.body) && !shopCar(look.body)!.paintable ? '<div class="note" style="grid-column:span 2">This car has its own paint job — colour applies to paintable cars.</div>' : ''); break;
      case 'achievements': body.innerHTML = ACHIEVEMENTS.map(a => `<div class="gitem ach ${p.achievements[a.id] ? 'on' : 'locked'}"><i class="medal ${p.achievements[a.id] ? 'm3' : 'm0'}"></i><div>${a.name}<small>${a.desc}</small></div></div>`).join(''); break;
    }
    body.querySelectorAll<HTMLElement>('[data-k]').forEach(el => el.onclick = () => {
      if (el.dataset.ok !== 'true') { this.toast('Locked', 'Earn the award to unlock this item'); return; }
      const k = el.dataset.k!, v = el.dataset.v!;
      if (['paint', 'color2', 'rimColor', 'glow'].includes(k)) { if (v === '') delete (look as any)[k]; else (look as any)[k] = +v; }
      else if ((k === 'rimStyle' && v === 'default') || (k === 'finish' && v === 'gloss')) delete (look as any)[k];
      else (look as any)[k] = v;
      store.saveProfile();
      this.game.rebuildCar();
      this.renderGarage();
    });
    const pick = document.getElementById('gPaint') as HTMLInputElement | null;
    if (pick) { pick.oninput = () => { look.paint = parseInt(pick.value.slice(1), 16); this.game.rebuildCar(); }; pick.onchange = () => { store.saveProfile(); this.renderGarage(); }; }
    const num = document.getElementById('gNumber') as HTMLInputElement | null;
    if (num) num.onchange = () => { const n = parseInt(num.value, 10); look.number = Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : -1; store.saveProfile(); this.game.rebuildCar(); };
    $('garageNote').textContent = `Level ${levelOf(p.xp)} · ${p.xp} XP · Each car has its own stats; paint, rims and extras are looks only.`;
  }

  // ------------------------------------------------------------------ shop
  private renderShop() {
    const g = this.game, p = store.profile;
    const car = shopCar(this.shopSel)!;
    g.rebuildCar({ ...p.look, body: car.id }); // 3D preview only; nothing is saved until bought
    $('shopCash').textContent = money(p.cash);
    const list = $('shopList'), top = list.scrollTop;
    list.innerHTML = SHOP_CARS.filter(c => !IS_CRAZYGAMES || !c.supporter || ownsCar(c.id)).map(c => {
      const have = ownsCar(c.id);
      const tag = have ? (p.look.body === c.id ? 'Driving' : 'Owned') : c.supporter ? 'Supporter thank-you' : money(c.price);
      const tier = `<i class="tier" style="width:${Math.round(statTotal(c.stats) / 60 * 100)}%"></i>`;
      return `<button class="sitem ${c.id === this.shopSel ? 'on' : ''} ${c.supporter ? 'supp' : ''} ${have ? 'have' : c.supporter || p.cash < c.price ? 'poor' : ''}" data-car="${c.id}">${c.name}<small>${tag}</small>${tier}</button>`;
    }).join('');
    list.scrollTop = top;
    list.querySelectorAll<HTMLElement>('[data-car]').forEach(b => b.onclick = () => { this.shopSel = b.dataset.car as ShopBody; this.renderShop(); });
    const owned = ownsCar(car.id), driving = p.look.body === car.id;
    $('shopName').textContent = car.name;
    $('shopDesc').textContent = car.desc + (car.paintable ? ' Takes your paint colour.' : '');
    let st = document.getElementById('shopStats');
    if (!st) { st = document.createElement('div'); st.id = 'shopStats'; st.className = 'shop-stats'; $('shopList').insertAdjacentElement('afterend', st); }
    const mine = shopCar(p.look.body) ?? shopCar('pip')!;
    st.innerHTML = `<div class="car-title"><b>${esc(car.kind)}</b><small>${car.id !== mine.id ? `vs your ${esc(mine.name)}: <span class="up">green</span> = better, <span class="down">red</span> = worse` : 'the car you drive'}</small></div>` + statBars(car.stats, car.id !== mine.id ? mine.stats : undefined);
    $('shopTest').classList.toggle('hidden', owned);
    const buy = $<HTMLButtonElement>('shopBuy');
    buy.disabled = driving || (!owned && !car.supporter && p.cash < car.price);
    buy.textContent = driving ? 'Driving' : owned ? 'Drive it' : car.supporter ? 'How to get it' : p.cash < car.price ? `Need ${money(car.price - p.cash)}` : `Buy ${money(car.price)}`;
    buy.onclick = () => {
      if (!owned && car.supporter) { this.openSupport(); return; }
      const isNew = !ownsCar(car.id);
      if (isNew && !buyCar(car.id)) return;
      p.look.body = car.id;
      store.saveProfile();
      g.rebuildCar();
      if (isNew) { g.audio.ensure(); g.audio.finish(); this.toast(`${car.name} is yours!`, 'You are driving it now. Swap cars any time in the Garage.'); }
      this.renderShop();
    };
  }

  /** Try the selected shop car for a minute on today's map. */
  private async startTestDrive() {
    const g = this.game, car = shopCar(this.shopSel);
    if (!car) return;
    g.testLook = { ...store.profile.look, body: car.id };
    this.shopOpen = false;
    const d = todayKey();
    await g.load(dailySeed(d), 'testdrive', `Test drive · ${car.name}`, 'ready');
    this.toast(`Test driving the ${car.name}`, 'One minute, no records or cash. Esc to stop.');
  }

  /** Back to the shop with the car that was being tried still selected. */
  private ending = false;
  async endTestDrive() {
    if (this.ending) return;
    this.ending = true;
    const g = this.game;
    g.setPaused(false);
    $('pause').classList.add('hidden');
    $('results').classList.add('hidden');
    g.testLook = null;
    await g.load(dailySeed(todayKey()), 'daily', `#${dailyNumber(todayKey())}`, 'menu');
    this.shopOpen = true;
    g.setState('garage');
    this.ending = false;
  }

  // ------------------------------------------------------------------ CrazyGames (only used in that build)
  private lastPos = 0;
  private fx: CanvasRenderingContext2D | null = null;
  private streaks: { a: number; r: number; v: number; l: number }[] = [];
  /** race position badge, overtake call-out, speed lines and the tutorial skip button */
  private buildPortalHud() {
    const hud = $('hud');
    hud.insertAdjacentHTML('afterbegin', '<canvas id="speedFx" class="speed-fx"></canvas>');
    hud.insertAdjacentHTML('beforeend', `
      <div id="hudPos" class="hud-pos hidden"><b id="hudPosN">4</b><small id="hudPosOf">/4</small></div>
      <div id="hudCall" class="hud-call"></div>
      <button id="skipTut" class="btn skip-tut hidden">Skip tutorial<svg class="i" aria-hidden="true"><use href="#i-play"/></svg></button>`);
    $('skipTut').onclick = () => this.finishTutorial();
    const cv = $<HTMLCanvasElement>('speedFx');
    const size = () => { cv.width = Math.round(innerWidth / 2); cv.height = Math.round(innerHeight / 2); };
    size(); addEventListener('resize', size);
    this.fx = cv.getContext('2d');
    for (let i = 0; i < 46; i++) this.streaks.push({ a: Math.random() * Math.PI * 2, r: Math.random(), v: 0.6 + Math.random() * 0.8, l: 0.08 + Math.random() * 0.12 });
  }
  private callout(text: string, cls = '') {
    const el = $('hudCall');
    el.className = 'hud-call ' + cls; void el.offsetWidth; el.textContent = text; el.classList.add('show');
  }
  private portalHudTick() {
    const g = this.game;
    const live = !!g.rivals && ['countdown', 'racing', 'finished'].includes(g.state) && !g.paused;
    const badge = $('hudPos');
    badge.classList.toggle('hidden', !live);
    if (live && g.rivals && g.state !== 'finished') {
      const p = g.rivals.position(null);
      if (g.state === 'racing' && this.lastPos && p < this.lastPos) { this.callout(p === 1 ? 'INTO THE LEAD!' : `OVERTAKE! P${p}`, p === 1 ? 'gold' : ''); g.audio.checkpoint(); badge.classList.remove('bump'); void badge.offsetWidth; badge.classList.add('bump'); }
      if (g.state === 'racing' && this.lastPos && p > this.lastPos) this.callout(`P${p}`, 'lost');
      this.lastPos = g.state === 'racing' ? p : 0;
      $('hudPosN').textContent = String(p);
      $('hudPosOf').textContent = '/' + g.rivals.field;
      badge.classList.toggle('lead', p === 1);
    }
    // speed lines at high speed and while boosting
    const x = this.fx; if (!x) return;
    const W = x.canvas.width, H = x.canvas.height;
    x.clearRect(0, 0, W, H);
    if (g.state !== 'racing' || g.paused) return;
    const sp = g.phys.speed, boost = g.phys.boosting;
    const k = Math.min(1, Math.max(0, (sp - 24) / 16)) * 0.55 + (boost ? 0.45 : 0);
    if (k <= 0.02) return;
    const cx = W / 2, cy = H * 0.46, R = Math.hypot(W, H) * 0.55;
    x.lineCap = 'round';
    for (const s of this.streaks) {
      s.r += s.v * 0.035 * (0.6 + k);
      if (s.r > 1) { s.r = 0.25 + Math.random() * 0.2; s.a = Math.random() * Math.PI * 2; }
      const r0 = R * s.r, r1 = R * Math.min(1.1, s.r + s.l * (0.5 + k));
      const ca = Math.cos(s.a), sa = Math.sin(s.a);
      x.strokeStyle = boost ? `rgba(255,214,120,${0.35 * k})` : `rgba(255,255,255,${0.28 * k})`;
      x.lineWidth = 1 + 1.5 * k;
      x.beginPath(); x.moveTo(cx + ca * r0, cy + sa * r0 * 0.75); x.lineTo(cx + ca * r1, cy + sa * r1 * 0.75); x.stroke();
    }
  }
  /** First visit on CrazyGames: straight into the driving school. */
  async startTutorial() {
    await this.game.load('tutorial', 'tutorial', 'Driving School', 'ready', TUTORIAL_TRACK);
    this.toast('Welcome to Ridgeline Rally!', 'A quick driving lesson, or skip it any time');
  }
  /** Tutorial done (or skipped): on to the first race against the rivals. */
  private tutorialEnding = false;
  async finishTutorial() {
    if (this.tutorialEnding) return;
    this.tutorialEnding = true;
    store.profile.tutorialDone = true; store.saveProfile();
    $('results').classList.add('hidden'); this.closeModal();
    await this.playDaily(0);
    this.toast('Race!', 'Beat the 3 other drivers to the finish');
    this.tutorialEnding = false;
  }

  private inAd = false;
  /** Game sound respects the CrazyGames mute setting and goes silent during ads. */
  applyVolume() {
    const silent = this.inAd || portal.muted;
    this.game.audio.setVolume(silent ? 0 : store.settings.volume);
    (window as any).music?.setVolume(silent ? 0 : store.settings.music);
  }
  /** Show an ad with the game paused, muted and the screen blocked. Resolves true if it was watched. */
  private async adBreak(type: 'midgame' | 'rewarded'): Promise<boolean> {
    if (!portal.active || this.inAd) return false;
    let block = document.getElementById('adBlock');
    if (!block) { block = document.createElement('div'); block.id = 'adBlock'; block.className = 'ad-block hidden'; document.body.appendChild(block); }
    const wasPaused = this.game.paused;
    return portal.ad(type, {
      start: () => { this.inAd = true; block!.classList.remove('hidden'); this.game.setPaused(true); this.applyVolume(); },
      end: () => { this.inAd = false; block!.classList.add('hidden'); this.game.setPaused(wasPaused); this.applyVolume(); },
    });
  }
  /** Results screen: watch an ad to double this run's cash (once per run). */
  private offerDouble(earned: number) {
    if (!IS_CRAZYGAMES) return;
    let b = document.getElementById('resDouble') as HTMLButtonElement | null;
    if (!b) {
      b = document.createElement('button');
      b.id = 'resDouble'; b.className = 'btn small res-double';
      $('resCash').insertAdjacentElement('afterend', b);
    }
    const show = portal.active && earned > 0 && this.game.mode !== 'multi' && this.game.mode !== 'tutorial';
    b.classList.toggle('hidden', !show);
    if (!show) return;
    b.disabled = false;
    b.innerHTML = `<svg class="i" aria-hidden="true"><use href="#i-play"/></svg>Watch an ad: double to +${money(earned * 2)}`;
    b.onclick = async () => {
      b!.disabled = true;
      const ok = await this.adBreak('rewarded');
      if (ok) {
        addCash(earned);
        b!.textContent = `Doubled! +${money(earned)} extra`;
        this.toast('Cash doubled', `+${money(earned)}`);
      } else {
        b!.disabled = false;
        this.toast('No ad available right now', 'Try again in a moment');
      }
    };
  }

  // ------------------------------------------------------------------ results
  private showResults(info: FinishInfo) {
    const g = this.game;
    $('resTitle').textContent = info.place ? `${ordinal(info.place)} place${info.place === 1 ? '!' : ''}` : g.mode === 'practice' ? 'Practice run' : `${g.label} complete`;
    $('resTitle').classList.toggle('win', info.place === 1);
    $('resTime').textContent = fmtTime(info.time);
    $('resBadge').classList.toggle('hidden', !info.newPB);
    $('resPB').textContent = fmtTime(info.pb);
    $('resRank').textContent = info.submitted && info.rank ? `#${info.rank} of ${info.total}` : g.mode === 'practice' ? 'practice' : '—';
    $('resWR').innerHTML = info.wr != null ? `${fmtTime(info.wr)}${info.wrName ? ` <small class="by">${esc(info.wrName)}</small>` : ''}` : '—';
    const gap = info.wr != null ? info.time - info.wr : null;
    $('resGap').textContent = gap == null ? '—' : gap <= 0 ? 'RECORD!' : '+' + (gap / 1000).toFixed(3) + 's';
    // drift runs show points instead of times
    ($('resWR').previousElementSibling as HTMLElement).textContent = info.drift ? 'Best score' : 'World record';
    ($('resGap').previousElementSibling as HTMLElement).textContent = info.drift ? 'Time' : 'Gap to record';
    ($('resPB').previousElementSibling as HTMLElement).textContent = info.drift ? 'Your best' : 'Personal best';
    if (info.drift) {
      $('resTime').textContent = info.drift.score.toLocaleString() + ' pts';
      $('resPB').textContent = info.drift.pb.toLocaleString();
      $('resWR').textContent = info.drift.best != null ? info.drift.best.toLocaleString() : '—';
      $('resGap').textContent = fmtTime(info.time);
      $('resRank').textContent = info.drift.rank ? `#${info.drift.rank} of ${info.drift.total}` : '—';
    }
    const m = info.medals;
    $('resMedal').innerHTML = info.drift || !m.author ? '' : [m.bronze, m.silver, m.gold, m.author].map((t, i) => `<span class="${info.medal >= i + 1 ? 'got' : ''}">${medalDot(i + 1)}${fmtTime(t)}</span>`).join('');
    const c = info.cash, parts = [`finish ${money(c.finish)}`];
    if (c.medal) parts.push(`medal ${money(c.medal)}`);
    if (c.drift) parts.push(`drifts ${money(c.drift)}`);
    if (c.place) parts.push(`${ordinal(info.place!)} place ${money(c.place)}`);
    $('resCash').textContent = `+${money(c.finish + c.medal + c.drift + (c.place ?? 0))} (${parts.join(' · ')})`;
    this.offerDouble(c.finish + c.medal + c.drift + (c.place ?? 0));
    if (info.newPB || info.medal >= 3 || info.place === 1) portal.happytime();
    $('resXp').textContent = `+${Math.round(info.xp)} XP · Level ${levelOf(store.profile.xp)}${info.levelUp ? ' LEVEL UP!' : ''}`;
    const tid = g.mode === 'track' ? g.hubTrackId : null;
    $('resRate').classList.toggle('hidden', !tid);
    if (tid) {
      $('resRate').innerHTML = 'Rate this track: ' + [1, 2, 3, 4, 5].map(n => `<button data-star="${n}">★</button>`).join('');
      $('resRate').querySelectorAll<HTMLElement>('[data-star]').forEach(b => b.onclick = async () => {
        const n = +b.dataset.star!;
        $('resRate').querySelectorAll<HTMLElement>('[data-star]').forEach(x => x.classList.toggle('on', +x.dataset.star! <= n));
        try { await hub.rate(tid, n); this.rated.add(tid); this.toast('Thanks for rating!'); } catch { this.toast('Could not save rating'); }
      });
    }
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
    const last = new Map<string, string>();
    const set = (id: string, v: string) => { if (last.get(id) !== v) { last.set(id, v); $(id).textContent = v; } };
    let centre = '', boostW = -1, mapAt = 0, arc = -1;
    const gs = document.getElementById('gaugeSpeed') as unknown as SVGElement, gb = document.getElementById('gaugeBoost') as unknown as SVGElement;
    const tick = () => {
      requestAnimationFrame(tick);
      const g = this.game;
      if (IS_CRAZYGAMES) { portal.gameplay(!g.paused && !this.inAd && ['ready', 'countdown', 'racing', 'lobby'].includes(g.state)); this.portalHudTick(); }
      if ($('hud').classList.contains('hidden') && g.state !== 'replay') return;
      if (!g.world) return;
      const h = g.hud();
      const mph = store.settings.units === 'mph';
      set('hudTimer', fmtTime(g.state === 'replay' ? h.replayT * 1000 : h.time));
      set('hudSpeed', String(Math.round(h.speed * (mph ? 2.237 : 3.6))));
      set('hudUnits', mph ? 'mph' : 'km/h');
      set('hudGear', String(h.gear));
      const sp = Math.round(Math.min(1, h.speed / 46) * 100);
      if (sp !== arc) { arc = sp; gs.style.strokeDasharray = `${sp} 200`; }
      const bw = Math.round(h.boost * 100);
      if (bw !== boostW) { boostW = bw; gb.style.strokeDasharray = `${bw} 200`; }
      set('hudSurface', h.surface);
      set('cpCount', `${h.cp}/${h.cpTotal}`);
      set('cpDist', `${Math.round(h.nextDist)} m`);
      set('hudCoins', `${h.coins.got}/${h.coins.total}`);
      set('hudCash', money(store.profile.cash));
      if (h.drift) { set('driftScore', h.drift.score.toLocaleString()); set('driftChain', h.drift.chain > 0 ? `+${h.drift.chain.toLocaleString()}  x${h.drift.combo}` : ''); }
      if (lastCp !== h.cp + h.cpTotal * 100) {
        lastCp = h.cp + h.cpTotal * 100;
        $('cpPips').innerHTML = Array.from({ length: h.cpTotal }, (_, i) => `<i class="${i < h.cp ? 'on' : ''}"></i>`).join('');
      }
      const gh = $('hudGhost');
      if (h.ghost) { const t = `${h.ghost.ahead ? 'AHEAD' : 'BEHIND'} of ghost · ${Math.round(h.ghost.meters)} m`; if (last.get('gh') !== t) { last.set('gh', t); gh.textContent = t; gh.className = 'hud-ghost ' + (h.ghost.ahead ? 'ahead' : 'behind'); } }
      else if (last.get('gh')) { last.set('gh', ''); gh.textContent = ''; }
      // centre messages
      let html = '';
      if (g.state === 'ready') {
        const rec = g.hasRecords ? (g.record ? `<div class="start-rec">Track record <b>${fmtTime(g.record.time)}</b> by <b>${esc(g.record.name)}</b></div>` : '<div class="start-rec">No record yet — set the first time!</div>') : '';
        html = `<div class="start-card"><h3>Drive to start</h3>${rec}<div class="keys"><span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>drive</span><span><kbd>Space</kbd>drift</span><span><kbd>Shift</kbd>boost</span><span><kbd>J</kbd>jump</span><span><kbd>R</kbd>recover</span><span><kbd>F</kbd>restart</span><span><kbd>C</kbd>camera</span></div></div>`;
      } else if (g.state === 'countdown') {
        const remain = Math.ceil((g.countdownAt - performance.now()) / 1000);
        html = `<div class="big">${remain > 0 ? remain : 'GO!'}</div>`;
      } else if (g.state === 'racing' && h.time < 900 && g.mode === 'multi') {
        html = `<div class="big">GO!</div>`;
      }
      if (html !== centre) { centre = html; $('hudCenter').innerHTML = html; }
      const now = performance.now();
      if (store.settings.showMinimap && now - mapAt > 45) { mapAt = now; g.drawMinimap(mm, 180); }
      if (g.state === 'replay' && g.lastRun) {
        set('replayTime', fmtTime(h.replayT * 1000));
        $<HTMLInputElement>('replaySeek').value = String(Math.round((h.replayT * 1000 / g.lastRun.time) * 1000));
      }
    };
    tick();
  }
}
