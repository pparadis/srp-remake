import { describe, expect, it } from 'vitest';
import track from '../../../public/tracks/oval16_3lanes.json';
import type { CarSetup } from '../types/car';
import type { TrackData } from '../types/track';
import { createFeelMemory, detectFeel } from '../systems/feel_events';
import { crossesStartLine } from '../systems/move_commit_system';
import {
  applyAction,
  computeTargets,
  createRace,
  createRaceContext,
  getActiveCar,
  type RaceState
} from './race_engine';

// The start line crosses the pit lane too (F1: a lap is credited whatever lane crosses the Line).
// Real track: lane-1 feeder Z20_L1_00 -> PIT_ENTRY PIT_00 -> ... -> PIT_08 (PIT_LINE, beside the START_FINISH cell and
// box 4) -> ... -> PIT_EXIT PIT_21 -> Z14_L1_00. Boxes 1 to 3 stand before the line, 4 to 11 on it or after it.
const ctx = createRaceContext(track as unknown as TrackData);
const SETUP: CarSetup = {
  compound: 'hard',
  psi: { fl: 22, fr: 22, rl: 20, rr: 20 },
  wing: 'medium' as const
};

function race(laps = 5, cars = 2): RaceState {
  return createRace(
    ctx,
    Array.from({ length: cars }, (_slot, i) => ({ isBot: false, ownerId: `P${i + 1}` })),
    laps
  );
}

// Puts the active car on `cellId` with `lapCount` laps done and plays one move or pit to `target`.
function play(state: RaceState, cellId: string, lapCount: number, target: string, pit = false) {
  const car = getActiveCar(state);
  car.cellId = cellId;
  car.lapCount = lapCount;
  const result = applyAction(
    ctx,
    state,
    pit
      ? { type: 'pit', targetCellId: target, setup: SETUP }
      : { type: 'move', targetCellId: target }
  );
  expect(result.ok).toBe(true);
  return car;
}

describe('pit-lane start line [lap-counting]', () => {
  it('tags exactly one pit cell as the line and exposes its forwardIndex', () => {
    expect(ctx.trackIndex.pitLineFwd).toBe(ctx.cellMap.get('PIT_08')!.forwardIndex);
  });

  it('credits one lap for a move along the pit lane onto the line cell, or over it', () => {
    expect(play(race(), 'PIT_06', 1, 'PIT_08').lapCount).toBe(2);
    expect(play(race(), 'PIT_06', 1, 'PIT_11').lapCount).toBe(2);
  });

  it('counts the way into a box on the line or past it, not one before it', () => {
    const cell = (id: string) => ctx.cellMap.get(id)!;
    const line = ctx.trackIndex.pitLineFwd;
    expect(crossesStartLine(cell('PIT_04'), cell('BOX_03'), line)).toBe(false);
    expect(crossesStartLine(cell('PIT_05'), cell('BOX_04'), line)).toBe(true);
    expect(crossesStartLine(cell('BOX_03'), cell('PIT_08'), line)).toBe(true);
    expect(crossesStartLine(cell('BOX_04'), cell('PIT_09'), line)).toBe(false);
  });

  it('does not credit the move from the lane-1 feeder onto the pit entry', () => {
    expect(play(race(), 'Z20_L1_00', 1, 'PIT_00').lapCount).toBe(1);
  });

  it('does not credit again from the pit line cell on, or at the pit exit onto lane 1', () => {
    expect(play(race(), 'PIT_08', 2, 'PIT_12').lapCount).toBe(2);
    const exit = play(race(), 'PIT_21', 2, 'Z14_L1_00');
    expect(exit.lapCount).toBe(2);
    expect(exit.cellId).toBe('Z14_L1_00');
  });

  it('a rear-grid car (-1) crossing in the pit lane goes to 0 without a win, even in a 1-lap race', () => {
    const state = race(1);
    const car = play(state, 'PIT_06', -1, 'PIT_08');
    expect(car.lapCount).toBe(0);
    expect(state.winnerCarId).toBeNull();
  });

  it.each([1, 3, 4, 11])(
    'a whole stop of car %i credits exactly one lap, like staying on track',
    (box) => {
      const state = race(9, box);
      state.cars.splice(0, box - 1); // that car alone on the track
      state.turn.order = [box];
      state.turn.index = 0;
      const car = getActiveCar(state);
      car.cellId = 'Z20_L1_00';
      car.lapCount = 1;
      const laps: number[] = [];
      for (let i = 0; i < 20 && (i === 0 || ctx.cellMap.get(car.cellId)!.laneIndex !== 1); i += 1) {
        const targets = computeTargets(ctx, state, car);
        const box = [...targets.keys()].find((id) =>
          ctx.cellMap.get(id)!.tags?.includes('PIT_BOX')
        );
        const forward = [...targets.keys()].sort(
          (a, b) => ctx.cellMap.get(b)!.forwardIndex - ctx.cellMap.get(a)!.forwardIndex
        )[0]!;
        const entry = [...targets.keys()].find((id) =>
          ctx.cellMap.get(id)!.tags?.includes('PIT_ENTRY')
        );
        const action =
          box && !car.pitServiced
            ? ({ type: 'pit', targetCellId: box, setup: SETUP } as const)
            : ({ type: 'move', targetCellId: entry ?? forward } as const);
        expect(applyAction(ctx, state, action).ok).toBe(true);
        laps.push(car.lapCount);
      }
      expect(ctx.cellMap.get(car.cellId)).toMatchObject({ laneIndex: 1, forwardIndex: 13 });
      expect(car.lapCount).toBe(2);
      // one credit, at the move that reaches the line cell, a box beside it or a cell beyond it
      expect(laps.filter((n, i) => n > (laps[i - 1] ?? 1))).toHaveLength(1);

      // The same stretch (feeder to past the line) on track credits the same single lap.
      const trackState = race(9, 1);
      const runner = getActiveCar(trackState);
      runner.cellId = 'Z20_L1_00';
      runner.lapCount = 1;
      for (let i = 0; i < 12 && runner.lapCount < 2; i += 1) {
        const t = computeTargets(ctx, trackState, runner);
        const best = [...t.keys()].filter((id) => ctx.cellMap.get(id)!.laneIndex === 1)[0];
        applyAction(ctx, trackState, { type: 'move', targetCellId: best! });
      }
      expect(runner.lapCount).toBe(2);
    }
  );

  it('[finish] the first car to complete raceLaps wins, even when it does it in the pit lane', () => {
    const state = race(3, 2);
    const [a, b] = state.cars;
    b!.cellId = 'Z20_L1_00';
    b!.lapCount = 2;
    const car = play(state, 'PIT_06', 2, 'PIT_08');
    expect(car).toBe(a);
    expect(state.winnerCarId).toBe(a!.carId);
    // B only got there second: the race is over, nothing more is accepted
    expect(applyAction(ctx, state, { type: 'skip' })).toEqual({
      ok: false,
      reason: 'race_finished'
    });
  });

  it('[finish] an on-track crossing that comes first wins; the pit car behind it never gets to cross', () => {
    const state = race(3, 2);
    const [a, b] = state.cars;
    a!.cellId = 'PIT_06';
    a!.lapCount = 2;
    state.turn.index = 1;
    const from = ctx.cellMap.get('Z28_L1_00')!;
    const car = getActiveCar(state);
    car.cellId = from.id;
    car.lapCount = 2;
    const wrap = [...computeTargets(ctx, state, car).keys()].find(
      (id) => ctx.cellMap.get(id)!.forwardIndex < from.forwardIndex
    );
    expect(applyAction(ctx, state, { type: 'move', targetCellId: wrap! }).ok).toBe(true);
    expect(state.winnerCarId).toBe(b!.carId);
    expect(a!.lapCount).toBe(2);
  });
});

describe('feel events for pit-lane crossings', () => {
  const view = (lapCount: number, cellId: string, finished = false) => ({
    myCarId: 1,
    raceLaps: 3,
    finished,
    canControl: false,
    cars: [{ carId: 1, lapCount, cellId, tire: 90, fuel: 90 }]
  });

  it('toasts a pit-lane crossing like a track crossing', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view(1, 'PIT_06'));
    expect(detectFeel(mem, view(2, 'PIT_08'))).toEqual([
      { type: 'move' },
      { type: 'lap', lap: 3, laps: 3, final: true }
    ]);
  });

  it('is silent for the first crossing (-1 to 0) in the pit lane', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view(-1, 'PIT_06'));
    expect(detectFeel(mem, view(0, 'PIT_08'))).toEqual([{ type: 'move' }]);
  });

  it('finishes the race from the pit lane with a finish event and no lap toast', () => {
    const mem = createFeelMemory();
    detectFeel(mem, view(2, 'PIT_06'));
    expect(detectFeel(mem, view(3, 'PIT_08', true))).toEqual([
      { type: 'move' },
      { type: 'finish' }
    ]);
  });
});
