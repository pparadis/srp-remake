import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES_VERSION } from '../rules/ids';
import track from '../../../public/tracks/oval16_3lanes.json';
import { RULES_VERSIONS, type RulesVersion } from '../rules/ids';
import type { TrackData } from '../types/track';
import {
  applyAction,
  createRace,
  createRaceContext,
  decideBotAction,
  getActiveCar,
  type RaceAction,
  type RaceSeat
} from './race_engine';
import { logAction, replayEnd, replayRace, startRaceLog } from './race_log';

const ctx = createRaceContext(track as unknown as TrackData);

// One human seat (played by the autopilot, after a grid setup) and bots of every level: every kind of action.
const SEATS: RaceSeat[] = [
  { isBot: false, ownerId: 'P1' },
  { isBot: true, ownerId: 'BOT1', botLevel: 'easy' },
  { isBot: true, ownerId: 'BOT2', botLevel: 'normal' },
  { isBot: true, ownerId: 'BOT3', botLevel: 'hard' }
];

function playLogged(rulesVersion: RulesVersion, seed: number, laps: number) {
  const state = createRace(ctx, SEATS, laps, seed, rulesVersion);
  const log = startRaceLog(SEATS, laps, seed, rulesVersion);
  const play = (action: RaceAction) => {
    const result = applyAction(ctx, state, action);
    expect(result.ok, JSON.stringify(action)).toBe(true);
    logAction(log, action);
  };
  const human = state.cars[0]!;
  while (getActiveCar(state).carId !== human.carId) {
    play(decideBotAction(ctx, state).action);
  }
  play({ type: 'setup', setup: { ...human.setup, compound: 'soft', fuelLoad: 80 } });
  for (let turn = 0; turn < 2000 && state.winnerCarId === null; turn += 1) {
    const car = getActiveCar(state);
    play(decideBotAction(ctx, state, car.isBot ? undefined : 'autopilot').action);
  }
  return { state, log };
}

describe('race log (#169)', () => {
  it.each(RULES_VERSIONS.flatMap((v) => [1, 7].map((seed) => [v, seed] as const)))(
    'replays a %s race (seed %d) to exactly the state the live race ended in',
    (rulesVersion, seed) => {
      const { state, log } = playLogged(rulesVersion, seed, 6);
      expect(state.winnerCarId).not.toBeNull();
      const states = replayRace(ctx, log);
      expect(states).toHaveLength(log.actions.length + 1);
      expect(states.at(-1)).toEqual(state);
      expect(replayEnd(ctx, log)).toEqual(state);
    }
  );

  // One race has all three kinds. Replaying every version is the test above;
  // playing all four 12-lap races here took 4.8 s under coverage, against the 5 s timeout, and failed on CI twice.
  it('covers pit stops and grid setups', () => {
    const kinds = new Set(playLogged(DEFAULT_RULES_VERSION, 3, 12).log.actions.map((a) => a.type));
    expect(kinds).toContain('pit');
    expect(kinds).toContain('setup');
    expect(kinds).toContain('move');
  });

  it('starts from the grid: the first state is what createRace makes', () => {
    const { log } = playLogged(DEFAULT_RULES_VERSION, 1, 1);
    expect(replayRace(ctx, log)[0]).toEqual(createRace(ctx, SEATS, 1, 1));
  });

  it('keeps a copy of each action, so a later change to the caller object does not rewrite history', () => {
    const log = startRaceLog(SEATS, 1, 0, DEFAULT_RULES_VERSION);
    const action = { type: 'move' as const, targetCellId: 'Z02_L1_00' };
    logAction(log, action);
    action.targetCellId = 'elsewhere';
    expect(log.actions[0]).toEqual({ type: 'move', targetCellId: 'Z02_L1_00' });
  });

  it('throws when an action does not fit the race it claims to be from', () => {
    const { log } = playLogged('v3', 1, 1);
    const broken = { ...log, actions: [{ type: 'move', targetCellId: 'nowhere' } as const] };
    expect(() => replayRace(ctx, broken)).toThrow(/action 0 refused/);
    expect(() => replayEnd(ctx, broken)).toThrow(/action 0 refused/);
    expect(() => replayEnd(ctx, broken)).not.toThrow(/draft/);
  });

  it('says so when the race was played on a draft version, which may have changed since (#268)', () => {
    const { log } = playLogged('v5', 1, 1);
    const broken = { ...log, actions: [{ type: 'move', targetCellId: 'nowhere' } as const] };
    expect(() => replayRace(ctx, broken)).toThrow(/rules v5, a draft that has changed since/);
    expect(() => replayEnd(ctx, broken)).toThrow(/rules v5, a draft that has changed since/);
  });
});

describe('a race with its own grid (#273)', () => {
  const grid = [3, 2, 1, 0];

  it('starts the cars in that grid, plays its pole sitter first, and keeps it in the log', () => {
    const state = createRace(ctx, SEATS, 2, 5, DEFAULT_RULES_VERSION, grid);
    expect(state.turn.order).toEqual([4, 3, 2, 1]);
    expect(state.cars.map((car) => car.cellId)).toEqual(
      createRace(ctx, SEATS, 2, 5, DEFAULT_RULES_VERSION, [0, 1, 2, 3])
        .cars.map((car) => car.cellId)
        .reverse()
    );
    expect(startRaceLog(SEATS, 2, 5, DEFAULT_RULES_VERSION, grid).grid).toEqual(grid);
    expect(startRaceLog(SEATS, 2, 5, DEFAULT_RULES_VERSION)).not.toHaveProperty('grid');
  });

  it('replays to the state the live race ended in', () => {
    const state = createRace(ctx, SEATS, 2, 5, DEFAULT_RULES_VERSION, grid);
    const log = startRaceLog(SEATS, 2, 5, DEFAULT_RULES_VERSION, grid);
    for (let turn = 0; turn < 2000 && state.winnerCarId === null; turn += 1) {
      const car = getActiveCar(state);
      const action = decideBotAction(ctx, state, car.isBot ? undefined : 'autopilot').action;
      expect(applyAction(ctx, state, action).ok).toBe(true);
      logAction(log, action);
    }
    expect(state.winnerCarId).not.toBeNull();
    expect(replayEnd(ctx, log)).toEqual(state);
    expect(replayRace(ctx, log)[0]).toEqual(
      createRace(ctx, SEATS, 2, 5, DEFAULT_RULES_VERSION, grid)
    );
  });

  it('refuses a grid that is not one slot per car', () => {
    for (const bad of [
      [0, 1, 2],
      [0, 0, 1, 2],
      [0, 1, 2, 4],
      [0, 1, 2, 1.5]
    ]) {
      expect(() => createRace(ctx, SEATS, 2, 5, DEFAULT_RULES_VERSION, bad)).toThrow(/Grid/);
    }
  });
});
