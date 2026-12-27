import type { TrackData } from '../../types/track';
import { BOX_BACK, PIT_LANE_EDGE, pitArea } from './pit_area';

/** Where the number of a pit box is written, from the back of the box (on the grass, past the kerb). */
const NUMBER_OFFSET = 17;
/** Keeps the coloured lines of two neighbours side by side, not on top of each other. */
const MARGIN = 2;

interface Vec {
  x: number;
  y: number;
}

export interface PitBoxView {
  carId: number;
  /** A car of this race owns it; the others are drawn dim. */
  used: boolean;
  mine: boolean;
  /** Three sides of the box, open onto the driving lane: from the lane to the back, along it and to the lane again. */
  walls: Vec[];
  /** Its fourth side, along the driving lane, which closes `walls`. */
  mouth: Vec[];
  /** Centre of the number. */
  label: Vec;
}

/** The pit boxes as the board marks them (#332): one per car number, lit for the `cars` in the race, `myCarId`'s stands out. */
export function pitBoxViews(track: TrackData, cars: number, myCarId: number | null): PitBoxView[] {
  const area = pitArea(track);
  return area.bays.map(({ cell, from, to }) => {
    const carId = cell.box ?? 0;
    const a = area.at(from, PIT_LANE_EDGE);
    const b = area.at(to, PIT_LANE_EDGE);
    const margin = (MARGIN * (to - from)) / Math.hypot(b.x - a.x, b.y - a.y);
    const [start, end] = [from + margin, to - margin];
    return {
      carId,
      used: carId <= cars,
      mine: carId === myCarId,
      walls: [
        area.at(start, PIT_LANE_EDGE),
        ...area.line(start, end, BOX_BACK - MARGIN),
        area.at(end, PIT_LANE_EDGE)
      ],
      mouth: area.line(start, end, PIT_LANE_EDGE).reverse(),
      label: area.at((from + to) / 2, BOX_BACK + NUMBER_OFFSET)
    };
  });
}
