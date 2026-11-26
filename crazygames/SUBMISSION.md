# Ridgeline Rally — CrazyGames submission sheet

Everything you need to upload is in this folder. Copy and paste the text below into the CrazyGames developer portal.

## Files to upload

| What | File |
|---|---|
| Game build (HTML5 zip) | `ridgeline-rally-crazygames.zip` (make it again with `npm run build:crazygames`) |
| Cover, landscape 16:9 | `cover-1920x1080.png` |
| Cover, portrait 2:3 | `cover-800x1200.png` |
| Cover, square 1:1 | `cover-800x800.png` |
| Preview video, landscape | `trailer-landscape-1920x1080.mp4` (17.9 s, silent) |
| Preview video, portrait | `trailer-portrait-1080x1620.mp4` (17.9 s, silent) |

The zip and the videos are not saved in git (they're too big). If they go missing, run `npm run build:crazygames` for the zip.

## Steps

1. Go to the CrazyGames developer portal and create your developer account. CrazyGames requires developers to be 18 or older, so if you're under 18 a parent or guardian needs to create the account and own it.
2. Click **Submit a game** and choose **HTML5**.
3. Upload `ridgeline-rally-crazygames.zip`. `index.html` is at the top level of the zip.
4. Fill in the fields below.
5. Upload the 3 covers and the 2 videos.
6. Tick **Progress save: yes (uses the CrazyGames Data module)**.
7. Submit. You'll get a **Basic Launch** first: a test with a small slice of players for about 1 to 3 weeks. If players like it, CrazyGames moves it to **Full Launch**. That's when ad money starts (paid monthly once you've earned at least €100).

## Text fields

**Title:** Ridgeline Rally

**Short description (one line):**
Race a new mountain rally stage every day, beat your friends' ghosts and drift for cash to unlock wild cars.

**Description:**
Ridgeline Rally is a low-poly time-trial racer set on winding mountain roads. Every day there's a brand-new stage made from that day's seed. Everyone races the same road, so you can climb the daily leaderboard and race the ghosts of the fastest drivers.

- Daily and weekly stages, plus endless random maps across forests, deserts, snow and coast
- Easy to pick up, drifty handling: slide through hairpins, hit jumps and boost pads, and find hidden shortcuts
- Bronze, silver, gold and author medals on every stage
- Drift mode with score chains
- Earn cash from finishes, medals and drifts, then spend it in the car shop: rally cars, monster trucks, a tank, a pirate ship, a rubber duck and more (they look different but all drive the same, so it's always fair)
- Online races with friends using room codes, with emotes
- Build your own tracks in the track editor and share them
- Weather, sunsets, night stages, photo mode and replays

**Controls:**
- W / Up arrow: accelerate
- S / Down arrow: brake / reverse
- A D / Left Right arrows: steer
- Space: handbrake (drift)
- Shift: boost
- E or J: jump
- R: reset car to the road
- F: restart run
- C: change camera
- G: show or hide ghosts
- Esc or P: pause
- Phones and tablets: on-screen touch buttons

**Category:** Driving (also fits Racing / Car)

**Tags:** racing, car, drifting, rally, time trial, multiplayer, low poly, 3d, daily challenge, track editor

**Orientation:** Landscape (works on desktop and mobile)

**Multiplayer:** Yes, online rooms of up to 8 players (needs the internet)

**Languages:** English

## What the CrazyGames build does (different from the website)

- Uses CrazyGames SDK v3: loading events, gameplay start/stop, "happy time" when you get a personal best or a gold medal, and invite links for rooms, ghost duels and shared tracks.
- **Midgame ad:** only when you press *Race again* after finishing a solo run. CrazyGames itself limits it to one every 3 minutes. The game pauses, goes silent and is covered by a black screen until the ad finishes.
- **Rewarded ad:** an optional *Watch an ad: double to +$X* button on the results screen, once per run. You only get the cash if the ad plays to the end.
- Follows the CrazyGames **mute** setting.
- **Cloud save:** your profile, settings and saved tracks are stored with your CrazyGames account (Data module). If the cloud save is further along, a new device loads it.
- **No typed chat** (CrazyGames requires a swear filter for that). Emotes still work.
- The Ko-fi Support button and the supporter-only cars are hidden (outside payment links aren't allowed there).
- Leaderboards, ghosts, rooms and community tracks come from the same game server as the website (`https://ridgeline-rally.onrender.com`), so players on both share the same leaderboards.

## Before you submit (important)

- The game server needs the small CORS update from this branch deployed to Render. Without it, the CrazyGames build can't reach leaderboards or multiplayer: the game still plays, but offline only. It's a server-only change and the website itself doesn't change.
- Render's free plan goes to sleep after a period with no visitors. The first player after a quiet spell may see "offline" for up to a minute while it wakes up, then the online features come back. That's fine for Basic Launch. If the game takes off, a paid Render plan fixes it.
- Player names show on leaderboards and in rooms. If CrazyGames asks for name moderation, we can add a name filter.
