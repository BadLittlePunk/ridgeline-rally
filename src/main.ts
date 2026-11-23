import { Game, todayKey, dailySeed, dailyNumber } from './game/game';
import { UI } from './ui/ui';
import { net } from './game/net';

const game = new Game(document.getElementById('game') as HTMLCanvasElement);
const ui = new UI(game);
(window as any).game = game; // handy for debugging in the console

(async () => {
  net.ping();
  const d = todayKey();
  await game.load(dailySeed(d), 'daily', `#${dailyNumber(d)}`, 'menu');
  const room = new URLSearchParams(location.search).get('room');
  if (room) ui.joinFromLink(room);
})();
