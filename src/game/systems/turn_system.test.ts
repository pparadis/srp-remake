import { describe, expect, it } from 'vitest';
import { advanceTurn, getCurrentCarId } from './turn_system';

describe('turnSystem', () => {
  it('returns null when there are no cars', () => {
    const state = { order: [], index: 0 };
    expect(getCurrentCarId(state)).toBeNull();
  });

  it('returns null when index points outside order bounds', () => {
    const state = { order: [7, 8], index: 99 };
    expect(getCurrentCarId(state)).toBeNull();
  });

  it('advances and wraps turn index', () => {
    const state = { order: [1, 2], index: 0 };
    expect(getCurrentCarId(state)).toBe(1);
    advanceTurn(state);
    expect(getCurrentCarId(state)).toBe(2);
    advanceTurn(state);
    expect(getCurrentCarId(state)).toBe(1);
  });

  it('does not advance when turn order is empty', () => {
    const state = { order: [], index: 0 };
    advanceTurn(state);
    expect(state.index).toBe(0);
    expect(getCurrentCarId(state)).toBeNull();
  });
});
