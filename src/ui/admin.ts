// Secret admin panel: opened by tapping the menu logo five times, unlocked by a code the server checks.
import { api } from '../platform';
import { SHOP_CARS } from '../vehicle/shopCars';
import { STAT_NAMES, CarStats } from '../vehicle/physics';
import { store, addCash, ACHIEVEMENTS } from '../game/storage';
import { shopCar } from '../vehicle/shopCars';
import { net } from '../game/net';
import { CAR_DEFAULTS, carOverrides, applyCarOverrides, CarOverrides } from '../game/account';
import { xpForLevel } from '../game/features';

export interface AdminHost {
  modal(title: string, html: string): void;
  close(): void;
  toast(title: string, sub?: string): void;
  /** current daily leaderboard key and the key of the track being driven */
  boards(): { label: string; seed: string }[];
  /** the player's car changed: rebuild it and its handling */
  refreshCar(): void;
}

const esc = (s: string) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const money = (n: number) => '$' + Math.round(n).toLocaleString();
const TOKEN = 'ridgeline:admin';
const token = () => sessionStorage.getItem(TOKEN) || '';
const call = async (path: string, body?: unknown) => {
  const r = await fetch(api('/api/admin/' + path), { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': token() }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 403 && path !== 'login') sessionStorage.removeItem(TOKEN);
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
};

let taps: number[] = [];
/** Five quick taps on the logo opens the code prompt. */
export function logoTap(host: AdminHost) {
  const now = performance.now();
  taps = taps.filter(t => now - t < 2500); taps.push(now);
  if (taps.length >= 5) { taps = []; if (token()) openPanel(host); else openLogin(host); }
}

function openLogin(host: AdminHost) {
  host.modal('Admin', `
    <div class="field">Admin code<input type="password" id="admCode" inputmode="numeric" autocomplete="off" maxlength="32" /></div>
    <button class="btn primary" id="admGo">Unlock</button>
    <div class="note left" id="admMsg" role="status"></div>`);
  const input = document.getElementById('admCode') as HTMLInputElement, msg = document.getElementById('admMsg')!;
  input.focus();
  const go = async () => {
    msg.textContent = 'Checking…';
    try { const d = await call('login', { code: input.value }); sessionStorage.setItem(TOKEN, d.token); openPanel(host); }
    catch (e) { msg.textContent = (e as Error).message; input.select(); }
  };
  document.getElementById('admGo')!.onclick = go;
  input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') go(); };
}

type Tab = 'overview' | 'cars' | 'me' | 'gift' | 'board' | 'announce';
let tab: Tab = 'overview';

async function openPanel(host: AdminHost) {
  const tabs: [Tab, string][] = [['overview', 'Overview'], ['cars', 'Car stats'], ['me', 'My profile'], ['gift', 'Give players'], ['board', 'Leaderboards'], ['announce', 'Announce']];
  host.modal('Admin panel', `<div class="tabs admin-tabs" id="admTabs">${tabs.map(([k, l]) => `<button data-at="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div><div id="admBody" class="admin-body"><div class="note">Loading…</div></div>`);
  document.getElementById('admTabs')!.onclick = e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-at]'); if (b) { tab = b.dataset.at as Tab; openPanel(host); } };
  const body = document.getElementById('admBody')!;
  try { await render(host, body); } catch (e) { body.innerHTML = `<div class="note">${esc((e as Error).message)}</div>`; }
}

async function render(host: AdminHost, body: HTMLElement) {
  const refresh = () => openPanel(host);
  if (tab === 'overview') {
    const o = await call('overview');
    body.innerHTML = `<div class="admin-stats">${[['Players with a time', o.players], ['Runs today', o.runsToday], ['Online now', o.online], ['Race rooms', o.rooms], ['Community tracks', o.tracks], ['Google accounts', o.accounts], ['Supporters', o.supporters]].map(([l, v]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>
      <div class="note left">Current announcement: ${o.announce ? esc(o.announce) : '<i>none</i>'}</div>
      <button class="btn" id="admOut">Lock admin</button>`;
    document.getElementById('admOut')!.onclick = () => { sessionStorage.removeItem(TOKEN); host.close(); host.toast('Admin locked'); };
    return;
  }
  if (tab === 'cars') {
    const cars = SHOP_CARS;
    const mine = shopCar(store.profile.look.body) ?? SHOP_CARS[0];
    const myStats = store.profile.adminStats?.[mine.id] ?? mine.stats;
    body.innerHTML = `<div class="mycar"><b>Just my car: ${esc(mine.name)}${store.profile.adminStats?.[mine.id] ? ' <em class="up">(custom)</em>' : ''}</b>
        <div class="adm-row head"><span></span>${STAT_NAMES.map(([, l]) => `<span>${l.slice(0, 5)}</span>`).join('')}</div>
        <div class="adm-row" id="admMine"><span>Your stats</span>${STAT_NAMES.map(([k]) => `<input type="number" min="1" max="30" step="1" data-k="${k}" value="${myStats[k]}" />`).join('')}</div>
        <div class="btn-row"><button class="btn primary" id="admSaveMine">Save for my car only</button><button class="btn" id="admClearMine">Clear</button></div>
        <div class="note left">Only changes your own car on your save. Times set with custom stats are not saved or sent to leaderboards.</div></div>
      <div class="note left">Below: changes for <b>every player</b> (they load them next time they open the game). 1 to 30 each; the normal range is 1 to 10.</div>
      <div class="admin-cars"><div class="adm-row head"><span>Car</span>${STAT_NAMES.map(([, l]) => `<span>${l.slice(0, 5)}</span>`).join('')}<span>Price</span></div>
      ${cars.map(c => `<div class="adm-row" data-car="${c.id}"><span title="${esc(c.kind)}">${esc(c.name)}${carOverrides[c.id] ? ' <em>*</em>' : ''}</span>${STAT_NAMES.map(([k]) => `<input type="number" min="1" max="30" step="1" data-k="${k}" value="${c.stats[k]}" />`).join('')}<input type="number" min="0" step="100" data-k="price" value="${c.price}" class="price" /></div>`).join('')}</div>
      <div class="btn-row"><button class="btn primary" id="admSaveCars">Save for everyone</button><button class="btn" id="admResetCars">Reset all to default</button></div>`;
    const collect = (): CarOverrides => {
      const out: CarOverrides = {};
      body.querySelectorAll<HTMLElement>('.adm-row[data-car]').forEach(row => {
        const id = row.dataset.car!, d = CAR_DEFAULTS[id];
        const val = (k: string) => Math.round(Number((row.querySelector(`[data-k="${k}"]`) as HTMLInputElement).value));
        const stats = Object.fromEntries(STAT_NAMES.map(([k]) => [k, Math.max(1, Math.min(30, val(k) || 1))])) as unknown as CarStats;
        const price = Math.max(0, val('price') || 0);
        const e: CarOverrides[string] = {};
        if (STAT_NAMES.some(([k]) => stats[k] !== d.stats[k])) e.stats = stats;
        if (price !== d.price) e.price = price;
        if (e.stats || e.price !== undefined) out[id] = e;
      });
      return out;
    };
    document.getElementById('admSaveMine')!.onclick = () => {
      const row = document.getElementById('admMine')!;
      const stats = Object.fromEntries(STAT_NAMES.map(([k]) => [k, Math.max(1, Math.min(30, Math.round(Number((row.querySelector(`[data-k="${k}"]`) as HTMLInputElement).value)) || 1))])) as unknown as CarStats;
      (store.profile.adminStats ??= {})[mine.id] = stats; store.saveProfile(); host.refreshCar();
      host.toast(`Custom stats on your ${mine.name}`, 'Only your car; these times stay off the leaderboards'); refresh();
    };
    document.getElementById('admClearMine')!.onclick = () => {
      if (store.profile.adminStats) delete store.profile.adminStats[mine.id];
      store.saveProfile(); host.refreshCar(); host.toast(`${mine.name} back to normal stats`); refresh();
    };
    document.getElementById('admSaveCars')!.onclick = async () => { try { const d = await call('cars', { cars: collect() }); applyCarOverrides(d.cars); host.refreshCar(); host.toast('Car stats saved', `${Object.keys(d.cars).length} car(s) changed from default`); refresh(); } catch (e) { host.toast('Could not save', (e as Error).message); } };
    document.getElementById('admResetCars')!.onclick = async () => { try { await call('cars', { cars: {} }); applyCarOverrides({}); host.refreshCar(); host.toast('All cars back to default'); refresh(); } catch (e) { host.toast('Could not reset', (e as Error).message); } };
    return;
  }
  if (tab === 'me') {
    const p = store.profile;
    body.innerHTML = `<div class="note left">Changes to <b>your own</b> save on this device (synced to your Google account if signed in).</div>
      <div class="admin-grid">
        <button class="btn" data-me="cash1">+ $1,000</button><button class="btn" data-me="cash10">+ $10,000</button>
        <button class="btn" data-me="cars">Unlock every car</button><button class="btn" data-me="level">Level 20</button>
        <button class="btn" data-me="awards">Unlock all awards</button><button class="btn" data-me="reset">Cash to $0</button>
      </div><div class="note left">Cash ${money(p.cash)} · ${p.owned.length} cars owned · ${p.xp} XP</div>`;
    body.querySelectorAll<HTMLElement>('[data-me]').forEach(b => b.onclick = () => {
      const k = b.dataset.me;
      if (k === 'cash1') addCash(1000);
      if (k === 'cash10') addCash(10000);
      if (k === 'cars') for (const c of SHOP_CARS) if (!c.supporter && !c.starter && !p.owned.includes(c.id)) p.owned.push(c.id);
      if (k === 'level') p.xp = Math.max(p.xp, xpForLevel(20));
      if (k === 'awards') for (const a of ACHIEVEMENTS) p.achievements[a.id] ??= Date.now();
      if (k === 'reset') p.cash = 0;
      store.saveProfile(); host.toast('Done'); refresh();
    });
    return;
  }
  if (tab === 'gift' || tab === 'board') {
    const boards = host.boards();
    const sel = (body.dataset.seed as string) || boards[0].seed;
    const b = await net.leaderboard(sel);
    const carOpts = SHOP_CARS.filter(c => !c.supporter && !c.starter).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    body.innerHTML = `<div class="field">Leaderboard<select id="admSeed">${boards.map(x => `<option value="${esc(x.seed)}" ${x.seed === sel ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>
      ${tab === 'gift' ? `<div class="note left">Gifts arrive the next time that player opens the menu.</div><div class="admin-gift"><input type="number" id="admGiftCash" min="0" step="100" placeholder="Cash" /><select id="admGiftCar"><option value="">No car</option>${carOpts}</select></div>` : '<div class="note left">Delete cheated or broken times.</div>'}
      <div class="admin-list">${b.entries.map(e => `<div class="row"><span class="rank">${e.rank}</span><span class="nm">${esc(e.name)}</span><span class="tm">${(e.time / 1000).toFixed(3)}</span>${tab === 'gift' ? `<button class="btn small" data-gift="${esc(e.id)}" data-name="${esc(e.name)}">Gift</button>` : `<button class="btn small danger" data-del="${esc(e.id)}" data-name="${esc(e.name)}">Delete</button>`}</div>`).join('') || '<div class="note">No times on this board yet.</div>'}</div>`;
    (document.getElementById('admSeed') as HTMLSelectElement).onchange = e => { body.dataset.seed = (e.target as HTMLSelectElement).value; render(host, body); };
    body.querySelectorAll<HTMLElement>('[data-gift]').forEach(btn => btn.onclick = async () => {
      const cash = Number((document.getElementById('admGiftCash') as HTMLInputElement).value) || 0, car = (document.getElementById('admGiftCar') as HTMLSelectElement).value;
      if (!cash && !car) { host.toast('Pick some cash or a car first'); return; }
      try { await call('gift', { id: btn.dataset.gift, cash, cars: car ? [car] : [] }); host.toast('Gift sent', `${btn.dataset.name} gets it next time they open the game`); } catch (e) { host.toast('Could not send', (e as Error).message); }
    });
    body.querySelectorAll<HTMLElement>('[data-del]').forEach(btn => btn.onclick = async () => {
      if (!confirm(`Delete ${btn.dataset.name}'s time from this leaderboard? This can't be undone.`)) return;
      try { await call('run-delete', { seed: sel, id: btn.dataset.del }); host.toast('Time deleted'); render(host, body); } catch (e) { host.toast('Could not delete', (e as Error).message); }
    });
    return;
  }
  if (tab === 'announce') {
    const o = await call('overview');
    body.innerHTML = `<div class="field">Message shown to everyone in the menu (leave empty to remove)<input type="text" id="admMsgText" maxlength="140" value="${esc(o.announce || '')}" /></div>
      <button class="btn primary" id="admAnnounce">Publish</button>`;
    const inp = document.getElementById('admMsgText') as HTMLInputElement;
    inp.onkeydown = e => e.stopPropagation();
    document.getElementById('admAnnounce')!.onclick = async () => { try { await call('announce', { text: inp.value }); host.toast(inp.value ? 'Announcement published' : 'Announcement removed'); } catch (e) { host.toast('Could not publish', (e as Error).message); } };
  }
}
