import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/server.js';
import {
  bearer,
  legalMove,
  playRaceToEnd,
  readLobby,
  BASE_CONFIG as TEST_CONFIG
} from './helpers.js';

// The player token in a header (#194 step 3): every lobby route reads `Authorization: Bearer` and nothing else. The
// WebSocket keeps its query (a browser sets no header on one, see ws.sync.contract.test.ts).
type App = Awaited<ReturnType<typeof createApp>>;

async function start(t: test.TestContext): Promise<App> {
  const app = await createApp(TEST_CONFIG, { logger: false });
  t.after(() => app.close());
  return app;
}

async function createLobby(app: App) {
  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/lobbies',
    payload: {
      name: 'Host',
      settings: { totalCars: 2, humanCars: 1, botCars: 1, raceLaps: 1, turnTimerSec: 0 }
    }
  });
  const { lobby, playerToken } = created.json() as {
    lobby: { lobbyId: string };
    playerToken: string;
  };
  return { lobbyId: lobby.lobbyId, token: playerToken, base: `/api/v1/lobbies/${lobby.lobbyId}` };
}

function call(
  app: App,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  token: string,
  payload?: Record<string, unknown>
) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

// Every lobby route once, in the order a lobby lives: read, rename, settings, chat, reconnect, start, recap (not yet),
// force-skip, a turn, the rest of the race, reset.
async function walkEveryRoute(app: App) {
  const { lobbyId, token, base } = await createLobby(app);
  const expect = (label: string, res: { statusCode: number; body: string }, status: number) =>
    assert.equal(res.statusCode, status, `${label} -> ${res.statusCode} ${res.body}`);

  expect('read the lobby', await call(app, 'GET', base, token), 200);
  expect('rename', await call(app, 'PATCH', `${base}/player`, token, { name: 'Ann' }), 200);
  expect(
    'settings',
    await call(app, 'PATCH', `${base}/settings`, token, { settings: { raceLaps: 1 } }),
    200
  );
  expect('chat', await call(app, 'POST', `${base}/chat`, token, { text: 'hi' }), 201);
  const rejoined = await call(app, 'POST', `${base}/join`, token, { name: 'Ann' });
  expect('reconnect', rejoined, 200);
  assert.equal((rejoined.json() as { isReconnect: boolean }).isReconnect, true);

  expect('start', await call(app, 'POST', `${base}/start`, token), 200);
  expect('recap before a winner', await call(app, 'GET', `${base}/recap`, token), 409);
  expect('force-skip', await call(app, 'POST', `${base}/force-skip`, token), 200);

  const lobby = await readLobby(app, lobbyId, token);
  const turn = await call(app, 'POST', `${base}/turns`, token, {
    clientCommandId: 'turn',
    revision: lobby.revision,
    action: legalMove(lobby.raceState)
  });
  expect('a turn', turn, 200);

  await playRaceToEnd(app, lobbyId, token, 'rest');
  expect('recap after the finish', await call(app, 'GET', `${base}/recap`, token), 200);
  const reset = await call(app, 'POST', `${base}/reset`, token);
  expect('reset', reset, 200);
  assert.equal((reset.json() as { lobby: { status: string } }).lobby.status, 'WAITING');
}

test('every lobby route reads the player token from Authorization: Bearer, with no body where it needs none', async (t) => {
  await walkEveryRoute(await start(t));
});

test('a token in the body or the query is refused, and /join seats nobody for it', async (t) => {
  const app = await start(t);
  const { token, base } = await createLobby(app);
  const inBody = (method: 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url, payload: { ...payload, playerToken: token } });
  const refused = [
    await app.inject({ method: 'GET', url: `${base}?playerToken=${token}` }),
    await app.inject({ method: 'GET', url: `${base}/recap?playerToken=${token}` }),
    await inBody('PATCH', `${base}/player`, { name: 'Ann' }),
    await inBody('PATCH', `${base}/settings`, { settings: { raceLaps: 2 } }),
    await inBody('POST', `${base}/chat`, { text: 'hi' }),
    await inBody('POST', `${base}/start`),
    await inBody('POST', `${base}/reset`),
    await inBody('POST', `${base}/force-skip`),
    await inBody('POST', `${base}/turns`, {
      clientCommandId: 'c',
      revision: 0,
      action: { type: 'skip' }
    })
  ];
  assert.deepEqual(
    refused.map((res) => res.statusCode),
    refused.map(() => 401)
  );

  assert.equal((await inBody('POST', `${base}/join`, { name: 'Host' })).statusCode, 400);
  const read = await app.inject({ method: 'GET', url: base, headers: bearer(token) });
  assert.equal((read.json() as { lobby: { players: unknown[] } }).lobby.players.length, 1);
});

test('no token, a token that is too long or another scheme is a 401, not a 400', async (t) => {
  const app = await start(t);
  const { base } = await createLobby(app);
  const refused = [
    await app.inject({ method: 'GET', url: base }),
    await app.inject({ method: 'GET', url: `${base}/recap` }),
    await app.inject({ method: 'POST', url: `${base}/start` }),
    await app.inject({ method: 'POST', url: `${base}/reset` }),
    await app.inject({ method: 'POST', url: `${base}/force-skip` }),
    await app.inject({ method: 'POST', url: `${base}/chat`, payload: { text: 'hi' } }),
    await app.inject({ method: 'PATCH', url: `${base}/player`, payload: { name: 'Ann' } }),
    await app.inject({ method: 'GET', url: base, headers: bearer('x'.repeat(65)) }),
    await app.inject({ method: 'GET', url: base, headers: { authorization: 'Basic abc' } })
  ];
  assert.deepEqual(
    refused.map((res) => res.statusCode),
    refused.map(() => 401)
  );
});

test("a token that is not this lobby's is a 401 on every route (the header gives it no more rights)", async (t) => {
  const app = await start(t);
  const { base } = await createLobby(app);
  const other = await createLobby(app);
  const routes: Array<['GET' | 'POST' | 'PATCH', string, Record<string, unknown>?]> = [
    ['GET', base],
    ['GET', `${base}/recap`],
    ['PATCH', `${base}/player`, { name: 'Ann' }],
    ['PATCH', `${base}/settings`, { settings: { raceLaps: 2 } }],
    ['POST', `${base}/chat`, { text: 'hi' }],
    ['POST', `${base}/start`],
    ['POST', `${base}/reset`],
    ['POST', `${base}/force-skip`],
    ['POST', `${base}/turns`, { clientCommandId: 'c', revision: 0, action: { type: 'skip' } }]
  ];
  for (const [method, url, payload] of routes) {
    const res = await call(app, method, url, other.token, payload);
    assert.equal(res.statusCode, 401, `${method} ${url} -> ${res.statusCode} ${res.body}`);
  }
});
