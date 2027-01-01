---
name: race-recap
description: Recap and replay guide: the race log and replayRace, raceRecap, the recap page and its routes, saved races, the online recap route, the board replay, the championship, lazy chunks. Read before changing race_log.ts, season.ts, src/ui/recap_*, replay_*, season_*, lazy.ts, adding a lazy import or a way to change a race, or how a finished race is saved.
---

# Race recap and replay

- Race log in `src/game/race/race_log.ts` (#169): a race is `{ seats, raceLaps, seed, rulesVersion, grid?, options?, actions }` (`grid`: a season's reversed grid; `options`: the race options that were on; `rulesVersion`: the rules id it was played under, see "Changing a rule"), and
  `replayRace` rebuilds every state from it (the engine is deterministic). The solo session (`raceLog()`, null online
  and after a sandbox edit) and the server (`ServerRace.log`, never in the public lobby) log each action `applyAction`
  accepts. A new way to change a race must be a logged action, or the replay tests (`race_log.test.ts`, the session
  test, `backend/test/race_log.contract.test.ts`) fail.
- Lazy chunks and deploys: the game, the recap and the replay are lazy chunks with hashed names, and a deploy removes the
  old ones, so a page loaded before it (an open tab, a home-screen app on an older copy) fails with "Importing a module
  script failed". Every lazy `import()` in `main.ts` goes through `importFresh` (`src/ui/lazy.ts`): it reloads the page
  once (the guard is a timestamp in `sessionStorage`), and if the chunk is still missing a moment later it says "A new
  version was deployed: reload the page." instead of looping. A new lazy import uses it too, unless all it loads is a line of information (`src/ui/laps_hint.ts`, #297, fails quietly: a reload would wipe a half filled setup).
- `replaySteps` gives each step's before, after and engine
  result; `raceRecap(ctx, log, nameOf)` (`src/game/systems/race_recap.ts`) turns that into the recap data: per car
  (place, grid setup, pit choices, moves with exact move points, passes) and per turn (the feed lines too, from
  `feedLines`). The recap page (`src/ui/recap_page.ts`, route `/recap/:id`, screen `recap`) shows the summary, a car's
  moves and pit choices and the turn by turn; names go in with `textContent`. A finished solo race is saved by
  `main.ts` (`saveRace` in `src/ui/recap_store.ts`: the last 10 in `localStorage["srp:races"]`, the scene sends the log
  in `srp:race-finished`), listed on the home screen and opened from the results screen; `recap_load.ts` builds the
  recap lazily so the engine is not in the first bundle. Online: `GET /lobbies/:id/recap` (bearer player token) gives `{ log,
names, trackId }` to a seated player once somebody has won (409 before, 401 bad token); the client asks for it as
  `srp:race-finished` arrives (`saveOnlineRace` in `main.ts`) and saves it like a solo race, so the Recap button shows
  once it is there. Reading a recap keeps the online session: Back returns to the lobby. The board replay (route
  `/recap/:id/board`, "Watch on the board" on the recap page) runs the race scene as a spectator of an online race:
  `replay_load.ts` dresses every replayed state as the server's lobby state (round-trips through `toEngineRace`), and
  `main.ts` sends them as `srp:backend-lobby-state` (`localPlayerId` empty: nobody is in control) from the replay bar
  (buttons, Left/Right, Play: `src/ui/replay_bar.ts`, #202; `main.ts` keeps `openReplay`, which opens the game; a public
  race becomes a `SavedRace` in `src/ui/remote_race.ts`). While a replay runs the live online events are not forwarded to the scene and the scene's
  `srp:race-finished` is ignored. Stepping back is a state change like any other: the cars glide back, the feed is the
  live feed's diff.

## Championship (#273)

- A solo season of the 4 races of `SEASON_CALENDAR` (`src/game/season.ts`, pure, no engine; the browser's copy is `src/ui/season_store.ts`): one human (car 1) against
  the same named bots with a pinned style (`SeasonDriver`), F1 points, a tie to the most wins, then count-back, then the
  last race. It lives in `localStorage["srp:championship"]` (one at a time; one from before #311 is read from `srp:season`, which is never written) and keeps each race's finishing order itself
  (`result.order`, the recap's places from `RaceSession.recapInfo().order` = `finishOrder`), so the table outlives the
  saved races (only the last 10 are kept); a result links to its recap while that saved race still exists.
  `loadSeason` drops a broken one. One started before a rule change carries on under the new rules, with its points.
- A season race is built from the season, never from the race setup (a new way to start a race from the season goes
  through it too): `getComposition()` in `main.ts` gives its
  track, laps, seed and bots, and `seasonCars()` pins names, styles (`RaceSeat.style`) and the grid on the session
  (`RaceSessionSetup.names/styles/grid`, through the `REG_SEASON_CARS` registry key). The cars and bot level are the
  race setup's when "Start championship" is pressed. The grid of race 3 is the
  standings reversed (`seasonGrid`): `createRace(..., grid)` and `RaceLog.grid` take it, `replayRace` and the upload
  accept it (`createRace` refuses a grid that is not one slot per car, so a bad upload is a 400).
- No restart: Next race marks the race `started`; one that is not finished (back, the tab closed and reopened) is
  scored as a forfeit by `forfeitUnfinished` (the human last, the bots keep their order), at page load and when the
  race screen is left. Pages: the home card (`season_card.ts`), the results line, the standings (`season_page.ts`,
  route `/season`).
- The solo season is local; the lobby season is the server's (see the online-sessions skill) and the page only shows
  it: `/season` shows `lastLobby.season` while online (Back returns to the lobby), the results line is
  `seasonResultLine(season, lastRaceWithAResult, mySeatCarId)`, and the host's Play again reads "Next race" (the
  Next race button of the solo card is hidden online).
