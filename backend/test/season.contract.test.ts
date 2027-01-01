import assert from 'node:assert/strict';
import test from 'node:test';
import {
  newSeason,
  parseSeason,
  SEASON_CALENDAR,
  seasonStandings,
  startSeasonRace,
  type Season
} from '../../src/game/season';
import { LobbyStore } from '../src/lobby_store.js';
import { MemoryRaceStore, type RaceStore } from '../src/race_store.js';
import { createApp } from '../src/server.js';
import type { PublicLobby } from '../src/types.js';
import { bearer, playRaceToEnd, BASE_CONFIG as TEST_CONFIG } from './helpers.js';

// A lobby's championship (#273): the host switches `season`, the server keeps the standings, the same seats race the
// calendar, and a season is picked up again by its id.
const SETTINGS = { totalCars: 3, humanCars: 1, botCars: 2, turnTimerSec: 0, season: true };

async function start(t: test.TestContext, raceStore: RaceStore = new MemoryRaceStore()) {
  const lobbyStore = new LobbyStore();
  const app = await createApp(TEST_CONFIG, { logger: false, lobbyStore, raceStore });
  t.after(() => app.close());
  const post = (url: string, payload: object, token?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/v1${url}`,
      payload,
      headers: token ? bearer(token) : {}
    });
  const create = async (extra: object = {}) => {
    const res = await post('/lobbies', { name: 'Host', settings: SETTINGS, ...extra });
    return { res, ...(res.json() as { lobby: PublicLobby; playerToken: string }) };
  };
  const begin = async (lobbyId: string, playerToken: string) => {
    const res = await post(`/lobbies/${lobbyId}/start`, {}, playerToken);
    assert.equal(res.statusCode, 200);
    return (res.json() as { lobby: PublicLobby }).lobby;
  };
  return { app, lobbyStore, raceStore, post, create, begin };
}

test('a championship lobby races the calendar: race 1 is pinned, its result is scored and kept', async (t) => {
  const { lobbyStore, raceStore, post, create, begin, app } = await start(t);
  const { lobby, playerToken } = await create();
  const started = await begin(lobby.lobbyId, playerToken);
  const season = started.season!;
  assert.deepEqual(
    [started.settings.trackId, started.settings.raceLaps],
    [SEASON_CALENDAR[0]!.trackId, SEASON_CALENDAR[0]!.raceLaps]
  );
  assert.equal(started.raceState!.seed, season.races[0]!.seed);
  assert.deepEqual(
    season.drivers.map((d) => [d.carId, d.human]),
    [
      [1, true],
      [2, false],
      [3, false]
    ]
  );
  assert.equal(season.drivers[0]!.name, 'Host');
  assert.ok(season.races[0]!.started);

  await playRaceToEnd(app, lobby.lobbyId, playerToken, 'season');
  const after = lobbyStore.getLobby(lobby.lobbyId)!.season!;
  assert.equal(after.races[0]!.result?.order.length, 3);
  assert.ok(after.races[0]!.result?.savedRaceId); // the recap of it is stored
  // persisted under its id, and what is stored is a season the page can read
  await new Promise((resolve) => setImmediate(resolve));
  const stored = parseSeason(await raceStore.loadSeason(season.id));
  assert.deepEqual(stored, after);

  // the next race: the lobby shows its track, and the seats and the points stay
  const reset = await post(`/lobbies/${lobby.lobbyId}/reset`, {}, playerToken);
  assert.equal(reset.statusCode, 200);
  const waiting = (reset.json() as { lobby: PublicLobby }).lobby;
  assert.equal(waiting.settings.trackId, SEASON_CALENDAR[1]!.trackId);
  // the cars, the bots and the track are fixed from now on; the timer is not
  const patch = (settings: object) =>
    app.inject({
      method: 'PATCH',
      url: `/api/v1/lobbies/${lobby.lobbyId}/settings`,
      headers: bearer(playerToken),
      payload: { settings }
    });
  assert.equal((await patch({ botLevel: 'easy' })).statusCode, 409);
  assert.equal((await patch({ botCars: 1, totalCars: 2 })).statusCode, 409);
  assert.equal((await patch({ season: false })).statusCode, 409);
  assert.equal((await patch({ turnTimerSec: 30 })).statusCode, 200);
  const second = await begin(lobby.lobbyId, playerToken);
  assert.equal(second.season!.id, season.id);
  assert.deepEqual(
    second.season!.drivers.map((d) => d.name),
    season.drivers.map((d) => d.name)
  );
  assert.equal(second.raceState!.seed, season.races[1]!.seed);
});

test('a championship is resumed by its id: 404 unknown, 409 live or finished, 503 store down', async (t) => {
  const { create, begin, lobbyStore, raceStore, post } = await start(t);
  const { lobby, playerToken } = await create();
  const season = (await begin(lobby.lobbyId, playerToken)).season!;
  await new Promise((resolve) => setImmediate(resolve));
  const resume = (id: string) => post('/lobbies', { name: 'Back', resumeSeasonId: id });

  assert.equal((await resume('nope')).statusCode, 404);
  assert.equal((await resume(season.id)).statusCode, 409); // a live lobby already holds it

  // the lobby goes away (host leaves): the same id now resumes, the running race counted as a forfeit
  lobbyStore.forfeitSeason(lobby.lobbyId);
  await raceStore.saveSeason(lobbyStore.getLobby(lobby.lobbyId)!.season!);
  lobbyStore.deleteLobby(lobby.lobbyId);
  const res = await resume(season.id);
  assert.equal(res.statusCode, 201);
  const resumed = (res.json() as { lobby: PublicLobby }).lobby;
  assert.equal(resumed.season!.races[0]!.result?.forfeit, true);
  assert.equal(resumed.settings.season, true);
  assert.equal(resumed.settings.trackId, SEASON_CALENDAR[1]!.trackId);
  assert.equal(resumed.status, 'WAITING');

  const done: Season = {
    ...season,
    id: 'finished',
    races: season.races.map((race) => ({
      ...race,
      result: { order: [1, 2, 3], savedRaceId: null }
    }))
  };
  await raceStore.saveSeason(done);
  assert.equal((await resume('finished')).statusCode, 409);
  // started before the rules changed (its row still names them): it carries on, with its points (#311)
  const order = [2, 1, 3];
  const old = {
    ...season,
    id: 'old',
    rulesVersion: 'v4',
    races: season.races.map((race, i) =>
      i === 0 ? { ...race, result: { order, savedRaceId: null } } : race
    )
  };
  await raceStore.saveSeason(old);
  const carriedOn = await resume('old');
  assert.equal(carriedOn.statusCode, 201);
  const next = (carriedOn.json() as { lobby: PublicLobby }).lobby;
  assert.deepEqual(next.season!.races[0]!.result?.order, order);
  assert.equal(next.settings.trackId, SEASON_CALENDAR[1]!.trackId);

  const down = await start(t, {
    insert: () => Promise.reject(new Error('asleep')),
    list: () => Promise.reject(new Error('asleep')),
    get: () => Promise.reject(new Error('asleep')),
    saveSeason: () => Promise.reject(new Error('asleep')),
    loadSeason: () => Promise.reject(new Error('asleep')),
    close: () => Promise.resolve()
  });
  assert.equal(
    (await down.post('/lobbies', { name: 'Back', resumeSeasonId: 'any' })).statusCode,
    503
  );
});

test('a seat keeps its points: a bot fills it when nobody sits there, a newcomer inherits it', async (t) => {
  const { lobbyStore, raceStore, post, create, begin } = await start(t);
  const pair = { ...SETTINGS, totalCars: 3, humanCars: 2, botCars: 1 };
  const row = (season: Season, carId: number) =>
    seasonStandings(season).find((r) => r.driver.carId === carId)!;
  // the lobby ends with its race running (a forfeit); a new one carries the championship on
  const close = async (lobbyId: string) => {
    const kept = lobbyStore.forfeitSeason(lobbyId)!;
    await raceStore.saveSeason(kept);
    delete lobbyStore.getLobby(lobbyId)!.season; // the lobby no longer holds it
    return kept;
  };
  const resume = async (id: string, name: string) => {
    const res = await post('/lobbies', { name, resumeSeasonId: id });
    assert.equal(res.statusCode, 201);
    return res.json() as { lobby: PublicLobby; playerToken: string };
  };

  const first = await create({ settings: pair });
  await post(`/lobbies/${first.lobby.lobbyId}/join`, { name: 'Guest' });
  const season = (await begin(first.lobby.lobbyId, first.playerToken)).season!;
  const forfeited = await close(first.lobby.lobbyId);

  // resumed with the host alone: car 2 is a bot under its old name, and the table is as it was
  const alone = await resume(season.id, 'Back');
  const raced = (await begin(alone.lobby.lobbyId, alone.playerToken)).season!;
  const seat = lobbyStore.getLobby(alone.lobby.lobbyId)!.race!.seats[1]!;
  assert.equal(seat.playerId, null);
  assert.equal(seat.name, 'Guest');
  assert.equal(row(raced, 2).points, row(forfeited, 2).points);
  assert.equal(raced.races[0]!.result?.forfeit, true);
  await close(alone.lobby.lobbyId);

  // resumed again, and somebody new joins before the race: they sit in seat 2 with its name and points
  const again = await resume(season.id, 'Back');
  await post(`/lobbies/${again.lobby.lobbyId}/join`, { name: 'Newbie' });
  const before = lobbyStore.getLobby(again.lobby.lobbyId)!.season!;
  const next = (await begin(again.lobby.lobbyId, again.playerToken)).season!;
  assert.equal(next.drivers[1]!.name, 'Newbie');
  assert.equal(row(next, 2).points, row(before, 2).points);
  assert.equal(next.races[1]!.started, true);
});

async function until(done: () => boolean) {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 5));
}

test('a finished lobby nobody is connected to does not keep its championship (#273)', async (t) => {
  const store = new MemoryRaceStore();
  let stuck = false;
  const lagging = Object.create(store) as MemoryRaceStore;
  // once `stuck`, a save never lands: the store stays behind the lobby
  lagging.saveSeason = (season) => (stuck ? new Promise<void>(() => {}) : store.saveSeason(season));
  const lobbyStore = new LobbyStore();
  const app = await createApp(
    { ...TEST_CONFIG, HOST_GRACE_SECONDS: 0.05 },
    { logger: false, lobbyStore, raceStore: lagging }
  );
  t.after(() => app.close());
  await app.ready();
  const post = (url: string, payload: object, token?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/v1${url}`,
      payload,
      headers: token ? bearer(token) : {}
    });
  const begin = async () => {
    const created = (await post('/lobbies', { name: 'Host', settings: SETTINGS })).json() as {
      lobby: PublicLobby;
      playerToken: string;
    };
    const { lobbyId } = created.lobby;
    const socket = await app.injectWS(`/ws?lobbyId=${lobbyId}&playerToken=${created.playerToken}`);
    const started = await post(`/lobbies/${lobbyId}/start`, {}, created.playerToken);
    const id = (started.json() as { lobby: PublicLobby }).lobby.season!.id;
    const resume = () => post('/lobbies', { name: 'Back', resumeSeasonId: id });
    return { lobbyId, playerToken: created.playerToken, socket, resume };
  };

  // the host drops mid-race and the grace runs out
  const dropped = await begin();
  assert.equal((await dropped.resume()).statusCode, 409); // in a race
  dropped.socket.terminate();
  await until(() => lobbyStore.getLobby(dropped.lobbyId)!.status === 'FINISHED');
  const results = await Promise.all([dropped.resume(), dropped.resume()]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 409]);
  const made = (results.find((r) => r.statusCode === 201)!.json() as { lobby: PublicLobby }).lobby;
  assert.equal(made.season!.races[0]!.result?.forfeit, true);
  assert.equal(lobbyStore.getLobby(dropped.lobbyId), undefined);
  assert.equal((await dropped.resume()).statusCode, 409); // the new lobby is waiting

  // a finished race: refused while somebody is still there, and the result the store has not got yet is kept
  const raced = await begin();
  stuck = true;
  await playRaceToEnd(app, raced.lobbyId, raced.playerToken, 'season');
  const result = lobbyStore.getLobby(raced.lobbyId)!.season!.races[0]!.result;
  assert.ok(result);
  assert.equal((await raced.resume()).statusCode, 409);
  raced.socket.terminate();
  await until(() => !lobbyStore.getLobby(raced.lobbyId)!.players[0]!.connected);
  const res = await raced.resume();
  assert.equal(res.statusCode, 201);
  assert.deepEqual((res.json() as { lobby: PublicLobby }).lobby.season!.races[0]!.result, result);
  assert.equal(lobbyStore.getLobby(raced.lobbyId), undefined);
});

test('two requests that resume one championship at once make one lobby, not two', async (t) => {
  const store = new MemoryRaceStore();
  const slow = Object.create(store) as MemoryRaceStore;
  slow.loadSeason = async (id) => {
    await new Promise((resolve) => setTimeout(resolve, 20)); // both have asked before either answer
    return store.loadSeason(id);
  };
  const { post, raceStore } = await start(t, slow);
  const season = startSeasonRace(newSeason(5, 1, 'normal', 1000, 1, 'shared'), 0);
  await raceStore.saveSeason(season);
  const results = await Promise.all([
    post('/lobbies', { name: 'A', resumeSeasonId: 'shared' }),
    post('/lobbies', { name: 'B', resumeSeasonId: 'shared' })
  ]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 409]);
  const refused = results.find((r) => r.statusCode === 409)!;
  assert.equal((refused.json() as { code?: string }).code, 'season_running');
});

test('race options (#267): set by the host, fixed for the season, kept by the race and its history', async (t) => {
  const { app, lobbyStore, raceStore, post, create, begin } = await start(t);
  const { lobby, playerToken } = await create();
  const patch = (settings: object) =>
    app.inject({
      method: 'PATCH',
      url: `/api/v1/lobbies/${lobby.lobbyId}/settings`,
      headers: bearer(playerToken),
      payload: { settings }
    });
  assert.equal(lobby.settings.options, undefined);
  assert.equal((await patch({ options: ['push'] })).statusCode, 400);
  const on = (await patch({ options: ['corners'] })).json() as { lobby: PublicLobby };
  assert.deepEqual(on.lobby.settings.options, ['corners']);

  const started = await begin(lobby.lobbyId, playerToken);
  assert.deepEqual(started.raceState!.options, ['corners']);
  assert.deepEqual(started.season!.options, ['corners']);
  await playRaceToEnd(app, lobby.lobbyId, playerToken, 'options');
  await new Promise((resolve) => setImmediate(resolve));
  const [summary] = await raceStore.list(1);
  assert.deepEqual(summary!.options, ['corners']);
  assert.deepEqual((await raceStore.get(summary!.id))!.log.options, ['corners']);

  await post(`/lobbies/${lobby.lobbyId}/reset`, {}, playerToken);
  assert.equal((await patch({ options: [] })).statusCode, 409);
  assert.equal((await patch({ options: ['corners'], turnTimerSec: 30 })).statusCode, 200);

  // a resumed season brings its options
  delete lobbyStore.getLobby(lobby.lobbyId)!.season;
  const resumed = await create({ resumeSeasonId: started.season!.id });
  assert.deepEqual(resumed.lobby.settings.options, ['corners']);
});
