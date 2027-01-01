import assert from 'node:assert/strict';
import test from 'node:test';
import { LobbyStore } from '../src/lobby_store.js';
import { createApp } from '../src/server.js';
import { BASE_CONFIG, bearer } from './helpers.js';

// A WAITING lobby with a host and `humanCars - 1` guests, all connected. `leave` is what a closed socket does.
async function seated(humanCars: number) {
  const store = new LobbyStore();
  const app = await createApp(BASE_CONFIG, { logger: false, lobbyStore: store });
  const { lobby, host } = store.createLobby('Host', {
    totalCars: humanCars,
    humanCars,
    botCars: 0
  });
  const { lobbyId } = lobby;
  const guests = Array.from(
    { length: humanCars - 1 },
    (_guest, i) => store.joinLobby(lobbyId, `Guest ${i + 1}`, undefined).player
  );
  const leave = (token: string) => store.setPlayerConnected(lobbyId, token, false);
  const join = (token?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${lobbyId}/join`,
      payload: { name: 'Newcomer' },
      ...(token ? { headers: bearer(token) } : {})
    });
  const setHumans = (count: number) =>
    app.inject({
      method: 'PATCH',
      url: `/api/v1/lobbies/${lobbyId}/settings`,
      headers: bearer(host.playerToken),
      payload: { settings: { humanCars: count, totalCars: count, botCars: 0 } }
    });
  const seats = () => lobby.players.map((p) => [p.name, p.seatIndex]);
  return { app, store, lobby, lobbyId, host, guests, leave, join, setHumans, seats };
}

test('a newcomer takes the lowest absent guest seat, and that guest token stops working', async () => {
  const { app, guests, leave, join, seats } = await seated(4);
  const [first, second, third] = guests;
  assert.ok(first && second && third);
  leave(third.playerToken);
  leave(second.playerToken);

  const res = await join();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(seats(), [
    ['Host', 0],
    ['Guest 1', 1],
    ['Guest 3', 3],
    ['Newcomer', 2]
  ]);
  assert.equal((await join(second.playerToken)).statusCode, 401);
  await app.close();
});

test('a connected guest and the host are never removed by a newcomer', async () => {
  const { app, host, leave, join, seats } = await seated(2);
  leave(host.playerToken);

  assert.equal((await join()).statusCode, 409);
  assert.deepEqual(seats(), [
    ['Host', 0],
    ['Guest 1', 1]
  ]);
  await app.close();
});

test('with a free seat nobody is removed', async () => {
  const { app, store, lobbyId, host, guests, leave, join, seats } = await seated(2);
  store.updateSettings(lobbyId, host.playerToken, { humanCars: 3, totalCars: 3 });
  const [guest] = guests;
  assert.ok(guest);
  leave(guest.playerToken);

  assert.equal((await join()).statusCode, 200);
  assert.deepEqual(seats(), [
    ['Host', 0],
    ['Guest 1', 1],
    ['Newcomer', 2]
  ]);
  await app.close();
});

test('an absent guest who comes back with the token before the seat is taken keeps it', async () => {
  const { app, guests, leave, join } = await seated(2);
  const [guest] = guests;
  assert.ok(guest);
  leave(guest.playerToken);

  assert.equal((await join(guest.playerToken)).statusCode, 200);
  assert.equal(guest.connected, true);
  assert.equal((await join()).statusCode, 409);
  await app.close();
});

test('lowering humanCars drops only as many absent guests as needed and closes the gap', async () => {
  const { app, guests, leave, setHumans, seats } = await seated(4);
  const [first, second] = guests;
  assert.ok(first && second);
  leave(first.playerToken);
  leave(second.playerToken);

  assert.equal((await setHumans(3)).statusCode, 200);
  assert.deepEqual(seats(), [
    ['Host', 0],
    ['Guest 1', 1],
    ['Guest 3', 2]
  ]);
  await app.close();
});

test('a refused settings change leaves players and settings untouched', async () => {
  const { app, lobby, host, guests, leave, setHumans, seats } = await seated(3);
  const [first] = guests;
  assert.ok(first);
  leave(first.playerToken);
  leave(host.playerToken);
  const before = { seats: seats(), settings: { ...lobby.settings } };

  // the host and the connected guest do not fit in one seat, whoever is absent
  assert.equal((await setHumans(1)).statusCode, 409);
  assert.deepEqual({ seats: seats(), settings: lobby.settings }, before);
  await app.close();
});

test('a running championship keeps its field, absent guest or not', async () => {
  const { app, store, lobby, lobbyId, host, guests, leave, setHumans, seats } = await seated(2);
  store.updateSettings(lobbyId, host.playerToken, { season: true });
  store.startRace(lobbyId, host.playerToken);
  // back to waiting by hand, without playing the race out
  lobby.status = 'WAITING';
  const [guest] = guests;
  assert.ok(guest);
  leave(guest.playerToken);

  assert.equal((await setHumans(1)).statusCode, 409);
  assert.equal(seats().length, 2);
  await app.close();
});
