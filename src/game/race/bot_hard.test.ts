import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import type { TrackData } from '../types/track';
import { HARD_CANDIDATES } from './bot_hard';
import {
  applyAction,
  computeTargets,
  createRace,
  createRaceContext,
  decideBotAction,
  getActiveCar,
  type RaceState
} from './race_engine';

const ctx = createRaceContext(track as unknown as TrackData);

// Car 1 (Hard) on lane 1 at forwardIndex 8, with three broken-down cars that stay where they are:
// lane 1 at 15 and 17, lane 2 at 15. Greedy runs the 6 cells to the one free cell behind the
// lane-1 blocker and then has to squeeze past it; the lookahead sees that and changes lane now.
function blockedTrack(level: 'normal' | 'hard'): RaceState {
  const state = createRace(
    ctx,
    Array.from({ length: 4 }, (_slot, i) => ({
      isBot: true,
      ownerId: `BOT${i + 1}`,
      botLevel: level
    })),
    5
  );
  state.cars[0]!.cellId = 'Z09_L1_00';
  ['Z18_L1_00', 'Z16_L2_00', 'Z16_L1_00'].forEach((cellId, i) => {
    Object.assign(state.cars[i + 1]!, { cellId, state: 'DNF' });
  });
  return state;
}

describe('hard bot lookahead', () => {
  it("overrides Normal's pick on some turns of a real race (the lookahead is not a no-op)", () => {
    const state = createRace(
      ctx,
      Array.from({ length: 4 }, (_slot, i) => ({
        isBot: true,
        ownerId: `BOT${i + 1}`,
        botLevel: 'hard' as const
      })),
      5,
      1
    );
    let differs = 0;
    for (let turn = 0; turn < 60 && state.winnerCarId === null; turn += 1) {
      const hard = decideBotAction(ctx, state);
      if (
        JSON.stringify(hard.action) !== JSON.stringify(decideBotAction(ctx, state, 'normal').action)
      ) {
        differs += 1;
      }
      applyAction(ctx, state, hard.action);
    }
    expect(differs).toBeGreaterThan(0);
  });

  it('only considers the best few candidates and reports their lookahead values', () => {
    const decision = decideBotAction(ctx, blockedTrack('hard'));
    expect(decision.trace!.candidates.length).toBeLessThanOrEqual(HARD_CANDIDATES);
    expect(decision.trace!.candidates.length).toBeGreaterThan(1);
    expect(decision.trace!.selectedCellId).toBe(
      decision.action.type === 'move' ? decision.action.targetCellId : null
    );
    // Every candidate is a legal target of the current position.
    const legal = computeTargets(ctx, blockedTrack('hard'), getActiveCar(blockedTrack('hard')));
    for (const c of decision.trace!.candidates) expect(legal.has(c.cellId)).toBe(true);
  });

  it('is deterministic and leaves the race untouched', () => {
    const state = blockedTrack('hard');
    const before = JSON.stringify(state);
    const a = decideBotAction(ctx, state);
    expect(JSON.stringify(state)).toBe(before);
    expect(decideBotAction(ctx, blockedTrack('hard')).action).toEqual(a.action);
  });

  it('takes a shorter move now that only pays off later in the move cycle (#39)', () => {
    // A lone car at the start of 5 laps: one cell less now is the same distance a cycle later, on less tire and fuel.
    const start = () =>
      createRace(ctx, [{ isBot: true, ownerId: 'BOT1', botLevel: 'hard' as const }], 5);
    const forward = (state: RaceState) =>
      ctx.cellMap.get(state.cars[0]!.cellId)!.forwardIndex -
      ctx.cellMap.get(start().cars[0]!.cellId)!.forwardIndex;
    const play = (first: 'hard' | 'normal') => {
      const state = start();
      applyAction(ctx, state, decideBotAction(ctx, state, first).action);
      const now = forward(state);
      for (let move = 1; move < 5; move += 1) {
        applyAction(ctx, state, decideBotAction(ctx, state, 'normal').action);
      }
      return { now, later: forward(state), car: state.cars[0]! };
    };
    const hard = play('hard');
    const oneMove = play('normal');
    expect(hard.now).toBeLessThan(oneMove.now);
    expect(hard.later).toBeGreaterThanOrEqual(oneMove.later);
    expect(hard.car.tire).toBeGreaterThan(oneMove.car.tire);
    expect(hard.car.fuel).toBeGreaterThan(oneMove.car.fuel);
  });

  it('plays the same race twice from the same seed', () => {
    const play = () => {
      const state = createRace(
        ctx,
        Array.from({ length: 4 }, (_slot, i) => ({
          isBot: true,
          ownerId: `BOT${i + 1}`,
          botLevel: 'hard' as const
        })),
        5,
        7
      );
      const moves: string[] = [];
      for (let turn = 0; turn < 24; turn += 1) {
        const { action } = decideBotAction(ctx, state);
        moves.push(JSON.stringify(action));
        applyAction(ctx, state, action);
      }
      return moves;
    };
    expect(play()).toEqual(play());
  });

  it("falls back to Normal's move when there is a single choice", () => {
    const state = blockedTrack('hard');
    state.cars[0]!.moveCycle = { index: 4, spent: [10, 10, 10, 9, 0] }; // 1 budget left: one target
    const hard = decideBotAction(ctx, state);
    expect(hard.action).toEqual(decideBotAction(ctx, state, 'normal').action);
  });

  it('plans a pit stop that a worn car needs and fits the ideal setup', () => {
    const state = createRace(
      ctx,
      [
        { isBot: true, ownerId: 'BOT1', botLevel: 'hard' },
        { isBot: false, ownerId: 'P2' }
      ],
      12
    );
    Object.assign(state.cars[0]!, { cellId: 'PIT_04', lapCount: 5, tire: 4, fuel: 6 });
    const decision = decideBotAction(ctx, state);
    expect(decision.action).toMatchObject({ type: 'pit' });
  });

  it('enters the pit lane when worn out on a long race (the stop is valued ahead of the lap it costs)', () => {
    const state = createRace(
      ctx,
      [
        { isBot: true, ownerId: 'BOT1', botLevel: 'hard' },
        { isBot: false, ownerId: 'P2' }
      ],
      12
    );
    Object.assign(state.cars[0]!, { cellId: 'Z20_L1_00', lapCount: 4, tire: 5, fuel: 20 });
    const action = decideBotAction(ctx, state).action;
    if (action.type !== 'move') throw new Error('expected a move');
    expect(ctx.cellMap.get(action.targetCellId)!.tags).toContain('PIT_ENTRY');
  });
});
