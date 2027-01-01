// The shape of the infield side of the track (#332): one paved surface from lane 1 through the pit lane to the back of the
// boxes. Everything is measured from the lane-1 line, so the lane, the boxes and the edge turn with the track, and two
// pieces that meet share the same points. Phaser-free: the race board, the home page and the diagrams draw from it.
import { INNER_MAIN_LANE, PIT_LANE } from '../../constants';
import { must } from '../../must';
import type { TrackCell, TrackData } from '../../types/track';

export interface Vec {
  x: number;
  y: number;
}

/** Distances from the lane-1 line toward the infield: the edge of lane 1, of the pit lane, and the back of the boxes. */
export const LANE_1_EDGE = 12;
export const PIT_LANE_EDGE = 36;
export const BOX_BACK = 60;
/** The other side of the track: leaves a car in lane 3 (48 from lane 1) clear of the kerb paint, in the bends too. */
export const OUTER_EDGE = -63;
/** On that side too: the paint between two lanes (the lanes are 24 apart) and the middle of the kerb. */
export const LANE_1_2 = -12;
export const LANE_2_3 = -36;
export const OUTER_KERB = -64.5;
export const KERB_WIDTH = 7;

const STEP = 1 / 16;
/** Two chords that turn less than this (radians) are on one straight: the cells stand on whole units. */
const STRAIGHT = 0.03;

export interface PitBay {
  cell: TrackCell;
  /** Along the lap, like every `u` here. */
  from: number;
  to: number;
}

export interface PitArea {
  /** Length of the lap in lane-1 cells: `u` runs from 0 to here, from a little before the pit entry. */
  length: number;
  /** The lane-1 cell at `u` 0, counted from the start line: a lap position less this is its `u`. */
  start: number;
  /** The point at `u` along the lap, `inset` from the lane-1 line. */
  at: (u: number, inset: number) => Vec;
  /** How far the paved surface goes at `u`. */
  edge: (u: number) => number;
  /** The points from `from` to `to`, `inset` (a distance, or one that varies) from the lane-1 line. */
  line: (from: number, to: number, inset: number | ((u: number) => number)) => Vec[];
  /** Where the pit lane runs beside lane 1; null without a pit lane. It leaves lane 1 after `leave` and is back at `join`. */
  lane: { leave: number; from: number; to: number; join: number } | null;
  /** The boxes in order: each starts where the one before it ends. */
  bays: PitBay[];
  /** The way a car on each pit cell points, box or driving lane: along the track beside it. */
  directions: Map<string, Vec>;
}

/** 0 before `a`, 1 after `b`, level at both ends. */
function ramp(u: number, a: number, b: number): number {
  const t = Math.min(1, Math.max(0, (u - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function inOrder(cells: TrackCell[]): TrackCell[] {
  return cells.sort((a, b) => a.forwardIndex - b.forwardIndex);
}

export function pitArea(track: Pick<TrackData, 'cells'>): PitArea {
  const lane1 = inOrder(track.cells.filter((c) => c.laneIndex === INNER_MAIN_LANE));
  const pit = inOrder(track.cells.filter((c) => c.laneIndex === PIT_LANE && c.box === undefined));
  const boxes = inOrder(track.cells.filter((c) => c.box !== undefined));
  const n = lane1.length;
  const entry = pit[0];
  const exit = pit[pit.length - 1];
  const feeder = entry ? lane1.findIndex((c) => c.next.includes(entry.id)) : -1;
  // the lap starts two cells before the one that leads into the pits, so the pit lane never wraps
  const leave = 2;
  const lap = lane1.map((_c, i) => must(lane1[(i + feeder - leave + 2 * n) % n], 'lane-1 cell'));

  // The lane-1 line, straights straight and bends round: `chord` runs from cell i to the next, `heading` is its direction
  // at cell i. Where a bend meets a straight that is the straight's direction, elsewhere the one between the two chords.
  const cellAt = (i: number) => must(lap[((i % n) + n) % n], 'lane-1 cell').pos;
  const chord = (i: number): number => {
    const [a, b] = [cellAt(i), cellAt(i + 1)];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const heading = (i: number): number => {
    const [before, after] = [chord(i - 1), chord(i)];
    if (Math.abs(turn(chord(i - 2), before)) < STRAIGHT) return before;
    if (Math.abs(turn(after, chord(i + 1))) < STRAIGHT) return after;
    return before + turn(before, after) / 2;
  };
  const headings = lap.map((_c, i) => heading(i));
  const at = (u: number, inset: number): Vec => {
    const i = Math.floor(u);
    const t = u - i;
    const [a, b] = [cellAt(i), cellAt(i + 1)];
    const h0 = must(headings[((i % n) + n) % n], 'heading');
    const h1 = h0 + turn(h0, must(headings[(((i + 1) % n) + n) % n], 'heading'));
    const size = Math.hypot(b.x - a.x, b.y - a.y);
    // cubic from a to b that leaves and arrives in those directions
    const s = t * t * (3 - 2 * t);
    const [out, into] = [size * t * (1 - t) * (1 - t), size * t * t * (t - 1)];
    // the infield is on the right of the car
    const h = h0 + (h1 - h0) * t;
    return {
      x: a.x + (b.x - a.x) * s + out * Math.cos(h0) + into * Math.cos(h1) - inset * Math.sin(h),
      y: a.y + (b.y - a.y) * s + out * Math.sin(h0) + into * Math.sin(h1) + inset * Math.cos(h)
    };
  };
  const line: PitArea['line'] = (from, to, inset) => {
    const count = Math.max(1, Math.ceil((to - from) / STEP));
    return Array.from({ length: count + 1 }, (_p, i) => {
      const u = from + ((to - from) * i) / count;
      return at(u, typeof inset === 'number' ? inset : inset(u));
    });
  };
  const start = (((feeder - leave) % n) + n) % n;
  const join = lap.findIndex((c) => exit?.next.includes(c.id));
  if (!entry || !exit || feeder < 0 || join < 0) {
    const edge = () => LANE_1_EDGE;
    return { length: n, start, at, line, edge, lane: null, bays: [], directions: new Map() };
  }

  // where a pit cell stands along the lap: from the nearest lane-1 cell, step by step to the foot of its distance
  const along = (cell: TrackCell): number => {
    const far = (c: TrackCell) => Math.hypot(c.pos.x - cell.pos.x, c.pos.y - cell.pos.y);
    let u = lap.reduce((best, c, i) => (far(c) < far(must(lap[best], 'cell')) ? i : best), 0);
    for (let i = 0; i < 12; i += 1) {
      const p = at(u, 0);
      const q = at(u + STEP, 0);
      const [dx, dy] = [q.x - p.x, q.y - p.y];
      u += (STEP * ((cell.pos.x - p.x) * dx + (cell.pos.y - p.y) * dy)) / (dx * dx + dy * dy);
    }
    return u;
  };
  const lane = { leave, from: along(entry), to: along(exit), join };

  // two boxes meet halfway between their cells; the first and the last are as long on their free side
  const us = boxes.map(along);
  const half = (i: number, j: number) => (must(us[j], 'box') - must(us[i], 'box')) / 2;
  const bays = boxes.map((cell, i) => {
    const u = must(us[i], 'box');
    return {
      cell,
      from: u - (i === 0 ? half(0, 1) : half(i - 1, i)),
      to: u + (i === boxes.length - 1 ? half(i - 1, i) : half(i, i + 1))
    };
  });
  const first = bays[0];
  const last = bays[bays.length - 1];
  const wide = PIT_LANE_EDGE - LANE_1_EDGE;
  const deep = BOX_BACK - PIT_LANE_EDGE;
  const edge = (u: number): number => {
    // long ramps: in a bend a short one makes a bump in the kerb. The row's leave room for the end walls' corners.
    const beside = ramp(u, leave - 1.5, lane.from) - ramp(u, lane.to, join + 1.5);
    const row =
      first && last
        ? ramp(u, first.from - 2.2, first.from - 0.2) - ramp(u, last.to + 0.2, last.to + 2.2)
        : 0;
    return LANE_1_EDGE + wide * beside + deep * row;
  };
  const directions = new Map(
    [...pit, ...boxes].map((cell) => {
      const u = along(cell);
      const [a, b] = [at(u - STEP, 0), at(u + STEP, 0)];
      const size = Math.hypot(b.x - a.x, b.y - a.y);
      return [cell.id, { x: (b.x - a.x) / size, y: (b.y - a.y) / size }];
    })
  );
  return { length: n, start, at, line, edge, lane, bays, directions };
}

/**
 * The part of the infield a panel can stand on, clear of the kerbs: the middle 60% of its width (the bends would cut the
 * corners off a wider one), as high as that leaves. In track units.
 */
export function infieldBox(area: PitArea): { x: number; y: number; w: number; h: number } {
  const kerb = area.line(0, area.length, (u) => area.edge(u) + KERB_WIDTH);
  const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
  const xs = kerb.map((p) => p.x);
  const [cx, cy] = [middle(xs), middle(kerb.map((p) => p.y))];
  const half = 0.6 * (Math.max(...xs) - cx);
  const beside = kerb.filter((p) => Math.abs(p.x - cx) <= half).map((p) => p.y);
  const top = Math.max(...beside.filter((y) => y < cy));
  const bottom = Math.min(...beside.filter((y) => y > cy));
  return { x: cx - half, y: top, w: 2 * half, h: bottom - top };
}
