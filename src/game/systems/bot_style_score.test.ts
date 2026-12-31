import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import {
  applyAction,
  createRace,
  createRaceContext,
  decideBotAction,
  type RaceState
} from '../race/race_engine';
import type { TrackData } from '../types/track';
import type { PersonalityKey } from './bot_style';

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
  it('the neutral bot and the loner front-load the cycle (8-8-8-8-3), the shadow spends it evenly', () => {
    expect(spends('balanced', 5)).toEqual([8, 8, 8, 8, 3]);
    expect(spends('loner', 5)).toEqual([8, 8, 8, 8, 3]);
    const shadow = spends('shadow', 5);
    expect(Math.max(...shadow) - Math.min(...shadow)).toBeLessThanOrEqual(1);
  });

  it('an inner-lane driver works its way in from the outer lane', () => {
    const state = createRace(
      ctx,
      Array.from({ length: 3 }, (_item, i) => ({
        isBot: true,
        ownerId: `B${i}`,
        style: 'loner' as const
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

  // One car 7 cells ahead in the lane of the car, the lanes next to it free.
  it('the shadow ends its move in the tow of the car ahead, the loner next to it or past it', () => {
    const tucked = (style: PersonalityKey) => {
      const state = createRace(
        ctx,
        [
          { isBot: true, ownerId: 'A', style },
          { isBot: true, ownerId: 'B' }
        ],
        5,
        0
      );
      Object.assign(state.cars[0]!, { cellId: 'Z05_L1_00' });
      Object.assign(state.cars[1]!, { cellId: 'Z12_L1_00' });
      const applied = applyAction(ctx, state, decideBotAction(ctx, state).action);
      expect(applied.ok).toBe(true);
      return (state.cars[0]!.draftTurns ?? 0) > 0;
    };
    expect(tucked('shadow')).toBe(true);
    expect(tucked('loner')).toBe(false);
  });

  it('the loner and the roamer go around a row of cars at once, the shadow queues behind it', () => {
    expect(behindAWall('loner').laneIndex).not.toBe(1);
    expect(behindAWall('roamer').laneIndex).not.toBe(1);
    expect(behindAWall('shadow').laneIndex).toBe(1);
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
