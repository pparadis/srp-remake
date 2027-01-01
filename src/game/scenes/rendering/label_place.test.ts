import { describe, expect, it } from 'vitest';
import { placeLabels } from './label_place';

// a road running right, below the middle of the board: "outer" is down
const label = { x: 0, y: 100, angle: 0, width: 28, height: 16 };
const middle = { x: 0, y: 0 };

describe('[push] where the odds of a push go (#271)', () => {
  it('beside its marker, on the side away from the middle', () => {
    const [at] = placeLabels([label], [], middle);
    expect(at!.x).toBeCloseTo(0);
    expect(at!.y).toBeCloseTo(118.5);
  });

  it('never over another target: it takes the next free side', () => {
    // the next lane out has a target
    const below = { x: 0, y: 124, r: 11 };
    const [at] = placeLabels([label], [below], middle);
    expect(at!.y).toBeCloseTo(81.5);
    // both lanes taken: along the road
    const [along] = placeLabels([label], [below, { x: 0, y: 76, r: 11 }], middle);
    expect(along!.y).toBeCloseTo(100);
    expect(along!.x).toBeCloseTo(24.5);
  });

  it('not over another label, and nowhere when there is no room', () => {
    const [a, b] = placeLabels([label, label], [], middle);
    expect(Math.abs(a!.y - b!.y)).toBeGreaterThanOrEqual(16);
    expect(placeLabels([label], [{ x: 0, y: 100, r: 200 }], middle)).toEqual([null]);
  });
});
