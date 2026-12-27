// The tracks tools/gen_tracks.ts makes (#175). The cars and the cells keep their size, a bigger track is more cells.
import type { Corner, TrackSpec } from './gen_track';

/** A stadium: two straights of `straight` joined by half circles of radius `r`, centred on (cx, cy), clockwise. */
function stadium(cx: number, cy: number, straight: number, r: number): Corner[] {
  const hx = straight / 2 + r;
  return [
    { x: cx - hx, y: cy - r, r },
    { x: cx + hx, y: cy - r, r },
    { x: cx + hx, y: cy + r, r },
    { x: cx - hx, y: cy + r, r }
  ];
}

/** public/tracks/oval16_3lanes.json: an older, hand-run generator made its main lanes, this one makes its pit lane. */
export const OVAL16: TrackSpec = {
  trackId: 'oval16_3lanes',
  corners: stadium(560, 350, 520, 120),
  cellLength: 65,
  laneSpacing: 24,
  pit: {
    inset: 24,
    boxInset: 48,
    boxLength: 52,
    before: 5,
    after: 6,
    firstBox: 0,
    slide: {
      PIT_00: 4,
      PIT_04: -1,
      PIT_05: -4,
      PIT_15: 4,
      PIT_16: -3,
      PIT_17: 3,
      PIT_18: -4,
      PIT_19: -3,
      PIT_20: 3,
      PIT_21: -4,
      BOX_01: -10,
      BOX_11: 10
    }
  },
  start: { after: 2, distance: 130 }
};

/** The same oval twice as big: 56 cells on lane 1 instead of 28. */
const OVAL32: TrackSpec = {
  trackId: 'oval32_3lanes',
  corners: stadium(908, 388, 1040, 240),
  cellLength: 65,
  laneSpacing: 24,
  pit: {
    inset: 24,
    boxInset: 48,
    boxLength: 65,
    before: 0,
    after: 0,
    firstBox: 3,
    slide: { PIT_00: -1, PIT_16: 1 }
  },
  start: { after: 2, distance: 130 }
};

export const TRACK_SPECS: TrackSpec[] = [OVAL32];
