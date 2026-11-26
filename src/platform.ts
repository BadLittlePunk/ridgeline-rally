// Where the game is running. The normal website build is 'web'; `npm run build:crazygames` makes a
// 'crazygames' build that talks to the CrazyGames SDK and to the game server over the internet.
// Nothing in here changes how the 'web' build behaves.

export const IS_CRAZYGAMES = import.meta.env.VITE_TARGET === 'crazygames';
/** Origin of the game server ('' = same site, as on the normal website). */
const API_ORIGIN = String(import.meta.env.VITE_API_ORIGIN ?? '').replace(/\/$/, '');

export const api = (path: string) => API_ORIGIN + path;
export const wsUrl = () => API_ORIGIN
  ? API_ORIGIN.replace(/^http/, 'ws') + '/ws'
  : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

type Ad = 'midgame' | 'rewarded';
interface Sdk {
  init(): Promise<void>;
  environment: 'local' | 'crazygames' | 'disabled';
  game: {
    gameplayStart(): void; gameplayStop(): void; loadingStart(): void; loadingStop(): void; happytime(): void;
    settings: { muteAudio: boolean; disableChat: boolean };
    addSettingsChangeListener(f: (s: { muteAudio: boolean; disableChat: boolean }) => void): void;
    inviteLink(p: Record<string, string>): string;
    showInviteButton(p: Record<string, string>): string;
    hideInviteButton(): void;
    isInstantMultiplayer?: boolean;
    updateRoom(p: { roomId?: string; isJoinable?: boolean; inviteParams?: Record<string, string> }): void;
    leftRoom(): void;
    addJoinRoomListener(f: (params: Record<string, string>) => void): void;
    getInviteParam(name: string): string | null;
  };
  ad: { requestAd(type: Ad, cb: { adStarted?: () => void; adFinished?: () => void; adError?: (e: { code: string }) => void }): void };
  user: { systemInfo: { device: { type: 'desktop' | 'tablet' | 'mobile' } } };
  data: { getItem(k: string): string | null; setItem(k: string, v: string): void };
}

let sdk: Sdk | null = null;
let roomTimer = 0, roomSent = '';
let playing = false, loading = false;

/** Safe wrapper: every call is a no-op on the normal website or if the SDK is unavailable. */
export const portal = {
  get active() { return !!sdk; },

  async init() {
    if (!IS_CRAZYGAMES) return;
    const s = (window as unknown as { CrazyGames?: { SDK?: Sdk } }).CrazyGames?.SDK;
    if (!s) return;
    try { await s.init(); if (s.environment !== 'disabled') sdk = s; } catch { sdk = null; }
  },

  /** Tell CrazyGames when the player is actually playing (racing or warming up) versus in menus. */
  gameplay(on: boolean) {
    if (!sdk || on === playing) return;
    playing = on;
    try { if (on) sdk.game.gameplayStart(); else sdk.game.gameplayStop(); } catch { /* ignore */ }
  },
  loading(on: boolean) {
    if (!sdk || on === loading) return;
    loading = on;
    try { if (on) sdk.game.loadingStart(); else sdk.game.loadingStop(); } catch { /* ignore */ }
  },
  happytime() { try { sdk?.game.happytime(); } catch { /* ignore */ } },

  /** Show an ad. Resolves true only if a rewarded ad was watched to the end. */
  ad(type: Ad, hooks: { start(): void; end(): void }): Promise<boolean> {
    return new Promise(resolve => {
      if (!sdk) return resolve(false);
      let started = false;
      const done = (ok: boolean) => { if (started) hooks.end(); resolve(ok); };
      try {
        sdk.ad.requestAd(type, {
          adStarted: () => { started = true; hooks.start(); },
          adFinished: () => done(true),
          adError: () => done(false),
        });
      } catch { resolve(false); }
    });
  },

  get muted() { try { return !!sdk?.game.settings.muteAudio; } catch { return false; } },
  /** Free-text chat is off in the CrazyGames build (their rules need a profanity filter); emotes still work. */
  get chatDisabled() { return IS_CRAZYGAMES; },
  onSettings(f: () => void) { try { sdk?.game.addSettingsChangeListener(() => f()); } catch { /* ignore */ } },
  get device() { try { return sdk?.user.systemInfo.device.type ?? null; } catch { return null; } },

  /** Share link for a room, ghost challenge or track. */
  link(params: Record<string, string>): string {
    if (sdk) { try { return sdk.game.inviteLink(params); } catch { /* fall through */ } }
    return `${location.origin}${location.pathname}?${new URLSearchParams(params)}`;
  },
  /** CrazyGames' own invite button, shown while the player is in a room. */
  showInvite(params: Record<string, string>) { try { sdk?.game.showInviteButton(params); } catch { /* ignore */ } },
  hideInvite() { try { sdk?.game.hideInviteButton(); } catch { /* ignore */ } },
  /** Keep CrazyGames told which room the player is in, so friends can join from the CrazyGames page.
   *  Sent a moment after the last change (the SDK refuses calls closer than 250 ms apart). */
  room(r: { code: string; joinable: boolean } | null) {
    if (!sdk) return;
    const key = r ? `${r.code}|${r.joinable}` : '';
    if (key === roomSent) return;
    clearTimeout(roomTimer);
    roomTimer = window.setTimeout(() => {
      const was = roomSent;
      roomSent = key;
      try {
        if (r) sdk!.game.updateRoom({ roomId: r.code, isJoinable: r.joinable, inviteParams: { room: r.code } });
        else if (was) sdk!.game.leftRoom();
      } catch { roomSent = was; }
    }, 300);
  },
  /** A friend clicked "join" on CrazyGames while the game was already open. */
  onJoinRoom(f: (code: string) => void) {
    try { sdk?.game.addJoinRoomListener(p => { if (p?.room) f(String(p.room)); }); } catch { /* ignore */ }
  },
  /** True when the player opened the game from CrazyGames' "play with friends" (instant multiplayer). */
  get instantMultiplayer() { try { return !!sdk?.game.isInstantMultiplayer; } catch { return false; } },

  param(name: string): string | null {
    if (sdk) { try { const v = sdk.game.getInviteParam(name); if (v) return v; } catch { /* ignore */ } }
    return new URLSearchParams(location.search).get(name);
  },

  /** Cloud save for signed-in CrazyGames players (the same keys as localStorage). */
  save(key: string, value: string) { try { sdk?.data.setItem(key, value); } catch { /* over the limit or unavailable */ } },
  load(key: string): string | null { try { return sdk?.data.getItem(key) ?? null; } catch { return null; } },
};
