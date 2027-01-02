---
name: race-hud
description: Race screen guide: WebGL renderer, frame rate, baked textures, the DOM HUD, phones and tap to move, car setup, race feed, follow a car, glides, camera, move preview, sounds. Read before changing src/game/scenes, src/ui/hud.ts, style.css or anything the player sees in a race.
---

# Race HUD

- The game renders with Phaser's WebGL only (`type: Phaser.WEBGL` in `src/game/index.ts`; why, and what it costs:
  `docs/adr/0001-webgl-only-renderer.md`; decisions of this size get an ADR in `docs/adr/`). The Canvas renderer
  and its `?renderer=canvas` switch were removed (#237): the last commit with them is the git tag `canvas-renderer`. It
  is a turn-based board, and software WebGL costs about 5x the CPU of Canvas (Phaser 4.2.1, `npm run probe:cpu`: 2.1 s
  against 10.3 s for an idle solo race plus a few turns), so a machine with no GPU acceleration is slow and has no
  fallback. The e2e suite and its pixel baselines run on WebGL (software GL on CI is deterministic);
  `e2e/smoke.spec.ts` asserts the canvas holds a WebGL context, and `e2e/webgl.spec.ts` plays a race to the end and
  starts another (leaving the race screen hides the container, 0x0, which a WebGL framebuffer cannot be:
  `keepGameSizeInSync` ignores a container with no size) and loses and restores the WebGL context mid-race (the board
  must look the same after; our baked textures come back by themselves). A browser with no WebGL gets a sentence on
  the home screen (`ui/webgl_support.ts`, asked once per page for the `webgl` context Phaser requests, and checked
  before the game chunk loads and before a lobby is hosted or joined), not a Phaser error. A real GPU is not measured yet (#232).
- Idle frame rate (#82): the game starts with an fps limit and `FrameGovernor` (`src/game/frame_governor.ts`, created by
  `RaceScene`) moves Phaser's `_limitRate` between full speed (1 ms, never 0: Phaser 4 keeps `delta % _limitRate`, and
  a 0 made it NaN and stopped the loop for good, #232) and 15 fps (`FRAME_RATES`). Full speed on any pointer, key,
  wheel or `srp:` event of the page (`watch`) and while `RaceScene.isAnimating()` says a glide, the camera tween or confetti
  moves, then 600 ms after. The halo pulse and a trail's fade do not count (they look stepped at the
  idle rate). A new animation that must be smooth goes through a tween, a timer-free thing the check can see; a new input
  source that changes the board without a pointer or `srp:` event needs its event in `WAKE_EVENTS`. The e2e (`test`) build
  keeps its fixed 10 fps cap (both rates 10), so `npm run probe:cpu` cannot show the adaptive rate: measure it with a
  temporary build override and the `P` readout (idle about 13 fps, a drag 60). Measured: 11.4 s of CPU for a 15 s idle race
  plus 3 turns uncapped, 3.8 s adaptive.
- Never draw a large texture every frame: the grass (mown strips, a gradient) is the CSS background of `#app` behind a transparent canvas
  (`transparent: true`, `style.css`), not a Phaser `tileSprite`. A 4000x3000 `tileSprite` was redrawn each frame and
  Firefox on a real display (X11) fell to 9 fps while Chromium was at 60 (#79; headless Firefox did not show it, so
  check a real window with the `P` readout). Draw big static layers once (the track is baked with `generateTexture`).
  The same goes for a large outlined or rounded shape: since Phaser 4.3 each is one quad whose shader runs on every
  pixel inside it. The 1 px frame around the board nearly tripled the CPU of software WebGL (7.7 s to 21.4 s), so it
  is a CSS outline on the canvas (#295). `render: { sdfShapes: false }` in the game config goes back to triangles.
- Sharpness on phones (on by default since #157, `?hidpi=0` turns it off): Phaser 3.90 has no `resolution` option, so
  the canvas would be 1x and a phone stretches it (blurry). `main.ts` reads the flag once and passes it to `startGame`:
  the game uses `Scale.NONE` with a canvas `renderScale()` times its container (`src/game/hidpi.ts`, capped at 3) shown
  at `zoom: 1 / renderScale()`; `keepGameSizeInSync` resizes it. Scene code works in canvas pixels: CSS sizes are
  multiplied by `renderScale()` and every `add.text` style takes `resolution: textResolution()` and
  `fontFamily: UI_FONT` (or `SIGN_FONT`, see "The look"); both scales are 1 at dpr 1 or with `?hidpi=0`. The first try (#58) left the race scene blank on an
  iPhone 17 (reverted in #59); it runs there since #88. A bare `?hidpi` also shows a probe line
  (`src/ui/diagnostics.ts`). Uncaught errors always show in the `crash-report` box (phones have no console).
- What repeats is baked once, never drawn or rasterised per frame (#88): the track at `renderScale()` pixels per unit,
  or the fit's zoom where that is more (`trackBakeScale`, in quarter steps; `centerTrack` bakes anew when it changes)
  (`drawTrack`: `generateTexture` replays `scaleCanvas`, shown at `1 / k`, so `?hidpi` and a grown track are sharp), and the target markers,
  car bodies, their frames and numbers and confetti swatches as canvas textures (`rendering/baked_textures.ts`, at
  `renderScale()` times 2 so a 3x pinch stays sharp). The prices on the markers are Texts at the track's bake scale
  (`TargetMarkers.sharpen`). Markers and prices are pooled (`ui/target_markers.ts`); a new marker
  kind is a `MarkerShape`, picked in `RaceSession.markerOf`, not a Graphics call. A kind is a shape as well as a color.
- Cars and track (#348): the 11 paint jobs are `CAR_PAINTS` in `src/game/systems/spawn_system.ts`: a picture
  (`public/assets/kenney/`, 142x262, a palette PNG of about 3 KB), its two colors and light or dark digits.
  `ui/car_plate.ts` draws the same car as a small plate for the pages. `tools/car_sprites.test.ts` compares the pictures
  with the colors. A token is a container of [frame and car, turned with the road] and [number, upright]; the tail of the
  car stays free for a driver mark (#347). The track is drawn from `pitArea` (`rendering/pit_area.ts`), as distances from the lane-1
  line, so its edges are true curves and a car in lane 3 is clear of the kerb (`track_edges.test.ts`).
- The HUD (car card, number tower, turn banner, standings, hover tooltip, race feed, results table) is DOM, not canvas:
  `src/ui/hud.ts` renders the `srp:hud` snapshot that `RaceSession.hudSnapshot()` builds (`RaceScene.emitHud()`
  sends it). Add HUD data to the snapshot there; keep `hud.ts` free of Phaser. The car setup menu, on the grid and at a pit stop, is DOM too
  (`src/ui/setup_panel.ts`, #159: a modal over the HUD that scrolls on a short screen with its buttons stuck in view,
  starts under the top bar on a phone, and shows a copy of the turn timer, `.turn-timer-copy`; its edits are
  `src/game/systems/setup_edit.ts`). There are no buttons in the canvas: Setup, Skip turn and Fit are `.hud-actions`
  in the infield, and `hud-menu` (at the end of the wall, in the phone's top bar) holds the sound, the three Copy debug
  tools, the frame rate and the keys. They send a `HudCommand` (`srp:hud-command`), and the snapshot says what they offer
  (`canSkip`, `canSetup`, `zoomedIn`).
- The number tower (#348, `src/ui/tower.ts`) is the standings: one plate (`carPlate`) per car, the leader on top, at the left
  on every screen. Rows and their light-bulb numbers stand still; `renderTower` moves the plate buttons between them and
  animates each from the row it had (`translateY` in whole rows, so all rows must keep the same height and no gap;
  `composite: 'add'`, so a swap during a swap does not jump; none under `prefers-reduced-motion`). DOM order is the
  standings order, for the keyboard and a screen reader. A plate's label and title say what its row of the table does
  (`carLabel`). While cars glide the tower shows `HudSnapshot.tower`, not `cars` (#388): `RaceSession` holds each moved car
  where it was until `carArrived` (called by the scene as the token gets there), which also says if that was an overtake of
  or by the local car (`srp:pass` -> `flashPlate`, and a sound). `still` turns the slide off. Signs: sky edge = yours, amber pointer = on turn, dim bulbs = has played, white edge = followed, and a mark
  on the end of the plate for pits (P), out (x) and finished (checkers). A new mark for bots (#347) goes on the left end.
  The full table (names, styles, laps, gaps) opens with the Standings button, on a phone with the feed and the chat.
- In the infield (#348): `.hud-infield` holds the banner, the timer, the car's status chips and the buttons, and the card of
  a picked move takes their place (`is-picking`). `RaceScene.writeInfield` writes where that is (`infieldBox` in
  `pit_area.ts`) to `--infield-x/y/w/h/kerb`. A button never lies on a cell a player can pick: `placeInfieldPanel` (`layout.ts`)
  measures the texts and buttons as they are now, and when they do not fit (`fitsInfield`) `is-low` puts them at the bottom of
  the board, where a zoomed board has them too (`is-floating` is either); the track makes room if they would lie on it
  (`trackBottom`). It runs on every `renderHud` and fit; what changes the panel without a snapshot (the turn timer in
  `main.ts`) sends `srp:hud-resized`. Once low it stays low while the window and the infield keep their size (online the
  texts change every turn, and it jumped with them), unless the track had to shrink for it: then the next texts decide
  again. A card that does not fit, or would lie on a move, stands beside its cell. On a phone
  the infield is about 90 px high: a new line there needs room.
- Narrow windows (up to 1000 px, `DRAWER_QUERY` in `layout.ts` and `style.css`): the standings, the feed and the chat are a
  drawer as on a phone, so the big oval has room beside the tower on a tablet held upright.
- The look (#348): the paints are `PALETTE` in `src/game/palette.ts` (canvas, `paint('red')`) and the same custom
  properties in `style.css`; `palette.test.ts` compares the two and checks every text pair at 4.5:1. A new color is a
  paint, not a hex value. Pages are sky blue with white cards, race panels are navy; `--ink`, `--edge`, `--alarm` and so
  on say what the paint means on each ground. `.primary` is the red button, at most one on a screen. Two typefaces,
  served from `public/fonts/` as subsets (Bungee: ASCII only; Sofia Sans Semi Condensed: Latin): `SIGN_FONT` for the
  name, positions, car numbers and big moments, `UI_FONT` for all else, no text under 13 px. The canvas rasterises a text
  once, so `BootScene` waits for both (`fontsReady`). Low tire or fuel is never a color alone (`.hud-crit` puts a "!"
  before it).
- The home page and the race setup (#348) draw the real track: `src/ui/track_picture.ts` makes an SVG with the
  board's `pit_area.ts` (the curves, and how far each line is from lane 1) and `pit_boxes.ts`: a change to the road's shape
  reaches both, a change to the paint in `track_renderer.ts` is made in the picture too.
  The home page loads no Phaser. Its cars (`src/ui/home_track.ts`) are images moved by transform animations, which the
  browser plays without a script and without painting the track again; they stop when the track is off the screen or the
  page is hidden, and never start under `prefers-reduced-motion`. The race setup of a solo race and the online lobby are
  one card: `#lobbyCard.is-solo` is the setup's look, `.solo-only` / `.online-only` the parts only one of them has.
- Phones (issue #49): the page is sized with `100dvh` (`body` in `style.css`; `100vh` is only the fallback): on iOS
  Safari `100vh` is the screen without the browser bars, and `overflow: hidden` would cut off the bottom of the race
  screen while they show. Phaser can stay at the old size after a phone rotation (its `orientationchange` handler eats
  the size change), so `keepGameSizeInSync` (`src/game/game_size.ts`) re-applies the container's size to the game. The
  race screen is landscape-only (portrait shows `hud-rotate`). Under `(max-height: 500px)`
  (`COMPACT_HUD_QUERY` in `src/ui/layout.ts`, same query in `style.css`) the car card is a top bar beside the tower (else
  a white wall under the track), the standings table and the feed sit in a drawer (`hud-drawer-toggle`). That bar is one line, 34 px, from 640 px wide: a container query on
  `.hud-left` drops the name and the meter bars, never a number, and the car's status (tow, pit advice, PITTING, out of
  fuel) is chips in the infield (`.hud-status`). Safari leaves a `flex-basis` out when it sizes the bar: give a part a `width`.
  Try a layout in WebKit too (`npx playwright install webkit`, not in CI). Each HUD panel says where it takes
  room from the track with the `--hud-dock` CSS property; `RaceScene.centerTrack()` fits the track to what is left
  (`hudGutters`, which keeps clear of the notch and the home bar too). Tap to move: a tap on the board (no drag) picks the nearest target in reach
  (`RaceSession.selectTarget`, cleared on every turn change); the HUD card's Move here / Cancel send
  `srp:hud-command`, and Move here goes through the same path as a drop (`resolvePlayerDragDrop`). Drag still works.
  The card of a move (dragged or hovered, and the tapped one while it is not `is-picking`) is placed by `placeMoveCard` (`hud.ts`, `placeCard` in
  `layout.ts`) from their real size: always whole inside the safe area and under the top bar, then off the moves
  (`HudSnapshot.movesAt`) and the buttons, then near the cell. Do not place one with CSS offsets.
  Copying a cell id on press only happens with the F overlay on. `e2e/mobile.spec.ts` covers it. Add to Home Screen:
  `public/manifest.webmanifest` (fullscreen, landscape, relative URLs so the Pages base works) and the iOS tags in
  `index.html`; icons in `public/icons/` are rendered from `icon.svg` by `npm run gen:icons`. No service worker.
- Car setup (#48, #148): `CarSetup.wing` is `low | medium | high` (`WING_EFFECTS` in `constants.ts`), with
  `compound` `hard | medium | soft` (`COMPOUND_TABLE`: cap, cycle budget, tire a cell) and `fuelLoad` (a multiple of 5, 40 to
  100; missing = 100). The cycle budget, cap and wear of a car are `resourcesOf(state, trackIndex)`'s (the compound's
  budget plus the wing, minus 1 while the tank holds over `HEAVY_FUEL`; wear per cell, the same on every track, more tire in a
  bend, by move points 7 / 8 / 9, rounded to 0.1), never `MOVE_CYCLE.budget` for a car. The `setup` action (grid setup, before the first move, not
  a turn) sets it and `car.fuel = fuelLoad`; a stop refuels to `max(fuel, fuelLoad)`. Bots set up in `createRace` with
  `bestSetup`; the human's panel opens by itself on its first turn. A change to the numbers must keep
  `npx tsx tools/bot_bench.ts --setups` passing the gate (`docs/bot-system.md`).
- Race feed (#92): `src/game/systems/race_feed.ts` (`feedLines(ctx, before, after, name)`, pure) turns the difference between
  two race states into `{ text, kind, carId }` lines (move, pass, lap, pit, warn, finish, info). Solo calls it after each
  action (`RaceSession.addFeed`, with a clone of the state before) and online after each server state, so both say the same.
  The engine has no log of its own; `HudSnapshot.log` carries `{ text, kind, mine }` and `hud.ts` styles by kind. The feed
  starts open except in the compact (phone) layout, and is in the drawer in a narrow window. A rule or resource that should be said goes in `feedLines`, with a case in
  `race_feed.test.ts`.
- Follow a car (#135): a click on its plate or its standings row (`srp:hud-command` `follow-car`) or a tap on its token
  (`RaceScene.tapBoard`: a target in reach wins, and the token the player may drag is never followed) calls
  `RaceSession.followCar` (again: stop; "All cars" too). The session keeps 500 feed lines and shows the last 30, only the
  followed car's (`carId`) while one is followed. It also keeps each car's last 24 moves (`CarMove`: cells, move points,
  tire/fuel used, pit, the `movePath`), recorded where `lastPaths` is (solo and online alike, from the state diff; online the
  move points come from the car's move cycle, `-` when it rolled over). `lastLapMoves` keeps those that ended within
  `spineLen` cells of the car; `HudSnapshot.follow` lists them and `RaceScene.drawFollowedCar()` draws them (a faint white
  line, dots, a ring round the car; `C` hides it). Page-only: an online reload starts it empty. Sandbox edits clear it.
- A number in a sentence the game wrote goes in with `withValues(text)` (`src/ui/values.ts`), which marks it `.val` (heavy,
  full-strength ink; the warning's own color on a warning). Not for text with a player's name, which can hold digits.
- Strategy readouts (stint estimate, pit chip, result-aware tooltip, pit-stop stints) come from
  `src/game/systems/strategy.ts`, which reuses the bots' wear math in `bot_plan.ts`: do not write a second copy.
- Cars glide to their cells (#85): `RaceSession.drainMoves()` gives the cars that moved, in order, and
  `RaceScene.syncTokens()`/`glideTo` animate them along `movePath` (`src/game/systems/move_path.ts`, visual only: never
  feeds rules). Instant in the e2e build (`?anim` turns it on) and under `prefers-reduced-motion`; a spec that reads
  token positions right after a turn relies on that. A dragged car turns with the road under the finger (`easeAngle`,
  #110), a dropped drag glides from the drop point and a refused one glides back. Details: `docs/strategy-and-feel.md`.
  The glides of one round run one after another: each starts when the one before ends or is stopped (`glideTo`'s
  `afterCarId`, a paused tween resumed), not after a summed `delay`, which overlapped by about a frame (Phaser spends
  a tween's first frame starting it, #232).
  The race is ahead of the board (the bots play at once, the cars glide after), so nobody acts until the last glide has
  ended (#189): `syncTokens` sets `RaceSession.setCarsMoving(true)` when it starts glides, which makes
  `canControlActiveCar` / `localCanControl` / `canSkip` / `canSetup` false and hides the markers (`HudSnapshot.carsMoving`:
  "The other cars are moving"), and the scene's `UPDATE` hook calls `settleBoard()` once `glides` is empty (targets, halo,
  banner, the grid setup offer, the "your turn" chime). Input never waits on a flag the scene can lose: it is the glides.
- Camera (#87): the fit (`centerTrack`) plus the player's zoom 1 to 3 and pan (`rendering/camera_view.ts`, pure and
  tested). The fit is 0.3 to 2 CSS pixels per track unit (#383: a big screen grows the small oval), and the player's
  zoom stops at 3 in total, so 1.5 on top of a fit of 2; pinch, pan, wheel, double tap and the `Fit` button in `input/register_camera_gestures.ts`; the camera follows
  the player's car after its move while zoomed. The camera's matrix is refreshed at once (`cam.preRender()`) so a tap
  right after a pinch lands right. Details: `docs/strategy-and-feel.md`.
- Move preview and trail (#86): `RaceSession.previewFor()` (the path of the picked or hovered target) and
  `lastMovePath()` (each car's last move) feed `RaceScene.drawPreview()`/`showTrail()`; both reuse `movePath`.
- Tire marks (#388, `rendering/tire_marks.ts`): painted into the baked track picture when `RaceSession.carArrived`
  hands over a move's marks, and again after each rebuild of it. Never an object or a layer of their own: a second
  track-size picture cost half as much CPU again in software WebGL.
- The win (#388): `src/ui/podium.ts` (podium of three, checkered flag). `RaceScene.announceFinish()` waits for the glides. The table under it is `.results-board` (`index.html`): the tower's navy board with a `carPlate` per row, filled by `renderResults`; the winner's name is its headline. On a phone held sideways the podium and buttons are left of the board.
- Feel: lap toast, finish confetti and sounds are driven by `src/game/systems/feel_events.ts` through
  `RaceSession.drainFeel()` (`RaceScene.reactToRace()` plays them); the first snapshot must never fire. Sound is `src/ui/sound.ts` (WebAudio, muted in
  test builds); `M` or the menu's Sound button mutes, stored in `localStorage["srp:muted"]`. A move's sound (#286: engine and
  tire squeal, every number in `sound.ts`) is not a feel event: `syncTokens` plays it as each car's glide sets off. Details: `docs/strategy-and-feel.md`.
- Race start (#388, `src/ui/start_lights.ts`): grid setup panel, then DOM lights and a green flag (pointer-less, ended
  by a tap or key), then the cars. `RaceSession.takeStart` says when; solo bots ahead of the player are held
  (`holdBots`) from the race's opening until the green; a setup confirmed off turn is kept and played on the first turn
  (`planSetup`, `takePlannedSetup`). `main.ts` says whether the page is here for the start (`raceBegins`: not a
  reload, rejoin or replay); the scene drops it in the e2e build without `?anim`.
- The screen check (#357): `npm run check:screens` (`tools/screens/`, under the heavy lock) opens the pages, the race
  screen on both ovals, its panels and an online race with a turn timer on the two screens of "Browser tests" in
  `AGENTS.md`: 874x288 (the iPhone, in Chromium and WebKit; notch and home bar in Chromium only) and 1920x1080
  (Chromium). It fails on what is cut off by the screen or safe area, a button or track cell with something on it, a tap
  target under 44 px or a text box under 16 px (iPhone), and an online turn panel that moves or a track that changes
  size. It prints one line per screen and size and saves pictures in `tools/screens/out/`: look at them, they are not
  compared with anything. One screen or size: `SCREEN=card`, `SIZE=874x288`, `--project=webkit` (after `--`). A new
  screen goes in the table of `screens.ts`; something meant to be so, or known and tracked in an issue, goes in
  `exceptions.ts` with its reason. It is not part of CI; `browser.yml` runs it, daily and by hand.
