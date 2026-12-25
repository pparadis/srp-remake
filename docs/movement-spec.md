# Movement Spec (v0)

This doc summarizes the current movement rules implemented in `src/game/systems/movement_system.ts`.
The turn flow around them (validate, apply, pit penalty, laps, winner) lives in `src/game/race/race_engine.ts`
and is shared by single-player and the multiplayer server.

## Core Model

- Track movement uses the directed graph defined by each cell’s `next[]`.
- Valid targets are computed with BFS from the car’s current cell.
- `forwardIndex` is **not** used for movement; it is for ordering/progress only. Movement compares cells by **lap
  position** (`lapPos`/`lapAhead` in `track_index.ts`: the cell's `pos` projected onto the lane-1 line, not rounded), so
  two cells of one lane never tie and side-by-side cells read level (#114).

## Step Budget

- The active car has a max step budget (based on tires/fuel and remaining move budget). The cycle budget is the
  compound's (hard 36, medium 39, soft 42), +1 for Low wing, -1 for High wing, -1 while the car is heavy
  (`cycleBudget`; see "Resources on rules v3").
- If the car starts in the pit lane (lane 0), the max steps are forced to `1`.
- Move spend is based on traveled distance, with a price for every lane change between main lanes (see "Price of a lane change").
- Pit-lane movement spend remains `1`.

## Price of a lane change

Every lane change between main lanes costs +1 move point on top of the forward cells. A sideways change pays it as the
extra cell it walks; a diagonal change pays it as a `+1` surcharge.

- A lane change is **diagonal** when it gains at least `DIAGONAL_MIN_GAIN` (0.5) of lap position, sideways otherwise.
  On the straights a change gains 0 or 1; through the bends the outer lanes' extra cells give anything in between.
- `price = cells walked + diagonal changes` (`searchRoutes`). One diagonal change costs `+1`, out and back `+2`, a
  zig-zag of three `+3`. Moves into or out of the pit lane are no lane change.
- The search is by price, not by steps: `searchRoutes` walks (cell, diagonal changes) states and keeps, per cell, the
  cheapest route (price, then fewest steps). Tire and fuel are charged on the cells walked on that route
  (`TargetInfo.distance`), not on the lane-change points. The move cap applies to the price (the compound's: 8, or 9 on
  soft tires; see "Resources on rules v3").
- `TargetInfo.laneChanges` is set only when the route changes lane 2 or more times; the hover tooltip then says
  "(N lane changes)".

One real route on the bend, drawn as on the board: two sideways changes paid by their cells (straight across), one
diagonal change paid by its surcharge. Zone numbers differ per lane, so a sideways neighbour can carry another zone number.
(Until #114 the price read `forwardIndex`, and this route cost one point under the rule, #100.)

![One route on the bend: its cells, its lane changes and its price](img/lane-change-pricing.svg)

## Costs

- Each valid target includes computed tire and fuel costs based on:
  - Distance traveled.
  - Lane factors (lane 1 wears the tire most and lane 3 least; fuel is the same per cell in every lane).
  - Car setup: Low wing x1.6 tire / x1.05 fuel, High x0.8 / x0.9 (see `docs/strategy-and-feel.md`).
    The tire pressures cost nothing since v3 (#163: 32 was always the best, so the choice had no trade-off), and the
    setup menu has no pressure row.
- Costs are rounded to 0.1 (below).
- The pictures in this doc show car 1 on soft tires (a cap of 9 points a move): the cells, routes and prices do not
  depend on the compound, only the cap and the wear do. Rules v1 and v2 (retired, #254) and their pictures are at the
  tag `retired-v1-v2`.

### Resources on rules v3 (#148)

A race plays one rules version (`RaceState.rulesVersion`, default **v6**; v3 and v4 stay selectable in solo; v1 and v2 were retired in #254, and v5 was the draft of v6, #311).
v3 changes only the resource rules (`src/game/systems/resource_system.ts`, the one copy of the math); next[], routes,
prices, squeeze and the tow are those of the retired v2. The numbers are in `constants.ts`; the sizes below follow the race length.

- **Capacity follows the race.** `capacityCells = min(raceLaps, STINT_LAPS) * spineLen` (`STINT_LAPS` 6, 28 cells a
  lap in lane 1). A full tank (100) covers `capacityCells * FUEL_MARGIN` (1.1) at the normal pace of 8 points a move,
  so `fuelPerCell = 100 / (capacityCells * 1.1)`: about 0.65 on 5 laps. A tire set lasts `capacityCells * tireLife`.
  From 8 laps the tank covers 6 laps, so a stop is planned; at 6 laps or fewer the bots do not stop.
- **Three compounds** (`COMPOUND_TABLE`):

  | compound | cap per move | cycle budget (Medium wing) | `tireLife` |
  | -------- | ------------ | -------------------------- | ---------- |
  | hard     | 8            | 36 (7, 7, 7, 7, 8)         | 1.4        |
  | medium   | 8            | 39                         | 1.0        |
  | soft     | 9            | 42                         | 0.95       |

  The wing keeps its +1 (Low) / -1 (High) on the budget and its wear factors; the budget is clamped to `cap * 5`. A car
  with no tire or no fuel left is capped at 4, as before.

- **The size of a move is a resource decision.** Wear is keyed by the move points a move spends (the number the target
  shows, so a slingshot that drops a point also burns less): 7 or less is conservative (fuel x0.85, tire x0.9), 8 is
  normal, 9 is high consumption (fuel x1.2, tire x1.1). The cost of a move is
  `cells * rate * size factor * wing * lane * tow`, rounded to 0.1 (whole numbers would swallow a 15% factor;
  the HUD shows whole percents). The tow stays fuel x0.8 and tire x0.9, so it is how a car gets home with margin.

![The size of a move: 7, 8 and 9 points on a straight, with the fuel and tire each burns](img/move-size.svg)

- **Fuel load and weight.** `CarSetup.fuelLoad`: a multiple of 5 from `FUEL_LOAD_MIN` (40) to 100, missing = 100. The grid
  `setup` action sets `car.fuel = fuelLoad`. While `car.fuel > HEAVY_FUEL` (70) the cycle budget is 1 lower, so a full
  tank is heavy for about the first quarter of a 5-lap race. A stop fits fresh tires and refuels to
  `max(car.fuel, fuelLoad)`: it does not shorten the stop, and a small load tops up less.
- **Defaults.** A human who never opens Setup (and the AFK autopilot) gets medium tires, Medium wing and
  `recommendedFuel(race)`, the fuel a race of 8s needs rounded up to 5. The bots pick their setup with `bestSetup`.
- **Frozen.** v3 is replayed by `src/game/rules/golden/v3.json` (tag `rules-v3`), v4 by `golden/v4.json` (tag `rules-v4`), v6 by
  `golden/v6.json` (tag `rules-v6`).

### Lanes as a trade-off on rules v6 (#268)

On v3 and v4 the lane factors are fixed (tire 1.05 / 1.00 / 0.98, fuel 0.98 / 1.00 / 1.03), so lane 3 costs more of
both for nothing: it is 4 cells a lap longer on `oval16_3lanes` and 76% of the landings are in lane 1. **v6**
(`laneTradeOff` in `MovementRules`, `src/game/systems/lane_trade_off.ts`) makes the inside hard on tires and the
outside easy on them, from the lane lengths of the track (`TrackIndex.laneLength`):

`tire(L) = LANE_TIRE_INNER * (1 - LANE_PAYBACK * e(L)) * len(1) / len(L)`, with `e(L) = (len(L) - len(1)) / len(1)`,
`LANE_TIRE_INNER = 1.05` and `LANE_PAYBACK = 0.8` (`constants.ts`).

| Track           | Lane lengths | Tire per cell, lane 1 / 2 / 3 | A lap in lane 3 against lane 1       |
| --------------- | ------------ | ----------------------------- | ------------------------------------ |
| `oval16_3lanes` | 28 / 30 / 32 | 1.05 / 0.92 / 0.81            | 11.4% less tire for 14.3% more cells |
| `oval32_3lanes` | 56 / 58 / 60 | 1.05 / 0.98 / 0.92            | 5.7% less tire for 7.1% more cells   |

- **Fuel is 1.0 per cell in every lane**: the outside already burns more by its length (+14% a lap on the small oval)
  against the tank's 10% margin (`FUEL_MARGIN`), so a car cannot spend every lap outside. The outside trades tire for
  fuel and time.
- Unchanged: the factor is the target lane's and covers the whole move (as in `computeCosts`), the prices and routes,
  the tow, the squeeze and the pit lane (factor 1). The factors multiply the rest:
  `cells * rate(compound) * size * wing * lane * tow`, rounded to 0.1.
- The free lane change of a slingshot into lane 3 is the one way to take the outside factor without paying its +1:
  `tools/rules_compare.ts` prints how many lane-3 entries come from one (about 14% of them on the small oval).
- On tires alone a fresh medium at 8-point moves lasts about 4.8 laps of a 5-lap race in lane 1 and 5.4 in lane 3;
  with the fuel the outside burns, neither extreme finishes by itself. `docs/strategy-and-feel.md` has how the HUD says it.
- The value of `LANE_TIRE_INNER` was settled at 1.05 (the lane-1 value of v3 and v4) rather than 1.10: at 1.10 a
  medium needs about 73% of its laps outside to finish 5 laps and overruns the fuel margin; at 1.05 about 35%.

### Play order on rules v4 (#138)

On v3 the play order is the grid order for the whole race (`turnOrderOf`, pole sitter first). **v4** re-sorts
it at the start of every round, when `turn.index` wraps to 0 (`nextTurn` in `race_engine.ts`): `lapCount`, then
`rankPosition`, leader first; a tie keeps the previous order. It happens only there, so the order is fixed inside a
round, a car that overtakes keeps its slot until the next round, and a car serving a pit penalty still passes its
turn. The point is the boxed-in car (#137): a car ahead plays before the car behind it, so it has moved out of the way
by the time the car behind plays. The cost is that a leader never has a car to chase that has yet to move, and a car
may still be limited at its destination (a racing thing). The server is the authority: it sends `turnOrder` in the
race state and the client takes it from there (a server that does not send it plays the seed's grid order). The HUD
(`toPlay` in the snapshot) says "you play next / in N" in the banner and dims the standings rows of the cars that have
already played this round. v6 keeps this order. v4 is frozen, with a golden file (the movement, draft and resource
code is v3's, so only the turn loop differs, plus pit lane passing, #249).

## Lane Change Rules

- You may only target a lane that is the same or adjacent to your start lane.
- Pit lane (lane 0) is special and handled by pit rules below.
- A lane-change target must advance forward progress: it is at least `DIAGONAL_MIN_GAIN` ahead by lap position, and
  never in the start's own zone (a car only moves forward, straight or diagonally, #108), except for `PIT_ENTRY`. The route to a target may still walk sideways cells on the way (going round a car): each is a cell
  walked and pays its lane change (see "Price of a lane change").

## Occupancy

- A target cell is invalid if it is occupied.
- A main-lane target is legal when a route over free cells reaches it within the move cap (#102). Its price, cells
  walked, tire and fuel are that route's (see "Price of a lane change"); nothing else gates it. There is no cap on how
  many cars a move may pass: a car in the way is an obstacle the route goes round, and going round is paid for by the
  lane changes it needs (a pass and return is out and back, `+2`; weaving round two cars costs the same).
  - Same-lane target beyond a car: legal only when a route goes round the car (through an adjacent lane, or two).
  - Lane change into a lane with cars: legal past them when a free route reaches the target within the cap.
  - Adjacent lanes only for the target (a move changes at most one lane net); the route itself may use any lane.
- Cars are real obstacles, and the car ahead picks its cells first: sometimes you win, sometimes you lose the gap.
- Occupied cells are not traversable during target search (except the start cell).

Which cells the engine offers around other cars: the move points on a free cell, or a cross when it is not offered.

![Cars in the way: a lane change may pass any number of cars; a pack in the next lane is passed by the free lane within the budget; a full row cannot be passed](img/blockers.svg)

Pass and return, one real route: out through the adjacent lane, past the car, and back. Out and back is two lane changes, so the route costs two points more than its forward cells.

![Pass and return: round a car through one adjacent lane, and back](img/pass-and-return.svg)

## Squeeze (boxed in)

Only when an ACTIVE car has no normal target on a main lane, `computeTargets` (raceEngine) adds squeeze targets from
`computeSqueezeTargets`. A pit entry alone does not count: it stays offered next to the squeeze, so a boxed-in car is
never forced into the pit (#137). When any main-lane target exists, squeeze is never offered.

- BFS over `next[]` up to `maxSteps` ignores occupancy for traversal, but the target cell must be free.
- Main lanes only (never PIT_ENTRY, pit lane or PIT_BOX), at most 1 lane change, at least `DIAGONAL_MIN_GAIN` ahead by lap position and a later zone than the start (no backwards or pure sideways).
- `passed` = occupied main-lane cells in the start lane or the target lane (a lane counts once) that stand ahead of the
  start and behind the target by **lap position** (`lapAhead` in `track_index.ts`). A squeeze target must have
  `passed >= 1`. Lap position, not `forwardIndex`: it compares cars in two lanes, and the outer lanes' `forwardIndex`
  repeats on the bends, so a car one cell ahead could read as level (#113, #114).
- `moveSpend = cells walked + diagonal changes (priced as a route) + SQUEEZE_SURCHARGE_PER_CAR (2) * passed`, and must be `<= maxSteps`
  (remaining cycle budget / 9 cap). Tire and fuel costs stay the normal distance-based costs.
- `TargetInfo.squeezePassed` is set only for squeeze targets. Skip is legal only when there are no targets at all.

Example: car on `Z06_L2_00`, cars on `Z07_L1_00`, `Z07_L2_00` and `Z07_L3_00`. No normal target exists. Squeeze to
`Z08_L2_00`: distance 2, passes 1 car, move 2 + 2 = 4. To `Z08_L3_00`: distance 2, a diagonal change, passes 2 cars,
move 2 + 1 + 4 = 7. To `Z08_L1_00`: distance 3 (its lane change is sideways, paid by the cell), passes 2 cars, move
3 + 4 = 7.

The same on the inner lane, drawn from the engine (a car in your lane and one in the next): each free cell shows its price.

![Squeeze: a car in your lane and one in the next just ahead; the prices of the cells beyond, and what two of them are made of](img/squeeze.svg)

### Pit exit squeeze

A car starting on the cell tagged `PIT_EXIT` (only that cell; cars blocked inside the pit lane keep queueing single
file) with no normal target (the exit connection is occupied) also gets squeeze targets:

- Along lane 1 only (the exit connects to lane 1; no lane change), at most 3 cells from the start, never back into the pit lane, target cell free.
- `passed` = occupied cells on that path between the start and the target (pit-lane `forwardIndex` is on its own scale, so deltas are not used).
- `moveSpend = distance + 2 * passed` (a pit exit has no lane-change surcharge), `<= maxSteps`. Lap counting is unchanged and pit state resets exactly as after a normal exit.
- The HUD banner reads "Pit exit blocked - squeeze out (+2 points per car)".

Example: car on `Z06_L0_00`, another on `Z07_L1_00`. No normal target. `Z08_L1_00`: distance 2, passes 1, move 4.
`Z09_L1_00`: distance 3, passes 1, move 5. With `Z08_L1_00` also taken only `Z09_L1_00` remains: passes 2, move 7.

![Pit exit squeeze: one car on the exit's lane-1 cell, then two cars in a row](img/pit-exit-squeeze.svg)

## Pit Rules

- You may only enter pit via a `PIT_ENTRY` cell, and only from lane 1.
- Pit entry is only allowed at distance 1 (no multi-zone jumps into pit).
- The pit entry ends the move (v6, #329): a route on the track never runs along the pit lane and back onto lane 1. On v3
  and v4 it could, past a car on lane 1 (`pitDriveThrough` in `MovementRules`, kept so their races replay).
- Once in pit lane, movement is constrained by the pit chain and `maxSteps = 1` **except**:
  - If you are adjacent to a `PIT_BOX`, you may target **any** `PIT_BOX` ahead (future‑proof for longer pit lanes).
- **Pit lane passing (from v4, #249):** a car in the pit lane passes the cars in front of it, so one stopped car cannot
  freeze the queue (and the entry) behind it. It may take the **first free pit-lane cell ahead**, however many cars
  stand between, and the jump to a box applies when the next cell is a box, free or taken. Such a move costs 1 move
  point like any pit-lane move and wears by the cells walked. The entry from lane 1 is unchanged.
- `PIT_BOX` targets can be disallowed by options (and are disallowed after a pit stop has been serviced).
- A stop costs the car its next turn, served in the box.
- **Pit exit skip:** once that turn is served, a car still on a pit box is also offered the pit lane cell just past the
  last box, if it is free. It is that car's way past a box it may no longer target.

Entry, drawn from the engine: only from lane 1, only one zone before the entry cell.

![Pit entry: from lane 1 yes; from lane 2 and from two zones away, no](img/pit-entry.svg)

In the pit lane, drawn from the engine: one step, the jump to a box from next to a box, and the exit onto lane 1.

![Pit lane: one step; any box ahead from next to a box; the exit onto lane 1](img/pit-lane.svg)

From v4 on, passing in the pit lane (#249), drawn from the engine:

![Pit lane passing: a free box past a taken one; the first free cell past the cars in front](img/pit-lane-passing.svg)

## Options

- `allowPitExitSkip`: allows a computed pit-exit target when starting from a pit box.
- `disallowPitBoxTargets`: removes `PIT_BOX` cells from valid targets.

## Laps

Crossing the start line completes a lap, in any lane, whatever the move distance. Cars behind the line at the start
have `lapCount` -1, so their first crossing only starts lap 1. The race is won by the first car to reach `raceLaps`
completed laps (see AGENTS.md "Lap Counting").

- Main lanes: a `forwardIndex` wrap between two non-pit cells.
- Pit lane: the line crosses it at the cell tagged `PIT_LINE`. On `oval16_3lanes` the pit lane runs
  `Z28_L0_00` (`PIT_ENTRY`, pit `forwardIndex` 0, before the line) -> `Z01_L0_00` (`PIT_LINE`, directly under the
  `START_FINISH` cell `Z01_L1_00`) -> `Z02_L0_00`, `Z03_L0_00` (`PIT_BOX`) -> `Z04_L0_00`, `Z05_L0_00` -> `Z06_L0_00`
  (`PIT_EXIT`) -> `Z07_L1_00` (lane 1, `forwardIndex` 6). A pit-lane move credits one lap when it starts at a cell
  before `PIT_LINE` and lands on or beyond it (pit `forwardIndex` rises along the pit lane, so a jump to a box over
  the line would count too; on this track only `Z28_L0_00 -> Z01_L0_00` can happen, as a box is only offered from
  `Z01_L0_00`). Not credited: `Z27_L1_00 -> Z28_L0_00` (the entry itself is before the line), anything from
  `Z01_L0_00` onward, and the pit exit onto lane 1 (landing on `forwardIndex` 6 is not a wrap). A whole stop
  therefore credits exactly the lap an on-track car gets over the same stretch, and a stop only costs the lost
  turn and the one-step pit lane.
- A pit-lane crossing can finish the race: the car that completes `raceLaps` first wins, whichever lane it crossed in.

Where a lap is counted, drawn from the engine (each panel plays its moves with `applyAction`):

![Laps: the start line in a main lane, in lane 2, behind the line at the start, in the pit lane, a whole stop, and the pit exit](img/laps.svg)

- Ranking and gaps: cars on a main lane are ranked by lap position (`rankPosition`, not rounded: neighbours on an outer
  lane share a `forwardIndex` but not a place, #114), and the gap is that difference in whole cells. Pit cells carry
  their own `forwardIndex` scale, so they are ranked by the lane-1 cell of the same zone (`trackFwd`): the entry (zone 28) stands beside lane-1 `forwardIndex` 27, `PIT_LINE` beside 0, the boxes beside
  1 and 2. A car at the pit entry has not crossed yet and ranks behind one just past the line; once it lands on
  `PIT_LINE` it ranks like a car that crossed on track.

### Why: F1

In F1 the Line extends across the pit lane: a car that crosses it in the pit lane completes the lap, and the
classification is by number of complete laps, then by the order in which the cars crossed the Line (2026 Sporting
Regulations, B2.5.5, as quoted by secondary sources). The reference case is the 1998 British Grand Prix at
Silverstone: Schumacher took his stop-go penalty in the pit lane, crossed the Line there and the win stood. The game
copies the lap rule only; there are no penalties. (In F1, late penalties are converted to race-time penalties so
nothing is served after the line.)

## Notes

- Movement targets are computed independently each turn.
- Any change to rules should include a unit test in `src/game/systems/movement_system.test.ts`.

## Drafting (slipstream, issues #55 and #98)

A car is **tucked in** when it is in a main lane and another car (any owner) stands in the **same lane**, 1 to
`DRAFT_RANGE` (2) cells directly ahead, counted in cells along that lane (wrapping at the lane's own length: 28, 30 or
32 cells), not by `forwardIndex`, which repeats on the outer lanes' bends (#113, #114). Adjacent lanes and the pit lane
(entry and exit included) never count. `draftAhead` in `src/game/systems/draft_system.ts` is the only definition.

**When it is judged: at the end of the car's move, not at the start of its turn.** Every car has moved about 8 cells
between the end of one move and the start of the next turn, so a leader is never within 2 cells then (measured: 0 of
498 turns in solo races; #98). A move that ENDS tucked in puts the car in the tow for its next move, whatever the leader
does in between.

- **`Car.draftTurns`:** moves in a row that ended tucked in. After each `move` in `applyAction`: `draftTurns + 1` when
  the car ends it tucked in, else 0 (a move that ends elsewhere, a skip or a pit stop resets it). A grid `setup` is not a
  move. It starts at 0. So: a move that ends tucked in (1), the next move is discounted; ending tucked in again (2)
  opens the slingshot for the move after.
- **Wear:** a move that starts with `draftTurns >= 1` costs `DRAFT_FUEL_FACTOR` (0.8) of the fuel and
  `DRAFT_TIRE_FACTOR` (0.9) of the tire, applied in `computeCosts` with the other factors and rounded once. On the plain
  setup (hard, Medium wing) the tire discount rounds away on every move length; the fuel discount shows (1 point) on 4,
  6, 8 and 9 cell moves. `TargetInfo.drafted` marks the targets of such a move; the pit lane never gets it.
- **Slingshot:** with `draftTurns >= DRAFT_SLINGSHOT_TURNS` (2) a route with a lane change pays no +1 lane-change
  surcharge (`TargetInfo.slingshot`). The pass rules (one blocker, go-round) and the squeeze surcharge are unchanged:
  only the price drops. `TargetInfo.slingshotOnly` marks a slingshot that would be out of reach with the surcharge.
- **`Car.slingshots`:** the slingshot moves a car has played (the engine counts them in `applyAction`). It is a
  counter so a client can tell from two states that one just landed (the toast and the online feed line).
- **Which moves keep the tow:** a target whose cell is 1-2 behind a car in its lane (`RaceSession.endsTucked`), the cars
  where they stand now. The board marks them with a blue dashed ring and the tooltip says so.
- No lobby setting: always on. The engine computes it (`computeTargets`, `applyAction`), so solo and the server agree.
  The bots get it too: they end about 60% of their moves tucked in (the benchmark gate is in `docs/bot-system.md`).

Where you are tucked in, and what a run of 0, 1 and 2 moves ended tucked in buys on the next move, drawn from the engine:

![Drafting: the cells where a car is tucked in behind the one ahead, the same on the outer lane's bend, and the tow discount and the slingshot](img/drafting.svg)
