// Diagram: running through a corner (docs/features.md, "corners"; #267). One approach, three landings.
import type { RaceContext } from '../../src/game/race/race_engine';
import { zoneRange } from './bend';
import { drawStrip, type StripSpec } from './strip';
import { COLORS, document, panel, text } from './svg';

const SPEC: StripSpec = {
  title: 'Six cells before the first corner of the small oval (cells 7 to 11)',
  note: 'Green: the moves offered, with their points.',
  start: 'Z07_L1_00',
  cars: [],
  options: ['corners'],
  zones: zoneRange(7, 16),
  lanes: [1]
};
// the last cell of the corner, then 1 and 3 past it
const ROWS = ['Z12_L1_00', 'Z13_L1_00', 'Z15_L1_00'];
const ROW = 24;

export function cornersSvg(ctx: RaceContext): string {
  const strip = drawStrip(ctx, SPEC, 40, 100, 760);
  const y = 100 + strip.height + 20;
  const h = 48 + ROWS.length * ROW;
  const body = [
    text(40, 44, 'Run through a whole corner and it costs tire', {
      size: 22,
      bold: true,
      color: COLORS.text
    }),
    text(40, 70, 'A race option. Stop in the corner, or start in it, and it costs nothing extra.'),
    strip.svg,
    panel(40, y, 760, h),
    text(60, y + 28, 'What three of those cost', { size: 14, bold: true, color: COLORS.text }),
    ...ROWS.map((id, i) => {
      const info = strip.offered.get(id);
      if (!info) throw new Error(`${id} is not offered`);
      const extra = info.cornerTire ? `, ${info.cornerTire} of it for running through` : '';
      return text(
        60,
        y + 56 + i * ROW,
        `${id}: ${info.moveSpend} points, ${info.tireCost}% tire${extra}`,
        { size: 13, color: COLORS.text }
      );
    })
  ];
  return document(840, y + h + 20, body);
}
