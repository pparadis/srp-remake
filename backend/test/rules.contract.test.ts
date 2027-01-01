import assert from 'node:assert/strict';
import { RULES_ID } from '../../src/game/rules/rules_id.js';
import test from 'node:test';
import { LobbyStore } from '../src/lobby_store.js';
import { createApp, MAX_DEDUPED_RESULTS } from '../src/server.js';
import type { RaceState } from '../src/types.js';
import {
  bearer,
  legalMove,
  playRaceToEnd,
  readLobby,
  BASE_CONFIG as TEST_CONFIG
} from './helpers.js';

async function startRace(
  settings: Record<string, number> = { totalCars: 2, humanCars: 1, botCars: 1, raceLaps: 3 }
) {
  const app = await createApp(TEST_CONFIG, { logger: false });
  const createdRes = await app.inject({
    method: 'POST',
    url: '/api/v1/lobbies',
    payload: { name: 'Host', settings }
  });
  const created = createdRes.json() as { lobby: { lobbyId: string }; playerToken: string };
  const startRes = await app.inject({
    method: 'POST',
    url: `/api/v1/lobbies/${created.lobby.lobbyId}/start`,
    headers: bearer(created.playerToken)
  });
  assert.equal(startRes.statusCode, 200);
  const raceState = (startRes.json() as { lobby: { raceState: RaceState } }).lobby.raceState;
  const submit = (action: unknown, clientCommandId: string, revision = 0) =>
    app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${created.lobby.lobbyId}/turns`,
      headers: bearer(created.playerToken),
      payload: { clientCommandId, revision, action }
    });
  return { app, lobbyId: created.lobby.lobbyId, token: created.playerToken, raceState, submit };
}

test('rejects illegal actions without touching the race [skip-only-when-stuck]', async (t) => {
  const { app, lobbyId, token, raceState, submit } = await startRace();
  t.after(() => app.close());
  const hostSetup = raceState.cars[0]!.setup;
  const legal = legalMove(raceState);
  assert.equal(legal.type, 'move');

  const cases: Array<[string, unknown, string]> = [
    ['unreachable cell', { type: 'move', targetCellId: 'Z16_L3_00' }, 'invalid_target'],
    ['unknown cell', { type: 'move', targetCellId: 'nowhere' }, 'invalid_target'],
    ['skip while moves are available', { type: 'skip' }, 'moves_available'],
    [
      'pit on a normal cell',
      {
        type: 'pit',
        targetCellId: legal.type === 'move' ? legal.targetCellId : '',
        setup: hostSetup
      },
      'not_pit_box'
    ]
  ];
  for (const [label, action, reason] of cases) {
    const res = await submit(action, `bad-${label}`);
    assert.equal(res.statusCode, 409, label);
    assert.deepEqual(
      { ok: false, error: 'invalid_action', reason, revision: 0 },
      (({ ok, error, reason: r, revision }) => ({ ok, error, reason: r, revision }))(res.json())
    );
  }

  // Nothing moved, no turn was consumed, and the host can still play a legal move.
  const lobby = await readLobby(app, lobbyId, token);
  assert.equal(lobby.revision, 0);
  assert.equal(lobby.raceState.turnIndex, 0);
  assert.equal(lobby.raceState.activeSeatIndex, 0);
  assert.deepEqual(lobby.raceState.cars, raceState.cars);
  assert.equal((await submit(legal, 'good-move')).statusCode, 200);
});

test('a rejected action is deduped: the same command id replays the same rejection', async (t) => {
  const { app, submit } = await startRace();
  t.after(() => app.close());

  const first = await submit({ type: 'move', targetCellId: 'Z16_L3_00' }, 'same-id');
  const second = await submit({ type: 'move', targetCellId: 'Z16_L3_00' }, 'same-id');

  assert.equal(first.statusCode, 409);
  assert.deepEqual(second.json(), first.json());
});

test('malformed turn payloads are a 400, not a server error', async (t) => {
  const { app, raceState, submit } = await startRace();
  t.after(() => app.close());
  const target = legalMove(raceState);
  assert.equal(target.type, 'move');

  const noSetup = await submit({ type: 'pit', targetCellId: 'BOX_01' }, 'no-setup');
  const noTarget = await submit({ type: 'move' }, 'no-target');
  const badType = await submit({ type: 'teleport', targetCellId: 'Z02_L1_00' }, 'bad-type');

  assert.deepEqual([noSetup.statusCode, noTarget.statusCode, badType.statusCode], [400, 400, 400]);
  assert.equal((noSetup.json() as { error: string }).error, 'invalid_request');
});

test('rejects an unknown track when creating or configuring a lobby', async (t) => {
  const app = await createApp(TEST_CONFIG, { logger: false });
  t.after(() => app.close());

  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/lobbies',
    payload: { name: 'Host', settings: { trackId: '../../etc/passwd' } }
  });

  assert.equal(res.statusCode, 400);
  assert.match((res.json() as { error: string }).error, /Unknown trackId/);
});

test('the server plays the race to a winner and then closes it', async (t) => {
  const { app, lobbyId, token, submit } = await startRace({
    totalCars: 2,
    humanCars: 1,
    botCars: 1,
    raceLaps: 1
  });
  t.after(() => app.close());

  const finished = await playRaceToEnd(app, lobbyId, token);

  const race = finished.raceState;
  assert.equal(finished.status, 'FINISHED');
  assert.equal(finished.terminationReason, 'race_finished');
  assert.notEqual(race.winnerCarId, null);
  assert.ok((race.cars.find((car) => car.carId === race.winnerCarId)?.lapCount ?? 0) >= 1);
  const late = await submit({ type: 'skip' }, 'after-finish', finished.revision);
  assert.equal(late.statusCode, 409);
  assert.equal((late.json() as { error: string }).error, 'lobby_not_in_race');
});

test('a pit stop needs a legal setup; a valid one refills the car and costs the next turn', async (t) => {
  const store = new LobbyStore();
  const app = await createApp(TEST_CONFIG, { logger: false, lobbyStore: store });
  t.after(() => app.close());
  const createdRes = await app.inject({
    method: 'POST',
    url: '/api/v1/lobbies',
    payload: { name: 'Host', settings: { totalCars: 2, humanCars: 1, botCars: 1, raceLaps: 3 } }
  });
  const created = createdRes.json() as { lobby: { lobbyId: string }; playerToken: string };
  const { lobbyId } = created.lobby;
  await app.inject({
    method: 'POST',
    url: `/api/v1/lobbies/${lobbyId}/start`,
    headers: bearer(created.playerToken)
  });
  // Park the host's worn car in the pit lane, on the cell before its own box (still behind the start line).
  const hostCar = store.getLobby(lobbyId)!.race!.engine.cars[0]!;
  Object.assign(hostCar, { cellId: 'PIT_04', lapCount: -1, tire: 20, fuel: 25 });
  const setup = {
    compound: 'hard',
    psi: { fl: 22, fr: 22, rl: 20, rr: 20 },
    wing: 'medium' as const
  };
  const pit = (payloadSetup: unknown, clientCommandId: string, revision: number) =>
    app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${lobbyId}/turns`,
      headers: bearer(created.playerToken),
      payload: {
        clientCommandId,
        revision,
        action: { type: 'pit', targetCellId: 'BOX_01', setup: payloadSetup }
      }
    });

  const badSetup = await pit({ ...setup, psi: { ...setup.psi, fl: 99 } }, 'pit-bad', 0);
  assert.equal(badSetup.statusCode, 409);
  assert.equal((badSetup.json() as { reason: string }).reason, 'invalid_setup');
  assert.equal(hostCar.tire, 20);

  const ok = await pit(setup, 'pit-ok', 0);
  assert.equal(ok.statusCode, 200);
  const lobby = await readLobby(app, lobbyId, created.playerToken);
  const car = lobby.raceState.cars[0]!;
  assert.deepEqual(
    [car.cellId, car.tire, car.fuel, car.pitServiced, car.setup.compound, car.setup.wing],
    ['BOX_01', 100, 100, true, 'hard', 'medium']
  );
  // The stop cost the host a turn, and the bot leads, so it plays first each round: host (pit), bot, then bot again
  // and the host's turn served in the pit, then bot. Without the lost turn the revision would be 3.
  assert.equal(lobby.revision, 4);
  assert.equal(lobby.raceState.activeSeatIndex, 0);
  assert.deepEqual([car.state, car.pitTurnsRemaining], ['ACTIVE', 0]);
});

test('reset: only the host may reset, only a naturally finished lobby, and a reset lobby races again', async (t) => {
  const store = new LobbyStore();
  const app = await createApp(TEST_CONFIG, { logger: false, lobbyStore: store });
  t.after(() => app.close());
  const post = async (lobbyId: string, action: string, playerToken: string) =>
    app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${lobbyId}/${action}`,
      headers: bearer(playerToken)
    });
  const create = async () =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/v1/lobbies',
        payload: { name: 'Host', settings: { totalCars: 3, humanCars: 2, botCars: 1, raceLaps: 1 } }
      })
    ).json() as { lobby: { lobbyId: string }; playerToken: string };

  const { lobby, playerToken } = await create();
  const id = lobby.lobbyId;
  const guest = (
    await app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${id}/join`,
      payload: { name: 'Guest' }
    })
  ).json() as { playerToken: string };

  // WAITING and IN_RACE lobbies cannot be reset
  assert.equal((await post(id, 'reset', playerToken)).statusCode, 409);
  await post(id, 'start', playerToken);
  assert.equal((await post(id, 'reset', playerToken)).statusCode, 409);

  // The token and the host come before the state (#208): a stranger or a guest learns nothing about the race.
  for (const action of ['start', 'reset']) {
    assert.equal(
      (await post(id, action, 'bogus')).statusCode,
      401,
      `${action}, in race, bad token`
    );
    assert.equal(
      (await post(id, action, guest.playerToken)).statusCode,
      403,
      `${action}, in race, guest`
    );
  }
  const settings = (playerToken: string) =>
    app.inject({
      method: 'PATCH',
      url: `/api/v1/lobbies/${id}/settings`,
      headers: bearer(playerToken),
      payload: { settings: { raceLaps: 2 } }
    });
  assert.equal((await settings('bogus')).statusCode, 401);
  assert.equal((await settings(guest.playerToken)).statusCode, 403);
  assert.equal((await settings(playerToken)).statusCode, 409);

  // Finish the race by hand (two humans alternate; seat 2 is a bot played by the server).
  const tokens = [playerToken, guest.playerToken];
  for (let i = 0; i < 600; i += 1) {
    const state = await readLobby(app, id, playerToken);
    if (state.status === 'FINISHED') break;
    await app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${id}/turns`,
      headers: bearer(tokens[state.raceState.activeSeatIndex]!),
      payload: {
        clientCommandId: `one-${i}`,
        revision: state.revision,
        action: legalMove(state.raceState)
      }
    });
  }
  const finished = await readLobby(app, id, playerToken);
  assert.equal(finished.status, 'FINISHED');

  assert.equal((await post(id, 'reset', guest.playerToken)).statusCode, 403);
  assert.equal((await post(id, 'reset', 'bogus')).statusCode, 401);
  assert.equal((await post(id, 'start', playerToken)).statusCode, 409);

  const reset = await post(id, 'reset', playerToken);
  assert.equal(reset.statusCode, 200);
  const waiting = await readLobby(app, id, playerToken);
  assert.equal(waiting.status, 'WAITING');
  assert.equal(waiting.revision, finished.revision + 1);
  assert.equal(waiting.terminationReason, undefined);
  assert.equal(waiting.raceState, undefined);
  // guest token still works, and a second reset is refused
  assert.equal((await readLobby(app, id, guest.playerToken)).status, 'WAITING');
  assert.equal((await post(id, 'reset', playerToken)).statusCode, 409);

  // a fresh race on the same lobby: new engine state, no winner, zero laps
  assert.equal((await post(id, 'start', playerToken)).statusCode, 200);
  const second = await readLobby(app, id, playerToken);
  assert.equal(second.status, 'IN_RACE');
  assert.equal(second.raceState.winnerCarId, null);
  assert.ok(second.raceState.cars.every((car) => (car.lapCount ?? 0) === 0));

  // a terminated lobby stays dead
  const dead = await create();
  store.terminateLobby(dead.lobby.lobbyId, 'host_disconnected');
  // (closing revokes every token, so the host is turned away at the token check)
  const refused = await post(dead.lobby.lobbyId, 'reset', dead.playerToken);
  assert.equal(refused.statusCode, 401);
  assert.equal(store.getLobby(dead.lobby.lobbyId)?.status, 'FINISHED');
});

test('[grid-setup] a grid setup changes the car for free, keeps the turn, and is refused after the first move', async (t) => {
  const { app, token, lobbyId, raceState, submit } = await startRace();
  t.after(() => app.close());
  const setup = { compound: 'soft', psi: { fl: 32, fr: 32, rl: 32, rr: 32 }, wing: 'low' };

  const bad = await submit({ type: 'setup', setup: { ...setup, wing: 'huge' } }, 'setup-bad');
  assert.equal(bad.statusCode, 400);

  const ok = await submit({ type: 'setup', setup }, 'setup-ok');
  assert.equal(ok.statusCode, 200);
  const afterSetup = await readLobby(app, lobbyId, token);
  assert.equal(afterSetup.raceState.cars[0]!.setup.wing, 'low');
  // Not a turn: the host still plays, the bot has not moved.
  assert.equal(afterSetup.raceState.activeSeatIndex ?? 0, 0);
  assert.equal(afterSetup.raceState.cars[1]!.cellId, raceState.cars[1]!.cellId);
  // ...and it does not count as a turn: the turn index (what the timer and the AFK check read) stays put.
  assert.equal(afterSetup.raceState.turnIndex, raceState.turnIndex);
  assert.equal(afterSetup.raceState.cars[0]!.setupLocked ?? false, false);
  // the draft counter travels with the car state (the HUD and a reload read it)
  assert.equal(afterSetup.raceState.cars[0]!.draftTurns, 0);

  const move = await submit(legalMove(afterSetup.raceState), 'first-move', afterSetup.revision);
  assert.equal(move.statusCode, 200);
  const late = await submit(
    { type: 'setup', setup: { ...setup, wing: 'high' } },
    'setup-late',
    (await readLobby(app, lobbyId, token)).revision
  );
  assert.equal(late.statusCode, 409);
  assert.equal((late.json() as { reason: string }).reason, 'setup_locked');
});

const MEDIUM_SETUP = {
  compound: 'medium',
  psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
  wing: 'medium',
  fuelLoad: 60
};

test('the human starts on the suggested setup, and a grid setup changes tires and fuel', async (t) => {
  const { app, token, lobbyId, raceState, submit } = await startRace();
  t.after(() => app.close());
  assert.deepEqual(
    [raceState.cars[0]!.setup.compound, raceState.cars[0]!.setup.fuelLoad, raceState.cars[0]!.fuel],
    ['soft', 40, 40] // 3 laps are a sprint; the least a car may load is 40
  );
  assert.deepEqual(raceState.cars[0]!.setup, raceState.cars[1]!.setup, 'the same as the bot');

  const bad = await submit({ type: 'setup', setup: { ...MEDIUM_SETUP, fuelLoad: 62 } }, 'load-bad');
  assert.equal(bad.statusCode, 409);
  assert.equal((bad.json() as { reason: string }).reason, 'invalid_setup');

  const ok = await submit({ type: 'setup', setup: MEDIUM_SETUP }, 'load-ok');
  assert.equal(ok.statusCode, 200);
  const car = (await readLobby(app, lobbyId, token)).raceState.cars[0]!;
  assert.deepEqual([car.setup.compound, car.setup.fuelLoad, car.fuel], ['medium', 60, 60]);
});

test('a page with other rules than this server is told to reload, and never gets a seat (#311)', async (t) => {
  const store = new LobbyStore();
  const app = await createApp(TEST_CONFIG, { logger: false, lobbyStore: store });
  t.after(() => app.close());
  const headers = { origin: 'https://pparadis.github.io' };
  const post = (url: string, payload: object) =>
    app.inject({ method: 'POST', url: `/api/v1/lobbies${url}`, headers, payload });
  // the page reads the id here before it asks for a lobby
  const health = await app.inject({ method: 'GET', url: '/health' });
  assert.equal((health.json() as { rulesId: string }).rulesId, RULES_ID);
  const current = { name: 'Ann', rulesId: RULES_ID };

  const created = await post('', { ...current, settings: { totalCars: 3, humanCars: 2 } });
  assert.equal(created.statusCode, 201);
  const { lobbyId } = (created.json() as { lobby: { lobbyId: string } }).lobby;
  // loaded before the check existed (it names no rules), or built from other rules
  for (const page of [{ name: 'Old' }, { name: 'Old', rulesId: '2020-01-01' }]) {
    // 426 and not 409: an old page forgets the championship it resumes on a 409
    const resume = await post('', { ...page, resumeSeasonId: 'some-season' });
    assert.equal(resume.statusCode, 426);
    assert.match((resume.json() as { error: string }).error, /Reload the page/);
    assert.equal((await post(`/${lobbyId}/join`, page)).statusCode, 426);
  }
  assert.equal(store.allLobbies().length, 1);
  assert.equal(store.getLobby(lobbyId)!.players.length, 1);
  assert.equal((await post(`/${lobbyId}/join`, current)).statusCode, 200);
});

test('a pit stop fits fresh tires and refuels to the load, and never takes fuel away', async (t) => {
  for (const [fuelBefore, load, fuelAfter] of [
    [25, 80, 80],
    [90, 60, 90]
  ] as const) {
    const store = new LobbyStore();
    const app = await createApp(TEST_CONFIG, { logger: false, lobbyStore: store });
    t.after(() => app.close());
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/lobbies',
        payload: { name: 'Host', settings: { totalCars: 2, humanCars: 1, botCars: 1, raceLaps: 3 } }
      })
    ).json() as { lobby: { lobbyId: string }; playerToken: string };
    const { lobbyId } = created.lobby;
    await app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${lobbyId}/start`,
      headers: bearer(created.playerToken)
    });
    Object.assign(store.getLobby(lobbyId)!.race!.engine.cars[0]!, {
      cellId: 'PIT_04',
      tire: 20,
      fuel: fuelBefore
    });
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${lobbyId}/turns`,
      headers: bearer(created.playerToken),
      payload: {
        clientCommandId: `pit-${load}`,
        revision: 0,
        action: {
          type: 'pit',
          targetCellId: 'BOX_01',
          setup: { ...MEDIUM_SETUP, fuelLoad: load }
        }
      }
    });
    assert.equal(res.statusCode, 200);
    const car = (await readLobby(app, lobbyId, created.playerToken)).raceState.cars[0]!;
    assert.deepEqual([car.tire, car.fuel], [100, fuelAfter]);
  }
});

test('only the newest command results are remembered for resends', async (t) => {
  const { app, submit } = await startRace();
  t.after(() => app.close());
  const illegal = { type: 'move', targetCellId: 'Z16_L3_00' } as const;

  assert.equal((await submit(illegal, 'c-0')).statusCode, 409);
  for (let i = 1; i <= MAX_DEDUPED_RESULTS; i += 1) await submit(illegal, `c-${i}`);

  // c-0 is the 201st result: forgotten, so it is judged again (409); the newest is still replayed (200).
  assert.equal((await submit(illegal, 'c-0')).statusCode, 409);
  assert.equal((await submit(illegal, `c-${MAX_DEDUPED_RESULTS}`)).statusCode, 200);
});

// #138: the server owns the play order and sends it (it changes every round), so the client never derives it.
test('the race sends its play order, led by the active seat', async (t) => {
  const { app, raceState } = await startRace();
  t.after(() => app.close());
  assert.deepEqual([...raceState.turnOrder].sort(), raceState.cars.map((c) => c.carId).sort());
  assert.equal(raceState.turnOrder[0], raceState.activeSeatIndex + 1);
});
