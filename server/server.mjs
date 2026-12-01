// Ridgeline Rally backend: leaderboards + ghost storage (HTTP) and race rooms (WebSocket).
// Persistence: Postgres when DATABASE_URL is set (e.g. a free Neon/Supabase database),
// otherwise a local JSON file (server/data/db.json).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { WebSocketServer } from 'ws';
import { checkCode } from './supporters.mjs';
import crypto from 'node:crypto';

// Supporter settings (set on Render): where the support button goes, and the secret behind the codes.
const SUPPORT_URL = /^https:\/\//.test(process.env.SUPPORT_URL || '') ? process.env.SUPPORT_URL : '';
const SUPPORTER_SECRET = (process.env.SUPPORTER_SECRET || '').length >= 16 ? process.env.SUPPORTER_SECRET : '';
const DEVICES_PER_CODE = 3;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// hosting platforms provide PORT; in dev we ignore it so we never collide with Vite
const PORT = Number(process.env.RR_PORT || (process.argv.includes('--serve-dist') && process.env.PORT) || 8787);
const SERVE_DIST = process.argv.includes('--serve-dist');
const DIST = path.join(__dirname, '..', 'dist');
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

// ------------------------------------------------------------------ persistence
let db = { runs: {}, scores: {}, tracks: {}, supporters: {}, codes: {}, admin: { cars: {}, gifts: {}, announce: '' }, cloud: {} }; // supporters[playerId], codes[code] = [playerIds]
 // runs[seed][id], scores[seed][id], tracks[trackId]
const pending = new Set(); // "seed\u0000id" keys waiting to be written
const markDirty = (seed, id) => pending.add(seed + '\u0000' + id);
const pendingKV = new Set(); // 'scores:<seed>' / 'track:<id>'
const markKV = k => pendingKV.add(k);
let pool = null;

async function initStorage() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false }, max: 3 });
    await pool.query('CREATE TABLE IF NOT EXISTS runs (seed TEXT NOT NULL, id TEXT NOT NULL, data JSONB NOT NULL, PRIMARY KEY (seed, id))');
    const { rows } = await pool.query('SELECT seed, id, data FROM runs');
    for (const r of rows) (db.runs[r.seed] ??= {})[r.id] = r.data;
    await pool.query('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v JSONB NOT NULL)');
    const kv = await pool.query('SELECT k, v FROM kv');
    for (const r of kv.rows) {
      if (r.k === 'meta:supporters') { db.supporters = r.v.supporters || {}; db.codes = r.v.codes || {}; }
      else if (r.k.startsWith('scores:')) db.scores[r.k.slice(7)] = r.v;
      else if (r.k.startsWith('track:')) db.tracks[r.k.slice(6)] = r.v;
      else if (r.k === 'meta:admin') db.admin = { cars: {}, gifts: {}, announce: '', ...r.v };
      else if (r.k.startsWith('cloud:')) db.cloud[r.k.slice(6)] = r.v;
    }
    console.log(`Storage: Postgres (${rows.length} runs loaded)`);
  } else {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    try { db = { runs: {}, scores: {}, tracks: {}, supporters: {}, codes: {}, admin: { cars: {}, gifts: {}, announce: '' }, cloud: {}, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; } catch { /* fresh */ }
    console.log('Storage: local JSON file (records reset if the host wipes its disk; set DATABASE_URL for Postgres)');
  }
}

async function flush() {
  if (!pending.size && !pendingKV.size) return;
  const keys = [...pending];
  pending.clear();
  const kvKeys = [...pendingKV];
  pendingKV.clear();
  if (pool) {
    for (const k of kvKeys) {
      const v = k === 'meta:supporters' ? { supporters: db.supporters, codes: db.codes } : k === 'meta:admin' ? db.admin : k.startsWith('cloud:') ? db.cloud[k.slice(6)] : k.startsWith('scores:') ? db.scores[k.slice(7)] : db.tracks[k.slice(6)];
      if (!v) continue;
      try { await pool.query('INSERT INTO kv (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v', [k, v]); }
      catch (e) { console.error('db write failed', e.message); pendingKV.add(k); }
    }
  }
  if (pool) {
    for (const k of keys) {
      const [seed, id] = k.split('\u0000');
      const run = db.runs[seed]?.[id];
      if (!run) continue;
      try {
        await pool.query('INSERT INTO runs (seed, id, data) VALUES ($1, $2, $3) ON CONFLICT (seed, id) DO UPDATE SET data = EXCLUDED.data', [seed, id, run]);
      } catch (e) { console.error('db write failed', e.message); pending.add(k); }
    }
  } else {
    fs.writeFile(DB_FILE + '.tmp', JSON.stringify(db), err => { if (!err) fs.rename(DB_FILE + '.tmp', DB_FILE, () => {}); });
  }
}
setInterval(flush, 2000);

const clean = (s, n = 24) => String(s ?? '').replace(/[^\w\- .:]/g, '').slice(0, n);

/** New track records, newest last (in memory; clients poll /api/records to show a pop-up). */
const records = [];
const GHOSTS_KEPT = 100;          // ghosts kept per track (the top-100 replay uses them)
const OLD_GHOSTS_KEPT = 10;       // for daily maps more than 10 days old

/** Send JSON gzipped when the client accepts it (big ghost bundles). */
function sendBig(req, res, obj) {
  const body = JSON.stringify(obj);
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    zlib.gzip(body, (err, buf) => {
      if (err) return send(res, 500, { error: 'gzip failed' });
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip', 'cache-control': 'no-store' });
      res.end(buf);
    });
  } else { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(body); }
}

/** Ghost frames at 10 per second instead of 30 (plenty for a replay, a third of the size). */
function thinFrames(f) {
  const n = f.length / 9, out = [];
  for (let i = 0; i < n; i++) if (i % 3 === 0 || i === n - 1) for (let k = 0; k < 9; k++) out.push(f[i * 9 + k]);
  return out;
}

/** Old daily maps keep only their top ghosts, so memory stays small. */
function pruneOldGhosts() {
  const cutoff = Date.now() - 10 * 86400e3;
  for (const seed of Object.keys(db.runs)) {
    const m = /^daily-(\d{4}-\d{2}-\d{2})/.exec(seed);
    if (!m || Date.parse(m[1]) > cutoff) continue;
    board(seed).slice(OLD_GHOSTS_KEPT).forEach(r => { if (r.frames) { delete r.frames; markDirty(seed, r.id); } });
  }
}
setInterval(pruneOldGhosts, 6 * 3600e3).unref();

function board(seed) {
  const runs = Object.values(db.runs[seed] || {});
  runs.sort((a, b) => a.time - b.time);
  return runs;
}

// ------------------------------------------------------------------ http
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const redeemFails = new Map(); // player -> failed code attempts (cleared hourly)
setInterval(() => redeemFails.clear(), 3600 * 1000).unref();

// ------------------------------------------------------------------ admin + accounts
// The admin code lives only on the server (env ADMIN_CODE), never in the game files. Wrong guesses are rate limited.
const ADMIN_CODE = String(process.env.ADMIN_CODE || '');
const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '');
const TOKEN_KEY = process.env.SUPPORTER_SECRET || process.env.ADMIN_CODE || crypto.randomBytes(32).toString('hex');
const sign = (kind, subject, hours) => { const exp = Date.now() + hours * 3600e3, body = `${kind}.${subject}.${exp}`; return body + '.' + crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url'); };
const verify = (kind, token) => {
  const parts = String(token || '').split('.'); if (parts.length !== 4 || parts[0] !== kind) return null;
  const body = parts.slice(0, 3).join('.'), mac = crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url');
  if (mac.length !== parts[3].length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(parts[3]))) return null;
  return Number(parts[2]) > Date.now() ? parts[1] : null;
};
const adminFails = new Map(); // ip -> { n, until }
setInterval(() => adminFails.clear(), 3600e3).unref();
// the last forwarded address is the one the hosting proxy saw (earlier entries can be faked)
const clientIp = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
let globalFails = 0, globalLockUntil = 0; // 20 wrong codes in an hour from anywhere closes admin login for an hour
setInterval(() => { globalFails = 0; }, 3600e3).unref();
const isAdmin = req => !!ADMIN_CODE && verify('admin', req.headers['x-admin-token']) === 'admin';
const statOk = v => Number.isInteger(v) && v >= 1 && v <= 10;
const STAT_KEYS = ['speed', 'accel', 'boost', 'grip', 'handling', 'drift'];

/** Ask Google whether an ID token is real and meant for this game. */
async function googleUser(credential) {
  if (!GOOGLE_CLIENT_ID || !credential) return null;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
    if (!r.ok) return null;
    const t = await r.json();
    if (t.aud !== GOOGLE_CLIENT_ID || !t.sub || (t.email_verified !== 'true' && t.email_verified !== true)) return null;
    return { sub: String(t.sub), name: String(t.given_name || t.name || '').slice(0, 30), picture: String(t.picture || '') };
  } catch { return null; }
}

function readBody(req, res, fn) {
  let body = '';
  req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
  req.on('end', () => { try { fn(JSON.parse(body)); } catch { send(res, 400, { error: 'bad json' }); } });
}
function trackSummary(t) {
  const votes = Object.values(t.ratings);
  return { id: t.id, name: t.name, author: t.author, def: t.def, created: t.created, plays: t.plays, votes: votes.length, rating: votes.length ? votes.reduce((a, b) => a + b, 0) / votes.length : 0 };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'api') {
    // the game also runs from game portals (e.g. CrazyGames), which call this API from their own site
    res.setHeader('access-control-allow-origin', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, x-admin-token, x-account-token', 'access-control-max-age': '86400' });
      return res.end();
    }
    if (parts[1] === 'health') return send(res, 200, { ok: true, rooms: rooms.size });
    if (parts[1] === 'config') return send(res, 200, { supportUrl: SUPPORT_URL, redeem: !!SUPPORTER_SECRET, googleClientId: GOOGLE_CLIENT_ID, announce: db.admin.announce || '', admin: !!ADMIN_CODE });
    // car stat/price overrides set from the admin panel (applied by every client)
    if (parts[1] === 'cars' && req.method === 'GET') return send(res, 200, db.admin.cars || {});
    // gifts from the admin panel: a player collects (and clears) theirs
    if (parts[1] === 'gifts' && parts[2]) {
      const id = clean(parts[2], 64), g = db.admin.gifts[id];
      if (g) { delete db.admin.gifts[id]; markKV('meta:admin'); }
      return send(res, 200, g || null);
    }
    // ---------------- admin
    if (parts[1] === 'admin') {
      if (parts[2] === 'login' && req.method === 'POST') {
        return readBody(req, res, b => {
          if (!ADMIN_CODE) return send(res, 503, { error: 'Admin is not set up on this server (ADMIN_CODE).' });
          const ip = clientIp(req), f = adminFails.get(ip) || { n: 0, until: 0 };
          if (f.until > Date.now()) return send(res, 429, { error: 'Too many wrong codes. Try again in 15 minutes.' });
          if (globalLockUntil > Date.now()) return send(res, 429, { error: 'Admin login is paused for a while after too many wrong codes.' });
          const code = String(b.code ?? '');
          const ok = code.length === ADMIN_CODE.length && crypto.timingSafeEqual(Buffer.from(code), Buffer.from(ADMIN_CODE));
          if (!ok) { f.n++; if (f.n >= 5) { f.until = Date.now() + 15 * 60e3; f.n = 0; } adminFails.set(ip, f); if (++globalFails >= 20) { globalLockUntil = Date.now() + 3600e3; globalFails = 0; } return send(res, 403, { error: 'Wrong code' }); }
          adminFails.delete(ip);
          send(res, 200, { token: sign('admin', 'admin', 12) });
        });
      }
      if (!isAdmin(req)) return send(res, 403, { error: 'Not signed in as admin' });
      if (parts[2] === 'overview') {
        const players = new Set(); let runsToday = 0; const today = new Date().toISOString().slice(0, 10);
        for (const [seed, runs] of Object.entries(db.runs)) for (const r of Object.values(runs)) { players.add(r.id); if (seed.includes(today) || String(r.date || '').startsWith(today)) runsToday++; }
        return send(res, 200, { players: players.size, runsToday, tracks: Object.keys(db.tracks).length, rooms: rooms.size, online: wss.clients.size, accounts: Object.keys(db.cloud).length, supporters: Object.keys(db.supporters).length, announce: db.admin.announce || '' });
      }
      if (parts[2] === 'cars' && req.method === 'POST') {
        return readBody(req, res, b => {
          const out = {};
          for (const [id, o] of Object.entries(b.cars || {})) {
            const cid = clean(id, 20); if (!cid) continue;
            const e = {};
            if (o.stats && STAT_KEYS.every(k => statOk(o.stats[k]))) e.stats = Object.fromEntries(STAT_KEYS.map(k => [k, o.stats[k]]));
            if (Number.isInteger(o.price) && o.price >= 0 && o.price <= 1e6) e.price = o.price;
            if (Object.keys(e).length) out[cid] = e;
          }
          db.admin.cars = out; markKV('meta:admin');
          send(res, 200, { ok: true, cars: out });
        });
      }
      if (parts[2] === 'gift' && req.method === 'POST') {
        return readBody(req, res, b => {
          const id = clean(b.id, 64); if (!id) return send(res, 400, { error: 'Missing player' });
          const g = db.admin.gifts[id] || { cash: 0, cars: [], note: '' };
          g.cash = Math.min(1e7, g.cash + Math.max(0, Math.round(Number(b.cash) || 0)));
          for (const c of Array.isArray(b.cars) ? b.cars : []) { const cid = clean(c, 20); if (cid && !g.cars.includes(cid)) g.cars.push(cid); }
          g.note = String(b.note ?? '').replace(/[<>]/g, '').slice(0, 80);
          db.admin.gifts[id] = g; markKV('meta:admin');
          send(res, 200, { ok: true, gift: g });
        });
      }
      if (parts[2] === 'announce' && req.method === 'POST') {
        return readBody(req, res, b => { db.admin.announce = String(b.text ?? '').replace(/[<>]/g, '').slice(0, 140); markKV('meta:admin'); send(res, 200, { ok: true, announce: db.admin.announce }); });
      }
      if (parts[2] === 'run-delete' && req.method === 'POST') {
        return readBody(req, res, b => {
          const seed = clean(b.seed, 64), id = clean(b.id, 64);
          if (!db.runs[seed]?.[id]) return send(res, 404, { error: 'No such run' });
          delete db.runs[seed][id];
          if (pool) pool.query('DELETE FROM runs WHERE seed = $1 AND id = $2', [seed, id]).catch(e => console.error('delete failed', e.message));
          send(res, 200, { ok: true });
        });
      }
      return send(res, 404, { error: 'unknown admin action' });
    }
    // ---------------- Google accounts: sign in, then cloud save
    if (parts[1] === 'auth' && parts[2] === 'google' && req.method === 'POST') {
      return readBody(req, res, async b => {
        const u = await googleUser(b.credential);
        if (!u) return send(res, 401, { error: 'Google sign-in failed' });
        send(res, 200, { token: sign('acct', u.sub, 24 * 90), name: u.name, picture: u.picture, cloud: db.cloud[u.sub] || null });
      });
    }
    if (parts[1] === 'cloud') {
      const sub = verify('acct', req.headers['x-account-token']);
      if (!sub) return send(res, 401, { error: 'Please sign in again' });
      if (req.method === 'GET') return send(res, 200, db.cloud[sub] || null);
      if (req.method === 'POST') {
        let body = '';
        req.on('data', c => { body += c; if (body.length > 400e3) req.destroy(); });
        req.on('end', () => {
          try {
            const save = JSON.parse(body);
            if (!save || typeof save !== 'object' || !save.profile) return send(res, 400, { error: 'bad save' });
            db.cloud[sub] = { profile: save.profile, settings: save.settings ?? null, tracks: save.tracks ?? null, saved: Date.now() };
            markKV('cloud:' + sub);
            send(res, 200, { ok: true, saved: db.cloud[sub].saved });
          } catch { send(res, 400, { error: 'bad json' }); }
        });
        return;
      }
    }
    if (parts[1] === 'supporter' && parts[2]) return send(res, 200, { supporter: !!db.supporters[clean(parts[2], 64)] });
    if (parts[1] === 'redeem' && req.method === 'POST') {
      return readBody(req, res, b => {
        if (!SUPPORTER_SECRET) return send(res, 503, { error: 'Supporter codes are not set up on this server yet.' });
        const id = clean(b.id, 64), code = checkCode(SUPPORTER_SECRET, b.code);
        if (!id) return send(res, 400, { error: 'Missing player.' });
        if ((redeemFails.get(id) || 0) >= 20) return send(res, 429, { error: 'Too many tries. Try again in an hour.' });
        if (!code) { redeemFails.set(id, (redeemFails.get(id) || 0) + 1); return send(res, 400, { error: "That code isn't valid. Check for typos." }); }
        const used = db.codes[code] || [];
        if (!used.includes(id)) {
          if (used.length >= DEVICES_PER_CODE) return send(res, 409, { error: `This code has already been used on ${DEVICES_PER_CODE} devices.` });
          used.push(id);
        }
        db.codes[code] = used;
        db.supporters[id] = { name: clean(b.name), date: db.supporters[id]?.date || new Date().toISOString() };
        markKV('meta:supporters');
        send(res, 200, { supporter: true });
      });
    }
    if (parts[1] === 'leaderboard' && parts[2]) {
      const list = board(clean(parts[2], 64)).slice(0, 100).map((r, i) => ({ id: r.id, name: r.name, club: r.club || '', time: r.time, date: r.date, rank: i + 1, hasGhost: !!r.frames, supporter: !!db.supporters[r.id] }));
      return send(res, 200, list);
    }
    if (parts[1] === 'records') {
      const since = Number(url.searchParams.get('since')) || 0;
      return send(res, 200, { now: Date.now(), records: records.filter(r => r.at > since).slice(-30) });
    }
    // the top runs of a track with their ghosts, for the top-100 replay
    if (parts[1] === 'ghosts' && parts[2]) {
      const n = Math.max(1, Math.min(GHOSTS_KEPT, Number(url.searchParams.get('n')) || GHOSTS_KEPT));
      const list = board(clean(parts[2], 64)).filter(r => r.frames).slice(0, n)
        .map((r, i) => ({ id: r.id, name: r.name, club: r.club || '', time: r.time, rank: i + 1, look: r.look, splits: r.splits, frames: thinFrames(r.frames) }));
      return sendBig(req, res, list);
    }
    if (parts[1] === 'ghost' && parts[2] && parts[3]) {
      const r = (db.runs[clean(parts[2], 64)] || {})[clean(parts[3], 64)];
      if (!r || !r.frames) return send(res, 404, { error: 'not found' });
      return send(res, 200, { seed: parts[2], time: r.time, frames: r.frames, splits: r.splits, look: r.look, name: r.name, id: r.id });
    }
    if (parts[1] === 'run' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 3e6) req.destroy(); });
      req.on('end', () => {
        try {
          const run = JSON.parse(body);
          const seed = clean(run.seed, 64), id = clean(run.id, 64);
          const time = Number(run.time);
          if (!seed || !id || !Number.isFinite(time) || time < 5000 || time > 3600000) return send(res, 400, { error: 'invalid run' });
          // basic sanity check: ghost duration must match claimed time
          const frames = Array.isArray(run.frames) ? run.frames.map(Number) : null;
          if (!frames || frames.length < 9 * 10) return send(res, 400, { error: 'missing ghost' });
          const lastT = frames[frames.length - 9] * 1000;
          if (Math.abs(lastT - time) > 1500) return send(res, 400, { error: 'ghost/time mismatch' });
          db.runs[seed] ??= {};
          const top = board(seed)[0];
          const prev = db.runs[seed][id];
          if (!prev || time < prev.time) {
            db.runs[seed][id] = { id, name: clean(run.name), club: clean(run.club, 5).toUpperCase(), time, date: new Date().toISOString(), splits: (run.splits || []).slice(0, 20).map(Number), look: run.look, frames };
            markDirty(seed, id);
          } else if (prev) { prev.name = clean(run.name); prev.club = clean(run.club, 5).toUpperCase(); markDirty(seed, id); }
          const b = board(seed);
          // keep ghosts only for the top runs to bound storage
          b.slice(GHOSTS_KEPT).forEach(r => { if (r.frames) { delete r.frames; markDirty(seed, r.id); } });
          const rank = b.findIndex(r => r.id === id) + 1;
          // a new track record: everyone online gets a pop-up
          if (rank === 1 && (!top || time < top.time)) {
            records.push({ seed, id, name: b[0].name, time, prevId: top && top.id !== id ? top.id : null, prevName: top && top.id !== id ? top.name : null, prevTime: top ? top.time : null, at: Date.now() });
            if (records.length > 200) records.splice(0, records.length - 200);
          }
          send(res, 200, { rank, total: b.length, wr: b[0]?.time ?? null, wrName: b[0]?.name ?? null });
        } catch (e) { send(res, 400, { error: 'bad json' }); }
      });
      return;
    }
    // drift scores (higher is better)
    if (parts[1] === 'scores' && parts[2]) {
      const list = Object.values(db.scores[clean(parts[2], 64)] || {}).sort((a, b) => b.score - a.score).slice(0, 100).map((r, i) => ({ ...r, rank: i + 1, supporter: !!db.supporters[r.id] }));
      return send(res, 200, list);
    }
    if (parts[1] === 'score' && req.method === 'POST') {
      return readBody(req, res, b => {
        const seed = clean(b.seed, 64), id = clean(b.id, 64), score = Math.round(Number(b.score));
        if (!seed || !id || !Number.isFinite(score) || score <= 0 || score > 5e6) return send(res, 400, { error: 'invalid score' });
        db.scores[seed] ??= {};
        const prev = db.scores[seed][id];
        if (!prev || score > prev.score) db.scores[seed][id] = { id, name: clean(b.name), club: clean(b.club, 5).toUpperCase(), score, date: new Date().toISOString() };
        markKV('scores:' + seed);
        const list = Object.values(db.scores[seed]).sort((a, c) => c.score - a.score);
        send(res, 200, { rank: list.findIndex(r => r.id === id) + 1, total: list.length, best: list[0]?.score ?? null });
      });
    }
    // community tracks
    if (parts[1] === 'tracks' && !parts[2] && req.method === 'GET') {
      const sort = url.searchParams.get('sort') === 'new' ? 'new' : 'top';
      const list = Object.values(db.tracks).map(trackSummary);
      list.sort(sort === 'new' ? (a, b) => b.created.localeCompare(a.created) : (a, b) => (b.rating * Math.log2(b.votes + 2) + Math.log2(b.plays + 1) * 0.3) - (a.rating * Math.log2(a.votes + 2) + Math.log2(a.plays + 1) * 0.3));
      return send(res, 200, list.slice(0, 60));
    }
    if (parts[1] === 'tracks' && parts[2] === 'today') {
      const all = Object.values(db.tracks).filter(t => Object.keys(t.ratings).length > 0 || t.plays > 0);
      const pool2 = all.length ? all : Object.values(db.tracks);
      if (!pool2.length) return send(res, 200, null);
      const day = new Date().toISOString().slice(0, 10);
      let h = 0; for (const c of day) h = (h * 31 + c.charCodeAt(0)) >>> 0;
      pool2.sort((a, b) => a.id.localeCompare(b.id));
      return send(res, 200, trackSummary(pool2[h % pool2.length]));
    }
    if (parts[1] === 'tracks' && !parts[2] && req.method === 'POST') {
      return readBody(req, res, b => {
        const d = b.def;
        const okPts = a => Array.isArray(a) && a.every(p => Array.isArray(p) && p.every(n => Number.isFinite(Number(n)) || typeof n === 'string'));
        if (!d || !okPts(d.points) || d.points.length < 2 || d.points.length > 80 || typeof d.biome !== 'string') return send(res, 400, { error: 'invalid track' });
        const json = JSON.stringify(d);
        if (json.length > 20000) return send(res, 400, { error: 'track too large' });
        const existing = Object.values(db.tracks).find(t => JSON.stringify(t.def) === json);
        if (existing) return send(res, 200, { id: existing.id });
        const id = Math.random().toString(36).slice(2, 10);
        db.tracks[id] = { id, def: d, name: clean(d.name, 40) || 'Untitled', author: clean(b.author), authorId: clean(b.authorId, 64), created: new Date().toISOString(), plays: 0, ratings: {} };
        markKV('track:' + id);
        send(res, 200, { id });
      });
    }
    if (parts[1] === 'tracks' && parts[2] && parts[3] === 'rate' && req.method === 'POST') {
      return readBody(req, res, b => {
        const t = db.tracks[clean(parts[2], 16)];
        const stars = Math.round(Number(b.stars));
        if (!t || !(stars >= 1 && stars <= 5)) return send(res, 400, { error: 'invalid rating' });
        t.ratings[clean(b.voter, 64)] = stars;
        markKV('track:' + t.id);
        send(res, 200, trackSummary(t));
      });
    }
    if (parts[1] === 'tracks' && parts[2] && parts[3] === 'play' && req.method === 'POST') {
      const t = db.tracks[clean(parts[2], 16)];
      if (!t) return send(res, 404, { error: 'not found' });
      t.plays++; markKV('track:' + t.id);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'unknown endpoint' });
  }
  if (SERVE_DIST) {
    let f = path.join(DIST, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    return fs.createReadStream(f).pipe(res);
  }
  res.writeHead(404); res.end('Run the Vite client (npm run dev) or build and start with --serve-dist');
});

// ------------------------------------------------------------------ rooms
const rooms = new Map(); // code -> room
const wss = new WebSocketServer({ server, path: '/ws' });

function code() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c; do { c = Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (rooms.has(c));
  return c;
}
function roomInfo(r) {
  return { code: r.code, seed: r.seed, host: r.host, isPublic: r.isPublic, state: r.state, startAt: r.startAt,
    players: [...r.clients].map(c => ({ id: c.id, name: c.name, look: c.look, finished: c.finished ?? null, progress: c.progress ?? 0, supporter: !!db.supporters[c.id] })) };
}
function broadcast(r, msg, except) {
  const s = JSON.stringify(msg);
  for (const c of r.clients) if (c !== except && c.readyState === 1) c.send(s);
}
function sync(r) { broadcast(r, { t: 'room', room: roomInfo(r), now: Date.now() }); }

function leave(ws) {
  const r = ws.room;
  if (!r) return;
  r.clients.delete(ws);
  ws.room = null;
  broadcast(r, { t: 'left', id: ws.id });
  if (r.clients.size === 0) { rooms.delete(r.code); return; }
  if (r.host === ws.id) r.host = [...r.clients][0].id;
  sync(r);
}
function enter(ws, r) {
  leave(ws);
  if (r.clients.size >= 8) return ws.send(JSON.stringify({ t: 'error', message: 'Room is full' }));
  r.clients.add(ws);
  ws.room = r; ws.finished = null; ws.progress = 0;
  sync(r);
}
function makeRoom(seed, isPublic, host) {
  const r = { code: code(), seed: clean(seed, 64), isPublic, host, clients: new Set(), state: 'lobby', startAt: 0, timer: null };
  rooms.set(r.code, r);
  return r;
}
function startRace(r) {
  if (r.state === 'countdown' || r.state === 'racing') return;
  r.state = 'countdown';
  r.startAt = Date.now() + 4000;
  for (const c of r.clients) { c.finished = null; c.progress = 0; }
  sync(r);
  clearTimeout(r.timer);
  r.timer = setTimeout(() => { r.state = 'racing'; sync(r); }, 4000);
}

wss.on('connection', ws => {
  ws.id = Math.random().toString(36).slice(2);
  ws.name = 'Driver';
  ws.on('message', data => {
    let m; try { m = JSON.parse(data); } catch { return; }
    switch (m.t) {
      case 'hello': ws.id = clean(m.id, 64) || ws.id; ws.name = clean(m.name) || 'Driver'; ws.look = m.look; break;
      case 'quick': {
        // public matchmaking per seed
        let r = [...rooms.values()].find(x => x.isPublic && x.seed === m.seed && x.clients.size < 8 && x.state !== 'racing' && x.state !== 'countdown');
        if (!r) r = makeRoom(m.seed, true, ws.id);
        enter(ws, r);
        break;
      }
      case 'create': enter(ws, makeRoom(m.seed, !!m.isPublic, ws.id)); break;
      case 'join': {
        const r = rooms.get(clean(m.code, 8).toUpperCase());
        if (!r) ws.send(JSON.stringify({ t: 'error', message: 'Room not found' })); else enter(ws, r);
        break;
      }
      case 'leave': leave(ws); break;
      case 'start': if (ws.room && ws.room.host === ws.id) startRace(ws.room); break;
      case 'pose': if (ws.room) { ws.progress = Number(m.pr) || 0; broadcast(ws.room, { t: 'pose', id: ws.id, p: m.p, q: m.q, v: m.v, pr: ws.progress }, ws); } break;
      case 'finish': {
        const r = ws.room; if (!r || r.state !== 'racing') break;
        ws.finished = Number(m.time);
        broadcast(r, { t: 'finish', id: ws.id, name: ws.name, time: ws.finished });
        if ([...r.clients].every(c => c.finished)) { r.state = 'results'; }
        sync(r);
        break;
      }
      case 'look': ws.look = m.look; ws.name = clean(m.name) || ws.name; if (ws.room) sync(ws.room); break;
      case 'chat': case 'emote': {
        if (!ws.room) break;
        const now = Date.now();
        if (now - (ws.lastMsg || 0) < 700) break; // simple rate limit
        ws.lastMsg = now;
        if (m.t === 'chat') {
          const text = String(m.text ?? '').replace(/[<>]/g, '').slice(0, 80).trim();
          if (text) broadcast(ws.room, { t: 'chat', id: ws.id, name: ws.name, text });
        } else if (['👍', '😂', '🔥', '😮', '👋', '🏁'].includes(m.e)) broadcast(ws.room, { t: 'emote', id: ws.id, name: ws.name, e: m.e });
        break;
      }
    }
  });
  ws.on('close', () => leave(ws));
});

initStorage().then(pruneOldGhosts).catch(e => { console.error('Database unavailable, falling back to local file:', e.message); pool = null; try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { /* fresh */ } fs.mkdirSync(DATA_DIR, { recursive: true }); }).then(() => server.listen(PORT, () => console.log(`Ridgeline Rally server on http://localhost:${PORT}${SERVE_DIST ? ' (serving dist)' : ''}`)));
