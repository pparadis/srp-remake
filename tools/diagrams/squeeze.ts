// Diagrams: squeeze, "push past" on screen (docs/movement-spec.md, "Squeeze (push past)" and "Pit exit squeeze"). A car
// with another ahead in its lane may drive straight through it to a free cell beyond, for tire. Positions and prices come
// from `computeTargets`; the lines under a strip split each tire cost into the cells driven and the cars passed.
import type { RaceContext } from '../../src/game/race/race_engine';
import { PIT_JOIN_PRICES, SQUEEZE_TIRE_PER_CAR } from '../../src/game/constants';
import type { TargetInfo } from '../../src/game/systems/movement_system';
import { zoneRange } from './bend';
import { drawStrip, type StripSpec } from './strip';
import { COLORS, document, panel, text } from './svg';

// Both cars in the next lane keep the way round shut; one more stands further on in your lane.
export const SQUEEZE_SPEC: StripSpec = {
  title: 'A car two cells ahead in your lane, and the next lane full',
  note: 'Green: your normal moves. Amber: past the car(s) in your lane. The number is the points, as for any move.',
  start: 'Z03_L1_00',
  cars: ['Z05_L1_00', 'Z08_L1_00', 'Z04_L2_00', 'Z05_L2_00'],
  zones: zoneRange(3, 10),
  lanes: [2, 1]
};
export const SQUEEZE_ROWS = ['Z06_L1_00', 'Z09_L1_00'];

// The exit of the pit lane blocked: the only way on is along lane 1, through the car(s) standing there.
function onLane1Ahead(c: { laneIndex: number; zoneIndex: number }): boolean {
  return c.laneIndex === 1 && c.zoneIndex > 13;
}
export const PIT_EXIT_CASES: { spec: StripSpec; rows: string[] }[] = [
  {
    spec: {
      title: 'A car stands on the cell the exit leads to',
      note: 'From the exit cell you may push along lane 1, at most 3 cells, never back into the pit lane.',
      start: 'PIT_21',
      cars: ['Z14_L1_00'],
      zones: zoneRange(12, 17),
      lanes: [1, 0],
      mark: onLane1Ahead
    },
    rows: ['Z15_L1_00', 'Z16_L1_00']
  },
  {
    spec: {
      title: 'Two cars in a row',
      note: 'Only the cell beyond both is free: it passes both.',
      start: 'PIT_21',
      cars: ['Z14_L1_00', 'Z15_L1_00'],
      zones: zoneRange(12, 17),
      lanes: [1, 0],
      mark: onLane1Ahead
    },
    rows: ['Z16_L1_00']
  }
];

/** What a push costs in tire, split into the cars passed and the cells driven; throws for any other target. */
export function squeezeParts(info: TargetInfo): { passed: number; cars: number; cells: number } {
  const passed = info.squeezePassed;
  if (passed === undefined) throw new Error('not a squeeze target');
  const cars = passed * SQUEEZE_TIRE_PER_CAR;
  const cells = Math.round((info.tireCost - cars) * 10) / 10;
  if (cells < 0) throw new Error(`tire cost ${info.tireCost} is less than its parts`);
  return { passed, cars, cells };
}

const ROW = 24;

function rowsOf(offered: Map<string, TargetInfo>, ids: string[], x: number, y: number): string {
  return ids
    .map((id, i) => {
      const info = offered.get(id);
      if (!info) throw new Error(`${id} is not offered`);
      const p = squeezeParts(info);
      return text(
        x,
        y + i * ROW,
        `${id}: ${info.moveSpend} points, ${info.tireCost}% tire = ${p.cells} for the cells + ${p.cars} for ${p.passed} car${p.passed === 1 ? '' : 's'}`,
        { size: 13, color: COLORS.text }
      );
    })
    .join('\n');
}

export function squeezeSvg(ctx: RaceContext): string {
  const body: string[] = [];
  body.push(
    text(40, 44, 'Push past: straight through the car ahead in your lane', {
      size: 22,
      bold: true,
      color: COLORS.text
    })
  );
  body.push(
    text(
      40,
      70,
      `It costs your car ${SQUEEZE_TIRE_PER_CAR}% tire per car passed. No extra points, and nothing for the other car.`
    )
  );
  body.push(text(40, 88, 'Offered only on cells that no normal move of yours reaches.'));
  const strip = drawStrip(ctx, SQUEEZE_SPEC, 40, 108, 760);
  body.push(strip.svg);
  const y = 108 + strip.height + 20;
  const h = 48 + SQUEEZE_ROWS.length * ROW;
  body.push(panel(40, y, 760, h));
  body.push(
    text(60, y + 28, 'What two of those cost', { size: 14, bold: true, color: COLORS.text })
  );
  body.push(rowsOf(strip.offered, SQUEEZE_ROWS, 60, y + 56));
  return document(840, y + h + 20, body);
}

export function pitExitSqueezeSvg(ctx: RaceContext): string {
  const body: string[] = [];
  body.push(
    text(40, 44, 'Pushing out through a blocked pit exit', {
      size: 22,
      bold: true,
      color: COLORS.text
    })
  );
  body.push(
    text(
      40,
      70,
      `From the last pit cell, along lane 1: ${PIT_JOIN_PRICES.join(', ')} points as on a clear exit, ${SQUEEZE_TIRE_PER_CAR}% tire per car passed.`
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
  for (const c of PIT_EXIT_CASES) {
    const strip = drawStrip(ctx, c.spec, 40, y, 760);
    body.push(strip.svg);
    y += strip.height + 24;
    body.push(rowsOf(strip.offered, c.rows, 60, y));
    y += c.rows.length * ROW + 10;
  }
  return document(840, y, body);
}
