// The lanes as a trade-off (#268). The inside is short and hard on tires, the outside is long and easy on them. Fuel
// goes by progress (#297): a lap burns the same in every lane. Both come from the track's lane lengths. Pure and
// Phaser-free: the engine, the bots and the HUD all read these.
import {
  INNER_MAIN_LANE,
  LANE_PAYBACK,
  LANE_TIRE_INNER,
  MIDDLE_MAIN_LANE,
  OUTER_MAIN_LANE,
  PIT_LANE
} from '../constants';
import type { TrackIndex } from './track_index';

/** A figure for each main lane. */
export interface LaneTable {
  inner: number;
  middle: number;
  outer: number;
}

type LaneLengths = Pick<TrackIndex, 'laneLength'>;

const tireCache = new WeakMap<Map<number, number>, LaneTable>();

/** Tire wear multiplier per cell walked in each main lane. */
export function laneTireFactors({ laneLength }: LaneLengths): LaneTable {
  let table = tireCache.get(laneLength);
  if (table) return table;
  const inner = laneLength.get(INNER_MAIN_LANE) ?? 1;
  const factor = (lane: number) => {
    const len = laneLength.get(lane) ?? inner;
    const extra = (len - inner) / inner;
    return (LANE_TIRE_INNER * (1 - LANE_PAYBACK * extra) * inner) / len;
  };
  table = {
    inner: factor(INNER_MAIN_LANE),
    middle: factor(MIDDLE_MAIN_LANE),
    outer: factor(OUTER_MAIN_LANE)
  };
  tireCache.set(laneLength, table);
  return table;
}

/** Fuel multiplier per cell walked in a main lane: a longer lane burns less a cell, so its lap costs what lane 1's does. */
export function laneFuelFactor(laneIndex: number, { laneLength }: LaneLengths): number {
  if (laneIndex === PIT_LANE) return 1;
  const inner = laneLength.get(INNER_MAIN_LANE) ?? 1;
  return inner / (laneLength.get(laneIndex) ?? inner);
}

/** The tire table per lane-1 cell of progress: what the bots' plan and the stint readout count (fuel is 1 in every lane). */
export function laneTirePerProgress(track: LaneLengths): LaneTable {
  const { laneLength } = track;
  const tire = laneTireFactors(track);
  const inner = laneLength.get(INNER_MAIN_LANE) ?? 1;
  const length = (lane: number) => (laneLength.get(lane) ?? inner) / inner;
  return {
    inner: tire.inner * length(INNER_MAIN_LANE),
    middle: tire.middle * length(MIDDLE_MAIN_LANE),
    outer: tire.outer * length(OUTER_MAIN_LANE)
  };
}
