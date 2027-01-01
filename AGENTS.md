# AGENTS.md

Project guide for Codex and other automation.

## Repo Overview

- Game prototype in `src/` (Phaser).
- Race engine in `src/game/race/race_engine.ts` (no Phaser): validates and applies a turn, bots, pit penalties,
  laps and winner. Single-player (`RaceScene`) and the multiplayer server (`backend/`) both run it, so a rule
  change goes in `src/game/systems/*` or the engine, with tests, and applies to both.
- Race log (`src/game/race/race_log.ts`): a finished race is replayed from its actions, so a new way to change a race
  must be a logged action.
- Race session (`src/game/race/race_session.ts`, no Phaser): one page's view of the race (the turn loop, the online
  state, the HUD snapshot, feel events, sandbox edits). `RaceScene` only draws it; logic the scene needs goes in the
  session, with tests.
- A new lazy `import()` goes through `importFresh` (`src/ui/lazy.ts`), or a deploy breaks open pages.
- Championship (a season of 4 races, `src/game/season.ts`): solo and in a lobby.
- Backend in `backend/` (Fastify + WebSocket): authoritative lobbies and races; bundles the shared engine. Routes are in
  `backend/src/server.ts`, sockets and timers in `backend/src/realtime.ts`.
- Track data in `public/tracks/`, generator in `tools/`, track validation in `src/validation/`.
- Docs in `docs/`: rules and design the code relies on (`features.md` for the race rules, `movement-spec.md`, `bot-system.md`, ...).
- Rule diagrams in `docs/img/` are generated from the engine (`npm run gen:diagrams`).
- Plans are GitHub issues (label `plan`, plus `in-progress` once started; closed when shipped), not files in the repo.
  A PR for a plan says `Closes #N`; decisions and results go in issue comments.

## Guides

Reference for one area of the code is kept in a skill, so it is only loaded when needed. Claude Code picks one by its
description; any other tool should read the file before working in that area.

- Race rules (`src/game/systems/`, `src/game/race/`, `docs/features.md`): `.claude/skills/race-rules/SKILL.md`
- Bots (`bot_system.ts`, `bot_plan.ts`, `bot_hard.ts`, `bot_style.ts`): `docs/bot-system.md`
- Race screen, HUD, renderer, phones, camera (`src/game/scenes/`, `src/ui/hud.ts`, `style.css`):
  `.claude/skills/race-hud/SKILL.md`
- Online play, lobby settings, backend, realtime, race history (`backend/`, `src/net/`, lobby screens):
  `.claude/skills/online-sessions/SKILL.md`
- Recap page, saved races, board replay, race log, championship, lazy chunks (`race_log.ts`, `season.ts`,
  `src/ui/recap_*`, `replay_*`, `season_*`, `lazy.ts`): `.claude/skills/race-recap/SKILL.md`
- Adding or changing a track, the rule diagrams (`tools/diagrams/`): `.claude/skills/tracks-and-diagrams/SKILL.md`
- Debug overlays, sandbox, frame-rate readout and probes: `.claude/skills/debug-tools/SKILL.md`
- Type checks, `tsconfig*.json`, `eslint.config.js`, TypeScript or lint dependencies:
  `.claude/skills/typescript-setup/SKILL.md`

## Workflow

- After pushing a branch, always open a PR, as a draft (`gh pr create --draft`); do not ask first.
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
   conflicts (`DIRTY`) and puts it back to draft.
   Whoever merged (the coordinator, if the owner did) also updates the plans: remove `in-progress` from what is closed,
   tick the step in the roadmap (#346) and the PR's parent plan, and search open issues for the plan number and for
   removed or renamed names (`gh issue list --state open --search "<text>"`). Fix facts only; what a plan wants is
   the owner's.
3. By default you do not review or merge your own PR, and a merge needs the owner's go-ahead. The owner can say
   otherwise for a PR, a kind of work (dependency updates, say) or a whole plan: the coordinator states that in the
   task, and it covers what the owner named and nothing more. The reviewer reads the code, does not rely on the
   author's report, and breaks new checks on purpose to see them fail.
   A PR stays a draft until the owner's turn: any other open PR is ready to merge. `gh pr ready <n>` is for the
   reviewer (nothing left to fix) or the coordinator, not the author unless the owner lets them merge it, once it is
   reviewed, green, with no question to the owner open, and every commit replays on current `main`
   (`git rebase origin/main` in a scratch worktree; a clean merge is not enough for "Rebase and merge"). New code or
   a new conflict puts it back (`--undo`) until someone but the author has looked. The owner may ready and merge at
   any time: do not undo that. Dependabot PRs are not drafts. To merge:
   `gh pr merge <n> --rebase --match-head-commit <sha>`, then delete the branch and watch CI on `main`. No
   exception lifts the checks: never `--admin`, never merge red.
4. Work only in your own worktree, never in the owner's checkout. Do not touch another agent's worktree, branch, PR
   or process. Remove the throwaway files and worktrees you made.
5. The machine has 4 cores and is shared. Which commands are heavy, when to run one and how (the lock): "Heavy jobs"
   under "Verification" below.
6. Whoever plans the work does not run two tasks that edit the same files at the same time.
   A big change to what the player sees is split before anyone starts (more PRs are fine): each PR changes one thing the
   owner can see and try on its preview and can go live by itself, one after the other where they share files. An author
   whose PR grows past that stops and splits it.
7. Final report: the result first, then the PR number and check status, what was not checked, and what the owner must
   decide. A question that does not block goes to the pinned issue "Open questions for the owner" (#321) through the
   coordinator, so it is not lost in a report.
8. Stop and ask when a pixel baseline differs, a test would have to be loosened, stored data could be lost, or the
   game would get worse for players. The PR's owner keeps the PR a draft, unmerged, and asks in a PR comment
   (`gh pr comment`), in plain English for someone who does not know the code: what happened, the evidence (numbers, the failing output,
   a link to the preview or to the CI artifact with the pictures), 2 or 3 options with what each means for players,
   the one you suggest, and one clear question. With no PR yet, open one and ask there. Then report to the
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
  behaviour: there are no versions of a rule to choose from. Beside the rules are a few named options a player
  switches on for a race, off by default (`docs/features.md`, "Race options"). To add one, add its name and text to
  `src/game/rules/race_options.ts` and read `state.options` where it applies; a change that only acts with an option on
  needs no new id until races have been stored with that option. In one PR:
  1. Edit the live code and its tests.
  2. Set `RULES_ID` in `src/game/rules/rules_id.ts` to the date the change goes live (add a letter for a second one that day). It is an internal mark on stored
     races, never shown to a player, and code may only ask "the same as mine or not".
  3. Regenerate the golden file: `npx tsx tools/rules_golden.ts`. It holds positions with their targets and prices, and whole
     races (turn order, setup and pit actions, the finish); `rules_golden.test.ts` replays them, and the tool refuses to
     change a recorded entry while the id is the same. A golden test that fails after a refactor found a rule you
     changed by accident. Tuning the bots' moves changes no rule and needs no new id; tuning the setup they start with
     (`bestSetup`, run by `createRace`) does, since a stored race is replayed from it.
  4. Update the feature's entry and its history line in `docs/features.md`, the doc section it links to and the diagrams.
  5. Compare with `main`: push, run `gh workflow run measure.yml -f after=<branch> -f full=true` (the full `npm run measure`,
     `tools/measure.ts`, #371, on GitHub) and paste the table of its summary in the PR or
     the proposal (a change to the bots only needs it too). What it does not count is in the numbers
     `feature_reach.test.ts` prints.
- What a new rules id does (`rules_id.ts`): races stored under any other id (in the history or a browser) keep their result, but
  have no recap or replay (`replayBlock`), and nothing stored is rewritten. A running championship carries on under the
  new rules with its points. A page and a server with different ids do not play together: the server answers 426 to create,
  join and upload (`requirePageRules` in `backend/src/server.ts`; a browser that names no id is an old page), and the page
  reads `rulesId` from `GET /api/v1/server` first (`backend_api.ts`), so it is safe whichever of the two deploys first. So a PR
  preview with other rules is played solo only. The stored field and column are still called
  `rulesVersion` / `rules_version`, so the old rows can be read.
- The rules themselves are in `docs/features.md`; read the race-rules guide before touching them. Easy to get wrong:
  - The engine is deterministic: no `Math.random` in `src/game` or the backend. Chance comes from the race's `seed`,
    created only at the boundary (server, `src/main.ts`).
  - Movement is BFS on `next[]`; keep that and `next[]` connectivity unchanged unless explicitly required. Movement and
    standings compare cells by lap position (`lapAhead` and `rankPosition` in `track_index.ts`), since `forwardIndex`
    repeats on the outer lanes' bends; laps and the bots' `progressOf` use `forwardIndex`. Never order by `zoneIndex`.
  - A car's cap, cycle budget and wear come from `resourcesOf(state, trackIndex)`, never from a constant.
  - `Car.lapCount` is the number of COMPLETED laps, in any lane, the pit lane too. A car behind the line starts at -1;
    never show a negative lap.

## Validation & Tests

- Track validation: `npm run validate:track` (runs `src/validation` tests; also runs before every build)
  - Checks spine lane existence, contiguous forwardIndex, and monotonic `next[]`.
- Tests: `npm test`
- CI: GitHub Actions runs validation, tests, and build (`.github/workflows/ci.yml`).

### Verification

- Why: each e2e page is headless Chromium (software WebGL is heavy: a full-suite run means many pages and used to push the
  machine to load 35-70), and timing-sensitive tests flake under load. A flake under load is never a reason to loosen a test.

#### Heavy jobs

A command is **heavy** if it opens a browser, or keeps several cores busy for more than about 15 seconds.

| Group           | Commands                                                                                                                                                                                                               | Rule                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **Light**       | `lint`, `typecheck`, `format:check`, `validate:track`, the test files of what you changed (`npm test -- src/x.test.ts`), `backend:test`, `backend:build`                                                               | Run any time, no lock                                      |
| **Heavy**       | all unit tests (`npm test`), `test:coverage`, `build`, one e2e spec, `check:screens`, `probe:cpu`, a race run (`measure`) of up to 1 minute                                                                            | One at a time, with the lock, and only when needed (below) |
| **GitHub only** | the full e2e suite (`gh workflow run browser.yml --ref <branch>`), a full race run (`gh workflow run measure.yml -f after=<branch> -f full=true`), repeat runs to find a flaky test (no workflow: ask the coordinator) | Never on this PC                                           |

- The lock: `flock /tmp/srp-remake-heavy.lock <command>`, with environment variables before `flock`. A chain under one
  lock (`sh -c '... && ...'`) may hold light commands if one of its parts is heavy.
- While working: only light commands.
- Before a push: light commands, plus the one e2e spec or screen the change touches. Then push the draft PR: GitHub runs
  all tests, coverage, builds and the smoke set.
- A heavy command in full locally: only to track down something GitHub reported, or when GitHub is down.
- Reviewers read GitHub's result for that commit and do not run the suite again. Breaking a check on purpose needs only
  that test file.
- At most two agents with heavy work at a time.
- `.claude/hooks/e2e_guard.py` refuses a heavy command without the lock, a light one with it, the full e2e suite,
  shards, repeat loops and `measure --full`. It only sees what an agent types: git hooks (husky, lint-staged) and CI do not go
  through it.

#### Browser tests

Two screens are checked, the ones the owner plays on: a PC at 1920x1080 and an iPhone 17 held sideways (874x288, notch
and home bar). Other phones and tablets keep working as they do, but nobody checks them.

- **Every push:** `check` in `ci.yml` runs the five journeys tagged `@smoke`: does the game work?
- **When a change needs it:** a PR that changes what the player sees, touches or does online. The reviewer starts
  `gh workflow run browser.yml --ref <branch>` (every e2e spec and the screen check) once, before `gh pr ready`, and
  says so in the PR. Look at the screen pictures: they are compared with nothing.
- **Once a day:** `browser.yml` runs on `main`; a failure opens or updates one issue, and stops nobody.
- No new test tool, check or screen size unless the owner asks for it, or the same kind of bug reached the owner twice.
  The owner is asked about the game, not about tests.

#### Tests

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
- Specs that assume car 1 on pole use seed 0 (`?seed=0` solo, `BOT_SEED=0` backend: set in `playwright.config.ts` and
  the `backend:test` script). `dismissGridSetup` in `e2e/support/game.ts` closes the grid setup panel that opens on the
  first turn.
- One spec: `GITHUB_ACTIONS=true GITHUB_REPOSITORY=pparadis/srp-remake E2E_PORT=5399 E2E_BACKEND_PORT=3311 flock /tmp/srp-remake-heavy.lock npx playwright test e2e/track.spec.ts --workers=2`
- The 2 screenshot tests (`track` `race-start.png`, `hud` `race-hud.png`) run only when `CI` is set: their baselines
  match the Chromium build CI installs for the locked Playwright: they run in `browser.yml`, and in the smoke set never.
- Watch a run with `gh run watch` (or `gh run watch <id>`).
- The e2e (`--mode test`) build caps the game at 10 fps (`src/game/index.ts`); `npm run probe:cpu` measures the browser CPU
  seconds of a variant (see `tools/cpuProbe.mjs`).

## Common Tasks

1. Regenerate tracks: `npm run gen:tracks` (the specs in `tools/track_specs.ts`; of `oval16_3lanes.json` only the pit lane is written); app icons from `public/icons/icon.svg`: `npm run gen:icons`
2. Validate track: `npm run validate:track`
3. Run tests: `npm test` (frontend), `npm run backend:test` (backend)
4. Multiplayer: run the backend next to the dev server (`npm --prefix backend run dev`); check it with
   `npm run backend:build` (typecheck + bundle).
5. E2E (Playwright, starts backend itself and builds `vite build --mode test` into `dist-e2e/`, served by `vite preview`; always a fresh build, never a reused server, so it cannot be stale): `npm run test:e2e <spec>` (the full suite is GitHub's, see "Browser tests"). Ports: `E2E_PORT` (5173), `E2E_BACKEND_PORT` (3001). `E2E_DEV=1` uses the Vite dev server instead (reused if already running locally).

## Troubleshooting

- If a test failure is reported, confirm it first with that test file, before `npm test` or `npm run test:coverage`.
- `npm run deps:check` (#315, by hand, not in CI) says what is behind or vulnerable (npm in root and
  backend, and the Node LTS major) and shows the Postgres major; Dependabot does not follow Node or the Docker images. A
  red dependency PR is handled the week it arrives, or gets an issue naming its blocker.

## TypeScript style

- The [Google TypeScript style guide](https://google.github.io/styleguide/tsguide.html), enforced by `npm run lint`
  (`eslint.config.js`), which must stay at 0 errors; layout is Prettier's (`npm run format:check`). Setup details are in
  the typescript-setup guide.
- Lint does not check these: an exhaustive `switch` ends in `default` with `x satisfies never`; file names are
  snake_case (`tools/file_names.test.ts`), even a class's file (#75). The `.mjs` scripts in `tools/` and the hyphenated e2e
  specs keep their names.
- No `!` and no object-literal `as` in `src/` and `backend/src/` (tests and `tools/` are exempt): a lookup that cannot
  miss goes through `must(value, 'what')` (`src/game/must.ts`).
