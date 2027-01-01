# Bot System

Bots for the turn-based race: three player-selectable levels (Easy, Normal, Hard) and the server's AFK
"autopilot". `decideBotAction(ctx, state, policy?)` in `src/game/race/race_engine.ts` is the one entry point; it plays
the active car at `policy`, or at the car's own `botLevel` (default Normal) when none is passed.

## The three drivers (#347)

An Easy or Normal bot is one of three drivers. Its name is next to the car's in the standings; tap the car there, or its
plate on the tower, and the line below shows too.

| Name       | What you read                             | What you see                                                            | What to do                                                |
| ---------- | ----------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------- |
| **Shadow** | "Sits in your tow, then slings past."     | right behind someone most of the time, in moves of one steady size      | change lane before it has been two turns behind you       |
| **Loner**  | "Hates traffic: pulls out and passes."    | seldom behind anyone, on the inside whenever that is free               | leave the inside shut: it would rather go round than wait |
| **Roamer** | "Goes flat out and uses the whole track." | big moves first in each cycle, and a new lane every second move or more | wait: it leaves the inside by itself                      |

Hard bots have no driver: they all drive the same, and read "Adaptive".

What races of 11 Normal bots show (300 seeds a column that were not used for tuning; "told apart" is how often the nearest
average driver, from the tow, the move size and the lanes of one race alone, is the right one):

|                                     | small, 5 laps      | small, 12          | big, 5             | big, 12            |
| ----------------------------------- | ------------------ | ------------------ | ------------------ | ------------------ |
| Average place, Shadow/Loner/Roamer  | 6.52 / 5.65 / 5.84 | 6.01 / 6.42 / 5.57 | 6.34 / 5.48 / 6.19 | 6.34 / 6.13 / 5.52 |
| Best to worst, five styles → now    | 0.55 → 0.87        | 1.82 → 0.85        | 1.97 → 0.85        | 2.15 → 0.82        |
| Told apart, Shadow/Loner/Roamer, %  | 68 / 68 / 59       | 78 / 85 / 79       | 87 / 88 / 80       | 84 / 86 / 84       |
| Turns in a tow, Shadow/Loner/Roamer | 73 / 56 / 67%      | 59 / 39 / 52%      | 75 / 53 / 66%      | 40 / 29 / 36%      |
| Overtakes a race, main → now        | 105 → 114          | 177 → 205          | 361 → 385          | 311 → 375          |
| Lead changes a race, main → now     | 5.8 → 5.6          | 14.2 → 14.2        | 31.1 → 24.9        | 31.5 → 25.2        |
| Slingshots a race, main → now       | 54 → 52            | 77 → 78            | 121 → 118          | 93 → 108           |

With only 4 cars there is less of both: overtakes 23 → 19 and lead changes 6.4 → 5.3 over 5 laps of the small oval, 71 → 56 and
27 → 20 on the big one. The goals were 70% told apart in every column and 0.5 places. Both were missed in part: every
set that was easier to tell apart had fewer lead changes. A scripted player who holds the inside (9-8-8-8-7) places 2.98 of 4 over
5 laps of the small oval (3.35 before) and 3.17 on the big one (3.66), and the same over 8 laps (3.02, 3.03 before).

Known, left open: in a Shadow's hands the hard tire is never the fastest up to 14 laps of the small oval, alone on the track
(it loses by a turn at 13, where it wins for the other drivers): the even spending gives away what the tire is for.

**Names from before #347.** Championships (in the browser and on the server) and saved races can still name the five old
styles. `personalityFor(key)` reads them all: steady and defender drive as the Shadow, racer and strategist as the Loner,
pusher as the Roamer. A saved race replays from its moves, so only the name changes. The server still sends the old names
(`sentStyle`), because a page opened before the change breaks on a new one.

## Seed, personalities and the grid

Every race carries an integer `seed` (`RaceState.seed`, `createRace(ctx, seats, laps, seed = 0)`). It is created at
the boundary, never inside the engine (no `Math.random` in `src/game` or the backend race code):

- the server rolls it with `crypto.randomInt` when a race starts (`BOT_SEED=<n>` pins it, `BOT_SEED=0` gives the
  neutral race; `playwright.config.ts` and `npm run backend:test` set 0 so the specs are deterministic);
- solo: `src/main.ts` rolls it with `crypto.getRandomValues` when "Start" is pressed; `?seed=N` in the URL pins it
  (`?seed=0` = neutral) so a race can be reproduced;
- it travels in the public race state (`raceState.seed`), in `toEngineRace` and in the "Copy debug" snapshot.

The seed decides three things, all pure functions in `src/game/systems/bot_style.ts`:

1. **Driver of each bot**: `personalityOf(seed, carId)`. One shuffled deck of the three drivers per race, dealt over and
   over, so any three cars in a row are three different drivers and each car's driver is uniform over seeds. Humans and
   the autopilot have none. Seed 0 gives every bot `balanced`, a Normal bot with no taste but the tow.
2. **Grid slot of each car**: `gridSlots(seed, n)[i]` is the starting slot (0 = pole) of car `i + 1`, a seeded
   Fisher-Yates; seed 0 keeps car order. The human is no longer always on pole. `spawnCars` puts the car on the cell of
   its slot and sets its lap count from that cell (front row 0, rows behind the line -1).
3. **Play order of the first round**: `turnOrderOf(seed, n)`: the pole sitter plays first, then slot 2, ... (from round
   two on it follows the standings, [`leader-first`](features.md#leader-first)). Without it car 1 would move
   first every round wherever it starts and win every tie: equal-pace cars finish a race on the same turn, so the first
   mover wins (measured: from slot 2 of the grid the scripted strategist still won 100 % of 5-lap races). `carId`
   stays `seatIndex + 1`; the server's `activeSeatIndex` is the active car's seat (`activeSeatIndex(state)`), and the
   page takes the order from the server's `turnOrder`.

### Drivers (parameter sets in `PERSONALITIES`, applied inside the Normal scorer)

| Name     | shareWeight | innerLane | laneChange | overtake | tow |
| -------- | ----------- | --------- | ---------- | -------- | --- |
| Balanced | 2           | 0         | 0          | 0        | 2   |
| Shadow   | 90          | 0.15      | +1         | 22       | 17  |
| Loner    | 0           | 1.85      | 0          | 20       | -8  |
| Roamer   | 10          | 0.4       | +8         | 23       | 6   |
| Adaptive | 0           | 0.9       | 0          | 0        | 2   |

A car's points for running faster than its fuel and tires allow (`PACE_WEIGHT`) are the same for every driver.

- `shareWeight` is the points per point the remaining moves' even share of the cycle budget shrinks (a cell of progress
  is 10 points, so 0 front-loads, and the more, the more even).
- `innerLane` is the share of `LANE_SPAN` (12 points) the driver sees between the inner and the outer lane (linear):
  the inner lane has 28 cells a lap against 30 and 32, so every move is worth a little more per lane inward.
  What a move wears is priced apart, through `resourceWeights`. The plan (`wearPerCell`) takes the lap average of the
  middle lane (`ResourceRules.laneWear`), and `tireStretch` how much of it lies in the stretch still to drive: a car that
  stops before a bend has not saved anything. A lap costs almost the same tire in every lane (#297), so cars stay inside:
  over 5 laps with 11 Normal bots, lane 1 gets 71% of the moves on the small oval and lane 3 5%.
- `overtake` is points per car passed by the move, `tow` the points for ending 1-2 cells behind a car in the same lane
  ([`drafting`](features.md#drafting): less wear and the slingshot, #39), below 0 for a driver that keeps out of it, and
  `laneChange` the points for ending in another lane.
- Rules, BFS and lap rules are untouched: a personality only re-ranks the legal targets.

### Difficulty semantics

| Level     | Personality                                                                                                                                                      | Noise                |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Easy      | follows its style sloppily: 30 % of decisions ignore it, `EASY_NOISE` (25 points = 2.5 cells) seeded noise on every score, picks the 1st/2nd/3rd best 50/30/20 % | high                 |
| Normal    | follows its style consistently                                                                                                                                   | none                 |
| Hard      | its own `adaptive` style + the lookahead + reads the field (`HARD_ADAPT`: overtake 14, tow +5, inner lane +0.3)                                                  | none                 |
| Autopilot | none (the AFK policy, unchanged)                                                                                                                                 | median-distance move |

Hard does not use its seed style: with a seeded quirky style Hard lost its edge over Normal (the quirks cost it what
the lookahead won), so it plays the fixed `adaptive` style. The standings label a Hard bot "Adaptive".

## Goals

- Provide functional AI opponents without changing core movement rules.
- Keep the bot logic deterministic and easy to test.
- Allow bots to fill empty slots or run in a dedicated bot mode.

## Non-Goals

- Learning, and search deeper than one move cycle.
- UI parity with player drag controls.

## Modes

- **Fill empty slots:** When player count exceeds connected humans, spawn bots to fill remaining slots.
- **Bot mode:** A dedicated mode that spawns bots (with optional single human).

## Turn Execution

- Bots **resolve moves instantly** (no drag simulation).
- Resolution uses the same movement system and validation as players.

## Levels

One level applies to every bot in a race: lobby/solo setting `botLevel` (`easy | normal | hard`, default `normal`),
stamped on each bot car as `Car.botLevel` by `createRace`. Humans have none. Timeouts and the host's force-skip
pass `"autopilot"` explicitly.

| Level     | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Autopilot | AFK stand-in: the non-pit target closest to the median distance, current lane preferred, never pits. Deliberately mediocre; the weakest rung of the benchmark.                                                                                                                                                                                                                                                                                                     |
| Easy      | The base score below plus its style's lane/passing taste (30 % of decisions ignore it) and seeded noise: picks the best, 2nd or 3rd target (50/30/20 %) using a PRNG (FNV-1a + mulberry32) seeded by the race seed, car id, position, lap, move cycle and resources, so it is deterministic. Is set up on the grid like the others and saves fuel and tires to the flag, but plans no stop: wants a pit box only at 10 % (threshold 10) and keeps its setup there. |
| Normal    | The base score, but progress is the `forwardIndex` gain (outer lanes have cells that share an index, so cells walked over-count), plus the plan below and its personality.                                                                                                                                                                                                                                                                                         |
| Hard      | A move cycle of lookahead with an opponent model on top of Normal, below.                                                                                                                                                                                                                                                                                                                                                                                          |

### Normal: budget, wear and pit plan (`bot_plan.ts`, `evaluateNormalTargets`)

- **Move cycle** (the car's own [budget](features.md#move-budget) for 5 moves): a spend that leaves budget no later move
  can use (more than the car's cap per remaining move) is penalised 10 points per wasted cell, and a spend above the even share of the remaining
  budget a little (2 points per point of share). Measured: front-loading is already time-optimal (the cycle total
  is fixed, and a finish is a threshold crossed mid-cycle), so the even-share term is only a tie-break; weights of
  6 or more made Normal slower, 0 to 3 are equivalent.
- **Turns to the flag** (`driveOn`, `turnsLeft`, `cellsToFlag`, #283): everything below asks one question, how many turns a car
  still needs on the tire and fuel it has. `driveOn` goes stretch by stretch to the next change of pace: a mark of the
  [worn tires](features.md#worn-tires), a tank that is no longer heavy, an empty one. `turnsLeft` gives three answers: with a
  stop at the next pass of the entry, with one at the best pass after it, and with none.
- **Worth of wear**: 1% of tire or fuel is worth the cells to the flag it saves (`resourceWeights`: ten points for each cell of
  racing, 8 to a turn, and 1 when it saves none). Only a move's cost above the average wear per
  cell counts (rounding and lane factors); the average itself is paid for any progress.
- **Push past a car** ([`squeeze`](features.md#squeeze), #331): its 7% tire is not wear per cell, so it is priced by the cells
  it adds to the way to the flag (`cellsToFlag`: on tires that are worn sooner, #283), ten points each, plus ten a car.
  Without the first part Normal pushed too much in a race with a stop (0.8 places worse over 12 laps, 10 cars, 80 seeds,
  half of them with it); without the second a fifth more cars ran dry. A bot that never pushes finishes 0.5 places worse over
  5 laps on the small oval. 8 Normal cars over 16 laps, 36 seeds, before and after the rule: 0.63 and 0.61 passes missed a car
  on the small oval, 0.35 and 0.32 on the big one; cars that ran dry 25% and 28%, 18% and 22%; turns to finish 69.7 and
  69.2, 124.0 and 124.2.
- **Pit stop**: the start line crosses the pit lane, so the lap is not lost. A stop costs `PIT_STOP_MOVES` (8) turns, next to the
  part of the lap the pit lane covers. That is dear: a lone car loses about 4, so the bots stop late, and in some races
  not at all where a stop would win (see "What a stop costs" below, #39). `stopIsDue`: a stop at the next pass is no slower than
  one at any pass after it, the queue there counted, and faster than none. The entry is
  reachable only from lane 1 at one cell (the "feeder" cell, `forwardIndex` 19 on `oval16_3lanes`), so a due stop
  drifts to lane 1 and lands exactly on it. In the pit lane every bot and the autopilot drives as far as it may (`pitLaneDrive`), into its
  own box and out again: a car that dawdles holds up the ones behind it.
- **Pit stop and the lanes** (#289): saving tires pulls a car outside, two lanes from the entry, so a car short of tires drove past
  its stop and ran dry. A due stop replaces the tires, so saving them is then worth nothing extra (the fuel still is: it
  may need another lap), each lane inward earns `innerLaneBonus`, and a move that ends with fewer cells to the
  feeder than lanes to cross counts as missing it. Hard's position value counts the stop still to come, plus the cells it
  would crawl before the entry; without that it saved tires for the flag in a race with a stop and lost to Normal on the big
  oval. In traffic the feeder is often taken, and a flat price for missing it (6 cells) made a car a cell or two short
  drive on: a miss also costs 10 points for each cell that the next best plan is slower. Measured with 8 Normal cars, 9 lengths from 5 to 20 laps, 48 seeds, before and after: passes missed per car 0.49 to
  0.35 on `oval16_3lanes`, 0.65 to 0.42 on `oval32_3lanes`; cars that ran dry 31% to 22% and 39% to 21%; turns to finish
  56.5 to 56.6 and 101.8 to 101.4. The cost of waiting (#333): 8-car races on the small oval are about 0.2 turns longer, for
  about a third fewer cars running dry. A wider stop window was tried and dropped: it helps at 12 laps and hurts at 20.
  Measured before that, over 12 laps (4 cars, 6 seeds, every rotation), before and after, passes missed per Normal car: 1.50 to
  0.08 on `oval16_3lanes`, 0.63 to 0.08 on `oval32_3lanes`; every Hard and Normal car now stops. What is left is
  traffic at the entry (12 cars: 0.3 to 0.7 a car). Easy still plans no stop.
- **The queue at the entry** (#297): one car a round goes in, and cars on the same tires want the same pass. Three things:
  - `stopIsDue(..., early)` also accepts a pass before the best one, when it is no slower than that one plus the queue
    there: a quarter of a turn for each rival, and half a turn for each that is up to half a lap ahead (`QUEUE_TURNS`; the
    second part counts for every stop). An early stop is only taken when the car lands
    on the feeder anyway: no drifting in for it.
  - With a stop due, a move that ends with fewer cells to the entry than cars ahead (and two a lane still to cross) costs
    `queuePenalty` a cell: a car in a queue has to drive at least a cell a turn and would be pushed past.
  - With a stop due, a move that empties the tires or the tank pays for the crawl after it, unless it ends at the entry.
    It decides single moves (`race_engine.test.ts`, "drifts to lane 1") and changes no average below.
- **Setup (on the grid and at a stop)**: 32 psi, and the compound, wing level and fuel load from `bestSetup(cells)` in
  `bot_plan.ts`: for each of the 117 choices it projects the turns to cover the distance still to go (`projectedMoves`:
  without a stop, and with one at every pass the tank reaches with half a lap to spare) and takes the fastest;
  the last move counts for the part it needs, so that a lighter tank that saves half a move is not a tie. On
  the small oval it picks soft tires up to 4 laps, medium at 5 and 6, hard at 7 to 9, and in longer races, with a stop,
  any of the three. The fuel follows the distance (40 for 3 laps, 55 for 5, 75 for 8). Low wing: 1 lap on
  either oval (worn tires make it the slower one over 2 laps of the small oval).
  Every car, a player's too, gets it on the grid in `createRace` (the setup cannot change after the first move). Normal and Hard service
  with the same choice at a stop, Easy keeps its setup there. At a stop the distance is counted from the pit exit to the
  flag (`pitSetupFor`), so it is the same from every box: the line is halfway along the pit lane, and the lap count
  changes there. The model is a projection, not a race: `npx tsx tools/bot_bench.ts --setups` plays the real thing (below).
- **Final lap**: never enters the pit lane. A pit-lane crossing could now finish the race, but the lane is slow
  and the lap is not lost either way, so the rule is kept.

### Hard: lookahead with an opponent model (`bot_hard.ts`)

For the top 3 candidates by the Normal score (with Hard's `adaptive` style and `HARD_ADAPT` field terms):
`structuredClone` the race, apply the candidate with `applyAction`, then play every car with the Normal policy (each with
its own personality, the Hard cars with `adaptive`) for one move cycle, until the Hard car's sixth turn would start, this
one counted, and score the position. Five turns, because the points a move saves or spends come back within the cycle:

```
value = min(cellsToFlag(rivals)) - cellsToFlag(me)      // the lead over the best rival, worn tires and stops counted
        + 0.1 * (Normal score - 10 * gain)      // budget cycle, wear worth, pit plan, field terms
```

A win is worth +1e6, a rival's win -1e6. How it adapts: the field terms rank candidates that pass a car with a lane
change or end in a tow; the stop is valued through the turns it saves (also in the pit lane, before and after the
service); the replies show a block it would run into. `turnsLeft` is memoised per decision. Cost: about 4 ms per decision with 4 cars and 11 ms with
11 (2.5 and 7 with one round and 8 candidates). The server plays
Hard bots with a `setImmediate` yield between turns.

**The tow and the whole cycle (#39).** Normal used to lose points for ending behind a car, and Hard looked one turn
ahead. Measured before the change (2026-12-30, scripts in the lab of the issue): a stronger tow made Normal bots follow
each other without passing on the small oval; a longer lookahead helped Hard only at 4 or 5 rounds, and only once Normal
liked the tow; 4 or 6 candidates did no better than 3.

**Known weak point (#39): Hard gains nothing in a full field of 11.** With 6 Hard and 5 Normal bots its average place (6
is the middle) went from 5.00 to 6.14 and from 4.72 to 5.33 on the small oval over 5 and 8 laps, and from 4.56 to 5.10
and 4.98 to 4.82 on the big one (80 races each). One move of lookahead in such a field was tried with an earlier Normal:
no better there (6.22 against 6.11 at 5 laps), though better with one bot of each level (88% against 52% wins).

Against three Normal bots Hard wins 67 / 91 / 60% (small oval, 5 / 8 / 12 laps) and 75 / 83 / 71% (big oval), 38 to 67%
before (100 races each). A scripted slipstream hunter wins 20 / 32 / 24 / 35 / 22 / 22% against three Normal bots and
5 / 23 / 12 / 43 / 13 / 14% against three Hard ones.

What was tried and rejected before that (all measured on 1 120 races, 4 cars, laps 3-20, 20 seeds, Hard minus Normal in
avg finish, against the one-round Hard): a "mobility" term (best forward gain at the next turn; it double counts the
cycle budget and made Hard worse than Normal, 1.60 vs 1.49), a "blocked next turn" penalty (worse), `block` terms in
`HARD_ADAPT` (worse), and a seeded quirky style for Hard (0.0 to 0.07 edge instead of 0.13). Varying the pit constant
40 / -60 / 300 moved the edge by under 0.1 (300 is worse). For #283: the mean of the rivals instead of the best one, and
0, 0.05, 0.15 or 0.2 of the Normal score instead of 0.1: none was better at every length.

**Why Hard's headroom is small**: a lone Normal car is within 1 turn of the best stop plan for every lap count (a
different stop window saves one turn at 8-9 laps only), traffic costs it 0.6 turns a race on average (41.8 solo vs
42.4 in a 4-car field) and equal-pace cars finish a race on the same turn, so the finishing order is mostly the grid
order. Hard's edge is that margin.

### Push (#271)

Only with the race option on. Bots read the odds of a lock-up, never the dice.

- A push candidate loses the odds times what a lock-up costs (3 cells of progress, and the flat spot at the tire's
  worth). The odds are the ones shown, so a target in a bend costs more.
- Its points over the cap are not charged as running faster than the fuel and tires allow (`PACE_WEIGHT`), but
  `PUSH_RELUCTANCE` (13) a point, unless the car is saving: then they are, like any points. At the full pace charge bots
  pushed on under 2% of moves; with none, on 14 to 22% and many more cars ran dry.
- The low price only holds while the tire and fuel left after the push and its expected lock-up cover `PUSH_COVER` (0.8)
  of the drive to the flag, or to the next stop (Normal and Hard); else it is charged like any pace. Easy, which plans
  no stop and picks among its best three, does not consider such a push at all.
- Hard plays a push twice in its lookahead, locked up and clean, and weighs the two by the odds. Every later push in
  that lookahead uses a fixed middle roll, so no real roll reaches its choice.
- The autopilot never pushes.

## Bot Decision Model (base)

Bots follow a simple heuristic per turn:

1. Take the car's targets from `computeTargets` (`race_engine.ts`), the same ones a player gets.
2. Discard targets disallowed by game state (pit boxes disallowed after service).
3. Score remaining targets with a heuristic and choose the highest.
4. If no valid targets, bot **skips**. A push past the car ahead ([`squeeze`](features.md#squeeze)) is a target like any other: a boxed-in bot pushes instead of skipping.

### Base heuristic score (Easy, and the starting point of Normal)

Each candidate target receives a score:

- **Primary:** `distance` (higher is better).
- **Secondary:** prefer **lower total cost** (tireCost + fuelCost).
- **Pit preference:**
  - If tire or fuel is below a threshold, prefer `PIT_BOX` targets.
  - Otherwise, lightly penalize `PIT_BOX` targets.

Suggested defaults:

- Low resource threshold: `tire <= 25` or `fuel <= 25`
- Pit penalty when not low: `-2`
- Tie-breaker: lowest `tireCost + fuelCost`, then lowest `cellId` for determinism.

### Example Scoring (pseudo)

```
score = distance * 10 - (tireCost + fuelCost)
if isPitTrigger:
  if lowResources: score += 5
  else: score -= 2
```

## Data & State

- Bots use the same `Car` model.
- A bot is identified by a flag (e.g. `isBot: true`) or by `ownerId` prefix.
- Bot actions should be logged the same way as player actions.

## Integration Points

- **Turn flow:** `decideBotAction` returns an action, and `applyAction` plays it like a player's.
- **UI:** bot turns should still update `validTargets` and log output, but no drag input.

## Testing

Tests: `bot_style.test.ts` (`personalityOf`, grid and play-order functions: pure, distribution), `bot_style_score.test.ts`
(what each driver does in a position, Easy), `bot_system.test.ts` (scoring per level), `bot_plan.test.ts`
(plan maths), `race_engine.test.ts` (levels, pit planning), `bot_hard.test.ts`, `bot_levels.test.ts` (ordering, time
guard), `bot_personalities.test.ts` (the drivers' habits, telling them apart, their places, the scripted strategist, seeded determinism) and the
backend `seed.contract.test.ts`. The base behaviours that still hold:

- Bot selects the furthest target when resources are healthy.
- Bot prefers pit box when resources are low.
- Bot skips only when there are no targets at all (no normal move and no push).
- Bot plans no second stop after its service (`Car.pitServiced`), until it is back on the track.

## Standard measurements

`npm run measure -- [before] [after] [--full] [--columns S5,B8]` (`tools/measure.ts`, #371) plays the same races on two
versions of the code (git refs or checkout directories; default `origin/main` and this checkout) and prints one markdown table:
both ovals at 5, 8 and 12 laps, the race numbers of 11 Normal bots, the places of the bots' drivers among them, the bot levels and the win rate
of each scripted driver (`tools/scripted_drivers.ts`), with the noise and a mark on real differences. A proposal or PR
that changes rules or bots shows this table. Quick is about a minute and only finds big changes; the full run, for the
final numbers, takes about 4 minutes on 4 shared cores, so it runs on GitHub: `gh workflow run measure.yml -f
after=<branch> -f full=true` (`.github/workflows/measure.yml`, one machine per column, the table in the run's summary).

## Benchmark

```
npx tsx tools/bot_bench.ts [--laps 3,5,8] [--seeds 4] [--lineup hard,normal,easy,autopilot] [--styles shadow,loner,...]
npx tsx tools/bot_bench.ts --strategist [--laps 3,5,8] [--seeds 60] [--level normal|hard]
```

`src/game/race/bot_bench.ts` plays deterministic headless races: every rotation of the line-up on every lap count and
seed (the seed shuffles the grid and deals the personalities; `--styles` forces one per line-up entry instead). Cars
play until all have crossed the line. It prints per policy, per personality and per grid slot (1 = pole) win rate and
average finish (lower is better), and per policy the passes at the pit entry with a stop due (taken or missed), the turns
begun on an empty tank or tires, and the lanes used. Line-up entries `scripted` / `greedy` are the human baseline of the strategy report
(inner lane, 9-8-8-8-7, resp. the biggest move; they work their way in from the outer lane); `--strategist` plays it
from every grid slot against 3 bots.

The ordering Hard < Normal < Easy < Autopilot (average finishing position) is asserted by
`src/game/race/bot_levels.test.ts`, and `bot_personalities.test.ts` guards that the drivers show their habits and finish level. Run the standard
measurements (above) after touching `bot_system.ts`, `bot_plan.ts` or `bot_hard.ts`.

#### Before and after the worn tires (#283)

48 seeds of 11 Normal bots, and 96 seeds of the four levels in every rotation. Laps 5 / 8 / 12, `main` first:

|                               | Small oval                               | Big oval                                  |
| ----------------------------- | ---------------------------------------- | ----------------------------------------- |
| Passes missed with a stop due | 0 / 0 / 0.29 to 0 / 0 / 0.01             | 0 / 0.18 / 0.22 to 0 / 0.05 / 0.05        |
| Cars that ran dry, %          | 0 / 0.2 / 20 to 0 / 3.0 / 10             | 0 / 5.3 / 6.6 to 0 / 0.2 / 0.2            |
| Turns to finish               | 19.3 / 33.3 / 53.2 to 19.5 / 34.1 / 53.2 | 40.7 / 65.2 / 100.0 to 41.5 / 65.2 / 99.0 |
| Overtakes a race              | 71 / 98 / 206 to 75 / 111 / 167          | 222 / 292 / 361 to 189 / 198 / 248        |
| Average place of Hard (mixed) | 1.33 / 1.32 / 1.04 to 1.33 / 1.25 / 1.11 | 1.24 / 1.34 / 1.20 to 1.33 / 1.09 / 1.09  |

Worse than before: Hard at 12 laps of the small oval and 5 of the big one, overtakes in the longer races, and the cars that
run dry for a turn or two when one stop is just not enough (8 Normal bots, 16 laps of the small oval: 7% to 23%). Five bots
with one style each (480 races): the spread is 0.68 on the small oval (0.80 before) and 1.76 on the big one (1.34), where
the Defender wins 35% (28%).

**Known gaps, accepted by the owner for now (PR #363); the later work on the bots is #39:**

- The suggested setup is not the best at 8 laps of the small oval (new) and at 5, 8 and 12 of the big one (8 is new): soft
  tires with a stop beat it. The bots count a stop as 8 turns, and it costs about 4.
- Hard leads Normal by less than before at 12 laps of the small oval and 5 of the big one.
- More cars run dry for a turn or two over 8 and 16 laps of the small oval.
- About a third of the overtakes on the big oval is gone at 8 and 12 laps. The bots cause that, not the rule: how they price
  wear, and to a lesser degree when they stop, keeps them on the inner lane and out of each other's way.
- The Defender wins too often on the big oval.

#### Before and after wear per cell and bends (#297)

96 seeds of 11 Normal bots, and 48 seeds of the four levels in every rotation. Laps 5 / 8 / 12, `main` first:

|                                 | Small oval                               | Big oval                                 |
| ------------------------------- | ---------------------------------------- | ---------------------------------------- |
| Passes missed with a stop due   | 0 / 0 / 0.60 to 0 / 0 / 0.27             | 0 / 0.72 / 0.37 to 0 / 0.18 / 0.22       |
| Cars that ran dry, %            | 0 / 12 / 31 to 0 / 1 / 18                | 0 / 30 / 35 to 0 / 5 / 6                 |
| Turns to finish                 | 18.1 / 33.1 / 51.1 to 19.4 / 33.3 / 53.2 | 35.4 / 62.9 / 93.0 to 40.7 / 65.2 / 99.9 |
| Moves started in a tow, %       | 48 / 41 / 39 to 60 / 54 / 48             | 48 / 36 / 33 to 58 / 46 / 39             |
| Overtakes a race                | 77 / 131 / 224 to 72 / 95 / 199          | 177 / 316 / 356 to 223 / 285 / 352       |
| Average place of Hard (mixed)   | 1.39 / 1.56 / 1.43 to 1.32 / 1.35 / 1.08 | 1.55 / 1.10 / 1.29 to 1.27 / 1.34 / 1.18 |
| Average place of Normal (mixed) | 1.61 / 1.44 / 1.57 to 1.68 / 1.65 / 1.92 | 1.45 / 1.90 / 1.71 to 1.73 / 1.66 / 1.82 |

Hard runs dry more often over 12 laps of the big oval: 21 of 480 cars, 1 before. They miss an entry, crawl about three
turns and still finish 1.05 on average.

Five Normal bots with one style each (600 races, 3 / 5 / 8 / 12 laps): best to worst average place is 0.80 apart on the small
oval and 1.29 on the big one (0.35 and 1.05 before), and no style wins more than 29% (33% before).

What each part is worth (11 Normal bots, 12 laps, small oval, 200 seeds, missed passes a car and cars that ran dry; 0.28
and 18% with all of them): without the pass early 0.60 and 31%, without the queue penalty 0.37 and 24%, with the old
overshoot penalty (60) 0.39 and 18%, with the old lane bonus (6) 0.29 and 20%. The bend-aware price of a move
(`tireStretch`) costs a few missed passes (0.26 with it, 0.20 without) and brings overtakes (354 against 328 a race over
12 laps of the big oval).

The numbers below are from before that.

| Run                                                             | Policy    | Win rate       | Avg finish | Avg moves | ms / decision |
| --------------------------------------------------------------- | --------- | -------------- | ---------- | --------- | ------------- |
| 1 120 races, 4 cars, laps 3-12/14/16/18/20, 20 seeds            | Hard      | 54 %           | 1.48       | 43.5      | 1.1           |
|                                                                 | Normal    | 46 %           | 1.61       | 43.8      | 0.03          |
|                                                                 | Easy      | 1 %            | 2.91       | 68.7      | 0.03          |
|                                                                 | Autopilot | 0 %            | 4.00       | 96.1      | 0.02          |
| 576 races, 8 cars (2 per policy), laps 3/5/8/12/16/20, 12 seeds | Hard      | 27 % (per car) | 2.42       | 47.6      | 2.3           |
|                                                                 | Normal    | 21 %           | 2.82       | 48.1      | 0.03          |
|                                                                 | Easy      | 2 %            | 5.26       | 78.1      | 0.03          |
|                                                                 | Autopilot | 0 %            | 7.50       | 104.6     | 0.02          |

Hard beats Normal by 0.13 places in the 4-car mix (short of the 0.15 aimed for; see the list above for what was
tried) and by 0.40 in the 8-car mix. Heads-up Hard vs Normal (84 races) is decided by the grid slot, 1.54 vs 1.46: the
heads-up criterion was dropped.

The big oval (#175, `--track oval32_3lanes`, 56 cells a lap) keeps the order. Before the lane trade-off, laps 5/8, 4 seeds (32 races):
Hard 1.50, Normal 1.50, Easy 3.00, Autopilot 4.00 (`bot_levels.test.ts` asserts the order; on the oval, laps 5/8/12, Hard 1.42, Normal 1.58). Bots pit as often on both (4.4 and 4.5 stops in a 12-lap race, 4 and 8 cars mixed).

The scripted strategist (car 1; the seed gives it a random slot) against 3 Normal bots, 60 seeds:

| Laps | Before (fixed pole, `main`, 16 rotating-slot races) | After: wins | After: avg finish | After, by grid slot 1/2/3/4 |
| ---- | --------------------------------------------------- | ----------- | ----------------- | --------------------------- |
| 3    | 1st from pole                                       | 28 %        | 2.45              | 1.0 / 2.0 / 3.0 / 4.0       |
| 5    | 1st from pole (100 %)                               | 28 %        | 2.45              | 1.0 / 2.0 / 3.0 / 4.0       |
| 8    | 2nd from pole                                       | 3 %         | 3.47              | 2.7 / 3.4 / 4.0 / 3.9       |

Against Hard bots, 5 laps: 28 %, 2.45. From pole it still wins (the race is decided by the grid at 3 and 5 laps) but it is
on pole a quarter of the time; the scripted driver never pits, so from 7 laps it loses by design.

The pit lane of #332 (own boxes, 5 cells a turn), Normal bots, average turns to finish before and after: small oval, 12 laps,
alone 50.3 and 46.7, with 8 cars 53.5 and 50.4; big oval 92.3 and 88.9, 96.4 and 92.3. Races without a stop are the same to
the turn. The order of the levels did not change (`tools/bot_bench.ts --laps 5,8,12`: Hard 1.42, Normal 1.67, Easy 2.92,
Autopilot 4.00, before and after). The tables above are from before it.

The pit-lane lap credit (PR #15, `PIT_LANE_CELLS` 40) and its effect on the older 56-race sets are in the git history
of this file.

## Future Improvements

- A stop at its real cost (`PIT_STOP_MOVES` in `bot_plan.ts`), with Easy bots that stop too (#39).
- Lobby setting to pick a driver (the seed decides for now).

## Implementation Checklist

1. [x] Add bot identity (`isBot`) to `Car`.
2. [x] Add mode flags for bot mode + fill‑slots behavior.
3. [x] Spawn bots to fill missing slots and/or in bot mode.
4. [x] Implement the bot move heuristic.
5. [x] Integrate bot turn execution in the turn loop.
6. [x] Ensure logging and UI updates for bot actions.
7. [x] Add tests for heuristic choices and skip behavior.

## Setup sweep (the wing's balance gate, issue #48)

`npx tsx tools/bot_bench.ts --setups [--laps 3,5,8] [--seeds N]` plays car 1 on each of the six compound and wing
pairs against three Normal bots at each race length and prints its turns to finish (a fraction: the part of the last
turn it did not need is subtracted, so a 2.5% pace gap shows in an 11-turn race). The gate: every compound is
the fastest at some length, and no single setup is fastest at every length. `bot_levels.test.ts` asserts it with a lone car.
Against three Normal bots, since the worn tires (#283, 16 seeds, small oval):

| laps    | 3           | 5           | 7           | 8         | 9         | 10          | 12        | 15        |
| ------- | ----------- | ----------- | ----------- | --------- | --------- | ----------- | --------- | --------- |
| fastest | soft/Medium | medium/High | soft/Medium | soft/High | soft/High | medium/High | soft/High | soft/High |

So in traffic hard tires and the low wing win at none of these lengths. From 7 laps it is soft tires with a stop, which the
suggested setup does not pick because the bots count a stop as dearer than it is (#39).

## Drafting (issues #55 and #98)

Bots see the draft through the targets' `tireCost`, `fuelCost` and `moveSpend` (the slingshot is just a cheaper,
longer pass); there is no separate "tuck in" term yet. `wearPerCell` and `bestSetup` do not price the discount, which is small.
`tools/bot_bench.ts` prints **overtakes per race** (position swaps in the standings) to watch for trains.

Since #98 the tow is judged at the END of a move (see `docs/movement-spec.md`), so bots get it constantly without
trying: about 60% of their moves start in the tow over 5 laps with 11 cars, and a conga line of bots runs with `draftTurns` in
the teens. With `--laps 5,8,12 --seeds 4`:

|                              | start-of-turn rule (it never fired) | end-of-move rule (#98) |
| ---------------------------- | ----------------------------------- | ---------------------- |
| Overtakes per race           | 27.4                                | 32.5                   |
| Hard avg finish / win rate   | 1.48 / 52%                          | 1.50 / 50%             |
| Normal avg finish / win rate | 1.60 / 44%                          | 1.58 / 46%             |
| Easy / Autopilot avg finish  | 2.92 / 4.00                         | 2.92 / 4.00            |

The Hard < Normal < Easy < Autopilot ordering holds, and `--setups` still passes the wing gate (no setup dominates; hard
medium now wins a race length too).

### The slingshot that gives a cell (#345)

The bots do not plan for a slingshot: they take it when the longer or cheaper lane change scores best, which it does about
nine times in ten for a cell only it reaches. Three numbers of the five styles of that time moved with the rule.

Before and after, races of 11
Normal bots (60 a column) and the four levels against each other (192 races a track, laps 5/8/12):

|                                             | small, 5 laps | small, 8  | small, 12  | big, 5    | big, 8    | big, 12   |
| ------------------------------------------- | ------------- | --------- | ---------- | --------- | --------- | --------- |
| Overtakes a race                            | 73 / 113      | 108 / 169 | 161 / 183  | 183 / 283 | 198 / 242 | 244 / 293 |
| Lead changes a race                         | 0.8 / 7.1     | 2.6 / 5.9 | 8.9 / 13.4 | 10 / 31   | 8 / 23    | 14 / 30   |
| Leader at the start of the last lap wins, % | 100 / 63      | 83 / 88   | 78 / 78    | 97 / 30   | 97 / 92   | 85 / 87   |

Average place, small oval: Hard 1.24 / 1.20, Normal 1.76 / 1.80, Easy 2.99 / 2.99. Big oval: Hard 1.22 / 1.34, Normal 1.78 / 1.66,
Easy 3.00 / 3.00. Autopilot is last in all.

## The pace plan and the setup search (#148)

The bots play the resource model of `docs/movement-spec.md`, "Resources" (`resourcesOf(state, trackIndex)`). The bands, the
level numbers in this section were measured before #297 unless they say so.

- **Pace plan** (`sustainablePace` in `bot_plan.ts`): the largest move size (7, 8 or 9) that brings a car to the flag in the
  fewest turns with the tire and fuel it has (`fastestPace`); flat out when a stop is faster than none. The plan keeps 10% of
  the fuel and 4% of the tire in hand (`FUEL_MARGIN`, `TIRE_MARGIN`): an empty tank is a crawl, a worn tire only a slower
  car. Since the worn tires (#283) that is mostly the cap: saving pays when the tank is short. Normal
  loses `PACE_WEIGHT` (30) points per move point above it.
  Hard picks it up through the Normal scores.
- **Setup search** (`bestSetup`): compound x wing x fuel load, each one played through (cycle budget with the heavy
  point, the cap, the worn tires, the pace plan, every stop that pays) with `projectedMoves`, which models partial refuels
  (`pitService`: a stop tops up to the load, no further). A tie goes to the lightest tank. `stopIsDue` and Hard use
  `pitService` too instead of assuming a refill to 100. `strategy.ts` (`stintEstimate`, `pitAdvice`) is the same model.
- **Bands** (`feature_reach_wear.test.ts`, bot-only races): on 5 laps the median fuel at the flag is 15 or less and the
  tire 30 or less; at least 15% of the moves are 7 or less (crawls left out); soft cars play 9s in a 3-lap sprint; a car
  runs dry in some 12-lap races and in fewer than half; no stop at 6 laps or fewer, at least one at 12. Measured since #297
  at 5 laps: fuel 5.4, tire 18.1, 31% of moves 7 or less, no car crawled; over 3 laps soft 9s are 51% of soft moves; at 12
  laps 3.0 stops a race and 4 of 16 cars crawled.
- **Setup sweep** (`bot_levels.test.ts`, a lone car so a tow or a block does not decide it): every compound is the
  fastest at some race length and no setup is fastest at every one. Against three Normal bots: see
  the table above.
- **Levels** (4 races x 3 lengths x 8 seeds): Hard < Normal < Easy < Autopilot holds; Hard's edge over Normal is
  small, 0.02-0.08 places (adaptive inner lane 0.9). Do not tune a personality to help one level without
  re-running the ordering: a change that helps one style can lift Normal and take Hard's lead away.
- **Known gaps** (#311, each an `it.fails` test named `KNOWN GAP`, which goes red when it closes): none since the bots
  go for the tow (#39). The last two closed then: a driver of the inside alone on the track works its way in from lane 3, and the
  scripted strategist on `oval16_3lanes` is never second from last on the grid over 3 laps (0 of 227; 74 before). Four
  others closed with #297: every compound is the fastest at some length for a lone car, the setup search picks the low
  wing, and the strategist wins some 5-lap races and places better than third there. One closed with #283: soft tires
  driven flat out won 80% of the 5-lap races against three Normal bots, and then none of 240 (85% fuel, 55% fuel, and
  never pushing past).
- **The scripted strategist since #297** (on the suggested setup, 960 seeds): over 3 laps it places 2.54 and wins 125 of 234
  from pole; over 5 laps 2.04, and it wins 234 of 234 from pole; over 8 laps 2.53. It never stops, so over 12 laps it is
  last. Since the slingshot gives a cell (#345) it places 2.41 over 5 laps and wins 117 of 234 from pole. Since the bots go for
  the tow (#39) it places 3.33.
- **Known, left open:** no stop at 8 laps on the small oval (hard tires last); `--setups` against three Normal bots (not the
  lone-car gate) is noisy.
