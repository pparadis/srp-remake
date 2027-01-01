import type { TrackCell, TrackData } from '../types/track';
import { CORNER_BEND_FACTOR, PIT_LANE } from '../constants';
import { must } from '../must';
import { bendFactors } from './bend_wear';

export interface TrackIndex {
  track: TrackData;
  cellMap: Map<string, TrackCell>;
  spineLen: number;
  // The cell of each pit box, by car number (#332).
  pitBoxes: Map<number, TrackCell>;
  // forwardIndex of the pit cell tagged PIT_LINE (where the start line crosses the pit lane), or null.
  pitLineFwd: number | null;
  // Lane-1 forwardIndex of each zone: the main-lane position beside a pit cell (see trackFwd).
  lane1FwdByZone: Map<number, number>;
  // Cells per lane (main lanes differ: the outer lanes are longer). Distances within a lane count these (#114).
  laneLength: Map<number, number>;
  // Unrounded lap position of each cell (see lapPositions): compares cars in different lanes (#114).
  lapPos: Map<string, number>;
  // Tire wear multiplier of each main-lane cell: 1 on a straight, more in a bend (#297).
  bendFactor: Map<string, number>;
  // The lap positions of the first and last lane-1 cell of each corner (#267).
  corners: Corner[];
  // The same for each bend as the board draws it, sharp enough for a corner or not: what a push reads (#271).
  bends: Corner[];
}

interface Corner {
  from: number;
  to: number;
}

const lane1Cache = new WeakMap<Map<string, TrackCell>, Map<number, number>>();

export function lane1FwdByZoneOf(cellMap: Map<string, TrackCell>): Map<number, number> {
  let byZone = lane1Cache.get(cellMap);
  if (!byZone) {
    byZone = new Map();
    for (const cell of cellMap.values()) {
      if (cell.laneIndex === 1) byZone.set(cell.zoneIndex, cell.forwardIndex);
    }
    lane1Cache.set(cellMap, byZone);
  }
  return byZone;
}

/**
 * forwardIndex of a cell on the scale used for ranking and gaps. Pit cells carry their own
 * forwardIndex scale (0 at the entry), so they are mapped to the lane-1 cell of the same zone: the one beside them, never
 * past the start line for a cell before the PIT_LINE one.
 */
export function trackFwd(cell: TrackCell, lane1FwdByZone: Map<number, number>): number {
  return cell.laneIndex === PIT_LANE
    ? (lane1FwdByZone.get(cell.zoneIndex) ?? cell.forwardIndex)
    : cell.forwardIndex;
}

export function buildTrackIndex(track: TrackData): TrackIndex {
  const cellMap = new Map(track.cells.map((c) => [c.id, c]));
  const spineCells = track.cells.filter((c) => c.laneIndex === 1);
  const spineLen =
    spineCells.length > 0
      ? spineCells.length
      : Math.max(1, Math.max(...track.cells.map((c) => c.forwardIndex ?? 0)) + 1);

  const pitBoxes = new Map<number, TrackCell>();
  let pitLineFwd: number | null = null;
  for (const cell of track.cells) {
    if (cell.laneIndex === PIT_LANE && (cell.tags ?? []).includes('PIT_LINE')) {
      pitLineFwd = cell.forwardIndex;
    }
    if (cell.box !== undefined) pitBoxes.set(cell.box, cell);
  }

  const laneLength = new Map<number, number>();
  for (const cell of track.cells) {
    laneLength.set(cell.laneIndex, (laneLength.get(cell.laneIndex) ?? 0) + 1);
  }

  const lane1FwdByZone = lane1FwdByZoneOf(cellMap);
  const lapPos = lapPositions(track, spineCells, lane1FwdByZone);
  const bendFactor = bendFactors(track);
  return {
    track,
    cellMap,
    spineLen,
    pitBoxes,
    pitLineFwd,
    lane1FwdByZone,
    laneLength,
    lapPos,
    bendFactor,
    corners: cornersOf(spineCells, lapPos, bendFactor),
    bends: bendsOf(spineCells, lapPos, bendFactor)
  };
}

// The runs of sharply turning lane-1 cells.
function cornersOf(
  spineCells: TrackCell[],
  lapPos: Map<string, number>,
  bendFactor: Map<string, number>
): Corner[] {
  const spine = [...spineCells].sort((a, b) => a.zoneIndex - b.zoneIndex);
  const bent = spine.map((c) => (bendFactor.get(c.id) ?? 1) >= CORNER_BEND_FACTOR);
  return runsOf(spine, lapPos, bent);
}

// A turning lane-1 cell between two turning ones: the cell where a straight meets the curve is not in the bend.
function bendsOf(
  spineCells: TrackCell[],
  lapPos: Map<string, number>,
  bendFactor: Map<string, number>
): Corner[] {
  const spine = [...spineCells].sort((a, b) => a.zoneIndex - b.zoneIndex);
  const turns = spine.map((c) => (bendFactor.get(c.id) ?? 1) > 1);
  const inside = turns.map(
    (t, i) => t && turns.at(i - 1) === true && turns[(i + 1) % turns.length] === true
  );
  return runsOf(spine, lapPos, inside);
}

/** Whether a main-lane cell is in a bend, with the corner option's half a cell at each end. */
export function inBend({ bends, spineLen }: TrackIndex, at: number): boolean {
  return bends.some(({ from, to }) => {
    const past = Math.round(((((at - from + 0.5) % spineLen) + spineLen) % spineLen) * 10) / 10;
    const length = Math.round((((to - from + spineLen) % spineLen) + 1) * 10) / 10;
    return past > 0 && past < length;
  });
}

// The runs of the marked lane-1 cells, a run across the start line included.
function runsOf(spine: TrackCell[], lapPos: Map<string, number>, bent: boolean[]): Corner[] {
  const posAt = (i: number) =>
    must(lapPos.get(must(spine.at(i), 'lane-1 cell').id), 'lap position');
  const corners: Corner[] = [];
  bent.forEach((isBent, i) => {
    if (!isBent || bent.at(i - 1)) return;
    let end = i;
    while (bent[(end + 1) % spine.length]) end += 1;
    corners.push({ from: posAt(i), to: posAt(end % spine.length) });
  });
  return corners;
}

/**
 * Each main-lane cell's position along the lap, in lane-1 cells from the start line (0 to spineLen, not rounded): its
 * `pos` projected onto the lane-1 line. Side-by-side cells read the same; two cells of one lane never do (#114), unlike
 * `forwardIndex`, which the generator rounds. Rounded to 0.1 so level cells compare equal (`pos` is whole pixels); the
 * smallest step in a lane is 0.65. Pit cells are projected the same way, so a car in the pits ranks where it stands (#332).
 * A track without lane-1 geometry falls back to `forwardIndex` (pit cells: that of the lane-1 cell of their zone).
 */
function lapPositions(
  track: TrackData,
  spineCells: TrackCell[],
  lane1FwdByZone: Map<number, number>
): Map<string, number> {
  const spine = [...spineCells].sort((a, b) => a.forwardIndex - b.forwardIndex);
  const n = spine.length;
  const project = (cell: TrackCell): number => {
    let best = { d: Infinity, at: cell.forwardIndex };
    for (let i = 0; i < n; i += 1) {
      const a = must(spine[i], 'spine cell').pos;
      const b = must(spine[(i + 1) % n], 'spine cell').pos;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const u = Math.max(
        0,
        Math.min(1, ((cell.pos.x - a.x) * dx + (cell.pos.y - a.y) * dy) / (dx * dx + dy * dy || 1))
      );
      const d = Math.hypot(a.x + u * dx - cell.pos.x, a.y + u * dy - cell.pos.y);
      if (d < best.d) best = { d, at: i + u };
    }
    return (Math.round(best.at * 10) / 10) % n;
  };
  const usable = n >= 3 && spine.every((c) => c.pos);
  return new Map(
    track.cells.map((c) => [c.id, usable && c.pos ? project(c) : trackFwd(c, lane1FwdByZone)])
  );
}

/** Cells from `from` to `to` along their lane (both in the same lane), wrapping at the lane's own length. */
export function cellsAlongLane(trackIndex: TrackIndex, from: TrackCell, to: TrackCell): number {
  const len = trackIndex.laneLength.get(from.laneIndex) ?? trackIndex.spineLen;
  return (((to.zoneIndex - from.zoneIndex) % len) + len) % len;
}

/**
 * A lane change gaining at least this much lap position moves forward (diagonal, +1 move point); less is sideways. On
 * the straights a change gains 0 or 1; through the bends the outer lanes' extra cells give anything in between (#114).
 */
export const DIAGONAL_MIN_GAIN = 0.5;

/**
 * A cell's place along the lap for ranking and gaps: its lap position (unrounded, so two cells of one lane never tie,
 * #114), in the pit lane too.
 */
export function rankPosition(trackIndex: TrackIndex, cell: TrackCell): number {
  return trackIndex.lapPos.get(cell.id) ?? cell.forwardIndex;
}

/** How far `to` is ahead of `from` along the lap, any lanes: 0 = level, in [0, spineLen). */
export function lapAhead(trackIndex: TrackIndex, from: TrackCell, to: TrackCell): number {
  const { lapPos, spineLen } = trackIndex;
  const d = (lapPos.get(to.id) ?? to.forwardIndex) - (lapPos.get(from.id) ?? from.forwardIndex);
  return Math.round((((d % spineLen) + spineLen) % spineLen) * 10) / 10;
}

/**
 * How far ahead of lap position `pos` the last cell of `corner` is, or null when `pos` is in the corner. In it means less
 * than half a position outside its first or last cell, as the board's band is drawn (outer lanes stand a tenth off).
 */
export function cornerExitAhead(corner: Corner, pos: number, spineLen: number): number | null {
  const wrap = (d: number) => Math.round((((d % spineLen) + spineLen) % spineLen) * 10) / 10;
  const intoBand = wrap(pos - corner.from + 0.5);
  if (intoBand > 0 && intoBand < wrap(corner.to - corner.from) + 1) return null;
  return wrap(corner.to - pos);
}

/**
 * The lap positions a move gains past the last cell of a corner it ran through (#267): 0 for a move that starts in a
 * corner, ends in it, never gets to it, or touches the pit lane.
 */
export function cornerOvershoot(trackIndex: TrackIndex, from: TrackCell, to: TrackCell): number {
  if (from.laneIndex === PIT_LANE || to.laneIndex === PIT_LANE) return 0;
  const { spineLen, corners } = trackIndex;
  const start = rankPosition(trackIndex, from);
  const ahead = lapAhead(trackIndex, from, to);
  let overshoot = 0;
  for (const corner of corners) {
    const exit = cornerExitAhead(corner, start, spineLen);
    if (exit !== null && ahead - exit >= 0.5) overshoot += ahead - exit;
  }
  return Math.round(overshoot * 10) / 10;
}
