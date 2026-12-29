import { describe, expect, it } from 'vitest';
import type { RaceScale } from '../rules/resource_rules';
import type { Car, CarSetup } from '../types/car';
import bigOval from '../../../public/tracks/oval32_3lanes.json';
import { parseTrack } from '../../validation/track_schema';
import {
  isHeavy,
  loweredTireCap,
  moveFactor,
  recommendedFuel,
  resourcesOf,
  roundWear
} from './resource_system';
import { resources as rules } from './test_resources';
import { buildTrackIndex } from './track_index';

const race = (raceLaps: number): RaceScale => ({ raceLaps, spineLen: 28 });
const setup = (over: Partial<CarSetup> = {}): CarSetup => ({
  compound: 'medium',
  psi: { fl: 32, fr: 32, rl: 32, rr: 32 },
  wing: 'medium',
  ...over
});
const car = (over: Partial<Pick<Car, 'tire' | 'fuel' | 'setup'>> = {}) => ({
  tire: 100,
  fuel: 60,
  setup: setup(),
  ...over
});

describe('[wear-per-cell] the same rates everywhere', () => {
  it('a full tank is 250 cells of 8s, and a softer tire wears faster per cell', () => {
    const at = (compound: CarSetup['compound']) => rules.wearRates(setup({ compound }));
    expect(100 / at('medium').fuelRate).toBeCloseTo(250, 5);
    expect([at('hard'), at('medium'), at('soft')].map((r) => r.tireRate)).toEqual([0.3, 0.4, 0.5]);
  });

  it('do not know the track or the length of the race', () => {
    const bigIndex = buildTrackIndex(parseTrack(bigOval));
    for (const raceLaps of [1, 5, 50]) {
      const big = resourcesOf({ raceLaps }, bigIndex);
      for (const compound of ['hard', 'medium', 'soft'] as const) {
        expect(big.wearRates(setup({ compound }))).toEqual(rules.wearRates(setup({ compound })));
      }
    }
  });
});

describe('move size and rounding [wear-by-move-size]', () => {
  it('a 7 or less is conservative, an 8 normal, a 9 high consumption', () => {
    expect(moveFactor(1)).toEqual({ fuel: 0.85, tire: 0.9 });
    expect(moveFactor(7)).toEqual({ fuel: 0.85, tire: 0.9 });
    expect(moveFactor(8)).toEqual({ fuel: 1, tire: 1 });
    expect(moveFactor(9)).toEqual({ fuel: 1.2, tire: 1.1 });
  });

  it('keeps costs to a tenth', () => {
    expect(roundWear(5.2 * 0.85)).toBe(4.4);
    expect(roundWear(0.04)).toBe(0);
    expect(roundWear(94.8 - 5.2)).toBe(89.6);
  });
});

describe('recommended fuel', () => {
  it('is what a race of 8s needs, rounded up to 5, and never below the lightest load', () => {
    expect([1, 3, 5, 6, 8].map((laps) => recommendedFuel(race(laps)))).toEqual([
      40, 40, 60, 70, 90
    ]);
  });

  it('is a full tank from 9 laps of 28 cells', () => {
    expect(recommendedFuel(race(9))).toBe(100);
    expect(recommendedFuel(race(50))).toBe(100);
  });
});

describe('the rules of a race', () => {
  it('is heavy above 70 fuel only [heavy-tank]', () => {
    expect(isHeavy({ fuel: 71 })).toBe(true);
    expect(isHeavy({ fuel: 70 })).toBe(false);
  });

  it('caps a move by compound, and at 4 when a tire or the tank is empty [worn-out]', () => {
    expect(rules.moveCap(car({ setup: setup({ compound: 'hard' }) }))).toBe(8);
    expect(rules.moveCap(car({ setup: setup({ compound: 'soft' }) }))).toBe(9);
    expect(rules.moveCap(car({ tire: 0 }))).toBe(4);
    expect(rules.moveCap(car({ fuel: 0 }))).toBe(4);
  });

  it('[worn-tires] caps a move at 7, 6 and 5 below 25, 17 and 10% tire, the same on every compound', () => {
    const caps = (compound: 'hard' | 'medium' | 'soft') =>
      [25, 24.9, 17, 16.9, 10, 9.9, 0.1, 0].map((tire) =>
        rules.moveCap(car({ tire, setup: setup({ compound }) }))
      );
    expect(caps('soft')).toEqual([9, 7, 7, 6, 6, 5, 5, 4]);
    expect(caps('medium')).toEqual([8, 7, 7, 6, 6, 5, 5, 4]);
    expect(caps('hard')).toEqual([8, 7, 7, 6, 6, 5, 5, 4]);
  });

  it('[worn-tires] the lowest limit counts, and the points for five turns stay', () => {
    const soft = (over: Partial<Car>, wing: 'low' | 'high' = 'high') =>
      car({ ...over, setup: setup({ compound: 'soft', wing }) });
    // an empty tank stops at 4 however good the tires are; fuel that is only low does not slow the car
    expect(rules.moveCap(soft({ tire: 20, fuel: 0 }))).toBe(4);
    expect(rules.moveCap(soft({ tire: 20, fuel: 1 }))).toBe(7);
    // the wing and a heavy tank change the points for five turns, never the cap; worn tires the other way round
    for (const tire of [100, 20, 5]) {
      expect(rules.cycleBudget(soft({ tire, fuel: 60 }))).toBe(41);
      expect(rules.cycleBudget(soft({ tire, fuel: 60 }, 'low'))).toBe(43);
      expect(rules.cycleBudget(soft({ tire, fuel: 80 }))).toBe(40);
      expect(rules.moveCap(soft({ tire, fuel: 80 }))).toBe(
        rules.moveCap(soft({ tire, fuel: 60 }, 'low'))
      );
    }
  });

  it('[worn-tires] tells the new limit only when the tires are what lowered it', () => {
    expect(loweredTireCap(26, car({ tire: 25 }))).toBeNull();
    expect(loweredTireCap(26, car({ tire: 24.9 }))).toBe(7);
    expect(loweredTireCap(26, car({ tire: 9 }))).toBe(5);
    expect(loweredTireCap(24, car({ tire: 18 }))).toBeNull(); // below that mark already
    expect(loweredTireCap(5, car({ tire: 0 }))).toBe(4);
    expect(loweredTireCap(9, car({ tire: 100 }))).toBeNull(); // a stop
    // an empty tank holds the car at 4 whatever the tires do
    expect(loweredTireCap(26, car({ tire: 24, fuel: 0 }))).toBeNull();
    expect(loweredTireCap(26, car({ tire: 0, fuel: 0 }))).toBeNull();
  });

  it('keeps the budget under cap x 5', () => {
    // soft at Low wing and light: 42 + 1 = 43, under 45; the clamp only bites on a table change
    expect(rules.cycleBudget(car({ setup: setup({ compound: 'soft', wing: 'low' }) }))).toBe(43);
  });

  it('accepts the loads the grid allows and refuses the others', () => {
    expect(rules.isValidSetup(setup())).toBe(true);
    for (const fuelLoad of [40, 65, 100]) {
      expect(rules.isValidSetup(setup({ fuelLoad }))).toBe(true);
    }
    for (const fuelLoad of [35, 42, 105]) {
      expect(rules.isValidSetup(setup({ fuelLoad }))).toBe(false);
    }
    expect(rules.isValidSetup(setup({ compound: 'wet' as never }))).toBe(false);
  });
});
