import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import { RULES_ID } from '../rules/rules_id';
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

function playLogged(seed: number, laps: number) {
  const state = createRace(ctx, SEATS, laps, seed);
  const log = startRaceLog(SEATS, laps, seed);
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
  it.each([1, 7])(
    'replays a race (seed %d) to exactly the state the live race ended in',
    (seed) => {
      const { state, log } = playLogged(seed, 6);
      expect(state.winnerCarId).not.toBeNull();
      const states = replayRace(ctx, log);
      expect(states).toHaveLength(log.actions.length + 1);
      expect(states.at(-1)).toEqual(state);
      expect(replayEnd(ctx, log)).toEqual(state);
    }
  );

  it("replays a bot race with pushes, the seed's dice and drawn ones alike [push]", () => {
    for (const drawn of [undefined, 0]) {
      const state = createRace(ctx, SEATS, 5, 1, undefined, ['corners', 'push_limit']);
      const log = startRaceLog(SEATS, 5, 1, undefined, state.options);
      for (let turn = 0; turn < 2000 && state.winnerCarId === null; turn += 1) {
        const { action } = decideBotAction(ctx, state);
        const played =
          action.type === 'move' && drawn !== undefined ? { ...action, roll: drawn } : action;
        expect(applyAction(ctx, state, played).ok).toBe(true);
        logAction(log, played);
      }
      const pushes = state.cars.reduce((sum, c) => sum + (c.pushes ?? 0), 0);
      expect(pushes).toBeGreaterThan(0);
      if (drawn === 0) {
        expect(state.cars.reduce((sum, c) => sum + (c.lockups ?? 0), 0)).toBe(pushes);
      }
      expect(replayEnd(ctx, log)).toEqual(state);
      expect(replayRace(ctx, log).at(-1)).toEqual(state);
    }
  });

  it('replays a race with the corner option on to the same state, and not as without it [corners]', () => {
    const state = createRace(ctx, SEATS, 5, 1, undefined, ['corners']);
    const log = startRaceLog(SEATS, 5, 1, undefined, state.options);
    let ranThrough = 0;
    for (let turn = 0; turn < 2000 && state.winnerCarId === null; turn += 1) {
      const { action, targets } = decideBotAction(ctx, state, 'normal');
      if (action.type === 'move' && targets.get(action.targetCellId)?.cornerTire) ranThrough += 1;
      expect(applyAction(ctx, state, action).ok).toBe(true);
      logAction(log, action);
    }
    expect(ranThrough).toBeGreaterThan(0);
    expect(log.options).toEqual(['corners']);
    expect(replayEnd(ctx, log)).toEqual(state);
    expect(replayRace(ctx, log).at(-1)).toEqual(state);
    const { options: _options, ...without } = log;
    let plain: unknown;
    try {
      plain = replayEnd(ctx, without);
    } catch {
      // an action the race without the option refuses
    }
    expect(plain).not.toEqual(state);
  });

  it('covers pit stops and grid setups', () => {
    const kinds = new Set(playLogged(3, 12).log.actions.map((a) => a.type));
    expect(kinds).toContain('pit');
    expect(kinds).toContain('setup');
    expect(kinds).toContain('move');
  });

  it('starts from the grid: the first state is what createRace makes', () => {
    const { log } = playLogged(1, 1);
    expect(replayRace(ctx, log)[0]).toEqual(createRace(ctx, SEATS, 1, 1));
  });

  it('says which rules it was played under, in the field the stored races have (#311)', () => {
    expect(startRaceLog(SEATS, 1, 0).rulesVersion).toBe(RULES_ID);
  });

  it('keeps a copy of each action, so a later change to the caller object does not rewrite history', () => {
    const log = startRaceLog(SEATS, 1, 0);
    const action = { type: 'move' as const, targetCellId: 'Z02_L1_00' };
    logAction(log, action);
    action.targetCellId = 'elsewhere';
    expect(log.actions[0]).toEqual({ type: 'move', targetCellId: 'Z02_L1_00' });
  });

  it('throws when an action does not fit the race it claims to be from', () => {
    const { log } = playLogged(1, 1);
    const broken = { ...log, actions: [{ type: 'move', targetCellId: 'nowhere' } as const] };
    expect(() => replayRace(ctx, broken)).toThrow(/action 0 refused/);
    expect(() => replayEnd(ctx, broken)).toThrow(/action 0 refused/);
  });
});

describe('a race with its own grid (#273)', () => {
  const grid = [3, 2, 1, 0];

  it('starts the cars in that grid, plays its pole sitter first, and keeps it in the log', () => {
    const state = createRace(ctx, SEATS, 2, 5, grid);
    expect(state.turn.order).toEqual([4, 3, 2, 1]);
    expect(state.cars.map((car) => car.cellId)).toEqual(
      createRace(ctx, SEATS, 2, 5, [0, 1, 2, 3])
        .cars.map((car) => car.cellId)
        .reverse()
    );
    expect(startRaceLog(SEATS, 2, 5, grid).grid).toEqual(grid);
    expect(startRaceLog(SEATS, 2, 5)).not.toHaveProperty('grid');
  });

  it('replays to the state the live race ended in', () => {
    const state = createRace(ctx, SEATS, 2, 5, grid);
    const log = startRaceLog(SEATS, 2, 5, grid);
    for (let turn = 0; turn < 2000 && state.winnerCarId === null; turn += 1) {
      const car = getActiveCar(state);
      const action = decideBotAction(ctx, state, car.isBot ? undefined : 'autopilot').action;
      expect(applyAction(ctx, state, action).ok).toBe(true);
      logAction(log, action);
    }
    expect(state.winnerCarId).not.toBeNull();
    expect(replayEnd(ctx, log)).toEqual(state);
    expect(replayRace(ctx, log)[0]).toEqual(createRace(ctx, SEATS, 2, 5, grid));
  });

  it('refuses a grid that is not one slot per car', () => {
    for (const bad of [
      [0, 1, 2],
      [0, 0, 1, 2],
      [0, 1, 2, 4],
      [0, 1, 2, 1.5]
    ]) {
      expect(() => createRace(ctx, SEATS, 2, 5, bad)).toThrow(/Grid/);
    }
  });
});
