import { describe, expect, it } from 'vitest';
import small from '../../../../public/tracks/oval16_3lanes.json';
import big from '../../../../public/tracks/oval32_3lanes.json';
import { buildTrackIndex } from '../../systems/track_index';
import type { TrackData } from '../../types/track';
import { BOX_BACK, infieldBox, LANE_1_EDGE, PIT_LANE_EDGE, pitArea } from './pit_area';

interface Vec {
  x: number;
  y: number;
}
const gap = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
/** How far `p` is from the polyline `line`. */
const off = (p: Vec, line: Vec[]) =>
  Math.min(
    ...line.slice(1).map((b, i) => {
      const a = line[i]!;
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
      return gap(p, {
        x: a.x + dx * Math.min(1, Math.max(0, t)),
        y: a.y + dy * Math.min(1, Math.max(0, t))
      });
    })
  );

const TRACKS = [small, big].map((t) => t as unknown as TrackData);

describe.each(TRACKS)('pitArea: $trackId', (track) => {
  const area = pitArea(track);

  it('the panel in the infield stands on the grass, and has room for a title and buttons', () => {
    const box = infieldBox(area);
    const inBox = ({ x, y }: Vec) =>
      x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h;
    const edge = area.line(0, area.length, area.edge);
    expect(edge.filter(inBox)).toEqual([]);
    expect(track.cells.filter((c) => inBox(c.pos))).toEqual([]);
    expect(box.w).toBeGreaterThan(400);
    expect(box.h).toBeGreaterThan(130);
  });
  const lane = area.lane!;
  const cells = track.cells.filter((c) => c.laneIndex === 0);

  it('the pit lane touches lane 1 and the boxes touch the pit lane: every cell is in the middle of its strip', () => {
    const lane1 = area.line(0, area.length, 0);
    for (const cell of cells) {
      const middle = cell.box ? (PIT_LANE_EDGE + BOX_BACK) / 2 : (LANE_1_EDGE + PIT_LANE_EDGE) / 2;
      expect(Math.abs(off(cell.pos, lane1) - middle), cell.id).toBeLessThan(1.5);
    }
  });

  it('neighbouring boxes share an edge, which runs from the edge of the driving lane to the kerb', () => {
    const laneEdge = area.line(lane.from, lane.to, PIT_LANE_EDGE);
    expect(area.bays).toHaveLength(11);
    area.bays.forEach((bay, i) => {
      if (i > 0) expect(bay.from).toBeCloseTo(area.bays[i - 1]!.to, 9);
      for (const u of [bay.from, bay.to]) {
        expect(off(area.at(u, PIT_LANE_EDGE), laneEdge)).toBeLessThan(0.1);
        expect(area.edge(u)).toBeCloseTo(BOX_BACK, 9);
      }
      const middle = area.at((bay.from + bay.to) / 2, (PIT_LANE_EDGE + BOX_BACK) / 2);
      expect(gap(middle, bay.cell.pos), bay.cell.id).toBeLessThan(5); // of the 52 a box is long
    });
  });

  it('is paved all the way beside the pit lane, and its edge comes out of lane 1 and goes back without a step', () => {
    for (let u = lane.from; u <= lane.to; u += 0.1) {
      expect(area.edge(u)).toBeGreaterThanOrEqual(PIT_LANE_EDGE - 1e-9);
    }
    const kerb = area.line(0, area.length, area.edge);
    expect(gap(kerb[0]!, kerb[kerb.length - 1]!)).toBeLessThan(0.01);
    expect(area.edge(0)).toBe(LANE_1_EDGE);
    const heads = kerb.slice(1).map((b, i) => Math.atan2(b.y - kerb[i]!.y, b.x - kerb[i]!.x));
    heads.slice(1).forEach((h, i) => {
      const turn = Math.atan2(Math.sin(h - heads[i]!), Math.cos(h - heads[i]!));
      expect(Math.abs(turn), `kerb point ${i}`).toBeLessThan(0.15); // under 9 degrees between two points
    });
  });
});

it('the first and the last box of the small oval turn with the bends, the middle one stands straight', () => {
  const { bays, at } = pitArea(TRACKS[0]!);
  const wall = (u: number) => {
    const [a, b] = [at(u, PIT_LANE_EDGE), at(u, BOX_BACK)];
    return (Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI; // degrees from upright
  };
  expect(wall(bays[0]!.from)).toBeLessThan(-15);
  expect(wall(bays[5]!.from)).toBeCloseTo(0, 1);
  expect(wall(bays[10]!.to)).toBeGreaterThan(15);
});

// The pit cells may be drawn elsewhere, but cars in the pits rank by these: a change here is a change of the rules.
it('moving the lane up to the track left the lap positions of the pit cells as they were', () => {
  const positions = TRACKS.map((track) => {
    const { lapPos } = buildTrackIndex(track);
    return track.cells.filter((c) => c.laneIndex === 0).map((c) => lapPos.get(c.id));
  });
  expect(positions).toEqual([
    [
      20.2, 21.3, 22.4, 23.6, 24.7, 25.8, 26.8, 27.6, 0.4, 1.2, 2, 2.8, 3.6, 4.4, 5.2, 6.2, 6.8,
      8.2, 8.8, 9.8, 11.2, 11.8, 25.6, 26.8, 27.6, 0.4, 1.2, 2, 2.8, 3.6, 4.4, 5.2, 6.4
    ],
    [
      53.9, 55, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14.1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
      11
    ]
  ]);
});
