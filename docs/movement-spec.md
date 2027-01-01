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
  the lowest price, then the least tire wear, then the fewest cells. `price = cells + diagonal changes`.
- `TargetInfo.distance` is the cells of that route, `moveSpend` its price. `laneChanges` is set from 2 changes on.
- Moves into and out of the pit lane have no route price: `computeMoveSpend` gives 1. Moves along it cost 0, and past the
  exit `PIT_JOIN_PRICES` (1, 3 or 6).
- The two ovals differ. The big one links a cell to the one diagonally ahead. The small one often links it to the cell
  beside it, so there the same change is a step to the side and one forward.

## Costs

The formula and the rates are in [`wear-per-cell`](features.md#wear-per-cell); its factors each have an entry.
`computeCosts` multiplies them, once per target, and rounds to 0.1: whole numbers would swallow a factor of 15%. The
screen shows whole percents.

The pictures in the docs show car 1 on soft tires (a cap of 9 points). The cells, routes and prices do not depend on the
tires, only the cap and the wear do.

### Resources (#148)

`resource_system.ts` is the one copy of the math, and `constants.ts` has the numbers. None of them is fitted to a track or
to a race length (#297): a tank is 250 cells everywhere.

- Five laps on the small oval may be a flat-out sprint (the owner's choice, #355); longer races should need care. Measured
  with a driver who always makes the biggest move and never stops, on the suggested setup, against three Normal bots
  (average place of 4, 2.5 is even):

  | Laps       | 3   | 4   | 5   | 6   | 7   | 8   | 12  |
  | ---------- | --- | --- | --- | --- | --- | --- | --- |
  | Small oval | 2.0 | 1.9 | 2.0 | 2.2 | 2.6 | 2.5 | 4.0 |
  | Big oval   | 2.1 | 2.1 | 2.6 | 4.0 | 4.0 | 4.0 | 4.0 |

### Worn tires (#283)

The rule and its table are in [`worn-tires`](features.md#worn-tires). `moveCap` takes the smallest of the compound's cap, the
mark the tires are below and, with an empty tank, 4. It reads the tires before the move, so `computeTargets` offers a car on
24% tire at most 7 points, and the move that takes it there is played at full pace.

- It is a cap on the move, not on the cycle budget: a mark crossed late in a cycle would leave a car with no points for its
  last moves.
- One table for every compound: a softer tire gets there sooner, which is its price already.

### Bends and tires (#297)

The rule and the table are in [`bend-wear`](features.md#bend-wear). `bendFactors` reads the angle between the way into a
cell and the way out of it, in the cell's own lane.

- The angle is squared because the side force in a bend is what wears a tire, and it grows faster than the bend. At a
  constant speed a tight bend and a wide one with the same total angle do not cost the same: the small oval's is worse.
- The angle is rounded to 0.1 degree, so a browser and the server price a cell alike.
- A route carries the sum of its cells' factors. It settles only a tie in price: it never makes a cell cheaper or dearer in
  points.
- Before it, each lane had one tire factor (#268), fitted so that the outside paid back most of its extra length. Real
  tires do not work that way, and the outside then was a place to save tires. It is now a place to pass and to use the
  slipstream.

### Corners (#267)

A race option; the rule is in [`corners`](features.md#corners). The corners are found from the track's own shape (`cornersOf`: the runs
of lane-1 cells that wear the tires at least x2), so a track needs no tag. The extra wear is per lap position past the
corner's last cell, so lanes are alike. It is added to `tireCost` before rounding; the route search does not see it, as
every route to one cell runs through the same corner.

### Play order (#138)

See [`leader-first`](features.md#leader-first). `nextTurn` sorts only when `turn.index` comes back to 0.

### Push (#271)

A race option; the rule is in [`push`](features.md#push). `pushTargets` (`push_system.ts`) runs the route search again
with the cap raised by 2 and keeps the main-lane cells over the cap. A lock-up lands 3 cells back along `movePath`.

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
- The exit leads to lane 1; lane adjacency is not enforced for the pit exit.
- `next` holds the diagonals: a driving cell leads to the next one and to the box one ahead of it, a box to the driving
  cell in front of the next box.
- The driving lane is `5 k + 1` steps long, so the steps in and the steps out always take the same number of turns together. The
  cells of lane 1 a car joins on (`PIT_JOIN_PRICES`) do not count in it: they come on top.
- `zoneIndex` is that of the nearest lane-1 cell, so two pit cells can share one.

## Options

`computeValidTargets` takes four values, all set by `computeTargets` from the car:

- `box` (the car's number), for the pit lane;
- `drafted` and `slingshotReady`, both from `Car.draftTurns`;
- `slingshotCell`: nothing lowers the cap of the car's compound, so its slingshot gives a cell.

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

**The price of a slingshot (#345).** Into the next lane it is the price of the route minus `SLINGSHOT_POINTS` (2), at least 1.
The route search runs 2 points past the limit, so that a cell whose full price is out of reach is found. A car slowed by its
tires or tank, and a move out and back into its own lane, save 1 point when the route has a surcharge, else none.

`Car.slingshots` counts the slingshots a car has played. It is a counter so that a page can tell from two states that one
just happened, for the toast and the online feed line.
