// What a bend costs in tire (#297). A cell on a straight wears 1, a cell in a bend more, by the degrees the lane turns in
// it: one formula for every track, read from the cells' places. Pure and Phaser-free.
import {
  BEND_DEGREES,
  INNER_MAIN_LANE,
  MAIN_LANES,
  MIDDLE_MAIN_LANE,
  OUTER_MAIN_LANE
} from '../constants';
import { must } from '../must';
import type { TrackData } from '../types/track';
import type { TrackIndex } from './track_index';

/** A figure for each main lane. */
export interface LaneTable {
  inner: number;
  middle: number;
  outer: number;
}

/** What a lap in each lane costs per lane-1 cell of progress: a lap outside is longer, so it counts the extra cells. */
export interface LaneWear {
  tire: LaneTable;
  fuel: LaneTable;
}

/**
 * The tire wear multiplier of every main-lane cell: 1 + (degrees / BEND_DEGREES)². The turn is rounded to a tenth of a
 * degree, so a browser and the server, whose `Math.atan2` may differ in the last digit, price a cell alike.
 */
export function bendFactors(track: TrackData): Map<string, number> {
  const factors = new Map<string, number>();
  for (const lane of MAIN_LANES) {
    const cells = track.cells
      .filter((c) => c.laneIndex === lane)
      .sort((a, b) => a.zoneIndex - b.zoneIndex);
    cells.forEach((cell, i) => {
      const before = must(cells.at(i - 1), 'cell before in the lane').pos;
      const after = must(cells[(i + 1) % cells.length], 'cell after in the lane').pos;
      const inX = cell.pos.x - before.x;
      const inY = cell.pos.y - before.y;
      const outX = after.x - cell.pos.x;
      const outY = after.y - cell.pos.y;
      const turn = Math.atan2(inX * outY - inY * outX, inX * outX + inY * outY);
      const degrees = Math.round(Math.abs(turn) * (1800 / Math.PI)) / 10;
      factors.set(cell.id, 1 + (degrees / BEND_DEGREES) ** 2);
    });
  }
  return factors;
}

/** The wear of a lap in each lane, spread over the lane-1 cells of the lap: what the bots plan and the stint readout counts. */
export function laneWearPerProgress({ track, bendFactor, spineLen }: TrackIndex): LaneWear {
  const table = (wearOf: (cellId: string) => number): LaneTable => {
    const lap = (lane: number) =>
      track.cells.reduce((sum, c) => sum + (c.laneIndex === lane ? wearOf(c.id) : 0), 0) / spineLen;
    return {
      inner: lap(INNER_MAIN_LANE),
      middle: lap(MIDDLE_MAIN_LANE),
      outer: lap(OUTER_MAIN_LANE)
    };
  };
  return { tire: table((id) => must(bendFactor.get(id), 'bend factor')), fuel: table(() => 1) };
}
