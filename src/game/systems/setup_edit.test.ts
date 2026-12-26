import { describe, expect, it } from 'vitest';
import type { CarSetup } from '../types/car';
import { editableSetup, nudgeFuel, nudgeWing } from './setup_edit';

const base = (): CarSetup => ({
  compound: 'medium',
  psi: { fl: 22, fr: 22, rl: 22, rr: 22 },
  wing: 'medium'
});

describe('setup edits', () => {
  it('moves the wing one level and stops at the ends', () => {
    const setup = base();
    nudgeWing(setup, -1);
    expect(setup.wing).toBe('low');
    nudgeWing(setup, -1);
    expect(setup.wing).toBe('low');
    nudgeWing(setup, 1);
    nudgeWing(setup, 1);
    nudgeWing(setup, 1);
    expect(setup.wing).toBe('high');
  });

  it('steps the fuel load by 5 from a full tank, between 40 and 100', () => {
    const setup = base();
    nudgeFuel(setup, 1);
    expect(setup.fuelLoad).toBe(100);
    nudgeFuel(setup, -1);
    expect(setup.fuelLoad).toBe(95);
    for (let i = 0; i < 20; i++) nudgeFuel(setup, -1);
    expect(setup.fuelLoad).toBe(40);
  });

  it('edits a copy, on a full tank when the setup names no load', () => {
    const original = base();
    const edited = editableSetup(original);
    expect(edited.fuelLoad).toBe(100);
    edited.psi.fl = 30;
    expect(original).toEqual(base());
    expect(editableSetup({ ...original, fuelLoad: 60 }).fuelLoad).toBe(60);
  });
});
