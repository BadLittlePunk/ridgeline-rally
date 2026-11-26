# Ridgeline Rally

A daily time-trial racing game in the browser: a little boxy hatchback with arcade physics, driving through big stylised low-poly mountain worlds. The world look takes after Hoone; the car and handling take after Swervle. All code and assets here are original.

## Run it

```
npm install
npm run dev
```

Open http://localhost:5173. `npm run dev` starts both the Vite client and the Node backend (port 8787; set `RR_PORT` to change it).

Production: `npm run build`, then `npm start` serves `dist/` and the API from one Node process on port 8787.

Single-player, ghosts, replays and local records all work without the backend. Online leaderboards, shared ghosts and multiplayer rooms need it running.

## Controls

| Key | Action |
| --- | --- |
| W / ↑ | Throttle (in the air: nose down) |
| S / ↓ | Brake, then reverse (in the air: nose up) |
| A D / ← → | Steer (in the air: yaw / roll) |
| Space | Handbrake — start and hold drifts |
| Shift | Boost (refilled by drifting, airtime and boost pads) |
| J / E | Jump |
| R | Recover to last checkpoint |
| F | Restart run |
| C | Cycle camera (chase / far / hood) |
| G | Toggle ghost |
| Esc / P | Pause |

Gamepads work too (RT/LT throttle and brake, B/RB drift, X/LB boost, A jump). On touch screens you get on-screen buttons.

## Architecture

```
src/world/rng.ts        seeded RNG + gradient noise (deterministic)
src/world/biomes.ts     6 biomes + surface grip/drag table
src/world/gen.ts        terrain height field, route generation, shortcuts, bridges,
                        tunnels, checkpoints, ramps, boost pads, validation, ground queries
src/world/view.ts       Three.js scene: terrain, water shader, sky, roads, kerbs, bridges,
                        tunnels, instanced forests/rocks/grass, clouds, gates
src/vehicle/carModel.ts low-poly car bodies, wheels, accessories (cosmetic only)
src/vehicle/physics.ts  rigid body + 4 raycast suspension wheels, slip-based tyres,
                        drift, boost, jump, air control, ground/obstacle/rail collisions
src/game/camera.ts      chase camera (smoothing, speed FOV, anti-clipping, shake)
src/game/game.ts        race flow, timing, checkpoints, ghosts, replays, multiplayer presence
src/game/ghost.ts       30 Hz run recording and interpolated playback
src/game/net.ts         REST leaderboards + WebSocket room client
src/game/storage.ts     profile, settings, records, achievements, garage unlocks
src/game/audio.ts       procedural Web Audio (engine with gears, tyres, wind, one-shots)
src/game/effects.ts     particles and skid marks
src/ui/ui.ts            menus, modals, garage, HUD, results, replay controls
server/server.mjs       Node HTTP API + WebSocket rooms, JSON-file persistence
```

### Daily challenge
The seed is `daily-YYYY-MM-DD` (UTC), so everyone gets the same world each day. Previous days stay playable from **Past Days**. Custom seeds and random maps use the same generator.

### Generation and validation
Every map is deterministic for its seed. Routes are built from serpentine waypoints and smoothed with Catmull-Rom splines. The road height profile is limited by grade, and the route then gets embankments, bridges over water and deep valleys, and tunnels through ridges. Lakes are placed beside the route. Shortcuts are dirt trails that cut across hairpins; they never skip a checkpoint and often have a jump. Each map is validated: no self-intersection, connected roads, shortcuts joined at both ends, checkpoints on the road and in order, reachable ramp landings, and a start above water. A map that fails is regenerated with the next deterministic attempt.

### Fair play
Cosmetics never change handling: every body uses the same physics. The server rejects runs whose recorded ghost doesn't match the claimed time. This is a basic sanity check, not full anti-cheat.

### Accounts and persistence
Each player gets a local profile id plus a display name, stored in localStorage. The server keys records by that id and keeps them in `server/data/db.json`; it stores ghosts for the top 50 per map. To move to a real database and real logins, replace the `db` helpers in `server/server.mjs` and add an auth provider that issues the player id.

## Free hosting (Render)

The repo includes `render.yaml`, which deploys the whole game (client + leaderboard + multiplayer) as one free web service.

1. Push this project to a GitHub repository (it can be private).
2. On https://render.com sign in with GitHub, choose **New → Blueprint**, pick the repo, and click **Apply**.
3. The game goes live at `https://ridgeline-rally.onrender.com`, or similar if that name is taken.

Free services sleep after a quiet spell, so the first visit afterwards takes about 30 seconds to wake.

**Keep leaderboards across restarts (optional, free):** create a free Postgres database at https://neon.tech (or Supabase), copy its connection string, and set it as `DATABASE_URL` in the Render service's **Environment** tab. Without it, records are kept in a file that Render's free tier wipes on every restart or deploy.

**Custom address:** in Render, go to **Settings → Custom Domains** and add your domain. For a free subdomain, request one from https://is-a.dev (e.g. `ridgeline.is-a.dev`) with a CNAME pointing at your `onrender.com` address.

## Modes and features

- **Daily / Past Days / Weekly Challenge**: the weekly map is longer and harder, with a narrower road and more jumps.
- **Drift Mode**: score points for drift angle × speed. Chain drifts for up to an ×8 multiplier; a crash loses the current chain. It has its own leaderboard.
- **Medals**: bronze, silver, gold and 💎 author times, estimated from each route's corners.
- **Weather and time of day**: clear, sunset, night (headlights and stars), rain (lower grip), fog, snow.
- **Coins**: 10 hidden per map: over jumps, on shortcuts and off the racing line.
- **Car classes**: Rally, Muscle and Buggy handle differently, and each has a separate leaderboard.
- **Garage**: bodies, paint, wheels, trails, extras, livery (stripes, colours, door number, stickers). Player levels and XP unlock items.
- **Track Builder**: road points, ramps, boost pads, scenery (cones, barrels, walls, houses, trees, rocks), rolling boulders, split routes, banked corners, weather. Where the road crosses itself at an angle it becomes an overpass. **Publish** sends tracks to the **Community** hub, which supports ratings, play counts and a track of the day.
- **Multiplayer**: public and private rooms, chat and emotes.
- **Social**: friends, club tags with club standings on leaderboards, and ⚔ challenge links that let a friend race your ghost.
- **Photo mode**: from the pause menu. Free camera, filters, saves a PNG.
- **Tutorial**: Driving School teaches drifting, boosting, jumping and recovery.
- **Car Shop**: earn cash from drifts, finished runs, medals and coins; buy 16 cosmetic cars (tank, rally car, monster truck, saucer...). Same hitbox and physics for all.
- **Music**: procedural background music. Volume is in Settings.

## Supporters (optional)

Players can support the game on Ko-fi (or any similar page) and redeem a code for thank-you perks: three exclusive cars, the Stardust trail and a star next to their name. Every perk is looks only.

**Set up once on Render** (service → Environment):

| Key | Value |
| --- | --- |
| `SUPPORT_URL` | Your support page, e.g. `https://ko-fi.com/yourname` (must start with `https://`) |
| `SUPPORTER_SECRET` | A long random password, at least 16 characters. Keep it private. It's what makes codes impossible to fake. |

**Make codes** on your own computer, using the *same* secret:

```
$env:SUPPORTER_SECRET="the-same-secret-as-on-render"; node server/supporters.mjs 10
```

That prints 10 codes like `RR-7KQM-X3PD-9TWA`. Give one to each supporter, for example in Ko-fi's thank-you message or a direct message. Each code works on up to 3 of that person's devices. Supporter status is saved on the server, so connect the Neon database (`DATABASE_URL`) to keep it across deploys.
