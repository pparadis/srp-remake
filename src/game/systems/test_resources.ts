import { resourcesOf } from './resource_system';

/** The lane lengths of the small oval (`oval16_3lanes`). */
export const OVAL_LANES = new Map([
  [1, 28],
  [2, 30],
  [3, 32]
]);

// The resource rules of a 5-lap race on that oval, for tests that need a `ResourceRules` and not a race.
export const resources = resourcesOf({ raceLaps: 5 }, { spineLen: 28, laneLength: OVAL_LANES });
