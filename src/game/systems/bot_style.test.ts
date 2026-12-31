import { describe, expect, it } from 'vitest';
import {
  gridSlots,
  normalizeSeed,
  PERSONALITIES,
  personalityFor,
  personalityOf,
  sentStyle,
  styleKeyOf,
  SEEDED_STYLES,
  turnOrderOf,
  unit
} from './bot_style';

describe('personalityOf', () => {
  it('is a pure function of seed and car; seed 0 is the neutral baseline', () => {
    expect(personalityOf(12345, 3)).toEqual(personalityOf(12345, 3));
    for (let car = 1; car <= 8; car += 1) expect(personalityOf(0, car).key).toBe('balanced');
  });

  it('gives any three cars in a row three different drivers (#347)', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      for (let first = 1; first <= 9; first += 1) {
        const keys = [0, 1, 2].map((i) => personalityOf(seed, first + i).key);
        expect(new Set(keys).size).toBe(3);
      }
    }
  });

  it('is well distributed: every driver appears for every car about a third of the time', () => {
    const seeds = 2000;
    for (const car of [1, 2, 3, 4, 7]) {
      const counts = new Map<string, number>();
      for (let seed = 1; seed <= seeds; seed += 1) {
        const key = personalityOf(seed, car).key;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const key of SEEDED_STYLES) {
        const share = (counts.get(key) ?? 0) / seeds;
        expect(share).toBeGreaterThan(0.29);
        expect(share).toBeLessThan(0.38);
      }
    }
  });

  it('says in one line what to expect of each driver', () => {
    for (const key of SEEDED_STYLES) expect(PERSONALITIES[key].line).toBeTruthy();
  });
});

describe('the styles before #347', () => {
  const old = ['pusher', 'steady', 'racer', 'defender', 'strategist'];

  it('each load as one of the three drivers, and all three come up', () => {
    const now = old.map((key) => personalityFor(key).key);
    expect(new Set(now)).toEqual(new Set(SEEDED_STYLES));
  });

  it('a page gets a name that pages from before #347 know too, and reads the same driver from it', () => {
    for (const key of SEEDED_STYLES) {
      expect(old).toContain(sentStyle(key));
      expect(personalityFor(sentStyle(key)).key).toBe(key);
    }
    // an old season sends what it holds, and so do the two that kept their name
    for (const key of [...old, 'balanced', 'adaptive']) expect(sentStyle(key)).toBe(key);
  });

  it('an unknown key drives like the neutral bot', () => {
    expect(personalityFor('nobody').key).toBe('balanced');
    expect(personalityFor('constructor').key).toBe('balanced');
  });
});

describe('grid and play order [seeded-grid]', () => {
  it('keeps car order at seed 0', () => {
    expect(gridSlots(0, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(turnOrderOf(0, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('is a permutation of the slots, the same for the same seed, different for other seeds', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 100; seed += 1) {
      const slots = gridSlots(seed, 6);
      expect([...slots].sort()).toEqual([0, 1, 2, 3, 4, 5]);
      expect(gridSlots(seed, 6)).toEqual(slots);
      seen.add(slots.join(','));
    }
    expect(seen.size).toBeGreaterThan(30);
  });

  it('is uniform: every car starts on pole about a quarter of the time', () => {
    const poles = [0, 0, 0, 0];
    for (let seed = 1; seed <= 2000; seed += 1) poles[gridSlots(seed, 4).indexOf(0)]! += 1;
    for (const count of poles) expect(count / 2000).toBeGreaterThan(0.2);
  });

  it('plays the pole sitter first', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const order = turnOrderOf(seed, 4);
      const slots = gridSlots(seed, 4);
      expect(order.map((carId) => slots[carId - 1])).toEqual([0, 1, 2, 3]);
    }
  });
});

describe('seed helpers', () => {
  it('accepts non-negative integers only', () => {
    expect(normalizeSeed('42')).toBe(42);
    expect(normalizeSeed(7)).toBe(7);
    for (const bad of ['abc', -1, 1.5, '', undefined, 2 ** 40]) expect(normalizeSeed(bad)).toBe(0);
  });

  it('unit() is in [0, 1) and deterministic', () => {
    for (let i = 0; i < 100; i += 1) {
      const u = unit(i, 3);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      expect(unit(i, 3)).toBe(u);
    }
  });
});

describe('styleKeyOf (#273)', () => {
  it('is the style personalityOf gives, for many seeds and cars', () => {
    for (let seed = 0; seed <= 100; seed += 1) {
      for (let car = 1; car <= 11; car += 1) {
        expect(styleKeyOf(seed, car)).toBe(personalityOf(seed, car).key);
      }
    }
  });
});

describe('a dealt grid (#273)', () => {
  it('plays the pole sitter of that grid first, and says no to a seed shuffle', () => {
    expect(turnOrderOf(7, 4, [3, 2, 1, 0])).toEqual([4, 3, 2, 1]);
    expect(turnOrderOf(7, 4, [3, 2, 1, 0])).not.toEqual(turnOrderOf(7, 4));
  });
});
