import { FUEL_LOAD_MIN, FUEL_LOAD_STEP, WING_LEVELS } from '../constants';
import { must } from '../must';
import type { CarSetup } from '../types/car';

// The edits of the setup panels (grid setup, pit stop), shared so the two say the same. All of them change `setup`.

/** A copy to edit; a setup that names no fuel load starts from a full tank. */
export function editableSetup(setup: CarSetup): CarSetup {
  return { ...structuredClone(setup), fuelLoad: setup.fuelLoad ?? 100 };
}

/** "-1" is a lower wing (faster, wears more), "+1" a higher one (slower, saves tires and fuel). */
export function nudgeWing(setup: CarSetup, delta: number): void {
  const index = WING_LEVELS.indexOf(setup.wing) + delta;
  setup.wing = must(
    WING_LEVELS[Math.max(0, Math.min(WING_LEVELS.length - 1, index))],
    'wing level'
  );
}

/** "-" is a lighter tank (faster while it is heavy, less range), "+" a heavier one; `direction` is -1 or 1. */
export function nudgeFuel(setup: CarSetup, direction: -1 | 1): void {
  setup.fuelLoad = Math.max(
    FUEL_LOAD_MIN,
    Math.min(100, (setup.fuelLoad ?? 100) + direction * FUEL_LOAD_STEP)
  );
}
