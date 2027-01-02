# Strategy readouts and game feel

## Strategy helpers (`src/game/systems/strategy.ts`, Phaser-free)

- `stintEstimate(car, spineLen, resources)`: cells and moves until tire or fuel reaches 0 at the car's compound,
  wing (middle lane, no safety margin). One move is taken as a fifth of
  the car's cycle budget (`cycleBudget`).
  The wear math is `wearPerCell` in `bot_plan.ts`, which uses `setupFactors` from `movement_system.ts`: there is
  one copy of it, shared by the engine costs, the bots, the HUD and the setup menu.
  The estimate also returns `lapsToWorn`, the laps until the first mark of the worn tires (#283; 0 when they are past it, or
  when the tank is empty first), shown as ", worn after 3.4". It returns (#268) `lapsInside` and `lapsOutside`: the stint all in lane 1 and all in lane 3,
  per lap of progress, each limited by the tire or the fuel it runs out of first (the outside burns more fuel by its
  length). `formatStint` shows the pair, "≈ 4.7 laps inside, 4.7 outside (~17 moves)", in the car card, the setup menu
  and the setup panel. It is an average over the lap: the bends (#297) take most of the tire. The target tooltip says how
  much of a move that is: "uses 8.2 tire (5.0 from the bend), 3.2 fuel".
- `cellsToPitEntry(cell, plan)`: cells until the car stands on the lane-1 cell next to `PIT_ENTRY` (the only
  place a stop can start).
- `pitAdvice(car, cell, plan)`: `no-need` (serviced, final lap, or the car can finish as it is), `ok`,
  `pit-soon` ("Pit this lap") or `pit-now` (the entry is within one move). It is built on `stopIsDue` from
  `bot_plan.ts`, the Normal bot's own stop timing, so the chip and the bot agree (a unit test sweeps both).
  It never advises a stop on the final lap (the pit lane is slow and the entry would have to be taken on the last lap).

## Race HUD additions

- Car card: "stint" line under the bars, the pit chip, and "Out of fuel: max 4 moves" when a resource is 0. The tire bar has a
  notch at 25, 17 and 10%, where [worn tires](features.md#worn-tires) slow the car, and the line below says "Max 7 a move
  (worn tires)". The tires are yellow below 25% and red below 10%, the fuel yellow below 40% and red below 20%
  (`resourceLevel`).
- Hover tooltip: `Move 7 - tire 63% → 58% - fuel ...`, each part coloured by the level it lands on; a move
  that empties tire or fuel adds a warning, and one that takes the tires past a mark says "Wears your tires: max 7 a move
  next", a push past a car too. On the board, targets that leave the tires under 10% or the fuel under
  20% have a red "!", and a thick red rim too when one would be empty.
- Setup menu (grid and pit stop): stint of a fresh set of each compound at the setup being edited, live. On the grid the
  "Setup" button next to Skip opens it, until the car's first move. Online, a pit menu still open when the turn ends or
  the race finishes closes by itself.

## Feel

- `feel_events.ts` diffs successive race snapshots into move, lap, low-fuel, worn-tire, your-turn and finish events.
  The first snapshot only seeds it (also the first server state when joining or rejoining online), so a
  reload never fires a toast or a sound. When the tires pass a mark a toast says "Worn tires: max 7 a move", once a mark and
  stint. Lap toasts, low-resource beeps and the your-turn ping are for the
  local player's car only; the finish (confetti and fanfare) is for everyone.
- The win (#388): once the last car has arrived, a checkered flag covers the screen for about a second (a tap or key
  ends it), then the results stand still under a podium of three, your own car the large one. No flag for a race that was
  already over (reload, rejoin, old result, replay), with less motion, or in the e2e build without `?anim`.
- The lap toast names the lap you just started ("Lap 2 / 5"), "Final lap" when the last lap starts. The first
  crossing of a car that started behind the line begins lap 1 silently; crossing after the last lap is the finish.

- Overtakes (#388): the number tower's plates trade places when the passing car's glide ends, not when the turn is
  computed (the standings table and the card are right at once). A place you gain with your move flashes your plate amber
  with a short rising sound; one a car takes from you flashes coral with a lower, quieter one, once however many go by.
  A pass is what the race feed calls one (`passedBy`). No slide or flash under less motion, in the replay, the sandbox
  or the e2e build without `?anim`.
- Confetti is a pool of Images of baked colour swatches (`confetti.ts`) and removes itself after about 3.5 s.
  `__srp.freezeAnimations()` also stops it, for screenshots.
- Sound (`src/ui/sound.ts`) is a WebAudio synth without asset files. It stays silent until the first click
  or key press (autoplay policy), while muted, and in test builds. The "Sound: on/off" button in the race menu and
  the `M` key toggle it; the choice is kept in `localStorage["srp:muted"]`.
- Every move has an engine sound (#286): higher and longer for a bigger move, rising from 8 points up; the tires squeal
  on a 9 and on any move below the worn marks (25%, 17%, 10%). The local car is louder than the others. One sound per
  car as its glide sets off; moves that do not glide (a drop, reduced motion) get one sound between them.

## Car setup (compound, fuel load, wing; #148)

The rules are [`grid-setup`](features.md#grid-setup), [`compounds`](features.md#compounds),
[`fuel-load`](features.md#fuel-load) and [`wing`](features.md#wing). The grid and a pit stop open the same page
menu (`SetupPanel`), which edits a setup with `setup_edit.ts`:

- **Grid setup** opens by itself on the player's first turn, once per car, prefilled with the setup the car
  starts on: the one suggested for this race (`bestSetup`), which the bots start on too. The Setup button stays.
  **Suggested** brings that setup back after a change; at a stop it is what a bot would fit (`pitSetupFor`).
- **Compound:** a three-way selector, and a stint line for each (laps inside, laps outside and moves until tire or fuel runs
  out at that compound with the tank the load gives, not a full one).
- **Fuel load:** a -/+ row in steps of 5 with what the load buys: "8.0 laps at 8s · heavy 1.8 laps" (`RaceSession.fuelNote`); in a stop it says "refuels to N%".
- **Car card:** a `MED` chip next to `SOFT` and `HARD`, the cap of a move, `HEAVY` while the tank is over 70, and "pace
  to the flag: 7/8/9", the largest move size the car can keep to the end (the bots' `sustainablePace`).
- **Target tooltip:** the fuel and tire a move uses and the fuel a cell ("0.40 fuel a cell").
- **Feed:** a grid setup says "Car N sets up: soft tires, high wing, 95% fuel"; a stop says how far it refuelled.
- **Sandbox:** the compound picker has medium, and a fuel-load field.

### Drafting on screen

The rules are [`drafting`](features.md#drafting) and [`slingshot`](features.md#slingshot) (#83, #93, #98). A chip in the infield says "In the tow 1/2" and then "In the tow - slingshot ready"; on a phone
it is shorter ("» DRAFT 1/2", gold "» SLINGSHOT"; `.hud-draft-short`), which pulses once when it appears and when the count goes up (none under `prefers-reduced-motion`).

On the board:

- **Tows:** a few faint streaks from each car in a tow (every car's, not only yours) along its lane to the car ahead,
  only while that car is still there (once it has moved on the streaks would lead to nothing; the card still
  says you are in the tow): blue while counting, gold when the slingshot is open
  (`RaceSession.draftLinks()`, `RaceScene.drawTow()`; redrawn on a turn change and hidden while cars glide).
- **Targets** (`RaceSession.markerOf`, drawn by `target_markers.ts`): each is one marker with its price, told by its shape as
  well as its color. A white circle is an ordinary move, a yellow diamond a slingshot, a pink arrow
  along the road a push past a car, a purple square the way into the pits. Three marks can come with it: three blue
  streaks behind it when the move ends in a tow (1-2 behind a car in its lane, `endsTucked`), the red "!" of a low
  tire or fuel at the upper right, and "+1" at the lower right of a cell that only the slingshot reaches. The picked one is
  larger and red.
- **Cars:** nobody is faded. Your car always has a thin blue frame, filled and pulsing when it is your turn (still under
  `prefers-reduced-motion`); online, a rival on turn has a dashed white one.
- **Tooltip and tap card:** "Draft: less wear", "Ends in the tow: less wear next move", "Slingshot: free lane
  change, one cell further. Uses it up." or, where it gives no cell, "Slingshot: one free lane change. Uses it up."

Moments (`feel_events.ts`, the local car only, never on the first snapshot): "In the tow: less wear" (a blue toast and a
soft sound) when a move ends tucked in, "Slingshot ready" when the run reaches 2, and "Slingshot!" when one is played
(`Car.slingshots` going up; the chip then starts again). The feed says "Car N slingshots." (the engine log solo; online the session reads it from
the counter in the server state). The data comes from `RaceSession.hudSnapshot()` (`drafting`, `draftTurns`).

Tire marks (#388): a slingshot, a push past and a lock-up leave two thin dark lines on the way the car drove, every
car's, until the race ends; the lock-up's are the darkest. They appear as the car arrives. Decoration only: a reload
loses them, and the board replay has none.

Pit stop (#388): as a car arrives in its box, four tires in the new compound's colour settle on its corners under the
compound's word (SOFT, MED, HARD) and are gone after 0.8 s. The player's own stop sounds three bursts of an air gun;
bots' stops are silent. With less motion and in the board replay there are no tires.

## Cars on the board move like cars (issue #85)

The race state is already final when the board draws it (the bots play synchronously in solo, a server state can carry
several turns), so the scene animates the difference:

- `RaceSession.drainMoves()` lists the cars that changed cell since the last call, in the order they moved (solo: each
  applied action; online: the cars whose cell differs from the previous state, in turn order starting with the car that
  was on turn then).
- `RaceScene.syncTokens()` glides those cars one after another (`glideTo`): along `movePath` (round the cars standing
  where they stood when it moved), through a `Phaser.Curves.Path` with a counter tween, turning with the road. A glide
  takes `glideDuration(steps)` (about 0.2 to 0.5 s) and a whole round is squeezed into about 1.5 s (`glide.ts`).
- **Dragging (#110):** the car turns with the road under the finger: each drag event eases its body a third of the way
  to the heading of the nearest cell (`easeAngle`, the short way round; off the track it keeps its rotation; always the
  direction of travel, never towards the finger). A valid drop is not snapped onto the cell: the move goes to the engine
  and `glideTo` glides the token from where it was dropped, easing its rotation to the cell's heading (a token put down by
  hand has no road under it, so no `movePath`). A refused drop (not an offered cell, not allowed) glides back to its own
  cell the same way (`resolvePlayerDragDrop`'s `onReturn`). A pit drop still snaps and opens the modal. A tap (Move here)
  glides from the car's own cell, online at once while the server answers.
- Input is never held for a glide: the logical state is final, targets are computed from it, and a glide that is
  interrupted by the next move ends on its cell first.
- Off: the e2e build (specs read where cars are; `?anim` turns it on, `e2e/glide.spec.ts`), `prefers-reduced-motion`,
  and a frozen screenshot (`freezeAnimations`).

### Camera: zoom, pan, follow (issue #87)

- The fit (`centerTrack`: the track between the HUD panels) is unchanged and stays the default. The player's view sits on
  top of it (`src/game/scenes/rendering/camera_view.ts`, Phaser-free, tested): a zoom factor from 1 (fitted) to 3, capped
  at 3x on a dense screen, and a pan in world units that may not take the free area's edges past the track's box plus a
  margin (none at the fit: the fitted track does not move).
- Input (`register_camera_gestures.ts`): two fingers pinch (the world point under them stays under them), one finger on the
  empty board pans once it has moved past the tap slop (a press on a car or a button never pans, and a tap still selects a
  target at any zoom), the wheel zooms about the pointer, a double tap on the empty board fits again, and so does the
  `Fit` button (next to Skip, shown only while zoomed in).
- Follow: when the player's car is on turn again and has moved since it was last centred, the camera brings it to the
  middle of the free area, as far as the pan limit allows (`RaceScene.maybeFollowMyCar`). Solo has no "your turn
  begins" event (the bots play inside the refresh), hence the cell test. Only while zoomed in.
- `window.__srp.view()` (test hook): the player's zoom, the camera's zoom and whether `Fit` shows.
- The page itself must not zoom: `touch-action: none` on `#app`, and a `gesturestart` guard for iOS Safari.

### Preview and trail (issue #86)

- **Preview:** the path of the move about to be made, drawn as a blue line along the road with a dark edge, under
  the markers. The target is the picked one (a tap),
  else the one under the pointer (hover, or the dragged car). `RaceSession.previewFor(hoverCellId)` gives it (path
  round the other cars, straight through them for a push); `RaceScene.drawPreview()` redraws on hover or target
  change only, never per frame.
- **Trail:** each car's last move as a thin line in its colour, drawn when it sets off, fading to a faint line that stays
  until that car moves again. `RaceSession.lastMovePath(carId)` keeps it (solo: each applied action; online: the diff
  of two server states, round the cars as they stood). Drawn faint and without a fade under `prefers-reduced-motion`,
  and not at all in the e2e build (screenshots) unless `?anim`. The `C` key hides both with the targets.
- `window.__srp.overlays()` (test hook) returns the preview and the trails as drawn.
- **Following a car (issue #135):** click a car's plate on the number tower or its row in the standings, or tap its car on the board, to follow it: the
  race feed shows only its lines ("Race feed · Car 3"), a panel lists its moves over its last lap (lap, cells, move
  points, tire and fuel used, pit stops) and the board draws that lap as a faint white line with a dot where each move
  ended. Click or tap it again, or "All cars", to stop. A tap near one of your own targets still picks the target.

Positions saved with two wing angles load as
Medium (`normalizeSetup` in `sandbox.ts`).
