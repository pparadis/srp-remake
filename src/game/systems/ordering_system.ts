import type { Car } from '../types/car';
import type { TrackCell, TrackData } from '../types/track';
import { buildLaneSequence } from './lane_sequence';
import { lane1FwdByZoneOf, rankPosition, trackFwd, type TrackIndex } from './track_index';

interface CarSortKey {
  lapCount: number;
  progressIndex: number;
  carId: number;
}

interface SortCarsOptions {
  /** The play order of the round (`turn.order`), which breaks ties. */
  turnOrder?: number[];
  // With the track index, cars rank by lap position (no ties inside a lane, #114); without it by forwardIndex.
  trackIndex?: TrackIndex;
}

export function getCellForwardIndex(cellId: string, cellMap: Map<string, TrackCell>): number {
  const cell = cellMap.get(cellId);
  // Pit cells are ranked by the lane-1 cell beside them (their own forwardIndex is another scale).
  return cell ? trackFwd(cell, lane1FwdByZoneOf(cellMap)) : -1;
}

export function computeCarSortKey(
  car: Car,
  cellMap: Map<string, TrackCell>,
  progressMap?: Map<string, number>,
  trackIndex?: TrackIndex
): CarSortKey {
  const cell = cellMap.get(car.cellId);
  const progressIndex =
    progressMap?.get(car.cellId) ??
    (trackIndex && cell
      ? rankPosition(trackIndex, cell)
      : getCellForwardIndex(car.cellId, cellMap));
  const lapCount = car.lapCount ?? 0;
  return { lapCount, progressIndex, carId: car.carId };
}

/**
 * The cars in race order, leader first: the one order of the live standings, the next round's play order and the final
 * results (#339). Level cars (same lap, same place along it) keep their order in `turnOrder`, which is fixed inside a
 * round, so they do not swap places as turns pass; without one, the lower car number is first.
 */
export function sortCarsByProgress(
  cars: Car[],
  cellMap: Map<string, TrackCell>,
  options: SortCarsOptions = {}
): Car[] {
  const turnRank = new Map((options.turnOrder ?? []).map((carId, i) => [carId, i]));
  const rankOf = (carId: number) => turnRank.get(carId) ?? turnRank.size;
  return cars
    .map((car) => ({ car, key: computeCarSortKey(car, cellMap, undefined, options.trackIndex) }))
    .sort(
      ({ key: a }, { key: b }) =>
        // Same lap: further along the lap is ahead. Cars behind the line (lapCount -1) rank below the front row, and a
        // car that just crossed the line (fwd 0) is behind one further into its lap.
        b.lapCount - a.lapCount ||
        b.progressIndex - a.progressIndex ||
        rankOf(a.carId) - rankOf(b.carId) ||
        a.carId - b.carId
    )
    .map(({ car }) => car);
}

export function buildProgressMap(track: TrackData, spineLane = 1): Map<string, number> {
  const byId = new Map(track.cells.map((c) => [c.id, c]));
  const spineSeq = buildLaneSequence(track.cells, byId, spineLane);
  const spineLen =
    spineSeq.length > 0
      ? spineSeq.length
      : Math.max(1, Math.max(...track.cells.map((c) => c.forwardIndex)) + 1);

  const progressMap = new Map<string, number>();
  const laneIndices = new Set(track.cells.map((c) => c.laneIndex));
  for (const laneIndex of laneIndices) {
    const seq = buildLaneSequence(track.cells, byId, laneIndex);
    if (seq.length === 0) continue;
    const denom = Math.max(1, seq.length - 1);
    let i = 0;
    for (const cell of seq) {
      const progress = i / denom;
      const progressIndex = progress * (spineLen - 1);
      progressMap.set(cell.id, progressIndex);
      i += 1;
    }
  }
  return progressMap;
}
