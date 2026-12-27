// Diagrams: the pit rules (docs/movement-spec.md, "Pit Rules"): where you may enter, driving up to the speed limit into
// your own box and out of it, the exit, and a car in the way. Each cell the rule is about shows what `computeTargets`
// offers there, or a cross.
import type { RaceContext } from '../../src/game/race/race_engine';
import type { TrackCell } from '../../src/game/types/track';
import { drawStrip, type StripSpec } from './strip';
import { COLORS, document, text } from './svg';

function pitCell(c: TrackCell): boolean {
  return c.laneIndex === 0;
}
// ahead of the start along the pit lane (its forwardIndex scale is its own)
function pitAhead(c: TrackCell, s: TrackCell): boolean {
  return pitCell(c) && c.forwardIndex > s.forwardIndex;
}
const SIDE = 'The pit lane has its own forwardIndex scale: its dots do not compare with lane 1.';
const FREE = 'Each cell shows the move points the engine asks (0 inside the pit lane), or a cross.';

export const PIT_ENTRY_PANELS: StripSpec[] = [
  {
    title: 'Entry: from lane 1, on the cell before the entry',
    note: 'The dot 0 of the pit lane is the PIT_ENTRY cell. It ends your move.',
    start: 'Z20_L1_00',
    cars: [],
    zones: [18, 19, 20, 21, 22],
    lanes: [1, 0],
    mark: pitCell
  },
  {
    title: 'Not from lane 2 (or 3): only lane 1 leads into the pit',
    note: 'The entry is a step away, but not from this lane.',
    start: 'Z21_L2_00',
    cars: [],
    zones: [18, 19, 20, 21, 22],
    lanes: [2, 1, 0],
    mark: pitCell
  },
  {
    title: 'Not from two cells away: the entry is taken at distance 1',
    note: 'No longer move ends in the pits.',
    start: 'Z19_L1_00',
    cars: [],
    zones: [18, 19, 20, 21, 22],
    lanes: [1, 0],
    mark: pitCell
  }
];

const STRAIGHT = [28, 1, 2, 3, 4, 5, 6, 7];

export const PIT_LANE_PANELS: StripSpec[] = [
  {
    title: 'Car 6 comes in: up to 5 cells, into its own box and no further',
    note: 'A box is entered from the cell before it. The other boxes are never offered.',
    start: 'PIT_06',
    carId: 6,
    cars: [],
    zones: STRAIGHT,
    lanes: [1, 0],
    mark: pitAhead
  },
  {
    title: 'After the service it pulls out onto the cell in front of the next box, and drives on',
    note: 'Up to 5 cells again, the pull-out included.',
    start: 'BOX_06',
    carId: 6,
    serviced: true,
    cars: [],
    zones: STRAIGHT,
    lanes: [1, 0],
    mark: pitAhead
  },
  {
    title: 'Joining the track: a move that reaches the exit carries on, up to 3 cells of lane 1',
    note: 'The car is accelerating, so each cell costs one point more than the last: 1, 3 or 6 in all.',
    start: 'PIT_20',
    serviced: true,
    cars: [],
    zones: [12, 13, 14, 15, 16, 17],
    lanes: [1, 0],
    mark: (c) => c.tags?.includes('PIT_EXIT') === true || (c.laneIndex === 1 && c.zoneIndex > 13)
  }
];

export const PIT_BLOCKED_PANELS: StripSpec[] = [
  {
    title: 'A car in front of box 7 blocks car 6 in its box',
    note: 'Nothing is offered: car 6 skips, and waits a turn.',
    start: 'BOX_06',
    carId: 6,
    serviced: true,
    cars: ['PIT_11'],
    zones: STRAIGHT,
    lanes: [1, 0],
    mark: pitAhead
  },
  {
    title: 'A car beside its own box does not',
    note: 'Car 6 pulls out in front of it.',
    start: 'BOX_06',
    carId: 6,
    serviced: true,
    cars: ['PIT_10'],
    zones: STRAIGHT,
    lanes: [1, 0],
    mark: pitAhead
  },
  {
    title: 'Coming in, you queue behind the car ahead',
    note: 'You never drive through a car in the pit lane.',
    start: 'PIT_06',
    carId: 6,
    cars: ['PIT_09'],
    zones: STRAIGHT,
    lanes: [1, 0],
    mark: pitAhead
  }
];

function stack(ctx: RaceContext, title: string, intro: string[], panels: StripSpec[]): string {
  const body: string[] = [text(40, 44, title, { size: 22, bold: true, color: COLORS.text })];
  intro.forEach((line, i) => body.push(text(40, 70 + i * 18, line)));
  let y = 70 + intro.length * 18 + 20;
  for (const spec of panels) {
    const strip = drawStrip(ctx, spec, 40, y, 760);
    body.push(strip.svg);
    y += strip.height + 20;
  }
  return document(840, y, body);
}

export function pitEntrySvg(ctx: RaceContext) {
  return stack(
    ctx,
    'Pit entry: from lane 1, one cell before',
    ['Each pit cell shows what the engine offers, or a cross.', SIDE],
    PIT_ENTRY_PANELS
  );
}

export function pitLaneSvg(ctx: RaceContext) {
  return stack(ctx, 'In the pit lane: in, out and the exit', [FREE, SIDE], PIT_LANE_PANELS);
}

export function pitBlockedSvg(ctx: RaceContext) {
  return stack(ctx, 'Blocked in the pit lane', [FREE, SIDE], PIT_BLOCKED_PANELS);
}
