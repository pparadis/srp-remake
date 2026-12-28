import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import {
  applyAction,
  createRace,
  createRaceContext,
  decideBotAction,
  type RaceState
} from '../race/race_engine';
import { resources } from './test_resources';
import type { TrackData } from '../types/track';
import { buildPlanContext, stopIsDue } from './bot_plan';
import { PERSONALITIES, personalityFor, type PersonalityKey } from './bot_style';

const ctx = createRaceContext(track as unknown as TrackData);

function solo(
  style: PersonalityKey,
  laps = 5,
  level: 'easy' | 'normal' | 'hard' = 'normal'
): RaceState {
  const state = createRace(
    ctx,
    [{ isBot: true, ownerId: 'BOT1', botLevel: level, style }],
    laps,
    3
  );
  // The plain setup (budget 36, 35 while heavy) and a tank with fuel to spare, whatever the bot would pick on the grid.
  Object.assign(state.cars[0]!.setup, { compound: 'hard', wing: 'medium' });
  state.cars[0]!.fuel = 95;
  return state;
}

function spends(style: PersonalityKey, moves = 10): number[] {
  const state = solo(style);
  const out: number[] = [];
  for (let i = 0; i < moves; i += 1) {
    const result = applyAction(ctx, state, decideBotAction(ctx, state).action);
    if (!result.ok) throw new Error('rejected');
    out.push(result.moveSpend);
  }
  return out;
}

// Car A on lane 1 at fwd 4, three broken-down cars in a row from 7 cells ahead in its lane. Going around them and back into
// lane 1, or pushing past all three (#331), is over the 9-point cap, so a pass has to end in lane 2.
const behindAWall = (style: PersonalityKey, level: 'normal' | 'hard' = 'normal') => {
  const state = createRace(
    ctx,
    [
      { isBot: true, ownerId: 'A', style, botLevel: level },
      { isBot: true, ownerId: 'B' },
      { isBot: true, ownerId: 'C' },
      { isBot: true, ownerId: 'D' }
    ],
    5,
    0
  );
  Object.assign(state.cars[0]!, { cellId: 'Z05_L1_00' });
  ['Z12_L1_00', 'Z13_L1_00', 'Z14_L1_00'].forEach((cellId, i) =>
    Object.assign(state.cars[i + 1]!, { cellId, state: 'DNF' })
  );
  const action = decideBotAction(ctx, state).action;
  if (action.type !== 'move') throw new Error('expected a move');
  return ctx.cellMap.get(action.targetCellId)!;
};

describe('personality parameters on the Normal scorer', () => {
  it('the pusher front-loads the cycle (8-8-8-8-3), the steady driver spends it evenly (7 a move)', () => {
    expect(spends('pusher', 5)).toEqual([8, 8, 8, 8, 3]);
    expect(spends('steady', 5)).toEqual([7, 7, 7, 7, 7]);
  });

  it('balanced (seed 0) is the old Normal: the same moves as the pusher on an empty track', () => {
    expect(spends('balanced', 5)).toEqual([8, 8, 8, 8, 3]);
  });

  // `fails`: green while the check does not hold, red as soon as it does again (then remove `fails`).
  // Measured: it stays in lane 3 for the whole race; before the lanes cost tire (#268) it was in lane 1 after 2 moves.
  it.fails('KNOWN GAP (#297): an inner-lane driver works its way in from the outer lane', () => {
    const state = createRace(
      ctx,
      Array.from({ length: 3 }, (_item, i) => ({
        isBot: true,
        ownerId: `B${i}`,
        style: 'defender' as const
      })),
      5,
      0
    );
    // car 3 starts on lane 3; the others are parked
    state.cars[0]!.state = 'DNF';
    state.cars[1]!.state = 'DNF';
    state.turn.index = 2;
    for (let i = 0; i < 3; i += 1) {
      applyAction(ctx, state, decideBotAction(ctx, state).action);
      while (state.turn.order[state.turn.index] !== 3) applyAction(ctx, state, { type: 'skip' });
    }
    expect(ctx.cellMap.get(state.cars[2]!.cellId)!.laneIndex).toBe(1);
  });

  it('the pusher and the racer pass the car ahead with a lane change; the lane-loyal ones queue behind it', () => {
    for (const style of ['pusher', 'racer'] as const) {
      expect(behindAWall(style).laneIndex).not.toBe(1);
    }
    for (const style of ['steady', 'defender'] as const) {
      expect(behindAWall(style).laneIndex).toBe(1);
    }
  });

  it('the pit strategist shifts the stop decision: the early one is due before the late one', () => {
    const plan = buildPlanContext(ctx.trackIndex, 9, resources);
    const state = solo('balanced', 9);
    const car = state.cars[0]!;
    const cell = ctx.cellMap.get('Z20_L1_00')!;
    const dueAt = (style: ReturnType<typeof personalityFor>) => {
      let first: number | null = null;
      for (let tire = 100; tire >= 0 && first === null; tire -= 1) {
        if (stopIsDue({ ...car, tire, lapCount: 3 }, cell, { ...plan, style })) first = tire;
      }
      return first;
    };
    const early = { ...PERSONALITIES.strategist, pitGain: 12, pitWindow: 14 };
    const late = { ...PERSONALITIES.strategist, pitGain: -12, pitWindow: -5 };
    expect(dueAt(early)).toBeGreaterThan(dueAt(late) ?? -1);
  });
});

describe('Easy follows its style sloppily', () => {
  it('is deterministic for a seed but varies its choice across seeds', () => {
    const pick = (seed: number) => {
      const state = createRace(
        ctx,
        [
          { isBot: true, ownerId: 'B', botLevel: 'easy' },
          { isBot: true, ownerId: 'C' }
        ],
        5,
        seed
      );
      return JSON.stringify(decideBotAction(ctx, state).action);
    };
    expect(pick(11)).toBe(pick(11));
    expect(new Set(Array.from({ length: 30 }, (_item, i) => pick(i + 1))).size).toBeGreaterThan(2);
  });
});
