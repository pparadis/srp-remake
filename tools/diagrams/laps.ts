// Diagram: where a lap is counted (docs/movement-spec.md, "Laps"). The start line spans every lane, the pit lane too:
// each panel plays a few moves with the engine's applyAction and prints the completed laps after each, so a move that
// credits a lap (or one that must not) is read off the engine, not typed.
import { PIT_LANE } from '../../src/game/constants';
import type { RaceContext } from '../../src/game/race/race_engine';
import { lapCountAtSpawn } from '../../src/game/systems/lap_progress';
import { movePath } from '../../src/game/systems/move_path';
import type { TrackCell } from '../../src/game/types/track';
import { drawRoute, stepsOf } from './route';
import { drawYou } from './marks';
import { playMoves, positionOf } from './scenario';
import { bendPanel } from './strip';
import { COLORS, document, text } from './svg';

export interface LapPanel {
  title: string;
  note: string;
  start: string;
  /** the number of the car, which is its pit box; default 1 */
  carId?: number;
  /** the moves played one after the other, as target cells */
  moves: string[];
  zones: number[];
  lanes: number[];
  /** completed laps at the start; default: what a car on this cell is dealt at the grid (lapCountAtSpawn) or 0 */
  laps?: number;
}

const ZONES = [27, 28, 1, 2];

export const LAP_PANELS: LapPanel[] = [
  {
    title: 'Main lanes: crossing the start line completes a lap',
    note: 'The line is just before zone 1, in whatever lane you are.',
    start: 'Z27_L1_00',
    moves: ['Z02_L1_00'],
    zones: ZONES,
    lanes: [1],
    laps: 0
  },
  {
    title: 'The same in lane 2, whose zones run on to 30 before the line',
    note: 'The outer lanes have more cells per lap, so their zone numbers wrap later.',
    start: 'Z29_L2_00',
    moves: ['Z02_L2_00'],
    zones: [29, 30, 1, 2],
    lanes: [2],
    laps: 0
  },
  {
    title: 'Behind the line at the start: the first crossing only begins lap 1',
    note: 'A car dealt a row behind the line has -1; its first crossing makes 0 (no toast, no sound).',
    start: 'Z28_L1_00',
    moves: ['Z02_L1_00'],
    zones: ZONES,
    lanes: [1]
  },
  {
    title: 'In the pit lane the line is the PIT_LINE cell',
    note: 'Landing on PIT_08 (beside the start line) or driving over it crosses the line, as in F1.',
    start: 'PIT_06',
    moves: ['PIT_08'],
    carId: 8,
    zones: ZONES,
    lanes: [1, 0],
    laps: 0
  },
  {
    title: 'A box before the line: the stop does not credit, pulling out over the line does',
    note: 'Car 2 on the small oval, whose boxes 1 to 3 stand before the line.',
    start: 'PIT_05',
    moves: ['BOX_02', 'PIT_08'],
    carId: 2,
    zones: ZONES,
    lanes: [1, 0],
    laps: 0
  },
  {
    title: 'A box past the line: the move into it credits, pulling out does not',
    note: 'Car 5: one stop is one lap, whichever box is yours.',
    start: 'PIT_07',
    moves: ['BOX_05', 'PIT_11'],
    carId: 5,
    zones: [28, 1, 2, 3, 4],
    lanes: [1, 0],
    laps: 0
  },
  {
    title: 'The pit exit onto lane 1 never credits',
    note: 'The lap was counted in the pit lane.',
    start: 'PIT_21',
    moves: ['Z14_L1_00'],
    zones: [12, 13, 14, 15],
    lanes: [1, 0],
    laps: 1
  }
];

const GAP = 20;

/** The panel's laps: before the first move, then after each. */
export function lapsOf(ctx: RaceContext, p: LapPanel): number[] {
  const start = ctx.cellMap.get(p.start)!;
  const pos = positionOf(ctx, {
    start: p.start,
    cars: [],
    ...(p.carId ? { carId: p.carId } : {}),
    edit: { lapCount: p.laps ?? lapCountAtSpawn(start.forwardIndex) }
  });
  return [pos.car.lapCount ?? 0, ...playMoves(pos, p.moves)];
}

function drawLapPanel(ctx: RaceContext, p: LapPanel, y: number): { svg: string; height: number } {
  const laps = lapsOf(ctx, p);
  const { svg, bend, height } = bendPanel(ctx, p, 40, y, 760, 52);
  const parts = [svg];
  // the start line: just before zone 1, across every lane (the pit lane too)
  // between the last cell before it and the first one on it or past it, over all the lanes drawn
  const past = (c: TrackCell) =>
    c.laneIndex === PIT_LANE
      ? c.forwardIndex >= (ctx.trackIndex.pitLineFwd ?? 0)
      : c.forwardIndex < ctx.trackIndex.spineLen / 2;
  const xs = (after: boolean) =>
    [...bend.cellPos].filter(([id]) => past(ctx.cellMap.get(id)!) === after).map(([, c]) => c.x);
  if (p.zones.includes(1)) {
    const lx = (Math.max(...xs(false)) + Math.min(...xs(true))) / 2;
    const ys = [...bend.cellPos.values()].map((c) => c.y);
    parts.push(
      `<line x1="${lx}" y1="${Math.min(...ys) - 30}" x2="${lx}" y2="${Math.max(...ys) + 30}" stroke="${COLORS.target}" stroke-width="3" stroke-dasharray="6 4"/>`
    );
    parts.push(
      text(lx, Math.min(...ys) - 36, 'start line', {
        size: 11,
        bold: true,
        anchor: 'middle',
        color: COLORS.target
      })
    );
  }
  const path = [p.start];
  for (const id of p.moves) path.push(...movePath(ctx.trackIndex, path.at(-1)!, id).slice(1));
  parts.push(drawRoute(stepsOf(path, ctx.trackIndex), bend.cellPos));
  parts.push(drawYou(bend.cellPos, p.start));
  [p.start, ...p.moves].forEach((id, i) => {
    const c = bend.cellPos.get(id)!;
    const gained = i > 0 && laps[i]! > laps[i - 1]!;
    // under the box when there is one there: it touches the pit lane
    const cell = ctx.cellMap.get(id)!;
    const box = ctx.trackIndex.track.cells.find(
      (b) =>
        b.box !== undefined &&
        b.laneIndex === cell.laneIndex &&
        b.forwardIndex === cell.forwardIndex
    );
    const boxPos = box && bend.cellPos.get(box.id);
    parts.push(
      text(c.x, boxPos ? boxPos.y + 50 : c.y + 38, `laps ${laps[i]}${gained ? ' +1' : ''}`, {
        size: 11,
        bold: gained,
        anchor: 'middle',
        color: gained ? COLORS.good : COLORS.muted
      })
    );
  });
  return { svg: parts.join('\n'), height };
}

export function lapsSvg(ctx: RaceContext): string {
  const body: string[] = [
    text(40, 44, 'Laps: where the start line counts', { size: 22, bold: true, color: COLORS.text })
  ];
  body.push(
    text(
      40,
      70,
      'Each panel plays its moves with the engine; "laps" is the completed laps after each.'
    )
  );
  body.push(
    text(
      40,
      88,
      'The pit lane has its own forwardIndex scale: its dots do not compare with lane 1.'
    )
  );
  let y = 108;
  for (const p of LAP_PANELS) {
    const lap = drawLapPanel(ctx, p, y);
    body.push(lap.svg);
    y += lap.height + GAP;
  }
  return document(840, y, body);
}
