import track from '../../public/tracks/oval16_3lanes.json';
import {
  computeTargets,
  createRaceContext,
  getActiveCar,
  type RaceAction,
  type RaceState as EngineRaceState
} from '../../src/game/race/race_engine';
import type { TrackData } from '../../src/game/types/track';
import { toEngineRace } from '../../src/net/race_sync';
import {
  DEFAULT_HOST_GRACE_SECONDS,
  DEFAULT_LOBBY_IDLE_SECONDS,
  DEFAULT_MAX_LOBBIES,
  type BackendConfig
} from '../src/config.js';
import type { RaceState } from '../src/types.js';

// The contract tests' server config. From HOST_GRACE_SECONDS down, each value is what server.ts and realtime.ts
// use when the field is absent: no proxy trust, no rate limit.
export const BASE_CONFIG: BackendConfig = {
  HOST: '127.0.0.1',
  PORT: 3001,
  CORS_ALLOWED_ORIGINS: '*',
  PLAYER_TOKEN_TTL_SECONDS: 86400,
  HOST_GRACE_SECONDS: DEFAULT_HOST_GRACE_SECONDS,
  LOBBY_IDLE_SECONDS: DEFAULT_LOBBY_IDLE_SECONDS,
  MAX_LOBBIES: DEFAULT_MAX_LOBBIES,
  TRUST_PROXY: false,
  RATE_LIMIT_ENABLED: false,
  TURN_TIMER_TIME_SCALE: 1
};

const ctx = createRaceContext(track as unknown as TrackData);

// Rebuilds the engine state from the server's public race state (as the client does).
export function toEngineState(raceState: RaceState): EngineRaceState {
  return toEngineRace(raceState);
}

// A legal move for the seat whose turn it is (the lowest-id reachable cell).
export function legalMove(raceState: RaceState): RaceAction {
  const state = toEngineState(raceState);
  const [target] = Array.from(computeTargets(ctx, state, getActiveCar(state)).keys()).sort();
  if (!target) throw new Error('active car has no legal move');
  return { type: 'move', targetCellId: target };
}

type InjectApp = Awaited<ReturnType<typeof import('../src/server.js').createApp>>;

// The player's token as the client sends it (#194 step 3).
export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export async function readLobby(app: InjectApp, lobbyId: string, playerToken: string) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/v1/lobbies/${lobbyId}`,
    headers: bearer(playerToken)
  });
  return (
    res.json() as {
      lobby: { status: string; revision: number; terminationReason?: string; raceState: RaceState };
    }
  ).lobby;
}

// Submits legal moves for the (only) human seat until the race ends; returns the final lobby.
export async function playRaceToEnd(
  app: InjectApp,
  lobbyId: string,
  playerToken: string,
  idPrefix = 'play'
) {
  for (let i = 0; i < 400; i += 1) {
    const lobby = await readLobby(app, lobbyId, playerToken);
    if (lobby.status === 'FINISHED') return lobby;
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/lobbies/${lobbyId}/turns`,
      headers: bearer(playerToken),
      payload: {
        clientCommandId: `${idPrefix}-${i}`,
        revision: lobby.revision,
        action: legalMove(lobby.raceState)
      }
    });
    if (res.statusCode !== 200) throw new Error(`turn rejected: ${res.statusCode} ${res.body}`);
  }
  throw new Error('race did not finish');
}
