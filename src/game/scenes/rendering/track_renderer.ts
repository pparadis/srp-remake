import Phaser from 'phaser';
import type { TrackCell, TrackData } from '../../types/track';
import { INNER_MAIN_LANE, MIDDLE_MAIN_LANE, OUTER_MAIN_LANE, PIT_LANE } from '../../constants';
import { paint } from '../../palette';
import { carColor } from '../../systems/spawn_system';

import { headingOf } from './heading';
import {
  BOX_BACK,
  KERB_WIDTH,
  LANE_1_2,
  LANE_1_EDGE,
  LANE_2_3,
  OUTER_EDGE,
  OUTER_KERB,
  PIT_LANE_EDGE,
  pitArea,
  type PitArea
} from './pit_area';
import type { PitBoxView } from './pit_boxes';

type CellMap = Map<string, TrackCell>;

function laneColor(laneIndex: number): number {
  if (laneIndex === PIT_LANE) return paint('lane-pit');
  if (laneIndex === INNER_MAIN_LANE) return paint('lane-1');
  if (laneIndex === MIDDLE_MAIN_LANE) return paint('lane-2');
  if (laneIndex === OUTER_MAIN_LANE) return paint('lane-3');
  return 0xffffff;
}

const ASPHALT = paint('asphalt');
const MAIN_WIDTH = LANE_1_EDGE - OUTER_EDGE;

function vectors(points: ReadonlyArray<{ x: number; y: number }>): Phaser.Math.Vector2[] {
  return points.map((p) => new Phaser.Math.Vector2(p.x, p.y));
}

// Alternating red and white, 4 stripes a cell: an even number of them, so that they alternate all the way round.
function drawKerb(
  g: Phaser.GameObjects.Graphics,
  area: PitArea,
  inset: number | ((u: number) => number)
): void {
  for (let stripe = 0; stripe < 4 * area.length; stripe += 1) {
    g.lineStyle(KERB_WIDTH, paint(stripe % 2 === 0 ? 'red' : 'wall'), 1);
    g.strokePoints(vectors(area.line(stripe / 4, (stripe + 1) / 4, inset)));
  }
}

// The paved surface in one piece, from the outside of lane 3 to the back of the boxes (#332), between its two kerbs, with
// the white wall round the outside: on the shade it throws, a dark gap away from the kerb.
function drawSurface(g: Phaser.GameObjects.Graphics, area: PitArea): void {
  for (const [from, to, color] of [
    [OUTER_EDGE, OUTER_EDGE - 11.5, 'shade'],
    [OUTER_EDGE - 6.5, OUTER_EDGE - 9.5, 'wall']
  ] as const) {
    g.lineStyle(from - to, paint(color), 1);
    g.strokePoints(vectors(area.line(0, area.length, (from + to) / 2)), true, true);
  }
  g.fillStyle(ASPHALT, 1);
  for (let u = 0; u < area.length; u += 1) {
    const end = u + 1.05; // a little over the next piece: no hairline of grass between two
    g.fillPoints(
      vectors([...area.line(u, end, OUTER_EDGE), ...area.line(u, end, area.edge).reverse()])
    );
  }
  drawKerb(g, area, OUTER_KERB);
  drawKerb(g, area, (u) => area.edge(u) + KERB_WIDTH / 2 - 1);
}

// A quiet amber band across the lanes of each corner (#267), from half a cell before its first cell to half after.
function drawCorners(
  g: Phaser.GameObjects.Graphics,
  area: PitArea,
  corners: ReadonlyArray<{ from: number; to: number }>
): void {
  g.fillStyle(paint('amber'), 0.13);
  const outer = OUTER_KERB + KERB_WIDTH / 2;
  for (const corner of corners) {
    const from = (corner.from - area.start - 0.5 + area.length) % area.length;
    const to = from + ((corner.to - corner.from + area.length) % area.length) + 1;
    g.fillPoints(
      vectors([...area.line(from, to, LANE_1_EDGE), ...area.line(from, to, outer).reverse()]),
      true
    );
  }
}

// The dashed white lines between the lanes: two dashes a cell.
function drawLaneLines(g: Phaser.GameObjects.Graphics, area: PitArea): void {
  g.lineStyle(2, 0xffffff, 0.75);
  for (const inset of [LANE_1_2, LANE_2_3]) {
    for (let u = 0.125; u < area.length; u += 0.5) {
      g.strokePoints(vectors(area.line(u, u + 0.25, inset)));
    }
  }
}

// The paint that keeps the pit lane apart.
function drawPitLines(g: Phaser.GameObjects.Graphics, area: PitArea): void {
  if (!area.lane) return;
  // a solid line, dashed where cars come in and go out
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

// What the race paints on the boxes: each one in the colour of its car, between white lines; the player's own is stronger,
// in the blue of the frame round their car.
function drawBoxes(g: Phaser.GameObjects.Graphics, boxes: PitBoxView[]): void {
  for (const box of boxes) {
    if (!box.used) continue;
    const color = Phaser.Display.Color.HexStringToColor(carColor(box.carId - 1)).color;
    g.fillStyle(color, box.mine ? 0.75 : 0.35);
    g.fillPoints(vectors([...box.walls, ...box.mouth]));
    g.lineStyle(box.mine ? 3.5 : 1.5, paint(box.mine ? 'sky' : 'wall'), box.mine ? 1 : 0.8);
    g.strokePoints(vectors(box.walls));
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
  /** The corners a move can run through, in lap positions. */
  corners: ReadonlyArray<{ from: number; to: number }>;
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
    corners,
    showForwardIndex,
    renderForwardIndexOverlay,
    scale = 1
  } = params;
  g.clear();
  // generateTexture ignores the Graphics' own scale, but it replays this command
  if (scale !== 1) g.scaleCanvas(scale, scale);

  const area = pitArea(track);
  drawSurface(g, area);
  drawCorners(g, area, corners);
  drawPitLines(g, area);
  drawBoxes(g, boxes);
  drawLaneLines(g, area);
  drawStartFinish(g, track, cellMap);

  if (showForwardIndex) {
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
