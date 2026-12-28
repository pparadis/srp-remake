import Phaser from 'phaser';
import type { TrackCell, TrackData } from '../../types/track';
import { INNER_MAIN_LANE, MIDDLE_MAIN_LANE, OUTER_MAIN_LANE, PIT_LANE } from '../../constants';
import { must } from '../../must';
import { paint } from '../../palette';
import { carColor } from '../../systems/spawn_system';

import { headingOf } from './heading';
import { BOX_BACK, LANE_1_EDGE, PIT_LANE_EDGE, pitArea, type PitArea } from './pit_area';
import type { PitBoxView } from './pit_boxes';

type CellMap = Map<string, TrackCell>;

export function laneColor(laneIndex: number): number {
  if (laneIndex === PIT_LANE) return paint('lane-pit');
  if (laneIndex === INNER_MAIN_LANE) return paint('lane-1');
  if (laneIndex === MIDDLE_MAIN_LANE) return paint('lane-2');
  if (laneIndex === OUTER_MAIN_LANE) return paint('lane-3');
  return 0xffffff;
}

function buildLanePath(track: TrackData, cellMap: CellMap, laneIndex: number): TrackCell[] {
  const laneCells = track.cells.filter((c) => c.laneIndex === laneIndex && c.box === undefined);
  if (laneCells.length === 0) return [];

  const laneIds = new Set(laneCells.map((c) => c.id));
  const incoming = new Map<string, number>();
  for (const cell of laneCells) incoming.set(cell.id, 0);

  for (const cell of laneCells) {
    for (const nextId of cell.next) {
      if (!laneIds.has(nextId)) continue;
      incoming.set(nextId, (incoming.get(nextId) ?? 0) + 1);
    }
  }

  let start = laneCells.find((c) => (incoming.get(c.id) ?? 0) === 0);
  if (!start) {
    start = laneCells.reduce(
      (best, c) => (c.zoneIndex < best.zoneIndex ? c : best),
      must(laneCells[0], 'first lane cell')
    );
  }

  const path: TrackCell[] = [];
  const visited = new Set<string>();
  let current: TrackCell | undefined = start;
  while (current && !visited.has(current.id)) {
    path.push(current);
    visited.add(current.id);
    const nextId: string | undefined = current.next.find(
      (n: string) => laneIds.has(n) && !visited.has(n)
    );
    current = nextId ? cellMap.get(nextId) : undefined;
  }

  if (path.length < laneCells.length) {
    const remaining = laneCells
      .filter((c) => !visited.has(c.id))
      .sort((a, b) => a.zoneIndex - b.zoneIndex);
    path.push(...remaining);
  }

  return path;
}

function smoothLanePoints(
  path: ReadonlyArray<Pick<TrackCell, 'pos'>>,
  closesLoop: boolean,
  iterations = 2
): Phaser.Math.Vector2[] {
  let points = path.map((cell) => new Phaser.Math.Vector2(cell.pos.x, cell.pos.y));
  if (points.length < 3) return points;

  for (let iter = 0; iter < iterations; iter += 1) {
    const next: Phaser.Math.Vector2[] = [];

    if (closesLoop) {
      for (let i = 0; i < points.length; i += 1) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if (!a || !b) continue;
        next.push(new Phaser.Math.Vector2(0.75 * a.x + 0.25 * b.x, 0.75 * a.y + 0.25 * b.y));
        next.push(new Phaser.Math.Vector2(0.25 * a.x + 0.75 * b.x, 0.25 * a.y + 0.75 * b.y));
      }
    } else {
      const first = points[0];
      const last = points[points.length - 1];
      if (!first || !last) return points;
      next.push(first.clone());
      for (let i = 0; i < points.length - 1; i += 1) {
        const a = points[i];
        const b = points[i + 1];
        if (!a || !b) continue;
        next.push(new Phaser.Math.Vector2(0.75 * a.x + 0.25 * b.x, 0.75 * a.y + 0.25 * b.y));
        next.push(new Phaser.Math.Vector2(0.25 * a.x + 0.75 * b.x, 0.25 * a.y + 0.75 * b.y));
      }
      next.push(last.clone());
    }

    points = next;
    if (points.length < 3) break;
  }

  return points;
}

function strokeLanePath(
  graphics: Phaser.GameObjects.Graphics,
  path: TrackCell[],
  closesLoop: boolean,
  width: number,
  color: number,
  alpha: number,
  round = false
): void {
  if (path.length < 2) return;
  const points = smoothLanePoints(path, closesLoop, 2);
  if (points.length < 2) return;

  graphics.lineStyle(width, color, alpha);

  for (let i = 0; i < points.length - 1; i += 1) {
    const from = points[i];
    const to = points[i + 1];
    if (!from || !to) continue;
    graphics.lineBetween(from.x, from.y, to.x, to.y);
  }
  if (round) {
    // fill the wedge gaps butt-capped segments leave in corners
    graphics.fillStyle(color, alpha);
    for (const p of points) graphics.fillCircle(p.x, p.y, width / 2);
  }

  if (closesLoop) {
    const first = points[0];
    const last = points[points.length - 1];
    if (!first || !last) return;
    graphics.lineBetween(last.x, last.y, first.x, first.y);
  }
}

function isClosed(path: TrackCell[], laneIndex: number, cellMap: CellMap): boolean {
  const first = path[0];
  const last = path[path.length - 1];
  if (!first || !last) return false;
  return last.next.some((nextId) => {
    const nextCell = cellMap.get(nextId);
    return nextCell?.id === first.id && nextCell.laneIndex === laneIndex;
  });
}

// Debug-only: the per-lane coloured ribbon.
function drawLaneRibbon(
  graphics: Phaser.GameObjects.Graphics,
  path: TrackCell[],
  laneIndex: number,
  cellMap: CellMap
): void {
  if (path.length < 2) return;
  const closesLoop = isClosed(path, laneIndex, cellMap);
  strokeLanePath(graphics, path, closesLoop, laneIndex === PIT_LANE ? 16 : 20, paint('navy'), 0.55);
  strokeLanePath(
    graphics,
    path,
    closesLoop,
    laneIndex === PIT_LANE ? 11 : 14,
    laneColor(laneIndex),
    0.4
  );
}

const ASPHALT = paint('asphalt');
const MAIN_WIDTH = 74;
const KERB_WIDTH = 7;

function kerbStyle(g: Phaser.GameObjects.Graphics, stripe: number): void {
  g.lineStyle(KERB_WIDTH, paint(stripe % 2 === 0 ? 'red' : 'wall'), 1);
}

// Alternating red/white kerb along the outer edge: the smoothed centre line offset by half the asphalt width.
function strokeOuterKerb(
  graphics: Phaser.GameObjects.Graphics,
  path: TrackCell[],
  closesLoop: boolean,
  width: number
): void {
  const pts = smoothLanePoints(path, closesLoop, 2);
  const n = pts.length;
  const edge = pts.map((p, i) => {
    const a = must(pts[(i + n - 1) % n], 'previous lane point');
    const b = must(pts[(i + 1) % n], 'next lane point');
    const t = new Phaser.Math.Vector2(b.x - a.x, b.y - a.y).normalize();
    return new Phaser.Math.Vector2(p.x + (t.y * width) / 2, p.y - (t.x * width) / 2);
  });
  for (let i = 0; i < (closesLoop ? n : n - 1); i += 1) {
    const a = must(edge[i], 'kerb point');
    const b = must(edge[(i + 1) % n], 'kerb point');
    kerbStyle(graphics, i);
    graphics.lineBetween(a.x, a.y, b.x, b.y);
  }
}

function vectors(points: ReadonlyArray<{ x: number; y: number }>): Phaser.Math.Vector2[] {
  return points.map((p) => new Phaser.Math.Vector2(p.x, p.y));
}

// The infield side (#332): the asphalt from lane 1 to the back of the boxes in one piece, its kerb, and the paint on it.
function drawInfieldSide(g: Phaser.GameObjects.Graphics, area: PitArea): void {
  g.fillStyle(ASPHALT, 1);
  for (let u = 0; u < area.length; u += 1) {
    const end = u + 1.05; // a little over the next piece: no hairline of grass between two
    g.fillPoints(vectors([...area.line(u, end, 0), ...area.line(u, end, area.edge).reverse()]));
  }

  // the kerb, 4 stripes a cell like the outer one: an even number of them, so that they alternate all the way round
  const kerb = (u: number) => area.edge(u) + KERB_WIDTH / 2 - 1;
  for (let stripe = 0; stripe < 4 * area.length; stripe += 1) {
    kerbStyle(g, stripe);
    g.strokePoints(vectors(area.line(stripe / 4, (stripe + 1) / 4, kerb)));
  }

  if (!area.lane) return;
  // the pit lane is kept apart by paint: a solid line, dashed where cars come in and go out
  const { leave, from, to, join } = area.lane;
  g.lineStyle(3, 0xffffff, 0.9);
  g.strokePoints(vectors(area.line(from, to, LANE_1_EDGE)));
  g.lineStyle(2, 0xffffff, 0.75);
  for (const [a, b] of [
    [leave, from],
    [to, join]
  ] as const) {
    for (const k of [0.125, 0.625]) {
      const start = a + (b - a) * k;
      g.strokePoints(vectors(area.line(start, start + (b - a) / 4, LANE_1_EDGE)));
    }
  }
  // the lines between the boxes; their back is the kerb, and they are open onto the driving lane
  g.lineStyle(1.5, paint('wall'), 0.45);
  const first = area.bays[0];
  for (const u of [...(first ? [first.from] : []), ...area.bays.map((bay) => bay.to)]) {
    g.strokePoints(vectors([area.at(u, PIT_LANE_EDGE), area.at(u, BOX_BACK)]));
  }
}

// What the race paints on the boxes: each one's lines in the colour of its car, and the player's own filled in.
function drawBoxes(g: Phaser.GameObjects.Graphics, boxes: PitBoxView[]): void {
  for (const box of boxes) {
    const color = Phaser.Display.Color.HexStringToColor(carColor(box.carId - 1)).color;
    if (box.mine) {
      g.fillStyle(color, 0.45);
      g.fillPoints(vectors([...box.walls, ...box.mouth]));
    }
    if (box.used) {
      // on a white rim: some cars are as dark as the asphalt
      g.lineStyle(box.mine ? 6 : 3.5, 0xffffff, box.mine ? 1 : 0.6);
      g.strokePoints(vectors(box.walls));
      g.lineStyle(box.mine ? 3 : 2, color, 1);
      g.strokePoints(vectors(box.walls));
    }
  }
}

// Dashed white line halfway between two adjacent main lanes.
function drawSeparator(
  graphics: Phaser.GameObjects.Graphics,
  upper: TrackCell[],
  lower: TrackCell[],
  closesLoop: boolean
): void {
  if (upper.length < 3 || lower.length === 0) return;
  const mids = upper.map((c) => {
    let best = must(lower[0], 'cell of the lower lane');
    let bestD = Infinity;
    for (const o of lower) {
      const d = (o.pos.x - c.pos.x) ** 2 + (o.pos.y - c.pos.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return { pos: { x: (c.pos.x + best.pos.x) / 2, y: (c.pos.y + best.pos.y) / 2 } };
  });
  const pts = smoothLanePoints(mids, closesLoop, 2);
  graphics.lineStyle(2, 0xffffff, 0.75);
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const a = must(pts[i], 'dash start');
    const b = must(pts[i + 1], 'dash end');
    graphics.lineBetween(a.x, a.y, b.x, b.y);
  }
}

// Filled rectangle centred on c, `along` long in direction t and `across` wide.
function fillQuad(
  g: Phaser.GameObjects.Graphics,
  c: { x: number; y: number },
  t: { x: number; y: number },
  along: number,
  across: number
): void {
  const n = new Phaser.Math.Vector2(-t.y, t.x);
  const corners: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
  ];
  const pts = corners.map(
    ([a, b]) =>
      new Phaser.Math.Vector2(
        c.x + (t.x * a * along + n.x * b * across) / 2,
        c.y + (t.y * a * along + n.y * b * across) / 2
      )
  );
  g.fillPoints(pts, true);
}

function drawStartFinish(g: Phaser.GameObjects.Graphics, track: TrackData, cellMap: CellMap): void {
  const sq = 6;
  for (const start of track.cells.filter((c) => (c.tags ?? []).includes('START_FINISH'))) {
    const row = track.cells.filter(
      (c) => c.zoneIndex === start.zoneIndex && c.laneIndex !== PIT_LANE
    );
    const xs = row.map((c) => c.pos.x);
    const ys = row.map((c) => c.pos.y);
    const a = new Phaser.Math.Vector2(Math.min(...xs), Math.min(...ys));
    const b = new Phaser.Math.Vector2(Math.max(...xs), Math.max(...ys));
    const span = b.clone().subtract(a);
    const len = span.length() + MAIN_WIDTH / 3;
    const dir = len > MAIN_WIDTH / 3 ? span.clone().normalize() : new Phaser.Math.Vector2(0, 1);
    const t = headingOf(start, cellMap);
    // cross-track axis: perpendicular to the driving direction, signed to match the lane spread
    const across = new Phaser.Math.Vector2(-t.y, t.x);
    if (across.dot(dir) < 0) across.negate();
    const mid = a.clone().add(b).scale(0.5);
    const count = Math.ceil(len / sq);
    for (let k = 0; k < count; k += 1) {
      for (let r = 0; r < 2; r += 1) {
        const off = (k - (count - 1) / 2) * sq;
        const c = {
          x: mid.x + across.x * off + t.x * (r - 0.5) * sq,
          y: mid.y + across.y * off + t.y * (r - 0.5) * sq
        };
        g.fillStyle((k + r) % 2 === 0 ? 0xffffff : 0x111111, 1);
        fillQuad(g, c, t, sq, sq);
      }
    }
  }
}

interface DrawTrackParams {
  graphics: Phaser.GameObjects.Graphics;
  track: TrackData;
  cellMap: CellMap;
  /** The pit boxes to colour (#332); the scene writes their numbers. */
  boxes: PitBoxView[];
  showForwardIndex: boolean;
  renderForwardIndexOverlay: () => void;
  /** Canvas pixels per world unit when the graphics is baked with `generateTexture` (1 when it is drawn as is). */
  scale?: number;
}

export function drawTrack(params: DrawTrackParams): void {
  const {
    graphics: g,
    track,
    cellMap,
    boxes,
    showForwardIndex,
    renderForwardIndexOverlay,
    scale = 1
  } = params;
  g.clear();
  // generateTexture ignores the Graphics' own scale, but it replays this command
  if (scale !== 1) g.scaleCanvas(scale, scale);

  const paths = Array.from({ length: track.lanes }, (_path, lane) =>
    buildLanePath(track, cellMap, lane)
  );
  const mainLane = paths[MIDDLE_MAIN_LANE] ?? [];
  const mainClosed = isClosed(mainLane, MIDDLE_MAIN_LANE, cellMap);

  strokeLanePath(g, mainLane, mainClosed, MAIN_WIDTH + 4, paint('wall'), 1, true);
  strokeLanePath(g, mainLane, mainClosed, MAIN_WIDTH, ASPHALT, 1, true);
  strokeOuterKerb(g, mainLane, mainClosed, MAIN_WIDTH + 3);
  drawInfieldSide(g, pitArea(track));
  drawBoxes(g, boxes);

  drawSeparator(g, paths[INNER_MAIN_LANE] ?? [], paths[MIDDLE_MAIN_LANE] ?? [], mainClosed);
  drawSeparator(g, paths[OUTER_MAIN_LANE] ?? [], paths[MIDDLE_MAIN_LANE] ?? [], mainClosed);
  drawStartFinish(g, track, cellMap);

  if (showForwardIndex) {
    for (const lane of paths) {
      const first = lane[0];
      if (first) drawLaneRibbon(g, lane, first.laneIndex, cellMap);
    }
    for (const cell of track.cells) {
      g.fillStyle(laneColor(cell.laneIndex), 1);
      g.fillCircle(cell.pos.x, cell.pos.y, 4);
      g.lineStyle(1, paint('navy'), 1);
      g.strokeCircle(cell.pos.x, cell.pos.y, 5);
    }
    g.lineStyle(1, 0xffffff, 0.2);
    for (const fromCell of track.cells) {
      for (const nextId of fromCell.next) {
        const to = cellMap.get(nextId);
        if (to) g.lineBetween(fromCell.pos.x, fromCell.pos.y, to.pos.x, to.pos.y);
      }
    }
  }

  renderForwardIndexOverlay();
}
