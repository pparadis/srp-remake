import type { TrackCell, TrackData } from '../../types/track';

/** Where the number of a pit box is written, from the centre of the box (away from the driving lane). */
const NUMBER_OFFSET = 25;

export interface PitBoxView {
  cell: TrackCell;
  carId: number;
  /** A car of this race owns it; the others are drawn dim. */
  used: boolean;
  mine: boolean;
  /** The bay along the row. */
  length: number;
  /** Centre of the number. */
  label: { x: number; y: number };
}

/** The pit boxes as the board marks them (#332): one per car number, lit for the `cars` in the race, `myCarId`'s stands out. */
export function pitBoxViews(track: TrackData, cars: number, myCarId: number | null): PitBoxView[] {
  const [first, second] = track.cells.filter((c) => c.box !== undefined);
  const length =
    first && second ? Math.hypot(second.pos.x - first.pos.x, second.pos.y - first.pos.y) - 5 : 0;
  return track.cells.flatMap((cell) => {
    if (cell.box === undefined) return [];
    // the cell of the driving lane beside the box has the same forwardIndex
    const beside = track.cells.find(
      (c) => c.laneIndex === cell.laneIndex && !c.box && c.forwardIndex === cell.forwardIndex
    );
    const from = beside ?? cell;
    const d = Math.hypot(cell.pos.x - from.pos.x, cell.pos.y - from.pos.y) || 1;
    return [
      {
        cell,
        carId: cell.box,
        used: cell.box <= cars,
        mine: cell.box === myCarId,
        length,
        label: {
          x: cell.pos.x + ((cell.pos.x - from.pos.x) / d) * NUMBER_OFFSET,
          y: cell.pos.y + ((cell.pos.y - from.pos.y) / d) * NUMBER_OFFSET
        }
      }
    ];
  });
}
