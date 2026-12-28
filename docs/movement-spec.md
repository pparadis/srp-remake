# Movement Spec

How the engine computes the moves, and the measurements behind some numbers. **The rules themselves are in
[features.md](features.md)**, one entry each: when the two seem to differ, that page and the code decide.

The code is `src/game/systems/movement_system.ts`. The turn around a move (check it, play it, lost turns, laps, winner)
is `src/game/race/race_engine.ts`, shared by solo and the server.

## Core Model

- The track is a graph: each cell lists the cells it leads to in `next[]`. Movement follows only these links.
- `forwardIndex` is for laps and progress, not for movement: it repeats in the bends of the outer lanes. Movement compares
  cells by **lap position** (`lapPos` and `lapAhead` in `track_index.ts`): the cell's `pos` projected onto the lane-1 line,
  so two cells of one lane never tie and side-by-side cells read level (#114). It is kept to 0.1.
- Distances within one lane count that lane's own cells (`cellsAlongLane`).
- Targets are worked out again for each turn, from the cars' cells at that moment.

## Step Budget

`computeTargets` passes the search one limit, `maxSteps`: the smaller of the car's cap (`moveCap`) and what its cycle has
left (`getRemainingBudget`). In the pit lane it is not used: `computePitLaneTargets` walks the driving lane instead. See
[`move-budget`](features.md#move-budget).

## Price of a lane change

The rule is [`lane-change-price`](features.md#lane-change-price). How it is computed:

- `routeGraphOf` builds the links once per track, and marks each one that changes lane as diagonal (it gains 0.5 of lap
  position or more, `DIAGONAL_MIN_GAIN`) or sideways. Illegal links are left out: into the pit entry from another lane
  than 1, and into the rest of the pit lane from the track.
- `searchRoutes` walks breadth-first over pairs (cell, diagonal changes so far) and keeps the cheapest route to each cell:
  the lowest price, then the fewest cells. `price = cells + diagonal changes`.
- `TargetInfo.distance` is the cells of that route, `moveSpend` its price. `laneChanges` is set from 2 changes on.
- Moves into and out of the pit lane have no route price: `computeMoveSpend` gives 1. Moves along it cost 0, and past the
  exit `PIT_JOIN_PRICES` (1, 3 or 6).
- The two ovals differ. The big one links a cell to the one diagonally ahead. The small one often links it to the cell
  beside it, so there the same change is a step to the side and one forward.

## Costs

The formula and the sizes are in [`race-sized-wear`](features.md#race-sized-wear); its factors each have an entry.
`computeCosts` multiplies them, once per target, and rounds to 0.1: whole numbers would swallow a factor of 15%. The
screen shows whole percents.

The pictures in the docs show car 1 on soft tires (a cap of 9 points). The cells, routes and prices do not depend on the
tires, only the cap and the wear do.

### Resources (#148)

`resource_system.ts` is the one copy of the math, and `constants.ts` has the numbers. What was settled by measuring:

- Medium's tire life was 1.1 at first, the same as the fuel margin: tires and fuel ran out together, so hard never won.
  It is 1.0 since.
- At 5 laps a full tank is 91% used by moves of 8, so the recommended load is 95.

### Lanes as a trade-off (#268)

The rule and the table are in [`lane-trade-off`](features.md#lane-trade-off). Before it, lane 3 cost more of everything for
nothing, and 76% of the moves ended in lane 1.

- `LANE_TIRE_INNER` is 1.05, not 1.10: at 1.10 a medium set needs about 73% of its laps outside to finish 5 laps. At 1.05
  it needs about 35%.
- A fresh medium set at 8-point moves lasts about 4.8 laps of a 5-lap race in lane 1, and 5.4 in lane 3.
- Fuel goes by progress, not by cell (#297). At the same fuel per cell the longer lap emptied the tank first, so on the
  small oval a stint outside was up to 13% shorter than one inside (hard tires) and never longer over 5 laps.
- About 14% of the moves into lane 3 on the small oval are a slingshot, which skips the point of the lane change.

### Play order (#138)

See [`leader-first`](features.md#leader-first). `nextTurn` sorts only when `turn.index` comes back to 0.

## Lane Change Rules

See [`one-lane-a-move`](features.md#one-lane-a-move) and [`no-sideways-change`](features.md#no-sideways-change). Both are
filters on where a route **ends**, in `computeValidTargets`. The route itself may use any link.

## Occupancy

See [`route-search`](features.md#route-search). `searchRoutes` gets the cells holding cars as blocked, except the start.
Nothing else gates a target: there is no count of the cars in the way (#102).

## Squeeze (push past)

The rule is [`squeeze`](features.md#squeeze). `computeTargets` calls `computeSqueezeTargets` every turn, and a cell that
`computeValidTargets` reaches keeps its normal target.

- It walks the start lane over `next[]`, through cars, up to `maxSteps`, and counts the cars it meets. Every free cell after
  the first car is a target. There is one path, so the cars on it are the cars passed.
- `tireCost` is the wear of the cells (with the tow saving) plus `SQUEEZE_TIRE_PER_CAR` for each car.
- `TargetInfo.squeezePassed` is set on squeeze targets only.
- The version before #331 could also end in the next lane, so a car with few points left behind a long queue (about 4 cars in
  its lane) can have no target now where it had one then. It skips. This is rare: it came up in none of 120,000 random
  crowded positions, nor in 32 bot races of 12 laps.
- A push is drawn straight through the cars and any other move round them (`RaceSession.drivenPath`).

### Pit exit squeeze

The rule is [`pit-exit-squeeze`](features.md#pit-exit-squeeze). The same walk from the exit cell, along lane 1, with the
points of `PIT_JOIN_PRICES`, which also end it after 3 cells.

## Pit Rules

The rules are [`pit-entry`](features.md#pit-entry) to [`no-second-stop`](features.md#no-second-stop). The pit lane, cell by
cell. Each track has its own shape (the `pit` part of its spec in `tools/track_specs.ts`):

| What it is                                                 | Tag         | `oval16_3lanes` | `oval32_3lanes` |
| ---------------------------------------------------------- | ----------- | --------------- | --------------- |
| The last inside cell before the entry (the bots' "feeder") |             | `Z20_L1_00`     | `Z54_L1_00`     |
| The entry                                                  | `PIT_ENTRY` | `PIT_00`        | `PIT_00`        |
| The start line in the pit lane                             | `PIT_LINE`  | `PIT_08`        | `PIT_02`        |
| The cell beside box 1 (box 2 is beside the next, ...)      |             | `PIT_05`        | `PIT_03`        |
| The exit                                                   | `PIT_EXIT`  | `PIT_21`        | `PIT_16`        |
| Where it leads                                             |             | `Z14_L1_00`     | `Z16_L1_00`     |

- The boxes are `BOX_01` to `BOX_11` (tag `PIT_BOX`, `box` the car's number). They are in lane 0 too, with the
  `forwardIndex` of the driving cell beside them.
- `next` holds the diagonals: a driving cell leads to the next one and to the box one ahead of it, a box to the driving
  cell in front of the next box.
- The driving lane is `5 k + 1` steps long, so the steps in and the steps out always take the same number of turns together. The
  cells of lane 1 a car joins on (`PIT_JOIN_PRICES`) do not count in it: they come on top.
- `zoneIndex` is that of the nearest lane-1 cell, so two pit cells can share one.

## Options

`computeValidTargets` takes three values, all set by `computeTargets` from the car:

- `box` (the car's number), for the pit lane;
- `drafted` and `slingshotReady`, both from `Car.draftTurns`.

## Laps

The rule is [`lap-counting`](features.md#lap-counting), and the order of the cars is [`standings`](features.md#standings).

- On the main lanes a crossing is a `forwardIndex` that goes down between two cells.
- In the pit lane it is a move that starts before the `PIT_LINE` cell and lands on it or beyond.
- Pit cells have their own `forwardIndex` scale, so for ranking they are projected onto lane 1 like any other cell
  (`lapPositions`), and `trackFwd` gives the `forwardIndex` of the lane-1 cell of the same zone.

### Why: F1

In F1 the Line extends across the pit lane: a car that crosses it in the pit lane completes the lap, and the
classification is by number of complete laps, then by the order in which the cars crossed the Line (2026 Sporting
Regulations, B2.5.5, as quoted by secondary sources). The reference case is the 1998 British Grand Prix at
Silverstone: Schumacher took his stop-go penalty in the pit lane, crossed the Line there and the win stood. The game
copies the lap rule only; there are no penalties. (In F1, late penalties are converted to race-time penalties so
nothing is served after the line.)

## Drafting (slipstream, issues #55 and #98)

The rules are [`drafting`](features.md#drafting) and [`slingshot`](features.md#slingshot). `draftAhead` in
`draft_system.ts` is the only definition of "just behind a car". It counts cells along the lane, and wraps at the start
line.

**Why the end of the move.** Every car moves about 8 cells between the end of one move and the start of the next, so at
the start of a turn a car is never within 2 cells: 0 of 498 turns in the solo races measured (#98).

`Car.slingshots` counts the slingshots a car has played. It is a counter so that a page can tell from two states that one
just happened, for the toast and the online feed line.
