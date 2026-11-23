import { Game, todayKey, dailySeed, dailyNumber } from './game/game';
import { UI } from './ui/ui';
import { net } from './game/net';
import { TrackEditor } from './editor/editor';
import { decodeTrack, trackSeed } from './editor/tracks';

const game = new Game(document.getElementById('game') as HTMLCanvasElement);
const ui = new UI(game);
const editor = new TrackEditor(game);
editor.setToast((t, s) => ui.toast(t, s));
ui.editor = editor;
(window as any).editor = editor;
game.editorHooks = { update: dt => editor.update(dt), focus: () => editor.focus() };
(window as any).game = game; // handy for debugging in the console

(async () => {
  net.ping();
  const d = todayKey();
  await game.load(dailySeed(d), 'daily', `#${dailyNumber(d)}`, 'menu');
  const params = new URLSearchParams(location.search);
  const room = params.get('room');
  if (room) ui.joinFromLink(room);
  const shared = params.get('track');
  if (shared) {
    const def = decodeTrack(shared);
    if (def) await game.load(trackSeed(def), 'track', def.name, 'ready', def);
    else ui.toast('Could not open that track link');
  }
})();
