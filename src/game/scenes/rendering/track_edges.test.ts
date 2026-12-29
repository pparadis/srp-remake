import { describe, expect, it } from 'vitest';
import small from '../../../../public/tracks/oval16_3lanes.json';
import big from '../../../../public/tracks/oval32_3lanes.json';
import { OUTER_MAIN_LANE } from '../../constants';
import type { TrackData } from '../../types/track';
import { ACTIVE_CAR_SCALE, CAR_LENGTH, CAR_WIDTH } from './baked_textures';
import { headingOf } from './heading';
import { KERB_WIDTH, OUTER_KERB, pitArea } from './pit_area';

describe('the outer kerb', () => {
  it.each([small, big])(
    '$trackId: a car in the outer lane, drawn larger on its turn, stays off the kerb paint',
    (t) => {
      const track = t as unknown as TrackData;
      const cellMap = new Map(track.cells.map((c) => [c.id, c]));
      const area = pitArea(track);
      // the kerb's inner edge, in 1/64 of a cell: about one unit apart
      const edge = Array.from({ length: area.length * 64 }, (_p, i) =>
        area.at(i / 64, OUTER_KERB + KERB_WIDTH / 2)
      );
      const centre = {
        x: edge.reduce((sum, p) => sum + p.x, 0) / edge.length,
        y: edge.reduce((sum, p) => sum + p.y, 0) / edge.length
      };
      for (const cell of track.cells.filter((c) => c.laneIndex === OUTER_MAIN_LANE)) {
        const h = headingOf(cell, cellMap);
        // the two outside corners, rounded in the picture by about 3 units
        for (const along of [-1, 1]) {
          const corner = {
            x:
              cell.pos.x +
              ((h.x * along * (CAR_LENGTH - 6)) / 2 + (h.y * CAR_WIDTH) / 2) * ACTIVE_CAR_SCALE,
            y:
              cell.pos.y +
              ((h.y * along * (CAR_LENGTH - 6)) / 2 - (h.x * CAR_WIDTH) / 2) * ACTIVE_CAR_SCALE
          };
          const near = edge.reduce((a, b) =>
            Math.hypot(a.x - corner.x, a.y - corner.y) < Math.hypot(b.x - corner.x, b.y - corner.y)
              ? a
              : b
          );
          const from = (p: { x: number; y: number }) => Math.hypot(p.x - centre.x, p.y - centre.y);
          expect(from(corner), cell.id).toBeLessThan(from(near));
        }
      }
    }
  );
});
