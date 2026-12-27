import type { TrackCell } from '../../types/track';

interface Vec {
  x: number;
  y: number;
}
type CellMap = Map<string, TrackCell>;

const previousCache = new WeakMap<CellMap, Map<string, TrackCell>>();

// For each cell, the cell before it on its own lane (the last one in map order that lists it in `next`). Built once per
// track: headingOf used to scan every cell for it on each call.
function previousCells(cellMap: CellMap): Map<string, TrackCell> {
  let previous = previousCache.get(cellMap);
  if (!previous) {
    previous = new Map();
    for (const cell of cellMap.values()) {
      for (const id of cell.next) {
        // a pit box also leads into the driving lane: the lane's own cell is the one before it
        if (cellMap.get(id)?.laneIndex === cell.laneIndex && cell.box === undefined) {
          previous.set(id, cell);
        }
      }
    }
    previousCache.set(cellMap, previous);
  }
  return previous;
}

// The pit boxes stand in one straight row (#332): a car in one points along the row, from a box to the next.
function boxRowHeading(cell: TrackCell, cellMap: CellMap): Vec {
  let first = cell;
  let last = cell;
  for (const c of cellMap.values()) {
    if (c.box === undefined) continue;
    if (c.box < (first.box ?? 0)) first = c;
    if (c.box > (last.box ?? 0)) last = c;
  }
  const v = { x: last.pos.x - first.pos.x, y: last.pos.y - first.pos.y };
  const len = Math.hypot(v.x, v.y);
  return len > 0 ? { x: v.x / len, y: v.y / len } : { x: 1, y: 0 };
}

// Direction of travel: previous -> next cell on the same lane (central difference, which matches
// the smoothed lane line the car sits on). Falls back to the plain next cell at lane ends (pit).
export function headingOf(cell: TrackCell, cellMap: CellMap): Vec {
  if (cell.box !== undefined) return boxRowHeading(cell, cellMap);
  const nexts = cell.next.map((id) => cellMap.get(id));
  const next = nexts.find((c) => c && c.laneIndex === cell.laneIndex) ?? nexts[0];
  const prev = previousCells(cellMap).get(cell.id);
  const from = next && prev ? prev.pos : cell.pos;
  const v: Vec = next ? { x: next.pos.x - from.x, y: next.pos.y - from.y } : { x: 1, y: 0 };
  const len = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / len, y: v.y / len };
}

// Kenney cars point up, so the sprite is rotated a quarter turn from the heading.
export function spriteRotation(cell: TrackCell, cellMap: CellMap): number {
  const h = headingOf(cell, cellMap);
  return Math.atan2(h.y, h.x) + Math.PI / 2;
}

/**
 * A step from angle `current` toward `target` (radians), the short way round (wrapping at ±π), `t` of the gap: 0 stays,
 * 1 arrives. For a car turning with the road while it is dragged and when it settles on a cell (#110).
 */
export function easeAngle(current: number, target: number, t: number): number {
  const gap = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + gap * t;
}
