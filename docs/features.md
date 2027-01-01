# Race rule features

Every rule of a race, one entry each: what the player sees, the exact rule, why it exists, what it touches, where it
lives and what guards it. This page is the reference for the rules. There is one set of rules for every race, plus a few named options a player
switches on for a race, off by default; there are no versions of one rule.

**Race options** (the entry of each says it is one): [`corners`](#corners), [`push`](#push). To add one: its name and text in
`src/game/rules/race_options.ts` (that gives the switch, the lobby setting, the championship, the log and the recap),
then read `state.options` where its rule applies, with an entry here, a tagged test and a `feature_reach` line with it on.

- How the engine computes the moves, and the measurements behind some numbers: [movement-spec.md](movement-spec.md).
- How the bots decide: [bot-system.md](bot-system.md). The race screen: [strategy-and-feel.md](strategy-and-feel.md).
- Not here: championships, bot levels, lobbies, replays. They use these rules and change none of them.

## Overview

| Feature                                         | In one line                                                                               |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Moving**                                      |                                                                                           |
| [`route-search`](#route-search)                 | You may go to any free cell that a route round the other cars reaches.                    |
| [`lane-change-price`](#lane-change-price)       | A move costs one point per cell, and changing lane costs one more.                        |
| [`one-lane-a-move`](#one-lane-a-move)           | A move ends in your lane or the one next to it.                                           |
| [`no-sideways-change`](#no-sideways-change)     | A lane change must also take you forward.                                                 |
| [`move-budget`](#move-budget)                   | Five turns share one budget of 34 to 43 points.                                           |
| [`squeeze`](#squeeze)                           | You may push straight past a car ahead in your lane, for 7% tire per car.                 |
| [`pit-exit-squeeze`](#pit-exit-squeeze)         | A car blocked at the pit exit may push out the same way, up to 3 cells.                   |
| [`skip-only-when-stuck`](#skip-only-when-stuck) | You may skip a turn only when you have no move, or only pushes or the pit entry.          |
| **Slipstream**                                  |                                                                                           |
| [`drafting`](#drafting)                         | End a move 1 or 2 cells behind a car and your next move wears less.                       |
| [`slingshot`](#slingshot)                       | After two such moves in a row, one lane change is free and goes a cell further.           |
| **The pit lane**                                |                                                                                           |
| [`pit-entry`](#pit-entry)                       | You come in from the inside lane, one cell before the entry, and stop there for the turn. |
| [`pit-lane`](#pit-lane)                         | In the pit lane you drive up to 5 cells a turn.                                           |
| [`pit-lane-blocked`](#pit-lane-blocked)         | You never drive through a car in the pit lane: you queue, or wait in your box.            |
| [`own-pit-box`](#own-pit-box)                   | Your pit box is your car's number, and nobody else may use it.                            |
| [`pit-join`](#pit-join)                         | Leaving the pits, you carry on up to 3 cells onto the track, at a rising price.           |
| [`equal-pit-stop`](#equal-pit-stop)             | With a clear pit lane, a stop takes the same turns from every box.                        |
| [`pit-stop`](#pit-stop)                         | A stop gives new tires, fuel and a new setup, and costs your next turn.                   |
| [`no-second-stop`](#no-second-stop)             | One stop each time you come in.                                                           |
| **The race**                                    |                                                                                           |
| [`race-size`](#race-size)                       | 1 to 11 cars and 1 to 50 laps.                                                            |
| [`seeded-grid`](#seeded-grid)                   | The start order is drawn at random for each race.                                         |
| [`leader-first`](#leader-first)                 | Each round, the car in the lead plays first.                                              |
| [`lap-counting`](#lap-counting)                 | A lap counts when you cross the line, in any lane, the pit lane too.                      |
| [`standings`](#standings)                       | Most laps first, then furthest round the lap.                                             |
| [`finish`](#finish)                             | The first car to complete the laps wins, and the race ends at once.                       |
| [`autopilot`](#autopilot)                       | Online, the server plays the turn of a player who runs out of time.                       |
| **Car and wear**                                |                                                                                           |
| [`grid-setup`](#grid-setup)                     | Choose tires, fuel and wing for free before your first turn.                              |
| [`compounds`](#compounds)                       | Hard lasts, soft is fast, medium is between.                                              |
| [`fuel-load`](#fuel-load)                       | Start with 40 to 100% fuel; a stop fills up to that load.                                 |
| [`heavy-tank`](#heavy-tank)                     | Above 70% fuel you have one point less to spend.                                          |
| [`wing`](#wing)                                 | A low wing gives a point and wears more, a high wing the opposite.                        |
| [`wear-per-cell`](#wear-per-cell)               | A cell costs the same tires and fuel on every track, at every race length.                |
| [`wear-by-move-size`](#wear-by-move-size)       | Small moves wear less per cell, big ones more.                                            |
| [`bend-wear`](#bend-wear)                       | Bends wear the tires, the tighter the more.                                               |
| [`corners`](#corners)                           | Option: running through a whole bend in one move wears extra tire.                        |
| [`push`](#push)                                 | Option: go 1 or 2 points over your limit, at the risk of locking up.                      |
| [`worn-tires`](#worn-tires)                     | Below 25, 17 and 10% tire a move costs at most 7, 6 and 5 points.                         |
| [`worn-out`](#worn-out)                         | With no tires or no fuel left you move at most 4 points.                                  |

## How to read an entry

Each entry is named by its id and has the same eight parts: **You see**, **The rule**, **Why**, **Works with**,
**In the code**, **Tests**, **Gaps and plans**, **When you change it**. The guarding tests carry the id in their title,
so `git grep '\[drafting\]'` finds them.

Words used below:

- **Lanes**: 1 is the inside, 2 the middle, 3 the outside, 0 the pit lane. A lap is 28 / 30 / 32 cells in lanes 1 / 2 /
  3 on the small oval (`oval16_3lanes`), and 56 / 58 / 60 on the big one (`oval32_3lanes`).
- **Points**: what a move costs. **Cap**: the most points one move may cost. **Budget**: the points five turns share.
- **Round**: every car's turn, once. **Lap position**: how far round the lap a cell is, on one scale for all lanes, so
  that two cars side by side are level.
- **Tire** and **fuel** go from 100 to 0, in percent.
- **Target**: a cell the game offers you this turn.
- **Engine**: the code that applies the rules. **HUD**: the panels and messages on screen. **Server**: the computer that
  runs an online race.
- **Golden file**: a saved list of positions and their results, so a change of rule by accident is caught.
- **Known gap**: a test that records something we want and do not have yet.
- **Older than the issue list**: the rule was there before we wrote issues, so no record says why.

True for every rule, so not repeated in each entry:

- `computeTargets` (`race_engine.ts`) lists a car's legal moves, and `applyAction` plays one. Solo and the server run
  this same code. The server refuses anything `computeTargets` did not offer, whatever the page sends.
- Bots choose among the same targets as a player and pay the same price. "Bots" says only what they do with the rule.
- On screen a target is a marker with its price (a white circle for an ordinary move). Pointing at it (or tapping it) shows the price and the tire and fuel left.

## How to change a rule

The steps are in `AGENTS.md`, "Changing a rule": the live code and its tests, a new rules id, the golden file, this page,
and a comparison with `main`. For this page:

1. Edit the entry, all eight parts, and its line in the overview. A new rule gets a new entry and a new id.
2. Put `[id]` in the title of the tests that guard it. If the player can see its effect, a `feature_reach*.test.ts`
   file checks that it comes up in real races.
3. Read the entries under **Works with**: they are what your change can break. Do the entry's own **When you change it**.
4. Look at the diagram, and regenerate it if the rule moved (`npm run gen:diagrams`).
5. Add a dated line to the [history](#history).

`tools/features.test.ts` fails when an entry misses a part, when the overview, the entries and the test tags disagree,
and when a link, a picture or a file named here does not exist. It cannot tell whether the text is true: check it
against the code.

## Moving

### `route-search`

**You see.** Every free cell you can reach is offered. Cars are obstacles: the move drives round them.

**The rule.**

- You may go to a free cell when a route over free cells leads there and its price fits your cap and what is left of
  your [budget](#move-budget).
- When several routes lead there, you pay the cheapest one, and wear tires and fuel for the cells it drives. At the same
  price it is the one that wears the tires least.
- There is no limit on the number of cars passed. The route may use any lane, even two lanes away.
- You never drive through a car, except in a [squeeze](#squeeze).
- Example: one car is just ahead, in your lane. You can reach the cells beyond it by going out and back, for 2 points
  more than the cells. If cars fill all three lanes side by side, only a push past the car in your lane goes beyond them.

![Cars in the way: a lane change may pass any number of cars; a pack in the next lane is passed by the free lane within the budget; a full row leaves only the push](img/blockers.svg)

![Pass and return: round a car through one adjacent lane, and back](img/pass-and-return.svg)

**Why.** Passing is racing, and it is already paid for by the lane changes. Older limits on the number of cars passed
hid cells that were plainly free. #35, #102

**Works with.** [`lane-change-price`](#lane-change-price) prices the route, [`one-lane-a-move`](#one-lane-a-move) and
[`no-sideways-change`](#no-sideways-change) limit where it may end, [`pit-entry`](#pit-entry) ends it at the pits.

**In the code.** `searchRoutes` and `computeValidTargets` (`movement_system.ts`); the details are in
[Occupancy](movement-spec.md#occupancy). HUD: the preview line is the priced route (`routeCells`, `movePath`).

**Tests.** `movement_system.test.ts` and `pass_and_return.test.ts`: cars block, a route goes round one car or several, a
wall of cars stops it.

**Gaps and plans.** None known.

**When you change it.** This search runs for every bot decision, many times for a Hard bot: check the decision time in
`bot_levels.test.ts`. Keep `movePath` in step, or the drawn path is not the one that was paid.

### `lane-change-price`

**You see.** Going straight costs one point per cell. A lane change costs one more point, and going out and back two
more. When a move changes lane twice or more, its card says "(2 lane changes)".

**The rule.**

- Price = cells driven + 1 for each **diagonal** lane change.
- A lane change is diagonal when that step gains at least 0.5 of lap position (`DIAGONAL_MIN_GAIN`). Below that it is a
  step to the side: it has no surcharge, because it already costs its own cell.
- Tires and fuel wear for the cells driven, not for the surcharge.
- Example, from the start line in lane 1 with 8 points: 8 cells ahead in lane 1, or 7 cells ahead in lane 2.

![One route on the bend: its cells, its lane changes and its price](img/lane-change-pricing.svg)

**Why.** Weaving must cost something, and every lane change the same, on a straight or in a bend. #35, #100, #114

**Works with.** [`slingshot`](#slingshot) makes one change free, a step to the side too, and gives a cell. [`wear-by-move-size`](#wear-by-move-size) reads the
price, not the cells. A [`squeeze`](#squeeze) has no surcharge: it stays in its lane.

**In the code.** `routeGraphOf` marks the diagonal steps and `searchRoutes` adds them up (`movement_system.ts`);
`DIAGONAL_MIN_GAIN` and `lapAhead` are in `track_index.ts`. Bots: no special term, a dearer move is worth less. HUD:
`TargetInfo.moveSpend` and `TargetInfo.laneChanges`.

**Tests.** `pass_and_return.test.ts`: one change +1, out and back +2, wear on the cells driven.

**Gaps and plans.** On the small oval many lane changes on the straights are drawn as a step to the side, then forward.
The price is the same, but the car drives one cell more, so it wears one cell more than on the big oval. The new pit
lane (#332) redraws this track.

**When you change it.** Look at the `lane-change-pricing` diagram: it compares this rule with the engine. Every price on
the board changes, so run the bot benchmark.

### `one-lane-a-move`

**You see.** From the inside you are offered lanes 1 and 2, from the middle all three, from the outside lanes 2 and 3.

**The rule.**

- A move ends in the lane it started in, or in a lane next to it.
- Only the end counts: the route may swing two lanes out to get round a car and come back.
- The pit lane has its own rules: in from lane 1 only ([`pit-entry`](#pit-entry)), out to lane 1 only
  ([`pit-lane`](#pit-lane)).

**Why.** Crossing the whole track takes two moves, so the lane you are in matters. The pit entry shows it: from the
outside you must plan the way in. Older than the issue list.

**Works with.** [`route-search`](#route-search), [`squeeze`](#squeeze) (stays in its lane), [`pit-entry`](#pit-entry).

**In the code.** The lane check in `computeValidTargets` (`movement_system.ts`). Bots: a car
due a stop starts moving inward early (`evaluateNormalTargets`, `bot_system.ts`). HUD: nothing of its own.

**Tests.** `movement_system.test.ts`: no target two lanes away.

**Gaps and plans.** None known.

**When you change it.** Bots that miss their stop were a problem before (#289): read the
"passes missed" numbers that `feature_reach_stops.test.ts` prints.

### `no-sideways-change`

**You see.** The cell beside you in the next lane is never offered. A lane change always takes you forward.

**The rule.**

- A move that ends in another lane must end at least 0.5 further by lap position, **and** in another zone than
  the start. (A cell's zone is its number along its own lane.)
- A route may still pass through a cell to the side on its way.
- The pit entry is the one exception: its zone number is not on the main lanes' scale.

**Why.** Cars go forward, straight or diagonally. In bends the outer lanes have more cells, and a cell beside you could
look like progress. #108, #114

**Works with.** [`lane-change-price`](#lane-change-price) uses the same 0.5.

**In the code.** `computeValidTargets` (`movement_system.ts`), `lapAhead`
(`track_index.ts`). Bots and HUD: nothing of their own.

**Tests.** `movement_system.test.ts`: nothing offered beside the start, on either oval, in a squeeze either.

**Gaps and plans.** None known.

**When you change it.** Test it in the bends and on both ovals. Compare cells by lap position, never by `forwardIndex`,
which repeats in the outer lanes.

### `move-budget`

**You see.** The card shows the points left ("22 / 39") and five small boxes, one per turn. A big move now leaves less
for later.

**The rule.**

- Five turns make a cycle, and the cycle has one budget. A move takes its price from it. After the fifth turn a new
  cycle starts, and points not spent are lost.
- Budget = [tires](#compounds) (hard 36, medium 39, soft 42), +1 with a low [wing](#wing), -1 with a high one, -1 while
  the [tank is heavy](#heavy-tank). It is worked out again every turn, so it moves with the tank and at a stop.
- Every turn uses one of the five, a [skip](#skip-only-when-stuck) and the turn lost at a [stop](#pit-stop) too, for 0
  points. A stop does not start a new cycle.
- Driving in the pit lane uses a turn for 0 points; the way in and the way out cost 1. The free [grid setup](#grid-setup) is not a turn.
- A move may cost at most the smaller of the cap and the points left.
- Example: medium tires, medium wing, 95% fuel. The budget is 39 - 1 = 38. Four moves of 8 leave 6 for the fifth.

**Why.** It makes speed a plan over several turns instead of "always the biggest move". Older than the issue list; the
budget became the car's own in #48 and #148.

**Works with.** [`compounds`](#compounds), [`wing`](#wing), [`heavy-tank`](#heavy-tank), [`worn-out`](#worn-out). A
[`squeeze`](#squeeze) needs 2 points or more.

**In the code.** `recordMove` and `getRemainingBudget` (`move_budget_system.ts`), `cycleBudget`
(`resource_system.ts`), the limit in `computeTargets` (`race_engine.ts`), `MOVE_CYCLE` (`constants.ts`). Bots: Normal
and Hard avoid leaving points they can no longer spend (`evaluateNormalTargets`). HUD: `HudCar.cycle`, `remaining` and
`budget`.

**Tests.** `move_budget_system.test.ts`: five turns, what is left. `pit_lane.test.ts`: the pit lane is free. The budget of each setup is under
[`compounds`](#compounds).

**Gaps and plans.** `MOVE_CYCLE.budget` (40) is an old reference value: no car has it, and no race uses it as a budget.

**When you change it.** A budget over five times the cap is cut down to that (`cycleBudget`). Race length moves with the
budget: check the setup sweep in `bot_levels.test.ts`, and the examples in `strategy-and-feel.md`.

### `squeeze`

**You see.** A car is ahead in your lane, and cells beyond it have a pink arrow. The card says "Push past 1 car
(-7% tire)". When you have no other move the banner says "Boxed in - push past (-7% tire per car) or skip".

**The rule.**

- With a car ahead in your lane, you may drive straight through it to any free cell beyond, in the same lane. It is
  offered next to your normal moves, not only when you are boxed in.
- It costs your car 7% tire for each car you pass, on top of the wear of the cells. No dice. The other car loses nothing.
  A [stop](#pit-stop) repairs it like any tire wear.
- It costs no extra points: one point per cell, within the usual cap and budget.
- A cell that a normal move reaches is always that normal move, even when the way round costs more points. So a push is
  only offered where nothing else gets you.
- With less tire than the push costs you may still do it: the tire goes to 0 and the car is [worn out](#worn-out). An
  already empty tire has nothing more to lose.
- In the [tow](#drafting), the cells wear less as usual, and the 7% stays 7%. The [`slingshot`](#slingshot) has no part in
  it, because a push changes no lane. A push that ends behind another car puts you in its tow.
- Example: a car two cells ahead in your lane, the next lane full. One cell is a normal move. Three cells is a push past
  one car: 3 points, and 7% tire more than the same cells on a free track. If another car follows, the cell beyond both
  costs 14%.

![Push past: a car two cells ahead in your lane and the next lane full; the normal move, the pushes beyond the cars, and what two of them cost](img/squeeze.svg)

**Why.** One useless free cell left a car worse off than none: boxed in it could squeeze past, with one cell it could only
crawl up behind. The first version (#12, #137) was for boxed-in cars alone and cost 2 points per car. Kept on top of the
tire, those points made the push almost never worth offering (0.3 to 0.8 a race against 6 to 9), so the tire is the
whole price. #331

**Works with.** [`route-search`](#route-search) (it comes first), [`drafting`](#drafting),
[`skip-only-when-stuck`](#skip-only-when-stuck), [`worn-out`](#worn-out), [`pit-stop`](#pit-stop).

**In the code.** `computeSqueezeTargets` (`movement_system.ts`), added by `computeTargets` (`race_engine.ts`);
`SQUEEZE_TIRE_PER_CAR` (`constants.ts`); [the walk](movement-spec.md#squeeze-push-past). The code says "squeeze", the
screen says "push past". Bots: Easy counts the tire like any wear, Normal and Hard count the cells it makes them crawl
later (`evaluateNormalTargets`), and the [`autopilot`](#autopilot) pushes only when it has no other move on the track.
HUD: `TargetInfo.squeezePassed`, the arrow marker, "push past 1 car" in the feed.

**Tests.** `movement_system.test.ts` (cells, prices, the tow), `race_engine.test.ts` (the position that started this, next
to a normal move, an empty tire, boxed in, every bot level), `race_session.test.ts`, `hud.test.ts` and
`race_feed.test.ts` (what the player reads), `feature_reach.test.ts` (it comes up by choice on both ovals).

**Gaps and plans.** On the last lap tire is worth little, so a push is cheap there. #297 looks at the tuning.

**When you change it.** Look at the `squeeze` and `blockers` diagrams. Compare the pushes, the cars that ran dry and the
missed pit entries that `feature_reach.test.ts`, `feature_reach_wear.test.ts` and `feature_reach_stops.test.ts` print.

### `pit-exit-squeeze`

**You see.** You are on the last cell of the pit lane and a car stands where you come out. The banner says "Pit exit
blocked - push out (-7% tire per car) or skip".

**The rule.**

- The [push](#squeeze) from the pit exit cell: along lane 1, through the cars, to a free cell at most 3 cells out.
- The points are those of [`pit-join`](#pit-join): 1, 3 or 6 for the first, second and third cell. Each car passed costs
  7% tire.
- Only from the exit cell itself. A move that reaches the exit from further back stops behind the car.
- It counts as a normal exit: no lap, and you may stop again the next time you come in.
- Example: one car on the first cell. Two cells out costs 3 points and 7% tire, three cells 6 points and 7%. With the
  first two cells taken, only the third is left: 6 points and 14%.

![Pit exit push: one car on the exit's lane-1 cell, then two cars in a row](img/pit-exit-squeeze.svg)

**Why.** The exit has a single way out, so one car could hold you there turn after turn while the field went by. #13

**Works with.** [`squeeze`](#squeeze), [`pit-join`](#pit-join), [`no-second-stop`](#no-second-stop).

**In the code.** `computeSqueezeTargets` with `PIT_JOIN_PRICES` (`movement_system.ts`). Bots: as for `squeeze`. HUD:
`HudSnapshot.pitExitBlocked`.

**Tests.** `movement_system.test.ts` and `race_engine.test.ts`: prices, the 3-cell limit, nothing from other pit cells,
the state after the exit.

**Gaps and plans.** It needs a long race with many cars (`feature_reach_traffic.test.ts` checks that it comes up in 25 laps with 11
cars).

**When you change it.** Look at the `pit-exit-squeeze` diagram.

### `skip-only-when-stuck`

**You see.** The Skip button works only when you have no move, or when all you can do is push past a car or go into the
pits. The banner says so: "Boxed in - push past (-7% tire per car) or skip", or "Boxed in - skip, or go into the pits".

**The rule.**

- A skip is refused while the car has a normal move.
- A [push](#squeeze) is no normal move, and on the track neither is the pit entry: a car with nothing else may take one of
  them or skip.
- In the pit lane a car that can go on goes on. The one choice is at a [blocked exit](#pit-exit-squeeze), where it may push
  out or skip. Anywhere else in the pit lane, a car with another right ahead of it has no move, so it skips: that is the wait of [`pit-lane-blocked`](#pit-lane-blocked).
- A skip costs no points, tire or fuel. It uses one of the five turns of the [budget](#move-budget), ends the
  [tow](#drafting) and closes the [grid setup](#grid-setup).
- A stopped car does not skip: the engine passes its turn ([`pit-stop`](#pit-stop)).

**Why.** Nobody may stand still on purpose to block the track or to wait for a better round. Older than the issue list.
A push costs tire and a stop costs many turns, and nobody should be
forced into either. #338, #331

**Works with.** [`squeeze`](#squeeze), [`move-budget`](#move-budget), [`autopilot`](#autopilot) (a player out of time
must be moved, not skipped).

**In the code.** `canSkipTurn` (`race_engine.ts`) decides, for `applyAction` (which answers `moves_available`) and the
button. Bots and the autopilot skip only with no target: they push, or take the pit entry. HUD: `RaceSession.canSkip`
(`race_session.ts`). The feed says "skips (no moves)".

**Tests.** `rules.contract.test.ts` (the server refuses it) and `race_engine.test.ts` (refused with a move, accepted
without, and with only a push or the pit entry).

**Gaps and plans.** Bots never use the choice, so `feature_reach.test.ts` only prints how often a player would have it. The
feed says "skips (no moves)" for it too.

**When you change it.** Check that every blocked car still has either a target or a legal skip. If not, the race hangs.

## Slipstream

### `drafting`

**You see.** End a move just behind a car and you are in its tow: "In the tow: less wear". Targets that keep you in a tow
have three blue streaks behind them.

**The rule.**

- You are in the tow when your move **ends** 1 or 2 cells behind another car in the same lane. The nearest car counts,
  whoever drives it. The pit lane never counts.
- Your **next** move then burns 20% less fuel (x0.8) and 10% less tire (x0.9), wherever the car ahead has gone.
- The game counts such moves in a row. A move that ends elsewhere, a skip or a stop sets the count back to 0, and a
  [slingshot](#slingshot) starts it again. The grid setup does not.
- A [push](#squeeze) gets the saving on its cells, not on the 7% per car. Driving in the pit lane wears nothing anyway. The
  step from the track onto the pit entry gets the saving.
- Example: hard tires, 5 laps, small oval, 8 cells in the middle lane: 3.8 tire and 5.2 fuel, or 3.4 and 4.2 in the tow.

![Drafting: the cells where a car is tucked in behind the one ahead, the same on the outer lane's bend, and the tow discount and the slingshot](img/drafting.svg)

**Why.** It rewards following closely, as in real racing. It is judged at the end of the move because by your next turn
every car has moved on: judged at the start, it never happened in a real race. #55, #98

**Works with.** [`slingshot`](#slingshot), [`squeeze`](#squeeze) (right behind a car is where you can push),
[`wear-by-move-size`](#wear-by-move-size) and
[`bend-wear`](#bend-wear) (the savings multiply), [`leader-first`](#leader-first) (the car ahead has already
played).

**In the code.** `draftAhead` (`draft_system.ts`), the count `Car.draftTurns` set in `applyAction` (`race_engine.ts`),
`DRAFT_RANGE`, `DRAFT_FUEL_FACTOR` and `DRAFT_TIRE_FACTOR` (`constants.ts`). Bots: they see the lower wear, but do not
look for a tow. HUD: chip, streaks and markers, see
[Drafting on screen](strategy-and-feel.md#drafting-on-screen).

**Tests.** `draft_system.test.ts` (who counts as ahead), `movement_system.test.ts` (the savings), `race_engine.test.ts`
(the count), `feature_reach.test.ts` (10 to 95% of moves start in a tow).

**Gaps and plans.** None known. In 5-lap races of 11 bots on the small oval 60% of moves start in a tow; it was 48% while the
lanes had a tire factor each (#297).

**When you change it.** Read the tow share that `feature_reach.test.ts` prints, on both ovals. Look at the `drafting`
diagram.

### `slingshot`

**You see.** After two moves in a row ending in a tow: "Slingshot ready". The lane changes it helps are yellow diamonds with
the price you really pay, and a small "+1" marks a cell of the next lane you reach only thanks to it. The card says "Slingshot: free lane
change, one cell further. Uses it up."

**The rule.**

- Needs two or more moves in a row that ended in a [tow](#drafting).
- A move that ends in the next lane then costs 2 points less, but never under 1: the lane change is free, and so is one
  cell. So you may end one cell further than straight on, for the same points.
- That holds for every way into the next lane, a **diagonal** change or a step to the side
  ([`lane-change-price`](#lane-change-price)).
- The extra cell may go past your [compound's](#compounds) cap. **Not** when [worn tires](#worn-tires), empty tires or an
  [empty tank](#worn-out) lower that cap: the slingshot then gives no cell and only waives the surcharge of a diagonal
  change. A step to the side has none, so it keeps its full price.
- Out and back into your own lane costs 1 extra instead of 2, and gets no cell. Straight on and a [push](#squeeze) get
  nothing.
- **Playing a yellow diamond uses it up**, also when you could have paid the full price. A move that gains nothing from it does
  not. You then need two moves in a row that end in a tow again, and the one that used it is the first of them if it ends in
  a tow.
- The lower price also counts for the budget and the [size of the move](#wear-by-move-size). The tires and fuel of every cell
  driven are paid, the extra one too, with the tow saving.
- Example: on the straight of the small oval with 5 points left and a car 6 cells ahead, you end level with it, in the lane on
  either side. Without the slingshot a lane change ends 2 cells behind it.

**Why.** Following closely should pay off with a chance to pass. #55 It only made the lane change free, so it never took a
car further than straight on would, and the owner expected a boost. Used up, because hiding behind a car all race became
the best plan when it stayed ready. #345

**Works with.** [`drafting`](#drafting), [`lane-change-price`](#lane-change-price), [`compounds`](#compounds),
[`worn-tires`](#worn-tires), [`worn-out`](#worn-out). Never in a [`squeeze`](#squeeze): it changes no lane.

**In the code.** The `slingshot` part of `computeValidTargets` (`movement_system.ts`), `DRAFT_SLINGSHOT_TURNS` and
`SLINGSHOT_POINTS` (`constants.ts`), the counter `Car.slingshots` and the reset of `Car.draftTurns` (`applyAction`,
`race_engine.ts`). Bots: a cheaper and longer pass, nothing more; they do not save it for later. HUD:
`TargetInfo.slingshot`, `slingshotCell` (the text of the card) and `slingshotOnly` (the "+1"), a toast, "slingshot" in the
feed.

**Tests.** `movement_system.test.ts`, `race_engine.test.ts`, `feature_reach.test.ts` (at least one a race on both ovals, and
one to a cell only it reaches), `bot_personalities.test.ts` (pole wins some short races, not all). The diagram is under
[`drafting`](#drafting).

**Gaps and plans.** The bots do not look for a tow, nor keep the slingshot for a better moment: #39. In 3-lap bot races it
comes up 6 times a race on the small oval and 16 times on the big one, which is twice as long.

**When you change it.** Try both ovals and all three lanes: they do not have the same kinds of lane change. Measure a driver who
hides behind a car until the last lap, and how often the leader at the start of the last lap wins.

## The pit lane

A driving lane, and beside it a row of 11 boxes, one per car. Every track has a pit lane of its own shape: on the small oval
the front straight is too short for the boxes, so the lane goes round both bends, as at Martinsville Speedway; on the big
oval it runs beside the front straight only. A stop with a clear lane takes 7 turns on the small oval and 6 on the big one,
from the turn you enter to the turn you are back on the track, the lost turn included.
[The cells one by one](movement-spec.md#pit-rules).

### `pit-entry`

**You see.** The pit entry is offered only from the last inside cell before it, for 1 point. You need to be there at the
end of a move, so you plan your way in. The card says "Pit this lap", then "Pit now".

**The rule.**

- Only from lane 1, only from the cell that leads to the entry, and only when the entry is free.
- The entry ends your move. No move on the track drives through the pit lane.
- It costs 1 point, and wears one cell.
- Coming in always means a stop: you cannot drive past your own [box](#own-pit-box) before the service.
- A player may come in on the last lap. Normal and Hard bots never do.

![Pit entry: from lane 1 yes; from lane 2 and from two cells away, no](img/pit-entry.svg)

**Why.** A stop is a decision that starts a move or two earlier. The entry ends the move because cars used to go through
the whole pit lane in one move, to get past traffic. #329

**Works with.** [`one-lane-a-move`](#one-lane-a-move), [`squeeze`](#squeeze) (offered next to it),
[`skip-only-when-stuck`](#skip-only-when-stuck).

**In the code.** `routeGraphOf` and `searchRoutes` for the way in, `computeValidTargets` for the distance
(`movement_system.ts`). Bots: `stopIsDue` (`bot_plan.ts`) and the steering in `evaluateNormalTargets`
(`bot_system.ts`). HUD: `pitAdvice` (`strategy.ts`).

**Tests.** `movement_system.test.ts`, `race_engine.test.ts` and `feature_reach.test.ts`: not from lane 2, not from two
cells away, no move through the pit lane in real races.

**Gaps and plans.** Nobody can wait for the entry: when it is taken you play another move, and usually drive past. In
traffic, 8 Normal bots over 16 laps miss it about 0.6 times a car on the small oval.

**When you change it.** The drawing code has the same limit (`movePath`). Run the "bots that need a stop make it" part of
`feature_reach_stops.test.ts`. Look at the `pit-entry` diagram.

### `pit-lane`

**You see.** In the pit lane there is a speed limit: the cells offered reach 5 ahead, for 0 points.

**The rule.**

- You drive 1 to 5 cells a turn along the driving lane. Going into your box, and pulling out of it, count as one of them.
- Driving there costs no points and wears nothing, so a car with nothing left still gets to its box.
- A move that reaches the exit carries on onto the track: see [`pit-join`](#pit-join).

![Pit lane: up to 5 cells into the own box; out past the next box and on; joining lane 1 at 1, 3 or 6 points](img/pit-lane.svg)

**Why.** The slow lane is most of the price of a stop, and a speed limit is what a real one has. It costs no points because
a stop should cost turns, the same for everyone. Before, a turn there was one cell. #332

**Works with.** [`own-pit-box`](#own-pit-box), [`pit-lane-blocked`](#pit-lane-blocked), [`pit-stop`](#pit-stop),
[`lap-counting`](#lap-counting) (the start line crosses the pit lane).

**In the code.** `computePitLaneTargets` (`movement_system.ts`), `PIT_SPEED` (`constants.ts`), the cell tags `PIT_ENTRY`,
`PIT_LINE`, `PIT_BOX` and `PIT_EXIT` in the track file. Bots: `pitLaneDrive` (`bot_system.ts`) always goes as far as it
may, and `PIT_STOP_MOVES` (`bot_plan.ts`) is what a stop costs them.

**Tests.** `pit_lane.test.ts`: the limit, no price. `movement_system.test.ts`: out by the exit, along lane 1 only.

**Gaps and plans.** No speeding penalty: the limit cannot be broken.

**When you change it.** The limit decides how long a stop is, and the length of the lane has to fit it
([`equal-pit-stop`](#equal-pit-stop)). Measure the bots' number again. Look at the `pit-lane` and `laps` diagrams.

### `pit-lane-blocked`

**You see.** A car in the pit lane is in your way. When it is right ahead, the banner says "Pit lane blocked - skip and wait
a turn".

**The rule.**

- One car per cell, and no driving through a car: the cells offered end behind it.
- You pull out of your box onto the cell in front of the **next** box. A car on that cell blocks you. A car beside your own
  box does not, nor does one standing in its box.
- With nothing offered you skip, and try again next turn.
- Example: car 6 is ready to leave box 6 and car 9 drives by in front of box 7. Car 6 waits.

![Blocked in the pit lane: a car in front of the next box; a car beside the own box; a queue](img/pit-lane-blocked.svg)

**Why.** It is the risk of stopping when everyone stops. It replaces the rule that cars passed each other in the pit lane
(#249): with a box each, a stopped car stands beside the lane and holds nobody up. #332

**Works with.** [`skip-only-when-stuck`](#skip-only-when-stuck), [`leader-first`](#leader-first) (who plays first gets the
cell).

**In the code.** `computePitLaneTargets` (`movement_system.ts`). HUD: `HudSnapshot.pitLaneBlocked`.

**Tests.** `pit_lane.test.ts`: the queue, the pull-out, 11 cars in the pits at once all get served and leave.
`feature_reach_traffic.test.ts`: over 24 bot races of 25 laps with 11 cars and about 780 stops, 290 turns shortened by a car ahead,
in the lane or on the track at the exit, and 10 spent waiting.

**Gaps and plans.** None known.

**When you change it.** Check that a full pit lane still empties itself: cars only ever wait for one that is further on.

### `own-pit-box`

**You see.** The boxes carry the numbers and colours of the cars. Yours is filled in, and it is the only one offered.

**The rule.**

- Car 6 uses box 6, the whole race. No other car may use it.
- You enter it from the cell before it, diagonally forward, and it is a stop.
- Before the service you cannot drive past it. After the service it is not offered again.

**Why.** With two boxes for eleven cars, a stop was a race for a free box. Real teams have their own. #332

**Works with.** [`pit-stop`](#pit-stop), [`no-second-stop`](#no-second-stop), [`race-size`](#race-size) (11 cars, 11 boxes).

**In the code.** `TrackCell.box` in the track file, `TrackIndex.pitBoxes`, `computePitLaneTargets` (`movement_system.ts`).
Board: `pitBoxViews` (`rendering/pit_boxes.ts`).

**Tests.** `pit_lane.test.ts`: only the own box, taken or free. `track_validation.test.ts`: 11 boxes, each entered and left
diagonally forward. `feature_reach_traffic.test.ts`: every box is used.

**Gaps and plans.** None known.

**When you change it.** More cars than boxes would leave a car with no stop: `validateTrack` wants one per car
(`MAX_CARS`).

### `pit-join`

**You see.** Near the end of the pit lane, cells of the inside lane are offered too, for 1, 3 and 6 points.

**The rule.**

- A move that reaches the pit exit, or starts on it, may carry on along lane 1, up to 3 cells.
- The car is accelerating, so each cell costs one point more than the one before: 1, then 2, then 3. That is 1, 3 or 6
  points in all. The usual cap and budget apply.
- Only the cells on the track wear tires and fuel. No lane change.
- These cells come on top of the 5 of the [speed limit](#pit-lane), however far you drove to the exit.
- A car on lane 1 is in the way: you stop behind it. If it stands right at the exit, see
  [`pit-exit-squeeze`](#pit-exit-squeeze).
- Example: one cell before the exit. The exit costs 0, the first cell of the track 1, the second 3, the third 6.

**Why.** The exit used to end the move, so a car crawled to it and stood still there for a turn in front of an open track.
#332

**Works with.** [`pit-lane`](#pit-lane), [`move-budget`](#move-budget) (the turns in the pit lane cost nothing, so there are
points left for it), [`equal-pit-stop`](#equal-pit-stop).

**In the code.** `PIT_JOIN_PRICES` (`constants.ts`), `computePitLaneTargets` (`movement_system.ts`). Bots: they join when
they can, and weigh the three cells like any move (`pitLaneDrive`, `bot_system.ts`).

**Tests.** `pit_lane.test.ts`: the prices, the wear, the cars in the way, an empty car.

**Gaps and plans.** None known.

**When you change it.** A limit that depends on the cells driven before the exit would favour some boxes. Look at the
`pit-lane` diagram.

### `equal-pit-stop`

**You see.** Nothing: no car number has an advantage.

**The rule.** With a clear lane, the turns from the entry to the track are the same for all 11 boxes: 7 on the small oval, 6
on the big one. A box near the entry is quick to reach and slow to leave, and the other way round for the last one.

**Why.** Your number is not something you choose, so it must not decide what a stop costs. #332

**Works with.** [`pit-lane`](#pit-lane): the length of the lane is a whole number of 5-cell moves, plus one.

**In the code.** The `pit` part of each spec in `tools/track_specs.ts`; `validateTrack` refuses another length.

**Tests.** `pit_lane.test.ts` plays the stop of each box on both tracks.

**Gaps and plans.** None known.

**When you change it.** With another `PIT_SPEED` the pit lanes need another length.

### `pit-stop`

**You see.** Moving onto a box opens the stop panel: tires, fuel, wing, with the stint each gives. You lose your next
turn.

**The rule.**

- The stop happens on the move onto the box: tires back to 100, the new setup fitted, the tank filled up to the chosen
  [fuel load](#fuel-load) and never emptied.
- The car then misses exactly one turn, its next one, standing in the box.
- The setup is free to choose, inside the limits of [`grid-setup`](#grid-setup). There is no quick or partial stop.
- The new tires and wing change the [budget](#move-budget) of the running cycle at once.
- A stop ends the [tow](#drafting). It is never compulsory, and no race has a minimum number of stops.

**Why.** Fresh tires must cost time, so that stopping is a choice. #148 (what a stop fills), older for the rest.

**Works with.** [`pit-lane`](#pit-lane), [`no-second-stop`](#no-second-stop), [`wear-per-cell`](#wear-per-cell) (it
decides whether a race needs one), [`leader-first`](#leader-first) (the turn is lost, the place in the order is not).

**In the code.** `applyPitStop` and `advancePitPenalty` (`pit_system.ts`), `pitService` (`resource_system.ts`), the
`pit` branch of `applyAction` and `selectNextPlayable` (`race_engine.ts`). Bots: `stopIsDue` and `pitSetupFor`
(`bot_plan.ts`); Easy plans no stop, and keeps its setup if it makes one. HUD: the setup menu (`SetupPanel`, `setup_panel.ts`), "PITTING 1
turn", a feed line. Server: refuses a box played as a plain move, or a wrong setup.

**Tests.** `race_engine.test.ts` (setup, refill, lost turn), `feature_reach.test.ts` (at least one a race over 12 laps).

**Gaps and plans.** None known.

**When you change it.** The bots weigh a stop with measured numbers (see [`pit-lane`](#pit-lane)). Check that short races
still have no stop and long ones do (`feature_reach_wear.test.ts`).

### `no-second-stop`

**You see.** After your stop, your box is no longer offered.

**The rule.** Once a car has stopped, its box is not a target for it until it is back on a main lane. There is no limit on
the number of stops in a race.

**Why.** One visit is one service. It dates from the time when a car could go from one box to the next.

**Works with.** [`pit-stop`](#pit-stop), [`own-pit-box`](#own-pit-box).

**In the code.** The shape of the pit lane does it: the way out of a box starts in front of the next one, past the way in
(`next` in the track file). `Car.pitServiced` says the car has had its service: set by `applyPitStop` (`pit_system.ts`),
cleared by `applyMove` (`move_commit_system.ts`). Bots: no second stop is planned. HUD: no pit advice.

**Tests.** `pit_lane.test.ts`: from every box of both tracks, no box is offered on the way back to the track.

**Gaps and plans.** None known. A serviced car put back before its box by hand (the sandbox) is offered it again.

**When you change it.** The targets do not read `pitServiced`: a track where a box leads to another box needs a check there.

## The race

### `race-size`

**You see.** You choose the number of cars and laps before the race. Each track suggests its laps.

**The rule.**

- 1 to 11 cars, any mix of people and bots. Solo is one person and up to 10 bots.
- 1 to 50 laps. The lobby suggests 5 on the small oval and 3 on the big one, about the same distance.
- The server allows the same numbers.
- A race of more than 2000 turns, grid setups included, is raced and finished as usual, but it is not kept in the public
  history. Long races with many cars pass that: 11 cars over 50 laps take about 2700 turns on the small oval.

**Why.** 50 laps and 2000 turns keep a race and its record at a reasonable size (#211). The 11 cars are older than the
issue list.

**Works with.** [`grid-setup`](#grid-setup) (the setup you start on) follows the laps, [`seeded-grid`](#seeded-grid) the
cars.

**In the code.** `MAX_CARS` and `MAX_RACE_LAPS` (`limits.ts`), `TRACK_CHOICES` (`track_ids.ts`), `createRace` (`race_engine.ts`). The
lobby's selects in `index.html` list the numbers of cars by hand. Bots: Hard gets slower
to decide with more cars. HUD: colours repeat after 6 cars.

**Tests.** `race_engine.test.ts`: no more cars than the track has places. `limits.test.ts`: the lobby
offers up to `MAX_CARS`. `races.contract.test.ts` and `api.contract.test.ts`: no 500-lap race, no 12 cars.

**Gaps and plans.** #332 gives every car its own box.

**When you change it.** Change `MAX_CARS` and the selects in `index.html`, and check the size of a stored race (`MAX_LOGGED_ACTIONS`, `limits.ts`).

### `seeded-grid`

**You see.** You start anywhere on the grid, not always in front.

**The rule.**

- Every race has a seed, a whole number drawn when it starts. The seed decides each car's place on the grid.
- The grid is rows of three, lanes 1, 2, 3, inside first. The first row stands on the start line, the others behind it.
- In the first round the cars play in grid order, the pole sitter first.
- Seed 0 is for tests: car 1 on pole, then car order.
- One exception: the third race of a championship starts in the reverse of the standings, the leader last.
- The same seed, cars and actions always give the same race. Nothing in the engine is random.

**Why.** The person was always on pole and moved first, and equal cars finish in the order they start, so a simple plan
always won. #19. The reversed grid gives the others a chance in a championship. #273

**Works with.** [`leader-first`](#leader-first) sets the order after round one. [`lap-counting`](#lap-counting) handles
the rows behind the line. The seed also deals the bots' driving styles
([bot-system.md](bot-system.md#seed-personalities-and-the-grid)).

**In the code.** `gridSlots` and `turnOrderOf` (`bot_style.ts`), `buildSpawnSlots` and `spawnCars` (`spawn_system.ts`),
`createRace` with its `grid` for the championship (`race_engine.ts`, `season.ts`). Solo: `?seed=N` fixes it. Server:
`newRaceSeed` (`lobby_store.ts`), fixed by `BOT_SEED`. HUD: a bot's style next to its name.

**Tests.** `bot_style.test.ts`: every slot once, every car on pole equally often, the pole sitter plays first.

**Gaps and plans.** A known gap (#297, `bot_personalities.test.ts`): a scripted test driver starting last of 4 should not
finish second in a 3-lap race, but did in 10 of 13 such races.

**When you change it.** Many tests rely on seed 0. The seed is stored with each race: a new draw changes what the old
ones replay to.

### `leader-first`

**You see.** The banner says when you play: "you play next", "you play in 3". Cars that have played have
dim bulbs on the number tower, and are dimmed in the standings.

**The rule.**

- A car plays one move, then the turn passes to the next car.
- At the start of each round the order is set again from the standings: laps, then lap position, the leader first. Level
  cars keep the order of the round that ends.
- Inside a round the order is fixed, even when a car overtakes.
- A car serving its [stop](#pit-stop) keeps its place in the order, and its turn is passed.

**Why.** The car ahead moves first, so the car behind is seldom boxed in by cars about to leave. #137, #138

**Works with.** [`squeeze`](#squeeze) (a car is boxed in much less often thanks to this), [`drafting`](#drafting), [`standings`](#standings),
[`finish`](#finish) (the leader has the first chance to cross).

**In the code.** `nextTurn` and `selectNextPlayable` (`race_engine.ts`), `advanceTurn` (`turn_system.ts`). Bots: Hard
plays the rest of the round ahead in this order. HUD: `HudSnapshot.toPlay`. Server: sends `turnOrder` with each state,
and the page uses it.

**Tests.** `race_engine.test.ts` (sorted when the round starts), `feature_reach_traffic.test.ts` (the order does change in play, and
every round starts in standing order).

**Gaps and plans.** None known.

**When you change it.** Online, the page must take the order from the server. The first round is
[`seeded-grid`](#seeded-grid)'s.

### `lap-counting`

**You see.** "Lap 2 / 5" is the lap you are in. A car behind the line shows "Lap 0 / 5" and "Cross the start line to begin
lap 1".

**The rule.**

- Each crossing of the start line counts once, in any lane, however far the move goes: no `START_FINISH` cell has to be landed on. The
  pit lane counts too, so a stop does not lose a lap.
- The first row starts on the line, already in lap 1. The rows behind must first cross it, which only starts lap 1.
  Everybody drives the same distance from the line, so the rear row needs 1 to 3 cells more.
- In the pit lane the lap counts on the move that reaches or passes the line. A box before the line counts it on the way
  out, a box past it on the way in. Going into the entry and out of the exit never count.

![Laps: the start line in a main lane, in lane 2, behind the line at the start, in the pit lane, a box before and a box past the line, and the pit exit](img/laps.svg)

**Why.** Cars at the back were once given a lap for a few cells (#14), and every stop silently cost a lap (#15). In
Formula 1 the line also crosses the pit lane ([details](movement-spec.md#why-f1)).

**Works with.** [`finish`](#finish), [`standings`](#standings), [`seeded-grid`](#seeded-grid), [`pit-lane`](#pit-lane).

**In the code.** `crossesStartLine` (`move_commit_system.ts`), used by moves and stops; `lapCountAtSpawn` and
`lapInProgress` and `hasFinishedRace` (`lap_progress.ts`). `Car.lapCount` is the number of laps
**completed**: -1 behind the line, 0 in lap 1.
Bots: the last lap is the one they do not stop in (`isFinalLap`). HUD: a toast and a sound for each new lap; the first
crossing is silent (no toast, sound or feed line). After the last crossing a car shows "Finished".

**Tests.** `move_commit_system.test.ts`, `race_engine.test.ts` and `pit_lap.test.ts`: each lane, the pit lane, a whole
stop, the rows behind the line.

**Gaps and plans.** None known.

**When you change it.** Laps read `forwardIndex`, all else reads lap position. Never show a negative lap. Look at the
`laps` diagram.

### `standings`

**You see.** The number tower beside the track has a plate for each car, the leader on top, and two plates swap when a car
is passed. The Standings button opens the table with names, laps and gaps. The gap is in cells to the car ahead: "+5", or "+1L" from a whole lap.

**The rule.**

- More laps completed is ahead. On the same lap, the further lap position is ahead.
- A car in the pit lane, or in its box, ranks by where it stands beside the inside lane. The pit lane's line cell is
  level with the start line.
- Level cars (side by side, on the same lap) are listed in the play order of the round, so they do not swap places as
  turns pass.

**Why.** Cells are not the same length in all lanes, so counting cells put neighbours in the wrong order. Level cars once
had a different order in the table, the next round and the results. #14, #114, #339

**Works with.** [`leader-first`](#leader-first) and [`finish`](#finish) use this same order, level cars included.
[`lap-counting`](#lap-counting).

**In the code.** `sortCarsByProgress` (`ordering_system.ts`), `rankPosition` and `trackFwd` (`track_index.ts`). HUD:
`gapLabel` (`hud.ts`). Bots measure progress with `progressOf` (`bot_plan.ts`), which uses `forwardIndex`, so in a bend
they can judge a car level that the table shows ahead.

**Tests.** `ordering_system.test.ts`: laps first, neighbours in the outer lanes, the pit lane, level
cars. `race_recap.test.ts`: the table, the next round and the results list level cars alike.

**Gaps and plans.** The feed ("passes Car 2 for P2") and the recap's place after each move give two level cars the same,
better place.

**When you change it.** `nextTurn` (`race_engine.ts`) and `finishOrder` (`race_recap.ts`) use `sortCarsByProgress` too, so
a change here also changes the play order and the results.

### `finish`

**You see.** The first car to complete the last lap wins. The race stops there, and the results show everyone's place.

**The rule.**

- A car wins on the move that completes the last lap. It may be in the pit lane.
- The race ends at once: the rest of the round is not played, and no more actions are accepted.
- The other cars are placed as the [`standings`](#standings) list them at that moment, level cars included. Nobody drives
  on to the flag.
- Two cars that would finish in the same round: the one that plays first wins, not the one that would go further.

**Why.** A turn-based race needs one clear end, and nobody should have to play on for 7th place. That the pit lane counts
is the Formula 1 rule. #15

**Works with.** [`lap-counting`](#lap-counting), [`leader-first`](#leader-first) (the leader plays first),
[`standings`](#standings), [`race-size`](#race-size).

**In the code.** `findWinner` in `applyAction` (`race_engine.ts`), `hasFinishedRace` (`lap_progress.ts`), `finishOrder`
(`race_recap.ts`). Bots: Hard puts a win above everything. HUD: banner, results table, confetti. Server: closes the race
and keeps its record. A championship gives points by place (`season.ts`).

**Tests.** `race_engine.test.ts` (the race ends and refuses more), `pit_lap.test.ts` (a win in the pit lane, and a car
that would have crossed later).

**Gaps and plans.** None known.

**When you change it.** The recap, the replay, the stored results and the championship points all read the order at the
moment of the win.

### `autopilot`

**You see.** Online, a countdown "Auto-play in 0:42". At zero the server plays your turn, and the feed says "was
auto-played (timeout)".

**The rule.**

- The host picks the time per turn: off, 30 seconds, 60 (the default) or 120. It runs only on a person's turn. Changing the
  [grid setup](#grid-setup) does not restart it.
- At zero the server plays one ordinary, mediocre move: the target nearest to the middle distance, in the same lane if
  possible. It avoids the boxes unless nothing else is offered, and it pushes past a car only when no other move on the
  track is left: the tire is yours. It keeps the setup you have.
- The host may trigger the same move by hand for a player who is stuck.
- There is no other penalty: you play again on your next turn. A disconnected player's car keeps racing this way. With
  the timer off, the race waits until the player plays or the host steps in.
- If the host leaves for more than 45 seconds, the race ends with no winner.
- Solo has no timer.

**Why.** One absent person froze the race for everybody. The move is mediocre so that playing always beats waiting. A skip
is not legal while moves exist. #9, #141

**Works with.** [`skip-only-when-stuck`](#skip-only-when-stuck), [`fuel-load`](#fuel-load) (a car nobody sets up still
gets a sensible load), [`pit-stop`](#pit-stop) (it plans none, so in a long race the car runs dry).

**In the code.** `evaluateAutopilotTargets` (`bot_system.ts`) through `decideBotAction` with `'autopilot'`
(`race_engine.ts`). Server: `armTurnTimer` and `playBotTurnFor` (`realtime.ts`), `TURN_TIMER_CHOICES` (`types.ts`),
`DEFAULT_HOST_GRACE_SECONDS` (`config.ts`). Bots: it is the weakest step of the bot benchmark. HUD: countdown, and a
"Skip their turn" button for the host.

**Tests.** `race_engine.test.ts` (never goes further than a Normal bot, never pits, always legal, no push it can avoid), `afk.contract.test.ts` (timer
and host), `force_skip.contract.test.ts`.

**Gaps and plans.** None known.

**When you change it.** It must always find a legal move, or the race stops for everyone. It must stay behind Easy in
`bot_levels.test.ts`.

## Car and wear

### `grid-setup`

**You see.** When the race opens, before the start lights, the setup panel opens: tires, fuel, wing. A choice made
before your first turn is fitted when that turn comes. It shows the
setup suggested for this race, the same one the bots start on. "Suggested" brings it back after you changed something.

**The rule.**

- Free, and not a turn. You may change it as often as you like until your first turn is played, a skip included. After
  that, only a [stop](#pit-stop) changes it.
- Every car, a player's or a bot's, starts on the setup that covers this race distance in the fewest turns. If you change
  nothing, or your turn timer runs out, you race on it. On the small oval:
  - 3 laps: soft tires, medium wing, 40% fuel
  - 5 laps: medium tires, high wing, 55% fuel
  - 8 laps: hard tires, high wing, 75% fuel
- In a longer race it plans a [stop](#pit-stop): over 12 laps it is medium tires and 60% fuel, which do not last to the flag.
- Tire pressures still exist in the data (15 to 35), but do nothing, and no menu shows them.

**Why.** Tires and fuel should be a decision before the race, at every race length. #48, #148. Pressures had one best
value, so they were not a choice. #163 A player used to start on medium tires, which were slow in a sprint: who only
pressed Confirm mostly finished last. #297

**Works with.** [`compounds`](#compounds), [`fuel-load`](#fuel-load), [`wing`](#wing), [`autopilot`](#autopilot) (the
timer keeps running).

**In the code.** The `setup` action in `applyAction` and `Car.setupLocked` (`race_engine.ts`); `isValidSetup`
and `gridSetup` (`resource_system.ts`). `createRace` gives every car the pick of `bestSetup` (`bot_plan.ts`). HUD:
`SetupPanel` (`setup_panel.ts`) with `RaceSession.suggestedSetup`, see
[Car setup](strategy-and-feel.md#car-setup-compound-fuel-load-wing-148). Server: same rule, and the turn stays with the player.

**Tests.** `race_engine.test.ts` (free, repeatable, refused after the first move), `car_resources.test.ts` (the setup
on the grid), `race_session.test.ts` ("Suggested" is that setup from every row), `rules.contract.test.ts` and
`afk.contract.test.ts` (online).

**Gaps and plans.** None known.

**When you change it.** A new setup field needs: a valid range, a default, the panel, the stop panel, the server's check,
the feed line and the sandbox. Tuning `bestSetup` changes what players start on, and needs a
new rules id, because stored races are replayed from it.

### `compounds`

**You see.** Three tires. Hard lasts, soft gives bigger moves, medium is between. The card shows HARD, MED or SOFT.

**The rule.**

| Tires  | Cap per move | Budget for 5 turns | [Wear a cell](#wear-per-cell) | Laps on a set, small / big oval |
| ------ | ------------ | ------------------ | ----------------------------- | ------------------------------- |
| Hard   | 8            | 36                 | 0.3%                          | 6.3 / 4.8                       |
| Medium | 8            | 39                 | 0.4%                          | 4.7 / 3.6                       |
| Soft   | 9            | 42                 | 0.5%                          | 3.8 / 2.9                       |

- The budget is for a medium wing and a tank that is not heavy. The wear is on a straight, for moves of 8 points; the laps
  are in lane 1 with a medium wing, [bends](#bend-wear) included.
- Tires change nothing about fuel.
- A stop may fit any of the three, the same one too. No race makes you use two kinds.

**Why.** Each compound should be the right one at some race length. #148

**Works with.** [`move-budget`](#move-budget), [`wing`](#wing), [`wear-by-move-size`](#wear-by-move-size) (only soft can
play 9), [`wear-per-cell`](#wear-per-cell), [`worn-out`](#worn-out).

**In the code.** `COMPOUND_TABLE` (`constants.ts`), `moveCap`, `cycleBudget` and `wearRates` (`resource_system.ts`).
Bots: `bestSetup` (`bot_plan.ts`) plays out every tire, wing and fuel load on paper and takes the fastest. HUD: the chip,
"Max 8 a move", one stint line for each compound in the panels.

**Tests.** `car_resources.test.ts`: caps and budgets. `bot_levels.test.ts`: each compound is the fastest at some race length
for a car alone.

**Gaps and plans.** None known.

**When you change it.** Run the setup sweep, `npx tsx tools/bot_bench.ts --setups`: no setup may win at every length.

### `fuel-load`

**You see.** You choose how much fuel to start with. The panel says how far it goes and how long the car is heavy:
"8.0 laps at 8s · heavy 1.8 laps".

**The rule.**

- 40 to 100, in steps of 5. On the grid the tank holds exactly that.
- At a [stop](#pit-stop) the tank is filled **up to** the load. If more is left, nothing is taken out.
- The load a car starts with is part of the [suggested setup](#grid-setup).
- Example: you arrive with 30 and choose 60, you leave with 60. You arrive with 70 and choose 60, you leave with 70.

**Why.** Less fuel makes the car quicker at the start, but it cannot afford big moves later. #148

**Works with.** [`heavy-tank`](#heavy-tank), [`wear-per-cell`](#wear-per-cell), [`pit-stop`](#pit-stop),
[`worn-out`](#worn-out).

**In the code.** `CarSetup.fuelLoad`, `gridSetup` and `pitService` (`resource_system.ts`),
`FUEL_LOAD_MIN` and `FUEL_LOAD_STEP` (`constants.ts`). A setup without a load means 100. Bots: of two equally fast
setups they take the lighter tank. HUD: `RaceSession.fuelNote`.

**Tests.** `car_resources.test.ts`: the tank on the grid, a wrong load refused, a stop never takes fuel away.

**Gaps and plans.** None known.

**When you change it.** The panel's steps are in `setup_edit.ts`, and the bots' list of loads in `bot_plan.ts`: both read
the same constants.

### `heavy-tank`

**You see.** "HEAVY (-1 pace)" on the card while the tank is over 70%.

**The rule.**

- While the tank holds more than 70, the [budget](#move-budget) is 1 point lower. At exactly 70 it is not.
- Checked every turn, so the point comes back in the middle of a cycle. Never more than 1 point.
- Example: from 90 fuel, with moves of 8, the car is heavy for 50 cells: 1.8 laps of the small oval.

**Why.** A full tank must have a price, or everyone would start full. #148

**Works with.** [`fuel-load`](#fuel-load), [`move-budget`](#move-budget), [`pit-stop`](#pit-stop) (a refuelled car is
heavy again).

**In the code.** `isHeavy` and `cycleBudget` (`resource_system.ts`), `HEAVY_FUEL` (`constants.ts`). Bots: counted when
they compare setups (`projectedMoves`, `bot_plan.ts`). HUD: `HudCar.heavy`.

**Tests.** `resource_system.test.ts` (above 70 only) and `car_resources.test.ts` (one point).

**Gaps and plans.** None known.

**When you change it.** The [suggested setup](#grid-setup) starts over the limit in some races (8 laps on the small oval, 3
to 5 on the big one), so this can change what it is.

### `wing`

**You see.** Low, medium or high. The panel shows the pace each gives, and how the stints change.

**The rule.**

| Wing   | Budget for 5 turns | Tire wear | Fuel wear |
| ------ | ------------------ | --------- | --------- |
| Low    | +1                 | x1.6      | x1.05     |
| Medium | 0                  | x1        | x1        |
| High   | -1                 | x0.8      | x0.9      |

- It does not change the cap of a move, nor the price of a lane change.
- Set on the grid or at a stop.

**Why.** The wing was a pure penalty with one best value. Now it trades speed for wear. #48

**Works with.** [`move-budget`](#move-budget), [`compounds`](#compounds), [`wear-per-cell`](#wear-per-cell).

**In the code.** `WING_EFFECTS` (`constants.ts`), `setupFactors` (`movement_system.ts`), `cycleBudget`
(`resource_system.ts`). Bots: part of `bestSetup`, which mostly picks high. HUD: the wing chip, "pace" in the panels.

**Tests.** `movement_system.test.ts`: low wears more tire than medium, high less.

**Gaps and plans.** The low wing is for sprints only: the bots' setup search (`bestSetup`) picks it for 2 laps on the small
oval and 1 on the big one.

**When you change it.** Run the setup sweep (see [`compounds`](#compounds)): it covers every tire and wing.

### `wear-per-cell`

**You see.** A cell costs the same tires and fuel on every track and in every race. A sprint, such as 5 laps
of the small oval, can be driven flat out. In a longer race saving tires and fuel pays, and a long one needs a stop.

**The rule.**

- Fuel: 0.4% a cell, so a full tank is 250 cells.
- Tire: 0.3, 0.4 or 0.5% a cell for [hard, medium or soft](#compounds), on a straight. A [bend](#bend-wear) costs more.
- What a move wears, rounded to 0.1:
  - fuel = `cells x 0.4 x size of the move x wing x tow`
  - tire = `cells, each times its bend x tire rate x size of the move x wing x tow`
- Neither goes below 0. You may play a move that empties one.
- Example: 8 cells of a straight on medium tires, with a medium wing: 8 x 0.4 = 3.2 tire and 3.2 fuel.

**Why.** A real car does not know how long the race is, or which track it is on. Before, wear was sized to the race, so the
same car wore its tires at another rate on another track. #297, #148

**Works with.** The factors: [`wear-by-move-size`](#wear-by-move-size), [`wing`](#wing),
[`bend-wear`](#bend-wear), [`drafting`](#drafting). The end of the road: [`worn-out`](#worn-out).

**In the code.** `FUEL_PER_CELL` and `COMPOUND_TABLE` (`constants.ts`), `wearRates` and `roundWear`
(`resource_system.ts`), multiplied in `computeCosts` (`movement_system.ts`). Everyone reads the rates through
`resourcesOf`, never from a constant. Bots: `turnsLeft` and `stopIsDue` (`bot_plan.ts`). HUD: `stintEstimate`
(`strategy.ts`) and "Pit this lap".

**Tests.** `resource_system.test.ts` (the same rates on both ovals and at every length), `feature_reach_wear.test.ts` (bots
reach the flag of a 5-lap race with little left, and stop in 12 laps but not in 5 or 6).

**Gaps and plans.** None known.

**When you change it.** Wear is the same on every track and at every race length: fit no constant to either. Read the
lines "fuel at the flag" and "stops" that `feature_reach_wear.test.ts` prints, for 5, 6 and 12
laps.

### `wear-by-move-size`

**You see.** A 7 wears less per cell than an 8, and a 9 more. The card says "pace to the flag: 7", the largest move you
can keep up to the end.

**The rule.**

| Price of the move | Tire wear | Fuel wear |
| ----------------- | --------- | --------- |
| 7 or less         | x0.9      | x0.85     |
| 8                 | x1        | x1        |
| 9 or more         | x1.1      | x1.2      |

- The **price** decides, not the cells: 7 cells with a lane change cost 8 and wear like an 8.
- A [slingshot](#slingshot) lowers the price, so it can put the move in the cheaper group.

![The size of a move: 7, 8 and 9 points on a straight, with the fuel and tire each burns](img/move-size.svg)

**Why.** The size of a move should be a decision about tires and fuel, not always the biggest one. #148

**Works with.** [`compounds`](#compounds) (only soft reaches 9), [`wear-per-cell`](#wear-per-cell),
[`slingshot`](#slingshot), [`squeeze`](#squeeze) (its cells count like any others).

**In the code.** `MOVE_FACTOR` and `NORMAL_MOVE_POINTS` (`constants.ts`), `moveFactor` (`resource_system.ts`). Bots:
`sustainablePace` (`bot_plan.ts`) is the size they try not to exceed. HUD: the same function, `HudCar.pace`.

**Tests.** `resource_system.test.ts` and `car_resources.test.ts` (the three groups), `feature_reach_wear.test.ts` (bots play some
moves of 7 or less, and soft cars play 9s).

**Gaps and plans.** None known.

**When you change it.** `SLOWEST_SIZE` (`bot_plan.ts`) is the 7 the bots save with. Look at the `move-size` diagram.

### `bend-wear`

**You see.** Bends eat tires, straights do not. The tighter the bend, the more. A target through a bend says how much:
"uses 8.2 tire (5.0 from the bend), 3.2 fuel".

**The rule.**

- Tire wear of a cell is multiplied by `1 + (degrees / 20)²`. The degrees are how much the lane turns in that cell. Fuel has
  no such factor.
- Each cell the move drives over counts for itself, whichever lane it is in. The pit lane has no factor.
- Two routes at the same price to the same cell: the one with less tire wear is taken.
- What it gives on the two ovals, in medium tires for a lap of 8s:

  | Track      | Hardest cell, lane 1 / 2 / 3 | A lap in lane 1 / 2 / 3 |
  | ---------- | ---------------------------- | ----------------------- |
  | Small oval | x3.3 / x2.8 / x2.4           | 21.1 / 20.6 / 20.4%     |
  | Big oval   | x1.6 / x1.5 / x1.5           | 27.6 / 28.0 / 28.5%     |

- So the outside saves next to nothing over a lap, and burns more fuel. It is there to pass and to use the slipstream.
- Example: 8 cells from `Z06_L1_00`, through the first bend of the small oval, on medium tires: 8.2 tire, where a straight
  costs 3.2.

**Why.** In a real car it is the bends that wear the tires. The formula reads the track, so a new track needs no numbers of
its own. #297. It replaces a factor for each lane, #268.

**Works with.** [`wear-per-cell`](#wear-per-cell), [`route-search`](#route-search), [`drafting`](#drafting) (the savings
multiply), [`squeeze`](#squeeze) (its cells count like any others).

**In the code.** `bendFactors` and `laneWearPerProgress` (`bend_wear.ts`), `BEND_DEGREES` (`constants.ts`), `bendFactor` in
the track index (`track_index.ts`), summed along the route by `searchRoutes` (`movement_system.ts`).
[Why this formula](movement-spec.md#bends-and-tires-297). `ResourceRules.laneWear` carries a lap's average by lane to the
bots and the HUD. Bots: `tireStretch` (`bot_plan.ts`) knows which part of the lap is
still to come, and `LANE_SPAN` (`bot_style.ts`) is what the shorter lane is worth to them. HUD: `HudHover.bendTire`,
`stintEstimate` (its `lapsInside` / `lapsOutside`).

**Tests.** `bend_wear.test.ts` (the factors on both ovals, a move priced cell by cell), `race_engine.test.ts` (the wear of a
real move), `feature_reach_traffic.test.ts` (most moves pay for a bend, and lane 3 is still used).

**Gaps and plans.** Nothing makes the outside faster in a bend yet ([`corners`](#corners) makes it easier to stop in). A Loner bot alone on the track works its way
inside (`bot_style_score.test.ts`).

**When you change it.** Check both ovals: the factors come from their shapes. Read the lane shares that
`feature_reach_traffic.test.ts` prints, and the tow share (`feature_reach.test.ts`) too. A known-gap test starts failing
once the gap closes. That is good news: make it a normal test.

### `corners`

A **race option**, "Corner tire wear": off unless a player switches it on for a race. With it off, nothing below
happens.

**You see.** An amber band across the two bends of the small oval. A move that drives right through one has a red ring,
and its card says "Runs through the bend: +3.0% tire. Stop in it to save it." The recap and the race history say the
option was on.

**The rule.**

- A corner is a run of lane-1 cells that turn 20 degrees or more, measured in lap positions, so it spans all three lanes.
  The small oval has two (lap positions 7 to 11 and 21 to 25). The big oval turns less a cell and has none.
- A move that starts before a corner and ends past it pays extra tire: each lap position it gains past the corner's last
  cell costs 6 cells of wear, scaled by the tire rate and the wing only (not by the move size, the lane or the tow).
- A cell less than half a lap position outside the first or last cell is in the corner too (the outer lanes' cells at the
  ends of a bend), as the band on the board is drawn.
- A move that starts in the corner or ends in it pays nothing. Nor does a move into, along or out of the pit lane. A
  [push past](#squeeze) pays like any move.

![Corners: one approach, three landings](img/corners.svg)

**Why.** A straight and a bend played the same. Now there is a reason to arrive at a bend right. #267

**Works with.** [`bend-wear`](#bend-wear) (the cells of the bend still wear more, whatever the move does),
[`wing`](#wing) and [`squeeze`](#squeeze).

**In the code.** `race_options.ts` (the option), `cornersOf`, `cornerOvershoot` (`track_index.ts`), `CORNER_BEND_FACTOR` and `CORNER_WEAR_CELLS`
(`constants.ts`), `TargetInfo.cornerTire` (`movement_system.ts`). Bots: they pay the price, and the Normal scoring also lands where the
next move can stop in the corner (`cornerApproachCost`, `bot_plan.ts`). HUD: the band (`drawCorners`, `track_renderer.ts`), the red ring (`cornerTexture`),
the card's line (`HudHover.cornerTire`).

**Tests.** `movement_system.test.ts` (who pays and how much), `race_log.test.ts` (a race with it on replays), `hud.test.ts`
(the line), `feature_reach_wear.test.ts` (with it on, moves run through on the small oval, never on the big one).

**Gaps and plans.** In bot races on 5 and 8 laps the Normal bot picks another move about one time in seven. The Hard
bot has nothing of its own for corners. #267

**When you change it.** Read the run-through share that `feature_reach_wear.test.ts` prints. Look at the `corners` diagram.

### `push`

A **race option**, "Push": off unless a player switches it on for a race. With it off, nothing below happens.

**You see.** A dashed red ring round a target past your limit, with its price and under it the odds (`25%`). Its card
says "Push: 25% lock-up (3 cells short, -3% tire)", on a phone over the button "Push here (25% lock-up)"; a target in a
bend says "Push in a bend: 40% lock-up" and "Push here (40% lock-up, bend)". A lock-up: your car stops short and spins
once, the tires squeal, you get "Locked up!", and the race feed tells everybody. The recap marks the turn "locked up".

**The rule.**

- A car on a main lane with tire and fuel above 0 may spend 1 or 2 points over its move limit, inside what its move cycle
  has left. The points come out of the cycle like any move's.
- Only main-lane cells: never into or out of the pit lane, and never through the cars
  ([push past](#squeeze) stays as it is).
- Odds of a lock-up: 10% for +1, 25% for +2, 15 more when the target is in a bend, and 10 more for each full 10% of
  tire under 50. The number shown is the one used.
- A bend is the track's curve as drawn, in every lane and on both ovals, with or without [`corners`](#corners): the
  cells where a straight meets the curve are outside it, and a cell less than half a lap position outside its first or
  last cell is in. The cell the player aims at decides, not the one a lock-up stops on.
- A lock-up stops the car 3 cells short on its way. It pays the full points and the planned wear, 3% more tire, and
  loses its tow. With [`corners`](#corners) also on, it pays for a corner only where it still ran through it.
- A push never decides anything else: a car whose only moves are pushes may skip.
- Solo, the dice come from the race's seed and how many times that car has pushed. Online the server draws them when the
  move is played and logs them with it, so nobody can work them out first, and a replay shows the same.

**Why.** A move was arithmetic. Now there is a risk to take or leave, to get past a car or into its tow. #271

**Works with.** [`move-budget`](#move-budget), [`squeeze`](#squeeze), [`corners`](#corners), [`drafting`](#drafting).

**In the code.** `push_system.ts` (targets, odds, the lock-up), `inBend` (`track_index.ts`), `lockupRoll`
(`bot_style.ts`), `PUSH_BASE`, `PUSH_BEND_STEP` and `LOCKUP_SHORT` (`constants.ts`), `RaceAction.roll`
(`race_engine.ts`), the server's roll in `lobby_store.ts`. The option is named `push_limit` in the code. Bots:
[bot-system.md](bot-system.md#push-271).

**Tests.** `push_system.test.ts`, `race_log.test.ts` (a race with pushes replays), `backend/test/lobby_store.test.ts`
(the server's roll), `feature_reach_wear.test.ts` (bots push, and some lock up).

**Gaps and plans.** Solo, the seed is in "Copy debug" and the address: a player who reads the code can know the next
roll. #271

**When you change it.** Read the push and lock-up shares that `feature_reach_wear.test.ts` prints.

### `worn-tires`

**You see.** Three notches on the tire bar. "Max 7 a move (worn tires)" on the car card, and a short message when your tires
pass a notch. The card of a move says it first: "Wears your tires: max 7 a move next".

**The rule.**

| Tire left                    | A move costs at most              |
| ---------------------------- | --------------------------------- |
| 25% or more                  | your [compound's](#compounds) cap |
| below 25%                    | 7                                 |
| below 17%                    | 6                                 |
| below 10%                    | 5                                 |
| 0% ([`worn-out`](#worn-out)) | 4                                 |

- The same on every compound, track and race length. A soft car goes from 9 to 7, a medium or hard one from 8 to 7.
- The tires you start the move on count, not those you end it on.
- The points for five turns do not change. Wing and a heavy tank change those points, never the cap.
- The lowest limit counts: with an empty tank it is 4 on any tires. Fuel that is only low does not slow the car.

**Why.** An empty tire was a single step: soft tires driven flat out were empty for the last turns only and won 80% of the
5-lap races on the small oval. Now a tire is slow before it is empty, a little at a time, as a real one. #283

**Works with.** [`compounds`](#compounds), [`squeeze`](#squeeze) (a push costs tire, so it can take you past a mark),
[`pit-stop`](#pit-stop), [`move-budget`](#move-budget) (a car that slows down keeps points it cannot spend).

**In the code.** `WORN_TIRES` (`constants.ts`), `wornTireCap` and `moveCap` (`resource_system.ts`). Bots: `driveOn`
(`bot_plan.ts`) counts the turns mark by mark, for the pace, the stops, the setup and the pushes. HUD: `resourceLevel` (the
tire bar turns yellow at the first mark and red at the last), `paceText` and `formatStint` (`hud.ts`), the `worn` event
(`feel_events.ts`), the red "!" on a target that leaves less than 10%.

**Tests.** `resource_system.test.ts`: every mark on every compound, and with the wing, a heavy tank and an empty one.
`bot_plan.test.ts`: the turns of a stint. `bot_personalities.test.ts`: soft tires driven flat out win no more than an even
share. `feature_reach_wear.test.ts`: how often cars drive on worn tires.

**Gaps and plans.** The bots count a stop as 8 turns and stop later than the fastest car would, so at 8 laps on the small
oval, and at 5, 8 and 12 on the big one, a driver on soft tires with a stop beats the setup they suggest: #39.

**When you change it.** The marks are for every compound: do not fit them to a track or a race length. Run the setup sweep and
the bot benchmark; the bots read the marks from the rules (`ResourceRules.wornTires`).

### `worn-out`

**You see.** "Out of tire: max 4 moves" or "Out of fuel: max 4 moves". The warning also shows on a target that would
empty one of them.

**The rule.**

- With tire **or** fuel at 0, a move costs at most 4 points, on any compound. Both empty is no worse.
- For fuel only 0 counts: at 0.1 the car still has its full cap. Tires slow it earlier: [`worn-tires`](#worn-tires). The
  budget does not change.
- The car is never out of the race. A [stop](#pit-stop) repairs it at once.

**Why.** Running dry must hurt, but the car must still reach the pits. Older than the issue list.

**Works with.** [`worn-tires`](#worn-tires) (the steps before it), [`wear-per-cell`](#wear-per-cell),
[`pit-stop`](#pit-stop), [`squeeze`](#squeeze) (a push can empty the tire, and on an empty tire it costs nothing more).

**In the code.** `moveCap` (`resource_system.ts`), `MOVE_BUDGET.zeroResourceMax` (`constants.ts`). Bots: `driveOn` and
`turnsLeft` (`bot_plan.ts`) weigh the slow cells against a stop. HUD: `resourceWarning` (`hud.ts`), a sound at 20% fuel
and at 0, feed lines.

**Tests.** `resource_system.test.ts`: the cap of 4 for each compound. `feature_reach_wear.test.ts` and `feature_reach_stops.test.ts`: some cars run dry in
long races, but at most a quarter of a Normal field, and most Easy cars get home over 5 laps.

**Gaps and plans.** None known.

**When you change it.** Below 2, a boxed-in empty car would have no push and could only skip.

## History

What changed, and when. Races played before the 2026-12-27 rules keep their result but have no recap or replay. The
name in brackets is what those stored races carry, and the git tag, where there is one, holds the code of that time.

- 2027-01-01: `push` is new, as a race option. #271
- 2027-01-01: `corners` is new, as a race option: with it on, a move that runs through a whole bend of the small oval
  wears extra tire. With it off the rules are unchanged, so the rules id stays. #267
- 2026-12-30: `slingshot` takes you one cell further than straight on, also past the cap, and makes a step to the side free as
  well. Playing it uses it up; before, it only waived the surcharge of a diagonal change and stayed ready. #345
- 2026-12-29b: `worn-tires` is new: a car slows down below 25, 17 and 10% tire, no longer only when the tires are empty. The setup a
  car starts on follows from it. #283
- 2026-12-29: `wear-per-cell` and `bend-wear`: tires and fuel cost the same a cell on every track and at every race length, and
  bends wear the tires. They replace wear sized to the race (`race-sized-wear`) and the tire factor of each lane
  (`lane-trade-off`). `route-search` prefers the route with less wear at the same price, and with `grid-setup` a player
  starts on the setup suggested for the race, as the bots do, instead of on medium tires. #297
- 2026-12-27c: `squeeze` and `pit-exit-squeeze` become the push past a car: offered next to the normal moves instead of only
  when boxed in, straight ahead only, for 7% tire per car instead of 2 points, and with the tow saving. A car with nothing
  but pushes may skip (`skip-only-when-stuck`). #331
- 2026-12-27b: a new pit lane: `own-pit-box`, `pit-join`, `pit-lane-blocked` and `equal-pit-stop` come in, `pit-lane` has a speed limit
  instead of one cell a turn and costs no points. `pit-lane-passing` (cars passed each other) and `pit-exit-skip` (a jump
  past the other box) are gone. #332
- 2026-12-27: `skip-only-when-stuck` lets a car skip when the pit entry is its only move. No new rules id: every earlier
  race replays the same, since only a refused action became legal. #338
- 2026-12-26: `standings` and `finish` list level cars in the round's play order, as `leader-first` already did. No new
  rules id: a recap or replay of an earlier race under these rules may now list level cars the other way round. #339
- 2026-12-25: a tire factor for each lane replaces the fixed wear per lane, and `pit-entry` ends the move. #268, #329, #311 (races of its PR preview: `v6`)
- 2026-11-24: a draft of the lane trade-off, played by choice only. #268 (`v5`)
- 2026-10-31: `leader-first`, `pit-lane-passing`. #138, #249 (`v4`, tag `rules-v4`)
- 2026-10-22: `compounds`, `fuel-load`, `heavy-tank`, `wear-by-move-size`; tire pressures cost nothing. #148, #163 (`v3`, tag `rules-v3`)
- 2026-10-18: distances by lap position, `route-search` with no cap on cars passed. #114, #102 (`v2`, tag `rules-v2`)
- 2026-10-16: the first rules with a name. #118 (`v1`, tag `rules-v1`)
