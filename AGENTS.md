# AGENTS.md

Project guide for Codex and other automation.

## Repo Overview

- Game prototype in `src/` (Phaser).
- Race engine in `src/game/race/race_engine.ts` (no Phaser): validates and applies a turn, bots, pit penalties,
  laps and winner. Single-player (`RaceScene`) and the multiplayer server (`backend/`) both run it, so a rule
  change goes in `src/game/systems/*` or the engine, with tests, and applies to both.
- Race log in `src/game/race/race_log.ts` (#169): a race is `{ seats, raceLaps, seed, rulesVersion, grid?, actions }` (`grid`: a season's reversed grid; `rulesVersion`: the rules id it was played under, see "Changing a rule"), and
  `replayRace` rebuilds every state from it (the engine is deterministic). The solo session (`raceLog()`, null online
  and after a sandbox edit) and the server (`ServerRace.log`, never in the public lobby) log each action `applyAction`
  accepts. A new way to change a race must be a logged action, or the replay tests (`race_log.test.ts`, the session
  test, `backend/test/race_log.contract.test.ts`) fail.
- Championship (#273): a solo season of 4 races (`src/game/season.ts`, kept in `srp:championship` by `src/ui/season_store.ts`) with F1 points,
  named bots with a pinned style, a reversed grid in race 3 (`RaceLog.grid`) and no restart (a quit race is a
  forfeit). A new way to start a race from the season goes through `getComposition()`; see the race-recap skill.
  A lobby can run one too (`settings.season`, `Lobby.season`, rows in `RaceStore` keyed by an unguessable season id,
  resumed in a new lobby by `resumeSeasonId`): see the online-sessions skill.
- Lazy chunks and deploys: the game, the recap and the replay are lazy chunks with hashed names, and a deploy removes the
  old ones, so a page loaded before it (an open tab, a home-screen app on an older copy) fails with "Importing a module
  script failed". Every lazy `import()` in `main.ts` goes through `importFresh` (`src/ui/lazy.ts`): it reloads the page
  once (the guard is a timestamp in `sessionStorage`), and if the chunk is still missing a moment later it says "A new
  version was deployed: reload the page." instead of looping. A new lazy import uses it too.
- Race session in `src/game/race/race_session.ts` (no Phaser): one page's view of the race. The solo turn loop (the
  player's action, then the bots), the online server state and its input hold, who controls the active car, the HUD
  snapshot, feel events, the finish and the sandbox edits. `RaceScene` owns one and only draws it (tokens, targets,
  tweens, setup menu, confetti, sounds); logic the scene needs goes in the session, with tests.
- Backend in `backend/` (Fastify + WebSocket): authoritative lobbies and races; bundles the shared engine.
  `backend/src/server.ts` is config, CORS, the error handler, rate limits and the routes. The realtime parts (#212) are
  `backend/src/realtime.ts`, one `createRealtime({ lobbyStore, raceStore, config, log })`: the socket registry and
  `broadcast`, the turn timer, the host grace, the bot-turn loop with `announceTurn`, the reaper and the heartbeat
  (`start()` / `stop()`; `createApp` calls `stop()` in `preClose`). A new timer or socket behaviour goes there, and its
  test is a direct one in `backend/test/realtime.test.ts` (a `LobbyStore`, fake sockets, `mock.timers`), not a contract test.
- Track data in `public/tracks/`, generator in `tools/`, track validation in `src/validation/`.
- Docs in `docs/`: rules and design the code relies on (`features.md` for the race rules, `movement-spec.md`, `bot-system.md`, ...).
- Rule diagrams in `docs/img/` are generated from the engine (`npm run gen:diagrams`): after a rule change look at the
  changed picture before you commit it.
- Plans are GitHub issues (label `plan`, plus `in-progress` once started; closed when shipped), not files in the repo.
  A PR for a plan says `Closes #N`; decisions and results go in issue comments.

## Guides

Reference for one area of the code is kept in a skill, so it is only loaded when needed. Claude Code picks one by its
description; any other tool should read the file before working in that area.

- Race screen, HUD, renderer, phones, camera (`src/game/scenes/`, `src/ui/hud.ts`, `style.css`):
  `.claude/skills/race-hud/SKILL.md`
- Online play, lobby settings, backend, race history (`backend/`, `src/net/`, lobby screens):
  `.claude/skills/online-sessions/SKILL.md`
- Recap page, saved races, board replay: `.claude/skills/race-recap/SKILL.md`
- Adding or changing a track, the rule diagrams: `.claude/skills/tracks-and-diagrams/SKILL.md`
- Debug overlays, sandbox, frame-rate readout and probes: `.claude/skills/debug-tools/SKILL.md`

## Workflow

- After pushing a branch, always open a PR; do not ask first.
- After opening a PR or pushing to one, watch its checks in the background (`gh pr checks <n> --watch`; right after a
  push it can say "no checks reported", so retry after a few seconds) and fix what fails on the same branch until they
  are green, then say so. Stop and report after 3 fix attempts, or when the failure is not this PR's (a flake, an
  infrastructure problem). By default a merge needs the owner's go-ahead (see "Several agents at once"). Never bypass
  a check, loosen a test or regenerate a pixel baseline to get there.

## Several agents at once

Rules for every agent. The role files (`.claude/agents/`) add only what is special to the role.

1. A PR has one owner until it is merged or closed: its author, then its reviewer once the review starts. The owner
   handles failed checks, updates from `main` and merge conflicts without being asked: rebase in your own worktree,
   keep both sides, re-run the checks the conflict touches, `git push --force-with-lease` to that PR's branch only,
   and wait for green. Report it if it conflicts again after two rebases, or if a conflict needs a design choice.
2. After a merge, whoever merged runs `gh pr list --json number,mergeStateStatus` and reports any PR that now
   conflicts (`DIRTY`).
3. By default you do not review or merge your own PR, and a merge needs the owner's go-ahead. The owner can say
   otherwise for a PR, a kind of work (dependency updates, say) or a whole plan: the coordinator states that in the
   task, and it covers what the owner named and nothing more. The reviewer reads the code, does not rely on the
   author's report, and breaks new checks on purpose to see them fail. To merge:
   `gh pr merge <n> --rebase --match-head-commit <sha>`, then delete the branch and watch CI on `main`. No
   exception lifts the checks: never `--admin`, never merge red.
4. Work only in your own worktree, never in the owner's checkout. Do not touch another agent's worktree, branch, PR
   or process. Remove the throwaway files and worktrees you made.
5. The machine has 4 cores and is shared. Run each heavy command (full tests, coverage, build, e2e, benchmarks) as
   `flock /tmp/srp-remake-heavy.lock <command>`, with environment variables before `flock`. Keep a measuring run to
   about a minute.
6. Whoever plans the work does not run two tasks that edit the same files at the same time.
7. Final report: the result first, then the PR number and check status, what was not checked, and what the owner must
   decide. A question that does not block goes to the pinned issue "Open questions for the owner" (#321) through the
   coordinator, so it is not lost in a report.
8. Stop and ask when a pixel baseline differs, a test would have to be loosened, stored data could be lost, or the
   game would get worse for players. The PR's owner leaves the PR unmerged and asks in a PR comment (`gh pr comment`),
   in plain English for someone who does not know the code: what happened, the evidence (numbers, the failing output,
   a link to the preview or to the CI artifact with the pictures), 2 or 3 options with what each means for players,
   the one you suggest, and one clear question. With no PR yet, open a draft and ask there. Then report to the
   coordinator, who links the comment in #321 so all waiting questions are in one list. Go on only after the owner's
   answer, and note the answer and what was done in the PR.
9. Agents and the owner post from the same GitHub account: every comment an agent writes on a PR or an issue starts
   with "🤖". A comment without it is the owner's.

## Key Rules (Current)

- `docs/features.md` is the catalogue of race rules (#311): one id per feature, carried as `[id]` in the titles of the
  tests that guard it (`git grep '\[drafting\]'`), and `tools/features.test.ts` fails when the two disagree. A new rule
  gets an entry there, a tagged test and a line in its history.
- **Changing a rule** (#311). The game has one set of rules, the live code in `src/game/systems/` (`movement_system.ts`,
  `draft_system.ts`, `track_index.ts`, `resource_system.ts`, `bend_wear.ts`) and the engine. No code keeps an older
  behaviour, and players never choose or see one. In one PR:
  1. Edit the live code and its tests.
  2. Set `RULES_ID` in `src/game/rules/rules_id.ts` to the date the change goes live (add a letter for a second one that day). It is an internal mark on stored
     races, never shown to a player, and code may only ask "the same as mine or not".
  3. Regenerate the golden file: `npx tsx tools/rules_golden.ts`. It holds positions with their targets and prices, and whole
     races (turn order, setup and pit actions, the finish); `rules_golden.test.ts` replays them, and the tool refuses to
     change a recorded entry while the id is the same. A golden test that fails after a refactor found a rule you
     changed by accident. Tuning the bots' moves changes no rule and needs no new id; tuning the setup they start with
     (`bestSetup`, run by `createRace`) does, since a stored race is replayed from it.
  4. Update the feature's entry and its history line in `docs/features.md`, the doc section it links to and the diagrams.
  5. Compare with `main`: `tools/bot_bench.ts` and the numbers `feature_reach.test.ts` prints, run on both.
- What a new rules id does (`rules_id.ts`): races stored under any other id (in the history or a browser) keep their result, but
  have no recap or replay (`replayBlock`), and nothing stored is rewritten. A running championship carries on under the
  new rules with its points. A page and a server with different ids do not play together: the server answers 426 to create,
  join and upload (`requirePageRules` in `backend/src/server.ts`; a browser that names no id is an old page), and the page
  reads `rulesId` from `GET /api/v1/server` first (`backend_api.ts`), so it is safe whichever of the two deploys first. So a PR
  preview with other rules is played solo only. The stored field and column are still called
  `rulesVersion` / `rules_version`, so the old rows can be read.
- A car's cap, cycle budget and wear come from `resourcesOf(state, trackIndex)` (compound, worn tires, fuel load, wear by move
  size), never from a constant. The rule diagrams in `tools/diagrams/` put car 1 on soft tires, cap 9
  (`positionOf`); `dismissGridSetup` in `e2e/support/game.ts` closes the grid setup panel that opens on the first turn.
- Worn tires (#283): below 25 / 17 / 10% tire a move costs at most 7 / 6 / 5 points on every compound (`WORN_TIRES`, `moveCap`; empty is
  4), the points for five turns stay, and fuel slows a car only when it is empty. The bots plan with it in one place, `driveOn` in
  `bot_plan.ts` (pace, stops, setup, pushes, Hard's `cellsToFlag`).
- Play order (#138): re-sorted by the standings every round, leader first (`nextTurn` in `race_engine.ts`); the server
  sends `turnOrder`.
- Wear (#297) is the same on every track and at every race length, and no constant may be fitted to either: fuel 0.4% a cell
  (a tank is 250 cells), tire 0.3 / 0.4 / 0.5% a cell (hard / medium / soft), times 1 + (degrees the lane turns in the
  cell / 20)² in a bend (`bend_wear.ts`, `TrackIndex.bendFactor`). A route carries its tire wear, and of two at the same
  price the one with less wear wins. `ResourceRules.laneWear` carries a lap's average by lane to the bots and the HUD
  (`stintEstimate` returns `lapsInside` / `lapsOutside`). The outside lane is for passing and the slipstream only, until
  #267. A known racing gap is a `KNOWN GAP` test (`it.fails`, listed in `docs/bot-system.md`).
- Movement is BFS on `next[]`. Movement rules compare cells by lap position (`lapAhead` in `track_index.ts`), never by
  `forwardIndex`, which repeats on the outer lanes' bends (#114). Laps use `forwardIndex`.
- No sideways lane changes: a lane-change target must be `DIAGONAL_MIN_GAIN` (0.5) ahead by lap position AND in a later
  zone than the start (except `PIT_ENTRY`); a route may still walk a sideways edge on the way (#108).
- Price = cells walked + diagonal lane changes (a change gaining 0.5 lap position or more; a sideways one is paid by
  its cell): one change +1, out and back +2. The search is by price (`searchRoutes` in `movement_system.ts`); see
  `docs/movement-spec.md`.
- A main-lane target is legal when a route over free cells reaches it within the move cap (#102); its price, cells and
  wear are that route's. No cap on how many cars a move passes: they are obstacles the route goes round, paid by its
  lane changes. The target lane is still at most one lane from the start lane.
- Occupied cells are non-traversable for movement target search (except the start cell).
- Drafting (#55, #98): a move that ENDS 1-2 cells behind another car in the same lane (`draftAhead` in `draft_system.ts`,
  judged in `applyAction` after the move) puts the car in the tow: its next move wears less (fuel x0.8, tire x0.9), and
  after 2 such moves in a row (`Car.draftTurns`) a lane change skips the +1 surcharge (`TargetInfo.slingshot`). It is
  judged at the end of the move because every car has moved away by the start of the next turn (a start-of-turn rule
  never fired in a real race). Always on; see `docs/movement-spec.md`. The HUD (#83, #93): a draft chip under the phone's
  top bar, tows drawn on the board, blue streaks behind moves that keep the tow, yellow diamonds for slingshot targets, toasts from
  `feel_events.ts` (`docs/strategy-and-feel.md`).
- Squeeze (#331, "push past" on screen): next to the normal targets, `computeSqueezeTargets` offers the free cells beyond the
  car ahead in the same lane, straight through, at one point a cell and `SQUEEZE_TIRE_PER_CAR` (7%) tire per car passed. A
  cell a normal move reaches stays a normal move. From the `PIT_EXIT` cell it runs along lane 1 at `PIT_JOIN_PRICES`.
- Pit lane rules:
  - Entry only via `PIT_ENTRY` from lane 1 (inner race lane).
  - Pit entry allowed only at distance 1 (no multi-zone jump), and it ends the move (#329): no route from the track runs
    through the pit lane.
  - A car on the track may skip when it has no normal move, only squeezes or the pit entry (`canSkipTurn` in
    `race_engine.ts`, #331, #338): nobody is forced to pay tire or into a stop. Any other target refuses the skip.
  - One box per car (#332): car N uses box N (`TrackCell.box`), entered diagonally from the driving cell before it and left
    diagonally onto the driving cell in front of box N+1. Coming in means a stop: no driving past the own box before it.
  - In the driving lane 1 to `PIT_SPEED` (5) cells a turn (`computePitLaneTargets`), for 0 move points and no wear, never
    through a car: a car right ahead leaves no target, so the car skips.
  - Each track has a pit lane of its own shape (`pit` in `tools/track_specs.ts`), and its length makes a stop take the same
    turns from every box (`validateTrack`).
  - A move that reaches the pit exit carries on, up to 3 cells of lane 1 at `PIT_JOIN_PRICES` (1, 3, 6), on top of the 5.
  - Pit exit can connect to lane 1 (lane adjacency is not enforced for pit exit).

## Lap Counting

- `Car.lapCount` is the number of COMPLETED laps. It increments by exactly one when the car crosses the start line,
  in ANY lane (the line spans the pit lane too, as in F1). No `START_FINISH` landing requirement.
  - Main lanes: `forwardIndex` wraps (from higher to lower) between two non-pit cells.
  - Pit lane: a move along the pit lane that starts before the `PIT_LINE` cell and lands on or beyond it
    (`crossesStartLine` in `move_commit_system.ts`; a box has the `forwardIndex` of the driving cell beside it). The step from lane 1
    onto `PIT_ENTRY`, moves from `PIT_LINE` onward and the pit exit onto lane 1 never credit, so a stop credits one lap.
  - A pit-lane crossing can be the race-finishing one (first car to `raceLaps` wins, in order of crossing).
- Everyone covers the same distance from the start line. The front row starts on the line (`lapCount` 0, already in
  lap 1); cars in the rows behind the line (`forwardIndex` > 0) start at `-1`, and their first crossing (-1 to 0)
  only begins lap 1: silent (no toast, sound or feed line). `lapCountAtSpawn` in `src/game/systems/lap_progress.ts`
  sets it; the winner is the first car with `lapCount >= raceLaps`, so the rear row needs 1-3 cells more.
- Display uses the lap in progress (`lapInProgress`, `hasStartedLap`, `hasFinishedRace` in `lap_progress.ts`): "Lap 1 / 5"
  for pole, "Lap 0 / 5" plus a hint behind the line, "Finished" after the last crossing. Never show a negative lap.
- Standings rank by `lapCount`, then further along the lap by lap position (`rankPosition` in `track_index.ts`: unrounded,
  so two cells of one lane never tie, #114); the HUD gap is that difference in whole cells from the line, `+NL` only
  from a full lap. Level cars keep the round's play order, in the live table, the next round and the results alike
  (`sortCarsByProgress`, #339). Pit cells have their own `forwardIndex` scale, so ranking and gaps project them onto
  lane 1 (`lapPos`). The bots keep `progressOf` (`forwardIndex`).

## Bots

- Levels (`Car.botLevel`, lobby/solo setting `botLevel`: easy | normal | hard, default normal) plus the server's
  AFK `"autopilot"`; `decideBotAction(ctx, state, policy?)` in `src/game/race/race_engine.ts` reads the active car's
  level when no policy is passed. Details, numbers and the personality table: `docs/bot-system.md`.
- The engine is deterministic: no `Math.random` in `src/game` or the backend (Easy's noise is seeded by car state).
- Every race has an integer `seed` (`RaceState.seed`), created only at the boundary (server at race start, `BOT_SEED`
  env pins it; solo in `src/main.ts`, `?seed=N` pins it; 0 = neutral). It decides each bot's personality
  (`personalityOf`), every car's grid slot (`gridSlots`) and the play order (`turnOrderOf`, pole sitter first).
  `src/game/systems/bot_style.ts` is the one place for these.
- Specs that assume car 1 on pole use seed 0 (`?seed=0` solo, `BOT_SEED=0` backend: set in `playwright.config.ts` and
  the `backend:test` script).
- Benchmark: `npx tsx tools/bot_bench.ts [--laps 5,8,12] [--lineup hard,normal,easy,autopilot]`; the ordering
  Hard < Normal < Easy < Autopilot (average finishing position) is asserted by `src/game/race/bot_levels.test.ts`, and
  `bot_personalities.test.ts` guards that no personality dominates. Run it after touching `bot_system.ts`, `bot_plan.ts`
  or `bot_hard.ts`.

## Validation & Tests

- Track validation: `npm run validate:track` (runs `src/validation` tests; also runs before every build)
  - Checks spine lane existence, contiguous forwardIndex, and monotonic `next[]`.
- Tests: `npm test`
- CI: GitHub Actions runs validation, tests, and build (`.github/workflows/ci.yml`).

### Verification

- Why: each e2e page is headless Chromium (software WebGL is heavy: a full-suite run means many pages and used to push the
  machine to load 35-70), and timing-sensitive tests flake under load. A flake under load is never a reason to loosen a test.
- Locally run: `npm test`, `npm run test:coverage`, `npm run lint`, `npm run build`, `npm run typecheck`,
  `npm run backend:test`, `npm run backend:build`, plus ONLY the e2e specs the change touches, one chain at a time. Never the full e2e suite,
  the CI shards or repeat loops (`.claude/hooks/e2e_guard.py` refuses them).
- Test layers, lowest first; put a check in the lowest one that can see the behavior:
  1. engine and systems (`src/game/race/race_engine.test.ts`, `src/game/systems/*.test.ts`): rules;
  2. race session (`src/game/race/race_session.test.ts`, `src/ui/hud_session.test.ts`): the turn loop, HUD data, feel
     events, online state and hold, played through a real race on the real track;
  3. page controller (`src/main.test.ts`, `src/main.multiplayer.test.ts`, the real `index.html` in jsdom with a
     `FakeWebSocket`): routing, lobby screens, mute, turn timer, host skip, disconnects;
  4. backend contract (`backend/test/*`, Fastify `inject`): the API, WebSocket sync, rules, AFK, bots. The race store
     tests (`race_store.test.ts`) also run on a real Postgres when `TEST_DATABASE_URL` is set (#206: `npm run db:up`;
     CI has a Postgres service), next to the pg-mem run; SQL changes get checked there, pg-mem is only the fast default;
  5. e2e (Playwright): whole journeys across pages or sockets, real pointer input, pixels and layout.
- A rule with an effect the player can see needs a reachability check, not only a test on a position you build:
  `src/game/race/feature_reach.test.ts` plays seeded bot-only races (nobody placing cars) and asserts how often each
  rule comes up, in wide bands, and prints the numbers. A new such rule gets a line there. Drafting passed every
  constructed-position test while it fired on 0 of 498 real turns (#98).
- A new e2e test must justify that it needs a real browser (a journey across pages or sockets, real pointer input, or
  pixels); everything else goes in a unit, session, page-controller or contract test.
- One spec: `GITHUB_ACTIONS=true GITHUB_REPOSITORY=pparadis/srp-remake E2E_PORT=5399 E2E_BACKEND_PORT=3311 npx playwright test e2e/track.spec.ts --workers=2`
- The 2 screenshot tests (`track` `race-start.png`, `hud` `race-hud.png`) run only when `CI` is set: their baselines
  match the Chromium build CI installs for the locked Playwright, so they are the final pixel check on the PR.
- CI runs the full suite and the 2 shards (about 2.5 min). Watch it with `gh run watch` (or `gh run watch <id>`).
- The e2e (`--mode test`) build caps the game at 10 fps (`src/game/index.ts`); `npm run probe:cpu` measures the browser CPU
  seconds of a variant (see `tools/cpuProbe.mjs`).

## Common Tasks

1. Regenerate tracks: `npm run gen:tracks` (the specs in `tools/track_specs.ts`; of `oval16_3lanes.json` only the pit lane is written); app icons from `public/icons/icon.svg`: `npm run gen:icons`
2. Validate track: `npm run validate:track`
3. Run tests: `npm test` (frontend), `npm run backend:test` (backend)
4. Multiplayer: run the backend next to the dev server (`npm --prefix backend run dev`); check it with
   `npm run backend:build` (typecheck + bundle).
5. E2E (Playwright, starts backend itself and builds `vite build --mode test` into `dist-e2e/`, served by `vite preview`; always a fresh build, never a reused server, so it cannot be stale): `npm run test:e2e`. Ports: `E2E_PORT` (5173), `E2E_BACKEND_PORT` (3001). `E2E_DEV=1` uses the Vite dev server instead (reused if already running locally). CI shards it: `npm run test:e2e -- --shard=1/2`.

## Troubleshooting

- If a test failure is reported, run `npm test` first to confirm the failure before using `npm run test:coverage`.
- From time to time, run `npm run build` to ensure the full build stays green.
- `npm run deps:check` (#315, by hand, not in CI) says what is behind or vulnerable (npm in root and
  backend, and the Node LTS major) and shows the Postgres major; Dependabot does not follow Node or the Docker images. A
  red dependency PR is handled the week it arrives, or gets an issue naming its blocker.

## TypeScript style

- The reference is the [Google TypeScript style guide](https://google.github.io/styleguide/tsguide.html); a local clone
  is at `/home/pascal/code/styleguide/tsguide.html` (`git pull --ff-only` before reading). It is enforced by
  typescript-eslint with a curated rule set in `eslint.config.js` (not a preset): `npm run lint` must stay at 0 errors,
  and a new rule goes in only once its violations are 0. Enforced today: `interface` over object `type` aliases,
  no `any`, no `public`, no `#private`, no `const enum`, no default export, `Number()` instead of
  `parseInt` / `parseFloat`, `readonly` members that are never reassigned (type-aware), a `default` in every `switch`
  (an exhaustive one ends in `x satisfies never`), the guide's naming (`_name` stays for an unused parameter or an
  ignored destructured name; the bare `_` does not), and a top-level named function is a `function` declaration (a
  nested one may be an arrow, and so may an arrow with a type annotation).
- Tests (`*.test.ts`, `backend/test`, `e2e`) may use top-level arrow helpers.
- Deviation: `export default` in the config files (`vite`, `vitest`, `playwright`, and `neon.ts`), which the tools require.
- Every `.ts` file is type checked (#318): `npm run build` covers `src` and `tools/diagrams`, `npm run backend:build`
  covers `backend/src`, and `npm run typecheck` (in CI) covers the rest with Node types: `tools/` and the root configs
  (`tools/tsconfig.json`), `e2e/` (`e2e/tsconfig.json`) and `backend/test/` (its own `tsconfig.json`). Game code gets
  no Node types, so `process` in `src` stays a build error. A new root `.ts` file is matched by `*.config.ts` or added to
  `tools/tsconfig.json`.
- Type-aware rules run on `src/**`, `backend/**`, `tools/**` and `e2e/**`, not on the root configs (no `tsconfig.json`
  above them includes them).
- Two TypeScripts in the root package (#306): the build runs 7.1 (the alias `@typescript/native`, called by path
  because both packages ship a `tsc`); `typescript` stays 6.0 because typescript-eslint needs it next to its opt-in
  7.1 backend (`EXPERIMENTAL_backend: 'tsgo'` in `eslint.config.js`). Dependabot skips the alias: bump 7.1 by hand.
  VS Code uses its own TypeScript or the workspace's 6.0: for 7's diagnostics, install the "TypeScript 7" extension.
- Single quotes (#74) and the rest of the layout are Prettier's (`.prettierrc.json`): lint-staged runs it on every
  staged file and CI runs `npm run format:check`. The one-off reformat commit is in `.git-blame-ignore-revs`
  (`git config blame.ignoreRevsFile .git-blame-ignore-revs`).
- File names are snake_case (`race_engine.ts`, `race_scene.ts`, `race_engine.test.ts`), even a class's file (#75);
  `tools/file_names.test.ts` fails on a capital letter in a tracked `.ts` name. The `.mjs` scripts in `tools/` and the
  hyphenated e2e specs keep their names.
- No `!` and no object-literal `as` in `src/` and `backend/src/` (#77; tests and `tools/`
  are exempt). A lookup that cannot miss goes through `must(value, 'what')` (`src/game/must.ts`), which throws a clear
  error: DOM parts, `map.get(id)` of an id just read, `array[i]` under `noUncheckedIndexedAccess`. Keep `what` a
  constant in a hot loop (the route search runs for every bot decision). A JSON import is typed by `parseTrack`
  (`src/validation/track_schema.ts`), a Phaser internal by a type guard (`isFrameLimit`), not
  `as unknown as`.

## Conventions

- Use `forwardIndex` for ordering/progress, not `zoneIndex`.
- Keep next[] connectivity and BFS unchanged unless explicitly required.
