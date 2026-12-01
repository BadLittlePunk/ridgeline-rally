import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-700-italic.css';
import { Game, todayKey, dailySeed, dailyNumber, Mode } from './game/game';
import { UI } from './ui/ui';
import { net } from './game/net';
import { TrackEditor } from './editor/editor';
import { decodeTrack, trackSeed } from './editor/tracks';
import { Music } from './game/music';
import { PhotoMode } from './game/photo';
import { store } from './game/storage';
import { weekKey, weeklySeed } from './game/features';
import { portal, IS_CRAZYGAMES } from './platform';
import { loadCarOverrides } from './game/account';

const game = new Game(document.getElementById('game') as HTMLCanvasElement);
const ui = new UI(game);
const editor = new TrackEditor(game);
editor.setToast((t, s) => ui.toast(t, s));
ui.editor = editor;
game.editorHooks = { update: dt => editor.update(dt), focus: () => editor.focus() };
const photo = new PhotoMode(game, () => { game.setPaused(true); document.getElementById('pause')!.classList.remove('hidden'); });
ui.photo = photo;
game.photoHooks = photo;

// procedural music starts with the first interaction (browsers block audio before that)
const music = new Music();
music.volume = store.settings.music;
const startAudio = () => { game.audio.ensure(); if (game.audio.ctx) music.start(game.audio.ctx); };
window.addEventListener('pointerdown', startAudio, { once: true });
window.addEventListener('keydown', startAudio, { once: true });

// handy for debugging in the console
Object.assign(window as any, { game, editor, music });

(async () => {
  if (IS_CRAZYGAMES) {
    await portal.init();
    // a CrazyGames account carries progress between devices: take the cloud save if it is further along
    if (portal.active && !sessionStorage.getItem('ridgeline:restored')) {
      sessionStorage.setItem('ridgeline:restored', '1');
      const cloud = portal.load('ridgeline:profile');
      try {
        if (cloud && (JSON.parse(cloud).xp ?? 0) > (store.profile.xp ?? 0)) {
          for (const k of ['profile', 'settings', 'tracks']) { const v = portal.load('ridgeline:' + k); if (v) localStorage.setItem('ridgeline:' + k, v); }
          location.reload();
          return;
        }
      } catch { /* bad cloud data: keep the local save */ }
    }
    document.body.classList.add('cg');
    const syncChat = () => document.body.classList.toggle('cg-nochat', portal.chatDisabled);
    syncChat();
    ui.applyVolume();
    portal.onSettings(() => { ui.applyVolume(); syncChat(); });
    portal.loading(true);
    portal.onJoinRoom(code => ui.joinRoomNow(code));
  }
  net.ping();
  if (!IS_CRAZYGAMES) await loadCarOverrides(); // car stats/prices set from the admin panel
  const d = todayKey();
  // CrazyGames: new players go straight into the driving school (with a skip button)
  const invited = !!(portal.param('room') || portal.param('duel') || portal.param('track') || portal.instantMultiplayer);
  if (IS_CRAZYGAMES && !store.profile.tutorialDone && !invited) await ui.startTutorial();
  else await game.load(dailySeed(d), 'daily', `#${dailyNumber(d)}`, 'menu');
  portal.loading(false);
  const params = { get: (k: string) => portal.param(k) };
  const room = params.get('room');
  if (room) ui.joinFromLink(room);
  else if (portal.instantMultiplayer) ui.startInstantRoom();
  // record replay for videos: ?showcase=daily (or weekly, or a seed) &vertical=1 &n=100 &speed=1
  const sc = params.get('showcase');
  if (sc) {
    const seed = sc === 'daily' ? dailySeed(d) : sc === 'weekly' ? weeklySeed() : sc;
    await ui.openShowcase(seed, params.get('vertical') === '1', Number(params.get('n')) || 100, Number(params.get('speed')) || 1);
    return;
  }
  const shared = params.get('track');
  const def = shared ? decodeTrack(shared) : null;
  if (shared && !def) ui.toast('Could not open that track link');

  // ghost duel: ?duel=<board key>&id=<player>&map=<seed>&mode=<mode>
  const duel = params.get('duel'), duelId = params.get('id'), map = params.get('map');
  if (duel && duelId && map) {
    const mode = (params.get('mode') || 'daily') as Mode;
    game.customGhost = { seed: def ? trackSeed(def) : map, id: duelId, ghostSeed: duel };
    if (def) await game.load(trackSeed(def), 'track', def.name, 'ready', def);
    else if (map.startsWith('daily-')) await game.load(map, map === dailySeed(d) ? 'daily' : 'past', `#${dailyNumber(map.slice(6))}`, 'ready');
    else if (map.startsWith('weekly-')) await game.load(map, 'weekly', `Weekly ${map.slice(12)}`, 'ready');
    else await game.load(map, mode === 'random' ? 'random' : 'custom', 'Challenge', 'ready');
    ui.toast('Ghost challenge', 'Beat your friend\'s ghost to the finish!');
    void weekKey;
  } else if (def) {
    await game.load(trackSeed(def), 'track', def.name, 'ready', def);
  }
})();
